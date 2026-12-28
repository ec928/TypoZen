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
        function finishLoadContent(content, markDirty, forcePlain, resumeAt) {
            content = content == null ? '' : String(content);
            const rawResume = (resumeAt > 0 ? resumeAt : (typeof _pendingResumeAt === 'number' ? _pendingResumeAt : 0)) | 0;
            if (typeof _pendingResumeAt === 'number') _pendingResumeAt = 0;
            const wantResume = (rawResume > 0 && Date.now() >= _externalFindActiveUntil) ? rawResume : 0;
            // This document's look, held for it (view_profile in 03-shell.js): in force
            // before it is laid out, so it paints once, in its final look.
            takePendingViewProfile();
            documentArrived();
            // At its top unless we already know the block to land on.
            if (!wantResume && mainContainer) mainContainer.scrollTop = 0;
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
                const wasBookPlain = (DocumentModel.kind === 'epub');
                // Keep model in lockstep with the textarea so a stale previous document
                // (e.g. welcome Markdown) cannot be searched while Source shows the file.
                try { DocumentModel.fromMarkdown(content); } catch (eM) {
                    window.tzLogException('fromMarkdown load', eM);
                }
                if (editor) {
                    editor.innerHTML = '';
                }
                if (wasBookPlain) leaveBookViewForMarkdown(); else clearBookSession();
                DocumentModel.virtEnabled = false; unbindVirtScroll();
                releaseDocumentStateForHost();
                if (sourceEditor) {
                    sourceEditor.value = content;
                    sourceEditor.setSelectionRange(0, 0);
                    sourceEditor.scrollTop = 0;
                }
                // Force Source mode so the user sees the full text immediately.
                // Also apply view_set so host Mode chrome and state.mode stay aligned —
                // otherwise Ctrl+F still searched the old model while Source showed the file.
                setLayout({ mode: 'source' });
                syncModeSurface();
                postViewState(currentViewState());
                handleCommand('view_set:mode:source');
                _hostText = content;
                state.lastSavedContent = markDirty ? '\0__session_unsaved__' : content;
                // Seed undo baseline immediately so typing before a deferred timer cannot
                // leave the stack without a "loaded file" frame.
                if (!HistoryManager.isRestoring) {
                    HistoryManager.startWith(content);
                }
                _lastCaretLine = 1;
                currentActiveBlock = null;
                if (wantResume > 0 && wantResume < DocumentModel.blocks.length) {
                    _bookPosLast = wantResume;
                    goToModelBlock(wantResume, { resume: true, noFocus: false });
                }
                invalidateSearchForDocumentChange();
                // Different document: bookmark fingerprints cached for the old one are not
                // this one, and block count alone cannot always tell them apart.
                invalidateMarkCaches();
                resolveMarksAfterDocumentLoad();
                updateOutline();
                setTimeout(function () { updateStatsNow(); }, 0);
                scheduleSpellCheck();
                return;
            }

            window.__tzDeferredWysiwyg = null;
            // replaceBook: allow leaving an epub for real markdown/text content.
            loadMarkdownContent(content, { replaceBook: true, resumeAt: wantResume });
            tzRequestPendingImages(editor);
            tzScheduleImageRescan();
            // Baseline from the model after mount (matches later dirty checks) without
            // a full DOM walk via getMarkdownContent. Raw host string alone caused false
            // Unsaved when markdown round-trip differed only by trailing newlines.
            _hostText = DocumentModel.toMarkdown();
            state.lastSavedContent = markDirty ? '\0__session_unsaved__' : _hostText;
            if (state.mode === 'source' && sourceEditor) {
                sourceEditor.value = content;
                if (wantResume > 0 && wantResume < DocumentModel.blocks.length) {
                    _bookPosLast = wantResume;
                    goToModelBlock(wantResume, { resume: true, noFocus: false });
                } else {
                    sourceEditor.setSelectionRange(0, 0);
                    sourceEditor.scrollTop = 0;
                }
                updateOutline();
            }
            syncModeSurface();
            postViewState(currentViewState());
            invalidateSearchForDocumentChange();
            // Again, now that it is known whether this text is as saved (loadMarkdownContent
            // did it before): fingerprints rebuilt against the document that just mounted.
            invalidateMarkCaches();
            resolveMarksAfterDocumentLoad();
            updateStatsNow();
            scheduleSpellCheck();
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
                {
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
                }
                for (; i < end; i++) {
                    const b = blocks[i];
                    if (b.getAttribute('data-tz-dirty') === '1') continue;
                    const raw = b.getAttribute('data-raw') || '';
                    renderBlockPreview(b, raw);
                    b.removeAttribute('data-tz-paint');
                    if (b === caretBlock) setCaretAtOffset(b, caretOff);
                }
                if (i < blocks.length) {
                    requestAnimationFrame(step);
                } else if (typeof onDone === 'function') {
                    onDone();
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
            /** Pages has drawn one part of the lines (mountPageChunk): what is on the page is not the document. */
            partDrawn: false,
            virtStart: 0,
            virtEnd: 0,
            /** Fallback when a block has not been measured yet. */
            rowHeight: 28,
            /** Blocks above/below viewport to keep mounted (smaller now that heights vary). */
            overscan: 40,
            /** Per-block pixel heights for virt scroll mapping (null = rebuild). */
            blockHeights: null,
            /** Lazily built Int32Array(blocks.length + 1) of 1-based start lines (null = rebuild). */
            _lineStarts: null,
            invalidateLineStarts: function () { this._lineStarts = null; },
            lineStarts: function () {
                const n = this.blocks.length;
                if (this._lineStarts && this._lineStarts.length === n + 1) return this._lineStarts;
                const arr = new Int32Array(n + 1);
                const book = this.kind === 'epub';
                let line = 1;
                arr[0] = 1;
                for (let i = 0; i < n; i++) {
                    line += linesInBlockRaw(book ? this.blockText(i) : (this.blocks[i] ? this.blocks[i].raw : ''));
                    arr[i + 1] = line;
                }
                this._lineStarts = arr;
                return arr;
            },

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
                this.partDrawn = false;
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
                this.invalidateLineStarts();
                _sourceModelDirty = false;
                // The empty-scratch-tab hint is definitionally wrong now.
                //
                // syncScratchEmpty() already declines to set it on a book, but nothing on
                // the book path ever called it again: open an epub into a new empty tab and
                // the class added while the tab was blank simply stayed, painting "Start
                // typing..." over page 1 of a 750-page novel. Clearing it here rather than
                // in the epub loader covers the remount path too, which returns early from
                // loadMarkdownContent and never reaches finishLoadUi.
                syncScratchEmpty();
                return this.blocks.length;
            },

            fromMarkdown: function (text) {
                marksBeforeReread(this.blocks);
                const raws = splitMarkdownToBlockRaws(text);
                this.partDrawn = false;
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
                this.invalidateLineStarts();
                _sourceModelDirty = false;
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
                    coerceBlockRaw(raw);
                const prev = this.blocks[index].raw;
                this.blocks[index].raw = next;
                if (next !== prev) {
                    warmPageChunkChanged(index);
                    markedLineChanged(index, prev);
                    if (this._lineStarts && linesInBlockRaw(next) !== linesInBlockRaw(prev)) this.invalidateLineStarts();
                }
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
                if (state.mode === 'source') return;
                const nodes = editor.querySelectorAll('.block');
                for (let i = 0; i < nodes.length; i++) this.syncElToModel(nodes[i]);
            },

            /** Full DOM is mounted: rebuild model from data-raw attributes. */
            rebuildFromFullDom: function () {
                if (!editor || window.__tzBuildingBlocks || this.partDrawn) return;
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
                this.invalidateLineStarts();
                _sourceModelDirty = false;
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
                const minB = VIRT_MIN_BLOCKS;
                const minC = VIRT_MIN_CHARS;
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
                // No upper limit: a table or code block longer than the window is as tall as it is. At most
                // 1200, a jump to a line below one landed 80 lines past it (0.33.8).
                const h = Math.max(14, +px || 0);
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
                marksMoved(fromIndex, delta);
                const nodes = editor.querySelectorAll('.block[data-model-index]');
                for (let i = 0; i < nodes.length; i++) {
                    const v = parseInt(nodes[i].getAttribute('data-model-index'), 10);
                    if (isNaN(v) || v < fromIndex) continue;
                    nodes[i].setAttribute('data-model-index', String(v + delta));
                }
                // The mounted window names the same rows, so it moves too -- and it moves
                // whether or not the walk above succeeded, or mountVirtWindow would decide
                // it is already showing the right range and skip the repaint.
                if (this.virtStart >= fromIndex) this.virtStart += delta;
                if (this.virtEnd >= fromIndex) this.virtEnd += delta;
            },

            insertBlockAfterIndex: function (index, raw) {
                const item = {
                    id: this._nextId++,
                    raw: coerceBlockRaw(raw)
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
                this.invalidateLineStarts();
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
                this.invalidateLineStarts();
                return index + items.length;
            },

            removeBlockAt: function (index) {
                if (index < 0 || index >= this.blocks.length) return;
                if (this.blocks.length <= 1) {
                    this.blocks[0].raw = '';
                    this.invalidateHeights();
                    this.invalidateLineStarts();
                    return;
                }
                this.blocks.splice(index, 1);
                this.shiftMountedModelIndices(index + 1, -1);
                this.spliceHeights(index, 1, null);
                this.invalidateLineStarts();
            },

            /** Remove a range of block indices [from, to] inclusive. */
            removeBlockRange: function (from, to) {
                if (from > to) { const t = from; from = to; to = t; }
                if (from < 0) from = 0;
                if (to >= this.blocks.length) to = this.blocks.length - 1;
                if (from > to) return;
                if (from === 0 && to === this.blocks.length - 1) {
                    this.blocks = [{ id: this._nextId++, raw: '' }];
                    this.invalidateLineStarts();
                    return;
                }
                this.blocks.splice(from, to - from + 1);
                this.shiftMountedModelIndices(to + 1, -(to - from + 1));
                this.spliceHeights(from, to - from + 1, null);
                if (!this.blocks.length) {
                    this.blocks.push({ id: this._nextId++, raw: '' });
                    this.invalidateHeights();
                }
                this.invalidateLineStarts();
            }
        };

        let _sourceModelDirty = false;
        /** Sync DocumentModel from sourceEditor lazily when a consumer needs Preview blocks. */
        function syncModelFromSourceIfDirty() {
            if (!_sourceModelDirty || state.mode !== 'source' || !sourceEditor) return;
            _sourceModelDirty = false;
            try { DocumentModel.fromMarkdown(sourceEditor.value); } catch (eS) {
                window.tzLogException('fromMarkdown syncModelFromSource', eS);
            }
        }

        let _virtScrollBound = false;
        let _virtScrollRaf = null;

        function bindVirtScroll() {
            if (_virtScrollBound || !mainContainer) return;
            mainContainer.addEventListener('scroll', onVirtScroll, { passive: true });
            _virtScrollBound = true;
        }

        function unbindVirtScroll() {
            if (!_virtScrollBound || !mainContainer) return;
            mainContainer.removeEventListener('scroll', onVirtScroll);
            _virtScrollBound = false;
        }

        function onVirtScroll() {
            if (!DocumentModel.virtEnabled) return;
            if (_virtScrollRaf) return;
            _virtScrollRaf = requestAnimationFrame(function () {
                _virtScrollRaf = null;
                try { mountVirtWindow(false); } catch (e) {
                    window.tzLogException('mountVirtWindow', e);
                }
                // Status Ln follows viewport center while scrolling (not first mounted block)
                updateCaretLineStatus();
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
            const exact = el.getBoundingClientRect().height;
            if (Math.abs(exact - h) < 1) h = exact;      // offsetHeight is rounded
            const cs = getComputedStyle(el);
            h += (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
            return h;
        }

        function mountVirtWindow(force, opts) {
            if (!DocumentModel.virtEnabled || !editor || !mainContainer) return;
            // Prevent re-entrant remount loops while correcting scroll
            if (DocumentModel._virtMounting) return;
            DocumentModel._virtMounting = true;
            try {
                opts = opts || {};
                DocumentModel.syncMountedToModel();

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
                    const held = selectionHoldSpan();
                    if (held && Math.max(end, held.hi + 1) - Math.min(start, held.lo) <= SEL_DRAG_MAX_EXTEND) {
                        start = Math.min(start, held.lo);
                        end = Math.min(n, Math.max(end, held.hi + 1));      // end is EXCLUSIVE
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
                    const h = (DocumentModel.blockHeights && DocumentModel.blockHeights[anchorIdx])
                        || DocumentModel.rowHeight || 28;
                    if (off > h - 1) off = Math.max(0, h - 1);
                    const target = Math.max(0, DocumentModel.prefixHeight(anchorIdx) + off);
                    if (Math.abs((mainContainer.scrollTop || 0) - target) > 0.5) {
                        mainContainer.scrollTop = target;
                    }
                    return mainContainer.scrollTop || 0;
                }

                function updateSpacersInPlace(start, end) {
                    const topSp = editor.querySelector('[data-virt-spacer="top"]');
                    const botSp = editor.querySelector('[data-virt-spacer="bottom"]');
                    const topH = DocumentModel.prefixHeight(start);
                    const botH = Math.max(0, DocumentModel.totalHeight() - DocumentModel.prefixHeight(end));
                    if (topSp) topSp.style.height = topH + 'px';
                    if (botSp) botSp.style.height = botH + 'px';
                }

                /** Measure mounted blocks only — never rewrite unmeasured heights globally. */
                function measureMountedHeights() {
                    let sum = 0;
                    let count = 0;
                    let heightChanged = false;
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
                            clampMainScroll();
                            return;
                        }
                        // Window must shift — fall through to full remount
                        start = win.start;
                        end = win.end;
                    } else {
                        return;
                    }
                }

                function spacer(which, height) {
                    const el = document.createElement('div');
                    el.className = 'virt-spacer';
                    el.setAttribute('contenteditable', 'false');
                    el.setAttribute('data-virt-spacer', which);
                    el.style.cssText = 'height:' + height + 'px;margin:0;padding:0;border:0;outline:none;';
                    return el;
                }

                function paintWindow(s, e) {
                    DocumentModel.virtStart = s;
                    DocumentModel.virtEnd = e;
                    const topH = DocumentModel.prefixHeight(s);
                    const botH = Math.max(0, DocumentModel.totalHeight() - DocumentModel.prefixHeight(e));

                    const frag = blocksFragment(s, e);
                    frag.prepend(spacer('top', topH));
                    frag.append(spacer('bottom', botH));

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
                const savedSel = captureSelectionForRemount();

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

                restoreSelectionAfterRemount(savedSel);

                repaintFindHighlights();
                clampMainScroll();
                if (typeof window.restoreTTSFocus === 'function') window.restoreTTSFocus();
            } finally {
                DocumentModel._virtMounting = false;
            }
        }

        /** Block indices that begin a spine document. */
        let _bookDocStarts = {};
        let _bookBlockFile = [];        // which file of the book each block is from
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
            if (state.mode === 'wysiwyg'
                && DocumentModel.kind !== 'epub'
                && DocumentModel.blocks
                && DocumentModel.blocks.length <= 1) {
                const r = DocumentModel.blocks[0] ? String(DocumentModel.blocks[0].raw || '') : '';
                empty = !String(r).trim()
                    && !isScratchHintText(r);
            }
            wrap.classList.toggle('scratch-empty', empty);
        }
        window.syncScratchEmpty = syncScratchEmpty;

        /** Page elements for model blocks [start, end), marked where a book's chapters and units begin. */
        function blocksFragment(start, end) {
            const frag = document.createDocumentFragment();
            for (let i = start; i < end; i++) {
                const el = createPreviewBlockEl(DocumentModel.blocks[i] ? DocumentModel.blocks[i].raw : '', false, i);
                el.setAttribute('data-model-index', String(i));
                if (_bookDocStarts[i]) el.setAttribute('data-chapter-start', '1');
                if (_bookUnitStarts[i]) el.setAttribute('data-unit-start', '1');
                frag.appendChild(el);
            }
            return frag;
        }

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
                catch (e) { window.tzLogException('drawing a line', e); block.textContent = initialRaw; }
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
            if (window.tzPdfActive) window.tzClosePdf();
            const reuseModel = !!(opts && opts.reuseModel && DocumentModel.kind !== 'epub'
                && DocumentModel.blocks && DocumentModel.blocks.length);
            if (!reuseModel) _contentCache = null;
            tzForgetMissingImages();
            clearWarmPageChunk();
            releaseDocumentStateForHost();
            const text = reuseModel ? '' : (markdown == null ? '' : String(markdown));
            tablePopMoved();

            // Column/pagination remounts used to call loadMarkdownContent(toMarkdown()) while
            // still on a book. That rewrote publisher HTML as Markdown source. Remounts
            // without replaceBook stay on the book path.
            const wasBook = DocumentModel.kind === 'epub';
            if (wasBook && !opts.replaceBook) {
                remountBookSurface(opts.anchorBlock != null ? opts.anchorBlock : _readingAnchor);
                return;
            }

            // Leaving a book without teardown left publisher CSS + Pages mode on the next
            // markdown tab (black text on dark theme, scrubber 1/35 of a short note).
            // OPTIMIZATION: Clear the DOM BEFORE stripping layout classes!
            // If the editor currently holds thousands of elements (e.g. from an epub),
            // stripping multi-column and pagination classes forces a synchronous layout
            // recalculation of all those elements into a single-column flow, freezing the thread.
            // By emptying the element first, layout recalculation takes 0ms.
            if (editor) {
                editor.innerHTML = '';
            }

            if (!reuseModel) DocumentModel.fromMarkdown(text);
            // Not a book, still: a load that failed may have left its styles.
            if (wasBook) leaveBookViewForMarkdown(); else clearBookSession();
            // Markdown is editable in Preview. Defend against a stuck reader-mode /
            // contenteditable=false from a previous book tab (leaveBook used to set
            // editable before flipping mode, so ApplyTabView could skip the fix).
            if (state.mode === 'wysiwyg')
                setEditorEditable(true);
            // Drop any correction left by a book: this document is Markdown and the theme's
            // size is already its size.
            normaliseBookTextSize();
            window.__tzPaintGen = (window.__tzPaintGen || 0) + 1;
            const paintGen = window.__tzPaintGen;
            window.__tzBuildingBlocks = false;
            // A print copy belongs to the document it was made from (tzPreparePrint).
            tzEndPrintCopy();

            if (!reuseModel && sourceEditor) {
                sourceEditor.value = text;
            }

            const stickyWanted = (opts && opts.stickyLine >= 1) ? (opts.stickyLine | 0) : 0;
            const resumeTarget = (!stickyWanted && opts && opts.resumeAt > 0 && opts.resumeAt < DocumentModel.blocks.length)
                ? (opts.resumeAt | 0) : 0;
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
                HistoryManager.isRestoring;

            function seedHistoryAndCache() {
                // Do NOT reset sticky/caret when loading for a mode switch — that wiped
                // line 16 → 1 before restore could run. On a fresh document load, DO reset:
                // otherwise sticky still says ~500 while the view is at the cover until
                // resume lands (and forever if resume is skipped).
                if (!stickyWanted && !reuseModel) {
                    if (!restoringAtStart) noteFreshDocumentForCaret();
                    _lastCaretLine = 1;
                    rememberStickyLine(1);
                }
                if (!restoringAtStart
                    && !HistoryManager.isRestoring) {
                    HistoryManager.startWith(text);
                }
                if (!reuseModel) _contentCache = text;
                // Marks may have arrived before this document did, and an edit that draws it again moves lines.
                invalidateMarkCaches();
                resolveMarksAfterDocumentLoad();
            }

            /** The part of a long document that is on screen is laid out: the rest of the load. */
            function partIsOnPage() {
                // Seed the shaded block on a FRESH open only: a mode-switch or restore is a
                // rendering event, not a navigation. Unconditional, it lit whatever happened to be
                // at the top of the mounted window: a search result on line 13 with "Section 1 of
                // 140" glowing at the top of the document.
                if (!stickyWanted && !reuseModel) setFocusedBlock(editor.querySelector('.block'));
                seedHistoryAndCache();
                syncScratchEmpty();
                updateOutline();
                tzRequestPendingImages(editor); tzScheduleImageRescan();
                if (stickyWanted) restoreStickyDocumentLine(stickyWanted, false, stickyPad, stickyExact, stickyCaret);
            }

            // L/XL: virtualized Preview — owns heavy docs; progressive never runs for these.
            if (DocumentModel.shouldVirtualize()) {
                DocumentModel.virtEnabled = true;
                editor.innerHTML = '';
                // Only jump to top when this is a fresh open without a saved resume target.
                if (!stickyWanted && !resumeTarget && !reuseModel && mainContainer) mainContainer.scrollTop = 0;
                bindVirtScroll();
                mountVirtWindow(true);
                partIsOnPage();
                if (resumeTarget) {
                    _bookPosLast = resumeTarget;
                    goToModelBlock(resumeTarget, { resume: true, noFocus: true });
                    // Settle once after real block heights replace estimates.
                    scheduleResumeAtBlock(resumeTarget);
                }
                if (!stickyWanted && !reuseModel) updateStatsNow();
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
            if (pageWindowingActive()) {
                try {
                    // A new document's page counts describe nothing; an edit's reload of the
                    // same document keeps them, as spliceBlocks would.
                    if (!restoringAtStart) PageChunks.invalidate();
                    clearWarmPageChunk();
                    PageChunks.ensure(DocumentModel.blocks.length);
                    mountPageChunk(PageChunks.chunkOfBlock(resumeTarget));
                    partIsOnPage();
                    if (!stickyWanted) {
                        if (resumeTarget) {
                            _bookPosLast = resumeTarget;
                            goToModelBlock(resumeTarget, { resume: true, noFocus: true });
                        } else {
                            PageMap.gotoLocal(0);
                        }
                        updateStatsNow();
                    }
                    updatePageIndicator();
                    return;
                } catch (eWin) {
                    // Fall through to the whole-document mount, which ensurePageWindow narrows.
                    window.tzLogException('page-window load', eWin);
                    editor.innerHTML = '';
                }
            }

            const blockRaws = DocumentModel.blocks.map(function (b) { return b.raw; });
            // M-band progressive: block count only (or explicit deferPaint).
            // Do NOT key off LARGE_DOC_CHARS — that is stats throttling only,
            // and dual-use re-coupled progressive to "any file ≥16KB".
            const paintFloor = PROGRESSIVE_PAINT_BLOCKS;
            const createFloor = PROGRESSIVE_CREATE_BATCH_BLOCKS;
            const progressive = (opts && opts.deferPaint === true)
                || blockRaws.length >= paintFloor;
            // Batch-create only in the high M band (still < virt floor).
            const windowedCreate = progressive && blockRaws.length >= createFloor;

            function finishLoadUi() {
                // Stamp model indices on full mount
                const blocks = editor.querySelectorAll('.block');
                for (let i = 0; i < blocks.length; i++) {
                    blocks[i].setAttribute('data-model-index', String(i));
                }
                if (!reuseModel) setFocusedBlock(blocks[0] || null);   // see above: one adder only
                seedHistoryAndCache();
                syncScratchEmpty();
            }

            function afterPaint() {
                updateOutline();
                tzRequestPendingImages(editor); tzScheduleImageRescan();
                // A document opened straight into Pages -- a restored session, which is the
                // usual way a reader arrives -- has just been mounted whole. Narrow it to a
                // range now that the paint has finished; doing it earlier is what the
                // deferred batches buried.
                if (!ensurePageWindow()) updatePageIndicator();
                if (resumeTarget && state.mode !== 'source') {
                    _bookPosLast = resumeTarget;
                    goToModelBlock(resumeTarget, { resume: true, noFocus: true });
                    requestAnimationFrame(startCaret);
                }
            }

            function startPaint() {
                if (stickyWanted) {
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
                    if (resumeTarget && state.mode !== 'source') {
                        _bookPosLast = resumeTarget;
                        goToModelBlock(resumeTarget, { resume: true, noFocus: true });
                    }
                    if (outlineList) {
                        outlineList.innerHTML = '<div class="outline-item" style="opacity:0.5;">Rendering preview…</div>';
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
                outlineList.innerHTML = '<div class="outline-item" style="opacity:0.5;">Building preview…</div>';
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


