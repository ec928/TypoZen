// TypoZen module: 02b-search-panel.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// The Search panel in the sidebar: results, options, history, and going back after a jump.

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
                if (!DocumentModel.blocks) return false;
                const bi = (blockIdx >= 0) ? (blockIdx | 0) : -1;
                if (bi >= 0 && bi < DocumentModel.blocks.length) {
                    if (imageOnlyLine(DocumentModel.blocks[bi].raw)) return true;
                }
                // Fallback: the hard line containing the match offset (same basis as the list).
                if (match && match.start != null) {
                    const line = documentLineForModelOffset(match.start);
                    const loc = modelLocationFromDocumentLine(line);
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
            const blocks = DocumentModel.blocks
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
            const esc = escapeHtml;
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
            } else if (kind === 'source') {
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
                    postSidebarState();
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

        /** A jump the reader asked for (the outline, a mark, Return from Jump): there, ready to type. */
        function goToReadingBlock(bi) {
            bi = bi | 0;
            if (bi < 0) return false;
            if (pdfMarks()) return window.tzPdfGotoBlock(bi);
            goToModelBlock(bi);
            postChapterLabel();
            // In Pages the caret goes there too, as goToModelBlock has it do in scrolling Preview. It
            // stayed in the outline, so typing did nothing, or went to a page out of sight (0.33.6).
            if (isPaginatedLayout() && state.mode !== 'source' && editor.isContentEditable) {
                placeCaret({ line: Math.min(bi, DocumentModel.blocks.length - 1) });
            }
            return true;
        }

        function captureReturnJump() {
            // In scroll the anchor is the last jump, not where the reader has scrolled to since:
            // Return from Jump went back to the heading before (2026-12-25).
            const bi = pdfMarks() ? window.tzPdfReadStart(true)
                : isPaginatedLayout() && _readingAnchor >= 0 ? _readingAnchor : currentReadingBlock();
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
            try { captureReturnJump(); } catch (eRj) {}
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
                    try { captureReturnJump(); } catch (eRj) {}
                    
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
                if (isPaginatedLayout() && PageMap.step) {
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
