// Native C# WinRT TTS Bridge

let isPlaying = false;
let _ttsPaused = false;
let _ttsPlayed = [];
let _ttsCurrent = null;
let _ttsChunks = [];
let _stopAtChapter = false;
let _stopChapterAt = null;     // exclusive block index, or null when the tick has no boundary
let _ttsAwaitingNative = false;
let _ttsChunkStarted = false;

// The popover's read-aloud control in its two states, drawn to match the toolbar button:
const READ_ALOUD_HTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M2 19l6-15 6 15M4 14h6" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>' +
    '</svg>';
const STOP_READING_HTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>' +
    '</svg>';

function showReadAloudState() {
    const b = document.getElementById('selPopRead');
    if (b) b.innerHTML = isPlaying ? STOP_READING_HTML : READ_ALOUD_HTML;
}

function initTTS() {
    const selPopReadBtn = document.getElementById('selPopRead');
    if (selPopReadBtn) {
        selPopReadBtn.addEventListener('click', function(e) {
            e.preventDefault();
            try { hideSelPop(); } catch (ex) {}
            if (isPlaying) {
                stopReading();
            } else {
                speakSelection();
            }
        });
    }

    const selPopReadFromHereBtn = document.getElementById('selPopReadFromHere');
    if (selPopReadFromHereBtn) {
        selPopReadFromHereBtn.addEventListener('click', function(e) {
            e.preventDefault();
            
            if (isPlaying) stopReading();
            
            if (typeof state !== 'undefined' && state.mode === 'source' && typeof sourceEditor !== 'undefined' && sourceEditor) {
                const at = sourceEditor.selectionStart || 0;
                sourceEditor.setSelectionRange(at, at);
            } else {
                const sel = window.getSelection();
                if (sel && sel.rangeCount) {
                    const r = sel.getRangeAt(0);
                    r.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(r);
                }
            }
            
            try { hideSelPop(); } catch (ex) {}
            speakSelection();
        });
    }
}

// Ensure the button text matches state when the popup is shown
document.addEventListener('selectionchange', function() {
    showReadAloudState();
});

/**
 * Where the text cursor is, when nothing is selected: the block it sits in and the text of
 * that block from the start of the word it is in. Null when there is no cursor in the
 * document -- then reading starts where it always did.
 */
