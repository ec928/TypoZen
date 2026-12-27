/**
 * The place being read stays: across views, themes, edits and spacing; and the outline follows.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, sleep, pause } from './page-suite.mjs';
import { settled } from './settle.mjs';
import { setLayout, layoutCmd } from './layouts.mjs';

// Preview and Source lay text out in the same place, headless.
//
// On 2026-09-27 a switch between the two moved the text: Preview's started 8px further in
// (.block's side padding on top of the page margin), Source's lines were closer together
// (no block padding or paragraph gap), and Source stopped 48px above the bottom of the pane.
// Source now spaces each line as Preview spaces its block -- text, blank, list item, code
// file -- and every line must sit at the same top, left and right in both views, before
// and after scrolling. Preview's own layout is left alone: making its blank lines taller
// moved page breaks in books (place-browser caught it).
group('The views lay a line out alike', { height: 800 }, async ({ page, ok: assert }) => {
    // Line boxes in both views for `md`, Preview scrolled so hard line `at` is on top first.
    // Waits outlast the wrapper's 0.3s padding transition.
    const measure = (md, at, ext) => page.evaluate(async (md, at, ext) => {
        const wait = (ms) => new Promise(res => setTimeout(res, ms));
        setSourceDocExt(ext);
        finishLoadContent(md, false, false);
        if (state.mode !== 'wysiwyg') handleCommand('view_set:mode:preview');
        await wait(450);
        const mc = document.getElementById('main-container');
        const blocks = document.querySelectorAll('#editor .block');
        if (at > 1) { mc.scrollTop += blocks[at - 1].getBoundingClientRect().top - mc.getBoundingClientRect().top; await wait(100); }
        const box = mc.getBoundingClientRect();
        const textLeft = (el) => {
            const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n;
            while ((n = w.nextNode()) && !n.nodeValue.trim()) {}
            if (!n) return null;
            // The first visible character: Source's highlighter splits indentation into its
            // own text node, Preview does not.
            const i = n.nodeValue.search(/\S/);
            const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
            return Math.round(r.getBoundingClientRect().left - box.left);
        };
        const pv = Array.from(blocks).map(b => {
            const r = b.getBoundingClientRect();
            return { top: +(r.top - box.top).toFixed(1), x: textLeft(b), right: Math.round(r.right - parseFloat(getComputedStyle(b).paddingRight) - box.left) };
        });
        handleCommand('view_set:mode:source');
        await wait(450);
        // CodeMirror draws only the lines near the view; key them by document line.
        const sv = {};
        for (const l of document.querySelectorAll('#source-cm .cm-line')) {
            const view = sourceEditor.view, n = view.state.doc.lineAt(view.posAtDOM(l, 0)).number;
            const r = l.getBoundingClientRect();
            sv[n] = { top: +(r.top - box.top).toFixed(1), x: textLeft(l), right: Math.round(r.right - box.left) };
        }
        // Polled, not read once: under the full gate's load the pane can still be settling
        // at 450 ms and read 4 px short, then pass alone (2026-09-29).
        let bottomGap = 0;
        for (let i = 0; i < 20; i++) {
            bottomGap = Math.round(box.bottom - document.getElementById('source-cm').getBoundingClientRect().bottom);
            if (Math.abs(bottomGap) <= 1) break;
            await wait(100);
        }
        handleCommand('view_set:mode:preview');
        await wait(450);
        return { pv, sv, bottomGap };
    }, md, at, ext || 'md');

    // Compare every line Source drew that is on screen. List lines differ in x by design:
    // Preview draws a bullet where Source shows the literal "- ".
    const compare = (name, r, skipX) => {
        const bad = [];
        let n = 0;
        for (const [k, s] of Object.entries(r.sv)) {
            const p = r.pv[k - 1];
            if (!p || s.top < 0 || s.top > 760) continue;
            n++;
            if (Math.abs(p.top - s.top) > 2.5 || Math.abs(p.right - s.right) > 2 || (!skipX(k) && Math.abs(p.x - s.x) > 60))
                bad.push('line ' + k + ' preview ' + p.top + '/' + p.x + '/' + p.right + ' source ' + s.top + '/' + s.x + '/' + s.right);
        }
        assert(n >= 5 && !bad.length, name + ': ' + n + ' lines at the same top/left/right' + (bad.length ? ' -- ' + bad.slice(0, 3).join('; ') : ''));
    };

    const long = 'word '.repeat(60).trim();
    const prose = 'Line one\nLine two\n\nPara after blank\n\n\nTwo blanks\n' + long + '\nEnd';
    let r = await measure(prose, 1);
    compare('plain lines, blank lines and a wrapped line', r, () => false);
    assert(Math.abs(r.bottomGap) <= 1, 'Source runs to the bottom of the pane (gap ' + r.bottomGap + 'px)');

    const list = 'Intro\n- one\n- two\n  - nested\n1. first\n2. second\n\nAfter';
    r = await measure(list, 1);
    compare('list items pack as tightly in Source as in Preview', r, (k) => k >= 2 && k <= 6);

    const doc = Array.from({ length: 120 }, (_, i) => i % 7 === 3 ? '' : 'L' + i + ' ' + (i % 3 ? 'word '.repeat(30).trim() : 'short')).join('\n');
    r = await measure(doc, 55);
    compare('scrolled to line 55, the switch keeps every line in place', r, () => false);

    // Ed's steps, 2026-09-27: open a 4000-line file in Source (showing line 1), switch to
    // Preview -- it opened at line 3979, because the switch took the largest of the view's
    // line and the caret's, and the caret had been left at the end of the file.
    const big = Array.from({ length: 4000 }, (_, i) => 'Line ' + (i + 1) + ' of 4000').join('\n');
    const topAfter = await page.evaluate(async (big) => {
        const wait = (ms) => new Promise(res => setTimeout(res, ms));
        const mc = document.getElementById('main-container');
        const previewTop = () => {
            const b = Array.from(document.querySelectorAll('#editor .block'))
                .find(x => x.getBoundingClientRect().bottom > mc.getBoundingClientRect().top + 1);
            return b ? b.textContent : null;
        };
        const sourceTop = () => 'Line ' + sourceEditor.topLine() + ' of 4000';
        const caretLine = () => sourceEditor.value.slice(0, sourceEditor.selectionStart).split('\n').length;
        const out = {};
        setSourceDocExt('md');
        handleCommand('view_set:mode:source');
        await wait(300);
        finishLoadContent(big, false, false);            // a file opened while in Source
        await wait(300);
        out.caretOnOpen = caretLine();
        handleCommand('view_set:mode:preview'); await wait(600);
        out.previewAfterOpen = previewTop();
        handleCommand('view_set:mode:source'); await wait(450);
        out.sourceBack = sourceTop();
        // Scrolled in Source without clicking: the caret stays on line 1.
        sourceEditor.scrollToOffset(sourceOffsetAtHardLine(sourceEditor.value, 1500), 0);
        await wait(200);
        handleCommand('view_set:mode:preview'); await wait(600);
        out.previewAfterScroll = previewTop();
        // And back, with Preview's caret left near the top.
        handleCommand('view_set:mode:source'); await wait(450);
        out.sourceAfterScroll = sourceTop();
        handleCommand('view_set:mode:preview'); await wait(450);
        // A document small enough that Preview mounts every block: Source -> Preview exact.
        const small = Array.from({ length: 120 }, (_, i) => 'Line ' + (i + 1) + ' of 4000').join('\n');
        handleCommand('view_set:mode:source'); await wait(450);
        finishLoadContent(small, false, false); await wait(300);
        sourceEditor.scrollToOffset(sourceOffsetAtHardLine(sourceEditor.value, 60), 0);
        await wait(200);
        handleCommand('view_set:mode:preview'); await wait(600);
        out.smallPreview = previewTop();
        const b60 = document.querySelector('#editor .block[data-model-index="59"]');
        out.smallTop = b60 ? Math.round(b60.getBoundingClientRect().top - mc.getBoundingClientRect().top) : null;
        return out;
    }, big);
    const lineOf = (s) => parseInt(String(s).replace(/\D+/, ''), 10);
    assert(topAfter.caretOnOpen === 1, 'a file opened in Source puts the caret on line 1 (got ' + topAfter.caretOnOpen + ')');
    assert(topAfter.previewAfterOpen === 'Line 1 of 4000' && topAfter.sourceBack === 'Line 1 of 4000',
        'opened in Source at line 1: Preview and back to Source stay on line 1 (got ' + topAfter.previewAfterOpen + ' / ' + topAfter.sourceBack + ')');
    // A document this size is virtualised in Preview. It used to land ~100px (3-5 lines) low:
    // block heights were recorded without the paragraph gap, 3px short per mounted block
    // (blockOuterHeight, 05-model.js; fixed 2026-09-29). Now exact, as for small documents.
    assert(topAfter.previewAfterScroll === 'Line 1500 of 4000' && topAfter.sourceAfterScroll === 'Line 1500 of 4000',
        'scrolled to line 1500 without moving the caret: both views are on line 1500 (got ' + topAfter.previewAfterScroll + ' / ' + topAfter.sourceAfterScroll + ')');
    assert(topAfter.smallPreview === 'Line 60 of 4000' && Math.abs(topAfter.smallTop) <= 1,
        'fully mounted Preview: Source at line 60 opens Preview with line 60 at the top (got ' + topAfter.smallPreview + ', line 60 at ' + topAfter.smallTop + 'px)');

    // A tab switch: the host sends the mode first, then the new tab's text (by fetch when it
    // is large, ~30 ms later). The mode switch's late restores used to land on the new
    // document -- Source at line 3904 of one file opened the other tab at 3904 (2026-09-27).
    const carried = await page.evaluate(async (big) => {
        const wait = (ms) => new Promise(res => setTimeout(res, ms));
        setSourceDocExt('html'); handleCommand('view_set:mode:source');
        finishLoadContent(big, false, false); await wait(300);
        sourceEditor.scrollToOffset(sourceOffsetAtHardLine(sourceEditor.value, 3904), 0); await wait(300);
        handleCommand('view_set:mode:preview');
        setSourceDocExt('md');
        setTimeout(() => finishLoadContent(Array.from({ length: 4000 }, (_, i) => 'Other ' + (i + 1)).join('\n'), false, false), 30);
        await wait(1000);
        const mc = document.getElementById('main-container');
        const b = Array.from(document.querySelectorAll('#editor .block')).find(x => x.getBoundingClientRect().bottom > mc.getBoundingClientRect().top + 1);
        return b ? b.textContent : null;
    }, Array.from({ length: 6000 }, (_, i) => '<p>Line ' + (i + 1) + '</p>').join('\n'));
    assert(carried === 'Other 1', 'a tab switch opens the new document at its own top, not the old one\'s line (got ' + carried + ')');

    // Source tells the host where it is (book_position:), as Preview does: after a load and
    // after scrolling. It never did, so a tab left in Source came back at an old Preview
    // report's line -- the top of an HTML file reopened at 3904 (2026-09-27).
    const reports = await page.evaluate(async () => {
        const wait = (ms) => new Promise(res => setTimeout(res, ms));
        const sent = [];
        const real = postMsg;
        window.postMsg = postMsg = function (m) { if (String(m).startsWith('book_position:')) sent.push(parseInt(String(m).slice(14), 10)); return real.apply(this, arguments); };
        setSourceDocExt('md'); handleCommand('view_set:mode:source');
        finishLoadContent(Array.from({ length: 3000 }, (_, i) => 'Row ' + (i + 1)).join('\n'), false, false);
        await wait(1600);
        const atLoad = sent.slice();
        sourceEditor.scrollToOffset(sourceOffsetAtHardLine(sourceEditor.value, 2000), 0);
        await wait(1600);
        window.postMsg = postMsg = real;
        handleCommand('view_set:mode:preview');
        return { atLoad, afterScroll: sent.slice(atLoad.length) };
    });
    assert(reports.atLoad.includes(0), 'Source reports its position after a load (' + JSON.stringify(reports.atLoad) + ')');
    assert(reports.afterScroll.some(b => Math.abs(b - 1999) <= 1), 'and after scrolling to line 2000 (' + JSON.stringify(reports.afterScroll) + ')');

    r = await measure('const a = 1;\n\nfunction f() {\n  return a;\n}\n\n\n// end', 1, 'js');
    // Line 4 is indented. Preview used to collapse its leading spaces, so it was excused
    // here; a code file now keeps them in Preview (body.tz-code-doc), so it must line up too.
    compare('a code file, blank lines and indentation included', r, () => false);
    assert(r.pv[3] && r.pv[0] && r.pv[3].x > r.pv[0].x + 5,
        'Preview shows a code line\'s indentation (' + (r.pv[3] && r.pv[3].x) + ' vs ' + (r.pv[0] && r.pv[0].x) + ')');
});

// Changing theme keeps the reader on the paragraph they were reading.
//
// A theme carries a font and a size. Both re-break every line, so the same page NUMBER
// holds different text afterwards. applyTheme set them straight onto the root, the book
// repaginated underneath, and the reader was left wherever the old page number now fell.
// Font Appearance and spacing already went through applySpacing -- read the block on
// screen, change, seek back -- and themes did not.
//
// The control matters: if the size change did not move the anchor onto a different page,
// the anchor staying visible would prove nothing. So the suite also asserts that the
// relayout genuinely moved it.
//
// The second half is the case a BLOCK anchor gets wrong. A page that opens partway
// through a paragraph has, as its first block of its own, whatever starts below that
// paragraph -- so returning to that block lands on the page where the next paragraph
// begins, which after a size change can be the page after the text being read. Measured
// in a real book: the first text on screen was the tail of a paragraph from the previous
// page. So that half asserts on the first CHARACTER on screen, and its control is that
// the page really does open mid-paragraph.
group('Changing the theme', { width: 1400 }, async ({ page, info, ok: assert }) => {
    const FONT = "'Literata', 'Merriweather', serif";

    /** Is the block visible on the page currently in view? */
    function anchorState(mi) {
        const ed = document.getElementById('editor');
        const host = ed.getBoundingClientRect();
        const el = lineOnPage(mi);
        let visible = false;
        if (el) {
            for (const r of el.getClientRects()) {
                if (r.width < 1 || r.height < 1) continue;
                if (r.right <= host.left + 1 || r.left >= host.right - 1) continue;
                if (r.bottom <= host.top + 1 || r.top >= host.bottom - 1) continue;
                visible = true;
                break;
            }
        }
        return {
            visible,
            page: PageMap.current(),
            pageOfAnchor: PageMap.pageOfBlock(mi),
            count: PageMap.count(),
            fs: document.documentElement.style.getPropertyValue('--fs')
        };
    }

    /** Poll for the anchor to be on screen, then hold past the settle chain and re-check. */
    async function landed(page, mi) {
        const start = Date.now();
        let st = null;
        while (Date.now() - start < 3000) {
            st = await page.evaluate(anchorState, mi);
            if (st.visible) break;
            await pause(100);
        }
        // applySpacing's settle chain keeps correcting for ~1.5s. A late correction that
        // moved the view off the anchor would be the bug in another form, so look again once
        // the chain has run out.
        const waited = Date.now() - start;
        if (waited < 1800) await sleep(1800 - waited);
        return await page.evaluate(anchorState, mi);
    }

    /** The first character actually on screen, remembered in the page for later. */
    function markFirstChar() {
        const ed = document.getElementById('editor');
        const host = ed.getBoundingClientRect();
        const on = (rc) => rc && rc.width >= 1 && rc.right > host.left + 1 && rc.left < host.right - 1
            && rc.bottom > host.top + 1 && rc.top < host.bottom - 1;
        const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
        let n, hit = null;
        while (!hit && (n = w.nextNode())) {
            if (!n.nodeValue.trim()) continue;
            const whole = document.createRange();
            whole.selectNodeContents(n);
            if (!Array.from(whole.getClientRects()).some(on)) continue;
            const r = document.createRange();
            for (let i = 0; i < n.nodeValue.length; i++) {
                r.setStart(n, i); r.setEnd(n, i + 1);
                if (on(r.getClientRects()[0])) { hit = { n, i }; break; }
            }
        }
        window.__firstChar = hit;
        const mi = topLeftModelIndexTwoCol();
        const bel = mi >= 0 ? lineOnPage(mi) : null;
        return {
            page: PageMap.current(),
            text: hit ? hit.n.nodeValue.substr(hit.i, 40) : null,
            charInAnchor: !!(hit && bel && bel.contains(hit.n))
        };
    }

    /** Is the remembered character on screen now? */
    function firstCharVisible() {
        const hit = window.__firstChar;
        if (!hit || !hit.n.isConnected) return false;
        const ed = document.getElementById('editor');
        const host = ed.getBoundingClientRect();
        const r = document.createRange();
        r.setStart(hit.n, hit.i); r.setEnd(hit.n, hit.i + 1);
        const rc = r.getClientRects()[0];
        return !!(rc && rc.width >= 1 && rc.right > host.left + 1 && rc.left < host.right - 1
            && rc.bottom > host.top + 1 && rc.top < host.bottom - 1);
    }
    const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8');
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await settled(page);
    // A baseline theme first, so the change below is not the first application (which
    // is deliberately left to the resume logic).
    await page.evaluate((f) => applyTheme({ Name: 'Base', Bg: '#282828', Tx: '#EBDBB2', FN: f, FS: 16 }), FONT);
    await settled(page);
    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settled(page);
    await setLayout(page, 'pages');
    await settled(page);
    const paged = await page.evaluate(() => isPaginatedLayout());
    assert(paged, 'control: the layout is paginated');

    // Out-wait the column switch before moving. Its settle chain re-seeks to the
    // remembered anchor for ~1.5s, and a goto issued inside that window gets dragged back
    // to block 0 -- which made one run of this suite read page 0, where nothing can move
    // and every "still visible" check passes for free.
    await pause(2000);
    await page.evaluate(() => PageMap.goto(12));
    for (let i = 0; i < 20; i++) {
        if (await page.evaluate(() => PageMap.current()) === 12) break;
        await pause(100);
    }
    await pause(600);
    const anchor = await page.evaluate(() => { const t = firstVisibleTextPosition(); return t ? t.block : topLeftModelIndexTwoCol(); });
    const before = await page.evaluate(anchorState, anchor);
    info('reading block ' + anchor + ' on page ' + before.page + ' of ' + before.count + ' at ' + before.fs);
    assert(anchor > 0 && before.visible, 'control: an anchor block is on screen before the change');

    for (const fsNew of [22, 14]) {
        console.log('\n=== theme change to ' + fsNew + 'px ===');
        const pageBefore = await page.evaluate(() => PageMap.current());
        await page.evaluate((a) => applyTheme({ Name: 'T' + a.fs, Bg: '#1d2021', Tx: '#ebdbb2', FN: a.font, FS: a.fs }),
            { fs: fsNew, font: FONT });
        const st = await landed(page, anchor);
        info('now page ' + st.page + ' of ' + st.count + ' at ' + st.fs
            + '; the anchor is on page ' + st.pageOfAnchor + (st.visible ? ' (visible)' : ' (NOT visible)'));
        assert(st.fs === fsNew + 'px', 'control: the theme size was applied');
        assert(st.pageOfAnchor !== pageBefore,
            'control: the relayout moved the paragraph to a different page (' + pageBefore + ' -> ' + st.pageOfAnchor + ')');
        assert(st.visible, 'the reader is still on the paragraph they were reading');
    }
    console.log('\n=== long paragraphs: the page opens mid-paragraph ===');
    const sentence = 'The margin held the line where he had left off the night before, and the page turned under his hand as it always had. ';
    const longMd = Array.from({ length: 80 }, (_, i) => 'Paragraph ' + (i + 1) + '. ' + sentence.repeat(14)).join('\n\n');
    await page.evaluate((m) => loadMarkdownContent(m), longMd);
    await settled(page);
    await page.evaluate((f) => applyTheme({ Name: 'Base2', Bg: '#282828', Tx: '#EBDBB2', FN: f, FS: 16 }), FONT);
    await sleep(2000);
    assert(await page.evaluate(() => isPaginatedLayout()), 'control: still paginated after loading the second document');

    let mark = null;
    for (let p = 6; p <= 16 && !(mark && !mark.charInAnchor); p++) {
        await page.evaluate((x) => PageMap.goto(x), p);
        await sleep(700);
        mark = await page.evaluate(markFirstChar);
    }
    info('page ' + mark.page + ' opens with ' + JSON.stringify(mark.text) + ' (inside the anchor block: ' + mark.charInAnchor + ')');
    assert(mark && !mark.charInAnchor,
        'control: the page opens mid-paragraph, so the first text on screen is not in the first block that starts there');

    // Marked once, not before each change. Two changes in a row with no page turned between
    // them are still about the text the reader was on before the first: the page the first
    // change lands on can open with the tail of an earlier paragraph, and re-reading it as
    // the reading position walked the reader back a page per change (the first half's 14px
    // step, 2026-09-29).
    const m = await page.evaluate(markFirstChar);
    for (const fsNew of [22, 13]) {
        const pageBefore = await page.evaluate(() => PageMap.current());
        await page.evaluate((a) => applyTheme({ Name: 'L' + a.fs, Bg: '#1d2021', Tx: '#ebdbb2', FN: a.font, FS: a.fs }),
            { fs: fsNew, font: FONT });
        const start = Date.now();
        let vis = false;
        while (Date.now() - start < 3000) {
            vis = await page.evaluate(firstCharVisible);
            if (vis) break;
            await pause(100);
        }
        const waited = Date.now() - start;
        if (waited < 1800) await sleep(1800 - waited);
        vis = await page.evaluate(firstCharVisible);
        const after = await page.evaluate(() => PageMap.current());
        info(fsNew + 'px: page ' + pageBefore + ' -> ' + after + '; ' + JSON.stringify(m.text)
            + (vis ? ' is on screen' : ' is NOT on screen'));
        assert(after !== pageBefore, 'control: the ' + fsNew + 'px change moved the text to a different page');
        assert(vis, 'the text at the top of the page is still on screen after a ' + fsNew + 'px theme');
    }
});

