/**
 * Every build gets this, and it has an aggressive budget: 25 seconds, and going over IS a
 * failure. Checks that have earned their place, all at once:
 *
 *   - the built exe says the version the source says
 *   - one-path: no job done in a second place, no code copied (docs/for-agents.md, "Reuse first")
 *   - real-files-roundtrip: every line of every Markdown and text file in the development
 *     folder through the save logic
 *   - real-files-properties, quick: whole files, Read Aloud, nothing in a file can run
 *   - key-smoke: the keys that have done the most damage, pressed for real
 *   - core-smoke-app, quick: the real app opens a book, then a large document is edited in 2 pages and saved
 *
 * Runs from Build_TypoZen_NoTest.ps1, from tools/hooks/pre-commit when AppVersion changes, and
 * from Build-Installer. It runs on a hidden desktop, so no window appears. The app
 * check is skipped, loudly, while a TypoZen is open: the app is single-instance, and a test must
 * never close someone's editor.
 *
 *   node tests/version-smoke.mjs
 */
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { faultWatchEnv, resolveChromePath } from './fault-watch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..');
const BUDGET_MS = 25000;
const started = Date.now();
const secs = (ms) => (ms / 1000).toFixed(1) + 's';

// On battery Windows runs a program with no window at a third of the speed (Full-Speed.ps1).
if (!process.env.TYPOZEN_FULL_SPEED) {
    spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'tools', 'Full-Speed.ps1'),
        '-RootPid', String(process.pid)], { stdio: 'ignore', windowsHide: true }).unref();
}

const src = fs.readFileSync(path.join(repo, 'TypoZen_App.cs'), 'utf8').match(/AppVersion = "([\d.]+)"/);
const wanted = src ? src[1] : '?';
const exePath = process.env.TYPOZEN_EXE || path.join(repo, 'TypoZen.exe');
const built = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exePath}').VersionInfo.FileVersion`], { encoding: 'utf8' }).stdout.trim();
let failed = [];
if (built.indexOf(wanted) !== 0) failed.push(`the exe is ${built || 'missing'}, the source says ${wanted}: build it first`);
else console.log(`  OK   ${secs(Date.now() - started)}  exe is ${wanted}`);

// A copy waiting unseen (Fast Start) is not an open TypoZen: it is asked to go.
spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('../tools/Unload-Waiting.ps1', import.meta.url))]);
const open = spawnSync('tasklist', ['/FI', 'IMAGENAME eq TypoZen.exe', '/NH'], { encoding: 'utf8' }).stdout.indexOf('TypoZen.exe') >= 0;
const jobs = [
    ['one-path-selftest.mjs', {}],
    ['real-files-roundtrip-browser.mjs', {}],
    ['real-files-properties-browser.mjs', { PROPERTIES_QUICK: '1' }],
    ['key-smoke-browser.mjs', {}],
];
if (open) console.log('  SKIP core-smoke-app: a TypoZen is open. THE REAL APP WAS NOT TESTED.');
else jobs.push(['core-smoke-app.mjs', { RUN_APP_E2E: '1', SMOKE_QUICK: '1' }]);

// The app a check started is on a hidden desktop, outside the check's process tree, so killing
// the check does not end it. The harness records its pid in the check's throwaway profile. Only
// that pid: a TypoZen someone has open is never touched. Returns the pid ended, if any.
function endAppOf(checkPid) {
    const dir = path.join(os.tmpdir(), 'typozen-e2e-' + checkPid);
    let ended = null;
    try {
        const app = fs.readFileSync(path.join(dir, 'app.pid'), 'utf8').trim();
        const alive = app && spawnSync('tasklist', ['/FI', 'PID eq ' + app, '/NH'], { encoding: 'utf8' }).stdout.indexOf(app) >= 0;
        if (alive) { spawnSync('taskkill', ['/PID', app, '/T', '/F'], { stdio: 'ignore' }); ended = app; }
    } catch (e) {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    return ended;
}

// A check killed while its app was still starting never wrote that pid, and the app came up after
// it: every app suite then refused to run (2026-12-25). So, after a try cut short: a TypoZen.exe
// of this folder's, started with --debug since the try began. No one opens one that way.
function endLateApps(since) {
    const exe = path.join(repo, 'TypoZen.exe').replace(/'/g, "''");
    spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Milliseconds 1500; '
        + "Get-CimInstance Win32_Process -Filter \"Name='TypoZen.exe'\" | Where-Object { $_.ExecutablePath -eq '" + exe
        + "' -and $_.CommandLine -match ' --debug ' -and $_.CreationDate -ge [DateTimeOffset]::FromUnixTimeMilliseconds(" + since
        + ").LocalDateTime } | ForEach-Object { taskkill /PID $_.ProcessId /T /F }"], { stdio: 'ignore' });
}

