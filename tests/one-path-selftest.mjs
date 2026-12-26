/**
 * One job, one path (docs/for-agents.md, "Reuse first"). Two checks, on the page and the shell:
 *
 *  1. Owners: each job listed is done in one file. Code that needs it calls that file. A new name
 *     in a list is a second path, not a way round the check.
 *  2. Copies: no piece of code appears twice, in the page or in the shell. A piece is WINDOW
 *     tokens in a row that are the same except for the text and numbers in them. Those there were
 *     when the check began (2026-12-25) are in one-path-known.json, which can only get shorter:
 *     a new copy fails, and so does a listed one that has gone (--trim takes it out).
 *
 *   node tests/one-path-selftest.mjs           about a second; every build and every commit
 *   node tests/one-path-selftest.mjs --trim    take what has been put right off the list
 */
import fs from 'fs';
import path from 'path';
import { functionStarting } from './code-parts.mjs';
import { appDir, engineModuleNames } from './engine-source.mjs';

const WINDOW = 60;
const KNOWN = path.join(appDir, 'tests', 'one-path-known.json');
let failed = 0;
const fail = (msg) => { failed++; console.error('  FAIL ' + msg); };

const read = (f) => fs.readFileSync(path.join(appDir, f), 'utf8').replace(/\r\n/g, '\n');
const page = engineModuleNames().map(m => ({ name: m, text: read('js/modules/' + m) }));
const shell = fs.readdirSync(appDir).filter(f => /\.cs$/.test(f)).map(f => ({ name: f, text: read(f) }));

