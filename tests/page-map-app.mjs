/**
 * The page count, the page bar, the keys and the mouse agree on pages in the real app (app-suite.mjs).
 */
import fs from 'fs';
import path from 'path';
import { appDir, sleep } from './app-harness.mjs';
import { group, finish } from './app-suite.mjs';
import { setLayout } from './layouts.mjs';
import { settledApp } from './settle.mjs';

const FILE = 'tests/large-scroll-mixed.md';

// Page windowing, against the shipped binary.
//
// Pagination mounts the whole document because the browser can only fragment content it
// has laid out. Windowing lays out one range of blocks at a time instead, which is what
// makes a book-sized document viable -- and what makes the DOM stop being the document.
//
// The first assertion here is the one that matters more than the performance:
// getMarkdownContent's full-mount branch rebuilds the model from the DOM when the counts
// differ. With a window mounted that would rebuild a 3767-block document from the 400 on
// screen and save the result. Every other property in this file is a nicety; that one is
// whether the feature is allowed to exist.
await group('Only a range is mounted', { file: FILE }, async ({ app, ok: assert, info }) => {
    await sleep(3000);

    // Baseline in a scrolling view, where the whole document is definitely intact.
    await setLayout(app, 'scroll');
    await sleep(2500);
    const base = await app.eval(() => ({
        text: getMarkdownContent(false),
        blocks: DocumentModel.blocks.length
    }));
    info('document: ' + base.blocks + ' blocks, ' + base.text.length + ' chars');

    console.log('\n=== entering pagination mounts a range, not the document ===');
    await setLayout(app, 'pages');
    await sleep(3000);

    const win = await app.eval(() => ({
        active: pageWindowingActive(),
        mountedBlocks: editor.querySelectorAll('.block').length,
        modelBlocks: DocumentModel.blocks.length,
        chunkSize: PageChunks.size,
        mountedChunk: PageChunks.mounted,
        totalPages: PageMap.count(),
        localPages: PageMap.localCount()
    }));
    info('mounted ' + win.mountedBlocks + ' of ' + win.modelBlocks + ' blocks, range ' +
        win.mountedChunk + ', pages ' + win.localPages + ' local / ' + win.totalPages + ' total');
    assert(win.active, 'windowing engaged for a document this size');
    assert(win.mountedBlocks <= win.chunkSize,
        'only one range is laid out (' + win.mountedBlocks + ' <= ' + win.chunkSize + ')');
    assert(win.mountedBlocks < win.modelBlocks / 2,
        'that is substantially less than the whole document');
    assert(win.totalPages > win.localPages,
        'the page count covers the document, not just the mounted range (' +
        win.totalPages + ' vs ' + win.localPages + ')');

    console.log('\n=== the document survives being windowed ===');
    const saved = await app.eval(() => getMarkdownContent(false));
    assert(saved.length === base.text.length,
        'serialising while windowed returns the whole document (' + saved.length +
        ' vs ' + base.text.length + ' chars)');
    assert(saved === base.text, 'and returns it byte for byte');
    const modelNow = await app.eval(() => DocumentModel.blocks.length);
    assert(modelNow === base.blocks,
        'the model still holds every block (' + modelNow + ' vs ' + base.blocks + ')');

    console.log('\n=== paging forward never stands still ===');
    // Reported as "I cannot go beyond this page unless I force the scrubber", and it took
    // several attempts to find because it needs the reader to arrive by turning pages.
    //
    // The page count comes from the content extent and the seek comes from the scrollable
    // range, and those differ by up to a page whenever the last page of a range is partial.
    // The map then offers a page the seek cannot reach: the target looked in range, so the
    // branch that crosses into the next range was never tried; the seek clamped back to
    // where it started and reported success. Every further press did nothing, forever.
    // Measured on Xeelee: page 39 of 40 began at 70200 with the furthest scroll at 70181.
    const walk = await app.eval(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        goToModelBlock(Math.floor(DocumentModel.blocks.length * 0.42));
        await sleep(2500);
        let stalls = 0, first = null, crossed = 0, atEnd = false, hiccups = 0;
        let chunk = PageChunks.mounted;
        for (let i = 0; i < 120; i++) {
            // A reader's cadence, not a machine's. The key handler throttles repeats to
            // 150ms, so stepping faster than that measures a race the app never sees --
            // a turn issued before a freshly mounted range has settled computes against
            // stale geometry and does nothing. That is worth knowing and is not this
            // check's subject, which is whether a settled reader can be stranded.
            await sleep(220);
            const before = PageMap.current();
            PageMap.step(1);
            // Settle before judging. A turn that crosses a range has to mount 800 blocks,
            // so a fixed short wait reports a stall for what is only slowness -- and a
            // flaky assertion about being stranded is worse than none.
            let moved = false;
            for (let t = 0; t < 12 && !moved; t++) {
                await sleep(60);
                moved = PageMap.current() !== before;
            }
            if (!moved) {
                atEnd = PageMap.current() >= PageMap.count() - 1;
                if (atEnd) break;   // end of the document; refusing is correct
                // One lost turn is a hiccup, not being stranded. Mounting a range lays out
                // 800 blocks, and a turn issued before that settles is computed against
                // stale geometry and does nothing -- reproducibly, on the turn after a
                // crossing. Pressing again works. What the reader reported, and what this
                // asserts, is the other thing: a page you cannot get past at all.
                hiccups++;
                await sleep(900);
                const retryFrom = PageMap.current();
                PageMap.step(1);
                for (let t = 0; t < 12 && !moved; t++) {
                    await sleep(80);
                    moved = PageMap.current() !== retryFrom;
                }
                if (!moved) {
                    stalls++;
                    first = { turn: i, page: retryFrom, of: PageMap.count(),
                        local: PageMap.localCurrent(), localCount: PageMap.localCount() };
                    break;
                }
            }
            if (PageChunks.mounted !== chunk) { crossed++; chunk = PageChunks.mounted; }
        }
        return { stalls, first, crossed, atEnd, hiccups };
    });
    info('120 turns, ' + walk.crossed + ' range crossings, ' + walk.hiccups +
         ' turns lost to a mount, ' + walk.stalls + ' stalls' +
         (walk.atEnd ? ', stopped at the end of the document' : '') +
         (walk.first ? ' — first at ' + JSON.stringify(walk.first) : ''));
    assert(walk.stalls === 0,
        'a page turn always turns a page (' + walk.stalls + ' stalled)');
    assert(walk.crossed > 0,
        'and the walk crossed at least one range boundary (' + walk.crossed + ')');

    console.log('\n=== turning pages crosses ranges ===');
    const turned = await app.eval(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        // Start from the front, not from wherever the app happened to open.
        //
        // This used to read PageChunks.mounted as it found it, which is set by the restored
        // reading position -- so the range it called "start" was whatever the previous
        // suite in the run had left behind. Run alone it opened in range 3 and passed; run
        // after the others it opened in range 4 of 4, "the next range" did not exist,
        // goto() clamped to the end and the assertion failed on a product that was working.
        PageMap.goto(1);
        await sleep(600);
        const startChunk = PageChunks.mounted;
        const target = PageChunks.prefixPages(startChunk + 1) + 1;
        PageMap.goto(target);
        await sleep(600);
        return {
            startChunk: startChunk,
            chunks: PageChunks.chunkCount(DocumentModel.blocks.length),
            asked: target,
            nowChunk: PageChunks.mounted,
            nowPage: PageMap.current(),
            topBlock: topLeftModelIndexTwoCol(),
            firstBlockOfChunk: PageChunks.firstBlockOfChunk(PageChunks.mounted)
        };
    });
    info('range ' + turned.startChunk + ' -> ' + turned.nowChunk +
        ' (of ' + turned.chunks + '), page ' + turned.nowPage +
        ', top block ' + turned.topBlock);
    // And say so out loud if there is nothing to cross into, rather than reporting the
    // clamp as a windowing failure.
    assert(turned.startChunk === 0,
        'the crossing starts from the first range, whatever was open before (' +
        turned.startChunk + ')');
    assert(turned.nowChunk === turned.startChunk + 1,
        'going to a page in the next range mounts that range');
    assert(turned.topBlock >= turned.firstBlockOfChunk,
        'the content on screen is from the range that was mounted');

    console.log('\n=== leaving pagination restores the whole document ===');
    await setLayout(app, 'scroll');
    await sleep(3500);
    const back = await app.eval(() => ({
        text: getMarkdownContent(false),
        blocks: DocumentModel.blocks.length,
        paginated: isPaginatedLayout()
    }));
    assert(!back.paginated, 'the view really left pagination');
    assert(back.blocks === base.blocks,
        'the model is intact after the round trip (' + back.blocks + ')');
    assert(back.text === base.text, 'and the document is byte for byte what it was');
});

