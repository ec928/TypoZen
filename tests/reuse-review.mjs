/**
 * The release's code review for reuse (docs/releasing.md, "What to test").
 *
 *   node tests/reuse-review.mjs            what is new since the last release: every function and
 *                                          listener that was in no file then (a moved one is not new)
 *   node tests/reuse-review.mjs --check    exit 1 unless docs/reuse-review.md has reviewed exactly that
 *
 * For each new one: is there already a function for this job? If so, use it and delete the new one.
 * If not, say why it is needed, under the heading this prints. Code added after the review changes
 * the number in the heading, so the installer is not built until that has been looked at too.
 */
import { spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { functionStarting } from './code-parts.mjs';
import { appDir } from './engine-source.mjs';

const git = (...a) => spawnSync('git', a, { cwd: appDir, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;
const CODE = /^(?:js\/modules\/[^/]+\.js|[^/]+\.cs)$/;
const tag = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*').trim();
if (!tag) { console.error('No release tag to compare with.'); process.exit(2); }

function partsOf(text) {
    const out = [];
    let fn = 'top';
    text.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, '')).split('\n').forEach((l, i) => {
        const f = functionStarting(l);
        if (f) { fn = f; out.push({ key: f, line: i + 1 }); }
        const on = /([\w.$]+)\.addEventListener\(\s*['"](\w+)/.exec(l);
        if (on) out.push({ key: 'listens: ' + on[1] + ' ' + on[2] + ' in ' + fn, line: i + 1 });
    });
    return out;
}
const before = new Set();
for (const f of git('ls-tree', '--name-only', '-r', tag).split('\n').filter(f => CODE.test(f))) partsOf(git('show', tag + ':' + f)).forEach(p => before.add(p.key));
const now = [...fs.readdirSync(path.join(appDir, 'js', 'modules')).map(f => 'js/modules/' + f), ...fs.readdirSync(appDir)].filter(f => CODE.test(f)).sort();
const added = [], seen = new Set();
for (const f of now) for (const p of partsOf(fs.readFileSync(path.join(appDir, f), 'utf8'))) {
    if (before.has(p.key) || seen.has(p.key)) continue;
    seen.add(p.key);
    added.push({ ...p, f });
}
const mark = crypto.createHash('sha1').update([...seen].sort().join('\n')).digest('hex').slice(0, 8);
const version = /AppVersion = "([\d.]+)"/.exec(fs.readFileSync(path.join(appDir, 'TypoZen_App.cs'), 'utf8'))[1];
const heading = `## ${version} since ${tag}: ${added.length} new, code ${mark}`;
if (process.argv.includes('--check')) {
    const doc = path.join(appDir, 'docs', 'reuse-review.md');
    const text = fs.existsSync(doc) ? fs.readFileSync(doc, 'utf8').replace(/\r\n/g, '\n') : '';
    const at = added.length ? text.indexOf(heading) : 0;
    const said = at < 0 ? '' : text.slice(at + heading.length).split('\n## ')[0].trim();
    if (added.length && !said) {
        console.error('REUSE REVIEW: not done for this code. Run node tests/reuse-review.mjs, look at each, and write it up in docs/reuse-review.md under\n  ' + heading);
        process.exit(1);
    }
    console.log('REUSE REVIEW: done for ' + version + ' (' + added.length + ' new)');
} else {
    let f = '';
    for (const p of added) { if (p.f !== f) console.log('\n' + (f = p.f)); console.log('  ' + String(p.line).padStart(5) + '  ' + p.key); }
    console.log('\n' + heading);
}
