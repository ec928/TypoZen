/**
 * Tab, and typing Chinese or Japanese.
 */
import path from 'path';
import { group, finish, sleep } from './page-suite.mjs';

// Tab types a tab, in ordinary text, as it does in Notepad.
//
// Tab only ever indented list items: in a plain paragraph Preview swallowed the key, and
// in Source CodeMirror had no Tab binding, so the browser moved focus out of the editor
// and the next letters typed went nowhere (Ed, 2026-09-30: "tab doesn't work"). The only
// tests that pressed Tab did it in list items. This one presses the real key in plain
// text -- never calls the handler -- and checks what is saved, not just what is shown.
group('Tab', { clipboard: true, pad: true, height: 800 }, async ({ page, ok: assert }) => {
    const TAB = '\t';
    const md = () => page.evaluate(() => getMarkdownContent(false));
    const shiftTab = async () => { await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift'); };
    const inEditor = () => page.evaluate(() => {
        const a = document.activeElement;
        return !!a && (a === editor || editor.contains(a) || !!(a.closest && a.closest('.cm-editor')));
    });

    console.log('=== Preview: a plain paragraph ===');
    await page.evaluate(() => loadMarkdownContent('123456\n\n123456\n\nlast line'));
    await sleep(600);
    const pt = await page.evaluate(() => {
        const el = editor.querySelector('.block[data-model-index="2"]');
        const tn = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
        const r = document.createRange(); r.setStart(tn, 3); r.setEnd(tn, 3);
        const b = r.getBoundingClientRect(); return { x: b.left + 1, y: b.top + b.height / 2 };
    });
    await page.mouse.click(pt.x, pt.y);
    await sleep(200);
    await page.keyboard.press('Tab');
    await page.keyboard.type('X');
    await sleep(300);
    assert((await md()) === '123456\n\n123' + TAB + 'X456\n\nlast line', 'Tab mid-paragraph types a tab, saved as a tab');
    assert(await inEditor(), 'focus stays in the editor, so typing carries on');
    const width = await page.evaluate(() => {
        const tw = document.createTreeWalker(editor.querySelector('.block[data-model-index="2"]'), NodeFilter.SHOW_TEXT);
        let n;
        while ((n = tw.nextNode())) {
            const i = n.nodeValue.indexOf('\t');
            if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect().width; }
        }
        return 0;
    });
    assert(width > 8, 'the tab shows as a gap, not one space (' + Math.round(width) + ' px)');

    const last = await page.evaluate(() => { const r = editor.querySelector('.block[data-model-index="4"]').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; });
    await page.mouse.click(last.x, last.y);
    await page.keyboard.press('Home');
    await page.keyboard.press('Tab');
    await sleep(300);
    assert((await md()).endsWith('\n\n' + TAB + 'last line'), 'Tab at the start of a line keeps the tab');
    await shiftTab();
    await sleep(300);
    assert((await md()).endsWith('\n\nlast line'), 'Shift+Tab removes it');
    // Undo groups typing by time, so how many presses it takes depends on how fast the keys
    // came: one when quick, more when the machine is busy (the parallel gate). What must
    // hold either way: the presses walk back through states the document really was in,
    // and end at the original. Asserting "one press" failed under load on a correct build.
    {
        const ORIGINAL = '123456\n\n123456\n\nlast line';
        const seen = new Set([ORIGINAL, '123456\n\n123' + TAB + 'X456\n\nlast line',
            '123456\n\n123' + TAB + 'X456\n\n' + TAB + 'last line']);
        const path = [];
        for (let i = 0; i < 5 && (await md()) !== ORIGINAL; i++) {
            await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
            await sleep(300);
            path.push(await md());
        }
        assert((await md()) === ORIGINAL && path.every(s => seen.has(s)),
            'Ctrl+Z takes the typing back, through states the document was in (' + JSON.stringify(path) + ')');
    }

    console.log('\n=== Preview: many tabs wrap like any whitespace ===');
    // Chromium puts typed tabs in a white-space:pre span, which cannot wrap: past the
    // right edge more Tabs changed nothing and the word after them broke mid-word with
    // its first letter off-screen ("croll marker row 107", Ed, 2026-09-30).
    await page.setViewport({ width: 800, height: 800 });
    await page.evaluate(() => loadMarkdownContent('Line 107 of 4582 — scroll marker row 107\n\nnext line'));
    await sleep(600);
    const at107 = await page.evaluate(() => {
        const el = editor.querySelector('.block[data-model-index="0"]');
        const tn = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
        const k = tn.nodeValue.indexOf('scroll');
        const r = document.createRange(); r.setStart(tn, k); r.setEnd(tn, k);
        const b = r.getBoundingClientRect(); return { x: b.left + 1, y: b.top + b.height / 2 };
    });
    await page.mouse.click(at107.x, at107.y);
    await sleep(150);
    for (let i = 0; i < 24; i++) await page.keyboard.press('Tab');
    await sleep(300);
    const wrapped = await page.evaluate(() => {
        const el = editor.querySelector('.block[data-model-index="0"]');
        const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = tw.nextNode())) {
            const k = n.nodeValue.indexOf('scroll');
            if (k < 0) continue;
            const r = document.createRange();
            r.setStart(n, k); r.setEnd(n, k + 1); const s = r.getBoundingClientRect();
            r.setStart(n, k + 1); r.setEnd(n, k + 2); const c = r.getBoundingClientRect();
            const box = el.getBoundingClientRect();
            return { onScreen: s.width > 0 && s.right <= box.right + 1, whole: Math.abs(s.top - c.top) < 2, lines: Math.round(box.height / s.height) };
        }
        return null;
    });
    assert((await md()).startsWith('Line 107 of 4582 — ' + TAB.repeat(24) + 'scroll'), 'all 24 tabs are in the text');
    assert(wrapped && wrapped.onScreen && wrapped.whole,
        'after them "scroll" is on screen and whole, not split as "s" + "croll" (' + JSON.stringify(wrapped) + ')');
    await page.setViewport({ width: 1200, height: 800 });

    console.log('\n=== Preview: Tab on a clicked picture keeps the picture ===');
    // Clicking a picture selects it, and a typed tab replaced the selection: the picture
    // vanished (Ed, 2026-09-30).
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAIAAADcj6HcAAAAKklEQVR42u3OMQ0AAAgDIN8/tHcW0BIE3rsFFBUVFRUVFRUVFRUVFRUVH+kxjwFfrr6mAAAAAElFTkSuQmCC';
    await page.evaluate((p) => loadMarkdownContent('above\n\n![shot](' + p + ')\n\nbelow'), PNG);
    await sleep(600);
    const pic = await page.evaluate(() => { const b = editor.querySelector('img').getBoundingClientRect(); return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; });
    await page.mouse.click(pic.x, pic.y);
    await sleep(200);
    const picSelected = await page.evaluate(() => { const s = getSelection(); return !s.isCollapsed && s.getRangeAt(0).cloneContents().querySelectorAll('img').length === 1; });
    await page.keyboard.press('Tab');
    await sleep(300);
    assert(picSelected, 'control: clicking the picture selects it');
    assert((await md()) === 'above\n\n![shot](' + PNG + ')\n\nbelow', 'Tab on a selected picture changes nothing');

    // Nor does typing or pasting: a picture goes only by a deliberate Delete, Backspace or
    // Cut (Ed, 2026-09-30). The text goes after it.
    for (const [label, act] of [
        ['a letter', async () => { await page.keyboard.type('x'); }],
        ['Space', async () => { await page.keyboard.press('Space'); }],
        ['a paste', async () => { await page.keyboard.down('Control'); await page.keyboard.press('v'); await page.keyboard.up('Control'); }],
        ['Delete (control: a deliberate delete removes it)', async () => { await page.keyboard.press('Delete'); }]
    ]) {
        await page.evaluate((p) => loadMarkdownContent('above\n\n![shot](' + p + ')\n\nbelow'), PNG);
        await sleep(500);
        const at = await page.evaluate(() => { const b = editor.querySelector('img').getBoundingClientRect(); return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; });
        await page.mouse.click(at.x, at.y);
        await sleep(200);
        if (label.startsWith('a paste')) await page.evaluate(() => navigator.clipboard.writeText('pasted'));
        await act();
        await sleep(300);
        const now = await md();
        const kept = now.includes('![shot](data:image/png');
        if (label.startsWith('Delete')) assert(!kept, label);
        else assert(now === 'above\n\n![shot](' + PNG + ')\n\nbelow',
            label + ' on a selected picture changes nothing -- the picture stays and the document is as it was');
    }

    console.log('\n=== Preview: a tab in a file that is opened ===');
    await page.evaluate((t) => loadMarkdownContent('a' + t + 'b\n\n' + t + 'indented'), TAB);
    await sleep(600);
    const shown = await page.evaluate(() => { const s = editor.querySelector('.tz-tab'); return s ? s.getBoundingClientRect().width : 0; });
    assert(shown > 8, 'a tab already in the file shows as a gap (' + Math.round(shown) + ' px)');
    assert((await md()) === 'a' + TAB + 'b\n\n' + TAB + 'indented', 'and saves back unchanged, leading tab included');

    console.log('\n=== Preview: Tab on a single list item keeps a collapsed caret ===');
    await page.evaluate(() => loadMarkdownContent('- Alpha beta\n- Gamma'));
    await sleep(500);
    await page.evaluate(() => {
        const el = editor.querySelector('.block[data-model-index="0"]');
        focusBlock(el, 5);
    });
    const pvCaret = () => page.evaluate(() => {
        const s = getSelection();
        const blk = s && s.anchorNode ? getAncestorBlock(s.anchorNode) : null;
        const off = blk ? getPlainOffsetsInBlock(blk) : null;
        return { collapsed: !!(s && s.isCollapsed), bi: blk ? blk.getAttribute('data-model-index') : null, off: off ? [off.start, off.end] : null };
    });
    await page.keyboard.press('Tab');
    await sleep(250);
    assert((await md()) === '  - Alpha beta\n- Gamma', 'Preview Tab indents single list item');
    let c1 = await pvCaret();
    assert(c1.collapsed && c1.bi === '0' && c1.off[0] === 5 && c1.off[1] === 5,
        'Preview Tab keeps collapsed caret at offset 5 (' + JSON.stringify(c1) + ')');
    await page.keyboard.press('Tab');
    await sleep(250);
    assert((await md()) === '    - Alpha beta\n- Gamma', 'Preview second Tab indents again without selecting block');
    await page.keyboard.type('X');
    await sleep(250);
    assert((await md()) === '    - AlphaX beta\n- Gamma', 'Preview typing after single-item Tab inserts at caret (not overwrite)');
    await page.evaluate(() => loadMarkdownContent('- Alpha beta\n- Gamma'));
    await sleep(400);
    await page.evaluate(() => focusBlock(editor.querySelector('.block[data-model-index="0"]'), 5));
    await page.keyboard.press('Tab');
    await sleep(250);
    await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
    await sleep(250);
    c1 = await pvCaret();
    assert((await md()) === '- Alpha beta\n- Gamma' && c1.collapsed && c1.bi === '0' && c1.off[0] === 5,
        'Preview Undo after single-item Tab restores doc and offset 5 caret');

    console.log('\n=== Source ===');
    await page.evaluate(() => loadMarkdownContent('123456\n\nline two\nline three\n\n- a list item'));
    await sleep(500);
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await sleep(800);
    const val = () => page.evaluate(() => sourceEditor.value);
    const clickLine = async (n, dx) => {
        const r = await page.evaluate((i) => { const b = document.querySelectorAll('.cm-line')[i].getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2 }; }, n);
        await page.mouse.click(r.x + dx, r.y);
        await sleep(150);
    };
    await clickLine(0, 1);
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Tab');
    await page.keyboard.type('X');
    await sleep(300);
    assert((await val()).startsWith('123' + TAB + 'X456\n'), 'Tab mid-line types a tab');
    assert(await inEditor(), 'focus stays in Source');
    await clickLine(2, 1);
    await page.keyboard.down('Shift'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('End'); await page.keyboard.up('Shift');
    await page.keyboard.press('Tab');
    await sleep(200);
    assert((await val()).includes('\n' + TAB + 'line two\n' + TAB + 'line three\n'), 'Tab over two lines indents both');
    await shiftTab();
    await sleep(200);
    assert((await val()).includes('\nline two\nline three\n'), 'Shift+Tab takes them back');
    await clickLine(5, 40);
    await page.keyboard.press('Tab');
    await sleep(300);
    assert((await val()).endsWith('\n  - a list item'), 'Tab on a list line still nests the list (no tab typed as well)');
    await page.evaluate(() => loadMarkdownContent('- Alpha beta'));
    await sleep(350);
    await page.evaluate(() => { sourceEditor.focus(); sourceEditor.setSelectionRange(7, 7); });
    await page.keyboard.press('Tab');
    await sleep(250);
    let srcSel = await page.evaluate(() => ({ v: sourceEditor.value, s: sourceEditor.selectionStart, e: sourceEditor.selectionEnd }));
    assert(srcSel.v === '  - Alpha beta' && srcSel.s === 9 && srcSel.e === 9,
        'Source Tab on single list item keeps collapsed caret at relative offset 9 (' + JSON.stringify(srcSel) + ')');
    await page.keyboard.type('X');
    await sleep(200);
    assert((await val()) === '  - AlphaX beta', 'Source typing after single-item Tab inserts at caret (not overwrite)');
    await page.evaluate(() => loadMarkdownContent('- Alpha beta'));
    await sleep(350);
    await page.evaluate(() => { sourceEditor.focus(); sourceEditor.setSelectionRange(7, 7); });
    await page.keyboard.press('Tab');
    await sleep(200);
    await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
    await sleep(250);
    srcSel = await page.evaluate(() => ({ v: sourceEditor.value, s: sourceEditor.selectionStart, e: sourceEditor.selectionEnd }));
    assert(srcSel.v === '- Alpha beta' && srcSel.s === 7 && srcSel.e === 7,
        'Source Undo after single-item Tab restores doc and caret 7 (' + JSON.stringify(srcSel) + ')');
});

