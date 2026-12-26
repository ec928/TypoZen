/**
 * Guards fault-watch.mjs: a suite whose page has an error must fail even when its own checks pass,
 * and one without must not. If this breaks, every other suite goes back to hiding page errors.
 */
import puppeteer from 'puppeteer';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';
import { faultWatchEnv } from './fault-watch.mjs';

const me = fileURLToPath(import.meta.url), kind = process.argv[2];
if (kind) {
    const browser = await puppeteer.launch({ headless: 'new' });
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(path.dirname(me), '..', 'TypoZen_Template.html')).href, { waitUntil: 'load' });
    await page.evaluate((k) => new Promise((done) => {
        if (k === 'thrown') setTimeout(() => { null.x; }, 0);
        if (k === 'promise') setTimeout(() => { Promise.reject(new Error('gone')); }, 0);
        if (k === 'reported') window.tzLogException('a caught error', new Error('gone'));
        setTimeout(done, 200);
    }), kind);
    await browser.close();
    process.exit(0);                       // as the suites do
} else {
    const run = (k) => new Promise((done) => {
        let out = '';
        const p = spawn(process.execPath, [me, k], { env: faultWatchEnv(process.env) });
        p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
        p.on('close', (code) => done({ k, code, out }));
    });
    let failed = 0;
    for (const r of await Promise.all(['none', 'thrown', 'promise', 'reported'].map(run))) {
        const ok = r.k === 'none' ? r.code === 0 : r.code === 1 && r.out.includes('the page reported a fault');
        if (!ok) failed++;
        console.log((ok ? '  OK   ' : '  FAIL ') + r.k + ': exit ' + r.code + (ok ? '' : '\n' + r.out));
    }
    console.log(failed ? 'FAULT WATCH FAILED' : 'FAULT WATCH PASSED');
    process.exitCode = failed ? 1 : 0;
}
