// TypoZen module: 03-shell.js
// Lines 3028-4154 of the former monolith. Classic script; shares page globals.
// Load order is fixed -- see js/modules/load-order.json and TypoZen_Template.html.

        /**
         * Jump to a remembered block after a load has painted. Shared by books, large
         * fetch_and_load, and inline load_content + resume_at.
         *
         * Suppressed while an external/ZenSeek search is pending: resume (last read
         * position) and search jump used to race — page 13 (match) vs page 141 (resume)
         * forever once goToPage chains stacked.
         */
        let _resumeAtTimer = null;
        let _resumeAtRaf = 0;
        let _externalFindGen = 0;
        let _externalFindTimers = [];
        let _externalFindActiveUntil = 0;

        function stopResuming() {
            clearTimeout(_resumeAtTimer);
            _resumeAtTimer = null;
            if (_resumeAtRaf) { cancelAnimationFrame(_resumeAtRaf); _resumeAtRaf = 0; }
        }
        /**
         * The reader has moved (a page turned, the wheel, a key, a click) or gone somewhere (`went`: a link, a search).
         * Going back to their place is over, for this document. A page turned in its first second was turned back
         * (2026-12-27). Moving counts only once the place has been shown: before that it is still to come.
         */
        let _resumeShown = false, _resumeOver = false, _resumeTo = 0;
        function readerMoved(went) {
            if (!went && !_resumeShown) return;
            _resumeOver = true;
            stopResuming();
        }

        let _pendingResumeAt = 0;

        function scheduleResumeAtBlock(resumeAt) {
            if (!(resumeAt > 0) || _resumeOver) return;
            stopResuming();
            _bookPosLast = _resumeTo = resumeAt;
            // Wait for the document rather than betting on a delay. The host sends this
            // straight after the content, and a large document arrives as a staged fetch
            // that is still being parsed 400ms later -- at which point resumeAt is past the
            // end of a half-built model and the jump was silently dropped.
            let tries = 0;
            const attempt = function () {
                _resumeAtTimer = null;
                _resumeAtRaf = 0;
                // Search handoff wins over last-read restore.
                if (Date.now() < _externalFindActiveUntil) return;
                if (tabCaretOvertaken()) return;       // already typing: the view is at the caret
                // Nor in the last document, which stays up until this one has come.
                if ((window.__shownGen || 0) !== (window.__docGen || 0) || resumeAt >= DocumentModel.blocks.length) {
                    if (++tries < 12) { _resumeAtTimer = setTimeout(attempt, 400); }
                    return;
                }
                // The view only: the caret is the tab's own, or starts in the text on screen.
                const back = function () {
                    applyTabCaret();
                    if (resumeAt < DocumentModel.blocks.length) goToModelBlock(resumeAt, { resume: true, noFocus: state.mode !== 'source' });
                    requestAnimationFrame(startCaret);
                };
                back();
                // Virtualized scroll estimates unmeasured block heights; settle once after heights measure.
                if (DocumentModel.virtEnabled) {
                    _resumeAtTimer = setTimeout(function () {
                        _resumeAtTimer = null;
                        if (Date.now() < _externalFindActiveUntil) return;
                        if (tabCaretOvertaken()) return;
                        back();
                    }, 350);
                }
            };
            // When the document is already loaded, jump on the next frame instead of flashing
            // line 1 for 400 ms; keep the 400 ms retry only while awaiting a staged fetch.
            if ((window.__shownGen || 0) === (window.__docGen || 0) && resumeAt < DocumentModel.blocks.length) {
                _resumeAtRaf = requestAnimationFrame(attempt);
            } else {
                _resumeAtTimer = setTimeout(attempt, 400);
            }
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
            stopResuming();
            setTabCaret('');
            // And the anchor a remount would put the new document on. See forgetReadingAnchor.
            forgetReadingAnchor();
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
            query = tzDecodeUrl(raw);
            if (!query) return;

            // Cancel stacked retries from a previous external_find / double load_done.
            _externalFindGen++;
            const gen = _externalFindGen;
            for (let t = 0; t < _externalFindTimers.length; t++) {
                clearTimeout(_externalFindTimers[t]);
            }
            _externalFindTimers = [];
            // Block resume-at for long enough that late book-position restore cannot fight us.
            _externalFindActiveUntil = Date.now() + 4000;
            setTimeout(function() { window.__tzExternalSearchActive = false; }, 9000);
            stopResuming();

            let pressed = -1;
            const run = function () {
                if (gen !== _externalFindGen) return;
                if (window._isFetching) return;
                if (pressed >= 0 && pressed !== _pressed) return;       // tried once, and the reader has gone on
                pressed = _pressed;
                try {
                    // ZenSeek / Phase 6: Run find, jump to match N.
                    // DO NOT open the sidebar or switch tabs. Let the user read.
                    window.__tzExternalSearchActive = true;
                    if (typeof window.switchTab === 'function') window.switchTab('none');
                    const sb = document.getElementById('sidebar');
                    if (sb) sb.classList.add('collapsed');
                    postMsg('sidebar_state:0');
                    
                    const side = document.getElementById('sidebarSearchInput');
                    if (side) side.value = query;
                    const fi = document.getElementById('findInput');
                    if (fi) fi.value = query;
                    if (typeof window.rememberSearchQuery === 'function') window.rememberSearchQuery(query);
                    hideFindBarChrome();

                    runFind(query, false, { navigate: false });
                    hideFindBarChrome();
                    if (findState.matches && findState.matches.length) {
                        _externalFindGen++; // cancel remaining retries once matches are found
                        const idx = Math.min(matchIndex, findState.matches.length - 1);
                        window.findJumpTo(idx);
                        hideFindBarChrome();
                        window.__tzExternalSearchActive = false;
                    }
                    updateSearchSidebar();
                    updateSidebarSearchCount();
                    wireSidebarSearch();
                    wireSearchResultKeys();
                    
                    // Hand focus to the editor so bindReaderFindKeys catches ArrowUp/ArrowDown
                    keyboardToText();
                } catch (e) {
                    window.tzLogException('external_find', e);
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
            const line = Math.max(1, line1Based | 0), gen = ++_externalFindGen;
            let pressed = -1;
            const go = function () {
                if (gen !== _externalFindGen || (pressed >= 0 && pressed !== _pressed)) return;
                pressed = _pressed;
                goToModelBlock(modelLocationFromDocumentLine(line).blockIndex, { line: line });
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
                // Until 0.33.7 a copy of the open document could be in here.
                if (savedPrefs.lastContent) localStorage.removeItem('typozen_prefs');
            } catch(e) { window.tzLogException('saved preferences', e); }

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
            const initialContent = "# Welcome to TypoZen\n\nA modern, distraction-free **WYSIWYG** markdown and text editor.\n\n### Key Features\n- **True Live Preview**: Markdown formatting conceals when you step away, and reveals when focused.\n- **Bulletproof Engine**: Custom snapshot Undo/Redo stack, IME composition protection, and smart clipboard sanitization.\n- **Precision Editing**: 2-stage Backspace formatting clearing and cross-boundary selection merging.\n- **Multiple Themes**: Try switching themes from the menu or toolbar!\n- **Document Outline**: Click any heading in the sidebar to jump directly to it.\n- **Distraction-Free**: Toggle Focus Mode (F8) or Typewriter Scrolling (F9).";

            tzMark('(page) prefs read from localStorage');
            // In the app the host owns the document (session / file / new_document).
            // Painting Welcome here first is how a restored tab can show Welcome in
            // the editor while the chip already names the real file.
            if (!hosted) {
                loadMarkdownContent(initialContent, { replaceBook: true });
                tzMark('(page) initial content rendered');
                state.lastSavedContent = _hostText = DocumentModel.toMarkdown();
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
                // Defer full Markdown block parsing until Preview / save / marks need it;
                // parsing thousands of lines on every keypress made huge code files sluggish.
                _sourceModelDirty = true;
                rereadMarksSoon();
                HistoryManager.snapshot();
                updateStats(true);
                if (!updateStats._outlineTimer) {
                    updateStats._outlineTimer = setTimeout(() => {
                        updateStats._outlineTimer = null;
                        if (state.mode === 'source') updateOutline();
                    }, 300);
                }
                scheduleSpellCheck();
                searchAgainSoon();
            });
            sourceEditor.addEventListener('keyup', function () {
                rememberStickyFromSourceIfFocused();
            });
            sourceEditor.addEventListener('click', function () {
                rememberStickyFromSourceIfFocused();
            });
            sourceEditor.addEventListener('mouseup', function () {
                rememberStickyFromSourceIfFocused();
            });
            // Scroll without caret move: freeze sticky to viewport so Source→Preview
            // does not land on a stale caret line hundreds of rows away.
            let _srcOutlineScrollTimer = null;
            sourceEditor.addEventListener('scroll', function () {
                if (state.mode !== 'source') return;
                const viewLine = hardLineFromSourceScrollTop();
                if (viewLine >= 1) rememberStickyLine(viewLine);
                if (!_srcOutlineScrollTimer && typeof syncOutlineSelection === 'function') {
                    _srcOutlineScrollTimer = setTimeout(function () {
                        _srcOutlineScrollTimer = null;
                        if (state.mode === 'source') syncOutlineSelection(false, true);
                    }, 120);
                }
            }, { passive: true });
            sourceEditor.addEventListener('keydown', onSourceKey);

            // From here and not from where refitPages is: that module is there before the ones it needs, and a window that
            // changed size between the two was a fault (2026-12-28).
            // Coalesce window.resize and ResizeObserver into one rAF refit so a single
            // resize or detach does not run refitPages() twice back-to-back.
            let _refitPending = false;
            const scheduleRefitPages = function () {
                if (_refitPending) return;
                _refitPending = true;
                requestAnimationFrame(function () {
                    _refitPending = false;
                    refitPages();
                });
            };
            window.addEventListener('resize', () => {
                if (state.mode === 'source') resizeSourceEditor();
                // Page breaks depend on the viewport, so a resize retires the map -- the counts,
                // not the range on screen (PageChunks.invalidateCounts).
                if (isPaginatedLayout()) {
                    PageMap.invalidate(); PageChunks.invalidateCounts();
                    scheduleRefitPages();
                } else {
                    refitPages();
                }
            });

            // Anything that changes the editor's width changes the page width, and every
            // stored page offset with it. Opening or closing the sidebar does exactly that
            // without firing a window resize -- it is a margin change on a flex sibling --
            // so the view kept the old page's scrollLeft and landed between two pages:
            // closing the sidebar on page 5 showed half of page 3 and half of page 4.
            // A ResizeObserver catches every cause, including the window and zoom.
            if (typeof ResizeObserver !== 'undefined' && editor) {
                // Scrolling: a new width wraps every line above differently, and the text being
                // read slid away -- up to thousands of pixels in a long file when the window was
                // resized or the sidebar opened (0.33.6). So the block at the top is noted once
                // scrolling, typing and moving the caret pause, and put back where it stood.
                let _heldView = null, _heldW = 0, _noteTimer = null, _holdPending = false;
                const noteView = function () {
                    _noteTimer = null;
                    _heldView = isPaginatedLayout() ? null : scrollingBlockAtTop();
                    if (_heldView) { _heldView.at = Date.now(); _heldView.here = stillHere('drawn'); }
                };
                const noteViewSoon = function () {
                    if (_noteTimer) clearTimeout(_noteTimer);
                    _noteTimer = setTimeout(noteView, 120);
                };
                if (mainContainer) mainContainer.addEventListener('scroll', noteViewSoon, { passive: true });
                editor.addEventListener('input', noteViewSoon);
                document.addEventListener('selectionchange', noteViewSoon);
                // The reader moving, or a jump, makes the note old at once.
                const dropView = function (e) {
                    _heldView = null; noteViewSoon();
                    if (!e.ctrlKey && !e.altKey && !e.metaKey) readerMoved();       // Ctrl+Tab is no move in this document
                };
                ['wheel', 'keydown', 'pointerdown', 'touchstart'].forEach(function (ev) {
                    window.addEventListener(ev, dropView, { capture: true, passive: true });
                });
                const holdView = function () {
                    _holdPending = false;
                    if (!_heldView || state.mode === 'source' || isPaginatedLayout()) return;
                    // Of the document before, or before Source: a window changing size just after a change of tab took the next one there.
                    if (!_heldView.here()) { _heldView = null; noteViewSoon(); return; }
                    if (window.getProgScrollUntil && window.getProgScrollUntil() > _heldView.at + 800) return;   // a jump since
                    holdScrollingBlock(_heldView);
                    noteViewSoon();
                };
                const ro = new ResizeObserver(function () {
                    if (!isPaginatedLayout()) {
                        refitPages();
                        const w = editor.clientWidth;
                        if (w !== _heldW && _heldW && w && _heldView && !_holdPending) {
                            _holdPending = true;
                            requestAnimationFrame(holdView);
                        }
                        _heldW = w;
                        return;
                    }
                    _heldW = 0;
                    checkWideTables();
                    scheduleRefitPages();
                });
                ro.observe(editor);
            }

            if (mainContainer) mainContainer.addEventListener('scroll', reportBookPosition, { passive: true });
            mainContainer.addEventListener('scroll', refreshMarkState, { passive: true });
            // Selecting text changes what the Mark button will do, so it changes what the
            // button must say. Without this the label followed the reader's position but
            // not their selection: it read "Mark this page" over highlighted words and
            // then highlighted them -- the same lie as before, wearing a different hat.
            document.addEventListener('selectionchange', refreshMarkState);
            wireSelPop();
            // The popover follows the selection, but only once the reader has finished
            // making it: raising it on every selectionchange makes it flicker across the
            // text as the mouse drags.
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
                setTimeout(function () { showSelPop(at); }, 10);
            });
            document.addEventListener('selectionchange', function () {
                // In Source the DOM selection is ALWAYS collapsed -- the selection
                // lives on the textarea -- so this would hide the popover the instant
                // it appeared. Ask the surface that actually holds the selection.
                if (state.mode === 'source') {
                    if (currentSelectionText().trim()) return;
                } else {
                    const s = window.getSelection();
                    if (s && !s.isCollapsed) return;
                }
                // A shown result outlives the selection that asked for it. Clicking the
                // button can collapse the selection, and hiding on that would be the
                // same self-erasure by another route. Escape, a click outside, or a new
                // selection still dismiss it.
                if (selPopHoldsResult()) return;
                hideSelPop();
            });
            // Preview scroll must update sticky from the viewport, or Preview→Source
            // restores an old caret far from what was on screen.
            if (mainContainer) {
                mainContainer.addEventListener('scroll', function () {
                    if (state.mode !== 'source') scheduleSpellCheck();
                    if (window.getProgScrollUntil && Date.now() <= window.getProgScrollUntil()) return;
                    rememberStickyFromPreviewScroll();
                }, { passive: true });
            }
            if (editor) {
                editor.addEventListener('scroll', reportBookPosition, { passive: true });
                editor.addEventListener('scroll', refreshMarkState, { passive: true });
                editor.addEventListener('scroll', function () {
                    if (window.getProgScrollUntil && Date.now() <= window.getProgScrollUntil()) return;
                    rememberStickyFromPreviewScroll();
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
                        const sel = window.getSelection();
                        live = !!(sel && sel.rangeCount > 0 && !sel.isCollapsed);
                        if (!live) return;              // a held button alone is not a selection
                        let dir = 0;
                        {
                            const r = editor.getBoundingClientRect();
                            if (_selEdgeY <= r.top + SEL_EDGE_PX) dir = -1;
                            else if (_selEdgeY >= r.bottom - SEL_EDGE_PX) dir = 1;
                        }
                        if (!dir) return;
                        if (window.markProgrammaticScroll) window.markProgrammaticScroll(300);
                        PageMap.step(dir);
                        updatePageIndicator();
                        // Turning is only half of it. The pointer is parked at the edge,
                        // so after the turn it is not over the newly shown text and the
                        // browser has no reason to extend anything -- the pages moved and
                        // the selection sat still. Walk the focus onto the page that just
                        // arrived, keeping the anchor: extend() moves the focus only,
                        // which is exactly the "far end follows the reader" behaviour.
                        const er = editor.getBoundingClientRect();
                        const blocks = editor.querySelectorAll('.block');
                        let target = null;
                        for (let i = 0; i < blocks.length; i++) {
                            const b = blocks[i];
                            const r = drawnRect(b);
                            if (!r) continue;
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
                        // The reader is still dragging, so where they landed is now the
                        // page to keep. Without this the mouseup restore would haul them
                        // back to where the drag began and undo every turn.
                        _selDragPage = PageGeometry.localIndex();
                    }, SEL_EDGE_MS);
                }
                document.addEventListener('mousemove', function (e) {
                    if (_selDragging) _selEdgeY = e.clientY;
                }, true);

                editor.addEventListener('mousedown', function (e) {
                    if (!isPaginatedLayout() || e.button !== 0) return;
                    _selDragging = true;
                    _selEdgeY = e.clientY;
                    _selDragPage = PageGeometry.localIndex();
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
                    const sel = window.getSelection();
                    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) return;
                    if (window.markProgrammaticScroll) window.markProgrammaticScroll(300);
                    PageGeometry.go(_selDragPage);
                    updatePageIndicator();
                });

                // Keep scrollLeft on a page boundary. PageGeometry owns the stride.
                let _snapTimer = null;
                editor.addEventListener('scroll', function () {
                    if (!isPaginatedLayout()) return;
                    if (_selDragging) return;   // mid-selection: see above
                    if (window.getProgScrollUntil && Date.now() <= window.getProgScrollUntil()) return;
                    // #editor.page-mode is overflow-x:hidden, so any non-programmatic scroll came
                    // from Chromium auto-scrolling for the caret (typing or arrowing across a
                    // column break). Turn cleanly to the caret's page before it is drawn.
                    if (editor.isContentEditable) {
                        const ae = document.activeElement;
                        if (ae === editor || editor.contains(ae)) {
                            const s = window.getSelection();
                            const fb = s && s.focusNode && editor.contains(s.focusNode) ? getAncestorBlock(s.focusNode) : null;
                            ensureCaretVisible(fb || currentActiveBlock);
                            if (window.getProgScrollUntil && Date.now() <= window.getProgScrollUntil()) return;
                        }
                    }
                    if (_snapTimer) clearTimeout(_snapTimer);
                    _snapTimer = setTimeout(function () {
                        _snapTimer = null;
                        if (!isPaginatedLayout()) return;
                        if (window.getProgScrollUntil && Date.now() <= window.getProgScrollUntil()) return;
                        if (PageGeometry.snap) {
                            PageGeometry.snap();
                            updatePageIndicator();
                        }
                    }, 80);
                }, { passive: true });
            }
            initFindBar();
            // ',' and '.' step through search results while reading, sidebar or no sidebar.
            bindReaderFindKeys();

            mainContainer.addEventListener('click', (e) => {
                const sel = window.getSelection();
                if (sel && !sel.isCollapsed && sel.toString().length > 0) return;

                if (e.target === mainContainer || e.target === document.getElementById('editor-wrapper') || e.target === editor) {
                    const blocks = editor.querySelectorAll('.block');
                    if (blocks.length === 0) {
                        focusBlock(firstLine(), 0);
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
                    if ((e.target === editor && !caretIsLost()) || state.mode === 'source' || !editor.isContentEditable) return;
                    {
                        const r = hit.r;
                        const x = Math.min(Math.max(e.clientX, r.left + 1), r.right - 1);
                        const y = Math.min(Math.max(e.clientY, r.top + 1), r.bottom - 2);
                        let range = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
                        if (!range || !hit.block.contains(range.startContainer)) {
                            range = document.createRange();
                            range.selectNodeContents(hit.block);
                            range.collapse(!(e.clientY > r.bottom || e.clientX > r.right));   // true = start
                        }
                        selectRange(range);
                        updateActiveBlock();
                    }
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
                keyboardToText();
                if (state.mode !== 'source') startCaret();      // a caret already put somewhere stays there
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
            name = tzDecodeUrl(name);
            showSaveConfirmation(name);
            return true;
        }
        window.handleSaveNoted = handleSaveNoted;

        // ---- A document from the host ------------------------------------------------------

        /** The document on the page is being replaced: nothing armed for it may reach the next one. */
        function documentLeaving() {
            window.__tzPaintGen = (window.__tzPaintGen || 0) + 1;
            cancelPositionReport();
            cancelResumeAt();
            _resumeShown = _resumeOver = false;
            _resumeTo = 0;
            _externalFindGen++;             // nor a search or a line another program asked for
            _externalFindActiveUntil = 0;
            window.__tzExternalSearchActive = false;
        }

        /**
         * Another document is on the page: from here what the page says is about this one. Not from doc_gen: the
         * host announces the next document's number while the last is still up.
         */
        function documentArrived() {
            window.__tzPaintGen = (window.__tzPaintGen || 0) + 1;
            window.__shownGen = window.__docGen || 0;
            window._isFetching = false;             // one still being read was given up for this: its keys were held for good
            // Its look is put on before it is, and starts corrections to the last document's place (applySpacing).
            forgetReadingAnchor();
            tzForgetImages();
            // Asked about the last document: OK put its line, link or table into this one.
            if (!document.getElementById('linkModal').hidden) closeLinkModal();
            if (document.getElementById('tableModal').style.display === 'flex') closeTableModal();
            marksNewDocument();
            _jumpedHeadingBi = -1;
            recoveryDocumentLoaded();
            _lastProgressPosted = '';
            _lastChapterPosted = null;
        }

        /**
         * Is it still the document that is on the page now? Asked later, by anything put off that knows a place in this one.
         * how: 'drawn', and not drawn again or changed view since; 'caret', and the caret not moved by the user either.
         * The one way to ask: each timer compared numbers of its own, and those that did not reached the next document.
         */
        function stillHere(how) {
            const now = function () { return [window.__shownGen, how ? window.__tzPaintGen : 0, how === 'caret' ? window.__tzCaretGen : 0].join(); };
            const then = now();
            return function () { return now() === then; };
        }
        /** Something about this document for later: in `ms`, or at the next frame. Not done if stillHere says no by then. */
        function laterHere(fn, ms, how) {
            const still = stillHere(how), run = function () { if (still()) fn(); };
            return ms == null ? requestAnimationFrame(run) : setTimeout(run, ms);
        }

        /**
         * Another document is on its way: the window has read this one's text for the last time (busy:1, or in that same
         * reading), or the next is being fetched. What was typed here meanwhile was lost.
         */
        let _held = false;
        window.tzHoldTyping = function (on) { _held = on; };
        function documentOnItsWay() { return _held || !!window._isFetching; }
        ['keydown', 'beforeinput', 'paste', 'cut', 'drop', 'pointerdown', 'click'].forEach(function (type) { window.addEventListener(type, holdTyping, true); });
        function holdTyping(e) {
            if (!documentOnItsWay()) return;
            if (/^(pointer|click)/.test(e.type) && !(e.target.closest && e.target.closest('#pdfView'))) return;      // a form's boxes
            if (e.type === 'keydown' && (e.ctrlKey || e.metaKey || e.altKey || /^F\d/.test(e.key))) return;     // the window's
            e.preventDefault();
            e.stopImmediatePropagation();
        }

        /** Tell the host something about the document on the page. It drops what is about the last one (AboutShown). */
        function postAboutDocument(msg, gen) {
            postMsg(msg + '|gen=' + (gen == null ? window.__shownGen || 0 : gen));
        }

        /** The same for something not ready yet: it is about the document on the page now, whichever is there by then. */
        function tellAboutThis() {
            const gen = window.__shownGen || 0;
            return function (msg) { postAboutDocument(msg, gen); };
        }

        /** "<url>|at=12|dirty=1" as { url, at, dirty }: the address, and what goes with it, as text. */
        function loadSpec(text) {
            const parts = text.split('|'), spec = { url: parts[0] };
            for (const p of parts.slice(1)) spec[p.split('=')[0]] = p.substring(p.indexOf('=') + 1);
            return spec;
        }

        /**
         * A document or a book staged by the host, fetched rather than sent: an omnibus is tens
         * of megabytes. `put(text, spec)` puts it on the page. Then the reader's place in it.
         */
        function fetchDocument(text, put) {
            documentLeaving();
            const spec = loadSpec(text), gen = window.__docGen;
            const mine = window._isFetching = {};
            // Another document was sent while this one was on its way: it is not what the tab shows any more.
            const over = function () {
                if (window._isFetching === mine) window._isFetching = false;
                return window.__docGen !== gen;
            };
            fetch(spec.url, { cache: 'no-store' })
                .then(function (r) {
                    if (!r.ok) throw new Error('fetch ' + r.status);
                    return r.text();
                })
                .then(function (got) {
                    if (over()) return;
                    put(got, spec);
                    applyTabCaret();
                    postAboutDocument('load_done');
                })
                .catch(function (err) {
                    if (over()) return;
                    // It is not coming; its look still belongs to this tab.
                    takePendingViewProfile(true);
                    window.tzLogException('a document did not load', err);
                    postMsg('load_failed:' + String(err && err.message ? err.message : err));
                });
        }

        /**
         * What the window tells a page ("<name>" or "<name>:<text>"), one entry each, which gets the text.
         * "cmd:" is a command (PAGE_COMMANDS, below).
         */
        const HOST_MESSAGES = {
            'init_themes:': function (text) {
                const json = JSON.parse(text);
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
            },
            'doc_ext:': function (text) {
                // What kind of document the next load is (01a-source.js highlighting).
                setSourceDocExt(text);
            },
            'doc_gen:': function (text) {
                // Which document the host is putting on the page. Echoed back with
                // every position report so a late one cannot be misattributed.
                window.__docGen = parseInt(text, 10) || 0;
                cancelPositionReport();
            },
            'restore_prefs:': function (text) {
                const p = JSON.parse(text);
                if (p) applySavedPrefs(p);
            },
            'set_theme:': function (text) {
                const idx = parseInt(text);
                if (window.allThemes && window.allThemes[idx]) {
                    state.themeIndex = idx;
                    state.themeName = window.allThemes[idx].Name || '';
                    applyTheme(window.allThemes[idx]);
                    scheduleSavePreferences();
                }
            },
            'preview_theme:': function (text) {
                // Live theme editor preview — do not change themeIndex or prefs
                const t = JSON.parse(text);
                if (t) applyTheme(t);
            },
            'load_content_plain:': function (text) {
                documentLeaving();
                finishLoadContent(text, false, true);
            },
            'load_content_plain_unsaved:': function (text) {
                documentLeaving();
                finishLoadContent(text, true, true);
            },
            'load_content_unsaved:': function (text) {
                documentLeaving();
                finishLoadContent(text, true, false);
            },
            'load_content:': function (text) {
                documentLeaving();
                finishLoadContent(text, false, false);
            },
            'docx_print_layout:': function (text) {
                // Settings > Word documents in print layout (11-print-layout.js).
                if (window.tzPrintLayout) window.tzPrintLayout.setWanted(text === '1');
            },
            'pdf_theme_colours:': function (text) {
                if (typeof window.tzPdfSetThemed === 'function') window.tzPdfSetThemed(text === '1');
            },
            'pdf_edit_mode:': function (text) {
                // Edit > Annotate PDF (10-pdf.js).
                if (typeof window.tzPdfEditMode === 'function') window.tzPdfEditMode(text);
            },
            'pdf_saved:': function (text) {
                if (typeof window.tzPdfSaved === 'function') window.tzPdfSaved(text);
            },
            'pdf_ocr:': function (text) {
                // Settings > Read text in scanned PDF pages (10-pdf.js).
                if (typeof window.tzPdfSetOcr === 'function') window.tzPdfSetOcr(text === '1');
            },
            'pdf_export_ask:': function (text) {
                // File > Save Pages as Images / Save All Images in PDF (10-pdf.js).
                if (typeof window.tzPdfExportAsk === 'function') window.tzPdfExportAsk(text);
            },
            'pdf_export_run:': function (text) {
                if (typeof window.tzPdfExportRun === 'function') window.tzPdfExportRun(text);
            },
            'pdf_export_cancel:': function (text) {
                if (typeof window.tzPdfExportCancel === 'function') window.tzPdfExportCancel(text);
            },
            'pdf_zoom:': function (text) {
                // Zoom on a PDF scales the PDF, not the page (host ZoomBy).
                if (typeof window.tzPdfZoom === 'function') window.tzPdfZoom(text);
            },
            'load_pdf:': function (text) {
                // A PDF, read here by PDF.js (10-pdf.js).
                // "<url>[|page=<n>][|cols=<1|2>][|scroll=<scroll|pagination>][|zoom=<scale>]": where the
                // reader was, the tab's own layout (host DocTab.Columns / .Scroll), and a zoom
                // set by hand on this PDF, 0 for the fit.
                documentLeaving();
                const spec = loadSpec(text);
                window.tzOpenPdf(spec.url, parseInt(spec.page, 10) || 1,
                    { cols: +spec.cols, scroll: spec.scroll, zoom: parseFloat(spec.zoom) || 0 });
            },
            'fetch_and_load_book:': function (text) {
                // "<url>[|at=<block>]": where this reader was when the book was last closed.
                _pendingResumeAt = 0;
                fetchDocument(text, function (json, spec) {
                    if (!loadBookPayload(json, parseInt(spec.at, 10))) throw new Error('book');
                });
            },
            'fetch_and_load:': function (text) {
                // "<url>[|at=<block>][|plain=1][|dirty=1]": plain opens in Source, dirty is unsaved text.
                _pendingResumeAt = 0;
                fetchDocument(text, function (text, spec) {
                    finishLoadContent(text, spec.dirty === '1', spec.plain === '1', parseInt(spec.at, 10) || 0);
                });
            },
            'pending_resume_at:': function (text) {
                // Arrives just before inline load_content: so finishLoadContent lands directly
                // at the saved block before stats/reveal (no flash of block 0).
                const n = parseInt(text, 10);
                _pendingResumeAt = isFinite(n) && n > 0 ? n : 0;
            },
            'resume_at:': function (text) {
                // After an inline load_content: host already has the path; jump when laid out.
                const resumeAt = parseInt(text, 10);
                if (isFinite(resumeAt) && resumeAt > 0) scheduleResumeAtBlock(resumeAt);
            },
            'caret_at:': function (text) {
                // The tab's own caret, after its text and resume_at. A text still being
                // fetched takes it when it lands.
                setTabCaret(text);
                applyTabCaret();
                // A medium document is still being built: once more when it is.
                if (!_resumeAtTimer) _resumeAtTimer = setTimeout(function () { _resumeAtTimer = null; applyTabCaret(); }, 450);
            },
            'definition:': function (text) {
                // "definition:<installed 0|1>	<word>	<text>	<synonyms>	<answered as>	<pronunciation>"
                const parts = text.split('	');
                showDefinition(parts[1] || '', parts[2] || '', parts[0] === '1', parts[3] || '', parts[4] || '', parts[5] || '');
            },
            'spell_hits:': function (text) {
                // Both views' checks, by request id (spellCheckTexts in 02-layout.js).
                applySpellHits(text);
            },
            'spell_suggestions:': function (text) {
                // Suggestions for the one underlined word the reader selected.
                if (typeof window.applySpellSuggestions === 'function') window.applySpellSuggestions(text);
            },
            'marks_load:': function (text) {
                // This document's stored marks. Deferred a beat: the host sends it in the
                // same breath as the content, and resolving a fingerprint against a model
                // that has not been built yet would unresolve every one of them.
                const payload = text, gen = window.__docGen;
                setTimeout(function () {
                    if (gen === window.__docGen) loadMarksPayload(payload);       // else another document's are on their way
                }, 0);
            },
            'external_find:': function (text) {
                // Phase 6 (ZenSeek): external_find:<url-encoded query>|match=N
                applyExternalFind(text);
            },
            'external_goto_line:': function (text) {
                // Phase 6: 1-based hard line (ZenSeek's 0-based line + 1).
                const line = parseInt(text, 10);
                if (isFinite(line) && line >= 1) applyExternalGotoLine(line);
            },
            'tts_finished': function () {
                // Native speech reached the end: put Play/Stop back to Play, the same
                // state the toolbar button is given by the host.
                nativeTTSFinished();
            },
            'stats_refresh': function () {
                // Coming back to a document tab from a PDF or an image. The host
                // blanked the counts for the native surface and cannot refill them
                // itself -- word count, line and characters are the page's to know.
                updateStatsNow();
                updateOutline();
            },
            'image_data:': function (text) {
                // image_data:<relative path>\n<data uri>
                const body = text;
                const nl = body.indexOf('\n');
                if (nl > 0) tzApplyImageData(body.slice(0, nl), body.slice(nl + 1));
            },
            'image_missing:': function (text) {
                // The host cannot serve that picture (no such file, not an image, too big).
                tzImageMissing(text);
            },
            'insert_image:': function (text) {
                // Host saved the image beside the document and gave us a relative path.
                if (text) insertPicture(text);
            },
            'paste_text:': function (text) {
                // Paste as Plain Text (Edit menu, right-click, Ctrl+Shift+V): the words only.
                pasteLikeCtrlV('', text, true);
            },
            'paste_rich:': function (text) {
                // The menus' Paste: the clipboard's HTML and plain text, pasted exactly as
                // Ctrl+V pastes them (pasteLikeCtrlV).
                const p = JSON.parse(text);
                pasteLikeCtrlV(p.html || '', p.text || '', false);
            },
            'busy:': function (text) {
                // The next tab is chosen, and this document is only still on screen; or a PDF is being written.
                tzHoldTyping(text === '1');
            },
            'new_document': function () {
                // Empty on purpose. Fake "Untitled Document" / "Start typing here..."
                // was real markdown: deleting it still left a CSS ::before on the
                // block (the 10px gutter rail) that innerText then saved as the file.
                documentLeaving();
                finishLoadContent('', false, false);
            },
            'rewrite_image_links:': function (text) {
                // The first save moved images pasted while untitled beside the document:
                // "<old>\t<new>" per line. Rewrite them in the model and on screen before
                // save_success records this text as saved.
                const pairs = text.split('\n').map(l => l.split('\t')).filter(p => p.length === 2 && p[0]);
                const swap = (s) => { let t = s; for (const p of pairs) t = t.split(p[0]).join(p[1]); return t; };
                _hostText = swap(_hostText);
                _contentCache = null;
                // Undo too: it brought the old links back, and the next save recycled the picture (2026-12-27).
                HistoryManager.undoStack.concat(HistoryManager.redoStack).forEach(s => { s.content = swap(s.content); });
                // The caret stays where it was: the next letters went to the end of the text, or in front of the picture.
                const at = typingInText() && currentSelection();
                if (state.mode === 'source') {
                    const was = sourceEditor.value, place = n => swap(was.slice(0, n)).length;
                    const from = place(sourceEditor.selectionStart), to = place(sourceEditor.selectionEnd);
                    sourceEditor.value = swap(was);
                    sourceEditor.setSelectionRange(from, to);
                }
                for (let i = 0; i < DocumentModel.blocks.length; i++) {
                    const raw = String(DocumentModel.blocks[i].raw == null ? '' : DocumentModel.blocks[i].raw);
                    const next = swap(raw);
                    if (next === raw) continue;
                    DocumentModel.setBlockRaw(i, next);
                    const el = lineOnPage(i);
                    if (el) { el.setAttribute('data-raw', next); renderBlockPreview(el, next); }
                }
                if (at && state.mode !== 'source') drawSelection(at.a, at.f);
            },
            'save_success': function () {
                state.lastSavedContent = _hostText;      // not what is here now: letters typed as it was written are not in it
                marksSaved();
                updateStatsNow();
            },
            'save_noted:': function (text) {
                handleSaveNoted('save_noted:' + text);
            },
            'export_html': function () {
                const gen = window.__shownGen || 0;
                generateExportHtml().then(function (html) { postAboutDocument('export_html_content:' + html, gen); })
                    .catch(function (e) { window.tzLogException('export as HTML', e); });
            },
            'table:': function (text) {
                // Table edits act on the table holding the caret. WPF has focus while
                // the menu is open, so the frozen selection is what we go on.
                const spec = text.split(':');
                applyTableOp(spec[0], spec.length > 1 ? spec[1] : null);
            },
            'cmd:': function (text) {
                handleCommand(text);
            },
            'fmt:': function (text) {
                applyFormatting(text);
            },
        };

        /** The entry for a message in one of the two tables: by its name, with the colon if it carries text. */
        function entryFor(table, msg) {
            const colon = msg.indexOf(':');
            return table[colon < 0 ? msg : msg.slice(0, colon + 1)];
        }

        if (window.chrome && window.chrome.webview) {
            window.chrome.webview.addEventListener('message', (event) => {
                const msg = event.data;
                if (!msg) return;
                const run = entryFor(HOST_MESSAGES, msg);
                if (run) run(msg.slice(msg.indexOf(':') + 1));
            });
        }

        // --- THEME APPLIER ---

        // Inline code's face, fetched before a document needs it: arriving after, it would move the lines.
        document.fonts.load("1em 'JetBrains Mono'");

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
            if (Object.keys(metrics).length && !firstApply && !direct) {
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

            // How much of the accent is on what is selected (--accent-bg). The host works it out
            // for each theme, DialogTheme.SelectedAlpha, and paints its own toolbar with it.
            root.setProperty('--sel', t.Sel || '');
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
            const el = was.el.isConnected ? was.el : lineOnPage(mi);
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
            if (typeof change === 'function') { change(); }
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
            let takenOver = false;
            const onReader = function () { takenOver = true; };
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
                if (takenOver) {
                    _spacingSeekToken++;
                    return;
                }
                PageGeometry.relayout();
                // A full invalidate here, deliberately: the seek below remounts the range at
                // once, and the remount re-runs the book text-size correction a new theme
                // size needs. (It never leaves a stale range, unlike the resize handler.)
                PageMap.invalidate(); PageChunks.invalidate();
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
            };
            seek();
            scheduleColumnSettle(seek);
            // A theme can change the font FAMILY, and a face not yet used is loaded
            // asynchronously; the layout it produces can arrive after the chain has looked.
            // One more seek once it has.
            if (document.fonts && document.fonts.ready) document.fonts.ready.then(seek);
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
        // One choice in the View menu comes the same way, and a profile may name only some of
        // them ({"lh":1.6}): the rest stay as they are.
        //
        // Justified and hyphenation are one switch: the browser justifies by stretching word
        // spaces and nothing else, so justified without hyphens is rivers of white, and ragged
        // right with them breaks words to close a gap that is not there. #editor reads
        // --tz-align and so does every book rule that asked to justify (applyBookStyles).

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
                const ps = paraSpacingProps(p.para, p.code === undefined ? _profileIsCode || isCodeDocument() : !!p.code);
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
            if (p.code !== undefined) _profileIsCode = !!p.code;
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
                        if (state.mode === 'source') { resizeSourceEditor(); }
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
            postMsg('view_profile_applied:' + (p.theme >= 0 ? p.theme : -1));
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
                    clearTimeout(_sidebarEdgeCloseTimer);
                    _sidebarEdgeCloseTimer = null;
                }
            });
            sidebar.addEventListener('mouseleave', function () {
                _pointerOverSidebar = false;
                // Leaving the bar while edge-open: close after a short grace so a diagonal
                // move toward the document is not a fight with the host hot-zone.
                if (!_sidebarEdgeOnly) return;
                if (_sidebarEdgeCloseTimer) {
                    clearTimeout(_sidebarEdgeCloseTimer);
                }
                _sidebarEdgeCloseTimer = setTimeout(function () {
                    _sidebarEdgeCloseTimer = null;
                    if (_pointerOverSidebar || !_sidebarEdgeOnly) return;
                    setSidebarCollapsed(true);
                    _sidebarEdgeOnly = false;
                }, 220);
            });
        }
        wireSidebarEdgePointerGuard();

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
            if (copy && copy.parentNode) copy.parentNode.removeChild(copy);
            if (editor) editor.classList.remove('tz-print-live-hidden');
            const src = document.getElementById('tzPrintSource');
            if (src && src.parentNode) src.parentNode.removeChild(src);
            document.body.classList.remove('tz-print-source');
        }

        // Source prints the source text, every line of it. The Source editor (CodeMirror)
        // draws only the lines near the screen, inside a box the height of the window, so
        // printing it gave one page: 9 of the README's 608 lines (2026-11-22). The copy is
        // the editor's whole text in a <pre>, shown only in print (typozen.css).
        const PRINT_MAX_SOURCE_CHARS = 8 * 1024 * 1024;
        function tzPrepareSourcePrint() {
            const text = sourceEditor ? String(sourceEditor.value || '') : '';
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
                if (!DocumentModel.blocks) return '';
                const n = DocumentModel.blocks.length;
                if (editor.querySelectorAll('.block').length >= n) return '';   // already whole
                if (n > PRINT_MAX_BLOCKS) return 'too-large:' + n;
                const copy = document.createElement('div');
                for (const a of Array.from(editor.attributes)) {
                    if (a.name === 'contenteditable') continue;
                    copy.setAttribute(a.name, a.value);
                }
                copy.classList.add('tz-print-copy');
                const frag = blocksFragment(0, n);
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
                tzRequestPendingImages(copy);
                // Any that were already cached have completed without an event.
                for (const img of Array.from(copy.querySelectorAll('img'))) {
                    if (img.complete && img.naturalWidth > 0 && img.getAttribute('data-pending') !== '1') done();
                }
                return 'ok:' + n;
            } catch (e) {
                window.tzLogException('print copy', e);
                tzEndPrintCopy();
                return '';
            }
        };
        window.addEventListener('afterprint', tzEndPrintCopy);

        /**
         * What the window can ask of a page ("cmd:<name>" or "cmd:<name>:<value>"), one entry each. The
         * page's own keys and buttons use them too. An entry gets the whole command.
         */
        const PAGE_COMMANDS = {
            // The host sends this when a menu closes. Alt+F, S (File, Save) leaves keyboard
            // focus on the menu bar and the Preview caret gone; this puts both back.
            'restore_editor_focus': function () {
                restoreEditorFocusAfterChrome();
            },
            'speak_word_kokoro:': function (cmd) {
                // Look up's speaker, when the closest quick voice is a Kokoro one (09-speech.js).
                const rest = cmd.substring(18), bar = rest.indexOf('|');
                if (bar > 0) speakWordKokoro(rest.substring(0, bar), rest.substring(bar + 1));
            },
            'read_aloud_doc': function () {
                toggleReading();
            },
            'read_bar:': function (cmd) {
                if (typeof window.setReadBar === 'function') window.setReadBar(cmd.substring(9));
            },
            'read_aloud_stop': function () {
                // The host cannot go on with this reading: another page is on screen, or the voice failed.
                stopIfReading();
            },
            'read_aloud_hold:': function (cmd) {
                // The Voice Sampler opened (on) or closed (off).
                window.holdReading(cmd.endsWith("on"));
            },
            'narrate_failed:': function (cmd) {
                if (window.narrateFailed && _narrStarting) window.narrateFailed(cmd.substring(15));
            },
            'narrator_starting:': function (cmd) {
                if (window.setNarratorStarting) window.setNarratorStarting(cmd.substring(18));
            },
            'narrate:': function (cmd) {
                // The sidecar is up; the page that asked does the rest.
                if (typeof window.startQwenNarration === 'function' && _narrStarting) {
                    window.startQwenNarration(cmd.substring(8));
                }
            },
            'narrator_settings:': function (cmd) {
                // Voice, style, speed and this book's cast, from Narrator Manager.
                if (typeof window.setNarratorSettings === 'function') window.setNarratorSettings(cmd.substring(18));
            },
            'narrate_warm:': function (cmd) {
                // The narrator was started ahead of use: render the passage on screen.
                if (typeof window.warmNarration === 'function') window.warmNarration(cmd.substring(13));
            },
            'narration_stop': function () {
                // Clear Stored Data is about to delete the audio and stop the narrator.
                if (typeof window.stopNarration === 'function') window.stopNarration();
            },
            'narrator_cast_scan': function () {
                // Narrator Manager asks who speaks in this book; the answer goes back as
                // host_narrator_cast.
                if (typeof window.narrationCastScan === 'function') window.narrationCastScan();
            },
            'narrator_cast_gemini': function () {
                // Narrator Manager asks for dialogue excerpts for Gemini Script Director.
                if (typeof window.narrationGeminiPayload === 'function') window.narrationGeminiPayload();
            },
            'narrator_chapter_info': function () {
                // Narrator Manager asks for the current chapter's block range and dialogue count.
                if (typeof window.narrationChapterInfo === 'function') window.narrationChapterInfo();
            },
            'narrator_script_done': function () {
                if (typeof window.narratorScriptDone === 'function') window.narratorScriptDone();
            },
            'narrator_script_merge:': function (cmd) {
                // Background chapter script arrived; merge into _narrCastScript without interrupting playback.
                if (typeof window.mergeNarratorScript === 'function') window.mergeNarratorScript(cmd.substring(22));
            },
            'narrator_trial:': function (cmd) {
                // Narrator Manager' Try it; answers come back as host_narrator_trial.
                window.narrationTrial(cmd.substring(15));
            },
            'narrator_trial_stop': function () {
                window.narrationTrialStop();
            },
            'narrator_trial_selection': function () {
                window.narrationTrialSelection();
            },
            'narr_monitor:': function (cmd) {
                // The narration monitor opened or closed: report each piece as it plays, or stop.
                window.setNarrMonitor(cmd.substring(13) === "on");
            },
            'narrator_status:': function (cmd) {
                // Starting the narrator can take a minute the first time. Say so, rather
                // than leave a menu click looking like it did nothing.
                const text = cmd.substring(16);
                if (!text) {
                    hideSpeechNotice();
                    if (window.setNarratorStarting) window.setNarratorStarting(null);
                }
                // While reading, the bar's caption says it (cmd:narrator_starting).
                else if (window.tzReadBarLive && window.tzReadBarLive()) { }
                else showSpeechNotice(text);
            },
            'kokoro_extension:': function (cmd) {
                // Where the installed speech engine lives, or "none". The page loads
                // nothing until this says there is something to load.
                if (typeof window.setKokoroExtension === 'function') {
                    window.setKokoroExtension(cmd.substring(17));
                }
            },
            'kokoro_voice:': function (cmd) {
                const voicePayload = cmd.substring(13);
                const parts = voicePayload.split(":");
                const voice = parts[0];
                const friendly = parts.length > 1 ? parts.slice(1).join(":") : "";
                if (typeof window.setKokoroVoice === 'function') window.setKokoroVoice(voice, friendly);
            },
            'kokoro_sample:': function (cmd) {
                const payload = cmd.substring(14);
                const idx1 = payload.indexOf(':');
                if (idx1 > 0) {
                    const speedStr = payload.substring(0, idx1);
                    const idx2 = payload.indexOf(':', idx1 + 1);
                    if (idx2 > 0) {
                        const voiceId = payload.substring(idx1 + 1, idx2);
                        const text = payload.substring(idx2 + 1);
                        const speed = parseFloat(speedStr) || 1.0;
                        if (typeof window.playKokoroSample === 'function') window.playKokoroSample(text, voiceId, speed);
                    }
                }
            },
            'stop_at_chapter:': function (cmd) {
                if (typeof window.setStopAtChapter === 'function') window.setStopAtChapter(cmd.endsWith("on"));
            },
            'wordwrap_on': function () { document.body.classList.remove("nowrap"); },
            'wordwrap_off': function () { document.body.classList.add("nowrap"); },

            // The scrubber is the one piece of reading chrome the page owns rather than the
            // shell, so hiding it has to come through here. A class, because
            // updatePageScrubber writes display on every page turn and would undo anything
            // set directly. In auto_idle/auto_off the page drives bottom-band hover via
            // passive pointer events so the host needs no 60ms polling timer.
            'scrubber_on': function () { setScrubberMode('on'); },
            'scrubber_idle': function () { setScrubberMode('idle'); },
            'scrubber_off': function () { setScrubberMode('off'); },
            'scrubber_auto_idle': function () { setScrubberMode('auto_idle'); },
            'scrubber_auto_off': function () { setScrubberMode('auto_off'); },
            'watch_surface_dirty': function () { armSurfaceDirtyWatch(); },
            'zen:': function (cmd) {
                const on = cmd.endsWith(':1');
                if (document.body.classList.contains('tz-zen') === on) return;
                document.documentElement.classList.add('tz-instant');
                document.body.classList.toggle('tz-zen', on);
                void document.body.offsetHeight;
                requestAnimationFrame(function () {
                    document.documentElement.classList.remove('tz-instant');
                });
            },

            // Search mode is shown in the host's status bar; the page's own notice only
            // stands in while that bar is not on screen. Clear search is the status bar's
            // way out of search mode, the same as the notice's button.
            'statusbar_shown:': function (cmd) {
                window.__tzStatusBarShown = cmd.endsWith(":1");
                document.body.classList.toggle('tz-statusbar-shown', window.__tzStatusBarShown);
                syncSearchModeNotice();
            },
            'clear_search': function () {
                exitSearchMode();
            },

            'set_font_family:': function (cmd) {
                const family = cmd.substring(16);
                let style = document.getElementById("tz-font-family-override");
                if (!style) {
                    style = document.createElement("style");
                    style.id = "tz-font-family-override";
                    document.head.appendChild(style);
                }
                applySpacing({}, function () {
                    style.textContent = family ? `body, #editor, #source-cm { font-family: ${family} !important; }` : '';
                });
            },
            'view_profile:': function (cmd) {
                let p = null;
                p = JSON.parse(cmd.substring(13));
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
            },

            'view_set:': function (cmd) {
                setTimeout(focusSourceIfNothing, 50);     // once the page has drawn the new mode
                // "view_set:<selector>:<value>" from one of the segmented controls.
                const bits = cmd.substring(9).split(':');
                const which = bits[0], value = bits[1];
                // On a PDF the layout is the PDF viewer's (10-pdf.js).
                if (window.tzPdfActive && which === 'layout') {
                    window.tzPdfViewSet(value);
                    return;
                }
                const change = {};
                if (which === 'mode') {
                    if (window.tzPdfActive && typeof window.tzClosePdf === 'function') {
                        window.tzClosePdf();
                    }
                    if (DocumentModel.kind === 'epub' && value !== 'reader') {
                        // OPTIMIZATION: Host is switching from an epub tab to a text tab.
                        // It sends view_set commands (mode, layout) BEFORE load_content.
                        // Tear down the DOM immediately, then strip the layout classes on the empty DOM,
                        // so upcoming view_set commands don't force massive layout reflows.
                        if (editor) editor.innerHTML = '';
                        leaveBookViewForMarkdown();
                        // The page is empty until the text arrives: show it in the incoming
                        // tab's look (held by view_profile), not the book's.
                        takePendingViewProfile();
                        DocumentModel.kind = 'text';
                        DocumentModel.partDrawn = false;        // nothing is drawn: the layout set next draws no part of the book
                        setLayout({ mode: 'wysiwyg' }); // Fast-forward past slow toggle_mode cycles
                    }
                    change.mode = value;
                }
                else if (which === 'layout') change.layout = value;
                else return;
                applyViewState(resolveViewState(currentViewState(), change));
                syncScratchEmpty();
            },
            'view_sync': function () {
                if (window.tzPdfActive) window.tzPdfViewSync(); else postViewState(currentViewState());
            },
            'debug_log:': function (cmd) {
                window.__tzDebugLog = (cmd.substring(10) === '1');
            },
            'host_zoom:': function (cmd) {
                // WebView2's ZoomFactor scales the whole page. The sidebar is chrome and
                // has to stay at menu size, so it divides the factor back out (see the
                // zoom rule on #sidebar in typozen.css).
                const z = parseFloat(cmd.substring(10));
                if (isFinite(z) && z > 0) {
                    document.documentElement.style.setProperty('--host-zoom', String(z));
                }
            },
            'set_column_mode:': function (cmd) {
                const twoCol = cmd.substring(16) === "2";
                
                const _anchorBlock = Math.max(0, lineBeingRead()), stickyLine = modelBlockStartLine(_anchorBlock);
                _readingAnchor = _anchorBlock;

                // Remember where the layout being left was sitting, and decide whether the
                // one being entered can simply be put back exactly as it was.


                markProgrammaticScroll(1200);

                setLayout({ columns: twoCol ? 2 : 1 });
                if (!twoCol) {
                    if (!isPaginatedLayout()) editor.scrollLeft = 0;
                    currentTwoColPage = 0;
                }
                // One column's page counts say nothing about two. Without this the totals
                // after a switch were part measurement of the layout just left, which is
                // why the same book reported a different length in each.
                PageChunks.invalidate();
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
                if (state.mode !== 'source') {
                    if (DocumentModel.kind === 'epub') {
                        // Never loadMarkdownContent(toMarkdown()) for a book (HTML → source dump).
                        remountBookSurface(_anchorBlock);
                    } else {
                        const shouldVirt = DocumentModel.shouldVirtualize();
                        if (DocumentModel.virtEnabled !== shouldVirt) {
                            const restoreHistory = HistoryManager.isRestoring;
                            HistoryManager.isRestoring = true;
                            const md = DocumentModel.toMarkdown();
                            loadMarkdownContent(md, _pagedTarget
                                ? { deferPaint: true }
                                : { deferPaint: true, stickyLine: stickyLine });
                            HistoryManager.isRestoring = restoreHistory;
                        } else if (!_pagedTarget) {
                            laterHere(function () { restoreStickyDocumentLine(stickyLine); }, null, 'drawn');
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
                scheduleColumnSettle(function () {
                    repaintFindHighlights();
                });

                // Report it: the selectors must follow the view however it was changed.
                // The host restores 2-column on startup through this command, and without
                // this the toolbar kept saying 1-Col over a two-column document.
                postViewState(currentViewState());
            },
            // mode_to_source: Preview -> Source directly (applyViewState). toggle_mode cycles
            // Preview -> Reader -> Source, and the Reader step made the whole laid-out
            // document non-editable only for the next step to make it editable again --
            // about 1.2 s on a 74 KB file, most of the 1.7 s a switch into Source took. The
            // direct request enters Source through the same branch as Reader -> Source, so
            // there is one way into Source, not two to keep in step.
            // A PDF has one mode. Switching the editor underneath it left the PDF hidden
            // behind an empty document, with no way back but reopening (Ed, 2026-09-30).
            'toggle_mode': function (cmd) {
                if (window.tzPdfActive) return;
                const directToSource = cmd === "mode_to_source";
                if (directToSource && state.mode === 'source') return;
                // The line at the top of the view being left -- what the user is looking at.
                // It goes to the top of the other view, and the two lay a line out alike, so
                // nothing on screen moves. Never the caret: it can be anywhere (a file opened
                // in Source used to leave it at the end). This used to take the LARGEST of the
                // view's line, the caret's line and two cached lines, so any stale number
                // ahead of the view won: Source showing line 1 with the caret on line 4000
                // opened Preview at line 4000 (2026-09-27). The caret goes across separately, to
                // the character it was at (holdViewCaret, 04e-view-caret.js).
                let stickyLine = 1;
                stickyLine = state.mode === 'source'
                    ? hardLineFromSourceScrollTop() : hardLineFromPreviewViewport();
                stickyLine = Math.max(1, stickyLine | 0);
                rememberStickyLine(stickyLine);

                if (state.mode === 'wysiwyg' && !directToSource) {
                    setLayout({ mode: 'reader' });
                    setEditorEditable(false);
                    applyEditorChromeForMode();
                    setLayout({ pages: true });
                } else if (state.mode === 'reader' || directToSource) {
                    // A book stays in Reader: there is nothing to edit and nothing to
                    // serialise to Source, so leaving would only produce an empty editor.
                    if (DocumentModel.kind === 'epub') {
                        postViewState(currentViewState());
                        return;
                    }
                    const caretPts = currentSelection();
                    setEditorEditable(true);
                    // Phase 1: flush active DOM → data-raw, then serialize (I3).
                    flushActiveBlockToRaw();
                    const md = getMarkdownContent();
                    const total = countHardLines(md);
                    if (stickyLine > total) stickyLine = Math.max(1, total);
                    rememberStickyLine(stickyLine);
                    holdViewCaret(takeViewCaret(md, caretPts), md, stickyLine);
                    sourceEditor.value = md;
                    // Keep undo stack: mode switch must not wipe history. Align stack top
                    // with the flushed document so the next edit/undo is coherent.
                    HistoryManager.catchUp(md);
                    editor.style.display = 'none';
                    sourceEditor.style.display = 'block';
                    setLayout({ mode: 'source' });
                    // Invalidate any pending Preview reload sticky timer so it cannot fire in Source.
                    window.__tzPaintGen = (window.__tzPaintGen || 0) + 1;
                    settleHeldViewCaret();
                    applyEditorChromeForMode();
                    resizeSourceEditor();
                    updateOutline();
                    // Restore immediately (not only next frame) so status/scroll match Source.
                    restoreStickyDocumentLine(stickyLine);
                    const srcSel0 = sourceEditor ? [sourceEditor.selectionStart, sourceEditor.selectionEnd] : null;
                    requestAnimationFrame(resizeSourceEditor);
                    laterHere(function () {
                        if (srcSel0 && sourceEditor && (sourceEditor.selectionStart !== srcSel0[0] || sourceEditor.selectionEnd !== srcSel0[1])) return;
                        restoreStickyDocumentLine(stickyLine);
                    }, null, 'caret');
                } else {
                    setEditorEditable(true);
                    editor.classList.remove('reader-mode');
                    setLayout({ columns: 1 });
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
                        wasRestoring = HistoryManager.isRestoring;
                        HistoryManager.isRestoring = true;
                        // Always full markdown render (lists, headings, …). Large docs paint
                        // progressively inside loadMarkdownContent — never leave plain "-" text.
                        // Pass stickyLine so load does not leave you on block 0 / Ln 1.
                        loadMarkdownContent(src, { stickyLine: stickyLine, stickyAtTop: true });
                    } finally {
                        {
                            HistoryManager.isRestoring = wasRestoring;
                            // If the user edited in Source, record that as a stack frame
                            // so Ctrl+Z can still step back after returning to Preview.
                            const live = src;
                            HistoryManager.catchUp(live);
                        }
                    }
                    sourceEditor.style.display = 'none';
                    editor.style.display = 'block';
                    setLayout({ mode: 'wysiwyg' });
                    applyEditorChromeForMode(); // restore page margins + main-container scroll
                    // Restore after layout: first paint may have zero rects while display flips.
                    // Hold stickyLine closed over rAF so a late paint cannot leave you mid-doc.
                    const stickyToPreview = stickyLine;
                    settleHeldViewCaret();
                    // Only while this document is still the one loaded. A tab switch sends the
                    // mode first and the new tab's text after (by fetch, when large): these
                    // late restores then scrolled the NEW document to the old one's line --
                    // Source at 3904 of one file opened the other tab at 3904 (2026-09-27).
                    restoreStickyDocumentLine(stickyToPreview, false, 0);
                    const still = stillHere('caret');
                    const restorePreviewSticky = function () { if (still()) restoreStickyDocumentLine(stickyToPreview, false, 0); };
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
                    const s = document.getElementById('sidebarSearchInput');
                    return s ? String(s.value || '').trim() : '';
                })();
                const liveQ = (isFindBarOpen()
                    ? ((document.getElementById('findInput') || {}).value || '')
                    : '') || sideQ || findState.query || '';
                if (liveQ) {
                    runFind(liveQ, true, { navigate: false });
                    // Keep 1/N near the reading position (do not leave match 0 after mode switch).
                    if (typeof syncSearchIndexToLocation === 'function'
                        && !window.__tzExternalSearchActive) {
                        syncSearchIndexToLocation();
                    }
                    if (isFindBarOpen()) focusFindInput();
                } else {
                    clearFindHighlights();
                }
                // Reader/Preview/Source changes whether pages apply at all.
                syncPaginationClass();
                applyEditorChromeForMode();
                scheduleColumnSettle(function () { ensurePageWindow(); PageMap.invalidate(); PageChunks.invalidateCounts(); updatePageIndicator(); });
                // The other view's text is now on screen: check its spelling.
                scheduleSpellCheck();
                // Mode changes from the toolbar selector (and host view_set), not a shortcut.
                postViewState(currentViewState());
                if (cmd === 'toggle_mode') viewFlagsChanged();
            },
            'mode_to_source': function (cmd) { PAGE_COMMANDS['toggle_mode'](cmd); },
            'select_all': function () {
                // Edit > Select All. Route to any active or recently-focused UI input (Find bar /
                // Search sidebar) first, then Source or Preview.
                const box = textBoxInUse();
                if (box) {
                    keyboardTo(box, { select: true });
                } else if (state.mode === 'source' && sourceEditor) {
                    keyboardToText(); sourceEditor.select();
                } else {
                    keyboardToText();
                    selectAllDocument();
                }
            },
            'toggle_sidebar': function () {
                // User pin: open if collapsed (or only edge-open), close if permanently open.
                // Edge-hover leaves the bar open without pinning; a toolbar click in that
                // state must pin it, not slam it shut.
                if (!sidebar) return;
                if (sidebar.classList.contains('collapsed')) {
                    setSidebarCollapsed(false);
                    postSidebarState();
                } else if (_sidebarEdgeOnly) {
                    postSidebarState(); // keep open, pin permanently
                } else {
                    setSidebarCollapsed(true);
                    postSidebarState();
                }
                viewFlagsChanged();
            },
            'sidebar_edge:': function (cmd) {
                // Temporary left-edge hover. Never posts sidebar_state — that would pin.
                if (!sidebar) return;
                wireSidebarEdgePointerGuard();
                if (cmd === "sidebar_edge:1") {
                    if (_sidebarEdgeCloseTimer) {
                        clearTimeout(_sidebarEdgeCloseTimer);
                        _sidebarEdgeCloseTimer = null;
                    }
                    if (!sidebar.classList.contains('collapsed')) return; // already open (pinned)
                    setSidebarCollapsed(false);
                    _sidebarEdgeOnly = true;
                } else {
                    if (!_sidebarEdgeOnly) return; // pinned open stays open
                    // Host leave-hot-zone: keep open while the pointer is still on the bar.
                    if (_pointerOverSidebar) return;
                    if (_sidebarEdgeCloseTimer) {
                        clearTimeout(_sidebarEdgeCloseTimer);
                    }
                    // Brief grace so a move from the left strip into the search row is not
                    // a close-open-close flicker when host ticks before mouseenter fires.
                    _sidebarEdgeCloseTimer = setTimeout(function () {
                        _sidebarEdgeCloseTimer = null;
                        if (!_sidebarEdgeOnly || _pointerOverSidebar) return;
                        setSidebarCollapsed(true);
                        _sidebarEdgeOnly = false;
                    }, 180);
                }
            },
            'goto_page': function () {
                openGoToPageDialog();
            },
            'goto_chapter': function () {
                if (typeof _currentChapterBi === 'number' && _currentChapterBi >= 0) {
                    captureReturnJump();
                    goToReadingBlock(_currentChapterBi);
                }
            },
            'mark_toggle': function () {
                if (!annotateSelection()) toggleMarkAtBlock(markTargetBlock());
            },
            'show_marks': function (cmd) {
                openSidebarOn(cmd.slice(5));
            },
            'show_outline': function (cmd) { PAGE_COMMANDS['show_marks'](cmd); },
            'show_search': function (cmd) { PAGE_COMMANDS['show_marks'](cmd); },
            'return_jump': function () {
                returnFromJump();
            },
            'toggle_search_sidebar': function () {
                // Alt+S, the ZenSeek gesture. Closed, or open on another tab, means the
                // user wants search: reveal it. Only a sidebar already showing Search
                // collapses, so the key is a true toggle rather than an open-only.
                const searchPane = document.getElementById('tab-search');
                const showingSearch = searchPane && searchPane.classList.contains('active');
                if (sidebar.classList.contains('collapsed') || !showingSearch) {
                    let savedSticky = (_stickyLineCache | 0);
                    if (state.mode === 'wysiwyg') {
                        const liveCaret = getCaretLineNumber();
                        if (liveCaret >= 1) savedSticky = liveCaret;
                    }
                    if (window.markProgrammaticScroll) window.markProgrammaticScroll(800);
                    setSidebarCollapsed(false);
                    postSidebarState();
                    if (savedSticky !== null && savedSticky >= 1) {
                        rememberStickyLine(savedSticky);
                    }
                    if (typeof switchTab === 'function') switchTab('search');
                    wireSidebarSearch();
                    // Seed from the selection, else restore the last Search query.
                    const input = document.getElementById('sidebarSearchInput');
                    if (input) {
                        input.value = selectionAsQuery() || input.value;
                        if (!String(input.value || '').trim()
                            && typeof _lastSearchQuery === 'string' && _lastSearchQuery) {
                            input.value = _lastSearchQuery;
                        }
                        if (input.value) {
                            runFind(input.value, true, { navigate: false });
                            if (typeof syncSearchIndexToLocation === 'function') {
                                if (!window.__tzExternalSearchActive) syncSearchIndexToLocation();
                            }
                        }
                        updateSidebarSearchCount();
                        updateSearchSidebar();
                        
                        focusSidebarSearchInput(true);
                        armSidebarSearchIdle();
                    } else {
                        focusSidebarSearchInput(true);
                        armSidebarSearchIdle();
                    }
                } else {
                    const savedStickyClose = (_stickyLineCache | 0);
                    if (window.markProgrammaticScroll) window.markProgrammaticScroll(800);
                    setSidebarCollapsed(true);
                    postSidebarState();
                    if (savedStickyClose !== null && savedStickyClose >= 1) {
                        rememberStickyLine(savedStickyClose);
                    }
                    cancelSidebarSearchIdle();
                    const input = document.getElementById('sidebarSearchInput');
                    if (input) input.value = '';
                    runFind('', false, { navigate: false });
                    updateSidebarSearchCount();
                    updateSearchSidebar();
                    if (typeof commitSearchFocus === 'function') commitSearchFocus();
                }
                scheduleSavePreferences();
                viewFlagsChanged();
            },
            'clear_local_storage': function () {
                // Host-driven purge. This drops the live values; the backing LevelDB keeps
                // superseded copies until it compacts, so the host also deletes the store
                // itself at next launch.
                localStorage.clear();
                clearSearchHistoryOnly();
                const mc = document.getElementById('findMatchCase');
                const ww = document.getElementById('findWholeWord');
                if (mc) mc.checked = false;
                if (ww) ww.checked = false;
                syncSearchOptionButtons();
            },
            'view_defaults': function () {
                // Reset View Settings, sent to both pages: what each of them keeps for itself.
                if (state.focusMode) handleCommand('toggle_focus');
                if (state.typewriterMode) handleCommand('toggle_typewriter');
                if (sidebar && !sidebar.classList.contains('collapsed') && !_sidebarEdgeOnly) handleCommand('toggle_sidebar');
                handleCommand('set_font_family:');
                if (typeof window.tzPdfViewDefaults === 'function') window.tzPdfViewDefaults();
            },
            'toggle_focus': function () {
                state.focusMode = !state.focusMode;
                editor.classList.toggle('focus-mode', state.focusMode);
                viewFlagsChanged();
            },
            'toggle_typewriter': function () {
                state.typewriterMode = !state.typewriterMode;
                // Immediate feedback when turning on — scroll active line/block to vertical center
                if (state.typewriterMode) applyTypewriterScroll(true);
                viewFlagsChanged();
            },
            // On a PDF, Undo and Redo are the annotation editor's (10-pdf.js).
            'undo': function () { if (window.tzPdfActive) window.tzPdfEditAction('undo'); else HistoryManager.undo(); },
            'redo': function () { if (window.tzPdfActive) window.tzPdfEditAction('redo'); else HistoryManager.redo(); },
            'find': function () {
                openFindBar();
            },
            'find_replace': function () {
                openFindBar(null, true);
            },
            'help_syntax': function () {
                // Open, do not toggle. F1 can arrive from page JS and from the host
                // key filter for the same key; toggling made a working F1 look dead.
                closeTzOverlay('aboutModal');
                closeTzOverlay('narrHelpModal');
                if (typeof window.tzResetHelpFilter === 'function') window.tzResetHelpFilter();
                if (!isTzOverlayOpen('helpModal'))
                    openTzOverlay('helpModal', 'helpClose', 'helpOk');
                keyboardTo(document.getElementById('helpFilter'));
            },
            'help_narration:': function (cmd) {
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
            },
            'help_about': function () {
                closeTzOverlay('helpModal');
                closeTzOverlay('narrHelpModal');
                if (!isTzOverlayOpen('aboutModal'))
                    openTzOverlay('aboutModal', 'aboutClose', 'aboutOk');
            },
        };

        let _scrubberAutoMode = null; // null | 'idle' | 'off'
        let _scrubberAutoHover = false;
        let _scrubberAutoHideTimer = null;
        const SCRUBBER_AUTO_BAND_PX = 40;
        const SCRUBBER_AUTO_HIDE_MS = 400;

        function applyScrubberClass(mode) {
            if (mode === 'on') {
                document.body.classList.remove("tz-no-scrubber", "tz-scrubber-idle");
                requestAnimationFrame(() => { updatePageScrubber(); });
            } else if (mode === 'idle') {
                document.body.classList.remove("tz-no-scrubber");
                document.body.classList.add("tz-scrubber-idle");
                requestAnimationFrame(() => { updatePageScrubber(); });
            } else {
                document.body.classList.remove("tz-scrubber-idle");
                document.body.classList.add("tz-no-scrubber");
            }
        }

        function setScrubberAutoHover(on) {
            if (!_scrubberAutoMode || _scrubberAutoHover === on) return;
            _scrubberAutoHover = on;
            applyScrubberClass(on ? 'on' : _scrubberAutoMode);
        }

        function scheduleScrubberAutoHide() {
            if (_scrubberAutoHideTimer) clearTimeout(_scrubberAutoHideTimer);
            _scrubberAutoHideTimer = setTimeout(() => {
                _scrubberAutoHideTimer = null;
                setScrubberAutoHover(false);
            }, SCRUBBER_AUTO_HIDE_MS);
        }

        function onScrubberAutoPointerMove(e) {
            if (!_scrubberAutoMode) return;
            const nearBottom = e.clientY >= (window.innerHeight - SCRUBBER_AUTO_BAND_PX)
                || (_scrubberAutoHover && (e.buttons & 1) !== 0);
            if (nearBottom) {
                if (_scrubberAutoHideTimer) { clearTimeout(_scrubberAutoHideTimer); _scrubberAutoHideTimer = null; }
                setScrubberAutoHover(true);
            } else if (_scrubberAutoHover && !_scrubberAutoHideTimer) {
                scheduleScrubberAutoHide();
            }
        }

        function onScrubberAutoPointerLeave(e) {
            if (!_scrubberAutoMode || !_scrubberAutoHover || (e && (e.buttons & 1) !== 0)) return;
            scheduleScrubberAutoHide();
        }

        function setScrubberMode(mode) {
            if (_scrubberAutoHideTimer) { clearTimeout(_scrubberAutoHideTimer); _scrubberAutoHideTimer = null; }
            const autoBase = mode === 'auto_idle' ? 'idle' : (mode === 'auto_off' ? 'off' : null);
            const wasAuto = !!_scrubberAutoMode;
            _scrubberAutoMode = autoBase;
            if (autoBase && !wasAuto) {
                window.addEventListener('pointermove', onScrubberAutoPointerMove, { passive: true });
                document.addEventListener('pointerleave', onScrubberAutoPointerLeave, { passive: true });
            } else if (!autoBase && wasAuto) {
                window.removeEventListener('pointermove', onScrubberAutoPointerMove);
                document.removeEventListener('pointerleave', onScrubberAutoPointerLeave);
                _scrubberAutoHover = false;
            }
            applyScrubberClass(autoBase ? (_scrubberAutoHover ? 'on' : autoBase) : mode);
        }

        let _surfaceDirtyWatched = false;
        const SURFACE_DIRTY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'input', 'scroll'];
        function onSurfaceDirtyEvent() {
            if (!_surfaceDirtyWatched) return;
            _surfaceDirtyWatched = false;
            for (let i = 0; i < SURFACE_DIRTY_EVENTS.length; i++) {
                window.removeEventListener(SURFACE_DIRTY_EVENTS[i], onSurfaceDirtyEvent, true);
            }
            postMsg('surface_dirty');
        }
        function armSurfaceDirtyWatch() {
            if (_surfaceDirtyWatched) return;
            _surfaceDirtyWatched = true;
            for (let i = 0; i < SURFACE_DIRTY_EVENTS.length; i++) {
                window.addEventListener(SURFACE_DIRTY_EVENTS[i], onSurfaceDirtyEvent, { capture: true, passive: true });
            }
        }

        function viewFlagsChanged() {
            postViewFlags();
            scheduleSavePreferences();
        }

        function handleCommand(cmd) {
            const run = entryFor(PAGE_COMMANDS, cmd);
            if (run) run(cmd);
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
            if (refocus !== false) returnFocusToText(picker);
        }

        /** Number fields for sizes beyond the 10×8 grid. */
        function openTableCustomModal() {
            const modal = document.getElementById('tableModal');
            if (modal) {
                modal.style.display = 'flex';
                const colInput = document.getElementById('tblCols');
                if (colInput) {
                    keyboardTo(colInput, { select: true });
                }
            }
        }

        function closeTableModal() {
            const modal = document.getElementById('tableModal');
            modal.style.display = 'none';
            returnFocusToText(modal);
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
            modal.removeAttribute('hidden');
            modal.hidden = false;
            modal.classList.add('open');
            const panel = modal.querySelector('.tz-help-panel');
            const closeBtn = (closeId && document.getElementById(closeId))
                || (okId && document.getElementById(okId));
            keyboardTo(closeBtn || panel);
        }

        function closeTzOverlay(id) {
            const modal = document.getElementById(id);
            if (!modal) return;
            const wasOpen = modal.classList.contains('open') || !modal.hasAttribute('hidden');
            modal.classList.remove('open');
            modal.hidden = true;
            if (!wasOpen) return;
            // The host may have shown this page over a native tab just for this panel.
            postMsg('overlay_closed');
            returnFocusToText(modal);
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
                    postMsg('open_user_guide');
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
                        const ta = document.createElement('textarea');
                        ta.value = txt;
                        ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
                        document.body.appendChild(ta);
                        ta.select();
                        document.execCommand('copy');
                        ta.remove();
                        markCopied();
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
                    postMsg('feedback');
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
                    postMsg('support');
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
                        keyboardTo(hf);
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

            // After the caret's line, or in its place when it is empty: no text is split or replaced.
            const at = commandPlace(), lines = at ? at.lines : documentLines(), i = at ? at.hi.index : lines.length - 1;
            const blank = !lines[i].trim(), line = blank ? i : i + 1;
            applyEdit(state.mode === 'source'
                ? { from: line, to: i, lines: tableMd.split('\n'), caret: { line: line, offset: 2 } }
                : { from: line, to: i, lines: [tableMd], caret: { line: line, cell: 0 } });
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