// The page count is a promise: every page it names can be reached.
//
// Three bugs in a row came from the map and the geometry disagreeing about how many pages
// there are, with the map winning and the reader losing:
//
//   - PageGeometry.go seeked to 0 when it had no stride, and returned true
//   - localCount counted content extent, so it named pages past maxScroll
//   - mountPageChunk carried its own copy of that formula, so fixing localCount fixed the
//     number a turn consults and left the number recorded for the range wrong
//
// Each was found by a different suite failing for a different-looking reason. This asserts
// the property underneath all three, so the next one is caught as itself: **count() names
// only pages you can actually get to, and paging forward from the first reaches the last.**
//
// Both column counts, because in one column content extent and reachable extent agree and
// the whole family of bugs is invisible.
await group('Every page named can be reached', { file: FILE }, async ({ app, ok: assert, info }) => {
    for (const cols of [1, 2]) {
        console.log('\n=== ' + cols + ' column' + (cols > 1 ? 's' : '') + ' ===');
        await setLayout(app, cols === 2 ? 'pages' : 'page');
        await sleep(3000);

        // 1. Every page the map names can be reached, sampled across the document.
        //
        // What "named" promises depends on what the map is claiming. While page windowing
        // still has ranges nobody has laid out, part of the total is inferred from
        // pages-per-block, the application says so on screen (the indicator reads "43 / ~264"
        // and the Go To prompt says the total is an estimate), and a seek into the estimated
        // tail can land short. That is the error bar, not a broken seek -- PageMap.goto
        // resolves and re-resolves against the map as each mount measures it.
        //
        // So: exact once the document has been laid out, and within the estimate's error
        // while it has not. Asserting exactness against an admitted estimate is how this
        // suite spent its time reporting a defect the product was already declaring.
        const reach = await app.eval(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            const sample = async (total) => {
                const bad = [];
                for (let i = 0; i < 12; i++) {
                    const p = Math.floor((total - 1) * i / 11);
                    PageMap.goto(p);
                    await sleep(260);
                    const got = PageMap.current();
                    // Within a page: goto lands on the page, and a partial final page of a
                    // range shares pixels with its neighbour, which is not being lost.
                    if (Math.abs(got - p) > 1) bad.push({ asked: p, got });
                }
                return bad;
            };

            // Pass one both tests the estimated map AND lays its ranges out; measuring a
            // range replaces its estimate with the truth, which is usually smaller, so the
            // total falls while the walk is in progress. Sampling page numbers taken before
            // that walk and judging them after it asks whether pages that no longer exist
            // can be reached -- which is how this suite reported "asked 263, got 256" on a
            // map whose real total had become 257 in the meantime.
            const firstTotal = PageMap.count();
            const firstBad = await sample(firstTotal);
            const settledTotal = PageMap.count();
            const measured = PageChunks.allMeasured();
            // Pass two, against the map as it now stands.
            const bad = measured ? await sample(settledTotal) : firstBad;
            return {
                total: measured ? settledTotal : firstTotal,
                firstTotal, settledTotal, bad, approximate: !measured
            };
        });
        info('total ' + reach.firstTotal + ' -> ' + reach.settledTotal +
             (reach.approximate ? ' (still an estimate)' : ' (fully measured)') +
             '; asked for 12 pages, missed ' + reach.bad.length +
             (reach.bad.length ? ' — ' + JSON.stringify(reach.bad.slice(0, 3)) : ''));
        if (reach.approximate) {
            // The estimate must be close, not merely present: a seek landing hundreds of
            // pages out is the fault this suite was written for and is still a failure.
            const worst = reach.bad.reduce((m, b) => Math.max(m, Math.abs(b.got - b.asked)), 0);
            assert(worst <= Math.max(8, Math.ceil(reach.total * 0.05)),
                cols + '-col: while the total is an estimate, a seek lands within its error (' +
                'worst ' + worst + ' of ' + reach.total + ')');
        } else {
            assert(reach.bad.length === 0,
                cols + '-col: once laid out, every page count() names can be seeked to');
        }

        // 2. The last page is real, and there is nothing past it.
        const ends = await app.eval(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            const total = PageMap.count();
            PageMap.goto(total - 1); await sleep(400);
            const atLast = PageMap.current();
            const movedOn = PageMap.step(1);
            await sleep(400);
            const afterStep = PageMap.current();
            return { total, atLast, movedOn, afterStep };
        });
        info('last page ' + ends.atLast + ' of ' + ends.total +
             '; step past it returned ' + ends.movedOn);
        assert(ends.atLast === ends.total - 1,
            cols + '-col: the last page count() names is where the document ends');
        assert(ends.afterStep === ends.atLast,
            cols + '-col: and paging past it does not move');

        // 3. Turning forward from the first page reaches the last, in exactly the number
        //    of turns the count promises. This is the property the stall broke.
        const walk = await app.eval(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            PageMap.goto(0); await sleep(500);
            const total = PageMap.count();
            let turns = 0, stalls = 0, at = PageMap.current();
            // Bounded well above the count so a stall shows as a stall, not a timeout.
            while (turns < total + 8) {
                const before = at;
                PageMap.step(1);
                await sleep(90);
                at = PageMap.current();
                if (at === before) {
                    // One lost turn after a range mount is a known hiccup; press again.
                    await sleep(500);
                    PageMap.step(1);
                    await sleep(150);
                    at = PageMap.current();
                    if (at === before) { stalls++; break; }
                }
                turns++;
                if (at >= total - 1) break;
            }
            return { total, turns, stalls, at };
        });
        info(walk.turns + ' turns from page 0 reached page ' + walk.at + ' of ' + walk.total);
        assert(walk.stalls === 0, cols + '-col: no turn stalls between the ends');
        assert(walk.at === walk.total - 1,
            cols + '-col: paging forward reaches the last page (' + walk.at +
            ' of ' + (walk.total - 1) + ')');

        // 4. The recorded per-range counts and the live geometry agree. This is the one
        //    that was wrong by construction: two copies of one formula.
        // Read what the mount recorded BEFORE anything reconciles it.
        //
        // PageMap.localCount self-heals: it asks PageGeometry and quietly rewrites the
        // range's entry when they differ. That is a good belt, but it means a second,
        // wrong implementation in mountPageChunk is invisible to any assertion that calls
        // localCount first -- verified by putting the duplicate formula back, at which
        // point this suite still passed. The window where the wrong value is live is
        // between the mount and the next localCount, and updatePageIndicator reads
        // count() inside it.
        const agree = await app.eval(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            const windowed = pageWindowingActive();
            if (!windowed) return { windowed };
            // Force a fresh mount of a range we are not on, then look at once.
            const other = PageChunks.mounted > 0 ? PageChunks.mounted - 1
                                                 : Math.min(1, PageChunks.counts.length - 1);
            mountPageChunk(other);
            await sleep(400);
            const recorded = PageChunks.counts[PageChunks.mounted];
            const live = PageGeometry.localCount();
            const mapLocal = PageMap.localCount();
            return { windowed, recorded, live, mapLocal };
        });
        info('range ' + JSON.stringify(agree));
        if (agree.windowed) {
            assert(agree.recorded === agree.live,
                cols + '-col: the count recorded for the mounted range is the measured one');
        } else {
            info('not windowed at this size — nothing recorded to disagree');
        }
        assert(agree.mapLocal === agree.live,
            cols + '-col: PageMap and PageGeometry report the same local count');
    }
});

