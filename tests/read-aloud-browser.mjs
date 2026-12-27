/**
 * Read Aloud: what is said, by which voice, and the bar.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, appDir } from './page-suite.mjs';

// Read Aloud, whichever voice reads and whatever is open: the faults that came from a voice or a kind
// of document having its own path (2026-12-25). Headless; the voices are stand-ins that record what
// they are asked to say, and how many sound at once.
async function voices(page) {
    await page.waitForFunction(() => typeof speakSelection === 'function' && typeof finishLoadContent === 'function', { timeout: 15000 });
    await page.evaluate(() => {
        window.wait = ms => new Promise(r => setTimeout(r, ms));
        // Until n pieces have been said: a fixed wait was too short with other tests running (2026-12-25).
        window.saying = async n => { for (let i = 0; i < 200 && window.__said.length < n; i++) await wait(5); };
        window.plays = () => window.__sent.filter(p => p.startsWith('host_tts_play:')).map(p => JSON.parse(p.slice(14)).text);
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
}
group('From any file: the voices', { width: 1300, host: true }, async ({ page, ok: check }) => {
    await voices(page);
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
        kokoro(1, 400); window.__sent = [];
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
        window.__sent = []; speakSelection(); nativeTTSFinished(); await wait(30);
        window.setKokoroVoice('windows_voice', 'Microsoft George'); await wait(60);
        out.windows = plays(); out.stops = window.__sent.filter(p => p === 'host_tts_stop').length; stopReading();

        // The Voice Sampler: silent while it is open, then the paragraph again
        window.__sent = []; speakSelection(); nativeTTSFinished(); window.holdReading(true); await wait(30);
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
        window.__sent = []; speakSelection(); await wait(20); readAloudSkip(1); await wait(20);
        window.setKokoroVoice('windows_voice', 'Microsoft George'); await wait(60); nativeTTSFinished(); nativeTTSFinished(); await wait(20);
        out.selection = { plays: plays(), on: isPlaying };
        // A page that opens partway through a paragraph: from the words on it, and it stays
        await load('A short one.\n\n' + 'Words that go on and on until they need another page or two. '.repeat(400) + '\n\nThe last one.');
        handleCommand('view_set:layout:pages'); await wait(700);
        PageMap.goto(PageMap.current() + 1); await wait(700);
        const page = PageMap.current ? PageMap.current() : editor.scrollLeft, left = editor.scrollLeft;
        window.__sent = []; speakSelection(); await wait(700);
        out.inside = { page, said: (plays()[0] || '').length, all: 400 * 61, moved: Math.round(editor.scrollLeft - left), left };
        stopReading(); handleCommand('view_set:layout:scroll'); await wait(300);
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
});
group('From any file: long documents', { width: 1300, host: true }, async ({ page, ok: check }) => {
    await voices(page);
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
        window.__sent = []; speakSelection(); await wait(50);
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
});
group('From any file: a long book in two pages', { width: 1300, host: true }, async ({ page, ok: check }) => {
    await voices(page);
    const r = await page.evaluate(async () => {
        const out = {};
        const docs = [], toc = [];
        for (let c = 1; c <= 60; c++) {
            let h = '<h1>Chapter ' + c + '</h1>';
            for (let p = 1; p <= 60; p++) h += '<p>Chapter ' + c + ' paragraph ' + p + ', with <i>enough</i> words in it to fill a line or two of the page, as most have.<br/>And a second line.</p>';
            docs.push({ href: 'c' + c + '.xhtml', dir: '', html: '<html><body>' + h + '</body></html>' });
            toc.push({ title: 'Chapter ' + c, href: 'c' + c + '.xhtml', depth: 0 });
        }
        handleCommand('view_set:layout:pages');
        loadBookPayload({ title: 'B', author: 'A', assets: '', css: [], toc: toc, docs: docs });
        await wait(1500);
        window.setKokoroVoice('windows_voice', 'Microsoft Hazel'); getSelection().removeAllRanges();
        out.paged = isPaginatedLayout(); out.mounted = document.querySelectorAll('#editor .block').length; out.blocks = DocumentModel.blocks.length;
        window.__sent = []; speakSelection(); await wait(100);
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
});

// The reading bar: it shows and hides with the host's state, repaints from it,
// and each button does its job -- page actions in the page, the rest as messages to the
// host. Headless; the host is played by a stub.
group('The reading bar', { width: 1100, height: 700 }, async ({ page, ok: assert }) => {
    const shots = process.env.READ_BAR_SHOTS || '';
    await page.waitForFunction(() => typeof finishLoadContent === 'function' && typeof window.setReadBar === 'function', { timeout: 15000 });
    await page.evaluate(() => {
        window.__sent = []; window.__calls = [];
        const real = window.chrome && window.chrome.webview && window.chrome.webview.postMessage;
        window.chrome = window.chrome || {};
        window.chrome.webview = window.chrome.webview || {};
        window.chrome.webview.postMessage = (m) => { window.__sent.push(String(m)); };
        window.readAloudSkip = (d) => window.__calls.push('skip' + d);
        window.readAloudPause = () => window.__calls.push('pause');
        finishLoadContent('# Chapter\n\n' + 'A paragraph to read aloud. '.repeat(40) + '\n\nAnother one.\n', false, false);
    });
    const bar = () => page.evaluate(() => {
        const el = document.getElementById('tzReadBar');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
            hidden: el.hidden || getComputedStyle(el).display === 'none',
            voice: el.querySelector('.rb-voice-name').textContent,
            speed: el.querySelector('.rb-speed').textContent,
            play: el.querySelector('.rb-play').title,
            chapter: el.querySelector('.rb-chapter').getAttribute('aria-pressed'),
            slowerDisabled: el.querySelector('[data-a="slower"]').disabled,
            box: { x: r.x, y: r.y, w: r.width, h: r.height }
        };
    });

    assert(await bar() === null, 'no bar before a reading');
    await page.evaluate(() => window.setReadBar('{"show":true,"paused":false,"voice":"Breeze: Mary (RP, Breeze)","speed":1,"chapter":false}'));
    let b = await bar();
    assert(b && !b.hidden, 'the bar shows while reading');
    assert(b.voice === 'Breeze: Mary (RP, Breeze)' && b.speed === '×1' && b.play === 'Pause', 'it shows the voice, the speed and Pause (' + JSON.stringify(b) + ')');
    const mid = await page.evaluate(() => { const r = document.getElementById('main-container').getBoundingClientRect(); return r.left + r.width / 2; });
    assert(b.box.y + b.box.h <= 700 && b.box.y > 600 && Math.abs(b.box.x + b.box.w / 2 - mid) < 2, 'it floats at the bottom, centred under the text (' + JSON.stringify(b.box) + ', text centre ' + mid + ')');
    if (shots) await page.screenshot({ path: path.join(shots, 'bar-dark.png') });

    const click = (a) => page.evaluate((a) => document.querySelector('#tzReadBar [data-a="' + a + '"]').click(), a);
    await click('prev'); await click('pause'); await click('next');
    assert(JSON.stringify(await page.evaluate(() => window.__calls)) === '["skip-1","pause","skip1"]', 'Previous, Pause and Next act in the page');
    await click('menu'); await click('chapter');
    await click('faster');
    let posts = await page.evaluate(() => window.__sent.filter(p => p.startsWith('host_read_bar:')));
    assert(JSON.stringify(posts) === '["host_read_bar:menu","host_read_bar:chapter","host_read_bar:speed:1.1"]', 'menu, chapter and speed go to the host (' + JSON.stringify(posts) + ')');
    assert((await bar()).speed === '×1.1', 'the speed shows at once');

    await page.evaluate(() => window.setReadBar('{"show":true,"paused":true,"speed":0.5,"chapter":true}'));
    b = await bar();
    assert(b.play === 'Resume' && b.chapter === 'true' && b.slowerDisabled, 'paused: Resume; chapter on; Slower stops at 0.5x');
    assert(await page.evaluate(() => window._tzReadSpeed) === 0.5, 'Kokoro reads at the bar speed');
    if (shots) {
        await page.evaluate(() => { document.documentElement.style.setProperty('--bg', '#FBF8F1'); document.documentElement.style.setProperty('--tx', '#2b2b2b'); document.documentElement.style.setProperty('--border', '#d8d0c0'); });
        await page.screenshot({ path: path.join(shots, 'bar-light.png') });
    }

    const keepCaret = await page.evaluate(() => {
        const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        document.querySelector('#tzReadBar [data-a="next"]').dispatchEvent(ev);
        return ev.defaultPrevented;
    });
    assert(keepCaret, 'pressing the bar does not take the caret');

    // Settings have one home, the File > Read Aloud menu the voice button opens: no Monitor
    // button of its own (2026-10-18).
    assert(await page.evaluate(() => !document.querySelector('#tzReadBar [data-a="monitor"]')), 'no Narration Monitor button on the bar');
    // Speed steps by 0.1, the same list as File > Read Aloud > Speed.
    const steps = await page.evaluate(async () => {
        window.setReadBar('{"speed":1.9}');
        const b = document.querySelector('#tzReadBar [data-a="faster"]');
        b.click(); const a = document.querySelector('#tzReadBar .rb-speed').textContent;
        return { after: a, faster: !document.querySelector('#tzReadBar [data-a="faster"]').disabled };
    });
    assert(steps.after === '×2' && !steps.faster, 'x1.9 + is x2, and + stops there (' + JSON.stringify(steps) + ')');
    // The voice button's tooltip is not left to open behind its menu.
    const tip = await page.evaluate(() => {
        const vb = document.querySelector('#tzReadBar .rb-voice');
        vb.click();
        const during = vb.getAttribute('title');
        vb.dispatchEvent(new MouseEvent('mouseleave'));
        return { during, after: vb.getAttribute('title') };
    });
    assert(tip.during === null && !!tip.after, 'the voice button drops its tooltip while its menu is open (' + JSON.stringify(tip) + ')');

    await page.evaluate(() => window.setReadBar('{"show":false}'));
    assert((await bar()).hidden, 'it goes when the reading stops');
});

// The reading bar's caption: while the bar is up it is the one place a reading says what it is
// doing -- a narrator starting, preparing, catching up, paused, or failed -- with the controls
// that cannot act yet dimmed, and no pop-up on top. Headless; host messages are fed through
// the page's own handler (a stubbed chrome.webview).
//
// 2026-10-17: "Starting the Breeze narrator..." popped up over the bar, the status bar said it
// again, and the bar showed Pause and Next as if playing.
group('Its caption', { width: 1100, height: 760, host: true }, async ({ page, ok: assert }) => {
    const shots = process.env.READ_BAR_SHOTS || '';
    await page.waitForFunction(() => typeof window.__host === 'function' && typeof window.setReadBar === 'function', { timeout: 15000 });
    await page.evaluate(() => {
        setSourceDocExt('md');
        finishLoadContent('A paragraph to read.\n\nAnother one.\n', false, false);
    });
    const look = () => page.evaluate(() => {
        const el = document.getElementById('tzReadBar');
        const cap = el && el.querySelector('.rb-caption');
        const shown = (x) => !!x && getComputedStyle(x).display !== 'none';
        const pop = document.getElementById('kokoro-status');
        const bar = el ? el.getBoundingClientRect() : null;
        const pr = pop ? pop.getBoundingClientRect() : null;
        return {
            caption: shown(cap) ? cap.querySelector('.rb-caption-text').textContent : null,
            progress: shown(cap) && shown(cap.querySelector('.rb-progress')),
            retry: shown(cap) && shown(cap.querySelector('.rb-retry')),
            dimmed: ['prev', 'pause', 'next'].map(a => el.querySelector('[data-a="' + a + '"]').disabled),
            stopOk: !el.querySelector('[data-a="stop"]').disabled,
            popup: pop ? pop.innerText : null,
            popupOverBar: !!(pr && bar && pr.bottom > bar.top - 40 && pr.top < bar.bottom)
        };
    });

    // Read Aloud with Breeze: the host puts the bar up, then reports the start-up.
    await page.evaluate(() => {
        __host('cmd:read_bar:{"show":true,"paused":false,"voice":"Breeze: Mary (RP, Breeze)","speed":1,"chapter":false}');
        __host('cmd:narrator_status:Starting the Breeze narrator: loading the voice model and preparing the graphics card, 18s (usually about 40s).');
        __host('cmd:narrator_starting:{"engine":"Breeze","waited":18,"usual":40}');
    });
    let s = await look();
    assert(s.caption === 'Starting Breeze · 18 s of ~40 s' && s.progress, 'starting: the caption, with progress (' + JSON.stringify(s.caption) + ')');
    assert(s.dimmed.every(Boolean) && s.stopOk, 'starting: Previous, Pause and Next dimmed, Stop works');
    assert(s.popup === null, 'starting: no pop-up while the bar is up');
    if (shots) await page.screenshot({ path: path.join(shots, 'caption-starting.png') });

    await page.evaluate(() => __host('cmd:narrator_starting:{"engine":"Breeze","waited":52,"usual":40}'));
    s = await look();
    assert(/52 s · a first start takes longer/.test(s.caption) && !s.progress, 'past the usual time it says so, without a false progress line');

    // Up: the start caption goes; the page prepares the first passage.
    await page.evaluate(() => { __host('cmd:narrator_status:'); narrWait('is preparing the first passage', 3, 'Preparing'); });
    s = await look();
    assert(s.caption === 'Preparing · 0 s of ~3 s' && s.dimmed.every(Boolean), 'preparing: its own caption, still dimmed (' + JSON.stringify(s.caption) + ')');
    assert(s.popup === null, 'preparing: no pop-up');

    // Playing: no caption, everything live.
    await page.evaluate(() => narrWaitEnd());
    s = await look();
    assert(s.caption === null && !s.dimmed.some(Boolean), 'playing: no caption, controls live');

    // Catching up: said, but Pause and the rest still work.
    await page.evaluate(() => narrWait('is catching up with the next passage', 0, 'Catching up', false));
    s = await look();
    assert(/^Catching up/.test(s.caption) && !s.dimmed.some(Boolean), 'catching up: caption, controls live (' + JSON.stringify(s.caption) + ')');
    await page.evaluate(() => narrWaitEnd());

    // Paused.
    await page.evaluate(() => __host('cmd:read_bar:{"paused":true}'));
    s = await look();
    assert(s.caption === 'Paused' && !s.dimmed.some(Boolean), 'paused: "Paused"');
    await page.evaluate(() => __host('cmd:read_bar:{"paused":false}'));

    // A failed start: the bar stays, says so, offers Retry and Close.
    await page.evaluate(() => __host('cmd:narrate_failed:The narrator did not start.'));
    s = await look();
    assert(/Couldn.t start the narrator/.test(s.caption) && s.retry, 'failed: the reason and Retry, on the bar (' + JSON.stringify(s.caption) + ')');
    if (shots) await page.screenshot({ path: path.join(shots, 'caption-failed.png') });
    await page.evaluate(() => { window.__sent = []; document.querySelector('#tzReadBar [data-a="close"]').click(); });
    const closed = await page.evaluate(() => window.__sent.includes('host_tts_stop'));
    assert(closed, 'Close stops the reading (the host then takes the bar down)');

    // Any other pop-up while reading sits above the bar, not on it.
    await page.evaluate(() => { __host('cmd:read_bar:{"show":true}'); showSpeechNotice('Something else to say.'); });
    s = await look();
    assert(s.popup && !s.popupOverBar, 'a pop-up while reading sits above the bar');

    // No reading: the narrator's start-up is a pop-up, as before.
    await page.evaluate(() => { document.getElementById('kokoro-status')?.remove(); __host('cmd:read_bar:{"show":false}'); __host('cmd:narrator_status:Starting the narrator...'); });
    s = await page.evaluate(() => { const p = document.getElementById('kokoro-status'); return p ? p.innerText : null; });
    assert(s === 'Starting the narrator...', 'with no reading, a pop-up as before');
});

// The narration monitor, for a Windows, online or Kokoro voice: each paragraph reports the text
// the voice is given -- after the respellings -- with the words changed, the voice and the
// speed, and nothing at all while the monitor is closed. Headless; the host is a stub.
group('What was spoken', {}, async ({ page, ok: assert }) => {
    await page.waitForFunction(() => typeof sendTTSPlay === 'function' && typeof window.nlp === 'function', { timeout: 20000 });
    await page.evaluate(() => {
        window.__sent = [];
        window.chrome = window.chrome || {};
        window.chrome.webview = window.chrome.webview || {};
        window.chrome.webview.postMessage = (m) => { window.__sent.push(String(m)); };
        window.setReadBar('{"show":false,"voice":"Windows: Microsoft Hazel","speed":1.25}');
    });
    const monitorPosts = () => page.evaluate(() => window.__sent.filter(p => p.startsWith('host_narr_monitor:')).map(p => JSON.parse(p.substring(18))));
    const line = 'The Harkonnen army came at dawn. She lives by the sea and works in the town.';

    await page.evaluate((l) => { window.setNarrMonitor(false); sendTTSPlay(l); }, line);
    assert((await monitorPosts()).length === 0, 'nothing is reported while the monitor is closed');

    await page.evaluate((l) => { window.setNarrMonitor(true); window.__sent = []; sendTTSPlay(l); }, line);
    const m = (await monitorPosts())[0];
    assert(!!m, 'a paragraph reports itself while the monitor is open');
    const p = m.parts[0];
    const played = await page.evaluate(() => {
        const s = window.__sent.find(x => x.startsWith('host_tts_play:'));
        return s ? JSON.parse(s.substring(14)).text : '';
    });
    assert(p.text === played, 'the monitor shows exactly the text the voice was given (' + JSON.stringify(p.text) + ')');
    assert(/Har-ko-nen/.test(p.text) && /livz/.test(p.text), 'the respellings are in it');
    assert(p.changes.includes('Harkonnen → Har-ko-nen') && p.changes.some(c => /^lives → livz$/.test(c)),
        'and each word changed is listed (' + JSON.stringify(p.changes) + ')');
    assert(m.settings.engine === 'voice' && m.settings.voice === 'Windows: Microsoft Hazel' && m.settings.speed === 1.25,
        'with the voice and the speed (' + JSON.stringify(m.settings) + ')');

    await page.evaluate(() => { window.__sent = []; sendTTSPlay('A plain line with nothing to change.'); });
    assert((await monitorPosts())[0].parts[0].changes.length === 0, 'a line nothing changed lists no changes');
});

// Kokoro's model is on this disk once. The engine saves what it fetches in the browser's cache,
// which kept a second copy of the model, 310 MB, on every PC with the voices, and removing the
// extension left it there (2026-12-20). Nothing measured disk use, so nobody saw it.
//
// Headless, over http (a file:// page has no caches). The real page and the real
// js/kokoro-worker.js; the engine is a stand-in that caches exactly as kokoro-js 1.2.1 does,
// under both its names. KOKORO_WORKER=<path to an older worker> is the control: it must fail.
const WORKER = process.env.KOKORO_WORKER || path.join(appDir, 'js', 'kokoro-worker.js');

/** A stand-in for the voice's engine, model and voices. */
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
const voiceFiles = (url, res) => {
    const p = url.pathname, send = (type, body) => { res.writeHead(200, { 'Content-Type': type }); res.end(body); return true; };
    if (p === '/ext/engine.js') return send('text/javascript', ENGINE);
    if (p === '/ext/model.onnx') return send('application/octet-stream', Buffer.alloc(4194304, 7));
    if (p.startsWith('/ext/')) return send('application/octet-stream', Buffer.alloc(2048, 3));
    if (p === '/js/kokoro-worker.js') return send('text/javascript', fs.readFileSync(WORKER));
};
group('One copy of the voice', { host: true, serve: voiceFiles, before: () => { if (!navigator.gpu) Object.defineProperty(navigator, 'gpu', { value: {} }); } }, async ({ page, base, ok: assert }) => {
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
});

