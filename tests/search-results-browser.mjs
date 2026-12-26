/**
 * The Search panel's results, by the keys and the mouse a reader uses.
 *
 * A row is a line that has a match, not a match: "the" made ten rows of line 35, all alike. It
 * starts with where it is and says what the page says, without the Markdown. Large document
 * first, two pages before the easier layouts.
 *
 *     node tests/search-results-browser.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import puppeteer from 'puppeteer';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = process.env.TZ_APP_DIR || path.join(here, '..');
let failed = 0;
const ok = (cond, what, more) => { if (!cond) failed++; console.log((cond ? '  OK   ' : '  FAIL ') + what + (cond || more === undefined ? '' : ' -- ' + JSON.stringify(more))); };
const info = (t) => console.log('  ..   ' + t);
const wait = ms => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({ headless: 'new' });
try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewport({ width: 1300, height: 850 });
    await page.goto(pathToFileURL(path.join(appDir, 'TypoZen_Template.html')).href);
    await page.waitForFunction(() => typeof handleCommand === 'function');
    const open = async (md, columns, scroll) => {
        await page.evaluate((m, c, s) => {
            exitSearchMode(); handleCommand('view_set:mode:preview');
            handleCommand('view_set:columns:' + c); handleCommand('view_set:scroll:' + s);
            loadMarkdownContent(m); switchTab('search');
        }, md, columns, scroll);
        await wait(500);
    };
    const type = async (q) => {
        await page.click('#sidebarSearchInput');
        await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
        await page.keyboard.type(q);
        const began = Date.now();
        await page.waitForFunction(q => findState.query === q, { timeout: 5000, polling: 20 }, q);
        return Date.now() - began;
    };
    const list = () => page.evaluate(() => {
        const l = document.getElementById('search-results-list'), box = l.getBoundingClientRect();
        const rows = [...l.querySelectorAll('.search-item[data-i]')], lit = l.querySelectorAll('.search-item.active'), cur = l.querySelectorAll('strong.current');
        const r = lit[0] && lit[0].getBoundingClientRect();
        const h = CSS.highlights.get('typozen-find-current');
        return {
            rows: rows.length, where: rows.map(x => x.querySelector('.search-line').textContent),
            text: rows.slice(0, 400).map(x => x.querySelector('.search-text').textContent),
            lit: lit.length, litWhere: lit[0] && lit[0].querySelector('.search-line').textContent, current: cur.length,
            next: cur[0] && cur[0].nextSibling ? (cur[0].nextSibling.data.match(/\w+/) || [''])[0] : '',
            seen: !!r && r.top >= box.top - 1 && r.bottom <= box.bottom + 1,
            index: findState.index, matches: findState.matches.length, scroll: l.scrollTop,
            line: findState.index >= 0 ? documentLineForModelOffset(findState.matches[findState.index].start) : 0,
            painted: h ? [...h][0].toString() : '', more: !!l.querySelector('.search-more')
        };
    });

    // 3,000 paragraphs: every third has the word three times, once in bold and once in a link.
    const big = [];
    for (let i = 0; i < 3000; i++) {
        big.push(i % 3 ? 'Paragraph ' + i + ' says nothing of note.' : 'Row ' + i + ' the **harbour** wall, the [harbour](https://example.org/a) light and the harbour master.');
    }
    const doc = big.join('\n\n');

    for (const [name, columns, scroll] of [['two pages', 2, 'pagination'], ['2 columns, scroll', 2, 'scroll'], ['1 column, scroll', 1, 'scroll']]) {
        console.log('\n=== ' + name + ', 6,000 lines ===');
        await open(doc, columns, scroll);
        const took = await type('harbour');
        ok(took < 1200, 'results come as you type (' + took + ' ms after the last key)');
        ok(await page.evaluate(() => document.activeElement.id) === 'sidebarSearchInput', 'and the typing stays in the box');
        let s = await list();
        ok(s.matches === 3000 && new Set(s.where).size === s.rows, 'one row for each line', { matches: s.matches, rows: s.rows, lines: new Set(s.where).size });
        ok(!/[*\]\[]|https/.test(s.text.join('')), 'no Markdown in what a row says', s.text[0]);
        await page.keyboard.press('Enter');
        await wait(250);
        await page.evaluate(() => findJumpTo(0));
        await wait(150);
        const walked = [];
        for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowDown'); await wait(60); const n = await list(); walked.push([n.index, n.litWhere, n.next, n.lit, n.current, n.painted]); }
        ok(JSON.stringify(walked) === JSON.stringify([[1, '1', 'light', 1, 1, 'harbour'], [2, '1', 'master', 1, 1, 'harbour'], [3, '7', 'wall', 1, 1, 'harbour'], [4, '7', 'light', 1, 1, 'harbour']]),
            'Down goes to every match, in the row and in the text', walked);
        await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await wait(100);
        s = await list();
        ok(s.index === 2 && s.litWhere === '1' && s.lit === 1, 'Up goes back into the row before', [s.index, s.litWhere, s.lit]);
        // Round the end: the last match is two thousand rows further than the list has drawn.
        await page.evaluate(() => findJumpTo(0));
        await page.keyboard.press('ArrowUp'); await wait(400);
        s = await list();
        ok(s.index === 2999 && +s.litWhere === s.line && s.seen && s.painted === 'harbour', 'Up from the first goes to the last, and its row is in view', [s.index, s.litWhere, s.line, s.seen, s.painted]);
        ok(await page.evaluate(d => DocumentModel.toMarkdown().trim() === d || getMarkdownContent().trim() === d, doc), 'and the document is as it was');
    }

    console.log('\n=== the text is edited ===');
    for (const mode of ['preview', 'source']) {
        await open('First line.\n\nThe harbour.\n\nMore.\n\nThe harbour wall.', 1, 'scroll');
        await page.evaluate(m => handleCommand('view_set:mode:' + m), mode);
        await wait(300);
        await type('harbour');
        const was = (await list()).where;
        const p = await page.evaluate(() => {
            const r = (state.mode === 'source' ? document.querySelector('.cm-line') : editor.querySelector('.block')).getBoundingClientRect();
            return { x: r.left + 20, y: r.top + r.height / 2 };
        });
        await page.mouse.click(p.x, p.y);
        await page.keyboard.press('Home');
        await page.keyboard.type('A harbour'); await page.keyboard.press('Enter');
        await wait(900);
        const now = await list();
        ok(was.join() === '3,7' && now.where.join() === '1,4,8', mode + ': the list and its line numbers follow', [was, now.where]);
        await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.press('z'); await page.keyboard.up('Control');
        await wait(900);
        ok((await list()).where.join() === '3,7', mode + ': and Undo', (await list()).where);
    }

    console.log('\n=== the list itself ===');
    await open(doc, 1, 'scroll');
    await type('harbou');
    let s = await list();
    ok(s.rows < 400, 'a long list is not all drawn at once', s.rows);
    const box = await (await page.$('#search-results-list')).boundingBox();
    await page.mouse.move(box.x + 60, box.y + 200);
    for (let i = 0; i < 40; i++) { await page.mouse.wheel({ deltaY: 1000 }); await wait(15); }
    await wait(150);
    let t = await list();
    ok(t.rows > s.rows, 'scrolling to the end adds more rows (' + s.rows + ' -> ' + t.rows + ')');
    ok(t.scroll > 5000, 'and does not go back to the top', t.scroll);
    await open(doc, 1, 'scroll');
    await type('harbour');
    await page.evaluate(() => findJumpTo(1500)); await wait(200);
    await page.mouse.move(box.x + 60, box.y + 200);
    s = await list();
    ok(s.rows < 400 && s.seen && s.litWhere === String(s.line), 'a match in the middle is listed with the rows round it', [s.rows, s.litWhere, s.line]);
    const topRow = () => page.evaluate(() => { const l = document.getElementById('search-results-list'), b = l.getBoundingClientRect().top; const r = [...l.querySelectorAll('.search-item[data-i]')].find(x => x.getBoundingClientRect().bottom > b); return +r.dataset.i; });
    let last = await topRow(), smooth = true;
    for (let i = 0; i < 60; i++) { await page.mouse.wheel({ deltaY: -300 }); await wait(15); const n = await topRow(); if (n > last || last - n > 60) smooth = false; last = n; }
    s = await list();
    ok(smooth && last < 1100, 'scrolling back up adds the rows before, without a jump', [last, smooth]);
    ok(new Set(s.where).size === s.rows && s.where.every((w, i) => !i || +w > +s.where[i - 1]), 'each line once, in order');
    const at = await page.evaluate(() => {
        const l = document.getElementById('search-results-list'), b = l.getBoundingClientRect();
        const row = [...l.querySelectorAll('.search-item[data-i]')].find(x => x.getBoundingClientRect().top > b.top + 60);
        const hit = row.querySelectorAll('strong')[1].getBoundingClientRect();
        return { x: hit.left + 5, y: hit.top + 6, first: +row.dataset.i, where: row.querySelector('.search-line').textContent };
    });
    await page.mouse.click(at.x, at.y); await wait(300);
    t = await list();
    ok(t.litWhere === at.where && t.index === at.first, 'a click goes to that line', [t.index, at, t.litWhere]);
    ok(t.painted === 'harbour', 'and lights the match in the text', t.painted);

    // A search of a very long book: "the" from the middle of it froze the page for good (0.33.7).
    const long = Array.from({ length: 40000 }, (_, i) => 'Line ' + i + ': the cat and the dog by the door.').join('\n\n');
    const cost = await page.evaluate(m => {
        exitSearchMode(); loadMarkdownContent(m); goToModelBlock(40000);
        const t = performance.now(); searchFromHere('the'); findStep(1);
        return { ms: Math.round(performance.now() - t), matches: findState.matches.length, index: findState.index, rows: document.querySelectorAll('.search-item').length };
    }, long);
    ok(cost.matches === 120000 && cost.index > 50000 && cost.ms < 3000 && cost.rows < 400, 'a search with 120,000 matches answers, from the middle', cost);
    info(JSON.stringify(cost));

    console.log('\n=== what a row says ===');
    const cases = [
        ['## What *this* replaces', 'replaces', 'What this replaces'],
        ['- [ ] buy `oat` milk', 'milk', 'buy oat milk'],
        ['> a quoted seagull', 'seagull', 'a quoted seagull'],
        ['| Where | What |\n| --- | --- |\n| **The gutter** | a hollow ribbon |', 'ribbon', 'The gutter · a hollow ribbon'],
        ['```js\nconst **kiwi** = "|";\n```', 'kiwi', 'const **kiwi** = "|";'],
        ['see [the page](https://example.org/zebra) here', 'zebra', 'see [the page](https://example.org/zebra) here'],
        ['a <b>tag</b> & walrus', 'walrus', 'a <b>tag</b> & walrus'],
        ['**bold** at the edge', '**bold', 'bold at the edge']
    ];
    for (const [md, q, want] of cases) {
        await open('First line.\n\n' + md + '\n\nLast line.', 1, 'scroll');
        await type(q);
        await page.waitForFunction(() => document.querySelector('.search-item'), { timeout: 3000 });
        s = await list();
        ok(s.text[0] === want && s.rows === 1, JSON.stringify(md.split('\n').pop()) + ' says ' + JSON.stringify(want), s.text);
    }
    await open('word '.repeat(4000) + 'pelican ' + 'word '.repeat(4000), 1, 'scroll');
    await type('pelican');
    s = await list();
    ok(/pelican/.test(s.text[0]) && s.text[0].length < 260 && s.text[0].startsWith('\u2026'), 'a line of 40,000 characters shows the part with the match', s.text[0].length);

    console.log('\n=== Source ===');
    await open('# The Kestrel, a heading\n\nA kestrel in **words**', 1, 'scroll');
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await type('kestrel');
    await page.keyboard.press('Enter'); await wait(300);
    const src = await page.evaluate(() => {
        const cur = document.querySelector('#source-cm .tz-src-hit.cur > .tzmd-h'), other = document.querySelector('#source-cm .tz-src-hit:not(.cur)');
        const css = getComputedStyle(cur), bg = v => { const d = document.createElement('i'); d.style.color = v; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
        return { fill: css.backgroundColor === bg('var(--accent)'), ink: css.color === bg('var(--accent-tx, #18181B)'), other: getComputedStyle(other).backgroundColor !== css.backgroundColor,
            text: document.querySelectorAll('.search-text')[1].textContent };
    });
    ok(src.fill && src.ink && src.other, 'the current match in a heading is solid, as tall as its letters', src);
    ok(src.text === 'A kestrel in **words**', 'and rows say what the Source says', src.text);

    console.log('\n=== the options ===');
    await open('The other one, then the end.', 1, 'scroll');
    await type('the');
    const count = () => page.evaluate(() => document.getElementById('sidebarSearchCount').textContent.split('/')[1]);
    ok(await count() === '4', 'four of "the"', await count());
    ok(await page.$eval('#sidebarWholeWord', b => b.textContent.trim()) === 'Whole word' && await page.$eval('#sidebarMatchCase', b => b.textContent.trim()) === 'Match case', 'the options are in words');
    await page.click('#sidebarWholeWord');
    ok(await count() === '2', 'two are words of their own', await count());
    await page.click('#sidebarMatchCase');
    ok(await count() === '1', 'one is in small letters', await count());
    await page.click('#sidebarWholeWord'); await page.click('#sidebarMatchCase');

    // The list and the text light the same match, whatever was still on its way when it changed.
    const same = () => page.evaluate(() => {
        const r = [...CSS.highlights.get('typozen-find-current')][0], el = r.startContainer.parentElement.closest('.block');
        return [modelBlockStartLine(DocumentModel.modelIndexOfEl(el)), +document.querySelector('.search-item.active .search-line').textContent];
    });
    await open(big.slice(0, 60).join('\n\n'), 1, 'scroll');
    await type('harbour');
    await page.keyboard.press('Enter');
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowDown');
    await page.click('#sidebarWholeWord');
    await wait(500);
    let two = await same();
    ok(two[0] === two[1], 'an option changed straight after a jump: one current match', two);
    await type('row');
    two = await same();
    ok(two[0] === two[1] && two[0] > 1, 'a new search starts from where the reader is, in both', two);
    await page.click('#sidebarWholeWord');
    await type('zzz');
    ok(await page.$eval('#search-results-list', l => l.textContent.trim()) === 'No matches', 'and none says so');
    await page.click('#sidebarSearchClearBtn');
    ok(await page.$eval('#search-results-list', l => l.textContent.trim()) === '', 'an empty box says nothing');
    ok(errors.length === 0, 'no script errors', errors.slice(0, 3));
} finally {
    await browser.close();
}
console.log(failed ? '\nSEARCH RESULTS FAILED (' + failed + ')' : '\nSEARCH RESULTS PASSED');
process.exit(failed ? 1 : 0);
