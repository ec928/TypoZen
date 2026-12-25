/**
 * A click in empty space puts the caret on the line it points at, in every layout, two pages
 * first (2026-12-06).
 *
 * A click outside the text's own box -- the margin beside a line, or the pane under a short
 * document -- left no caret in the text, and the editor was then focused with the caret at
 * the very start of the document: a writer who clicked under their last line, or beside a
 * line, typed at the top of the file (in a long file the letter went nowhere). The caret now
 * goes to the nearest line: under the text, the end of the last line; beside a line, that
 * line's near end. In 2 Col and Pages both pages have a line at every height, and a click in
 * the right page's margin belongs to the right page.
 *
 * Large document first in each layout (Preview holds a window of it), then the short one,
 * where the empty pane is largest; Reader last.
 *
 *   node tests/click-empty-space-browser.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(__dirname, '..');
const LARGE = fs.readFileSync(path.join(__dirname, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');
const SHORT = 'first line\n\nsecond line\n\nthird line';
// The hardest first: two pages, then the other paged layouts, 1-column last.
const LAYOUTS = {
    'two pages': ['view_set:columns:2', 'view_set:scroll:pagination'],
    '2-column': ['view_set:columns:2', 'view_set:scroll:scroll'],
    'pages': ['view_set:columns:1', 'view_set:scroll:pagination'],
    '1-column': ['view_set:columns:1', 'view_set:scroll:scroll'],
};

let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}
function info(msg) { console.log('  ..   ' + msg); }

const deadline = setTimeout(() => { console.error('DEADLINE'); process.exit(3); }, 90000);
const browser = await puppeteer.launch({ headless: 'new' });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').split(path.sep).join('/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof finishLoadContent === 'function', { timeout: 15000 });
    // The page number at the foot of a paginated view opens "Go to page", a dialog that waits
    // forever headless: dismiss any, and count it as a failure of where the test clicked.
    const dialogs = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => { }); });
    const errs = [];
    page.on('pageerror', (er) => errs.push(String(er)));
    const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 40))));
    const settle = async () => { for (let i = 0; i < 4; i++) await frame(); };

    // Click (x, y), type Z: the 1-based line that changed and its text; then Undo-free cleanup
    // by Backspace, checked to give the text back.
    async function clickType(x, y) {
        const before = await page.evaluate(() => getMarkdownContent(false));
        const hit = await page.evaluate((px, py) => {
            const h = document.elementFromPoint(px, py);
            return h ? (h.id || String(h.className).split(' ')[0] || h.tagName) : null;
        }, x, y);
        await page.mouse.click(x, y);
        await page.keyboard.type('Z');
        await frame();
        const after = await page.evaluate(() => getMarkdownContent(false));
        const a = before.split('\n'), b = after.split('\n');
        let i = 0;
        while (i < a.length && i < b.length && a[i] === b[i]) i++;
        const at = i < b.length && b.length === a.length ? { n: i + 1, text: b[i], was: a[i] } : (after === before ? null : { n: i + 1, text: b[i], was: a[i], linesChanged: b.length - a.length });
        await page.keyboard.press('Backspace');
        await frame();
        const restored = (await page.evaluate(() => getMarkdownContent(false))) === before;
        return { hit, at, restored };
    }
    // A single-row line of text in the middle of the view, in the leftmost or rightmost column
    // on screen. In 2 Col every page of the mounted range is laid out side by side, most of
    // them off screen: only the spread in view counts.
    const pickLine = (side) => page.evaluate((s) => {
        const vh = innerHeight, cands = [];
        const view = mainContainer.getBoundingClientRect();
        for (const b of document.querySelectorAll('#editor .block')) {
            const rs = b.getClientRects();
            if (rs.length !== 1) continue;
            const r = rs[0], t = (b.textContent || '').trim();
            if (r.left < view.left || r.right > view.right) continue;
            const lh = parseFloat(getComputedStyle(b).lineHeight) || 24;
            if (r.top > vh * 0.25 && r.bottom < vh * 0.7 && r.height < lh * 1.6 + 12 && t.length > 6 && /^[A-Za-z]/.test(t)
                && !b.querySelector('table, pre, img, code, a')) cands.push({ r, first: t.slice(0, 8), last: t.slice(-6) });
        }
        if (!cands.length) return null;
        cands.sort((p, q) => s === 'right' ? q.r.left - p.r.left : p.r.left - q.r.left);
        const c = cands[0];
        // The view's own margins: the editor's box, and the main pane around it.
        const ed = document.getElementById('editor').getBoundingClientRect();
        const mc = mainContainer.getBoundingClientRect();
        return { y: c.r.top + c.r.height / 2, left: c.r.left, right: c.r.right, first: c.first, last: c.last,
                 edLeft: ed.left, edRight: ed.right, mcLeft: mc.left, mcRight: mc.right };
    }, side);

    for (const [name, cmds] of Object.entries(LAYOUTS)) {
        console.log('\n##### ' + name + ' #####');
        for (const c of cmds) await page.evaluate((x) => handleCommand(x), c);
        await page.evaluate(() => handleCommand('view_set:mode:preview'));
        await page.evaluate((m) => finishLoadContent(m, false, false), LARGE);
        await settle();
        await page.evaluate(() => goToModelBlock(Math.floor(DocumentModel.blocks.length * 0.6)));
        await settle();

        const L = await pickLine('left');
        assert(!!L, name + ', large: premise, a one-row line of text in view');
        if (L) {
            const x = Math.max(L.mcLeft + 2, L.left - 8);
            const r = await clickType(x, L.y);
            info('left margin: hit ' + r.hit + ' at x ' + Math.round(x) + ' -> ' + JSON.stringify(r.at && { n: r.at.n, text: r.at.text.slice(0, 30) }));
            assert(r.at && r.at.text.indexOf('Z' + L.first) >= 0 && r.at.n > 100,
                name + ', large: a click left of a line types at its start (line ' + (r.at && r.at.n) + ')');
            assert(r.restored, name + ', large: and Backspace gives the file back');
        }
        if (/2-column|two pages/.test(name)) {
            const R = await pickLine('right');
            assert(!!R && R.left > (L ? L.right : 0), name + ', large: premise, a line on the right page');
            if (R) {
                const x = Math.min(R.mcRight - 4, R.right + 8);
                const r = await clickType(x, R.y);
                info('right margin: hit ' + r.hit + ' at x ' + Math.round(x) + ' -> ' + JSON.stringify(r.at && { n: r.at.n, text: r.at.text.slice(-30) }));
                assert(r.at && r.at.text.endsWith(R.last + 'Z'),
                    name + ', large: a click right of a right-page line types at its end, on that page');
                assert(r.restored, name + ', large: and Backspace gives the file back');
            }
        }

        await page.evaluate((m) => finishLoadContent(m, false, false), SHORT);
        await settle();
        const geo = await page.evaluate(() => {
            const bl = [...document.querySelectorAll('#editor .block')];
            const last = bl[bl.length - 1].getBoundingClientRect();
            const second = bl.find(x => /second/.test(x.textContent)).getBoundingClientRect();
            const mc = mainContainer.getBoundingClientRect();
            const ind = document.getElementById('page-indicator');
            const foot = ind && getComputedStyle(ind).display !== 'none' ? ind.getBoundingClientRect().top : innerHeight;
            return { lastBottom: last.bottom, lastLeft: last.left, secondY: second.top + second.height / 2, secondLeft: second.left,
                     mcLeft: mc.left, mcRight: mc.right, foot };
        });
        // Under the text, clear of the page number at the foot.
        const yLow = Math.min(geo.foot - 30, geo.lastBottom + 250);
        let r = await clickType(geo.lastLeft + 150, yLow);
        assert(r.at && r.at.n === 5 && r.at.text === 'third lineZ', name + ', short: a click under the text types at the end of the last line (hit ' + r.hit + ', ' + JSON.stringify(r.at) + ')');
        r = await clickType(Math.max(geo.mcLeft + 2, geo.secondLeft - 8), geo.secondY);
        assert(r.at && r.at.n === 3 && r.at.text === 'Zsecond line', name + ', short: a click left of a line types at its start (hit ' + r.hit + ', ' + JSON.stringify(r.at) + ')');
        await page.evaluate(() => goToModelBlock(0));
        if (/2-column|two pages/.test(name)) {
            // The empty right page, low down: the nearest line is the last one.
            r = await clickType(Math.min(geo.mcRight - 40, geo.lastLeft + (geo.mcRight - geo.mcLeft) * 0.7), yLow);
            assert(r.at && r.at.n === 5 && r.at.text === 'third lineZ', name + ', short: a click on the empty right page types at the end of the last line (hit ' + r.hit + ', ' + JSON.stringify(r.at) + ')');
        }
    }

    console.log('\n##### Reader: nothing to type into #####');
    await page.evaluate(() => { handleCommand('view_set:columns:1'); handleCommand('view_set:scroll:scroll'); });
    await page.evaluate((m) => finishLoadContent(m, false, false), SHORT);
    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settle();
    const below = await page.evaluate(() => {
        const bl = [...document.querySelectorAll('#editor .block')];
        const last = bl[bl.length - 1].getBoundingClientRect();
        return { x: last.left + 200, y: Math.round(last.bottom + 120) };
    });
    const before = await page.evaluate(() => getMarkdownContent(false));
    await page.mouse.click(below.x, below.y);
    await page.keyboard.type('Q');
    await frame();
    assert(before === await page.evaluate(() => getMarkdownContent(false)), 'Reader: a click under the text changes nothing');
    console.log('\n##### Source: a line number, and the margin beside it #####');
    await page.evaluate((m) => finishLoadContent(m, false, false), SHORT);
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await settle();
    const src = await page.evaluate(() => {
        const n = [...document.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].find(x => x.textContent === '3').getBoundingClientRect();
        return { x: n.left + 4, y: n.top + n.height / 2, wrap: document.getElementById('editor-wrapper').getBoundingClientRect().left + 2 };
    });
    for (const [where, x] of [['line number', src.x], ['margin', src.wrap]]) {
        await page.mouse.click(x, src.y);
        await page.keyboard.type('Z');
        await frame();
        const got = await page.evaluate(() => sourceEditor.value.split('\n')[2]);
        assert(got === 'Zsecond line', 'a click on the ' + where + ' types at the start of its line (' + got + ')');
        await page.keyboard.press('Backspace');
    }
    assert(errs.length === 0, 'no page errors anywhere (' + JSON.stringify(errs.slice(0, 3)) + ')');
    assert(dialogs.length === 0, 'no click opened a dialog (' + JSON.stringify(dialogs) + ')');
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    await browser.close();
    clearTimeout(deadline);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'CLICK EMPTY SPACE FAILED' : 'CLICK EMPTY SPACE PASSED');
process.exit(failed ? 1 : 0);