// Changing the voice while reading: the reading goes on in the new voice from the paragraph
// that was playing; choosing a narrator takes Kokoro off the graphics card. Headless; the
// host is a stub, and Kokoro's worker a stand-in that records being terminated.
//
// 2026-10-17: Kokoro (Isabella) was reading, Breeze was chosen; the rest of the reading went
// to a Windows voice while Breeze loaded beside Kokoro on a 12 GB card, and the PC stalled.
group('Changing the voice', { width: 1100 }, async ({ page, ok: assert }) => {
    await page.waitForFunction(() => typeof speakSelection === 'function' && typeof finishLoadContent === 'function', { timeout: 15000 });
    await page.evaluate(() => {
        window.__sent = [];
        window.chrome = window.chrome || {};
        window.chrome.webview = window.chrome.webview || {};
        window.chrome.webview.postMessage = (m) => window.__sent.push(String(m));
        setSourceDocExt('md');
        if (state.mode !== 'preview') handleCommand('view_set:mode:preview');
        finishLoadContent('First paragraph here.\n\nSecond paragraph here.\n\nThird paragraph here.\n', false, false);
        window.setKokoroVoice('windows_voice', 'Microsoft Hazel');
    });
    await new Promise(r => setTimeout(r, 300));

    // A Windows voice reads; the first paragraph finishes and the second is playing.
    await page.evaluate(() => {
        try { window.getSelection().removeAllRanges(); } catch (e) {}
        speakSelection();
        nativeTTSFinished();
    });
    await new Promise(r => setTimeout(r, 200));
    const playing = await page.evaluate(() => _currentTTSBlockEl && _currentTTSBlockEl.textContent.trim());
    assert(playing === 'Second paragraph here.', 'the second paragraph is playing (' + playing + ')');

    // Kokoro loaded on the card, as it was.
    await page.evaluate(() => {
        window.__terminated = false;
        _kokoroWorker = { terminate: () => { window.__terminated = true; } };
        _isKokoroReady = true;
        window.__sent = [];
        window.setKokoroVoice('breeze_narrator', 'Mary (RP, Breeze)');
    });
    await new Promise(r => setTimeout(r, 200));
    const after = await page.evaluate(() => ({
        terminated: window.__terminated, ready: _isKokoroReady,
        posts: window.__sent.filter(p => /^host_(tts_stop|qwen_narrate|tts_play)/.test(p)).map(p => p.split(':')[0])
    }));
    assert(after.terminated && !after.ready, 'choosing a narrator takes Kokoro off the card');
    assert(JSON.stringify(after.posts) === '["host_tts_stop","host_qwen_narrate"]',
        'the reading stops and asks the narrator to go on -- no Windows voice (' + JSON.stringify(after.posts) + ')');
    const from = await page.evaluate(() => _toNarrate && _toNarrate.list[_toNarrate.at].text);
    assert(from === 'Second paragraph here.', 'from the paragraph that was playing (' + from + ')');

    // One narrator voice to another is the narrator's own restart: no second request from here.
    await page.evaluate(() => {
        isPlaying = true; window.__sent = [];
        window.setKokoroVoice('breeze_narrator', 'Michael (RP)');
        isPlaying = false;
    });
    const n2n = await page.evaluate(() => window.__sent.filter(p => /^host_(tts_stop|qwen_narrate)/.test(p)).length);
    assert(n2n === 0, 'narrator to narrator is left to the narrator');

    // Previous, in a reading started at the second paragraph: the first, though never heard.
    const prev = await page.evaluate(async () => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        window.setKokoroVoice('windows_voice', 'Microsoft Hazel');
        try { stopReading(); } catch (e) {}
        const list = readingParagraphs(), at = list.findIndex(p => p.text.startsWith(['First', 'Second'][1]));
        speakSelection({ list: list, at: at });
        await wait(100);
        const started = _currentTTSBlockEl && _currentTTSBlockEl.textContent.trim();
        window.__sent = [];
        readAloudSkip(-1);
        await wait(200);
        const plays = window.__sent.filter(p => p.startsWith('host_tts_play:')).map(p => JSON.parse(p.substring(14)).text);
        return { started, plays, now: _currentTTSBlockEl && _currentTTSBlockEl.textContent.trim() };
    });
    assert(prev.started === 'Second paragraph here.', 'the reading starts at the second paragraph');
    assert(prev.now === 'First paragraph here.' && prev.plays[0] === 'First paragraph here.',
        'Previous goes to the first, before where it started (' + JSON.stringify(prev) + ')');

    // Next while what comes next is not queued yet (a narrator still rendering it): the next
    // paragraph in the document, not nothing.
    const next = await page.evaluate(async () => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        try { stopReading(); } catch (e) {}
        const list = readingParagraphs(), at = list.findIndex(p => p.text.startsWith(['First', 'Second'][0]));
        speakSelection({ list: list, at: at });
        await wait(100);
        _ttsChunks = [];                       // the rest not rendered yet
        window.__sent = [];
        readAloudSkip(1);
        await wait(200);
        const plays = window.__sent.filter(p => p.startsWith('host_tts_play:')).map(p => JSON.parse(p.substring(14)).text);
        return { plays, now: _currentTTSBlockEl && _currentTTSBlockEl.textContent.trim() };
    });
    assert(next.now === 'Second paragraph here.' && next.plays[0] === 'Second paragraph here.',
        'Next with nothing queued goes to the next paragraph (' + JSON.stringify(next) + ')');

    // The reading bar stays through all of it: the page tells the host a restart, never a stop
    // (a stop is what takes the bar down). Then Stop while the narrator loads does stop.
    const bar = await page.evaluate(async () => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const stops = () => window.__sent.filter(p => p === 'host_tts_stop').length;
        const restarts = () => window.__sent.filter(p => p === 'host_tts_stop:restart').length;
        const out = {};
        window.setKokoroVoice('windows_voice', 'Microsoft Hazel');
        try { stopReading(); } catch (e) {}
        const list = readingParagraphs(), at = list.findIndex(p => p.text.startsWith(['First', 'Second'][1]));
        speakSelection({ list: list, at: at });
        await wait(100);
        window.__sent = []; readAloudSkip(-1); await wait(150);
        out.prev = { stops: stops(), restarts: restarts() };
        window.__sent = []; _ttsChunks = []; readAloudSkip(1); await wait(150);
        out.next = { stops: stops(), restarts: restarts() };
        window.__sent = []; window.setKokoroVoice('breeze_narrator', 'Mary (RP, Breeze)'); await wait(150);
        out.voice = { stops: stops(), restarts: restarts(), narrate: window.__sent.includes('host_qwen_narrate'), starting: _narrStarting };
        // The toolbar's button while the narrator loads: a stop, not a second request.
        window.__sent = []; handleCommand('read_aloud_doc'); await wait(50);
        out.stopWhileLoading = { stops: stops(), narrate: window.__sent.includes('host_qwen_narrate'), starting: _narrStarting };
        return out;
    });
    assert(bar.prev.stops === 0 && bar.prev.restarts === 1, 'Previous past the start keeps the bar (' + JSON.stringify(bar.prev) + ')');
    assert(bar.next.stops === 0 && bar.next.restarts === 1, 'Next past what is queued keeps the bar (' + JSON.stringify(bar.next) + ')');
    assert(bar.voice.stops === 0 && bar.voice.restarts === 1 && bar.voice.narrate && bar.voice.starting,
        'a voice change keeps the bar while the narrator starts (' + JSON.stringify(bar.voice) + ')');
    assert(bar.stopWhileLoading.stops === 1 && !bar.stopWhileLoading.narrate && !bar.stopWhileLoading.starting,
        'Stop while the narrator loads stops it (' + JSON.stringify(bar.stopWhileLoading) + ')');

    // A narrator voice changed mid-narration: again from the paragraph playing, not the cursor.
    const narr = await page.evaluate(async () => {
        try { stopReading(); } catch (e) {}
        const list = readingParagraphs();
        isPlaying = true; _narrActive = true; _readingList = list; _ttsCurrent = list.find(p => p.text.startsWith('Third'));
        window.__sent = [];
        window.setNarratorSettings({ voice: 'some-other-voice', engine: 'breeze' });
        await new Promise(r => setTimeout(r, 100));
        const asked = window.__sent.some(p => p === 'host_qwen_narrate');
        return { asked, from: _toNarrate && _toNarrate.list[_toNarrate.at].text };
    });
    assert(narr.asked && narr.from === 'Third paragraph here.',
        'a narrator voice change goes on from the paragraph playing (' + JSON.stringify(narr) + ')');
});

