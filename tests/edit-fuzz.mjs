/**
 * Random editing of a long file, with every key checked.
 *
 * The scripted suites press the sequences someone thought of. This presses random ones -- letters,
 * Enter, Backspace, Delete, word keys, arrows, selections, cut, paste, undo, redo, page keys, clicks, Find
 * opened and left again -- on a PC that is now and then slow, in the middle of a 2,400-line file, and after every key compares the whole document and the caret with
 * what the key should have made of them. At the end, undo must give back the original file.
 *
 * The lines are plain words, so what each key should do is not in doubt.
 *
 * Not part of the gate (a run is a minute and different seeds find different things):
 *
 *   node tests/edit-fuzz.mjs pages 1          layout (scroll, pages), seed
 *   FUZZ_SECONDS=120 node tests/edit-fuzz.mjs scroll 7
 */
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { settled } from './settle.mjs';
import { setLayout } from './layouts.mjs';

const appDir = process.env.TZ_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const layout = process.argv[2] || 'pages';
let seed = Number(process.argv[3] || 1);
const SECONDS = Number(process.env.FUZZ_SECONDS || 50);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const int = (n) => Math.floor(rnd() * n);
const pick = (a) => a[int(a.length)];

const WORDS = 'the quick brown fox jumps over a lazy dog while seven wizards quietly boil their morning tea'.split(' ');
const ORIGINAL = [];
for (let i = 0; i < 2400; i++) {
    const n = i % 7 === 3 ? 0 : i % 11 === 5 ? 70 : 4 + (i * 7) % 9;
    const w = [];
    for (let k = 0; k < n; k++) w.push(WORDS[(i * 5 + k * 3) % WORDS.length]);
    ORIGINAL.push(n ? 'L' + i + ' ' + w.join(' ') : '');
}

const log = [];
const problems = [];
function problem(what, detail) {
    problems.push(what);
    console.error('  FAIL ' + what + (detail ? '\n         ' + detail : '') + '\n         after: ' + log.slice(-8).join(' | '));
}

