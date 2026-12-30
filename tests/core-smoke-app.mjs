/**
 * The smoke test: one working session in the real app (docs/proposal-smoke-test.md).
 *
 * `want` is this test's own copy of the document. Each action says what it changes there, and the app's
 * text, what is painted, and after a save the file, are compared with it. The first thing wrong ends the run.
 *
 *   RUN_APP_E2E=1 node tests/core-smoke-app.mjs [seed]
 *   ... --quick                          a small build: a book, and the round in 2 pages
 *   SMOKE_EXPLORE=1   goes on after a difference, taking the app's text: for writing the test only
 */
import fs from 'fs';
import path from 'path';
import { launchApp, hands, profileFile, profileDir, appDir } from './app-harness.mjs';
import { settledApp, goToLine, sleep } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const QUICK = process.argv.includes('--quick') || process.env.SMOKE_QUICK === '1';
const ONLY = (process.env.SMOKE_STEPS || '').split(',').filter(Boolean);      // for writing the test: some steps alone
const does = (step) => ONLY.length ? ONLY.includes(step) : true;
const EXPLORE = process.env.SMOKE_EXPLORE === '1';
const SEED = Number(process.argv.slice(2).find(a => /^\d+$/.test(a)) || Date.now() % 1000000);
let seed = SEED;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const int = (n) => Math.floor(rnd() * n);
const pick = (a) => a[int(a.length)];

const t0 = Date.now();
const at = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5) + 's ';
const hardStop = setTimeout(() => { console.error(at() + 'over the hard stop'); process.exit(2); }, Number(process.env.SMOKE_STOP || 90) * 1000);
let app = null, main = null, hand = null, checks = 0, wrong = 0, want = '', lastStep = 0;
const say = (m) => { console.log(at() + m + (lastStep ? '  (' + (Date.now() - lastStep) + ' ms)' : '')); lastStep = Date.now(); };
class Wrong extends Error { }
function fail(what, detail) {
    wrong++;
    console.error(at() + 'FAIL ' + what + (detail ? '\n       ' + detail : ''));
    if (!EXPLORE) throw new Wrong(what);
}
const ok = (cond, what, detail) => { checks++; if (!cond) fail(what, detail); };
async function until(fn, ms = 4000, every = 25) {
    for (const end = Date.now() + ms; ;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(every); }
}

