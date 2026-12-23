/**
 * Crash recovery, the page's half (0.30.3): what the page tells the host about unsaved text.
 * The host's half, and the text coming back, is crash-recovery-app.mjs.
 *
 * Headless, the real page, a long document (tests/large-scroll-mixed.md) in the hardest layout
 * first, and real keys:
 *   one copy after typing pauses, none per keystroke or for moving the caret, exactly the text
 *   a save would write; "clean" once undone or saved; typing that never pauses is still copied;
 *   each message carries the number of the document it is about.
 * And the defect found on the way: an unsaved text over 96 KB, loaded back into the page, came
 * back marked saved, so closing its tab asked nothing.
 */
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}

// As the host sends it: \n line ends, no blank lines at the end.
const BODY = fs.readFileSync(path.join(appDir, 'tests', 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/body') {
        if (u.searchParams.has('slow')) await sleep(800);
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(BODY);
    }
    const f = path.join(appDir, decodeURIComponent(u.pathname));
    if (!f.startsWith(appDir) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 20000 });
const deadline = setTimeout(() => {
    console.error('RECOVERY COPY: deadline');
    try { browser.process().kill('SIGKILL'); } catch (e) {}
    process.exit(3);
}, 80000);
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1200, height: 850 });
    await page.evaluateOnNewDocument(() => {
        window.__rec = []; window.__stats = ''; const on = [];
        window.chrome = window.chrome || {};
        window.chrome.webview = {
            postMessage(m) {
                if (typeof m !== 'string') return;
                if (m.startsWith('recovery_')) window.__rec.push(m);
                if (m.startsWith('stats:')) window.__stats = m;
            },
            addEventListener(k, f) { if (k === 'message') on.push(f); }
        };
        window.__host = (m) => on.forEach(f => f({ data: m }));
    });
    await page.goto(base + '/TypoZen_Template.html', { waitUntil: 'load' });
    await page.waitForFunction(() => typeof noteRecoveryCopy === 'function' && typeof handleCommand === 'function', { timeout: 15000 });
    const host = (...m) => page.evaluate((a) => a.forEach(x => window.__host(x)), m);
    const reset = () => page.evaluate(() => { window.__rec = []; });
    // [kind, gen, text], whole
    const rec = async () => (await page.evaluate(() => window.__rec)).map(m => {
        if (m.startsWith('recovery_clean:')) return ['clean', m.slice(15)];
        const bar = m.indexOf('|'); return ['text', m.slice(14, bar), m.slice(bar + 1)];
    });
    const kinds = (r) => r.map(x => x[0] + ':' + x[1]).join(' ');
    const dirty = () => page.evaluate(() => window.__stats.split(',')[3] === 'true');
    const text = () => page.evaluate(() => getMarkdownContent(false));

    console.log('=== a long unsaved text loaded back into the page is still unsaved ===');
    await host('doc_gen:11', 'fetch_and_load:' + base + '/body|dirty=1');
    await sleep(3500);
    let r = await rec();
    assert(await dirty(), 'it shows as unsaved');
    assert(r.length && r[r.length - 1][1] === '11' && r[r.length - 1][2] === BODY, 'and its text is copied whole (' + kinds(r) + ')');
    await reset();
    await host('doc_gen:12', 'fetch_and_load:' + base + '/body');
    await sleep(3000);
    r = await rec();
    assert(!await dirty() && kinds(r) === 'clean:12', 'opened from disk, it is saved, and says so once (' + kinds(r) + ')');
    await reset();
    await host('doc_gen:13', 'fetch_and_load:' + base + '/body?slow|dirty=1');
    await sleep(100);
    await host('doc_gen:14', 'load_content:# Second\n\nsmall');
    await sleep(3200);
    r = await rec();
    assert(await text() === '# Second\n\nsmall' && kinds(r) === 'clean:14', 'overtaken by another document, it does not land on that one (' + kinds(r) + ')');
    await reset();
    await host('doc_gen:15', 'load_content:# Small\n\ntext', 'mark_dirty');
    await sleep(2800);
    r = await rec();
    assert(kinds(r) === 'text:15', 'a short unsaved text is never called clean on its way in (' + kinds(r) + ')');

    let gen = 20;
    for (const [label, cmds] of [
        ['two pages', ['view_set:mode:preview', 'view_set:columns:2', 'view_set:scroll:pagination']],
        ['one column, scrolling', ['view_set:mode:preview', 'view_set:columns:1', 'view_set:scroll:scroll']],
        ['Source', ['view_set:mode:source']]]) {
        console.log('\n=== typing in the long document: ' + label + ' ===');
        gen++;
        await host('doc_gen:' + gen, 'fetch_and_load:' + base + '/body');
        await sleep(1200);
        for (const c of cmds) { await page.evaluate((x) => handleCommand(x), c); await sleep(300); }
        await sleep(700);
        const at = async () => page.evaluate(() => {
            if (state.mode === 'source') {
                sourceEditor.focus();
                const p = sourceEditor.value.indexOf('row 1796') + 8;
                sourceEditor.setSelectionRange(p, p);
                return true;
            }
            const el = [...document.querySelectorAll('#editor .block')].find(b => /row 1796$/.test(b.innerText.trim()));
            if (!el) { goToModelBlock(1500); return false; }
            focusBlock(el, el.innerText.length);
            return true;
        });
        let there = false;
        for (let i = 0; i < 12 && !there; i++) { there = await at(); if (!there) await sleep(500); }
        assert(there, 'caret at line 1796');
        await sleep(700); await reset();
        await page.keyboard.type(' typed here', { delay: 60 });
        r = await rec();
        assert(r.length === 0, 'nothing is sent while typing');
        await sleep(3000);
        r = await rec();
        const want = BODY.replace('row 1796\n', 'row 1796 typed here\n');
        assert(kinds(r) === 'text:' + gen && r[0][2] === want, 'one copy after the pause, exactly the document with those words (' + kinds(r) + ')');
        await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
        await sleep(2600);
        assert((await rec()).length === 1, 'moving the caret sends nothing');
        if (label === 'one column, scrolling') {
            await host('save_success');
        } else {
            for (let i = 0; i < 25 && await text() !== BODY; i++) {
                await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control');
                await sleep(40);
            }
            assert(await text() === BODY, 'undone back to the file');
        }
        await sleep(1800);
        r = await rec();
        assert(r[r.length - 1][0] === 'clean' && r[r.length - 1][1] === String(gen), 'then the copy is let go (' + kinds(r) + ')');
    }

    console.log('\n=== typing that never pauses, and what it costs ===');
    const o = await page.evaluate(() => {
        const now = Date.now, st = window.setTimeout, ct = window.clearTimeout;
        let clock = 0, q = [], id = 1; const fired = [];
        const run = (to) => {
            for (;;) {
                q.sort((a, b) => a.at - b.at);
                if (!q.length || q[0].at > to) break;
                const j = q.shift(); clock = j.at; const n = window.__rec.length; j.f();
                if (window.__rec.length > n) fired.push(clock / 1000);
            }
            clock = to;
        };
        Date.now = () => 1e12 + clock;
        window.setTimeout = (f, ms) => { q.push({ id, at: clock + ms, f }); return id++; };
        window.clearTimeout = (i) => { q = q.filter(x => x.id !== i); };
        try {
            recoveryDocumentLoaded();
            for (let s = 0; s < 65; s++) { noteRecoveryCopy('k' + s, true); run(clock + 1000); }
        } finally { Date.now = now; window.setTimeout = st; window.clearTimeout = ct; }
        const a = 'x'.repeat(4999999); recoveryDocumentLoaded(); noteRecoveryCopy(a + 'a', true);
        const t = performance.now();
        for (let i = 0; i < 20; i++) noteRecoveryCopy(a + String.fromCharCode(98 + i), true);
        const ms = (performance.now() - t) / 20;
        recoveryDocumentLoaded();
        return { fired, ms };
    });
    assert(o.fired.join() === '30,60', 'a copy every 30 s (' + o.fired.join() + ')');
    console.log('  ..   ' + o.ms.toFixed(2) + ' ms for 5 MB of text');
    assert(o.ms < 25, 'keeping note of 5 MB of text costs less than a frame or two');
} catch (e) {
    failed++;
    console.error('  FAIL ' + (e && e.stack || e));
} finally {
    clearTimeout(deadline);
    await browser.close();
    server.close();
}
console.log(`passed=${passed} failed=${failed}`);
if (failed) { console.log('RECOVERY COPY FAILED'); process.exit(1); }
console.log('RECOVERY COPY PASSED');
