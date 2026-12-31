/**
 * Random editing, for the hunt between releases and quick installs: edit-fuzz.mjs and edit-fuzz-mixed.mjs in every layout, four at a
 * time, with new seeds each run. The gate checks what somebody thought of; this finds the rest.
 *
 *   node tests/edit-fuzz-all.mjs            as long as the change since it last passed calls for: 1 to 5 minutes, or
 *                                           nothing when the editing code is the same (neededMinutes, below)
 *   node tests/edit-fuzz-all.mjs 15         that many minutes, whatever changed
 *
 * A pass that was long enough is written down with the editing code it was for (random-editing.json, not in
 * Git). Release.ps1 -Quick runs this, and installs nothing if it fails. --check says whether this code has passed.
 *
 * A failure prints the command that repeats it. How many keys fit in the time depends on the PC, so
 * run that one alone. Not part of the gate.
 */
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { faultWatchEnv } from './fault-watch.mjs';
import { hashOf } from './code-hash.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const RECORD = path.join(here, 'random-editing.json');
/** Read Aloud, PDFs and Word's pages, which random editing never opens (Ed, 2026-12-27). Anything new counts until it is put here. */
const NOT_EDITING = /^js\/modules\/(08b-|09|10-pdf|11-print-layout)/;
/** The page's code that editing uses. Not its styles: every build presses the worst keys on those (key-smoke). */
function pageCode() {
    const root = path.join(here, '..');
    const files = ['TypoZen_Template.html'];
    for (const dir of ['js', 'js/modules', 'js/vendor/codemirror']) for (const f of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) if (f.isFile() && !NOT_EDITING.test(dir + '/' + f.name)) files.push(dir + '/' + f.name);
    return hashOf(files);
}
const git = (...a) => { const r = spawnSync('git', a, { cwd: path.join(here, '..'), encoding: 'utf8' }); return r.status === 0 ? r.stdout : null; };
const last = fs.existsSync(RECORD) ? JSON.parse(fs.readFileSync(RECORD, 'utf8')) : null;
/**
 * By risk (Ed, 2026-12-27): a minute at least, and one more for every 60 lines of editing code changed since it last
 * passed, up to 5. A line in the typing, selecting, undoing and saving code counts double.
 */
function neededMinutes() {
    if (last && last.code === pageCode()) return 0;
    const changed = last && last.commit && git('diff', '--numstat', last.commit, '--', 'TypoZen_Template.html', 'js');
    if (changed == null || !last || !last.commit) return 5;     // nothing to compare with
    let lines = 0;
    for (const l of changed.split('\n')) {
        const [add, del, file] = l.split('\t');
        if (file && !NOT_EDITING.test(file)) lines += ((+add || 0) + (+del || 0)) * (/modules\/0[45]/.test(file) ? 2 : 1);
    }
    return Math.min(5, 1 + Math.floor(lines / 60));
}
if (process.argv[2] === '--check') {
    const passed = !!last && last.code === pageCode();
    console.log(passed ? 'Random editing passed on this code: ' + last.operations + ' operations, ' + last.when
        : 'Random editing has not passed on this code' + (last ? ' (last: ' + last.when + ', since changed)' : '') + '. Run: node tests\\edit-fuzz-all.mjs');
    process.exit(passed ? 0 : 1);
}
const code = pageCode();
const needed = neededMinutes();
if (!process.argv[2] && !needed) { console.log('Random editing passed on this code: ' + last.operations + ' operations, ' + last.when); process.exit(0); }
const minutes = Number(process.argv[2] || needed), SECONDS = 95, AT_ONCE = 4;
if (!(minutes > 0)) { console.error('minutes must be a number above 0'); process.exit(2); }
console.log('Random editing, ' + minutes + ' min');
// The mixed document finds the most and two pages is the hardest layout, so those come up more often.
const JOBS = [['edit-fuzz-mixed', 'pages'], ['edit-fuzz-mixed', 'pages'], ['edit-fuzz', 'pages'], ['edit-fuzz-mixed', 'scroll'],
    ['edit-fuzz-mixed', 'pages'], ['edit-fuzz', 'pages'], ['edit-fuzz', 'scroll']];
const end = Date.now() + minutes * 60000;
let next = 0, runs = 0, operations = 0;
const failed = [];

function one([name, layout], s) {
    const left = Math.round((end - Date.now()) / 1000);
    const secs = Math.max(20, Math.min(SECONDS, left));
    return new Promise((done) => {
        let out = '';
        const p = spawn(process.execPath, [path.join(here, name + '.mjs'), layout, String(s)], { env: faultWatchEnv({ ...process.env, FUZZ_SECONDS: String(secs) }) });
        const stuck = setTimeout(() => { out += '\n  FAIL did not finish'; p.kill(); }, (secs + 75) * 1000);
        p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
        p.on('close', (code) => {
            clearTimeout(stuck);
            const n = Number((out.match(/(\d+) operations/) || [])[1] || 0);
            runs++; operations += n;
            // No keys pressed is not a pass.
            const bad = code !== 0 || !n;
            console.log((bad ? '  FAIL ' : '  OK   ') + name + ' ' + layout + ' seed ' + s + ', ' + n + ' operations');
            if (bad) { failed.push('node tests/' + name + '.mjs ' + layout + ' ' + s); console.log(out.trim().slice(0, 3000)); }
            done();
        });
    });
}
async function lane() { do { await one(JOBS[next++ % JOBS.length], Math.floor(Math.random() * 2e9) + 1); } while (Date.now() < end - 20000); }

// On battery Windows runs a program with no window at a third of the speed, and runs were given up as stuck (run-gate.mjs does the same).
spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, '..', 'tools', 'Full-Speed.ps1'), '-RootPid', String(process.pid)],
    { stdio: 'ignore', windowsHide: true }).unref();
await Promise.all(Array.from({ length: AT_ONCE }, lane));
console.log('\n' + runs + ' runs, ' + operations + ' operations, ' + failed.length + ' failed');
failed.forEach(c => console.log('  repeat: ' + c));
if (!failed.length && minutes >= needed) {
    if (pageCode() === code) fs.writeFileSync(RECORD, JSON.stringify({ when: new Date().toISOString(), minutes, operations, code, commit: (git('rev-parse', 'HEAD') || '').trim() }, null, 2) + '\n');
    else console.log('The code changed while this ran, so it does not count for the installer.');
}
console.log(failed.length ? 'RANDOM EDITING FAILED' : 'RANDOM EDITING PASSED');
process.exit(failed.length ? 1 : 0);
