/**
 * Two non-breaking spaces after every sentence do not glue a passage into one word (2026-12-24).
 *
 * Feersum Endjinn has 3,800 pairs. A line cannot break at one, so "Path.  Other path." was cut
 * inside "Other" wherever the line ended. Judged by what was drawn: no word may sit on two lines.
 * What the publisher placed with the same character -- ornaments, "Mr. Darcy", chapter numbers,
 * long runs, <pre>, a Word document -- must be left alone.
 *
 *   node tests/book-sentence-spaces-browser.mjs     (TZ_ROOT=<folder> to test another copy)
 */
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { settled } from './settle.mjs';
import { setLayout } from './layouts.mjs';

const appDir = process.env.TZ_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const deadline = setTimeout(() => { console.error('  FAIL over budget (60 s)'); process.exit(1); }, 60000);
let passed = 0, failed = 0;
function same(msg, got, want) {
    if (got === want) { passed++; console.log('  OK   ' + msg); return; }
    failed++; console.error('  FAIL ' + msg + '\n       got  ' + JSON.stringify(got) + '\n       want ' + JSON.stringify(want));
}

const N = '\u00a0';
const words = 'Sky. Blue. Clouds. Walk. Path. Trees. Bush. Path. Other path. Sky again. Hills. Oh! Oh; shadow. Fright. Laugh! Bigger bush. Flat grass.';
const glued = words.replace(/([.!]) /g, '$1' + N + N);
const body = [
    '<p id="raw">' + glued + '</p>',
    '<p id="ent">' + glued.replace(/\u00a0/g, '&nbsp;') + '</p>',
    '<p id="tag">He <i>ran.</i>' + N + N + '<b>She</b> &#8220;stayed.&#8221;' + N + N + '&#8220;Why?&#8221;</p>',
    '<p id="word">I turned a page.<span>&nbsp;\n</span>The next <i>was</i> torn.<span>&nbsp; </span><i>Odd.</i></p>',
    '<p id="end">The end.</p><p id="gap"><span>&nbsp;&nbsp;</span></p><p>After the gap.</p>',
    '<p id="orn">*' + N + N + N + '*' + N + N + N + '*</p>',
    '<p id="orn2">+&nbsp;&nbsp;&nbsp;+&#160;&#160;&#160;+</p>',
    '<p id="num">2' + N + N + 'DANEEL</p>',
    '<p id="one">Mr.' + N + 'Darcy</p>',
    '<p id="far">Fiction.' + N.repeat(9) + '2.' + N.repeat(9) + 'Life</p>'
];
const doc = (html) => '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>T</title></head><body>' + html + '</body></html>';
const book = (source, docs) => JSON.stringify({
    fmt: 2, title: 'Spaces', author: 'Test', source, assetsBase: 'https://localbooks/spaces/',
    css: [], cssDirs: [], toc: [], landmarks: [], docs: docs.map((h, i) => ({ href: 'c' + i + '.xhtml', html: doc(h) }))
});

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 20000 });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1000, height: 700 });
    page.on('pageerror', e => { failed++; console.error('  FAIL page threw: ' + e.message); });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof loadBookPayload === 'function', { timeout: 15000 });

    const open = async (source, docs) => {
        await page.evaluate(j => loadBookPayload(j, -1), book(source, docs));
        await settled(page);
    };
    const text = (re) => page.evaluate((s) => {
        const b = [...document.querySelectorAll('#editor .block')].find(e => new RegExp(s).test(e.textContent));
        return b ? b.textContent.trim() : null;
    }, re);
    // Words with letters on more than one line, in every paragraph on the page.
    const cutWords = () => page.evaluate(() => {
        const cut = [];
        for (const b of document.querySelectorAll('#editor .block')) {
            const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
            let n;
            while ((n = walk.nextNode())) {
                for (const m of n.nodeValue.matchAll(/[A-Za-z]{2,}/g)) {
                    const r = document.createRange();
                    r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
                    if (new Set([...r.getClientRects()].map(q => Math.round(q.top))).size > 1) cut.push(m[0]);
                }
            }
        }
        return cut.join(' ');
    });

    await open('epub', [body.join('')]);
    for (const cols of [2, 1]) {
        await setLayout(page, cols === 2 ? 'pages' : 'page');
        await settled(page);
        // Several widths: where the line happens to end decides whether a word is cut.
        for (const w of [1000, 940, 880, 1100]) {
            await page.setViewport({ width: w, height: 700 });
            await settled(page);
            same(cols + ' column(s), ' + w + ' px wide: no word is cut', await cutWords(), '');
        }
    }
    same('typed as characters: one ordinary space', await text('^Sky'), words);
    same('across tags and quotes too', await text('^He ran'), 'He ran. She \u201cstayed.\u201d \u201cWhy?\u201d');
    same('and as Word writes it, inside a span', await text('^I turned'), 'I turned a page. The next was torn. Odd.');
    same('an empty paragraph after a sentence keeps its spaces', await page.evaluate(() => /The end[\s\S]*?(?:&nbsp;|\u00a0){2}[\s\S]*After the gap/.test(DocumentModel.blocks.map(b => b.raw).join(''))), true);
    same('an ornament keeps its spacing', await text('^\\*'), ['*', '*', '*'].join(N + N + N));
    same('and so does one spelled out as &nbsp;', await text('^\\+'), ['+', '+', '+'].join(N + N + N));
    same('a chapter number keeps its spacing', await text('DANEEL'), '2' + N + N + 'DANEEL');
    same('a single one still holds its words together', await text('Darcy'), 'Mr.' + N + 'Darcy');
    same('a long run still places its text', await text('Fiction'), 'Fiction.' + N.repeat(9) + '2.' + N.repeat(9) + 'Life');

    await open('epub', ['<pre>One.' + N + N + 'Two.</pre>']);
    same('preformatted text is left as it is', await text('^One'), 'One.' + N + N + 'Two.');
    await open('docx', ['<p>One.' + N + N + 'Two.</p>']);
    same('a Word document is left as it is', await text('^One'), 'One.' + N + N + 'Two.');
} finally {
    clearTimeout(deadline);
    await browser.close();
}

console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'BOOK SENTENCE SPACES FAILED' : 'BOOK SENTENCE SPACES PASSED');
process.exit(failed ? 1 : 0);
