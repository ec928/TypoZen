/**
 * The wheel over a PDF's outline scrolls the outline, in Pages mode as in Scroll (Ed, 2026-12-23:
 * in Pages mode it turned the page instead). And after the Library, the sidebar button of a PDF
 * says what it does, not "This tab is the Library".
 *
 * Real wheel events on a 60-page PDF with 60 chapters, made here.
 *   RUN_APP_E2E=1 node tests/pdf-sidebar-wheel-app.mjs
 */
import fs from 'fs';
import { launchApp, profileFile, sleep } from './app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('  FAIL over the 60 s budget'); process.exit(2); }, 60000);
let passed = 0, failed = 0;
const assert = (c, m) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m); } };
async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { } await sleep(80); }
    return null;
}

function chapters(n) {
    const obj = [null];
    const add = (s) => obj.push(s) - 1;
    const catalog = add(''), pages = add(''), font = add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'), root = add('');
    const kids = [], marks = [];
    for (let i = 1; i <= n; i++) {
        const text = 'BT /F1 24 Tf 72 700 Td (Chapter ' + i + ' of the test book) Tj ET';
        const body = add('<</Length ' + text.length + '>>\nstream\n' + text + '\nendstream');
        kids.push(add('<</Type/Page/Parent ' + pages + ' 0 R/MediaBox[0 0 612 792]/Contents ' + body + ' 0 R/Resources<</Font<</F1 ' + font + ' 0 R>>>>>>'));
    }
    const first = obj.length;
    for (let i = 0; i < n; i++) marks.push(add('<</Title(Chapter ' + (i + 1) + ')/Parent ' + root + ' 0 R/Dest[' + kids[i] + ' 0 R/Fit]'
        + (i ? '/Prev ' + (first + i - 1) + ' 0 R' : '') + (i < n - 1 ? '/Next ' + (first + i + 1) + ' 0 R' : '') + '>>'));
    obj[catalog] = '<</Type/Catalog/Pages ' + pages + ' 0 R/Outlines ' + root + ' 0 R>>';
    obj[pages] = '<</Type/Pages/Count ' + n + '/Kids[' + kids.map(k => k + ' 0 R').join(' ') + ']>>';
    obj[root] = '<</Type/Outlines/First ' + marks[0] + ' 0 R/Last ' + marks[n - 1] + ' 0 R/Count ' + n + '>>';
    let out = '%PDF-1.4\n';
    const at = [];
    for (let i = 1; i < obj.length; i++) { at[i] = out.length; out += i + ' 0 obj\n' + obj[i] + '\nendobj\n'; }
    const xref = out.length;
    out += 'xref\n0 ' + obj.length + '\n0000000000 65535 f \n';
    for (let i = 1; i < obj.length; i++) out += String(at[i]).padStart(10, '0') + ' 00000 n \n';
    return out + 'trailer\n<</Size ' + obj.length + '/Root ' + catalog + ' 0 R>>\nstartxref\n' + xref + '\n%%EOF\n';
}

let app;
const state = () => app.eval(() => window.tzPdfState());
/** The outline's own scroller, wherever the sidebar keeps it. */
const outline = () => app.eval(() => {
    const side = document.getElementById('sidebar');
    const s = [side, ...side.querySelectorAll('*')].find(e => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.clientHeight > 100);
    if (!s) return null;
    const r = s.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, top: s.scrollTop };
});
async function wheelAt(x, y, dy) { await app.page.mouse.move(x, y); await app.page.mouse.wheel({ deltaY: dy }); await sleep(500); }

try {
    const pdf = profileFile('chapters.pdf');
    fs.writeFileSync(pdf, chapters(60), 'latin1');
    app = await launchApp({ file: pdf, settleMs: 8000 });
    await until(async () => (await state()).pages === 60, 15000);

    for (const mode of ['pagination', 'scroll']) {
        await app.eval((m) => handleCommand('view_set:layout:' + (m === 'scroll' ? m : 'page')), mode);
        await sleep(400);
        const cur = await state();
        if (!(await outline())) {
            await app.eval(() => { const s = document.getElementById('sidebar'); if (!s.classList.contains('open')) toggleSidebar(); });
        }
        const o = await until(outline, 4000);
        if (!o) { assert(false, 'the outline is open and long enough to scroll'); break; }
        assert(cur.scroll === mode, mode + ': the PDF is in that layout');
        const before = await state();
        await wheelAt(o.x, o.y, 400);
        const after = await outline(), page = await state();
        assert(after.top > o.top + 50, mode + ': the wheel over the outline scrolls it (' + Math.round(o.top) + ' -> ' + Math.round(after.top) + ')');
        assert(page.page === before.page, '  and the page stays (' + before.page + ' -> ' + page.page + ')');
        const v = await app.eval(() => { const r = document.getElementById('pdfView').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
        await wheelAt(v.x, v.y, 400);
        if (mode === 'pagination') assert((await state()).page > before.page, '  and over the page it still turns it (' + (await state()).page + ')');
    }

    // A PDF has a page of its own; the answer goes to the editor's.
    const ask = async () => {
        const pages = await app.browser.pages();
        for (const p of pages) await p.evaluate(() => { window.__tzMenu = undefined; }).catch(() => { });
        await app.eval(() => window.chrome.webview.postMessage('debug_menu:settings'));
        return (await until(async () => {
            for (const p of pages) { const v = await p.evaluate(() => window.__tzMenu).catch(() => null); if (v) return v; }
        }, 3000)) || {};
    };
    const own = (await ask()).sidebarTip;
    const l = async (p) => { await p.keyboard.down('Control'); await p.keyboard.press('l'); await p.keyboard.up('Control'); };
    await l(app.page);
    const lib = await until(async () => { for (const p of await app.browser.pages()) if (/library\.html/.test(p.url())) return p; }, 8000);
    const there = await until(async () => { const t = (await ask()).sidebarTip; return /Library/.test(t) ? t : null; }, 4000);
    assert(!!there, 'in the Library the button says why it is off');
    await l(lib);
    const back = await until(async () => { const t = (await ask()).sidebarTip; return t === own ? t : null; }, 4000);
    assert(!!back && !/Library/.test(own), 'back on the PDF it has its own tooltip again (' + own + ')');
} catch (e) {
    failed++;
    console.error('  FAIL ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    clearTimeout(hardStop);
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