// An edit on screen stays where it is on screen.
//
// Edits that span paragraphs rewrite the text and reload the document: bold, italic,
// strikethrough, code, heading, quote and list across several lines, Tab on list items,
// a delete across lines, and undo/redo of any of them. The reload pinned the edited line
// 48 px from the top (Tab: the top of the document), so bolding four lines half way down
// the window threw them to the top (Ed, 2026-09-29). Each case puts the first edited line
// 500 px down, applies the edit, and checks it is still there -- and that the edit really
// happened, since a no-op would pass for free.
//
// The other half of the rule: an edit that is NOT on screen is brought into view (undo
// from far away). And in 2-Col the page numbers survive the reload (0.10.15: pages 3-4
// read 1-2 of ~36 after Ctrl+Y).
group('Editing keeps the view still', { width: 1300 }, async ({ page, ok: assert }) => {
    const big = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8');
    const small = big.split('\n').slice(0, 400).join('\n');
    const AT = 500;
    const findRaw = (re, from) => page.evaluate((src, f) => {
        const r = new RegExp(src);
        for (let i = f || 0; i < DocumentModel.blocks.length; i++) if (r.test(DocumentModel.blocks[i].raw)) return i;
        return -1;
    }, re, from || 0);
    const rawOf = (bi) => page.evaluate((b) => DocumentModel.blocks[b].raw, bi);
    const topOf = (bi) => page.evaluate((b) => {
        const el = editor.querySelector('.block[data-model-index="' + b + '"]');
        if (!el) return null;
        return Math.round(el.getBoundingClientRect().top - mainContainer.getBoundingClientRect().top);
    }, bi);
    const place = (bi, at) => page.evaluate((b, y) => {
        ensureModelBlockVisible(b, { topPad: y });
        const el = editor.querySelector('.block[data-model-index="' + b + '"]');
        mainContainer.scrollTop += Math.round(el.getBoundingClientRect().top - mainContainer.getBoundingClientRect().top) - y;
    }, bi, at);
    // Select whole lines a..b the way a drag does, frozen as mouseup freezes it.
    const select = (a, b) => page.evaluate((x, y) => {
        
        const A = editor.querySelector('.block[data-model-index="' + x + '"]');
        const B = editor.querySelector('.block[data-model-index="' + y + '"]');
        keyboardToText();
        const r = document.createRange();
        r.selectNodeContents(B);
        r.setStart(A, 0);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        
        
    }, a, b);

    async function steady(label, bi, op) {
        await place(bi, AT);
        await sleep(250);
        const before = await topOf(bi);
        const rawBefore = await rawOf(bi);
        await op();
        await sleep(700);   // past the load's deferred sticky re-apply
        const after = await topOf(bi);
        assert((await rawOf(bi)) !== rawBefore, label + ': control -- the edit was applied');
        assert(Math.abs(before - AT) <= 1 && after != null && Math.abs(after - before) <= 2,
            label + ': the line stays put (' + before + ' -> ' + after + ' px)');
        await page.evaluate(() => HistoryManager.undo());
        await sleep(500);
        const undone = await topOf(bi);
        assert((await rawOf(bi)) === rawBefore && undone != null && Math.abs(undone - before) <= 2,
            label + ': undo restores it in the same place (' + undone + ' px)');
    }

    for (const [name, md] of [['large, virtualised', big], ['small, fully mounted', small]]) {
        await page.evaluate((m) => loadMarkdownContent(m), md);
        await sleep(1200);
        const virt = await page.evaluate(() => !!DocumentModel.virtEnabled);
        console.log('\n=== ' + name + ' (1-Col Scroll, virt ' + virt + ') ===');
        assert(virt === (md === big), 'control: the document is ' + (virt ? '' : 'not ') + 'virtualised');
        const bi = await findRaw('scroll marker row 92\\b');
        for (const t of ['bold', 'italic', 'strike', 'code', 'h2', 'quote', 'list']) {
            await steady(t + ' on 4 lines', bi, async () => {
                await select(bi, bi + 3);
                await page.evaluate((f) => applyFormatting(f), t);
            });
        }
        const bul = await findRaw('bullet item two', bi);
        await steady('Tab on 2 list items', bul, async () => {
            await select(bul, bul + 1);
            await page.evaluate(() => applyListIndentToSelection(1));
        });
        await steady('delete across 4 lines', bi, async () => {
            await select(bi, bi + 3);
            await page.keyboard.press('Backspace');
        });
    }

    console.log('\n=== an edit off screen is brought into view ===');
    {
        const bi = await findRaw('scroll marker row 92\\b');
        await place(bi, AT);
        await sleep(250);
        await select(bi, bi + 3);
        await page.evaluate(() => applyFormatting('bold'));
        await sleep(500);
        await page.evaluate(() => { mainContainer.scrollTop += 20000; });
        await sleep(500);
        const away = await topOf(bi);
        assert(away == null || away < 0 || away > 900, 'control: the edit is off screen (' + away + ')');
        await page.evaluate(() => HistoryManager.undo());
        await sleep(500);
        const back = await topOf(bi);
        assert(back != null && back >= 0 && back < 900, 'undo brings the edit into view (' + back + ' px)');
    }

    console.log('\n=== 2-Col: page numbers survive the reload ===');
    await page.evaluate((m) => loadMarkdownContent(m), big);
    await sleep(800);
    await page.evaluate(() => handleCommand('view_set:mode:preview'));
    await setLayout(page, 'pages');
    await sleep(2000);
    await page.evaluate(() => PageMap.goto(1));
    await sleep(400);
    const pst = () => page.evaluate(() => ({
        text: (document.getElementById('page-indicator') || {}).textContent,
        cur: PageMap.current(),
        mounted: editor.querySelectorAll('.block').length
    }));
    const p0 = await pst();
    assert(p0.cur === 1 && p0.mounted <= 800, 'control: on spread 1 with one range mounted (' + p0.text + ')');
    const tl = await page.evaluate(() => topLeftModelIndexTwoCol() + 6);
    for (const step of ['bold', 'undo', 'redo']) {
        if (step === 'bold') {
            await select(tl, tl + 3);
            await page.evaluate(() => applyFormatting('bold'));
        } else {
            await page.evaluate((s) => HistoryManager[s](), step);
        }
        await sleep(600);
        const p = await pst();
        assert(p.text === p0.text && p.cur === p0.cur && p.mounted <= 800,
            step + ': same page and numbers, one range mounted (' + p.text + ', ' + p.mounted + ' blocks)');
    }
});

