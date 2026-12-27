/**
 * The caret and the keyboard stay with the text.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, appDir, sleep } from './page-suite.mjs';
import { LARGE } from './large-pad.mjs';
import { settled } from './settle.mjs';
import { setLayout, layoutCmd, LAYOUTS } from './layouts.mjs';

// The cursor stays where it was put when the view changes: Preview, Source, Reader, one or two
// columns, Scroll or Pages. Headless.
//
// On 2026-12-23 a click after "Scanned pages are read." on README line 209, then Source, moved the
// cursor to line 203: the line at the top of the view, which the switch keeps in place, was
// given the cursor as well.
//
// The cursor is put in place with a real click or key, and then a mark is typed: where it lands in
// the file is where the cursor really was, whatever the page says about itself. Two pages first,
// long documents first.
group('The caret stays across views', { seconds: 170, width: 1300 }, async ({ page, ok: assert }) => {
    const read = (f) => fs.readFileSync(path.join(appDir, f), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const README = read('README.md'), LARGE = read('tests/large-scroll-mixed.md');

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

    const LAYOUTS = [['two pages', 'layout:pages'], ['1 column pages', 'layout:page'], ['scroll', 'layout:scroll']];

    console.log('\n=== Ed\'s case: the README, line of "Scanned pages are read." ===');
    const L209 = README.split('\n').findIndex(l => l.includes('**Scanned pages are read.**')) + 1;
    for (const [name, layout] of LAYOUTS) {
        await view('mode:preview', layout);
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
    for (const [name, layout] of LAYOUTS) {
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
                await view('mode:preview', layout);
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
        ['two pages to one', 'layout:pages', ['layout:page']],
        ['one column to two pages', 'layout:scroll', ['layout:pages']],
        ['Pages to Scroll', 'layout:page', ['layout:scroll']],
        ['Scroll to Pages', 'layout:scroll', ['layout:page']],
        ['to Reader and back', 'layout:pages', ['mode:reader', 'mode:preview']],
        ['Reader, then Source', 'layout:scroll', ['mode:reader', 'mode:source']],
        ['Source, then two pages', 'layout:scroll', ['mode:source', 'mode:preview', 'layout:pages']],
    ]) {
        await view('mode:preview', start);
        await load(md, line);
        await clickAt(P, off);
        for (const s of steps) await view(s);
        const seen = await shown();
        const m = await mark();
        assert(m.line === line && m.text === wantText && seen, name + ' (Ln ' + m.line + ', want ' + line + (seen ? '' : ', off screen') + ': ' + m.text.slice(0, 40) + ')');
    }

    console.log('\n=== a selection, and a cursor left off screen ===');
    await view('mode:preview', 'layout:scroll');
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
});

// Panels, jumps, task boxes, links and window sizes give the writer back their place, in the
// large document (2026-12-25).
//
// After F1, Ctrl+F or Ctrl+G and Esc, the next letter went hundreds of lines away (Pages) or
// nowhere (scroll). After an outline click in Pages it went nowhere. A task ticked in Pages was
// lost when its page was left. Changing a link's address dropped its title. An address or a file
// name with brackets stopped at the first one. Resizing the window lost the reading place.
const FIX = ['Alpha task intro line', '', '- [ ] first task', '- [ ] second task', '',
    'Links: [the **site**](https://a.com/x) and [titled](https://x.org/p "My title") and [paren](https://en.wikipedia.org/wiki/A_(b)) end.', '',
    'Pic ![shot](photo (1).png) and `[no](x)` then [real](http://r.com) end.', '',
    '| Name | Code | Last |', '| --- | --- | --- |', '| short |', ''];
const lines = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
let at = 2300;
while (lines[at] !== '' || /^[|>`\-]/.test(lines[at + 1] || '')) at++;
const MD = [...lines.slice(0, at), '', ...FIX, ...lines.slice(at + 1)].join('\n');
/** The page with the document in it, and what the cases below do to it. */
async function reading(page, ok, lay) {
    await page.evaluate(() => handleCommand('view_set:mode:preview'));
    await page.evaluate(m => loadMarkdownContent(m), MD); await settled(page);
    await setLayout(page, lay); await settled(page);
    const kb = page.keyboard, chord = async (m, k) => { await kb.down(m); await kb.press(k); await kb.up(m); };
    const text = () => page.evaluate(() => getMarkdownContent(false));
    const cmd = c => page.evaluate(x => handleCommand(x), c);
    const orig = await text();
    const go = async s => {
        await page.evaluate(x => goToModelBlock(DocumentModel.blocks.findIndex(b => b.raw.includes(x))), s);
        await settled(page); await sleep(250);
    };
    /** Middle of the nth sel in the line holding s. */
    const point = (s, sel, n = 0) => page.evaluate((s, sel, n) => {
        const i = DocumentModel.blocks.findIndex(b => b.raw.includes(s));
        const t = editor.querySelector('.block[data-model-index="' + i + '"]').querySelectorAll(sel)[n];
        const r = t.getClientRects()[0];
        return [r.left + r.width / 2, r.top + r.height / 2];
    }, s, sel, n);
    /** The lines that differ from the start, as they are now. */
    const changed = async () => { const a = orig.split('\n'), b = (await text()).split('\n'); return b.filter((l, i) => l !== a[i]).slice(0, 3).join(' / '); };
    const undo = async () => {
        for (let k = 0; k < 4 && await text() !== orig; k++) { await chord('Control', 'z'); await sleep(150); await settled(page); }
        if (await text() !== orig) ok(false, 'undo gives the document back (' + (await changed()).slice(0, 120) + ')');
    };
    const caretOnAlpha = async () => { await go('Alpha task'); await page.mouse.click(...await point('Alpha task', 'p')); await kb.press('End'); await sleep(100); };
    return { kb, chord, text, cmd, orig, go, point, changed, undo, caretOnAlpha };
}
for (const lay of ['pages', 'scroll']) group('Panels and jumps give the caret back, ' + lay, { width: 1280 }, async ({ page, ok }) => {
    const { kb, chord, cmd, changed, undo, caretOnAlpha } = await reading(page, ok, lay);
    for (const [name, open] of [['F1', () => kb.press('F1')], ['Ctrl+F', () => chord('Control', 'f')], ['Ctrl+G', () => chord('Control', 'g')],
        ['Ctrl+K', () => chord('Control', 'k')], ['About', () => cmd('help_about')], ['Search in the sidebar', () => cmd('show_search')], ['Outline', () => cmd('show_outline')]]) {
        await caretOnAlpha();
        await open(); await sleep(250); await kb.press('Escape'); await sleep(200);
        await kb.type('Q'); await sleep(120);
        ok(await changed() === 'Alpha task intro lineQ', name + ' then Esc: the next letter goes where the caret was (' + (await changed()).slice(0, 80) + ')');
        await undo();
    }
    // Reading somewhere else meanwhile: closing the panel leaves the view there, and only the
    // letter goes back to the caret.
    const seen = () => page.evaluate(() => {
        const e = [...editor.querySelectorAll('.block')].find(b => { const r = b.getClientRects()[0]; return r && r.height && r.bottom > 60 && r.left >= 0 && r.left < innerWidth && b.textContent.trim(); });
        return e ? e.getAttribute('data-model-index') : null;
    });
    for (const [name, open] of [['F1', () => kb.press('F1')], ['Ctrl+F', () => chord('Control', 'f')]]) for (const turns of [3, 40]) {
        await caretOnAlpha(); await page.mouse.move(700, 400);
        for (let k = 0; k < turns; k++) { await page.mouse.wheel({ deltaY: 600 }); await sleep(lay === 'pages' ? 25 : 8); }
        await settled(page); await sleep(400);
        const was = await seen();
        await open(); await sleep(250); await kb.press('Escape'); await sleep(400);
        const now = await seen();
        await kb.type('Q'); await sleep(250);
        const c = await changed();
        ok(was != null && now === was && c === 'Alpha task intro lineQ', name + ' then Esc, scrolled ' + turns + ' away from the caret: the view stays (' + was + ' -> ' + now + '), the letter goes to the caret (' + c.slice(0, 60) + ')');
        await undo();
    }
    // The outline, to a heading in another part of the file and to one near by.
    for (const back of [300, 20]) {
        await caretOnAlpha(); await cmd('show_outline'); await sleep(300);
        const title = await page.evaluate(back => {
            const here = DocumentModel.blocks.findIndex(b => b.raw.startsWith('Alpha task'));
            const e = [...document.querySelectorAll('.outline-item[data-bi]')].filter(e => +e.dataset.bi < here - back).pop();
            e.scrollIntoView({ block: 'center' });
            const r = e.getBoundingClientRect(); window.__pt = [r.left + 40, r.top + r.height / 2];
            return e.textContent;
        }, back);
        await page.mouse.click(...await page.evaluate(() => window.__pt)); await settled(page); await sleep(250);
        await kb.type('Q'); await sleep(150);
        ok(await changed() === '## Q' + title, 'a letter after clicking "' + title + '" in the outline goes to that heading (' + (await changed()).slice(0, 80) + ')');
        await undo();
    }
});

