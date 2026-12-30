/**
 * The one runner of the checks (docs/testing-strategy.md). Build_TypoZen.ps1 and tools\Release.ps1 call it.
 *
 *   node tests/run-gate.mjs --quick     # the smoke test of every build: 25 seconds, and going over IS a failure: make it
 *                                       #   faster, do not raise the number
 *   node tests/run-gate.mjs             # the core checks, no window
 *   node tests/run-gate.mjs --release   # basic tests that prove TypoZen works: the core checks and the real app on a hidden
 *                                       #   desktop. Nothing random. 3 minutes at most: over that, something comes out
 *   node tests/run-gate.mjs --hunt      # only when Ed asks: every random test, about half an hour. It never stops at a fault:
 *                                       #   all are listed at the end, to be fixed in one go
 *   node tests/run-gate.mjs --only "controls|docx"
 *   node tests/run-gate.mjs --passed    # exit 0 when this exact code and exe have passed --quick or --release: the same code is
 *                                       #   not checked twice. The commit hook asks it
 *
 * Every active suite is listed below. A new bug becomes a move in random editing or a step in app-chaos-fuzz, never a new file.
 */
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { faultWatchEnv, resolveChromePath } from './fault-watch.mjs';
import { hashOf } from './code-hash.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..');
const args = process.argv.slice(2);
const KNOWN = ['--quick', '--release', '--hunt', '--only', '--passed'];
const unknown = args.find(a => a.startsWith('--') && !KNOWN.includes(a));
if (unknown) { console.log('No option ' + unknown + '. There are ' + KNOWN.join(', ')); process.exit(2); }
const quick = args.includes('--quick'), release = args.includes('--release'), hunt = args.includes('--hunt');
const only = args.includes('--only') ? new RegExp(args[args.indexOf('--only') + 1], 'i') : null;

const QUICK_MS = 25000, SUITE_MS = 300000, AT_ONCE = 4;
const APP = { RUN_APP_E2E: '1' };

// [suite, its environment]. Longest first, so that the lanes finish together.
const CORE = ['controls-browser.mjs', 'real-files-properties-browser.mjs', 'real-files-roundtrip-browser.mjs', 'key-smoke-browser.mjs',
    'docx-reader-selftest.mjs', 'one-path-selftest.mjs', 'modules-selftest.mjs', 'parse-check.mjs'].map(s => [s, {}]);
// All at once. The real app opens a book, then edits a large document in 2 pages and saves it.
const QUICK = [['one-path-selftest.mjs', {}], ['real-files-roundtrip-browser.mjs', {}], ['real-files-properties-browser.mjs', { PROPERTIES_QUICK: '1' }],
    ['key-smoke-browser.mjs', {}], ['core-smoke-app.mjs', { ...APP, SMOKE_QUICK: '1' }]];
// [suite, arguments, limit in minutes, environment]. The real app five times: it gives up after four faults.
const HUNT = [['edit-fuzz-all.mjs', ['15'], 19, {}], ['selection-attack.mjs', [], 5, {}],
    ...Array.from({ length: 5 }, () => ['app-chaos-fuzz.mjs', ['--random'], 6, { ...APP, RANDOM_SECONDS: '120' }])];

const secs = (ms) => (ms / 1000).toFixed(1) + ' s';
const powershell = (...a) => spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...a], { encoding: 'utf8' });

// ---- What has passed ---------------------------------------------------------------------------
const RECORD = path.join(here, 'checked.json');
/** The code, the exe built from it and the tests: everything here but the documents. New files count too. */
function fingerprint() {
    const list = spawnSync('git', ['ls-files', '-z', '-c', '-o', '--exclude-standard', '--', '.', ':!docs', ':!*.md'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
    if (list.status !== 0) return null;
    return hashOf([...new Set(list.stdout.split('\0').filter(Boolean))]);
}
if (args.includes('--passed')) {
    const last = fs.existsSync(RECORD) ? JSON.parse(fs.readFileSync(RECORD, 'utf8')) : null;
    const same = !!last && last.code === fingerprint();
    console.log(same ? 'This code and exe passed the ' + last.check + ', ' + last.when + '.' : 'This code has not passed yet.');
    process.exit(same ? 0 : 1);
}

// ---- Before anything runs ----------------------------------------------------------------------
const t0 = Date.now(), failed = [];
// On battery Windows runs a program with no window at a third of the speed.
spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'tools', 'Full-Speed.ps1'),
    '-RootPid', String(process.pid)], { stdio: 'ignore', windowsHide: true }).unref();