function readingCaret() {
    // A reading restarted in a new voice: from the paragraph that was playing, once.
    if (_readFrom) {
        const r = _readFrom;
        _readFrom = null;
        if (r.el && r.el.isConnected && Date.now() < r.until) return { block: r.el, text: r.el.textContent || '' };
    }
    const editor = document.getElementById('editor');
    const sel = window.getSelection();
    if (!editor || !sel || !sel.rangeCount || !sel.isCollapsed) return null;
    const node = sel.anchorNode;
    if (!node || !editor.contains(node)) return null;
    const el = node.nodeType === 1 ? node : node.parentElement;
    const block = el && el.closest ? el.closest('#editor .block') : null;
    if (!block) return null;
    // Only a cursor on the page being looked at. A book just opened, or a cursor left
    // behind on a page since turned or scrolled away from, means "from the top of what
    // is on screen", as before.
    // Inside the editor's box (the page, in Pages) and inside the window (in scroll, where
    // the editor is as tall as everything laid out).
    const host = editor.getBoundingClientRect();
    const rc = block.getBoundingClientRect();
    if (!(rc.right > host.left && rc.left < host.right && rc.bottom > host.top && rc.top < host.bottom)) return null;
    if (!(rc.bottom > 0 && rc.top < window.innerHeight && rc.right > 0 && rc.left < window.innerWidth)) return null;
    try {
        const before = document.createRange();
        before.setStart(block, 0);
        before.setEnd(sel.anchorNode, sel.anchorOffset);
        const all = document.createRange();
        all.selectNodeContents(block);
        const full = all.toString();
        let at = before.toString().length;
        // Back to the start of the word, so a click mid-word reads the whole word.
        while (at > 0 && /[\wÀ-ɏ'’-]/.test(full[at - 1])) at--;
        return { block: block, text: full.slice(at) };
    } catch (e) { return null; }
}

/**
 * The blocks reading works over: the document's, or on a PDF its paragraphs (10-pdf.js),
 * which are detached elements carrying their page and text offsets.
 */
function pdfReading() {
    return !!(window.tzPdfActive && typeof window.tzPdfBlocks === 'function');
}
function readingBlocks() {
    if (pdfReading()) return window.tzPdfBlocks();
    const editor = document.getElementById('editor');
    return editor ? Array.from(editor.querySelectorAll('.block')) : [];
}

let _currentTTSBlockEl = null;
let _currentTTSChunkIdx = null;
let _readFrom = null;   // { el, until }: where a reading restarted in a new voice begins
// A narrator reading asked for and not yet under way (the narrator loading, or rendering its
// first piece). The bar is up and Stop stops it; Read Aloud does not ask again.
let _narrStarting = false;
window.tzNarrStarting = function () { return _narrStarting; };
window.narrateFailed = function () { _narrStarting = false; };

// True from pointer-down until pointer-up. Reading must not scroll or steal a
// selection the reader is in the middle of making.
window._tzPointerSelecting = false;
document.addEventListener('pointerdown', function () { window._tzPointerSelecting = true; }, true);
document.addEventListener('pointerup', function () { window._tzPointerSelecting = false; }, true);
document.addEventListener('pointercancel', function () { window._tzPointerSelecting = false; }, true);

function readerHoldingSelection() {
    try {
        if (window._tzPointerSelecting) return true;
        const s = window.getSelection();
        return !!(s && !s.isCollapsed);
    } catch (e) { return false; }
}

window.restoreTTSFocus = function() {
    if (!isPlaying || _currentTTSChunkIdx == null) return;
    const editor = document.getElementById('editor');
    if (!editor) return;
    const targetEl = editor.querySelector('[data-model-index="' + _currentTTSChunkIdx + '"]');
    if (targetEl && targetEl !== _currentTTSBlockEl) {
        if (_currentTTSBlockEl) _currentTTSBlockEl.classList.remove('tts-active');
        targetEl.classList.add('tts-active');
        _currentTTSBlockEl = targetEl;
    }
};

function speakSelection() {
    let selText = "";
    if (typeof currentSelectionText === 'function') {
        selText = currentSelectionText().trim();
    } else {
        selText = window.getSelection().toString().trim();
    }

    // With the Qwen narrator chosen, every way of starting to read comes here -- Read Aloud,
    // the popover's Read and Read from here -- and goes to the narrator: the selection alone
    // for Read, otherwise from the cursor or the top of the page. The host makes sure the
    // narrator is running and answers with cmd:narrate. Source mode has no rendered blocks
    // to narrate, so it keeps the Windows voice.
    const sourceShown = (() => {
        return isSourceShown();
    })();
    if (isQwenVoice(_kokoroVoice) && !sourceShown) {
        let el = null;
        try {
            if (pdfReading()) el = window.tzPdfBlockAtSelection();
            else {
                const sel = window.getSelection();
                const node = sel && sel.anchorNode;
                const e = node && (node.nodeType === 1 ? node : node.parentElement);
                el = e && e.closest ? e.closest('#editor .block') : null;
            }
        } catch (e) {}
        _qwenPending = selText && el ? { text: selText, el: el } : null;
        narrLog('read requested: ' + (_qwenPending ? 'the selection, ' + selText.length + ' chars' : 'from here'));
        _narrStarting = true;
        try { window.chrome.webview.postMessage('host_qwen_narrate'); } catch (e) {}
        return;
    }

    // A PDF: its paragraphs, from the one the cursor is in or the first on screen, each
    // highlighted on the page as it is read.
    if (pdfReading()) {
        const all = readingBlocks();
        if (selText) {
            const el = window.tzPdfBlockAtSelection();
            startReadingChunks([el ? { text: selText, el: el } : { text: selText }]);
            return;
        }
        const at = window.tzPdfReadStart();
        if (at < 0) return;
        // From the cursor's word, not the top of its paragraph (Read from here).
        const fromCaret = typeof window.tzPdfTextFromCaret === 'function' ? window.tzPdfTextFromCaret(all[at]) : null;
        startReadingChunks(all.slice(at)
            .map((el, i) => ({ el: el, text: (i === 0 && fromCaret) ? fromCaret : el.textContent }))
            .filter(c => readAloud(c.el)));
        return;
    }

    if (selText) {
        let chunk = { text: selText };
        try {
            const sel = window.getSelection();
            if (sel && sel.anchorNode) {
                const node = sel.anchorNode;
                const el = node.nodeType === 1 ? node : node.parentElement;
                const block = el && el.closest ? el.closest('#editor .block') : null;
                if (block) {
                    let idx = parseInt(block.getAttribute('data-model-index'), 10);
                    if (isFinite(idx)) chunk.idx = idx;
                    else chunk.el = block;
                }
            }
        } catch (e) {}
        startReadingChunks([chunk]);
        return;
    }

    const caret = readingCaret();
    const sourceEdit = sourceEditor;
    if (sourceEdit && isSourceShown()) {
        let text = sourceEdit.value.substring(sourceEdit.selectionStart || 0);
        startReadingChunks([{ text: text }]);
        return;
    }

    let chunks = [];

    if (typeof DocumentModel !== 'undefined' && typeof DocumentModel.toMarkdown === 'function' && DocumentModel.kind !== 'epub') {
        // Full DocumentModel available
        const idx = caret ? parseInt(caret.block.getAttribute('data-model-index'), 10) : 0;
        if (isFinite(idx) && DocumentModel.blocks && DocumentModel.blocks[idx]) {
            if (caret && caret.text !== DocumentModel.blocks[idx].raw) {
                chunks.push({ idx: idx, text: caret.text, md: true });
                for (let i = idx + 1; i < DocumentModel.blocks.length; i++) {
                    if (DocumentModel.blocks[i].raw) chunks.push({ idx: i, text: DocumentModel.blocks[i].raw, md: true });
                }
            } else {
                for (let i = idx; i < DocumentModel.blocks.length; i++) {
                    if (DocumentModel.blocks[i].raw) chunks.push({ idx: i, text: DocumentModel.blocks[i].raw, md: true });
                }
            }
        } else {
            chunks.push({ text: DocumentModel.toMarkdown(), md: true });
        }
    } else {
        // EPUB or simple DOM fallback
        const editor = document.getElementById('editor');
        if (editor) {
            // In EPUB, blocks might only exist for the current chapter/page. 
            // We gather what's in the DOM. For true continuous EPUB playback across chapters,
            // deeper integration with epub.js is needed, but this handles the loaded section.
            const blocks = Array.from(editor.querySelectorAll('.block'));
            let at = caret ? blocks.indexOf(caret.block) : -1;
            if (at < 0) {
                // No cursor on screen: the top of the page being looked at, not the top of
                // the whole loaded chapter -- which, after turning a page, would go back.
                const host = editor.getBoundingClientRect();
                at = blocks.findIndex(b => {
                    const r = b.getBoundingClientRect();
                    return r.right > host.left && r.left < host.right && r.bottom > host.top && r.top < host.bottom
                        && r.bottom > 0 && r.top < window.innerHeight;
                });
                if (at < 0) at = 0;
            }
            
            for (let i = at; i < blocks.length; i++) {
                let text = (i === at && caret) ? caret.text : blocks[i].innerText;
                let bIdx = blocks[i].getAttribute('data-model-index');
                if (bIdx != null) {
                    chunks.push({ idx: parseInt(bIdx, 10), text: text });
                } else {
                    chunks.push({ el: blocks[i], text: text });
                }
            }
        }
    }

    if (chunks.length > 0) {
        startReadingChunks(chunks);
    }
}

/**
 * Speak one piece of text: the entry point for anything outside this module -- the
 * dictionary's pronounce button, and tests. It disappeared when reading was split into
 * chunks, and with it the speaker beside the word in Look up (`02-layout.js` only draws
 * that button when this function exists).
 */
function startReading(text) {
    if (!text) return;
    // With the Qwen narrator chosen, a word is said by the quick voice closest to it -- same
    // country and gender -- which the host picks (PickWordVoice). The narrator itself took
    // about 25 seconds to say one word when it had to start (Ed, 2026-09-26); before that,
    // the last Windows voice picked said it, so a British narrator got an American word.
    if (isQwenVoice(_kokoroVoice)) {
        if (isPlaying) stopReading();
        try { window.chrome.webview.postMessage('host_word_play:' + JSON.stringify({ text: text })); } catch (e) {}
        return;
    }
    startReadingChunks([{ text: text }]);
}

/**
 * One word in a Kokoro voice, the reading voice left as it is (the host's PickWordVoice chose
 * it as closest to the narrator). Kokoro loads its model on first use.
 */
async function speakWordKokoro(voice, text) {
    if (!text) return;
    if (!_isKokoroReady) { try { await setupKokoro(true); } catch (e) {} }
    if (!_isKokoroReady || !isKokoroVoice(voice)) return;
    const keep = _kokoroVoice;
    _kokoroVoice = voice;                  // read once, synchronously, by sendTTSPlay
    try { startReadingChunks([{ text: text }]); }
    finally { _kokoroVoice = keep; }
}

// --- read-aloud transport (tested in tests/read-aloud-transport-selftest.mjs) ---

/** The block a chunk highlights, or null when the chunk is not a paragraph. */
function ttsBlockOf(chunk) {
    if (!chunk) return null;
    if (chunk.idx != null && isFinite(Number(chunk.idx))) return Number(chunk.idx);
    if (chunk.at != null && isFinite(Number(chunk.at))) return Number(chunk.at);
    if (chunk.el && chunk.el.getAttribute) {
        const n = parseInt(chunk.el.getAttribute('data-model-index'), 10);
        if (isFinite(n)) return n;
    }
    return null;
}

/**
 * One paragraph, however many pieces the narrator split it into.
 * Chunks with no block of their own stay separate.
 */
function ttsParagraphKey(chunk) {
    const bi = ttsBlockOf(chunk);
    if (bi != null) return 'b' + bi;
    if (!chunk) return '';
    if (chunk.el) {
        if (!chunk.el.__ttsKey) chunk.el.__ttsKey = 'e' + (++ttsParagraphKey._n);
        return chunk.el.__ttsKey;
    }
    if (!chunk.__ttsKey) chunk.__ttsKey = 'u' + (++ttsParagraphKey._n);
    return chunk.__ttsKey;
}
ttsParagraphKey._n = 0;

/** True when this chunk is the next chapter, or later. `end` null means there is no boundary. */
function ttsPastChapter(chunk, end) {
    // null is not 0. `null >= 0` is true in JavaScript, and that would stop a reading
    // on its first paragraph whenever the tick is off or the document has no chapter.
    if (end == null || !(end >= 0) || !chunk) return false;
    const bi = ttsBlockOf(chunk);
    return bi != null && bi >= end;
}

/**
 * The first block of the next chapter, or null when this block is the last one
 * or the document has no chapters. `units` are { start, end } in order; `entries`
 * are outline headings { bi }. A book uses its units. Anything else uses headings.
 */
function ttsChapterEnd(bi, units, entries) {
    if (!(bi >= 0)) return null;
    if (units && units.length) {
        let lo = 0, hi = units.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (units[mid].start <= bi) lo = mid; else hi = mid - 1;
        }
        const u = units[lo];
        if (u && isFinite(u.end) && u.end > bi) return u.end;
        return null;
    }
    if (entries && entries.length) {
        for (let i = 0; i < entries.length; i++) {
            const at = entries[i].bi | 0;
            if (at > bi) return at;
        }
    }
    return null;
}

/**
 * Move by a whole paragraph.
 * played: chunks already started, oldest first, not including current.
 * current: the chunk playing now, or null.
 * queue: chunks not yet started.
 * dir: 1 next, -1 previous. Previous on the first paragraph restarts it.
 * Returns new arrays and moved:false when Next has nowhere to go.
 */
function ttsSkipParagraph(played, current, queue, dir) {
    const key = ttsParagraphKey(current);
    const rest = queue.slice();
    let same = 0;
    while (same < rest.length && key && ttsParagraphKey(rest[same]) === key) same++;
    const currentPieces = [];
    for (let i = 0; i < played.length; i++) if (key && ttsParagraphKey(played[i]) === key) currentPieces.push(played[i]);
    if (current) currentPieces.push(current);
    currentPieces.push.apply(currentPieces, rest.slice(0, same));
    const after = rest.slice(same);
    const before = [];
    for (let i = 0; i < played.length; i++) if (ttsParagraphKey(played[i]) !== key) before.push(played[i]);

    if (dir > 0) {
        if (!after.length) return { played: played.slice(), current: current, queue: queue.slice(), moved: false };
        const hist = played.slice();
        if (current) hist.push(current);
        return { played: hist, current: null, queue: after, moved: true };
    }
    if (!before.length) {
        return { played: [], current: null, queue: currentPieces.concat(after), moved: currentPieces.length > 0 };
    }
    const prevKey = ttsParagraphKey(before[before.length - 1]);
    let split = before.length;
    while (split > 0 && ttsParagraphKey(before[split - 1]) === prevKey) split--;
    return {
        played: before.slice(0, split),
        current: null,
        queue: before.slice(split).concat(currentPieces, after),
        moved: true
    };
}

// --- end read-aloud transport ---

// --- The reading bar ---
// While a reading is underway, its controls float at the bottom of the page instead of
// growing the toolbar: Previous, Pause, Next, Stop, the voice (its button opens File > Read
// Aloud's own menu, at the bar), the speed, and Stop at end of chapter. The host owns the
// state and sends all of it whenever any of it changes (cmd:read_bar:, PushReadBar).
// Floating, not a strip: a strip would change the page's height and repaginate a book
// mid-reading.
// x0.5 to x2 in steps of 0.1: the same list as File > Read Aloud > Speed.
const READ_BAR_SPEEDS = Array.from({ length: 16 }, (_, i) => Math.round((0.5 + i * 0.1) * 10) / 10);
let _readBarEl = null;
let _readBarState = { show: false, paused: false, voice: '', speed: 1, chapter: false };
window._tzReadSpeed = 1;

// The bar's caption: what the reading is doing when it is not simply playing, on top of the
// bar, so the controls never move. One place for it: while the bar is up, reading messages
// are not popped up as well -- a pop-up sat where the bar is and covered it, and the status
// bar said the same again (Ed, 2026-10-17). Three sources, shown in this order:
//   fail   -- the narrator did not start: the reason, Retry, Close; the bar stays until chosen
//   start  -- an engine loading (Breeze, Qwen, Kokoro): controls but Stop dimmed
//   wait   -- the narrator rendering: "Preparing" dims them too; "Catching up" does not
// and, when none of them, "Paused".
const _readCaption = { fail: null, start: null, wait: null };

/** Is the reading bar up? Then reading messages go to its caption, not a pop-up. */
function readBarLive() { return !!_readBarState.show; }
window.tzReadBarLive = readBarLive;

/** Set (`c` = { text, progress, busy }) or clear (null) one of the caption's sources. */
function readCaption(slot, c) {
    _readCaption[slot] = c || null;
    readBarPaint();
}
window.tzReadCaption = readCaption;

/** "18 s of ~40 s", or "52 s" once past the estimate. */
function readClock(s, estimate) {
    s = Math.max(0, Math.round(s));
    return estimate > 0 && s <= estimate ? s + ' s of ~' + Math.round(estimate) + ' s' : s + ' s';
}

/**
 * A narrator start-up, from the host: { engine, waited, usual } each tick; null when it is
 * up. A first start can run well past the usual time: it says so rather than look stuck.
 */
window.setNarratorStarting = function (json) {
    try {
        if (!json) { readCaption('start', null); return; }
        const o = typeof json === 'string' ? JSON.parse(json) : json;
        const w = Number(o.waited) || 0, usual = Number(o.usual) || 0;
        readCaption('start', {
            text: 'Starting ' + (o.engine || 'the narrator') + ' · ' + readClock(w, usual) +
                  (usual > 0 && w > usual ? ' · a first start takes longer' : ''),
            progress: usual > 0 && w <= usual ? Math.min(0.95, w / usual) : null,
            busy: true
        });
    } catch (e) {}
};

/** The narrator did not start: say why, on the bar, until Retry or Close. */
window.narrateFailed = function (reason) {
    _narrStarting = false;
    readCaption('start', null);
    readCaption('wait', null);
    readCaption('fail', { text: 'Couldn\u2019t start the narrator', title: reason || '', fail: true });
};

function readBarPost(m) { try { window.chrome.webview.postMessage('host_read_bar:' + m); } catch (e) {} }

function readBarBuild() {
    const el = document.createElement('div');
    el.id = 'tzReadBar';
    el.hidden = true;
    el.setAttribute('role', 'toolbar');
    el.setAttribute('aria-label', 'Reading aloud');
    el.innerHTML =
        '<button type="button" class="rb-icon" data-a="prev" title="Previous paragraph">\uE892</button>' +
        '<button type="button" class="rb-icon rb-play" data-a="pause" title="Pause">\uE769</button>' +
        '<button type="button" class="rb-icon" data-a="next" title="Next paragraph">\uE893</button>' +
        '<button type="button" class="rb-icon" data-a="stop" title="Stop reading">\uE71A</button>' +
        '<span class="rb-sep"></span>' +
        '<button type="button" class="rb-text rb-voice" data-a="menu" title="Voice and Read Aloud settings">' +
            '<span class="rb-voice-name"></span><span class="rb-caret">\uE70D</span></button>' +
        '<span class="rb-script" hidden style="font-size:11px;opacity:0.75;padding:0 5px;user-select:none;white-space:nowrap;"></span>' +
        '<span class="rb-sep"></span>' +
        '<button type="button" class="rb-icon rb-small" data-a="slower" title="Slower">\uE738</button>' +
        '<span class="rb-speed" title="Reading speed"></span>' +
        '<button type="button" class="rb-icon rb-small" data-a="faster" title="Faster">\uE710</button>' +
        '<span class="rb-sep"></span>' +
        '<button type="button" class="rb-text rb-chapter" data-a="chapter" aria-pressed="false" ' +
            'title="Finish this chapter and stop">End of chapter</button>' +
        '<div class="rb-caption" hidden><span class="rb-caption-text"></span>' +
            '<button type="button" class="rb-text rb-retry" data-a="retry">Retry</button>' +
            '<button type="button" class="rb-text rb-close" data-a="close">Close</button>' +
            '<span class="rb-progress"><span></span></span></div>';
    // A press must not take the caret or the selection from the page.
    el.addEventListener('mousedown', function (e) { e.preventDefault(); });
    el.addEventListener('click', function (e) {
        const b = e.target.closest('button');
        if (b) readBarAct(b.getAttribute('data-a'));
    });
    document.body.appendChild(el);
    return el;
}

function readBarStep(dir) {
    const cur = Number(_readBarState.speed) || 1;
    let i = READ_BAR_SPEEDS.findIndex(function (v) { return v >= cur - 0.001; });
    if (i < 0) i = READ_BAR_SPEEDS.length - 1;
    if (dir > 0) i = READ_BAR_SPEEDS[i] > cur + 0.001 ? i : i + 1;
    else i = i - 1;
    i = Math.max(0, Math.min(READ_BAR_SPEEDS.length - 1, i));
    return READ_BAR_SPEEDS[i];
}

function readBarAct(a) {
    if (a === 'prev') readAloudSkip(-1);
    else if (a === 'next') readAloudSkip(1);
    else if (a === 'pause') readAloudPause();
    else if (a === 'stop') stopReading();
    else if (a === 'menu') {
        // Its tooltip would open behind the menu and show as an empty square at its edge:
        // gone while the menu is up, back when the pointer leaves.
        const vb = _readBarEl && _readBarEl.querySelector('.rb-voice');
        if (vb && vb.title) {
            const t = vb.title;
            vb.removeAttribute('title');
            vb.addEventListener('mouseleave', function () { vb.title = t; }, { once: true });
        }
        readBarPost('menu');
    }
    else if (a === 'chapter') readBarPost('chapter');
    else if (a === 'retry') { readCaption('fail', null); _narrStarting = false; try { speakSelection(); } catch (e) {} }
    else if (a === 'close') { readCaption('fail', null); stopReading(); }
    else if (a === 'slower' || a === 'faster') {
        const v = readBarStep(a === 'faster' ? 1 : -1);
        if (Math.abs(v - (Number(_readBarState.speed) || 1)) < 0.001) return;
        _readBarState.speed = v;          // show it now; the host's answer confirms it
        readBarPaint();
        readBarPost('speed:' + v);
    }
}

function readBarPaint() {
    const s = _readBarState;
    if (!s.show) {
        _readCaption.fail = _readCaption.start = _readCaption.wait = null;
        if (_readBarEl) _readBarEl.hidden = true;
        return;
    }
    if (!_readBarEl) _readBarEl = readBarBuild();
    const el = _readBarEl;
    const play = el.querySelector('.rb-play');
    play.textContent = s.paused ? '\uE768' : '\uE769';
    play.title = s.paused ? 'Resume' : 'Pause';
    el.classList.toggle('rb-paused', !!s.paused);
    el.querySelector('.rb-voice-name').textContent = s.voice || 'Voice';
    const rbScript = el.querySelector('.rb-script');
    if (rbScript) {
        const isNarr = /^(Breeze|Qwen):/.test(s.voice || '');
        const hasCast = isNarr && typeof _narrCast !== 'undefined' && _narrCast && Object.keys(_narrCast).length > 0;
        if (!hasCast) {
            rbScript.hidden = true;
        } else {
            const bi = ttsBlockOf(_ttsCurrent) != null ? ttsBlockOf(_ttsCurrent)
                : (_ttsChunks && _ttsChunks[0] ? ttsBlockOf(_ttsChunks[0]) : 0);
            const bounds = chapterBoundsAt(bi >= 0 ? bi : 0);
            const scripted = hasScriptInRange(bounds.start, bounds.end);
            rbScript.hidden = false;
            if (_bgScriptingChapter) {
                rbScript.textContent = 'Scripting\u2026';
                rbScript.title = 'Gemini is scripting dialogue for this chapter in the background';
            } else if (scripted) {
                rbScript.textContent = '\u2713 Scripted';
                rbScript.title = 'Current chapter dialogue is scripted by Gemini';
            } else {
                const aliasCount = (typeof _narrCastAliases !== 'undefined' && _narrCastAliases) ? Object.keys(_narrCastAliases).length : 0;
                rbScript.textContent = 'Cast';
                rbScript.title = 'Book cast' + (aliasCount ? ' + ' + aliasCount + ' character aliases' : '') + ' active (this chapter uses local speaker rules)';
            }
        }
    }
    const sp = Number(s.speed) || 1;
    el.querySelector('.rb-speed').textContent = '\u00d7' + (Math.round(sp * 100) / 100);
    el.querySelector('[data-a="slower"]').disabled = sp <= READ_BAR_SPEEDS[0] + 0.001;
    el.querySelector('[data-a="faster"]').disabled = sp >= READ_BAR_SPEEDS[READ_BAR_SPEEDS.length - 1] - 0.001;
    const ch = el.querySelector('.rb-chapter');
    ch.setAttribute('aria-pressed', s.chapter ? 'true' : 'false');
    ch.classList.toggle('on', !!s.chapter);
    // The caption, and the controls that cannot do anything yet dimmed.
    const c = _readCaption.fail || _readCaption.start || _readCaption.wait ||
              (s.paused ? { text: 'Paused' } : null);
    const cap = el.querySelector('.rb-caption');
    cap.hidden = !c;
    if (c) {
        cap.querySelector('.rb-caption-text').textContent = c.text;
        cap.title = c.title || '';
        cap.classList.toggle('rb-fail', !!c.fail);
        cap.querySelector('.rb-retry').hidden = !c.fail;
        cap.querySelector('.rb-close').hidden = !c.fail;
        const bar = cap.querySelector('.rb-progress');
        bar.hidden = c.progress == null;
        if (c.progress != null) bar.firstChild.style.width = Math.round(c.progress * 100) + '%';
    }
    const busy = !!(c && (c.busy || c.fail));
    el.classList.toggle('rb-busy', busy);
    ['prev', 'pause', 'next'].forEach(function (a) { el.querySelector('[data-a="' + a + '"]').disabled = busy; });
    el.hidden = false;
    readBarPlace();
}

/** Centred under the text, not the window: the sidebar is not what is being read. */
function readBarPlace() {
    if (!_readBarEl || _readBarEl.hidden) return;
    const main = document.getElementById('main-container');
    const r = main ? main.getBoundingClientRect() : { left: 0, width: window.innerWidth };
    let hz = 1;
    try { hz = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--host-zoom')) || 1; } catch (e) {}
    _readBarEl.style.left = Math.round((r.left + r.width / 2) * hz) + 'px';
    // No wider than the text area, less a margin each side.
    _readBarEl.style.maxWidth = Math.max(200, Math.round((r.width - 24) * hz)) + 'px';
}
window.addEventListener('resize', readBarPlace);

window.setReadBar = function (json) {
    try {
        const s = typeof json === 'string' ? JSON.parse(json) : json;
        _readBarState = Object.assign(_readBarState, s || {});
        window._tzReadSpeed = Math.max(0.5, Math.min(2, Number(_readBarState.speed) || 1));
        readBarPaint();
    } catch (e) {}
};

/** The chapter boundary for a block, from the book's units or the outline. */
function readingChapterEnd(bi) {
    let units = null, entries = null;
    try {
        if (typeof bookUnitOfBlock === 'function' && typeof _bookUnits !== 'undefined' && _bookUnits && _bookUnits.length)
            units = _bookUnits;
    } catch (e) {}
    if (!units) {
        try { if (typeof _chapterEntries !== 'undefined') entries = _chapterEntries; } catch (e) {}
    }
    return ttsChapterEnd(bi, units, entries);
}

function postReadAloudTransport(mode) {
    try { window.chrome.webview.postMessage('host_tts_transport:' + mode); } catch (e) {}
}

/** Apply the menu tick. During a reading, "this chapter" is the one now playing. */
window.setStopAtChapter = function (on) {
    _stopAtChapter = !!on;
    if (!_stopAtChapter) { _stopChapterAt = null; return; }
    const bi = ttsBlockOf(_ttsCurrent) != null ? ttsBlockOf(_ttsCurrent)
        : (_ttsChunks[0] ? ttsBlockOf(_ttsChunks[0]) : null);
    if (bi == null) return;
    _stopChapterAt = readingChapterEnd(bi);
    if (_stopChapterAt == null) return;
    const keep = [];
    for (let i = 0; i < _ttsChunks.length; i++) {
        if (ttsPastChapter(_ttsChunks[i], _stopChapterAt)) break;
        keep.push(_ttsChunks[i]);
    }
    _ttsChunks = keep;
};

function kokoroBusy() {
    return !!(typeof isKokoroVoice === 'function' && isKokoroVoice(_kokoroVoice) &&
        (_kokoroAudioSource || _isPlayingChunk ||
            (_generationQueue && _generationQueue.length) || (_playQueue && _playQueue.length)));
}

/** Stop the sound that is playing. The queue, the highlight and isPlaying stay. */
function abandonCurrentSound() {
    if (_renderedAudio) {
        try {
            _renderedAudio.onended = null;
            _renderedAudio.onerror = null;
            _renderedAudio.pause();
        } catch (e) {}
        _renderedAudio = null;
    }
    if (typeof _generationId !== 'undefined') {
        _generationId++;
        _generationQueue = [];
        _playQueue = [];
        _isGenerating = false;
        _isPlayingChunk = false;
    }
    if (_kokoroAudioSource) {
        try { _kokoroAudioSource.onended = null; _kokoroAudioSource.stop(); } catch (e) {}
        _kokoroAudioSource = null;
    }
    try { if (_audioCtx && _audioCtx.state === 'suspended') _audioCtx.resume(); } catch (e) {}
    _ttsAwaitingNative = false;
    try { window.chrome.webview.postMessage('host_tts_halt'); } catch (e) {}
}

function pauseReading() {
    if (!isPlaying || _ttsPaused) return;
    _ttsPaused = true;
    if (_renderedAudio) {
        try { _renderedAudio.pause(); } catch (e) {}
    } else if (kokoroBusy()) {
        try { if (_audioCtx && _audioCtx.state === 'running') _audioCtx.suspend(); } catch (e) {}
    } else if (_ttsAwaitingNative) {
        try { window.chrome.webview.postMessage('host_tts_pause'); } catch (e) {}
    }
    postReadAloudTransport('paused');
}

function resumeReading() {
    if (!isPlaying || !_ttsPaused) return;
    _ttsPaused = false;
    postReadAloudTransport('playing');
    if (_renderedAudio) {
        _renderedAudio.play().catch(function () { if (isPlaying && !_ttsPaused) playNextChunk(); });
        return;
    }
    if (_audioCtx && _audioCtx.state === 'suspended') {
        _audioCtx.resume().then(function () {
            if (isPlaying && !_ttsPaused && typeof processPlayQueue === 'function') processPlayQueue(_generationId);
        });
        return;
    }
    if (_ttsAwaitingNative) {
        try { window.chrome.webview.postMessage('host_tts_resume'); } catch (e) {}
        return;
    }
    if (kokoroBusy() && typeof processPlayQueue === 'function') {
        processPlayQueue(_generationId);
        return;
    }
    // Nothing is sounding. A paragraph that never started (a page turn landed in the
    // pause) goes back on the queue. One that already finished stays finished.
    if (_ttsCurrent && !_ttsChunkStarted) {
        _ttsChunks.unshift(_ttsCurrent);
        _ttsCurrent = null;
    }
    playNextChunk();
}

function readAloudPause() {
    if (!isPlaying) return;
    if (_ttsPaused) resumeReading();
    else pauseReading();
}

function readAloudSkip(dir) {
    if (!isPlaying) return;
    // Previous with nothing earlier heard in this reading: the paragraph before in the
    // document. It used to go no further back than where the reading started (2026-10-17).
    if (dir < 0) {
        const key = ttsParagraphKey(_ttsCurrent);
        if (!_ttsPlayed.some(p => ttsParagraphKey(p) !== key) && readFromParagraphNear(-1)) return;
    }
    const plan = ttsSkipParagraph(_ttsPlayed, _ttsCurrent, _ttsChunks, dir);
    // Next with nothing queued yet -- a narrator still rendering what comes next: the next
    // paragraph in the document, read once it is rendered. Next used to do nothing (2026-10-17).
    if (!plan.moved) { if (dir > 0) readFromParagraphNear(1); return; }
    abandonCurrentSound();
    _ttsPaused = false;
    _ttsPlayed = plan.played;
    _ttsCurrent = null;
    _ttsChunks = plan.queue;
    postReadAloudTransport('playing');
    playNextChunk();
}

function startReadingChunks(chunks) {
    if (!chunks || chunks.length === 0) return false;
    _ttsRunNo++;

    _ttsPlayed = [];
    _ttsCurrent = null;
    _ttsPaused = false;
    if (_stopAtChapter) {
        const bi = ttsBlockOf(chunks[0]);
        _stopChapterAt = bi == null ? null : readingChapterEnd(bi);
        if (_stopChapterAt != null) chunks = chunks.filter(function (c) { return !ttsPastChapter(c, _stopChapterAt); });
    } else {
        _stopChapterAt = null;
    }
    if (!chunks.length) return false;

    _ttsChunks = chunks;
    isPlaying = true;
    showReadAloudState();
    
    const editor = document.getElementById('editor');
    if (editor && chunks.some(c => c.idx != null || c.el)) {
        editor.classList.add('tts-reading-mode');
    }
    
    try { window.chrome.webview.postMessage("host_tts_start"); } catch(e){}

    playNextChunk();
    return true;
}

function clearTTSFocus() {
    try { if (typeof window.tzPdfReadClear === 'function') window.tzPdfReadClear(); } catch (e) {}
    if (_currentTTSBlockEl) {
        _currentTTSBlockEl.classList.remove('tts-active');
        _currentTTSBlockEl = null;
    }
}

function playNextChunk() {
    if (_ttsPaused) return;
    clearTTSFocus();

    if (!isPlaying) { stopReading(); return; }
    if (_ttsChunks.length === 0) {
        // Narration renders behind the voice, so an empty queue can mean "the next group
        // is still coming" rather than "the reading is over".
        if (_narrationPending) {
            if (_narrActive && !_narrSilentSince) {
                _narrSilentSince = performance.now();
                narrLog('SILENT: queue empty, waiting for the next batch');
                narrWait('is catching up with the next passage', 0, 'Catching up', false);
            }
            setTimeout(playNextChunk, 400);
            return;
        }
        if (_narrActive) narrLog('queue empty and nothing still rendering: reading ends');
        stopReading();
        return;
    }
    if (_narrSilentSince) {
        narrLog('sound again after ' + ((performance.now() - _narrSilentSince) / 1000).toFixed(1) + 's of silence');
        _narrSilentSince = 0;
        narrWaitEnd();
        narrPhase('reading');
    }
    const chunk = _ttsChunks.shift();
    if (!chunk.text || !chunk.text.trim()) {
        // skip empty blocks
        setTimeout(playNextChunk, 10);
        return;
    }
    if (ttsPastChapter(chunk, _stopChapterAt)) {
        if (_narrActive) narrLog('stop at chapter: block ' + ttsBlockOf(chunk));
        stopReading();
        return;
    }
    if (_ttsCurrent) _ttsPlayed.push(_ttsCurrent);
    _ttsCurrent = chunk;
    _ttsChunkStarted = false;
    _currentTTSChunkIdx = chunk.idx;
    const cBi = ttsBlockOf(chunk);
    if (cBi != null) { try { maybeAutoScriptChapterAt(cBi, true); } catch (e) {} }

    const editor = document.getElementById('editor');
    let targetEl = chunk.el;

    // The caret stays where the reader left it. Moving it onto the paragraph
    // being read is what raised the browser spelling menu (Anna / Anan / Amna)
    // over a selection, and accepting one of those suggestions deleted the
    // paragraphs after the line. The highlight is the reading marker.
    const holdSel = readerHoldingSelection();
    if (!holdSel && chunk.idx != null && typeof goToPageHoldingBlock === 'function' && typeof isPaginatedLayout === 'function' && isPaginatedLayout()) {
        goToPageHoldingBlock(chunk.idx);
        // Wait a frame for DOM to update after page turn
        requestAnimationFrame(() => {
            if (!isPlaying || _ttsPaused) return;
            if (editor) {
                targetEl = editor.querySelector('[data-model-index="' + chunk.idx + '"]');
                if (targetEl) {
                    targetEl.classList.add('tts-active');
                    _currentTTSBlockEl = targetEl;
                }
            }
            // Same rule as the unpaginated branch below: a chunk that already has audio
            // plays it. Missing it here meant narration silently fell back to a Windows
            // voice in Pages, which is the layout most reading happens in.
            if (chunk.audioUrl) playRenderedChunk(chunk.audioUrl, chunk);
            else if (!chunkSpeechText(chunk).trim()) setTimeout(playNextChunk, 10);   // nothing to say (---)
            else sendTTSPlay(chunkSpeechText(chunk));
        });
        return;
    } else {
        if (chunk.idx != null && editor) {
            targetEl = editor.querySelector('[data-model-index="' + chunk.idx + '"]');
            if (!targetEl && typeof ensureModelBlockVisible === 'function') {
                targetEl = ensureModelBlockVisible(chunk.idx, { topPad: 60 });
            }
        }
        if (targetEl && targetEl.dataset && targetEl.dataset.pdfPage != null
            && typeof window.tzPdfReadFocus === 'function') {
            // A PDF paragraph is not in the document: the PDF paints and scrolls to it.
            window.tzPdfReadFocus(targetEl);
            _currentTTSBlockEl = targetEl;
        } else if (targetEl) {
            if (!holdSel && typeof targetEl.scrollIntoView === 'function' && !(typeof isPaginatedLayout === 'function' && isPaginatedLayout())) {
                targetEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
            }
            targetEl.classList.add('tts-active');
            _currentTTSBlockEl = targetEl;
        }
        // Pre-rendered narration arrives as a chunk like any other, with a URL on it.
        // Nothing above this line knows the difference, which is the point: the highlight,
        // the page turning and the stop button are the same code they always were.
        if (chunk.audioUrl) playRenderedChunk(chunk.audioUrl, chunk);
        else if (!chunkSpeechText(chunk).trim()) setTimeout(playNextChunk, 10);   // nothing to say (---)
        else sendTTSPlay(chunkSpeechText(chunk));
    }
}

let _renderedAudio = null;
let _narrActive = false;        // a Qwen reading is in progress, for the trace
let _narrSilentSince = 0;

/** Play one pre-rendered file, then carry on down the queue. */
function playRenderedChunk(url, chunk) {
    _ttsChunkStarted = true;
    const name = String(url).split('/').pop();
    try {
        window.__lastChunkUrl = url;          // what is actually playing, for tests and debug.log
        if (_renderedAudio) { _renderedAudio.pause(); _renderedAudio = null; }
        const a = new Audio(url);
        // The reading speed (File > Read Aloud > Speed, or the reading bar). Chromium keeps the pitch while changing
        // the rate, so faster is brisker, not squeakier.
        a.playbackRate = _narrSpeed;
        _renderedAudio = a;
        const began = performance.now();
        a.onplaying = () => {
            try { (window.__narrLog = window.__narrLog || []).push(['play', performance.now()]); } catch (e) {}
            tellMonitor(chunk);
            narrLog('play ' + name + ' (' + (isFinite(a.duration) ? a.duration.toFixed(1) + 's' : '?s') +
                    ', ' + _ttsChunks.length + ' more queued, ' + queuedSeconds().toFixed(1) + 's)');
        };
        a.onended = () => {
            try { (window.__narrLog = window.__narrLog || []).push(['end', performance.now()]); } catch (e) {}
            narrLog('ended ' + name + ' after ' + ((performance.now() - began) / 1000).toFixed(1) + 's');
            _renderedAudio = null;
            if (isPlaying && !_ttsPaused) playNextChunk();
        };
        a.onerror = () => {
            narrLog('audio ERROR on ' + name + ': code ' + (a.error ? a.error.code + ' ' + (a.error.message || '') : '?'));
            _renderedAudio = null;
            showKokoroStatus('Narration audio could not be played.');
            setTimeout(() => { document.getElementById('kokoro-status')?.remove(); }, 4000);
            if (isPlaying && !_ttsPaused) playNextChunk();
        };
        a.play().catch(err => {
            narrLog('play() REFUSED for ' + name + ': ' + (err && (err.name + ' ' + err.message) || err));
            if (isPlaying && !_ttsPaused) playNextChunk();
        });
    } catch (e) {
        narrLog('playRenderedChunk threw on ' + name + ': ' + (e && e.message || e));
        if (isPlaying && !_ttsPaused) playNextChunk();
    }
}

/**
 * Narrate from where the reader is, using the Qwen sidecar.
 *
 * The sidecar renders in groups and caches by group, so the first group costs seconds and
 * anything heard before is instant. Blocks are sent with their model index, which is what
 * comes back on each item and what the chunk queue uses to move the highlight.
 */
let _narrationPending = false;
let _narrationReading = 0;
let _narrationBase = '';
let _qwenPending = null;        // a selection to narrate once the host says the narrator is up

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
    try {
        window.chrome.webview.postMessage('host_narr_monitor:' + JSON.stringify(
            Object.assign({ kind: 'piece', settings: _narrShown }, chunk.monitor)));
    } catch (e) {}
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
    try {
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
    } catch (e) {}
};
window.setNarratorSettings = function (json) {
    try {
        const s = typeof json === 'string' ? JSON.parse(json) : json;
        const before = JSON.stringify([_narrVoice, _narrStyle, _narrInstruction, _narrCue, _narrCast, _narrCastSay, _narrDirect, _narrCastScript, _narrCastAliases]);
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
        if (before !== JSON.stringify([_narrVoice, _narrStyle, _narrInstruction, _narrCue, _narrCast, _narrCastSay, _narrDirect, _narrCastScript, _narrCastAliases]) && _narrActive && isPlaying) {
            narrLog('settings changed while narrating: restarting at the current paragraph');
            _qwenPending = null;
            // From the paragraph playing. It used to start from the cursor, or the top of the
            // screen -- several paragraphs back (2026-10-17).
            if (_currentTTSBlockEl && _currentTTSBlockEl.isConnected) _readFrom = { el: _currentTTSBlockEl, until: Date.now() + 120000 };
            try { window.chrome.webview.postMessage('host_qwen_narrate'); } catch (e) {}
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
        showKokoroStatus(who + ' ' + what + ': ' + clock);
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
    document.getElementById('kokoro-status')?.remove();
    return true;
}
function narrPhase(p) { try { window.chrome.webview.postMessage('host_narration_phase:' + p); } catch (e) {} }

/**
 * Narration's trace: every decision the page makes, sent to the narrator's narration.log so
 * that one file holds the page and the sidecar side by side. Also kept in window.__narrTrace
 * and the telemetry ring. Ids, counts, lengths and timings only -- never the text.
 */
let _narrTraceOut = [];
let _narrTraceTimer = null;
function narrLog(msg) {
    try {
        (window.__narrTrace = window.__narrTrace || []).push(msg);
        if (window.__narrTrace.length > 500) window.__narrTrace.shift();
        if (typeof window.showDebugTelemetry === 'function') window.showDebugTelemetry('narration: ' + msg);
    } catch (e) {}
    // Privacy Mode: nothing reaches narration.log -- kept in memory only, gone with the page.
    if (_narrPrivate) return;
    _narrTraceOut.push(msg);
    if (_narrTraceOut.length > 200) _narrTraceOut.shift();
    // Held until narration has actually reached the narrator. Posting to its port at start-up
    // -- the settings line -- was a request with nothing installed, which TypoZen promises
    // never to make (extensions-app, "nothing left the machine").
    if (_narrTraceTimer || !_narrationBase) return;
    _narrTraceTimer = setTimeout(() => {
        _narrTraceTimer = null;
        const lines = _narrTraceOut;
        _narrTraceOut = [];
        const base = _narrationBase;
        try {
            fetch(base + '/log', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ lines: lines })
            }).catch(() => {});
        } catch (e) {}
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

/**
 * Tell the narrator to drop whatever is left of this reading. A group already inside the
 * model runs to its end -- a CUDA call cannot be interrupted safely -- so this saves the
 * groups that have not started, which is nearly all of them.
 */
function cancelNarration() {
    if (!_narrationBase || !_narrationReading) return;
    const reading = _narrationReading;
    _narrationReading++;                       // anything still in flight is now stale
    try {
        fetch(_narrationBase + '/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reading: reading })
        }).catch(() => {});
    } catch (e) {}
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
function trialTell(o) { try { window.chrome.webview.postMessage('host_narrator_trial:' + JSON.stringify(o)); } catch (e) {} }
window.narrationTrialStop = function () {
    _trialRun++;
    _trialQueue = [];
    if (_trialAudio) { try { _trialAudio.pause(); } catch (e) {} _trialAudio = null; }
};
window.narrationTrial = async function (json) {
    _narrTags = true;   // the reader's own text: tags work, whatever document is open
    window.narrationTrialStop();
    const run = _trialRun;
    try {
        const o = typeof json === 'string' ? JSON.parse(json) : json;
        if (isPlaying) stopReading();
        const pieces = [];
        String(o.text || '').split(/\r?\n/).map(l => l.trim()).filter(l => /[A-Za-z0-9]/.test(l)).forEach(line => {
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
            const data = await res.json().catch(() => ({}));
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
    try { t = String(getSelection() || ''); } catch (e) {}
    trialTell({ kind: 'selection', text: t });
};

/** What one piece is told. A bracket written [x] is added to the voice's usual instruction (the
 *  cast box, or `standing`, the narrator's) and the cue words follow; [[x]] replaces both. With
 *  cues on, the speech tag's words are added: "said", "asked" and "told" are not, nor who was
 *  spoken to ("told him angrily" is "angrily", "said to her brother" is nothing), nor a word that
 *  is no instruction on its own ("again", "then"). A stock punctuation cue stays a direction for
 *  the narrator, so the cue wording still wraps it; a voiced line has it added to its instruction
 *  instead. The instruction is joined as a clause: "Read it plainly." and "quietly" make "Read it
 *  plainly, quietly", never "plainly., quietly". */
function cueInstruction(p, cuesOn, standing) {
    const own = (p.instruction || '').trim();
    const dir = (p.direction || '').trim();
    const stock = dir === 'thought' || dir === 'emphatic' || dir === 'breaking off';
    const filler = /^(?:then|and|but|again|too|also|now|so|finally)$/i;
    const tagWords = s => {
        s = s.replace(/[()]/g, ' ').replace(new RegExp('\\b(?:say|says|said|ask|asks|asked|tell|tells|told|reply|replies|replied|answer|answers|answered|add|adds|added|continue|continues|continued|begin|begins|began|respond|responds|responded|repeat|repeats|repeated|remark|remarks|remarked|explain|explains|explained|state|states|stated)\\b' +
            '(?:\\s+(?:him|her|them|me|us|you)\\b)?' +
            '(?:\\s+to\\s+(?:(?:the|a|an|his|her|their|my|your|our|its)\\s+)?[A-Za-z\'’-]+)?', 'ig'), ' ');
        let words = s.replace(/\s+/g, ' ').replace(/^[\s,:;.]+|[\s,:;.]+$/g, '').trim();
        for (let was = ''; was !== words;) {
            was = words;
            const parts = words.split(/([\s,;:]+)/);
            if (parts.length && filler.test(parts[0])) parts.splice(0, 2);
            if (parts.length && filler.test(parts[parts.length - 1])) parts.splice(-2, 2);
            words = parts.join('').replace(/^[\s,:;.]+|[\s,:;.]+$/g, '').trim();
        }
        return words;
    };
    const addClause = (base, words) => {
        base = String(base || '').trim().replace(/[\s,;:]+$/, '');
        if (!base) return words;
        if (/(^|[^.])\.$/.test(base)) base = base.slice(0, -1);           // one full stop, not an ellipsis
        if (/[.!?…]["'”’)\]]*$/.test(base)) return base + ' ' + words.charAt(0).toUpperCase() + words.slice(1);
        return base + ', ' + words;
    };
    const phrase = cuesOn && dir && !stock ? tagWords(dir) : '';
    // A voiced line's punctuation cue ("Wait—" is "breaking off") is added to its instruction, as
    // tag words are. Sent as a direction it was wrapped in "Voice the lines in quotation marks as
    // breaking off." -- and a voiced line has no quotation marks; by ear it did nothing (2026-10-10).
    const voicedStock = cuesOn && p.role === 'dialogue' && (dir === 'emphatic' || dir === 'breaking off');
    // One notation (README, "Local instructions"): [words] are added to the speaker's instruction --
    // their cast box, or the narrator's -- and the cue words still follow; [[words]] override both.
    if (p.bracket && own) {
        if (p.soft !== true) return { instruction: own, direction: '' };
        const box = p.role === 'dialogue' ? String(p.box || '').trim() : String(standing || '').trim();
        const base = addClause(box, own);
        if (phrase) return p.role === 'dialogue' ? { instruction: addClause(base, phrase), direction: '' } : { instruction: base, direction: phrase };
        if (voicedStock) return { instruction: addClause(base, dir), direction: '' };
        return { instruction: base, direction: cuesOn && stock ? dir : '' };
    }
    if (phrase) {
        // A voiced line is the quotation alone: the tag's words are its instruction. A piece the
        // narrator reads has narration around the quotation, so the words go as a cue, which the
        // narrator wraps in the cue wording ("Voice the lines in quotation marks as whispered.")
        // after the standing instruction. Sent bare, "whispered" whispered the whole paragraph:
        // 65% of the narration's loudness against 114% wrapped (Breeze, 2026-10-10).
        if (p.role === 'dialogue') return { instruction: addClause(own, phrase), direction: '' };
        return { instruction: own, direction: phrase };
    }
    // A tag with nothing left to say ("asked her again") is no cue; only a stock one is sent.
    if (voicedStock) return { instruction: addClause(own, dir), direction: '' };
    return { instruction: own, direction: cuesOn && stock ? dir : '' };
}

/**
 * A tag's own strength -- [sad:9], [[shouts loudly:9]], Anna [whispers softly:9] said -- taken out
 * of the text and the instruction before either is sent, and sent as the piece's strength. One
 * number per piece: the last one written wins. Qwen has no strength and ignores it; Breeze uses it
 * in place of Narrator Manager' Emotion strength (tools/breeze-narrator/sidecar.py, translate).
 * Out of range is the narrator's to clamp (1 to 10).
 */
function takeStrength(text, instruction) {
    let strength = 0;
    const t = String(text || '').replace(/\[([^\]\n]*?[A-Za-z][^\]\n]*?)\s*:\s*(\d+(?:\.\d+)?)\s*\]/g,
        (m, word, n) => { strength = parseFloat(n); return '[' + word + ']'; });
    const i = String(instruction || '').replace(/([A-Za-z])\s*:\s*(\d+(?:\.\d+)?)(?=\s*(?:[,.;]|$))/g,
        (m, ch, n) => { strength = parseFloat(n); return ch; });
    return { text: t, instruction: i, strength: strength };
}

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
        const idx = p.el ? parseInt(p.el.getAttribute('data-model-index'), 10) : NaN;
        return {
            idx: isFinite(idx) ? idx : null,
            id: p.id,
            el: p.el,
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
 * How narration is cut up, and why (docs/archive/qwen-tts-plan.md, 3c, 3e and 3g).
 *
 * A paragraph is one piece, so its intonation carries across its sentences. Only a paragraph
 * longer than the cap is split, at sentence ends.
 *
 * Except at the start of a reading. A batch takes as long as its
 * LONGEST piece, whatever else is in it (26 batches measured, 2026-09-24), so one long opening
 * paragraph meant two minutes of silence. The opening batch is therefore cut into sentences,
 * and each later batch may hold pieces only as long as the audio already queued can cover
 * while it renders -- growing back to whole paragraphs within a few batches. See
 * graduatedBatches.
 *
 * (Short pieces were once banned because VoiceDesign invented the speaker afresh for every
 * piece, so each boundary could change the voice. Every piece is now read with the chosen
 * voice-print, so a boundary costs some flow between sentences, not the voice. The faster
 * start was chosen over that flow on 2026-09-24.)
 *
 * Batches start where reading starts. The narrator caches each piece on its own and never
 * renders one it already has, so a restart, a replay or a page rendered ahead reuses what
 * exists whichever batch made it. (Batches used to be fixed groups of eight blocks so that
 * a re-render matched the cache exactly. Starting near the end of a group then rendered the
 * whole group, mostly unheard, and waited for the next: 117s to first sound.)
 */
// Pieces asked for in one request. Qwen renders a batch at once, in about the time of its longest
// piece, so 8. Breeze renders one piece after another, so a batch of 8 made the first sound wait
// for all of them (17.8s, 2026-10-08): the host sends batch 1 for it.
let NARRATION_BATCH = 8;
const NARRATION_PIECE_CAP = 400;    // characters; only longer paragraphs are split
const NARRATION_OPENING_CAP = 90;   // characters per piece in the opening batch: ~20s to first sound

/** Where a block sits in the document: its model index, or failing that its place on the page. */
function narrationDocIndex(el, i) {
    const idx = parseInt(el.getAttribute('data-model-index'), 10);
    return isFinite(idx) ? idx : i;
}

/**
 * Numbers as words, for the Qwen narrator (British English).
 *
 * The narrator turns digits into sound itself and gets them wrong: "£86,000 - £117,800" came
 * out as "eighty six thousand pounds nine hundred seventeen thousand eight hundred" in one
 * voice and "...minus one hundred seventeen thousand eight hundred twenty" in another (Ed,
 * 2026-09-26), with "Pay Range:" right in front of it. The Windows voices run a normaliser of
 * their own first and read it correctly; this is that step for the narrator. Only what is
 * spoken changes, never the text.
 *
 * Amounts (£ $ €, with k / m / bn), ranges between numbers ("to"), dates and ordinals, times,
 * percentages, decimals, years where the words around them say they are years, and plain
 * numbers. Left alone: anything joined to letters (A4, COVID-19, mp3), numbers with a leading
 * zero (phone numbers, "01"), and dotted versions (0.6.8). One self-contained function so
 * tests/speak-numbers-selftest.mjs can run it as it is.
 */
function speakNumbers(text) {
    if (!text || !/\d/.test(text)) return text;
    // A bracket is a tag, not speech: in [sad:9] the 9 is a strength (takeStrength), and turned into
    // "nine" first it was neither read as one nor taken out -- Breeze was sent "[sad:nine]" (2026-10-09).
    if (/\[[^\]\n]*\d[^\]\n]*\]/.test(text))
        return String(text).split(/(\[[^\]\n]*\])/).map((part, i) => i % 2 ? part : speakNumbers(part)).join('');
    const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
        'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
    const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
    const SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];
    const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec';
    const FULL_MONTH = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', Jun: 'June', Jul: 'July',
        Aug: 'August', Sep: 'September', Sept: 'September', Oct: 'October', Nov: 'November', Dec: 'December' };
    const month = (m) => FULL_MONTH[m] || m;

    const under100 = (n) => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
    const under1000 = (n) => {
        const h = Math.floor(n / 100), r = n % 100;
        if (!h) return under100(r);
        return ONES[h] + ' hundred' + (r ? ' and ' + under100(r) : '');
    };
    const cardinal = (n) => {
        if (n === 0) return 'zero';
        const groups = [];
        while (n > 0) { groups.push(n % 1000); n = Math.floor(n / 1000); }
        const parts = [];
        for (let i = groups.length - 1; i >= 0; i--) {
            const g = groups[i];
            if (!g) continue;
            // British: "one thousand and five" -- a last group under a hundred after a larger one.
            parts.push((i === 0 && g < 100 && groups.length > 1 ? 'and ' : '') + under1000(g) + (SCALES[i] ? ' ' + SCALES[i] : ''));
        }
        return parts.join(' ');
    };
    const ordinal = (n) => {
        const w = cardinal(n);
        const m = w.match(/^(.*?)([a-z]+)$/);
        const IRREG = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
        const last = m[2];
        return m[1] + (IRREG[last] || (/y$/.test(last) ? last.slice(0, -1) + 'ieth' : last + 'th'));
    };
    const year = (n) => {
        if (n === 2000) return 'two thousand';
        if (n > 2000 && n < 2010) return 'two thousand and ' + ONES[n - 2000];
        const hi = Math.floor(n / 100), lo = n % 100;
        if (lo === 0) return under100(hi) + ' hundred';
        return under100(hi) + ' ' + (lo < 10 ? 'oh ' + ONES[lo] : under100(lo));
    };
    const toNumber = (s) => Number(String(s).replace(/,/g, ''));
    // A number as words: integers, and decimals read digit by digit after "point".
    const numberWords = (s) => {
        const [whole, frac] = String(s).replace(/,/g, '').split('.');
        const w = whole.length > 15 ? whole.split('').map(d => ONES[+d]).join(' ') : cardinal(Number(whole));
        return frac ? w + ' point ' + frac.split('').map(d => ONES[+d]).join(' ') : w;
    };
    const NUM = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
    // Not joined to letters, other digits, a dot or a hyphen on either side.
    const START = '(?<![\\w.,\\-–—£$€])(?!0\\d)';
    const END = '(?![\\w]|[.,]\\d|\\s*[-–—]\\s*\\d)';
    let t = text;

    // Times: 12pm, 9:30 am, 12:30.
    t = t.replace(new RegExp(START + '(\\d{1,2})(?::(\\d{2}))?\\s?(am|pm|a\\.m\\.|p\\.m\\.)(?![\\w])', 'gi'), (m, h, mm, ap) => {
        const hh = +h, min = mm ? +mm : 0;
        if (hh > 24 || min > 59) return m;
        const minutes = mm ? (min === 0 ? '' : ' ' + (min < 10 ? 'oh ' + ONES[min] : under100(min))) : '';
        return cardinal(hh) + minutes + (/^a/i.test(ap) ? ' a.m.' : ' p.m.');
    });
    t = t.replace(new RegExp(START + '(\\d{1,2}):(\\d{2})(?![\\w:]|[.,]\\d)', 'g'), (m, h, mm) => {
        const hh = +h, min = +mm;
        if (hh > 24 || min > 59) return m;
        return cardinal(hh) + ' ' + (min === 0 ? "o'clock" : min < 10 ? 'oh ' + ONES[min] : under100(min));
    });

    // Ranges: a dash between two numbers or amounts is "to" -- "£86,000 - £117,800". Not in a
    // chain of three or more (phone numbers), and the currency of the first carries to the second.
    t = t.replace(new RegExp(START + '([£$€]\\s?)?(' + NUM + ')(\\s?(?:k|m|bn)\\b|%)?\\s*[-–—]\\s*([£$€]\\s?)?((?!0\\d)' + NUM + ')(?![\\w]|[.,]\\d|\\s*[-–—]\\s*\\d)', 'g'),
        (m, c1, a, s1, c2, b) => (c1 || '') + a + (s1 || '') + ' to ' + (c2 || c1 || '') + b);

    // Amounts: £86,000, £1.50, $3.99, €20, £2m, £3.5bn, £40k, £2 million.
    const UNIT = { '£': ['pound', 'pounds', 'pence'], '$': ['dollar', 'dollars', 'cents'], '€': ['euro', 'euros', 'cents'] };
    t = t.replace(new RegExp(START + '([£$€])\\s?(' + NUM + ')(?:\\s?(k|m|bn)\\b|\\s(thousand|million|billion)\\b)?', 'g'), (m, c, n, short, word) => {
        const u = UNIT[c];
        const scale = short ? { k: 'thousand', m: 'million', bn: 'billion' }[short.toLowerCase()] : word;
        if (scale) return numberWords(n) + ' ' + scale + ' ' + u[1];
        const [whole, frac] = n.replace(/,/g, '').split('.');
        const main = cardinal(Number(whole)) + ' ' + (Number(whole) === 1 ? u[0] : u[1]);
        if (frac && frac.length === 2 && +frac > 0) return main + ' ' + under100(+frac);
        return frac ? numberWords(n) + ' ' + u[1] : main;
    });

    // Dates: "7th September 2026" -> "the seventh of September, twenty twenty-six";
    // "September 7, 2026" -> "September the seventh, twenty twenty-six".
    t = t.replace(new RegExp(START + '(\\d{1,2})(?:st|nd|rd|th)?\\s+(' + MONTHS + ')\\b\\.?(?:,?\\s+(\\d{4})(?![\\w]))?', 'g'), (m, d, mo, y) => {
        if (+d < 1 || +d > 31) return m;
        return 'the ' + ordinal(+d) + ' of ' + month(mo) + (y ? ', ' + year(+y) : '');
    });
    t = t.replace(new RegExp('\\b(' + MONTHS + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\w:])(?:,?\\s+(\\d{4})(?![\\w]))?', 'g'), (m, mo, d, y) => {
        if (+d < 1 || +d > 31) return m;
        return month(mo) + ' the ' + ordinal(+d) + (y ? ', ' + year(+y) : '');
    });
    t = t.replace(new RegExp('\\b(' + MONTHS + ')\\s+(\\d{4})(?![\\w])', 'g'), (m, mo, y) => month(mo) + ' ' + year(+y));

    // Ordinals: 1st, 22nd, 103rd.
    t = t.replace(new RegExp(START + '(\\d{1,9})(st|nd|rd|th)\\b', 'gi'), (m, n) => ordinal(+n));

    // Percentages.
    t = t.replace(new RegExp(START + '(' + NUM + ')\\s?%', 'g'), (m, n) => numberWords(n) + ' per cent');

    // Years, where the words before say so: "in 1990", "from 1990 to 1995", "(2019)".
    t = t.replace(new RegExp('(\\b(?:in|since|until|till|by|from|to|of|during|year|circa|c\\.|early|late|mid|and)\\s+|\\()(1[0-9]\\d{2}|20\\d{2})(?![\\w]|[.,]\\d)', 'gi'),
        (m, before, y) => before + year(+y));

    // Everything else that is a number on its own.
    t = t.replace(new RegExp(START + '(' + NUM + ')' + END, 'g'), (m, n) => numberWords(n));
    return t;
}

