/**
 * A suite fails when the page it drives reports a fault (js/modules/00-faults.js), whatever the
 * suite itself checks. Not a suite: run-gate and edit-fuzz-all load it into each one
 * they start (NODE_OPTIONS, faultWatchEnv), so no suite has to ask for it.
 */
import fs from 'fs';
import { fileURLToPath } from 'url';

/** The environment that loads this file into a child node process. */
export function faultWatchEnv(env) {
    return { ...env, NODE_OPTIONS: ((env.NODE_OPTIONS || '') + ' --import ' + import.meta.url).trim() };
}

const faults = new Set();
/** Report a fault seen by a suite, which then fails when it ends. */
export function sawFault(text) {
    if (faults.has(text)) return;
    faults.add(text);
    console.error('  FAIL the page reported a fault: ' + text.slice(0, 700));
}
process.on('exit', () => { if (faults.size && !process.exitCode) process.exitCode = 1; });

/** The faults in the real app's log, the window's and the page's (app-harness.mjs calls this as it closes). */
export function readFaultLog(file, expected) {
    let log = '';
    try { log = fs.readFileSync(file, 'utf8'); } catch (e) { return; }      // none written
    log.split(/\r?\n/).filter(l => l.includes('] FAULT ') && !(expected && expected.test(l))).forEach(l => sawFault(l.replace(/^\[[^\]]*\] FAULT /, '')));
}

export async function resolveChromePath(puppeteer) {
    if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
    const p = await puppeteer.executablePath();
    if (fs.existsSync(p)) return undefined;
    return ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(x => fs.existsSync(x));
}

const suite = process.argv[1] || '';
const drivesChrome = suite !== fileURLToPath(import.meta.url) && /\.mjs$/.test(suite) && fs.existsSync(suite)
    && (/-browser\.mjs$/.test(suite) || /from 'puppeteer'/.test(fs.readFileSync(suite, 'utf8')));
if (drivesChrome) {
    const puppeteer = (await import('puppeteer')).default;
    const launch = puppeteer.launch.bind(puppeteer);
    const watch = (page) => {
        // Errors nothing caught come from the browser itself: it hides them from a page opened as a file.
        page.on('pageerror', (e) => {
            const at = String((e && e.stack) || e);
            if (!/ResizeObserver loop/.test(at)) sawFault('uncaught: ' + at);
        });
        page.on('console', (m) => { const t = m.text(); if (/^TZ FAULT (?!uncaught|unhandled)/.test(t)) sawFault(t.slice(9)); });
    };
    puppeteer.launch = async (...a) => {
        const opts = { ...(a[0] || {}) };
        if (!opts.executablePath) {
            const sys = await resolveChromePath(puppeteer);
            if (sys) opts.executablePath = sys;
        }
        const browser = await launch(opts, ...a.slice(1));
        (await browser.pages()).forEach(watch);
        browser.on('targetcreated', async (t) => { if (t.type() === 'page') { const p = await t.page().catch(() => null); if (p) watch(p); } });
        return browser;
    };
}