// Keyboard paging without a live search (the common path).
//
// Product matrix (docs/for-agents.md): Preview arrows = caret; Reader arrows = page;
// PageUp/PageDown always page when paginated. Search mode (matches.length > 0) adds
// Up/Down = hits and Left/Right = page — not covered here.
//
// Paginated Preview used to claim every arrow (caret never moved). The split is on
// contenteditable: Reader sets #editor contenteditable=false. PageUp/PageDown must not
// be skipped just because Preview is editable.
await group('Keys', { file: FILE }, async ({ app, ok: assert, info }) => {
    /** Where the caret is, as an offset inside whichever block holds it. */
    const caret = () => {
        const s = window.getSelection();
        if (!s || !s.rangeCount) return null;
        const n = s.anchorNode;
        const b = (n && n.nodeType === 1 ? n : n && n.parentElement);
        const block = b && b.closest ? b.closest('.block') : null;
        return {
            offset: s.anchorOffset,
            block: block ? block.getAttribute('data-model-index') : null
        };
    };

    const pageNow = () => (typeof PageMap !== 'undefined' && PageMap.current)
        ? PageMap.current() : -1;

    // --- Preview, paginated: the arrows belong to the caret -------------------------
    console.log('\n=== paginated Preview: arrows move the caret ===');
    await setLayout(app, 'page');
    await sleep(3000);
    await app.eval(() => PageMap.goto(0));      // where the caret is put below
    await settledApp(app);

    const editable = await app.eval(() => ({
        mode: state.mode,
        paged: !!state.pageAdvance,
        editable: document.getElementById('editor').isContentEditable
    }));
    info('mode ' + editable.mode + ', paginated ' + editable.paged +
         ', editable ' + editable.editable);
    assert(editable.paged && editable.editable,
        'Preview is paginated and still editable');

    // Put the caret somewhere real, then press Right twice.
    const before = await app.eval(() => {
        const blocks = document.querySelectorAll('#editor .block');
        for (const b of blocks) {
            if ((b.textContent || '').trim().length > 20) {
                const r = document.createRange();
                const t = b.firstChild && b.firstChild.nodeType === 3 ? b.firstChild : b;
                r.setStart(t, 0); r.collapse(true);
                const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
                b.focus && b.focus();
                break;
            }
        }
        const s = window.getSelection();
        const n = s.anchorNode;
        const el = (n && n.nodeType === 1 ? n : n && n.parentElement);
        const blk = el && el.closest ? el.closest('.block') : null;
        return { offset: s.anchorOffset, block: blk ? blk.getAttribute('data-model-index') : null };
    });
    const pageBefore = await app.eval(pageNow);
    info('caret at offset ' + before.offset + ' in block ' + before.block +
         ', page ' + pageBefore);

    await app.press('ArrowRight');
    await sleep(250);
    await app.press('ArrowRight');
    await sleep(400);

    const after = await app.eval(caret);
    const pageAfter = await app.eval(pageNow);
    info('after two ArrowRight: offset ' + after.offset + ' in block ' + after.block +
         ', page ' + pageAfter);
    assert(after.offset > before.offset,
        'the caret advanced (' + before.offset + ' -> ' + after.offset + ')');
    assert(pageAfter === pageBefore,
        'and the page did not turn under it (' + pageBefore + ' -> ' + pageAfter + ')');

    // PageDown is still the page turn while writing.
    console.log('\n=== and PageDown still turns the page while writing ===');
    await app.press('PageDown');
    await sleep(900);
    const pagedDown = await app.eval(pageNow);
    info('after PageDown: page ' + pagedDown);
    assert(pagedDown > pageAfter,
        'PageDown advanced the page (' + pageAfter + ' -> ' + pagedDown + ')');
    // And the caret went with it, onto the page now on screen, as in Notepad (Ed, 2026-11-24).
    const caretShown = await app.eval(() => {
        const s = getSelection(); if (!s || !s.rangeCount || !s.anchorNode) return 'no caret';
        const b = getAncestorBlock(s.anchorNode); if (!b) return 'caret not in a line';
        const r = b.getBoundingClientRect(), m = document.getElementById('main-container').getBoundingClientRect();
        return (r.right > m.left && r.left < m.right && r.bottom > m.top && r.top < m.bottom) ? '' : 'caret left behind off screen';
    });
    assert(!caretShown, 'and the caret moved with it, onto the page on screen' + (caretShown ? ' (' + caretShown + ')' : ''));

    // --- Reader: the arrows are still the page turn ---------------------------------
    console.log('\n=== Reader: arrows still turn the page ===');
    await app.eval(() => handleCommand('view_set:mode:reader'));
    await sleep(3500);

    const ro = await app.eval(() => ({
        mode: state.mode,
        editable: document.getElementById('editor').isContentEditable
    }));
    info('mode ' + ro.mode + ', editable ' + ro.editable);
    assert(ro.mode === 'reader' && !ro.editable, 'Reader is read-only');

    const readerBefore = await app.eval(pageNow);
    await app.press('ArrowRight');
    await sleep(900);
    const readerAfter = await app.eval(pageNow);
    info('ArrowRight in Reader: page ' + readerBefore + ' -> ' + readerAfter);
    assert(readerAfter > readerBefore,
        'ArrowRight turns the page in Reader (' + readerBefore + ' -> ' + readerAfter + ')');

    await app.press('ArrowLeft');
    await sleep(900);
    const readerBack = await app.eval(pageNow);
    info('ArrowLeft in Reader: page ' + readerAfter + ' -> ' + readerBack);
    assert(readerBack < readerAfter,
        'and ArrowLeft turns it back (' + readerAfter + ' -> ' + readerBack + ')');
});

