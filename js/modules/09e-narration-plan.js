/* Read Aloud, narrators: a paragraph's pieces, and the batches they are rendered in. */

/**
 * Where `part` begins in `full` when it is full's tail, ignoring whitespace (the cursor's
 * text comes from a DOM range, the narrator's from the paragraph, and they space differently);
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
 * One paragraph's pieces, by the README's rules: who reads each quotation and what each piece is
 * told. `text` has been through oneNotation; `quotes` is its attribution, when there is a cast;
 * `cut` is where Read from here starts inside it. Reading through and reading a selection both
 * use it, so the two cannot follow different rules.
 */
function readingPieces(text, para, quotes, cut, noCast) {
    return directedPieces(text, quotes || narrationQuotes(text), cut > 0 ? cut : 0, para, !!noCast);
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
function directedPieces(text, quotes, from, para, noCast) {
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
        const next = merged.slice(i + 1).find(n => n.voice || hasWords(blankBrackets(text.slice(n.lo, n.hi))));
        if (!it.voice && next && next.voice) {
            spoken = spoken.replace(/,\s*$/, '.');
            if (/[\p{L}\p{N}]$/u.test(spoken)) spoken += '.';
        }
        // Words to say. A bracket that is not a mood is the book's text in an ePub, and read.
        const words = spoken.replace(/\[([^\[\]\n]+)\]/g, (m, inner) => isModelTag(inner) ? ' ' : m);
        if (!hasWords(words)) return;
        const tag = splitSoft(it.tag), t = tag.text;
        const fromQuote = it.q && it.lo >= it.q.start && it.hi <= it.q.end;
        carrySpan(blockPieces(spoken)).forEach(p => out.push(it.voice ? {
            role: 'dialogue', text: p, voice: it.voice, direction: quoteDirection(it.q), speaker: it.q.key,
            instruction: t || castSay(it.q.key), bracket: !!t, hard: !!t && !tag.soft, soft: !!t && tag.soft, box: castSay(it.q.key)
        } : {
            role: 'narration', text: p, direction: fromQuote ? quoteDirection(it.q) : narrationDirection(p, para),
            instruction: t, bracket: !!t, hard: !!t && !tag.soft, soft: !!t && tag.soft
        }));
    });
    return out;
}

/** The paragraphs around one, for who is speaking: a whole book would hold the page up. */
function nearbyParagraphs(list, at) { return list.slice(Math.max(0, at - 200), at + 400); }

/**
 * Up to `maxBatches` batches of pieces, starting with the paragraph all[from] (readingParagraphs, or a
 * selection's lines). Each piece carries its place as `at`, and its direction; with a cast, a paragraph
 * where a cast character speaks is cut between their voice and the narrator's.
 * firstText: Read from here, the starting paragraph's text from the cursor's word on. Without it the
 * narrator read the whole paragraph, as if the cursor had been at its start.
 * near: where to look for who speaks (nearbyParagraphs), when `all` is not the place.
 */
function narrationBatches(all, from, maxBatches, graduated, firstText, near) {
    narrTagsFor(DocumentModel);
    const pieces = [];
    const limit = maxBatches * NARRATION_BATCH;
    // Speakers, only when this book has a cast. Attributed from a few paragraphs before the
    // start, so an exchange already under way is recognised.
    let speakers = null, first = from;
    if (Object.keys(_narrCast).length) {
        first = Math.max(0, from - 4);
        const known = knownSpeakers((near || all).map(p => p.text));
        Object.keys(_narrCast).forEach(k => known.add(k));
        const span = all.slice(first, Math.min(all.length, from + limit + 40));
        speakers = attributeParagraphs(span.map(narrationText), known, span.map(p => p.idx == null ? -1 : p.idx));
    }
    let i = from;
    for (; i < all.length && pieces.length < limit; i++) {
        // The text as written, not applyTTSOverrides': those respellings ("livz", "Benny
        // Jesserit") help the Windows and Kokoro voices, but Qwen reads words from their
        // context, and by ear it did better without them -- the respelled name came out
        // distorted (2026-09-24).
        let text = narrationText(all[i]);
        if (!text) continue;
        // Read from here: the starting paragraph from the cursor's word, not its top.
        const cut = (i === from && firstText) ? narrationTailStart(text, oneNotation(speakNumbers(String(firstText).trim()))) : -1;
        const p = all[i], para = p.para || p;
        readingPieces(text, para, speakers && speakers[i - first], cut)
            .forEach((piece, k) => pieces.push(Object.assign({ n: i, para: para, line: p.line, at: p.at == null ? i : p.at, id: i * 100 + k }, piece)));
    }
    if (graduated) {
        const out = graduatedBatches(pieces, maxBatches);
        // Where the next window starts (startQwenNarration carries on from there). A paragraph
        // the window only half covered is taken out of it and read whole by the next one --
        // unless it is all this window holds.
        out.nextFrom = i;
        const left = out.left;
        if (left && left.length) {
            const n = left[0].n;
            const trimmed = out.map(b => b.filter(p => p.n !== n)).filter(b => b.length);
            if (trimmed.length) {
                out.length = 0;
                trimmed.forEach(b => out.push(b));
                out.nextFrom = n;
            } else {
                // All of it, however many batches that takes: the rest of a paragraph longer than a window was left out (2026-12-29).
                out.length = 0;
                graduatedBatches(pieces.filter(p => p.n === n), Infinity).forEach(b => out.push(b));
                out.nextFrom = n + 1;
            }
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
    return out.filter(hasWords);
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
    const v = parseFloat(localStorage.getItem(NARRATION_RATE_KEY));
    if (v > 0.005 && v < 0.5) return v;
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
    tzKeep(NARRATION_RATE_KEY, String(_narrRenderRate));
    narrLog('render rate: this batch ' + seen.toFixed(3) + 's per character of its longest piece; now using ' +
            _narrRenderRate.toFixed(3));
}

