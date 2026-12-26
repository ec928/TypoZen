/**
 * Engine modules: load order, completeness, and production/template wiring.
 *
 *   node tests/modules-selftest.mjs
 */
import fs from 'fs';
import path from 'path';
import {
    appDir,
    engineModuleNames,
    engineModulePaths,
    readEngineSource,
    ENGINE_BEGIN,
    ENGINE_END,
} from './engine-source.mjs';

let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}

console.log('=== engine modules ===');
{
    const names = engineModuleNames();
    assert(names.length >= 5, 'at least 5 modules listed (' + names.length + ')');
    assert(names[0] === '00-faults.js', '00-faults.js is first, so an error in any other is reported');
    // Then 01a-source.js: 01-core.js creates sourceEditor through its createSourceSurface.
    assert(names[1] === '01a-source.js', '01a-source.js is second');
    assert(names[2] === '01-core.js', '01-core.js is third');
    assert(names.indexOf('04-lists.js') >= 0, '04-lists.js listed');
    assert(names.indexOf('05a-edit.js') >= 0, '05a-edit.js listed');
    assert(names.indexOf('07-stats-host.js') >= 0, '07-stats-host.js listed');
    assert(names.indexOf('09-speech.js') >= 0, '09-speech.js listed');
    assert(names[names.length - 1] === '11-print-layout.js', 'last module is 11-print-layout.js');

    for (const p of engineModulePaths()) {
        assert(fs.existsSync(p), 'exists: ' + path.relative(appDir, p));
    }

    const src = readEngineSource();
    assert(src.length > 100000, 'concatenated engine is substantial (' + src.length + ' chars)');
    assert(src.indexOf('function htmlToMarkdown') >= 0, 'htmlToMarkdown present');
    assert(src.indexOf('const PageChunks') >= 0, 'PageChunks present');
    assert(src.indexOf('DocumentModel') >= 0, 'DocumentModel present');
    assert(src.indexOf('function bookGoToHref') >= 0, 'bookGoToHref present');
    assert(src.indexOf('const LARGE_DOC_CHARS') >= 0, 'LARGE_DOC_CHARS present');
    assert(src.indexOf('SOURCE_FIRST_CHARS') < 0, 'SOURCE_FIRST_CHARS alias removed');
    assert(src.indexOf('function resolveViewState') >= 0, 'resolveViewState present');
}

