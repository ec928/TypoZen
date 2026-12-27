/**
 * The lean test gate and 15-minute release check (docs/testing-strategy.md).
 *
 *   node tests/run-gate.mjs                   # lean core checks (~25 s, no window)
 *   node tests/run-gate.mjs --release         # full release check (hard 15-min cap):
 *                                             #   1. quick core checks (~25 s)
 *                                             #   2. random editing + selection attack (5-10 min; skipped if page code unchanged)
 *                                             #   3. real-app session: core-smoke + app-chaos-fuzz (~2-3 min, hidden desktop)
 *   node tests/run-gate.mjs --release --fuzz-minutes 8
 *   node tests/run-gate.mjs --only "controls|docx"
 *   RUN_APP_E2E=1 node tests/run-gate.mjs     # core checks + real-app session
 *
 * No directory-globbing of helper files: every active suite is listed explicitly below.
 * A new bug becomes a move in random editing or a step in app-chaos-fuzz, never a new file.
 */
import { spawn, spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { faultWatchEnv } from './fault-watch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const args = process.argv.slice(2);
const argVal = (flag) => { const i = args.indexOf(flag); return i >= 0 && i + 1 < args.length ? args[i + 1] : ''; };

const KNOWN = ['--tier', '--also', '--only', '--jobs', '--app-filter', '--quiet', '--release', '--fuzz-minutes', '--force-fuzz'];
const unknown = args.find(a => a.startsWith('--') && !KNOWN.includes(a));
if (unknown) { console.log('No option ' + unknown + '. There are ' + KNOWN.join(', ')); process.exit(2); }

const release = args.includes('--release');
const forceFuzz = args.includes('--force-fuzz');
const fuzzMinutes = Number(argVal('--fuzz-minutes') || process.env.FUZZ_MINUTES || 5);
const only = argVal('--only');
const also = argVal('--also');
const appFilter = argVal('--app-filter') || process.env.TZ_APP_FILTER || '';
const jobs = Math.max(1, +argVal('--jobs') || +process.env.TZ_GATE_JOBS || 4);
const quiet = args.includes('--quiet');

const RELEASE_BUDGET_MS = 15 * 60 * 1000;
const SUITE_LIMIT_MS = 300000;

// Explicit active checks (longest first so 4 parallel lanes finish together).
const CORE_SUITES = [
    'controls-browser.mjs',
    'real-files-properties-browser.mjs',
    'real-files-roundtrip-browser.mjs',
    'key-smoke-browser.mjs',
    'docx-reader-selftest.mjs',
    'one-path-selftest.mjs',
    'modules-selftest.mjs',
    'parse-check.mjs',
];

// Explicit real-app suites (hidden desktop, single-instance, run sequentially).
const APP_SUITES = [
    'core-smoke-app.mjs',
    'app-chaos-fuzz.mjs',
];

let headless = CORE_SUITES.slice();
if (only) {
    const re = new RegExp(only, 'i');
    headless = headless.filter(f => re.test(f));
} else if (also) {
    // Kept for Build_TypoZen.ps1 -Also compatibility; all active core suites already run.
    const re = new RegExp(also, 'i');
    const extra = ['selection-attack.mjs'].filter(f => re.test(f));
    headless = headless.concat(extra);
}

let app = (release || process.env.RUN_APP_E2E === '1') ? APP_SUITES.slice() : [];
if (appFilter && app.length) {
    const re = new RegExp(appFilter, 'i');
    app = app.filter(f => re.test(f));
}

// On battery Windows throttles headless processes unless Full-Speed.ps1 boosts this tree.
spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'tools', 'Full-Speed.ps1'),
    '-RootPid', String(process.pid)], { stdio: 'ignore', windowsHide: true }).unref();

const regen = spawnSync('node', [path.join(here, 'build-test-template.mjs')], { cwd: root, encoding: 'utf8' });
if (regen.status !== 0) {
    console.log('Could not regenerate TypoZen_Template_Test.html - aborting.');
    console.log(regen.stdout + regen.stderr);
    process.exit(1);
}

