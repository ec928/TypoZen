/**
 * The cursor stays where it was put when the view changes: Preview, Source, Reader, one or two
 * columns, Scroll or Pages. Headless.
 *
 * On 2026-12-23 a click after "Scanned pages are read." on README line 209, then Source, moved the
 * cursor to line 203: the line at the top of the view, which the switch keeps in place, was
 * given the cursor as well.
 *
 * The cursor is put in place with a real click or key, and then a mark is typed: where it lands in
 * the file is where the cursor really was, whatever the page says about itself. Two pages first,
 * long documents first.
 *
 *   node tests/caret-stays-browser.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(appDir, f), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const README = read('README.md'), LARGE = read('tests/large-scroll-mixed.md');
let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}
const deadline = setTimeout(() => { console.error('DEADLINE'); process.exit(3); }, 170000);
const browser = await puppeteer.launch({ headless: 'new' });

// Every kind of line, in the middle of a long file. @ is where the cursor goes.
const KINDS = [
    ['a paragraph', 'Plain words before the @cursor and after.'],
    ['after bold in a list item', '- **Scanned pages are read.@** A page that is only a picture of text.'],
    ['a nested list item', '  - nested item with `code` and @more'],
    ['a task', '- [ ] a task to @do'],
    ['a heading', '### A heading with @words'],
    ['after a link', 'See [the site](https://example.com/a/page) for @details.'],
    ['a quote', '> quoted words @here'],
    ['the start of a line', '@Start of this line.'],
    ['the end of a line', 'End of this line.@'],
    ['code, third line', '```js\nconst one = 1;\nconst two@ = 2;\nconst three = 3;\n```'],
    ['a table cell', '| Name | Value |\n| --- | --- |\n| alpha | be@ta |\n| gamma | delta |'],
];

try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1300, height: 900 });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof finishLoadContent === 'function', { timeout: 15000 });
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    const settle = (ms = 200) => page.evaluate((ms) => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, ms)))), ms);
    const view = async (...cmds) => { for (const c of cmds) await page.evaluate((c) => handleCommand('view_set:' + c), c); await settle(); };
    const load = async (md, line) => {
        await page.evaluate((m) => finishLoadContent(m, false, false), md);
        await settle(120);
        await page.evaluate((l) => { goToReadingBlock(modelLocationFromDocumentLine(l).blockIndex); }, line);
        await settle(200);
    };
    /** Click where `text` (unique in the document) shows, `off` characters into it. */
    const clickAt = async (text, off) => {
        const at = await page.evaluate((text, off) => {
            const w = document.createTreeWalker(document.getElementById('editor'), NodeFilter.SHOW_TEXT);
            for (let n; (n = w.nextNode());) {
                const i = n.nodeValue.indexOf(text);
                if (i < 0) continue;
                const r = document.createRange();
                const p = i + off, end = p >= n.nodeValue.length;
                r.setStart(n, end ? p - 1 : p); r.setEnd(n, end ? p : p + 1);
                const b = r.getClientRects()[0];
                if (b && b.width) return { x: end ? b.right - 0.5 : b.left + 0.5, y: b.top + b.height / 2 };
            }
            return null;
        }, text, off);
        if (!at || at.x < 0 || at.x > 1300 || at.y < 0 || at.y > 900) throw new Error('not on screen: ' + text + ' ' + JSON.stringify(at));
        await page.mouse.click(at.x, at.y);
        await settle(60);
    };
    const status = () => page.evaluate(() => _lastCaretLine | 0);
    /** Is the cursor drawn inside the window's text area? */
    const shown = () => page.evaluate(() => {
        const box = document.getElementById('main-container').getBoundingClientRect();
        let r = null;
        if (state.mode === 'source') { const v = sourceEditor.view; r = v.coordsAtPos(v.state.selection.main.head); }
        else { const s = getSelection(); if (s.rangeCount && getAncestorBlock(s.anchorNode)) { const g = s.getRangeAt(0); r = g.getClientRects()[0] || getAncestorBlock(s.anchorNode).getBoundingClientRect(); } }
        return !!r && r.top >= box.top - 2 && r.bottom <= box.bottom + 2 && r.left >= box.left - 2 && r.left <= box.right + 2;
    });
    /** Type a mark and say where it went: line, and the text around it without its Markdown signs. */
    const mark = async () => {
        await page.keyboard.type('\u00a7');
        await settle(120);
        const md = await page.evaluate(() => state.mode === 'source' ? sourceEditor.value : getMarkdownContent(false));
        return at(md);
    };
    const at = (md) => {
        const i = md.indexOf('\u00a7');
        const ls = md.lastIndexOf('\n', i) + 1, le = (md.indexOf('\n', i) + 1 || md.length + 1) - 1;
        return { line: md.slice(0, i).split('\n').length, text: md.slice(ls, le).replace(/[*`]/g, '') };
    };
    const want = (src) => src.split('\n').find(l => l.includes('@')).replace('@', '\u00a7').replace(/[*`]/g, '');

    const LAYOUTS = [['two pages', 'columns:2', 'scroll:pagination'], ['1 column pages', 'columns:1', 'scroll:pagination'], ['scroll', 'columns:1', 'scroll:scroll']];

    console.log('\n=== Ed\'s case: the README, line of "Scanned pages are read." ===');
    const L209 = README.split('\n').findIndex(l => l.includes('**Scanned pages are read.**')) + 1;
    for (const [name, cols, scroll] of LAYOUTS) {
        await view('mode:preview', cols, scroll);
        await load(README, L209 - 6);
        await page.evaluate((l) => { if (isPaginatedLayout()) goToPageHoldingBlock(modelLocationFromDocumentLine(l).blockIndex); }, L209);
        await settle();
        await clickAt('Scanned pages are read.', 23);
        const ln0 = await status();
        await view('mode:source');
        const ln1 = await status(), seen1 = await shown();
        await view('mode:preview');
        const ln2 = await status(), seen2 = await shown();
        const m = await mark();
        assert(ln0 === L209 && ln1 === L209 && ln2 === L209, name + ': Ln stays ' + L209 + ' in Preview, Source and Preview again (' + [ln0, ln1, ln2] + ')');
        assert(seen1 && seen2, name + ': and the cursor is on screen in both (' + seen1 + ', ' + seen2 + ')');
        assert(m.line === L209 && m.text.startsWith('- Scanned pages are read.\u00a7 A page'), name + ': typing goes where it was (Ln ' + m.line + ': ' + m.text.slice(0, 40) + ')');
    }

    console.log('\n=== every kind of line, in a long file ===');
    const lines = LARGE.split('\n');
    let cut = 2400; while (lines[cut] !== '' || !lines[cut - 1]) cut++;
    for (const [name, cols, scroll] of LAYOUTS) {
        const bad = { source: [], back: [] };
        // One column of pages is laid out as two are: a few kinds are enough there.
        for (const [kind, src] of name === '1 column pages' ? KINDS.slice(-3) : KINDS) {
            const clean = src.replace('@', '');
            const md = lines.slice(0, cut).concat('', clean, '', lines.slice(cut)).join('\n');
            const line = cut + 2 + src.slice(0, src.indexOf('@')).split('\n').length - 1;
            const row = src.split('\n').find(l => l.includes('@'));
            // The run of plain text the cursor is in, as Preview shows it.
            const col = row.indexOf('@');
            const signs = /\]\([^)]*\)|[*`|>\]\[]|^\s*(?:[-#]+ )|\[ \] /g;
            let from = 0; for (let m; (m = signs.exec(row)) && m.index < col;) from = m.index + m[0].length;
            let to = row.length; const rest = row.slice(col + 1).search(/[*`|\[]/); if (rest >= 0) to = col + 1 + rest;
            const run = row.slice(from, to).replace('@', '').trim(), off = Math.min(run.length, col - from - (row.slice(from).length - row.slice(from).trimStart().length));
            const check = (trip, m, seen) => {
                if (m.line !== line || m.text !== want(src) || !seen) bad[trip].push(kind + ' -> Ln ' + m.line + ' (want ' + line + ') ' + JSON.stringify(m.text.slice(0, 60)) + (seen ? '' : ' OFF SCREEN'));
            };
            try {
                await view('mode:preview', cols, scroll);
                await load(md, line);
                await clickAt(run, off);
                await view('mode:source');
                // CodeMirror's own caret, read rather than typed at: the same trip goes on.
                check('source', at(await page.evaluate(() => { const v = sourceEditor.value, p = sourceEditor.selectionEnd; return v.slice(0, p) + '\u00a7' + v.slice(p); })), await shown());
                await view('mode:preview');
                const seen = await shown();
                check('back', await mark(), seen);
            } catch (e) { bad.back.push(kind + ': ' + e.message); }
        }
        assert(!bad.source.length, name + ': into Source, every kind' + (bad.source.length ? '\n         ' + bad.source.join('\n         ') : ''));
        assert(!bad.back.length, name + ': and back again' + (bad.back.length ? '\n         ' + bad.back.join('\n         ') : ''));
    }

    console.log('\n=== other changes of view ===');
    const P = 'The one line holding the cursor in this whole file.';
    const md = lines.slice(0, cut).concat('', P, '', lines.slice(cut)).join('\n'), line = cut + 2, off = 13;
    const wantText = P.slice(0, off) + '\u00a7' + P.slice(off);
    for (const [name, start, steps] of [
        ['two pages to one column', ['columns:2', 'scroll:pagination'], ['columns:1']],
        ['one column to two', ['columns:1', 'scroll:scroll'], ['columns:2']],
        ['Pages to Scroll', ['columns:1', 'scroll:pagination'], ['scroll:scroll']],
        ['Scroll to Pages', ['columns:1', 'scroll:scroll'], ['scroll:pagination']],
        ['to Reader and back', ['columns:2', 'scroll:pagination'], ['mode:reader', 'mode:preview']],
        ['Reader, then Source', ['columns:1', 'scroll:scroll'], ['mode:reader', 'mode:source']],
        ['Source, then two pages', ['columns:1', 'scroll:scroll'], ['mode:source', 'mode:preview', 'columns:2', 'scroll:pagination']],
    ]) {
        await view('mode:preview', ...start);
        await load(md, line);
        await clickAt(P, off);
        for (const s of steps) await view(s);
        const seen = await shown();
        const m = await mark();
        assert(m.line === line && m.text === wantText && seen, name + ' (Ln ' + m.line + ', want ' + line + (seen ? '' : ', off screen') + ': ' + m.text.slice(0, 40) + ')');
    }

    console.log('\n=== a selection, and a cursor left off screen ===');
    await view('mode:preview', 'columns:1', 'scroll:scroll');
    await load(md, line);
    await clickAt(P, 4);
    await page.keyboard.down('Shift'); for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight'); await page.keyboard.up('Shift');
    await view('mode:source');
    let sel = await page.evaluate(() => sourceEditor.value.slice(sourceEditor.selectionStart, sourceEditor.selectionEnd));
    assert(sel === 'one line', 'a selection is still selected in Source (' + JSON.stringify(sel) + ')');
    await view('mode:preview');
    sel = await page.evaluate(() => String(getSelection()));
    assert(sel === 'one line', 'and back in Preview (' + JSON.stringify(sel) + ')');

    // Scrolled away in Source: the view keeps its place, and the cursor its own.
    await load(md, line);
    await clickAt(P, off);
    await view('mode:source');
    await page.evaluate(() => sourceEditor.scrollToOffset(sourceOffsetAtHardLine(sourceEditor.value, 400), 0));
    await settle();
    await view('mode:preview');
    const top = await page.evaluate(() => hardLineFromPreviewViewport());
    assert(Math.abs(top - 400) <= 2, 'scrolled away, the view stays on what was being looked at (Ln ' + top + ')');
    // The mark is no key on the keyboard, so it arrives without a key press; type a real one first.
    await page.keyboard.type('x'); await page.keyboard.press('Backspace');
    const m = await mark();
    assert(m.line === line && m.text === wantText, 'and typing still goes to the cursor (Ln ' + m.line + ', want ' + line + ': ' + m.text.slice(0, 40) + ')');

    assert(!errs.length, 'no page errors (' + errs.slice(0, 2) + ')');
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    await browser.close();
    clearTimeout(deadline);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'CARET STAYS FAILED' : 'CARET STAYS PASSED');
process.exit(failed ? 1 : 0);
