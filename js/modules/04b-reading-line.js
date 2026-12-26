// TypoZen module: 04b-reading-line.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// The line the reader is on: the caret's line number, the line at the top of the view, and
// keeping it there when the view changes.

        /**
         * setRangeText / setSelectionRange often scrolls the caret into view (≈1–2 lines).
         * Preserve scroll so multi-line bold does not disorient mid-document.
         */
        function withSourceScrollPreserved(fn) {
            if (!sourceEditor) { try { return fn(); } catch (e0) { return; } }
            let st = 0, sl = 0;
            try {
                st = sourceEditor.scrollTop || 0;
                sl = sourceEditor.scrollLeft || 0;
            } catch (e1) {}
            let result;
            try { result = fn(); } catch (e2) { result = undefined; }
            function pin() {
                try {
                    sourceEditor.scrollTop = st;
                    sourceEditor.scrollLeft = sl;
                } catch (e3) {}
            }
            pin();
            try { requestAnimationFrame(pin); } catch (e4) { setTimeout(pin, 0); }
            return result;
        }

        function getAncestorBlock(node) {
            while (node && node !== document && node !== editor) {
                if (node.classList && node.classList.contains('block')) return node;
                node = node.parentNode;
            }
            return null;
        }

        let currentActiveBlock = null;
        let _lastCaretLine = 1;

        /** Center active block / source caret line in #main-container (typewriter mode). */
        function applyTypewriterScroll(force) {
            if (!force && !state.typewriterMode) return;
            if (!mainContainer) return;
            try {
                if (state.mode === 'source' && sourceEditor) {
                    const pos = sourceEditor.selectionStart || 0;
                    // Scroll only -- this runs on every caret move, and it used to move the
                    // caret to the start of its line each time (both Source surfaces).
                    sourceEditor.scrollToOffset(pos, 0, 'center');   // the caret's line, centred
                    return;
                }
                const block = currentActiveBlock
                    || (document.activeElement && document.activeElement.classList
                        && document.activeElement.classList.contains('block') ? document.activeElement : null);
                if (!block || !editor.contains(block)) return;
                const cRect = mainContainer.getBoundingClientRect();
                const bRect = block.getBoundingClientRect();
                const delta = (bRect.top + bRect.height / 2) - (cRect.top + cRect.height / 2);
                if (force || Math.abs(delta) > 8) {
                    mainContainer.scrollTop += delta;
                }
            } catch (e) {}
        }

        /** Total document lines (same basis as status "total"). */
        function getTotalLineCount(precomputedContent) {
            // From the model, not by rebuilding the document from the page. The status bar
            // asks on every caret move; getMarkdownContent() re-serialises every laid-out
            // block, measuring each one's visual lines, and in 2-Col every block is laid
            // out. Measured 2026-09-29 on a 200,000-character document: 68 ms of the 120 ms
            // an Enter took in 2-Col, and the lag Ed felt as "useless as an editor". The
            // model holds each block's Markdown already; counting its newlines is the same
            // arithmetic modelBlockStartLine uses for the caret's own line, so the two agree.
            if (precomputedContent == null && state.mode !== 'source' && DocumentModel.kind !== 'epub'
                && DocumentModel.blocks && DocumentModel.blocks.length) {
                // Trailing empty blocks are not lines of the text (the serialised document
                // drops them), so they are not counted: Source's total is the reference.
                let n = DocumentModel.blocks.length;
                while (n > 1 && !(DocumentModel.blocks[n - 1] && String(DocumentModel.blocks[n - 1].raw || '').trim())) n--;
                return Math.max(1, modelBlockStartLine(n) - 1);
            }
            // Source: CodeMirror already knows its line count. getMarkdownContent() here
            // rebuilt the whole document model and split the text, on every caret move.
            if (precomputedContent == null && state.mode === 'source'
                && sourceEditor && sourceEditor.view) {
                return sourceEditor.view.state.doc.lines;
            }
            const content = precomputedContent != null ? precomputedContent : getMarkdownContent();
            if (!content || content.length === 0) return 1;
            return content.split(/\r?\n/).length;
        }

        /**
         * Lines in one block raw (min 1 for empty blocks so line numbers stay contiguous).
         */
        function linesInBlockRaw(raw) {
            const s = String(raw == null ? '' : raw);
            if (!s.length) return 1;
            let n = 1;
            for (let i = 0; i < s.length; i++) {
                if (s.charCodeAt(i) === 10) n++;
            }
            return n;
        }

        /**
         * 1-based line of the first line of model block `blockIndex` (0-based).
         */
        function modelBlockStartLine(blockIndex) {
            if (!DocumentModel.blocks) return 1;
            let line = 1;
            const n = Math.min(blockIndex | 0, DocumentModel.blocks.length);
            // A book's raw is HTML, so counting newlines in it measures the markup rather
            // than the reading position -- and everything that navigates by line then lands
            // somewhere unrelated. Its text is what a line means here.
            const book = DocumentModel.kind === 'epub';
            for (let i = 0; i < n; i++) {
                line += book ? linesInBlockRaw(DocumentModel.blockText(i))
                             : linesInBlockRaw(DocumentModel.blocks[i] ? DocumentModel.blocks[i].raw : '');
            }
            return line;
        }

        /**
         * 1-based caret line in the full document (for status bar). Always 1..total.
         * Under virtualization, only a window of .block nodes is mounted — counting those
         * alone reported "Ln 73/4532" while viewing the last line. Prefer model indices.
         */
        function getCaretLineNumber(precomputedContent, knownTotal) {
            try {
                // The stats pass has just counted the lines of this same text; splitting it
                // again here doubled that work on every pass.
                const total = knownTotal >= 1 ? knownTotal : getTotalLineCount(precomputedContent);
                let caret = 1;

                if (state.mode === 'source' && sourceEditor) {
                    const pos = sourceEditor.selectionStart || 0;
                    caret = sourceEditor.view
                        ? sourceEditor.view.state.doc.lineAt(pos).number
                        : (sourceEditor.value.substring(0, pos).split(/\r?\n/).length || 1);
                } else {
                    const sel = window.getSelection();
                    const selInEditor = !!(sel && sel.anchorNode && editor
                        && editor.contains(sel.anchorNode));
                    let active = currentActiveBlock;
                    if (selInEditor) {
                        active = getAncestorBlock(sel.anchorNode) || active;
                    }

                    // No live caret in the editor (typical while paging/reading): report the
                    // line on screen. Returning a stale _lastCaretLine left status at "Ln 1"
                    // forever after load while sticky/content sat mid-document.
                    if (!selInEditor) {
                        try {
                            const view = hardLineFromPreviewViewport() | 0;
                            if (view >= 1) return Math.min(view, total);
                        } catch (eV) {}
                        if (DocumentModel.virtEnabled
                            && DocumentModel.blocks && DocumentModel.blocks.length) {
                            try {
                                const idx = Math.max(0, currentReadingBlock());
                                return Math.min(Math.max(1, modelBlockStartLine(idx)), total);
                            } catch (eVirt) {}
                        }
                        const frozen = Math.max(1, _stickyLineCache | 0, _lastCaretLine | 0);
                        return Math.min(frozen, total);
                    }
                    if (!active || !editor || !editor.contains(active)) {
                        return 1;
                    } else {
                        let within = 0;
                        const rawAttr = active.hasAttribute('data-raw')
                            ? active.getAttribute('data-raw')
                            : (active.innerText || '');
                        const blockLines = linesInBlockRaw(rawAttr);
                        if (selInEditor && sel.rangeCount && active.contains(sel.anchorNode)) {
                            try {
                                const r = document.createRange();
                                r.selectNodeContents(active);
                                r.setEnd(sel.anchorNode, sel.anchorOffset);
                                within = r.toString().split(/\r?\n/).length - 1;
                                if (within < 0) within = 0;
                                if (within >= blockLines) within = blockLines - 1;
                            } catch (e) { within = 0; }
                        }

                        let mi = -1;
                        try {
                            mi = DocumentModel.modelIndexOfEl(active);
                        } catch (eMi) { mi = -1; }

                        if (mi >= 0 && DocumentModel.blocks
                            && DocumentModel.blocks.length) {
                            caret = modelBlockStartLine(mi) + within;
                        } else {
                            const blocks = editor.querySelectorAll('.block');
                            let line = 1;
                            for (let i = 0; i < blocks.length; i++) {
                                const b = blocks[i];
                                const raw = b.hasAttribute('data-raw')
                                    ? b.getAttribute('data-raw') : (b.innerText || '');
                                const bl = linesInBlockRaw(raw);
                                if (b === active) {
                                    caret = line + within;
                                    break;
                                }
                                line += bl;
                            }
                        }
                    }
                }

                if (caret < 1) caret = 1;
                if (caret > total) caret = total;
                return caret;
            } catch (e) {
                return 1;
            }
        }

        /**
         * 1-based hard line from markdown string + char offset (canonical for stickiness).
         */
        function lineFromMarkdownOffset(md, offset) {
            md = String(md == null ? '' : md);
            let off = offset | 0;
            if (off < 0) off = 0;
            if (off > md.length) off = md.length;
            let line = 1;
            for (let i = 0; i < off; i++) {
                if (md.charCodeAt(i) === 10) line++;
            }
            return line;
        }

        /**
         * Map 1-based hard line → model block index and line-within-block (0-based).
         */
        function modelLocationFromDocumentLine(line1Based) {
            const blocks = DocumentModel.blocks
                ? DocumentModel.blocks : [];
            if (!blocks.length) return { blockIndex: 0, within: 0 };
            // The inverse of modelBlockStartLine, and it has to measure the same thing: a
            // book's lines are its text. Counting newlines in the markup instead sent every
            // line-based restore to an unrelated block.
            const book = DocumentModel.kind === 'epub';
            const linesOf = function (bi) {
                return linesInBlockRaw(book ? DocumentModel.blockText(bi) : blocks[bi].raw);
            };
            let remaining = Math.max(1, line1Based | 0);
            for (let bi = 0; bi < blocks.length; bi++) {
                const bl = linesOf(bi);
                if (remaining <= bl) {
                    return { blockIndex: bi, within: remaining - 1 };
                }
                remaining -= bl;
            }
            const last = blocks.length - 1;
            return { blockIndex: last, within: Math.max(0, linesOf(last) - 1) };
        }

        /**
         * Last known document line while the user was actually editing.
         * WPF Preview/Source button steals focus BEFORE cmd:toggle_mode runs; the textarea
         * then often reports selectionStart=0 → capture would wrongly return line 1.
         * We freeze the line on every real edit/selection while focused.
         */
        let _stickyLineCache = 1;

        function rememberStickyLine(line) {
            const n = line | 0;
            if (n >= 1) {
                _stickyLineCache = n;
            }
        }

        /**
         * Host Preview/Source buttons often zero selectionStart while focus still
         * reports the textarea. Never let a poisoned "offset 0 → line 1" clobber a
         * higher sticky line the user actually had.
         */
        function isPoisonedSourceLineOne(liveLine, pos) {
            const live = liveLine | 0;
            const cache = _stickyLineCache | 0;
            if (live > 1) return false;
            if (cache <= 1) return false;
            // offset 0 with a higher cached line is the classic focus-steal poison
            if ((pos | 0) === 0) return true;
            return false;
        }

        /** Update cache only while the source textarea still has focus. */
        function rememberStickyFromSourceIfFocused() {
            if (state.mode !== 'source' || !sourceEditor) return;
            try {
                if (!isSourceFocused()) return;
                const pos = sourceEditor.selectionStart | 0;
                const live = lineFromMarkdownOffset(sourceEditor.value || '', pos);
                if (isPoisonedSourceLineOne(live, pos)) return; // keep cache
                rememberStickyLine(live);
            } catch (e) {}
        }

        /** Update cache from preview selection/active block while focus is in the editor. */
        function rememberStickyFromPreviewIfFocused() {
            if (state.mode === 'source') return;
            try {
                const sel = window.getSelection();
                const inEd = sel && sel.anchorNode && editor && editor.contains(sel.anchorNode);
                if (!inEd && !(currentActiveBlock && editor && editor.contains(currentActiveBlock))) return;
                const line = captureStickyDocumentLineLive();
                // Do not collapse sticky to 1 when selection was destroyed by chrome
                if ((line | 0) <= 1 && (_stickyLineCache | 0) > 1 && !inEd) return;
                if (line >= 1) rememberStickyLine(line);
            } catch (e) {}
        }

        /**
         * Live read of sticky line (no focus-steal protection). Used while focused.
         */
        function captureStickyDocumentLineLive() {
            if (state.mode === 'source' && sourceEditor) {
                const pos = sourceEditor.selectionStart | 0;
                return lineFromMarkdownOffset(sourceEditor.value || '', pos);
            }
            let mi = -1;
            let within = 0;
            const sel = window.getSelection();
            if (sel && sel.anchorNode && editor && editor.contains(sel.anchorNode)) {
                const b = getAncestorBlock(sel.anchorNode);
                if (b) {
                    mi = DocumentModel.modelIndexOfEl(b);
                    if (mi >= 0 && sel.rangeCount) {
                        try {
                            const raw = b.getAttribute('data-raw') || '';
                            const blockLines = linesInBlockRaw(raw);
                            const r = document.createRange();
                            r.selectNodeContents(b);
                            r.setEnd(sel.anchorNode, sel.anchorOffset);
                            within = r.toString().split(/\r?\n/).length - 1;
                            if (within < 0) within = 0;
                            if (within >= blockLines) within = blockLines - 1;
                        } catch (eW) { within = 0; }
                    }
                }
            }
            if (mi < 0 && currentActiveBlock && editor && editor.contains(currentActiveBlock)) {
                mi = DocumentModel.modelIndexOfEl(currentActiveBlock);
            }
            if (mi < 0) return Math.max(1, _stickyLineCache | 0);
            return modelBlockStartLine(mi) + within;
        }

        /**
         * Document line at the top of the Preview/Reader viewport (what the user is looking
         * at). Source already has hardLineFromSourceScrollTop; without this, scrolling Preview
         * without clicking left sticky at an old caret and mode switch jumped away.
         */
        function hardLineFromPreviewViewport() {
            try {
                if (!DocumentModel.blocks
                    || !DocumentModel.blocks.length) return 1;
                const at = currentReadingBlock(), mi = at >= 0 ? at : _readingAnchor;
                if (!(mi >= 0)) return Math.max(1, _stickyLineCache | 0);
                return modelBlockStartLine(mi);
            } catch (e) {
                return Math.max(1, _stickyLineCache | 0, 1);
            }
        }

        /** Debounce status Ln updates while paging (full stats are not free on large docs). */
        let _stickyStatsTimer = null;

        /** Keep sticky cache aligned with the visible page while scrolling Preview. */
        function rememberStickyFromPreviewScroll() {
            if (state.mode === 'source') return;
            try {
                // Do not steal sticky line on scroll if search is open
                const searchPane = document.getElementById('tab-search');
                const showingSearch = searchPane && searchPane.classList.contains('active');
                if (showingSearch && !window.__tzExternalSearchActive) return;

                const line = hardLineFromPreviewViewport();
                if (line >= 1) {
                    rememberStickyLine(line);
                    // Status Ln used to lag forever at 1 while sticky tracked the page.
                    if ((_lastCaretLine | 0) !== (line | 0)) {
                        _lastCaretLine = line;
                        if (_stickyStatsTimer) {
                            try { clearTimeout(_stickyStatsTimer); } catch (eT) {}
                        }
                        _stickyStatsTimer = setTimeout(function () {
                            _stickyStatsTimer = null;
                            try {
                                const live = (hardLineFromPreviewViewport() | 0);
                                if (live >= 1) updateStatsNow({ forceCaretLine: live });
                            } catch (eS) {}
                        }, 280);
                    }
                }
            } catch (e) {}
        }

        /**
         * Scroll/mount so model block `blockIndex` is VISIBLE in #main-container.
         * Height-map estimates (prefixHeight) often overshoot: status can show Ln N
         * while the block sits above the viewport. After estimate+mount, snap with
         * getBoundingClientRect so the block top lands ~topPad px below the container top.
         * @returns {Element|null} mounted block element if found
         */
        function ensureModelBlockVisible(blockIndex, options) {
            options = options || {};
            const pad = (options.topPad != null) ? (options.topPad | 0) : 48;
            if (!mainContainer || !editor
                || !DocumentModel.blocks || !DocumentModel.blocks.length) {
                return null;
            }
            let bi = blockIndex | 0;
            if (bi < 0) bi = 0;
            if (bi >= DocumentModel.blocks.length) bi = DocumentModel.blocks.length - 1;

            function seedFromHeightMap() {
                try {
                    const isTwoCol = isPaginatedLayout();
                    if (isTwoCol) {
                        const el = lineOnPage(bi);
                        const pageForBlock = twoColPageOfElement(el);
                        if (pageForBlock !== null) {
                            editor.scrollLeft = pageForBlock * twoColPageWidth();
                            // pageForBlock is within the mounted range; the global page adds
                            // the ranges before it.
                            currentTwoColPage = (pageWindowingActive() && PageChunks.mounted >= 0)
                                ? PageChunks.prefixPages(PageChunks.mounted) + pageForBlock
                                : pageForBlock;
                            window.showDebugTelemetry('ensureVisible: 2col seed page=' + pageForBlock +
                                ' scrollLeft=' + editor.scrollLeft);
                        }
                        return;
                    }
                    DocumentModel.ensureHeights();
                    const y = Math.max(0, DocumentModel.prefixHeight(bi) - pad);
                    window.showDebugTelemetry('ensureVisible: seeding scroll to ' + y);
                    mainContainer.scrollTop = y;
                } catch (eS) { window.showDebugTelemetry('ensureVisible: seed threw ' + eS.message); }
                if (DocumentModel.virtEnabled) {
                    // Lock pin to target block — do not re-anchor from noisy scrollTop
                    try {
                        window.showDebugTelemetry('ensureVisible: calling mountVirtWindow anchorIndex=' + bi);
                        mountVirtWindow(true, { anchorIndex: bi, anchorOffset: -pad });
                    } catch (eM) {}
                }
            }

            function snapOnce(el) {
                if (!el) return 9999;
                try {
                    if (el.offsetHeight > 12) {
                        DocumentModel.setMeasuredHeight(bi, blockOuterHeight(el));   // margins too (05-model)
                    }
                } catch (eH) {}
                try {
                    const isTwoCol = isPaginatedLayout();
                    if (isTwoCol) {
                        const pg = twoColPageOfElement(el);
                        if (pg === null) return 0;
                        const target = pg * twoColPageWidth();
                        const delta = target - (editor.scrollLeft || 0);
                        editor.scrollLeft = target;
                        currentTwoColPage = pg;
                        return delta;
                    } else {
                        const rect = el.getBoundingClientRect();
                        const cRect = mainContainer.getBoundingClientRect();
                        // Desired: block top just below the visible top (pad)
                        const delta = rect.top - (cRect.top + pad);
                        if (Math.abs(delta) < 3) return 0;
                        mainContainer.scrollTop = Math.max(0, (mainContainer.scrollTop || 0) + delta);
                        if (DocumentModel.virtEnabled) {
                            try {
                                mountVirtWindow(true, { anchorIndex: bi, anchorOffset: -pad });
                            } catch (eV) {}
                        }
                        return delta;
                    }
                } catch (eSnap) {
                    return 9999;
                }
            }

            // 1) Estimate → mount (virt) so the block is hopefully in the window
            seedFromHeightMap();

            // 2) Geometric snap loop: measure, correct scroll, remount if virt
            //    (remount remeasures heights/spacers which can shift layout again)
            let el = lineOnPage(bi);
            for (let iter = 0; iter < 6; iter++) {
                if (!el) {
                    seedFromHeightMap();
                    el = lineOnPage(bi);
                    if (!el) break;
                }
                const delta = snapOnce(el);
                el = lineOnPage(bi);
                if (Math.abs(delta) < 3) break;
            }

            try { clampMainScroll(); } catch (eC) {}
            el = lineOnPage(bi);

            // 3) Last resort: if still fully off-screen, start-align then re-snap
            //    Skip for 2-col — getBoundingClientRect and scrollIntoView are
            //    broken for CSS overflow columns; the seed+snap above already handled it.
            if (el && !(isPaginatedLayout())) {
                try {
                    const r = el.getBoundingClientRect();
                    const c = mainContainer.getBoundingClientRect();
                    const fullyAbove = r.bottom < c.top + 4;
                    const fullyBelow = r.top > c.bottom - 4;
                    if (fullyAbove || fullyBelow) {
                        try {
                            el.scrollIntoView({ block: 'start', behavior: 'auto' });
                        } catch (eSi) {}
                        // scrollIntoView may use a different scroller — force mainContainer
                        try {
                            const r2 = el.getBoundingClientRect();
                            const c2 = mainContainer.getBoundingClientRect();
                            mainContainer.scrollTop = Math.max(
                                0, (mainContainer.scrollTop || 0) + (r2.top - c2.top - pad));
                        } catch (e2) {}
                        if (DocumentModel.virtEnabled) {
                            try { mountVirtWindow(true); } catch (eM2) {}
                        }
                        el = lineOnPage(bi);
                        if (el) snapOnce(el);
                        try { clampMainScroll(); } catch (eC2) {}
                        el = lineOnPage(bi);
                    }
                } catch (eLast) {}
            }
            return el || lineOnPage(bi);
        }

        let _inStickyRestore = 0;
        if (typeof window !== 'undefined' && window.__tzCaretGen == null) window.__tzCaretGen = 0;
        if (typeof document !== 'undefined' && !window.__tzCaretGenListeners) {
            window.__tzCaretGenListeners = true;
            const bumpCaretGenOnInput = function (e) {
                try {
                    const t = e && e.target;
                    if (!t) return;
                    if ((editor && (t === editor || editor.contains(t)))
                        || (sourceEditor && (t === sourceEditor || (sourceEditor.contains && sourceEditor.contains(t))))) {
                        window.__tzCaretGen = (window.__tzCaretGen || 0) + 1;
                    }
                } catch (eG) {}
            };
            document.addEventListener('pointerdown', bumpCaretGenOnInput, true);
            document.addEventListener('mousedown', bumpCaretGenOnInput, true);
            document.addEventListener('keydown', bumpCaretGenOnInput, true);
        }

        /**
         * Put the user on hard line `line1Based` in the CURRENT mode and leave the caret there.
         * Source puts the line at the top of the view. Preview leaves `topPad` px above it
         * (default 48, so a search hit has context); a mode switch passes 0, so the line
         * lands at the top as in Source, where the next switch reads it back, and the caret
         * keeps its own place (holdViewCaret).
         */
        function restoreStickyDocumentLine(line1Based, noFocus, topPad, exact, caretOffset) {
            _inStickyRestore++;
            try {
            const pad = topPad == null ? 48 : Math.max(0, topPad | 0);
            let line = Math.max(1, line1Based | 0);
            if (window.markProgrammaticScroll) window.markProgrammaticScroll(800);
            rememberStickyLine(line);
            try {
                if (state.mode === 'source' && sourceEditor) {
                    const total = countHardLines(sourceEditor.value || '');
                    if (line > total) line = total;
                    rememberStickyLine(line);
                    _contentCache = sourceEditor.value || '';
                    resizeSourceEditor();
                    // A change of view carries the caret: the line goes to the top of the view,
                    // the caret to its own place (holdViewCaret).
                    const heldSrc = heldViewCaretFor(line1Based);
                    scrollSourceToHardLine(line, !noFocus, !!heldSrc);
                    const srcLine = heldSrc ? placeHeldViewCaret(heldSrc, noFocus) : 0;
                    try { updateStatsNow({ forceCaretLine: srcLine || line }); } catch (eU) {}
                    return;
                }
                if (!DocumentModel.blocks
                    || !DocumentModel.blocks.length || !mainContainer) {
                    try { updateStatsNow({ forceCaretLine: line }); } catch (eEarly) {}
                    return;
                }
                const totalLines = (function () {
                    let t = 0;
                    for (let i = 0; i < DocumentModel.blocks.length; i++) {
                        t += linesInBlockRaw(DocumentModel.blocks[i].raw);
                    }
                    return Math.max(1, t);
                })();
                if (line > totalLines) line = totalLines;
                rememberStickyLine(line);
                const loc = modelLocationFromDocumentLine(line);
                const bi = loc.blockIndex;
                window.showDebugTelemetry('restoreSticky: line=' + line + ' maps to blockIndex=' + bi);
                const el = ensureModelBlockVisible(bi, { topPad: pad });
                const held = caretOffset == null ? heldViewCaretFor(line1Based) : null;
                let caretLine = 0;
                if (el) {
                    window.showDebugTelemetry('restoreSticky: ensureModelBlockVisible returned el, setting focus');
                    try {
                        // An edit's reload (caretOffset given) already placed the caret -- a
                        // paste over the cut may have moved it lines on. Leave a live caret
                        // where it is; put one at the edit only if the remount lost it.
                        // Live means in a line: a caret on the editor itself is a lost one.
                        let keepLive = false;
                        if (caretOffset != null) {
                            try {
                                const s = window.getSelection();
                                keepLive = !!(s && s.rangeCount && s.anchorNode && s.anchorNode.isConnected
                                    && editor.contains(s.anchorNode) && getAncestorBlock(s.anchorNode));
                            } catch (eK) {}
                        }
                        // The live caret's line is the active one; only a caret placed here
                        // makes this line active.
                        if (!keepLive) currentActiveBlock = el;
                        if (held) caretLine = placeHeldViewCaret(held, noFocus);
                        else if (!noFocus && !keepLive) focusBlock(el, caretOffset != null ? caretOffset : 0);
                    } catch (eF) {}
                    // Focus/caret can nudge scroll in WebView2 — re-snap once
                    try {
                        const r = el.getBoundingClientRect();
                        const c = mainContainer.getBoundingClientRect();
                        if (!caretLine && (r.bottom < c.top + 8 || r.top > c.bottom - 8 || r.top < c.top - 2)) {
                            ensureModelBlockVisible(bi, { topPad: pad });
                        }
                    } catch (eRe) {}
                    // exact: an edit putting the line back where it was. ensureModelBlockVisible
                    // lands within ~20 px of the padding (height estimates); close the gap.
                    try {
                        if (exact && !isPaginatedLayout()) {
                            const d = Math.round(el.getBoundingClientRect().top
                                - mainContainer.getBoundingClientRect().top) - pad;
                            if (Math.abs(d) > 1) mainContainer.scrollTop += d;
                        }
                    } catch (eEx) {}
                }
                // Force status to sticky line — getCaretLineNumber often returns 1 right
                // after mode switch before selection settles.
                try { updateStatsNow({ forceCaretLine: caretLine || line }); } catch (eU2) {}
            } catch (e) {}
            } finally {
                _inStickyRestore--;
            }
        }

        function updateCaretLineStatus() {
            const line = getCaretLineNumber();
            if (line === _lastCaretLine) return;
            _lastCaretLine = line;
            // Piggy-back on stats so the host updates "Ln X" without a new protocol.
            // Only the caret moved, so the text is unchanged: keep the content cache.
            // Invalidating it here made scrolling a large document re-join and re-count
            // the whole text every stats pass although nothing had been edited.
            updateStats(false);
        }

        function updateActiveBlock() {
            if (state.mode === 'source') {
                updateCaretLineStatus();
                if (state.typewriterMode) applyTypewriterScroll(false);
                return;
            }
            const sel = window.getSelection();
            let newActive = null;
            if (sel && sel.anchorNode && editor.contains(sel.anchorNode)) {
                newActive = getAncestorBlock(sel.anchorNode);
            }
            if (!newActive && (document.activeElement === editor || editor.contains(document.activeElement)) && editor.children.length > 0) {
                newActive = currentActiveBlock || editor.lastElementChild;
            }

            if (currentActiveBlock !== newActive) {
                if (currentActiveBlock && currentActiveBlock.classList && editor.contains(currentActiveBlock)) {
                    currentActiveBlock.classList.remove('focused');
                }
                currentActiveBlock = newActive;
                if (currentActiveBlock && currentActiveBlock.classList && editor.contains(currentActiveBlock)) {
                    // setFocusedBlock rather than classList.add: this path knew to unlight
                    // the block it was leaving, but not any block some OTHER path had lit.
                    setFocusedBlock(currentActiveBlock);
                    if (state.typewriterMode) applyTypewriterScroll(true);
                }
                updateStats();
                // Moving between blocks only changes the outline if the block left was a
                // heading that was edited; rebuilding the list on every block change was
                // the bulk of the outline's cost while arrowing through a document.
                updateOutlineIfHeadingsChanged();
            } else {
                updateCaretLineStatus();
                if (state.typewriterMode) applyTypewriterScroll(false);
            }
        }

