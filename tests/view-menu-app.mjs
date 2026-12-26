/**
 * View -> Source / Preview / Reader and View -> Layout, and File -> Close Tab (2026-12-06):
 * each menu item does what its toolbar button does, its tick shows the view the page is
 * really in, and it is greyed wherever the button is (a book has no Source or Preview; the
 * Library has none of them).
 *
 * Driven through debug_menu (--debug only): it does what opening the View menu does, then
 * clicks the item if it is enabled, as a pointer could. The menu popup itself is not drawn
 * on the hidden desktop, so no window appears and the popup's look is not checked here.
 *
 * Large document, two pages first.
 *
 *   RUN_APP_E2E=1 node tests/view-menu-app.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, profileFile } from './app-harness.mjs';
import { settledApp, sleep } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('over the 75 s budget'); process.exit(2); }, 75000);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}
function info(msg) { console.log('  ..   ' + msg); }

async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(60);
    }
    return null;
}

let app, editorPage;
// The host answers in the editor page, whichever surface is on screen. app.page follows the
// surface (a PDF has its own), so the editor page is kept from the launch.
async function menu(arg) {
    await editorPage.evaluate(() => { window.__tzMenu = undefined; });
    await editorPage.evaluate((a) => postMsg('debug_menu:' + a), arg);
    return until(() => editorPage.evaluate(() => window.__tzMenu), 3000);
}
const view = () => app.eval(() => currentViewState());
async function clickUntil(item, test, label) {
    const r = await menu('click:' + item);
    const v = await until(async () => { const s = await view(); return test(s) ? s : null; }, 4000);
    assert(r && r.clicked === 'yes' && !!v, label + ' (clicked ' + (r && r.clicked) + ', view ' + JSON.stringify(v || await view()) + ')');
    await sleep(150);   // view_state reaches the host
    return menu('state');
}
const ticks = (m) => ['mViewSource', 'mViewPreview', 'mViewReader', 'mLayoutScroll', 'mLayoutPage', 'mLayoutPages', 'mLayoutSpreads']
    .filter(n => m && m[n] && m[n].checked).join(' ');

try {
    const doc = profileFile('view-menu-large.md');
    fs.copyFileSync(path.join(__dirname, 'large-scroll-mixed.md'), doc);
    app = await launchApp({ file: doc });
    editorPage = app.page;
    await settledApp(app, 8000);
    const premise = await menu('state');
    assert(!!premise, 'debug_menu answers (' + JSON.stringify(premise) + ')');
    info('opened: ' + JSON.stringify(await view()) + '; ticks ' + ticks(premise));

    console.log('\n=== two pages, from the menu ===');
    let m = await clickUntil('mLayoutPages', s => s.columns === 2 && s.scroll === 'pagination', 'View > Layout > 2 Pages gives two pages');
    assert(ticks(m) === 'mViewPreview mLayoutPages', 'ticks show Preview, 2 Pages (' + ticks(m) + ')');
    assert(!m.mLayoutSpreads.enabled, 'two pages, scrolling, is a PDF\'s alone');
    m = await clickUntil('mLayoutScroll', s => s.columns === 1 && s.scroll === 'scroll', 'Scroll is one click from two pages');
    m = await clickUntil('mLayoutPages', s => s.columns === 2 && s.scroll === 'pagination', 'and two pages one click from Scroll');
    assert(m.menuViewLayout.enabled && m.mViewSource.enabled && m.mViewReader.enabled, 'everything is live on a Markdown file');
    assert(m.mGoToPage.enabled, 'Edit > Go to Page is live in pages');

    console.log('\n=== modes ===');
    m = await clickUntil('mViewSource', s => s.mode === 'source', 'View > Source gives Source');
    assert(m.mViewSource.checked && !m.mViewPreview.checked, 'Source is ticked (' + ticks(m) + ')');
    assert(ticks(m) === 'mViewSource mLayoutScroll' && m.mLayoutScroll.enabled && !m.mLayoutPage.enabled && !m.mLayoutPages.enabled, 'Source only scrolls (' + ticks(m) + ')');
    m = await clickUntil('mViewReader', s => s.mode === 'reader', 'View > Reader gives Reader');
    assert(m.mViewReader.checked && !m.mLayoutScroll.enabled && m.mLayoutPage.enabled && m.mLayoutPages.enabled, 'Reader is ticked, and is only ever in pages (' + ticks(m) + ')');
    m = await clickUntil('mViewPreview', s => s.mode === 'preview' && s.columns === 2, 'View > Preview gives Preview, in its two pages again');
    await clickUntil('mLayoutScroll', s => s.scroll === 'scroll', 'control: scrolling');
    await clickUntil('mViewReader', s => s.scroll === 'pagination', 'Reader is in pages');
    m = await clickUntil('mViewPreview', s => s.scroll === 'scroll', 'and Preview scrolls again after it');
    m = await clickUntil('mLayoutPage', s => s.columns === 1 && s.scroll === 'pagination', 'View > Layout > 1 Page gives one page');
    m = await clickUntil('mLayoutScroll', s => s.scroll === 'scroll', 'View > Layout > Scroll gives scrolling');
    assert(ticks(m) === 'mViewPreview mLayoutScroll', 'and the ticks follow (' + ticks(m) + ')');
    assert(!m.mGoToPage.enabled, 'Edit > Go to Page is greyed in Scroll, which has no pages');

    console.log('\n=== a book: no Source, no Preview ===');
    const books = fs.readdirSync(__dirname).filter(f => f.toLowerCase().endsWith('.epub'))
        .map(f => ({ f, size: fs.statSync(path.join(__dirname, f)).size })).sort((a, b) => a.size - b.size);
    await app.eval((p) => postMsg('open_file_path:' + p), path.join(__dirname, books[0].f));
    await until(() => app.eval(() => currentViewState().mode === 'reader' && typeof DocumentModel !== 'undefined' && DocumentModel.blocks.length > 50), 15000);
    await sleep(400);
    m = await menu('state');
    assert(m && m.tabs === 2, 'the book opened in a second tab (' + (m && m.tabs) + ')');
    assert(m && !m.mViewSource.enabled && !m.mViewPreview.enabled && m.mViewReader.enabled && m.mViewReader.checked,
        'Source and Preview are greyed, Reader ticked (' + JSON.stringify(m && { s: m.mViewSource, p: m.mViewPreview, r: m.mViewReader }) + ')');
    const refused = await menu('click:mViewSource');
    assert(refused && refused.clicked === 'disabled' && (await view()).mode === 'reader', 'a greyed Source cannot be chosen');

    console.log('\n=== Close Tab, and the Library ===');
    m = await menu('click:mCloseTab');
    await until(async () => (await menu('state')).tabs === 1, 4000);
    m = await menu('state');
    assert(m.tabs === 1, 'File > Close Tab closed the book (' + m.tabs + ' tab left)');
    await app.eval(() => postMsg('shortcut:library'));
    await until(async () => (await menu('state')).library, 6000);
    m = await menu('state');
    assert(m.library && !m.mViewSource.enabled && !m.mViewPreview.enabled && !m.mViewReader.enabled && !m.menuViewLayout.enabled && ticks(m) === '',
        'over the Library every view item is greyed and unticked');
    m = await menu('click:mCloseTab');
    await until(async () => !(await menu('state')).library, 4000);
    m = await menu('state');
    assert(!m.library && m.tabs === 1 && m.mViewPreview.enabled, 'File > Close Tab leaves the Library and keeps the document');

    console.log('\n=== a code file: Line Spacing is the whole height of a line ===');
    assert(m.mStepParagraphs.enabled, 'Paragraph Spacing is live on a document');
    const code = profileFile('view-menu.cs');
    fs.writeFileSync(code, 'using System;\n\n' + Array.from({ length: 60 }, (_, i) => 'int a' + i + ' = ' + i + ';').join('\n') + '\n');
    await app.eval((p) => postMsg('open_file_path:' + p), code);
    await until(async () => (await menu('state')).tabs === 2, 8000);
    const lines = await until(() => app.eval(() => {
        const l = [...document.querySelectorAll('#source-cm .cm-line')]; if (l.length < 10) return null;
        const t = l.map(x => x.getBoundingClientRect().top), fs = parseFloat(getComputedStyle(l[0]).fontSize);
        return { step: (t[9] - t[0]) / 9 / fs, set: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lh')) };
    }), 8000);
    assert(lines && Math.abs(lines.step - lines.set) < 0.02, 'a line of code is as tall as Line Spacing says (' + JSON.stringify(lines) + ')');
    m = await menu('state');
    assert(!m.mStepParagraphs.enabled && m.mStepLines.enabled, 'Paragraph Spacing is greyed there, Line Spacing live');
    await menu('click:mCloseTab');
    m = await until(async () => { const s = await menu('state'); return s.tabs === 1 && s.mStepParagraphs.enabled ? s : null; }, 4000);
    assert(!!m, 'and it is live again back on the document');

    console.log('\n=== a PDF: Go to page ===');
    await app.eval((p) => postMsg('open_file_path:' + p), path.join(__dirname, 'pdf-sample.pdf'));
    const pdf = await until(() => app.eval(() => window.tzPdfState && window.tzPdfState() && window.tzPdfState().pages ? window.tzPdfState() : null), 15000);
    assert(!!pdf && pdf.pages >= 3, 'the PDF opened (' + JSON.stringify(pdf && { pages: pdf.pages, page: pdf.page }) + ')');
    m = await until(async () => { const s = await menu('state'); return s && s.mGoToPage.enabled ? s : null; }, 3000) || await menu('state');
    const pdfTicks = 'mViewReader mLayoutScroll';
    m = await until(async () => { const s = await menu('state'); return ticks(s) === pdfTicks ? s : null; }, 3000) || await menu('state');
    assert(ticks(m) === pdfTicks && !m.mViewPreview.enabled && ['mLayoutScroll', 'mLayoutPage', 'mLayoutPages', 'mLayoutSpreads'].every(n => m[n].enabled), 'a PDF has all four layouts (' + ticks(m) + ')');
    for (const [item, want] of [['mLayoutSpreads', '2 scroll'], ['mLayoutPages', '2 pagination'], ['mLayoutPage', '1 pagination'], ['mLayoutScroll', '1 scroll']]) {
        await menu('click:' + item);
        const got = await until(() => app.eval((w) => { const s = window.tzPdfState(); return s.cols + ' ' + s.scroll === w; }, want), 3000);
        await sleep(150); m = await menu('state');
        assert(got && ticks(m) === 'mViewReader ' + item, item + ' lays the PDF out so (' + ticks(m) + ')');
    }

    console.log('\n=== the controls are right again after a tab or the Library that has none ===');
    const doc1 = 'mViewPreview mLayoutPages';
    const settled = async (want) => await until(async () => { m = await menu('state'); return ticks(m) === want; }, 4000);
    const openTab = (p) => editorPage.evaluate((f) => postMsg('open_file_path:' + f), p);
    await openTab(doc); await until(async () => (await menu('state')).mViewPreview.enabled, 5000); await menu('click:mLayoutPages');
    assert(await settled(doc1), 'control: the document is in two pages (' + ticks(m) + ')');
    for (const [name, there] of [['a picture', () => openTab(path.join(__dirname, 'native-sample.png'))], ['the PDF', () => openTab(path.join(__dirname, 'pdf-sample.pdf'))]]) {
        await there(); await sleep(1200); m = await menu('state');
        if (name === 'a picture') assert(!m.menuViewLayout.enabled && !m.mViewPreview.enabled, 'a picture has no layout');
        await openTab(doc);
        assert(await settled(doc1) && m.mViewSource.enabled && m.mLayoutScroll.enabled && !m.mLayoutSpreads.enabled, 'the document after ' + name + ' (' + ticks(m) + ')');
    }
    for (const [name, p, want] of [['the document', doc, doc1], ['the PDF', path.join(__dirname, 'pdf-sample.pdf'), pdfTicks]]) {
        await openTab(p); assert(await settled(want), 'control: ' + name + ' (' + ticks(m) + ')');
        for (let i = 0; i < 2; i++) { await editorPage.evaluate(() => postMsg('shortcut:library')); await sleep(900); }
        assert(await settled(want) && m.menuViewLayout.enabled, name + ' after the Library over it (' + ticks(m) + ')');
    }
    m = await menu('state');
    assert(m && m.mGoToPage.enabled, 'Edit > Go to Page is live on a PDF (' + JSON.stringify(m && { go: m.mGoToPage, edit: m.menuEdit, pages: m.mSavePdfPages }) + ')');
    const kb = (await app.surface()).keyboard;
    await kb.down('Control'); await kb.press('g'); await kb.up('Control');
    const open = await until(() => app.eval(() => { const g = document.getElementById('gotoModal'); return g && !g.hidden && document.activeElement === document.getElementById('gotoModalPage'); }), 3000);
    assert(!!open, 'Ctrl+G on a PDF opens the app\'s Go to page panel');
    await kb.type('3');
    await kb.press('Enter');
    const p3 = await until(() => app.eval(() => window.tzPdfState().page === 3), 3000);
    assert(!!p3, 'typing 3 and Enter shows page 3 (' + (await app.eval(() => window.tzPdfState().page)) + ')');
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close().catch(() => { });
    clearTimeout(hardStop);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'VIEW MENU FAILED' : 'VIEW MENU PASSED');
process.exit(failed ? 1 : 0);
