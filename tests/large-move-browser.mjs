/**
 * Getting about in a LARGE document, every layout: the outline, and the arrows, PageUp and PageDown, Home and End.
 * The 4,582-line large-scroll-mixed.md, keys pressed for real (page-suite.mjs).
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, sleep } from './page-suite.mjs';
import { goToLine } from './settle.mjs';
import { LAYOUTS } from './layouts.mjs';

// The outline sidebar on a LARGE document with many headings, every layout (Ed, 2026-11-23).
//
// Two reports: (1) clicking a distant heading in the outline did not get there -- only nearby
// ones worked; (2) after turning sentences into headings (H3), the outline sometimes listed
// ordinary words, until a restart (or a mode switch).
//
// On the 4,582-line large-scroll-mixed.md (140 "Section" headings): clicks on outline entries
// near, far below, far above and at both ends, by mouse; the heading must be on screen after.
// Then sentences made H3 (a whole line, three lines, part of a line) all over the file, Undo,
// and typing in a new heading; after each, the outline must be exactly the file's headings.
group('Outline', { seconds: 420, width: 1400, host: true }, async ({ page, ok, quiet, doc, ctrl }) => {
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
    const outline = () => page.evaluate(() => [...document.querySelectorAll('#outline-list .outline-item')].map(e => e.innerText.trim()));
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
    for (const [layout0, cmd] of Object.entries(LAYOUTS)) { const layout = fileName + ", " + layout0;
        const load = async () => { await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmd); await quiet(); await openSidebar(); await settleOutline(); };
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
                await page.evaluate(() => { applyFormatting('h3'); }); await settleOutline();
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
            const pt = await goToLine(page, marker);
            if (!pt) { ok(false, layout + ', ' + name + ': "' + marker + '" not on screen'); continue; }
            await page.mouse.click(pt.x, pt.y); await quiet();
            await select(); await quiet();
            await page.evaluate(() => { applyFormatting('h3'); });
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
    }
    }
});

// Moving the caret across the edge of what is mounted, in a LARGE document, every layout
// (2026-11-22). Preview holds a window of a long file and rebuilds it as the view moves; the
// caret must survive that. From the middle of the 4,582-line large-scroll-mixed.md: Down x400,
// Up x400, PageDown x25, PageUp x25, Ctrl+Down x60 -- then a letter. The caret must still be in
// the page, the letter must land once, on the line the caret was on, and nowhere else.
group('Navigate', { seconds: 240, width: 1300, host: true }, async ({ page, ok, quiet, doc }) => {
    const TEXT = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const MOVES = [['Down x400', 'ArrowDown', 400, false], ['Up x400', 'ArrowUp', 400, false], ['PageDown x25', 'PageDown', 25, false], ['PageUp x25', 'PageUp', 25, false], ['Ctrl+Down x60', 'ArrowDown', 60, true]];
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

    for (const [layout, cmd] of Object.entries(LAYOUTS)) {
        // One PageDown: the caret keeps its place on the screen; at the end of the file it
        // goes to the end of the last line.
        {
            await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmd);
            await quiet(); await quiet();
            const at = await goToLine(page, 'Line 2400 of');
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
            await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); }, TEXT, cmd);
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
            await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); }, TEXT, cmd);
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
            await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmd);
            await quiet(); await quiet();
            const at = await goToLine(page, 'Line 2400 of');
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
            ok(added === 1 && after.indexOf('Q') >= 0 && after.replace('Q', '') === before.raw, layout + ', ' + name + ': the letter lands once, on the line the caret was on (' + added + ' added; line ' + before.mi + ' ' + JSON.stringify(after.slice(0, 30)) + ')', { before: before.raw, after });
        }
    }
    // Source: PageDown x5 from line 2400 moves the caret down with the view, on screen, as Preview.
    {
        await page.evaluate((t) => { handleCommand('view_set:mode:preview'); handleCommand('view_set:layout:scroll'); loadMarkdownContent(t); HistoryManager.resetToCurrent(); handleCommand('view_set:mode:source'); }, TEXT);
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
});

await finish();
