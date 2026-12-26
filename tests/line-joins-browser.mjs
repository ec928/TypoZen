/**
 * Splitting and joining lines that are not plain text, spaces at a line's edges, and pictures.
 *
 * Every case presses the keys, in a short file and in one long enough that only part of it is
 * mounted, in two pages and in one column. All of these failed until 0.33.4:
 *   - Backspace or Delete joining a line onto a heading, list item, quote or bold text left the
 *     caret too far on, by the length of the marks;
 *   - Up beside a picture went to the top of the file, and Shift+Up selected everything above;
 *   - Enter after a picture pushed it down;
 *   - Tab over selected list items lost the selection, and a letter then joined other lines;
 *   - lines joined or deleted at bold, code or a link left "****" or "``" in the file;
 *   - text joined onto a rule made one line of the two;
 *   - "- [ ] task" typed on a new line lost its box;
 *   - spaces at a line's end were lost by Enter and Delete, or saved as no-break spaces, and
 *     spaces typed on an empty line multiplied.
 * And until after 0.33.8 a line of only spaces was drawn empty: a key there moved the spaces, or
 * acted on the next line.
 *
 *   node tests/line-joins-browser.mjs            TZ_ROOT=<folder> for another build's page
 */
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import puppeteer from 'puppeteer';
import { settled } from './settle.mjs';
import { LAYOUTS } from './layouts.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.env.TZ_ROOT || path.join(here, '..');
const pic = '![](' + pathToFileURL(path.join(here, 'large-scroll-mixed-assets', 'image-20260730-193422.png')).href + ')';
const P = (s) => s.replace(/PIC/g, () => pic);

