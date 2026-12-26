/**
 * Read Aloud, whichever voice reads and whatever is open: the faults that came from a voice or a kind
 * of document having its own path (2026-12-25). Headless; the voices are stand-ins that record what
 * they are asked to say, and how many sound at once.
 *
 *   node tests/read-aloud-paths-browser.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const here = path.dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;
const check = (c, msg, got) => { if (c) { passed++; console.log('  OK   ' + msg); } else { failed++; console.error('  FAIL ' + msg + (got === undefined ? '' : ': ' + JSON.stringify(got))); } };
const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 30000 });
const deadline = setTimeout(() => { console.error('READ ALOUD PATHS: deadline'); try { browser.process().kill('SIGKILL'); } catch (e) {} process.exit(3); }, 90000);

async function open() {
    // A browser of its own, as far as storage goes: pages that share it take each other's voice.
    const page = await (await browser.createBrowserContext()).newPage();
    await page.setViewport({ width: 1300, height: 900 });
    page.on('pageerror', e => check(false, 'the page threw', e.message));
    await page.evaluateOnNewDocument(() => {
        window.__posts = [];
        window.chrome = { webview: { postMessage: m => window.__posts.push(String(m)), addEventListener() {}, removeEventListener() {} } };
    });
    await page.goto('file:///' + path.join(here, '..', 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof speakSelection === 'function' && typeof finishLoadContent === 'function', { timeout: 15000 });
    await page.evaluate(() => {
        window.wait = ms => new Promise(r => setTimeout(r, ms));
        // Until n pieces have been said: a fixed wait was too short with other tests running (2026-12-25).
        window.saying = async n => { for (let i = 0; i < 200 && window.__said.length < n; i++) await wait(5); };
        window.plays = () => window.__posts.filter(p => p.startsWith('host_tts_play:')).map(p => JSON.parse(p.slice(14)).text);
        // Kokoro: `make` ms for each piece, `say` ms to say it.
        window.kokoro = (make, say) => {
            window.__said = []; window.__most = 0; let on = 0;
            _isKokoroReady = true; _kokoroVoice = 'af_heart'; _kokoroMade = new Map();
            _kokoroEngine = { generate: async (t, o) => { await wait(typeof make === 'function' ? make(t) : make); const audio = new Float32Array(10); audio.text = t; audio.voice = o.voice; return { audio, sampling_rate: 24000 }; } };
            _audioCtx = {
                state: 'running', async suspend() { this.state = 'suspended'; }, async resume() { this.state = 'running'; },
                createBuffer: () => { const b = { getChannelData: () => ({ set: a => { b.text = a.text; b.voice = a.voice; } }) }; return b; },
                createBufferSource: () => { let t = 0, live = false; const s = { connect() {}, start() { live = true; on++; window.__most = Math.max(window.__most, on); window.__said.push(s.buffer.text); t = setTimeout(() => { if (live) { live = false; on--; } if (s.onended) s.onended(); }, say); }, stop() { clearTimeout(t); if (live) { live = false; on--; } } }; return s; }
            };
        };
        window.load = async (text, columns, paged) => {
            stopReading(); setSourceDocExt('md');
            if (state.mode !== 'preview') handleCommand('view_set:mode:preview');
            finishLoadContent(text, false, false);
            await wait(300);
            getSelection().removeAllRanges();
        };
    });
    return page;
}

try {
    await Promise.all([
        // ---- the voices
        (async () => {
            const page = await open();
            const r = await page.evaluate(async () => {
                const out = {};
                await load('Alpha first paragraph.\n\nBravo second paragraph.\n\n---\n\nCharlie third paragraph.\n');
                kokoro(1, 60);
                speakSelection(); await saying(2);           // the second is playing, the third made ahead
                readAloudSkip(-1); await saying(3);
                out.previous = window.__said.slice(); stopReading();
                // PDF-like: paragraphs that are elements, with no block
                const els = ['One page text.', 'Two page text.', 'Three page text.'].map((t, i) => { const d = document.createElement('div'); d.textContent = t; d.dataset.pdfPage = '0'; return d; });
                window.tzPdfActive = true; const real = [window.tzPdfBlocks, window.tzPdfReadStart, window.tzPdfTextFromCaret, window.tzPdfReadFocus];
                window.__shown = [];
                window.tzPdfBlocks = () => els; window.tzPdfReadStart = () => 0; window.tzPdfTextFromCaret = () => null; window.tzPdfReadFocus = el => window.__shown.push(el.textContent);
                kokoro(1, 60);
                speakSelection(); await saying(2); readAloudSkip(-1); await saying(3);
                out.pdf = window.__said.slice(); out.pdfShown = window.__shown.slice(); stopReading();
                // Previous past where it began, and a change of voice, in a PDF
                kokoro(1, 400); window.__posts = [];
                window.tzPdfReadStart = () => 1; speakSelection(); await saying(1); readAloudSkip(-1); await saying(2);
                out.pdfBefore = window.__said.slice();
                window.setKokoroVoice('windows_voice', 'Microsoft Hazel'); await wait(60);
                out.pdfVoice = plays(); stopReading();
                window.tzPdfActive = false; [window.tzPdfBlocks, window.tzPdfReadStart, window.tzPdfTextFromCaret, window.tzPdfReadFocus] = real;

                // Look Up's speaker during a reading
                kokoro(1, 300); speakSelection(); await wait(60); startReading('word'); await wait(60);
                out.word = { most: window.__most, last: window.__said[window.__said.length - 1] }; stopReading();
                kokoro(1, 300); speakSelection(); await wait(60); speakWordKokoro('bf_emma', 'word'); await wait(60);
                out.wordOther = { most: window.__most, voice: _kokoroVoice }; stopReading();

                // One Windows voice to another: the paragraph again, in the new one
                _isKokoroReady = false; window.setKokoroVoice('windows_voice', 'Microsoft Hazel');
                window.__posts = []; speakSelection(); nativeTTSFinished(); await wait(30);
                window.setKokoroVoice('windows_voice', 'Microsoft George'); await wait(60);
                out.windows = plays(); out.stops = window.__posts.filter(p => p === 'host_tts_stop').length; stopReading();

                // The Voice Sampler: silent while it is open, then the paragraph again
                window.__posts = []; speakSelection(); nativeTTSFinished(); window.holdReading(true); await wait(30);
                const held = plays().length; window.holdReading(false); await wait(30);
                out.held = { held, plays: plays() }; stopReading();

                // A sentence slow to make is waited for, not left out
                await load('A short first. ' + 'This second sentence is a good deal longer than the first one and takes its time to be made, as they do. '.repeat(3) + '\n\nNext paragraph.\n');
                kokoro(t => /second/.test(t) ? 150 : 1, 5); speakSelection();
                const all = _ttsCurrent.text; await wait(1500);
                const flat = s => s.replace(/\s+/g, '');
                out.slow = flat(window.__said.join('')).startsWith(flat(all)); out.slowSaid = window.__said;
                stopReading();

                // A selection: its lines, one after another, Next by a line
                window.setKokoroVoice('windows_voice', 'Microsoft Hazel');
                await load('One line.\n\nTwo line.\n\nThree line.\n\nFour line.');
                const b = [...document.querySelectorAll('#editor .block')].filter(x => x.textContent.trim());
                getSelection().setBaseAndExtent(b[0], 0, b[2], b[2].childNodes.length); await wait(30);
                window.__posts = []; speakSelection(); await wait(20); readAloudSkip(1); await wait(20);
                window.setKokoroVoice('windows_voice', 'Microsoft George'); await wait(60); nativeTTSFinished(); nativeTTSFinished(); await wait(20);
                out.selection = { plays: plays(), on: isPlaying };
                // A page that opens partway through a paragraph: from the words on it, and it stays
                await load('A short one.\n\n' + 'Words that go on and on until they need another page or two. '.repeat(400) + '\n\nThe last one.');
                handleCommand('view_set:columns:2'); handleCommand('view_set:scroll:pagination'); await wait(700);
                PageMap.goto(PageMap.current() + 1); await wait(700);
                const page = PageMap.current ? PageMap.current() : editor.scrollLeft, left = editor.scrollLeft;
                window.__posts = []; speakSelection(); await wait(700);
                out.inside = { page, said: (plays()[0] || '').length, all: 400 * 61, moved: Math.round(editor.scrollLeft - left), left };
                stopReading(); handleCommand('view_set:columns:1'); handleCommand('view_set:scroll:scroll'); await wait(300);
                return out;
            });
            check(r.inside.left > 0 && r.inside.said > 100 && r.inside.said < r.inside.all - 300 && r.inside.moved === 0, 'a page opening inside a paragraph is read from its first words, and stays', r.inside);
            check(JSON.stringify(r.previous.map(t => t[0])) === '["A","B","A"]', 'Previous says the paragraph before', r.previous);
            check(JSON.stringify(r.pdf.map(t => t[0])) === '["O","T","O"]', 'and in a PDF', r.pdf);
            check(r.pdfShown.length === 3 && r.pdfShown[2] === 'One page text.', 'which is the one it shows', r.pdfShown);
            check(r.pdfBefore[1] === 'One page text.', 'a PDF goes back past where the reading began', r.pdfBefore);
            check(r.pdfVoice[0] === 'One page text.', 'and goes on from its paragraph in a new voice', r.pdfVoice);
            check(r.word.most === 1 && r.word.last === 'word', 'a word said during a reading is heard alone', r.word);
            check(r.wordOther.most === 1 && r.wordOther.voice === 'af_heart', 'also in another voice, the reading voice kept', r.wordOther);
            check(JSON.stringify(r.windows.map(t => t[0])) === '["A","B","B"]' && r.stops === 0, 'a new Windows voice says the paragraph again', [r.windows, r.stops]);
            check(r.held.held === 2 && r.held.plays.length === 3 && r.held.plays[2] === r.held.plays[1], 'the Voice Sampler holds the reading, then it says the paragraph again', r.held);
            check(r.slow, 'a sentence slow to make is not left out', r.slowSaid);
            check(JSON.stringify(r.selection.plays) === '["One line.","Two line.","Two line.","Three line."]' && !r.selection.on,
                'a selection is read line by line, and only it, through Next and a new voice', r.selection);
            await page.close();
        })(),
        // ---- long documents
        (async () => {
            const page = await open();
            const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');
            const r = await page.evaluate(async (md) => {
                const out = {};
                await load(md);
                window.setKokoroVoice('windows_voice', 'Microsoft Hazel');
                ensureModelBlockVisible(2000, { topPad: 60 }); await wait(500);
                getSelection().removeAllRanges();
                out.top = currentReadingBlock(); out.blocks = DocumentModel.blocks.length;
                const t0 = performance.now(); speakSelection(); out.ms = Math.round(performance.now() - t0);
                out.windows = _ttsCurrent.at; out.reaches = _ttsChunks[_ttsChunks.length - 1].at;
                stopReading();
                // the narrator, its service stubbed
                window.__asked = [];
                window.fetch = async (u, i) => { if (/render$/.test(u)) window.__asked.push(...JSON.parse(i.body).blocks.map(b => b.text)); return new Response('{"items":[]}'); };
                ensureModelBlockVisible(2000, { topPad: 60 }); await wait(300); getSelection().removeAllRanges();
                const at = whatToRead();
                out.narratorAt = at.at; out.same = at.at === currentReadingBlock() || !DocumentModel.blocks[currentReadingBlock()].raw.trim();
                window.setNarratorSettings({ cast: { anna: 'v' } });
                const t1 = performance.now(); narrationBatches(at.list, at.at, 15, true, null, nearbyParagraphs(at.list, at.at)); out.castMs = Math.round(performance.now() - t1);
                window.setNarratorSettings({});
                startQwenNarration('http://narrator.stub'); await wait(100);
                out.asked = window.__asked[0]; out.first = narrationText(at.list.slice(at.at).find(p => hasWords(p.text)));
                stopReading();
                // Another document while it reads: the reading goes on, the new document stays put
                window.__posts = []; speakSelection(); await wait(50);
                finishLoadContent('# Another\n\n' + 'Text of the other document.\n\n'.repeat(400), false, false); await wait(300);
                mainContainer.scrollTop = 0; nativeTTSFinished(); await wait(400);
                out.other = { on: isPlaying, said: plays().length, scroll: mainContainer.scrollTop, painted: document.querySelectorAll('.tts-active').length };
                stopReading();
                return out;
            }, md);
            check(r.blocks > 2000 && r.windows >= r.top && r.windows < r.top + 5, 'a long document is read from what is on screen', r);
            check(r.reaches > r.blocks - 20, 'to its end', r);
            check(r.same && r.first.replace(/\s+/g, ' ').startsWith(r.asked.replace(/\s+/g, ' ')), 'by a narrator from the same place', r);
            check(r.ms < 150 && r.castMs < 400, 'without holding the page up (' + r.ms + ' ms, ' + r.castMs + ' ms with a cast)', r);
            check(r.other.on && r.other.said === 2 && r.other.scroll === 0 && !r.other.painted, 'opening another document leaves that one alone', r.other);
            await page.close();
        })(),
        // ---- a long book in two pages
        (async () => {
            const page = await open();
            const r = await page.evaluate(async () => {
                const out = {};
                const docs = [], toc = [];
                for (let c = 1; c <= 60; c++) {
                    let h = '<h1>Chapter ' + c + '</h1>';
                    for (let p = 1; p <= 60; p++) h += '<p>Chapter ' + c + ' paragraph ' + p + ', with <i>enough</i> words in it to fill a line or two of the page, as most have.<br/>And a second line.</p>';
                    docs.push({ href: 'c' + c + '.xhtml', dir: '', html: '<html><body>' + h + '</body></html>' });
                    toc.push({ title: 'Chapter ' + c, href: 'c' + c + '.xhtml', depth: 0 });
                }
                handleCommand('view_set:columns:2'); handleCommand('view_set:pages:on');
                loadBookPayload({ title: 'B', author: 'A', assets: '', css: [], toc: toc, docs: docs });
                await wait(1500);
                window.setKokoroVoice('windows_voice', 'Microsoft Hazel'); getSelection().removeAllRanges();
                out.paged = isPaginatedLayout(); out.mounted = document.querySelectorAll('#editor .block').length; out.blocks = DocumentModel.blocks.length;
                window.__posts = []; speakSelection(); await wait(100);
                out.queued = _ttsChunks.length + 1;
                // near the end of what is on the page, and over the edge
                const last = [...document.querySelectorAll('#editor .block')].pop(), at = DocumentModel.modelIndexOfEl(last);
                _ttsChunks = _ttsChunks.filter(c => c.at >= at); nativeTTSFinished(); await wait(700); nativeTTSFinished(); await wait(1200);
                const lit = document.querySelector('#editor .tts-active');
                out.over = { want: at + 1, lit: lit && DocumentModel.modelIndexOfEl(lit), onPage: !!lit && lit.getBoundingClientRect().left < innerWidth && lit.getBoundingClientRect().right > 0 };
                out.said = plays();
                stopReading();
                return out;
            });
            check(r.paged && r.mounted < r.blocks, 'a 60-chapter book shows a part of itself, in pages', r);
            check(r.queued === r.blocks, 'and is read to its last paragraph', r);
            check(r.over.lit === r.over.want && r.over.onPage, 'the pages follow past the part they began with', r.over);
            check(r.said.every(t => /^Chapter \d+$/.test(t) || /have\.\nAnd a second line\.$/.test(t)) && r.said.some(t => /second/.test(t)), 'a line break keeps words apart', r.said);
            await page.close();
        })()
    ]);
} catch (e) { failed++; console.error('  FAIL ' + (e && e.stack || e)); }
finally { clearTimeout(deadline); await browser.close(); }
console.log('passed=' + passed + ' failed=' + failed);
console.log(failed ? 'READ ALOUD PATHS FAILED' : 'READ ALOUD PATHS PASSED');
process.exit(failed ? 1 : 0);
