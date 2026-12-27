/**
 * Preview in pages: what fits, the page numbers, two pages side by side.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, sleep } from './page-suite.mjs';
import { settled } from './settle.mjs';
import { setLayout } from './layouts.mjs';

// A page fits the pane, and stays fitting after a hundred turns.
//
// This is the check that was missing while pages drifted. The suite that existed compared
// the page stride against the column pitch -- and both were computed from the same number,
// so they agreed with each other while the text ran off the right-hand edge of the window
// and the previous column showed down the left margin. Two quantities derived from one
// mistake will always agree.
//
// What a reader can see, and therefore what this asserts:
//
//   - no text is clipped: every laid-out fragment sits inside the pane
//   - a column starts at the pane's left edge, not part way across it
//   - after many page turns both are still true, because drift accumulates
//
// Runs in headless Chrome in a few seconds, which is the point: the geometry does not need
// the shell, and a check nobody waits twenty minutes for is a check that gets run.
group('What fits on a page', { width: 1437 }, async ({ page, info, ok: assert }) => {
    /** Geometry of what is actually on the page, in pane coordinates. */
    function fitState() {
        const ed = document.getElementById('editor');
        const pane = ed.getBoundingClientRect();
        const paneW = ed.clientWidth;

        let worstRight = -Infinity, worstRightText = '';
        let worstInk = -Infinity, worstInkText = '';
        let leftmost = Infinity;
        let fragments = 0, lines = 0;

        const range = document.createRange();

        for (const b of ed.querySelectorAll('.block')) {
            // Per-fragment, never the bounding box: a paragraph running from one column into
            // the next reports the union of its fragments, which spans both.
            for (const r of b.getClientRects()) {
                if (r.width <= 0 || r.height <= 0) continue;
                const left = r.left - pane.left;
                const right = r.right - pane.left;
                // Only what is on the visible spread; columns beyond it are legitimately
                // off to the right waiting to be scrolled to.
                if (right <= 0 || left >= paneW) continue;
                fragments++;
                if (right > worstRight) {
                    worstRight = right;
                    worstRightText = (b.innerText || '').replace(/\s+/g, ' ').slice(0, 30);
                }
                if (left < leftmost) leftmost = left;
            }

            // And now the ink, which is a different measurement and the one that matters.
            //
            // A block's box is the column width whatever the text inside it does. With
            // white-space: pre the text does not wrap, so the line runs thousands of pixels
            // past the box while every element rect above still reports a tidy 1017.6px --
            // which is why this suite passed, in this exact file, while every page of every
            // book was painted on top of the four pages after it. Range rects are line boxes:
            // they follow the glyphs.
            range.selectNodeContents(b);
            for (const r of range.getClientRects()) {
                if (r.width <= 0 || r.height <= 0) continue;
                const left = r.left - pane.left;
                const right = r.right - pane.left;
                if (right <= 0 || left >= paneW) continue;
                lines++;
                if (right > worstInk) {
                    worstInk = right;
                    worstInkText = (b.innerText || '').replace(/\s+/g, ' ').slice(0, 30);
                }
            }
        }

        return {
            paneW: paneW,
            stride: (typeof PageGeometry !== 'undefined') ? PageGeometry.stride() : PageMap.width(),
            scrollLeft: Math.round((ed.scrollLeft || 0) * 100) / 100,
            maxScroll: Math.round(PageGeometry.maxScroll()),
            overflowRight: Math.round((worstRight - paneW) * 100) / 100,
            overflowText: worstRightText,
            inkOverflow: Math.round((worstInk - paneW) * 100) / 100,
            inkText: worstInkText,
            leftmost: Math.round(leftmost * 100) / 100,
            fragments: fragments,
            lines: lines,
            page: PageMap.current(),
            pages: PageMap.count()
        };
    }

    async function checkLayout(page, label, turns) {
        console.log('\n=== ' + label + ' ===');

        let s = await page.evaluate(fitState);
        info('pane ' + s.paneW + 'px, stride ' + s.stride + ', ' + s.fragments +
             ' fragments and ' + s.lines + ' lines on screen');
        assert(s.fragments > 0, label + ': something is laid out to look at');

        // A column of text must not be wider than the pane it is read in.
        assert(s.overflowRight <= 1,
            label + ': no text runs past the right edge of the pane (' +
            s.overflowRight + 'px over, at "' + s.overflowText + '")');
        assert(s.inkOverflow <= 1,
            label + ': and no rendered line does either (' +
            s.inkOverflow + 'px over, at "' + s.inkText + '")');
        assert(s.leftmost >= -1,
            label + ': nothing hangs off the left edge (' + s.leftmost + 'px)');

        // Turn a lot of pages. One page of drift is invisible; a hundred is not, which is
        // exactly why this went unnoticed until page 411 of a novel.
        for (let i = 0; i < turns; i++) await page.evaluate(() => PageMap.step(1));
        await settled(page);

        s = await page.evaluate(fitState);
        info('after ' + turns + ' turns: page ' + s.page + ' of ' + s.pages +
             ', scrollLeft ' + s.scrollLeft + ', leftmost fragment at ' + s.leftmost + 'px');

        // Before anything else: there is still something to look at. With nothing on screen
        // worstRight stays -Infinity, serialises as null, and null <= 1 is true in Javascript
        // -- so every check below would pass on a blank page. Seen for real: 40 turns in
        // 2-column ran off the end of the document and the suite reported "nullpx over".
        assert(s.fragments > 0,
            label + ': there is still a page of text after ' + turns + ' turns (page ' +
            s.page + ' of ' + s.pages + ')');
        assert(s.overflowRight <= 1,
            label + ': still nothing past the right edge after ' + turns + ' turns (' +
            s.overflowRight + 'px over, at "' + s.overflowText + '")');
        assert(s.inkOverflow <= 1,
            label + ': and still no line past it either (' +
            s.inkOverflow + 'px over, at "' + s.inkText + '")');

        // The reader is looking at the start of a column, not part way into one. This is the
        // drift itself: a fraction of a pixel lost per page, accumulating until a sliver of the
        // previous column is showing.
        assert(Math.abs(s.leftmost) <= 2,
            label + ': a column still starts at the left edge after ' + turns + ' turns (' +
            s.leftmost + 'px in)');

        // And the scroll offset is a whole number of strides -- the same statement as above,
        // made against the model rather than the pixels.
        //
        // Except on the last page, which is the point of the exception rather than a hole in
        // the check. The final page of a range is partial: content ends part way into it, so
        // its start offset sits just past the furthest scrollLeft can reach. Snapping back to
        // the previous whole boundary is what this used to require, and it hid the tail of
        // every range and stranded the reader -- the map offered a page the seek could not
        // reach, so paging forward clamped onto itself and never crossed into the next range.
        // The last page now ends at maxScroll, flush right, as a short page should.
        // If the walk ran to the end, step back one page and measure there. Skipping the check
        // when we happen to be on the last page would make it vacuous -- and since every one of
        // these walks reaches the end, it would be vacuous in every case, which is precisely the
        // hollow pass this file already had to have fixed once.
        let offsetState = s;
        if (s.scrollLeft >= s.maxScroll - 1) {
            info(label + ': ran to the end, resting at ' + s.scrollLeft + ' of ' + s.maxScroll +
                 '; measuring the offset one page back');
            await page.evaluate(() => PageMap.step(-1));
            await settled(page);
            offsetState = await page.evaluate(fitState);
        }
        const rem = Math.min(offsetState.scrollLeft % offsetState.stride,
            offsetState.stride - (offsetState.scrollLeft % offsetState.stride));
        s = offsetState;
        assert(rem <= 1,
            label + ': the scroll offset is a whole number of pages (' +
            s.scrollLeft + ' with stride ' + s.stride + ', ' + rem.toFixed(2) + ' out)');
    }
    const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8');
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await settled(page);
    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settled(page);

    // Widths that are not round numbers on purpose. The pane resolves against its
    // parent, and a fractional parent is what produced a fractional column against an
    // integer stride -- 911.36px in the running app, losing a third of a pixel a page.
    for (const width of [1600, 1437, 1281]) {
        await page.setViewport({ width: width, height: 900 });
        await settled(page);

        await setLayout(page, 'page');
        await settled(page);
        await checkLayout(page, width + 'px wide, 1 column', 100);

        await setLayout(page, 'pages');
        await settled(page);
        await checkLayout(page, width + 'px wide, 2 columns', 100);
    }

    // Word Wrap off, which is a saved View setting and was the whole of "the epubs
    // are corrupt".
    //
    // Everything above runs with the default, so nothing here had ever seen
    // body.nowrap -- and body.nowrap sets white-space: pre on every block. That rule
    // predates paginated 1-column and assumes an unwrapped line has somewhere to go
    // sideways; on a page the sideways axis is the page axis, so the line runs across
    // the next four columns instead and the reader sees five pages at once. It was on
    // in the reporter's settings the entire time these suites were being written.
    await settled(page);
    await page.evaluate(() => handleCommand('wordwrap_off'));
    await settled(page);
    try {
        for (const cols of [1, 2]) {
            await setLayout(page, cols === 2 ? 'pages' : 'page');
            await settled(page);
            assert(await page.evaluate(() => document.body.classList.contains('nowrap')),
                'Word Wrap off, ' + cols + ' column: the setting really is applied');
            await checkLayout(page, 'Word Wrap off, ' + cols + ' column', 40);
        }
    } finally {
        await page.evaluate(() => handleCommand('wordwrap_on'));
        await settled(page);
    }

    // The rest of the persisted view settings, each against the same geometry.
    //
    // Word Wrap above is here because it broke every page of every book while forty-nine
    // suites stayed green -- and the only reason it was invisible is that every suite ran
    // at the defaults. That is an argument about the whole set, not about one member of
    // it, so the others get the same treatment: margins change the pane width, the
    // sidebar changes it again, and focus and typewriter both move the view. Cheap,
    // because checkLayout is the same check already written.
    for (const [name, on, off] of [
        ['wide margins', 'view_profile:{"margin":"wide"}', 'view_profile:{"margin":"narrow"}'],
        ['regular margins', 'view_profile:{"margin":"regular"}', 'view_profile:{"margin":"narrow"}'],
        ['the sidebar open', 'toggle_sidebar', 'toggle_sidebar'],
        ['focus mode', 'toggle_focus', 'toggle_focus'],
        ['typewriter mode', 'toggle_typewriter', 'toggle_typewriter']
    ]) {
        await page.evaluate((c) => handleCommand(c), on);
        // Margins hold the reader's place, as line spacing does: the last look is at 400 ms.
        if (/margin/.test(name)) await new Promise(r => setTimeout(r, 900));
        await settled(page);
        try {
            await checkLayout(page, name, 12);
        } finally {
            await page.evaluate((c) => handleCommand(c), off);
            if (/margin/.test(name)) await new Promise(r => setTimeout(r, 900));
            await settled(page);
        }
    }

    // A resize with no command after it.
    //
    // This is the case a pinned pixel width fails: the pane keeps the size it was given,
    // the container is now a different size, and the text runs off the edge until
    // something happens to lay it out again. Nothing below asks for a relayout -- if the
    // geometry only follows its container when told to, this fails.
    await page.setViewport({ width: 1103, height: 780 });
    await settled(page);
    await checkLayout(page, 'after a resize, with nothing asking for a relayout', 40);

    await page.setViewport({ width: 1731, height: 941 });
    await settled(page);
    await checkLayout(page, 'after growing again', 40);
});