const before = quick || release ? fingerprint() : null;
let appTested = false;
if (quick || release || hunt) {
    const wanted = (/AppVersion = "([\d.]+)"/.exec(fs.readFileSync(path.join(root, 'TypoZen_App.cs'), 'utf8')) || [])[1];
    const exe = process.env.TYPOZEN_EXE || path.join(root, 'TypoZen.exe');
    const built = powershell('-Command', `(Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo.FileVersion`).stdout.trim();
    if (!wanted || built !== wanted + '.0') failed.push('the exe is ' + (built || 'missing') + ', the source says ' + wanted + ': build it first');
    // The version alone does not say that the exe is this code: it is the same until the next install.
    const newer = process.env.TYPOZEN_EXE || !built ? [] : fs.readdirSync(root).filter(f => /\.(cs|csproj)$/.test(f) && fs.statSync(path.join(root, f)).mtimeMs > fs.statSync(exe).mtimeMs);
    if (newer.length) failed.push(newer.join(', ') + ' changed after the exe was built: build it first');
    // A copy waiting unseen (Fast Start) is asked to go. One with a window is someone's work: never closed by a test.
    powershell('-File', path.join(root, 'tools', 'Unload-Waiting.ps1'));
    appTested = !spawnSync('tasklist', ['/FI', 'IMAGENAME eq TypoZen.exe', '/NH'], { encoding: 'utf8' }).stdout.includes('TypoZen.exe');
    if (!appTested) {
        console.log('A TypoZen is open. THE REAL APP CANNOT BE TESTED: close it and run again.');
        if (!quick) failed.push('the real app was not tested (a TypoZen is open)');
    }
    if (failed.length && !hunt) { console.log('FAILED: ' + failed.join('; ')); process.exit(1); }
}
if (!quick) {
    const regen = spawnSync('node', [path.join(here, 'build-test-template.mjs')], { cwd: root, encoding: 'utf8' });
    if (regen.status !== 0) { console.log('Could not make TypoZen_Template_Test.html:\n' + regen.stdout + regen.stderr); process.exit(1); }
}

// ---- One suite ---------------------------------------------------------------------------------
/**
 * A suite's app is on a hidden desktop, outside its process tree, so ending the suite does not end it, and every app check after
 * it refuses to run. The harness writes its pid in the suite's throwaway profile. Only that pid is ever ended.
 */
function endAppOf(suitePid) {
    const dir = path.join(os.tmpdir(), 'typozen-e2e-' + suitePid);
    try {
        const app = fs.readFileSync(path.join(dir, 'app.pid'), 'utf8').trim();
        if (app && spawnSync('tasklist', ['/FI', 'PID eq ' + app, '/NH'], { encoding: 'utf8' }).stdout.includes(app)) {
            spawnSync('taskkill', ['/PID', app, '/T', '/F'], { stdio: 'ignore' });
            console.log('  ...  ended the app a stopped check had left running, pid ' + app);
        }
    } catch (e) { return; }         // it started no app, or put its profile away itself
    fs.rmSync(dir, { recursive: true, force: true });
}
/** A check stopped before its app had written that pid: a TypoZen.exe of this folder started with --debug since. No one opens one that way. */
function endLateApps(since) {
    powershell('-Command', 'Start-Sleep -Milliseconds 1500; Get-CimInstance Win32_Process -Filter "Name=\'TypoZen.exe\'" | Where-Object { $_.ExecutablePath -eq \''
        + path.join(root, 'TypoZen.exe').replace(/'/g, "''") + "' -and $_.CommandLine -match ' --debug ' -and $_.CreationDate -ge [DateTimeOffset]::FromUnixTimeMilliseconds("
        + since + ').LocalDateTime } | ForEach-Object { taskkill /PID $_.ProcessId /T /F }');
}
function runOnce(name, suiteArgs, env, limitMs) {
    return new Promise((resolve) => {
        const start = Date.now();
        const child = spawn(process.execPath, [path.join(here, name), ...suiteArgs], { cwd: root, env: faultWatchEnv({ ...process.env, TYPOZEN_FULL_SPEED: '1', ...env }) });
        let out = '', late = false;
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { out += d; });
        const timer = setTimeout(() => { late = true; spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); }, limitMs);
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code !== 0) endAppOf(child.pid);
            // A suite that fails by itself says why. One that says nothing was ended from outside, and nothing in it failed.
            const said = out.split(/\r?\n/).filter(l => /FAIL|REFUSED|Error|hard stop|got  |want /.test(l));
            resolve({ name, ok: code === 0, late, out, said, ms: Date.now() - start,
                crashed: code !== 0 && !late && (!said.length || /TargetCloseError|Protocol ?[Ee]rror/.test(out)) });
        });
    });
}
/** Run once more, and only then, when the browser or the suite was ended from outside: that is not a failure of the code. */
async function runSuite(name, suiteArgs, env, limitMs) {
    const r = await runOnce(name, suiteArgs, env, limitMs);
    if (!r.crashed) return r;
    console.log('  ...  ' + name + ' was ended from outside after ' + secs(r.ms) + '. One more try.');
    return runOnce(name, suiteArgs, env, limitMs);
}
let ran = 0;
function report(r) {
    ran++;
    const timers = /\d+ timers$/m.exec(r.out);            // shown at every build and release: it may only go down (one-path-selftest)
    console.log('  ' + (r.ok ? 'OK  ' : 'FAIL') + ' ' + r.name + '  (' + secs(r.ms) + ')' + (r.ok && timers ? '  ' + timers[0] : ''));
    if (r.ok) return;
    failed.push(r.name + (r.late ? ' did not finish in time' : ''));
    const lines = quick && r.said.length ? r.said.slice(0, 8) : r.out.split(/\r?\n/).filter(l => l.trim());
    lines.forEach(l => console.log('       ' + (quick ? l.trim().slice(0, 170) : l)));
}