for (const lay of ['pages', 'scroll']) group('Ticks, links and cells keep the caret, ' + lay, { width: 1280 }, async ({ page, ok }) => {
    const { kb, chord, text, orig, go, point, changed, undo, caretOnAlpha } = await reading(page, ok, lay);
    await caretOnAlpha();
    await page.mouse.click(...await point('first task', '.task-checkbox')); await sleep(150);
    await kb.type('Q'); await sleep(100);
    ok(await changed() === 'Alpha task intro lineQ / - [x] first task', 'ticking a task leaves the caret where it was (' + (await changed()).slice(0, 80) + ')');
    await undo();
    await go('first task');
    await page.mouse.click(...await point('first task', '.task-checkbox'));
    await page.evaluate(() => goToModelBlock(50)); await settled(page); await sleep(200);
    ok(await changed() === '- [x] first task', 'the tick is kept after leaving its page');
    await undo();

    ok(await page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = parseInline('![shot](photo (1).png) x'); return d.querySelector('img').getAttribute('data-src') + d.textContent; }) === 'photo (1).png x', 'a picture named "photo (1).png" is the whole name');
    const edit = async (s, n, url) => {
        await go(s); await page.mouse.move(5, 5); await page.mouse.move(...await point(s, 'a', n));
        await page.waitForFunction(() => !document.getElementById('linkPop').hidden, { timeout: 3000 });
        const e = await page.evaluate(() => { const r = document.getElementById('linkPopEdit').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
        await page.mouse.move(e[0], e[1], { steps: 3 }); await page.mouse.click(e[0], e[1]); await sleep(120);
        if (url) { await chord('Control', 'a'); await kb.type(url); }
        await kb.press('Enter'); await sleep(200);
    };
    const L = FIX[5], P = FIX[7];
    for (const [s, n, was, now] of [['Links: [the', 0, '(https://a.com/x)', '(http://n.org)'], ['Links: [the', 1, '(https://x.org/p "My title")', '(http://n.org "My title")'],
        ['Links: [the', 2, '(https://en.wikipedia.org/wiki/A_(b))', '(http://n.org)'], ['Pic ![shot', 0, '(http://r.com)', '(http://n.org)']]) {
        const line = s[0] === 'L' ? L : P;
        await edit(s, n, '');
        ok(await text() === orig, 'OK in Edit Link with nothing changed changes nothing: ' + was + ' ' + await changed());
        await edit(s, n, 'http://n.org'); await kb.type('Q'); await sleep(120);
        ok(await changed() === line.replace(was, now + 'Q'), 'a new address for ' + was + ' changes only that, and the caret is after the link (' + (await changed()).slice(0, 160) + ')');
        await undo();
    }
    await go('| short |');
    await page.mouse.click(...await point('| short |', 'td', 1)); await kb.type('Q'); await sleep(120);
    ok(await changed() === '| short | Q |  |', 'typing in a short table row keeps it closed (' + await changed() + ')');
    await undo();
});

