/**
 * An HTML file edited in Source is a document like any other (0.30.3). Until then the host took
 * its name to mean "read-only page": Save refused it, and switching tabs, opening it again or
 * choosing Reader threw the edits away without asking.
 *
 * The real app, a 3,000-line page with a picture:
 *   unsaved edits survive a tab switch, opening the file again, Reader (cancelled) and a crash
 *   saving writes only the edit, and leaves the page's pictures alone
 * Reader's question is answered by TYPOZEN_DISK_PROMPT; closing with unsaved text asks in a
 * window no suite can click, so check that by hand.
 *
 *   RUN_APP_E2E=1 node tests/html-source-app.mjs     (hidden desktop)
 */
import fs from 'fs';
import path from 'path';
import { launchApp, profileFile, sleep } from './app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skipped (set RUN_APP_E2E=1)'); process.exit(0); }
const deadline = setTimeout(() => { console.error('  FAIL over budget (120 s)'); process.exit(1); }, 120000);
let passed = 0, failed = 0;
function ok(c, msg) { if (c) { passed++; console.log('  OK   ' + msg); } else { failed++; console.error('  FAIL ' + msg); } }
async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { } await sleep(120); }
    return null;
}

const lines = ['<!DOCTYPE html>', '<html><head><meta charset="utf-8"><title>Page</title></head><body>', '<img src="page-assets/pic.png">'];
for (let i = 0; i < 3000; i++) lines.push('<p class="row">Paragraph ' + i + ' * with_marks_ &amp; <b>bold</b></p>');
lines.push('</body></html>');
const BASE = lines.join('\r\n') + '\r\n';
const web = profileFile('page.html'), other = profileFile('other.md'), pic = profileFile(path.join('page-assets', 'pic.png'));
fs.mkdirSync(path.dirname(pic), { recursive: true });
fs.writeFileSync(web, BASE); fs.writeFileSync(other, '# Other\n\nAnother file.\n'); fs.writeFileSync(pic, 'picture');
const read = () => fs.readFileSync(web, 'utf8');

let app = null;
const menu = (item) => app.page.evaluate((a) => postMsg('debug_menu:click:' + a), item);
const open = (p) => app.page.evaluate((a) => postMsg('open_file_path:' + a), p);
const src = () => app.page.evaluate(() => state.mode === 'source' ? sourceEditor.value : '');
const has = (mark) => until(async () => (await src()).includes(mark), 10000);
const unsaved = () => app.page.evaluate(() => getDocumentDirtyFlag() === '1');
const chord = async (...keys) => {
    for (const k of keys.slice(0, -1)) await app.page.keyboard.down(k);
    await app.page.keyboard.press(keys[keys.length - 1]);
    for (const k of keys.slice(0, -1).reverse()) await app.page.keyboard.up(k);
};
async function type(mark) {
    await app.page.evaluate(() => {
        const p = sourceEditor.value.indexOf('Paragraph 1500 ') + 'Paragraph 1500'.length;
        sourceEditor.focus(); sourceEditor.setSelectionRange(p, p);
    });
    await app.page.keyboard.type(mark);
    await sleep(500);
}
const otherShown = () => until(() => app.page.evaluate(() => getMarkdownContent(false).includes('Another file.')), 8000);

try {
    app = await launchApp({ file: web, settleMs: 6000, env: { TYPOZEN_DISK_PROMPT: 'Cancel' } });
    await menu('mViewSource');
    ok(await has('Paragraph 2999 '), 'View > Source shows the markup');
    ok(!await unsaved(), 'as saved');
    await type(' EDIT-ONE');

    console.log('\n=== unsaved edits stay ===');
    await open(other);
    ok(await otherShown(), 'another file opened over it');
    await chord('Control', 'Tab');
    ok(await has('EDIT-ONE'), 'switching back: Source, with the edit');
    ok(await unsaved(), 'still unsaved');
    await open(other); await otherShown();
    await open(web);
    ok(await has('EDIT-ONE'), 'opening the file again shows that tab, with the edit');
    await menu('mViewReader');
    await sleep(1500);
    ok((await src()).includes('EDIT-ONE') && await unsaved(), 'Reader asks first; cancelled, the edit is still there');
    ok(read() === BASE, 'and the file is untouched throughout');

    console.log('\n=== saved ===');
    await app.page.evaluate(() => postMsg('debug_save'));
    ok(await until(() => read() === BASE.replace('Paragraph 1500 ', 'Paragraph 1500 EDIT-ONE '), 8000), 'the file has the edit and nothing else has changed');
    await sleep(500);
    ok(fs.existsSync(pic), "the page's picture is still in its folder");
    ok(!await unsaved(), 'and it shows as saved');

    console.log('\n=== a crash ===');
    const saved = read();
    await type(' EDIT-TWO');
    const rec = profileFile('recovery');
    ok(await until(() => fs.readdirSync(rec).some(n => fs.readFileSync(path.join(rec, n), 'utf8').includes('EDIT-TWO')), 8000), 'a recovery copy is kept');
    await app.close(); app = null;
    app = await launchApp({ settleMs: 6000 });
    ok(await has('EDIT-TWO') && await unsaved(), 'started again: back in Source, unsaved');
    ok(read() === saved, 'the file as last saved');
} catch (e) {
    ok(false, 'stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    clearTimeout(deadline);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
