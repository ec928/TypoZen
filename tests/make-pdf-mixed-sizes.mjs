/**
 * Builds tests/pdf-mixed-sizes.pdf: 12 pages, 1 and 7 a small cover (278 x 468 pt), 12 a wide map
 * (900 x 600 pt) and the rest Letter, as a book made from scanned covers and typeset text is. For pdf-fit-app.mjs.
 *
 *   node tests/make-pdf-mixed-sizes.mjs
 */
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const here = path.dirname(fileURLToPath(import.meta.url));
let body = '';
for (let i = 1; i <= 12; i++) body += '<div class="' + (i === 1 || i === 7 ? 'cover' : i === 12 ? 'map' : 'text') + '"><h1>Page ' + i + '</h1><p>TypoZen mixed page sizes, page ' + i + '.</p></div>';
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  @page cover { size: 278pt 468pt; margin: 0; }
  @page text { size: 612pt 792pt; margin: 0; }
  @page map { size: 900pt 600pt; margin: 0; }
  body { margin: 0; font-family: Georgia, serif; }
  div { padding: 30pt; }
  .map { page: map; } .cover { page: cover; } .text { page: text; }
  div + div { break-before: page; }
</style></head><body>${body}</body></html>`;

const browser = await puppeteer.launch({ headless: 'new' });
try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({ path: path.join(here, 'pdf-mixed-sizes.pdf'), preferCSSPageSize: true, printBackground: true });
    console.log('wrote tests/pdf-mixed-sizes.pdf');
} finally { await browser.close(); }
