/**
 * After a paste, the caret is right after the pasted text, and it is on screen (Ed, 2026-11-26:
 * "it seems to not occur in paginated mode"). On the 4,582-line large-scroll-mixed.md, every
 * layout: a one-line paste, a few lines, and 200 lines (which end pages later), pasted in the
 * middle of the file. Then a letter typed must land right after the pasted text.
 *
 *   node tests/large-paste-caret-browser.mjs          (TZ_ROOT=<folder> to test another copy)
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = process.env.TZ_ROOT || path.join(here, '..');
const deadline = setTimeout(() => { console.error('  FAIL over budget (200 s)'); console.log(`\n${passed} passed, ${failed} failed`); process.exit(1); }, 200000);
let passed = 0, failed = 0;
function ok(c, msg) { if (c) { passed++; } else { failed++; console.error('  FAIL ' + msg); } }
const TEXT = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
const LAYOUTS = { '1-column': ['view_set:columns:1', 'view_set:scroll:scroll'], '2-column': ['view_set:columns:2', 'view_set:scroll:scroll'], 'two pages': ['view_set:columns:2', 'view_set:scroll:pagination'] };
const many = Array.from({ length: 200 }, (_, i) => 'Pasted line ' + i + ' of two hundred.').join('\n\n');
const PASTES = { 'one line': 'PASTED-ONE', 'a few lines': 'Pasted first.\n\nPasted second.\n\nPasted END-FEW', '200 lines': many + '\n\nPasted END-MANY' };

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 60000 });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1300, height: 900 });
    page.on('pageerror', e => { failed++; console.error('  FAIL page threw: ' + e.message.slice(0, 160)); });
    await page.evaluateOnNewDocument(() => { window.__L = []; window.chrome = { webview: { postMessage: () => { }, addEventListener: (t, fn) => { if (t === 'message') window.__L.push(fn); }, removeEventListener() { } } }; });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function' && window.__L.length > 0, { timeout: 15000 });
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const quiet = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))));
    const doc = () => page.evaluate(() => getMarkdownContent(false).replace(/\n+$/, ''));
    // Where the caret is: the text before it in its line, and whether that line is on screen.
    const caret = () => page.evaluate(() => {
        const s = getSelection(); if (!s || !s.rangeCount || !s.anchorNode || !editor.contains(s.anchorNode)) return { lost: true };
        const b = getAncestorBlock(s.anchorNode); if (!b) return { lost: true };
        const pre = document.createRange(); pre.selectNodeContents(b); pre.setEnd(s.anchorNode, s.anchorOffset);
        const r0 = s.getRangeAt(0).cloneRange(); r0.collapse(true);
        const q = r0.getClientRects()[0] || b.getBoundingClientRect();
        const m = document.getElementById('main-container').getBoundingClientRect();
        const onScreen = q.right >= m.left && q.left <= m.right && q.bottom >= m.top && q.top <= m.bottom;
        return { before: pre.toString(), onScreen, at: [Math.round(q.left), Math.round(q.top)] };
    });

    for (const [layout, cmds] of Object.entries(LAYOUTS)) {
        for (const [name, clip] of Object.entries(PASTES)) {
            await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); c.forEach(x => handleCommand(x)); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmds);
            await quiet(); await quiet();
            const at = await page.evaluate(async () => {
                const bi = DocumentModel.blocks.findIndex(b => String(b.raw).indexOf('Line 2002 of') === 0);
                goToModelBlock(bi); await new Promise(r => setTimeout(r, 300));
                const b = document.querySelector('#editor .block[data-model-index="' + bi + '"]'); if (!b) return null;
                const r = b.getBoundingClientRect(); return { x: r.left + 4, y: r.top + Math.min(r.height / 2, 10) };
            });
            if (!at) { ok(false, layout + ': Line 2002 not on screen'); continue; }
            await page.mouse.click(at.x, at.y); await page.keyboard.press('End'); await quiet();
            await page.evaluate((s) => { const dt = new DataTransfer(); dt.setData('text/plain', s); document.getElementById('editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, clip);
            await sleep(600); await quiet();
            const c = await caret();
            const lastLine = clip.split('\n').pop();
            ok(!c.lost && c.before.endsWith(lastLine), layout + ', ' + name + ': the caret is right after the pasted text' + (c.lost ? ' (no caret)' : ' (before it: ' + JSON.stringify(String(c.before).slice(-30)) + ')'));
            ok(!c.lost && c.onScreen, layout + ', ' + name + ': and it is on screen' + (c.lost ? '' : ' (at ' + c.at + ')'));
            await page.keyboard.type('Z'); await quiet();
            ok((await doc()).indexOf(lastLine + 'Z') >= 0, layout + ', ' + name + ': a letter typed lands right after the pasted text');
        }
        console.log('  ..   ' + layout + ': ' + passed + ' passed, ' + failed + ' failed so far');
    }
} finally {
    clearTimeout(deadline);
    await browser.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
