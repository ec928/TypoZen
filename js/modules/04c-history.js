// TypoZen module: 04c-history.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Undo and redo. Edits come in through editStep (05a-edit.js), typing through snapshot().
// A state is { content, end, caret, undoCaret }: the document's text, the blank lines after it,
// where the caret was after the change that made it, and where it was before.

        const HistoryManager = {
            undoStack: [],
            redoStack: [],
            maxBytes: 24 * 1024 * 1024,     // undo and redo together, in characters
            isRestoring: false,
            timer: null,
            // The letters typed next belong to the step on top: typing over a selection is one step.
            _extendTop: false,

            _top() { return this.undoStack[this.undoStack.length - 1]; },

            /** Fewer steps for a bigger document, as each holds the whole text. */
            _effectiveMaxSize(chars) {
                return chars >= 2 * 1024 * 1024 ? 12 : chars >= 500 * 1024 ? 24 : chars >= 16000 ? 48 : 100;
            },

            /** The oldest go first, undo before redo. The state on top always stays. */
            _trimStacks() {
                const top = this._top() || this.redoStack[this.redoStack.length - 1];
                const most = this._effectiveMaxSize(top ? top.content.length : 0);
                let bytes = 0;
                this.undoStack.concat(this.redoStack).forEach(function (s) { bytes += s.content.length; });
                while (this.undoStack.length > most || (bytes > this.maxBytes && this.undoStack.length > 1)) bytes -= this.undoStack.shift().content.length;
                while (this.redoStack.length > most || (bytes > this.maxBytes && this.redoStack.length)) bytes -= this.redoStack.shift().content.length;
            },

            _stateFromContent(content, caret) {
                return { content: String(content == null ? '' : content), caret: caret || this._captureCaret(), end: this._blankEnd() };
            },

            /** The blank lines the document ends with. The saved text leaves them out, the page shows them. */
            _blankEnd() {
                if (state.mode === 'source') return [];
                const all = DocumentModel.blocks;
                let n = all.length;
                while (n > 1 && !String(all[n - 1].raw).trim()) n--;
                return all.slice(n).map(function (b) { return coerceBlockRaw(b.raw); });
            },

            /** Typing's caret is not `exact`: undo puts it at the end of what changed (_endOfChange). */
            _captureCaret() {
                const c = caretForHistory();
                if (!c) return { mode: 'wysiwyg', blockIndex: 0, offset: 0 };
                if (c.mode === 'source') return { mode: 'source', start: c.start, end: c.end };
                return { mode: 'wysiwyg', blockIndex: c.anchorIndex, offset: c.pts ? Math.min(c.pts.a.offset, c.pts.f.offset) : c.offset,
                    pts: c.pts && c.pts.f.index === c.pts.a.index ? [c.pts.a, c.pts.f].sort(function (p, q) { return spotBefore(p, q) ? -1 : 1; }).slice(0, 1).map(function (p) { return { a: p, f: p }; })[0] : undefined };
            },

            _capture() { return this._stateFromContent(getMarkdownContent()); },

            /** Compare history contents ignoring \r and trailing newlines (serialize noise). */
            _sameContent(a, b) {
                // Line-ending style and the file's final newlines are not edits (the host
                // restores those on save). Spaces and tabs are: this used to strip them from
                // the end of every line, so a tab on an empty line, or a space typed at the
                // end of one, counted as no change -- nothing was recorded, Ctrl+Z did
                // nothing, and the tab stayed Unsaved (Ed, 2026-09-30).
                function norm(s) {
                    return String(s == null ? '' : s)
                        .replace(/\r\n/g, '\n')
                        .replace(/\r/g, '\n')
                        .replace(/\n+$/, '');
                }
                return norm(a) === norm(b);
            },

            _push(st) {
                this.undoStack.push(st);
                this.redoStack = [];
                this._trimStacks();
            },

            /** Where undo and redo of the step on top put the caret. */
            setTopCarets(redoCaret, undoCaret) {
                const top = this._top();
                if (this.isRestoring || !top) return;
                if (redoCaret) top.caret = redoCaret;
                if (undoCaret) top.undoCaret = undoCaret;
            },

            _flushTimer() {
                clearTimeout(this.timer);
                this.timer = null;
            },

            /** Nothing to undo or redo: a book, which is read-only. */
            clear() {
                this._flushTimer();
                this._extendTop = false;
                this.undoStack = [];
                this.redoStack = [];
            },

            /** A document opened: its text is what undo stops at. */
            startWith(content) {
                this.clear();
                this._push(this._stateFromContent(content));
            },
            resetToCurrent() { this.startWith(getMarkdownContent()); },

            /** What was typed since the last step becomes one, or joins a step that is waiting for it. */
            catchUp(content) {
                this._flushTimer();
                if (DocumentModel.isBook()) return;
                const now = this._stateFromContent(content == null ? getMarkdownContent() : content), top = this._top();
                const joins = this._extendTop && this.undoStack.length > 1;
                if (top && this._sameContent(now.content, top.content)) return;
                this._extendTop = false;
                if (joins) {
                    now.undoCaret = top.undoCaret;
                    this.undoStack[this.undoStack.length - 1] = now;
                } else this._push(now);
            },

            /** Before a change (editStep). */
            beginEdit() {
                if (this.isRestoring) return;
                this.catchUp();
                this._extendTop = false;
            },

            /** After it. False when the text is what it was. */
            commitEdit() {
                if (this.isRestoring) return false;
                this._flushTimer();
                const now = this._capture(), top = this._top();
                if (top && top.content === now.content) return false;
                this._push(now);
                return true;
            },

            /** Typing: a step when it pauses. */
            snapshot() {
                if (this.isRestoring) return;
                this._flushTimer();
                this.timer = setTimeout(() => {
                    // Not with a word half made (Japanese, Chinese): it is a step when it is whole.
                    if (window.isComposing) this.snapshot(); else if (!this.isRestoring) this.catchUp();
                }, 350);
            },

            canUndo() { return this.undoStack.length > 1; },
            canRedo() { return this.redoStack.length > 0; },

            /** Undo's caret goes where the change was: the older state's own caret is, for the first one,
             *  wherever the file opened. */
            undo() {
                if (!mayEdit()) return;
                if (!this.isRestoring) this.catchUp();
                this._extendTop = false;
                if (!this.canUndo()) return;
                const from = this.undoStack.pop();
                this.redoStack.push(from);
                this._goTo(this._top(), from.undoCaret || from.caret);
            },

            redo() {
                if (!mayEdit()) return;
                if (!this.isRestoring) this.catchUp();
                this._extendTop = false;
                if (!this.canRedo()) return;
                this.undoStack.push(this.redoStack.pop());
                this._goTo(this._top(), this._top().caret);
            },

            _goTo(st, caret) {
                this.isRestoring = true;
                try {
                    this.restore(st, caret);
                    // As the page reads it now, or the next Ctrl+Z would find a difference and do nothing.
                    const now = getMarkdownContent();
                    if (!this._sameContent(now, st.content)) st.content = now;
                    this._trimStacks();
                } finally {
                    this.isRestoring = false;
                    scheduleSpellCheck();        // its marks were on the text that was replaced
                }
            },

            /** Where the text that changed ends, in the text as it is now: after what came back, at the
             *  spot where something went. Matched from the end, the caret's side of what was typed. */
            _endOfChange(now, was) {
                const max = Math.min(now.length, was.length);
                let same = 0;
                while (same < max && now.charCodeAt(now.length - 1 - same) === was.charCodeAt(was.length - 1 - same)) same++;
                return now.length - same;
            },

            /** The caret at a typing change, as Notepad puts it. A line that was not on screen keeps
             *  _restoreCaret's. */
            _caretAtChange(i, was) {
                const block = was == null || state.mode === 'source' ? null : lineOnPage(i | 0);
                const s = currentSelection(), pics = s && s.f.index === (i | 0) ? s.f.pics : 0;      // which side of a picture
                if (block && block.textContent !== was) placeCaretAtJoin(block, { offset: this._endOfChange(block.textContent, was), pics: pics });
            },

            /** The document as it was in `st`, in the view that is open now, with the edited line at the
             *  height it has on screen. */
            restore(st, caret) {
                readerMayMove(true);
                const inSource = state.mode === 'source', exact = !!caret.exact, was = getMarkdownContent();
                const seen = !inSource && caret.mode === 'source' ? this._convertCaretForMode(caret, st.content, 'wysiwyg') : caret;
                const line = seen.blockIndex | 0;
                const va = inSource ? null : editViewAnchor([seen.anchorIndex != null ? seen.anchorIndex : line]);
                const keepTop = va ? va.top : null;
                const el = inSource || caret.mode === 'source' ? null : lineOnPage(line), before = el ? el.textContent : null;
                if (!inSource) applyEdit({ lines: splitMarkdownToBlockRaws(st.content).concat(st.end), reload: true, exact: true });
                else {
                    sourceEditor.value = st.content;
                    _sourceModelDirty = true;
                    _contentCache = st.content;
                    invalidateMarkCaches();
                    rereadMarksSoon();
                    requestAnimationFrame(resizeSourceEditor);
                }
                // Typed in the other view, or in Source: found in the text.
                if (!exact && (inSource || caret.mode === 'source')) {
                    const at = this._endOfChange(String(st.content), was);
                    caret = { mode: 'source', start: at, end: at };
                }
                if (inSource !== (caret.mode === 'source')) caret = this._convertCaretForMode(caret, st.content, inSource ? 'source' : 'wysiwyg');
                syncPaginationClass();
                applyEditorChromeForMode();
                if (!inSource && !lineOnPage(caret.blockIndex | 0)) settlePagesAfterReload(caret.blockIndex | 0);
                updateStatsNow();
                searchAgainSoon();
                updateOutline();
                scheduleSavePreferences();
                updatePageIndicator();
                const put = () => {
                    this._restoreCaret(caret, keepTop);
                    if (!exact) this._caretAtChange(caret.blockIndex, before);
                };
                put();
                // Once more when the page is drawn, unless something moved the caret or drew it again.
                laterHere(put, null, 'caret');
            },

            _convertCaretForMode(caret, content, targetMode) {
                if (!caret) return null;
                const md = String(content == null ? '' : content);
                const mapLineBody = function (lineRaw) {
                    const sp = splitInlineFormatPrefix(lineRaw);
                    let body = sp.body;
                    if (sp.prefix && /^#/.test(sp.prefix)) {
                        const cm = body.match(/\s+#+\s*$/);
                        if (cm) body = body.slice(0, body.length - cm[0].length);
                    }
                    const p2r = ((plainRangeToRawOffsets(body, 0, 0).plainToRaw || []));
                    return { prefixLen: sp.prefix.length, bodyLen: body.length, p2r: p2r };
                };
                if (targetMode === 'source' && caret.mode !== 'source') {
                    if (!caret.exact) return caret;
                    const blocks = DocumentModel.blocks
                        ? DocumentModel.blocks : [];
                    const previewPointToSourceOff = function (rawBi, plainOff, isEndOfBlock) {
                        let bi = rawBi | 0;
                        if (bi < 0) bi = 0;
                        if (blocks.length && bi >= blocks.length) bi = blocks.length - 1;
                        const startLine1 = modelBlockStartLine(bi);
                        const bl = (blocks[bi])
                            ? linesInBlockRaw(blocks[bi].raw) : 1;
                        const targetLine1 = isEndOfBlock
                            ? (startLine1 + Math.max(0, bl - 1))
                            : startLine1;
                        let lineStart = 0;
                        let curLine = 1;
                        while (curLine < targetLine1 && lineStart < md.length) {
                            const nl = md.indexOf('\n', lineStart);
                            if (nl < 0) {
                                lineStart = md.lastIndexOf('\n') + 1;
                                break;
                            }
                            lineStart = nl + 1;
                            curLine++;
                        }
                        let lineEnd = md.indexOf('\n', lineStart);
                        if (lineEnd < 0) lineEnd = md.length;
                        if (isEndOfBlock) return lineEnd;
                        const info = mapLineBody(md.slice(lineStart, lineEnd));
                        const want = Math.max(0, plainOff | 0);
                        const rawInBody = want < info.p2r.length ? info.p2r[want] : info.bodyLen;
                        return Math.min(lineEnd, lineStart + info.prefixLen + rawInBody);
                    };
                    if (!caret.endOfBlock && caret.pts && caret.pts.a && caret.pts.f) {
                        const ptPlainOff = function (pt) {
                            const off = pt.offset != null ? (pt.offset | 0) : (caret.offset | 0);
                            if (pt.text != null && blocks[pt.index]) {
                                const sp0 = splitInlineFormatPrefix(blocks[pt.index].raw);
                                let b0 = sp0.body;
                                if (sp0.prefix && /^#/.test(sp0.prefix)) b0 = b0.replace(/\s+#+\s*$/, '');
                                const plainB0 = plainAndMarksFromMarkdown(b0).plain;
                                if (plainB0 !== pt.text) return formatCaretMapOffset(pt.text, plainB0, off);
                            }
                            return off;
                        };
                        const aOff = previewPointToSourceOff(caret.pts.a.index, ptPlainOff(caret.pts.a), false);
                        const fOff = previewPointToSourceOff(caret.pts.f.index, ptPlainOff(caret.pts.f), false);
                        return {
                            mode: 'source',
                            start: Math.min(aOff, fOff),
                            end: Math.max(aOff, fOff),
                            dir: fOff < aOff ? 'backward' : 'forward',
                            exact: true
                        };
                    }
                    const srcOff = previewPointToSourceOff(caret.blockIndex, caret.offset, !!caret.endOfBlock);
                    const res = { mode: 'source', start: srcOff, end: srcOff, exact: true };
                    if (caret.endOfBlock) res.endOfBlock = true;
                    return res;
                }
                if (targetMode !== 'source' && caret.mode === 'source') {
                    const sourceOffToPreviewPoint = function (rawPos) {
                        let pos = rawPos | 0;
                        if (pos < 0) pos = 0;
                        if (pos > md.length) pos = md.length;
                        const line1 = lineFromMarkdownOffset(md, pos);
                        const loc = modelLocationFromDocumentLine(line1);
                        const bi = loc ? (loc.blockIndex | 0) : 0;
                        let lineStart = pos;
                        while (lineStart > 0 && md.charCodeAt(lineStart - 1) !== 10) lineStart--;
                        let lineEnd = pos;
                        while (lineEnd < md.length && md.charCodeAt(lineEnd) !== 10) lineEnd++;
                        const lineRaw = md.slice(lineStart, lineEnd);
                        const info = mapLineBody(lineRaw);
                        const relRaw = Math.max(0, (pos - lineStart) - info.prefixLen);
                        let p = 0;
                        while (p < info.p2r.length && info.p2r[p] < relRaw) p++;
                        const pt = { index: bi, offset: p };
                        const sp = splitInlineFormatPrefix(lineRaw);
                        let b = sp.body;
                        if (sp.prefix && /^#/.test(sp.prefix)) b = b.replace(/\s+#+\s*$/, '');
                        pt.text = plainAndMarksFromMarkdown(b).plain;
                        return pt;
                    };
                    if (!caret.endOfBlock && caret.start != null && caret.end != null && caret.start !== caret.end) {
                        const back = caret.dir === 'backward';
                        const ptA = sourceOffToPreviewPoint(back ? caret.end : caret.start);
                        const ptF = sourceOffToPreviewPoint(back ? caret.start : caret.end);
                        return {
                            mode: 'wysiwyg',
                            blockIndex: ptF.index,
                            offset: ptF.offset,
                            anchorIndex: ptA.index,
                            pts: { a: ptA, f: ptF },
                            exact: !!caret.exact
                        };
                    }
                    let pos = caret.end != null ? (caret.end | 0) : (caret.start | 0);
                    if (pos < 0) pos = 0;
                    if (pos > md.length) pos = md.length;
                    const pt = sourceOffToPreviewPoint(pos);
                    if (caret.endOfBlock) {
                        return { mode: 'wysiwyg', blockIndex: pt.index, endOfBlock: true, exact: !!caret.exact };
                    }
                    return { mode: 'wysiwyg', blockIndex: pt.index, offset: pt.offset, exact: !!caret.exact };
                }
                return caret;
            },

            _restoreCaret(caret, keepTop) {
                if (state.mode === 'source') {
                    const n = sourceEditor.value.length;
                    const s = Math.min(Math.max(0, caret.start | 0), n), e = Math.min(Math.max(0, caret.end == null ? s : caret.end | 0), n);
                    keyboardToText();
                    sourceEditor.setSelectionRange(s, e, caret.dir === 'backward' ? 'backward' : 'forward');
                    sourceEditor.reveal(e);             // undone off screen: show it, as Preview does
                    rememberSelection(true);
                    resizeSourceEditor();
                    return;
                }
                const last = DocumentModel.blocks.length - 1;
                const idx = Math.min(Math.max(0, caret.blockIndex | 0), last);
                const anchorIdx = Math.min(Math.max(0, caret.anchorIndex == null ? idx : caret.anchorIndex | 0), last);
                let block = null;
                if (anchorIdx !== idx) {
                    ensureModelBlockVisible(anchorIdx, { topPad: keepTop != null ? keepTop : 48 });
                    block = lineOnPage(idx);
                    if (block && keepTop == null && block.getBoundingClientRect().bottom > mainContainer.getBoundingClientRect().bottom) block = null;
                }
                if (!block) block = ensureModelBlockVisible(idx, { topPad: keepTop != null && anchorIdx === idx ? keepTop : 48 }) || lineOnPage(idx);
                if (!block) return;
                currentActiveBlock = block;
                focusBlock(block, caret.endOfBlock ? block.textContent.length : caret.offset | 0);
                if (caret.pts) placeSelection(caret.pts.a, caret.pts.f);
                if (!DocumentModel.virtEnabled) block.scrollIntoView({ block: 'nearest', behavior: 'auto' });
                // ensureModelBlockVisible works from estimated heights: close the gap it leaves.
                const keep = keepTop != null && lineOnPage(anchorIdx);
                if (keep) {
                    const d = Math.round(keep.getBoundingClientRect().top - mainContainer.getBoundingClientRect().top) - keepTop;
                    if (Math.abs(d) > 1) mainContainer.scrollTop += d;
                }
                if (isPaginatedLayout()) turnToPageOf(block);
            }
        };
