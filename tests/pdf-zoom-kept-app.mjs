/**
 * A zoom set by hand on a PDF is kept for that PDF, across tabs and a restart, until Reset;
 * a PDF nobody zoomed stays fitted; the documents' zoom never reaches a PDF; and Reset View
 * Settings resets both, from either (the rest of it is in reset-view-app.mjs). The zoom
 * in the status bar opens View > Zoom's menu, on a document and on a PDF.
 * (Privacy Mode's half is in privacy-app.mjs.)
 *
 *   RUN_APP_E2E=1 node tests/pdf-zoom-kept-app.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, profileFile } from './app-harness.mjs';
import { sleep } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('PDF ZOOM KEPT SKIPPED (set RUN_APP_E2E=1)'); process.exit(0); }
const here = path.dirname(fileURLToPath(import.meta.url));
const PDF = path.join(here, 'pdf-mixed-sizes.pdf'), OTHER = path.join(here, 'pdf-sample.pdf'), NOTE = path.join(here, 'short-note.txt');
const hardStop = setTimeout(() => { console.error('over the 90 s budget'); process.exit(2); }, 90000);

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
const stored = () => { try { return fs.readFileSync(profileFile('pdf_zoom.txt'), 'utf8'); } catch (e) { return ''; } };

let app;
const state = () => app.eval(() => {
    const s = window.tzPdfActive && window.tzPdfState();
    return s ? { page: s.page, pages: s.pages, scale: +s.scale.toFixed(3), fitted: s.fitted, dpr: devicePixelRatio,
        host: getComputedStyle(document.documentElement).getPropertyValue('--host-zoom').trim() || '1' } : null;
});
async function open(file, pages) {
    await app.eval((p) => postMsg('open_file_path:' + p), file);
    if (pages) await until(async () => { const s = await state(); return s && s.pages === pages; }, 12000);
    else await until(() => app.eval(() => !window.tzPdfActive), 8000);
    await sleep(700);
    return pages ? state() : app.eval(() => devicePixelRatio);
}
const near = (a, b) => Math.abs(a - b) < 0.006;

try {
    app = await launchApp({ file: NOTE, settleMs: 4000 });
    console.log('\n=== the documents\' zoom ===');
    const plain = await app.eval(() => devicePixelRatio);
    for (let i = 0; i < 3; i++) await app.eval(() => postMsg('zoom:in'));
    const big = await until(async () => { const d = await app.eval(() => devicePixelRatio); return d > plain * 1.2 ? d : null; }, 3000);
    ok(!!big, 'control: the note is zoomed in (' + plain + ' -> ' + big + ')');
    let v = await open(PDF, 12);
    ok(near(v.dpr, plain) && v.host === '1' && v.fitted, 'a PDF opened after it is at its own size, fitted', v);
    const fit = v.scale;

    console.log('\n=== across tabs ===');
    await app.eval(() => window.tzPdfGotoPage(4));
    await sleep(1200);
    await app.eval(() => { for (let i = 0; i < 4; i++) window.tzPdfZoom('in'); });
    await sleep(100);
    const set = await state();
    ok(!set.fitted && set.scale > 0.5 && set.page === 4, 'control: zoomed by hand to ' + set.scale, set);
    v = await open(OTHER, 3);
    ok(v.fitted, 'another PDF is still fitted', v);
    v = await open(PDF, 12);
    ok(near(v.scale, set.scale) && !v.fitted && v.page === 4, 'back on the first, its zoom and page are as they were', { v, set });
    const note = await open(NOTE);
    ok(near(note, big), 'and the note still has the documents\' zoom', { note, big });
    await open(PDF, 12);

    console.log('\n=== after a restart ===');
    await app.closeGracefully();
    await sleep(1000);
    ok(/pdf-mixed-sizes\.pdf/.test(stored()) && !/pdf-sample/.test(stored()), 'only the zoomed PDF is written down', stored());
    app = await launchApp({ file: PDF, settleMs: 4000 });
    const editor = app.page;      // app.page follows the PDF; the menus answer in the editor's page
    await until(async () => { const s = await state(); return s && s.pages === 12; }, 12000);
    await sleep(700);
    v = await state();
    ok(near(v.scale, set.scale) && !v.fitted && near(v.dpr, plain), 'the PDF opens at the zoom it had', { v, set });

    console.log('\n=== Reset View Settings, from each kind of tab ===');
    const resetView = async () => { await editor.evaluate(() => postMsg('debug_menu:click:mResetView')); await sleep(1200); };
    await resetView();
    v = await state();
    ok(v.fitted, 'on the PDF, it fits the PDF', v);
    let d = await open(NOTE);
    ok(near(d, plain), 'and the documents are at 100% too', { d, plain });
    await open(PDF, 12);
    await app.eval(() => { for (let i = 0; i < 4; i++) window.tzPdfZoom('in'); });
    await sleep(200);
    const again = await state();
    await open(NOTE);
    await resetView();
    d = await app.eval(() => devicePixelRatio);
    ok(near(d, plain), 'on the note, it returns the documents to 100%', { d, plain });
    v = await open(PDF, 12);
    ok(!again.fitted && v.fitted, 'and the PDF is fitted too', { v, again });

    console.log('\n=== the zoom in the status bar ===');
    const bar = async (arg) => {
        await editor.evaluate((a) => { window.__tzMenu = undefined; postMsg('debug_menu:' + a); }, arg);
        const r = await until(() => editor.evaluate(() => window.__tzMenu), 3000);
        if (!r || r.failed) throw new Error(arg + ': ' + (r && r.failed));
        return r;
    };
    const shows = (want) => until(async () => { const z = (await bar('bar_state')).zoom; return want(z) ? z : null; }, 3000);
    let m = await bar('bar_zoom');
    ok(m.rows.map(x => x.name).join() === 'Zoom In,Zoom Out,Reset Zoom' && m.rows.every(x => x.enabled && x.stays),
        'on a PDF it opens a menu that stays open: Zoom In, Zoom Out, Reset Zoom', m);
    const from = parseInt(m.zoom, 10);
    await bar('bar_zoom:Zoom In');
    let z = await shows(t => parseInt(t, 10) > from);
    ok(!!z, 'Zoom In enlarges the PDF (' + m.zoom + ' -> ' + z + ')');
    await bar('bar_zoom:Reset Zoom');
    z = await shows(t => /\(fit\)$/.test(t));
    ok(!!z, 'Reset Zoom fits it (' + z + ')');
    await open(NOTE);
    m = await bar('bar_zoom');
    await bar('bar_zoom:Zoom In');
    z = await shows(t => t === '110%');
    ok(m.zoom === '100%' && z, 'on a document, Zoom In goes to 110%', { was: m.zoom, z });
    await bar('bar_zoom:Reset Zoom');
    ok(await shows(t => t === '100%'), 'and Reset Zoom back to 100%');
    await open(PDF, 12);
    await app.eval(() => window.tzPdfZoom('in'));
    await sleep(500);

    console.log('\n=== back to the fit ===');
    await app.eval(() => postMsg('zoom:reset'));
    v = await until(async () => { const s = await state(); return s.fitted ? s : null; }, 3000);
    ok(!!v, 'Reset Zoom fits it', await state());
    await open(NOTE);
    v = await open(PDF, 12);
    ok(v.fitted, 'and it stays fitted after another tab', v);
    await until(() => !/pdf-mixed/.test(stored()), 2000);
    ok(!/pdf-mixed/.test(stored()), 'the saved zoom is forgotten', stored());

    await app.eval(() => window.tzPdfZoom('in'));
    await sleep(200);
    await app.eval(() => window.tzPdfViewSet('columns', 2));
    await sleep(500);
    v = await state();
    ok(v.fitted, 'choosing another layout fits it afresh', v);
    console.log('  (fit was ' + fit + ')');
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    await app.close().catch(() => { });
    clearTimeout(hardStop);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'PDF ZOOM KEPT FAILED' : 'PDF ZOOM KEPT PASSED');
process.exit(failed ? 1 : 0);
