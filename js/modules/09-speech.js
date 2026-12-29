/*
 * Read Aloud: what is read, starting, stopping and moving about in it, whichever voice reads.
 *
 *   09-speech.js           this file: the one path every voice goes through
 *   09a-read-bar.js        the reading bar and the notices
 *   09b-kokoro.js          the Kokoro engine
 *   09c-narration-text.js  numbers, tags and cues, as the narrators are told them
 *   09d-narration-cast.js  who speaks each quotation
 *   09e-narration-plan.js  a paragraph's pieces, and the batches they are rendered in
 *   09f-narrator.js        the Qwen and Breeze narrators
 *
 * One job, one function:
 *   what to read, and from where   whatToRead / selectionToRead
 *   begin                          speakSelection -> startReadingChunks
 *   silence what is sounding       silence (a stop, a skip, a new reading and a sample all use it)
 *   start again somewhere          restartReadingAt (a new voice, Previous, Next)
 *   show the paragraph             showParagraph
 * A voice only turns text into sound: sendTTSPlay (Windows, Kokoro) or playRenderedChunk (narrators).
 */

let isPlaying = false;
let _ttsPaused = false;
let _ttsPlayed = [];
let _ttsCurrent = null;
let _ttsChunks = [];
let _readingList = null;        // the paragraphs this reading goes through (readingParagraphs)
let _readingBegunIn = -1;       // the block it was begun partway through, or -1
let _stopAtChapter = false;
let _stopChapterAt = null;     // exclusive block index, or null when the tick has no boundary
let _readOnAt = null;          // the tick taken off again: where the next chapter, cut from the queue, starts
let _ttsAwaitingNative = false;
let _currentTTSBlockEl = null;  // the block painted as being read
// A reading asked for and not yet under way (the narrator or Kokoro loading, or the narrator rendering
// its first piece). The bar is up and Stop stops it; Read Aloud does not ask again.
let _narrStarting = false;
let _narrationPending = false;  // its passages are still being rendered
/** Being read, or about to be: a narrator loading, or rendering its first passage. */
function readingUnderway() { return isPlaying || _narrStarting || _narrationPending; }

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
    if (b) b.innerHTML = readingUnderway() || _readCaption.fail ? STOP_READING_HTML : READ_ALOUD_HTML;
}

/** The toolbar, the menu and the popover: stop what is being read or prepared, else read. */
function toggleReading() {
    if (!stopIfReading()) speakSelection();
}

/** Stop what is being read or prepared, or close the bar saying a narrator did not start. False when there is neither. */
function stopIfReading() {
    if (_readCaption.fail) readCaption('fail', null);
    else if (!readingUnderway()) return false;
    stopReading();
    return true;
}

function initTTS() {
    const read = document.getElementById('selPopRead');
    if (read) read.addEventListener('click', function (e) {
        e.preventDefault();
        hideSelPop();
        toggleReading();
    });

    const fromHere = document.getElementById('selPopReadFromHere');
    if (fromHere) fromHere.addEventListener('click', function (e) {
        e.preventDefault();
        if (readingUnderway()) stopReading();
        // The selection's start is where to read from, not what to read.
        if (isSourceShown()) {
            const at = sourceEditor.selectionStart || 0;
            sourceEditor.setSelectionRange(at, at);
        } else {
            const sel = window.getSelection();
            if (sel && sel.rangeCount) {
                const r = sel.getRangeAt(0);
                r.collapse(true);
                selectRange(r);
            }
        }
        hideSelPop();
        speakSelection();
    });
}

// Ensure the button text matches state when the popup is shown
document.addEventListener('selectionchange', showReadAloudState);

// ---- What to read ------------------------------------------------------------------------

/** A PDF is on screen: its paragraphs (10-pdf.js) are elements of their own, not blocks. */
function pdfReading() {
    return !!(window.tzPdfActive && typeof window.tzPdfBlocks === 'function');
}

/** A drawn paragraph's words, as they are said: its lines, cells and list items stay apart. */
function spokenText(node) {
    const BREAK = '\u0002';
    node.querySelectorAll('script,style,template,[hidden]').forEach(n => n.remove());
    node.querySelectorAll('br').forEach(n => n.replaceWith(BREAK));
    node.querySelectorAll('p,div,li,tr,td,th,dt,dd,h1,h2,h3,h4,h5,h6,blockquote,figcaption,pre,section')
        .forEach(n => n.append(BREAK));
    return (node.textContent || '').replace(/\s+/g, ' ').replace(/ ?\u0002[ \u0002]*/g, '\n').trim();
}

