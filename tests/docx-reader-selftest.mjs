/**
 * The Word reader: what it makes of a file with everything in it that real ones seldom have
 * (docx-sample.ps1), for the Reader and for Print Layout, against what it made before.
 *
 *   node tests/docx-reader-selftest.mjs            compare
 *   node tests/docx-reader-selftest.mjs --accept   a change was meant: keep the new output, after reading the diff
 *
 * Before and after changing DocxReader.cs, also run docx-read.ps1 with the old and the new exe on
 * real Word files: it prints a hash of every file written.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { appDir } from './engine-source.mjs';

const EXPECTED = path.join(appDir, 'tests', 'docx-expected.json');
const exe = path.resolve(appDir, process.env.TYPOZEN_EXE || 'TypoZen.exe');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tz-docx-'));
const ps = (script, ...args) => execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(appDir, 'tests', script), ...args], { encoding: 'utf8' });
let got;
try {
    const doc = path.join(dir, 'sample.docx');
    ps('docx-sample.ps1', '-Out', doc);
    ps('docx-read.ps1', '-Exe', exe, '-State', path.join(dir, 'state'), '-File', doc);
    const books = path.join(dir, 'state', 'typozen_books');
    const out = path.join(books, fs.readdirSync(books)[0]);
    const read = (f) => JSON.parse(fs.readFileSync(path.join(out, f), 'utf8'));
    const reader = read('.typozen-payload.json'), print = read('print-layout.json');
    // One element a line, so that a difference shows where it is.
    const lines = (html) => html.replace(/(<\/(?:p|h\d|li|ol|ul|table|tr|td|th|div|pre|blockquote)>|<hr[^>]*>)/g, '$1\n').split('\n');
    got = { title: reader.title, author: reader.author, reader: lines(reader.docs[0].html), print: lines(print.docs[0]), page: JSON.stringify(print.meta, null, 1).split('\n') };
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

if (process.argv.includes('--accept')) { fs.writeFileSync(EXPECTED, JSON.stringify(got, null, 1) + '\n'); console.log('kept: ' + got.reader.length + ' + ' + got.print.length + ' lines'); process.exit(0); }
const want = JSON.parse(fs.readFileSync(EXPECTED, 'utf8'));
let failed = 0;
for (const part of Object.keys(want)) {
    const a = [].concat(want[part]), b = [].concat(got[part]);
    const at = a.findIndex((l, i) => l !== b[i]);
    if (at < 0 && a.length === b.length) continue;
    failed++;
    console.error(`  FAIL ${part}, line ${at + 1}\n    was ${a[at]}\n    now ${b[at]}`);
}
console.log(failed ? 'DOCX READER FAILED' : 'DOCX READER PASSED (' + got.reader.length + ' lines read, ' + got.print.length + ' in Print Layout)');
process.exit(failed ? 1 : 0);
