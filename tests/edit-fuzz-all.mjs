/**
 * Random editing before a release: edit-fuzz.mjs and edit-fuzz-mixed.mjs in every layout, four at a
 * time, with new seeds each run. The gate checks what somebody thought of; this finds the rest.
 *
 *   node tests/edit-fuzz-all.mjs            about 5 minutes
 *   node tests/edit-fuzz-all.mjs 15         after a change to how lines are edited or saved
 *
 * A pass of five minutes or more is written down with the page's code it was for (random-editing.json, not
 * in Git), and Build-Installer.ps1 refuses any other code: --check says whether this code has passed.
 *
 * A failure prints the command that repeats it. How many keys fit in the time depends on the PC, so
 * run that one alone. Not part of the gate.
 */
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { faultWatchEnv } from './fault-watch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const RECORD = path.join(here, 'random-editing.json'), MINUTES = 5;
/** The page's own code: what random editing runs. */
function pageCode() {
    const root = path.join(here, '..'), hash = crypto.createHash('sha256');
    const files = ['TypoZen_Template.html'];
    for (const dir of ['css', 'js', 'js/modules', 'js/vendor/codemirror']) for (const f of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) if (f.isFile()) files.push(dir + '/' + f.name);
    for (const f of files.sort()) hash.update(f + '\n' + fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n'));
    return hash.digest('hex');
}
if (process.argv[2] === '--check') {
    const last = fs.existsSync(RECORD) ? JSON.parse(fs.readFileSync(RECORD, 'utf8')) : null;
    const passed = !!last && last.code === pageCode();
    console.log(passed ? 'Random editing passed on this code: ' + last.operations + ' operations, ' + last.when
        : 'Random editing has not passed on this code' + (last ? ' (last: ' + last.when + ', since changed)' : '') + '. Run: node tests\\edit-fuzz-all.mjs');
    process.exit(passed ? 0 : 1);
}
const code = pageCode();
const minutes = Number(process.argv[2] || MINUTES), SECONDS = 95, AT_ONCE = 4;
if (!(minutes > 0)) { console.error('minutes must be a number above 0'); process.exit(2); }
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

await Promise.all(Array.from({ length: AT_ONCE }, lane));
console.log('\n' + runs + ' runs, ' + operations + ' operations, ' + failed.length + ' failed');
failed.forEach(c => console.log('  repeat: ' + c));
if (!failed.length && minutes >= MINUTES) {
    if (pageCode() === code) fs.writeFileSync(RECORD, JSON.stringify({ when: new Date().toISOString(), minutes, operations, code }, null, 2) + '\n');
    else console.log('The code changed while this ran, so it does not count for the installer.');
}
console.log(failed.length ? 'RANDOM EDITING FAILED' : 'RANDOM EDITING PASSED');
process.exit(failed.length ? 1 : 0);
