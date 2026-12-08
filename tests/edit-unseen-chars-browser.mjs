/**
 * Typing in a line keeps the parts of it Preview draws differently (2026-12-08). Found by putting a
 * real user's own notes (646 files outside the development folder) through the round trip:
 *   - No-break spaces (text pasted from Word or a web page: "Mr. Smith", ".  Then"). Preview
 *     rebuilds them as spaces, and typing BETWEEN two of them saved the whole line that way.
 *   - A run of asterisks or underscores ("' *****" as a comment rule, "Signature: ______"). It drew
 *     as empty bold and italic -- one asterisk on screen for seventeen -- and End + typing saved two
 *     more asterisks than the line had, with the letter in the wrong place.
 * Real clicks and keys, in the middle of a large document: two pages, 2-Col scroll, 1-column.
 *
 *   node tests/edit-unseen-chars-browser.mjs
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
const NB = ' ';
const NBSP_LINE = 'T023 Mr.' + NB + 'Smith Wmeets Dr.' + NB + 'Jones at noon.' + NB + ' Then left.';
const STAR_LINE = "T021 rule ' *****************";
const LINE_LINE = 'T022 Signature: ____________';
const PIECE = ['', NBSP_LINE, '', STAR_LINE, '', LINE_LINE, ''];
const DOC = LARGE.slice(0, MID).concat(PIECE, LARGE.slice(MID)).join('\n');

let passed = 0, failed = 0;
const ok = (c, m) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const deadline = setTimeout(() => { console.error('DEADLINE'); process.exit(3); }, 90000);
const browser = await puppeteer.launch({ headless: 'new' });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 860 });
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
    const CASES = [
        // [name, word to click, keys after the click, the line, what it must become]
        ['typing between two no-break spaces keeps both', 'Wmeets', [], NBSP_LINE, NBSP_LINE.replace('Wmeets', 'XWmeets')],
        ['End + typing on a line of asterisks', 'T021', ['End'], STAR_LINE, STAR_LINE + 'X'],
        ['End + typing on a line of underscores', 'T022', ['End'], LINE_LINE, LINE_LINE + 'X']
    ];
    for (const [layout, cols, scroll] of [['two pages', 2, 'pagination'], ['2-Col scroll', 2, 'scroll'], ['1-column', 1, 'scroll']]) {
        await page.evaluate((c, s, d) => {
            handleCommand('view_set:mode:preview'); handleCommand('view_set:columns:' + c); handleCommand('view_set:scroll:' + s);
            loadMarkdownContent(d);
        }, cols, scroll, DOC);
        await sleep(400);
        const premise = await page.evaluate(() => ({ mounted: document.querySelectorAll('#editor .block').length, blocks: DocumentModel.blocks.length }));
        ok(premise.mounted < premise.blocks, layout + ': the document is long enough that Preview holds only part of it (' + premise.mounted + ' of ' + premise.blocks + ')');
        await page.evaluate(() => goToModelBlock(DocumentModel.blocks.findIndex(b => b.raw.indexOf('T023') >= 0)));
        await sleep(500);
        const shown = await page.evaluate(() => {
            const b = DocumentModel.blocks.findIndex(x => x.raw.indexOf('T021') >= 0);
            const el = document.querySelector('#editor .block[data-model-index="' + b + '"]');
            return el ? el.innerText : null;
        });
        ok(shown && shown.indexOf('*****************') >= 0, layout + ': the seventeen asterisks are on screen (' + JSON.stringify(shown) + ')');
        for (const [name, word, keys, line, want] of CASES) {
            const label = layout + ', ' + name;
            await page.evaluate((d) => loadMarkdownContent(d), DOC);
            await sleep(300);
            await page.evaluate(() => goToModelBlock(DocumentModel.blocks.findIndex(b => b.raw.indexOf('T023') >= 0)));
            await sleep(500);
            const at = await pt(word);
            if (!at) { ok(false, label + ' (premise: "' + word + '" on screen)'); continue; }
            const before = await lines();
            await page.mouse.click(at.x, at.y);
            await sleep(60);
            for (const k of keys) await kb.press(k);
            await kb.type('X');
            await sleep(300);
            const after = await lines();
            const exp = before.map(l => l === line ? want : l);
            const diff = [];
            for (let i = 0; i < Math.max(exp.length, after.length); i++) if (exp[i] !== after[i]) diff.push(JSON.stringify(after[i]) + ' want ' + JSON.stringify(exp[i]));
            ok(diff.length === 0, label + ': only the letter typed changes the file' + (diff.length ? ' -- ' + diff.slice(0, 2).join('; ') : ''));
        }
    }
    ok(errs.length === 0, 'no page errors ' + JSON.stringify(errs.slice(0, 2)));
} catch (e) {
    failed++; console.error('stopped: ' + (e && e.stack || e));
} finally { await browser.close(); clearTimeout(deadline); }
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'EDIT UNSEEN CHARS FAILED' : 'EDIT UNSEEN CHARS PASSED');
process.exit(failed ? 1 : 0);