// Paragraph Spacing in a document: 1, 1.3, 1.6 and 2 lines, and the reader stays put.
//
// Between two Markdown paragraphs stands an empty line, itself a line tall, so until 0.33.5
// Tight and Normal looked the same (Ed, 2026-12-24). That line now makes up the space asked for,
// at every line spacing. Measured here as the space between
// the last line of one paragraph and the first line of the next, in Preview and Source, in a
// file long enough that only part of it is mounted. A change of spacing or text size also moved
// the text being read: ten paragraphs in one column, a page at a time in two. Books: window-browser.mjs.
const STEPS = [1, 3, 7, 12];   // ParaSpacingPresets, TypoZen_App.cs
const LINES = [1, 1.3, 1.6, 2];

/** Median space between neighbouring paragraphs, their empty line included, in line heights. */
function gapInLines(selector) {
    const els = [...document.querySelectorAll(selector)], out = [];
    let line = 0;
    const lines = el => {   // the text's own line boxes; a range over elements adds their boxes too
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange(), all = [];
        for (let n; (n = w.nextNode());) { r.selectNodeContents(n); all.push(...r.getClientRects()); }
        return all.filter(x => x.width > 1 && x.height > 4);
    };
    const full = els.filter(e => e.textContent.trim().length > 40);
    for (let i = 1; i < full.length; i++) {
        const a = lines(full[i - 1]), b = lines(full[i]);
        if (a.length < 2 || !b.length) continue;
        line = line || a[1].top - a[0].top;
        const d = b[0].top - a[a.length - 1].top - line;
        if (d > 0 && d < 8 * line) out.push(d / line);   // not across a column
    }
    out.sort((x, y) => x - y);
    return out.length ? +out[out.length >> 1].toFixed(2) : null;
}

