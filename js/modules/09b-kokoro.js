/* Read Aloud: the Kokoro engine -- loading it, and turning text into sound (09-speech.js). */

let _kokoroEngine = null;
let _isKokoroReady = false;
let _kokoroAudioSource = null;
let _audioCtx = null;

// Where the installed engine lives. Null until the host says an extension is there, and
// nothing below runs before it does -- this is what keeps an uninstalled TypoZen from
// loading a speech engine, or touching the network, at launch.
let _kokoroExt = null;

/** Run `fn` once the page is idle after startup, so it never delays the first paint. */
function tzWhenIdleAfterStartup(fn) {
    const later = function () {
        if (window.requestIdleCallback) requestIdleCallback(fn, { timeout: 5000 });
        else setTimeout(fn, 2000);
    };
    if (document.readyState === 'complete') setTimeout(later, 1500);
    else window.addEventListener('load', function () { setTimeout(later, 1500); }, { once: true });
}

// The NLP library (compromise, ~350 KB) only splits sentences for read aloud, yet it was a
// <script> in the template and cost an 88 ms frame on every launch (perf log, 2026-09-29).
// Loaded in idle time after startup instead, so it is in place before anyone presses
// Read aloud; until it is, both call sites fall back (typeof window.nlp checks).
tzWhenIdleAfterStartup(function loadNlp() {
    if (typeof window.nlp === 'function' || document.getElementById('tz-nlp')) return;
    const own = document.querySelector('script[src*="09-speech.js"]');
    const query = (own && own.src.indexOf('?') >= 0) ? own.src.slice(own.src.indexOf('?')) : '';
    const s = document.createElement('script');
    s.id = 'tz-nlp';
    s.async = true;
    s.src = 'js/modules/08b-compromise.js' + query;   // same ?v= stamp as the modules
    document.head.appendChild(s);
});

/**
 * Delete the second copy of the model and voices that builds up to 0.30.2 left in the browser's
 * cache (js/kokoro-worker.js no longer makes one). Run whether or not Kokoro is installed:
 * removing the extension used to leave the copy behind, 311 MB of it.
 */
function dropKokoroCopies() {
    ['transformers-cache', 'kokoro-voices'].forEach(function (name) {
        tzMayFail('no cache in Privacy Mode', () => caches.delete(name));
    });
}

window.setKokoroExtension = function (payload) {
    tzWhenIdleAfterStartup(dropKokoroCopies);
    if (!payload || payload === 'none') {
        unloadKokoro();     // removed while loaded: off the graphics card too
        _kokoroExt = null;
        return;
    }
    const parts = payload.split('|');
    _kokoroExt = { base: parts[0], model: parts[1], dtype: parts[2] || 'fp16' };
    if (_kokoroVoice === 'system_default') {
        window.setKokoroVoice('af_heart', 'Heart');
    } else if (isKokoroVoice(_kokoroVoice) && !_isKokoroReady && !_isKokoroInitializing) {
        // The user's saved voice is a Kokoro voice — silently start loading the engine
        // so it's ready by the time they hit Play. In idle time after startup, not during
        // it: the engine's import cost a 33 ms frame at launch (perf log, 2026-09-29).
        tzWhenIdleAfterStartup(function () {
            if (_kokoroExt && !_isKokoroReady && !_isKokoroInitializing) setupKokoro(true);
        });
    }
};

