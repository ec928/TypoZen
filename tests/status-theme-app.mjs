/**
 * The status bar fits the window whatever is open and however narrow it is, and a theme chosen on
 * any kind of tab is still there after other tabs (both Ed, 2026-12-23: in one column the zoom and
 * the theme were pushed off the right; a PDF's theme was back to the default after a tab switch).
 *
 *   RUN_APP_E2E=1 node tests/status-theme-app.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, profileFile } from './app-harness.mjs';
import { sleep } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('STATUS THEME SKIPPED (set RUN_APP_E2E=1)'); process.exit(0); }
const here = path.dirname(fileURLToPath(import.meta.url));
const DOC = profileFile('Prep - a portfolio manager interview with a long name (21 December).md');
const CODE = profileFile('a-script-with-quite-a-long-file-name-too.ps1');
const PDF = path.join(here, 'pdf-sample.pdf'), BOOK = path.join(here, 'alices-adventures-in-wonderland3.epub');
const hardStop = setTimeout(() => { console.error('over the 100 s budget'); process.exit(2); }, 100000);

let passed = 0, failed = 0;
function ok(cond, msg, detail) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg + '  ' + JSON.stringify(detail)); }
}
fs.writeFileSync(DOC, '# Job specification (from an email with a long subject, 15 December 2026, 10:35)\n\n'
    + 'The Portfolio Manager is responsible for leading a team.\n\n'.repeat(1500), 'utf8');
fs.writeFileSync(CODE, 'Write-Host "one"\n'.repeat(400), 'utf8');

let app, editor;
/** Ask the menu bar; the answer lands in the editor's page. */
async function bar(what) {
    await editor.evaluate((w) => { window.__tzMenu = null; postMsg('debug_menu:' + w); }, what);
    const end = Date.now() + 5000;
    while (Date.now() < end) { const v = await editor.evaluate(() => window.__tzMenu); if (v) return v; await sleep(50); }
    throw new Error('no answer to ' + what);
}
const show = async (file, wait) => { await app.eval((p) => postMsg('open_file_path:' + p), file); await sleep(wait || 1500); };
const words = (v) => v.status.map(s => s.name.replace('lbl', '') + ' ' + s.left + '-' + s.right).join(', ');
/** Nothing past the bar's end, nothing over its neighbour, and the ends always there. */
function fits(v) {
    const by = [...v.status].sort((a, b) => a.left - b.left), wrong = [];
    for (let i = 0; i < by.length; i++) {
        if (by[i].right > v.barWidth - 11) wrong.push(by[i].name + ' ends at ' + by[i].right + ' of ' + v.barWidth);
        if (i && by[i].left < by[i - 1].right - 0.5) wrong.push(by[i].name + ' over ' + by[i - 1].name);
    }
    for (const n of ['lblFilePath', 'lblZoom', 'lblThemeName']) {
        const s = by.find(x => x.name === n);
        if (!s) wrong.push(n + ' missing');
        else if (n !== 'lblFilePath' && s.right - s.left < s.whole - 1) wrong.push(n + ' cut');
    }
    return wrong;
}

