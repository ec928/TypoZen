/**
 * The page in headless Chrome, for a suite that presses keys in it.
 *
 *   import { group, finish } from './page-suite.mjs';
 *   group('Paste', {}, async ({ page, ok, same }) => { ... });
 *   await finish();
 *
 *   TZ_ROOT=<folder>     test another copy of the page
 *
 * Options: width, height; host, the page has the window to talk to (window.__host(text) is the window speaking;
 * window.__sent, what it was told); seconds, how long the group may take (240).
 */
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import puppeteer from 'puppeteer';
import { watchRest } from './page-rest.mjs';

export const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = process.env.TZ_ROOT || path.join(here, '..');
const pause = (ms) => new Promise(r => setTimeout(r, ms));
let page = null, passed = 0, failed = 0;
const queue = [];

/** Until the page has nothing left to do that would happen within ms (page-rest.mjs); at most ms. */
export async function sleep(ms) {
    if (ms <= 40 || !page) return pause(ms);
    await Promise.race([pause(ms), page.evaluate((m) => window.__rest(m), ms).catch(() => pause(ms))]);
}
function ok(good, msg, got) {
    if (good) { passed++; console.log('  OK   ' + msg); return; }
    failed++;
    console.error('  FAIL ' + msg + (got === undefined ? '' : '\n       got  ' + JSON.stringify(got)));
}
/** The same text, number or list. */
function same(msg, got, want) {
    const is = got === want || JSON.stringify(got) === JSON.stringify(want);
    ok(is, msg + (is ? '' : '\n       want ' + JSON.stringify(want)), is ? undefined : got);
}

export const group = (name, opts, cases) => queue.push({ name, cases, o: { width: 1200, height: 900, seconds: 240, ...opts } });

async function run({ name, cases, o }, browser) {
    console.log('\n######## ' + name);
    let late, context;
    try {
        context = await browser.createBrowserContext();
        page = await context.newPage();
        await page.evaluateOnNewDocument(watchRest);
        await page.setViewport({ width: o.width, height: o.height });
        page.on('pageerror', e => ok(false, name + ': page threw: ' + e.message.slice(0, 300)));
        page.on('console', m => { const text = m.text(); if (/^TZ FAULT (?!uncaught|unhandled)/.test(text)) ok(false, name + ': page fault: ' + text.slice(9, 309)); });
        if (o.host) await page.evaluateOnNewDocument(() => {
            window.__L = []; window.__sent = [];
            window.chrome = { webview: { postMessage: (m) => window.__sent.push(String(m)), addEventListener: (t, fn) => { if (t === 'message') window.__L.push(fn); }, removeEventListener() { } } };
            window.__host = (m) => window.__L.forEach(fn => fn({ data: m }));
        });
        await page.goto(pathToFileURL(appDir).href + '/TypoZen_Template.html', { waitUntil: 'load' });
        await page.waitForFunction((host) => typeof handleCommand === 'function' && (!host || window.__L.length > 0), { timeout: 30000 }, !!o.host);
        await Promise.race([cases({ page, ok, same }), new Promise((_, no) => { late = setTimeout(() => no(new Error('over ' + o.seconds + ' s')), o.seconds * 1000); })]);
    } catch (e) {
        ok(false, name + ' stopped: ' + (e && e.stack || e));
    } finally {
        clearTimeout(late);
        page = null;
        if (context) await context.close().catch(() => { });
    }
}

export async function finish() {
    const shared = process.env.TZ_SHARED_BROWSER_WS;       // run-gate.mjs --quick: one browser for every suite
    const browser = shared ? await puppeteer.connect({ browserWSEndpoint: shared, protocolTimeout: 120000 })
        : await puppeteer.launch({ headless: 'new', protocolTimeout: 120000 });
    for (const g of queue) await run(g, browser);
    if (shared) browser.disconnect(); else await browser.close().catch(() => { });
    if (!passed) { failed++; console.error('  FAIL nothing was checked'); }
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}
