/**
 * View > Reset View Settings puts everything back to default: every kind of document, every open
 * tab, whichever tab it is chosen on (Ed, 2026-12-23). It used to reset only the kind on screen,
 * and typeface, Focus Mode and the sidebar only on the page on screen, so what was left depended
 * on the tab.
 *
 *   RUN_APP_E2E=1 node tests/reset-view-app.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, profileFile } from './app-harness.mjs';
import { sleep } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('RESET VIEW SKIPPED (set RUN_APP_E2E=1)'); process.exit(0); }
const here = path.dirname(fileURLToPath(import.meta.url));
const PDF = path.join(here, 'pdf-mixed-sizes.pdf'), OTHER = path.join(here, 'pdf-sample.pdf');
const BOOK = path.join(here, 'alices-adventures-in-wonderland3.epub');
const DOC = profileFile('reset-view.md');
const hardStop = setTimeout(() => { console.error('over the 110 s budget'); process.exit(2); }, 110000);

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

// Every kind of document set away from its default, as if chosen in an earlier session.
const DEFAULTS = {
    '': { themeName: 'Gruvbox', margin: 'narrow', lineSpacing: 1, paraSpacing: 1, justified: false, fontSize: 2, wordWrap: true },
    _code: { themeName: 'Tokyo Night', margin: 'narrow', lineSpacing: 0, paraSpacing: 0, justified: false, fontSize: 1, wordWrap: false },
    _epub: { themeName: 'Rosé Pine Dawn', margin: 'regular', lineSpacing: 2, paraSpacing: 1, justified: true, fontSize: 3, columns: 2 },
    _pdf: { themeName: 'Catppuccin Latte' }
};
const settings = { libraryTheme: 'Nord' };
for (const k of Object.keys(DEFAULTS)) Object.assign(settings, {
    ['themeName' + k]: 'Nord', ['margin' + k]: 'wide', ['lineSpacing' + k]: 3, ['paraSpacing' + k]: 2,
    ['justified' + k]: k !== '_epub', ['fontSize' + k]: 4, ['wordWrap' + k]: k === '_code', ['columns' + k]: 1
});
fs.writeFileSync(profileFile('settings.json'), JSON.stringify(settings), 'utf8');
fs.writeFileSync(profileFile('window_state.json'), JSON.stringify({ pdfThemeColours: true }), 'utf8');
fs.copyFileSync(path.join(here, 'large-scroll-mixed.md'), DOC);
const saved = () => JSON.parse(fs.readFileSync(profileFile('settings.json'), 'utf8'));
const notDefault = () => {
    const s = saved(), wrong = [];
    for (const k of Object.keys(DEFAULTS)) for (const [name, want] of Object.entries(DEFAULTS[k]))
        if (s[name + k] !== want) wrong.push(name + k + '=' + s[name + k]);
    if (s.libraryTheme) wrong.push('libraryTheme=' + s.libraryTheme);
    return wrong;
};

let app, editor;
const menu = async (name) => { await editor.evaluate((n) => postMsg('debug_menu:click:' + n), name); await sleep(400); };
const reset = async () => { await menu('mResetView'); await sleep(1500); };
const pdf = () => app.eval(() => {
    const s = window.tzPdfActive && window.tzPdfState();
    return s ? { pages: s.pages, cols: s.cols, scroll: s.scroll, fitted: s.fitted, themed: document.documentElement.classList.contains('tz-pdf-themed'),
        sidebar: !document.getElementById('sidebar').classList.contains('collapsed') } : null;
});
const page = () => editor.evaluate(() => {
    const v = currentViewState(), f = document.getElementById('tz-font-family-override');
    return { mode: v.mode, columns: v.columns, scroll: v.scroll, font: f ? f.textContent : '', focus: state.focusMode, typewriter: state.typewriterMode,
        sidebar: !document.getElementById('sidebar').classList.contains('collapsed'), dpr: devicePixelRatio, kind: DocumentModel.kind };
});
async function open(file, pages) {
    await app.eval((p) => postMsg('open_file_path:' + p), file);
    if (pages) { await until(async () => { const s = await pdf(); return s && s.pages === pages; }, 12000); await sleep(700); return pdf(); }
    const book = file === BOOK;
    await until(async () => !(await app.eval(() => window.tzPdfActive)) && ((await page()).kind === 'epub') === book, 12000);
    await sleep(1200);
    return page();
}
const plainPdf = (v) => v && v.fitted && v.cols === 1 && v.scroll === 'scroll' && !v.themed && !v.sidebar;
const plainDoc = (v, dpr) => v.mode === 'preview' && v.columns === 1 && v.scroll === 'scroll' && !v.font && !v.focus && !v.typewriter && !v.sidebar && Math.abs(v.dpr - dpr) < 0.01;
const zoomPdf = () => app.eval(() => { for (let i = 0; i < 4; i++) window.tzPdfZoom('in'); });

try {
    app = await launchApp({ file: DOC, settleMs: 6000 });
    editor = app.page;
    const dpr = (await page()).dpr;

    console.log('\n=== View > Font ===');
    // The words themselves, in Preview and in Source: Source's kept the theme's to 0.33.7.
    const fontOf = (sel) => editor.evaluate(async (s) => {
        const f = getComputedStyle(document.querySelector(s)).fontFamily.split(',')[0].replace(/["']/g, '');
        await document.fonts.load('16px "' + f + '"');
        return f + ([...document.fonts].some(x => x.family.replace(/["']/g, '') === f && x.status === 'loaded') ? '' : ' (missing)');
    }, sel);
    for (const [item, font] of [['mFontSerif', 'Literata'], ['mFontSans', 'Inter'], ['mFontMono', 'JetBrains Mono']]) {
        await menu(item); await sleep(250);
        const preview = await fontOf('#editor .block p, #editor .block');
        await editor.evaluate(() => handleCommand('view_set:mode:source')); await sleep(250);
        const source = await fontOf('#source-cm .cm-line');
        await editor.evaluate(() => handleCommand('view_set:mode:preview')); await sleep(250);
        ok(preview === font && source === font, item + ' is ' + font + ', in Preview and in Source', { preview, source });
    }

    console.log('\n=== everything changed, in every tab ===');
    const changeDoc = async () => {
        await menu('mLayoutPages');
        for (const n of ['mFontSerif', 'mToggleFocus', 'mToggleTypewriter']) await menu(n);
        await editor.evaluate(() => { if (document.getElementById('sidebar').classList.contains('collapsed')) handleCommand('toggle_sidebar'); for (let i = 0; i < 3; i++) postMsg('zoom:in'); });
        await sleep(900);
        return page();
    };
    let v = await changeDoc();
    ok(v.columns === 2 && v.font && v.focus && v.typewriter && v.sidebar && v.dpr > dpr * 1.2, 'control: the document', v);
    v = await open(BOOK);
    ok(v.columns === 1, 'control: the book is in one column', v);
    v = await open(PDF, 12);
    ok(v.themed, 'control: the PDF is in theme colours, as set before it was opened', v);
    await menu('mLayoutPages');
    await zoomPdf();
    v = await open(OTHER, 3);
    await zoomPdf();
    await sleep(300);
    v = await pdf();
    ok(!v.fitted && notDefault().length > 20, 'control: both PDFs zoomed, and nothing at its default', { v, n: notDefault().length });

    console.log('\n=== Reset View Settings, on a PDF ===');
    await reset();
    v = await pdf();
    ok(plainPdf(v), 'this PDF: fitted, one column, scrolling, its own colours', v);
    ok(notDefault().length === 0, 'the look of every kind of document is its default', notDefault());
    v = await open(PDF, 12);
    ok(plainPdf(v), 'the other PDF too', v);
    v = await open(DOC);
    ok(plainDoc(v, dpr), 'the document: Preview, one column, scrolling, 100%, theme typeface, no Focus Mode, sidebar shut', v);
    v = await open(BOOK);
    ok(v.columns === 2, 'the book: two columns', v);

    console.log('\n=== and on a document ===');
    await open(DOC);
    await open(PDF, 12);
    await menu('mLayoutPages');
    await zoomPdf();
    await sleep(300);
    ok(!(await pdf()).fitted, 'control: the PDF is zoomed again');
    await open(DOC);
    v = await changeDoc();
    ok(v.columns === 2 && v.focus, 'control: the document is changed again', v);
    await reset();
    v = await page();
    ok(plainDoc(v, dpr), 'the document is back to its defaults', v);
    v = await open(PDF, 12);
    ok(plainPdf(v), 'and so is the PDF', v);
    v = await open(BOOK);
    ok(v.columns === 2 && notDefault().length === 0, 'and the rest', { v, wrong: notDefault() });
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    await app.close().catch(() => { });
    clearTimeout(hardStop);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'RESET VIEW FAILED' : 'RESET VIEW PASSED');
process.exit(failed ? 1 : 0);