group('The text stays when the window changes size, scroll', { width: 1280 }, async ({ page, ok }) => {
    const { text, cmd, go } = await reading(page, ok, 'scroll');
    const top = () => page.evaluate(() => { const v = scrollingBlockAtTop(); return [v.el.getAttribute('data-model-index'), Math.round(v.top)]; });
    await cmd('wide'); await settled(page); await go('Alpha task'); await sleep(900);
    await page.mouse.move(600, 400); await page.mouse.wheel({ deltaY: 130 }); await sleep(400);
    const [i, y] = await top();
    for (const sizes of [[[900, 700]], [[1000, 800], [1150, 850], [1280, 900]]]) {
        for (const [width, height] of sizes) { await page.setViewport({ width, height }); await sleep(30); }
        await sleep(500);
        const now = await page.evaluate(i => { const e = lineOnPage(+i); return e ? Math.round(e.getBoundingClientRect().top) : null; }, i);
        ok(now != null && Math.abs(now - y) <= 8, 'the text being read stays put when the window becomes ' + sizes[sizes.length - 1].join(' x ') + ' (' + y + ' -> ' + now + ')');
    }
});

// The caret and keyboard focus after a menu, and after a paste.
//
// Alt+F, S opens File and invokes Save. The menu takes focus from the WebView, and
// Chromium drops the selection on blur, so the caret is gone until a click. A paste
// in that state inserted nothing and left the caret at the start of a line.
//
// The WPF menu itself is not in this page. The test does what the menu does to the
// document: blur it and clear the selection, then ask for the caret back.
group('The keyboard comes back', {}, async ({ page, ok: assert }) => {
    await page.waitForFunction(() => typeof handleCommand === 'function' && typeof restoreEditorFocusAfterChrome === 'function', { timeout: 15000 });

    const lost = await page.evaluate(() => {
        loadMarkdownContent('Hello world here.\n\nSecond paragraph stays.\n');
        const block = document.querySelector('#editor .block');
        editor.focus();
        setCaretAtOffset(block, 6);
        rememberSelection(true);
        editor.blur();
        getSelection().removeAllRanges();
        const gone = getSelection().rangeCount === 0;
        handleCommand('restore_editor_focus');
        const sel = getSelection();
        const pre = document.createRange();
        pre.selectNodeContents(block);
        pre.setEnd(sel.anchorNode, sel.anchorOffset);
        return {
            gone,
            active: document.activeElement && document.activeElement.id,
            inFirst: !!(sel.anchorNode && block.contains(sel.anchorNode)),
            off: pre.toString().length,
            md: getMarkdownContent(false)
        };
    });
    assert(lost.gone, 'blurring the editor clears the selection, as the File menu does');
    assert(lost.active === 'editor', 'restore puts keyboard focus back on the editor  (' + lost.active + ')');
    assert(lost.inFirst && lost.off === 6, 'the caret is back at "world", not at the start  (off ' + lost.off + ')');
    assert(lost.md.indexOf('Hello world here.') === 0, 'restore does not change the text');

    await new Promise(r => setTimeout(r, 400));      // the page's own start-up focus
    // A document nobody has clicked in: the caret starts in the text on screen, not in the corner of
    // the page, where Delete did nothing and Right skipped the first line (Ed, 2026-12-26).
    for (const [layout, lines] of [['pages', 2500], ['page', 300], ['scroll', 2500], ['scroll', 300]]) {
        const name = layout + ', ' + lines + ' lines: ';
        const start = await page.evaluate(async (c, n) => {
            const frame = () => new Promise(r => setTimeout(r, 250));
            handleCommand(c);
            await new Promise(r => setTimeout(r, 900));      // the view being left is put back over several frames
            editor.blur(); getSelection().removeAllRanges();
            loadMarkdownContent('# Title\n\n' + Array.from({ length: n }, (_, i) => 'Line ' + i + ' has some words in it.').join('\n\n') + '\n');
            await frame();
            editor.focus(); await frame();
            const at = () => { const q = getSelection(), b = getAncestorBlock(q.anchorNode); return { line: b ? b.textContent : null, off: q.anchorOffset, shown: viewCaretIsShown() }; };
            const first = at(), carried = window.tzTabCaret();
            goToModelBlock(150); await frame();
            return { first, carried };
        }, layoutCmd(layout), lines);
        assert(start.first.line === 'Title' && start.first.off === 0 && start.first.shown, name + 'the caret starts in the first line ' + JSON.stringify(start.first));
        assert(start.carried === '', name + 'and is not taken for a place the reader chose');
        const before = await page.evaluate(() => getMarkdownContent(false));
        await page.keyboard.press('Delete'); await new Promise(r => setTimeout(r, 250));
        const cut = await page.evaluate(() => ({ md: getMarkdownContent(false), shown: viewCaretIsShown(), line: (getAncestorBlock(getSelection().anchorNode) || {}).textContent }));
        assert(cut.md.length === before.length - 1 && cut.shown && /^(ine|Line) \d+ has/.test(cut.line || ''), name + 'after moving on, Delete acts on the first line on screen, blank or not (' + cut.line + ')');
    }
    await setLayout(page, 'scroll');

    const pasted = await page.evaluate(() => {
        loadMarkdownContent('Hello world here.\n\nSecond paragraph stays.\n');
        const block = document.querySelector('#editor .block');
        editor.focus();
        setCaretAtOffset(block, 6);
        rememberSelection(true);
        editor.blur();
        getSelection().removeAllRanges();
        insertPastedPlainText('beautiful ');
        const sel = getSelection();
        const host = document.querySelector('#editor .block');
        let off = -1;
        try {
            const pre = document.createRange();
            pre.selectNodeContents(host);
            pre.setEnd(sel.anchorNode, sel.anchorOffset);
            off = pre.toString().length;
        } catch (e) {}
        return {
            active: document.activeElement && document.activeElement.id,
            inEditor: !!(sel.anchorNode && editor.contains(sel.anchorNode)),
            off,
            md: getMarkdownContent(false)
        };
    });
    assert(pasted.md.indexOf('Hello beautiful world here.') === 0,
        'a paste after the caret was taken still lands where the caret was  (' + JSON.stringify(pasted.md.split('\n')[0]) + ')');
    assert(pasted.active === 'editor' && pasted.inEditor, 'and the caret stays in the editor afterwards');
    assert(pasted.off === 16, 'the caret is after the pasted word  (off ' + pasted.off + ')');

    const kept = await page.evaluate(() => {
        handleCommand('find');
        const before = document.activeElement && document.activeElement.id;
        handleCommand('restore_editor_focus');
        return { before, after: document.activeElement && document.activeElement.id };
    });
    assert(kept.before === 'findInput' && kept.after === 'findInput',
        'Find keeps focus when a menu closes  (before ' + kept.before + ', after ' + kept.after + ')');

    const source = await page.evaluate(() => {
        handleCommand('mode_to_source');
        sourceEditor.focus();
        sourceEditor.setSelectionRange(4, 4);
        rememberSelection(true);
        sourceEditor.blur();
        handleCommand('restore_editor_focus');
        return {
            focused: typeof isSourceFocused === 'function' && isSourceFocused(),
            start: sourceEditor.selectionStart,
            end: sourceEditor.selectionEnd
        };
    });
    assert(source.focused, 'Source gets the keyboard back too');
    assert(source.start === 4 && source.end === 4, 'the Source caret is restored  (' + source.start + ')');
});