// One try: every check at once, killed at the deadline. A check killed there has no result.
async function attempt() {
    const t0 = Date.now();
    const children = [];
    let hit = false;
    const chromePath = resolveChromePath(puppeteer);
    let sharedBrowser = null;
    const sharedReady = puppeteer.launch({
        headless: 'new',
        protocolTimeout: 120000,
        ...(chromePath ? { executablePath: chromePath } : {}),
        args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
    }).then(b => { sharedBrowser = b; return b.wsEndpoint(); });
    const deadline = setTimeout(() => {
        hit = true;
        children.forEach(p => {
            try { spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) {}
            endAppOf(p.pid);
        });
        const bp = sharedBrowser && sharedBrowser.process();
        if (bp && bp.pid) { try { spawnSync('taskkill', ['/PID', String(bp.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) {} }
    }, BUDGET_MS);
    const results = await Promise.all(jobs.map(([name, env]) => new Promise(async res => {
        const j0 = Date.now();
        let extra = {};
        if (/-browser\.mjs$/.test(name)) {
            let ws;
            try { ws = await sharedReady; }
            catch (e) {
                return res({ name, ok: false, ms: Date.now() - j0, out: String(e && e.message || e), killed: hit, code: null, signal: null, left: null });
            }
            if (hit) return res({ name, ok: false, ms: Date.now() - j0, out: '', killed: true, code: null, signal: null, left: null });
            extra = { TZ_SHARED_BROWSER_WS: ws };
        }
        const p = spawn(process.execPath, [path.join(here, name)], { cwd: repo, env: faultWatchEnv({ ...process.env, TYPOZEN_FULL_SPEED: '1', ...extra, ...env }), stdio: ['ignore', 'pipe', 'pipe'] });
        children.push(p);
        let out = '';
        p.stdout.on('data', d => { out += d; });
        p.stderr.on('data', d => { out += d; });
        p.on('exit', (code, signal) => {
            // A check that dies before its own exit handlers run leaves its app open on the hidden
            // desktop, and every app check after it refuses ("already running"). On 2026-12-14
            // core-smoke was ended from outside twice, about a second after launching the app,
            // and both times the app was left running. End it, whatever stopped the check.
            const left = code === 0 ? null : endAppOf(p.pid);
            res({ name, ok: code === 0, ms: Date.now() - j0, out, killed: hit, code, signal, left });
        });
    })));
    clearTimeout(deadline);
    try { if (sharedBrowser) await sharedBrowser.close(); } catch (e) {}
    const took = Date.now() - t0;
    if (hit) endLateApps(t0);
    return { results, took, hit };
}

// The lines of a check's output that say why it failed. A check that fails by itself always has
// one: an assertion prints FAIL, an exception prints its Error.
const whyOf = r => r.out.split('\n').map(l => l.trim()).filter(Boolean)
    .filter(l => /FAIL|REFUSED|Error|got  |want /.test(l)).slice(0, 8);
// Not ok, not killed at the deadline, and no reason of its own: the process was ended from
// outside before its exit handlers ran (core-smoke, twice on 2026-12-14, ~1 s after launching
// the app, with no crash record). Nothing in the check failed.
const stoppedOutside = r => !r.ok && !r.killed && !whyOf(r).length;

let run = await attempt();
// A machine that stalled, or a check ended from outside, is not a bug: nothing has failed. One
// more try, once. A check that failed by itself is a real failure and is never retried.
if (run.results.every(r => r.ok || r.killed || stoppedOutside(r))
        && (run.hit || run.results.some(stoppedOutside))) {
    for (const r of run.results.filter(stoppedOutside)) {
        console.log(`  ...   ${r.name} was ended from outside after ${secs(r.ms)}, with no failure of its own `
            + `(exit code ${r.code == null ? 'none' : r.code}${r.signal ? ', signal ' + r.signal : ''})`
            + (r.left ? `; ended the app it had left running, pid ${r.left}` : '') + '.');
    }
    console.log(run.hit ? '  ...   over budget with no check failing: the machine is busy. One more try.'
        : '  ...   One more try.');
    run = await attempt();
}
for (const r of run.results) {
    // Someone opened TypoZen after the check above: the same as finding it open.
    if (!r.ok && !r.killed && /TypoZen\.exe is already running/.test(r.out)) {
        console.log('  SKIP core-smoke-app: a TypoZen is open. THE REAL APP WAS NOT TESTED.');
        continue;
    }
    if (r.ok) console.log(`  OK   ${secs(r.ms)}  ${r.name}`);
    else {
        failed.push(r.killed ? r.name + ' did not finish in time' : r.name);
        console.error(`  FAIL ${secs(r.ms)}  ${r.name}`);
        const lines = r.out.split('\n').map(l => l.trim()).filter(Boolean);
        const why = whyOf(r);
        console.error((why.length ? why : lines.slice(-6)).map(l => '       ' + l.slice(0, 170)).join('\n'));
        // Say how it ended. No failure of its own, no error, an exit code of 1 or none: it was
        // stopped from outside (taskkill /F gives 1), not failed -- run it again.
        const how = 'exit code ' + (r.code == null ? 'none' : r.code) + (r.signal ? ', signal ' + r.signal : '');
        if (!r.killed && !why.length) console.error('       ended with no failure or error of its own (' + how + '): something outside it stopped it. Run again.');
        else console.error('       ' + how);
        if (r.left) console.error('       it left its app running on the hidden desktop: ended pid ' + r.left);
    }
}
if (run.took > BUDGET_MS) failed.push(`over budget: ${secs(run.took)} against ${secs(BUDGET_MS)}. Going over is a failure: make it faster, do not raise the number`);
console.log(`\n${failed.length ? 'VERSION SMOKE FAILED' : 'VERSION SMOKE PASSED'} in ${secs(run.took)} (budget ${secs(BUDGET_MS)})`);
failed.forEach(f => console.error('  ' + f));
process.exit(failed.length ? 1 : 0);
