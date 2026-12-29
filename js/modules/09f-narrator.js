/* Read Aloud: the Qwen and Breeze narrators -- settings, rendering, playing and rendering ahead. */

let _renderedAudio = null;
let _narrActive = false;        // a Qwen reading is in progress, for the trace
let _narrSilentSince = 0;

/** Play one pre-rendered file, then carry on down the queue. */
function playRenderedChunk(url, chunk) {
    const name = String(url).split('/').pop();
    try {
        window.__lastChunkUrl = url;          // what is playing (tools/measure/narration-firstsound.mjs)
        if (_renderedAudio) { _renderedAudio.pause(); _renderedAudio = null; }
        const a = new Audio(url);
        // The reading speed (File > Read Aloud > Speed, or the reading bar). Chromium keeps the pitch while changing
        // the rate, so faster is brisker, not squeakier.
        a.playbackRate = _narrSpeed;
        _renderedAudio = a;
        const began = performance.now();
        a.onplaying = () => {
            _narrUnplayed = 0;
            (window.__narrLog = window.__narrLog || []).push(['play', performance.now()]);
            tellMonitor(chunk);
            narrLog('play ' + name + ' (' + (isFinite(a.duration) ? a.duration.toFixed(1) + 's' : '?s') +
                    ', ' + _ttsChunks.length + ' more queued, ' + queuedSeconds().toFixed(1) + 's)');
        };
        a.onended = () => {
            (window.__narrLog = window.__narrLog || []).push(['end', performance.now()]);
            narrLog('ended ' + name + ' after ' + ((performance.now() - began) / 1000).toFixed(1) + 's');
            _renderedAudio = null;
            if (isPlaying && !_ttsPaused) playNextChunk();
        };
        a.onerror = () => {
            narrLog('audio ERROR on ' + name + ': code ' + (a.error ? a.error.code + ' ' + (a.error.message || '') : '?'));
            _renderedAudio = null;
            // One that will not play is passed over; three together, and it is not the one: it ran on through the book in silence.
            if (++_narrUnplayed >= 3) { narrationFailed(new Error('its sound could not be played'), 'in playing'); return; }
            showSpeechNotice('Narration audio could not be played.', 4000);
            if (isPlaying && !_ttsPaused) playNextChunk();
        };
        a.play().catch(err => {
            if (_renderedAudio !== a || _ttsPaused) return;          // stopped, or paused, before it began
            _renderedAudio = null;
            narrLog('play() REFUSED for ' + name + ': ' + (err && (err.name + ' ' + err.message) || err));
            if (isPlaying) playNextChunk();
        });
    } catch (e) {
        narrLog('playRenderedChunk threw on ' + name + ': ' + (e && e.message || e));
        if (isPlaying && !_ttsPaused) playNextChunk();
    }
}

let _narrUnplayed = 0;
let _narrationReading = 0;
let _narrationBase = '';

/**
 * The narrator's settings, from the host (File > Read Aloud > Narrator Manager): the
 * narrator's voice, the instruction it reads by -- the whole of it, as the reader sees and edits
 * it -- the wording of an emotion cue, the reading speed, and this book's cast (character key
 * to voice id). Sent before every narration and whenever they change.
 */