/** A paragraph's text as the narrator should hear it: numbers as words (speakNumbers). */
function narrationText(el) {
    // A PDF page's header and footer are not read (narrationBatches skips a paragraph
    // with no text).
    if (!readAloud(el)) return '';
    return oneNotation(speakNumbers((el && el.innerText || '').trim()));
}

/**
 * Whether reading through the document speaks this paragraph. Not a PDF page's running
 * header or footer -- page numbers and running titles, between every page. This is an
 * ebook reader, not a screen reader (Ed, 2026-10-06). A selection made over one is still
 * read: that is asked for, not passed on the way.
 */
function readAloud(el) {
    return !(el && el.dataset && (el.dataset.pdfFooter === '1' || el.dataset.pdfHeader === '1'));
}

/** A paragraph as one piece, or several at sentence ends when it is over the cap. */
function blockPieces(text) {
    if (text.length <= NARRATION_PIECE_CAP) return [text];
    const sentences = text.match(/[^.!?…]+[.!?…]+["'”’)\]]*\s*|[^.!?…]+$/g) || [text];
    const out = [];
    let cur = '';
    for (const s of sentences) {
        if (cur && cur.length + s.length > NARRATION_PIECE_CAP) { out.push(cur.trim()); cur = ''; }
        cur += s;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}

/**
 * The built-in moods stay in the spoken text. CustomVoice and VoiceDesign perform them as the
 * line is said; rewriting one into an instruction and deleting it is what made them stop. A mood
 * at the front of a piece is repeated on later pieces of the same split, because each piece is a
 * separate generation.
 */
const SPAN_TAG = /^(?:excited|sad|angry|amazed|serious|sarcastic|curious|mischievously|crying|panicked|tired|asmr|singing|whispers|very slowly|very fast|like dracula|deep and loud shouting)$/i;
/**
 * One of the built-in moods, [sad] (a strength, [sad:9], allowed): kept in the text, where the
 * narrator turns it into the delivery from there on. Square brackets are the instruction channel;
 * sounds are not written in them (Ed, 2026-10-11): a Performative Audio Cue is written in round
 * brackets, (giggles), which nothing here touches and Breeze performs. [laughing] is an instruction
 * like any other words. (In an ePub the Breeze sidecar still performs the seven sound
 * words it finds in square brackets: there they are the book's text.)
 */
function isModelTag(inner) {
    const word = String(inner || '').replace(/\s*:\s*\d+(?:\.\d+)?\s*$/, '').trim();
    return SPAN_TAG.test(word);
}

/**
 * The text with every bracket, [tag] or [[tag]], blanked to spaces of the same length, for
 * finding sentence ends and speech tags. A full stop inside a bracket does not end the
 * sentence: "[[Read it plainly. Speak softly]]" is one instruction, and none of a bracket's
 * words are a speech tag.
 */
function blankBrackets(text) {
    // A title's full stop does not end a sentence: '"Well," said Mrs. Gardiner, "but..."' -- the
    // second half was given to "Gardiner", not Mrs Gardiner. Same length, so positions still match.
    return String(text || '').replace(/\[\[[^\]\n]*\]\]|\[[^\]\n]*\]/g, m => ' '.repeat(m.length))
        .replace(/\b(Mr|Mrs|Ms|Dr|St|Mt|Prof|Rev|Capt|Col|Gen|Lt|Sgt|Mme|Mlle|Messrs)\./g, '$1\u00B7');
}

/**
 * The quotations of a paragraph, as a fresh global regex. Double quotes, straight or curly; a
 * paragraph with none uses single curly quotes, as British editions do ('‘We have to go,’ Tom
 * said.' -- Stephen Baxter's Xeelee books have 28,000 of them and no double ones). A ’ followed
 * by a letter is an apostrophe ("It’s"), not the quotation's end. Singles inside a paragraph
 * with double quotes are quotations within dialogue, and stay part of it.
 */
const DOUBLE_QUOTE = /[“"][^”"]+[”"]/;
function quoteRegex(text) {
    return DOUBLE_QUOTE.test(blankBrackets(text)) ? /[“"]([^”"]+)[”"]/g
        : /‘((?:[^‘’\n]|’(?=[A-Za-z]))+)’(?![A-Za-z])/g;
}

/**
 * Whether brackets in the text can be instructions. Not in an ePub: nobody can write a tag into
 * one, so every bracket there is the book's own words -- Alice's "[later editions continued as
 * follows ...]" was taken as an instruction and never read. Reading and Find characters set it
 * from the document; Try it, whose text is the reader's own, always honours tags.
 */
let _narrTags = true;
function narrTagsFor(doc) {
    _narrTags = !(doc && doc.kind === 'epub');
}

/**
 * One notation (Ed, 2026-10-10): in text the reader writes, a bracket of their own words means
 * exactly what [[...]] means, wherever it is -- so it is turned into one before anything reads
 * the text, and the two cannot behave differently. The built-in moods ([sad], [sad:9]) stay
 * single, in the text. In an ePub nothing changes: its brackets are the book's text.
 */
function oneNotation(text) {
    // A built-in mood is the same in double brackets: [[sad]] is [sad].
    const s = String(text || '').replace(/\[\[([^\[\]\n]+)\]\]/g, (all, inner) => isModelTag(inner) ? '[' + inner + ']' : all);
    // In an ePub a double bracket is the book's text, read exactly as a single one is.
    if (!_narrTags) return s.replace(/\[\[([^\[\]\n]+)\]\]/g, '[$1]');
    return s.replace(/(?<!\[)\[([^\[\]\n]+)\](?!\])/g, (all, inner) =>
        isModelTag(inner) || !inner.trim() ? all : '[[' + SOFT + inner + ']]');
}
/** Marks a [[tag]] that was written [tag]: added to the speaker's instruction, not overriding it. */
const SOFT = '\u0001';
function splitSoft(tag) {
    const s = String(tag || '');
    return s.charAt(0) === SOFT ? { text: s.slice(1).trim(), soft: true } : { text: s, soft: false };
}

function doubleTag(text) {
    if (!_narrTags) return '';
    const all = (String(text || '').match(/\[\[[^\]\n]+\]\]/g) || []).map(m => m.slice(2, -2).trim()).filter(Boolean);
    const hard = all.filter(x => x.charAt(0) !== SOFT);
    if (hard.length) return hard[0];
    const soft = all.map(x => x.slice(1).trim()).filter(Boolean);
    if (soft.length) return SOFT + soft.join(', ');
    const m = /\[\[([^\]\n]+)\]\]/.exec(String(text || ''));
    return m && m[1].trim() ? m[1].trim() : '';
}
function stripDoubles(text) {
    // In an ePub a double bracket is the book's text, read as a single one is.
    if (!_narrTags) return String(text || '');
    return String(text || '').replace(/\[\[[^\]\n]*\]\]/g, ' ')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/[ \t]+([,:.!?])/g, '$1');
}
/** One space either side of a bracket that was glued to a word. Existing spaces stay. */
function padBracketTags(text) {
    return String(text || '')
        .replace(/(\S)(\[[^\]\n]+\])/g, '$1 $2')
        .replace(/(\[[^\]\n]+\])(\S)/g, '$1 $2');
}
/** Later pieces of one split keep a span tag that opened the first piece. */
function carrySpan(pieces) {
    if (!pieces.length) return pieces;
    const m = /^\s*\[([^\]\n]+)\]/.exec(pieces[0]);
    if (!m || !SPAN_TAG.test(m[1].trim())) return pieces;
    const tag = '[' + m[1].trim() + ']';
    return pieces.map(function (p, i) {
        if (i === 0 || /^\s*\[/.test(p)) return p;
        return tag + ' ' + p;
    });
}

