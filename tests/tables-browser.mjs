/**
 * Tables: Enter goes down, and the ways out.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, sleep, here } from './page-suite.mjs';
import { settled } from './settle.mjs';
import { LAYOUTS } from './layouts.mjs';

// Keys in a table cell (Ed, 2026-12-09). Enter goes to the same column of the next row, adding a
// row after the last; Shift+Enter, Ctrl+Enter and Alt+Enter are a line break inside the cell, saved
// as "<br>" (a row is one line of the file). Up and Down go to the cell above and below; Left and
// Right run through the cells and on to the next row. A "<br>" already in a cell shows as a break
// and saves as written. Before this, Enter in a cell did nothing, Up and Down went across the row,
// and "<br>" showed as the text "<br>".
// Real clicks and keys, in the middle of a large document: two pages, then 1-column.
group('Enter in a table', { seconds: 240, width: 1280, height: 860 }, async ({ page, ok }) => {
    const LARGE = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').split('\n');
    const MID = (() => {
        let fence = false;
        for (let i = 0; i < LARGE.length; i++) {
            if (/^\s*(```|~~~)/.test(LARGE[i])) fence = !fence;
            else if (!fence && i >= LARGE.length / 2 && !LARGE[i].trim() && !(LARGE[i - 1] || '').trim().startsWith('|')) return i;
        }
        throw new Error('no blank line outside a fence');
    })();
    const TABLE = ['| Witem | Wnotes |', '|---|---|', '| Wapple | Wred Kpicked |', '| Wpear | Wgreen<br>Wsoft |', '| Wplum | Wlast |'];
    const PIECE = ['', 'Q041 table below', ''].concat(TABLE, ['', 'Q042 after', '']);
    const DOC = LARGE.slice(0, MID).concat(PIECE, LARGE.slice(MID)).join('\n');
    // A cell with an empty line in it (Ed, 2026-12-09: Up and Down from the empty line left the cell).
    const GAP = '| Mone | Ma<br>Mb<br><br>Md<br>Me | Mtwo |';
    const DOC2 = DOC.replace(TABLE.join('\n'), ['| Mh | Mi | Mj |', '|---|---|---|', '| Mtop | Mup | Mx |', GAP, '| Mlow | Mdown | My |'].join('\n'));
    const kb = page.keyboard;
    // Where a word starts (before its first letter), or just after it ends.
    const pt = (w, end) => page.evaluate((w, end) => {
        const tw = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT); let t;
        while ((t = tw.nextNode())) {
            const i = t.nodeValue.indexOf(w); if (i < 0) continue;
            const r = document.createRange();
            if (end) { r.setStart(t, i + w.length - 1); r.setEnd(t, i + w.length); } else { r.setStart(t, i); r.setEnd(t, i + 1); }
            const b = r.getBoundingClientRect();
            if (b.width && b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight) return { x: end ? b.right - 1 : b.left + 1, y: b.top + b.height / 2 };
        }
        return null;
    }, w, end);
    const lines = async () => (await page.evaluate(() => getMarkdownContent(false))).split('\n');
    const open = async (doc) => {
        await page.evaluate((d) => loadMarkdownContent(d), doc || DOC);
        await sleep(300);
        await page.evaluate(() => goToModelBlock(DocumentModel.blocks.findIndex(b => b.raw.indexOf('Q041') >= 0)));
        await sleep(500);
    };
    const press = async (k) => {
        if (k === 'Shift+Enter') { await kb.down('Shift'); await kb.press('Enter'); await kb.up('Shift'); }
        else if (k === 'UNDO') { await kb.down('Control'); await kb.press('z'); await kb.up('Control'); }
        else if (k === 'BUTTON') {
            // The table bar's "New line in cell", clicked with the mouse where it is on screen.
            const b = await page.evaluate(() => {
                const el = document.getElementById('tblPopLineBreak');
                const r = el && el.getBoundingClientRect();
                return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
            });
            if (!b) throw new Error('the New line in cell button is not on screen');
            await page.mouse.click(b.x, b.y);
        }
        else if (k.length === 1) await kb.type(k);
        else if (/^(Control|Alt|Shift)\+/.test(k)) {
            const [mod, key] = k.split('+');
            await kb.down(mod); await kb.press(key); await kb.up(mod);
        }
        else await kb.press(k);
        await sleep(80);
    };
    const T0 = DOC.split('\n').indexOf(TABLE[0]);
    // [name, word, click at its end?, keys, the table it must become]
    // The table with row i of it replaced.
    const w = (i, s) => TABLE.map((l, k) => k === i ? s : l);
    const CASES = [
        ['Enter goes to the same column of the next row', 'Wred', false, ['Enter', 'X'],
            w(3, '| Wpear | Wgreen<br>WsoftX |')],
        ['Enter in the last row adds a row and goes to it', 'Wplum', false, ['Enter', 'X'],
            TABLE.concat(['| X |  |'])],
        ['Enter in the header goes to the first row', 'Wnotes', false, ['Enter', 'X'],
            w(2, '| Wapple | Wred KpickedX |')],
        ['Shift+Enter in the middle of a cell breaks the line there', 'Kpicked', false, ['Shift+Enter', 'Y'],
            w(2, '| Wapple | Wred <br>YKpicked |')],
        ['Shift+Enter at the end of a cell, then typing, goes on the new line', 'Kpicked', true, ['Shift+Enter', 'Y'],
            w(2, '| Wapple | Wred Kpicked<br>Y |')],
        ['Undo takes a Shift+Enter back', 'Kpicked', false, ['Shift+Enter', 'UNDO'], TABLE],
        ['Backspace after Shift+Enter takes the break back', 'Kpicked', false, ['Shift+Enter', 'Backspace'], TABLE],
        ['the table bar\'s New line in cell does what Shift+Enter does', 'Kpicked', false, ['BUTTON', 'Y'],
            w(2, '| Wapple | Wred <br>YKpicked |')],
        ['typing beside a <br> already in the file keeps it', 'Wsoft', false, ['Z'],
            w(3, '| Wpear | Wgreen<br>ZWsoft |')],
        // Ctrl+Enter and Alt+Enter are line breaks too (Ed, 2026-12-09); they moved down before.
        ['Ctrl+Enter breaks the line in the cell', 'Kpicked', false, ['Control+Enter', 'Y'],
            w(2, '| Wapple | Wred <br>YKpicked |')],
        ['Alt+Enter breaks the line in the cell', 'Wred', true, ['Alt+Enter', 'Y'],
            w(2, '| Wapple | Wred<br>Y Kpicked |')],
        ['Ctrl+Enter with text selected in a cell puts the break in its place', 'Kpicked', false, ['Shift+End', 'Control+Enter', 'Y'],
            w(2, '| Wapple | Wred <br>Y |')],
        // Up and Down go to the cell above and below (Ed, 2026-12-09). Before, Down from the first
        // column went across to the second, and Up from a row went to the end of the row above.
        ['Down goes to the cell below, not across', 'Witem', false, ['ArrowDown', 'X'],
            w(2, '| XWapple | Wred Kpicked |')],
        ['Up goes to the cell above', 'Wpear', false, ['ArrowUp', 'X'],
            w(2, '| XWapple | Wred Kpicked |')],
        ['Down from a one-line cell beside a two-line one', 'Wpear', false, ['ArrowDown', 'X'],
            w(4, '| XWplum | Wlast |')],
        ['Down in a two-line cell goes to its second line', 'Wgreen', false, ['ArrowDown', 'X'],
            w(3, '| Wpear | Wgreen<br>XWsoft |')],
        ['Down from the last line of a two-line cell goes to the cell below', 'Wsoft', false, ['ArrowDown', 'X'],
            w(4, '| Wplum | XWlast |')],
        ['Up from the first line of a two-line cell goes to the cell above', 'Wgreen', false, ['ArrowUp', 'X'],
            w(2, '| Wapple | XWred Kpicked |')],
        ['Right at the end of a row goes to the start of the next', 'Kpicked', true, ['ArrowRight', 'X'],
            w(3, '| XWpear | Wgreen<br>Wsoft |')],
        ['Left at the start of a row goes to the end of the one above', 'Wpear', false, ['ArrowLeft', 'X'],
            w(2, '| Wapple | Wred KpickedX |')]
    ];
    for (const [layout, cmd] of Object.entries(LAYOUTS)) {
        await page.evaluate((c) => {
            handleCommand('view_set:mode:preview'); handleCommand(c);
        }, cmd);
        await open();
        const seen = await page.evaluate(() => {
            const i = DocumentModel.blocks.findIndex(b => /Wsoft/.test(b.raw));
            const el = document.querySelector('#editor .block[data-model-index="' + i + '"]');
            const td = el && [...el.querySelectorAll('td')].find(c => /Wsoft/.test(c.textContent));
            return { mounted: document.querySelectorAll('#editor .block').length, blocks: DocumentModel.blocks.length,
                cell: td ? td.innerText : null, brs: td ? td.querySelectorAll('br').length : -1 };
        });
        ok(seen.mounted < seen.blocks, layout + ': the document is long enough that Preview holds only part of it (' + seen.mounted + ' of ' + seen.blocks + ')');
        ok(seen.cell === 'Wgreen\nWsoft' && seen.brs === 1, layout + ': a <br> in a cell shows as a line break, not as text (' + JSON.stringify(seen.cell) + ')');
        for (const [name, word, atEnd, keys, want] of CASES) {
            const label = layout + ', ' + name;
            await open();
            const at = await pt(word, atEnd);
            if (!at) { ok(false, label + ' (premise: "' + word + '" on screen)'); continue; }
            const before = await lines();
            await page.mouse.click(at.x, at.y);
            await sleep(60);
            for (const k of keys) await press(k);
            await sleep(300);
            const after = await lines();
            const exp = before.slice(0, T0).concat(want, before.slice(T0 + TABLE.length));
            const diff = [];
            for (let i = 0; i < Math.max(exp.length, after.length); i++) if (exp[i] !== after[i]) diff.push(JSON.stringify(after[i]) + ' want ' + JSON.stringify(exp[i]));
            ok(diff.length === 0, label + ': the file changes only as intended' + (diff.length ? ' -- ' + diff.slice(0, 3).join('; ') : ''));
        }
        // Shift+Enter shows the second line on screen at once.
        await open();
        const at = await pt('Kpicked', false);
        await page.mouse.click(at.x, at.y); await sleep(60); await press('Shift+Enter'); await sleep(200);
        const shown = await page.evaluate(() => {
            const td = [...document.querySelectorAll('#editor td')].find(c => /Kpicked/.test(c.textContent));
            return td ? td.innerText.replace(/ /g, ' ') : null;
        });
        ok(/^Wred\s*\nKpicked$/.test(shown || ''), layout + ': Shift+Enter shows the cell on two lines (' + JSON.stringify(shown) + ')');
        // Onto the empty line of a cell, then on: the next line of that cell, not the next cell.
        for (const [name, word, keys, want] of [
            ['Down from an empty line in a cell goes to the line below it', 'Mb', ['ArrowDown', 'ArrowDown', 'X'], '| Mone | Ma<br>Mb<br><br>XMd<br>Me | Mtwo |'],
            ['Up from an empty line in a cell goes to the line above it', 'Md', ['ArrowUp', 'ArrowUp', 'X'], '| Mone | Ma<br>XMb<br><br>Md<br>Me | Mtwo |'],
            ['typing on the empty line puts it there', 'Mb', ['ArrowDown', 'X'], '| Mone | Ma<br>Mb<br>X<br>Md<br>Me | Mtwo |']
        ]) {
            await open(DOC2);
            const p = await pt(word, false);
            if (!p) { ok(false, layout + ', ' + name + ' (premise: "' + word + '" on screen)'); continue; }
            const was = (await lines()).filter(l => l.indexOf('Mone') < 0).join('\n');
            await page.mouse.click(p.x, p.y); await sleep(60);
            for (const k of keys) await press(k);
            await sleep(300);
            const all = await lines();
            const row = all.find(l => l.indexOf('Mone') >= 0);
            const rest = all.filter(l => l.indexOf('Mone') < 0).join('\n') === was;
            ok(row === want && rest, layout + ', ' + name + (row === want ? '' : ' -- got ' + JSON.stringify(row)) + (rest ? '' : ' (and other lines changed)'));
        }
    }
    const tip = await page.evaluate(() => { const b = document.getElementById('tblPopLineBreak'); return b ? b.title : null; });
    ok(/Shift\+Enter/.test(tip || ''), 'the button\'s tooltip names the shortcut (' + JSON.stringify(tip) + ')');
});

// The caret used to fall out of a table and stay there. Letters typed on the
// border were drawn and then dropped, because a table saves only its cells.
group('Leaving a table', { height: 800, host: true }, async ({ page, ok: check }) => {

    const TABLE = [
        '| Header 1 | Header 2 | Header 3 | Header 4 |',
        '| --- | --- | --- | --- |',
        '| Cell1,1 | Cell1,2 | Cell1,3 | Cell1,4 |',
        '| Cell2,1 | Cell2,2 | Cell2,3 | Cell2,4 |',
        '| Cell6,1 | Cell6,2 | Cell6,3 | Cell6,4 |'
    ].join('\n');
    async function load(doc) {
        await page.evaluate((d) => {
            localStorage.clear();
            handleCommand('view_set:mode:preview');
            handleCommand('view_set:layout:scroll');
            loadMarkdownContent(d);
        }, doc);
        await settled(page);
    }
    const where = () => page.evaluate(() => {
        const sel = getSelection();
        const n = sel && sel.anchorNode;
        const el = n && (n.nodeType === 1 ? n : n.parentElement);
        const cell = el && el.closest ? el.closest('td, th') : null;
        const block = el && el.closest ? el.closest('#editor .block') : null;
        const blocks = Array.prototype.slice.call(document.querySelectorAll('#editor .block'));
        return {
            inCell: !!cell,
            cell: cell ? cell.textContent : '',
            blockIndex: block ? blocks.indexOf(block) : -1,
            blocks: blocks.length,
            hasTable: !!(block && block.querySelector('table')),
            raw: block ? (block.getAttribute('data-raw') || '') : '',
            md: getMarkdownContent(false)
        };
    });
    async function clickCell(sel) {
        const pt = await page.evaluate((s) => {
            const cell = document.querySelector(s);
            const r = cell.getBoundingClientRect();
            return { x: r.left + 10, y: r.top + r.height / 2 };
        }, sel);
        await page.mouse.click(pt.x, pt.y);
        await sleep(80);
    }

    console.log('\n=== a short table\'s frame sits on the last column ===');
    await load(TABLE);
    const edge = await page.evaluate(() => {
        const w = document.querySelector('#editor .table-wrapper').getBoundingClientRect();
        const cell = document.querySelector('#editor tbody tr:last-child td:last-child').getBoundingClientRect();
        const ed = document.getElementById('editor').getBoundingClientRect();
        return { gap: w.right - cell.right, wrap: w.width, ed: ed.width };
    });
    check(edge.gap < 3 && edge.wrap < edge.ed - 40, 'the frame closes on the last column instead of stretching across the page', edge);
    await load([
        '| Media Type | Extensions | Default Layout (User Editable?) |',
        '|---|---|---|',
        '| Code | .html, .css, .js, .cs, .json, .bat, .ps1, .log, .csv | Scroll (Fixed) |'
    ].join('\n'));
    const wide = await page.evaluate(() => {
        const w = document.querySelector('#editor .table-wrapper');
        const wr = w.getBoundingClientRect();
        const cell = w.querySelector('td:last-child').getBoundingClientRect();
        const ed = document.getElementById('editor').getBoundingClientRect();
        return { gap: wr.right - cell.right, wrap: wr.width, ed: ed.width, scroll: w.scrollWidth > w.clientWidth + 2, h: cell.height };
    });
    check(wide.gap < 3 && wide.wrap <= wide.ed + 2 && !wide.scroll, 'a wider table stays inside the page, with the frame on the last column', wide);

    console.log('\n=== last row leaves downward, and the table stays ===');
    await load(TABLE);
    await clickCell('#editor tbody tr:last-child td:last-child');
    await page.keyboard.press('ArrowDown');
    await settled(page);
    let w = await where();
    check(!w.hasTable && w.blockIndex === 1 && w.raw === '', 'ArrowDown from the last row opens a paragraph after the table', w);
    check(w.md.indexOf('Cell6,4') >= 0 && w.md.indexOf('| Header 1 |') === 0, 'the table text is unchanged', w.md);
    await page.keyboard.type('After');
    await settled(page);
    w = await where();
    check(w.raw === 'After' && w.md.endsWith('\nAfter') && !w.hasTable, 'typing lands in that paragraph and is saved', w);

    console.log('\n=== a middle row does not leave, and Enter still does not split ===');
    await load(TABLE);
    await clickCell('#editor tbody tr:first-child td:first-child');
    await page.keyboard.press('ArrowDown');
    await sleep(40);
    w = await where();
    check(w.hasTable && w.inCell && w.blocks === 1, 'ArrowDown from the first data row stays in the table', w);
    await page.keyboard.press('Enter');
    await settled(page);
    w = await where();
    check(w.hasTable && w.blocks === 1 && w.md.indexOf('\nAfter') < 0, 'Enter in a cell leaves the table one block', w.md);
    await page.keyboard.press('Tab');
    await sleep(40);
    w = await where();
    check(w.hasTable && w.inCell && w.blocks === 1 && w.cell !== 'Cell1,1', 'Tab still moves to another cell', w);

    console.log('\n=== a click in a cell stays there ===');
    await clickCell('#editor tbody tr:last-child td:first-child');
    w = await where();
    check(w.hasTable && w.inCell && w.cell.indexOf('Cell6,1') >= 0 && w.blocks === 1, 'a click in a cell does not leave the table', w);

    console.log('\n=== clicks under the table leave ===');
    await load(TABLE);
    // The table toolbar sits just under the grid when there is no room above it.
    // A click on it inserts a row; the exit click has to land on the page instead.
    const spots = await page.evaluate(() => {
        const b = document.querySelector('#editor .block').getBoundingClientRect();
        const ed = document.getElementById('editor').getBoundingClientRect();
        const wrap = document.getElementById('editor-wrapper').getBoundingClientRect();
        function describe(n) {
            if (!n) return 'none';
            if (n.closest && n.closest('#tablePop, #selPop, #linkPop')) return 'popover';
            return n.id || n.tagName;
        }
        let gap = null;
        for (let y = b.bottom + 4; y < b.bottom + 160 && !gap; y += 6) {
            const x = b.left + 36;
            const n = document.elementFromPoint(x, y);
            if (!n || !n.closest) continue;
            if (n.closest('#tablePop, #selPop, #linkPop, button')) continue;
            if (n.closest('td, th')) continue;
            if (n.id === 'editor' || n.id === 'editor-wrapper' || n.closest('#editor'))
                gap = { x: x, y: y, hit: describe(n) };
        }
        const far = { x: ed.left + 30, y: Math.min(ed.bottom - 8, wrap.bottom - 8) };
        const padY = Math.min(wrap.bottom - 24, Math.max(ed.bottom + 40, b.bottom + 80));
        const pad = { x: wrap.left + 48, y: padY };
        return {
            gap: gap, far: far, pad: pad,
            farHit: describe(document.elementFromPoint(far.x, far.y)),
            padHit: describe(document.elementFromPoint(pad.x, pad.y)),
            blockBottom: b.bottom, edBottom: ed.bottom, wrapBottom: wrap.bottom
        };
    });
    console.log('  hits ' + JSON.stringify(spots));
    check(!!spots.gap, 'found a point under the table that is not the toolbar', spots);
    if (spots.gap) {
        await page.mouse.click(spots.gap.x, spots.gap.y);
        await settled(page);
        w = await where();
        check(!w.hasTable && w.blockIndex === 1 && w.md.indexOf('| Header 1 |') === 0, 'a click just under the table opens the next paragraph', w);
    }
    await load(TABLE);
    await page.mouse.click(spots.far.x, spots.far.y);
    await settled(page);
    w = await where();
    check(!w.hasTable && w.blockIndex === 1, 'a click in the empty editor under the table does too', w);
    await load(TABLE);
    await page.mouse.click(spots.pad.x, spots.pad.y);
    await settled(page);
    w = await where();
    check(!w.hasTable && w.blockIndex === 1, 'a click in the empty page under the editor does too', w);

    console.log('\n=== a caret already outside the cells can still be clicked out ===');
    await load(TABLE);
    const beforeMd = await page.evaluate(() => getMarkdownContent(false));
    await page.evaluate(() => {
        const block = document.querySelector('#editor .block');
        const t = document.createTextNode('');
        block.appendChild(t);
        const sel = getSelection();
        const r = document.createRange();
        r.setStart(t, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
    });
    await sleep(80);
    const under = await page.evaluate(() => {
        const b = document.querySelector('#editor .block').getBoundingClientRect();
        const x = b.left + 30;
        const y = b.bottom + 6;
        const n = document.elementFromPoint(x, y);
        const pop = n && n.closest && n.closest('#tablePop');
        return { x: x, y: y, pop: !!pop };
    });
    if (!under.pop) {
        await page.mouse.click(under.x, under.y);
        await settled(page);
        w = await where();
        check(!w.hasTable && w.blockIndex === 1 && w.md === beforeMd, 'clicking the border below a stuck caret leaves, and the table is unchanged', w);
    } else {
        check(false, 'the toolbar was still covering the border after the caret left the cells', under);
    }

    console.log('\n=== an existing paragraph is used, not duplicated ===');
    await load(TABLE + '\nAlready here.');
    await clickCell('#editor tbody tr:last-child td:last-child');
    await page.keyboard.press('ArrowDown');
    await settled(page);
    w = await where();
    check(w.raw === 'Already here.' && w.blocks === 2 && w.md.indexOf('\n\n\n') < 0, 'ArrowDown moves into the paragraph that was already there', w);

    console.log('\n=== Backspace from a list into a table leaves the caret in the cell ===');
    await load('1. Keep this\n2. Drop this\n\n| A | B |\n|---|---|\n| C | D |\n');
    const drop = () => page.evaluate(() => {
        const tw = document.createTreeWalker(document.getElementById('editor'), NodeFilter.SHOW_TEXT);
        let t; while ((t = tw.nextNode()) && t.nodeValue.indexOf('Drop') < 0) {}
        const i = t.nodeValue.indexOf('Drop');
        const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
        const b = r.getBoundingClientRect();
        return { x: b.left + 1, y: b.top + b.height / 2 };
    });
    async function selectFromDropTo(cellSelector) {
        const from = await drop();
        const to = await page.evaluate((s) => {
            const r = document.querySelector(s).getBoundingClientRect();
            return { x: r.left + 8, y: r.top + r.height / 2 };
        }, cellSelector);
        await page.mouse.click(from.x, from.y);
        await sleep(40);
        await page.keyboard.down('Shift');
        await page.mouse.click(to.x, to.y);
        await page.keyboard.up('Shift');
        await sleep(40);
    }
    await selectFromDropTo('#editor tbody td');
    await page.keyboard.press('Backspace');
    await settled(page);
    w = await where();
    check(w.inCell && w.cell.indexOf('C') >= 0, 'the caret stays in the cell the selection ended in', w);
    await page.keyboard.type('Q');
    await settled(page);
    w = await where();
    check(w.inCell && w.cell.indexOf('Q') >= 0 && w.cell.indexOf('C') >= 0, 'the next letter is typed in that cell', w);
    check(w.md.indexOf('\nQ\n') < 0 && w.md.indexOf('| Q') >= 0, 'the letter is not a paragraph after the table', w.md);

    console.log('\n=== a cut from the start of a line into a lower row keeps the rest of the table ===');
    for (const key of ['Delete', 'Shift+Enter', 'Control+x']) {
        await load('1. Keep this\n2. Drop this\n\n| A | B |\n|---|---|\n| C | D |\n| E | FF |\n| G | H |\n\nEnd.');
        await selectFromDropTo('#editor tbody tr:nth-child(2) td:last-child');
        const [mod, k] = key.includes('+') ? key.split('+') : [null, key];
        if (mod) await page.keyboard.down(mod);
        await page.keyboard.press(k);
        if (mod) await page.keyboard.up(mod);
        await page.keyboard.type('Q');
        await settled(page);
        w = await where();
        check(/\| +\| F?QF?F? \|\n\| G \| H \|\n\nEnd\.$/.test(w.md) && w.inCell, key + ', then a letter: the cell and the row under it are there, the letter in the cell', w);
    }

    console.log('\n=== the table bar goes with its table ===');
    const bar = () => page.evaluate(() => {
        const p = document.getElementById('tablePop').getBoundingClientRect(), t = document.querySelector('#editor table');
        return p.width ? Math.round(t ? Math.min(Math.abs(t.getBoundingClientRect().top - p.bottom), Math.abs(p.top - t.getBoundingClientRect().bottom)) : 999) : -1;
    });
    const long = Array.from({ length: 60 }, (_, i) => 'Line ' + i).join('\n\n');
    for (const [name, change, want] of [
        ['another document', () => loadMarkdownContent('Plain.'), 'gone'],
        ['Reader', () => handleCommand('view_set:mode:reader'), 'gone'],
        ['two pages', () => handleCommand('view_set:layout:pages'), 'beside'],
        ['scrolled a little', () => { document.getElementById('main-container').scrollTop = 60; }, 'beside'],
        ['scrolled away', () => { document.getElementById('main-container').scrollTop = 1500; }, 'gone']]) {
        await load('a\n\nb\n\nc\n\nd\n\n' + TABLE + '\n\n' + long);
        await clickCell('#editor tbody td');
        await page.keyboard.press('ArrowRight');
        await sleep(120);
        const before = await bar();
        await page.evaluate(change);
        await settled(page);
        await sleep(120);
        const after = await bar();
        check(before >= 0 && before < 20 && (want === 'gone' ? after === -1 : after >= 0 && after < 20), name + ': the bar is ' + want, { before, after });
    }
    await page.evaluate(() => handleCommand('view_set:layout:scroll'));

    console.log('\n=== ArrowUp from the header leaves upward ===');
    await load('Before.\n' + TABLE);
    await clickCell('#editor thead th:first-child');
    await page.keyboard.press('ArrowUp');
    await settled(page);
    w = await where();
    check(w.raw === 'Before.' && !w.hasTable && w.blockIndex === 0, 'ArrowUp from the header moves to the paragraph above', w);

    console.log('\n=== letters already painted on the border are kept ===');
    await load(TABLE);
    await page.evaluate(() => {
        const block = document.querySelector('#editor .block');
        const t = document.createTextNode(',kpo');
        block.appendChild(t);
        const sel = getSelection();
        const r = document.createRange();
        r.setStart(t, t.nodeValue.length);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
    });
    await page.keyboard.type('x');
    await settled(page);
    w = await where();
    check(w.raw === ',kpox' && w.md.endsWith('\n,kpox') && !w.hasTable, 'text on the border plus the next letter is its own paragraph', w);
    check(w.md.indexOf('| Header 1 |') === 0 && w.md.indexOf('Cell6,4') >= 0, 'and the table is still there', w.md);
});

await finish();
