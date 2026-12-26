/**
 * Find and Replace from the keyboard, in the large document, in every layout (2026-12-25).
 *
 * After Enter in Find, Preview gave the keyboard to the document: the next Backspace or letter
 * deleted or overwrote the hit, and Ctrl+Enter did not replace. Replace went back to the first hit
 * in the document and changed the same word again. Replace All went to the top of the document.
 *
 *   node tests/find-keys-browser.mjs                  TZ_ROOT=path: another build, as a control
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { settled, sleep, untilPage } from './settle.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.env.TZ_ROOT || path.join(here, '..');
const MD = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
const LAYOUTS = {
    pages: ['view_set:columns:2', 'view_set:scroll:pagination'],
    scroll1: ['view_set:columns:1', 'view_set:scroll:scroll'],
    source: ['view_set:mode:source']
};
let passed = 0, failed = 0;
const hardStop = setTimeout(() => { console.error('  FAIL over the 100 s budget'); process.exit(1); }, 100000);

const browser = await puppeteer.launch({ headless: 'new' });
async function run(lay) {
    const ok = (c, m) => { if (c) { passed++; console.log('  OK   ' + lay + ': ' + m); } else { failed++; console.error('  FAIL ' + lay + ': ' + m); } };
    const page = await (await browser.createBrowserContext()).newPage();
    await page.setViewport({ width: 1280, height: 900 });
    page.on('pageerror', e => ok(false, 'page threw ' + e.message));
    await page.goto('file:///' + path.join(root, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function', { timeout: 15000 });
    await page.evaluate(() => handleCommand('view_set:mode:preview'));
    await page.evaluate(m => loadMarkdownContent(m), MD); await settled(page);
    for (const c of LAYOUTS[lay]) { await page.evaluate(x => handleCommand(x), c); await settled(page); }
    const kb = page.keyboard, chord = async (m, k) => { await kb.down(m); await kb.press(k); await kb.up(m); };
    const text = () => page.evaluate(() => getMarkdownContent(false));
    const st = () => page.evaluate(() => ({ at: document.activeElement.id, find: document.getElementById('findInput').value, i: findState.index }));
    const top = () => page.evaluate(() => state.mode === 'source' ? hardLineFromSourceScrollTop() : hardLineFromPreviewViewport());
    const orig = await text();
    ok(orig === MD, 'the document is loaded whole');

    // Half way down, where the reader is.
    if (lay === 'source') await page.evaluate(() => { const p = sourceEditor.value.length >> 1; sourceEditor.focus(); sourceEditor.setSelectionRange(p, p); sourceEditor.scrollToOffset(p, 100); });
    else await page.evaluate(() => goToModelBlock(1500));
    await settled(page);
    const start = await top();
    await chord('Control', 'h');
    ok((await st()).at === 'findInput', 'Ctrl+H with nothing to find starts in Find');
    await kb.type('the', { delay: 20 }); await kb.press('Enter');
    const hit = async () => page.evaluate(() => getFindHaystack().haystack.slice(0, findState.matches[findState.index].start).split('\n').length);
    ok(start > 1000 && await hit() >= start - 1, 'the first Enter goes to a hit from here on, not at the top (line ' + await hit() + ', view ' + start + ')');
    await sleep(500);      // the late repaint is what took the keyboard
    const one = await st();
    ok(one.at === 'findInput', 'the keyboard stays in Find (' + one.at + ')');
    await kb.press('Backspace'); await kb.type('e'); await sleep(200);
    ok((await st()).find === 'the' && await text() === orig, 'Backspace and a letter change the search, not the document');

    // Replace: this hit, then on to the next, though the new text holds the old.
    await kb.press('Enter'); await sleep(400);
    await page.evaluate(() => { document.getElementById('replaceInput').value = 'then'; });
    const starts = await page.evaluate(() => findState.matches.map(m => m.start));
    const i = (await st()).i;
    for (let n = 0; n < 2; n++) { await chord('Control', 'Enter'); await settled(page); }
    const want = orig.slice(0, starts[i]) + 'then' + orig.slice(starts[i] + 3, starts[i + 1]) + 'then' + orig.slice(starts[i + 1] + 3);
    ok(await text() === want, 'Ctrl+Enter twice replaces this hit and the next one');
    ok((await st()).i === i + 2, 'and goes on to the one after');

    const before = await top();
    await kb.down('Alt'); await kb.press('Enter'); await kb.up('Alt'); await settled(page);
    ok(await text() === want.replace(/the/gi, 'then'), 'Replace All replaces every hit');
    ok(Math.abs(await top() - before) < 40, 'and stays where the reader is (line ' + before + ' -> ' + await top() + ')');
    await kb.press('Escape');
    for (let n = 0; n < 3; n++) { await chord('Control', 'z'); await settled(page); }
    ok(await text() === orig, 'undo gives the document back');
    // The last undo is of the first replacement, which can be a page back.
    ok(Math.abs(await top() - before) < 100, 'and stays there too (line ' + await top() + ')');

    // Escape leaves the hit selected.
    await chord('Control', 'f'); await sleep(200); await kb.press('Enter'); await sleep(400); await kb.press('Escape');
    const picked = await untilPage(page, () => (state.mode === 'source'
        ? sourceEditor.value.slice(sourceEditor.selectionStart, sourceEditor.selectionEnd) : getSelection().toString()).toLowerCase() === 'the', 2000);
    ok(picked, 'Escape leaves the hit selected in the document');
    await page.close();
}
await Promise.all(Object.keys(LAYOUTS).map(l => run(l).catch(e => { failed++; console.error('  FAIL ' + l + ' ' + e.message); })));
await browser.close();
clearTimeout(hardStop);
console.log('passed=' + passed + ' failed=' + failed + '\n' + (failed ? 'FIND KEYS FAILED' : 'FIND KEYS PASSED'));
process.exit(failed ? 1 : 0);
