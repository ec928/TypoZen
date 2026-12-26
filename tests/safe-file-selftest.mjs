/**
 * SafeFile.cs, the one way TypoZen writes a file that matters: the reader's document, PDFs,
 * settings, session, themes. Runs the app's own code on real files: a write that is refused,
 * fails or is called off leaves the old file whole and nothing beside it, and the reader's own
 * notes.md.bak, .old and .tmp are left alone (saving notes.md deleted them until 0.33.7).
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tz-safe-file-'));
const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'safe-file.ps1'), dir], { encoding: 'utf8' });
const got = Object.fromEntries(out.trim().split(/\r?\n/).map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; }));
fs.rmSync(dir, { recursive: true, force: true });

const want = {
    new: 'ok', newText: 'one', again: 'ok', againText: 'two', mine: 'mine,mine,mine', folder: 'ok',
    shared: 'ok', sharedText: 'three',
    locked: 'refused', lockedKept: 'True', readOnly: 'refused', readOnlyKept: 'True',
    failed: 'refused', calledOff: 'False', kept: 'True', copy: 'True', left: '0'
};
let bad = 0;
for (const k in want) {
    const ok = got[k] === want[k];
    if (!ok) bad++;
    console.log((ok ? 'ok   ' : 'FAIL ') + k + (ok ? '' : ': ' + got[k] + ', expected ' + want[k]));
}
// Nothing else swaps a file in for itself.
const root = path.join(here, '..');
for (const f of fs.readdirSync(root).filter(f => f.endsWith('.cs') && f !== 'SafeFile.cs')) {
    if (/File\.Replace\(/.test(fs.readFileSync(path.join(root, f), 'utf8'))) { bad++; console.log('FAIL ' + f + ' calls File.Replace: use SafeFile'); }
}
console.log(bad ? 'FAILED' : 'PASSED');
process.exit(bad ? 1 : 0);
