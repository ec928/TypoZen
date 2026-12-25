// TypoZen module: 02-layout.js
// Lines 499-3027 of the former monolith. Classic script; shares page globals.
// Load order is fixed -- see js/modules/load-order.json and TypoZen_Template.html.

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
            return typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub';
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
                    if (!(s && s.rangeCount && s.anchorNode && editor.contains(s.anchorNode)) && m && kind === 'model'
                        && typeof revealModelMatch === 'function') {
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
                    const s = window.getSelection();
                    s.removeAllRanges();
                    s.addRange(range);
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
                    if (typeof updateSearchSidebar === 'function') updateSearchSidebar();
                    if (typeof updateSidebarSearchCount === 'function') updateSidebarSearchCount();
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
                if (!(typeof state !== 'undefined' && state.mode === 'source')) {
                    msg += ' · Up and Down step through matches';
                    try {
                        if (state.pageAdvance && typeof isPaginatedLayout === 'function' && isPaginatedLayout()) {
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
            let mem = null;
            try {
                if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                if (typeof _editorCaretMemory !== 'undefined' && _editorCaretMemory)
                    mem = Object.assign({}, _editorCaretMemory);
            } catch (eM) {}
            try { clearSidebarSearch(); } catch (eC) {}
            const findIn = document.getElementById('findInput');
            if (findIn && findIn.value) {
                findIn.value = '';
                try { runFind('', false, { navigate: false }); } catch (eF) {}
            }
            try { hideFindBarChrome(); } catch (eH) {}
            try { syncSearchModeNotice(); } catch (eN) {}
            try {
                if (typeof state !== 'undefined' && state.mode === 'source'
                    && typeof sourceEditor !== 'undefined' && sourceEditor
                    && typeof sourceEditor.focus === 'function') {
                    sourceEditor.focus();
                    if (mem && mem.kind === 'source') sourceEditor.setSelectionRange(mem.start | 0, mem.end | 0);
                } else if (mem && mem.kind === 'preview' && typeof placePreviewCaretMemory === 'function') {
                    placePreviewCaretMemory(mem);
                } else if (typeof focusEditorNoScroll === 'function') {
                    focusEditorNoScroll();
                }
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
            try { if (typeof captureReturnJump === 'function') captureReturnJump(); } catch (eRj) {}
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
                        const mi = (blk && typeof DocumentModel !== 'undefined')
                            ? DocumentModel.modelIndexOfEl(blk) : -1;
                        if (mi >= 0) flashMarkFocus(mi);
                    } catch (eFl) {}
                }
            }
            updateFindCount();
            // Only reclaim focus for Ctrl+F; sidebar jumps leave the caret on the match.
            if (findBarOpen) focusFindInput(false);
        };

        /**
         * The alt text and source of a line that is nothing but an image, or null.
         *
         * One definition, used twice and deliberately not duplicated: the search row
         * decides how to draw the result with it, and revealModelMatch decides how to
         * travel to it. Those two have to agree -- a row that says "this is an image"
         * and a jump that tries to scroll to a character inside its URL is the pair of
         * answers that produced the original defect.
         *
         * Image-only, not image-anywhere. `![alt](src)` alone on a line renders as an
         * <img> and contributes no text to the page, so a match inside it has nothing on
         * screen to reveal. An image inside a sentence leaves the sentence, and that is
         * ordinary text with an ordinary position.
         */
        function imageOnlyLine(text) {
            // Allow optional title, angle-bracket URL, trailing CR from Windows files.
            const m = /^!\[([^\]]*)\]\(\s*<?((?:[^()\n>]|\([^()\n]*\))+?)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)\s*$/
                .exec(String(text == null ? '' : text).trim());
            if (!m) return null;
            return { alt: m[1] || '', src: m[2] || '' };
        }

        /** True when this model match lives on an image-only block (no on-screen text). */
        function matchIsImageOnly(match, blockIdx) {
            try {
                if (typeof DocumentModel === 'undefined' || !DocumentModel.blocks) return false;
                const bi = (blockIdx >= 0) ? (blockIdx | 0) : -1;
                if (bi >= 0 && bi < DocumentModel.blocks.length) {
                    if (imageOnlyLine(DocumentModel.blocks[bi].raw)) return true;
                }
                // Fallback: the hard line containing the match offset (same basis as the list).
                if (match && match.start != null && typeof documentLineForModelOffset === 'function') {
                    const line = documentLineForModelOffset(match.start);
                    const loc = (typeof modelLocationFromDocumentLine === 'function')
                        ? modelLocationFromDocumentLine(line) : null;
                    if (loc && loc.blockIndex >= 0 && DocumentModel.blocks[loc.blockIndex]
                        && imageOnlyLine(DocumentModel.blocks[loc.blockIndex].raw)) {
                        return true;
                    }
                }
            } catch (e) {}
            return false;
        }

        /** What to call an image in one row of a list: its alt text, else its file name. */
        function imageBadgeLabel(img) {
            if (!img) return 'image';
            let label = String(img.alt || '').trim();
            if (!label) {
                const src = String(img.src || '');
                // Strip the query/fragment first, or a cache-busted URL names itself "?v=2".
                const clean = src.split(/[?#]/)[0];
                label = clean.substring(clean.lastIndexOf('/') + 1);
                try { label = decodeURIComponent(label); } catch (e) {}
            }
            if (!label) return 'image';
            // A data: URI has no name worth printing -- it would be 40 characters of base64.
            if (/^data:/i.test(img.src) && !String(img.alt || '').trim()) return 'embedded image';
            return label.length > 34 ? label.slice(0, 33) + '…' : label;
        }

        // How many result rows to add at a time. Rows are cheap, but a query matching
        // several thousand times should not build every row before showing the first.
        const SEARCH_RENDER_CHUNK = 150;
        let _searchRenderLimit = SEARCH_RENDER_CHUNK;
        let _searchRenderedQuery = null;
        // Identifies the row set currently painted, so a step can move the .active class
        // instead of rebuilding it. Query and match count are in the signature because a
        // different search can land on the same render limit.
        let _searchRenderedSig = null;
        let _searchRenderedList = null;

        /** Extend the rendered window. Bound to the "+N more" row and to scrolling. */
        window.searchShowMore = function () {
            if (!findState.matches || _searchRenderLimit >= findState.matches.length) return;
            _searchRenderLimit += SEARCH_RENDER_CHUNK;
            updateSearchSidebar();
        };

        // One listener on the list for every row it will ever hold. The rows used to carry
        // onclick="" in their markup, which the page's Content-Security-Policy refuses.
        (function wireSearchResultClicks() {
            const list = document.getElementById('search-results-list');
            if (!list) return;
            list.addEventListener('click', function (e) {
                const item = e.target && e.target.closest ? e.target.closest('.search-item') : null;
                if (!item || !list.contains(item)) return;
                if (item.classList.contains('search-more')) { window.searchShowMore(); return; }
                const i = parseInt(item.getAttribute('data-i'), 10);
                if (!(i >= 0)) return;
                window.findJumpTo(i);
                try { list.focus({ preventScroll: true }); } catch (eF) {}
            });
        })();

        /**
         * Document line numbers for a list of ascending model-markdown offsets, in one
         * walk of the blocks.
         *
         * The obvious spelling -- markdownOffsetToBlock(off) then modelBlockStartLine(bi)
         * per row -- is O(blocks) twice per row. Stepping to match 4581 of a 3769-block
         * document therefore raised the render window to ~4650 rows and cost roughly 26
         * million iterations (each allocating a string, each calling linesInBlockRaw) on
         * every single , or . keypress. It looked like a hang because it very nearly was.
         *
         * Matches arrive in document order, so one pointer over the blocks answers all of
         * them: O(blocks + rows), ~8k iterations for the same search.
         */
        function documentLinesForModelOffsets(offsets) {
            const out = new Array(offsets.length);
            const blocks = (typeof DocumentModel !== 'undefined' && DocumentModel.blocks)
                ? DocumentModel.blocks : null;
            if (!blocks || !blocks.length) { out.fill(1); return out; }

            // Same surface as the offsets themselves: a book's are into its text.
            const book = DocumentModel.kind === 'epub';
            const rawOf = function (i) {
                return book ? DocumentModel.blockText(i)
                            : String(blocks[i].raw == null ? '' : blocks[i].raw);
            };
            let bi = 0;              // block under the pointer
            let pos = 0;             // char offset of that block's start
            let line = 1;            // document line of that block's start
            let raw = rawOf(0);
            let rawLen = raw.length;

            for (let i = 0; i < offsets.length; i++) {
                const off = Math.max(0, offsets[i] | 0);
                // Offsets ascend, so the pointer only ever moves forward.
                while (bi < blocks.length - 1 && off > pos + rawLen) {
                    line += linesInBlockRaw(raw);
                    pos += rawLen + 1;          // +1 for the joining newline
                    bi++;
                    raw = rawOf(bi);
                    rawLen = raw.length;
                }
                // Block start alone is wrong: a multi-line paragraph/chapter body would
                // label every hit with the first line of its block, while the status bar
                // (and the page) report the real line within the block. Count newlines
                // from the block start up to the match.
                let within = 0;
                const lim = Math.min(Math.max(0, off - pos), rawLen);
                for (let j = 0; j < lim; j++) {
                    if (raw.charCodeAt(j) === 10) within++;
                }
                out[i] = line + within;
            }
            return out;
        }

        /** 1-based document line for a model-surface match offset (same basis as status Ln). */
        function documentLineForModelOffset(offset) {
            const lines = documentLinesForModelOffsets([Math.max(0, offset | 0)]);
            return lines[0] | 0 || 1;
        }

        function forceSearchSidebarRepaint() {
            _searchRenderedSig = '';
            _searchRenderedList = null;
        }
        window.forceSearchSidebarRepaint = forceSearchSidebarRepaint;
        window.updateSearchSidebar = updateSearchSidebar;
        window.rememberSearchQuery = rememberSearchQuery;

        function updateSearchSidebar() {
            const list = document.getElementById('search-results-list');
            if (!list) return;
            // Listeners live on the containers, so they survive the innerHTML rewrites below.
            wireSearchResultKeys();
            wireSidebarSearch();
            updateSidebarSearchCount();
            if (!findState.query || findState.matches.length === 0) {
                _searchRenderedSig = '';
                _searchRenderedList = null;
                list.innerHTML = '<div class="search-item" style="opacity:0.5;">No results...</div>';
                return;
            }
            let html = '';
            // One build per render. getFindHaystack() reconstructs the whole search
            // surface -- for the visual path that is an object per character of the
            // document -- so calling it twice here doubled the cost of every repaint.
            let surface;
            try {
                surface = getFindHaystack();
            } catch (eSurf) {
                list.innerHTML = '<div class="search-item" style="opacity:0.5;">Search failed</div>';
                return;
            }
            const haystack = surface.haystack || '';
            const qLen = (findState.query || '').length;
            // escapeHtml lives in a later module; guard so a missing helper cannot blank the list.
            const esc = (typeof escapeHtml === 'function')
                ? escapeHtml
                : function (s) {
                    return String(s == null ? '' : s)
                        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                        .replace(/"/g, '&quot;');
                };
            // Render a window of results and extend it as the reader scrolls, rather than
            // capping the list. The cap was a flat 150: a search with 2135 hits showed the
            // first 150 and "+1985 more", and those 1985 were unreachable from the list
            // even though , and . still stepped through every one of them.
            if (_searchRenderedQuery !== findState.query) {
                _searchRenderedQuery = findState.query;
                _searchRenderLimit = SEARCH_RENDER_CHUNK;
            }
            // Stepping past the rendered window with , or . must bring it into view rather
            // than leave the active row unrendered.
            if (findState.index >= _searchRenderLimit) {
                _searchRenderLimit = (Math.floor(findState.index / SEARCH_RENDER_CHUNK) + 1)
                    * SEARCH_RENDER_CHUNK;
            }
            const limit = Math.min(findState.matches.length, _searchRenderLimit);

            // Stepping with , or . changes exactly one thing: which row is active. The rows
            // themselves are identical, so rebuilding their HTML -- and recomputing every
            // line number to do it -- is pure waste, and it is the common case: one keypress
            // per step, thousands of rows each time. Move the class instead.
            const sig = findState.query + '|' + findState.matches.length + '|' + limit;
            if (_searchRenderedSig === sig && _searchRenderedList === list) {
                const prev = list.querySelector('.search-item.active');
                const next = list.children[findState.index];
                if (next && next !== prev) {
                    if (prev) prev.classList.remove('active');
                    next.classList.add('active');
                    next.scrollIntoView({ block: 'nearest' });
                    return;
                }
                if (next && next === prev) return;
            }
            _searchRenderedSig = sig;
            _searchRenderedList = list;

            const offsets = [];
            for (let i = 0; i < limit; i++) {
                const m = findState.matches[i];
                offsets.push(typeof m === 'number' ? m : m.start);
            }
            // Document line numbers, not haystack line numbers.
            //
            // Counting newlines in the haystack only works when the haystack IS the file,
            // which is true for Source and nothing else. The model haystack is
            // DocumentModel.toMarkdown(), which joins blocks with a single newline and so
            // loses the blank lines between them: a match on file line 3 was reported as 2.
            // The visual haystack is block text with our own separators, which is further
            // adrift still. modelBlockStartLine is the app's own authority for this and is
            // what the status bar reports.
            const kind = surface.kind;
            let lines;
            if (kind === 'pdf') {
                // A PDF's results are labelled by page, not line.
                lines = offsets.map(function (off) { return 'p. ' + window.tzPdfPageOfOffset(off); });
            } else if (kind === 'source' || typeof DocumentModel === 'undefined') {
                lines = lineNumbersForOffsets(haystack, offsets);
            } else {
                // The visual path needs the char -> node map to find a block. Build it
                // once for the whole render: blockIndexForVisualOffset used to rebuild it
                // per row, so drawing 150 rows rebuilt a 200k-entry index 150 times and a
                // single search jump cost ~1.6 seconds.
                if (kind === 'model') {
                    lines = documentLinesForModelOffsets(offsets);
                } else {
                    const visualMap = surface.map;
                    lines = offsets.map(function (off) {
                        try { return modelBlockStartLine(blockIndexFromMap(visualMap, off)); }
                        catch (e) { return 1; }
                    });
                }
            }

            for (let i = 0; i < limit; i++) {
                const idx = offsets[i];

                // Show the line the match sits on, starting at the line, the way ZenSeek
                // does. The old window of +/-20 chars around the match started mid-word
                // behind a leading ellipsis, which threw away most of the context the row
                // had space for and made every result look alike.
                const b = lineBoundsAt(haystack, idx);
                let start = b.start;
                let leading = '';
                // Match further along the line: keep it visible. The sidebar shows about 40
                // characters of a row, and this was 48: a match 40 to 48 characters in sat
                // behind the row's ellipsis, and two such matches on one line made two rows
                // that read the same (README, "reader", line 167). Start a few words before
                // the match, at a word rather than inside one.
                if (idx - b.start > 24) {
                    start = idx - 16;
                    const word = haystack.substring(start, idx).search(/\s\S/);
                    if (word >= 0) start += word + 1;
                    leading = '…';
                }
                const end = Math.min(b.end, start + 160);

                const before = haystack.substring(start, idx);
                const hit = haystack.substring(idx, Math.min(idx + qLen, b.end));
                const after = haystack.substring(idx + qLen, end);
                const trailing = end < b.end ? '…' : '';

                // A line that is nothing but an image is shown as what it is, rather than
                // as the markdown that produces it. Searching "scroll" in this document
                // matches inside an asset path -- large-scroll-mixed-assets/... -- and the
                // row filled with raw syntax around a hit the reader cannot see anywhere
                // on the page. The badge says which image without pretending the URL is
                // prose. Only for image-ONLY lines: an image sitting inside a sentence
                // still has real text worth quoting.
                const img = imageOnlyLine(haystack.substring(b.start, b.end));
                let snippet;
                let rowExtra = '';
                if (img) {
                    rowExtra = ' search-item-image';
                    snippet = '<span class="search-badge">' +
                        '<span class="search-badge-icon" aria-hidden="true">\u{1F5BC}</span>' +
                        esc(imageBadgeLabel(img)) + '</span>';
                } else {
                    snippet = esc(leading + before) +
                        '<strong>' + esc(hit) + '</strong>' +
                        esc(after + trailing);
                }

                const active = (i === findState.index) ? ' active' : '';
                const tip = img
                    ? ((kind === 'pdf' ? '' : 'Line ') + lines[i] + ' — image (match in path) — click to jump · '
                        + (i + 1) + ' of ' + findState.matches.length)
                    : ((kind === 'pdf' ? '' : 'Line ') + lines[i] + ' — match ' + (i + 1) + ' of ' + findState.matches.length);
                // Clicks are handled by wireSearchResultClicks (no inline handlers: CSP).
                html += '<div class="search-item' + rowExtra + active + '" data-i="' + i + '"' +
                    ' title="' + tip.replace(/"/g, '&quot;') + '">' +
                    '<span class="search-line">' + lines[i] + '</span>' +
                    '<span class="search-text">' + snippet + '</span></div>';
            }
            if (findState.matches.length > limit) {
                const rest = findState.matches.length - limit;
                html += `<div class="search-item search-more" ` +
                    `title="Show more results">+${rest} more — click or scroll to show ` +
                    `${Math.min(rest, SEARCH_RENDER_CHUNK)}</div>`;
            }
            // innerHTML resets scrollTop, which would fight scrolling to the end of the
            // list to load the next chunk. Put the reader back where they were.
            const scroller = list.closest('.sidebar-content');
            const keepScroll = scroller ? scroller.scrollTop : 0;
            list.innerHTML = html;
            if (scroller && keepScroll && scroller.scrollTop !== keepScroll) {
                scroller.scrollTop = keepScroll;
            }
            
            // Scroll active item into view
            const activeEl = list.querySelector('.active');
            if (activeEl) {
                activeEl.scrollIntoView({ block: 'nearest' });
            }
        }

        // How long the sidebar search box waits after the last keystroke before handing
        // focus to the results. Typing must not be interrupted, but a user who stops
        // should get the navigation keys without reaching for Enter or the mouse.
        const SIDEBAR_SEARCH_IDLE_MS = 3000;
        const SIDEBAR_SEARCH_DEBOUNCE_MS = 2000;
        let _sidebarSearchDebounce = null;
        let _sidebarSearchIdle = null;

        function focusSearchResults() {
            const list = document.getElementById('search-results-list');
            if (!list) return;
            if (!findState.matches.length) return; // nothing to step through; stay in the box
            try { list.focus({ preventScroll: true }); } catch (e) { list.focus(); }
        }

        function focusSidebarSearchInput(selectAll) {
            const input = document.getElementById('sidebarSearchInput');
            if (!input) return;

            // Show the box before trying to put the caret in it.
            //
            // You cannot focus a display:none element: the call succeeds, focus stays on
            // <body>, and the function that exists to put the caret in the search box has
            // silently done nothing. That is the state after an external ZenSeek search
            // (--search) on a book, where the sidebar is still collapsed and the Search
            // pane is not the active tab -- so the next thing typed went into the document
            // instead of the query. Alt+S never hit it only because toggle_search_sidebar
            // happens to open the pane first; nothing said the helper depended on that.
            //
            // noFocus on switchTab: it focuses the input on a 10ms timer of its own, which
            // would race the reassert loop below. One owner of the caret, this one.
            try {
                if (sidebar && sidebar.classList.contains('collapsed')) {
                    sidebar.classList.remove('collapsed');
                    if (typeof postSidebarState === 'function') postSidebarState();
                }
                const pane = document.getElementById('tab-search');
                if (!(pane && pane.classList.contains('active'))
                    && typeof switchTab === 'function') {
                    switchTab('search', true);
                }
            } catch (ePane) {}

            const grab = () => {
                try {
                    input.focus({ preventScroll: true });
                    if (selectAll) input.select();
                } catch (e) { try { input.focus(); } catch (e2) {} }
            };
            grab();

            // Alt+S arrives as an Alt chord, and WPF activates menu mode on the Alt key
            // *up* -- after this handler has already run. That pulls keyboard focus out of
            // the WebView and onto the menu bar, so everything typed next went to the menu
            // instead of the search box. preventDefault() in the page cannot stop it: the
            // WebView's HWND belongs to the browser process and the host window handles
            // Alt itself.
            //
            // So ask the host to hand focus back to the WebView, then re-assert the input
            // over the next few frames. Each retry bails the moment the box already has
            // focus, and stops outright if the user has moved to another field, so this
            // never fights a deliberate click.
            postMsg('focus_webview');
            let tries = 0;
            const reassert = () => {
                if (++tries > 6) return;
                const active = document.activeElement;
                if (active === input) return; // won

                // Only reclaim from the places a steal actually lands: nothing focused, the
                // body, or the document surfaces. Anything else -- the results list, the
                // find bar, another sidebar control -- means the user went there on
                // purpose, so leave it alone rather than yanking focus back.
                const stolenToDocument = !active
                    || active === document.body
                    || active === document.documentElement
                    || active === editor
                    || isSourceNode(active)
                    || (editor && editor.contains(active));
                if (!stolenToDocument) return;

                grab();
                setTimeout(reassert, 40);
            };
            requestAnimationFrame(() => setTimeout(reassert, 0));

            // Whenever the box takes focus, not only when it is typed into.
            //
            // The hand-off to the results list was armed from the input's own `input`
            // handler, so focus placed here programmatically -- by Alt+S, or by a search
            // arriving from ZenSeek -- was never scheduled to move on. It sat in the box
            // indefinitely, and ',' and '.' typed punctuation into a query instead of
            // stepping through the results.
            armSidebarSearchIdle();
        }

        function cancelSidebarSearchIdle() {
            if (_sidebarSearchIdle) { clearTimeout(_sidebarSearchIdle); _sidebarSearchIdle = null; }
        }

        function armSidebarSearchIdle() {
            cancelSidebarSearchIdle();
            _sidebarSearchIdle = setTimeout(() => {
                _sidebarSearchIdle = null;
                const input = document.getElementById('sidebarSearchInput');
                // Only steal focus if the user is still sitting in the search box.
                if (!input || document.activeElement !== input) return;
                focusSearchResults();
            }, SIDEBAR_SEARCH_IDLE_MS);
        }

        /** Update the "3/17" counter beside the sidebar search box. */
        function updateSidebarSearchCount() {
            const el = document.getElementById('sidebarSearchCount');
            if (el) {
                const n = findState.matches.length;
                el.textContent = (n === 0 ? 0 : findState.index + 1) + '/' + n;
            }
            try { syncSearchModeNotice(); } catch (eN) {}
        }

        /**
         * The Search pane's own query box.
         *
         * Kept separate from the Ctrl+F find bar on purpose. The navigation keys , . < >
         * are ordinary printable characters, so while a text field holds focus they can
         * only ever be typed. Focus therefore has to move off the input and onto the
         * results list before they can mean prev/next -- Enter does that immediately, and
         * so does SIDEBAR_SEARCH_IDLE_MS of no typing.
         */
        /**
         * Match case and whole word, shown in the sidebar, stored in the find bar.
         *
         * getFindOptions() reads the Ctrl+F checkboxes, and both surfaces search the same
         * findState -- so the sidebar buttons drive those checkboxes rather than keeping a
         * second copy of the answer. Open Ctrl+F after using them and it already agrees.
         */
        function syncSearchOptionButtons() {
            const pairs = [['sidebarMatchCase', 'findMatchCase'], ['sidebarWholeWord', 'findWholeWord']];
            for (const [btnId, boxId] of pairs) {
                const btn = document.getElementById(btnId);
                const box = document.getElementById(boxId);
                if (!btn || !box) continue;
                btn.setAttribute('aria-pressed', box.checked ? 'true' : 'false');
            }
        }

        function wireSearchOptionButtons() {
            const pairs = [['sidebarMatchCase', 'findMatchCase'], ['sidebarWholeWord', 'findWholeWord']];
            for (const [btnId, boxId] of pairs) {
                const btn = document.getElementById(btnId);
                const box = document.getElementById(boxId);
                if (!btn || !box || btn.__tzWired) continue;
                btn.__tzWired = true;
                btn.addEventListener('click', function () {
                    box.checked = !box.checked;
                    syncSearchOptionButtons();
                    scheduleSavePreferences();
                    // Re-run whatever is in the box now: changing an option with results on
                    // screen and leaving them stale is worse than not offering the option.
                    const input = document.getElementById('sidebarSearchInput');
                    const q = (input && input.value) || findState.query || '';
                    if (q) {
                        runFind(q, false, { navigate: false });
                        updateSidebarSearchCount();
                    }
                });
                // The find bar can change them too.
                box.addEventListener('change', function () {
                    syncSearchOptionButtons();
                    scheduleSavePreferences();
                });
            }
            syncSearchOptionButtons();
        }

        // Global recent Search-tab queries (not per tab). Most-recent first, max 8.
        // Survives restarts via settings.json + localStorage; cleared with Clear Stored Data
        // or the Clear recent searches row at the foot of the history menu.
        const SEARCH_HISTORY_MAX = 8;
        let _searchHistory = [];
        let _searchHistOpen = false;
        let _searchHistHighlight = -1;
        // Last text in the Search box (including uncommitted typing), restored on Alt+S.
        let _lastSearchQuery = '';
        // Search-return breadcrumb: where the reader was before a jump, so Ctrl+Shift+J
        // can undo it. Not persisted, and deliberately not a bookmark -- it is dropped
        // automatically rather than chosen, and folding the two together would cost the
        // automatic one. The session place marker that used to sit beside it is gone,
        // replaced by bookmarks, which are the same idea with a name and a life beyond
        // this session.
        let _returnJumpBlock = -1;

        /* ---- Bookmarks ---------------------------------------------------------
           A bookmark is a promise that a place will still be there tomorrow, and a
           block index alone cannot keep it. Indices are stable for a book -- the same
           file yields the same spine and the same blocks -- but not for Markdown:
           insert a paragraph near the top and every index below it shifts, so
           yesterday's mark silently points at a different sentence. Silently is the
           problem. A mark that has moved is worse than one that is missing, because
           nothing tells the reader to distrust it.

           So a mark carries the text it was set on as well as where it was. The index
           is a hint, the fingerprint is the truth, and resolving one against the other
           on open is what makes the promise good. This is a modest version of what
           EPUB CFI exists to do, and annotations will need exactly the same anchor --
           a highlight is a mark with a range, a note is a highlight with text. */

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
         * Whitespace is removed outright rather than collapsed, which looks excessive and
         * is not. Reducing markup to text does not agree with itself about spacing:
         * textContent gives "the <i>Tower</i>, and" as "the Tower, and", while the regex
         * fallback that runs where DOMParser is unavailable substitutes a space per tag
         * and gives "the Tower , and". The same sentence would then fingerprint two ways
         * depending on which path ran, and a mark set under one would not resolve under
         * the other. Whitespace is not part of a paragraph's identity, so it is not part
         * of its fingerprint -- which also makes a mark survive a publisher's inline
         * markup being different from the one it was set on. Caught by
         * bookmark-anchor-selftest, which is the only reason it is written down here.
         */
        function markFingerprint(raw) {
            let s = String(raw == null ? '' : raw);
            if (s.indexOf('<') >= 0 && typeof htmlFragmentToText === 'function') {
                try { s = htmlFragmentToText(s); } catch (e) {}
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
            if (s.indexOf('<') >= 0 && typeof htmlFragmentToText === 'function') {
                try { s = htmlFragmentToText(s); } catch (e) {}
            }
            s = s.replace(/^[#>\-*+\s]+/, '').replace(/\s+/g, ' ').trim();
            if (s.length <= 48) return s;
            // Cut at a word so the name does not end mid-syllable.
            const cut = s.slice(0, 48);
            const sp = cut.lastIndexOf(' ');
            return (sp > 24 ? cut.slice(0, sp) : cut) + '…';
        }

        /** text → every block index holding that text, plus the block count it was built for. */
        function buildMarkFingerprintIndex(raws) {
            const n = raws ? raws.length : 0;
            const byFp = Object.create(null);
            for (let i = 0; i < n; i++) {
                const fp = markFingerprint(raws[i]);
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
                const next = want ? nearestOccurrence(idx.byFp[want], hint)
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
         * this is the surface tests/bookmark-anchor-selftest.mjs drives, and that suite is
         * the entire safety net for "a bookmark survives the document being edited". Two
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
            try {
                return (typeof DocumentModel !== 'undefined' && DocumentModel.blocks)
                    ? DocumentModel.blocks.length : 0;
            } catch (e) { return 0; }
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
            try {
                if (typeof DocumentModel === 'undefined' || !DocumentModel.blocks) return [];
                n = DocumentModel.blocks.length;
                kind = String(DocumentModel.kind || '');
            } catch (e) { return []; }
            if (_markRawsCache && _markCacheLen === n && _markCacheKind === kind) {
                return _markRawsCache;
            }
            let raws;
            try {
                raws = DocumentModel.blocks.map(function (b) { return b ? b.raw : ''; });
            } catch (e) { return []; }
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
            try { wireMarkGutter(); } catch (eG) {}
            _marks = parseMarks(payload);
            sortMarks();
            try { renderMarks(); } catch (e) {}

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
            if (_markSettleTimer) { try { clearTimeout(_markSettleTimer); } catch (eC) {} }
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
            try {
                if (!_marks || !_marks.length) return;
                if (!modelBlockCount()) return;
                resolveMarksAgainstModel(false);
                sortMarks();
                try { renderMarks(); } catch (eR) {}
            } catch (e) {}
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
            try { postMsg('marks_set:' + serializeMarks(_marks)); } catch (e) {}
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
                try { renderMarks(); } catch (e) {}
                return false;
            }
            const raws = raws0;
            const raw = (block < raws.length) ? raws[block] : '';
            _marks.push({
                block: block,
                named: false,
                fp: markFingerprint(raw),
                name: markNameFromRaw(raw)
            });
            sortMarks();
            persistMarks();
            try { renderMarks(); } catch (e) {}
            return true;
        }

        /** Where a mark sits, said in whatever unit this document has: page, or line. */
        function markWhereText(bi) {
            if (pdfMarks()) { const p = window.tzPdfBlockPage(bi); return p ? 'p ' + p : ''; }
            try {
                if (isPaginatedLayout() && typeof PageMap !== 'undefined' && PageMap.pageOfBlock) {
                    const p = PageMap.pageOfBlock(bi);
                    if (p >= 0) return 'p ' + (p + 1);
                }
            } catch (e) {}
            try {
                if (typeof documentLineForBlock === 'function') {
                    const ln = documentLineForBlock(bi);
                    if (ln >= 1) return 'ln ' + ln;
                }
            } catch (e2) {}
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
                try { paintScrubberTicks(); } catch (e) {}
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
            try {
                if (scrubberIsBookProgress()) {
                    // Same coordinate as the thumb: position in the text.
                    for (let i = 0; i < _marks.length; i++) {
                        if (_marks[i].block >= 0) stops.push(Math.max(0, Math.min(100, bookProgressOfBlock(_marks[i].block) * 100)));
                    }
                } else if (isPaginatedLayout() && typeof PageMap !== 'undefined' && PageMap.ensure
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
            } catch (e) { stops = []; }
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
                    '% - 1.5px) calc(50% + 2px) / 3px 12px';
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
            try {
                if (editor && (editor.classList.contains('reader-mode')
                    || editor.classList.contains('book-mode'))) return true;
                if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub')
                    return true;
            } catch (eR) {}
            return false;
        }

        let _markFocusTimer = null;
        let _markFocusGen = 0;
        function flashMarkFocus(bi) {
            bi = bi | 0;
            if (bi < 0 || !editor) return;
            const gen = ++_markFocusGen;
            if (_markFocusTimer) {
                try { clearTimeout(_markFocusTimer); } catch (eT) {}
                _markFocusTimer = null;
            }
            try {
                const prev = editor.querySelectorAll('.block.tz-mark-focus');
                for (let i = 0; i < prev.length; i++) prev[i].classList.remove('tz-mark-focus');
            } catch (eC) {}

            let tries = 0;
            const paint = function (el) {
                if (isReadingSurface()) {
                    // No gray caret band at all while reading: it disagrees with the flash,
                    // and in a two-column spread it lands in the other column.
                    try {
                        const lit = editor.querySelectorAll('.block.focused');
                        for (let j = 0; j < lit.length; j++) lit[j].classList.remove('focused');
                    } catch (eL) {}
                } else if (typeof setFocusedBlock === 'function') {
                    // Preview: caret band and flash target must be the same block.
                    try { setFocusedBlock(el); } catch (eF) {}
                }
                try { el.classList.add('tz-mark-focus'); } catch (eA) {}
            };

            const apply = function () {
                if (gen !== _markFocusGen) return;
                let el = null;
                try { el = editor.querySelector('.block[data-model-index="' + bi + '"]'); } catch (eQ) {}
                if (!el) {
                    // Still mounting (virt window, page turn, book remount).
                    if (++tries < 12) setTimeout(apply, 90);
                    return;
                }
                paint(el);
                // The clock starts at first paint and is never restarted, so the wash lasts
                // exactly MARK_FLASH_MS however long the block took to arrive.
                _markFocusTimer = setTimeout(function () {
                    _markFocusTimer = null;
                    if (gen !== _markFocusGen) return;
                    try {
                        const now = editor.querySelector('.block.tz-mark-focus');
                        if (now) now.classList.remove('tz-mark-focus');
                    } catch (eR) {}
                }, MARK_FLASH_MS);
                // One confirm: a remount between here and there can replace the element
                // and take the class with it. Does not restart the clock.
                setTimeout(function () {
                    if (gen !== _markFocusGen) return;
                    try {
                        const live = editor.querySelector('.block[data-model-index="' + bi + '"]');
                        if (live && !live.classList.contains('tz-mark-focus')) paint(live);
                    } catch (eV) {}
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
            try { if (typeof rememberStickyLine === 'function') rememberStickyLine(line); } catch (e0) {}
            try { if (typeof _lastCaretLine !== 'undefined') _lastCaretLine = line; } catch (e1) {}
            try { updateStatsNow({ forceCaretLine: line }); } catch (e2) {}
            setTimeout(function () {
                try {
                    if (typeof rememberStickyLine === 'function') rememberStickyLine(line);
                    if (typeof _lastCaretLine !== 'undefined') _lastCaretLine = line;
                    updateStatsNow({ forceCaretLine: line });
                } catch (e3) {}
            }, 180);
        }

        /**
         * The block "Mark this page" would act on, right now.
         *
         * The single source of truth for both the action and every control that describes
         * it. They were computed separately at first -- the button asked whether
         * currentReadingBlock() was marked, while the toggle acted on that block *snapped
         * to one with ink* -- and where the top of the viewport was a blank line the two
         * answered about different blocks. The button then described one thing and did
         * another.
         */
        function markTargetBlock() {
            // A PDF: the first paragraph on screen.
            if (pdfMarks()) return window.tzPdfReadStart(true);
            let here = -1;
            try { here = currentReadingBlock(); } catch (e) { return -1; }
            if (!(here >= 0)) return -1;
            try { return markSnapToInk(here, markBlockRaws()); } catch (e2) { return here; }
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
            try {
                const host = (typeof isPaginatedLayout === 'function' && isPaginatedLayout())
                    ? editor : (mainContainer || editor);
                return host ? host.getBoundingClientRect() : null;
            } catch (e) { return null; }
        }

        function markBlockVisibleOnScreen(blockIndex, hostRect) {
            if (!(blockIndex >= 0) || !editor) return false;
            const hr = hostRect || markSurfaceRect();
            if (!hr) return false;
            try {
                const el = (typeof elementForModelIndex === 'function')
                    ? elementForModelIndex(blockIndex)
                    : editor.querySelector('.block[data-model-index="' + blockIndex + '"]');
                if (!el) return false;
                const r = el.getBoundingClientRect();
                if (r.width === 0 && r.height === 0) return false;
                // Any overlap with the reading surface (left or right column).
                if (r.bottom <= hr.top + 1 || r.top >= hr.bottom - 1) return false;
                if (r.right <= hr.left + 1 || r.left >= hr.right - 1) return false;
                return true;
            } catch (e) { return false; }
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
        function updateMarkButton() {
            const btn = document.getElementById('markAddBtn');
            if (!btn) return;
            const sel = selectionInsideOneBlock();
            const here = markTargetBlock();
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
         * scroll. Only the two things that depend on position are touched.
         */
        let _markStateTimer = null;
        function refreshMarkState() {
            if (_markStateTimer) return;
            _markStateTimer = setTimeout(function () {
                _markStateTimer = null;
                const here = markTargetBlock();
                // The chapter label answers the same question -- "where am I now" -- and
                // scanning the mounted blocks twice per scroll to ask it separately would be
                // wasteful. One read, both answers.
                try {
                    if (typeof postChapterLabel === 'function') postChapterLabel(here);
                } catch (eCh) {}
                updateMarkButton();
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
            try { paintMarkRibbons(); } catch (e) {}
            try { paintAnnotations(); } catch (e) {}
            try { if (typeof paintCodeFences === 'function') paintCodeFences(); } catch (e) {}
            // Coalesced, same as the page indicator's: renderMarks runs on every resolve
            // and every list change, and the ticks only need to be right once per frame.
            try { schedulePaintScrubberTicks(); } catch (e) {}
            const list = document.getElementById('marks-list');
            if (!list) return;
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
                try {
                    if (!lost && !pdfMarks() && typeof chapterTitleForBlock === 'function') {
                        chapter = chapterTitleForBlock(m.block) || '';
                    }
                } catch (e) {}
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
            }
        }

        /**
         * Ribbons + annotation highlights for the mounted surface only.
         * Page-window remounts replace every .block (and kill CSS Highlight ranges on
         * detached nodes). Relying only on the MutationObserver left marks invisible
         * until the next renderMarks() (e.g. clicking a mark in the list).
         */
        function repaintMarkSurface() {
            try { paintMarkRibbons(); } catch (eR) {}
            try { paintAnnotations(); } catch (eA) {}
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
            try {
                new MutationObserver(function (recs) {
                    let added = false;
                    for (let i = 0; i < recs.length && !added; i++) {
                        added = recs[i].addedNodes && recs[i].addedNodes.length > 0;
                    }
                    if (!added || pending) return;
                    pending = setTimeout(function () {
                        pending = null;
                        try { paintMarkRibbons(); } catch (e) {}
                        try { paintAnnotations(); } catch (e) {}
                        // Fenced code is painted from here too: blocks mount and unmount
                        // under virtualisation, and a Highlight range over a detached node
                        // paints nothing, so it has to be rebuilt on the same signal.
                        try { if (typeof paintCodeFences === 'function') paintCodeFences(); } catch (e) {}
                        try { if (typeof checkWideTables === 'function') checkWideTables(); } catch (e) {}
                    }, 60);
                }).observe(editor, { childList: true, subtree: true });
            } catch (eObs) {}

            const STRIP = 16;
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
                    const bi = _marks[i].block;
                    if (!(bi >= 0)) return;   // unresolved: nowhere to go
                    // Same courtesy search and the outline give: leave a breadcrumb so
                    // Ctrl+Shift+J comes back to where the reader was.
                    try { captureReturnJump(); } catch (e2) {}
                    _pinnedMarkBlock = bi; // list ↔ page agree after jump (2-col especially)
                    goToReadingBlock(bi);
                    try { flashMarkFocus(bi); } catch (eF) {}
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
                    const annot = _marks[i].e > _marks[i].s;
                    const nameEl = annot
                        ? (row.querySelector('.mark-where') || row.querySelector('.mark-name'))
                        : row.querySelector('.mark-name');
                    if (!nameEl) return;
                    nameEl.setAttribute('contenteditable', 'plaintext-only');
                    nameEl.focus();
                    try {
                        const r = document.createRange();
                        r.selectNodeContents(nameEl);
                        const s = window.getSelection();
                        s.removeAllRanges(); s.addRange(r);
                    } catch (e3) {}
                    const commit = function (keep) {
                        nameEl.removeAttribute('contenteditable');
                        if (keep) {
                            const v = (nameEl.textContent || '').replace(/\s+/g, ' ').trim();
                            // Emptying the name asks for the text back, rather than leaving
                            // a row with nothing written on it.
                            if (annot) {
                                _marks[i].note = v;
                            } else if (v) { _marks[i].name = v; _marks[i].named = true; }
                            else {
                                const raws = markBlockRaws();
                                _marks[i].name = markNameFromRaw(raws[_marks[i].block] || '');
                                _marks[i].named = false;
                            }
                            persistMarks();
                        }
                        renderMarks();
                    };
                    nameEl.addEventListener('blur', function () { commit(true); }, { once: true });
                    nameEl.addEventListener('keydown', function (ev) {
                        if (ev.key === 'Enter') { ev.preventDefault(); nameEl.blur(); }
                        else if (ev.key === 'Escape') { ev.preventDefault(); commit(false); }
                        ev.stopPropagation();
                    });
                });
            }
            try { wireMarkGutter(); } catch (eG) {}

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
                    if (annotateSelection()) { highlightedOnDownAt = Date.now(); ev.preventDefault(); }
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
            try {
                const r = document.createRange();
                r.setStart(startNode, Math.max(0, Math.min(startOff, startNode.nodeValue.length)));
                r.setEnd(endNode, Math.max(0, Math.min(endOff, endNode.nodeValue.length)));
                return r;
            } catch (err) { return null; }
        }

        /** True when there is text selected inside one block -- the thing to annotate. */
        function selectionInsideOneBlock() {
            if (pdfMarks()) { try { return window.tzPdfSelectionSpan(); } catch (e) { return null; } }
            try {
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
            } catch (err) { return null; }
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
            try { window.getSelection().removeAllRanges(); } catch (e) {}
            return true;
        }

        /** Paint every annotation whose block is mounted. */
        function paintAnnotations() {
            let CSSH = null;
            try { CSSH = (window.CSS && CSS.highlights) ? CSS.highlights : null; } catch (e) {}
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
                try {
                    CSSH.delete('typozen-mark');
                    if (ranges.length) CSSH.set('typozen-pdf-mark', new Highlight(...ranges));
                    else CSSH.delete('typozen-pdf-mark');
                } catch (e3) {}
                return;
            }
            try { CSSH.delete('typozen-pdf-mark'); } catch (e4) {}
            for (let i = 0; i < _marks.length; i++) {
                const m = _marks[i];
                if (!(m.block >= 0) || !(m.e > m.s)) continue;
                const el = editor && editor.querySelector('.block[data-model-index="' + m.block + '"]');
                if (!el) continue;
                const r = rangeForBlockOffsets(el, m.s, m.e);
                if (r) ranges.push(r);
            }
            try {
                if (ranges.length) CSSH.set('typozen-mark', new Highlight(...ranges));
                else CSSH.delete('typozen-mark');
            } catch (e2) {}
        }

        /** 10-pdf.js: a page's text layer was drawn, or the PDF's text is all in. */
        window.tzPdfMarksRepaint = function () { try { paintAnnotations(); } catch (e) {} };
        window.tzPdfMarksResolve = function () { try { resolveMarksAfterDocumentLoad(); } catch (e) {} };

        /* ---- Selection popover and dictionary lookup ---------------------------
           Reading a novel and not being able to ask what a word means is a real gap,
           and the gesture belongs beside the sentence rather than in a panel you have
           to look away to. It carries Highlight too, which is what finally makes
           annotating discoverable without the Marks pane open.

           Definitions come from the host, not from here: a dictionary worth having is
           tens of megabytes, and pushing that across the bridge to sit in the page
           would cost more than the feature. */

        let _selPopWord = '';
        /** Words looked up on the way here, so following a synonym can be walked back. */
        let _lookupTrail = [];

        function hideSelPop() {
            const el = document.getElementById('selPop');
            if (el) { 
                el.hidden = true; 
                const b = document.getElementById('selPopBody'); 
                if (b) b.hidden = true; 
                const lookupBtn = document.getElementById('selPopLookup');
                if (lookupBtn) lookupBtn.classList.remove('active');
            }
        }

        // --- Link chip -------------------------------------------------------------
        //
        // Clicking a link in Preview must still put the caret where it was clicked: the
        // text of a link has to stay editable. So the click cannot follow the link, and
        // for a long time that meant it did nothing at all and the only way through was
        // Ctrl+click -- a chord with no affordance anywhere on screen.
        //
        // The chip is the answer the app already had a shape for. Same surface as the
        // selection popover, anchored to the link, naming where it goes and offering the
        // one action. Nothing to know in advance.
        let _linkPopHref = '';
        let _linkPopAnchor = null;
        let _linkPopExternal = false;
        let _linkPopQuiet = null;
        let _linkHoverTimer = null;

        function cancelHideLinkPop() {
            if (_linkHoverTimer) { clearTimeout(_linkHoverTimer); _linkHoverTimer = null; }
        }
        function scheduleHideLinkPop() {
            cancelHideLinkPop();
            _linkHoverTimer = setTimeout(hideLinkPop, 260);
        }

        function hideLinkPop() {
            const el = document.getElementById('linkPop');
            if (el) el.hidden = true;
            _linkPopHref = '';
            _linkPopAnchor = null;
        }

        function showLinkPop(a) {
            const pop = document.getElementById('linkPop');
            if (!pop || !a) return;
            const href = a.getAttribute('data-book-href') || a.getAttribute('href') || '';
            if (!href) return;
            _linkPopHref = href;
            _linkPopAnchor = a;
            _linkPopExternal = /^(https?:|mailto:)/i.test(href);
            const isAnchor = href.charAt(0) === '#';

            // Show in Folder only means something for a file on disk -- not for a web
            // address, and not for a heading in this document.
            const rev = document.getElementById('linkPopReveal');
            if (rev) rev.hidden = _linkPopExternal || isAnchor;
            const openBtn = document.getElementById('linkPopOpen');
            if (openBtn) openBtn.lastChild.textContent = _linkPopExternal ? ' Open in Browser'
                                                       : isAnchor ? ' Go to Heading' : ' Open Link';

            try { hideSelPop(); } catch (e) {}
            pop.hidden = false;

            const r = a.getBoundingClientRect();
            
            let hz = 1;
            if (typeof getComputedStyle !== 'undefined') {
                hz = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--host-zoom')) || 1;
            }

            const w = (pop.offsetWidth || 260) / hz, h = (pop.offsetHeight || 36) / hz;
            let x = r.left + r.width / 2 - w / 2;
            let y = r.bottom + 8;                       // below, so it never covers the link
            if (y + h > window.innerHeight - 4) y = Math.max(4, r.top - h - 8);
            x = Math.max(6, Math.min(x, window.innerWidth - w - 6));
            pop.style.left = Math.round(x * hz) + 'px';
            pop.style.top = Math.round(y * hz) + 'px';
        }

        function followLinkTarget(href) {
            if (!href) return;
            if (/^(https?:|mailto:)/i.test(href)) postMsg('open_external:' + encodeURIComponent(href));
            else postMsg('open_doc:' + encodeURIComponent(href));
        }

        (function wireLinkPop() {
            const pop = document.getElementById('linkPop');
            if (!pop || pop.__tzWired) return;
            pop.__tzWired = true;
            // Same reason as the selection popover: taking focus would move the caret the
            // reader just placed.
            pop.addEventListener('mousedown', function (e) { e.preventDefault(); });
            const open = document.getElementById('linkPopOpen');
            if (open) open.addEventListener('click', function () {
                const href = _linkPopHref;
                hideLinkPop();
                if (href && href.charAt(0) === '#') {
                    try { goToHeadingAnchor(href); } catch (eA) {}
                    return;
                }
                followLinkTarget(href);
            });
            // Esc, and typing: it covers the line below the link, and a click meant for that
            // line landed on it (0.33.6).
            document.addEventListener('keydown', function (e) {
                if (/^(Control|Shift|Alt|Meta)$/.test(e.key)) return;
                _linkPopQuiet = _linkPopAnchor;
                hideLinkPop();
            }, true);
            // Anything that moves the document out from under it closes it.
            try {
                if (mainContainer) mainContainer.addEventListener('scroll', hideLinkPop, { passive: true });
                if (editor) editor.addEventListener('scroll', hideLinkPop, { passive: true });
            } catch (eS) {}

            const reveal = document.getElementById('linkPopReveal');
            if (reveal) reveal.addEventListener('click', function () {
                const href = _linkPopHref;
                hideLinkPop();
                if (href && !/^(https?:|mailto:)/i.test(href)) postMsg('reveal_doc:' + encodeURIComponent(href));
            });

            const editBtn = document.getElementById('linkPopEdit');
            if (editBtn) editBtn.addEventListener('click', function () {
                const a = _linkPopAnchor;
                hideLinkPop();
                if (a) openLinkModal(a);
            });

            // Hovering the chip keeps it up: the reader has to be able to travel from the
            // link to the button without it vanishing on the way.
            pop.addEventListener('mouseenter', cancelHideLinkPop);
            pop.addEventListener('mouseleave', scheduleHideLinkPop);
        })();

        // Hover shows the chip; moving away hides it. No click needed to discover that a
        // link can be acted on, and no click spent getting to the action.
        (function wireLinkHover() {
            if (!editor) return;
            // On a move of the mouse, not mouseover: that fires too when the text is redrawn or
            // scrolled under a mouse that is still, and the chip came up over the line below.
            editor.addEventListener('mousemove', function (e) {
                const a = e.target && e.target.closest ? e.target.closest('a') : null;
                if (!a) { _linkPopQuiet = null; return; }
                if (a === _linkPopQuiet) return;                       // put away with a key: until the mouse leaves
                if (a === _linkPopAnchor) { cancelHideLinkPop(); return; }
                if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub') return;
                const href = a.getAttribute('href') || '';
                if (!href) return;
                // Chromium adds its own tooltip for a link in an editable region, saying
                // the same thing a second later. An empty title takes it away.
                try { if (!a.hasAttribute('title')) a.setAttribute('title', ''); } catch (eT) {}
                cancelHideLinkPop();
                showLinkPop(a);
            });
            editor.addEventListener('mouseout', function (e) {
                const a = e.target && e.target.closest ? e.target.closest('a') : null;
                if (a) scheduleHideLinkPop();
            });
        })();

        // --- Link dialog ------------------------------------------------------------
        let _linkEditAnchor = null;

        let _linkCaretSet = false;
        function closeLinkModal() {
            const m = document.getElementById('linkModal');
            if (!m) return;
            m.hidden = true;
            m.classList.remove('open');
            _linkEditAnchor = null;
            if (_linkCaretSet) { _inlineSelCache = null; _linkCaretSet = false; }
            // Back to the view in use: in Source this focused the hidden Preview editor, and
            // what was typed after Add Link went nowhere.
            try {
                returnFocusToText(m);
            } catch (e) {}
        }

        /** anchor = the link being edited, or null to make a new one from the selection. */
        function openLinkModal(anchor) {
            const m = document.getElementById('linkModal');
            if (!m) return;
            _linkEditAnchor = anchor || null;
            const title = document.getElementById('linkModalTitle');
            const tIn = document.getElementById('linkModalText');
            const hIn = document.getElementById('linkModalHref');
            if (title) title.textContent = anchor ? 'Edit link' : 'Add link';
            if (tIn) tIn.value = anchor ? (anchor.textContent || '') : (currentSelectionText() || '');
            if (hIn) hIn.value = anchor ? (anchor.getAttribute('href') || '') : '';
            hideLinkPop();
            try { hideSelPop(); } catch (e) {}
            // A new link on a bare caret in Preview: the dialog's fields take the keyboard and
            // the caret with it, and the link went to the start of the line. Remember where it
            // goes (cleared when the dialog finishes, _linkCaretSet).
            _linkCaretSet = false;
            if (!anchor && state.mode !== 'source') {
                try {
                    const s0 = window.getSelection();
                    if (s0 && s0.rangeCount && s0.isCollapsed && editor && editor.contains(s0.anchorNode)) {
                        const b0 = getAncestorBlock(s0.anchorNode);
                        const o0 = b0 ? getPlainOffsetsInBlock(b0) : null;
                        if (b0 && o0 && o0.start != null) {
                            _inlineSelCache = { block: b0, start: o0.start, end: o0.start, text: '' };
                            _linkCaretSet = true;
                        }
                    }
                } catch (eLc) {}
            }
            m.hidden = false;
            m.classList.add('open');
            // The half most likely to need typing gets the caret: a new link already has
            // its text from the selection, an edit usually needs neither or both.
            try { (anchor ? hIn : (tIn.value ? hIn : tIn)).focus(); } catch (e2) {}
        }

        (function wireLinkModal() {
            const m = document.getElementById('linkModal');
            if (!m || m.__tzWired) return;
            m.__tzWired = true;
            const ok = document.getElementById('linkModalOk');
            const close = document.getElementById('linkModalClose');
            const cancel = document.getElementById('linkModalCancel');
            const commit = function () {
                const t = (document.getElementById('linkModalText') || {}).value || '';
                const u = (document.getElementById('linkModalHref') || {}).value || '';
                if (!u.trim()) { closeLinkModal(); return; }
                const anchor = _linkEditAnchor;
                const keepCaret = _linkCaretSet;
                _linkCaretSet = false;            // so closing does not drop it before the link is made
                closeLinkModal();
                try {
                    if (anchor) applyLinkEdit(anchor, t === (anchor.textContent || '') ? null : (t.trim() || u.trim()), u.trim());
                    else applyLinkAdd(t.trim() || u.trim(), u.trim());
                } catch (e) {}
                if (keepCaret) _inlineSelCache = null;
            };
            if (ok) ok.addEventListener('click', commit);
            if (close) close.addEventListener('click', closeLinkModal);
            if (cancel) cancel.addEventListener('click', closeLinkModal);
            m.addEventListener('click', function (e) { if (e.target === m) closeLinkModal(); });
            m.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLinkModal(); }
                else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commit(); }
            });
        })();

        /** True while the popover is showing an answer, which must outlive its selection. */
        function selPopHoldsResult() {
            const pop = document.getElementById('selPop');
            const body = document.getElementById('selPopBody');
            return !!(pop && !pop.hidden && body && !body.hidden && body.childNodes.length);
        }

        /** The single word under a selection, if that is what it is. */
        function selectedWord(text) {
            const t = String(text || '').trim();
            if (!t || t.length > 40) return '';
            // Letters, apostrophes and hyphens: "well-being" and "don't" are words.
            return /^[\p{L}][\p{L}'’-]*$/u.test(t) ? t.replace(/[’']s$/u, '') : '';
        }

        /** How often the selected word appears in this document -- always available. */
        function occurrenceCount(word) {
            if (!word) return 0;
            let n = 0;
            // A PDF's words are its text, not the (empty) document behind it.
            const pdfText = (window.tzPdfActive && typeof window.tzPdfFindSurface === 'function')
                ? window.tzPdfFindSurface().haystack : null;
            try {
                // A function replacement, deliberately, where the idiomatic escape would be
                // the string '\\$&'. Every tool that inlines this engine into an HTML fixture
                // does it with String.replace, and a literal $& in the *source* is read there
                // as "the matched text" -- which spliced the whole engine bundle into the
                // middle of itself. The fixture came out corrupt and the only symptom was a
                // sanity check failing in a different file.
                const re = new RegExp('\\b' + word.replace(/[.*+?^${}()|[\]\\]/g,
                    function (ch) { return '\\' + ch; }) + '\\b', 'giu');
                if (pdfText != null) { const m = pdfText.match(re); return m ? m.length : 0; }
                const blocks = DocumentModel.blocks;
                for (let i = 0; i < blocks.length; i++) {
                    const m = String(blocks[i].raw || '').match(re);
                    if (m) n += m.length;
                }
            } catch (e) { return 0; }
            return n;
        }

        /**
         * The selected text, wherever the selection happens to live.
         *
         * Source is a <textarea>, and a textarea's selection is not a DOM Selection --
         * window.getSelection() reports collapsed there. That is the whole reason the
         * popover never appeared in Source: showSelPop asked the DOM and the DOM said
         * nothing was selected. Nobody decided Source should not offer Look up; it fell
         * out of an implementation detail.
         */
        function currentSelectionText() {
            if (state.mode === 'source' && sourceEditor) {
                const a = sourceEditor.selectionStart, b = sourceEditor.selectionEnd;
                if (a == null || b == null || b <= a) return '';
                return String(sourceEditor.value || '').slice(a, b);
            }
            const sel = window.getSelection();
            return (sel && !sel.isCollapsed) ? sel.toString() : '';
        }

        /**
         * Raise the popover.
         *
         * `anchor` is where to put it, and it is optional only because a DOM selection
         * carries its own rectangle. A textarea selection does not: working one out means
         * mirroring the textarea in a hidden div to measure the caret, which is a lot of
         * machinery for a tooltip. The pointer is where the reader just finished dragging
         * and is close enough to the words in question, so Source passes the mouse
         * position and Preview keeps using the selection's own box.
         */
        function showSelPop(anchor) {
            if (window._tzSuppressSelPop) { hideSelPop(); return; }
            const pop = document.getElementById('selPop');
            if (!pop) return;

            if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA' && document.activeElement.id !== 'sourceEditor')) {
                hideSelPop(); return;
            }

            if (anchor && anchor.target && anchor.target.closest) {
                if (anchor.target.closest('#sidebar') || anchor.target.closest('.title-bar') || anchor.target.closest('#findBar')) {
                    hideSelPop(); return;
                }
            }

            // Annotating a PDF: a selection is the highlight tool's, not the popup's.
            if (window.tzPdfEditing) { hideSelPop(); return; }
            const inSource = state.mode === 'source';
            let rect = anchor || null;
            let text = '';

            if (inSource) {
                text = currentSelectionText();
                if (!text.trim() || !rect) { hideSelPop(); return; }
            } else {
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed || !sel.rangeCount) { hideSelPop(); return; }
                const r = sel.getRangeAt(0);
                const host = r.startContainer.nodeType === 1
                    ? r.startContainer : r.startContainer.parentElement;
                // The document, or a PDF's text layer (10-pdf.js), which is where a PDF's
                // words can be selected.
                const onPdf = !!(window.tzPdfActive && host && host.closest && host.closest('#pdfView .textLayer, #pdfView .tzOcrLayer'));
                if (!host || !editor || !(editor.contains(host) || onPdf)) { hideSelPop(); return; }
                rect = r.getBoundingClientRect();
                if (!rect || (!rect.width && !rect.height)) { hideSelPop(); return; }
                text = r.toString();
            }

            // Highlight is a block anchor, and Source has no blocks. Hidden rather than
            // shown-and-inert, the same courtesy the format controls get on a book.
            const markBtn = document.getElementById('selPopMark');
            if (markBtn) markBtn.hidden = inSource;

            _selPopWord = selectedWord(text);
            _lookupTrail = [];      // a new selection is a new walk, not a continuation

            const body = document.getElementById('selPopBody');
            if (body) { body.hidden = true; body.innerHTML = ''; }
            pop.hidden = false;

            // Offered, not fired.
            //
            // This looked the word up on selection for a while, on the reasoning that
            // selecting a word is the whole gesture. It is not: a word is selected to copy
            // it at least as often as to ask about it, and an unasked-for definition then
            // sits over the text being worked with. So the button appears -- only for a
            // single word, because a paragraph has no definition -- and the answer waits to
            // be asked for.
            const lookup = document.getElementById('selPopLookup');
            if (lookup) lookup.hidden = !_selPopWord;
            try { fillSpellSuggestions(_selPopWord); } catch (eSp) {}
            
            // Hide any group that has all its buttons hidden
            const groups = pop.querySelectorAll('.selpop-group');
            groups.forEach(group => {
                const buttons = Array.from(group.querySelectorAll('.selpop-btn'));
                group.hidden = buttons.every(btn => btn.hidden || btn.style.display === 'none');
            });

            // Above the selection when there is room for it and a Look Up answer, else below.
            let hz = 1;
            if (typeof getComputedStyle !== 'undefined') {
                hz = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--host-zoom')) || 1;
            }

            const w = (pop.offsetWidth || 240) / hz;
            const h = (pop.offsetHeight || 40) / hz;
            
            // Center the middle group under the pointer/anchor by offsetting the left group width
            const leftGroup = document.getElementById('selPopGroupLeft');
            const leftW = (leftGroup && !leftGroup.hidden) ? (leftGroup.offsetWidth / hz) : 0;
            let x = rect.left + rect.width / 2 - leftW - (w / 3) / 2; // Rough center of middle group
            
            // Above the selection, where it covers text already read, as selection bars
            // usually sit; below only where the room above could not take the bar and a Look
            // Up answer growing up from it (the body is up to 240px; 200 is enough to read
            // one). It was above only in the window's lower half, so in the upper half --
            // where most reading happens -- it covered the next lines (2026-12-06).
            const isAbove = (rect.top - 8 >= h + 200);
            
            // Clamp X to window boundaries
            x = Math.max(6, Math.min(x, window.innerWidth - w - 6));
            pop.style.left = Math.round(x * hz) + 'px';
            
            if (isAbove) {
                // Place above the text, grow upwards
                pop.classList.add('pop-above');
                let b = window.innerHeight - rect.top + 8;
                b = Math.max(4, Math.min(b, window.innerHeight - h - 4));
                pop.style.top = '';
                pop.style.bottom = Math.round(b * hz) + 'px';
            } else {
                // Place below the text, grow downwards
                pop.classList.remove('pop-above');
                let y = rect.bottom + 8;
                y = Math.max(4, Math.min(y, window.innerHeight - h - 4));
                pop.style.bottom = '';
                pop.style.top = Math.round(y * hz) + 'px';
            }
        }

        /** Senses (and synonym groups) shown before "more". */
        const SELPOP_SENSES = 3;

        /** "+ 4 more meanings" after `after`; reveal() fills them in and the link goes. */
        function addSelPopMore(body, after, hiddenCount, noun, reveal) {
            if (hiddenCount <= 0) return;
            const more = document.createElement('button');
            more.type = 'button';
            more.className = 'selpop-more';
            more.textContent = '+ ' + hiddenCount + ' more ' + noun + (hiddenCount === 1 ? '' : 's');
            more.addEventListener('click', function () {
                reveal();
                more.remove();
                showSelPopKeepPosition();
            });
            after.insertAdjacentElement('afterend', more);
        }

        /** Render whatever the host found, or say plainly that there is nothing to look in. */
        function showDefinition(word, definition, installed, synonyms, answeredAs, pronunciation) {
            const body = document.getElementById('selPopBody');
            if (!body) return;
            body.innerHTML = '';

            const head = document.createElement('div');
            head.className = 'selpop-word';
            if (_lookupTrail.length) {
                // Following synonyms is a walk, and a walk needs a way back. Only shown
                // once there is somewhere to go, so it is not a permanently dead control.
                const back = document.createElement('button');
                back.type = 'button';
                back.className = 'selpop-back';
                back.textContent = '‹';
                back.title = 'Back to ' + _lookupTrail[_lookupTrail.length - 1];
                back.setAttribute('data-back', '1');
                head.appendChild(back);
            }
            head.appendChild(document.createTextNode(word));
            if (answeredAs && definition) {
                // The dictionary had no entry for the word itself and answered for a
                // shorter form ("compositing" -> "composite") or an irregular form's base
                // ("ran" -> "run"). Said, so a nearby word's meaning is not read as this one's.
                const via = document.createElement('span');
                via.className = 'selpop-via';
                via.textContent = ' → ' + answeredAs;
                via.title = 'No entry for "' + word + '"; showing "' + answeredAs + '"';
                head.appendChild(via);
            }
            // After the "-> run" note rather than between it and the word, which split
            // "ran" from what it is a form of.
            if (typeof startReading === 'function' && word) {
                // Say it, with the voice and speed from File > Configure Voice. The word
                // as selected ("ran"), not the entry it was answered from ("run"). Works
                // with any dictionary, and for words none of them can transcribe.
                const speak = document.createElement('button');
                speak.type = 'button';
                speak.className = 'selpop-speak';
                // A speaker, the dictionary convention for "hear this word"; a media play
                // triangle read as "play something". Inline SVG like the read-aloud icon.
                speak.innerHTML = '<svg class="tts-icon" viewBox="0 0 16 16" aria-hidden="true">' +
                    '<path d="M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z" fill="currentColor"/>' +
                    '<path d="M10.3 6a2.8 2.8 0 0 1 0 4M12.2 4.2a5.4 5.4 0 0 1 0 7.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>' +
                    '</svg>';
                speak.title = 'Pronounce "' + word + '"';
                speak.setAttribute('aria-label', 'Pronounce ' + word);
                speak.addEventListener('click', function () {
                    try { startReading(word); } catch (e) {}
                });
                head.appendChild(speak);
            }
            if (pronunciation && definition) {
                // IPA, from dictionaries that have it (Wiktionary does; WordNet does not).
                // Its own line under the word rather than beside it: "UK /…/ · US /…/" beside
                // a long word would wrap mid-transcription.
                const say = document.createElement('div');
                say.className = 'selpop-say';
                say.textContent = pronunciation;
                head.appendChild(say);
            }
            body.appendChild(head);

            /* Definition, then synonyms, then where else the word appears. One answer, in
               the order the question is usually asked.

               This used to be two buttons and a setting to fold them together. Selecting a
               word is the whole gesture: pressing something afterwards to find out what it
               means is a step too many for something done mid-sentence, and a reader who
               wants the definition almost always wants the near-words too. */

            if (definition) {
                // The bundled dictionary separates senses with " | ", most common first,
                // and carries all of them: the popover sits beside a sentence, so it shows
                // three and keeps the rest one click away. A dictionary of someone's own
                // without the separator is one sense and shows whole, as it always did.
                //
                // One numbered line per sense. Joined into a paragraph with "; " they could
                // not be told apart -- a gloss has semicolons of its own -- and "more" turned
                // that into a wall of text.
                const senses = String(definition).split(' | ');
                if (senses.length === 1) {
                    const d = document.createElement('div');
                    d.className = 'selpop-def';
                    d.textContent = senses[0];
                    body.appendChild(d);
                } else {
                    const d = document.createElement('ol');
                    d.className = 'selpop-def selpop-senses';
                    const addSense = function (s) {
                        const li = document.createElement('li');
                        li.textContent = s;
                        d.appendChild(li);
                    };
                    senses.slice(0, SELPOP_SENSES).forEach(addSense);
                    body.appendChild(d);
                    addSelPopMore(body, d, senses.length - SELPOP_SENSES, 'meaning', function () {
                        senses.slice(SELPOP_SENSES).forEach(addSense);
                    });
                }
            } else {
                const h = document.createElement('div');
                h.className = 'selpop-hint';
                if (installed) {
                    h.textContent = 'Not in the installed dictionary.';
                } else {
                    // A setup state, not an error, so it says what to do rather than what
                    // went wrong -- and names the script, because "supply a dictionary
                    // file" is not an instruction anyone can act on without one.
                    h.innerHTML = 'No dictionary found. TypoZen ships one as ' +
                        '<code>dictionary.tsv</code> beside the executable, so this ' +
                        'usually means the file was moved or deleted. Rebuild it with ' +
                        '<code>tools\\Make-Dictionary.ps1</code> against a WordNet download.';
                }
                body.appendChild(h);
            }

            if (synonyms) {
                const label = document.createElement('div');
                label.className = 'selpop-label';
                label.textContent = 'Synonyms';
                body.appendChild(label);

                // One element per word, not one blob of text: a synonym you cannot look up
                // is a dead end, and following one is the whole point of a thesaurus.
                // Senses are separated by "; " and words within a sense by ", ".
                // One line per sense, for the same reason as the definitions: run together
                // with " · " a dozen groups were one undivided block.
                const sy = document.createElement('ul');
                sy.className = 'selpop-def selpop-syn';
                const groups = String(synonyms).split(';');
                const addGroup = function (sense) {
                    const li = document.createElement('li');
                    sense.split(',').forEach(function (w) {
                        const t = w.trim();
                        if (!t) return;
                        if (li.childNodes.length) li.appendChild(document.createTextNode(', '));
                        const b = document.createElement('button');
                        b.type = 'button';
                        b.className = 'selpop-synlink';
                        b.textContent = t;
                        b.setAttribute('data-word', t);
                        b.title = 'Look up ' + t;
                        li.appendChild(b);
                    });
                    if (li.childNodes.length) sy.appendChild(li);
                };
                groups.slice(0, SELPOP_SENSES).forEach(addGroup);
                body.appendChild(sy);
                addSelPopMore(body, sy, groups.length - SELPOP_SENSES, 'sense', function () {
                    groups.slice(SELPOP_SENSES).forEach(addGroup);
                });
            } else if (installed) {
                // Only worth saying when there is a thesaurus to have looked in. With
                // nothing installed the dictionary hint above has already said so, and
                // repeating it under every word would be noise.
                const h = document.createElement('div');
                h.className = 'selpop-hint';
                h.textContent = 'No synonyms for this word.';
                body.appendChild(h);
            }

            // Always useful, dictionary or not: where else this word is in what you are
            // reading. In a novel that is often the question actually being asked.
            const n = occurrenceCount(word);
            if (n > 0) {
                const o = document.createElement('div');
                o.className = 'selpop-occ';
                o.textContent = n === 1
                    ? 'Appears once in this document.'
                    : 'Appears ' + n.toLocaleString() + ' times in this document.';
                body.appendChild(o);
            }

            body.hidden = false;
            const lookupBtn = document.getElementById('selPopLookup');
            if (lookupBtn) lookupBtn.classList.add('active');
            
            showSelPopKeepPosition();
        }

        /** Re-clamp after the body grows, without moving it away from the selection. */
        function showSelPopKeepPosition() {
            const pop = document.getElementById('selPop');
            if (!pop || pop.hidden) return;
            
            let hz = 1;
            if (typeof getComputedStyle !== 'undefined') {
                hz = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--host-zoom')) || 1;
            }
            const h = (pop.offsetHeight || 40) / hz;
            
            if (pop.style.bottom) {
                let b = parseFloat(pop.style.bottom) / hz || 0;
                if (window.innerHeight - b - h < 6) {
                    b = Math.max(4, window.innerHeight - h - 6);
                    pop.style.bottom = Math.round(b * hz) + 'px';
                }
            } else {
                let y = parseFloat(pop.style.top) / hz || 0;
                if (y + h > window.innerHeight - 6) {
                    y = Math.max(4, window.innerHeight - h - 6);
                    pop.style.top = Math.round(y * hz) + 'px';
                }
            }
        }

        function wireSelPop() {
            const pop = document.getElementById('selPop');
            if (!pop || pop.__tzWired) return;
            pop.__tzWired = true;
            
            // Anything that moves the document out from under it closes it.
            try {
                window.addEventListener('scroll', function(e) {
                    if (e.target && e.target.closest && e.target.closest('#selPop')) return;
                    // The sidebar scrolling moves nothing under it. Its Outline glides to the
                    // heading the selection is under, a scroll event every frame, and on a long
                    // document the bar was closed 1 ms after it opened, every time the Outline
                    // had to move (2026-12-06).
                    if (e.target && e.target.closest && e.target.closest('#sidebar')) return;
                    hideSelPop();
                }, { passive: true, capture: true });
                
                // When the dictionary is conceptually "in focus", hijack document scrolling 
                // (mouse wheel and keyboard arrows) and route it into the dictionary body.
                window.addEventListener('wheel', function(e) {
                    const body = document.getElementById('selPopBody');
                    if (!pop.hidden && body && !body.hidden) {
                        if (e.target && e.target.closest && e.target.closest('#selPopBody')) return;
                        body.scrollTop += e.deltaY;
                        e.preventDefault();
                        e.stopImmediatePropagation();
                    }
                }, { passive: false, capture: true });
                
                window.addEventListener('keydown', function(e) {
                    const body = document.getElementById('selPopBody');
                    if (!pop.hidden && body && !body.hidden) {
                        if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(e.key)) {
                            let amt = (e.key === 'PageDown' || e.key === 'PageUp') ? body.clientHeight * 0.8 : 40;
                            if (e.key === 'ArrowUp' || e.key === 'PageUp') amt = -amt;
                            body.scrollTop += amt;
                            e.preventDefault();
                            e.stopImmediatePropagation();
                        }
                    }
                }, { capture: true });
            } catch (eS) {}

            // mousedown/preventDefault throughout: the popover taking focus would collapse
            // the selection its buttons are about, which is the same trap the Marks pane
            // button fell into.
            pop.addEventListener('mousedown', function (e) { e.preventDefault(); });

            const mark = document.getElementById('selPopMark');
            if (mark) mark.addEventListener('click', function () {
                let made = false;
                try { made = !!annotateSelection(); } catch (e) {}
                hideSelPop();
                // Show the reader where the highlight went. A highlight is a faint wash
                // on text you are already looking at, so on its own the button gave no
                // evidence it had done anything -- and the list it joined was behind a
                // collapsed sidebar and an unselected tab. Same move Find in document
                // makes below, and through the same command the menu and Ctrl+Shift+P
                // use, so there is one implementation of "open the Marks pane".
                //
                // Only when a highlight was actually made: annotateSelection() returns
                // false when there is no range to mark, and opening a pane to show a
                // thing that does not exist is worse than doing nothing.
                if (made) {
                    try { handleCommand('show_marks'); } catch (e2) {}
                }
            });
            const searchWebBtn = document.getElementById('selPopSearchWeb');
            if (searchWebBtn) {
                searchWebBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
                searchWebBtn.addEventListener('click', function () {
                    const q = currentSelectionText().trim();
                    hideSelPop();
                    if (!q) return;
                    try { postMsg('cmd:search_web:' + q); } catch (e) {}
                });
            }

            const lookupBtn = document.getElementById('selPopLookup');
            if (lookupBtn) lookupBtn.addEventListener('click', function () {
                if (!_selPopWord) return;
                const body = document.getElementById('selPopBody');
                if (body && !body.hidden) {
                    body.hidden = true;
                    lookupBtn.classList.remove('active');
                    showSelPopKeepPosition();
                    return;
                }
                try { postMsg('define:' + _selPopWord); } catch (e) {}
            });

            const find = document.getElementById('selPopFind');
            if (find) find.addEventListener('click', function () {
                // Not window.getSelection(): in Source the selection lives on the
                // textarea and the DOM reports nothing.
                const q = currentSelectionText().trim();
                hideSelPop();
                if (!q) return;
                try {
                    const sb = document.getElementById('sidebar');
                    if (sb) sb.classList.remove('collapsed');
                    postMsg('sidebar_state:1');
                    if (typeof switchTab === 'function') switchTab('search');
                    const input = document.getElementById('sidebarSearchInput');
                    if (input) {
                        input.value = q;
                        input.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                } catch (e) {}
            });
            // Following a synonym, and walking back out again. Delegated to the body
            // because it is rebuilt on every lookup, and mousedown-prevented for the same
            // reason the buttons above are: taking focus would collapse the selection the
            // popover is anchored to and close it mid-walk.
            const body = document.getElementById('selPopBody');
            if (body && !body.__tzWired) {
                body.__tzWired = true;
                body.addEventListener('mousedown', function (e) { e.preventDefault(); });
                body.addEventListener('click', function (e) {
                    const t = e.target;
                    if (!t || !t.getAttribute) return;
                    if (t.getAttribute('data-back')) {
                        const prev = _lookupTrail.pop();
                        if (!prev) return;
                        _selPopWord = prev;
                        try { postMsg('define:' + prev); } catch (err) {}
                        return;
                    }
                    const w = t.getAttribute('data-word');
                    if (!w) return;
                    if (_selPopWord && _selPopWord !== w) _lookupTrail.push(_selPopWord);
                    _selPopWord = w;
                    try { postMsg('define:' + w); } catch (err) {}
                });
            }

            document.addEventListener('keydown', function (e) {
                if (e.key === 'Escape' && !pop.hidden) hideSelPop();
            }, true);
            document.addEventListener('mousedown', function (e) {
                if (pop.hidden) return;
                if (e.target && e.target.closest && e.target.closest('#selPop')) return;
                hideSelPop();
            }, true);
        }

        /* ---- Spelling (the Windows checker via the host) ------------------------
           dictionary.tsv is definitions, not a spell list. The host's checker decides; the
           page asks about the text on screen and draws the answers -- Preview here, Source
           in 01a-source.js, both through spellCheckTexts().

           Answers are remembered per word, and put together per paragraph (Preview) or
           line (Source), keyed by the text itself: scrolling back, switching tabs or
           modes costs a repaint, and a pause in typing sends at most the words it added.

           Suggestions are not part of a check. The host works them out for one word when
           the reader selects it (spell_suggest:): doing it for every misspelling on screen
           took seconds on a page of unknown words, on the window's own thread.

           The host is asked about WORDS, not paragraphs. Its checker costs about 4-5 ms a
           character whatever shape the text is in (measured 2026-09-29: 500 characters
           2.6 s, 3,000 12 s, 7,500 35 s; cutting a paragraph into pieces saved nothing),
           so the only saving is sending less text. A paragraph's unique words were a
           third of its length, and a word seen once is never sent again -- so an edit
           asks about the word typed, not the paragraph around it, and the second page of a
           document mostly answers from memory. */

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
                if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub')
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
            const rect = (typeof mainContainer !== 'undefined' && mainContainer)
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
                && !(typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub');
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
            if (state.mode === 'source' && sourceEditor) {
                const a = sourceEditor.selectionStart, b = sourceEditor.selectionEnd;
                if (b > a && sameWord(sourceEditor.value.slice(a, b))) {
                    const v = sourceEditor.value;
                    const selected = v.slice(a, b);
                    const tw = selected.match(/(\s+)$/);
                    const put = tw ? replacement + tw[1] : replacement;
                    sourceEditor.value = v.slice(0, a) + put + v.slice(b);
                    sourceEditor.selectionStart = sourceEditor.selectionEnd = a + put.length;
                    sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
                }
                scheduleSpellCheck();
                return;
            }
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || !sel.rangeCount) return;
            const selText = sel.toString() || '';
            if (!sameWord(selText)) return;
            try {
                if (typeof HistoryManager !== 'undefined') HistoryManager.beginEdit();
                const range = sel.getRangeAt(0);
                // Chromium's double-click word selection often grabs the trailing
                // space: "tre " instead of "tre". deleteContents would eat it, so
                // "tree" lands right against the next word → "treetree". Keep
                // whatever whitespace the browser included beyond the word itself.
                const trailingWs = selText.match(/(\s+)$/);
                if (trailingWs) replacement = replacement + trailingWs[1];
                range.deleteContents();
                range.insertNode(document.createTextNode(replacement));
                sel.removeAllRanges();
                const blk = getAncestorBlock(range.startContainer);
                if (blk && typeof markBlockEdited === 'function') markBlockEdited(blk);
                if (typeof flushActiveBlockToRaw === 'function') flushActiveBlockToRaw();
                if (typeof HistoryManager !== 'undefined') HistoryManager.commitEdit();
            } catch (e) {
                try { document.execCommand('insertText', false, replacement); } catch (e2) {}
            }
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
                          clean(m.note)].join(MARK_FS));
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
                out.push(rec);
            }
            return out;
        }

        function normalizeSearchHistory(list) {
            const out = [];
            const seen = Object.create(null);
            if (!Array.isArray(list)) return out;
            for (let i = 0; i < list.length; i++) {
                const q = String(list[i] == null ? '' : list[i]).trim();
                if (!q || seen[q]) continue;
                seen[q] = true;
                out.push(q);
                if (out.length >= SEARCH_HISTORY_MAX) break;
            }
            return out;
        }

        function setSearchHistory(list) {
            _searchHistory = normalizeSearchHistory(list);
            try { renderSearchHistoryMenu(); } catch (eR) {}
            try { syncSearchHistoryButton(); } catch (eB) {}
        }

        function removeSearchHistoryItem(q) {
            q = String(q == null ? '' : q);
            setSearchHistory(_searchHistory.filter(function (x) { return x !== q; }));
            scheduleSavePreferences();
        }

        function clearSearchHistoryOnly() {
            setSearchHistory([]);
            _lastSearchQuery = '';
            try {
                const input = document.getElementById('sidebarSearchInput');
                if (input) input.value = '';
            } catch (eI) {}
            scheduleSavePreferences();
        }

        /** Record a committed search (Enter / history pick). Live typing does not count. */
        function rememberSearchQuery(q) {
            q = String(q == null ? '' : q).trim();
            if (!q) return;
            _lastSearchQuery = q;
            const next = [q].concat(_searchHistory.filter(function (x) { return x !== q; }));
            setSearchHistory(next);
            scheduleSavePreferences();
        }

        function rememberLastSearchText(q) {
            _lastSearchQuery = String(q == null ? '' : q);
            if (!_lastSearchQuery) savePreferences(true);
            else scheduleSavePreferences();
        }

        function currentReadingBlockIndex() {
            try {
                if (typeof _readingAnchor === 'number' && _readingAnchor >= 0) return _readingAnchor;
                if (typeof topLeftModelIndexTwoCol === 'function') {
                    const t = topLeftModelIndexTwoCol();
                    if (t >= 0) return t;
                }
            } catch (e) {}
            return 0;
        }

        /** Jump to a model block using the layout's own navigation path. */
        /**
         * After a jump in Pages (the outline, a mark, Return from Jump, a #link): the caret goes
         * to the start of the line jumped to, as it does in scrolling Preview. It stayed in the
         * outline, so typing did nothing, or went to the top of a page out of sight (0.33.6).
         */
        function caretToJumpTarget(bi) {
            if (state.mode === 'source' || !editor || !editor.isContentEditable) return;
            try {
                // Its range now, not on the next frame, so a letter typed at once lands there.
                if (pageWindowingActive()) {
                    PageChunks.ensure(DocumentModel.blocks.length);
                    const want = PageChunks.chunkOfBlock(bi);
                    if (want !== PageChunks.mounted) mountPageChunk(want);
                }
                const el = elementForModelIndex(bi);
                if (!el || !editor.contains(el)) return;
                focusEditorNoScroll();
                setCaretAtOffset(el, 0);
                updateActiveBlock();
                rememberEditorCaret();
            } catch (eC) {}
        }

        function goToReadingBlock(bi) {
            bi = bi | 0;
            if (bi < 0) return false;
            if (pdfMarks()) return window.tzPdfGotoBlock(bi);
            try {
                if (typeof DocumentModel !== 'undefined' && DocumentModel.blocks
                    && bi >= DocumentModel.blocks.length) {
                    bi = Math.max(0, DocumentModel.blocks.length - 1);
                }
            } catch (eB) {}
            try {
                if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub'
                    && typeof goToModelBlock === 'function') {
                    goToModelBlock(bi);
                } else if (typeof isPaginatedLayout === 'function' && isPaginatedLayout()
                    && typeof goToPageHoldingBlock === 'function') {
                    goToPageHoldingBlock(bi);
                } else if (typeof modelBlockStartLine === 'function'
                    && typeof restoreStickyDocumentLine === 'function') {
                    restoreStickyDocumentLine(modelBlockStartLine(bi));
                } else if (typeof goToModelBlock === 'function') {
                    goToModelBlock(bi);
                } else return false;
                if (typeof _readingAnchor !== 'undefined') _readingAnchor = bi;
                try { if (typeof postChapterLabel === 'function') postChapterLabel(); } catch (eC) {}
                // Preview: put caret/focus back in the document so typing works after a
                // Marks-list click (focus was on the sidebar).
                try {
                    if (state.mode === 'wysiwyg' && editor
                        && !(typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub')) {
                        if (typeof setEditorEditable === 'function') setEditorEditable(true);
                        editor.focus({ preventScroll: true });
                        if (isPaginatedLayout()) caretToJumpTarget(bi);
                    }
                } catch (eF) {}
                return true;
            } catch (eG) {
                return false;
            }
        }

        function captureReturnJump() {
            const bi = pdfMarks() ? window.tzPdfReadStart(true) : currentReadingBlockIndex();
            if (bi >= 0) _returnJumpBlock = bi;
        }

        function canReturnFromJump() { return _returnJumpBlock >= 0; }

        function returnFromJump() {
            if (!canReturnFromJump()) return;
            const bi = _returnJumpBlock;
            _returnJumpBlock = -1;
            goToReadingBlock(bi);
        }

        function syncSearchHistoryButton() {
            const btn = document.getElementById('sidebarSearchHistoryBtn');
            if (!btn) return;
            btn.disabled = _searchHistory.length === 0;
            btn.setAttribute('aria-expanded', _searchHistOpen ? 'true' : 'false');
        }

        function closeSearchHistoryMenu() {
            const menu = document.getElementById('sidebarSearchHistoryMenu');
            if (menu) menu.hidden = true;
            _searchHistOpen = false;
            _searchHistHighlight = -1;
            syncSearchHistoryButton();
        }

        function renderSearchHistoryMenu() {
            const menu = document.getElementById('sidebarSearchHistoryMenu');
            if (!menu) return;
            menu.innerHTML = '';
            if (!_searchHistory.length) {
                const empty = document.createElement('div');
                empty.className = 'sidebar-search-hist-empty';
                empty.textContent = 'No recent searches';
                menu.appendChild(empty);
                return;
            }
            for (let i = 0; i < _searchHistory.length; i++) {
                const q = _searchHistory[i];
                const row = document.createElement('div');
                row.className = 'sidebar-search-hist-row';
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'sidebar-search-hist-item';
                item.setAttribute('role', 'option');
                item.setAttribute('aria-selected', i === _searchHistHighlight ? 'true' : 'false');
                item.textContent = q;
                item.title = q;
                item.addEventListener('mousedown', function (e) {
                    // mousedown so the input does not steal focus and close first.
                    e.preventDefault();
                    pickSearchHistoryItem(q);
                });
                const rm = document.createElement('button');
                rm.type = 'button';
                rm.className = 'sidebar-search-hist-remove';
                rm.title = 'Remove from recent searches';
                rm.setAttribute('aria-label', 'Remove ' + q);
                rm.textContent = '\u00D7';
                rm.addEventListener('mousedown', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    removeSearchHistoryItem(q);
                    if (_searchHistory.length) openSearchHistoryMenu();
                    else closeSearchHistoryMenu();
                });
                row.appendChild(item);
                row.appendChild(rm);
                menu.appendChild(row);
            }
            const clearRow = document.createElement('button');
            clearRow.type = 'button';
            clearRow.className = 'sidebar-search-hist-clear';
            clearRow.textContent = 'Clear recent searches';
            clearRow.addEventListener('mousedown', function (e) {
                e.preventDefault();
                e.stopPropagation();
                clearSearchHistoryOnly();
                closeSearchHistoryMenu();
            });
            menu.appendChild(clearRow);
        }

        function openSearchHistoryMenu() {
            if (!_searchHistory.length) return;
            renderSearchHistoryMenu();
            const menu = document.getElementById('sidebarSearchHistoryMenu');
            if (!menu) return;
            menu.hidden = false;
            _searchHistOpen = true;
            _searchHistHighlight = -1;
            syncSearchHistoryButton();
        }

        function toggleSearchHistoryMenu() {
            if (_searchHistOpen) closeSearchHistoryMenu();
            else openSearchHistoryMenu();
        }

        function pickSearchHistoryItem(q) {
            const input = document.getElementById('sidebarSearchInput');
            closeSearchHistoryMenu();
            if (!input) return;
            input.value = q;
            rememberSearchQuery(q);
            if (_sidebarSearchDebounce) { clearTimeout(_sidebarSearchDebounce); _sidebarSearchDebounce = null; }
            try { if (typeof captureReturnJump === 'function') captureReturnJump(); } catch (eRj) {}
            runFind(q, false, { navigate: true });
            updateSidebarSearchCount();
            focusSearchResults();
        }

        function moveSearchHistoryHighlight(delta) {
            if (!_searchHistOpen || !_searchHistory.length) return;
            const n = _searchHistory.length;
            if (_searchHistHighlight < 0) _searchHistHighlight = delta > 0 ? 0 : n - 1;
            else _searchHistHighlight = (_searchHistHighlight + delta + n) % n;
            renderSearchHistoryMenu();
            const menu = document.getElementById('sidebarSearchHistoryMenu');
            if (!menu) return;
            const el = menu.querySelectorAll('.sidebar-search-hist-item')[_searchHistHighlight];
            if (el && el.scrollIntoView) try { el.scrollIntoView({ block: 'nearest' }); } catch (eS) {}
        }

        /**
         * Stop searching: empty the field, drop the matches and the highlights.
         *
         * Extracted so the Escape key and the clear button are one implementation rather
         * than two that have to be kept in agreement -- a control that says it does what
         * a key does, and then does something slightly different, is the shape of defect
         * this file has the most comments about.
         *
         * Note what it does NOT do: close the pane. The pane and the search are separate,
         * closing the pane has never stopped the search, and that is deliberate.
         */
        function clearSidebarSearch() {
            const input = document.getElementById('sidebarSearchInput');
            const findIn = document.getElementById('findInput');
            try { cancelSidebarSearchIdle(); } catch (eC) {}
            try { closeSearchHistoryMenu(); } catch (eM) {}
            if (input) input.value = '';
            // The Find bar shares findState. Leaving its field filled brings the
            // same search back on the next document change.
            if (findIn) findIn.value = '';
            try { rememberLastSearchText(''); } catch (eR) {}
            try { runFind('', false, { navigate: false }); } catch (eF) {}
            try { updateSidebarSearchCount(); } catch (eU) {}
            try { updateSearchSidebar(); } catch (eS) {}
            if (typeof commitSearchFocus === 'function') commitSearchFocus();
        }

        /**
         * Document changed (tab switch / open / new): search *history* stays global, but
         * match lists and highlights are for the previous document and must not linger.
         * Keep the query string if any; re-run against the document now on screen so
         * counts and results are true for this tab (or empty when nothing matches).
         */
        function invalidateSearchForDocumentChange() {
            try {
                clearFindHighlights();
                const side = document.getElementById('sidebarSearchInput');
                const findIn = document.getElementById('findInput');
                const sideQ = side ? String(side.value || '').trim() : '';
                const barQ = findIn ? String(findIn.value || '').trim() : '';
                const q = sideQ || barQ || '';
                if (q) {
                    // Prefer the sidebar field as the live query when both differ.
                    if (side && !sideQ && barQ) side.value = barQ;
                    runFind(q, true, { navigate: false });
                    // Point 1/N at the match nearest the reading position (sticky), not
                    // always match 0 at the top of the document.
                    try {
                        if (typeof syncSearchIndexToLocation === 'function'
                            && !window.__tzExternalSearchActive) {
                            syncSearchIndexToLocation();
                        }
                    } catch (eSync) {}
                } else {
                    findState.query = '';
                    findState.matches = [];
                    findState.ranges = [];
                    findState.currentRange = -1;
                    findState.index = -1;
                    runFind('', false, { navigate: false });
                }
                try { updateSidebarSearchCount(); } catch (eC) {}
                try { updateFindCount(); } catch (eF) {}
                try { updateSearchSidebar(); } catch (eS) {}
            } catch (e) {}
        }

        function wireSidebarSearch() {
            const input = document.getElementById('sidebarSearchInput');
            if (!input || input.__tzWired) return;
            input.__tzWired = true;
            input.addEventListener('focus', function() { try { hideSelPop(); } catch(e){} });
            input.addEventListener('mousedown', function() { try { hideSelPop(); } catch(e){} });
            wireSearchOptionButtons();
            syncSearchHistoryButton();

            const clearBtn = document.getElementById('sidebarSearchClearBtn');
            if (clearBtn && !clearBtn.__tzWired) {
                clearBtn.__tzWired = true;
                // mousedown/preventDefault so pressing it does not blur the field first --
                // the same trap the history button and the selection popover both hit.
                clearBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
                clearBtn.addEventListener('click', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    clearSidebarSearch();
                    // Leave the caret where a new query would go. Clearing is nearly always
                    // the first half of searching for something else.
                    try { input.focus({ preventScroll: true }); } catch (eF) {}
                });
            }

            const histBtn = document.getElementById('sidebarSearchHistoryBtn');
            if (histBtn && !histBtn.__tzWired) {
                histBtn.__tzWired = true;
                histBtn.addEventListener('mousedown', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    toggleSearchHistoryMenu();
                });
            }

            // Click outside closes the recent-query menu.
            if (!document.__tzSearchHistDocWired) {
                document.__tzSearchHistDocWired = true;
                document.addEventListener('mousedown', function (e) {
                    if (!_searchHistOpen) return;
                    const combo = document.querySelector('.sidebar-search-combo');
                    if (combo && combo.contains(e.target)) return;
                    closeSearchHistoryMenu();
                }, true);
            }

            input.addEventListener('focus', () => {
                armSidebarSearchIdle();
            });

            input.addEventListener('input', () => {
                if (_searchHistOpen) closeSearchHistoryMenu();
                if (_sidebarSearchDebounce) clearTimeout(_sidebarSearchDebounce);
                
                if (!input.value) {
                    _sidebarSearchDebounce = null;
                    rememberLastSearchText('');
                    runFind('', false, { navigate: false });
                    if (typeof syncSearchIndexToLocation === 'function') {
                        try { syncSearchIndexToLocation(); } catch (eSync) {}
                    }
                    updateSidebarSearchCount();
                    updateSearchSidebar();
                    armSidebarSearchIdle();
                    return;
                }
                
                _sidebarSearchDebounce = setTimeout(() => {
                    _sidebarSearchDebounce = null;
                    rememberLastSearchText(input.value);
                    runFind(input.value, false, { navigate: false });
                    if (typeof syncSearchIndexToLocation === 'function') {
                        try { syncSearchIndexToLocation(); } catch (eSync) {}
                    }
                    updateSidebarSearchCount();
                    updateSearchSidebar();
                }, SIDEBAR_SEARCH_DEBOUNCE_MS);
                armSidebarSearchIdle();
            });

            input.addEventListener('keydown', (e) => {
                // The editor's global shortcut handlers must not see ordinary typing here.
                e.stopPropagation();
                if (_searchHistOpen) {
                    if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        moveSearchHistoryHighlight(+1);
                        return;
                    }
                    if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        moveSearchHistoryHighlight(-1);
                        return;
                    }
                    if (e.key === 'Enter' && _searchHistHighlight >= 0) {
                        e.preventDefault();
                        pickSearchHistoryItem(_searchHistory[_searchHistHighlight]);
                        return;
                    }
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        closeSearchHistoryMenu();
                        return;
                    }
                }
                if (e.key === 'Enter' || (e.key === 'ArrowDown' && !e.altKey && !e.ctrlKey && !e.metaKey)) {
                    e.preventDefault();
                    cancelSidebarSearchIdle();
                    
                    if (e.key === 'ArrowDown' && !String(input.value || '').trim() && _searchHistory.length) {
                        openSearchHistoryMenu();
                        moveSearchHistoryHighlight(+1);
                        return;
                    }
                    
                    closeSearchHistoryMenu();
                    if (_sidebarSearchDebounce) { clearTimeout(_sidebarSearchDebounce); _sidebarSearchDebounce = null; }
                    rememberSearchQuery(input.value);
                    try { if (typeof captureReturnJump === 'function') captureReturnJump(); } catch (eRj) {}
                    
                    runFind(input.value, false, { navigate: false });
                    if (typeof syncSearchIndexToLocation === 'function') syncSearchIndexToLocation();
                    if (findState.matches && findState.matches.length > 0 && typeof findJumpTo === 'function') {
                        findJumpTo(findState.index);
                    } else {
                        updateSidebarSearchCount();
                    }
                    focusSearchResults();
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    clearSidebarSearch();
                }
            });

            // Typing again after focus moved away should not fight the idle timer.
            input.addEventListener('blur', function () {
                cancelSidebarSearchIdle();
                // Delay close so a mousedown on a history item still fires first.
                setTimeout(function () {
                    if (_searchHistOpen && document.activeElement !== input
                        && document.activeElement !== histBtn) {
                        const menu = document.getElementById('sidebarSearchHistoryMenu');
                        if (menu && menu.contains(document.activeElement)) return;
                        closeSearchHistoryMenu();
                    }
                }, 120);
            });
        }

        /**
         * Keyboard navigation for the search results list.
         *
         * With focus anywhere inside the results, , and . step prev/next through matches,
         * as do < and > (the same physical keys with Shift, so it works whether or not the
         * user is holding it). Arrow keys and Enter are supported too, since a focused
         * listbox is expected to answer them.
         *
         * findStep() already moves findState.index, highlights, scrolls the match into
         * view and re-renders this list with the new .active item, so this only routes.
         */
        function wireSearchResultKeys() {
            const list = document.getElementById('search-results-list');
            if (!list || list.__tzKeysWired) return;
            list.__tzKeysWired = true;

            // Reaching the end of the list pulls in the next chunk. The sidebar content is
            // the scroller, not the list itself.
            const scroller = list.closest('.sidebar-content');
            if (scroller && !scroller.__tzMoreWired) {
                scroller.__tzMoreWired = true;
                scroller.addEventListener('scroll', function () {
                    if (!findState.matches || !findState.matches.length) return;
                    if (_searchRenderLimit >= findState.matches.length) return;
                    const nearEnd = scroller.scrollTop + scroller.clientHeight
                        >= scroller.scrollHeight - 60;
                    if (nearEnd) window.searchShowMore();
                }, { passive: true });
            }
            list.addEventListener('keydown', (e) => {
                if (e.ctrlKey || e.metaKey || e.altKey) return;
                if (typeof isPaginatedLayout === 'function' && isPaginatedLayout() && typeof PageMap !== 'undefined' && PageMap.step) {
                    if (e.key === 'PageDown' || e.key === 'ArrowRight') {
                        e.preventDefault(); e.stopPropagation(); PageMap.step(1); return;
                    }
                    if (e.key === 'PageUp' || e.key === 'ArrowLeft') {
                        e.preventDefault(); e.stopPropagation(); PageMap.step(-1); return;
                    }
                }
                let dir = 0;
                if (e.key === 'ArrowUp') dir = -1;
                else if (e.key === 'ArrowDown') dir = 1;
                else if (e.key === 'Enter') {
                    // Re-reveal the current match without moving, so Enter confirms.
                    if (findState.matches.length) window.findJumpTo(findState.index);
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                else if (e.key === 'Escape') {
                    cancelSidebarSearchIdle();
                    const input = document.getElementById('sidebarSearchInput');
                    if (input) input.value = '';
                    rememberLastSearchText('');
                    runFind('', false, { navigate: false });
                    updateSidebarSearchCount();
                    updateSearchSidebar();
                    if (typeof commitSearchFocus === 'function') commitSearchFocus();
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                else if (e.key.length === 1) {
                    // Any other printable key means the user wants to type a new query;
                    // send it to the search box rather than dropping it on the floor.
                    const input = document.getElementById('sidebarSearchInput');
                    if (input) {
                        focusSidebarSearchInput(false);
                        input.value = e.key;
                        runFind(input.value, false, { navigate: false });
                        updateSidebarSearchCount();
                        armSidebarSearchIdle();
                        e.preventDefault();
                        e.stopPropagation();
                    }
                    return;
                }
                if (!dir) return;
                e.preventDefault();
                e.stopPropagation();
                if (!findState.matches.length) return;
                findStep(dir);
                updateSidebarSearchCount();
                // findStep moves focus to the match in the document; keep it here so a
                // run of , or . keeps stepping instead of typing into the editor.
                try { list.focus({ preventScroll: true }); } catch (err) { list.focus(); }
            });
        }

        /**
         * --- Two-column paging geometry ---
         *
         * A "page" is one screenful: both visible columns plus the gap after them, which is
         * exactly how far scrollLeft moves to turn a page.
         *
         * These read the layout Chromium produced rather than trying to predict it. The
         * previous version walked the blocks accumulating offsetHeight and incremented a
         * column counter whenever the running total passed the column height, then derived
         * the page from that. It is a reimplementation of the browser's column breaker, and
         * it disagreed with the real thing as soon as margin collapsing, blockquote spacing
         * or a heading's break behaviour came into play. The error accumulated over the
         * document, so paging away and back landed pages earlier than it started -- exactly
         * what "go to pages 5 and 6, switch to 1-Col, switch back, arrive at 3 and 4" is.
         *
         * The single-column path never had this problem because it always used real rects.
         *
         * Safe to measure because virtualisation is off in 2-column mode
         * (DocumentModel.shouldVirtualize returns false for .two-col-layout), so every
         * block is mounted and has a real position in the column flow.
         */
        /**
         * Is the document laid out as pages right now?
         *
         * This, not .two-col-layout, is what the paging machinery keys off. Both 1- and
         * 2-column pagination are the same CSS multi-column layout scrolled horizontally;
         * the column count only decides how much fits on a page.
         */
        function isPaginatedLayout() {
            return !!(editor && editor.classList.contains('page-mode'));
        }

        /**
         * PageMap counts *spreads* (one horizontal step = one screenful). In 2-column
         * mode a spread is two leaf pages under the columns. Leaf numbers are display
         * only — never seek, mount, or store them. All * 2 / + 1 arithmetic lives here.
         *
         * @param {number} spread0 0-based spread index from PageMap.current()
         * @param {number} spreadCount total spreads from PageMap.count()
         * @param {boolean} twoCol
         * @returns {{ twoCol:boolean, left:number, right:number, totalLeaves:number,
         *            bubble:string, spread0:number, spreadCount:number }}
         */
        /**
         * Is the page total still part guess?
         *
         * True while page windowing has ranges it has never laid out. Only the ranges the
         * reader has actually visited are measured; the rest are inferred from pages-per-
         * block, and that figure is refined every time another range is measured. So the
         * total is an estimate that improves, and saying so is the difference between an
         * error bar and a lie.
         */
        function pageTotalIsApproximate() {
            try {
                if (!pageWindowingActive()) return false;
                if (typeof PageChunks === 'undefined') return false;
                return !PageChunks.allMeasured();
            } catch (e) { return false; }
        }

        /**
         * Where the reader is in a book, in the book's own terms: the unit (chapter, or named
         * front/back matter) the page belongs to, and its page within that unit -- counted from
         * the layout on screen, never estimated (Ed, 2026-10-01). In 2-Col it describes the
         * right-hand page, which is where the label sits. Null when this is not a book or the
         * layout cannot be measured yet.
         *
         * Exact because a unit is always laid out whole: ranges are cut on unit boundaries
         * (PageChunks.setBounds) and every unit starts a page (data-unit-start).
         */
        function bookPagePosition() {
            try {
                if (typeof _bookUnits === 'undefined' || !_bookUnits || !_bookUnits.length) return null;
                if (!editor || !DocumentModel || DocumentModel.kind !== 'epub' || !DocumentModel.blocks) return null;
                const n = DocumentModel.blocks.length;
                const twoCol = editor.classList.contains('two-col-layout');
                const stride = PageGeometry.stride();
                if (!(stride > 1)) return null;
                const pitch = twoCol ? stride / 2 : stride;
                let leaves;
                if (twoCol) {
                    leaves = Math.max(1, Math.round((editor.scrollWidth + getPageTwoColGap()) / pitch));
                    if (PageGeometry._spreadPad()) leaves = Math.max(1, leaves - 1);
                } else {
                    leaves = PageGeometry.localCount();
                }
                const spread = PageGeometry.localIndex();
                let leaf = twoCol ? spread * 2 + 1 : spread;
                if (leaf > leaves - 1) leaf = leaves - 1;

                let a = 0, b = n;
                if (pageWindowingActive() && PageChunks.mounted >= 0) {
                    a = PageChunks.firstBlockOfChunk(PageChunks.mounted);
                    b = PageChunks.endBlockOfChunk(PageChunks.mounted, n);
                }
                // Measured on every call, never cached: a text-size correction can move a
                // chapter by a page while the range keeps its width, and a cache keyed on the
                // width then labelled Chapter One's first page as the Prologue's last (Ed,
                // 2026-10-01, Nemesis Games). It is a few dozen rectangles from a settled layout.
                const list = [];
                {
                    const edRect = editor.getBoundingClientRect();
                    const sl = editor.scrollLeft || 0;
                    const leafOf = function (bi) {
                        for (let k = bi; k < Math.min(b, bi + 8); k++) {
                            const el = elementForModelIndex(k);
                            if (!el) continue;
                            const r = el.getBoundingClientRect();
                            if (!r || (r.width === 0 && r.height === 0)) continue;
                            return Math.max(0, Math.floor(((r.left - edRect.left) + sl + PAGE_EDGE_SLOP) / pitch));
                        }
                        return null;
                    };
                    for (let i = 0; i < _bookUnits.length; i++) {
                        const u = _bookUnits[i];
                        if (u.end <= a || u.start >= b) continue;
                        const lf = u.start <= a ? 0 : leafOf(u.start);
                        if (lf == null) continue;
                        if (list.length && lf <= list[list.length - 1].leaf) { list[list.length - 1] = { u: u, leaf: lf }; continue; }
                        list.push({ u: u, leaf: lf });
                    }
                }
                if (!list.length) return null;
                let k = 0;
                while (k + 1 < list.length && list[k + 1].leaf <= leaf) k++;
                const first = list[k].leaf;
                const next = (k + 1 < list.length) ? list[k + 1].leaf : leaves;
                return { label: list[k].u.label, title: list[k].u.title, page: leaf - first + 1,
                    pages: Math.max(1, next - first), unit: list[k].u,
                    atEnd: b >= n && leaf >= leaves - 1 };
            } catch (e) { return null; }
        }

        /** Progress to the status bar ("progress:24"), only when the percentage changes. */
        let _lastProgressPosted = -1;
        function postBookProgress() {
            const p = Math.max(0, Math.min(100, Math.round(bookProgress() * 100)));
            if (p === _lastProgressPosted) return;
            _lastProgressPosted = p;
            try { postMsg('progress:' + p); } catch (e) {}
        }

        /** Progress through a book, 0..1, by words before the page on screen. */
        function bookProgress() {
            try {
                const pos = bookPagePosition();
                if (pos && pos.atEnd) return 1;
                const bi = (typeof currentReadingBlock === 'function') ? currentReadingBlock() : -1;
                return bookProgressOfBlock(bi >= 0 ? bi : 0);
            } catch (e) { return 0; }
        }

        function pageDisplayFromSpread(spread0, spreadCount, twoCol) {
            const n = Math.max(1, spreadCount | 0);
            const s = Math.max(0, Math.min(spread0 | 0, n - 1));
            if (twoCol) {
                const totalLeaves = n * 2;
                const left = s * 2 + 1;
                const right = Math.min(left + 1, totalLeaves);
                return {
                    twoCol: true,
                    left: left,
                    right: right,
                    totalLeaves: totalLeaves,
                    bubble: left + '–' + right + ' / ' + totalLeaves,
                    spread0: s,
                    spreadCount: n
                };
            }
            return {
                twoCol: false,
                left: s + 1,
                right: s + 1,
                totalLeaves: n,
                bubble: (s + 1) + ' / ' + n,
                spread0: s,
                spreadCount: n
            };
        }

        /**
         * Page numbers in the bottom-right of each page, as a book has.
         *
         * Read straight from the page map, so they are a check on it rather than
         * decoration: if the numbering skips, repeats, or disagrees with what a page turn
         * does, the map is wrong and it shows immediately.
         *
         * A 2-column page is a spread, so it carries two numbers, one under each column.
         */
        // A picture that finishes loading changes the layout, and the label said what it was
        // before: American Gods opened on "Front Matter, Page 1 of 1" with three pages there,
        // until the next key (2026-11-22). Load events do not bubble: listen in the capture
        // phase, and redraw once per burst of pictures.
        let _pageLabelAfterPics = null;
        if (typeof editor !== 'undefined' && editor && !editor.__tzPicLabel) {
            editor.__tzPicLabel = true;
            const onPic = function (e) {
                if (!e.target || e.target.tagName !== 'IMG') return;
                if (_pageLabelAfterPics) return;
                _pageLabelAfterPics = setTimeout(function () {
                    _pageLabelAfterPics = null;
                    try { if (isPaginatedLayout()) updatePageIndicator(); } catch (eU) {}
                }, 150);
            };
            editor.addEventListener('load', onPic, true);
            editor.addEventListener('error', onPic, true);
        }

        function updatePageIndicator() {
            try { updatePageScrubber(); } catch (eS) {}
            const host = document.getElementById('page-indicator');
            if (!host) return;
            // Nothing for a PDF. The status bar says "Page X of Y", and the number here sat on
            // top of the page's own text at 100% zoom (Ed, 2026-10-01). Hidden rather than left
            // to the document behind it, which showed its own numbers over the PDF (2026-09-30).
            if (window.tzPdfActive) { host.style.display = 'none'; return; }
            // Shown wherever the document is actually paginated, not only in Reader.
            // Preview + Pagination is a real paginated view, and hiding the numbers there
            // meant the one mode being tested was the one with no way to see the page state.
            if (!isPaginatedLayout() || !PageMap.ensure()) {
                host.style.display = 'none';
                return;
            }
            // A book says where you are in its own terms: the place ("Chapter 2 of 38",
            // "Copyright", "Exultant • Chapter 1 of 59") under the left-hand page and the page
            // within it ("Page 2 of 15") under the right (split across the spread in 0.12.11).
            // Counted, not estimated (bookPagePosition).
            const bookPos = bookPagePosition();
            if (bookPos) {
                const two = editor.classList.contains('two-col-layout');
                host.style.display = 'flex';
                host.classList.toggle('two-up', two);
                host.classList.add('book-label');
                // A book's pictures load lazily, and one not loaded yet takes almost no room,
                // so the page total grows as they load (a scanned encyclopedia read "of 46" at
                // open and "of 430" near the end, 2026-11-22). While any is still loading the
                // total is marked as an estimate, as a document's is. Only pictures in this
                // section count: one before it moves the section's start and end alike.
                let picsLoading = false;
                try {
                    const u = bookPos.unit || {};
                    Array.prototype.some.call(editor.querySelectorAll('img'), function (im) {
                        if (im.complete && !im.hasAttribute('data-pending')) return false;
                        const blk = im.closest && im.closest('.block[data-model-index]');
                        const mi = blk ? +blk.getAttribute('data-model-index') : -1;
                        if (u.start != null && u.end != null && !(mi >= u.start && mi < u.end)) return false;
                        picsLoading = true;
                        return true;
                    });
                } catch (ePic) {}
                host.title = (bookPos.title || '') + (picsLoading
                    ? (bookPos.title ? ' — ' : '') + 'the page total is an estimate until the pictures have loaded' : '');
                host.removeAttribute('role');
                host.textContent = '';
                const sLeft = document.createElement('span');
                sLeft.className = 'page-num';
                sLeft.textContent = bookPos.label;
                host.appendChild(sLeft);
                
                const sRight = document.createElement('span');
                sRight.className = 'page-num';
                sRight.textContent = 'Page ' + bookPos.page + ' of ' + (picsLoading ? '~' : '') + bookPos.pages;
                host.appendChild(sRight);
                try { postBookProgress(); } catch (eBp) {}
                try { if (typeof postChapterLabel === 'function') postChapterLabel(); } catch (eCh0) {}
                return;
            }
            host.classList.remove('book-label');
            // count(), not pages.length. Under page windowing pages.length is the MOUNTED
            // range's page count while current() is the spread within the whole document.
            const twoCol = editor.classList.contains('two-col-layout');
            const d = pageDisplayFromSpread(PageMap.current(), PageMap.count(), twoCol);
            host.style.display = 'flex';
            host.classList.toggle('two-up', twoCol);
            // ~ while any range is still estimated. The page you are ON is always exact --
            // it is measured, you are looking at it -- so only the total carries the mark.
            const approx = pageTotalIsApproximate();
            host.title = approx
                ? 'Click to go to page — the total is an estimate until the whole document has been laid out'
                : 'Click to go to page';
            host.setAttribute('role', 'button');
            if (twoCol) {
                host.innerHTML =
                    '<span class="page-num">' + d.left + '</span>' +
                    '<span class="page-num">' + d.right + ' / '
                    + (approx ? '~' : '') + d.totalLeaves + '</span>';
            } else {
                host.innerHTML = '<span class="page-num">' + d.left + ' / '
                    + (approx ? '~' : '') + d.totalLeaves + '</span>';
            }
            if (!host.__tzGotoBound) {
                host.__tzGotoBound = true;
                host.addEventListener('click', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    openGoToPageDialog();
                });
            }
            try { if (typeof postChapterLabel === 'function') postChapterLabel(); } catch (eCh) {}
        }

        /**
         * Leaf page number → spread index (PageMap addresses spreads). In 2-column mode
         * the display shows two leaf numbers per spread; the user enters a leaf.
         */
        function openGoToPageDialog() {
            if (window.tzPdfActive && typeof window.tzPdfGotoPrompt === 'function') { window.tzPdfGotoPrompt(); return; }
            // A book has no whole-book page numbers to go to; the outline and scrubber move
            // through it instead.
            if (bookPagePosition()) return;
            if (!isPaginatedLayout() || !PageMap.ensure()) return;
            const twoCol = !!(editor && editor.classList.contains('two-col-layout'));
            const d = pageDisplayFromSpread(PageMap.current(), PageMap.count(), twoCol);
            openPageNumberDialog({
                total: d.totalLeaves, current: d.left, approx: pageTotalIsApproximate(),
                go: function (leaf) {
                    if (!isPaginatedLayout() || !PageMap.ensure()) return;
                    const clamped = Math.min(leaf, d.totalLeaves);
                    const spread0 = twoCol ? Math.floor((clamped - 1) / 2) : (clamped - 1);
                    try { if (typeof captureReturnJump === 'function') captureReturnJump(); } catch (eRj) {}
                    PageMap.goto(spread0);
                    // The last page, or past it, means the end. The total shown is an estimate
                    // until the last range is laid out, and going there corrects it: go again
                    // until the end stops moving (it landed short of the end, 2026-12-06).
                    if (leaf >= d.totalLeaves) {
                        for (let i = 0; i < 4 && PageMap.current() < PageMap.count() - 1; i++) PageMap.goto(PageMap.count() - 1);
                    }
                    try {
                        const t = topLeftModelIndexTwoCol();
                        if (t >= 0) _readingAnchor = t;
                    } catch (eA) {}
                    try { updatePageIndicator(); } catch (eI) {}
                    try { if (typeof postChapterLabel === 'function') postChapterLabel(); } catch (eC) {}
                    caretToTopOfPageInView();
                }
            });
        }

        /**
         * After Go to page, where you can type: the caret at the start of the first line on the
         * page in view, as Word's Go To puts it. It stayed where it was, pages away, so the
         * first letter typed turned the view back there and landed there (2026-12-06). The
         * first LINE in view, not the first block: a paragraph begun on the page before starts
         * off screen.
         */
        function caretToTopOfPageInView() {
            if (state.mode === 'source' || !editor || !editor.isContentEditable) return;
            try {
                const view = mainContainer.getBoundingClientRect();
                const ed = editor.getBoundingClientRect();
                const lo = Math.max(view.left, ed.left) - 1, hi = Math.min(view.right, ed.right) + 1;
                let best = null;
                for (const b of editor.querySelectorAll('.block')) {
                    for (const r of b.getClientRects()) {
                        if (r.width < 1 || r.height < 1 || r.left < lo || r.right > hi
                            || r.bottom < view.top || r.top > view.bottom) continue;
                        if (!best || r.left < best.r.left - 2 || (Math.abs(r.left - best.r.left) <= 2 && r.top < best.r.top)) best = { b, r };
                    }
                }
                if (!best) return;
                focusBlock(best.b);
                let range = document.caretRangeFromPoint
                    ? document.caretRangeFromPoint(best.r.left + 1, best.r.top + Math.min(4, best.r.height / 2)) : null;
                if (!range || !best.b.contains(range.startContainer)) {
                    range = document.createRange();
                    range.selectNodeContents(best.b);
                    range.collapse(true);
                }
                const s = window.getSelection();
                s.removeAllRanges();
                s.addRange(range);
                updateActiveBlock();
            } catch (eTop) {}
        }

        // --- Go to page dialog ---------------------------------------------------------
        // One panel for a document's pages and a PDF's (tzPdfGotoPrompt). Focus goes back
        // where it was before go() runs, as it did when this was window.prompt.
        let _gotoPageGo = null;
        function closeGoToPageModal() {
            const m = document.getElementById('gotoModal');
            if (!m || m.hidden) return;
            m.hidden = true;
            m.classList.remove('open');
            _gotoPageGo = null;
            try {
                if (window.tzPdfActive) return;
                returnFocusToText(m);
            } catch (e) {}
        }

        /** opts: { total, current, approx, go(page) }; page is 1-based and at least 1. */
        function openPageNumberDialog(opts) {
            const m = document.getElementById('gotoModal');
            const input = document.getElementById('gotoModalPage');
            if (!m || !input) return false;
            const label = document.getElementById('gotoModalRange');
            const note = document.getElementById('gotoModalNote');
            if (label) label.textContent = 'Page number (1\u2013' + (opts.approx ? '~' : '') + opts.total + ')';
            if (note) note.hidden = !opts.approx;
            input.max = String(opts.total);
            input.value = String(opts.current);
            _gotoPageGo = opts.go;
            try { hideSelPop(); } catch (e) {}
            try { hideLinkPop(); } catch (e2) {}
            m.hidden = false;
            m.classList.add('open');
            try { input.focus(); input.select(); } catch (e3) {}
            return true;
        }

        (function wireGoToPageModal() {
            const m = document.getElementById('gotoModal');
            if (!m || m.__tzWired) return;
            m.__tzWired = true;
            const commit = function () {
                const raw = (document.getElementById('gotoModalPage') || {}).value || '';
                const page = parseInt(String(raw).replace(/[^\d].*$/, '').trim(), 10);
                const go = _gotoPageGo;
                closeGoToPageModal();
                if (!go || !isFinite(page) || page < 1) return;
                try { go(page); } catch (e) {}
            };
            const ok = document.getElementById('gotoModalOk');
            const close = document.getElementById('gotoModalClose');
            const cancel = document.getElementById('gotoModalCancel');
            if (ok) ok.addEventListener('click', commit);
            if (close) close.addEventListener('click', closeGoToPageModal);
            if (cancel) cancel.addEventListener('click', closeGoToPageModal);
            m.addEventListener('click', function (e) { if (e.target === m) closeGoToPageModal(); });
            // Its own keys: Enter goes, Esc closes, and nothing reaches the page-turning and
            // editing handlers behind it.
            m.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeGoToPageModal(); }
                else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commit(); }
                else e.stopPropagation();
            });
        })();

        /**
         * Position in the whole book, in pages.
         *
         * The editor's own scrollbar spans the range currently laid out and nothing more --
         * about 28 pages of a 1400-page novel -- so dragging it could not reach either end.
         * This addresses pages, which is the coordinate the paginated model is built on and
         * the only one that describes the document however little of it is mounted.
         * PageMap.goto() already mounts the range a page falls in, so seeking anywhere is
         * the same operation as turning a page.
         */
        let _scrubDragging = false;

        function updatePageScrubber() {
            const host = document.getElementById('page-scrubber');
            const range = document.getElementById('page-scrubber-range');
            if (!host || !range) return;
            // A PDF in Pages mode gets the same scrubber, over its own pages (tzPdfPaging,
            // 10-pdf.js). It had a scroll bar there that did nothing useful and no way to
            // cross the document at a glance (Ed, 2026-09-30).
            if (window.tzPdfActive) {
                try { paintChapterMarks(); } catch (eCmP) {}   // hides the marks: a PDF has none
                const p = (typeof window.tzPdfPaging === 'function') ? window.tzPdfPaging() : null;
                if (!p) { host.style.display = 'none'; return; }
                host.style.display = 'block';
                if (_scrubDragging) return;
                range.max = String(Math.max(0, p.pages - 1));
                range.value = String(Math.max(0, Math.min(p.page - 1, p.pages - 1)));
                return;
            }
            if (!isPaginatedLayout() || !PageMap.ensure()) {
                host.style.display = 'none';
                return;
            }
            host.style.display = 'block';
            // While a drag is in flight the thumb belongs to the reader: writing a position
            // into it from the view they have not arrived at yet fights their hand.
            if (_scrubDragging) return;
            // A book: the track is the whole text, in thousandths, by words read.
            if (scrubberIsBookProgress()) {
                range.max = '1000';
                range.value = String(Math.round(bookProgress() * 1000));
                try { paintChapterMarks(); } catch (eCm) {}
                try { schedulePaintScrubberTicks(); } catch (eTk0) {}
                return;
            }
            try { paintChapterMarks(); } catch (eCm0) {}
            const total = Math.max(1, PageMap.count());
            range.max = String(total - 1);
            range.value = String(Math.max(0, Math.min(PageMap.current(), total - 1)));
            try { schedulePaintScrubberTicks(); } catch (eTk) {}
        }

        /**
         * Where each chapter starts, along the scrubber -- and in an omnibus, where each novel
         * starts, taller; in a paginated document, its sections and subsections by heading (Ed,
         * 2026-10-01). Drawn on a canvas behind the track at the same coordinate the thumb uses
         * (text position for a book, page for a document), so a mark is where dragging to it
         * lands. Hundreds of marks as CSS gradients (how bookmark ticks are drawn) would restyle
         * on every turn; this redraws only when the width, theme, document or page total changes.
         */
        let _chapterMarksKey = '';
        function paintChapterMarks() {
            const host = document.getElementById('page-scrubber');
            const range = document.getElementById('page-scrubber-range');
            if (!host || !range) return;
            let cv = document.getElementById('page-scrubber-marks');
            const book = scrubberIsBookProgress();
            const doc = !book && !window.tzPdfActive && typeof DocumentModel !== 'undefined' && DocumentModel
                && DocumentModel.kind !== 'epub' && DocumentModel.blocks && isPaginatedLayout();
            if (!book && !doc) {
                if (cv) cv.style.display = 'none';
                _chapterMarksKey = '';
                return;
            }
            if (!cv) {
                cv = document.createElement('canvas');
                cv.id = 'page-scrubber-marks';
                cv.setAttribute('aria-hidden', 'true');
                host.insertBefore(cv, range);
            }
            cv.style.display = 'block';
            const w = range.clientWidth, h = range.clientHeight || 14;
            const tx = getComputedStyle(document.documentElement).getPropertyValue('--tx').trim() || '#888888';
            const dpr = window.devicePixelRatio || 1;
            // A document's thumb moves by page, and its page total is part estimate until every
            // range has been laid out, so the total is in the key: marks follow it as it settles.
            const pages = doc ? Math.max(1, PageMap.count()) : 0;
            const key = (book ? 'b' : 'd') + '|' + w + 'x' + h + '|' + dpr + '|' + tx + '|' + (book ? _bookUnits.length : pages)
                + '|' + (book && bookWordPrefix() ? 'w' : '') + '|' + DocumentModel.blocks.length + '|' + (window.__docGen || 0);
            if (key === _chapterMarksKey) return;
            _chapterMarksKey = key;
            cv.width = Math.max(1, Math.round(w * dpr));
            cv.height = Math.max(1, Math.round(h * dpr));
            const ctx = cv.getContext('2d');
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, w, h);
            // The thumb's centre travels from half a thumb in from each end (11px thumb).
            const half = 5.5;
            const minor = [], major = [];
            if (book) {
                const xAt = function (bi) { return half + (w - 2 * half) * bookProgressOfBlock(bi); };
                let lastBook = -1;
                for (const u of _bookUnits) {
                    if ((u.bookId | 0) > 0 && u.bookId !== lastBook) { major.push(xAt(u.start)); lastBook = u.bookId; }
                    if (u.isChapter && !/ • Section (?!1 of)/.test(u.label)) minor.push(xAt(u.start));
                }
                if (major.length < 2) major.length = 0;   // one book: no novel marks
            } else {
                // Headings, by one rule for any document: the top level used more than once is
                // its sections (taller marks) -- a level used once is the title -- and the next
                // level down its subsections (hairlines). Placed by page, as the thumb moves.
                const heads = [];
                const blocks = DocumentModel.blocks;
                for (let i = 0; i < blocks.length; i++) {
                    const m = /^(#{1,6})\s/.exec(String(blocks[i] && blocks[i].raw != null ? blocks[i].raw : ''));
                    if (m) heads.push({ bi: i, level: m[1].length });
                }
                const counts = [0, 0, 0, 0, 0, 0, 0];
                for (const hd of heads) counts[hd.level]++;
                let top = 0, next = 0;
                for (let l = 1; l <= 6; l++) if (counts[l] >= 2) { top = l; break; }
                if (top) for (let l = top + 1; l <= 6; l++) if (counts[l] >= 1) { next = l; break; }
                const den = Math.max(1, pages - 1);
                const xAt = function (bi) {
                    const p = PageMap.pageOfBlock(bi);
                    return half + (w - 2 * half) * Math.max(0, Math.min(1, (p >= 0 ? p : 0) / den));
                };
                for (const hd of heads) {
                    if (hd.level === top) major.push(xAt(hd.bi));
                    else if (hd.level === next) minor.push(xAt(hd.bi));
                }
            }
            // A minor mark is skipped where it would touch the one before it (closer than 3px
            // reads as a smear) or a major mark; the rest are drawn.
            const mid = h / 2;
            ctx.fillStyle = tx;
            ctx.globalAlpha = 0.3;
            let lastX = -10;
            for (const x of minor) {
                if (x - lastX < 3) continue;
                if (major.some(function (n) { return Math.abs(n - x) < 3; })) { lastX = x; continue; }
                ctx.fillRect(Math.round(x) - 0.5, mid - 2, 1, 4);
                lastX = x;
            }
            ctx.globalAlpha = 0.45;   // quiet: glanced at, not read (Ed, 2026-10-01)
            for (const x of major) ctx.fillRect(Math.round(x) - 0.5, mid - 4, 1, 8);
            ctx.globalAlpha = 1;
        }

        /** Books move by position in the text, not by whole-book page numbers (there are none). */
        function scrubberIsBookProgress() {
            return !window.tzPdfActive && typeof _bookUnits !== 'undefined' && _bookUnits && _bookUnits.length > 0
                && DocumentModel && DocumentModel.kind === 'epub';
        }

        function bindPageScrubber() {
            const range = document.getElementById('page-scrubber-range');
            const bubble = document.getElementById('page-scrubber-bubble');
            if (!range || range.__tzBound) return;
            range.__tzBound = true;

            function showBubble() {
                if (!bubble) return;
                if (window.tzPdfActive) {
                    const max = parseInt(range.max, 10) || 0;
                    const at = parseInt(range.value, 10) || 0;
                    bubble.textContent = (at + 1) + ' / ' + (max + 1);
                    bubble.style.left = (max > 0 ? (at / max) * 100 : 0) + '%';
                    bubble.classList.add('showing');
                    return;
                }
                if (scrubberIsBookProgress()) {
                    const at = parseInt(range.value, 10) || 0;
                    const u = bookUnitOfBlock(bookBlockAtProgress(at / 1000));
                    bubble.textContent = (u ? u.label + ' • ' : '') + Math.round(at / 10) + '%';
                    bubble.style.left = (at / 10) + '%';
                    bubble.classList.add('showing');
                    return;
                }
                const total = Math.max(1, PageMap.count());
                const v = parseInt(range.value, 10) || 0;
                // Scrubber steps are spreads; the bubble shows leaf pages via the helper.
                const twoCol = !!(editor && editor.classList.contains('two-col-layout'));
                const d = pageDisplayFromSpread(v, total, twoCol);
                const approx = (typeof pageTotalIsApproximate === 'function') && pageTotalIsApproximate();
                bubble.textContent = approx
                    ? String(d.bubble).replace(/\/ (\d+)$/, '/ ~$1')
                    : d.bubble;
                bubble.style.left = (total > 1 ? (v / (total - 1)) * 100 : 0) + '%';
                bubble.classList.add('showing');
            }
            function hideBubble() { if (bubble) bubble.classList.remove('showing'); }

            function seek() {
                _scrubDragging = false;
                hideBubble();
                const v = parseInt(range.value, 10);
                if (!isFinite(v)) return;
                if (window.tzPdfActive) {
                    if (typeof window.tzPdfGotoPage === 'function') window.tzPdfGotoPage(v + 1);
                    return;
                }
                const wantedEnd = v >= (parseInt(range.max, 10) || 0);
                if (scrubberIsBookProgress()) {
                    try { if (typeof captureReturnJump === 'function') captureReturnJump(); } catch (eRj) {}
                    if (!wantedEnd) {
                        goToPageHoldingBlock(bookBlockAtProgress(v / 1000));
                        updatePageIndicator();
                        return;
                    }
                } else {
                    PageMap.goto(v);
                }
                // Pages beyond the ranges that have been laid out are an estimate, so
                // arriving somewhere re-measures it and the total moves: dragging to the end
                // of a 2,907-page estimate landed on page 5,210 of a now 5,355-page book --
                // the last range of the book, but visibly short of its end. Settle onto
                // whatever the last page turns out to be once we are standing on it.
                if (wantedEnd) {
                    // Go to the last BLOCK, not the last estimated page.
                    //
                    // The end of a document is knowable exactly -- it is the final block --
                    // whereas count() is part estimate until every range has been laid out.
                    // Chasing count()-1 chased a number that moved underneath the chase:
                    // each arrival measured another range, the total changed, and three
                    // attempts still stopped 126 blocks short of the end of the 45,486-block
                    // omnibus. Asking for the page holding the last block's last character
                    // needs no estimate and cannot be short.
                    let landed = false;
                    try {
                        const lastBlock = (typeof DocumentModel !== 'undefined'
                            && DocumentModel.blocks && DocumentModel.blocks.length)
                            ? DocumentModel.blocks.length - 1 : -1;
                        if (lastBlock >= 0 && typeof goToPageHoldingBlock === 'function') {
                            goToPageHoldingBlock(lastBlock);
                            // Its last character, not its first line: a last block can
                            // span pages (holdBlockEndForCurrentGoto).
                            holdBlockEndForCurrentGoto();
                            landed = true;
                        }
                    } catch (eEnd) {}
                    if (!landed) {
                        for (let i = 0; i < 3; i++) {
                            const last = Math.max(0, PageMap.count() - 1);
                            if (PageMap.current() >= last) break;
                            PageMap.goto(last);
                        }
                    }
                }

                // Dragging the scrubber is a reader saying where they are, so it moves the
                // reading anchor -- the same as turning a page, and for the same reason.
                //
                // Only PageMap.step() used to set it, and the anchor is what a column switch
                // restores. So: read to page 576, drag the thumb back to the title page,
                // switch to 2-column, and the switch put you back at page 576 -- it had been
                // told the reader was still there. Reported exactly that way.
                //
                // Set here rather than inside PageMap.goto(), which would look tidier and be
                // wrong: goto() is also the tail of the column switch itself, and re-reading
                // the anchor from the view a switch just produced replaces "what I was
                // reading" with "the top of the page it landed on", so switching back and
                // forth walks backwards a page at a time. That is the decay the comment on
                // step() describes. The distinction is not where the code sits, it is
                // whether a person asked to move.
                try {
                    const t = topLeftModelIndexTwoCol();
                    if (t >= 0) _readingAnchor = t;
                } catch (eA) {}

                updatePageIndicator();
            }

            // Seek on release rather than on every input event: a drag across a novel would
            // otherwise mount a range per pixel of travel, and a mount lays out 800 blocks.
            // The bubble is what makes that acceptable -- it names the page under the thumb
            // while the view stays where it is.
            range.addEventListener('pointerdown', function () { _scrubDragging = true; showBubble(); });
            range.addEventListener('input', showBubble);
            range.addEventListener('change', seek);
            range.addEventListener('blur', function () { _scrubDragging = false; hideBubble(); });
        }

        /** Put the editor into or out of page layout to match the current view state. */
        function syncPaginationClass() {
            if (!editor) return;
            const on = !!state.pageAdvance && state.mode !== 'source';
            const was = editor.classList.contains('page-mode');
            if (on === was) {
                try { document.body.classList.toggle('tz-pages', on); } catch (eB) {}
                return;
            }
            editor.classList.toggle('page-mode', on);
            try { document.body.classList.toggle('tz-pages', on); } catch (eB2) {}
            PageMap.invalidate();
            // Entering or leaving pagination changes what a page is, so nothing measured
            // under the old layout describes the new one.
            try { PageChunks.invalidate(); } catch (ePC) {}
            if (!on) {
                editor.scrollLeft = 0;
                currentTwoColPage = 0;
                // Drop any leftover inline column overrides from broken experiments.
                try {
                    editor.style.columnWidth = '';
                    editor.style.columnGap = '';
                    editor.style.columnCount = '';
                    editor.style.columnFill = '';
                    editor.style.paddingLeft = '';
                    editor.style.paddingRight = '';
                } catch (eClr) {}
            }
            // The page numbers and the scrubber belong to a paginated layout, and this is
            // the one place every route into and out of one passes through. Without it the
            // scrubber stayed on screen after a switch to scrolling, offering to seek pages
            // that no longer existed.
            try { updatePageIndicator(); } catch (ePI) {}

            // Pagination and virtualisation are incompatible: the browser can only break
            // content into pages it has actually laid out, so a mounted window of blocks
            // yields a handful of pages for a whole book. shouldVirtualize() already
            // refuses in page mode, but that is only consulted on a (re)mount -- without
            // forcing one here the document stays virtualised and 4582 lines reported 3
            // pages. This is the cost the page model buys: full layout while paginated.
            try {
                if (typeof DocumentModel === 'undefined') return;
                // Going to Source: Preview is hidden and is built afresh on the way back. A
                // remount here laid out the whole document unseen and moved Source's caret to
                // the start of its line (2026-12-23).
                if (state.mode === 'source') return;
                const shouldVirt = DocumentModel.shouldVirtualize();
                if (DocumentModel.virtEnabled === shouldVirt) return;
                const wasRestoring = (typeof HistoryManager !== 'undefined') ? HistoryManager.isRestoring : false;
                if (typeof HistoryManager !== 'undefined') HistoryManager.isRestoring = true;
                const line = (typeof _stickyLineCache !== 'undefined' && _stickyLineCache) ? _stickyLineCache : 1;
                // Entering pagination on a large document lays out ONE range instead of
                // remounting the whole thing.
                //
                // Not "remount everything, then narrow it": loadMarkdownContent paints
                // progressively, so a window mounted synchronously beforehand was buried by
                // the deferred batches arriving after it -- 4167 elements for a 3767-block
                // document. The full mount is skipped entirely, which is also where the
                // saving is. Turning virtualisation off by hand is what the remount was for.
                //
                // This is the only chokepoint that catches every route into pagination:
                // applyViewState sets state.pageAdvance directly rather than through a
                // command, so hooking a command missed the selector entirely.
                const windowing = PAGE_WINDOWING_ENABLED
                    && on
                    && DocumentModel.blocks
                    && DocumentModel.blocks.length >= PAGE_WINDOW_MIN_BLOCKS;
                // Books must never remount via loadMarkdownContent(toMarkdown()): that
                // treats publisher HTML as Markdown and paints raw <div class="calibre…">.
                if (DocumentModel.kind === 'epub') {
                    const anchor = (typeof _readingAnchor === 'number' && _readingAnchor >= 0)
                        ? _readingAnchor
                        : modelLocationFromDocumentLine(Math.max(1, line | 0)).blockIndex;
                    if (typeof remountBookSurface === 'function') {
                        remountBookSurface({ anchorBlock: anchor });
                    } else if (windowing) {
                        DocumentModel.virtEnabled = false;
                        unbindVirtScroll();
                        PageChunks.ensure(DocumentModel.blocks.length);
                        mountPageChunk(PageChunks.chunkOfBlock(anchor));
                    }
                } else if (windowing) {
                    DocumentModel.virtEnabled = false;
                    unbindVirtScroll();
                    PageChunks.ensure(DocumentModel.blocks.length);
                    const anchor = modelLocationFromDocumentLine(Math.max(1, line | 0)).blockIndex;
                    mountPageChunk(PageChunks.chunkOfBlock(anchor));
                } else {
                    PageChunks.mounted = -1;
                    const md = DocumentModel.toMarkdown();
                    loadMarkdownContent(md, { deferPaint: true, stickyLine: line });
                }
                if (typeof HistoryManager !== 'undefined') HistoryManager.isRestoring = wasRestoring;
            } catch (e) {
                window.showDebugTelemetry('syncPaginationClass: remount failed ' + e.message);
            }
        }

        // A block that begins a page can measure a few pixels short of the boundary: the
        // column break falls on its margin edge, and sub-pixel layout adds to that.
        // Measured in the running app, a block starting page 4 at x=3452 reported 3450, so
        // a 1px epsilon floored it onto page 3 and every switch landed a page early.
        // --- PAGE GEOMETRY (complete rewrite) -----------------------------------------
        // One owner for: page height, column sizing, page stride, and horizontal seek.
        // Callers: PageMap, applyPageModeHeight, mountPageChunk, resize, scrubber.
        //
        // Contract (1-column):
        //   column-width = paneW (integer px), column-gap = 0, column-count = auto
        //   pageStride   = paneW   (identical integer — never clientWidth+gap guesswork)
        //   scrollLeft   = pageIndex * pageStride
        //
        // Contract (2-column):
        //   column-width = floor((paneW - gap) / 2), column-gap = 60
        //   pageStride   = paneW + gap   (one screen of two columns, then the following gap)
        //   scrollLeft   = pageIndex * pageStride
        //   An odd leftover column is padded so the last spread is [leftover | empty],
        //   never [previous-right | leftover]. Without the pad, go() clamps that last
        //   seek to maxScroll, which is half a stride, and the right-hand leaf slides
        //   onto the left (page 104 becoming page 105).
        //
        // Native scrollbars are hidden (body.tz-pages); the scrubber is the only track.
        // -----------------------------------------------------------------------------
        const PAGE_EDGE_SLOP = 12;
        const PAGE_FOOT_RESERVE = 30;
        function getPageTwoColGap() {
            try {
                if (typeof getPageMarginPads === 'function') {
                    let fs = 16; try { let ed = document.getElementById('editor'); if (ed) fs = parseFloat(window.getComputedStyle(ed).fontSize) || 16; } catch (e) {} return Math.max(Math.round(fs * 2.5), getPageMarginPads().left);
                }
            } catch (e) {}
            return 60;
        }

        const PageGeometry = {
            _stride: 0,
            _paneW: 0,
            _twoCol: false,

            clear: function () {
                this._stride = 0;
                this._paneW = 0;
                this._twoCol = false;
                if (!editor) return;
                this._removeSpreadPad();
                editor.style.height = '';
                editor.style.width = '';
                editor.style.maxWidth = '';
                editor.style.minWidth = '';
                editor.style.columnWidth = '';
                editor.style.columnGap = '';
                editor.style.columnCount = '';
                editor.style.columnFill = '';
                editor.style.paddingLeft = '';
                editor.style.paddingRight = '';
                editor.style.boxSizing = '';
                // relayout() sets this; clear() is its opposite and must undo all of it.
                try { editor.style.removeProperty('--tz-page-h'); } catch (eVar) {}
                editor.scrollLeft = 0;
            },

            _spreadPad: function () {
                return editor ? editor.querySelector('.tz-spread-pad') : null;
            },

            _removeSpreadPad: function () {
                const pad = this._spreadPad();
                if (pad && pad.parentNode) pad.parentNode.removeChild(pad);
            },

            /**
             * A 2-col range with an odd column count cannot park its leftover column on
             * the left of a spread: maxScroll is half a stride short of that, so the last
             * turn shows the previous right-hand leaf on the left. Force an even count
             * with an empty trailing column. Even counts are left alone — a pad there
             * would invent a blank extra spread.
             */
            _syncSpreadPad: function () {
                if (!editor) return;
                const existing = this._spreadPad();
                if (!this._twoCol || !(this._stride > 0)) {
                    if (existing) this._removeSpreadPad();
                    return;
                }
                const pitch = this._stride / 2;
                if (!(pitch > 0)) return;
                const nColNow = Math.max(1, Math.round(
                    (editor.scrollWidth + getPageTwoColGap()) / pitch));
                const contentCols = existing ? Math.max(1, nColNow - 1) : nColNow;
                if (contentCols % 2 === 1) {
                    if (existing) return;
                    const el = document.createElement('div');
                    el.className = 'tz-spread-pad';
                    el.setAttribute('aria-hidden', 'true');
                    el.style.breakBefore = 'column';
                    el.style.height = '1px';
                    el.style.visibility = 'hidden';
                    editor.appendChild(el);
                    void editor.offsetWidth;
                } else if (existing) {
                    this._removeSpreadPad();
                    void editor.offsetWidth;
                }
            },

            /** Recompute pane size, lock columns, cache stride. Returns stride. */
            relayout: function () {
                if (!editor || typeof isPaginatedLayout !== 'function' || !isPaginatedLayout()) {
                    this.clear();
                    try { document.body.classList.remove('tz-pages'); } catch (e) {}
                    return 0;
                }
                try { document.body.classList.add('tz-pages'); } catch (e) {}
                try {
                    if (mainContainer) {
                        mainContainer.scrollLeft = 0;
                        mainContainer.scrollTop = 0;
                        mainContainer.style.overflow = 'hidden';
                    }
                } catch (e2) {}

                const wrap = document.getElementById('editor-wrapper');
                const box = wrap || mainContainer;
                const h = Math.max(0, (box ? box.clientHeight : 0) - PAGE_FOOT_RESERVE);

                // Every write here is guarded on change. relayout() runs from a
                // ResizeObserver on the editor, so any style that alters its box schedules
                // another observation -- and re-applying identical values on every pass is
                // what produced "ResizeObserver loop completed with undelivered
                // notifications" for each layout.
                const setStyle = function (prop, value) {
                    if (editor.style[prop] !== value) editor.style[prop] = value;
                };

                setStyle('boxSizing', 'border-box');
                setStyle('minWidth', '0');
                setStyle('paddingLeft', '0');
                setStyle('paddingRight', '0');
                setStyle('height', h > 40 ? (h + 'px') : '');
                setStyle('columnFill', 'auto');
                setStyle('columnCount', 'auto');

                // Publish the page box so CSS can size a plate against the page rather than
                // against the window.
                //
                // vh is the window, and the page is the window minus the tab strip, toolbar
                // and status bar -- so a cover bounded by 66vh stopped 240px short of the
                // bottom of a 763px page, and stopped there harder the more chrome was on
                // screen. Worse, it shrank covers below their own resolution: Matter ships
                // 510x680 and was being painted at 391x521. This is the only number that
                // actually describes the space a page has, and it is already computed here.
                if (h > 40) editor.style.setProperty('--tz-page-h', h + 'px');
                else editor.style.removeProperty('--tz-page-h');

                // Force layout, then read the only width we will ever trust.
                //
                // Fractional, deliberately. width:100% resolves against a parent that is very
                // often fractional -- 911.36px and 1848.32px, measured in the running app --
                // and the browser lays the columns out on that. Flooring it to an integer
                // made the stride disagree with the real column pitch by a third of a pixel a
                // page: invisible on page 2, 148px of drift by page 411, with the previous
                // column showing down the margin.
                //
                // Pinning the pane to a whole number of pixels fixed the arithmetic and broke
                // something worse: a pixel width does not follow its container, so collapsing
                // the sidebar or resizing the window left the column at its old size and the
                // text ran off the edge of the window until something happened to relayout.
                //
                // A fractional stride costs nothing, because drift only accumulates when
                // pages are stepped by addition. Every seek here is index * stride computed
                // from the page number, so the error is one rounding, once, and never grows.
                void editor.offsetWidth;
                // getBoundingClientRect(), not clientWidth: clientWidth is rounded to an
                // integer and rounding it back is the whole bug. Padding and border are set
                // to zero above, so the border box and the content box are the same.
                //
                // Refuse a pane we cannot measure, rather than inventing one. A hidden
                // editor -- Source mode, or the gap in a tab switch where the outgoing
                // document has been torn down -- measures 0, and Math.max(1, 0) turned
                // "I cannot measure this" into a one-pixel column. One pixel is a
                // perfectly valid-looking number: it is > 0, so _stride passed every
                // later guard, and column-width: 1px went out to the layout, where a
                // document sets one glyph per line. Returning 0 puts this back in the
                // same shape as go(), which already refuses rather than seeking to zero.
                // The previous column styles stay put; the ResizeObserver re-measures the
                // moment the editor is on screen again.
                const measured = editor.getBoundingClientRect().width || editor.clientWidth;
                if (!(measured > 1)) {
                    this._stride = 0;
                    this._paneW = 0;
                    return 0;
                }
                let paneW = measured;
                setStyle('width', '100%');
                setStyle('maxWidth', '100%');
                const twoCol = editor.classList.contains('two-col-layout');
                const gap = twoCol ? getPageTwoColGap() : 0;

                // The exact width the browser will use, not a floor of it: with column-count
                // auto the used width is (pane - gap) / N whatever we ask for, so asking for
                // the same figure keeps our arithmetic and its layout identical.
                let colW;
                let stride;
                if (twoCol) {
                    colW = Math.max(1, (paneW - gap) / 2);
                    // Two columns plus the gap between them fill the pane; the next spread
                    // begins after the trailing gap.
                    stride = paneW + gap;
                } else {
                    colW = paneW;
                    stride = paneW; // gap 0 => stride is the column pitch exactly
                }

                setStyle('columnGap', gap + 'px');
                setStyle('columnWidth', colW + 'px');
                void editor.offsetWidth;

                this._paneW = paneW;
                this._twoCol = twoCol;
                this._stride = stride;
                this._syncSpreadPad();
                return this._stride;
            },

            stride: function () {
                if (!(this._stride > 0)) this.relayout();
                return this._stride > 0 ? this._stride : 1;
            },

            maxScroll: function () {
                if (!editor) return 0;
                return Math.max(0, editor.scrollWidth - editor.clientWidth);
            },

            localCount: function () {
                if (!editor || !isPaginatedLayout()) return 1;
                const s = this.stride();
                // scrollWidth is the multicol overflow extent; with our lock it is ~ n * stride
                // (or n*stride - gap for 2-col). ceil((sw-1)/s) matches PageMap's old contract.
                const byContent = Math.max(1, Math.ceil((Math.max(editor.scrollWidth, s) - 1) / s));

                // ...but never more pages than the reader can actually reach.
                //
                // Those are different numbers. Content extent says how far the text runs;
                // maxScroll says how far the view can travel, and it is scrollWidth minus a
                // viewport. Paging assigns scrollLeft = i * stride and clamps to maxScroll,
                // so any page whose start lies beyond it is not a page you can turn to --
                // the seek lands on the same pixels as the one before, localIndex reports
                // the page you were already on, and stepLocal's safety net falls through to
                // crossing into the next range. At the end of the document there is no next
                // range, so the reader is simply stuck: "cannot get past page 164 of 166",
                // which is exactly what page-window-app caught.
                //
                // In one column the two agree, which is why this survived so long. They
                // part company where the stride covers two columns and a gap.
                //
                // That reasoning was right about the symptom and wrong about the cure. The
                // page whose start lies past maxScroll is still a page of TEXT -- go() ends
                // it at maxScroll precisely so its tail shows flush to the right edge --
                // and dropping it from the count means nobody ever asks for it. The view
                // then stops at the last whole boundary and everything between there and
                // the end of the content is never painted at all: reading a .txt in
                // 2-column Pages lost blocks 792-799 crossing every 800-block range
                // boundary, silently, with no sign to the reader that a paragraph had gone.
                //
                // So the count is the content, and localIndex() below is what keeps the
                // reader from being stranded on it.
                return byContent;
            },

            localIndex: function () {
                if (!editor || !isPaginatedLayout()) return 0;
                const s = this.stride();
                const sl = editor.scrollLeft || 0;
                const n = this.localCount();
                // Parked at the end of the scroll range IS the last page.
                //
                // The final page of a range is usually partial, so its start sits beyond
                // maxScroll and go() clamps there. Rounding scrollLeft/stride then names
                // the page before it, the map and the view disagree about whether the range
                // is exhausted, and stepLocal reads a turn onto that page as "did not move"
                // -- which is the stranding the count clamp above was trying to prevent.
                // Answering from the scroll position instead keeps both honest: the tail
                // gets a page of its own, and the turn after it crosses into the next range.
                //
                // Guarded by "the last page actually overhangs" -- (n-1)*stride > maxScroll
                // -- and not by scroll position alone. Being at maxScroll is ordinary when
                // the last page starts within it, and claiming the last page then reports a
                // number from the wrong layout: a 2-col -> 1-col -> 2-col round trip came
                // back saying page 48 of a 21-page map, with the right content under it,
                // because the geometry is briefly inconsistent while columns are changing.
                const max = this.maxScroll();
                if (n > 1 && max > 0 && sl >= max - 1 && (n - 1) * s > max) return n - 1;
                return Math.max(0, Math.min(n - 1, Math.round(sl / s)));
            },

            /**
             * Go to a local page. The ONLY place that assigns editor.scrollLeft for paging.
             * Always: scrollLeft = index * stride (clamped to maxScroll).
             */
            go: function (localIndex) {
                if (!editor || !isPaginatedLayout()) return false;
                if (!(this._stride > 0)) this.relayout();

                // Refuse rather than seek to zero.
                //
                // This read _stride raw where every other caller goes through stride(),
                // which floors at 1. A relayout does not always produce a stride -- during
                // a column switch the multicol has been asked for but not yet applied, so
                // the measurement comes back 0 -- and then target = i * 0 = 0, the reader
                // is put at the very front of the book, and this returned true. The caller
                // believed the seek had happened.
                //
                // That is not a hypothetical: reading-chrome-browser lost this race about
                // one run in three, seeking to 60% of a 384-page book and landing on block
                // 0, and it was patched twice in the suite -- first by waiting for the page
                // map to have counted, then by retrying the seek -- because the failure
                // looked like a flaky test rather than a seek that had reported success
                // without moving. Reporting false lets the caller retry, which is what the
                // retry in that suite was standing in for.
                if (!(this._stride > 0)) return false;

                const s = this._stride;
                const maxL = Math.max(0, this.localCount() - 1);
                const i = Math.max(0, Math.min(localIndex | 0, maxL));
                const max = this.maxScroll();
                // Integer math only — never fractional page positions, except the last one.
                //
                // The final page of a range is usually partial: content ends part way into
                // it, so its start offset sits just past the end of the scroll range.
                // Measured on Xeelee -- page 39 of 40 begins at 70200 while the furthest
                // scrollLeft can reach is 70181, nineteen pixels short.
                //
                // This used to snap back to the previous whole boundary, which had two
                // costs. It hid the tail of every range -- close to a page of text per
                // chunk, unreachable by paging. And it stranded the reader: PageMap.step
                // sees a page it believes is in range, seeks to it, is silently returned to
                // where it started, and reports success -- so it never tries the next range
                // and every further press does nothing. That is the "cannot go beyond this
                // page unless I force the scrubber" report, and the scrubber escapes only
                // because it seeks into a different range and remounts.
                //
                // Ending at maxScroll shows the tail flush to the right edge, which is what
                // a short last page should look like, and it keeps localIndex() in step:
                // 70181 rounds to page 39, so the map and the view agree that the range is
                // exhausted and the next turn crosses into the next one.
                let target = i * s;
                if (target > max) target = max;
                if (target < 0) target = 0;

                if (typeof markProgrammaticScroll === 'function') markProgrammaticScroll(400);
                try {
                    if (mainContainer) {
                        mainContainer.scrollLeft = 0;
                        mainContainer.scrollTop = 0;
                    }
                } catch (e) {}
                editor.scrollTop = 0;
                editor.scrollLeft = target;
                // Re-assert once; some engines clamp then leave a fraction.
                if (editor.scrollLeft !== target) editor.scrollLeft = target;
                return true;
            },

            /** Snap whatever scrollLeft is to the nearest page (user scroll / trackpad). */
            snap: function () {
                if (!editor || !isPaginatedLayout()) return false;
                return this.go(this.localIndex());
            }
        };

        function twoColPageWidth() {
            return PageGeometry.stride();
        }

        /** The mounted .block element for a model index, or null. */
        function elementForModelIndex(bi) {
            if (!editor) return null;
            // Blocks carry their index as an attribute, so ask for it directly rather than
            // walking every block. The linear scan showed up wherever this is called in a
            // loop, and it is.
            const direct = editor.querySelector('.block[data-model-index="' + (bi | 0) + '"]');
            if (direct) return direct;
            const blocks = editor.querySelectorAll('.block');
            for (let i = 0; i < blocks.length; i++) {
                if (DocumentModel.modelIndexOfEl(blocks[i]) === bi) return blocks[i];
            }
            return null;
        }

        /**
         * Which page an element sits on, from its measured x in the column flow.
         * Returns null when the element is not laid out.
         */
        function twoColPageOfElement(el) {
            if (!el || !editor) return null;
            try {
                const r = el.getBoundingClientRect();
                if (!r || (r.width === 0 && r.height === 0)) return null;
                const edRect = editor.getBoundingClientRect();
                // Position within the scrollable column flow, independent of where it is
                // scrolled to right now.
                const absX = (r.left - edRect.left) + (editor.scrollLeft || 0);
                // A block that begins a page can measure a few pixels short of the
                // boundary -- the column break lands on its margin edge, and sub-pixel
                // layout adds to that. Measured in the real app: a block starting page 4
                // at x=3452 reported absX 3450, so a 1px epsilon floored it onto page 3.
                // Everything downstream followed: the switch landed a page early, and the
                // anchor filter then rejected every block on screen.
                // PAGE_EDGE_SLOP is far below a page width, so it cannot pull a block onto
                // the wrong page, only onto the one it visually starts.
                return Math.max(0, Math.floor((absX + PAGE_EDGE_SLOP) / twoColPageWidth()));
            } catch (e) {
                return null;
            }
        }

        /**
         * Model index of the block a reader would start on: topmost block of the leftmost
         * visible column. Blocks scrolled onto another page are excluded horizontally, so
         * this answers for the page actually on screen.
         */
        /**
         * Where the reader is in a book, reported to the host so it can be restored.
         *
         * Driven by scrolling rather than by _readingAnchor: the anchor records deliberate
         * jumps -- an outline click, a page turn we performed -- and someone who simply
         * reads for an hour never sets it. The position that matters is where they are, not
         * where they were last sent.
         *
         * Debounced, and only sent when the block actually changes, so turning pages does
         * not write a file per page.
         */
        let _bookPosLast = -1;
        let _bookPosTimer = null;

        /**
         * Remember where the reader is (block index). The host stores it only when
         * _currentFilePath is set — untitled buffers and the welcome screen are ignored
         * there. Works for epub and markdown alike.
         */
        /**
         * Forget a position report that has not been sent yet.
         *
         * The report is debounced, so one armed by scrolling a document can fire after the
         * host has already switched to another tab -- and the host attributes it to whatever
         * document is current by then. Reading a .txt and switching to a book wrote the
         * .txt's block number against the book's path, and the book then reopened at its
         * cover. Called wherever the host announces that this document is being replaced.
         */
        function cancelPositionReport() {
            if (_bookPosTimer) {
                try { clearTimeout(_bookPosTimer); } catch (e) {}
                _bookPosTimer = null;
            }
            _bookPosLast = -1;
        }

        function reportBookPosition() {
            if (typeof DocumentModel === 'undefined') return;
            if (_bookPosTimer) clearTimeout(_bookPosTimer);
            // Capture the generation NOW, while this document is the one on screen.
            // Reading it inside the timeout took whatever the host had moved on to, so a
            // report describing the OLD book arrived stamped with the NEW book's
            // generation and was accepted -- which is the whole fault: switch away, switch
            // back, and the new book is sitting on the other tab's page.
            const armedGen = window.__docGen || 0;
            _bookPosTimer = setTimeout(function () {
                _bookPosTimer = null;
                if (typeof DocumentModel === 'undefined') return;
                const bi = currentReadingBlock();
                if (bi < 0 || bi === _bookPosLast) return;
                _bookPosLast = bi;
                // Stamp the report with the document it was armed for. The host drops
                // it if the reader has moved on: this fires 1200ms late, by which time
                // another tab can be showing, and the position was being stored against
                // that book instead.
                try { postMsg('book_position:' + bi + '|gen=' + armedGen); } catch (e) {}
            }, 1200);
        }

        /**
         * The block the reader is looking at, for remembering a position.
         *
         * Paginated, that is the top-left block of the spread. Scrolling, it is the first
         * block at or below the top of the *viewport* -- and the viewport is
         * #main-container, not #editor, because in a scrolling layout the editor is the
         * whole document and every mounted block intersects it. Measured against the editor
         * it answered "the first block in the mounted window", roughly the overscan ahead of
         * where the reader actually was: 558 reported for a reader sitting at 600, then 516
         * for one sitting at 558. Storing that and restoring it walks backwards through the
         * document a screenful at a time, every time the tab is reopened.
         */
        function currentReadingBlock() {
            if (!editor) return -1;
            // Source: the block holding the line at the top of its view. Source never
            // reported at all, so a tab left in Source came back wherever an old Preview
            // report had put it -- the top of an HTML file reopened at line 3904 (2026-09-27).
            if (state.mode === 'source' && sourceEditor) {
                try {
                    const loc = modelLocationFromDocumentLine(hardLineFromSourceScrollTop());
                    return loc && loc.blockIndex >= 0 ? loc.blockIndex : -1;
                } catch (eSrc) { return -1; }
            }
            if (isPaginatedLayout()) return topLeftModelIndexTwoCol();
            const host = (mainContainer || editor).getBoundingClientRect();
            const blocks = editor.querySelectorAll('.block');
            for (let i = 0; i < blocks.length; i++) {
                const r = blocks[i].getBoundingClientRect();
                if (r.width === 0 && r.height === 0) continue;
                if (r.bottom <= host.top + 1) continue;      // scrolled past
                if (r.top >= host.bottom - 1) break;         // below the fold
                const mi = DocumentModel.modelIndexOfEl(blocks[i]);
                if (mi >= 0) return mi;
            }
            return -1;
        }

        /**
         * The first character actually on screen, and the block it belongs to.
         *
         * Finer than topLeftModelIndexTwoCol, which answers with the first block that STARTS
         * on the page. When a page opens partway through a paragraph -- the usual case in a
         * plain text file, where a paragraph is one long line -- that is the block after the
         * one being read, and returning to it after a relayout lands on the page where the
         * next paragraph begins: close, and a page late. Reported on a theme change with a
         * different font size. This names the text itself.
         *
         * Reading order is DOM order, so the first block with a fragment on screen holds
         * it. Blocks and text nodes are rejected whole before any single character is
         * measured, so the per-character walk only ever runs inside one text node.
         */
        function firstVisibleTextPosition() {
            if (!editor || !isPaginatedLayout()) return null;
            const host = editor.getBoundingClientRect();
            const on = function (rc) {
                return !!rc && rc.width >= 1 && rc.right > host.left + 1 && rc.left < host.right - 1
                    && rc.bottom > host.top + 1 && rc.top < host.bottom - 1;
            };
            const any = function (list) {
                for (let k = 0; k < list.length; k++) if (on(list[k])) return true;
                return false;
            };
            try {
                const blocks = editor.querySelectorAll('.block');
                for (let b = 0; b < blocks.length; b++) {
                    if (!any(blocks[b].getClientRects())) continue;
                    const walker = document.createTreeWalker(blocks[b], NodeFilter.SHOW_TEXT);
                    let n, hasText = false, before = 0, v = '';
                    while ((n = walker.nextNode())) {
                        before += v.length;
                        v = n.nodeValue || '';
                        if (!v.trim()) continue;
                        hasText = true;
                        const whole = document.createRange();
                        whole.selectNodeContents(n);
                        if (!any(whole.getClientRects())) continue;
                        const r = document.createRange();
                        for (let i = 0; i < v.length; i++) {
                            r.setStart(n, i);
                            r.setEnd(n, i + 1);
                            if (on(r.getClientRects()[0])) {
                                return { node: n, offset: i, block: DocumentModel.modelIndexOfEl(blocks[b]), inBlock: before + i };
                            }
                        }
                    }
                    // Only a picture or a rule is a reason to stop: the block is then the best
                    // anchor there is. A blank line between paragraphs is a block too, and
                    // one opening a page answered "no text here", which fell back to the
                    // first block that STARTS on the page -- the paragraph after the one the
                    // page opens with -- and a theme change lost the text being read (2-Col,
                    // 2026-09-29). Same for a block whose text is all on the previous page.
                    const media = 'img,hr,svg,video,canvas,iframe,picture';
                    if (hasText || !(blocks[b].matches(media) || blocks[b].querySelector(media))) continue;
                    return null;   // the first visible block is a picture or a rule
                }
            } catch (e) {}
            return null;
        }

        /**
         * The same position after the page was rebuilt. A long document mounts only a range,
         * and every relayout makes its elements anew, so the node is gone though the text is
         * not. Without this each change of spacing or size in two pages held the top of the
         * page instead of the text being read, and walked back a page at a time (2026-12-24).
         */
        function reviveTextPosition(pos) {
            if (!pos || !pos.node || pos.node.isConnected || !(pos.inBlock >= 0)) return pos;
            const el = pos.block >= 0 ? elementForModelIndex(pos.block) : null;
            if (!el) return pos;
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let left = pos.inBlock;
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                const len = (n.nodeValue || '').length;
                if (left < len) { pos.node = n; pos.offset = left; break; }
                left -= len;
            }
            return pos;
        }

        /** Is a position from firstVisibleTextPosition still in the document and on screen? */
        function textPositionOnScreen(pos) {
            reviveTextPosition(pos);
            if (!editor || !pos || !pos.node || !pos.node.isConnected) return false;
            try {
                const len = (pos.node.nodeValue || '').length;
                if (!(pos.offset < len)) return false;
                const host = editor.getBoundingClientRect();
                const r = document.createRange();
                r.setStart(pos.node, pos.offset);
                r.setEnd(pos.node, pos.offset + 1);
                const rc = r.getClientRects()[0];
                return !!rc && rc.width >= 1 && rc.right > host.left + 1 && rc.left < host.right - 1
                    && rc.bottom > host.top + 1 && rc.top < host.bottom - 1;
            } catch (e) { return false; }
        }

        function topLeftModelIndexTwoCol() {
            if (!editor) return -1;
            const host = editor.getBoundingClientRect();
            const blocks = editor.querySelectorAll('.block');
            // Hoisted: both of these are constant for the whole scan, and PageMap.width()
            // reaches getComputedStyle, which is not something to do per block.
            const paged = isPaginatedLayout();
            const pageW = paged ? twoColPageWidth() : 0;
            const scrollLeft = editor.scrollLeft || 0;
            
            if (paged && pageW > 0) {
                const rem = scrollLeft % pageW;
                if (rem > 5 && rem < pageW - 5) {
                    return -1; // Stale scrollLeft due to layout change; fallback to _readingAnchor
                }
            }

            const curPage = paged ? Math.max(0, Math.round(scrollLeft / pageW)) : -1;
            let best = null;
            for (let i = 0; i < blocks.length; i++) {
                const r = blocks[i].getBoundingClientRect();
                if (r.width === 0 && r.height === 0) continue;
                if (r.bottom <= host.top + 1 || r.top >= host.bottom - 1) continue;   // above/below
                if (r.right <= host.left + 1 || r.left >= host.right - 1) continue;   // another page
                // Only blocks that this page reports as its own. A block split across a
                // page break has a bounding rect spanning both fragments, so it is visible
                // here while its page resolves to the previous one. Picking such a block as
                // the anchor made the two disagree, and a round trip came back a page early.
                //
                // Computed from the rect already in hand. This used to call
                // PageMap.pageOfBlock(mi), which looked the element up again by scanning
                // every block -- a nested scan inside a scan, on a hot path.
                if (paged) {
                    const absX = (r.left - host.left) + scrollLeft;
                    if (Math.floor((absX + PAGE_EDGE_SLOP) / pageW) !== curPage) continue;
                }
                const mi = DocumentModel.modelIndexOfEl(blocks[i]);
                if (mi < 0) continue;
                if (best === null || r.left < best.left - 1 ||
                    (Math.abs(r.left - best.left) <= 1 && r.top < best.top)) {
                    best = { mi: mi, left: r.left, top: r.top };
                }
            }
            return best ? best.mi : -1;
        }

        /**
         * Re-check the page after the column layout has settled, and correct it.
         *
         * Entering 2-column on a long document turns virtualisation off, which remounts
         * every block through loadMarkdownContent. The synchronous seed/snap inside
         * ensureModelBlockVisible therefore measures a layout that is still changing: it
         * converges on a self-consistent answer, but against stale geometry, landing a page
         * or two early. Re-measuring across a few frames catches that; each pass is a no-op
         * once the answer stops moving.
         */
        /**
         * === PAGE MAP ===
         *
         * Pagination needs a model of where pages begin. Without one there is nothing to
         * navigate to, and every operation degrades into nudging the scroll offset and
         * hoping: 1-column "page down" was scrollBy(window.innerHeight * 0.9) with smooth
         * behaviour, so pages were never aligned to anything, the offset drifted a little
         * further on every press, and going back stuttered because there was no boundary to
         * return to. 2-column paging inferred its page from scrollLeft, which is a
         * reasonable guess but still not a model.
         *
         * So: lay the content out once, find every break, and store page -> position.
         * Navigation then sets a known offset instead of accumulating deltas, and switching
         * columns is "which page holds this block in the other layout", answered by lookup
         * rather than by re-measuring on a timer.
         *
         * Two layouts, two ways to find the breaks:
         *
         *   1-column  walk DocumentModel's height map and break when the next block would
         *             cross the bottom of the viewport. Blocks are never split across a
         *             page. Uses the same heights virtualisation scrolls by, so the map and
         *             the scrollbar always agree.
         *   2-column  Chromium already broke the content into columns; read back where each
         *             block landed and group columns into pages, two per page.
         *
         * Built on demand and thrown away whenever anything that affects layout changes.
         */
        /**
         * === PAGES ===
         *
         * Paginated layouts are uniform: every page is the same width, so page N simply
         * lives at N * pageWidth. There is nothing to precompute and nothing to keep in
         * step with the layout.
         *
         * This replaces a 110-line page map that walked every block, recorded which page
         * each one started on, cached the result and invalidated it on resize, edit and
         * mode change. All of that only to answer questions arithmetic already answers --
         * and it answered one of them wrongly: a block fragmented across a page break
         * reports the bounding box of all its fragments, so the recorded start blocks
         * stopped increasing, and looking a block up returned a page hundreds of blocks
         * early.
         *
         * The only question needing measurement is "which page is this block on", and that
         * is one rect, not a scan of the document.
         */
        // The block the reader is on. Set when they turn a page or scroll; carried across
        // column switches unchanged, because a switch moves the view, not the reader.
        let _readingAnchor = -1;

        /**
         * Pagination in ranges, so the browser is not asked to fragment the whole document.
         *
         * Pagination and virtualisation are mutually exclusive: the browser can only break
         * content it has laid out, so entering page mode mounts everything. That is correct
         * and it is what costs ~66ms per keystroke on a 3767-block document against ~7ms in
         * a scrolling view -- one multi-column flow, re-fragmented per character. An epub is
         * the same shape with an order of magnitude more content.
         *
         * The document is therefore laid out one fixed range of blocks at a time. Each range
         * has a page count; the cumulative sum gives the global page number. This is exactly
         * DocumentModel.blockHeights and prefixHeight() one level up -- per-range pages
         * instead of per-block pixels -- and it carries the same rules, which were all
         * learned the expensive way:
         *
         *   - estimate, then refine from measurement (estimateBlockHeight)
         *   - a structural edit SPLICES the map, it does not discard it: throwing away every
         *     measurement moved the viewport by the accumulated estimate error
         *   - the range on screen is measured exactly, never trusted from its estimate
         *
         * Blocks are the anchor, not page numbers. Page numbers move as estimates are
         * refined; block indices do not, and the column round trip already depends on that.
         */
        const PageChunks = {
            /**
             * Blocks per range. 400 was tuned on a Markdown fixture; measured on two real
             * novels, the cost that matters is the page turn that crosses a boundary and
             * has to lay out the next range:
             *
             *   size    turn (ms)    cross (ms)         pages per range
             *            in-range    Xeelee / Matter    Xeelee / Matter
             *    200        1          18 /  20            7 /  16
             *    400        1          58 /  46           14 /  31
             *    800        2          74 /  84           28 /  62
             *   1600        3         201 / 172           55 / 124
             *
             * Amortised over the pages between crossings it is flat -- about 1.5-4 ms a
             * turn at every size -- so the choice is the worst case a reader feels against
             * how much of the book is laid out at once. 800 keeps that hitch under 100ms
             * while halving how often it happens, and doubles how far the scrollbar reaches,
             * since the scroll extent is the mounted range and nothing more. That last part
             * is a symptom, not a reason: a book-wide position control is the real answer.
             */
            size: 800,
            /** Blocks per range for a document being edited rather than a book (ensure). */
            editSize: 400,
            /** Pages per range: measured where known, estimated elsewhere. */
            counts: null,
            /** Which entries in counts came from a real layout. */
            measured: null,
            /** Pages per block, refined as ranges are measured. Seeds the estimates. */
            perBlock: 0.06,
            /**
             * The figure invalidate() goes back to. A property, not a module constant: the
             * selftest lifts this object out with new Function() and evaluates it alone, so
             * anything it reaches for from an enclosing scope is a ReferenceError there and
             * nowhere else.
             */
            seedPerBlock: 0.06,
            /** The range currently laid out, or -1. */
            mounted: -1,
            /** Blocks in the document, so the last (partial) range is not counted as full. */
            docBlocks: 0,

            /**
             * Range starts for a book, aligned to its chapters (bookRangeStarts), so a chapter
             * is laid out whole and its pages can be counted exactly. Only for the document they
             * were made for (_boundsDoc); anything else uses fixed-size ranges.
             */
            _bounds: null,
            _boundsDoc: null,
            setBounds: function (starts, docBlocksArr) {
                const ok = !!(starts && starts.length && starts[0] === 0);
                this._bounds = ok ? starts.slice() : null;
                this._boundsDoc = ok ? docBlocksArr : null;
                this.counts = null;
                this.measured = null;
                this.mounted = -1;
                this.perBlock = this.seedPerBlock;
            },
            bounds: function () {
                if (!this._bounds) return null;
                const dm = (typeof DocumentModel !== 'undefined') ? DocumentModel : null;
                return (dm && dm.blocks === this._boundsDoc) ? this._bounds : null;
            },

            chunkCount: function (nBlocks) {
                const b = this.bounds();
                if (b) return b.length;
                return Math.max(1, Math.ceil(Math.max(0, nBlocks | 0) / this.size));
            },

            chunkOfBlock: function (bi) {
                const b = this.bounds();
                if (b) {
                    let lo = 0, hi = b.length - 1;
                    const x = Math.max(0, bi | 0);
                    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (b[mid] <= x) lo = mid; else hi = mid - 1; }
                    return lo;
                }
                const c = Math.floor(Math.max(0, bi | 0) / this.size);
                return this.counts ? Math.min(c, this.counts.length - 1) : c;
            },

            firstBlockOfChunk: function (c) {
                const b = this.bounds();
                if (b) return b[Math.max(0, Math.min(c | 0, b.length - 1))];
                return Math.max(0, c | 0) * this.size;
            },

            /** One past the last block of a range. */
            endBlockOfChunk: function (c, nBlocks) {
                const total = (nBlocks !== undefined) ? (nBlocks | 0)
                    : (this.docBlocks > 0 ? this.docBlocks : (this.counts ? this.counts.length * this.size : 0));
                const b = this.bounds();
                if (b) return (c + 1 < b.length) ? b[c + 1] : total;
                return Math.min(total, this.firstBlockOfChunk(c) + this.size);
            },

            /** How many blocks a range really holds. The last one is short. */
            blocksInChunk: function (c) {
                return Math.max(1, this.endBlockOfChunk(c) - this.firstBlockOfChunk(c));
            },

            /** Build or resize the map. Existing measurements survive. */
            ensure: function (nBlocks) {
                // Books keep 800, tuned above for page turns. A document you edit pays for
                // the whole laid-out range on every structural change instead: an Enter in
                // 2-Col re-lays out every mounted block, 65 ms of a 115 ms keypress at 800
                // (measured 2026-09-29, Ed: "useless as an editor"). At 400 an Enter is
                // ~64 ms in all. 200 was faster (~48 ms) but a range then held about five
                // 2-Col pages, so ordinary paging crossed range boundaries, where estimated
                // page numbers can shift by one (pagination-browser failed forward-and-back).
                // typeof, not a bare reference: the selftest evaluates this object alone.
                const want = (typeof DocumentModel !== 'undefined' && DocumentModel && DocumentModel.kind !== 'epub')
                    ? this.editSize : 800;
                if (this.size !== want) {
                    this.size = want;
                    this.counts = null;
                    this.measured = null;
                    this.mounted = -1;
                    this.perBlock = this.seedPerBlock;
                }
                this.docBlocks = Math.max(0, nBlocks | 0);
                const n = this.chunkCount(nBlocks);
                if (!this.counts) { this.counts = []; this.measured = []; }
                while (this.counts.length < n) {
                    this.counts.push(this.estimateChunkPages(this.counts.length, nBlocks));
                    this.measured.push(false);
                }
                if (this.counts.length > n) {
                    this.counts.length = n;
                    this.measured.length = n;
                }
                return n;
            },

            /** Pages a range is expected to need, from its block count. */
            estimateChunkPages: function (c, nBlocks) {
                const blocks = (nBlocks === undefined)
                    ? this.blocksInChunk(c)
                    : Math.max(1, this.endBlockOfChunk(c, nBlocks) - this.firstBlockOfChunk(c));
                return Math.max(1, Math.round(blocks * this.perBlock));
            },

            /**
             * Record a real page count. Only this range's entry changes; every other
             * measurement is left alone, so the pages before the edit do not move.
             */
            setMeasured: function (c, pages) {
                if (!this.counts || c < 0 || c >= this.counts.length) return;
                this.counts[c] = Math.max(1, pages | 0);
                this.measured[c] = true;
                // Refine the estimate for ranges not yet laid out.
                // Each measured range contributes the blocks it actually holds. Adding a
                // full size for every one counts the last, short range as though it were
                // full: Matter ends on 376 blocks, so two measured ranges totalling 180
                // pages were divided by 1600 instead of 1176 and every unmeasured range was
                // estimated at 90 pages when the one that had been laid out took 121. The
                // book read 540 pages in one column and 708 in two, for the same text.
                let sumPages = 0, sumBlocks = 0;
                for (let i = 0; i < this.counts.length; i++) {
                    if (!this.measured[i]) continue;
                    sumPages += this.counts[i];
                    sumBlocks += this.blocksInChunk(i);
                }
                if (sumBlocks > 0) {
                    const next = Math.max(0.005, Math.min(1, sumPages / sumBlocks));
                    const changed = Math.abs(next - this.perBlock) > 1e-6;
                    this.perBlock = next;
                    // Ranges that have never been laid out follow the refined figure. Without
                    // this the total stayed at the seed estimate for every unmeasured range
                    // -- 203 pages reported for a document that is really about 106 -- and
                    // only converged as the reader happened to visit each range.
                    //
                    // Both directions. This was briefly a ratchet -- unmeasured ranges could
                    // only grow -- on the reasoning that an estimate which falls takes away
                    // a page the reader has already been shown. True, and not worth the
                    // price: an estimate that cannot come down never converges. Every range
                    // the reader has not visited stays at the seed (800 x 0.06 = 48 pages)
                    // while the measured ones say 20, so the total reads more than double
                    // the document and stays there, and a column switch cannot correct it.
                    // Measured [20,20,48,48] against a refined 0.025 pages per block.
                    //
                    // A total that is honestly wrong in both directions and converges beats
                    // one that is wrong in a flattering direction forever. What makes that
                    // acceptable is saying so: pageTotalIsApproximate marks the figure "~"
                    // until every range is real, which is the actual fix for "the page I was
                    // shown stopped existing" -- it was never a promise we could keep.
                    if (changed && this.counts) {
                        for (let i = 0; i < this.counts.length; i++) {
                            if (!this.measured[i]) this.counts[i] = this.estimateChunkPages(i);
                        }
                    }
                }
            },

            /**
             * Has every range been laid out, or is part of the total still a guess?
             *
             * The reader is told which. A page number derived from an estimate is not the
             * same promise as one derived from a layout, and printing both as a bare
             * integer is what made "go to page 263" landing on 256 look like a broken seek
             * rather than an error bar.
             */
            allMeasured: function () {
                if (!this.measured || !this.measured.length) return false;
                for (let i = 0; i < this.measured.length; i++) {
                    if (!this.measured[i]) return false;
                }
                return true;
            },

            /** Pages before range c. */
            prefixPages: function (c) {
                if (!this.counts) return 0;
                let n = 0;
                const end = Math.min(c | 0, this.counts.length);
                for (let i = 0; i < end; i++) n += this.counts[i] || 1;
                return n;
            },

            totalPages: function () {
                return this.prefixPages(this.counts ? this.counts.length : 0);
            },

            /** Which range holds a global page, and the page's index within it. */
            locatePage: function (p) {
                if (!this.counts || !this.counts.length) return { chunk: 0, local: 0 };
                let want = Math.max(0, p | 0);
                for (let i = 0; i < this.counts.length; i++) {
                    const n = this.counts[i] || 1;
                    if (want < n) return { chunk: i, local: want };
                    want -= n;
                }
                const last = this.counts.length - 1;
                return { chunk: last, local: (this.counts[last] || 1) - 1 };
            },

            /**
             * A structural edit. The range that changed loses its measurement -- its page
             * count really is unknown now -- and ranges after it shift if the block count
             * crossed a boundary. Everything else keeps what it measured, which is the rule
             * that stopped the viewport moving on every insert in the scrolling path.
             */
            spliceBlocks: function (atBlock, delta, nBlocksAfter) {
                if (!this.counts) return;
                const c = this.chunkOfBlock(atBlock);
                if (c >= 0 && c < this.measured.length) {
                    this.measured[c] = false;
                    this.counts[c] = this.estimateChunkPages(c, nBlocksAfter);
                }
                this.ensure(nBlocksAfter);
            },

            /**
             * Forget every page count.
             *
             * This was an empty function, which is not the same as "nothing needs doing":
             * a page count belongs to a layout, and one column's measurements describe
             * nothing about two. They survived a column switch, so the totals a reader saw
             * after switching were part measurement of the layout they had just left. It
             * also let each section of the selftest inherit the previous section's density.
             *
             * The seed goes back too. A refined pages-per-block is a fact about a document
             * *in a layout*, and carrying it across is the same mistake one level down.
             */
            invalidate: function () {
                this.counts = null;
                this.measured = null;
                this.mounted = -1;
                this.perBlock = this.seedPerBlock;
            },

            /**
             * The page counts no longer hold -- the page changed size, or the text re-broke --
             * but the range on screen is still the range on screen. For those, not
             * invalidate(): that also forgot which range was mounted while it stayed in the
             * DOM, and navigation then worked from "nothing mounted". After ZenMode made the
             * page taller in the middle of the Xeelee omnibus, Ctrl+Home and the scrubber
             * could not get back to the start and the page numbers were wrong until a tab
             * switch remounted the book (Ed, 2026-09-30). The refined pages-per-block is kept:
             * the range on screen is re-measured at the new size straight away and corrects
             * it, whereas going back to the seed made the total collapse (~5,458 on the omnibus).
             */
            invalidateCounts: function () {
                this.counts = null;
                this.measured = null;
            }
        };

        /**
         * Below this many blocks a paginated document is mounted whole, as before.
         * Windowing buys nothing on a normal note and every extra path is somewhere for a
         * bug to live, so it only engages where the cost is real.
         */
        const PAGE_WINDOW_MIN_BLOCKS = 800;

        /**
         * Page windowing is on.
         *
         * Held disabled for one commit while the column round trip was chased down. The
         * suspicion was a real off-by-one in the windowed anchoring; it was not. The app's
         * own telemetry showed goToPage running twice on a column switch -- "block 73 is on
         * page 4 of 230" and then "page 3 of 210" -- because the layout settles twice: once
         * for the new column count and again when the host finishes resizing the window to
         * that mode's saved geometry. The assertion was landing between the two.
         *
         * Both halves of that are now fixed. The test waits for the geometry to hold still
         * rather than sleeping, and goToPageHoldingBlock re-anchors itself if the geometry
         * moves under it, so the landing corrects instead of depending on some other caller
         * happening to re-run. That second part is the product fix: without it the round
         * trip was correct in one run and a page early in the next.
         */
                const PAGE_WINDOWING_ENABLED = true;

        function pageWindowingActive() {
            return PAGE_WINDOWING_ENABLED
                && isPaginatedLayout()
                && typeof DocumentModel !== 'undefined'
                && DocumentModel.blocks
                && DocumentModel.blocks.length >= PAGE_WINDOW_MIN_BLOCKS;
        }

        /**
         * Lay out one range of blocks and measure how many pages it really needs.
         *
         * The measurement is the point. An estimated page count for the range on screen is
         * the 2px page-boundary bug in another form: everything downstream -- the page
         * indicator, a page turn, the block a column switch anchors on -- is derived from
         * it, so it has to come from the layout rather than from arithmetic about it.
         */
        // Off-DOM chunk built on idle so a boundary turn can attach instead of building 800
        // blocks on the critical path. Invalidated whenever the document is replaced.
        let _warmPageChunk = null; // { index, nBlocks, frag }

        function clearWarmPageChunk() {
            _warmPageChunk = null;
        }
        /** A line's text changed: a range built from the old text must not be put on screen. */
        function warmPageChunkChanged(index) {
            if (_warmPageChunk && index >= _warmPageChunk.start && index < _warmPageChunk.end) _warmPageChunk = null;
        }

        function buildPageChunkFragment(c) {
            const n = DocumentModel.blocks.length;
            PageChunks.ensure(n);
            c = Math.max(0, Math.min(c | 0, PageChunks.counts.length - 1));
            const start = PageChunks.firstBlockOfChunk(c);
            const end = Math.min(n, PageChunks.endBlockOfChunk(c, n));
            const frag = bookBlockFragment(start, end);
            return { index: c, nBlocks: n, frag: frag, start: start, end: end };
        }

        /** Build neighbour chunk off-DOM after a turn (idle). No dual live mount. */
        function scheduleWarmAdjacentPageChunks() {
            if (!pageWindowingActive() || !editor) return;
            const mounted = PageChunks.mounted;
            if (!(mounted >= 0)) return;
            const nChunks = PageChunks.counts ? PageChunks.counts.length : 0;
            if (nChunks <= 1) return;
            const next = mounted + 1;
            const prev = mounted - 1;
            const target = (next < nChunks) ? next : ((prev >= 0) ? prev : -1);
            if (target < 0) return;
            if (_warmPageChunk && _warmPageChunk.index === target
                && _warmPageChunk.nBlocks === DocumentModel.blocks.length) return;
            const run = function () {
                try {
                    if (!pageWindowingActive()) return;
                    if (PageChunks.mounted !== mounted) return; // reader moved on
                    _warmPageChunk = buildPageChunkFragment(target);
                } catch (eW) { _warmPageChunk = null; }
            };
            if (typeof requestIdleCallback === 'function') {
                try { requestIdleCallback(run, { timeout: 400 }); return; } catch (eI) {}
            }
            setTimeout(run, 0);
        }

        function mountPageChunk(c) {
            if (!editor || !pageWindowingActive()) return false;
            // Same rebuild, same casualty as the scrolling window: everything below throws
            // the editor away, so a selection pointing into it has to be carried across.
            // Without this, dragging to select in Pages died the moment a chunk remounted --
            // the fix for scroll mode lives in the other mount path and never ran here.
            const _savedSel = (typeof captureSelectionForRemount === 'function')
                ? captureSelectionForRemount() : null;
            const n = DocumentModel.blocks.length;
            PageChunks.ensure(n);
            c = Math.max(0, Math.min(c | 0, PageChunks.counts.length - 1));

            let start;
            let end;
            // A selection spanning more than this chunk needs BOTH its ends in the DOM, and
            // Pages mounts exactly one 800-block range -- so scrolling to another range took
            // the anchor's blocks away and the selection lost its far end. That is the whole
            // reason selecting from section 33 back to section 1 failed while section 30
            // back to 1 worked: 30 is still inside chunk 0, 33 is not.
            const _span = (typeof selectionHoldSpan === 'function') ? selectionHoldSpan() : null;
            const _base0 = PageChunks.firstBlockOfChunk(c);
            const _base1 = Math.min(n, PageChunks.endBlockOfChunk(c, n));
            const _wide = !!(_span && (_span.lo < _base0 || _span.hi >= _base1));

            if (_wide) {
                // Mount the union of this range and the selection. Deliberately NOT reusing
                // the warm fragment and NOT recording a measured page count below: both of
                // those describe one chunk, and this is not one chunk. Page totals stay
                // estimates for the ranges involved rather than being taught a wrong number.
                start = Math.min(_base0, _span.lo);
                end = Math.max(_base1, Math.min(n, _span.hi + 1));
                const frag = bookBlockFragment(start, end);
                editor.innerHTML = '';
                editor.appendChild(frag);
            } else if (_warmPageChunk && _warmPageChunk.index === c
                && _warmPageChunk.nBlocks === n && _warmPageChunk.frag) {
                // Reuse idle-built fragment when it matches this chunk and document size.
                start = _warmPageChunk.start;
                end = _warmPageChunk.end;
                editor.innerHTML = '';
                editor.appendChild(_warmPageChunk.frag);
                _warmPageChunk = null;
            } else {
                const built = buildPageChunkFragment(c);
                start = built.start;
                end = built.end;
                editor.innerHTML = '';
                editor.appendChild(built.frag);
                if (_warmPageChunk && _warmPageChunk.index === c) _warmPageChunk = null;
            }
            PageChunks.mounted = c;
            if (window.__tzDebugLog) {
                try {
                    window.showDebugTelemetry('mountPageChunk ' + c + ' blocks ' + start + '..' +
                        (end - 1));
                } catch (eT) {}
            }

            // The book's text size before the range is laid out, so the one layout below is
            // the final one (normaliseBookTextSize: computed styles only).
            try { if (typeof normaliseBookTextSize === 'function') normaliseBookTextSize(true); } catch (eTs) {}
            // One relayout after attach (was two — second only repeated measure work).
            try { PageGeometry.relayout(); } catch (eG) {}
            // Only when the mount really is this chunk. localCount() over a widened mount
            // counts pages for a different amount of document, and teaching that to the
            // chunk as a measured figure would corrupt the page totals -- the one number
            // the reader is told is exact.
            if (!_wide) PageChunks.setMeasured(c, PageGeometry.localCount());

            if (!currentActiveBlock || !editor.contains(currentActiveBlock)) {
                currentActiveBlock = editor.querySelector('.block');
            }
            try {
                if (typeof restoreSelectionAfterRemount === 'function')
                    restoreSelectionAfterRemount(_savedSel);
            } catch (eSel) {}
            try { repaintFindHighlights(); } catch (eF) {}
            // Remount wiped .tz-marked and Highlight ranges — put them back now.
            try { repaintMarkSurface(); } catch (eMk) {}
            // Book text-size normalise off the turn path — it was full reflow on every boundary.
            // After it rewrites text nodes, annotation ranges must be rebuilt again.
            try {
                if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub') {
                    const norm = function () {
                        try {
                            if (typeof scheduleNormaliseBookTextSize === 'function')
                                scheduleNormaliseBookTextSize();
                            else if (typeof normaliseBookTextSize === 'function')
                                normaliseBookTextSize();
                        } catch (eN) {}
                        try { repaintMarkSurface(); } catch (eMk2) {}
                    };
                    if (typeof requestAnimationFrame === 'function')
                        requestAnimationFrame(function () { setTimeout(norm, 0); });
                    else setTimeout(norm, 0);
                }
            } catch (eN2) {}
            scheduleWarmAdjacentPageChunks();
            return true;
        }


        /**
         * Make sure a large paginated document is windowed, whatever route got it here.
         *
         * syncPaginationClass only fires on a transition -- `if (on === was) return` -- so a
         * session restored straight into Pages never passed through it and mounted the whole
         * document every launch. Since that is the state a reader actually saves, the
         * transition hook alone would have missed the common case entirely.
         */
        function ensurePageWindow() {
            try {
                if (!pageWindowingActive()) return false;
                const mountedBlocks = editor ? editor.querySelectorAll('.block').length : 0;
                if (PageChunks.mounted >= 0 && mountedBlocks <= Math.max(PageChunks.size, PageChunks.blocksInChunk(PageChunks.mounted))) return false;
                DocumentModel.virtEnabled = false;
                unbindVirtScroll();
                PageChunks.ensure(DocumentModel.blocks.length);
                const line = (typeof _stickyLineCache !== 'undefined' && _stickyLineCache)
                    ? _stickyLineCache : 1;
                const anchor = modelLocationFromDocumentLine(Math.max(1, line | 0)).blockIndex;
                const ok = mountPageChunk(PageChunks.chunkOfBlock(anchor));
                // The numbers on screen were counted over the whole document; recount.
                try { updatePageIndicator(); } catch (eI) {}
                return ok;
            } catch (e) {
                window.showDebugTelemetry('ensurePageWindow: ' + e.message);
                return false;
            }
        }

        const PageMap = {
            width: function () {
                return PageGeometry.stride();
            },

            /**
             * Pages in the mounted range only, measured from the layout every time.
             *
             * The measurement is also written back to the map. A single reading taken when
             * the range was mounted went stale the moment anything reflowed -- a column
             * change, a font change, a window resize -- and a stale count for the range on
             * screen poisons every global page number after it: chunk 0 recorded as 1 page
             * made the second range start at page 1, so turning past its end reported page 1
             * of a document the reader was ten pages into.
             */
            localCount: function () {
                if (!isPaginatedLayout() || !editor) return 0;
                const n = PageGeometry.localCount();
                if (pageWindowingActive() && PageChunks.mounted >= 0) {
                    if (PageChunks.counts && PageChunks.counts[PageChunks.mounted] !== n) {
                        PageChunks.setMeasured(PageChunks.mounted, n);
                    }
                }
                return n;
            },

            /** Page within the mounted range only. */
            localCurrent: function () {
                if (!isPaginatedLayout() || !editor) return 0;
                return PageGeometry.localIndex();
            },

            count: function () {
                if (!isPaginatedLayout() || !editor) return 0;
                if (!pageWindowingActive()) return this.localCount();
                PageChunks.ensure(DocumentModel.blocks.length);
                // Never report a total below the page actually on screen. Ranges that have
                // not been laid out are estimates, and an estimate that undershoots turned
                // the total into a clamp: "10 pages, currently 7" then a page turn clamped
                // to 9 and the way back landed somewhere else.
                const floor = PageChunks.prefixPages(PageChunks.mounted) + this.localCount();
                return Math.max(1, PageChunks.totalPages(), floor);
            },

            current: function () {
                if (!isPaginatedLayout() || !editor) return 0;
                if (!pageWindowingActive()) return this.localCurrent();
                return PageChunks.prefixPages(PageChunks.mounted) + this.localCurrent();
            },

            /**
             * Which page a model block sits on.
             *
             * Measured when its range is the one on screen. For a block in a range that is
             * not laid out, place it proportionally inside that range's page budget
             * (height-weighted when the model has heights, otherwise by block index).
             *
             * The old answer was "always the range start" — an honest lower bound for a
             * single anchor, and a disaster for the scrubber: every mark in an unvisited
             * chapter stacked on one tick at the chapter head, so the track looked like a
             * map of the book and was not. Estimates still move as ranges are measured
             * (see PageChunks), but marks no longer pretend to share one page.
             */
            pageOfBlock: function (bi) {
                if (!pageWindowingActive()) {
                    const p0 = twoColPageOfElement(elementForModelIndex(bi));
                    return (p0 == null) ? this.current() : p0;
                }
                PageChunks.ensure(DocumentModel.blocks.length);
                const c = PageChunks.chunkOfBlock(bi);
                const base = PageChunks.prefixPages(c);
                if (c === PageChunks.mounted) {
                    const p = twoColPageOfElement(elementForModelIndex(bi));
                    return (p == null) ? this.current() : base + p;
                }
                const first = PageChunks.firstBlockOfChunk(c);
                const nBlocks = Math.max(1, PageChunks.blocksInChunk(c));
                const nPages = Math.max(1, (PageChunks.counts && PageChunks.counts[c]) || 1);
                let frac = Math.max(0, Math.min(0.9999,
                    (Math.max(0, (bi | 0) - first)) / nBlocks));
                // Prefer height mass when the model has it: a 30-line fence is not one row.
                try {
                    if (typeof DocumentModel !== 'undefined' && DocumentModel.prefixHeight) {
                        const end = first + nBlocks;
                        const y0 = DocumentModel.prefixHeight(first);
                        const span = DocumentModel.prefixHeight(end) - y0;
                        if (span > 0) {
                            const y = DocumentModel.prefixHeight(
                                Math.min(Math.max(bi | 0, first), end - 1)) - y0;
                            frac = Math.max(0, Math.min(0.9999, y / span));
                        }
                    }
                } catch (eH) { /* keep block-index frac */ }
                const local = Math.min(nPages - 1, Math.floor(frac * nPages));
                return base + local;
            },

            goto: function (n) {
                if (!isPaginatedLayout() || !editor) return false;
                if (!(PageGeometry._stride > 0)) PageGeometry.relayout();
                const last = this.count() - 1;
                n = Math.max(0, Math.min(last, n | 0));

                if (!pageWindowingActive()) {
                    PageGeometry.go(n);
                    currentTwoColPage = n;
                    updatePageIndicator();
                    return true;
                }

                // Mounting re-measures the range, so its page count -- and every global
                // number after it -- can change. Resolve the target again against the map as
                // it now stands, and keep going until the answer stops moving.
                //
                // This used to resolve exactly once and then give up: if re-measuring moved
                // page n into a *different* range, it applied the local index from the stale
                // estimate to the range it had just mounted. Asking the scrubber for page
                // 2101 landed on 1960, and asking it for the title page landed 431 pages in.
                // The page turn that followed then reported the true number, so a single
                // press appeared to jump hundreds of pages -- which is how this was
                // reported, and why it looked like a broken Page Up rather than a broken
                // seek. Each mount measures one more range, so this tightens rather than
                // oscillates; the bound is only there so a pathological map cannot spin.
                let loc = PageChunks.locatePage(n);
                for (let tries = 0; tries < 4 && loc.chunk !== PageChunks.mounted; tries++) {
                    mountPageChunk(loc.chunk);
                    loc = PageChunks.locatePage(n);
                }
                if (loc.chunk !== PageChunks.mounted) {
                    // Still disagreeing after four measurements: land inside the range that
                    // is actually mounted rather than at an index belonging to another one.
                    return this.gotoLocal(Math.max(0, Math.min(loc.local, this.localCount() - 1)));
                }
                // A false here means the geometry was not ready, not that the page does not
                // exist. One relayout and one retry, because the caller has no better
                // information than we do and silently landing at the front of the book is
                // the failure this replaced.
                if (this.gotoLocal(loc.local) !== false) return true;
                try { PageGeometry.relayout(); } catch (e) {}
                return this.gotoLocal(loc.local);
            },

            /**
             * A page turn by the reader. This is what moves the reading anchor; switching
             * columns must not, or the anchor decays: a switch lands you at the start of
             * the page holding your content, so re-reading the anchor from the new view
             * replaces "what I was reading" with "the top of its page", and switching back
             * lands a page earlier every time.
             */
            step: function (dir) {
                // A page turn is the reader's latest word on where they are: any programmatic
                // jump still settling (an open, a resume, a column switch) is superseded, or it
                // lands after the turn and takes it back. The first PageDown after opening a
                // book was lost exactly so -- turned to spread 1, re-landed on spread 0 within
                // the same frame (2026-10-01).
                try { if (typeof cancelPendingGoto === 'function') cancelPendingGoto(); } catch (eCg) {}
                let ok;
                if (!pageWindowingActive()) {
                    ok = this.goto(this.current() + (dir < 0 ? -1 : 1));
                } else {
                    // A page turn is "the next page", not "global page N + 1".
                    //
                    // Global numbers are part estimate while ranges are unmeasured, so
                    // routing a turn through them made the turn inherit the estimate error:
                    // forward then back did not return, and in 1-column every turn landed on
                    // offset 0. Within the mounted range this is exact arithmetic on a
                    // measured page count, and crossing a boundary lands on the neighbouring
                    // range's first or last page -- which is precisely where you came from.
                    ok = this.stepLocal(dir < 0 ? -1 : 1);
                }
                if (ok) {
                    const t = topLeftModelIndexTwoCol();
                    if (t >= 0) _readingAnchor = t;
                    try { scheduleWarmAdjacentPageChunks(); } catch (eW) {}
                }
                return ok;
            },

            /** One page forward or back, crossing into the neighbouring range at the edge. */
            stepLocal: function (dir) {
                if (!isPaginatedLayout() || !editor) return false;
                PageChunks.ensure(DocumentModel.blocks.length);
                const from = this.localCurrent();
                const target = from + dir;
                if (target >= 0 && target < this.localCount()) {
                    // A turn that lands back where it started is not a turn.
                    //
                    // The page count and the seek derive from different numbers -- the
                    // content extent and the scrollable range -- and any disagreement
                    // between them used to trap the reader here forever: the target looked
                    // in range, the seek clamped back, success was reported, and the branch
                    // that crosses into the next range below was never reached. The clamp
                    // that caused it is fixed, but this is the safety net: whatever the
                    // geometry decides, paging forward cannot stand still.
                    if (this.gotoLocal(target) && this.localCurrent() !== from) return true;
                }
                const c = PageChunks.mounted + dir;
                if (c < 0 || c >= PageChunks.counts.length) return false;
                mountPageChunk(c);
                return this.gotoLocal(dir < 0 ? this.localCount() - 1 : 0);
            },

            /** Scroll to a page within the mounted range. */
            gotoLocal: function (local) {
                if (!isPaginatedLayout() || !editor) return false;
                // Do not relayout on every turn — that reflows multicol mid-read.
                // Geometry is locked on enter/remount/resize only.
                if (!(PageGeometry._stride > 0)) PageGeometry.relayout();
                const l = Math.max(0, Math.min(local | 0, PageGeometry.localCount() - 1));
                PageGeometry.go(l);
                currentTwoColPage = pageWindowingActive()
                    ? PageChunks.prefixPages(PageChunks.mounted) + l
                    : l;
                updatePageIndicator();
                // No mark repaint here: same mounted DOM, ribbons/ticks still valid.
                // Remount paths (mountPageChunk, text normalise, goToPage after mount)
                // call repaintMarkSurface when nodes are actually replaced.
                return true;
            },

            /** Page offsets within the mounted range. Used by the tests to check alignment. */
            get pages() {
                const w = this.width(), c = this.localCount(), out = [];
                const max = PageGeometry.maxScroll();
                for (let i = 0; i < c; i++) out.push({ offset: Math.min(i * w, max) });
                return out;
            },

            ensure: function () { return this.count() > 0; },
            invalidate: function () { }
        };

        // --- Column position memory -------------------------------------------------
        //
        // "Going back to the original column mode without making any changes returns you
        // to the original layout and position." That is delivered by the reading anchor and
        // the round trip is asserted by twocol-anchoring-browser -- there is no separate
        // per-column memory of the scroll position. One was scaffolded here (_colMemory,
        // _colMemoryDirty, noteUserMovement on every scroll) and nothing ever read it, so it
        // is gone; only the programmatic-scroll window below is real.
        let _progScrollUntil = 0;
        window.getProgScrollUntil = function() { return _progScrollUntil; };

        /** Scrolls we cause ourselves must not count as the reader moving. */
        window.markProgrammaticScroll = function(ms) { _progScrollUntil = Date.now() + (ms || 600); };
        function markProgrammaticScroll(ms) { window.markProgrammaticScroll(ms); }


        /**
         * Run a correction repeatedly over the second or so after a column switch.
         *
         * Switching columns remounts the whole document, and the column flow keeps moving
         * while thousands of block heights resolve. A chain of animation frames is not
         * enough: it finishes within ~150ms, long before the layout is final, and a value
         * that is merely stale looks perfectly stable while it does. These delays keep
         * checking well past that, at a cost of a handful of measurements.
         */
        // Fewer passes than the old 10×/1.5s chain: enough for multicol reflow to settle,
        // without re-anchoring for a full second and a half after every column switch.
        // A new schedule cancels prior ones so stacked switches do not fight.
        const COLUMN_SETTLE_DELAYS_MS = [0, 50, 150, 400];
        let _columnSettleGen = 0;
        function scheduleColumnSettle(fn) {
            const gen = ++_columnSettleGen;
            COLUMN_SETTLE_DELAYS_MS.forEach(function (d) {
                setTimeout(function () {
                    if (gen !== _columnSettleGen) return;
                    try { fn(); } catch (e) {}
                }, d);
            });
        }


        /**
         * Keep the anchor line's page correct while the column layout settles.
         *
         * Never exits early on "the value did not change": right after the switch the page
         * is wrong AND unchanging, because the layout it was measured against has not
         * finished. That looked stable and stopped several pages short of the target.
         */
        /**
         * You were on a page. Work out which page holds the same content in the layout you
         * just switched to, and go there.
         *
         * The wait exists only because the layout being measured does not exist yet:
         * switching turns virtualisation off and remounts the document. It goes once, when
         * the columns are there, and stops.
         *
         * Only the latest call wins. Search jumps, resume-at, and column switches used to
         * stack concurrent chains; book font normalisation keeps changing scrollWidth, so
         * each chain's "geometry moved → re-anchor" fought the others (page 13 ↔ 141 forever).
         */
        let _gotoBlockGen = 0;
        let _gotoRecheckTimer = null;

        // A character to land on instead of the block's first line, bound to ONE jump by its
        // generation. Only applySpacing sets it, straight after starting that jump; any
        // other caller starts a new generation and so never sees it. Falls back to the block
        // if the node has left the DOM.
        let _gotoText = null;
        function holdTextForCurrentGoto(pos) {
            _gotoText = (pos && pos.node) ? { gen: _gotoBlockGen, node: pos.node, offset: pos.offset | 0, block: pos.block, inBlock: pos.inBlock } : null;
        }
        /**
         * Land this jump on the LAST character of its block rather than its first line. For the
         * end of the book: the page holding the last block is only the last page when that block
         * fits on one. Alice (Project Gutenberg) ends in one block holding the whole licence, 11
         * pages long, so dragging the scrubber to the end stopped on page 97 of 108 -- where the
         * licence starts (Ed, 2026-09-30). Resolved when the jump measures, since the block may
         * not be mounted when it is asked for.
         */
        function holdBlockEndForCurrentGoto() {
            _gotoText = { gen: _gotoBlockGen, end: true };
        }
        function lastCharRangeOfBlock(block) {
            const el = elementForModelIndex(block);
            if (!el) return null;
            const nodes = [];
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
            // Last visible character: whitespace between elements has no box to measure.
            for (let k = nodes.length - 1; k >= 0; k--) {
                const s = nodes[k].nodeValue || '';
                for (let i = s.length - 1; i >= 0; i--) {
                    if (/\S/.test(s[i])) {
                        const r = document.createRange();
                        r.setStart(nodes[k], i);
                        r.setEnd(nodes[k], i + 1);
                        return r;
                    }
                }
            }
            return null;
        }
        function gotoTextRange(gen, block) {
            const t = _gotoText;
            if (t && t.end && t.gen === gen) {
                try { return lastCharRangeOfBlock(block); } catch (eE) { return null; }
            }
            if (t && t.gen === gen) reviveTextPosition(t);
            if (!t || t.gen !== gen || !t.node || !t.node.isConnected) return null;
            try {
                const len = (t.node.nodeValue || '').length;
                if (!len) return null;
                const i = Math.min(t.offset, len - 1);
                const r = document.createRange();
                r.setStart(t.node, i);
                r.setEnd(t.node, i + 1);
                return r;
            } catch (e) { return null; }
        }

        /**
         * The document is being replaced: nothing remembered about where the reader was in
         * it applies to the next one.
         *
         * _readingAnchor is a block index, and a block index means nothing in another book.
         * Opening a book at page 1 never sets it -- only a resume, a page turn or a jump do --
         * so the previous book's anchor survived, and the next remount (a column switch, a
         * layout change) put the new book on the previous book's block: Hilldiggers on
         * Prador Moon's Ln 112. A book opened at a remembered block overwrote the anchor
         * with its own, which is why only a book sitting on its first page showed it.
         * Pending rechecks from a jump are retired with it for the same reason.
         */
        /** Retire any goToPageHoldingBlock still settling, keeping the reading anchor. */
        function cancelPendingGoto() {
            _gotoBlockGen++;
            if (_gotoRecheckTimer) {
                try { clearTimeout(_gotoRecheckTimer); } catch (eT) {}
                _gotoRecheckTimer = null;
            }
        }

        function forgetReadingAnchor() {
            _gotoBlockGen++;
            if (_gotoRecheckTimer) {
                try { clearTimeout(_gotoRecheckTimer); } catch (eT) {}
                _gotoRecheckTimer = null;
            }
            _readingAnchor = -1;
            _spacingText = null;
            _returnJumpBlock = -1;      // a place in the old document is nowhere in the new one
        }

        function goToPageHoldingBlock(anchorBlock, tries, lastWidth, gen) {
            const isTopLevel = (tries == null && gen == null);
            if (isTopLevel) {
                _gotoBlockGen++;
                _readingAnchor = anchorBlock;
                if (_gotoRecheckTimer) {
                    try { clearTimeout(_gotoRecheckTimer); } catch (eT) {}
                    _gotoRecheckTimer = null;
                }
            }
            if (gen == null) gen = _gotoBlockGen;
            tries = (tries == null) ? 40 : tries;
            if (tries <= 0) return;
            requestAnimationFrame(function () {
                if (gen !== _gotoBlockGen) return; // superseded by a newer jump
                if (!isPaginatedLayout() || !editor) return;

                // The block has to be laid out before its page can be measured. Under
                // windowing only one range is, and asking for a page in a range that is not
                // mounted can only return that range's first page -- so a column switch
                // anchored on block 140 landed in the range holding block 800, wherever the
                // window happened to be. Mount the anchor's range first; if that changes the
                // layout the width check below will simply wait another frame.
                try {
                    if (pageWindowingActive()) {
                        PageChunks.ensure(DocumentModel.blocks.length);
                        const want = PageChunks.chunkOfBlock(anchorBlock);
                        if (want !== PageChunks.mounted) {
                            mountPageChunk(want);
                            goToPageHoldingBlock(anchorBlock, tries - 1, null, gen);
                            return;
                        }
                    }
                } catch (eW) {}

                // Wait for the relayout to finish before asking anything about it. The flow
                // keeps growing while the remounted blocks lay out, and asking too early
                // answers against the layout being replaced: switching 2-col to 1-col
                // returned the 2-column page number, so the view never moved.
                //
                // scrollWidth alone is not the relayout. A page is clientWidth + gap wide,
                // and a column switch asks the host to resize the window, so clientWidth
                // changes after the switch and on its own schedule. scrollWidth could hold
                // still across a frame while the viewport was still moving -- the block was
                // then measured onto a page the layout was about to renumber, which is the
                // off-by-one that had a 2-col -> 1-col -> 2-col round trip come back a page
                // early. Wait on everything the page geometry is derived from.
                const w = editor.scrollWidth + 'x' + editor.clientWidth + 'x' + editor.clientHeight;
                if (w !== lastWidth) {
                    goToPageHoldingBlock(anchorBlock, tries - 1, w, gen);
                    return;
                }

                // Go by the page the block is measurably on, in the range that is mounted.
                //
                // Routing this through a global page number was wrong in a way that only
                // showed up under windowing: pageOfBlock measures a LOCAL page and adds the
                // prefix, goto() then resolves that number against the counts as they stand
                // -- and the mounted range had just been re-measured for the new column
                // count, so its page count shrank and the same number resolved into a
                // different range. A switch anchored on block 140 landed on block 800.
                // Locally there is nothing to disagree with.
                // twoColPageOfElement only reads getBoundingClientRect, which a Range has
                // too, so measuring the character uses exactly the page math below.
                const textHere = gotoTextRange(gen, anchorBlock);
                if (pageWindowingActive()) {
                    const el = textHere || elementForModelIndex(anchorBlock);
                    const lp = twoColPageOfElement(el);
                    PageMap.gotoLocal(lp == null ? 0 : lp);
                } else {
                    const tp = textHere ? twoColPageOfElement(textHere) : null;
                    const want = (tp != null) ? tp : PageMap.pageOfBlock(anchorBlock);
                    PageMap.goto(want);
                }
                // This block is what the reader asked to see, so it is the reading
                // position. Recording it here means a later width change re-derives from
                // it rather than from whatever happens to be on screen afterwards.
                _readingAnchor = anchorBlock;
                window.showDebugTelemetry('goToPage: block ' + anchorBlock + ' is on page ' +
                    PageMap.current() + ' of ' + PageMap.count());

                // Ranges are over live DOM; remount/page turn/column switch invalidates them.
                // mountPageChunk already repaints, but goToPage without a remount does not.
                try { repaintFindHighlights(); } catch (eF0) {}
                try { repaintMarkSurface(); } catch (eMk0) {}

                // One late correction only. Book text normalise rewrites font-size and
                // changes scrollWidth for hundreds of ms; re-entering the full 40-frame wait
                // on every wobble fought concurrent resume/search jumps forever.
                const settledKey = editor.scrollWidth + 'x' + editor.clientWidth +
                    'x' + editor.clientHeight;
                if (_gotoRecheckTimer) {
                    try { clearTimeout(_gotoRecheckTimer); } catch (eT2) {}
                }
                _gotoRecheckTimer = setTimeout(function () {
                    _gotoRecheckTimer = null;
                    try {
                        if (gen !== _gotoBlockGen) return;
                        if (!isPaginatedLayout() || !editor) return;
                        const nowKey = editor.scrollWidth + 'x' + editor.clientWidth +
                            'x' + editor.clientHeight;
                        // Same generation, same target: only re-measure local page, do not
                        // start a brand-new multi-frame chain (that was the thrash fuel).
                        // Same target as the landing, or this re-lands on the block.
                        const textThere = gotoTextRange(gen, anchorBlock);
                        if (pageWindowingActive()) {
                            const el2 = textThere || elementForModelIndex(anchorBlock);
                            if (el2) {
                                const lp2 = twoColPageOfElement(el2);
                                if (lp2 != null) PageMap.gotoLocal(lp2);
                            }
                        } else if (nowKey !== settledKey) {
                            const tp2 = textThere ? twoColPageOfElement(textThere) : null;
                            PageMap.goto((tp2 != null) ? tp2 : PageMap.pageOfBlock(anchorBlock));
                        }
                        try { repaintFindHighlights(); } catch (eF1) {}
                        try { repaintMarkSurface(); } catch (eMk1) {}
                    } catch (eR) {}
                }, 280);
            });
        }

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
                try { if (typeof updateSearchSidebar === 'function') updateSearchSidebar(); } catch (eS) {}
                try { if (typeof updateSidebarSearchCount === 'function') updateSidebarSearchCount(); } catch (eC) {}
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
            if (typeof DocumentModel !== 'undefined' && DocumentModel.blocks && DocumentModel.blocks.length) {
                // A book is searched by its text. Its raw is HTML, so searching that would
                // match class names and hrefs -- and would do it invisibly, since a hit
                // inside an attribute has no on-screen position to scroll to.
                if (DocumentModel.kind === 'epub') {
                    return { haystack: DocumentModel.toPlainText(), map: null, kind: 'model' };
                }
                try { DocumentModel.syncMountedToModel(); } catch (eS) {}
                try {
                    if (typeof flushActiveBlockToRaw === 'function') flushActiveBlockToRaw();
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
            const blocks = (typeof DocumentModel !== 'undefined' && DocumentModel.blocks)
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
            if (!editor || typeof DocumentModel === 'undefined') return false;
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
                        const sel = window.getSelection();
                        sel.removeAllRanges();
                        sel.addRange(active.cloneRange());
                    } catch (eSel) {}
                }
                return true;
            }
            return false;
        }

        /**
         * Virt find: scroll/mount the block that owns the model match, then highlight the
         * query in that block's rendered text (best-effort when raw ≠ visual).
         */
        /**
         * Exactly one block carries .focused at a time.
         *
         * The search reveals added it to the block they landed on and never removed it from
         * the one before, so every jump left another permanently shaded row behind: line 3
         * stayed lit from the first jump while the caret was on line 12. updateActiveBlock
         * only clears the class from currentActiveBlock when the caret moves, which cannot
         * help once a second block has been given it directly.
         */
        function setFocusedBlock(el) {
            try {
                const lit = editor.querySelectorAll('.block.focused');
                for (let i = 0; i < lit.length; i++) {
                    if (lit[i] !== el) lit[i].classList.remove('focused');
                }
            } catch (e) {}
            if (el && el.classList) {
                // We must add .focused so Focus Mode (F8) can keep this block opaque.
                // The gray wash is already suppressed by CSS in reader/book mode via transparent bg.
                try {
                    el.classList.add('focused');
                } catch (e2) {}
                currentActiveBlock = el;
            }
        }

        function applyPageModeHeight() {
            if (!editor) return;
            if (!isPaginatedLayout()) {
                try { PageGeometry.clear(); } catch (e0) {}
                return;
            }
            try { PageGeometry.relayout(); } catch (e1) {}
        }

        try { bindPageScrubber(); } catch (eB) {}

        window.addEventListener('resize', function () {
            try {
                if (!isPaginatedLayout()) return;
                const page = PageGeometry.localIndex();
                PageGeometry.relayout();
                PageGeometry.go(page);
                updatePageIndicator();
            } catch (e) {}
        });

        function revealModelMatch(match, navigate, noFocus) {
            window.__tzSearchMoved = true;   // the reader has been taken to a hit (commitSearchFocus)
            if (!match || typeof DocumentModel === 'undefined') return;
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
                if (typeof rememberStickyLine === 'function') rememberStickyLine(matchLine);
            } catch (eSt) {}

            // Image-only block: match is in the markdown path, not visible text.
            // Never call highlightModelMatchInMountedDom — when currentRange is -1 it used
            // to scroll to ranges[0] (first mounted text hit) and yank the view to the top.
            //
            // Prefer ensureModelBlockVisible(blockIdx), not goToModelBlock (which runs
            // syncSearchIndexToLocation and can re-point find at a nearby text "scroll").
            try {
                if (matchIsImageOnly(match, blockIdx)) {
                    if (window.markProgrammaticScroll) window.markProgrammaticScroll(800);
                    if (isPaginatedLayout()) {
                        if (typeof goToPageHoldingBlock === 'function') {
                            goToPageHoldingBlock(blockIdx);
                        }
                    } else if (typeof ensureModelBlockVisible === 'function') {
                        ensureModelBlockVisible(blockIdx, { topPad: 48 });
                        // Image intrinsic size often arrives late; settle once more.
                        requestAnimationFrame(function () {
                            try { ensureModelBlockVisible(blockIdx, { topPad: 48 }); } catch (e2) {}
                        });
                    } else if (typeof restoreStickyDocumentLine === 'function') {
                        restoreStickyDocumentLine(matchLine, true);
                    }
                    try {
                        if (typeof _readingAnchor !== 'undefined') _readingAnchor = blockIdx;
                    } catch (eA) {}
                    const elImg = (typeof elementForModelIndex === 'function')
                        ? elementForModelIndex(blockIdx) : null;
                    if (elImg) {
                        try { setFocusedBlock(elImg); } catch (eF) { currentActiveBlock = elImg; }
                    }
                    try { pinStatusLineAfterJump(matchLine); } catch (eStI) {}
                    if (navigate) {
                        try { flashMarkFocus(blockIdx); } catch (eFl) {}
                    }
                    return;
                }
            } catch (eImg) {}

            // Paginated views do not scroll mainContainer at all -- it is overflow-hidden
            // and the editor scrolls sideways -- so setting scrollTop here did nothing and
            // clicking a search result left the view wherever it was. Same defect the
            // outline had, same fix: use the navigation the current layout actually uses.
            if (isPaginatedLayout()) {
                goToPageHoldingBlock(blockIdx);
                const el = elementForModelIndex(blockIdx);
                if (el) currentActiveBlock = el;
                // Highlight after the page turn has a chance to mount the right chunk.
                // One delayed paint is enough; a spray of timeouts stacked with resume-at
                // and external_find retries was part of the page thrash.
                const paintPage = function () {
                    try { highlightModelMatchInMountedDom(match, navigate); } catch (e) {}
                };
                paintPage();
                requestAnimationFrame(function () { setTimeout(paintPage, 120); });
                try { pinStatusLineAfterJump(matchLine); } catch (eStP) {}
                if (navigate) {
                    try { flashMarkFocus(blockIdx); } catch (eFl) {}
                }
                return;
            }

            // Scrolling view: hand it to the sticky-line restore rather than seeding
            // scrollTop and remounting. The remount rebuilds the virtual spacers, the
            // document height collapses for a frame and the browser clamps the scroll back
            // to 0 -- so clicking a result moved the caret and left the view where it was.
            // Exactly the defect the outline had; this is the same path.
            try {
                restoreStickyDocumentLine(matchLine, noFocus);
                const el0 = elementForModelIndex(blockIdx);
                if (el0) {
                    setFocusedBlock(el0);
                }
                // Must paint after restore — early return used to leave the sidebar
                // correct and the document with no CSS Highlight at all.
                const paintScroll = function () {
                    try { highlightModelMatchInMountedDom(match, navigate); } catch (eP) {}
                };
                paintScroll();
                requestAnimationFrame(function () { setTimeout(paintScroll, 80); });
                try { pinStatusLineAfterJump(matchLine); } catch (eSt0) {}
                if (navigate) {
                    try { flashMarkFocus(blockIdx); } catch (eFl) {}
                }
                return;
            } catch (eScr) {}
            // Suppress refreshFindAfterVirtMount re-entry while we intentionally remount
            findState._revealing = true;
            try { mountVirtWindow(true); } catch (eM) {}
            findState._revealing = false;

            const blockEl = editor
                ? editor.querySelector('.block[data-model-index="' + blockIdx + '"]')
                : null;
            if (blockEl) setFocusedBlock(blockEl);
            const ok = highlightModelMatchInMountedDom(match, navigate);
            if (!ok) {
                // Query only in markdown (e.g. "**") — still bring the block into view
                try {
                    if (blockEl && blockEl.scrollIntoView) {
                        blockEl.scrollIntoView({ block: 'center', behavior: 'auto' });
                    }
                } catch (eV) {}
            }
            try { pinStatusLineAfterJump(matchLine); } catch (eSt) {}
            if (navigate) {
                try { flashMarkFocus(blockIdx); } catch (eFl) {}
            }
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
            if (findState._revealing) return;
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
                    if (typeof sourceEditor !== 'undefined' && sourceEditor && sourceEditor.style.display !== 'none') {
                        sourceEditor.focus();
                    }
                } else {
                    // Showing Outline or Marks, or leaving Search without going to a hit, is not
                    // a move: the caret stays, or goes back, where it was. It went to the start
                    // of the line, and the next letter was typed there (0.33.6).
                    const moved = window.__tzSearchMoved;
                    window.__tzSearchMoved = false;
                    const a = document.activeElement;
                    if (a === editor && caretIsInMountedLine(window.getSelection())) return;
                    if (!moved && _editorCaretMemory) {
                        returnFocusToText(document.getElementById('sidebar'));
                        return;
                    }
                    // Use _stickyLineCache to find the block to focus.
                    // It was updated by revealModelMatch during search navigation.
                    let handled = false;
                    if (typeof _stickyLineCache !== 'undefined' && _stickyLineCache >= 1
                        && typeof modelLocationFromDocumentLine === 'function'
                        && typeof editor !== 'undefined' && editor) {
                        try {
                            const loc = modelLocationFromDocumentLine(_stickyLineCache);
                            const el = editor.querySelector('.block[data-model-index="' + loc.blockIndex + '"]');
                            if (el && typeof focusBlock === 'function') {
                                focusBlock(el, 0);
                                handled = true;
                            }
                        } catch (eSticky) {}
                    }
                    if (!handled) {
                        if (typeof focusEditorNoScroll === 'function') {
                            focusEditorNoScroll();
                        }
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
                    if (typeof hardLineFromPreviewViewport === 'function' && state.mode !== 'source') {
                        const view = hardLineFromPreviewViewport() | 0;
                        if (view > 1) targetLine = Math.max(targetLine, view);
                    }
                } catch (eV) {}
                try {
                    if (state.mode === 'wysiwyg' && typeof getCaretLineNumber === 'function') {
                        const caretLine = getCaretLineNumber();
                        if (caretLine >= 1 && Math.abs(targetLine - caretLine) <= 100) {
                            targetLine = caretLine;
                        }
                    }
                } catch (e) {}

                // Source: use sticky when selection is poisoned at line 1 after chrome steal.
                if (state.mode === 'source' && typeof sourceEditor !== 'undefined' && sourceEditor) {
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
                        if (findState.kind === 'model' && typeof documentLineForModelOffset === 'function') {
                            matchLine = documentLineForModelOffset(findState.matches[i].start);
                        } else if (findState.kind === 'visual') {
                            // For visual, use block start line as approximation
                            try {
                                const blk = findState.ranges && findState.ranges[i]
                                    ? getAncestorBlock(findState.ranges[i].startContainer) : null;
                                if (blk && typeof DocumentModel !== 'undefined' && typeof modelBlockStartLine === 'function') {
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
                        const sel = window.getSelection();
                        sel.removeAllRanges();
                        sel.addRange(findState.ranges[findState.index].cloneRange());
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

        /** `shift(offset)`: how far the text before that offset grew or shrank. */
        function applyReplacedDocument(markdown, shift) {
            if (isReadOnlyFindSurface()) return;
            // Where the reader is: a reload with no line starts at the top of the document, and undo goes
            // back to the line that was active.
            let line = 1, block = 0;
            const activate = () => { const el = elementForModelIndex(block); if (el) setFocusedBlock(el); };
            if (state.mode !== 'source') {
                try { line = hardLineFromPreviewViewport() || 1; block = modelLocationFromDocumentLine(line).blockIndex | 0; activate(); } catch (eL) {}
            }
            if (state.mode === 'source') {
                const start = sourceEditor.selectionStart;
                const now = start + (shift ? shift(start) : 0);
                const caret = (at) => ({ mode: 'source', start: at, end: at, exact: true });
                HistoryManager.beginEdit();
                sourceEditor.value = markdown;
                resizeSourceEditor();
                try { sourceEditor.setSelectionRange(now, now); sourceEditor.reveal(now); } catch (e) {}
                HistoryManager.commitEdit();
                HistoryManager.setTopCarets(caret(now), caret(start));
            } else {
                HistoryManager.beginEdit();
                // loadMarkdownContent resets history when not restoring — suppress that
                const wasRestoring = HistoryManager.isRestoring;
                HistoryManager.isRestoring = true;
                try {
                    loadMarkdownContent(markdown, { stickyLine: line, stickyAtTop: true });
                    settlePagesAfterReload(block);
                    try { activate(); } catch (eA) {}
                } finally {
                    HistoryManager.isRestoring = wasRestoring;
                }
                HistoryManager.commitEdit();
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
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(r.cloneRange());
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

        let _prefsSaveTimer = null;

        /** Debounced prefs write — avoids thrashing disk on every keystroke. */
        function scheduleSavePreferences() {
            if (isRestoring) return;
            clearTimeout(_prefsSaveTimer);
            _prefsSaveTimer = setTimeout(() => savePreferences(true), 800);
        }

        function savePreferences(fromScheduler) {
            // This page shares the editor's origin, so a prefs write here would replace
            // the real document's saved prefs. The host never asked this page to own them.
            if (window.__tzPdfSurface) return;
            if (isRestoring) return;
            if (!fromScheduler) {
                // Immediate callers still debounce unless forced via schedule path completion
                scheduleSavePreferences();
                return;
            }
            const themeName = (window.allThemes && window.allThemes[state.themeIndex] && window.allThemes[state.themeIndex].Name)
                ? window.allThemes[state.themeIndex].Name
                : (state.themeName || '');
            const prefs = {
                themeIndex: state.themeIndex || 0,
                themeName: themeName,
                mode: state.mode || 'wysiwyg',
                sidebarCollapsed: sidebar ? sidebar.classList.contains('collapsed') : false,
                focusMode: state.focusMode || false,
                typewriterMode: state.typewriterMode || false,
                margin: state.margin || 'narrow',
                // Global recent Search queries (max 8). Host allowlists this into settings.json.
                searchHistory: _searchHistory.slice(0, SEARCH_HISTORY_MAX),
                lastSearchQuery: _lastSearchQuery || '',
                findMatchCase: !!(document.getElementById('findMatchCase')
                    && document.getElementById('findMatchCase').checked),
                findWholeWord: !!(document.getElementById('findWholeWord')
                    && document.getElementById('findWholeWord').checked),
                sidebarTab: (function () {
                    try {
                        const t = document.querySelector('.sidebar-tab.active');
                        const id = t && t.getAttribute('data-tab');
                        return (id === 'search' || id === 'marks') ? id : 'outline';
                    } catch (e) { return 'outline'; }
                })(),
                // A full copy of the open document. Only sent when the host says content
                // persistence is on — otherwise it would land in settings.json AND in
                // localStorage, which is a duplicate of your document in two more places.
                // Reuse the serialize updateStatsNow just did (invalidated by any edit)
                // instead of walking the whole document a second time.
                lastContent: state.persistContent
                    ? (_contentCache != null ? _contentCache : getMarkdownContent(false))
                    : '',
                lastFilePath: state.lastFilePath || ''
            };
            const payload = JSON.stringify(prefs);

            // Host settings.json is the source of truth — write it FIRST and in its own
            // try. localStorage has a hard ~5 MB quota, and setItem used to run first
            // inside a shared try: past the quota it threw, the catch swallowed it, and
            // postMsg never ran, so theme / mode / margins / scratchpad silently stopped
            // persisting for large documents.
            try {
                postMsg("save_prefs:" + payload);
            } catch (e) {}

            // localStorage is a same-session backup only. If the document is too big to
            // fit, keep the small settings rather than losing the backup entirely.
            try {
                localStorage.setItem('typozen_prefs', payload);
            } catch (e) {
                try {
                    const lite = {};
                    Object.keys(prefs).forEach(function (k) {
                        if (k !== 'lastContent') lite[k] = prefs[k];
                    });
                    lite.lastContent = '';
                    localStorage.setItem('typozen_prefs', JSON.stringify(lite));
                } catch (e2) {}
            }
        }

        function applySavedPrefs(savedPrefs) {
            if (!savedPrefs) return;
            isRestoring = true;
            try {
                // Prefer theme by name (stable across reordering), fall back to index
                let themeIdx = savedPrefs.themeIndex;

                // Record what was saved even when the theme list has NOT arrived yet.
                // These assignments used to live inside the guard below, so if
                // restore_prefs landed before themes: the saved theme was dropped on the
                // floor and nothing re-applied it. The themes: handler then chose with
                // `state.themeIndex || 0` and painted theme 0 -- a dark one -- while the
                // host chrome and the status bar showed the real theme. A cream toolbar
                // around a black page.
                //
                // It stayed hidden because window.onload seeds these from localStorage,
                // which almost always beat the host. Clear Stored Data empties
                // localStorage, so the next launch had nothing to seed from and the
                // ordering bug finally showed. settings.json is meant to be the source of
                // truth; localStorage was quietly propping it up.
                if (savedPrefs.themeName) state.themeName = savedPrefs.themeName;
                if (themeIdx !== undefined && themeIdx !== null) state.themeIndex = themeIdx;

                if (window.allThemes && window.allThemes.length) {
                    if (savedPrefs.themeName) {
                        const byName = window.allThemes.findIndex(t => t && t.Name === savedPrefs.themeName);
                        if (byName >= 0) themeIdx = byName;
                    }
                    if (themeIdx !== undefined && window.allThemes[themeIdx]) {
                        state.themeIndex = themeIdx;
                        state.themeName = window.allThemes[themeIdx].Name || savedPrefs.themeName || '';
                        applyTheme(window.allThemes[themeIdx]);
                    }
                }
                // Hosted: the host owns the document via the tab session. lastContent
                // here is a leftover scratchpad and will overwrite a restored file.
                const hosted = window.chrome && window.chrome.webview
                    && !(navigator.userAgent || '').includes('jsdom');
                if (!hosted && savedPrefs.lastContent && savedPrefs.lastContent.trim() !== '') {
                    loadMarkdownContent(savedPrefs.lastContent);
                    try {
                        state.lastSavedContent = (typeof DocumentModel !== 'undefined')
                            ? DocumentModel.toMarkdown() : savedPrefs.lastContent;
                    } catch (eLs) {
                        state.lastSavedContent = savedPrefs.lastContent;
                    }
                }
                // Only when the prefs say: page load applies an empty set before the host's
                // arrive, and reopening here undid a new install's closed sidebar (the host
                // sends {"sidebarCollapsed":true} when it has no prefs yet, 2026-12-06).
                if (savedPrefs.sidebarCollapsed === true) {
                    sidebar.classList.add('collapsed');
                    try { postMsg('sidebar_state:0'); } catch (eSs) {}
                } else if (savedPrefs.sidebarCollapsed === false) {
                    sidebar.classList.remove('collapsed');
                }
                state.focusMode = !!savedPrefs.focusMode;
                if (editor) editor.classList.toggle('focus-mode', state.focusMode);
                state.typewriterMode = !!savedPrefs.typewriterMode;
                setMargin(savedPrefs.margin || 'narrow');
                if (Array.isArray(savedPrefs.searchHistory)) {
                    setSearchHistory(savedPrefs.searchHistory);
                }
                if (typeof savedPrefs.lastSearchQuery === 'string') {
                    _lastSearchQuery = savedPrefs.lastSearchQuery;
                    try {
                        const si = document.getElementById('sidebarSearchInput');
                        if (si && !si.value) si.value = _lastSearchQuery;
                    } catch (eSq) {}
                }
                try {
                    const mc = document.getElementById('findMatchCase');
                    const ww = document.getElementById('findWholeWord');
                    if (mc) mc.checked = !!savedPrefs.findMatchCase;
                    if (ww) ww.checked = !!savedPrefs.findWholeWord;
                    syncSearchOptionButtons();
                } catch (eFo) {}
                if (savedPrefs.sidebarTab === 'search' || savedPrefs.sidebarTab === 'outline') {
                    try { if (typeof switchTab === 'function') switchTab(savedPrefs.sidebarTab, true); } catch (eSt) {}
                }

                // One surface+chrome path so host Mode pills match #editor vs Source.
                if (savedPrefs.mode === 'source') {
                    const currentWysiwyg = getMarkdownContent();
                    if (currentWysiwyg && currentWysiwyg.trim() !== '') {
                        sourceEditor.value = currentWysiwyg;
                    }
                    state.mode = 'source';
                    postMsg("mode_changed:source");
                } else if (savedPrefs.mode === 'reader') {
                    state.mode = 'reader';
                    try { setEditorEditable(false); } catch (eEd) {}
                    postMsg("mode_changed:reader");
                } else {
                    state.mode = 'wysiwyg';
                    try { setEditorEditable(true); } catch (eEd2) {}
                    postMsg("mode_changed:wysiwyg");
                }
                try { syncModeSurface(); } catch (eSurf) {}
                try { postViewState(currentViewState()); } catch (eVs) {}
                postViewFlags();
                postSidebarState();   // shade the toolbar button to match the restored state
                updateStatsNow();
                updateOutline();
            } finally {
                isRestoring = false;
            }
        }


// --- Table Popover -------------------------------------------------------------
let _tablePopTimer = null;
        document.addEventListener('selectionchange', function() {
            if (_tablePopTimer) clearTimeout(_tablePopTimer);
            _tablePopTimer = setTimeout(checkTablePop, 50);
        });

        function checkTablePop() {
            if (typeof state !== 'undefined' && state.mode !== 'wysiwyg') {
                hideTablePop();
                return;
            }
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) {
                hideTablePop();
                return;
            }
            const node = sel.anchorNode;
            if (!node) {
                hideTablePop();
                return;
            }

            const el = node.nodeType === 3 ? node.parentElement : node;
            const td = el.closest('td, th');
            const table = el.closest('table');
            
            if (td && table && table.closest('#editor')) {
                showTablePop(table, td);
            } else {
                hideTablePop();
            }
        }

        function showTablePop(table, td) {
            const pop = document.getElementById('tablePop');
            if (!pop) return;

            const ae = document.activeElement;
            if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' && ae.id !== 'sourceEditor')) {
                hideTablePop(); return;
            }

            // Not while the user is in the sidebar or the find bar. This was copied from
            // showSelPop(anchor), where `anchor` is the triggering event -- here it was never
            // declared, so every call threw a ReferenceError and the table toolbar had not
            // appeared at all since 0.13.15. There is no event here; focus says the same.
            if (ae && ae.closest && (ae.closest('#sidebar') || ae.closest('.title-bar') || ae.closest('#findBar'))) {
                hideTablePop(); return;
            }

            // Mutual exclusivity with selPop
            if (typeof hideSelPop === 'function') hideSelPop();

            pop.style.display = 'block';

            // Active state indication for alignment
            const align = td ? td.style.textAlign : '';
            const btnLeft = document.getElementById('tblPopAlignLeft');
            const btnCenter = document.getElementById('tblPopAlignCenter');
            const btnRight = document.getElementById('tblPopAlignRight');
            if (btnLeft) btnLeft.classList.toggle('active', align === 'left');
            if (btnCenter) btnCenter.classList.toggle('active', align === 'center');
            if (btnRight) btnRight.classList.toggle('active', align === 'right');

            const rect = table.getBoundingClientRect();
            const hz = (typeof getComputedStyle !== 'undefined') ? 
                (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--host-zoom')) || 1) : 1;

            const popHeight = pop.offsetHeight || 40;
            
            // Position above the table by default
            let top = (rect.top - popHeight - 8) / hz;
            let left = rect.left / hz;

            if (top < 4) {
                top = (rect.bottom + 8) / hz;
            }

            pop.style.top = top + 'px';
            pop.style.left = left + 'px';
        }

        function hideTablePop() {
            const pop = document.getElementById('tablePop');
            if (pop) pop.style.display = 'none';
        }

        setTimeout(() => {
            const binds = {
                'tblPopRowAbove': 'table:row_above',
                'tblPopRowBelow': 'table:row_below',
                'tblPopRowDel': 'table:row_delete',
                'tblPopColLeft': 'table:col_left',
                'tblPopColRight': 'table:col_right',
                'tblPopColDel': 'table:col_delete',
                'tblPopAlignLeft': 'table:align:left',
                'tblPopAlignCenter': 'table:align:center',
                'tblPopAlignRight': 'table:align:right'
            };

            for (const id in binds) {
                const btn = document.getElementById(id);
                if (btn) {
                    btn.addEventListener('mousedown', function(e) { e.preventDefault(); }); // prevent losing focus
                    btn.addEventListener('click', function(e) {
                        e.preventDefault();
                        const sel = window.getSelection();
                        if (sel && sel.anchorNode) {
                            const cmd = binds[id];
                            try { 
                                const spec = cmd.substring(6).split(':');
                                if (typeof applyTableOp === 'function') {
                                    applyTableOp(spec[0], spec.length > 1 ? spec[1] : null);
                                }
                            } catch (err) {}
                        }
                    });
                }
            }

            // New line in cell: what Shift+Enter does, on a button so it can be found
            // (Ed, 2026-12-09). Selected text in the cell is replaced, as typing would.
            const brBtn = document.getElementById('tblPopLineBreak');
            if (brBtn) {
                brBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
                brBtn.addEventListener('click', function (e) {
                    e.preventDefault();
                    try {
                        const sel = window.getSelection();
                        if (!sel || !sel.rangeCount) return;
                        const r = sel.getRangeAt(0);
                        const cellOf = function (n) { const el = n && (n.nodeType === 1 ? n : n.parentElement); return el && el.closest ? el.closest('td, th') : null; };
                        const cell = cellOf(r.startContainer);
                        if (!cell || cellOf(r.endContainer) !== cell || !cell.closest('#editor')) return;
                        const block = cell.closest('.block');
                        if (!block) return;
                        HistoryManager.beginEdit();
                        if (!r.collapsed) { r.deleteContents(); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); }
                        tableCellLineBreak(block, sel, true);
                        HistoryManager.commitEdit();
                    } catch (err) {}
                });
            }
        }, 1000);


        function checkWideTables() {
            if (typeof isPaginatedLayout !== 'function' || !isPaginatedLayout()) return;
            const wrappers = document.querySelectorAll('#editor.page-mode .table-wrapper');
            for (let i = 0; i < wrappers.length; i++) {
                const w = wrappers[i];
                const cw = w.clientWidth;
                if (cw === 0) continue;
                
                // Read from a clean layout, never dirty the DOM before measuring!
                if (w.classList.contains('is-wide')) {
                    const t = w.querySelector('.zen-table');
                    if (t && t.offsetWidth <= cw) w.classList.remove('is-wide');
                } else {
                    if (w.scrollWidth > cw + 2) w.classList.add('is-wide');
                }
            }
        }