// Read aloud with a Windows, online or Kokoro voice gives the voice what Preview shows, not
// the Markdown source: no **, #, list markers or link syntax. Headless; the host is a stub.
//
// 2026-10-17: the narration monitor showed "**Write in the morning...**" -- each paragraph
// of a Markdown file was sent to the voice as written.
group('Markdown is not read out', { width: 1100, height: 800 }, async ({ page, ok: assert }) => {
    await page.waitForFunction(() => typeof speakSelection === 'function' && typeof finishLoadContent === 'function', { timeout: 15000 });
    const doc = [
        '**Write in the morning, read in the evening.**', '',
        '# The Ferry', '',
        'See [the docs](https://x.y/z) and _soft_ text with `code`.', '',
        '- a list item with **bold**', '',
        '> a quoted line', '',
        '---', '',
        '![A harbour at night](harbour.png)', ''
    ].join('\n');
    const want = ['Write in the morning, read in the evening.', 'The Ferry', 'See the docs and soft text with code.',
        'a list item with bold', 'a quoted line', 'A harbour at night'];
    const sent = await page.evaluate(async (doc) => {
        const posts = [];
        window.chrome = window.chrome || {};
        window.chrome.webview = window.chrome.webview || {};
        window.chrome.webview.postMessage = (m) => posts.push(String(m));
        setSourceDocExt('md');
        if (state.mode !== 'preview') handleCommand('view_set:mode:preview');
        finishLoadContent(doc, false, false);
        await new Promise(r => setTimeout(r, 300));
        try { window.getSelection().removeAllRanges(); } catch (e) {}
        speakSelection();
        await new Promise(r => setTimeout(r, 300));
        const first = posts.filter(p => p.startsWith('host_tts_play:')).map(p => JSON.parse(p.substring(14)).text);
        // The rest of the queue, as each will be given to the voice.
        const rest = (_ttsChunks || []).map(c => c.text);
        try { stopReading(); } catch (e) {}
        return first.concat(rest).filter(t => t && t.trim());
    }, doc);
    assert(sent.length === want.length, 'one piece per paragraph (' + sent.length + ': ' + JSON.stringify(sent) + ')');
    want.forEach((w, i) => assert(sent[i] === w, 'given ' + JSON.stringify(w) + ' (got ' + JSON.stringify(sent[i]) + ')'));
    assert(!sent.some(t => /\*\*|^#|\]\(|^- |^> /.test(t)), 'no Markdown syntax reaches the voice');
});

await finish();