// Pagination is a real page model, not scrolling by a bit (Phase 4).
//
// These are the checks that would have caught what shipped: 1-column "pagination" was
// scrollBy(window.innerHeight * 0.9) with smooth behaviour, so pages were never aligned
// to anything, Page Down did not land on a boundary, and turning back stuttered because
// there was no boundary to return to. Nothing asserted that a page turn produced a page.
//
// The properties that make pagination pagination:
//   - a page map exists, with more than one page, in both layouts
//   - forward then back returns to exactly the same offset (no accumulated drift)
//   - repeated turns land on mapped offsets, never between pages
//   - a page turn actually changes what is on screen
//   - page boundaries do not slice a block in half
group('Pages', { width: 1600 }, async ({ page, info, ok: assert }) => {
    function pageState() {
        const ed = document.getElementById('editor');
        const main = document.getElementById('main-container');
        const twoCol = ed.classList.contains('two-col-layout');
        PageMap.ensure();
        const host = (twoCol ? ed : main).getBoundingClientRect();
        const visible = [];
        ed.querySelectorAll('.block').forEach(b => {
            const r = b.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) return;
            if (r.bottom <= host.top + 1 || r.top >= host.bottom - 1) return;
            if (r.right <= host.left + 1 || r.left >= host.right - 1) return;
            const mi = DocumentModel.modelIndexOfEl(b);
            if (mi >= 0) visible.push(mi);
        });
        visible.sort((a, b) => a - b);
        return {
            layout: PageMap.layout,
            pageCount: PageMap.pages.length,
            current: PageMap.current(),
            offset: Math.round(twoCol ? (ed.scrollLeft || 0) : (main.scrollTop || 0)),
            offsets: PageMap.pages.map(p => Math.round(p.offset)),
            visible: visible
        };
    }

    async function checkLayout(page, label) {
        console.log('\n=== ' + label + ' ===');
        let s = await page.evaluate(pageState);
        info('map: ' + s.pageCount + ' pages, currently ' + s.current);
        assert(s.pageCount > 1, label + ': the page map has more than one page (' + s.pageCount + ')');

        // Turn forward three pages; each must land exactly on a mapped offset.
        const seen = [];
        for (let i = 0; i < 3; i++) {
            await page.evaluate(() => PageMap.step(1));
            await settled(page);
            s = await page.evaluate(pageState);
            seen.push({ page: s.current, offset: s.offset, first: s.visible[0] });
            assert(s.offsets.indexOf(s.offset) !== -1,
                label + ': turn ' + (i + 1) + ' lands on a page boundary (offset ' + s.offset + ')');
        }
        info('forward: ' + seen.map(x => 'p' + x.page + '@' + x.offset).join(' -> '));

        assert(seen[0].page < seen[1].page && seen[1].page < seen[2].page,
            label + ': each turn advances exactly one page');
        assert(seen[0].first !== seen[2].first,
            label + ': turning pages changes what is on screen');

        // Forward then back must return to the identical offset. The old scrollBy path
        // could not: a fractional nudge with smooth scrolling never retraces itself.
        const before = await page.evaluate(pageState);
        await page.evaluate(() => PageMap.step(1));
        await settled(page);
        await page.evaluate(() => PageMap.step(-1));
        await settled(page);
        const after = await page.evaluate(pageState);
        assert(after.offset === before.offset,
            label + ': forward then back returns to the same offset (' + after.offset + ' vs ' + before.offset + ')');
        assert(after.current === before.current,
            label + ': forward then back returns to the same page');

        // Ten turns, still exactly on boundaries: proves nothing accumulates.
        for (let i = 0; i < 10; i++) { await page.evaluate(() => PageMap.step(1)); }
        await settled(page);
        s = await page.evaluate(pageState);
        if (s.offsets.indexOf(s.offset) === -1) {
            const near = s.offsets.filter(o => Math.abs(o - s.offset) < 4000);
            console.log('  ..   offset ' + s.offset + ', page ' + s.current + ' of ' +
                s.offsets.length + ', nearby boundaries ' + JSON.stringify(near));
        }
        assert(s.offsets.indexOf(s.offset) !== -1,
            label + ': still exactly on a boundary after ten turns (offset ' + s.offset + ')');
        return s;
    }
    const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8');
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await settled(page);

    // Reader forces Pagination, which is what is being tested.
    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settled(page);

    await checkLayout(page, '1-column pagination');

    await setLayout(page, 'pages');
    await settled(page);
    await checkLayout(page, '2-column pagination');

    console.log('\n=== page boundaries respect blocks ===');
    // In 1 column a page must start at the top of a block, never mid-block.
    await setLayout(page, 'page');
    await settled(page);
    // Measured, not derived. Comparing each page offset against prefixHeight() would
    // be circular -- the map is built from prefixHeight, so it can only agree with
    // itself. Turn to a page and measure where the block really rendered.
    // Behaviour, not internals: go to a page, then ask which page the block now at the
    // top of the screen reports itself to be on. Those must agree, or navigation and
    // lookup disagree and a column switch cannot land anywhere sensible.
    const bounds = await page.evaluate(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const bad = [];
        for (const i of [1, 2, 3, 5, 8]) {
            if (i >= PageMap.count()) continue;
            PageMap.goto(i);
            await sleep(250);
            const top = topLeftModelIndexTwoCol();
            if (top < 0) { bad.push({ page: i, why: 'nothing visible' }); continue; }
            const reported = PageMap.pageOfBlock(top);
            if (reported !== i) bad.push({ page: i, topBlock: top, reportedPage: reported });
        }
        return { pages: PageMap.count(), bad: bad };
    });
    assert(bounds.bad.length === 0,
        'the block on screen agrees with the page we navigated to (' + bounds.pages +
        ' pages' + (bounds.bad.length ? ', bad: ' + JSON.stringify(bounds.bad) : '') + ')');

    console.log('\n=== switching layouts always lands ON a page ===');
    {
        // Both reported symptoms in one check. Restoring the caret focuses a block, and
        // focusing inside a horizontally scrolled multi-column container makes the
        // browser scroll it into view -- which parked the view between two pages,
        // showing half of each. Every switch must finish on a stored boundary, and on
        // the page that holds what the reader was looking at.
        const snap = () => page.evaluate(() => {
            const sl = Math.round(editor.scrollLeft || 0);
            const w = Math.round(PageMap.width());
            // Rendered columns, not the computed property: the geometry is driven by a
            // pixel column-width now, so column-count reads auto in both layouts.
            const ed = document.getElementById('editor');
            const edLeft = ed.getBoundingClientRect().left;
            const paneW = ed.clientWidth;
            const lefts = new Set();
            for (const b of ed.querySelectorAll('.block')) {
                for (const r of b.getClientRects()) {
                    if (r.width <= 0 || r.height <= 0) continue;
                    const x = r.left - edLeft;
                    if (x >= -2 && x < paneW - 2) lefts.add(Math.round(x));
                }
            }
            return {
                cols: String(lefts.size),
                scrollLeft: sl,
                scrollTop: Math.round(editor.scrollTop || 0),
                onBoundary: (sl % w) < 2,
                page: PageMap.current(),
                topBlock: topLeftModelIndexTwoCol()
            };
        });

        await setLayout(page, 'pages');
        await settled(page);
        await page.evaluate(() => { PageMap.step(1); });
        await settled(page);
        await page.evaluate(() => { PageMap.step(1); });
        await settled(page);
        const two = await snap();
        info('2-col page ' + two.page + ', top block ' + two.topBlock);
        assert(two.onBoundary, '2-column sits exactly on a page boundary after turning pages');

        await setLayout(page, 'page');
        await settled(page);
        const one = await snap();
        info('1-col page ' + one.page + ', top block ' + one.topBlock);
        assert(one.cols === '1', 'switched to a single column');
        assert(one.onBoundary,
            'switching to 1-column lands exactly on a page boundary, not between two (scrollLeft ' +
            one.scrollLeft + ')');
        assert(one.scrollTop === 0,
            'a page never scrolls vertically, so no diagonal half-page offset');
        // The block that was on screen before must be on the page now shown. Not
        // necessarily at the top: pages begin where the layout breaks, so arriving
        // partway down a page is correct.
        const holds = await page.evaluate((b) => PageMap.pageOfBlock(b), two.topBlock);
        assert(holds === one.page,
            'the page shown holds what was on screen before (block ' + two.topBlock +
            ' is on page ' + holds + ', showing page ' + one.page + ')');

        // And back again returns to where it started.
        //
        // CONTENT is the promise and is checked exactly: the reader must land on the
        // block they were reading. The page NUMBER is allowed to move by one while the
        // map is still part estimate, and that is not slack invented to get a pass --
        // switching columns invalidates every measurement, so the number that was
        // MEASURED at 21 on the way out is ESTIMATED on the way back. Measured against
        // estimated, one page in twenty-one, on a document the application is already
        // labelling "~" for exactly this reason (pageTotalIsApproximate). Demanding
        // equality here is demanding that an estimate agree with a measurement.
        //
        // Once every range has been laid out the estimate is gone and the number is
        // exact; that is what page-map-app asserts, against a settled map.
        await setLayout(page, 'pages');
        await settled(page);
        const back = await snap();
        const settledMap = await page.evaluate(() => PageChunks.allMeasured());
        const drift = Math.abs(back.page - two.page);
        assert(back.topBlock === two.topBlock,
            'switching back returns to the same content (block ' + back.topBlock +
            ' vs ' + two.topBlock + ')');
        assert(settledMap ? drift === 0 : drift <= 1,
            'and to the same page, within the estimate still in the map (page ' +
            back.page + ' vs ' + two.page + ', map ' +
            (settledMap ? 'fully measured' : 'part estimated') + ')');
    }

    console.log('\n=== pages are not left mostly blank ===');
    {
        // A <pre> with overflow-x: auto is a scroll container, and a scroll container
        // cannot be fragmented across a column break. A code fence only slightly taller
        // than the column therefore moved wholesale to the next one and left most of a
        // page empty behind it -- on the test document, 50 blocks were taller than the
        // 780px column, the worst by 11px. Paginated fences now wrap instead.
        await setLayout(page, 'pages');
        await settled(page);

        const tall = await page.evaluate(() => {
            const colH = editor.clientHeight;
            let over = 0, maxH = 0;
            editor.querySelectorAll('.block').forEach(b => {
                const h = b.getBoundingClientRect().height;
                if (h > maxH) maxH = h;
                // A fragmented block's rect spans its pieces, so compare against the
                // page rather than the column.
                if (h > colH * 2 + 4) over++;
            });
            return { colH: colH, maxH: Math.round(maxH), over: over };
        });
        assert(tall.over === 0,
            'no block is taller than a whole page (' + tall.over + ' over ' +
            (tall.colH * 2) + 'px)');

        const empt = await page.evaluate(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            const cap = editor.getBoundingClientRect().height * 2;
            let worst = { page: -1, fill: 1e9 };
            for (let p = 0; p < Math.min(PageMap.count(), 48); p += 4) {
                PageMap.goto(p);
                await sleep(40);
                // The last spread of a range with an odd column count is one leftover
                // column plus an empty pad. That is a short page, not a fence that
                // refused to break. Skip it; the defect this checks for empties a
                // page in the middle of the document.
                if (PageGeometry.localIndex() === PageGeometry.localCount() - 1) continue;
                const host = editor.getBoundingClientRect();
                let filled = 0;
                editor.querySelectorAll('.block').forEach(b => {
                    const r = b.getBoundingClientRect();
                    if (r.bottom <= host.top || r.top >= host.bottom) return;
                    if (r.right <= host.left || r.left >= host.right) return;
                    filled += r.height;
                });
                const frac = filled / cap;
                if (frac < worst.fill) worst = { page: p, fill: frac };
            }
            return worst;
        });
        assert(empt.fill > 0.5,
            'no sampled page is left mostly blank (emptiest was page ' + empt.page +
            ' at ' + Math.round(empt.fill * 100) + '% full)');
    }
});

