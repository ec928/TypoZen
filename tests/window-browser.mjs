/**
 * Around the text: dialogs, toolbar, bars, the status line, saving and recovery.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, appDir, sleep, pause } from './page-suite.mjs';
import { JSDOM } from 'jsdom';
import { readSpine, bookBlocks, readToc } from './epub-zip.mjs';
import { settled } from './settle.mjs';
import { LAYOUTS, setLayout, layoutCmd } from './layouts.mjs';

// The page runs under a Content-Security-Policy that allows no inline script, so every
// handler that used to be an onclick="" / onerror="" attribute is now wired in a module.
// This presses each of them and fails on any policy violation the page reports.
//
//   - the template has no inline <script> and no on*="" attributes
//   - sidebar tabs switch panes
//   - the table dialog: Enter inserts, Escape closes, the buttons work
//   - search results: clicking a row jumps to it; "+N more" extends the list
//   - a task checkbox toggles the Markdown
//   - a Markdown link: Ctrl+click opens it, a plain click does not
//   - an image that fails to load asks the host for its bytes
group('Only our own scripts', { width: 1400, host: true, before: () => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
        window.__csp.push(e.violatedDirective + ' ' + (e.blockedURI || '') + ' ' + (e.sample || ''));
    });
} }, async ({ page, ok: assert }) => {
    const hostMsgs = (page) => page.evaluate(() => window.__sent.filter(m =>
        !/^(stats:|typing|chapter:|save_prefs|prefs:|perf)/.test(m)));
    const clearMsgs = (page) => page.evaluate(() => { window.__sent.length = 0; });

    console.log('=== template ===');
    const html = fs.readFileSync(path.join(appDir, 'TypoZen_Template.html'), 'utf8');
    const noComments = html.replace(/<!--[\s\S]*?-->/g, '');
    assert(/http-equiv="Content-Security-Policy"/.test(html), 'declares a Content-Security-Policy');
    assert(!/<script>/i.test(noComments), 'no inline <script>');
    assert(!/\son[a-z]+\s*=\s*"/i.test(noComments), 'no inline event-handler attributes');
    assert(await page.evaluate(() => typeof window.__tzHead === 'number' && typeof window.__tzBeforeMain === 'number'),
        'start-up timing marks still set');

    console.log('\n=== sidebar tabs ===');
    for (const tab of ['search', 'marks', 'outline']) {
        await page.click('.sidebar-tab[data-tab="' + tab + '"]');
        await settled(page);
        const active = await page.evaluate(() => {
            const p = document.querySelector('.tab-pane.active'); return p ? p.id : '';
        });
        assert(active === 'tab-' + tab, 'clicking ' + tab + ' shows its pane (' + active + ')');
    }

    console.log('\n=== table dialog ===');
    await page.evaluate(() => loadMarkdownContent('Start.'));
    await page.evaluate(() => handleCommand('view_set:mode:wysiwyg'));
    await settled(page);
    await (await page.$('#editor .block')).click();
    await page.keyboard.press('End');
    const shown = () => page.evaluate(() => document.getElementById('tableModal').style.display);
    await page.evaluate(() => openTableCustomModal());
    await page.keyboard.press('Escape');
    assert(await shown() === 'none', 'Escape closes it');
    await page.evaluate(() => openTableCustomModal());
    await page.click('#tblCancel');
    assert(await shown() === 'none', 'Cancel closes it');
    await page.evaluate(() => openTableCustomModal());
    await page.click('#tblCols', { clickCount: 3 }); await page.keyboard.type('2');
    await page.keyboard.press('Enter');
    await settled(page);
    let md = await page.evaluate(() => getMarkdownContent(false));
    assert(await shown() === 'none' && /\|/.test(md), 'Enter inserts a table');
    await page.evaluate(() => loadMarkdownContent('Start.'));
    await settled(page);
    await (await page.$('#editor .block')).click();
    await page.evaluate(() => openTableCustomModal());
    await page.click('#tblInsert');
    await settled(page);
    md = await page.evaluate(() => getMarkdownContent(false));
    assert(/\|/.test(md), 'Insert Table inserts a table');

    console.log('\n=== table toolbar ===');
    // Threw "anchor is not defined" on every caret move into a cell from 0.13.15 on,
    // so the toolbar never appeared.
    await page.evaluate(() => loadMarkdownContent('Intro.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nAfter.'));
    await settled(page);
    await (await page.$('#editor .block')).click();
    await page.click('#editor td');
    await settled(page);
    await new Promise(r => setTimeout(r, 200));
    assert(await page.evaluate(() => document.getElementById('tablePop').style.display) === 'block',
        'clicking into a cell shows the table toolbar');
    await page.click('#tblPopRowBelow');
    await settled(page);
    md = await page.evaluate(() => getMarkdownContent(false));
    assert((md.match(/^\|/gm) || []).length === 4, 'its "row below" adds a row (' + JSON.stringify(md) + ')');

    await page.evaluate(() => {
        const pop = document.getElementById('tablePop');
        if (pop) pop.style.display = 'none';
        loadMarkdownContent('| Name | Qty |\n| --- | --- |\n| Apple | 3 |\n');
    });
    await settled(page);
    await (await page.$('#editor .block')).click();
    await page.click('#editor th');
    await settled(page);
    await new Promise(r => setTimeout(r, 200));
    await page.click('#tblPopRowAbove');
    await settled(page);
    md = await page.evaluate(() => getMarkdownContent(false));
    {
        const lines = md.split(/\n/).map(s => s.trim()).filter(s => s.startsWith('|'));
        assert(lines[0] === '|  |  |', 'insert row above the header makes a blank header (' + lines[0] + ')');
        assert(lines[2] === '| Name | Qty |', 'the old header becomes the first body row (' + lines[2] + ')');
    }

    console.log('\n=== search results ===');
    const many = Array.from({ length: 400 }, (_, i) => 'Line ' + i + ' has the needle in it.').join('\n\n');
    await page.evaluate((m) => loadMarkdownContent(m), many);
    await settled(page);
    await page.click('.sidebar-tab[data-tab="search"]');
    await page.evaluate(() => { runFind('needle', false, { navigate: false }); updateSearchSidebar(); });
    await sleep(2500);      // the list is drawn again when the search's own timer runs
    const before = await page.$$eval('#search-results-list .search-item[data-i]', l => l.length);
    const rows = await page.$$('#search-results-list .search-item[data-i]');
    await rows[3].click();
    await sleep(2500);
    assert(await page.evaluate(() => findState.index) === 3, 'clicking row 4 jumps to match 4');
    const more = await page.$('#search-results-list .search-more');
    if (more) {
        await more.click().catch(() => { });    // scrolling to it is enough: the rows are drawn and it goes
        await settled(page);
        const after = await page.$$eval('#search-results-list .search-item[data-i]', l => l.length);
        assert(after > before, '"+N more" shows more rows (' + before + ' -> ' + after + ')');
    } else {
        assert(false, 'expected a "+N more" row with 400 matches (rendered ' + before + ')');
    }

    console.log('\n=== task checkbox ===');
    await page.evaluate(() => loadMarkdownContent('Intro.\n\n- [ ] buy milk'));
    await settled(page);
    await (await page.$('#editor .block')).click();
    await settled(page);
    await page.click('#editor .task-checkbox');
    await settled(page);
    md = await page.evaluate(() => getMarkdownContent(false));
    assert(/- \[x\] buy milk/.test(md), 'clicking the box checks it in the Markdown (' + JSON.stringify(md) + ')');

    console.log('\n=== links ===');
    await page.evaluate(() => loadMarkdownContent('First.\n\nSee [the other note](other.md) here.'));
    await settled(page);
    await (await page.$('#editor .block')).click();
    await settled(page);
    const a = await page.$('#editor a[href="other.md"]');
    await clearMsgs(page);
    await page.keyboard.down('Control'); await a.click(); await page.keyboard.up('Control');
    await settled(page);
    assert((await hostMsgs(page)).includes('open_doc:other.md'), 'Ctrl+click opens the linked note');
    await clearMsgs(page);
    const a2 = await page.$('#editor a[href="other.md"]');
    if (a2) { await a2.click(); await settled(page); }
    assert(!(await hostMsgs(page)).some(m => m.startsWith('open_')), 'a plain click does not');

    console.log('\n=== image fallback ===');
    await clearMsgs(page);
    await page.evaluate(() => loadMarkdownContent('Text.\n\n![pic](missing-picture.png)\n\nMore.'));
    await (await page.$('#editor .block')).click();
    await new Promise(r => setTimeout(r, 1500));
    const req = (await hostMsgs(page)).filter(m => m.startsWith('image_data_req:'));
    assert(req.some(m => m.indexOf('missing-picture.png') >= 0), 'a failed image asks the host for its bytes (' + JSON.stringify(req) + ')');

    console.log('\n=== policy ===');
    const csp = await page.evaluate(() => window.__csp);
    assert(csp.length === 0, 'no Content-Security-Policy violations (' + JSON.stringify(csp.slice(0, 5)) + ')');
});

// A modal keeps its own wheel, even in Pages mode.
//
// The page-turn handler is capture-phase and calls preventDefault, so in Pages mode it
// claimed every wheel event on the window. The sidebar was excused; the modals were not,
// so About and Syntax & Shortcuts could not be scrolled with the wheel at all -- the page
// turned behind them instead. From the outside that looks like a focus bug, which is what
// makes it hard to place.
//
// The assertion is on defaultPrevented rather than on scrollTop: a synthetic wheel event
// does not perform the browser's default scroll, so watching the panel move would report
// failure against a working build. Whether the handler CLAIMS the event is exactly the
// behaviour in question.
group('The wheel over a dialog', {}, async ({ page, info, ok: assert }) => {
    const tpl = path.join(appDir, 'TypoZen_Template.html').split(path.sep).join('/');
    await page.evaluate(() => loadMarkdownContent('# One\n\nalpha\n\n# Two\n\nbeta\n'));
    await sleep(600);

    // Pages mode is the state that arms the page-turn handler. Without it the handler
    // returns early and this suite would pass on a broken build.
    await page.evaluate(() => { state.pageAdvance = true; });
    const armed = await page.evaluate(() => !!state.pageAdvance);
    assert(armed, 'control: the page-turn wheel handler is armed');

    const wheelOver = (selector) => page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return { missing: true };
        const ev = new WheelEvent('wheel', {
            deltaY: 120, bubbles: true, cancelable: true, composed: true
        });
        el.dispatchEvent(ev);
        return { prevented: ev.defaultPrevented };
    }, selector);

    // The editor: the handler SHOULD claim this one and turn the page.
    const onEditor = await wheelOver('#editor');
    info('over #editor: ' + JSON.stringify(onEditor));
    assert(onEditor.prevented === true,
        'control: over the document the wheel still turns the page');

    // Every overlay that can scroll its own body.
    for (const id of ['aboutModal', 'helpModal']) {
        await page.evaluate((m) => {
            const el = document.getElementById(m);
            if (el) { el.hidden = false; el.style.display = 'flex'; }
        }, id);
        await sleep(150);
        const res = await wheelOver('#' + id + ' .tz-help-panel');
        info('over #' + id + ': ' + JSON.stringify(res));
        assert(!res.missing, id + ' has a panel to scroll');
        assert(res.prevented === false,
            id + ' keeps its own wheel instead of turning the page behind it');
        await page.evaluate((m) => {
            const el = document.getElementById(m);
            if (el) { el.hidden = true; el.style.display = ''; }
        }, id);
    }

    // The sidebar was already excused; it must stay that way.
    const onSidebar = await wheelOver('#sidebar');
    info('over #sidebar: ' + JSON.stringify(onSidebar));
    assert(onSidebar.prevented === false, 'the sidebar still keeps its own wheel');
});

// The selection bar sits above the selected words, over text already read, unless there is
// no room above for it and a Look Up answer; then below (2026-12-06). It used to go above
// only in the lower half of the window, so in the upper half it covered the next lines.
// Whichever side, it never covers the selected line itself.
//
// Large document, two pages first, then 1-column; words selected by dragging across them.
group('Where the selection toolbar goes', { width: 1280, height: 800 }, async ({ page, ok: assert }) => {
    const LARGE = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');

    let outlineGlides = 0;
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

    for (const [name, cmd] of Object.entries(LAYOUTS)) {
        console.log('\n##### ' + name + ', large document #####');
        await page.evaluate((c) => { handleCommand('view_set:mode:preview'); handleCommand(c); }, cmd);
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
});

// Reading comfort and the chrome that gets out of the way, in a real browser.
//
// Four things ship together here and only Chrome can judge any of them, because every one
// is a question about painted pixels:
//
//   line spacing        four presets on --lh, and the claim that they reach a book's text
//                       as well as a Markdown file's
//   paragraph spacing   four presets on --para, likewise
//   scrubber            hidden and shown by command, against an element whose display is
//                       rewritten on every page turn
//   staying put         a spacing change moves every page boundary in the document; the
//                       reader must still be looking at the paragraph they were reading
//
// The book is the point of the first two. A publisher's own line-height is stripped when
// their stylesheet is applied, which is what leaves the app's value in charge -- that is
// the mechanism the whole feature rests on, and a Markdown fixture cannot test it because
// there is no publisher stylesheet to lose to.
//
// Measured as the distance between the tops of consecutive line boxes, taken from a Range
// over the text node itself. Not computed style, which reports what CSS was asked for
// rather than what was drawn, and not the element's own height, which is the paragraph
// rather than the line.
group('Bars while reading', { width: 1280 }, async ({ page, info, ok: assert }) => {
    // The presets the View menu offers, and the defaults they are centred on.
    const LINE = [1.2, 1.4, 1.6, 1.8];
    const PARA = [1, 3, 7, 12];
    const LINE_DEFAULT = 1.4;
    const PARA_DEFAULT = 3;

    /**
     * Median gap between the tops of consecutive line boxes, across every paragraph long
     * enough to have several.
     *
     * Median rather than mean because a paragraph's last line, a heading in the middle of the
     * sample, or a block that happens to straddle a column boundary all contribute one wrong
     * number each, and the mean carries them.
     */
    function measureLeading() {
        const ed = document.getElementById('editor');
        const gaps = [];
        const blocks = Array.prototype.slice.call(ed.querySelectorAll('.block'));
        for (const b of blocks) {
            // Down to the element that owns the text, not the container around it: a book
            // block is a div wrapping the publisher's own <p>, and the wrapper's box says
            // nothing about how the lines inside it are set.
            const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT, null);
            let node;
            while ((node = walker.nextNode())) {
                if (!node.nodeValue || node.nodeValue.trim().length < 200) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                const rects = Array.prototype.slice.call(range.getClientRects())
                    .filter(r => r.width > 1 && r.height > 1);
                if (rects.length < 3) continue;
                for (let i = 1; i < rects.length; i++) {
                    // Same column only. A wrap into the next column is a jump of a page width
                    // sideways and a whole page height back up, which is not leading.
                    if (Math.abs(rects[i].left - rects[i - 1].left) > 40) continue;
                    const d = rects[i].top - rects[i - 1].top;
                    if (d > 2 && d < 200) gaps.push(d);
                }
            }
        }
        if (!gaps.length) return null;
        gaps.sort((a, b) => a - b);
        return gaps[Math.floor(gaps.length / 2)];
    }

    /** Median vertical gap between the painted bottom of one block and the top of the next. */
    function measureParaGap() {
        const ed = document.getElementById('editor');
        const blocks = Array.prototype.slice.call(ed.querySelectorAll('.block'));
        const gaps = [];
        for (let i = 1; i < blocks.length; i++) {
            const a = blocks[i - 1].getBoundingClientRect();
            const b = blocks[i].getBoundingClientRect();
            if (a.height < 2 || b.height < 2) continue;
            if (Math.abs(a.left - b.left) > 2) continue;  // different column
            const d = b.top - a.bottom;
            if (d >= -1 && d < 200) gaps.push(d);
        }
        if (!gaps.length) return null;
        gaps.sort((x, y) => x - y);
        return gaps[Math.floor(gaps.length / 2)];
    }

    /**
     * Model indices of every block with pixels inside the visible page.
     *
     * The editor is the host in both column counts, because in paginated mode it is the page
     * viewport -- it is the element that clips, and the one that scrolls sideways from page to
     * page. Measuring 1 column against main-container instead counted every block whose rows
     * happened to fall in the same vertical band, including the ones sitting a page or two to
     * the right, and reported forty-three blocks on a page that holds thirteen.
     */
    function visibleBlocks() {
        const ed = document.getElementById('editor');
        const host = ed.getBoundingClientRect();
        const vis = [];
        ed.querySelectorAll('.block').forEach(b => {
            const r = b.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) return;
            if (r.bottom <= host.top + 1 || r.top >= host.bottom - 1) return;
            if (r.right <= host.left + 1 || r.left >= host.right - 1) return;
            const mi = DocumentModel.modelIndexOfEl(b);
            if (mi >= 0) vis.push(mi);
        });
        vis.sort((a, b) => a - b);
        return vis;
    }

    const books = fs.readdirSync(here)
        .filter(f => f.toLowerCase().endsWith('.epub')).sort();
    if (!books.length) {
        console.log('  --   no .epub in tests/, nothing to verify.');
        console.log('READING CHROME SKIPPED');
        return;
    }
    await page.evaluate(measureLeading);   // hoist the helpers into the page
    const bookFile = books.find(b => /matter/i.test(b)) || books[0];
    console.log('=== ' + bookFile + ' ===');
    const dom = new JSDOM('');
    const spine = readSpine(path.join(here, bookFile));
    const { blocks, docStart } = bookBlocks(spine, dom);
    const toc = readToc(spine, docStart, dom);
    await page.evaluate((bs, tc) => DocumentModel.fromBookBlocks(bs, tc), blocks, toc);
    await settled(page);
    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settled(page);
    await setLayout(page, 'page');
    await settled(page);

    // ---- line spacing ----
    console.log('\n--- line spacing reaches the book ---');
    const leading = [];
    for (const v of LINE) {
        await page.evaluate((x) => handleCommand('view_profile:' + JSON.stringify({ lh: +x })), v);
        await settled(page);
        const px = await page.evaluate(measureLeading);
        leading.push(px);
        info('preset ' + v.toFixed(1) + ' -> ' + (px == null ? 'nothing measurable' : px.toFixed(2) + 'px between line tops'));
    }
    assert(leading.every(x => x != null && x > 4), 'every preset paints measurable lines');

    if (leading.every(x => x != null)) {
        let rising = true;
        for (let i = 1; i < leading.length; i++) if (!(leading[i] > leading[i - 1] + 0.5)) rising = false;
        assert(rising, 'each preset sets its lines further apart than the one below it');

        // The presets are ratios of a font size the theme owns, so the painted gaps
        // should sit in the same ratios. Loose over Normal is 1.8/1.4 = 1.29.
        const want = LINE[3] / LINE[1];
        const got = leading[3] / leading[1];
        assert(Math.abs(got - want) < 0.06,
            'the painted leading tracks the preset ratio (asked ' + want.toFixed(3) +
            ', drew ' + got.toFixed(3) + ')');
    }

    // Back to the default, and check that is what the stylesheet already shipped --
    // "take the current defaults as the defaults" is only true if Normal changes
    // nothing at all.
    await page.evaluate(() => handleCommand('view_profile:{"lh":999}'));
    await settled(page);
    assert(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--lh').trim() !== '999'),
        'a preset outside the sane range is refused rather than applied');
    await page.evaluate((v) => handleCommand('view_profile:' + JSON.stringify({ lh: +v })), LINE_DEFAULT);
    await settled(page);
    const atDefault = await page.evaluate(measureLeading);
    assert(atDefault != null && Math.abs(atDefault - leading[1]) < 0.51,
        'Normal is the value the stylesheet already used (' + atDefault.toFixed(2) + 'px)');

    // ---- paragraph spacing ----
    console.log('\n--- paragraph spacing ---');
    const gaps = [];
    for (const v of PARA) {
        await page.evaluate((x) => handleCommand('view_profile:' + JSON.stringify({ para: +x })), v);
        await settled(page);
        const px = await page.evaluate(measureParaGap);
        gaps.push(px);
        info('preset ' + v + 'px -> ' + (px == null ? 'nothing measurable' : px.toFixed(2) + 'px between blocks'));
    }
    assert(gaps.every(x => x != null), 'every preset leaves a measurable gap');
    if (gaps.every(x => x != null)) {
        let rising = true;
        for (let i = 1; i < gaps.length; i++) if (!(gaps[i] > gaps[i - 1] + 0.5)) rising = false;
        assert(rising, 'each preset opens the paragraphs further than the one below it');

        // Absolute pixels, so the step between two presets should be exactly the step
        // between the values asked for. A book's own paragraph margins sit underneath
        // and add a constant, which subtracting one preset from another removes.
        const wantStep = PARA[3] - PARA[0];
        const gotStep = gaps[3] - gaps[0];
        assert(Math.abs(gotStep - wantStep) < 1.5,
            'the gap grows by exactly what was asked (' + wantStep + 'px asked, ' +
            gotStep.toFixed(2) + 'px drawn)');
    }
    await page.evaluate((v) => handleCommand('view_profile:' + JSON.stringify({ para: +v })), PARA_DEFAULT);
    await settled(page);
    const gapDefault = await page.evaluate(measureParaGap);
    assert(gapDefault != null && Math.abs(gapDefault - gaps[1]) < 0.51,
        'Normal is the gap the stylesheet already used (' + gapDefault.toFixed(2) + 'px)');

    // ---- the reader stays where they were ----
    //
    // This is the part that is easy to ship broken. Taller lines mean fewer per page,
    // so every page boundary in the book moves and the page number the reader was on
    // now holds different text. Turning the leading up must not throw them forward
    // hundreds of pages.
    // Judged in pages, not in exact blocks. The two layouts break the text in
    // different places, so demanding the identical set of blocks would be inventing a
    // requirement -- the same reasoning pages-browser gives for its own
    // criterion. "Within a page" is the real thing: a reader who reaches for the menu
    // and comes back a paragraph off has lost nothing, and one thrown to the front of
    // the book has lost their place entirely. The stale-anchor bug this caught landed
    // 2600 blocks out, which is about sixty pages.
    console.log('\n--- a spacing change does not lose the reader ---');
    for (const cols of [1, 2]) {
        await setLayout(page, cols === 2 ? 'pages' : 'page');
        await settled(page);

        // Seek only once the page map has actually counted.
        //
        // settled() waits for the geometry to stop moving, which is not the same
        // thing: the view can be perfectly still while PageMap.count() is still the
        // seed estimate for a single range. Straight after a column switch that count
        // can be tiny, and goto(0.6 * 1) is goto(0) -- which drops the reader at the
        // front of the book and fails the guard below for a reason that has nothing
        // to do with line spacing, the very thing this section is testing.
        //
        // Seen once in a full-gate run and not reproducible in isolation across three
        // attempts, which is what a load-sensitive race looks like from the outside.
        // A flaky gate is worse than a slow one here: this suite blocks the build.
        await page.waitForFunction(
            () => typeof PageMap !== 'undefined'
                && typeof PageMap.count === 'function'
                && PageMap.count() > 10,
            { timeout: 20000, polling: 150 });
        const pageCount = await page.evaluate(() => PageMap.count());

        // One seek, and it is expected to land.
        //
        // This used to retry, because it lost the race about one run in three: the map
        // was ready -- 384 pages -- and the view still ended at block 0. The cause was
        // in the product, not here. PageGeometry.go read _stride raw where every other
        // caller uses the guarded accessor, so during a column switch, when the multicol
        // has been asked for but not applied, the stride measured 0, the seek went to
        // `i * 0` and it returned true. go() now refuses instead of seeking to zero, and
        // goto retries on a false, so the retry that used to live here is gone -- if this
        // fails again, something real has broken rather than the suite being unlucky.
        const seekReported = await page.evaluate(
            () => PageMap.goto(Math.floor(PageMap.count() * 0.6)));
        await settled(page);
        const before = await page.evaluate(visibleBlocks);
        const perPage = before.length;
        assert(seekReported !== false, cols + '-col: the seek reports that it happened');
        // Guard against the check passing for the wrong reason. An earlier version of
        // the deferred correction dragged the view back to the front of the book while
        // the previous iteration was still settling, so "before" and "after" agreed at
        // block 0 and every assertion below was satisfied by a reader who had been
        // thrown out of the book entirely.
        assert(before.length > 0 && before[0] > 100,
            cols + '-col: the reader really is inside the book before the change (block ' +
            (before[0] === undefined ? 'none' : before[0]) +
            ', seeking 60% of ' + pageCount + ' pages)');
        await page.evaluate(() => handleCommand('view_profile:{"lh":2}'));
        await settled(page);
        // applySpacing's settle chain keeps correcting for ~1.5 s; settled() can return
        // inside it under the full gate's load, and the read then catches a mid-course
        // view (failed in the gate, passed alone, 2026-09-29). Wait it out.
        await sleep(1800);
        const after = await page.evaluate(visibleBlocks);
        // Distance from the text that was on screen to the nearest text now on screen.
        let drift = Infinity;
        for (const x of before) for (const y of after) drift = Math.min(drift, Math.abs(x - y));
        const pages = drift / Math.max(1, perPage);
        info(cols + '-col: was showing blocks ' + before[0] + '..' + before[before.length - 1] +
            ', now showing ' + after[0] + '..' + after[after.length - 1] +
            ' — ' + drift + ' blocks away, about ' + pages.toFixed(2) + ' of a page');
        assert(pages <= 1.0,
            cols + '-col: the reader lands within a page of the text they were reading');
        await page.evaluate((v) => handleCommand('view_profile:' + JSON.stringify({ lh: +v })), LINE_DEFAULT);
        await settled(page);
    }

    // ---- the scrubber ----
    //
    // Its display is rewritten on every page turn by updatePageScrubber, so hiding it
    // has to survive one. Turning a page is the test, not an implementation detail.
    console.log('\n--- the scrubber hides and comes back ---');
    const shown = () => {
        const el = document.getElementById('page-scrubber');
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return getComputedStyle(el).display !== 'none' && r.width > 0 && r.height > 0;
    };
    await page.evaluate(() => handleCommand('scrubber_on'));
    await settled(page);
    assert(await page.evaluate(shown), 'the scrubber is on screen to begin with');

    await page.evaluate(() => handleCommand('scrubber_off'));
    await settled(page);
    assert(!(await page.evaluate(shown)), 'scrubber_off takes it off screen');
    await page.evaluate(() => PageMap.step(1));
    await settled(page);
    assert(!(await page.evaluate(shown)), 'and it stays off through a page turn');

    await page.evaluate(() => handleCommand('scrubber_on'));
    await settled(page);
    assert(await page.evaluate(shown), 'scrubber_on brings it back');
});

