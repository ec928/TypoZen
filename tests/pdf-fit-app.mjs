/**
 * A fitted PDF fits the pages on screen, whatever size page 1 is; Reset View Settings returns
 * a PDF to the fit; and View > Library opens and leaves the Library.
 *
 * Ed, 2026-12-23: a 1,347-page PDF whose cover is smaller than its text came back from a tab
 * switch at "121% (fit)" with most of the page cut off. The fit was worked out on page 1 before
 * the page being read was shown.
 *
 *   RUN_APP_E2E=1 node tests/pdf-fit-app.mjs
 */
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp } from './app-harness.mjs';
import { sleep } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('PDF FIT SKIPPED (set RUN_APP_E2E=1)'); process.exit(0); }
const here = path.dirname(fileURLToPath(import.meta.url));
const PDF = path.join(here, 'pdf-mixed-sizes.pdf'), NOTE = path.join(here, 'short-note.txt');
const hardStop = setTimeout(() => { console.error('over the 75 s budget'); process.exit(2); }, 75000);

let passed = 0, failed = 0;
function ok(cond, msg, detail) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg + '  ' + JSON.stringify(detail)); }
}
async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(80);
    }
    return null;
}

const app = await launchApp({ file: PDF, settleMs: 5000 });
const editorPage = app.page;
async function menu(arg) {
    await editorPage.evaluate(() => { window.__tzMenu = undefined; });
    await editorPage.evaluate((a) => postMsg('debug_menu:' + a), arg);
    return until(() => editorPage.evaluate(() => window.__tzMenu), 3000);
}
/** The pages showing, as a share of the window: 1 is exactly filled, more is cut off. Two
 *  columns are both given the larger page's room, and a spread goes by its left page. */
const look = () => app.eval(() => {
    const s = window.tzPdfState(), host = document.getElementById('pdfView');
    if (!s || !window.tzPdfActive) return null;
    const both = s.cols === 2 ? [s.page % 2 ? s.page : s.page - 1, s.page % 2 ? s.page + 1 : s.page] : [s.page];
    const r = both.map(n => host.querySelector('.page[data-page-number="' + n + '"]')).filter(Boolean).map(e => e.getBoundingClientRect());
    if (!r.length) return null;
    return {
        page: s.page, pct: Math.round(s.scale * 100), fitted: s.fitted, cols: s.cols, scroll: s.scroll,
        across: +(both.length * Math.max(...r.map(b => b.width)) / host.clientWidth).toFixed(3),
        down: +(Math.max(...r.map(b => b.height)) / host.clientHeight).toFixed(3)
    };
});
const fits = (v) => v && v.fitted && v.across <= 1.002 && (v.scroll === 'scroll' ? v.across > 0.85 : v.down <= 1.002 && Math.max(v.across, v.down) > 0.85);
const shown = (page, v) => v.cols === 2 && page % 2 === 0 ? page - 1 : page;
const settled = async (page) => { await until(async () => { const v = await look(); return v && v.page === shown(page, v) && fits(v); }, 5000); await sleep(400); return look(); };
const go = (n) => app.eval((p) => window.tzPdfGotoPage(p), n);
async function awayAndBack() {
    await app.eval((p) => postMsg('open_file_path:' + p), NOTE);
    await until(() => app.eval(() => !window.tzPdfActive), 8000);
    await sleep(300);
    await app.eval((p) => postMsg('open_file_path:' + p), PDF);
    await until(() => app.eval(() => window.tzPdfActive && window.tzPdfState() && window.tzPdfState().pages === 12), 10000);
}