const text = Array.from({ length: 1300 }, (_, i) => 'Paragraph ' + i + ' ' + 'the quick brown fox jumps over the lazy dog and seven wizards. '.repeat(6)).join('\n\n');
async function show(page, cmds, md) {
    await page.evaluate(t => loadMarkdownContent(t), md);
    for (const c of cmds) { await page.evaluate(x => handleCommand(x), c); await settled(page); }
}
const set = async (page, v) => { await page.evaluate(x => handleCommand('view_profile:' + JSON.stringify({ para: +x })), v); await settled(page); };

async function layout({ page, ok }, name, cmds, selector) {
    await show(page, cmds, text);
    const source = selector.includes('cm-line');
    if (!source) { await page.evaluate(() => goToModelBlock(1300)); await settled(page); }
    for (const lh of [1.2, 1.4, 1.8]) {
        await page.evaluate(x => handleCommand('view_profile:' + JSON.stringify({ lh: +x })), lh);
        const gaps = [];
        for (const v of STEPS) { await set(page, v); gaps.push(await page.evaluate(gapInLines, selector)); }
        ok(gaps.every((g, i) => g != null && Math.abs(g - LINES[i]) < 0.04), name + ', line spacing ' + lh + ': ' + gaps.join(' / ') + ' lines', gaps);
    }
}

