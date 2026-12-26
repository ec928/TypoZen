/**
 * "Mark this paragraph" marks the paragraph the cursor is in, pressed for real, in a long file
 * and every layout (Ed, 2026-12-26: it marked the first line on screen, wherever the cursor was).
 * With the cursor scrolled away, the first line on screen. And the ribbon is beside the words.
 * A mark is named by its words, without the Markdown round them.
 *
 *   node tests/mark-cursor-browser.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import puppeteer from 'puppeteer';
import { settled } from './settle.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = process.env.TZ_APP_DIR || path.join(here, '..');
const LAYOUTS = {
    'two pages': ['mode:preview', 'columns:2', 'scroll:pagination'],
    '2-Col scroll': ['mode:preview', 'columns:2', 'scroll:scroll'],
    '1 column': ['mode:preview', 'columns:1', 'scroll:scroll'],
    'Reader': ['mode:reader', 'columns:1', 'scroll:scroll'],
    'Source': ['mode:source', 'columns:1', 'scroll:scroll']
};
let passed = 0, failed = 0;
const ok = (c, m, d) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m + '  ' + JSON.stringify(d)); } };

// A long file of numbered paragraphs, a heading every tenth.
const md = Array.from({ length: 1500 }, (_, i) => (i % 10 ? 'Paragraph ' + i + ' has a few words of its own.' : '## Heading ' + i)).join('\n\n');
const browser = await puppeteer.launch({ headless: 'new' });
try {
    for (const [name, cmds] of Object.entries(LAYOUTS)) {
        console.log('=== ' + name + ' ===');
        const page = await browser.newPage();
        page.on('pageerror', e => ok(false, 'the page threw', e.message));
        await page.setViewport({ width: 1400, height: 900 });
        await page.goto(pathToFileURL(path.join(app, 'TypoZen_Template.html')).href, { waitUntil: 'load' });
        await page.waitForFunction(() => typeof handleCommand === 'function');
        await page.evaluate(t => loadMarkdownContent(t), md);
        for (const c of cmds) await page.evaluate(c => handleCommand('view_set:' + c), c);
        await settled(page);
        await page.evaluate(() => { switchTab('marks'); goToModelBlock(1200); });
        await settled(page);
        const source = name === 'Source';
        if (source) await page.evaluate(() => sourceEditor.scrollToOffset(sourceEditor.value.indexOf('Paragraph 601 '), 40, 'start'));
        await settled(page);

        // Lines on screen, by their text; one well below the top.
        const lines = () => page.evaluate((source) => [...document.querySelectorAll(source ? '#source-cm .cm-line' : '#editor .block')].map(e => {
            const t = document.createRange(); t.selectNodeContents(e);
            const r = t.getClientRects()[0];
            return r && { t: e.textContent.trim(), x: r.left, y: r.top + r.height / 2 };
        }).filter(l => l && /^(Paragraph|(## )?Heading) \d+/.test(l.t) && l.x > 280 && l.x < 1390 && l.y > 4 && l.y < 860), source);
        const say = () => page.$eval('#markAddBtn', b => b.lastElementChild.textContent);
        const marks = () => page.evaluate(() => _marks.map(m => m.name));
        const press = async () => { await page.click('#markAddBtn'); await settled(page); };
        const num = (s) => +(String(s).match(/\d+/) || [])[0];

        const on = await lines(), want = on.filter(l => /^Para/.test(l.t))[Math.floor(on.length / 2)];
        await page.mouse.click(want.x + 60, want.y);
        await settled(page);
        ok(await say() === 'Mark this paragraph', 'with the cursor in "' + want.t.slice(0, 13) + '" the button offers to mark it', await say());
        await press();
        let m = await marks();
        ok(m.length === 1 && num(m[0]) === num(want.t), 'and it is that one that is marked', [want.t, m, on[0].t]);
        ok(await say() === 'Remove this mark', 'the button then offers to remove it', await say());
        ok(await page.$eval('#marks-list .mark-item.active', r => r.textContent).then(t => num(t) === num(want.t), () => false), 'and its row is the one lit');
        if (name !== 'Reader') {
            await page.keyboard.type('Zq');
            await settled(page);
            const text = await page.evaluate(() => getMarkdownContent());
            const line = text.split('\n').find(l => l.includes('Zq')) || '';
            ok(num(line.replace('Zq', '')) === num(want.t), 'typing goes on in that paragraph', line);
        }

        // The cursor left behind: the first line on screen.
        await page.mouse.move(900, 500);
        await page.evaluate((source) => source ? sourceEditor.scrollToOffset(sourceEditor.value.indexOf('Paragraph 1201 '), 40, 'start') : goToModelBlock(2402), source);
        await settled(page);
        await page.evaluate(() => refreshMarkState());
        await new Promise(r => setTimeout(r, 300));
        const now = await lines();
        await press();
        m = await marks();
        const second = m.map(num).find(n => n !== num(want.t));
        ok(m.length === 2 && Math.abs(second - num(now[0].t)) <= 1, 'scrolled away from the cursor, the first line on screen is marked', [now[0].t, m]);

        if (!source) {
            // A press on a row goes there, and the button is then about that mark.
            await page.click('#marks-list .mark-item[data-mark="0"] .mark-name');
            await settled(page);
            await new Promise(r => setTimeout(r, 500));
            ok(await say() === 'Remove this mark', 'pressing a mark in the list, the button is about that mark', await say());
            // The ribbon, on a paragraph and on a heading.
            await page.evaluate(() => { _marks = []; const b = DocumentModel.blocks; const i = b.findIndex(x => x.raw === '## Heading 610'); goToModelBlock(i); toggleMarkAtBlock(i); toggleMarkAtBlock(i + 2); });
            await settled(page);
            const off = await page.evaluate(() => { paintMarkRibbons(); return [...document.querySelectorAll('#editor .block.tz-marked')].map(e => {
                const t = document.createRange(); t.selectNodeContents(e);
                const w = t.getClientRects()[0], box = e.getClientRects()[0], s = getComputedStyle(e, '::before');
                return Math.round(box.top + parseFloat(s.top) + parseFloat(s.height) / 2 - (w.top + w.height / 2));
            }); });
            ok(off.length === 2 && off.every(o => Math.abs(o) <= 2), 'the ribbon is beside the words, of a heading too', off);
        }
        await page.close();
    }

    console.log('=== names ===');
    const page = await browser.newPage();
    page.on('pageerror', e => ok(false, 'the page threw', e.message));
    await page.goto(pathToFileURL(path.join(app, 'TypoZen_Template.html')).href, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function');
    const lines = ['- **Read aloud anywhere:** select a [word](https://example.com)', '## The `end` #', '| One | **Two** |', '|---|---|', '', 'Plain, 2 * 3 * 4', '', '```', 'a **b** c', '```'];
    const want = { '- **Read': 'Read aloud anywhere: select a word', '## The': 'The end', '| One': 'One · Two', 'Plain': 'Plain, 2 * 3 * 4' };
    await page.evaluate(t => loadMarkdownContent(t), lines.join('\n'));
    await settled(page);
    const got = await page.evaluate((starts) => starts.map(s => {
        const i = DocumentModel.blocks.findIndex(b => b.raw.startsWith(s));
        toggleMarkAtBlock(i);
        return _marks.find(m => m.block === i).name;
    }), Object.keys(want));
    ok(JSON.stringify(got) === JSON.stringify(Object.values(want)), 'a mark says what the page shows', got);
    // One stored before with its stars in, and one with a name of the reader's own.
    const back = await page.evaluate(async () => {
        const old = serializeMarks(_marks.slice(0, 2).map((m, i) => Object.assign({}, m, i ? { name: 'My **own**', named: true } : { name: 'Read aloud anywhere:** select a' })));
        loadMarksPayload(old);
        await new Promise(r => setTimeout(r, 900));
        return [...document.querySelectorAll('#marks-list .mark-name')].map(n => n.textContent);
    });
    ok(back[0] === 'Read aloud anywhere: select a word' && back[1] === 'My **own**', 'an older one is put right when it is opened, a name of your own is kept', back);
    await page.close();
} catch (e) { failed++; console.error('  FAIL stopped: ' + e.stack); }
finally { await browser.close(); }
console.log('passed=' + passed + ' failed=' + failed);
process.exit(failed ? 1 : 0);