/**
 * One paragraph of what is on screen, for every voice.
 *   at    its place: the block's index, a PDF's paragraph, or a line in Source
 *   idx   the block in the document to show while it is read; null in a PDF and in Source
 *   el    a PDF's paragraph
 *   skip  passed over when reading through: an empty line, a PDF page's header or footer (page
 *         numbers and running titles between every page: this is an ebook reader, not a screen
 *         reader -- Ed, 2026-10-06). A selection made over one is still read.
 *   text  what is said, worked out when it is first needed: a whole book is thousands of them.
 */
class ReadingParagraph {
    constructor(kind, at, raw, el) {
        this.kind = kind;             // 'book', 'markdown', 'code', 'source' or 'pdf'
        this.at = at;
        this.idx = kind === 'pdf' || kind === 'source' ? null : at;
        this.raw = raw;
        this.el = el || null;
        this.skip = el ? el.dataset.pdfFooter === '1' || el.dataset.pdfHeader === '1' : !raw.trim();
        this._text = null;
    }
    get para() { return this; }
    /** The paragraph drawn, off the page. */
    drawn() {
        if (this.kind === 'book') return new DOMParser().parseFromString(this.raw, 'text/html').body;
        return createPreviewBlockEl(this.raw, false, this.idx == null ? undefined : this.idx);
    }
    get text() {
        if (this._text == null) this._text = this.words();
        return this._text;
    }
    /** How many of its letters are in italics (narrationDirection). */
    get italics() {
        if (this.el || !/[*_]|<(?:em|i)\b/.test(this.raw)) return 0;
        let n = 0;
        this.drawn().querySelectorAll('em, i').forEach(e => { n += e.textContent.length; });
        return n;
    }
    words() {
        if (this.el) return this.el.textContent || '';
        if (this.kind === 'code') return this.raw;
        if (this.kind === 'book') return spokenText(this.drawn());
        // Markdown is read as Preview shows it, not as written: its source has **, #, list
        // markers and link syntax, which a voice reads out or stumbles on (2026-10-17).
        try {
            let shown = spokenText(this.drawn());
            // A lone ** left on a line (a bold from a line this one cannot see) is not words.
            if ((shown.match(/\*\*/g) || []).length % 2) shown = shown.replace(/\*\*/g, '').trim();
            // A callout marker of a kind Preview does not draw ("> [!CRITICAL]", from Obsidian
            // and others) is shown as written; it is said as its name, not as brackets.
            shown = shown.replace(/^\[!([A-Za-z]+)\]\s*/, (m, w) =>
                w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() + (shown.length > m.length ? '. ' : ''));
            // A picture alone shows no text: its alt text, if it has one, rather than its source.
            // A rule (---) shows nothing and says nothing.
            return shown || (this.raw.match(/!\[([^\]]*)\]/g) || [])
                .map(m => m.slice(2, -1).trim()).filter(Boolean).join('. ');
        } catch (e) { window.tzLogException('words to read', e); return this.raw; }
    }
}

/** Everything there is to read, in order: the whole document, not the part of it on the page. */
function readingParagraphs() {
    if (pdfReading()) return window.tzPdfBlocks().map((el, i) => new ReadingParagraph('pdf', i, '', el));
    const code = isCodeDocument();
    if (isSourceShown()) {
        return String(sourceEditor.value || '').split('\n')
            .map((line, i) => new ReadingParagraph(code ? 'code' : 'source', i, line));
    }
    const kind = DocumentModel.kind === 'epub' ? 'book' : code ? 'code' : 'markdown';
    return DocumentModel.blocks.map((b, i) => new ReadingParagraph(kind, i, b.raw == null ? '' : String(b.raw)));
}

/**
 * Where the text cursor is, when nothing is selected: the block it sits in and that block's text
 * from the start of the word it is in (null at the block's start). Null when there is no cursor
 * on the page being looked at: a book just opened, or a cursor left behind on a page since turned
 * or scrolled away from, means "from the top of what is on screen".
 */
