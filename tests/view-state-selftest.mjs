/**
 * Self-test: what the Mode and Layout controls lead to.
 *
 * resolveViewState() is a pure function of (state, one change) -> state, so the whole rule
 * set is checked rather than clicked through: every change from every state, that no clicks
 * reach a combination that cannot be shown, and that none is a dead end.
 *
 * node tests/view-state-selftest.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import './shared-rules.mjs';   // the page's shared rules (tzFence*, block markers) for the extracted functions

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(__dirname, '..', 'TypoZen_Template_Test.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
const mainScript = scripts.sort((a, b) => b.length - a.length)[0];

function extractFunction(name) {
    const startRe = new RegExp(`function\\s+${name}\\s*\\(`);
    const idx = mainScript.search(startRe);
    if (idx < 0) throw new Error('missing function ' + name);
    let i = mainScript.indexOf('{', idx);
    let depth = 0;
    for (; i < mainScript.length; i++) {
        const c = mainScript[i];
        if (c === '{') depth++;
        else if (c === '}' && --depth === 0) return mainScript.slice(idx, i + 1);
    }
    throw new Error('unclosed function ' + name);
}

const api = new Function(extractFunction('resolveViewState') + '\nreturn { resolveViewState };')();

let passed = 0;
let failed = 0;
function eq(got, want, msg) {
    if (got === want) { passed++; console.log('  OK   ' + msg); }
    else {
        failed++;
        console.error('  FAIL ' + msg);
        console.error('        want: ' + JSON.stringify(want));
        console.error('        got : ' + JSON.stringify(got));
    }
}
// A state as "mode/columns/scroll", and back.
const S = (s) => s.mode + '/' + s.columns + '/' + s.scroll;
const st = (s) => { const [mode, columns, scroll] = s.split('/'); return { mode, columns: +columns, scroll }; };

const STATES = ['source/1/scroll', 'preview/1/scroll', 'preview/1/pagination', 'preview/2/pagination', 'reader/1/pagination', 'reader/2/pagination'];
const to = (from, change) => S(api.resolveViewState(st(from), change));

console.log('--- Mode ---');
for (const from of STATES) eq(to(from, { mode: 'source' }), 'source/1/scroll', from + ' -> Source: one column, scrolling');
for (const [from, want] of [['source/1/scroll', 'preview/1/scroll'], ['reader/1/pagination', 'preview/1/pagination'], ['reader/2/pagination', 'preview/2/pagination']])
    eq(to(from, { mode: 'preview' }), want, from + ' -> Preview keeps the layout');
for (const [from, want] of [['source/1/scroll', 'reader/1/pagination'], ['preview/1/scroll', 'reader/1/pagination'], ['preview/2/pagination', 'reader/2/pagination']])
    eq(to(from, { mode: 'reader' }), want, from + ' -> Reader is in pages, as many side by side as before');

console.log('\n--- Layout: any from any other, as the toolbar asks ---');
const LAYOUTS = { scroll: '1/scroll', page: '1/pagination', pages: '2/pagination' };
for (const from of STATES) for (const [layout, shown] of Object.entries(LAYOUTS)) {
    const mode = from.split('/')[0];
    const want = mode === 'source' ? '1/scroll' : mode === 'reader' && layout === 'scroll' ? '1/pagination' : shown;
    eq(to(from, { layout }), mode + '/' + want, from + ' -> ' + layout);
}

console.log('\n--- every reachable state is valid, and none is a dead end ---');
{
    const changes = [...['source', 'preview', 'reader'].map(mode => ({ mode })), ...Object.keys(LAYOUTS).map(layout => ({ layout }))];
    const seen = new Set(['preview/1/scroll']);
    for (const from of seen) for (const c of changes) seen.add(to(from, c));      // a Set visits what is added to it
    eq([...seen].sort().join(' '), [...STATES].sort().join(' '), 'any clicks in any order reach these ' + STATES.length + ' states and no other');
    for (const from of STATES)
        eq(S(api.resolveViewState(api.resolveViewState(st(from), { mode: 'preview' }), { layout: 'scroll' })), 'preview/1/scroll', 'back to scrolling Preview from ' + from);
}

console.log('\npassed=' + passed + ' failed=' + failed);
if (failed) {
    console.error('\nVIEW STATE SELFTEST FAILED');
    process.exit(1);
}
console.log('\nVIEW STATE SELFTEST PASSED');
process.exit(0);
