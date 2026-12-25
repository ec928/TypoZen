/**
 * Moving the caret across the edge of what is mounted, in a LARGE document, every layout
 * (2026-11-22). Preview holds a window of a long file and rebuilds it as the view moves; the
 * caret must survive that. From the middle of the 4,582-line large-scroll-mixed.md: Down x400,
 * Up x400, PageDown x25, PageUp x25, Ctrl+Down x60 -- then a letter. The caret must still be in
 * the page, the letter must land once, on the line the caret was on, and nowhere else.
 *
 *   node tests/large-navigate-browser.mjs          (TZ_ROOT=<folder> to test another copy)
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = process.env.TZ_ROOT || path.join(here, '..');
const deadline = setTimeout(() => { console.error('  FAIL over budget (240 s)'); console.log(`\n${passed} passed, ${failed} failed`); process.exit(1); }, 240000);
let passed = 0, failed = 0;
function ok(c, msg) { if (c) { passed++; } else { failed++; console.error('  FAIL ' + msg); } }
const TEXT = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
const LAYOUTS = { '1-column': ['view_set:columns:1', 'view_set:scroll:scroll'], '2-column': ['view_set:columns:2', 'view_set:scroll:scroll'], 'two pages': ['view_set:columns:2', 'view_set:scroll:pagination'] };
const MOVES = [['Down x400', 'ArrowDown', 400, false], ['Up x400', 'ArrowUp', 400, false], ['PageDown x25', 'PageDown', 25, false], ['PageUp x25', 'PageUp', 25, false], ['Ctrl+Down x60', 'ArrowDown', 60, true]];

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 60000 });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1300, height: 900 });
    page.on('pageerror', e => { failed++; console.error('  FAIL page threw: ' + e.message.slice(0, 160)); });
    await page.evaluateOnNewDocument(() => { window.__L = []; window.chrome = { webview: { postMessage: () => { }, addEventListener: (t, fn) => { if (t === 'message') window.__L.push(fn); }, removeEventListener() { } } }; });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function' && window.__L.length > 0, { timeout: 15000 });
    const quiet = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))));
    const doc = () => page.evaluate(() => getMarkdownContent(false).replace(/\n+$/, ''));
    // Where the caret is, as the block's model line and its text.
    const caretAt = () => page.evaluate(() => {
        const s = getSelection();
        if (!s || !s.rangeCount || !s.anchorNode || !document.getElementById('editor').contains(s.anchorNode)) return null;
        const b = getAncestorBlock(s.anchorNode); if (!b) return null;
        const mi = DocumentModel.modelIndexOfEl(b);
        return { mi, raw: mi >= 0 ? String(DocumentModel.blocks[mi].raw) : null };
    });
    const O = TEXT.split('\n');
    // The caret lands once the page has settled. A fixed 700 ms was too short on a busy PC, and
    // the check read the caret before it had moved (2026-12-23).
    const pageSettled = async () => {
        await new Promise(r => setTimeout(r, 700));
        await page.waitForFunction(() => typeof _pageSelectBusy === 'undefined' || !_pageSelectBusy, { timeout: 15000 });
        await quiet();
    };
    // The caret's line is inside the view the reader sees.
    const caretOnScreen = () => page.evaluate(() => {
        const s = getSelection(); if (!s || !s.rangeCount || !s.anchorNode) return false;
        const b = getAncestorBlock(s.anchorNode); if (!b) return false;
        const r = b.getBoundingClientRect(), m = document.getElementById('main-container').getBoundingClientRect();
        return r.bottom > m.top && r.top < m.bottom && r.right > m.left && r.left < m.right;
    });
    const caretY = () => page.evaluate(() => { const s = getSelection(); const r = s.getRangeAt(0).cloneRange(); r.collapse(true); const q = r.getClientRects()[0] || getAncestorBlock(s.anchorNode).getBoundingClientRect(); return Math.round(q.top); });

    for (const [layout, cmds] of Object.entries(LAYOUTS)) {
        // One PageDown: the caret keeps its place on the screen; at the end of the file it
        // goes to the end of the last line.
        {
            await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); c.forEach(x => handleCommand(x)); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmds);
            await quiet(); await quiet();
            const at = await page.evaluate(async () => {
                const bi = DocumentModel.blocks.findIndex(b => String(b.raw).indexOf('Line 2400 of') >= 0);
                goToModelBlock(bi); await new Promise(r => setTimeout(r, 250));
                const b = document.querySelector('#editor .block[data-model-index="' + bi + '"]'); const r = b.getBoundingClientRect(); return { x: r.left + 4, y: r.top + Math.min(r.height / 2, 10) };
            });
            await page.mouse.click(at.x, at.y); await quiet();
            const y0 = await caretY();
            await page.keyboard.press('PageDown'); await pageSettled();
            const y1 = await caretY();
            // Scrolling: the same place on the screen. Pages: on the new page -- under that point, or
            // the nearest line to it when the new page's text ends higher up.
            const pagedLayout = await page.evaluate(() => isPaginatedLayout());
            const movedOn = await page.evaluate(() => { const s = getSelection(); const b = getAncestorBlock(s.anchorNode); return DocumentModel.modelIndexOfEl(b) > DocumentModel.blocks.findIndex(x => String(x.raw).indexOf('Line 2400 of') >= 0); });
            ok((pagedLayout ? movedOn : Math.abs(y1 - y0) < 60) && await caretOnScreen(), layout + ': one PageDown takes the caret with the page, on screen (y ' + y0 + ' -> ' + y1 + ')');
            await page.evaluate(() => goToModelBlock(DocumentModel.blocks.length - 3)); await quiet();
            const end = await page.evaluate(() => { const els = [...document.querySelectorAll('#editor .block[data-model-index]')]; const b = els[els.length - 1]; const r = b.getBoundingClientRect(); return { x: r.left + 4, y: r.top + Math.min(r.height / 2, 10) }; });
            await page.mouse.click(end.x, end.y); await quiet();
            for (let i = 0; i < 4; i++) { await page.keyboard.press('PageDown'); await new Promise(r => setTimeout(r, 300)); }
            await pageSettled();
            await page.keyboard.type('Q'); await quiet();
            ok((await doc()).endsWith(O[O.length - 1] + 'Q'), layout + ': PageDown at the end of the file puts the caret at the end of the last line');
        }
        // Enter over the end of a code block and the line below it: the caret was lost, and so was the next letter.
        {
            await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); c.forEach(x => handleCommand(x)); loadMarkdownContent(t); }, TEXT, cmds);
            await quiet(); await quiet();
            const pt = await page.evaluate(async () => {
                const i = DocumentModel.blocks.findIndex(b => String(b.raw).startsWith('Line 3152 of')); goToModelBlock(i); await new Promise(r => setTimeout(r, 300));
                const r = document.querySelector('#editor .block[data-model-index="' + i + '"]').getBoundingClientRect(); return { x: r.left + 60, y: r.top + 10 };
            });
            await page.mouse.click(pt.x, pt.y); await quiet(); await page.keyboard.press('Home');
            await page.keyboard.down('Shift'); for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft'); await page.keyboard.up('Shift'); await quiet();
            await page.keyboard.press('Enter'); await quiet(); await quiet(); await page.keyboard.type('Qz'); await quiet();
            ok(/fence line 38 of 3\nQz\n```/.test(await doc()), layout + ', Enter over the end of a code block: the next letters go on the new line');
        }
        // Typing or clicking before the page has settled (0.33.5): all the letters go into one line.
        for (const [name, keys, wait, click] of [['PageDown, typing at once', ['PageDown'], 0], ['PageUp and Up, typing 15 ms later', ['PageUp', 'ArrowUp'], 15], ['PageDown, a click, typing', ['PageDown'], 0, true]]) {
            await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); c.forEach(x => handleCommand(x)); loadMarkdownContent(t); }, TEXT, cmds);
            await quiet(); await quiet();
            const spot = (n) => page.evaluate(async (n) => {
                if (n) { goToModelBlock(DocumentModel.blocks.findIndex(b => String(b.raw).indexOf('Line 2400 of') >= 0)); await new Promise(r => setTimeout(r, 250)); }
                const box = document.getElementById('main-container').getBoundingClientRect();
                const on = [...document.querySelectorAll('#editor .block[data-model-index]')].filter(b => { const r = b.getBoundingClientRect(); return /Line \d+ of/.test(b.textContent) && r.width > 0 && r.top > box.top + 40 && r.bottom < box.bottom - 60 && r.left >= box.left && r.right <= box.right; });
                const b = on[n ? on.length >> 1 : 0], r = b.getBoundingClientRect(); return { x: r.left + 6, y: r.top + 10, mi: +b.getAttribute('data-model-index') };
            }, n);
            const at = await spot(true); await page.mouse.click(at.x, at.y); await quiet();
            const was = (await doc()).split('\n');
            for (const k of keys) await page.keyboard.press(k);
            let to = null; if (click) { to = await spot(false); await page.mouse.click(to.x, to.y); }
            if (wait) await new Promise(r => setTimeout(r, wait));
            for (const ch of 'bZqwn') await page.keyboard.press(ch);
            await pageSettled();
            const now = (await doc()).split('\n'), diff = now.map((l, i) => l === was[i] ? -1 : i).filter(i => i >= 0);
            ok(now.length === was.length && diff.length === 1 && now[diff[0]].includes('bZqwn'), layout + ', ' + name + ': all in one line, got ' + JSON.stringify(diff.map(i => now[i].slice(0, 60))));
            if (to) ok((await caretAt()).mi === to.mi, layout + ', ' + name + ': the caret stays where the click put it');
        }
        for (const [name, key, times, withCtrl] of MOVES) {
            await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); c.forEach(x => handleCommand(x)); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmds);
            await quiet(); await quiet();
            const at = await page.evaluate(async () => {
                const bi = DocumentModel.blocks.findIndex(b => String(b.raw).indexOf('Line 2400 of') >= 0);
                goToModelBlock(bi); await new Promise(r => setTimeout(r, 250));
                const b = document.querySelector('#editor .block[data-model-index="' + bi + '"]'); if (!b) return null;
                const r = b.getBoundingClientRect(); return { x: r.left + 4, y: r.top + Math.min(r.height / 2, 10) };
            });
            if (!at) throw new Error(layout + ': could not put the cursor on Line 2400');
            await page.mouse.click(at.x, at.y); await quiet();
            if (withCtrl) await page.keyboard.down('Control');
            for (let i = 0; i < times; i++) { await page.keyboard.press(key); if (i % 20 === 19) await quiet(); }
            if (withCtrl) await page.keyboard.up('Control');
            await quiet(); await quiet();
            const paging = key === 'PageDown' || key === 'PageUp';
            if (paging) await pageSettled();
            const before = await caretAt();
            ok(!!before, layout + ', ' + name + ': the caret is still in the page');
            if (!before) continue;
            ok(before.raw.indexOf('Line 2400 of') < 0, layout + ', ' + name + ': the caret moved (now model line ' + before.mi + ')');
            // PageUp / PageDown move the caret with the page, as in Notepad (Ed, 2026-11-24): it is
            // on the screen being read, and typing does not take the view anywhere else.
            if (paging) {
                const start = await page.evaluate(() => DocumentModel.blocks.findIndex(b => String(b.raw).indexOf('Line 2400 of') >= 0));
                ok(key === 'PageDown' ? before.mi > start : before.mi < start, layout + ', ' + name + ': the caret went ' + (key === 'PageDown' ? 'down' : 'up') + ' (' + start + ' -> ' + before.mi + ')');
                ok(await caretOnScreen(), layout + ', ' + name + ': the caret is on the screen being read');
            }
            await page.keyboard.type('Q'); await quiet();
            const t = await doc();
            const added = t.split('Q').length - TEXT.split('Q').length;
            if (paging) ok(await caretOnScreen(), layout + ', ' + name + ': after typing, the view has not gone elsewhere');
            const after = await page.evaluate((mi) => String(DocumentModel.blocks[mi] && DocumentModel.blocks[mi].raw), before.mi);
            ok(added === 1 && after.indexOf('Q') >= 0 && after.replace('Q', '') === before.raw, layout + ', ' + name + ': the letter lands once, on the line the caret was on (' + added + ' added; line ' + before.mi + ' ' + JSON.stringify(after.slice(0, 30)) + ')');
        }
        console.log('  ..   ' + layout + ': ' + passed + ' passed, ' + failed + ' failed so far');
    }
    // Source: PageDown x5 from line 2400 moves the caret down with the view, on screen, as Preview.
    {
        await page.evaluate((t) => { handleCommand('view_set:mode:preview'); handleCommand('view_set:columns:1'); handleCommand('view_set:scroll:scroll'); loadMarkdownContent(t); HistoryManager.resetToCurrent(); handleCommand('view_set:mode:source'); }, TEXT);
        await page.waitForFunction(() => state.mode === 'source' && sourceEditor && sourceEditor.value.length > 1000, { timeout: 8000 }); await quiet();
        // Go to line 2400, then click a line on screen, as a person does.
        await page.evaluate(() => { try { scrollSourceToHardLine(2400, false); } catch (e) { } }); await quiet(); await quiet();
        const pt = await page.evaluate(() => { const sc = document.querySelector('.cm-scroller').getBoundingClientRect(); const l = [...document.querySelectorAll('.cm-line')].find(x => { const r = x.getBoundingClientRect(); return r.top > sc.top + 100 && r.bottom < sc.bottom - 100 && x.textContent.trim(); }); const r = l.getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 }; });
        await page.mouse.click(pt.x, pt.y); await quiet();
        const p0 = await page.evaluate(() => sourceEditor.selectionStart);
        for (let i = 0; i < 5; i++) { await page.keyboard.press('PageDown'); await quiet(); }
        const p1 = await page.evaluate(() => sourceEditor.selectionStart);
        // CodeMirror draws no cursor element headless: take the line the caret is in (not one with
        // the same text: a blank line has many).
        const lineText = (() => { const before = TEXT.slice(0, p1); const ls = before.lastIndexOf('\n') + 1; let le = TEXT.indexOf('\n', p1); if (le < 0) le = TEXT.length; return TEXT.slice(ls, le); })();
        const vis = await page.evaluate((lt) => { const sc = document.querySelector('.cm-scroller'); if (!sc) return 'no Source view'; const m = sc.getBoundingClientRect(); const n = getSelection().anchorNode, l = n && (n.nodeType === 1 ? n : n.parentElement).closest('.cm-line'); if (!l || l.textContent !== lt) return 'caret line not drawn'; const r = l.getBoundingClientRect(); return (r.top >= m.top - 2 && r.bottom <= m.bottom + 2) ? '' : 'caret line off screen'; }, lineText);
        ok(p1 > p0 + 500 && !vis, 'Source: PageDown x5 moves the caret down with the view (' + p0 + ' -> ' + p1 + (vis ? ', ' + vis : '') + ')');
    }
} finally {
    clearTimeout(deadline);
    await browser.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
