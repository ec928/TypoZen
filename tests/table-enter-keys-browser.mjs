/**
 * Keys in a table cell (Ed, 2026-12-09). Enter goes to the same column of the next row, adding a
 * row after the last; Shift+Enter, Ctrl+Enter and Alt+Enter are a line break inside the cell, saved
 * as "<br>" (a row is one line of the file). Up and Down go to the cell above and below; Left and
 * Right run through the cells and on to the next row. A "<br>" already in a cell shows as a break
 * and saves as written. Before this, Enter in a cell did nothing, Up and Down went across the row,
 * and "<br>" showed as the text "<br>".
 * Real clicks and keys, in the middle of a large document: two pages, 2-Col scroll, 1-column.
 *
 *   node tests/table-enter-keys-browser.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import puppeteer from 'puppeteer';

const appDir = process.env.TZ_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LARGE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').split('\n');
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

let passed = 0, failed = 0;
const ok = (c, m) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const deadline = setTimeout(() => { console.error('DEADLINE'); process.exit(3); }, 120000);
const browser = await puppeteer.launch({ headless: 'new' });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 860 });
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    await page.goto(pathToFileURL(path.join(appDir, 'TypoZen_Template.html')).href, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function', { timeout: 15000 });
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
        // "|  X |": a new row is written "|  |  |" and the letter goes after both spaces, as Tab's
        // new row has always done. Markdown trims a cell, so it shows and reads as "X".
        ['Enter in the last row adds a row and goes to it', 'Wplum', false, ['Enter', 'X'],
            TABLE.concat(['|  X |  |'])],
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
    for (const [layout, cols, scroll] of [['two pages', 2, 'pagination'], ['2-Col scroll', 2, 'scroll'], ['1-column', 1, 'scroll']]) {
        await page.evaluate((c, s) => {
            handleCommand('view_set:mode:preview'); handleCommand('view_set:columns:' + c); handleCommand('view_set:scroll:' + s);
        }, cols, scroll);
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
    ok(errs.length === 0, 'no page errors ' + JSON.stringify(errs.slice(0, 2)));
} catch (e) {
    failed++; console.error('stopped: ' + (e && e.stack || e));
} finally { await browser.close(); clearTimeout(deadline); }
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'TABLE ENTER KEYS FAILED' : 'TABLE ENTER KEYS PASSED');
process.exit(failed ? 1 : 0);