let _narrVoice = '';
let _narrVoiceName = '';
let _narrStyle = '';
let _narrInstruction = null;    // null: not sent, and the narrator uses its standing wording
let _narrCue = '';
let _narrSpeed = 1;
let _narrCast = {};
// Optional instruction per cast character (character key to text). Sent with that
// character's lines. Empty means the stock in-character line.
let _narrCastSay = {};
// Emotion cues from speech tags, sent as each piece's direction. The host's settings decide
// (Narrator Manager, Emotion cues; on unless the reader turns them off).
let _narrDirect = false;
// Privacy Mode: new audio goes to this session's private folder, served by localnarrationp.
let _narrPrivate = false;
// Where the chosen narrator's audio is served from: Qwen's or Breeze's hosts (the host says which).
let _narrAudioHost = 'localnarration';
let _narrAudioHostPrivate = 'localnarrationp';
// Breeze's Emotion strength from Narrator Manager; 0 sends none (Qwen, or the narrator's default).
let _narrStrength = 0;
// Breeze strength per cast character (Cast for this book); a character without one is at 4.
let _narrCastStrength = {};
// AI Script Director quote attribution maps (quote/para -> speaker key, quote/para -> delivery cue, alias -> speaker key)
let _narrCastScript = {};
let _narrCastCues = {};
let _narrCastAliases = {};
let _narrAutoSmartCast = false;
let _autoScriptedRanges = {};
let _autoScriptedDoc = null;
let _bgScriptingChapter = false;
// The settings the narration monitor shows beside each piece: what shapes every line.
let _narrShown = {};
// The narration monitor is open (cmd:narr_monitor:on): each piece reports itself as it plays.
let _narrMonitor = false;
window.setNarrMonitor = function (on) { _narrMonitor = !!on; };
function tellMonitor(chunk) {
    if (!_narrMonitor || !chunk || !chunk.monitor) return;
    postMsg('host_narr_monitor:' + JSON.stringify(
        Object.assign({ kind: 'piece', settings: _narrShown }, chunk.monitor)));
}
/** A rendered piece's address: the private folder's host for audio rendered in Privacy Mode. */
function narrAudioUrl(item) {
    return 'https://' + (item.private ? _narrAudioHostPrivate : _narrAudioHost) + '/' + item.file;
}
window.narratorScriptDone = function () {
    _bgScriptingChapter = false;
    readBarPaint();
};
window.mergeNarratorScript = function (json) {
    const s = typeof json === 'string' ? JSON.parse(json) : json;
    if (s && s.castScript && typeof s.castScript === 'object') {
        Object.assign(_narrCastScript, s.castScript);
    }
    if (s && s.castCues && typeof s.castCues === 'object') {
        Object.assign(_narrCastCues, s.castCues);
    }
    _bgScriptingChapter = false;
    readBarPaint();
    narrLog('smart-cast background script merged: ' + (s && s.castScript ? Object.keys(s.castScript).length : 0) + ' entries');
};
window.setNarratorSettings = function (json) {
    try {
        const s = typeof json === 'string' ? JSON.parse(json) : json;
        const before = JSON.stringify([_narrVoice, _narrStyle, _narrInstruction, _narrCue, _narrCast, _narrCastSay, _narrDirect, _narrCastScript, _narrCastAliases, _narrAudioHost, _narrStrength, _narrCastStrength]);
        _narrVoice = s.voice || '';
        _narrVoiceName = s.voiceName || '';
        _narrStyle = s.style || '';
        _narrInstruction = typeof s.instruction === 'string' ? s.instruction : null;
        _narrCue = s.cue || '';
        _narrDirect = s.direct === true;
        _narrAutoSmartCast = s.autoSmartCast === true;
        _narrSpeed = Math.max(0.5, Math.min(2, parseFloat(s.speed) || 1));
        _narrCast = s.cast || {};
        _narrCastSay = (s.castSay && typeof s.castSay === 'object') ? s.castSay : {};
        _narrPrivate = !!s.private;
        if (s.audioHost) _narrAudioHost = s.audioHost;
        NARRATION_BATCH = s.batch > 0 ? s.batch : 8;
        _narrStrength = parseFloat(s.strength) || 0;
        _narrCastStrength = (s.castStrength && typeof s.castStrength === 'object') ? s.castStrength : {};
        _narrCastScript = (s.castScript && typeof s.castScript === 'object') ? s.castScript : {};
        _narrCastCues = (s.castCues && typeof s.castCues === 'object') ? s.castCues : {};
        _narrCastAliases = (s.castAliases && typeof s.castAliases === 'object') ? s.castAliases : {};
        _narrShown = {
            engine: s.engine || 'qwen', voice: s.voiceName || s.voice || '', instruction: _narrInstruction,
            cuesOn: _narrDirect, cue: _narrCue, strength: _narrStrength, speed: _narrSpeed, private: _narrPrivate
        };
        if (s.audioHostPrivate) _narrAudioHostPrivate = s.audioHostPrivate;
        if (_renderedAudio) _renderedAudio.playbackRate = _narrSpeed;
        // A new voice, style or cast while narrating: start again at the paragraph being read,
        // in the new voice, rather than play out what was already rendered in the old one.
        if (before !== JSON.stringify([_narrVoice, _narrStyle, _narrInstruction, _narrCue, _narrCast, _narrCastSay, _narrDirect, _narrCastScript, _narrCastAliases, _narrAudioHost, _narrStrength, _narrCastStrength]) && _narrActive && readingUnderway()) {
            narrLog('settings changed while narrating: restarting at the current paragraph');
            restartReadingAt();
        }
        narrLog('settings: voice ' + (_narrVoice || 'default') +
                (_narrInstruction !== null ? ', instruction ' + _narrInstruction.length + ' chars'
                                           : ', style ' + (_narrStyle ? _narrStyle.length + ' chars' : 'standard')) +
                ', speed ' + _narrSpeed + ', cast ' + Object.keys(_narrCast).length +
                (_narrDirect ? ', emotion cues' : '') +
                (_narrAutoSmartCast ? ', auto-smart-cast' : '') +
                (_narrPrivate ? ', private' : ''));
    } catch (e) { narrLog('settings unreadable: ' + (e && e.message || e)); }
};

