/**
 * Unsaved typing survives a crash, and nothing of it survives an ordinary exit (0.30.3).
 *
 * The real app, killed (as a crash or a power cut) and started again, on a 3,000-line file.
 * The default settings: "Remember unsaved documents between sessions" is off throughout.
 *   the text comes back unsaved over an untouched file, and saving writes only the edit
 *   it survives a second crash, opening another file at launch, and switching tabs
 *   the file changed since: a save asks first
 *   gone after a save, an undo, an ordinary exit and Privacy Mode
 *
 * Not here: "Don't save" at the exit question, a modal window no suite can click. Check it by
 * hand: type, close, Don't save, and the profile has no recovery folder.
 *
 *   RUN_APP_E2E=1 node tests/crash-recovery-app.mjs     (hidden desktop)
 */
import fs from 'fs';
import path from 'path';
import { launchApp, profileFile, sleep } from './app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skipped (set RUN_APP_E2E=1)'); process.exit(0); }
const deadline = setTimeout(() => { console.error('  FAIL over budget (170 s)'); process.exit(1); }, 170000);
let passed = 0, failed = 0;
function ok(c, msg) { if (c) { passed++; console.log('  OK   ' + msg); } else { failed++; console.error('  FAIL ' + msg); } }
async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { } await sleep(120); }
    return null;
}

const lines = [];
for (let i = 0; i < 3000; i++) lines.push(i % 3 === 2 ? '' : 'Line ' + i + ' of an ordinary paragraph of prose, long enough to pass 96 KB in all.');
const BASE = lines.join('\r\n') + '\r\n\r\n';       // Windows line ends and a blank last line, to be kept
const doc = profileFile('crash.md'), other = profileFile('other.md');
const read = (f) => fs.readFileSync(f, 'utf8');
const recDir = profileFile('recovery');
const copies = () => { try { return fs.readdirSync(recDir).filter(n => n.endsWith('.recovery')).map(n => read(path.join(recDir, n))); } catch (e) { return []; } };
const md = (app) => app.page.evaluate(() => getMarkdownContent(false));
const unsaved = (app) => app.page.evaluate(() => getDocumentDirtyFlag() === '1');
const has = (app, mark) => until(async () => (await md(app)).includes(mark), 12000);

async function type(app, mark) {
    const there = await until(() => app.page.evaluate(() => {
        const el = document.querySelector('#editor .block[data-model-index="1500"]');
        if (!el) { goToModelBlock(1500); return false; }
        focusBlock(el, (el.innerText || '').length); return true;
    }), 8000);
    if (!there) throw new Error('line 1500 did not come on screen');
    await app.page.keyboard.type(mark);
    if (!await until(() => copies().some(c => c.includes(mark)), 8000)) throw new Error('no recovery copy of ' + mark);
}
const chord = async (app, key) => { await app.page.keyboard.down('Control'); await app.page.keyboard.press(key); await app.page.keyboard.up('Control'); };

let app = null;
const start = async (o) => { app = await launchApp(Object.assign({ settleMs: 6000 }, o || {})); };
const crash = async () => { await app.close(); app = null; };       // killed: nothing is asked
try {
    fs.writeFileSync(doc, BASE); fs.writeFileSync(other, '# Other\n\nAnother file.\n');

    console.log('=== typed, then killed ===');
    await start({ file: doc, view: { mode: 'preview', scroll: 'pagination', columns: 2 } });
    await type(app, ' MARK-ONE');
    ok(copies().length === 1 && read(doc) === BASE, 'a copy is kept, and the file is untouched');
    await crash();
    await start();
    ok(await has(app, 'MARK-ONE'), 'started again: the typing is back');
    ok(await unsaved(app) && read(doc) === BASE, 'as unsaved text, the file still untouched');

    console.log('\n=== killed again, then another file opened with the app ===');
    await crash();
    await start({ file: other });
    ok(await has(app, 'Another file.'), 'the file asked for is on screen');
    await sleep(1500);
    ok(copies().some(c => c.includes('MARK-ONE')), 'the recovered text is still kept');
    await chord(app, 'Tab');
    ok(await has(app, 'MARK-ONE'), 'and is in its own tab');
    await sleep(1200);
    ok(await unsaved(app), 'still unsaved (a long text came back marked saved before 0.30.3)');

    console.log('\n=== saved ===');
    await app.page.evaluate(() => postMsg('debug_save'));
    await until(() => read(doc).includes('MARK-ONE'), 8000);
    const want = lines.slice(); const at = want.findIndex((l, i) => read(doc).split('\r\n')[i] !== l);
    ok(at >= 0 && read(doc) === BASE.replace(want[at] + '\r\n', want[at] + ' MARK-ONE\r\n'), 'the file has the edit and nothing else has changed (line ' + at + ')');
    ok(await until(() => copies().length === 0, 4000), 'and the copy is gone');

    console.log('\n=== undone, then an ordinary exit ===');
    await type(app, ' MARK-TWO');
    for (let i = 0; i < 25 && await unsaved(app); i++) { await chord(app, 'KeyZ'); await sleep(40); }
    ok(await until(async () => !await unsaved(app) && copies().length === 0, 6000), 'undone back to the file: the copy is gone');
    const exited = await app.closeGracefully(12000); app = null;
    ok(exited && !fs.existsSync(recDir), 'after an ordinary exit there is no recovery folder');

    console.log('\n=== the file changed after the crash ===');
    await start({ file: doc });
    await type(app, ' MARK-THREE');
    await crash();
    const theirs = '# Someone else changed this\n';
    fs.writeFileSync(doc, theirs);
    await start({ env: { TYPOZEN_DISK_PROMPT: 'Cancel' } });
    ok(await has(app, 'MARK-THREE'), 'the typing is back');
    await app.page.evaluate(() => postMsg('debug_save'));
    await sleep(2500);
    ok(read(doc) === theirs, 'saving asks first; cancelled, the other change is still there');

    console.log('\n=== Privacy Mode ===');
    ok(copies().length === 1, 'premise: a copy is on disk');
    await app.page.evaluate(() => postMsg('debug_menu:click:mPrivacyMode'));
    ok(await until(() => !fs.existsSync(recDir), 4000), 'turning it on deletes it at once');
    await app.page.keyboard.type(' MARK-FOUR');
    await sleep(4000);
    ok(!fs.existsSync(recDir), 'and typing with it on writes none');
    await crash();
    await start();
    await sleep(1500);
    ok(!(await md(app)).includes('MARK-'), 'and nothing comes back');
} catch (e) {
    ok(false, 'stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    clearTimeout(deadline);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