function runOnce(script, scriptArgs, limitMs, extraEnv) {
    return new Promise((resolve) => {
        const t0 = Date.now();
        const env = faultWatchEnv({ ...process.env, ...extraEnv });
        const child = spawn('node', [path.join(here, script), ...scriptArgs], { cwd: root, env });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        const timer = setTimeout(() => {
            err += '\n[run-gate] over ' + Math.round(limitMs / 1000) + ' s - stopped';
            try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch (e) { child.kill(); }
        }, limitMs);
        child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err, ms: Date.now() - t0 }); });
    });
}

async function runSuite(name, scriptArgs = [], limitMs = SUITE_LIMIT_MS, extraEnv = {}) {
    let r;
    for (let i = 0; i < 3; i++) {
        r = await runOnce(name, scriptArgs, limitMs, extraEnv);
        if (r.code === 0 || !/TargetCloseError|Protocol[Ee]rror|Protocol error/.test(r.err)) break;
        console.log('  RETRY ' + name + ' (sandbox crash, attempt ' + (i + 1) + ' of 3)');
    }
    return r;
}

const failed = [];
let ran = 0;
function report(label, r) {
    ran++;
    if (r.code === 0) {
        if (!quiet) console.log('  PASS ' + label + '  (' + (r.ms / 1000).toFixed(1) + ' s)');
        return true;
    }
    failed.push(label);
    console.log('  FAIL ' + label + '  (' + (r.ms / 1000).toFixed(1) + ' s)');
    for (const l of (r.out + '\n' + r.err).split(/\r?\n/)) if (l.trim()) console.log('      ' + l);
    return false;
}

const t0 = Date.now();
const leftMs = () => Math.max(1000, RELEASE_BUDGET_MS - (Date.now() - t0));

console.log('Running TypoZen ' + (release ? 'release check (15-min cap)' : 'core checks')
    + ' (' + headless.length + ' core suites, ' + jobs + ' at a time)...');

const queue = headless.slice();
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (queue.length) {
        const name = queue.shift();
        report(name, await runSuite(name, [], SUITE_LIMIT_MS));
    }
}));

if (release && !failed.length) {
    const check = spawnSync('node', [path.join(here, 'edit-fuzz-all.mjs'), '--check'], { cwd: root, encoding: 'utf8' });
    if (check.status === 0 && !forceFuzz) {
        console.log('  SKIP random editing: ' + check.stdout.trim());
    } else {
        const mins = Math.max(5, Math.min(10, fuzzMinutes));
        console.log('\nRunning adversarial fuzzing (' + mins + ' min edit-fuzz-all + selection-attack)...');
        report('edit-fuzz-all.mjs (' + mins + 'm)', await runSuite('edit-fuzz-all.mjs', [String(mins)], Math.min(leftMs(), (mins + 3) * 60 * 1000)));
        if (!failed.length && leftMs() > 90000) {
            report('selection-attack.mjs', await runSuite('selection-attack.mjs', [], Math.min(leftMs(), 180000)));
        }
    }
}

if (app.length && !failed.length) {
    spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'tools', 'Unload-Waiting.ps1')], { stdio: 'ignore' });
    const open = spawnSync('tasklist', ['/FI', 'IMAGENAME eq TypoZen.exe', '/NH'], { encoding: 'utf8' }).stdout.indexOf('TypoZen.exe') >= 0;
    if (open) {
        console.log('\n  SKIP real-app session: a TypoZen is open. THE REAL APP WAS NOT TESTED.');
    } else {
        console.log('\nRunning real-app session (' + app.join(', ') + ')...');
        for (const name of app) {
            const limit = release ? Math.min(leftMs(), 300000) : 300000;
            if (!report(name, await runSuite(name, [], limit, { RUN_APP_E2E: '1' }))) break;
        }
    }
}

const elapsed = Date.now() - t0;
const secs = Math.round(elapsed / 1000);
if (release && elapsed > RELEASE_BUDGET_MS) {
    failed.push('over 15-minute release budget (' + secs + ' s)');
}
if (failed.length) {
    console.log('\nFAILED (' + failed.length + ' of ' + ran + ', ' + secs + ' s): ' + failed.join(', '));
    process.exit(1);
}
console.log('\nAll ' + ran + ' checks passed in ' + secs + ' s.');
process.exit(0);
