/**
 * The menu bar: what File and View hold and in what order, that View's rows say what each thing
 * is set to and really change the page, and that what does not apply is greyed.
 *
 * Driven through debug_menu:bar_ (--debug only), which clicks the menu's own items and buttons.
 * On the hidden desktop Windows lets no menu stay open, so the checks that one does are skipped
 * there, and said so. When nobody is at the machine, TYPOZEN_HIDDEN_DESKTOP=0 runs them in a window.
 *
 * Large document, two pages first. View > Mode and Layout have view-menu-app.mjs.
 *
 *   RUN_APP_E2E=1 node tests/menu-bar-app.mjs
 *   TZ_MENU_PNG=C:\some\dir   also draws the View and File menus and the window there
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, profileFile } from './app-harness.mjs';
import { settledApp, sleep } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('over the 90 s budget'); process.exit(2); }, 90000);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PNG = process.env.TZ_MENU_PNG;
const REAL = process.env.TYPOZEN_HIDDEN_DESKTOP === '0';
let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}
function real(cond, msg) { if (REAL) assert(cond, msg); else console.log('  --   needs a window: ' + msg); }
async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(60);
    }
    return null;
}

let app, page;
async function menu(arg) {
    await page.evaluate(() => { window.__tzMenu = undefined; });
    await page.evaluate((a) => postMsg('debug_menu:' + a), arg);
    const r = await until(() => page.evaluate(() => window.__tzMenu), 4000);
    if (r && r.failed) assert(false, arg + ' threw: ' + r.failed);
    return r || { rows: [] };
}
const browse = (what, png) => menu('bar_browse:' + what + (PNG && png ? '|' + path.join(PNG, png) : ''));
const names = (r) => r.rows.map(x => x.name).join(' | ');
const row = (r, name) => r.rows.find(x => x.name === name) || {};
// What the page really shows: the first ordinary paragraph on screen.
const look = () => page.evaluate(() => {
    const p = [...document.querySelectorAll('#editor .block')].find(b => (b.innerText || '').length > 60 && !b.querySelector('table,pre,code,h1,h2,h3'));
    const s = getComputedStyle(p);
    return { size: parseFloat(s.fontSize), line: parseFloat(s.lineHeight) / parseFloat(s.fontSize), family: s.fontFamily, align: s.textAlign, width: p.getBoundingClientRect().width };
});
async function press(name, changed, label) {
    const before = await look();
    const r = await menu('bar_press:' + name);
    const after = await until(async () => { const l = await look(); return changed(before, l) ? l : null; }, 4000);
    assert(r.clicked === 'yes' && !!after, label + ' (clicked ' + r.clicked + ')');
    return r;
}

try {
    const doc = profileFile('menu-bar-large.md');
    fs.copyFileSync(path.join(__dirname, 'large-scroll-mixed.md'), doc);
    app = await launchApp({ file: doc, view: { mode: 'preview', scroll: 'pagination', columns: 2 } });
    page = app.page;
    await settledApp(app, 8000);
    if (PNG) { await page.evaluate((f) => postMsg('debug_capture:' + f), path.join(PNG, 'window.png')); await sleep(900); }

    console.log('\n=== File ===');
    let r = await browse('File', 'file.png');
    assert(names(r) === 'New | Open... | Open in Default App | Open Recent | Save | Save As... | Close Tab | Read Aloud | Export / Print | Privacy Mode | Settings... | Exit',
        'File (' + names(r) + ')');
    assert(row(r, 'Read Aloud').value === 'George', 'Read Aloud names the voice (' + row(r, 'Read Aloud').value + ')');
    r = await browse('File>Export / Print');
    assert(names(r) === 'Print or Save as PDF... | Save as HTML... | Save Pages as Images... | Save All Images in PDF...' && r.rows[1].enabled && !r.rows[2].enabled, 'Export / Print, greyed where it does not apply (' + names(r) + ')');
    await menu('bar_close');
    await menu('click:mSettings');
    assert(!!await until(async () => (await menu('bar_state')).settings, 4000), 'File > Settings opens Settings');
    await menu('settings_close');
    await until(async () => !(await menu('bar_state')).settings, 4000);

    console.log('\n=== File > Read Aloud ===');
    r = await browse('File>Read Aloud');
    assert(names(r).startsWith('Start Reading | ') && names(r).includes('Voice Sampler') && names(r).includes('Speed'), 'starts reading, its voices and speed (' + names(r) + ')');
    // The page's own reading is stood in for: this checks the menu, without a voice speaking.
    await page.evaluate(() => { window.__read = 0; window.speakSelection = () => { window.__read++; postMsg('host_tts_transport:playing'); }; });
    await menu('click:mReadAloud');
    r = await until(async () => { const s = await browse('File>Read Aloud'); return /^Stop Reading/.test(names(s)) ? s : null; }, 4000);
    assert(await page.evaluate(() => window.__read) === 1 && !!r, 'Start Reading reads, and becomes Stop Reading');
    await page.evaluate(() => postMsg('host_tts_transport:idle'));
    r = await until(async () => { const s = await browse('File>Read Aloud'); return /^Start Reading/.test(names(s)) ? s : null; }, 4000);
    assert(!!r, 'and Start Reading again when it stops');

    console.log('\n=== Edit > Back to Where You Were ===');
    const backItem = async (want) => !!await until(async () => { const x = row(await browse('Edit'), 'Back to Where You Were'); return x.enabled === want; }, 4000);
    assert(await backItem(false), 'greyed with nowhere to go back to');
    await page.evaluate(() => { captureReturnJump(); goToReadingBlock(2000); });
    assert(await backItem(true), 'live after a jump');
    await menu('click:mReturnJump');
    assert(await backItem(false), 'used once, greyed again');

    console.log('\n=== View: two pages, a long file ===');
    r = await browse('View', 'view.png');
    assert(names(r) === 'Library | Mode | Layout | Zoom | Theme | Font | Text Size: Normal | Line Spacing: Normal | Paragraph Spacing: Normal | Margins: Narrow | Justified | Word Wrap'
        + ' | Sidebar | ZenMode | Fullscreen | Focus Mode | Typewriter Scrolling | Reset View Settings', 'View, in its groups (' + names(r) + ')');
    const values = ['Mode', 'Layout', 'Zoom', 'Theme', 'Font'].map(n => row(r, n).value).join(' | ');
    assert(values === 'Preview | 2 Columns, Pages | 100% | Gruvbox | Theme', 'with what each is set to (' + values + ')');
    assert(/^Voice: George \(Windows\)$/.test(r.voice), 'the status bar names the same voice (' + r.voice + ')');
    assert(row(r, 'Word Wrap').enabled === false, 'Word Wrap is greyed in Pages, where it does nothing');
    assert(names(await browse('View>Mode')) === 'Source | Preview | Reader', 'Mode picks one of three');
    assert(names(await browse('View>Theme')) === '(themes)', 'Theme holds the theme panel');

    console.log('\n=== the rows change the page ===');
    r = await press('More text size', (a, b) => b.size > a.size, 'Text Size + makes the text larger');
    real(r.openMenu === 'View', 'and the menu stays open');
    await press('More text size', (a, b) => b.size > a.size, 'and again');
    r = await menu('bar_press:More text size');
    assert(r.clicked === 'disabled', 'at the largest, + is off (' + r.clicked + ')');
    await press('More line spacing', (a, b) => b.line > a.line, 'Line Spacing + opens the lines up');
    await press('Less line spacing', (a, b) => b.line < a.line, 'Line Spacing - closes them again');
    await press('More margins', (a, b) => b.width < a.width, 'Margins + narrows the text');
    await press('Justified', (a, b) => b.align === 'justify' && a.align !== 'justify', 'Justified justifies');
    await press('Serif', (a, b) => /Georgia/.test(b.family) && !/Georgia/.test(a.family), 'Font > Serif');
    await menu('bar_press:Zoom In');
    r = await browse('View');
    assert(!!row(r, 'Text Size: X large').name && !!row(r, 'Margins: Regular').name && row(r, 'Font').value === 'Serif' && row(r, 'Zoom').value === '110%' && row(r, 'Justified').checked,
        'and the menu says so (' + names(r) + ')');
    await menu('bar_press:Reset Zoom');

    console.log('\n=== reset ===');
    await menu('bar_press:Reset View Settings');
    r = await until(async () => { const s = await browse('View'); return names(s).includes('Text Size: Normal') ? s : null; }, 5000);
    assert(!!r && names(r).includes('Margins: Narrow') && row(r, 'Font').value === 'Theme' && !row(r, 'Justified').checked, 'everything is back, margins included (' + (r && names(r)) + ')');
    await menu('bar_close');

    console.log('\n=== ZenMode: Alt+V brings the menu, theme with it ===');
    if (!(await menu('bar_state')).zen) await menu('click:mChromeAutoHide');
    await page.evaluate(() => postMsg('typing'));
    assert(!!await until(async () => (await menu('bar_state')).chromeHidden, 4000), 'the menus are out of the way');
    await page.bringToFront().catch(() => { });
    await page.keyboard.down('Alt'); await page.keyboard.press('v'); await page.keyboard.up('Alt');
    r = await until(async () => { const s = await menu('bar_state'); return !s.chromeHidden ? s : null; }, 4000);
    assert(!!r, 'Alt+V brings them back');
    real(r && r.openMenu === 'View', 'with View open');
    await menu('bar_close');
    await menu('click:mChromeAutoHide');
    await page.keyboard.press('F12');
    r = await until(async () => { const s = await menu('bar_state'); return s.zen && s.chromeHidden ? s : null; }, 4000);
    assert(!!r, 'F12 turns ZenMode on, and hides everything at once');
    await page.keyboard.press('F12');
    r = await until(async () => { const s = await menu('bar_state'); return !s.zen && !s.chromeHidden ? s : null; }, 4000);
    assert(!!r, 'and F12 turns it off');

    console.log('\n=== the Library ===');
    await page.keyboard.down('Control'); await page.keyboard.press('KeyL'); await page.keyboard.up('Control');
    await until(async () => (await menu('state')).library, 8000);
    r = await browse('View');
    assert(['Mode', 'Layout', 'Font', 'Text Size: Normal', 'Margins: Narrow'].every(n => row(r, n).enabled === false), 'what the Library ignores is greyed');
    await menu('bar_close');
    const lib = (await app.browser.pages()).find(p => /library\.html/.test(p.url()));
    await lib.keyboard.press('F12');
    assert(!!await until(async () => { const s = await menu('bar_state'); return s.zen && s.chromeHidden; }, 4000), 'F12 turns ZenMode on there too');
    await lib.keyboard.press('F12');
    assert(!!await until(async () => !(await menu('bar_state')).zen, 4000), 'and off');

    console.log('\n=== a PDF ===');
    await app.close();
    app = await launchApp({ file: 'tests/pdf-sample.pdf', settleMs: 5000 });
    // The answer goes to the editor's page, which stays alive behind the PDF.
    const pages = await app.browser.pages();
    await app.page.evaluate(() => postMsg('debug_menu:bar_browse:View'));
    r = await until(async () => { for (const p of pages) { const v = await p.evaluate(() => window.__tzMenu).catch(() => null); if (v) return v; } }, 5000) || { rows: [] };
    assert(['Font', 'Text Size: Normal', 'Margins: Narrow', 'Justified'].every(n => row(r, n).enabled === false) && row(r, 'Zoom').enabled && /%/.test(row(r, 'Zoom').value),
        'what a PDF ignores is greyed, not its zoom (' + row(r, 'Zoom').value + ')');
    const state = async () => {
        for (const p of pages) await p.evaluate(() => { window.__tzMenu = undefined; }).catch(() => { });
        await app.page.evaluate(() => postMsg('debug_menu:bar_state'));
        return until(async () => { for (const p of pages) { const v = await p.evaluate(() => window.__tzMenu).catch(() => null); if (v) return v; } }, 3000);
    };
    await app.page.evaluate(() => postMsg('debug_menu:bar_close'));
    let pdf = null;
    for (const p of pages) if (await p.evaluate(() => !!window.tzPdfActive).catch(() => false)) pdf = p;
    await pdf.keyboard.press('F12');
    assert(!!await until(async () => { const s = await state(); return s && s.zen && s.chromeHidden; }, 6000), 'F12 turns ZenMode on over a PDF');
    await pdf.keyboard.press('F12');
    assert(!!await until(async () => { const s = await state(); return s && !s.zen; }, 6000), 'and off');
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close().catch(() => { });
    clearTimeout(hardStop);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'MENU BAR FAILED' : 'MENU BAR PASSED');
process.exit(failed ? 1 : 0);
