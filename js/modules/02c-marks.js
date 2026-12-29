// TypoZen module: 02c-marks.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Bookmarks, highlights and notes: where they are kept, found again and drawn.

        /** Enough text to identify a paragraph, not so much that an edit inside it breaks the match. */
        const MARK_FP_CHARS = 80;
        /** How long the amber arrival wash sits on a jumped-to block. */
        const MARK_FLASH_MS = 900;
        /** Field and record separators for the stored payload; not text a document contains. */
        const MARK_FS = '\u001f';
        const MARK_RS = '\u001e';

        /**
         * What the reader sees at a block, normalised for comparison.
         *
         * A book's block is the publisher's HTML and a Markdown block is its source, so
         * both are reduced to their text, and case is dropped: neither changes which
         * paragraph this is.
         *
         * Whitespace is removed outright rather than collapsed: a book's markup can put a space
         * beside a tag or leave it out ("the <i>Tower</i>, and"), and whitespace is no part of
         * which paragraph this is. So a mark survives a publisher's inline markup being different
         * from the one it was set on.
         */
        function markFingerprint(raw) {
            let s = String(raw == null ? '' : raw);
            if (s.indexOf('<') >= 0) {
                s = htmlFragmentToText(s);
            }
            return s.replace(/\s+/g, '').toLowerCase().slice(0, MARK_FP_CHARS);
        }

        /**
         * The block a mark should actually land on, given the one the reader is at.
         *
         * A blank line is a block, and the block at the top of the viewport is very often
         * one: marking the page put the mark on nothing, which named itself "(untitled
         * mark)" and — worse, because it is invisible — fingerprinted as the empty string,
         * so it had no anchor and could not survive the document being edited. Both faults
         * from the same cause.
         *
         * Forward first, because the reader's eye is on the text below the gap rather than
         * above it, and this is the same rule the book loader already applies when it
         * anchors a chapter break on the first block that renders something rather than on
         * the spacer in front of it. Bounded: a run of blanks longer than this is the end
         * of the document, and then backward, and then wherever we started.
         */
        function markSnapToInk(block, raws) {
            const n = raws ? raws.length : 0;
            if (!(block >= 0) || !n) return block;
            const LOOK = 8;
            for (let i = block; i < n && i < block + LOOK; i++) {
                if (markFingerprint(raws[i])) return i;
            }
            for (let i = block - 1; i >= 0 && i > block - LOOK; i--) {
                if (markFingerprint(raws[i])) return i;
            }
            return block;
        }

        /** A mark names itself from its text, so a new one is legible without being typed. */
        function markNameFromRaw(raw) {
            let s = String(raw == null ? '' : raw);
            if (s.indexOf('<') >= 0) {
                s = htmlFragmentToText(s);
            }
            s = s.replace(/^[#>\-*+\s]+/, '').replace(/\s+/g, ' ').trim();
            if (s.length <= 48) return s;
            // Cut at a word so the name does not end mid-syllable.
            const cut = s.slice(0, 48);
            const sp = cut.lastIndexOf(' ');
            return (sp > 24 ? cut.slice(0, sp) : cut) + '…';
        }

        /** What a mark on this block is called: its text as Preview shows it, without the Markdown. */
        function markNameAt(block) {
            const raw = String(markBlockRaws()[block] || '');
            return markNameFromRaw((!pdfMarks() && blockIsMarkdown(block) && shownTextOfLine(raw.split('\n', 1)[0])) || raw);
        }

        /** The words of a fingerprint, to compare: "3. milk" is still that item as "4. milk". */
        function markKey(fp) {
            return (fp.replace(/^\d+[.)]/, '') || fp).slice(0, MARK_FP_CHARS - 8);
        }

        /** text → every block index holding that text, plus the block count it was built for. */
        function buildMarkFingerprintIndex(raws) {
            const n = raws ? raws.length : 0;
            const byFp = Object.create(null);
            for (let i = 0; i < n; i++) {
                const fp = markKey(markFingerprint(raws[i]));
                if (!fp) continue;
                if (!byFp[fp]) byFp[fp] = [];
                byFp[fp].push(i);
            }
            return { n: n, byFp: byFp };
        }

        /** The occurrence nearest `hint`; forward wins a tie. */
        function nearestOccurrence(hits, hint) {
            if (!hits || !hits.length) return -1;
            let best = hits[0];
            let bestDist = Math.abs(best - hint);
            for (let i = 1; i < hits.length; i++) {
                const d = Math.abs(hits[i] - hint);
                if (d < bestDist || (d === bestDist && hits[i] >= hint && best < hint)) {
                    best = hits[i];
                    bestDist = d;
                }
            }
            return best;
        }

        /**
         * Point every mark in `marks` at the block its text is in. Pure: no model, no DOM.
         *
         * One fingerprint pass builds an index from text to the blocks holding it, then each
         * mark takes the occurrence nearest its hint — forward on a tie, because text is far
         * more often inserted above a mark than removed.
         *
         * Whole-document rather than a bounded radius around the hint: an epub re-split can
         * move a paragraph thousands of blocks, and "your bookmark is gone" while the
         * sentence is still in the book is the one answer a bookmark may never give. What
         * makes that affordable is that the index is built once for ALL marks instead of
         * walking outward per mark — and markFingerprintIndex caches it so a document pays
         * for it once rather than once per resolve.
         *
         *   opts.index           prebuilt { n, byFp }; otherwise built from raws
         *   opts.onlyUnresolved  rescue pass — never move a mark that already found a block
         *
         * Returns how many marks changed block.
         */
        function resolveMarksAgainstRaws(marks, raws, opts) {
            const idx = (opts && opts.index) ? opts.index : buildMarkFingerprintIndex(raws);
            const n = idx.n;
            if (!n || !marks || !marks.length) return 0;
            const onlyUnresolved = !!(opts && opts.onlyUnresolved);
            let changed = 0;
            for (let i = 0; i < marks.length; i++) {
                const m = marks[i];
                const was = m.block | 0;
                if (onlyUnresolved && was >= 0) continue;

                // The hint is the last index this mark was actually seen at. Kept current
                // while it is resolved, so a resolve that finds nothing still has somewhere
                // sensible to start from -- and so the store has a position to write down
                // instead of -1, which used to make one failed resolve unrecoverable.
                if (was >= 0) m.hint = was;
                let hint = was;
                if (hint < 0) hint = ((m.hint | 0) >= 0) ? (m.hint | 0) : 0;

                const want = m.fp ? String(m.fp) : '';
                // No fingerprint: a mark stored before they existed. The index is all it has.
                const next = want ? nearestOccurrence(idx.byFp[markKey(want)], hint)
                                  : (hint < n ? hint : -1);
                m.block = next;
                if (next >= 0) m.hint = next;
                if (next !== was) changed++;
            }
            return changed;
        }

        /**
         * Where one mark is now, or -1 if its text is gone.
         *
         * A thin wrapper over resolveMarksAgainstRaws rather than a second implementation:
         * a bookmark survives the document being edited because of that one. Two
         * copies of the matcher tuned separately is exactly how a mark starts resolving one
         * way in the app and another way in the test that is supposed to be guarding it.
         */
        function resolveMarkIndex(mark, raws) {
            const one = {
                block: mark ? (mark.block | 0) : 0,
                hint: (mark && (mark.hint | 0) >= 0) ? (mark.hint | 0) : -1,
                fp: (mark && mark.fp) ? String(mark.fp) : ''
            };
            resolveMarksAgainstRaws([one], raws);
            return one.block;
        }

        /* The marks for the document currently open, in document order. Kept resolved:
           every entry's .block is where its text is now, not where it was when stored. */
        let _marks = [];

        /* One raw-text array and one fingerprint index per document.
           A book block is the publisher's HTML, so a fingerprint costs an HTML parse -- and
           the twelve-book Xeelee omnibus is 45,390 blocks. Marks resolve more than once
           during a single open (payload and document are independent messages, and the
           settle watcher confirms afterwards), and markTargetBlock wants the raws on every
           scroll tick. Recomputing either from scratch each time was the whole cost.

           Valid until the blocks change, which is two things: a different document (the
           length/kind stamp catches it, and load paths invalidate outright), and an edit
           (invalidateMarkCaches, from the edit funnels in 04-lists.js). Handed out shared
           rather than copied -- every caller reads. */
        let _markRawsCache = null;
        let _markFpIndexCache = null;
        let _markCacheLen = -1;
        let _markCacheKind = '';

        function invalidateMarkCaches() {
            _markRawsCache = null;
            _markFpIndexCache = null;
            _markCacheLen = -1;
            _markCacheKind = '';
            _markCacheSrc = null;
        }

        /** How many blocks the model holds, without copying anything out of it. */
        /* A PDF's marks are made on its paragraphs (10-pdf.js), which stand in for blocks:
           the same fingerprints and offsets, a different source of text. */
        function pdfMarks() {
            return !!(window.tzPdfActive && typeof window.tzPdfBlockRaws === 'function');
        }

        function modelBlockCount() {
            // Zero until the PDF's text is all in, so marks resolve against the whole of it.
            if (pdfMarks()) return (typeof window.tzPdfTextReady === 'function' && window.tzPdfTextReady())
                ? window.tzPdfBlocks().length : 0;
            return DocumentModel.blocks
                ? DocumentModel.blocks.length : 0;
        }

        /** Raw text of every block, for fingerprinting. Cached; treat as read-only. */
        let _markCacheSrc = null;
        function markBlockRaws() {
            if (pdfMarks()) {
                // Keyed by the paragraph list itself: two PDFs can have the same count.
                const src = window.tzPdfBlocks();
                if (_markRawsCache && _markCacheKind === 'pdf' && _markCacheSrc === src) return _markRawsCache;
                _markRawsCache = window.tzPdfBlockRaws();
                _markFpIndexCache = null;
                _markCacheLen = _markRawsCache.length;
                _markCacheKind = 'pdf';
                _markCacheSrc = src;
                return _markRawsCache;
            }
            if (_markCacheKind === 'pdf') invalidateMarkCaches();
            let n, kind;
            if (!DocumentModel.blocks) return [];
            n = DocumentModel.blocks.length;
            kind = String(DocumentModel.kind || '');
            if (_markRawsCache && _markCacheLen === n && _markCacheKind === kind) {
                return _markRawsCache;
            }
            let raws;
            raws = DocumentModel.blocks.map(function (b) { return b ? b.raw : ''; });
            _markRawsCache = raws;
            _markFpIndexCache = null;
            _markCacheLen = n;
            _markCacheKind = kind;
            return raws;
        }

        /** The fingerprint index for the document on screen, built at most once per document. */
        function markFingerprintIndex() {
            const raws = markBlockRaws();
            if (!raws.length) return { n: 0, byFp: Object.create(null) };
            if (!_markFpIndexCache) _markFpIndexCache = buildMarkFingerprintIndex(raws);
            return _markFpIndexCache;
        }

        /** Marks in the order a reader meets them, which is the only order worth showing. */
        function sortMarks() {
            _marks.sort(function (a, b) { return (a.block | 0) - (b.block | 0); });
        }

        /**
         * Take the host's stored payload and work out where each mark is in THIS document.
         *
         * Resolution happens once, here, rather than every time the list is drawn: it costs
         * a fingerprint per block examined, and the answer cannot change until the document
         * does. A mark whose text has gone keeps its place in the list with block -1, so it
         * can be shown as unresolved and removed deliberately rather than vanishing on open
         * and taking the reader's note with it.
         */
        function loadMarksPayload(payload) {
            // The gutter must work whether or not the pane has ever been opened, so it
            // is wired on every document rather than when the tab is first shown.
            wireMarkGutter();
            clearTimeout(_marksDue);
            _marksDue = null;
            _linesTouched.clear();
            _marks = parseMarks(payload);
            _marksGen = window.__docGen || 0;
            sortMarks();
            renderMarks();

            // Deliberately NOT resolved here.
            //
            // The payload and the document are independent messages and either can win, so
            // "whatever model is mounted right now" is very often the PREVIOUS tab's -- the
            // host sends marks_load in the same breath as fetch_and_load_book. Resolving
            // against it marked every mark lost, and worse, wrote that document's index
            // into mark.hint, which serializeMarks then persists: a bookmark could come
            // back next session pointing at a position it never had.
            //
            // Until the document settles the marks show at their stored index, which is the
            // last place they were actually seen and so right far more often than it is
            // wrong. resolveMarksAfterDocumentLoad does the real work; the watcher below is
            // the safety net for the ordering where that has already been and gone.
            if (_marks.length) armMarkSettleWatch();
        }

        /**
         * Resolve once the model has stopped changing shape.
         *
         * For the ordering where the document finished loading before the marks arrived, so
         * resolveMarksAfterDocumentLoad already ran against an empty list. Waits for the
         * block count to hold steady across two ticks rather than resolving against the
         * first model it happens to see, which is how marks got matched to the wrong tab.
         */
        let _markSettleTimer = null;
        function armMarkSettleWatch() {
            if (_markSettleTimer) { clearTimeout(_markSettleTimer); }
            let tries = 0;
            // Seeded, not -1: when the document was already up and stable before the marks
            // arrived (an ordinary tab switch), there is no reason to spend a tick learning
            // a count we can read right now.
            let lastLen = modelBlockCount();
            let stable = 0;
            const tick = function () {
                _markSettleTimer = null;
                if (++tries > 40) return;
                const n = modelBlockCount();
                if (!n || n !== lastLen) {
                    lastLen = n;
                    stable = 0;
                    _markSettleTimer = setTimeout(tick, 150);
                    return;
                }
                if (++stable < 2) {
                    _markSettleTimer = setTimeout(tick, 150);
                    return;
                }
                resolveMarksAfterDocumentLoad();
            };
            _markSettleTimer = setTimeout(tick, 150);
        }

        /**
         * Point every mark at the block its text is in, in THIS document.
         *
         * onlyUnresolved: rescue path that will not move a mark which already found a block
         * (the same sentence can legitimately appear twice). A full re-resolve is for a
         * document that has just finished loading and settled.
         */
        function resolveMarksAgainstModel(onlyUnresolved) {
            const idx = markFingerprintIndex();
            if (!idx.n) return 0;
            return resolveMarksAgainstRaws(_marks, null, {
                index: idx,
                onlyUnresolved: !!onlyUnresolved
            });
        }

        /**
         * A document finished loading and settled: resolve every mark against THIS model.
         *
         * The one place a full re-resolve is correct, and the only place allowed to write
         * mark.hint, because it is the only moment we know which document we are looking
         * at. Must run for books as well as Markdown -- books never called it, so marks
         * that failed one early resolve stayed lost for the whole session.
         */
        function resolveMarksAfterDocumentLoad() {
            if (!_marks || !_marks.length) return;
            if (!modelBlockCount()) return;
            // The text is as it was saved, so corrections made since are not in it: each mark's words are those in the file.
            const corrected = _marks.filter(function (m) { return m.saved; });
            const gen = window.__docGen || 0;       // these may still be the last document's marks, whose own are on their way
            const asSaved = corrected.length && _marksGen === gen && window.__shownGen === gen && documentTextNow() === state.lastSavedContent;
            if (asSaved) corrected.forEach(function (m) { Object.assign(m, m.saved); m.saved = m.was = null; });
            resolveMarksAgainstModel(false);
            const raws = markBlockRaws(), delta = _marksRedrawn < 0 ? null : raws.length - _marksRedrawn;
            _marksRedrawn = -1;
            let changed = false;
            _marks.forEach(function (m) {
                if (m.was == null) return;
                if (m.block < 0 && delta != null) m.block = delta ? mostLikeLine(raws, m.was, m.hint + Math.min(0, delta), m.hint + Math.max(0, delta), _marksLines) : m.hint;    // it is the one there, corrected
                if (m.block < 0 || raws[m.block] === m.was) m.was = null;
                else changed = true;
            });
            if (changed) settleMarksSoon();
            nameMarks();
            sortMarks();
            if (asSaved) persistMarks();
            renderMarks();
        }

        /** Which of lines first..last still starts and ends as `was` did, by half of it or more; -1 when none does. One of the lines there before (`old`) is not it. */
        function mostLikeLine(raws, was, first, last, old) {
            let best = -1, most = was.length / 2;
            for (let i = Math.max(0, first); i <= last && i < raws.length; i++) {
                if (old.has(raws[i])) continue;
                const now = raws[i] || '', max = Math.min(now.length, was.length);
                let pre = 0, post = 0;
                while (pre < max && now[pre] === was[pre]) pre++;
                while (post < max - pre && now[now.length - 1 - post] === was[was.length - 1 - post]) post++;
                if (pre + post && pre + post >= most) { best = i; most = pre + post + 1; }
            }
            return best;
        }

        /** The document was saved: its marks are looked for by the words they have now. */
        function marksSaved() {
            if (!_marks.some(function (m) { return m.saved; })) return;
            _marks.forEach(function (m) { m.saved = null; });
            persistMarks();
        }

        let _marksReread = 0;
        /** Source reads the whole text into lines again at every letter: once it rests, the marks follow it. */
        function rereadMarksSoon() {
            if (!_marks.length || pdfMarks()) return;
            clearTimeout(_marksReread);
            _marksReread = laterHere(function () {
                if (state.mode !== 'source') return;
                if (typeof syncModelFromSourceIfDirty === 'function') syncModelFromSourceIfDirty();
                invalidateMarkCaches();
                resolveMarksAfterDocumentLoad();
                if (_marksDue) settleMarks();
            }, 300);
        }

        /** One that names itself says what is there now, not what was stored with it. */
        function nameMarks() {
            _marks.forEach(function (m) {
                if (m.block >= 0 && !m.named && !(m.e > m.s)) m.name = markNameAt(m.block);
            });
        }

        /* Marks follow the text as it is edited. They kept their line number and the words they were set on, so a line
           put in above showed them on the wrong paragraph, and a corrected word lost them (2026-12-27). */
        let _marksDue = null;
        const _linesTouched = new Set();        // the lines written or put in since the marks were last settled

        /* How many lines there were before the text was read into lines again (fromMarkdown); -1 for a new document. */
        let _marksRedrawn = -1;
        let _marksLines = new Set();            // and what they said
        let _marksGen = 0;                      // the document the marks are of (__docGen)
        let _marksNewDocument = false;

        /** Another document is on its way to the page: the marks here are still the last one's. */
        function marksNewDocument() {
            _marksNewDocument = true;
            _pinnedMarkBlock = -1;
            _marksRedrawn = -1;
            _marks.forEach(function (m) { m.was = null; });
        }

        /** The whole text is about to be read into lines again. */
        function marksBeforeReread(blocks) {
            const fresh = _marksNewDocument;
            _marksNewDocument = false;
            if (fresh || !_marks.length || pdfMarks()) return;
            if (_marksRedrawn < 0) {
                _marksRedrawn = blocks.length;
                _marksLines = new Set(blocks.map(function (b) { return b.raw; }));
            }
            _marks.forEach(function (m) {
                const b = blocks[m.block];
                if (b && m.was == null && markKey(markFingerprint(b.raw)) === markKey(m.fp)) m.was = b.raw;
            });
        }

        /** Lines came (delta > 0) or went, from `from` on. A mark whose own line went is looked for by its words. */
        function marksMoved(from, delta) {
            if (!_marks.length || pdfMarks()) return;
            const touched = Array.from(_linesTouched);
            _linesTouched.clear();
            touched.forEach(function (i) { if (i < from + Math.min(0, delta)) _linesTouched.add(i); else if (i >= from) _linesTouched.add(i + delta); });
            for (let i = from; i < from + delta; i++) _linesTouched.add(i);
            _marks.forEach(function (m) {
                if (m.block >= from) m.block += delta;
                else if (m.block >= from + delta) { m.hint = Math.max(0, from + delta); m.block = -1; m.was = null; }
            });
            settleMarksSoon();
        }

        /** Line `index` said `was` until now. */
        function markedLineChanged(index, was) {
            if (!_marks.length || pdfMarks()) return;
            _linesTouched.add(index);
            _marks.forEach(function (m) { if (m.block === index && m.was == null) m.was = was; });
            settleMarksSoon();
        }

        function settleMarksSoon() {
            clearTimeout(_marksDue);
            _marksDue = laterHere(settleMarks, 300);
        }

        /** How many characters two texts have in common from their start, or from their end; `most`: no more than that. */
        function sharedStart(a, b) {
            const most = Math.min(a.length, b.length);
            let n = 0;
            while (n < most && a[n] === b[n]) n++;
            return n;
        }
        function sharedEnd(a, b, most) {
            let n = 0;
            while (n < most && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
            return n;
        }
        /** How much of `a` a line `b` still says at its two ends: 0 none, 1 all. */
        function sharedEnds(a, b) {
            const head = sharedStart(a, b);
            return a.length ? (head + sharedEnd(a, b, Math.min(a.length, b.length) - head)) / a.length : 0;
        }
        /** What the line of mark `m` said when it read `raw`, if it ever did: { raw, s, e, name }. */
        function markWhenLineSaid(m, raw) { return (m.had || []).find(function (h) { return h.raw === raw; }); }
        /**
         * Of the lines just written, the one mark `m` belongs on now, or -1 when that is still its own. Lines pasted in front of
         * its words were written over the marked line and its words one down, a little longer: the mark stayed on the pasted
         * line (2026-12-29). A highlight goes where its words are, with the most of what was before or after them: the same word
         * can be on both halves of a line split with Enter. A bookmark stays where its line still begins, the first half.
         */
        function likestLine(m, raws) {
            const was = m.was, own = String(raws[m.block] || ''), text = drawnTextOfLine(was, m.block), words = m.e > m.s ? text.slice(m.s, m.e) : '';
            const has = function (i) { return drawnTextOfLine(String(raws[i] || ''), i).indexOf(words) >= 0; };
            const around = function (i) {
                const now = drawnTextOfLine(String(raws[i] || ''), i), head = sharedStart(text, now), tail = sharedEnd(text, now, Math.min(text.length, now.length));
                return Math.max(head >= m.e ? head : 0, tail >= text.length - m.s ? tail : 0);
            };
            const near = Array.from(_linesTouched).filter(function (i) { return i !== m.block && Math.abs(i - m.block) <= 200; });
            if (words) {
                let at = m.block, most = around(m.block);
                near.forEach(function (i) { const n = around(i); if (n > most) { most = n; at = i; } });
                if (at !== m.block) return at;
            }
            if (words ? has(m.block) && !/^\s*$/.test(own) : own.trim() && was.indexOf(own.trim()) === was.search(/\S/)) return -1;
            const holding = words ? near.filter(has) : [];
            let best = -1, most = holding.length ? 0 : Math.max(0.5, sharedEnds(was, own));
            (holding.length ? holding : near).forEach(function (i) {
                const same = sharedEnds(was, String(raws[i] || ''));
                if (same > most || (holding.length && best < 0)) { most = same; best = i; }
            });
            return best;
        }

        function settleMarks() {
            clearTimeout(_marksDue);
            _marksDue = null;
            invalidateMarkCaches();
            const raws = markBlockRaws(), idx = markFingerprintIndex();
            _marks.forEach(function (m) {
                const s0 = m.s, e0 = m.e;
                // Its line went, and one it was on before is back: Enter before the words, and Undo.
                const again = m.block < 0 ? Array.from(_linesTouched).find(function (i) { return /\S/.test(raws[i] || '') && markWhenLineSaid(m, raws[i]); }) : null;
                if (again != null) m.block = again;
                else if (m.block < 0 || m.was == null) return;
                // Its words on another line written just now: lines changed places, or a list was numbered again.
                const key = again != null ? '' : markKey(markFingerprint(m.was));
                const nowKey = markKey(markFingerprint(raws[m.block]));
                // A key is only the start of a line: a highlight further on in a long one can have gone with its other half.
                const other = nowKey !== key;
                if (again == null && (other || (m.e > m.s && raws[m.block] !== m.was))) {
                    const next = !other ? -1 : nearestOccurrence((idx.byFp[key] || []).filter(function (i) { return _linesTouched.has(i); }), m.block);
                    const like = next >= 0 ? next : likestLine(m, raws);
                    if (like >= 0) m.block = like;
                    else if (other && nowKey && _marks.some(function (o) { return o !== m && o.block < 0 && markKey(o.fp) === nowKey; })) {
                        // This line was deleted and another unlinked mark's line shifted into its slot:
                        // release the slot instead of stealing it and shrinking the highlight span.
                        m.hint = Math.max(0, m.block);
                        m.block = -1;
                        m.was = null;
                        return;
                    }
                }
                const now = String(raws[m.block] || ''), fp = markFingerprint(now);
                // What it covered in each text the line has had: undo gives back a highlight whose words were deleted.
                if (again == null) m.had = (m.had || []).slice(-50).concat({ raw: m.was, s: m.s, e: m.e, name: m.name });
                const back = markWhenLineSaid(m, now);
                if (back) { m.s = back.s; m.e = back.e; if (!m.named) m.name = back.name; }
                else if (m.e > m.s) {
                    const a = drawnTextOfLine(m.was, m.block), b = drawnTextOfLine(now, m.block), s = m.s, e = m.e;
                    // What is put in right before or right after the words is not highlighted.
                    m.s = b.endsWith(a.slice(s)) ? b.length - a.length + s : formatCaretMapOffset(a, b, s);
                    m.e = b.startsWith(a.slice(0, e)) ? e : formatCaretMapOffset(a, b, e);
                    // Written on both sides at once, it took in all between the two: the words themselves, if they are in there.
                    const grown = m.e - m.s > e - s ? b.slice(m.s, m.e).indexOf(a.slice(s, e)) : -1;
                    if (grown >= 0) { m.s += grown; m.e = m.s + e - s; }
                }
                m.was = null;
                if (!fp) return;
                if (!m.saved && (markKey(fp) !== markKey(m.fp) || m.s !== s0 || m.e !== e0)) m.saved = { fp: m.fp, s: s0, e: e0 };
                m.fp = fp;
            });
            _linesTouched.clear();
            resolveMarksAgainstModel(true);
            nameMarks();
            sortMarks();
            persistMarks();
            renderMarks();
        }

        /** True if any mark still has no block (Marks tab can skip a full fingerprint pass). */
        function anyMarkUnresolved() {
            if (!_marks || !_marks.length) return false;
            for (let i = 0; i < _marks.length; i++) {
                if (!(_marks[i].block >= 0)) return true;
            }
            return false;
        }

        /** Hand the whole list back to the host, which keys it by the document's path. */
        function persistMarks() {
            if (_marksGen !== (window.__docGen || 0)) return;       // the last document's, and another is on its way
            postAboutDocument('marks_set:' + serializeMarks(_marks));
        }

        function markIndexAtBlock(block) {
            for (let i = 0; i < _marks.length; i++) {
                if (_marks[i].block === block) return i;
            }
            return -1;
        }

        /**
         * Mark this block, or unmark it if it is already marked.
         *
         * One operation rather than add and delete, because the affordances are all
         * toggles -- the gutter ribbon, the toolbar button and the shortcut are the same
         * gesture in three places, and each shows which state it is in.
         */
        function toggleMarkAtBlock(block) {
            if (!(block >= 0)) return false;
            const raws0 = markBlockRaws();
            block = markSnapToInk(block, raws0);
            const at = markIndexAtBlock(block);
            if (at >= 0) {
                _marks.splice(at, 1);
                persistMarks();
                renderMarks();
                return false;
            }
            const raw = (block < raws0.length) ? raws0[block] : '';
            _pinnedMarkBlock = block;       // the row for the mark just made is the one lit
            _marks.push({
                block: block,
                named: false,
                fp: markFingerprint(raw),
                name: markNameAt(block)
            });
            sortMarks();
            persistMarks();
            renderMarks();
            return true;
        }

        /** Where a mark sits, said in whatever unit this document has: page, or line. */
        function markWhereText(bi) {
            if (pdfMarks()) { const p = window.tzPdfBlockPage(bi); return p ? 'p ' + p : ''; }
            if (isPaginatedLayout() && PageMap.pageOfBlock) {
                const p = PageMap.pageOfBlock(bi);
                if (p >= 0) return 'p ' + (p + 1);
            }
            if (typeof documentLineForBlock === 'function') {
                const ln = documentLineForBlock(bi);
                if (ln >= 1) return 'ln ' + ln;
            }
            return '';
        }

        /**
         * Draw the pane.
         *
         * Ordered by position, never by when they were made: you read forwards, and a list
         * in creation order has to be translated every time you look at it. The mark you
         * are nearest is highlighted -- in a 600-page novel "which of these is behind me"
         * is the first question, and it is the same signal the search list already gives
         * for the current match.
         */
        /**
         * Ticks across the scrubber: the only view that spans the whole book.
         *
         * Five marks over 604 pages is a shape you read at a glance; five rows in a list
         * is not. Drawn as a background gradient on the track rather than as elements, so
         * there is nothing to keep in step with the thumb and nothing to clean up.
         *
         * Positions come from PageMap.pageOfBlock, which measures the mounted range and
         * interpolates unmounted ones. They still drift as page-count estimates refine
         * (same budget as the scrubber thumb itself) — but they no longer all collapse
         * onto chunk boundaries, which is what made the track look like a deliberate lie.
         */
        let _scrubTickTimer = null;
        /** Coalesce mark ticks across rapid page turns (same visual, less style churn). */
        function schedulePaintScrubberTicks() {
            if (_scrubTickTimer) return;
            _scrubTickTimer = setTimeout(function () {
                _scrubTickTimer = null;
                paintScrubberTicks();
            }, 48);
        }

        function paintScrubberTicks() {
            const host = document.getElementById('page-scrubber');
            if (!host) return;
            // No marks, no work. This runs from updatePageScrubber, which runs on every page
            // turn, and PageMap.ensure/count can force a measurement -- not something to do
            // on behalf of a list that is empty.
            if (!_marks.length) { host.style.removeProperty('--tick-image'); return; }
            let stops = [];
            if (scrubberIsBookProgress()) {
                // Same coordinate as the thumb: position in the text.
                for (let i = 0; i < _marks.length; i++) {
                    if (_marks[i].block >= 0) stops.push(Math.max(0, Math.min(100, bookProgressOfBlock(_marks[i].block) * 100)));
                }
            } else if (isPaginatedLayout() && PageMap.ensure
                && PageMap.ensure() && PageMap.pageOfBlock) {
                const total = Math.max(1, PageMap.count());
                const den = Math.max(1, total - 1);
                for (let i = 0; i < _marks.length; i++) {
                    if (!(_marks[i].block >= 0)) continue;
                    const p = PageMap.pageOfBlock(_marks[i].block);
                    if (!(p >= 0)) continue;
                    const pct = Math.max(0, Math.min(100, (p / den) * 100));
                    stops.push(pct);
                }
            }
            if (!stops.length) { host.style.removeProperty('--tick-image'); return; }
            // Dedup exact-pixel stacks so two marks on the same estimated page stay one
            // sliver rather than painting the same gradient twice (no visual change, less
            // CSS noise when many marks land in one unmeasured range).
            stops.sort(function (a, b) { return a - b; });
            const uniq = [];
            for (let s = 0; s < stops.length; s++) {
                if (!uniq.length || Math.abs(uniq[uniq.length - 1] - stops[s]) > 0.15) {
                    uniq.push(stops[s]);
                }
            }
            const c = 'var(--mark-ink, #E8A33D)';
            const img = uniq.map(function (pct) {
                return 'linear-gradient(' + c + ', ' + c + ') no-repeat calc(' + pct +
                    '% - 1.5px) center / 3px 8px';   // as tall as a section mark (paintChapterMarks), and thicker (Ed, 2026-12-26)
            }).join(', ');
            host.style.setProperty('--tick-image', img);
        }

        /**
         * Brief amber wash on a model block after a jump (marks list, search hit, etc.).
         * Same paint as mark jump: .tz-mark-focus, then clear. Marked blocks keep their
         * inset edge; plain search targets go back to unmarked.
         * Clears stray .focused on reader so gray band cannot disagree with the flash
         * (common in 2-col: focus on one column, target on the other).
         */
        /** A reading surface has no caret, so it must never show the caret band. */
        function isReadingSurface() {
            if (editor && (editor.classList.contains('reader-mode')
                || editor.classList.contains('book-mode'))) return true;
            if (DocumentModel.kind === 'epub')
                return true;
            return false;
        }

        let _markFocusTimer = null;
        let _markFocusGen = 0;
        function flashMarkFocus(bi) {
            bi = bi | 0;
            if (bi < 0 || !editor) return;
            const gen = ++_markFocusGen;
            if (_markFocusTimer) {
                clearTimeout(_markFocusTimer);
                _markFocusTimer = null;
            }
            const prev = editor.querySelectorAll('.block.tz-mark-focus');
            for (let i = 0; i < prev.length; i++) prev[i].classList.remove('tz-mark-focus');

            let tries = 0;
            const paint = function (el) {
                if (isReadingSurface()) {
                    // No gray caret band at all while reading: it disagrees with the flash,
                    // and in a two-column spread it lands in the other column.
                    const lit = editor.querySelectorAll('.block.focused');
                    for (let j = 0; j < lit.length; j++) lit[j].classList.remove('focused');
                    currentActiveBlock = el;        // not shaded, and still the line the reader is on
                } else {
                    // Preview: caret band and flash target must be the same block.
                    setFocusedBlock(el);
                }
                el.classList.add('tz-mark-focus');
            };

            const apply = function () {
                if (gen !== _markFocusGen) return;
                let el = null;
                el = lineOnPage(bi);
                if (!el) {
                    // Still mounting (virt window, page turn, book remount).
                    if (++tries < 12) laterHere(apply, 90);
                    return;
                }
                paint(el);
                // The clock starts at first paint and is never restarted, so the wash lasts
                // exactly MARK_FLASH_MS however long the block took to arrive.
                _markFocusTimer = setTimeout(function () {
                    _markFocusTimer = null;
                    if (gen !== _markFocusGen) return;
                    const now = editor.querySelector('.block.tz-mark-focus');
                    if (now) now.classList.remove('tz-mark-focus');
                }, MARK_FLASH_MS);
                // One confirm: a remount between here and there can replace the element
                // and take the class with it. Does not restart the clock.
                laterHere(function () {
                    if (gen !== _markFocusGen) return;
                    const live = lineOnPage(bi);
                    if (live && !live.classList.contains('tz-mark-focus')) paint(live);
                }, 260);
            };
            apply();
        }

        /**
         * Keep status "Ln N" and sticky aligned after a programmatic jump (search / mark).
         * A following stats pass often re-reads caret as 1 and overwrites the status bar.
         */
        function pinStatusLineAfterJump(line1Based) {
            const line = Math.max(1, line1Based | 0);
            const pin = function () {
                rememberStickyLine(line);
                _lastCaretLine = line;
                updateStatsNow({ forceCaretLine: line });
            };
            pin();
            laterHere(pin, 180);
        }

        /**
         * The block "Mark this paragraph" would act on, right now: the one the cursor is in,
         * shaded, while that is on screen, else the first one on screen (`top`). It was always
         * the first one on screen, wherever the cursor was (Ed, 2026-12-26).
         *
         * The single source of truth for both the action and every control that describes
         * it. They were computed separately at first -- the button asked whether
         * topLineOnScreen() was marked, while the toggle acted on that block *snapped
         * to one with ink* -- and where the top of the viewport was a blank line the two
         * answered about different blocks. The button then described one thing and did
         * another.
         */
        function markTargetBlock(top) {
            if (pdfMarks()) return window.tzPdfReadStart();
            if (typeof syncModelFromSourceIfDirty === 'function') syncModelFromSourceIfDirty();
            let here = -1;
            here = cursorBlock();
            if (!(here >= 0)) here = top >= 0 ? top : topLineOnScreen();
            if (!(here >= 0)) return -1;
            return markSnapToInk(here, markBlockRaws());
        }

        /**
         * Which mark row should show .active.
         *
         * Old rule: last mark with block <= reading top-left. In 2-col that is the left
         * column's "here", so a mark on the right of the same spread (amber edge on
         * screen) stayed deselected while an earlier mark lit in the list — p152 on
         * page, p45 active; p323 on page, p241 active.
         *
         * New rule:
         *   1) Mark the user just jumped to (pin), while still on that spread
         *   2) Any mark whose block is currently visible — closest to reading block
         *   3) Else last mark at or before reading block (original)
         */
        /* Pinned by BLOCK, not by list position: sortMarks reorders _marks, so an index
           pinned before a resolve named a different mark afterwards. */
        let _pinnedMarkBlock = -1;

        /** The reading surface's box. Read once per sweep — it is a forced layout read. */
        function markSurfaceRect() {
            const host = isPaginatedLayout()
                ? editor : (mainContainer || editor);
            return host ? host.getBoundingClientRect() : null;
        }

        function markBlockVisibleOnScreen(blockIndex, hostRect) {
            if (!(blockIndex >= 0) || !editor) return false;
            const hr = hostRect || markSurfaceRect();
            if (!hr) return false;
            const el = lineOnPage(blockIndex);
            if (!el) return false;
            const r = drawnRect(el);
            if (!r) return false;
            // Any overlap with the reading surface (left or right column).
            if (r.bottom <= hr.top + 1 || r.top >= hr.bottom - 1) return false;
            if (r.right <= hr.left + 1 || r.left >= hr.right - 1) return false;
            return true;
        }
        function nearestMarkIndex(here) {
            if (!_marks.length) return -1;
            // One host rect for the whole sweep; this runs on the scroll path.
            const hr = markSurfaceRect();
            // 1) Pin from list click / jump, while still on that spread (or close).
            if (_pinnedMarkBlock >= 0) {
                let pinnedRow = -1;
                for (let i = 0; i < _marks.length; i++) {
                    if (_marks[i].block === _pinnedMarkBlock) { pinnedRow = i; break; }
                }
                if (pinnedRow >= 0) {
                    if (markBlockVisibleOnScreen(_pinnedMarkBlock, hr)) return pinnedRow;
                    if (here >= 0 && Math.abs(_pinnedMarkBlock - here) <= 80) return pinnedRow;
                }
                _pinnedMarkBlock = -1;
            }
            // 2) Marks currently on screen — prefer closest to reading position.
            let bestVis = -1;
            let bestDist = 1e15;
            for (let i = 0; i < _marks.length; i++) {
                const b = _marks[i].block;
                if (!(b >= 0)) continue;
                if (!markBlockVisibleOnScreen(b, hr)) continue;
                const d = (here >= 0) ? Math.abs(b - here) : i;
                if (d < bestDist) { bestDist = d; bestVis = i; }
            }
            if (bestVis >= 0) return bestVis;
            // 3) Last mark at or before here (document-order progress).
            let nearest = -1;
            if (here >= 0) {
                for (let i = 0; i < _marks.length; i++) {
                    const b = _marks[i].block;
                    if (b >= 0 && b <= here) nearest = i;
                }
            }
            if (nearest >= 0) return nearest;
            // 4) First resolved mark.
            for (let i = 0; i < _marks.length; i++) {
                if (_marks[i].block >= 0) return i;
            }
            return 0;
        }

        /**
         * What the Mark button says and how it looks. The only place that decides.
         *
         * Written twice at first -- once in renderMarks and once in refreshMarkState --
         * and the two promptly disagreed: only one of them knew that a selection turns the
         * button into Highlight selection, so selecting text and letting the other one run
         * put the label back to "Mark this page" over highlighted words, which it would
         * then have highlighted. That is the same lie this button was just fixed for, and
         * it came back the moment the answer had two authors.
         */
        function updateMarkButton(here) {
            const btn = document.getElementById('markAddBtn');
            if (!btn) return;
            const sel = selectionInsideOneBlock();
            if (here == null) here = markTargetBlock();
            const on = !sel && here >= 0 && markIndexAtBlock(here) >= 0;
            btn.classList.toggle('on', on);
            btn.lastElementChild.textContent = sel ? 'Highlight selection'
                : (on ? 'Remove this mark' : 'Mark this paragraph');
        }

        /**
         * Follow the reader.
         *
         * Everything that describes "the page you are on" has to be recomputed when the
         * page you are on changes, and nothing was: renderMarks ran when the list changed
         * or the pane opened, so the toolbar kept saying Marked from wherever the last mark
         * was set, however far away the reader had since gone. Clicking it then added a
         * mark, because the button was stale and the action was not.
         *
         * Deliberately not a full renderMarks: that rebuilds every row, and this runs on
         * scroll. Only the things that depend on position are touched.
         */
        let _markStateTimer = null;
        function refreshMarkState() {
            if (_markStateTimer) return;
            _markStateTimer = setTimeout(function () {
                _markStateTimer = null;
                // The chapter label goes by the top of the view, which marks need too when the
                // cursor is not on screen: one scan of the mounted blocks for both.
                let top = -1;
                top = pdfMarks() ? window.tzPdfReadStart(true) : topLineOnScreen();
                const here = markTargetBlock(top);
                postChapterLabel(top);
                // And the line in the status bar. A book and a PDF show no line.
                if (DocumentModel.kind !== 'epub' && !pdfMarks()) updateCaretLineStatus();
                updateMarkButton(here);
                // The row that matches what's on screen / nearest — without full rebuild.
                const rows = document.querySelectorAll('#marks-list .mark-item');
                if (rows.length) {
                    const nearest = nearestMarkIndex(here);
                    for (let i = 0; i < rows.length; i++) {
                        rows[i].classList.toggle('active',
                            i === nearest && !rows[i].classList.contains('lost'));
                    }
                }
            }, 120);
        }

        function renderMarks() {
            paintMarkRibbons();
            paintAnnotations();
            if (typeof paintCodeFences === 'function') paintCodeFences();
            // Coalesced, same as the page indicator's: renderMarks runs on every resolve
            // and every list change, and the ticks only need to be right once per frame.
            schedulePaintScrubberTicks();
            const list = document.getElementById('marks-list');
            if (!list || list.querySelector('[contenteditable]')) return;       // a name is being written there: drawn when it is done
            const count = document.getElementById('marksCount');
            if (count) count.textContent = _marks.length + (_marks.length === 1 ? ' mark' : ' marks');

            const here = markTargetBlock();
            updateMarkButton();

            if (!_marks.length) {
                list.innerHTML = '';
                const empty = document.createElement('div');
                empty.className = 'mark-empty';
                empty.textContent = 'No bookmarks in this document yet.';
                list.appendChild(empty);
                return;
            }

            // Prefer mark visible on this spread (2-col right column), not only "last before top-left".
            const nearest = nearestMarkIndex(here);

            const frag = document.createDocumentFragment();
            for (let i = 0; i < _marks.length; i++) {
                const m = _marks[i];
                const lost = !(m.block >= 0);
                const row = document.createElement('div');
                row.className = 'mark-item' + (i === nearest && !lost ? ' active' : '') +
                    (lost ? ' lost' : '');
                row.setAttribute('role', 'option');
                row.setAttribute('data-mark', String(i));

                const rib = document.createElement('span');
                rib.className = 'mark-rib';
                rib.setAttribute('aria-hidden', 'true');

                const body = document.createElement('span');
                body.className = 'mark-body';
                const name = document.createElement('span');
                name.className = 'mark-name';
                name.textContent = m.name || '(untitled mark)';
                body.appendChild(name);
                const where = document.createElement('span');
                where.className = 'mark-where';
                let chapter = '';
                if (!lost && !pdfMarks()) {
                    chapter = chapterTitleForBlock(m.block) || '';
                }
                const isNote = m.e > m.s;
                // Same badge for a highlight and a place: both are marks, and the page
                // shows one ribbon for either.
                if (isNote) row.classList.add('annot');
                where.textContent = lost
                    ? 'the text this marked is no longer here'
                    : (isNote && m.note ? m.note : chapter);
                if (isNote && m.note) where.classList.add('mark-note');
                if (where.textContent) body.appendChild(where);

                const page = document.createElement('span');
                page.className = 'mark-page';
                page.textContent = lost ? '' : markWhereText(m.block);

                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'mark-del';
                del.textContent = '×';
                del.title = 'Remove this bookmark';
                del.setAttribute('aria-label', 'Remove bookmark: ' + (m.name || ''));

                row.appendChild(rib);
                row.appendChild(body);
                row.appendChild(page);
                row.appendChild(del);
                frag.appendChild(row);
            }
            list.innerHTML = '';
            list.appendChild(frag);
        }

        /**
         * Paint tz-marked onto whichever blocks are mounted right now.
         *
         * By model index, never by DOM position: under virtualization the first mounted
         * block is not block 0, and the whole engine already resolves through
         * data-model-index for exactly this reason. Called after any change to the list and
         * after a remount, because a remount replaces every element and takes the classes
         * with it.
         */
        function paintMarkRibbons() {
            if (!editor) return;
            const want = Object.create(null);
            for (let i = 0; i < _marks.length; i++) {
                if (_marks[i].block >= 0) want[_marks[i].block] = 1;
            }
            const nodes = editor.querySelectorAll('.block[data-model-index]');
            for (let i = 0; i < nodes.length; i++) {
                const mi = parseInt(nodes[i].getAttribute('data-model-index'), 10);
                nodes[i].classList.toggle('tz-marked', !!want[mi]);
                if (want[mi]) placeRibbon(nodes[i]);
            }
        }

        /** The ribbon beside a line's first words: a heading has space above it, and the ribbon hung there. */
        function placeRibbon(el) {
            const words = document.createRange();
            words.selectNodeContents(el);
            const line = Array.from(words.getClientRects()).find(function (r) { return r.width > 0 && r.height > 0; });
            const box = el.getClientRects()[0], em = parseFloat(getComputedStyle(el).fontSize);
            if (!line || !box || !em) return;
            const top = (line.top + line.height / 2 - box.top) / em - 0.55;     // half its 1.1em height
            el.style.setProperty('--ribbon-top', Math.max(0, top).toFixed(2) + 'em');
        }

        /**
         * Ribbons + annotation highlights for the mounted surface only.
         * Page-window remounts replace every .block (and kill CSS Highlight ranges on
         * detached nodes). Relying only on the MutationObserver left marks invisible
         * until the next renderMarks() (e.g. clicking a mark in the list).
         */
        function repaintMarkSurface() {
            paintMarkRibbons();
            paintAnnotations();
        }

        /**
         * A click in the ribbon strip marks the block; a click in the text does not.
         *
         * The strip is the block's own left padding, which is empty. Hit-testing by
         * coordinate rather than by element because the ribbon is a pseudo-element -- see
         * the CSS for why it has to be one. Guarded on a collapsed selection so that
         * finishing a drag-select near the left edge does not also drop a bookmark.
         */
        function wireMarkGutter() {
            if (!editor || editor.__tzMarkGutter) return;
            editor.__tzMarkGutter = true;

            /* Repaint when blocks arrive.
               An observer rather than a call at each mount site: blocks are created by
               virtualization, by progressive paint, by a book remount and by ordinary
               editing, and a ribbon missing from one of those paths would be a bug nobody
               reports because the mark is still in the list. Debounced, and only when
               elements were actually added, so typing costs nothing. */
            let pending = null;
            new MutationObserver(function (recs) {
                let added = false;
                for (let i = 0; i < recs.length && !added; i++) {
                    added = recs[i].addedNodes && recs[i].addedNodes.length > 0;
                }
                if (!added || pending) return;
                pending = setTimeout(function () {
                    pending = null;
                    paintMarkRibbons();
                    paintAnnotations();
                    // Fenced code is painted from here too: blocks mount and unmount
                    // under virtualisation, and a Highlight range over a detached node
                    // paints nothing, so it has to be rebuilt on the same signal.
                    if (typeof paintCodeFences === 'function') paintCodeFences();
                    checkWideTables();
                }, 60);
            }).observe(editor, { childList: true, subtree: true });

        }

        /** One delegated listener on the pane, so a redraw cannot leave stale ones behind. */
        function wireMarksPane() {
            const list = document.getElementById('marks-list');
            if (list && !list.__tzWired) {
                list.__tzWired = true;
                list.addEventListener('click', function (e) {
                    const row = e.target.closest ? e.target.closest('.mark-item') : null;
                    if (!row) return;
                    const i = parseInt(row.getAttribute('data-mark'), 10);
                    if (!isFinite(i) || !_marks[i]) return;
                    if (e.target.classList && e.target.classList.contains('mark-del')) {
                        _marks.splice(i, 1);
                        persistMarks();
                        renderMarks();
                        return;
                    }
                    // The second click of a double-click, or one in the name being written: drawn again, the row went from under it.
                    if (e.detail > 1 || row.querySelector('[contenteditable]')) return;
                    const bi = _marks[i].block;
                    if (!(bi >= 0)) return;   // unresolved: nowhere to go
                    // Same courtesy search and the outline give: leave a breadcrumb so
                    // Ctrl+Shift+J comes back to where the reader was.
                    captureReturnJump();
                    _pinnedMarkBlock = bi; // list ↔ page agree after jump (2-col especially)
                    goToReadingBlock(bi);
                    flashMarkFocus(bi);
                    renderMarks();
                });
                // Rename in place. Double-click rather than a button: renaming is the rare
                // case -- a mark names itself from its text and that is usually right --
                // so it should not cost a control on every row.
                list.addEventListener('dblclick', function (e) {
                    const row = e.target.closest ? e.target.closest('.mark-item') : null;
                    if (!row || row.classList.contains('lost')) return;
                    const i = parseInt(row.getAttribute('data-mark'), 10);
                    if (!isFinite(i) || !_marks[i]) return;
                    e.preventDefault();
                    e.stopPropagation();
                    // A highlight is named by the words it quotes, so renaming it
                    // would be rewriting the book. The second line -- the note -- is
                    // the part that is the reader's to write.
                    const mark = _marks[i], annot = mark.e > mark.s;
                    let nameEl = row.querySelector(annot ? '.mark-where' : '.mark-name');
                    if (!nameEl && annot) {
                        nameEl = document.createElement('span');
                        nameEl.className = 'mark-where';
                        row.querySelector('.mark-body').appendChild(nameEl);
                    }
                    if (!nameEl) return;
                    // Without a note the second line says where it is: that is not the note's first words.
                    if (annot) { nameEl.textContent = mark.note || ''; nameEl.style.minHeight = '1.4em'; }
                    nameEl.setAttribute('contenteditable', 'plaintext-only');
                    keyboardTo(nameEl);
                    const r = document.createRange();
                    r.selectNodeContents(nameEl);
                    selectRange(r);
                    let done = false;
                    const commit = function (keep) {
                        if (done) return;               // Escape, and then the blur of the row going
                        done = true;
                        nameEl.removeAttribute('contenteditable');
                        if (keep) {
                            const v = (nameEl.textContent || '').replace(/\s+/g, ' ').trim();
                            // Emptying the name asks for the text back, rather than leaving
                            // a row with nothing written on it.
                            if (annot) mark.note = v;
                            else if (v) { mark.name = v; mark.named = true; }
                            else {
                                mark.name = markNameAt(mark.block);
                                mark.named = false;
                            }
                            persistMarks();
                        }
                        renderMarks();
                    };
                    nameEl.addEventListener('blur', function () { commit(true); }, { once: true });
                    nameEl.addEventListener('keydown', function (ev) {
                        if (ev.key === 'Enter') { ev.preventDefault(); keyboardOff(nameEl); }
                        else if (ev.key === 'Escape') { ev.preventDefault(); commit(false); }
                        ev.stopPropagation();
                    });
                });
            }
            wireMarkGutter();

            const add = document.getElementById('markAddBtn');
            if (add && !add.__tzWired) {
                add.__tzWired = true;
                // mousedown, not click: the button taking focus collapses the
                // selection before a click handler ever runs, so by then there is
                // nothing left to highlight.
                // The click that follows a mousedown which already highlighted belongs to
                // that highlight. By then the selection is gone, so without this it fell
                // through to "Mark this paragraph" and bookmarked whatever paragraph was at
                // the top of the view as well -- two marks for one press.
                // Time-limited, so a press released off the button cannot swallow a later
                // keyboard activation.
                let highlightedOnDownAt = 0;
                add.addEventListener('mousedown', function (ev) {
                    highlightedOnDownAt = 0;
                    ev.preventDefault();        // the cursor stays in the text, to go on typing
                    if (annotateSelection()) highlightedOnDownAt = Date.now();
                });
                add.addEventListener('click', function () {
                    const fromDown = highlightedOnDownAt && Date.now() - highlightedOnDownAt < 2000;
                    highlightedOnDownAt = 0;
                    if (fromDown) return;
                    if (annotateSelection()) return;
                    toggleMarkAtBlock(markTargetBlock());
                });
            }
            const clear = document.getElementById('marksClearBtn');
            if (clear && !clear.__tzWired) {
                clear.__tzWired = true;
                clear.addEventListener('click', function () {
                    if (!_marks.length) return;
                    _marks = [];
                    persistMarks();
                    renderMarks();
                });
            }
        }

        /* ---- Annotations -------------------------------------------------------
           A highlight is a mark with a range, and a note is a highlight with text
           attached -- which is why bookmarks were built first: the anchoring is the
           whole problem, and this reuses it unchanged. A mark carries s and e, two
           character offsets into its block's text; absent, it is a plain bookmark.

           Drawn with the CSS Custom Highlight API, the same mechanism search already
           uses for its matches, and for the same reason the gutter ribbon is a
           pseudo-element: a .block round-trips into data-raw, so a <mark> element
           wrapped round the words would become part of the document the moment
           anything serialised. A custom highlight paints over text without being in
           it. */

        /** The text line `i` is drawn with when it says `raw`, a BR as one character: what the places of a highlight are counted in. */
        function drawnTextOfLine(raw, i) {
            const all = DocumentModel.blocks, across = all[i] ? boldAcrossAt(function (k) { return k === i ? raw : all[k].raw; }, all.length, i) : null;
            let out = '';
            (function walk(n) { if (n.nodeType === 3) out += n.nodeValue; else if (n.nodeName === 'BR') out += '\n'; else n.childNodes.forEach(walk); })(drawnOffPage(raw, -1, null, across));
            return out;
        }

        /** DOM point -> character offset within a block, counting a BR as one. */
        function blockOffsetOfPoint(blockEl, node, nodeOffset) {
            if (!blockEl || !node) return -1;
            let seen = 0, found = -1;
            (function walk(n) {
                if (found >= 0) return;
                if (n.nodeType === 3) {
                    if (n === node) { found = seen + nodeOffset; return; }
                    seen += n.nodeValue.length;
                } else if (n.nodeName === 'BR') {
                    if (n === node) { found = seen; return; }
                    seen += 1;
                } else {
                    for (let i = 0; i < n.childNodes.length; i++) {
                        if (n === node && i === nodeOffset) { found = seen; return; }
                        walk(n.childNodes[i]);
                        if (found >= 0) return;
                    }
                    if (n === node && nodeOffset >= n.childNodes.length) found = seen;
                }
            })(blockEl);
            return found;
        }

        /** Character offsets -> a live Range inside a mounted block, or null. */
        function rangeForBlockOffsets(blockEl, s, e) {
            if (!blockEl || !(e > s)) return null;
            let seen = 0, startNode = null, startOff = 0, endNode = null, endOff = 0;
            (function walk(n) {
                if (endNode) return;
                if (n.nodeType === 3) {
                    const len = n.nodeValue.length;
                    if (!startNode && seen + len >= s) { startNode = n; startOff = s - seen; }
                    if (startNode && seen + len >= e) { endNode = n; endOff = e - seen; }
                    seen += len;
                } else if (n.nodeName === 'BR') {
                    seen += 1;
                } else {
                    for (let i = 0; i < n.childNodes.length && !endNode; i++) walk(n.childNodes[i]);
                }
            })(blockEl);
            if (!startNode || !endNode) return null;
            const r = document.createRange();
            r.setStart(startNode, Math.max(0, Math.min(startOff, startNode.nodeValue.length)));
            r.setEnd(endNode, Math.max(0, Math.min(endOff, endNode.nodeValue.length)));
            return r;
        }

        /** True when there is text selected inside one block -- the thing to annotate. */
        function selectionInsideOneBlock() {
            if (pdfMarks()) { return window.tzPdfSelectionSpan(); }
            {
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
                const r = sel.getRangeAt(0);
                const a = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
                const b = r.endContainer.nodeType === 1 ? r.endContainer : r.endContainer.parentElement;
                if (!a || !b) return null;
                const ba = a.closest('.block'), bb = b.closest('.block');
                if (!ba || ba !== bb || !editor.contains(ba)) return null;
                const mi = parseInt(ba.getAttribute('data-model-index'), 10);
                if (!isFinite(mi) || mi < 0) return null;
                const s = blockOffsetOfPoint(ba, r.startContainer, r.startOffset);
                const e = blockOffsetOfPoint(ba, r.endContainer, r.endOffset);
                if (!(e > s) || s < 0) return null;
                return { block: mi, s: s, e: e, text: r.toString() };
            }
        }

        /** Highlight what is selected. Returns false when nothing usable is selected. */
        function annotateSelection() {
            const pick = selectionInsideOneBlock();
            if (!pick) return false;
            // An identical range twice is a request to remove it, the same toggle the
            // gutter and the button already use.
            for (let i = 0; i < _marks.length; i++) {
                if (_marks[i].block === pick.block && _marks[i].s === pick.s && _marks[i].e === pick.e) {
                    _marks.splice(i, 1);
                    persistMarks(); renderMarks();
                    return true;
                }
            }
            const raws = markBlockRaws();
            const raw = raws[pick.block] || '';
            _marks.push({
                block: pick.block, named: false,
                fp: markFingerprint(raw),
                // The quoted words name it, which is what a highlight is for.
                name: markNameFromRaw(pick.text),
                s: pick.s, e: pick.e, note: ''
            });
            sortMarks(); persistMarks(); renderMarks();
            // To a caret, not to nothing: with none, the browser puts the next letter at the start of the lines drawn.
            const live = window.getSelection();
            if (live.rangeCount) {
                const r = live.getRangeAt(0);
                selectPoint(r.endContainer, r.endOffset);
            }
            return true;
        }

        /** Paint every annotation whose block is mounted. */
        function paintAnnotations() {
            let CSSH = null;
            CSSH = (window.CSS && CSS.highlights) ? CSS.highlights : null;
            if (!CSSH || typeof Highlight === 'undefined') return;
            const ranges = [];
            if (pdfMarks()) {
                // On the text layers of the pages that are drawn; a page drawn later calls
                // back through tzPdfMarksRepaint. Its own highlight name: the document's
                // style would show the text layer's invisible text.
                for (let i = 0; i < _marks.length; i++) {
                    const m = _marks[i];
                    if (!(m.block >= 0) || !(m.e > m.s)) continue;
                    const r = window.tzPdfBlockRange(m.block, m.s, m.e);
                    if (r) ranges.push(r);
                }
                CSSH.delete('typozen-mark');
                if (ranges.length) CSSH.set('typozen-pdf-mark', new Highlight(...ranges));
                else CSSH.delete('typozen-pdf-mark');
                return;
            }
            CSSH.delete('typozen-pdf-mark');
            for (let i = 0; i < _marks.length; i++) {
                const m = _marks[i];
                if (!(m.block >= 0) || !(m.e > m.s)) continue;
                const el = lineOnPage(m.block);
                if (!el) continue;
                const r = rangeForBlockOffsets(el, m.s, m.e);
                if (r) ranges.push(r);
            }
            if (ranges.length) CSSH.set('typozen-mark', new Highlight(...ranges));
            else CSSH.delete('typozen-mark');
        }

        /** 10-pdf.js: a page's text layer was drawn, or the PDF's text is all in. */
        window.tzPdfMarksRepaint = function () { paintAnnotations(); };
        window.tzPdfMarksResolve = function () { resolveMarksAfterDocumentLoad(); };

        /* ---- Selection popover and dictionary lookup ---------------------------
           Reading a novel and not being able to ask what a word means is a real gap,
           and the gesture belongs beside the sentence rather than in a panel you have
           to look away to. It carries Highlight too, which is what finally makes
           annotating discoverable without the Marks pane open.

           Definitions come from the host, not from here: a dictionary worth having is
           tens of megabytes, and pushing that across the bridge to sit in the page
           would cost more than the feature. */

        /** Marks -> one line for the host, which stores it against the document's path. */
        function serializeMarks(marks) {
            const out = [];
            for (let i = 0; i < (marks ? marks.length : 0); i++) {
                const m = marks[i];
                if (!m) continue;
                const clean = function (s) {
                    return String(s == null ? '' : s).split(MARK_FS).join(' ').split(MARK_RS).join(' ');
                };
                // Never write -1 into the store. parseMarks used to drop those rows, and
                // even when they survived, the next open had no position hint — so a mark
                // that failed one resolve was unrecoverable mid-book. Prefer the live
                // block, then the last good hint, then 0 (fingerprint still finds it).
                let bi = m.block | 0;
                if (bi < 0) bi = ((m.hint | 0) >= 0) ? (m.hint | 0) : 0;
                out.push([bi, m.named ? '1' : '0', clean(m.fp), clean(m.name),
                          (m.s == null ? '' : m.s | 0), (m.e == null ? '' : m.e | 0),
                          clean(m.note)].concat(m.saved ? [clean(m.saved.fp), m.saved.s | 0, m.saved.e | 0] : []).join(MARK_FS));
            }
            return out.join(MARK_RS);
        }

        /** The host's line back into marks. Anything malformed is dropped, never guessed at. */
        function parseMarks(payload) {
            const out = [];
            const s = String(payload == null ? '' : payload);
            if (!s) return out;
            const recs = s.split(MARK_RS);
            for (let i = 0; i < recs.length; i++) {
                if (!recs[i]) continue;
                const f = recs[i].split(MARK_FS);
                if (f.length < 4) continue;
                const block = parseInt(f[0], 10);
                if (!isFinite(block) || block < -1) continue;
                // -1 with a fingerprint: still a mark, just unresolved — keep it so the
                // next document resolve can find the text. -1 with no fp is nothing.
                if (block < 0 && !f[2]) continue;
                const rec = { block: block < 0 ? -1 : block, named: f[1] === '1', fp: f[2],
                              name: f[3], note: f.length > 6 ? f[6] : '',
                              hint: block >= 0 ? block : -1 };
                // Fields added after the first release: a record without them is a
                // plain bookmark, which is what parseMarks tolerating a short record
                // was for.
                const s0 = parseInt(f[4], 10), e0 = parseInt(f[5], 10);
                if (isFinite(s0) && isFinite(e0) && e0 > s0) { rec.s = s0; rec.e = e0; }
                // Its line is corrected but not saved: the words the file still has (settleMarks).
                if (f[7]) rec.saved = { fp: f[7], s: f[8] | 0, e: f[9] | 0 };
                out.push(rec);
            }
            return out;
        }
