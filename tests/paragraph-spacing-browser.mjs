/**
 * Paragraph Spacing in a document: 1, 1.3, 1.6 and 2 lines, and the reader stays put.
 *
 * Between two Markdown paragraphs stands an empty line, itself a line tall, so until 0.33.5
 * Tight and Normal looked the same (Ed, 2026-12-24). That line now makes up the space asked for,
 * at every line spacing. Measured here as the space between
 * the last line of one paragraph and the first line of the next, in Preview and Source, in a
 * file long enough that only part of it is mounted. A change of spacing or text size also moved
 * the text being read: ten paragraphs in one column, a page at a time in two. Books: reading-chrome-browser.mjs.
 *
 *   node tests/paragraph-spacing-browser.mjs
 */
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import puppeteer from 'puppeteer';
import { settled } from './settle.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const STEPS = [1, 3, 7, 12];   // ParaSpacingPresets, TypoZen_App.cs
const LINES = [1, 1.3, 1.6, 2];
let passed = 0, failed = 0;
const ok = (c, m, got) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m + '  ' + JSON.stringify(got)); } };

/** Median space between neighbouring paragraphs, their empty line included, in line heights. */
function gapInLines(selector) {
    const els = [...document.querySelectorAll(selector)], out = [];
    let line = 0;
    const lines = el => {   // the text's own line boxes; a range over elements adds their boxes too
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange(), all = [];
        for (let n; (n = w.nextNode());) { r.selectNodeContents(n); all.push(...r.getClientRects()); }
        return all.filter(x => x.width > 1 && x.height > 4);
    };
    const full = els.filter(e => e.textContent.trim().length > 40);
    for (let i = 1; i < full.length; i++) {
        const a = lines(full[i - 1]), b = lines(full[i]);
        if (a.length < 2 || !b.length) continue;
        line = line || a[1].top - a[0].top;
        const d = b[0].top - a[a.length - 1].top - line;
        if (d > 0 && d < 8 * line) out.push(d / line);   // not across a column
    }
    out.sort((x, y) => x - y);
    return out.length ? +out[out.length >> 1].toFixed(2) : null;
}