// [name, lines, line to start on, keys, lines wanted]. "S+" is Shift, "C+" Ctrl; "|" types the rest.
const CASES = [
    ['Backspace onto bold', ['one **two**', 'three'], 1, 'Home Backspace |x', ['one **twox**three']],
    ['Delete after bold', ['one **two**', 'three'], 0, 'End Delete |x', ['one **twox**three']],
    ['Backspace onto a heading', ['# Title', 'next'], 1, 'Home Backspace |x', ['# Titlexnext']],
    ['Delete after a heading', ['# Title', 'next'], 0, 'End Delete |x', ['# Titlexnext']],
    ['Backspace onto a list item', ['- one', 'two'], 1, 'Home Backspace |x', ['- onextwo']],
    ['Delete after a list item', ['- one', '- two'], 0, 'End Delete |x', ['- onextwo']],
    ['Backspace onto a quote', ['> one', 'two'], 1, 'Home Backspace |x', ['> onextwo']],
    ['Backspace onto a link', ['a [b](http://e.org) c', 'two'], 1, 'Home Backspace |x', ['a [b](http://e.org) cxtwo']],
    ['Delete keeps the next line\'s spaces', ['one', ' two'], 0, 'End Delete |x', ['onex two']],
    ['Enter keeps spaces after the caret', ['one two  ', 'end'], 0, 'Home ArrowRight ArrowRight ArrowRight Enter', ['one', ' two  ', 'end']],
    ['spaces on a new bullet, deleted down into a line', ['- one', 'two', 'end'], 0, 'End Enter Space Space S+ArrowDown S+Home Delete |x', ['- one', 'xtwo', 'end']],
    ['a cut that ends after a space typed on an empty line', ['a', '', '', '', 'b'], 3, 'Space S+ArrowLeft S+ArrowLeft S+ArrowLeft Delete', ['a', '', 'b']],
    ['a cut that ends after a space typed under a line', ['a', '', 'b'], 1, 'Space S+ArrowLeft S+ArrowLeft Delete', ['a', 'b']],
    ['typing over a cut before a line\'s last space', ['ab', 'cdef ', 'two'], 0, 'Home ArrowRight S+ArrowDown S+End S+ArrowLeft |s', ['as ', 'two']],
    ['a cut before a line\'s last space', ['ab', 'cdef ', 'two'], 0, 'Home ArrowRight S+ArrowDown S+End S+ArrowLeft Delete', ['a ', 'two']],
    ['a line of one space: split and joined', ['one', ' ', 'end'], 1, 'Home |mm Home ArrowRight Enter Backspace |x', ['one', 'mxm ', 'end']],
    ['a line of one space: selected, and Enter', ['one', ' ', 'end'], 1, 'Home S+End Enter', ['one', '', '', 'end']],
    ['a line of two spaces: a letter after them', ['one', '  ', 'end'], 1, 'End |x', ['one', '  x', 'end']],
    ['a line of one space: Backspace takes the space', ['one', ' ', 'end'], 1, 'End Backspace |x', ['one', 'x', 'end']],
    ['a line of one space: Delete takes the space', ['one', ' ', 'end'], 1, 'Home Delete |x', ['one', 'x', 'end']],
    ['spaces on an empty line', ['one', '', 'two'], 1, 'Space Space Space Backspace Backspace Backspace', ['one', '', 'two']],
    ['Enter in bold and back', ['**bold word**'], 0, 'Home ArrowRight ArrowRight Enter Backspace', ['**bold word**']],
    ['Backspace, bold onto bold', ['x **b**', '**c** d'], 1, 'Home Backspace', ['x **bc** d']],
    ['Delete over bold lines', ['**b**', '**c**', 'd'], 0, 'Home S+ArrowDown S+End Delete |x', ['x', 'd']],
    ['Delete over a last line of code', ['b', '`c`', 'd'], 0, 'Home S+ArrowDown S+End Delete |x', ['x', 'd']],
    ['Enter at the end of shortened bold', ['a **b cd**'], 0, 'End Backspace Backspace Enter |x', ['a **b** ', 'x']],
    ['Enter over a bold word', ['a **bcd** e'], 0, 'Home ArrowRight ArrowRight S+ArrowRight S+ArrowRight S+ArrowRight Enter |x', ['a ', 'x e']],
    ['cut and paste from mid-line keeps bold', ['x a **b**', 'c d'], 0, 'Home ArrowRight S+End C+x C+v', ['x a **b**', 'c d']],
    ['cut and paste list items', ['- a', '- b', 'end'], 0, 'Home S+ArrowDown S+End C+x C+v |x', ['- a', '- bx', 'end']],
    ['a heading pasted into a line', ['# h', 'word'], 0, 'Home S+End C+c ArrowDown End C+v |x', ['# h', 'word# hx']],
    ['Backspace after a rule', ['a', '---', 'b'], 2, 'Home Backspace |x', ['a', 'xb']],
    ['Delete before a rule', ['a', '---', 'b'], 0, 'End Delete |x', ['ax', 'b']],
    ['a task typed on an empty line', ['a', '', 'b'], 1, '|- Space |[ Space |] Space |milk', ['a', '- [ ] milk', 'b']],
    ['a "-" typed and deleted', ['a', '', 'b'], 1, '|- Space |milk Home Delete Delete', ['a', 'milk', 'b']],
    ['Ctrl+Z after Shift+Tab takes back one step', ['a', '- b', 'c'], 0, 'End |q ArrowDown End |x S+Tab C+z', ['aq', '- b', 'c']],
    ['Tab over list items keeps them selected', ['- one', '- two', '- three', 'end'], 0, 'Home S+ArrowDown S+End Tab Tab |x', ['    - x', '- three', 'end']],
    ['Up from a picture', ['above', 'PIC', 'below'], 1, 'Home ArrowUp |x', ['xabove', 'PIC', 'below']],
    ['Shift+Up from before a picture', ['top', 'above', 'PIC'], 2, 'Home S+ArrowUp |x', ['top', 'xPIC']],
    ['Shift+Up from after a picture', ['top', 'above', 'PIC', 'end'], 2, 'End S+ArrowUp |x', ['top', 'x', 'end']],
    ['Enter after a picture', ['PIC', 'end'], 0, 'End Enter |x', ['PIC', 'x', 'end']],
    ['Enter before a picture', ['top', 'PIC'], 1, 'Home Enter |x', ['top', '', 'xPIC']],
    ['End goes past a picture', ['PIC', 'end'], 0, 'Home End |x', ['PICx', 'end']],
    ['Backspace before a picture', ['top', 'PIC'], 1, 'Home Backspace |x', ['topxPIC']],
    ['Delete after a picture', ['PIC', 'end'], 0, 'End Delete |x', ['PICxend']],
    ['Backspace after a picture', ['PIC', 'end'], 0, 'End Backspace |x', ['x', 'end']],
    ['Shift+Down from after a picture', ['PIC', 'mid', 'end'], 0, 'End S+ArrowDown S+End |x', ['PICx', 'end']],
    ['Shift+End takes a picture in', ['a', 'PIC', 'b'], 1, 'Home S+End Delete |x', ['a', 'x', 'b']],
    ['deleting words with a picture', ['abPICcd'], 0, 'Home ArrowRight S+ArrowRight S+ArrowRight S+ArrowRight Delete |x', ['axcd']],
    ['typing where words before a picture were', ['abPICcd'], 0, 'Home S+ArrowRight S+ArrowRight Delete |x', ['xPICcd']],
    ['deleting one of two pictures', ['PICPIC', 'b'], 0, 'Home Delete |x', ['xPIC', 'b']],
    ['copy of a letter before a picture', ['abPICcd'], 0, 'Home ArrowRight S+ArrowRight C+c End C+v |x', ['abbxPICcd']],
    ['copy and paste of words with a picture', ['abPICcd'], 0, 'Home ArrowRight S+ArrowRight S+ArrowRight S+ArrowRight C+x C+v |x', ['abPICxcd']],
    ['a picture pasted into a line', ['PIC', 'abc'], 0, 'Home S+End C+c ArrowDown Home ArrowRight C+v |x', ['PIC', 'aPICxbc']],
    ['bold on a line starting bold-italic', ['***x*** y'], 0, 'End C+b', ['***x* y**']],
    ['undo gives a picture back', ['top', 'PIC', 'end'], 1, 'End S+ArrowUp S+Home |x C+z', ['top', 'PIC', 'end']],
];
const filler = Array.from({ length: 1100 }, (_, i) => i % 2 ? '' : 'filler line ' + i);