// Go to page is the app's own panel (2026-12-06): Ctrl+G or a click on the page number at
// the foot opens it with the page in view filled in; typing a number and Enter goes there;
// Esc goes nowhere; keys typed into it do not turn pages behind it; and no browser dialog
// ever opens (it was window.prompt, which also hung any headless test that touched it).
//
// Large document first, two pages first; then Pages; Scroll has no pages and Ctrl+G does
// nothing there.
group('Go to page', { width: 1280, height: 800, host: true }, async ({ page, ok: assert }) => {
    const LARGE = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');
    // The app's side of the page: its messages arrive through __host.
    const dialogs = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => { }); });
    const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 40))));
    const settle = async () => { for (let i = 0; i < 4; i++) await frame(); };
    const panel = () => page.evaluate(() => {
        const m = document.getElementById('gotoModal');
        const i = document.getElementById('gotoModalPage');
        return { open: !!(m && !m.hidden && m.classList.contains('open') && m.getBoundingClientRect().width > 0),
                 value: i && i.value, focused: document.activeElement === i,
                 label: (document.getElementById('gotoModalRange') || {}).textContent };
    });
    const where = () => page.evaluate(() => {
        const twoCol = editor.classList.contains('two-col-layout');
        PageMap.ensure();
        const d = pageDisplayFromSpread(PageMap.current(), PageMap.count(), twoCol);
        return { left: d.left, total: d.totalLeaves, spread: PageMap.current() };
    });

    for (const [name, layout] of [['two pages', 'pages'], ['pages', 'page']]) {
        console.log('\n##### ' + name + ', large document #####');
        await page.evaluate(() => handleCommand('view_set:mode:preview'));
        await setLayout(page, layout);
        await page.evaluate((m) => finishLoadContent(m, false, false), LARGE);
        await settle();
        await page.evaluate(() => goToModelBlock(Math.floor(DocumentModel.blocks.length * 0.3)));
        await settle();
        // The caret in the text, as a writer's would be.
        await page.evaluate(() => { const b = [...document.querySelectorAll('#editor .block')].find(x => x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().left >= 0 && (x.textContent || '').length > 5); focusBlock(b); });
        const at = await where();

        await page.keyboard.down('Control'); await page.keyboard.press('g'); await page.keyboard.up('Control');
        await frame();
        let p = await panel();
        assert(p.open && p.focused && Number(p.value) === at.left,
            name + ': Ctrl+G opens the panel on the page in view (' + JSON.stringify(p) + ', at ' + at.left + ')');
        assert(/1–~?\d+/.test(p.label || ''), name + ': it says the range (' + p.label + ')');

        // Arrow keys belong to the number field, not the page behind it.
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('PageDown');
        await frame();
        assert((await where()).spread === at.spread, name + ': keys typed in the panel do not turn the page');

        await page.keyboard.press('Escape');
        await frame();
        p = await panel();
        assert(!p.open && (await where()).spread === at.spread, name + ': Esc closes it and goes nowhere');
        assert(await page.evaluate(() => editor.contains(document.activeElement) || document.activeElement === editor),
            name + ': and the keyboard is back in the text');

        const target = layout === 'pages' ? 41 : 20;
        await page.keyboard.down('Control'); await page.keyboard.press('g'); await page.keyboard.up('Control');
        await frame();
        await page.keyboard.type(String(target));   // the current page is selected, so this replaces it
        await page.keyboard.press('Enter');
        await settle();
        let w = await where();
        const want = layout === 'pages' ? target - ((target - 1) % 2) : target;
        assert(!(await panel()).open && w.left === want, name + ': typing ' + target + ' and Enter goes there (left page ' + w.left + ', want ' + want + ')');
        const ind = await page.evaluate(() => (document.getElementById('page-indicator') || {}).textContent || '');
        // One number, the right-hand page's in 2-Col: the left page's is always one less.
        assert(ind.trim().startsWith((layout === 'pages' ? want + 1 : want) + ' / '), name + ': the page number at the foot says so, once (' + ind + ')');
        // Typing straight away types on that page. The caret stayed pages back, and the first
        // letter turned the view back there and landed there (2026-12-06).
        const textBefore = await page.evaluate(() => getMarkdownContent(false));
        await page.keyboard.type('Z');
        await settle();
        const textAfter = await page.evaluate(() => getMarkdownContent(false));
        assert((await where()).left === want && textAfter.length === textBefore.length + 1,
            name + ': a letter typed next stays on page ' + want + ' (now ' + (await where()).left + ')');
        await page.keyboard.press('Backspace');
        await settle();
        assert((await page.evaluate(() => getMarkdownContent(false))) === textBefore, name + ': and Backspace gives the file back');
        // The same where a page begins partway through a paragraph: the browser scrolled back to the page before (2026-12-26).
        const home = (await where()).spread;
        const split = await page.evaluate(async () => {
            for (let i = PageMap.current() + 1; i < PageMap.current() + 60 && i < PageMap.count(); i++) {
                PageMap.goto(i);
                await new Promise(r => requestAnimationFrame(r));
                const at = startOfTextInView();
                if (!at || at.startContainer.nodeType !== 3 || !at.startOffset || !(at.startContainer.nodeValue[at.startOffset] || '').trim()) continue;
                caretToTopOfPageInView();
                return PageMap.current();
            }
            return -1;
        });
        await page.keyboard.type('Z');
        await settle();
        assert(split >= 0 && (await where()).spread === split, name + ': and at the top of a page that begins partway through a paragraph (' + split + ', now ' + (await where()).spread + ')');
        await page.keyboard.press('Backspace');
        await page.evaluate((i) => { PageMap.goto(i); caretToTopOfPageInView(); }, home);
        await settle();

        // A number past the end goes to the last page.
        await page.click('#page-indicator');
        await frame();
        p = await panel();
        assert(p.open && Number(p.value) === want, name + ': a click on the page number opens it too (' + JSON.stringify(p) + ')');
        await page.keyboard.type('999999');
        await page.click('#gotoModalOk');
        await settle();
        w = await where();
        assert(w.spread === (await page.evaluate(() => PageMap.count())) - 1, name + ': past the end goes to the last page (spread ' + w.spread + ')');

        // Return from Jump: back to where the jump left from, and never into another document.
        const back = async () => { await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('J'); await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await settle(); return where(); };
        w = await back();
        assert(w.left === want, name + ': Ctrl+Shift+J goes back to where the jump left from (' + w.left + ', want ' + want + ')');
        await page.click('#page-indicator'); await frame();
        await page.keyboard.type('5'); await page.click('#gotoModalOk'); await settle();
        await page.evaluate((m) => window.__host('load_content:' + m), 'Another document.\n\n' + LARGE);
        await settle();
        const fresh = await where();
        w = await back();
        assert(w.spread === fresh.spread, name + ': in a document opened since, it stays put (' + w.left + ', was ' + fresh.left + ')');
    }

    console.log('\n##### scroll: no pages #####');
    await setLayout(page, 'scroll');
    await settle();
    await page.evaluate(() => focusBlock(document.querySelector('#editor .block')));
    await page.keyboard.down('Control'); await page.keyboard.press('g'); await page.keyboard.up('Control');
    await frame();
    assert(!(await panel()).open, 'scroll: Ctrl+G opens nothing');
    // Far down a long file and into Reader, which has pages: the same place, not hundreds of lines back.
    await page.evaluate(() => goToModelBlock(Math.floor(DocumentModel.blocks.length * 0.4))); await settle();
    const wasAt = await page.evaluate(() => currentReadingBlock());
    await page.evaluate(() => handleCommand('view_set:mode:reader')); await settle();
    const nowAt = await page.evaluate(() => currentReadingBlock());
    assert(wasAt > 500 && nowAt <= wasAt && nowAt > wasAt - 40, 'scroll: Reader opens on the page of the line on screen (' + wasAt + ' -> ' + nowAt + ')');

    assert(dialogs.length === 0, 'no browser dialog ever opened (' + JSON.stringify(dialogs) + ')');
});

