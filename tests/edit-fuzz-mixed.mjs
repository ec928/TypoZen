/**
 * Random editing of the large mixed document (headings, lists, quotes, code, tables, pictures).
 *
 * What each key should do there is not as plain as in edit-fuzz.mjs, so this checks what must hold
 * whatever the key: only the lines beside the caret change, the caret stays in the document, no
 * no-break space gets into the file, a code block or table is not cut open, nothing throws, loading what
 * would be saved gives the same text back, and undo gives back the document exactly.
 *
 *   node tests/edit-fuzz-mixed.mjs pages 1        layout (scroll, pages), seed; about a minute
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { settled, KEYBOARD } from './settle.mjs';
import { setLayout } from './layouts.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const layout = process.argv[2] || 'pages';
let seed = Number(process.argv[3] || 1);
const SECONDS = Number(process.env.FUZZ_SECONDS || 50);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const int = (n) => Math.floor(rnd() * n);
const pick = (a) => a[int(a.length)];
const MD = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');
const log = [], deck = [];
const problems = [];
function problem(what, detail) {
    problems.push(what);
    console.error('  FAIL ' + what + (detail ? '\n         ' + detail : '') + '\n         after: ' + log.slice(-9).join(' | '));
}
/** First and last line that differ: [from, toBefore, toAfter]. */
function changed(a, b) {
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (i === a.length && i === b.length) return null;
    let x = a.length, y = b.length; while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
    return [i, x, y];
}

