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
            const spot = function (p) { return { index: p.index, offset: p.offset, pics: p.pics }; };
            if (!isCaret(s) || s.f.pics) at.pts = { a: spot(s.a), f: spot(s.f) };
            return at;
        }

        /**
         * May the text be changed now? Not in Reader, a book or a PDF, nor while another document is on its way. Every edit asks here
         * (editStep, undo, paste): each command had a check of its own, and Ctrl+Z in Reader had none (2026-12-29).
         */
        function mayEdit() {
            if (window.tzPdfActive || DocumentModel.kind === 'epub' || documentOnItsWay()) return false;
            return state.mode === 'source' ? !sourceEditor.readOnly : editor.getAttribute('contenteditable') !== 'false';
        }

        /**
         * Everything `change` does is one undo step, with the caret from before it and after it.
         * Steps nest: one inside another joins it. `change` returns false when it did nothing.
         * opts.typing: the letters typed next belong to this step too. opts.at: made from a panel
         * (Replace), away from the caret; undo and redo go to this line.
         */
        function editStep(change, opts) {
            if (_editDepth) return change();
            if (!HistoryManager.isRestoring && !mayEdit()) return false;
            const seen = opts && opts.at != null && state.mode !== 'source'
                ? { mode: 'wysiwyg', blockIndex: opts.at, offset: 0, anchorIndex: opts.at, exact: true } : null;
            const before = seen || caretForHistory();
            HistoryManager.beginEdit();
            _editDepth++;
            let out;
            try { out = change(); }
            catch (e) { window.tzDocumentSuspect('edit', e); throw e; }
            finally { _editDepth--; }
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
            getMarkdownContent();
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
            const was = block.getAttribute('data-raw') || '', raw = serializeBlockDomToRaw(block);
            block.setAttribute('data-raw', raw);
            // The words of a bold that runs on, or its mark, may have gone with the edit: the other line's mark too, then.
            if (boldRunsOn(block) && (!raw.trim() || loneBoldMarks(raw).length !== loneBoldMarks(was).length)) {
                const i = DocumentModel.modelIndexOfEl(block), all = documentLines();
                all[i] = was;
                const m = mendBold(all, i, 1, [raw]);
                m.lines.forEach(function (line, k) { if (m.from + k !== i && line !== all[m.from + k]) writeLine(m.from + k, line); });
                block.removeAttribute('data-md-bold-pre');
                block.removeAttribute('data-md-bold-post');
            }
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
                    raws.forEach(function (raw, k) { all.appendChild(createPreviewBlockEl(raw, at + k)); });
                    editor.insertBefore(all, above ? above.nextSibling : below);
                }
            }
            if (!DocumentModel.virtEnabled) endPartWhereItEnds(at + raws.length);
            _contentCache = null;
        }

        /** Pages: the part of a long document on the page still ends where the next begins, after an edit above line `below`. */
        function endPartWhereItEnds(below) {
            if (!pageWindowingActive() || PageChunks.mounted < 0) return;
            const end = PageChunks.endBlockOfChunk(PageChunks.mounted, DocumentModel.blocks.length), drawn = editor.querySelectorAll('.block[data-model-index]');
            let last = drawn.length ? DocumentModel.modelIndexOfEl(drawn[drawn.length - 1]) : -1;
            if (last < 0 || DocumentModel.modelIndexOfEl(drawn[0]) >= end) return;
            for (let i = drawn.length - 1; last >= end && last > below; i--, last--) drawn[i].remove();
            if (last + 1 < end) drawn[drawn.length - 1].after(blocksFragment(last + 1, end));      // before the empty last column
        }

        /** An editor with no line at all gets one. */
        function firstLine() {
            if (!lineOnPage(0)) spliceLines(0, 0, ['']);
            return lineOnPage(0);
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
            if (_marksDue) settleMarks();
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
         *   exact   the lines are the document as it was (undo): nothing in them is put right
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
            const onlyChanged = function () {
                let head = 0, tail = 0;
                const most = Math.min(old.length, now.length);
                while (head < most && old[head] === now[head]) head++;
                while (tail < most - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
                old = old.slice(head, old.length - tail);
                now = now.slice(head, now.length - tail);
                from += head;
            };
            onlyChanged();
            if (!source && !edit.exact && (old.length || now.length)) {
                const m = mendBold(all, from, old.length, now);
                from = m.from; old = all.slice(from, from + m.count); now = m.lines;
                onlyChanged();
            }
            const place = function () {
                if (edit.caret) placeCaret(edit.caret);
                else if (edit.select) placeSelection(edit.select.a, edit.select.f);
            };
            if (!old.length && !now.length) {
                place();
                return false;
            }
            readerMayMove(true);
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
                    // Not for a tick in a box, which says no place for the caret: the caret's line would be drawn again under it.
                    if (edit.caret || edit.select || edit.reload) redrawBoldAcross(from, from + now.length);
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
                focusBlock(b);
                if (at.anchor) drawSelection(at.anchor, { index: at.line, offset: at.offset | 0, pics: at.pics });
                else putCaretInLine(b, at);
                updateActiveBlock();
                if (!at.anchor) ensureCaretVisible(b);
                said = b.textContent;
            };
            put();
            laterHere(function () {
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

        /** The rows of a line as drawn, in the order they are read: a line that runs on in the next column goes on there. */
        function rowsOf(el) {
            const rows = [], tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), of = document.createRange();
            for (let n = tw.nextNode(); n; n = tw.nextNode()) {
                if (n.nodeType === 1 && !/^(IMG|BR)$/.test(n.nodeName)) continue;       // the words and pictures, not the boxes round them
                if (n.nodeType === 3) of.selectNodeContents(n);       // not selectNode: that counts all the pieces before it, each time
                for (const r of (n.nodeType === 3 ? of : n).getClientRects()) {
                    if (!r.height) continue;
                    const last = rows[rows.length - 1];
                    if (last && Math.min(last.bottom, r.bottom) - Math.max(last.top, r.top) > Math.min(last.bottom - last.top, r.height) / 2 && r.left >= last.left - 1) {
                        last.top = Math.min(last.top, r.top); last.bottom = Math.max(last.bottom, r.bottom); last.right = Math.max(last.right, r.right);
                    } else rows.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
                }
            }
            return rows;
        }
        /** Which of `rows` a place is in; -1: none. */
        function rowAt(rows, node, offset) {
            const at = caretBox(node, offset), mid = at && (at.top + at.bottom) / 2;
            return at ? rows.findIndex(function (r) { return mid >= r.top && mid <= r.bottom && at.left >= r.left - 2 && at.left <= r.right + 2; }) : -1;
        }
        /** Is a place on the last (or first) row of what an element shows: a line, a cell? */
        function onEdgeRow(el, node, offset, down) {
            const rows = rowsOf(el), i = rowAt(rows, node, offset);
            return i < 0 || i === (down ? rows.length - 1 : 0);
        }
        /** The place in a row of `el` nearest to `x`: first (`false`), last (`true`), or row index `n`. By halves, and wherever it is: a page not on screen has rows too. */
        function pointInRow(el, last, x, preRows) {
            const rows = preRows || rowsOf(el), want = typeof last === 'number' ? last : (last ? rows.length - 1 : 0), len = (el.textContent || '').length;
            if (!rows.length) return pointForOffset(el, last ? len : 0);
            const before = function (o) {
                const p = pointForOffset(el, o), i = rowAt(rows, p.node, p.offset), at = caretBox(p.node, p.offset);
                if (!at) return i >= 0 && i < want;
                return i !== want ? i >= 0 && i < want : at.left < x;
            };
            let lo = 0, hi = len;
            while (lo < hi) { const m = (lo + hi) >> 1; if (before(m)) lo = m + 1; else hi = m; }
            const x0 = function (o) { const p = pointForOffset(el, o), b = caretBox(p.node, p.offset); return b && rowAt(rows, p.node, p.offset) === want ? Math.abs(b.left - x) : 1e9; };
            return pointForOffset(el, lo > 0 && x0(lo - 1) < x0(lo) ? lo - 1 : lo);
        }

        // ---- A line taken apart --------------------------------------------------------

        /**
         * A line split at a selection inside it, or at the caret: { head, tail }, the Markdown before and after, each a line of its
         * own; `end`, a heading's closing #s, for the line that stays the heading (headingClosed); `whole`, the line without what was selected; `at`, where that was (placeCaret's offset and pics), and `left`, the
         * letters and pictures after it.
         * The file's text is cut, and the page only says where. It was made from the page again, which does not show everything
         * a line says, and a line it could not tell was saved as it looked (2026-12-31).
         */
        function splitLine(range) {
            const a = pointInLine(range.startContainer, range.startOffset), b = pointInLine(range.endContainer, range.endOffset);
            const raw = documentLines()[a.index], runs = visibleRunsOfRaw(raw, a.index), run = runs[Math.max(0, a.cell)];
            // Until a line is drawn again it shows what was typed, marks and all, and spaces the file has not: then the place is read back.
            const text = a.cell < 0 ? run.plain : a.text;
            if (text !== a.text) {
                run.at = run.plainAt;
                run.len = text.length;
                [[a, range.startContainer, range.startOffset], [b, range.endContainer, range.endOffset]].forEach(function (q) {
                    const x = placeAsWritten(raw, q[1], q[2]), shows = function (n) { return n < x; };
                    Object.assign(q[0], { offset: run.at.slice(0, text.length).filter(shows).length, pics: runs.pics.filter(function (m) { return shows(m.from); }).length, allPics: runs.pics.length });
                });
            }
            const marks = run.spans.filter(function (s) { return s.kind !== 'image'; }).sort(function (s, t) { return s.from - t.from || t.to - s.to; });
            const here = Object.assign([run], { pics: runs.pics });
            // Between two letters is a caret right after the first; a selection starts right before the next letter or picture.
            const next = function (p) {
                const at = run.at[p.offset - run.shown], pic = runs.pics[p.pics];
                return Math.min(at == null ? run.to : at, pic ? pic.from : run.to);
            };
            // Never inside a mark, and past the marks that end there: they go with their words.
            const place = function (x) {
                let was;
                do {
                    was = x;
                    marks.forEach(function (s) { if (x > s.from && x <= s.words) x = s.from; else if (x >= s.end && x < s.to) x = s.to; });
                } while (x !== was);
                return x;
            };
            const behind = function (p) { return rawOffsetOfVisible(here, p.offset, p.pics); };
            const from = place(range.collapsed ? behind(a) : next(a)), to = range.collapsed ? from : Math.max(from, place(behind(b)));
            const round = function (x) { return marks.filter(function (s) { return s.words < x && x < s.end; }); };
            // A bold, italic or strike has no space just inside its marks; code and a link may.
            const tight = function (s) { return /^[*_~]/.test(s.open); };
            const closed = function (md, open) { return open.reduceRight(function (t, s) { return tight(s) ? markWords(t, '', s.close) : t + s.close; }, md); };
            const opened = function (md, open) { return open.reduceRight(function (t, s) { return tight(s) ? markWords(t, s.open, '') : s.open + t; }, md); };
            const outer = round(from), inner = round(to), but = function (these, those) { return these.filter(function (s) { return those.indexOf(s) < 0; }); };
            const before = raw.slice(run.from, from), after = raw.slice(to, run.to), end = raw.slice(run.to);
            // Marks that touch ("*a***b**") can read otherwise once they are parted. Then they are parted as they are written, at the
            // first place between the same two letters where the half shows its own words.
            const half = function (md, p, words, wrap, cut) {
                const reads = function (t) { return readAsDrawn(t, 0, t.length, wrap).plain === words; };
                if (a.cell >= 0 || reads(md)) return md;
                for (let x = behind(p); x <= next(p); x++) if (reads(cut(x))) return cut(x);
                return cut(behind(p));
            };
            const head = half(closed(before, outer), a, text.slice(0, a.offset), { pre: run.wrap.pre }, function (x) { return raw.slice(run.from, x); });
            const tail = half(opened(after, inner), b, text.slice(b.offset), { post: run.wrap.post }, function (x) { return raw.slice(x, run.to); });
            const pre = raw.slice(0, run.from), left = joinLineRaws(closed(before, but(outer, inner)), opened(after, but(inner, outer)));
            return { head: pre + head, tail: tail, end: end, whole: a.cell < 0 ? headingClosed(pre + left, end) : pre + left + end,
                at: { offset: a.offset, pics: a.pics }, left: { tail: text.length - b.offset, tailPics: b.allPics - b.pics } };
        }

        /** Where a place on the page stands in its line's Markdown: the line is read back with a sign there. */
        function placeAsWritten(raw, node, offset) {
            const block = getAncestorBlock(node), copy = block.cloneNode(true), sign = '\uE000', path = [];
            for (let n = node; n !== block; n = n.parentNode) path.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n));
            const there = document.createRange();
            there.setStart(path.reduce(function (n, k) { return n.childNodes[k]; }, copy), offset);
            there.insertNode(document.createTextNode(sign));
            copy._tzAsTyped = block._tzAsTyped;
            const parts = blockDomToMarkdown(copy).split(sign), head = parts[0], rest = parts[1];
            if (parts.length === 2 && raw.endsWith(rest)) return raw.length - rest.length;
            if (parts.length !== 2 || !raw.startsWith(head)) window.tzLogException('splitting a line', new Error('the line drawn is not the one written'));
            return Math.min(raw.length, head.length);
        }

        /** A heading with its closing #s back, if it has words: "##  ##" shows them. */
        function headingClosed(raw, end) { return structuralMarkerOnly(raw) ? raw : raw + end; }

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

        /** For other programs only: HTML shows a line's first space as nothing and a run of them as one, so those are no-break spaces there. */
        function showSpacesInHtml(box) {
            const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
            let line = null, after = true, n;
            while ((n = texts.nextNode())) {
                if (n.parentElement.closest('pre')) continue;
                const its = n.parentElement.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, .block') || box;
                if (its !== line) { line = its; after = true; }
                n.nodeValue = n.nodeValue.replace(/[\s\S]/g, function (c) { const had = after; after = c === ' '; return after && had ? '\u00a0' : c; });
            }
        }

        /** What the selection puts on the clipboard: { text, html }. The text is Markdown. */
        function selectionForClipboard() {
            const sel = window.getSelection();
            const text = selectionToPlainText() || String(sel);
            const out = { text: text, html: '' };
            if (!text || !sel.rangeCount || sel.isCollapsed) return out;
            const range = sel.getRangeAt(0);
            // Unmounted lines (long or paginated documents): render from the Markdown text, up to 10,000 blocks.
            const spec = multiLineSelection();
            let unmounted = selectionIsWholeEditor(range) && (DocumentModel.virtEnabled || pageWindowingActive());
            if (!unmounted && spec) {
                for (let i = spec.fromIdx; i <= spec.toIdx; i++) if (!lineOnPage(i)) { unmounted = true; break; }
            }
            let raws = null;
            if (unmounted) {
                raws = splitMarkdownToBlockRaws(text);
                if (raws.length > 10000) return out;
            }
            const holder = document.createElement('div');
            // TypoZen's own: paste takes the text, which keeps the Markdown.
            holder.setAttribute('data-source', 'typozen');
            if (raws) {
                for (let i = 0; i < raws.length; i++) holder.appendChild(createPreviewBlockEl(raws[i]));
            } else {
                // Part of a code block: without its <pre>, Word and mail run the lines together.
                const within = range.commonAncestorContainer;
                const pre = (within.nodeType === 1 ? within : within.parentElement).closest('#editor pre');
                (pre ? holder.appendChild(document.createElement('pre')) : holder).appendChild(range.cloneContents());
            }
            showSpacesInHtml(holder);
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
         * { index, offset, text, pics }: a line, and a place counted in `text`, which is mapped into what the
         * line shows now, and the pictures before it. Without text, a place in what it shows now.
         */
        function placeSelection(a, f) {
            const source = state.mode === 'source', lines = source ? sourceEditor.value.split('\n') : null;
            const at = function (p) {
                const now = source ? lines[p.index] : visibleTextOfModelLine(p.index);
                return p.text == null ? Math.min(p.offset, now.length) : formatCaretMapOffset(p.text, now, p.offset);
            };
            const from = at(a), to = at(f), one = a.index === f.index && from === to && (a.pics | 0) === (f.pics | 0);
            if (!source) {
                placeCaret({ line: f.index, offset: to, pics: f.pics, anchor: one ? null : { index: a.index, offset: from, pics: a.pics } });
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