// The page scrubber stays on screen whatever the theme's font size.
//
// The scrubber is fixed-size chrome: a 14px strip, an 11px thumb. It must not care what
// size the text is. It did: the range input was the UA default inline-block, so it sat
// on a line inside #page-scrubber whose height came from the inherited theme font. A
// larger theme pushed the input down out of its own 16px box -- at 26px the thumb was
// painted past the bottom of the page, cut off at the status bar.
//
// Measure the INPUT, not #page-scrubber. The container never moved, so asserting on it
// passed against the broken build; the first round of diagnosis did exactly that.
group('The page bar and the text size', { width: 1400 }, async ({ page, info, ok: assert }) => {
    const FONT = "'Literata', 'Merriweather', serif";

    function scrubberGeometry() {
        const box = document.getElementById('page-scrubber');
        const input = document.getElementById('page-scrubber-range');
        const b = box.getBoundingClientRect();
        const r = input.getBoundingClientRect();
        const pcs = getComputedStyle(box);
        return {
            boxTop: b.top, boxBottom: b.bottom,
            inputTop: r.top, inputBottom: r.bottom,
            viewport: window.innerHeight,
            shown: getComputedStyle(box).display !== 'none',
            parentFont: pcs.fontSize, parentLine: pcs.lineHeight,
            inputDisplay: getComputedStyle(input).display,
            fs: document.documentElement.style.getPropertyValue('--fs')
        };
    }
    const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8');
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await settled(page);
    await page.evaluate((f) => applyTheme({ Name: 'Base', Bg: '#1d2021', Tx: '#ebdbb2', FN: f, FS: 16 }), FONT);
    await settled(page);
    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await sleep(2000);

    for (const fsz of [16, 26]) {
        await page.evaluate((a) => applyTheme({ Name: 'S' + a.fs, Bg: '#1d2021', Tx: '#ebdbb2', FN: a.font, FS: a.fs }),
            { fs: fsz, font: FONT });
        await sleep(1200);
        const g = await page.evaluate(scrubberGeometry);
        info(g.fs + ': box ' + Math.round(g.boxTop) + '-' + Math.round(g.boxBottom)
            + ', input ' + Math.round(g.inputTop) + '-' + Math.round(g.inputBottom)
            + ', viewport ' + g.viewport + ', inherited ' + g.parentFont + ' / ' + g.parentLine
            + ', input display ' + g.inputDisplay);
        assert(g.shown, 'control: the scrubber is shown at ' + fsz + 'px');
        assert(g.inputTop >= g.boxTop - 1 && g.inputBottom <= g.boxBottom + 1,
            'at ' + fsz + 'px the slider sits inside its own strip');
        assert(g.inputBottom <= g.viewport,
            'at ' + fsz + 'px the slider is on screen, not pushed past the bottom of the page');
    }
});