// Selecting text in Pages must not turn the page.
//
// Reaching for the first word on a page threw the reader to the page before it and took
// the half-made selection with it, so copying a phrase near the left edge took several
// attempts.
//
// Two parties, and only one of them is ours:
//
//   - Chromium auto-scrolls a scroll container when a selection drag reaches its edge.
//     That is ordinary browser behaviour and #editor.page-mode is a horizontal scroll
//     container. On its own it is a nudge.
//   - The scroll listener in 03-shell then calls PageGeometry.snap(), which rounds
//     scrollLeft to the nearest page and COMMITS. That turned a nudge into a page turn.
//
// So the fix is not to fight the browser: it is to stop finishing what it started while
// a button is still down, and to put the page back where the drag began afterwards --
// the selection anchor is on that page, so that is the page the reader is working on.
//
// The nudge here is deliberately larger than half a page stride. A small one rounds back
// to the page it came from and the suite passes with the fix removed, which was checked:
// at 90px of a ~1039px stride this proved nothing at all.
await group('Selecting does not turn the page', { file: FILE }, async ({ app, ok: assert, info }) => {
    await app.eval(() => handleCommand('view_set:mode:preview'));
    await sleep(1200);

    for (const cols of [1, 2]) {
        console.log('\n=== ' + cols + '-column ===');
        await setLayout(app, cols === 2 ? 'pages' : 'page');
        await sleep(2500);

        // The fix that actually stops it: the editor is not user-scrollable in Pages, so
        // Chromium has nothing to auto-scroll during a drag. Asserted as a property of
        // the layout rather than through a simulated drag, because a test can only move
        // scrollLeft programmatically -- and programmatic scrolling still works here,
        // which is the whole point. Simulating the nudge (below) exercises the second
        // line of defence, not this one.
        const overflow = await app.eval(() => ({
            x: getComputedStyle(document.getElementById('editor')).overflowX,
            paginated: isPaginatedLayout(),
        }));
        info('editor overflow-x: ' + overflow.x);
        assert(overflow.paginated, cols + '-col: control: the layout is paginated');
        assert(overflow.x === 'hidden',
            cols + '-col: the editor is not user-scrollable, so a drag cannot auto-scroll it');

        const r = await app.eval(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            const ed = document.getElementById('editor');
            PageMap.goto(6); await sleep(1600);
            const startPage = PageMap.current();
            const startLeft = Math.round(ed.scrollLeft);
            const stride = Math.round(PageGeometry.stride());

            // What the browser does mid-drag: button held, container auto-scrolled left.
            // More than half a stride, or the snap would round back on its own and this
            // would pass whether the fix is present or not.
            ed.dispatchEvent(new MouseEvent('mousedown', {
                bubbles: true, button: 0, clientX: 60, clientY: 300 }));
            await sleep(100);
            ed.scrollLeft = Math.max(0, ed.scrollLeft - Math.round(stride * 0.6));
            await sleep(400);          // well past the 80ms snap debounce
            const midPage = PageMap.current();
            document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
            await sleep(800);
            return {
                startPage, startLeft, stride, midPage,
                endPage: PageMap.current(), endLeft: Math.round(ed.scrollLeft),
            };
        });
        info('stride ' + r.stride + '; page ' + r.startPage + ' (left ' + r.startLeft +
             ') -> mid ' + r.midPage + ' -> end ' + r.endPage + ' (left ' + r.endLeft + ')');

        assert(r.stride > 1, cols + '-col: control: the layout has a real page stride');
        assert(r.startPage === 6, cols + '-col: control: the drag started on a known page');
        // The nudge has to be big enough to have rounded to another page. Without this
        // the assertion below is satisfied by a nudge that could never have moved it.
        assert(r.midPage !== r.startPage,
            cols + '-col: control: mid-drag the scroll really did cross a page boundary (' +
            r.midPage + ')');
        assert(r.endPage === r.startPage,
            cols + '-col: the page does not turn (' + r.startPage + ' -> ' + r.endPage + ')');
        assert(Math.abs(r.endLeft - r.startLeft) < 4,
            cols + '-col: and the view is put back exactly where the drag began (' +
            r.startLeft + ' vs ' + r.endLeft + ')');
    }
});

