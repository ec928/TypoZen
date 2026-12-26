// TypoZen module: 02b-search-panel.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// The Search panel in the sidebar: the box, options, history, and going back after a jump. Its
// results are 02g-search-results.js.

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

        window.rememberSearchQuery = rememberSearchQuery;

        // How long the sidebar search box waits after the last keystroke before handing
        // focus to the results. Typing must not be interrupted, but a user who stops
        // should get the navigation keys without reaching for Enter or the mouse.
        const SIDEBAR_SEARCH_IDLE_MS = 3000;
        // Results come as you type, a moment after a key. A document that takes long to search
        // waits longer, so that typing is never held up by it.
        const SIDEBAR_SEARCH_DEBOUNCE_MS = 250;
        let _lastSearchMs = 0;
        function searchDelay() { return Math.min(2000, Math.max(SIDEBAR_SEARCH_DEBOUNCE_MS, _lastSearchMs * 5)); }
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
        function searchOptions() {
            return [['sidebarMatchCase', 'findMatchCase'], ['sidebarWholeWord', 'findWholeWord']]
                .map(ids => ids.map(id => document.getElementById(id))).filter(([btn, box]) => btn && box);
        }

        function syncSearchOptionButtons() {
            for (const [btn, box] of searchOptions()) {
                btn.setAttribute('aria-pressed', box.checked ? 'true' : 'false');
            }
        }

        /** Searches, and makes current the match nearest to where the reader is. Goes nowhere. */
        function searchFromHere(q) {
            runFind(q, false, { navigate: false });
            window.syncSearchIndexToLocation();
            updateSidebarSearchCount();
            updateSearchSidebar();
        }

        function wireSearchOptionButtons() {
            for (const [btn, box] of searchOptions()) {
                if (btn.__tzWired) continue;
                btn.__tzWired = true;
                btn.addEventListener('click', function () {
                    box.checked = !box.checked;
                    syncSearchOptionButtons();
                    scheduleSavePreferences();
                    // Re-run whatever is in the box now: changing an option with results on
                    // screen and leaving them stale is worse than not offering the option.
                    const input = document.getElementById('sidebarSearchInput');
                    const q = (input && input.value) || findState.query || '';
                    if (q) searchFromHere(q);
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
                    searchFromHere('');
                    armSidebarSearchIdle();
                    return;
                }
                
                _sidebarSearchDebounce = setTimeout(() => {
                    _sidebarSearchDebounce = null;
                    const began = performance.now();
                    rememberLastSearchText(input.value);
                    searchFromHere(input.value);
                    _lastSearchMs = performance.now() - began;
                }, searchDelay());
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