// Column switching keeps the reader oriented (Phase 4), in a real browser.
//
// jsdom cannot judge any of this: it has no layout engine, so column-count never applies
// and every rect is zero. Only Chrome can say what is actually on screen.
//
// Success criteria, per the goals document:
//
//   1-col -> 2-col   some of the text that was on screen is still visible, in either
//                    column of the new page
//   2-col -> 1-col   some of the text from the FIRST column is still visible
//   round trip       switching back with no changes in between returns to the original
//                    layout and position
//
// Deliberately about "can the reader still see what they were reading", not about exact
// block indices: the two layouts break content differently, so demanding an exact anchor
// would be inventing a requirement the user does not have.
group('The place, across layouts', { width: 1600 }, async ({ page, info, ok: assert }) => {
    /** Model indices of every block with any pixels on screen, and the page/scroll state. */
    function visibleState() {
        const ed = document.getElementById('editor');
        const main = document.getElementById('main-container');
        const twoCol = ed.classList.contains('two-col-layout');
        const host = (twoCol ? ed : main).getBoundingClientRect();
        const vis = [];
        let firstColumn = [];
        ed.querySelectorAll('.block').forEach(b => {
            const r = b.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) return;
            if (r.bottom <= host.top + 1 || r.top >= host.bottom - 1) return;
            if (r.right <= host.left + 1 || r.left >= host.right - 1) return;
            const mi = DocumentModel.modelIndexOfEl(b);
            if (mi < 0) return;
            vis.push(mi);
            // In 2 columns, "first column" is the left half of the visible page.
            if (!twoCol || r.left < host.left + host.width / 2) firstColumn.push(mi);
        });
        vis.sort((a, b) => a - b);
        firstColumn.sort((a, b) => a - b);
        return {
            twoCol: twoCol,
            visible: vis,
            firstColumn: firstColumn,
            page: twoCol ? (typeof currentTwoColPage !== 'undefined' ? currentTwoColPage : 0) : 0,
            scrollLeft: Math.round(ed.scrollLeft || 0),
            scrollTop: Math.round(main.scrollTop || 0)
        };
    }

    const overlap = (a, b) => a.filter(x => b.indexOf(x) !== -1);
    const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8');
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await settled(page);

    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settled(page);

    console.log('=== 1-col -> 2-col ===');
    // Read a way into the document, so this is not the trivial "everything at page 0".
    // Turn pages: Reader is paginated in both layouts now, so setting scrollTop does
    // nothing at all and the test never left page 0.
    await page.evaluate(() => { for (let i = 0; i < 6; i++) PageMap.step(1); });
    await settled(page);
    const oneColBefore = await page.evaluate(visibleState);
    info('1-col showing blocks ' + oneColBefore.visible[0] + '..' +
         oneColBefore.visible[oneColBefore.visible.length - 1]);

    await setLayout(page, 'pages');
    await settled(page);
    const twoColAfter = await page.evaluate(visibleState);
    info('2-col page ' + twoColAfter.page + ' showing blocks ' + twoColAfter.visible[0] + '..' +
         twoColAfter.visible[twoColAfter.visible.length - 1]);

    assert(twoColAfter.twoCol, 'the switch actually produced two columns');
    assert(overlap(oneColBefore.visible, twoColAfter.visible).length > 0,
        'text that was on screen in 1-col is still visible in 2-col (' +
        overlap(oneColBefore.visible, twoColAfter.visible).length + ' blocks in common)');

    console.log('\n=== 2-col -> 1-col ===');
    // Turn some pages so the return trip is not from page 0 either.
    await page.evaluate(() => { for (let i = 0; i < 2; i++) PageMap.step(1); });
    await settled(page);
    const twoColBefore = await page.evaluate(visibleState);
    info('2-col page ' + twoColBefore.page + ', first column holds blocks ' +
         twoColBefore.firstColumn[0] + '..' +
         twoColBefore.firstColumn[twoColBefore.firstColumn.length - 1]);

    await setLayout(page, 'page');
    await settled(page);
    const oneColAfter = await page.evaluate(visibleState);
    info('1-col showing blocks ' + oneColAfter.visible[0] + '..' +
         oneColAfter.visible[oneColAfter.visible.length - 1]);

    assert(!oneColAfter.twoCol, 'the switch actually returned to one column');
    assert(overlap(twoColBefore.firstColumn, oneColAfter.visible).length > 0,
        'text from the first column is still visible in 1-col (' +
        overlap(twoColBefore.firstColumn, oneColAfter.visible).length + ' blocks in common)');

    console.log('\n=== round trip returns to the original position ===');
    await setLayout(page, 'pages');
    await settled(page);
    const roundTrip = await page.evaluate(visibleState);
    info('back in 2-col at page ' + roundTrip.page + ' (left at page ' + twoColBefore.page + ')');
    info('showing blocks ' + roundTrip.visible[0] + '..' +
         roundTrip.visible[roundTrip.visible.length - 1]);

    assert(roundTrip.page === twoColBefore.page,
        'returns to the same page (' + roundTrip.page + ' vs ' + twoColBefore.page + ')');
    assert(roundTrip.scrollLeft === twoColBefore.scrollLeft,
        'returns to the same scroll position (' + roundTrip.scrollLeft + ' vs ' +
        twoColBefore.scrollLeft + ')');
    const same = overlap(twoColBefore.visible, roundTrip.visible).length;
    assert(same >= Math.floor(twoColBefore.visible.length * 0.8),
        'shows substantially the same content as before the round trip (' + same + ' of ' +
        twoColBefore.visible.length + ' blocks)');
});