// Edits on real documents, large first, in every layout: what must always hold (2026-11-22).
//
// The editing bugs live where Preview holds only a window of a long document, so this sweeps a
// LARGE document (large-scroll-mixed.md, 4,582 lines, past the windowing thresholds) in
// two-page and 1-column Preview, and then the README once, small, as the quick
// check of the easy case (Ed, 2026-11-22: "use large documents for most edit testing, THEN a
// quick check on the small doc"). Real keys at seeded positions; for every edit:
//   - the caret is still in a line that is in the page, and the next typed letter lands
//     exactly once, beside the edit (0.22.8: Delete on an empty line of a long document left
//     no caret at all, and the next letter went nowhere);
//   - only lines near the edit change;
//   - Undo gives the file back exactly;
//   - a block format at a caret gives the same file in Preview as in Source.
// Seeded, so a failure repeats.
group('Every view, every edit', { seconds: 280, width: 1400, host: true }, async ({ page, ok, doc }) => {
    const PER = +(process.env.SWEEP_PER || 1);
    let seed = +(process.env.SWEEP_SEED || 20261122);
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    // On a line of text (caret at a seeded offset), and on an empty line between lines of text.
    const TEXT_EDITS = ['type', 'enter', 'enter-at-end', 'delete-at-end', 'backspace-start', 'over-word', 'over-2-lines', 'paste-plain-2', 'paste-rich', 'bold-word', 'h2', 'quote', 'list'];
    const EMPTY_EDITS = ['delete-on-empty', 'backspace-on-empty', 'enter-on-empty', 'type-on-empty'];
    // On a heading, quote, bullet, task or numbered line: its own handlers (marker strip, outdent,
    // renumbering) run for these keys.
    const MARKER_EDITS = ['backspace-start', 'enter-at-end', 'delete-at-end', 'type', 'enter'];
    const BLOCK = new Set(['h2', 'quote', 'list']);
    const RUNS = [
        { file: path.join(here, 'large-scroll-mixed.md'), name: 'large', layouts: Object.keys(LAYOUTS), per: PER },
        { file: path.join(here, '..', 'README.md'), name: 'README', layouts: ['1-column'], per: 1 },
    ];
    const fail = (msg) => ok(false, msg);
    let done = 0;
    function region(a, b) {
        const A = a.split('\n'), Bl = b.split('\n');
        let p = 0; while (p < A.length && p < Bl.length && A[p] === Bl[p]) p++;
        let s = 0; while (s < A.length - p && s < Bl.length - p && A[A.length - 1 - s] === Bl[Bl.length - 1 - s]) s++;
        return { from: p, to: A.length - s };
    }
    const quiet = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 40)))));
    const key = async (k, mod) => { if (mod) await page.keyboard.down(mod); await page.keyboard.press(k); if (mod) await page.keyboard.up(mod); };
    const caretLive = () => page.evaluate(() => {
        const s = getSelection();
        if (!s || !s.rangeCount || !s.anchorNode) return 'no selection';
        if (!document.getElementById('editor').contains(s.anchorNode)) return 'caret in a node that is not in the page';
        if (!getAncestorBlock(s.anchorNode)) return 'caret not in a line';
        return '';
    });

    for (const run of RUNS) {
        const text = fs.readFileSync(run.file, 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
        for (const layout of run.layouts) {
            const cmd = LAYOUTS[layout];
            const load = async () => {
                await page.evaluate((t, c) => { setSourceDocExt('md'); if (state.mode !== 'wysiwyg') handleCommand('view_set:mode:wysiwyg'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, text, cmd);
                await quiet(); await quiet();
            };
            await load();
            const orig = await doc();
            const picks = await page.evaluate(() => {
                const ok = (r) => r.indexOf('\n') < 0 && r.trim().length >= 12 && !/^\s*(`{3}|\||<|#|>|[-*+] |\d+\. )/.test(r);
                const bs = DocumentModel.blocks.map(b => String(b.raw));
                const idx = bs.map((r, i) => i);
                return {
                    // A text line with another straight after: a selection over two lines spans two lines of text.
                    text: idx.filter(i => ok(bs[i]) && i + 1 < bs.length && ok(bs[i + 1])),
                    // An empty line with text either side.
                    empty: idx.filter(i => bs[i] === '' && i > 0 && i + 1 < bs.length && ok(bs[i - 1]) && ok(bs[i + 1])),
                    // Marker lines, one list per kind so each kind gets its turn.
                    markers: ['^#{1,6} ', '^> (?!\\[!)', '^[-*+] (?!\\[)', '^[-*+] \\[[ xX]\\] ', '^\\d+\\. '].map(re => idx.filter(i => new RegExp(re).test(bs[i]) && bs[i].indexOf('\n') < 0 && bs[i].length >= 8 && i + 1 < bs.length)),
                };
            });
            let parityDone = false;
            for (let n = 0; n < run.per; n++) {
                const plan = [];
                if (picks.text.length) { const bi = picks.text[Math.floor(rnd() * picks.text.length)]; TEXT_EDITS.forEach(e => plan.push([bi, e])); }
                if (picks.empty.length) { const bi = picks.empty[Math.floor(rnd() * picks.empty.length)]; EMPTY_EDITS.forEach(e => plan.push([bi, e])); }
                for (const list of picks.markers) if (list.length) { const bi = list[Math.floor(rnd() * list.length)]; MARKER_EDITS.forEach(e => plan.push([bi, e])); }
                for (const [bi, edit] of plan) {
                    const tag = run.name + ' ' + layout + ' #' + bi + ' ' + edit;
                    if ((await doc()) !== orig) await load();
                    await page.evaluate((i) => goToModelBlock(i), bi); await quiet();
                    const at = await page.evaluate((i) => {
                        const ed = document.getElementById('editor'); const v = ed.getBoundingClientRect();
                        const b = ed.querySelector('.block[data-model-index="' + i + '"]'); if (!b) return null;
                        const r = Array.from(b.getClientRects()).find(r => r.height > 0 && r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom);
                        if (!r) return null;
                        const line = DocumentModel.blocks.slice(0, i).reduce((s, x) => s + String(x.raw).split('\n').length, 0);
                        return { x: r.left + 4, y: r.top + Math.min(r.height / 2, 10), line };
                    }, bi);
                    if (!at) continue;
                    await page.mouse.click(at.x, at.y); await key('Home'); await quiet();
                    const k = 3 + Math.floor(rnd() * 5);
                    const TOK = 'Qz' + n + 'x';
                    const right = async (c) => { for (let j = 0; j < c; j++) await key('ArrowRight'); };
                    if (edit === 'type') { await right(k); await page.keyboard.type(TOK); }
                    else if (edit === 'enter') { await right(k); await key('Enter'); }
                    else if (edit === 'enter-at-end') { await key('End'); await key('Enter'); }
                    else if (edit === 'delete-at-end') { await key('End'); await key('Delete'); }
                    else if (edit === 'backspace-start' || edit === 'backspace-on-empty') { await key('Backspace'); }
                    else if (edit === 'delete-on-empty') { await key('Delete'); }
                    else if (edit === 'enter-on-empty') { await key('Enter'); }
                    else if (edit === 'type-on-empty') { await page.keyboard.type(TOK); }
                    else if (edit === 'over-word') { await right(k); await page.keyboard.down('Shift'); await right(4); await page.keyboard.up('Shift'); await page.keyboard.type(TOK); }
                    else if (edit === 'over-2-lines') { await right(k); await page.keyboard.down('Shift'); await key('ArrowDown'); await page.keyboard.up('Shift'); await page.keyboard.type(TOK); }
                    else if (edit === 'paste-plain-2') { await right(k); await page.evaluate((t) => pasteLikeCtrlV('', t + ' one\n' + t + ' two', false), TOK); }
                    else if (edit === 'paste-rich') { await right(k); await page.evaluate((t) => pasteLikeCtrlV('<b>' + t + '</b> and <i>it</i>', t + ' and it', false), TOK); }
                    else if (edit === 'bold-word') { await right(k); await page.keyboard.down('Shift'); await right(4); await page.keyboard.up('Shift'); await page.evaluate(() => { applyFormatting('bold'); }); }
                    else await page.evaluate((c) => { applyFormatting(c); }, edit);
                    await quiet();
                    const after = await doc();
                    if (after === orig) { if (/^(type|over|paste)/.test(edit)) fail(tag + ': the edit did nothing'); else done++; continue; }
                    const rg = region(orig, after);
                    if (rg.from < at.line - 2 || rg.to > at.line + 3) fail(tag + ': lines changed away from the edit (line ' + at.line + ', changed ' + rg.from + '..' + rg.to + ')');
                    if (/type|over|paste/.test(edit)) {
                        const cnt = after.split(TOK).length - 1;
                        if (cnt !== (edit === 'paste-plain-2' ? 2 : 1)) fail(tag + ': typed text is there ' + cnt + ' times');
                    }
                    if (BLOCK.has(edit) && !parityDone) {
                        parityDone = true;
                        const src = await page.evaluate(async (a) => {
                            const wait = (ms) => new Promise(r => setTimeout(r, ms));
                            loadMarkdownContent(a.orig); handleCommand('view_set:mode:source'); await wait(150);
                            const off = sourceEditor.value.split('\n').slice(0, a.line).reduce((s, l) => s + l.length + 1, 0);
                            sourceEditor.focus(); sourceEditor.setSelectionRange(off, off);
                            applyFormatting(a.cmd); await wait(80);
                            const v = sourceEditor.value.replace(/\n+$/, '');
                            handleCommand('view_set:mode:wysiwyg'); await wait(150);
                            return v;
                        }, { orig, line: at.line, cmd: edit });
                        if (src !== after) fail(tag + ': Preview and Source give different files');
                        await load(); done++; continue;
                    }
                    // The caret is still somewhere real, and the next letter lands once, by the edit.
                    const lost = await caretLive();
                    if (lost) { fail(tag + ': after the edit, ' + lost); await load(); continue; }
                    await page.keyboard.type('Qy'); await quiet();
                    const typed = await doc();
                    const nQy = typed.split('Qy').length - 1;
                    const tr = region(after, typed);
                    if (nQy !== 1) fail(tag + ': the next letters typed are there ' + nQy + ' times');
                    else if (tr.from < at.line - 2 || tr.to > at.line + 3) fail(tag + ': the next letters typed landed at line ' + tr.from + ', not by the edit (line ' + at.line + ')');
                    // Undo: the letters, then the edit -- the file comes back exactly.
                    await key('KeyZ', 'Control'); await quiet();
                    if ((await doc()) !== after) await key('KeyZ', 'Control'), await quiet();
                    if ((await doc()) === after) { await key('KeyZ', 'Control'); await quiet(); }
                    if ((await doc()) !== orig) { fail(tag + ': Undo did not give the file back'); await load(); continue; }
                    done++;
                }
            }
            ok(done > 0, run.name + ', ' + layout + ': ' + done + ' edits');
            done = 0;
        }
    }
});

// A click in empty space puts the caret on the line it points at, in every layout, two pages
// first (2026-12-06).
//
// A click outside the text's own box -- the margin beside a line, or the pane under a short
// document -- left no caret in the text, and the editor was then focused with the caret at
// the very start of the document: a writer who clicked under their last line, or beside a
// line, typed at the top of the file (in a long file the letter went nowhere). The caret now
// goes to the nearest line: under the text, the end of the last line; beside a line, that
// line's near end. In 2 Col and Pages both pages have a line at every height, and a click in
// the right page's margin belongs to the right page.
//
// Large document first in each layout (Preview holds a window of it), then the short one,
// where the empty pane is largest; Reader last.
group('A click beside the text', { width: 1280, height: 800 }, async ({ page, info, ok: assert }) => {
    const LARGE = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');
    const SHORT = 'first line\n\nsecond line\n\nthird line';
    // The hardest first: two pages, then one page, scrolling last.
    const LAYOUTS = { 'two pages': 'pages', 'one page': 'page', '1-column': 'scroll' };

    // The page number at the foot of a paginated view opens "Go to page", a dialog that waits
    // forever headless: dismiss any, and count it as a failure of where the test clicked.
    const dialogs = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => { }); });
    const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 40))));
    const settle = async () => { for (let i = 0; i < 4; i++) await frame(); };

    // Click (x, y), type Z: the 1-based line that changed and its text; then Undo-free cleanup
    // by Backspace, checked to give the text back.
    async function clickType(x, y) {
        const before = await page.evaluate(() => getMarkdownContent(false));
        const hit = await page.evaluate((px, py) => {
            const h = document.elementFromPoint(px, py);
            return h ? (h.id || String(h.className).split(' ')[0] || h.tagName) : null;
        }, x, y);
        await page.mouse.click(x, y);
        await page.keyboard.type('Z');
        await frame();
        const after = await page.evaluate(() => getMarkdownContent(false));
        const a = before.split('\n'), b = after.split('\n');
        let i = 0;
        while (i < a.length && i < b.length && a[i] === b[i]) i++;
        const at = i < b.length && b.length === a.length ? { n: i + 1, text: b[i], was: a[i] } : (after === before ? null : { n: i + 1, text: b[i], was: a[i], linesChanged: b.length - a.length });
        await page.keyboard.press('Backspace');
        await frame();
        const restored = (await page.evaluate(() => getMarkdownContent(false))) === before;
        return { hit, at, restored };
    }
    // A single-row line of text in the middle of the view, in the leftmost or rightmost column
    // on screen. In 2 Col every page of the mounted range is laid out side by side, most of
    // them off screen: only the spread in view counts.
    const pickLine = (side) => page.evaluate((s) => {
        const vh = innerHeight, cands = [];
        const view = mainContainer.getBoundingClientRect();
        for (const b of document.querySelectorAll('#editor .block')) {
            const rs = b.getClientRects();
            if (rs.length !== 1) continue;
            const r = rs[0], t = (b.textContent || '').trim();
            if (r.left < view.left || r.right > view.right) continue;
            const lh = parseFloat(getComputedStyle(b).lineHeight) || 24;
            if (r.top > vh * 0.25 && r.bottom < vh * 0.7 && r.height < lh * 1.6 + 12 && t.length > 6 && /^[A-Za-z]/.test(t)
                && !b.querySelector('table, pre, img, code, a')) cands.push({ r, first: t.slice(0, 8), last: t.slice(-6) });
        }
        if (!cands.length) return null;
        cands.sort((p, q) => s === 'right' ? q.r.left - p.r.left : p.r.left - q.r.left);
        const c = cands[0];
        // The view's own margins: the editor's box, and the main pane around it.
        const ed = document.getElementById('editor').getBoundingClientRect();
        const mc = mainContainer.getBoundingClientRect();
        return { y: c.r.top + c.r.height / 2, left: c.r.left, right: c.r.right, first: c.first, last: c.last,
                 edLeft: ed.left, edRight: ed.right, mcLeft: mc.left, mcRight: mc.right };
    }, side);

    for (const [name, layout] of Object.entries(LAYOUTS)) {
        console.log('\n##### ' + name + ' #####');
        await setLayout(page, layout);
        await page.evaluate(() => handleCommand('view_set:mode:preview'));
        await page.evaluate((m) => finishLoadContent(m, false, false), LARGE);
        await settle();
        await page.evaluate(() => goToModelBlock(Math.floor(DocumentModel.blocks.length * 0.6)));
        await settle();

        const L = await pickLine('left');
        assert(!!L, name + ', large: premise, a one-row line of text in view');
        if (L) {
            const x = Math.max(L.mcLeft + 2, L.left - 8);
            const r = await clickType(x, L.y);
            info('left margin: hit ' + r.hit + ' at x ' + Math.round(x) + ' -> ' + JSON.stringify(r.at && { n: r.at.n, text: r.at.text.slice(0, 30) }));
            assert(r.at && r.at.text.indexOf('Z' + L.first) >= 0 && r.at.n > 100,
                name + ', large: a click left of a line types at its start (line ' + (r.at && r.at.n) + ')');
            assert(r.restored, name + ', large: and Backspace gives the file back');
        }
        if (layout === 'pages') {
            const R = await pickLine('right');
            assert(!!R && R.left > (L ? L.right : 0), name + ', large: premise, a line on the right page');
            if (R) {
                const x = Math.min(R.mcRight - 4, R.right + 8);
                const r = await clickType(x, R.y);
                info('right margin: hit ' + r.hit + ' at x ' + Math.round(x) + ' -> ' + JSON.stringify(r.at && { n: r.at.n, text: r.at.text.slice(-30) }));
                assert(r.at && r.at.text.endsWith(R.last + 'Z'),
                    name + ', large: a click right of a right-page line types at its end, on that page');
                assert(r.restored, name + ', large: and Backspace gives the file back');
            }
        }

        await page.evaluate((m) => finishLoadContent(m, false, false), SHORT);
        await settle();
        const geo = await page.evaluate(() => {
            const bl = [...document.querySelectorAll('#editor .block')];
            const last = bl[bl.length - 1].getBoundingClientRect();
            const second = bl.find(x => /second/.test(x.textContent)).getBoundingClientRect();
            const mc = mainContainer.getBoundingClientRect();
            const ind = document.getElementById('page-indicator');
            const foot = ind && getComputedStyle(ind).display !== 'none' ? ind.getBoundingClientRect().top : innerHeight;
            return { lastBottom: last.bottom, lastLeft: last.left, secondY: second.top + second.height / 2, secondLeft: second.left,
                     mcLeft: mc.left, mcRight: mc.right, foot };
        });
        // Under the text, clear of the page number at the foot.
        const yLow = Math.min(geo.foot - 30, geo.lastBottom + 250);
        let r = await clickType(geo.lastLeft + 150, yLow);
        assert(r.at && r.at.n === 5 && r.at.text === 'third lineZ', name + ', short: a click under the text types at the end of the last line (hit ' + r.hit + ', ' + JSON.stringify(r.at) + ')');
        r = await clickType(Math.max(geo.mcLeft + 2, geo.secondLeft - 8), geo.secondY);
        assert(r.at && r.at.n === 3 && r.at.text === 'Zsecond line', name + ', short: a click left of a line types at its start (hit ' + r.hit + ', ' + JSON.stringify(r.at) + ')');
        await page.evaluate(() => goToModelBlock(0));
        if (layout === 'pages') {
            // The empty right page, low down: the nearest line is the last one.
            r = await clickType(Math.min(geo.mcRight - 40, geo.lastLeft + (geo.mcRight - geo.mcLeft) * 0.7), yLow);
            assert(r.at && r.at.n === 5 && r.at.text === 'third lineZ', name + ', short: a click on the empty right page types at the end of the last line (hit ' + r.hit + ', ' + JSON.stringify(r.at) + ')');
        }
    }

    console.log('\n##### Reader: nothing to type into #####');
    await setLayout(page, 'scroll');
    await page.evaluate((m) => finishLoadContent(m, false, false), SHORT);
    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settle();
    const below = await page.evaluate(() => {
        const bl = [...document.querySelectorAll('#editor .block')];
        const last = bl[bl.length - 1].getBoundingClientRect();
        return { x: last.left + 200, y: Math.round(last.bottom + 120) };
    });
    const before = await page.evaluate(() => getMarkdownContent(false));
    await page.mouse.click(below.x, below.y);
    await page.keyboard.type('Q');
    await frame();
    assert(before === await page.evaluate(() => getMarkdownContent(false)), 'Reader: a click under the text changes nothing');
    console.log('\n##### Source: a line number, and the margin beside it #####');
    await page.evaluate((m) => finishLoadContent(m, false, false), SHORT);
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await settle();
    const src = await page.evaluate(() => {
        const n = [...document.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].find(x => x.textContent === '3').getBoundingClientRect();
        return { x: n.left + 4, y: n.top + n.height / 2, wrap: document.getElementById('editor-wrapper').getBoundingClientRect().left + 2 };
    });
    for (const [where, x] of [['line number', src.x], ['margin', src.wrap]]) {
        await page.mouse.click(x, src.y);
        await page.keyboard.type('Z');
        await frame();
        const got = await page.evaluate(() => sourceEditor.value.split('\n')[2]);
        assert(got === 'Zsecond line', 'a click on the ' + where + ' types at the start of its line (' + got + ')');
        await page.keyboard.press('Backspace');
    }
    assert(dialogs.length === 0, 'no click opened a dialog (' + JSON.stringify(dialogs) + ')');
});

await finish();