// The position control reaches both ends of a book.
//
// The editor's own scrollbar spans the range currently laid out and nothing more -- about
// 28 pages of a 1400-page novel -- so dragging it could not take a reader to either end.
// The scrubber addresses pages instead, which is the coordinate that describes the whole
// document however little of it is mounted.
//
// Driven through the control's own events, not by calling PageMap.goto(): what is being
// checked is that dragging the thing on screen arrives somewhere, and a test that calls
// the seek underneath it would pass with the control unwired.
await group('The page bar', { file: FILE }, async ({ app, ok: assert, info }) => {

    const books = fs.readdirSync(path.join(appDir, 'tests'))
        .filter(f => f.toLowerCase().endsWith('.epub')).sort();
    const biggest = books.length
        ? books.map(b => ({ b, size: fs.statSync(path.join(appDir, 'tests', b)).size }))
            .sort((x, y) => y.size - x.size)[0].b
        : null;
    if (!biggest) { info('no .epub in tests/, nothing to check'); return; }

    await sleep(3000);

    // The scrolling case has to be asked of a Markdown document. A book is Reader, Reader
    // is pages, and the loader now enforces that -- so a book can no longer be put into a
    // scrolling layout at all, which is the point of the mode rules.
    const md = await app.eval(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const host = document.getElementById('page-scrubber');
        handleCommand('view_set:mode:preview'); await sleep(1000);
        handleCommand('view_set:layout:scroll'); await sleep(1500);
        const scrolling = host.style.display !== 'none';
        handleCommand('view_set:layout:page'); await sleep(2500);
        return { scrolling: scrolling, paginated: host.style.display !== 'none' };
    });
    assert(!md.scrolling,
        'a scrolling layout has no pages to scrub, so the control is not offered');
    assert(md.paginated,
        'and it appears when the same document is paginated');

    await app.eval((p) => postMsg('open_file_path:' + p), path.join(appDir, 'tests', biggest));
    await sleep(11000);
    await settledApp(app, 40000);

    const r = await app.eval(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const host = document.getElementById('page-scrubber');
        const range = document.getElementById('page-scrubber-range');
        const drag = async (v) => {
            range.value = String(v);
            range.dispatchEvent(new Event('input', { bubbles: true }));
            range.dispatchEvent(new Event('change', { bubbles: true }));
            await sleep(2500);
        };
        const out = {
            shown: host.style.display !== 'none',
            max: parseInt(range.max, 10),
            pages: PageMap.count(),
            blocks: DocumentModel.blocks.length,
            chunks: PageChunks.counts ? PageChunks.counts.length : 0
        };

        await drag(parseInt(range.max, 10));
        out.endBlock = topLeftModelIndexTwoCol();
        out.endChunk = PageChunks.mounted;
        out.endPage = PageMap.current();
        out.endTotal = PageMap.count();

        await drag(0);
        out.startBlock = topLeftModelIndexTwoCol();
        out.startPage = PageMap.current();

        // Halfway, then the scrubber must report where the reader now is.
        // A book's thumb is a position in its text, in thousandths (there are no whole-book
        // page numbers since 2026-10-01): where the reader lands must be where they asked.
        out.midWant = Math.floor(parseInt(range.max, 10) / 2);
        await drag(out.midWant);
        out.midBlock = topLeftModelIndexTwoCol();
        out.midValue = parseInt(range.value, 10);
        out.midCurrent = Math.round(bookProgress() * 1000);

        // A book cannot leave a paginated layout: Reader is pages, whatever layout is
        // asked for.
        handleCommand('view_set:layout:scroll');
        await sleep(1500);
        out.stillPaginated = isPaginatedLayout() && host.style.display !== 'none';
        return out;
    });

    info('scrubber spans 0..' + r.max + ' for ' + r.pages + ' pages, ' +
         r.chunks + ' ranges, ' + r.blocks + ' blocks');
    assert(r.shown, 'the scrubber is there as soon as the book opens');
    assert(r.max > 100,
        'and spans the whole book, not the range that happens to be laid out (' + r.max + ')');

    info('dragged to the end: block ' + r.endBlock + ' of ' + r.blocks +
        ', range ' + r.endChunk + ', page ' + r.endPage + ' of ' + r.endTotal);
    assert(r.endBlock >= r.blocks - 60,
        'dragging to the end arrives at the end of the book (' +
        r.endBlock + ' of ' + r.blocks + ')');
    assert(r.endPage >= r.endTotal - 2,
        'and on its last page, not short of it once the total is re-measured (' +
        r.endPage + ' of ' + r.endTotal + ')');

    info('dragged back to the start: block ' + r.startBlock + ', page ' + r.startPage);
    assert(r.startBlock === 0 && r.startPage === 0,
        'dragging back to the start returns to the first page');

    info('dragged to the middle: block ' + r.midBlock + ', page ' + r.midCurrent +
        ', thumb ' + r.midValue);
    assert(r.midBlock > 0 && r.midBlock < r.blocks,
        'dragging to the middle lands inside the book (' + r.midBlock + ')');
    assert(Math.abs(r.midValue - r.midCurrent) <= 2 && Math.abs(r.midCurrent - r.midWant) <= 10,
        'and the thumb reports where the reader actually is, which is where they asked to go (' +
        r.midValue + ' vs ' + r.midCurrent + ', asked ' + r.midWant + ' of 1000)');

    assert(r.stillPaginated,
        'a book stays paginated when asked to scroll, rather than landing somewhere ' +
        'the scroll selector is locked out of leaving');

    console.log('\n=== the scrubber lands on the page it was asked for ===');
    // Asked for 2101, landed on 1960. Asked for the title page, landed 431 pages in.
    //
    // goto() resolved the target against the estimated map, mounted the range that implied,
    // and re-resolved exactly once -- then, if measuring that range had moved page n into a
    // different range, applied the local index from the stale estimate to the range it had
    // just mounted. The next page turn reported the true number, so one press of Page Up
    // appeared to jump four hundred pages and the seek looked innocent. Every mount measures
    // one more range, so resolving until the answer stops moving converges.
    // Each target is sought TWICE, and the second is what is asserted.
    //
    // Not slack: it separates "the seek is wrong" from "the target expired". Arriving
    // somewhere measures the ranges it crossed, and a measured range replaces an estimate
    // that is usually larger, so the total moves while the request is in flight -- ask for
    // page 6330 of an estimated 7195 and by the time you land the book is 7150 pages long
    // and 6330 is a different place. That is the estimate converging, which the application
    // marks "~" on screen, not a broken seek.
    //
    // The second seek has no such excuse: the ranges are measured, the map is standing
    // still, and asking for a page must put you on it. That still catches the fault this
    // section exists for -- asked 2101, landed 1960; asked for the title page, landed 431
    // pages in -- because those came from resolving a target against a stale local index,
    // which repeats however settled the map is.
    const seeks = await app.eval(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const range = document.getElementById('page-scrubber-range');
        const seek = async (v) => {
            range.value = String(v);
            range.dispatchEvent(new Event('change', { bubbles: true }));
            await sleep(3000);
            return Math.round(bookProgress() * 1000);
        };
        const out = [];
        for (const f of [0, 0.25, 0.55, 0.88]) {
            const want = Math.floor(parseInt(range.max, 10) * f);
            const first = await seek(want);
            const got = await seek(want);
            out.push({ want: want, first: first, got: got, target: want, of: 1000 });
        }
        return out;
    });
    for (const s of seeks) {
        info('asked ' + s.want + ' -> first ' + s.first + ', settled ' + s.got +
             ' (target ' + s.target + ' of ' + s.of + ', off by ' + (s.got - s.target) + ')');
    }
    // Within 1% of the book: a seek lands on the page holding that point in the text.
    const adrift = seeks.filter(s => Math.abs(s.got - s.target) > 10);
    assert(adrift.length === 0,
        'every scrubber seek lands on the page it was asked for (' + adrift.length +
        ' of ' + seeks.length + ' adrift' +
        (adrift.length ? ', worst ' + Math.max(...adrift.map(s => Math.abs(s.got - s.target))) +
            ' thousandths' : '') + ')');

    console.log('\n=== where the scrubber leaves you is where a column switch keeps you ===');
    // Read into the book by turning pages, drag the thumb back to the title, then switch
    // columns. The switch restores the *reading anchor*, and only PageMap.step() used to
    // move it -- so the scrubber travelled while the anchor stayed at the last page turn,
    // and the switch dutifully put the reader back there. Reported as: move to the title
    // via the scrubber, switch to 2 columns, land on page 381.
    const jump = await app.eval(async () => {
        const sleep = (ms) => new Promise(res => setTimeout(res, ms));
        handleCommand('view_set:layout:page');
        await sleep(2000);
        for (let i = 0; i < 6; i++) { PageMap.step(1); await sleep(250); }
        await sleep(1000);
        const read = topLeftModelIndexTwoCol();

        // The real control, and the event a release fires -- not PageMap.goto(), which
        // would skip the very code that has to do the work.
        const range = document.getElementById('page-scrubber-range');
        range.value = '0';
        range.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(2500);
        const scrubbed = topLeftModelIndexTwoCol();

        handleCommand('view_set:layout:pages');
        await sleep(4000);
        return {
            read: read,
            scrubbed: scrubbed,
            after: topLeftModelIndexTwoCol(),
            page: PageMap.current()
        };
    });
    info('read to block ' + jump.read + ', scrubbed to ' + jump.scrubbed +
        ', after the switch ' + jump.after + ' (page ' + jump.page + ')');
    assert(jump.read > 0, 'turning pages moved off the first block (' + jump.read + ')');
    assert(jump.scrubbed === 0,
        'the scrubber reached the start of the book (' + jump.scrubbed + ')');
    assert(jump.after <= jump.scrubbed + 5,
        'and switching columns stays there rather than returning to where reading ' +
        'had got to (block ' + jump.after + ', was ' + jump.read + ')');
});

await finish();
