/**
 * Turning pages in the real app shows every word, changes nothing, and says where it is (app-suite.mjs).
 */
import fs from 'fs';
import path from 'path';
import { appDir, sleep } from './app-harness.mjs';
import { group, finish } from './app-suite.mjs';
import { setLayout } from './layouts.mjs';

const FILE = 'tests/large-scroll-mixed.md';

// Turning pages, and scrolling, must never skip text.
//
// Every other pagination suite asks whether a turn MOVES: page-map-app counts stalls,
// page-map-app checks that a page the map names can be reached, page-arrow-keys
// checks which key turns. None of them asked the question a reader actually cares about --
// did I see all the words -- and a turn that jumps two pages forward passes every one of
// them.
//
// It was not hypothetical. Reading a text file in 2-column Pages, blocks 792-799 were
// never painted: a range's last page is partial, so its start offset lies past the
// furthest the view can scroll, and PageGeometry.localCount() dropped it as "not a page
// you can turn to". go() had already been fixed to end that page at maxScroll so its tail
// shows flush right -- but with the page absent from the count nothing ever asked for it,
// the view stopped at the last whole boundary, and everything between there and the end of
// the range went unshown. Once per 800-block range, silently, with nothing on screen to
// say a paragraph had gone.
//
// So: walk forward and record which model blocks are actually painted on each spread. A
// block may repeat across a boundary -- one paragraph can span two columns, and seeing it
// twice is not a fault. A GAP is: if a spread ends at block 100 and the next starts at
// 104, the reader was never shown 101-103.
//
// Run at more than one font size. The fault is NOT size-specific -- whenever the content
// does not end exactly on a page boundary, which is nearly always, one page is dropped --
// but the size sets the stride, and the stride sets how much text lands in the dropped
// region. Measured on the pre-fix code over 200 spreads of this fixture: 16px lost 16
// blocks across three range boundaries (7, 1 and 8), 18px lost 8 across one. The default
// 16px was the WORSE case, so testing only the reported 18px would have understated it,
// and testing only the default would have called a 1-block loss noise.
//
// The scroll walk runs FIRST, from the clean virtualised state. Run after the paging
// section it inherits the page-windowed DOM -- 800 blocks mounted, virt off, a scroll
// surface two steps long -- and proves nothing about the path it is named for. The premise
// assertions ("the DOM really is a window") exist so that can never pass silently: a
// coverage test on a fully mounted document cannot fail, and a test that cannot fail is
// worse than no test because it reads as cover.
await group('Forward shows every block', { file: FILE }, async ({ app, ok: assert, info }) => {
    const SIZES = [16, 18];
    const TURNS = 100;

    /** Blocks painted inside the editor's visible box, right now. */
    function visibleBlocksSrc() {
        const ed = document.getElementById('editor');
        const h = ed.getBoundingClientRect();
        const out = [];
        for (const b of ed.querySelectorAll('.block[data-model-index]')) {
            const mi = parseInt(b.getAttribute('data-model-index'), 10);
            if (!isFinite(mi)) continue;
            for (const r of b.getClientRects()) {
                if (r.width < 1 || r.height < 1) continue;
                if (r.right <= h.left + 1 || r.left >= h.right - 1) continue;
                if (r.bottom <= h.top + 1 || r.top >= h.bottom - 1) continue;
                out.push(mi);
                break;
            }
        }
        return out;
    }

    await sleep(5000);
    await app.eval(() => handleCommand('view_set:mode:preview'));
    await sleep(1200);
    // --- The same question of scrolling, which is the other way a reader travels.
    //
    // Virtualised Preview mounts a window around the viewport, so scrolling has exactly the
    // shape of fault that paging had: a bound computed one way, content extending further,
    // and the shortfall never painted. It is clean today (374 steps, 0 gaps, reaching the
    // last block) and this is here so it stays that way.
    console.log('\n=== scrolling never skips a block ===');

    const scrolled = await app.eval(async (visSrc) => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const visible = new Function('return (' + visSrc + ')')();
        const mc = document.getElementById('main-container');
        mc.scrollTop = 0;
        await sleep(800);
        const step = Math.max(80, Math.floor(mc.clientHeight * 0.8));
        const seen = [];
        let guard = 0;
        while (mc.scrollTop + mc.clientHeight < mc.scrollHeight - 2 && guard++ < 500) {
            const v = visible();
            seen.push(v.length ? { min: Math.min(...v), max: Math.max(...v) } : { min: -1, max: -1 });
            mc.scrollTop = mc.scrollTop + step;
            await sleep(110);
        }
        const v = visible();
        seen.push(v.length ? { min: Math.min(...v), max: Math.max(...v) } : { min: -1, max: -1 });

        const gaps = [];
        for (let i = 1; i < seen.length; i++) {
            const p = seen[i - 1], c = seen[i];
            if (p.max < 0 || c.min < 0) continue;
            if (c.min > p.max + 1) {
                gaps.push({ step: i, lastShown: p.max, nextShown: c.min,
                            missing: c.min - p.max - 1 });
            }
        }
        return { steps: seen.length, gaps, reached: seen[seen.length - 1].max,
                 total: DocumentModel.blocks.length, virt: !!DocumentModel.virtEnabled,
                 mounted: document.getElementById('editor').querySelectorAll('.block').length };
    }, visibleBlocksSrc.toString());

    info(scrolled.steps + ' scroll steps, reaching block ' + scrolled.reached + ' of ' +
         scrolled.total + '; ' + scrolled.mounted + ' mounted (virt ' + scrolled.virt + '); ' +
         scrolled.gaps.length + ' gap(s)' +
         (scrolled.gaps.length ? ' — ' + JSON.stringify(scrolled.gaps.slice(0, 4)) : ''));
    assert(scrolled.virt && scrolled.mounted < scrolled.total,
        'the document is virtualised, so the DOM is a window and this can fail (' +
        scrolled.mounted + ' of ' + scrolled.total + ')');
    assert(scrolled.reached >= scrolled.total - 3,
        'scrolling reaches the end of the document (' + scrolled.reached + ' of ' +
        scrolled.total + ')');
    assert(scrolled.gaps.length === 0,
        'scrolling never skips a block (' +
        (scrolled.gaps.length ? scrolled.gaps.reduce((s, g) => s + g.missing, 0) + ' skipped' : '0') + ')');

    await setLayout(app, 'page');
    await sleep(2200);

    for (const FS of SIZES) {
    for (const cols of [1, 2]) {
        console.log('\n=== ' + cols + ' column' + (cols > 1 ? 's' : '') + ' at ' + FS + 'px ===');
        await app.eval((fs) => document.documentElement.style.setProperty('--fs', fs + 'px'), FS);
        await sleep(1200);
        await setLayout(app, cols === 2 ? 'pages' : 'page');
        await sleep(2600);
        await app.eval(() => PageMap.goto(0));
        await sleep(1400);

        const walk = await app.eval(async (turns, visSrc) => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            const visible = new Function('return (' + visSrc + ')')();
            const spreads = [];
            for (let i = 0; i < turns; i++) {
                const v = visible();
                spreads.push(v.length
                    ? { page: PageMap.current(), min: Math.min(...v), max: Math.max(...v), n: v.length }
                    : { page: PageMap.current(), min: -1, max: -1, n: 0 });
                const moved = PageMap.step(1);
                await sleep(110);
                if (moved === false) break;
            }
            const gaps = [];
            for (let i = 1; i < spreads.length; i++) {
                const prev = spreads[i - 1], cur = spreads[i];
                if (prev.max < 0 || cur.min < 0) continue;
                if (cur.min > prev.max + 1) {
                    gaps.push({ fromPage: prev.page, toPage: cur.page,
                                lastShown: prev.max, nextShown: cur.min,
                                missing: cur.min - prev.max - 1 });
                }
            }
            return {
                spreads: spreads.length,
                empty: spreads.filter(s => s.n === 0).length,
                gaps,
                covered: spreads.length ? spreads[spreads.length - 1].max : -1,
                crossings: new Set(spreads.map(s => Math.floor(s.min / 800))).size
            };
        }, TURNS, visibleBlocksSrc.toString());

        info(walk.spreads + ' spreads walked, reaching block ' + walk.covered +
             ', across ' + walk.crossings + ' range(s); ' +
             walk.gaps.length + ' gap(s)' +
             (walk.gaps.length ? ' — ' + JSON.stringify(walk.gaps.slice(0, 4)) : ''));

        const L = cols + '-col @' + FS + 'px';
        assert(walk.spreads > 40,
            L + ': the walk actually paged through the document (' + walk.spreads + ')');
        assert(walk.crossings > 1,
            L + ': and crossed at least one range boundary, where the fault was (' +
            walk.crossings + ')');
        assert(walk.empty === 0,
            L + ': no spread is blank (' + walk.empty + ')');
        assert(walk.gaps.length === 0,
            L + ': turning a page never skips a block (' +
            (walk.gaps.length ? walk.gaps.reduce((s, g) => s + g.missing, 0) + ' skipped' : '0') + ')');
    }
    }
});

