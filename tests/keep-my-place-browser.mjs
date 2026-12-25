/**
 * Panels, jumps, task boxes, links and window sizes give the writer back their place, in the
 * large document (2026-12-25).
 *
 * After F1, Ctrl+F or Ctrl+G and Esc, the next letter went hundreds of lines away (Pages) or
 * nowhere (scroll). After an outline click in Pages it went nowhere. A task ticked in Pages was
 * lost when its page was left. Changing a link's address dropped its title. An address or a file
 * name with brackets stopped at the first one. Resizing the window lost the reading place.
 *
 *   node tests/keep-my-place-browser.mjs              TZ_ROOT=path: another build, as a control
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { settled, sleep } from './settle.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.env.TZ_ROOT || path.join(here, '..');
const FIX = ['Alpha task intro line', '', '- [ ] first task', '- [ ] second task', '',
    'Links: [the **site**](https://a.com/x) and [titled](https://x.org/p "My title") and [paren](https://en.wikipedia.org/wiki/A_(b)) end.', '',
    'Pic ![shot](photo (1).png) and `[no](x)` then [real](http://r.com) end.', '',
    '| Name | Code | Last |', '| --- | --- | --- |', '| short |', ''];
const lines = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
let at = 2300;
while (lines[at] !== '' || /^[|>`\-]/.test(lines[at + 1] || '')) at++;
const MD = [...lines.slice(0, at), '', ...FIX, ...lines.slice(at + 1)].join('\n');
const LAYOUTS = {
    pages: ['view_set:columns:2', 'view_set:scroll:pagination'],
    scroll1: ['view_set:columns:1', 'view_set:scroll:scroll']
};
let passed = 0, failed = 0;
const hardStop = setTimeout(() => { console.error('  FAIL over the 100 s budget'); process.exit(1); }, 100000);

const browser = await puppeteer.launch({ headless: 'new' });
async function run(lay, part) {
    const ok = (c, m) => { if (c) { passed++; console.log('  OK   ' + lay + ': ' + m); } else { failed++; console.error('  FAIL ' + lay + ': ' + m); } };
    const page = await (await browser.createBrowserContext()).newPage();
    await page.setViewport({ width: 1280, height: 900 });
    page.on('pageerror', e => ok(false, 'page threw ' + e.message));
    await page.goto('file:///' + path.join(root, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function', { timeout: 15000 });
    await page.evaluate(() => handleCommand('view_set:mode:preview'));
    await page.evaluate(m => loadMarkdownContent(m), MD); await settled(page);
    for (const c of LAYOUTS[lay]) { await page.evaluate(x => handleCommand(x), c); await settled(page); }
    const kb = page.keyboard, chord = async (m, k) => { await kb.down(m); await kb.press(k); await kb.up(m); };
    const text = () => page.evaluate(() => getMarkdownContent(false));
    const cmd = c => page.evaluate(x => handleCommand(x), c);
    const orig = await text();
    const go = async s => {
        await page.evaluate(x => goToModelBlock(DocumentModel.blocks.findIndex(b => b.raw.includes(x))), s);
        await settled(page); await sleep(250);
    };
    /** Middle of the nth sel in the line holding s. */
    const point = (s, sel, n = 0) => page.evaluate((s, sel, n) => {
        const i = DocumentModel.blocks.findIndex(b => b.raw.includes(s));
        const t = editor.querySelector('.block[data-model-index="' + i + '"]').querySelectorAll(sel)[n];
        const r = t.getClientRects()[0];
        return [r.left + r.width / 2, r.top + r.height / 2];
    }, s, sel, n);
    /** The lines that differ from the start, as they are now. */
    const changed = async () => { const a = orig.split('\n'), b = (await text()).split('\n'); return b.filter((l, i) => l !== a[i]).slice(0, 3).join(' / '); };
    const undo = async () => {
        for (let k = 0; k < 4 && await text() !== orig; k++) { await chord('Control', 'z'); await sleep(150); await settled(page); }
        if (await text() !== orig) ok(false, 'undo gives the document back (' + (await changed()).slice(0, 120) + ')');
    };
    const caretOnAlpha = async () => { await go('Alpha task'); await page.mouse.click(...await point('Alpha task', 'p')); await kb.press('End'); await sleep(100); };

    if (part === 'panels') {
        for (const [name, open] of [['F1', () => kb.press('F1')], ['Ctrl+F', () => chord('Control', 'f')], ['Ctrl+G', () => chord('Control', 'g')],
            ['Ctrl+K', () => chord('Control', 'k')], ['About', () => cmd('help_about')], ['Search in the sidebar', () => cmd('show_search')], ['Outline', () => cmd('show_outline')]]) {
            await caretOnAlpha();
            await open(); await sleep(250); await kb.press('Escape'); await sleep(200);
            await kb.type('Q'); await sleep(120);
            ok(await changed() === 'Alpha task intro lineQ', name + ' then Esc: the next letter goes where the caret was (' + (await changed()).slice(0, 80) + ')');
            await undo();
        }
        // Reading somewhere else meanwhile: closing the panel leaves the view there, and only the
        // letter goes back to the caret.
        const seen = () => page.evaluate(() => {
            const e = [...editor.querySelectorAll('.block')].find(b => { const r = b.getClientRects()[0]; return r && r.height && r.bottom > 60 && r.left >= 0 && r.left < innerWidth && b.textContent.trim(); });
            return e ? e.getAttribute('data-model-index') : null;
        });
        for (const [name, open] of [['F1', () => kb.press('F1')], ['Ctrl+F', () => chord('Control', 'f')]]) for (const turns of [3, 40]) {
            await caretOnAlpha(); await page.mouse.move(700, 400);
            for (let k = 0; k < turns; k++) { await page.mouse.wheel({ deltaY: 600 }); await sleep(lay === 'pages' ? 25 : 8); }
            await settled(page); await sleep(400);
            const was = await seen();
            await open(); await sleep(250); await kb.press('Escape'); await sleep(400);
            const now = await seen();
            await kb.type('Q'); await sleep(250);
            const c = await changed();
            ok(was != null && now === was && c === 'Alpha task intro lineQ', name + ' then Esc, scrolled ' + turns + ' away from the caret: the view stays (' + was + ' -> ' + now + '), the letter goes to the caret (' + c.slice(0, 60) + ')');
            await undo();
        }
        // The outline, to a heading in another part of the file and to one near by.
        for (const back of [300, 20]) {
            await caretOnAlpha(); await cmd('show_outline'); await sleep(300);
            const title = await page.evaluate(back => {
                const here = DocumentModel.blocks.findIndex(b => b.raw.startsWith('Alpha task'));
                const e = [...document.querySelectorAll('.outline-item[data-bi]')].filter(e => +e.dataset.bi < here - back).pop();
                e.scrollIntoView({ block: 'center' });
                const r = e.getBoundingClientRect(); window.__pt = [r.left + 40, r.top + r.height / 2];
                return e.textContent;
            }, back);
            await page.mouse.click(...await page.evaluate(() => window.__pt)); await settled(page); await sleep(250);
            await kb.type('Q'); await sleep(150);
            ok(await changed() === '## Q' + title, 'a letter after clicking "' + title + '" in the outline goes to that heading (' + (await changed()).slice(0, 80) + ')');
            await undo();
        }
    }
    if (part === 'edits') {
        await caretOnAlpha();
        await page.mouse.click(...await point('first task', '.task-checkbox')); await sleep(150);
        await kb.type('Q'); await sleep(100);
        ok(await changed() === 'Alpha task intro lineQ / - [x] first task', 'ticking a task leaves the caret where it was (' + (await changed()).slice(0, 80) + ')');
        await undo();
        await go('first task');
        await page.mouse.click(...await point('first task', '.task-checkbox'));
        await page.evaluate(() => goToModelBlock(50)); await settled(page); await sleep(200);
        ok(await changed() === '- [x] first task', 'the tick is kept after leaving its page');
        await undo();

        ok(await page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = parseInline('![shot](photo (1).png) x'); return d.querySelector('img').getAttribute('data-src') + d.textContent; }) === 'photo (1).png x', 'a picture named "photo (1).png" is the whole name');
        const edit = async (s, n, url) => {
            await go(s); await page.mouse.move(5, 5); await page.mouse.move(...await point(s, 'a', n));
            await page.waitForFunction(() => !document.getElementById('linkPop').hidden, { timeout: 3000 });
            const e = await page.evaluate(() => { const r = document.getElementById('linkPopEdit').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
            await page.mouse.move(e[0], e[1], { steps: 3 }); await page.mouse.click(e[0], e[1]); await sleep(120);
            if (url) { await chord('Control', 'a'); await kb.type(url); }
            await kb.press('Enter'); await sleep(200);
        };
        const L = FIX[5], P = FIX[7];
        for (const [s, n, was, now] of [['Links: [the', 0, '(https://a.com/x)', '(http://n.org)'], ['Links: [the', 1, '(https://x.org/p "My title")', '(http://n.org "My title")'],
            ['Links: [the', 2, '(https://en.wikipedia.org/wiki/A_(b))', '(http://n.org)'], ['Pic ![shot', 0, '(http://r.com)', '(http://n.org)']]) {
            const line = s[0] === 'L' ? L : P;
            await edit(s, n, '');
            ok(await text() === orig, 'OK in Edit Link with nothing changed changes nothing: ' + was + ' ' + await changed());
            await edit(s, n, 'http://n.org'); await kb.type('Q'); await sleep(120);
            ok(await changed() === line.replace(was, now + 'Q'), 'a new address for ' + was + ' changes only that, and the caret is after the link (' + (await changed()).slice(0, 160) + ')');
            await undo();
        }
        await go('| short |');
        await page.mouse.click(...await point('| short |', 'td', 1)); await kb.type('Q'); await sleep(120);
        ok(await changed() === '| short | Q |  |', 'typing in a short table row keeps it closed (' + await changed() + ')');
        await undo();
    }
    if (part === 'resize') {
        const top = () => page.evaluate(() => { const v = scrollingBlockAtTop(); return [v.el.getAttribute('data-model-index'), Math.round(v.top)]; });
        await cmd('wide'); await settled(page); await go('Alpha task'); await sleep(900);
        await page.mouse.move(600, 400); await page.mouse.wheel({ deltaY: 130 }); await sleep(400);
        const [i, y] = await top();
        for (const sizes of [[[900, 700]], [[1000, 800], [1150, 850], [1280, 900]]]) {
            for (const [width, height] of sizes) { await page.setViewport({ width, height }); await sleep(30); }
            await sleep(500);
            const now = await page.evaluate(i => { const e = elementForModelIndex(+i); return e ? Math.round(e.getBoundingClientRect().top) : null; }, i);
            ok(now != null && Math.abs(now - y) <= 8, 'the text being read stays put when the window becomes ' + sizes[sizes.length - 1].join(' x ') + ' (' + y + ' -> ' + now + ')');
        }
    }
    await page.close();
}
try { await Promise.all([run('pages', 'panels'), run('scroll1', 'panels'), run('pages', 'edits'), run('scroll1', 'edits'), run('scroll1', 'resize')]); }
catch (e) { failed++; console.error('  FAIL ' + (e.stack || e.message)); }
clearTimeout(hardStop);
await browser.close();
console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
