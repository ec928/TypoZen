/**
 * settings.json and window_state.json, read and written by the app's own code: what an older
 * TypoZen wrote comes back unchanged, a damaged value cannot name a step that does not exist,
 * and a copy of a document left in the file by an old version is dropped, quickly.
 *
 *   node tests/settings-file-selftest.mjs                       (needs a built exe)
 *   node tests/settings-file-selftest.mjs settings.json window_state.json    any two files, only read
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { appDir } from './engine-source.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tz-settings-'));
const read = (settings, window) => {
    const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(appDir, 'tests/settings-file.ps1'),
        '-Exe', process.env.TYPOZEN_EXE || path.join(appDir, 'TypoZen.exe'), '-Settings', settings, '-Window', window], { encoding: 'utf8', maxBuffer: 1e8 });
    return Object.fromEntries(out.trim().split(/\r?\n/).map(l => { const i = l.indexOf('='); return [l.slice(0, i), JSON.parse(l.slice(i + 1))]; }));
};
let failed = 0;
const same = (what, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    console.log((ok ? '  OK   ' : '  FAIL ') + what + (ok ? '' : ': ' + JSON.stringify(got) + ', expected ' + JSON.stringify(want)));
    if (!ok) failed++;
};
const kept = (what, now, was) => { for (const k in was) if (k in now) same(what + " " + k, typeof now[k] === "number" ? +was[k] : was[k], now[k]); };

if (process.argv[2]) {
    const [a, b] = process.argv.slice(2, 4).map(f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')));
    const now = read(process.argv[2], process.argv[3]);
    kept('settings', now.settings, a); kept('window', now.window, b);
    console.log('  not kept: ' + [...Object.keys(a).filter(k => !(k in now.settings)), ...Object.keys(b).filter(k => !(k in now.window))].join(', '));
} else {
    const was = {
        themeIndex: 3, themeName: 'My "own" \\ théme', margin: 'wide', lineSpacing: 2, justified: true, themeName_code: 'Nord', wordWrap_code: true,
        columns_epub: 1, fontSize_pdf: 0, mode: 'source', sidebarCollapsed: false, lastFilePath: 'C:\\a [b], {c}\\d.md', searchHistory: ['a "b"', 'c, d', 'e]'],
        lastSearchQuery: 'x: "y"', sidebarTab: 'marks', ttsVoiceId: 'k', fastStart: false, libraryFolder: 'D:\\Books', libraryTheme: 'Nord'
    };
    const bad = { paraSpacing: 9, fontSize: -4, margin_code: 'huge', ttsSpeed: '1.25', sidebarTab_x: 1 };
    const place = { state: 'Maximized', width: 900.5, height: 700, left: -8, top: 0, zoom: 1.2, chrome: 'typing', wordWrap: true, statusBar: false, privacyMode: true,
        w2: 1400, h2: 800, l2: 10, t2: 20, fontType: 3, fontFamily: 'Iosevka', dictionary: 'big', recentFiles: false, wordPrintLayout: false, encodingWarn: true };
    const f = path.join(dir, 'settings.json'), g = path.join(dir, 'window_state.json');
    // The old document copy holds text that looks like settings, and is long.
    fs.writeFileSync(f, JSON.stringify({ ...was, ...bad, lastContent: '"themeName":"wrong", "mode":"reader"\n'.repeat(1e5) }, null, 1));
    fs.writeFileSync(g, JSON.stringify(place));
    const now = read(f, g);
    kept('settings', now.settings, was); kept('window', now.window, place);
    same('steps stay in range', [now.settings.paraSpacing, now.settings.fontSize, now.settings.margin_code], [3, 0, 'narrow']);
    same('a speed saved as text', now.settings.ttsSpeed, 1.25);
    same('no document text, no names nobody knows', ['lastContent' in now.settings, 'encodingWarn' in now.window], [false, false]);
    same('4 MB of it read in under half a second', now.ms < 500 || now.ms, true);
    same('a cast of 3 MB is read', now.big, 3000000);
    same('a new install', [now.fresh.sidebarCollapsed, now.fresh.fastStart, now.fresh.justified, now.fresh.justified_epub, now.fresh.columns_epub, now.fresh.wordWrap_code,
        now.freshWindow.sessionBodies, now.freshWindow.recentFiles, now.freshWindow.zoom, now.freshWindow.chrome], [true, true, false, true, 2, false, false, true, 1, 'always']);
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? 'SETTINGS FILE SELFTEST FAILED' : 'SETTINGS FILE SELFTEST PASSED');
process.exit(failed ? 1 : 0);
