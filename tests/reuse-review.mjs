/**
 * For the independent reviewer (docs/testing-strategy.md): every function and listener that was in no file at the last
 * release. A moved one is not new. For each: is there already a function for this job?
 */
import { spawnSync } from 'child_process';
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
let f = '';
for (const p of added) { if (p.f !== f) console.log('\n' + (f = p.f)); console.log('  ' + String(p.line).padStart(5) + '  ' + p.key); }
console.log(`\n${added.length} new since ${tag}`);