/** The text at the top of the view must still be there after a change of spacing or size. */
async function staysPut({ page, ok }, name, cmds, roundTrip) {
    await show(page, cmds, text);
    await page.evaluate(() => goToModelBlock(1300)); await settled(page);
    if (roundTrip) for (const m of ['source', 'wysiwyg']) { await page.evaluate(x => handleCommand('view_set:mode:' + x), m); await settled(page); }
    const paged = await page.evaluate(() => isPaginatedLayout());
    const rest = () => paged ? new Promise(r => setTimeout(r, 700)) : null;   // the jump looks again for 400 ms
    await rest();
    // The first paragraph in view, or paragraph `at` wherever it stands now.
    const where = (at) => page.evaluate(at => {
        const box = document.getElementById('main-container').getBoundingClientRect();
        for (const el of document.querySelectorAll('#editor .block')) {
            const mi = +el.getAttribute('data-model-index');
            const seen = el.firstChild && [...el.getClientRects()].find(r => r.bottom > box.top + 1 && r.top < box.bottom && r.right > box.left + 5 && r.left < box.right - 5);
            if (at == null ? seen : mi === at) return { at: mi, y: Math.round(el.getBoundingClientRect().top), seen: !!seen };
        }
        return null;
    }, at);
    const before = await where(), after = [];
    for (const c of ['{"para":12}', '{"para":1}', '{"lh":2}', '{"fs":4}', '{"fs":2}'].map(p => 'view_profile:' + p)) {
        await page.evaluate(x => handleCommand(x), c); await settled(page); await rest(); after.push(await where(before.at));
    }
    ok(before.at > 1200 && after.every(a => a && a.seen && (paged || Math.abs(a.y - before.y) <= 2)), name + ': the paragraph being read stays on screen', { before, after });
}