const browser = await puppeteer.launch({ headless: 'new' });
let ops = 0;
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    page.on('pageerror', e => problem('page threw: ' + e.message));
    try { await browser.defaultBrowserContext().overridePermissions('file://', ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']); } catch (e) { }
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function', { timeout: 15000 });
    const kb = page.keyboard;
    const chord = async (mods, key) => { for (const m of mods) await kb.down(m); await kb.press(key); for (const m of mods.slice().reverse()) await kb.up(m); };

    // Document and selection, as model line and character. nbsp is how a space at an edge is shown.
    const read = () => page.evaluate(() => {
        const at = (node, off) => {
            const el = node && (node.nodeType === 1 ? node : node.parentElement);
            const b = el && el.closest && el.closest('#editor .block[data-model-index]');
            if (!b) return null;
            const r = document.createRange();
            r.selectNodeContents(b);
            try { r.setEnd(node, off); } catch (e) { return null; }
            return [+b.getAttribute('data-model-index'), r.toString().replace(/[\u200b\ufeff\n]/g, '').length];
        };
        const s = getSelection();
        window.__spot = at;
        return { lines: DocumentModel.blocks.map(b => b.raw), a: at(s.anchorNode, s.anchorOffset), f: at(s.focusNode, s.focusOffset), text: s.toString().length,
            typing: document.activeElement === editor };
    });
    // Compared as they are: a no-break space in the file, where none was, is a fault.
    const clean = (l) => l.slice();

    await page.evaluate(() => handleCommand('view_set:mode:preview'));
    await page.evaluate(md => loadMarkdownContent(md), ORIGINAL.join('\n'));
    await settled(page);
    await setLayout(page, layout); await settled(page);

    // Under the Find bar, whether it is open or not: Find opens and the click follows at once.
    async function pointSomewhere() {
        return page.evaluate((r1, r2) => {
            const on = [...editor.querySelectorAll('.block[data-model-index]')].filter(b => {
                const r = b.getBoundingClientRect();
                return r.width > 0 && r.top > 120 && r.bottom < innerHeight - 60 && r.left >= 0 && r.right <= innerWidth;
            });
            if (!on.length) return null;
            const r = on[Math.floor(r1 * on.length)].getBoundingClientRect();
            const x = r.left + 3 + r2 * Math.min(r.width - 6, 420), y = r.top + Math.min(r.height / 2, 12);
            return editor.contains(document.elementFromPoint(x, y)) ? { x, y } : null;      // not on the "Search mode" notice
        }, rnd(), rnd());
    }
    async function clickSomewhere() {
        const pt = await pointSomewhere();
        if (pt) await page.mouse.click(pt.x, pt.y);
        return !!pt;
    }
    const slow = await page.createCDPSession();

    // Every line about there that has words has its number highlighted. A mark stays with its line whatever is done
    // round it: it kept its place in the count instead (2026-12-27).
    await page.evaluate(() => {
        for (let i = 1340; i < 1500; i++) {
            const raw = DocumentModel.blocks[i].raw;
            if (raw) _marks.push({ block: i, named: false, fp: markFingerprint(raw), name: raw.split(' ')[0], s: 0, e: raw.indexOf(' '), note: '' });
        }
    });
    const checkMarks = async () => {
        await new Promise(r => setTimeout(r, 700));
        const wrong = await page.evaluate(() => _marks.filter(m => m.block >= 0 && m.e > m.s && /^L\d+$/.test(m.name)).map(m => {
            const raw = (DocumentModel.blocks[m.block] || { raw: '' }).raw, own = DocumentModel.blocks.findIndex(b => b.raw.startsWith(m.name + ' '));
            return own >= 0 && (own !== m.block || raw.slice(m.s, m.e) !== m.name) ? m.name + ' is line ' + own + ', its mark ' + m.block + ' [' + raw.slice(m.s, m.e) + ']' : '';
        }).filter(Boolean));
        if (wrong.length) problem(wrong.length + ' marks are not on their lines', wrong.slice(0, 4).join('; '));
    };

    await page.evaluate(i => goToModelBlock(i), 1400);
    await settled(page);
    await clickSomewhere();
    await settled(page);

    let v = await read();
    const start = Date.now();
    const cmp = (p, q) => p[0] - q[0] || p[1] - q[1];
    let last = { name: '' };
    while (Date.now() - start < SECONDS * 1000 && problems.length < 6) {
        // While a search is on, Left and Right turn the page (README, Search mode): the caret stays on its line, off the
        // page, and the next letter goes there.
        if (!v.f && /^Arrow(Left|Right)$/.test(last.name) && await page.evaluate(() => findState.matches.length > 0 && isPaginatedLayout())) {
            const before = clean(v.lines);
            await kb.type('q'); await settled(page); v = await read();
            const at = clean(v.lines).findIndex((l, i) => l !== before[i]);
            if (!v.f || at < last.s[0] - 1 || at > last.e[0] + 1) problem('a letter after ' + last.name + ' turned the page went elsewhere', at + ', want ' + last.s[0]);
        }
        // The line with the caret was drawn again: no caret is on the page, and the next letter must still go to that line, or, before
        // anything was clicked, to one on screen.
        if (!v.a || !v.f) {
            const before = clean(v.lines), seen = await page.evaluate(() => [...editor.querySelectorAll('.block[data-model-index]')].filter(b => { const r = b.getBoundingClientRect(); return r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight; }).map(b => +b.dataset.modelIndex));
            await kb.type('q'); await settled(page); v = await read();
            const at = clean(v.lines).findIndex((l, i) => l !== before[i]);
            if (!v.f || (!seen.includes(at) && !(last.s && at >= last.s[0] - 1 && at <= last.e[0] + 1))) { problem('no caret, and a letter went to line ' + at, 'on screen ' + seen[0] + '-' + seen[seen.length - 1] + ', last at ' + last.s); await clickSomewhere(); await settled(page); v = await read(); if (!v.a) break; }
            log.push('no caret, q in line ' + at); continue;
        }
        const L = clean(v.lines);
        let [s, e] = cmp(v.a, v.f) <= 0 ? [v.a, v.f] : [v.f, v.a];
        const sel = cmp(s, e) !== 0, was = s.join(':') + (sel ? '-' + e.join(':') : '');
        // A selection can end past what is counted (the ZWSP of an empty line): never past the line.
        s = [s[0], Math.min(s[1], L[s[0]].length)]; e = [e[0], Math.min(e[1], L[e[0]].length)];
        const cut = (mid) => {      // replace the selection with lines
            const r = L.slice(), head = L[s[0]].slice(0, s[1]), tail = L[e[0]].slice(e[1]);
            const m = mid.slice(); m[0] = head + m[0]; const c = [s[0] + m.length - 1, m[m.length - 1].length]; m[m.length - 1] += tail;
            r.splice(s[0], e[0] - s[0] + 1, ...m);
            return { lines: r, caret: c };
        };
        let want = null, name, run;
        if (ops % 40 === 0) { const rate = pick([1, 1, 4]); await slow.send('Emulation.setCPUThrottlingRate', { rate }); if (rate > 1) log.push('(slow PC)'); }
        const k = int(100);
        // By design a letter typed over only a line break beside a blank line goes on the blank line.
        if (k < 31 && sel && s[0] !== e[0] && (!L[s[0]] || !L[e[0]]) && !L.slice(s[0], e[0] + 1).join('\n').slice(s[1]).slice(0, e[0] === s[0] ? undefined : L.slice(s[0], e[0]).join('\n').length + 1 - s[1] + e[1]).trim()) continue;
        // Only spaces after the caret are not drawn, so a key there acts past them (known-issues.md, "Decided").
        const unseen = /^\s+$/.test(L[e[0]].slice(e[1]));
        if (k < 8) {       // a burst, as fast as keys can be sent
            if (unseen) continue;
            const c = pick(WORDS) + ' ' + pick(WORDS); name = 'burst "' + c + '" Enter Backspace';
            run = async () => { for (const ch of c) await kb.press(ch === ' ' ? 'Space' : ch); await kb.press('Enter'); await kb.press('Backspace'); }; want = cut([c]);
            if (!L[e[0]].slice(e[1]).trim()) want = cut([c]), want.lines[want.caret[0]] = want.lines[want.caret[0]].slice(0, want.caret[1]);
        } else if (k < 11) {        // an input method: its text is on the page before it is chosen (2026-12-27)
            if (unseen) continue;
            name = 'input method'; want = cut(['日本']);
            run = async () => { await slow.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', windowsVirtualKeyCode: 229 }); await slow.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 }); await slow.send('Input.insertText', { text: '日本' }); };
        } else if (k < 26) { const c = pick('abcdefghijklmnopqrstuvwxyz'.split('')); name = 'type ' + c; run = () => kb.press(c); want = cut([c]); }
        else if (k < 31) { if (unseen) continue; name = 'space'; run = () => kb.press('Space'); want = cut([' ']); }
        else if (k < 40) { if (unseen) continue; name = 'Enter'; run = () => kb.press('Enter'); want = cut(['', '']); if (!L[e[0]].slice(e[1]).trim()) want.lines[want.caret[0]] = ''; }
        else if (k < 52) {
            name = 'Backspace'; run = () => kb.press('Backspace');
            if (!sel) { if (s[1] > 0) s = [s[0], s[1] - 1]; else if (s[0] > 0) s = [s[0] - 1, L[s[0] - 1].length]; }
            want = cut(['']);
        } else if (k < 60) {
            if (!sel && unseen) continue;
            name = 'Delete'; run = () => kb.press('Delete');
            if (!sel) { if (e[1] < L[e[0]].length) e = [e[0], e[1] + 1]; else if (e[0] < L.length - 1) e = [e[0] + 1, 0]; }
            want = cut(['']);
        } else if (k < 72) { const key = pick(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']); name = key; run = () => kb.press(key); want = { lines: L, caret: null };
        } else if (k < 82) {
            const key = pick(['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'End', 'Home']), n = 1 + int(4);
            name = 'Shift+' + key + ' x' + n; run = async () => { for (let i = 0; i < n; i++) await chord(['Shift'], key); }; want = { lines: L, caret: null };
        } else if (k < 86) {
            if (unseen) continue;
            const t = pick([['one'], ['one', 'two'], ['one', '', 'three'], ['one', 'two', 'three', 'four'],
                ['Please reply before Friday afternoon.', '', 'Details below.', '', 'Please reply before Friday afternoon.']]);
            name = 'paste ' + t.length; run = async () => { await page.evaluate(x => navigator.clipboard.writeText(x), t.join('\n')); await chord(['Control'], 'v'); }; want = cut(t);
        } else if (k < 87) {        // the caret is left after the words, where the next letter goes (2026-12-27)
            if (!sel || s[0] !== e[0] || unseen) continue;
            name = 'highlight'; run = () => page.evaluate(() => annotateSelection()); want = { lines: L, caret: e };
        } else if (k < 88) { if (!sel) continue; name = 'Ctrl+X'; run = () => chord(['Control'], 'x'); want = cut(['']); }
        else if (k < 93) { const n = 1 + int(3); name = 'undo then redo x' + n; run = async () => { for (let i = 0; i < n; i++) await chord(['Control'], 'z'); await settled(page); for (let i = 0; i < n; i++) await chord(['Control'], 'y'); }; want = { lines: L, caret: null }; if (!log.some(x => /type|Enter|paste/.test(x))) continue; }
        else if (k < 95) { const key = pick(['PageDown', 'PageUp']); name = key; run = () => kb.press(key); want = { lines: L, caret: null }; }
        else if (k < 96) {          // text dropped from another program goes where it is let go
            const pt = await pointSomewhere(); if (!pt) continue;
            const to = await page.evaluate(p => { const r = document.caretRangeFromPoint(p.x, p.y); return r && __spot(r.startContainer, r.startOffset); }, pt);
            if (!to || !L[to[0]].slice(to[1]).trim()) continue;
            s = e = to; want = cut(['dropped', 'here ']); name = 'drop at ' + to.join(':');
            run = () => page.evaluate(p => {
                const d = new DataTransfer(); d.setData('text/plain', 'dropped\nhere ');
                document.elementFromPoint(p.x, p.y).dispatchEvent(new DragEvent('drop', { dataTransfer: d, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true }));
            }, pt);
        }
        else if (k < 97) { name = 'click'; run = clickSomewhere; want = { lines: L, caret: null }; }
        else if (k < 98) {
            // A search's only match is edited away and a key pressed at once, before it is searched again (2026-12-27).
            if (sel || unseen || L.some(l => l.includes('zqj'))) continue;
            const key = pick(['F3', 'ArrowLeft', 'ArrowUp', 'ArrowDown']);
            name = 'last match edited away then ' + key;
            want = cut([key === 'ArrowLeft' ? 'zqQj' : key === 'F3' ? 'zqjQ' : 'zqj']);
            if (/Up|Down/.test(key)) want = { lines: want.lines, caret: null, near: s[0] }; else if (key === 'ArrowLeft') want.caret[1]--;
            run = async () => {
                await kb.type('zqjx');
                await page.evaluate(() => { window.__at = currentSelection(); handleCommand('find'); document.getElementById('findInput').select(); });
                await kb.type('zqjx'); await settled(page);
                await page.evaluate(() => { keyboardToText(); drawSelection(__at.a, __at.f); });
                await kb.press('Backspace'); await kb.press(key);
                if (!want.near && want.near !== 0) await kb.type('Q');
            };
        }
        else {
            const word = pick(['', '', 'fox', 'zz']), out = pick(['click', 'click', 'Escape']);
            name = 'Find ' + JSON.stringify(word) + ' then ' + out; want = { lines: L, caret: null };
            run = async () => {
                await page.evaluate(() => handleCommand('find'));
                if (word) await kb.type(word);
                const pt = await pointSomewhere();      // now: the "Search mode" notice is up, and is not the text
                if (out === 'click' && pt) await page.mouse.click(pt.x, pt.y); else await kb.press('Escape');
            };
        }
        log.push(name + '@' + was);
        last = { name, s, e };
        await run();
        // At once, as the next key would find it; only if that is wrong, again once the page is still.
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0))));
        ops++;
        v = await read();
        let got = clean(v.lines);
        if (!v.f || got.length !== want.lines.length || got.some((x, i) => x !== want.lines[i]) || (want.caret && cmp(v.f, want.caret))) {
            await settled(page); v = await read(); got = clean(v.lines);
        }
        // A page move ends some frames after its key. The next key would end it first, so wait: what is read now is where that key goes.
        if (/^Page/.test(name)) await page.waitForFunction(() => !_pageSelectBusy, { timeout: 5000 });
        if (/^(Page|click|undo|Find)/.test(name)) { await settled(page); v = await read(); }
        if (!v.typing) { problem('the keyboard is not in the text after ' + name); await page.evaluate(() => closeFindBar()); await clickSomewhere(); await settled(page); v = await read(); }
        if (got.length !== want.lines.length || got.some((x, i) => x !== want.lines[i])) {
            let i = 0; while (got[i] === want.lines[i]) i++;
            problem('the document after ' + name, `line ${i} of ${got.length} (want ${want.lines.length}): got ${JSON.stringify(got.slice(i, i + 3)).slice(0, 260)}\n         want ${JSON.stringify(want.lines.slice(i, i + 3)).slice(0, 260)}`);
        } else if (want.near != null && (!v.f || Math.abs(v.f[0] - want.near) > 3)) {
            problem('the caret after ' + name, 'got ' + JSON.stringify(v.f) + ' want by line ' + want.near);
        } else if (want.caret && got[want.caret[0]].trim() && !/^\s+$/.test(got[want.caret[0]].slice(0, want.caret[1])) && (!v.f || cmp(v.f, want.caret) !== 0 || cmp(v.a, v.f) !== 0)) {
            problem('the caret after ' + name, 'got ' + JSON.stringify([v.a, v.f]) + ' want ' + JSON.stringify(want.caret));
        }
    }

    const now = (await read()).lines.join('\n'), saved = await page.evaluate(() => getMarkdownContent(false));
    if (saved !== now) problem('what would be saved is not the document');
    await checkMarks();
    await slow.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await page.evaluate(() => { closeFindBar(); handleCommand('clear_search'); });
    // A long file keeps its last 48 steps (HistoryManager), so undo is checked on 25 more edits: every
    // step back must be the document as it was, down to the one before the first of them.
    await clickSomewhere(); await settled(page);
    await new Promise(r => setTimeout(r, 900));      // the pause that ends a typing step
    const before = (await read()).lines.join('\n');
    log.length = 0;
    for (let i = 0; i < 25; i++) {
        const key = pick(['Enter', 'Backspace', 'Delete', 'q', 'Space', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'Enter', 'z']);
        log.push(key);
        await kb.press(key);
    }
    await settled(page);
    let now2 = (await read()).lines.join('\n'), steps = 0;
    for (; steps < 40 && now2 !== before; steps++) { await chord(['Control'], 'z'); await settled(page); now2 = (await read()).lines.join('\n'); }
    if (now2 !== before) {
        const g = now2.split('\n'), w = before.split('\n'); let i = 0; while (g[i] === w[i] && i < g.length) i++;
        problem('undo did not give back the document (' + steps + ' undos)', `line ${i}: got ${JSON.stringify(g.slice(i, i + 3)).slice(0, 200)} want ${JSON.stringify(w.slice(i, i + 3)).slice(0, 200)}\n         ` + log.join(' '));
    }
    await checkMarks();
} finally {
    await browser.close();
}
console.log(layout + ' seed ' + (process.argv[3] || 1) + ': ' + ops + ' operations, ' + problems.length + ' problems');
console.log(problems.length ? 'EDIT FUZZ FAILED' : 'EDIT FUZZ PASSED');
process.exit(problems.length ? 1 : 0);
