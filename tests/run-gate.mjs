/**
 * The test gate: every suite in tests/, run the way run-tests.ps1 and Build_TypoZen.ps1 both
 * need, from one place.
 *
 * Headless suites (*-selftest, *-browser and the rest) run several at a time. Each one is
 * its own node process with its own headless Chrome and nothing shared, and run one after
 * another the gate took 7.5 minutes while the machine sat mostly idle (453 s, 2026-10-06;
 * keyboard-editing-browser alone was 109 s of it). They start longest-first, from the
 * timings of the last run, so a long suite is not left to finish on its own at the end.
 *
 * *-app.mjs suites launch the real TypoZen.exe, which is single-instance, so they never run
 * in parallel: one at a time, after the rest, and only with RUN_APP_E2E=1.
 *
 *   node tests/run-gate.mjs              # the gate (template regenerated first)
 *   node tests/run-gate.mjs --tier fast  # fast core (<45s): syntax, roundtrip, editing core
 *   node tests/run-gate.mjs --tier fast --also "table|source"   # and the suites named like these
 *   node tests/run-gate.mjs --only "table|marks"                # those alone
 *   node tests/run-gate.mjs --jobs 1     # one at a time, as before
 *   node tests/run-gate.mjs --app-filter pdf   # with RUN_APP_E2E=1, run matching *-app.mjs only
 *   TZ_GATE_JOBS=6 node tests/run-gate.mjs
 *   node tests/run-gate.mjs --quiet      # PASS lines suppressed (the build uses this)
 *
 * A suite fails only on a non-zero exit. A sandbox crash on launch (TargetCloseError,
 * Protocol error) is retried up to three times, as run-tests.ps1 did; anything else is not.
 */
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { faultWatchEnv } from './fault-watch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const args = process.argv.slice(2);
const argVal = (flag) => { const i = args.indexOf(flag); return i >= 0 && i + 1 < args.length ? args[i + 1] : ''; };
const argJobs = +argVal('--jobs') || 0;
const tier = argVal('--tier') || process.env.TZ_TEST_TIER || 'full';
const only = argVal('--only');
const also = argVal('--also') || only;
// An option it did not know was passed over, and a few suites became the full set.
const KNOWN = ['--tier', '--also', '--only', '--jobs', '--app-filter', '--quiet'];
const unknown = args.find(a => a.startsWith('--') && !KNOWN.includes(a));
if (unknown) { console.log('No option ' + unknown + '. There are ' + KNOWN.join(', ')); process.exit(2); }
const appFilter = argVal('--app-filter') || process.env.TZ_APP_FILTER || '';
const jobs = Math.max(1, argJobs || +process.env.TZ_GATE_JOBS || 4);
const quiet = args.includes('--quiet');
const HEADLESS_LIMIT_MS = 300000, APP_LIMIT_MS = 600000;
const timesFile = path.join(os.tmpdir(), 'typozen-gate-times.json');

const FAST_CORE = new Set([
    'parse-check.mjs',
    'modules-selftest.mjs',
    'one-path-selftest.mjs',
    'real-files-roundtrip-browser.mjs',
    'keyboard-editing-preview-browser.mjs',
    'source-roundtrip-browser.mjs',
    'keyboard-editing-large-browser.mjs',
    'edit-keeps-source-browser.mjs',
    'format-keeps-source-browser.mjs',
    'clipboard-roundtrip-browser.mjs', 'cut-paste-browser.mjs', 'find-keys-browser.mjs',
    'keep-my-place-browser.mjs',       // panels, jumps, ticks and links give the caret back
    'callout-edit-browser.mjs',
    'basic-features-browser.mjs',      // each common feature used the ordinary way
    'controls-browser.mjs',            // every control pressed once
]);

// Helpers and generators, not suites; the same rule run-tests.ps1 and the build used.
const helpers = new Set(['app-harness.mjs', 'build-test-template.mjs', 'engine-source.mjs', 'settle.mjs', 'layouts.mjs', 'epub-zip.mjs',
    'fonts-ab.mjs', 'scripts-ab.mjs', 'cm-ab.mjs', 'narrator-sidecar.mjs', 'run-gate.mjs', 'keyboard-editing-cases.mjs', 'compare-release.mjs', 'version-smoke.mjs', 'shared-rules.mjs', 'large-pad.mjs', 'fault-watch.mjs',
    // Random, run by hand before a release with new seeds (docs/testing-strategy.md).
    'edit-fuzz.mjs', 'edit-fuzz-mixed.mjs', 'edit-fuzz-all.mjs']);
const all = fs.readdirSync(here).filter(f => f.endsWith('.mjs') && !helpers.has(f)
    && !f.startsWith('make-') && !f.startsWith('_')).sort();