/** An empty line typed on and emptied again is the same line. */
async function emptied({ page, ok }) {
    await show(page, [layoutCmd('scroll')], 'one\n\ntwo');
    const height = () => page.evaluate(() => editor.querySelector('.block[data-model-index="1"]').getBoundingClientRect().height);
    await set(page, STEPS[0]);
    const before = await height();
    await page.evaluate(() => focusBlock(editor.querySelector('.block[data-model-index="1"]'), 0));
    await page.keyboard.type('ab'); await settled(page);
    const typed = await height();
    await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await settled(page);
    ok(typed > before + 4 && Math.abs(await height() - before) < 0.5, 'an empty line typed on and emptied is as short as before', { before, typed, after: await height() });
}

async function code({ page, ok }) {
    await show(page, [layoutCmd('scroll')], 'a\n\nb\n\nc');
    await page.evaluate(() => { state.docExt = 'js'; });
    for (const v of STEPS) {
        await set(page, v);
        for (const lh of [1.2, 1.8]) for (const [mode, sel] of [['wysiwyg', '#editor .block'], ['source', '#source-cm .cm-line']]) {
            for (const c of ['view_profile:' + JSON.stringify({ lh: +lh }), 'view_set:mode:' + mode]) { await page.evaluate(x => handleCommand(x), c); await settled(page); }
            const step = await page.evaluate(s => {
                const els = [...document.querySelectorAll(s)], t = els.map(b => b.getBoundingClientRect().top), fs = parseFloat(getComputedStyle(els[0]).fontSize);
                return [(t[1] - t[0]) / fs, (t[2] - t[1]) / fs];
            }, sel);
            ok(step.every(x => Math.abs(x - lh) < 0.01), 'code, ' + mode + ': every line, empty or not, is ' + lh + ' (paragraph step ' + v + ' px)', step);
        }
    }
}

