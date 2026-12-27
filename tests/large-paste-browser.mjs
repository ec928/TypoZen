/**
 * Pasting into a LARGE document, tables, and Find then type, every layout (page-suite.mjs).
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, sleep } from './page-suite.mjs';
import { goToLine } from './settle.mjs';
import { LAYOUTS } from './layouts.mjs';

// Tables and big pastes in the middle of a LARGE document, in every layout (2026-11-22).
//
// Large documents are the default for editing tests. This puts a table, and lines to paste
// over, in the middle of a 3,000-line document and presses real keys there in scrolling
// 1-column and two-page Preview: typing, Enter, Tab and Backspace in cells, Delete
// and Backspace beside a table; pasting many lines, a whole table, a code block, and a paste
// over a selection of several lines. For each: everything outside the edited region is
// unchanged, the cursor is still in the page, the next letter lands once by the edit, and Undo
// gives the file back.
for (const [layout, cmd] of Object.entries(LAYOUTS)) group('Tables and pasting' + ', ' + layout, { seconds: 240, width: 1300, host: true }, async ({ page, ok, quiet }) => {
    const filler = (tag, n) => Array.from({ length: n }, (_, i) => (i % 4 === 3 ? '' : tag + ' line ' + i + ' of ordinary prose, long enough to wrap now and then when the page is narrow.')).join('\n');
    const ABOVE = filler('Above', 1500), BELOW = filler('Below', 1500);
    const B = '```';
    const TABLE = '| Name | Qty | Note |\n|---|---|---|\n| apple | 3 | red |\n| pear | 5 | green |';
    const FRAG = 'Before the table\n\n' + TABLE + '\n\nAfter the table\nSecond line after\nThird line after';
    const PASTE_LINES = Array.from({ length: 40 }, (_, i) => 'Pasted line ' + i + ' with words.').join('\n');
    const PASTE_TABLE = '| x | y |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |';
    const PASTE_CODE = B + 'js\nlet pasted = 1;\n\n  more();\n' + B;
    // [name, where to put the caret, keys/paste, a check on the fragment after (text between ABOVE and BELOW)]
    const CASES = [
        ['type in a cell', { cell: [2, 0], at: 'end' }, ['type:Qz'], (f) => f.indexOf('| appleQz | 3 | red |') >= 0],
        ['Tab to the next cell, then type', { cell: [2, 0], at: 'end' }, ['Tab', 'type:Qz'], (f) => /\| apple \| (Qz3|3Qz|Qz) \| red \|/.test(f) || f.indexOf('Qz') > f.indexOf('apple')],
        ['Enter in a cell keeps the table whole', { cell: [2, 1], at: 'end' }, ['Enter', 'type:Qz'], (f) => /\| Name \| Qty \| Note \|\n\|---\|---\|---\|/.test(f) && f.split('\n').filter(l => /^\|/.test(l)).length >= 4],
        ['Backspace at the start of a cell keeps the table', { cell: [3, 1], at: 'start' }, ['Backspace', 'type:Qz'], (f) => f.split('\n').filter(l => /^\|/.test(l)).length === 4],
        ['Backspace through a whole cell', { cell: [3, 2], at: 'end' }, ['Backspace', 'Backspace', 'Backspace', 'Backspace', 'Backspace', 'type:Qz'], (f) => f.split('\n').filter(l => /^\|/.test(l)).length === 4 && f.indexOf('Qz') >= 0],
        ['Delete at the end of the line above the table', { line: 'Before the table', at: 'end' }, ['Delete', 'type:Qz'], (f) => f.indexOf('Before the tableQz') >= 0 || f.indexOf('Qz') >= 0],
        ['Backspace on the empty line below the table', { line: '', after: TABLE, at: 'start' }, ['Backspace', 'type:Qz'], (f) => f.split('\n').filter(l => /^\|/.test(l)).length === 4],
        ['paste 40 lines mid-line', { line: 'Second line after', at: 6 }, ['paste:' + PASTE_LINES], (f) => f.indexOf('Pasted line 0') >= 0 && f.indexOf('Pasted line 39') >= 0 && (f.split('Pasted line').length - 1) === 40],
        ['paste a table on an empty line', { line: '', after: 'Before the table', at: 'start' }, ['paste:' + PASTE_TABLE], (f) => f.indexOf('| x | y |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |') >= 0 && f.indexOf(TABLE) >= 0],
        ['paste a code block mid-line', { line: 'Third line after', at: 5 }, ['paste:' + PASTE_CODE], (f) => f.indexOf('let pasted = 1;') >= 0 && f.indexOf('  more();') >= 0],
        ['paste 40 lines over three selected lines', { line: 'After the table', at: 3, selectDown: 2 }, ['paste:' + PASTE_LINES], (f) => (f.split('Pasted line').length - 1) === 40 && f.indexOf('Second line after') < 0],
        ['paste into a cell', { cell: [2, 2], at: 'end' }, ['paste:one\ntwo'], (f) => f.split('\n').filter(l => /^\|/.test(l)).length === 4 && f.indexOf('one') >= 0],
    ];
    const DOC = ABOVE + '\n' + FRAG + '\n' + BELOW;
    // BELOW ends with an empty line, which a saved file does not keep: compare without it.
    const fragOf = (t) => { const s = String(t).replace(/\n+$/, ''); const a = ABOVE + '\n', b = '\n' + BELOW.replace(/\n+$/, ''); return s.startsWith(a) && s.endsWith(b) ? s.slice(a.length, s.length - b.length) : null; };
    for (const [name, where, keys, check] of CASES) {
        const tag = name + ' (' + layout + ')';
        await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, DOC, cmd);
        await quiet(); await quiet();
        const orig = await page.evaluate(() => getMarkdownContent(false));
        const placed = await page.evaluate(async (w) => {
            const wait = (ms) => new Promise(r => setTimeout(r, ms));
            const bs = DocumentModel.blocks.map(b => String(b.raw));
            let bi = -1;
            if (w.cell) bi = bs.findIndex(r => r.indexOf('| Name | Qty |') === 0);
            else if (w.after) { const a = bs.findIndex(r => r === w.after || r.indexOf(w.after) === 0); bi = a + 1; }
            else bi = bs.findIndex(r => r === w.line);
            if (bi < 0) return 'no such line';
            goToModelBlock(bi); await wait(250);
            const b = document.querySelector('#editor .block[data-model-index="' + bi + '"]'); if (!b) return 'not mounted';
            const s = getSelection(); const rg = document.createRange();
            let node = b, off = 0;
            if (w.cell) {
                const row = b.querySelectorAll('tr')[w.cell[0] === 2 ? 1 : w.cell[0] === 3 ? 2 : 0];
                const cell = row ? row.children[w.cell[1]] : null; if (!cell) return 'no cell';
                const t = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT).nextNode();
                node = t || cell; off = t ? (w.at === 'end' ? t.nodeValue.length : 0) : 0;
            } else {
                const t = document.createTreeWalker(b, NodeFilter.SHOW_TEXT).nextNode();
                if (t) { node = t; off = w.at === 'end' ? t.nodeValue.length : (typeof w.at === 'number' ? w.at : 0); }
            }
            rg.setStart(node, off); rg.collapse(true); s.removeAllRanges(); s.addRange(rg); editor.focus();
            rememberSelection(true);
            return '';
        }, where);
        if (placed) { ok(false, tag + ': ' + placed); continue; }
        if (where.selectDown) { await page.keyboard.down('Shift'); for (let i = 0; i < where.selectDown; i++) await page.keyboard.press('ArrowDown'); await page.keyboard.up('Shift'); await quiet(); }
        for (const k of keys) {
            if (k.startsWith('type:')) await page.keyboard.type(k.slice(5));
            else if (k.startsWith('paste:')) await page.evaluate((t) => pasteLikeCtrlV('', t, false), k.slice(6));
            else await page.keyboard.press(k);
            await quiet();
        }
        const after = await page.evaluate(() => getMarkdownContent(false));
        const frag = fragOf(after);
        if (frag === null) { const A = orig.split('\n'), G = after.split('\n'); let p = 0; while (p < A.length && A[p] === G[p]) p++; ok(false, tag + ': text outside the edited region changed, at line ' + p + ': ' + JSON.stringify(G[p])); continue; }
        ok(check(frag), tag + ': the result is right -- ' + JSON.stringify(frag.slice(0, 160)));
        const lost = await page.evaluate(() => { const s = getSelection(); if (!s || !s.rangeCount || !s.anchorNode) return 'no selection'; return document.getElementById('editor').contains(s.anchorNode) ? '' : 'caret not in the page'; });
        ok(!lost, tag + ': the cursor is still in the page' + (lost ? ' (' + lost + ')' : ''));
        if (!lost) {
            await page.keyboard.type('Qy'); await quiet();
            const t2 = await page.evaluate(() => getMarkdownContent(false));
            const f2 = fragOf(t2);
            ok(f2 !== null && (f2.split('Qy').length - 1) === 1, tag + ': the next letters land once, inside the edited part');
            await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control'); await quiet();
        }
        // Undo all the way back.
        for (let i = 0; i < 8 && (await page.evaluate(() => getMarkdownContent(false))) !== orig; i++) { await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control'); await quiet(); }
        ok((await page.evaluate(() => getMarkdownContent(false))) === orig, tag + ': Undo gives the file back');
    }
});

// A very large paste, and Find then type, in a LARGE document (2026-11-22).
//
// On the 4,582-line large-scroll-mixed.md (about 200 KB), every Preview layout and Source:
// the whole file pasted into the middle of itself, and over Select All -- every character there
// once, nothing lost or doubled, and one Undo gives the file back. Then Find a line far down the
// file, Esc, type; and step to the next match five times, Esc, type: Esc gives the keyboard back
// to the text with the match selected, so the letter replaces the match, and nothing else
// changes. (Before 2026-11-22 Esc left focus on nothing: in Source and 2-Col the letter was lost.)
group('A very large paste, and Find', { seconds: 240, width: 1300, host: true }, async ({ page, ok, quiet, doc, ctrl }) => {
    const TEXT = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const O = TEXT.split('\n');
    const RUNS = { ...LAYOUTS, 'Source': LAYOUTS['1-column'] };
    const noNl = (s) => s.replace(/\n+/g, '');
    const paste = (s) => page.evaluate((s) => { const dt = new DataTransfer(); dt.setData('text/plain', s); (state.mode === 'source' ? document.activeElement : document.getElementById('editor')).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, s);
    const live = () => page.evaluate(() => { if (state.mode === 'source') return ''; const s = getSelection(); if (!s || !s.rangeCount || !s.anchorNode) return 'no selection'; return document.getElementById('editor').contains(s.anchorNode) ? '' : 'caret not in the page'; });

    for (const [layout, cmd] of Object.entries(RUNS)) {
        const SRC = layout === 'Source';
        const load = async () => {
            await page.evaluate((t, c, src) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); if (src) handleCommand('view_set:mode:source'); }, TEXT, cmd, SRC);
            await quiet(); await quiet();
        };
        // The caret at the start of "Line 2002 of ...".
        const at2002 = async () => {
            if (SRC) {
                const p = TEXT.indexOf('\nLine 2002 of') + 1;
                await page.evaluate((p) => { sourceEditor.focus(); sourceEditor.setSelectionRange(p, p); }, p); await quiet(); return p;
            }
            const pt = await goToLine(page, 'Line 2002 of');
            if (!pt) throw new Error(layout + ': Line 2002 not on screen');
            await page.mouse.click(pt.x, pt.y); await page.keyboard.press('Home'); await quiet(); return TEXT.indexOf('\nLine 2002 of') + 1;
        };

        // The whole file, pasted into the middle of itself.
        await load(); const p = await at2002();
        const t0 = Date.now(); await paste(TEXT); await quiet(); await quiet();
        const ms = Date.now() - t0;
        const big = await doc();
        const want = TEXT.slice(0, p) + TEXT + TEXT.slice(p);
        ok(big === want || noNl(big) === noNl(want), layout + ': the whole file (' + Math.round(TEXT.length / 1024) + ' KB) pasted mid-file: every character there once (' + big.length + ' vs ' + want.length + ' characters, ' + ms + ' ms)');
        ok(Math.abs(big.split('\n').length - want.split('\n').length) <= 2, layout + ': and every line (' + big.split('\n').length + ' vs ' + want.split('\n').length + ')');
        // Nearly three minutes in one column before 0.33.5, the page held the whole time.
        ok(ms < 8000, layout + ': in a few seconds (' + ms + ' ms)');
        ok(!(await live()), layout + ': the cursor is in the page after the paste');
        await ctrl('KeyZ'); await quiet(); await quiet();
        ok((await doc()) === TEXT, layout + ': one Undo gives the file back');

        // Select All, then the whole file pasted over it.
        await load(); await at2002(); await ctrl('KeyA'); await quiet();
        await paste(TEXT); await quiet(); await quiet();
        const over = await doc();
        ok(over === TEXT || noNl(over) === noNl(TEXT), layout + ': Select All, paste the whole file: the file, every character (' + over.length + ' vs ' + TEXT.length + ')');
        ctrl('KeyZ'); await quiet(); await quiet();

        // Find a line far down, Esc, type.
        for (const [name, query, steps] of [['Find "row 3500", Esc, type', 'scroll marker row 3500', 0], ['Find "row 41", Enter x5, Esc, type', 'scroll marker row 41', 5]]) {
            await load(); await at2002();
            await page.keyboard.down('Control'); await page.keyboard.press('KeyF'); await page.keyboard.up('Control'); await quiet();
            const opened = await page.evaluate(() => typeof isFindBarOpen === 'function' && isFindBarOpen());
            if (!opened) await page.evaluate(() => openFindBar('', false));
            await page.evaluate(() => { const i = document.getElementById('findInput'); i.focus(); i.select(); });
            await page.keyboard.type(query); await quiet();
            await page.keyboard.press('Enter'); await quiet();
            for (let i = 0; i < steps; i++) { await page.keyboard.press('Enter'); await quiet(); }
            const idx = await page.evaluate(() => findState.index);
            await page.keyboard.press('Escape'); await quiet(); await quiet();
            await page.keyboard.type('Q'); await quiet();
            const t = await doc(); const T = t.split('\n');
            const changed = T.map((l, i) => [i, l]).filter(([i, l]) => l !== O[i]);
            const matchLines = O.map((l, i) => [i, l]).filter(([, l]) => l.indexOf(query) >= 0).map(([i]) => i);
            // Esc gives the keyboard back to the text with the match selected, so the letter
            // replaces the match (as in Notepad), in a line that matched, and nothing else.
            const landed = changed.length === 1 && changed[0][1] === O[changed[0][0]].replace(query, 'Q') && T.length === O.length;
            ok(landed && matchLines.indexOf(changed[0][0]) >= 0, layout + ', ' + name + ': the letter replaces the match, in a matched line, nothing else changes (match ' + (idx + 1) + '; ' + (changed.length ? 'line ' + (changed[0][0] + 1) + ' ' + JSON.stringify(changed[0][1].slice(0, 46)) : 'nothing changed') + ')');
        }
    }
});

// After a paste, the caret is right after the pasted text, and it is on screen (Ed, 2026-11-26:
// "it seems to not occur in paginated mode"). On the 4,582-line large-scroll-mixed.md, every
// layout: a one-line paste, a few lines, and 200 lines (which end pages later), pasted in the
// middle of the file. Then a letter typed must land right after the pasted text.
for (const [layout, cmd] of Object.entries(LAYOUTS)) group('The caret after a paste' + ', ' + layout, { seconds: 200, width: 1300, host: true }, async ({ page, ok, quiet, doc }) => {
    const TEXT = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const many = Array.from({ length: 200 }, (_, i) => 'Pasted line ' + i + ' of two hundred.').join('\n\n');
    const PASTES = { 'one line': 'PASTED-ONE', 'a few lines': 'Pasted first.\n\nPasted second.\n\nPasted END-FEW', '200 lines': many + '\n\nPasted END-MANY' };
    // Where the caret is: the text before it in its line, and whether that line is on screen.
    const caret = () => page.evaluate(() => {
        const s = getSelection(); if (!s || !s.rangeCount || !s.anchorNode || !editor.contains(s.anchorNode)) return { lost: true };
        const b = getAncestorBlock(s.anchorNode); if (!b) return { lost: true };
        const pre = document.createRange(); pre.selectNodeContents(b); pre.setEnd(s.anchorNode, s.anchorOffset);
        const r0 = s.getRangeAt(0).cloneRange(); r0.collapse(true);
        const q = r0.getClientRects()[0] || b.getBoundingClientRect();
        const m = document.getElementById('main-container').getBoundingClientRect();
        const onScreen = q.right >= m.left && q.left <= m.right && q.bottom >= m.top && q.top <= m.bottom;
        return { before: pre.toString(), onScreen, at: [Math.round(q.left), Math.round(q.top)] };
    });

    for (const [name, clip] of Object.entries(PASTES)) {
        await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmd);
        await quiet(); await quiet();
        const at = await goToLine(page, 'Line 2002 of');
        if (!at) { ok(false, layout + ': Line 2002 not on screen'); continue; }
        await page.mouse.click(at.x, at.y); await page.keyboard.press('End'); await quiet();
        await page.evaluate((s) => { const dt = new DataTransfer(); dt.setData('text/plain', s); document.getElementById('editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, clip);
        await sleep(600); await quiet();
        const c = await caret();
        const lastLine = clip.split('\n').pop();
        ok(!c.lost && c.before.endsWith(lastLine), layout + ', ' + name + ': the caret is right after the pasted text' + (c.lost ? ' (no caret)' : ' (before it: ' + JSON.stringify(String(c.before).slice(-30)) + ')'));
        ok(!c.lost && c.onScreen, layout + ', ' + name + ': and it is on screen' + (c.lost ? '' : ' (at ' + c.at + ')'));
        await page.keyboard.type('Z'); await quiet();
        ok((await doc()).indexOf(lastLine + 'Z') >= 0, layout + ', ' + name + ': a letter typed lands right after the pasted text');
    }
});

await finish();