const pending = all.filter(f => f.endsWith('-pending.mjs'));
let app = all.filter(f => f.endsWith('-app.mjs'));
if (appFilter) {
    const re = new RegExp(appFilter, 'i');
    app = app.filter(f => re.test(f));
}
let headless = all.filter(f => !f.endsWith('-pending.mjs') && !f.endsWith('-app.mjs'));
if (tier === 'fast' || only) {
    const re = also ? new RegExp(also, 'i') : null;
    if (re && !headless.some(f => re.test(f))) { console.log('--also ' + also + ' matches no suite'); process.exit(2); }
    headless = headless.filter(f => (!only && FAST_CORE.has(f)) || (re && re.test(f)));
}
else if (process.env.RUN_PENDING_E2E === '1') headless = headless.concat(pending);
// Large documents are the default (Ed, 2026-11-22): a suite that calls padPage (large-pad.mjs)
// runs its cases in a long file, once. The small file is not run again per suite (that doubled
// the gate's editing time); TZ_DOC_SIZE=small runs one by hand, and the keyboard cases keep
// their small-file part (keyboard-editing-preview/source-browser).

let past = {};
try { past = JSON.parse(fs.readFileSync(timesFile, 'utf8')); } catch (e) { }
headless.sort((a, b) => (past[b] || 0) - (past[a] || 0) || a.localeCompare(b));

console.log('Running TypoZen self-tests (' + headless.length + ' suites, ' + jobs + ' at a time)...');
const regen = spawnSync('node', [path.join(here, 'build-test-template.mjs')], { cwd: root, encoding: 'utf8' });
if (regen.status !== 0) {
    console.log('Could not regenerate TypoZen_Template_Test.html - aborting.');
    console.log(regen.stdout + regen.stderr);
    process.exit(1);
}

function runOnce(name, limitMs) {
    return new Promise((resolve) => {
        const t0 = Date.now();
        const child = spawn('node', [path.join(here, name)], { cwd: root, env: faultWatchEnv(process.env) });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        const timer = setTimeout(() => {
            err += '\n[run-gate] over ' + (limitMs / 1000) + ' s - stopped';
            try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch (e) { child.kill(); }
        }, limitMs);
        child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err, ms: Date.now() - t0 }); });
    });
}
async function runSuite(name, limitMs) {
    let r;
    for (let i = 0; i < 3; i++) {
        r = await runOnce(name, limitMs);
        if (r.code === 0 || !/TargetCloseError|Protocol[Ee]rror|Protocol error/.test(r.err)) break;
        console.log('  RETRY ' + name + ' (sandbox crash, attempt ' + (i + 1) + ' of 3)');
    }
    return r;
}

const failed = [], took = {};
function report(name, r) {
    took[name] = r.ms;
    if (r.code === 0) { if (!quiet) console.log('  PASS ' + name + '  (' + (r.ms / 1000).toFixed(1) + ' s)'); return; }
    failed.push(name);
    console.log('  FAIL ' + name);
    for (const l of (r.out + '\n' + r.err).split(/\r?\n/)) if (l.trim()) console.log('      ' + l);
}

// On battery Windows runs a program with no window at a third of the speed (Full-Speed.ps1).
spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'tools', 'Full-Speed.ps1'),
    '-RootPid', String(process.pid)], { stdio: 'ignore', windowsHide: true }).unref();

const t0 = Date.now();
const queue = headless.slice();
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (queue.length) { const name = queue.shift(); report(name, await runSuite(name, HEADLESS_LIMIT_MS)); }
}));
if (process.env.RUN_APP_E2E === '1') {
    for (const name of app) report(name, await runSuite(name, APP_LIMIT_MS));
}
try { fs.writeFileSync(timesFile, JSON.stringify(Object.assign(past, took))); } catch (e) { }

if (process.env.RUN_PENDING_E2E !== '1' && pending.length)
    console.log('\n  SKIPPED, not built yet (set RUN_PENDING_E2E=1): ' + pending.join(', '));
if (process.env.RUN_APP_E2E !== '1' && app.length)
    console.log('\n  SKIPPED, drives the real .exe (set RUN_APP_E2E=1): ' + app.length + ' suites');
const secs = Math.round((Date.now() - t0) / 1000);
const ran = headless.length + (process.env.RUN_APP_E2E === '1' ? app.length : 0);
if (failed.length) { console.log('FAILED (' + failed.length + ' of ' + ran + ', ' + secs + ' s): ' + failed.join(', ')); process.exit(1); }
console.log('All ' + ran + ' suites passed in ' + secs + ' s.');
process.exit(0);