let _isKokoroInitializing = false;
let _kokoroFailed = false;      // it loaded and could not speak: not again until it is asked for by name
async function setupKokoro(silent = false, successMsg = "Kokoro is ready. Pick a voice from File > Read Aloud.") {
    if (silent && _kokoroFailed) return;        // a Windows voice reads, as said: reloaded, Kokoro stopped every reading
    _kokoroFailed = false;
    if (_isKokoroReady) {
        if (!silent) {
            showSpeechNotice("Kokoro is ready.", 2000);
        }
        return;
    }
    if (_isKokoroInitializing) {
        if (!silent) showSpeechNotice("Starting the Kokoro engine...");
        return;
    }
    if (!_kokoroExt) {
        if (!silent) showSpeechNotice("The Kokoro voices are not installed. File > Settings > Extensions installs them.");
        return;
    }
    // The model runs on the GPU. On the CPU it generates about twice as slowly as the
    // speech plays, so there is no fallback worth offering -- the Windows voices are it.
    if (!navigator.gpu) {
        showSpeechNotice("Kokoro needs a graphics card with WebGPU. Using the Windows voices instead.", 5000);
        window.setKokoroVoice('windows_voice', 'Windows voice');
        return;
    }

    _isKokoroInitializing = true;
    if (!silent) showSpeechNotice("Starting the Kokoro engine...");

    try {
        if (!silent) showSpeechNotice("Loading the voice model...");
        
        // Same ?v= stamp as the modules, or an update could go on running the old worker.
        const own = document.querySelector('script[src*="09-speech.js"]');
        const query = (own && own.src.indexOf('?') >= 0) ? own.src.slice(own.src.indexOf('?')) : '';
        const worker = new Worker('js/kokoro-worker.js' + query, { type: 'module' });
        _kokoroWorker = worker;
        let pendingGenerate = {};
        let generateIdCounter = 0;

        _kokoroEngine = {
            generate: function(text, options) {
                return new Promise((resolve, reject) => {
                    const id = generateIdCounter++;
                    pendingGenerate[id] = { resolve, reject };
                    worker.postMessage({ type: 'generate', id: id, text: text, voice: options.voice, speed: options.speed });
                });
            }
        };

        await new Promise((resolve, reject) => {
            worker.onmessage = function(e) {
                const data = e.data;
                if (data.type === 'init_done') {
                    resolve();
                } else if (data.type === 'init_error') {
                    reject(new Error(data.error));
                } else if (data.type === 'fault') {
                    window.tzLogException('the Kokoro worker', new Error(data.error));
                } else if (data.type === 'generate_done') {
                    const p = pendingGenerate[data.id];
                    if (p) {
                        p.resolve({ audio: data.audio, sampling_rate: data.sampling_rate });
                        delete pendingGenerate[data.id];
                    }
                } else if (data.type === 'generate_error') {
                    const p = pendingGenerate[data.id];
                    if (p) {
                        p.reject(new Error(data.error));
                        delete pendingGenerate[data.id];
                    }
                }
            };
            worker.onerror = function(err) {
                reject(err);
                const waiting = pendingGenerate;        // it died later: nothing asked of it will come
                pendingGenerate = {};
                Object.keys(waiting).forEach(id => waiting[id].reject(new Error(err.message || 'the voice stopped')));
            };
            worker.postMessage({ type: 'init', ext: _kokoroExt });
        });

        _isKokoroReady = true;
        if (_readCaption.start) readCaption('start', null);
        _audioCtx = new (window.AudioContext || window.webkitAudioContext)();

        if (!silent) {
            showSpeechNotice(successMsg, 4000);
        }

    } catch (err) {
        _isKokoroInitializing = false;
        if (_readCaption.start) readCaption('start', null);
        window.tzLogException('Kokoro did not start', err);
        showSpeechNotice("Kokoro could not start: " + err.message + ". Using the Windows voices.", 6000);
        window.setKokoroVoice('windows_voice', 'Windows voice');
    }
}

function isKokoroVoice(id) { return /^(af|am|bf|bm)_/.test(id || ''); }

let _kokoroWorker = null;
/**
 * Take Kokoro off the graphics card. A narrator needs nearly all of a 12 GB card, and Kokoro,
 * once loaded, stayed there until TypoZen closed: with Breeze loading beside it Windows
 * stalled, keyboard included (2026-10-17). It loads again when a Kokoro voice is chosen.
 */
function unloadKokoro() {
    if (!_kokoroWorker && !_isKokoroReady && !_isKokoroInitializing) return;
    if (_kokoroWorker) _kokoroWorker.terminate();
    _kokoroWorker = null;
    _kokoroEngine = null;
    _kokoroMade = new Map();
    _isKokoroReady = false;
    _isKokoroInitializing = false;
    _prefetchedAudio = null;
}

/** Whether Kokoro is speaking, or has something made or being made to say next. */
function kokoroBusy() {
    return !!(_kokoroAudioSource || _isPlayingChunk || _isGenerating || _generationQueue.length || _playQueue.length);
}

/** Kokoro's part of silence (09-speech.js): what is sounding, being made or waiting. */
function silenceKokoro() {
    _kokoroSampleId++;
    _generationId++;
    _generationQueue = [];
    _playQueue = [];
    _isGenerating = false;
    _isPlayingChunk = false;
    if (_kokoroAudioSource) {
        _kokoroAudioSource.onended = null; _kokoroAudioSource.stop();
        _kokoroAudioSource = null;
    }
    if (_audioCtx && _audioCtx.state === 'suspended') _audioCtx.resume();
}

/** Go on after a pause. */
function resumeKokoro() {
    const go = () => processPlayQueue(_generationId);
    if (_audioCtx.state === 'suspended') _audioCtx.resume().then(go);
    else go();
}

/** Sound made by Kokoro, played; done when it has ended. `wanted` says whether it still is. */
async function soundKokoro(made, wanted) {
    if (_audioCtx.state === 'suspended') await _audioCtx.resume();
    if (!wanted()) return;
    const buffer = _audioCtx.createBuffer(1, made.audio.length, made.sampling_rate);
    buffer.getChannelData(0).set(made.audio);
    await new Promise(resolve => {
        _kokoroAudioSource = _audioCtx.createBufferSource();
        _kokoroAudioSource.buffer = buffer;
        _kokoroAudioSource.connect(_audioCtx.destination);
        _kokoroAudioSource.onended = resolve;
        _kokoroAudioSource.start();
    });
    if (wanted()) _kokoroAudioSource = null;
}

