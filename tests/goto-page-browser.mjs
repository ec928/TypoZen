/**
 * Go to page is the app's own panel (2026-12-06): Ctrl+G or a click on the page number at
 * the foot opens it with the page in view filled in; typing a number and Enter goes there;
 * Esc goes nowhere; keys typed into it do not turn pages behind it; and no browser dialog
 * ever opens (it was window.prompt, which also hung any headless test that touched it).
 *
 * Large document first, two pages first; then Pages; Scroll has no pages and Ctrl+G does
 * nothing there.
 *
 *   node tests/goto-page-browser.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(__dirname, '..');
const LARGE = fs.readFileSync(path.join(__dirname, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}

const deadline = setTimeout(() => { console.error('DEADLINE'); process.exit(3); }, 60000);
const browser = await puppeteer.launch({ headless: 'new' });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    // The app's side of the page: its messages arrive through __host.
    await page.evaluateOnNewDocument(() => { window.chrome = { webview: { postMessage() { }, addEventListener: (t, f) => { window.__host = (m) => f({ data: m }); } } }; });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').split(path.sep).join('/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof finishLoadContent === 'function', { timeout: 15000 });
    const dialogs = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => { }); });
    const errs = [];
    page.on('pageerror', (er) => errs.push(String(er)));
    const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 40))));
    const settle = async () => { for (let i = 0; i < 4; i++) await frame(); };
    const panel = () => page.evaluate(() => {
        const m = document.getElementById('gotoModal');
        const i = document.getElementById('gotoModalPage');
        return { open: !!(m && !m.hidden && m.classList.contains('open') && m.getBoundingClientRect().width > 0),
                 value: i && i.value, focused: document.activeElement === i,
                 label: (document.getElementById('gotoModalRange') || {}).textContent };
    });
    const where = () => page.evaluate(() => {
        const twoCol = editor.classList.contains('two-col-layout');
        PageMap.ensure();
        const d = pageDisplayFromSpread(PageMap.current(), PageMap.count(), twoCol);
        return { left: d.left, total: d.totalLeaves, spread: PageMap.current() };
    });

    for (const [name, cols] of [['two pages', 2], ['pages', 1]]) {
        console.log('\n##### ' + name + ', large document #####');
        await page.evaluate((c) => { handleCommand('view_set:columns:' + c); handleCommand('view_set:scroll:pagination'); handleCommand('view_set:mode:preview'); }, cols);
        await page.evaluate((m) => finishLoadContent(m, false, false), LARGE);
        await settle();
        await page.evaluate(() => goToModelBlock(Math.floor(DocumentModel.blocks.length * 0.3)));
        await settle();
        // The caret in the text, as a writer's would be.
        await page.evaluate(() => { const b = [...document.querySelectorAll('#editor .block')].find(x => x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().left >= 0 && (x.textContent || '').length > 5); focusBlock(b); });
        const at = await where();

        await page.keyboard.down('Control'); await page.keyboard.press('g'); await page.keyboard.up('Control');
        await frame();
        let p = await panel();
        assert(p.open && p.focused && Number(p.value) === at.left,
            name + ': Ctrl+G opens the panel on the page in view (' + JSON.stringify(p) + ', at ' + at.left + ')');
        assert(/1–~?\d+/.test(p.label || ''), name + ': it says the range (' + p.label + ')');

        // Arrow keys belong to the number field, not the page behind it.
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('PageDown');
        await frame();
        assert((await where()).spread === at.spread, name + ': keys typed in the panel do not turn the page');

        await page.keyboard.press('Escape');
        await frame();
        p = await panel();
        assert(!p.open && (await where()).spread === at.spread, name + ': Esc closes it and goes nowhere');
        assert(await page.evaluate(() => editor.contains(document.activeElement) || document.activeElement === editor),
            name + ': and the keyboard is back in the text');

        const target = cols === 2 ? 41 : 20;
        await page.keyboard.down('Control'); await page.keyboard.press('g'); await page.keyboard.up('Control');
        await frame();
        await page.keyboard.type(String(target));   // the current page is selected, so this replaces it
        await page.keyboard.press('Enter');
        await settle();
        let w = await where();
        const want = cols === 2 ? target - ((target - 1) % 2) : target;
        assert(!(await panel()).open && w.left === want, name + ': typing ' + target + ' and Enter goes there (left page ' + w.left + ', want ' + want + ')');
        const ind = await page.evaluate(() => (document.getElementById('page-indicator') || {}).textContent || '');
        // One number, the right-hand page's in 2-Col: the left page's is always one less.
        assert(ind.trim().startsWith((cols === 2 ? want + 1 : want) + ' / '), name + ': the page number at the foot says so, once (' + ind + ')');
        // Typing straight away types on that page. The caret stayed pages back, and the first
        // letter turned the view back there and landed there (2026-12-06).
        const textBefore = await page.evaluate(() => getMarkdownContent(false));
        await page.keyboard.type('Z');
        await settle();
        const textAfter = await page.evaluate(() => getMarkdownContent(false));
        assert((await where()).left === want && textAfter.length === textBefore.length + 1,
            name + ': a letter typed next stays on page ' + want + ' (now ' + (await where()).left + ')');
        await page.keyboard.press('Backspace');
        await settle();
        assert((await page.evaluate(() => getMarkdownContent(false))) === textBefore, name + ': and Backspace gives the file back');
        // The same where a page begins partway through a paragraph: the browser scrolled back to the page before (2026-12-26).
        const home = (await where()).spread;
        const split = await page.evaluate(async () => {
            for (let i = PageMap.current() + 1; i < PageMap.current() + 60 && i < PageMap.count(); i++) {
                PageMap.goto(i);
                await new Promise(r => requestAnimationFrame(r));
                const at = startOfTextInView();
                if (!at || at.startContainer.nodeType !== 3 || !at.startOffset || !(at.startContainer.nodeValue[at.startOffset] || '').trim()) continue;
                caretToTopOfPageInView();
                return PageMap.current();
            }
            return -1;
        });
        await page.keyboard.type('Z');
        await settle();
        assert(split >= 0 && (await where()).spread === split, name + ': and at the top of a page that begins partway through a paragraph (' + split + ', now ' + (await where()).spread + ')');
        await page.keyboard.press('Backspace');
        await page.evaluate((i) => { PageMap.goto(i); caretToTopOfPageInView(); }, home);
        await settle();

        // A number past the end goes to the last page.
        await page.click('#page-indicator');
        await frame();
        p = await panel();
        assert(p.open && Number(p.value) === want, name + ': a click on the page number opens it too (' + JSON.stringify(p) + ')');
        await page.keyboard.type('999999');
        await page.click('#gotoModalOk');
        await settle();
        w = await where();
        assert(w.spread === (await page.evaluate(() => PageMap.count())) - 1, name + ': past the end goes to the last page (spread ' + w.spread + ')');

        // Return from Jump: back to where the jump left from, and never into another document.
        const back = async () => { await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('J'); await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await settle(); return where(); };
        w = await back();
        assert(w.left === want, name + ': Ctrl+Shift+J goes back to where the jump left from (' + w.left + ', want ' + want + ')');
        await page.click('#page-indicator'); await frame();
        await page.keyboard.type('5'); await page.click('#gotoModalOk'); await settle();
        await page.evaluate((m) => window.__host('load_content:' + m), 'Another document.\n\n' + LARGE);
        await settle();
        const fresh = await where();
        w = await back();
        assert(w.spread === fresh.spread, name + ': in a document opened since, it stays put (' + w.left + ', was ' + fresh.left + ')');
    }

    console.log('\n##### scroll: no pages #####');
    await page.evaluate(() => { handleCommand('view_set:columns:1'); handleCommand('view_set:scroll:scroll'); });
    await settle();
    await page.evaluate(() => focusBlock(document.querySelector('#editor .block')));
    await page.keyboard.down('Control'); await page.keyboard.press('g'); await page.keyboard.up('Control');
    await frame();
    assert(!(await panel()).open, 'scroll: Ctrl+G opens nothing');
    // Far down a long file and into Reader, which has pages: the same place, not hundreds of lines back.
    await page.evaluate(() => goToModelBlock(Math.floor(DocumentModel.blocks.length * 0.4))); await settle();
    const wasAt = await page.evaluate(() => currentReadingBlock());
    await page.evaluate(() => handleCommand('view_set:mode:reader')); await settle();
    const nowAt = await page.evaluate(() => currentReadingBlock());
    assert(wasAt > 500 && nowAt <= wasAt && nowAt > wasAt - 40, 'scroll: Reader opens on the page of the line on screen (' + wasAt + ' -> ' + nowAt + ')');

    assert(dialogs.length === 0, 'no browser dialog ever opened (' + JSON.stringify(dialogs) + ')');
    assert(errs.length === 0, 'no page errors (' + JSON.stringify(errs.slice(0, 3)) + ')');
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    await browser.close();
    clearTimeout(deadline);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'GOTO PAGE FAILED' : 'GOTO PAGE PASSED');
process.exit(failed ? 1 : 0);
