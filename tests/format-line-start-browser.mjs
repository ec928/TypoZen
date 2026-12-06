/**
 * Bold and italic mark what is selected, and nothing else (Ed, 2026-11-14) -- also when the
 * selection ends at the very start of a line. That line is in the selection's range but has
 * nothing of it selected, and in 0.27.1 both ways in marked the whole first line, words
 * before the selection too:
 *   - a drag from a word to the start of the next (nested) item: "- **T013 T014 bullet**"
 *   - Shift+click from mid-line to the start of a line two lines on: "  - **T015 T016 nested**"
 *
 * In the middle of a large document, two pages first, then 2-Col scroll, then 1-column.
 *
 *   node tests/format-line-start-browser.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import puppeteer from 'puppeteer';

const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LARGE = fs.readFileSync(path.join(appDir, 'tests', 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').split('\n');
// Halfway, at a blank line outside any code fence (halfway itself is inside one).
const MID = (() => {
    let fence = false;
    for (let i = 0; i < LARGE.length; i++) {
        if (/^\s*(```|~~~)/.test(LARGE[i])) fence = !fence;
        else if (!fence && i >= LARGE.length / 2 && !LARGE[i].trim() && !(LARGE[i - 1] || '').trim().startsWith('|')) return i;
    }
    throw new Error('no blank line outside a fence');
})();
const PIECE = ['', '- T013 T014 bullet', '  - T015 T016 nested', '- [ ] T017 T018 task', '- [x] T019 T020 done', ''];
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
    console.log('alive');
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
        ['drag from T014 to the start of the nested item', 'T014', 'T015', 'drag',
            { '- T013 T014 bullet': '- T013 {T014 bullet}' }],
        ['Shift+click from T016 to the start of the T019 line', 'T016', 'T019', 'shift',
            { '  - T015 T016 nested': '  - T015 {T016 nested}', '- [ ] T017 T018 task': '- [ ] {T017 T018 task}' }]
    ];
    for (const [layout, cols, scroll] of [['two pages', 2, 'pagination'], ['2-Col scroll', 2, 'scroll'], ['1-column', 1, 'scroll']]) {
        for (const [name, A, B, gesture, want] of CASES) {
            for (const [key, mk] of [['b', '**'], ['i', '*']]) {
                const label = layout + ', Ctrl+' + key.toUpperCase() + ', ' + name;
                await page.evaluate((c, s, d) => {
                    handleCommand('view_set:mode:preview'); handleCommand('view_set:columns:' + c); handleCommand('view_set:scroll:' + s);
                    loadMarkdownContent(d);
                }, cols, scroll, DOC);
                await sleep(400);
                await page.evaluate(() => {
                    const i = DocumentModel.blocks.findIndex(b => b.raw.indexOf('T013') >= 0);
                    goToModelBlock(i);
                });
                await sleep(500);
                const a = await pt(A), b = await pt(B);
                if (!a || !b) { ok(false, label + ' (premise: both words on screen ' + JSON.stringify([a, b]) + ')'); continue; }
                const before = await lines();
                if (gesture === 'drag') {
                    await page.mouse.move(a.x, a.y); await page.mouse.down();
                    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
                    await page.mouse.move(b.x, b.y, { steps: 3 }); await page.mouse.up();
                } else {
                    await page.mouse.click(a.x, a.y); await sleep(50);
                    await kb.down('Shift'); await page.mouse.click(b.x, b.y); await kb.up('Shift');
                }
                await sleep(80);
                await kb.down('Control'); await kb.press(key); await kb.up('Control');
                await sleep(300);
                const after = await lines();
                const exp = before.map(l => want[l] !== undefined ? want[l].replace('{', mk).replace('}', mk) : l);
                const diff = [];
                for (let i = 0; i < Math.max(exp.length, after.length); i++) if (exp[i] !== after[i]) diff.push(JSON.stringify(after[i]) + ' want ' + JSON.stringify(exp[i]));
                ok(diff.length === 0, label + ': only the selected words are marked' + (diff.length ? ' -- ' + diff.slice(0, 2).join('; ') : ''));
            }
        }
    }
    ok(errs.length === 0, 'no page errors ' + JSON.stringify(errs.slice(0, 2)));
} catch (e) {
    failed++; console.error('stopped: ' + (e && e.stack || e));
} finally { await browser.close(); clearTimeout(deadline); }
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'FORMAT LINE START FAILED' : 'FORMAT LINE START PASSED');
process.exit(failed ? 1 : 0);
