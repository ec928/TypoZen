/**
 * Fast Start (TypoZen_FastStart.cs), in the real app: closing TypoZen leaves a fresh copy waiting
 * unseen, the next launch shows that copy, and nothing it does while waiting touches the session.
 *
 * What it must never do: write the session (it has no tabs), stay when told to go, stay when the
 * setting is off, answer for another build, or leave a launch with nothing when it hangs.
 *
 *   RUN_APP_E2E=1 node tests/fast-start-app.mjs
 *
 * Its own profile and its own "starts with Windows" entry ("TypoZen (test)"), removed at the end.
 */
import { execFileSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer-core';
import { appDir, profileDir, profileFile, spawnOnHiddenDesktop, unloadWaiting, sleep } from './app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const ENV = { TYPOZEN_PROFILE_DIR: profileDir, TYPOZEN_FAST_START: '1', TYPOZEN_PERF: '1' };
let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}
const ps = (cmd) => execFileSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8' }).trim();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
async function until(fn, ms, every) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(every || 40);
    }
    return null;
}
const log = () => { try { return fs.readFileSync(profileFile('perf.log'), 'utf8'); } catch (e) { return ''; } };
const clearLog = () => { try { fs.rmSync(profileFile('perf.log'), { force: true }); } catch (e) { } };
const hash = (name) => { try { return crypto.createHash('sha1').update(fs.readFileSync(profileFile(name))).digest('hex'); } catch (e) { return ''; } };
const state = () => ['tabs_session.txt', 'settings.json', 'window_state.json', 'recent_files.json'].map(hash).join(' ');

/** Every TypoZen running, as {pid, cmd}. The suite starts with none, so all are its own. */
function running() {
    const s = ps("Get-CimInstance Win32_Process -Filter \"Name='TypoZen.exe'\" | ForEach-Object { \"$($_.ProcessId)|$($_.CommandLine)\" }");
    return s ? s.split(/\r?\n/).map(l => ({ pid: +l.split('|')[0], cmd: l.slice(l.indexOf('|') + 1) })) : [];
}
const launch = (args, env) => spawnOnHiddenDesktop(args, Object.assign({}, ENV, env)).pid;
function closeWindow(pid) {
    spawnOnHiddenDesktop(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        path.join(appDir, 'tools', 'Close-AppWindow.ps1'), '-ProcessId', String(pid)], {}, POWERSHELL);
}
const shown = () => until(() => /user sees their document/.test(log()), 20000, 10);
const settled = () => until(() => /waiting: settled/.test(log()), 25000);
/** The copy waiting, once it has settled. */
async function waitingCopy() {
    if (!await settled()) return null;
    const all = running();
    return all.length === 1 && /--waiting/.test(all[0].cmd) ? all[0].pid : null;
}

let browser = null;
async function page() {
    browser = await until(() => puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null }), 15000, 200);
    return until(async () => {
        for (const p of await browser.pages())
            if (await p.evaluate(() => typeof handleCommand === 'function' && !window.__tzPdfSurface)) return p;
    }, 10000, 100);
}
async function detach() { if (browser) { try { await browser.disconnect(); } catch (e) { } browser = null; } }
const textOf = (p) => p.evaluate(() => document.getElementById('editor').innerText.slice(0, 4000));

const A = profileFile('a.md'), B = profileFile('b.md');
fs.writeFileSync(A, '# Alpha document\n\nThe first file.\n');
const firstB = 'Bravo document';
fs.writeFileSync(B, '# ' + firstB + '\n\n' + fs.readFileSync(path.join(__dirname, 'large-scroll-mixed.md'), 'utf8'));

const hardStop = setTimeout(() => { console.error('over the 150 s budget'); process.exitCode = 2; finish(); }, 150000);
async function finish() {
    await detach();
    unloadWaiting();
    for (const p of running()) if (/typozen/i.test(p.cmd)) try { process.kill(p.pid); } catch (e) { }
    try { ps("Remove-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'TypoZen (test)' -ErrorAction SilentlyContinue"); } catch (e) { }
    clearTimeout(hardStop);
    process.exit(process.exitCode || (failed ? 1 : 0));
}
const runEntry = () => ps("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').'TypoZen (test)'");

