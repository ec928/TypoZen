/**
 * One cold launch with one file, TYPOZEN_PERF on: prints the host's timeline (ms from process
 * start) and every frame of 50 ms or more, so a reviewer sees what the user waits for.
 * Not a test: it asserts nothing.
 *
 *   RUN_APP_E2E=1 PROBE_FILE=<path> node tools/measure/perf-probe.mjs [typing]
 *
 * "typing" then types 25 letters in the middle of the document (Preview, then Source) and
 * prints keydown -> next frame, the latency a writer feels.
 */
import fs from 'fs';
import { launchApp, profileFile, sleep } from '../../tests/app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('over the 90 s budget'); process.exit(2); }, 90000);
const FILE = process.env.PROBE_FILE;
if (!FILE || !fs.existsSync(FILE)) { console.log('skip: PROBE_FILE=<path> to measure (' + FILE + ')'); process.exit(FILE ? 1 : 0); }

async function until(fn, ms, step) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(step || 100);
    }
    return null;
}
const median = (xs) => { const a = xs.slice().sort((x, y) => x - y); const m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const p90 = (xs) => { const a = xs.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * 0.9))]; };

let app;
// "warm": open once, close, and measure the second launch (the book's cache now exists).
if (process.argv.includes('warm')) {
    app = await launchApp({ file: FILE, env: { TYPOZEN_PERF: '1' } });
    await sleep(4000);
    await app.closeGracefully(10000);
    app = null;
    try { fs.unlinkSync(profileFile('perf.log')); } catch (e) { }
    await sleep(800);
}
try {
    app = await launchApp({ file: FILE, env: { TYPOZEN_PERF: '1' } });
    // Text on screen: some block in the viewport carries real words.
    const ready = await until(() => app.page.evaluate(() => {
        if (typeof DocumentModel === 'undefined' || !DocumentModel.blocks || DocumentModel.blocks.length < 2) return 0;
        const vh = innerHeight;
        for (const b of document.querySelectorAll('#editor .block')) {
            const r = b.getBoundingClientRect();
            if (r.bottom > 0 && r.top < vh && r.width > 0 && (b.textContent || '').trim().length > 40) return DocumentModel.blocks.length;
        }
        return 0;
    }), 30000, 50);
    await app.page.evaluate(() => postMsg('perf:' + Math.round(performance.now()) + '|PROBE text seen by the probe'));
    await sleep(2500);   // let late work (idle text build, spell check, stats) show in the log
    console.log('blocks: ' + ready);

    if (process.argv.includes('switch')) {
        // Preview -> Source -> Preview, each timed to the next idle frame, with a CPU profile
        // of the slow one: self time by function, the top 15.
        const cdp = await app.page.target().createCDPSession();
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
        await app.page.evaluate(() => {
            const orig = window.resizeSourceEditor;
            window.__rse = [];
            window.resizeSourceEditor = function () {
                const n0 = document.getElementsByTagName('*').length;
                const cm = document.querySelectorAll('#source-cm .cm-line').length;
                const t0 = performance.now(); void document.body.offsetHeight; const t1 = performance.now();
                const r = orig.apply(this, arguments);
                window.__rse.push({ pendingLayout: Math.round(t1 - t0), rest: Math.round(performance.now() - t1), elements: n0, cmLines: cm });
                return r;
            };
        });
        for (const to of ['source', 'preview', 'source', 'preview']) {
            await cdp.send('Profiler.start');
            const ms = await app.page.evaluate((m) => new Promise((res) => {
                const t0 = performance.now();
                handleCommand('view_set:mode:' + m);
                requestAnimationFrame(() => setTimeout(() => res(Math.round(performance.now() - t0)), 0));
            }), to);
            const { profile } = await cdp.send('Profiler.stop');
            const self = new Map();
            const dt = profile.timeDeltas || [];
            const byId = new Map(profile.nodes.map(n => [n.id, n]));
            (profile.samples || []).forEach((id, i) => {
                const n = byId.get(id); const f = n.callFrame;
                const k = (f.functionName || '(anon)') + ' ' + (f.url || '').split('/').pop().split('?')[0] + ':' + (f.lineNumber + 1);
                self.set(k, (self.get(k) || 0) + (dt[i] || 0) / 1000);
            });
            const top = [...self.entries()].filter(e => !/^\(idle\)|^\(program\)/.test(e[0])).sort((a, b) => b[1] - a[1]).slice(0, 15);
            console.log('switch to ' + to + ': ' + ms + ' ms to the next frame');
            for (const [k, v] of top) if (v >= 5) console.log('     ' + Math.round(v) + ' ms  ' + k);
            console.log('     resizeSourceEditor calls: ' + JSON.stringify(await app.page.evaluate(() => window.__rse.splice(0))));
            await sleep(1500);
        }
    }

    if (process.argv.includes('typing')) {
        for (const mode of ['preview', 'source']) {
            await app.page.evaluate((m) => handleCommand('view_set:mode:' + m), mode);
            await sleep(1200);
            await app.page.evaluate((m) => {
                window.__lat = [];
                window.__latT0 = 0;
                if (!window.__latHooked) {
                    window.__latHooked = true;
                    document.addEventListener('keydown', () => { window.__latT0 = performance.now(); }, true);
                    document.addEventListener('input', () => {
                        const t0 = window.__latT0;
                        requestAnimationFrame(() => setTimeout(() => window.__lat.push(performance.now() - t0), 0));
                    }, true);
                }
                const mid = Math.floor(DocumentModel.blocks.length / 2);
                if (m === 'source') {
                    const v = sourceEditor.value; const at = v.indexOf('\n', Math.floor(v.length / 2));
                    sourceEditor.focus(); sourceEditor.setSelectionRange(at, at);
                } else {
                    goToModelBlock(mid);
                }
            }, mode);
            await sleep(800);
            if (mode === 'preview') {
                // Put the caret at the end of a text line in the middle, by a real click.
                const pt = await app.page.evaluate(() => {
                    const vh = innerHeight;
                    for (const b of document.querySelectorAll('#editor .block')) {
                        const r = b.getBoundingClientRect();
                        if (r.top > vh * 0.3 && r.bottom < vh * 0.8 && (b.textContent || '').trim().length > 20) return { x: r.right - 4, y: r.top + r.height / 2 };
                    }
                    return null;
                });
                if (pt) await app.page.mouse.click(pt.x, pt.y);
                await sleep(300);
            }
            for (let i = 0; i < 25; i++) {
                await app.page.keyboard.type('a');
                await until(() => app.page.evaluate((n) => window.__lat.length >= n, i + 1), 3000, 5);
            }
            const s = (await app.page.evaluate(() => window.__lat)).slice(3);
            console.log(mode + ' typing: keydown -> next frame median ' + Math.round(median(s)) + ' ms, p90 ' + Math.round(p90(s)) + ' ms, max ' + Math.round(Math.max(...s)) + ' ms (' + s.length + ' keys)');
        }
        await sleep(1500);
    }
} catch (e) {
    console.error('probe stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    clearTimeout(hardStop);
}
try {
    const lines = fs.readFileSync(profileFile('perf.log'), 'utf8').split(/\r?\n/);
    if (process.argv.includes('full')) { for (const l of lines) if (l.trim()) console.log('  ' + l.trim()); }
    else for (const l of lines) if (/Main entered|page reported ready|requested file|open book|PROBE|FRAME|LONGTASK|load done|tab switch|session restore|template navigation|WebView2 controller/.test(l)) console.log('  ' + l.trim());
} catch (e) { console.log('no perf.log: ' + e.message); }
