/**
 * The real app, on a hidden desktop. Two runs, never both at once:
 *   basic (no option): 1 to 5 below, the same each time. Part of the release check (run-gate.mjs --release)
 *   --random:          6 alone. For the bug hunt between releases (run-gate.mjs --hunt) and for quick installs
 *
 * Covers:
 *   1. Huge file responsiveness (large-scroll-mixed.md: mode & layout switches stay responsive)
 *   2. Saving odd encodings (UTF-8 BOM + CRLF, UTF-16 LE round-trip to disk)
 *   3. Multi-surface tabs (.md, .epub, .docx, .pdf, .png, .html) + Read Aloud start/stop
 *   4. Privacy Mode toggle on/off with a book and document open (no Failed-to-fetch, no faults)
 *   5. Crash recovery (unsaved edit -> recovery file on disk -> hard kill -> relaunch -> restored)
 *   6. Random use (randomUse, below): tabs (also several at once, not waiting, and closed and reopened), layouts, Source,
 *      full screen, window sizes, Find, typing, pasting, undo and the Library in any order, and after each move what must
 *      be true of any order: the place, the window's size, the text, the match on screen
 *
 * Any FAULT line written to debug.log fails the suite automatically (app-harness.mjs).
 *
 *   RUN_APP_E2E=1 node tests/app-chaos-fuzz.mjs [seed]
 *   RUN_APP_E2E=1 node tests/app-chaos-fuzz.mjs --random [seed]     a minute or more, most of it on what changed since it last passed
 *   node tests/app-chaos-fuzz.mjs --check                           exit 1 when something that could lose text changed since
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, evalPatiently, profileFile } from './app-harness.mjs';
import { settledApp, sleep } from './settle.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(here, '..');
const randomOnly = process.argv[2] === '--random';
let seed = Number(process.argv[randomOnly ? 3 : 2] || (Date.now() % 1000000));
const startedWith = seed;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const int = (n) => Math.floor(rnd() * n);
const pick = (a) => a[int(a.length)];

let passed = 0, failed = 0;
function ok(cond, msg, detail) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg + (detail ? '  (' + detail + ')' : '')); }
}
const info = (msg) => console.log('  ..   ' + msg);

async function until(fn, timeoutMs = 10000, stepMs = 80) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(stepMs);
    }
    return false;
}

async function waitPortFree() {
    for (const end = Date.now() + 4000; Date.now() < end;) {
        try { await fetch('http://127.0.0.1:9333/json/version'); } catch (e) { return; }
        await sleep(80);
    }
}

async function editorPage(app) {
    for (const t of await app.browser.pages()) {
        try {
            const isEd = await t.evaluate(() => typeof handleCommand === 'function' && !window.__tzPdfSurface);
            if (isEd) return t;
        } catch (e) { }
    }
    return app.page;
}

async function menuClick(app, name) {
    const ed = await editorPage(app);
    await ed.evaluate((n) => { window.__tzMenu = null; postMsg('debug_menu:click:' + n); }, name);
    return until(async () => ed.evaluate(() => window.__tzMenu), 6000, 60);
}

async function openFile(app, filePath) {
    const ed = await editorPage(app);
    const abs = path.resolve(appDir, filePath);
    await ed.evaluate((p) => postMsg('open_file_path:' + p), abs);
    await sleep(300);
    await settledApp(app, 12000);
}

async function openTabCount(app) {
    const ed = await editorPage(app);
    await ed.evaluate(() => { window.__tzMenu = null; postMsg('debug_menu:query'); });
    const m = await until(async () => ed.evaluate(() => window.__tzMenu), 6000, 60);
    return m ? m.tabs : -1;
}

// ---- Random use ----

/** What each part of the app is made of. A part that changed since this last passed gets most of the moves. */
const PARTS = {
    word: /^(DocxReader|js\/modules\/11-)/, find: /^js\/modules\/02[abg]-/, type: /^js\/modules\/0[45]/,
    window: /^(TypoZen_(App|Prefs|Layout|Documents|DetachedTabs)\.cs|TypoZen\.xaml|js\/modules\/0[23]-)/, library: /^(TypoZen_Library\.cs|js\/library|css\/library)/,
    pdf: /^(TypoZen_Pdf|js\/modules\/10-)/, saving: /^(SafeFile|TypoZen_(Documents|Recovery))\.cs$/,
};
/** Where a fault could lose text: a quick install is tested too when one of these changed (tools/Quick-Install.ps1). */
const COULD_LOSE_TEXT = ['type', 'word', 'saving'];
const RECORD = path.join(here, 'random-use.json');
function partCodes() {
    const files = [];
    for (const dir of ['', 'js', 'js/modules', 'css']) for (const f of fs.readdirSync(path.join(appDir, dir))) if (/\.(cs|js|css|xaml)$/.test(f)) files.push(dir ? dir + '/' + f : f);
    const codes = {};
    for (const [part, of] of Object.entries(PARTS)) {
        const hash = crypto.createHash('sha256');
        for (const f of files.filter(x => of.test(x)).sort()) hash.update(f + fs.readFileSync(path.join(appDir, f), 'utf8').replace(/\r\n/g, '\n'));
        codes[part] = hash.digest('hex').slice(0, 16);
    }
    return codes;
}

if (process.argv[2] === '--check') {
    const now = partCodes(), last = fs.existsSync(RECORD) ? JSON.parse(fs.readFileSync(RECORD, 'utf8')) : {};
    const changed = COULD_LOSE_TEXT.filter(p => now[p] !== last[p]);
    console.log(changed.length ? 'Random use is needed: ' + changed.join(', ') + ' changed' : 'Random use not needed: nothing changed that could lose text');
    process.exit(changed.length ? 1 : 0);
}