// ---- Owners ------------------------------------------------------------------------------------
const OWNERS = [
    // Editing (docs/architecture.md, "Editing: one path")
    [page, 'opens or closes an undo step', /HistoryManager\.(?:beginEdit|commitEdit|setTopCarets)\(/, ['05a-edit.js']],
    [page, 'adds or removes lines', /DocumentModel\.(?:insertBlockAfterIndex|removeBlockRange|removeBlockAt)\(|\bspliceLines\(/, ['05a-edit.js']],
    [page, 'reloads the document for an edit', /\breloadDocument\(/, ['05a-edit.js']],
    [page, 'writes a line\'s text', /DocumentModel\.setBlockRaw\(|\bwriteBlockRaw\(/,
        ['05a-edit.js', '05-blocks.js', '03-shell.js' /* image links after a save */, '06-render-epub.js' /* reading the page into the model */]],
    [page, 'listens for editing keys', /\beditor\.addEventListener\('(?:keydown|keypress|beforeinput)'/, ['05b-keys.js']],
    [page, 'sets the browser\'s selection', /\.(?:addRange|setBaseAndExtent)\(/,
        ['04d-selection.js', '04-lists.js' /* selectionIntoLines */, '05b-keys.js' /* a picture, a tab */]],
    [page, 'finds a line\'s element on the page', /querySelector\('[^']*\.block\[data-model-index="'/, ['02-layout.js']],
    // Read Aloud (docs/architecture.md, "Read Aloud: one path")
    [page, 'has the app speak, or stop speaking', /host_tts_(?:play|halt|stop|pause|resume)/, ['09-speech.js']],
    [page, 'marks what is being read', /classList\.add\('tts-active'\)/, ['09-speech.js']],
    [page, 'makes or sounds Kokoro\'s speech', /createBufferSource\(|_kokoroEngine\.generate\(/, ['09b-kokoro.js']],
    [page, 'plays a narrator\'s audio', /new Audio\(/, ['09f-narrator.js']],
    [shell, 'chooses the voice or plays a sample', /cmd:kokoro_(?:voice|sample):/, ['TypoZen_Voices.cs']],
    [shell, 'answers the page about reading', /"host_(?:tts|kokoro|narr|word)\w*/, ['TypoZen_ReadAloud.cs']],
    // Files, tabs, books and PDFs (docs/architecture.md, "Files and tabs: one path")
    [shell, 'leaves a tab', /\bSnapshotActiveTabView\(\);/, ['TypoZen_Documents.cs']],
    [shell, 'gives the page a new document, a book or a PDF', /"(?:new_document|fetch_and_load_book|load_pdf)\b/, ['TypoZen_Documents.cs']],
    [shell, 'chooses the tab in front', /\b_activeTabIndex = /,
        ['TypoZen_Documents.cs', 'TypoZen_App.cs' /* restoring the session, dragging a tab */, 'TypoZen_Recovery.cs']],
    [shell, 'puts a view on screen', /\b_pdfSurfaceVisible = /, ['TypoZen_Surfaces.cs', 'TypoZen_Library.cs' /* the tab under the Library */]],
    [page, 'opens a PDF', /\bgetDocument\(/, ['10-pdf.js']],
    [page, 'reads a book', /\bloadBookPayload\(/, ['06-render-epub.js', '03-shell.js' /* the message that asks for it */]],
    [page, 'clears the page for another document', /\bdocumentLeaving\(/, ['03-shell.js']],
];
for (const [files, what, re, allowed] of OWNERS) {
    const found = files.filter(f => re.test(f.text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))).map(f => f.name);
    const extra = found.filter(f => !allowed.includes(f));
    if (extra.length) fail(`only ${allowed[0]} ${what}: also ${extra.join(', ')}. Call the one there is.`);
    else if (!found.includes(allowed[0])) fail(`${allowed[0]} no longer ${what}: correct this list`);
}

// ---- Copies ------------------------------------------------------------------------------------
/** The code as tokens, its text and numbers made alike: [token, line]. */
function tokens(text) {
    const re = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|@"(?:[^"]|"")*"|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|[A-Za-z_$][\w$]*|\d[\w.]*|\n|[^\s]/g;
    const out = [];
    let line = 1, m;
    while ((m = re.exec(text))) {
        const t = m[0];
        if (t === '\n') { line++; continue; }
        // A regular expression in the page's code: where a value may start.
        if (t === '/' && /^(?:[(,=:[!&|?{};]|return)$/.test((out[out.length - 1] || [''])[0])) {
            const r = /^\/(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/\w*/.exec(text.slice(m.index));
            if (r) { out.push(['S', line]); re.lastIndex = m.index + r[0].length; continue; }
        }
        if (!/^\/[/*]/.test(t)) out.push([/^(?:@?"|'|`)/.test(t) ? 'S' : /^\d/.test(t) ? 'N' : t, line]);
        line += t.split('\n').length - 1;
    }
    return out;
}
/** The function each line is in. */
function functionsOf(text) {
    let cur = 'top';
    return text.split('\n').map(l => {
        cur = functionStarting(l) || cur;
        return cur;
    });
}
function copiesIn(files) {
    const seen = new Map(), found = new Map(), ids = new Map();
    // Each window's key is a number, carried on from the one before: the oldest token out, the
    // next one in. Two windows with the same number are compared, token by token.
    const P = 1000003, M = 2 ** 32, mul = (a, b) => Math.imul(a, b) >>> 0;
    let top = 1;
    for (let k = 1; k < WINDOW; k++) top = mul(top, P);
    for (const f of files) {
        const t = tokens(f.text), fns = functionsOf(f.text);
        const id = t.map(([x]) => ids.get(x) || (ids.set(x, ids.size + 1), ids.size));
        const same = (a) => { for (let k = 0; k < WINDOW; k++) if (a.id[a.i + k] !== id[here.i + k]) return false; return true; };
        let key = 0, here;
        for (let e = 0; e < t.length; e++) {
            if (e >= WINDOW) key = (key + M - mul(id[e - WINDOW], top)) % M;
            key = (mul(key, P) + id[e]) % M;
            const i = e - WINDOW + 1;
            if (i < 0) continue;
            here = { f: f.name, line: t[i][1], i, id, fn: fns[t[i][1] - 1] };
            const alike = seen.get(key), before = alike && alike.find(same);
            if (!before) { if (alike) alike.push(here); else seen.set(key, [here]); continue; }
            if (before.f === here.f && i - before.i < WINDOW) continue;           // a run repeating itself (a table)
            if (new Set(id.slice(i, i + WINDOW)).size < 8) continue;              // a list of words, not code
            const pair = [before.f + ' ' + before.fn, here.f + ' ' + here.fn].sort().join(' = ');
            if (!found.has(pair)) found.set(pair, { at: `${before.f}:${before.line} and ${here.f}:${here.line}`, n: 0 });
            found.get(pair).n++;
        }
    }
    return found;
}
// The Library is a page of its own, so its script is not one of the modules.
const library = { name: 'library.js', text: read('js/library.js') };
const found = new Map([...copiesIn([...page, library]), ...copiesIn(shell)]);
const known = fs.existsSync(KNOWN) ? JSON.parse(fs.readFileSync(KNOWN, 'utf8')) : null;
const save = (list) => fs.writeFileSync(KNOWN, JSON.stringify(list, null, 2) + '\n');
if (!known) { save([...found.keys()].sort()); console.log('  list made: ' + found.size); }
else {
    for (const [pair, c] of found) if (!known.includes(pair)) {
        fail(`the same code twice: ${c.at} (${pair}). Make it one function with parameters.`);
    }
    const gone = known.filter(p => !found.has(p));
    if (gone.length && process.argv.includes('--trim')) { save(known.filter(p => found.has(p))); console.log('  taken off the list: ' + gone.length); }
    else if (gone.length) fail(`${gone.length} on the list are no longer copies: run it with --trim\n       ` + gone.slice(0, 5).join('\n       '));
}
if (failed) { console.error('ONE PATH: FAILED'); process.exit(1); }
console.log(`ONE PATH: ${OWNERS.length} jobs with one owner, no new copies (${found.size} old ones left to put right)`);