// Paging BACKWARD must not skip text either, and the end of the document must be reachable.
//
// page-turns-app walks forward with PageMap.step(1) for a fixed 100 turns. On the
// standard fixture that reaches block 1554 of 3767, so two things it is named for are
// outside what it actually exercises:
//
//   1. The END of the document. The recorded fault -- localCount() dropping a range's last
//      page because its start offset lies past maxScroll -- is a fault about the last page
//      of a range, and the last page of the LAST range is the one a forward walk that stops
//      two-fifths of the way in can never look at. go() ends that page at maxScroll on
//      purpose so the tail shows flush right; this asserts the tail is actually shown, by
//      paging to the end and asking whether the final model block was painted.
//
//   2. Going BACK. Every pagination suite in the tree steps forward. A reader turning back
//      a page runs different arithmetic -- localIndex() has to answer "parked at maxScroll
//      = the last page" or stepping back off it reads as "did not move" -- and nothing
//      asserted that the backward walk shows a contiguous document. A gap going back is
//      the same defect as a gap going forward: text the reader was never shown.
//
// A block may repeat between adjacent spreads -- one paragraph can span two columns -- and
// seeing it twice is not a fault. A gap is: walking back from a spread starting at block
// 104 onto one ending at 100 means 101-103 were never on screen.
//
// 2-column only, because that is the mode the original loss was found in and the one with
// the shorter stride, so a dropped page hides more text per occurrence.
//
// The round-trip assertions at the end are the cheap half of page-turns-app: after
// going all the way out and part of the way back, the document must still be the document.
await group('Backward too, and the end is reached', { file: FILE }, async ({ app, ok: assert, info }) => {
    /** Blocks painted inside the editor's visible box, right now. */
    function visibleBlocksSrc() {
        const ed = document.getElementById('editor');
        const h = ed.getBoundingClientRect();
        const out = [];
        for (const b of ed.querySelectorAll('.block[data-model-index]')) {
            const mi = parseInt(b.getAttribute('data-model-index'), 10);
            if (!isFinite(mi)) continue;
            const r = b.getBoundingClientRect();
            if (r.bottom > h.top + 1 && r.top < h.bottom - 1 &&
                r.right > h.left + 1 && r.left < h.right - 1) out.push(mi);
        }
        return out;
    }

    await sleep(2000);
    await setLayout(app, 'pages');
    await sleep(2600);

    const total = await app.eval(() => DocumentModel.blocks.length);

    // --- to the very end -------------------------------------------------------------
    const end = await app.eval(async (src) => {
        const nap = (ms) => new Promise(r => setTimeout(r, ms));
        const visible = new Function('return (' + src + ')')();
        PageMap.goto(0);
        await nap(1200);
        let turns = 0;
        // Generous bound: this walks the whole document, not a sample.
        for (let i = 0; i < 4000; i++) {
            if (PageMap.step(1) === false) break;
            turns++;
            await nap(35);
        }
        await nap(600);
        const v = visible();
        const ed = document.getElementById('editor');
        return {
            turns, page: PageMap.current(), n: v.length,
            maxShown: v.length ? Math.max(...v) : -1,
            mounted: ed.querySelectorAll('.block[data-model-index]').length
        };
    }, visibleBlocksSrc.toString());

    info('paged to the end in ' + end.turns + ' turns (page ' + end.page + '); ' +
        'last block shown ' + end.maxShown + ' of ' + (total - 1) +
        '; ' + end.mounted + ' mounted of ' + total);
    assert(end.turns > 100, 'the walk reached the end by turning, not by giving up (' + end.turns + ')');
    assert(end.mounted < total,
        'PREMISE: the DOM is a window, so a skipped tail could show up (' + end.mounted + ' of ' + total + ')');
    assert(end.n > 0, 'the final spread is not blank (' + end.n + ' blocks painted)');
    assert(end.maxShown >= total - 1,
        'the LAST block of the document is reachable by paging (' + end.maxShown + ' of ' + (total - 1) + ')');

    // --- and back again --------------------------------------------------------------
    const back = await app.eval(async (src) => {
        const nap = (ms) => new Promise(r => setTimeout(r, ms));
        const visible = new Function('return (' + src + ')')();
        const spreads = [];
        for (let i = 0; i < 160; i++) {
            const v = visible();
            spreads.push(v.length
                ? { page: PageMap.current(), min: Math.min(...v), max: Math.max(...v), n: v.length }
                : { page: PageMap.current(), min: -1, max: -1, n: 0 });
            if (PageMap.step(-1) === false) break;
            await nap(90);
        }
        // Walking back: spreads[i] is OLDER (earlier in the document) than spreads[i-1].
        // A gap is the newer spread starting above where the older one ended.
        const gaps = [];
        for (let i = 1; i < spreads.length; i++) {
            const newer = spreads[i - 1], older = spreads[i];
            if (newer.min < 0 || older.max < 0) continue;
            if (newer.min > older.max + 1) {
                gaps.push({
                    fromPage: newer.page, toPage: older.page,
                    never: older.max + 1 + '..' + (newer.min - 1),
                    missing: newer.min - older.max - 1
                });
            }
        }
        return {
            spreads: spreads.length,
            empty: spreads.filter(s => s.n === 0).length,
            gaps,
            reached: spreads.length ? spreads[spreads.length - 1].min : -1
        };
    }, visibleBlocksSrc.toString());

    info('walked back ' + back.spreads + ' spreads to block ' + back.reached + '; ' +
        back.gaps.length + ' gap(s)' +
        (back.gaps.length ? ' - ' + JSON.stringify(back.gaps.slice(0, 4)) : ''));
    assert(back.spreads > 60, 'the backward walk actually moved (' + back.spreads + ')');
    assert(back.empty === 0, 'no blank spread going backward (' + back.empty + ')');
    assert(back.gaps.length === 0, 'turning back never skips a block (' + back.gaps.length + ')');

    // --- the document is still the document ------------------------------------------
    const intact = await app.eval(() => {
        const t = getDocumentStateTagged();
        return { flag: t[0], len: t.slice(1).length, blocks: DocumentModel.blocks.length };
    });
    assert(intact.blocks === total, 'block count survived the round trip (' + intact.blocks + ')');
    assert(intact.flag === '0', 'the round trip did not dirty the document (flag=' + intact.flag + ')');
});