// The line number in the status bar, in every Preview layout of a long document: the shaded
// line while it is on screen, with or without the keyboard in the page; the line at the top of
// the view once it is not (Ed, 2026-12-26: "Ln 6" on page 8, "Ln 1" with line 8 shaded).
// And a page's room: a margin above the text, the page number clear of the fullest page.
for (const layout of ['pages', 'page', 'scroll']) group('The status line, ' + layout, { height: 760, host: true }, async ({ page, ok }) => {
    const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');
    const name = layout + ': ';
    await page.evaluate((md, c) => {
        handleCommand('view_set:mode:preview');
        loadMarkdownContent(md);
        handleCommand(c);
    }, md, layoutCmd(layout));
    await sleep(1500);
    const now = async () => {
        await sleep(900);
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
    for (let i = 0; i < 6; i++) { await page.mouse.wheel({ deltaY: 400 }); await sleep(160); }
    const away = await now();
    ok(away.top > clicked.cursor && away.says === away.top, name + 'moved away: the line at the top', away);
    for (let i = 0; i < 12; i++) { await page.mouse.wheel({ deltaY: -400 }); await sleep(120); }
    const back = await now();
    ok(back.says === clicked.cursor, name + 'and back: the cursor\'s line again', back);

    if (layout !== 'scroll') {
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
        await page.evaluate(() => handleCommand('view_set:mode:reader')); await sleep(700);
        const reader = await head();
        await page.evaluate(() => handleCommand('view_set:mode:preview')); await sleep(700);
        ok(preview === 11 && reader === 11 && await head() === 11, name + 'the same margin in Reader', [preview, reader]);
    }
});

// File > Save confirmation on the page.
//
// The host sends save_noted only for an explicit save (the menu or Ctrl+S).
// Autosave does not. This page has no WPF status bar, so the test is the note
// that stands in when that bar is hidden: it names the file, and it does not
// move the caret or change the text.
group('The note about saving', {}, async ({ page, ok: assert }) => {
    await page.waitForFunction(() => typeof handleSaveNoted === 'function' && typeof setCaretAtOffset === 'function', { timeout: 15000 });

    const shown = await page.evaluate(() => {
        loadMarkdownContent('Hello world here.\n\nSecond paragraph stays.\n');
        const block = document.querySelector('#editor .block');
        editor.focus();
        setCaretAtOffset(block, 6);
        const beforeMd = getMarkdownContent(false);
        const scroll = editor.scrollTop;
        const ignored = handleSaveNoted('not-a-save');
        const absent = !document.getElementById('saveNote');
        handleSaveNoted('save_noted:' + encodeURIComponent('My Notes.md'));
        const el = document.getElementById('saveNote');
        const sel = getSelection();
        const pre = document.createRange();
        pre.selectNodeContents(block);
        pre.setEnd(sel.anchorNode, sel.anchorOffset);
        const cs = el ? getComputedStyle(el) : null;
        return {
            ignored,
            absent,
            text: el ? el.textContent : '',
            hidden: el ? el.hidden : true,
            inEditor: !!(el && editor.contains(el)),
            active: document.activeElement && document.activeElement.id,
            off: pre.toString().length,
            md: getMarkdownContent(false) === beforeMd,
            scroll: editor.scrollTop === scroll,
            pe: cs ? cs.pointerEvents : ''
        };
    });
    assert(shown.ignored === false && shown.absent, 'anything other than save_noted does not add a note');
    assert(shown.text === 'Saved \u00b7 My Notes.md' && shown.hidden === false,
        'the note names the file  (' + shown.text + ')');
    assert(!shown.inEditor, 'the note is not part of the document');
    assert(shown.active === 'editor' && shown.off === 6, 'the caret stays where it was  (off ' + shown.off + ', ' + shown.active + ')');
    assert(shown.md && shown.scroll, 'the text and the scroll position stay put');
    assert(shown.pe === 'none', 'the note does not take clicks');

    const again = await page.evaluate(() => {
        handleSaveNoted('save_noted:' + encodeURIComponent(''));
        const el = document.getElementById('saveNote');
        return { text: el ? el.textContent : '', count: document.querySelectorAll('#saveNote').length };
    });
    assert(again.text === 'Saved' && again.count === 1, 'a save with no name says Saved, once  (' + again.text + ')');
});

// The empty-tab hint belongs to an empty tab, and to nothing else.
//
// The empty-tab hint ("Start typing. Right-click to format; F1 ...") is an ::after on
// #editor-wrapper.scratch-empty. syncScratchEmpty() sets that class, and it already
// declines to set it on a book -- but nothing on the book path called it again. Open an
// epub into a new (empty) tab and the class added while the tab was blank stayed exactly
// where it was, painting the hint over page 1 of a 750-page novel.
//
// Reported against 0.2.38 with Dune open: 205,187 words on screen, and the hint on top
// of them.
//
// The assertion is on the CLASS rather than on the rendered text, because the sentence
// lives in a CSS pseudo-element that getComputedStyle can report but innerText cannot --
// and the class is what the rule keys off, so it is the thing that is actually wrong.
group('The hint on a blank page', {}, async ({ page, info, ok: assert }) => {
    const tpl = path.join(appDir, 'TypoZen_Template.html').split(path.sep).join('/');
    await page.waitForFunction(() => typeof loadMarkdownContent === 'function', { timeout: 15000 });

    const hinted = () => page.evaluate(() =>
        document.getElementById('editor-wrapper').classList.contains('scratch-empty'));

    // 1. A genuinely empty tab SHOULD carry the hint. Without this the rest proves
    //    nothing: a class that is never set is trivially never set wrongly.
    await page.evaluate(() => loadMarkdownContent('', { replaceBook: true }));
    await sleep(500);
    assert(await hinted() === true,
        'control: an empty tab shows the hint, which is what it is for');

    // 2. Typing into it clears the hint.
    await page.evaluate(() => loadMarkdownContent('# Real content\n\nA sentence.\n'));
    await sleep(500);
    assert(await hinted() === false, 'a document with content does not show the hint');

    // 3. Back to empty, so the book opens into a tab that is CURRENTLY hinted -- which is
    //    the reported situation: File > New, then open a book into it.
    await page.evaluate(() => loadMarkdownContent('', { replaceBook: true }));
    await sleep(400);
    assert(await hinted() === true, 'control: the tab is hinted again before the book opens');

    // 4. The model becomes a book. This is the real function the epub loader calls
    //    (06-render-epub.js: DocumentModel.fromBookBlocks(split.blocks, toc)).
    const blocks = await page.evaluate(() => {
        const chapters = [];
        for (let i = 0; i < 40; i++) {
            chapters.push('<p>Page ' + (i + 1) + ' of a book that is plainly not empty.</p>');
        }
        DocumentModel.fromBookBlocks(chapters, [{ title: 'Chapter One', blockIndex: 0 }]);
        return { n: DocumentModel.blocks.length, kind: DocumentModel.kind };
    });
    info('model: ' + blocks.n + ' blocks, kind ' + blocks.kind);
    assert(blocks.kind === 'epub' && blocks.n === 40,
        'control: the model really is a book with content in it');

    assert(await hinted() === false,
        'the hint is gone once the tab holds a book');
});

// Crash recovery, the page's half (0.30.3): what the page tells the host about unsaved text.
// The host's half, and the text coming back, is crash-recovery-app.mjs.
//
// Headless, the real page, a long document (tests/large-scroll-mixed.md) in the hardest layout
// first, and real keys:
//   one copy after typing pauses, none per keystroke or for moving the caret, exactly the text
//   a save would write; "clean" once undone or saved; typing that never pauses is still copied;
//   each message carries the number of the document it is about.
// And the defect found on the way: an unsaved text over 96 KB, loaded back into the page, came
// back marked saved, so closing its tab asked nothing.
// As the host sends it: \n line ends, no blank lines at the end.
const BODY = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
const slowFile = async (url, res) => {
    if (url.pathname !== '/body') return false;
    if (url.searchParams.has('slow')) await pause(800);
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(BODY);
    return true;
};
group('The recovery copy', { height: 850, serve: slowFile, before: () => {
    window.__rec = []; window.__stats = ''; const on = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = {
        postMessage(m) {
            if (typeof m !== 'string') return;
            if (m.startsWith('recovery_')) window.__rec.push(m);
            if (m.startsWith('stats:')) window.__stats = m;
        },
        addEventListener(k, f) { if (k === 'message') on.push(f); }
    };
    window.__host = (m) => on.forEach(f => f({ data: m }));
} }, async ({ page, base, ok: assert }) => {
    await page.waitForFunction(() => typeof noteRecoveryCopy === 'function' && typeof handleCommand === 'function', { timeout: 15000 });
    const host = (...m) => page.evaluate((a) => a.forEach(x => window.__host(x)), m);
    const reset = () => page.evaluate(() => { window.__rec = []; });
    // [kind, gen, text], whole
    const rec = async () => (await page.evaluate(() => window.__rec)).map(m => {
        if (m.startsWith('recovery_clean:')) return ['clean', m.slice(15)];
        const bar = m.indexOf('|'); return ['text', m.slice(14, bar), m.slice(bar + 1)];
    });
    const kinds = (r) => r.map(x => x[0] + ':' + x[1]).join(' ');
    const dirty = () => page.evaluate(() => window.__stats.split(',')[3] === 'true');
    const text = () => page.evaluate(() => getMarkdownContent(false));

    console.log('=== a long unsaved text loaded back into the page is still unsaved ===');
    await host('doc_gen:11', 'fetch_and_load:' + base + 'body|dirty=1');
    await sleep(3500);
    let r = await rec();
    assert(await dirty(), 'it shows as unsaved');
    assert(r.length && r[r.length - 1][1] === '11' && r[r.length - 1][2] === BODY, 'and its text is copied whole (' + kinds(r) + ')');
    await reset();
    await host('doc_gen:12', 'fetch_and_load:' + base + 'body');
    await sleep(3000);
    r = await rec();
    assert(!await dirty() && kinds(r) === 'clean:12', 'opened from disk, it is saved, and says so once (' + kinds(r) + ')');
    await reset();
    await host('doc_gen:13', 'fetch_and_load:' + base + 'body?slow|dirty=1');
    await sleep(100);
    await host('doc_gen:14', 'load_content:# Second\n\nsmall');
    await sleep(3200);
    r = await rec();
    assert(await text() === '# Second\n\nsmall' && kinds(r) === 'clean:14', 'overtaken by another document, it does not land on that one (' + kinds(r) + ')');
    await reset();
    await host('doc_gen:15', 'load_content:# Small\n\ntext', 'mark_dirty');
    await sleep(2800);
    r = await rec();
    assert(kinds(r) === 'text:15', 'a short unsaved text is never called clean on its way in (' + kinds(r) + ')');

    let gen = 20;
    for (const [label, cmds] of [
        ['two pages', ['view_set:mode:preview', layoutCmd('pages')]],
        ['one column, scrolling', ['view_set:mode:preview', layoutCmd('scroll')]],
        ['Source', ['view_set:mode:source']]]) {
        console.log('\n=== typing in the long document: ' + label + ' ===');
        gen++;
        await host('doc_gen:' + gen, 'fetch_and_load:' + base + 'body');
        await sleep(1200);
        for (const c of cmds) { await page.evaluate((x) => handleCommand(x), c); await sleep(300); }
        await sleep(700);
        const at = async () => page.evaluate(() => {
            if (state.mode === 'source') {
                sourceEditor.focus();
                const p = sourceEditor.value.indexOf('row 1796') + 8;
                sourceEditor.setSelectionRange(p, p);
                return true;
            }
            const el = [...document.querySelectorAll('#editor .block')].find(b => /row 1796$/.test(b.innerText.trim()));
            if (!el) { goToModelBlock(1500); return false; }
            focusBlock(el, el.innerText.length);
            return true;
        });
        let there = false;
        for (let i = 0; i < 12 && !there; i++) { there = await at(); if (!there) await pause(500); }
        assert(there, 'caret at line 1796');
        await sleep(700); await reset();
        await page.keyboard.type(' typed here', { delay: 60 });
        r = await rec();
        assert(r.length === 0, 'nothing is sent while typing');
        await sleep(3000);
        r = await rec();
        const want = BODY.replace('row 1796\n', 'row 1796 typed here\n');
        assert(kinds(r) === 'text:' + gen && r[0][2] === want, 'one copy after the pause, exactly the document with those words (' + kinds(r) + ')');
        await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
        await sleep(2600);
        assert((await rec()).length === 1, 'moving the caret sends nothing');
        if (label === 'one column, scrolling') {
            await host('save_success');
        } else {
            for (let i = 0; i < 25 && await text() !== BODY; i++) {
                await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control');
                await sleep(40);
            }
            assert(await text() === BODY, 'undone back to the file');
        }
        await sleep(1800);
        r = await rec();
        assert(r[r.length - 1][0] === 'clean' && r[r.length - 1][1] === String(gen), 'then the copy is let go (' + kinds(r) + ')');
    }

    console.log('\n=== typing that never pauses, and what it costs ===');
    const o = await page.evaluate(() => {
        const now = Date.now, st = window.setTimeout, ct = window.clearTimeout;
        let clock = 0, q = [], id = 1; const fired = [];
        const run = (to) => {
            for (;;) {
                q.sort((a, b) => a.at - b.at);
                if (!q.length || q[0].at > to) break;
                const j = q.shift(); clock = j.at; const n = window.__rec.length; j.f();
                if (window.__rec.length > n) fired.push(clock / 1000);
            }
            clock = to;
        };
        Date.now = () => 1e12 + clock;
        window.setTimeout = (f, ms) => { q.push({ id, at: clock + ms, f }); return id++; };
        window.clearTimeout = (i) => { q = q.filter(x => x.id !== i); };
        try {
            recoveryDocumentLoaded();
            for (let s = 0; s < 65; s++) { noteRecoveryCopy('k' + s, true); run(clock + 1000); }
        } finally { Date.now = now; window.setTimeout = st; window.clearTimeout = ct; }
        const a = 'x'.repeat(4999999); recoveryDocumentLoaded(); noteRecoveryCopy(a + 'a', true);
        const t = performance.now();
        for (let i = 0; i < 20; i++) noteRecoveryCopy(a + String.fromCharCode(98 + i), true);
        const ms = (performance.now() - t) / 20;
        recoveryDocumentLoaded();
        return { fired, ms };
    });
    assert(o.fired.join() === '30,60', 'a copy every 30 s (' + o.fired.join() + ')');
    console.log('  ..   ' + o.ms.toFixed(2) + ' ms for 5 MB of text');
    assert(o.ms < 25, 'keeping note of 5 MB of text costs less than a frame or two');
});

await finish();