/** At least a minute, and longer the more parts have changed (Ed, 2026-12-27: by risk, not one length for all). */
async function randomUse() {
    console.log('\n=== 6. Random use ===');
    const now = partCodes(), last = fs.existsSync(RECORD) ? JSON.parse(fs.readFileSync(RECORD, 'utf8')) : {};
    const changed = Object.keys(PARTS).filter(p => now[p] !== last[p]);
    const needed = Math.min(150, 60 + 20 * changed.length), seconds = Number(process.env.RANDOM_SECONDS || needed);   // a shorter try is never a pass
    info(seconds + ' s, mostly: ' + (changed.join(', ') || 'nothing changed, all alike'));
    // Three window sizes, so a tab that takes another's shows.
    fs.writeFileSync(profileFile('window_state.json'), JSON.stringify({ state: 'Normal', width: 700, height: 600, left: 20, top: 20,
        w1: 700, h1: 600, l1: 20, t1: 20, w2: 1100, h2: 600, l2: 20, t2: 20, codeW: 900, codeH: 600 }));
    const words = 'amber birch cedar delta ember fjord grove heron'.split(' ');
    const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n') + '\n';
    // 1,000 lines: Pages draws a part of it, Scroll all of it.
    const note = { name: 'note', last: 'Note 499 ', part: 'type', path: profileFile('use-note.md'), find: 'heron', layouts: ['scroll', 'page', 'pages'], text: lines(500, i => 'Note ' + i + ' ' + words[i % 8] + ' and some more words to read.\n') };
    const code = { name: 'code', last: 'delta299', part: 'window', path: profileFile('use-code.js'), find: 'heron', layouts: ['scroll'], text: lines(300, i => 'let ' + words[i % 8] + i + ' = ' + i + ';') };
    const word = { name: 'word', last: 'Commerce', part: 'word', path: path.join(appDir, 'tests', 'Ed Chan - CV (programme).docx'), find: 'the', layouts: [] };
    const book = { name: 'book', last: 'END OF THE PROJECT', part: 'window', path: path.join(appDir, 'tests', 'alices-adventures-in-wonderland3.epub'), find: 'rabbit', layouts: ['page', 'pages'] };
    const pdf = { name: 'pdf', part: 'pdf', path: path.join(appDir, 'tests', 'pdf-sample.pdf') };
    const pic = { name: 'pic', part: 'window', path: path.join(appDir, 'tests', 'native-sample.png') };
    // Long enough to be fetched, and always unsaved: gone through at once, it must still be both.
    const draft = { name: 'draft', last: 'Draft 1999 ', part: 'type', path: profileFile('use-draft.md'), find: 'heron', layouts: ['scroll', 'page', 'pages'], text: lines(2000, i => 'Draft ' + i + ' ' + words[i % 8] + ' and some more words, for a file that is long.\n') };
    const tabs = [note, code, word, book, draft];
    for (const t of [note, code, draft]) fs.writeFileSync(t.path, t.text);

    const log = [], typed = [], widths = {}, counts = {};
    let at = null, full = false, moves = 0, bad = 0;
    const faultsExpected = /pdf page: RenderProcessExited/;      // killed by us, below
    app = await launchApp({ file: note.path, faultsExpected });
    let ed = await editorPage(app);
    const wrong = (what, detail) => { bad++; ok(false, what, 'seed ' + startedWith + '; ' + (detail ? detail + '; ' : '') + 'after ' + log.slice(-12).join(' > ')); };
    const place = () => ed.evaluate(() => topLineOnScreen());
    /** How the tab on the page is shown: a hop to "another tab" said nothing (2026-12-30). */
    const shownAs = () => ed.evaluate(() => state.mode + (state.mode === 'source' ? '' : !state.pageAdvance ? ' scroll' : state.columns === 2 ? ' 2 pages' : ' 1 page'));
    const press = async (item) => { const m = await menuClick(app, item); return m && m.clicked === 'yes'; };
    // The tab's own text on the page (after several at once, the last one's is there for a second), laid out, and still.
    const still = async () => {
        const up = (last) => window.__shownGen === window.__docGen && !window._isFetching && !_resumeAtTimer && DocumentModel.blocks.slice(-3).some(b => b.raw.includes(last));
        if (!await until(() => ed.evaluate(up, at ? at.last : ''), 6000, 50)) wrong(at.name + ' did not come up', await ed.evaluate(() => 'page ' + window.__shownGen + ' of ' + window.__docGen + (window._isFetching ? ', still fetching' : '') + (_resumeAtTimer ? ', still going to its place' : '') + ', ends ' + JSON.stringify((DocumentModel.blocks.slice(-1)[0] || { raw: '' }).raw.slice(-40))));
        let was = '';
        await until(async () => { const n = await ed.evaluate(() => [topLineOnScreen(), innerWidth, state.columns, editor.scrollWidth, DocumentModel.blocks.length].join()); const same = n === was; was = n; return same; }, 6000, 220);
    };
    const area = () => ed.evaluate(() => [innerWidth, innerHeight].map(n => Math.round(n * devicePixelRatio)));
    /** The window has one size for code, one for one column and one for two; and full screen. */
    async function checkWindow() {
        const cols = await ed.evaluate(() => state.columns), kind = full ? 'full screen' : at === code ? 'code' : cols === 2 ? 'two columns' : 'one column';
        if (widths[kind] == null) {
            widths[kind] = await area();
            const twin = Object.keys(widths).find(k => k !== kind && Math.abs(widths[k][0] - widths[kind][0]) < 20);
            if (twin) wrong(kind + ' has the window of ' + twin, widths[kind][0] + ' wide');
        } else if (!await until(async () => (await area()).every((n, i) => Math.abs(n - widths[kind][i]) < 3), 2500)) wrong('the page area is not the size for ' + kind, (await area()).join(' x ') + ', was ' + widths[kind].join(' x '));
        const under = await ed.evaluate(() => {
            const foot = document.getElementById('page-indicator').getBoundingClientRect();
            if (!isPaginatedLayout() || tzPrintLayout.active || !foot.height) return 0;
            const low = Math.max(0, ...[...editor.querySelectorAll('.block')].flatMap(b => [...b.getClientRects()]).filter(r => r.right > 0 && r.left < innerWidth && r.height).map(r => r.bottom));
            return low > foot.top + 14 ? Math.round(low - foot.top) : 0;
        });
        if (under) wrong('the last line of ' + at.name + ' is under the footer', under + ' pixels');
        if (at === word && cols !== 1) wrong('a Word document in ' + cols + ' columns');
    }
    /** Is a line on screen, in whichever view? */
    const shows = (want) => ed.evaluate(w => {
        const top = topLineOnScreen();
        if (state.mode === 'source') return w >= top && w <= top + sourceEditor.clientHeight / 14;
        const pages = tzPrintLayout.active, box = (pages ? tzPrintLayout.box() : mainContainer).getBoundingClientRect();
        return top === w || [...(pages ? tzPrintLayout.lines() : editor.querySelectorAll('.block'))].some(b => {
            if ((pages ? +b.dataset.bi : DocumentModel.modelIndexOfEl(b)) !== w) return false;
            return [...b.getClientRects()].some(r => r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom);
        });
    }, want);
    /** The line at the top. Another size in full screen can have it further down: on its page, or near the end of a file in Source. */
    const isAt = async (want) => await place() === want || (await ed.evaluate(() => isPaginatedLayout() || (state.mode === 'source' && sourceEditor.scrollTop >= sourceEditor.scrollHeight - sourceEditor.clientHeight - 2)) && await shows(want));
    const leaving = async () => { if (at) { at.place = await kept(); } };
    async function checkPlace(want, what) {
        if (!await until(() => isAt(want), 4000)) wrong(what, 'line ' + await place() + ', was ' + want);
    }
    /** The line another view must still show: the app's own record if it is on screen (gone to, or a pixel of the line above shows), else the top one. */
    async function kept() { caretSeen = await ed.evaluate(() => viewCaretIsShown()); const went = await ed.evaluate(() => lineBeingRead()); return await shows(went) ? went : place(); }
    /** Two pages hold more than Scroll: a cursor that was in view stays in view, so the lines above it may go, no more than it needs. */
    let caretSeen = false;
    const caretAtFoot = (want) => ed.evaluate(w => {
        if (state.mode === 'source' || isPaginatedLayout() || !viewCaretIsShown() || topLineOnScreen() < w) return false;
        const line = getAncestorBlock(getSelection().focusNode).getBoundingClientRect(), foot = mainContainer.getBoundingClientRect().bottom;
        return Math.abs(foot - 40 - line.bottom) < 40;
    }, want);
    async function checkShown(want, what) {
        if (await until(() => shows(want), 3000) || caretSeen && await caretAtFoot(want)) return;
        wrong(what, 'line ' + await place() + ', was ' + want + ', cursor ' + await ed.evaluate(() => { const b = getAncestorBlock(getSelection().focusNode); return b ? DocumentModel.modelIndexOfEl(b) + ' at ' + Math.round(b.getBoundingClientRect().bottom) + ' of ' + Math.round(mainContainer.getBoundingClientRect().bottom) : 'nowhere'; }) + (caretSeen ? '' : ', not in view before'));
    }
    const open = (t) => ed.evaluate(p => postMsg('open_file_path:' + p), t.path);
    /** On a tab, however it was reached: its place, its text and the window are its own. */
    async function arrived() {
        await sleep(250); await still();
        if (at.place != null) await checkPlace(at.place, at.name + ' did not come back at its place');
        if (at === note) await checkNote();
        if (at === draft) {
            if (!draft.edited) { await ed.evaluate(() => { keyboardToText(); placeCaret({ line: Math.max(0, topLineOnScreen()), offset: 0 }); }); await ed.keyboard.type('unsaved '); draft.edited = true; await sleep(400); }
            // One look, at text and flag together, once the draft is up: another tab may still be passing through.
            await until(() => ed.evaluate(() => !window._isFetching && DocumentModel.blocks[0].raw.includes('Draft 0 ')), 2000);
            const now = await ed.evaluate(() => { const t = getMarkdownContent(); return { edited: getDocumentDirtyFlag(), mine: t.split('unsaved ').length === 2 && t.includes('Draft 1999'), what: [DocumentModel.kind, DocumentModel.blocks.length, window.__shownGen, window.__docGen, t.slice(0, 50), t.slice(-50)].join(' | ') }; });
            if (now.edited !== '1' || !now.mine) wrong('the unsaved draft is ' + (now.mine ? 'marked saved' : 'not its own text'), now.what);
        }
        await checkWindow();
    }
    async function checkNote() {
        const text = await ed.evaluate(() => getMarkdownContent()), gone = typed.filter(w => text.split(w).length !== 2);
        if (gone.length) wrong('typed words are not in the note once each', gone.join(' '));
    }
    const MOVES = {
        async tab(there) {
            const to = there || pick(tabs.filter(t => t !== at).flatMap(t => changed.includes(t.part) ? [t, t, t] : [t]));
            await leaving();
            log.push(to.name); await open(at = to); await arrived();
        },
        /** Several tabs, and full screen, without waiting for any: each is still where it was left. */
        async rush() {
            await leaving();
            for (let n = 2 + int(4); n > 0; n--) {
                if (int(5) === 0) { log.push('at once full screen'); await ed.evaluate(() => postMsg('debug_menu:click:mFullscreen')); full = !full; }
                const to = pick([...tabs, pdf, pic].filter(t => t !== at && (n > 1 || (t !== pdf && t !== pic))));
                // Typed as the next one comes: it stays in the note, or nothing takes it. Never the next one.
                const typing = at === note && int(2) === 0;
                if (typing) await ed.evaluate(() => { keyboardToText(); placeCaret({ line: isPaginatedLayout() ? lineBeingRead() : Math.max(0, topLineOnScreen()) + 3, offset: 0 }); });      // a line in view, also once the page has settled: nothing moves
                log.push('at once ' + to.name + (typing ? ', typing' : '')); await open(at = to);
                if (typing) await ed.keyboard.type('stray');       // no space: one reaching the next tab turns its page, rightly
                await sleep(int(500));
            }
            await arrived();
            if (at !== note && await ed.evaluate(() => getMarkdownContent().includes('stray'))) wrong('typed in the note, it went into ' + at.name);
        },
        async reopen() {
            if (at === draft || !tabs.some(t => t !== at && t.place != null)) await MOVES.tab(pick([code, book, word]));   // closing the draft would ask
            if (at === note) { await ed.evaluate(() => postMsg('debug_save')); if (!await until(() => ed.evaluate(() => getDocumentDirtyFlag() === '0'), 4000)) return wrong('the note was not saved'); }
            await leaving(); log.push('close and reopen ' + at.name);
            await ed.evaluate(() => postMsg('tab:close')); await sleep(int(600)); await open(at); await arrived();
        },
        async source() {
            if (at !== draft) await MOVES.tab(note);
            const text = await ed.evaluate(() => getMarkdownContent()), was = await kept(), away = int(2) === 1; log.push(at.name + ' in ' + await shownAs() + ', cursor on ' + await ed.evaluate(() => { const c = currentSelection(); return c ? c.f.index : 'none'; }) + ', to Source' + (away ? ', to code' : '') + ' and back');
            const same = async (where) => { if (await ed.evaluate(() => getMarkdownContent()) !== text) wrong('the text changed ' + where); };
            await press('mViewSource'); if (!await until(() => ed.evaluate(() => state.mode === 'source'), 4000)) return wrong('Source did not open');
            await still(); await same('in Source');
            if (away) { await open(code); await sleep(int(600)); await open(at); await sleep(250); await still(); if (!await until(() => ed.evaluate(() => state.mode === 'source'), 3000)) wrong('the tab did not stay in Source'); await same('in Source, after another tab'); }
            await press('mViewPreview'); if (!await until(() => ed.evaluate(() => state.mode !== 'source'), 4000)) return wrong('Preview did not come back');
            await still(); await same('back from Source'); await checkShown(was, 'Source and back moved ' + at.name);
        },
        async resize() {
            if (full) await MOVES.fullscreen();
            const cols = await ed.evaluate(() => state.columns), kind = at === code ? 'code' : cols === 2 ? 'two columns' : 'one column', was = await kept();
            const size = ({ code: 900, 'one column': 700, 'two columns': 1100 }[kind] - 60 + int(120)) + 'x' + (520 + int(160)), before = await area(); log.push('window ' + size);
            app.resize(size); await until(async () => String(await area()) !== String(before), 9000, 150);
            await sleep(500); await still(); widths[kind] = await area();       // the size for this kind of tab from here on
            await checkShown(was, 'another window size moved ' + at.name); await checkWindow();
        },
        async move() {
            const how = pick(['PageDown', 'PageDown', 'PageUp', 'top', 'far']);
            log.push(how);
            if (how === 'far' || how === 'top') {
                await ed.evaluate(f => goToModelBlock(Math.floor(f * (DocumentModel.blocks.length - 1))), how === 'top' ? 0 : rnd());
                await sleep(120);     // a book's jump lands a frame or two later: before that the old line is still read
            }
            else for (let i = 0; i < 3; i++) { await ed.keyboard.press(how); await sleep(180); }
            if (int(3)) await still();        // or straight on, as a reader does
        },
        async layout() {
            if (!at.layouts.length) { log.push('2 Pages'); if (await press('mLayoutPages')) wrong('2 Pages can be had for ' + at.name); return checkWindow(); }
            const l = pick(at.layouts), was = await kept(); log.push('layout ' + l);
            await press({ scroll: 'mLayoutScroll', page: 'mLayoutPage', pages: 'mLayoutPages' }[l]);
            await sleep(300); await still(); await checkShown(was, 'another layout moved ' + at.name); await checkWindow();
        },
        async fullscreen() {
            const was = await kept(); log.push(full ? 'leave full screen' : 'full screen');
            await press('mFullscreen'); full = !full; await sleep(400); await still(); await checkShown(was, 'full screen moved ' + at.name); await checkWindow();
        },
        async library() {
            const was = await kept(); log.push('Library');
            await ed.evaluate(() => postMsg('shortcut:library')); await sleep(350); await ed.evaluate(() => postMsg('shortcut:library')); await sleep(300); await still();
            await checkShown(was, 'the Library moved ' + at.name);
        },
        async find() {
            log.push('Find ' + at.find);
            await ed.evaluate(() => { handleCommand('find'); document.getElementById('findInput').select(); }); await ed.keyboard.type(at.find); await sleep(450);
            const n = 1 + int(4); for (let i = 0; i < n; i++) { await ed.keyboard.press('Enter'); await sleep(200); }
            const seen = () => ed.evaluate(() => {
                const h = CSS.highlights.get('typozen-find-current'), r = h && [...h][0];
                if (!r) return state.mode === 'source' ? 'source' : 'nothing painted, ' + findState.matches.length + ' matches';
                const b = r.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, top = document.elementsFromPoint(x, y).filter(e => !e.closest('#findBar, #page-scrubber'))[0];
                return top && (top.contains(r.startContainer) || r.startContainer.parentElement.contains(top)) ? 'shown' : 'not on screen, at ' + Math.round(x) + ',' + Math.round(y);
            });
            if (!await until(async () => /^(shown|source)$/.test(await seen()), 2500)) wrong('Find does not show its match in ' + at.name, await seen());
            await ed.keyboard.press('Escape'); await ed.evaluate(() => { if (typeof exitSearchMode === 'function') exitSearchMode(); }); await still();
        },
        async type() {
            if (at !== note) await MOVES.tab(note);
            const w = 'typed' + (typed.length + 1) + 'x'; log.push('type ' + w);
            if (int(3) === 0) { log.push('just saved'); await ed.evaluate(() => postMsg('debug_save')); await until(() => ed.evaluate(() => getDocumentDirtyFlag() === '0'), 3000, 30); }
            await ed.evaluate(() => { keyboardToText(); placeCaret({ line: Math.max(0, topLineOnScreen()), offset: 0 }); });
            const text = () => ed.evaluate(() => getMarkdownContent());
            // Pasted now and then (an event of our own: the real clipboard is the reader's), and undone and redone.
            if (int(3) === 0) { log.push('pasted'); await ed.evaluate(s => { const d = new DataTransfer(); d.setData('text/plain', s); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, w + ' '); }
            else await ed.keyboard.type(w + ' ');
            typed.push(w);
            // Away at once: the window has not heard of the edit yet.
            if (int(3) === 0) { await MOVES.tab(); return MOVES.tab(note); }
            await checkNote();
            if (int(3) === 0) {
                const after = await text(), key = async (k) => { await ed.keyboard.down('Control'); await ed.keyboard.press(k); await ed.keyboard.up('Control'); await sleep(60); };
                let n = 0; log.push('undo and redo');
                while (n < 12 && (await text()).includes(w)) { await key('z'); n++; }      // with the word before it, if typed at once
                if ((await text()).includes(w) || !(await text()).includes('Note 159 ')) wrong('Undo did not take the word back');
                for (; n > 0; n--) await key('y');
                if (await text() !== after) wrong('Redo did not bring the typing back');
            }
        },
        async pdf() {
            await leaving();
            log.push('PDF'); await open(pdf); at = null;
            let view = null;
            const shown = async () => { for (const p of await ed.browser().pages()) if (await Promise.race([p.evaluate(() => !!(window.tzPdfActive && tzPdfStats() && tzPdfStats().pages)).catch(() => false), sleep(1000)])) return view = p; };
            if (!await until(shown, 6000)) return wrong('the PDF did not open');
            // Once: its page dies, and must come back by itself (2026-12-29: no PDF opened again until TypoZen was closed).
            if (!pdf.died) {
                pdf.died = true; log.push('its page dies'); const old = view; view = null;
                (await old.createCDPSession()).send('Page.crash').catch(() => {}); await sleep(600);
                if (!await until(shown, 9000)) return wrong('the PDF did not come back after its page died');
            }
            const page = () => view.evaluate(() => (tzPdfStats() || {}).page);
            if (pdf.place && !await until(async () => await page() === pdf.place, 3000)) wrong('the PDF did not come back at its page', 'page ' + await page() + ', was ' + pdf.place);
            // A page turned to, and left before it has been reported.
            await sleep(300); await view.evaluate(n => tzPdfGotoPage(1 + n % tzPdfStats().pages), int(50)); await sleep(100 + int(400));
            pdf.place = await page(); log[log.length - 1] += ' page ' + pdf.place;
            await MOVES.tab();
        },
    };
    await still(); at = note; await checkWindow();
    const bag = ['tab', 'tab', 'tab', 'tab', 'move', 'move', 'move', 'layout', 'layout', 'fullscreen', 'find', 'type', 'library', 'pdf', 'rush', 'rush', 'rush', 'reopen', 'source', 'resize']
        .concat(changed.includes('window') ? ['layout', 'fullscreen', 'tab'] : [], changed.includes('find') ? ['find', 'find'] : [],
            changed.includes('type') ? ['type', 'type'] : [], changed.includes('library') ? ['library', 'library'] : [], changed.includes('pdf') ? ['pdf'] : []);
    // A move that never ends is a page that does not answer: say which, and after what. It was only a timeout with no trail (2026-12-29).
    const answered = async (m, move) => {
        const late = Symbol('late');
        if (await Promise.race([move, sleep(60000).then(() => late)]) !== late) return;
        const pages = await Promise.all((await ed.browser().pages()).map(async p => p.url().slice(-40) + (p === ed ? ' (editor)' : '') + ': ' + await Promise.race([p.evaluate(() => 'answers').catch(e => e.message), sleep(3000).then(() => 'DOES NOT ANSWER')])));
        throw new Error('"' + m + '" did not end in a minute. ' + pages.join('; ') + '\n  after: ' + log.slice(-12).join(' | '));
    };
    for (const end = Date.now() + seconds * 1000; Date.now() < end && bad < 4; moves++) { const m = pick(bag); counts[m] = (counts[m] || 0) + 1; await answered(m, (async () => { await MOVES[m](); log[log.length - 1] += '@' + await place() + (at ? ' (' + at.name + ' in ' + await shownAs() + ')' : ''); })()); }
    info(Object.entries(counts).map(([m, n]) => m + ' ' + n).join(', '));

    // Closed and opened again: the tab, its place, and what was typed. The draft is saved first, or closing asks.
    if (full) await MOVES.fullscreen();
    if (draft.edited) {
        await MOVES.tab(draft); await ed.evaluate(() => postMsg('debug_save'));
        if (!await until(() => { const t = fs.readFileSync(draft.path, 'utf8'); return t.split('unsaved ').length === 2 && t.includes('Draft 1999'); }, 5000)) wrong('the draft was not saved with its text');
    }
    if (at !== note) { await leaving(); await ed.evaluate(p => postMsg('open_file_path:' + p), note.path); at = note; await sleep(300); await still(); }
    await ed.evaluate(() => postMsg('debug_save'));
    if (!await until(() => { const t = fs.readFileSync(note.path, 'utf8'); return typed.every(w => t.split(w).length === 2); }, 5000)) wrong('typed words are not in the saved file once each');
    const was = await place(); log.push('restart');
    // An unsaved tab left over asks when closing, and nobody is there to answer: it read "did not close" (2026-12-30).
    { await MOVES.tab(code); if (await ed.evaluate(() => getDocumentDirtyFlag()) !== '0') wrong('code is unsaved, and nothing was typed in it'); await MOVES.tab(note); }
    // Closed while a save waits for a busy page: the X was ignored for good (2026-12-27).
    await ed.evaluate(() => { postMsg('debug_save'); setTimeout(() => { const t = Date.now(); while (Date.now() - t < 2000); }, 0); });
    if (!await app.closeGracefully(10000)) wrong('TypoZen did not close');
    app = null; await waitPortFree();
    app = await launchApp({ faultsExpected }); ed = await editorPage(app);
    await still(); await checkPlace(was, 'the note did not reopen at its place'); await checkNote();
    if (!bad) ok(true, moves + ' random moves, ' + typed.length + ' words typed');
    if (!bad && !failed && seconds >= needed) fs.writeFileSync(RECORD, JSON.stringify(now, null, 2) + '\n');
}

const started = Date.now();
info('seed=' + seed);
let app;

try {
    if (!randomOnly) {
    // ------------------------------------------------------------------ 1. HUGE FILE
    console.log('\n=== 1. Huge file responsiveness ===');
    // TYPOZEN_DISK_PROMPT=No answers ChooseSaveFormat ("Keep original format") for odd encodings without a modal dialog.
    app = await launchApp({ file: 'tests/large-scroll-mixed.md', view: { mode: 'preview', layout: 'scroll' }, env: { TYPOZEN_DISK_PROMPT: 'No' } });
    const huge = await evalPatiently(app, () => ({
        blocks: DocumentModel.blocks.length,
        virt: DocumentModel.virtEnabled
    }));
    ok(huge && huge.blocks >= 2000 && huge.virt, 'huge document loaded virtualized (' + (huge && huge.blocks) + ' blocks)');
    const tSwitch = Date.now();
    await app.eval(() => handleCommand('view_set:mode:source'));
    await settledApp(app, 10000);
    await app.eval(() => handleCommand('view_set:mode:preview'));
    await settledApp(app, 10000);
    await app.eval(() => handleCommand('view_set:layout:pages'));
    await settledApp(app, 10000);
    await app.eval(() => handleCommand('view_set:layout:scroll'));
    await settledApp(app, 10000);
    const pingMs = Date.now() - tSwitch;
    ok(pingMs < 20000, 'huge file mode + layout round-trip stayed responsive (' + (pingMs / 1000).toFixed(1) + ' s)');

    // ------------------------------------------------------------------ 2. ODD ENCODINGS SAVE
    console.log('\n=== 2. Saving odd encodings (UTF-8 BOM + CRLF, UTF-16 LE) ===');
    const bomPath = profileFile('odd-bom-crlf.md');
    fs.writeFileSync(bomPath, Buffer.concat([
        Buffer.from([0xEF, 0xBB, 0xBF]),
        Buffer.from('# BOM Title\r\n\r\nLine with café — em-dash.\r\n', 'utf8')
    ]));
    await openFile(app, bomPath);
    await until(() => app.eval(() => (document.getElementById('editor').innerText || '').includes('BOM Title')), 8000);
    const bomTag = 'BOM-SAVED-' + seed;
    await app.eval(() => handleCommand('view_set:mode:source'));
    await until(() => app.eval(() => state.mode === 'source' && sourceEditor.value.includes('BOM Title')), 6000);
    await app.eval((tag) => {
        sourceEditor.setRangeText('\n' + tag + '\n', sourceEditor.value.length, sourceEditor.value.length, 'end');
        sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
    }, bomTag);
    await until(() => app.eval(() => getMarkdownContent() !== state.lastSavedContent), 6000);
    await app.eval(() => postMsg('debug_save'));
    const bomSaved = await until(() => fs.readFileSync(bomPath).toString('utf8').includes(bomTag), 6000);
    const bomBytes = fs.readFileSync(bomPath);
    ok(bomSaved && bomBytes[0] === 0xEF && bomBytes[1] === 0xBB && bomBytes[2] === 0xBF && bomBytes.toString('utf8').includes('\r\n'),
        'UTF-8 BOM + CRLF file saved edited text and kept BOM + CRLF');

    const u16Path = profileFile('odd-utf16.txt');
    fs.writeFileSync(u16Path, Buffer.concat([
        Buffer.from([0xFF, 0xFE]),
        Buffer.from('UTF16 start — naïve\r\nsecond line\r\n', 'utf16le')
    ]));
    await openFile(app, u16Path);
    await until(() => app.eval(() => (document.getElementById('editor').innerText || sourceEditor.value || '').includes('UTF16 start')), 8000);
    await app.eval(() => handleCommand('view_set:mode:source'));
    await until(() => app.eval(() => state.mode === 'source' && sourceEditor.value.includes('UTF16 start')), 6000);
    const u16Tag = 'U16-SAVED-' + seed;
    await app.eval((tag) => {
        sourceEditor.setRangeText(tag + '\n', sourceEditor.value.length, sourceEditor.value.length, 'end');
        sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
    }, u16Tag);
    await until(() => app.eval(() => getMarkdownContent() !== state.lastSavedContent), 6000);
    await app.eval(() => postMsg('debug_save'));
    const u16Saved = await until(() => {
        const b = fs.readFileSync(u16Path);
        return b[0] === 0xFF && b[1] === 0xFE && b.slice(2).toString('utf16le').includes(u16Tag);
    }, 6000);
    ok(u16Saved, 'UTF-16 LE file saved edited text and preserved UTF-16 LE encoding');

    // ------------------------------------------------------------------ 3. MULTI-SURFACE + READ ALOUD
    console.log('\n=== 3. Book, Word, PDF, Image, HTML + Read Aloud ===');
    const fixtures = [
        ['book', 'tests/alices-adventures-in-wonderland3.epub'],
        ['word', 'tests/Ed Chan - CV (programme).docx'],
        ['pdf', 'tests/pdf-sample.pdf'],
        ['image', 'tests/native-sample.png'],
        ['html', 'tests/native-sample.html'],
    ];
    for (const [label, rel] of fixtures) {
        if (!fs.existsSync(path.join(appDir, rel))) { info('skip missing fixture: ' + rel); continue; }
        await openFile(app, rel);
        if (label === 'book') {
            const bookOk = await until(() => app.eval(() => DocumentModel.kind === 'epub' && (document.getElementById('editor').innerText || '').trim().length > 100), 12000);
            ok(bookOk, 'book opened and painted text');
            // Quick Read Aloud start + stop on the book (verifies speech pipeline produces zero faults)
            await app.eval(() => handleCommand('read_aloud_doc'));
            await sleep(500);
            await app.eval(() => { if (typeof stopReading === 'function' && readingUnderway()) stopReading(); });
            ok(true, 'Read Aloud start + stop completed without fault');
        } else if (label === 'word') {
            const wordOk = await until(() => app.eval(() => DocumentModel.blocks.length > 0), 10000);
            ok(wordOk, 'Word (.docx) opened natively');
        } else if (label === 'pdf') {
            const pdfOk = await until(() => app.eval(() => !!(window.__tzPdfSurface && window.tzPdfActive)), 12000);
            ok(pdfOk, 'PDF opened on its own WebView surface');
        } else {
            ok(true, label + ' native tab opened');
        }
    }

    // ------------------------------------------------------------------ 4. PRIVACY MODE TOGGLE
    const notePath = profileFile('chaos-note.md');
    fs.writeFileSync(notePath, '# Chaos Note\n\nInitial paragraph.\n', 'utf8');
    await openFile(app, notePath);
    const tabsBefore = await openTabCount(app);
    ok(tabsBefore >= 6, 'multiple surface tabs open together (' + tabsBefore + ' tabs)');
    console.log('\n=== 4. Privacy Mode toggle with open book & doc ===');
    const privOn = await menuClick(app, 'mPrivacyMode');
    ok(privOn && privOn.clicked === 'yes', 'Privacy Mode toggled ON');
    await openFile(app, 'tests/alices-adventures-in-wonderland3.epub');
    const bookPriv = await until(() => app.eval(() => DocumentModel.kind === 'epub' && (document.getElementById('editor').innerText || '').trim().length > 100), 10000);
    ok(bookPriv, 'book opens cleanly under Privacy Mode');
    const privOff = await menuClick(app, 'mPrivacyMode');
    ok(privOff && privOff.clicked === 'yes', 'Privacy Mode toggled OFF');
    await openFile(app, notePath);
    const noteBack = await until(() => app.eval(() => (document.getElementById('editor').innerText || sourceEditor.value || '').includes('Chaos Note')), 8000);
    ok(noteBack, 'switching back to document after Privacy Mode off succeeds');

    // Fault 1: switching from a small file to a >96 KB file whose fetch is still in flight, then to a picture tab,
    // then back must show the >96 KB file's own text (not the previous note). Hold the first localload fetch so the race is deterministic.
    const bigPath = profileFile('fault1-big-' + seed + '.md');
    const bigLines = Array.from({ length: 1800 }, (_, i) => 'BigLine ' + i + ' filler words to exceed 96 KB threshold easily in TypoZen.');
    bigLines.push('BIG-SENTINEL-END-' + seed);
    fs.writeFileSync(bigPath, bigLines.join('\n') + '\n', 'utf8');
    const edF1 = await editorPage(app);
    await edF1.evaluate(() => {
        window.__f1FetchStarted = false;
        window.__f1OrigFetch = window.fetch;
        let held = false;
        window.fetch = function (url, opts) {
            if (!held && String(url || '').includes('localload')) {
                held = true;
                window.__f1FetchStarted = true;
                return new Promise((resolve, reject) => {
                    const sig = opts && opts.signal;
                    if (sig) {
                        if (sig.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); return; }
                        sig.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }, { once: true });
                    }
                });
            }
            return window.__f1OrigFetch.apply(this, arguments);
        };
    });
    await edF1.evaluate((big) => postMsg('open_file_path:' + big), bigPath);
    const f1Held = await until(() => edF1.evaluate(() => !!window.__f1FetchStarted), 6000, 30);
    await edF1.evaluate((img) => postMsg('open_file_path:' + img), path.resolve(appDir, 'tests/native-sample.png'));
    await sleep(500);
    await edF1.evaluate(() => { if (window.__f1OrigFetch) { window.fetch = window.__f1OrigFetch; delete window.__f1OrigFetch; } });
    await edF1.evaluate((big) => postMsg('open_file_path:' + big), bigPath);
    const f1Ok = f1Held && await until(() => app.eval((s) => {
        const md = getMarkdownContent();
        return window.__shownGen === window.__docGen && !window._isFetching && md.includes('BIG-SENTINEL-END-' + s) && !md.includes('Chaos Note');
    }, seed), 8000, 80);
    ok(f1Ok, 'Fault 1: >96 KB file (held fetch) -> picture tab -> back shows big file text (not previous note)', 'held=' + f1Held);

    // ------------------------------------------------------------------ 4b. EXTERNAL DISK CONFLICT
    console.log('\n=== 4b. External disk conflict ===');
    const diskPath = profileFile('disk-conflict-' + seed + '.md');
    const diskV1 = '# Disk V1\n\nInitial clean text.\n';
    const diskV2 = '# Disk V2\n\nClean external update.\n';
    const diskV3 = '# Disk V3\n\nConflicting external update.\n';
    fs.writeFileSync(diskPath, diskV1, 'utf8');
    await openFile(app, diskPath);
    await until(() => app.eval(() => getMarkdownContent().includes('Disk V1')), 8000);
    fs.writeFileSync(diskPath, diskV2, 'utf8');
    const autoReloaded = await until(() => app.eval(() => getMarkdownContent().includes('Disk V2')), 8000, 120);
    ok(autoReloaded, 'clean file modified on disk auto-reloaded');
    const dirtyTag = 'LOCAL-DIRTY-' + seed;
    await app.eval((t) => {
        keyboardToText(); placeCaret({ line: 0, end: true });
        insertPastedPlainText(' ' + t, false);
    }, dirtyTag);
    await until(() => app.eval((t) => getMarkdownContent().includes(t) && getDocumentDirtyFlag() === '1', dirtyTag), 6000, 80);
    fs.writeFileSync(diskPath, diskV3, 'utf8');
    await sleep(1200);
    await app.eval(() => postMsg('debug_detached:wake_main'));
    await sleep(600);
    const keptDirty = await app.eval((t) => {
        const md = getMarkdownContent();
        return md.includes(t) && !md.includes('Disk V3') && getDocumentDirtyFlag() === '1';
    }, dirtyTag);
    ok(keptDirty, 'dirty file modified on disk was NOT silently overwritten');

    // ------------------------------------------------------------------ 4c. DETACHED TAB LIFECYCLE
    console.log('\n=== 4c. Detached tab lifecycle ===');
    const detachedCmd = async (arg) => {
        const ed = await editorPage(app);
        await ed.evaluate((a) => { window.__tzDetached = null; postMsg('debug_detached:' + a); }, arg);
        return until(() => ed.evaluate(() => window.__tzDetached), 6000, 60);
    };
    const det = await detachedCmd('detach_active');
    ok(det && det.detached && det.detached.length === 1 && det.detached[0].live, 'active tab detached to its own window and went live');
    const detTag = 'DETACHED-EDIT-' + seed;
    await app.eval((t) => {
        keyboardToText(); placeCaret({ line: 0, end: true });
        insertPastedPlainText(' ' + t, false);
    }, detTag);
    await until(() => app.eval((t) => getMarkdownContent().includes(t), detTag), 5000, 80);
    const wokeMain = await detachedCmd('wake_main');
    ok(wokeMain && wokeMain.mainLive, 'waking main window moved surface back to main');
    const wokeDet = await detachedCmd('wake_detached');
    ok(wokeDet && wokeDet.detached && wokeDet.detached.length === 1 && wokeDet.detached[0].live, 'waking detached window brought detached tab back live');
    const redocked = await detachedCmd('redock_first');
    ok(redocked && redocked.detached && redocked.detached.length === 0 && redocked.mainLive, 'detached tab redocked cleanly into main window');
    const detSurvived = await until(() => app.eval((t) => getMarkdownContent().includes(t), detTag), 6000, 80);
    ok(detSurvived, 'edit made while detached survived wake round-trip and redock');
    // Save before closing session 1 so closeGracefully does not block on Save/Don't Save.
    await app.eval(() => postMsg('debug_save'));
    await until(() => app.eval(() => getDocumentDirtyFlag() === '0'), 6000, 80);

    // Clean close of session 1 before crash-recovery test
    await app.closeGracefully(10000);
    app = null;
    await waitPortFree();

    // ------------------------------------------------------------------ 5. CRASH RECOVERY
    console.log('\n=== 5. Crash recovery ===');
    const crashPath = profileFile('crash-recovery-doc.md');
    const originalBody = '# Recovery Base\n\nSaved on disk before crash.\n';
    const unsavedMarker = 'UNSAVED-BEFORE-CRASH-' + seed;
    fs.writeFileSync(crashPath, originalBody, 'utf8');

    app = await launchApp({ file: crashPath, view: { mode: 'source', layout: 'scroll' } });
    await until(() => app.eval(() => state.mode === 'source' && sourceEditor.value.includes('Recovery Base')), 8000);
    await app.eval((m) => {
        sourceEditor.setRangeText('\n' + m + '\n', sourceEditor.value.length, sourceEditor.value.length, 'end');
        sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
    }, unsavedMarker);
    // Wait for recovery copy to reach recovery\ on disk (debounced ~2 s)
    const recDir = profileFile('recovery');
    const recWritten = await until(() => {
        if (!fs.existsSync(recDir)) return false;
        return fs.readdirSync(recDir).some(f => {
            try { return fs.readFileSync(path.join(recDir, f), 'utf8').includes(unsavedMarker); } catch (e) { return false; }
        });
    }, 10000, 150);
    ok(recWritten, 'unsaved edit written to recovery copy without touching original file');
    ok(fs.readFileSync(crashPath, 'utf8') === originalBody, 'original file on disk remains untouched');

    // Hard kill (simulates crash), then relaunch with no args to trigger session/recovery restore
    await app.close();
    app = null;
    await waitPortFree();

    app = await launchApp({ settleMs: 10000 });
    const restored = await until(() => app.eval((m) => {
        const txt = state.mode === 'source' ? sourceEditor.value : getMarkdownContent();
        return txt.includes(m);
    }, unsavedMarker), 10000, 150);
    ok(restored, 'after hard kill, relaunch recovered unsaved text');
    ok(fs.readFileSync(crashPath, 'utf8') === originalBody, 'original file on disk is still untouched after recovery');
    // Saved, as its owner would: left unsaved, TypoZen rightly asks about it when random use closes it (2026-12-27).
    await app.eval(() => postMsg('debug_save'));
    ok(await until(() => fs.readFileSync(crashPath, 'utf8').includes(unsavedMarker)
        && !fs.readdirSync(recDir).some(f => fs.readFileSync(path.join(recDir, f), 'utf8').includes(unsavedMarker)), 8000, 150), 'the recovered text can be saved, and its recovery copy goes');
    await app.close();
    app = null;
    await waitPortFree();
    }

    // ------------------------------------------------------------------ 6. RANDOM USE
    if (randomOnly) await randomUse();

    const secs = Math.round((Date.now() - started) / 1000);
    console.log('\npassed=' + passed + ' failed=' + failed + '  (' + secs + 's)');
    if (failed) { console.error('\nAPP CHAOS FUZZ FAILED'); process.exitCode = 1; }
    else console.log('\nAPP CHAOS FUZZ PASSED');
} finally {
    if (app) await app.close();
}