/**
 * Direction (docs/archive/qwen-tts-plan.md 4, slice 3): how the spoken lines in a piece should sound,
 * read from the text around them. '' is plain narration, the narrator's standing style.
 *
 * Per paragraph rather than per utterance. Fiction gives each speaker their own paragraph --
 * the line, the "she snapped", the gesture -- so the paragraph is the unit a direction belongs
 * to, and keeping it whole keeps the intonation that runs across its sentences. Cutting out
 * "he said." to voice it apart would lose that and leave fragments too short to sound right.
 *
 * The speech tag's own words are the cue. "Anna shouts, speaks loudly, forcefully, fast"
 * is that clause with the name left out, not a stock phrase. "Said", "asked" and "told"
 * add nothing. Failing a tag, the line's own punctuation. Only outside the quotes, so a
 * character saying "whispered" is not a whisper.
 */
function cuePhrase(clause, who) {
    let s = String(clause || '').replace(/\u00B7/g, '.').replace(/\[\[[^\]\n]*\]\]/g, ' ').replace(/\[[^\]\n]*\]/g, ' ');
    // Another clause is someone else's: '"Go," Anna said, and Tom nodded.' is told nothing of Tom.
    s = s.split(/,\s*(?:and|but|then|while|as)\b/i)[0];
    // Whom a word is aimed at goes with its preposition: "said to Anna" is nothing, "turning to Anna" is "turning".
    s = s.replace(/\b(?:to|at|toward|towards|with|on|onto|into|for|from|past|behind|beside|over|under|about|by)\s+(?:(?:his|her|their|my|your|our)\s+[a-z][\w’'-]*|[A-Z][\w’'-]*(?:\s+[A-Z][\w’'-]*)*|him|her|them|me|us)\b/g, ' ');
    // Before the speech verb stands the speaker -- "the banker said" -- not how it was said; an
    // adverb there is kept: "Anna sadly said" is "sadly".
    const verb = /\b(said|says|asked|asks|replied|answered|cried|called|whispered|murmured|muttered|shouted|yelled|snapped|hissed|growled|barked|roared|screamed|sneered|rumbled|pleaded|begged|demanded|insisted|stammered|added|continued|began|told)\b/i.exec(s);
    if (verb && verb.index > 0) {
        const lead = s.slice(0, verb.index);
        if (lead.trim().split(/\s+/).length <= 4) s = (lead.match(/\b\w+ly\b/g) || []).join(' ') + ' ' + s.slice(verb.index);
    }
    const words = s.split(/\s+/).map(function (w) {
        return w.replace(/^[^A-Za-z0-9'’]+|[^A-Za-z0-9'’]+$/g, '');
    }).filter(Boolean);
    const drop = [];
    if (who) String(who).split(/\s+/).forEach(function (w) { if (w) drop.push(w); });
    if (words.length && (looksLikeName(words[0]) || isPronoun(words[0]))) drop.push(words[0]);
    if (words.length > 1 && (looksLikeName(words[words.length - 1]) || isPronoun(words[words.length - 1]))) drop.push(words[words.length - 1]);
    // Right after the verb: who speaks ('said Tom, turning away') or who is spoken to.
    for (let i = 1; i < words.length; i++) {
        if (SPEECH_VERB.test(words[i - 1]) && (looksLikeName(words[i]) || isPronoun(words[i]))) drop.push(words[i]);
    }
    drop.forEach(function (w) {
        s = s.replace(new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'ig'), ' ');
    });
    s = s.replace(/\s+/g, ' ').replace(/^[\s,:;.]+|[\s,:;.]+$/g, '').trim();
    const left = s.split(/[^A-Za-z'’]+/).filter(function (w) {
        return w && !/^(say|says|said|ask|asks|asked|tell|tells|told|reply|replies|replied|answer|answers|answered|add|adds|added|continue|continues|continued|begin|begins|began|respond|responds|responded|repeat|repeats|repeated|remark|remarks|remarked|explain|explains|explained|state|states|stated)$/i.test(w);
    });
    return left.length ? s : '';
}

// A speech tag after a quote: "Anna snapped", "she whispered". Not the next sentence.
const SPEECH_TAG = /^\s*(\S+\s+){0,3}?(said|asked|replied|protested|continued|began|added|told|cried|called|answered|admitted|agreed|whispered|murmured|muttered|shouted|yelled|snapped|hissed|laughed|sighed|gasped|wept|sobbed|pleaded|begged|demanded|insisted|stammered|growled|barked|roared|screamed)\b/i;

/**
 * The words around one quotation that can colour it. The lead-in is the same sentence only,
 * back to the previous full stop. What follows counts only when it is still that sentence:
 * "she whispered", or "Anna snapped". "Anna was quietly snoring" is the next sentence.
 */
function quoteCueTag(text, index, length) {
    text = blankBrackets(text);
    const before = text.slice(Math.max(0, index - 80), index).split(/[.!?…”"’]\s/).pop() || '';
    const after = text.slice(index + length, index + length + 80).split(/[.!?…“"‘]/)[0] || '';
    const parts = [before];
    if (/^\s*[a-z]/.test(after) || SPEECH_TAG.test(after)) parts.push(after);
    return parts.join(' ');
}

function narrationDirection(text, el) {
    // Quote marks inside a bracket ([[say "hush" softly]]) do not make a quotation.
    const plain = blankBrackets(text);
    const quotes = plain.match(quoteRegex(plain)) || [];
    if (!quotes.length) {
        // Mostly italic and no dialogue: a character's thought, in most novels.
        try {
            let italic = 0;
            if (el) el.querySelectorAll('em, i').forEach(n => { italic += (n.textContent || '').length; });
            if (italic > 0 && italic >= 0.7 * text.length) return 'thought';
        } catch (e) {}
        return '';
    }
    // Only the tag touching each quotation -- '"...," the drone muttered' -- back to the last
    // sentence end before it and on to the next after it. Searching the whole paragraph made
    // "quietly snoring" a soft line, and a king who screams later in the paragraph turned his
    // captor's calm words into a shout.
    // A tag is part of the quotation's sentence: after it, lowercase ('" the drone muttered')
    // or a name then a speech verb ('" Ferbin protested angrily'); before it, a clause that
    // leads in with a comma or colon. The next sentence is not a tag -- '"Hmm." She relaxed
    // and was quietly snoring' is not a soft line.
    const tags = [];
    const re = quoteRegex(plain);
    let m;
    while ((m = re.exec(plain))) {
        const before = plain.slice(Math.max(0, m.index - 60), m.index).split(/[.!?…”"’]\s/).pop();
        if (/[,:]\s*$/.test(before)) tags.push(before);
        const after = plain.slice(m.index + m[0].length, m.index + m[0].length + 60).split(/[.!?…“"‘]/)[0];
        if (/^\s*[a-z]/.test(after) || SPEECH_TAG.test(after)) tags.push(after);
    }
    const phrases = [];
    tags.forEach(function (tag) {
        const phrase = cuePhrase(tag, '');
        if (phrase && phrases.indexOf(phrase) < 0) phrases.push(phrase);
    });
    if (phrases.length) return phrases.join(', ');
    const spoken = quotes.join(' ');
    if (/!/.test(spoken)) return 'emphatic';
    if (/(—|–|\.\.\.|…)\s*[”"’]/.test(spoken)) return 'breaking off';
    return '';
}

/**
 * Cast (slice 4): who speaks each quotation. A capitalised name within eight words of the
 * quotation, outside it, is the speaker. A speech verb in those words changes which name:
 * the name before the verb speaks ("Jill told Paul" is Jill; Paul was spoken to), and
 * "... said Jill" still counts because nobody is named before the verb. With no verb, the
 * nearer name wins. Commas and colons are not required.
 *
 * A character is keyed by their whole name, lower case: "Mr Bennet" and "Mrs Bennet" are two
 * people, "the King" is "king". A name is matched to the cast whole, else by its last word when
 * only one character has it: "Loesp" is "tyl Loesp" (castKey). A pronoun only resolves when the paragraph names
 * exactly one known speaker; otherwise the line stays with the narrator, which never sounds
 * wrong, where a line in the wrong character's voice would. An untagged line in an unbroken
 * run of dialogue goes to whoever spoke two paragraphs before.
 */
// Sentence words that are capitalised and are not people. Without this, "After" would be
// a character whenever it was the only capital word near a quotation.
const NOT_A_NAME = /^(Again|After|Then|But|And|When|While|Before|Once|Suddenly|However|Meanwhile|Later|Soon|Still|There|Here|Yes|No|Oh|Well|Now|So|Yet|Thus|Therefore|Perhaps|Maybe|He|She|It|They|We|You|I|The|A|An|This|That|These|Those|His|Her|Its|Their|My|Your|Our|Me|Him|Them|Us|In|On|At|From|With|Without|For|Of|To|By|As|Into|Across|Behind|Beside|Outside|Inside|If|Though|Although|Because|Since|Until|Even|Only|Just|Not|All|Some|Every|Each|Both|What|Why|How|Where|Who|Which|Someone|Something|Nothing|Nobody|Everyone|Everything|Somewhere)$/;
// Dialogue tags only. "talked" is not one: "Bob talked, then Jill said" is Jill.
const SPEECH_VERB = /^(say|says|said|ask|asks|asked|reply|replies|replied|protested|continued|began|added|tell|tells|told|cried|call|calls|called|answered|admitted|agreed|whispered|murmured|muttered|shouted|yelled|snapped|hissed|laughed|sighed|gasped|wept|sobbed|pleaded|begged|demanded|insisted|stammered|growled|barked|roared|screamed|announced|explained|observed|remarked|suggested|warned|retorted|exclaimed|responded|conceded|repeated|interrupted|breathed)$/i;

const FAMILY_RELATION = /^(mother|father|mom|mum|dad|parent|parents|wife|husband|spouse|sister|brother|sibling|siblings|daughter|son|child|children|grandmother|grandfather|grandma|grandpa|aunt|uncle|cousin|niece|nephew)$/i;
const RELATION_NOUN = /^(mother|father|mom|mum|dad|parent|parents|wife|husband|spouse|sister|brother|sibling|siblings|daughter|son|child|children|grandmother|grandfather|grandma|grandpa|aunt|uncle|cousin|niece|nephew|friend|companion|servant|maid|butler|valet|master|mistress|boss|secretary|assistant|guard|captain|soldier|officer|general|doctor|nurse|lawyer|teacher|student|pupil|apprentice|follower|disciple|host|hostess|guest|visitor|neighbor|neighbour|colleague|partner|ally|enemy|rival|captor|captive|peer|associate|clerk|driver|cook|housekeeper|retainer|henchman|agent|representative|delegate|envoy|messenger|successor|predecessor|woman|man|lady|girl|boy|person|people)$/i;

function isPossessive(word) {
    return /^[A-Z][A-Za-z'’-]*[’']s$/i.test(word) || /^[A-Z][A-Za-z'’-]*s[’']$/i.test(word);
}

function isRelationPhrase(who) {
    if (!who) return false;
    const norm = who.replace(/^the\s+/i, '').trim().replace(/[’']s$/, '').replace(/\s+/g, ' ').toLowerCase();
    if (typeof _narrCastAliases !== 'undefined' && _narrCastAliases && _narrCastAliases[norm]) return false;
    const parts = who.trim().split(/\s+/);
    const last = parts[parts.length - 1];
    if (FAMILY_RELATION.test(last)) return true;
    if (parts.length > 1 && (isPossessive(parts[0]) || /^(his|her|their|my|your|our)$/i.test(parts[0])) && RELATION_NOUN.test(last)) {
        return true;
    }
    return false;
}

function quoteWords(text) {
    // A line instruction sits in brackets beside the name. Its words are not part of
    // the eight-word window, or a long instruction would hide the speaker.
    return String(text || '').replace(/\[\[[^\]\n]*\]\]/g, ' ').replace(/\[[^\]\n]*\]/g, ' ').split(/\s+/).map(function (w) {
        return w.replace(/^[^A-Za-z0-9'’]+|[^A-Za-z0-9'’]+$/g, '');
    }).filter(Boolean);
}

function looksLikeName(word) {
    return /^[A-Z][A-Za-z'’-]{1,}$/.test(word) && !NOT_A_NAME.test(word);
}

function isPronoun(word) {
    return /^(he|she|it|they|we|you|i)$/i.test(word);
}

function nameSpan(words, idx) {
    let a = idx, b = idx;
    while (a > 0 && looksLikeName(words[a - 1])) a--;
    while (b + 1 < words.length && looksLikeName(words[b + 1])) b++;
    return words.slice(a, b + 1).join(' ');
}

// A name straight after one of these is who something was done to, not who did it.
const OBJECT_MARK = /^(?:to|at|toward|towards|with|on|onto|into|for|from|past|behind|beside|over|under|after|about|by|of)$/i;

/**
 * Who a sentence is about: its first name or pronoun that does not follow OBJECT_MARK.
 * "Tom turned to Anna." is Tom; "Looking at Tom, Anna smiled." is Anna; "She glared at Tom."
 * is "She". Null when every name in it is an object ("The old man turned to Anna.").
 */
function sentenceSubject(sentence) {
    const words = quoteWords(sentence);
    for (let i = 0; i < words.length; i++) {
        if (i > 0 && OBJECT_MARK.test(words[i - 1])) continue;
        // "Looking at Tom," "Smiling," "Suddenly": an opening participle or adverb, not a name.
        if (i === 0 && /^[A-Z][a-z]{3,}(?:ing|ed|ly)$/.test(words[0]) && /^[a-z]/.test(words[1] || '')) continue;
        if (isPronoun(words[i])) return words[i];
        if (looksLikeName(words[i])) {
            if (isPossessive(words[i])) {
                if (i + 1 < words.length && /^voices?$/i.test(words[i + 1])) {
                    return nameSpan(words, i).replace(/[’']s$/i, '').replace(/s[’']$/i, 's');
                }
                if (i + 1 < words.length && (RELATION_NOUN.test(words[i + 1]) || (i + 2 < words.length && RELATION_NOUN.test(words[i + 2])))) {
                    const rel = RELATION_NOUN.test(words[i + 1]) ? words[i + 1] : words[i + 2];
                    return nameSpan(words, i) + ' ' + rel;
                }
                continue;
            }
            return nameSpan(words, i);
        }
    }
    return null;
}
/** The sentence that ends where `head` ends, brackets blanked. */
function lastSentence(head) {
    const parts = blankBrackets(head).replace(/\s+$/, '').split(/[.!?…]["'”’)\]]*\s+/);
    return parts[parts.length - 1] || '';
}
/** The sentence that starts where `tail` starts, brackets blanked. */
function firstSentence(tail) {
    const m = /^[\s\S]*?(?:[.!?…]|$)/.exec(blankBrackets(tail));
    return m ? m[0] : '';
}

/**
 * Speaker on one side of a quotation. words are in reading order; nearEnd means the
 * quotation follows them. Only the eight words beside the quotation count.
 */
function speakerBeside(words, nearEnd) {
    const n = words.length;
    if (!n) return null;
    const inWindow = i => nearEnd ? (n - 1 - i) < 8 : i < 8;
    const distOf = i => nearEnd ? (n - i) : (i + 1);
    let verbAt = -1;
    if (nearEnd) {
        for (let i = n - 1; i >= 0 && inWindow(i); i--) {
            if (SPEECH_VERB.test(words[i])) { verbAt = i; break; }
        }
    } else {
        for (let i = 0; i < n && inWindow(i); i++) {
            if (SPEECH_VERB.test(words[i])) { verbAt = i; break; }
        }
    }
    if (verbAt >= 0) {
        // The subject stands before the verb. The name after it was spoken to.
        for (let i = verbAt - 1; i >= 0 && inWindow(i); i--) {
            if (isPronoun(words[i])) return { who: words[i], dist: distOf(verbAt), verb: true };
            if (/^voices?$/i.test(words[i]) && i > 0 && isPossessive(words[i - 1])) {
                return { who: nameSpan(words, i - 1).replace(/[’']s$/i, '').replace(/s[’']$/i, 's'), dist: distOf(verbAt), verb: true };
            }
            if (RELATION_NOUN.test(words[i])) {
                let p = i - 1;
                if (p > 0 && !isPossessive(words[p]) && !looksLikeName(words[p]) && !/^(his|her|their|my|your|our|the)$/i.test(words[p])) p--;
                if (p >= 0 && (isPossessive(words[p]) || looksLikeName(words[p]))) {
                    return { who: nameSpan(words, p) + ' ' + words[i], dist: distOf(verbAt), verb: true };
                }
                if (p >= 0 && /^(his|her|their|my|your|our|the)$/i.test(words[p])) {
                    return { who: words[p] + ' ' + words[i], dist: distOf(verbAt), verb: true };
                }
                return { who: words[i], dist: distOf(verbAt), verb: true };
            }
            if (looksLikeName(words[i])) {
                if (isPossessive(words[i])) {
                    if (i + 1 < verbAt) {
                        if (/^voices?$/i.test(words[i + 1])) {
                            return { who: nameSpan(words, i).replace(/[’']s$/i, '').replace(/s[’']$/i, 's'), dist: distOf(verbAt), verb: true };
                        }
                        return { who: nameSpan(words, i) + ' ' + words[i + 1], dist: distOf(verbAt), verb: true };
                    }
                    continue;
                }
                return { who: nameSpan(words, i), dist: distOf(verbAt), verb: true };
            }
        }
        for (let i = verbAt + 1; i < n && inWindow(i); i++) {
            // "the banker said, directing his words at Jessica": a name after a preposition is
            // whom it was aimed at, not who spoke.
            if (i > 0 && OBJECT_MARK.test(words[i - 1])) continue;
            if (isPronoun(words[i])) return { who: words[i], dist: distOf(verbAt), verb: true };
            if (looksLikeName(words[i])) {
                if (isPossessive(words[i])) {
                    if (i + 1 < n) {
                        if (/^voices?$/i.test(words[i + 1])) {
                            return { who: nameSpan(words, i).replace(/[’']s$/i, '').replace(/s[’']$/i, 's'), dist: distOf(verbAt), verb: true };
                        }
                        if (RELATION_NOUN.test(words[i + 1])) {
                            return { who: nameSpan(words, i) + ' ' + words[i + 1], dist: distOf(verbAt), verb: true };
                        }
                    }
                    continue;
                }
                return { who: nameSpan(words, i), dist: distOf(verbAt), verb: true };
            }
        }
        return null;
    }
    for (let i = nearEnd ? n - 1 : 0; inWindow(i) && i >= 0 && i < n; i += nearEnd ? -1 : 1) {
        if (!looksLikeName(words[i])) continue;
        if (isPossessive(words[i])) {
            if (i + 1 < n && /^voices?$/i.test(words[i + 1])) {
                return { who: nameSpan(words, i).replace(/[’']s$/i, '').replace(/s[’']$/i, 's'), dist: distOf(i), verb: false };
            }
            if (i + 1 < n && RELATION_NOUN.test(words[i + 1])) {
                return { who: nameSpan(words, i) + ' ' + words[i + 1], dist: distOf(i), verb: false };
            }
            continue;
        }
        return { who: nameSpan(words, i), dist: distOf(i), verb: false };
    }
    return null;
}

function speakerKey(who) {
    if (!who || /^(he|she|it|they|i)$/i.test(who)) return '';
    if (isRelationPhrase(who)) return '';
    return who.replace(/^the\s+/i, '').trim().replace(/[’']s$/, '').replace(/\s+/g, ' ').toLowerCase();
}

/**
 * The key a name has in `keys` (the cast, or the speakers found so far): the whole name; else
 * its last word, as casts saved before whole names were keyed by it; else the one key that ends
 * in that word ("loesp" is "tyl loesp"). Two characters with that word, as Mr and Mrs Bennet,
 * and a bare "Bennet" matches neither. With no match, the name's own key.
 */
function castKey(key, keys) {
    if (!key || !keys) return key;
    const has = k => (keys instanceof Set ? keys.has(k) : Object.prototype.hasOwnProperty.call(keys, k));
    if (has(key)) return key;
    if (typeof _narrCastAliases !== 'undefined' && _narrCastAliases) {
        const norm = key.replace(/’/g, "'").replace(/\./g, '').replace(/\s+/g, ' ').trim();
        const mapped = _narrCastAliases[key] || _narrCastAliases[norm] || _narrCastAliases[norm.replace(/'/g, '')];
        if (mapped && has(mapped)) return mapped;
    }
    const last = key.split(' ').pop();
    if (last !== key && has(last)) return last;
    const all = keys instanceof Set ? [...keys] : Object.keys(keys);
    const ends = all.filter(k => k === last || k.endsWith(' ' + last));
    return ends.length === 1 ? ends[0] : key;
}


function zoneBefore(text, index) {
    const before = text.slice(0, index);
    const parts = blankBrackets(before).split(/[.!?…]["'”’)\]]*\s/);
    const last = parts[parts.length - 1] || '';
    return { at: before.length - last.length, text: before.slice(before.length - last.length) };
}





/** The quotations in a paragraph, each with the name within eight words of it, if any. */
function narrationQuotes(text) {
    const out = [];
    const re = quoteRegex(text);
    // Found with brackets blanked: quote marks inside one ([[say "hush" softly]]) are part of
    // the instruction, not a quotation. The words come from the text, brackets and all.
    const plain = blankBrackets(text);
    let m;
    while ((m = re.exec(plain))) {
        // Before the quote, only its own sentence: '"Late," Tom said. "I know," Anna replied.' is
        // Anna's -- the previous sentence's "Tom said" used to win, being nearer than "Anna replied".
        // Only the narration counts: a name inside a quotation is someone spoken to or about.
        // '"Really, Mr. Collins," cried Elizabeth, "you puzzle me."' gave its second half to Collins.
        const bare = plain.replace(quoteRegex(plain), all => ' '.repeat(all.length));
        const lead = zoneBefore(bare, m.index);
        const before = quoteWords(bare.slice(lead.at, m.index));
        const after = quoteWords(bare.slice(m.index + m[0].length));
        let left = speakerBeside(before, true);
        let right = speakerBeside(after, false);
        // No speech verb: the action beat beside the quotation speaks, and its subject is the
        // speaker -- 'Tom turned to Anna. "We have to go."' is Tom, not the nearer Anna. A beat
        // whose names are all objects names nobody, and the narrator keeps the line.
        const beatBefore = lastSentence(bare.slice(0, m.index));
        const beatAfter = firstSentence(bare.slice(m.index + m[0].length));
        if (left && !left.verb) {
            const s = sentenceSubject(beatBefore);
            left = s ? { who: s, dist: left.dist, verb: false } : null;
        } else if (!left && !/[A-Za-z]/.test(bare.slice(lead.at, m.index))) {
            // A quote that opens its sentence: the sentence before is its action beat.
            const s = sentenceSubject(beatBefore);
            if (s) left = { who: s, dist: 1, verb: false };
        }
        if (right && !right.verb) {
            const s = sentenceSubject(beatAfter);
            right = s ? { who: s, dist: right.dist, verb: false } : null;
        }
        // A speech verb beats a bare name. Two verbs: the closer one. Otherwise the nearer name.
        let pick = null;
        if (left && right) {
            if (left.verb !== right.verb) pick = left.verb ? left : right;
            else pick = left.dist <= right.dist ? left : right;
        } else pick = left || right;
        const who = pick ? pick.who : null;
        const inner = text.slice(m.index + 1, m.index + m[0].length - 1);
        let key = castKey(speakerKey(who), _narrCast);
        let tag = quoteCueTag(text, m.index, m[0].length);
        // Smart Cast's script by the quote's words alone yields to a speaking word in the text:
        // '"What?" said Paul.' stays Paul's, whoever Gemini heard say "What?" elsewhere.
        if (!(key && pick && pick.verb) && typeof _narrCastScript !== 'undefined' && _narrCastScript && Object.keys(_narrCastScript).length) {
            const norm = inner.trim().toLowerCase();
            const nKey = normQuoteKey(inner);
            const matchedKey = _narrCastScript[norm] || _narrCastScript[nKey];
            if (matchedKey && typeof _narrCast !== 'undefined' && _narrCast && _narrCast[matchedKey]) {
                key = matchedKey;
                const matchedCue = typeof _narrCastCues !== 'undefined' && _narrCastCues && (_narrCastCues[norm] || _narrCastCues[nKey]);
                if (matchedCue && !tag) tag = matchedCue;
            }
        }
        const q = {
            start: m.index, end: m.index + m[0].length, inner: inner, who: who,
            tag: tag,
            key: key,
            context: [beatBefore, beatAfter]
        };
        out.push(q);
    }
    return out;
}

function normQuoteKey(s) {
    return String(s || '').trim().toLowerCase()
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2014\u2013]|--/g, '-')
        .replace(/\u2026/g, '...')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Speakers for a run of paragraph texts: an array (one per text) of its quotations with `key`
 * resolved as far as the rules allow. `known` is the set of speaker keys named explicitly
 * anywhere in the book as loaded, which is what a pronoun may resolve to.
 */
/**
 * True when `key` stands beside the quotation as someone other than its sentence's subject:
 * '"Go," she told Tom.' or 'She glared at Tom. "Get out."' -- Tom is spoken to, so "she" is
 * not Tom. 'Anna stood up. "Go," she said.' leaves Anna the subject, and "she" is Anna.
 */
function doneTo(q, key, known) {
    return (q.context || []).some(s => {
        const named = quoteWords(s).filter(looksLikeName).map(w => castKey(speakerKey(w), known));
        if (named.indexOf(key) < 0) return false;
        const subject = sentenceSubject(s);
        return !subject || castKey(speakerKey(subject), known) !== key;
    });
}

/** A paragraph's block index (data-model-index), the key Smart Cast's script uses; -1 if none. */
function scriptBlockIndex(el) {
    const idx = el && el.getAttribute ? parseInt(el.getAttribute('data-model-index'), 10) : NaN;
    return isFinite(idx) ? idx : -1;
}

/** `at`, when given, is each text's block index, for Smart Cast's per-paragraph script. */
function attributeParagraphs(texts, known, at) {
    const result = [];
    // There is no back-and-forth guess: a line with nothing naming its speaker is the
    // narrator's. "Whoever spoke two lines before" was wrong once in three in Pride and
    // Prejudice, where a third person answers untagged -- Darcy's "Certainly not." read as
    // Bingley (removed in 0.16.39; Ed: correct over voiced).
    let lastAddressed = null;                   // character vocatively addressed in question just before
    let lastQuestionSpeaker = null;             // speaker of that question
    for (let textIdx = 0; textIdx < texts.length; textIdx++) {
        const text = texts[textIdx];
        const qs = narrationQuotes(text);
        if (!qs.length) {
            result.push(qs);
            // Backward voice attribution: e.g. "The voice was Duke Leto's."
            const voiceMatch = /^\s*the\s+voice\s+(?:was|belonged\s+to)\s+([A-Z][\w’'-]+(?:\s+[A-Z][\w’'-]+)?)[’']s/i.exec(text);
            if (voiceMatch) {
                const vk = castKey(speakerKey(voiceMatch[1]), known);
                if (vk && known.has(vk)) {
                    if (result.length > 1 && result[result.length - 2].length > 0) {
                        const prevQs = result[result.length - 2];
                        for (const pq of prevQs) {
                            if (!pq.key) pq.key = vk;
                        }
                    }
                    continue;
                }
            }
            // A long description, or narration naming two or more characters, ends a question's
            // claim on the answer (rule 1 below): who answers after it is a guess.
            const beat = blankBrackets(text);
            const beatSpans = (beat.match(/[A-Z][\w’'-]+/g) || []).concat(beat.match(/[A-Z][\w’'-]+(?:\s+[A-Z][\w’'-]+)+/g) || []);
            const beatNamed = new Set(beatSpans.map(w => castKey(speakerKey(w), known)).filter(k => known.has(k)));
            if (text.length > 350 || beatNamed.size >= 2) {
                lastAddressed = null;
                lastQuestionSpeaker = null;
            }
            continue;
        }

        // Smart Cast's script for this very paragraph ('@<block>:<quote>') overrides the rules:
        // Gemini read the quote in place. (The words-only entries were applied in narrationQuotes.)
        const block = at && at[textIdx] >= 0 ? at[textIdx] : -1;
        if (block >= 0 && typeof _narrCastScript !== 'undefined' && _narrCastScript && Object.keys(_narrCastScript).length) {
            for (const q of qs) {
                const rawNorm = (q.inner || '').trim().toLowerCase();
                const nKey = normQuoteKey(q.inner);
                const k = '@' + block + ':' + rawNorm;
                const kNorm = '@' + block + ':' + nKey;
                const matched = _narrCastScript[k] || _narrCastScript[kNorm];
                if (matched && typeof _narrCast !== 'undefined' && _narrCast && _narrCast[matched]) {
                    q.key = matched;
                    const cue = (typeof _narrCastCues !== 'undefined' && _narrCastCues) ? (_narrCastCues[k] || _narrCastCues[kNorm]) : '';
                    if (cue && !q.tag) q.tag = cue;
                }
            }
        }
        const outside = blankBrackets(text).replace(quoteRegex(text), ' ');
        const candSpans = (outside.match(/[A-Z][\w’'-]+/g) || []).concat(outside.match(/[A-Z][\w’'-]+(?:\s+[A-Z][\w’'-]+)+/g) || []);
        const named = new Set(candSpans.map(w => castKey(speakerKey(w), known)).filter(k => known.has(k)));
        const explicit = new Set(qs.filter(q => q.key).map(q => q.key));
        const isAnswering = /\b(answered|replied|responded|retorted|countered|conceded)\b/i.test(outside) ||
            qs.some(q => /\b(answered|replied|responded|retorted|countered|conceded)\b/i.test(q.tag || ''));

        for (const q of qs) {
            if (q.key) continue;

            // 1. If answering a question that addressed a known character:
            if (isAnswering && lastAddressed && known.has(lastAddressed) && lastAddressed !== lastQuestionSpeaker) {
                const possessorMatch = q.who && q.who.match(/^([A-Z][A-Za-z'’-]*)[’']s\s+/i);
                const possessorKey = possessorMatch ? castKey(speakerKey(possessorMatch[1]), known) : null;
                if (!possessorKey || possessorKey !== lastAddressed) {
                    q.key = lastAddressed;
                    continue;
                }
            }

            // 2. Standard pronoun / single named candidate
            if (q.who && named.size === 1 && !doneTo(q, [...named][0], known)) q.key = [...named][0];   // "he said", one candidate
            else if (explicit.size === 1) q.key = [...explicit][0];           // one speaker per paragraph
        }
        const speaker = (qs.find(q => q.key) || {}).key;

        let nextAddressed = null;
        for (const q of qs) {
            if (/[?]["'”’]?\s*$/.test(q.inner) || /[?]/.test(q.inner)) {
                const endMatch = /[,\s]+([A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+)?)\s*[?]["'”’]?\s*$/.exec(q.inner);
                const startMatch = /^\s*["'“‘]?\s*([A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+)?)\s*,\s+[^?!]+[?]/i.exec(q.inner);
                const voc = (endMatch && endMatch[1]) || (startMatch && startMatch[1]);
                if (voc && !NOT_A_NAME.test(voc)) {
                    const vk = castKey(speakerKey(voc), known);
                    if (vk && known.has(vk) && vk !== speaker) {
                        nextAddressed = vk;
                        break;
                    }
                }
            }
        }
        lastAddressed = nextAddressed;
        lastQuestionSpeaker = speaker;

        result.push(qs);
    }
    return result;
}

function blockPlain(el) {
    if (el == null) return '';
    if (typeof el === 'string') return el;
    return el.innerText || '';
}

/** Speaker keys named outright (not by pronoun) anywhere in the loaded book. */
function knownSpeakers(all) {
    const known = new Set();
    for (const el of all) {
        const t = blockPlain(el);
        if (!/[“"‘]/.test(t)) continue;
        for (const q of narrationQuotes(t)) if (q.key) known.add(q.key);
    }
    return known;
}

/**
 * Paragraph texts Find characters reads. A markdown or text file keeps the whole book
 * in DocumentModel; the preview only mounts a window of it, so a scan of the blocks on
 * screen missed anyone further on. An epub's model is not that window's plain text, so
 * the scan stays on the chapter that is loaded.
 */
function castScanTexts() {
    if (typeof DocumentModel !== 'undefined' && DocumentModel && DocumentModel.kind !== 'epub'
        && Array.isArray(DocumentModel.blocks) && DocumentModel.blocks.length) {
        return {
            whole: true,
            texts: DocumentModel.blocks.map(b => oneNotation(String(b && b.raw || '').trim())),
            at: DocumentModel.blocks.map((b, i) => i)
        };
    }
    const all = (typeof document !== 'undefined' && document.querySelectorAll)
        ? Array.from(document.querySelectorAll('#editor .block')) : [];
    return { whole: false, texts: all.map(el => oneNotation((el.innerText || '').trim())), at: all.map(scriptBlockIndex) };
}

/**
 * The characters with how many lines each speaks, for the cast list in Narrator Manager.
 * Sent to the host as host_narrator_cast. `whole` says whether this was the full book.
 */
window.narrationCastScan = function () {
    narrTagsFor(typeof DocumentModel !== 'undefined' ? DocumentModel : null);
    const src = castScanTexts();
    const known = knownSpeakers(src.texts);
    const counts = {}, names = {};
    attributeParagraphs(src.texts, known, src.at).forEach(qs => qs.forEach(q => {
        if (!q.key) return;
        counts[q.key] = (counts[q.key] || 0) + 1;
        if (q.who && !/^(he|she|it|they|i)$/i.test(q.who)) {
            const n = names[q.key] = names[q.key] || {};
            n[q.who] = (n[q.who] || 0) + 1;
        }
    }));
    // A bare surname found alone ("Loesp") is the one character whose whole name ends in it
    // ("tyl Loesp"); with two such characters (Mr and Mrs Bennet) it stays apart.
    Object.keys(counts).filter(k => k.indexOf(' ') < 0).forEach(k => {
        const whole = Object.keys(counts).filter(w => w.endsWith(' ' + k));
        if (whole.length !== 1) return;
        counts[whole[0]] += counts[k];
        const into = names[whole[0]] = names[whole[0]] || {};
        Object.keys(names[k] || {}).forEach(n => { into[n] = (into[n] || 0) + names[k][n]; });
        delete counts[k];
        delete names[k];
    });
    const list = Object.keys(counts).filter(k => counts[k] >= 2).map(k => {
        const forms = names[k] || {};
        const name = Object.keys(forms).sort((a, b) => forms[b] - forms[a])[0] || k;
        return { key: k, name: name, lines: counts[k] };
    }).sort((a, b) => b.lines - a.lines);
    narrLog('cast scan: ' + list.length + ' characters over ' + src.texts.length + ' blocks'
        + (src.whole ? ', whole book' : ', loaded part'));
    try {
        window.chrome.webview.postMessage('host_narrator_cast:' + JSON.stringify({ whole: src.whole, characters: list }));
    } catch (e) {}
    return list;
};

/**
 * Extracts dialogue paragraphs from the document/chapter for the Gemini Script Director.
 * Sent to the host as host_narrator_gemini_payload.
 */
window.narrationGeminiPayload = function () {
    narrTagsFor(typeof DocumentModel !== 'undefined' ? DocumentModel : null);
    const src = castScanTexts();
    const blocks = [];
    // Each excerpt's block index, so the host keys Gemini's answer to the paragraph it was about.
    const paras = [];
    for (let i = 0; i < src.texts.length; i++) {
        const t = (src.texts[i] || '').trim();
        if (/[“"‘]/.test(t)) {
            let combined = t;
            // If this quote has no speech tag in its own paragraph, and the next paragraph is an explicit voice attribution
            if (i + 1 < src.texts.length) {
                const nextT = (src.texts[i + 1] || '').trim();
                if (/^\s*the\s+voice\s+(?:was|belonged\s+to)\b/i.test(nextT)) {
                    combined = combined + ' ' + nextT;
                }
            }
            // If preceding paragraph was a short entrance/action beat and current quote only has a pronoun
            if (i > 0 && /^\s*["'“‘]/.test(t) && /\b(he|she|they)\s+said\b/i.test(t)) {
                const prevT = (src.texts[i - 1] || '').trim();
                if (prevT && !/[“"‘]/.test(prevT) && prevT.length < 200 && /\b[A-Z][\w’'-]+/.test(prevT)) {
                    combined = prevT + ' ' + combined;
                }
            }
            blocks.push(combined);
            paras.push(src.at[i]);
            if (blocks.length >= 200) break;
        }
    }
    if (!blocks.length) {
        for (let i = 0; i < Math.min(src.texts.length, 50); i++) {
            const t = (src.texts[i] || '').trim();
            if (t) { blocks.push(t); paras.push(src.at[i]); }
        }
    }
    let docTitle = "";
    if (typeof DocumentModel !== 'undefined' && DocumentModel && DocumentModel.title) {
        docTitle = DocumentModel.title;
    } else if (typeof document !== 'undefined' && document.title && document.title !== "TypoZen Editor") {
        docTitle = document.title;
    }
    narrLog('gemini payload: ' + blocks.length + ' dialogue blocks extracted'
        + (src.whole ? ', whole book' : ', loaded part') + (docTitle ? ', title: ' + docTitle : ''));
    try {
        window.chrome.webview.postMessage('host_narrator_gemini_payload:' + JSON.stringify({
            whole: src.whole,
            title: docTitle,
            blocks: blocks,
            paras: paras
        }));
    } catch (e) {}
    return blocks;
};

function chapterBoundsAt(bi) {
    const total = (typeof DocumentModel !== 'undefined' && DocumentModel && Array.isArray(DocumentModel.blocks))
        ? DocumentModel.blocks.length : 0;
    try {
        if (typeof _bookUnits !== 'undefined' && _bookUnits && _bookUnits.length) {
            for (let i = 0; i < _bookUnits.length; i++) {
                const u = _bookUnits[i];
                if (u && bi >= u.start && bi < u.end) return { start: u.start, end: u.end, total: total || u.end };
            }
        }
    } catch (e) {}
    try {
        if (typeof _chapterEntries !== 'undefined' && _chapterEntries && _chapterEntries.length) {
            let start = 0, end = total;
            for (let i = 0; i < _chapterEntries.length; i++) {
                const at = _chapterEntries[i].bi | 0;
                if (at <= bi) start = at;
                else { end = at; break; }
            }
            if (end > start) return { start: start, end: end, total: total || end };
        }
    } catch (e) {}
    const all = (typeof document !== 'undefined' && document.querySelectorAll)
        ? Array.from(document.querySelectorAll('#editor .block')) : [];
    if (all.length) {
        const s = scriptBlockIndex(all[0]);
        const e = scriptBlockIndex(all[all.length - 1]);
        if (s >= 0 && e >= s) return { start: s, end: e + 1, total: Math.max(total, e + 1) };
    }
    return { start: 0, end: total, total: total };
}

function hasScriptInRange(uStart, uEnd) {
    if (!_narrCastScript) return false;
    const keys = Object.keys(_narrCastScript);
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (k.charCodeAt(0) !== 64) continue; // '@'
        const colon = k.indexOf(':');
        if (colon <= 1) continue;
        const idx = parseInt(k.slice(1, colon), 10);
        if (idx >= uStart && idx < uEnd) return true;
    }
    return false;
}

function blockPlainAtModelIndex(bi) {
    if (typeof DocumentModel !== 'undefined' && DocumentModel && Array.isArray(DocumentModel.blocks) && DocumentModel.blocks[bi]) {
        if (typeof DocumentModel.blockText === 'function') return oneNotation(String(DocumentModel.blockText(bi) || '').trim());
        return oneNotation(String(DocumentModel.blocks[bi].raw || '').trim());
    }
    if (typeof document !== 'undefined' && document.querySelector) {
        const el = document.querySelector('#editor .block[data-model-index="' + bi + '"]');
        if (el) return oneNotation((el.innerText || '').trim());
    }
    return '';
}

function scriptChapterRange(uStart, uEnd) {
    if (!(uEnd > uStart)) return false;
    const rangeKey = uStart + ':' + uEnd;
    if (_autoScriptedRanges[rangeKey]) return false;
    if (hasScriptInRange(uStart, uEnd)) {
        _autoScriptedRanges[rangeKey] = true;
        return false;
    }
    const blocks = [];
    const paras = [];
    for (let i = uStart; i < uEnd; i++) {
        const t = blockPlainAtModelIndex(i);
        if (/[“"‘]/.test(t)) {
            let combined = t;
            if (i + 1 < uEnd) {
                const nextT = blockPlainAtModelIndex(i + 1);
                if (/^\s*the\s+voice\s+(?:was|belonged\s+to)\b/i.test(nextT)) {
                    combined = combined + ' ' + nextT;
                }
            }
            if (i > uStart && /^\s*["'“‘]/.test(t) && /\b(he|she|they)\s+said\b/i.test(t)) {
                const prevT = blockPlainAtModelIndex(i - 1);
                if (prevT && !/[“"‘]/.test(prevT) && prevT.length < 200 && /\b[A-Z][\w’'-]+/.test(prevT)) {
                    combined = prevT + ' ' + combined;
                }
            }
            blocks.push(combined);
            paras.push(i);
            if (blocks.length >= 200) break;
        }
    }
    _autoScriptedRanges[rangeKey] = true;
    if (!blocks.length) return false;
    _bgScriptingChapter = true;
    readBarPaint();
    narrLog('auto-script: requesting background Gemini script for blocks ' + uStart + '..' + uEnd + ' (' + blocks.length + ' dialogue blocks)');
    try {
        window.chrome.webview.postMessage('host_narrator_gemini_auto:' + JSON.stringify({
            blocks: blocks,
            paras: paras
        }));
    } catch (e) {}
    return true;
}

function maybeAutoScriptChapterAt(bi, checkImminentNext) {
    // Block ranges mean nothing in another document: what was asked for in the last one, and
    // its "Scripting..." status, do not carry over.
    const doc = (typeof DocumentModel !== 'undefined' && DocumentModel) ? DocumentModel.blocks : null;
    if (doc !== _autoScriptedDoc) {
        _autoScriptedDoc = doc;
        _autoScriptedRanges = {};
        _bgScriptingChapter = false;
    }
    readBarPaint();
    if (!_narrAutoSmartCast || _narrPrivate || !_narrCast || !Object.keys(_narrCast).length || !(bi >= 0)) return false;
    const bounds = chapterBoundsAt(bi);
    let triggered = scriptChapterRange(bounds.start, bounds.end);
    if (checkImminentNext && bounds.end > bounds.start && bounds.end < bounds.total) {
        const span = bounds.end - bounds.start;
        const threshold = bounds.end - Math.max(20, Math.floor(span * 0.35));
        if (bi >= threshold) {
            const nextBounds = chapterBoundsAt(bounds.end);
            if (nextBounds.end > nextBounds.start && nextBounds.start >= bounds.end) {
                if (scriptChapterRange(nextBounds.start, nextBounds.end)) triggered = true;
            }
        }
    }
    return triggered;
}
window.maybeAutoScriptChapterAt = maybeAutoScriptChapterAt;

window.narrationChapterInfo = function () {
    const src = castScanTexts();
    let minIdx = -1, maxIdx = -1, dlgBlocks = 0;
    for (let i = 0; i < src.texts.length; i++) {
        const idx = src.at[i];
        if (idx >= 0) {
            if (minIdx < 0 || idx < minIdx) minIdx = idx;
            if (idx + 1 > maxIdx) maxIdx = idx + 1;
        }
        const t = (src.texts[i] || '').trim();
        if (/[“"‘]/.test(t)) dlgBlocks++;
    }
    const info = { start: minIdx >= 0 ? minIdx : 0, end: maxIdx > 0 ? maxIdx : src.texts.length, dialogueBlocks: dlgBlocks, whole: !!src.whole };
    try {
        window.chrome.webview.postMessage('host_narrator_chapter_info:' + JSON.stringify(info));
    } catch (e) {}
    return info;
};

/** A cast line's own direction: the speech tag's words, else its punctuation. */
function quoteDirection(q) {
    const phrase = cuePhrase(q.tag || '', q.who);
    if (phrase) return phrase;
    if (/!/.test(q.inner)) return 'emphatic';
    if (/(—|–|\.\.\.|…)\s*$/.test(q.inner)) return 'breaking off';
    return '';
}

/**
 * A paragraph cut between voices: each line of a cast character in their voice, and the
 * narration around them -- including lines by characters with no voice of their own -- in
 * the narrator's.
 */
function castSay(key) {
    const s = _narrCastSay && _narrCastSay[key];
    return typeof s === 'string' ? s.trim() : '';
}


/**
 * Up to `maxBatches` batches of pieces, starting with the block all[from]. Each piece carries
 * its block's document index as `at`, and its direction; with a cast, a paragraph where a
 * cast character speaks is cut between their voice and the narrator's.
 */
/**
 * Where `part` begins in `full` when it is full's tail, ignoring whitespace (the cursor's
 * text comes from a DOM range, the narrator's from innerText, and they space differently);
 * -1 when it is not the tail, so the caller reads the whole paragraph rather than guess.
 */
function narrationTailStart(full, part) {
    const strip = s => String(s || '').replace(/\s+/g, '');
    const p = strip(part), f = strip(full);
    if (!p || p.length >= f.length || !f.endsWith(p)) return -1;
    let need = p.length, i = full.length;
    while (i > 0 && need > 0) { i--; if (!/\s/.test(full[i])) need--; }
    return i;
}

/**
 * firstText: for Read from here, the starting paragraph's text from the cursor's word on
 * (readingCaret / tzPdfTextFromCaret). Without it the narrator read the whole paragraph,
 * as if the cursor had been at its start.
 */
/**
 * One paragraph's pieces, by the README's rules: who reads each quotation and what each piece is
 * told. `text` has been through oneNotation; `quotes` is its attribution, when there is a cast;
 * `cut` is where Read from here starts inside it. Reading through and reading a selection both
 * use it, so the two cannot follow different rules.
 */
function readingPieces(text, el, quotes, cut, noCast) {
    return directedPieces(text, quotes || narrationQuotes(text), cut > 0 ? cut : 0, el, !!noCast);
}

/**
 * Where each instruction in text[lo, hi) starts directing: [{ at, tag }] in order. Brackets side by
 * side are one instruction (two singles both added, a double winning). One in the middle of a
 * sentence counts from that sentence's start, so no sentence is cut in two. Text oneNotation has
 * made: every instruction is [[...]]. In an ePub there are none.
 */
function instructionStarts(text, lo, hi) {
    const out = [];
    if (!_narrTags) return out;
    const seg = text.slice(lo, hi);
    const re = /(?:\[\[[^\]\n]+\]\][ \t]*)+/g;
    let m;
    while ((m = re.exec(seg))) {
        const tag = doubleTag(m[0]);
        if (!tag) continue;
        out.push({ at: lo + m.index, tag: tag });
    }
    return out;
}

/**
 * A paragraph's pieces by the two rules (README, "Characters, voices and directing a line"):
 *  1. A bracket inside a quote directs that quote, from where it is until the quote's next
 *     bracket or the end of the quote.
 *  2. A bracket outside quotes directs the narrator, from where it is until the next narrator
 *     bracket or the end of the paragraph -- across quotes, and into a quote the narrator reads
 *     (no voice) unless that quote has its own.
 * Each change of instruction is a new piece. A quote with a voice is that voice's; the rest is
 * the narrator's, kept in one piece wherever the instruction stays the same. `from` is where Read
 * from here starts; `noCast` reads every quote in the narrator's voice (Try it out).
 */
function directedPieces(text, quotes, from, el, noCast) {
    const qs = (quotes || []).slice().sort((a, b) => a.start - b.start);
    // The narrator's instructions: brackets outside every quote. Quote text stays, so its full
    // stops still end sentences; a start that falls inside a quote moves to the quote's end.
    let outside = text;
    qs.forEach(q => {
        const inner = text.slice(q.start, q.end).replace(/\[\[[^\]\n]*\]\]/g, m => ' '.repeat(m.length));
        outside = outside.slice(0, q.start) + inner + outside.slice(q.end);
    });
    const narr = instructionStarts(outside, 0, text.length).map(s => {
        const inQ = qs.find(q => s.at > q.start && s.at < q.end);
        return inQ ? { at: inQ.end, tag: s.tag } : s;
    });
    const narratorAt = pos => { let t = ''; for (const s of narr) { if (s.at <= pos) t = s.tag; else break; } return t; };
    // Every stretch of the paragraph, in order: [lo, hi), who reads it, and what it is told.
    const items = [];
    const narration = (lo, hi) => {
        const cuts = [lo].concat(narr.map(s => s.at).filter(at => at > lo && at < hi), [hi]);
        for (let i = 0; i + 1 < cuts.length; i++) items.push({ lo: cuts[i], hi: cuts[i + 1], voice: '', tag: narratorAt(cuts[i]) });
    };
    let cursor = 0;
    for (const q of qs) {
        if (q.start > cursor) narration(cursor, q.start);
        const voice = !noCast && q.key && _narrCast[q.key];
        // One at the quote's start takes its opening mark with it.
        const own = instructionStarts(text, q.start + 1, q.end - 1).map(c => c.at === q.start + 1 ? { at: q.start, tag: c.tag } : c);
        const cuts = [{ at: q.start, tag: '' }].concat(own);
        cuts.forEach((c, i) => {
            const hi = i + 1 < cuts.length ? cuts[i + 1].at : q.end;
            if (hi <= c.at) return;
            // No instruction of its own (yet): a voiced quote has its cast box, an unvoiced one
            // is read by the narrator as directed there.
            const tag = c.tag || (voice ? '' : narratorAt(q.start));
            items.push({ lo: c.at, hi: hi, voice: voice || '', q: q, tag: tag, ownTag: !!c.tag });
        });
        cursor = q.end;
    }
    if (cursor < text.length) narration(cursor, text.length);
    // The narrator's stretches that are told the same thing are read as one piece.
    const merged = [];
    for (const it of items) {
        const last = merged[merged.length - 1];
        if (last && !it.voice && !last.voice && last.tag === it.tag) { last.hi = it.hi; last.q = last.q === it.q ? last.q : null; }
        else merged.push(Object.assign({}, it));
    }
    const out = [];
    // A built-in mood ([sad]) changes the delivery from where it stands to the end of its piece, so
    // one left at the end of the narrator's piece, before a quote, goes on to the narrator's next.
    let carry = '';
    const moods = /(?:\s*\[([^\[\]\n]+)\])+\s*$/;
    merged.forEach((it, i) => {
        let lo = Math.max(it.lo, from), hi = it.hi;
        if (it.voice) { lo = Math.max(lo, it.q.start + 1); hi = Math.min(hi, it.q.end - 1); }
        if (hi <= lo) return;
        let raw = text.slice(lo, hi);
        // Read from here inside a quotation keeps its opening mark: it is still a quotation, with its cue.
        const inQ = !it.voice && lo === from && from > 0 && qs.find(q => from > q.start && from < q.end);
        if (inQ) raw = text[inQ.start] + raw;
        // A stretch never starts with the punctuation left after the quote before it ('"Go". Then').
        let spoken = padBracketTags(stripDoubles(raw)).trim().replace(/^[.,;:]+\s*/, '').replace(/^(["“‘])\s+/, '$1');
        if (!it.voice) {
            if (carry) { spoken = carry + ' ' + spoken; carry = ''; }
            // A comma after it ('Anna [whispers], "Go."') does not stop it being at the end.
            const core = spoken.replace(/[\s,;:]+$/, '');
            const end = moods.exec(core);
            if (end && (end[0].match(/\[[^\[\]\n]+\]/g) || []).every(b => SPAN_TAG.test(b.slice(1, -1).replace(/\s*:\s*\d+(?:\.\d+)?\s*$/, '').trim()))
                && merged.slice(i + 1).some(n => !n.voice)) {
                carry = end[0].trim();
                spoken = core.slice(0, end.index).trim() + spoken.slice(core.length).trim();
            }
        }
        // A lead-in cut off by a voiced quote ends there: 'Anna whispered,' left the model talking on.
        // The next stretch may be empty (only a bracket), so look past it to the next with words.
        const next = merged.slice(i + 1).find(n => n.voice || /[A-Za-z0-9]/.test(blankBrackets(text.slice(n.lo, n.hi))));
        if (!it.voice && next && next.voice) {
            spoken = spoken.replace(/,\s*$/, '.');
            if (/[A-Za-z0-9]$/.test(spoken)) spoken += '.';
        }
        // Words to say. A bracket that is not a mood is the book's text in an ePub, and read.
        const words = spoken.replace(/\[([^\[\]\n]+)\]/g, (m, inner) => isModelTag(inner) ? ' ' : m);
        if (!/[A-Za-z0-9]/.test(words)) return;
        const tag = splitSoft(it.tag), t = tag.text;
        const fromQuote = it.q && it.lo >= it.q.start && it.hi <= it.q.end;
        carrySpan(blockPieces(spoken)).forEach(p => out.push(it.voice ? {
            role: 'dialogue', text: p, voice: it.voice, direction: quoteDirection(it.q), speaker: it.q.key,
            instruction: t || castSay(it.q.key), bracket: !!t, hard: !!t && !tag.soft, soft: !!t && tag.soft, box: castSay(it.q.key)
        } : {
            role: 'narration', text: p, direction: fromQuote ? quoteDirection(it.q) : narrationDirection(p, el || null),
            instruction: t, bracket: !!t, hard: !!t && !tag.soft, soft: !!t && tag.soft
        }));
    });
    return out;
}

function narrationBatches(all, from, maxBatches, graduated, firstText) {
    narrTagsFor(typeof DocumentModel !== 'undefined' ? DocumentModel : null);
    const pieces = [];
    const limit = maxBatches * NARRATION_BATCH;
    // Speakers, only when this book has a cast. Attributed from a few paragraphs before the
    // start, so an exchange already under way is recognised.
    let speakers = null, first = from;
    if (Object.keys(_narrCast).length) {
        first = Math.max(0, from - 4);
        const known = knownSpeakers(all);
        Object.keys(_narrCast).forEach(k => known.add(k));
        const span = all.slice(first, Math.min(all.length, from + limit + 40));
        speakers = attributeParagraphs(span.map(el => narrationText(el)), known, span.map(scriptBlockIndex));
    }
    let i = from;
    for (; i < all.length && pieces.length < limit; i++) {
        const at = narrationDocIndex(all[i], i);
        // The text as written, not applyTTSOverrides': those respellings ("livz", "Benny
        // Jesserit") help the Windows and Kokoro voices, but Qwen reads words from their
        // context, and by ear it did better without them -- the respelled name came out
        // distorted (2026-09-24).
        let text = narrationText(all[i]);
        if (!text) continue;
        // Read from here: the starting paragraph from the cursor's word, not its top.
        const cut = (i === from && firstText) ? narrationTailStart(text, oneNotation(speakNumbers(String(firstText).trim()))) : -1;
        readingPieces(text, all[i], speakers && speakers[i - first], cut)
            .forEach((p, k) => pieces.push(Object.assign({ el: all[i], at: at, id: at * 100 + k }, p)));
    }
    if (graduated) {
        const out = graduatedBatches(pieces, maxBatches);
        // Where the next window starts (startQwenNarration carries on from there). A paragraph
        // the window only half covered is taken out of it and read whole by the next one --
        // unless it is all this window holds.
        out.nextFrom = i;
        const left = out.left;
        if (left && left.length) {
            const el = left[0].el;
            const trimmed = out.map(b => b.filter(p => p.el !== el)).filter(b => b.length);
            if (trimmed.length) {
                out.length = 0;
                trimmed.forEach(b => out.push(b));
                out.nextFrom = all.indexOf(el);
            } else out.nextFrom = all.indexOf(el) + 1;
        }
        return out;
    }
    const batches = [];
    for (let k = 0; k < pieces.length && batches.length < maxBatches; k += NARRATION_BATCH) {
        batches.push(pieces.slice(k, k + NARRATION_BATCH));
    }
    return batches;
}

/**
 * Text cut into parts of at most `cap` characters: whole sentences joined while they fit, and
 * a sentence longer than the cap cut at its clause breaks (, ; : and dashes). A clause still
 * longer than the cap stays whole -- nothing is cut mid-phrase.
 */
function splitToCap(text, cap) {
    if (text.length <= cap) return [text];
    const units = [];
    for (const s of text.match(/[^.!?…]+[.!?…]+["'”’)\]]*\s*|[^.!?…]+$/g) || [text]) {
        if (s.length <= cap) { units.push(s); continue; }
        units.push(...(s.match(/[^,;:—–]+[,;:—–]+\s*|[^,;:—–]+$/g) || [s]));
    }
    const out = [];
    let cur = '';
    for (const u of units) {
        if (cur && cur.length + u.length > cap) { out.push(cur.trim()); cur = ''; }
        cur += u;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.filter(t => /[A-Za-z0-9]/.test(t));
}

/**
 * Batches for the start of a reading, sized so that it starts soon and never stalls.
 *
 * The opening batch holds pieces of at most NARRATION_OPENING_CAP characters, so the first
 * sound waits on a short piece rather than a long paragraph. Each later batch is rendered
 * while the audio before it plays, so its pieces may be only as long as that audio covers:
 * the cap grows with the audio queued ahead of it (`slack`), back up to whole paragraphs.
 * A piece over its batch's cap goes in as its first part; the rest waits for the next batch,
 * whose cap is larger. Estimates err safe: audio at 15 characters a second (Matter runs
 * 12-15), render time as batchRenderEstimate.
 */
function graduatedBatches(pieces, maxBatches) {
    const queue = pieces.slice();
    const batches = [];
    let slack = 0;     // seconds of audio queued ahead of the batch being planned
    while (queue.length && batches.length < maxBatches) {
        const cap = batches.length === 0 ? NARRATION_OPENING_CAP
            : Math.max(NARRATION_OPENING_CAP, Math.min(NARRATION_PIECE_CAP, renderableChars(slack)));
        const batch = [];
        while (queue.length && batch.length < NARRATION_BATCH) {
            const p = queue.shift();
            if (p.text.length <= cap) { batch.push(p); continue; }
            const parts = splitToCap(p.text, cap);
            if (parts.length < 2) { batch.push(p); continue; }
            // Ids are labels for the logs: a paragraph's parts are 20101, 20101.1, 20101.2...
            const base = p.base || p.id, n = p.part || 0;
            batch.push(Object.assign({}, p, { text: parts[0], id: n ? base + '.' + n : base }));
            queue.unshift(Object.assign({}, p, { text: parts.slice(1).join(' '), base: base, part: n + 1, id: base + '.' + (n + 1) }));
        }
        if (batches.length) slack -= batchRenderEstimate(batch);
        slack += batch.reduce((s, p) => s + p.text.length / 15, 0);
        batches.push(batch);
    }
    batches.left = queue;     // what did not fit, for narrationBatches' nextFrom
    return batches;
}

/**
 * Seconds of rendering per character of a batch's LONGEST piece -- a batch takes as long as
 * that piece does -- learned from the batches this narrator actually renders and remembered
 * between sessions. A fixed factor went stale twice: 2.2s per second of audio before the CUDA
 * graphs, then half that, and a reader saw "about 14s" for a first passage that took 6.
 * Starts at what this RTX 4070 Ti measured with both graphs: 0.043-0.046 (2026-09-24).
 */
const NARRATION_RATE_KEY = 'narr_render_rate';
let _narrRenderRate = (() => {
    try {
        const v = parseFloat(localStorage.getItem(NARRATION_RATE_KEY));
        if (v > 0.005 && v < 0.5) return v;
    } catch (e) {}
    return 0.045;
})();
const NARRATION_RENDER_MARGIN = 1.15;    // estimates err long by this much; waiting a little beats a gap

/** Seconds the narrator will take over a batch, with the margin: its longest piece decides. */
function batchRenderEstimate(batch) {
    const longest = Math.max.apply(null, batch.map(p => p.text.length));
    return NARRATION_RENDER_MARGIN * _narrRenderRate * longest + 1;
}

/** The longest piece a batch may hold if it must render within `seconds`. */
function renderableChars(seconds) {
    return Math.floor((seconds - 1) / (NARRATION_RENDER_MARGIN * _narrRenderRate));
}

/**
 * Learn from a batch the narrator rendered in full (none of it from the cache, whose answers
 * are instant). Short pieces say little about the rate, so only batches whose longest piece is
 * 40 characters or more count; half the weight goes to the newest, so a change of card or
 * build shows within a batch or two.
 */
function learnRenderRate(batch, seconds) {
    const longest = Math.max.apply(null, batch.map(p => p.text.length));
    if (longest < 40 || !(seconds > 0)) return;
    const seen = Math.min(0.5, Math.max(0.005, (seconds - 1) / longest));
    _narrRenderRate = 0.5 * _narrRenderRate + 0.5 * seen;
    try { localStorage.setItem(NARRATION_RATE_KEY, String(_narrRenderRate)); } catch (e) {}
    narrLog('render rate: this batch ' + seen.toFixed(3) + 's per character of its longest piece; now using ' +
            _narrRenderRate.toFixed(3));
}

/** The first block on screen: both axes, or the pages already turned in Pages count. */
function firstVisibleBlock(all, editor) {
    const host = editor.getBoundingClientRect();
    return all.findIndex(b => {
        const r = b.getBoundingClientRect();
        return r.right > host.left && r.left < host.right && r.bottom > host.top && r.top < host.bottom
            && r.bottom > 0 && r.top < window.innerHeight;
    });
}

/**
 * Narrate from where the reader is: the start of the paragraph holding the cursor, or the
 * first paragraph on screen. Whole paragraphs, so a cursor mid-paragraph starts at its top.
 *
 * The batch holding that paragraph is requested first and the rest follow in document
 * order, each while the one before is being heard. Anything already rendered -- heard
 * before, or rendered ahead while reading -- comes straight from the cache.
 */
async function startQwenNarration(base) {
    const editor = document.getElementById('editor');
    if (!editor) return;
    _narrStarting = false;
    // Starting somewhere new stops what was playing and cancels what was still rendering.
    if (isPlaying) stopReading(true);
    cancelNarrationPrefetch();
    const pending = _qwenPending;
    _qwenPending = null;
    if (pending) { narrateSelection(base, pending); return; }

    const all = readingBlocks();
    if (!all.length) return;

    let at, why, fromCaret = null;
    if (pdfReading()) {
        at = window.tzPdfReadStart();
        why = 'PDF: cursor or first on screen';
        if (at >= 0 && typeof window.tzPdfTextFromCaret === 'function') fromCaret = window.tzPdfTextFromCaret(all[at]);
    } else {
        const caret = readingCaret();
        at = caret ? all.indexOf(caret.block) : -1;
        why = 'cursor';
        if (at >= 0) fromCaret = caret.text;
        if (at < 0) { at = firstVisibleBlock(all, editor); why = 'first on screen'; }
    }
    if (at < 0) { at = 0; why = 'nothing on screen, top'; }

    const startAt = narrationDocIndex(all[at], at);
    try { maybeAutoScriptChapterAt(startAt, true); } catch (e) {}
    // 120 pieces, however many batches that takes: counted in batches, Breeze's one-piece
    // batches cut a reading off after 15 pieces, about eight lines (2026-10-10).
    const batches = narrationBatches(all, at, Math.ceil(120 / NARRATION_BATCH), true, fromCaret);
    const first = batches.findIndex(b => b.some(p => p.at >= startAt));
    narrLog('---- narrate: start block ' + startAt + ' (' + why + ', DOM position ' + at + ' of ' + all.length +
            '; DOM holds blocks ' + narrationDocIndex(all[0], 0) + '..' + narrationDocIndex(all[all.length - 1], all.length - 1) +
            ', layout ' + (typeof isPaginatedLayout === 'function' && isPaginatedLayout() ? 'pages' : 'scroll') + ')');
    narrLog('batches: ' + batches.length + ', playing from batch ' + first + '; ' +
            batches.map((b, i) => '#' + i + '[' + b[0].at + '..' + b[b.length - 1].at + ', ' + b.length + 'p, max ' +
                Math.max.apply(null, b.map(p => p.text.length)) + 'ch]').join(' '));
    if (first < 0) { narrLog('nothing to narrate from here'); return; }
    const queue = batches.slice(first);
    // Batches begin at the starting block, so this passes everything; it stays so that
    // nothing from before where the reader asked to start can ever be played.
    const playable = chunks => chunks.filter(c => c.at >= startAt);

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
        let firstChunks = playable(await renderNarration(base, queue[0], reading));
        // Starting near the end of a group can leave a few seconds to play -- a heading, one
        // short line -- and then a minute of silence while the next group renders: the "one
        // word and it stopped" of the first live test. If what is queued will not last until
        // the next batch is ready, wait for that batch too. One wait before the first word
        // beats a stop after it.
        while (next < queue.length && reading === _narrationReading &&
               secondsOf(firstChunks) < batchRenderEstimate(queue[next])) {
            narrLog('only ' + secondsOf(firstChunks).toFixed(1) + 's to play, batch ' + next + ' needs ~' +
                    batchRenderEstimate(queue[next]).toFixed(0) + 's: waiting for it before the first word');
            if (reading === _narrationReading)
                narrWait('has ' + Math.round(secondsOf(firstChunks)) + 's ready and is preparing the next passage too, so the reading will not stop partway',
                         batchRenderEstimate(queue[next]), 'Preparing the next passage too');
            firstChunks = firstChunks.concat(playable(await renderNarration(base, queue[next], reading)));
            next++;
        }
        if (reading !== _narrationReading) { narrLog('reading ' + reading + ' went stale before its first sound'); return; }
        narrWaitEnd();
        if (!firstChunks.length) throw new Error('nothing came back');
        narrPhase('reading');
        narrLog('first sound: ' + firstChunks.length + ' pieces, ' +
                firstChunks.reduce((n, c) => n + c.seconds, 0).toFixed(1) + 's of audio queued');
        if (!startReadingChunks(firstChunks)) {
            _narrationPending = false;
            _narrActive = false;
            narrPhase('');
            narrLog('nothing left to play after stop-at-chapter');
        }
    } catch (err) {
        _narrationPending = false;
        narrLog('narration FAILED before first sound: ' + (err && err.message || err));
        narrWaitEnd();
        narrPhase('');
        showKokoroStatus('Narration failed: ' + (err && err.message || err));
        setTimeout(() => { document.getElementById('kokoro-status')?.remove(); }, 6000);
        return;
    }

    (async () => {
        try {
            let n = next, more = batches.nextFrom;
            for (;; n++) {
                // The end of this window: plan the next one from where it stopped, so a reading
                // goes on to the end of the document, not 120 pieces (2026-10-10).
                if (n >= queue.length) {
                    if (!(more < all.length) || !isPlaying || reading !== _narrationReading) break;
                    const add = narrationBatches(all, more, Math.ceil(120 / NARRATION_BATCH), true);
                    if (!add.length) break;
                    narrLog('next passage: ' + add.length + ' batches from block ' + narrationDocIndex(all[more], more));
                    more = add.nextFrom;
                    add.forEach(b => queue.push(b));
                }
                if (_stopChapterAt != null && queue[n] && queue[n].length && queue[n][0].at >= _stopChapterAt) {
                    narrLog('stop at chapter: not rendering past block ' + _stopChapterAt);
                    break;
                }
                if (queue[n] && queue[n].length) {
                    try { maybeAutoScriptChapterAt(queue[n][0].at, true); } catch (e) {}
                }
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
                const chunks = playable(await renderNarration(base, queue[n], reading));
                if (!isPlaying || reading !== _narrationReading) {
                    narrLog('batch ' + n + ' arrived but ' + (!isPlaying ? 'playback had stopped' : 'reading ' + reading + ' is stale'));
                    break;
                }
                let pastChapter = false;
                for (const c of chunks) {
                    if (ttsPastChapter(c, _stopChapterAt)) { pastChapter = true; break; }
                    _ttsChunks.push(c);
                }
                if (pastChapter) {
                    narrLog('stop at chapter: audio from block ' + _stopChapterAt + ' was not queued');
                    break;
                }
            }
            if (n >= queue.length) narrLog('render-behind finished: all ' + (queue.length - 1) + ' later batches requested');
        } catch (err) {
            narrLog('render-behind FAILED: ' + (err && err.message || err));
        } finally {
            if (reading === _narrationReading) _narrationPending = false;
        }
    })();
}

window.startQwenNarration = startQwenNarration;

/**
 * Read -- the selection and nothing else -- in the narrator's voice. Its pieces are cached
 * like any others, so reading the same passage again is instant.
 */
async function narrateSelection(base, sel) {
    const all = readingBlocks();
    const i = sel.el ? all.indexOf(sel.el) : -1;
    // A word from Look up has no paragraph of its own (startReading).
    const at = sel.el ? narrationDocIndex(sel.el, i < 0 ? 0 : i) : 0;
    // Each line of the selection is a paragraph, read by the same rules as reading through: tags,
    // cast voices, and in an ePub brackets as the book's text. It used to be sent as written, so
    // its brackets were read aloud and every quotation went to the narrator (2026-10-10).
    narrTagsFor(typeof DocumentModel !== 'undefined' ? DocumentModel : null);
    const lines = String(sel.text || '').split(/\r?\n/).map(l => oneNotation(speakNumbers(l.trim())))
        .filter(l => /[A-Za-z0-9]/.test(l));
    let speakers = null;
    if (Object.keys(_narrCast).length) {
        const known = knownSpeakers(all);
        Object.keys(_narrCast).forEach(k => known.add(k));
        speakers = attributeParagraphs(lines, known);
    }
    const pieces = [];
    lines.forEach((text, j) => readingPieces(text, null, speakers && speakers[j], 0)
        .forEach(p => pieces.push(Object.assign({ el: sel.el, at: at, id: at * 100 + 50 + pieces.length }, p))));
    const reading = ++_narrationReading;
    _narrationBase = base;
    _narrActive = true;
    _narrSilentSince = 0;
    window.__narrLog = [];
    narrLog('reading ' + reading + ' begins: the selection, ' + pieces.length + ' pieces');
    let estimate = 0;
    for (let k = 0; k < pieces.length; k += NARRATION_BATCH) estimate += batchRenderEstimate(pieces.slice(k, k + NARRATION_BATCH));
    narrWait('is preparing the selection', estimate, 'Preparing the selection');
    try {
        const chunks = [];
        for (let k = 0; k < pieces.length; k += NARRATION_BATCH) {
            chunks.push(...await renderNarration(base, pieces.slice(k, k + NARRATION_BATCH), reading));
            if (reading !== _narrationReading) return;
        }
        narrWaitEnd();
        if (!chunks.length) throw new Error('nothing came back');
        narrPhase('reading');
        startReadingChunks(chunks);
    } catch (err) {
        narrLog('narrating the selection FAILED: ' + (err && err.message || err));
        narrWaitEnd();
        narrPhase('');
        showKokoroStatus('Narration failed: ' + (err && err.message || err));
        setTimeout(() => { document.getElementById('kokoro-status')?.remove(); }, 6000);
    }
}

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
    if (!reading || !_narrationBase) return;
    narrLog('render-ahead ' + reading + ' cancelled');
    try {
        fetch(_narrationBase + '/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reading: reading })
        }).catch(() => {});
    } catch (e) {}
}

async function prefetchNarration() {
    if (!_narrationBase || isPlaying || _narrationPending) return;
    const editor = document.getElementById('editor');
    if (!editor) return;
    const all = readingBlocks();
    const at = !all.length ? -1 : pdfReading() ? window.tzPdfReadStart(true) : firstVisibleBlock(all, editor);
    if (at < 0) return;
    const startAt = narrationDocIndex(all[at], at);
    // Cut exactly as Narrate cuts from here, so starting here finds it all in the cache.
    const batches = narrationBatches(all, at, 2, true);
    const first = batches.findIndex(b => b.some(p => p.at >= startAt));
    if (first < 0) return;

    cancelNarrationPrefetch();
    const reading = _prefetchReading = PREFETCH_READING_BASE + (++_prefetchCount);
    const base = _narrationBase;
    const todo = batches.slice(first);
    narrLog('render-ahead ' + reading + ': view starts at block ' + startAt + ', ' + todo.length + ' batches (blocks ' +
            todo[0][0].at + '..' + todo[todo.length - 1].slice(-1)[0].at + ')');
    for (const batch of todo) {
        if (_prefetchReading !== reading || isPlaying) {
            narrLog('render-ahead ' + reading + ' stops: ' + (isPlaying ? 'narration is playing' : 'the view moved'));
            return;
        }
        try {
            await renderNarration(base, batch, reading);
        } catch (e) {
            narrLog('render-ahead ' + reading + ' lost the narrator; off until Narrate is used again');
            if (_narrationBase === base) _narrationBase = '';
            return;
        }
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

/**
 * The text a Windows, online or Kokoro voice is given, with its respellings. `changes`, when
 * given, collects each one as { from, to }, for the narration monitor.
 */
function applyTTSOverrides(text, changes) {
    if (!text) return text;
    let t = text;
    const note = (from, to) => { if (changes) changes.push({ from: from, to: to }); return to; };

    // 1. Regex overrides for common Dune terms
    t = t.replace(/\bBene Gesserit\b/g, m => note(m, 'Benny Jesserit'));
    t = t.replace(/\bKwisatz Haderach\b/g, m => note(m, 'Kwee-satz Hader-ack'));
    t = t.replace(/\bHarkonnen\b/g, m => note(m, 'Har-ko-nen'));
    t = t.replace(/\bChani\b/g, m => note(m, 'Chah-nee'));
    t = t.replace(/\bTleilaxu\b/g, m => note(m, 'Tlay-lak-soo'));
    t = t.replace(/\bSardaukar\b/g, m => note(m, 'Sar-dow-kar'));
    t = t.replace(/\bGhola\b/g, m => note(m, 'Go-lah'));

    // 2. POS Tagger for homographs
    if (typeof window.nlp === 'function') {
        try {
            let doc = window.nlp(t);
            
            // "lives" (verb vs noun)
            doc.match('lives').forEach(m => {
                if (m.has('#Verb')) {
                    let prev = m.lookBehind('.$').text().toLowerCase().trim();
                    if (['nine', 'past', 'other', 'many', 'their', 'our', 'your', 'my', 'his', 'her', 'previous', 'future'].includes(prev)) return;
                    note(m.text().trim(), 'livz');
                    m.replaceWith('livz');
                }
            });

            // "read" (past tense)
            doc.match('read').forEach(m => {
                if (m.has('#PastTense')) {
                    note(m.text().trim(), 'red');
                    m.replaceWith('red');
                }
            });

            t = doc.text();
        } catch(e) { }
    }
    
    return t;
}

// Each Read Aloud with a Windows, online or Kokoro voice: a run in the narration monitor.
let _ttsRunNo = 0;

/** The monitor's line for a voice that is not the narrator: what it is given, and what changed. */
function tellMonitorSpoken(text) {
    if (!_narrMonitor || !text) return;
    try {
        const changes = [];
        const spoken = applyTTSOverrides(text, changes);
        window.chrome.webview.postMessage('host_narr_monitor:' + JSON.stringify({
            kind: 'piece', reading: _ttsRunNo, role: 'narration',
            settings: { engine: 'voice', voice: _readBarState.voice || '', speed: window._tzReadSpeed || 1 },
            parts: [{ text: spoken, changes: changes.map(c => c.from + ' \u2192 ' + c.to) }]
        }));
    } catch (e) {}
}

/**
 * What a Windows, online or Kokoro voice is given for a paragraph. A Markdown paragraph is
 * read as Preview shows it, not as written: its source has **, #, list markers and link
 * syntax, which a voice reads out or stumbles on (the narration monitor showed
 * "**Write in the morning...**", 2026-10-17). Rendered once, when it is first needed --
 * not for the whole file when the reading starts. Code is read as it is.
 */
function chunkSpeechText(chunk) {
    if (!chunk) return '';
    if (!chunk.md) return chunk.text;
    if (chunk.spoken != null) return chunk.spoken;
    let t = chunk.text;
    try {
        if (typeof createPreviewBlockEl === 'function' && !(typeof isCodeDocument === 'function' && isCodeDocument())) {
            const el = createPreviewBlockEl(String(chunk.text || ''), false, chunk.idx);
            let shown = (el.textContent || '').replace(/\s+/g, ' ').trim();
            // A lone ** left on a line (a bold from a line this chunk cannot see) is not words.
            if ((shown.match(/\*\*/g) || []).length % 2) shown = shown.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
            // A callout marker of a kind Preview does not draw ("> [!CRITICAL]", from Obsidian
            // and others) is shown as written; it is said as its name, not as brackets.
            shown = shown.replace(/^\[!([A-Za-z]+)\]\s*/, function (m, w) {
                return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() + (shown.length > m.length ? '. ' : '');
            });
            // A picture alone shows no text: its alt text, if it has one, rather than its source.
            const alts = (String(chunk.text || '').match(/!\[([^\]]*)\]/g) || [])
                .map(m => m.slice(2, -1).trim()).filter(Boolean).join('. ');
            // A rule (---) or an empty line shows nothing and says nothing.
            t = shown || alts || '';
        }
    } catch (e) {}
    chunk.spoken = t;
    return t;
}

function sendTTSPlay(text) {
    _ttsChunkStarted = true;
    tellMonitorSpoken(text);
    if (_isKokoroReady && _kokoroEngine) {
        if (isKokoroVoice(_kokoroVoice)) {
            playKokoroChunk(text, _kokoroVoice, _currentTTSChunkIdx);
            return;
        }
    }

    text = applyTTSOverrides(text);

    if (text.length > 30000) text = text.substring(0, 30000);
    _ttsAwaitingNative = true;
    try { 
        window.chrome.webview.postMessage("host_tts_play:" + JSON.stringify({
            text: text
        })); 
    } catch(e){}
}

/**
 * The host is about to stop the narrator and delete its audio (Clear Stored Data): end any
 * reading, and stop rendering ahead on page turns until the narrator is started again.
 */
window.stopNarration = function () {
    if (isPlaying) stopReading();
    clearTimeout(_prefetchTimer);
    _narrationBase = '';
};

/**
 * `restart`: the reading starts again at once -- a voice change, Previous or Next past what is
 * queued, the narrator taking over -- so the host keeps the reading bar up. A stop it told
 * about hid the bar for each of those, which read as something gone wrong (Ed, 2026-10-17).
 */
function stopReading(restart) {
    if (!restart) _narrStarting = false;
    if (_narrActive) {
        // Who stopped it: the Stop button, a new reading, or the queue running dry.
        let from = '';
        try { from = (new Error().stack || '').split('\n').slice(2, 4).map(s => s.trim().replace(/\(.*\//, '(')).join(' < '); } catch (e) {}
        narrLog('stopReading, ' + _ttsChunks.length + ' chunks dropped; called from ' + from);
        _narrActive = false;
        _narrSilentSince = 0;
        narrWaitEnd();
        narrPhase('');
    }
    _ttsChunks = [];
    _currentTTSChunkIdx = null;
    // Stop means stop: the queue stops waiting, and the narrator drops the rest.
    _narrationPending = false;
    cancelNarration();
    clearTTSFocus();
    const editor = document.getElementById('editor');
    if (editor) editor.classList.remove('tts-reading-mode');
    
    if (_kokoroAudioSource) {
        try { _kokoroAudioSource.stop(); } catch(e){}
        _kokoroAudioSource = null;
    }
    if (_renderedAudio) {
        try { _renderedAudio.pause(); } catch(e){}
        _renderedAudio = null;
    }
    
    // Invalidate Kokoro generation loop and prefetch instantly
    _prefetchedAudio = null;
    if (typeof _generationId !== 'undefined') {
        _generationId++;
        _generationQueue = [];
        _playQueue = [];
    }
    
    try { if (_audioCtx && _audioCtx.state === 'suspended') _audioCtx.resume(); } catch (e) {}
    _ttsPaused = false;
    _ttsCurrent = null;
    _ttsPlayed = [];
    _ttsAwaitingNative = false;
    _ttsChunkStarted = false;
    _stopChapterAt = null;
    try { window.chrome.webview.postMessage(restart ? "host_tts_stop:restart" : "host_tts_stop"); } catch(e){}
    isPlaying = false;
    showReadAloudState();
}

// --- Kokoro TTS Integration ---
let _kokoroEngine = null;
let _isKokoroReady = false;
let _kokoroAudioSource = null;
let _audioCtx = null;

function showKokoroStatus(text) {
    let div = document.getElementById('kokoro-status');
    // Never on top of the reading bar: above it, when it is up.
    const bar = _readBarEl && !_readBarEl.hidden ? _readBarEl.getBoundingClientRect() : null;
    if (!div) {
        div = document.createElement('div');
        div.id = 'kokoro-status';
        div.style.cssText = "position:fixed; bottom:20px; right:20px; background:#111; color:#fff; padding:15px 25px; border-radius:8px; z-index:99999; font-family:sans-serif; box-shadow: 0 4px 12px rgba(0,0,0,0.5);";
        document.body.appendChild(div);
    }
    div.style.bottom = bar ? Math.round(window.innerHeight - bar.top + 44) + 'px' : '20px';
    div.innerText = text;
}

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
        try { caches.delete(name).catch(function () {}); } catch (e) {}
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
        try { window.setKokoroVoice('af_heart', 'Heart'); } catch (e) {}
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
async function setupKokoro(silent = false, successMsg = "Kokoro is ready. Pick a voice from File > Read Aloud.") {
    if (_isKokoroReady) {
        if (!silent) {
            showKokoroStatus("Kokoro is ready.");
            setTimeout(() => { document.getElementById('kokoro-status')?.remove(); }, 2000);
        }
        return;
    }
    if (_isKokoroInitializing) {
        if (!silent) showKokoroStatus("Starting the Kokoro engine...");
        return;
    }
    if (!_kokoroExt) {
        if (!silent) showKokoroStatus("The Kokoro voices are not installed. File > Settings > Extensions installs them.");
        return;
    }
    // The model runs on the GPU. On the CPU it generates about twice as slowly as the
    // speech plays, so there is no fallback worth offering -- the Windows voices are it.
    if (!navigator.gpu) {
        showKokoroStatus("Kokoro needs a graphics card with WebGPU. Using the Windows voices instead.");
        setTimeout(() => { document.getElementById('kokoro-status')?.remove(); }, 5000);
        try { window.setKokoroVoice('windows_voice', 'Windows voice'); } catch (e) {}
        return;
    }

    _isKokoroInitializing = true;
    if (!silent) showKokoroStatus("Starting the Kokoro engine...");

    try {
        if (!silent) showKokoroStatus("Loading the voice model...");
        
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
            };
            worker.postMessage({ type: 'init', ext: _kokoroExt });
        });

        _isKokoroReady = true;
        if (_readCaption.start) readCaption('start', null);
        _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        try { window.chrome.webview.postMessage("cmd:kokoro_ready"); } catch(e){}

        if (!silent) {
            showKokoroStatus(successMsg);
            setTimeout(() => { document.getElementById('kokoro-status')?.remove(); }, 4000);
        }

    } catch (err) {
        _isKokoroInitializing = false;
        if (_readCaption.start) readCaption('start', null);
        console.error(err);
        try { if (typeof window.showDebugTelemetry === 'function') window.showDebugTelemetry("Kokoro init failed: " + err.message); } catch(e){}
        showKokoroStatus("Kokoro could not start: " + err.message + ". Using the Windows voices.");
        setTimeout(() => { document.getElementById('kokoro-status')?.remove(); }, 6000);
        try { window.setKokoroVoice('windows_voice', 'Windows voice'); } catch (e) {}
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
    try { if (_kokoroWorker) _kokoroWorker.terminate(); } catch (e) {}
    _kokoroWorker = null;
    _kokoroEngine = null;
    _kokoroMade = new Map();
    _isKokoroReady = false;
    _isKokoroInitializing = false;
    _prefetchedAudio = null;
}

/**
 * The voice changed while reading: carry on from the paragraph that was playing, in the new
 * voice. Before, the rest of the reading went on through the old path -- after a Kokoro
 * voice, a narrator choice was read by a Windows voice (2026-10-17).
 */
function restartReadingInNewVoice(voiceId) {
    restartReadingFrom(_currentTTSBlockEl, voiceId);
}

/**
 * The paragraph before (dir -1) or after (+1) the one being read, in the document: read from
 * there. False if there is none.
 */
function readFromParagraphNear(dir) {
    const cur = _currentTTSBlockEl;
    if (!cur || !cur.isConnected || pdfReading()) return false;
    const all = readingBlocks();
    const i = all.indexOf(cur);
    if (i < 0) return false;
    for (let j = i + dir; j >= 0 && j < all.length; j += dir) {
        if (readAloud(all[j]) && (all[j].textContent || '').trim()) {
            restartReadingFrom(all[j], _kokoroVoice);
            return true;
        }
    }
    return false;
}

/** Stop, and read again from this paragraph in the voice chosen now. */
function restartReadingFrom(el, voiceId) {
    stopReading(true);
    if (el && el.isConnected) _readFrom = { el: el, until: Date.now() + 120000 };
    // Nothing started after all (nothing left to read): then it is a stop, and the bar goes.
    const go = () => { try { speakSelection(); } catch (e) {} if (!isPlaying && !_narrStarting) stopReading(); };
    if (!isKokoroVoice(voiceId)) { setTimeout(go, 0); return; }
    // A Kokoro voice reads once its engine is up, not in a Windows voice meanwhile.
    const end = Date.now() + 60000;
    const wait = () => {
        if (_kokoroVoice !== voiceId) { go(); return; }            // another voice since (or Kokoro failed): read in it
        if (_isKokoroReady) { go(); return; }
        if (Date.now() < end) setTimeout(wait, 250);
        else stopReading();                                        // Kokoro never came up
    };
    wait();
}
/**
 * A narrator voice -- the Qwen or the Breeze narrator -- chosen in File > Read Aloud like any other
 * voice. Both answer the same requests; the host says which one and where its audio is.
 */
function isQwenVoice(id) { return id === 'qwen_narrator' || id === 'breeze_narrator'; }

let _kokoroVoice = localStorage.getItem('kokoro_voice') || 'af_heart';
let _kokoroVoiceFriendly = '';
try { window.chrome.webview.postMessage("host_kokoro_voice_restored:" + _kokoroVoice); } catch(e){}

// Add a hook so C# can change the voice on the fly
window.setKokoroVoice = function(voiceId, friendlyName) {
    // The host resets this to the Windows voices whenever the extension is missing, which
    // happens on every launch without it: saying so each time would be noise.
    const unchanged = (voiceId === _kokoroVoice && friendlyName === _kokoroVoiceFriendly);
    const was = _kokoroVoice;
    _kokoroVoice = voiceId;
    _kokoroVoiceFriendly = friendlyName;
    localStorage.setItem('kokoro_voice', voiceId);
    if (unchanged) return;
    // The page decides which engine reads, so the host's copy -- the menu ticks and the
    // status bar -- is told of every change, whoever made it.
    try { window.chrome.webview.postMessage("host_kokoro_voice_restored:" + voiceId); } catch (e) {}

    let displayName = friendlyName || voiceId;
    const isAutoReset = (voiceId === 'windows_voice' && friendlyName === 'Windows voice');

    // A narrator takes the graphics card: Kokoro steps off it.
    if (isQwenVoice(voiceId)) unloadKokoro();
    // Reading when the voice changes: go on in the new one. One narrator voice to another is
    // already restarted by the narrator's settings (setNarratorSettings).
    if (isPlaying && was !== voiceId && !(isQwenVoice(was) && isQwenVoice(voiceId))) restartReadingInNewVoice(voiceId);

    if (isKokoroVoice(voiceId) && !_isKokoroReady) {
        setupKokoro(readBarLive(), "Kokoro is ready. Voice set to " + displayName + ".");
        if (readBarLive()) readCaption('start', { text: 'Starting Kokoro', busy: true });
    } else if (readBarLive()) {
        // Reading: the name on the bar says it; a narrator's start-up is its caption.
    } else if (isQwenVoice(voiceId)) {
        // The host starts the narrator on this choice and reports its progress itself.
        const engine = voiceId === 'breeze_narrator' ? "Breeze" : "Qwen";
        showKokoroStatus("Voice set to " + (friendlyName ? friendlyName + ", a " + engine + " narrator voice" : "the " + engine + " narrator") +
                         ". Read Aloud, Read and Read from here all use it.");
        setTimeout(() => { document.getElementById('kokoro-status')?.remove(); }, 3000);
    } else if (!isAutoReset || _isKokoroReady) {
        showKokoroStatus("Voice set to " + displayName);
        setTimeout(() => { document.getElementById('kokoro-status')?.remove(); }, 2000);
    }
};

let _kokoroSampleId = 0;

window.playKokoroSample = async function(text, voice, speed = 1.0) {
    text = applyTTSOverrides(text);
    _kokoroSampleId++;
    const currentId = _kokoroSampleId;

    if (!_isKokoroReady) {
        if (typeof setupKokoro === 'function') {
            setupKokoro(false, "Kokoro is ready for testing.");
        }
        let waited = 0;
        while (!_isKokoroReady && waited < 15000) {
            await new Promise(r => setTimeout(r, 250));
            waited += 250;
            if (currentId !== _kokoroSampleId) return; // Superseded while waiting
        }
    }
    if (currentId !== _kokoroSampleId) return; // Superseded
    if (!_isKokoroReady || !_kokoroEngine) return;
    try {
        try { window.chrome.webview.postMessage("host_kokoro_sample_playing:" + voice); } catch(e){}
        if (_kokoroAudioSource) { try { _kokoroAudioSource.stop(); } catch(e){} }
        const audio = await _kokoroEngine.generate(text, { voice: voice, speed: speed });
        if (currentId !== _kokoroSampleId) return; // Superseded during generation
        if (_audioCtx.state === 'suspended') await _audioCtx.resume();
        const buffer = _audioCtx.createBuffer(1, audio.audio.length, audio.sampling_rate);
        buffer.getChannelData(0).set(audio.audio);
        _kokoroAudioSource = _audioCtx.createBufferSource();
        _kokoroAudioSource.buffer = buffer;
        _kokoroAudioSource.connect(_audioCtx.destination);
        _kokoroAudioSource.start();
    } catch (e) {
        console.error("Kokoro sample playback error:", e);
        sayKokoroFailed(e);
    }
};

function sayKokoroFailed(e) {
    showKokoroStatus("Kokoro stopped: " + (e && e.message || e) + ". A Windows voice will still read, and File > Settings > Extensions has Kokoro's other version.");
    setTimeout(() => { document.getElementById('kokoro-status')?.remove(); }, 12000);
}

let _generationQueue = [];
let _playQueue = [];
let _isGenerating = false;
let _isPlayingChunk = false;
let _generationId = 0; // Used to instantly cancel stale generations on Stop
let _prefetchedAudio = null; // { idx, voice, groups[], buffers[] } for the next paragraph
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
    if (!_ttsChunks || _ttsChunks.length === 0 || !_kokoroEngine) return;
    if (!isPlaying || genId !== _generationId) return;

    const nextChunk = _ttsChunks[0];
    if (!nextChunk || !nextChunk.text || !nextChunk.text.trim()) return;

    const voice = _kokoroVoice;
    const text = applyTTSOverrides(chunkSpeechText(nextChunk));
    // A short paragraph (a heading) is over before a long piece can be made.
    const groups = buildSentenceGroups(text, playingLength < 250);
    if (groups.length === 0) return;

    const buffers = [];
    const ahead = _prefetchedAudio = { idx: nextChunk.idx, voice: voice, groups: groups, buffers: null };
    for (const group of groups) {
        if (!isPlaying || genId !== _generationId) return; // cancelled
        try {
            const audio = await makeKokoro(group, voice);
            buffers.push(audio);
        } catch (e) { return; }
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
        try { sentences = window.nlp(text).sentences().out('array'); } catch(e) {}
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
        if (/[a-zA-Z0-9]/.test(piece)) groups.push(piece);
        limit = Math.max(limit + 20, Math.round(piece.length * 1.8));
    }
    for (let i = 0; i < sentences.length; i++) {
        const s = sentences[i].trim();
        if (s.length === 0 || !/[a-zA-Z0-9]/.test(s)) continue;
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
            console.error("Generate error:", e);
            // Going on without a word left the reader waiting for a voice that never came.
            if (isPlaying && genId === _generationId) { stopReading(); sayKokoroFailed(e); }
        }
    }
    _isGenerating = false;

    // Current paragraph is fully generated — start prefetching the next one
    if (isPlaying && genId === _generationId) {
        prefetchNextKokoro(genId, length);
    }
}

async function processPlayQueue(genId) {
    if (_isPlayingChunk || !isPlaying || _ttsPaused || genId !== _generationId) return;
    
    if (_playQueue.length === 0) {
        if (_generationQueue.length === 0) {
             playNextChunk(); // Entire block is done
        }
        return;
    }
    
    _isPlayingChunk = true;
    const audio = _playQueue.shift();
    
    try {
        if (_audioCtx.state === 'suspended') await _audioCtx.resume();
        const buffer = _audioCtx.createBuffer(1, audio.audio.length, audio.sampling_rate);
        buffer.getChannelData(0).set(audio.audio);
        
        await new Promise(resolve => {
            _kokoroAudioSource = _audioCtx.createBufferSource();
            _kokoroAudioSource.buffer = buffer;
            _kokoroAudioSource.connect(_audioCtx.destination);
            _kokoroAudioSource.onended = resolve;
            _kokoroAudioSource.start();
        });
    } catch (e) {
        console.error("Playback error:", e);
    }
    
    _kokoroAudioSource = null;
    _isPlayingChunk = false;
    
    if (isPlaying && genId === _generationId) {
        processPlayQueue(genId);
    }
}

async function playKokoroChunk(text, voice, chunkIdx) {
    if (!isPlaying) return;
    
    _generationId++; 
    const currentGenId = _generationId;
    _generationQueue = [];
    _playQueue = [];
    _isGenerating = false;
    _isPlayingChunk = false;

    // Check if we already pre-generated audio for this chunk
    const ahead = _prefetchedAudio && _prefetchedAudio.idx === chunkIdx && _prefetchedAudio.voice === voice ? _prefetchedAudio : null;
    _prefetchedAudio = null;
    if (ahead && ahead.buffers) {
        _playQueue = ahead.buffers;
        processPlayQueue(currentGenId);
        // Start prefetching the NEXT paragraph immediately
        prefetchNextKokoro(currentGenId, text.length);
        return;
    }

    text = applyTTSOverrides(text);
    const groups = ahead ? ahead.groups : buildSentenceGroups(text, true);
    if (groups.length === 0) return;
    
    _generationQueue = groups.slice();
    processGenerationQueue(currentGenId, voice, text.length);
}

// Called by 03-shell.js when native TTS finishes reading
function nativeTTSFinished() {
    _ttsAwaitingNative = false;
    if (_ttsPaused) return;
    if (_ttsChunks && _ttsChunks.length > 0) {
        playNextChunk();
    } else {
        stopReading();
    }
}

window.addEventListener('load', function() {
    initTTS();
    showReadAloudState();
});