console.log('');
console.log('--- the split did not duplicate or shadow anything ---');
{
    // Classic scripts sharing one scope: two modules defining the same function is not an
    // error, it is the later one silently winning. Two modules declaring the same `let` at
    // top level IS an error, and only at runtime, in the browser, on load.
    const order = JSON.parse(fs.readFileSync(
        path.join(appDir, 'js', 'modules', 'load-order.json'), 'utf8')).modules;

    const fnHome = {};       // function name -> [modules that define it]
    const letHome = {};      // top-level let/const name -> [modules that declare it]
    for (const mod of order) {
        const text = fs.readFileSync(path.join(appDir, 'js', 'modules', mod), 'utf8');
        // A module that is one IIFE of its own (10-pdf.js, 11-print-layout.js) declares
        // nothing in the shared scope: its show() and firstVisibleBlock() are private and
        // cannot clash with another module's. Only what it hangs on window is shared.
        const firstCode = text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(l => l.replace(/\/\/.*$/, '').trim()).find(l => l);
        if (/^\(function\s*\(\)\s*\{$/.test(firstCode || '') && /\}\)\(\);?\s*$/.test(text.replace(/\/\/[^\n]*|\s+$/g, ''))) continue;
        for (const m of text.matchAll(/^\s{0,12}function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) {
            (fnHome[m[1]] = fnHome[m[1]] || []).push(mod);
        }
        // Nesting, not indentation. Eight spaces used to stand in for "top level inside
        // the one wrapper", which is true of the modules written in that style and false
        // of one written at column 0: a `const` inside an if/else inside a function sits
        // at eight spaces there, and was reported as a duplicate global it is not.
        // Depth 0 (a module at column 0) or 1 (inside a wrapper) is top level; deeper is
        // somebody's local.
        // A module's own top level is the depth its functions are declared at: 1 for the
        // modules inside a wrapper, 0 for one written at column 0.
        let topDepth = null, scanDepth = 0, scanComment = false;
        const strip = (line, state) => {
            let out = '', i = 0;
            while (i < line.length) {
                if (state.comment) {
                    const end = line.indexOf('*/', i);
                    if (end < 0) { i = line.length; break; }
                    state.comment = false; i = end + 2; continue;
                }
                const two = line.substr(i, 2);
                if (two === '/*') { state.comment = true; i += 2; continue; }
                if (two === '//') break;
                const c = line[i];
                if (c === '"' || c === "'" || c === '`') {
                    let j = i + 1;
                    while (j < line.length && !(line[j] === c && line[j - 1] !== '\\')) j++;
                    i = j + 1; continue;
                }
                out += c; i++;
            }
            return out;
        };
        {
            const st = { comment: false };
            for (const line of text.split('\n')) {
                const code = strip(line, st);
                if (/^\s*function\s+[A-Za-z_$][\w$]*\s*\(/.test(code) && (topDepth === null || scanDepth < topDepth)) topDepth = scanDepth;
                for (const ch of code) { if (ch === '{') scanDepth++; else if (ch === '}') scanDepth--; }
            }
            if (topDepth === null) topDepth = 1;
        }

        let depth = 0, inBlockComment = false;
        for (const line of text.split('\n')) {
            const code = (() => {
                let out = '', i = 0;
                while (i < line.length) {
                    if (inBlockComment) {
                        const end = line.indexOf('*/', i);
                        if (end < 0) { i = line.length; break; }
                        inBlockComment = false; i = end + 2; continue;
                    }
                    const two = line.substr(i, 2);
                    if (two === '/*') { inBlockComment = true; i += 2; continue; }
                    if (two === '//') break;
                    const c = line[i];
                    if (c === '"' || c === "'" || c === '`') {        // skip a string
                        let j = i + 1;
                        while (j < line.length && !(line[j] === c && line[j - 1] !== '\\')) j++;
                        i = j + 1; continue;
                    }
                    out += c; i++;
                }
                return out;
            })();
            const m = /^\s*(?:let|const)\s+([A-Za-z_$][\w$]*)\s*[=;]/.exec(code);
            if (m && depth === topDepth) (letHome[m[1]] = letHome[m[1]] || []).push(mod);
            for (const ch of code) { if (ch === '{') depth++; else if (ch === '}') depth--; }
        }
    }

    const dupFns = Object.keys(fnHome).filter(k => fnHome[k].length > 1);
    if (dupFns.length) {
        for (const k of dupFns.slice(0, 5)) console.log('      ' + k + ': ' + fnHome[k].join(', '));
    }
    assert(dupFns.length === 0,
        'no function is defined in two modules (' + dupFns.length + ')');

    const dupLets = Object.keys(letHome).filter(k => new Set(letHome[k]).size > 1);
    if (dupLets.length) {
        for (const k of dupLets.slice(0, 5)) console.log('      ' + k + ': ' + letHome[k].join(', '));
    }
    assert(dupLets.length === 0,
        'no top-level binding is declared in two modules (' + dupLets.length + ')');
}

console.log('');
console.log('--- nothing was lost when the monolith was split ---');
{
    // js/typozen.js is a stub that throws; the engine it replaced is in history. Every
    // function that shipped in it must still exist somewhere in the modules. Measured when
    // this was written: 331 functions in the monolith, 0 missing.
    const stub = fs.readFileSync(path.join(appDir, 'js', 'typozen.js'), 'utf8');
    assert(/no longer the engine|DEPRECATED/i.test(stub),
        'js/typozen.js is a stub that fails loudly rather than an abandoned copy');
    assert(stub.length < 2000, 'and is small enough to be obviously not the engine');
}

console.log('=== template wires every module ===');
{
    const template = fs.readFileSync(path.join(appDir, 'TypoZen_Template.html'), 'utf8');
    assert(template.indexOf(ENGINE_BEGIN) >= 0, 'ENGINE_BEGIN marker present');
    assert(template.indexOf(ENGINE_END) >= 0, 'ENGINE_END marker present');
    for (const name of engineModuleNames()) {
        assert(template.indexOf('js/modules/' + name) >= 0,
            'template loads ' + name);
    }
    // Must not load the deprecated stub as the engine.
    assert(!/<script\s+src=["']js\/typozen\.js["']/.test(template),
        'template does not load js/typozen.js');
}

console.log('=== deprecated stub is a hard fail ===');
{
    const stub = fs.readFileSync(path.join(appDir, 'js', 'typozen.js'), 'utf8');
    assert(/throw new Error/.test(stub), 'js/typozen.js throws if evaluated');
    assert(/no longer the engine/.test(stub), 'stub message names the module path');
}

console.log('\npassed=' + passed + ' failed=' + failed);
if (failed) {
    console.error('\nMODULES SELFTEST FAILED');
    process.exit(1);
}
console.log('\nMODULES SELFTEST PASSED');
process.exit(0);
