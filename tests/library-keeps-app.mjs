/**
 * The Library keeps what it read from a book. An online-only book (OneDrive) is never opened, so
 * its title, authors and cover cannot be read again without downloading it. On 2026-12-23
 * choosing another books folder and then the first one again deleted 148 covers.
 *
 *   a book is downloaded       -> it is read, and has its cover
 *   a book becomes online-only -> its details and cover stay
 *   another folder, then back  -> they stay
 *   Privacy Mode, then not     -> they stay
 *   a book is deleted          -> its cover goes
 *
 * The books are copies in the throwaway profile; "online-only" is the Offline attribute, one of
 * the three the scan goes by.
 *   RUN_APP_E2E=1 node tests/library-keeps-app.mjs
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { launchApp, profileFile, sleep } from './app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('  FAIL over the 75 s budget'); process.exit(2); }, 75000);
const HERE = path.dirname(fileURLToPath(import.meta.url));

let passed = 0, failed = 0;
const assert = (c, m) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m); } };
async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { } await sleep(100); }
    return null;
}

const A = profileFile('books-a'), B = profileFile('books-b'), COVERS = profileFile('library_covers'), LIST = profileFile('library.json');
const wipe = () => { for (const p of [A, B, COVERS, LIST]) fs.rmSync(p, { recursive: true, force: true }); };
wipe();
fs.mkdirSync(A); fs.mkdirSync(B);
// Names that say nothing, so a title that is right can only have come from inside the book.
fs.copyFileSync(path.join(HERE, '7-Dune - Frank Herbert.epub'), path.join(A, 'one.epub'));
fs.copyFileSync(path.join(HERE, 'Matter - Iain M. Banks.epub'), path.join(A, 'two.epub'));
fs.copyFileSync(path.join(HERE, 'jane-austen_pride-and-prejudice.epub'), path.join(B, 'three.epub'));
const doc = profileFile('keeps.md');
fs.writeFileSync(doc, '# Keeps\n\nA document.\n', 'utf8');
const attributes = (dir, value) => execFileSync('powershell.exe', ['-NoProfile', '-Command',
    "Get-ChildItem -LiteralPath '" + dir.replace(/'/g, "''") + "' -File | ForEach-Object { $_.Attributes = '" + value + "' }"]);
const onlineOnly = (dir) => attributes(dir, 'Archive, Offline');

let app;
/** Open the Library on a folder, let the scan finish, close. Returns the list and what the page showed. */
async function scan(folder, privacy) {
    fs.writeFileSync(profileFile('settings.json'), JSON.stringify({ libraryFolder: folder }), 'utf8');
    fs.writeFileSync(profileFile('window_state.json'), JSON.stringify({ privacyMode: !!privacy }), 'utf8');
    const before = fs.existsSync(LIST) ? fs.statSync(LIST).mtimeMs : 0;
    app = await launchApp({ file: doc });
    await app.page.keyboard.down('Control'); await app.page.keyboard.press('l'); await app.page.keyboard.up('Control');
    const lib = await until(async () => { for (const p of await app.browser.pages()) if (/library\.html/.test(p.url())) return p; }, 8000);
    const want = fs.readdirSync(folder).length;
    const done = lib && await until(async () => await lib.evaluate(() => document.getElementById('scan').hidden && document.querySelectorAll('.tile').length > 0)
        && (privacy || fs.statSync(LIST).mtimeMs !== before), 10000);
    if (!done) assert(false, 'the scan of ' + path.basename(folder) + ' finished');
    await sleep(300);
    const shown = lib ? await lib.evaluate(() => Array.from(document.images).filter(i => i.complete && i.naturalWidth > 0).length) : 0;
    await app.close(); app = null;
    const list = fs.existsSync(LIST) ? JSON.parse(fs.readFileSync(LIST, 'utf8')) : { books: [] };
    return { want, shown, books: list.books, elsewhere: list.elsewhere || [] };
}
const coverFiles = () => fs.existsSync(COVERS) ? fs.readdirSync(COVERS).filter(f => /\.jpg$/.test(f)) : [];
const say = (r) => r.books.map(b => b.title + (b.cover ? ' [cover]' : ' [none]') + (b.cloud ? ' online' : '')).join(', ') + '; ' + coverFiles().length + ' cover files';
const whole = (r) => r.books.length === 2 && r.books.every(b => !/^(one|two)$/.test(b.title) && b.cover && coverFiles().includes(b.cover));

try {
    onlineOnly(A);
    let r = await scan(A);
    assert(r.books.length === 2 && r.books.every(b => b.cloud && !b.cover), 'never on this PC, so names only: ' + say(r));
    attributes(A, 'Archive');       // downloaded
    r = await scan(A);
    assert(whole(r) && r.books.every(b => !b.cloud), 'read from the books: ' + say(r));

    onlineOnly(A);
    r = await scan(A);
    assert(whole(r) && r.books.every(b => b.cloud), 'both online-only now, nothing lost: ' + say(r));

    r = await scan(B);
    assert(r.books.length === 1 && r.books[0].cover, 'another folder shows only its own book: ' + say(r));
    r = await scan(A);
    assert(whole(r), 'back to the first folder: ' + say(r));
    assert(r.shown >= 2, 'and the page draws the covers (' + r.shown + ')');

    await scan(A, true);
    fs.unlinkSync(path.join(A, 'two.epub'));
    r = await scan(A);
    assert(r.books.length === 1 && r.books[0].cover && coverFiles().includes(r.books[0].cover), 'after Privacy Mode, still there: ' + say(r));
    assert(coverFiles().length === 2 && r.elsewhere.length === 1, 'the deleted book\'s cover went; the other folder\'s stayed (' + coverFiles().length + ')');
} catch (e) {
    failed++;
    console.error('  FAIL ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    wipe();
    clearTimeout(hardStop);
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