let failed = 0, passed = 0;
// A browser each: pages of one browser take the keyboard focus from each other.
async function run(size, layoutName, command) {
    const browser = await puppeteer.launch({ headless: 'new' });
    try { await runCases(browser, size, layoutName, command); } finally { await browser.close(); }
}
async function runCases(browser, size, layoutName, command) {
    try { await browser.defaultBrowserContext().overridePermissions('file://', ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']); } catch (e) { }
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    page.on('pageerror', e => { failed++; console.error('  FAIL page threw: ' + e.message); });
    await page.goto(pathToFileURL(path.join(root, 'TypoZen_Template.html')).href, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function', { timeout: 15000 });
    const kb = page.keyboard, pad = size === 'long' ? filler : ['filler', ''];
    for (const [name, lines, at, keys, want] of CASES) {
        await page.evaluate(md => loadMarkdownContent(md), [...pad, ...lines.map(P), '', ...pad].join('\n'));
        await page.evaluate(x => handleCommand(x), command);
        await page.evaluate(i => goToModelBlock(i), at + pad.length);
        await settled(page);
        // On a busy computer the jump takes longer than settled() waits.
        await page.waitForSelector('#editor .block[data-model-index="' + (at + pad.length) + '"]', { timeout: 10000 });
        await page.evaluate(i => focusBlock(editor.querySelector('.block[data-model-index="' + i + '"]'), 0), at + pad.length);
        await settled(page);
        for (const k of keys.split(' ')) {
            if (k[0] === '|') await kb.type(k.slice(1));
            else if (/^[SC]\+/.test(k)) { const m = k[0] === 'S' ? 'Shift' : 'Control'; await kb.down(m); await kb.press(k.slice(2)); await kb.up(m); }
            else await kb.press(k);
            await settled(page);
        }
        const got = (await page.evaluate(() => getMarkdownContent(false))).replace(/\n+$/, '');
        const exp = [...pad, ...want.map(P), '', ...pad].join('\n').replace(/\n+$/, '');
        if (got === exp) { passed++; continue; }
        failed++;
        const g = got.split('\n');
        console.error('  FAIL ' + name + ' (' + size + ' file, ' + layoutName + ')\n         got  '
            + JSON.stringify(g.slice(pad.length, pad.length + want.length + 2)).split(pic).join('PIC') + '\n         want ' + JSON.stringify(want));
    }
}
await Promise.all(['long', 'short'].flatMap(size => Object.entries(LAYOUTS).map(([n, c]) => run(size, n, c))));
console.log(passed + ' passed, ' + failed + ' failed');
console.log(failed ? 'LINE JOINS FAILED' : 'LINE JOINS PASSED');
process.exit(failed ? 1 : 0);