// ---- The runs ----------------------------------------------------------------------------------
/** Every quick check at once, stopped at the budget. One browser for all: there is no time for four. */
async function runQuick() {
    const puppeteer = (await import('puppeteer')).default, chrome = await resolveChromePath(puppeteer), start = Date.now();
    const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 120000, ...(chrome ? { executablePath: chrome } : {}),
        args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
    const results = await Promise.all(QUICK.filter(([name]) => appTested || !/-app\.mjs$/.test(name)).map(([name, env]) =>
        runSuite(name, [], /-browser\.mjs$/.test(name) ? { ...env, TZ_SHARED_BROWSER_WS: browser.wsEndpoint() } : env, QUICK_MS - (Date.now() - start))));
    const took = Date.now() - start;
    await browser.close();
    if (results.some(r => r.late)) endLateApps(start);
    return { results, took };
}
/** Suites several at a time. */
const lanes = (suites) => { const queue = suites.slice(); return Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
    for (let s; (s = queue.shift());) report(await runSuite(s[0], [], s[1], SUITE_MS));
})); };

if (quick) {
    let run = await runQuick();
    // Over the budget with nothing failing: the PC was busy. Once more, once.
    if (run.results.some(r => r.late) && run.results.every(r => r.ok || r.late)) {
        console.log('  ...  over ' + secs(QUICK_MS) + ' with no check failing: the PC is busy. One more try.');
        run = await runQuick();
    }
    run.results.forEach(report);
    if (run.took > QUICK_MS) failed.push('over the budget: ' + secs(run.took) + ' of ' + secs(QUICK_MS));
} else if (hunt) {
    console.log('Hunting for bugs, about half an hour. Nothing is fixed until it is over.');
    for (const [name, a, minutes, env] of HUNT) if (appTested || !/^app-/.test(name)) report(await runSuite(name, a, env, minutes * 60000));
} else {
    const core = CORE.filter(([name]) => !only || only.test(name));
    if (!core.length) { console.log('No core check is called that.'); process.exit(2); }
    await lanes(core);
    // One at a time, after them: they share the clipboard and a debug port. Beside the core checks it was no faster (144 s against
    // 139) and left 0.7 GB of memory; once Windows refused to start programs (2026-12-30).
    if (release) for (const name of ['core-smoke-app.mjs', 'app-chaos-fuzz.mjs']) report(await runSuite(name, [], APP, SUITE_MS));
}

const took = Date.now() - t0;
if (release) {
    if (took > 180000) console.log('\nOver 3 minutes: something should come out of the release check.');
    console.log('\nFor information, stops nothing: ' + spawnSync('node', [path.join(here, 'edit-fuzz-all.mjs'), '--check'], { cwd: root, encoding: 'utf8' }).stdout.trim());
}
if (failed.length) { console.log('\nFAILED (' + ran + ' run, ' + secs(took) + '): ' + failed.join(', ')); process.exit(1); }
if ((quick || release) && appTested && before && !process.env.TYPOZEN_EXE) {
    if (fingerprint() === before) fs.writeFileSync(RECORD, JSON.stringify({ check: release ? 'release check' : 'quick check', when: new Date().toISOString(), code: before }, null, 2) + '\n');
    else console.log('The code changed while this ran, so it does not count as passed.');
}
console.log('\nAll ' + ran + ' checks passed in ' + secs(took) + '.');
process.exit(0);