const text = Array.from({ length: 1300 }, (_, i) => 'Paragraph ' + i + ' ' + 'the quick brown fox jumps over the lazy dog and seven wizards. '.repeat(6)).join('\n\n');
// A browser each: a tab behind another is paused, and never makes the jump it is asked for.
async function open(cmds, md) {
    const browser = await puppeteer.launch({ headless: 'new' });
    const page = await browser.newPage();
    await page.setViewport({ width: 1400, height: 900 });
    page.on('pageerror', e => { failed++; console.error('  FAIL page threw: ' + e.message); });
    await page.goto(pathToFileURL(path.join(here, '..', 'TypoZen_Template.html')).href, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function');
    await page.evaluate(t => loadMarkdownContent(t), md);
    for (const c of cmds) { await page.evaluate(x => handleCommand(x), c); await settled(page); }
    return page;
}
const set = async (page, v) => { await page.evaluate(x => handleCommand('view_profile:' + JSON.stringify({ para: +x })), v); await settled(page); };

async function layout(name, cmds, selector) {
    const page = await open(cmds, text);
    const source = selector.includes('cm-line');
    if (!source) { await page.evaluate(() => goToModelBlock(1300)); await settled(page); }
    for (const lh of [1.2, 1.4, 1.8]) {
        await page.evaluate(x => handleCommand('view_profile:' + JSON.stringify({ lh: +x })), lh);
        const gaps = [];
        for (const v of STEPS) { await set(page, v); gaps.push(await page.evaluate(gapInLines, selector)); }
        ok(gaps.every((g, i) => g != null && Math.abs(g - LINES[i]) < 0.04), name + ', line spacing ' + lh + ': ' + gaps.join(' / ') + ' lines', gaps);
    }
    await page.browser().close();
}

/** The text at the top of the view must still be there after a change of spacing or size. */
async function staysPut(name, cmds, roundTrip) {
    const page = await open(cmds, text);
    await page.evaluate(() => goToModelBlock(1300)); await settled(page);
    if (roundTrip) for (const m of ['source', 'wysiwyg']) { await page.evaluate(x => handleCommand('view_set:mode:' + x), m); await settled(page); }
    const paged = await page.evaluate(() => isPaginatedLayout());
    const rest = () => paged ? new Promise(r => setTimeout(r, 700)) : null;   // the jump looks again for 400 ms
    await rest();
    // The first paragraph in view, or paragraph `at` wherever it stands now.
    const where = (at) => page.evaluate(at => {
        const box = document.getElementById('main-container').getBoundingClientRect();
        for (const el of document.querySelectorAll('#editor .block')) {
            const mi = +el.getAttribute('data-model-index');
            const seen = el.firstChild && [...el.getClientRects()].find(r => r.bottom > box.top + 1 && r.top < box.bottom && r.right > box.left + 5 && r.left < box.right - 5);
            if (at == null ? seen : mi === at) return { at: mi, y: Math.round(el.getBoundingClientRect().top), seen: !!seen };
        }
        return null;
    }, at);
    const before = await where(), after = [];
    for (const c of ['{"para":12}', '{"para":1}', '{"lh":2}', '{"fs":4}', '{"fs":2}'].map(p => 'view_profile:' + p)) {
        await page.evaluate(x => handleCommand(x), c); await settled(page); await rest(); after.push(await where(before.at));
    }
    ok(before.at > 1200 && after.every(a => a && a.seen && (paged || Math.abs(a.y - before.y) <= 2)), name + ': the paragraph being read stays on screen', { before, after });
    await page.browser().close();
}

/** An empty line typed on and emptied again is the same line. */
async function emptied() {
    const page = await open(['view_set:columns:1'], 'one\n\ntwo');
    const height = () => page.evaluate(() => editor.querySelector('.block[data-model-index="1"]').getBoundingClientRect().height);
    await set(page, STEPS[0]);
    const before = await height();
    await page.evaluate(() => focusBlock(editor.querySelector('.block[data-model-index="1"]'), 0));
    await page.keyboard.type('ab'); await settled(page);
    const typed = await height();
    await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await settled(page);
    ok(typed > before + 4 && Math.abs(await height() - before) < 0.5, 'an empty line typed on and emptied is as short as before', { before, typed, after: await height() });
    await page.browser().close();
}

async function code() {
    const page = await open(['view_set:columns:1'], 'a\n\nb\n\nc');
    await page.evaluate(() => { state.docExt = 'js'; });
    for (const v of STEPS) {
        await set(page, v);
        for (const lh of [1.2, 1.8]) for (const [mode, sel] of [['wysiwyg', '#editor .block'], ['source', '#source-cm .cm-line']]) {
            for (const c of ['view_profile:' + JSON.stringify({ lh: +lh }), 'view_set:mode:' + mode]) { await page.evaluate(x => handleCommand(x), c); await settled(page); }
            const step = await page.evaluate(s => {
                const els = [...document.querySelectorAll(s)], t = els.map(b => b.getBoundingClientRect().top), fs = parseFloat(getComputedStyle(els[0]).fontSize);
                return [(t[1] - t[0]) / fs, (t[2] - t[1]) / fs];
            }, sel);
            ok(step.every(x => Math.abs(x - lh) < 0.01), 'code, ' + mode + ': every line, empty or not, is ' + lh + ' (paragraph step ' + v + ' px)', step);
        }
    }
    await page.browser().close();
}

// Four at a time: more browsers than that starve each other.
await Promise.all([
    layout('two pages', ['view_set:columns:2', 'view_set:scroll:pagination'], '#editor .block'),
    layout('one column', ['view_set:columns:1'], '#editor .block'),
    layout('Source', ['view_set:columns:1', 'view_set:mode:source'], '#source-cm .cm-line'),
    code().then(emptied)
]);
await Promise.all([
    staysPut('two pages', ['view_set:columns:2', 'view_set:scroll:pagination']),
    staysPut('two columns, scrolling', ['view_set:columns:2', 'view_set:scroll:scroll']),
    staysPut('one column', ['view_set:columns:1']),
    staysPut('one column, back from Source', ['view_set:columns:1'], true)
]);
console.log(passed + ' passed, ' + failed + ' failed');
console.log(failed ? 'PARAGRAPH SPACING FAILED' : 'PARAGRAPH SPACING PASSED');
process.exit(failed ? 1 : 0);