// A book opened after another one starts where IT should, not where the other one was.
//
// One reported symptom -- "the new book opens on the other tab's page" -- had three
// separate causes, each hidden behind the one before it:
//
//   1. the scroller's offset survived loadBookPayload, so a book with no remembered
//      position opened on the previous book's page NUMBER;
//   2. a pending jump to the previous book's remembered block was never cancelled, so a
//      switch inside its retry window moved the next book there;
//   3. _readingAnchor was never cleared, so a book sitting on page 1 kept the previous
//      book's anchor and the next remount (a column switch) moved it there.
//
// Driven through the same host messages the app sends (fetch_and_load_book, then the
// columns and resume_at that follow load_done), with the WebView2 bridge stubbed. Each
// case is also checked the other way: a book with a remembered position must still
// land on it, because every fix here is a "forget" and forgetting too much is the
// obvious regression.
group('Where Tab goes', { width: 1280, before: () => {
    window.chrome = { webview: {
        postMessage(m) { if (m === 'load_done') window.__loadDone = (window.__loadDone || 0) + 1; },
        addEventListener(t, f) { if (t === 'message') window.__host = f; }
    } };
} }, async ({ page, ok: assert }) => {
    /** A synthetic book: n paragraphs long enough that 700 of them run to ~70 pages. */
    function book(tag, n) {
        let html = '<html><body>';
        for (let i = 0; i < n; i++) {
            html += '<p>' + tag + ' paragraph ' + i + ' ' + 'lorem ipsum dolor sit amet '.repeat(12) + '</p>';
        }
        return JSON.stringify({ docs: [{ href: tag + '.xhtml', html: html + '</body></html>' }], toc: [] });
    }
    await page.waitForFunction(() => typeof window.__host === 'function'
        && typeof loadBookPayload === 'function', { timeout: 5000 });

    const r = await page.evaluate(async (a, b) => {
        const w = ms => new Promise(res => setTimeout(res, ms));
        const urls = { A: URL.createObjectURL(new Blob([a])), B: URL.createObjectURL(new Blob([b])) };
        const send = m => window.__host({ data: m });
        // The host's order for a book tab.
        async function open(u, at) {
            const n = window.__loadDone || 0;
            send('fetch_and_load_book:' + u + (at > 0 ? '|at=' + at : ''));
            for (let i = 0; i < 100 && (window.__loadDone || 0) === n; i++) await w(10);
            send('cmd:view_set:layout:page');
            if (at > 0) send('resume_at:' + at);
        }
        const out = {};

        // 1. Page number carried by the scroll offset.
        await open(urls.A, 0); await w(300);
        PageMap.goto(15); await w(200);
        await open(urls.B, 0); await w(300);
        out.offset = PageMap.current();

        // 2. A pending resume for A, then B within its window.
        await open(urls.A, 450); await w(300);
        await open(urls.B, 0); await w(2500);
        out.fastSwitch = PageMap.current();

        // 3. A turned to page 5 by hand, B opens on page 1, then a column remount.
        await open(urls.A, 0); await w(300);
        for (let i = 0; i < 4; i++) { PageMap.step(1); await w(30); }
        await open(urls.B, 0); await w(300);
        handleCommand('set_column_mode:1'); await w(800);
        out.anchorRemount = PageMap.current();

        // The other way: a remembered position still lands, including straight after
        // a switch that cancelled one.
        await open(urls.A, 450); await w(300);
        await open(urls.B, 0); await w(300);
        await open(urls.A, 450); await w(2500);
        out.resume = PageMap.current();
        out.resumeExpected = PageMap.pageOfBlock(450);
        return out;
    }, book('A', 700), book('B', 700));

    assert(r.offset === 0,
        'a book with no remembered position opens on page 1, not the previous book\'s page (' + (r.offset + 1) + ')');
    assert(r.fastSwitch === 0,
        'a fast switch does not carry the previous book\'s pending jump (' + (r.fastSwitch + 1) + ')');
    assert(r.anchorRemount === 0,
        'a remount does not move a book on page 1 to the previous book\'s anchor (' + (r.anchorRemount + 1) + ')');
    assert(r.resume > 0 && r.resume === r.resumeExpected,
        'a remembered position still lands, after a cancelled one (page ' + (r.resume + 1) +
        ', expected ' + (r.resumeExpected + 1) + ')');
});

