/**
 * The line number in the status bar, in every Preview layout of a long document: the shaded
 * line while it is on screen, with or without the keyboard in the page; the line at the top of
 * the view once it is not (Ed, 2026-12-26: "Ln 6" on page 8, "Ln 1" with line 8 shaded).
 * And a page's room: a margin above the text, the page number clear of the fullest page.
 *   node tests/status-line-browser.mjs
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pptr = createRequire(import.meta.url)('puppeteer');
const doc = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m, extra) => { c ? pass++ : fail++; console.log((c ? '  OK   ' : '  FAIL ') + m + (c || extra === undefined ? '' : ' | ' + JSON.stringify(extra))); };

const browser = await (pptr.default || pptr).launch({ headless: 'new', args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
async function layout(columns, scroll) {
    const name = columns + ' column' + (columns > 1 ? 's' : '') + ', ' + scroll + ': ';
    const page = await (await browser.createBrowserContext()).newPage();
    await page.setViewport({ width: 1200, height: 760 });
    await page.evaluateOnNewDocument(() => {
        window.__sent = [];
        window.chrome = window.chrome || {};
        window.chrome.webview = { postMessage: (m) => window.__sent.push(String(m)), addEventListener() {} };
    });
    await page.goto(pathToFileURL(path.join(here, '..', 'TypoZen_Template.html')).href);
    await page.waitForFunction(() => typeof handleCommand === 'function');
    await page.evaluate((md, c, s) => {
        handleCommand('view_set:mode:preview');
        loadMarkdownContent(md);
        handleCommand('view_set:columns:' + c);
        handleCommand('view_set:scroll:' + s);
    }, doc, columns, scroll);
    await wait(1500);
    const now = async () => {
        await wait(900);
        return page.evaluate(() => ({
            says: +([...window.__sent].reverse().find((m) => m.startsWith('stats:')) || '').split(',')[5],
            cursor: currentActiveBlock ? modelBlockStartLine(DocumentModel.modelIndexOfEl(currentActiveBlock)) : 0,
            top: hardLineFromPreviewViewport(),
        }));
    };
    const at = await page.evaluate(() => {
        const box = mainContainer.getBoundingClientRect();
        const b = [...document.querySelectorAll('#editor .block')].filter((e) => {
            const r = e.getBoundingClientRect();
            return e.innerText.trim().length > 8 && r.top > box.top + 120 && r.bottom < box.bottom - 60 && r.left < box.right;
        })[0].getBoundingClientRect();
        return [b.left + 30, b.top + 12];
    });
    await page.mouse.click(...at);
    const clicked = await now();
    ok(clicked.says === clicked.cursor && clicked.cursor > clicked.top, name + 'the line clicked', clicked);
    await page.evaluate(() => { getSelection().removeAllRanges(); document.activeElement.blur(); updateStatsNow(); });
    const blurred = await now();
    ok(blurred.says === clicked.cursor, name + 'the same line with the keyboard elsewhere', blurred);
    await page.mouse.click(...at);
    await page.mouse.move(600, 400);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel({ deltaY: 400 }); await wait(160); }
    const away = await now();
    ok(away.top > clicked.cursor && away.says === away.top, name + 'moved away: the line at the top', away);
    for (let i = 0; i < 12; i++) { await page.mouse.wheel({ deltaY: -400 }); await wait(120); }
    const back = await now();
    ok(back.says === clicked.cursor, name + 'and back: the cursor\'s line again', back);

    if (scroll === 'pagination') {
        const room = await page.evaluate(() => {
            const box = mainContainer.getBoundingClientRect(), r = document.createRange();
            const number = document.querySelector('#page-indicator .page-num');
            r.selectNodeContents(number);
            const digits = r.getBoundingClientRect();
            let low = 0, high = 1e9;
            const walk = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
            while (walk.nextNode()) {
                r.selectNodeContents(walk.currentNode);
                for (const q of r.getClientRects()) if (q.width > 1) { low = Math.max(low, q.bottom); high = Math.min(high, q.top); }
            }
            return { above: Math.round(high - box.top), clear: Math.round(digits.bottom - low), below: Math.round(box.bottom - digits.bottom) };
        });
        ok(room.above >= 11 && room.above <= 16, name + 'a margin above the text', room);
        // The fullest page's last line box may reach the number's; its letters end 4 px higher.
        ok(room.clear >= 10 && room.below >= 11, name + 'the page number is clear of the text and the slider', room);
        const head = () => page.evaluate(() => editor.getBoundingClientRect().top - mainContainer.getBoundingClientRect().top);
        const preview = await head();
        await page.evaluate(() => handleCommand('view_set:mode:reader')); await wait(700);
        const reader = await head();
        await page.evaluate(() => handleCommand('view_set:mode:preview')); await wait(700);
        ok(preview === 11 && reader === 11 && await head() === 11, name + 'the same margin in Reader', [preview, reader]);
    }
    await page.close();
}
await Promise.all([[2, 'pagination'], [2, 'scroll'], [1, 'pagination'], [1, 'scroll']].map((l) => layout(...l)));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
