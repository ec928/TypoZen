/**
 * Settings (TypoZen_Settings.cs): every switch changes the saved setting and only that one, the
 * switch shows what is in use, the window behind keeps working, Privacy Mode locks the three it
 * overrides, and a restart shows what was set.
 *
 * Driven through debug_menu:settings (--debug only), which clicks the window's own switches. The
 * two buttons that open TypoZen's own dialogs are pressed; the two that open Windows' are not.
 *
 *   RUN_APP_E2E=1 node tests/settings-app.mjs
 *   TZ_SETTINGS_PNG=C:\some\settings.png   also draws the window to a picture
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
async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(60);
    }
    return null;
}

let app, page;
async function ask(arg) {
    await page.evaluate(() => { window.__tzMenu = undefined; });
    await page.evaluate((a) => postMsg('debug_menu:' + a), arg);
    const r = await until(() => page.evaluate(() => window.__tzMenu), 4000);
    if (r && r.failed) assert(false, arg + ' threw: ' + r.failed);
    return r || { rows: [] };
}
const row = (r, name) => r.rows.find(x => x.name === name) || {};
const STATE = 'typozen_window_state.json';
const stateFile = () => [profileFile(STATE), ...fs.readdirSync(path.dirname(profileFile('x'))).map(f => profileFile(f))]
    .find(f => { try { return /"wordPrintLayout"/.test(fs.readFileSync(f, 'utf8')); } catch (e) { return false; } });
const saved = () => {
    try {
        const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
        // Fast Start is with the other prefs in settings.json; the rest are in the window state.
        s.fastStart = !/"fastStart":false/.test(fs.readFileSync(profileFile('settings.json'), 'utf8'));
        return s;
    } catch (e) { return {}; }
};
async function open() {
    await ask('settings_open');
    return until(async () => { const r = await ask('settings'); return r.open && r.rows.length ? r : null; }, 6000);
}

const SWITCHES = [
    ['Autosave', 'autosave'], ['Remember unsaved documents', 'sessionBodies'], ['Keep a recent files list', 'recentFiles'],
    ['Fast Start', 'fastStart'], ['Status bar', 'statusBar'], ['Scrubber', 'scrubber'], ['Open the sidebar from the left edge', 'sidebarAutoHide'],
    ['PDF pages in theme colours', 'pdfThemeColours'], ['Read text in scanned PDF pages', 'pdfOcr'], ['Word documents in print layout', 'wordPrintLayout'],
];

try {
    const doc = profileFile('settings-large.md');
    fs.copyFileSync(path.join(__dirname, 'large-scroll-mixed.md'), doc);
    app = await launchApp({ file: doc, view: { mode: 'preview', scroll: 'pagination', columns: 2 } });
    page = app.page;
    await settledApp(app, 8000);

    console.log('\n=== every switch, there and back ===');
    let r = await open();
    assert(!!r && SWITCHES.every(([n]) => 'on' in row(r, n)) && r.rows.filter(x => 'on' in x).length === SWITCHES.length,
        'the window opens with its ' + SWITCHES.length + ' switches');
    const dict = row(r, 'Dictionary');
    assert(/WordNet/.test(dict.value) && dict.count >= 1, 'and the dictionary in use (' + dict.value + ')');
    assert(dict.last === 'Add your own...' && dict.count === 2, 'with adding your own last in its list');
    assert(!r.canMinimise, 'it has no minimise button: minimised, it would leave the main window locked');
    console.log('  ..   out of sight without scrolling: ' + Math.round(r.hidden) + ' px');
    for (const [how, opens] of [['arrow', 0], ['enter', 1], ['click', 2]]) {
        await ask('settings_dictionary_last:' + how);
        const back = await until(async () => { const v = await ask('settings'); return /WordNet/.test(row(v, 'Dictionary').value) && v; }, 2000);
        assert(back && back.folderOpens === opens, how + (how === 'arrow' ? ' on the closed list only passes over it' : ' opens the folder, once')
            + ', and the dictionary in use is still chosen');
    }
    if (process.env.TZ_SETTINGS_PNG) await ask('settings_render:' + process.env.TZ_SETTINGS_PNG);
    const start = {};
    for (const [name, key] of SWITCHES) {
        const was = row(await ask('settings'), name).on;
        start[key] = was;
        const before = saved();
        r = await ask('settings_press:' + name);
        const s = await until(() => { const v = saved(); return v[key] === !was ? v : null; }, 3000);
        const others = s ? SWITCHES.map(x => x[1]).filter(k => k !== key && k in before && before[k] !== s[k]) : [];
        assert(r.clicked === 'yes' && !!s && row(r, name).on === !was && !others.length,
            name + ': ' + was + ' -> ' + !was + ', saved' + (others.length ? ', but so did ' + others : ''));
        if (name === 'Status bar') assert(r.statusBar === !was, 'and the status bar went at once, behind the open window');
        r = await ask('settings_press:' + name);
        assert(row(r, name).on === was && !!(await until(() => saved()[key] === was, 3000)), '  and back');
    }

    console.log('\n=== its dialogs open over it ===');
    for (const name of ['Clear Stored Data', 'Open Extensions']) {
        await ask('settings_button:' + name);
        const title = name.replace('Open ', '');
        const up = await until(async () => (await ask('settings')).over.includes(title), 5000);
        const outside = await ask('settings_click_outside');
        await sleep(150);
        assert(outside.clicked === 'left' && (await ask('settings')).open, 'a click outside does not close Settings under ' + title);
        await ask('settings_child_close');
        const back = await until(async () => { const v = await ask('settings'); return v.open && !v.over.length; }, 3000);
        assert(!!up && !!back, title + ' opens over Settings, and closing it leaves Settings open');
    }

    console.log('\n=== Privacy Mode ===');
    const locked = ['Autosave', 'Remember unsaved documents', 'Keep a recent files list'];
    await ask('settings_press:Autosave');
    const wanted = saved().autosave;
    await ask('settings_close');
    await ask('click:mPrivacyMode');
    r = await open();
    assert(locked.every(n => row(r, n).locked && !row(r, n).on), 'the three it overrides are off and locked');
    assert(SWITCHES.filter(([n]) => !locked.includes(n)).every(([n]) => !row(r, n).locked), 'the others are not');
    assert((await ask('settings_press:Autosave')).clicked === 'locked', 'a locked one cannot be switched');
    await ask('settings_close');
    await ask('click:mPrivacyMode');
    r = await open();
    assert(row(r, 'Autosave').on === wanted && !row(r, 'Autosave').locked, 'after it, Autosave is as it was (' + row(r, 'Autosave').on + ')');

    console.log('\n=== after a restart ===');
    await ask('settings_press:PDF pages in theme colours');
    await ask('settings_esc');
    assert(!(await ask('settings')).open, 'Esc closes it');
    r = await open();
    const outside = await ask('settings_click_outside');
    assert(!!r && outside.clicked === 'taken' && !!(await until(async () => !(await ask('settings')).open, 2000)), 'so does a click outside it (' + outside.clicked + ')');
    await app.close();
    app = await launchApp({ file: doc });
    page = app.page;
    await settledApp(app, 8000);
    r = await open();
    assert(row(r, 'Autosave').on === wanted && row(r, 'PDF pages in theme colours').on === !start.pdfThemeColours,
        'both changes are there (' + row(r, 'Autosave').on + ', ' + row(r, 'PDF pages in theme colours').on + ')');
    await ask('settings_close');
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close().catch(() => { });
    clearTimeout(hardStop);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'SETTINGS FAILED' : 'SETTINGS PASSED');
process.exit(failed ? 1 : 0);