// A 2-column page turn is a whole spread, not one column.
//
// Symptom: the right-hand leaf (page 104) slides onto the left (labeled 105) because
// the view advanced by one column while the foot numbers advanced by two.
group('Two pages side by side', { width: 1600 }, async ({ page, info, ok: assert }) => {
    function spreadState() {
        const ed = document.getElementById('editor');
        const host = ed.getBoundingClientRect();
        const mid = host.left + host.width / 2;
        const left = [];
        const right = [];
        const colLefts = new Set();
        for (const b of ed.querySelectorAll('.block')) {
            const mi = DocumentModel.modelIndexOfEl(b);
            for (const r of b.getClientRects()) {
                if (r.width < 1 || r.height < 1) continue;
                const x = r.left - host.left;
                if (x >= -2 && x < host.width - 2) colLefts.add(Math.round(x));
                if (r.right <= host.left + 1 || r.left >= host.right - 1) continue;
                if (r.bottom <= host.top + 1 || r.top >= host.bottom - 1) continue;
                if (mi < 0) continue;
                if (r.left + r.width / 2 < mid) left.push(mi);
                else right.push(mi);
            }
        }
        const uniq = (a) => [...new Set(a)].sort((x, y) => x - y);
        const cs = getComputedStyle(ed);
        return {
            left: uniq(left),
            right: uniq(right),
            colLefts: [...colLefts].sort((a, b) => a - b),
            indicator: (document.getElementById('page-indicator') || {}).textContent || '',
            page: PageMap.current(),
            count: PageMap.count(),
            scrollLeft: ed.scrollLeft || 0,
            stride: PageGeometry.stride(),
            paneW: PageGeometry._paneW,
            twoCol: PageGeometry._twoCol,
            colW: cs.columnWidth,
            gap: cs.columnGap,
            clientW: ed.clientWidth,
            rectW: host.width,
            scrollW: ed.scrollWidth
        };
    }

    function shared(a, b) {
        const s = new Set(b);
        return a.filter((x) => s.has(x));
    }
    const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8');
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await settled(page);
    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settled(page);
    await setLayout(page, 'pages');
    await settled(page);
    await page.evaluate(() => PageMap.goto(0));
    await settled(page);

    const geo = await page.evaluate(spreadState);
    info('geo paneW=' + geo.paneW + ' stride=' + geo.stride + ' colW=' + geo.colW
        + ' gap=' + geo.gap + ' clientW=' + geo.clientW + ' scrollW=' + geo.scrollW
        + ' twoCol=' + geo.twoCol);
    info('visible column lefts: ' + JSON.stringify(geo.colLefts));
    info('spread 0 ' + geo.indicator + ' left blocks ' + geo.left[0] + '..'
        + geo.left[geo.left.length - 1] + ' right ' + geo.right[0] + '..'
        + geo.right[geo.right.length - 1]);

    assert(geo.colLefts.length === 2, 'two columns are on screen (' + geo.colLefts.length + ')');
    const expectStride = geo.paneW + 60;
    info('expected stride paneW+gap=' + expectStride + ' actual=' + geo.stride
        + ' delta=' + (geo.stride - expectStride));
    info('half stride (one column) would be ' + (geo.stride / 2));

    // Walk every spread in the first range and across the first remount.
    // Sampling turns 1, 2, 10, 25 skipped the fault: an odd column count in a
    // range makes the last seek clamp to maxScroll, which is half a stride, so
    // the previous right-hand leaf slides onto the left. That is one turn.
    const firstRangePages = await page.evaluate(() => PageGeometry.localCount());
    info('first range has ' + firstRangePages + ' spreads');
    const walkUntil = firstRangePages + 3;
    let prev = geo;
    let worst = { frac: 0, turn: 0 };
    for (let t = 1; t <= walkUntil; t++) {
        const moved = await page.evaluate(() => PageMap.step(1));
        await settled(page);
        const cur = await page.evaluate(spreadState);
        const hit = shared(cur.left, prev.right);
        const frac = prev.right.length ? hit.length / prev.right.length : 0;
        if (frac > worst.frac) worst = { frac: frac, turn: t, indicator: cur.indicator,
            shared: hit.length, of: prev.right.length,
            sl: cur.scrollLeft, stride: cur.stride, units: cur.scrollLeft / cur.stride };
        if (frac >= 0.5 || t === 1 || t === firstRangePages || t === firstRangePages - 1) {
            info('turn ' + t + (moved ? '' : ' (step false)') + ': ' + cur.indicator
                + ' sl=' + Math.round(cur.scrollLeft)
                + ' strideUnits=' + (cur.scrollLeft / cur.stride).toFixed(3)
                + ' sharedWithPrevRight=' + hit.length + '/' + prev.right.length
                + ' (' + Math.round(frac * 100) + '%)');
        }
        assert(frac < 0.5,
            'turn ' + t + ': right leaf does not become the next left leaf ('
            + hit.length + ' of ' + prev.right.length + ' blocks reused, '
            + cur.indicator + ')');
        prev = cur;
    }
    info('worst overlap: turn ' + worst.turn + ' ' + Math.round(worst.frac * 100)
        + '% (' + (worst.shared || 0) + '/' + (worst.of || 0) + ') units='
        + (worst.units != null ? worst.units.toFixed(3) : '?'));
});

await finish();