let _kokoroSampleId = 0;

/** A few words in a voice being chosen (the voice menu, the Voice Sampler). */
window.playKokoroSample = async function (text, voice, speed = 1.0) {
    silenceKokoro();
    const id = _kokoroSampleId, wanted = () => id === _kokoroSampleId;
    if (!_isKokoroReady) setupKokoro(false, "Kokoro is ready for testing.");
    for (let waited = 0; !_isKokoroReady && waited < 15000 && wanted(); waited += 250) await new Promise(r => setTimeout(r, 250));
    if (!wanted() || !_isKokoroReady) return;
    try {
        postMsg("host_kokoro_sample_playing:" + voice);
        const made = await _kokoroEngine.generate(applyTTSOverrides(text), { voice: voice, speed: speed });
        if (wanted()) await soundKokoro(made, wanted);
    } catch (e) {
        window.tzLogException('Kokoro sample', e);
        sayKokoroFailed(e);
    }
};

function sayKokoroFailed(e) {
    unloadKokoro();         // started afresh when its voice is next chosen: once failed, it stayed so until TypoZen closed
    _kokoroFailed = true;
    showSpeechNotice("Kokoro stopped: " + (e && e.message || e) + ". A Windows voice will still read, and File > Settings > Extensions has Kokoro's other version.", 12000);
}

let _generationQueue = [];
let _playQueue = [];
let _isGenerating = false;
let _isPlayingChunk = false;
let _generationId = 0; // Used to instantly cancel stale generations on Stop
let _prefetchedAudio = null; // { chunk, voice, groups[], buffers[] } for the next paragraph
let _kokoroMade = new Map();  // speech made or being made, so what is asked for twice is made once

/** Kokoro's sound for one piece of text. A paragraph reached before it was ready waits only for the rest. */
function makeKokoro(text, voice) {
    const speed = window._tzReadSpeed || 1;
    const key = voice + '|' + speed + '|' + text;
    let made = _kokoroMade.get(key);
    if (!made) {
        const mine = _kokoroMade;
        made = _kokoroEngine.generate(text, { voice: voice, speed: speed });
        mine.set(key, made);
        made.catch(() => mine.delete(key));
        if (mine.size > 8) mine.delete(mine.keys().next().value);
    }
    return made;
}

// Pre-generate all audio for the next paragraph while current one is still playing.
async function prefetchNextKokoro(genId, playingLength) {
    if (!_kokoroEngine || !isPlaying || genId !== _generationId) return;
    const nextChunk = _ttsChunks.find(c => hasWords(c.text));
    if (!nextChunk) return;

    const voice = _kokoroVoice;
    const text = applyTTSOverrides(nextChunk.text);
    // A short paragraph (a heading) is over before a long piece can be made.
    const groups = buildSentenceGroups(text, playingLength < 250);
    if (groups.length === 0) return;

    const buffers = [];
    const ahead = _prefetchedAudio = { chunk: nextChunk, voice: voice, groups: groups, buffers: null };
    for (const group of groups) {
        if (!isPlaying || genId !== _generationId) return; // cancelled
        try {
            const audio = await makeKokoro(group, voice);
            buffers.push(audio);
        } catch (e) { window.tzLogException('Kokoro, the next piece', e); return; }
    }

    // Only store if nothing has changed while we were generating
    if (isPlaying && genId === _generationId) {
        ahead.buffers = buffers;
    }
}

/**
 * One sentence in pieces of at most `max` characters. Kokoro speaks 25 seconds at a time and
 * drops the rest without a word, about 370 characters in (2026-12-24). Cut after a semicolon,
 * colon or dash if there is one, else a comma, else between words.
 */
