/**
 * The page in headless Chrome, for suites that press keys in it: groups of cases, each with a page
 * of its own. Most of a group's time is waiting for the page, so three run side by side, each in a
 * browser of its own (pages of one browser take the keyboard from each other, and one behind
 * another is paused). What a group prints comes out together when it ends.
 *
 *   import { group, finish } from './page-suite.mjs';
 *   group('Paste', { pad: true }, async ({ page, ok, same }) => { ... });
 *   for (const [name, command] of Object.entries(LAYOUTS)) group('Joining, ' + name, {}, ...);
 *   await finish();
 *
 *   node tests/paste-browser.mjs "code"      only the groups with "code" in their name
 *   TZ_ROOT=<folder>                         test another copy of the page
 *   TZ_LANES=1                               one group at a time
 *
 * Options: width, height; pad, the cases in a long file (large-pad.mjs); host, the page has the
 * window to talk to (window.__host(text) is the window speaking; window.__sent, what it was told);
 * clipboard, the page may read and write it; before, a function run in the page before its own code,
 * with beforeArg; launch, a function giving options for a Chrome of its own, and
 * wait, ms before its first page; serve, the page comes from
 * a web server ('base' is its address), and serve(url, response) answers what the app's folder does not
 * hold by returning true; seconds, how long the group may take (240).
 */
import fs from 'fs';
import http from 'http';
import path from 'path';
import { AsyncLocalStorage } from 'async_hooks';
import { fileURLToPath, pathToFileURL } from 'url';
import puppeteer from 'puppeteer';
import { padPage } from './large-pad.mjs';
import { watchRest } from './page-rest.mjs';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const appDir = process.env.TZ_ROOT || path.join(here, '..');
/** This long exactly: for a time the page measures itself, or a loop that asks again. */
export const pause = (ms) => new Promise(r => setTimeout(r, ms));
/** Until the group's page has nothing left to do that would happen within ms (page-rest.mjs); at most ms. */
export async function sleep(ms) {
    const now = running.getStore(), page = now && now.page;
    if (ms <= 40 || !page) return pause(ms);
    await Promise.race([pause(ms), page.evaluate((m) => window.__rest(m), ms).catch(() => pause(ms))]);
}

const only = (process.argv[2] || '').toLowerCase();
const queue = [], browsers = new Map();
let passed = 0, failed = 0;

// Each group as it runs: its page, and its lines, kept until it ends, or three groups would print into each other.
const running = new AsyncLocalStorage();
for (const way of ['log', 'error']) {
    const print = console[way].bind(console);
    console[way] = (...a) => { const now = running.getStore(); if (now) now.lines.push([print, a]); else print(...a); };
}

export function ok(good, msg, got) {
    if (good) { passed++; console.log('  OK   ' + msg); return; }
    failed++;
    console.error('  FAIL ' + msg + (got === undefined ? '' : '\n       got  ' + JSON.stringify(got)));
}
/** The same text, number or list. */
export function same(msg, got, want) {
    const is = got === want || JSON.stringify(got) === JSON.stringify(want);
    ok(is, msg + (is ? '' : '\n       want ' + JSON.stringify(want)), is ? undefined : got);
}
export const info = (msg) => console.log('  ..   ' + msg);

export function group(name, opts, cases) {
    if (only && !name.toLowerCase().includes(only)) return;
    queue.push({ name, cases, o: { width: 1200, height: 900, seconds: 240, ...opts } });
}

/** A browser for one lane, kept for the next group that asks for the same kind. */
async function browserFor(lane, o) {
    const was = browsers.get(lane);
    if (process.env.TZ_SHARED_BROWSER_WS && !o.launch) {
        if (was && was.shared) return was.browser;
        if (was) await was.browser.close().catch(() => { });
        const browser = await puppeteer.connect({ browserWSEndpoint: process.env.TZ_SHARED_BROWSER_WS, protocolTimeout: 120000 });
        browsers.set(lane, { browser, launch: o.launch, shared: true });
        return browser;
    }
    if (was && !was.shared && was.launch === o.launch) return was.browser;
    if (was) { if (was.shared) was.browser.disconnect(); else await was.browser.close().catch(() => { }); }
    const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 120000, ...(o.launch ? o.launch() : {}) });
    browsers.set(lane, { browser, launch: o.launch });
    return browser;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
