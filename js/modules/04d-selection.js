// TypoZen module: 04d-selection.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Where the caret or selection is in Preview: one record, _sel, in lines and characters. It outlives
// what the browser's own selection does not: a menu taking the keyboard, a line drawn again, and a
// line that scrolling has taken off the page (a long document is only partly on it).
//   rememberSelection()   reads the browser's selection into it
//   currentSelection()    what is selected now, wherever the keyboard is
//   drawSelection(a, f)   selects from a to f
// Source keeps its own selection and needs none of this.

        // ---- A place in the document --------------------------------------------------

        /**
         * A place in a line: { index, offset, text, pics, allPics, cell }. The model line, the characters
         * shown before it, the text they are counted in, the pictures before it and in the whole line
         * (characters cannot say which side of a picture it is), and the table cell's number, or -1.
         */
        function pointInLine(node, offset) {
            const block = node && getAncestorBlock(node);
            if (!block || !editor.contains(block)) return null;
            const index = DocumentModel.modelIndexOfEl(block);
            if (index < 0) return null;
            const before = document.createRange();
            before.selectNodeContents(block);
            before.setEnd(node, offset);
            const imgs = block.querySelectorAll('img'), cell = (node.nodeType === 1 ? node : node.parentElement).closest('td, th');
            let pics = 0;
            while (pics < imgs.length && before.comparePoint(imgs[pics], 0) <= 0) pics++;
            return { index: index, offset: before.toString().length, text: block.textContent || '', pics: pics, allPics: imgs.length,
                cell: cell ? Array.prototype.indexOf.call(block.querySelectorAll('td, th'), cell) : -1 };
        }

        /** One end of a line that may not be on the page. */
        function lineEndPoint(index, end) {
            const text = visibleTextOfModelLine(index), el = lineOnPage(index), n = el ? el.querySelectorAll('img').length : 0;
            return { index: index, offset: end ? text.length : 0, text: text, pics: end ? n : 0, allPics: n, cell: -1 };
        }

        function sameSpot(p, q) {
            return p === q || (!!p && !!q && p.index === q.index && p.offset === q.offset && (p.pics | 0) === (q.pics | 0));
        }

        /** Range point for an offset (-1: the end), falling back to the block's own edges when the
         *  text walk finds nothing: a picture or an empty line has no text node to land in. */
        function pointForOffset(el, offset) {
            if (!el) return null;
            if (offset < 0) return { node: el, offset: el.childNodes.length };
            const hit = locateOffsetInBlock(el, offset);
            if (hit) return hit.before ? { node: hit.node.parentNode, offset: 0 } : hit;
            return { node: el, offset: offset > 0 ? el.childNodes.length : 0 };
        }

        /** A place as the browser names it: in its line if that is on the page, else the edge of what is. */
        function livePoint(p) {
            const el = lineOnPage(p.index);
            if (!el) {
                const all = editor.querySelectorAll('.block[data-model-index]'), first = all[0], last = all[all.length - 1];
                if (!first) return null;
                return p.index < DocumentModel.modelIndexOfEl(first) ? { node: first, offset: 0 } : { node: last, offset: last.childNodes.length };
            }
            const cell = p.cell >= 0 ? tableCellMap(el)[p.cell] : null;
            const img = p.pics && !/\S/.test(el.textContent) ? el.querySelectorAll('img')[p.pics - 1] : null;
            const at = img ? { node: img.parentNode, offset: Array.prototype.indexOf.call(img.parentNode.childNodes, img) + 1 }
                : cell ? pointForOffset(cell.el, Math.max(0, p.offset - cell.start)) : pointForOffset(el, p.offset);
            return { node: at.node, offset: at.offset, mounted: true };
        }

        /** The text a model line shows, on the page or not (same measure as range.toString()). */
        function visibleTextOfModelLine(index) {
            const el = lineOnPage(index);
            if (el) return el.textContent || '';
            DocumentModel.syncMountedToModel();
            const block = DocumentModel.blocks[index], line = document.createElement('div');
            if (!block) return '';
            line.className = 'block';
            renderBlockPreview(line, block.raw);
            return line.textContent || '';
        }

        /** Every selection the page makes for itself is made here, or in drawSelection. */
        function selectRange(range) {
            const live = window.getSelection();
            live.removeAllRanges();
            live.addRange(range);
        }

        // ---- The record ---------------------------------------------------------------

        /**
         * { a, f, drawn, doc, mouse }: from a (where it was started) to f (where it goes). They are the
         * same for a caret. `drawn` is where the browser's selection starts and ends when it can only show
         * part of this one. `mouse`: made with the mouse, so its lines are kept on the page.
         */
        let _sel = null;
        let _mouseDown = false;
        // Counts documents opened: a caret remembered in another document is not this one's.
        let _caretDocGen = 0;

        function isCaret(s) { return sameSpot(s.a, s.f); }

        /** Has the keyboard gone to a menu, a panel or another window? The browser then reports a caret. */
        function keyboardIsElsewhere() {
            const on = document.activeElement;
            return !document.hasFocus() || (editor.isContentEditable && on !== editor && !editor.contains(on));
        }

        /** Read the browser's selection. placed: put there by us, so it counts wherever the keyboard is. */
        function rememberSelection(placed) {
            if (state.mode === 'source') { if (isSourceFocused()) window.__tzLastUiInput = null; return; }
            const live = window.getSelection();
            if (!live || !live.rangeCount) return;
            const bare = live.isCollapsed, was = _sel && _sel.doc === _caretDocGen ? _sel : null;
            let a = pointInLine(live.anchorNode, live.anchorOffset), f = bare ? a : pointInLine(live.focusNode, live.focusOffset);
            let drawn = null;
            if (!bare && selectionIsWholeEditor(live.getRangeAt(0))) {
                a = lineEndPoint(0, false);
                f = lineEndPoint(DocumentModel.blocks.length - 1, true);
            } else if (!bare && was && was.drawn && sameSpot(a, was.drawn.a)) {
                if (sameSpot(f, was.drawn.f)) return;                  // as we drew it: it stands
                if (f) { drawn = { a: a, f: f }; a = was.a; }          // extended from there
            } else if (!bare && !a && f && was) {
                drawn = { a: null, f: f };                             // Shift+click, the caret's line off the page
                a = was.a;
            } else if (!bare && a && !f && editor.contains(live.focusNode)) {
                f = edgePoint(live.focusNode, live.focusOffset);       // dragged off the end of the lines
            } else if (bare && a && _mouseDown && was && was.mouse && !isCaret(was)) {
                a = was.a;                                             // a redraw in mid-drag collapsed it
            }
            if (!a || !f) return;                                      // in no line: keep what is remembered
            if (bare && !placed && was && !isCaret(was) && keyboardIsElsewhere()) return;
            _sel = { a: a, f: f, drawn: drawn, doc: _caretDocGen, mouse: _mouseDown || (!bare && !!was && was.mouse && sameSpot(a, was.a)) };
            window.__tzLastUiInput = null;
        }

        /** Beside the lines, not in one (past the last, or in the space standing for lines off the page). */
        function edgePoint(node, offset) {
            const all = editor.querySelectorAll('.block[data-model-index]'), at = document.createRange();
            if (!all.length) return null;
            at.setStart(node, offset);
            const below = Array.prototype.find.call(all, function (b) { return at.comparePoint(b, 0) >= 0; });
            return below ? lineEndPoint(DocumentModel.modelIndexOfEl(below), false) : lineEndPoint(DocumentModel.modelIndexOfEl(all[all.length - 1]), true);
        }

        /** What is selected, { a, f, drawn }, in the text the lines show now; null when nothing ever was. */
        function currentSelection() {
            rememberSelection();
            if (state.mode === 'source' || !_sel || _sel.doc !== _caretDocGen) return null;
            const now = function (p) {
                if (!DocumentModel.blocks[p.index]) return null;
                const text = visibleTextOfModelLine(p.index);
                return text === p.text ? p : Object.assign({}, p, { offset: formatCaretMapOffset(p.text, text, p.offset), text: text });
            };
            const a = now(_sel.a), f = isCaret(_sel) ? a : now(_sel.f);
            return a && f ? { a: a, f: f, drawn: _sel.drawn } : null;
        }

        /**
         * Select from a to f: { index, offset } (-1: the line's end), the same for a caret. The browser can
         * only select what is on the page; the rest is remembered, and copy, delete and typing take all of
         * it. False when neither end is on the page: remembered, and the next key goes to it.
         */
        function drawSelection(a, f) {
            const lines = DocumentModel.blocks.length;
            if (!(a.index >= 0 && a.index < lines && f.index >= 0 && f.index < lines)) return false;
            const full = function (p) {
                const text = visibleTextOfModelLine(p.index);
                return Object.assign({ pics: 0, allPics: 0, cell: -1 }, p, { text: text, offset: p.offset < 0 ? text.length : Math.min(p.offset, text.length) });
            };
            const from = full(a), to = sameSpot(a, f) ? from : full(f), live = window.getSelection();
            const la = livePoint(from), lf = to === from ? la : livePoint(to), one = la && la.mounted, two = lf && lf.mounted;
            const mouse = !!_sel && _sel.mouse && sameSpot(_sel.a, from) && sameSpot(_sel.f, to);
            _sel = { a: from, f: to, drawn: null, doc: _caretDocGen, mouse: mouse };
            if (!one && !two) {
                live.collapse(editor, 0);
                // Shift+click from here: the browser takes the first line on the page for its start.
                const first = editor.querySelector('.block[data-model-index]');
                if (first) _sel.drawn = { a: lineEndPoint(DocumentModel.modelIndexOfEl(first), false), f: null };
                return false;
            }
            if (from === to && from.cell < 0 && !from.pics) setCaretAtOffset(lineOnPage(from.index), from.offset);
            else live.setBaseAndExtent(la.node, la.offset, lf.node, lf.offset);
            if (one && two) rememberSelection(true);
            else _sel.drawn = { a: pointInLine(live.anchorNode, live.anchorOffset), f: pointInLine(live.focusNode, live.focusOffset) };
            _sel.mouse = mouse;
            return true;
        }

        /** Is the browser's selection a caret in no line? Its line has left the page, or a menu took it. */
        function caretIsLost() {
            const live = window.getSelection();
            return !live || !live.rangeCount || !editor.contains(live.anchorNode) || (live.isCollapsed && !getAncestorBlock(live.anchorNode));
        }
        /** Then put it back, bringing its line into view. */
        function bringCaretBack() {
            const s = caretIsLost() && currentSelection();
            return !!s && placeSelection(s.a, s.f);
        }

        /**
         * A document nobody has clicked or typed in yet has no caret, and the browser drew one in the corner
         * of the page: Delete did nothing there and Right skipped the first line (Ed, 2026-12-26). It gets one
         * at the start of the text on screen, and again there when the view has moved since. Not a place
         * anyone chose, so a change of tab or view does not carry it (startCaretStands).
         */
        let _startCaret = null;
        function startCaretStands() { return !!_startCaret && !!_sel && _sel.doc === _caretDocGen && isCaret(_sel) && sameSpot(_sel.a, _startCaret); }
        function startCaret() {
            const on = document.activeElement;
            if (state.mode === 'source' || !editor.isContentEditable || _mouseDown || (on !== editor && !editor.contains(on))) return;
            // With nothing remembered, a caret at the start of the first line here is the browser's own, from
            // taking the keyboard.
            const live = window.getSelection(), fresh = !_sel || _sel.doc !== _caretDocGen;
            const p = fresh && live.rangeCount && live.isCollapsed ? pointInLine(live.anchorNode, live.anchorOffset) : null;
            const browsers = !!p && !p.offset && !p.pics && lineOnPage(p.index) === editor.querySelector('.block');
            if (!browsers && (currentSelection() ? !startCaretStands() || viewCaretIsShown() : !caretIsLost())) return;
            const range = startOfTextInView();
            if (!range) return;
            selectRange(range);
            rememberSelection(true);
            _startCaret = _sel && _sel.a;
            updateActiveBlock();
        }

        /** The selection in one line, as { start, end, text }; null when it is not all in that line. */
        function getPlainOffsetsInBlock(block) {
            const s = currentSelection(), i = DocumentModel.modelIndexOfEl(block);
            if (!s || s.a.index !== i || s.f.index !== i) return null;
            const start = Math.min(s.a.offset, s.f.offset), end = Math.max(s.a.offset, s.f.offset);
            return { start: start, end: end, text: s.a.text.slice(start, end) };
        }

        /**
         * A selection of more than one line, or null: its first and last line, the words of the first before
         * it and of the last after it. For a line that is only a picture, headPic and tailPic say whether the
         * picture is outside it (null: the line has words). startCell and endCell: the table cells it starts and ends in.
         */
        function multiLineSelection() {
            const s = currentSelection();
            if (!s || s.a.index === s.f.index) return null;
            const lo = s.a.index < s.f.index ? s.a : s.f, hi = lo === s.a ? s.f : s.a;
            const only = function (p) { return p.allPics && !/\S/.test(p.text); };
            return {
                fromIdx: lo.index, toIdx: hi.index, prefix: lo.text.slice(0, lo.offset), suffix: hi.text.slice(hi.offset),
                headPic: only(lo) ? lo.pics > 0 : null, tailPic: only(hi) ? hi.pics < hi.allPics : null, startCell: lo.cell, endCell: hi.cell
            };
        }

        /** What is selected, as Markdown: whole lines as they are written, parts with their marks. */
        function selectionToPlainText() {
            const live = window.getSelection();
            const s = live && live.rangeCount && currentSelection();
            if (!s || isCaret(s)) return '';
            const back = s.f.index < s.a.index || (s.f.index === s.a.index && (s.f.offset < s.a.offset || s.f.pics < s.a.pics));
            const lo = back ? s.f : s.a, hi = back ? s.a : s.f, lines = documentLines();
            return lines.slice(lo.index, hi.index + 1).map(function (raw, n) {
                const i = lo.index + n, from = i === lo.index ? lo : null, to = i === hi.index ? hi : null;
                const start = from ? from.offset : 0, before = from ? from.pics : 0;
                if (!start && !before && (!to || (to.offset >= to.text.length && to.pics >= to.allPics))) return raw;
                const text = (from || to).text, all = (from || to).allPics, end = to ? to.offset : text.length;
                const md = partialLineMarkdown(raw, start, end, all ? { from: before, to: to ? to.pics : all } : null);
                // Part of a code block keeps its lines; anywhere else a line break inside a line is the browser's.
                return md != null ? md : text.slice(start, end).replace(tzFenceRaw(raw) ? /\r/g : /[\r\n]+/g, tzFenceRaw(raw) ? '' : ' ');
            }).join('\n');
        }

        // ---- Kept while lines are drawn again ----------------------------------------------

        /** What to put back after the lines on the page are replaced, or null. With no line on the page a
         *  document is being loaded, and what is remembered was in the last one. */
        function captureSelectionForRemount() {
            const live = window.getSelection();
            return live && live.rangeCount && editor.contains(live.anchorNode) && editor.querySelector('.block') ? currentSelection() : null;
        }
        function restoreSelectionAfterRemount(s) {
            if (s) drawSelection(s.a, s.f);
        }

        /** How many lines may be kept on the page for a selection: past any made by hand in one document. */
        const SEL_DRAG_MAX_EXTEND = 20000;

        /** The lines of a selection made with the mouse: they stay on the page, so that scrolling away from
         *  where a drag started does not end it, or change what it copies. Null when there is none. */
        function selectionHoldSpan() {
            if (!_sel || !_sel.mouse || _sel.drawn || (!_mouseDown && window.getSelection().isCollapsed)) return null;
            const lo = Math.min(_sel.a.index, _sel.f.index), hi = Math.max(_sel.a.index, _sel.f.index);
            return hi - lo > SEL_DRAG_MAX_EXTEND ? null : { lo: lo, hi: hi };
        }

        document.addEventListener('mousedown', function (e) {
            if (e.button !== 0 || !editor.contains(e.target)) return;
            _mouseDown = true;
            if (_sel && !e.shiftKey) { _sel.mouse = false; _sel.drawn = null; }      // a new selection starts
        }, true);
        document.addEventListener('mouseup', function (e) {
            if (!_mouseDown) return;
            // Clicking an empty line that is first on the page puts the browser's caret beside it.
            const live = window.getSelection(), line = live.isCollapsed && live.anchorNode === editor && getAncestorBlock(e.target);
            if (line) setCaretAtOffset(line, 0);
            rememberSelection();
            _mouseDown = false;
            if (_sel && _sel.drawn && state.mode !== 'source') drawSelection(_sel.a, _sel.f);
        }, true);
        // selectionchange comes a moment after the caret moves: a dialog opened by the next key was first.
        editor.addEventListener('blur', function () { rememberSelection(); });
        document.addEventListener('selectionchange', function () {
            const source = state.mode === 'source';
            rememberSelection();
            if (source ? !isSourceFocused() : !editor.contains(window.getSelection().anchorNode)) { updateStats(false); return; }
            updateActiveBlock();
            if (source) rememberStickyFromSourceIfFocused(); else rememberStickyFromPreviewIfFocused();
            updateStats(false);
        });

        // ---- The whole document, and a page at a time --------------------------------------

        /**
         * The selection as one line per .block.
         *
         * Every block is a <div> wrapping a <p>, and the browser's own text/plain
         * serialization gives paragraph-level elements blank-line separation — so copying
         * four lines into Notepad pasted them double-spaced. Walk the selected blocks and
         * join with single newlines instead.
         */
        /**
         * Is this "select everything", over a document the DOM only partly holds?
         *
         * Ctrl+A selects the editor's CONTENTS (`selectNodeContents(editor)`), and under
         * virtualisation or page windowing those contents are a window onto the document,
         * not the document: 54 blocks of 3767 on the scroll fixture. Anything that then
         * walks the mounted blocks is copying a projection -- measured at 2,797 characters
         * of a 205,842-character file, 1%, onto the clipboard with nothing to say so.
         *
         * The same projection-for-document mistake getMarkdownContent() is guarded against,
         * where its comment reads "saving would have written the window and discarded the
         * rest of the file". The model is the document; ask it.
         */
        /**
         * Ctrl+A uses selectNodeContents(editor). getAncestorBlock stops at #editor, so
         * both ends of that range are null — Cut/Delete used to treat it as "not
         * multi-block" and fall through to the browser.
         */
        function selectionIsWholeEditor(range) {
            try {
                if (!editor || !range) return false;
                return range.startContainer === editor && range.endContainer === editor
                    && range.startOffset === 0
                    && range.endOffset === editor.childNodes.length;
            } catch (e) { return false; }
        }

        /**
         * Select the whole document.
         *
         * selectNodeContents(editor) exactly, and deliberately nothing cleverer. That is
         * the shape the rest of the app recognises: selectionIsWholeEditor() above tests
         * for start and end being #editor itself with the offsets covering every child,
         * and copy, cut, delete and Export all branch on it to read the MODEL rather than
         * the mounted window. A range that merely covers the same text on screen would
         * look identical to a reader and turn Select All + Copy back into copying 1% of
         * the file -- 2,797 characters of 205,842, which is the bug that predicate exists
         * to prevent.
         *
         * Source is a textarea and selects itself; the caller decides which surface it is
         * talking about.
         */
        function selectAllDocument() {
            try {
                if (!editor) return false;
                const range = document.createRange();
                range.selectNodeContents(editor);
                selectRange(range);
                return true;
            } catch (e) { return false; }
        }

        /**
         * Shift+PageDown / Shift+PageUp in Preview: scroll a page, as PageDown does, and move
         * the selection's focus to whatever is now under the point it was at -- one page on,
         * as in Notepad and Source. (0.20.7; Shift was ignored and the key selected nothing.)
         *
         * select === false: PageDown / PageUp alone -- the same move, the CARET going to that
         * point (Ed, 2026-11-24: they only scrolled, so the page being read vanished the moment
         * the user typed). A press while a move is still settling scrolls on; the settle then
         * puts the caret under the same point of the page that is finally on screen.
         */
        let _pageSelectBusy = false;
        let _finishPageMove = null;
        // The next key or click may come before the page has settled. The caret goes to its new
        // place first: the first letters typed went into the old line and the rest into the new
        // one, and a click was undone (0.33.5). Another page key scrolls on, above.
        const finishPageMoveFirst = function (e) {
            if (!_finishPageMove) return;
            if (e.type === 'keydown' && /^(PageUp|PageDown|Shift|Control|Alt|Meta|AltGraph)$/.test(e.key)) return;
            _finishPageMove();
        };
        window.addEventListener('keydown', finishPageMoveFirst, true);
        window.addEventListener('mousedown', finishPageMoveFirst, true);
        function extendSelectionByPage(dir, select) {
            if (select === undefined) select = true;
            if (!editor) return;
            if (_pageSelectBusy) {
                if (select) return;
                const mainB = document.getElementById('main-container');
                try {
                    const pagedB = isPaginatedLayout() && PageMap.step && state.pageAdvance;
                    if (pagedB) PageMap.step(dir);
                    else if (mainB) mainB.scrollBy(0, dir * Math.max(120, (mainB.clientHeight || 400) - 48));
                } catch (eB) {}
                return;
            }
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount) return;
            bringCaretBack();
            const main = document.getElementById('main-container');
            const box = (main || editor).getBoundingClientRect();
            let x = box.left + 40, y = box.top + 40;
            try {
                const r = document.createRange();
                r.setStart(sel.focusNode, sel.focusOffset);
                r.collapse(true);
                let q = r.getClientRects()[0] || r.getBoundingClientRect();
                if (!q || (!q.width && !q.height)) {
                    const fb = getAncestorBlock(sel.focusNode);
                    if (fb) q = fb.getBoundingClientRect();
                }
                if (q && (q.width || q.height)) { x = q.left + 1; y = q.top + q.height / 2; }
            } catch (eR) {}
            // Off screen: the point a page on is measured from the edge of the view.
            x = Math.max(box.left + 2, Math.min(x, box.right - 2));
            y = Math.max(box.top + 4, Math.min(y, box.bottom - 4));
            const paged = isPaginatedLayout() && PageMap.step && state.pageAdvance;
            // Where the view is: the scroll, and which lines are on screen. A page turn in 2-Col
            // or two-page Preview can remount the pages without changing the scroll at all, and
            // judging by the scroll alone left the caret behind on the old page.
            const viewKey = function () {
                const m = editor.querySelector('.block[data-model-index]');
                let first = m ? m.getAttribute('data-model-index') : '';
                try {
                    const box2 = (main || editor).getBoundingClientRect();
                    const hit = document.elementFromPoint(box2.left + 40, box2.top + 40);
                    const hb = hit && hit.closest ? hit.closest('.block[data-model-index]') : null;
                    if (hb) first = hb.getAttribute('data-model-index');
                } catch (eV) {}
                return (main ? main.scrollTop : 0) + ':' + editor.scrollLeft + ':' + first;
            };
            const beforeKey = viewKey();
            _pageSelectBusy = true;
            try {
                if (paged) PageMap.step(dir);
                else if (main) main.scrollBy(0, dir * Math.max(120, (main.clientHeight || 400) - 48));
                try { rememberStickyFromPreviewScroll(); } catch (eSt) {}
            } catch (eS) { _pageSelectBusy = false; return; }
            // The window remounts and the page settles over a few frames; then take the point.
            let frames = 0, still = 0, lastKey = '';
            const settle = function () {
                if (_finishPageMove !== land) return;
                frames++;
                const key = viewKey();
                still = key === lastKey ? still + 1 : 0;
                lastKey = key;
                if (still < 3 && frames < 40) { requestAnimationFrame(settle); return; }
                land();
            };
            const land = function () {
                _finishPageMove = null;
                _pageSelectBusy = false;
                try {
                    // The lines now on screen may not be mounted yet.
                    if (!paged) mountVirtWindow(false);
                    const s = window.getSelection();
                    let node = null, off = 0;
                    const moved = viewKey() !== beforeKey;
                    const cr = moved && document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
                    // Nothing under the point (a page's empty foot, the gap between columns): the
                    // nearest line on screen -- its end if the point is past it, else its start.
                    let near = null;
                    if (moved && !(cr && editor.contains(cr.startContainer) && getAncestorBlock(cr.startContainer))) {
                        try {
                            const vb = (main || editor).getBoundingClientRect();
                            let best = Infinity;
                            const els = editor.querySelectorAll('.block[data-model-index]');
                            for (let i = 0; i < els.length; i++) {
                                const r = els[i].getBoundingClientRect();
                                if (!r.width || !r.height || r.right < vb.left || r.left > vb.right || r.bottom < vb.top || r.top > vb.bottom) continue;
                                const dx = x < r.left ? r.left - x : (x > r.right ? x - r.right : 0);
                                const dy = y < r.top ? r.top - y : (y > r.bottom ? y - r.bottom : 0);
                                const d = dx * dx + dy * dy * 4;
                                if (d < best) { best = d; near = { el: els[i], after: (y > r.bottom) || (dy === 0 && x > r.right) }; }
                            }
                        } catch (eN) { near = null; }
                    }
                    if (cr && editor.contains(cr.startContainer) && getAncestorBlock(cr.startContainer)) {
                        node = cr.startContainer; off = cr.startOffset;
                    } else if (near) {
                        const p = pointForOffset(near.el, near.after ? -1 : 0);
                        if (!p) return;
                        node = p.node; off = p.offset;
                    } else {
                        // At the end (or start) of the document: select to it.
                        const mounted = editor.querySelectorAll('.block[data-model-index]');
                        if (!mounted.length) return;
                        const edge = dir > 0 ? mounted[mounted.length - 1] : mounted[0];
                        const last = DocumentModel.blocks.length - 1;
                        const ei = parseInt(edge.getAttribute('data-model-index'), 10);
                        if (dir > 0 && ei !== last) return;
                        if (dir < 0 && ei !== 0) return;
                        const p = pointForOffset(edge, dir > 0 ? -1 : 0);
                        if (!p) return;
                        node = p.node; off = p.offset;
                    }
                    if (select && s.rangeCount && s.anchorNode) s.extend(node, off);
                    else {
                        s.collapse(node, off);
                        rememberSelection(true);
                    }
                } catch (eX) {}
            };
            _finishPageMove = land;
            requestAnimationFrame(settle);
        }


        // ---- The keyboard back in the text --------------------------------------------------

        /**
         * Focus the editor without letting the browser scroll it into view.
         *
         * #editor is the whole contenteditable document, so its top edge is above the
         * viewport whenever you are not at the start. The default focus() behaviour is to
         * scroll the focused element into view -- which scrolls that top edge into view,
         * i.e. jumps to line 1. Every caller here positions the caret itself immediately
         * afterwards, so the browser's idea of where to scroll is always the wrong one.
         *
         * This is what sent undo to the top of the document: _restoreCaret found the right
         * block, then focusBlock scrolled away from it before setting the caret.
         */
        function focusEditorNoScroll() {
            if (!editor || !editor.focus) return;
            try { editor.focus({ preventScroll: true }); }
            catch (e) { try { editor.focus(); } catch (e2) {} }
        }

        function focusBlock(block, offset = null) {
            if (!block) return;
            if (!_inStickyRestore) window.__tzCaretGen = (window.__tzCaretGen || 0) + 1;
            focusEditorNoScroll();
            if (offset !== null) {
                try { setCaretAtOffset(block, offset); } catch(e) {}
            }
            updateActiveBlock();
        }

        function isTextUiInput(el) {
            if (!el || el === sourceEditor || (editor && editor.contains(el))) return false;
            if (el.tagName === 'TEXTAREA') return true;
            if (el.tagName !== 'INPUT') return false;
            const tp = String(el.type || 'text').toLowerCase();
            return tp === 'text' || tp === 'search' || tp === 'url' || tp === 'email' || tp === 'tel' || tp === 'password';
        }
        if (typeof window !== 'undefined') window.tzIsTextUiInput = isTextUiInput;
        if (typeof window !== 'undefined' && window.__tzLastUiInput == null) window.__tzLastUiInput = null;
        if (typeof document !== 'undefined' && !window.__tzUiInputTrackers) {
            window.__tzUiInputTrackers = true;
            const trackUiInput = function (e) {
                try {
                    const t = e && e.target;
                    if (!t) return;
                    if (isTextUiInput(t)) {
                        window.__tzLastUiInput = t;
                    } else if (e.type === 'mousedown' || e.type === 'pointerdown' || e.type === 'focusin'
                        || (editor && (t === editor || editor.contains(t)))
                        || t === sourceEditor
                        || isSourceNode(t)) {
                        window.__tzLastUiInput = null;
                    }
                } catch (eU) {}
            };
            document.addEventListener('focusin', trackUiInput, true);
            document.addEventListener('mousedown', trackUiInput, true);
            document.addEventListener('pointerdown', trackUiInput, true);
            document.addEventListener('mouseup', trackUiInput, true);
            document.addEventListener('keyup', trackUiInput, true);
            document.addEventListener('select', trackUiInput, true);
        }

        function pageFocusBelongsElsewhere() {
            const a = document.activeElement;
            if (!a || a === document.body || a === document.documentElement) return false;
            if (editor && (a === editor || editor.contains(a))) return false;
            if (isSourceNode(a)) return false;
            return true;
        }

        /**
         * Put the keyboard back in the editor, on the selection the menu (or a blur) took.
         * A control that already has focus — Find, the sidebar, Help — keeps it.
         * A caret the user has already placed again is left where they put it, unless the command needs
         * the range there was (needRange).
         */
        function restoreEditorFocusAfterChrome(opts) {
            if (pageFocusBelongsElsewhere()) return false;
            if (state.mode === 'source') { sourceEditor.focus(); return true; }      // it keeps its own selection
            const s = currentSelection(), lost = caretIsLost(), bare = window.getSelection().isCollapsed;
            if (editor.isContentEditable && !editor.contains(document.activeElement)) focusEditorNoScroll();
            if (!s) { startCaret(); return false; }
            if (lost || (bare && !isCaret(s) && opts && opts.needRange)) placeSelection(s.a, s.f);
            return true;
        }
        window.restoreEditorFocusAfterChrome = restoreEditorFocusAfterChrome;

        /**
         * A panel closed (Help, Find, Go to Page, Add Link): the keyboard goes back to the text,
         * and the caret to where it was. Focusing the editor alone put the caret at the top of
         * what is mounted, so in a long document the next letter went hundreds of lines away, or
         * nowhere (0.33.6). A hidden field keeps the keyboard until the next frame: blur it first.
         * The view does not move: a caret scrolled out of reach stays remembered, and the next
         * key goes to it (onKeyAfterCaretScrolledAway).
         */
        function returnFocusToText(panel) {
            if (panel && panel.contains(document.activeElement)) document.activeElement.blur();
            if (pageFocusBelongsElsewhere()) return;
            if (state.mode === 'source') { sourceEditor.focus(); return; }
            if (!editor.isContentEditable) return;              // Reader has no caret to go back to
            const s = currentSelection(), top = mainContainer.scrollTop, left = editor.scrollLeft;
            focusEditorNoScroll();
            if (s) drawSelection(s.a, s.f);
            updateActiveBlock();
            if (mainContainer.scrollTop !== top) mainContainer.scrollTop = top;
            if (editor.scrollLeft !== left) editor.scrollLeft = left;
        }

        /**
         * A key after the caret's line scrolled out of the window.
         *
         * PageUp/PageDown and the wheel move the view and leave the caret where it was. In
         * a long file that line is then unmounted and the browser drops the selection onto
         * the editor itself, so the next letter, Delete or Enter did nothing at all -- the
         * keystroke was lost (and in 2-Col one Delete took the first letter of the file).
         * The caret is remembered by line; an editing or arrow key puts it back there,
         * bringing the line into view as other editors do, and then acts. PageUp/PageDown
         * keep only scrolling.
         */
        window.addEventListener('keydown', function onKeyAfterCaretScrolledAway(e) {
            try {
                if (state.mode === 'source' || !editor || e.isComposing || e.keyCode === 229) return;
                const ae = document.activeElement;
                if (!ae || !(ae === editor || editor.contains(ae))) return;
                const k = e.key || '';
                const printable = k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
                const editKey = /^(Backspace|Delete|Enter|Tab|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End)$/.test(k)
                    && !e.altKey;
                if (!printable && !editKey) return;
                startCaret();
                _startCaret = null;
                bringCaretBack();
            } catch (eK) {}
        }, true);

        editor.addEventListener('focus', function () {
            startCaret();
            updateActiveBlock();
        });
        editor.addEventListener('keyup', function (e) {
            if (state.mode === 'source' || !(e.shiftKey || e.key === 'Shift')) return;
            extendShiftPastBlankLine(e.key);
            _shiftFromEdge = null;
            rememberSelection();
        });
        function blockIsVisuallyEmpty(block) {
            if (!block) return false;
            let raw = null;
            try { raw = block.getAttribute('data-raw'); } catch (eR) { raw = null; }
            if (raw == null) raw = block.textContent || '';
            return String(raw).replace(/\u00a0/g, ' ').trim() === '';
        }

        function adjacentContentBlock(block, dir) {
            let n = block;
            while (n) {
                n = dir > 0 ? n.nextElementSibling : n.previousElementSibling;
                if (!n || !n.classList || !n.classList.contains('block')) continue;
                if (!blockIsVisuallyEmpty(n)) return n;
            }
            return null;
        }

        // The blank line under a paragraph is its own block, and it draws as a gap of a
        // few pixels. Shift+Down from the end of the paragraph used to select only that
        // gap. The next paragraph was not in the selection, and the letter typed next
        // was written onto the paragraph above while the gap was deleted.
        let _shiftExtendX = null;
        let _shiftFromEdge = null;
        function extendShiftPastBlankLine(key) {
            const dir = key === 'ArrowDown' ? 1 : (key === 'ArrowUp' ? -1 : 0);
            if (!dir) return;
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount || sel.isCollapsed || !sel.focusNode || !editor.contains(sel.focusNode)) return;
            const focusBlock = getAncestorBlock(sel.focusNode);
            if (!blockIsVisuallyEmpty(focusBlock)) return;
            const target = adjacentContentBlock(focusBlock, dir);
            if (!target) return;
            const fromEdge = (dir > 0 && _shiftFromEdge === 'end') || (dir < 0 && _shiftFromEdge === 'start');
            let node = null, offset = 0;
            if (!fromEdge) {
                const box = target.getBoundingClientRect();
                if (box && box.height >= 1 && box.width >= 1) {
                    const y = dir > 0 ? Math.min(box.bottom - 2, box.top + 8) : Math.max(box.top + 2, box.bottom - 8);
                    const x = _shiftExtendX == null ? (box.left + 8) : Math.min(Math.max(_shiftExtendX, box.left + 1), box.right - 1);
                    try {
                        const caret = document.caretRangeFromPoint(x, y);
                        if (caret && getAncestorBlock(caret.startContainer) === target) {
                            node = caret.startContainer;
                            offset = caret.startOffset;
                        }
                    } catch (eC) {}
                }
            }
            if (!node) {
                const tw = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
                let first = null, last = null, n;
                while ((n = tw.nextNode())) { if (!first) first = n; last = n; }
                if (!first) return;
                if (dir > 0) { node = last; offset = last.nodeValue.length; }
                else { node = first; offset = 0; }
            }
            try { sel.extend(node, offset); } catch (eE) { return; }
            if (sel.toString().replace(/[\s\u00a0]/g, '') === '') {
                try { sel.modify('extend', dir > 0 ? 'forward' : 'backward', 'character'); } catch (eM) {}
            }
        }

        /** A selection made with Shift starts here: where, for extendShiftPastBlankLine. */
        function noteShiftStart(k) {
            _shiftExtendX = null;
            _shiftFromEdge = null;
            if (k.caret && k.block && (k.key === 'ArrowDown' || k.key === 'ArrowUp')) {
                const box = caretBox(k.sel.anchorNode, k.sel.anchorOffset);
                if (box) _shiftExtendX = box.left;
                if (atLineEdge(k.block, k.key === 'ArrowDown', k.sel.anchorNode, k.sel.anchorOffset)) _shiftFromEdge = k.key === 'ArrowDown' ? 'end' : 'start';
            }
        }

        // Following a link.
        //
        // A link inside a book jumps within the document. The whole book is already open,
        // so following the href would replace the application with one chapter of it -- and
        // an external link should not silently become the reader's window either.
        //
        // For Markdown this used to return immediately, so links did nothing at all: a
        // relative one to a file beside the document -- the ordinary way notes point at
        // each other -- was dead, while every other editor opens it.
        //
        // Ctrl / Cmd is required in Preview because Preview is an editing surface: a plain
        // click there has to go on placing the caret, or the text of a link could never be
        // edited. Reader sets contenteditable="false" and has no caret to place, so there a
        // plain click follows -- which is also what the book path has always done.
        editor.addEventListener('click', function (e) {
            const a = e.target && e.target.closest ? e.target.closest('a') : null;
            if (!a) { try { hideLinkPop(); } catch (eH) {} return; }
            const isBook = (DocumentModel.kind === 'epub');

            const target = a.getAttribute('data-book-href') || a.getAttribute('href');
            if (!target) return;

            // An in-document anchor goes to the heading it names, the same way clicking
            // that heading in the outline does.
            if (!isBook && target.charAt(0) === '#') {
                if (editor.isContentEditable && !(e.ctrlKey || e.metaKey)) return;
                e.preventDefault();
                e.stopPropagation();
                try { hideLinkPop(); } catch (eA) {}
                try { goToHeadingAnchor(target); } catch (eB) {}
                return;
            }

            // Plain click keeps the caret: this is an editor, and a click that navigated
            // away from the text you were about to edit is a document-reader's behaviour.
            // The actions live on the hover chip, so nothing is hidden behind a chord.
            if (!isBook && editor.isContentEditable && !(e.ctrlKey || e.metaKey)) return;
            try { hideLinkPop(); } catch (eH2) {}

            e.preventDefault();
            e.stopPropagation();
            if (/^(https?:|mailto:)/i.test(target)) {
                postMsg('open_external:' + encodeURIComponent(target));
                return;
            }
            if (isBook) {
                if (!bookGoToHref(target, a.innerText || a.textContent || '')) {
                    window.showDebugTelemetry('book link went nowhere: ' + target);
                }
                return;
            }
            // Anything else is a path: relative to this document, or absolute. The host
            // resolves it, because only the host knows where the document lives, and opens
            // it the same way File -> Open would rather than handing it to the shell.
            postMsg('open_doc:' + encodeURIComponent(target));
        }, true);

        ['mouseup', 'keyup', 'click'].forEach(function (type) { editor.addEventListener(type, updateActiveBlock); });
        if (sourceEditor) {
            ['keyup', 'click'].forEach(function (type) { sourceEditor.addEventListener(type, updateActiveBlock); });
        }