const browser = await puppeteer.launch({ headless: 'new' });
let ops = 0;
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    page.on('pageerror', e => problem('page threw: ' + e.message));
    try { await browser.defaultBrowserContext().overridePermissions('file://', ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']); } catch (e) { }
    await page.goto('file:///' + path.join(here, '..', 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function', { timeout: 15000 });
    const kb = page.keyboard;
    const chord = async (mods, key) => { for (const m of mods) await kb.down(m); await kb.press(key); for (const m of mods.slice().reverse()) await kb.up(m); };
    const read = () => page.evaluate(() => {
        const s = getSelection();
        const line = (node) => {
            const el = node && (node.nodeType === 1 ? node : node.parentElement);
            const b = el && el.closest && el.closest('#editor .block[data-model-index]');
            if (!b) return null;
            let n = 0; const m = +b.getAttribute('data-model-index');
            for (let i = 0; i < m; i++) n += DocumentModel.blocks[i].raw.split('\n').length;
            return { from: n, to: n + DocumentModel.blocks[m].raw.split('\n').length, kind: (b.querySelector('table,pre,li,blockquote,h1,h2,h3,img,hr') || {}).tagName || 'P' };
        };
        // Without the file's last blank lines: the app keeps those apart and puts them back on save.
        // Every line on the page is the document's line of that number.
        for (const b of editor.querySelectorAll('.block[data-model-index]')) if ((b.getAttribute('data-raw') || '') !== (DocumentModel.blocks[+b.dataset.modelIndex] || {}).raw) throw new Error('line ' + b.dataset.modelIndex + ' on the page is not the document\'s: ' + b.getAttribute('data-raw'));
        return { text: DocumentModel.blocks.map(b => b.raw).join('\n').replace(/\n+$/, ''), a: line(s.anchorNode), f: line(s.focusNode), sel: !s.isCollapsed,
            typing: document.activeElement === editor };
    });
    const slow = await page.createCDPSession();
    // Below the Find bar, whether it is open or not: Find opens and the click follows at once.
    const pointSomewhere = () => page.evaluate((r1, r2) => {
            const on = [...editor.querySelectorAll('.block[data-model-index]')].filter(b => {
                const r = b.getBoundingClientRect();
                return r.width > 0 && Math.min(r.bottom, innerHeight - 90) - Math.max(r.top, 120) > 16 && r.left >= 0 && r.right <= innerWidth;
            });
            const odd = on.filter(b => b.querySelector('table,pre,li,blockquote,h2,strong,img')), from = r2 > 0.4 && odd.length ? odd : on;
            if (!from.length) return null;
            const list = from === odd ? from.concat(on) : from;
            const start = Math.floor(r1 * from.length);
            for (let i = 0; i < list.length; i++) {
                const r = list[(start + i) % list.length].getBoundingClientRect();
                const top = Math.max(124, r.top + 8), bot = Math.min(innerHeight - 70, r.bottom - 8);
                const x = r.left + 6 + r2 * Math.min(r.width - 12, 420), y = top + r1 * Math.min(Math.max(0, bot - top), 300);
                if (editor.contains(document.elementFromPoint(x, y))) return { x, y };      // not on the "Search mode" notice
            }
            return null;
        }, rnd(), rnd());
    const clickSomewhere = async () => { const pt = await pointSomewhere(); if (pt) await page.mouse.click(pt.x, pt.y); };
    await page.evaluate(() => handleCommand('view_set:mode:preview'));
    await page.evaluate(md => loadMarkdownContent(md), MD);
    await settled(page);
    await setLayout(page, layout); await settled(page);
    const go = async () => { await page.evaluate(i => goToModelBlock(i), 300 + int(3300)); await settled(page); await clickSomewhere(); await settled(page); };
    await go();

    const start = Date.now();
    let v = await read(), earlier = [];
    while (Date.now() - start < SECONDS * 1000 && problems.length < 6) {
        // A round: eight or so edits in one place, then undo to where it began.
        const round = v.text;
        earlier = log.splice(0);
        const rate = pick([1, 1, 4]);
        await slow.send('Emulation.setCPUThrottlingRate', { rate }); if (rate > 1) log.push('(slow PC)');
        for (let n = 0; n < 9; n++) {
            if (!v.a || !v.f) { log.push('no caret, click'); await clickSomewhere(); await settled(page); v = await read(); if (!v.a || !v.f) break; }
            const k = n ? int(100) : 0, lo =      // typing comes first (Ed, 2026-12-31)
                Math.min(v.a.from, v.f.from), hi = Math.max(v.a.to, v.f.to);
            let name, run, moves = false, anywhere = false;
            if (k < 5) {
                // Two lines typed as people type them, on an empty line, and the file must say just that: "name<Tab>value" was saved
                // without "name" (2026-12-31). Then Enter and Backspace inside the second: every letter is still there.
                const keys = () => Array.from({ length: 1 + int(9) }, () => { if (!deck.length) deck.push(...KEYBOARD); return deck.splice(int(deck.length), 1)[0]; }).join('').replace(/`{2,}/g, '`');      // each key once, then again
                const [first, next] = pick([['', ''], ['', ''], ['## ', ''], ['> ', '> '], ['- ', '- '], ['1. ', '2. '], ['- [ ] ', '- [ ] ']]), w = () => pick(['tea', 'Fox', 'b2', 'dog,', "it's", '50%', '(so)', 'C:\\a', keys(), keys(), keys()]);
                const bit = () => pick([w, w, w, () => '**' + w() + ' x**', () => '*' + w() + '*', () => '`' + w() + '`', () => '[' + w() + '](u.com)'])(), gap = () => /[-1]/.test(first) ? ' ' : pick([' ', '\t']);
                const one = () => bit() + gap() + bit() + gap() + w(), A = (/[-1]/.test(first) ? '' : pick(['', '', ' ', '  '])) + one(), B = pick(['', '', ' ', '   ']) + one(), back = int(B.length), bare = (l) => l.join('').replace(/\]\(u\.com\)|[-*_~`>[\]\s]/g, '');
                name = 'typing ' + JSON.stringify(first + A + '\n' + B) + ', ' + back + ' back'; anywhere = true;
                run = async () => {
                    const m = await page.evaluate(n => { let i = 0; while (n > 0) n -= DocumentModel.blocks[i++].raw.split('\n').length; while (i < DocumentModel.blocks.length && DocumentModel.blocks[i].raw) i++; keyboardToText(); placeCaret({ line: i, offset: 0 }); return i; }, lo);
                    const lines = (n) => page.evaluate((m, n) => DocumentModel.blocks.slice(m, m + n).map(b => b.raw), m, n), want = [first + A, next + B];
                    for (const c of first + A + '\n' + B) await (c === '\t' ? kb.press('Tab') : c === '\n' ? kb.press('Enter') : kb.type(c));
                    const got = await lines(2);
                    if (got.join('\n') !== want.join('\n')) return problem('what was typed is not what the file says', JSON.stringify(got));
                    for (let i = 0; i < back; i++) await kb.press('ArrowLeft');
                    await kb.press('Enter'); const cut = await lines(3); await kb.press('Backspace');
                    if (bare(cut.slice(0, 2)) + bare([/^\d/.test(next) ? cut[2].replace(/^3\. /, '') : cut[2].startsWith(next) ? cut[2].slice(next.length) : cut[2]]) !== bare(want)) problem('Enter in a line just typed', JSON.stringify(cut));
                };
            }
            else if (k < 18) { const c = pick('abcxyz*_`#->|1.[]'.split('')); name = 'type ' + c; run = () => kb.type(c); }
            else if (k < 21) {
                // A word double-clicked, wherever it is, and marked, or cut and put back: a table cell took no mark (2026-12-29).
                const key = pick(['b', 'b', 'i', 'x']); name = 'double-click, Ctrl+' + key; anywhere = true;
                run = async () => {
                    const pt = await pointSomewhere(); if (!pt) return;
                    await page.mouse.click(pt.x, pt.y, { count: 2, delay: 15 });
                    const on = await page.evaluate(() => { const s = getSelection(), b = s.anchorNode && getAncestorBlock(s.anchorNode); return b && !b.querySelector('pre') && !boldRunsOn(b) && /^\w+$/.test(String(s)) ? getMarkdownContent() : null; });
                    await chord(['Control'], key);
                    if (on != null && await page.evaluate(() => getMarkdownContent()) === on) problem('Ctrl+' + key + ' on a word did nothing', await page.evaluate(() => String(getSelection())));
                    if (key === 'x') await chord(['Control'], 'v');
                };
            }
            else if (k < 25) { name = 'Space'; run = () => kb.press('Space'); }
            else if (k < 35) { name = 'Enter'; run = () => kb.press('Enter'); }
            else if (k < 46) { name = 'Backspace'; run = () => kb.press('Backspace'); }
            else if (k < 55) { name = 'Delete'; run = () => kb.press('Delete'); }
            else if (k < 59) { name = 'Tab'; run = () => kb.press('Tab'); }
            else if (k < 61) { name = 'Shift+Tab'; run = () => chord(['Shift'], 'Tab'); }
            else if (k < 65) { const c = pick(['b', 'i']); name = 'Ctrl+' + c; run = () => chord(['Control'], c); }
            else if (k < 70) { const t = pick(['pasted', 'p1\np2', '- a\n- b', '**bold** x', '[site](https://example.com)', '| a | b |\n| --- | --- |\n| one<br>two three | x \\| y [z](u) |', '- [ ] task\n   * [x] done', '* * *', 'one **bold\nruns on** end', 'one **bold\nruns on** end', 'call(**kwargs)', '2**3 is eight', 'src/**', 'f(**kwargs):\ntests/**', '5 ** 2 and __init__', '![pic](p.png) then words', '![pic](p.png)**bold** and', 'a\u200Bb **c**']); name = 'paste ' + JSON.stringify(t); run = async () => { await page.evaluate(x => navigator.clipboard.writeText(x), t); await chord(['Control'], 'v'); }; }
            else if (k < 79) { const key = pick(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']); name = key; run = () => kb.press(key); moves = true; }
            else if (k < 84) { const key = pick(['PageDown', 'PageUp']); name = key; run = async () => { await kb.press(key); await page.waitForFunction(() => !_pageSelectBusy, { timeout: 5000 }); await settled(page); }; moves = true; }     // the next key would end the page move first
            else if (k < 86) {
                // A selection by mouse from the caret to anywhere on screen, over any kinds of line. What comes next acts on it.
                name = 'Shift+click'; moves = true;
                run = async () => { await kb.down('Shift'); await clickSomewhere(); await kb.up('Shift'); };
            }
            else if (k < 89) { const key = pick(['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'End']), m = 1 + int(3); name = 'Shift+' + key + ' x' + m; run = async () => { for (let i = 0; i < m; i++) await chord(['Shift'], key); }; moves = true; }
            else if (k < 90) { name = 'to the edge of a drawn part'; run = async () => { await page.evaluate(n => { keyboardToText(); placeCaret({ line: n, offset: 0 }); }, 400 * (1 + int(3)) - int(2)); await settled(page); }; moves = true; }
            else if (k < 91) { name = 'click'; run = clickSomewhere; moves = true; }
            else if (k < 92) { name = 'tick a box'; run = async () => {
                const pt = await page.evaluate(() => { for (const b of editor.querySelectorAll('.task-checkbox')) { const r = b.getBoundingClientRect(); if (r.width && r.top > 120 && r.bottom < innerHeight - 90 && r.left >= 0 && r.right <= innerWidth) return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; } return null; });
                if (pt) await page.mouse.click(pt.x, pt.y);
            }; }
            else if (k < 94) {
                name = 'Source round-trip'; moves = true;
                run = async () => {
                    // The caret comes back where it was, and on its side of a picture (2026-12-29).
                    const spot = () => page.evaluate(() => { const s = currentSelection(); return !s ? 'none' : (isCaret(s) && s.f.allPics ? '' : 'other ') + s.f.index + ':' + s.f.offset + ':' + s.f.pics; }), was = await spot();
                    await page.evaluate(() => handleCommand('view_set:mode:source')); await settled(page);
                    await page.evaluate(() => handleCommand('view_set:mode:preview')); await settled(page);
                    await setLayout(page, layout); await settled(page);
                    const is = await spot();
                    if (/^\d/.test(was) && is !== was) problem('Source and back moved the caret in a line with a picture', was + ' -> ' + is);
                };
            }
            else if (k < 96) {
                const useUndo = int(2) === 0;
                name = 'Source edit round-trip (' + (useUndo ? 'Ctrl+Z' : 'Backspace') + ')'; moves = true;
                run = async () => {
                    const before = v.text;
                    await page.evaluate(() => handleCommand('view_set:mode:source')); await settled(page);
                    await page.evaluate((collapse) => {
                        keyboardToText();
                        if (collapse && sourceEditor && sourceEditor.selectionStart !== sourceEditor.selectionEnd) {
                            sourceEditor.setSelectionRange(sourceEditor.selectionEnd, sourceEditor.selectionEnd);
                        }
                    }, !useUndo);
                    await kb.type('q'); await settled(page);
                    if (useUndo) await chord(['Control'], 'z');
                    else await kb.press('Backspace');
                    await settled(page);
                    await page.evaluate(() => handleCommand('view_set:mode:preview')); await settled(page);
                    await setLayout(page, layout); await settled(page);
                    const after = (await read()).text;
                    if (after !== before) problem('Source edit round-trip changed the document', 'using ' + (useUndo ? 'Ctrl+Z' : 'Backspace'));
                };
            }
            else if (k < 98) {
                name = 'Find/Replace + Undo'; moves = true;
                run = async () => {
                    const before = v.text;
                    const word = await page.evaluate(() => {
                        const s = currentSelection();
                        const m = s ? s.f.index : 0;
                        const raw = (DocumentModel.blocks[m] || {}).raw || '';
                        const hit = raw.match(/\b[A-Za-z]{4,}\b/);
                        return hit ? hit[0] : 'the';
                    });
                    const rep = word + 'Z';
                    await chord(['Control'], 'h'); await settled(page);
                    await page.evaluate((w, r) => {
                        const f = document.getElementById('findInput'), rp = document.getElementById('replaceInput');
                        if (!f || !rp) return;
                        f.value = w; f.dispatchEvent(new Event('input', { bubbles: true }));
                        rp.value = r; rp.dispatchEvent(new Event('input', { bubbles: true }));
                    }, word, rep);
                    await settled(page);
                    const clicked = await page.evaluate(() => {
                        const b = document.getElementById('findReplaceOne');
                        if (!b || b.disabled) return false;
                        b.click();
                        return true;
                    });
                    if (clicked) {
                        await settled(page);
                        await page.evaluate(() => { if (typeof exitSearchMode === 'function') exitSearchMode(); });
                        await chord(['Control'], 'z');
                        await settled(page);
                    } else {
                        await page.evaluate(() => { if (typeof exitSearchMode === 'function') exitSearchMode(); });
                    }
                    const after = (await read()).text;
                    if (after !== before) problem('Find/Replace + Undo did not restore the document', JSON.stringify(word));
                };
            } else {
                const word = pick(['', 'the', 'zz']); name = 'Find ' + JSON.stringify(word) + ' then click'; moves = true;
                run = async () => { await page.evaluate(() => handleCommand('find')); if (word) await kb.type(word); const pt = await pointSomewhere(); if (pt) await page.mouse.click(pt.x, pt.y); await settled(page); };
            }
            log.push(name + '@' + v.a.kind + lo + (v.sel ? '-' + hi : ''));
            await run();
            await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 30))));
            ops++;
            const was = v.text.split('\n');
            v = await read();
            const now = v.text.split('\n'), d = changed(was, now);
            if (d && name === 'tick a box') {
                const flat = (x) => x.replace(/\[[ xX]\]/, '[]');
                if (d[1] - d[0] !== 1 || d[2] - d[0] !== 1 || flat(was[d[0]]) !== flat(now[d[0]])) problem('ticking a box changed more than the box', JSON.stringify(was.slice(d[0], d[1])).slice(0, 200) + ' -> ' + JSON.stringify(now.slice(d[0], d[2])).slice(0, 200));
            }
            else if (d && moves) problem(name + ' changed the document', JSON.stringify(was.slice(d[0], d[1])).slice(0, 200) + ' -> ' + JSON.stringify(now.slice(d[0], d[2])).slice(0, 200));
            // A numbered list renumbers below the caret; this document has none until one is typed.
            // One of several blank lines gone or added: which one cannot be told from the text.
            else if (d && !anywhere && (d[0] < lo - 2 || d[1] > hi + 2) && !(d[0] <= hi + 8 && was.slice(d[0], d[1]).concat(now.slice(d[0], d[2]), was.slice(hi + 1, d[0])).every(l => !l.trim()))) problem(name + ' changed lines away from the caret (lines ' + lo + '-' + hi + ')', 'lines ' + d[0] + '-' + d[1] + ': ' + JSON.stringify(was.slice(d[0], d[1])).slice(0, 220) + ' -> ' + JSON.stringify(now.slice(d[0], d[2])).slice(0, 220));
            const junk = (x) => (x.match(/\*{4,}|~{4,}|(^|[^`])``(?!`)|\]\(\)|\[\]\([^)]/g) || []).length;
            // Not where asterisks typed by this test already stood three in a row.
            if (d && !/^type/.test(name) && !/\*{3}/.test(was.slice(d[0], d[1]).join('\n')) && junk(v.text.replace(/!\[\]/g, '')) > junk(was.join('\n').replace(/!\[\]/g, ''))) problem(name + ' left empty marks', JSON.stringify(now.slice(d[0], d[2])).slice(0, 300) + ' was ' + JSON.stringify(was.slice(d[0], d[1])).slice(0, 300));
            if (/\u00a0/.test(v.text)) { problem(name + ' put a no-break space in the file', JSON.stringify(now.find(x => /\u00a0/.test(x))).slice(0, 200)); break; }
            // While a search is on, Left and Right turn the page (README, Search mode): the caret stays on its line, off the
            // page, and the next letter goes there.
            const turned = !v.f && (name === 'ArrowLeft' || name === 'ArrowRight') && await page.evaluate(() => findState.matches.length > 0 && isPaginatedLayout());
            if (turned) {
                const before = v.text.split('\n');
                await kb.type('q'); await settled(page); v = await read();
                const at = changed(before, v.text.split('\n'));
                if (!v.f || !at || at[0] < lo - 1 || at[1] > hi + 2) problem('a letter after ' + name + ' turned the page went elsewhere (caret was on ' + lo + '-' + hi + ')', JSON.stringify(at));
            }
            if (!v.f) { await settled(page); v = await read(); if (!v.f && !v.sel) problem('no caret after ' + name); }
            if (problems.length > 5) break;
        }
        await settled(page);
        v = await read();
        const kept = v.text;
        const saved = await page.evaluate(() => getMarkdownContent());
        if (saved.replace(/\n+$/, '') !== kept.replace(/\n+$/, '')) { const d = changed(kept.split('\n'), saved.split('\n')); problem('what would be saved is not the document', d && JSON.stringify(kept.split('\n').slice(d[0], d[0] + 3)).slice(0, 200) + ' saved ' + JSON.stringify(saved.split('\n').slice(d[0], d[0] + 3)).slice(0, 200)); }
        let steps = 0, near = null;      // the state on the way back that is most like the start
        const size = (d) => d ? d[1] - d[0] + d[2] - d[0] : 0;
        for (; steps < 300 && v.text !== round; steps++) { await chord(['Control'], 'z'); await settled(page); v = await read(); const d = changed(round.split('\n'), v.text.split('\n')); if (!near || size(d) < size(near.d)) near = { d, text: v.text, step: steps + 1 }; }
        if (v.text !== round) {
            const d = near.d;
            problem('undo did not give back the document', 'nearest after ' + near.step + ', line ' + d[0] + ': ' + JSON.stringify(near.text.split('\n').slice(d[0], d[2])).slice(0, 200) + ' want ' + JSON.stringify(round.split('\n').slice(d[0], d[1])).slice(0, 200) + '\n         before: ' + earlier.join(' | '));
        } else if (kept !== round) {
            for (let i = 0; i < steps; i++) { await chord(['Control'], 'y'); }
            await settled(page); v = await read();
            if (v.text !== kept) { const d = changed(kept.split('\n'), v.text.split('\n')); problem('redo did not bring the edits back', 'line ' + d[0] + ': ' + JSON.stringify(v.text.split('\n').slice(d[0], d[2])).slice(0, 200) + ' want ' + JSON.stringify(kept.split('\n').slice(d[0], d[1])).slice(0, 200) + '\n         ' + log.join(' | ')); }
        }
        await go();
        v = await read();
    }
    // What is saved loads back as the same text.
    const end = await page.evaluate(() => getMarkdownContent());
    await page.evaluate(m => loadMarkdownContent(m), end); await settled(page);
    if (await page.evaluate(() => getMarkdownContent()) !== end) problem('loading what was saved changed it');
} finally {
    await browser.close();
}
console.log(layout + ' seed ' + (process.argv[3] || 1) + ': ' + ops + ' operations, ' + problems.length + ' problems');
console.log(problems.length ? 'EDIT FUZZ MIXED FAILED' : 'EDIT FUZZ MIXED PASSED');
process.exit(problems.length ? 1 : 0);