/** The app's folder over http, and what the suite answers itself. */
async function served(answer) {
    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://x'), f = path.join(appDir, decodeURIComponent(url.pathname));
        if (await answer(url, res)) return;
        if (!f.startsWith(appDir) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
        res.end(fs.readFileSync(f));
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    return server;
}

async function run({ name, cases, o }, lane) {
    console.log('\n######## ' + name);
    const contexts = [];
    let late, server;
    try {
        const browser = await browserFor(lane, o);
        if (o.serve) server = await served(o.serve);
        const base = server ? 'http://127.0.0.1:' + server.address().port + '/' : pathToFileURL(appDir).href + '/';
        /** A page in a context of its own; more can be asked for, with other options. */
        const open = async (more) => {
            const p = { ...o, ...more };
            const context = await browser.createBrowserContext();
            contexts.push(context);
            if (p.clipboard) await context.overridePermissions('file://', ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
            const page = await context.newPage();
            if (p.pad) await padPage(page, p.pad === true ? undefined : p.pad);
            await page.evaluateOnNewDocument(watchRest);
            await page.setViewport({ width: p.width, height: p.height });
            page.on('pageerror', e => running.run(now, () => ok(false, name + ': page threw: ' + e.message.slice(0, 300))));
            page.on('console', m => {
                const text = m.text();
                if (/^TZ FAULT (?!uncaught|unhandled)/.test(text)) running.run(now, () => ok(false, name + ': page fault: ' + text.slice(9, 309)));
            });
            if (p.host) await page.evaluateOnNewDocument(() => {
                window.__L = []; window.__sent = [];
                window.chrome = { webview: { postMessage: (m) => window.__sent.push(String(m)), addEventListener: (t, fn) => { if (t === 'message') window.__L.push(fn); }, removeEventListener() { } } };
                window.__host = (m) => window.__L.forEach(fn => fn({ data: m }));
            });
            if (p.before) await page.evaluateOnNewDocument(p.before, p.beforeArg);
            await page.goto(base + 'TypoZen_Template.html', { waitUntil: 'load' });
            await page.waitForFunction((host) => typeof handleCommand === 'function' && (!host || window.__L.length > 0), { timeout: 30000 }, !!p.host);
            now.page = page;
            return page;
        };
        const now = running.getStore();
        if (o.wait) await sleep(o.wait);
        const page = await open();
        const key = async (k, ...held) => { for (const h of held) await page.keyboard.down(h); await page.keyboard.press(k); for (const h of held.reverse()) await page.keyboard.up(h); };
        const t = {
            page, open, base, ok, same, info,
            /** The page has drawn, and what its keys set off at once has run. */
            quiet: () => page.evaluate(() => window.__rest(1000, 80)),
            /** What would be saved, without the last blank lines. */
            doc: () => page.evaluate(() => (state.mode === 'source' ? sourceEditor.value : getMarkdownContent()).replace(/\n+$/, '')),
            ctrl: (k, shift) => shift ? key(k, 'Control', 'Shift') : key(k, 'Control'),
        };
        await Promise.race([cases(t), new Promise((_, no) => { late = setTimeout(() => no(new Error('over ' + o.seconds + ' s')), o.seconds * 1000); })]);
    } catch (e) {
        ok(false, name + ' stopped: ' + (e && e.stack || e));
    } finally {
        clearTimeout(late);
        for (const c of contexts) await c.close().catch(() => { });
        if (server) server.close();
    }
}

export async function finish() {
    if (!queue.length) { console.error('  FAIL nothing ran: no group is named "' + only + '"'); process.exit(1); }
    await Promise.all(Array.from({ length: Math.min(queue.length, +process.env.TZ_LANES || 3) }, async (_, lane) => {
        for (let g; (g = queue.shift());) {
            const now = { lines: [] };
            await running.run(now, () => run(g, lane));
            for (const [print, a] of now.lines) print(...a);
        }
        if (browsers.has(lane)) {
            const b = browsers.get(lane);
            if (b.shared) b.browser.disconnect();
            else await b.browser.close().catch(() => { });
        }
    }));
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}
