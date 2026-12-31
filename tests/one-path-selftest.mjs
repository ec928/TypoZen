/**
 * One job, one path (docs/for-agents.md, "Reuse first"). Seven checks, on the page, the shell and the build scripts:
 *
 *  1. Owners: each job listed is done in one file. Code that needs it calls that file. A new name
 *     in a list is a second path, not a way round the check.
 *  2. Copies: no piece of code appears twice, in the page, in the shell or in the build scripts. A piece is WINDOW
 *     tokens in a row that are the same except for the text and numbers in them.
 *  3. Errors: a catch does something with its error, so that none is hidden (docs/architecture.md,
 *     "Errors: one door").
 *  4. Timers: the page has no more waits by the clock than TIMERS says. The number only goes down.
 *  5. Names: no function is in two of the page's modules: they share one scope, and the later one wins without a word.
 *  6. Characters nobody can see: a tool that reads \b in a pattern as a character leaves one that matches nothing.
 *  7. Tests: 5,000 lines of test code at most. Over that, nothing builds.
 *
 *   node tests/one-path-selftest.mjs           about a second; every build and every commit
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { functionStarting } from './code-parts.mjs';
import { appDir, engineModuleNames } from './engine-source.mjs';

const WINDOW = 60;
let failed = 0;
const fail = (msg) => { failed++; console.error('  FAIL ' + msg); };

const read = (f) => fs.readFileSync(path.join(appDir, f), 'utf8').replace(/\r\n/g, '\n');
const page = engineModuleNames().map(m => ({ name: m, text: read('js/modules/' + m) }));
const shell = fs.readdirSync(appDir).filter(f => /\.cs$/.test(f)).map(f => ({ name: f, text: read(f) }));
// The build and release: two copies of the build drifted apart, and every check ran up to three times (2026-12-30). Without their comments.
const scripts = ['', 'tools/'].flatMap(d => fs.readdirSync(path.join(appDir, d)).filter(f => /\.ps1$/.test(f)).map(f => ({ name: d + f,
    text: read(d + f).replace(/<#[\s\S]*?#>/g, c => c.replace(/[^\n]/g, '')).replace(/(^|\s)#.*$/gm, '$1') })));

// ---- Owners ------------------------------------------------------------------------------------
const OWNERS = [
    // The reading place: ask lineBeingRead(), say readerIsAt() (2026-12-30: a second copy lost people's place)
    [page, 'uses the reading place\'s own record', /_reading(?:Anchor|Row|PutAt|ViewAt)\b/, ['02-layout.js']],
    // Building and releasing (docs/releasing.md)
    [scripts, 'compiles TypoZen', /\bdotnet build\b|\bmsbuild\b|CompileAssemblyFrom/i, ['Build_TypoZen.ps1']],
    [scripts, 'lists what ships', /TypoZen_Themes\.json|UglyToad\.PdfPig\.dll/, ['Build_TypoZen.ps1']],
    [scripts, 'runs the checks', /run-gate\.mjs/, ['Build_TypoZen.ps1']],
    [scripts, 'makes the installer, or installs TypoZen', /& \$iscc\b|VERYSILENT/, ['tools/Release.ps1', 'tools/Test-Installer.ps1' /* to an empty folder */]],
    [scripts, 'raises the version, commits or publishes', /\bgit (?:commit -|push -|tag \$)|gh release create|AppVersion = `/, ['tools/Release.ps1']],
    // Editing (docs/architecture.md, "Editing: one path")
    [page, 'opens or closes an undo step', /HistoryManager\.(?:beginEdit|commitEdit|setTopCarets)\(/, ['05a-edit.js']],
    [page, 'adds or removes lines', /DocumentModel\.(?:insertBlockAfterIndex|removeBlockRange|removeBlockAt)\(|\bspliceLines\(/, ['05a-edit.js']],
    [page, 'reloads the document for an edit', /\breloadDocument\(/, ['05a-edit.js']],
    [page, 'writes a line\'s text', /DocumentModel\.setBlockRaw\(|\bwriteBlockRaw\(/,
        ['05a-edit.js', '05-blocks.js', '03-shell.js' /* image links after a save */, '06-render-epub.js' /* reading the page into the model */]],
    [page, 'listens for editing keys', /\beditor\.addEventListener\('(?:keydown|keypress|beforeinput)'/, ['05b-keys.js']],
    [page, 'sets the browser\'s selection', /\.(?:addRange|setBaseAndExtent|selectAllChildren|collapseTo(?:Start|End))\(|\.collapse\([^,()]*,/,
        ['04d-selection.js', '04-lists.js' /* selectionIntoLines */]],
    [page, 'says which document, drawing or caret a thing is of', /__(?:shownGen|tzPaintGen|tzCaretGen)\b/,
        ['03-shell.js', '05-model.js' /* the drawing */, '02c-marks.js' /* whose marks they are */, '04e-view-caret.js' /* the caret carried over */,
            '04-lists.js', '04b-reading-line.js', '04d-selection.js' /* these three only count */]],
    [page, 'asks what the first line on screen is (where the reader is: lineBeingRead)', /\btopLineOnScreen\(/,
        ['02-layout.js', '02c-marks.js', '07-stats-host.js', '09-speech.js']],
    [page, 'has the browser type or delete (typeWords)', /execCommand\((?!'copy')/, ['05-blocks.js']],
    // Typing changes the text, and the page shows it (2026-12-31). 2,000 lines of cases worked it out from the page, and lost what no case was for.
    [page, 'makes Markdown out of what a line shows on the page', /\bblock(?:Dom|Html)\w*\(|function \w*(?:ToMarkdown|LineBack|DomToRaw)\b/, ['05d-paste.js' /* what other programs copied */]],
    [page, 'finds a line\'s element on the page', /querySelector\('[^']*\.block\[data-model-index="'/, ['02-layout.js']],
    [page, 'draws or takes out no-break spaces (a space on the page is a space: white-space: pre-wrap)', /\\u00a0|&nbsp;|\\xa0/i,
        ['05a-edit.js' /* HTML for other programs */, '05d-paste.js' /* HTML from them */, '05c-tables.js', '04d-selection.js' /* is it blank? */, '06-render-epub.js' /* books */]],
    // The keyboard and the layout (docs/architecture.md, "The keyboard and the layout: one owner each")
    [page, 'gives or takes the keyboard', /\.(?:focus|blur)\(/, ['04f-keyboard.js', '01a-source.js' /* Source's own editor */]],
    [page, 'changes the layout', /\bstate\.(?:mode|columns|pageAdvance) = |'two-col-layout'/, ['01-core.js']],
    [shell, 'gives a page the keyboard', /\b(?:\w*[vV]iew|show|wv)\.Focus\(\)/, ['TypoZen_Surfaces.cs']],
    [shell, 'says which layout is on screen', /\b_view(?:Mode|Columns|Scroll) = /, ['TypoZen_Layout.cs', 'TypoZen_App.cs' /* RenderViewSelectors: the page's own word */]],
    // Read Aloud (docs/architecture.md, "Read Aloud: one path")
    [page, 'has the app speak, or stop speaking', /host_tts_(?:play|halt|stop|pause|resume)/, ['09-speech.js']],
    [page, 'marks what is being read', /classList\.add\('tts-active'\)/, ['09-speech.js']],
    [page, 'makes or sounds Kokoro\'s speech', /createBufferSource\(|_kokoroEngine\.generate\(/, ['09b-kokoro.js']],
    [page, 'plays a narrator\'s audio', /new Audio\(/, ['09f-narrator.js']],
    [shell, 'chooses the voice or plays a sample', /cmd:kokoro_(?:voice|sample):/, ['TypoZen_Voices.cs']],
    [shell, 'answers the page about reading', /"host_(?:tts|kokoro|narr|word)\w*/, ['TypoZen_ReadAloud.cs']],
    // Files, tabs, books and PDFs (docs/architecture.md, "Files and tabs: one path")
    [shell, 'leaves a tab', /\bSnapshotActiveTabView\(\);/, ['TypoZen_Documents.cs']],
    [shell, 'gives the page a new document, a book or a PDF', /"(?:open_tab:|load_pdf:)/, ['TypoZen_Documents.cs']],
    [shell, 'chooses the tab in front', /\b_activeTabIndex = /,
        ['TypoZen_Documents.cs', 'TypoZen_App.cs' /* restoring the session */, 'TypoZen_TabStrip.cs' /* the same tab, dragged elsewhere */, 'TypoZen_Recovery.cs']],
    [shell, 'puts a view on screen', /\b_pdfSurfaceVisible = /, ['TypoZen_Surfaces.cs', 'TypoZen_Library.cs' /* the tab under the Library */]],
    [shell, 'writes a list or setting of TypoZen\'s own (WriteKept: not over one that could not be read)', /SafeFile\.Write\(/,
        ['TypoZen_Prefs.cs', 'TypoZen_App.cs' /* documents, the session */, 'TypoZen_Recovery.cs', 'GeminiDirector.cs' /* the key, nothing read back into it */]],
    [shell, 'hears that a page has died', /\.ProcessFailed \+=/, ['TypoZen_Surfaces.cs', 'TypoZen_App.cs' /* the editor's, and the browser under all */]],
    [page.filter(f => /^09/.test(f.name)), 'says whether there are words to read (hasWords: any alphabet)', /\\p\{L\}\\p\{N\}\]\/u?\.|a-zA-Z0-9\]|A-Za-z0-9\]/, ['09-speech.js']],
    [page, 'opens a PDF', /\bgetDocument\(/, ['10-pdf.js']],
    [page, 'reads a book', /\bloadBookPayload\(/, ['06-render-epub.js', '03-shell.js' /* the message that asks for it */]],
    [page, 'writes a code block (tzCodeBlock: a fence longer than any in the code)', /\+\s*'\\n```/, []],
    [page, 'takes the title out of a heading (headingTitle)', /replace\(\/\[\*`_\]\/g/, []],
    [shell, 'reads a document off the disk itself (ReadTextFileDetect: off the window\'s thread)', /DecodeText\(File\./, ['TypoZen_App.cs' /* ReadTextFileDetect */]],
    [shell, 'asks whether a drive answers (Folders.DriveThere: one that is away takes many seconds)', /Directory\.Exists\(Path\.GetPathRoot/, []],
    [shell, 'reads the book\'s own lists (ReadXml: "opf:item" and href=\'x\' are as good)', /ReadEntry\(zip, (?!path\)|href|kv\.|Join\(opfDir, (?:href|kv\.))/, []],
    [shell, 'names a part of a Word file (PartOf: the document says where it is)', /ReadPart\((?:ctx\.Z|z)ip, "word/, []],
    [page, 'parses inline Markdown marks (scanInlineMarkdown)', /\breplaceMarks\(/, ['05e-marks.js']],
    [page, 'clears the page for another document', /\bdocumentLeaving\(/, ['03-shell.js']],
];
for (const [files, what, re, allowed] of OWNERS) {
    const found = files.filter(f => re.test(f.text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))).map(f => f.name);
    const extra = found.filter(f => !allowed.includes(f));
    if (extra.length) fail(`only ${allowed[0] || 'its owner'} ${what}: also ${extra.join(', ')}. Call the one there is.`);
    else if (allowed.length && !found.includes(allowed[0])) fail(`${allowed[0]} no longer ${what}: correct this list`);
}
// One place in the whole app, the page and the layout file included: two in one file pass the list above. The tab bar was 30 high, and 36
// after leaving full screen, set by three places (2026-12-27).
const SET_ONCE = [
    ['the tab bar\'s height', /\b(?:band|tabBand|tabBar)\.Height = |<Border x:Name="tabBar"[^>]*\sHeight="/g],
    ['the height of the strip that drags the window', /\bCaptionHeight = (?!\d)/g],
    ['the document number put on a message (postAboutDocument)', /'\|gen='/g],
    ['where a new place goes into the reading place (readerIsAt)', /_readingAnchor = index/g],
    ['the document number read off a message (AboutShown)', /"\|gen="/g],
];
for (const [what, re] of SET_ONCE) {
    const found = [...shell, ...page, { name: 'TypoZen.xaml', text: read('TypoZen.xaml') }].flatMap(f => (f.text.match(re) || []).map(() => f.name));
    if (found.length !== 1) fail(`${what} is set in ${found.length} places, not one: ${found.join(', ')}`);
}

// ---- Later -------------------------------------------------------------------------------------
// What is put off and knows a place in the document goes through laterHere: by then it may be another document. 02-layout.js has
// its own: a jump to a page still settling, which documentLeaving stops.
for (const f of page.filter(f => f.name !== '02-layout.js')) {
    const text = f.text.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/^\s*\/\/.*$/gm, '');
    for (const m of text.matchAll(/\b(?:setTimeout|requestAnimationFrame|requestIdleCallback)\(/g)) {
        let end = m.index + m[0].length;
        for (let depth = 1; depth && end < text.length; end++) depth += text[end] === '(' ? 1 : text[end] === ')' ? -1 : 0;
        const place = /\b(restoreStickyDocumentLine|readerIsAt|goToModelBlock|goToPageHoldingBlock|ensureModelBlockVisible|lineOnPage|placeCaret|leaveTable)\(/.exec(text.slice(m.index, end));
        if (place) fail(`${f.name}:${text.slice(0, m.index).split('\n').length} puts off ${place[1]}, which may reach the next document. Use laterHere.`);
    }
}

// ---- Names and unseen characters ---------------------------------------------------------------
const homes = new Map();
for (const f of page) {
    if (/^(?:\s|\/\*[\s\S]*?\*\/|\/\/.*\n)*\(function\s*\(\)\s*\{[\s\S]*\}\)\(\);\s*$/.test(f.text)) continue;       // a scope of its own (10-pdf.js)
    for (const [, name] of f.text.matchAll(/^\s{0,12}function\s+([\w$]+)\s*\(/gm)) {
        if (homes.has(name)) fail(`function ${name} is in ${homes.get(name)} and in ${f.name}: the later one wins.`);
        homes.set(name, f.name);
    }
}
const others = ['TypoZen_Template.html', 'library.html', 'css/typozen.css', 'css/library.css', 'js/perf-mark.js', 'js/library.js', 'js/kokoro-worker.js', ...fs.readdirSync(path.join(appDir, 'tests')).filter(f => /\.mjs$/.test(f)).map(f => 'tests/' + f)];
for (const f of [...page, ...shell, ...scripts, ...others.map(name => ({ name, text: read(name) }))]) {
    const at = f.text.search(/(?!\x1b\[)[\x00-\x08\x0b-\x1f]/);         // but a colour code: 08b-compromise.js prints in colour
    if (at >= 0) fail(`${f.name}:${f.text.slice(0, at).split('\n').length} has a character nobody can see (code ${f.text.charCodeAt(at)}).`);
}

// ---- Timers ------------------------------------------------------------------------------------
// A wait by the clock hides a missing event, and goes wrong on a slow PC (docs/architecture.md, "Avoid new state in a fix"). Raise the number only for a reason Ed has agreed to.
const TIMERS = 126;
function timersIn(text) {
    const t = tokens(text).map(([x]) => x);
    const is = (i, ...words) => words.every((w, k) => t[i + k] === w);
    return t.filter((_, i) => {
        if (is(i, 'setTimeout', '(') || is(i, 'setInterval', '(') || is(i, 'Date', '.', 'now', '(') || is(i, 'performance', '.', 'now', '(', ')', '+')) return true;
        if (!is(i, 'laterHere', '(') || t[i - 1] === 'function') return false;
        // laterHere(fn, ms): a wait only when it is given a time, else the next frame.
        for (let k = i + 2, depth = 1; k < t.length && depth; k++) {
            if (/^[([{]$/.test(t[k])) depth++; else if (/^[)\]}]$/.test(t[k])) depth--;
            else if (t[k] === ',' && depth === 1) return t[k + 1] !== 'null';
        }
        return false;
    }).length;
}
const timers = page.reduce((n, f) => n + timersIn(f.text), 0);
if (timers > TIMERS) fail(`${timers} timers in the page (setTimeout, setInterval, Date.now, a performance.now() deadline, laterHere with a time), and ${TIMERS} allowed. Wait for the event, or take another timer out.`);
else if (timers < TIMERS) fail(`${timers} timers in the page now: lower TIMERS from ${TIMERS}, so that they cannot come back`);

// ---- Tests -------------------------------------------------------------------------------------
// Quality over quantity (Ed, 2026-12-30): a test is added by widening one that exists, or by deleting one. The room up to the limit is
// for redesigning the tests, not for filling. Only Ed changes TEST_LIMIT. It counts tests/ and tools/Test-*, whatever they are written in. TEST_LINES is what there was: lower it when tests go.
const TEST_LIMIT = 5000, TEST_LINES = 4461;
const listed = spawnSync('git', ['ls-files', '-c', '-o', '--exclude-standard', '--', 'tests', 'tools/Test-*'], { cwd: appDir, encoding: 'utf8' });
if (listed.status !== 0) fail('git could not list the tests, so they were not counted: ' + (listed.stderr || listed.error));
const testLines = [...new Set((listed.stdout || '').split('\n'))].filter(f => /\.(?:[mc]?[jt]s|ps1|py|cs|sh|bat)$/.test(f) && fs.existsSync(path.join(appDir, f)))
    .reduce((n, f) => n + read(f).split('\n').length - 1, 0), more = testLines - TEST_LINES;
if (testLines > TEST_LIMIT) fail(`${testLines} lines of test code, and ${TEST_LIMIT} allowed. Delete a test that finds little, or widen one instead of adding.`);
const testCode = `test code ${testLines} of ${TEST_LIMIT} lines` + (more > 0 ? `. WARNING: ${more} more than before. Was a test widened, or only added?` : more ? `: lower TEST_LINES to ${testLines}` : '');

// ---- Copies ------------------------------------------------------------------------------------
// Every page is watched: only the editor's was, and a PDF whose page had died never opened again (2026-12-29).
const made = shell.flatMap(f => f.text.match(/\.EnsureCoreWebView2Async\(/g) || []).length, watched = shell.flatMap(f => f.text.match(/(?<!void )\bWatchPage\(|\+= EditorPageFailed/g) || []).length;
if (made !== watched) fail(`${made} pages are made and ${watched} watched for dying (WatchPage)`);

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
const found = new Map([...copiesIn([...page, library]), ...copiesIn(shell), ...copiesIn(scripts)]);
for (const [pair, c] of found) fail(`the same code twice: ${c.at} (${pair}). Make it one function with parameters.`);
// ---- Errors ------------------------------------------------------------------------------------
/** Each catch that never mentions the error it caught: [line]. A promise's too, when it is empty. */
function hiddenErrors(text) {
    const t = tokens(text), out = [];
    for (let i = 0; i < t.length; i++) {
        if (t[i][0] !== 'catch') continue;
        const promise = i && t[i - 1][0] === '.';
        let o = i + 1;
        while (o < t.length && t[o][0] !== '{' && t[o][0] !== ';') o++;
        if (!t[o] || t[o][0] === ';') continue;
        let end = o, depth = 0;
        do { if (t[end][0] === '{') depth++; else if (t[end][0] === '}') depth--; end++; } while (depth && end < t.length);
        const words = t.slice(i + 1, o).map(x => x[0]).filter(x => /^[A-Za-z_$]/.test(x)), name = words[words.length - 1];
        // One kind of error by name (C#), and something done about it.
        if (words.length === 1 && /^[A-Z]\w+Exception$/.test(name) && end > o + 2) continue;
        if (promise ? end === o + 2 : !name || !t.slice(o, end).some(x => x[0] === name)) out.push(t[i][1]);
    }
    return out;
}
const worker = { name: 'kokoro-worker.js', text: read('js/kokoro-worker.js') };
for (const f of [...page, library, worker, ...shell]) {
    if (f.name === '00-faults.js') continue;                     // where they end
    if (/\.cs$/.test(f.name)) {
        for (const line of hiddenErrors(f.text)) fail(`${f.name}:${line} hides an error. Fault.Report(fault), or if failing is normal there Fault.Expected("when", fine).`);
        continue;
    }
    for (const line of hiddenErrors(f.text)) fail(`${f.name}:${line} hides an error. Let it go up, report it (tzLogException), or if failing is normal there say so (tzMayFail).`);
}
if (failed) { console.error('ONE PATH: FAILED'); process.exit(1); }
console.log(`ONE PATH: ${OWNERS.length + SET_ONCE.length} jobs with one owner, no code twice, no error hidden, no name twice, ${timers} timers, ${testCode}`);
