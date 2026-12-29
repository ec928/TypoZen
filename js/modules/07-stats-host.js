// TypoZen module: 07-stats-host.js
// Lines 12339-12720 of the former monolith. Classic script; shares page globals.
// Load order is fixed -- see js/modules/load-order.json and TypoZen_Template.html.

        // --- STATS & OUTLINE UPDATE ---
        //
        // Serializing the whole document is O(number of blocks) and was happening on
        // EVERY keystroke — twice, because getCaretLineNumber re-serialized to count
        // lines. On a 3000-line document that measured ~19 ms per keypress, past the
        // frame budget, and it grows linearly with the file.
        //
        // updateStats() is now a debouncer; updateStatsNow() does the work. Counters and
        // the dirty marker lag typing by up to STATS_DEBOUNCE_MS, which is invisible, and
        // during continuous typing STATS_MAX_STALE_MS still forces a refresh so the word
        // count never freezes. Anything that needs an immediate, accurate reading calls
        // updateStatsNow() directly; the host's close path does not rely on this at all
        // (see getDocumentStateTagged).
        const STATS_DEBOUNCE_MS = 150;
        const STATS_MAX_STALE_MS = 700;
        let _statsTimer = null;
        let _statsLastRun = 0;
        let _contentCache = null; // last serialize, invalidated by the next edit

        /** Plain text of the current selection (source or preview). Empty if collapsed. */
        function getSelectionPlainForStats() {
            if (state.mode === 'source' && sourceEditor) {
                const a = sourceEditor.selectionStart | 0;
                const b = sourceEditor.selectionEnd | 0;
                if (a === b) return '';
                return sourceEditor.value.slice(Math.min(a, b), Math.max(a, b));
            }
            return selectionToPlainText() || '';
        }

        function countWordsForStats(text) {
            const textOnly = String(text == null ? '' : text)
                .replace(/[`*_~#>[\]()|-]/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
            return textOnly ? textOnly.split(' ').filter(Boolean).length : 0;
        }

        /**
         * @param {boolean} [invalidateContent=true] When false (selection-only), reuse
         *   the last serialize so selection word counts stay cheap.
         */
        let _lastTypingPing = 0;
        function updateStats(invalidateContent) {
            if (invalidateContent !== false) _contentCache = null;
            const now = Date.now();
            // Let the host know writing is happening, so "hide while typing" can react.
            // Edge-triggered at most once a second — it only needs to know that you began.
            // Only when the document was actually edited.
            //
            // The host treats this ping as "the user is editing" and marks whichever tab it
            // thinks is active as unsaved. updateStats() runs on programmatic changes too --
            // loading a book is one -- so opening a book from a Markdown tab left that tab
            // dirty, and closing offered to save the book's text over a file nobody had
            // touched. An `input` event on the editor is the only thing that means editing;
            // replacing the document's HTML does not raise one.
            // On window, not a module-scoped let: the listener that sets it lives in an
            // earlier module than this one, and a script-scoped binding across two classic
            // scripts is an ordering question nobody should have to think about.
            const edited = (now - (window.__tzLastUserEditAt || 0)) < 1500;
            if (edited && now - _lastTypingPing > 1000) {
                _lastTypingPing = now;
                postAboutDocument('typing');
            }
            if (now - _statsLastRun >= STATS_MAX_STALE_MS) {
                if (_statsTimer) { clearTimeout(_statsTimer); _statsTimer = null; }
                updateStatsNow();
                return;
            }
            if (_statsTimer) clearTimeout(_statsTimer);
            _statsTimer = setTimeout(function () {
                _statsTimer = null;
                updateStatsNow();
            }, STATS_DEBOUNCE_MS);
        }

        /**
         * @param {{forceCaretLine?:number}} [opts] forceCaretLine: after mode-switch restore,
         *   post this Ln even if the DOM selection has not settled yet.
         */
        let _statsCounted = null;
        function updateStatsNow(opts) {
            if (_statsTimer) { clearTimeout(_statsTimer); _statsTimer = null; }
            _statsLastRun = Date.now();

            // A PDF on screen: count its text, and report the page where the line would go.
            if (window.tzPdfActive && typeof window.tzPdfStats === 'function') {
                const p = window.tzPdfStats();
                if (p) {
                    const rt = !p.words ? 0 : Math.max(1, Math.ceil(p.words / 200));
                    postAboutDocument(`stats:${p.words == null ? '' : p.words},${p.chars},${rt},false,${p.pages},${p.page},0,0,pdf`);
                    return;
                }
            }

            // Pure read: this runs on a timer and must never disturb the caret.
            // Source mode: always prefer the live textarea — a stale _contentCache from
            // Preview/open can be far shorter and clamp Ln 16 → Ln 11 (poisoning sticky).
            let content = _contentCache;
            if (state.mode === 'source' && sourceEditor) {
                content = sourceEditor.value || '';
                _contentCache = content;
            } else if (content == null) {
                // Prefer model join over DOM walk (same markdown for normal Preview docs).
                flushActiveBlockToRaw();
                if (DocumentModel.kind !== 'epub'
                    && DocumentModel.blocks && DocumentModel.blocks.length) {
                    content = DocumentModel.toMarkdown();
                } else {
                    content = getMarkdownContent();
                }
                _contentCache = content;
            }
            const chars = content.length;
            // Large docs: skip expensive full-document word tokenization on every stats pass.
            // Approx words ≈ non-space runs via a lighter path; exact enough for the status bar.
            let words;
            let lines;
            // Counted already, a slice at a time, by whoever built this text (a book's idle
            // text build, 06-render-epub.js) -- by the same rule as the large-document count
            // below, so the figure is identical; only the one-pass scan of megabytes is saved.
            // Counted already by the last pass, too, when only the cursor or the view has moved.
            const pre = opts && opts.precount, last = _statsCounted;
            if (last && last.content === content) {
                words = last.words;
                lines = last.lines;
            } else if (pre && pre.chars === chars && chars >= LARGE_DOC_CHARS) {
                words = pre.words;
                lines = chars === 0 ? 1 : pre.lines;
            } else if (chars >= LARGE_DOC_CHARS) {
                let wc = 0;
                let inWord = false;
                let lc = 1;
                for (let i = 0; i < chars; i++) {
                    const ch = content.charCodeAt(i);
                    if (ch === 10) { lc++; inWord = false; continue; }
                    if (ch === 13) continue;
                    const space = ch === 32 || ch === 9;
                    if (space) inWord = false;
                    else if (!inWord) { inWord = true; wc++; }
                }
                words = wc;
                lines = chars === 0 ? 1 : lc;
            } else {
                words = countWordsForStats(content);
                lines = content.length === 0 ? 1 : content.split(/\r?\n/).length;
            }
            _statsCounted = { content: content, words: words, lines: lines };
            let caretLine = 1;
            const forced = (opts && opts.forceCaretLine >= 1) ? (opts.forceCaretLine | 0) : 0;
            if (forced >= 1) {
                // Mode-switch restore: never clamp sticky down against a stale short total.
                caretLine = forced;
                if (lines < caretLine) lines = caretLine;
            } else {
                caretLine = getCaretLineNumber(content, lines);
                if (caretLine < 1) caretLine = 1;
                if (caretLine > lines) caretLine = lines;
                // After search/mark jump, focus often sits on the sidebar. getCaretLineNumber
                // then returns 1 and the status bar lied (Ln 1 while sticky was mid-doc).
                {
                    const sticky = (_stickyLineCache | 0);
                    if (caretLine <= 1 && sticky > 12) {
                        const ae = document.activeElement;
                        const inEd = !!(editor && ae
                            && (ae === editor || editor.contains(ae)));
                        const inSrc = !!(sourceEditor
                            && isSourceNode(ae));
                        if (!inEd && !inSrc) caretLine = Math.min(sticky, lines);
                    }
                }
            }
            _lastCaretLine = caretLine;
            // Only refresh sticky cache while the user is still focused in the editor.
            // After WPF steals focus, getCaretLineNumber may return 1 — must not overwrite cache.
            // Also skip when forceCaretLine is set (restore already set cache).
            if (forced >= 1) {
                rememberStickyLine(caretLine);
            } else if (state.mode === 'source' && isSourceFocused()) {
                const pos = sourceEditor ? (sourceEditor.selectionStart | 0) : 0;
                if (!isPoisonedSourceLineOne(caretLine, pos)) {
                    rememberStickyLine(caretLine);
                }
            } else if (state.mode !== 'source' && editor
                && (document.activeElement === editor || editor.contains(document.activeElement))) {
                if (!((caretLine | 0) <= 1 && (_stickyLineCache | 0) > 1)) {
                    rememberStickyLine(caretLine);
                }
            }
            const readTime = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
            // A book is read-only, so it is never dirty. Without this every book opened
            // showing "Unsaved", inviting a save of something that cannot be edited.
            const isDirty = (DocumentModel.kind === 'epub')
                ? false
                : (content !== state.lastSavedContent);

            // Selection counts (status bar shows "N / total" when non-empty)
            const selText = getSelectionPlainForStats();
            const selWords = selText ? countWordsForStats(selText) : 0;
            const selChars = selText ? selText.length : 0;

            // words, chars, readTime, isDirty, totalLines, caretLine [, selWords, selChars]
            postAboutDocument(`stats:${words},${chars},${readTime},${isDirty},${lines},${caretLine},${selWords},${selChars}`);
            noteRecoveryCopy(content, isDirty);
            // Prefs only after a real edit. Stats also runs on selection/navigation;
            // scheduling save_prefs there rewrote settings.json on every page turn. Theme/mode/margin/search already call
            // scheduleSavePreferences on their own paths.
            const editedRecently = (Date.now() - (window.__tzLastUserEditAt || 0)) < 2000;
            if (editedRecently && chars < LARGE_DOC_CHARS) scheduleSavePreferences();
            // Keep outline fresh after edits (cheap enough for typical docs)
            if (!isRestoring && state.mode === 'wysiwyg') {
                if (!updateStats._outlineTimer) {
                    updateStats._outlineTimer = setTimeout(() => {
                        updateStats._outlineTimer = null;
                        updateOutlineIfHeadingsChanged();
                    }, 250);
                }
            }
            // Chapter label for continuous scroll (paginated path updates via page indicator).
            if (!isPaginatedLayout()) postChapterLabel();
        }

        // --- Crash recovery (host side: TypoZen_Recovery.cs) ---
        // The host keeps a copy of unsaved text in case the app dies. It costs typing nothing:
        // the text is the one updateStatsNow has just put together for the word count, handed
        // over once typing pauses. Never pulled by the host -- a pull takes seconds per
        // megabyte, a posted message does not.
        const RECOVERY_IDLE_MS = 2000;
        const RECOVERY_MAX_WAIT_MS = 30000;      // typing that never pauses is still copied
        const RECOVERY_LARGE_CHARS = 2000000;    // past this, wait longer between copies
        const RECOVERY_LARGE_IDLE_MS = 10000;
        const RECOVERY_CLEAN_MS = 500;           // a load says "clean" just before "unsaved"
        let _recoveryTimer = null;
        let _recoveryPending = null;   // unsaved text waiting to be sent
        let _recoverySince = 0;        // when the oldest unsent change was made
        let _recoverySent = null;      // the unsaved text the host has
        let _recoverySaidClean = false;

        /** A document is being put on the page: nothing noted so far is about this one. */
        function recoveryDocumentLoaded() {
            if (_recoveryTimer) { clearTimeout(_recoveryTimer); _recoveryTimer = null; }
            _recoveryPending = _recoverySent = null;
            _recoverySaidClean = false;
        }

        function noteRecoveryCopy(content, dirty) {
            const arm = function (ms, fn) {
                if (_recoveryTimer) clearTimeout(_recoveryTimer);
                _recoveryTimer = setTimeout(function () { _recoveryTimer = null; fn(); }, ms);
            };
            if (!dirty) {
                _recoveryPending = _recoverySent = null;
                if (_recoverySaidClean) return;
                _recoverySaidClean = true;
                arm(RECOVERY_CLEAN_MS, function () { postAboutDocument('recovery_clean'); });
                return;
            }
            _recoverySaidClean = false;
            if (content === _recoverySent) {     // nothing new: a caret move, or typed and undone
                if (_recoveryTimer) { clearTimeout(_recoveryTimer); _recoveryTimer = null; }
                _recoveryPending = null;
                return;
            }
            if (content === _recoveryPending) return;
            const now = Date.now();
            if (_recoveryPending == null) _recoverySince = now;
            _recoveryPending = content;
            const idle = content.length > RECOVERY_LARGE_CHARS ? RECOVERY_LARGE_IDLE_MS : RECOVERY_IDLE_MS;
            arm(Math.max(0, Math.min(idle, _recoverySince + RECOVERY_MAX_WAIT_MS - now)), function () {
                _recoverySent = _recoveryPending;
                _recoveryPending = null;
                postAboutDocument('recovery_text:' + _recoverySent);
            });
        }

        /**
         * Authoritative document state for the host: "1" or "0" for dirty, then the
         * markdown. The host's save-on-close path reads this instead of trusting the
         * debounced stats message, so a keystroke made in the last few milliseconds
         * before closing can never be mistaken for a clean buffer.
         */
        /**
         * Dirty bit only — no full document body. Used on tab leave so a false host
         * dirty (or Source compare) does not force a multi‑MB bridge pull.
         * Fail closed ('1') if anything is unclear.
         */
        function getDocumentDirtyFlag() {
            try {
                if (DocumentModel.kind === 'epub') return '0';
                const text = documentTextNow();
                // Edited, taken, and undone since: as saved, but the window still has the edited text.
                return text === state.lastSavedContent && text === _hostText ? '0' : '1';
            } catch (e) { window.tzLogException('is it edited', e);
                return '1';
            }
        }

        /** The text the window has: what it sent, or last took. A save writes that, whatever has been typed since. */
        let _hostText = '';

        function documentTextNow() {
            // Always flush active before host pull (Save / close / tab leave).
            // Prefer model join when possible (faster than full DOM serialize).
            flushActiveBlockToRaw();
            if (state.mode === 'source' && sourceEditor) return sourceEditor.value || '';
            return DocumentModel.kind !== 'epub' && DocumentModel.blocks && DocumentModel.blocks.length
                ? DocumentModel.toMarkdown() : getMarkdownContent();
        }

        function getDocumentStateTagged() {
            // It is being saved or left: the marks as they are now. Source reads its text into lines again as it is typed.
            if (state.mode === 'source') { invalidateMarkCaches(); resolveMarksAfterDocumentLoad(); }
            if (_marksDue) settleMarks();
            const content = documentTextNow();
            _contentCache = _hostText = content;
            // Books are read-only: never report dirty. Comparing to lastSavedContent used
            // to flip dirty on every tab leave and the close dialog offered to "save" an .epub.
            if (DocumentModel.kind === 'epub') {
                return '0' + content;
            }
            return (content !== state.lastSavedContent ? '1' : '0') + content;
        }

        // --- Host sync for large documents ---
        // Returning multi‑MB strings through one ExecuteScriptAsync often times out or
        // fails (JSON-encode + COM). Serialize once into a JS cache; the host pulls
        // fixed-size chunks, then releases the cache.
        let _hostDocCache = null;
        let _hostDocDirty = '0';

        /** @returns {"0"|"1"}:length  dirty flag + character length of the cached body */
        function prepareDocumentStateForHost() {
            const content = getMarkdownContent({ flushActive: true });
            _contentCache = _hostText = _hostDocCache = content;
            if (DocumentModel.kind === 'epub') {
                _hostDocDirty = '0';
            } else {
                _hostDocDirty = (content !== state.lastSavedContent) ? '1' : '0';
            }
            return _hostDocDirty + ':' + String(content.length);
        }

        function getDocumentStateChunk(offset, length) {
            if (_hostDocCache == null) return '';
            offset = offset | 0;
            length = length | 0;
            if (offset < 0) offset = 0;
            if (length < 0) length = 0;
            return _hostDocCache.substring(offset, offset + length);
        }

        function releaseDocumentStateForHost() {
            _hostDocCache = null;
        }

        /**
         * Turn editing on or off, and refuse to turn it on for a book.
         *
         * A book's blocks are the publisher's HTML. There is no Markdown behind them to
         * edit, and a contenteditable would let the browser rewrite that markup on any
         * keystroke -- so read-only is not a policy here, it is what the document is. Every
         * route into editing goes through this rather than setting the attribute directly,
         * because the three that existed were each reached by a different path and guarding
         * them one at a time is how one gets missed.
         */
        function setEditorEditable(on) {
            if (!editor) return;
            const allowed = on && !(DocumentModel.kind === 'epub');
            editor.setAttribute('contenteditable', allowed ? 'true' : 'false');
            editor.classList.toggle('reader-mode', !allowed);
            // A book, specifically -- which is not the same as "not editable". Preview on a
            // Markdown file is also read-only, and a source setting like Word Wrap still
            // means something there because the file has real line breaks behind it. A book
            // has none, so an unwrapped one is one endless line and nothing else.
            // Toggled here because this is the single funnel every editability change goes
            // through, so it cannot be left set when a Markdown file replaces a book in the
            // same tab.
            editor.classList.toggle('book-mode',
                DocumentModel.kind === 'epub');
        }

        // Outline/TOC entries for the status-bar chapter label, rebuilt with the outline.
        // Sorted by block index; the "current chapter" is the last entry at or before the
        // reading position. Empty when the document has no headings/TOC.
        let _chapterEntries = [];
        let _lastChapterPosted = null;
        let _lastChapterBiPosted = null;
        /** Block index of the chapter currently shown in the status bar (for click-to-jump). */
        let _currentChapterBi = -1;

        /**
         * Show a model block, using whatever path the current layout already uses.
         *
         * Lifted out of the outline click so an in-document #anchor can arrive at a
         * heading the same way clicking it in the outline does, rather than growing a
         * third bespoke way of getting somewhere.
         */
        // Which heading is "current" (outline mark, status-bar chapter), in a document:
        //   1. after a jump to a heading, that heading, until the reader scrolls, pages,
        //      clicks in the text or presses a key;
        //   2. else the heading of the part of the file the caret is in, if the caret is on screen;
        //   3. else the top of the view, as before.
        // Only 3 existed, and after a jump the top of the view is the end of the part above
        // (a page spread can start two parts back): clicking "Section 85" marked Section 84
        // (Ed, 2026-11-23).
        let _jumpedHeadingBi = -1;
        (function clearJumpedHeadingOnMove() {
            const clear = function () { _jumpedHeadingBi = -1; };
            const mc = document.getElementById('main-container');
            if (mc) { mc.addEventListener('wheel', clear, { passive: true, capture: true }); mc.addEventListener('mousedown', clear, true); }
            document.addEventListener('keydown', function (e) {
                if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
                clear();
            }, true);
        })();
        function jumpToModelBlock(idx) {
                    _jumpedHeadingBi = idx | 0;
                    try {
                        captureReturnJump();
                        goToReadingBlock(idx);
                        if (DocumentModel.kind === 'epub') return;

                        // Flash the target once it is on screen, whichever path got it there.
                        laterHere(function () {
                            const el = lineOnPage(idx);
                            if (!el) return;
                            // The flash goes through the same door as everything else, so
                            // it cannot leave a second block shaded when it fires after a
                            // search reveal has already chosen one.
                            setFocusedBlock(el);
                            setTimeout(function () {
                                el.classList.remove('focused');
                            }, 1200);
                        }, 120);
                    } catch (e2) {
                        window.tzLogException('outline click', e2);
                    }
                        }

        /**
         * Follow a same-document #anchor to the heading it names.
         *
         * Slugs are matched the way Markdown renderers make them -- lowercased, spaces to
         * hyphens, punctuation dropped -- against the headings already collected for the
         * outline, so there is one list of headings and not a second index to fall out of
         * step with it. Returns false when nothing matches, and the caller leaves the link
         * alone rather than jumping somewhere arbitrary.
         */
        function goToHeadingAnchor(hash) {
            const want = tzDecodeUrl(String(hash || '').replace(/^#/, '')).trim().toLowerCase();
            if (!want) return false;
            // The slug rule Markdown renderers use: lower-case, drop punctuation, and turn
            // EACH remaining space into its own hyphen.
            //
            // Two details are load-bearing and were both wrong first time round.
            // \w is ASCII, so every non-Latin heading -- CJK, Greek, Cyrillic, and any
            // accented word reduced to nothing -- slugged to the empty string, and empty
            // matched empty: in a document headed 日本語 and Ελλάδα, a link to the second
            // jumped to the first, confidently and wrongly. \p{L}\p{N} keeps letters in
            // every script instead. And collapsing runs of whitespace merged the two
            // hyphens that removing punctuation leaves behind, so "Look & feel" became
            // look-feel here and look--feel everywhere else, and a link copied from
            // anywhere else did not match.
            const slug = function (t) {
                return String(t || '').trim().toLowerCase()
                    .replace(/[^\p{L}\p{N}_\s-]/gu, '')
                    .replace(/\s/g, '-');
            };
            const target = slug(want);
            // Nothing left to match on. Better to go nowhere than to land on whichever
            // heading happens to slug the same way.
            if (!target) return false;
            const list = _chapterEntries || [];
            for (let i = 0; i < list.length; i++) {
                if (slug(list[i].title) === target) {
                    jumpToModelBlock(list[i].bi);
                    return true;
                }
            }
            return false;
        }

        // The outline follows the reader only when the reader moves into another heading's
        // part of the file (or the tab is opened). It used to scroll the current entry back
        // into view after every stats pass -- every caret move, scroll or edit -- so a reader
        // who scrolled the outline to a distant heading had it pulled back before they could
        // click it: only nearby headings could be reached (Ed, 2026-11-23, long file).
        let _outlineFollowedBi = -1;
        let _outlineFollowedLine = -1;
        let _outlineDirty = false;

        function isOutlinePaneVisible() {
            if (!sidebar || sidebar.classList.contains('collapsed')) return false;
            const pane = document.getElementById('tab-outline');
            return !!(pane && pane.classList.contains('active'));
        }

        function flushOutlineIfDirty() {
            if (_outlineDirty && isOutlinePaneVisible()) updateOutline();
        }

        function setSidebarCollapsed(collapsed) {
            if (!sidebar) return;
            sidebar.classList.toggle('collapsed', !!collapsed);
            if (!collapsed) flushOutlineIfDirty();
        }

        window.syncOutlineSelection = function(forceScroll, fromScroll) {
            if (!outlineList || !outlineList.offsetParent) return; // Not visible
            let targetEl = null;
            let moved = false;

            if (state.mode === 'source') {
                const curLine = (fromScroll && sourceEditor && sourceEditor.topLine
                    ? sourceEditor.topLine()
                    : (_lastCaretLine > 0 ? _lastCaretLine : (sourceEditor && sourceEditor.topLine ? sourceEditor.topLine() : 1))) | 0;
                const items = outlineList.querySelectorAll('.outline-item[data-line]');
                let targetLine = -1;
                for (let i = 0; i < items.length; i++) {
                    const ln = parseInt(items[i].getAttribute('data-line'), 10);
                    if (ln <= curLine) { targetEl = items[i]; targetLine = ln; }
                    else break;
                }
                if (!targetEl && items.length) { targetEl = items[0]; targetLine = parseInt(items[0].getAttribute('data-line'), 10); }
                if (!targetEl) return;
                moved = targetLine !== _outlineFollowedLine;
                _outlineFollowedLine = targetLine;
                for (let i = 0; i < items.length; i++) {
                    items[i].classList.toggle('active', items[i] === targetEl);
                }
            } else {
                let targetBi = -1;
                if (typeof _currentChapterBi === 'number') targetBi = _currentChapterBi;
                if (targetBi < 0) return;
                moved = targetBi !== _outlineFollowedBi;
                _outlineFollowedBi = targetBi;

                const items = outlineList.querySelectorAll('.outline-item[data-bi]');
                for (let i = 0; i < items.length; i++) {
                    const el = items[i];
                    const bi = parseInt(el.getAttribute('data-bi'), 10);
                    if (bi === targetBi) {
                        targetEl = el;
                        if (!el.classList.contains('active')) el.classList.add('active');
                    } else {
                        if (el.classList.contains('active')) el.classList.remove('active');
                    }
                }
            }

            if (targetEl) {
                const listRect = outlineList.getBoundingClientRect();
                const elRect = targetEl.getBoundingClientRect();
                if (forceScroll || (moved && (elRect.top < listRect.top || elRect.bottom > listRect.bottom))) {
                    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }
        };

        /**
         * What the Markdown outline is built from: every heading block's index and text.
         * null where there is no cheap answer (Source, a PDF, a book, no model), which
         * means "always rebuild" -- the behaviour before this existed.
         */
        let _outlineSig = null;
        function outlineSignature() {
            if (window.tzPdfActive || state.mode === 'source') return null;
            if (DocumentModel.kind === 'epub'
                || !DocumentModel.blocks || !DocumentModel.blocks.length) return null;
            const b = DocumentModel.blocks;
            const parts = [];
            for (let i = 0; i < b.length; i++) {
                const r = b[i] && b[i].raw;
                if (r && r.charCodeAt(0) === 35 && /^#{1,6}\s/.test(r)) parts.push(i + '\u0001' + r);
            }
            return parts.join('\u0002');
        }

        /**
         * The stats pass's outline refresh. It ran after every edit, caret move and scroll
         * and rebuilt the whole sidebar list each time, although only a heading changing can
         * change it. Every other caller still rebuilds unconditionally through
         * updateOutline(), which records what it built, so a mode switch or a load can never
         * leave this comparing against an outline that is no longer on screen.
         */
        function updateOutlineIfHeadingsChanged() {
            const sig = outlineSignature();
            if (sig !== null && sig === _outlineSig) {
                postChapterLabel();
                return;
            }
            updateOutline();
        }

        function sourceOutlineKind() {
            const ext = String((state && state.docExt) || '').toLowerCase();
            if (!ext) return 'markdown';
            const lang = window.CODE_LANGUAGES ? window.CODE_LANGUAGES[ext] : null;
            if (lang === 'xml') return 'markup';
            if (lang === 'json') return 'json';
            if (lang === 'clike') return 'code';
            if (/^(py|pyw)$/.test(ext)) return 'python';
            if (/^(ps1|psm1|psd1|sh|bash|zsh)$/.test(ext)) return 'script';
            if (/^(rb|scss|less)$/.test(ext)) return 'code';
            return 'markdown';
        }

        function indentLevel(lineStr) {
            let cols = 0;
            for (let k = 0; k < lineStr.length; k++) {
                const ch = lineStr.charCodeAt(k);
                if (ch === 32) cols++;
                else if (ch === 9) cols += 4;
                else break;
            }
            return Math.max(1, Math.min(6, Math.floor(cols / 4) + 1));
        }

        // A rebuild empties the list, which put its scroll back at the top: keep where the reader
        // had scrolled it (a heading edited while they were looking further down).
        function updateOutline() {
            if (!outlineList) return;
            // Source mode has no status-bar chapter label, so defer scanning and DOM work
            // while the Outline pane is collapsed or hidden behind Search/Marks.
            if (state.mode === 'source' && !isOutlinePaneVisible()) {
                _outlineDirty = true;
                _outlineSig = null;
                return;
            }
            _outlineDirty = false;
            const keepTop = outlineList.scrollTop;
            try { buildOutline(); } finally {
                if (keepTop > 0 && outlineList.scrollTop !== keepTop) outlineList.scrollTop = keepTop;
            }
        }

        const SOURCE_FN_RULES = {
            python: [/^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/],
            script: [
                /^\s*(?:function|filter)\s+([A-Za-z_][A-Za-z0-9_:-]*)/i,
                /^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*\(\s*\)\s*\{/
            ],
            code: [
                /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/,
                /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)/,
                /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)\s*\(/,
                /^\s*(?:public\s+|private\s+|protected\s+|internal\s+|override\s+|suspend\s+)*fun\s+([A-Za-z0-9_]+)/,
                /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s+)?(?:function|\([^)]*\)\s*=>)/
            ]
        };

        function matchSourceSymbol(lineStr, trimmed, kind) {
            let m = null;
            if (kind === 'markup') {
                if (trimmed.startsWith('<!--')) return null;
                if ((m = lineStr.match(/^\s*<([A-Za-z][A-Za-z0-9_.:-]*)\b[^>]*(?:x:Name|Name|id)="([^"]+)"/i)))
                    return { title: '<' + m[1] + '> ' + m[2], level: indentLevel(lineStr) };
                if ((m = lineStr.match(/^\s*<(Window|Page|UserControl|Grid|StackPanel|DockPanel|WrapPanel|ScrollViewer|Canvas|ListView|TreeView|TabControl|Menu|section|article|main|header|footer|nav)\b/i)))
                    return { title: '<' + m[1] + '>', level: indentLevel(lineStr) };
                return null;
            }
            if (kind === 'json') {
                if ((m = lineStr.match(/^\s*"([^"]+)"\s*:\s*[\{\[]/))) {
                    const lvl = indentLevel(lineStr);
                    return lvl <= 2 ? { title: m[1], level: lvl } : null;
                }
                return null;
            }
            if (trimmed.startsWith('#') || (kind === 'code' && (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*'))))
                return null;
            if (kind === 'code') {
                if ((m = lineStr.match(/^\s*(?:public\s+|private\s+|protected\s+|internal\s+|export\s+|default\s+|abstract\s+|sealed\s+|static\s+|partial\s+|pub(?:\([^)]*\))?\s+)*(class|struct|interface|enum|record|namespace|trait|impl|mod)\s+([A-Za-z0-9_.<>]+)/)))
                    return { title: m[1] + ' ' + m[2], level: indentLevel(lineStr) };
            } else if ((m = lineStr.match(/^\s*class\s+([A-Za-z_][A-Za-z0-9_-]*)/i))) {
                return { title: 'class ' + m[1], level: indentLevel(lineStr) };
            }
            const fnRules = SOURCE_FN_RULES[kind];
            if (fnRules) {
                for (let r = 0; r < fnRules.length; r++) {
                    if ((m = lineStr.match(fnRules[r]))) return { title: m[1] + '()', level: indentLevel(lineStr) };
                }
            }
            if (kind === 'code' && (m = lineStr.match(/^\s*(?:public\s+|private\s+|protected\s+|internal\s+|export\s+|static\s+|async\s+|virtual\s+|override\s+|sealed\s+|partial\s+|readonly\s+|extern\s+|new\s+)*([A-Za-z0-9_<>\[\]\?]+)\s+([A-Za-z0-9_]+)\s*(?:<[^>]+>)?\s*\(/))) {
                const name = m[2], retType = m[1], parenAt = lineStr.indexOf('=');
                if (!(parenAt >= 0 && parenAt < lineStr.indexOf('('))
                    && !/^(if|while|for|foreach|switch|catch|using|lock|typeof|sizeof|nameof)$/.test(name)
                    && !/^(else|return|new|await|throw|yield|case|var|let|const|typeof|delete|in|of)$/.test(retType)) {
                    return { title: name + '()', level: indentLevel(lineStr) };
                }
            }
            return null;
        }

        /** A heading's words as Preview shows them: "## my_file [notes](x) ##" is "my_file notes". */
        function headingTitle(raw) {
            const words = lineParts(raw).body.trim();
            return /[*`_~\[\]\\&]/.test(words) ? shownTextOfLine(raw).trim() || words.replace(TZ_MD_IMAGE, '$1').trim() || words : words;
        }

        function buildOutline() {
            _outlineSig = outlineSignature();
            // A PDF on screen shows its own outline (10-pdf.js).
            if (window.tzPdfActive && typeof window.tzPdfOutline === 'function') {
                _chapterEntries = [];
                window.tzPdfOutline(outlineList);
                return;
            }
            outlineList.innerHTML = '';
            let found = 0;
            _chapterEntries = [];
            const frag = document.createDocumentFragment();

            if (state.mode === 'source' && sourceEditor) {
                _outlineFollowedLine = -1;
                const text = sourceEditor.value || '';
                const lines = text.split(/\r?\n/);
                const kind = sourceOutlineKind();
                const inCode = kind === 'markdown' ? tzFenceLineStates(lines) : [];
                for (let i = 0; i < lines.length; i++) {
                    const lineStr = lines[i];
                    const trimmed = lineStr.trim();
                    if (!trimmed) continue;
                    let entry = null;
                    if (kind === 'markdown') {
                        const m = !inCode[i] ? lineStr.match(/^(#{1,6})\s+(.+)/) : null;
                        if (m) entry = { title: headingTitle(lineStr), level: m[1].length };
                    } else {
                        entry = matchSourceSymbol(lineStr, trimmed, kind);
                    }
                    if (entry) {
                        const line1Based = i + 1;
                        found++;
                        const item = document.createElement('div');
                        item.className = 'outline-item outline-h' + entry.level;
                        item.innerText = entry.title;
                        item.setAttribute('data-line', line1Based);
                        item.onclick = function () {
                            captureReturnJump();
                            _lastCaretLine = line1Based;
                            goToModelBlock(0, { line: line1Based });
                            if (typeof syncOutlineSelection === 'function') syncOutlineSelection(false);
                        };
                        frag.appendChild(item);
                    }
                }
                if (found === 0) {
                    outlineList.innerHTML = '<div class="outline-item" style="opacity:0.5;">No headings yet</div>';
                } else {
                    outlineList.appendChild(frag);
                    if (typeof syncOutlineSelection === 'function') syncOutlineSelection(false);
                }
                return;
            }

            // Prefer DocumentModel so outline works when Preview is virtualized
            // (most blocks are not in the DOM).
            const useModel = DocumentModel.blocks && DocumentModel.blocks.length;
            const count = useModel ? DocumentModel.blocks.length : 0;

            /**
             * Is this block a heading, and if so at what level and with what title?
             *
             * Markdown says so with leading hashes; a book says so with an <h1>..<h6>.
             * Detecting only the first is why converting a book to Markdown broke its
             * outline: 16 of 17 headings in Blindsight came out as a hash on a line of its
             * own, matching nothing.
             */
            function headingOf(raw) {
                const r = raw == null ? '' : String(raw);
                if (DocumentModel.kind === 'epub') {
                    const m = r.match(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/i);
                    if (!m) return null;
                    const title = htmlFragmentToText(m[2]);
                    if (!title) return null;
                    return { level: parseInt(m[1], 10), title: title };
                }
                if (!/^#{1,6}\s/.test(r)) return null;
                return { level: r.match(/^#+/)[0].length, title: headingTitle(r) };
            }

            function addHeading(idx, raw) {
                const h = headingOf(raw);
                if (!h) return;
                addOutlineEntry(idx, h.level, h.title);
            }

            function addOutlineEntry(idx, level, title, link) {
                found++;
                _chapterEntries.push({ bi: idx | 0, title: String(title || '') });
                const item = document.createElement('div');
                item.className = 'outline-item outline-h' + level;
                item.innerText = title;
                item.setAttribute('data-bi', idx | 0);
                item.onclick = function () {
                    const at = link && link.id ? findBookBlockWithId(link.id, link.file) : -1;      // a place inside the chapter
                    jumpToModelBlock(at >= 0 && _bookBlockFile[at] === _bookBlockFile[link.file] ? at : idx);
                };
                frag.appendChild(item);
            }

            // A book's own table of contents wins over anything inferred from its markup.
            // Dune has no <h1>..<h6> at all, so inference gives it an empty outline however
            // clever the inference is.
            const bookToc = (DocumentModel.kind === 'epub'
                && DocumentModel.toc && DocumentModel.toc.length) ? DocumentModel.toc : null;
            if (bookToc) {
                for (let i = 0; i < bookToc.length; i++) {
                    const e = bookToc[i];
                    if (!e || !e.title) continue;
                    addOutlineEntry(e.blockIndex | 0, Math.max(1, Math.min(6, e.level || 1)), e.title, e);
                }
            } else if (useModel) {
                for (let idx = 0; idx < count; idx++) {
                    addHeading(idx, DocumentModel.blocks[idx].raw || '');
                }
            } else if (editor) {
                const blocks = editor.querySelectorAll('.block');
                for (let idx = 0; idx < blocks.length; idx++) {
                    addHeading(idx, blocks[idx].getAttribute('data-raw') || '');
                }
            }

            if (found === 0) {
                outlineList.innerHTML = '<div class="outline-item" style="opacity:0.5;">' + ((DocumentModel.kind === 'epub') ? 'No headings' : 'No headings yet') + '</div>';
            } else {
                outlineList.appendChild(frag);
            }
            postChapterLabel();
        }

        /**
         * Status-bar chapter title for the block currently being read.
         * Posts only when the title changes so page turns do not spam the host.
         */
        function postChapterLabel(atBlock) {
            const list = _chapterEntries;
            // Multi-chapter books track the active unit; single-unit books with their own
            // headings (e.g. continuous .docx) track the heading at the visible block instead
            // of staying pinned to unit.start (0).
            const useBookUnits = _bookUnits && _bookUnits.length > 0
                && (_bookUnits.length > 1 || !(list && list.length > 1));
            let bi = -1;
            // The page first, _readingAnchor only as a fallback -- which is the opposite
            // of what this did, and the reason the status bar could sit on "Section 7 of
            // 140" while the reader was in Section 14.
            //
            // applySpacing already wrote down why, one module over: the anchor "is a
            // memory of where the reader was when the layout last changed under them; it
            // is not refreshed by every page turn, so after a few turns it names a page
            // they left long ago". Jumping to a bookmark sets it, and then scrolling away
            // in a continuous layout never touches it again. Which chapter you are in is
            // a question about this moment, and the DOM is the only thing that knows.
            //
            // The fallback still matters: topLeftModelIndexTwoCol returns -1 while a
            // layout change has left scrollLeft stale, and the remembered anchor is the
            // right answer for exactly that gap.
            // A book names the chapter of the page carrying the label -- the right-hand
            // page in 2-Col -- so the status bar and the label never disagree (Ed,
            // 2026-10-01: Chapter One on the right, "Prologue" in the status bar). Ahead of
            // atBlock: refreshMarkState passes the top of the LEFT page after every turn,
            // and taking it first put the Prologue back a moment after each fix.
            if (useBookUnits) {
                const pos = bookPagePosition();
                if (pos && pos.unit) bi = pos.unit.start;
            }
            if (!(bi >= 0) && atBlock >= 0) bi = atBlock;
            if (!(bi >= 0)) bi = topLineOnScreen();
            if (!(bi >= 0) && typeof _readingAnchor === 'number' && _readingAnchor >= 0) {
                bi = _readingAnchor;
            }
            if (!(bi >= 0)) bi = 0;
            // A document (not a book): the heading jumped to, else the caret's part of the file
            // (see _jumpedHeadingBi above); the top of the view only when neither applies.
            if (!(DocumentModel.kind === 'epub')) {
                if (_jumpedHeadingBi >= 0) bi = _jumpedHeadingBi;
                else {
                    const cb = state.mode === 'source' ? -1 : cursorBlock();
                    if (cb >= 0) bi = cb;
                }
            }

            let title = '';
            let chapterBi = -1;
            // A book: the name of the unit the label describes, which may come from its own
            // heading rather than a contents entry ("Nemesis Games" after "Copyright").
            const unit = useBookUnits ? bookUnitOfBlock(bi) : null;
            if (unit && (unit.label || unit.title)) {
                title = unit.label || unit.title;
                chapterBi = unit.start;
            } else if (list && list.length) {
                for (let i = 0; i < list.length; i++) {
                    if ((list[i].bi | 0) <= bi) {
                        title = list[i].title || '';
                        chapterBi = list[i].bi | 0;
                    } else break;
                }
            }
            _currentChapterBi = chapterBi;
            if (typeof syncOutlineSelection === 'function') syncOutlineSelection();
            const pageText = (typeof currentPageStatusText === 'function') ? currentPageStatusText() : '';
            const fullTitle = pageText ? (title ? title + ' · ' + pageText : pageText) : title;
            if (fullTitle === _lastChapterPosted && chapterBi === _lastChapterBiPosted) return;
            _lastChapterPosted = fullTitle;
            _lastChapterBiPosted = chapterBi;
            // Host: "chapter:<blockIndex>\t<title>" so the status label is clickable.
            postAboutDocument('chapter:' + (chapterBi >= 0 ? chapterBi : -1) + '\t' + fullTitle);
        }

        /**
         * Show one sidebar pane. Matches on data-tab rather than :nth-child so that
         * adding or removing a tab cannot silently mis-target the header (removing the
         * Files tab shifted every nth-child index by one).
         */
        /**
         * Tell the host whether the sidebar is showing, so its toolbar button can be shaded
         * like every other active control. Selection state had only ever been painted
         * inside the Mode pillbox.
         *
         * Only call this for a *user* pin (toggle / Alt+S / restore). Edge-hover open
         * must not post, or the host would treat the temporary reveal as permanent.
         */
        function postSidebarState() {
            if (!sidebar) return;
            // A deliberate post clears the edge-only flag: the host now owns pin state.
            _sidebarEdgeOnly = false;
            postMsg('sidebar_state:' + (sidebar.classList.contains('collapsed') ? '0' : '1'));
        }

        /** The sidebar opened, and kept open, on one of its tabs. */
        function openSidebarOn(tab) {
            if (!sidebar) return;
            setSidebarCollapsed(false);
            postSidebarState();
            switchTab(tab);
        }

        /** Chapter (or heading) covering a block: the last outline entry at or before it. */
        function chapterTitleForBlock(bi) {
            const list = _chapterEntries;
            if (!(bi >= 0) || !list || !list.length) return '';
            let title = '';
            for (let i = 0; i < list.length; i++) {
                if ((list[i].bi | 0) <= bi) title = list[i].title || '';
                else break;
            }
            return title;
        }

        window.switchTab = function(tab, noFocus) {
            if (tab !== 'outline' && tab !== 'search' && tab !== 'marks') tab = 'outline';
            if (tab === 'outline') {
                setTimeout(function() {
                    flushOutlineIfDirty();
                    if (typeof syncOutlineSelection === 'function') syncOutlineSelection(true);
                }, 10);
            }
            // Marks list: try to rescue anything still lost, and only then. A rescue pass
            // (onlyUnresolved) rather than a full re-resolve — opening a pane is not a
            // reason to move a mark that already found its block, and the same sentence
            // can legitimately appear twice. renderMarks already paints ribbons + scrubber
            // ticks, so there is no second repaintMarkSurface.
            if (tab === 'marks') {
                if (anyMarkUnresolved()) {
                    resolveMarksAgainstModel(true);
                    sortMarks();
                }
                wireMarksPane(); renderMarks();
            }
            // Reaching Search with the mouse must wire it up too. This used to happen only
            // from the Alt+S handler and from updateSearchSidebar, so clicking the tab gave
            // a query box with no listeners on it: typing did nothing, Enter did nothing,
            // and the pane sat on "No results..." while looking perfectly focused.
            if (tab === 'search') {
                if (typeof syncSearchIndexToLocation === 'function') {
                    syncSearchIndexToLocation();
                }
                const input = document.getElementById('sidebarSearchInput');
                const list = document.getElementById('search-results-list');
                if (input) {
                    setTimeout(() => {
                        if (noFocus) return;
                        keyboardTo(input, { select: true });
                        armSidebarSearchIdle();
                    }, 10);
                }
                wireSidebarSearch();
                wireSearchResultKeys();
                updateSearchSidebar();
            } else {
                if (typeof commitSearchFocus === 'function') commitSearchFocus();
            }
            document.querySelectorAll('.sidebar-tab').forEach(t => {
                t.classList.toggle('active', t.getAttribute('data-tab') === tab);
            });
            document.querySelectorAll('.tab-pane').forEach(p => {
                p.classList.toggle('active', p.id === 'tab-' + tab);
            });
            if (tab === 'outline') flushOutlineIfDirty();
            // Remember Outline vs Search across restarts (global pref, not per tab).
            scheduleSavePreferences();
        };
        // Wired here rather than as onclick="" in the template: the page's
        // Content-Security-Policy allows no inline script, handlers included.
        document.querySelectorAll('.sidebar-tab[data-tab]').forEach(function (t) {
            t.addEventListener('click', function () { window.switchTab(t.getAttribute('data-tab')); });
        });

        /**
         * The pictures of a copy to be exported, written into it. The export left out a book's, and those further down a
         * long document than had been read (2026-12-27).
         */
        async function writePicturesInto(holder) {
            tzRequestPendingImages(holder);
            for (let i = 0; i < 100 && holder.querySelector('img[data-pending]'); i++) {
                await new Promise(function (done) { setTimeout(done, 100); });
                tzRequestPendingImages(holder);
            }
            const got = new Map();
            const asData = async function (url) {
                const blob = await (await fetch(url)).blob();
                return new Promise(function (done) {
                    const r = new FileReader();
                    r.onloadend = function () { done(r.result); };
                    r.readAsDataURL(blob);
                });
            };
            for (const el of holder.querySelectorAll('img, image')) {
                const at = el.localName === 'img' ? 'src' : 'href', url = el.getAttribute(at) || '';
                if (!/^https:\/\/localbooks/.test(url)) continue;
                if (!got.has(url)) got.set(url, await window.tzMayFail('a book can name a picture it does not have', function () { return asData(url); }));
                if (!got.get(url)) continue;
                el.setAttribute(at, got.get(url));
                el.removeAttribute('srcset');
                el.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
            }
        }

        async function generateExportHtml() {
            if (typeof syncModelFromSourceIfDirty === 'function') syncModelFromSourceIfDirty();
            // The model is the document. editor.innerHTML is a window under
            // virtualisation or page windowing — the same projection Print refuses
            // and Copy already answers from DocumentModel.
            // In Source the text is the Source editor's, and the model catches up only when it
            // is read for a save or a switch to Preview: an export from Source left out
            // everything typed there since (2026-11-22). Read it the way Save does.
            if (state.mode === 'source' && sourceEditor) {
                try { DocumentModel.fromMarkdown(sourceEditor.value); } catch (eSrc) {
                    window.tzLogException('export from source', eSrc);
                }
            } else {
                DocumentModel.syncMountedToModel();
            }
            const holder = document.createElement('div');
            const blocks = DocumentModel.blocks
                ? DocumentModel.blocks : [];
            if (blocks.length) {
                for (let i = 0; i < blocks.length; i++) {
                    const raw = blocks[i] ? blocks[i].raw : '';
                    try { holder.appendChild(createPreviewBlockEl(raw, false, i)); }
                    catch (eB) {
                        window.tzLogException('export block ' + i, eB);
                    }
                }
            } else if (editor) {
                holder.innerHTML = editor.innerHTML;
            }
            await writePicturesInto(holder);
            const content = holder.innerHTML;
            const themeEl = document.getElementById('theme-styles');
            const theme = themeEl ? themeEl.innerHTML : '';
            return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Exported Document</title><style>${theme} body{padding:40px;max-width:800px;margin:0 auto;background:var(--bg);color:var(--tx);font-family:var(--font);} pre,code{background:var(--code-bg);padding:4px;border-radius:4px;} blockquote{border-left:4px solid var(--accent);padding-left:16px;}${DocumentModel.isBook() ? '' : ' .block{white-space:pre-wrap;}'}</style></head><body>${content}</body></html>`;
        }

        tzMark('(page) top-level script evaluated');
    




