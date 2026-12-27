/**
 * Pages of a book: the end, and another window size (app-suite.mjs).
 */
import path from 'path';
import { appDir } from './app-harness.mjs';
import { group, finish } from './app-suite.mjs';
import { setLayout } from './layouts.mjs';


const book = path.join(appDir, 'tests', 'Xeelee Sequence - [Xeelee  Books 1 to 12] -  Stephen Baxter.epub');

// Dragging the page scrubber to the end of a book lands on its last page.
//
// It went to the page holding the last block, which is the last page only when that block fits
// on one. The Project Gutenberg Alice ends in one block holding the whole licence, 11 pages in
// 2-Col, so the drag stopped on page 97 of 108 -- every time (Ed, 2026-09-30). The drag is a
// real mouse drag of the thumb, twice, returning to the start in between.
await group('Dragging to the end', { file: path.join(appDir, 'tests', 'alices-adventures-in-wonderland3.epub'), settleMs: 6000 }, async ({ app, ok: check, info }) => {
    const pause = (ms) => new Promise(r => setTimeout(r, ms));

    async function dragThumbTo(app, toEnd) {
        const b = await app.eval(() => {
            const r = document.getElementById('page-scrubber-range');
            const rc = r.getBoundingClientRect();
            return { x: rc.left, y: rc.top + rc.height / 2, w: rc.width, v: +r.value, max: +r.max };
        });
        const x0 = b.x + 8 + (b.w - 16) * (b.max ? b.v / b.max : 0);
        const x1 = toEnd ? b.x + b.w + 40 : b.x - 40;
        await app.page.mouse.move(x0, b.y);
        await app.page.mouse.down();
        for (let s = 1; s <= 10; s++) { await app.page.mouse.move(x0 + (x1 - x0) * s / 10, b.y); await pause(30); }
        await app.page.mouse.up();
        await pause(1500);
    }

    await setLayout(app, 'pages');
    await pause(1500);
    const spans = await app.eval(() => {
        const el = lineOnPage(DocumentModel.blocks.length - 1);
        return el ? Math.round(el.getBoundingClientRect().width / twoColPageWidth()) : 0;
    });
    check(spans > 2, 'control: the book\'s last block spans several pages', spans);
    for (let k = 1; k <= 2; k++) {
        await dragThumbTo(app, true);
        const at = await app.eval(() => ({ page: PageMap.current(), total: PageMap.count() }));
        check(at.page >= at.total - 2, 'drag #' + k + ' to the end lands on the last spread', at);
        await dragThumbTo(app, false);
    }
});

// The page changing size mid-book (ZenMode hides the chrome and the page grows) must not lose
// track of which range of the book is on screen.
//
// A window resize retired the page map with PageChunks.invalidate(), which also forgot the
// mounted range while it stayed in the DOM. Navigation then worked from "nothing mounted":
// on the Xeelee omnibus, three pages back from the middle read "61-62 / ~5458" over text from
// the middle of the book, and the reader could not get back to the start until a tab switch
// remounted it (Ed, 2026-09-30). The total also collapsed to the seed estimate.
await group('Another window size', { file: book, settleMs: 7000, view: true }, async ({ app, ok: check, info }) => {
    const pause = (ms) => new Promise(r => setTimeout(r, ms));

    // What is on screen, and what the page numbers claim about it.
    const where = () => {
        const ed = document.getElementById('editor');
        const r = ed.getBoundingClientRect();
        const el = document.elementFromPoint(r.left + 40, r.top + 60);
        const blk = el && el.closest ? el.closest('.block') : null;
        const bi = blk ? +blk.getAttribute('data-model-index') : -1;
        return { block: bi, chunkOfBlock: bi >= 0 ? PageChunks.chunkOfBlock(bi) : -1, mounted: PageChunks.mounted,
            page: PageMap.current(), total: PageMap.count() };
    };

    await app.page.waitForFunction(() => DocumentModel.kind === 'epub' && DocumentModel.blocks.length > 20000, { timeout: 60000 });     // the book is in
    await setLayout(app, 'pages');
    await pause(1500);
    await app.eval(() => goToModelBlock(Math.floor(DocumentModel.blocks.length / 2)));
    await app.page.waitForFunction(() => PageMap.current() > 100, { timeout: 30000 });
    await pause(2000);
    const before = await app.eval(where);
    console.log('  ..   middle: ' + JSON.stringify(before));
    check(before.mounted === before.chunkOfBlock, 'control: the range on screen is the one recorded as mounted', before);

    const vp = await app.eval(() => ({ w: innerWidth, h: innerHeight }));
    await app.page.setViewport({ width: vp.w, height: vp.h + 110 });    // ZenMode: the page grows
    await pause(2000);
    const taller = await app.eval(where);
    console.log('  ..   taller: ' + JSON.stringify(taller));
    check(taller.mounted === taller.chunkOfBlock && taller.mounted >= 0,
        'after the page grows, the range on screen is still the one recorded as mounted', taller);

    for (let i = 0; i < 3; i++) { await app.page.keyboard.press('PageUp'); await pause(700); }
    const back = await app.eval(where);
    console.log('  ..   3 pages back: ' + JSON.stringify(back));
    check(back.block < taller.block && back.block > taller.block - 400, 'PageUp turns back through the same part of the book', back);
    check(back.page > before.page * 0.5, 'the page number stays in the middle of the book (it collapsed to ~60 before)', back.page);
    check(back.total > before.total * 0.5, 'the total does not collapse to the seed estimate', back.total);
});

await finish();
