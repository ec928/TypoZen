/**
 * The outline sidebar on a LARGE document with many headings, every layout (Ed, 2026-11-23).
 *
 * Two reports: (1) clicking a distant heading in the outline did not get there -- only nearby
 * ones worked; (2) after turning sentences into headings (H3), the outline sometimes listed
 * ordinary words, until a restart (or a mode switch).
 *
 * On the 4,582-line large-scroll-mixed.md (140 "Section" headings): clicks on outline entries
 * near, far below, far above and at both ends, by mouse; the heading must be on screen after.
 * Then sentences made H3 (a whole line, three lines, part of a line) all over the file, Undo,
 * and typing in a new heading; after each, the outline must be exactly the file's headings.
 *
 *   node tests/large-outline-browser.mjs          (TZ_ROOT=<folder> to test another copy)
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = process.env.TZ_ROOT || path.join(here, '..');
const deadline = setTimeout(() => { console.error('  FAIL over budget (420 s)'); console.log(`\n${passed} passed, ${failed} failed`); process.exit(1); }, 420000);
let passed = 0, failed = 0;
function ok(c, msg) { if (c) { passed++; console.log('  OK   ' + msg); } else { failed++; console.error('  FAIL ' + msg); } }
const MIXED = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
// "Lots of headings": 5,000 lines, a heading every four, levels 1-4 (about 1,250 headings).
const DENSE = (() => {
    const L = [];
    for (let i = 0; i < 1250; i++) {
        L.push('#'.repeat(1 + (i % 4)) + ' Heading ' + i + ' of the dense outline');
        L.push('Line ' + (i * 4 + 1) + ' of the dense file, a sentence of ordinary prose here.');
        L.push('Line ' + (i * 4 + 2) + ' of the dense file, another sentence of prose.');
        L.push('');
    }
    return L.join('\n').replace(/\n+$/, '');
})();
const FILES = process.env.TZ_OUTLINE_FILE === 'mixed' ? { mixed: MIXED } : process.env.TZ_OUTLINE_FILE === 'dense' ? { dense: DENSE } : { dense: DENSE, mixed: MIXED };
let TEXT = MIXED;
const LAYOUTS = { 'scrolling 1-column': ['view_set:columns:1', 'view_set:scroll:scroll'], '2-column': ['view_set:columns:2', 'view_set:scroll:scroll'], 'two pages': ['view_set:columns:2', 'view_set:scroll:pagination'] };
// The headings of a Markdown text, as the outline shows them (outside code fences).
function headingsOf(md) {
    const out = []; let fence = false;
    for (const l of md.split('\n')) {
        if (/^\s{0,3}(```|~~~)/.test(l)) { fence = !fence; continue; }
        if (fence) continue;
        const m = l.match(/^(#{1,6})\s+(.*)$/);
        if (m) out.push(m[2].replace(/[*`_]/g, '').trim());
    }
    return out;
}

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 60000 });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1400, height: 900 });
    page.on('pageerror', e => { failed++; console.error('  FAIL page threw: ' + e.message.slice(0, 160)); });
    await page.evaluateOnNewDocument(() => { window.__L = []; window.chrome = { webview: { postMessage: () => { }, addEventListener: (t, fn) => { if (t === 'message') window.__L.push(fn); }, removeEventListener() { } } }; });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function' && window.__L.length > 0, { timeout: 15000 });
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const quiet = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))));
    const doc = () => page.evaluate(() => getMarkdownContent(false).replace(/\n+$/, ''));
    const outline = () => page.evaluate(() => [...document.querySelectorAll('#outline-list .outline-item')].map(e => e.innerText.trim()));
    const ctrl = async (k) => { await page.keyboard.down('Control'); await page.keyboard.press(k); await page.keyboard.up('Control'); };
    // The outline refreshes after the stats pass (debounced) plus 250 ms.
    const settleOutline = async () => { await quiet(); await sleep(900); await quiet(); };

    const openSidebar = async () => {
        await page.evaluate(() => {
            const sb = document.getElementById('sidebar');
            if (sb && sb.classList.contains('collapsed')) handleCommand('toggle_sidebar');
            const tab = document.querySelector('[data-tab="outline"], #tab-btn-outline, .sidebar-tab[data-target="tab-outline"]');
            if (tab) tab.click();
        });
        await sleep(300);
    };
    // Click outline entry number i (0-based) with the mouse, after scrolling it into the list's view.
    const clickEntry = async (i) => {
        const pt = await page.evaluate((k) => {
            const it = document.querySelectorAll('#outline-list .outline-item')[k]; if (!it) return null;
            it.scrollIntoView({ block: 'center' });
            const r = it.getBoundingClientRect(); return { x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2, bi: +it.getAttribute('data-bi'), title: it.innerText.trim(), w: r.width, h: r.height };
        }, i);
        if (!pt || !pt.w || !pt.h) return pt;
        await page.mouse.click(pt.x, pt.y);
        await sleep(700); await quiet();
        return pt;
    };
    // Is the heading with this title on screen, in the view the reader sees?
    const headingOnScreen = (title) => page.evaluate((t) => {
        const main = document.getElementById('main-container');
        const mr = main.getBoundingClientRect();
        const els = [...document.querySelectorAll('#editor .block')].filter(b => /^H[1-6]$/.test((b.firstElementChild || b).tagName) || /^#{1,6}\s/.test(b.getAttribute('data-raw') || ''));
        const el = els.find(b => (b.textContent || '').trim() === t);
        if (!el) return 'not in the page';
        const r = el.getBoundingClientRect();
        const inView = r.bottom > mr.top + 2 && r.top < mr.bottom - 2 && r.right > mr.left + 2 && r.left < mr.right - 2;
        return inView ? '' : 'in the page but off screen (top ' + Math.round(r.top) + ', left ' + Math.round(r.left) + ')';
    }, title);

    for (const [fileName, fileText] of Object.entries(FILES)) { TEXT = fileText;
    for (const [layout0, cmds] of Object.entries(LAYOUTS)) { const layout = fileName + ", " + layout0;
        const load = async () => { await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); c.forEach(x => handleCommand(x)); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmds); await quiet(); await openSidebar(); await settleOutline(); };
        await load();
        const titles = await outline();
        ok(titles.length > 100 && JSON.stringify(titles) === JSON.stringify(headingsOf(TEXT)), layout + ': the outline lists the file\'s ' + headingsOf(TEXT).length + ' headings (' + titles.length + ')');

        // (1) Jumps: near, far below, far above, last, first, then middle again.
        const n = titles.length;
        for (const [name, i] of [['the next heading', 1], ['a heading far below (' + Math.floor(n * 0.6) + ')', Math.floor(n * 0.6)], ['the last heading', n - 1], ['a heading far above (' + Math.floor(n * 0.2) + ')', Math.floor(n * 0.2)], ['the first heading', 0], ['the middle heading', Math.floor(n / 2)], ['a nearby heading', Math.floor(n / 2) + 2]]) {
            const pt = await clickEntry(i);
            if (!pt || !pt.w) { ok(false, layout + ': outline entry ' + i + ' could not be clicked'); continue; }
            const where = await headingOnScreen(pt.title);
            ok(!where, layout + ': click "' + pt.title + '" (' + name + '): the heading is on screen' + (where ? ' -- ' + where : ''));
            // The outline marks the heading clicked as the current one -- it marked the one
            // before (Ed, 2026-11-23). After the stats pass, too.
            await settleOutline();
            const active = await page.evaluate(() => { const a = document.querySelector('#outline-list .outline-item.active'); return a ? a.innerText.trim() : null; });
            ok(active === pt.title, layout + ': and the outline marks it as the current heading (marked ' + JSON.stringify(active) + ')');
        }

        // (1b) As a person does it: wheel the outline far down, let the app run a stats pass
        // (any caret move or scroll does), then click. The list used to snap back to the
        // current heading before the click (2026-11-23).
        await page.evaluate(() => goToModelBlock(0)); await settleOutline();
        const box = await page.evaluate(() => { const r = document.getElementById('outline-list').getBoundingClientRect(); return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 }; });
        await page.mouse.move(box.x, box.y);
        for (let w = 0; w < 30; w++) { await page.mouse.wheel({ deltaY: 300 }); await sleep(10); }
        await sleep(250);
        const scrolled = await page.evaluate(() => document.getElementById('outline-list').scrollTop);
        await page.evaluate(() => { try { updateStatsNow(); } catch (e) { updateStats(); } }); await sleep(900);
        const stayed = await page.evaluate(() => document.getElementById('outline-list').scrollTop);
        ok(scrolled > 500 && Math.abs(stayed - scrolled) < 5, layout + ': the outline stays where it was wheeled to after a stats pass (' + scrolled + ' -> ' + stayed + ')');
        const under = await page.evaluate((y) => { const it = [...document.querySelectorAll('#outline-list .outline-item')].find(e => { const r = e.getBoundingClientRect(); return r.top <= y && r.bottom >= y; }); return it ? it.innerText.trim() : null; }, box.y);
        if (under) {
            await page.mouse.click(box.x, box.y); await sleep(700); await quiet();
            const where = await headingOnScreen(under);
            ok(!where, layout + ': click the distant heading under the mouse ("' + under + '"): it is on screen' + (where ? ' -- ' + where : ''));
        } else ok(false, layout + ': no outline entry under the mouse after wheeling');

        // (2) Sentences made headings; after each, the outline is exactly the file's headings.
        await load();
        // A real triple-click on a sentence (CDP presses with clickCount 1, 2, 3 -- Puppeteer's
        // clickCount does not make one), then H3: only that line. The selection runs on to the
        // start of the next line, which also became a heading (2026-11-23).
        {
            const pt = await page.evaluate(async () => {
                const target = DocumentModel.blocks.findIndex((b, i) => i > DocumentModel.blocks.length / 2 && /^Line \d+ of/.test(String(b.raw)) && /^Line \d+ of/.test(String((DocumentModel.blocks[i + 1] || {}).raw)));
                goToModelBlock(target);
                const line = () => document.querySelector('#editor .block[data-model-index="' + target + '"]');
                // Until it stops moving: after a fixed 300 ms on a busy PC the click landed beside the page.
                for (let k = 0, n = 0, was = ''; k < 10 && n < 200; n++) { await new Promise(r => setTimeout(r, 50)); const e = line(), q = e && e.getBoundingClientRect(), at = q ? q.left + ':' + q.top : ''; k = at && at === was ? k + 1 : 0; was = at; }
                const b = line(); if (!b) return null;
                const r = b.getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2, raw: String(DocumentModel.blocks[target].raw), next: String(DocumentModel.blocks[target + 1].raw) };
            });
            if (!pt) ok(false, layout + ': no line for the triple-click');
            else {
                const cdp = await page.target().createCDPSession();
                for (let c = 1; c <= 3; c++) {
                    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: c });
                    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: c });
                }
                await sleep(200);
                await page.evaluate(() => { freezeFormatSelection(); applyFormatting('h3'); }); await settleOutline();
                const md = await doc();
                ok(md.indexOf('### ' + pt.raw) >= 0 && md.indexOf('### ' + pt.next) < 0 && md.indexOf('\n' + pt.next + '\n') >= 0, layout + ': triple-click a sentence, H3: that line is a heading, the next is not');
                const got = await outline(), want = headingsOf(md);
                ok(JSON.stringify(got) === JSON.stringify(want), layout + ': and the outline is the file\'s headings (' + got.length + ' vs ' + want.length + ')');
                await ctrl('KeyZ'); await settleOutline();
            }
        }
        const steps = [
            ['a whole line made H3', 'Line 2002 of', async () => { await page.keyboard.press('Home'); await page.keyboard.down('Shift'); await page.keyboard.press('End'); await page.keyboard.up('Shift'); }],
            ['three lines made H3', 'Line 3001 of', async () => { await page.keyboard.press('Home'); await page.keyboard.down('Shift'); for (let k = 0; k < 2; k++) await page.keyboard.press('ArrowDown'); await page.keyboard.press('End'); await page.keyboard.up('Shift'); }],
            ['part of a line made H3', 'Line 1201 of', async () => { await page.keyboard.press('Home'); for (let k = 0; k < 5; k++) await page.keyboard.press('ArrowRight'); await page.keyboard.down('Shift'); for (let k = 0; k < 8; k++) await page.keyboard.press('ArrowRight'); await page.keyboard.up('Shift'); }],
            ['a line far up made H3', 'Line 13 of', async () => { await page.keyboard.press('Home'); await page.keyboard.down('Shift'); await page.keyboard.press('End'); await page.keyboard.up('Shift'); }],
        ];
        for (const [name, marker, select] of steps) {
            const pt = await page.evaluate(async (m) => {
                const bi = DocumentModel.blocks.findIndex(b => String(b.raw).indexOf(m) === 0);
                if (bi < 0) return null;
                goToModelBlock(bi); await new Promise(r => setTimeout(r, 250));
                const b = document.querySelector('#editor .block[data-model-index="' + bi + '"]'); if (!b) return null;
                const r = b.getBoundingClientRect(); return { x: r.left + 4, y: r.top + Math.min(r.height / 2, 10) };
            }, marker);
            if (!pt) { ok(false, layout + ', ' + name + ': "' + marker + '" not on screen'); continue; }
            await page.mouse.click(pt.x, pt.y); await quiet();
            await select(); await quiet();
            await page.evaluate(() => { freezeFormatSelection(); applyFormatting('h3'); });
            await settleOutline();
            const md = await doc(), got = await outline(), want = headingsOf(md);
            const extra = got.filter(t => want.indexOf(t) < 0), missing = want.filter(t => got.indexOf(t) < 0);
            ok(JSON.stringify(got) === JSON.stringify(want), layout + ', ' + name + ': the outline is the file\'s headings (' + got.length + ' vs ' + want.length + (extra.length ? '; extra ' + JSON.stringify(extra.slice(0, 3)) : '') + (missing.length ? '; missing ' + JSON.stringify(missing.slice(0, 3)) : '') + ')');
        }
        // Undo the last one, then type in a new heading.
        await ctrl('KeyZ'); await settleOutline();
        let md = await doc(), got = await outline(), want = headingsOf(md);
        ok(JSON.stringify(got) === JSON.stringify(want), layout + ', after Undo: the outline is the file\'s headings (' + got.length + ' vs ' + want.length + ')');
        await page.keyboard.press('End'); await page.keyboard.type(' typed'); await settleOutline();
        md = await doc(); got = await outline(); want = headingsOf(md);
        ok(JSON.stringify(got) === JSON.stringify(want), layout + ', after typing: the outline is the file\'s headings (' + got.length + ' vs ' + want.length + ')');
        // And a jump to a heading made in this session, far from the view.
        await page.evaluate(() => goToModelBlock(0)); await quiet();
        const k = (await outline()).findIndex(t => /^Line 3001 of/.test(t));
        if (k >= 0) {
            const pt = await clickEntry(k);
            const where = pt && pt.w ? await headingOnScreen(pt.title) : 'could not click';
            ok(!where, layout + ': click a heading made this session, far below: it is on screen' + (where ? ' -- ' + where : ''));
        }
        console.log('  ..   ' + layout + ': ' + passed + ' passed, ' + failed + ' failed so far');
    }
    }
} finally {
    clearTimeout(deadline);
    await browser.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
