/**
 * File -> Open Recent: the x on a row takes that file off the list (Ed, 2026-12-14).
 *
 * A recent file, a favourite and a file that no longer exists each go when their x is pressed:
 * gone from the menu, from recent_files.json and (the favourite) from favourite_files.json, and
 * the rest stay in order. The files themselves are not touched.
 *
 * Driven through debug_menu (--debug only), which presses the x through its Click, as a keyboard
 * or screen reader does. The menu popup is not drawn on the hidden desktop, so no window appears
 * and neither the look of the x nor the mouse and Delete-key paths are checked here.
 *
 *   RUN_APP_E2E=1 node tests/recent-remove-app.mjs
 */
import fs from 'fs';
import path from 'path';
import { launchApp, profileFile } from './app-harness.mjs';
import { sleep } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('over the 60 s budget'); process.exit(2); }, 60000);

let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}
async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(60);
    }
    return null;
}

// Seed the throwaway profile: four files on disk and one that is gone; c is a favourite.
const dir = profileFile('docs');
fs.mkdirSync(dir, { recursive: true });
const f = (n) => path.join(dir, n);
for (const n of ['a.md', 'b.md', 'c.md', 'd.md']) fs.writeFileSync(f(n), '# ' + n + '\n');
const gone = f('gone.md');
fs.writeFileSync(profileFile('recent_files.json'), JSON.stringify([f('a.md'), f('b.md'), f('c.md'), gone, f('d.md')]));
fs.writeFileSync(profileFile('favourite_files.json'), JSON.stringify([f('c.md')]));
const saved = (name) => { try { return JSON.parse(fs.readFileSync(profileFile(name), 'utf8')).map(p => path.basename(p)); } catch (e) { return null; } };

let app;
async function menu(arg) {
    await app.page.evaluate(() => { window.__tzMenu = undefined; });
    await app.page.evaluate((a) => postMsg('debug_menu:' + a), arg);
    return until(() => app.page.evaluate(() => window.__tzMenu), 3000);
}
const names = (m) => (m && m.rows || []).map(r => path.basename(r.path)).join(' ');

try {
    app = await launchApp({});
    let m = await menu('recent');
    assert(names(m) === 'c.md a.md b.md gone.md d.md', 'premise: favourite first, then the recent files in order (' + names(m) + ')');
    assert(m && m.rows.every(r => r.x === 'Remove from list (Delete)'), 'every row has an x, saying what it does and its key');
    assert(m && m.rows.every(r => r.xFirst === true), 'the x is the last thing on the row, right of the star');
    assert(m && m.rows[0].star === 'on' && m.rows.slice(1).every(r => r.star === 'off'), 'the stars are as they were');

    m = await menu('recent_x:' + f('b.md'));
    await until(async () => (saved('recent_files.json') || []).indexOf('b.md') < 0, 2000);
    assert(m && m.clicked === 'yes' && names(m) === 'c.md a.md gone.md d.md', 'x on a recent file takes it off the menu (' + (m && m.clicked) + ': ' + names(m) + ')');
    assert(JSON.stringify(saved('recent_files.json')) === JSON.stringify(['a.md', 'c.md', 'gone.md', 'd.md']), 'and off the saved list, the rest in order (' + saved('recent_files.json') + ')');
    assert(fs.existsSync(f('b.md')), 'the file itself is still there');

    m = await menu('recent_x:' + gone);
    assert(m && m.clicked === 'yes' && names(m) === 'c.md a.md d.md', 'x on a file that no longer exists takes it off (' + names(m) + ')');

    m = await menu('recent_x:' + f('c.md'));
    await until(async () => (saved('favourite_files.json') || ['c.md']).indexOf('c.md') < 0, 2000);
    assert(m && m.clicked === 'yes' && names(m) === 'a.md d.md', 'x on a favourite takes it off the menu (' + names(m) + ')');
    assert(JSON.stringify(saved('favourite_files.json')) === '[]', 'and out of the favourites (' + saved('favourite_files.json') + ')');
    assert((saved('recent_files.json') || []).indexOf('c.md') < 0, 'and out of the recent list, so it does not come back as a recent file');
    assert(fs.existsSync(f('c.md')), 'the favourite file itself is still there');
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    try { if (app) await app.close(); } catch (e) { }
    clearTimeout(hardStop);
}
console.log('\npassed=' + passed + ' failed=' + failed);
process.exit(failed ? 1 : 0);