group('Paragraph spacing, two pages', { width: 1400 }, t => layout(t, 'two pages', [layoutCmd('pages')], '#editor .block'));
group('Paragraph spacing, one column', { width: 1400 }, t => layout(t, 'one column', [layoutCmd('scroll')], '#editor .block'));
group('Paragraph spacing, Source', { width: 1400 }, t => layout(t, 'Source', ['view_set:mode:source'], '#source-cm .cm-line'));
group('Paragraph spacing in code', { width: 1400 }, code);
group('Paragraph spacing, an emptied line', { width: 1400 }, emptied);
group('Spacing keeps the place, two pages', { width: 1400 }, t => staysPut(t, 'two pages', [layoutCmd('pages')]));
group('Spacing keeps the place, one column', { width: 1400 }, t => staysPut(t, 'one column', [layoutCmd('scroll')]));
group('Spacing keeps the place, one column, back from Source', { width: 1400 }, t => staysPut(t, 'one column, back from Source', [layoutCmd('scroll')], true));

// The sidebar outline follows the headings, and only the headings.
//
//   - typing a new heading in Preview puts it in the outline
//   - moving the caret or typing ordinary text does not rebuild the outline list (it used
//     to be thrown away and rebuilt after every stats pass, including caret moves)
//   - editing a heading and arrowing away updates its entry
//   - Source still builds its own outline
group('The outline follows', { width: 1400 }, async ({ page, info, ok: assert }) => {
    const outlineTitles = (page) => page.evaluate(() =>
        [...document.querySelectorAll('#outline-list .outline-item')].map(e => e.innerText));
    // Stats run debounced, then the outline 250 ms after: wait past both.
    const afterStats = (page) => new Promise(r => setTimeout(r, 1100)).then(() => settled(page));
    const hasList = await page.evaluate(() => !!document.getElementById('outline-list'));
    assert(hasList, 'outline list exists');

    console.log('\n=== Preview: headings in, headings out, nothing else rebuilds ===');
    await page.evaluate(() => loadMarkdownContent('# Alpha\n\nFirst paragraph.\n\n# Beta\n\nSecond paragraph.'));
    await page.evaluate(() => handleCommand('view_set:mode:wysiwyg'));
    await settled(page);
    await page.evaluate(() => updateOutline());
    assert(JSON.stringify(await outlineTitles(page)) === '["Alpha","Beta"]', 'starts with Alpha, Beta');

    // Mark the current list; a rebuild replaces its children.
    await page.evaluate(() => { document.querySelector('#outline-list .outline-item').__mark = 1; });
    const para = await page.$$('#editor .block');
    await para[1].click();
    await page.keyboard.press('End');
    await page.keyboard.type(' More words.');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
    await afterStats(page);
    const kept = await page.evaluate(() => {
        const f = document.querySelector('#outline-list .outline-item');
        return !!(f && f.__mark === 1);
    });
    assert(kept, 'typing in a paragraph and moving the caret left the outline list alone');

    // A new heading: Enter at the end of the paragraph, then type one.
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('## Gamma');
    await page.keyboard.press('Enter');
    await afterStats(page);
    let titles = await outlineTitles(page);
    assert(JSON.stringify(titles) === '["Alpha","Gamma","Beta"]', 'a typed heading appears in place (got ' + JSON.stringify(titles) + ')');

    // Edit an existing heading, then leave it by arrowing into the next block.
    const alpha = (await page.$$('#editor .block'))[0];
    await alpha.click();
    await page.keyboard.press('End');
    await page.keyboard.type('Z');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await afterStats(page);
    titles = await outlineTitles(page);
    assert(titles[0] === 'AlphaZ', 'editing a heading and arrowing away updates it (got ' + JSON.stringify(titles) + ')');

    console.log('\n=== Source builds its own outline ===');
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await settled(page);
    await page.evaluate(() => updateOutline());
    titles = await outlineTitles(page);
    assert(titles.includes('Gamma') && titles.includes('AlphaZ'), 'Source outline lists the headings (' + JSON.stringify(titles) + ')');
    await page.evaluate(() => handleCommand('view_set:mode:wysiwyg'));
    await settled(page);
    await afterStats(page);
    titles = await outlineTitles(page);
    assert(titles.includes('Gamma'), 'back in Preview the outline is still right (' + JSON.stringify(titles) + ')');

    console.log('\n=== cost of one stats pass + outline refresh, 1 MB ===');
    const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').repeat(5);
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await settled(page);
    await page.evaluate(() => updateOutline());
    const ms = await page.evaluate(() => {
        const refresh = typeof updateOutlineIfHeadingsChanged === 'function'
            ? updateOutlineIfHeadingsChanged : updateOutline;
        const t = performance.now();
        for (let i = 0; i < 10; i++) { _contentCache = null; updateStatsNow(); refresh(); }
        return (performance.now() - t) / 10;
    });
    info(md.length + ' chars: ' + ms.toFixed(1) + ' ms per stats pass + outline refresh');
});

await finish();