const kb = () => main.keyboard;
async function chord(keys) {
    const k = keys.split('+'), last = k.pop();
    for (const m of k) await kb().down(m);
    await kb().press(last);
    for (const m of k.reverse()) await kb().up(m);
}
const type = (s) => kb().type(s);
const ev = (fn, ...a) => main.evaluate(fn, ...a);
let sent = null;      // cleared by a restart: see start()
/** Is the app's text this? Compared in the page: the large document is 215 KB. */
async function isText(t) {
    if (sent !== t) { await ev(t => { window.__smoke = t.replace(/\n+$/, ''); }, t); sent = t; }
    return ev(() => getMarkdownContent(false).replace(/\n+$/, '') === window.__smoke);
}
const text = () => ev(() => getMarkdownContent(false));
const trimEnd = (s) => s.replace(/\n+$/, '');
function difference(is, should) {
    const a = should.split('\n'), b = is.split('\n');
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    let x = a.length, y = b.length; while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
    return 'line ' + (i + 1) + ': is ' + JSON.stringify(b.slice(i, y)).slice(0, 500) + '\n       should be ' + JSON.stringify(a.slice(i, x)).slice(0, 500);
}
async function same(what) {
    checks++;
    if (await until(() => isText(want), 1500)) return;
    const is = await text();
    fail(what, difference(trimEnd(is), trimEnd(want)));
    want = is;
}
/** One action: what is done, and what it makes of the document. */
async function act(what, run, from, to) {
    if (from !== undefined) {
        if (want.split(from).length !== 2) { fail('the test itself: ' + JSON.stringify(from) + ' is there ' + (want.split(from).length - 1) + ' times, before "' + what + '"'); }
        want = want.replace(from, () => to);
    }
    const s = Date.now();
    await run();
    if (EXPLORE) console.log('        ' + what + ' ' + (Date.now() - s) + ' ms');
    await same(where + what);
    // And drawn as it is: the lines changed, without their marks. Not a table, or a line with a picture in it.
    const at0 = to ? want.indexOf(to) : -1;
    if (at0 >= 0) for (const line of want.slice(want.lastIndexOf('\n', at0 - 1) + 1, (want + '\n').indexOf('\n', at0 + to.length)).split('\n')) {
        if (!line.trim() || /^\||!\[/.test(line)) continue;
        const plain = line.replace(/^(- |## )/, '').replace(/[*`]/g, '');
        checks++;
        if (!await until(() => ev(t => [...editor.querySelectorAll('.block')].some(b => b.innerText.replace(/\n+$/, '') === t || b.innerText.split('\n').includes(t)), plain), 1500))
            fail(where + what + ': not painted as it is', JSON.stringify(plain) + ' is ' + JSON.stringify(await ev(t => ([...editor.querySelectorAll('.block')].find(b => b.innerText.replace(/\s/g, '').includes(t)) || {}).innerText, plain.replace(/\s/g, '').slice(0, 12))));
    }
}
let where = '';

/** Where some words are painted, whole and inside the window. */
const spot = (words, last) => ev((words, last) => {
    const v = editor.getBoundingClientRect(), w = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
        const i = n.data.indexOf(words); if (i < 0) continue;
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + words.length);
        const all = r.getClientRects(), b = last ? all[all.length - 1] : all[0];
        if (b && b.width && b.top >= v.top - 3 && b.bottom <= Math.min(v.bottom, innerHeight - 6) && b.left >= v.left && b.right <= v.right) return { x: b.left, y: b.top + b.height / 2, w: b.width, right: b.right };
    }
    return null;
}, words, !!last);
async function see(words, last) {
    let p = await until(() => spot(words, last), 250);
    // Not on this page: the wheel, towards it, as a reader would.
    for (let i = 0; !p && i < 12; i++) {
        const v = await ev((words) => {
            const m = document.getElementById('main-container').getBoundingClientRect(), g = editor.getBoundingClientRect();     // in scroll the editor is as tall as the document
            const e = { left: Math.max(m.left, g.left), right: Math.min(m.right, g.right), top: Math.max(m.top, g.top), bottom: Math.min(m.bottom, g.bottom, innerHeight) }; e.width = e.right - e.left; e.height = e.bottom - e.top;
            const on = [...editor.querySelectorAll('.block[data-model-index]')].filter(b => [...b.getClientRects()].some(r => r.height && r.bottom > e.top + 4 && r.top < e.bottom - 4 && r.right > e.left && r.left < e.right)).map(b => +b.getAttribute('data-model-index'));
            const n = DocumentModel.blocks.findIndex(b => b.raw.replace(/\*/g, '').includes(words));
            return { x: e.left + e.width / 2, y: e.top + e.height / 2, h: e.height, dir: n < 0 ? 0 : n < on[0] ? -1 : n > on[on.length - 1] ? 1 : 2 };
        }, words);
        if (!v.dir) break;
        if (v.dir === 2) v.dir = i < 3 ? 1 : -1;       // the line is split over two pages: the next one, else the one before
        await main.mouse.move(v.x, v.y); await main.mouse.wheel({ deltaY: v.dir * Math.max(120, Math.min(300, v.h / 3)) });
        await sleep(60); await settledApp(app, 2000);
        p = await spot(words, last);
    }
    if (!p) { fail(where + 'not on the screen: ' + JSON.stringify(words)); throw new Wrong('cannot go on'); }
    return p;
}
const caretBefore = async (words) => { const p = await see(words); await main.mouse.click(p.x + 1, p.y); };
const caretAfter = async (words) => { const p = await see(words, true); await main.mouse.click(p.right - 1, p.y); };
const doubleClick = async (word) => {
    const p = await see(word);
    await main.mouse.click(p.x + p.w / 2, p.y, { count: 2, delay: 15 });
    ok(await until(async () => (await ev(() => String(getSelection()))).trim() === word, 1500), where + 'a double-click selects ' + word, await ev(() => String(getSelection())));
};
async function saved(file, eol, what) {
    let is = '';
    const should = trimEnd(want).replace(/\n/g, eol);
    checks++;
    const good = await until(() => { try { is = fs.readFileSync(file, 'utf8'); } catch (e) { return false; } return is.replace(/[\r\n]+$/, '') === should; }, 5000);
    if (!good) fail(what, difference(is.replace(/\r\n/g, '\n').replace(/\n+$/, ''), trimEnd(want)) + (is.includes('\r\n') !== (eol === '\r\n') ? '\n       and the line ends changed' : ''));
}

// ------------------------------------------------------------------ what is written
const PIC = 'large-scroll-mixed-assets/image-20260730-193422.png';
const NOTE = ['## Amber harbour', '', 'The quiet lantern burns beside the old window.', 'Seven wizards boil their morning tea.', 'Then `let  amber` in code.', 'A crimson ribbon here.', '',
    '- maple item', '- cedar item', '- birch item', '', '| Name | Amount |', '| --- | --- |', '| violet | twelve |', '| saffron | thirty |', '',
    'Before ![](' + PIC + ') after.', '', 'Marble closes the note.'].join('\n');

const menu = (item) => main.evaluate(i => postMsg('debug_menu:click:' + i), item);
/** What is painted as highlighted in the line that has this word. */
const highlighted = (word) => ev((word) => {
    for (const [name, set] of CSS.highlights) if (!/find|spell/.test(name)) for (const r of set) {
        const b = r.startContainer.parentElement && r.startContainer.parentElement.closest('.block');
        if (b && b.innerText.includes(word) && String(r)) return String(r);
    }
    return '';
}, word);

/** The writing round, on the note where it now is in the large document. */
async function round(n) {
    const extra = pick(['copper', 'silver', 'velvet', 'walnut']) + n, start = want;
    // In reading order: page turns are what takes time. A double-click takes the space after the word with it.
    const word = pick(['loud', 'dim']), over = pick(['hazel', 'olive']);
    await act('typing at the end of a line', async () => { await caretAfter('old window.'); await kb().press('End'); await type(' And ' + extra + ' too.'); }, 'old window.', 'old window. And ' + extra + ' too.');
    await act('two spaces between words', async () => { await caretBefore('burns'); await type('  '); }, 'lantern burns', 'lantern   burns');
    await act('typing over a word', async () => { await doubleClick('quiet'); await type(word + ' '); }, 'quiet lantern', word + ' lantern');
    await act('a line of only spaces', async () => { await caretAfter(extra + ' too.'); await kb().press('End'); await kb().press('Enter'); await type('    '); await kb().press('Enter'); await type('After blanks.'); }, extra + ' too.', extra + ' too.\n    \nAfter blanks.');
    await act('spaces at the end of a line', async () => { await caretAfter('morning tea.'); await kb().press('End'); await type('   '); }, 'morning tea.', 'morning tea.   ');
    await act('spaces at the start of a line', async () => { await caretBefore('Seven'); await kb().press('Home'); await type('  '); }, 'Seven wizards', '  Seven wizards');
    await act('Enter inside a line', async () => { await caretBefore('boil'); await kb().press('Enter'); }, 'wizards boil', 'wizards \nboil');
    await act('Backspace joins it again', () => kb().press('Backspace'), 'wizards \nboil', 'wizards boil');
    await act('bold', async () => { await doubleClick('wizards'); await chord('Control+b'); }, 'Seven wizards boil', 'Seven **wizards** boil');
    await act('italic inside bold', async () => { await doubleClick('wizards'); await chord('Control+i'); }, '**wizards**', '***wizards***');
    await act('copy a word into another sentence', async () => { await doubleClick('beside'); await chord('Control+c'); await sleep(80); await caretBefore('blanks'); await chord('Control+v'); }, 'After blanks.', 'After beside blanks.');
    await act('cut a word, paste it elsewhere', async () => { await doubleClick('morning'); await chord('Control+x'); await sleep(80); await caretBefore('blanks.'); await chord('Control+v'); }, 'After beside blanks.\n  Seven ***wizards*** boil their morning tea.', 'After beside morning blanks.\n  Seven ***wizards*** boil their tea.');
    await act('a misspelled word', async () => { await caretAfter('morning blanks.'); await kb().press('End'); await type(' We recieve it.'); }, 'morning blanks.', 'morning blanks. We recieve it.');
    await act('corrected from its bar', async () => {
        await doubleClick('recieve');
        const fix = await until(() => ev(() => {
            const b = [...document.querySelectorAll('#selPop:not([hidden]) [data-spell-fix="receive"]')][0]; if (!b) return null;
            const r = b.getBoundingClientRect(), p = document.getElementById('selPop').getBoundingClientRect();
            return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, inside: p.left >= 0 && p.top >= 0 && p.right <= innerWidth && p.bottom <= innerHeight, at: [p.left, p.top, p.right, p.bottom, innerWidth, innerHeight].map(Math.round).join(' ') } : null;
        }), 3000);
        ok(fix, where + 'a misspelled word offers its correction'); if (!fix) return;
        ok(fix.inside, where + 'the bar is inside the window', fix.at);
        await main.mouse.click(fix.x, fix.y);
    }, 'recieve', 'receive');
    await act('a letter between two spaces in code', async () => { await caretBefore('amber'); await kb().press('ArrowLeft'); await type('q'); }, '`let  amber`', '`let q amber`');
    // A highlight stays on its words, whatever is done before them.
    await doubleClick('ribbon'); await chord('Control+Shift+M');
    ok(await until(async () => /^ribbon ?$/.test(await highlighted('ribbon')), 2000), where + 'the highlight is on its word', await highlighted('ribbon'));
    await act('Enter before a highlight', async () => { await caretBefore('crimson'); await kb().press('Enter'); }, 'A crimson ribbon', 'A \ncrimson ribbon');
    ok(await until(async () => /^ribbon ?$/.test(await highlighted('ribbon')), 2000), where + 'the highlight goes with its word', await highlighted('ribbon'));
    await act('undone', () => chord('Control+z'), 'A \ncrimson ribbon', 'A crimson ribbon');
    ok(await until(async () => /^ribbon ?$/.test(await highlighted('ribbon')), 2000), where + 'and comes back with it', await highlighted('ribbon'));
    await doubleClick('ribbon'); await chord('Control+Shift+M');
    ok(await until(async () => !await highlighted('ribbon'), 2000), where + 'and can be taken off', await highlighted('ribbon'));
    await act('Shift+arrows, typed over', async () => { await caretBefore('maple'); await kb().down('Shift'); for (let i = 0; i < 5; i++) await kb().press('ArrowRight'); await kb().up('Shift'); await type(over); }, 'maple item', over + ' item');
    await act('Enter in a list', async () => { await caretAfter('cedar item'); await kb().press('End'); await kb().press('Enter'); await type('willow item'); }, '- cedar item', '- cedar item\n- willow item');
    await act('typing in a cell, Tab to the next', async () => { await caretAfter('twelve'); await kb().press('End'); await type(' more'); await kb().press('Tab'); await kb().press('End'); await type(' red'); }, '| violet | twelve |\n| saffron |', '| violet | twelve more |\n| saffron red |');
    await act('typing beside a picture', async () => { await caretBefore('after.'); await type('just '); }, ') after.', ') just after.');
    if (n === 1 && !QUICK) await act('typing after a picture, after Source and back', async () => {
        await caretBefore('just after.'); await kb().press('ArrowLeft');
        await menu('mViewSource'); ok(await until(() => ev(() => state.mode === 'source'), 3000), where + 'Source comes');
        await menu('mViewPreview'); ok(await until(() => ev(() => state.mode !== 'source'), 3000), where + 'Preview comes back'); await settledApp(app, 3000);
        await type('Q');
    }, ') just after.', ')Q just after.');
    await act('Delete joins two lines', async () => { await caretAfter('closes the note.'); await kb().press('End'); await kb().press('Enter'); await type('Last.'); await kb().press('Home'); await kb().press('ArrowLeft'); await kb().press('Delete'); }, 'closes the note.', 'closes the note.Last.');
    if (n > 1 || QUICK) return;           // in the other layouts, taking the note out again undoes it all
    const end = want; let steps = 0;
    // Every step back is kept, and every step forward has to give the same text again.
    const keep = () => ev(() => { (window.__steps = window.__steps || []).push(getMarkdownContent(false)); });
    await ev(() => { window.__steps = []; });
    for (want = start; steps < 120 && !await isText(start); steps++) { await keep(); await chord('Control+z'); }
    await same(where + 'undoing everything (' + steps + ' steps)');
    for (let i = steps - 1; i >= 0; i--) {
        await chord('Control+y');
        const good = await until(() => ev(i => getMarkdownContent(false) === window.__steps[i], i), 1000);
        ok(good, where + 'redo step ' + (steps - i) + ' of ' + steps + ' is what was undone', good ? '' : difference(await text(), await ev(i => window.__steps[i], i)));
    }
    want = end; await same(where + 'redoing everything (' + steps + ' steps)');
    say(where + 'undone and redone, ' + steps + ' steps');
}

