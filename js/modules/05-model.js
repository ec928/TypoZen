// TypoZen module: 05-model.js
// Lines 8241-11012 of the former monolith. Classic script; shares page globals.
// Load order is fixed -- see js/modules/load-order.json and TypoZen_Template.html.

        // --- WYSIWYG AST / BLOCK ENGINE ---

        // --- Document size thresholds (Stage D: no dual-use of one constant) ---
        // Stats / preferences throttling only — NOT open-mode or paint thresholds.
        // Size no longer chooses Source vs Preview (document type does); this name is the
        // only survivor of that era and only gates stats/prefs work.
        const LARGE_DOC_CHARS = 16000;
        // Design bands:
        //   S  full WYSIWYG (immediate paint)
        //   M  progressive paint (full DOM, deferred HTML) — block count only
        //   L/XL virt (viewport DOM) — never progressive
        // Virtualization: only when full Preview DOM is genuinely heavy.
        const VIRT_MIN_CHARS = 120000;   // ~120 KB of markdown
        const VIRT_MIN_BLOCKS = 2000;    // or many short lines
        // Progressive paint: full mount + batch renderBlockPreview. Not for L/XL (virt wins first).
        const PROGRESSIVE_PAINT_BLOCKS = 800;
        // Within M band: create .block nodes in rAF batches when count is still high but < virt.
        // Live window is ~1500..1999 blocks (virt takes over at 2000).
        const PROGRESSIVE_CREATE_BATCH_BLOCKS = 1500;

        /**
         * Host → page load commit.
         * Plain types (.txt/.log/.csv): Source textarea only — same cost class as Notepad.
         * Markdown of any size: WYSIWYG build via loadMarkdownContent(), which chooses
         * immediate paint, progressive paint, or virtualization by document size.
         */
        function finishLoadContent(content, markDirty, forcePlain) {
            content = content == null ? '' : String(content);
            // This document's look, held for it (view_profile in 03-shell.js): in force
            // before it is laid out, so it paints once, in its final look.
            try { if (typeof takePendingViewProfile === 'function') takePendingViewProfile(); } catch (eVp) {}
            try { if (typeof recoveryDocumentLoaded === 'function') recoveryDocumentLoaded(); } catch (eRc) {}
            // Source-vs-Preview is the HOST's decision, made by document type
            // (.txt/.log/.csv). This used to add "or >= LARGE_DOC_CHARS", a second copy
            // of a size rule the host also had — so every markdown file over 16 KB was
            // forced into Source and had virtualization switched off below, making the
            // virtualized Preview unreachable on open. loadMarkdownContent() picks the
            // right strategy for the size itself: virt for L/XL, progressive paint for M.
            const large = !!forcePlain;
            // Cancel any in-flight progressive paint from a previous document.
            window.__tzPaintGen = (window.__tzPaintGen || 0) + 1;

            if (large) {
                // Instant path: source is the live buffer; defer WYSIWYG build entirely.
                window.__tzDeferredWysiwyg = content;
                _contentCache = content;
                const wasBookPlain = (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub');
                // Keep model in lockstep with the textarea so a stale previous document
                // (e.g. welcome Markdown) cannot be searched while Source shows the file.
                try { DocumentModel.fromMarkdown(content); } catch (eM) {
                    try { window.tzLogException('fromMarkdown load', eM); } catch (eL) {}
                }
                if (editor) {
                    try { editor.innerHTML = ''; } catch (eE) {}
                }
                if (wasBookPlain) {
                    try { leaveBookViewForMarkdown(); } catch (eL) { try { clearBookSession(); } catch (eC) {} }
                } else {
                    try { clearBookSession(); } catch (eC2) {}
                }
                try { DocumentModel.virtEnabled = false; unbindVirtScroll(); } catch (eV) {}
                try { releaseDocumentStateForHost(); } catch (e0) {}
                if (sourceEditor) {
                    sourceEditor.value = content;
                    try {
                        sourceEditor.setSelectionRange(0, 0);
                        sourceEditor.scrollTop = 0;
                    } catch (eSel) {}
                }
                // Force Source mode so the user sees the full text immediately.
                // Also apply view_set so host Mode chrome and state.mode stay aligned —
                // otherwise Ctrl+F still searched the old model while Source showed the file.
                try {
                    state.mode = 'source';
                    try { if (typeof syncModeSurface === 'function') syncModeSurface(); } catch (eSurf) {}
                    postMsg('mode_changed:source');
                    try { postViewState(currentViewState()); } catch (ePv) {}
                    try { if (typeof handleCommand === 'function') handleCommand('view_set:mode:source'); } catch (eVs) {}
                } catch (e2) {}
                try {
                    if (mainContainer) mainContainer.scrollTop = 0;
                } catch (eScr) {}
                state.lastSavedContent = markDirty ? '\0__session_unsaved__' : content;
                // Seed undo baseline immediately so typing before a deferred timer cannot
                // leave the stack without a "loaded file" frame.
                if (typeof HistoryManager !== 'undefined' && !HistoryManager.isRestoring) {
                    try {
                        HistoryManager.undoStack = [];
                        HistoryManager.redoStack = [];
                        HistoryManager._push(HistoryManager._stateFromContent(content), true);
                    } catch (e3) {}
                }
                _lastGoodDocRaws = [];
                _lastCaretLine = 1;
                currentActiveBlock = null;
                try {
                    if (typeof invalidateSearchForDocumentChange === 'function')
                        invalidateSearchForDocumentChange();
                } catch (eInv) {}
                // Different document: bookmark fingerprints cached for the old one are not
                // this one, and block count alone cannot always tell them apart.
                try {
                    if (typeof invalidateMarkCaches === 'function') invalidateMarkCaches();
                } catch (eMk) {}
                setTimeout(function () { try { updateStatsNow(); } catch (eS) {} }, 0);
                try { if (typeof scheduleSpellCheck === 'function') scheduleSpellCheck(); } catch (eSp) {}
                return;
            }

            window.__tzDeferredWysiwyg = null;
            // replaceBook: allow leaving an epub for real markdown/text content.
            loadMarkdownContent(content, { replaceBook: true });
            tzRequestPendingImages(editor);
            tzScheduleImageRescan();
            // Baseline from the model after mount (matches later dirty checks) without
            // a full DOM walk via getMarkdownContent. Raw host string alone caused false
            // Unsaved when markdown round-trip differed only by trailing newlines.
            if (markDirty) {
                state.lastSavedContent = '\0__session_unsaved__';
            } else {
                try {
                    state.lastSavedContent = (typeof DocumentModel !== 'undefined')
                        ? DocumentModel.toMarkdown() : content;
                } catch (e) {
                    state.lastSavedContent = content;
                }
            }
            if (state.mode === 'source' && sourceEditor) {
                sourceEditor.value = content;
                // A new document starts at its top, caret included, as Preview's load does
                // (a saved position comes back afterwards, by the host's resume message).
                // Setting the value puts the caret at the end, as a textarea does, and keeps
                // the last document's scroll: a file opened in Source said Ln 4000/4000
                // while showing line 1, or opened part-way down.
                try {
                    sourceEditor.setSelectionRange(0, 0);
                    sourceEditor.scrollTop = 0;
                } catch (eSel) {}
            }
            try { if (typeof syncModeSurface === 'function') syncModeSurface(); } catch (eSurf2) {}
            try { postViewState(currentViewState()); } catch (ePv2) {}
            try {
                if (typeof invalidateSearchForDocumentChange === 'function')
                    invalidateSearchForDocumentChange();
            } catch (eInv2) {}
            // Fingerprints must be rebuilt against the document that just mounted, before
            // resolveMarksAfterDocumentLoad reads them.
            try {
                if (typeof invalidateMarkCaches === 'function') invalidateMarkCaches();
            } catch (eMk2) {}
            updateStatsNow();
            try { if (typeof scheduleSpellCheck === 'function') scheduleSpellCheck(); } catch (eSp2) {}
        }

        // Invalidate in-flight progressive paints when a new document loads.
        window.__tzPaintGen = 0;

        /**
         * M-band only: paint markdown HTML onto already-mounted blocks in rAF batches.
         * L/XL never reach here (loadMarkdownContent returns early into virt).
         * Skips blocks marked data-tz-dirty (user edited during paint — data-raw wins).
         */
        function paintBlockPreviewsProgressive(paintGen, onDone) {
            const blocks = editor ? editor.querySelectorAll('.block') : [];
            let i = 0;
            const BATCH = 100;
            function step() {
                if (paintGen !== window.__tzPaintGen) return;
                const end = Math.min(i + BATCH, blocks.length);
                // A caret already placed in a line this batch repaints stays where it was.
                // Repainting replaced its text nodes and dropped it to the line's start: an
                // edit that reloads a long file (Delete over a Shift+click range) put the
                // caret right, and the next key landed at the start of the line.
                let caretBlock = null, caretOff = 0;
                try {
                    const s = window.getSelection();
                    if (s && s.rangeCount && s.isCollapsed && s.anchorNode && editor.contains(s.anchorNode)) {
                        caretBlock = getAncestorBlock(s.anchorNode);
                        if (caretBlock) {
                            const pre = document.createRange();
                            pre.selectNodeContents(caretBlock);
                            pre.setEnd(s.anchorNode, s.anchorOffset);
                            caretOff = pre.toString().length;
                        }
                    }
                } catch (eC) { caretBlock = null; }
                for (; i < end; i++) {
                    const b = blocks[i];
                    if (b.getAttribute('data-tz-dirty') === '1') continue;
                    const raw = b.getAttribute('data-raw') || '';
                    try {
                        renderBlockPreview(b, raw);
                        b.removeAttribute('data-tz-paint');
                        if (b === caretBlock && typeof setCaretAtOffset === 'function') setCaretAtOffset(b, caretOff);
                    } catch (e) {}
                }
                if (i < blocks.length) {
                    requestAnimationFrame(step);
                } else if (typeof onDone === 'function') {
                    try { onDone(); } catch (e2) {}
                }
            }
            requestAnimationFrame(step);
        }

        /**
         * A table's separator row, "|---|:--:|": every cell dashes, with a colon at either end
         * for alignment. The same test parseTableMarkdown (06-render-epub.js) draws a table by.
         */
        function tzTableSepRow(line) {
            let s = String(line == null ? '' : line).trim();
            if (s.indexOf('|') !== 0) return false;
            s = s.slice(1);
            if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
            return s.split('|').every(function (c) { return /^:?-+:?$/.test(c.trim()); });
        }

        /**
         * Lines that start with "|", in a row: one block from the row that has a separator
         * row under it to the end of the run, which Preview draws as a table. Every other
         * line is a line of its own, as everywhere else (Ed approved, 2026-12-08). They used
         * to be one block whatever they were: a folder tree drawn with "|--" showed as one
         * paragraph, and typing in a middle line saved the whole run onto one line.
         */
        function pushPipeRun(out, run) {
            let t = 0;
            while (t < run.length - 1 && !tzTableSepRow(run[t + 1])) t++;
            const tableAt = t < run.length - 1 ? t : run.length;
            for (let i = 0; i < tableAt; i++) out.push(run[i]);
            if (tableAt < run.length) out.push(run.slice(tableAt).join('\n'));
        }

        /**
         * Split markdown into block raw strings (code fences + tables grouped).
         * Pure string work — no DOM. Used so progressive create can batch-append.
         */
        function splitMarkdownToBlockRaws(text) {
            const lines = String(text == null ? '' : text).split(/\r?\n/);
            const out = [];
            let currentCodeBlock = null;
            let currentTableBlock = null;
            let codeFence = null;
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                // The fence rule is tzFenceOpen / tzFenceClose (01-core.js): backticks only,
                // indented up to three spaces, the code lines kept as written. A code block in
                // a list item is indented, and Preview once took only column 0 (2026-11-22).
                if (currentCodeBlock !== null) {
                    currentCodeBlock.push(line);
                    if (tzFenceClose(line, codeFence)) {
                        out.push(currentCodeBlock.join('\n'));
                        currentCodeBlock = null;
                        codeFence = null;
                    }
                    continue;
                }
                const open = tzFenceOpen(line);
                if (open) {
                    if (currentTableBlock !== null) {
                        pushPipeRun(out, currentTableBlock);
                        currentTableBlock = null;
                    }
                    currentCodeBlock = [line];
                    codeFence = open.ticks;
                    continue;
                }
                if (line.trim().startsWith('|')) {
                    if (currentTableBlock !== null) currentTableBlock.push(line);
                    else currentTableBlock = [line];
                    continue;
                } else if (currentTableBlock !== null) {
                    pushPipeRun(out, currentTableBlock);
                    currentTableBlock = null;
                }
                // Quote lines stay one block each, callouts included: Enter, Backspace, the
                // quote toggle and Read Aloud all work line by line. 0.19.2 grouped them, and
                // Backspace at the start of a callout body deleted the body.
                out.push(line);
            }
            if (currentCodeBlock !== null) out.push(currentCodeBlock.join('\n'));
            if (currentTableBlock !== null) pushPipeRun(out, currentTableBlock);
            if (out.length === 0) out.push('');
            return out;
        }

        /**
         * End-game Stage A/B/C: canonical document text as an array of block raws.
         * Save / host sync use toMarkdown(). Preview DOM is a projection (full or virtual).
         */
        const DocumentModel = {
            blocks: [],
            _nextId: 1,
            virtEnabled: false,
            virtStart: 0,
            virtEnd: 0,
            /** Fallback when a block has not been measured yet. */
            rowHeight: 28,
            /** Blocks above/below viewport to keep mounted (smaller now that heights vary). */
            overscan: 40,
            /** Per-block pixel heights for virt scroll mapping (null = rebuild). */
            blockHeights: null,

            /**
             * What a block's `raw` holds: 'markdown' or 'epub'.
             *
             * The model has always been "one canonical raw string per block, rendered to a
             * preview" -- nothing in that requires the raw to be Markdown. A book carries
             * its own HTML instead, rendered under its own stylesheet, so there is no
             * conversion step and therefore nothing for a conversion to lose. Measured on
             * Blindsight, converting to Markdown dropped every image, every link, every list
             * item and every footnote reference, and broke 16 of 17 headings.
             *
             * Everything downstream still works on blocks and does not care which this is:
             * search, the outline, pagination, page windowing, themes, tabs.
             */
            kind: 'markdown',

            isBook: function () { return this.kind === 'epub'; },

            /**
             * The visible text of a block, whatever its raw holds.
             *
             * Search, the outline and the status counts want what a reader can see, never
             * markup: searching a book must not match `class` or `href`. For Markdown the
             * raw is close enough to the text to use directly -- that is what every existing
             * caller already assumes. For a book the text is parsed out once and kept, since
             * a search haystack over a novel would otherwise reparse thousands of fragments
             * on every keystroke.
             */
            blockText: function (i) {
                const b = this.blocks[i];
                if (!b) return '';
                if (this.kind !== 'epub') return b.raw == null ? '' : String(b.raw);
                if (b.text == null) b.text = htmlFragmentToText(b.raw);
                return b.text;
            },

            /** The whole document as readable text. The search surface for a book. */
            toPlainText: function () {
                const out = [];
                for (let i = 0; i < this.blocks.length; i++) out.push(this.blockText(i));
                return out.join('\n');
            },

            /**
             * Load a book: one block per top-level element of each spine document, in
             * reading order, already split by the host.
             */
            /**
             * A book's own table of contents: [{ title, level, blockIndex }].
             *
             * Required, not a refinement. Dune contains zero <h1>..<h6> elements -- its
             * chapter titles are styled paragraphs, which is what Calibre produces and
             * therefore what a large share of real books look like. Detecting headings gives
             * that book an empty outline no matter how good the detection is, because there
             * is nothing there to detect. The publisher already wrote the chapter list; use
             * it.
             */
            toc: [],

            fromBookBlocks: function (htmlBlocks, toc) {
                this.blocks = [];
                this._nextId = 1;
                this.kind = 'epub';
                this.toc = Array.isArray(toc) ? toc : [];
                for (let i = 0; i < htmlBlocks.length; i++) {
                    this.blocks.push({
                        id: this._nextId++,
                        raw: htmlBlocks[i] == null ? '' : String(htmlBlocks[i]),
                        text: null
                    });
                }
                this.invalidateHeights();
                // The empty-scratch-tab hint is definitionally wrong now.
                //
                // syncScratchEmpty() already declines to set it on a book, but nothing on
                // the book path ever called it again: open an epub into a new empty tab and
                // the class added while the tab was blank simply stayed, painting "Start
                // typing..." over page 1 of a 750-page novel. Clearing it here rather than
                // in the epub loader covers the remount path too, which returns early from
                // loadMarkdownContent and never reaches finishLoadUi.
                try {
                    if (typeof syncScratchEmpty === 'function') syncScratchEmpty();
                } catch (eScratch) {}
                return this.blocks.length;
            },

            fromMarkdown: function (text) {
                const raws = splitMarkdownToBlockRaws(text);
                this.blocks = [];
                this._nextId = 1;
                // Opening a Markdown document after a book must go back to rendering
                // Markdown; the kind belongs to the document, not to the session.
                this.kind = 'markdown';
                this.toc = [];
                for (let i = 0; i < raws.length; i++) {
                    this.blocks.push({
                        id: this._nextId++,
                        raw: raws[i] == null ? '' : String(raws[i])
                    });
                }
                if (!this.blocks.length) {
                    this.blocks.push({ id: this._nextId++, raw: '' });
                }
                this.blockHeights = null;
                return this;
            },

            toMarkdown: function () {
                // A book's raw is publisher HTML. Joining it as "markdown" and feeding it to
                // loadMarkdownContent was how column/pagination remounts turned Matter into a
                // wall of <div class="calibre…"> tags and marked the tab unsaved.
                if (this.kind === 'epub') return this.toPlainText();
                const lines = [];
                for (let i = 0; i < this.blocks.length; i++) {
                    lines.push(this.blocks[i].raw == null ? '' : String(this.blocks[i].raw));
                }
                while (lines.length > 1 && !String(lines[lines.length - 1]).trim()) {
                    lines.pop();
                }
                return lines.join('\n');
            },

            setBlockRaw: function (index, raw) {
                if (index < 0 || index >= this.blocks.length) return;
                const next =
                    typeof coerceBlockRaw === 'function' ? coerceBlockRaw(raw) : String(raw == null ? '' : raw);
                const prev = this.blocks[index].raw;
                this.blocks[index].raw = next;
                if (next !== prev && typeof warmPageChunkChanged === 'function') warmPageChunkChanged(index);
                // Only discard a measured height when the text actually CHANGED.
                // mountVirtWindow() calls syncMountedToModel() on every scroll frame,
                // which lands here for every mounted block with identical text. Always
                // re-estimating threw away the height that had just been measured from
                // the DOM, so the next frame chose its mount window and spacer sizes
                // from estimates instead of real heights — the scroll never settled.
                if (next !== prev && this.blockHeights && index < this.blockHeights.length) {
                    this.blockHeights[index] = this.estimateBlockHeight(next);
                }
            },

            modelIndexOfEl: function (el) {
                if (!el || !el.getAttribute) return -1;
                const a = el.getAttribute('data-model-index');
                if (a == null || a === '') return -1;
                const n = parseInt(a, 10);
                if (isNaN(n) || n < 0) return -1;
                // Stale tags after shrink/remount must not point past the model
                // (setBlockRaw would silently no-op → lost edits under virt serialize).
                if (n >= this.blocks.length) return -1;
                return n;
            },

            syncElToModel: function (el) {
                const i = this.modelIndexOfEl(el);
                if (i < 0) return;
                const raw = el.getAttribute('data-raw');
                this.setBlockRaw(i, raw == null ? '' : raw);
            },

            syncMountedToModel: function () {
                if (!editor) return;
                // In Source the Preview blocks still in the page are the text as it was when
                // Preview was left; the model follows the Source editor. Copying them back
                // overwrote what had been typed in Source -- an HTML export from Source left
                // it out (2026-11-22). The switch to Source reads Preview before the mode
                // changes, so nothing of Preview's is lost by stopping here.
                if (typeof state !== 'undefined' && state.mode === 'source') return;
                const nodes = editor.querySelectorAll('.block');
                for (let i = 0; i < nodes.length; i++) this.syncElToModel(nodes[i]);
            },

            /** Full DOM is mounted: rebuild model from data-raw attributes. */
            rebuildFromFullDom: function () {
                if (!editor || window.__tzBuildingBlocks) return;
                const nodes = editor.querySelectorAll('.block');
                this.blocks = [];
                this._nextId = 1;
                for (let i = 0; i < nodes.length; i++) {
                    this.blocks.push({
                        id: this._nextId++,
                        raw: nodes[i].getAttribute('data-raw') || ''
                    });
                    nodes[i].setAttribute('data-model-index', String(i));
                }
                if (!this.blocks.length) {
                    this.blocks.push({ id: this._nextId++, raw: '' });
                }
                this.blockHeights = null;
            },

            shouldVirtualize: function () {
                if (isPaginatedLayout()) return false;
                const nBlocks = this.blocks.length;
                // Sum raw lengths only — avoid joining a full toMarkdown() string just
                // to decide virt (open + column remounts used to pay O(n) join cost).
                let nChars = 0;
                for (let i = 0; i < nBlocks; i++) {
                    const r = this.blocks[i] && this.blocks[i].raw;
                    nChars += (r == null ? 0 : String(r).length);
                    if (i) nChars += 1; // join('\n') separator
                }
                const minB = typeof VIRT_MIN_BLOCKS === 'number' ? VIRT_MIN_BLOCKS : 2000;
                const minC = typeof VIRT_MIN_CHARS === 'number' ? VIRT_MIN_CHARS : 120000;
                return nBlocks >= minB || nChars >= minC;
            },

            /** Estimate height for one block raw before it is measured in the DOM. */
            estimateBlockHeight: function (raw) {
                const def = this.rowHeight || 28;
                raw = String(raw == null ? '' : raw);
                if (!raw.trim()) return def;
                if (tzFenceRaw(raw)) {
                    const lines = raw.split('\n').length;
                    return Math.max(def, Math.min(900, lines * 18 + 20));
                }
                if (/^\|.*\|/m.test(raw) && /\|[\s\-:]+\|/.test(raw)) {
                    const lines = raw.split('\n').length;
                    return Math.max(def, Math.min(700, lines * 30 + 12));
                }
                // Markdown images are often much taller than one text row — avoid 28px
                // until measured (first scroll into an image region used to jump hard).
                if (raw.indexOf('![') >= 0 && countMdImages(raw)) {
                    // Multiple images in one block stack roughly
                    const n = countMdImages(raw);
                    return Math.max(def, Math.min(900, 220 * Math.max(1, n)));
                }
                if (/^#{1,6}\s/.test(raw)) return def + 14;
                if (/^>\s/.test(raw)) return def + 6;
                // Long lines wrap in Preview
                if (raw.length > 100) return def + Math.min(200, Math.floor(raw.length / 90) * 16);
                return def;
            },

            ensureHeights: function () {
                const n = this.blocks.length;
                if (this.blockHeights && this.blockHeights.length === n) return;
                const arr = new Array(n);
                for (let i = 0; i < n; i++) {
                    arr[i] = this.estimateBlockHeight(this.blocks[i] ? this.blocks[i].raw : '');
                }
                this.blockHeights = arr;
            },

            invalidateHeights: function () {
                this.blockHeights = null;
            },

            /**
             * Keep the height map aligned with a model splice instead of discarding it.
             *
             * invalidateHeights() throws away every measurement taken so far, so the very
             * next prefixHeight() for a row a thousand blocks down is rebuilt from
             * estimates. mountVirtWindow pins the viewport with that number, so a single
             * inserted block moved the view by whatever the estimate error had accumulated
             * to -- 1562px on the test document, and once per pasted block. Splicing keeps
             * every other row's measured height, so the pin does not move.
             */
            spliceHeights: function (start, removeCount, insertRaws) {
                if (!this.blockHeights) return;   // nothing measured yet; ensureHeights builds it
                const add = [];
                for (let i = 0; i < (insertRaws ? insertRaws.length : 0); i++) {
                    add.push(this.estimateBlockHeight(insertRaws[i]));
                }
                this.blockHeights.splice.apply(this.blockHeights, [start, removeCount].concat(add));
            },

            setMeasuredHeight: function (index, px) {
                this.ensureHeights();
                if (index < 0 || index >= this.blockHeights.length) return;
                // To the fraction: a line is 22.4px, and rounded lines added up to two lines too
                // high at line 1500 when switching from Source (0.33.6).
                const h = Math.max(14, Math.min(1200, +px || 0));
                if (Math.abs((this.blockHeights[index] || 0) - h) >= 0.05) {
                    this.blockHeights[index] = h;
                }
            },

            /** Sum of heights for blocks [0, endExclusive). */
            prefixHeight: function (endExclusive) {
                this.ensureHeights();
                let y = 0;
                const n = Math.min(endExclusive | 0, this.blockHeights.length);
                for (let i = 0; i < n; i++) y += this.blockHeights[i] || this.rowHeight || 28;
                return y;
            },

            totalHeight: function () {
                return this.prefixHeight(this.blocks.length);
            },

            /** First block index whose bottom edge is past scrollTop. */
            indexAtScrollTop: function (scrollTop) {
                this.ensureHeights();
                const n = this.blockHeights.length;
                if (n === 0) return 0;
                let y = 0;
                const st = Math.max(0, scrollTop || 0);
                for (let i = 0; i < n; i++) {
                    const h = this.blockHeights[i] || this.rowHeight || 28;
                    if (y + h > st) return i;
                    y += h;
                }
                return n - 1;
            },

            /**
             * Insert after model index `index`. Returns the **actual** new block index
             * (not index+1 when the call was out-of-range and we appended).
             * Callers stamp data-model-index with this return value.
             */
            /**
             * Splicing the model renumbers every row after the splice point, so the
             * data-model-index attributes on already-mounted elements must move with it.
             *
             * They are not decoration: syncMountedToModel() writes each mounted element's
             * data-raw back into the model slot its attribute names. Leave them stale and
             * the next remount copies the DOM's content into the *wrong* rows -- silently
             * overwriting real text. Pasting mid-document destroyed the line after the
             * caret exactly this way, and the two cross-block delete paths shared it.
             *
             * Elements not yet stamped (a freshly created block, stamped by the caller
             * after the model call) have no attribute and are skipped, which is correct.
             */
            shiftMountedModelIndices: function (fromIndex, delta) {
                if (!delta) return;
                try {
                    const nodes = editor.querySelectorAll('.block[data-model-index]');
                    for (let i = 0; i < nodes.length; i++) {
                        const v = parseInt(nodes[i].getAttribute('data-model-index'), 10);
                        if (isNaN(v) || v < fromIndex) continue;
                        nodes[i].setAttribute('data-model-index', String(v + delta));
                    }
                } catch (e) {}
                // The mounted window names the same rows, so it moves too -- and it moves
                // whether or not the walk above succeeded, or mountVirtWindow would decide
                // it is already showing the right range and skip the repaint.
                if (this.virtStart >= fromIndex) this.virtStart += delta;
                if (this.virtEnd >= fromIndex) this.virtEnd += delta;
            },

            insertBlockAfterIndex: function (index, raw) {
                const item = {
                    id: this._nextId++,
                    raw: typeof coerceBlockRaw === 'function' ? coerceBlockRaw(raw) : String(raw || '')
                };
                let newIdx;
                if (index < 0 || index >= this.blocks.length) {
                    this.blocks.push(item);
                    newIdx = this.blocks.length - 1;
                } else {
                    this.blocks.splice(index + 1, 0, item);
                    newIdx = index + 1;
                    this.shiftMountedModelIndices(newIdx, 1);
                }
                this.spliceHeights(newIdx, 0, [item.raw]);
                return newIdx;
            },

            /**
             * Many blocks at once, after `index`. Returns the last one's index. A paste into a long
             * file put its lines in one by one, and each drew the window again: 1,000 lines held the
             * page for 33 seconds, 4,582 for nearly three minutes (0.33.5).
             */
            insertBlocksAfterIndex: function (index, raws) {
                const self = this, at = index + 1;
                const items = raws.map(function (r) { return { id: self._nextId++, raw: coerceBlockRaw(r) }; });
                this.blocks = this.blocks.slice(0, at).concat(items, this.blocks.slice(at));
                if (this.blockHeights) {
                    this.blockHeights = this.blockHeights.slice(0, at)
                        .concat(items.map(function (b) { return self.estimateBlockHeight(b.raw); }), this.blockHeights.slice(at));
                }
                this.shiftMountedModelIndices(at, items.length);
                return index + items.length;
            },

            removeBlockAt: function (index) {
                if (index < 0 || index >= this.blocks.length) return;
                if (this.blocks.length <= 1) {
                    this.blocks[0].raw = '';
                    this.invalidateHeights();
                    return;
                }
                this.blocks.splice(index, 1);
                this.shiftMountedModelIndices(index + 1, -1);
                this.spliceHeights(index, 1, null);
            },

            /** Remove a range of block indices [from, to] inclusive. */
            removeBlockRange: function (from, to) {
                if (from > to) { const t = from; from = to; to = t; }
                if (from < 0) from = 0;
                if (to >= this.blocks.length) to = this.blocks.length - 1;
                if (from > to) return;
                if (from === 0 && to === this.blocks.length - 1) {
                    this.blocks = [{ id: this._nextId++, raw: '' }];
                    return;
                }
                this.blocks.splice(from, to - from + 1);
                this.shiftMountedModelIndices(to + 1, -(to - from + 1));
                this.spliceHeights(from, to - from + 1, null);
                if (!this.blocks.length) {
                    this.blocks.push({ id: this._nextId++, raw: '' });
                    this.invalidateHeights();
                }
            }
        };

        function reindexMountedBlocks() {
            if (!editor || DocumentModel.virtEnabled) return;
            // A page window is one range of a longer file. Stamping those elements
            // 0..n makes the next syncMountedToModel — the undo snapshot after a
            // paste or Enter — write this page over the start of the document.
            // shiftMountedModelIndices already moved the real indices.
            if (typeof pageWindowingActive === 'function' && pageWindowingActive()) return;
            const all = editor.querySelectorAll('.block');
            for (let i = 0; i < all.length; i++) {
                all[i].setAttribute('data-model-index', String(i));
            }
        }

        /**
         * Remove a .block from the DOM and DocumentModel. Prefer this over bare .remove().
         */
        function removeBlockEl(el) {
            if (!el) return;
            const mi = DocumentModel.modelIndexOfEl(el);
            try { el.remove(); } catch (e) {}
            if (mi >= 0) {
                DocumentModel.removeBlockAt(mi);
            } else if (typeof pageWindowingActive === 'function' && pageWindowingActive()) {
                // The node is already gone from this window. Rebuilding the model
                // from the blocks still mounted would replace the document with one page.
                _contentCache = null;
                return;
            } else if (!DocumentModel.virtEnabled) {
                try { DocumentModel.rebuildFromFullDom(); } catch (e2) {}
                return;
            }
            if (DocumentModel.virtEnabled) {
                try { mountVirtWindow(true); } catch (e3) {}
            } else {
                reindexMountedBlocks();
            }
            _contentCache = null;
        }

        /**
         * Is the reader mid selection-drag, and where did the drag start?
         *
         * The virtual window keeps this block mounted for as long as the button is down,
         * so auto-scrolling away from it does not delete the far end of the selection.
         * Gated on the button rather than on "a selection exists": outside a drag, wheeling
         * away from an old selection must NOT drag its block along and mount everything in
         * between. Same principle as the page-mode drag guard in 03-shell -- do not finish
         * what the browser started until the reader lets go.
         */
        // ---- Selection across a DOM rebuild -------------------------------------
        //
        // Both mount paths throw the editor away and rebuild it: paintWindow for the
        // scrolling virtual window, mountPageChunk for the 800-block page window. Any
        // Selection pointing into those nodes dies with them, so both have to save the
        // selection first and put it back after. One implementation, used by both --
        // the page path had none at all, which is why the fix for scrolling did nothing
        // for Pages.

        function describePoint(node, offset, allowEdgeClamp) {
            if (!node) return null;
            const block = getAncestorBlock(node);
            if (block) {
                const mi = DocumentModel.modelIndexOfEl(block);
                if (mi < 0) return null;
                const pre = document.createRange();
                pre.selectNodeContents(block);
                pre.setEnd(node, offset);
                return { mi: mi, offset: pre.toString().length };
            }
            // Not in a block: past the mounted region the point sits inside a
            // virt-spacer, the element standing in for every block above or below the
            // window. It can be resolved to the window edge -- but ONLY for the focus,
            // which the browser re-sets from the pointer on the next mousemove.
            //
            // allowEdgeClamp exists because this was got wrong once, with a comment
            // above it saying the anchor is never clamped while the code clamped
            // whichever end happened to be in the spacer. When a scrubber jump or a
            // long drag took the ANCHOR out of the window, it was silently rewritten to
            // virtStart -- so the selection quietly re-based itself somewhere earlier in
            // the document and copied text the reader never highlighted. A lost
            // selection is a nuisance; a selection that lies about its extent is data
            // loss with a straight face. The anchor is resolved by identity or not at all.
            if (!allowEdgeClamp) return null;
            let el = node.nodeType === 3 ? node.parentElement : node;
            const spacer = el && el.closest ? el.closest('[data-virt-spacer]') : null;
            if (!spacer) return null;
            if (spacer.getAttribute('data-virt-spacer') === 'top') {
                return { mi: DocumentModel.virtStart, offset: 0, edge: 'top' };
            }
            return { mi: Math.max(0, DocumentModel.virtEnd - 1), offset: -1, edge: 'bottom' };
        }

        /** Range point for an offset, falling back to the block's own edges when the
         *  text walk finds nothing -- an image-only or empty block has no text node to
         *  land in, and returning null there skipped the restore entirely. */
        function pointFor(el, offset) {
            if (!el) return null;
            if (offset < 0) return { node: el, offset: el.childNodes.length };
            const hit = locateOffsetInBlock(el, offset);
            if (hit) return hit.before ? { node: hit.node.parentNode, offset: 0 } : hit;
            return { node: el, offset: offset > 0 ? el.childNodes.length : 0 };
        }

        /**
         * The block span a live selection covers, or null when there is nothing to hold.
         *
         * Both mount paths need this, and they are in different files: the scrolling window
         * widens itself in computeWindow, the page window in mountPageChunk. Exposed as a
         * function so the page path is not reaching across for a `let`.
         */
        function selectionHoldSpan() {
            if (!(_selDragActive || _selHoldAnchor)) return null;
            let lo = _selHoldLo, hi = _selHoldHi;
            if (_selDragAnchorMi >= 0) {
                lo = lo < 0 ? _selDragAnchorMi : Math.min(lo, _selDragAnchorMi);
                hi = hi < 0 ? _selDragAnchorMi : Math.max(hi, _selDragAnchorMi);
            }
            if (lo < 0 || hi < lo) return null;
            if (hi - lo > SEL_DRAG_MAX_EXTEND) return null;
            return { lo: lo, hi: hi };
        }

        /** Snapshot the live selection as model indices + offsets, or null. */
        function captureSelectionForRemount() {
            try {
                const sel = window.getSelection();
                if (!sel || sel.rangeCount === 0) return null;
                const remembered = (typeof rememberedPointsForRemount === 'function') ? rememberedPointsForRemount() : null;
                if (remembered) return remembered;
                const displaced = (typeof displacedCaretForRemount === 'function') ? displacedCaretForRemount() : null;
                if (displaced) return displaced;
                let a = describePoint(sel.anchorNode, sel.anchorOffset, false);
                // The anchor is never invented. If the live one cannot be named, fall back
                // to the point this drag actually started from, which is remembered from
                // when it WAS mounted -- the true anchor, not the edge of a window.
                if (!a && _selDragAnchorPoint && (_selDragActive || _selHoldAnchor)) {
                    a = _selDragAnchorPoint;
                }
                if (!a) return null;
                const f = sel.isCollapsed ? a : describePoint(sel.focusNode, sel.focusOffset, true);
                if (!f) return null;
                return { a: a, f: f, collapsed: sel.isCollapsed };
            } catch (e) { return null; }
        }

        /** Put a snapshot back after the rebuild. Silent when an endpoint did not survive. */
        function restoreSelectionAfterRemount(saved) {
            if (!saved) return;
            try {
                const aEl = elementForModelIndex(saved.a.mi);
                if (saved.collapsed) {
                    if (aEl) setCaretAtOffset(aEl, Math.max(0, saved.a.offset));
                    if (typeof settleDisplacedCaret === 'function') settleDisplacedCaret(saved, !!aEl);
                    return;
                }
                // An end outside the mounted window cannot be named by a Range. It is drawn
                // to the window edge and the whole range is remembered (the freeze), which
                // copy, cut and Delete use -- never the drawn part alone.
                const fEl = elementForModelIndex(saved.f.mi);
                if ((!aEl || !fEl) && typeof restoreRangeAcrossWindow === 'function') {
                    restoreRangeAcrossWindow(saved);
                    return;
                }
                if (!aEl) return;
                const ap = pointFor(aEl, saved.a.offset);
                const fp = pointFor(fEl, saved.f.offset);
                if (ap && fp) {
                    // setBaseAndExtent, not addRange: a drag has a direction, and
                    // anchor/focus carry it. Collapsing to start/end would reverse a
                    // backwards selection and the next mousemove would extend the wrong end.
                    window.getSelection().setBaseAndExtent(ap.node, ap.offset, fp.node, fp.offset);
                }
            } catch (e) {}
        }

        let _selDragActive = false;
        /**
         * Keep holding the anchor after the button comes up, while the selection lives.
         *
         * Releasing used to drop the hold immediately, and the very next remount could not
         * find the anchor block any more -- so a selection the reader had just finished
         * making vanished a moment later, before they could copy it. The hold ends when the
         * selection does: the next press, or a collapse.
         */
        let _selHoldAnchor = false;
        let _selDragAnchorMi = -1;
        /**
         * Both ends of the live selection, as model indices, so the window can hold the
         * whole thing. Holding only the anchor was not enough: a selection made left to
         * right ends one block PAST the anchor, the window was stretched to exactly
         * anchor+1 (exclusive), and the focus block fell outside it -- so the restore could
         * not name the far end and gave up, and the selection vanished on the first scroll.
         */
        let _selHoldLo = -1, _selHoldHi = -1;
        /**
         * The far end of the live drag, as {mi, offset}, remembered across remounts.
         *
         * Auto-scroll remounts several times a second, and each cycle reads the live
         * selection to save it. If one cycle happens to read a selection that a previous
         * cycle has just torn down, it saves a collapsed one, and the restore re-anchors
         * the drag wherever the caret landed -- the selection visibly shrinks and starts
         * again from the wrong place. Holding the anchor here makes that self-healing:
         * a collapsed reading mid-drag falls back to the last anchor known to be good
         * instead of adopting the damage.
         */
        let _selDragAnchorPoint = null;
        /**
         * How far the window may be stretched to hold the anchor.
         *
         * This is not a tuning knob, it is the point where the selection breaks, so it is
         * set past any selection somebody could plausibly make in one document rather than
         * at a number that felt safe. 400 broke a 750-block drag; 2000 broke selecting from
         * section 125 back to section 2 (about 4,000 lines) and re-based the anchor to the
         * top of the mounted window, so the reader got a selection starting somewhere they
         * had never clicked.
         *
         * A contiguous window means holding the anchor mounts everything between it and the
         * focus -- that IS the selection, so the cost is proportional to what was asked for.
         * The limit only exists so a runaway case (a 40,000-block book) cannot try to mount
         * the whole thing; past it the selection is lost, never silently re-based.
         */
        const SEL_DRAG_MAX_EXTEND = 20000;

        try {
            document.addEventListener('mousedown', function (e) {
                if (e.button !== 0 || !editor || !e.target || !editor.contains(e.target)) return;
                _selDragActive = true;
                _selHoldAnchor = false;
                _selDragAnchorMi = -1;
                _selHoldLo = _selHoldHi = -1;
                try {
                    const b = getAncestorBlock(e.target);
                    if (b) _selDragAnchorMi = DocumentModel.modelIndexOfEl(b);
                } catch (eA) {}
            }, true);
            document.addEventListener('mouseup', function () {
                _selDragActive = false;
                // Hand the hold over to the finished selection rather than dropping it.
                let live = false;
                try {
                    const sel = window.getSelection();
                    live = !!(sel && sel.rangeCount > 0 && !sel.isCollapsed);
                    if (live) {
                        // Record the span NOW. A short drag never triggers a remount, so
                        // nothing has captured the ends yet -- and the next thing to happen
                        // may be the reader dragging the scrollbar a thousand blocks away.
                        const a = describePoint(sel.anchorNode, sel.anchorOffset, false);
                        const f = describePoint(sel.focusNode, sel.focusOffset, false);
                        if (a && f) {
                            _selDragAnchorPoint = a;
                            _selHoldLo = Math.min(a.mi, f.mi);
                            _selHoldHi = Math.max(a.mi, f.mi);
                            if (_selDragAnchorMi < 0) _selDragAnchorMi = a.mi;
                        }
                    }
                } catch (eS) {}
                if (live && (_selDragAnchorMi >= 0 || _selHoldLo >= 0)) {
                    _selHoldAnchor = true;
                } else {
                    _selHoldAnchor = false;
                    _selDragAnchorMi = -1;
                    _selDragAnchorPoint = null;
                    _selHoldLo = _selHoldHi = -1;
                }
            }, true);
            // A selection that has gone away releases the window again.
            try {
                document.addEventListener('selectionchange', function () {
                    if (!_selHoldAnchor || _selDragActive) return;
                    try {
                        const sel = window.getSelection();
                        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
                            _selHoldAnchor = false;
                            _selDragAnchorMi = -1;
                            _selDragAnchorPoint = null;
                            _selHoldLo = _selHoldHi = -1;
                        }
                    } catch (eC) {}
                });
            } catch (eSC) {}
        } catch (eBind) {}

        let _virtScrollBound = false;
        let _virtScrollRaf = null;

        function bindVirtScroll() {
            if (_virtScrollBound || !mainContainer) return;
            mainContainer.addEventListener('scroll', onVirtScroll, { passive: true });
            _virtScrollBound = true;
        }

        function unbindVirtScroll() {
            if (!_virtScrollBound || !mainContainer) return;
            try { mainContainer.removeEventListener('scroll', onVirtScroll); } catch (e) {}
            _virtScrollBound = false;
        }

        function onVirtScroll() {
            if (!DocumentModel.virtEnabled) return;
            if (_virtScrollRaf) return;
            _virtScrollRaf = requestAnimationFrame(function () {
                _virtScrollRaf = null;
                try { mountVirtWindow(false); } catch (e) {
                    try { window.tzLogException('mountVirtWindow', e); } catch (eL) {}
                }
                // Status Ln follows viewport center while scrolling (not first mounted block)
                try { updateCaretLineStatus(); } catch (e2) {}
            });
        }

        /**
         * Stage C/D: mount only viewport±overscan blocks; spacers use per-block heights
         * (estimated from raw, refined from measured DOM) so fences/tables do not drift.
         *
         * Scroll stability: never rewrite the entire height map on each remount (that made
         * the same scrollTop map to an earlier line → reverse jumps). After measure, re-pin
         * scrollTop to the pre-remount content anchor (model index + offset within block).
         */
        /**
         * @param {boolean} [force]
         * @param {{anchorIndex?:number, anchorOffset?:number}} [opts]
         *   When anchorIndex is set (sticky restore), pin to that model block after measure
         *   instead of whatever indexAtScrollTop thinks — estimate error must not re-home
         *   the viewport to a different row (2000→700 class of bug).
         */
        /**
         * The space a block takes in the flow: its height plus its margins. offsetHeight
         * alone leaves out the paragraph gap (margin-bottom, --para), and positions summed
         * from it came up 3px short per mounted block -- about 120px over the 40-block
         * overscan -- so a Source/Preview switch in a large document landed 3-5 lines off
         * (2026-09-29). Every recorded block height goes through here.
         */
        function blockOuterHeight(el) {
            let h = el.offsetHeight;
            try {
                const exact = el.getBoundingClientRect().height;
                if (Math.abs(exact - h) < 1) h = exact;      // offsetHeight is rounded
                const cs = getComputedStyle(el);
                h += (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
            } catch (e) {}
            return h;
        }

        function mountVirtWindow(force, opts) {
            if (!DocumentModel.virtEnabled || !editor || !mainContainer) return;
            // Prevent re-entrant remount loops while correcting scroll
            if (DocumentModel._virtMounting) return;
            DocumentModel._virtMounting = true;
            try {
                opts = opts || {};
                try { DocumentModel.syncMountedToModel(); } catch (e0) {}

                const n = DocumentModel.blocks.length;
                DocumentModel.ensureHeights();
                const viewH = mainContainer.clientHeight || 600;
                const over = DocumentModel.overscan || 40;
                let scrollTop = mainContainer.scrollTop || 0;

                // --- Content anchor (what the user is looking at) before any height change ---
                let anchorIdx;
                let anchorOffset;
                if (opts.anchorIndex != null && opts.anchorIndex >= 0) {
                    // Sticky restore: force anchor to the target model block.
                    // anchorOffset may be negative (e.g. -pad) so the block sits below the top edge.
                    anchorIdx = opts.anchorIndex | 0;
                    if (anchorIdx >= n) anchorIdx = Math.max(0, n - 1);
                    anchorOffset = (opts.anchorOffset != null) ? (opts.anchorOffset | 0) : 0;
                    scrollTop = Math.max(0, DocumentModel.prefixHeight(anchorIdx) + anchorOffset);
                    mainContainer.scrollTop = scrollTop;
                } else {
                    anchorIdx = DocumentModel.indexAtScrollTop(scrollTop);
                    if (anchorIdx < 0) anchorIdx = 0;
                    if (anchorIdx >= n) anchorIdx = Math.max(0, n - 1);
                    anchorOffset = scrollTop - DocumentModel.prefixHeight(anchorIdx);
                    if (anchorOffset < 0) anchorOffset = 0;
                }

                function computeWindow(st) {
                    let start = DocumentModel.indexAtScrollTop(st) - over;
                    if (start < 0) start = 0;
                    let end = start;
                    let y = DocumentModel.prefixHeight(start);
                    const viewBottom = st + viewH;
                    while (end < n && y < viewBottom) {
                        y += DocumentModel.blockHeights[end] || DocumentModel.rowHeight || 28;
                        end++;
                    }
                    end = Math.min(n, end + over);
                    if (end < start) end = start;

                    // Hold the drag's anchor inside the window. Without this, dragging past
                    // an edge auto-scrolls, the window moves off the block the selection
                    // started in, and paintWindow deletes the node the anchor lives in --
                    // so the selection dies mid-drag and the reader's button is still down.
                    // Capped: a drag longer than SEL_DRAG_MAX_EXTEND blocks stops being
                    // held rather than mounting an unbounded run of the document, which
                    // leaves the long case exactly as it was instead of making it slow.
                    if (_selDragActive || _selHoldAnchor) {
                        // Both ends, and end is EXCLUSIVE -- hi + 1. A Range needs both of
                        // its nodes present; one of them is not a selection.
                        let lo = _selHoldLo, hi = _selHoldHi;
                        if (_selDragAnchorMi >= 0) {
                            lo = lo < 0 ? _selDragAnchorMi : Math.min(lo, _selDragAnchorMi);
                            hi = hi < 0 ? _selDragAnchorMi : Math.max(hi, _selDragAnchorMi);
                        }
                        if (lo >= 0 && hi >= lo) {
                            const want0 = Math.min(start, lo);
                            const want1 = Math.max(end, hi + 1);
                            if (want1 - want0 <= SEL_DRAG_MAX_EXTEND) {
                                start = want0;
                                end = Math.min(n, want1);
                            }
                        }
                    }
                    return { start: start, end: end };
                }

                function pinScrollToAnchor() {
                    // anchorOffset was measured against the anchor block's OLD height. If
                    // that block then measured shorter (a wrapping paragraph estimated at
                    // 92px is often ~38px), the raw offset lands past the block's bottom
                    // and the pin resolves one row late — a slow drift while scrolling.
                    // Clamp it into the block as it is now.
                    let off = anchorOffset;
                    try {
                        const h = (DocumentModel.blockHeights && DocumentModel.blockHeights[anchorIdx])
                            || DocumentModel.rowHeight || 28;
                        if (off > h - 1) off = Math.max(0, h - 1);
                    } catch (eC) {}
                    const target = Math.max(0, DocumentModel.prefixHeight(anchorIdx) + off);
                    if (Math.abs((mainContainer.scrollTop || 0) - target) > 0.5) {
                        mainContainer.scrollTop = target;
                    }
                    return mainContainer.scrollTop || 0;
                }

                function updateSpacersInPlace(start, end) {
                    try {
                        const topSp = editor.querySelector('[data-virt-spacer="top"]');
                        const botSp = editor.querySelector('[data-virt-spacer="bottom"]');
                        const topH = DocumentModel.prefixHeight(start);
                        const botH = Math.max(0, DocumentModel.totalHeight() - DocumentModel.prefixHeight(end));
                        if (topSp) topSp.style.height = topH + 'px';
                        if (botSp) botSp.style.height = botH + 'px';
                    } catch (eSp) {}
                }

                /** Measure mounted blocks only — never rewrite unmeasured heights globally. */
                function measureMountedHeights() {
                    let sum = 0;
                    let count = 0;
                    let heightChanged = false;
                    try {
                        const nodes = editor.querySelectorAll('.block');
                        for (let i = 0; i < nodes.length; i++) {
                            const mi = DocumentModel.modelIndexOfEl(nodes[i]);
                            const oh = nodes[i].offsetHeight;
                            if (mi < 0 || oh <= 12) continue;
                            const prev = DocumentModel.blockHeights
                                ? (DocumentModel.blockHeights[mi] || 0) : 0;
                            DocumentModel.setMeasuredHeight(mi, blockOuterHeight(nodes[i]));
                            const next = DocumentModel.blockHeights
                                ? (DocumentModel.blockHeights[mi] || 0) : 0;
                            if (Math.abs(prev - next) >= 2) heightChanged = true;
                            sum += next;
                            count++;
                        }
                        if (count > 0) {
                            // rowHeight only affects *future* estimateBlockHeight defaults,
                            // not a mass rewrite of the height map (that caused reverse jumps).
                            DocumentModel.rowHeight = Math.max(18, Math.min(120, Math.round(sum / count)));
                        }
                    } catch (eM) {}
                    return heightChanged;
                }

                let win = computeWindow(scrollTop);
                let start = win.start;
                let end = win.end;

                const sameWindow = !force && start === DocumentModel.virtStart && end === DocumentModel.virtEnd
                    && editor.querySelectorAll('.block').length === (end - start);

                if (sameWindow) {
                    const changed = measureMountedHeights();
                    if (changed) {
                        scrollTop = pinScrollToAnchor();
                        win = computeWindow(scrollTop);
                        if (win.start === start && win.end === end) {
                            updateSpacersInPlace(start, end);
                            try { clampMainScroll(); } catch (eCl0) {}
                            return;
                        }
                        // Window must shift — fall through to full remount
                        start = win.start;
                        end = win.end;
                    } else {
                        return;
                    }
                }

                function paintWindow(s, e) {
                    DocumentModel.virtStart = s;
                    DocumentModel.virtEnd = e;
                    const topH = DocumentModel.prefixHeight(s);
                    const botH = Math.max(0, DocumentModel.totalHeight() - DocumentModel.prefixHeight(e));

                    const frag = document.createDocumentFragment();
                    const top = document.createElement('div');
                    top.className = 'virt-spacer';
                    top.setAttribute('contenteditable', 'false');
                    top.setAttribute('data-virt-spacer', 'top');
                    top.style.cssText = 'height:' + topH + 'px;margin:0;padding:0;border:0;outline:none;';
                    frag.appendChild(top);

                    for (let i = s; i < e; i++) {
                        const raw = DocumentModel.blocks[i] ? DocumentModel.blocks[i].raw : '';
                        const el = createPreviewBlockEl(raw, false, i);
                        el.setAttribute('data-model-index', String(i));
                        if (_bookDocStarts[i]) el.setAttribute('data-chapter-start', '1');
                        if (_bookUnitStarts[i]) el.setAttribute('data-unit-start', '1');
                        frag.appendChild(el);
                    }

                    const bot = document.createElement('div');
                    bot.className = 'virt-spacer';
                    bot.setAttribute('contenteditable', 'false');
                    bot.setAttribute('data-virt-spacer', 'bottom');
                    bot.style.cssText = 'height:' + botH + 'px;margin:0;padding:0;border:0;outline:none;';
                    frag.appendChild(bot);

                    editor.innerHTML = '';
                    editor.appendChild(frag);
                    if (!currentActiveBlock || !editor.contains(currentActiveBlock)) {
                        currentActiveBlock = editor.querySelector('.block');
                    }
                }

                // Save the WHOLE selection, not just a collapsed caret.
                //
                // paintWindow does editor.innerHTML = '' and rebuilds every mounted block,
                // so a Selection pointing into them dies with the nodes. This used to save
                // only `sel.isCollapsed` selections, which meant a range -- somebody
                // dragging to select, or holding the button and reaching for the wheel --
                // was destroyed by the next window shift and the drag simply ended.
                //
                // ANY shift did it, in either direction: a 60px wheel that moved the window
                // two blocks was enough. It looked like a large-document fault only because
                // virtualisation is what rebuilds the DOM, and that needs VIRT_MIN_CHARS /
                // VIRT_MIN_BLOCKS to be crossed first. Small documents stay fully mounted
                // and never hit it.
                let savedSel = null;
                try {
                    const sel = window.getSelection();
                    // A remembered selection (one end outside the window) carries its true ends.
                    const remembered = (typeof rememberedPointsForRemount === 'function') ? rememberedPointsForRemount() : null;
                    const displaced = (typeof displacedCaretForRemount === 'function') ? displacedCaretForRemount() : null;
                    if (remembered) savedSel = remembered;
                    else if (displaced) savedSel = displaced;
                    else if (sel && sel.rangeCount > 0) {
                        const a = describePoint(sel.anchorNode, sel.anchorOffset);
                        const f = sel.isCollapsed ? a : describePoint(sel.focusNode, sel.focusOffset);
                        if (a && f) savedSel = { a: a, f: f, collapsed: sel.isCollapsed };
                    }
                    if (_selDragActive) {
                        if (savedSel && !savedSel.collapsed) {
                            // A good reading: this is the anchor to fall back to next time.
                            _selDragAnchorPoint = savedSel.a;
                            _selHoldLo = Math.min(savedSel.a.mi, savedSel.f.mi);
                            _selHoldHi = Math.max(savedSel.a.mi, savedSel.f.mi);
                        } else if (_selDragAnchorPoint && savedSel) {
                            // Collapsed mid-drag: the button is still down, so the reader has
                            // not finished selecting. Re-anchor from the remembered point and
                            // treat the live caret as the moving end, rather than saving the
                            // collapse and making it permanent.
                            savedSel = { a: _selDragAnchorPoint, f: savedSel.a, collapsed: false };
                        }
                    }
                } catch (e) {}

                paintWindow(start, end);
                measureMountedHeights();
                // Re-pin: measured heights change prefix(anchor) — keep the same content on screen
                scrollTop = pinScrollToAnchor();
                // One corrective remount if the window range shifted after measure+pin
                win = computeWindow(scrollTop);
                if (win.start !== start || win.end !== end) {
                    paintWindow(win.start, win.end);
                    measureMountedHeights();
                    pinScrollToAnchor();
                }

                if (savedSel) {
                    try {
                        const aEl = elementForModelIndex(savedSel.a.mi);
                        if (savedSel.collapsed) {
                            if (aEl) setCaretAtOffset(aEl, Math.max(0, savedSel.a.offset));
                            if (typeof settleDisplacedCaret === 'function') settleDisplacedCaret(savedSel, !!aEl);
                        } else {
                            const fEl = elementForModelIndex(savedSel.f.mi);
                            const ap = pointFor(aEl, savedSel.a.offset);
                            const fp = pointFor(fEl, savedSel.f.offset);
                            if (!(ap && fp) && (ap || fp) && typeof restoreRangeAcrossWindow === 'function') {
                                // One end left the window: draw to the edge, remember the whole
                                // (restoreRangeAcrossWindow). Dropping it lost a held Shift+Down.
                                restoreRangeAcrossWindow(savedSel);
                            } else if (ap && fp) {
                                // setBaseAndExtent, not addRange: a drag has a direction, and
                                // anchor/focus carry it. Collapsing it to start/end would
                                // reverse a backwards selection, and the next mousemove would
                                // then extend the wrong end.
                                const sel = window.getSelection();
                                sel.setBaseAndExtent(ap.node, ap.offset, fp.node, fp.offset);
                            }
                            // An endpoint whose block is no longer mounted cannot be
                            // expressed in the DOM at all, so the selection is left alone
                            // rather than clamped to the edge of the window. A clamped
                            // selection would look continuous and copy silently short --
                            // the reader would get less than they highlighted, with nothing
                            // on screen saying so, which is worse than the drag ending.
                        }
                    } catch (e) {}
                }

                try { repaintFindHighlights(); } catch (eF) {}
                try { clampMainScroll(); } catch (eCl) {}
                try { if (typeof window.restoreTTSFocus === 'function') window.restoreTTSFocus(); } catch (eTTS) {}
            } finally {
                DocumentModel._virtMounting = false;
            }
        }

        /** Block indices that begin a spine document. */
        let _bookDocStarts = {};
        /**
         * The book's sections as a reader names them -- chapters, and front and back matter by
         * their own names -- in order: [{ start, end, label }] over block indices (bookBuildUnits).
         * Page numbers count within one of these. Empty for anything that is not a book.
         */
        let _bookUnits = [];
        /** Block indices that begin a unit: each starts a new page, like a printed chapter. */
        let _bookUnitStarts = {};

        function syncScratchEmpty() {
            const wrap = document.getElementById('editor-wrapper');
            if (!wrap) return;
            let empty = false;
            try {
                if (state.mode === 'wysiwyg'
                    && typeof DocumentModel !== 'undefined'
                    && DocumentModel.kind !== 'epub'
                    && DocumentModel.blocks
                    && DocumentModel.blocks.length <= 1) {
                    const r = DocumentModel.blocks[0] ? String(DocumentModel.blocks[0].raw || '') : '';
                    empty = !String(r).trim()
                        && !(typeof isScratchHintText === 'function' && isScratchHintText(r));
                }
            } catch (e) {}
            wrap.classList.toggle('scratch-empty', empty);
        }
        window.syncScratchEmpty = syncScratchEmpty;

        function createPreviewBlockEl(raw, progressive, modelIndex) {
            const block = document.createElement('div');
            block.className = 'block';
            const initialRaw = raw == null ? '' : String(raw);
            block.setAttribute('data-raw', initialRaw);
            // Before the render, not after: a book's markup resolves its images against the
            // document it came from, and it can only find that from its own model index.
            if (modelIndex !== undefined && modelIndex !== null) {
                block.setAttribute('data-model-index', String(modelIndex));
            }
            if (progressive) {
                block.setAttribute('data-tz-paint', '1');
                block.textContent = initialRaw;
            } else {
                try { renderBlockPreview(block, coerceBlockRaw(initialRaw)); }
                catch (e) { block.textContent = initialRaw; }
            }
            return block;
        }

        /**
         * @param {string} markdown
         * @param {{deferPaint?:boolean, stickyLine?:number}} [opts]
         * Stage A: always fill DocumentModel.
         * L/XL: virtualized mount (viewport only) — no progressive full DOM.
         * S: full DOM, immediate paint.
         * M: full DOM, progressive paint (block-count gate only; never LARGE_DOC_CHARS).
         */
        function loadMarkdownContent(markdown, opts) {
            opts = opts || {};
            // A document replaces a PDF on screen (10-pdf.js hides the editor while one is shown).
            try { if (window.tzPdfActive && typeof window.tzClosePdf === 'function') window.tzClosePdf(); } catch (eP) {}
            _contentCache = null;
            tzForgetMissingImages();
            try { if (typeof clearWarmPageChunk === 'function') clearWarmPageChunk(); } catch (eW) {}
            try { releaseDocumentStateForHost(); } catch (e0) {}
            const text = markdown == null ? '' : String(markdown);

            // Column/pagination remounts used to call loadMarkdownContent(toMarkdown()) while
            // still on a book. That rewrote publisher HTML as Markdown source. Remounts
            // without replaceBook stay on the book path.
            if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub'
                && !opts.replaceBook) {
                try {
                    if (typeof remountBookSurface === 'function') {
                        const bi = (opts.anchorBlock != null) ? opts.anchorBlock
                            : ((typeof _readingAnchor === 'number') ? _readingAnchor : 0);
                        remountBookSurface({ anchorBlock: bi });
                        return;
                    }
                } catch (eBook) {}
            }

            // Leaving a book without teardown left publisher CSS + Pages mode on the next
            // markdown tab (black text on dark theme, scrubber 1/35 of a short note).
            const wasBook = (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub');
            
            // OPTIMIZATION: Clear the DOM BEFORE stripping layout classes!
            // If the editor currently holds thousands of elements (e.g. from an epub),
            // stripping multi-column and pagination classes forces a synchronous layout
            // recalculation of all those elements into a single-column flow, freezing the thread.
            // By emptying the element first, layout recalculation takes 0ms.
            if (typeof editor !== 'undefined' && editor) {
                try { editor.innerHTML = ''; } catch(e) {}
            }

            DocumentModel.fromMarkdown(text);
            if (wasBook) {
                try { leaveBookViewForMarkdown(); } catch (eLeave) {
                    try { clearBookSession(); } catch (eClear) {}
                }
            } else {
                // Even if kind was already markdown, strip any leftover book stylesheet
                // (e.g. failed load / partial state).
                try { clearBookSession(); } catch (eClear2) {}
            }
            // Markdown is editable in Preview. Defend against a stuck reader-mode /
            // contenteditable=false from a previous book tab (leaveBook used to set
            // editable before flipping mode, so ApplyTabView could skip the fix).
            try {
                if (typeof setEditorEditable === 'function' && state.mode === 'wysiwyg')
                    setEditorEditable(true);
            } catch (eEdMd) {}
            // Drop any correction left by a book: this document is Markdown and the theme's
            // size is already its size.
            try { normaliseBookTextSize(); } catch (eF) {}
            window.__tzPaintGen = (window.__tzPaintGen || 0) + 1;
            const paintGen = window.__tzPaintGen;
            window.__tzBuildingBlocks = false;
            // A print copy belongs to the document it was made from (tzPreparePrint).
            try { if (typeof tzEndPrintCopy === 'function') tzEndPrintCopy(); } catch (ePc) {}

            if (typeof sourceEditor !== 'undefined' && sourceEditor) {
                sourceEditor.value = text;
            }

            const stickyWanted = (opts && opts.stickyLine >= 1) ? (opts.stickyLine | 0) : 0;
            // A mode switch wants the line at the very top, where it was in Source.
            // An edit that reloads passes stickyPad: where the line was on screen before.
            const stickyPad = (opts && opts.stickyAtTop) ? 0
                : ((opts && opts.stickyPad != null) ? Math.max(0, opts.stickyPad | 0) : undefined);
            const stickyExact = !!(opts && opts.stickyPad != null);
            // An edit that reloads and has already put the caret mid-line passes its offset,
            // so the deferred sticky restore below does not move it to the start of the line
            // (a cut or Delete across lines left the caret before the line's first word).
            const stickyCaret = (opts && opts.stickyCaret != null) ? Math.max(0, opts.stickyCaret | 0) : undefined;

            // Whether this load seeds a fresh history is decided now, when the load is
            // requested -- not later, when its deferred tail happens to finish.
            //
            // The progressive path builds blocks across requestAnimationFrame batches and
            // seeds at the end. undo() calls in here with isRestoring set and clears it as
            // soon as it returns, so by the time those batches finished the flag read false
            // and the seed wiped the stack undo was halfway through using: type, press
            // Enter, Ctrl+Z, and the typing could no longer be undone at all. Only in a
            // paginated layout, because a scrolling one virtualises and seeds synchronously.
            const restoringAtStart =
                (typeof HistoryManager !== 'undefined') && HistoryManager.isRestoring;

            function seedHistoryAndCache() {
                // Do NOT reset sticky/caret when loading for a mode switch — that wiped
                // line 16 → 1 before restore could run. On a fresh document load, DO reset:
                // otherwise sticky still says ~500 while the view is at the cover until
                // resume lands (and forever if resume is skipped).
                if (!stickyWanted) {
                    if (!restoringAtStart) noteFreshDocumentForCaret();
                    _lastCaretLine = 1;
                    try { rememberStickyLine(1); } catch (eStk) { _stickyLineCache = 1; }
                }
                if (typeof HistoryManager !== 'undefined' && !restoringAtStart
                    && !HistoryManager.isRestoring) {
                    try {
                        HistoryManager.undoStack = [];
                        HistoryManager.redoStack = [];
                        HistoryManager._push(HistoryManager._stateFromContent(text), true);
                    } catch (eH) {}
                }
                _contentCache = text;
                try {
                    _lastGoodDocRaws = DocumentModel.blocks.map(function (b) { return b.raw; });
                } catch (eL) { _lastGoodDocRaws = []; }
                try {
                    _formatSelectionFrozen = false;
                    _selectedFormatRaws = {};
                    _inlineSelCache = null;
                    if (!restoringAtStart) {
                        _selectedFormatIndices = [];
                        _selectedFormatBlocks = [];
                    }
                } catch (eFmtClr) {}
            }

            // L/XL: virtualized Preview — owns heavy docs; progressive never runs for these.
            if (DocumentModel.shouldVirtualize()) {
                DocumentModel.virtEnabled = true;
                editor.innerHTML = '';
                try {
                    // Only jump to top when this is a fresh open, not a mode-switch restore
                    if (!stickyWanted && mainContainer) mainContainer.scrollTop = 0;
                } catch (eScr0) {}
                bindVirtScroll();
                mountVirtWindow(true);
                // Seed the shaded block on a FRESH open only, for exactly the reason the
                // scrollTop reset above is conditional: a mode-switch or restore is a
                // rendering event, not a navigation. This used to run unconditionally and
                // add the class directly, which did two wrong things at once -- it lit
                // whatever happened to be at the top of the mounted window (not even block
                // 0, once the mount is anchored elsewhere), and it left any block another
                // path had already shaded still shaded. A search result on line 13 with
                // "Section 1 of 140" glowing at the top of the document was this.
                // setFocusedBlock is the only thing that keeps "at most one block is
                // shaded" true, so it is the only thing that may add the class.
                if (!stickyWanted) setFocusedBlock(editor.querySelector('.block'));
                seedHistoryAndCache();
                window.__tzPreviewPainting = false;
                try { syncScratchEmpty(); } catch (eSc) {}
                try { updateOutline(); } catch (eO) {}
            // Marks may have arrived before this document did; rescue any that had
            // nothing to resolve against at the time.
            try { resolveMarksAfterDocumentLoad(); } catch (eRm) {}
                try { tzRequestPendingImages(editor); tzScheduleImageRescan(); } catch (eI) {}
                
                if (stickyWanted) {
                    if (typeof restoreStickyDocumentLine === 'function') {
                        restoreStickyDocumentLine(stickyWanted, false, stickyPad, stickyExact, stickyCaret);
                    }
                } else {
                    try { updateStatsNow(); } catch (eSt) {}
                }
                return;
            }
            // (virt path returns above; the full-mount path continues below)

            DocumentModel.virtEnabled = false;
            unbindVirtScroll();
            editor.innerHTML = '';

            // Pages on a document big enough to be windowed: lay out the one range that will
            // be shown, not the whole document. The full mount below built and painted every
            // block and only then (afterPaint -> ensurePageWindow) cut back to one range:
            // 24 long frames and 1.3 s of blocking to open 3,000 lines in 2-Col, measured
            // 2026-09-30, for 400 blocks that end up on screen. Same shape as the virtual
            // branch above; mountPageChunk stamps model indices and measures the range.
            if (typeof pageWindowingActive === 'function' && pageWindowingActive()) {
                try {
                    // A new document's page counts describe nothing; an edit's reload of the
                    // same document keeps them, as spliceBlocks would.
                    if (!restoringAtStart) PageChunks.invalidate();
                    clearWarmPageChunk();
                    PageChunks.ensure(DocumentModel.blocks.length);
                    mountPageChunk(PageChunks.chunkOfBlock(0));
                    if (!stickyWanted) setFocusedBlock(editor.querySelector('.block'));
                    seedHistoryAndCache();
                    window.__tzPreviewPainting = false;
                    try { syncScratchEmpty(); } catch (eSc) {}
                    try { updateOutline(); } catch (eO) {}
                    try { resolveMarksAfterDocumentLoad(); } catch (eRm) {}
                    try { tzRequestPendingImages(editor); tzScheduleImageRescan(); } catch (eI) {}
                    if (stickyWanted && typeof restoreStickyDocumentLine === 'function') {
                        restoreStickyDocumentLine(stickyWanted, false, stickyPad, stickyExact, stickyCaret);
                    } else {
                        try { PageMap.gotoLocal(0); } catch (eG) {}
                        try { updateStatsNow(); } catch (eSt) {}
                    }
                    try { updatePageIndicator(); } catch (ePI) {}
                    return;
                } catch (eWin) {
                    // Fall through to the whole-document mount, which ensurePageWindow narrows.
                    try { window.tzLogException('page-window load', eWin); } catch (eL) {}
                    editor.innerHTML = '';
                }
            }

            const blockRaws = DocumentModel.blocks.map(function (b) { return b.raw; });
            // M-band progressive: block count only (or explicit deferPaint).
            // Do NOT key off LARGE_DOC_CHARS — that is stats throttling only,
            // and dual-use re-coupled progressive to "any file ≥16KB".
            const paintFloor = (typeof PROGRESSIVE_PAINT_BLOCKS === 'number')
                ? PROGRESSIVE_PAINT_BLOCKS : 800;
            const createFloor = (typeof PROGRESSIVE_CREATE_BATCH_BLOCKS === 'number')
                ? PROGRESSIVE_CREATE_BATCH_BLOCKS : 1500;
            const progressive = (opts && opts.deferPaint === true)
                || blockRaws.length >= paintFloor;
            // Batch-create only in the high M band (still < virt floor).
            const windowedCreate = progressive && blockRaws.length >= createFloor;
            window.__tzPreviewPainting = progressive;

            function finishLoadUi() {
                // Stamp model indices on full mount
                try {
                    const blocks = editor.querySelectorAll('.block');
                    for (let i = 0; i < blocks.length; i++) {
                        blocks[i].setAttribute('data-model-index', String(i));
                    }
                    setFocusedBlock(blocks[0] || null);   // see above: one adder only
                } catch (e) {
                    currentActiveBlock = editor.firstElementChild;
                }
                seedHistoryAndCache();
                try { syncScratchEmpty(); } catch (eSc) {}
            }

            function afterPaint() {
                window.__tzPreviewPainting = false;
                try { updateOutline(); } catch (eO) {}
                try { tzRequestPendingImages(editor); tzScheduleImageRescan(); } catch (eI) {}
                // A document opened straight into Pages -- a restored session, which is the
                // usual way a reader arrives -- has just been mounted whole. Narrow it to a
                // range now that the paint has finished; doing it earlier is what the
                // deferred batches buried.
                try { ensurePageWindow(); } catch (eW) {}
            }

            function startPaint() {
                if (stickyWanted && typeof restoreStickyDocumentLine === 'function') {
                    const paintMode = state.mode;
                    const paintCaretGen = window.__tzCaretGen || 0;
                    // Delay slightly to let browser layout update parent scroll bounds before scrolling
                    setTimeout(function() {
                        // Not if another document has loaded, view mode changed, or user placed caret since.
                        if (window.__tzPaintGen !== paintGen || state.mode !== paintMode) return;
                        if (stickyCaret == null && (window.__tzCaretGen || 0) !== paintCaretGen) return;
                        restoreStickyDocumentLine(stickyWanted, false, stickyPad, stickyExact, stickyCaret);
                    }, 20);
                }
                if (progressive) {
                    if (outlineList) {
                        try {
                            outlineList.innerHTML = '<div class="outline-item" style="opacity:0.5;">Rendering preview…</div>';
                        } catch (eO2) {}
                    }
                    paintBlockPreviewsProgressive(paintGen, afterPaint);
                } else {
                    afterPaint();
                }
            }

            if (!windowedCreate) {
                const frag = document.createDocumentFragment();
                for (let i = 0; i < blockRaws.length; i++) {
                    const el = createPreviewBlockEl(blockRaws[i], progressive, i);
                    el.setAttribute('data-model-index', String(i));
                    if (_bookDocStarts[i]) el.setAttribute('data-chapter-start', '1');
                    if (_bookUnitStarts[i]) el.setAttribute('data-unit-start', '1');
                    frag.appendChild(el);
                }
                editor.appendChild(frag);
                finishLoadUi();
                startPaint();
                return;
            }

            const CREATE_BATCH = 250;
            let createIdx = 0;
            if (outlineList) {
                try {
                    outlineList.innerHTML = '<div class="outline-item" style="opacity:0.5;">Building preview…</div>';
                } catch (eB) {}
            }
            function createStep() {
                if (paintGen !== window.__tzPaintGen) return;
                const frag = document.createDocumentFragment();
                const end = Math.min(createIdx + CREATE_BATCH, blockRaws.length);
                for (; createIdx < end; createIdx++) {
                    const el = createPreviewBlockEl(blockRaws[createIdx], true, createIdx);
                    el.setAttribute('data-model-index', String(createIdx));
                    frag.appendChild(el);
                }
                editor.appendChild(frag);
                if (createIdx < blockRaws.length) {
                    requestAnimationFrame(createStep);
                } else {
                    window.__tzBuildingBlocks = false;
                    finishLoadUi();
                    startPaint();
                }
            }
            // Until the last batch is in, the page holds part of the document. The model is
            // whole, and rebuildFromFullDom must not cut it down to what is mounted so far:
            // Ctrl+S right after switching to Preview wrote 1,500 of 1,600 lines to disk.
            window.__tzBuildingBlocks = true;
            requestAnimationFrame(createStep);
        }


        /**
         * Ctrl+A of a web page selects chrome as well as the article. The first
         * *visible* sentence is often not markdown block 0 (a title or skip-link
         * sits above it), and Firefox / the site then repeat that sentence at the
         * end. Comparing only first-block == last-block missed it.
         */
        function stripClipboardLeadRepeat(md) {
            const t = String(md == null ? '' : md).trim();
            if (!t) return t;
            const blocks = t.split(/\n{2,}/);
            if (blocks.length < 2) return t;

            function norm(s) {
                return String(s || '')
                    .replace(/[#*_`~\[\]()>]/g, '')
                    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
                    .replace(/\s+/g, ' ')
                    .trim()
                    .toLowerCase();
            }
            function leadKeys(block) {
                const out = [];
                const n = norm(block);
                if (n.length >= 24) out.push(n);
                const raw = String(block || '').trim();
                const sent = raw.match(/^([\s\S]{24,}?[.!?])(?:\s|$)/);
                if (sent) {
                    const sn = norm(sent[1]);
                    if (sn.length >= 24) out.push(sn);
                }
                return out;
            }
            function matchesLead(text, keys) {
                const n = norm(text);
                if (n.length < 24) return false;
                for (let i = 0; i < keys.length; i++) {
                    const k = keys[i];
                    if (n === k) return true;
                    if (k.length >= 40 && (n.startsWith(k) || k.startsWith(n))) return true;
                }
                return false;
            }

            // Only the opening, never the tail: in a short paste, "first 8
            // blocks" is the whole document, so popping the duplicate made
            // the unique middle the new last -- and then that matched itself.
            const leadLimit = Math.min(4, Math.max(1, blocks.length - 2));
            const keys = [];
            for (let i = 0; i < leadLimit; i++) {
                const ks = leadKeys(blocks[i]);
                for (let j = 0; j < ks.length; j++) keys.push(ks[j]);
            }
            if (!keys.length) return t;

            while (blocks.length >= 2 && matchesLead(blocks[blocks.length - 1], keys)) {
                blocks.pop();
            }
            if (blocks.length >= 1) {
                const last = blocks[blocks.length - 1].trim();
                const chopped = last.match(/^([\s\S]*[.!?]["']?)\s+(.{24,})$/);
                if (chopped && matchesLead(chopped[2], keys)) {
                    blocks[blocks.length - 1] = chopped[1].trim();
                }
            }
            return blocks.join('\n\n');
        }

        /**
         * Convert HTML to markdown for rich-paste from browsers.
         * Handles headings, bold, italic, code, tables, lists, links, blockquotes.
         */
        function htmlToMarkdown(html) {
            /**
             * Families that mean "this is code". Only what a source actually writes into a
             * clipboard font-family, which is a short list in practice.
             */
            const MONO_FAMILY = /(^|[\s,'"])(monospace|consolas|menlo|monaco|courier|cascadia|sf ?mono|roboto mono|source code pro|fira ?code|fira mono|jetbrains mono|ubuntu mono|dejavu sans mono|liberation mono|andale mono|lucida console)([\s,'"]|$)/i;

            /** The nearest declared font-family wins: an inner span can opt back out of code. */
            function isMonospaceStyled(el) {
                for (let a = el; a && a.nodeType === 1; a = a.parentElement) {
                    const f = a.style && a.style.fontFamily;
                    if (f) return MONO_FAMILY.test(f);
                }
                return false;
            }

            /**
             * Turn runs of monospaced block elements into a <pre>, before anything is converted.
             *
             * Almost nothing puts code on a clipboard as <pre><code>. An editor or a chat page
             * emits one styled <div> per line with a coloured <span> per token, and some of
             * those spans are bold -- so a pasted function arrived as prose with its
             * indentation collapsed and its keywords turned into **def** and **return**. The
             * fence was never lost; it was never there, because nothing said "code" except the
             * font.
             *
             * Only leaf blocks, so a wrapper does not swallow the lines inside it, and only
             * consecutive ones, so two separate snippets stay two fences.
             */
            function groupMonospaceBlocks(root) {
                const BLOCKISH = /^(div|p|li|section|article|figure)$/;
                const parents = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
                for (const parent of parents) {
                    if (!parent.children || !parent.children.length) continue;
                    if (parent.tagName && parent.tagName.toLowerCase() === 'pre') continue;

                    let run = [];
                    const flush = () => {
                        if (run.length) {
                            const pre = (parent.ownerDocument || document).createElement('pre');
                            // Trailing whitespace only: leading whitespace is the indentation,
                            // which is the part of a code block people notice losing.
                            pre.textContent = run.map(el => el.textContent.replace(/\s+$/, '')).join('\n');
                            parent.insertBefore(pre, run[0]);
                            for (const el of run) el.remove();
                        }
                        run = [];
                    };
                    for (const child of Array.prototype.slice.call(parent.children)) {
                        const tag = child.tagName.toLowerCase();
                        const isLeafBlock = BLOCKISH.test(tag) &&
                            !child.querySelector('div, p, li, section, article, pre, table');
                        if (isLeafBlock && isMonospaceStyled(child)) run.push(child);
                        else flush();
                    }
                    flush();
                }
            }

            let divsAreLines = false;
            const LINE_BLOCKS = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|ASIDE|FIGURE|FIGCAPTION|DL|DT|DD|ADDRESS|FORM|FIELDSET|BLOCKQUOTE)$/;
            try {
                const doc = new DOMParser().parseFromString(extractClipboardHtmlFragment(html), 'text/html');
                try { groupMonospaceBlocks(doc.body); } catch (eG) {}
                try { tidyPastedHtml(doc.body); } catch (eT) {}
                // Gmail and Outlook on the web: one <div> a line, and <div><br></div> for a blank one.
                divsAreLines = Array.prototype.some.call(doc.body.querySelectorAll('div > br:only-child'),
                    function (b) { return !b.parentElement.textContent.trim(); });
                const md = walkNode(doc.body).trim();
                // Collapse runs of 3+ newlines to 2
                return stripClipboardLeadRepeat(md.replace(/\n{3,}/g, '\n\n'));
            } catch (e) { return ''; }

            /**
             * Clipboard HTML is a CF_HTML document, not "what you selected".
             * Firefox Ctrl+A in particular puts the selection between
             * <!--StartFragment--> … <!--EndFragment--> and often repeats the
             * opening sentence after the marker (or a skip-link / title before it).
             * Walking the whole body pasted that leftover at the end.
             */
            function extractClipboardHtmlFragment(html) {
                const s = String(html == null ? '' : html);
                const open = '<!--StartFragment-->';
                const close = '<!--EndFragment-->';
                const a = s.indexOf(open);
                const b = s.indexOf(close);
                if (a >= 0 && b > a) {
                    const part = s.slice(a + open.length, b);
                    // Excel puts the marker inside its <table>: rows on their own are dropped.
                    return /^\s*<(col|colgroup|thead|tbody|tr|td|th)\b/i.test(part) ? '<table>' + part + '</table>' : part;
                }
                const sm = /StartFragment:(\d+)/i.exec(s);
                const em = /EndFragment:(\d+)/i.exec(s);
                if (sm && em) {
                    const x = parseInt(sm[1], 10);
                    const y = parseInt(em[1], 10);
                    if (x >= 0 && y > x && y <= s.length) return s.slice(x, y);
                }
                return s;
            }

            /**
             * What the source's markup means, before any of it becomes Markdown (2026-12-24): Word
             * breaks its HTML at about 80 characters, writes bullets as text, and Google Docs wraps
             * everything in a <b> that is not bold.
             */
            function tidyPastedHtml(root) {
                const BLOCK = /^(p|div|h[1-6]|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|pre|hr|section|article|main|header|footer|aside|figure|figcaption|dl|dt|dd|address|form|fieldset|body|br)$/i;
                const make = function (tag) { return root.ownerDocument.createElement(tag); };
                const all = function (q) { return Array.prototype.slice.call(root.querySelectorAll(q)); };
                all('b, strong, i, em').forEach(function (el) {
                    const st = el.style || {}, w = String(st.fontWeight || '');
                    const not = /^(b|strong)$/i.test(el.tagName) ? w === 'normal' || (parseInt(w, 10) > 0 && parseInt(w, 10) < 600) : st.fontStyle === 'normal';
                    if (!not) return;
                    while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
                    el.remove();
                });
                // Word's list items: paragraphs with their bullet or number as words in front.
                let lists = [], lastItem = null;
                all('p, div, h1, h2, h3, h4, h5, h6').forEach(function (p) {
                    const css = p.getAttribute('style') || '', lv = /mso-list:\s*l\d+\s+level(\d+)/i.exec(css);
                    if (!lv) return;
                    let mark = '';
                    Array.prototype.slice.call(p.querySelectorAll('span')).forEach(function (sp) {
                        if (/mso-list:\s*ignore/i.test(sp.getAttribute('style') || '')) { mark += sp.textContent; sp.remove(); }
                    });
                    const ordered = /^\s*\(?[0-9a-z]+[.)]/i.test(mark), level = Math.max(1, parseInt(lv[1], 10));
                    let prev = p.previousSibling;
                    while (prev && prev.nodeType !== 1) prev = prev.textContent.trim() && prev.nodeType === 3 ? null : prev.previousSibling;
                    if (!prev || !lists.length || prev !== lists[0]) { lists = []; lastItem = null; }
                    lists.length = Math.min(lists.length, level);
                    if (lists.length && (lists[lists.length - 1].tagName === 'OL') !== ordered && lists.length === level) lists.pop();
                    if (lists.length < level) {
                        const list = make(ordered ? 'ol' : 'ul'), n = parseInt(mark.replace(/^\s*\(?/, ''), 10);
                        if (ordered && n > 1) list.setAttribute('start', n);
                        if (lists.length && lastItem) lists[lists.length - 1].lastElementChild.appendChild(list);
                        else { p.parentNode.insertBefore(list, p); lists = []; }
                        lists.push(list);
                    }
                    const li = make('li');
                    while (p.firstChild) li.appendChild(p.firstChild);
                    lists[lists.length - 1].appendChild(li);
                    lastItem = li;
                    p.remove();
                });
                // Google Docs puts a nested list beside its item, not in it.
                all('ul > ul, ul > ol, ol > ul, ol > ol').forEach(function (list) {
                    const item = list.previousElementSibling;
                    if (item && item.tagName === 'LI') item.appendChild(list);
                });
                // "<b>one</b><b> two</b>" is one bold run: apart, the asterisks meet and show.
                all('b + b, strong + strong, b + strong, strong + b, i + i, em + em, i + em, em + i, del + del, s + s').forEach(function (el) {
                    const before = el.previousSibling;
                    if (!before || before !== el.previousElementSibling) return;
                    while (el.firstChild) before.appendChild(el.firstChild);
                    el.remove();
                });
                // Line breaks and runs of spaces in the markup are one space, and none beside a block.
                root.normalize();
                const tw = root.ownerDocument.createTreeWalker(root, 4), texts = [];
                while (tw.nextNode()) texts.push(tw.currentNode);
                texts.forEach(function (n) {
                    for (let a = n.parentElement; a; a = a.parentElement) {
                        if (/^(pre|textarea)$/i.test(a.tagName)) return;
                        const ws = a.style && a.style.whiteSpace;
                        if (ws) { if (/^pre/.test(ws)) return; break; }
                    }
                    let t = n.nodeValue.replace(/[ \t\r\n\f]+/g, ' ');
                    const near = function (step) {
                        for (let a = n; a && a !== root; a = a.parentNode) {
                            if (a[step]) return a[step].nodeType === 1 && BLOCK.test(a[step].tagName);
                            if (BLOCK.test(a.parentNode.tagName || '')) return a.parentNode !== root;
                        }
                        return false;
                    };
                    if (/^ /.test(t) && near('previousSibling')) t = t.slice(1);
                    if (/ $/.test(t) && near('nextSibling')) t = t.slice(0, -1);
                    // A no-break space that only holds a space open; one inside "10 km" is kept.
                    n.nodeValue = t.replace(/(^|[ \u00a0])\u00a0+|\u00a0+(?=[ \u00a0]|$)/g, function (m) { return ' '.repeat(m.length); });
                });
            }

            /** `kids` in Markdown marks: line by line, with the spaces at its ends outside them. */
            function inMarks(kids, mark) {
                if (!kids.trim()) return kids;
                return kids.split('\n').map(function (line) {
                    const m = /^(\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ x]\]\s+)?|\d+\.\s+)?)([\s\S]*?)(\s*)$/.exec(line);
                    return m && m[2] && !/^(\||```|---$)/.test(m[2]) ? m[1] + mark + m[2] + mark + m[3] : line;
                }).join('\n');
            }

            function walkKids(node) {
                let out = '';
                Array.prototype.forEach.call(node.childNodes, function (c) {
                    const md = walkNode(c);
                    // "Hi Ed,<div>next</div>": a block after words starts a line of its own.
                    if (md && c.nodeType === 1 && LINE_BLOCKS.test(c.tagName) && out.trim() && !/\n\s*$/.test(out)) out += divsAreLines ? '\n' : '\n\n';
                    out += md;
                });
                return out;
            }

            function walkNode(node) {
                if (node.nodeType === 3) return node.textContent;
                if (node.nodeType !== 1) return '';
                const tag = node.tagName.toLowerCase();
                // Skip style/script
                if (tag === 'style' || tag === 'script' || tag === 'noscript'
                    || tag === 'template' || tag === 'iframe' || tag === 'nav') return '';
                try {
                    if (node.hasAttribute && (node.hasAttribute('hidden')
                        || node.getAttribute('aria-hidden') === 'true')) return '';
                    const role = (node.getAttribute && (node.getAttribute('role') || '')) || '';
                    if (/^(banner|navigation|search|complementary)$/i.test(role)) return '';
                    if (node.style && String(node.style.display).toLowerCase() === 'none') return '';
                    if (node.style && String(node.style.visibility).toLowerCase() === 'hidden') return '';
                } catch (eH) {}
                let kids = walkKids(node);

                // Emphasis carried by CSS rather than by <em>/<strong>.
                //
                // Most rich sources emit styled elements, not semantic ones: a chat
                // transcript italicises with a class on a <div>, Word and Google Docs use
                // <span style="font-weight:700">. Recognising only <em> and <b> threw all
                // of that away silently -- a whole italic paragraph pasted in as plain text
                // with nothing to show it had ever been emphasised.
                //
                // Applied here, before the tag switch, so it composes with whatever the tag
                // itself contributes. Skipped for tags that already carry the meaning, or
                // that would put marks around a heading's own text.
                if (kids.trim() && !/^(em|i|strong|b|code|pre|h[1-6]|a|del|s)$/.test(tag)) {
                    // ...and not INSIDE one either. A heading is already bold, a <strong>
                    // is already strong: marking a styled span within them yields
                    // "## **Quarterly** Results" from a heading whose own weight is simply
                    // being restated by the source's CSS.
                    let inherited = '';
                    for (let a = node.parentElement; a; a = a.parentElement) {
                        inherited += a.tagName.toLowerCase() + ' ';
                    }
                    // Nor inside code. A highlighter's bold keyword is syntax colouring,
                    // not emphasis, and `**def**` inside a fence is just wrong.
                    const inHeading = /\b(h[1-6]|th)\b/.test(inherited) ||
                        /\b(pre|code)\b/.test(inherited) || isMonospaceStyled(node);
                    const st = inHeading ? null : node.style;
                    if (st) {
                        const w = String(st.fontWeight || '').toLowerCase();
                        let bold = w === 'bold' || w === 'bolder' || (parseInt(w, 10) >= 600);
                        let italic = /italic|oblique/.test(String(st.fontStyle || ''));
                        if (/\b(strong|b)\b/.test(inherited)) bold = false;
                        if (/\b(em|i)\b/.test(inherited)) italic = false;
                        // Wrap the text, not the surrounding whitespace: "** bold **" is
                        // not emphasis in Markdown, it is literal asterisks.
                        const wrap = (mark) => kids.replace(/^(\s*)([\s\S]*?)(\s*)$/,
                            (m, a, core, z) => core ? a + mark + core + mark + z : m);
                        if (bold) kids = wrap('**');
                        if (italic) kids = wrap('*');
                    }
                }

                // A monospaced run inside a sentence is inline code, whether the source
                // said so with <code> or only with a font. Not inside a fence, where the
                // backticks would be literal, and not across lines, where it is a block and
                // groupMonospaceBlocks has already dealt with it.
                if (/^(span|font|tt|kbd|samp|var)$/.test(tag) && kids.trim() &&
                    kids.indexOf('\n') < 0 && kids.indexOf('`') < 0) {
                    let inCode = false;
                    for (let a = node.parentElement; a; a = a.parentElement) {
                        const t = a.tagName.toLowerCase();
                        if (t === 'pre' || t === 'code') { inCode = true; break; }
                    }
                    if (!inCode && (/^(tt|kbd|samp|var)$/.test(tag) || isMonospaceStyled(node))) {
                        kids = kids.replace(/^(\s*)([\s\S]*?)(\s*)$/,
                            (m, a, core, z) => core ? a + '`' + core + '`' + z : m);
                    }
                }

                switch (tag) {
                    case 'h1': return '\n# ' + kids.trim() + '\n\n';
                    case 'h2': return '\n## ' + kids.trim() + '\n\n';
                    case 'h3': return '\n### ' + kids.trim() + '\n\n';
                    case 'h4': return '\n#### ' + kids.trim() + '\n\n';
                    case 'h5': return '\n##### ' + kids.trim() + '\n\n';
                    case 'h6': return '\n###### ' + kids.trim() + '\n\n';
                    case 'p': return kids.trim() + '\n\n';
                    case 'br': return '\n';
                    case 'strong': case 'b': return inMarks(kids, '**');
                    case 'em': case 'i': return inMarks(kids, '*');
                    case 'input':
                        return node.getAttribute('type') === 'checkbox' && node.closest('li')
                            ? (node.hasAttribute('checked') ? '[x] ' : '[ ] ') : '';
                    case 'code':
                        // If inside <pre>, don't wrap in backticks (walkNode for <pre> handles it)
                        if (node.parentElement && node.parentElement.tagName === 'PRE') return kids;
                        return '`' + kids + '`';
                    case 'pre': {
                        let codeEl = node.querySelector('code');
                        let content = codeEl ? codeEl.textContent : node.textContent;
                        const named = [codeEl, node, node.parentElement].map(function (el) {
                            const m = el && /(?:^|\s)(?:language-|lang-|highlight-source-)([\w+#.-]+)/.exec(el.getAttribute('class') || '');
                            return m ? m[1] : '';
                        }).filter(Boolean)[0] || '';
                        const fence = /^\s*```/m.test(content) ? '````' : '```';
                        return '\n' + fence + named + '\n' + content.replace(/\n$/, '') + '\n' + fence + '\n\n';
                    }
                    case 'a': {
                        let href = node.getAttribute('href') || '';
                        const label = String(kids || '').replace(/\s+/g, ' ').trim();
                        // Skip-to-content and empty icon/sidebar links. Firefox Ctrl+A of
                        // a web app puts those in the DOM; they are not part of the
                        // visible prose (Notepad's text/plain omits the empty ones).
                        if (/^skip\s+to(\s+\S+)?\s+content$/i.test(label)) return '';
                        if (!href || href === '#' || href.charAt(0) === '#') return label;
                        if (!label) return '';
                        return '[' + label + '](' + href + ')';
                    }
                    case 'blockquote':
                        return kids.trim().split('\n').map(function(l) { return '> ' + l; }).join('\n') + '\n\n';
                    case 'ul': return '\n' + walkList(node, false) + '\n\n';
                    case 'ol': return '\n' + walkList(node, true) + '\n\n';
                    case 'li': return kids.trim();
                    case 'table': return '\n' + walkTable(node) + '\n\n';
                    case 'thead': case 'tbody': case 'tfoot': case 'colgroup': case 'col': return kids;
                    case 'tr': case 'th': case 'td': return ''; // handled by walkTable
                    case 'img': {
                        let alt = node.getAttribute('alt') || '';
                        let src = node.getAttribute('src') || '';
                        return '![' + alt + '](' + src + ')';
                    }
                    case 'hr': return '\n---\n\n';
                    case 'del': case 's': case 'strike': return inMarks(kids, '~~');
                    case 'sup': return '<sup>' + kids + '</sup>';
                    case 'sub': return '<sub>' + kids + '</sub>';
                    // Block containers. Without these a <div> returned its children with no
                    // separator at all, so two adjacent blocks ran together mid-sentence --
                    // "…the same underlying habit.Four distinct defects…" -- and a code
                    // block built from one div per line collapsed onto a single line.
                    // Over-separating is harmless: the caller collapses 3+ newlines to 2.
                    case 'div': case 'section': case 'article': case 'main':
                    case 'header': case 'footer': case 'aside': case 'nav':
                    case 'figure': case 'figcaption': case 'dl': case 'dd': case 'dt':
                    case 'address': case 'form': case 'fieldset':
                        return kids.trim() ? kids.trim() + (divsAreLines && !/(^|\n)[ ]*([-*+] |\d+\. |>|\|)[^\n]*$/.test(kids.trim()) ? '\n' : '\n\n') : '\n';
                    default: return kids;
                }
            }

            function walkList(ul, ordered) {
                let items = [];
                for (let c = ul.firstElementChild; c; c = c.nextElementSibling) {
                    if (c.tagName === 'LI') items.push(c);
                }
                const lines = [], first = ordered ? parseInt(ul.getAttribute('start'), 10) : 1;
                for (let i = 0; i < items.length; i++) {
                    let prefix = ordered ? ((first >= 0 ? first : 1) + lines.length) + '. ' : '- ';
                    // A nested list straight under its item, and in as far as the item's words.
                    let content = walkNode(items[i]).trim().replace(/^(\[[ x]\])\s+/, '$1 ').replace(/\n+(?=\s*([-*+]|\d+\.) )/g, '\n')
                        .replace(/\n(?=.)/g, '\n' + ' '.repeat(prefix.length));
                    if (!content) continue;
                    lines.push(prefix + content);
                }
                return lines.join('\n');
            }

            function walkTable(table) {
                let rows = table.querySelectorAll('tr');
                if (!rows.length) return '';
                let matrix = [];
                let aligns = [];
                for (let ri = 0; ri < rows.length; ri++) {
                    let cells = rows[ri].querySelectorAll('th, td');
                    let row = [];
                    for (let ci = 0; ci < cells.length; ci++) {
                        // Walk the cell's children, not the cell. walkNode() returns '' for
                        // th/td (it defers to this function), so passing the cell itself made
                        // every cell empty -- a table pasted from any source arrived as a
                        // correctly shaped grid of blanks.
                        let cellMd = Array.from(cells[ci].childNodes).map(walkNode).join('');
                        row.push(cellMd.trim().replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' '));
                        if (ri === 0) {
                            let a = '';
                            try {
                                const st = (cells[ci].style && cells[ci].style.textAlign) || '';
                                const at = (cells[ci].getAttribute('align') || '').toLowerCase();
                                const v = (st || at || '').toLowerCase();
                                if (v === 'center' || v === 'right' || v === 'left') a = v;
                            } catch (eA) {}
                            aligns[ci] = a;
                        }
                    }
                    matrix.push(row);
                }
                // Prefer alignment from stored markdown (DOM often has no align attrs).
                try {
                    const blk = table.closest ? table.closest('.block') : null;
                    const stored = blk && typeof parseTableMarkdown === 'function'
                        ? parseTableMarkdown(blk.getAttribute('data-raw') || '')
                        : null;
                    if (stored && stored.align && stored.align.length) {
                        aligns = stored.align.slice();
                    }
                } catch (eS) {}
                let colCount = 0;
                for (let r = 0; r < matrix.length; r++) {
                    if (matrix[r].length > colCount) colCount = matrix[r].length;
                }
                for (let r = 0; r < matrix.length; r++) {
                    while (matrix[r].length < colCount) matrix[r].push('');
                }
                while (aligns.length < colCount) aligns.push('');
                let lines = [];
                lines.push('| ' + matrix[0].join(' | ') + ' |');
                lines.push('| ' + aligns.slice(0, colCount).map(function (a) {
                    if (typeof tableAlignToSep === 'function') return tableAlignToSep(a);
                    if (a === 'center') return ':---:';
                    if (a === 'right') return '---:';
                    if (a === 'left') return ':---';
                    return '---';
                }).join(' | ') + ' |');
                for (let r = 1; r < matrix.length; r++) {
                    lines.push('| ' + matrix[r].join(' | ') + ' |');
                }
                return lines.join('\n');
            }
        }        /**
         * Insert plain text like Ctrl+V. Used by the paste event and host menu (paste_text:).
         * One undo step. Source mode inserts at caret; WYSIWYG uses the block paste path.
         */
        /**
         * Text for execCommand('insertText') with its spaces kept. Chromium drops an
         * ordinary space it inserts at the end of a line (a cut "quick " pasted back came
         * out "quick"). keepTypedSpaces then collapses every remaining ordinary run and
         * only afterwards turns no-break spaces back into spaces — a second space you
         * type arrives as a no-break space, so it survives, but a paste is ordinary
         * spaces, so "go!   [weeping]" was saved and shown as "go! [weeping]".
         */
        function withKeptEdgeSpaces(s) {
            return String(s)
                .replace(/ {2,}/g, function (m) { return ' '.repeat(m.length); })
                .replace(/^ | $/g, ' ');
        }

        /**
         * Remove what follows a collapsed caret in `block` and return it as Markdown, or ''.
         * The block's own wrapper (a paragraph, a heading) stays behind: only its inline
         * content moves, marks and all.
         */
        function cutTextAfterCaret(block) {
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount || !sel.isCollapsed || !block.contains(sel.anchorNode)) return '';
            const r = document.createRange();
            r.setStart(sel.anchorNode, sel.anchorOffset);
            r.setEnd(block, block.childNodes.length);
            const plain = r.toString();
            // A picture is not text, but it moves too: lines pasted in front of one deleted it.
            if (!plain && !r.cloneContents().querySelector('img')) return '';
            const lead = /^[\s ]+/.exec(plain);
            const frag = r.extractContents();
            // The words left behind may now end in an ordinary space, which the browser drops
            // at the end of a line ("The " + "one" became "Theone"). Keep it as a no-break
            // space, as withKeptEdgeSpaces does; saving turns it back into a space.
            try {
                const tw = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
                let lastText = null, n;
                while ((n = tw.nextNode())) lastText = n;
                if (lastText && / $/.test(lastText.nodeValue)) {
                    lastText.nodeValue = lastText.nodeValue.slice(0, -1) + ' ';
                    // Rewriting the node moved the caret to its start; the tail is gone, so
                    // the caret belongs at the end of what is left.
                    const back = document.createRange();
                    back.setStart(lastText, lastText.nodeValue.length);
                    back.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(back);
                }
            } catch (eS) {}
            let nodes = Array.from(frag.childNodes);
            // A partly selected wrapper comes back as a clone of it: keep its children.
            while (nodes.length === 1 && nodes[0].nodeType === 1
                   && /^(P|H[1-6]|BLOCKQUOTE|LI|UL|OL|DIV)$/.test(nodes[0].tagName)) {
                nodes = Array.from(nodes[0].childNodes);
            }
            const tmp = document.createElement('div');
            tmp.className = 'block';
            const p = document.createElement('p');
            nodes.forEach(n => p.appendChild(n));
            tmp.appendChild(p);
            let md = '';
            try { md = blockHtmlToMarkdown(tmp); }
            catch (e) { md = p.textContent || ''; }
            // The converter trims; the space before the moved words is part of them.
            if (lead && !/^\s/.test(md)) md = lead[0].replace(/ /g, ' ') + md;
            return md;
        }

        /** A heading, quote, or list marker with no body. The words live in the other half. */
        function structuralMarkerOnly(md) {
            const s = String(md == null ? '' : md);
            if (!s.length) return false;
            try {
                if (typeof parseListLine === 'function') {
                    const p = parseListLine(s);
                    if (p && String(p.body || '') === '') return true;
                }
            } catch (e) {}
            if (/^#{1,6}[ \t]*$/.test(s)) return true;
            if (/^>[ \t]*$/.test(s)) return true;
            return false;
        }

        /**
         * Insert `text` at the caret inside a rendered ```fence```, keeping the fence
         * one block. Returns false (and changes nothing) when the caret is not inside a
         * fence's code, or the code on screen does not match the block's Markdown.
         */
        function pasteIntoCodeFence(block, text) {
            try {
                if (!block || !block.classList || !block.classList.contains('block')) return false;
                const raw = block.getAttribute('data-raw') || '';
                if (!tzFenceRaw(raw)) return false;
                const code = block.querySelector('pre code') || block.querySelector('pre');
                const sel = window.getSelection();
                if (!code || !sel || !sel.rangeCount || !sel.isCollapsed || !code.contains(sel.anchorNode)) return false;
                const lines = raw.split('\n');
                const open = lines[0];
                const closed = tzFenceRawClosed(raw);
                // Use live code.textContent: sel.deleteFromDocument() may have just removed a
                // selection inside <code> before pasteIntoCodeFence ran, making data-raw stale.
                const body = (code.textContent || '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
                const pre = document.createRange();
                pre.selectNodeContents(code);
                pre.setEnd(sel.anchorNode, sel.anchorOffset);
                const off = pre.toString().length;
                const nextBody = body.slice(0, off) + text + body.slice(off);
                const next = open + '\n' + nextBody + (closed ? '\n' + lines[lines.length - 1] : '');
                block.setAttribute('data-raw', next);
                renderBlockPreview(block, next);
                try {
                    const idx = (typeof DocumentModel !== 'undefined') ? DocumentModel.modelIndexOfEl(block) : -1;
                    if (idx >= 0) DocumentModel.setBlockRaw(idx, next);
                } catch (eSync) {}
                if (typeof focusEditorNoScroll === 'function') focusEditorNoScroll();
                const code2 = block.querySelector('pre code') || block.querySelector('pre');
                const want = off + text.length;
                const tw = document.createTreeWalker(code2 || block, NodeFilter.SHOW_TEXT);
                let n, left = want, placed = false;
                while ((n = tw.nextNode())) {
                    if (left <= n.nodeValue.length) {
                        const r = document.createRange();
                        r.setStart(n, left);
                        r.collapse(true);
                        sel.removeAllRanges();
                        sel.addRange(r);
                        placed = true;
                        break;
                    }
                    left -= n.nodeValue.length;
                }
                if (!placed && typeof setCaretAtOffset === 'function') setCaretAtOffset(block, want);
                return true;
            } catch (e) { return false; }
        }

        /**
         * Formatting the caret sat at the start of, now with nothing in it. Cutting the
         * words after a caret at the start of "**The Focus:** text" leaves an empty
         * <strong>, which saved as "****" and hid a heading's or list's marker from
         * structuralMarkerOnly.
         */
        function removeEmptyInlineMarks(block) {
            try {
                const marks = block.querySelectorAll('strong, b, em, i, del, s, strike, code, mark, u, a[href]:not([id]):not([name])');
                for (let i = marks.length - 1; i >= 0; i--) {
                    const m = marks[i];
                    if (m.closest('pre')) continue;
                    if ((m.textContent || '') === '' && !m.querySelector('img, br, input')) m.remove();
                }
            } catch (e) {}
        }

        function insertPastedPlainText(text, fromHtml, opts) {
            if (text == null || text === '') return;
            // A paste into the middle of a line keeps its own spaces: " Pasted" after a word
            // arrived as "wordPasted", because the clean-up trims every paste.
            const lead = /^[ \t]+/.exec(String(text)), trail = /[ \t]+$/.exec(String(text));
            // Plain text keeps a line break it starts or ends with, as Notepad does: "\nuno"
            // pasted after "alpha" starts a new line. The trim dropped it, and the paste ran
            // on as "alphauno" (since 2026-08-30). Not for HTML, whose markup puts breaks
            // around everything.
            const breakBefore = !fromHtml && /^[ \t]*\r?\n/.test(String(text));
            const breakAfter = !fromHtml && /\r?\n[ \t]*$/.test(String(text));
            // Every one of them, not just one: whole lines cut with the blank line after them
            // end "...\n\n", and pasting them back lost that blank line.
            const countBreaks = function (m) { return m ? (m[0].match(/\n/g) || []).length : 0; };
            const leadBreaks = breakBefore ? countBreaks(/^(?:[ \t]*\r?\n)+/.exec(String(text))) : 0;
            const trailBreaks = breakAfter ? countBreaks(/(?:\r?\n[ \t]*)+$/.exec(String(text))) : 0;
            const beforeStrip = String(text);
            text = stripClipboardLeadRepeat(text);
            // Several plain-text lines keep their edge spaces too: a cut that ended after
            // "Line " came back from a paste as "Line" joined to the rest ("Line2000"). Only
            // when the clean-up just trimmed -- not when it dropped a repeated lead block.
            const onlyTrimmed = text === beforeStrip.trim();
            if (!fromHtml && onlyTrimmed) text = beforeStrip.replace(/\r\n?/g, '\n');
            else {
                if (text && text.indexOf('\n') < 0 && !breakBefore && !breakAfter)
                    text = (lead ? lead[0] : '') + text + (trail ? trail[0] : '');
                if (text) text = '\n'.repeat(leadBreaks) + text + '\n'.repeat(trailBreaks);
            }

            if (state.mode === 'source') {
                if (!sourceEditor) return;
                if (typeof recoverCaretForPaste === 'function') recoverCaretForPaste();
                HistoryManager.beginEdit();
                try {
                    const s = sourceEditor.selectionStart;
                    const e = sourceEditor.selectionEnd;
                    sourceEditor.setRangeText(String(text), s, e, 'end');
                    resizeSourceEditor();
                    updateStats();
                    scheduleSavePreferences();
                    try { sourceEditor.focus(); } catch (eF) {}
                } finally {
                    HistoryManager.commitEdit();
                }
                return;
            }

            // A menu (or any blur) clears the selection before Paste runs. Without a caret
            // the insert below no-ops and the caret is left at the start of a line.
            if (typeof recoverCaretForPaste === 'function') recoverCaretForPaste();

            // One undo step per paste (not debounced with typing). Capture pre-paste first.
            if (!(opts && opts.skipBeginEdit)) HistoryManager.beginEdit();

            const sel = window.getSelection();
            let active = null;
            const isSingleLinePaste = String(text).indexOf('\n') < 0 && String(text).indexOf('\r') < 0;
            let singleBlockReplace = false;
            if (isSingleLinePaste && sel && !sel.isCollapsed && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
                try {
                    const r0 = sel.getRangeAt(0);
                    const sb = getAncestorBlock(r0.startContainer);
                    const eb = getAncestorBlock(r0.endContainer);
                    if (sb && eb && sb === eb && !rangeCrossesTableCells(r0)) {
                        singleBlockReplace = true;
                        active = sb;
                    }
                } catch (eSb) {}
            }
            // How much of the line is after the paste: where the caret goes when it is drawn again.
            let afterPaste = 0, picsAfterPaste = 0;
            try {
                const b0 = sel && sel.rangeCount ? getAncestorBlock(sel.getRangeAt(0).endContainer) : null;
                if (b0) {
                    const rest = document.createRange();
                    rest.selectNodeContents(b0);
                    rest.setStart(sel.getRangeAt(0).endContainer, sel.getRangeAt(0).endOffset);
                    afterPaste = rest.toString().length;
                    picsAfterPaste = rest.cloneContents().querySelectorAll('img').length;
                }
            } catch (eAp) {}
            // Words selected with a picture: the browser's own replace left a line break, saved as
            // a space, where the picture was.
            if (singleBlockReplace && active.querySelector('img') && !active.querySelector('table')) {
                const r = sel.getRangeAt(0);
                r.deleteContents();
                removeEmptyInlineMarks(active);
                const left = blockHtmlToMarkdown(active);
                active.setAttribute('data-raw', left);
                const at = DocumentModel.modelIndexOfEl(active);
                if (at >= 0) DocumentModel.setBlockRaw(at, left);
            }
            if (!singleBlockReplace && sel && !sel.isCollapsed && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
                try {
                    active = getAncestorBlock(sel.anchorNode);
                    // Across table cells the Delete key's own delete: cells are emptied and
                    // keep their columns. deleteFromDocument removed the cells, which moved
                    // the rest of the row a column left and, with several lines pasted, cut
                    // the table in two.
                    if (rangeCrossesTableCells(sel.getRangeAt(0))) document.execCommand('delete');
                    else sel.deleteFromDocument();
                    if (active) removeEmptyInlineMarks(active);
                    if (active && !editor.contains(active)) active = null;
                    if (active && active.classList && active.classList.contains('block')) {
                        try {
                            const updated = blockHtmlToMarkdown(active);
                            active.setAttribute('data-raw', updated);
                            const mid = DocumentModel.modelIndexOfEl(active);
                            if (mid >= 0) DocumentModel.setBlockRaw(mid, updated);
                        } catch (eFl) {}
                    }
                } catch(err) {}
            }
            if (!active && sel && sel.anchorNode && editor.contains(sel.anchorNode)) {
                active = getAncestorBlock(sel.anchorNode);
            }
            if (!active || !active.classList || !active.classList.contains('block')) {
                active = document.activeElement;
            }
            if (!active || !active.classList || !active.classList.contains('block')) {
                const blocks = editor.querySelectorAll('.block');
                if (blocks.length > 0) active = blocks[blocks.length - 1];
            }

            let pasteAboveTable = null;
            // A table cell holds one line. Several lines pasted into one were split into
            // blocks, which cut the table at the caret and left broken rows behind. They go
            // into the cell as one line instead, separated by spaces.
            try {
                const selC = window.getSelection();
                const anchorEl = selC && selC.anchorNode
                    ? (selC.anchorNode.nodeType === 1 ? selC.anchorNode : selC.anchorNode.parentElement) : null;
                let inCell = anchorEl && anchorEl.closest && anchorEl.closest('td, th');
                // A caret in a table but in no cell (where a cut that ran out of the table's
                // last cell leaves it): the paste belongs to the cell just before it. Left
                // there, the text went after the row's closing "|" and broke the table.
                if (!inCell && active && active.querySelector && active.querySelector('table')
                    && selC && selC.rangeCount && selC.isCollapsed && active.contains(selC.anchorNode)) {
                    const cr = selC.getRangeAt(0);
                    const cells = active.querySelectorAll('td, th');
                    let before = null;
                    for (let ci = 0; ci < cells.length; ci++) {
                        const r = document.createRange();
                        r.selectNodeContents(cells[ci]);
                        if (r.compareBoundaryPoints(Range.START_TO_START, cr) <= 0) before = cells[ci];
                    }
                    const cell = before || cells[0];
                    if (cell) {
                        const r2 = document.createRange();
                        r2.selectNodeContents(cell);
                        // In front of every cell: the start of the first one, not its end.
                        r2.collapse(!before);
                        selC.removeAllRanges();
                        selC.addRange(r2);
                        inCell = cell;
                    }
                }
                // Whole lines (the paste ends in a line break) at the very start of a table go
                // above the table, as lines. Joined into the first cell, a cut that ran from the
                // lines above into the table came back as one long line inside that cell.
                if (inCell && active && active.contains(inCell) && /\n[ \t]*$/.test(String(text))
                    && selC && selC.rangeCount && selC.isCollapsed) {
                    const lead = document.createRange();
                    lead.selectNodeContents(active);
                    lead.setEnd(selC.anchorNode, selC.anchorOffset);
                    const prevEl = active.previousElementSibling;
                    if (!lead.toString().trim().length
                        && prevEl && prevEl.classList && prevEl.classList.contains('block')) {
                        pasteAboveTable = prevEl;
                    }
                }
                if (!pasteAboveTable && inCell && active && active.contains(inCell) && /[\r\n]/.test(String(text))) {
                    text = String(text).split(/\r?\n/).map(function (l) { return l.trim(); })
                        .filter(function (l) { return l.length; }).join(' ');
                    if (!text) { HistoryManager.commitEdit(); return; }
                }
            } catch (eCell) {}

            // The pasted text as blocks, by the same split a loaded document gets. This was a
            // copy of it that had drifted: it closed a fence on any fence line, and a fence
            // straight after a table put the table after the code (2026-11-22).
            const blockTexts = String(text) === '' ? [] : splitMarkdownToBlockRaws(text);
            // A heading or list item from a web page or Word pasted after words is words there.
            try {
                const at = fromHtml && blockTexts.length && active && !active.querySelector('pre') ? getPlainOffsetsInBlock(active) : null;
                if (at && at.start > 0) blockTexts[0] = blockTexts[0].replace(/^(#{1,6}|[-*+](?: \[[ x]\])?|\d+\.|>)[ ]+/, '');
            } catch (eMid) {}
            let pasteCaretBeforeTail = '';
            let pasteCaretAfterHead = null;

            if (blockTexts.length === 0) {
                HistoryManager.commitEdit();
                return;
            }

            if (pasteAboveTable) {
                const linesAbove = blockTexts.slice();
                // The break the paste ends with ends its last line; it is not a line of its own.
                if (linesAbove.length && linesAbove[linesAbove.length - 1] === '') linesAbove.pop();
                let prevBlock = pasteAboveTable;
                if (linesAbove.length && DocumentModel.modelIndexOfEl(prevBlock) >= 0) prevBlock = createBlocksAfter(prevBlock, linesAbove);
                else for (let i = 0; i < linesAbove.length; i++) {
                    const nb = createBlock(linesAbove[i], prevBlock);
                    const nbIdx = DocumentModel.modelIndexOfEl(nb);
                    prevBlock = editor.contains(nb) ? nb : (elementForModelIndex(nbIdx) || nb);
                }
                try {
                    const tableBlock = prevBlock && prevBlock.nextElementSibling;
                    const firstCell = tableBlock && tableBlock.querySelector ? tableBlock.querySelector('th, td') : null;
                    if (firstCell) {
                        const rc = document.createRange();
                        rc.selectNodeContents(firstCell);
                        rc.collapse(true);
                        const sc = window.getSelection();
                        sc.removeAllRanges();
                        sc.addRange(rc);
                    }
                } catch (eTc) {}
                updateStats();
                updateOutline();
                scheduleSavePreferences();
                HistoryManager.commitEdit();
                return;
            }

            // Several lines pasted inside a fenced code block are code. Splitting them into
            // blocks closed the fence at the caret and left "``` line ```" behind.
            // A code block with nothing in it (its code was cut with lines above it) and a paste
            // that brings a code block: the paste takes its place, not a fence inside a fence.
            const emptied = active && active.getAttribute ? (active.getAttribute('data-raw') || '') : '';
            if (tzFenceRaw(emptied) && !emptied.split('\n').slice(1, -1).join('').trim() && blockTexts.some(t => tzFenceRaw(t))) {
                writeBlockRaw(active, '');
                setCaretAtOffset(active, 0);
            } else if (String(text).indexOf('\n') >= 0
                && pasteIntoCodeFence(active, String(text).replace(/\r\n?/g, '\n'))) {
                updateStats();
                HistoryManager.commitEdit();
                return;
            }

            if (blockTexts.length === 1 && !blockTexts[0].includes('\n')) {
                let startOff = 0;
                let endOff = 0;
                try {
                    if (typeof getPlainOffsetsInBlock === 'function' && active) {
                        const off = getPlainOffsetsInBlock(active);
                        if (off && off.start != null) {
                            startOff = off.start | 0;
                            endOff = off.end != null ? (off.end | 0) : startOff;
                        }
                    }
                } catch (eOff) {}

                // One line pasted onto an empty line is that line, as written -- as each line
                // of a longer paste already is. Going through the paths below, a task item or a
                // "* " bullet came out as its bare words (rendered, then unwrapped) and an
                // indented item as "  -   - item" (typed in, then list-formatted), so copying a
                // to-do onto a new line lost its box (2026-11-21).
                try {
                    if (active && active.classList && active.classList.contains('block')
                        && !String(active.getAttribute('data-raw') || '').trim()
                        && !String(active.textContent || '').replace(/\u00a0/g, ' ').trim()
                        && !active.querySelector('img, table, pre, hr')
                        && String(blockTexts[0]).trim()) {
                        // writeBlockRaw: the line's attributes (list indent), the model, bookmark
                        // caches -- the same write a format makes.
                        writeBlockRaw(active, String(blockTexts[0]));
                        if (typeof focusEditorNoScroll === 'function') focusEditorNoScroll();
                        placeCaretBeforeTail(active, 0);
                        updateStats();
                        updateOutline();
                        HistoryManager.commitEdit();
                        return;
                    }
                } catch (eEmpty) {}

                // A line has one marker. Text copied from the start of a list item, heading
                // or quote carries that line's marker; pasted in front of the words of a line
                // that has a marker of its own, the pasted one is dropped. Cutting the first
                // word of "- [ ] one two" and pasting it back gave "- [ ] - [ ] one two".
                try {
                    const mkRe = TZ_STARTS_WITH_MARKER_RE;
                    const lineRaw = active && active.getAttribute ? (active.getAttribute('data-raw') || '') : '';
                    if (startOff === 0 && sel && sel.isCollapsed && lineRaw.indexOf('\n') < 0
                        && mkRe.test(lineRaw) && mkRe.test(blockTexts[0])) {
                        const rest = blockTexts[0].replace(mkRe, '');
                        if (rest) { blockTexts[0] = rest; text = rest; }
                    }
                } catch (eMk) {}

                // Markdown pasted into a line keeps its own marks rather than taking the
                // caret's: a cut from inside **bold** pasted back made everything after it
                // bold (0.20.7). Handles both collapsed carets and replacing a selection in
                // the same block cleanly without resurrecting replaced words.
                try {
                    const curRaw = active && active.classList && active.classList.contains('block')
                        ? (active.getAttribute('data-raw') || '') : null;
                    let canMapLine = sel && sel.rangeCount && (sel.isCollapsed || singleBlockReplace);
                    // It works by offsets, which cannot say which side of a picture the caret is
                    // on: bold pasted after a picture went before it. Inside a mark it still has to.
                    if (canMapLine && active.querySelector('img')) {
                        const at = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
                        if (!at.closest('strong, b, em, i, del, s, strike, code, a')) canMapLine = false;
                    }
                    if (curRaw != null && canMapLine && /[*_`~\[]/.test(blockTexts[0])
                        && typeof insertMarkdownIntoLine === 'function') {
                        const next = insertMarkdownIntoLine(curRaw, startOff, blockTexts[0], endOff);
                        if (next) {
                            active.setAttribute('data-raw', next.raw);
                            renderBlockPreview(active, next.raw);
                            try {
                                const idx = DocumentModel.modelIndexOfEl(active);
                                if (idx >= 0) DocumentModel.setBlockRaw(idx, next.raw);
                            } catch (eSync) {}
                            if (typeof focusEditorNoScroll === 'function') focusEditorNoScroll();
                            // By the text after it: a pasted picture at the end has no length.
                            if (/!\[/.test(blockTexts[0]) || picsAfterPaste) placeCaretBeforeTail(active, afterPaste, picsAfterPaste);
                            else if (typeof setCaretAtOffset === 'function') setCaretAtOffset(active, startOff + next.addedLength);
                            updateStats();
                            updateOutline();
                            HistoryManager.commitEdit();
                            return;
                        }
                    }
                } catch (eMd) {}

                // Bold pasted into bold text is just bold. Left in, the block saved as
                // "**... **bold** ...**", which Markdown cannot nest, and the reader saw
                // stray asterisks.
                try {
                    let n = sel && sel.anchorNode;
                    for (; n && n !== active && n !== editor; n = n.parentNode) {
                        if (n.nodeType === 1 && (n.tagName === 'STRONG' || n.tagName === 'B')) {
                            blockTexts[0] = blockTexts[0].replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2');
                            break;
                        }
                    }
                } catch (eB) {}

                document.execCommand('insertText', false, withKeptEdgeSpaces(blockTexts[0]));
                if (active && active.classList && active.classList.contains('block')) {
                    const raw0 = blockHtmlToMarkdown(active);
                    active.setAttribute('data-raw', raw0);
                    try {
                        const idx0 = DocumentModel.modelIndexOfEl(active);
                        if (idx0 >= 0) DocumentModel.setBlockRaw(idx0, raw0);
                    } catch (eSync0) {}

                    // Render the block immediately so WYSIWYG users don't see raw markdown
                    renderBlockPreview(active, raw0);

                    // Put the caret back in front of the text that was after it. (It was worked
                    // out from the pasted text drawn on its own: "# h" pasted after a word was
                    // counted as the one letter of a heading.) renderBlockPreview just replaced the nodes the caret was in. Focusing
                    // first: a selection set while the editor is blurred draws no caret, and
                    // the next key goes nowhere (the "focus lost after pasting" report).
                    try {
                        if (typeof focusEditorNoScroll === 'function') focusEditorNoScroll();
                        if (typeof setCaretAtOffset === 'function') {
                            placeCaretBeforeTail(active, Math.min(afterPaste, visibleLengthOfBlock(active) - startOff), picsAfterPaste);
                        }
                    } catch (eCaret) {}
                }
                updateStats();
                updateOutline();
                HistoryManager.commitEdit();
                return;
            }

            // One code block or table pasted into a line is still a block of its own: the text
            // before the caret stays above it and the text after goes below, as for any paste
            // of several lines. It was glued onto the line instead, no longer started with its
            // fence, and was drawn and saved as one flat line -- "after```js let x = 1; ```",
            // its line breaks and blank lines gone (present before 0.22.1; found 2026-11-22).
            let pasteBlockTakesLine = false;
            if (blockTexts.length === 1 && blockTexts[0].indexOf('\n') >= 0
                && active && active.classList && active.classList.contains('block')) {
                let before = 0;
                try { const o = getPlainOffsetsInBlock(active); if (o && o.start != null) before = o.start | 0; } catch (eO) {}
                // Text before the caret: it stays its own line above the block. None: the block
                // takes the line, and nothing empty is left above it.
                blockTexts.unshift('');
                if (!before) pasteBlockTakesLine = true;
            }

            // List items pasted into a list item with nothing in it: a line has one marker, as
            // above. Cutting two items and pasting them back gave "- - a".
            try {
                const emptyRaw = active && active.classList && active.classList.contains('block')
                    ? normalizeBlockRaw(blockHtmlToMarkdown(active)) : '';
                if (blockTexts.length > 1 && blockTexts[0].indexOf('\n') < 0
                    && emptyRaw && structuralMarkerOnly(emptyRaw) && tzStartsWithMarker(blockTexts[0])) {
                    if (!/^\s/.test(blockTexts[0])) blockTexts[0] = /^\s*/.exec(emptyRaw)[0] + blockTexts[0];
                    writeBlockRaw(active, '');
                    setCaretAtOffset(active, 0);
                }
            } catch (eOne) {}

            // Several lines pasted inside a line split it, as in any editor: the text after the
            // caret moves to the end of the last pasted line. It used to stay where it was, so
            // a whole line pasted at the start of another ran into it ("unoalpha"), and one
            // pasted mid-line came out in the wrong order ("alunopha" / "dos").
            let cutTail = '';
            if (blockTexts.length > 1 && active && active.classList && active.classList.contains('block')) {
                cutTail = cutTextAfterCaret(active) || '';
                if (cutTail) removeEmptyInlineMarks(active);
            }

            if (active && active.classList && active.classList.contains('block')) {
                // What is left of this line, then the first pasted line. execCommand('insertText')
                // is not used here: during a real paste it inserts at whatever selection survived
                // the tail cut, which is often not this block, so the first line landed at the
                // end of the document and the caret sat in the middle of the paste.
                let headMd = '';
                try {
                    headMd = blockHtmlToMarkdown(active);
                } catch (eH) {
                    try { headMd = active.innerText || ''; } catch (eI) { headMd = ''; }
                }
                // The caret at the start of a heading, quote, or list item is in front of
                // the words. The marker is not text before the caret. Left on the head, a
                // paste there becomes "## AAA" and the original line loses its marker.
                let markerMoved = false;
                if (cutTail && structuralMarkerOnly(headMd)) {
                    // Unless the last pasted line brings a marker of its own: then the words
                    // join it and this line's marker is dropped. A cut that ended inside a
                    // list item, pasted straight back, gave "- [x] one - [x] two" -- the
                    // second marker as words.
                    let lastHasMarker = false;
                    try {
                        const lp = String(blockTexts[blockTexts.length - 1] || '');
                        lastHasMarker = !(tzFenceRaw(lp) || /^\s*\|/.test(lp))
                            && tzStartsWithMarker(lp);
                    } catch (eLm) {}
                    const lastPasted = String(blockTexts[blockTexts.length - 1] || '');
                    if (lastHasMarker) {
                        headMd = '';
                    } else if (!lastPasted.trim()) {
                        // Whole lines (the paste ends in a line break) go above this line as
                        // they are, and the line stays whole below them.
                        cutTail = headMd + cutTail;
                        markerMoved = true;
                        headMd = '';
                    } else if (parseListLine(headMd) || /^\s*>\s*$/.test(headMd)) {
                        // In a list item or a quote line the pasted lines are items of the
                        // same kind, as in Word: "- |item" + A,B is "- A" / "- Bitem". The
                        // marker stays with the first pasted line (headMd) and
                        // markersForPastedLines gives the others theirs. It used to move down
                        // as words: "A" / "B- item".
                    } else {
                        // A heading: the pasted lines go above as plain lines and the last one
                        // joins the heading's words -- "A" / "## BHead", not "A" / "B## Head".
                        blockTexts[blockTexts.length - 1] = headMd + lastPasted;
                        headMd = '';
                    }
                }
                // The list or quote marker this line has, for the pasted lines after the first.
                const pasteLineMarker = (function () {
                    try {
                        if (blockTexts.length < 2) return null;
                        const lp = parseListLine(headMd);
                        if (lp) {
                            const atItemStart = !String(lp.body || '').trim();
                            const itemMarker = function (k, last) {
                                return formatListLine(Object.assign({}, lp, {
                                    body: '',
                                    // The tick travels with the words it was on: all of them
                                    // when the caret was in front of them. Split mid-item, the
                                    // second half is a new item, unticked, as Enter makes it.
                                    checked: (last && atItemStart) ? !!lp.checked : false,
                                    num: lp.kind === 'ol' ? (lp.num || 1) + k : lp.num
                                }));
                            };
                            // The first pasted line is a new item: not ticked.
                            if (lp.kind === 'task' && lp.checked && !String(lp.body || '').trim() && cutTail) {
                                headMd = formatListLine(Object.assign({}, lp, { body: '', checked: false }));
                            }
                            return { at: itemMarker, ordered: lp.kind === 'ol' };
                        }
                        const q = /^(\s*>\s?)/.exec(headMd);
                        if (q && !/^\s*>\s*\[!/.test(headMd)) return { at: function () { return /\s$/.test(q[1]) ? q[1] : q[1] + ' '; }, ordered: false };
                    } catch (ePm) {}
                    return null;
                })();
                if (cutTail) {
                    const last = blockTexts.length - 1;
                    if (tzFenceRaw(blockTexts[last]) || /^\s*\|/.test(blockTexts[last])) blockTexts.push(cutTail);
                    else {
                        // A marker carried onto the end of a pasted line is text there, not
                        // a marker ("B## Head"). Rendered on its own it shows no "## ", so
                        // counting back from the end put the caret after "## ", not after B.
                        if (markerMoved) pasteCaretAfterHead = blockTexts[last];
                        // Marks either side of the join merge ("*ita*" + "*lic*" is "*italic*").
                        blockTexts[last] = markerMoved ? blockTexts[last] + cutTail
                            : (typeof concatMarkdown === 'function' ? concatMarkdown(blockTexts[last], cutTail) : blockTexts[last] + cutTail);
                    }
                    pasteCaretBeforeTail = cutTail;
                }
                if (pasteLineMarker && !markerMoved) {
                    const mkRe = /^[ \t]*(#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]?\]\s+)?|\d+\.\s+|```|~~~|\|)/;
                    for (let k = 1; k < blockTexts.length; k++) {
                        const line = String(blockTexts[k] || '');
                        // A blank line ends the list, as Enter twice does: cutting from an item to
                        // the lines under the list and pasting it back made items of them.
                        if (!line.trim() && (k < blockTexts.length - 1 || !cutTail)) break;
                        if (!line.trim() || line.indexOf('\n') >= 0 || mkRe.test(line)) continue;
                        blockTexts[k] = pasteLineMarker.at(k, k === blockTexts.length - 1 && !!cutTail) + line;
                    }
                }
                let joined = typeof concatMarkdown === 'function'
                    ? concatMarkdown(String(headMd || ''), blockTexts[0]) : String(headMd || '') + blockTexts[0];
                // A pasted code block or table with nothing before it on the line takes the line
                // (above): no empty line is left over it.
                let firstNew = 1;
                if (pasteBlockTakesLine && !String(joined).trim() && blockTexts.length > 1) {
                    joined = blockTexts[1];
                    firstNew = 2;
                }
                active.setAttribute('data-raw', joined);
                renderBlockPreview(active, joined);
                try {
                    const idx = (typeof DocumentModel !== 'undefined') ? DocumentModel.modelIndexOfEl(active) : -1;
                    if (idx >= 0) DocumentModel.setBlockRaw(idx, joined);
                } catch (eSync) {}

                // Under virtualisation createBlock remounts the window, which replaces
                // every mounted element -- including the one it just handed back. Chaining
                // off that detached node left the caret nowhere, so _captureCaret fell back
                // to "first block in the mounted window" and undo stored *that* as the edit
                // site, jumping hundreds of rows away. The model index survives a remount;
                // the element does not, so re-find it each time.
                let currentBlock = active;
                let lastIdx = -1;
                const activeIdx = DocumentModel.modelIndexOfEl(active);
                if (activeIdx >= 0 && blockTexts.length > firstNew) {
                    lastIdx = activeIdx + blockTexts.length - firstNew;
                    currentBlock = createBlocksAfter(active, blockTexts.slice(firstNew));
                } else for (let i = firstNew; i < blockTexts.length; i++) {
                    const newBlock = createBlock(blockTexts[i], currentBlock);
                    lastIdx = DocumentModel.modelIndexOfEl(newBlock);
                    currentBlock = editor.contains(newBlock)
                        ? newBlock
                        : (elementForModelIndex(lastIdx) || newBlock);
                }
                if (lastIdx >= 0 && (!currentBlock || !editor.contains(currentBlock))) {
                    currentBlock = ensureModelBlockVisible(lastIdx, { topPad: 48 })
                        || elementForModelIndex(lastIdx);
                }
                if (pasteLineMarker && pasteLineMarker.ordered && !markerMoved && currentBlock && editor.contains(currentBlock)) {
                    try { renumberOrderedListAfter(currentBlock); } catch (eNum) {}
                }
                if (currentBlock && editor.contains(currentBlock)) {
                    // The caret goes where the paste ended: before the line's moved tail.
                    let tailLen = 0, tailPics = 0;
                    if (pasteCaretBeforeTail) {
                        try {
                            const t = document.createElement('div');
                            renderBlockPreview(t, pasteCaretBeforeTail);
                            tailLen = (t.innerText || '').length;
                            tailPics = t.querySelectorAll('img').length;
                        } catch (eT) {}
                    }
                    if (pasteCaretAfterHead != null) {
                        let headLen = 0;
                        try {
                            const h = document.createElement('div');
                            renderBlockPreview(h, pasteCaretAfterHead);
                            headLen = (h.innerText || '').length;
                        } catch (eHd) {}
                        focusBlock(currentBlock, headLen);
                    } else
                    focusBlock(currentBlock);
                    placeCaretBeforeTail(currentBlock, tailLen, tailPics);
                }
            } else {
                for (let i = 0; i < blockTexts.length; i++) {
                    createBlock(blockTexts[i]);
                }
            }
            updateStats();
            updateOutline();
            scheduleSavePreferences();
            HistoryManager.commitEdit();
        }

        // Images whose bytes the host has handed back, keyed by the authored relative path.
        const _tzImageData = {};

        /**
         * An image failed to load from the mapped document folder. Ask the host for the
         * file's bytes and swap them in as a data: URI. This is the reliable path: no
         * virtual host, no cross-origin rules, no dependence on where the file lives.
         */
        function tzImageFallback(img) {
            try {
                if (!img || img.getAttribute('data-fallback') === 'done') return;
                img.setAttribute('data-fallback', 'done');
                const rel = img.getAttribute('data-src');
                if (!rel) return;
                if (_tzImageData[rel]) { img.src = _tzImageData[rel]; return; }
                // Already asked by tzRequestPendingImages, or the host has said there is no
                // such picture: asking again only repeats the question.
                if (_tzImageAsked[rel] || _tzImageMissing[rel]) return;
                _tzImageAsked[rel] = true;
                postMsg('image_data_req:' + rel);
            } catch (e) {}
        }

        // Paths the host has answered "no such picture" for (image_missing:). Not asked for
        // again until the next document load -- the picture may have been added by then.
        // Without this a missing picture was requested twice per render: once up front and
        // once more by the rescan, which could not tell "missing" from "reply lost".
        const _tzImageMissing = {};

        /** The host could not serve rel: stop waiting for it and stop asking. */
        function tzImageMissing(rel) {
            if (!rel) return;
            _tzImageMissing[rel] = true;
            delete _tzImageAsked[rel];
            try {
                const all = document.querySelectorAll('img[data-pending]');
                for (let i = 0; i < all.length; i++) {
                    if (all[i].getAttribute('data-src') === rel) all[i].removeAttribute('data-pending');
                }
            } catch (e) {}
        }

        /** A new document: anything it lacks gets one fresh request. */
        function tzForgetMissingImages() {
            try { for (const k in _tzImageMissing) delete _tzImageMissing[k]; } catch (e) {}
        }

        /** Apply bytes the host returned to every image referencing that path. */
        function tzApplyImageData(rel, dataUri) {
            if (!rel || !dataUri) return;
            _tzImageData[rel] = dataUri;
            try {
                const all = document.querySelectorAll('#editor img');
                for (let i = 0; i < all.length; i++) {
                    if (all[i].getAttribute('data-src') === rel) {
                        all[i].src = dataUri;
                        all[i].removeAttribute('data-pending');
                        delete _tzImageAsked[rel];
                    }
                }
            } catch (e) {}
        }

        // Requests currently in flight. Entries are cleared when the bytes arrive (or the
        // request times out), so a path is never permanently marked "asked" — that left an
        // image stuck as a placeholder forever if a reply was ever missed.
        const _tzImageAsked = {};

        /** Re-scan shortly after a load, in case a reply was missed or arrived early. */
        function tzScheduleImageRescan() {
            setTimeout(function () {
                try {
                    const stuck = editor ? editor.querySelectorAll('img[data-pending]') : [];
                    for (let i = 0; i < stuck.length; i++) {
                        const rel = stuck[i].getAttribute('data-src');
                        if (rel) delete _tzImageAsked[rel];   // allow a retry
                    }
                    if (stuck.length) tzRequestPendingImages(editor);
                } catch (e) {}
            }, 400);
        }

        /**
         * Ask the host for any relative image we have not fetched yet. Called right after
         * a render rather than waiting for an onerror: the docfolder request hangs instead
         * of failing, so error-driven loading cost ~5 seconds per image.
         */
        function tzRequestPendingImages(root) {
            try {
                const scope = root && root.querySelectorAll ? root : editor;
                if (!scope) return;
                const pending = scope.querySelectorAll('img[data-pending]');
                for (let i = 0; i < pending.length; i++) {
                    const rel = pending[i].getAttribute('data-src');
                    if (!rel) continue;
                    if (_tzImageData[rel]) {
                        pending[i].src = _tzImageData[rel];
                        pending[i].removeAttribute('data-pending');
                        continue;
                    }
                    if (_tzImageMissing[rel]) { pending[i].removeAttribute('data-pending'); continue; }
                    if (_tzImageAsked[rel]) continue;
                    _tzImageAsked[rel] = true;
                    postMsg('image_data_req:' + rel);
                }
            } catch (e) {}
        }

        /** Hand a pasted/dropped image to the host, which stores it beside the document. */
        function sendImageToHost(file) {
            if (!file) return false;
            try {
                const reader = new FileReader();
                reader.onload = function () {
                    const res = String(reader.result || '');
                    const comma = res.indexOf(',');
                    if (comma < 0) return;
                    const b64 = res.slice(comma + 1);
                    let ext = (file.type || 'image/png').split('/')[1] || 'png';
                    ext = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
                    if (ext === 'jpeg') ext = 'jpg';
                    postMsg('image_paste:' + ext + ':' + b64);
                };
                reader.readAsDataURL(file);
                return true;
            } catch (e) { return false; }
        }

        /** First image on the clipboard/drop payload, or null. */
        function firstImageFile(dataTransfer) {
            if (!dataTransfer) return null;
            const items = dataTransfer.items;
            if (items) {
                for (let i = 0; i < items.length; i++) {
                    if (items[i].kind === 'file' && /^image\//.test(items[i].type || '')) {
                        const f = items[i].getAsFile();
                        if (f) return f;
                    }
                }
            }
            const files = dataTransfer.files;
            if (files) {
                for (let i = 0; i < files.length; i++) {
                    if (/^image\//.test(files[i].type || '')) return files[i];
                }
            }
            return null;
        }

        editor.addEventListener('paste', (e) => {
            if (state.mode === 'source') return;
            const dt = e.clipboardData || window.clipboardData;

            // Image on the clipboard wins over any text flavour (screenshots carry both)
            const img = firstImageFile(dt);
            if (img) {
                e.preventDefault();
                sendImageToHost(img);
                return;
            }

            e.preventDefault();
            pasteLikeCtrlV(dt ? dt.getData('text/html') : '', dt ? dt.getData('text/plain') : '');
        });

        function htmlToMarkdownForPaste(html, plain) {
            let text = htmlToMarkdown(html);
            if (!text || text.indexOf('\n') !== -1) return text;
            const pStr = plain != null ? String(plain) : '';
            if (pStr && !/[\r\n]/.test(pStr)) {
                const lm = /^[ \t\u00a0]+/.exec(pStr);
                const tm = /[ \t\u00a0]+$/.exec(pStr);
                if (lm && !/^[ \t\u00a0]/.test(text)) text = lm[0].replace(/\u00a0/g, ' ') + text;
                if (tm && !/[ \t\u00a0]$/.test(text)) text = text + tm[0].replace(/\u00a0/g, ' ');
            } else if (!pStr) {
                const sf = /<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/i.exec(html);
                const frag = (sf ? sf[1] : String(html).replace(/<\/?(?:html|body)[^>]*>/gi, ''))
                    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ');
                if (/^[ \t\u00a0]+/.test(frag) && !/^[ \t\u00a0]/.test(text)) text = ' ' + text;
                if (/[ \t\u00a0]+$/.test(frag) && !/[ \t\u00a0]$/.test(text)) text = text + ' ';
            }
            return text;
        }

        /**
         * Paste, as Ctrl+V does it: formatted text from a web page or Word becomes its
         * Markdown, anything else goes in as plain text. The paste event and the menus'
         * Paste (the host's paste_rich:) both come here, so the two cannot differ -- they did:
         * the menu read only the plain text and dropped the bold and links Ctrl+V kept.
         * plainOnly is Paste as Plain Text. Works in Source too (insertPastedPlainText).
         */
        function pasteLikeCtrlV(html, plain, plainOnly) {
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
            if (uiInput && !uiInput.readOnly && !uiInput.disabled) {
                const uiText = plain != null && String(plain) !== ''
                    ? String(plain)
                    : (html ? String(htmlToMarkdown(html) || '') : '');
                if (!uiText) return;
                try { uiInput.focus(); } catch (eF) {}
                const s = uiInput.selectionStart | 0;
                const e = uiInput.selectionEnd | 0;
                uiInput.setRangeText(uiText, s, e, 'end');
                uiInput.dispatchEvent(new Event('input', { bubbles: true }));
                return;
            }
            // Try HTML first for external rich content (browser pages, Word, etc.)
            // Skip if it's TypoZen's own copy (marked with data-source="typozen") or code/data files
            const allowMarkdown = typeof takesMarkdownFormatting !== 'function' || takesMarkdownFormatting();
            let text = '';
            let fromHtml = false;
            if (!plainOnly && allowMarkdown && html && html.indexOf('data-source="typozen"') === -1) {
                text = htmlToMarkdownForPaste(html, plain);
                fromHtml = !!text;
            }
            if (!text) text = plain || '';
            if (!text) return;
            if (state.mode === 'source') { insertPastedPlainText(text, fromHtml); return; }

            // A paste over a selected picture does nothing (selectionHoldsPicture).
            try { if (typeof selectionHoldsPicture === 'function' && selectionHoldsPicture()) return; } catch (eKp) {}
            // Pasting over a selection that spans lines: collapse it ourselves first, or
            // the insert lands in a leftover block and the lines never rejoin.
            // Keep the delete + insert in a single undo step.
            HistoryManager.beginEdit();
            // Select All, then paste: the paste is the document. The whole-editor range is not
            // a cross-line selection removeCrossBlockSelection takes apart, so the paste did
            // nothing at all, in every document and every version tried back to 0.19.0
            // (2026-11-22). Empty the document (not an undo step of its own: beginEdit above
            // holds the file as it was), then paste into its one empty line.
            try {
                const s0 = window.getSelection();
                if (s0 && s0.rangeCount && !s0.isCollapsed && selectionIsWholeEditor(s0.getRangeAt(0))) {
                    const wasRestoring = HistoryManager.isRestoring;
                    HistoryManager.isRestoring = true;
                    try { loadMarkdownContent('', { stickyLine: 1 }); } finally { HistoryManager.isRestoring = wasRestoring; }
                    try { clearMultiBlockSelFreeze(); } catch (eCl) {}
                    const only = editor.querySelector('.block');
                    try { focusEditorNoScroll(); } catch (eFo) {}
                    if (only) setCaretAtOffset(only, 0);
                    insertPastedPlainText(text, fromHtml, { skipBeginEdit: true });
                    revealCaretAfterPaste();
                    return;
                }
            } catch (eWhole) {}
            const over = removeCrossBlockSelection({ skipHistory: true });
            if (over) {
                try { if (!placeCaretAtCut(over)) throw new Error('not placed'); }
                catch (err) {
                    try {
                        const r = document.createRange();
                        r.selectNodeContents(over.block);
                        r.collapse(false);
                        const s = window.getSelection();
                        s.removeAllRanges();
                        s.addRange(r);
                    } catch (err2) {}
                }
            }
            insertPastedPlainText(text, fromHtml, { skipBeginEdit: true });
            revealCaretAfterPaste();
        }
        // The caret ends after the pasted text; show it, as every editor does. In pages a long
        // paste left the view on the old page with the caret pages on (2026-11-26). After the
        // layout has settled: the pages are rebuilt over a frame or two.
        function revealCaretAfterPaste() {
            if (state.mode === 'source') return;
            const show = function () {
                try {
                    const s = window.getSelection();
                    const b = s && s.anchorNode && editor.contains(s.anchorNode) ? getAncestorBlock(s.anchorNode) : null;
                    if (b) ensureCaretVisible(b);
                } catch (e) {}
            };
            requestAnimationFrame(function () { requestAnimationFrame(show); });
            setTimeout(show, 250);
        }
        window.pasteLikeCtrlV = pasteLikeCtrlV;

        // Drag & drop an image file straight into the document
        editor.addEventListener('dragover', (e) => {
            if (state.mode === 'source') return;
            if (firstImageFile(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
        });
        editor.addEventListener('drop', (e) => {
            if (state.mode === 'source') return;
            const img = firstImageFile(e.dataTransfer);
            if (!img) return;
            e.preventDefault();
            sendImageToHost(img);
        });
        sourceEditor.addEventListener('dragover', (e) => {
            if (state.mode !== 'source') return;
            if (firstImageFile(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
        });
        sourceEditor.addEventListener('drop', (e) => {
            if (state.mode !== 'source') return;
            const img = firstImageFile(e.dataTransfer);
            if (!img) return;
            e.preventDefault();
            sendImageToHost(img);
        });

        // Files dropped anywhere on the page open as tabs, as dropping a file on an editor
        // does everywhere else. Before this a dropped .md or .epub did nothing: only images
        // were handled, and the navigation guard cancelled the browser's own file load.
        // The page cannot see a dropped file's path, so the files themselves go to the
        // host, which gets their paths from WebView2. The one exception is images dropped
        // into a document that can take them: the handlers above insert those, as before.
        window.addEventListener('dragover', (e) => {
            const types = e.dataTransfer && e.dataTransfer.types;
            if (types && Array.prototype.indexOf.call(types, 'Files') >= 0) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
            }
        }, true);
        window.addEventListener('drop', (e) => {
            const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
            if (!files.length) return;
            const allImages = files.every(f => /^image\//i.test(f.type || ''));
            const t = e.target;
            const inText = t && (isSourceNode(t) || (editor && editor.contains(t)));
            const editable = state.mode === 'source'
                ? !!(sourceEditor && !sourceEditor.readOnly)
                : !!(editor && editor.isContentEditable);
            if (allImages && inText && editable) return;
            e.preventDefault();
            e.stopPropagation();
            try { window.chrome.webview.postMessageWithAdditionalObjects('host_open_dropped', files); }
            catch (err) { }
        }, true);

        /**
         * Tab outside a list or table: type a tab at the caret, replacing a selection
         * within one paragraph, as Notepad does. Shift+Tab removes a tab just before the
         * caret. A selection across paragraphs is left alone rather than deleted.
         * The preview shows the tab at its width (parseInline, .tz-tab).
         */
        function typeTabAtCaret(outdent) {
            if (!editor || !editor.isContentEditable || state.mode === 'source') return false;
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount || !sel.anchorNode || !editor.contains(sel.anchorNode)) return false;
            const a = getAncestorBlock(sel.anchorNode);
            if (!a || a !== getAncestorBlock(sel.focusNode)) return false;
            // With a picture selected, Tab does nothing, as typing does (selectionHoldsPicture).
            if (typeof selectionHoldsPicture === 'function' && selectionHoldsPicture()) return false;
            if (outdent) {
                if (!sel.isCollapsed) return false;
                const n = sel.anchorNode, o = sel.anchorOffset;
                if (n.nodeType !== 3 || o < 1 || n.nodeValue.charAt(o - 1) !== '\t') return false;
                const r = document.createRange();
                r.setStart(n, o - 1);
                r.setEnd(n, o);
                sel.removeAllRanges();
                sel.addRange(r);
                return document.execCommand('delete');
            }
            return document.execCommand('insertText', false, '\t');
        }

        /**
         * Overwrite mode (Insert key). Typing replaces the character after the caret
         * instead of pushing it along; never the end of a line, so text cannot run into
         * the next one. Preview: onEditorOverwriteKey below. Source: the inputHandler in
         * 01a-source.js. Both read window.tzOverwrite.
         */
        window.tzOverwrite = false;
        function tzSetOverwrite(on) {
            window.tzOverwrite = !!on;
            try { document.body.classList.toggle('tz-overwrite', window.tzOverwrite); } catch (e) {}
        }

        /**
         * Is a picture (or other embed) selected? A clicked picture is a selection, and
         * typing over it first deleted it, then (0.11.4) put the letters after it -- on the
         * picture's own Markdown line, easy to miss under a large picture, while the tab went
         * "Unsaved" for no visible change (Ed, 2026-09-30). One rule now: with a picture
         * selected, typing, Space, Tab and paste do nothing. Delete, Backspace and Cut remove
         * it (deliberately); Enter adds a line after it.
         */
        function selectionHoldsPicture() {
            try {
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed || !sel.rangeCount || !editor.contains(sel.anchorNode)) return false;
                const inSel = sel.getRangeAt(0).cloneContents();
                // Exclude decorative UI icons (e.g. callout alert icons) so selecting across a callout doesn't block typing/paste.
                if (!(inSel.querySelector && inSel.querySelector('img, svg:not(.tz-alert-icon):not([aria-hidden="true"]), video, audio, iframe, object, embed'))) return false;
                // A selected picture is the picture alone. A selection that also holds text --
                // lines either side of a picture, Select All -- is replaced like any other:
                // paste over it did nothing at all (2026-11-22), while typing over it worked.
                return !String(sel.toString() || '').replace(/[\s ​﻿]/g, '');
            } catch (e) {}
            return false;
        }
        window.selectionHoldsPicture = selectionHoldsPicture;

        if (typeof editor !== 'undefined' && editor) {
            editor.addEventListener('keydown', function onEditorKeepPicture(e) {
                if (state.mode === 'source') return;
                if (e.ctrlKey || e.metaKey || e.altKey || !e.key || e.key.length !== 1) return;
                if (!selectionHoldsPicture()) return;
                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            }, true);
            // IME and other input that bypasses keydown: the same rule at beforeinput.
            editor.addEventListener('beforeinput', function onEditorKeepPictureInput(e) {
                if (state.mode === 'source') return;
                if (e.inputType !== 'insertText' && e.inputType !== 'insertCompositionText'
                    && e.inputType !== 'insertReplacementText') return;
                if (selectionHoldsPicture()) e.preventDefault();
            }, true);
            // The browser's spelling menu replaces the marker it stored, not the word
            // on screen. In this editor that marker covered the paragraphs after the
            // line, and accepting a suggestion deleted them (Ed, 2026-10-05). The
            // selection popover replaces a word itself. The document does not ask
            // the browser to check spelling.
            editor.addEventListener('beforeinput', function onEditorRejectBrowserSpell(e) {
                if (state.mode === 'source') return;
                if (!e || e.inputType !== 'insertReplacementText') return;
                e.preventDefault();
            }, true);
            editor.addEventListener('keydown', function onEditorOverwriteKey(e) {
                if (!window.tzOverwrite || state.mode === 'source') return;
                if (window.isComposing || e.isComposing || e.keyCode === 229) return;
                if (e.ctrlKey || e.metaKey || e.altKey || !e.key || e.key.length !== 1) return;
                const sel = window.getSelection();
                if (!sel || !sel.rangeCount || !sel.isCollapsed || !sel.anchorNode
                    || !editor.contains(sel.anchorNode)) return;
                const block = getAncestorBlock(sel.anchorNode);
                if (!block || isCaretAtEndOfBlock(block)) return;
                // Select the next character; the browser's own insert then replaces it.
                sel.modify('extend', 'forward', 'character');
                if (getAncestorBlock(sel.focusNode) !== block || /\n/.test(sel.toString())) {
                    sel.collapseToStart();
                }
            }, true);
        }

        // Alt reveals hidden chrome. The page is the ONLY component that sees this key
        // while the editor has focus: the WebView's HWND belongs to the browser process,
        // so it never reaches the host's message loop or WPF's KeyDown.
        window.addEventListener('keyup', (e) => {
            if (e.key === 'Alt' || e.key === 'AltGraph' || e.keyCode === 18) postMsg('alt_cues:0');
        }, true);
        // Switching away with Alt held (Alt+Tab) never sends the keyup here.
        window.addEventListener('blur', () => { postMsg('alt_cues:0'); });
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Alt' || e.keyCode === 18) {
                postMsg('reveal_chrome');
                // Underline the menus' access keys while Alt is held (the host turns them off
                // on keyup, below). Not AltGr: that is Ctrl+Alt, typing an accented letter.
                if (e.key === 'Alt' && !e.ctrlKey && !e.repeat) postMsg('alt_cues:1');
                return;
            }
            // Alt+F / Alt+E / ... must open the matching menu. WPF drew the underlines
            // but never sees the key while the editor has focus, so forward it. AltGr
            // sets ctrlKey too and is excluded, or accented input would trigger menus.
            if (e.altKey && !e.ctrlKey && !e.metaKey && e.key && e.key.length === 1 && /[a-zA-Z]/.test(e.key)) {
                // Snapshot the caret before the host menu takes focus. Blur clears the
                // selection, and by then there is nothing left to remember.
                if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                // Alt+S is the search sidebar, handled here. It must be claimed before the
                // menu_access forward below, or the host would hunt for a top-level menu
                // with S as its access key. No menu uses S (they are F/E/O/V/H).
                if (e.key.toLowerCase() === 's') {
                    handleCommand('toggle_search_sidebar');
                    e.preventDefault();
                    return;
                }
                postMsg('menu_access:' + e.key.toLowerCase());
                e.preventDefault();
            }
            // Alt+\ toggles the sidebar (show/hide without changing tab or clearing search).
            // Backslash is not [a-zA-Z] so it needs its own check.
            if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === '\\' || e.key === '|')) {
                handleCommand('toggle_sidebar');
                e.preventDefault();
                return;
            }
        }, true);

        window.addEventListener('keydown', (e) => {
            if (window.isComposing || e.isComposing || e.keyCode === 229) return;
            // Ctrl+S / Ctrl+Shift+S: the host's Save and Save As. The host never sees the key
            // while the page has focus, so the shortcut did nothing while typing.
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key && e.key.toLowerCase() === 's') {
                e.preventDefault();
                e.stopPropagation();
                postMsg(e.shiftKey ? 'save_as_shortcut' : 'save_shortcut');
                return;
            }
            // The rest of the File and View shortcuts, for the same reason: New, Open, Print
            // and Fullscreen belong to the host; the Debug HUD is the page's own.
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key) {
                const k = e.key.toLowerCase();
                const hostKey = !e.shiftKey && (k === 'n' ? 'new' : k === 'o' ? 'open' : k === 'p' ? 'print' : k === 'l' ? 'library' : null);
                if (hostKey) { e.preventDefault(); e.stopPropagation(); postMsg('shortcut:' + hostKey); return; }
                if (e.shiftKey && k === 'd') {
                    e.preventDefault(); e.stopPropagation();
                    if (typeof window.toggleDebugHUD === 'function') window.toggleDebugHUD();
                    return;
                }
            }
            if ((e.key === 'F11' || e.key === 'F12') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
                e.preventDefault();
                if (!e.repeat) postMsg(e.key === 'F11' ? 'shortcut:fullscreen' : 'shortcut:zen');
                return;
            }
            // Do not handle editor shortcuts while typing in Find
            if (isFindBarOpen()) {
                const t = e.target;
                if (t && (t.id === 'findInput' || (t.closest && t.closest('#findBar')))) return;
            }
            // Insert switches between inserting and overwriting, as in Notepad. One mode
            // for both views; the caret turns into a block while overwriting.
            if (e.key === 'Insert' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
                const a = document.activeElement;
                if (editor && a && (a === editor || editor.contains(a) || isSourceNode(a))) {
                    e.preventDefault();
                    tzSetOverwrite(!window.tzOverwrite);
                    return;
                }
            }
            // Tab: nested list indent (safe reload path only, never multi writeBlockRaw);
            // otherwise a tab character (typeTabAtCaret).
            if (e.key === 'Tab' && state.mode !== 'source' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                if (editor && (document.activeElement === editor || editor.contains(document.activeElement) || editor.contains(e.target))) {
                    const delta = e.shiftKey ? -1 : 1;
                    if (applyListIndentToSelection(delta)) {
                        e.preventDefault();
                        e.stopPropagation();
                        return;
                    }
                    // Anywhere else Tab types a tab, as in Notepad; Shift+Tab removes one
                    // just before the caret. It used to do nothing at all here (Ed,
                    // 2026-09-30: "tab doesn't work"). preventDefault either way, so focus
                    // stays in the editor.
                    if (document.activeElement === editor || editor.contains(document.activeElement)) {
                        e.preventDefault();
                        try { typeTabAtCaret(e.shiftKey); } catch (eTab) {}
                        return;
                    }
                }
            }
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a') {
                if (state.mode === 'source') return; // textarea already selects all
                if (document.activeElement === editor || (editor && editor.contains(document.activeElement))) {
                    e.preventDefault();
                    selectAllDocument();
                    return;
                }
            }
            // Ctrl+Z / Ctrl+Y: run HistoryManager here. Host may also send cmd:undo when
            // focus is outside WebView; HistoryManager._navCoalesceMs collapses doubles.
            // (Host-only was completely broken when preprocess did not see the key.)
            // On a PDF, PDF.js's annotation editor has these keys (10-pdf.js); the hidden
            // document behind it has nothing to undo.
            if (window.tzPdfActive && (e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) return;
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                e.stopPropagation();
                if (typeof HistoryManager !== 'undefined') {
                    if (e.shiftKey) HistoryManager.redo();
                    else HistoryManager.undo();
                }
                return;
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
                e.preventDefault();
                e.stopPropagation();
                if (typeof HistoryManager !== 'undefined') HistoryManager.redo();
                return;
            }
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
                e.preventDefault();
                applyFormatting('bold');
            }
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
                e.preventDefault();
                applyFormatting('italic');
            }
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                applyFormatting('link');
            }
            else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'x') {
                e.preventDefault();
                applyFormatting('strike');
            }
            // Ctrl+Shift+V: Paste as Plain Text. The host reads the clipboard's text and sends
            // it back (paste_text:), the same route as the menu item.
            else if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === 'KeyV'
                && typeof formattingMayEdit === 'function' && formattingMayEdit()) {
                e.preventDefault();
                postMsg('paste_plain');
            }
            // Ctrl+1..6: headings (the host's key filter sends the same; whichever sees the
            // key first swallows it, as for Ctrl+B). By key position, so it is the digit row
            // on every layout; never with Alt, which with Ctrl is AltGr.
            else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && /^Digit[1-6]$/.test(e.code || '')) {
                e.preventDefault();
                applyFormatting('h' + e.code.slice(5));
            }
            // Zoom: host owns WebView2.ZoomFactor — page only requests (reliable when editor focused)
            else if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd')) {
                e.preventDefault();
                e.stopPropagation();
                postMsg('zoom:in');
            }
            else if ((e.ctrlKey || e.metaKey) && (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract')) {
                e.preventDefault();
                e.stopPropagation();
                postMsg('zoom:out');
            }
            else if ((e.ctrlKey || e.metaKey) && (e.key === '0' || e.code === 'Numpad0')) {
                e.preventDefault();
                e.stopPropagation();
                postMsg('zoom:reset');
            }
            // Tabs: host owns DocTab list
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w') {
                e.preventDefault();
                e.stopPropagation();
                postMsg('tab:close');
            }
            else if ((e.ctrlKey || e.metaKey) && e.key === 'Tab') {
                e.preventDefault();
                e.stopPropagation();
                postMsg(e.shiftKey ? 'tab:prev' : 'tab:next');
            }
        });

        // Ctrl+wheel: ask host to step ZoomFactor (preventDefault stops any leftover browser zoom)
        let lastPageScrollTime = 0;
        let currentTwoColPage = 0;
        /** Over something with its own scrollbar, where the wheel must not turn the page. */
        window.tzKeepsOwnWheel = function (el) {
            return !!(el && el.closest
                && el.closest('#sidebar, .tz-help-overlay, #tableModal, #selPop, #tz-print'));
        };
        window.addEventListener('wheel', function (e) {
            // A PDF on screen handles its own wheel (10-pdf.js). The editor behind it can be
            // left in Pages mode by a book, and then this handler cancelled every wheel on
            // the page -- the PDF would not scroll at all.
            if (window.tzPdfActive) return;
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                if (e.deltaY < 0) postMsg('zoom:in');
                else if (e.deltaY > 0) postMsg('zoom:out');
                return;
            }
            if (state.pageAdvance) {
                // Anything with its own scrollbar keeps its own wheel.
                //
                // This is capture-phase and calls preventDefault, so in Pages mode it ate
                // every wheel event on the window and turned the page instead. The sidebar
                // was already excused; the modals were not, so About and Syntax & Shortcuts
                // could not be scrolled with the wheel at all -- the page turned behind
                // them instead. Reported as "I cannot wheel scroll the About window", and
                // it looks like a focus problem from the outside, which is what makes it
                // annoying to place.
                // Print Layout (#tz-print) is a scrolling column of sheets over the Reader:
                // it had the same fault, and could only be moved by its scrollbar or keys.
                if (window.tzKeepsOwnWheel(e.target)) return;
                
                e.preventDefault();
                let now = Date.now();
                if (now - lastPageScrollTime < 150) return; // debounce quick spins
                lastPageScrollTime = now;
                
                // One page per gesture, to an absolute offset from the page map. The old
                // path scrolled by a fraction of the window height, so pages never lined up
                // and the error compounded with every turn.
                PageMap.step((e.deltaY < 0 || e.deltaX < 0) ? -1 : 1);
            }
        }, { passive: false, capture: true });

        /**
         * Page / scroll keyboard navigation. Product rules (docs/for-agents.md, README):
         *
         *   Preview (caret real): arrows edit; PageUp/PageDown (and wheel) turn pages.
         *   Search mode (live matches): Up/Down = hits (bindReaderFindKeys); Left/Right
         *     and PageUp/PageDown turn pages when paginated. In Reader / book,
         *     Space and Shift+Space still turn the page.
         *   Reader / book (no caret): Left/Up/PageUp and Right/Down/PageDown turn pages;
         *     Space / Shift+Space too.
         *
         * Never skip PageUp/PageDown just because #editor is contenteditable — that made
         * paging dead in Preview. Only INPUT/TEXTAREA and chrome fields bail out above.
         */
        document.addEventListener('keydown', function (e) {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || isSourceNode(t))) return;
            if (t && t.closest && t.closest('#sidebar, #findBar, #tableModal, #helpModal, #aboutModal, #narrHelpModal, #aboutModal')) return;

            const hasSearchHits = !!(typeof findState !== 'undefined'
                && findState.matches && findState.matches.length);
            // Reader sets contenteditable=false; Preview keeps a real caret.
            const readerLike = !(t && t.isContentEditable);

            // Shift+PageUp/PageDown in Preview select a page, as in Notepad and Source.
            if ((e.key === 'PageDown' || e.key === 'PageUp') && e.shiftKey && !readerLike
                && state.mode !== 'source' && typeof extendSelectionByPage === 'function') {
                e.preventDefault();
                e.stopPropagation();
                extendSelectionByPage(e.key === 'PageDown' ? 1 : -1);
                return;
            }

            // --- Paginated: PageMap owns page turns ---
            if (state.pageAdvance && typeof isPaginatedLayout === 'function' && isPaginatedLayout()
                && typeof PageMap !== 'undefined' && PageMap.step) {
                // Up/Down with live hits → search step (other capture handler).
                if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && hasSearchHits) {
                    return;
                }

                let dir = 0;
                if (e.key === 'PageDown') dir = 1;
                else if (e.key === 'PageUp') dir = -1;
                else if (hasSearchHits) {
                    // Search mode: Left/Right page; Up/Down already returned above.
                    // Reader / book: Space still turns the page (for-agents.md). Preview
                    // types the space, so it falls through the return below.
                    if (e.key === 'ArrowRight') dir = 1;
                    else if (e.key === 'ArrowLeft') dir = -1;
                    else if (readerLike && e.key === ' ') dir = e.shiftKey ? -1 : 1;
                    else return;
                } else if (readerLike) {
                    // Reader / book: all arrows + Space page.
                    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') dir = 1;
                    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') dir = -1;
                    else if (e.key === ' ') dir = e.shiftKey ? -1 : 1;
                    else return;
                } else {
                    // Preview editing: only PageUp/PageDown (and wheel elsewhere).
                    return;
                }

                e.preventDefault();
                e.stopPropagation();
                const now = Date.now();
                if (now - lastPageScrollTime < 90) return;
                lastPageScrollTime = now;
                // Preview: the caret turns the page with the view, as in Notepad (Ed, 2026-11-24).
                if (!readerLike && (e.key === 'PageDown' || e.key === 'PageUp') && typeof extendSelectionByPage === 'function') {
                    extendSelectionByPage(dir, false);
                    return;
                }
                PageMap.step(dir);
                try {
                    if (typeof rememberStickyFromPreviewScroll === 'function')
                        rememberStickyFromPreviewScroll();
                } catch (eSt) {}
                return;
            }

            // --- Scroll Preview: PageUp/Down scroll #main-container (not caret-only) ---
            if (!state.pageAdvance && state.mode !== 'source') {
                const main = document.getElementById('main-container');
                if (!main) return;
                const inDoc = !t || t === editor || (editor && editor.contains(t))
                    || t === main || t === document.body || t === document.documentElement;
                if (!inDoc) return;

                // Search mode: Up/Down still step hits (other handler); don't scroll.
                if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && hasSearchHits) return;

                let delta = 0;
                if (e.key === 'PageDown') delta = 1;
                else if (e.key === 'PageUp') delta = -1;
                else if (e.key === ' ' && !e.shiftKey && readerLike) delta = 1;
                else if (e.key === ' ' && e.shiftKey && readerLike) delta = -1;
                else return;

                e.preventDefault();
                e.stopPropagation();
                // Preview: the caret moves a screen with the view, as in Notepad (Ed, 2026-11-24).
                if (!readerLike && (e.key === 'PageDown' || e.key === 'PageUp') && typeof extendSelectionByPage === 'function') {
                    extendSelectionByPage(delta, false);
                    return;
                }
                const amount = Math.max(120, (main.clientHeight || 400) - 48);
                main.scrollBy(0, delta * amount);
                try {
                    if (typeof rememberStickyFromPreviewScroll === 'function')
                        rememberStickyFromPreviewScroll();
                } catch (eSt2) {}
            }
        }, { capture: true });

        /**
         * Character offset within a block -> the (node, offset) pair a Range needs.
         *
         * Split out of setCaretAtOffset so the selection restore in remountVirtualWindow
         * can place two endpoints with the same walk. One traversal to be right about,
         * rather than a caret version and a nearly-identical range version that drift.
         *
         * Returns null when the offset lies past the end of the block; callers decide
         * what that means (setCaretAtOffset puts the caret at the end).
         */
        function locateOffsetInBlock(el, targetOffset) {
            let currentOffset = 0;
            let hit = null;

            function walk(node) {
                if (hit) return;
                if (node.nodeType === Node.TEXT_NODE) {
                    const len = node.nodeValue.length;
                    if (currentOffset + len >= targetOffset) {
                        hit = { node: node, offset: targetOffset - currentOffset, before: false };
                    } else {
                        currentOffset += len;
                    }
                } else if (node.nodeName === 'BR') {
                    if (currentOffset >= targetOffset) {
                        hit = { node: node, offset: 0, before: true };
                    } else {
                        currentOffset += 1;
                    }
                } else {
                    for (let i = 0; i < node.childNodes.length; i++) {
                        walk(node.childNodes[i]);
                        if (hit) return;
                    }
                }
            }
            walk(el);
            return hit;
        }

        function setCaretAtOffset(el, targetOffset) {
            const sel = window.getSelection();
            const range = document.createRange();
            const hit = locateOffsetInBlock(el, targetOffset);
            const found = !!hit;
            if (hit) {
                if (hit.before) range.setStartBefore(hit.node);
                else range.setStart(hit.node, hit.offset);
                range.collapse(true);
                sel.removeAllRanges();
                sel.addRange(range);
            }
            // An empty block has no child nodes and no text to walk, so the guard that used
            // to stand here -- childNodes.length > 0 -- excluded the one case the fallback
            // exists for: the caret was left wherever it already was, and typing into a
            // blank line went into whatever block the selection happened to be in, or
            // nowhere. selectNodeContents on an empty element is a valid collapsed range.
            if (!found) {
                // The start of a line that is only a picture is before the picture: a letter typed
                // over lines selected down to one landed after it.
                const pic = targetOffset === 0 && !/\S/.test(el.textContent || '') ? el.querySelector('img') : null;
                range.selectNodeContents((pic && pic.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6')) || el);
                range.collapse(!!pic);
                sel.removeAllRanges();
                sel.addRange(range);
            }
        }

        // Capture phase on the contenteditable root: browser list Backspace merges
        // <li> into the previous block BEFORE bubble handlers on .block run.
        // Also: one physical Backspace can fire BOTH keydown and beforeinput — after we
        // strip the marker, the second event must be swallowed or it merges (111hello).
        if (typeof editor !== 'undefined' && editor) {
            function onEditorListBackspaceCapture(e) {
                if (window.isComposing || e.isComposing || e.keyCode === 229) return;
                if (state.mode === 'source') return;
                const isBackspaceKey = e.type === 'keydown' && e.key === 'Backspace';
                const isBackspaceInput = e.type === 'beforeinput' && e.inputType === 'deleteContentBackward';
                if (!isBackspaceKey && !isBackspaceInput) return;

                // Paired event after we already stripped/outdented — block browser merge
                if (isListBackspaceLocked()) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                    return;
                }

                const sel = window.getSelection();
                if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
                if (!sel.anchorNode || !editor.contains(sel.anchorNode)) return;

                const block = getAncestorBlock(sel.anchorNode);
                if (!block) return;
                if (!handleListBackspaceAtStart(block)) return;

                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            }
            editor.addEventListener('keydown', onEditorListBackspaceCapture, true);
            editor.addEventListener('beforeinput', onEditorListBackspaceCapture, true);

            // Large multi-block Delete/Backspace — handle ourselves (see handleMultiBlockSelectionDelete).
            editor.addEventListener('keydown', function onEditorMultiBlockDeleteKey(e) {
                if (e.key !== 'Backspace' && e.key !== 'Delete') return;
                if (e.defaultPrevented) return;
                try {
                    if (e.target && e.target.closest && e.target.closest('#findBar, #tableModal, #helpModal, #aboutModal, #narrHelpModal')) return;
                } catch (err) {}
                handleMultiBlockSelectionDelete(e);
            }, true);
            editor.addEventListener('beforeinput', function onEditorMultiBlockDeleteInput(e) {
                if (!e || !e.inputType) return;
                if (e.inputType !== 'deleteContentBackward' && e.inputType !== 'deleteContentForward'
                    && e.inputType !== 'deleteByCut' && e.inputType !== 'deleteByDrag') return;
                if (e.defaultPrevented) return;
                handleMultiBlockSelectionDelete(e);
            }, true);

            // Copy: write our own text/plain so external apps get one line per line.
            // The browser's default double-spaced everything (div > p per block).
            editor.addEventListener('copy', function onEditorCopy(e) {
                if (state.mode === 'source') return;   // the textarea copies correctly already
                try {
                    if (!e.clipboardData) return;
                    const text = selectionToPlainText();
                    if (!text) return;
                    const sel = window.getSelection();
                    const holder = document.createElement('div');
                    // Mark it as ours, and keep the marker on the element that is serialised.
                    //
                    // The paste handler has always looked for this so it would take the
                    // plain text for TypoZen's own copies, and nothing ever wrote it: the
                    // HTML went out as holder.innerHTML, which discards the holder. Harmless
                    // while htmlToMarkdown ignored block containers, and not harmless once
                    // they contributed a separator -- every .block became a paragraph, so
                    // copying four consecutive lines and pasting them gave four lines with a
                    // blank between each.
                    holder.setAttribute('data-source', 'typozen');
                    // Part of a code block: without its <pre>, Word and mail run the lines together.
                    const within = sel.getRangeAt(0).commonAncestorContainer;
                    const pre = (within.nodeType === 1 ? within : within.parentElement).closest('#editor pre');
                    const into = pre ? holder.appendChild(document.createElement('pre')) : holder;
                    into.appendChild(sel.getRangeAt(0).cloneContents());
                    e.clipboardData.setData('text/plain', text);
                    // The HTML flavour is cloneContents() of the live range, so it can only
                    // ever carry what is mounted. On a select-all over a virtualised or
                    // windowed document the plain text is now the WHOLE document (see
                    // selectionIsWholeVirtualDocument) while this would still be the window
                    // -- so offering it would hand a rich target 1% and call it formatting.
                    // Omit it and let every target fall back to the complete text; the
                    // content is Markdown, which loses nothing by travelling as text.
                    const partialHtml = (typeof selectionIsWholeVirtualDocument === 'function')
                        && selectionIsWholeVirtualDocument(sel.getRangeAt(0));
                    if (!partialHtml) {
                        e.clipboardData.setData('text/html', holder.outerHTML); // rich paste
                    }
                    e.preventDefault();
                } catch (err) {
                    try { window.tzLogException('copy', err); } catch (eL) {}
                    // Copy nothing rather than let the browser put the mounted window
                    // on the clipboard (the 1% Select All bug).
                    try {
                        const sel = window.getSelection();
                        if (sel && sel.rangeCount
                            && typeof selectionIsWholeVirtualDocument === 'function'
                            && selectionIsWholeVirtualDocument(sel.getRangeAt(0))) {
                            e.preventDefault();
                        }
                    } catch (e2) {}
                }
            });

            // FUNDAMENTAL: Enter always creates a new .block (capture on editor so it
            // cannot be missed). Browser default inserts <div>/<br> inside one .block —
            // that looks like rows in Preview but is ONE source line (the wipe root cause).
            editor.addEventListener('keydown', function onEditorEnterCapture(e) {
                if (window.isComposing || e.isComposing || e.keyCode === 229) return;
                if (state.mode === 'source') return;
                if (e.key !== 'Enter') return;
                if (e.defaultPrevented) return;
                // Find bar / modals own Enter
                try {
                    if (e.target && e.target.closest && e.target.closest('#findBar, #tableModal, #helpModal, #aboutModal, #narrHelpModal')) return;
                } catch (err) {}

                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

                const sel = window.getSelection();
                if (sel && !sel.isCollapsed && sel.rangeCount) {
                    try {
                        if (typeof selectionIsWholeEditor === 'function' && selectionIsWholeEditor(sel.getRangeAt(0))) {
                            replaceWholeDocumentFromModel('');
                            if (typeof updateStats === 'function') updateStats();
                            if (typeof updateOutline === 'function') setTimeout(function () { try { updateOutline(); } catch (e2) {} }, 0);
                            return;
                        }
                    } catch (eWhole) {}
                    let isMultiBlock = false;
                    if (typeof caretSupersedesMultiBlockFreeze !== 'function' || !caretSupersedesMultiBlockFreeze()) {
                        try { if (typeof snapshotMultiBlockSelectionFromLive === 'function') snapshotMultiBlockSelectionFromLive(); } catch (eSnap) {}
                        if (typeof _mbSelFreeze !== 'undefined' && _mbSelFreeze && _mbSelFreeze.toIdx > _mbSelFreeze.fromIdx) isMultiBlock = true;
                        if (sel.anchorNode && editor.contains(sel.anchorNode)) {
                            const r0 = sel.getRangeAt(0);
                            const sb = getAncestorBlock(r0.startContainer);
                            const eb = getAncestorBlock(r0.endContainer);
                            if (sb && eb && sb !== eb) isMultiBlock = true;
                        }
                    }
                    if (isMultiBlock && typeof removeCrossBlockSelection === 'function') {
                        const preContent = (typeof DocumentModel !== 'undefined' && DocumentModel.blocks && DocumentModel.blocks.length)
                            ? getMarkdownContent(false) : null;
                        const cutAt = removeCrossBlockSelection({ skipHistory: true });
                        if (cutAt) {
                            const cutBlock = placeCaretAtCut(cutAt);
                            if (cutBlock && !cutBlock.querySelector('table')) {
                                handleEnterAtBlock(cutBlock, !!e.shiftKey, { skipHistory: true });
                            }
                            if (preContent != null && typeof HistoryManager !== 'undefined') {
                                HistoryManager.recordEditPair(preContent, getMarkdownContent(false));
                            }
                            if (typeof updateStats === 'function') updateStats();
                            if (typeof updateOutline === 'function') setTimeout(function () { try { updateOutline(); } catch (e2) {} }, 0);
                            return;
                        }
                    }
                }

                let block = null;
                if (sel && sel.anchorNode && editor.contains(sel.anchorNode)) {
                    block = getAncestorBlock(sel.anchorNode);
                }
                if (!block) {
                    // Caret not in a .block — ensure one exists
                    const blocks = editor.querySelectorAll('.block');
                    block = blocks.length ? blocks[blocks.length - 1] : createBlock('');
                }
                // Ctrl+Enter and Alt+Enter break the line in a table cell, as Shift+Enter does
                // (Ed, 2026-12-09); outside a table they are Enter, as before.
                handleEnterAtBlock(block, !!e.shiftKey, { cellBreak: !!(e.ctrlKey || e.altKey) });
            }, true);

            // Arrow Down off the last row, and Arrow Up off the header, leave the table.
            // The browser's own move stops inside the block, past the cells, and the
            // letter typed there is drawn and then dropped on the next save.
            editor.addEventListener('keydown', function onEditorLeaveTable(e) {
                if (window.isComposing || e.isComposing || e.keyCode === 229) return;
                if (state.mode === 'source' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
                const key = e.key || '';
                const printable = key.length === 1;
                const arrow = key === 'ArrowDown' || key === 'ArrowUp' || key === 'ArrowLeft' || key === 'ArrowRight';
                if (!arrow && !printable) return;
                const sel = window.getSelection();
                if (!sel || !sel.isCollapsed || !sel.rangeCount || !sel.anchorNode || !editor.contains(sel.anchorNode)) return;
                const block = getAncestorBlock(sel.anchorNode);
                if (!block || !block.querySelector('table')) return;
                const cell = cellFromSelection(sel);
                if (!cell) {
                    e.preventDefault();
                    e.stopPropagation();
                    const downward = key !== 'ArrowUp' && key !== 'ArrowLeft';
                    if (printable) {
                        const before = getMarkdownContent(false);
                        leaveTable(block, true, { skipHistory: true });
                        try { document.execCommand('insertText', false, key); } catch (eI) {}
                        try {
                            if (typeof HistoryManager !== 'undefined')
                                HistoryManager.recordEditPair(before, getMarkdownContent(false));
                        } catch (eH) {}
                    } else {
                        leaveTable(block, downward);
                    }
                    return;
                }
                if (!arrow || key === 'ArrowLeft' || key === 'ArrowRight') return;
                const rows = block.querySelectorAll('tr');
                const idx = Array.prototype.indexOf.call(rows, cell.parentElement);
                const downward = key === 'ArrowDown';
                // Inside a cell of several lines the browser moves line by line, which is right.
                if (!caretOnTableEdgeLine(cell, downward)) return;
                e.preventDefault();
                e.stopPropagation();
                const atEdge = downward ? idx === rows.length - 1 : idx === 0;
                if (atEdge) { leaveTable(block, downward); return; }
                // Up and Down go to the cell above or below (Ed, 2026-12-09). The browser's own
                // move went through the cells in reading order: Down from the first column
                // went to the second column of the same row.
                tableCaretToRow(cell, rows[idx + (downward ? 1 : -1)], downward);
            }, true);

            /** The caret into the same column of `row`, as near its present x as the text
             *  allows: on the first line going down, the last line going up. */
            function tableCaretToRow(cell, row, downward) {
                const sel = window.getSelection();
                const cells = row ? row.children : [];
                if (!cells.length) return;
                const col = Array.prototype.indexOf.call(cell.parentElement.children, cell);
                const target = cells[Math.max(0, Math.min(col, cells.length - 1))];
                let x = null;
                try {
                    const rc = tableCaretRect(sel.getRangeAt(0));
                    if (rc && rc.height) x = rc.left;
                } catch (eX) {}
                if (x == null) x = cell.getBoundingClientRect().left;
                let placed = null;
                try {
                    const all = document.createRange();
                    all.selectNodeContents(target);
                    const lines = Array.prototype.filter.call(all.getClientRects(), function (r) { return r.height > 0; });
                    const line = lines.length ? lines[downward ? 0 : lines.length - 1] : null;
                    if (line && typeof document.caretRangeFromPoint === 'function') {
                        const box = target.getBoundingClientRect();
                        const px = Math.max(box.left + 1, Math.min(x, box.right - 1));
                        const r = document.caretRangeFromPoint(px, line.top + line.height / 2);
                        if (r && tableCellFromNode(r.startContainer) === target) placed = r;
                    }
                } catch (eP) {}
                if (!placed) {
                    placed = document.createRange();
                    placed.selectNodeContents(target);
                    placed.collapse(!!downward);
                }
                placed.collapse(true);
                sel.removeAllRanges();
                sel.addRange(placed);
            }

            // A click on the table border, in the gap under it, or in the empty page
            // below the editor used to leave the caret in the block but outside every
            // cell. The editor is only as tall as the text (min-height aside); the dark
            // area under a short table is the wrapper, so the listener has to be there.
            // The browser places the caret on mouseup, after mousedown, so the exit runs
            // once that placement has happened.
            function tableClickShouldLeave(e) {
                if (!e || e.button !== 0 || e.shiftKey || state.mode === 'source') return null;
                if (!e.target || !e.target.closest) return null;
                const surface = document.getElementById('editor-wrapper') || editor;
                if (!surface.contains(e.target)) return null;
                if (e.target.closest('#source-cm, #tablePop, #selPop, #linkPop, #findBar')) return null;
                if (e.target.closest('td, th')) return null;
                let block = e.target.closest('#editor .block');
                if (block && block.querySelector('table')) return block;
                if (block) return null;
                const blocks = editor.querySelectorAll('.block');
                block = blocks.length ? blocks[blocks.length - 1] : null;
                if (!block || !block.querySelector('table')) return null;
                const box = block.getBoundingClientRect();
                if (e.clientY < box.bottom - 2) return null;
                return block;
            }
            function tableClickLeavesDown(block, e) {
                try {
                    const box = block.getBoundingClientRect();
                    return e.clientY >= box.top + box.height / 2;
                } catch (err) { return true; }
            }
            const tableClickSurface = document.getElementById('editor-wrapper') || editor;
            tableClickSurface.addEventListener('mousedown', function onEditorClickOutOfTable(e) {
                if (tableClickShouldLeave(e)) e.preventDefault();
            }, true);
            tableClickSurface.addEventListener('mouseup', function onEditorClickOutOfTableUp(e) {
                const block = tableClickShouldLeave(e);
                if (!block) return;
                const down = tableClickLeavesDown(block, e);
                setTimeout(function () {
                    try {
                        const sel = window.getSelection();
                        if (sel && sel.rangeCount && !sel.isCollapsed) return;
                        leaveTable(block, down);
                    } catch (eL) {}
                }, 0);
            }, true);

            // Tab / Shift+Tab moves between table cells (and grows the table at the end).
            // Outside a table Tab keeps its existing meaning, so list indenting is intact.
            editor.addEventListener('keydown', function onEditorTableTab(e) {
                if (window.isComposing || e.isComposing || e.keyCode === 229) return;
                if (state.mode === 'source') return;
                if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
                if (e.defaultPrevented) return;
                try {
                    if (e.target && e.target.closest && e.target.closest('#findBar, #tableModal, #helpModal, #aboutModal, #narrHelpModal')) return;
                } catch (err) {}
                if (!getTableContext()) return;      // not in a table: leave Tab alone
                if (tableTabNavigate(!!e.shiftKey)) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                }
            }, true);

            // THE BROWSER ALSO EDITS. Spellcheck, cut, drag, autocorrect mutate the DOM.
            // onEditorInputSync + flushActiveBlockToRaw keep data-raw current (Phase 1).
            // getBlockRaw: focused → live DOM; unfocused → data-raw (no length heuristic).
            // IME composition. While a candidate window is open the DOM holds half-formed
        // text, so every handler that would rewrite data-raw stands down until it commits.
        // These listeners used to be attached per block, where they never fired at all —
        // leaving window.isComposing permanently false and every one of those guards inert.
        editor.addEventListener('compositionstart', function onEditorCompositionStart() {
            window.isComposing = true;
        });
        editor.addEventListener('compositionend', function onEditorCompositionEnd() {
            window.isComposing = false;
            try {
                let blk = null;
                try {
                    const sel = window.getSelection();
                    if (sel && sel.anchorNode) blk = getAncestorBlock(sel.anchorNode);
                    // An IME commit outside the cells paints on the border and the
                    // table serializer drops it. Lift it before the flush below.
                    if (blk && sel && sel.isCollapsed && blk.querySelector('table') && !cellFromSelection(sel)) {
                        leaveTable(blk, true);
                        return;
                    }
                } catch (eB) {}
                if (blk && typeof markBlockEdited === 'function') markBlockEdited(blk);
                flushActiveBlockToRaw();
                if (typeof HistoryManager !== 'undefined') HistoryManager.snapshot();
                updateStats();
            } catch (err) {}
        });

        editor.addEventListener('input', function onEditorInputSync(e) {
                if (window.isComposing || (e && e.isComposing)) return;
                if (state.mode === 'source') return;
                // Real edit: mark the block, then commit DOM → data-raw. Caret clicks
                // never set the flag, so they never rewrite storage (see markBlockEdited).
                try {
                    let blk = null;
                    try {
                        const sel = window.getSelection();
                        if (sel && sel.anchorNode) blk = getAncestorBlock(sel.anchorNode);
                        // Paste, drop, or a spell replacement can land outside the cells
                        // without a key we already handled. The serializer never reads
                        // that text, so move it into the paragraph under the table first.
                        if (blk && sel && sel.isCollapsed && blk.querySelector('table') && !cellFromSelection(sel)) {
                            leaveTable(blk, true);
                            return;
                        }
                    } catch (eB) {}
                    if (blk && typeof markBlockEdited === 'function') markBlockEdited(blk);
                    flushActiveBlockToRaw();
                    updateStats();
                    try { if (typeof scheduleSpellCheck === 'function') scheduleSpellCheck(); } catch (eSp) {}
                } catch (err) {
                    try { window.tzLogException('input sync', err); } catch (eL) {}
                }
            });

        // Leaving a block: commit only if it was actually edited.
        editor.addEventListener('focusout', function onEditorFocusOutFlush(e) {
            if (state.mode === 'source') return;
            if (window.isComposing) return;
            try {
                const blk = e && e.target ? getAncestorBlock(e.target) : null;
                if (!blk || !editor.contains(blk)) return;
                if (typeof blockWasEdited === 'function' && !blockWasEdited(blk)) {
                    if (typeof clearBlockEdited === 'function') clearBlockEdited(blk);
                    return;
                }
                const raw = serializeBlockDomToRaw(blk);
                blk.setAttribute('data-raw', raw);
                setBlockListIndentAttr(blk, raw);
                try { touchLastGoodDocRawAtBlock(blk, raw); } catch (e2) {}
                try { blk.setAttribute('data-tz-dirty', '1'); } catch (e3) {}
                try { DocumentModel.syncElToModel(blk); } catch (e4) {}
                if (typeof clearBlockEdited === 'function') clearBlockEdited(blk);
                _contentCache = null;
            } catch (err) {}
        }, true);

            // Click an image to select it (contenteditable often won't let you "land" on it).
            editor.addEventListener('click', function onEditorImageClick(e) {
                if (state.mode === 'source') return;
                const img = e.target && e.target.closest ? e.target.closest('#editor img') : null;
                if (!img || !editor.contains(img)) return;
                try {
                    const range = document.createRange();
                    range.selectNode(img);
                    const sel = window.getSelection();
                    sel.removeAllRanges();
                    sel.addRange(range);
                    const blk = getAncestorBlock(img);
                    if (blk) currentActiveBlock = blk;
                    e.preventDefault();
                } catch (err) {}
            }, true);

            /** True if this range touches the given image node. */
            function rangeTouchesImage(range, img) {
                try {
                    if (range.intersectsNode && range.intersectsNode(img)) return true;
                } catch (e) {}
                try {
                    if (range.startContainer === img || range.endContainer === img) return true;
                    if (img.contains && (img.contains(range.startContainer) || img.contains(range.endContainer))) return true;
                } catch (e2) {}
                return false;
            }

            /** Image immediately before/after a collapsed caret (for Backspace/Delete). */
            function imageBesideCaret(range, wantBefore) {
                try {
                    let node = range.startContainer;
                    let offset = range.startOffset;
                    if (node.nodeType === 3) {
                        // In a text node: before = previous sibling at offset 0; after = next at end
                        if (wantBefore && offset === 0) {
                            let p = node.previousSibling;
                            while (p && p.nodeType === 3 && !String(p.textContent || '').replace(/[\u200B\uFEFF]/g, '')) p = p.previousSibling;
                            if (p && p.tagName && p.tagName.toLowerCase() === 'img') return p;
                        }
                        if (!wantBefore && offset >= String(node.textContent || '').length) {
                            let n = node.nextSibling;
                            while (n && n.nodeType === 3 && !String(n.textContent || '').replace(/[\u200B\uFEFF]/g, '')) n = n.nextSibling;
                            if (n && n.tagName && n.tagName.toLowerCase() === 'img') return n;
                        }
                        return null;
                    }
                    if (node.nodeType === 1) {
                        const kids = node.childNodes;
                        if (wantBefore && offset > 0) {
                            let p = kids[offset - 1];
                            while (p && p.nodeType === 3 && !String(p.textContent || '').replace(/[\u200B\uFEFF]/g, '')) p = p.previousSibling;
                            if (p && p.tagName && p.tagName.toLowerCase() === 'img') return p;
                        }
                        if (!wantBefore && offset < kids.length) {
                            let n = kids[offset];
                            while (n && n.nodeType === 3 && !String(n.textContent || '').replace(/[\u200B\uFEFF]/g, '')) n = n.nextSibling;
                            if (n && n.tagName && n.tagName.toLowerCase() === 'img') return n;
                        }
                    }
                } catch (e) {}
                return null;
            }

            /**
             * Delete/Backspace when an image is selected or the caret is next to one.
             * Updates data-raw so the picture cannot reappear from stale markdown.
             */
            function handleImageDeleteKey(e) {
                if (window.isComposing || (e && e.isComposing) || (e && e.keyCode === 229)) return false;
                if (state.mode === 'source') return false;
                const isBs = e && (e.key === 'Backspace' || (e.inputType && e.inputType === 'deleteContentBackward'));
                const isDel = e && (e.key === 'Delete' || (e.inputType && (e.inputType === 'deleteContentForward' || e.inputType === 'deleteByCut')));
                if (!isBs && !isDel) return false;

                const sel = window.getSelection();
                if (!sel || !sel.rangeCount) return false;
                const range = sel.getRangeAt(0);
                const block = getAncestorBlock(range.startContainer) || getAncestorBlock(range.endContainer);
                if (!block || !editor.contains(block)) return false;

                let img = null;
                if (!sel.isCollapsed) {
                    const imgs = block.querySelectorAll('img');
                    for (let i = 0; i < imgs.length; i++) {
                        if (rangeTouchesImage(range, imgs[i])) { img = imgs[i]; break; }
                    }
                } else {
                    img = isBs ? imageBesideCaret(range, true) : imageBesideCaret(range, false);
                    // Image-only line: caret in empty block that still has an img
                    if (!img) {
                        // Only on the side the key deletes: Backspace before a picture joins the
                        // line above, and Delete after one the line below. Both removed the picture.
                        const imgs = block.querySelectorAll('img');
                        const side = document.createRange();
                        side.selectNodeContents(block);
                        if (isBs) side.setEnd(range.startContainer, range.startOffset);
                        else side.setStart(range.startContainer, range.startOffset);
                        if (imgs.length === 1 && side.intersectsNode(imgs[0])) {
                            const plain = String(block.innerText || '').replace(/[\u200B\uFEFF\s]/g, '');
                            if (!plain) img = imgs[0];
                        }
                    }
                }
                if (!img) return false;

                if (e.preventDefault) e.preventDefault();
                if (e.stopPropagation) e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

                const pre = getMarkdownContent(false);
                // A selection goes whole, words and pictures: only the picture went, and the
                // words selected with it stayed. Across a table's cells just the picture goes.
                const cut = document.createRange();
                cut.selectNode(img);
                if (!sel.isCollapsed && block.contains(range.startContainer) && block.contains(range.endContainer)
                    && !block.querySelector('table')) {
                    cut.setStart(range.startContainer, range.startOffset);
                    cut.setEnd(range.endContainer, range.endOffset);
                }
                const before = document.createRange();
                before.selectNodeContents(block);
                before.setEnd(cut.startContainer, cut.startOffset);
                const head = before.cloneContents();
                const headText = String(head.textContent || '').replace(/[\u200B\uFEFF]/g, '');
                const headPics = head.querySelectorAll('img');
                const lastPic = headPics[headPics.length - 1];
                let afterPic = false;
                if (lastPic) {
                    const r = document.createRange();
                    r.selectNodeContents(head);
                    r.setStartAfter(lastPic);
                    afterPic = r.toString() === '';
                }
                try { cut.deleteContents(); removeEmptyInlineMarks(block); } catch (err) {}
                let raw = '';
                try { raw = coerceBlockRaw(blockHtmlToMarkdown(block)); } catch (err2) { raw = ''; }
                // Guarantee markdown image tokens match remaining DOM images
                const still = block.querySelectorAll('img').length;
                if (countMdImages(raw) > still) {
                    // Remove one image token (the one we deleted) — drop last if ambiguous
                    raw = raw.replace(new RegExp(TZ_MD_IMAGE.source), '').replace(/[ \t]{2,}/g, ' ').trim();
                }
                writeBlockRaw(block, raw);
                try {
                    window.isProgrammaticFocus = true;
                    focusBlock(block);
                    placeCaretAtJoin(block, { offset: headText.length, pics: afterPic ? headPics.length : 0 });
                } catch (err3) {}
                const post = getMarkdownContent(false);
                if (typeof HistoryManager !== 'undefined') HistoryManager.recordEditPair(pre, post);
                updateStats();
                try { updateOutline(); } catch (err4) {}
                return true;
            }

            editor.addEventListener('keydown', function (e) {
                if (e.key === 'Backspace' || e.key === 'Delete') handleImageDeleteKey(e);
            }, true);
            editor.addEventListener('beforeinput', function (e) {
                if (!e || !e.inputType) return;
                if (e.inputType === 'deleteContentBackward' || e.inputType === 'deleteContentForward'
                    || e.inputType === 'deleteByCut') handleImageDeleteKey(e);
            }, true);

            // Cut across lines: do the removal ourselves. Ctrl+X is excluded from the
            // cross-boundary keydown guard (it tests for a bare character), so the browser
            // was left to restructure the blocks.
            editor.addEventListener('cut', function onEditorCut(e) {
                if (state.mode === 'source') return;
                const sel = window.getSelection();
                if (sel && !sel.isCollapsed && sel.rangeCount) {
                    try {
                        const range = sel.getRangeAt(0);
                        if (typeof selectionIsWholeEditor === 'function'
                            && selectionIsWholeEditor(range)) {
                            try {
                                if (e.clipboardData)
                                    e.clipboardData.setData('text/plain', selectionToPlainText());
                            } catch (errClip) {}
                            e.preventDefault();
                            if (typeof replaceWholeDocumentFromModel === 'function')
                                replaceWholeDocumentFromModel('');
                            try { updateStats(); } catch (eSt) {}
                            try { updateOutline(); } catch (eOu) {}
                            return;
                        }
                    } catch (eWhole) {}
                }
                try {
                    if (typeof snapshotMultiBlockSelectionFromLive === 'function')
                        snapshotMultiBlockSelectionFromLive();
                } catch (eSnap) {}
                let multi = false;
                if (sel && !sel.isCollapsed && sel.rangeCount
                    && sel.anchorNode && editor.contains(sel.anchorNode)) {
                    const range = sel.getRangeAt(0);
                    const startBlock = getAncestorBlock(range.startContainer);
                    const endBlock = getAncestorBlock(range.endContainer);
                    if (startBlock && endBlock && startBlock !== endBlock) multi = true;
                }
                // A caret the reader just placed is not the range they selected earlier.
                if (typeof caretSupersedesMultiBlockFreeze === 'function')
                    caretSupersedesMultiBlockFreeze();
                if (!multi && typeof _mbSelFreeze !== 'undefined' && _mbSelFreeze
                    && _mbSelFreeze.toIdx > _mbSelFreeze.fromIdx) multi = true;
                if (!multi) {
                    // A caret is not a selection. Cutting it used to preventDefault and
                    // execCommand('delete'), which removed the character before the caret
                    // and put nothing on the clipboard.
                    if (!sel || !sel.rangeCount || sel.isCollapsed) return;
                    // One block: the clipboard is written as Copy writes it -- the plain text
                    // plus the HTML marked as TypoZen's own. Left to the browser, the HTML was
                    // unmarked, so pasting it back went through the external-HTML converter,
                    // which trims: a cut "quick " came back "quick" (2026-09-30).
                    try {
                        if (e.clipboardData && sel && sel.rangeCount) {
                            const holder = document.createElement('div');
                            holder.setAttribute('data-source', 'typozen');
                            holder.appendChild(sel.getRangeAt(0).cloneContents());
                            e.clipboardData.setData('text/plain', selectionToPlainText());
                            e.clipboardData.setData('text/html', holder.outerHTML);
                            e.preventDefault();
                            document.execCommand('delete');
                        }
                    } catch (eOne) {}
                    return;
                }

                try {
                    if (e.clipboardData) e.clipboardData.setData('text/plain', selectionToPlainText());
                } catch (err) {}
                e.preventDefault();

                // History is recorded inside applyModelMultiBlockDelete (via removeCrossBlockSelection).
                const cutAt = removeCrossBlockSelection();
                if (cutAt) {
                    window.isProgrammaticFocus = true;
                    // The caret goes where the cut was, now, as Delete does. Placing it on a
                    // timer used the element from before the reload; by then that element
                    // could be replaced, and the caret fell to the start of the line.
                    const caretToCut = function () { return placeCaretAtCut(cutAt); };
                    try { caretToCut(); } catch (err2) {}
                    setTimeout(function () {
                        try {
                            const b = caretToCut();
                            if (b) ensureCaretVisible(b);
                        } catch (err3) {}
                    }, 0);
                }
                updateStats();
                updateOutline();
            });

            // Menu Copy and Cut: closing a WPF menu leaves the WebView without user activation
            // (so document.execCommand('copy'/'cut') is silently ignored). Extract the selection
            // (performing the cut if requested) and return { text, html } for the host clipboard.
            window.tzMenuCopyOrCut = function tzMenuCopyOrCut(isCut) {
                try {
                    let uiInput = document.activeElement;
                    if (!(typeof window.tzIsTextUiInput === 'function' && window.tzIsTextUiInput(uiInput))) {
                        const last = window.__tzLastUiInput;
                        if (last && last.isConnected && !last.closest('[hidden]') && last.getClientRects().length > 0
                            && typeof window.tzIsTextUiInput === 'function' && window.tzIsTextUiInput(last)
                            && (last.selectionEnd | 0) > (last.selectionStart | 0)) {
                            uiInput = last;
                        } else {
                            uiInput = null;
                        }
                    }
                    if (uiInput) {
                        const s = uiInput.selectionStart | 0;
                        const e = uiInput.selectionEnd | 0;
                        if (e <= s) return { text: '', html: '' };
                        const text = String(uiInput.value || '').slice(s, e);
                        if (isCut && !uiInput.readOnly && !uiInput.disabled) {
                            try { uiInput.focus(); } catch (eF) {}
                            uiInput.setRangeText('', s, e, 'start');
                            uiInput.dispatchEvent(new Event('input', { bubbles: true }));
                        }
                        return { text: text, html: '' };
                    }
                    if (state.mode === 'source' && sourceEditor) {
                        let s = sourceEditor.selectionStart | 0;
                        let e = sourceEditor.selectionEnd | 0;
                        if (e <= s && typeof restoreEditorFocusAfterChrome === 'function') {
                            restoreEditorFocusAfterChrome();
                            s = sourceEditor.selectionStart | 0;
                            e = sourceEditor.selectionEnd | 0;
                        }
                        if (e <= s) return { text: '', html: '' };
                        const text = String(sourceEditor.value || '').slice(s, e);
                        if (isCut) {
                            if (typeof HistoryManager !== 'undefined') HistoryManager.beginEdit();
                            try { sourceEditor.focus(); } catch (eF) {}
                            sourceEditor.setRangeText('', s, e, 'start');
                            if (typeof HistoryManager !== 'undefined') HistoryManager.snapshot(true);
                            try { if (typeof rememberEditorCaret === 'function') rememberEditorCaret(); } catch (eRm) {}
                            try { updateStats(); updateOutline(); } catch (eSt) {}
                        }
                        return { text: text, html: '' };
                    }
                    if (window.tzPdfActive) {
                        const pdfSel = window.getSelection();
                        return { text: pdfSel ? String(pdfSel.toString()) : '', html: '' };
                    }
                    let sel = window.getSelection();
                    if (!sel || !sel.rangeCount || sel.isCollapsed) {
                        if (typeof restoreEditorFocusAfterChrome === 'function') {
                            restoreEditorFocusAfterChrome({ needRange: true });
                        }
                        sel = window.getSelection();
                    }
                    const hasFrozenMulti = (typeof _mbSelFreeze !== 'undefined' && _mbSelFreeze
                        && _mbSelFreeze.toIdx > _mbSelFreeze.fromIdx);
                    if ((!sel || !sel.rangeCount || sel.isCollapsed) && !hasFrozenMulti) {
                        return { text: '', html: '' };
                    }
                    const text = (typeof selectionToPlainText === 'function' ? selectionToPlainText() : '')
                        || (sel && sel.rangeCount ? String(sel.toString()) : '');
                    if (!text) return { text: '', html: '' };
                    let html = '';
                    if (sel && sel.rangeCount && !sel.isCollapsed) {
                        const r0 = sel.getRangeAt(0);
                        const partialHtml = (typeof selectionIsWholeVirtualDocument === 'function')
                            && selectionIsWholeVirtualDocument(r0);
                        if (!partialHtml) {
                            const holder = document.createElement('div');
                            holder.setAttribute('data-source', 'typozen');
                            holder.appendChild(r0.cloneContents());
                            html = holder.outerHTML;
                        }
                    }
                    if (isCut && editor && editor.isContentEditable) {
                        let handledWhole = false;
                        if (sel && sel.rangeCount && !sel.isCollapsed) {
                            try {
                                const r0 = sel.getRangeAt(0);
                                if (typeof selectionIsWholeEditor === 'function' && selectionIsWholeEditor(r0)) {
                                    if (typeof replaceWholeDocumentFromModel === 'function') {
                                        replaceWholeDocumentFromModel('');
                                    }
                                    handledWhole = true;
                                }
                            } catch (eWh) {}
                        }
                        if (!handledWhole) {
                            try {
                                if (typeof snapshotMultiBlockSelectionFromLive === 'function')
                                    snapshotMultiBlockSelectionFromLive();
                            } catch (eSn) {}
                            let multi = false;
                            if (sel && !sel.isCollapsed && sel.rangeCount
                                && sel.anchorNode && editor.contains(sel.anchorNode)) {
                                const r0 = sel.getRangeAt(0);
                                const sb = getAncestorBlock(r0.startContainer);
                                const eb = getAncestorBlock(r0.endContainer);
                                if (sb && eb && sb !== eb) multi = true;
                            }
                            if (typeof caretSupersedesMultiBlockFreeze === 'function')
                                caretSupersedesMultiBlockFreeze();
                            if (!multi && typeof _mbSelFreeze !== 'undefined' && _mbSelFreeze
                                && _mbSelFreeze.toIdx > _mbSelFreeze.fromIdx) multi = true;
                            if (multi) {
                                const cutAt = removeCrossBlockSelection();
                                if (cutAt) {
                                    window.isProgrammaticFocus = true;
                                    const caretToCut = function () { return placeCaretAtCut(cutAt); };
                                    try { caretToCut(); } catch (err2) {}
                                    setTimeout(function () {
                                        try {
                                            const b = caretToCut();
                                            if (b) ensureCaretVisible(b);
                                        } catch (err3) {}
                                    }, 0);
                                }
                            } else if (sel && sel.rangeCount && !sel.isCollapsed) {
                                if (typeof HistoryManager !== 'undefined') HistoryManager.beginEdit();
                                focusEditorNoScroll();
                                try { document.execCommand('delete'); } catch (eDel) {}
                                const postSel = window.getSelection();
                                if (postSel && postSel.rangeCount && !postSel.isCollapsed) {
                                    const r = postSel.getRangeAt(0);
                                    r.deleteContents();
                                    r.collapse(true);
                                    postSel.removeAllRanges();
                                    postSel.addRange(r);
                                }
                                try { if (typeof flushActiveBlockToRaw === 'function') flushActiveBlockToRaw(); } catch (eFl) {}
                                try { if (typeof _formatSelectionFrozen !== 'undefined') _formatSelectionFrozen = false; } catch (eFz) {}
                                if (typeof HistoryManager !== 'undefined') HistoryManager.snapshot(true);
                            }
                        }
                        try { if (typeof rememberEditorCaret === 'function') rememberEditorCaret(); } catch (eRm2) {}
                        try { updateStats(); updateOutline(); } catch (eSt2) {}
                    }
                    return { text: text, html: html };
                } catch (err) {
                    try { window.tzLogException('menuCopyOrCut', err); } catch (eL) {}
                    return { text: '', html: '' };
                }
            };

            // Dragging text WITHIN the document moves DOM nodes between blocks with no
            // handler to reconcile them. Blocking the drag is a fair trade: it is a rare
            // gesture and the alternative is corrupted structure. Dropping files in still
            // works — that is the 'drop' handler, not 'dragstart'.
            editor.addEventListener('dragstart', function onEditorDragStart(e) {
                if (state.mode === 'source') return;
                e.preventDefault();
            });

            // Backspace at the START of a line must merge it into the previous line —
            // and we must do it ourselves.
            //
            // Left to the browser, contenteditable merges the two <p>s into ONE .block.
            // blockHtmlToMarkdown then keeps "the first meaningful child only" (one block =
            // one line), so the second paragraph was silently dropped: Backspace joined the
            // lines and destroyed the text of the one you were on.
            //
            // Registered after the list-Backspace capture handler, which stops propagation
            // when it handles a list line, so 2-stage list behaviour still wins.
            editor.addEventListener('keydown', function onEditorBackspaceMerge(e) {
                if (window.isComposing || e.isComposing || e.keyCode === 229) return;
                if (state.mode === 'source') return;
                if (e.key !== 'Backspace') return;
                if (e.defaultPrevented) return;
                try {
                    if (e.target && e.target.closest && e.target.closest('#findBar, #tableModal, #helpModal, #aboutModal, #narrHelpModal')) return;
                } catch (err) {}

                const sel = window.getSelection();
                if (!sel || !sel.rangeCount || !sel.isCollapsed) return;   // selections handled elsewhere
                if (!sel.anchorNode || !editor.contains(sel.anchorNode)) return;

                const block = getAncestorBlock(sel.anchorNode);
                if (!block) return;
                if (!isCaretAtStartOfBlock(block)) return;                 // mid-line: browser deletes a character

                const curRaw = normalizeBlockRaw(readBlockRawSafe(block));

                // 2-stage: at column 0 of a heading or quote, first press strips the marker
                if (/^(#{1,6}|>)\s+/.test(curRaw)) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                    HistoryManager.beginEdit();
                    const stripMi = (typeof DocumentModel !== 'undefined') ? DocumentModel.modelIndexOfEl(block) : -1;
                    writeBlockRaw(block, curRaw.replace(/^(#{1,6}|>)\s+/, ''));
                    window.isProgrammaticFocus = true;
                    // The line on the page now (a long document's window can be rebuilt).
                    const liveStrip = function () {
                        if (block.isConnected) return block;
                        const el = (stripMi >= 0 && typeof elementForModelIndex === 'function') ? elementForModelIndex(stripMi) : null;
                        return el && el.isConnected ? el : null;
                    };
                    if (liveStrip()) focusBlock(liveStrip());
                    setTimeout(function () {
                        const b = liveStrip();
                        if (b) { try { setCaretAtOffset(b, 0); } catch (err2) {} }
                    }, 0);
                    updateStats();
                    updateOutline();
                    HistoryManager.commitEdit();
                    return;
                }

                const prev = block.previousElementSibling;
                const prevMounted = !!(prev && prev.classList && prev.classList.contains('block'));
                const mi = (typeof DocumentModel !== 'undefined')
                    ? DocumentModel.modelIndexOfEl(block) : -1;
                // No previous element is the first line of the file only when this block
                // is row 0. On a later page the line above is in the model, not the DOM.
                if (!prevMounted && !(mi > 0)) return;

                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

                const prevPeek = normalizeBlockRaw(prevMounted ? readBlockRawSafe(prev)
                    : ((DocumentModel.blocks[mi - 1] && DocumentModel.blocks[mi - 1].raw) || ''));
                if (wouldBreakMultilineBlock(prevPeek, curRaw)) return;
                if (curRaw !== '' && isThematicBreakLine(prevPeek)) {
                    removeRuleBeside(block, mi - 1, mi - 1, false);
                    return;
                }

                HistoryManager.beginEdit();
                // Counted on the line as it is drawn. The Markdown's length put the caret too far
                // on by its marks: "# Title" + "next" left it two letters into "next".
                let joinAt = { offset: 0, pics: 0 };
                const curLength = visibleLengthOfBlock(block);
                let focusEl = prevMounted ? prev : null;
                if (prevMounted) {
                    const prevRaw = normalizeBlockRaw(readBlockRawSafe(prev));
                    if (prevRaw !== '') joinAt = endOfLinePoint(prev);
                    writeBlockRaw(prev, joinLineRaws(prevRaw, curRaw));
                    removeBlockEl(block);
                } else {
                    const prevRaw = normalizeBlockRaw(
                        (DocumentModel.blocks[mi - 1] && DocumentModel.blocks[mi - 1].raw) || '');
                    joinAt = null;
                    DocumentModel.setBlockRaw(mi - 1, joinLineRaws(prevRaw, curRaw));
                    removeBlockEl(block);
                    const prevIdx = mi - 1;
                    try {
                        if (typeof pageWindowingActive === 'function' && pageWindowingActive()
                            && typeof PageChunks !== 'undefined' && typeof mountPageChunk === 'function') {
                            PageChunks.ensure(DocumentModel.blocks.length);
                            const c = PageChunks.chunkOfBlock(prevIdx);
                            if (PageChunks.mounted !== c) mountPageChunk(c);
                        } else if (DocumentModel.virtEnabled && typeof mountVirtWindow === 'function') {
                            mountVirtWindow(true, { anchorIndex: prevIdx, anchorOffset: -48 });
                        }
                    } catch (eShow) {}
                    focusEl = (typeof elementForModelIndex === 'function' && elementForModelIndex(prevIdx))
                        || (editor && editor.querySelector('.block[data-model-index="' + prevIdx + '"]'));
                }
                window.isProgrammaticFocus = true;
                // The line as it is on the page NOW: in a long document removing a line can
                // rebuild the mounted window, and the element held here is then not in the page
                // -- the caret went into it and was gone, the next letter typed went nowhere
                // (2026-11-22, as with Delete above). The joined line is model index mi - 1.
                const liveFocus = function () {
                    if (focusEl && focusEl.isConnected) return focusEl;
                    const el = (typeof elementForModelIndex === 'function') ? elementForModelIndex(mi - 1) : null;
                    return el && el.isConnected ? el : null;
                };
                if (liveFocus()) {
                    focusBlock(liveFocus());
                    // Now, not only on the timeout: focusBlock leaves the caret at the END of
                    // the line, and a second Backspace pressed before the timeout (quick hands,
                    // key repeat) deleted the last letter there instead of the next join.
                    if (!joinAt) joinAt = { offset: Math.max(0, visibleLengthOfBlock(liveFocus()) - curLength), pics: 0 };
                    try { placeCaretAtJoin(liveFocus(), joinAt); } catch (err4) {}
                    setTimeout(function () {
                        const f = liveFocus();
                        if (!f) return;
                        try { placeCaretAtJoin(f, joinAt); } catch (err3) {}
                        ensureCaretVisible(f);
                    }, 0);
                }
                updateStats();
                updateOutline();
                HistoryManager.commitEdit();
            }, true);

            // --- A caret never rests where nothing can be typed (2026-11-22) ---------------
            //
            // A rule line ("---", drawn as <hr>) has no place for text, yet the caret could
            // stop on it -- Down from the line above, a click, Delete on the empty line before
            // it -- and what was typed there showed beside the rule and was dropped on save.
            // A table outside its cells, and a picture line with the caret on the block rather
            // than in its paragraph, drew no caret at all. Ed: "the cursor disappears and the
            // next delete or user action is disrupted".
            const isRuleBlock = function (b) {
                return !!(b && b.classList && b.classList.contains('block') && b.querySelector('hr')
                    && !String(b.textContent || '').replace(/[\s ​]/g, ''));
            };
            /** Put the caret somewhere it shows and can type, at the start (or end) of `block`. */
            const landCaretInBlock = function (block, atEnd) {
                if (!block) return false;
                const sel = window.getSelection();
                const put = function (node, off) {
                    const r = document.createRange(); r.setStart(node, off); r.collapse(true);
                    sel.removeAllRanges(); sel.addRange(r); return true;
                };
                const cells = block.querySelectorAll('th, td');
                if (cells.length) {
                    const cell = atEnd ? cells[cells.length - 1] : cells[0];
                    const tw = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
                    const first = tw.nextNode();
                    if (!first) return put(cell, 0);
                    if (!atEnd) return put(first, 0);
                    let last = first; for (let n = tw.nextNode(); n; n = tw.nextNode()) last = n;
                    return put(last, last.nodeValue.length);
                }
                if (isRuleBlock(block)) return false;
                const imgs = block.querySelectorAll('img');
                if (imgs.length && !String(block.textContent || '').replace(/[\s ​]/g, '')) {
                    // A picture line: in its paragraph, beside the picture, so the caret draws.
                    const img = atEnd ? imgs[imgs.length - 1] : imgs[0];
                    const r = document.createRange();
                    if (atEnd) r.setStartAfter(img); else r.setStartBefore(img);
                    r.collapse(true); sel.removeAllRanges(); sel.addRange(r); return true;
                }
                try { setCaretAtOffset(block, atEnd ? (block.textContent || '').length : 0); } catch (eS) { return false; }
                return true;
            };
            /**
             * Backspace at the start of the line after a rule, or Delete at the end of the line
             * before it, removes the rule. Joining made one line of text of the two ("---next").
             * `line` is the index the caret's line has afterwards.
             */
            const removeRuleBeside = function (block, rule, line, atEnd) {
                HistoryManager.beginEdit();
                const el = elementForModelIndex(rule);
                if (el && el.isConnected) removeBlockEl(el); else DocumentModel.removeBlockAt(rule);
                const land = function () {
                    const at = block.isConnected ? block : elementForModelIndex(line);
                    if (!at || !at.isConnected) return;
                    window.isProgrammaticFocus = true;
                    focusBlock(at);
                    landCaretInBlock(at, atEnd);
                };
                land();
                setTimeout(land, 0);
                updateStats();
                updateOutline();
                HistoryManager.commitEdit();
            };
            /** From a rule line, the caret goes to the next line it can be on (or the one before). */
            const stepOffRule = function (rule, forward) {
                const pick = function (dir) {
                    for (let b = dir ? rule.nextElementSibling : rule.previousElementSibling; b;
                         b = dir ? b.nextElementSibling : b.previousElementSibling) {
                        if (!b.classList || !b.classList.contains('block')) continue;
                        if (!isRuleBlock(b)) return b;
                    }
                    return null;
                };
                const to = pick(forward) || pick(!forward);
                if (!to) return false;
                return landCaretInBlock(to, to === pick(!forward) && !pick(forward) ? true : !forward);
            };
            // Which way the caret was travelling: Up / Page Up go back, anything else on. From
            // the key, not from the last caret position -- a Down pressed straight after a click
            // arrives before the click's own selectionchange has.
            let _caretGoingBack = false;
            editor.addEventListener('keydown', function (e) {
                if (e.key === 'ArrowUp' || e.key === 'PageUp') _caretGoingBack = true;
                else if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Delete') _caretGoingBack = e.key === 'ArrowLeft';
            }, true);
            editor.addEventListener('mousedown', function () { _caretGoingBack = false; }, true);
            document.addEventListener('selectionchange', function () {
                try {
                    if (state.mode === 'source' || !editor || !editor.isContentEditable) return;
                    const sel = window.getSelection();
                    if (!sel || !sel.rangeCount || !sel.isCollapsed || !sel.anchorNode || !editor.contains(sel.anchorNode)) return;
                    const block = getAncestorBlock(sel.anchorNode);
                    if (!isRuleBlock(block)) return;
                    stepOffRule(block, !_caretGoingBack);
                } catch (eRule) {}
            });
            // An arrow off the first or last line of what is mounted. In scrolling Preview of a
            // long file the lines sit between two .virt-spacer elements, and the browser's own
            // move off the last line put the caret on the editor itself, after the bottom spacer:
            // no caret drawn, and the next letter went nowhere. Up from there put it before the
            // top spacer, the view scrolled to the top of the file and the window was rebuilt
            // there, caret at the start -- Down from the last line and Up again looped between
            // the two (2026-12-12). Left, Right and Ctrl+arrows did the same at either end.
            // At the end (or start) of the file the caret stays on the line: Down and Ctrl+Down go
            // to its end and Up and Ctrl+Up to its start, as in other editors; Shift extends to
            // there. At a window edge inside the file the next line is mounted first, then the
            // caret goes there.
            const caretLineEdge = function (block, node, off, down) {
                // Is the point on the block's last (down) or first visual line?
                const lines = (function () {
                    const all = document.createRange();
                    all.selectNodeContents(block);
                    return Array.prototype.filter.call(all.getClientRects(), function (r) { return r.height > 0; });
                })();
                if (!lines.length) return true;
                const at = document.createRange();
                at.setStart(node, off); at.collapse(true);
                const rs = at.getClientRects();
                const c = rs.length ? rs[rs.length - 1] : at.getBoundingClientRect();
                if (!c || !c.height) return true;
                const mid = (c.top + c.bottom) / 2;
                if (down) {
                    let lastTop = -Infinity;
                    for (let i = 0; i < lines.length; i++) lastTop = Math.max(lastTop, lines[i].top);
                    return mid >= lastTop;
                }
                let firstBottom = Infinity;
                for (let i = 0; i < lines.length; i++) firstBottom = Math.min(firstBottom, lines[i].bottom);
                return mid <= firstBottom;
            };
            editor.addEventListener('keydown', function onArrowOffMountedEdge(e) {
                try {
                    if (state.mode === 'source' || e.altKey || e.metaKey || e.defaultPrevented) return;
                    if (window.isComposing || e.isComposing || e.keyCode === 229) return;
                    const key = e.key;
                    const vertical = key === 'ArrowDown' || key === 'ArrowUp';
                    if (!vertical && key !== 'ArrowLeft' && key !== 'ArrowRight') return;
                    const down = key === 'ArrowDown' || key === 'ArrowRight';
                    const sel = window.getSelection();
                    if (!sel || !sel.rangeCount || !sel.focusNode || !editor.contains(sel.focusNode)) return;
                    if (!e.shiftKey && !sel.isCollapsed) return;   // the browser collapses a range to its end
                    const block = getAncestorBlock(sel.focusNode);
                    if (!block || block.parentElement !== editor) return;
                    // Only where the browser has no line to go to: the next element is a spacer or nothing.
                    const next = down ? block.nextElementSibling : block.previousElementSibling;
                    if (next && !(next.hasAttribute && next.hasAttribute('data-virt-spacer'))) return;
                    const focusNode = sel.focusNode, focusOff = sel.focusOffset;
                    let leaving;
                    if (vertical && e.ctrlKey) leaving = true;
                    else if (vertical) leaving = caretLineEdge(block, focusNode, focusOff, down);
                    else {
                        const side = document.createRange();
                        side.selectNodeContents(block);
                        if (down) side.setStart(focusNode, focusOff); else side.setEnd(focusNode, focusOff);
                        leaving = side.toString().replace(/[​﻿]/g, '') === '';
                    }
                    if (!leaving) return;
                    const mi = DocumentModel.modelIndexOfEl(block);
                    const n = DocumentModel.blocks.length;
                    const fileEdge = mi < 0 || (down ? mi >= n - 1 : mi <= 0);
                    // A selection across the window edge is left to the browser, as before.
                    if (!fileEdge && (e.shiftKey || !DocumentModel.virtEnabled)) return;
                    e.preventDefault();
                    if (fileEdge) {
                        // Stay on the line: to its end (or start), or stay put if already there.
                        if (e.shiftKey) {
                            const tw = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
                            let first = null, last = null;
                            for (let t = tw.nextNode(); t; t = tw.nextNode()) { if (!first) first = t; last = t; }
                            if (down && last) sel.extend(last, last.nodeValue.length);
                            else if (!down && first) sel.extend(first, 0);
                        } else if (!vertical && !e.ctrlKey) {
                            // Left at the start / Right at the end: nowhere to go.
                        } else {
                            landCaretInBlock(block, down);
                        }
                        return;
                    }
                    // Inside the file, past the mounted lines: mount the next one, then go there.
                    const target = mi + (down ? 1 : -1);
                    try { goToModelBlock(target); } catch (eGo) {}
                    try { focusEditorNoScroll(); } catch (eFo) {}
                    let tries = 0;
                    const attempt = function () {
                        const el = elementForModelIndex(target);
                        if ((el && el.isConnected && landCaretInBlock(el, !down)) || ++tries > 30) return;
                        requestAnimationFrame(attempt);
                    };
                    attempt();
                } catch (eEdgeArrow) {}
            }, true);
            // Up beside a picture. The browser finds no line above a caret that is next to one, and
            // goes to the start of everything mounted: the caret at the top of the file, or in two
            // pages out of the document, and with Shift every line above selected, for the next
            // letter to replace (2026-12-24). Go to the last row of the line above.
            editor.addEventListener('keydown', function onArrowUpFromPicture(e) {
                try {
                    if (e.key !== 'ArrowUp' || state.mode === 'source' || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
                    if (window.isComposing || e.isComposing) return;
                    const sel = window.getSelection();
                    const node = sel && sel.rangeCount ? sel.focusNode : null;
                    if (!node || !editor.contains(node)) return;
                    const block = getAncestorBlock(node);
                    if (!e.shiftKey && getAncestorBlock(sel.anchorNode) !== block) return;
                    if (!block || !block.querySelector('img') || block.querySelector('table')) return;
                    if (!caretLineEdge(block, node, sel.focusOffset, false)) return;
                    let to = block.previousElementSibling;
                    while (to && isRuleBlock(to)) to = to.previousElementSibling;
                    if (!to || !to.classList.contains('block')) return;
                    const at = document.createRange();
                    at.setStart(node, sel.focusOffset); at.collapse(true);
                    const x = (at.getClientRects()[0] || block.getBoundingClientRect()).left;
                    const box = to.getBoundingClientRect();
                    const hit = document.caretRangeFromPoint(Math.min(Math.max(x, box.left + 1), box.right - 1), box.bottom - Math.min(8, box.height / 2));
                    const there = hit && to.contains(hit.startContainer) ? hit : null;
                    e.preventDefault();
                    if (!e.shiftKey) {
                        if (there) sel.collapse(there.startContainer, there.startOffset);
                        else landCaretInBlock(to, true);
                        ensureCaretVisible(to);
                    } else if (there) sel.extend(there.startContainer, there.startOffset);
                    else sel.extend(to, 0);
                } catch (ePic) {}
            }, true);
            // End on a clicked picture, alone on its line, went to the end of the document, for the
            // same reason. It goes after the picture.
            editor.addEventListener('keydown', function onEndOnPicture(e) {
                if (e.key !== 'End' || state.mode === 'source' || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
                const sel = window.getSelection();
                const block = sel && sel.focusNode && editor.contains(sel.focusNode) ? getAncestorBlock(sel.focusNode) : null;
                if (!block || /\S/.test(block.textContent || '') || block.querySelector('table')) return;
                const imgs = block.querySelectorAll('img');
                if (!imgs.length) return;
                const r = document.createRange();
                r.setStartAfter(imgs[imgs.length - 1]);
                e.preventDefault();
                if (e.shiftKey) sel.extend(r.startContainer, r.startOffset);
                else sel.collapse(r.startContainer, r.startOffset);
            }, true);
            // Shift+Ctrl+End / Shift+Ctrl+Home select to the end / start of the FILE. In a long
            // document only a window of it is in the page, and the browser's own selection stopped
            // at that window's edge: Delete then removed nothing (scrolling) or the rest of one
            // chunk (pages), not the rest of the file (2026-11-22). The model points go into the
            // remembered selection (setRememberedSelection), which Delete, typing, cut and copy read.
            // Ctrl+End / Ctrl+Home without Shift had the same limit: the browser put the caret at
            // the window's edge, the view then scrolled, the window was rebuilt and the caret was
            // gone -- the next letter went back where the caret had been (Ctrl+Home) or nowhere
            // (Ctrl+End) (2026-11-22). Go to the file's first / last line and put the caret there.
            editor.addEventListener('keydown', function onCaretToFileEdge(e) {
                try {
                    if (state.mode === 'source' || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.altKey) return;
                    if (e.key !== 'End' && e.key !== 'Home') return;
                    const windowed = !!DocumentModel.virtEnabled || (typeof pageWindowingActive === 'function' && pageWindowingActive());
                    if (!windowed || !DocumentModel.blocks.length) return;
                    const toEnd = e.key === 'End';
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                    try { clearMultiBlockSelFreeze(); } catch (eCl) {}
                    const n = DocumentModel.blocks.length;
                    const target = toEnd ? n - 1 : 0;
                    try { goToModelBlock(target); } catch (eGo) {}
                    try { focusEditorNoScroll(); } catch (eFo) {}
                    // The edge line itself, or the nearest one a caret can rest on (not a rule).
                    // In pages the chunk holding it is mounted a frame or two later: try again then.
                    const land = function () {
                        for (let k = 0; k < 4 && k < n; k++) {
                            const idx = toEnd ? target - k : target + k;
                            const el = elementForModelIndex(idx);
                            if (el && el.isConnected && landCaretInBlock(el, toEnd)) return true;
                        }
                        return false;
                    };
                    let tries = 0;
                    const attempt = function () {
                        if (land() || ++tries > 30) { try { updateStats(); } catch (eSt) {} return; }
                        requestAnimationFrame(attempt);
                    };
                    attempt();
                } catch (eEdge) {}
            }, true);

            editor.addEventListener('keydown', function onSelectToFileEdge(e) {
                try {
                    if (state.mode === 'source' || !e.shiftKey || !(e.ctrlKey || e.metaKey) || e.altKey) return;
                    if (e.key !== 'End' && e.key !== 'Home') return;
                    const windowed = !!DocumentModel.virtEnabled || (typeof pageWindowingActive === 'function' && pageWindowingActive());
                    if (!windowed || typeof setRememberedSelection !== 'function') return;
                    const sel = window.getSelection();
                    if (!sel || !sel.rangeCount || !sel.anchorNode || !editor.contains(sel.anchorNode)) return;
                    // The anchor: a remembered selection's own, else the live anchor as a model point.
                    let a = null;
                    if (typeof _mbSelFreeze !== 'undefined' && _mbSelFreeze && _mbSelFreeze.fromMemory && _mbSelFreeze.anchor
                        && typeof rememberedFreezeStandsForSelection === 'function' && rememberedFreezeStandsForSelection()) {
                        a = { index: _mbSelFreeze.anchor.index, offset: _mbSelFreeze.anchor.offset };
                    } else {
                        const b = getAncestorBlock(sel.anchorNode);
                        const idx = b ? DocumentModel.modelIndexOfEl(b) : -1;
                        if (idx < 0) return;
                        const pre = document.createRange();
                        pre.selectNodeContents(b);
                        pre.setEnd(sel.anchorNode, sel.anchorOffset);
                        a = { index: idx, offset: pre.toString().length };
                    }
                    const last = DocumentModel.blocks.length - 1;
                    const f = e.key === 'End' ? { index: last, offset: -1 } : { index: 0, offset: 0 };
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                    // Show the end it went to, as Ctrl+End / Ctrl+Home do; then select.
                    try { goToModelBlock(f.index); } catch (eGo) {}
                    setRememberedSelection(a, f);
                } catch (eEdge) {}
            }, true);

            // The safety net: anything typed while the caret is still on a rule line goes on
            // the next line, never beside the rule where it would be dropped.
            editor.addEventListener('beforeinput', function onTypeOnRule(e) {
                try {
                    if (state.mode === 'source' || !e.inputType || e.inputType.indexOf('insert') !== 0) return;
                    const sel = window.getSelection();
                    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
                    const block = getAncestorBlock(sel.anchorNode);
                    if (!isRuleBlock(block)) return;
                    e.preventDefault();
                    if (!stepOffRule(block, true)) return;
                    if (e.inputType === 'insertText' && e.data) document.execCommand('insertText', false, e.data);
                } catch (eTr) {}
            }, true);

            // FUNDAMENTAL, same reason as Enter above: only #editor is contenteditable, so
            // a real keydown targets #editor and NEVER reaches a listener on a child .block
            // (children are descendants of the target, not ancestors — nothing propagates
            // down to them). Forward Delete at end of line has to merge the next block in,
            // because the browser cannot merge sibling .block <div>s by itself.
            editor.addEventListener('keydown', function onEditorForwardDeleteCapture(e) {
                if (window.isComposing || e.isComposing || e.keyCode === 229) return;
                if (state.mode === 'source') return;
                if (e.key !== 'Delete') return;
                // Delivery counter: lets the E2E tell 'the key never arrived' (a SendKeys
                // problem) apart from 'the handler ran and did nothing' (a real bug).
                window.__tzDeleteSeen = (window.__tzDeleteSeen || 0) + 1;
                if (e.defaultPrevented) return;
                try {
                    if (e.target && e.target.closest && e.target.closest('#findBar, #tableModal, #helpModal, #aboutModal, #narrHelpModal')) return;
                } catch (err) {}

                const sel = window.getSelection();
                if (!sel || !sel.rangeCount || !sel.isCollapsed) return;      // selection delete: handled elsewhere
                if (!sel.anchorNode || !editor.contains(sel.anchorNode)) return;

                const block = getAncestorBlock(sel.anchorNode);
                if (!block) return;
                if (!isCaretAtEndOfBlock(block)) return;                      // mid-line: browser deletes a character

                const next = block.nextElementSibling;
                const nextMounted = !!(next && next.classList && next.classList.contains('block'));
                const mi = (typeof DocumentModel !== 'undefined')
                    ? DocumentModel.modelIndexOfEl(block) : -1;
                // No next element is the last line of the file only when this block is
                // the last row. At the end of a page the next line is in the model.
                const hasOffscreenNext = !nextMounted && mi >= 0
                    && mi + 1 < DocumentModel.blocks.length;
                if (!nextMounted && !hasOffscreenNext) {
                    // The last line of the file: nothing to pull up -- and not the browser's
                    // to try either. In scrolling Preview of a long file the window's
                    // .virt-spacer follows the last line, and the browser's own Delete put a
                    // space at its end ("KEEP-2999 ", saved).
                    e.preventDefault();
                    return;
                }

                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

                const nextPeek = normalizeBlockRaw(nextMounted ? readBlockRawSafe(next)
                    : ((DocumentModel.blocks[mi + 1] && DocumentModel.blocks[mi + 1].raw) || ''));
                if (wouldBreakMultilineBlock(normalizeBlockRaw(readBlockRawSafe(block)), nextPeek)) return;
                if (normalizeBlockRaw(readBlockRawSafe(block)) !== '' && isThematicBreakLine(nextPeek)) {
                    removeRuleBeside(block, mi + 1, mi, true);
                    return;
                }

                HistoryManager.beginEdit();
                // readBlockRawSafe, NOT a bare data-raw read. data-raw is transiently blank
                // in this editor while the DOM still shows the text; trusting it meant the
                // pulled-up line's content was read as "" and then destroyed when the block
                // was removed. Intermittent, and it ate whole lines when it hit.
                const curRaw = normalizeBlockRaw(readBlockRawSafe(block));
                let tailRaw = nextMounted
                    ? normalizeBlockRaw(readBlockRawSafe(next))
                    : normalizeBlockRaw(
                        (DocumentModel.blocks[mi + 1] && DocumentModel.blocks[mi + 1].raw) || '');
                // Joining onto real text drops the pulled-up line's own marker so we do not
                // get "- one- two". Pulling onto an EMPTY line keeps it, so deleting a blank
                // line above a list leaves the list item intact.
                if (curRaw !== '') {
                    // Only the marker: stripBlockPrefix also trims, and "one" + " two" came out "onetwo".
                    tailRaw = isListLine(tailRaw) ? stripListMarkerKeepBody(tailRaw)
                        : tailRaw.replace(/^#{1,6}\s+/, '').replace(/^>\s+/, '');
                    if (tailRaw == null) tailRaw = '';
                }

                // On the line as drawn, not its Markdown (see Backspace above).
                const joinAt = curRaw === '' ? { offset: 0, pics: 0 } : endOfLinePoint(block);
                writeBlockRaw(block, joinLineRaws(curRaw, tailRaw));
                if (nextMounted) removeBlockEl(next);
                else DocumentModel.removeBlockAt(mi + 1);
                window.isProgrammaticFocus = true;
                // The line as it is on the page NOW. In a long document only a window of it is
                // in the page, and removing the next line can rebuild that window: `block` is
                // then an element no longer in the page, the caret was put inside it, and the
                // selection was simply gone -- the next letter typed went nowhere (Ed,
                // 2026-11-22: "the cursor disappears and the next delete or user action is
                // disrupted", on large documents). The merged line keeps its model index.
                const live = function () {
                    if (block.isConnected) return block;
                    const el = (mi >= 0 && typeof elementForModelIndex === 'function') ? elementForModelIndex(mi) : null;
                    return el && el.isConnected ? el : null;
                };
                try { focusBlock(live() || block); } catch (eF) {}
                // Now as well as on the timeout: a second Delete pressed before it ran
                // found the caret at the START of the line and deleted the first letter.
                // An empty line that took on a table, a picture or a rule: offset 0 of it is
                // no text at all, and the caret drew nowhere (landCaretInBlock, above).
                const placeCaret = function () {
                    const b = live();
                    if (!b) return;
                    if (!joinAt.offset && !joinAt.pics && (b.querySelector('th, td, img') || isRuleBlock(b))) {
                        if (isRuleBlock(b)) stepOffRule(b, true);
                        else landCaretInBlock(b, false);
                    } else placeCaretAtJoin(b, joinAt);
                };
                try { placeCaret(); } catch (err2) {}
                setTimeout(function () {
                    try { placeCaret(); } catch (err) {}
                    const b = live();
                    if (b) ensureCaretVisible(b);
                }, 0);
                updateStats();
                updateOutline();
                HistoryManager.commitEdit();
            }, true);
        }

        /**
         * Split one visual line → one .block.
         * Browser contenteditable often injects <div>line2</div> or <br> inside a single
         * .block. That shows as multiple Preview rows but data-raw / Source is one line
         * (often with lines concatenated). Expand to real sibling .blocks.
         */
        /**
         * Drop trailing empty "lines" that are really browser filler.
         *
         * Chrome puts a bogus <br> inside a block whose text you just deleted, so it stays
         * focusable. That <br> is not content, but the split logic counted it as another
         * visual line — so emptying a line spawned phantom blank blocks below it (delete
         * the last two characters of a line and you got the line back plus two blank ones).
         * A real blank line in this editor is always its own .block, because Enter is
         * intercepted and never leaves a soft break inside a block, so a trailing empty
         * piece is always filler.
         */
        function dropTrailingFillerLines(pieces) {
            if (!pieces) return pieces;
            while (pieces.length > 1 && String(pieces[pieces.length - 1] || '').trim() === '') {
                pieces.pop();
            }
            return pieces;
        }

        function collectVisualLineTexts(block) {
            if (!block) return [''];
            // Fence / table: leave alone
            const attr = block.getAttribute('data-raw');
            if (attr != null && isMultilineBlockRaw(attr)) {
                return [normalizeBlockRaw(attr)];
            }

            const children = Array.prototype.slice.call(block.children || []);
            // Multiple block-level children (Chrome Enter default): each is a line
            if (children.length > 1) {
                const pieces = [];
                for (let i = 0; i < children.length; i++) {
                    const ch = children[i];
                    const tag = (ch.tagName || '').toLowerCase();
                    if (tag === 'br') {
                        pieces.push('');
                        continue;
                    }
                    // Skip nested .block (should not happen)
                    if (ch.classList && ch.classList.contains('block')) continue;
                    const t = String(ch.innerText || ch.textContent || '')
                        .replace(/\u00a0/g, ' ')
                        .replace(/\r\n/g, '\n')
                        .replace(/\n+/g, ' ')
                        .replace(/[ \t]+/g, ' ')
                        .trim();
                    pieces.push(t);
                }
                dropTrailingFillerLines(pieces);
                if (pieces.length > 1) return pieces;
            }

            // <br> soft breaks inside a single child
            const html = block.innerHTML || '';
            if (/<br\s*\/?>/i.test(html)) {
                const t = String(block.innerText || '').replace(/\u00a0/g, ' ');
                const parts = t.split(/\n/).map(function (l) {
                    return String(l).replace(/[ \t]+/g, ' ').trim();
                });
                dropTrailingFillerLines(parts);
                if (parts.length > 1) return parts;
            }

            // Single line: prefer data-raw
            if (attr != null && attr !== '') return [normalizeBlockRaw(attr)];
            const one = String(block.innerText || block.textContent || '')
                .replace(/\u00a0/g, ' ')
                .replace(/\n+/g, ' ')
                .replace(/[ \t]+/g, ' ')
                .trim();
            return [one];
        }

        function expandFragmentedBlock(block) {
            if (!block || !editor || !editor.contains(block)) return null;
            if (state.mode === 'source') return null;
            const attr = block.getAttribute('data-raw');
            if (attr != null && isMultilineBlockRaw(attr)) return null;

            const pieces = collectVisualLineTexts(block);
            if (!pieces || pieces.length <= 1) return null;

            // First piece stays in this block
            writeBlockRaw(block, pieces[0]);
            let prev = block;
            const created = [block];
            for (let i = 1; i < pieces.length; i++) {
                prev = createBlock(pieces[i], prev);
                created.push(prev);
            }
            try { refreshLastGoodDocRaws(); } catch (e) {}
            return created;
        }

        function expandAllFragmentedBlocks() {
            if (!editor || state.mode === 'source') return;
            const blocks = Array.prototype.slice.call(editor.querySelectorAll('.block'));
            for (let i = 0; i < blocks.length; i++) {
                // Query again — previous expand inserts siblings
                expandFragmentedBlock(blocks[i]);
            }
        }

        /** Enter: always a new sibling .block (never browser soft-break inside current). */
        /**
         * Keep the caret's line inside the scroll viewport.
         *
         * Nothing did this outside typewriter mode, so pressing Enter at the bottom of the
         * window pushed the new line below the fold: the caret was off screen and you could
         * carry on typing with no visible change. Every editor scrolls to follow the caret.
         */
        function ensureCaretVisible(block) {
            try {
                if (!block || state.mode === 'source') return;
                if (state.typewriterMode) { applyTypewriterScroll(true); return; }
                const container = mainContainer;
                if (!container) return;

                const cRect = container.getBoundingClientRect();
                const bRect = block.getBoundingClientRect();
                // Pages (2-Col, two-page): the view does not scroll, it turns. A caret on a page
                // not on screen -- after a long paste it is pages on -- turns to that page
                // (Ed, 2026-11-26: the view stayed on the old page).
                if (typeof isPaginatedLayout === 'function' && isPaginatedLayout()) {
                    let q = bRect;
                    try {
                        const s = window.getSelection();
                        if (s && s.rangeCount && block.contains(s.anchorNode)) {
                            const r = s.getRangeAt(0).cloneRange(); r.collapse(true);
                            q = r.getClientRects()[0] || bRect;
                        }
                    } catch (eQ) {}
                    const off = q.right <= cRect.left || q.left >= cRect.right || q.bottom <= cRect.top || q.top >= cRect.bottom;
                    if (off && typeof twoColPageOfElement === 'function' && typeof PageMap !== 'undefined' && PageMap.gotoLocal) {
                        const lp = twoColPageOfElement(block);
                        if (lp != null) PageMap.gotoLocal(lp);
                    }
                    return;
                }
                const margin = 28;   // a little breathing room, not flush against the edge

                if (bRect.bottom > cRect.bottom - margin) {
                    container.scrollTop += bRect.bottom - (cRect.bottom - margin);
                } else if (bRect.top < cRect.top + margin) {
                    container.scrollTop -= (cRect.top + margin) - bRect.top;
                }
            } catch (e) {}
        }

        /**
         * What Enter carries down to the new line, as Markdown. It was the range's plain text,
         * so everything after the caret lost its bold, italics and code, a link lost its
         * address, and an image was deleted. Plain text stays exactly as it was: the
         * serializer is only for a tail that has marks to keep.
         */
        function tailRangeToMarkdown(tailRange) {
            // Preview shows edge spaces and runs of them as no-break spaces, and those went into the
            // file: Enter in "one two  " saved the carried half with two U+00A0 (2026-12-24). As the
            // line has them where its end is this text, so one that is in the file stays; else spaces.
            let raw = '';
            try { raw = normalizeBlockRaw(readBlockRawSafe(getAncestorBlock(tailRange.startContainer))); } catch (eR) {}
            const asWritten = function (s) {
                const plain = String(s).replace(/\u00a0/g, ' ');
                const end = s.length && s.length <= raw.length ? raw.slice(raw.length - s.length) : '';
                return end && end.replace(/\u00a0/g, ' ') === plain ? end : plain;
            };
            const text = tailRange.toString();
            const box = document.createElement('div');
            box.appendChild(tailRange.cloneContents());
            // At the end of bold the copy starts with an empty <strong>: "****" on the new line.
            removeEmptyInlineMarks(box);
            if (!box.querySelector('strong,b,em,i,del,s,strike,code,a,img')) return asWritten(text);
            // The clone keeps the block's own wrappers (<h1>, <ul><li>, <blockquote>...), and
            // the tail is a plain new line: take what is inside them.
            let inner = box;
            for (;;) {
                const kids = Array.prototype.filter.call(inner.childNodes, function (k) {
                    return !(k.nodeType === 3 && !k.nodeValue);
                });
                const only = kids.length === 1 && kids[0].nodeType === 1 ? kids[0] : null;
                if (!only || !/^(P|H[1-6]|BLOCKQUOTE|UL|OL|LI|DIV)$/.test(only.tagName)
                    && !(only.classList && only.classList.contains('task-text'))) break;
                inner = only;
            }
            const holder = document.createElement('div');
            const p = document.createElement('p');
            p.innerHTML = inner.innerHTML;
            holder.appendChild(p);
            const md = blockHtmlToMarkdown(holder);
            // The serializer drops a line's own leading space; here it is typed text. Read from
            // the first text node only: the range's text runs straight past an image.
            // A space at the start of a bold word's rest counts too; one inside code stays in the code.
            let firstLeaf = inner.firstChild;
            while (firstLeaf && firstLeaf.nodeType === 1 && firstLeaf.tagName !== 'CODE' && firstLeaf.firstChild) firstLeaf = firstLeaf.firstChild;
            const firstText = firstLeaf && firstLeaf.nodeType === 3 ? firstLeaf.nodeValue : '';
            const lead = (firstText.match(/^[ \t ]*/) || [''])[0].replace(/ /g, ' ');
            return asWritten(lead + String(md == null ? '' : md).replace(/^[ \t]+/, ''));
        }

        /**
         * After a new numbered item: the items below it at its level move up one, until the
         * numbers no longer collide. A list that skips numbers keeps its gaps, and nested items
         * and the file beyond the list are not touched.
         */
        function renumberOrderedListAfter(block) {
            const at = parseListLine(block.getAttribute('data-raw'));
            if (!at || at.kind !== 'ol') return;
            const mi = DocumentModel.modelIndexOfEl(block);
            if (mi < 0) return;
            let prevNum = at.num;
            for (let i = mi + 1; i < DocumentModel.blocks.length; i++) {
                const r = DocumentModel.blocks[i].raw;
                const p = parseListLine(r);
                if (!p || p.indent < at.indent) break;
                if (p.indent > at.indent) continue;
                if (p.kind !== 'ol' || p.num > prevNum) break;
                prevNum = prevNum + 1;
                const numbered = r.replace(/^([ \t]*)\d+/, '$1' + prevNum);
                const el = editor && editor.querySelector('.block[data-model-index="' + i + '"]');
                if (el) writeBlockRaw(el, numbered);
                else DocumentModel.setBlockRaw(i, numbered);
            }
        }

        /**
         * Enter inside a code block is a new line of code. It used to split the block, close
         * the fence at the caret and carry the rest out as one line of plain text. Enter on an
         * empty last line leaves the block, which is the keyboard's way out of it.
         */
        function enterInCodeBlock(block, range, opts) {
            const skipHistory = !!(opts && opts.skipHistory);
            const code = block.querySelector('pre code') || block.querySelector('pre');
            if (!code || !code.contains(range.startContainer) || !code.contains(range.endContainer)) return false;
            const before = document.createRange();
            before.selectNodeContents(code);
            before.setEnd(range.startContainer, range.startOffset);
            const start = before.toString().length;
            const end = start + range.toString().length;
            const text = code.textContent || '';
            const lines = normalizeBlockRaw(readBlockRawSafe(block)).split('\n');
            const open = lines[0];
            const last = lines[lines.length - 1];
            const closed = tzFenceRawClosed(lines.join('\n'));
            const rawOf = function (t) { return open + '\n' + t + (closed ? '\n' + last : ''); };
            const leaving = range.collapsed && start === text.length && /\n$/.test(text);

            if (!skipHistory) HistoryManager.beginEdit();
            let caret = start + 1;
            if (leaving) {
                writeBlockRaw(block, rawOf(text.slice(0, -1)));
                const below = createBlock('', block);
                window.isProgrammaticFocus = true;
                focusBlock(below);
                // A Range, as in handleEnterAtBlock: an empty block has no text node to offset into.
                const r = document.createRange();
                r.selectNodeContents(below);
                r.collapse(true);
                const s = window.getSelection();
                s.removeAllRanges();
                s.addRange(r);
                ensureCaretVisible(below);
            } else {
                writeBlockRaw(block, rawOf(text.slice(0, start) + '\n' + text.slice(end)));
                window.isProgrammaticFocus = true;
                focusBlock(block);
                const place = function () {
                    const c = block.querySelector('pre code') || block.querySelector('pre');
                    const t = c && c.firstChild;
                    if (!t || t.nodeType !== 3) return;
                    const r = document.createRange();
                    r.setStart(t, Math.min(caret, t.nodeValue.length));
                    r.collapse(true);
                    const s = window.getSelection();
                    s.removeAllRanges();
                    s.addRange(r);
                };
                place();
                const codeText = function () { const c = block.querySelector('pre'); return c ? c.textContent : ''; };
                const typed = codeText();
                setTimeout(function () {
                    // A long file may have drawn this block again since, and kept the caret: placing
                    // it in the old one left none at all, and what was typed next was lost. The same
                    // when another key has come first.
                    if (!block.isConnected || codeText() !== typed) return;
                    try { place(); ensureCaretVisible(block); } catch (e) {}
                }, 0);
            }
            try { refreshLastGoodDocRaws(); } catch (e2) {}
            if (!skipHistory) HistoryManager.commitEdit();
            updateStats();
            return true;
        }

        /**
         * Text typed once the caret has fallen out of the cells. It paints on the
         * table's edge and the cell serializer never saves it. Lift it out and
         * drop the nodes so the next render cannot throw it away.
         */
        function cellFromSelection(sel) {
            try {
                if (!sel || !sel.anchorNode) return null;
                const node = sel.anchorNode;
                const el = node.nodeType === 1 ? node : node.parentElement;
                return el && el.closest ? el.closest('td, th') : null;
            } catch (e) { return null; }
        }

        function takeStrayAroundTable(block) {
            // Anything in the block that is not a cell. The browser parks the caret
            // there once Arrow Down has left the last row, and it will also insert
            // the typed letters inside the table but outside td/th. Cell text stays.
            let text = '';
            function absorb(node) {
                if (!node || !node.parentNode) return;
                if (node.nodeType === 3) text += node.nodeValue || '';
                else text += node.textContent || '';
                node.parentNode.removeChild(node);
            }
            function walkStray(parent) {
                const kids = Array.prototype.slice.call(parent.childNodes);
                for (let i = 0; i < kids.length; i++) {
                    const n = kids[i];
                    if (n.nodeType === 3) { absorb(n); continue; }
                    if (n.nodeType !== 1) continue;
                    const tag = n.tagName;
                    if (tag === 'TD' || tag === 'TH') continue;
                    if (tag === 'TABLE' || tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT'
                        || tag === 'TR' || tag === 'COLGROUP' || tag === 'COL'
                        || (n.classList && n.classList.contains('table-wrapper'))) {
                        walkStray(n);
                        continue;
                    }
                    absorb(n);
                }
            }
            walkStray(block);
            return String(text).replace(/\u00a0/g, ' ').replace(/[\u200B\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
        }

        function placeCaretEdge(block, atEnd) {
            if (!block) return;
            window.isProgrammaticFocus = true;
            try { focusBlock(block); } catch (eF) {}
            try {
                const sel = window.getSelection();
                const range = document.createRange();
                range.selectNodeContents(block);
                range.collapse(!atEnd);
                sel.removeAllRanges();
                sel.addRange(range);
            } catch (eC) {}
            try { ensureCaretVisible(block); } catch (eV) {}
        }

        /**
         * Leave a table for a real paragraph. Downward is the paragraph after it;
         * upward is the one before. A table that is the last block grows one, because
         * that is the only way out. Stray text already typed in the gap becomes that
         * paragraph, since it was never part of the table.
         */
        function leaveTable(block, downward, opts) {
            if (!block) return null;
            const skipHistory = !!(opts && opts.skipHistory);
            const before = skipHistory ? null : getMarkdownContent(false);
            const stray = takeStrayAroundTable(block);
            let target = null;
            if (downward) {
                const next = block.nextElementSibling;
                const nextIsBlock = !!(next && next.classList && next.classList.contains('block'));
                if (stray) target = createBlock(stray, block);
                else if (nextIsBlock) target = next;
                else target = createBlock('', block);
                placeCaretEdge(target, !!stray);
            } else {
                const prev = block.previousElementSibling;
                const prevIsBlock = !!(prev && prev.classList && prev.classList.contains('block'));
                if (prevIsBlock) {
                    if (stray) target = createBlock(stray, prev);
                    else target = prev;
                    placeCaretEdge(target, true);
                } else if (!DocumentModel.virtEnabled
                    && !(typeof pageWindowingActive === 'function' && pageWindowingActive())) {
                    target = createBlock(stray, block);
                    if (target && target.parentNode) editor.insertBefore(target, block);
                    try { DocumentModel.rebuildFromFullDom(); } catch (eR) {}
                    placeCaretEdge(target, !!stray);
                } else {
                    target = createBlock(stray, block);
                    placeCaretEdge(target, !!stray);
                }
            }
            try { refreshLastGoodDocRaws(); } catch (eG) {}
            _contentCache = null;
            if (!skipHistory && before != null && typeof HistoryManager !== 'undefined') {
                try {
                    const after = getMarkdownContent(false);
                    if (after !== before) HistoryManager.recordEditPair(before, after);
                } catch (eH) {}
            }
            try { if (typeof updateStats === 'function') updateStats(); } catch (eS) {}
            return target;
        }

        /** Where a collapsed caret is on screen. On an empty line of a cell (between two
         *  <br>s) the range has no box at all, and that read as "on the cell's edge", so Up
         *  and Down jumped out of the cell (Ed, 2026-12-09); the <br> the line ends with
         *  has the line's box. */
        function tableCaretRect(range) {
            const rs = range.getClientRects();
            if (rs && rs.length && rs[0].height) return rs[0];
            const b = range.getBoundingClientRect();
            if (b && b.height) return b;
            const c = range.startContainer, o = range.startOffset;
            let br = null;
            if (c.nodeType === 1) br = c.childNodes[o] || null;
            else if (o >= (c.nodeValue || '').length) br = c.nextSibling;
            if (br && br.nodeName === 'BR') {
                const r = br.getBoundingClientRect();
                if (r && r.height) return r;
            }
            return b;
        }

        /** Caret on the first or last visual line of a cell. One line always is. */
        function caretOnTableEdgeLine(cell, downward) {
            try {
                const sel = window.getSelection();
                if (!sel || !sel.rangeCount) return true;
                const rect = tableCaretRect(sel.getRangeAt(0));
                if (!rect || !rect.height) return true;
                // Measured against the cell's own lines of text, not its box: a one-line cell
                // beside a taller one is centred in a box taller than its text, and measuring
                // against the box called its only line not the last (Down went sideways).
                const all = document.createRange();
                all.selectNodeContents(cell);
                const lines = Array.prototype.filter.call(all.getClientRects(), function (r) { return r.height > 0; });
                if (!lines.length) return true;
                let top = lines[0].top, bottom = lines[0].bottom;
                for (let i = 1; i < lines.length; i++) { top = Math.min(top, lines[i].top); bottom = Math.max(bottom, lines[i].bottom); }
                const gap = downward ? (bottom - rect.bottom) : (rect.top - top);
                return gap < rect.height * 0.75;
            } catch (e) { return true; }
        }

        /** Does the range start in one table cell and end in another? */
        function rangeCrossesTableCells(range) {
            try {
                const cellOf = function (n) {
                    const el = n && (n.nodeType === 1 ? n : n.parentElement);
                    return el && el.closest ? el.closest('td, th') : null;
                };
                const a = cellOf(range.startContainer), b = cellOf(range.endContainer);
                return !!((a || b) && a !== b);
            } catch (e) { return false; }
        }

        /** The marker a new line in this quote starts with ("> ", "> > "), or '' when the
         *  line is not a quote. A callout's header gives "> ": its body is a quote. */
        function quoteContinuation(raw) {
            const m = String(raw == null ? '' : raw).match(/^((?:>[ \t]?)+)/);
            if (!m) return '';
            const p = m[1].replace(/[ \t]+$/, '');
            return p.split('>').slice(1).map(function () { return '>'; }).join(' ') + ' ';
        }

        /**
         * Shift+Enter in a table cell: a line break at the caret, saved as "<br>". A break at the
         * very end of a cell shows no new line until something follows it, so a placeholder
         * <br> (the browser's own kind, saved as nothing) holds the empty line for the caret.
         */
        function tableCellLineBreak(block, sel, skipHistory) {
            if (!skipHistory) HistoryManager.beginEdit();
            try {
                const range = sel.getRangeAt(0);
                // A space beside a line break is one the browser does not show, and Backspace
                // over the break took it too ("Wred Kpicked" came back "WredKpicked"). As a
                // no-break space it shows, and it saves as the space it was.
                const tn = range.startContainer;
                if (tn && tn.nodeType === 3) {
                    const v = tn.nodeValue, o = range.startOffset;
                    const keep = function (i) { return v.charAt(i) === ' ' ? ' ' : v.charAt(i); };
                    if ((o > 0 && v.charAt(o - 1) === ' ') || v.charAt(o) === ' ') {
                        tn.nodeValue = v.slice(0, Math.max(0, o - 1)) + (o > 0 ? keep(o - 1) : '') + (o < v.length ? keep(o) : '') + v.slice(o + 1);
                        range.setStart(tn, o);
                        range.collapse(true);
                    }
                }
                const br = document.createElement('br');
                br.setAttribute('data-md-br', '<br>');
                range.insertNode(br);
                const cell = br.parentElement && br.parentElement.closest('td, th');
                let after = br.nextSibling;
                while (after && after.nodeType === 3 && !after.nodeValue) after = after.nextSibling;
                if (!after && cell) { after = document.createElement('br'); br.parentNode.appendChild(after); }
                const r = document.createRange();
                r.setStartAfter(br);
                r.collapse(true);
                sel.removeAllRanges();
                sel.addRange(r);
                const tRaw = blockHtmlToMarkdown(block);
                if (tRaw != null) {
                    block.setAttribute('data-raw', tRaw);
                    const ti = DocumentModel.modelIndexOfEl(block);
                    if (ti >= 0) DocumentModel.setBlockRaw(ti, tRaw);
                }
            } catch (eBr) {}
            if (!skipHistory) HistoryManager.commitEdit();
            updateStats();
        }

        function handleEnterAtBlock(block, shiftKey, opts) {
            if (!block) return;
            const skipHistory = !!(opts && opts.skipHistory);
            const sel = window.getSelection();
            const selInBlock = !!(sel && sel.rangeCount > 0 && block.contains(sel.getRangeAt(0).startContainer)
                && block.contains(sel.getRangeAt(0).endContainer));
            const wasCollapsed = !!(sel && sel.isCollapsed);
            if (selInBlock && block.querySelector('pre') && enterInCodeBlock(block, sel.getRangeAt(0), opts)) return;
            // A table is one block, and splitting it destroyed it. Tab moves between cells;
            // Enter with a selection deletes the selected range inside the cell without splitting.
            // A collapsed caret that is not in a cell has already fallen out of the grid
            // (Arrow Down off the last row does this) and Enter has to leave, or the
            // caret stays on the border forever.
            if (selInBlock && block.querySelector('table')) {
                let inCell = false;
                try {
                    const node = sel.anchorNode;
                    const el = node && (node.nodeType === 1 ? node : node.parentElement);
                    inCell = !!(el && el.closest && el.closest('td, th'));
                } catch (eCell) {}
                if (!inCell) {
                    leaveTable(block, true);
                    return;
                }
                // Enter goes to the same column of the next row, adding one after the last;
                // Shift+Enter, Ctrl+Enter or Alt+Enter breaks the line inside the cell, saved
                // as "<br>" (Ed, 2026-12-09). With text selected in one cell, the break replaces
                // it, as the table bar's button does.
                const cellBreak = shiftKey || !!(opts && opts.cellBreak);
                if (wasCollapsed && !cellBreak) { tableEnterNavigate(); return; }
                if (wasCollapsed) { tableCellLineBreak(block, sel, skipHistory); return; }
                if (cellBreak && !rangeCrossesTableCells(sel.getRangeAt(0))) {
                    if (!skipHistory) HistoryManager.beginEdit();
                    try {
                        const rb = sel.getRangeAt(0);
                        rb.deleteContents(); rb.collapse(true);
                        sel.removeAllRanges(); sel.addRange(rb);
                        tableCellLineBreak(block, sel, true);
                    } catch (eB) {}
                    if (!skipHistory) HistoryManager.commitEdit();
                    return;
                }
                if (!skipHistory) HistoryManager.beginEdit();
                try {
                    const rt = sel.getRangeAt(0);
                    if (rangeCrossesTableCells(rt)) {
                        // As the Delete key does: cells are emptied and stay in their columns.
                        // deleteContents removed the cells themselves, so what was left of
                        // the row moved one column to the left.
                        document.execCommand('delete');
                    } else {
                        rt.deleteContents();
                        rt.collapse(true);
                        sel.removeAllRanges();
                        sel.addRange(rt);
                    }
                } catch (eT) {}
                try {
                    const tRaw = blockHtmlToMarkdown(block);
                    if (tRaw != null) {
                        block.setAttribute('data-raw', tRaw);
                        if (typeof DocumentModel !== 'undefined') {
                            const ti = DocumentModel.modelIndexOfEl(block);
                            if (ti >= 0) DocumentModel.setBlockRaw(ti, tRaw);
                        }
                    }
                } catch (eTm) {}
                if (!skipHistory) HistoryManager.commitEdit();
                updateStats();
                return;
            }

            // Enter on a list item with nothing in it ends the list, as in Source: the empty
            // marker goes and the caret moves to a new line below. It used to push the empty
            // bullet down and add another ("- " / "- "), so a list could not be left by Enter.
            if (selInBlock && wasCollapsed && !shiftKey) {
                const whole0 = normalizeBlockRaw(readBlockRawSafe(block));
                const lp0 = parseListLine(whole0);
                if (lp0 && !String(lp0.body || '').trim()) {
                    if (!skipHistory) HistoryManager.beginEdit();
                    writeBlockRaw(block, '');
                    const after = createBlock('', block);
                    window.isProgrammaticFocus = true;
                    focusBlock(after);
                    try {
                        const r0 = document.createRange();
                        r0.selectNodeContents(after);
                        r0.collapse(true);
                        const s0 = window.getSelection();
                        s0.removeAllRanges();
                        s0.addRange(r0);
                    } catch (eC0) {}
                    ensureCaretVisible(after);
                    try { refreshLastGoodDocRaws(); } catch (eR0) {}
                    if (!skipHistory) HistoryManager.commitEdit();
                    updateStats();
                    return;
                }
                // The same for a quote or callout line with nothing on it (">" or "> "):
                // Enter leaves the quote, as it leaves a list (Ed, 2026-11-21).
                if (/^(?:>[ \t]?)+$/.test(whole0)) {
                    if (!skipHistory) HistoryManager.beginEdit();
                    writeBlockRaw(block, '');
                    const afterQ = createBlock('', block);
                    window.isProgrammaticFocus = true;
                    focusBlock(afterQ);
                    try {
                        const rq = document.createRange();
                        rq.selectNodeContents(afterQ);
                        rq.collapse(true);
                        const sq = window.getSelection();
                        sq.removeAllRanges();
                        sq.addRange(rq);
                    } catch (eCq) {}
                    ensureCaretVisible(afterQ);
                    try { refreshLastGoodDocRaws(); } catch (eRq) {}
                    if (!skipHistory) HistoryManager.commitEdit();
                    updateStats();
                    return;
                }
            }

            // At the start of a line the whole line moves down, marker and all. It used to
            // leave "# " or "> " behind and carry the words down as a plain paragraph.
            let wholeLine = null;
            if (selInBlock && wasCollapsed && isCaretAtStartOfBlock(block)) {
                const whole = normalizeBlockRaw(readBlockRawSafe(block));
                if (whole.trim() && !isMultilineBlockRaw(whole)) wholeLine = whole;
            }

            if (!skipHistory) HistoryManager.beginEdit();
            if (selInBlock && !wasCollapsed) {
                try {
                    const rd = sel.getRangeAt(0);
                    rd.deleteContents();
                    rd.collapse(true);
                    // Enter over a bold word split its empty bold in two: "a ****" and "**** e".
                    removeEmptyInlineMarks(block);
                    sel.removeAllRanges();
                    sel.addRange(rd);
                } catch (eDel) {}
            }
            let afterText = '';
            if (wholeLine !== null) {
                afterText = wholeLine;
            } else if (sel && sel.rangeCount > 0) {
                try {
                    const range = sel.getRangeAt(0);
                    if (block.contains(range.endContainer)) {
                        const tailRange = range.cloneRange();
                        tailRange.selectNodeContents(block);
                        tailRange.setStart(range.endContainer, range.endOffset);
                        afterText = tailRangeToMarkdown(tailRange);
                        tailRange.deleteContents();
                    }
                } catch (err) {}
            }

            // Sync current block raw from DOM after split
            let raw = block.getAttribute('data-raw');
            if (wholeLine !== null) {
                const wl = parseListLine(wholeLine);
                raw = wl ? formatListLine(Object.assign({}, wl, { body: '', checked: false })) : '';
                // Inside a quote -- the line above is part of it, as in a callout's body --
                // the line left behind is an empty quote line, so the box is not cut in two.
                // Where the quote starts on this line, a plain blank line goes above it, as
                // before: that is a new paragraph before the quote.
                if (!wl && quoteContinuation(wholeLine)) {
                    let above = '';
                    try {
                        const mi = DocumentModel.modelIndexOfEl(block);
                        if (mi > 0 && DocumentModel.blocks[mi - 1]) above = String(DocumentModel.blocks[mi - 1].raw || '');
                    } catch (eAb) {}
                    if (/^>/.test(above)) raw = quoteContinuation(wholeLine);
                }
                // The line it pushes down is the next number.
                if (wl && wl.kind === 'ol') wholeLine = wholeLine.replace(/^([ \t]*)\d+/, '$1' + (wl.num + 1));
            } else if (raw == null || raw === '') {
                raw = blockHtmlToMarkdown(block);
            } else {
                // Re-read DOM for left part
                try {
                    const leftMd = blockHtmlToMarkdown(block);
                    if (leftMd != null) raw = leftMd;
                } catch (e) {}
            }
            raw = coerceBlockRaw(raw);
            writeBlockRaw(block, raw);

            let nextRaw = afterText;
            if (!shiftKey && !String(afterText || '').trim()) {
                const lp = parseListLine(raw);
                if (lp) {
                    if (lp.kind === 'ol') {
                        nextRaw = formatListLine({
                            indent: lp.indent,
                            kind: 'ol',
                            num: (lp.num || 1) + 1,
                            body: ''
                        });
                    } else if (lp.kind === 'task') {
                        nextRaw = formatListLine({
                            indent: lp.indent,
                            kind: 'task',
                            checked: false,
                            body: ''
                        });
                    } else {
                        nextRaw = formatListLine({
                            indent: lp.indent,
                            kind: 'ul',
                            bullet: lp.bullet || '-',
                            body: ''
                        });
                    }
                } else if (quoteContinuation(raw)) {
                    // Enter at the end of a quote or callout line (its header included)
                    // goes on in the quote, as Enter goes on in a list (Ed, 2026-11-21).
                    nextRaw = quoteContinuation(raw);
                } else {
                    nextRaw = '';
                }
            } else {
                nextRaw = coerceBlockRaw(afterText);
                // Split inside a quote line: the second half stays in the quote.
                if (!shiftKey && wholeLine === null && quoteContinuation(raw) && !/^>/.test(nextRaw)) {
                    nextRaw = quoteContinuation(raw) + String(nextRaw).replace(/^[ \t]+/, '');
                }
                // Split inside a list item: the second half is the next item, with the same
                // marker and indent ("- one|two" -> "- one" / "- two"). It used to come out
                // as a plain paragraph. Shift+Enter still gives a line without a marker.
                if (!shiftKey && wholeLine === null) {
                    const lpH = parseListLine(raw);
                    if (lpH && !parseListLine(nextRaw)) {
                        // The marker brings its own space. The carried text's leading spaces
                        // are not shown after a marker, so "- " + " bullet" looked like
                        // "bullet" while the caret sat after the hidden space: a letter typed
                        // next ran into the word ("Ybullet").
                        nextRaw = formatListLine(Object.assign({}, lpH, {
                            num: lpH.kind === 'ol' ? (lpH.num || 1) + 1 : lpH.num,
                            checked: false,
                            body: String(nextRaw).replace(/^[ \t]+/, '')
                        }));
                    }
                }
            }

            const newBlock = createBlock(wholeLine !== null ? wholeLine : nextRaw, block);
            try { renumberOrderedListAfter(newBlock); } catch (eNum) {}
            // Caret goes to the START of text carried down by the split — that is where the
            // split point now is. It used to always land at the END, so pressing Enter at
            // the beginning of a line pushed the line down and dumped the caret after it;
            // a second Enter then split at the end and produced a blank line below as well.
            // A synthesised list marker ("- ", "2. ") is the exception: there you want the
            // caret after the marker, ready to type.
            const carriedText = String(afterText || '').length > 0;
            window.isProgrammaticFocus = true;
            focusBlock(newBlock);

            // Place the caret with a Range, not setCaretAtOffset: a brand-new empty block
            // has no text node, so offset-based placement silently did nothing and the
            // caret stayed on the original line — Enter appeared to "just move the cursor".
            // collapse(true) = start of text carried down; collapse(false) = after a
            // synthesised list marker.
            try {
                const caretRange = document.createRange();
                // In a task item, after the checkbox: before it, what you type next is lost.
                caretRange.selectNodeContents(newBlock.querySelector('.task-text') || newBlock);
                caretRange.collapse(carriedText);
                const caretSel = window.getSelection();
                caretSel.removeAllRanges();
                caretSel.addRange(caretRange);
            } catch (e3) {
                focusBlock(newBlock, carriedText ? 0 : (nextRaw || '').length);
            }
            ensureCaretVisible(newBlock);
            try { refreshLastGoodDocRaws(); } catch (e2) {}
            if (!skipHistory) HistoryManager.commitEdit();
            // updateStats schedules the outline (and with it the chapter label) 250 ms on.
            // Calling updateOutline here as well rebuilt the outline and re-measured every
            // laid-out block for the chapter label on every Enter: ~19 ms of a 64 ms Enter in
            // 2-Col (measured 2026-09-29).
            updateStats();
        }

        /**
         * Lines after `el`, a block the model knows, all at once: the page is drawn one time.
         * Returns the last one's element, or null when it is outside the part that is mounted.
         */
        function createBlocksAfter(el, raws) {
            const at = DocumentModel.modelIndexOfEl(el);
            const last = DocumentModel.insertBlocksAfterIndex(at, raws);
            if (DocumentModel.virtEnabled) {
                mountVirtWindow(true);
                return elementForModelIndex(last);
            }
            const all = document.createDocumentFragment();
            raws.forEach(function (raw, k) { all.appendChild(createPreviewBlockEl(coerceBlockRaw(raw), false, at + 1 + k)); });
            const end = all.lastChild;
            editor.insertBefore(all, el.nextSibling);
            reindexMountedBlocks();
            return end;
        }

        function createBlock(rawText, insertAfter = null) {
            const block = document.createElement('div');
            block.className = 'block';
            const initialRaw = coerceBlockRaw(rawText == null ? '' : rawText);
            block.setAttribute('data-raw', initialRaw);

            renderBlockPreview(block, initialRaw);

            if (insertAfter && insertAfter.nextSibling) {
                editor.insertBefore(block, insertAfter.nextSibling);
            } else if (insertAfter) {
                editor.appendChild(block);
            } else {
                editor.appendChild(block);
            }

            // Keep DocumentModel in sync with structural insert (Enter, expand, …).
            try {
                let afterIdx = DocumentModel.modelIndexOfEl(insertAfter);
                const partialPage = typeof pageWindowingActive === 'function' && pageWindowingActive();
                // DOM order is the model order only when the whole document is mounted.
                if (afterIdx < 0 && insertAfter && editor && !partialPage) {
                    const all = editor.querySelectorAll('.block');
                    afterIdx = Array.prototype.indexOf.call(all, insertAfter);
                }
                let newIdx = -1;
                if (afterIdx >= 0) {
                    newIdx = DocumentModel.insertBlockAfterIndex(afterIdx, initialRaw);
                    block.setAttribute('data-model-index', String(newIdx));
                    if (DocumentModel.virtEnabled) mountVirtWindow(true);
                    else reindexMountedBlocks();
                } else if (partialPage) {
                    // A missing index must not rebuild the model from one window.
                    // Appending keeps the rest of the file.
                    newIdx = DocumentModel.insertBlockAfterIndex(-1, initialRaw);
                    block.setAttribute('data-model-index', String(newIdx));
                } else if (!DocumentModel.virtEnabled) {
                    DocumentModel.rebuildFromFullDom();
                } else {
                    // Virt without index: append to model end
                    DocumentModel.blocks.push({ id: DocumentModel._nextId++, raw: initialRaw });
                    newIdx = DocumentModel.blocks.length - 1;
                    block.setAttribute('data-model-index', String(newIdx));
                    mountVirtWindow(true);
                }
                if (DocumentModel.virtEnabled && newIdx >= 0) {
                    const mounted = typeof elementForModelIndex === 'function'
                        ? elementForModelIndex(newIdx)
                        : editor.querySelector('.block[data-model-index="' + newIdx + '"]');
                    if (mounted) return mounted;
                }
            } catch (eM) {}

            return block;
        }

        /**
         * The Markdown for a block after an edit: what was edited, and the rest of the line as
         * it was written.
         *
         * blockDomToMarkdown rebuilds a line from what is on screen, and the screen does not
         * hold everything the line says (a run of spaces, a marker's spacing, a form nobody
         * has thought of yet). So this works out what the edit actually changed, by comparing
         * with what the same line gives before the edit, and applies only that to the original.
         * If the screen did not change, neither does the line. This is what kept the next
         * "lost on any edit" bug from needing its own fix (2026-10-30).
         */
        function blockHtmlToMarkdown(block) {
            const out = blockDomToMarkdown(block);
            try {
                const raw = block.getAttribute('data-raw');
                if (!raw || raw === out) { block._tzSaid = { raw: out, out: out }; return out; }
                if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub') return out;
                // A long file is on screen as plain text before it is formatted; compare like with like.
                // Against the formatted line, a save in that moment lost a line's leading spaces.
                const plain = block.hasAttribute('data-tz-paint') && !block.firstElementChild;
                // Typed since it was last drawn: what the screen said when this Markdown was made from
                // it, not a fresh drawing of it. A line of only spaces draws as an empty one, so its
                // spaces counted as newly typed at every key and every word count, and were added
                // again each time (two spaces and two Backspaces saved up to seven, 2026-12-24).
                const said = block._tzSaid;       // forgotten when the line is redrawn (renderBlockPreview)
                const before = said && said.raw === raw ? said.out : blockDomToMarkdown(createPreviewBlockEl(raw, plain));
                const next = before === raw ? out       // the screen holds the whole line: nothing to keep
                    : before === out ? raw              // the screen did not change
                    : applyEditToRaw(raw, before, out);
                block._tzSaid = { raw: next, out: out };
                return next;
            } catch (e) { return out; }
        }

        /**
         * Apply the change from `before` to `after` onto `raw`, where `before` is what the
         * serializer makes of `raw`. Only where the two agree can a position in one be read as
         * a position in the other; an edit inside the part they disagree on takes `after`.
         */
        function applyEditToRaw(raw, before, after) {
            // A no-break space in the line comes back from the screen as a space (the rebuild
            // turns them all to spaces, because Chromium puts them in as you type a run of
            // spaces). One character for one, so positions still agree there: count it as the
            // same character. Otherwise an edit between two of them saved the line "as shown",
            // every no-break space in it a space (text pasted from Word or a web page; 190
            // lines in 22 of a real user's files, 2026-12-08).
            const sameCh = function (r, b) { return r === b || (r === '\u00A0' && b === ' '); };
            let same = 0;
            while (same < raw.length && same < before.length && sameCh(raw[same], before[same])) same++;
            let sameEnd = 0;
            while (sameEnd < raw.length - same && sameEnd < before.length - same
                && sameCh(raw[raw.length - 1 - sameEnd], before[before.length - 1 - sameEnd])) sameEnd++;
            let from = 0;
            while (from < before.length && from < after.length && before[from] === after[from]) from++;
            let tail = 0;
            while (tail < before.length - from && tail < after.length - from
                && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
            const to = before.length - tail;
            const typed = after.slice(from, after.length - tail);
            if (to <= same) return raw.slice(0, from) + typed + raw.slice(to);
            if (from >= before.length - sameEnd) {
                const shift = raw.length - before.length;
                return raw.slice(0, from + shift) + typed + raw.slice(to + shift);
            }
            try { console.warn('[TypoZen] edit inside text the screen does not show; saved as shown'); } catch (e) {}
            return after;
        }

        /** The line from the screen, without the markers boldAcrossLines drew it with. */
        function blockDomToMarkdown(block) {
            let out = blockDomRebuild(block);
            if (!block || !block.hasAttribute || typeof out !== 'string') return out;
            if (block.hasAttribute('data-md-bold-pre')) {
                const at = out.indexOf('**');
                if (at >= 0) out = out.slice(0, at) + out.slice(at + 2);
            }
            if (block.hasAttribute('data-md-bold-post')) {
                const at = out.lastIndexOf('**');
                if (at >= 0) out = out.slice(0, at) + out.slice(at + 2);
            }
            return out;
        }

        function blockDomRebuild(block) {
            // Nest level is not in the DOM list structure — keep it from the block attribute / prior data-raw
            let indentLevel = 0;
            const attr = block && block.getAttribute('data-list-indent');
            if (attr != null && attr !== '') {
                indentLevel = parseInt(attr, 10) || 0;
            } else if (block) {
                const prevRaw = block.getAttribute('data-raw');
                const prevP = parseListLine(prevRaw);
                if (prevP) indentLevel = prevP.indent;
            }
            // The line's own marker and indent, unless its level changed: an edit must not turn
            // "   * item" into "  - item", and 3 spaces under "1." is what nests it there.
            const rawForList = block ? block.getAttribute('data-raw') : null;
            const parsedForList = parseListLine(rawForList);
            const pad = parsedForList && parsedForList.indent === indentLevel
                ? String(rawForList).match(/^[ \t]*/)[0] : listIndentPad(indentLevel);
            const bulletMatch = parsedForList ? String(rawForList).match(/^[ \t]*([-*+])(\s+)/) : null;
            const bullet = bulletMatch ? bulletMatch[1] : '-';
            const bulletGap = bulletMatch ? bulletMatch[2] : ' ';
            const olGapMatch = parsedForList ? String(rawForList).match(/^[ \t]*\d+\.(\s*)/) : null;
            const olGap = olGapMatch ? olGapMatch[1] : ' ';
            // A space typed at the start of the text, after the marker. Markdown gives it no meaning, and
            // the marker's own spacing read it back from the last save and added it again: two typed
            // spaces were four, then eight, and every letter after that added more (0.33.5).
            const afterMarker = (body) => String(body).replace(/^[ \t]+/, '');
            // Headings and quotes keep their own marker spacing, and "## closed ##" its close.
            const wasRaw = String(rawForList == null ? '' : rawForList);
            const headingAs = function (level, body) {
                const m = wasRaw.match(new RegExp('^#{' + level + '}(\\s+)'));
                // The close is not on screen, so the drawing says what it was (renderBlockPreview). Read from
                // the line, a "#" just typed counted as one: "## Issue #42" was saved "## Issue #42 #".
                const drawn = m && block.querySelector('[data-md-close]');
                return coerceBlockRaw('#'.repeat(level) + (m ? m[1] : ' ') + afterMarker(body) + (drawn ? drawn.getAttribute('data-md-close') : ''));
            };

            let clone = block.cloneNode(true);
            // Tree walk preserves nested marks. The old order (em → strong → del) used
            // innerText on outer tags, so <strong><del>x</del></strong> became **x** and
            // strikethrough vanished when Preview → Source / flush. Walk children first.
            function keptSource(node, name) {
                const v = node.getAttribute(name);
                if (!v) return '';
                try { return decodeURIComponent(v); } catch (e) { return ''; }
            }
            function inlineNodeToMarkdown(node, keepBr) {
                if (!node) return '';
                if (node.nodeType === 3) {
                    // No-break spaces are kept here and become spaces in keepTypedSpaces,
                    // after the collapse: they are the spaces a person typed.
                    return String(node.nodeValue || '');
                }
                if (node.nodeType !== 1) return '';
                const tag = (node.tagName || '').toLowerCase();
                // A line break in a table cell (tableCellInline, Shift+Enter) saves as the tag it
                // was written as. Other <br>s are the browser's own placeholders.
                if (tag === 'br' && node.getAttribute && node.getAttribute('data-md-br')) return node.getAttribute('data-md-br');
                // Chrome puts one before a picture when the words before it are deleted.
                if (tag === 'br' && !keepBr && node.nextSibling && node.nextSibling.nodeName === 'IMG') return '';
                if (tag === 'br') return keepBr ? '\n' : ' ';
                let inner = '';
                const kids = node.childNodes;
                for (let k = 0; k < kids.length; k++) {
                    inner += inlineNodeToMarkdown(kids[k], keepBr);
                }
                // Only a space left in it, after Space over a whole bold word: "****" went into the file.
                if (/^(?:del|s|strike|strong|b|em|i)$/.test(tag) && !inner.trim()) return inner;
                if (tag === 'del' || tag === 's' || tag === 'strike') {
                    const match = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
                    return match[1] + '~~' + match[2] + '~~' + match[3];
                }
                if (tag === 'strong' || tag === 'b') {
                    const mark = node.getAttribute('data-mark') === 'u' ? '__' : '**';
                    const match = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
                    return match[1] + mark + match[2] + mark + match[3];
                }
                if (tag === 'em' || tag === 'i') {
                    const mark = node.getAttribute('data-mark') === 'u' ? '_' : '*';
                    const match = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
                    return match[1] + mark + match[2] + mark + match[3];
                }
                if (tag === 'code') {
                    if (node.parentElement && (node.parentElement.tagName || '').toLowerCase() === 'pre') {
                        return inner;
                    }
                    // Spaces in code are literal, so they go through keepTypedSpaces as typed ones.
                    return '`' + inner.replace(/ /g, ' ') + '`';
                }
                if (tag === 'a') {
                    // A destination safeUrl refused: shown as text, its source kept here.
                    if (node.hasAttribute('data-md-img')) return '![' + inner + '](' + keptSource(node, 'data-md-img') + ')';
                    if (node.hasAttribute('data-md-dest')) return '[' + inner + '](' + keptSource(node, 'data-md-dest') + ')';
                    return '[' + inner + '](' + (node.getAttribute('href') || '') + keptSource(node, 'data-md-title') + ')';
                }
                if (tag === 'img') {
                    return '![' + (node.getAttribute('alt') || '') + ']('
                        + (node.getAttribute('data-src') || node.getAttribute('src') || '')
                        + keptSource(node, 'data-md-title') + ')';
                }
                if (tag === 'input' && (node.getAttribute('type') || '').toLowerCase() === 'checkbox') {
                    return node.checked ? '[x] ' : '[ ] ';
                }
                return inner;
            }
            /**
             * Plain text of a block as the person typed it.
             *
             * Ordinary spaces in the DOM collapse as HTML shows them, and a line's own
             * leading one is dropped; a trailing one is kept (a pasted "quick " lost its
             * space at the end of a line, where Source keeps it). Spaces that were TYPED are no-break
             * spaces -- Chromium writes a typed leading space or a second space that way, and
             * parseInline renders a stored leading space or run of spaces that way -- so they
             * survive, and only then become ordinary spaces. A tab is typed text and stays.
             * This used to turn no-break spaces into spaces first and collapse and trim
             * after: Enter just before a space lost the space ("X" + " brown" saved as
             * "Xbrown", Ed, 2026-09-30), and a double space typed in Preview saved as one.
             */
            function keepTypedSpaces(text, keepBreaks) {
                let s = String(text || '').replace(/\r\n/g, '\n');
                if (!keepBreaks) s = s.replace(/\n+/g, ' ');
                return s
                    .replace(/ +/g, ' ')
                    .replace(keepBreaks ? /^ +/gm : /^ +/, '')
                    .replace(/ /g, ' ');
            }
            // Serialize an element's content with nested marks intact (not innerText).
            function childInlineMd(el, keepBr) {
                if (!el) return '';
                let out = '';
                const kids = el.childNodes;
                for (let k = 0; k < kids.length; k++) {
                    out += inlineNodeToMarkdown(kids[k], keepBr);
                }
                return keepTypedSpaces(out, keepBr);
            }
            // data-src holds the path the author wrote; src may have been rewritten onto
            // the https://docfolder/ virtual host purely for display.

            if (clone.querySelector('table')) {
                const table = clone.querySelector('table');
                let md = [];
                const headerCells = Array.from(table.querySelectorAll('thead th'));
                const cellMd = (c) => (childInlineMd(c) || (c.innerText || '').trim()).replace(/\|/g, '\\|');
                const headers = headerCells.map(cellMd);
                if (headers.length > 0) {
                    md.push('| ' + headers.join(' | ') + ' |');
                    // Read alignment back off the cells. This used to emit '---' for every
                    // column, so serializing an aligned table silently reset it — one
                    // keystroke in the table and your :---: was gone.
                    md.push('| ' + headerCells.map(th => {
                        const a = (th.style && th.style.textAlign) || '';
                        return tableAlignToSep(a);
                    }).join(' | ') + ' |');
                }
                table.querySelectorAll('tbody tr').forEach(tr => {
                    const cells = Array.from(tr.querySelectorAll('td')).map(cellMd);
                    md.push('| ' + cells.join(' | ') + ' |');
                });
                const built = parseTableMarkdown(md.join('\n'));
                return built ? formatTableKeeping(built, block.getAttribute('data-raw')) : md.join('\n');
            }

            // Fenced code: allow multi-line
            if (clone.querySelector('pre')) {
                const codeEl = clone.querySelector('pre code') || clone.querySelector('pre');
                const langClass = codeEl.className || '';
                const match = langClass.match(/lang-(\w+)/);
                const lang = match ? match[1] : '';
                // The fence lines stay as written: a ```` block holding ``` lines, or a tag
                // like c++, must not change because a letter was typed in the code.
                const was = String(block.getAttribute('data-raw') || '').split('\n');
                const lastWas = was[was.length - 1];
                const open = tzFenceOpen(was[0]) ? was[0] : '```' + lang;
                // Closed by the same rule the renderer uses to decide what is code (01-core.js).
                // The two rules differed (any backtick line here, a long-enough one there), so
                // they could disagree about a "```" last line of a "````" block; not seen to
                // lose or double text (fence-rule-browser checks it), but they now agree.
                const wasClosed = tzFenceRawClosed(was.join('\n'));
                // The whole <pre>, not only the <code> in it. With the code emptied (a delete or
                // a typed letter over a selection that began at the block's first character)
                // the caret sits beside the empty <code>, what is typed or pasted next goes
                // into the <pre> next to it, and reading <code> alone saved none of it.
                const preEl = clone.querySelector('pre');
                const code = (preEl && preEl.contains(codeEl) ? preEl.textContent : '') || codeEl.textContent || codeEl.innerText || '';
                // A fence the author never closed stays open: it runs to the end of the file.
                if (tzFenceOpen(was[0]) && !wasClosed) return open + '\n' + code;
                const close = wasClosed ? lastWas : '```';
                return open + '\n' + code + '\n' + close;
            }

            // Callout header line ("> [!NOTE] Optional title"). Its body lines are ordinary
            // quote blocks after it. The marker keeps the case it was written in; the title
            // is whatever the header shows, unless that is just the type's own name.
            if (clone.querySelector('.tz-alert')) {
                const alertEl = clone.querySelector('.tz-alert');
                const m = (alertEl.className || '').match(/tz-alert-(\w+)/);
                const type = m ? m[1] : 'note';
                const was = String(block.getAttribute('data-raw') || '').match(/\[!(\w+)\]/);
                const kind = was && was[1].toLowerCase() === type ? was[1] : type.toUpperCase();
                const titleEl = alertEl.querySelector('.tz-alert-title');
                const title = titleEl ? keepTypedSpaces(childInlineMd(titleEl)).trim() : '';
                const custom = title && title.toLowerCase() !== type ? ' ' + title : '';
                return coerceBlockRaw('> [!' + kind + ']' + custom);
            }

            /**
             * ONE .block → ONE markdown line (except table/pre above).
             * contenteditable injects extra <br>/<div>; never join those with \n
             * (that reintroduced blank Source lines / doubled Preview rows).
             * Use the first meaningful child only; body newlines → spaces.
             */
            function childText(el) {
                return keepTypedSpaces(el.innerText || el.textContent || '');
            }

            function firstMeaningfulChild(root) {
                const kids = root.children;
                for (let i = 0; i < kids.length; i++) {
                    const child = kids[i];
                    const tag = child.tagName.toLowerCase();
                    if (tag === 'br') continue;
                    // Image-only lines: <p><img></p> has empty innerText — still meaningful.
                    if (tag === 'img' || child.querySelector && child.querySelector('img')) return child;
                    const t = childText(child);
                    if (!t && tag !== 'hr' && tag !== 'ul' && tag !== 'ol') continue;
                    return child;
                }
                return null;
            }

            const first = firstMeaningfulChild(clone);
            // Prefer mark-preserving serialize for bodies (headings, paragraphs, list items).
            const inlineBody = first ? childInlineMd(first) : childInlineMd(clone);
            const plain = inlineBody || childText(clone);

            if (first) {
                const tag = first.tagName.toLowerCase();
                if (/^h[1-6]$/.test(tag)) return headingAs(Number(tag.charAt(1)), plain);
                if (tag === 'blockquote') {
                    const q = wasRaw.match(/^>\s*/);
                    return coerceBlockRaw((q ? q[0] : '> ') + afterMarker(plain));
                }
                if (tag === 'ul' && clone.querySelector('.task-list-item')) {
                    const cb = clone.querySelector('input[type="checkbox"]');
                    const mark = cb && cb.checked ? 'x' : ' ';
                    const bodyEl = clone.querySelector('.task-text');
                    let body = bodyEl
                        ? (childInlineMd(bodyEl) || childText(bodyEl))
                        : plain.replace(/^\[[ xX]?\]\s*/, '');
                    const t = wasRaw.match(/\[([ xX])\](\s?)/);
                    const boxMark = t && (t[1] !== ' ') === (mark === 'x') ? t[1] : mark;
                    return coerceBlockRaw(pad + bullet + bulletGap + '[' + boxMark + ']' + (t ? t[2] : ' ') + body);
                }
                if (tag === 'ul') {
                    const li = first.querySelector('li') || first;
                    return coerceBlockRaw(pad + bullet + bulletGap + afterMarker(childInlineMd(li) || childText(li)));
                }
                if (tag === 'ol') {
                    const start = first.getAttribute('start') || '1';
                    const li = first.querySelector('li') || first;
                    const olBody = childInlineMd(li) || childText(li);
                    return coerceBlockRaw(pad + start + '.' + olGap + afterMarker(olBody));
                }
                if (tag === 'hr') return (typeof isThematicBreakLine === 'function' && isThematicBreakLine(wasRaw)) ? wasRaw : '---';
            }

            // Prefer preserving list/heading markers from data-raw when DOM is ambiguous
            const prev = block.getAttribute('data-raw');
            const prevList = parseListLine(prev);
            // The line still shows its marker as typed (it is drawn as a list item, heading or
            // quote later): it is what it shows, not what it was a letter ago. "- [ ] buy milk"
            // typed on a new line was saved "- buy milk", and a "-" typed and then deleted stayed.
            if (/^(?:[-*+]|\d+\.|#{1,6}|>)\s/.test(plain)) {
                block._tzAsTyped = true;
                return coerceBlockRaw(pad + plain);
            }
            if (block._tzAsTyped) return coerceBlockRaw(pad + plain);
            if (prevList) {
                prevList.body = plain.replace(/^[-*+]\s+/, '').replace(/^\d+\.\s*/, '').replace(/^\[[ xX]?\]\s*/, '');
                return formatListLine(prevList);
            }
            if (prev && /^(#{1,6})\s+/.test(prev)) {
                const hashes = prev.match(/^(#{1,6})\s+/);
                return coerceBlockRaw(hashes[1] + ' ' + plain.replace(/^#{1,6}\s+/, ''));
            }
            if (prev && /^>\s+/.test(prev)) {
                return coerceBlockRaw('> ' + plain.replace(/^>\s+/, ''));
            }
            // A bare ">" (the blank line inside a quote) has no text to rebuild it from.
            if (prev && /^>\s*$/.test(prev) && !plain) return prev;

            return coerceBlockRaw(plain);
        }