try {
    await until(() => app.eval(() => window.tzPdfState() && window.tzPdfState().pages === 12), 15000);
    for (const cols of [2, 1]) {
        console.log('\n=== ' + (cols === 2 ? 'two columns' : 'one column') + ', Pages ===');
        await app.eval((c) => { window.tzPdfViewSet('columns', c); window.tzPdfViewSet('scroll', 'pagination'); }, cols);
        await go(1);
        let v = await settled(1);
        ok(fits(v), 'the small cover fits' + (cols === 2 ? ', with the larger page beside it' : ''), v);
        await go(4);
        const text = v = await settled(4);
        ok(fits(v), 'turning to a text page fits it (' + v.pct + '%)', v);
        await go(8);
        v = await settled(8);
        ok(fits(v), 'page 8, after the second cover, fits', v);
        await go(7);
        v = await settled(7);
        ok(fits(v), 'the second cover fits (' + v.pct + '%)', v);
        await go(4);
        await settled(4);
        await sleep(1000);      // the page is reported to the host after 0.8 s
        await awayAndBack();
        v = await settled(4);
        ok(v && v.page === shown(4, v) && fits(v) && v.pct === text.pct,
            'back from another tab, page 4 is fitted as it was (' + (v && v.pct) + '%)', { v, text });
    }

    console.log('\n=== Scroll ===');
    await app.eval(() => window.tzPdfViewSet('scroll', 'scroll'));
    await go(4);
    let v = await until(async () => { const s = await look(); return s && s.page === 4 && s.across > 0.8 ? s : null; }, 4000) || await look();
    await sleep(1000);
    await awayAndBack();
    await sleep(800);
    const back = await look();
    ok(back && back.page === 4 && back.across <= 1.002 && Math.abs(back.pct - v.pct) <= 1, 'back from another tab, still on page 4 at the same width', { back, v });

    console.log('\n=== Scroll: sideways only as far as the pages in view ===');
    // Pushed as far right as it goes: how far it moved, and the room left past the page's edge.
    const push = (n) => app.eval((n) => {
        const h = document.getElementById('pdfView'), s = window.tzPdfState();
        h.scrollLeft = 99999;
        const el = h.querySelector('.page[data-page-number="' + n + '"]'), r = el.getBoundingClientRect(), b = h.getBoundingClientRect();
        const spread = el.closest('.spread');
        const right = spread ? spread.lastElementChild.getBoundingClientRect().right : r.right;
        return { page: s.page, moved: h.scrollLeft, bar: h.scrollWidth > h.clientWidth, past: Math.round(b.left + h.clientWidth - right) };
    }, n);
    for (const cols of [2, 1]) {
        await app.eval((c) => window.tzPdfViewSet('columns', c), cols);
        await go(4);
        await sleep(700);
        let p = await push(4);
        ok(!p.bar && p.moved === 0, cols + ' column(s), fitted: no sideways scroll, though page 12 is wide', p);
        await go(12);
        await sleep(700);
        p = await push(12);
        // Two columns are fitted smaller, and may hold it whole.
        ok(p.past >= -1 && (cols === 2 || p.bar) && (!p.bar || p.past < 30), 'at the wide page, its far edge can be reached', p);
        await go(4);
        await sleep(700);
        p = await push(4);
        ok(!p.bar && p.moved === 0, 'and none again back on page 4', p);
    }
    await app.eval(() => { for (let i = 0; i < 6; i++) window.tzPdfZoom('in'); });
    await sleep(600);
    // One scale for the whole PDF, fitted to its text pages: not the cover's, nor the map's.
    const scaleAt = async (n) => { await go(n); await sleep(400); await app.eval(() => window.tzPdfViewSet('columns', 1)); await sleep(400); return (await look()).pct; };
    const [text4, cover, map] = [await scaleAt(4), await scaleAt(1), await scaleAt(12)];
    ok(text4 === cover && text4 === map, 'the fit is the same worked out on a text page, the cover or the wide page (' + [text4, cover, map] + '%)');
    await go(4);
    await sleep(400);
    let p = await push(4);
    ok(p.bar && p.moved > 0 && p.past >= -1 && p.past < 30, 'zoomed in by hand, it scrolls to the page\'s edge and no further', p);
    await app.eval(() => window.tzPdfZoom('in'));
    await sleep(500);
    const at = await app.eval(() => document.getElementById('pdfView').scrollLeft);
    ok(at > p.moved * 0.8, 'and zooming again keeps the place sideways', { at, before: p.moved });
    await app.eval(() => window.tzPdfZoom('reset'));
    await sleep(500);

    console.log('\n=== Reset View Settings ===');
    await app.eval(() => window.tzPdfViewSet('scroll', 'pagination'));
    await app.eval(() => { for (let i = 0; i < 6; i++) window.tzPdfZoom('in'); });
    v = await until(async () => { const s = await look(); return s && !s.fitted && s.down > 1.3 ? s : null; }, 3000);
    ok(!!v, 'control: zoomed in by hand, it no longer fits (' + (v && v.pct) + '%)', v);
    await go(5);
    await sleep(400);
    const kept = await look();
    ok(v && kept.pct === v.pct && !kept.fitted, 'a zoom set by hand is kept from page to page', kept);
    const r = await menu('click:mResetView');
    v = await settled(5);
    ok(r && r.clicked === 'yes' && fits(v), 'Reset View Settings returns the PDF to the fit (' + (v && v.pct) + '%)', { r: r && r.clicked, v });

    console.log('\n=== View > Library ===');
    let m = await menu('state');
    ok(m && m.mLibrary && m.mLibrary.enabled && !m.mLibrary.checked && !m.library, 'the item is there, unticked over a PDF', m && m.mLibrary);
    await menu('click:mLibrary');
    m = await until(async () => { const s = await menu('state'); return s.library ? s : null; }, 6000);
    ok(m && m.mLibrary.checked, 'it opens the Library and is ticked there', m && m.mLibrary);
    await menu('click:mLibrary');
    m = await until(async () => { const s = await menu('state'); return s.library ? null : s; }, 6000);
    ok(m && !m.mLibrary.checked, 'and chosen again, leaves it', m && m.mLibrary);
    v = await settled(5);
    ok(v && v.page === 5 && fits(v), 'back on the same PDF page, fitted', v);
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    await app.close().catch(() => { });
    clearTimeout(hardStop);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'PDF FIT FAILED' : 'PDF FIT PASSED');
process.exit(failed ? 1 : 0);