const openFile = (file) => main.evaluate(p => postMsg('open_file_path:' + p), file);
/** The page that shows these words, and where: a PDF, and a web page, have one of their own. */
async function shownIn(words, ms = 6000) {
    return until(async () => {
        for (const page of await app.browser.pages()) {
            try {
                const at = await page.evaluate((words) => {
                    if (document.visibilityState === 'hidden') return null;        // a tab that is not in front
                    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                    for (let n; (n = w.nextNode());) {
                        const i = n.data.indexOf(words); if (i < 0) continue;
                        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + words.length);
                        const b = r.getClientRects()[0];
                        if (b && b.width && b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth) {
                            const x = b.left + b.width / 2, y = b.top + b.height / 2, over = document.elementFromPoint(x, y), side = over && over.closest('#sidebar');
                            if (!side || side.contains(n)) return { x, y };         // the page before may lie behind the sidebar
                        }
                    }
                    return null;
                }, words);
                if (at) return { page, ...at };
            } catch (e) { /* a page that is going */ }
        }
        return null;
    }, ms, 60);
}
const keys = async (page, mod, key) => { await page.keyboard.down(mod); await page.keyboard.press(key); await page.keyboard.up(mod); };

/** From code, a web page, a PDF and a book into the note: selected with the mouse, Ctrl+C there, Ctrl+V here. Word is only shown. */
async function collect(note) {
    where = 'collecting: ';
    const web = profileFile('docs/web.html'), code = profileFile('docs/code.js');
    fs.writeFileSync(web, '<!doctype html><meta charset="utf-8"><title>Web</title><h1>Web sample</h1><p>A <a href="https://example.com/">river bridge</a> stands there.</p>');
    fs.writeFileSync(code, 'function harbour() {\n    const boats = 3;\n        return boats;\n}\n');
    const own = (f) => path.join(appDir, 'tests', f);
    const sources = [
        ['Word', own('smoke-sample.docx'), 'Granite steps', ''],
        ['code', code, 'boats', '    const boats = 3;'],
        ['a web page', web, 'stands there', 'A [river bridge](https://example.com/) stands there.'],
        ['PDF', own('pdf-sample.pdf'), 'counted gulls', 'counted gulls.'],
        ['a book', own('alices-adventures-in-wonderland3.epub'), 'surprised, that', 'surprised'],
    ];
    const before = sources.map(x => fs.readFileSync(x[1]));
    want = trimEnd(fs.readFileSync(note, 'utf8'));
    for (const [kind, file, words, text] of sources) {
        await openFile(file);
        if (kind === 'a book') await inBook(main);         // the word looked up is the one copied
        const s = await shownIn(words); ok(s, where + kind + ' shows its text'); if (!s || !text) continue;
        if (kind !== 'a book') {
            ok(await until(async () => {
                const p = await shownIn(words, 500); if (!p) return false;
                await p.page.mouse.click(p.x, p.y, { count: 3, delay: 10 }); await sleep(60);
                return p.page.evaluate(w => String(getSelection()).includes(w), words);
            }, 3000, 150), where + 'a triple-click selects the line in ' + kind);
        }
        const seq = await hand('seq'); await keys(s.page, 'Control', 'c');
        ok(await until(async () => await hand('seq') !== seq, 3000), where + 'Ctrl+C in ' + kind); await sleep(60);
        await openFile(note); ok(await shownIn('A first note'), where + 'back in the note after ' + kind);
        await settledApp(app, 2000); await caretAfter('A first note'); await until(() => main.evaluate(() => document.hasFocus()), 2000); await chord('Control+End');
        want = trimEnd(want) + '\n' + text;
        await act('pasted from ' + kind, async () => { await kb().press('Enter'); await chord('Control+v'); });
        if (kind === 'code') {
            await chord('Control+w'); ok(await hand('press', 'Cancel'), where + 'closing asks about unsaved text');
            await sleep(100); await same(where + 'Cancel keeps it');
        }
    }
    await chord('Control+s'); await saved(note, '\n', where + 'the note is saved');
    // Round all the tabs without waiting: each has its own words again.
    for (const [kind, file, words] of [...sources].reverse()) { await openFile(file); if (int(2)) await sleep(int(200)); }
    ok(await shownIn(sources[0][2]), where + 'after going quickly through the tabs, Word shows its text');
    for (const [kind, file, words] of sources.slice(2, 4)) { await openFile(file); ok(await shownIn(words), where + kind + ' still shows its text'); }
    ok(sources.every((x, i) => fs.readFileSync(x[1]).equals(before[i])), where + 'no source was changed');
    say('collected from ' + sources.length + ' kinds of file');
}
/** In the book: the words' bar with the dictionary, a chapter from the Outline. What the old smoke test looked at too. */
async function inBook(page) {
    // It may open on its cover, a picture: the chapter below is what shows its text.
    ok(await until(() => page.evaluate(() => DocumentModel.kind === 'epub' && DocumentModel.blocks.length > 500), 8000), 'the book opens'); await settledApp(app, 3000);
    ok(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tz-align').trim()) === 'justify', 'the book is justified');
    ok(await page.evaluate(() => {
        const p = document.createElement('p'); p.className = 'block'; p.lang = 'en'; p.textContent = 'incomprehensibility';
        p.style.cssText = 'width:80px;margin:0;overflow-wrap:normal;hyphens:auto'; editor.appendChild(p);
        const n = p.offsetHeight / (parseFloat(getComputedStyle(p).lineHeight) || 20); p.remove(); return n > 1.5;
    }), 'a long word breaks: the hyphenation dictionary is there');
    await menu('mSidebarOutline'); await sleep(100);
    const ch = await shownIn('CHAPTER II.'); ok(ch, 'the Outline has the chapters'); if (!ch) return;
    await page.mouse.click(ch.x, ch.y);
    const w = await shownIn('surprised, that'); ok(w, 'a chapter from the Outline is on the screen'); if (!w || QUICK) return;
    await sleep(200); await settledApp(app, 4000); const word = await shownIn('surprised');
    await page.mouse.click(word.x, word.y, { count: 2, delay: 15 });
    let was = '';        // standing still: it moves a little as it comes
    const b = await until(async () => {
        const now = await page.evaluate(() => { const e = document.getElementById('selPopLookup'), r = e && !e.hidden && e.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
        const same = now && JSON.stringify(now) === was; was = JSON.stringify(now); return same && now;
    }, 3000, 120);
    ok(b, 'the bar comes for a word in the book'); if (!b) return;
    await page.mouse.click(b.x, b.y);
    const said = await until(() => page.evaluate(() => { const e = document.getElementById('selPopBody'); return !e.hidden && e.innerText.length > 12 && e.innerText; }), 3000);
    if (!said && EXPLORE) console.log(await page.evaluate(() => { const p = document.getElementById('selPop'), e = document.getElementById('selPopBody'); return JSON.stringify([p.hidden, e.hidden, e.innerText, document.elementFromPoint(20, 20).id]); }), JSON.stringify(b));
    ok(said && /surpris|astonish|wonder/i.test(said), 'and Look up says what it means', JSON.stringify(said));
}
const panelSays = async (item, words, what) => {
    await menu(item);
    ok(await until(() => main.evaluate(w => new RegExp(w).test([...document.querySelectorAll('[role=dialog],#sidebar')].filter(d => d.offsetWidth).map(d => d.innerText).join('\n')), words.source), 3000), what);
};
let kept = false;
const start = async () => { app = await launchApp({ settleMs: 0 }); main = app.page; sent = null; await settledApp(app, 8000); };
try {
    console.log('smoke test, seed ' + SEED + ', ' + (process.env.TYPOZEN_EXE || 'project build'));
    fs.mkdirSync(profileFile('docs/large-scroll-mixed-assets'), { recursive: true });
    fs.copyFileSync(path.join(appDir, 'tests', PIC), profileFile('docs/' + PIC));
    const big = profileFile('docs/large.md'), note = profileFile('docs/note.md'), first = profileFile('docs/first-note.md');
    fs.copyFileSync(path.join(appDir, 'tests/large-scroll-mixed.md'), big);
    fs.writeFileSync(note, NOTE + '\n');
    const plain = await hands(() => app);
    hand = async (...a) => { const s = Date.now(), r = await plain(...a); if (EXPLORE) console.log('        ' + a[0] + ' ' + (a[0] === 'press' ? a[1] : '') + ' ' + (Date.now() - s) + ' ms ' + r.slice(0, 200)); return r; };
    await start(); say('started');
    const held = await hand('keep');
    if (held === 'busy') throw new Error('nothing can be copied: is the PC locked? Unlock it and run this again. THE APP WAS NOT TESTED.');
    kept = true;
    const lines = trimEnd(fs.readFileSync(big, 'utf8').replace(/\r\n/g, '\n')).split('\n');

    if (!QUICK && does('new')) {
    // ---- 1. a new note, closed twice, saved for the first time
    where = '1 new note: ';
    await ev(() => editor.focus());
    await chord('Control+n'); await sleep(300); await ev(() => editor.focus());
    want = 'A first note\nwith  two spaces.';
    await act('typing', async () => { await type('A first note'); await kb().press('Enter'); await type('with  two spaces.'); });
    await chord('Control+w');
    ok(await hand('press', 'Save'), where + 'closing asks about unsaved text');
    ok(await hand('save', first, 6000), where + 'the Save As window comes');
    await saved(first, '\n', where + 'the file holds what was typed');
    say('1 new note, first save');
    } else fs.writeFileSync(first, 'A first note\nwith  two spaces.\n');
    if (!QUICK && does('collect')) { await openFile(first); await shownIn('A first note'); await collect(first); }
    if (QUICK || ONLY.includes('book')) { await openFile(path.join(appDir, 'tests/alices-adventures-in-wonderland3.epub')); await inBook(main); say('a book'); }

    // ---- 3. the note into the large document, three layouts
    if (does('rounds')) {
    await openFile(note); await until(async () => /Amber harbour/.test(await text()), 5000); await settledApp(app, 4000);
    await openFile(big); await until(async () => (await text()).length > 100000, 8000); await settledApp(app, 5000);
    want = fs.readFileSync(big, 'utf8').replace(/\r\n/g, '\n');
    await same('the large document opens');
    say('both open');
    // The note, copied from its own tab, into the middle; in 2 pages first.
    where = '2 pages: ';
    await chord('Control+Shift+Tab'); ok(await until(async () => /^## Amber harbour/.test(await text()), 4000), where + 'the note\'s tab comes');
    await main.evaluate(() => editor.focus()); await chord('Control+Home'); await chord('Control+a'); await chord('Control+c'); await sleep(120);
    await chord('Control+Tab');
    ok(await until(() => isText(want), 4000), where + 'and the large one again');
    await menu('mLayoutPages'); await sleep(100); await settledApp(app, 5000);
    let line = 900 + int(2700); while (!(/^Line/.test(lines[line]) && /^Line/.test(lines[line + 1]))) line++;
    ok(await goToLine(main, lines[line]), where + 'going to a line in the middle');
    const before = want;
    await act('the whole note is pasted', async () => { await caretAfter(lines[line].slice(-12)); await kb().press('End'); await kb().press('Enter'); await chord('Control+v'); }, lines[line], lines[line] + '\n' + NOTE);
    await settledApp(app, 3000);
    const pasted = want;
    say(where + 'pasted at line ' + (line + 1));
    const undoTo = async (t, what) => { let k = 0; for (; k < 80 && !await isText(t); k++) await chord('Control+z'); want = t; await same(where + what + ', ' + k + ' steps'); };
    for (const [n, name, item] of [[1, '2 pages', ''], [2, '1 page', 'mLayoutPage'], [3, 'scroll', 'mLayoutScroll']].slice(0, QUICK ? 1 : 3)) {
        if (item) {
            // What was done in one layout is undone in the next.
            await menu(item); await sleep(100); await settledApp(app, 5000); where = name + ': ';
            await undoTo(pasted, 'undoing what was done in the layout before'); await settledApp(app, 2000);
        }
        await round(n);
        if (n !== 2) { await chord('Control+s'); await saved(big, '\r\n', where + 'the whole file after the round'); }
        say(where + 'the round, ' + checks + ' checks so far');
    }
    if (!QUICK) { await undoTo(before, 'the note taken out again'); await chord('Control+s'); await saved(big, '\r\n', where + 'the file is what it was'); say('the note taken out again'); }
    }
    if (!QUICK && does('after')) {
        // ---- the look changed and put back; found again; closed and started again
        where = 'after: ';
        await openFile(big); await until(async () => (await text()).length > 100000, 8000); await chord('Control+s'); await settledApp(app, 3000);
        await menu('mLayoutPages'); ok(await until(() => main.evaluate(() => isPaginatedLayout()), 3000), where + '2 pages are on');
        await menu('mResetView'); ok(await until(async () => !await main.evaluate(() => isPaginatedLayout()), 4000), where + 'Reset puts the layout back');
        await settledApp(app, 3000);
        const target = 'marker row ' + (lines.findIndex((l, i) => i > 3600 + int(400) && /^Line/.test(l)) + 1);
        await menu('mSidebarSearch'); await until(() => main.evaluate(() => { const e = document.getElementById('sidebarSearchInput'); e.focus(); return e.offsetWidth > 0; }), 3000);
        await type(target); await kb().press('Enter');
        ok(await until(() => spot(target), 5000), where + 'searching goes to the line', target);
        await settledApp(app, 3000);
        await panelSays('mSidebarMarks', /marks?\b/, where + 'the Marks panel opens');
        await menu('mLibrary');
        ok(await until(async () => (await app.browser.pages()).some(p => /library\.html/i.test(p.url())), 4000), where + 'the Library opens'); await menu('mLibrary');
        say('Reset, search and panels');
        // Privacy Mode: one name is kept, the other nowhere.
        const secret = profileFile('docs/zebra-quartz.md'); fs.writeFileSync(secret, 'A private zebra.\n');
        await menu('mPrivacyMode'); await sleep(200);
        await openFile(secret); ok(await shownIn('A private zebra'), where + 'a file opens in Privacy Mode');
        await openFile(secret); await main.evaluate(() => postMsg('tab:close')); await sleep(400); await menu('mPrivacyMode'); await sleep(200);
        await openFile(big); await until(() => spot(target), 4000);
        ok(await spot(target), where + 'the large document comes back at the same place');
        ok(await app.closeGracefully(12000), where + 'TypoZen closes'); app = null;
        const stored = fs.readdirSync(profileDir).filter(f => fs.statSync(profileFile(f)).isFile()).map(f => [f, fs.readFileSync(profileFile(f), 'latin1')]);
        ok(stored.some(([, t]) => t.includes('large.md')), where + 'a file opened normally is remembered');
        const told = stored.filter(([, t]) => /zebra/.test(t)).map(x => x[0]); ok(!told.length, where + 'one opened in Privacy Mode is not', told.join(', '));
        say('privacy, and closed');
        await start();
        ok(await until(() => isText(lines.join('\n')), 8000), where + 'the document is back after a restart');
        ok(await until(() => spot(target), 4000), where + 'at the same place');
        say('started again');
    }
} catch (e) {
    if (!(e instanceof Wrong)) { wrong++; console.error(at() + 'FAIL ' + (e.stack || e)); }
} finally {
    if (wrong && app) { try { const f = path.join(process.env.TEMP, 'smoke-app-failed.png'); await app.page.screenshot({ path: f }); console.log('  picture: ' + f); } catch (e) { } }
    if (kept) { let r = ''; try { r = await hand('restore'); } catch (e) { r = e.message; } if (!/^restored/.test(r)) console.error('  THE CLIPBOARD WAS NOT PUT BACK: ' + r); }
    if (app) { try { await app.close(); } catch (e) { wrong++; console.error(at() + 'FAIL ' + e.message); } }
    clearTimeout(hardStop);
    console.log((wrong ? 'SMOKE FAILED' : 'SMOKE PASSED') + '  ' + checks + ' checks, ' + wrong + ' wrong, ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s, seed ' + SEED);
    process.exit(wrong ? 1 : 0);
}
