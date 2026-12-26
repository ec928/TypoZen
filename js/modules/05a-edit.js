// TypoZen module: 05a-edit.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// The one way Preview's text changes (docs/architecture.md, "Editing: one path"):
//   key or command -> a rule works out the new lines -> applyEdit -> placeCaret.
// Reuse these with different parameters. Do not write data-raw, record undo or set the caret
// anywhere else.

        // ---- One undo step -----------------------------------------------------------

        let _editDepth = 0;

        /** The caret or selection as undo and redo put it back: model lines and offsets, or a
         *  Source range. */
        function caretForHistory() {
            if (state.mode === 'source') {
                const s = sourceEditor.selectionStart | 0, e = sourceEditor.selectionEnd | 0;
                return { mode: 'source', start: s, end: e, exact: true, dir: sourceEditor.selectionDirection };
            }
            const s = currentSelection();
            if (!s) return null;
            const at = { mode: 'wysiwyg', blockIndex: s.f.index, offset: s.f.offset, anchorIndex: s.a.index, exact: true };
            if (!isCaret(s)) at.pts = { a: { index: s.a.index, offset: s.a.offset }, f: { index: s.f.index, offset: s.f.offset } };
            return at;
        }

        /**
         * Everything `change` does is one undo step, with the caret from before it and after it.
         * Steps nest: one inside another joins it. `change` returns false when it did nothing.
         * opts.typing: the letters typed next belong to this step too. opts.at: made from a panel
         * (Replace), away from the caret; undo and redo go to this line.
         */
        function editStep(change, opts) {
            if (_editDepth) return change();
            const seen = opts && opts.at != null && state.mode !== 'source'
                ? { mode: 'wysiwyg', blockIndex: opts.at, offset: 0, anchorIndex: opts.at, exact: true } : null;
            const before = seen || caretForHistory();
            HistoryManager.beginEdit();
            _editDepth++;
            let out;
            try { out = change(); } finally { _editDepth--; }
            if (out === false) return out;
            if (HistoryManager.commitEdit()) HistoryManager.setTopCarets(seen || caretForHistory(), before);
            HistoryManager._extendTop = !!(opts && opts.typing);
            updateStats();              // and the outline, 250 ms on
            searchAgainSoon();
            return out;
        }

        // ---- The lines ---------------------------------------------------------------

        /** The document as its lines, what is being typed included. */
        function documentLines() {
            getMarkdownContent(false);
            return DocumentModel.blocks.map(function (b) { return coerceBlockRaw(b.raw); });
        }

        /** A line on the page (lineOnPage), drawing the part of a long document that has it if need be. */
        function showLine(i) {
            if (!lineOnPage(i)) {
                if (pageWindowingActive()) {
                    PageChunks.ensure(DocumentModel.blocks.length);
                    mountPageChunk(PageChunks.chunkOfBlock(i));
                } else ensureModelBlockVisible(i, { topPad: 48 });
            }
            return lineOnPage(i);
        }

        /** Line `i` says `raw` now, on the page too if it is there. */
        function writeLine(i, raw) {
            const el = lineOnPage(i);
            if (el) writeBlockRaw(el, raw); else DocumentModel.setBlockRaw(i, raw);
        }

        /**
         * A line's text read back from the page, after the browser changed it (typing, a delete
         * inside the line, an input method) or editInPlace did.
         */
        function readLineBack(block) {
            const raw = serializeBlockDomToRaw(block);
            block.setAttribute('data-raw', raw);
            setBlockListIndentAttr(block, raw);
            DocumentModel.syncElToModel(block);
            _contentCache = null;
            syncScratchEmpty();
        }

        /** A change made in the page itself, inside one line (a table cell, one word). */
        function editInPlace(block, change) {
            return editStep(function () {
                change();
                markBlockEdited(block);
                readLineBack(block);
            });
        }

        /** `count` lines at `at` go, and `raws` come in their place. */
        function spliceLines(at, count, raws) {
            for (let i = at; i < at + count; i++) {
                const el = lineOnPage(i);
                if (el) el.remove();
            }
            if (count) DocumentModel.removeBlockRange(at, at + count - 1);
            if (raws.length) DocumentModel.insertBlocksAfterIndex(at - 1, raws);
            if (DocumentModel.virtEnabled) {
                mountVirtWindow(true);
            } else if (raws.length) {
                const above = lineOnPage(at - 1), below = lineOnPage(at + raws.length);
                if (above || below || !editor.querySelector('.block')) {
                    const all = document.createDocumentFragment();
                    raws.forEach(function (raw, k) { all.appendChild(createPreviewBlockEl(raw, false, at + k)); });
                    editor.insertBefore(all, above ? above.nextSibling : below);
                }
            }
            _contentCache = null;
        }

        /** An editor with no line at all gets one. */
        function firstLine() {
            if (!lineOnPage(0)) spliceLines(0, 0, ['']);
            return lineOnPage(0);
        }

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

        /** Several lines the browser put in one line's element are lines of the document. */
        function expandAllFragmentedBlocks() {
            if (state.mode === 'source') return;
            editor.querySelectorAll('.block').forEach(function (block) {
                const i = editor.contains(block) ? DocumentModel.modelIndexOfEl(block) : -1;
                const raws = i < 0 ? [] : collectVisualLineTexts(block);
                if (raws.length < 2) return;
                writeBlockRaw(block, raws[0]);
                spliceLines(i + 1, 0, raws.slice(1));
            });
        }

        /**
         * The whole document again, from `lines`. For a change that reaches across lines: what a
         * line is can depend on the ones above it. Line `line` keeps its place on screen.
         */
        function reloadDocument(lines, line, opts) {
            opts = opts || {};
            const va = line >= 0 ? editViewAnchor([line]) : null;
            const at = va ? va.block : Math.max(0, line);
            let sticky = 1;
            for (let i = 0; i < at && i < lines.length; i++) sticky += linesInBlockRaw(lines[i]);
            const was = HistoryManager.isRestoring;
            HistoryManager.isRestoring = true;
            try {
                loadMarkdownContent(lines.join('\n'), {
                    stickyLine: sticky, stickyCaret: opts.offset | 0,
                    stickyPad: va ? va.top : undefined, stickyAtTop: opts.atTop
                });
            } finally { HistoryManager.isRestoring = was; }
            settlePagesAfterReload(at);
        }

        /**
         * THE edit, in Preview and in Source. Lines `from`..`to` become `lines`; `to` before `from` puts
         * them in at `from`. Without from and to, `lines` is the whole document. Only what differs is
         * drawn again.
         *   caret   where the caret goes (placeCaret)
         *   select  or the selection to put back: { a, f } (placeSelection)
         *   reload  the change can alter what other lines are: read the text into lines again
         *   typing  the letters typed next belong to the same undo step
         */
        const REDRAW_MOST = 60;          // more changed lines than this: the page is drawn again whole
        function applyEdit(edit) {
            const source = state.mode === 'source';
            const all = source ? sourceEditor.value.split('\n')
                : DocumentModel.blocks.map(function (b) { return coerceBlockRaw(b.raw); });
            let from = edit.from | 0;
            let old = all.slice(from, edit.to == null ? all.length : edit.to + 1);
            let now = source ? edit.lines.slice() : edit.lines.map(coerceBlockRaw);
            if (!now.length && old.length === all.length) now.push('');             // a document has a line
            if (edit.reload && !source) {
                now = splitMarkdownToBlockRaws(all.slice(0, from).concat(now, all.slice(from + old.length)).join('\n'));
                old = all.slice();
                from = 0;
            }
            let head = 0, tail = 0;
            const most = Math.min(old.length, now.length);
            while (head < most && old[head] === now[head]) head++;
            while (tail < most - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
            old = old.slice(head, old.length - tail);
            now = now.slice(head, now.length - tail);
            from += head;
            const place = function () {
                if (edit.caret) placeCaret(edit.caret);
                else if (edit.select) placeSelection(edit.select.a, edit.select.f);
            };
            if (!old.length && !now.length) {
                place();
                return false;
            }
            return editStep(function () {
                if (source) {
                    // Whole lines come and go with the line break beside them.
                    if (!old.length || !now.length) {
                        const next = from + old.length;
                        if (next < all.length) { old.push(all[next]); now.push(all[next]); }
                        else { from--; old.unshift(all[from]); now.unshift(all[from]); }
                    }
                    const at = lineStart(all, from);
                    sourceEdit(at, at + old.join('\n').length, now.join('\n'));
                } else if (edit.reload && Math.max(old.length, now.length) > REDRAW_MOST) {
                    all.splice.apply(all, [from, old.length].concat(now));
                    reloadDocument(all.length ? all : [''], edit.caret ? edit.caret.line : edit.select ? edit.select.f.index : edit.at != null ? edit.at : from,
                        { offset: edit.caret && edit.caret.offset });
                } else {
                    const same = Math.min(old.length, now.length);
                    for (let i = 0; i < same; i++) if (old[i] !== now[i]) writeLine(from + i, now[i]);
                    if (old.length !== now.length) spliceLines(from + same, old.length - same, now.slice(same));
                }
                place();
            }, edit);
        }

        // ---- The caret ---------------------------------------------------------------

        let _caretTurn = 0;

        /**
         * The caret at a place in the document, on the line's element as it is on the page NOW.
         *   line            the model line
         *   offset, pics    characters shown before it, and pictures when it is right after one
         *   end             at the line's end instead
         *   tail, tailPics  or this many characters and pictures from the end
         *   cell            in a table: [row, column] (row -1 is the header), or the cell's number
         *   anchor          { index, offset }: the selection's other end; the view stays where it is
         * Placed at once, so the next key is right, and once more when the browser has settled:
         * a long document may draw the line again in between.
         */
        function placeCaret(at) {
            if (state.mode === 'source') {
                const p = { index: at.line, offset: at.end ? Infinity : at.offset | 0 };
                return placeSelection(p, p);
            }
            const turn = ++_caretTurn;
            let said = null;
            const put = function () {
                const b = at.anchor && lineOnPage(at.anchor.index) || showLine(at.line);
                if (!b) return;
                window.isProgrammaticFocus = true;
                focusBlock(b);
                if (at.anchor) drawSelection(at.anchor, { index: at.line, offset: at.offset | 0 });
                else putCaretInLine(b, at);
                updateActiveBlock();
                rememberSelection(true);
                if (!at.anchor) ensureCaretVisible(b);
                said = b.textContent;
            };
            put();
            setTimeout(function () {
                const b = lineOnPage(at.line);
                if (turn !== _caretTurn || (b && said !== b.textContent)) return;   // another key came first
                const sel = window.getSelection();
                if (b && sel && sel.rangeCount && b.contains(sel.focusNode)) return;
                put();
            }, 0);
        }

        /** The caret in one line's element: placeCaret's parameters. Never where nothing can be typed. */
        function putCaretInLine(block, at) {
            if (isRuleBlock(block)) return stepOffRule(block, !at.end);
            const cells = Array.prototype.slice.call(block.querySelectorAll('th, td'));
            if (cells.length) {
                const offset = at.tail != null ? block.textContent.length - at.tail : at.offset | 0;
                const start = function (c) {
                    const r = document.createRange();
                    r.selectNodeContents(block);
                    r.setEnd(c, 0);
                    return r.toString().length;
                };
                const cell = Array.isArray(at.cell) ? tableCellAt(block, at.cell[0], at.cell[1])
                    : cells[at.cell] || (at.end ? cells[cells.length - 1]
                    : offset && cells.find(function (c) { return start(c) + c.textContent.length >= offset; }) || cells[0]);
                placeCaretAtJoin(cell, Array.isArray(at.cell) || at.end ? endOfLinePoint(cell) : { offset: Math.max(0, offset - start(cell)) });
                return true;
            }
            const code = block.querySelector('pre code');
            if (code) return setCaretAtOffset(code, at.end ? code.textContent.length : at.offset | 0);
            if (at.tail != null) return placeCaretBeforeTail(block, at.tail, at.tailPics);
            // In a task item, after the checkbox: before it, what is typed next is lost.
            const text = block.querySelector('.task-text') || block;
            placeCaretAtJoin(text, at.end ? endOfLinePoint(text) : { offset: at.offset | 0, pics: at.pics | 0 });
            return true;
        }

        /** A rule line ("---") has no place for text. */
        function isRuleBlock(b) { return !!b && !!b.querySelector('hr') && !/\S/.test(b.textContent.replace(/\u200B/g, '')); }

        /** From a rule the caret goes to the next line it can be on, or if there is none the one before. */
        function stepOffRule(rule, down) {
            const beside = function (next) {
                let b = rule;
                do b = next ? b.nextElementSibling : b.previousElementSibling; while (b && (!b.classList.contains('block') || isRuleBlock(b)));
                return b;
            };
            const to = beside(down), back = to ? null : beside(!down);
            if (to || back) putCaretInLine(to || back, { end: to ? !down : down });
            return !!(to || back);
        }

        /** Is there nothing, text or picture, between a place in a line and the line's end (or start)? */
        function atLineEdge(block, end, node, offset) {
            const r = document.createRange();
            r.selectNodeContents(block);
            if (end) r.setStart(node, offset); else r.setEnd(node, offset);
            return !/[^\u200B\uFEFF]/.test(r.toString()) && !rangeHasPicture(block, r);
        }

        /** Where a caret is on screen. On an empty line of a cell it has no box: the <br> there has. */
        function caretBox(node, offset) {
            const r = document.createRange();
            r.setStart(node, offset);
            const boxes = r.getClientRects();
            const br = node.nodeType === 1 ? node.childNodes[offset] : offset >= node.nodeValue.length ? node.nextSibling : null;
            const box = boxes.length ? boxes[boxes.length - 1] : br && br.nodeName === 'BR' ? br.getBoundingClientRect() : null;
            return box && box.height ? box : null;
        }

        /** Is a place on the last (or first) row of what an element shows: a line, a cell? */
        function onEdgeRow(el, node, offset, down) {
            const all = document.createRange();
            all.selectNodeContents(el);
            const rows = Array.prototype.filter.call(all.getClientRects(), function (r) { return r.height > 0; });
            const at = caretBox(node, offset), mid = at && (at.top + at.bottom) / 2;
            return !rows.length || !at || rows.every(function (r) { return down ? mid >= r.top : mid <= r.bottom; });
        }

        // ---- A line taken apart, off the page ------------------------------------------

        /**
         * A line cut at a range inside it. Works on a copy of the line as it is drawn, so marks,
         * links and pictures come with their own half; the page is not touched.
         * Returns { head, tail, at }: the Markdown before and after the range, and where the head ends
         * (placeCaret's offset and pics).
         */
        function cutLine(block, range) {
            const copy = block.cloneNode(true);
            copy._tzSaid = block._tzSaid;
            const twin = function (node) {
                const path = [];
                for (let n = node; n !== block; n = n.parentNode) path.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n));
                return path.reduce(function (n, i) { return n.childNodes[i]; }, copy);
            };
            const r = document.createRange();
            r.setStart(twin(range.startContainer), range.startOffset);
            r.setEnd(twin(range.endContainer), range.endOffset);
            if (!r.collapsed) {
                r.deleteContents();
                removeEmptyInlineMarks(copy);
            }
            const whole = coerceBlockRaw(blockHtmlToMarkdown(copy));
            const rest = document.createRange();
            rest.selectNodeContents(copy);
            rest.setStart(r.startContainer, r.startOffset);
            const tail = tailRangeToMarkdown(rest);
            rest.deleteContents();
            removeEmptyInlineMarks(copy);
            return { whole: whole, head: coerceBlockRaw(blockHtmlToMarkdown(copy)), tail: tail, at: endOfLinePoint(copy) };
        }

        /** Where a line of this Markdown ends as it is drawn. */
        function drawnEnd(raw) {
            return raw === '' ? { offset: 0, pics: 0 } : endOfLinePoint(createPreviewBlockEl(raw, false));
        }

        // ---- The selection -------------------------------------------------------------

        /**
         * The edit that removes a selection of more than one line, or null: inside one line the
         * browser's own delete does it. Delete, typing, Enter, Cut and Paste all start here.
         */
        function selectionEdit() {
            const sel = window.getSelection();
            if (sel && sel.rangeCount && !sel.isCollapsed && selectionIsWholeEditor(sel.getRangeAt(0))) {
                return { lines: [''], reload: true, caret: { line: 0, offset: 0 } };
            }
            const spec = multiLineSelection();
            return spec && joinAcrossLines(documentLines(), spec);
        }

        /** What the selection puts on the clipboard: { text, html }. The text is Markdown. */
        function selectionForClipboard() {
            const sel = window.getSelection();
            const text = selectionToPlainText() || String(sel);
            const out = { text: text, html: '' };
            if (!text || !sel.rangeCount || sel.isCollapsed) return out;
            const range = sel.getRangeAt(0);
            // The HTML can only carry what is mounted: none rather than a part of the file.
            if (selectionIsWholeEditor(range) && (DocumentModel.virtEnabled || pageWindowingActive())) return out;
            const holder = document.createElement('div');
            // TypoZen's own: paste takes the text, which keeps the Markdown.
            holder.setAttribute('data-source', 'typozen');
            // Part of a code block: without its <pre>, Word and mail run the lines together.
            const within = range.commonAncestorContainer;
            const pre = (within.nodeType === 1 ? within : within.parentElement).closest('#editor pre');
            (pre ? holder.appendChild(document.createElement('pre')) : holder).appendChild(range.cloneContents());
            out.html = holder.outerHTML;
            return out;
        }

        /** Remove the selection, as one undo step (or part of the one it is in). */
        function deleteSelection() {
            const edit = selectionEdit();
            if (edit) return applyEdit(edit);
            const block = getAncestorBlock(window.getSelection().anchorNode);
            return block && editInPlace(block, function () { document.execCommand('delete'); });
        }

        // ---- Source --------------------------------------------------------------------

        /** The same for Source: `text` in place of from..to, then the selection. */
        function sourceEdit(from, to, text, selFrom, selTo) {
            return editStep(function () {
                withSourceScrollPreserved(function () {
                    sourceEditor.setRangeText(text, from, to, 'end');
                    if (selFrom != null) sourceEditor.setSelectionRange(selFrom, selTo == null ? selFrom : selTo);
                });
                resizeSourceEditor();
                rememberSelection(true);
            });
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
         * An offset in oldText, in newText: characters both share at the start keep their
         * offset, characters both share at the end keep their distance from the end, and an
         * offset inside the text that changed lands where the shared end begins -- where the
         * user's own text resumes. "Title" -> "## Title": 0 -> 3. "#|# Title" -> "Title": 0.
         */
        // The block markers at the start of a line as Source shows it: headings,
        // quotes, list and task markers, a callout's [!KIND].
        const FORMAT_MARKER_RE = /^(?:[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+|\[![A-Za-z]+\][ \t]*))*/;

        function formatCaretMapOffset(oldText, newText, off) {
            const a = String(oldText == null ? '' : oldText), b = String(newText == null ? '' : newText);
            off = Math.max(0, Math.min(a.length, off | 0));
            if (a === b) return off;
            // Anywhere up to the end of the line's markers -- before "1. " or inside "##" --
            // is the start of the text, and stays the start of the text: "|1. item" as
            // Heading 2 is "## |item", as "|Title" is "## |Title".
            const m0 = a.match(FORMAT_MARKER_RE)[0].length, m1 = b.match(FORMAT_MARKER_RE)[0].length;
            if (off <= m0) return m1;
            const max = Math.min(a.length, b.length);
            let p = 0;
            while (p < max && a.charCodeAt(p) === b.charCodeAt(p)) p++;
            let s = 0;
            while (s < max - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
            let out;
            if (off >= a.length - s) out = off + (b.length - a.length);
            else if (off <= p) out = off;
            else out = b.length - s;
            return Math.max(out, m1);
        }

        /**
         * The selection from `a` to `f` (the caret when they are the same), in the view in use. Each is
         * { index, offset, text }: a line, and a place counted in `text`, which is mapped into what the
         * line shows now. Without text, a place in what it shows now.
         */
        function placeSelection(a, f) {
            const source = state.mode === 'source', lines = source ? sourceEditor.value.split('\n') : null;
            const at = function (p) {
                const now = source ? lines[p.index] : visibleTextOfModelLine(p.index);
                return p.text == null ? Math.min(p.offset, now.length) : formatCaretMapOffset(p.text, now, p.offset);
            };
            const from = at(a), to = at(f), one = a.index === f.index && from === to;
            if (!source) {
                placeCaret({ line: f.index, offset: to, anchor: one ? null : { index: a.index, offset: from } });
                return true;
            }
            const pos = function (p, offset) { return lineStart(lines, p.index) + offset; };
            const s = pos(a, from), e = pos(f, to);
            sourceEditor.setSelectionRange(Math.min(s, e), Math.max(s, e), e < s ? 'backward' : 'forward');
            rememberSelection(true);
            return true;
        }

        /** Where line `i` starts in the text these lines make. */
        function lineStart(lines, i) { return i ? lines.slice(0, i).join('\n').length + 1 : 0; }