/**
 * What the reader is told while the narrator prepares audio: whose voice, what for, and a
 * clock against the estimate, so a minute's wait reads as progress rather than a hang. The
 * status bar is told too (host_narration_phase).
 */
let _narrWaitTimer = 0;
function narrWait(what, estimate, label, busy) {
    narrWaitEnd();
    const t0 = performance.now();
    const who = _narrVoiceName || 'The narrator';
    const tick = () => {
        const s = Math.round((performance.now() - t0) / 1000);
        if (readBarLive() && label) {
            readCaption('wait', { text: label + ' \u00b7 ' + readClock(s, estimate),
                                  progress: estimate > 0 && s <= estimate ? Math.min(0.95, s / estimate) : null,
                                  busy: busy !== false });
            return;
        }
        let clock = s + 's';
        if (estimate > 0) clock = s <= estimate ? s + 's of about ' + Math.round(estimate) + 's'
                                                : s + 's, longer than the usual ' + Math.round(estimate) + 's';
        showSpeechNotice(who + ' ' + what + ': ' + clock);
    };
    tick();
    _narrWaitTimer = setInterval(tick, 1000);
    narrPhase('preparing');
}
/** Ends the clock and takes its message down. True if one was running. */
function narrWaitEnd() {
    if (!_narrWaitTimer) return false;
    clearInterval(_narrWaitTimer);
    _narrWaitTimer = 0;
    if (_readCaption.wait) readCaption('wait', null);
    hideSpeechNotice();
    return true;
}
function narrPhase(p) { postMsg('host_narration_phase:' + p); }

/**
 * Narration's trace: every decision the page makes, sent to the narrator's narration.log so
 * that one file holds the page and the sidecar side by side. Also kept in window.__narrTrace
 * and the telemetry ring. Ids, counts, lengths and timings only -- never the text.
 */
let _narrTraceOut = [];
let _narrTraceTimer = null;
function narrLog(msg) {
    (window.__narrTrace = window.__narrTrace || []).push(msg);
    if (window.__narrTrace.length > 500) window.__narrTrace.shift();
    if (typeof window.showDebugTelemetry === 'function') window.showDebugTelemetry('narration: ' + msg);
    // Privacy Mode: nothing reaches narration.log -- kept in memory only, gone with the page.
    if (_narrPrivate) return;
    _narrTraceOut.push(msg);
    if (_narrTraceOut.length > 200) _narrTraceOut.shift();
    // Held until narration has actually reached the narrator. Posting to its port at start-up
    // -- the settings line -- was a request with nothing installed, which TypoZen promises
    // never to make.
    if (_narrTraceTimer || !_narrationBase) return;
    _narrTraceTimer = setTimeout(() => {
        _narrTraceTimer = null;
        const lines = _narrTraceOut;
        _narrTraceOut = [];
        const base = _narrationBase;
        tzMayFail('the narrator may have gone', () => fetch(base + '/log', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lines: lines })
        }));
    }, 250);
}

/** "id:chars" for each piece of a batch, for the trace. */
function batchSummary(batch) {
    return batch.map(p => p.id + ':' + p.text.length + 'ch' + (p.speaker ? '{' + p.speaker + '}' : '') +
                          (_narrDirect && p.direction ? '[' + p.direction + ']' : '')).join(' ');
}

/** How much audio is already queued and paid for. */
function queuedSeconds() {
    let n = 0;
    for (const c of _ttsChunks) n += (c.seconds || 0);
    return n;
}

// What the narrator is asked to read, until it is up: as whatToRead gives it, or null for "from
// where the reader is by then".
let _toNarrate = null;