try {
    unloadWaiting();
    if (running().length) { console.error('TypoZen is open: close it and run again.'); process.exit(2); }

    console.log('\n=== closing leaves a copy waiting ===');
    // An installed copy (its uninstaller is beside it) has the entry; this build must not take it.
    const theirs = profileFile('installed');
    fs.mkdirSync(theirs, { recursive: true });
    for (const n of ['TypoZen.exe', 'unins000.exe']) fs.writeFileSync(path.join(theirs, n), '');
    const entry = '"' + path.join(theirs, 'TypoZen.exe') + '" --waiting --sign-in';
    ps("Set-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'TypoZen (test)' -Value '" + entry + "'");
    let pid = launch(['--debug', A]);
    assert(await shown(), 'a normal start with a file');
    await sleep(1500);
    // Run on the installed copy itself (TYPOZEN_EXE), it is the one that should take it.
    const isInstalled = fs.existsSync(path.join(path.dirname(path.resolve(process.env.TYPOZEN_EXE || 'TypoZen.exe')), 'unins000.exe'));
    assert((runEntry() === entry) === !isInstalled, isInstalled ? 'the installed copy takes the start-with-Windows entry' : 'the start-with-Windows entry stays with the installed copy');
    fs.rmSync(path.join(theirs, 'unins000.exe'));
    closeWindow(pid);
    await until(() => !alive(pid), 10000);
    unloadWaiting();
    await until(() => !running().length, 5000, 200);
    clearLog();
    pid = launch(['--debug', A]);
    assert(await shown(), 'and once that is gone,');
    assert(!!await until(() => /TypoZen\.exe" --waiting --sign-in$/.test(runEntry()), 5000, 300), 'the entry that starts it with Windows is there');
    await sleep(400);
    clearLog();
    closeWindow(pid);
    assert(await until(() => !alive(pid), 10000), 'the window closes and its process ends');
    const before = state();
    let wait = await waitingCopy();
    assert(!!wait && wait !== pid, 'a new copy is waiting');
    assert(/suspended=True/.test(log()), 'its page is asleep');
    console.log('       ' + ps(`$i=${wait}; $k=@($i); $all=Get-CimInstance Win32_Process; for($n=0;$n -lt 4;$n++){ $k+=($all|?{$k -contains $_.ParentProcessId -and $k -notcontains $_.ProcessId}).ProcessId }; $q=Get-Process -Id ($k|select -Unique) -EA SilentlyContinue; 'memory while waiting: ' + [int](($q|measure WorkingSet64 -Sum).Sum/1MB) + ' MB in use, ' + [int](($q|measure PrivateMemorySize64 -Sum).Sum/1MB) + ' MB reserved, ' + @($q).Count + ' processes'`));

    console.log('\n=== opening a file shows it ===');
    clearLog();
    let t0 = Date.now();
    const l1 = launch(['--debug', B]);
    assert(await shown(), 'the file is on screen');
    console.log('       ' + (Date.now() - t0) + ' ms with the test\'s own launcher; ' + wakeTime());
    assert(await until(() => !alive(l1), 5000) && alive(wait) && running().length === 1, 'in the copy that waited; the launch itself is gone');
    let p = await page();
    assert(p && await until(async () => (await textOf(p)).includes(firstB), 5000), 'it is the file asked for');
    assert(await until(() => /a\.md/.test(fs.readFileSync(profileFile('tabs_session.txt'), 'utf8')), 3000), 'and the tab from last time is still in the session');
    await p.evaluate(() => { document.querySelector('#editor [contenteditable], #editor').focus(); });
    assert(await p.evaluate(() => document.visibilityState === 'visible' && !document.hidden && innerWidth > 300), 'the page is awake and has its size');
    await detach();

    console.log('\n=== opening it with no file ===');
    clearLog();
    closeWindow(wait);
    assert(await until(() => !alive(wait), 10000), 'closed again');
    const after = state();
    wait = await waitingCopy();
    assert(!!wait && state() === after, 'waiting again, and it has written nothing');
    launch(['--debug']);
    assert(await until(() => /session restore: done \(2 tabs\)/.test(log()), 10000), 'both tabs come back');
    p = await page();
    assert(p && await until(async () => (await textOf(p)).includes(firstB), 5000), 'on the one that was open');
    await detach();

    console.log('\n=== told to go ===');
    clearLog();
    closeWindow(wait);
    await until(() => !alive(wait), 10000);
    const saved = state();
    wait = await waitingCopy();
    launch(['--unload']);
    assert(await until(() => !alive(wait), 5000), '--unload ends it');
    assert(state() === saved && running().length === 0, 'with the session as it was, and nothing left');

    console.log('\n=== it does not answer ===');
    clearLog();
    launch(['--debug', '--waiting'], { TYPOZEN_FAST_START_HANG_MS: '60000' });
    wait = await waitingCopy();
    clearLog();
    launch(['--debug', A]);
    assert(await until(() => /user sees their document/.test(log()), 25000), 'the file opens all the same, in a normal start');
    assert(!alive(wait) && running().length === 1, 'and the copy that hung is gone');

    console.log('\n=== opened again before the new copy is ready ===');
    pid = running()[0].pid;
    clearLog();
    closeWindow(pid);
    await until(() => !alive(pid), 10000, 5);
    launch(['--debug', B]);
    assert(await shown(), 'the file opens');
    await until(() => running().length === 1, 5000, 200);
    assert(running().length === 1, 'in one TypoZen');

    console.log('\n=== another build asks ===');
    pid = running()[0].pid;
    clearLog();
    closeWindow(pid);
    await until(() => !alive(pid), 10000);
    wait = await waitingCopy();
    clearLog();
    pid = launch([A]);        // without --debug: not what this copy loaded
    assert(await shown() && alive(pid) && !alive(wait), 'the waiting copy leaves and the launch starts itself');

    console.log('\n=== switched off ===');
    closeWindow(pid);
    await until(() => !alive(pid), 10000);
    unloadWaiting();
    const s = JSON.parse(fs.readFileSync(profileFile('settings.json'), 'utf8'));
    assert(s.fastStart === true, 'it is on until somebody turns it off');
    s.fastStart = false;
    fs.writeFileSync(profileFile('settings.json'), JSON.stringify(s));
    clearLog();
    pid = launch(['--debug', A]);
    await shown();
    assert(!!await until(() => runEntry() === '', 5000, 300), 'nothing starts with Windows');
    closeWindow(pid);
    await until(() => !alive(pid), 10000);
    await sleep(1500);
    assert(running().length === 0, 'and closing leaves nothing behind');
    pid = launch(['--waiting', '--sign-in'], { TYPOZEN_FAST_START_WAIT_MS: '300' });
    assert(await until(() => !alive(pid), 5000), 'a start with Windows that was already on its way gives up');

    console.log('\n=== starting with Windows ===');
    s.fastStart = true;
    fs.writeFileSync(profileFile('settings.json'), JSON.stringify(s));
    clearLog();
    // The PC stopped with text unsaved; the copy that loads with Windows must leave it for the reader.
    const lost = profileFile('recovery');
    fs.mkdirSync(lost, { recursive: true });
    const lostFile = path.join(lost, '0123456789abcdef0123456789abcdef.recovery');
    fs.writeFileSync(lostFile, 'TZRECOVERY1\npath=' + A + '\nle=n\ntrail=n\nenc=\nmode=\ncols=0\nscroll=\nresume=0\n\n# Alpha document\n\nTyped before the power cut.\n');
    // It rightly does not load when memory is short (MemoryShort), and then there is nothing here to test.
    const [load, freeMB] = ps("$o=Get-CimInstance Win32_OperatingSystem; '{0} {1}' -f [int](100-100*$o.FreePhysicalMemory/$o.TotalVisibleMemorySize), [int]($o.FreePhysicalMemory/1024)").split(' ').map(Number);
    if (load >= 84 || freeMB < 1200) { console.log('  SKIP memory is ' + load + '% full: TypoZen does not wait in it'); throw 'skip'; }
    pid = launch(['--waiting', '--sign-in', '--debug'], { TYPOZEN_FAST_START_WAIT_MS: '1500' });
    assert(await waitingCopy() === pid, 'it loads and waits');
    const loadedAt = +(log().match(/(\d+) ms\s+WebView2 environment requested/) || [])[1];
    assert(loadedAt >= 1500, 'having held back first with nothing loaded (' + loadedAt + ' ms)');
    assert(fs.existsSync(lostFile), 'leaving unsaved text from a crash where it was');
    launch(['--debug']);
    assert(await until(() => /session restore: done/.test(log()), 10000) && alive(pid), 'and opening TypoZen shows it');
    p = await page();
    assert(p && await until(async () => (await textOf(p)).includes('Typed before the power cut.'), 8000), 'with that text back');
    await detach();
} catch (e) {
    if (e !== 'skip') failed++;
    if (e !== 'skip') console.error('stopped: ' + (e && e.stack || e));
}
/** From the moment the waiting copy was asked to the document, by its own clock. */
function wakeTime() {
    const at = (re) => { const m = log().match(new RegExp('(\\d+) ms\\s+' + re)); return m ? +m[1] : NaN; };
    const a = at('wake: asked');
    return 'from being asked: window ' + (at('wake: window up') - a) + ' ms, document ' + (at('requested file: load done') - a) + ' ms';
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'FAST START FAILED' : 'FAST START PASSED');
await finish();
