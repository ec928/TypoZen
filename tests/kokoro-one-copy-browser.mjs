/**
 * Kokoro's model is on this disk once. The engine saves what it fetches in the browser's cache,
 * which kept a second copy of the model, 310 MB, on every PC with the voices, and removing the
 * extension left it there (2026-12-20). Nothing measured disk use, so nobody saw it.
 *
 * Headless, over http (a file:// page has no caches). The real page and the real
 * js/kokoro-worker.js; the engine is a stand-in that caches exactly as kokoro-js 1.2.1 does,
 * under both its names. KOKORO_WORKER=<path to an older worker> is the control: it must fail.
 */
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER = process.env.KOKORO_WORKER || path.join(appDir, 'js', 'kokoro-worker.js');
let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}

const ENGINE = `
async function cached(name, url) {
    const cache = await caches.open(name);
    const hit = await cache.match(url);
    if (hit) return hit.arrayBuffer();
    const bytes = await (await fetch(url)).arrayBuffer();
    await cache.put(url, new Response(bytes.slice(0)));
    return bytes;
}
export const env = { set wasmPaths(v) {}, get wasmPaths() { return ''; } };
export class KokoroTTS {
    static async from_pretrained() {
        const model = await cached('transformers-cache', '/ext/model.onnx');
        if (model.byteLength !== 4194304) throw new Error('model is ' + model.byteLength + ' bytes');
        return new KokoroTTS();
    }
    async generate(text, o) {
        const voice = await cached('kokoro-voices', '/ext/' + o.voice + '.bin');
        return { audio: new Float32Array(voice.byteLength).fill(0.1), sampling_rate: 24000 };
    }
}`;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const send = (type, body) => { res.writeHead(200, { 'Content-Type': type }); res.end(body); };
    if (p === '/ext/engine.js') return send('text/javascript', ENGINE);
    if (p === '/ext/model.onnx') return send('application/octet-stream', Buffer.alloc(4194304, 7));
    if (p.startsWith('/ext/')) return send('application/octet-stream', Buffer.alloc(2048, 3));
    if (p === '/js/kokoro-worker.js') return send('text/javascript', fs.readFileSync(WORKER));
    const f = path.join(appDir, p);
    if (!f.startsWith(appDir) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    send(TYPES[path.extname(f)] || 'application/octet-stream', fs.readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port + '/';

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 20000 });
const deadline = setTimeout(() => {
    console.error('KOKORO ONE COPY: deadline');
    try { browser.process().kill('SIGKILL'); } catch (e) {}
    process.exit(3);
}, 40000);
try {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
        window.chrome = window.chrome || {};
        window.chrome.webview = { postMessage() {}, addEventListener() {} };
        if (!navigator.gpu) Object.defineProperty(navigator, 'gpu', { value: {} });
    });
    await page.goto(base + 'TypoZen_Template.html', { waitUntil: 'load' });
    await page.waitForFunction(() => typeof setupKokoro === 'function' && typeof setKokoroExtension === 'function', { timeout: 15000 });

    const spoke = await page.evaluate(async (ext) => {
        _kokoroExt = { base: ext, model: 'm', dtype: 'fp16' };
        await setupKokoro(true);
        if (!_isKokoroReady) return null;
        const a = await _kokoroEngine.generate('Hello.', { voice: 'af_heart', speed: 1 });
        return a.audio.length;
    }, base + 'ext/');
    assert(spoke === 2048, 'the engine loads its model and a voice, and speaks (' + spoke + ')');
    const kept = await page.evaluate(() => caches.keys());
    assert(kept.length === 0, 'and leaves no copy in the browser cache (' + JSON.stringify(kept) + ')');

    // What builds up to 0.30.2 left behind, and another cache that is not Kokoro's.
    const plant = () => page.evaluate(async () => {
        for (const n of ['transformers-cache', 'kokoro-voices', 'not-kokoro'])
            await (await caches.open(n)).put('/ext/old', new Response(new Uint8Array(4096)));
    });
    const left = async () => {
        let keys = [];
        for (let i = 0; i < 50; i++) {
            keys = await page.evaluate(() => caches.keys());
            if (keys.length <= 1) break;
            await new Promise(r => setTimeout(r, 200));
        }
        return JSON.stringify(keys);
    };
    await plant();
    await page.evaluate(() => {
        window.__terminated = false;
        const w = _kokoroWorker, end = w.terminate.bind(w);
        w.terminate = () => { window.__terminated = true; end(); };
        window.setKokoroExtension('none');
    });
    assert(await left() === '["not-kokoro"]', 'with Kokoro removed, the old copies go and nothing else does');
    assert(await page.evaluate(() => window.__terminated && !_isKokoroReady && !_kokoroExt), 'and the engine is off the graphics card');

    await plant();
    await page.evaluate((ext) => { _kokoroVoice = 'windows_voice'; window.setKokoroExtension(ext + '|m|fp16'); }, base + 'ext/');
    assert(await left() === '["not-kokoro"]', 'with Kokoro installed, the old copies go too');
} catch (e) {
    failed++;
    console.error('  FAIL ' + (e && e.stack || e));
} finally {
    clearTimeout(deadline);
    await browser.close();
    server.close();
}
console.log(`passed=${passed} failed=${failed}`);
if (failed) { console.log('KOKORO ONE COPY FAILED'); process.exit(1); }
console.log('KOKORO ONE COPY PASSED');