/** The reading's end of the narrator: whatever it was still rendering is dropped. */
function stopNarrating() {
    if (_narrActive) {
        // Who stopped it: the Stop button, a new reading, or the queue running dry.
        let from = '';
        from = (new Error().stack || '').split('\n').slice(3, 5).map(s => s.trim().replace(/\(.*\//, '(')).join(' < ');
        narrLog('stopReading, ' + _ttsChunks.length + ' chunks dropped; called from ' + from);
        _narrActive = false;
        _narrSilentSince = 0;
        narrWaitEnd();
        narrPhase('');
    }
    // Stop means stop: the queue stops waiting, and the narrator drops the rest.
    _narrationPending = false;
    _narrFault = null;
    if (_narrationReading) cancelRender(_narrationReading++);   // anything still in flight is now stale
}

/**
 * Tell the narrator to drop whatever is left of a reading. A group already inside the
 * model runs to its end -- a CUDA call cannot be interrupted safely -- so this saves the
 * groups that have not started, which is nearly all of them.
 */
function cancelRender(reading) {
    if (!reading || !_narrationBase) return;
    tzMayFail('the narrator may have gone', () => fetch(_narrationBase + '/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reading: reading })
    }));
}

let _catchUpTimer = 0;
let _narrFault = null;          // what ended the rendering, { err, goOn }, told once what was already rendered has been heard
let _narrRestarted = 0;
/**
 * The queue is empty. Narration renders behind the voice, so that can mean "the next group is
 * still coming" rather than "the reading is over": true, and playNextChunk looks again soon.
 */
function narratorCatchingUp() {
    if (!_narrationPending) {
        if (_narrFault) {
            const from = _narrFault.goOn;
            // It ends itself after 15 idle minutes, a long pause: started again, it goes on from there. Once a minute at most.
            if (from && Date.now() - _narrRestarted > 60000) {
                narrLog('the narrator has gone: starting it again to go on from paragraph ' + from.at);
                _narrRestarted = Date.now();
                _narrFault = null;
                _toNarrate = from;
                _narrStarting = true;
                narrWait('is starting again', 0, 'Starting again', false);
                postMsg('host_qwen_narrate');
                return true;
            }
            narrationFailed(_narrFault.err, 'partway');
            return true;
        }
        if (_narrActive) narrLog('queue empty and nothing still rendering: reading ends');
        return false;
    }
    if (_narrActive && !_narrSilentSince) {
        _narrSilentSince = performance.now();
        narrLog('SILENT: queue empty, waiting for the next batch');
        narrWait('is catching up with the next passage', 0, 'Catching up', false);
    }
    clearTimeout(_catchUpTimer);
    _catchUpTimer = setTimeout(playNextChunk, 400);
    return true;
}
function narratorCaughtUp() {
    if (!_narrSilentSince) return;
    narrLog('sound again after ' + ((performance.now() - _narrSilentSince) / 1000).toFixed(1) + 's of silence');
    _narrSilentSince = 0;
    narrWaitEnd();
    narrPhase('reading');
}

/** It could not: said over the page, and in the log. */
function narrationFailed(err, when) {
    narrLog('narration FAILED ' + when + ': ' + (err && err.message || err));
    stopReading();
    showSpeechNotice('Narration failed: ' + (err && err.message || err), 6000);
}

/**
 * Narrate, now that the narrator is up (cmd:narrate): what was asked for (speakSelection), else
 * from where the reader is. The selection alone, or on to the end of the document.
 *
 * The batch holding the first paragraph is requested first and the rest follow in document
 * order, each while the one before is being heard. Anything already rendered -- heard
 * before, or rendered ahead while reading -- comes straight from the cache.
 */
async function startQwenNarration(base) {
    const what = _toNarrate || whatToRead();
    // Starting somewhere new stops what was playing and cancels what was still rendering.
    if (isPlaying) stopReading(true);
    _narrStarting = false;
    _toNarrate = what;                          // until the first sound: a new voice meanwhile reads it instead
    cancelNarrationPrefetch();
    if (!what.list.length || !(what.at >= 0)) { stopReading(); return; }

    _readingBegunIn = what.text ? what.at : -1;
    const all = what.lines || what.list, from = what.lines ? 0 : what.at;
    if (!what.lines && blockBeingRead(what.list[what.at]) >= 0) maybeAutoScriptChapterAt(what.at, true);
    // 120 pieces, however many batches that takes: counted in batches, Breeze's one-piece
    // batches cut a reading off after 15 pieces, about eight lines (2026-10-10).
    const window120 = () => Math.ceil(120 / NARRATION_BATCH);
    const near = nearbyParagraphs(what.list, what.at);
    const queue = narrationBatches(all, from, window120(), true, what.text, near);
    narrLog('---- narrate: ' + (what.lines ? 'the selection, ' + all.length + ' lines' : 'from paragraph ' + what.at + ' of ' + all.length) +
            ' (' + what.why + ', layout ' + (isPaginatedLayout() ? 'pages' : 'scroll') + ')');
    narrLog('batches: ' + queue.length + '; ' +
            queue.map((b, i) => '#' + i + '[' + b[0].at + '..' + b[b.length - 1].at + ', ' + b.length + 'p, max ' +
                Math.max.apply(null, b.map(p => p.text.length)) + 'ch]').join(' '));
    if (!queue.length) { narrLog('nothing to narrate from here'); stopReading(); return; }

    const reading = ++_narrationReading;
    _narrationBase = base;
    _narrActive = true;
    _narrSilentSince = 0;
    window.__narrLog = [];
    narrLog('reading ' + reading + ' begins');
    // A batch takes as long as its longest paragraph (see batchRenderEstimate);
    // anything already rendered comes from the cache and the clock just vanishes sooner.
    narrWait('is preparing the first passage', batchRenderEstimate(queue[0]), 'Preparing');
    _narrationPending = true;
    const secondsOf = chunks => chunks.reduce((n, c) => n + c.seconds, 0);
    let next = 1;
    try {
        let firstChunks = await renderNarration(base, queue[0], reading);
        // Starting near the end of a group can leave a few seconds to play -- a heading, one
        // short line -- and then a minute of silence while the next group renders: the "one
        // word and it stopped" of the first live test. If what is queued will not last until
        // the next batch is ready, wait for that batch too. One wait before the first word
        // beats a stop after it.
        while (next < queue.length && reading === _narrationReading &&
               secondsOf(firstChunks) < batchRenderEstimate(queue[next])) {
            narrLog('only ' + secondsOf(firstChunks).toFixed(1) + 's to play, batch ' + next + ' needs ~' +
                    batchRenderEstimate(queue[next]).toFixed(0) + 's: waiting for it before the first word');
            narrWait('has ' + Math.round(secondsOf(firstChunks)) + 's ready and is preparing the next passage too, so the reading will not stop partway',
                     batchRenderEstimate(queue[next]), 'Preparing the next passage too');
            firstChunks = firstChunks.concat(await renderNarration(base, queue[next], reading));
            next++;
        }
        if (reading !== _narrationReading) { narrLog('reading ' + reading + ' went stale before its first sound'); return; }
        narrWaitEnd();
        if (!firstChunks.length) throw new Error('nothing came back');
        narrPhase('reading');
        narrLog('first sound: ' + firstChunks.length + ' pieces, ' + secondsOf(firstChunks).toFixed(1) + 's of audio queued');
        _toNarrate = null;
        if (!startReadingChunks(firstChunks, what.lines ? null : what.list)) {
            narrLog('nothing left to play after stop-at-chapter');
            stopReading();
        }
    } catch (err) {
        if (reading === _narrationReading) narrationFailed(err, 'before first sound');
        return;
    }

    let n = next;
    try {
        let more = queue.nextFrom;
        for (;; n++) {
            // The end of this window: plan the next one from where it stopped, so a reading
            // goes on to the end of the document, not 120 pieces (2026-10-10).
            if (n >= queue.length) {
                if (!(more < all.length) || !isPlaying || reading !== _narrationReading) break;
                const add = narrationBatches(all, more, window120(), true, null, what.lines ? near : nearbyParagraphs(all, more));
                if (!add.length) break;
                narrLog('next passage: ' + add.length + ' batches from paragraph ' + more);
                more = add.nextFrom;
                add.forEach(b => queue.push(b));
            }
            if (_stopChapterAt != null && queue[n][0].at >= _stopChapterAt) {
                narrLog('stop at chapter: not rendering past block ' + _stopChapterAt);
                break;
            }
            maybeAutoScriptChapterAt(queue[n][0].at, true);
            // About ninety seconds ahead is plenty; beyond that is work nobody may hear.
            // Except before a batch that will take longer than that to render -- one long
            // paragraph is enough -- which is asked for early enough to arrive in time.
            const ahead = Math.max(90, 1.5 * batchRenderEstimate(queue[n]));
            while (isPlaying && reading === _narrationReading && queuedSeconds() > ahead) {
                await new Promise(r => setTimeout(r, 500));
            }
            if (!isPlaying || reading !== _narrationReading) {
                narrLog('render-behind stops before batch ' + n + ': ' + (!isPlaying ? 'not playing' : 'reading ' + reading + ' is stale'));
                break;
            }
            narrLog('batch ' + n + '/' + (queue.length - 1) + ' requested with ' + queuedSeconds().toFixed(1) + 's queued');
            const chunks = await renderNarration(base, queue[n], reading);
            if (!isPlaying || reading !== _narrationReading) {
                narrLog('batch ' + n + ' arrived but ' + (!isPlaying ? 'playback had stopped' : 'reading ' + reading + ' is stale'));
                break;
            }
            const past = chunks.findIndex(c => ttsPastChapter(c, _stopChapterAt));
            _ttsChunks.push(...(past < 0 ? chunks : chunks.slice(0, past)));
            if (past >= 0) {
                narrLog('stop at chapter: audio from block ' + _stopChapterAt + ' was not queued');
                break;
            }
        }
        if (n >= queue.length) narrLog('render-behind finished: all ' + (queue.length - 1) + ' later batches requested');
    } catch (err) {
        narrLog('render-behind FAILED: ' + (err && err.message || err));
        if (reading === _narrationReading) {
            const at = queue[n] ? queue[n][0].n : -1, rest = what.lines && at >= 0 ? what.lines.slice(at) : null;
            // No answer at all, rather than one that says no: it is not there.
            const gone = err instanceof TypeError && at >= 0;
            _narrFault = { err: err, goOn: gone ? { list: rest || what.list, at: rest ? 0 : at, lines: rest || undefined, text: null, why: 'the narrator had gone' } : null };
        }
    } finally {
        if (reading === _narrationReading) _narrationPending = false;
    }
}
window.startQwenNarration = startQwenNarration;

/**
 * Render ahead of the reader.
 *
 * Once narration has been used this session the narrator is resident. While the reader
 * turns pages with narration stopped, the group on screen and the one after it are rendered
 * into the cache, so pressing Narrate there starts at once. Bounded on purpose: two groups
 * per settled view, a view change drops whatever has not started, and nothing runs while
 * narration is playing -- that renders ahead by itself. If the narrator has gone (it shuts
 * down after 15 idle minutes) this stops until Narrate is used again, and never starts it.
 */
const PREFETCH_READING_BASE = 1000000000;   // prefetch reading ids never meet play ones
let _prefetchCount = 0;
let _prefetchReading = 0;                    // the prefetch in flight, 0 when none
let _prefetchTimer = null;

function cancelNarrationPrefetch() {
    clearTimeout(_prefetchTimer);
    const reading = _prefetchReading;
    _prefetchReading = 0;
    if (reading) narrLog('render-ahead ' + reading + ' cancelled');
    cancelRender(reading);
}

async function prefetchNarration() {
    if (!_narrationBase || isPlaying || _narrationPending || isSourceShown()) return;
    const what = whatToRead(true);
    if (!what.list.length || !(what.at >= 0)) return;
    // Cut exactly as Narrate cuts from here, so starting here finds it all in the cache.
    const todo = narrationBatches(what.list, what.at, 2, true, what.text, nearbyParagraphs(what.list, what.at)).slice(0, 2);
    if (!todo.length) return;
    cancelNarrationPrefetch();
    const reading = _prefetchReading = PREFETCH_READING_BASE + (++_prefetchCount);
    const base = _narrationBase;
    narrLog('render-ahead ' + reading + ': view starts at paragraph ' + what.at + ', ' + todo.length + ' batches (blocks ' +
            todo[0][0].at + '..' + todo[todo.length - 1].slice(-1)[0].at + ')');
    for (const batch of todo) {
        if (_prefetchReading !== reading || isPlaying) {
            narrLog('render-ahead ' + reading + ' stops: ' + (isPlaying ? 'narration is playing' : 'the view moved'));
            return;
        }
        await renderNarration(base, batch, reading);
    }
    narrLog('render-ahead ' + reading + ' done');
    if (_prefetchReading === reading) _prefetchReading = 0;
}

/**
 * Warm-up (the host's WarmNarrator): a book is open with a Qwen voice reading and the narrator
 * is now up, before anyone pressed Read Aloud. Render the passage on screen -- cut exactly as
 * Read Aloud from there will cut it -- so pressing it plays from the cache. From here on,
 * turning pages renders ahead as it does after a first narration. A short delay lets a book
 * that has only just opened settle at its remembered position first.
 */
window.warmNarration = function (base) {
    if (!isQwenVoice(_kokoroVoice) || !base) return;
    _narrationBase = base;
    narrLog('warm-up: narrator is up; rendering the passage on screen ahead of Read Aloud');
    clearTimeout(_prefetchTimer);
    _prefetchTimer = setTimeout(prefetchNarration, 1500);
};

// Scroll does not bubble, so this listens in the capture phase: a page turn in Pages
// scrolls #editor, and the scroll layout scrolls its container. Either way, wait for the
// view to settle before rendering what is on it.
document.addEventListener('scroll', function () {
    if (!_narrationBase || isPlaying) return;
    clearTimeout(_prefetchTimer);
    _prefetchTimer = setTimeout(prefetchNarration, 1200);
}, { capture: true, passive: true });

/** One request to the sidecar; returns chunks ready for the reading queue. */
async function renderNarration(base, batch, reading) {
    const sent = performance.now();
    narrLog('request reading ' + reading + ': ' + batchSummary(batch));
    const blocks = batch.map(p => {
        const told = cueInstruction(p, _narrDirect, _narrInstruction);
        const st = takeStrength(p.text, told.instruction);
        const b = { id: p.id, text: st.text, direction: told.direction,
                    voice: p.voice || '', role: p.role || 'narration', instruction: st.instruction };
        // A line's own number wins; else a cast character's strength (4 unless set in the cast).
        if (st.strength) b.strength = st.strength;
        else if (p.role === 'dialogue' && p.speaker && _narrCast[p.speaker]) b.strength = parseFloat(_narrCastStrength[p.speaker]) || 4;
        return b;
    });
    let data;
    try {
        const res = await fetch(base + '/render', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.assign({
                voice: _narrVoice,
                style: _narrStyle,
                blocks: blocks,
                reading: reading,
                group_size: batch.length,
                private: _narrPrivate
            }, _narrInstruction !== null ? { instruction: _narrInstruction, cue: _narrCue } : {},
               _narrStrength ? { strength: _narrStrength } : {}))
        });
        if (!res.ok) throw new Error('sidecar said ' + res.status);
        data = await res.json();
    } catch (err) {
        narrLog('request reading ' + reading + ' FAILED after ' + Math.round(performance.now() - sent) +
                'ms: ' + (err && err.message || err));
        throw err;
    }
    // Items come back in the order sent, from the cache or not. Matched by position rather
    // than id, so a manifest written by an older build can never pair audio with other text.
    const items = data.items || [];
    narrLog('answer reading ' + reading + ' after ' + Math.round(performance.now() - sent) + 'ms: ' +
            items.length + '/' + batch.length + ' items' + (data.cancelled ? ', CANCELLED' : '') +
            (data.from_cache ? ', ' + data.from_cache + ' from cache' : '') +
            ', audio ' + items.map(i => (i.seconds || 0).toFixed(1) + 's').join(' '));
    if (data.cancelled || items.length !== batch.length) return [];
    if (!data.from_cache) learnRenderRate(batch, (performance.now() - sent) / 1000);
    return batch.map((p, i) => {
        return {
            para: p.para,
            idx: p.para ? p.para.idx : null,
            el: p.para ? p.para.el : null,
            line: p.line,
            id: p.id,
            at: p.at,
            text: p.text,
            seconds: items[i].seconds || 0,
            // Per item: a private reading still plays pieces already in the lasting cache.
            audioUrl: narrAudioUrl(items[i]),
            // What the narration monitor shows when this piece plays: what the engine was given.
            monitor: {
                reading: reading,   // one Read Aloud: the monitor starts a new run when it changes
                role: p.role || 'narration', speaker: p.speaker || '', voice: items[i].voice || blocks[i].voice || _narrVoice,
                cached: items[i].cached === undefined ? !!data.from_cache : !!items[i].cached,
                seconds: items[i].seconds || 0, strength: blocks[i].strength || 0,
                parts: items[i].parts || [{ text: blocks[i].text, instruction: items[i].instruction || '' }]
            }
        };
    });
}

