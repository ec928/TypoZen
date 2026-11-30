/**
 * Fenced code blocks respect View > Word Wrap (body.nowrap), and always wrap in Pages.
 *
 * #editor pre > code[class^="lang-"] used to set `white-space: pre !important`, which
 * ignored Word Wrap in Scroll mode (clipping lines behind a horizontal scrollbar) and
 * overrode `#editor.page-mode pre`'s `white-space: pre-wrap` (bleeding lines out of
 * the code box across the 2-column gutter).
 *
 *   node tests/code-fence-wrap-browser.mjs
 */
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { settled } from './settle.mjs';

const appDir = process.env.TZ_APP_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
function check(ok, msg, got) {
    if (ok) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg + (got !== undefined ? '   got ' + JSON.stringify(got) : '')); }
}

const DOC = [
    '# Heading',
    '',
    '```text',
    'Videos\\Animation Director\\',
    '  <picture-stem>\\',
    '    picture.txt                 Last known path of original source image ("generated" for Text-only)',
    '    source.jpg / source.sha256  Self-contained backup + SHA-256 hash for automatic moved-file recovery',
    '```',
    '',
    'After.',
].join('\n');

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 15000 });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 520, height: 800 });
    page.on('pageerror', e => check(false, 'page threw: ' + e.message));
    await page.evaluateOnNewDocument(() => {
        window.__L = [];
        window.chrome = { webview: { postMessage: () => {}, addEventListener: (t, fn) => { if (t === 'message') window.__L.push(fn); }, removeEventListener() {} } };
    });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function' && window.__L.length > 0, { timeout: 15000 });

    await page.evaluate((doc) => {
        localStorage.clear();
        handleCommand('view_set:mode:preview');
        handleCommand('view_set:scroll:scroll');
        handleCommand('view_set:columns:1');
        handleCommand('wordwrap_on');
        loadMarkdownContent(doc);
    }, DOC);
    await settled(page);

    const measure = () => page.evaluate(() => {
        const pre = document.querySelector('#editor pre');
        const code = pre && pre.querySelector('code');
        if (!pre || !code) return null;
        const preCs = getComputedStyle(pre);
        const codeCs = getComputedStyle(code);
        const preRect = pre.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(code);
        const rects = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
        // Measure visible (non-whitespace) ink bounds: under `white-space: pre-wrap`,
        // trailing spaces at a wrap point hang past the line box per CSS Text 3 without
        // overflowing or painting ink.
        let maxInkRight = -Infinity;
        const tw = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
        let t;
        while ((t = tw.nextNode())) {
            const s = t.nodeValue;
            const re = /\S+/g;
            let match;
            while ((match = re.exec(s))) {
                const wr = document.createRange();
                wr.setStart(t, match.index);
                wr.setEnd(t, match.index + match[0].length);
                for (const r of wr.getClientRects()) {
                    if (r.width > 0 && r.height > 0 && r.right > maxInkRight) maxInkRight = r.right;
                }
            }
        }
        return {
            nowrap: document.body.classList.contains('nowrap'),
            pageMode: document.getElementById('editor').classList.contains('page-mode'),
            preWs: preCs.whiteSpace,
            codeWs: codeCs.whiteSpace,
            scrollWidth: pre.scrollWidth,
            clientWidth: pre.clientWidth,
            preRight: Math.round(preRect.right),
            maxInkRight: Math.round(maxInkRight),
            overflowPx: Math.round(maxInkRight - preRect.right),
            lineCount: rects.length,
        };
    });

    console.log('=== 1-Col Scroll: Word Wrap ON (default) ===');
    let m = await measure();
    check(m && m.codeWs === 'pre-wrap', 'code inherits white-space: pre-wrap', m);
    check(m && m.scrollWidth <= m.clientWidth + 1, 'pre does not horizontally overflow when Word Wrap is ON', m);
    check(m && m.overflowPx <= 1 && m.lineCount > 4, 'long fence lines wrap inside the pre box', m);

    console.log('\n=== 1-Col Scroll: Word Wrap OFF ===');
    await page.evaluate(() => handleCommand('wordwrap_off'));
    await settled(page);
    m = await measure();
    check(m && m.nowrap === true && m.codeWs === 'pre', 'code switches to white-space: pre when Word Wrap is OFF', m);
    check(m && m.scrollWidth > m.clientWidth + 20, 'pre scrolls horizontally when Word Wrap is OFF', m);

    console.log('\n=== 1-Col Scroll: Word Wrap toggled back ON ===');
    await page.evaluate(() => handleCommand('wordwrap_on'));
    await settled(page);
    m = await measure();
    check(m && m.nowrap === false && m.codeWs === 'pre-wrap', 'code returns to pre-wrap when Word Wrap is re-enabled', m);
    check(m && m.scrollWidth <= m.clientWidth + 1, 'pre stops overflowing when Word Wrap is re-enabled', m);

    console.log('\n=== 2-Col Pages: Word Wrap ON and forced OFF ===');
    await page.setViewport({ width: 1100, height: 800 });
    await page.evaluate(() => {
        handleCommand('view_set:scroll:pagination');
        handleCommand('view_set:columns:2');
    });
    await settled(page);
    m = await measure();
    check(m && m.pageMode === true && m.codeWs === 'pre-wrap', '2-Col Pages keeps pre-wrap on code fence', m);
    check(m && m.overflowPx <= 1, '2-Col Pages line boxes do not bleed past the pre box', m);

    await page.evaluate(() => handleCommand('wordwrap_off'));
    await settled(page);
    m = await measure();
    check(m && m.nowrap === true && m.pageMode === true && m.codeWs === 'pre-wrap', '2-Col Pages still forces pre-wrap even with body.nowrap', m);
    check(m && m.overflowPx <= 1, '2-Col Pages with body.nowrap does not bleed past the pre box', m);

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
} finally {
    await browser.close();
}
