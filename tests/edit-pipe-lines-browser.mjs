/**
 * Lines that start with "|" are a table only when the second has a separator row under the first
 * (Ed approved, 2026-12-08). Every other such line is a line of its own. They used to be one
 * block whatever they were: a folder tree drawn with "|--" (98 lines of a real user's notes)
 * showed as one paragraph, and a letter typed in a middle line saved the whole run onto one line.
 * Real clicks and keys, in the middle of a large document: two pages, 2-Col scroll, 1-column.
 *
 *   node tests/edit-pipe-lines-browser.mjs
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
const TREE = ['   |-- P031 save', '   |   |-- Wurope', '   |-- source'];
const ROWS = ['| P032 a | b |', '| Wcee | d |', '| e | f |'];
const TABLE = ['| P033 h | i |', '|---|---|', '| Wone | 2 |'];
const PIECE = [''].concat(TREE, [''], ROWS, [''], TABLE, ['']);
const DOC = LARGE.slice(0, MID).concat(PIECE, LARGE.slice(MID)).join('\n');

let passed = 0, failed = 0;
const ok = (c, m) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const deadline = setTimeout(() => { console.error('DEADLINE'); process.exit(3); }, 90000);
const browser = await puppeteer.launch({ headless: 'new' });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 1000 });
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    await page.goto(pathToFileURL(path.join(appDir, 'TypoZen_Template.html')).href, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function', { timeout: 15000 });
    const kb = page.keyboard;
    const pt = (w) => page.evaluate((w) => {
        const tw = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT); let t;
        while ((t = tw.nextNode())) {
            const i = t.nodeValue.indexOf(w); if (i < 0) continue;
            const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
            const b = r.getBoundingClientRect();
            if (b.width && b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight) return { x: b.left + 1, y: b.top + b.height / 2 };
        }
        return null;
    }, w);
    const lines = async () => (await page.evaluate(() => getMarkdownContent(false))).split('\n');
    const open = async () => {
        await page.evaluate((d) => loadMarkdownContent(d), DOC);
        await sleep(300);
        await page.evaluate(() => goToModelBlock(DocumentModel.blocks.findIndex(b => b.raw.indexOf('P031') >= 0)));
        await sleep(500);
    };
    // [name, word to click, keys, the line, what it must become (null: split in two, nothing lost)]
    const CASES = [
        ['a letter typed in the middle line of a folder tree', 'Wurope', ['X'], TREE[1], TREE[1].replace('Wurope', 'XWurope')],
        ['Backspace in the middle line of a folder tree', 'Wurope', ['Backspace'], TREE[1], TREE[1].replace(' Wurope', 'Wurope')],
        ['Enter in the middle line of a folder tree', 'Wurope', ['Enter'], TREE[1], null],
        ['a letter typed in the middle row of rows with no separator', 'Wcee', ['X'], ROWS[1], ROWS[1].replace('Wcee', 'XWcee')],
        ['a letter typed in a cell of a real table', 'Wone', ['X'], TABLE[2], TABLE[2].replace('Wone', 'XWone')]
    ];
    for (const [layout, cols, scroll] of [['two pages', 2, 'pagination'], ['2-Col scroll', 2, 'scroll'], ['1-column', 1, 'scroll']]) {
        await page.evaluate((c, s) => {
            handleCommand('view_set:mode:preview'); handleCommand('view_set:columns:' + c); handleCommand('view_set:scroll:' + s);
        }, cols, scroll);
        await open();
        const seen = await page.evaluate(() => {
            const el = (re) => { const i = DocumentModel.blocks.findIndex(b => re.test(b.raw)); return document.querySelector('#editor .block[data-model-index="' + i + '"]'); };
            const tree = el(/Wurope/), rows = el(/Wcee/), table = el(/Wone/);
            return {
                mounted: document.querySelectorAll('#editor .block').length, blocks: DocumentModel.blocks.length,
                // Leading spaces are drawn as no-break spaces, so they show.
                tree: tree ? tree.innerText.replace(/ /g, ' ') : null, rows: rows ? rows.innerText.replace(/ /g, ' ') : null,
                table: !!(table && table.querySelector('table')), tableRaw: (DocumentModel.blocks.find(b => /Wone/.test(b.raw)) || {}).raw
            };
        });
        ok(seen.mounted < seen.blocks, layout + ': the document is long enough that Preview holds only part of it (' + seen.mounted + ' of ' + seen.blocks + ')');
        ok(seen.tree === TREE[1], layout + ': the folder tree\'s middle line is a line of its own (' + JSON.stringify(seen.tree) + ')');
        ok(seen.rows === ROWS[1], layout + ': so is a row with no separator under its first (' + JSON.stringify(seen.rows) + ')');
        ok(seen.table && seen.tableRaw === TABLE.join('\n'), layout + ': a real table is still one table');
        for (const [name, word, keys, line, want] of CASES) {
            const label = layout + ', ' + name;
            await open();
            const at = await pt(word);
            if (!at) { ok(false, label + ' (premise: "' + word + '" on screen)'); continue; }
            const before = await lines();
            await page.mouse.click(at.x, at.y);
            await sleep(60);
            for (const k of keys) { if (k.length === 1) await kb.type(k); else await kb.press(k); }
            await sleep(300);
            const after = await lines();
            const k = before.indexOf(line);
            let exp;
            if (want !== null) exp = before.map(l => l === line ? want : l);
            else {
                // Split in two at the caret, nothing lost: the two lines put together are the line.
                const a = after[k], b = after[k + 1];
                const whole = (a || '') + (b || '');
                const kept = a !== undefined && b !== undefined && (whole === line || (a.replace(/\s+$/, '') + ' ' + b.replace(/^\s+/, '')) === line);
                ok(kept && after.length === before.length + 1, label + ': the line splits in two and nothing is lost -- ' + JSON.stringify([a, b]));
                exp = before.slice(0, k).concat([a, b], before.slice(k + 1));
            }
            const diff = [];
            for (let i = 0; i < Math.max(exp.length, after.length); i++) if (exp[i] !== after[i]) diff.push(JSON.stringify(after[i]) + ' want ' + JSON.stringify(exp[i]));
            ok(diff.length === 0, label + ': only that line changes in the file' + (diff.length ? ' -- ' + diff.slice(0, 2).join('; ') : ''));
        }
    }
    ok(errs.length === 0, 'no page errors ' + JSON.stringify(errs.slice(0, 2)));
} catch (e) {
    failed++; console.error('stopped: ' + (e && e.stack || e));
} finally { await browser.close(); clearTimeout(deadline); }
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'EDIT PIPE LINES FAILED' : 'EDIT PIPE LINES PASSED');
process.exit(failed ? 1 : 0);