/**
 * Narrator Manager' "Try it": the reader's own text, read with the settings on screen (saved
 * or not), cut, respelt and cued exactly as narration does it -- speakNumbers, blockPieces,
 * narrationDirection -- so what is heard is what narrating that text would sound like. The
 * dialog's own shortcut used to skip all three, so the emotion cues could never be heard there.
 *
 * `o`: {base, text, voice, instruction, cue, direct, seed}. Each line is a paragraph. Tells the host
 * host_narrator_trial:{kind:'ready', pieces:[{text, cue, instruction, seconds}]} before playing,
 * {kind:'ended'} after, or {kind:'error', message}.
 */
let _trialAudio = null;
let _trialQueue = [];
let _trialRun = 0;
function trialTell(o) { postMsg('host_narrator_trial:' + JSON.stringify(o)); }
window.narrationTrialStop = function () {
    _trialRun++;
    _trialQueue = [];
    if (_trialAudio) { _trialAudio.pause(); _trialAudio = null; }
};
window.narrationTrial = async function (json) {
    _narrTags = true;   // the reader's own text: tags work, whatever document is open
    window.narrationTrialStop();
    const run = _trialRun;
    try {
        const o = typeof json === 'string' ? JSON.parse(json) : json;
        if (isPlaying) stopReading();
        const pieces = [];
        String(o.text || '').split(/\r?\n/).map(l => l.trim()).filter(hasWords).forEach(line => {
            readingPieces(oneNotation(speakNumbers(line)), null, null, 0, true).forEach(p => pieces.push(p));
        });
        if (!pieces.length) throw new Error('there is no text to read');
        const items = [];
        for (let k = 0; k < pieces.length; k += NARRATION_BATCH) {
            const batch = pieces.slice(k, k + NARRATION_BATCH);
            const res = await fetch(o.base + '/render', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    voice: o.voice || '', instruction: String(o.instruction || ''), cue: o.cue || '',
                    blocks: batch.map((p, i) => {
                        const told = cueInstruction(p, !!o.direct, o.instruction);
                        const st = takeStrength(p.text, told.instruction);
                        const b = { id: k + i, text: st.text, direction: told.direction, instruction: st.instruction };
                        if (st.strength) b.strength = st.strength;
                        return b; }),
                    strength: parseFloat(o.strength) || undefined,
                    reading: 900000 + run, group_size: batch.length, private: _narrPrivate,
                    // Another take is another seed; take 1 is narration's own (1234).
                    seed: parseInt(o.seed, 10) || 1234
                })
            });
            const data = await tzMayFail('an error comes back as plain text', () => res.json(), {});
            if (!res.ok) throw new Error(data.error || ('the narrator said ' + res.status));
            if (run !== _trialRun) return;
            (data.items || []).forEach(it => items.push(it));
        }
        if (items.length !== pieces.length) throw new Error('the narrator returned ' + items.length + ' of ' + pieces.length + ' pieces');
        trialTell({ kind: 'ready', pieces: pieces.map((p, i) => ({
            text: p.text, cue: o.direct ? p.direction : '', instruction: items[i].instruction || '', seconds: items[i].seconds || 0,
            parts: items[i].parts || null })) });
        // The narrator Narrator Manager is trying: its own audio hosts, which need not be the reading one's.
        const host = o.audioHost || _narrAudioHost, hostPrivate = o.audioHostPrivate || _narrAudioHostPrivate;
        _trialQueue = items.map(it => 'https://' + (it.private ? hostPrivate : host) + '/' + it.file);
        const next = () => {
            if (run !== _trialRun) return;
            const url = _trialQueue.shift();
            if (!url) { _trialAudio = null; trialTell({ kind: 'ended' }); return; }
            _trialAudio = new Audio(url);
            _trialAudio.playbackRate = o.speed > 0 ? o.speed : _narrSpeed;   // the slider, saved or not
            _trialAudio.onended = next;
            _trialAudio.onerror = () => { if (run === _trialRun) trialTell({ kind: 'error', message: 'could not play ' + url }); };
            _trialAudio.play().catch(err => { if (run === _trialRun) trialTell({ kind: 'error', message: String(err && err.message || err) }); });
        };
        next();
    } catch (err) {
        if (run === _trialRun) trialTell({ kind: 'error', message: String(err && err.message || err) });
    }
};
/** The text selected in the document, for "Use selected text". */
window.narrationTrialSelection = function () {
    let t = '';
    t = String(getSelection() || '');
    trialTell({ kind: 'selection', text: t });
};

