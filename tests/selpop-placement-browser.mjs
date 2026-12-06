/**
 * The selection bar sits above the selected words, over text already read, unless there is
 * no room above for it and a Look Up answer; then below (2026-12-06). It used to go above
 * only in the lower half of the window, so in the upper half it covered the next lines.
 * Whichever side, it never covers the selected line itself.
 *
 * Large document, two pages first, then 1-column; words selected by dragging across them.
 *
 *   node tests/selpop-placement-browser.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(__dirname, '..');
const LARGE = fs.readFileSync(path.join(__dirname, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0, outlineGlides = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}

const deadline = setTimeout(() => { console.error('DEADLINE'); process.exit(3); }, 60000);
const browser = await puppeteer.launch({ headless: 'new' });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').split(path.sep).join('/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof finishLoadContent === 'function', { timeout: 15000 });
    const errs = [];
    page.on('pageerror', (er) => errs.push(String(er)));
    const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 40))));
    const settle = async () => { for (let i = 0; i < 4; i++) await frame(); };

    // A word of plain text whose line's middle is nearest the height asked for.
    const wordNear = (y) => page.evaluate((wantY) => {
        const view = mainContainer.getBoundingClientRect();
        let best = null;
        for (const b of document.querySelectorAll('#editor .block')) {
            if (b.querySelector('table, pre, img, code, a') || !/^[A-Za-z]/.test((b.textContent || '').trim())) continue;
            const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                const m = /[A-Za-z]{5,}/.exec(n.data);
                if (!m) continue;
                const r = document.createRange();
                r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
                const rr = r.getBoundingClientRect();
                if (!rr.width || rr.left < view.left || rr.right > view.right || rr.top < view.top || rr.bottom > view.bottom) continue;
                const d = Math.abs((rr.top + rr.bottom) / 2 - wantY);
                if (!best || d < best.d) best = { d, x: rr.left + rr.width / 2, x0: rr.left + 1, x1: rr.right - 1, y: (rr.top + rr.bottom) / 2, top: rr.top, bottom: rr.bottom, word: m[0] };
                break;
            }
        }
        return best;
    }, y);
    const bar = () => page.evaluate(() => {
        const p = document.getElementById('selPop');
        if (!p || p.hidden) { window.__lastSel = String(getSelection()); return null; }
        const r = p.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, above: p.classList.contains('pop-above'), sel: String(getSelection()) };
    });

    for (const [name, cols, scroll] of [['two pages', 2, 'pagination'], ['1-column', 1, 'scroll']]) {
        console.log('\n##### ' + name + ', large document #####');
        await page.evaluate((c, s) => { handleCommand('view_set:columns:' + c); handleCommand('view_set:scroll:' + s); handleCommand('view_set:mode:preview'); }, cols, scroll);
        await page.evaluate((m) => finishLoadContent(m, false, false), LARGE);
        await settle();
        await page.evaluate(() => goToModelBlock(Math.floor(DocumentModel.blocks.length * 0.5)));
        await settle();
        for (const [where, y, wantAbove] of [['upper middle', 330, true], ['lower half', 600, true], ['near the top', 110, false]]) {
            const w = await wordNear(y);
            if (!w || Math.abs(w.y - y) > 60) { assert(false, name + ', ' + where + ': premise, a word near y ' + y + ' (' + JSON.stringify(w) + ')'); continue; }
            await page.evaluate(() => {
                window.__popLog = [];
                const p = document.getElementById('selPop');
                if (!window.__popObs) {
                    window.__popObs = new MutationObserver(() => window.__popLog.push((p.hidden ? 'hidden' : 'shown') + '@' + Math.round(performance.now())));
                    window.__popObs.observe(p, { attributes: true, attributeFilter: ['hidden'] });
                    window.addEventListener('scroll', (e) => window.__popLog.push('scroll:' + ((e.target && (e.target.id || e.target.className || e.target.nodeName)) || '?') + '@' + Math.round(performance.now())), { capture: true, passive: true });
                }
            });
            // Dragged across: Puppeteer's clickCount 2 is no real double-click (format-menu-browser).
            await page.mouse.move(w.x0, w.y); await page.mouse.down(); await page.mouse.move(w.x1, w.y, { steps: 4 }); await page.mouse.up();
            // Long enough for the Outline to finish gliding to the selection's heading.
            await new Promise(r => setTimeout(r, 250));
            const b = await bar();
            assert(!!b && b.sel.trim() === w.word, name + ', ' + where + ': dragging selects "' + w.word + '" and the bar shows (' + JSON.stringify(b || { selection: await page.evaluate(() => window.__lastSel), at: [Math.round(w.x0), Math.round(w.y)], hit: await page.evaluate((x, y) => { const h = document.elementFromPoint(x, y); return h && (h.id || h.className || h.tagName); }, w.x0, w.y) }) + ')');
            const log = await page.evaluate(() => window.__popLog);
            const shownAt = log.findIndex(x => x.startsWith('shown'));
            if (shownAt >= 0 && log.slice(shownAt).some(x => x.startsWith('scroll:outline-list'))) outlineGlides++;
            if (!b) { console.log('       log: ' + JSON.stringify(log.slice(0, 12))); continue; }
            const isAbove = b.bottom <= w.top + 1;
            const isBelow = b.top >= w.bottom - 1;
            assert(wantAbove ? isAbove : isBelow,
                name + ', ' + where + ' (word at y ' + Math.round(w.y) + '): the bar is ' + (wantAbove ? 'above' : 'below') + ' it (bar ' + Math.round(b.top) + '-' + Math.round(b.bottom) + ', word ' + Math.round(w.top) + '-' + Math.round(w.bottom) + ')');
            await page.keyboard.press('Escape');
            await page.evaluate(() => { getSelection().removeAllRanges(); try { hideSelPop(); } catch (e) {} });
        }
    }
    // The Outline glided while a bar was up, so the bar surviving it was tested (it closed the
    // bar on every frame of the glide before 2026-12-06).
    assert(outlineGlides > 0, 'premise: the Outline scrolled after a bar opened (' + outlineGlides + ' times)');
    assert(errs.length === 0, 'no page errors (' + JSON.stringify(errs.slice(0, 3)) + ')');
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    await browser.close();
    clearTimeout(deadline);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'SELPOP PLACEMENT FAILED' : 'SELPOP PLACEMENT PASSED');
process.exit(failed ? 1 : 0);
