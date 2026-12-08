/**
 * A book's SVG written with a namespace prefix is drawn as SVG (2026-12-08).
 *
 * <svg:svg><svg:image xlink:href="cover.jpg"/></svg:svg> is valid XHTML, and some publishers
 * draw the cover that way. The page parses chapters as HTML, which has no prefixes, so the
 * cover became an unknown element: never requested, a 26 px empty line, and the book opened
 * on an empty page. 2 of the 148 books in a real library did this. A prefix other than "svg:"
 * bound to the SVG namespace counts too.
 *
 *   node tests/epub-svg-cover-browser.mjs          (TZ_ROOT=<folder> to test another copy)
 */
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const appDir = process.env.TZ_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const deadline = setTimeout(() => { console.error('  FAIL over budget (60 s)'); process.exit(1); }, 60000);
let passed = 0, failed = 0;
function same(msg, got, want) {
    if (got === want) { passed++; console.log('  OK   ' + msg); return; }
    failed++; console.error('  FAIL ' + msg + '\n       got  ' + JSON.stringify(got) + '\n       want ' + JSON.stringify(want));
}

const SVG = 'http://www.w3.org/2000/svg';
const head = '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"';
const payload = JSON.stringify({
    fmt: 2, title: 'Covers', author: 'Test', assetsBase: 'https://localbooks/covers_test/OEBPS/',
    css: [], cssDirs: [], toc: [], landmarks: [],
    docs: [
        { href: 'cover.xhtml', html: head + ' xmlns:svg="' + SVG + '" xmlns:xlink="http://www.w3.org/1999/xlink"><head><title>Cover</title></head><body>'
            + '<div id="cov"><svg:svg viewBox="0 0 1200 1600" width="100%" height="100%"><svg:image width="1200" height="1600" xlink:href="Images/cover.jpg"/></svg:svg></div></body></html>' },
        { href: 'ch1.xhtml', html: head + '><head><title>One</title></head><body><h1>Chapter One</h1><p>It began with svg:svg in the text, which stays text.</p></body></html>' },
        { href: 'map.xhtml', html: head + ' xmlns:s="' + SVG + '"><head><title>Map</title></head><body><p>The map:</p>'
            + '<div><s:svg viewBox="0 0 10 10" width="200" height="200"><s:rect width="10" height="10" fill="red"/></s:svg></div></body></html>' }
    ]
});

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 20000 });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1200, height: 800 });
    page.on('pageerror', e => { failed++; console.error('  FAIL page threw: ' + e.message); });
    await page.setRequestInterception(true);
    page.on('request', r => (r.url().startsWith('file:') || r.url().startsWith('data:')) ? r.continue() : r.respond({ status: 404, body: '' }));
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof loadBookPayload === 'function', { timeout: 15000 });

    const ok = await page.evaluate((j) => loadBookPayload(j, -1), payload);
    same('the book loads', ok, true);
    await page.waitForFunction(() => document.querySelectorAll('#editor .block').length > 0, { timeout: 5000 });
    await new Promise(r => setTimeout(r, 200));

    const got = await page.evaluate((ns) => {
        const blockOf = (re) => {
            const i = DocumentModel.blocks.findIndex(b => re.test(String(b.raw)));
            return { i, el: document.querySelector('#editor .block[data-model-index="' + i + '"]'), raw: i >= 0 ? String(DocumentModel.blocks[i].raw) : '' };
        };
        const cover = blockOf(/id="cov"/);
        const svg = cover.el && cover.el.querySelector('svg');
        const img = svg && svg.querySelector('image');
        const href = img ? (img.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || img.getAttribute('href') || '') : '';
        const map = blockOf(/viewBox="0 0 10 10"|viewbox="0 0 10 10"/i);
        const rect = map.el && map.el.querySelector('rect');
        const text = blockOf(/stays text/);
        return {
            coverRawPrefixed: /<\/?svg:/.test(cover.raw),
            coverSvgNs: svg ? svg.namespaceURI === ns : false,
            coverImageNs: img ? img.namespaceURI === ns : false,
            coverHref: href.replace(/^.*\/OEBPS\//, ''),
            coverTall: cover.el ? cover.el.getBoundingClientRect().height > 100 : false,
            mapRectNs: rect ? rect.namespaceURI === ns : false,
            text: text.el ? text.el.innerText.trim() : ''
        };
    }, SVG);
    same('the cover block holds no prefixed tag', got.coverRawPrefixed, false);
    same('<svg:svg> is drawn as an SVG element', got.coverSvgNs, true);
    same('<svg:image> is an SVG image', got.coverImageNs, true);
    same('and it asks for the cover picture', got.coverHref, 'Images/cover.jpg');
    same('the cover takes room on the page, not one empty line', got.coverTall, true);
    same('another prefix bound to the SVG namespace (s:) is drawn as SVG too', got.mapRectNs, true);
    same('"svg:svg" written in the text stays text', got.text.includes('It began with svg:svg in the text, which stays text.'), true);
} finally {
    await browser.close();
    clearTimeout(deadline);
}
console.log('passed=' + passed + ' failed=' + failed);
process.exit(failed ? 1 : 0);