function readingCaret() {
    const sel = window.getSelection();
    if (!editor || !sel || !sel.rangeCount || !sel.isCollapsed || !editor.contains(sel.anchorNode)) return null;
    const node = sel.anchorNode;
    const block = (node.nodeType === 1 ? node : node.parentElement).closest('#editor .block');
    if (!block) return null;
    if (!lineInView(block)) return null;
    const bi = DocumentModel.modelIndexOfEl(block);
    if (!(bi >= 0)) return null;
    return { block: bi, text: textFromWordAt(block, node, sel.anchorOffset) };
}

/** What a line says from the start of the word at a place in it, or null when that is all of it. */
function textFromWordAt(block, node, at) {
    // Back to the start of the word, so a click mid-word reads the whole word.
    if (node.nodeType === 3) while (at > 0 && /[\w\u00C0-\u024F'\u2019-]/.test(node.data[at - 1])) at--;
    const before = document.createRange(), after = document.createRange();
    before.selectNodeContents(block);
    after.selectNodeContents(block);
    before.setEnd(node, at);
    after.setStart(node, at);
    if (!before.toString().trim()) return null;
    const rest = document.createElement('div');
    rest.append(after.cloneContents());
    return spokenText(rest);
}

/**
 * What Read Aloud reads when nothing is selected, for every voice and every kind of document:
 * { list, at, text, why } -- the paragraphs, the one to start at, and that one's text from the
 * cursor on when the cursor is inside it. `onScreen`: from the top of the view, wherever the
 * cursor is (a narrator rendering ahead of the reader).
 */
function whatToRead(onScreen) {
    const list = readingParagraphs();
    if (pdfReading()) {
        const at = window.tzPdfReadStart(onScreen);
        return { list: list, at: at, why: 'PDF', text: onScreen || at < 0 ? null : window.tzPdfTextFromCaret(list[at].el) };
    }
    if (isSourceShown()) {
        const before = String(sourceEditor.value || '').slice(0, sourceEditor.selectionStart || 0).split('\n');
        const at = before.length - 1, col = before[at].length;
        return { list: list, at: at, why: 'Source', text: col ? new ReadingParagraph(list[at].kind, at, list[at].raw.slice(col)).text : null };
    }
    const caret = onScreen ? null : readingCaret();
    if (caret) return { list: list, at: caret.block, text: caret.text, why: 'cursor' };
    // The first text on the page, which may be the middle of a paragraph begun on the last one.
    // Read from the words on the page: from its start, the view went back a page.
    const first = firstVisibleTextPosition();
    if (first && first.block >= 0)
        return { list: list, at: first.block, why: 'first on screen', text: textFromWordAt(lineOnPage(first.block), first.node, first.offset) };
    let at = topLineOnScreen();
    if (!(at >= 0)) at = Math.max(0, _readingAnchor);
    return { list: list, at: Math.min(at, list.length - 1), text: null, why: 'first on screen' };
}

/** What is selected, as whatToRead gives it plus `lines`, the only text to read; null if nothing is. */
function selectionToRead() {
    const text = String(currentSelectionText() || '').trim();
    if (!text) return null;
    const list = readingParagraphs();
    let at = -1;
    if (pdfReading()) {
        const el = window.tzPdfBlockAtSelection();
        at = el ? list.findIndex(p => p.el === el) : -1;
    } else if (!isSourceShown()) {
        const node = window.getSelection().anchorNode;
        const el = node && (node.nodeType === 1 ? node : node.parentElement);
        const block = el && el.closest('#editor .block');
        at = block ? DocumentModel.modelIndexOfEl(block) : -1;
    }
    const para = list[at] || null;
    // A PDF's lines are the page's, not paragraphs: a sentence runs on over them.
    const lines = pdfReading() ? [window.tzPdfReadable(text)] : text.split(/\r?\n/);
    return { list: list, at: Math.max(0, at), why: 'selection', lines: lines.filter(hasWords)
        .map((l, i) => Object.assign(partOf(para, l), { line: i })) };
}

/** Is there anything here to say? Not in a picture, a rule or a line of stars between scenes. */
function hasWords(text) { return /[\p{L}\p{N}]/u.test(text || ''); }

/** Some of a paragraph's text, read in its place: it is the paragraph that shows as being read. */
function partOf(para, text) {
    return { para: para, at: para ? para.at : null, idx: para ? para.idx : null, el: para && para.el, text: text };
}

/**
 * Read: the selection, or from where the reader is (`from`: as whatToRead gives it, to start
 * somewhere else). Every way of starting comes here, whatever the voice.
 */
function speakSelection(from) {
    const what = from || selectionToRead();
    // A narrator is asked for: the host makes sure it is running and answers with cmd:narrate
    // (startQwenNarration), which reads this, or from where the reader is by then. A narrator
    // reads what Preview shows; Source is read by the Windows voice.
    if (isQwenVoice(_kokoroVoice) && !isSourceShown()) {
        _toNarrate = what;
        narrLog('read requested: ' + (what ? what.why : 'from here'));
        _narrStarting = true;
        postMsg('host_qwen_narrate');
        return;
    }
    const r = what || whatToRead();
    if (!r.list.length || !(r.at >= 0)) return;
    _readingBegunIn = r.text ? r.at : -1;
    // A selection is all there is to read: Previous and Next stay inside it.
    if (r.lines) startReadingChunks(r.lines);
    else startReadingChunks(readingQueue(r), r.list);
}

/** The paragraphs from there on, the first from the cursor's word. */
function readingQueue(r) {
    const start = r.list[r.at];
    const queue = r.list.slice(r.at).filter(p => !p.skip);
    if (r.text && queue[0] === start) queue[0] = partOf(start, r.text);
    return queue;
}

/**
 * Speak one piece of text: the entry point for anything outside this module -- the
 * dictionary's pronounce button, and tests.
 */
function startReading(text) {
    if (!text) return;
    // With a narrator chosen, a word is said by the quick voice closest to it -- same
    // country and gender -- which the host picks (PickWordVoice). The narrator itself took
    // about 25 seconds to say one word when it had to start (Ed, 2026-09-26); before that,
    // the last Windows voice picked said it, so a British narrator got an American word.
    if (isQwenVoice(_kokoroVoice)) {
        if (readingUnderway()) stopReading();
        postMsg('host_word_play:' + JSON.stringify({ text: text }));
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
    if (!_isKokoroReady) { await setupKokoro(true); }
    if (_isKokoroReady && isKokoroVoice(voice)) startReadingChunks([{ text: text, voice: voice }]);
}

// --- read-aloud transport ---

/** The block a chunk highlights, or null when the chunk is not a paragraph. */
function ttsBlockOf(chunk) {
    if (!chunk) return null;
    if (chunk.idx != null && isFinite(Number(chunk.idx))) return Number(chunk.idx);
    if (chunk.at != null && isFinite(Number(chunk.at))) return Number(chunk.at);
    return null;
}

/**
 * One paragraph, however many pieces the narrator split it into.
 * Chunks with no block of their own stay separate.
 */
function ttsParagraphKey(chunk) {
    if (!chunk) return '';
    if (chunk.line != null) return 'l' + chunk.line;      // a selection: each of its lines
    const bi = ttsBlockOf(chunk);
    if (bi != null) return 'b' + bi;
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

/** The chapter boundary for a block, from the book's units or the outline. */
function readingChapterEnd(bi) {
    if (isSourceShown()) return null;           // reading lines, which no chapter list counts in
    let units = null, entries = null;
    if (_bookUnits && _bookUnits.length)
        units = _bookUnits;
    if (!units) {
        entries = _chapterEntries;
    }
    return ttsChapterEnd(bi, units, entries);
}

function postReadAloudTransport(mode) { postMsg('host_tts_transport:' + mode); }

/** Apply the menu tick. During a reading, "this chapter" is the one now playing. */
window.setStopAtChapter = function (on) {
    _stopAtChapter = !!on;
    if (_stopAtChapter) _readOnAt = null; else if (_stopChapterAt != null) _readOnAt = _stopChapterAt;     // "off" is said again with every setting
    if (!_stopAtChapter) { _stopChapterAt = null; return; }
    const bi = ttsBlockOf(_ttsCurrent || _ttsChunks[0]);
    if (bi == null) return;
    _stopChapterAt = readingChapterEnd(bi);
    const past = _ttsChunks.findIndex(c => ttsPastChapter(c, _stopChapterAt));
    if (past >= 0) _ttsChunks = _ttsChunks.slice(0, past);
};

// ---- Starting, stopping and moving about -----------------------------------------------------

/**
 * Silence whatever is sounding, in any voice, and whatever was about to. What is queued, the
 * highlight and the reading itself are the caller's. `hostToo` false: the host has done its part.
 */
function silence(hostToo) {
    if (_renderedAudio) {
        _renderedAudio.onended = _renderedAudio.onerror = null;
        _renderedAudio.pause();
        _renderedAudio = null;
    }
    silenceKokoro();
    clearTimeout(_catchUpTimer);
    _ttsAwaitingNative = false;
    if (hostToo !== false) postMsg('host_tts_halt');
}

function pauseReading() {
    if (!isPlaying || _ttsPaused) return;
    _ttsPaused = true;
    if (_renderedAudio) {
        _renderedAudio.pause();
    } else if (kokoroBusy()) {
        _audioCtx.suspend();
    } else if (_ttsAwaitingNative) {
        postMsg('host_tts_pause');
    }
    postReadAloudTransport('paused');
}

function resumeReading() {
    if (!isPlaying || !_ttsPaused) return;
    _ttsPaused = false;
    postReadAloudTransport('playing');
    if (_renderedAudio) _renderedAudio.play().catch(function (err) {
        if (!isPlaying || _ttsPaused) return;       // stopped, or paused again, before it went on
        narrLog('play() REFUSED after a pause: ' + (err && err.message || err));
        playNextChunk();
    });
    else if (kokoroBusy()) resumeKokoro();
    else if (_ttsAwaitingNative) postMsg('host_tts_resume');
    else playNextChunk();
}

function readAloudPause() {
    if (_ttsPaused) resumeReading();
    else pauseReading();
}

/**
 * The host is about to play samples (the Voice Sampler): the reading waits, and afterwards goes
 * on from the start of the paragraph it was in -- in the new voice, if one was chosen.
 */
let _heldForSamples = false;
window.holdReading = function (on) {
    if (on) {
        if (!isPlaying) return;
        _heldForSamples = !_ttsPaused;
        silence(false);
        if (_ttsCurrent) _ttsChunks.unshift(_ttsCurrent);
        _ttsCurrent = null;
        _ttsPaused = true;
        postReadAloudTransport('paused');
    } else {
        if (!isPlaying || _ttsPaused) silenceKokoro();          // a sample still playing
        if (_heldForSamples) resumeReading();
        _heldForSamples = false;
    }
};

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
    silence();
    _ttsPaused = false;
    _ttsPlayed = plan.played;
    _ttsCurrent = null;
    _ttsChunks = plan.queue;
    postReadAloudTransport('playing');
    playNextChunk();
}

/** Read the paragraph before (dir -1) or after (+1) the one being read. False if there is none. */
function readFromParagraphNear(dir) {
    if (!_readingList || !_ttsCurrent || _ttsCurrent.at == null) return false;
    for (let j = _ttsCurrent.at + dir; j >= 0 && j < _readingList.length; j += dir) {
        if (_readingList[j].skip || !hasWords(_readingList[j].text)) continue;
        restartReadingAt(j);
        return true;
    }
    return false;
}

/**
 * Stop, and read again at once from paragraph `at` -- the one being read when it is not given --
 * in the voice chosen now.
 */
function restartReadingAt(at) {
    const here = _ttsCurrent || _ttsChunks[0];
    if (at == null && here) at = here.at;
    let from = _toNarrate;                      // nothing read yet: what was asked for
    if (_readingList && at != null) from = { list: _readingList, at: at, text: null, why: 'paragraph' };
    else if (here) {                            // a selection: what is left of it
        const rest = [here].concat(_ttsChunks).map(c => Object.assign(partOf(c.para, c.text), { line: c.line }));
        from = { list: rest, at: 0, lines: rest, why: 'rest of the selection' };
    }
    const voiceId = _kokoroVoice;
    stopReading(true);
    // Nothing started after all (nothing left to read): then it is a stop, and the bar goes.
    const go = () => {
        if (!_narrStarting) return;                                // stopped since
        _narrStarting = false;
        _toNarrate = null;
        speakSelection(from);
        if (!isPlaying && !_narrStarting) stopReading();
    };
    _narrStarting = true;
    _toNarrate = from;
    if (!isKokoroVoice(voiceId)) { setTimeout(go, 0); return; }
    // A Kokoro voice reads once its engine is up, not in a Windows voice meanwhile.
    const end = Date.now() + 60000;
    const wait = () => {
        if (isPlaying || !_narrStarting || _kokoroVoice !== voiceId) return;     // reading something else since, stopped, or started again in another voice
        if (_isKokoroReady) go();
        else if (Date.now() < end) setTimeout(wait, 250);
        else stopReading();                                        // Kokoro never came up
    };
    wait();
}

/** Read these, in order. `list`: the paragraphs they come from, for Previous, Next and a new voice. */
function startReadingChunks(chunks, list) {
    if (!chunks || chunks.length === 0) return false;
    _stopChapterAt = null;
    if (_stopAtChapter) {
        const bi = ttsBlockOf(chunks[0]);
        _stopChapterAt = bi == null ? null : readingChapterEnd(bi);
        if (_stopChapterAt != null) chunks = chunks.filter(c => !ttsPastChapter(c, _stopChapterAt));
    }
    if (!chunks.length) return false;

    silence();                                  // another reading, a word or a sample
    if (isKokoroVoice(_kokoroVoice) && !_isKokoroReady) setupKokoro(true);     // it stopped once: only choosing the voice again brought it back
    _ttsRunNo++;
    _readOnAt = null;
    _readingList = list || null;
    _ttsPlayed = [];
    _ttsCurrent = null;
    _ttsPaused = false;
    _ttsChunks = chunks;
    isPlaying = true;
    showReadAloudState();
    postMsg('host_tts_start');
    playNextChunk();
    return true;
}

/**
 * `restart`: the reading starts again at once -- a voice change, Previous or Next past what is
 * queued, the narrator taking over -- so the host keeps the reading bar up. A stop it told
 * about hid the bar for each of those, which read as something gone wrong (Ed, 2026-10-17).
 */
function stopReading(restart) {
    if (!restart) { _narrStarting = false; _toNarrate = null; }
    silence(false);                             // host_tts_stop, below, is the host's part
    stopNarrating();
    clearTTSFocus();
    _prefetchedAudio = null;
    _ttsChunks = [];
    _ttsCurrent = null;
    _ttsPlayed = [];
    _readingList = null;
    _ttsPaused = false;
    _stopChapterAt = _readOnAt = null;
    postMsg(restart ? 'host_tts_stop:restart' : 'host_tts_stop');
    isPlaying = false;
    showReadAloudState();
}

function playNextChunk() {
    if (_ttsPaused) return;
    clearTTSFocus();
    if (!isPlaying) return;
    while (_ttsChunks.length && !hasWords(_ttsChunks[0].text)) _ttsChunks.shift();
    if (_ttsChunks.length === 0) {
        if (narratorCatchingUp()) return;
        if (_readOnAt != null && _ttsCurrent && _ttsCurrent.at < _readOnAt && _readingList && _readingList[_readOnAt]) { restartReadingAt(_readOnAt); return; }
        stopReading();
        return;
    }
    narratorCaughtUp();
    const chunk = _ttsChunks.shift();
    if (ttsPastChapter(chunk, _stopChapterAt)) {
        if (_narrActive) narrLog('stop at chapter: block ' + ttsBlockOf(chunk));
        stopReading();
        return;
    }
    if (_ttsCurrent) _ttsPlayed.push(_ttsCurrent);
    _ttsCurrent = chunk;
    if (_narrActive) { maybeAutoScriptChapterAt(ttsBlockOf(chunk), true); }

    showParagraph(chunk);
    // Pre-rendered narration arrives as a chunk like any other, with a URL on it.
    if (chunk.audioUrl) playRenderedChunk(chunk.audioUrl, chunk);
    else sendTTSPlay(chunk.text, chunk);
}

/** What was given to the host has been said (03-shell.js, tts_finished). */
function nativeTTSFinished() {
    _ttsAwaitingNative = false;
    if (isPlaying) playNextChunk();
}

/**
 * The host is about to stop the narrator and delete its audio (Clear Stored Data): end any
 * reading, and stop rendering ahead on page turns until the narrator is started again.
 */
window.stopNarration = function () {
    if (readingUnderway()) stopReading();
    clearTimeout(_prefetchTimer);
    _narrationBase = '';
};

// ---- Showing the paragraph being read ----------------------------------------------------------

// True from pointer-down until pointer-up. Reading must not scroll or steal a
// selection the reader is in the middle of making.
window._tzPointerSelecting = false;
document.addEventListener('pointerdown', function () { window._tzPointerSelecting = true; }, true);
document.addEventListener('pointerup', function () { window._tzPointerSelecting = false; }, true);
document.addEventListener('pointercancel', function () { window._tzPointerSelecting = false; }, true);

function readerHoldingSelection() {
    if (window._tzPointerSelecting) return true;
    const s = window.getSelection();
    return !!(s && !s.isCollapsed);
}

/**
 * The block a paragraph is in the document on screen, or -1. Another tab may be there now, or
 * lines may have come and gone above it: the block must hold the same text, here or close by.
 * By number alone, a reading that went on after a tab switch dragged the other document about.
 */
function blockBeingRead(para) {
    if (!para || para.idx == null || isSourceShown()) return -1;
    const same = i => DocumentModel.blocks[i] && String(DocumentModel.blocks[i].raw == null ? '' : DocumentModel.blocks[i].raw) === para.raw;
    for (let d = 0; d <= 200; d++) {
        if (same(para.idx + d)) return para.idx + d;
        if (d && same(para.idx - d)) return para.idx - d;
    }
    return -1;
}

/**
 * Bring what is being read into view and paint it. The caret stays where the reader left it:
 * moving it onto the paragraph being read is what raised the browser spelling menu (Anna / Anan /
 * Amna) over a selection, and accepting one of those suggestions deleted the paragraphs after the
 * line. The highlight is the reading marker.
 */
function showParagraph(chunk) {
    // A PDF paragraph is not in the document: the PDF paints and scrolls to it.
    if (chunk.el) { window.tzPdfReadFocus(chunk.el); return; }
    const bi = blockBeingRead(chunk.para);
    if (bi < 0) return;
    const held = readerHoldingSelection(), paged = isPaginatedLayout();
    // A reading begun inside a paragraph stays on the page it was begun on, not the one the paragraph starts on.
    const here = lineOnPage(bi), begunHere = bi === _readingBegunIn && here && lineInView(here);
    if (paged) { if (!held && !begunHere) goToPageHoldingBlock(bi); }
    else if (!lineOnPage(bi)) ensureModelBlockVisible(bi, { topPad: 60 });
    // Turning to a part of a long document not on the page draws it a frame or two later.
    const paint = tries => {
        if (_ttsCurrent !== chunk || !isPlaying) return;
        if (!paintReading(bi)) { if (tries > 0) requestAnimationFrame(() => paint(tries - 1)); return; }
        if (!held && !paged) _currentTTSBlockEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    paint(40);
}

function paintReading(bi) {
    const el = lineOnPage(bi);
    if (!el) return false;
    if (_currentTTSBlockEl && _currentTTSBlockEl !== el) _currentTTSBlockEl.classList.remove('tts-active');
    el.classList.add('tts-active');
    _currentTTSBlockEl = el;
    return true;
}

/** The page was drawn again: paint the paragraph being read, if it is on it. */
window.restoreTTSFocus = function () {
    if (!isPlaying || !_ttsCurrent) return;
    const bi = blockBeingRead(_ttsCurrent.para);
    if (bi >= 0) paintReading(bi);
};

function clearTTSFocus() {
    if (typeof window.tzPdfReadClear === 'function') window.tzPdfReadClear();
    if (_currentTTSBlockEl) _currentTTSBlockEl.classList.remove('tts-active');
    _currentTTSBlockEl = null;
}

// ---- Speaking: a Windows or Kokoro voice --------------------------------------------------------

// Each Read Aloud with a Windows, online or Kokoro voice: a run in the narration monitor.
let _ttsRunNo = 0;

/** Say this in the chunk's voice, or the one chosen. The end of it comes back to playNextChunk. */
function sendTTSPlay(text, chunk) {
    const voice = (chunk && chunk.voice) || _kokoroVoice, kokoro = _isKokoroReady && isKokoroVoice(voice);
    // Windows takes this much at a time: the rest of a longer paragraph is the next thing read, not left out.
    if (!kokoro && text.length > 30000) {
        const head = text.slice(0, 30000), space = head.lastIndexOf(' ');
        const at = space > 15000 ? space : /[\uD800-\uDBFF]$/.test(head) ? 29999 : 30000;       // no spaces in Chinese; not inside a character
        _ttsChunks.unshift(Object.assign(partOf(chunk.para || chunk, text.slice(at)), { line: chunk.line, voice: chunk.voice }));
        text = text.slice(0, at);
    }
    tellMonitorSpoken(text);
    text = applyTTSOverrides(text);
    if (kokoro) { playKokoroChunk(text, voice, chunk); return; }
    _ttsAwaitingNative = true;
    postMsg('host_tts_play:' + JSON.stringify({ text: text }));
}

/** The monitor's line for a voice that is not the narrator: what it is given, and what changed. */
function tellMonitorSpoken(text) {
    if (!_narrMonitor || !text) return;
    const changes = [];
    const spoken = applyTTSOverrides(text, changes);
    postMsg('host_narr_monitor:' + JSON.stringify({
        kind: 'piece', reading: _ttsRunNo, role: 'narration',
        settings: { engine: 'voice', voice: _readBarState.voice || '', speed: window._tzReadSpeed || 1 },
        parts: [{ text: spoken, changes: changes.map(c => c.from + ' \u2192 ' + c.to) }]
    }));
}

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
        } catch(e) { window.tzLogException('words read two ways', e); }
    }
    
    return t;
}

// ---- Which voice -----------------------------------------------------------------------------

/**
 * A narrator voice -- the Qwen or the Breeze narrator -- chosen in File > Read Aloud like any other
 * voice. Both answer the same requests; the host says which one and where its audio is.
 */
function isQwenVoice(id) { return id === 'qwen_narrator' || id === 'breeze_narrator'; }

let _kokoroVoice = localStorage.getItem('kokoro_voice') || 'af_heart';
let _kokoroVoiceFriendly = '';
postMsg("host_kokoro_voice_restored:" + _kokoroVoice);

// The PDF reader is a page of its own, kept while other tabs are on screen: a voice chosen in
// either page is the other's too. It used to go on in the voice it had when it was opened.
window.addEventListener('storage', e => { if (e.key === 'kokoro_voice' && e.newValue) _kokoroVoice = e.newValue; });

// Add a hook so C# can change the voice on the fly
window.setKokoroVoice = function(voiceId, friendlyName) {
    // The host resets this to the Windows voices whenever the extension is missing, which
    // happens on every launch without it: saying so each time would be noise.
    const unchanged = (voiceId === _kokoroVoice && friendlyName === _kokoroVoiceFriendly);
    const was = _kokoroVoice;
    _kokoroVoice = voiceId;
    _kokoroVoiceFriendly = friendlyName;
    tzKeep('kokoro_voice', voiceId);
    if (unchanged) return;
    // The page decides which engine reads, so the host's copy -- the menu ticks and the
    // status bar -- is told of every change, whoever made it.
    postMsg("host_kokoro_voice_restored:" + voiceId);

    let displayName = friendlyName || voiceId;
    const isAutoReset = (voiceId === 'windows_voice' && friendlyName === 'Windows voice');

    // A narrator takes the graphics card: Kokoro steps off it.
    if (isQwenVoice(voiceId)) unloadKokoro();
    // Reading when the voice changes: go on in the new one. One narrator voice to another is
    // already restarted by the narrator's settings (setNarratorSettings), but not before its first
    // sound: the narrator preparing that is closed for the new one.
    if (readingUnderway() && (was !== voiceId || voiceId === 'windows_voice')
        && !(isQwenVoice(was) && isQwenVoice(voiceId) && (isPlaying || !_narrationPending))) restartReadingAt();

    if (isKokoroVoice(voiceId) && !_isKokoroReady) {
        _kokoroFailed = false;
        setupKokoro(readBarLive(), "Kokoro is ready. Voice set to " + displayName + ".");
        if (readBarLive()) readCaption('start', { text: 'Starting Kokoro', busy: true });
    } else if (readBarLive()) {
        // Reading: the name on the bar says it; a narrator's start-up is its caption.
    } else if (isQwenVoice(voiceId)) {
        // The host starts the narrator on this choice and reports its progress itself.
        const engine = voiceId === 'breeze_narrator' ? "Breeze" : "Qwen";
        showSpeechNotice("Voice set to " + (friendlyName ? friendlyName + ", a " + engine + " narrator voice" : "the " + engine + " narrator") +
                         ". Read Aloud, Read and Read from here all use it.", 3000);
    } else if (!isAutoReset || _isKokoroReady) {
        showSpeechNotice("Voice set to " + displayName, 2000);
    }
};

window.addEventListener('load', function() {
    initTTS();
    showReadAloudState();
});