function splitLongSentence(s, max) {
    const parts = [];
    while (s.length > max) {
        const head = s.slice(0, max);
        let cut = -1;
        for (const at of [/[;:\u2014\u2013]["'\u201d\u2019)\]]*(?=\s|\w)/g, /,["'\u201d\u2019)\]]*(?=\s)/g, /\s(?=\S)/g]) {
            for (const m of head.matchAll(at)) if (m.index + m[0].length >= max * 0.3) cut = m.index + m[0].length;
            if (cut > 0) break;
        }
        if (cut <= 0) cut = max;
        parts.push(s.slice(0, cut).trim());
        s = s.slice(cut).trim();
    }
    if (s) parts.push(s);
    return parts;
}

/**
 * Shared sentence grouping logic used by both playKokoroChunk and prefetchNextKokoro.
 * `quick`: nothing is playing yet. No sound comes until a whole piece is made, about half as
 * long as it takes to say on a laptop, and a full one kept the reader waiting 4 to 5 seconds
 * (Ed, 2026-12-24). Start with a short piece; each one after can be longer, made while the one
 * before is heard.
 */
function buildSentenceGroups(text, quick) {
    const regex = /[^.!?\n]+[.!?\n]+(?:["'\u201d\u2019)\]]*)(?:\s|$)|[^.!?\n]+$/g;
    let sentences = [];
    if (typeof window.nlp === 'function') {
        try { sentences = window.nlp(text).sentences().out('array'); } catch(e) { window.tzLogException('sentences', e); }
    }
    if (!sentences || sentences.length === 0) sentences = text.match(regex);
    if (!sentences || sentences.length === 0) return [];

    sentences = [].concat(...Array.from(sentences, s => splitLongSentence(s.trim(), 250)));

    const groups = [];
    let currentGroup = "";
    for (let limit = 70; quick && limit < 250 && sentences.length; ) {
        let piece = '';
        while (piece.length < 25 && sentences.length) {
            const s = sentences.shift();
            let head = splitLongSentence(s, limit)[0] || s;
            if (!/[,;:\u2014\u2013]["'\u201d\u2019)\]]*$/.test(head)) head = s; // only where a reader would pause
            piece = (piece + ' ' + head).trim();
            if (head.length < s.length) sentences.unshift(s.slice(head.length).trim());
        }
        if (hasWords(piece)) groups.push(piece);
        limit = Math.max(limit + 20, Math.round(piece.length * 1.8));
    }
    for (let i = 0; i < sentences.length; i++) {
        const s = sentences[i].trim();
        if (!hasWords(s)) continue;
        // Group sentences together up to ~250 chars (approx 40-50 words) to give the AI context,
        // while staying safely below the 125-word hard limit and keeping generation latency low.
        if (currentGroup.length + s.length > 250) {
            if (currentGroup.length > 0) groups.push(currentGroup);
            currentGroup = s;
        } else {
            currentGroup = currentGroup.length > 0 ? currentGroup + " " + s : s;
        }
    }
    if (currentGroup.length > 0) groups.push(currentGroup);
    return groups;
}

async function processGenerationQueue(genId, voice, length) {
    if (_isGenerating) return;
    _isGenerating = true;
    while (_generationQueue.length > 0 && isPlaying && genId === _generationId) {
        const sentence = _generationQueue.shift();
        try {
            const audio = await makeKokoro(sentence, voice);
            if (!isPlaying || genId !== _generationId) break;
            _playQueue.push(audio);
            processPlayQueue(genId);
        } catch (e) {
            window.tzLogException('Kokoro, making speech', e);
            // Going on without a word left the reader waiting for a voice that never came.
            if (isPlaying && genId === _generationId) { stopReading(); sayKokoroFailed(e); }
        }
    }
    if (genId !== _generationId) return;      // another paragraph's since
    _isGenerating = false;
    processPlayQueue(genId);

    // Current paragraph is fully generated — start prefetching the next one
    if (isPlaying && genId === _generationId) {
        prefetchNextKokoro(genId, length);
    }
}

async function processPlayQueue(genId) {
    if (_isPlayingChunk || !isPlaying || _ttsPaused || genId !== _generationId) return;
    
    if (_playQueue.length === 0) {
        // Said as far as it has been made. A sentence still being made is not the end of the
        // paragraph: taking it for that left the sentence out (found 2026-12-25).
        if (!_isGenerating && _generationQueue.length === 0) playNextChunk();
        return;
    }
    
    _isPlayingChunk = true;
    try { await soundKokoro(_playQueue.shift(), () => isPlaying && genId === _generationId); }
    catch (e) { window.tzLogException('Kokoro, playing speech', e); }
    if (genId !== _generationId) return;
    _isPlayingChunk = false;

    if (isPlaying && genId === _generationId) {
        processPlayQueue(genId);
    }
}

/** Say a paragraph (sendTTSPlay), from what was made ahead for it if there is any. */
function playKokoroChunk(text, voice, chunk) {
    const currentGenId = ++_generationId;
    const ahead = _prefetchedAudio && chunk && _prefetchedAudio.chunk === chunk && _prefetchedAudio.voice === voice ? _prefetchedAudio : null;
    _prefetchedAudio = null;
    if (ahead && ahead.buffers) {
        _playQueue = ahead.buffers;
        processPlayQueue(currentGenId);
        // Start prefetching the NEXT paragraph immediately
        prefetchNextKokoro(currentGenId, text.length);
        return;
    }

    const groups = ahead ? ahead.groups : buildSentenceGroups(text, true);
    _generationQueue = groups.slice();
    processGenerationQueue(currentGenId, voice, text.length);
}

