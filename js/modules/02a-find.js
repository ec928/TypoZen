// TypoZen module: 02a-find.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Find and Replace: the bar, the matches, and showing them on the page and in Source.

        // --- DOCUMENT FIND (editor + source only; never sidebar/outline/chrome) ---
        const findState = {
            query: '',
            matches: [], // { start, end } char offsets in search haystack
            index: -1,
            ranges: [],
            /** 'source' | 'visual' (full DOM) | 'model' (virt: full DocumentModel markdown) */
            kind: 'visual'
        };

        /**
         * Up / Down step search hits while a query has results ("search mode").
         *
         * Product rule (see README / docs/for-agents.md):
         *   - Normal Preview: arrows move the caret.
         *   - Search mode (findState has matches): Up/Down = prev/next hit.
         *   - Reader (no caret): Up/Down page unless search mode claims them.
         *
         * Never while focus is in a real INPUT/TEXTAREA (sidebar search, find bar).
         * contenteditable #editor is allowed — that is where document search runs.
         */
        function bindReaderFindKeys() {
            if (!editor || editor.__tzReaderFindKeys) return;
            editor.__tzReaderFindKeys = true;
            document.addEventListener('keydown', function (e) {
                if (!findState.matches || !findState.matches.length) return;
                if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                if (state.mode === 'source') return;

                const t = e.target;
                if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || isSourceNode(t))) return;
                if (t && t.closest && t.closest('#sidebar, #findBar, #tableModal, #helpModal, #aboutModal, #narrHelpModal')) return;

                e.preventDefault();
                e.stopPropagation();
                findStep(e.key === 'ArrowUp' ? -1 : 1);
                try { updateSidebarSearchCount(); } catch (err) {}
                try { focusEditorNoScroll(); } catch (err2) {}
            }, true);
        }

        function isFindBarOpen() {
            const bar = document.getElementById('findBar');
            return !!(bar && bar.classList.contains('open'));
        }

        function findBarHasFocus() {
            const bar = document.getElementById('findBar');
            return !!(bar && document.activeElement && bar.contains(document.activeElement));
        }

        /** In the Replace box. The search that runs a moment after Find is typed in took the focus
         *  back from it, so a replacement typed straight away went into Find (2026-12-24). */
        function typingReplacement() {
            return !!document.activeElement && document.activeElement.id === 'replaceInput';
        }

        function focusFindInput(selectAll) {
            const input = document.getElementById('findInput');
            if (!input || !isFindBarOpen()) return false;
            let again = false;
            const attempt = () => {
                if (again && typingReplacement()) return true;
                again = true;
                try {
                    input.focus({ preventScroll: true });
                } catch (e) {
                    try { input.focus(); } catch (e2) {}
                }
                if (selectAll) {
                    try { input.select(); } catch (e3) {}
                }
                return document.activeElement === input;
            };
            if (attempt()) return true;
            // Host/WebView often steals focus on the same turn as Ctrl+F — retry
            requestAnimationFrame(() => {
                if (attempt()) return;
                setTimeout(attempt, 0);
                setTimeout(attempt, 40);
                setTimeout(attempt, 120);
            });
            return document.activeElement === input;
        }

        function openFindBar(prefill, focusReplace) {
            const bar = document.getElementById('findBar');
            const input = document.getElementById('findInput');
            const replaceInput = document.getElementById('replaceInput');
            if (!bar || !input) return;
            bar.classList.add('open');
            if (prefill != null && prefill !== '') input.value = prefill;
            else if (!input.value) {
                try {
                    const sel = window.getSelection();
                    if (sel && !sel.isCollapsed && sel.toString().trim()) {
                        input.value = sel.toString().trim().slice(0, 200);
                    } else if (state.mode === 'source' && sourceEditor) {
                        const a = sourceEditor.selectionStart, b = sourceEditor.selectionEnd;
                        if (b > a) input.value = sourceEditor.value.substring(a, b).slice(0, 200);
                    }
                } catch (e) {}
            }
            runFind(input.value, false, { navigate: false });
            findFromHere();
            try { syncFindReplaceAvailability(); } catch (eRep) {}
            if (focusReplace && input.value && replaceInput && !replaceInput.disabled) {
                // Now, as Find does: a frame later, the first letters typed after Ctrl+H went elsewhere.
                const go = () => { try { replaceInput.focus({ preventScroll: true }); replaceInput.select(); } catch (e) {} };
                go();
                if (document.activeElement !== replaceInput) requestAnimationFrame(go);
            } else {
                focusFindInput(true);
            }
        }

        function isReadOnlyFindSurface() {
            if (window.tzPdfActive) return true;
            return DocumentModel.kind === 'epub';
        }

        function syncFindReplaceAvailability() {
            const hide = isReadOnlyFindSurface();
            const ids = ['replaceInput', 'findReplaceOne', 'findReplaceAll'];
            for (let i = 0; i < ids.length; i++) {
                const el = document.getElementById(ids[i]);
                if (!el) continue;
                el.disabled = hide;
                el.hidden = hide;
            }
            const lab = document.querySelector('label[for="replaceInput"]');
            if (lab) lab.hidden = hide;
        }

        /** Hide Ctrl+F chrome only — never touch shared findState / sidebar results. */
        function hideFindBarChrome() {
            const bar = document.getElementById('findBar');
            if (!bar) return;
            bar.classList.remove('open');
            // Hidden, the bar must not keep focus. Chromium only moves focus off a
            // display:none element at its next rendered frame, so until then the hidden
            // input still held it -- and showSelPop, which stands down while an input has
            // focus, refused to appear. Where no frames are drawn (a window on a hidden
            // desktop) that "until then" never ended. Blur now: the same end state, at once.
            try {
                const ae = document.activeElement;
                if (ae && bar.contains(ae) && typeof ae.blur === 'function') ae.blur();
            } catch (e) {}
            // The bar going away is when the notice has to stand on its own.
            try { syncSearchModeNotice(); } catch (eN) {}
        }

        /**
         * Esc in Find: close it and give the keyboard back to the text, the current match
         * selected (as Notepad and VS Code do). closeFindBar alone blurred the box and left
         * focus on nothing: in Source, and in 2-Col where the match was on a page not yet in
         * view, the next letters typed went nowhere (2026-11-22, long file).
         */
        function closeFindBarToText() {
            let m = null, kind = null, srcSel = null, range = null;
            try { kind = findState.kind; m = findState.matches && findState.index >= 0 ? findState.matches[findState.index] : null; } catch (e0) {}
            try { if (state.mode === 'source' && sourceEditor) srcSel = { a: sourceEditor.selectionStart | 0, b: sourceEditor.selectionEnd | 0 }; } catch (e1) {}
            try {
                if (state.mode !== 'source' && editor) {
                    let s = window.getSelection();
                    if (!(s && s.rangeCount && s.anchorNode && editor.contains(s.anchorNode)) && m && kind === 'model') {
                        // Drawn but not selected while Find has the keyboard.
                        const at = findState.ranges && findState.ranges[findState.currentRange];
                        if (!(at && at.startContainer.isConnected)) revealModelMatch(m, true, false);
                        range = (findState.ranges && findState.ranges[findState.currentRange]) || null;
                        if (range) range = range.cloneRange();
                        s = window.getSelection();
                    }
                    if (s && s.rangeCount && s.anchorNode && editor.contains(s.anchorNode)) range = s.getRangeAt(0).cloneRange();
                }
            } catch (e2) {}
            closeFindBar();
            try {
                if (state.mode === 'source' && sourceEditor) {
                    sourceEditor.focus();
                    if (m && m.start != null && m.end != null && kind === 'source') sourceEditor.setSelectionRange(m.start | 0, m.end | 0);
                    else if (srcSel) sourceEditor.setSelectionRange(srcSel.a, srcSel.b);
                    return;
                }
                if (!range) { returnFocusToText(null); return; }   // nothing found: back to the caret
                try { focusEditorNoScroll(); } catch (eF) { try { editor.focus({ preventScroll: true }); } catch (eF2) {} }
                if (range && range.startContainer && range.startContainer.isConnected) {
                    selectRange(range);
                }
            } catch (e3) {}
        }

        function closeFindBar() {
            hideFindBarChrome();
            // Ctrl+F and the Search sidebar share findState. Closing the find bar must
            // not wipe a live sidebar search (that showed 1/6 then 0/0 + "No results...").
            clearFindHighlights();
            const side = document.getElementById('sidebarSearchInput');
            const sideQ = side ? String(side.value || '').trim() : '';
            const searchPane = document.getElementById('tab-search');
            const searchActive = !!(searchPane && searchPane.classList.contains('active'));
            // Only fall back to the sidebar's query if the sidebar is actually open.
            // Otherwise, closing the find bar would resurrect old searches instead of exiting search mode.
            const keepQ = searchActive ? (sideQ || (findState.query ? String(findState.query) : '')) : '';
            if (keepQ) {
                if (side && !sideQ) side.value = keepQ;
                // Keep matches for the sidebar; re-paint highlights for the current hit.
                try {
                    runFind(keepQ, true, { navigate: false });
                    updateSearchSidebar();
                    updateSidebarSearchCount();
                } catch (e) {
                    try { updateSearchSidebar(); } catch (e2) {}
                }
                return;
            }
            findState.query = '';
            findState.matches = [];
            findState.ranges = [];
            findState.currentRange = -1;
            findState.index = -1;
            clearSourceHighlights();
            updateFindCount();
        }

        function clearFindHighlights() {
            try {
                if (window.CSS && CSS.highlights) {
                    const h1 = CSS.highlights.get('typozen-find');
                    if (h1) h1.clear();
                    const h2 = CSS.highlights.get('typozen-find-current');
                    if (h2) h2.clear();
                    CSS.highlights.delete('typozen-find');
                    CSS.highlights.delete('typozen-find-current');
                }
            } catch (e) {}
        }

        /**
         * Search mode is findState.matches.length > 0, including after the sidebar
         * and the Find bar have both been closed. The notice is the thing that says
         * so. Source keeps ordinary arrows, so it must not claim they step matches.
         * The Left/Right sentence uses the same condition as the page-key handler.
         *
         * It lives in the host's status bar (Ed, 2026-12-02: a notice floating over
         * the text was in the way). The page sends the line as `search_mode:<text>`,
         * an empty text meaning off, and only when it changes. The page's own notice
         * is the fallback for when there is no status bar to show it -- switched off,
         * ZenMode, or no host at all (the test page) -- because Up and Down still step
         * through matches then, and that must never happen without a word on screen.
         */
        let _searchModeSent = null;
        function searchModeInStatusBar() {
            if (typeof window.__tzStatusBarShown === 'boolean') return window.__tzStatusBarShown;
            // Inside TypoZen the status bar is up unless the host says otherwise (it
            // answers every change of search mode with statusbar_shown).
            return !!(window.chrome && window.chrome.webview);
        }
        function syncSearchModeNotice() {
            const n = (findState.matches && findState.matches.length) || 0;
            let msg = '';
            if (n) {
                const shown = (findState.index >= 0 ? findState.index + 1 : 0) + '/' + n;
                msg = 'Search mode ' + shown;
                if (!(state.mode === 'source')) {
                    msg += ' · Up and Down step through matches';
                    try {
                        if (state.pageAdvance && isPaginatedLayout()) {
                            msg += ' · Left and Right turn the page';
                        }
                    } catch (ePage) {}
                }
            }
            if (msg !== _searchModeSent) {
                _searchModeSent = msg;
                try { postMsg('search_mode:' + msg); } catch (ePost) {}
            }
            const el = document.getElementById('searchModeNotice');
            if (!el) return;
            if (!msg || searchModeInStatusBar()) {
                el.hidden = true;
                return;
            }
            el.hidden = false;
            const text = document.getElementById('searchModeNoticeText');
            if (text) text.textContent = msg;
        }

        /**
         * Leave search mode from the notice. Same end state as clearing the sidebar
         * field: both query boxes empty, no matches, no highlights. Also hides the
         * Find bar, because a closed bar used to keep the query and the mode.
         */
        function exitSearchMode() {
            // Clearing goes through clearSidebarSearch, whose commitSearchFocus puts the
            // caret at the start of the reading line. Clear search is not a jump: the
            // caret goes back where the reader left it.
            const was = currentSelection();
            try { clearSidebarSearch(); } catch (eC) {}
            const findIn = document.getElementById('findInput');
            if (findIn && findIn.value) {
                findIn.value = '';
                try { runFind('', false, { navigate: false }); } catch (eF) {}
            }
            try { hideFindBarChrome(); } catch (eH) {}
            try { syncSearchModeNotice(); } catch (eN) {}
            try {
                if (state.mode === 'source') sourceEditor.focus();
                else if (was) placeSelection(was.a, was.f);
                else focusEditorNoScroll();
            } catch (eE) {}
        }

        function updateFindCount() {
            try { syncSearchModeNotice(); } catch (eN) {}
            const el = document.getElementById('findCount');
            if (!el) return;
            const n = findState.matches.length;
            if (!findState.query || n === 0) {
                el.textContent = findState.query ? '0/0' : '0/0';
                updateSearchSidebar();
                return;
            }
            el.textContent = (findState.index + 1) + '/' + n;
            updateSearchSidebar();
        }

        /**
         * Bring a find range on screen using whichever navigation the layout uses.
         *
         * Paginated views take the visual find path, not the model one: virtualization is
         * off in page mode, so getFindHaystack falls through to the wysiwyg index. That
         * path scrolled mainContainer, which is overflow-hidden while paginated, so
         * clicking a search result did nothing at all.
         */
        function revealVisualRange(r) {
            if (!r) return;
            if (!isPaginatedLayout()) { scrollRangeIntoMain(r); return; }
            let el = r.startContainer;
            if (el && el.nodeType === 3) el = el.parentElement;
            while (el && !(el.classList && el.classList.contains('block'))) el = el.parentElement;
            const mi = el ? DocumentModel.modelIndexOfEl(el) : -1;
            if (mi >= 0) goToPageHoldingBlock(mi);
        }

        window.findJumpTo = function(index) {
            if (!findState.matches.length || index < 0 || index >= findState.matches.length) return;
            // Leave a breadcrumb so Back to Where You Were can restore reading position.
            try { captureReturnJump(); } catch (eRj) {}
            findState.index = index;
            findState.unseen = false;
            const findBarOpen = isFindBarOpen();
            if (state.mode === 'source' || findState.kind === 'source' || isSourceSurfaceActive()) {
                const m = findState.matches[findState.index];
                // Always select + scroll the hit in Source so the list and the text agree.
                scrollSourceMatchIntoView(m.start, m.end, true);
                paintSourceHighlights();
            } else if (findState.kind === 'pdf') {
                window.tzPdfShowMatches(findState.matches, findState.index, true);
            } else if (findState.kind === 'model') {
                revealModelMatch(findState.matches[findState.index], true, !findBarOpen);
            } else {
                const r = revealCurrentVisualMatch();
                if (r) {
                    // Same arrival flash as marks / model search.
                    try {
                        let n = r.startContainer;
                        if (n && n.nodeType === 3) n = n.parentElement;
                        const blk = n && n.closest ? n.closest('.block') : null;
                        const mi = blk
                            ? DocumentModel.modelIndexOfEl(blk) : -1;
                        if (mi >= 0) flashMarkFocus(mi);
                    } catch (eFl) {}
                }
            }
            updateFindCount();
            // Only reclaim focus for Ctrl+F; sidebar jumps leave the caret on the match.
            if (findBarOpen) focusFindInput(false);
        };

        /** Collect text nodes under #editor only (skips sidebar, find bar, etc.). */
        function collectEditorTextNodes() {
            const nodes = [];
            if (!editor) return nodes;
            const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, {
                acceptNode: function (node) {
                    if (!node.nodeValue || node.nodeValue.length === 0) return NodeFilter.FILTER_REJECT;
                    return NodeFilter.FILTER_ACCEPT;
                }
            });
            let n;
            while ((n = walker.nextNode())) nodes.push(n);
            return nodes;
        }

        /**
         * Build a continuous haystack of editor visible text + map each char to a text node + offset.
         * Uses rendered text (inner text flow) so find matches what the user sees.
         */
        function buildWysiwygSearchIndex() {
            const nodes = collectEditorTextNodes();
            const parts = [];
            const map = []; // map[charIndex] = { node, offset }
            let lastBlock = null;
            for (let i = 0; i < nodes.length; i++) {
                const node = nodes[i];
                const text = node.nodeValue;

                // Separate blocks with a newline. Without it the haystack ran every block
                // together, so a query could match across a block boundary and the sidebar
                // snippets read as "...marker row 14- bullet item o...". The newline also
                // gives this surface line numbers, which the model path already had.
                let block = null;
                try { block = getAncestorBlock(node); } catch (e) {}
                if (lastBlock !== null && block !== lastBlock) {
                    map.push({ node: node, offset: 0, boundary: true });
                    parts.push('\n');
                }
                lastBlock = block;

                for (let j = 0; j < text.length; j++) {
                    map.push({ node: node, offset: j });
                    parts.push(text.charAt(j));
                }
            }
            return { haystack: parts.join(''), map: map };
        }

        /**
         * 1-based line numbers for a set of ascending match offsets.
         * One pass over the haystack rather than a scan per match: a 4500-line document
         * with several hundred hits made the per-match version visibly stutter.
         */
        function lineNumbersForOffsets(haystack, offsets) {
            const out = new Array(offsets.length);
            let line = 1, pos = 0;
            for (let i = 0; i < offsets.length; i++) {
                const target = offsets[i];
                while (pos < target && pos < haystack.length) {
                    if (haystack.charCodeAt(pos) === 10) line++;
                    pos++;
                }
                out[i] = line;
            }
            return out;
        }

        /**
         * Model block holding an offset in the visual (non-virtualized) haystack.
         * That haystack is built from the mounted blocks in order, separated by newlines,
         * so the block is found by walking the same map the index was built from.
         */
        function blockIndexFromMap(map, off) {
            if (!map || !map.length) return 0;
            const entry = map[Math.max(0, Math.min(map.length - 1, off | 0))];
            if (!entry || !entry.node) return 0;
            let el = entry.node.parentElement;
            while (el && !(el.classList && el.classList.contains('block'))) el = el.parentElement;
            const mi = el ? DocumentModel.modelIndexOfEl(el) : -1;
            return mi >= 0 ? mi : 0;
        }

        /** Bounds of the line containing an offset. */
        function lineBoundsAt(haystack, offset) {
            let s = haystack.lastIndexOf('\n', Math.max(0, offset - 1));
            s = (s < 0) ? 0 : s + 1;
            let e = haystack.indexOf('\n', offset);
            if (e < 0) e = haystack.length;
            return { start: s, end: e };
        }

        function getFindOptions() {
            // Canonical boxes are the Ctrl+F ones; sidebar buttons toggle those (see
            // wireSearchOptionButtons). Keep aria-pressed in step before reading.
            try { syncSearchOptionButtons(); } catch (eSync) {}
            const mc = document.getElementById('findMatchCase');
            const ww = document.getElementById('findWholeWord');
            return {
                matchCase: !!(mc && mc.checked),
                wholeWord: !!(ww && ww.checked)
            };
        }

        function isWordChar(ch) {
            return ch && /[A-Za-z0-9_]/.test(ch);
        }

        function findAllIndices(haystack, query, opts) {
            const matches = [];
            if (!query || !haystack) return matches;
            const matchCase = opts && opts.matchCase;
            const wholeWord = opts && opts.wholeWord;
            // Offsets must be into `haystack` itself: Replace splices by them. Lowercasing
            // a copy and searching that is not safe -- toLowerCase() can change length
            // ('İ' becomes two code units), so every match after one was shifted and
            // Replace All wrote into the middle of the neighbouring words. A regex with the
            // i flag folds case per character without changing the text it reports on.
            const re = matchCase ? null
                : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
            let from = 0;
            while (from <= haystack.length - query.length) {
                let idx, len;
                if (re) {
                    re.lastIndex = from;
                    const m = re.exec(haystack);
                    if (!m) break;
                    idx = m.index;
                    len = m[0].length;
                } else {
                    idx = haystack.indexOf(query, from);
                    if (idx < 0) break;
                    len = query.length;
                }
                let ok = true;
                if (wholeWord) {
                    const before = idx > 0 ? haystack.charAt(idx - 1) : '';
                    const after = idx + len < haystack.length ? haystack.charAt(idx + len) : '';
                    if (isWordChar(before) || isWordChar(after)) ok = false;
                }
                if (ok) matches.push({ start: idx, end: idx + len });
                from = idx + Math.max(1, len);
            }
            return matches;
        }

        function rangesFromWysiwygMatches(matches, map) {
            const ranges = [];
            for (let i = 0; i < matches.length; i++) {
                const m = matches[i];
                if (m.start >= map.length || m.end - 1 >= map.length) continue;
                const a = map[m.start];
                const b = map[m.end - 1];
                if (!a || !b) continue;
                try {
                    const r = document.createRange();
                    r.setStart(a.node, a.offset);
                    r.setEnd(b.node, b.offset + 1);
                    ranges.push(r);
                } catch (e) {}
            }
            return ranges;
        }

        function applyWysiwygHighlights() {
            clearFindHighlights();
            if (!CSS || !CSS.highlights || findState.ranges.length === 0) return;
            try {
                const all = new Highlight(...findState.ranges);
                CSS.highlights.set('typozen-find', all);
                // findState.index counts matches in the whole document; ranges holds only
                // what is mounted. findState.currentRange is the position of the active
                // match within THIS list, and is the only one of the two that can index it.
                const cur = (findState.currentRange != null && findState.currentRange >= 0)
                    ? findState.currentRange
                    : -1;
                if (cur >= 0 && cur < findState.ranges.length) {
                    CSS.highlights.set('typozen-find-current', new Highlight(findState.ranges[cur]));
                }
            } catch (e) {
                // Highlight API unavailable — still navigate via selection
            }
        }

        /* ------------------------------------------------------------------
           Source-mode search highlighting.

           Preview marks every hit with the CSS Custom Highlight API. Source draws them as
           CodeMirror decorations on its own text (sourceEditor.setSearchMarks,
           01a-source.js), in Preview's colours -- including the current hit in solid
           accent with --accent-tx, which the textarea's painted mirror could never do,
           because the glyphs on screen were the textarea's and not the mirror's. The
           mirror, and the geometry-matching that kept it on its words, went with the
           textarea (docs/archive/codemirror-source-plan.md, Phase 4).
           ------------------------------------------------------------------ */

        let _srcHlSig = '';         // redraw the marks only when they would differ

        /**
         * Past this many marks the document is not being searched, it is being dyed:
         * every line hit and nothing picked out. Above it the current hit alone is drawn,
         * which is still the one thing the reader is actually looking at.
         */
        const SRC_HL_MAX_MARKS = 8000;

        function invalidateSourceHighlights() {
            _srcHlSig = '';
            if (!(findState.query && findState.matches && findState.matches.length)) {
                clearSourceHighlights();
                return;
            }
            // findState.matches are offsets into the text BEFORE this edit. Painting them
            // again put every mark after the edit that many characters too early: typing
            // above a hit slid its mark left one character per keystroke (Ed, 2026-09-27).
            // So the search itself is re-run on the new text, shortly; until then the
            // marks move with the text on their own (decorations map through edits).
            clearTimeout(_srcSearchRefresh);
            _srcSearchRefresh = setTimeout(function () {
                const q = findState.query;
                if (!q || state.mode !== 'source') return;
                try { runFind(q, true, { navigate: false }); } catch (eF) {}
                try { updateSearchSidebar(); } catch (eS) {}
                try { updateSidebarSearchCount(); } catch (eC) {}
            }, 300);
        }
        let _srcSearchRefresh = 0;

        function clearSourceHighlights() {
            _srcHlSig = '';
            if (sourceEditor) sourceEditor.setSearchMarks([]);
        }

        /**
         * Mark every match, and the current one.
         *
         * findState.matches holds offsets into the same string as sourceEditor.value --
         * getFindHaystack returns that value for the source surface -- so they are
         * decoration positions directly. No second search, and no second opinion about
         * what matched.
         */
        function paintSourceHighlights() {
            if (!sourceEditor || !isSourceSurfaceActive()) { clearSourceHighlights(); return; }
            const matches = findState.matches || [];
            if (!findState.query || matches.length === 0) { clearSourceHighlights(); return; }
            const cur = findState.index;
            const capped = matches.length > SRC_HL_MAX_MARKS;
            const sig = findState.query + '|' + matches.length + '|' + sourceEditor.value.length + '|'
                + cur + '|' + (capped ? 'cap' : 'all');
            if (sig === _srcHlSig) return;
            _srcHlSig = sig;
            if (capped) sourceEditor.setSearchMarks(cur >= 0 && cur < matches.length ? [matches[cur]] : [], 0);
            else sourceEditor.setSearchMarks(matches, cur);
        }

        function scrollRangeIntoMain(range) {
            if (!range || !mainContainer) return;
            try {
                const rect = range.getBoundingClientRect();
                const cRect = mainContainer.getBoundingClientRect();
                const pad = 80;
                if (rect.top < cRect.top + pad || rect.bottom > cRect.bottom - pad) {
                    const delta = rect.top - cRect.top - cRect.height / 3;
                    mainContainer.scrollTop += delta;
                }
            } catch (e) {
                try {
                    const node = range.startContainer;
                    const el = node.nodeType === 1 ? node : node.parentElement;
                    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
                } catch (e2) {}
            }
        }

        function scrollSourceMatchIntoView(start, end, takeFocus) {
            if (!sourceEditor) return;
            try {
                if (takeFocus) sourceEditor.focus();
                window._tzSuppressSelPop = true;
                sourceEditor.setSelectionRange(start, end);
                setTimeout(() => { window._tzSuppressSelPop = false; }, 100);
            } catch (e) {}
            try { paintSourceHighlights(); } catch (eP) {}
            // CodeMirror knows where every line is laid out, wrapped or not.
            try {
                sourceEditor.scrollToOffset(start, Math.min(120, sourceEditor.clientHeight / 3));
                if (mainContainer) mainContainer.scrollTop = 0;
            } catch (eC) {}
        }

        /**
         * True when the Source textarea holds the live document for search/edit.
         *
         * Do NOT use offsetHeight/offsetParent: opening the Ctrl+F bar can collapse the
         * textarea's layout box to 0 while its .value still has the full file. That made
         * isSourceSurfaceActive false, so find/search used DocumentModel (wrong/stale
         * buffer) → 0/0 with the match on screen. Closing Ctrl+F restored geometry and
         * Alt+S suddenly worked — same bug, not two features fighting.
         */
        function isSourceSurfaceActive() {
            if (state.mode === 'source') return true;
            try {
                if (!sourceEditor) return false;
                const srcDisp = (sourceEditor.style && sourceEditor.style.display) || '';
                if (srcDisp === 'none') return false;
                if (!(sourceEditor.value || '').length) return false;
                // Plain/HTML path: editor emptied and hidden, source filled.
                if (editor) {
                    const edDisp = (editor.style && editor.style.display) || '';
                    if (edDisp === 'none') return true;
                    if (!editor.querySelector || !editor.querySelector('.block')) return true;
                }
                if (isSourceFocused()) return true;
            } catch (e) {}
            return false;
        }

        /**
         * Single search surface for count + navigation.
         * Source → textarea. Full Preview → rendered DOM text. Virtualized Preview → full
         * DocumentModel markdown (mounted DOM alone would miss off-screen hits).
         * Replace always rewrites full markdown via getMarkdownContent().
         */
        function getFindHaystack() {
            // A PDF on screen is searched by its pages' text (10-pdf.js).
            if (window.tzPdfActive && typeof window.tzPdfFindSurface === 'function') return window.tzPdfFindSurface();
            if (isSourceSurfaceActive()) {
                return { haystack: sourceEditor ? sourceEditor.value : '', map: null, kind: 'source' };
            }
            // Search the model whenever there is one, not the mounted DOM.
            //
            // This used to switch on virtEnabled, which meant the surface changed with the
            // layout: page mode turns virtualization off, so the same document searched the
            // markdown while scrolling and the viewport text while paginated. The two give
            // different results. In the DOM a wrapped paragraph is one long run, so eight
            // matches inside it all reported the same line and their snippets came out as
            // mid-word fragments, while the same search in Scroll mode listed them cleanly
            // one markdown line at a time.
            //
            // The model is also the only surface that covers the whole document rather than
            // whatever happens to be mounted.
            if (DocumentModel.blocks && DocumentModel.blocks.length) {
                // A book is searched by its text. Its raw is HTML, so searching that would
                // match class names and hrefs -- and would do it invisibly, since a hit
                // inside an attribute has no on-screen position to scroll to.
                if (DocumentModel.kind === 'epub') {
                    return { haystack: DocumentModel.toPlainText(), map: null, kind: 'model' };
                }
                try { DocumentModel.syncMountedToModel(); } catch (eS) {}
                try {
                    flushActiveBlockToRaw();
                } catch (eF) {}
                let md = '';
                try { md = DocumentModel.toMarkdown(); } catch (eT) {
                    try { md = getMarkdownContent(false, { flushActive: true }); } catch (eG) { md = ''; }
                }
                return { haystack: md, map: null, kind: 'model' };
            }
            const idx = buildWysiwygSearchIndex();
            return { haystack: idx.haystack, map: idx.map, kind: 'visual' };
        }

        /**
         * Map a char offset in DocumentModel.toMarkdown() → block index + offset in that block's raw.
         * toMarkdown joins blocks with '\n' (same as getMarkdownContent model path).
         */
        function markdownOffsetToBlock(offset) {
            const blocks = DocumentModel.blocks
                ? DocumentModel.blocks : [];
            let pos = 0;
            const n = blocks.length;
            if (!n) return { blockIndex: 0, offsetInBlock: 0, blockStart: 0 };
            const off = Math.max(0, offset | 0);
            // For a book the search offsets come from toPlainText(), so the walk has to be
            // over the same strings. Walking the HTML instead made every offset land in a
            // block far from the match -- searching found the right words and then showed
            // somewhere else entirely.
            const book = DocumentModel.kind === 'epub';
            for (let i = 0; i < n; i++) {
                const raw = book ? DocumentModel.blockText(i)
                                 : String(blocks[i].raw == null ? '' : blocks[i].raw);
                const end = pos + raw.length;
                // Match at the joining newline belongs to the next block start
                if (off < end || (off === end && i === n - 1)) {
                    return { blockIndex: i, offsetInBlock: Math.min(raw.length, Math.max(0, off - pos)), blockStart: pos };
                }
                if (off === end && i < n - 1) {
                    // exactly on '\n' between blocks → start of next
                    pos = end + 1;
                    continue;
                }
                pos = end + 1; // +1 for '\n'
            }
            const last = n - 1;
            const lastRaw = String(blocks[last].raw == null ? '' : blocks[last].raw);
            return { blockIndex: last, offsetInBlock: lastRaw.length, blockStart: Math.max(0, pos - lastRaw.length - 1) };
        }

        /**
         * Build text-node index under a single root (one .block), for post-mount highlight.
         */
        function buildSearchIndexInRoot(root) {
            const nodes = [];
            if (!root) return { haystack: '', map: [] };
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
                acceptNode: function (node) {
                    if (!node.nodeValue || node.nodeValue.length === 0) return NodeFilter.FILTER_REJECT;
                    return NodeFilter.FILTER_ACCEPT;
                }
            });
            let n;
            while ((n = walker.nextNode())) nodes.push(n);
            let haystack = '';
            const map = [];
            for (let i = 0; i < nodes.length; i++) {
                const node = nodes[i];
                const text = node.nodeValue;
                for (let j = 0; j < text.length; j++) {
                    map.push({ node: node, offset: j });
                    haystack += text.charAt(j);
                }
            }
            return { haystack: haystack, map: map };
        }

        /**
         * Highlight a model match inside already-mounted DOM (no scroll/remount).
         * Returns true if a visual range was applied.
         */
        /**
         * Highlight EVERY match on screen, and mark the current one.
         *
         * This used to build a range for the current match alone. Once the search surface
         * became the model for every document, that made it the only path there is -- so a
         * page showing eight hits highlighted one, and every other editor's behaviour
         * (highlight them all, distinguish the active one) was quietly lost.
         *
         * The active one disappeared with it: applyWysiwygHighlights marks
         * ranges[findState.index], and findState.index is the index among ALL matches in
         * the document. Against a one-element array, match 7 of 2135 asked for ranges[7]
         * and got undefined, so nothing was marked current either.
         *
         * Model offsets are offsets into the raw markdown; the DOM has the markers removed,
         * so they do not correspond. Matches are counted per block and paired with that
         * block's own matches in order, which is what the single-match version did and is
         * the only mapping that survives rendering.
         */
        function highlightModelMatchInMountedDom(match, navigate) {
            if (!editor) return false;
            const q = findState.query;
            const opts = getFindOptions();

            // Model start offset of every block, in one walk. Doing this per match via
            // markdownOffsetToBlock is O(blocks) each -- 8M iterations for this document.
            //
            // MUST use the same surface as getFindHaystack / findState.matches:
            // books search toPlainText() (blockText), not HTML raw. Mapping plain-text
            // match offsets onto raw HTML lengths put every hit in the wrong block, so
            // byBlock skipped the visible paragraph and ranges stayed empty — sidebar
            // said 4/6 while the page never painted orange.
            const blocks = DocumentModel.blocks || [];
            const book = DocumentModel.kind === 'epub';
            const rawOf = function (i) {
                return book ? DocumentModel.blockText(i)
                            : String(blocks[i].raw == null ? '' : blocks[i].raw);
            };
            const starts = new Array(blocks.length);
            let pos = 0;
            for (let i = 0; i < blocks.length; i++) {
                starts[i] = pos;
                pos += rawOf(i).length + 1;
            }

            // Group matches by block. Matches ascend, so the block pointer only moves on.
            const byBlock = new Map();
            let bi = 0;
            for (let i = 0; i < findState.matches.length; i++) {
                const s = findState.matches[i].start;
                while (bi < blocks.length - 1 && s >= starts[bi + 1]) bi++;
                let list = byBlock.get(bi);
                if (!list) { list = []; byBlock.set(bi, list); }
                list.push(i);
            }

            // Locate the current match by the block that holds it and its ordinal within
            // that block, rather than by scanning each block's global indices for equality.
            // The scan silently found nothing whenever a block's rendered matches and its
            // raw-markdown matches did not line up one for one, and a miss is indertinguishable
            // from "not on this block" -- so the mark fell on whichever match happened to be
            // built first. It sat on line 3 while the sidebar was on line 12.
            let curBlock = -1;
            let curOrdinal = 0;
            const curMatch = (match && match.start != null)
                ? match
                : ((findState.index >= 0) ? findState.matches[findState.index] : null);
            if (curMatch) {
                let b = 0;
                while (b < blocks.length - 1 && curMatch.start >= starts[b + 1]) b++;
                curBlock = b;
                const inBlock = byBlock.get(b);
                if (inBlock) {
                    const at = inBlock.indexOf(findState.index);
                    curOrdinal = at >= 0 ? at : 0;
                }
            }

            const ranges = [];
            let currentRange = -1;
            const mounted = editor.querySelectorAll('.block[data-model-index]');
            const paintBlock = function (el, idx, requireKnown) {
                if (requireKnown) {
                    const globals = byBlock.get(idx);
                    if (!globals || !globals.length) return;
                }
                const local = buildSearchIndexInRoot(el);
                const localMatches = findAllIndices(local.haystack, q, opts);
                if (!localMatches.length) return;
                const built = rangesFromWysiwygMatches(localMatches, local.map);
                if (idx === curBlock && built.length && currentRange < 0) {
                    currentRange = ranges.length + Math.min(curOrdinal, built.length - 1);
                }
                for (let k = 0; k < built.length; k++) ranges.push(built[k]);
            };
            for (let n = 0; n < mounted.length; n++) {
                const el = mounted[n];
                const idx = parseInt(el.getAttribute('data-model-index'), 10);
                if (!isFinite(idx)) continue;
                paintBlock(el, idx, true);
            }
            // Fallback: if model→block mapping still missed (HTML vs text whitespace drift),
            // scan every mounted block for the query so something still lights up on screen.
            if (!ranges.length && q) {
                currentRange = -1;
                for (let n = 0; n < mounted.length; n++) {
                    const el = mounted[n];
                    const idx = parseInt(el.getAttribute('data-model-index'), 10);
                    if (!isFinite(idx)) continue;
                    paintBlock(el, idx, false);
                }
            }

            if (!ranges.length) {
                findState.ranges = [];
                findState.currentRange = -1;
                clearFindHighlights();
                return false;
            }
            findState.ranges = ranges;
            findState.currentRange = currentRange;
            applyWysiwygHighlights();
            // Scroll only when this match has its own range. Never fall back to ranges[0]:
            // that jumped the reader to a different hit (often the top of the document)
            // for image-path matches and other no-text-node cases. Navigation without a
            // range is the caller's job (revealModelMatch / ensureModelBlockVisible).
            const active = (currentRange >= 0 && ranges[currentRange])
                ? ranges[currentRange] : null;
            if (active) {
                // Paginated layout: mainContainer does not scroll; page turn already moved
                // the view. Only nudge the scroll surface in continuous mode.
                if (!isPaginatedLayout() && navigate) scrollRangeIntoMain(active);
                // Select the match only when the text already has the keyboard. Selecting takes the
                // focus: from the find bar, the next Backspace deleted the hit from the document
                // (2026-12-25). Replace works from the match, and closing the bar selects it.
                //
                // The sidebar is a reading tool, not a caret move, and selecting there hid
                // the thing it had just been asked to show: the browser paints the native
                // selection above custom highlights, so the current-match colour appeared
                // for one frame and was then covered by the OS selection blue. That flash
                // was the whole of the reported "dark orange for a split second, then white
                // on blue".
                if (navigate && isFindBarOpen() && !findBarHasFocus()) {
                    try {
                        selectRange(active);
                    } catch (eSel) {}
                }
                return true;
            }
            return false;
        }

        function revealModelMatch(match, navigate, noFocus) {
            window.__tzSearchMoved = true;   // the reader has been taken to a hit (commitSearchFocus)
            if (!match) return;
            const loc = markdownOffsetToBlock(match.start);
            const blockIdx = loc.blockIndex;
            // Same coordinate as the Search sidebar gutter and status "Ln N".
            // Paginated jumps used to skip stats entirely, so the status bar kept the
            // previous sticky line (e.g. 13612) while the list showed the match (13488+).
            let matchLine = 1;
            try {
                matchLine = documentLineForModelOffset(match.start);
            } catch (eL) {
                try { matchLine = modelBlockStartLine(blockIdx); } catch (eL2) { matchLine = 1; }
            }
            try {
                rememberStickyLine(matchLine);
            } catch (eSt) {}

            // An image-only line: the match is in the picture's path, not in any text on screen.
            // Its text is not looked for, which took the view to the first match there is.
            const image = matchIsImageOnly(match, blockIdx);
            goToModelBlock(blockIdx, { line: matchLine, noFocus: noFocus || image, search: true });
            const el = lineOnPage(blockIdx);
            if (el) setFocusedBlock(el);
            const paint = function () {
                try { highlightModelMatchInMountedDom(match, navigate); } catch (e) {}
            };
            if (!image) paint();
            // Again when the page turn has mounted the right range, and once only: a spray of
            // timeouts stacked with resume and external_find retries, and the pages thrashed.
            // A picture's height often arrives late, and moves it.
            requestAnimationFrame(function () {
                if (!image) setTimeout(paint, 120);
                else if (!isPaginatedLayout()) ensureModelBlockVisible(blockIdx, { topPad: 48 });
            });
            pinStatusLineAfterJump(matchLine);
            if (navigate) flashMarkFocus(blockIdx);
        }

        /** After virt remount (user scroll), re-highlight current match if its block is mounted. */
        /**
         * Repaint the find highlights against whatever is mounted right now.
         *
         * One entry point for every layout. The highlights are ranges over live DOM nodes,
         * so anything that replaces those nodes -- a virt remount, a page turn, a column
         * switch, entering or leaving pagination -- invalidates all of them. There is no
         * layout in which that is not true, so there is no layout this may skip.
         *
         * Every previous version of this guarded itself into irrelevance: first on the
         * Ctrl+F bar being open (the sidebar is a different surface driving the same
         * findState), then on virtualisation being enabled (pagination turns it off). Each
         * guard silently disabled highlighting for exactly the case being reported.
         */
        function repaintFindHighlights() {
            if (!findState.query) return;
            if (state.mode === 'source') return;
            if (findState.kind !== 'model') return;
            if (findState.index < 0 || findState.index >= findState.matches.length) return;
            try {
                highlightModelMatchInMountedDom(findState.matches[findState.index], false);
            } catch (e) {}
        }

        window.commitSearchFocus = function() {
            try {
                if (state.mode === 'source') {
                    if (sourceEditor && sourceEditor.style.display !== 'none') {
                        sourceEditor.focus();
                    }
                } else {
                    // Showing Outline or Marks, or leaving Search without going to a hit, is not
                    // a move: the caret stays, or goes back, where it was. It went to the start
                    // of the line, and the next letter was typed there (0.33.6).
                    const moved = window.__tzSearchMoved;
                    window.__tzSearchMoved = false;
                    const a = document.activeElement;
                    if (a === editor && !caretIsLost()) return;
                    if (!moved && currentSelection()) {
                        returnFocusToText(document.getElementById('sidebar'));
                        return;
                    }
                    // Use _stickyLineCache to find the block to focus.
                    // It was updated by revealModelMatch during search navigation.
                    let handled = false;
                    if (_stickyLineCache >= 1 && editor) {
                        try {
                            const loc = modelLocationFromDocumentLine(_stickyLineCache);
                            const el = lineOnPage(loc.blockIndex);
                            if (el) {
                                focusBlock(el, 0);
                                handled = true;
                            }
                        } catch (eSticky) {}
                    }
                    if (!handled) {
                        focusEditorNoScroll();
                    }
                }
            } catch (e) {}
        };

        window.syncSearchIndexToLocation = function() {
            try {
                if (!findState.matches || findState.matches.length === 0) return;

                // Prefer sticky / viewport reading line over a poisoned caret (Ln 1 while
                // the page is mid-document). Only trust caret when it agrees with sticky.
                let targetLine = (_stickyLineCache | 0) || 1;
                try {
                    if (state.mode !== 'source') {
                        const view = hardLineFromPreviewViewport() | 0;
                        if (view > 1) targetLine = Math.max(targetLine, view);
                    }
                } catch (eV) {}
                try {
                    if (state.mode === 'wysiwyg') {
                        const caretLine = getCaretLineNumber();
                        if (caretLine >= 1 && Math.abs(targetLine - caretLine) <= 100) {
                            targetLine = caretLine;
                        }
                    }
                } catch (e) {}

                // Source: use sticky when selection is poisoned at line 1 after chrome steal.
                if (state.mode === 'source' && sourceEditor) {
                    const pos = sourceEditor.selectionStart || 0;
                    const live = sourceEditor.value.substring(0, pos).split(/\r?\n/).length;
                    if (!(live <= 1 && targetLine > 1 && pos === 0)) {
                        targetLine = live;
                    }
                }

                // Find the first match whose document line is >= targetLine
                let bestIdx = 0; // default to first match
                if (findState.kind === 'source') {
                    // Source mode: compare char offsets directly
                    const targetPos = (state.mode === 'source' && sourceEditor) 
                        ? (sourceEditor.selectionStart || 0) : 0;
                    for (let i = 0; i < findState.matches.length; i++) {
                        if (findState.matches[i].start >= targetPos) {
                            bestIdx = i;
                            break;
                        }
                        bestIdx = i; // fallback to last
                    }
                } else {
                    // Model/visual mode: compare document line numbers
                    for (let i = 0; i < findState.matches.length; i++) {
                        let matchLine = 1;
                        if (findState.kind === 'model') {
                            matchLine = documentLineForModelOffset(findState.matches[i].start);
                        } else if (findState.kind === 'visual') {
                            // For visual, use block start line as approximation
                            try {
                                const blk = findState.ranges && findState.ranges[i]
                                    ? getAncestorBlock(findState.ranges[i].startContainer) : null;
                                if (blk) {
                                    const mi = DocumentModel.modelIndexOfEl(blk);
                                    if (mi >= 0) matchLine = modelBlockStartLine(mi);
                                }
                            } catch (e) {}
                        }
                        if (matchLine >= targetLine) {
                            bestIdx = i;
                            break;
                        }
                        bestIdx = i;
                    }
                }

                findState.index = bestIdx;
                updateFindCount();
                updateSearchSidebar();
            } catch (e) {}
        };

        function runFind(query, keepIndex, options) {
            const navigate = !!(options && options.navigate);
            findState.unseen = false;
            const q = (query == null ? '' : String(query));
            findState.query = q;
            clearFindHighlights();
            findState.matches = [];
            findState.ranges = [];
            findState.currentRange = -1;
            const opts = getFindOptions();

            if (!q) {
                findState.index = -1;
                findState.kind = 'visual';
                // This returns before the per-surface branches below, so the Source
                // mirror never hears about it from there. Closing the Search sidebar
                // with Alt+S clears the query through here, and the marks stayed.
                clearSourceHighlights();
                updateFindCount();
                setFindStatus('');
                if (isFindBarOpen() && !navigate && !typingReplacement()) focusFindInput(false);
                return;
            }

            const surface = getFindHaystack();
            findState.kind = surface.kind || 'visual';
            findState.matches = findAllIndices(surface.haystack, q, opts);
            if (!keepIndex || findState.index < 0 || findState.index >= findState.matches.length) {
                findState.index = findState.matches.length > 0 ? 0 : -1;
            }
            // Force sidebar list rebuild (empty-state sig must not stick when hits arrive).
            _searchRenderedSig = '';
            _searchRenderedList = null;

            // navigate=false: update count/highlights only — do NOT move caret/scroll.
            // Source used to always scroll even on recount; mode switch / tab restore then
            // yanked Source to match 0 while sticky still said ~500.
            if (findState.kind === 'source' || state.mode === 'source' || isSourceSurfaceActive()) {
                if (navigate && findState.index >= 0) {
                    const m = findState.matches[findState.index];
                    const findBarOpen = isFindBarOpen();
                    scrollSourceMatchIntoView(m.start, m.end, !findBarOpen);
                }
                // Paint on recount as well as on navigate: the count changing is exactly
                // when the set of marks changed.
                paintSourceHighlights();
            } else if (findState.kind === 'pdf') {
                window.tzPdfShowMatches(findState.matches, findState.index, navigate);
            } else if (findState.kind === 'model') {
                if (findState.index >= 0) {
                    if (navigate) revealModelMatch(findState.matches[findState.index], true);
                    else highlightModelMatchInMountedDom(findState.matches[findState.index], false);
                }
            } else {
                findState.ranges = rangesFromWysiwygMatches(findState.matches, surface.map);
                // Visual path: ranges covers every match, so findState.index indexes it directly.
                findState.currentRange = -1;
                applyWysiwygHighlights();
                if (navigate && findState.index >= 0 && findState.ranges[findState.index]) {
                    scrollRangeIntoMain(findState.ranges[findState.index]);
                    try {
                        selectRange(findState.ranges[findState.index]);
                    } catch (e) {}
                }
            }
            updateFindCount();
            setFindStatus(findState.matches.length === 0 ? 'No results' : '');
            if (isFindBarOpen() && !typingReplacement()) focusFindInput(false);
        }

        function setFindStatus(text) {
            const el = document.getElementById('findStatus');
            if (el) el.textContent = text || '';
        }

        /** Replace using full markdown document (reliable for both modes). */
        function replaceCurrentMatch() {
            if (isReadOnlyFindSurface()) return;
            const q = (document.getElementById('findInput') || {}).value || '';
            const rep = (document.getElementById('replaceInput') || {}).value;
            if (rep === undefined) return;
            if (!q) {
                runFind(q, false, { navigate: true });
                return;
            }
            // Same surface as Find (model/source), not a separate DOM serialize.
            const opts = getFindOptions();
            const hay = (getFindHaystack().haystack) || '';
            const matches = findAllIndices(hay, q, opts);
            if (!matches.length) {
                runFind(q, false, { navigate: false });
                setFindStatus('No results');
                return;
            }
            let idx = findState.index;
            if (idx < 0 || idx >= matches.length) idx = 0;
            const m = matches[idx];
            const next = hay.slice(0, m.start) + rep + hay.slice(m.end);
            applyReplacedDocument(next);
            // On to the next hit after what was put in. It went back to the first in the document, and
            // "the" -> "then" changed the same word again each time (2026-12-25).
            const on = findAllIndices(next, q, opts).findIndex(x => x.start >= m.start + rep.length);
            findState.index = on < 0 ? 0 : on;
            runFind(q, true, { navigate: true });
            setFindStatus('Replaced 1');
            focusFindInput(false);
        }

        function replaceAllMatches() {
            if (isReadOnlyFindSurface()) return;
            const q = (document.getElementById('findInput') || {}).value || '';
            const repEl = document.getElementById('replaceInput');
            const rep = repEl ? repEl.value : '';
            if (!q) return;
            const opts = getFindOptions();
            const hay = (getFindHaystack().haystack) || '';
            const matches = findAllIndices(hay, q, opts);
            if (!matches.length) {
                setFindStatus('No results');
                runFind(q, false, { navigate: false });
                return;
            }
            // One pass. Splicing each match into the whole string copied the document once
            // per match: 213 ms for 234 matches in 206 KB, seconds on a 1 MB file.
            const parts = [];
            let last = 0;
            for (let i = 0; i < matches.length; i++) {
                parts.push(hay.slice(last, matches[i].start), rep);
                last = matches[i].end;
            }
            parts.push(hay.slice(last));
            applyReplacedDocument(parts.join(''), (at) => matches.reduce((n, m) => m.end <= at ? n + rep.length - (m.end - m.start) : n, 0));
            runFind(q, false, { navigate: false });
            findFromHere();
            setFindStatus('Replaced ' + matches.length);
            focusFindInput(false);
        }

        /** `shift(offset)`: how far the text before that offset grew or shrank. The view stays where it is. */
        function applyReplacedDocument(markdown, shift) {
            if (isReadOnlyFindSurface()) return;
            if (state.mode === 'source') {
                const at = sourceEditor.selectionStart, now = at + (shift ? shift(at) : 0);
                sourceEdit(0, sourceEditor.value.length, markdown, now);
                sourceEditor.reveal(now);
            } else {
                const top = modelLocationFromDocumentLine(hardLineFromPreviewViewport() || 1).blockIndex | 0;
                applyEdit({ lines: splitMarkdownToBlockRaws(markdown), reload: true, at: top });
            }
            updateStatsNow();
            updateOutline();
            scheduleSavePreferences();
        }

        /** Character offset, in the text being searched, of the line with the caret when it is in
         *  view, or of the line at the top of the view. */
        function findStartOffset() {
            if (findState.kind === 'source') {
                const text = sourceEditor.value, pos = sourceEditor.selectionStart | 0;
                const top = hardLineFromSourceScrollTop() | 0, line = text.slice(0, pos).split('\n').length;
                if (line >= top && line < top + 60) return pos;
                let at = 0;
                for (let n = 1; n < top; n++) { const e = text.indexOf('\n', at); if (e < 0) break; at = e + 1; }
                return at;
            }
            if (findState.kind !== 'model') return 0;
            let idx = -1;
            const el = currentActiveBlock;
            if (el && el.isConnected && editor.contains(el)) {
                const r = el.getBoundingClientRect(), v = mainContainer.getBoundingClientRect();
                if (r.bottom > v.top && r.top < v.bottom && r.right > v.left && r.left < v.right) idx = DocumentModel.modelIndexOfEl(el);
            }
            if (idx < 0) idx = modelLocationFromDocumentLine(hardLineFromPreviewViewport()).blockIndex | 0;
            const book = DocumentModel.kind === 'epub';
            let at = 0;
            for (let i = 0; i < idx && i < DocumentModel.blocks.length; i++) {
                at += (book ? DocumentModel.blockText(i) : String(DocumentModel.blocks[i].raw || '')).length + 1;
            }
            return at;
        }

        /** The hit to start from is the next one from where the reader is, and it has not been shown
         *  yet: Next goes to it, not past it. (Next used to go to the second hit in the document.) */
        function findFromHere() {
            findState.unseen = false;
            if (!findState.matches.length) return;
            let from = 0;
            try { from = findStartOffset(); } catch (e) { from = 0; }
            const i = findState.matches.findIndex(m => m.start >= from);
            findState.index = i < 0 ? 0 : i;
            findState.unseen = true;
            updateFindCount();
            if (findState.kind === 'model') {
                try { highlightModelMatchInMountedDom(findState.matches[findState.index], false); } catch (e) {}
            } else if (findState.kind === 'source') paintSourceHighlights();
        }

        window.findStepGlobal = findStep;
        function findStep(dir) {
            const input = document.getElementById('findInput');
            if (!findState.matches.length) {
                runFind(input ? input.value : '', false, { navigate: true });
                focusFindInput(false);
                return;
            }
            if (!(findState.unseen && dir > 0)) findState.index = (findState.index + dir + findState.matches.length) % findState.matches.length;
            findState.unseen = false;
            if (state.mode === 'source' || findState.kind === 'source') {
                const m = findState.matches[findState.index];
                scrollSourceMatchIntoView(m.start, m.end, isFindBarOpen());
                // Up/Down and the find bar's arrows come through here, not findJumpTo,
                // which is the mouse path. Without this the ring stayed on whichever hit
                // was last clicked while the count and the list moved on.
                paintSourceHighlights();
            } else if (findState.kind === 'pdf') {
                window.tzPdfShowMatches(findState.matches, findState.index, true);
            } else if (findState.kind === 'model') {
                revealModelMatch(findState.matches[findState.index], true, !isFindBarOpen());
            } else {
                revealCurrentVisualMatch();
            }
            updateFindCount();
            focusFindInput(false);
        }

        /**
         * Visual search surface: rebuild the ranges from the text on screen (the same list
         * as the matches), paint them, then scroll to and select the current one.
         * Returns that range, or null when it has no range.
         */
        function revealCurrentVisualMatch() {
            const surface = getFindHaystack();
            findState.ranges = rangesFromWysiwygMatches(findState.matches, surface.map);
            // Visual path: ranges covers every match, so findState.index indexes it directly.
            findState.currentRange = -1;
            applyWysiwygHighlights();
            const r = findState.ranges[findState.index];
            if (!r) return null;
            revealVisualRange(r);
            try {
                selectRange(r);
            } catch (e) {}
            return r;
        }

        function initFindBar() {
            const bar = document.getElementById('findBar');
            const input = document.getElementById('findInput');
            const replaceInput = document.getElementById('replaceInput');
            const prev = document.getElementById('findPrev');
            const next = document.getElementById('findNext');
            const close = document.getElementById('findClose');
            const repOne = document.getElementById('findReplaceOne');
            const repAll = document.getElementById('findReplaceAll');
            const matchCase = document.getElementById('findMatchCase');
            const wholeWord = document.getElementById('findWholeWord');
            if (!bar || !input) return;

            bar.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    searchNow();
                    // Ctrl+Enter = replace one; Alt+Enter = replace all; Enter = next; Shift+Enter = prev
                    if (e.ctrlKey || e.metaKey) replaceCurrentMatch();
                    else if (e.altKey) replaceAllMatches();
                    else if (e.shiftKey) findStep(-1);
                    else findStep(1);
                    return;
                }
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    closeFindBarToText();
                    return;
                }
            }, true);

            bar.addEventListener('keydown', (e) => { e.stopPropagation(); }, false);
            bar.addEventListener('keypress', (e) => { e.stopPropagation(); }, false);
            bar.addEventListener('keyup', (e) => { e.stopPropagation(); }, false);
            bar.addEventListener('mousedown', (e) => { e.stopPropagation(); });

            let debounce = null;
            const search = () => {
                debounce = null;
                runFind(input.value, false, { navigate: false });
                findFromHere();
                if (!typingReplacement()) focusFindInput(false);
            };
            // A key pressed before the search has run acts on what was typed, not on the last search.
            const searchNow = () => { if (debounce) { clearTimeout(debounce); search(); } };
            const scheduleFind = () => {
                clearTimeout(debounce);
                debounce = setTimeout(search, 60);
            };
            input.addEventListener('input', scheduleFind);
            if (matchCase) matchCase.addEventListener('change', scheduleFind);
            if (wholeWord) wholeWord.addEventListener('change', scheduleFind);

            if (prev) prev.addEventListener('click', (e) => { e.preventDefault(); findStep(-1); });
            if (next) next.addEventListener('click', (e) => { e.preventDefault(); findStep(1); });
            if (close) close.addEventListener('click', (e) => { e.preventDefault(); closeFindBar(); });
            const searchModeClear = document.getElementById('searchModeNoticeClear');
            if (searchModeClear && !searchModeClear.__tzWired) {
                searchModeClear.__tzWired = true;
                // preventDefault on mousedown so the click does not drop the caret
                // before exitSearchMode puts focus back on the document.
                searchModeClear.addEventListener('mousedown', function (e) { e.preventDefault(); });
                searchModeClear.addEventListener('click', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    exitSearchMode();
                });
            }
            if (repOne) repOne.addEventListener('click', (e) => { e.preventDefault(); replaceCurrentMatch(); });
            if (repAll) repAll.addEventListener('click', (e) => { e.preventDefault(); replaceAllMatches(); });

            document.addEventListener('keydown', (e) => {
                if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F') && !e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    openFindBar();
                    return;
                }
                if ((e.ctrlKey || e.metaKey) && (e.key === 'h' || e.key === 'H')) {
                    e.preventDefault();
                    e.stopPropagation();
                    openFindBar(null, true);
                    return;
                }
                // F3 / Shift+F3: next / previous hit (for-agents.md, Search UX). Documented
                // for a long time, but no handler existed in the page or the host until
                // 2026-09-27 -- found by source-keys-app. Only with live hits; otherwise the
                // key is left alone.
                if (e.key === 'F3' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                    if (findState.matches && findState.matches.length) {
                        e.preventDefault();
                        e.stopPropagation();
                        findStep(e.shiftKey ? -1 : 1);
                    }
                    return;
                }
                // Ctrl+G → go-to-page (paginated). F3 remains find next.
                if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey
                    && (e.key === 'g' || e.key === 'G')) {
                    e.preventDefault();
                    e.stopPropagation();
                    openGoToPageDialog();
                    return;
                }
                if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey) {
                    if (e.key === 'M' || e.key === 'm') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!annotateSelection()) toggleMarkAtBlock(markTargetBlock());
                        return;
                    }
                    if (e.key === 'P' || e.key === 'p') {
                        e.preventDefault();
                        e.stopPropagation();
                        try { handleCommand('show_marks'); } catch (eSm) {}
                        return;
                    }
                    if (e.key === 'J' || e.key === 'j') {
                        e.preventDefault();
                        e.stopPropagation();
                        returnFromJump();
                        return;
                    }
                }
                // Function keys when WebView has focus (host may not see them).
                // F1 was missing: the empty-tab hint and Help menu advertised it, but
                // only F7/F8/F9 were bound, so the key did nothing while typing.
                if (!e.ctrlKey && !e.metaKey && !e.altKey) {
                    if (e.key === 'F1') { e.preventDefault(); handleCommand('help_syntax'); return; }
                    // F7 was Reveal Markdown on Focus (removed 0.21.30). Kept swallowed: in a
                    // browser F7 turns on caret browsing.
                    if (e.key === 'F7') { e.preventDefault(); return; }
                    if (e.key === 'F8') { e.preventDefault(); handleCommand('toggle_focus'); return; }
                    if (e.key === 'F9') { e.preventDefault(); handleCommand('toggle_typewriter'); return; }
                }
                if (isFindBarOpen() && e.key === 'Enter' && e.target && e.target.closest && !e.target.closest('#findBar')) {
                    if (e.target.closest && e.target.closest('#tableModal, #helpModal, #aboutModal, #narrHelpModal')) return;
                    e.preventDefault();
                    e.stopPropagation();
                    findStep(e.shiftKey ? -1 : 1);
                    focusFindInput(false);
                    return;
                }
                if (!isFindBarOpen()) return;
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    closeFindBarToText();
                }
            }, true);
        }
