// TypoZen module: 02e-spelling.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// The spell check: what is sent to be checked, the underlines, and the suggestions.

        let _spellTimer = null;
        let _spellReq = 0;
        let _spellHits = [];                  // words Preview has underlined now
        const _spellCache = new Map();        // text -> [{ start, len, word }]
        const SPELL_CACHE_MAX = 20000;
        const _spellWords = new Map();        // word -> [{ start, len }] within it; [] = spelled right
        const _spellWordPending = new Map();  // word -> id of the request asking about it
        const SPELL_WORDS_MAX = 60000;
        // ~5 s of the checker's time, so a request left behind by scrolling is dropped
        // soon and a selected word's suggestions do not wait long behind one.
        const SPELL_REQUEST_CHARS = 1500;
        const _spellRequests = new Map();     // request id -> { words, texts, dones }
        const _spellSuggs = new Map();        // word -> suggestions, once asked

        // A block's text for spell checking, and the way back from an offset in it to the page.
        // A line break counts as "\n": a table cell with "<br>" in it (0.29.0) has no space
        // between its lines, and "green<br>pear" was checked as the one word "greenpear".
        function plainTextWalker(el) {
            return document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
                acceptNode: function (n) { return n.nodeType === 3 || n.nodeName === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP; }
            });
        }

        function blockPlainText(el) {
            if (!el) return '';
            const parts = [];
            const walk = plainTextWalker(el);
            let n;
            while ((n = walk.nextNode())) parts.push(n.nodeType === 3 ? (n.nodeValue || '') : '\n');
            return parts.join('');
        }

        function rangeForPlainOffset(el, start, len) {
            if (!el || len <= 0 || start < 0) return null;
            const walk = plainTextWalker(el);
            let off = 0, n, aNode = null, aOff = 0, bNode = null, bOff = 0;
            const end = start + len;
            while ((n = walk.nextNode())) {
                if (n.nodeType !== 3) { off += 1; continue; }
                const L = (n.nodeValue || '').length;
                if (!aNode && start < off + L) { aNode = n; aOff = start - off; }
                if (end <= off + L) { bNode = n; bOff = end - off; break; }
                off += L;
            }
            if (!aNode || !bNode) return null;
            try {
                const r = document.createRange();
                r.setStart(aNode, Math.max(0, aOff));
                r.setEnd(bNode, Math.max(0, Math.min(bOff, (bNode.nodeValue || '').length)));
                return r;
            } catch (e) { return null; }
        }

        function clearSpellHighlights() {
            _spellHits = [];
            try {
                if (window.CSS && CSS.highlights) CSS.highlights.delete('typozen-spell');
            } catch (e) {}
        }

        function spellingEnabledHere() {
            if (state.mode === 'reader') return false;
            try {
                if (DocumentModel.kind === 'epub')
                    return false;
            } catch (e) {}
            // Code is not spell-checked (Ed, 2026-09-27): every tag and identifier reads as
            // a misspelling, and the Windows checker, on the UI thread, took 13 s over 500
            // characters of minified script -- opening a large HTML file in Source froze
            // the app. HTML, XML, CSS and the rest are code (08-code.js's table).
            if (isCodeDocument()) return false;
            return true;
        }
        function isCodeDocument() {
            try {
                return !!(state.docExt && typeof window.codeLanguageForPath === 'function'
                    && window.codeLanguageForPath('x.' + state.docExt));
            } catch (e) { return false; }
        }
        window.spellingEnabledHere = spellingEnabledHere;

        /**
         * Check the text on screen again, in whichever view is showing. Every spelling
         * trigger comes here -- typing, a load or tab switch, a mode switch, scrolling
         * Preview, a fix, Ignore, Add to dictionary. When nothing on screen is new, it
         * repaints from memory and asks the host nothing.
         */
        function scheduleSpellCheck() {
            if (!spellingEnabledHere()) { clearSpellHighlights(); return; }
            // Source checks its own visible lines (01a-source.js); Preview's marks are not
            // on screen there.
            if (state.mode === 'source') {
                clearSpellHighlights();
                try { if (sourceEditor && sourceEditor.recheckSpelling) sourceEditor.recheckSpelling(); } catch (eSrc) {}
                return;
            }
            if (_spellTimer) clearTimeout(_spellTimer);
            _spellTimer = setTimeout(runSpellCheckNow, 420);
        }
        window.scheduleSpellCheck = scheduleSpellCheck;

        /**
         * The words in `text` the checker could flag, and where each starts. Left out, as
         * the host's IsCheckableWord leaves them out: anything with a digit, paths,
         * addresses and identifiers (/ @ : _ or an inner dot), short all-capital acronyms,
         * and runs too long to be a word. Quotes, dashes and full stops at either end are
         * trimmed, so "end." and 'word' are asked about as end and word.
         */
        const SPELL_TOKEN_RE = /[\p{L}\p{M}\p{N}_@\/:.'’-]+/gu;
        function spellTokens(text) {
            const out = [];
            const re = new RegExp(SPELL_TOKEN_RE);
            let m;
            while ((m = re.exec(text))) {
                let w = m[0], start = m.index;
                const lead = /^[.:'’-]+/.exec(w);
                if (lead) { w = w.slice(lead[0].length); start += lead[0].length; }
                w = w.replace(/[.:'’-]+$/, '');
                if (w.length < 2 || w.length > 64 || /[\p{N}_@\/:.]/u.test(w)) continue;
                const letters = w.match(/\p{L}/gu);
                if (!letters || letters.length < 2) continue;
                if (letters.length <= 5 && w === w.toUpperCase() && w !== w.toLowerCase()) continue;
                out.push({ word: w, start: start });
            }
            return out;
        }

        /**
         * This text's misspellings; undefined while any of its words is unanswered. Put
         * together from the per-word answers the first time they are all in.
         */
        function spellCached(text) {
            const known = _spellCache.get(text);
            if (known !== undefined) return known;
            const hits = [];
            for (const t of spellTokens(String(text || ''))) {
                const w = _spellWords.get(t.word);
                if (w === undefined) return undefined;
                for (const h of w) {
                    hits.push({ start: t.start + h.start, len: h.len,
                        word: text.substr(t.start + h.start, h.len) });
                }
            }
            if (_spellCache.size >= SPELL_CACHE_MAX) _spellCache.clear();
            _spellCache.set(text, hits);
            return hits;
        }
        window.spellCached = spellCached;

        /**
         * Make sure every text in `texts` has an answer, asking the host only about words
         * it has not been asked about. `done` runs when they are in -- at once if none were
         * missing. A word already asked about in a request still under way is waited for,
         * not asked again. Words go in batches of SPELL_REQUEST_CHARS. An answer the host
         * cut short (it says "capped") is trusted only up to its last hit: the words after
         * it are asked about again next time, never remembered as spelled right.
         */
        function spellCheckTexts(texts, done) {
            // Requests still queued at the host that serve nothing now on screen are dropped:
            // after fast scrolling the checker otherwise worked through pages already left,
            // and a selected word's suggestions waited behind them (2026-09-29). The host
            // skips them and answers "dropped" (applySpellHits).
            const onScreen = new Set(texts);
            _spellRequests.forEach(function (req, id) {
                if (req.dropped || req.texts.some(function (t) { return onScreen.has(t); })) return;
                req.dropped = true;
                try { postMsg('spell_drop:' + id); } catch (e) {}
            });
            let open = 0;
            const finish = function () { if (--open === 0 && done) done(); };
            const fresh = [], asked = new Set(), waitOn = new Set();
            for (const t of texts) {
                if (!t || spellCached(t) !== undefined) continue;
                for (const tok of spellTokens(t)) {
                    const w = tok.word;
                    if (_spellWords.has(w) || asked.has(w)) continue;
                    const pendId = _spellWordPending.get(w);
                    const pend = pendId && _spellRequests.get(pendId);
                    if (pend && !pend.dropped) {
                        waitOn.add(pendId);
                        if (pend.texts.indexOf(t) < 0) pend.texts.push(t);
                        continue;
                    }
                    asked.add(w);
                    fresh.push(w);
                }
            }
            waitOn.forEach(function (id) { _spellRequests.get(id).dones.push(finish); open++; });
            let words = [], body = '';
            const flush = function () {
                if (!words.length) return;
                const id = 'sp' + (++_spellReq);
                _spellRequests.set(id, { words: words, texts: texts.slice(), dones: [finish], sentAt: performance.now() });
                for (const w of words) _spellWordPending.set(w.word, id);
                open++;
                try { tzPerfNow('spell send ' + id + ': ' + words.length + ' words, ' + body.length + ' chars'); } catch (eP) {}
                try { postMsg('spell_check:' + id + '\n' + body); }
                catch (e) {
                    _spellRequests.delete(id);
                    for (const w of words) _spellWordPending.delete(w.word);
                    open--;
                }
                words = []; body = '';
            };
            for (const w of fresh) {
                if (body.length && body.length + 1 + w.length > SPELL_REQUEST_CHARS) flush();
                if (body.length) body += '\n';
                words.push({ word: w, offset: body.length });
                body += w;
            }
            flush();
            if (open === 0 && done) done();
        }
        window.spellCheckTexts = spellCheckTexts;

        function parseSpellHits(rest) {
            const hits = [];
            const lines = String(rest || '').split('\n');
            for (let i = 0; i < lines.length; i++) {
                if (!lines[i]) continue;
                const p = lines[i].split('\t');
                const start = parseInt(p[0], 10) || 0;
                const len = parseInt(p[1], 10) || 0;
                if (len <= 0) continue;
                hits.push({ start: start, len: len, word: p[2] || '' });
            }
            return hits;
        }

        /** The host's answer to one spellCheckTexts batch (spell_hits:). */
        function applySpellHits(payload) {
            const raw = String(payload == null ? '' : payload);
            const nl = raw.indexOf('\n');
            const head = (nl < 0 ? raw : raw.slice(0, nl)).split('\t');
            const id = head[0];
            const req = _spellRequests.get(id);
            if (!req) return;
            _spellRequests.delete(id);
            try { tzPerfNow('spell reply ' + id + ' ' + (head[1] || '') + ' after ' + Math.round(performance.now() - (req.sentAt || 0)) + 'ms'); } catch (eP) {}
            const release = function () {
                for (const w of req.words)
                    if (_spellWordPending.get(w.word) === id) _spellWordPending.delete(w.word);
            };
            const finishAll = function () { req.dones.forEach(function (f) { f(); }); };
            if (head[1] === 'dropped') { release(); return; }             // skipped at our request
            if (head[1] !== '1') { release(); finishAll(); return; }      // no checker: remember nothing
            const hits = parseSpellHits(nl < 0 ? '' : raw.slice(nl + 1));
            const capped = head.indexOf('capped') > 1;
            const lastStart = hits.length ? hits[hits.length - 1].start : -1;
            if (_spellWords.size >= SPELL_WORDS_MAX) _spellWords.clear();
            let hi = 0;
            for (const w of req.words) {
                const end = w.offset + w.word.length;
                const own = [];
                for (; hi < hits.length && hits[hi].start < end; hi++) {
                    if (hits[hi].start >= w.offset)
                        own.push({ start: hits[hi].start - w.offset, len: Math.min(hits[hi].len, end - hits[hi].start) });
                }
                if (capped && end > lastStart) continue;                  // not fully answered
                _spellWords.set(w.word, own);
            }
            release();
            finishAll();
        }
        window.applySpellHits = applySpellHits;

        /** Ignore / Add to dictionary: the word is no longer a misspelling anywhere. */
        function spellForget(word) {
            const lw = String(word || '').toLowerCase();
            if (!lw) return;
            _spellCache.forEach(function (hits, key) {
                if (hits.some(h => String(h.word).toLowerCase() === lw))
                    _spellCache.set(key, hits.filter(h => String(h.word).toLowerCase() !== lw));
            });
            _spellWords.forEach(function (hits, w) {
                const flagged = function (h) { return w.substr(h.start, h.len).toLowerCase() === lw; };
                if (hits.some(flagged)) _spellWords.set(w, hits.filter(function (h) { return !flagged(h); }));
            });
            _spellSuggs.delete(word);
        }
        window.spellForget = spellForget;

        /** Preview's blocks on screen, with their text. */
        function previewSpellItems() {
            const items = [];
            if (!editor) return items;
            const rect = mainContainer
                ? mainContainer.getBoundingClientRect()
                : { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth };
            for (const child of editor.children) {
                if (!child.classList || !child.classList.contains('block')) continue;
                if (child.querySelector('pre')) continue;          // a code fence: not prose
                const cr = child.getBoundingClientRect();
                if (cr.bottom <= rect.top || cr.top >= rect.bottom) continue;
                // Sideways too: in 2-Col every mounted page sits in the same vertical band,
                // so the vertical test alone took all of them -- 87,000 characters of a
                // README in one pass, which froze the app (2026-09-27).
                if (cr.right <= rect.left || cr.left >= rect.right) continue;
                const text = blockPlainText(child);
                if (text.trim()) items.push({ el: child, text: text });
            }
            return items;
        }

        /** Underline what is known about these blocks; unknown ones stay clean until answered. */
        function paintPreviewSpelling(items) {
            const ranges = [], words = [];
            for (const it of items) {
                const hits = spellCached(it.text);
                if (!hits) continue;
                for (const h of hits) {
                    const r = rangeForPlainOffset(it.el, h.start, h.len);
                    if (!r) continue;
                    // Inline code (`.epub`) is not prose: a file name or identifier there
                    // is spelled as it must be.
                    const sc = r.startContainer.parentElement;
                    if (sc && sc.closest('code, kbd, samp')) continue;
                    ranges.push(r); words.push(h.word);
                }
            }
            _spellHits = words;
            try {
                if (!window.CSS || !CSS.highlights || typeof Highlight === 'undefined') return;
                if (ranges.length) CSS.highlights.set('typozen-spell', new Highlight(...ranges));
                else CSS.highlights.delete('typozen-spell');
            } catch (e) {}
        }

        function runSpellCheckNow() {
            _spellTimer = null;
            if (!spellingEnabledHere() || state.mode === 'source') { clearSpellHighlights(); return; }
            const items = previewSpellItems();
            if (!items.length) { clearSpellHighlights(); return; }
            paintPreviewSpelling(items);                         // what is already known, now
            const missing = items.filter(i => spellCached(i.text) === undefined).length;
            if (!missing) return;                                // nothing new on screen
            spellCheckTexts(items.map(i => i.text), function () {
                if (state.mode === 'source') return;
                // The screen may have moved while the host answered: paint what is there now.
                const now = previewSpellItems();
                paintPreviewSpelling(now);
                const still = now.filter(i => spellCached(i.text) === undefined).length;
                if (still && still < missing) scheduleSpellCheck();   // a capped answer: the rest
            });
        }

        /** Whether this word is underlined on screen now, in whichever view is showing. */
        function isUnderlinedWord(word) {
            const lw = String(word || '').toLowerCase();
            if (!lw) return false;
            const words = state.mode === 'source' ? (window._cmSpellWords || []) : _spellHits;
            return words.some(w => String(w).toLowerCase() === lw);
        }

        /**
         * The popover's spelling row for a selected word: its suggestions -- asked of the
         * host the first time this word is selected -- then Ignore and Add to dictionary.
         *
         * Any word the user selects is asked about, underlined or not (Ed, 2026-09-27):
         * correction on request, not detection. It is how spelling works in a code file,
         * which is never scanned, and it catches a word the scan has not reached. One word
         * costs the host next to nothing, where a scan of code cost seconds. The host
         * suggests nothing for a correctly spelled word, so the row stays hidden then.
         * Not in Reader or a book: there is nothing to replace there.
         */
        function fillSpellSuggestions(word) {
            const box = document.getElementById('selPopSpell');
            if (!box) return;
            box.innerHTML = '';
            const editable = state.mode !== 'reader'
                && !(DocumentModel.kind === 'epub');
            if (!word || !editable) { box.hidden = true; return; }
            const list = _spellSuggs.get(word);
            if (!list) {
                box.hidden = true;
                try { postMsg('spell_suggest:' + word); } catch (e) {}   // applySpellSuggestions fills it
                return;
            }
            // Not underlined and nothing suggested: spelled correctly, as far as Windows knows.
            if (!list.length && !isUnderlinedWord(word)) { box.hidden = true; return; }
            list.slice(0, 5).forEach(function (s) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'selpop-btn selpop-btn-primary';
                b.textContent = s;
                b.setAttribute('data-spell-fix', s);
                b.title = 'Replace with ' + s;
                box.appendChild(b);
            });
            const ign = document.createElement('button');
            ign.type = 'button';
            ign.className = 'selpop-btn';
            ign.textContent = 'Ignore';
            ign.setAttribute('data-spell-ignore', '1');
            box.appendChild(ign);
            const add = document.createElement('button');
            add.type = 'button';
            add.className = 'selpop-btn';
            add.textContent = 'Add to dictionary';
            add.setAttribute('data-spell-add', '1');
            box.appendChild(add);
            box.hidden = false;
        }

        /** The host's suggestions for one word (spell_suggestions:word<TAB>a|b|c). */
        window.applySpellSuggestions = function (payload) {
            const raw = String(payload == null ? '' : payload);
            const tab = raw.indexOf('\t');
            const word = tab < 0 ? raw : raw.slice(0, tab);
            _spellSuggs.set(word, tab < 0 ? [] : raw.slice(tab + 1).split('|').filter(Boolean));
            const pop = document.getElementById('selPop');
            if (pop && !pop.hidden && _selPopWord === word) fillSpellSuggestions(word);
        };

        function applySpellFix(replacement) {
            const word = _selPopWord || '';
            if (!replacement || !word) return;
            hideSelPop();
            // The row was built for one word. Reading used to move the selection
            // onto a later paragraph before the click landed, and the replacement
            // then deleted that whole stretch. A selection that is no longer the
            // word is left alone.
            const sameWord = function (text) {
                const tw = String(text || '').match(/(\s+)$/);
                const core = tw ? String(text).slice(0, String(text).length - tw[1].length) : String(text || '');
                return core === word;
            };
            // A double-click selects the space after the word too: it stays.
            const selected = currentSelectionText();
            if (!sameWord(selected)) return;
            const put = replacement + /\s*$/.exec(selected)[0];
            if (state.mode === 'source') sourceEdit(sourceEditor.selectionStart, sourceEditor.selectionEnd, put);
            else editInPlace(getAncestorBlock(window.getSelection().anchorNode), function () { document.execCommand('insertText', false, put); });
            scheduleSpellCheck();
        }

        (function wireSpellPop() {
            const box = document.getElementById('selPopSpell');
            if (!box || box.__tzWired) return;
            box.__tzWired = true;
            box.addEventListener('mousedown', function (e) { e.preventDefault(); });
            box.addEventListener('click', function (e) {
                const t = e.target;
                if (!t || !t.getAttribute) return;
                const fix = t.getAttribute('data-spell-fix');
                if (fix) { applySpellFix(fix); return; }
                if (t.getAttribute('data-spell-ignore') && _selPopWord) {
                    try { postMsg('spell_ignore:' + _selPopWord); } catch (err) {}
                    spellForget(_selPopWord);
                    hideSelPop();
                    scheduleSpellCheck();
                    return;
                }
                if (t.getAttribute('data-spell-add') && _selPopWord) {
                    try { postMsg('spell_add:' + _selPopWord); } catch (err2) {}
                    spellForget(_selPopWord);
                    hideSelPop();
                    scheduleSpellCheck();
                }
            });
        })();
