/**
 * The Library in the states a user reaches, not a fresh happy path (slice 1).
 *
 *   no folder chosen      -> the empty state asks for one
 *   the folder has gone   -> says so, offers another
 *   Ctrl+W mid cold scan  -> no crash; reopening scans to the end
 *   Ctrl+Tab, Ctrl+N from the Library -> the Library steps aside
 *   Privacy Mode          -> books listed, nothing written (no library.json, no covers)
 *
 * Hidden desktop, throwaway profile, LIBRARY_DIR (default %OneDrive%\Books), read-only.
 *   RUN_APP_E2E=1 node tests/library-states-app.mjs
 */
import fs from 'fs';
import path from 'path';
import { launchApp, profileFile, sleep } from './app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('  FAIL over the 120 s budget'); process.exit(2); }, 120000);
const LIB = process.env.LIBRARY_DIR || path.join(process.env.OneDrive || '', 'Books');

let passed = 0, failed = 0;
const assert = (c, m) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m); } };
const info = (m) => console.log('  ..   ' + m);
async function until(fn, ms, step) {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { } await sleep(step || 100); }
    return null;
}
const libraryPage = (app, ms) => until(async () => {
    for (const p of await app.browser.pages()) if (/library\.html/.test(p.url())) return p;
    return null;
}, ms || 8000, 150);
const ctrl = async (page, key, shift) => {
    await page.keyboard.down('Control'); if (shift) await page.keyboard.down('Shift');
    await page.keyboard.press(key);
    if (shift) await page.keyboard.up('Shift'); await page.keyboard.up('Control');
};
const fresh = () => {
    for (const f of ['library.json', 'tabs_session.txt']) try { fs.rmSync(profileFile(f)); } catch (e) { }
    try { fs.rmSync(profileFile('library_covers'), { recursive: true, force: true }); } catch (e) { }
};
const doc = profileFile('states.md');
fs.writeFileSync(doc, '# States\n\nA document.\n', 'utf8');
const h1 = (lib) => lib.evaluate(() => { const h = document.querySelector('.empty h1'); return h ? h.textContent : ''; });

let app;
async function start(settings, windowState) {
    if (app) { await app.close(); app = null; await sleep(500); }
    fresh();
    fs.writeFileSync(profileFile('settings.json'), JSON.stringify(settings), 'utf8');
    if (windowState) fs.writeFileSync(profileFile('window_state.json'), JSON.stringify(windowState), 'utf8');
    else try { fs.rmSync(profileFile('window_state.json')); } catch (e) { }
    app = await launchApp({ file: doc });
    await ctrl(app.page, 'l');
    return libraryPage(app, 8000);
}

try {
    console.log('=== no folder chosen ===');
    let lib = await start({});
    const a = await until(() => h1(lib), 4000);
    info('says: ' + a);
    assert(/Choose your books folder/.test(a || ''), 'the empty state asks for a folder');

    console.log('\n=== the folder has gone ===');
    lib = await start({ libraryFolder: 'C:\\No\\Such\\Books Folder' });
    const b = await until(() => h1(lib), 4000);
    info('says: ' + b);
    assert(/can.t be found/.test(b || ''), 'a missing folder says it cannot be found');

    console.log('\n=== Ctrl+W during a cold scan, then reopen ===');
    lib = await start({ libraryFolder: LIB });
    await until(() => lib.evaluate(() => !document.getElementById('scan').hidden), 3000, 50);
    await ctrl(lib, 'w');
    const gone = await until(async () => !(await libraryPage(app, 200)), 4000, 150);
    assert(gone, 'closed mid-scan');
    const alive = await until(() => app.page.evaluate(() => 1), 3000);
    assert(alive === 1, 'the app still answers after closing mid-scan');
    await ctrl(app.page, 'l');
    lib = await libraryPage(app, 8000);
    const full = await until(() => lib.evaluate(() => document.getElementById('scan').hidden
        && document.querySelectorAll('.tile.author').length > 20), 30000, 200);
    assert(full, 'reopened, the scan ran to the end');
    const covers = fs.existsSync(profileFile('library_covers')) ? fs.readdirSync(profileFile('library_covers')).length : 0;
    // A book that is online-only in OneDrive is never opened, so it has no cover to write.
    let books = [];
    try { books = JSON.parse(fs.readFileSync(profileFile('library.json'), 'utf8').replace(/^\uFEFF/, '')).books; } catch (e) { }
    const local = books.filter(b => b.kind === 'epub' && !b.cloud).length;
    info(covers + ' covers in the cache, ' + local + ' of ' + books.length + ' books on this PC');
    assert(books.length > 20 && covers >= local * 0.7, 'catalogue written' + (local ? ', and covers' : ' (no covers to check: every book is online-only)'));

    console.log('\n=== Ctrl+Tab and Ctrl+N from the Library ===');
    await lib.keyboard.down('Control'); await lib.keyboard.press('Tab'); await lib.keyboard.up('Control');
    const away = await until(() => lib.evaluate(() => document.visibilityState === 'hidden'), 3000);
    assert(away, 'Ctrl+Tab moved to the next tab');
    await ctrl(app.page, 'l');
    await until(() => lib.evaluate(() => document.visibilityState === 'visible'), 3000);
    await ctrl(lib, 'n');
    const newDoc = await until(() => lib.evaluate(() => document.visibilityState === 'hidden'), 3000);
    assert(newDoc, 'Ctrl+N from the Library opened a new document over it');
    const s = await until(() => {
        const t = fs.readFileSync(profileFile('tabs_session.txt'), 'utf8');
        return /count=2/.test(t) ? t : null;
    }, 4000, 200);
    assert(!!s, 'two tabs, the document and the new one: the Library is not a tab (0.27.1)');

    console.log('\n=== Privacy Mode writes nothing ===');
    lib = await start({ libraryFolder: LIB }, { privacyMode: true });
    const listed = await until(() => lib.evaluate(() => document.getElementById('scan').hidden
        && document.querySelectorAll('.tile.author').length > 20
        ? { authors: document.querySelectorAll('.tile.author').length, imgs: document.querySelectorAll('img').length } : null), 30000, 200);
    info(listed ? listed.authors + ' authors, ' + listed.imgs + ' cover images' : 'nothing listed');
    assert(!!listed, 'books listed in Privacy Mode');
    await sleep(500);
    const wrote = fs.existsSync(profileFile('library.json'));
    const coverFiles = fs.existsSync(profileFile('library_covers')) ? fs.readdirSync(profileFile('library_covers')).length : 0;
    assert(!wrote && coverFiles === 0, 'no library.json and no covers written (' + wrote + ', ' + coverFiles + ')');
} catch (e) {
    failed++;
    console.error('  FAIL ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    clearTimeout(hardStop);
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
