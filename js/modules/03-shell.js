// TypoZen module: 03-shell.js
// Lines 3028-4154 of the former monolith. Classic script; shares page globals.
// Load order is fixed -- see js/modules/load-order.json and TypoZen_Template.html.

        // --- DEBUG OVERLAY ---
        const debugLog = [];
        window.addDebugLog = function(msg) {
            const d = new Date();
            const time = String(d.getMinutes()).padStart(2, '0') + ':' + 
                         String(d.getSeconds()).padStart(2, '0') + '.' + 
                         String(d.getMilliseconds()).padStart(3, '0');
            debugLog.push(`[${time}] ${msg}`);
            if (debugLog.length > 50) debugLog.shift();
        };

        let _debugHudTimer = null;
        let _debugHudEl = null;

        window.toggleDebugHUD = function() {
            if (_debugHudTimer) {
                clearInterval(_debugHudTimer);
                _debugHudTimer = null;
                if (_debugHudEl && _debugHudEl.parentNode) {
                    _debugHudEl.parentNode.removeChild(_debugHudEl);
                }
                _debugHudEl = null;
                return;
            }

            _debugHudEl = document.createElement('div');
            _debugHudEl.style.position = 'fixed';
            _debugHudEl.style.top = '10px';
            _debugHudEl.style.right = '10px';
            _debugHudEl.style.backgroundColor = 'rgba(0,0,0,0.85)';
            _debugHudEl.style.color = 'lime';
            _debugHudEl.style.padding = '10px';
            _debugHudEl.style.zIndex = '999999';
            _debugHudEl.style.fontFamily = 'monospace';
            _debugHudEl.style.fontSize = '12px';
            _debugHudEl.style.pointerEvents = 'none';
            _debugHudEl.style.whiteSpace = 'pre';
            _debugHudEl.style.maxWidth = '400px';
            document.body.appendChild(_debugHudEl);

            _debugHudTimer = setInterval(() => {
                if (!document.body.contains(_debugHudEl)) document.body.appendChild(_debugHudEl);
                const active = document.activeElement;
                const activeStr = active ? (active.id || active.tagName) : 'null';
                
                let layoutStr = `Paginated: ${typeof isPaginatedLayout === 'function' ? isPaginatedLayout() : '?'}`;
                let scrollStr = `ScrollLeft: ${typeof editor !== 'undefined' && editor ? editor.scrollLeft : '?'}`;
                let pageWStr = `PageW: ${typeof twoColPageWidth === 'function' ? twoColPageWidth() : '?'}`;
                let anchorStr = `ReadingAnchor: ${typeof _readingAnchor !== 'undefined' ? _readingAnchor : '?'}`;
                
                let searchStr = `ExtSearchActive: ${typeof window.__tzExternalSearchActive !== 'undefined' ? window.__tzExternalSearchActive : '?'}`;
                let matchStr = `FindIndex: ${typeof findState !== 'undefined' ? findState.index : '?'} / ${typeof findState !== 'undefined' && findState.matches ? findState.matches.length : '?'}`;
                let lineStr = `StickyLine: ${typeof _stickyLineCache !== 'undefined' ? _stickyLineCache : '?'} | CaretLine: ${typeof _lastCaretLine !== 'undefined' ? _lastCaretLine : '?'}`;

                _debugHudEl.textContent = `hasFocus: ${document.hasFocus()}\nactive: ${activeStr}\n\n[Layout]\n${layoutStr}\n${scrollStr}\n${pageWStr}\n${anchorStr}\n${lineStr}\n\n[Search]\n${searchStr}\n${matchStr}\n\n-- Log --\n${debugLog.join('\n')}`;
            }, 100);
        };

        if (window.chrome && window.chrome.webview && !navigator.userAgent.includes('jsdom')) {
            window.addEventListener('focus', () => window.addDebugLog('window focus'));
            window.addEventListener('blur', () => window.addDebugLog('window blur'));
            document.addEventListener('focusin', (e) => {
                const t = e.target;
                window.addDebugLog(`focusin: ${t ? (t.id || t.tagName) : 'null'}`);
            });
        }
        // Uncaught errors into the HUD ring (Ctrl+Shift+D) and, with --debug, debug.log.
        window.addEventListener('error', function (e) {
            const msg = 'onerror: ' + (e && e.message ? e.message : '') +
                (e && e.filename ? ' @ ' + e.filename + ':' + (e.lineno || '') : '');
            try { window.addDebugLog(msg); } catch (x) {}
            try { if (typeof window.showDebugTelemetry === 'function') window.showDebugTelemetry(msg); } catch (x2) {}
        });
        window.addEventListener('unhandledrejection', function (e) {
            const r = e && e.reason;
            const msg = 'unhandledrejection: ' + (r && r.message ? r.message : String(r || ''));
            try { window.addDebugLog(msg); } catch (x) {}
            try { if (typeof window.showDebugTelemetry === 'function') window.showDebugTelemetry(msg); } catch (x2) {}
        });
        // ---------------------

        /**
         * Jump to a remembered block after a load has painted. Shared by books, large
         * fetch_and_load, and inline load_content + resume_at.
         *
         * Suppressed while an external/ZenSeek search is pending: resume (last read
         * position) and search jump used to race — page 13 (match) vs page 141 (resume)
         * forever once goToPage chains stacked.
         */
        let _resumeAtTimer = null;
        let _externalFindGen = 0;
        let _externalFindTimers = [];
        let _externalFindActiveUntil = 0;

        function scheduleResumeAtBlock(resumeAt) {
            if (!(resumeAt > 0)) return;
            if (_resumeAtTimer) {
                try { clearTimeout(_resumeAtTimer); } catch (eC) {}
                _resumeAtTimer = null;
            }
            _bookPosLast = resumeAt;
            // Wait for the document rather than betting on a delay. The host sends this
            // straight after the content, and a large document arrives as a staged fetch
            // that is still being parsed 400ms later -- at which point resumeAt is past the
            // end of a half-built model and the jump was silently dropped.
            let tries = 0;
            const attempt = function () {
                _resumeAtTimer = null;
                try {
                    // Search handoff wins over last-read restore.
                    if (Date.now() < _externalFindActiveUntil) return;
                    if (typeof DocumentModel === 'undefined') return;
                    if (tabCaretOvertaken()) return;       // already typing: the view is at the caret
                    if (resumeAt >= DocumentModel.blocks.length) {
                        if (++tries < 12) { _resumeAtTimer = setTimeout(attempt, 400); }
                        return;
                    }
                    if (typeof goToModelBlock === 'function') {
                        applyTabCaret();
                        goToModelBlock(resumeAt);
                        // Once more when the layout has settled. The first jump happens
                        // while most block heights are still estimates, and on a 3,767-block
                        // document that landed 42 blocks -- most of a screen -- above the
                        // block asked for. The second lands on measured heights.
                        _resumeAtTimer = setTimeout(function () {
                            _resumeAtTimer = null;
                            try {
                                if (Date.now() < _externalFindActiveUntil) return;
                                if (tabCaretOvertaken()) return;
                                applyTabCaret();
                                if (resumeAt < DocumentModel.blocks.length) goToModelBlock(resumeAt);
                            } catch (e2) {}
                        }, 700);
                    }
                } catch (e1) {}
            };
            _resumeAtTimer = setTimeout(attempt, 400);
        }

        /**
         * Drop a pending jump to a remembered block. Called wherever the host announces
         * that this document is being replaced -- the same places as cancelPositionReport.
         *
         * The jump waits for the document (up to twelve 400ms retries) and then jumps a
         * second time 700ms later, and nothing tied it to the document it was meant for.
         * Switching tabs inside that window moved the NEXT book to the previous book's
         * block: Hilldiggers opened on page 3 after a sub-second switch from Prador Moon,
         * and on page 1 when the switch was slow. The host always sends the new
         * document's own resume after its load message, so cancelling here cannot drop it.
         */
        function cancelResumeAt() {
            if (_resumeAtTimer) {
                try { clearTimeout(_resumeAtTimer); } catch (e) {}
                _resumeAtTimer = null;
            }
            setTabCaret('');
            // And the anchor a remount would put the new document on. See forgetReadingAnchor.
            try { forgetReadingAnchor(); } catch (eA) {}
        }



        /**
         * Phase 6 — open from ZenSeek: run find, jump to match N, highlight.
         * Payload: url-encoded query, optional "|match=N" (0-based among matches).
         */
        function applyExternalFind(payload) {
            let raw = String(payload == null ? '' : payload);
            let matchIndex = 0;
            const bar = raw.indexOf('|match=');
            if (bar >= 0) {
                matchIndex = parseInt(raw.substring(bar + 7), 10);
                raw = raw.substring(0, bar);
                if (!isFinite(matchIndex) || matchIndex < 0) matchIndex = 0;
            }
            let query = raw;
            try { query = decodeURIComponent(raw); } catch (e) { query = raw; }
            if (!query) return;

            // Cancel stacked retries from a previous external_find / double load_done.
            _externalFindGen++;
            const gen = _externalFindGen;
            for (let t = 0; t < _externalFindTimers.length; t++) {
                try { clearTimeout(_externalFindTimers[t]); } catch (eT) {}
            }
            _externalFindTimers = [];
            // Block resume-at for long enough that late book-position restore cannot fight us.
            _externalFindActiveUntil = Date.now() + 4000;
            setTimeout(function() { window.__tzExternalSearchActive = false; }, 9000);
            if (_resumeAtTimer) {
                try { clearTimeout(_resumeAtTimer); } catch (eR) {}
                _resumeAtTimer = null;
            }

            const run = function () {
                if (gen !== _externalFindGen) return;
                if (window._isFetching) return;
                try {
                    // ZenSeek / Phase 6: Run find, jump to match N.
                    // DO NOT open the sidebar or switch tabs. Let the user read.
                    window.__tzExternalSearchActive = true;
                    if (typeof window.switchTab === 'function') window.switchTab('none');
                    try {
                        const sb = document.getElementById('sidebar');
                        if (sb) sb.classList.add('collapsed');
                        if (typeof postMsg === 'function') postMsg('sidebar_state:0');
                    } catch(eSb) {}
                    
                    const side = document.getElementById('sidebarSearchInput');
                    if (side) side.value = query;
                    try {
                        const fi = document.getElementById('findInput');
                        if (fi) fi.value = query;
                    } catch (eFi) {}
                    if (typeof window.rememberSearchQuery === 'function') window.rememberSearchQuery(query);
                    if (typeof hideFindBarChrome === 'function') hideFindBarChrome();
                    else {
                        try {
                            const barEl = document.getElementById('findBar');
                            if (barEl) barEl.classList.remove('open');
                        } catch (eBar) {}
                    }

                    if (typeof runFind === 'function') {
                        runFind(query, false, { navigate: false });
                    }
                    if (typeof hideFindBarChrome === 'function') hideFindBarChrome();
                    if (typeof findState !== 'undefined' && findState.matches && findState.matches.length) {
                        _externalFindGen++; // cancel remaining retries once matches are found
                        const idx = Math.min(matchIndex, findState.matches.length - 1);
                        if (typeof window.findJumpTo === 'function') window.findJumpTo(idx);
                        else if (typeof runFind === 'function') {
                            findState.index = idx;
                            runFind(query, true, { navigate: true });
                        }
                        if (typeof hideFindBarChrome === 'function') hideFindBarChrome();
                        window.__tzExternalSearchActive = false;
                    }
                    try {
                        if (typeof updateSearchSidebar === 'function') updateSearchSidebar();
                        if (typeof updateSidebarSearchCount === 'function') updateSidebarSearchCount();
                        if (typeof wireSidebarSearch === 'function') wireSidebarSearch();
                        if (typeof wireSearchResultKeys === 'function') wireSearchResultKeys();
                        
                        // Hand focus to the editor so bindReaderFindKeys catches ArrowUp/ArrowDown
                        if (typeof focusEditorNoScroll === 'function') focusEditorNoScroll();
                    } catch (eS) {}
                } catch (e) {
                    try { window.showDebugTelemetry('external_find: ' + e.message); } catch (e2) {}
                }
            };
            // One early attempt + one after layout settle. Three uncancelled retries used
            // to re-fire goToPage against resume-at and thrash the page.
            _externalFindTimers.push(setTimeout(run, 200));
            _externalFindTimers.push(setTimeout(run, 900));
            _externalFindTimers.push(setTimeout(run, 2000));
            _externalFindTimers.push(setTimeout(run, 4000));
            _externalFindTimers.push(setTimeout(run, 8000));
        }

        /** Phase 6 — jump to a 1-based document line when there is no search string. */
        function applyExternalGotoLine(line1Based) {
            const line = Math.max(1, line1Based | 0);
            const go = function () {
                try {
                    if (typeof DocumentModel !== 'undefined' && DocumentModel.blocks
                        && DocumentModel.blocks.length > 0) {
                        // Prefer block index when lines ≈ blocks (plain text / simple md).
                        const bi = Math.min(line - 1, DocumentModel.blocks.length - 1);
                        if (typeof goToModelBlock === 'function') goToModelBlock(bi);
                        else if (typeof restoreStickyDocumentLine === 'function')
                            restoreStickyDocumentLine(line);
                    } else if (typeof restoreStickyDocumentLine === 'function') {
                        restoreStickyDocumentLine(line);
                    }
                } catch (e) {}
            };
            setTimeout(go, 80);
            setTimeout(go, 500);
        }

        // --- INITIALIZATION ---
        window.onload = () => {
            tzMark('(page) window.onload begins');
            isRestoring = true;
            let savedPrefs = {};
            try {
                const p = localStorage.getItem('typozen_prefs');
                if (p) savedPrefs = JSON.parse(p);
            } catch(e) {}

            // Only seed from localStorage if the host has NOT already restored a theme.
            //
            // restore_prefs can arrive before window.onload runs. When it does,
            // applySavedPrefs has already put the real theme in state -- and this line
            // then overwrote it with the localStorage copy, which is EMPTY whenever the
            // web storage purge has run. state.themeIndex went back to 0, so the page
            // painted the first theme in the list while the host chrome kept the real
            // one: a light toolbar around a dark page. Measured 2026-09-16 against a copy
            // of a real profile -- margin and mode restored correctly from the same
            // message, only the theme was lost, which is what pointed here.
            if (!state.themeName) state.themeIndex = savedPrefs.themeIndex || 0;

            const hosted = window.chrome && window.chrome.webview
                && !(navigator.userAgent || '').includes('jsdom');
            const initialContent = savedPrefs.lastContent || "# Welcome to TypoZen\n\nA modern, distraction-free **WYSIWYG** markdown and text editor.\n\n### Key Features\n- **True Live Preview**: Markdown formatting conceals when you step away, and reveals when focused.\n- **Bulletproof Engine**: Custom snapshot Undo/Redo stack, IME composition protection, and smart clipboard sanitization.\n- **Precision Editing**: 2-stage Backspace formatting clearing and cross-boundary selection merging.\n- **Multiple Themes**: Try switching themes from the menu or toolbar!\n- **Document Outline**: Click any heading in the sidebar to jump directly to it.\n- **Distraction-Free**: Toggle Focus Mode (F8) or Typewriter Scrolling (F9).";

            tzMark('(page) prefs read from localStorage');
            // In the app the host owns the document (session / file / new_document).
            // Painting Welcome here first is how a restored tab can show Welcome in
            // the editor while the chip already names the real file.
            if (!hosted) {
                loadMarkdownContent(initialContent, { replaceBook: true });
                tzMark('(page) initial content rendered');
                try {
                    state.lastSavedContent = (typeof DocumentModel !== 'undefined')
                        ? DocumentModel.toMarkdown() : initialContent;
                } catch (eLs) { state.lastSavedContent = initialContent; }
            }
            tzMark('(page) baseline set');

            applySavedPrefs(savedPrefs);
            tzMark('(page) prefs applied (theme/fonts)');

            isRestoring = false;

            sourceEditor.addEventListener('input', () => {
                // Same edit stamp the Preview editor sets. Source typing is editing too:
                // without this the stats path's "was there a real edit" gate never fires
                // here, so the crash-recovery copy of the document went stale the moment
                // you switched to Source.
                window.__tzLastUserEditAt = Date.now();
                rememberStickyFromSourceIfFocused();
                resizeSourceEditor();
                try { DocumentModel.fromMarkdown(sourceEditor.value); } catch (eM) {
                    try { window.tzLogException('fromMarkdown source input', eM); } catch (eL) {}
                }
                if (typeof HistoryManager !== 'undefined') HistoryManager.snapshot();
                updateStatsNow();
                try { if (typeof scheduleSpellCheck === 'function') scheduleSpellCheck(); } catch (eSp) {}
                if (isFindBarOpen()) {
                    runFind(document.getElementById('findInput').value, true, { navigate: false });
                } else {
                    // Sidebar Search leaves the find bar shut, so nothing above re-runs
                    // the search -- but the mirror still holds the pre-edit text.
                    invalidateSourceHighlights();
                }
                rememberSourceFormatSelection();
            });
            sourceEditor.addEventListener('keyup', function () {
                rememberStickyFromSourceIfFocused();
                rememberSourceFormatSelection();
            });
            sourceEditor.addEventListener('click', function () {
                rememberStickyFromSourceIfFocused();
                rememberSourceFormatSelection();
            });
            sourceEditor.addEventListener('mouseup', function () {
                rememberStickyFromSourceIfFocused();
                rememberSourceFormatSelection();
            });
            sourceEditor.addEventListener('select', rememberSourceFormatSelection);
            // Scroll without caret move: freeze sticky to viewport so Source→Preview
            // does not land on a stale caret line hundreds of rows away.
            sourceEditor.addEventListener('scroll', function () {
                if (state.mode !== 'source') return;
                try {
                    const viewLine = hardLineFromSourceScrollTop();
                    if (viewLine >= 1) rememberStickyLine(viewLine);
                } catch (eScr) {}
            }, { passive: true });
            // Each paste is its own undo step (input debounce would merge rapid pastes)
            // Nested lists in Source: Tab / Shift+Tab on selected lines
            sourceEditor.addEventListener('keydown', (e) => {
                if (e.key !== 'Tab') return;
                const start = sourceEditor.selectionStart || 0;
                const end = sourceEditor.selectionEnd || 0;
                const full = sourceEditor.value;
                let s = start;
                let en = end;
                while (s > 0 && full.charAt(s - 1) !== '\n') s--;
                while (en < full.length && full.charAt(en) !== '\n') en++;
                const chunk = full.substring(s, en);
                const lines = chunk.split('\n');
                const anyList = lines.some(l => isListLine(l));
                if (!anyList) return; // allow normal Tab if no list lines
                e.preventDefault();
                const delta = e.shiftKey ? -1 : 1;
                const out = lines.map(l => (isListLine(l) ? indentListLine(l, delta) : l)).join('\n');
                if (out === chunk) return;
                HistoryManager.beginEdit();
                if (start === end && lines.length === 1) {
                    const nextPos = Math.max(s, Math.min(s + out.length, start + (out.length - chunk.length)));
                    sourceEditor.setRangeText(out, s, en, 'end');
                    sourceEditor.setSelectionRange(nextPos, nextPos);
                    resizeSourceEditor();
                    updateStats();
                    HistoryManager.commitEdit();
                    if (typeof HistoryManager.setTopCarets === 'function') {
                        HistoryManager.setTopCarets(
                            { mode: 'source', start: nextPos, end: nextPos, exact: true },
                            { mode: 'source', start: start, end: start, exact: true }
                        );
                    }
                    if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                } else {
                    sourceEditor.setRangeText(out, s, en, 'select');
                    resizeSourceEditor();
                    updateStats();
                    HistoryManager.commitEdit();
                    if (typeof HistoryManager.setTopCarets === 'function') {
                        HistoryManager.setTopCarets(
                            { mode: 'source', start: s + out.length, end: s + out.length, endOfBlock: true, exact: true },
                            { mode: 'source', start: en, end: en, endOfBlock: true, exact: true }
                        );
                    }
                    if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                }
            });

            /**
             * Enter keeps the indentation of the line it left.
             *
             * Source is a plain textarea, so Enter puts the caret at column zero and every
             * indented structure -- a code fence, a YAML block, a nested list, anything
             * pasted from a file -- has to be re-indented by hand on every line. This is
             * the "help with aligning" half of the developer-editor request, and it needs
             * no new surface: it is a keystroke in the surface that already exists.
             *
             * A list line continues its MARKER as well as its indent, which is what
             * Preview already does. An empty list item ends the list instead, because a
             * reader pressing Enter twice means "I am finished", not "another bullet".
             *
             * Deliberately not touched: brackets and quotes. Auto-closing them is a matter
             * of taste that turns hostile the moment it guesses wrong, and prose is full of
             * apostrophes.
             */
            sourceEditor.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
                if (window.isComposing || e.isComposing) return;
                const start = sourceEditor.selectionStart;
                const end = sourceEditor.selectionEnd;
                if (start == null || start !== end) return;   // a selection: let Enter replace it
                const full = sourceEditor.value;
                let ls = start;
                while (ls > 0 && full.charAt(ls - 1) !== '\n') ls--;
                const line = full.substring(ls, start);
                const indent = (/^[ \t]*/.exec(line) || [''])[0];

                // A list item carries its marker too, so a list continues rather than
                // collapsing to a bare indented line.
                const m = /^([ \t]*)([-*+]|\d+[.)])(\s+)(.*)$/.exec(line);
                let insert = '\n' + indent;
                // A task item goes on as a task item, box and all, as in Preview; one whose
                // box has nothing after it is empty and ends the list (2026-11-22).
                const task = m ? /^\[[ xX]\]([ \t]+|$)(.*)$/.exec(m[4]) : null;
                if (m) {
                    if (!(task ? task[2] : m[4]).trim()) {
                        // "- " with nothing after it: end the list, and take the empty
                        // marker away rather than leaving a stray bullet behind.
                        e.preventDefault();
                        HistoryManager.beginEdit();
                        sourceEditor.setRangeText('\n', ls, start, 'end');
                        resizeSourceEditor();
                        updateStats();
                        HistoryManager.commitEdit();
                        return;
                    }
                    const marker = /^\d/.test(m[2])
                        ? (parseInt(m[2], 10) + 1) + m[2].slice(-1)   // 3. -> 4.
                        : m[2];
                    insert = '\n' + m[1] + marker + m[3] + (task ? '[ ] ' : '');
                }
                // A quote or callout line goes on in the quote, and an empty one (">" or
                // "> ") ends it, as a list does (Ed, 2026-11-21). Not inside a code fence,
                // where ">" is a prompt or an operator: only then is the text above scanned.
                const q = !m ? /^([ \t]*)((?:>[ \t]?)+)(.*)$/.exec(line) : null;
                if (q) {
                    const inFence = tzFenceAt(full, ls);
                    let le = start;
                    while (le < full.length && full.charAt(le) !== '\n') le++;
                    if (!inFence) {
                        // Empty means the whole line, not only the part left of the caret.
                        if (!q[3].trim() && !full.substring(start, le).trim()) {
                            e.preventDefault();
                            HistoryManager.beginEdit();
                            sourceEditor.setRangeText('\n', ls, start, 'end');
                            resizeSourceEditor();
                            updateStats();
                            HistoryManager.commitEdit();
                            return;
                        }
                        insert = '\n' + q[1] + quoteContinuation(q[2]);
                    }
                }
                if (insert === '\n') return;                  // nothing to carry: leave Enter alone

                e.preventDefault();
                HistoryManager.beginEdit();
                sourceEditor.setRangeText(insert, start, end, 'end');
                resizeSourceEditor();
                updateStats();
                HistoryManager.commitEdit();
            });

            /**
             * Backspace on a line that holds only a list or quote marker removes the whole
             * marker, as Preview does (Ed, 2026-11-22). Enter writes "- " or "> " for you;
             * one Backspace takes it back instead of leaving a lone "-" or ">" behind. Only
             * when nothing else is on the line and the caret is at its end: everywhere else
             * Backspace deletes one character, as it does in raw Markdown. Not in a code
             * fence, where "- " or ">" is code.
             */
            sourceEditor.addEventListener('keydown', (e) => {
                if (e.key !== 'Backspace' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
                if (window.isComposing || e.isComposing) return;
                const start = sourceEditor.selectionStart;
                if (start == null || start !== sourceEditor.selectionEnd) return;
                const full = sourceEditor.value;
                let ls = start;
                while (ls > 0 && full.charAt(ls - 1) !== '\n') ls--;
                let le = start;
                while (le < full.length && full.charAt(le) !== '\n') le++;
                if (le !== start) return;                     // text after the caret
                const line = full.substring(ls, start);
                const markerOnly = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|(?:>[ \t]?)*>[ \t]+)$/;
                if (!markerOnly.test(line)) return;
                if (tzFenceAt(full, ls)) return;
                e.preventDefault();
                HistoryManager.beginEdit();
                sourceEditor.setRangeText('', ls, start, 'end');
                resizeSourceEditor();
                updateStats();
                HistoryManager.commitEdit();
            });

            sourceEditor.addEventListener('paste', (e) => {
                const dt = e.clipboardData || window.clipboardData;
                const img = firstImageFile(dt);
                if (img) {
                    e.preventDefault();
                    sendImageToHost(img);
                    return;
                }
                // Same HTML path as Preview. Firefox Ctrl+A puts extras outside
                // StartFragment; native text/plain can carry them too, but the HTML
                // fragment is the selection. TypoZen's own copies stay text/plain
                // (marked data-source="typozen") and fall through.
                try {
                    const html = dt ? dt.getData('text/html') : '';
                    const plain = dt ? dt.getData('text/plain') : '';
                    const allowMd = typeof takesMarkdownFormatting !== 'function' || takesMarkdownFormatting();
                    if (allowMd && html && html.indexOf('data-source="typozen"') === -1
                        && typeof htmlToMarkdownForPaste === 'function') {
                        const md = htmlToMarkdownForPaste(html, plain);
                        if (md) {
                            e.preventDefault();
                            insertPastedPlainText(md, true);
                            return;
                        }
                    }
                } catch (eH) {}
                HistoryManager.beginEdit();
                setTimeout(() => {
                    resizeSourceEditor();
                    updateStats();
                    HistoryManager.commitEdit();
                }, 0);
            });
            window.addEventListener('resize', () => {
                if (state.mode === 'source') resizeSourceEditor();
                // Page breaks depend on the viewport, so a resize retires the map -- the counts,
                // not the range on screen (PageChunks.invalidateCounts).
                PageMap.invalidate(); try { if (typeof PageChunks !== 'undefined') PageChunks.invalidateCounts(); } catch (e) {}
            });

            // Anything that changes the editor's width changes the page width, and every
            // stored page offset with it. Opening or closing the sidebar does exactly that
            // without firing a window resize -- it is a margin change on a flex sibling --
            // so the view kept the old page's scrollLeft and landed between two pages:
            // closing the sidebar on page 5 showed half of page 3 and half of page 4.
            // A ResizeObserver catches every cause, including the window and zoom.
            if (typeof ResizeObserver !== 'undefined' && editor) {
                let _lastPageW = 0;
                let _roPending = false;
                // Out of the callback, into the next frame.
                //
                // relayout() writes height, column-width and column-gap, and hides the
                // container's overflow. Doing that inside the observer's own callback is
                // what "ResizeObserver loop completed with undelivered notifications" is
                // reporting: the browser delivers an observation, the callback resizes the
                // observed element, and the notifications it schedules cannot be delivered
                // in the same frame. Idempotent writes do not help -- the first pass after
                // any real change still mutates, and that is enough. A frame later the
                // layout is settled and the same work is quiet.
                const applyGeometry = function () {
                    _roPending = false;
                    if (!isPaginatedLayout()) { _lastPageW = 0; return; }
                    try { PageGeometry.relayout(); } catch (eR) {}
                    const w = Math.round(PageGeometry.stride());
                    if (w === _lastPageW) return;
                    const first = !_lastPageW;
                    _lastPageW = w;
                    try { if (typeof checkWideTables === 'function') checkWideTables(); } catch (eW) {}
                    if (first) return;
                    // Pane width changed (sidebar, zoom, host resize): re-lock geometry and
                    // re-anchor so we do not keep an old scrollLeft against a new stride.
                    const anchor = (_readingAnchor >= 0) ? _readingAnchor : topLeftModelIndexTwoCol();
                    if (anchor >= 0) goToPageHoldingBlock(anchor);
                    else {
                        try { PageGeometry.snap(); updatePageIndicator(); } catch (eS) {}
                    }
                };
                // Scrolling: a new width wraps every line above differently, and the text being
                // read slid away -- up to thousands of pixels in a long file when the window was
                // resized or the sidebar opened (0.33.6). So the block at the top is noted once
                // scrolling, typing and moving the caret pause, and put back where it stood.
                let _heldView = null, _heldW = 0, _noteTimer = null, _holdPending = false;
                const noteView = function () {
                    _noteTimer = null;
                    _heldView = isPaginatedLayout() ? null : scrollingBlockAtTop();
                    if (_heldView) _heldView.at = Date.now();
                };
                const noteViewSoon = function () {
                    if (_noteTimer) clearTimeout(_noteTimer);
                    _noteTimer = setTimeout(noteView, 120);
                };
                if (mainContainer) mainContainer.addEventListener('scroll', noteViewSoon, { passive: true });
                editor.addEventListener('input', noteViewSoon);
                document.addEventListener('selectionchange', noteViewSoon);
                // The reader moving, or a jump, makes the note old at once.
                const dropView = function () { _heldView = null; noteViewSoon(); };
                ['wheel', 'keydown', 'pointerdown', 'touchstart'].forEach(function (ev) {
                    window.addEventListener(ev, dropView, { capture: true, passive: true });
                });
                const holdView = function () {
                    _holdPending = false;
                    if (!_heldView || state.mode === 'source' || isPaginatedLayout()) return;
                    if (window.getProgScrollUntil && window.getProgScrollUntil() > _heldView.at + 800) return;   // a jump since
                    try { holdScrollingBlock(_heldView); } catch (eH) {}
                    noteViewSoon();
                };
                const ro = new ResizeObserver(function () {
                    if (!isPaginatedLayout()) {
                        _lastPageW = 0;
                        const w = editor.clientWidth;
                        if (w !== _heldW && _heldW && w && _heldView && !_holdPending) {
                            _holdPending = true;
                            requestAnimationFrame(holdView);
                        }
                        _heldW = w;
                        return;
                    }
                    _heldW = 0;
                    try { if (typeof checkWideTables === 'function') checkWideTables(); } catch (e) {}
                    if (_roPending) return;
                    _roPending = true;
                    requestAnimationFrame(applyGeometry);
                });
                ro.observe(editor);
            }

            if (mainContainer) mainContainer.addEventListener('scroll', reportBookPosition, { passive: true });
            try { mainContainer.addEventListener('scroll', refreshMarkState, { passive: true }); } catch (eMs) {}
            // Selecting text changes what the Mark button will do, so it changes what the
            // button must say. Without this the label followed the reader's position but
            // not their selection: it read "Mark this page" over highlighted words and
            // then highlighted them -- the same lie as before, wearing a different hat.
            try { document.addEventListener('selectionchange', refreshMarkState); } catch (eSel) {}
            try { wireSelPop(); } catch (eSp) {}
            // The popover follows the selection, but only once the reader has finished
            // making it: raising it on every selectionchange makes it flicker across the
            // text as the mouse drags.
            try {
                document.addEventListener('mouseup', function (e) {
                    // Not for a release inside the popover itself. Letting go over Define
                    // fired this, and showSelPop clears the result body before repositioning
                    // -- so the definition painted and was wiped 10ms later. That is the
                    // "flashes for a split second" report, and the popover was erasing its
                    // own answer.
                    if (e.target && e.target.closest && e.target.closest('#selPop')) return;
                    // A right-click that opens TypoZen's menu does not also raise the popup.
                    if (e.button === 2 && typeof window.tzFormatMenuOwnsRightClick === 'function'
                        && window.tzFormatMenuOwnsRightClick(e.target)) return;
                    // The pointer is the anchor in Source, where the selection has no
                    // rectangle of its own. Preview ignores it and uses the range's box.
                    const at = { left: e.clientX, top: e.clientY, width: 0, height: 0, bottom: e.clientY, target: e.target };
                    setTimeout(function () { try { showSelPop(at); } catch (e2) {} }, 10);
                });
                document.addEventListener('selectionchange', function () {
                    // In Source the DOM selection is ALWAYS collapsed -- the selection
                    // lives on the textarea -- so this would hide the popover the instant
                    // it appeared. Ask the surface that actually holds the selection.
                    if (state.mode === 'source') {
                        if (typeof currentSelectionText === 'function'
                            && currentSelectionText().trim()) return;
                    } else {
                        const s = window.getSelection();
                        if (s && !s.isCollapsed) return;
                    }
                    // A shown result outlives the selection that asked for it. Clicking the
                    // button can collapse the selection, and hiding on that would be the
                    // same self-erasure by another route. Escape, a click outside, or a new
                    // selection still dismiss it.
                    if (typeof selPopHoldsResult === 'function' && selPopHoldsResult()) return;
                    try { hideSelPop(); } catch (e3) {}
                });
            } catch (eSp2) {}
            // Preview scroll must update sticky from the viewport, or Preview→Source
            // restores an old caret far from what was on screen.
            if (mainContainer) {
                mainContainer.addEventListener('scroll', function () {
                    if (typeof scheduleSpellCheck === 'function' && state.mode !== 'source') scheduleSpellCheck();
                    try {
                        if (window.getProgScrollUntil && Date.now() <= window.getProgScrollUntil()) return;
                        if (typeof rememberStickyFromPreviewScroll === 'function')
                            rememberStickyFromPreviewScroll();
                    } catch (eSt) {}
                }, { passive: true });
            }
            if (editor) {
                editor.addEventListener('scroll', reportBookPosition, { passive: true });
                try { editor.addEventListener('scroll', refreshMarkState, { passive: true }); } catch (eMs) {}
                editor.addEventListener('scroll', function () {
                    try {
                        if (window.getProgScrollUntil && Date.now() <= window.getProgScrollUntil()) return;
                        if (typeof rememberStickyFromPreviewScroll === 'function')
                            rememberStickyFromPreviewScroll();
                    } catch (eSt2) {}
                }, { passive: true });

                // Selecting text near a page edge must not turn the page.
                //
                // Chromium auto-scrolls a scroll container when a selection drag reaches
                // its edge -- ordinary browser behaviour, and #editor.page-mode is a
                // horizontal scroll container. On its own that is a few pixels of nudge.
                // The snap below then rounds it to the nearest page and COMMITS, so
                // reaching for the first word on a page turned to the page before it and
                // took the half-made selection with it. The browser starts it; we were
                // finishing it.
                //
                // Suppressed for the duration of the drag, then put back where the drag
                // began: the selection anchor is on that page, so that is the page the
                // reader is working on. A plain click restores the page it was already on,
                // which is a no-op.
                let _selDragging = false;
                let _selDragPage = -1;
                let _selEdgeTimer = null;
                let _selEdgeY = 0;
                // How close to the top/bottom counts as "asking for the next page", and how
                // long the reader has to stay there. The dwell is the whole safety margin:
                // an accidental overshoot on the way to a word is gone within a frame or two,
                // while somebody who wants to keep selecting simply stays put.
                const SEL_EDGE_PX = 26;
                const SEL_EDGE_MS = 420;

                /**
                 * Turn the page while a selection drag is held against an edge.
                 *
                 * Pages sets the editor overflow-x: hidden precisely so Chromium CANNOT
                 * auto-scroll it mid-drag -- that is what stopped reaching for the first word
                 * throwing the reader to the previous page. The cost was that a drag could
                 * not leave the page at all, so selecting across a page break was impossible
                 * with the mouse and only worked if you turned pages with the wheel.
                 *
                 * So the turn is deliberate rather than incidental: it needs a button held, a
                 * selection actually in progress, and the pointer parked at an edge for
                 * SEL_EDGE_MS. None of those are true of the accidental nudge the original
                 * fix was written for, so both behaviours can hold at once.
                 */
                function stopSelEdgeTurn() {
                    if (_selEdgeTimer) { clearInterval(_selEdgeTimer); _selEdgeTimer = null; }
                }
                function startSelEdgeTurn() {
                    stopSelEdgeTurn();
                    _selEdgeTimer = setInterval(function () {
                        if (!_selDragging || !isPaginatedLayout()) { stopSelEdgeTurn(); return; }
                        let live = false;
                        try {
                            const sel = window.getSelection();
                            live = !!(sel && sel.rangeCount > 0 && !sel.isCollapsed);
                        } catch (eS) {}
                        if (!live) return;              // a held button alone is not a selection
                        let dir = 0;
                        try {
                            const r = editor.getBoundingClientRect();
                            if (_selEdgeY <= r.top + SEL_EDGE_PX) dir = -1;
                            else if (_selEdgeY >= r.bottom - SEL_EDGE_PX) dir = 1;
                        } catch (eR) {}
                        if (!dir) return;
                        try {
                            if (window.markProgrammaticScroll) window.markProgrammaticScroll(300);
                            PageMap.step(dir);
                            updatePageIndicator();
                            // Turning is only half of it. The pointer is parked at the edge,
                            // so after the turn it is not over the newly shown text and the
                            // browser has no reason to extend anything -- the pages moved and
                            // the selection sat still. Walk the focus onto the page that just
                            // arrived, keeping the anchor: extend() moves the focus only,
                            // which is exactly the "far end follows the reader" behaviour.
                            try {
                                const er = editor.getBoundingClientRect();
                                const blocks = editor.querySelectorAll('.block');
                                let target = null;
                                for (let i = 0; i < blocks.length; i++) {
                                    const b = blocks[i];
                                    const r = b.getBoundingClientRect();
                                    if (r.width === 0 && r.height === 0) continue;
                                    if (r.right <= er.left + 1 || r.left >= er.right - 1) continue;
                                    if (dir < 0) { target = b; break; }   // first on the page
                                    target = b;                            // ... or the last
                                }
                                if (target) {
                                    const sel2 = window.getSelection();
                                    if (sel2 && sel2.rangeCount > 0) {
                                        sel2.extend(target, dir < 0 ? 0 : target.childNodes.length);
                                    }
                                }
                            } catch (eExt) {}
                            // The reader is still dragging, so where they landed is now the
                            // page to keep. Without this the mouseup restore would haul them
                            // back to where the drag began and undo every turn.
                            _selDragPage = PageGeometry.localIndex();
                        } catch (eStep) {}
                    }, SEL_EDGE_MS);
                }
                document.addEventListener('mousemove', function (e) {
                    if (_selDragging) _selEdgeY = e.clientY;
                }, true);

                editor.addEventListener('mousedown', function (e) {
                    if (!isPaginatedLayout() || e.button !== 0) return;
                    _selDragging = true;
                    _selEdgeY = e.clientY;
                    try { _selDragPage = PageGeometry.localIndex(); }
                    catch (eLi) { _selDragPage = -1; }
                    startSelEdgeTurn();
                });
                document.addEventListener('mouseup', function () {
                    if (!_selDragging) return;
                    _selDragging = false;
                    stopSelEdgeTurn();
                    if (!isPaginatedLayout() || _selDragPage < 0) return;
                    // Only for a click or a nudge. This puts the page back where the drag
                    // began, which is right when the browser's auto-scroll moved it while
                    // somebody reached for the first word -- and wrong when they have
                    // actually selected something across pages, because it scrolls them off
                    // the text they just highlighted and undoes a deliberate turn. A live
                    // range means they meant it, so leave them where they landed.
                    try {
                        const sel = window.getSelection();
                        if (sel && sel.rangeCount > 0 && !sel.isCollapsed) return;
                    } catch (eSel) {}
                    try {
                        if (window.markProgrammaticScroll) window.markProgrammaticScroll(300);
                        PageGeometry.go(_selDragPage);
                        updatePageIndicator();
                    } catch (eGo) {}
                });

                // Keep scrollLeft on a page boundary. PageGeometry owns the stride.
                let _snapTimer = null;
                editor.addEventListener('scroll', function () {
                    if (!isPaginatedLayout()) return;
                    if (_selDragging) return;   // mid-selection: see above
                    if (window.getProgScrollUntil && Date.now() <= window.getProgScrollUntil()) return;
                    if (_snapTimer) clearTimeout(_snapTimer);
                    _snapTimer = setTimeout(function () {
                        _snapTimer = null;
                        if (!isPaginatedLayout()) return;
                        try {
                            if (typeof PageGeometry !== 'undefined' && PageGeometry.snap) {
                                PageGeometry.snap();
                                updatePageIndicator();
                            }
                        } catch (eS) {}
                    }, 80);
                }, { passive: true });
                // Typing in multi-column contenteditable reflows the page flow in the
                // browser — that cost is inherent. Stats flush lives on the other input
                // listener.
                editor.addEventListener('input', function () {
                    // The one place that knows the document was actually edited. The host's
                    // "is this tab unsaved" flag hangs off this, and updateStats() -- which
                    // used to raise it -- runs on programmatic changes too.
                    window.__tzLastUserEditAt = Date.now();
                    // And the one place that knows to remember it.
                    //
                    // Typing in Preview recorded no undo frames at all. The only snapshots
                    // came from compositionend (IME only), the Source textarea, and the
                    // explicit beginEdit/commitEdit pairs around formatting commands -- so
                    // a session of ordinary typing left the stack exactly as the document
                    // had loaded. One Ctrl+Z then reverted EVERYTHING, because undo() falls
                    // back to pushing the live state when it differs from the top, and a
                    // second press did nothing at all.
                    //
                    // The existing suites all pressed Ctrl+Z once, which is the one case
                    // that works, so none of them saw it.
                    //
                    // snapshot() is debounced 350ms and skips frames whose content matches
                    // the top, so a burst of typing becomes one step rather than one per
                    // keystroke, and the formatting paths that push their own frames are
                    // not doubled.
                    try {
                        if (typeof HistoryManager !== 'undefined') HistoryManager.snapshot();
                    } catch (eH) {}
                });
            }
            initFindBar();
            // ',' and '.' step through search results while reading, sidebar or no sidebar.
            try { bindReaderFindKeys(); } catch (eRF) {}

            mainContainer.addEventListener('click', (e) => {
                const sel = window.getSelection();
                if (sel && !sel.isCollapsed && sel.toString().length > 0) return;

                if (e.target === mainContainer || e.target === document.getElementById('editor-wrapper') || e.target === editor) {
                    const blocks = editor.querySelectorAll('.block');
                    if (blocks.length === 0) {
                        const newBlock = createBlock("");
                        focusBlock(newBlock, 0);
                        return;
                    }
                    // A click outside the text's own box -- the margins, or the pane under a
                    // short document -- leaves no caret in the text, and focusBlock alone then
                    // focused the editor with the caret at the very start of the document: a
                    // writer clicking under their last line typed at the top (2026-12-06).
                    // Put the caret where the click points, on that line, as a click inside
                    // the box does. A click on the editor itself is the browser's to place.
                    //
                    // Which line: the one nearest the click, page by page. In 2 Col and Pages
                    // both pages have a line at every height, so "the line at this height" put a
                    // click in the right page's margin on the left page. First the column the
                    // click is in or nearest to, then the nearest line in that column. A line's
                    // boxes are taken one by one: a paragraph split over two pages has one on
                    // each, and lines off screen (other spreads, the scroll window) are skipped.
                    const nearestLine = () => {
                        const view = mainContainer.getBoundingClientRect();
                        // On screen means inside the editor's own box as well: in Pages the
                        // pages either side are laid out against this one and clipped, and the
                        // one to the left reached into the margin -- a click there went to a
                        // line on a page nobody could see.
                        const ed = editor.getBoundingClientRect();
                        const lo = Math.max(view.left, ed.left) - 1, hi = Math.min(view.right, ed.right) + 1;
                        const boxes = [];
                        for (let i = 0; i < blocks.length; i++) {
                            const rs = blocks[i].getClientRects();
                            for (let j = 0; j < rs.length; j++) {
                                const r = rs[j];
                                if (r.width < 1 || r.height < 1) continue;
                                const cx = (r.left + r.right) / 2;
                                if (r.bottom < view.top || r.top > view.bottom || cx < lo || cx > hi) continue;
                                const dx = e.clientX < r.left ? r.left - e.clientX : (e.clientX > r.right ? e.clientX - r.right : 0);
                                const dy = e.clientY < r.top ? r.top - e.clientY : (e.clientY > r.bottom ? e.clientY - r.bottom : 0);
                                boxes.push({ block: blocks[i], r, dx, dy });
                            }
                        }
                        if (!boxes.length) return null;
                        let col = boxes[0];
                        for (const b of boxes) if (b.dx < col.dx || (b.dx === col.dx && b.dy < col.dy)) col = b;
                        let best = null;
                        for (const b of boxes) {
                            const mid = (b.r.left + b.r.right) / 2;
                            if (mid < col.r.left || mid > col.r.right) continue;   // another page
                            if (!best || b.dy < best.dy || (b.dy === best.dy && b.dx < best.dx)) best = b;
                        }
                        return best || col;
                    };
                    const hit = nearestLine();
                    if (!hit) {
                        focusBlock(blocks[blocks.length - 1]);
                        return;
                    }
                    focusBlock(hit.block);
                    if (e.target === editor || state.mode === 'source' || !editor.isContentEditable) return;
                    try {
                        const r = hit.r;
                        const x = Math.min(Math.max(e.clientX, r.left + 1), r.right - 1);
                        const y = Math.min(Math.max(e.clientY, r.top + 1), r.bottom - 2);
                        let range = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
                        if (!range || !hit.block.contains(range.startContainer)) {
                            range = document.createRange();
                            range.selectNodeContents(hit.block);
                            range.collapse(!(e.clientY > r.bottom || e.clientX > r.right));   // true = start
                        }
                        const s = window.getSelection();
                        s.removeAllRanges();
                        s.addRange(range);
                        updateActiveBlock();
                    } catch (eAt) {}
                }
            });

            tzMark('(page) onload complete, signalling ready');
            tzFlush();
            // The PDF reader is a second copy of this page. Its ready must not restore
            // the session: the editor page already did that.
            if (window.__tzPdfSurface) postMsg("ready_pdf:" + (state.themeIndex || 0));
            else postMsg("ready:" + (state.themeIndex || 0));

            // Auto-focus the editor on startup so the user doesn't have to click.
            // On the PDF reader that focus lands in the hidden editor and steals the page.
            setTimeout(() => {
                if (window.__tzPdfSurface) return;
                if (_resumeAtTimer) return;
                try {
                    if (state.mode === 'wysiwyg' || state.mode === 'preview') {
                        if (editor) {
                            // Already put somewhere (a click in the first moments, on a slow
                            // machine): this took the caret to the top, and the next letter
                            // typed landed there.
                            const placed = window.getSelection();
                            if (placed && placed.anchorNode && editor.contains(placed.anchorNode)) return;
                            const first = editor.querySelector('.block');
                            if (first && typeof focusBlock === 'function') {
                                focusBlock(first, 0);
                            } else if (typeof focusEditorNoScroll === 'function') {
                                focusEditorNoScroll();
                            } else {
                                editor.focus();
                            }
                        }
                    } else if (state.mode === 'source') {
                        if (sourceEditor) sourceEditor.focus();
                    }
                } catch(eFocus) {}
            }, 250);
        };

        function postMsg(msg) {
            if (window.chrome && window.chrome.webview) {
                window.chrome.webview.postMessage(msg);
            }
        }

        // File > Save and Ctrl+S. Not autosave: the host only sends this from an explicit
        // save. The status chip stays Saved / Unsaved; this is the confirmation that the
        // keypress wrote the file, including when Zen Mode has hidden that chip.
        // Does not focus anything — the caret was just put back after the menu closed.
        let _saveNoteTimer = null;
        function showSaveConfirmation(name) {
            let el = document.getElementById('saveNote');
            const label = name ? String(name).trim() : '';
            const text = label ? ('Saved \u00b7 ' + label) : 'Saved';
            if (!el) {
                el = document.createElement('div');
                el.id = 'saveNote';
                el.hidden = true;
                el.setAttribute('role', 'status');
                el.setAttribute('aria-live', 'polite');
                el.textContent = text;
                document.body.appendChild(el);
            } else {
                el.textContent = text;
            }
            el.hidden = false;
            if (_saveNoteTimer) clearTimeout(_saveNoteTimer);
            _saveNoteTimer = setTimeout(function () {
                _saveNoteTimer = null;
                const n = document.getElementById('saveNote');
                if (n) n.hidden = true;
            }, 2500);
        }
        window.showSaveConfirmation = showSaveConfirmation;

        function handleSaveNoted(msg) {
            if (!msg || msg.indexOf('save_noted:') !== 0) return false;
            let name = msg.substring(11);
            try { name = decodeURIComponent(name); } catch (eN) {}
            showSaveConfirmation(name);
            return true;
        }
        window.handleSaveNoted = handleSaveNoted;

        if (window.chrome && window.chrome.webview) {
            window.chrome.webview.addEventListener('message', (event) => {
                const msg = event.data;
                if (!msg) return;

                if (msg.startsWith("init_themes:")) {
                    try {
                        const json = JSON.parse(msg.substring(12));
                        window.allThemes = json;
                        let startIdx = state.themeIndex || 0;
                        if (state.themeName && json && json.length) {
                            const byName = json.findIndex(t => t && t.Name === state.themeName);
                            if (byName >= 0) startIdx = byName;
                        }
                        if (json && json.length > startIdx) {
                            state.themeIndex = startIdx;
                            applyTheme(json[startIdx]);
                        } else if (json && json.length > 0) {
                            state.themeIndex = 0;
                            applyTheme(json[0]);
                        }
                    } catch(e) {}
                }
                else if (msg.startsWith("doc_ext:")) {
                    // What kind of document the next load is (01a-source.js highlighting).
                    setSourceDocExt(msg.substring(8));
                }
                else if (msg.startsWith("doc_gen:")) {
                    // Which document the host is putting on the page. Echoed back with
                    // every position report so a late one cannot be misattributed.
                    window.__docGen = parseInt(msg.substring(8), 10) || 0;
                    // A different document is arriving: anything armed for the last one is
                    // meaningless now. Belt and braces alongside the arm-time stamp.
                    try { cancelPositionReport(); } catch (e) {}
                }
                else if (msg.startsWith("restore_prefs:")) {
                    try {
                        const p = JSON.parse(msg.substring(14));
                        if (p) applySavedPrefs(p);
                    } catch(e) {}
                }
                else if (msg.startsWith("set_theme:")) {
                    const idx = parseInt(msg.substring(10));
                    if (window.allThemes && window.allThemes[idx]) {
                        state.themeIndex = idx;
                        state.themeName = window.allThemes[idx].Name || '';
                        applyTheme(window.allThemes[idx]);
                        scheduleSavePreferences();
                    }
                }
                else if (msg.startsWith("preview_theme:")) {
                    // Live theme editor preview — do not change themeIndex or prefs
                    try {
                        const t = JSON.parse(msg.substring(14));
                        if (t) applyTheme(t);
                    } catch (e) {}
                }
                else if (msg.startsWith("load_content_plain:")) {
                    try { cancelPositionReport(); } catch (eCP) {}
                    try { cancelResumeAt(); } catch (eCR) {}
                    finishLoadContent(msg.substring(19), false, true);
                }
                else if (msg.startsWith("load_content:")) {
                    // This document is being replaced; a position report armed by the
                    // one on screen must not be attributed to the one arriving.
                    try { cancelPositionReport(); } catch (eCP) {}
                    try { cancelResumeAt(); } catch (eCR) {}
                    const content = msg.substring(13);
                    finishLoadContent(content, false, false);
                }
                else if (msg.startsWith("docx_print_layout:")) {
                    // Settings > Word documents in print layout (11-print-layout.js).
                    if (window.tzPrintLayout) window.tzPrintLayout.setWanted(msg.substring(18) === '1');
                    return;
                }
                else if (msg.startsWith("pdf_theme_colours:")) {
                    if (typeof window.tzPdfSetThemed === 'function') window.tzPdfSetThemed(msg.substring(18) === '1');
                    return;
                }
                else if (msg.startsWith("pdf_edit_mode:")) {
                    // Edit > Annotate PDF (10-pdf.js).
                    if (typeof window.tzPdfEditMode === 'function') window.tzPdfEditMode(msg.substring(14));
                    return;
                }
                else if (msg.startsWith("pdf_saved:")) {
                    if (typeof window.tzPdfSaved === 'function') window.tzPdfSaved(msg.substring(10));
                    return;
                }
                else if (msg.startsWith("pdf_ocr:")) {
                    // Settings > Read text in scanned PDF pages (10-pdf.js).
                    if (typeof window.tzPdfSetOcr === 'function') window.tzPdfSetOcr(msg.substring(8) === '1');
                    return;
                }
                else if (msg.startsWith("pdf_export_ask:")) {
                    // File > Save Pages as Images / Save All Images in PDF (10-pdf.js).
                    if (typeof window.tzPdfExportAsk === 'function') window.tzPdfExportAsk(msg.substring(15));
                    return;
                }
                else if (msg.startsWith("pdf_export_run:")) {
                    if (typeof window.tzPdfExportRun === 'function') window.tzPdfExportRun(msg.substring(15));
                    return;
                }
                else if (msg.startsWith("pdf_export_cancel:")) {
                    if (typeof window.tzPdfExportCancel === 'function') window.tzPdfExportCancel(msg.substring(18));
                    return;
                }
                else if (msg.startsWith("pdf_export_result:")) {
                    // A test run's whole result (host and viewer parts summed), which the host
                    // sends only under --debug in place of its dialog.
                    try { window.__tzExportResult = JSON.parse(msg.substring(18)); } catch (e) { }
                    return;
                }
                else if (msg.startsWith("pdf_zoom:")) {
                    // Zoom on a PDF scales the PDF, not the page (host ZoomBy).
                    if (typeof window.tzPdfZoom === 'function') window.tzPdfZoom(msg.substring(9));
                    return;
                }
                else if (msg.startsWith("load_pdf:")) {
                    // A PDF, read here by PDF.js (10-pdf.js).
                    // "<url>[|page=<n>][|cols=<1|2>][|scroll=<scroll|pagination>][|zoom=<scale>]": where the
                    // reader was, the tab's own layout (host DocTab.Columns / .Scroll), and a zoom
                    // set by hand on this PDF, 0 for the fit.
                    try { cancelPositionReport(); } catch (eCP) {}
                    try { cancelResumeAt(); } catch (eCR) {}
                    const parts = msg.substring(9).split('|');
                    const spec = parts.shift();
                    let page = 1;
                    const view = {};
                    parts.forEach(function (p) {
                        const eq = p.indexOf('=');
                        const k = p.substring(0, eq), v = p.substring(eq + 1);
                        if (k === 'page') page = parseInt(v, 10) || 1;
                        else if (k === 'cols') view.cols = parseInt(v, 10) === 2 ? 2 : 1;
                        else if (k === 'scroll') view.scroll = v === 'pagination' ? 'pagination' : 'scroll';
                        else if (k === 'zoom') view.zoom = parseFloat(v) || 0;
                    });
                    if (typeof window.tzOpenPdf === 'function') window.tzOpenPdf(spec, page, view);
                    return;
                }
                else if (msg.startsWith("fetch_and_load_book:")) {
                    // This document is being replaced; a position report armed by the
                    // one on screen must not be attributed to the one arriving.
                    try { cancelPositionReport(); } catch (eCP) {}
                    try { cancelResumeAt(); } catch (eCR) {}
                    // A book arrives as a staged JSON payload rather than through the
                    // message channel: an omnibus is tens of megabytes of markup.
                    // "<url>" or "<url>|at=<block>", the latter being where this reader was
                    // when the book was last closed.
                    let spec = msg.substring(20);
                    let resumeAt = -1;
                    const atPos = spec.indexOf('|at=');
                    if (atPos >= 0) {
                        resumeAt = parseInt(spec.substring(atPos + 4), 10);
                        spec = spec.substring(0, atPos);
                        if (!isFinite(resumeAt)) resumeAt = -1;
                    }
                    const url = spec;
                    const bookGen = window.__docGen;
                    window._isFetching = true;
                    fetch(url, { cache: 'no-store' })
                        .then(function (r) {
                            if (!r.ok) throw new Error('fetch ' + r.status);
                            return r.text();
                        })
                        .then(function (json) {
                            window._isFetching = false;
                            // Another document was sent while this one was on its way: it
                            // is not what the tab shows any more.
                            if (window.__docGen !== bookGen) return;
                            const ok = loadBookPayload(json, resumeAt);
                            if (!ok) { try { takePendingViewProfile(true); } catch (eVp) {} }
                            if (ok && resumeAt > 0 && resumeAt < DocumentModel.blocks.length) {
                                // After the layout, not with it: the book has to be
                                // paginated before a block can be put on a page, and
                                // windowing may still be mounting the chunk it lands in.
                                scheduleResumeAtBlock(resumeAt);
                            }
                            try { postMsg(ok ? 'load_done' : 'load_failed:book'); } catch (e0) {}
                        })
                        .catch(function (err) {
                            window._isFetching = false;
                            // The book is not coming; its look still belongs to this tab.
                            try { takePendingViewProfile(true); } catch (eVp) {}
                            try { console.error('TypoZen fetch_and_load_book failed', err); } catch (e) {}
                            try { postMsg('load_failed:' + String(err && err.message ? err.message : err)); } catch (e2) {}
                        });
                    return;
                }
                else if (msg.startsWith("fetch_and_load:")) {
                    // This document is being replaced; a position report armed by the
                    // one on screen must not be attributed to the one arriving.
                    try { cancelPositionReport(); } catch (eCP) {}
                    try { cancelResumeAt(); } catch (eCR) {}
                    // Optional trailing |at=<block>, |plain=1 and |dirty=1 (unsaved text).
                    let spec = msg.substring(15);
                    let resumeAt = -1;
                    let forcePlain = false;
                    let markDirty = false;
                    // Parse flags from the end (order flexible).
                    for (;;) {
                        const cut = Math.max(spec.lastIndexOf('|at='), spec.lastIndexOf('|plain='), spec.lastIndexOf('|dirty='));
                        if (cut < 0) break;
                        const flag = spec.substring(cut + 1);
                        spec = spec.substring(0, cut);
                        if (flag.indexOf('at=') === 0) {
                            resumeAt = parseInt(flag.substring(3), 10);
                            if (!isFinite(resumeAt)) resumeAt = -1;
                        } else if (flag.indexOf('plain=') === 0) {
                            forcePlain = flag.substring(6) === '1';
                        } else if (flag.indexOf('dirty=') === 0) {
                            markDirty = flag.substring(6) === '1';
                        } else break;
                    }
                    const url = spec;
                    const loadGen = window.__docGen;
                    window._isFetching = true;
                    fetch(url, { cache: 'no-store' })
                        .then(function (r) {
                            if (!r.ok) throw new Error('fetch ' + r.status);
                            return r.text();
                        })
                        .then(function (content) {
                            window._isFetching = false;
                            // As for a book above: another document was sent meanwhile.
                            if (window.__docGen !== loadGen) return;
                            finishLoadContent(content, markDirty, forcePlain);
                            if (resumeAt > 0) scheduleResumeAtBlock(resumeAt);
                            applyTabCaret();
                            try { postMsg('load_done'); } catch (e0) {}
                        })
                        .catch(function (err) {
                            window._isFetching = false;
                            try { takePendingViewProfile(true); } catch (eVp) {}
                            try {
                                console.error('TypoZen fetch_and_load failed', err);
                            } catch (e) {}
                            try {
                                postMsg('load_failed:' + String(err && err.message ? err.message : err));
                            } catch (e2) {}
                        });
                }
                else if (msg.startsWith("resume_at:")) {
                    // After an inline load_content: host already has the path; jump when laid out.
                    const resumeAt = parseInt(msg.substring(10), 10);
                    if (isFinite(resumeAt) && resumeAt > 0) scheduleResumeAtBlock(resumeAt);
                }
                else if (msg.startsWith("caret_at:")) {
                    // The tab's own caret, after its text and resume_at. A text still being
                    // fetched takes it when it lands.
                    setTabCaret(msg.substring(9));
                    applyTabCaret();
                    // A medium document is still being built: once more when it is.
                    if (!_resumeAtTimer) _resumeAtTimer = setTimeout(function () { _resumeAtTimer = null; applyTabCaret(); }, 450);
                }
                else if (msg.startsWith("definition:")) {
                    // "definition:<installed 0|1>	<word>	<text>	<synonyms>	<answered as>	<pronunciation>"
                    const parts = msg.substring(11).split('	');
                    try { showDefinition(parts[1] || '', parts[2] || '', parts[0] === '1', parts[3] || '', parts[4] || '', parts[5] || ''); }
                    catch (eDf) {}
                }
                else if (msg.startsWith("spell_hits:")) {
                    // Both views' checks, by request id (spellCheckTexts in 02-layout.js).
                    try { if (typeof applySpellHits === 'function') applySpellHits(msg.substring(11)); }
                    catch (eSp) {}
                }
                else if (msg.startsWith("spell_suggestions:")) {
                    // Suggestions for the one underlined word the reader selected.
                    try { if (typeof window.applySpellSuggestions === 'function') window.applySpellSuggestions(msg.substring(18)); }
                    catch (eSs) {}
                }
                else if (msg.startsWith("marks_load:")) {
                    // This document's stored marks. Deferred a beat: the host sends it in the
                    // same breath as the content, and resolving a fingerprint against a model
                    // that has not been built yet would unresolve every one of them.
                    const payload = msg.substring(11);
                    setTimeout(function () {
                        try { loadMarksPayload(payload); } catch (eMl) {}
                    }, 0);
                }
                else if (msg.startsWith("external_find:")) {
                    // Phase 6 (ZenSeek): external_find:<url-encoded query>|match=N
                    applyExternalFind(msg.substring(14));
                }
                else if (msg.startsWith("external_goto_line:")) {
                    // Phase 6: 1-based hard line (ZenSeek's 0-based line + 1).
                    const line = parseInt(msg.substring(19), 10);
                    if (isFinite(line) && line >= 1) applyExternalGotoLine(line);
                }
                else if (msg == "tts_finished") {
                    // Native speech reached the end: put Play/Stop back to Play, the same
                    // state the toolbar button is given by the host.
                    try { if (typeof nativeTTSFinished === 'function') nativeTTSFinished(); } catch (eT) {}
                }
                else if (msg.startsWith("cmd:narrate_failed")) {
                    try { if (window.narrateFailed) window.narrateFailed(msg.substring(19)); } catch (eF) {}
                }
                else if (msg.startsWith("cmd:narrator_starting:")) {
                    try { if (window.setNarratorStarting) window.setNarratorStarting(msg.substring(22)); } catch (eS) {}
                }
                else if (msg.startsWith("cmd:narrate:")) {
                    // The sidecar is up; the page does the rest.
                    try {
                        if (typeof window.startQwenNarration === 'function') {
                            window.startQwenNarration(msg.substring(12));
                        }
                    } catch (eN) {}
                }
                else if (msg.startsWith("cmd:narrator_settings:")) {
                    // Voice, style, speed and this book's cast, from Narrator Manager.
                    try { if (typeof window.setNarratorSettings === 'function') window.setNarratorSettings(msg.substring(22)); } catch (eS) {}
                }
                else if (msg.startsWith("cmd:narrate_warm:")) {
                    // The narrator was started ahead of use: render the passage on screen.
                    try { if (typeof window.warmNarration === 'function') window.warmNarration(msg.substring(17)); } catch (eW) {}
                }
                else if (msg === "cmd:narration_stop") {
                    // Clear Stored Data is about to delete the audio and stop the narrator.
                    try { if (typeof window.stopNarration === 'function') window.stopNarration(); } catch (eX) {}
                }
                else if (msg === "cmd:narrator_cast_scan") {
                    // Narrator Manager asks who speaks in this book; the answer goes back as
                    // host_narrator_cast.
                    try { if (typeof window.narrationCastScan === 'function') window.narrationCastScan(); } catch (eC) {}
                }
                else if (msg === "cmd:narrator_cast_gemini") {
                    // Narrator Manager asks for dialogue excerpts for Gemini Script Director.
                    try { if (typeof window.narrationGeminiPayload === 'function') window.narrationGeminiPayload(); } catch (eG) {}
                }
                else if (msg === "cmd:narrator_chapter_info") {
                    // Narrator Manager asks for the current chapter's block range and dialogue count.
                    try { if (typeof window.narrationChapterInfo === 'function') window.narrationChapterInfo(); } catch (eI) {}
                }
                else if (msg === "cmd:narrator_script_done") {
                    try { if (typeof window.narratorScriptDone === 'function') window.narratorScriptDone(); } catch (eD) {}
                }
                else if (msg.startsWith("cmd:narrator_script_merge:")) {
                    // Background chapter script arrived; merge into _narrCastScript without interrupting playback.
                    try { if (typeof window.mergeNarratorScript === 'function') window.mergeNarratorScript(msg.substring(26)); } catch (eM) {}
                }
                else if (msg.startsWith("cmd:narrator_trial:")) {
                    // Narrator Manager' Try it; answers come back as host_narrator_trial.
                    try { window.narrationTrial(msg.substring(19)); } catch (eT) {}
                }
                else if (msg === "cmd:narrator_trial_stop") {
                    try { window.narrationTrialStop(); } catch (eT) {}
                }
                else if (msg === "cmd:narrator_trial_selection") {
                    try { window.narrationTrialSelection(); } catch (eT) {}
                }
                else if (msg.startsWith("cmd:narr_monitor:")) {
                    // The narration monitor opened or closed: report each piece as it plays, or stop.
                    try { window.setNarrMonitor(msg.substring(17) === "on"); } catch (eM) {}
                }
                else if (msg.startsWith("cmd:narrator_status:")) {
                    // Starting the narrator can take a minute the first time. Say so, rather
                    // than leave a menu click looking like it did nothing.
                    try {
                        const text = msg.substring(20);
                        if (!text) {
                            document.getElementById('kokoro-status')?.remove();
                            if (window.setNarratorStarting) window.setNarratorStarting(null);
                        }
                        // While reading, the bar's caption says it (cmd:narrator_starting).
                        else if (window.tzReadBarLive && window.tzReadBarLive()) { }
                        else if (typeof showKokoroStatus === 'function') showKokoroStatus(text);
                    } catch (eS) {}
                }
                else if (msg.startsWith("cmd:kokoro_extension:")) {
                    // Where the installed speech engine lives, or "none". The page loads
                    // nothing until this says there is something to load.
                    try {
                        if (typeof window.setKokoroExtension === 'function') {
                            window.setKokoroExtension(msg.substring(21));
                        }
                    } catch (eT) {}
                }
                else if (msg.startsWith("cmd:kokoro_voice:")) {
                    const voicePayload = msg.substring(17);
                    const parts = voicePayload.split(":");
                    const voice = parts[0];
                    const friendly = parts.length > 1 ? parts.slice(1).join(":") : "";
                    try { if (typeof window.setKokoroVoice === 'function') window.setKokoroVoice(voice, friendly); } catch (eT) {}
                }
                else if (msg.startsWith("cmd:kokoro_sample:")) {
                    const payload = msg.substring(18);
                    const idx1 = payload.indexOf(':');
                    if (idx1 > 0) {
                        const speedStr = payload.substring(0, idx1);
                        const idx2 = payload.indexOf(':', idx1 + 1);
                        if (idx2 > 0) {
                            const voiceId = payload.substring(idx1 + 1, idx2);
                            const text = payload.substring(idx2 + 1);
                            const speed = parseFloat(speedStr) || 1.0;
                            try { if (typeof window.playKokoroSample === 'function') window.playKokoroSample(text, voiceId, speed); } catch(e){}
                        }
                    }
                }
                else if (msg == "stats_refresh") {
                    // Coming back to a document tab from a PDF or an image. The host
                    // blanked the counts for the native surface and cannot refill them
                    // itself -- word count, line and characters are the page's to know.
                    updateStatsNow();
                    try { if (typeof updateOutline === 'function') updateOutline(); } catch (eO) {}
                }
                else if (msg == "mark_dirty") {
                    // Host restored an unsaved session buffer — force dirty without changing text.
                    // lastSavedContent must never equal a real serialize (empty doc is valid content).
                    state.lastSavedContent = '\0__session_unsaved__';
                    updateStatsNow();
                }
                else if (msg.startsWith("image_data:")) {
                    // image_data:<relative path>\n<data uri>
                    const body = msg.substring(11);
                    const nl = body.indexOf('\n');
                    if (nl > 0) tzApplyImageData(body.slice(0, nl), body.slice(nl + 1));
                }
                else if (msg.startsWith("image_missing:")) {
                    // The host cannot serve that picture (no such file, not an image, too big).
                    tzImageMissing(msg.substring(14));
                }
                else if (msg.startsWith("insert_image:")) {
                    // Host saved the image beside the document and gave us a relative path.
                    const rel = msg.substring(13);
                    if (rel) {
                        // The round trip through the host can leave the caret nowhere (a
                        // dialog, or WPF chrome taking focus). Land it somewhere real
                        // rather than dropping the image on the floor.
                        try {
                            const sel = window.getSelection();
                            const inEditor = sel && sel.anchorNode && editor.contains(sel.anchorNode);
                            if (!inEditor && state.mode !== 'source') {
                                const blocks = editor.querySelectorAll('.block');
                                const last = blocks.length ? blocks[blocks.length - 1] : createBlock('');
                                focusBlock(last, (last.getAttribute('data-raw') || '').length);
                            }
                        } catch (e) {}
                        // ONE atomic history step whose committed state is what you end up
                        // looking at. Previously the text insert was committed and the
                        // re-render happened afterwards in a setTimeout, so undo restored a
                        // state that disagreed with the screen and the image appeared to
                        // survive being undone.
                        const sel2 = window.getSelection();
                        const blk = (sel2 && sel2.anchorNode ? getAncestorBlock(sel2.anchorNode) : null)
                            || currentActiveBlock
                            || editor.querySelector('.block');
                        if (blk) {
                            HistoryManager.beginEdit();
                            const before = getBlockRaw(blk) || '';
                            writeBlockRaw(blk, before + '![](' + rel + ')');
                            window.isProgrammaticFocus = true;
                            focusBlock(blk, (blk.getAttribute('data-raw') || '').length);
                            updateStatsNow();
                            updateOutline();
                            HistoryManager.commitEdit();
                        }
                    }
                }
                else if (msg === "doc_folder_mapped") {
                    // No-op. This used to re-render the WHOLE document so relative images
                    // could resolve through the newly mapped host — a full reload on every
                    // file open, for nothing. Images are fetched as bytes now, so there is
                    // nothing to re-resolve.
                }
                else if (msg.startsWith("paste_text:")) {
                    // Paste as Plain Text (Edit menu, right-click, Ctrl+Shift+V): the words only.
                    pasteLikeCtrlV('', msg.substring(11), true);
                }
                else if (msg.startsWith("paste_rich:")) {
                    // The menus' Paste: the clipboard's HTML and plain text, pasted exactly as
                    // Ctrl+V pastes them (pasteLikeCtrlV).
                    try {
                        const p = JSON.parse(msg.substring(11));
                        pasteLikeCtrlV(p.html || '', p.text || '', false);
                    } catch (eP) {}
                }
                else if (msg == "new_document") {
                    // This document is being replaced; a position report armed by the
                    // one on screen must not be attributed to the one arriving.
                    try { cancelPositionReport(); } catch (eCP) {}
                    try { cancelResumeAt(); } catch (eCR) {}
                    try { takePendingViewProfile(); } catch (eVp) {}
                    try { recoveryDocumentLoaded(); } catch (eRc) {}
                    // Empty on purpose. Fake "Untitled Document" / "Start typing here..."
                    // was real markdown: deleting it still left a CSS ::before on the
                    // block (the 10px gutter rail) that innerText then saved as the file.
                    loadMarkdownContent('', { replaceBook: true });
                    try {
                        state.lastSavedContent = (typeof DocumentModel !== 'undefined')
                            ? DocumentModel.toMarkdown() : '';
                    } catch (eU) { state.lastSavedContent = ''; }
                    if (state.mode === 'source') {
                        sourceEditor.value = state.lastSavedContent;
                        requestAnimationFrame(resizeSourceEditor);
                    }
                    try {
                        if (typeof invalidateSearchForDocumentChange === 'function')
                            invalidateSearchForDocumentChange();
                    } catch (eInv) {}
                    updateStatsNow();
                }
                else if (msg.startsWith("rewrite_image_links:")) {
                    // The first save moved images pasted while untitled beside the document:
                    // "<old>\t<new>" per line. Rewrite them in the model and on screen before
                    // save_success records this text as saved.
                    const pairs = msg.substring(20).split('\n').map(l => l.split('\t')).filter(p => p.length === 2 && p[0]);
                    const swap = (s) => { let t = s; for (const p of pairs) t = t.split(p[0]).join(p[1]); return t; };
                    try {
                        if (state.mode === 'source' && sourceEditor) sourceEditor.value = swap(sourceEditor.value);
                        for (let i = 0; i < DocumentModel.blocks.length; i++) {
                            const raw = String(DocumentModel.blocks[i].raw == null ? '' : DocumentModel.blocks[i].raw);
                            const next = swap(raw);
                            if (next === raw) continue;
                            DocumentModel.setBlockRaw(i, next);
                            const el = document.querySelector('#editor .block[data-model-index="' + i + '"]');
                            if (el) { el.setAttribute('data-raw', next); renderBlockPreview(el, next); }
                        }
                    } catch (eR) {}
                }
                else if (msg == "save_success") {
                    state.lastSavedContent = getMarkdownContent(false);
                    updateStatsNow();
                }
                else if (msg.startsWith("save_noted:")) {
                    handleSaveNoted(msg);
                }
                else if (msg == "export_html") {
                    const html = generateExportHtml();
                    postMsg("export_html_content:" + html);
                }
                else if (msg.startsWith("table:")) {
                    // Table edits act on the table holding the caret. WPF has focus while
                    // the menu is open, so the frozen selection is what we go on.
                    const spec = msg.substring(6).split(':');
                    applyTableOp(spec[0], spec.length > 1 ? spec[1] : null);
                }
                else if (msg.startsWith("cmd:")) {
                    handleCommand(msg.substring(4));
                }
                else if (msg.startsWith("fmt:")) {
                    // WPF already stole focus — do not re-read live selection
                    freezeFormatSelection();
                    applyFormatting(msg.substring(4));
                }
            });
        }

        // --- THEME APPLIER ---

        /**
         * @param {Object} t the theme
         * @param {Object} [opts] {direct: true} sets the font and size straight onto the root
         *   instead of through applySpacing's re-anchor. For a view profile, which either
         *   arrives with a document about to be laid out (nothing to re-anchor) or re-anchors
         *   once for all its properties itself.
         */
        function applyTheme(t, opts) {
            const root = document.documentElement.style;
            const bg = t.Bg || '#18181B';
            const tx = t.Tx || '#F4F4F5';
            const accent = t.Accent || t.Hi || '#3B82F6';
            const font = t.FontFamily || t.FN || "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif";

            let isLight = false;
            if (bg.startsWith('#') && bg.length >= 7) {
                const r = parseInt(bg.substr(1, 2), 16) || 0;
                const g = parseInt(bg.substr(3, 2), 16) || 0;
                const b = parseInt(bg.substr(5, 2), 16) || 0;
                isLight = (r * 0.299 + g * 0.587 + b * 0.114) > 130;
            }

            let isAccentLight = false;
            let ar = 0, ag = 0, ab = 0;
            if (accent.startsWith('#') && accent.length >= 7) {
                const r = parseInt(accent.substr(1, 2), 16) || 0;
                const g = parseInt(accent.substr(3, 2), 16) || 0;
                const b = parseInt(accent.substr(5, 2), 16) || 0;
                ar = r; ag = g; ab = b;
                isAccentLight = (r * 0.299 + g * 0.587 + b * 0.114) > 130;
            }

            root.setProperty('--bg', bg);
            root.setProperty('--tx', tx);
            root.setProperty('--accent', accent);
            // WCAG 3.0 APCA contrast calculation for the accent text.
            // Priority 1: Theme background (Bg) punches through for ambient cohesion if |Lc| >= 50.
            // Fallback: True Black or True White, whichever has higher |Lc|.
            root.setProperty('--accent-tx', (function () {
                const toY = (r, g, b) => 0.2126729 * Math.pow(r/255, 2.4) + 0.7151522 * Math.pow(g/255, 2.4) + 0.0721750 * Math.pow(b/255, 2.4);
                const calcLc = (txtY, bgY) => {
                    bgY = Math.max(bgY, 0.022);
                    txtY = Math.max(txtY, 0.022);
                    if (Math.abs(bgY - txtY) < 0.0005) return 0;
                    if (bgY > txtY) {
                        const sapc = (Math.pow(bgY, 0.56) - Math.pow(txtY, 0.57)) * 1.14;
                        return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
                    } else {
                        const sapc = (Math.pow(bgY, 0.65) - Math.pow(txtY, 0.62)) * 1.14;
                        return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
                    }
                };

                const hiY = toY(ar, ag, ab);
                
                let bgY = 0;
                if (bg.startsWith('#') && bg.length >= 7) {
                    const br = parseInt(bg.substr(1, 2), 16) || 0;
                    const bg_g = parseInt(bg.substr(3, 2), 16) || 0;
                    const bb = parseInt(bg.substr(5, 2), 16) || 0;
                    bgY = toY(br, bg_g, bb);
                    if (Math.abs(calcLc(bgY, hiY)) >= 50) return bg;
                }

                const LcBlack = calcLc(0, hiY);
                const LcWhite = calcLc(1.0, hiY);
                return Math.abs(LcBlack) > Math.abs(LcWhite) ? '#000000' : '#FFFFFF';
            })());
            // Search highlighting is built from the theme accent, not from a fixed amber.
            // It used to be hardcoded #f59e0b over rgba(255,180,0,.45), which happened to
            // look deliberate on one or two light themes and arbitrary everywhere else --
            // the same "fix it in the palette, not around it" point the theme contrast work
            // settled. --find-soft, the accent at low alpha, is the faint wash under every
            // match (the current one has --accent-bg), and the only mark on a PDF, whose text
            // layer is invisible and so cannot take the accent as text colour.
            (function () {
                let rr = 0, gg = 0, bb = 0;
                if (/^#[0-9a-f]{6}$/i.test(accent)) {
                    rr = parseInt(accent.substr(1, 2), 16);
                    gg = parseInt(accent.substr(3, 2), 16);
                    bb = parseInt(accent.substr(5, 2), 16);
                }
                // A touch stronger on dark themes: the same alpha reads fainter against a
                // dark background than a light one.
                // Faint: the match text is the accent too, and both the current match's
                // wash (28%) and selection (32%) must stay stronger than this.
                const a = isLight ? 0.14 : 0.18;
                root.setProperty('--find-soft', 'rgba(' + rr + ',' + gg + ',' + bb + ',' + a + ')');
            })();
            // The highlighter (--mark-hue: marks and highlights) is the theme's second
            // colour, Hi2, chosen per palette in TypoZen_Themes.json and editable in
            // Customise Theme. It has to differ from the accent, which is selection and
            // search, and on dark themes it is not a yellow: a see-through yellow over a
            // dark background comes out brown. Amber only for a theme that predates Hi2.
            root.setProperty('--mark-hue',
                /^#[0-9a-f]{6}$/i.test(t.Hi2 || '') ? t.Hi2 : '#E8A33D');
            // Theme font size (FS) — with sane clamp; CSS body uses var(--fs)
            let fs = parseInt(t.FS != null ? t.FS : (t.FontSize != null ? t.FontSize : 16), 10);
            if (isNaN(fs) || fs < 10) fs = 14;
            if (fs > 28) fs = 28;
            // Font and size re-break every line, so they go through applySpacing: read the
            // block on screen, change, seek back to it. Setting them straight onto the root
            // repaginated underneath the reader and left them wherever the old page NUMBER
            // now fell -- a theme with a larger size landed pages away from the paragraph
            // they had been reading. Only the two properties that move text; the colours
            // below cannot change a line break.
            //
            // Not on the first application: at startup there is no page being read yet,
            // and the resume logic owns where the reader is put.
            const metrics = {};
            if (root.getPropertyValue('--font') !== font) metrics['--font'] = font;
            if (root.getPropertyValue('--fs') !== fs + 'px') metrics['--fs'] = fs + 'px';
            const firstApply = !root.getPropertyValue('--fs');
            const direct = !!(opts && opts.direct);
            if (Object.keys(metrics).length && !firstApply && !direct && typeof applySpacing === 'function') {
                applySpacing(metrics);
            } else {
                Object.keys(metrics).forEach(function (k) { root.setProperty(k, metrics[k]); });
            }
            
            root.setProperty('--surface', t.Surface || (isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.05)'));
            root.setProperty('--border', t.Border || (isLight ? 'rgba(0, 0, 0, 0.18)' : 'rgba(255, 255, 255, 0.18)'));
            root.setProperty('--tx-muted', t.TxMuted || (isLight ? 'rgba(0, 0, 0, 0.55)' : 'rgba(255, 255, 255, 0.55)'));
            // A quiet neutral fill, for surfaces that must NOT take the accent: the band
            // under the focused block, and table chrome. Both sit in the document, where
            // the accent already means "search match" -- tinting them would put two
            // washes of one hue in one surface saying two different things. Neutral here
            // is a choice, not a leftover: the focused band marks a block's extent, which
            // is structure, not emphasis.
            //
            // It is the theme's own text colour at low alpha, not black or white: the
            // second step of the tint scale in typozen.css (hover < focused < paragraph
            // being read < selection), which is all one wash of --tx at rising strength.
            // Pure black on Solarized Light's cream reads grey-green; its own ink does not.
            root.setProperty('--fill-quiet', (function () {
                const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(tx);
                const a = 0.08;
                if (!m) return isLight ? 'rgba(0, 0, 0, ' + a + ')' : 'rgba(255, 255, 255, ' + a + ')';
                return 'rgba(' + parseInt(m[1], 16) + ', ' + parseInt(m[2], 16) + ', ' + parseInt(m[3], 16) + ', ' + a + ')';
            })());

            // The selected row: the accent at the shell's own selection alpha, so a
            // selected row in the sidebar and a selected button in the toolbar are the
            // same colour rather than two guesses at one.
            //
            // No theme has ever defined AccentBg, so this fell through to a neutral grey
            // for all 26 of them and the accent never reached a single filled surface,
            // only strokes and text. That left the hierarchy inverted: hover is
            // rgba(128,128,128,0.16) and selection was 0.06, so passing the mouse over a
            // row made it look more chosen than the row that was.
            //
            // 0.282 is 0x48/255 -- SelectionFillAlpha in TypoZen_App.cs, which paints the
            // Mode, Column and Scroll buttons. Not a number picked here: it is the
            // smallest alpha at which all the themes clear a 1.25 contrast ratio against
            // their own surface, and tests/theme-contrast-selftest.mjs holds it. That
            // test also records that 0x28 (16%) was measured and rejected as too faint
            // for every theme, which is exactly the value this first shipped with.
            //
            // Translucent, and that is the whole correction. The first version mixed the
            // accent into --bg and painted the result opaque, which is wrong wherever the
            // ground is not --bg: the sidebar sits on --surface, so a colour computed
            // against the page background landed on it as a distinctly lighter, bluer
            // patch instead of a tint of what was already there. An alpha composites with
            // whatever it is actually on, which is why the shell uses one.
            root.setProperty('--accent-bg', t.AccentBg || (function () {
                if (!/^#[0-9a-f]{6}$/i.test(accent)) {
                    return isLight ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.08)';
                }
                const ch = (o) => parseInt(accent.substr(o, 2), 16);
                return 'rgba(' + ch(1) + ',' + ch(3) + ',' + ch(5) + ',0.282)';
            })());
            root.setProperty('--code-bg', t.CodeBg || 'rgba(128, 128, 128, 0.15)');
            root.setProperty('--quote-bg', t.QuoteBg || 'rgba(128, 128, 128, 0.08)');
        }

        function postViewFlags() {
            postMsg('view_flags:focus=' + (state.focusMode ? '1' : '0')
                + ',typewriter=' + (state.typewriterMode ? '1' : '0'));
        }

        /**
         * Write a spacing custom property and put the reader back where they were.
         *
         * Taller lines mean fewer of them per page, so the page a reader is on is not the
         * page their paragraph is on once the value changes -- and the total moves under
         * them too. The ResizeObserver that normally re-anchors cannot help here: it only
         * fires on a width change, and spacing changes height. So this does the same three
         * things by hand: relayout for the new stride, retire the page count, and seek back
         * to the block that was on screen.
         *
         * Reads the page rather than _readingAnchor, which is the opposite way round from
         * the column-switch path, and deliberately. That variable is a memory of where the
         * reader was when the layout last changed under them; it is not refreshed by every
         * page turn, so after a few turns it names a page they left long ago. A spacing
         * change is different -- the reader is looking at the text at this moment, and the
         * DOM is the only thing that knows which text that is. Trusting the remembered
         * value here threw the reader back to wherever the last relayout had put them.
         *
         * The one exception is the text the previous spacing change anchored on, and only
         * while it is still on screen. A seek lands on the page holding that text, which
         * can open with the tail of an earlier paragraph; reading the page afresh on the
         * next change anchored on that tail instead, and each change walked the reader back
         * a page (22px then 14px in 2-Col: the paragraph ended up on the page after the
         * view). Still on screen means no page has been turned since, so it is still what
         * they were reading.
         */
        let _spacingSeekToken = 0;
        let _spacingText = null;

        /**
         * Scrolling Preview: the first block of text in view, and where it stands. Every line
         * above it changes height with the spacing or the text size, so without this the text
         * being read slid away -- ten paragraphs in a long file (2026-12-24).
         */
        function scrollingBlockAtTop() {
            if (state.mode === 'source' || !mainContainer || !editor || mainContainer.scrollTop < 1) return null;
            const edge = mainContainer.getBoundingClientRect().top;
            for (let el = editor.firstElementChild; el; el = el.nextElementSibling) {
                if (!el.classList.contains('block') || !el.firstChild) continue;   // an empty line is not read
                const r = el.getBoundingClientRect();
                if (r.bottom > edge + 1) return { el: el, top: r.top, edge: edge };
            }
            return null;
        }

        /** Put that block back where it stood. */
        function holdScrollingBlock(was) {
            if (!was) return;
            const mi = DocumentModel.modelIndexOfEl(was.el);
            // A long file scrolls by its height map, which still holds the old heights: the
            // next scroll event would read the position from it and move the view again. So
            // the mounted window is measured first, held on this block.
            if (DocumentModel.virtEnabled && mi >= 0)
                mountVirtWindow(false, { anchorIndex: mi, anchorOffset: Math.round(was.edge - was.top) });
            const el = was.el.isConnected ? was.el : editor.querySelector('.block[data-model-index="' + mi + '"]');
            const moved = el ? el.getBoundingClientRect().top - was.top : 0;
            if (Math.abs(moved) >= 1) mainContainer.scrollTop += moved;
        }

        /**
         * @param {Object<string,string>} props one or more custom properties, applied
         *   together. Together matters: the anchor is read before anything changes, and
         *   reading it forces layout. Setting justification and hyphenation in two calls
         *   would take the second anchor from a page the first change had already
         *   re-broken, so the reader would be returned to where the half-applied state
         *   happened to put them rather than to where they were reading.
         */
        /* @param {Function} [change] further changes to make at the same moment -- after the
         *   anchor is read, before the relayout -- so a view profile's theme, margins and text
         *   size share this one re-anchor rather than running a chain each. */
        function applySpacing(props, change) {
            const anchor = isPaginatedLayout() ? topLeftModelIndexTwoCol() : -1;
            // Read with the block, before anything changes: the character is what the
            // reader is looking at, the block only where it is safe to fall back to.
            let textAt = null;
            if (isPaginatedLayout()) {
                textAt = (_spacingText && textPositionOnScreen(_spacingText))
                    ? _spacingText : firstVisibleTextPosition();
            }
            _spacingText = textAt;
            const scrolled = isPaginatedLayout() ? null : scrollingBlockAtTop();
            Object.keys(props).forEach(function (p) {
                document.documentElement.style.setProperty(p, props[p]);
            });
            if (typeof change === 'function') { try { change(); } catch (eCh) {} }
            if (!isPaginatedLayout()) {
                holdScrollingBlock(scrolled);
                return;
            }

            // Twice, because once is not enough and measurably so. The first seek runs
            // against a multi-column flow that has been told its lines are taller but has
            // not finished re-breaking on it, so it computes the right page number from
            // stale geometry and leaves the view three pages back -- page counter correct,
            // reader in the wrong place. The second, on the settle chain the column switch
            // already uses, sees the real layout and lands. Keeping the first is what stops
            // the page jumping visibly in between.
            //
            // The chain's seeks are scheduled out to 400ms (COLUMN_SETTLE_DELAYS_MS), and each
            // then waits for the geometry to stop moving before it lands, which is long enough
            // for the reader to have turned a page or grabbed the scrubber; a correction that fires
            // after that would drag them back to a paragraph they have left. So it stands
            // down on two conditions: a newer spacing change, and the reader taking over.
            // Their movement is newer than our correction.
            //
            // "Taking over" is input -- a wheel, a key, a press. It used to be inferred
            // from scrollLeft: note where the view was after each seek and treat any
            // difference as the reader moving. But goToPageHoldingBlock moves the view a
            // few frames AFTER it is called, so the position noted was the old one, the
            // chain's own first move then read as the reader's, and the corrections still
            // due were cancelled -- measured: the last seek ran at ~240ms and the 400ms step
            // never did. Whatever the
            // first, least-settled seek chose became final -- close to the paragraph, on
            // the wrong page, which is how it was reported after a theme change.
            const token = ++_spacingSeekToken;
            let readerMoved = false;
            const onReader = function () { readerMoved = true; };
            const readerEvents = ['wheel', 'keydown', 'pointerdown', 'touchstart'];
            readerEvents.forEach(function (ev) {
                window.addEventListener(ev, onReader, { capture: true, passive: true });
            });
            setTimeout(function () {
                readerEvents.forEach(function (ev) {
                    window.removeEventListener(ev, onReader, { capture: true });
                });
            }, 3000);
            const seek = function () {
                if (token !== _spacingSeekToken) return;
                if (readerMoved) {
                    _spacingSeekToken++;
                    return;
                }
                try {
                    PageGeometry.relayout();
                    // A full invalidate here, deliberately: the seek below remounts the range at
                    // once, and the remount re-runs the book text-size correction a new theme
                    // size needs. (It never leaves a stale range, unlike the resize handler.)
                    PageMap.invalidate(); try { if (typeof PageChunks !== 'undefined') PageChunks.invalidate(); } catch (e) {}
                    // The block holding the character, so windowing mounts the range the
                    // text is in; then the character itself, for this jump only.
                    const target = (textAt && textAt.block >= 0) ? textAt.block : anchor;
                    if (target >= 0) {
                        goToPageHoldingBlock(target);
                        holdTextForCurrentGoto(textAt);
                    } else {
                        PageGeometry.snap();
                    }
                    updatePageIndicator();
                } catch (e) {}
            };
            seek();
            if (typeof scheduleColumnSettle === 'function') scheduleColumnSettle(seek);
            // A theme can change the font FAMILY, and a face not yet used is loaded
            // asynchronously; the layout it produces can arrive after the chain has looked.
            // One more seek once it has.
            try {
                if (document.fonts && document.fonts.ready) document.fonts.ready.then(seek);
            } catch (eF) {}
        }

        // --- VIEW PROFILE: a document type's whole look, in one step ---
        //
        // Theme, margins, justification, line and paragraph spacing and text size all re-break
        // every line. The host used to send them as six commands after a document was already
        // on screen (a book only at load_done), and each ran its own relayout and seek-back
        // chain: switching to a book showed it in the previous tab's look, then changed font,
        // margins, spacing, background and size one at a time -- 4.6 s, six visible states,
        // the book paginated about five times (measured 2026-09-30).
        //
        // Now they come as one profile. With a document about to load (load:1) the page holds
        // it and applies it inside that load, just before the new document is laid out, so
        // its first paint is final and it is laid out once. Otherwise it applies at once with
        // a single re-anchor. Properties already in force are skipped, so a repeat is free.

        const FONT_SIZE_STEPS = ['12px', '14px', '', '18px', '22px'];

        function fontSizeOverrideCss(index) {
            const size = FONT_SIZE_STEPS[index] || '';
            return size ? `:root { --base-font-size: ${size} !important; } #editor, #source-cm { font-size: var(--base-font-size) !important; }` : '';
        }

        function setFontSizeOverrideCss(css) {
            let style = document.getElementById("tz-font-size-override");
            if (!style) {
                style = document.createElement("style");
                style.id = "tz-font-size-override";
                document.head.appendChild(style);
            }
            style.textContent = css;
        }

        /**
         * Paragraph Spacing as the page draws it. `px` is the gap below each paragraph, and all
         * there is between two paragraphs of a book.
         *
         * In a document an empty line stands between them, a block of its own, and it was a
         * line tall on every step, so the setting hardly showed. The whole space between the two
         * is now PARA_LINES lines of text (Ed, 2026-12-24), whatever the line spacing: the
         * empty line is what that leaves after the paragraphs' own padding (2px each) and gap.
         *
         * A code file has lines, not paragraphs, so none of this is added to them: each is as
         * tall as Line Spacing says. Until 0.33.5 every line took the padding and gap as well,
         * and 1.2 came out as 1.56 (Ed). The host greys the setting out there.
         */
        const PARA_LINES = { 1: 1, 3: 1.3, 7: 1.6, 12: 2 };      // by ParaSpacingPresets, TypoZen_App.cs
        function paraSpacingProps(px, isCode) {
            const line = 'var(--lh, 1.4) * 1em';
            if (isCode) return { '--para': '0px', '--line-pad': '0px', '--blank-h': 'calc(' + line + ')' };
            return {
                '--para': px + 'px', '--line-pad': '2px',
                '--blank-h': 'calc(' + line + ' * ' + (PARA_LINES[px] || 1.3) + ' - ' + (4 + px) + 'px)'
            };
        }
        let _profileIsCode = false;     // the host's word for it: .log and .csv have no language here

        /** What in profile p differs from what is in force now. */
        function viewProfileDiff(p) {
            const root = document.documentElement.style;
            const d = { props: {}, theme: null, margin: null, fontCss: null, any: false };
            const themes = window.allThemes || [];
            if (p.theme >= 0 && themes[p.theme]
                && (p.theme !== state.themeIndex || root.getPropertyValue('--bg') !== (themes[p.theme].Bg || '#18181B')))
                d.theme = p.theme;
            if (p.margin) {
                const m = (p.margin === 'regular' || p.margin === 'wide') ? p.margin : 'narrow';
                if (m !== state.margin) d.margin = m;
            }
            if (p.justify === 0 || p.justify === 1) {
                const al = p.justify ? 'justify' : 'left', hy = p.justify ? 'auto' : 'manual';
                if (root.getPropertyValue('--tz-align') !== al) d.props['--tz-align'] = al;
                if (root.getPropertyValue('--tz-hyphens') !== hy) d.props['--tz-hyphens'] = hy;
            }
            if (isFinite(p.lh) && p.lh > 0.5 && p.lh < 4 && root.getPropertyValue('--lh') !== String(p.lh))
                d.props['--lh'] = String(p.lh);
            if (isFinite(p.para) && p.para >= 0 && p.para < 200) {
                const ps = paraSpacingProps(p.para, !!p.code);
                Object.keys(ps).forEach(function (k) {
                    if (root.getPropertyValue(k) !== ps[k]) d.props[k] = ps[k];
                });
            }
            if (Number.isInteger(p.fs)) {
                const el = document.getElementById("tz-font-size-override");
                const css = fontSizeOverrideCss(p.fs);
                if (css !== (el ? el.textContent : '')) d.fontCss = css;
            }
            d.any = d.theme !== null || d.margin !== null || d.fontCss !== null || Object.keys(d.props).length > 0;
            return d;
        }

        /**
         * @param {boolean} reanchor the document on screen stays: put the reader back on
         *   the text they were reading, once, after everything has changed.
         */
        function applyViewProfile(p, reanchor) {
            if (!p) return;
            _profileIsCode = !!p.code;
            const d = viewProfileDiff(p);
            if (d.any) {
                const change = function () {
                    if (d.theme !== null) {
                        const t = window.allThemes[d.theme];
                        state.themeIndex = d.theme;
                        state.themeName = t.Name || '';
                        applyTheme(t, { direct: true });
                    }
                    if (d.fontCss !== null) setFontSizeOverrideCss(d.fontCss);
                    if (d.margin !== null) {
                        state.margin = d.margin;
                        applyEditorChromeForMode();
                        if (state.mode === 'source') { try { resizeSourceEditor(); } catch (eRs) {} }
                    }
                };
                // A tab switch is not a fade: the colours' transitions would otherwise run
                // behind the layout and land a beat after the text.
                document.documentElement.classList.add('tz-instant');
                if (reanchor) {
                    applySpacing(d.props, change);
                } else {
                    Object.keys(d.props).forEach(function (k) {
                        document.documentElement.style.setProperty(k, d.props[k]);
                    });
                    change();
                }
                requestAnimationFrame(function () {
                    requestAnimationFrame(function () {
                        document.documentElement.classList.remove('tz-instant');
                    });
                });
                scheduleSavePreferences();
            }
            // The host repaints its window chrome on this, so it changes with the page.
            try { postMsg('view_profile_applied:' + (p.theme >= 0 ? p.theme : -1)); } catch (ePa) {}
        }

        let _pendingViewProfile = null;
        let _pendingViewProfileTimer = null;

        /**
         * The profile held for the document now loading, applied: called by every load path
         * just before it lays the new document out. Returns it (a book also reads its columns).
         * @param {boolean} [reanchor] only for the fallback, when no load came to take it.
         */
        function takePendingViewProfile(reanchor) {
            if (_pendingViewProfileTimer) { clearTimeout(_pendingViewProfileTimer); _pendingViewProfileTimer = null; }
            const p = _pendingViewProfile;
            _pendingViewProfile = null;
            if (p) applyViewProfile(p, !!reanchor);
            return p;
        }

        // --- COMMAND & FORMATTING HANDLER ---
        // True while the sidebar is open only because the pointer is on the extreme left.
        // Edge-hover must not pin; a user toggle (toolbar / Alt+S) posts sidebar_state and clears this.
        let _sidebarEdgeOnly = false;
        // Pointer currently over #sidebar (or its descendants). Host edge-close is ignored
        // while this is true — otherwise Match case / Whole word (right of the search row)
        // sit past the host stay-band and the bar collapses under the cursor.
        let _pointerOverSidebar = false;
        let _sidebarEdgeCloseTimer = null;

        function wireSidebarEdgePointerGuard() {
            if (!sidebar || sidebar.__tzEdgePtrWired) return;
            sidebar.__tzEdgePtrWired = true;
            sidebar.addEventListener('mouseenter', function () {
                _pointerOverSidebar = true;
                if (_sidebarEdgeCloseTimer) {
                    try { clearTimeout(_sidebarEdgeCloseTimer); } catch (eC) {}
                    _sidebarEdgeCloseTimer = null;
                }
            });
            sidebar.addEventListener('mouseleave', function () {
                _pointerOverSidebar = false;
                // Leaving the bar while edge-open: close after a short grace so a diagonal
                // move toward the document is not a fight with the host hot-zone.
                if (!_sidebarEdgeOnly) return;
                if (_sidebarEdgeCloseTimer) {
                    try { clearTimeout(_sidebarEdgeCloseTimer); } catch (eC2) {}
                }
                _sidebarEdgeCloseTimer = setTimeout(function () {
                    _sidebarEdgeCloseTimer = null;
                    if (_pointerOverSidebar || !_sidebarEdgeOnly) return;
                    sidebar.classList.add('collapsed');
                    _sidebarEdgeOnly = false;
                }, 220);
            });
        }
        try { wireSidebarEdgePointerGuard(); } catch (eW) {}

        // ---- Printing a long document ------------------------------------------------------
        //
        // Chromium prints the DOM, and a long document's DOM is only the part on screen
        // (virtualised scrolling, page windowing). Print used to refuse outright -- any novel,
        // any large Markdown file -- because printing the window would be a PDF of about 1%
        // that looks complete. Now the host asks for a whole copy first: every block built
        // from the model, beside the live editor and carrying the same id, so every #editor
        // rule and the book's own stylesheet style it exactly as they style the live one.
        // It is hidden on screen, and in print the live editor is hidden instead (typozen.css,
        // @media print). The live editor is not touched: nothing to remount afterwards.
        const PRINT_MAX_BLOCKS = 20000;   // an omnibus (45,000+ blocks) is still refused

        function tzEndPrintCopy() {
            const copy = window.__tzPrintCopy;
            window.__tzPrintCopy = null;
            try { if (copy && copy.parentNode) copy.parentNode.removeChild(copy); } catch (e) {}
            try { if (editor) editor.classList.remove('tz-print-live-hidden'); } catch (e2) {}
            try {
                const src = document.getElementById('tzPrintSource');
                if (src && src.parentNode) src.parentNode.removeChild(src);
                document.body.classList.remove('tz-print-source');
            } catch (e3) {}
        }

        // Source prints the source text, every line of it. The Source editor (CodeMirror)
        // draws only the lines near the screen, inside a box the height of the window, so
        // printing it gave one page: 9 of the README's 608 lines (2026-11-22). The copy is
        // the editor's whole text in a <pre>, shown only in print (typozen.css).
        const PRINT_MAX_SOURCE_CHARS = 8 * 1024 * 1024;
        function tzPrepareSourcePrint() {
            const text = (typeof sourceEditor !== 'undefined' && sourceEditor) ? String(sourceEditor.value || '') : '';
            if (text.length > PRINT_MAX_SOURCE_CHARS) return 'too-large:' + text.split('\n').length;   // host: "(N blocks)"
            const pre = document.createElement('pre');
            pre.id = 'tzPrintSource';
            pre.className = 'tz-print-source-copy';
            pre.textContent = text;
            document.body.appendChild(pre);
            document.body.classList.add('tz-print-source');
            window.__tzPrintPending = 0;
            return 'ok:source:' + text.split('\n').length;
        }
        window.tzEndPrintCopy = tzEndPrintCopy;

        /** "ok:<blocks>", "too-large:<blocks>", or "" when no copy is needed or possible. */
        window.tzPreparePrint = function () {
            tzEndPrintCopy();
            try {
                if (state.mode === 'source') return tzPrepareSourcePrint();
                if (!editor) return '';
                if (typeof DocumentModel === 'undefined' || !DocumentModel.blocks) return '';
                const n = DocumentModel.blocks.length;
                if (editor.querySelectorAll('.block').length >= n) return '';   // already whole
                if (n > PRINT_MAX_BLOCKS) return 'too-large:' + n;
                const copy = document.createElement('div');
                for (const a of Array.from(editor.attributes)) {
                    if (a.name === 'contenteditable') continue;
                    copy.setAttribute(a.name, a.value);
                }
                copy.classList.add('tz-print-copy');
                const frag = bookBlockFragment(0, n);
                // A book's pictures load lazily, and a lazy image in a copy nobody scrolls
                // never loads: the Standard Ebooks logo printed as a broken image. Make them
                // eager before the copy is in the page, count them in, and let the host wait
                // (up to 3 s) for __tzPrintPending to reach 0 before it opens the dialog.
                let pending = 0;
                window.__tzPrintPending = 0;
                const done = function () { window.__tzPrintPending = Math.max(0, (window.__tzPrintPending | 0) - 1); };
                for (const img of Array.from(frag.querySelectorAll('img'))) {
                    if (img.getAttribute('loading') === 'lazy') img.setAttribute('loading', 'eager');
                    if (img.getAttribute('data-pending') === '1') continue;   // tzRequestPendingImages fills these
                    pending++;
                    img.addEventListener('load', done, { once: true });
                    img.addEventListener('error', done, { once: true });
                }
                window.__tzPrintPending = pending;
                copy.appendChild(frag);
                editor.parentNode.insertBefore(copy, editor.nextSibling);
                editor.classList.add('tz-print-live-hidden');
                window.__tzPrintCopy = copy;
                try { tzRequestPendingImages(copy); } catch (eI) {}
                // Any that were already cached have completed without an event.
                for (const img of Array.from(copy.querySelectorAll('img'))) {
                    if (img.complete && img.naturalWidth > 0 && img.getAttribute('data-pending') !== '1') done();
                }
                return 'ok:' + n;
            } catch (e) {
                try { window.tzLogException('print copy', e); } catch (eL) {}
                tzEndPrintCopy();
                return '';
            }
        };
        window.addEventListener('afterprint', tzEndPrintCopy);

        function handleCommand(cmd) {
            // The host sends this when a menu closes. Alt+F, S (File, Save) leaves keyboard
            // focus on the menu bar and the Preview caret gone; this puts both back.
            if (cmd === "restore_editor_focus") {
                if (typeof restoreEditorFocusAfterChrome === 'function') restoreEditorFocusAfterChrome();
                return;
            }
            if (cmd.startsWith("word_voice:")) { window.__tzWordVoice = cmd.substring(11); return; }   // tests
            if (cmd.startsWith("speak_word_kokoro:")) {
                // Look up's speaker, when the closest quick voice is a Kokoro one (09-speech.js).
                const rest = cmd.substring(18), bar = rest.indexOf('|');
                if (bar > 0 && typeof speakWordKokoro === 'function') speakWordKokoro(rest.substring(0, bar), rest.substring(bar + 1));
                return;
            }
            if (cmd === "read_aloud_doc") {
                // The toolbar's Stop while a narrator is still loading stops too.
                if ((typeof isPlaying !== 'undefined' && isPlaying) || (window.tzNarrStarting && window.tzNarrStarting())) {
                    if (typeof stopReading === 'function') stopReading();
                } else {
                    if (typeof speakSelection === 'function') speakSelection();
                }
                return;
            }
            if (cmd.startsWith("read_bar:")) {
                if (typeof window.setReadBar === 'function') window.setReadBar(cmd.substring(9));
                return;
            }
            if (cmd === "read_aloud_pause") {
                if (typeof readAloudPause === 'function') readAloudPause();
                return;
            }
            if (cmd === "read_aloud_prev") {
                if (typeof readAloudSkip === 'function') readAloudSkip(-1);
                return;
            }
            if (cmd === "read_aloud_next") {
                if (typeof readAloudSkip === 'function') readAloudSkip(1);
                return;
            }
            if (cmd.startsWith("stop_at_chapter:")) {
                if (typeof window.setStopAtChapter === 'function') window.setStopAtChapter(cmd.endsWith("on"));
                return;
            }
            if (cmd === "wordwrap_on") { document.body.classList.remove("nowrap"); return; }
            if (cmd === "wordwrap_off") { document.body.classList.add("nowrap"); return; }

            // The scrubber is the one piece of reading chrome the page owns rather than the
            // shell, so hiding it has to come through here. A class, because
            // updatePageScrubber writes display on every page turn and would undo anything
            // set directly.
            if (cmd === "scrubber_on") { document.body.classList.remove("tz-no-scrubber"); requestAnimationFrame(() => { if (typeof updatePageScrubber === 'function') updatePageScrubber(); }); return; }
            if (cmd === "scrubber_off") { document.body.classList.add("tz-no-scrubber"); return; }

            // Search mode is shown in the host's status bar; the page's own notice only
            // stands in while that bar is not on screen. Clear search is the status bar's
            // way out of search mode, the same as the notice's button.
            if (cmd.startsWith("statusbar_shown:")) {
                window.__tzStatusBarShown = cmd.endsWith(":1");
                try { if (typeof syncSearchModeNotice === 'function') syncSearchModeNotice(); } catch (eS) {}
                return;
            }
            if (cmd === "clear_search") {
                try { if (typeof exitSearchMode === 'function') exitSearchMode(); } catch (eX) {}
                return;
            }

            // Reading comfort. Both are plain CSS custom properties on the root: line-height
            // is inherited so it reaches a book's text as well as a Markdown file's, and the
            // paragraph gap is the block's own margin, and a block is one paragraph in both
            // kinds of document.
            if (cmd.startsWith("set_line_spacing:")) {
                const v = parseFloat(cmd.substring(17));
                if (isFinite(v) && v > 0.5 && v < 4) {
                    applySpacing({ '--lh': String(v) });
                }
                return;
            }
            // Whether hovering a paragraph offers its bookmark gutter: off | gutter.
            // Never affects an existing bookmark — only the hover preview (see typozen.css).
            if (cmd.startsWith("set_block_hover:")) {
                const mode = String(cmd.substring(16) || 'gutter').toLowerCase();
                const ok = (mode === 'off') ? 'off' : 'gutter';
                try { document.documentElement.setAttribute('data-block-hover', ok); } catch (eH) {}
                return;
            }
            if (cmd.startsWith("set_para_spacing:")) {
                const v = parseFloat(cmd.substring(17));
                if (isFinite(v) && v >= 0 && v < 200) {
                    applySpacing(paraSpacingProps(v, _profileIsCode || isCodeDocument()));
                }
                return;
            }
            // Justification is the third part of the same decision, and it re-breaks every
            // line exactly as leading does -- so it goes through the same path, which sets
            // the property and then puts the reader back on the block they were reading.
            // #editor reads --tz-align, and so does every book rule that asked to justify
            // (applyBookStyles), so one property covers Markdown and books alike.
            //
            // Hyphenation is set with it, not beside it. On a screen they are one
            // decision: the browser justifies by stretching word spaces and nothing else,
            // so justified-without-hyphens is the rivers-of-white setting this feature
            // defaults away from, and ragged-right-with-hyphens breaks words to close a
            // gap that is not there. One switch, both properties, one re-anchor.
            if (cmd.startsWith("set_justify:")) {
                const on = cmd.substring(12) === '1';
                applySpacing({
                    '--tz-align': on ? 'justify' : 'left',
                    '--tz-hyphens': on ? 'auto' : 'manual'
                });
                return;
            }
            if (cmd.startsWith("set_font_family:")) {
                const family = cmd.substring(16);
                let style = document.getElementById("tz-font-family-override");
                if (!style) {
                    style = document.createElement("style");
                    style.id = "tz-font-family-override";
                    document.head.appendChild(style);
                }
                if (family) {
                    style.textContent = `body, #editor, #source-cm { font-family: ${family} !important; }`;
                } else {
                    style.textContent = "";
                }
                applySpacing({}); 
                return;
            }
            if (cmd.startsWith("set_font_size:")) {
                const sizeIndex = parseInt(cmd.substring(14));
                // The anchor is read before the size changes (it was read after, from a page
                // already re-broken at the new size).
                applySpacing({}, function () { setFontSizeOverrideCss(fontSizeOverrideCss(sizeIndex)); });
                return;
            }
            if (cmd.startsWith("view_profile:")) {
                let p = null;
                try { p = JSON.parse(cmd.substring(13)); } catch (eJ) {}
                if (!p) return;
                if (p.load) {
                    // Held for the document on its way (takePendingViewProfile). If none
                    // arrives -- a failed read -- it still applies, so the tab never keeps
                    // the previous one's look.
                    _pendingViewProfile = p;
                    if (_pendingViewProfileTimer) clearTimeout(_pendingViewProfileTimer);
                    _pendingViewProfileTimer = setTimeout(function () { takePendingViewProfile(true); }, 20000);
                } else {
                    if (_pendingViewProfileTimer) { clearTimeout(_pendingViewProfileTimer); _pendingViewProfileTimer = null; }
                    _pendingViewProfile = null;
                    applyViewProfile(p, true);
                }
                return;
            }

            if (cmd.startsWith("view_set:")) {
                setTimeout(focusSourceIfNothing, 50);     // once the page has drawn the new mode
                // "view_set:<selector>:<value>" from one of the segmented controls.
                const bits = cmd.substring(9).split(':');
                const which = bits[0], value = bits[1];
                // On a PDF, columns and Pages drive the PDF viewer (10-pdf.js).
                if (window.tzPdfActive && typeof window.tzPdfViewSet === 'function'
                    && (which === 'columns' || which === 'scroll')) {
                    window.tzPdfViewSet(which, value);
                    return;
                }
                const change = {};
                if (which === 'mode') {
                    if (window.tzPdfActive && typeof window.tzClosePdf === 'function') {
                        try { window.tzClosePdf(); } catch(e) {}
                    }
                    if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub' && value !== 'reader') {
                        // OPTIMIZATION: Host is switching from an epub tab to a text tab.
                        // It sends view_set commands (mode, columns, scroll) BEFORE load_content.
                        // Tear down the DOM immediately, then strip the layout classes on the empty DOM,
                        // so upcoming view_set commands don't force massive layout reflows.
                        try { if (typeof editor !== 'undefined' && editor) editor.innerHTML = ''; } catch(e) {}
                        try { if (typeof leaveBookViewForMarkdown === 'function') leaveBookViewForMarkdown(); } catch(e) {}
                        // The page is empty until the text arrives: show it in the incoming
                        // tab's look (held by view_profile), not the book's.
                        try { takePendingViewProfile(); } catch (eVp) {}
                        DocumentModel.kind = 'text';
                        state.mode = 'wysiwyg'; // Fast-forward past slow toggle_mode cycles
                    }
                    change.mode = value;
                }
                else if (which === 'columns') change.columns = parseInt(value, 10) === 2 ? 2 : 1;
                else if (which === 'scroll') change.scroll = value;
                else return;
                applyViewState(resolveViewState(currentViewState(), change));
                try { if (typeof syncScratchEmpty === 'function') syncScratchEmpty(); } catch (eSc) {}
                return;
            }
            if (cmd === "view_sync") { postViewState(currentViewState()); return; }
            if (cmd.startsWith("debug_log:")) {
                window.__tzDebugLog = (cmd.substring(10) === '1');
                return;
            }
            if (cmd.startsWith("host_zoom:")) {
                // WebView2's ZoomFactor scales the whole page. The sidebar is chrome and
                // has to stay at menu size, so it divides the factor back out (see the
                // zoom rule on #sidebar in typozen.css).
                const z = parseFloat(cmd.substring(10));
                if (isFinite(z) && z > 0) {
                    document.documentElement.style.setProperty('--host-zoom', String(z));
                }
                return;
            }
            if (cmd.startsWith("set_column_mode:")) {
                window.showDebugTelemetry("set_column_mode called with: " + cmd);
                const twoCol = cmd.substring(16) === "2";
                
                let stickyLine = 1;
                if (typeof DocumentModel !== 'undefined') {
                    let idx = modelIndexAtViewportCenter();
                    stickyLine = modelBlockStartLine(idx);
                    window.showDebugTelemetry('set_column_mode: computed idx=' + idx + ' stickyLine=' + stickyLine);
                }

                // Use the reading anchor if we have one. Only fall back to measuring the
                // current view when there is none -- measuring it on every switch is what
                // made the anchor decay to the top of whatever page we had just landed on.
                let _anchorBlock = 0;
                try {
                    if (isPaginatedLayout() && _readingAnchor >= 0) {
                        _anchorBlock = _readingAnchor;
                    } else {
                        _anchorBlock = isPaginatedLayout()
                            ? topLeftModelIndexTwoCol()
                            : modelLocationFromDocumentLine(Math.max(1, stickyLine | 0)).blockIndex;
                    }
                    if (!(_anchorBlock >= 0)) {
                        _anchorBlock = modelLocationFromDocumentLine(Math.max(1, stickyLine | 0)).blockIndex;
                    }
                    _readingAnchor = _anchorBlock;
                } catch (e) { _anchorBlock = 0; }

                // Remember where the layout being left was sitting, and decide whether the
                // one being entered can simply be put back exactly as it was.


                markProgrammaticScroll(1200);

                if (twoCol) {
                    editor.classList.add('two-col-layout');
                } else {
                    editor.classList.remove('two-col-layout');
                    if (editor && !isPaginatedLayout()) editor.scrollLeft = 0;
                    currentTwoColPage = 0;
                }
                // One column's page counts say nothing about two. Without this the totals
                // after a switch were part measurement of the layout just left, which is
                // why the same book reported a different length in each.
                try { if (typeof PageChunks !== 'undefined') PageChunks.invalidate(); } catch (ePC) {}
                syncPaginationClass();
                applyEditorChromeForMode();

                // A paginated view does not use the sticky-line restore.
                //
                // That path (restoreStickyDocumentLine -> ensureModelBlockVisible ->
                // seedFromHeightMap -> snapOnce -> focus the caret) puts an arbitrary
                // scroll offset back on a line. Pages have no arbitrary offsets. Running it
                // as well meant several things assigning scrollLeft against each other, and
                // the caret focus scrolled the view off a page boundary after the page had
                // been chosen -- the half-of-one-page-half-of-the-next symptom.
                const _pagedTarget = isPaginatedLayout();

                // In Source there is nothing laid out to put back: going there turns two columns
                // off after the switch has placed the view and the caret.
                if (typeof DocumentModel !== 'undefined' && state.mode !== 'source') {
                    if (DocumentModel.kind === 'epub') {
                        // Never loadMarkdownContent(toMarkdown()) for a book (HTML → source dump).
                        if (typeof remountBookSurface === 'function') {
                            remountBookSurface({ anchorBlock: _anchorBlock });
                        }
                    } else {
                        const shouldVirt = DocumentModel.shouldVirtualize();
                        if (DocumentModel.virtEnabled !== shouldVirt) {
                            const restoreHistory = typeof HistoryManager !== 'undefined' ? HistoryManager.isRestoring : false;
                            if (typeof HistoryManager !== 'undefined') HistoryManager.isRestoring = true;
                            const md = DocumentModel.toMarkdown();
                            loadMarkdownContent(md, _pagedTarget
                                ? { deferPaint: true }
                                : { deferPaint: true, stickyLine: stickyLine });
                            if (typeof HistoryManager !== 'undefined') HistoryManager.isRestoring = restoreHistory;
                        } else if (!_pagedTarget) {
                            requestAnimationFrame(function () {
                                restoreStickyDocumentLine(stickyLine);
                            });
                        }
                    }
                }
                // Go to the page holding what the reader was looking at. That is the whole
                // operation, and it is the same operation whichever direction you switch.
                //
                // The remembered-position path that used to sit here has gone. It restored
                // the offset a layout was last left at, which overrode this and, because
                // page turns do not dirty it, kept restoring a stale spot -- switching to
                // 1-column landed on the old 1-column page rather than the reader's
                // content. It was also unnecessary: pageOfBlock is deterministic, so
                // switching back returns to the same page on its own.
                if (isPaginatedLayout()) goToPageHoldingBlock(_anchorBlock);

                // Column remount replaces every text node; CSS Highlight ranges die with them.
                // goToPageHoldingBlock repaints when it lands, but keep painting while the
                // multi-column flow finishes so search marks do not vanish after 1↔2-col.
                if (typeof scheduleColumnSettle === 'function') {
                    scheduleColumnSettle(function () {
                        try { if (typeof repaintFindHighlights === 'function') repaintFindHighlights(); } catch (eRf) {}
                    });
                } else {
                    try { if (typeof repaintFindHighlights === 'function') repaintFindHighlights(); } catch (eRf2) {}
                }

                // Report it: the selectors must follow the view however it was changed.
                // The host restores 2-column on startup through this command, and without
                // this the toolbar kept saying 1-Col over a two-column document.
                postViewState(currentViewState());
                return;
            }
            // mode_to_source: Preview -> Source directly (applyViewState). toggle_mode cycles
            // Preview -> Reader -> Source, and the Reader step made the whole laid-out
            // document non-editable only for the next step to make it editable again --
            // about 1.2 s on a 74 KB file, most of the 1.7 s a switch into Source took. The
            // direct request enters Source through the same branch as Reader -> Source, so
            // there is one way into Source, not two to keep in step.
            // A PDF has one mode. Switching the editor underneath it left the PDF hidden
            // behind an empty document, with no way back but reopening (Ed, 2026-09-30).
            if ((cmd === "toggle_mode" || cmd === "mode_to_source") && window.tzPdfActive) return;
            if (cmd === "toggle_mode" || cmd === "mode_to_source") {
                const directToSource = cmd === "mode_to_source";
                if (directToSource && state.mode === 'source') return;
                // The line at the top of the view being left -- what the user is looking at.
                // It goes to the top of the other view, and the two lay a line out alike, so
                // nothing on screen moves. Never the caret: it can be anywhere (a file opened
                // in Source used to leave it at the end). This used to take the LARGEST of the
                // view's line, the caret's line and two cached lines, so any stale number
                // ahead of the view won: Source showing line 1 with the caret on line 4000
                // opened Preview at line 4000 (2026-09-27). The caret goes across separately, to
                // the character it was at (holdViewCaret, 04b-format.js).
                let stickyLine = 1;
                try {
                    stickyLine = state.mode === 'source'
                        ? hardLineFromSourceScrollTop() : hardLineFromPreviewViewport();
                } catch (eA) { stickyLine = 1; }
                stickyLine = Math.max(1, stickyLine | 0);
                rememberStickyLine(stickyLine);

                if (state.mode === 'wysiwyg' && !directToSource) {
                    state.mode = 'reader';
                    setEditorEditable(false);
                    applyEditorChromeForMode();
                    postMsg("mode_changed:reader");
                    state.pageAdvance = true;
                } else if (state.mode === 'reader' || directToSource) {
                    // A book stays in Reader: there is nothing to edit and nothing to
                    // serialise to Source, so leaving would only produce an empty editor.
                    if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub') {
                        postMsg("mode_changed:reader");
                        return;
                    }
                    // Splitting a line below can drop the selection in it: note the caret first.
                    const caretPts = previewCaretPoints();
                    setEditorEditable(true);
                    // Expand soft-breaks → real blocks BEFORE Source serialize
                    try { expandAllFragmentedBlocks(); } catch (e0) {}
                    // Phase 1: flush active DOM → data-raw, then serialize (I3).
                    try { flushActiveBlockToRaw(); } catch (e) {}
                    // Soft-break expand changes hard-line numbering. Re-read the top of the
                    // view against the structure Source will actually show — using the
                    // pre-expand line was a common jump (e.g. mid-doc Preview → top of Source).
                    try {
                        const viewAfter = hardLineFromPreviewViewport() | 0;
                        if (viewAfter >= 1) stickyLine = viewAfter;
                        rememberStickyLine(stickyLine);
                    } catch (eRecap) {}
                    const md = getMarkdownContent(false, { flushActive: false });
                    try {
                        const total = (typeof countHardLines === 'function')
                            ? countHardLines(md) : String(md || '').split('\n').length;
                        if (stickyLine > total) stickyLine = Math.max(1, total);
                        rememberStickyLine(stickyLine);
                    } catch (eClamp) {}
                    holdViewCaret(takeViewCaret(md, caretPts), md, stickyLine);
                    sourceEditor.value = md;
                    // Keep undo stack: mode switch must not wipe history. Align stack top
                    // with the flushed document so the next edit/undo is coherent.
                    try {
                        if (typeof HistoryManager !== 'undefined') {
                            const top = HistoryManager.undoStack.length
                                ? HistoryManager._contentOf(HistoryManager.undoStack[HistoryManager.undoStack.length - 1])
                                : '';
                            if (!HistoryManager.undoStack.length) {
                                HistoryManager.resetToCurrent();
                            } else if (!HistoryManager._sameContent(md, top)) {
                                HistoryManager._push(HistoryManager._stateFromContent(md), false);
                            }
                        }
                    } catch (eHist) {}
                    editor.style.display = 'none';
                    sourceEditor.style.display = 'block';
                    state.mode = 'source';
                    // Invalidate any pending Preview reload sticky timer so it cannot fire in Source.
                    window.__tzPaintGen = (window.__tzPaintGen || 0) + 1;
                    settleHeldViewCaret();
                    applyEditorChromeForMode();
                    resizeSourceEditor();
                    postMsg("mode_changed:source");
                    // Restore immediately (not only next frame) so status/scroll match Source.
                    try { restoreStickyDocumentLine(stickyLine); } catch (eS0) {}
                    const genToSource = window.__tzPaintGen;   // see genToPreview below
                    const caretGenToSource = window.__tzCaretGen || 0;
                    const srcSel0 = sourceEditor ? [sourceEditor.selectionStart, sourceEditor.selectionEnd] : null;
                    requestAnimationFrame(function () {
                        try { resizeSourceEditor(); } catch (eR) {}
                        if (window.__tzPaintGen !== genToSource || state.mode !== 'source') return;
                        if ((window.__tzCaretGen || 0) !== caretGenToSource) return;
                        if (srcSel0 && sourceEditor && (sourceEditor.selectionStart !== srcSel0[0] || sourceEditor.selectionEnd !== srcSel0[1])) return;
                        try { restoreStickyDocumentLine(stickyLine); } catch (eS) {}
                    });
                } else {
                    setEditorEditable(true);
                    editor.classList.remove('reader-mode', 'two-col-layout');
                    // Normalize source newlines so we do not create empty blocks from \r\n doubling
                    let src = sourceEditor ? sourceEditor.value : '';
                    src = String(src).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
                    // Prefer deferred buffer from large-file open if source is empty/stale.
                    if ((!src || !src.length) && window.__tzDeferredWysiwyg) {
                        src = String(window.__tzDeferredWysiwyg);
                    }
                    window.__tzDeferredWysiwyg = null;
                    holdViewCaret(takeViewCaret(src), src, stickyLine);
                    // loadMarkdownContent() calls resetToCurrent() unless isRestoring —
                    // that wiped the entire undo stack on every Source → Preview switch.
                    let wasRestoring = false;
                    try {
                        if (typeof HistoryManager !== 'undefined') {
                            wasRestoring = HistoryManager.isRestoring;
                            HistoryManager.isRestoring = true;
                        }
                        // Always full markdown render (lists, headings, …). Large docs paint
                        // progressively inside loadMarkdownContent — never leave plain "-" text.
                        // Pass stickyLine so load does not leave you on block 0 / Ln 1.
                        loadMarkdownContent(src, { stickyLine: stickyLine, stickyAtTop: true });
                    } finally {
                        try {
                            if (typeof HistoryManager !== 'undefined') {
                                HistoryManager.isRestoring = wasRestoring;
                                // If the user edited in Source, record that as a stack frame
                                // so Ctrl+Z can still step back after returning to Preview.
                                const live = src;
                                const top = HistoryManager.undoStack.length
                                    ? HistoryManager._contentOf(HistoryManager.undoStack[HistoryManager.undoStack.length - 1])
                                    : '';
                                if (!HistoryManager.undoStack.length) {
                                    HistoryManager.resetToCurrent();
                                } else if (!HistoryManager._sameContent(live, top)) {
                                    HistoryManager._push(HistoryManager._stateFromContent(live), true);
                                }
                            }
                        } catch (eHist2) {}
                    }
                    sourceEditor.style.display = 'none';
                    editor.style.display = 'block';
                    state.mode = 'wysiwyg';
                    applyEditorChromeForMode(); // restore page margins + main-container scroll
                    postMsg("mode_changed:wysiwyg");
                    // Restore after layout: first paint may have zero rects while display flips.
                    // Hold stickyLine closed over rAF so a late paint cannot leave you mid-doc.
                    const stickyToPreview = stickyLine;
                    settleHeldViewCaret();
                    // Only while this document is still the one loaded. A tab switch sends the
                    // mode first and the new tab's text after (by fetch, when large): these
                    // late restores then scrolled the NEW document to the old one's line --
                    // Source at 3904 of one file opened the other tab at 3904 (2026-09-27).
                    try { restoreStickyDocumentLine(stickyToPreview, false, 0); } catch (eS2a) {}
                    const genToPreview = window.__tzPaintGen;
                    const caretGenToPreview = window.__tzCaretGen || 0;
                    function restorePreviewSticky() {
                        if (window.__tzPaintGen !== genToPreview || state.mode === 'source') return;
                        if ((window.__tzCaretGen || 0) !== caretGenToPreview) return;
                        try { restoreStickyDocumentLine(stickyToPreview, false, 0); } catch (eS) {}
                    }
                    requestAnimationFrame(function () {
                        restorePreviewSticky();
                        requestAnimationFrame(function () {
                            restorePreviewSticky();
                            // Third settle after virt measure of target window
                            setTimeout(restorePreviewSticky, 48);
                        });
                    });
                }
                // Find: recount only — never navigate (would override sticky line).
                // Sidebar Search shares findState without opening the find bar; clearing
                // highlights whenever Ctrl+F is closed wiped every match on mode switch.
                const sideQ = (function () {
                    try {
                        const s = document.getElementById('sidebarSearchInput');
                        return s ? String(s.value || '').trim() : '';
                    } catch (e) { return ''; }
                })();
                const liveQ = (isFindBarOpen()
                    ? ((document.getElementById('findInput') || {}).value || '')
                    : '') || sideQ || findState.query || '';
                if (liveQ) {
                    runFind(liveQ, true, { navigate: false });
                    // Keep 1/N near the reading position (do not leave match 0 after mode switch).
                    try {
                        if (typeof syncSearchIndexToLocation === 'function'
                            && !window.__tzExternalSearchActive) {
                            syncSearchIndexToLocation();
                        }
                    } catch (eSyncM) {}
                    if (isFindBarOpen()) focusFindInput();
                } else {
                    clearFindHighlights();
                }
                // Reader/Preview/Source changes whether pages apply at all.
                syncPaginationClass();
                applyEditorChromeForMode();
                scheduleColumnSettle(function () { ensurePageWindow(); PageMap.invalidate(); try { if (typeof PageChunks !== 'undefined') PageChunks.invalidateCounts(); } catch (e) {} updatePageIndicator(); });
                // The other view's text is now on screen: check its spelling.
                try { scheduleSpellCheck(); } catch (eSp) {}
                // Mode changes from the toolbar selector (and host view_set), not a shortcut.
                postViewState(currentViewState());
            }
            else if (cmd === "select_all") {
                // Edit > Select All. Route to any active or recently-focused UI input (Find bar /
                // Search sidebar) first, then Source or Preview.
                let uiInput = document.activeElement;
                if (!(typeof window.tzIsTextUiInput === 'function' && window.tzIsTextUiInput(uiInput))) {
                    const last = window.__tzLastUiInput;
                    if (last && last.isConnected && !last.closest('[hidden]') && last.getClientRects().length > 0
                        && typeof window.tzIsTextUiInput === 'function' && window.tzIsTextUiInput(last)) {
                        uiInput = last;
                    } else {
                        uiInput = null;
                    }
                }
                if (uiInput && typeof uiInput.select === 'function') {
                    try { uiInput.focus(); uiInput.select(); } catch (eUi) {}
                } else if (state.mode === 'source' && sourceEditor) {
                    try { sourceEditor.focus(); sourceEditor.select(); } catch (eSa) {}
                } else if (typeof selectAllDocument === 'function') {
                    try { if (editor) editor.focus(); } catch (eF) {}
                    selectAllDocument();
                }
            }
            else if (cmd === "toggle_sidebar") {
                // User pin: open if collapsed (or only edge-open), close if permanently open.
                // Edge-hover leaves the bar open without pinning; a toolbar click in that
                // state must pin it, not slam it shut.
                if (!sidebar) return;
                if (sidebar.classList.contains('collapsed')) {
                    sidebar.classList.remove('collapsed');
                    postSidebarState();
                } else if (_sidebarEdgeOnly) {
                    postSidebarState(); // keep open, pin permanently
                } else {
                    sidebar.classList.add('collapsed');
                    postSidebarState();
                }
            }
            else if (cmd === "sidebar_edge:1" || cmd === "sidebar_edge:0") {
                // Temporary left-edge hover. Never posts sidebar_state — that would pin.
                if (!sidebar) return;
                try { wireSidebarEdgePointerGuard(); } catch (eW2) {}
                if (cmd === "sidebar_edge:1") {
                    if (_sidebarEdgeCloseTimer) {
                        try { clearTimeout(_sidebarEdgeCloseTimer); } catch (eC3) {}
                        _sidebarEdgeCloseTimer = null;
                    }
                    if (!sidebar.classList.contains('collapsed')) return; // already open (pinned)
                    sidebar.classList.remove('collapsed');
                    _sidebarEdgeOnly = true;
                } else {
                    if (!_sidebarEdgeOnly) return; // pinned open stays open
                    // Host leave-hot-zone: keep open while the pointer is still on the bar.
                    if (_pointerOverSidebar) return;
                    if (_sidebarEdgeCloseTimer) {
                        try { clearTimeout(_sidebarEdgeCloseTimer); } catch (eC4) {}
                    }
                    // Brief grace so a move from the left strip into the search row is not
                    // a close-open-close flicker when host ticks before mouseenter fires.
                    _sidebarEdgeCloseTimer = setTimeout(function () {
                        _sidebarEdgeCloseTimer = null;
                        if (!_sidebarEdgeOnly || _pointerOverSidebar) return;
                        sidebar.classList.add('collapsed');
                        _sidebarEdgeOnly = false;
                    }, 180);
                }
            }
            else if (cmd === "goto_page") {
                try { if (typeof openGoToPageDialog === 'function') openGoToPageDialog(); } catch (eGp) {}
            }
            else if (cmd === "goto_chapter") {
                try {
                    if (typeof _currentChapterBi === 'number' && _currentChapterBi >= 0
                        && typeof goToReadingBlock === 'function') {
                        if (typeof captureReturnJump === 'function') captureReturnJump();
                        goToReadingBlock(_currentChapterBi);
                    }
                } catch (eCh) {}
            }
            else if (cmd === "mark_toggle") {
                try { if (!annotateSelection()) toggleMarkAtBlock(markTargetBlock()); } catch (eMk) {}
                return;
            }
            else if (cmd === "show_marks") {
                try {
                    const sb = document.getElementById('sidebar');
                    if (sb) sb.classList.remove('collapsed');
                    postMsg('sidebar_state:1');
                    if (typeof switchTab === 'function') switchTab('marks');
                } catch (eSm) {}
                return;
            }
            else if (cmd === "show_outline") {
                try {
                    const sb = document.getElementById('sidebar');
                    if (sb) sb.classList.remove('collapsed');
                    postMsg('sidebar_state:1');
                    if (typeof switchTab === 'function') switchTab('outline');
                } catch (eSo) {}
                return;
            }
            else if (cmd === "show_search") {
                try {
                    const sb = document.getElementById('sidebar');
                    if (sb) sb.classList.remove('collapsed');
                    postMsg('sidebar_state:1');
                    if (typeof switchTab === 'function') switchTab('search');
                } catch (eSs) {}
                return;
            }
            else if (cmd === "return_jump") {
                try { if (typeof returnFromJump === 'function') returnFromJump(); } catch (eRj) {}
            }
            else if (cmd === "toggle_search_sidebar") {
                // Alt+S, the ZenSeek gesture. Closed, or open on another tab, means the
                // user wants search: reveal it. Only a sidebar already showing Search
                // collapses, so the key is a true toggle rather than an open-only.
                const searchPane = document.getElementById('tab-search');
                const showingSearch = searchPane && searchPane.classList.contains('active');
                if (sidebar.classList.contains('collapsed') || !showingSearch) {
                    let savedSticky = (typeof _stickyLineCache !== 'undefined') ? (_stickyLineCache | 0) : null;
                    try {
                        if (state.mode === 'wysiwyg' && typeof getCaretLineNumber === 'function') {
                            const liveCaret = getCaretLineNumber();
                            if (liveCaret >= 1) savedSticky = liveCaret;
                        }
                    } catch (e) {}
                    if (window.markProgrammaticScroll) window.markProgrammaticScroll(800);
                    sidebar.classList.remove('collapsed');
                    postSidebarState();
                    if (savedSticky !== null && savedSticky >= 1 && typeof rememberStickyLine === 'function') {
                        rememberStickyLine(savedSticky);
                    }
                    if (typeof switchTab === 'function') switchTab('search');
                    if (typeof wireSidebarSearch === 'function') wireSidebarSearch();
                    // Seed from the selection, else restore the last Search query.
                    const input = document.getElementById('sidebarSearchInput');
                    if (input) {
                        try {
                            const sel = window.getSelection();
                            if (sel && !sel.isCollapsed && sel.toString().trim()) {
                                input.value = sel.toString().trim().slice(0, 200);
                            } else if (state.mode === 'source' && sourceEditor) {
                                const a = sourceEditor.selectionStart, b = sourceEditor.selectionEnd;
                                if (b > a) input.value = sourceEditor.value.substring(a, b).slice(0, 200);
                            }
                            if (!String(input.value || '').trim()
                                && typeof _lastSearchQuery === 'string' && _lastSearchQuery) {
                                input.value = _lastSearchQuery;
                            }
                        } catch (e) {}
                        if (input.value) {
                            runFind(input.value, true, { navigate: false });
                            if (typeof syncSearchIndexToLocation === 'function') {
                                try { 
                                    if (!window.__tzExternalSearchActive) syncSearchIndexToLocation(); 
                                } catch (eSync) {}
                            }
                        }
                        updateSidebarSearchCount();
                        if (typeof updateSearchSidebar === 'function') updateSearchSidebar();
                        
                        focusSidebarSearchInput(true);
                        if (typeof armSidebarSearchIdle === 'function') armSidebarSearchIdle();
                    } else {
                        focusSidebarSearchInput(true);
                        if (typeof armSidebarSearchIdle === 'function') armSidebarSearchIdle();
                    }
                } else {
                    const savedStickyClose = (typeof _stickyLineCache !== 'undefined') ? (_stickyLineCache | 0) : null;
                    if (window.markProgrammaticScroll) window.markProgrammaticScroll(800);
                    sidebar.classList.add('collapsed');
                    postSidebarState();
                    if (savedStickyClose !== null && savedStickyClose >= 1 && typeof rememberStickyLine === 'function') {
                        rememberStickyLine(savedStickyClose);
                    }
                    cancelSidebarSearchIdle();
                    try {
                        const input = document.getElementById('sidebarSearchInput');
                        if (input) input.value = '';
                        if (typeof runFind === 'function') runFind('', false, { navigate: false });
                        if (typeof updateSidebarSearchCount === 'function') updateSidebarSearchCount();
                        if (typeof updateSearchSidebar === 'function') updateSearchSidebar();
                        if (typeof commitSearchFocus === 'function') commitSearchFocus();
                    } catch (e) {}
                }
                scheduleSavePreferences();
            }
            else if (cmd === "persist_content_on" || cmd === "persist_content_off") {
                state.persistContent = (cmd === "persist_content_on");
                if (!state.persistContent) {
                    // Drop the copy already sitting in localStorage rather than waiting
                    // for the next prefs write to overwrite it.
                    try {
                        const p = localStorage.getItem('typozen_prefs');
                        if (p) {
                            const o = JSON.parse(p);
                            o.lastContent = '';
                            localStorage.setItem('typozen_prefs', JSON.stringify(o));
                        }
                    } catch (e) {}
                }
            }
            else if (cmd === "clear_local_storage") {
                // Host-driven purge. This drops the live values; the backing LevelDB keeps
                // superseded copies until it compacts, so the host also deletes the store
                // itself at next launch.
                try { localStorage.clear(); } catch (e) {}
                try { if (typeof clearSearchHistoryOnly === 'function') clearSearchHistoryOnly(); } catch (eH) {}
                try {
                    const mc = document.getElementById('findMatchCase');
                    const ww = document.getElementById('findWholeWord');
                    if (mc) mc.checked = false;
                    if (ww) ww.checked = false;
                    if (typeof syncSearchOptionButtons === 'function') syncSearchOptionButtons();
                } catch (eFo) {}
            }
            else if (cmd === "view_defaults") {
                // Reset View Settings, sent to both pages: what each of them keeps for itself.
                if (state.focusMode) handleCommand('toggle_focus');
                if (state.typewriterMode) handleCommand('toggle_typewriter');
                if (sidebar && !sidebar.classList.contains('collapsed') && !_sidebarEdgeOnly) handleCommand('toggle_sidebar');
                handleCommand('set_font_family:');
                if (typeof window.tzPdfViewDefaults === 'function') window.tzPdfViewDefaults();
                return;
            }
            else if (cmd === "toggle_focus") {
                state.focusMode = !state.focusMode;
                editor.classList.toggle('focus-mode', state.focusMode);
            }
            else if (cmd === "toggle_typewriter") {
                state.typewriterMode = !state.typewriterMode;
                // Immediate feedback when turning on — scroll active line/block to vertical center
                if (state.typewriterMode) applyTypewriterScroll(true);
            }
            else if (cmd === "set_margin_narrow") { setMargin("narrow"); }
            else if (cmd === "set_margin_regular") { setMargin("regular"); }
            else if (cmd === "set_margin_wide") { setMargin("wide"); }
            if (cmd.startsWith("toggle_")) {
                postViewFlags();
                scheduleSavePreferences();
            }
            // On a PDF, Undo and Redo are the annotation editor's (10-pdf.js).
            if ((cmd === "undo" || cmd === "redo") && window.tzPdfActive && typeof window.tzPdfEditAction === 'function') window.tzPdfEditAction(cmd);
            else if (cmd === "undo") { if (typeof HistoryManager !== 'undefined') HistoryManager.undo(); else document.execCommand('undo'); }
            else if (cmd === "redo") { if (typeof HistoryManager !== 'undefined') HistoryManager.redo(); else document.execCommand('redo'); }
            else if (cmd === "cut") { if (typeof window.tzMenuCopyOrCut === 'function') window.tzMenuCopyOrCut(true); else document.execCommand('cut'); }
            else if (cmd === "copy") { if (typeof window.tzMenuCopyOrCut === 'function') window.tzMenuCopyOrCut(false); else document.execCommand('copy'); }
            else if (cmd === "find") {
                openFindBar();
            }
            else if (cmd === "find_replace") {
                openFindBar(null, true);
            }
            else if (cmd === "help_syntax") {
                // Open, do not toggle. F1 can arrive from page JS and from the host
                // key filter for the same key; toggling made a working F1 look dead.
                closeTzOverlay('aboutModal');
                closeTzOverlay('narrHelpModal');
                if (typeof window.tzResetHelpFilter === 'function') window.tzResetHelpFilter();
                if (!isTzOverlayOpen('helpModal'))
                    openTzOverlay('helpModal', 'helpClose', 'helpOk');
                try {
                    const hf = document.getElementById('helpFilter');
                    if (hf) hf.focus();
                } catch (eHf) {}
            }
            else if (cmd.startsWith("help_narration")) {
                // Help > Narration: only what the installed narrators do (help_narration:qwen,breeze).
                closeTzOverlay('helpModal');
                closeTzOverlay('aboutModal');
                const have = (cmd.split(':')[1] || '').split(',');
                const q = have.indexOf('qwen') >= 0, b = have.indexOf('breeze') >= 0;
                document.querySelectorAll('#narrHelpModal [data-engine]').forEach(function (el) {
                    const k = el.getAttribute('data-engine');
                    el.hidden = !(k === 'qwen' ? q : k === 'breeze' ? b : k === 'both' ? (q && b) : k === 'qwen-only' ? (q && !b) : true);
                });
                if (!isTzOverlayOpen('narrHelpModal')) openTzOverlay('narrHelpModal', 'narrHelpClose', 'narrHelpOk');
            }
            else if (cmd === "help_about") {
                closeTzOverlay('helpModal');
                closeTzOverlay('narrHelpModal');
                if (!isTzOverlayOpen('aboutModal'))
                    openTzOverlay('aboutModal', 'aboutClose', 'aboutOk');
            }
            else if (cmd === "toggle_debug_hud") {
                if (typeof window.toggleDebugHUD === 'function') window.toggleDebugHUD();
            }
        }

        // Table size picker: 10 columns × 8 data-rows (Notepad-style hover grid)
        const TABLE_PICKER_COLS = 10;
        const TABLE_PICKER_ROWS = 8;
        let _tablePickerBuilt = false;
        let _tablePickerCols = 1;
        let _tablePickerRows = 1;

        function ensureTableSizePicker() {
            if (_tablePickerBuilt) return;
            const grid = document.getElementById('tableSizeGrid');
            if (!grid) return;
            grid.innerHTML = '';
            for (let r = 1; r <= TABLE_PICKER_ROWS; r++) {
                for (let c = 1; c <= TABLE_PICKER_COLS; c++) {
                    const cell = document.createElement('button');
                    cell.type = 'button';
                    cell.className = 'tz-table-picker-cell';
                    cell.setAttribute('data-c', String(c));
                    cell.setAttribute('data-r', String(r));
                    cell.setAttribute('aria-label', c + ' by ' + r + ' table');
                    cell.addEventListener('mouseenter', function () {
                        highlightTablePicker(c, r);
                    });
                    cell.addEventListener('click', function (e) {
                        e.preventDefault();
                        e.stopPropagation();
                        insertMarkdownTable(c, r);
                        closeTableSizePicker();
                    });
                    grid.appendChild(cell);
                }
            }
            const custom = document.getElementById('tableSizeCustom');
            if (custom) {
                custom.addEventListener('click', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    closeTableSizePicker(false);
                    openTableCustomModal();
                });
            }
            // Click outside closes
            document.addEventListener('mousedown', function (e) {
                const picker = document.getElementById('tableSizePicker');
                if (!picker || picker.style.display === 'none' || !picker.classList.contains('open')) return;
                if (picker.contains(e.target)) return;
                closeTableSizePicker();
            }, true);
            document.addEventListener('keydown', function (e) {
                if (e.key !== 'Escape') return;
                const picker = document.getElementById('tableSizePicker');
                if (!picker || !picker.classList.contains('open')) return;
                closeTableSizePicker();
                e.preventDefault();
            }, true);
            _tablePickerBuilt = true;
        }

        function highlightTablePicker(cols, rows) {
            _tablePickerCols = cols;
            _tablePickerRows = rows;
            const grid = document.getElementById('tableSizeGrid');
            const label = document.getElementById('tableSizeLabel');
            if (label) label.textContent = cols + ' × ' + rows + ' Table';
            if (!grid) return;
            const cells = grid.querySelectorAll('.tz-table-picker-cell');
            for (let i = 0; i < cells.length; i++) {
                const c = parseInt(cells[i].getAttribute('data-c'), 10);
                const r = parseInt(cells[i].getAttribute('data-r'), 10);
                if (c <= cols && r <= rows) cells[i].classList.add('on');
                else cells[i].classList.remove('on');
            }
        }

        /** Open grid picker (default for Ctrl+T / Table button). */
        function openTableSizePicker() {
            if (state.mode === 'wysiwyg') {
                try { state.targetTableBlock = getFormatTargetBlock(); } catch (e) {}
            }
            ensureTableSizePicker();
            const picker = document.getElementById('tableSizePicker');
            if (!picker) {
                openTableCustomModal();
                return;
            }
            picker.style.display = 'block';
            picker.classList.add('open');
            highlightTablePicker(1, 1);
        }

        function closeTableSizePicker(refocus) {
            const picker = document.getElementById('tableSizePicker');
            if (picker) {
                picker.classList.remove('open');
                picker.style.display = 'none';
            }
            if (refocus === false) return;
            if (state.mode === 'wysiwyg' && state.targetTableBlock) {
                try { state.targetTableBlock.focus(); } catch (e) {}
            } else if (state.mode === 'source' && sourceEditor) {
                try { sourceEditor.focus(); } catch (e2) {}
            }
        }

        /** Number fields for sizes beyond the 10×8 grid. */
        function openTableCustomModal() {
            if (state.mode === 'wysiwyg') {
                try { state.targetTableBlock = getFormatTargetBlock(); } catch (e) {}
            }
            const modal = document.getElementById('tableModal');
            if (modal) {
                modal.style.display = 'flex';
                const colInput = document.getElementById('tblCols');
                if (colInput) {
                    colInput.focus();
                    colInput.select();
                }
            }
        }

        function closeTableModal() {
            const modal = document.getElementById('tableModal');
            if (modal) modal.style.display = 'none';
            if (state.mode === 'wysiwyg' && state.targetTableBlock) {
                try { state.targetTableBlock.focus(); } catch (e) {}
            } else if (state.mode === 'source' && sourceEditor) {
                try { sourceEditor.focus(); } catch (e2) {}
            }
        }

        /**
         * Themed help/about overlays (not browser alert / WinForms MessageBox).
         * Shared shell: #helpModal, #aboutModal — class tz-help-overlay.
         */
        function isTzOverlayOpen(id) {
            const m = document.getElementById(id);
            return !!(m && m.classList.contains('open') && !m.hasAttribute('hidden'));
        }

        function openTzOverlay(id, closeId, okId) {
            const modal = document.getElementById(id);
            if (!modal) return;
            try { modal.removeAttribute('hidden'); } catch (eH) {}
            modal.hidden = false;
            modal.classList.add('open');
            const panel = modal.querySelector('.tz-help-panel');
            const closeBtn = (closeId && document.getElementById(closeId))
                || (okId && document.getElementById(okId));
            try {
                if (closeBtn) closeBtn.focus();
                else if (panel) panel.focus();
            } catch (eF) {}
        }

        function closeTzOverlay(id) {
            const modal = document.getElementById(id);
            if (!modal) return;
            const wasOpen = modal.classList.contains('open') || !modal.hasAttribute('hidden');
            modal.classList.remove('open');
            modal.hidden = true;
            if (!wasOpen) return;
            // The host may have shown this page over a native tab just for this panel.
            try { postMsg('overlay_closed'); } catch (eP) {}
            try {
                returnFocusToText(modal);
            } catch (eC) {}
        }

        // Removed: closeAllTzOverlays, and the isHelpModalOpen / openHelpModal /
        // closeHelpModal back-compat wrappers. The wiring and evals they were kept for
        // are gone -- nothing in the engine, the host, the template or the suites named
        // any of them. openTzOverlay / closeTzOverlay / isTzOverlayOpen are the interface.

        (function bindTzOverlaysOnce() {
            function wire(id, closeId, okId) {
                const modal = document.getElementById(id);
                if (!modal || modal.__tzOverlayBound) return;
                modal.__tzOverlayBound = true;
                function shut(e) {
                    if (e) e.preventDefault();
                    closeTzOverlay(id);
                }
                const closeBtn = closeId && document.getElementById(closeId);
                const okBtn = okId && document.getElementById(okId);
                if (closeBtn) closeBtn.addEventListener('click', shut);
                if (okBtn) okBtn.addEventListener('click', shut);
                modal.addEventListener('click', function (e) {
                    if (e.target === modal) shut(e);
                });
            }
            wire('helpModal', 'helpClose', 'helpOk');
            wire('aboutModal', 'aboutClose', 'aboutOk');
            wire('narrHelpModal', 'narrHelpClose', 'narrHelpOk');
            // Help > Narration and Help > About -> the User Guide (README) in a tab. The panel
            // closes, as the guide opens behind it in the editor.
            function wireGuide(btnId, modalId) {
                const g = document.getElementById(btnId);
                if (!g || g.__tzBound) return;
                g.__tzBound = true;
                g.addEventListener('click', function () {
                    closeTzOverlay(modalId);
                    try { postMsg('open_user_guide'); } catch (e) {}
                });
            }
            wireGuide('narrHelpGuide', 'narrHelpModal');
            wireGuide('aboutGuide', 'aboutModal');
            wireGuide('helpGuide', 'helpModal');

            // Syntax & Shortcuts: category tabs, live filter, and click-to-copy syntax snippets.
            (function () {
                const modal = document.getElementById('helpModal');
                if (!modal) return;
                const filterInput = document.getElementById('helpFilter');
                const tabs = Array.prototype.slice.call(modal.querySelectorAll('.tz-syn-tab'));
                const cards = Array.prototype.slice.call(modal.querySelectorAll('.tz-syn-card'));
                const emptyMsg = document.getElementById('helpEmpty');
                let activeCat = 'all';

                function applyHelpFilter() {
                    const q = filterInput ? String(filterInput.value || '').trim().toLowerCase() : '';
                    let shownCards = 0;
                    for (let c = 0; c < cards.length; c++) {
                        const card = cards[c];
                        const cats = String(card.getAttribute('data-cat') || '').split(/\s+/);
                        const catOk = activeCat === 'all' || cats.indexOf(activeCat) >= 0;
                        if (!catOk) {
                            card.hidden = true;
                            continue;
                        }
                        const h3 = card.querySelector('h3');
                        const headMatch = q && h3 && (h3.textContent || '').toLowerCase().indexOf(q) >= 0;
                        const rows = card.querySelectorAll('tbody tr');
                        let anyRow = false;
                        for (let r = 0; r < rows.length; r++) {
                            const row = rows[r];
                            const show = !q || headMatch || (row.textContent || '').toLowerCase().indexOf(q) >= 0;
                            row.hidden = !show;
                            if (show) anyRow = true;
                        }
                        card.hidden = !anyRow;
                        if (anyRow) shownCards++;
                    }
                    if (emptyMsg) emptyMsg.hidden = shownCards > 0;
                }

                window.tzResetHelpFilter = function () {
                    activeCat = 'all';
                    for (let i = 0; i < tabs.length; i++) {
                        const isAll = tabs[i].getAttribute('data-cat') === 'all';
                        tabs[i].classList.toggle('active', isAll);
                        tabs[i].setAttribute('aria-selected', isAll ? 'true' : 'false');
                    }
                    if (filterInput) filterInput.value = '';
                    applyHelpFilter();
                };

                if (filterInput) {
                    filterInput.addEventListener('input', applyHelpFilter);
                }
                for (let i = 0; i < tabs.length; i++) {
                    tabs[i].addEventListener('click', function () {
                        activeCat = this.getAttribute('data-cat') || 'all';
                        for (let j = 0; j < tabs.length; j++) {
                            const on = tabs[j] === this;
                            tabs[j].classList.toggle('active', on);
                            tabs[j].setAttribute('aria-selected', on ? 'true' : 'false');
                        }
                        applyHelpFilter();
                    });
                }

                modal.addEventListener('click', function (e) {
                    const btn = e.target && e.target.closest ? e.target.closest('.tz-syn-copy') : null;
                    if (!btn) return;
                    const txt = btn.getAttribute('data-copy');
                    if (txt == null) return;
                    const markCopied = function () {
                        btn.classList.add('copied');
                        if (btn.__tzCopyTimer) clearTimeout(btn.__tzCopyTimer);
                        btn.__tzCopyTimer = setTimeout(function () { btn.classList.remove('copied'); }, 900);
                    };
                    const fallbackCopy = function () {
                        try {
                            const ta = document.createElement('textarea');
                            ta.value = txt;
                            ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
                            document.body.appendChild(ta);
                            ta.select();
                            document.execCommand('copy');
                            ta.remove();
                            markCopied();
                        } catch (eFb) {}
                    };
                    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                        navigator.clipboard.writeText(txt).then(markCopied, fallbackCopy);
                    } else {
                        fallbackCopy();
                    }
                });
            })();

            // About -> "Report a problem or suggest a feature".
            //
            // A fixed command, deliberately not 'open_url:<href>'. A host handler that
            // launches whatever URL the page hands it is a hole: everything rendered in
            // this page is document content, and the shell is one postMessage away. The
            // host holds the address; the page can only ask for that one thing.
            //
            // The overlay stays open behind the browser: closing it would leave the
            // reader looking at the editor with no sign anything happened if the browser
            // takes a moment to come up.
            (function () {
                const fb = document.getElementById('aboutFeedback');
                if (!fb || fb.__tzBound) return;
                fb.__tzBound = true;
                fb.addEventListener('click', function () {
                    try { postMsg('feedback'); } catch (e) {}
                });
            })();

            // About -> "Buy me a coffee". Same fixed-command shape as feedback: the page
            // never learns the address. It also stays HIDDEN unless the host unhides it,
            // because only the host knows whether a support URL is configured at all.
            (function () {
                const sp = document.getElementById('aboutSupport');
                if (!sp || sp.__tzBound) return;
                sp.__tzBound = true;
                sp.addEventListener('click', function () {
                    try { postMsg('support'); } catch (e) {}
                });
            })();
            document.addEventListener('keydown', function (e) {
                if (e.key !== 'Escape') return;
                if (isTzOverlayOpen('narrHelpModal')) {
                    e.preventDefault();
                    e.stopPropagation();
                    closeTzOverlay('narrHelpModal');
                    return;
                }
                if (isTzOverlayOpen('aboutModal')) {
                    e.preventDefault();
                    e.stopPropagation();
                    closeTzOverlay('aboutModal');
                    return;
                }
                if (isTzOverlayOpen('helpModal')) {
                    e.preventDefault();
                    e.stopPropagation();
                    const hf = document.getElementById('helpFilter');
                    if (hf && hf.value) {
                        hf.value = '';
                        hf.dispatchEvent(new Event('input'));
                        hf.focus();
                        return;
                    }
                    closeTzOverlay('helpModal');
                }
            }, true);
        })();

        /** Build GFM table markdown and insert (shared by picker + custom modal). */
        function insertMarkdownTable(cols, rows) {
            cols = parseInt(cols, 10);
            rows = parseInt(rows, 10);
            if (isNaN(cols) || cols < 1) cols = 3;
            if (isNaN(rows) || rows < 1) rows = 3;
            if (cols > 20) cols = 20;
            if (rows > 50) rows = 50;

            const headerRow = '| ' + Array.from({ length: cols }, function (_, i) {
                return 'Header ' + (i + 1);
            }).join(' | ') + ' |';
            const sepRow = '| ' + Array.from({ length: cols }, function () { return '---'; }).join(' | ') + ' |';
            const bodyRows = Array.from({ length: rows }, function (_, r) {
                return '| ' + Array.from({ length: cols }, function (_, c) {
                    return 'Cell ' + (r + 1) + ',' + (c + 1);
                }).join(' | ') + ' |';
            }).join('\n');
            const tableMd = headerRow + '\n' + sepRow + '\n' + bodyRows;

            const pre = (typeof getMarkdownContent === 'function') ? getMarkdownContent(false) : '';

            if (state.mode === 'source') {
                const start = sourceEditor.selectionStart || 0;
                const end = sourceEditor.selectionEnd || 0;
                // As in Preview: the table goes after the caret's line, or takes its place if
                // the line is empty, and replaces no text. Inserting at the caret split the
                // line and glued its rest onto the table's last row ("| Cell 2,2 |two three"),
                // and with a selection the selected words were deleted.
                const val = sourceEditor.value || '';
                let ls = end; while (ls > 0 && val.charAt(ls - 1) !== '\n') ls--;
                let le = end; while (le < val.length && val.charAt(le) !== '\n') le++;
                const lineEmpty = !val.slice(ls, le).trim();
                const at = lineEmpty ? ls : le;
                const text = lineEmpty ? tableMd : '\n' + tableMd;
                const h1Rel = text.indexOf('Header 1');
                const caretPos = at + (h1Rel >= 0 ? h1Rel : 0);
                sourceEditor.setRangeText(text, at, le, 'end');
                sourceEditor.setSelectionRange(caretPos, caretPos);
                sourceEditor.focus();
                resizeSourceEditor();
                if (typeof HistoryManager !== 'undefined') {
                    try {
                        HistoryManager.recordEditPair(pre, sourceEditor.value);
                        if (typeof HistoryManager.setTopCarets === 'function') {
                            HistoryManager.setTopCarets(
                                { mode: 'source', start: caretPos, end: caretPos, exact: true },
                                { mode: 'source', start: start, end: start, exact: true }
                            );
                        }
                    } catch (e) {}
                }
                if (typeof _sourceFormatSel !== 'undefined') _sourceFormatSel = null;
                if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                savePreferences();
                updateStats();
                return;
            }

            let active = state.targetTableBlock;
            if (!active || !active.classList || !active.classList.contains('block')) {
                const blocks = editor.querySelectorAll('.block');
                if (blocks.length > 0) active = blocks[blocks.length - 1];
            }
            const preBi = (active && typeof formatBlockIndex === 'function') ? formatBlockIndex(active) : 0;
            let preOff = 0;
            try {
                const po = (active && typeof getPlainOffsetsInBlock === 'function') ? getPlainOffsetsInBlock(active) : null;
                if (po && po.start != null) preOff = po.start | 0;
            } catch (ePo) {}
            let targetBlock = null;
            if (active && active.classList.contains('block')) {
                let raw = active.getAttribute('data-raw') || active.innerText;
                if (!String(raw || '').trim()) {
                    writeBlockRaw(active, tableMd);
                    targetBlock = active;
                } else {
                    targetBlock = createBlock(tableMd, active);
                }
            } else {
                targetBlock = createBlock(tableMd);
            }
            if (targetBlock) {
                focusBlock(targetBlock, 0);
                // Into the first header cell, at its start, as Source does. Offset 0 of the
                // table's block is outside the grid, so the first key typed left the table and
                // landed on a new line below it (before 0.21.12 too).
                try {
                    const th = typeof tableCellAt === 'function' ? tableCellAt(targetBlock, -1, 0) : null;
                    if (th) {
                        const r = document.createRange();
                        r.selectNodeContents(th);
                        r.collapse(true);
                        const s = window.getSelection();
                        s.removeAllRanges();
                        s.addRange(r);
                    }
                } catch (eCell) {}
                if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
            }
            if (typeof HistoryManager !== 'undefined') {
                try {
                    HistoryManager.recordEditPair(pre, getMarkdownContent(false));
                    const postBi = (targetBlock && typeof formatBlockIndex === 'function') ? formatBlockIndex(targetBlock) : -1;
                    if (postBi >= 0 && typeof HistoryManager.setTopCarets === 'function') {
                        HistoryManager.setTopCarets(
                            { mode: 'wysiwyg', blockIndex: postBi, offset: 0, exact: true },
                            { mode: 'wysiwyg', blockIndex: preBi >= 0 ? preBi : 0, offset: preOff, exact: true }
                        );
                    }
                } catch (e2) {}
            }
            updateStats();
            updateOutline();
            savePreferences();
        }

        function confirmInsertTable() {
            const colInput = document.getElementById('tblCols');
            const rowInput = document.getElementById('tblRows');
            let cols = parseInt(colInput ? colInput.value : 3, 10);
            let rows = parseInt(rowInput ? rowInput.value : 3, 10);
            const modal = document.getElementById('tableModal');
            if (modal) modal.style.display = 'none';
            insertMarkdownTable(cols, rows);
        }

        // Wired here rather than as onclick="" in the template: the page's
        // Content-Security-Policy allows no inline script, handlers included.
        (function wireTableModal() {
            const modal = document.getElementById('tableModal');
            if (!modal) return;
            modal.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') { closeTableModal(); e.preventDefault(); }
            });
            ['tblCols', 'tblRows'].forEach(function (id) {
                const input = document.getElementById(id);
                if (input) input.addEventListener('keydown', function (e) {
                    if (e.key === 'Enter') { confirmInsertTable(); e.preventDefault(); }
                });
            });
            const cancel = document.getElementById('tblCancel');
            if (cancel) cancel.addEventListener('click', closeTableModal);
            const insert = document.getElementById('tblInsert');
            if (insert) insert.addEventListener('click', confirmInsertTable);
        })();