// Typing through an input method (Chinese, Japanese, Korean) in Source and Preview, headless.
//
// An IME builds a word in stages -- "ni", then "に", then the chosen "日本" -- and only the
// last is committed. Editors that react to each stage duplicate or mangle the text. Source has
// been CodeMirror since 0.8.4 and this had never been checked there (backlog, 2026-09-29).
// DevTools' Input.imeSetComposition drives the same composition events a real IME does.
group('Typing Chinese or Japanese', { height: 800 }, async ({ page, ok: assert }) => {
    const cdp = await page.target().createCDPSession();
    // Premise: the page must really see a composition, not just the final text.
    await page.evaluate(() => {
        window.__ime = { start: 0, update: 0, end: 0 };
        for (const k of ['start', 'update', 'end'])
            document.addEventListener('composition' + k, () => { window.__ime[k]++; }, true);
    });
    const compose = async () => {
        await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
        await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
        await cdp.send('Input.imeSetComposition', { text: '日本', selectionStart: 2, selectionEnd: 2 });
        await cdp.send('Input.insertText', { text: '日本' });
        await new Promise(r => setTimeout(r, 300));
    };

    // Source
    await page.evaluate(async () => {
        setSourceDocExt('md'); handleCommand('view_set:mode:source');
        finishLoadContent('Hello world', false, false);
        await new Promise(r => setTimeout(r, 300));
        sourceEditor.focus(); sourceEditor.setSelectionRange(11, 11);
    });
    await compose();
    const src = await page.evaluate(() => sourceEditor.value);
    const ev = await page.evaluate(() => window.__ime);
    assert(ev.start >= 1 && ev.update >= 2 && ev.end >= 1, 'premise: Source received a real composition (' + JSON.stringify(ev) + ')');
    assert(src === 'Hello world日本', 'Source: a composed word is committed once, nothing left of its stages (' + JSON.stringify(src) + ')');

    // Preview
    await page.evaluate(async () => {
        handleCommand('view_set:mode:preview');
        finishLoadContent('Hello world', false, false);
        await new Promise(r => setTimeout(r, 400));
        const b = document.querySelector('#editor .block');
        const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT); const n = w.nextNode();
        b.focus();
        const r = document.createRange(); r.setStart(n, n.nodeValue.length); r.collapse(true);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    });
    await compose();
    const pv = await page.evaluate(() => getMarkdownContent(false).trim());
    assert(pv === 'Hello world日本', 'Preview: a composed word is committed once, nothing left of its stages (' + JSON.stringify(pv) + ')');
});

await finish();