// Paging must not change the document, and must not show the wrong words.
//
// page-turns-app asks whether every block was PAINTED. That is the "did I see all the
// words" question, and it is not the only one. Under pagination the DOM holds a window --
// 800 blocks of 3767 -- and the failure this suite exists for is the one recorded in
// docs/for-agents.md under "the DOM is a projection; the document is DocumentModel". It
// has bitten four times: saving wrote the window and would have discarded the rest of the
// file, a page turn dropped text, Select All + copy put 1% of a 205,842-character file on
// the clipboard, and Print produced a PDF of what was on screen. Every one of those is a
// path that read the DOM and called it the document.
//
// So this asks three things page-turns-app does not, all of them AFTER paging deep into
// 2-column mode, with most of the document unmounted:
//
//   1. Is the document still the document -- same block count, and the SAVE payload
//      byte-identical to what it was before a single page was turned, and still equal to
//      the file on disk. The payload comes from getDocumentStateTagged(), which is the
//      exact call FetchDocumentStateBlocking makes in TypoZen_App.cs, so this is the real
//      save path's page-side half rather than a re-implementation of it.
//   2. Did paging DIRTY a document nobody edited. A false dirty flag is not cosmetic: it
//      arms autosave, and it makes the close prompt ask about a file that never changed.
//   3. Is the text painted at model index i actually block i's text. A projection that
//      paints the right NUMBER of blocks in the right order can still paint the wrong
//      content into them, and coverage cannot see that.
//
// On check 3: rendering REMOVES markup and never adds text -- "## Section 61" paints as
// "Section 61", "**bold**" as "bold". Comparing painted text against raw markdown reports
// every heading and every list item as corrupt; the first version of this check did
// exactly that and produced 141 false failures against correct code. Compare alphanumeric
// signatures instead, and require the painted one to appear inside the model's. That still
// catches the failure that matters -- block N painted with block M's words -- while a
// bullet marker or an emphasis pair cannot trip it.
//
// PREMISE: the assertion that the DOM really is a window. A document that is fully mounted
// cannot fail any of this, and a test that cannot fail is worse than no test because it
// reads as cover.
await group('The document is untouched', { file: FILE }, async ({ app, ok: assert, info }) => {

    const onDisk = fs.readFileSync(path.join(appDir, FILE), 'utf8')
        .replace(/\r\n/g, '\n').replace(/\n+$/, '');

    await sleep(2000);

    // --- baseline, before a single page is turned -------------------------------------
    const before = await app.eval(() => {
        const t = getDocumentStateTagged();
        return { blocks: DocumentModel.blocks.length, md: t.slice(1), flag: t[0] };
    });
    info('loaded ' + before.blocks + ' blocks; save payload ' + before.md.length + ' chars');
    assert(before.md.replace(/\n+$/, '') === onDisk,
        'the save payload is the file on disk before any paging (' + before.md.length + ')');

    // --- into 2-column pagination and page a long way in ------------------------------
    await setLayout(app, 'pages');
    await sleep(2600);
    await app.eval(() => PageMap.goto(0));
    await sleep(1400);

    const walk = await app.eval(async () => {
        const nap = (ms) => new Promise(r => setTimeout(r, ms));
        let turns = 0;
        for (let i = 0; i < 140; i++) {
            if (PageMap.step(1) === false) break;
            turns++;
            await nap(90);
        }
        const ed = document.getElementById('editor');
        return {
            turns,
            mounted: ed.querySelectorAll('.block[data-model-index]').length,
            page: PageMap.current(),
            model: DocumentModel.blocks.length
        };
    });
    info('turned ' + walk.turns + ' spreads to page ' + walk.page +
        '; ' + walk.mounted + ' blocks mounted of ' + walk.model);
    assert(walk.turns > 60, 'the walk actually paged a long way (' + walk.turns + ')');
    assert(walk.mounted < walk.model,
        'PREMISE: the DOM is a window, so these checks can fail (' +
        walk.mounted + ' of ' + walk.model + ')');

    // --- 1 + 2: the document survived, and was not dirtied ----------------------------
    const after = await app.eval(() => {
        const t = getDocumentStateTagged();
        return { flag: t[0], md: t.slice(1), blocks: DocumentModel.blocks.length };
    });
    assert(after.blocks === before.blocks,
        'block count unchanged by paging (' + before.blocks + ')');
    assert(after.md === before.md,
        'save payload byte-identical after paging (' + after.md.length + ' chars)');
    assert(after.md.replace(/\n+$/, '') === onDisk,
        'save payload is still the file on disk, not the mounted window');
    assert(after.flag === '0',
        'paging did not mark an unedited document dirty (flag=' + after.flag + ')');

    // --- 3: what is painted at index i is block i -------------------------------------
    const fidelity = await app.eval(() => {
        const ed = document.getElementById('editor');
        const sig = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
        const bad = [];
        let checked = 0;
        for (const b of ed.querySelectorAll('.block[data-model-index]')) {
            const mi = parseInt(b.getAttribute('data-model-index'), 10);
            if (!isFinite(mi)) continue;
            const p = sig(b.innerText);
            const m = sig(DocumentModel.blockText(mi));
            // Short runs collide by chance ("2026", "notes"); they prove nothing either way.
            if (p.length < 12 || !m) continue;
            checked++;
            if (!m.includes(p) && !p.includes(m)) {
                bad.push({
                    mi,
                    painted: (b.innerText || '').slice(0, 45),
                    model: (DocumentModel.blockText(mi) || '').slice(0, 45)
                });
            }
        }
        return { checked, badCount: bad.length, bad: bad.slice(0, 5) };
    });
    info('render fidelity: ' + fidelity.checked + ' painted blocks compared against the model');
    assert(fidelity.checked > 5,
        'enough painted blocks for the comparison to mean anything (' + fidelity.checked + ')');
    assert(fidelity.badCount === 0,
        'every painted block shows its own model text (' + fidelity.badCount + ' mismatched)' +
        (fidelity.badCount ? ' ' + JSON.stringify(fidelity.bad) : ''));
});

await finish();