const TABS = [['document', DOC], ['code', CODE], ['book', BOOK, 3000], ['PDF', PDF, 2500]];
try {
    app = await launchApp({ file: DOC, settleMs: 6000 });
    editor = app.page;

    for (const [name, file, wait] of TABS) {
        console.log('\n=== status bar: ' + name + ' ===');
        await show(file, wait);
        let last = '';
        for (const w of [1300, 786, 640, 520, 1300]) {
            await bar('bar_width:' + w);
            await sleep(250);
            const v = await bar('bar_state');
            const wrong = fits(v);
            if (v.rowEnd > v.barWidth) wrong.push('the Scroll / Pages buttons end at ' + v.rowEnd);
            ok(!wrong.length, w + ' wide: all of it on screen', { wrong, bar: words(v) });
            last = words(v);
            if (w === 786) console.log('       ' + v.status.map(s => s.text + (s.right - s.left < s.whole - 1 ? ' [cut]' : '')).join(' | '));
        }
        const back = await bar('bar_state');
        const cut = back.status.filter(s => s.name === 'lblWordCount' || s.name === 'lblVoice');
        ok(cut.length === 2 && cut.every(s => s.right - s.left >= s.whole - 1), 'wide again, everything is back', last);
    }

    console.log('\n=== the counts are the tab on screen\'s own ===');
    await show(PDF, 2500);
    const pdfPage = app.page;
    const texts = (v) => Object.fromEntries(v.status.map(s => [s.name, s.text]));
    let t = texts(await bar('bar_state'));
    ok(t.lblFilePath === 'pdf-sample.pdf' && /^Page 1 of 3$/.test(t.lblLineCount), 'control: a PDF shows its own', t);
    await show(DOC);
    await editor.evaluate(() => handleCommand('view_set:mode:source'));
    await sleep(700);
    await editor.evaluate(() => { sourceEditor.setRangeText('Edited ', 0, 0, 'end'); sourceEditor.dispatchEvent(new Event('input', { bubbles: true })); });
    await sleep(900);
    const before = texts(await bar('bar_state'));
    ok(before.lblStatus !== 'Saved', 'control: the document is edited', before);
    await pdfPage.evaluate(() => { postMsg('stats:577755,3034556,2888,false,1347,1,0,0,pdf'); postMsg('chapter:-1\tA chapter of the PDF'); });
    await sleep(300);
    t = texts(await bar('bar_state'));
    ok(t.lblWordCount === before.lblWordCount && t.lblLineCount === before.lblLineCount && !/PDF/.test(t.lblChapter || ''), 'a PDF counted late leaves the document\'s counts alone', t);
    ok(t.lblStatus === before.lblStatus, 'and does not mark its unsaved changes as saved', [before.lblStatus, t.lblStatus]);
    await app.eval(() => postMsg('save_shortcut'));
    await editor.evaluate(() => handleCommand('view_set:mode:preview'));
    await sleep(600);

    console.log('\n=== a theme chosen on each kind of tab ===');
    const PICK = { document: 'Nord', code: 'Gruvbox', book: 'Tokyo Night', PDF: 'Nord' };
    for (const [name, file, wait] of TABS) {
        await show(file, wait);
        // Then straight to another tab, before anything the page saves in its own time.
        await bar('bar_theme:' + PICK[name]);
        const v = await bar('bar_state');
        ok(v.theme === PICK[name], name + ': ' + PICK[name] + ' is on', v.theme);
    }
    await show(PDF, 2500);
    await app.eval(() => { if (document.getElementById('sidebar').classList.contains('collapsed')) handleCommand('toggle_sidebar'); });
    await sleep(500);
    ok((await bar('bar_state')).sidebar === true, 'control: the PDF\'s sidebar is open and its button lit');
    for (const [name, file, wait] of TABS) {
        await show(file, wait);
        const v = await bar('bar_state');
        const open = await app.eval(() => !document.getElementById('sidebar').classList.contains('collapsed'));
        ok(v.sidebar === open, name + ': the sidebar button says what its sidebar is', [v.sidebar, open]);
        ok(v.theme === PICK[name] && v.status.some(s => s.text === 'Theme: ' + PICK[name]), name + ' after the other tabs is still in ' + PICK[name], v.theme);
    }
    await show(path.join(here, 'native-sample.png'), 2500);
    let v = await bar('bar_state');
    ok(v.theme === PICK.document && v.status.some(s => s.text === 'Image'), 'an image, opened after a PDF, is in the documents\' theme', [v.theme, words(v)]);
    for (let i = 0; i < 2; i++) { await bar('click:mLibrary'); await sleep(1500); }
    v = await bar('bar_state');
    ok(v.theme === PICK.document && v.status.some(s => s.text === 'Image'), 'and back from the Library it still says what it is', [v.theme, words(v)]);
    const s = JSON.parse(fs.readFileSync(profileFile('settings.json'), 'utf8'));
    ok(s.themeName === 'Nord' && s.themeName_code === 'Gruvbox' && s.themeName_epub === 'Tokyo Night' && s.themeName_pdf === 'Nord', 'and each is saved for next time',
        [s.themeName, s.themeName_code, s.themeName_epub, s.themeName_pdf]);
} catch (e) {
    failed++;
    console.error('  FAIL stopped: ' + (e.stack || e.message));
} finally {
    if (app) await app.close();
    clearTimeout(hardStop);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'STATUS THEME FAILED' : 'STATUS THEME PASSED');
process.exit(failed ? 1 : 0);