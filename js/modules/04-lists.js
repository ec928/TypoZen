// TypoZen module: 04-lists.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.

// TypoZen module: 04-lists-format.js
// Lines 4155-8240 of the former monolith. Classic script; shares page globals.
// Load order is fixed -- see js/modules/load-order.json and TypoZen_Template.html.

        // --- List engine (pure) — nested lists via leading spaces (2 per level), max 6 ---
        const LIST_MAX_INDENT = 6;
        const LIST_INDENT_SPACES = 2;

        /**
         * Parse one markdown list line (optional leading spaces/tabs).
         * @returns {{ indent:number, kind:'ul'|'ol'|'task', bullet?:string, num?:number, checked?:boolean, body:string, raw:string }|null}
         */
        function parseListLine(raw) {
            raw = String(raw == null ? '' : raw);
            // One block = one list line. Reject multi-line blobs (would break render/format).
            if (raw.indexOf('\n') >= 0 || raw.indexOf('\r') >= 0) {
                const first = raw.split(/\r?\n/, 1)[0];
                // Only auto-parse first line if the rest is empty; else not a single list line
                const restLines = raw.split(/\r?\n/).slice(1);
                if (restLines.some(function (l) { return String(l).length > 0; })) return null;
                raw = first;
            }
            const mLead = raw.match(/^([ \t]*)/);
            let lead = mLead ? mLead[1] : '';
            lead = lead.replace(/\t/g, '  ');
            const indent = Math.min(LIST_MAX_INDENT, Math.floor(lead.length / LIST_INDENT_SPACES));
            const rest = raw.slice(mLead ? mLead[0].length : 0);

            let m = rest.match(/^[-*+]\s+\[([ xX])\]\s?(.*)$/);
            if (m) {
                return {
                    indent: indent,
                    kind: 'task',
                    bullet: '-',
                    checked: m[1] !== ' ',
                    body: m[2] == null ? '' : m[2],
                    raw: raw
                };
            }
            m = rest.match(/^([-*+])\s+(.*)$/);
            if (m) {
                return {
                    indent: indent,
                    kind: 'ul',
                    bullet: m[1],
                    body: m[2] == null ? '' : m[2],
                    raw: raw
                };
            }
            // Optional space after period: "1. hello" or "1.hello". Not a digit, though: "0.48s"
            // and "3.14" are numbers in a sentence, and an edit saved them as "1. 48s".
            m = rest.match(/^(\d+)\.(?!\d)\s*(.*)$/);
            if (m) {
                const olNum = parseInt(m[1], 10);
                return {
                    indent: indent,
                    kind: 'ol',
                    num: isNaN(olNum) ? 1 : olNum,
                    body: m[2] == null ? '' : m[2],
                    raw: raw
                };
            }
            return null;
        }

        /** Markdown raw for a block, reconstructing list markers from <ol>/<ul> when data-raw is stale. */
        function resolveListAwareRaw(block) {
            if (!block) return '';
            let raw = '';
            if (block.hasAttribute('data-raw')) raw = block.getAttribute('data-raw') || '';
            raw = normalizeBlockRaw(raw);
            if (parseListLine(raw)) return raw;

            const fromGet = normalizeBlockRaw(getBlockRaw(block) || '');
            if (parseListLine(fromGet)) return fromGet;

            function visibleText(el) {
                if (!el) return '';
                return String(el.innerText || el.textContent || '')
                    .replace(/\u00a0/g, ' ')
                    .replace(/\n+/g, ' ')
                    .trim();
            }
            const ol = block.querySelector && block.querySelector('ol');
            if (ol) {
                const num = ol.getAttribute('start') || '1';
                const li = ol.querySelector('li');
                return normalizeBlockRaw(num + '. ' + visibleText(li));
            }
            const ul = block.querySelector && block.querySelector('ul');
            if (ul && ul.querySelector('.task-list-item')) {
                const cb = ul.querySelector('input[type="checkbox"]');
                const bodyEl = ul.querySelector('.task-text');
                return normalizeBlockRaw('- [' + (cb && cb.checked ? 'x' : ' ') + '] ' + visibleText(bodyEl));
            }
            if (ul) {
                const li = ul.querySelector('li');
                return normalizeBlockRaw('- ' + visibleText(li));
            }
            return fromGet || raw;
        }

        /** Is there a picture of this line in the range? A picture has no text, so a test of the
         *  range's text alone took the end of a picture line for its start: Enter after a picture
         *  pushed it down instead of starting a line below it (2026-12-24). */
        function rangeHasPicture(block, range) {
            return Array.prototype.some.call(block.querySelectorAll('img'), function (i) { return range.intersectsNode(i); });
        }

        /** How many characters a line shows, as locateOffsetInBlock counts them. */
        function visibleLengthOfBlock(el) {
            // The browser's own <br> at the end of an edited line is not there once it is redrawn.
            let n = 0, br = 0;
            const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
            for (let x = tw.nextNode(); x; x = tw.nextNode()) {
                if (x.nodeName === 'BR') br++;
                else if (x.nodeType === 3 && x.nodeValue) { n += br + x.nodeValue.length; br = 0; }
            }
            return n;
        }

        /** Where a line ends as it is drawn: its characters, and the pictures its last text is before. */
        function endOfLinePoint(el) {
            const imgs = el.querySelectorAll('img');
            const last = imgs[imgs.length - 1];
            let after = false;
            if (last) {
                const r = document.createRange();
                r.selectNodeContents(el);
                r.setStartAfter(last);
                after = r.toString() === '';
            }
            return { offset: visibleLengthOfBlock(el), pics: after ? imgs.length : 0 };
        }

        /** The caret where two lines were joined: `at` is endOfLinePoint of the first. */
        function placeCaretAtJoin(el, at) {
            const img = at.pics ? el.querySelectorAll('img')[at.pics - 1] : null;
            if (!img) { setCaretAtOffset(el, at.offset); return; }
            const r = document.createRange();
            r.setStartAfter(img);
            r.collapse(true);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
        }

        /** The caret with `tail` characters and `pics` pictures of the line after it: 0 and 0 is
         *  the line's end. An offset in characters cannot say which side of a picture it is. */
        function placeCaretBeforeTail(el, tail, pics) {
            const imgs = el.querySelectorAll('img');
            const next = pics ? imgs[imgs.length - pics] : null;
            if (next) {
                // The words after it may be before that picture or after it.
                const r = document.createRange();
                r.selectNodeContents(el);
                r.setStartBefore(next);
                if (r.toString().length === tail) {
                    window.getSelection().collapse(next.parentNode, Array.prototype.indexOf.call(next.parentNode.childNodes, next));
                    return;
                }
            }
            if (tail > 0 && el.querySelector('img')) {
                const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
                const texts = [];
                while (tw.nextNode()) texts.push(tw.currentNode);
                for (let i = texts.length - 1, left = tail; i >= 0; i--) {
                    const n = texts[i].nodeValue.length;
                    if (n >= left) { window.getSelection().collapse(texts[i], n - left); return; }
                    left -= n;
                }
            }
            const end = endOfLinePoint(el);
            placeCaretAtJoin(el, tail > 0 ? { offset: Math.max(0, end.offset - tail), pics: 0 } : end);
        }

        /** True if caret is at the start of visible text inside a .block (list numbers from CSS don't count). */
        function isCaretAtStartOfBlock(block) {
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
            const r = sel.getRangeAt(0);
            if (!block.contains(r.startContainer) && r.startContainer !== block) return false;
            try {
                const pre = document.createRange();
                pre.selectNodeContents(block);
                pre.setEnd(r.startContainer, r.startOffset);
                // Ignore ZWSP / BOM that contenteditable sometimes inserts
                return pre.toString().replace(/[\u200B\uFEFF]/g, '') === '' && !rangeHasPicture(block, pre);
            } catch (e) {
                return false;
            }
        }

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
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(range);
                return true;
            } catch (e) { return false; }
        }

        function selectionIsWholeVirtualDocument(range) {
            try {
                if (typeof DocumentModel === 'undefined') return false;
                const partial = !!DocumentModel.virtEnabled
                    || (typeof pageWindowingActive === 'function' && pageWindowingActive());
                if (!partial) return false;
                return selectionIsWholeEditor(range);
            } catch (e) { return false; }
        }

        /**
         * Replace the whole document from the model. Select All + Cut/Delete must not
         * walk the mounted window, and applyModelMultiBlockDelete's accidental-wipe
         * guard would refuse a genuine empty result.
         */
        function replaceWholeDocumentFromModel(nextMarkdown) {
            if (typeof DocumentModel === 'undefined' || !DocumentModel.blocks) return false;
            try { DocumentModel.syncMountedToModel(); } catch (eS) {}
            const pre = DocumentModel.toMarkdown();
            const post = nextMarkdown == null ? '' : String(nextMarkdown);
            if (typeof HistoryManager !== 'undefined') {
                HistoryManager.recordEditPair(pre, post);
            }
            const hm = typeof HistoryManager !== 'undefined' ? HistoryManager : null;
            const wasRestoring = hm ? hm.isRestoring : false;
            if (hm) hm.isRestoring = true;
            try {
                loadMarkdownContent(post, { stickyLine: 1 });
            } finally {
                if (hm) hm.isRestoring = wasRestoring;
            }
            clearMultiBlockSelFreeze();
            return true;
        }

        function selectionToPlainText() {
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount || sel.isCollapsed) return '';
            const range = sel.getRangeAt(0);
            if (selectionIsWholeVirtualDocument(range)) {
                try { DocumentModel.syncMountedToModel(); } catch (eS) {}
                return DocumentModel.toMarkdown();
            }
            // Shift+click after scrolling: the live range holds only the mounted lines.
            if (rememberedFreezeStandsForSelection()) return rememberedFreezePlainText();
            const blocks = Array.prototype.slice.call(editor.querySelectorAll('.block'));
            const lines = [];
            for (let i = 0; i < blocks.length; i++) {
                const b = blocks[i];
                let hit = false;
                try { hit = range.intersectsNode(b); } catch (e) { hit = false; }
                if (!hit) continue;

                const blockRange = document.createRange();
                blockRange.selectNodeContents(b);
                const inter = range.cloneRange();
                try {
                    if (inter.compareBoundaryPoints(Range.START_TO_START, blockRange) < 0) {
                        inter.setStart(blockRange.startContainer, blockRange.startOffset);
                    }
                    if (inter.compareBoundaryPoints(Range.END_TO_END, blockRange) > 0) {
                        inter.setEnd(blockRange.endContainer, blockRange.endOffset);
                    }
                } catch (e) { continue; }

                // A whole block copies as its markdown, not as its rendered text, so
                // **bold** and `code` survive the round trip instead of arriving as plain
                // words. Part of a line copies as the Markdown of that part (0.20.7): it
                // went as the words shown, so a cut from inside **bold** pasted back plain.
                const raw = b.getAttribute('data-raw');
                const imgs = b.querySelectorAll('img');
                const pics = { from: 0, to: 0 };
                for (let p = 0; p < imgs.length; p++) {
                    const par = imgs[p].parentNode, at = Array.prototype.indexOf.call(par.childNodes, imgs[p]);
                    if (inter.comparePoint(par, at) < 0) { pics.from++; pics.to++; }
                    else if (inter.comparePoint(par, at + 1) <= 0) pics.to++;
                }
                if (raw != null && inter.toString() === blockRange.toString() && pics.to - pics.from === imgs.length) {
                    lines.push(raw);
                } else {
                    // Any newline inside one block is browser filler, never a real line -- except in
                    // code, where part of a block was copied as one line.
                    const shown = b.querySelector('pre') ? String(inter.toString()).replace(/\r\n?/g, '\n')
                        : String(inter.toString()).replace(/[\r\n]+/g, ' ');
                    let md = null;
                    try {
                        const pre = document.createRange();
                        pre.selectNodeContents(b);
                        pre.setEnd(inter.startContainer, inter.startOffset);
                        const s0 = pre.toString().length;
                        md = partialLineMarkdown(raw, s0, s0 + inter.toString().length, imgs.length ? pics : null);
                    } catch (eP) { md = null; }
                    lines.push(md != null ? md : shown);
                }
            }
            if (!lines.length) return String(sel.toString());
            return lines.join('\n');
        }

        /**
         * Frozen multi-block selection for Delete after Shift+scroll+click.
         * Under virtualization the live selection often loses the start block once it
         * scrolls off; we keep model indices + head/tail text while the gesture is live.
         */
        let _mbSelFreeze = null; // { fromIdx, toIdx, prefix, suffix }

        function clearMultiBlockSelFreeze() { _mbSelFreeze = null; }

        /**
         * The reader has a caret in the editor, so a multi-block range remembered from
         * an earlier drag is not the selection any more. Cut, paste and Delete must
         * use the caret. Leaving the freeze in place made a paste at the new caret
         * delete that old range and write the clipboard back over it: the document
         * looked unchanged and the caret jumped to the end of what had been selected.
         * Returns true when it cleared one.
         */
        function caretSupersedesMultiBlockFreeze() {
            try {
                const sel = window.getSelection();
                if (!sel || !sel.isCollapsed || !sel.rangeCount) return false;
                if (!sel.anchorNode || !editor || !editor.contains(sel.anchorNode)) return false;
                clearMultiBlockSelFreeze();
                return true;
            } catch (e) { return false; }
        }

        /**
         * Shift+click after scrolling a long document.
         *
         * Only a window of a long file is mounted. Scroll far enough and the line the caret
         * was on is unmounted; Chromium then moves the selection out of the text, onto the
         * editor itself. A Shift+click extended from there, so it selected only the mounted
         * lines above the click: Delete removed the first few characters of the clicked
         * line, and cut removed nothing (found 2026-11-14; same in 0.20.1).
         *
         * The caret is remembered by model index (_editorCaretMemory), which survives the
         * unmount. At a Shift+mousedown whose live anchor is no longer in a mounted line,
         * that memory is the anchor; at mouseup the freeze is built from it and the click,
         * so Delete, Backspace, cut, copy, paste and typing act on what was selected. The
         * live selection is left as the browser drew it (its start is not in a line), so
         * snapshotMultiBlockSelectionFromLive leaves this freeze alone.
         */
        let _shiftClickAnchor = null; // { index, offset } from the remembered caret

        function liveAnchorIsInMountedLine() {
            try {
                const sel = window.getSelection();
                if (!sel || !sel.rangeCount || !sel.anchorNode || !sel.anchorNode.isConnected) return false;
                const b = getAncestorBlock(sel.anchorNode);
                return !!(b && editor.contains(b));
            } catch (e) { return false; }
        }

        function noteShiftClickAnchor(e) {
            _shiftClickAnchor = null;
            if (!e || e.button !== 0 || state.mode === 'source' || !editor) return;
            // A plain click or drag starts a new selection; a remembered one is over.
            if (!e.shiftKey) {
                if (_mbSelFreeze && _mbSelFreeze.fromMemory) _mbSelFreeze = null;
                return;
            }
            // Shift+click again on a remembered selection extends it from the same anchor.
            if (_mbSelFreeze && _mbSelFreeze.fromMemory && rememberedFreezeStandsForSelection()) {
                _shiftClickAnchor = { index: _mbSelFreeze.anchor.index, offset: _mbSelFreeze.anchor.offset };
                return;
            }
            // Displaced: the browser parked the dropped caret in some line; it is not the anchor.
            const displaced = typeof caretIsDisplaced === 'function' && caretIsDisplaced();
            if (!displaced && liveAnchorIsInMountedLine()) return;
            try {
                const mem = (typeof _editorCaretMemory !== 'undefined') ? _editorCaretMemory : null;
                if (!mem || mem.kind !== 'preview' || !(mem.index >= 0)) return;
                if (typeof DocumentModel === 'undefined' || !DocumentModel.blocks
                    || mem.index >= DocumentModel.blocks.length) return;
                _shiftClickAnchor = { index: mem.index | 0, offset: mem.start | 0 };
            } catch (eA) { _shiftClickAnchor = null; }
        }

        /** The text a model line shows, mounted or not (same measure as range.toString()). */
        function visibleTextOfModelLine(idx) {
            try {
                const el = (typeof elementForModelIndex === 'function') ? elementForModelIndex(idx) : null;
                if (el && editor.contains(el)) return el.textContent || '';
            } catch (eEl) {}
            try {
                try { DocumentModel.syncMountedToModel(); } catch (eS) {}
                const raw = DocumentModel.blocks[idx] ? DocumentModel.blocks[idx].raw : '';
                const tmp = document.createElement('div');
                tmp.className = 'block';
                renderBlockPreview(tmp, raw);
                return tmp.textContent || '';
            } catch (e) { return ''; }
        }

        function applyShiftClickFromAnchor() {
            const a = _shiftClickAnchor;
            _shiftClickAnchor = null;
            if (!a) return false;
            return buildRememberedFreeze(a);
        }

        /** Set between a Shift+arrow keydown and its keyup on a remembered selection. */
        let _extendingRemembered = false;

        function beginExtendingRemembered() {
            // A held Shift+Down repeats keydown with no keyup between: stay extending.
            _extendingRemembered = _extendingRemembered || rememberedFreezeStandsForSelection();
        }

        /** Shift+arrows on a remembered selection move its focus end; the anchor stays. */
        function refreshRememberedFreezeFromFocus() {
            if (!_extendingRemembered) return false;
            _extendingRemembered = false;
            const f = _mbSelFreeze;
            if (!f || !f.fromMemory || !f.anchor) return false;
            try {
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed) { _mbSelFreeze = null; return false; }
            } catch (e) { return false; }
            return buildRememberedFreeze(f.anchor);
        }

        /** The freeze from a remembered anchor { index, offset } to the live focus. */
        function buildRememberedFreeze(a) {
            try {
                const sel = window.getSelection();
                if (!sel || !sel.rangeCount || !sel.focusNode) return false;
                const clickBlock = getAncestorBlock(sel.focusNode);
                if (!clickBlock || !editor.contains(clickBlock)) return false;
                const clickIdx = formatBlockIndex(clickBlock);
                if (!(clickIdx >= 0)) return false;
                const pre = document.createRange();
                pre.selectNodeContents(clickBlock);
                pre.setEnd(sel.focusNode, sel.focusOffset);
                const clickOff = pre.toString().length;
                if (clickIdx === a.index) {
                    // Same line after all: an ordinary selection inside it.
                    _mbSelFreeze = null;
                    const ap = pointForOffset(clickBlock, a.offset), fp = pointForOffset(clickBlock, clickOff);
                    if (ap && fp) sel.setBaseAndExtent(ap.node, ap.offset, fp.node, fp.offset);
                    return true;
                }
                return setRememberedSelection({ index: a.index, offset: a.offset }, { index: clickIdx, offset: clickOff });
            } catch (e) { return false; }
        }

        /** Live (node, offset) for a visible-character offset in a mounted line. */
        function pointForOffset(el, offset) {
            if (!el) return null;
            if (typeof pointFor === 'function') return pointFor(el, offset);
            const hit = (typeof locateOffsetInBlock === 'function') ? locateOffsetInBlock(el, offset) : null;
            return hit ? { node: hit.node, offset: hit.offset } : { node: el, offset: el.childNodes.length };
        }

        /**
         * A model point { index, offset } as a live point: in its line when that line is
         * mounted, otherwise at the edge of the mounted window on its side. The edge is only
         * what is drawn; the freeze keeps the true point.
         */
        function livePointOrEdge(p) {
            const el = (typeof elementForModelIndex === 'function') ? elementForModelIndex(p.index) : null;
            if (el && editor.contains(el)) {
                const pt = pointForOffset(el, p.offset < 0 ? -1 : p.offset);
                return pt ? { node: pt.node, offset: pt.offset, mounted: true } : null;
            }
            const mounted = editor.querySelectorAll('.block[data-model-index]');
            if (!mounted.length) return null;
            const first = mounted[0], last = mounted[mounted.length - 1];
            const lo = parseInt(first.getAttribute('data-model-index'), 10);
            if (p.index < lo) return { node: first, offset: 0, mounted: false };
            return { node: last, offset: last.childNodes.length, mounted: false };
        }

        /** A live point as 'line:offset' (visible characters), or '' when it is in no line. */
        function livePointKey(node, offset) {
            try {
                if (!node || !node.isConnected) return '';
                const b = getAncestorBlock(node);
                if (!b || !editor.contains(b)) return '';
                const pre = document.createRange();
                pre.selectNodeContents(b);
                pre.setEnd(node, offset);
                return b.getAttribute('data-model-index') + ':' + pre.toString().length;
            } catch (e) { return ''; }
        }

        /**
         * Select from model point a (anchor) to f (focus) when one of them is not mounted.
         *
         * A long file is only partly in the page, and a Range cannot name a line that is
         * not there. So the part on screen is drawn -- from the window's edge -- and the
         * whole range is kept in the freeze, which copy, cut, Delete, Backspace, typing and
         * paste read instead of the live range. The drawn range never stands in for the
         * selection on its own: rememberedFreezeStandsForSelection ties them together.
         * Returns false when neither end is mounted (nothing can be drawn).
         */
        function setRememberedSelection(a, f) {
            if (!editor || typeof DocumentModel === 'undefined' || !DocumentModel.blocks) return false;
            const n = DocumentModel.blocks.length;
            if (!(a.index >= 0 && a.index < n && f.index >= 0 && f.index < n)) return false;
            const la = livePointOrEdge(a), lf = livePointOrEdge(f);
            if (!la || !lf || (!la.mounted && !lf.mounted)) return false;
            const sel = window.getSelection();
            sel.setBaseAndExtent(la.node, la.offset, lf.node, lf.offset);
            if (a.index === f.index || (la.mounted && lf.mounted)) {
                // Both ends drawable: an ordinary selection; the live snapshot takes it.
                if (_mbSelFreeze && _mbSelFreeze.fromMemory) _mbSelFreeze = null;
                return true;
            }
            const lo = a.index < f.index ? a : f, hi = lo === a ? f : a;
            const loText = visibleTextOfModelLine(lo.index), hiText = visibleTextOfModelLine(hi.index);
            const loOff = lo.offset < 0 ? loText.length : Math.min(lo.offset, loText.length);
            const hiOff = hi.offset < 0 ? hiText.length : Math.min(hi.offset, hiText.length);
            _mbSelFreeze = {
                fromIdx: lo.index, toIdx: hi.index,
                prefix: loText.slice(0, loOff), suffix: hiText.slice(hiOff),
                fromMemory: true,
                anchor: { index: a.index, offset: a === lo ? loOff : hiOff },
                focus: { index: f.index, offset: f === lo ? loOff : hiOff },
                // Where the drawn range starts and ends, by line and character: the browser
                // re-expresses a point (element offset -> text offset) when it extends a
                // selection, so comparing nodes lost the match and the next remount took the
                // drawn edge as the anchor (held Shift+Down crept the start downwards).
                liveAnchorPt: livePointKey(sel.anchorNode, sel.anchorOffset),
                liveFocusPt: livePointKey(sel.focusNode, sel.focusOffset)
            };
            return true;
        }

        /**
         * A remembered freeze is the selection while the live selection is still exactly
         * the range drawn for it (or Shift+arrows moved only its focus, see
         * _extendingRemembered). Ctrl+A, a drag or a click change it, and the remembered
         * range no longer applies.
         */
        function rememberedFreezeStandsForSelection() {
            const f = _mbSelFreeze;
            if (!f || !f.fromMemory) return false;
            try {
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
                return !!f.liveFocusPt && livePointKey(sel.focusNode, sel.focusOffset) === f.liveFocusPt
                    && livePointKey(sel.anchorNode, sel.anchorOffset) === f.liveAnchorPt;
            } catch (e) { return false; }
        }

        /**
         * The selection to carry across a remount, as model points. The drawn end of a
         * remembered selection sits at a window edge; its true point is in the freeze.
         * Returns null when there is no remembered selection to speak for the live one.
         */
        function rememberedPointsForRemount() {
            const f = _mbSelFreeze;
            if (!f || !f.fromMemory || !f.anchor || !f.focus) return null;
            try {
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
                if (livePointKey(sel.anchorNode, sel.anchorOffset) !== f.liveAnchorPt) return null;
                const a = { mi: f.anchor.index, offset: f.anchor.offset };
                let fp = null;
                if (livePointKey(sel.focusNode, sel.focusOffset) === f.liveFocusPt) {
                    fp = { mi: f.focus.index, offset: f.focus.offset };
                } else if (typeof describePoint === 'function') {
                    fp = describePoint(sel.focusNode, sel.focusOffset, true);   // Shift+arrows moved it
                }
                return fp ? { a: a, f: fp, collapsed: false } : null;
            } catch (e) { return null; }
        }

        /**
         * A caret that was displaced (its line left the window) is carried through a remount
         * as the remembered caret, not as wherever the browser parked it. Null otherwise.
         */
        function displacedCaretForRemount() {
            try {
                if (typeof caretIsDisplaced !== 'function' || !caretIsDisplaced()) return null;
                const sel = window.getSelection();
                if (sel && sel.rangeCount && !sel.isCollapsed) return null;
                const mem = (typeof _editorCaretMemory !== 'undefined') ? _editorCaretMemory : null;
                if (!mem || mem.kind !== 'preview' || !(mem.index >= 0)) return null;
                const p = { mi: mem.index, offset: mem.start | 0 };
                return { a: p, f: p, collapsed: true, displaced: true };
            } catch (e) { return null; }
        }

        /** After a remount: put a displaced caret back if its line is mounted, else keep it marked. */
        function settleDisplacedCaret(saved, restored) {
            if (!saved || !saved.collapsed) return;
            try {
                if (restored) { if (saved.displaced && typeof clearCaretDisplaced === 'function') clearCaretDisplaced(); }
                else if (typeof markCaretDisplaced === 'function') markCaretDisplaced();
            } catch (e) {}
        }

        /**
         * Restore a selection after a remount. Both ends mounted: as it was. One end
         * outside the new window: drawn to the edge and remembered whole (it used to be
         * dropped, so holding Shift+Down past the window lost the selection). Returns
         * false when nothing could be restored.
         */
        function restoreRangeAcrossWindow(saved) {
            if (!saved || saved.collapsed) return false;
            try {
                const a = { index: saved.a.mi, offset: saved.a.offset };
                const f = { index: saved.f.mi, offset: saved.f.offset };
                return setRememberedSelection(a, f);
            } catch (e) { return false; }
        }

        /** What a remembered freeze selects, as copy writes it: whole lines as Markdown. */
        function rememberedFreezePlainText() {
            const f = _mbSelFreeze;
            if (!f) return '';
            try { DocumentModel.syncMountedToModel(); } catch (eS) {}
            const lines = [];
            for (let i = f.fromIdx; i <= f.toIdx; i++) {
                const raw = DocumentModel.blocks[i] ? String(DocumentModel.blocks[i].raw || '') : '';
                if (i === f.fromIdx && f.prefix) {
                    const v = visibleTextOfModelLine(i);
                    const md = partialLineMarkdown(raw, f.prefix.length, v.length);
                    lines.push(md != null ? md : v.slice(f.prefix.length).replace(/[\r\n]+/g, ' '));
                } else if (i === f.toIdx && f.suffix) {
                    const v = visibleTextOfModelLine(i);
                    const end = Math.max(0, v.length - f.suffix.length);
                    const md = partialLineMarkdown(raw, 0, end);
                    lines.push(md != null ? md : v.slice(0, end).replace(/[\r\n]+/g, ' '));
                } else {
                    lines.push(raw);
                }
            }
            return lines.join('\n');
        }

        function snapshotMultiBlockSelectionFromLive() {
            if (state.mode === 'source' || !editor) return;
            // The live range of a remembered selection covers only the mounted lines.
            if (_extendingRemembered || rememberedFreezeStandsForSelection()) return;
            // Its anchor is still the drawn edge but the focus moved (a drag, a key): the
            // range now runs from the TRUE anchor to the new focus, never from the edge.
            try {
                const fz = _mbSelFreeze, s0 = window.getSelection();
                if (fz && fz.fromMemory && fz.anchor && s0 && !s0.isCollapsed
                    && livePointKey(s0.anchorNode, s0.anchorOffset) === fz.liveAnchorPt) {
                    buildRememberedFreeze(fz.anchor);
                    return;
                }
            } catch (eRf) {}
            try {
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed || !sel.rangeCount) {
                    // Keep last freeze briefly so Delete after focus-steal still works
                    return;
                }
                if (!sel.anchorNode || !editor.contains(sel.anchorNode)) return;
                const range = sel.getRangeAt(0);
                const startBlock = getAncestorBlock(range.startContainer);
                const endBlock = getAncestorBlock(range.endContainer);
                if (!startBlock || !endBlock) return;
                let fromIdx = formatBlockIndex(startBlock);
                let toIdx = formatBlockIndex(endBlock);
                if (fromIdx < 0 || toIdx < 0) return;
                if (fromIdx === toIdx) {
                    // Same block: not multi-block (browser handles single-block)
                    _mbSelFreeze = null;
                    return;
                }
                if (fromIdx > toIdx) {
                    const t = fromIdx; fromIdx = toIdx; toIdx = t;
                }
                // Tree-order range for prefix/suffix (works for backwards select too).
                const head = document.createRange();
                head.selectNodeContents(startBlock);
                try {
                    if (startBlock.contains(range.startContainer)
                        || range.startContainer === startBlock) {
                        head.setEnd(range.startContainer, range.startOffset);
                    } else if (endBlock.contains(range.startContainer)) {
                        // Backwards: start is in end block — empty prefix of true first
                        head.setEnd(head.startContainer, head.startOffset);
                    }
                } catch (eH) {}
                let prefix = '';
                try { prefix = head.toString(); } catch (eP) { prefix = ''; }

                const tail = document.createRange();
                tail.selectNodeContents(endBlock);
                try {
                    if (endBlock.contains(range.endContainer)
                        || range.endContainer === endBlock) {
                        tail.setStart(range.endContainer, range.endOffset);
                    }
                } catch (eT) {}
                let suffix = '';
                try { suffix = tail.toString(); } catch (eS) { suffix = ''; }

                // If selection was backwards, tree-order range still has start<=end; recompute
                // prefix/suffix from the true first/last blocks by model order.
                if (formatBlockIndex(startBlock) > formatBlockIndex(endBlock)) {
                    try {
                        const h2 = document.createRange();
                        h2.selectNodeContents(endBlock);
                        h2.setEnd(range.endContainer, range.endOffset);
                        prefix = h2.toString();
                        const t2 = document.createRange();
                        t2.selectNodeContents(startBlock);
                        t2.setStart(range.startContainer, range.startOffset);
                        suffix = t2.toString();
                    } catch (eSwap) {}
                }

                // Which table cell the selection starts in. The words before it cannot say:
                // "after the last word of cell 1" and "at the start of an empty cell 2" are
                // the same count, and the caret after a cut went to cell 1.
                let startCell = -1;
                try {
                    const sn = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                    const cell = sn && sn.closest ? sn.closest('td, th') : null;
                    if (cell && startBlock.contains(cell)) {
                        startCell = Array.prototype.indexOf.call(startBlock.querySelectorAll('td, th'), cell);
                    }
                } catch (eCell) {}
                // Which end the user dragged from: a menu takes the selection away, and putting
                // it back (or keeping it through a format) must not turn it round.
                let ends = null;
                try {
                    const at = function (node, off) {
                        const b = getAncestorBlock(node);
                        if (!b) return null;
                        const r = document.createRange();
                        r.selectNodeContents(b);
                        r.setEnd(node, off);
                        return { index: formatBlockIndex(b), offset: r.toString().length, text: b.textContent || '' };
                    };
                    const ea = at(sel.anchorNode, sel.anchorOffset), ef = at(sel.focusNode, sel.focusOffset);
                    if (ea && ef && ea.index >= 0 && ef.index >= 0) ends = { a: ea, f: ef };
                } catch (eEnds) {}
                // A line that is only a picture has no words to say whether it is in the selection:
                // true, it stays; false, it goes; null, the line is not one.
                const picStays = function (block, kept) {
                    return /\S/.test(block.textContent || '') || !block.querySelector('img') ? null : rangeHasPicture(block, kept);
                };
                _mbSelFreeze = {
                    fromIdx: fromIdx,
                    toIdx: toIdx,
                    prefix: prefix,
                    suffix: suffix,
                    headPic: picStays(startBlock, head),
                    tailPic: picStays(endBlock, tail),
                    startCell: startCell,
                    ends: ends,
                    at: Date.now()
                };
            } catch (e) {}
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
                    const pagedB = typeof isPaginatedLayout === 'function' && isPaginatedLayout()
                        && typeof PageMap !== 'undefined' && PageMap.step && state.pageAdvance;
                    if (pagedB) PageMap.step(dir);
                    else if (mainB) mainB.scrollBy(0, dir * Math.max(120, (mainB.clientHeight || 400) - 48));
                } catch (eB) {}
                return;
            }
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount) return;
            try {
                if (typeof caretIsDisplaced === 'function' && caretIsDisplaced()
                    && typeof placePreviewCaretMemory === 'function' && typeof _editorCaretMemory !== 'undefined') {
                    placePreviewCaretMemory(_editorCaretMemory);
                }
            } catch (eD) {}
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
            const paged = typeof isPaginatedLayout === 'function' && isPaginatedLayout()
                && typeof PageMap !== 'undefined' && PageMap.step && state.pageAdvance;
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
                try { if (typeof rememberStickyFromPreviewScroll === 'function') rememberStickyFromPreviewScroll(); } catch (eSt) {}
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
                    if (!paged && typeof mountVirtWindow === 'function') mountVirtWindow(false);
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
                        const last = typeof DocumentModel !== 'undefined' ? DocumentModel.blocks.length - 1 : -1;
                        const ei = parseInt(edge.getAttribute('data-model-index'), 10);
                        if (dir > 0 && ei !== last) return;
                        if (dir < 0 && ei !== 0) return;
                        const p = pointForOffset(edge, dir > 0 ? -1 : 0);
                        if (!p) return;
                        node = p.node; off = p.offset;
                    }
                    if (select && s.rangeCount && s.anchorNode) s.extend(node, off);
                    else {
                        s.removeAllRanges(); const r = document.createRange(); r.setStart(node, off); r.collapse(true); s.addRange(r);
                        try { if (typeof rememberEditorCaret === 'function') rememberEditorCaret(); } catch (eRc) {}
                    }
                } catch (eX) {}
            };
            _finishPageMove = land;
            requestAnimationFrame(settle);
        }

        /** Merge neighbouring inline elements that mean the same (bold next to bold, a link
         *  next to the same link), so a line put back together does not save as **a****b**. */
        function mergeAdjacentInline(root) {
            const same = function (a, b) {
                if (!a || !b || a.nodeType !== 1 || b.nodeType !== 1 || a.tagName !== b.tagName) return false;
                if (!/^(STRONG|B|EM|I|CODE|DEL|S|STRIKE|MARK|U|A)$/.test(a.tagName)) return false;
                if (a.tagName === 'A' && a.getAttribute('href') !== b.getAttribute('href')) return false;
                return true;
            };
            const walk = function (el) {
                let n = el.firstChild;
                while (n) {
                    const next = n.nextSibling;
                    if (same(n, next)) {
                        while (next.firstChild) n.appendChild(next.firstChild);
                        next.remove();
                        continue;   // compare n with its new neighbour
                    }
                    if (n.nodeType === 1) walk(n);
                    n = n.nextSibling;
                }
            };
            root.normalize();   // an empty text node between two halves of a word kept them apart
            walk(root);
        }

        /**
         * Two pieces of one line's Markdown joined, each keeping its marks: "**os**" and
         * "**car**" make "**oscar**", not "**os****car**" (a multi-line paste joined the
         * kept head and the first pasted line as strings). Falls back to a + b when the
         * result does not read as the two pieces.
         */
        function concatMarkdown(a, b) {
            a = String(a == null ? '' : a);
            b = String(b == null ? '' : b);
            if (!a) return b;
            if (!b) return a;
            if (a.indexOf('\n') >= 0 || b.indexOf('\n') >= 0) return a + b;
            // b starting with a block marker ("- item", "## x"): rendered alone its marker is
            // not text and would be dropped; joined as text it stays, as it always did.
            if (/^[ \t]*(#{1,6}[ \t]|>|[-*+][ \t]|\d+[.)][ \t]|\|)/.test(b)) return a + b;
            try {
                const r = insertMarkdownIntoLine(a, 1e9, b);   // the end of a (| 0 safe, unlike MAX_SAFE_INTEGER)
                return r ? r.raw : a + b;
            } catch (e) { return a + b; }
        }

        /**
         * Two whole lines joined by Backspace or Delete. As they are written, except where marks
         * meet: Enter inside bold and Backspace again left "**bo****ld**", which other programs
         * show with its asterisks.
         */
        function joinLineRaws(a, b) {
            return /[*_~`]$/.test(a) && /^[*_~`]/.test(b) ? concatMarkdown(a, b) : a + b;
        }

        /**
         * Line `raw` with Markdown `pasted` inserted at visible offset `off` (or replacing
         * `[off, endOff)` when `endOff > off`), each part keeping its own marks.
         * Returns { raw, addedLength } or null (a table or fence line, or a result that
         * does not read as the line with the paste in it).
         */
        function insertMarkdownIntoLine(raw, off, pasted, endOff) {
            raw = String(raw == null ? '' : raw);
            pasted = String(pasted == null ? '' : pasted);
            if (raw.indexOf('\n') >= 0 || pasted.indexOf('\n') >= 0) return null;
            if (typeof renderBlockPreview !== 'function' || typeof blockHtmlToMarkdown !== 'function') return null;
            const make = function (r) {
                const el = document.createElement('div');
                el.className = 'block';
                el.setAttribute('data-raw', r);
                renderBlockPreview(el, r);
                return el;
            };
            const unwrap = function (nodes) {
                while (nodes.length === 1 && nodes[0].nodeType === 1
                       && (/^(P|H[1-6]|BLOCKQUOTE|LI|UL|OL|DIV)$/.test(nodes[0].tagName) || nodes[0].classList.contains('task-text'))) {
                    nodes = Array.from(nodes[0].childNodes);
                }
                return nodes;
            };
            const el = make(raw);
            const pics = endOff > off ? -1 : el.querySelectorAll('img').length;
            const vis = el.textContent || '';
            off = Math.max(0, Math.min(off | 0, vis.length));
            endOff = endOff != null ? Math.max(off, Math.min(endOff | 0, vis.length)) : off;
            const leadSp = (/^[ \t\u00a0]+/.exec(pasted) || [''])[0].replace(/\u00a0/g, ' ');
            const trailSp = (/[ \t\u00a0]+$/.exec(pasted) || [''])[0].replace(/\u00a0/g, ' ');
            const p = make(pasted);
            const pastedPics = p.querySelectorAll('img').length;
            const pNodes = unwrap(Array.from(p.childNodes));
            // Rendered, those spaces are no-break spaces: read them as spaces, or each edge
            // space was added a second time.
            const pVis = (p.textContent || '').replace(/ /g, ' ');
            if (leadSp && !pVis.startsWith(leadSp)) pNodes.unshift(document.createTextNode(leadSp));
            if (trailSp && !pVis.endsWith(trailSp)) pNodes.push(document.createTextNode(trailSp));
            const pastedVis = pNodes.map(function (n) { return n.textContent || ''; }).join('');
            if (!pastedVis) return null;
            if (endOff > off) {
                const pcA = pointForOffset(el, off);
                const pcB = pointForOffset(el, endOff);
                if (!pcA || !pcB) return null;
                const delRange = document.createRange();
                delRange.setStart(pcA.node, pcA.offset);
                delRange.setEnd(pcB.node, pcB.offset);
                delRange.deleteContents();
            }
            const pc = pointForOffset(el, off);
            if (!pc) return null;
            const tailRange = document.createRange();
            tailRange.setStart(pc.node, pc.offset);
            tailRange.setEnd(el, el.childNodes.length);
            const tailNodes = unwrap(Array.from(tailRange.extractContents().childNodes));
            let host = el;
            while (host.children.length === 1 && host.firstElementChild
                   && /^(P|H[1-6]|BLOCKQUOTE|LI|UL|OL|DIV)$/.test(host.firstElementChild.tagName)) {
                host = host.firstElementChild;
            }
            const textHost = host.querySelector('.task-text') || host;
            pNodes.forEach(function (n) { textHost.appendChild(n); });
            tailNodes.forEach(function (n) { textHost.appendChild(n); });
            // A space at the edge of the paste, with bold on both sides, is bold too: one run, not two.
            [pNodes[0], pNodes[pNodes.length - 1]].forEach(function (n) {
                const before = n.previousSibling, after = n.nextSibling;
                if (n.nodeType === 3 && !n.nodeValue.trim() && before && after && before.nodeType === 1
                    && before.tagName === after.tagName && /^(STRONG|B|EM|I|DEL|S|STRIKE)$/.test(before.tagName)) before.appendChild(n);
            });
            try {
                const marks = el.querySelectorAll('strong, b, em, i, del, s, strike, code, mark, u, a');
                for (let i = marks.length - 1; i >= 0; i--) {
                    if ((marks[i].textContent || '') === '' && !marks[i].querySelector('img, br')) marks[i].remove();
                }
            } catch (eE) {}
            mergeAdjacentInline(el);
            let md = null;
            try { md = blockHtmlToMarkdown(el); } catch (eMd) { return null; }
            if (md == null) return null;
            const check = make(String(md));
            const plainSp = function (t) { return String(t || '').replace(/\u00a0/g, ' '); };   // an edge space is drawn as a no-break one
            if (plainSp(check.textContent) !== plainSp(vis.slice(0, off) + pastedVis + vis.slice(endOff))) return null;
            // A picture is not in that text: lines pasted after one deleted it.
            if (pics >= 0 && check.querySelectorAll('img').length !== pics + pastedPics) return null;
            return { raw: String(md), addedLength: pastedVis.length };
        }

        /**
         * The Markdown of the part of one line shown between visible offsets start..end.
         *
         * The line is rendered, everything outside the part is removed, and the rest is
         * serialised against the line's own Markdown, so a part that starts inside **bold**
         * comes out as **...** and a link keeps its address. A part that does not start at
         * the line's start leaves the heading / list / quote marker behind (it was not
         * selected). Null for a table or a fence, or when the result does not read exactly
         * as the part -- the caller then copies the words shown.
         *
         * pics: {from, to}, the pictures before the part and up to its end. A picture has no
         * characters, so offsets alone cannot say whether it was selected; without pics it is
         * left out or in by chance ("b![](p)" copied from "ab![](p)cd" lost the picture).
         */
        function partialLineMarkdown(raw, start, end, pics) {
            raw = String(raw == null ? '' : raw);
            if (raw.indexOf('\n') >= 0) return null;
            if (typeof renderBlockPreview !== 'function' || typeof blockHtmlToMarkdown !== 'function') return null;
            const make = function (r) {
                const el = document.createElement('div');
                el.className = 'block';
                el.setAttribute('data-raw', r);
                renderBlockPreview(el, r);
                return el;
            };
            const el = make(raw);
            const vis = el.textContent || '';
            start = Math.max(0, Math.min(start | 0, vis.length));
            end = Math.max(start, Math.min(end | 0, vis.length));
            const want = vis.slice(start, end);
            const imgs = pics ? Array.prototype.slice.call(el.querySelectorAll('img')) : [];
            const kept = pics ? pics.to - pics.from : 0;
            if (!want && !kept) return '';
            // The point for an offset, moved past or before the pictures it does not know of.
            const pointWith = function (offset, count) {
                const at = pointForOffset(el, offset) || { node: el, offset: 0 };
                const r = document.createRange();
                r.setStart(at.node, at.offset);
                r.collapse(true);
                const before = imgs[count - 1], after = imgs[count];
                if (before && r.comparePoint(before.parentNode, Array.prototype.indexOf.call(before.parentNode.childNodes, before)) >= 0) {
                    r.setStartAfter(before);
                } else if (after && r.comparePoint(after.parentNode, Array.prototype.indexOf.call(after.parentNode.childNodes, after)) < 0) {
                    r.setStartBefore(after);
                }
                return { node: r.startContainer, offset: r.startOffset };
            };
            const pe = imgs.length ? pointWith(end, pics.to) : pointForOffset(el, end);
            if (!pe) return null;
            const tail = document.createRange();
            tail.setStart(pe.node, pe.offset);
            tail.setEnd(el, el.childNodes.length);
            tail.deleteContents();
            if (start > 0 || (pics && pics.from > 0)) {
                const ps = imgs.length ? pointWith(start, pics.from) : pointForOffset(el, start);
                const first = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
                if (!ps || (!first && !imgs.length)) return null;
                const head = document.createRange();
                if (imgs.length && (!first || (imgs[0].compareDocumentPosition(first) & 4))) head.setStartBefore(imgs[0]);
                else head.setStart(first, 0);
                head.setEnd(ps.node, ps.offset);
                head.deleteContents();
            }
            try {
                const marks = el.querySelectorAll('strong, b, em, i, del, s, strike, code, mark, u, a');
                for (let i = marks.length - 1; i >= 0; i--) {
                    if ((marks[i].textContent || '') === '' && !marks[i].querySelector('img, br')) marks[i].remove();
                }
            } catch (eE) {}
            let md = null;
            try { md = blockHtmlToMarkdown(el); } catch (eMd) { return null; }
            if (md == null) return null;
            md = String(md);
            if (start > 0) md = md.replace(/^[ \t]*(#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+(?:\[[ xX]?\][ \t]+)?|\d+[.)][ \t]+)/, '');
            // The serializer drops a line's leading space. Here it is part of what was selected, and
            // without it the check below failed: " a **b**" copied from mid-line lost its bold.
            const lead = start > 0 ? /^[ \t\u00a0]*/.exec(want)[0].replace(/\u00a0/g, ' ') : '';
            if (lead) md = md.replace(/^[ \t]+/, '');
            const check = make(md);
            if (pics && check.querySelectorAll('img').length !== kept) return null;
            return sameVisibleText(check.textContent, want.slice(lead.length)) ? lead + md : null;
        }

        // ---- Deleting across a table or code block edge (0.20.9, Ed: "like normal apps") ----
        //
        // A delete that started or ended inside a table joined the rest of the table into the
        // first line as words. Word and Google Docs never merge across a table edge: the text
        // outside is deleted, rows wholly inside the selection go, and the row where the
        // selection ends keeps its shape with the selected cells emptied. Same here, and the
        // same for a code block (only its selected code goes). The two ends stay two blocks.

        function splitRawTableRow(line) {
            let s = String(line).trim();
            if (s.charAt(0) === '|') s = s.slice(1);
            if (s.length && s.charAt(s.length - 1) === '|' && s.charAt(s.length - 2) !== '\\') s = s.slice(0, -1);
            const cells = [];
            let cur = '';
            for (let i = 0; i < s.length; i++) {
                const ch = s.charAt(i);
                if (ch === '\\' && s.charAt(i + 1) === '|') { cur += '\\|'; i++; continue; }
                if (ch === '|') { cells.push(cur.trim()); cur = ''; continue; }
                cur += ch;
            }
            cells.push(cur.trim());
            return cells;
        }
        function joinTableRow(cells) { return '| ' + cells.join(' | ') + ' |'; }
        function escapeCellPipes(md) { return String(md).replace(/(^|[^\\])\|/g, '$1\\|'); }

        /** Cells of a rendered table block, in order: { row, col, start, len, el }. Row 0 is the header. */
        function tableCellMap(el) {
            const out = [];
            const rows = el.querySelectorAll('tr');
            for (let r = 0; r < rows.length; r++) {
                const cells = rows[r].querySelectorAll('th, td');
                for (let c = 0; c < cells.length; c++) {
                    const pre = document.createRange();
                    pre.selectNodeContents(el);
                    pre.setEnd(cells[c], 0);
                    out.push({ row: r, col: c, start: pre.toString().length, len: (cells[c].textContent || '').length, el: cells[c] });
                }
            }
            return out;
        }

        /**
         * One end of a delete inside a table. side 'end': everything before visible offset
         * `off` goes (rows before the end row; in the end row, cells before it emptied and
         * the start of its cell). side 'start': everything after `off` goes. Returns the new
         * table Markdown, or '' when nothing of it is left, or null if it cannot be read.
         */
        function trimTableAt(raw, off, side) {
            const lines = String(raw).split('\n');
            if (lines.length < 2 || !/^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(lines[1])) return null;
            const el = document.createElement('div');
            el.className = 'block';
            renderBlockPreview(el, raw);
            const map = tableCellMap(el);
            if (!map.length) return null;
            const nRows = map[map.length - 1].row + 1;
            if (nRows !== lines.length - 1) return null;            // header + body rows, separator not rendered
            let hit = null;
            if (side === 'end') {
                hit = map.find(function (m) { return off >= m.start && off <= m.start + m.len; })
                    || map.find(function (m) { return m.start >= off; });
                if (!hit) return '';                                 // ends after the last cell: the table goes
            } else {
                for (let i = map.length - 1; i >= 0; i--) {
                    if (off >= map[i].start) { hit = map[i]; break; }
                }
                if (!hit) return '';                                 // starts before the first cell: the table goes
            }
            const inCell = Math.max(0, Math.min(off - hit.start, hit.len));
            const rawLineOf = function (r) { return r === 0 ? 0 : r + 1; };
            const rows = [];
            for (let r = 0; r < nRows; r++) rows.push(splitRawTableRow(lines[rawLineOf(r)]));
            const cellPart = function (cellRaw, a, b) {
                const m = partialLineMarkdown(cellRaw, a, b);
                if (m != null) return escapeCellPipes(m);
                const v = (function () { const d = document.createElement('div'); d.className = 'block'; renderBlockPreview(d, cellRaw); return d.textContent || ''; })();
                return escapeCellPipes(v.slice(a, b));
            };
            const out = [];
            if (side === 'end') {
                for (let r = 0; r < nRows; r++) {
                    if (r < hit.row) {
                        if (r === 0) out.push(joinTableRow(rows[0].map(function () { return ''; })));   // the header stays, emptied
                        continue;
                    }
                    if (r === hit.row) {
                        const cells = rows[r].slice();
                        for (let c = 0; c < cells.length; c++) {
                            if (c < hit.col) cells[c] = '';
                            else if (c === hit.col) cells[c] = cellPart(cells[c], inCell, hit.len);
                        }
                        out.push(joinTableRow(cells));
                    } else {
                        out.push(lines[rawLineOf(r)]);
                    }
                    if (r === 0) out.push(lines[1]);
                }
                if (hit.row > 0) out.splice(1, 0, lines[1]);
            } else {
                for (let r = 0; r <= hit.row; r++) {
                    if (r < hit.row) { out.push(lines[rawLineOf(r)]); }
                    else {
                        const cells = rows[r].slice();
                        for (let c = 0; c < cells.length; c++) {
                            if (c > hit.col) cells[c] = '';
                            else if (c === hit.col) cells[c] = cellPart(cells[c], 0, inCell);
                        }
                        out.push(joinTableRow(cells));
                    }
                    if (r === 0) out.push(lines[1]);
                }
            }
            return out.join('\n');
        }

        /**
         * Do two visible texts read the same? Preview draws leading spaces, runs and (since
         * 0.21.34) trailing spaces as no-break spaces, so a line re-rendered from pieces can
         * hold U+00A0 where the pieces hold a space, or the other way round. Comparing them
         * raw failed the check, and the caller fell back to joining plain text: typing over
         * a selection from "One |two" into the next heading dropped the "## " (2026-11-22).
         */
        function sameVisibleText(a, b) {
            const n = function (s) { return String(s || '').replace(/ /g, ' '); };
            return n(a) === n(b);
        }

        /** One end of a delete inside a fenced code block: keep the fence, cut its code. */
        function trimFenceAt(raw, off, side) {
            const lines = String(raw).split('\n');
            if (!tzFenceOpen(lines[0])) return null;
            const closed = tzFenceRawClosed(raw);
            const body = lines.slice(1, closed ? -1 : undefined).join('\n');
            const el = document.createElement('div');
            el.className = 'block';
            renderBlockPreview(el, raw);
            const code = el.querySelector('pre code') || el.querySelector('pre');
            if (!code || (code.textContent || '').replace(/\n$/, '') !== body) return null;
            const o = Math.max(0, Math.min(off, body.length));
            const kept = side === 'end' ? body.slice(o) : body.slice(0, o);
            return lines[0] + '\n' + kept + (closed ? '\n' + lines[lines.length - 1] : '');
        }

        function isTableRaw(raw) { const l = String(raw).split('\n'); return l.length >= 2 && /^\s*\|/.test(l[0]) && /^\s*\|?\s*:?-/.test(l[1]); }
        function isFenceRaw(raw) { return tzFenceRaw(raw); }

        /**
         * The blocks that replace lines A..F when either end is in a table or code block, or
         * null when neither is (the ordinary join then applies).
         */
        function piecesAcrossBlockEdge(rawA, prefix, rawF, suffix, headPic) {
            rawA = String(rawA == null ? '' : rawA);
            rawF = String(rawF == null ? '' : rawF);
            const aBlock = isTableRaw(rawA) || isFenceRaw(rawA);
            const fBlock = isTableRaw(rawF) || isFenceRaw(rawF);
            if (!aBlock && !fBlock) return null;
            const visOf = function (raw) { const d = document.createElement('div'); d.className = 'block'; renderBlockPreview(d, raw); return d.textContent || ''; };
            const aOff = String(prefix || '').length;
            const visF = visOf(rawF);
            const fOff = Math.max(0, visF.length - String(suffix || '').length);
            let head;
            if (isTableRaw(rawA)) head = trimTableAt(rawA, aOff, 'start');
            else if (isFenceRaw(rawA)) head = trimFenceAt(rawA, aOff, 'start');
            else head = headPic ? rawA : aOff ? partialLineMarkdown(rawA, 0, aOff) : '';   // a picture before the cut stays
            let tail;
            if (isTableRaw(rawF)) tail = trimTableAt(rawF, fOff, 'end');
            else if (isFenceRaw(rawF)) tail = trimFenceAt(rawF, fOff, 'end');
            else tail = fOff === 0 ? rawF : partialLineMarkdown(rawF, fOff, visF.length);
            if (head == null || tail == null) return null;
            const pieces = [];
            if (head !== '') pieces.push(head);
            if (head !== '' && tail !== '') pieces.push('');          // a table needs a blank line from its neighbour
            if (tail !== '') pieces.push(tail);
            if (!pieces.length) pieces.push('');
            return pieces;
        }

        /**
         * The Markdown of line A up to the cut joined to line F from the cut, marks kept.
         *
         * prefix / suffix are what the reader sees (visible text). Joining them as text
         * stripped the formatting of both partial lines: a delete from inside **bold** to
         * inside a [link](url) left plain words and lost the link's address. Here A and F
         * are rendered, A is cut at the caret and F's tail -- with its bold, italic, code
         * and links -- is appended, and the edit is serialised against A's own Markdown
         * (blockHtmlToMarkdown changes only what was edited). A keeps its structure (a
         * heading stays a heading), as a delete across lines does in Source.
         *
         * Returns null when the result's visible text is not exactly prefix + suffix, or for
         * a table or a fence; the caller then joins the visible text as before.
         */
        function joinLinesKeepingMarks(rawA, prefix, rawF, suffix) {
            rawA = String(rawA == null ? '' : rawA);
            rawF = String(rawF == null ? '' : rawF);
            prefix = String(prefix || '');
            suffix = String(suffix || '');
            if (rawA.indexOf('\n') >= 0 || rawF.indexOf('\n') >= 0) return null;
            if (typeof renderBlockPreview !== 'function' || typeof blockHtmlToMarkdown !== 'function') return null;
            const make = function (raw) {
                const el = document.createElement('div');
                el.className = 'block';
                el.setAttribute('data-raw', raw);
                renderBlockPreview(el, raw);
                return el;
            };
            const a = make(rawA), f = make(rawF);
            const visA = a.textContent || '', visF = f.textContent || '';
            if (visA.slice(0, prefix.length) !== prefix) return null;
            if (suffix && visF.slice(visF.length - suffix.length) !== suffix) return null;
            if (suffix.length > visF.length) return null;
            const fOff = visF.length - suffix.length;

            // Nothing of A is kept (the selection started at the start of its line): line F
            // keeps its own structure and marks, as deleting whole lines does in Source.
            if (!prefix.length) {
                if (fOff === 0) return rawF;
                const pf0 = pointForOffset(f, fOff);
                if (!pf0) return null;
                const head = document.createRange();
                const firstText = (function () {
                    const tw = document.createTreeWalker(f, NodeFilter.SHOW_TEXT);
                    return tw.nextNode();
                })();
                if (!firstText) return null;
                head.setStart(firstText, 0);
                head.setEnd(pf0.node, pf0.offset);
                head.deleteContents();
                // The bold (or code, or link) all of whose words went: "****" was left in the file.
                removeEmptyInlineMarks(f);
                let md0 = null;
                try { md0 = blockHtmlToMarkdown(f); } catch (eMd0) { return null; }
                if (md0 == null) return null;
                const check0 = make(String(md0));
                return sameVisibleText(check0.textContent, suffix) ? String(md0) : null;
            }

            // A: keep what is before the caret.
            const pa = pointForOffset(a, prefix.length);
            if (!pa) return null;
            const ra = document.createRange();
            ra.setStart(pa.node, pa.offset);
            ra.setEnd(a, a.childNodes.length);
            ra.deleteContents();

            // F: what is after the caret, marks and all; F's own structure stays behind.
            let nodes = [];
            if (suffix.length) {
                const pf = pointForOffset(f, fOff);
                if (!pf) return null;
                const rf = document.createRange();
                rf.setStart(pf.node, pf.offset);
                rf.setEnd(f, f.childNodes.length);
                const frag = rf.extractContents();
                nodes = Array.from(frag.childNodes);
                while (nodes.length === 1 && nodes[0].nodeType === 1
                       && /^(P|H[1-6]|BLOCKQUOTE|LI|UL|OL|DIV|LABEL|SPAN)$/.test(nodes[0].tagName)
                       && !nodes[0].getAttribute('href')
                       && (nodes[0].tagName !== 'SPAN' || /task|list|quote|body/i.test(nodes[0].className || ''))) {
                    nodes = Array.from(nodes[0].childNodes);
                }
                nodes = nodes.filter(function (nd) {
                    return !(nd.nodeType === 1 && (nd.tagName === 'INPUT' || (nd.querySelector && nd.querySelector('input'))));
                });
            }
            // Append inside A's line, after any inline mark the caret was in.
            let host = a;
            while (host.children.length === 1 && host.firstElementChild
                   && /^(P|H[1-6]|BLOCKQUOTE|LI|DIV)$/.test(host.firstElementChild.tagName)) {
                host = host.firstElementChild;
            }
            const textHost = host.querySelector('.task-text') || host;
            nodes.forEach(function (nd) { textHost.appendChild(nd); });
            removeEmptyInlineMarks(a);
            mergeAdjacentInline(a);
            let md = null;
            try { md = blockHtmlToMarkdown(a); } catch (eMd) { return null; }
            if (md == null) return null;
            // The words must be exactly what the reader kept; otherwise do not trust the marks.
            const check = make(String(md));
            if (!sameVisibleText(check.textContent, prefix + suffix)) return null;
            return String(md);
        }

        /**
         * Delete model blocks [fromIdx..toIdx], joining prefix+suffix into one block.
         * Reloads from full model markdown so virtualization cannot leave a half-deleted doc.
         * Returns { focusIndex, offset } or null.
         */
        function applyModelMultiBlockDelete(spec) {
            if (!spec || typeof DocumentModel === 'undefined' || !DocumentModel.blocks) return null;
            let fromIdx = spec.fromIdx | 0;
            let toIdx = spec.toIdx | 0;
            if (fromIdx > toIdx) {
                const t = fromIdx; fromIdx = toIdx; toIdx = t;
            }
            if (fromIdx < 0 || toIdx < 0 || toIdx >= DocumentModel.blocks.length) return null;
            if (fromIdx === toIdx) return null;

            // Snapshot full document (mounted DOM preferred for ends, model for middle).
            const model = DocumentModel.blocks;
            const mountedRaw = {};
            try {
                const mountedEls = editor.querySelectorAll('.block[data-model-index]');
                for (let m = 0; m < mountedEls.length; m++) {
                    const mi = parseInt(mountedEls[m].getAttribute('data-model-index'), 10);
                    if (mi >= 0) mountedRaw[mi] = readBlockRawSafe(mountedEls[m]);
                }
            } catch (eM) {}
            const allRaws = model.map(function (blk, bi) {
                if (Object.prototype.hasOwnProperty.call(mountedRaw, bi)
                    && String(mountedRaw[bi] || '').length) {
                    return coerceBlockRaw(mountedRaw[bi]);
                }
                return coerceBlockRaw(blk ? blk.raw : '');
            });
            const preContent = allRaws.join('\n');
            const preNonEmpty = allRaws.filter(function (r) { return String(r || '').trim(); }).length;

            // Selected from before a picture, or to after one: the picture is part of it. It used to
            // stay behind; and one that was not selected, above the first line, went with the rest.
            if (spec.headPic === false) allRaws[fromIdx] = '';
            if (spec.tailPic === false) allRaws[toIdx] = '';
            let joined = null;
            try { joined = joinLinesKeepingMarks(spec.headPic ? '' : allRaws[fromIdx], spec.prefix, allRaws[toIdx], spec.suffix); } catch (eJ) { joined = null; }
            if (spec.headPic && joined != null) joined = allRaws[fromIdx] + (isListLine(joined) ? stripListMarkerKeepBody(joined) : joined);
            if (joined == null) {
                // A table or code block at one end: that end joins as its words (as before),
                // but the other end -- an ordinary line -- keeps its marks. A delete from
                // inside **bold** into a table left the kept "os" plain.
                let head = String(spec.prefix || ''), tail = String(spec.suffix || '');
                try {
                    const pa = String(spec.prefix || '');
                    if (pa && String(allRaws[fromIdx] || '').indexOf('\n') < 0) {
                        const m = partialLineMarkdown(allRaws[fromIdx], 0, pa.length);
                        if (m != null) head = m;
                    }
                    const sf = String(spec.suffix || '');
                    if (sf && String(allRaws[toIdx] || '').indexOf('\n') < 0) {
                        const vis = visibleTextOfModelLine(toIdx);
                        const m2 = partialLineMarkdown(allRaws[toIdx], vis.length - sf.length, vis.length);
                        if (m2 != null) tail = m2;
                        // The last line's own marker stays behind when it joins another line:
                        // "1. one |two" + "2. three" gave "1. one 2. three", the "2. " as words.
                        if (head) {
                            const mk = splitInlineFormatPrefix(allRaws[toIdx]).prefix;
                            if (mk && mk.trim() && tail.indexOf(mk) === 0 && sf.indexOf(mk.trim()) !== 0) tail = tail.slice(mk.length);
                        }
                    }
                } catch (eF) {}
                // A table's or block's words: its line breaks become spaces, none left trailing.
                if (String(allRaws[toIdx] || '').indexOf('\n') >= 0) tail = tail.replace(/[\r\n\t]+/g, ' ').replace(/\s+$/, '');
                joined = (typeof concatMarkdown === 'function') ? concatMarkdown(head, tail) : head + tail;
            }
            joined = coerceBlockRaw(joined);
            // A first line of only spaces: the join dropped them, and the caret, put after them, was
            // a letter too far on ("1while fox303"). Before a bullet or heading they are not text.
            let caretAt = String(spec.prefix || '').length;
            if (caretAt && joined && !spec.headPic && !String(spec.prefix).trim() && !String(allRaws[fromIdx]).trim() && !/^[ \t]/.test(joined)) {
                if (splitInlineFormatPrefix(joined).prefix) caretAt = 0;
                else joined = String(spec.prefix).replace(/\u00a0/g, ' ') + joined;
            }
            // A table or code block at either end stays a block (piecesAcrossBlockEdge).
            let middle = [joined];
            try {
                const pieces = piecesAcrossBlockEdge(allRaws[fromIdx], spec.prefix, allRaws[toIdx], spec.suffix, spec.headPic);
                if (pieces) middle = pieces.map(function (p) { return coerceBlockRaw(p); });
            } catch (eEdge) {}
            const out = allRaws.slice(0, fromIdx).concat(middle).concat(allRaws.slice(toIdx + 1));
            if (!out.length) out.push('');
            const postContent = out.join('\n');
            const postNonEmpty = out.filter(function (r) { return String(r || '').trim(); }).length;
            // Refuse accidental full wipe — unless the selection already named every
            // block (Select All by dragging), which is a deliberate empty document.
            if (preNonEmpty > 0 && postNonEmpty === 0 && preNonEmpty > 1) {
                const whole = fromIdx === 0 && toIdx === model.length - 1;
                if (!whole && !(spec && spec.allowWipe)) return null;
            }

            if (!spec.skipHistory && typeof HistoryManager !== 'undefined') {
                HistoryManager.recordEditPair(preContent, postContent);
            }
            const hm = typeof HistoryManager !== 'undefined' ? HistoryManager : null;
            const wasRestoring = hm ? hm.isRestoring : false;
            // The surviving head keeps its place on screen (editViewAnchor).
            const va = editViewAnchor([fromIdx]);
            if (hm) hm.isRestoring = true;
            try {
                const focusLine = (typeof modelBlockStartLine === 'function')
                    ? modelBlockStartLine(fromIdx) : 1;
                const loadOpts = { stickyLine: focusLine, stickyCaret: caretAt };
                if (va) loadOpts.stickyPad = va.top;
                loadMarkdownContent(postContent, loadOpts);
            } finally {
                if (hm) hm.isRestoring = wasRestoring;
            }
            settlePagesAfterReload(fromIdx);
            clearMultiBlockSelFreeze();
            return {
                focusIndex: fromIdx,
                offset: caretAt,
                pics: spec.headPic ? 1 : 0
            };
        }

        /**
         * Delete a selection that spans several blocks, joining the surviving head and tail
         * into one line, and return where the caret belongs. Shared by cut and paste-over.
         * Uses the full DocumentModel (not only mounted DOM siblings) so Shift+scroll+click
         * selections that cross the virtual window still delete every middle block.
         * Returns { block, offset } or null when the selection sits inside one block.
         */
        function removeCrossBlockSelection(opts) {
            if (caretSupersedesMultiBlockFreeze()) return null;
            const sel = window.getSelection();
            let fromIdx = -1, toIdx = -1, prefix = '', suffix = '';
            let liveOk = false;

            if (sel && !sel.isCollapsed && sel.rangeCount
                && sel.anchorNode && editor.contains(sel.anchorNode)) {
                const range = sel.getRangeAt(0);
                const startBlock = getAncestorBlock(range.startContainer);
                const endBlock = getAncestorBlock(range.endContainer);
                if (startBlock && endBlock && startBlock !== endBlock) {
                    fromIdx = formatBlockIndex(startBlock);
                    toIdx = formatBlockIndex(endBlock);
                    if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
                        snapshotMultiBlockSelectionFromLive();
                        if (_mbSelFreeze) {
                            fromIdx = _mbSelFreeze.fromIdx;
                            toIdx = _mbSelFreeze.toIdx;
                            prefix = _mbSelFreeze.prefix;
                            suffix = _mbSelFreeze.suffix;
                            liveOk = true;
                        }
                    }
                }
            }
            // Live selection dead (scrolled off / focus steal): use freeze from the gesture
            if (!liveOk && _mbSelFreeze && (_mbSelFreeze.toIdx > _mbSelFreeze.fromIdx)) {
                fromIdx = _mbSelFreeze.fromIdx;
                toIdx = _mbSelFreeze.toIdx;
                prefix = _mbSelFreeze.prefix;
                suffix = _mbSelFreeze.suffix;
                liveOk = true;
            }
            if (!liveOk || fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return null;
            const startCell = (_mbSelFreeze && _mbSelFreeze.fromIdx === fromIdx && _mbSelFreeze.startCell >= 0)
                ? _mbSelFreeze.startCell : -1;

            const result = applyModelMultiBlockDelete({
                fromIdx: fromIdx,
                toIdx: toIdx,
                prefix: prefix,
                suffix: suffix,
                headPic: _mbSelFreeze ? _mbSelFreeze.headPic : null,
                tailPic: _mbSelFreeze ? _mbSelFreeze.tailPic : null,
                skipHistory: !!(opts && opts.skipHistory)
            });
            if (!result) return null;

            // After reload, resolve the focus block
            let block = null;
            try {
                block = (typeof elementForModelIndex === 'function')
                    ? elementForModelIndex(result.focusIndex)
                    : null;
                if (!block && editor) {
                    block = editor.querySelector(
                        '.block[data-model-index="' + result.focusIndex + '"]');
                }
            } catch (eB) {}
            return { block: block, offset: result.offset | 0, pics: result.pics | 0, focusIndex: result.focusIndex, startCell: startCell };
        }

        /**
         * Put the caret where a cross-line delete joined the lines. The joined line may not
         * be mounted (a Shift+click range that started far above the screen): mount it
         * rather than fall back to the start of some line, which is where the next key or
         * paste then went. Returns the line's element, or null.
         */
        function placeCaretAtCut(cutAt) {
            if (!cutAt) return null;
            try {
                window.isProgrammaticFocus = true;
                let b = null;
                if (cutAt.focusIndex >= 0 && typeof elementForModelIndex === 'function') b = elementForModelIndex(cutAt.focusIndex);
                if ((!b || !editor.contains(b)) && cutAt.block && editor.contains(cutAt.block)) b = cutAt.block;
                if ((!b || !editor.contains(b)) && cutAt.focusIndex >= 0 && typeof ensureModelBlockVisible === 'function')
                    b = ensureModelBlockVisible(cutAt.focusIndex, { topPad: 48 });
                if (!b || !editor.contains(b)) {
                    if (typeof goToModelBlock === 'function' && cutAt.focusIndex >= 0) goToModelBlock(cutAt.focusIndex);
                    return null;
                }
                focusBlock(b);
                placeCaretAtJoin(b, { offset: cutAt.offset | 0, pics: cutAt.pics | 0 });
                // A code block whose code is now empty has no text to put the caret in, and it
                // was left beside the <code>, outside it. Put it inside.
                try {
                    const codeEl = b.querySelector('pre code');
                    const s = window.getSelection();
                    if (codeEl && s && !(s.anchorNode && codeEl.contains(s.anchorNode))) {
                        const r = document.createRange();
                        r.selectNodeContents(codeEl);
                        r.collapse((cutAt.offset | 0) <= 0);
                        s.removeAllRanges();
                        s.addRange(r);
                    }
                } catch (eCode) {}
                // In a table: the cell the selection started in (see startCell).
                try {
                    const cells = cutAt.startCell >= 0 ? b.querySelectorAll('td, th') : null;
                    const cell = cells && cells[cutAt.startCell];
                    if (cell) {
                        const lead = document.createRange();
                        lead.selectNodeContents(b);
                        lead.setEnd(cell, 0);
                        let left = Math.max(0, (cutAt.offset | 0) - lead.toString().length);
                        const r = document.createRange();
                        r.selectNodeContents(cell);
                        r.collapse(true);
                        const tw = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
                        let t;
                        while ((t = tw.nextNode())) {
                            if (left <= t.nodeValue.length) { r.setStart(t, left); r.collapse(true); left = -1; break; }
                            left -= t.nodeValue.length;
                        }
                        if (left > 0) { r.selectNodeContents(cell); r.collapse(false); }
                        const s = window.getSelection();
                        s.removeAllRanges();
                        s.addRange(r);
                    }
                } catch (eCellCaret) {}
                // Offset 0 can land on an empty text node in front of the grid. The caret
                // is then in the table block and in no cell, and the next letter is placed
                // after the table. The cut is the first cell that still has text.
                try {
                    if (b.querySelector('table')) {
                        const s = window.getSelection();
                        const inCell = s && typeof cellFromSelection === 'function' && cellFromSelection(s);
                        if (s && !inCell) {
                            const cells = b.querySelectorAll('td, th');
                            let placed = false;
                            const placeAt = function (node, off) {
                                const r = document.createRange();
                                r.setStart(node, off);
                                r.collapse(true);
                                s.removeAllRanges();
                                s.addRange(r);
                                placed = true;
                            };
                            for (let i = 0; i < cells.length && !placed; i++) {
                                const tw = document.createTreeWalker(cells[i], NodeFilter.SHOW_TEXT);
                                let t;
                                while ((t = tw.nextNode())) {
                                    if (String(t.nodeValue || '').replace(/[\u200B\uFEFF\u00a0\s]/g, '') !== '') {
                                        placeAt(t, 0);
                                        break;
                                    }
                                }
                            }
                            if (!placed && cells.length) {
                                const r = document.createRange();
                                r.selectNodeContents(cells[0]);
                                r.collapse(true);
                                s.removeAllRanges();
                                s.addRange(r);
                            }
                        }
                    }
                } catch (eTblCaret) {}
                return b;
            } catch (err) { return null; }
        }

        /**
         * Backspace/Delete over a multi-block selection. Must not fall through to the
         * browser: contenteditable then rewrites thousands of nodes and we freeze.
         */
        function handleMultiBlockSelectionDelete(e) {
            if (window.isComposing || (e && e.isComposing) || (e && e.keyCode === 229)) return false;
            if (state.mode === 'source') return false;

            const sel = window.getSelection();
            if (sel && !sel.isCollapsed && sel.rangeCount) {
                try {
                    if (selectionIsWholeEditor(sel.getRangeAt(0))) {
                        if (e) {
                            e.preventDefault();
                            e.stopPropagation();
                            if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                        }
                        replaceWholeDocumentFromModel('');
                        try {
                            if (typeof updateStats === 'function') updateStats();
                            if (typeof updateOutline === 'function') {
                                setTimeout(function () { try { updateOutline(); } catch (e2) {} }, 0);
                            }
                        } catch (e3) {}
                        return true;
                    }
                } catch (eWhole) {}
            }

            // A caret in the editor is not the old range. A synthetic or real Delete
            // here must remove one character, not the paragraphs that were selected
            // before the click.
            if (caretSupersedesMultiBlockFreeze()) return false;

            // Refresh freeze from live selection if still multi-block
            try { snapshotMultiBlockSelectionFromLive(); } catch (eSnap) {}

            let willHandle = false;
            if (_mbSelFreeze && _mbSelFreeze.toIdx > _mbSelFreeze.fromIdx) willHandle = true;
            if (sel && !sel.isCollapsed && sel.rangeCount
                && sel.anchorNode && editor.contains(sel.anchorNode)) {
                const range = sel.getRangeAt(0);
                const startBlock = getAncestorBlock(range.startContainer);
                const endBlock = getAncestorBlock(range.endContainer);
                if (startBlock && endBlock && startBlock !== endBlock) willHandle = true;
            }
            if (!willHandle) return false;

            if (e) {
                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            }

            const cutAt = removeCrossBlockSelection();
            if (!cutAt) return true;

            placeCaretAtCut(cutAt);

            // History already recorded inside applyModelMultiBlockDelete
            try {
                if (typeof updateStats === 'function') updateStats();
                if (typeof updateOutline === 'function') {
                    setTimeout(function () { try { updateOutline(); } catch (e2) {} }, 0);
                }
            } catch (e3) {}
            return true;
        }

        /** Mirror of isCaretAtStartOfBlock — nothing but markers/ZWSP after the caret. */
        function isCaretAtEndOfBlock(block) {
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
            const r = sel.getRangeAt(0);
            if (!block.contains(r.endContainer) && r.endContainer !== block) return false;
            try {
                const post = document.createRange();
                post.selectNodeContents(block);
                post.setStart(r.endContainer, r.endOffset);
                return post.toString().replace(/[\u200B\uFEFF]/g, '') === '' && !rangeHasPicture(block, post);
            } catch (e) {
                return false;
            }
        }

        // WebView often fires keydown AND beforeinput for one Backspace.
        // After we strip "1. " → "hello", the second event must NOT run browser merge.
        let _listBackspaceLockUntil = 0;

        /**
         * 2-stage list Backspace at visual start of a line:
         *   indent>0 → outdent; else strip marker; NEVER merge on the same keystroke.
         * Returns true if handled (caller must preventDefault on this event AND any
         * paired beforeinput/keydown within the lock window).
         */
        function handleListBackspaceAtStart(block) {
            if (!block || !block.classList || !block.classList.contains('block')) return false;
            if (!isCaretAtStartOfBlock(block)) return false;

            const currentRaw = resolveListAwareRaw(block);
            const listP = parseListLine(currentRaw);
            if (!listP) return false;

            HistoryManager.beginEdit();
            if (listP.indent > 0) {
                writeBlockRaw(block, indentListLine(currentRaw, -1));
            } else {
                // Strip "1. " / "- " / task marker only — leave body as its own block
                writeBlockRaw(block, listP.body || '');
            }
            // A numbered item that leaves its level: the numbers below it close the gap. One
            // that moves out a level takes the next number there, and the items after it move
            // up ("1. a" / "   1. x" -> "1. a" / "2. x", not a second "1.").
            if (listP.kind === 'ol') {
                try {
                    const mi = DocumentModel.modelIndexOfEl(block);
                    renumberOrderedListBelow(mi, listP.indent);
                    const moved = parseListLine(block.getAttribute('data-raw'));
                    if (moved && moved.kind === 'ol' && moved.indent < listP.indent) {
                        let prev = 0;
                        for (let i = mi - 1; i >= 0; i--) {
                            const p = parseListLine(DocumentModel.blocks[i].raw);
                            if (!p || p.indent < moved.indent) break;
                            if (p.indent > moved.indent) continue;
                            if (p.kind === 'ol') prev = p.num;
                            break;
                        }
                        if (moved.num !== prev + 1) {
                            writeBlockRaw(block, String(block.getAttribute('data-raw')).replace(/^([ \t]*)\d+/, '$1' + (prev + 1)));
                        }
                        if (typeof renumberOrderedListAfter === 'function') renumberOrderedListAfter(block);
                    }
                } catch (eNum) {}
            }
            // Suppress the paired beforeinput/keydown so browser cannot merge after strip
            _listBackspaceLockUntil = Date.now() + 100;
            setTimeout(function () {
                try { setCaretAtOffset(block, 0); } catch (err) {}
            }, 0);
            updateStats();
            updateOutline();
            HistoryManager.commitEdit();
            return true;
        }

        /**
         * After line `mi` stops being a numbered item at `indent` (its marker removed, or moved
         * to another level): the numbered items below it at that level go on from the nearest
         * numbered item above at the same level, or from 1. "1. a" / "b" / "3. c" was left
         * with its gap when "2. b" lost its marker (2026-11-22). The mirror of
         * renumberOrderedListAfter: it stops where the list ends or the numbers already
         * follow on, and nested items are not touched.
         */
        function renumberOrderedListBelow(mi, indent) {
            if (!(mi >= 0) || typeof DocumentModel === 'undefined' || !DocumentModel.blocks) return;
            const raws = DocumentModel.blocks.map(function (b) { return b.raw; });
            renumberOrderedLinesBelow(raws, mi, indent).forEach(function (i) {
                const el = editor && editor.querySelector('.block[data-model-index="' + i + '"]');
                if (el) writeBlockRaw(el, raws[i]);
                else DocumentModel.setBlockRaw(i, raws[i]);
            });
        }

        /** The same on an array of lines (Preview's model lines or Source's): changes it in
         *  place and returns the indices it changed. */
        function renumberOrderedLinesBelow(lines, mi, indent) {
            const changed = [];
            let prev = 0;
            for (let i = mi - 1; i >= 0; i--) {
                const p = parseListLine(lines[i]);
                if (!p || p.indent < indent) break;
                if (p.indent > indent) continue;
                if (p.kind === 'ol') prev = p.num;
                break;
            }
            for (let i = mi + 1; i < lines.length; i++) {
                const r = lines[i];
                const p = parseListLine(r);
                if (!p || p.indent < indent) break;
                if (p.indent > indent) continue;
                if (p.kind !== 'ol') break;
                prev += 1;
                if (p.num === prev) break;
                lines[i] = String(r).replace(/^([ \t]*)\d+/, '$1' + prev);
                changed.push(i);
            }
            return changed;
        }

        /** After a format changed lines `idx` (pre / post Markdown per line): each that was a
         *  numbered item and no longer is one at that level closes the gap below it. */
        function renumberAfterFormat(preLines, postLines, idx) {
            idx.forEach(function (i) {
                const a = parseListLine(preLines[i]);
                const b = parseListLine(postLines[i]);
                if (a && a.kind === 'ol' && !(b && b.kind === 'ol' && b.indent === a.indent)) {
                    renumberOrderedLinesBelow(postLines, i, a.indent);
                }
            });
        }

        /** True if we already handled list Backspace for this physical keypress. */
        function isListBackspaceLocked() {
            return Date.now() < _listBackspaceLockUntil;
        }

        function isListLine(raw) {
            return parseListLine(raw) != null;
        }

        function getListIndentLevel(raw) {
            const p = parseListLine(raw);
            return p ? p.indent : 0;
        }

        /** Rebuild one list line from parsed fields. */
        function formatListLine(p) {
            if (!p || !p.kind) return String(p && p.raw != null ? p.raw : '');
            let indent = p.indent | 0;
            if (indent < 0) indent = 0;
            if (indent > LIST_MAX_INDENT) indent = LIST_MAX_INDENT;
            let pad = '';
            for (let i = 0; i < indent * LIST_INDENT_SPACES; i++) pad += ' ';
            const body = p.body == null ? '' : String(p.body);
            if (p.kind === 'task') {
                return pad + '- [' + (p.checked ? 'x' : ' ') + '] ' + body;
            }
            if (p.kind === 'ol') {
                const n = p.num != null ? p.num : 1;
                return pad + n + '. ' + body;
            }
            const bullet = p.bullet || '-';
            return pad + bullet + ' ' + body;
        }

        /** Change list indent by delta (±1). No-op if not a list line. Clamps 0..LIST_MAX_INDENT. */
        function indentListLine(raw, delta) {
            const p = parseListLine(raw);
            if (!p) return String(raw == null ? '' : raw);
            p.indent = (p.indent | 0) + (delta | 0);
            if (p.indent < 0) p.indent = 0;
            if (p.indent > LIST_MAX_INDENT) p.indent = LIST_MAX_INDENT;
            return formatListLine(p);
        }

        /** Strip marker only (keep indent spaces removed with marker → body only for format toggles). */
        function stripListMarkerKeepBody(raw) {
            const p = parseListLine(raw);
            if (p) return p.body;
            return null;
        }

        /** Strip heading / quote / list prefixes so format toggles can re-apply cleanly. */
        function stripBlockPrefix(text) {
            const listBody = stripListMarkerKeepBody(text);
            if (listBody != null) return listBody;
            return String(text || '')
                .replace(/^#{1,6}\s+/, '')
                .replace(/^>\s+/, '')
                .trim();
        }

        /** Pad string for list indent level (for blockHtmlToMarkdown). */
        function listIndentPad(level) {
            let n = level | 0;
            if (n < 0) n = 0;
            if (n > LIST_MAX_INDENT) n = LIST_MAX_INDENT;
            let pad = '';
            for (let i = 0; i < n * LIST_INDENT_SPACES; i++) pad += ' ';
            return pad;
        }

        function setBlockListIndentAttr(block, raw) {
            if (!block) return;
            const p = parseListLine(raw);
            if (p) {
                block.setAttribute('data-list-indent', String(p.indent));
            } else {
                const mLead = String(raw == null ? '' : raw).match(/^([ \t]+)/);
                if (mLead && mLead[1].length >= 2) {
                    const lead = mLead[1].replace(/\t/g, '  ');
                    const indent = Math.min(LIST_MAX_INDENT, Math.floor(lead.length / LIST_INDENT_SPACES));
                    if (indent > 0) {
                        block.setAttribute('data-list-indent', String(indent));
                        return;
                    }
                }
                block.removeAttribute('data-list-indent');
            }
        }

        /** Drop blank lines that sit between two list lines (causes huge gaps in preview). */
        function compactBlankLinesBetweenLists(lines) {
            const result = [];
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i] == null ? '' : String(lines[i]);
                if (!line.trim()) {
                    let nextNonEmpty = null;
                    for (let j = i + 1; j < lines.length; j++) {
                        if (String(lines[j] || '').trim()) {
                            nextNonEmpty = String(lines[j]);
                            break;
                        }
                    }
                    const prev = result.length ? result[result.length - 1] : null;
                    if (prev && isListLine(prev) && nextNonEmpty && isListLine(nextNonEmpty)) {
                        continue;
                    }
                }
                result.push(line);
            }
            return result;
        }

        /**
         * Where an edit sits on screen, so the reload that applies it can put it back there.
         *
         * Edits that reload the document -- formatting across paragraphs, list changes, a
         * delete across paragraphs, undo and redo -- pinned the edited line 48 px from the
         * top: bold on four lines half way down the window threw them to the top (Ed,
         * 2026-09-29). Returns the first of `indices` (model indices) whose top is on
         * screen, with that top; null when none is, and the view then goes to the edit as
         * before. Pages keeps its place by page (settlePagesAfterReload), so null there.
         */
        function editViewAnchor(indices) {
            try {
                if (!editor || !mainContainer || state.mode === 'source') return null;
                if (typeof isPaginatedLayout === 'function' && isPaginatedLayout()) return null;
                const h = mainContainer.clientHeight;
                const top0 = mainContainer.getBoundingClientRect().top;
                for (let i = 0; i < indices.length; i++) {
                    const bi = indices[i] | 0;
                    const el = editor.querySelector('.block[data-model-index="' + bi + '"]');
                    if (!el) continue;
                    const top = el.getBoundingClientRect().top - top0;
                    if (top >= 0 && top < h) return { block: bi, top: Math.round(top) };
                }
            } catch (e) {}
            return null;
        }

        /**
         * Pages after an edit reloaded the document.
         *
         * A large document is laid out one range at a time, but loadMarkdownContent
         * rebuilds and paints the WHOLE document (~5 s on a 4,000-line file), then narrows
         * back to a range with the page numbers counting that range alone (Ed, 2026-09-29:
         * pages 3-4 shown as 1-2 of ~36 after Ctrl+Y). Drop that build, mount the range
         * holding the edit as a page turn does, and land on the edit's page through the
         * page map so the numbers follow. On screen before, that is the page already there.
         */
        function settlePagesAfterReload(bi) {
            try {
                if (state.mode === 'source' || !isPaginatedLayout()) return;
                bi = Math.max(0, bi | 0);
                if (pageWindowingActive()) {
                    window.__tzPaintGen = (window.__tzPaintGen || 0) + 1;
                    window.__tzPreviewPainting = false;
                    PageChunks.ensure(DocumentModel.blocks.length);
                    mountPageChunk(PageChunks.chunkOfBlock(bi));
                }
                const el = elementForModelIndex(bi);
                const lp = el ? twoColPageOfElement(el) : null;
                if (lp != null) PageMap.gotoLocal(lp);
                else updatePageIndicator();
            } catch (e) {}
        }

        /**
         * SAFE document mutation for list-related changes.
         * Never write <ul>/<ol> into multiple contenteditable siblings in a loop.
         * Snapshot markdown → mutate strings → one loadMarkdownContent.
         *
         * History: owns pre/post from the SAME string snapshot (not a second DOM re-read).
         * Callers must NOT also beginEdit/commitEdit around this (double frames / empty undo).
         *
         * @param {(raw:string, index:number, allRaws:string[]) => string|string[]} mutator
         * @param {{ focusIndex?: number, focusIndices?: object, compactListGaps?: boolean, skipHistory?: boolean }} [opts]
         * @returns {boolean} true if document was reloaded
         */
        function mutateDocumentMarkdown(mutator, opts) {
            opts = opts || {};
            if (!editor || typeof mutator !== 'function') return false;

            // The document, not the part of it on screen.
            //
            // This used to snapshot editor.querySelectorAll('.block') and then reload the
            // document from what it produced. Under virtualization that is the mounted
            // window and nothing else: a list edit two thirds through a 3,767-block
            // document would have rebuilt it as the ~99 blocks on screen. Nothing reached
            // it only because applyListIndentToSelection bounded its index by the mounted
            // count, which prevented the call rather than fixing it -- so Tab silently did
            // nothing there instead of destroying the file.
            //
            // Indices below are model indices throughout: that is what the mutator sees,
            // what opts.focusIndex/focusIndices mean, and what _selectedFormatRaws is
            // already keyed by. Before this they were mounted-DOM positions, and the three
            // agreed only while the window started at block 0.
            const model = (typeof DocumentModel !== 'undefined' && DocumentModel.blocks)
                ? DocumentModel.blocks : null;
            if (!model || !model.length) return false;

            // A mounted block's data-raw is written in the same transaction as its DOM, so
            // it is at least as fresh as the model; rows off screen can only come from the
            // model. Built once rather than a querySelector per row.
            const mountedRaw = {};
            const mountedEls = editor.querySelectorAll('.block[data-model-index]');
            for (let m = 0; m < mountedEls.length; m++) {
                const mi = parseInt(mountedEls[m].getAttribute('data-model-index'), 10);
                if (mi >= 0) mountedRaw[mi] = readBlockRawSafe(mountedEls[m]);
            }

            // Snapshot FIRST — single source for mutation AND undo pre-state.
            // Prefer frozen format raws (mouseup); else the mounted DOM; else the model.
            const allRaws = model.map(function (blk, bi) {
                if (typeof _formatSelectionFrozen !== 'undefined' && _formatSelectionFrozen
                    && typeof _selectedFormatRaws !== 'undefined'
                    && Object.prototype.hasOwnProperty.call(_selectedFormatRaws, bi)
                    && _selectedFormatRaws[bi] != null
                    && String(_selectedFormatRaws[bi]).trim()) {
                    return coerceBlockRaw(_selectedFormatRaws[bi]);
                }
                if (Object.prototype.hasOwnProperty.call(mountedRaw, bi)
                    && String(mountedRaw[bi] || '').trim()) {
                    return mountedRaw[bi];
                }
                return coerceBlockRaw(blk ? blk.raw : '');
            });
            const preContent = allRaws.join('\n');
            const preNonEmpty = allRaws.filter(function (r) { return String(r || '').trim(); }).length;
            let outLines = [];
            let focusStart = -1;
            let focusEnd = -1;

            for (let i = 0; i < allRaws.length; i++) {
                let result = mutator(allRaws[i], i, allRaws);
                if (result == null) result = allRaws[i];
                // NEVER drop a line via return [] (wipe / undo line-count bug)
                if (Array.isArray(result) && result.length === 0) {
                    result = allRaws[i];
                }
                let piece;
                if (Array.isArray(result)) {
                    // Join multi-part results with space for single-line blocks, not \n
                    piece = result.map(function (x) { return coerceBlockRaw(x); }).filter(function (x) {
                        return String(x).length > 0;
                    }).join(' ');
                    if (!piece && result.length) piece = coerceBlockRaw(result[0]);
                } else {
                    piece = coerceBlockRaw(result);
                }
                // Refuse wipe: non-empty pre must not become empty post
                if (String(allRaws[i] || '').trim() && !String(piece || '').trim()) {
                    piece = allRaws[i];
                }
                if (opts.focusIndex === i || (opts.focusIndices && opts.focusIndices[i])) {
                    if (focusStart < 0) focusStart = outLines.length;
                    focusEnd = outLines.length;
                }
                outLines.push(piece == null ? '' : piece);
            }
            if (!outLines.length) outLines.push('');

            if (opts.compactListGaps) {
                outLines = compactBlankLinesBetweenLists(outLines);
                if (focusStart >= 0) {
                    focusEnd = Math.min(focusEnd, outLines.length - 1);
                    focusStart = Math.min(focusStart, Math.max(0, focusEnd));
                }
            }

            const postContent = outLines.join('\n');
            const postNonEmpty = outLines.filter(function (r) { return String(r || '').trim(); }).length;
            // Hard abort: never reload a wiped document (H1/list multi-select regression)
            if (preNonEmpty > 0 && postNonEmpty === 0) {
                try { console.warn('TypoZen: mutateDocumentMarkdown aborted — would wipe all content'); } catch (e) {}
                return false;
            }
            if (preNonEmpty >= 2 && postNonEmpty < Math.max(1, Math.floor(preNonEmpty / 2))) {
                // Lost more than half of non-empty lines — refuse (partial wipe)
                try { console.warn('TypoZen: mutateDocumentMarkdown aborted — lost most lines', preNonEmpty, '->', postNonEmpty); } catch (e) {}
                return false;
            }

            // Explicit history from strings — never re-capture empty data-raw mid-flight
            if (!opts.skipHistory && typeof HistoryManager !== 'undefined') {
                HistoryManager.recordEditPair(preContent, postContent);
            }

            // Keep the edited line where it is on screen (editViewAnchor). This reload had
            // no anchor at all: a list change reloaded to the top of a large document.
            let firstFocus = (opts.focusIndex != null) ? (opts.focusIndex | 0) : -1;
            if (firstFocus < 0 && opts.focusIndices) {
                const fk = Object.keys(opts.focusIndices).map(Number).filter(function (n) {
                    return n >= 0 && opts.focusIndices[n];
                });
                if (fk.length) firstFocus = Math.min.apply(null, fk);
            }
            const va = firstFocus >= 0 ? editViewAnchor([firstFocus]) : null;
            let loadOpts;
            if (focusStart >= 0) {
                let focusLine = 1;
                for (let li = 0; li < focusStart && li < outLines.length; li++) {
                    focusLine += linesInBlockRaw(outLines[li]);
                }
                loadOpts = { stickyLine: focusLine };
                if (va) loadOpts.stickyPad = va.top;
                // The caret or selection is placed below, and the reload's late restore leaves it
                // there. Without this a short file's selection was gone 20 ms after Tab.
                loadOpts.stickyCaret = 0;
            }

            const hm = typeof HistoryManager !== 'undefined' ? HistoryManager : null;
            const wasRestoring = hm ? hm.isRestoring : false;
            if (hm) hm.isRestoring = true;
            try {
                loadMarkdownContent(postContent, loadOpts);
            } finally {
                if (hm) hm.isRestoring = wasRestoring;
            }
            if (focusStart >= 0) settlePagesAfterReload(focusStart);
            // After reload, serialize may differ slightly from postContent (trailing blanks,
            // coerce). Resync stack TOP to actual getMarkdownContent so first Ctrl+Z is not
            // a no-op that only "undoes" a phantom live frame back to the same list state.
            if (hm && !opts.skipHistory && hm.undoStack.length) {
                try {
                    const actual = getMarkdownContent();
                    const top = hm.undoStack[hm.undoStack.length - 1];
                    const topContent = hm._contentOf(top);
                    if (String(actual) !== String(topContent)) {
                        const caret = hm._caretOf(top);
                        hm.undoStack[hm.undoStack.length - 1] = hm._stateFromContent(actual, caret);
                    }
                } catch (e) {}
            }

            // By model index: under virtualization the mounted blocks start wherever the
            // window does, so a DOM position is not the focused line.
            const newBlocks = [];
            if (focusStart >= 0) {
                const lastI = focusEnd >= 0 ? focusEnd : focusStart;
                for (let bi = focusStart; bi <= lastI; bi++) {
                    const el = editor.querySelector('.block[data-model-index="' + bi + '"]');
                    if (el) newBlocks.push(el);
                }
            }
            if (newBlocks.length) {
                _selectedFormatBlocks = newBlocks.slice();
                currentActiveBlock = newBlocks[newBlocks.length - 1];
                const lastBi = focusEnd >= 0 ? focusEnd : focusStart;
                try {
                    if (currentActiveBlock) {
                        // Only when the edit was off screen: the reload already put an
                        // on-screen edit back where it was, and Pages goes by page.
                        if (!va && !isPaginatedLayout())
                            currentActiveBlock.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                        if (opts.singleCaretOffset != null && newBlocks.length === 1) {
                            const off = Math.min(
                                Math.max(0, opts.singleCaretOffset | 0),
                                (currentActiveBlock.textContent || '').length
                            );
                            focusBlock(currentActiveBlock, off);
                            if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                            _formatSelectionFrozen = false;
                            _selectedFormatRaws = {};
                            _inlineSelCache = null;
                            snapshotFormatSelectionFromEditor();
                            if (hm && !opts.skipHistory && typeof hm.setTopCarets === 'function' && focusStart >= 0) {
                                const c = { mode: 'wysiwyg', blockIndex: focusStart, offset: off, exact: true };
                                hm.setTopCarets(c, c);
                            }
                        } else {
                            focusEditorNoScroll();
                            // In the lines' text, not around their elements: see selectionIntoLines.
                            if (_selectedFormatBlocks.length > 0) {
                                const a = lineEdgePoint(_selectedFormatBlocks[0], false);
                                const z = lineEdgePoint(_selectedFormatBlocks[_selectedFormatBlocks.length - 1], true);
                                window.getSelection().setBaseAndExtent(a.node, a.offset, z.node, z.offset);
                            }
                            if (hm && !opts.skipHistory && typeof hm.setTopCarets === 'function' && focusStart >= 0) {
                                const c = { mode: 'wysiwyg', blockIndex: lastBi, endOfBlock: true, exact: true };
                                if (focusStart !== lastBi) c.anchorIndex = focusStart;
                                hm.setTopCarets(c, c);
                            }
                        }
                    }
                } catch (e) {
                    try { focusBlock(currentActiveBlock, null); } catch (e2) {}
                }
            }
            updateStats();
            updateOutline();
            return true;
        }

        /** The first (or last) place in a line's text, past a task item's checkbox. */
        function lineEdgePoint(block, atEnd) {
            const tw = document.createTreeWalker(block.querySelector('.task-text') || block, NodeFilter.SHOW_TEXT);
            let n = tw.nextNode(), last = n;
            if (!n) return { node: block, offset: 0 };
            if (!atEnd) return { node: n, offset: 0 };
            while ((n = tw.nextNode())) last = n;
            return { node: last, offset: last.nodeValue.length };
        }

        /**
         * A selection whose ends are on the editor itself, between lines, put into the text of the
         * lines it covers. Typing over one was left to the browser, which joined the line after it
         * into the first ("- xpara2") while the file kept the others: list items indented with Tab
         * in a long file, then a letter (2026-12-24).
         */
        function selectionIntoLines() {
            const sel = window.getSelection();
            if (!editor || !sel || !sel.rangeCount || sel.isCollapsed) return;
            const r = sel.getRangeAt(0);
            if (r.startContainer !== editor && r.endContainer !== editor) return;
            if (typeof selectionIsWholeEditor === 'function' && selectionIsWholeEditor(r)) return;
            const isLine = function (n) { return !!(n && n.nodeType === 1 && n.classList.contains('block')); };
            let a = { node: r.startContainer, offset: r.startOffset }, z = { node: r.endContainer, offset: r.endOffset };
            if (a.node === editor) {
                let n = editor.childNodes[a.offset];
                while (n && !isLine(n)) n = n.nextSibling;
                if (!n) return;
                a = lineEdgePoint(n, false);
            }
            if (z.node === editor) {
                let n = editor.childNodes[z.offset - 1];
                while (n && !isLine(n)) n = n.previousSibling;
                if (!n) return;
                z = lineEdgePoint(n, true);
            }
            const back = sel.anchorNode === r.endContainer && sel.anchorOffset === r.endOffset;
            if (back) sel.setBaseAndExtent(z.node, z.offset, a.node, a.offset);
            else sel.setBaseAndExtent(a.node, a.offset, z.node, z.offset);
        }
        window.addEventListener('keydown', function (e) {
            if (state.mode === 'source' || e.isComposing || /^(Control|Shift|Alt|Meta)$/.test(e.key)) return;
            try { selectionIntoLines(); } catch (err) {}
        }, true);

        /** Indent/outdent list lines for the current selection (safe reload path). */
        function applyListIndentToSelection(delta) {
            // Model indices, checked against the model.
            //
            // getSelectedBlockIndices returns indices into the document; this used to bound
            // them by the number of *mounted* blocks and read the raw out of the mounted DOM
            // at that position. At the top of a document the two agree; anywhere else they
            // do not, so Tab on a list item two thirds through a long document silently did
            // nothing. That bound was also the only thing keeping the call away from
            // mutateDocumentMarkdown, which used to rebuild the document from the mounted
            // window -- it is safe to remove now, and not before.
            const total = (typeof DocumentModel !== 'undefined' && DocumentModel.blocks)
                ? DocumentModel.blocks.length : 0;
            const rawAt = function (idx) {
                const el = editor
                    ? editor.querySelector('.block[data-model-index="' + idx + '"]')
                    : null;
                if (el) return getBlockRaw(el);
                const b = DocumentModel.blocks[idx];
                return b ? coerceBlockRaw(b.raw) : '';
            };

            // Prefer live selection when the caret is in the editor. After undo, a frozen
            // format snapshot (or getSelectedBlockIndices falling through to [0]) can name
            // a non-list row while the caret is back on a list item: Tab then preventDefaults
            // without indenting, while calling this function a moment later succeeds.
            let selectedIdx = null;
            try {
                const sel = window.getSelection();
                if (sel && sel.anchorNode && editor && editor.contains(sel.anchorNode)) {
                    const live = indicesFromSelectionAnchorFocus();
                    if (live && live.length) selectedIdx = live;
                }
            } catch (eL) {}
            if (!selectedIdx || !selectedIdx.length) {
                selectedIdx = getSelectedBlockIndices();
            }
            if (!selectedIdx || !selectedIdx.length) return false;

            const focusIndices = {};
            let any = false;
            for (let i = 0; i < selectedIdx.length; i++) {
                const idx = selectedIdx[i];
                if (idx >= 0 && idx < total && isListLine(rawAt(idx))) {
                    focusIndices[idx] = true;
                    any = true;
                }
            }
            // Last resort: caret / active block after undo left selection empty or on [0].
            if (!any) {
                let bi = -1;
                try {
                    const sel = window.getSelection();
                    if (sel && sel.anchorNode && editor.contains(sel.anchorNode)) {
                        bi = formatBlockIndex(getAncestorBlock(sel.anchorNode));
                    }
                } catch (eC) { bi = -1; }
                if (bi < 0 && typeof currentActiveBlock !== 'undefined' && currentActiveBlock
                    && editor.contains(currentActiveBlock)) {
                    bi = formatBlockIndex(currentActiveBlock);
                }
                if (bi >= 0 && bi < total && isListLine(rawAt(bi))) {
                    focusIndices[bi] = true;
                    any = true;
                    try {
                        _formatSelectionFrozen = false;
                        _selectedFormatIndices = [bi];
                    } catch (eF) {}
                }
            }
            if (!any) return false;

            const fk = Object.keys(focusIndices).map(Number);
            let singleCaretOffset = null;
            if (fk.length === 1) {
                try {
                    const sel = window.getSelection();
                    if (!sel || !sel.rangeCount || sel.isCollapsed) {
                        const onlyIdx = fk[0];
                        const blk = (typeof mountedBlockAtFormatIndex === 'function' ? mountedBlockAtFormatIndex(onlyIdx) : null)
                            || (editor ? editor.querySelector('.block[data-model-index="' + onlyIdx + '"]') : null);
                        if (blk) {
                            const off = typeof getPlainOffsetsInBlock === 'function' ? getPlainOffsetsInBlock(blk) : null;
                            singleCaretOffset = (off && off.start != null)
                                ? (off.start | 0) : (blk.textContent || '').length;
                        }
                    }
                } catch (eSco) {}
            }

            // History owned inside mutateDocumentMarkdown — do not beginEdit/commitEdit here
            return mutateDocumentMarkdown(function (raw, index) {
                if (focusIndices[index] && isListLine(raw)) {
                    return indentListLine(coerceBlockRaw(raw), delta);
                }
                return raw;
            }, { focusIndices: focusIndices, compactListGaps: false, singleCaretOffset: singleCaretOffset });
        }

        // Format selection cache. WPF toolbar steals focus and DESTROYS the live selection
        // before fmt:list runs — often replacing it with a full-doc or collapsed range.
        // Snapshot indices + raw markdown on mouseup/keyup *inside* the editor, freeze on
        // focusout WITHOUT re-reading the destroyed selection, and applyFormatting uses
        // ONLY that freeze (never post-toolbar live selection / empty data-raw).
        let _selectedFormatBlocks = [];
        let _selectedFormatIndices = [];
        let _selectedFormatRaws = {}; // index -> markdown at snapshot time (survives DOM wipe)
        let _formatSelectionFrozen = false;
        // Full-document last-known-good lines. Multi-select often blanks data-raw in the
        // DOM before the toolbar click; we restore unselected rows from this, not from DOM.
        let _lastGoodDocRaws = [];

        function normalizeBlockRaw(raw) {
            let s = String(raw == null ? '' : raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
            while (s.length && s.charAt(s.length - 1) === '\n') s = s.slice(0, -1);
            return s;
        }

        /** True if this block is allowed to contain internal newlines (fence / table). */
        function isMultilineBlockRaw(raw) {
            raw = String(raw == null ? '' : raw);
            if (tzFenceRaw(raw)) return true;
            // GFM table: header row with pipes (and usually a separator line)
            const lines = raw.split('\n');
            if (lines.length > 1 && lines.some(function (l) { return /^\s*\|/.test(l); })) return true;
            if (/^\s*\|/.test(raw) && raw.indexOf('\n') >= 0) return true;
            return false;
        }

        /**
         * Joining text onto a code block or table flattens it onto one line, or sticks text
         * to its closing fence. Backspace and Delete stop at one instead; a blank line next
         * to it still goes.
         */
        function wouldBreakMultilineBlock(firstRaw, secondRaw) {
            return firstRaw !== '' && secondRaw !== ''
                && (isMultilineBlockRaw(firstRaw) || isMultilineBlockRaw(secondRaw));
        }

        /**
         * Enforce storage rules for data-raw:
         * - fence/table: keep internal newlines
         * - everything else: EXACTLY one line (no blank-line injection)
         * Soft breaks inside a block become spaces so Source/reload cannot double rows.
         */
        function coerceBlockRaw(raw) {
            raw = normalizeBlockRaw(raw);
            if (isMultilineBlockRaw(raw)) return raw;
            if (raw.indexOf('\n') < 0) return raw;
            // Collapse accidental multi-line in a single-line block to one line
            return raw.split('\n').map(function (p) { return p.trim(); }).filter(Boolean).join(' ');
        }

        function countMdImages(raw) {
            const m = String(raw == null ? '' : raw).match(TZ_MD_IMAGE);
            return m ? m.length : 0;
        }

        /**
         * True if the caret / focus is in this block (live edit surface).
         */
        function isBlockFocused(block) {
            if (!block) return false;
            try {
                const active = document.activeElement;
                if (active === block || (block.contains && block.contains(active))) return true;
                if (editor && editor.contains && editor.contains(active)) {
                    const sel = window.getSelection();
                    if (sel && sel.anchorNode && block.contains(sel.anchorNode)) return true;
                }
            } catch (e) {}
            return false;
        }

        // Removed: isTableBlock. Nothing called it -- the places that ask whether a block
        // is a table ask the narrower question they actually need (serialisation checks
        // for a <table> child, the epub renderer walks one it already has).

        /**
         * One edit flag for every block type.
         *
         * data-raw is canonical until a real edit (input / composition / explicit mark).
         * A caret click alone must not re-serialize DOM → markdown: that round-trip is
         * lossy for tables, quotes, fences, lists, emphasis style, etc., and used to
         * flip Saved → Unsaved with no typing. Type-specific guards (table-edit,
         * quote-edit) collapsed into this.
         */
        const BLOCK_EDITED_ATTR = 'data-tz-edited';

        function markBlockEdited(block) {
            if (!block) return;
            try { block.setAttribute(BLOCK_EDITED_ATTR, '1'); } catch (e) {}
            // A block's text is about to change, so the bookmark fingerprint cache built
            // from the old raws is no longer the document. Cheap: it only drops a reference.
            try {
                if (typeof invalidateMarkCaches === 'function') invalidateMarkCaches();
            } catch (eM) {}
        }

        function blockWasEdited(block) {
            if (!block) return false;
            try {
                if (block.getAttribute(BLOCK_EDITED_ATTR) === '1') return true;
                // Legacy in-session flags from the table/quote-only era
                if (block.getAttribute('data-tz-table-edit') === '1') return true;
                if (block.getAttribute('data-tz-quote-edit') === '1') return true;
            } catch (e) {}
            return false;
        }

        function clearBlockEdited(block) {
            if (!block) return;
            try { block.removeAttribute(BLOCK_EDITED_ATTR); } catch (e) {}
            try { block.removeAttribute('data-tz-table-edit'); } catch (e2) {}
            try { block.removeAttribute('data-tz-quote-edit'); } catch (e3) {}
        }

        /**
         * Serialize one block's live DOM to markdown storage form (no write).
         * Shared by input sync, flush, and focused getBlockRaw.
         */
        function serializeBlockDomToRaw(block) {
            if (!block) return '';
            try {
                // Always tree-walk (blockHtmlToMarkdown). Joining child innerText used to
                // strip nested ** / * / ~~ after toolbar or contenteditable splits.
                const md = coerceBlockRaw(blockHtmlToMarkdown(block));
                return (typeof isScratchHintText === 'function' && isScratchHintText(md)) ? '' : md;
            } catch (e) {
                const fb = coerceBlockRaw(block.getAttribute('data-raw') || block.innerText || '');
                return (typeof isScratchHintText === 'function' && isScratchHintText(fb)) ? '' : fb;
            }
        }

        /**
         * Phase 1 invariant: write live DOM → data-raw for the active/focused block
         * only after a real edit. Caret-only visits leave data-raw alone.
         * Call before host serialize, mode switch to Source, or any leave-Preview path
         * (no-op when nothing was edited — stored raw is already correct).
         */
        function flushActiveBlockToRaw() {
            if (state.mode === 'source') return;
            if (!editor) return;
            try {
                let blk = null;
                const sel = window.getSelection();
                if (sel && sel.anchorNode) blk = getAncestorBlock(sel.anchorNode);
                if (!blk) blk = currentActiveBlock;
                if (!blk || !editor.contains(blk)) return;
                if (!blockWasEdited(blk)) return;
                const raw = serializeBlockDomToRaw(blk);
                blk.setAttribute('data-raw', raw);
                setBlockListIndentAttr(blk, raw);
                try { touchLastGoodDocRawAtBlock(blk, raw); } catch (e2) {}
                try { blk.setAttribute('data-tz-dirty', '1'); } catch (e3) {}
                try { DocumentModel.syncElToModel(blk); } catch (e4) {}
                _contentCache = null;
                try { if (typeof syncScratchEmpty === 'function') syncScratchEmpty(); } catch (e5) {}
            } catch (e) {
                try { window.tzLogException('flushActiveBlockToRaw', e); } catch (eL) {}
            }
        }

        /**
         * Read markdown for a block.
         * Unfocused → data-raw. Focused without edit → data-raw (click is not a rewrite).
         * Focused after edit → live DOM serialize. No "longer wins" length heuristic.
         */
        function getBlockRaw(block) {
            if (!block) return '';
            const focusedHere = isBlockFocused(block);
            const raw = block.getAttribute('data-raw');
            // Images never appear in innerText. Fewer <img>s than data-raw ⇒ deleted image.
            if (raw != null && raw !== '' && countMdImages(raw) > block.querySelectorAll('img').length) {
                try { return normalizeBlockRaw(blockHtmlToMarkdown(block)); } catch (e) {}
            }
            // Focused + real edit: DOM is the live surface.
            // Focused + caret only (or unfocused): data-raw is canonical.
            if (focusedHere && blockWasEdited(block)) {
                return normalizeBlockRaw(serializeBlockDomToRaw(block));
            }
            if (raw != null && raw !== '') return normalizeBlockRaw(raw);
            // data-raw="" is a real empty block. Do not fall through to innerText:
            // Chromium includes CSS ::before, and the old scratch hint lived on
            // .block::before (the 10px gutter), so a tab switch saved that sentence
            // as the document.
            if (raw != null) return '';
            if (focusedHere) {
                const live = normalizeBlockRaw(serializeBlockDomToRaw(block));
                return (typeof isScratchHintText === 'function' && isScratchHintText(live)) ? '' : live;
            }
            const fromDom = String(block.innerText || '').replace(/\u00a0/g, ' ');
            if (typeof isScratchHintText === 'function' && isScratchHintText(fromDom)) return '';
            if (fromDom.trim()) return normalizeBlockRaw(fromDom);
            return '';
        }

        /**
         * Canonical block index for format/selection: model index when stamped
         * (virt + full mount), else DOM ordinal among .block siblings.
         * Under virt, DOM ordinal is wrong (0 = first *mounted* block).
         */
        function formatBlockIndex(block) {
            if (!block) return -1;
            try {
                if (typeof DocumentModel !== 'undefined') {
                    let mi = DocumentModel.modelIndexOfEl(block);
                    if (mi >= 0) return mi;
                    // If virtualized, the DOM is just a tiny sliding window. The index among
                    // siblings in the DOM is meaningless, and querySelectorAll is wasteful.
                    if (DocumentModel.virtEnabled) return -1;
                }
            } catch (e) {}
            if (!editor) return -1;
            // Fallback for non-virtualized small documents
            const all = editor.querySelectorAll('.block');
            return Array.prototype.indexOf.call(all, block);
        }

        /** Document block count for clamping format indices. */
        function formatDocBlockCount() {
            try {
                if (typeof DocumentModel !== 'undefined' && DocumentModel.blocks
                    && DocumentModel.blocks.length) {
                    return DocumentModel.blocks.length;
                }
            } catch (e) {}
            return editor ? editor.querySelectorAll('.block').length : 0;
        }

        /** Mounted .block for a model/format index, or null if off-window under virt. */
        function mountedBlockAtFormatIndex(index) {
            if (!editor || index < 0) return null;
            const byAttr = editor.querySelector('.block[data-model-index="' + index + '"]');
            if (byAttr) return byAttr;
            // Non-virt full mount without attrs yet
            if (typeof DocumentModel === 'undefined' || !DocumentModel.virtEnabled) {
                const all = editor.querySelectorAll('.block');
                return all[index] || null;
            }
            return null;
        }

        function writeBlockRaw(block, raw) {
            raw = coerceBlockRaw(raw);
            // Same reason as markBlockEdited: this rewrites a block's text, so the
            // fingerprints cached for bookmark resolution describe the previous document.
            try {
                if (typeof invalidateMarkCaches === 'function') invalidateMarkCaches();
            } catch (eM) {}
            block.setAttribute('data-raw', raw);
            try { block.removeAttribute('data-tz-dirty'); } catch (e0) {}
            setBlockListIndentAttr(block, raw);
            renderBlockPreview(block, raw);
            // Stage A dual-write: model tracks the same raw as the attribute.
            try { if (typeof syncScratchEmpty === 'function') syncScratchEmpty(); } catch (eSc) {}
            try {
                let mi = DocumentModel.modelIndexOfEl(block);
                if (mi < 0 && editor && block.parentNode === editor) {
                    const all = editor.querySelectorAll('.block');
                    mi = Array.prototype.indexOf.call(all, block);
                    if (mi >= 0) block.setAttribute('data-model-index', String(mi));
                }
                if (mi >= 0) DocumentModel.setBlockRaw(mi, raw);
            } catch (eM) {}
            try {
                const bi = formatBlockIndex(block);
                if (bi >= 0) {
                    if (!_lastGoodDocRaws.length) refreshLastGoodDocRaws();
                    while (_lastGoodDocRaws.length <= bi) _lastGoodDocRaws.push('');
                    _lastGoodDocRaws[bi] = raw;
                }
            } catch (e) {}
        }

        /** Contiguous block indices from selection anchor → focus (row range). */
        function indicesFromSelectionAnchorFocus() {
            const allBlocks = Array.prototype.slice.call(editor.querySelectorAll('.block'));
            if (!allBlocks.length) return [];
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount) return null;
            if (!sel.anchorNode || !editor.contains(sel.anchorNode)) return null;

            const aBlock = getAncestorBlock(sel.anchorNode);
            const fBlock = getAncestorBlock(sel.focusNode) || aBlock;
            // Prefer model indices so virt multi-select hits the real document rows
            let i0 = formatBlockIndex(aBlock);
            let i1 = formatBlockIndex(fBlock);
            if (i0 < 0 && aBlock) i0 = allBlocks.indexOf(aBlock);
            if (i1 < 0 && fBlock) i1 = allBlocks.indexOf(fBlock);
            if (i0 < 0 && i1 < 0) return null;
            if (i0 < 0) i0 = i1;
            if (i1 < 0) i1 = i0;
            if (i0 > i1) {
                const tmp = i0;
                i0 = i1;
                i1 = tmp;
            }
            // A selection that only reaches the very START of a line does not take that line
            // (Word's rule for paragraph formats). A triple-click selects its line and runs on to
            // offset 0 of the next one, so "make this sentence a heading" made the NEXT line a
            // heading too, and ordinary words appeared in the outline (Ed, 2026-11-23).
            try {
                if (i1 > i0 && !sel.isCollapsed) {
                    const r = sel.getRangeAt(0);
                    let endB = null, atStart = false;
                    if (r.endContainer === editor) {
                        endB = editor.childNodes[r.endOffset] || null;
                        atStart = !!endB;
                    } else {
                        endB = getAncestorBlock(r.endContainer);
                        if (endB) {
                            const pre = document.createRange();
                            pre.selectNodeContents(endB);
                            pre.setEnd(r.endContainer, r.endOffset);
                            atStart = pre.toString() === '';
                        }
                    }
                    if (atStart && endB && endB.classList && endB.classList.contains('block')) {
                        let ei = formatBlockIndex(endB);
                        if (ei < 0) ei = allBlocks.indexOf(endB);
                        if (ei === i1) i1--;
                    }
                }
            } catch (eEdge) {}
            const indices = [];
            for (let i = i0; i <= i1; i++) indices.push(i);
            return indices;
        }

        /**
         * Best-effort markdown for a block. Never prefer empty over DOM text — multi-select
         * and toolbar focus-steal often blank data-raw while <p>/<h1> still show text.
         */
        function readBlockRawSafe(block) {
            if (!block) return '';
            let attr = block.getAttribute('data-raw');
            if (attr != null && String(attr).trim()) return coerceBlockRaw(attr);
            try {
                const fromGet = getBlockRaw(block);
                if (fromGet != null && String(fromGet).trim()) return coerceBlockRaw(fromGet);
            } catch (e) {}
            try {
                const fromMd = typeof blockHtmlToMarkdown === 'function' ? blockHtmlToMarkdown(block) : '';
                if (fromMd != null && String(fromMd).trim()) return coerceBlockRaw(fromMd);
            } catch (e2) {}
            try {
                const fromText = (block.innerText || block.textContent || '').replace(/\u00a0/g, ' ');
                if (String(fromText).trim()) return coerceBlockRaw(fromText);
            } catch (e3) {}
            return coerceBlockRaw(attr != null ? attr : '');
        }

        /** Snapshot every block's markdown when still reliable (mousedown / typing / load). */
        function refreshLastGoodDocRaws() {
            if (!editor) return;
            try {
                // Virt: full document lives in DocumentModel; only a window is mounted.
                // Seed from the model, then overlay any non-empty mounted DOM raws.
                if (typeof DocumentModel !== 'undefined' && DocumentModel.virtEnabled
                    && DocumentModel.blocks && DocumentModel.blocks.length) {
                    try { DocumentModel.syncMountedToModel(); } catch (eS) {}
                    const next = DocumentModel.blocks.map(function (b) {
                        return coerceBlockRaw(b && b.raw != null ? b.raw : '');
                    });
                    const nodes = editor.querySelectorAll('.block');
                    for (let i = 0; i < nodes.length; i++) {
                        const mi = formatBlockIndex(nodes[i]);
                        if (mi < 0 || mi >= next.length) continue;
                        let r = nodes[i].getAttribute('data-raw');
                        if (r == null || !String(r).trim()) r = readBlockRawSafe(nodes[i]);
                        r = coerceBlockRaw(r == null ? '' : r);
                        if (String(r).trim()) next[mi] = r;
                    }
                    const newNonEmpty = next.filter(function (x) { return String(x || '').trim(); }).length;
                    const oldNonEmpty = _lastGoodDocRaws.filter(function (x) {
                        return String(x || '').trim();
                    }).length;
                    if (newNonEmpty === 0 && oldNonEmpty > 0) return;
                    _lastGoodDocRaws = next;
                    return;
                }

                const allBlocks = Array.prototype.slice.call(editor.querySelectorAll('.block'));
                if (!allBlocks.length) return;
                const next = [];
                let newNonEmpty = 0;
                for (let i = 0; i < allBlocks.length; i++) {
                    // Prefer attribute data-raw first (faster, matches typed content)
                    let r = allBlocks[i].getAttribute('data-raw');
                    if (r == null || !String(r).trim()) r = readBlockRawSafe(allBlocks[i]);
                    r = coerceBlockRaw(r == null ? '' : r);
                    next.push(r);
                    if (String(r).trim()) newNonEmpty++;
                }
                const oldNonEmpty = _lastGoodDocRaws.filter(function (x) {
                    return String(x || '').trim();
                }).length;
                // Never replace a good snapshot with multi-select-corrupted empties
                if (newNonEmpty === 0 && oldNonEmpty > 0) return;
                if (newNonEmpty >= oldNonEmpty || !_lastGoodDocRaws.length) {
                    _lastGoodDocRaws = next;
                    return;
                }
                // Partial corruption: merge — keep non-empty old where new is empty
                const merged = next.slice();
                for (let i = 0; i < merged.length; i++) {
                    if (!String(merged[i] || '').trim()
                        && i < _lastGoodDocRaws.length
                        && String(_lastGoodDocRaws[i] || '').trim()) {
                        merged[i] = _lastGoodDocRaws[i];
                    }
                }
                _lastGoodDocRaws = merged;
            } catch (e) {}
        }

        /** Update one index in last-good after typing (input does not call writeBlockRaw). */
        function touchLastGoodDocRawAtBlock(block, raw) {
            if (!editor || !block) return;
            try {
                const bi = formatBlockIndex(block);
                if (bi < 0) return;
                const n = Math.max(formatDocBlockCount(), bi + 1);
                if (!_lastGoodDocRaws.length) {
                    _lastGoodDocRaws = [];
                    for (let i = 0; i < n; i++) _lastGoodDocRaws.push('');
                }
                while (_lastGoodDocRaws.length <= bi) _lastGoodDocRaws.push('');
                if (String(raw || '').trim()) {
                    _lastGoodDocRaws[bi] = coerceBlockRaw(raw);
                }
            } catch (e) {}
        }

        /** Capture data-raw for indices so toolbar focus-steal cannot empty lines. */
        function captureFormatRawsForIndices(indices, allBlocks) {
            _selectedFormatRaws = {};
            if (!indices) return;
            // allBlocks may be DOM-ordered (mounted only under virt). Prefer model index lookup.
            for (let i = 0; i < indices.length; i++) {
                const bi = indices[i];
                if (bi < 0) continue;
                let r = '';
                const el = mountedBlockAtFormatIndex(bi)
                    || (allBlocks && allBlocks[bi])
                    || null;
                if (el) r = readBlockRawSafe(el);
                // Model is authoritative under virt when DOM missing/empty
                if (!String(r || '').trim()
                    && typeof DocumentModel !== 'undefined' && DocumentModel.blocks
                    && DocumentModel.blocks[bi]) {
                    r = DocumentModel.blocks[bi].raw || '';
                }
                // Prefer last-good if live read is empty (multi-select already corrupted DOM)
                if (!String(r || '').trim() && _lastGoodDocRaws[bi] != null
                    && String(_lastGoodDocRaws[bi]).trim()) {
                    r = _lastGoodDocRaws[bi];
                }
                _selectedFormatRaws[bi] = r;
            }
        }

        /**
         * Multi-select list/heading format from LAST-GOOD markdown lines only.
         *
         * Why not DOM / in-place write:
         * Multi-select in one contenteditable often DESTROYS .block structure and blanks
         * data-raw before the toolbar click. Writing into a corrupted DOM still looks wiped.
         *
         * Strategy: keep _lastGoodDocRaws from mousedown/typing (before corruption).
         * Transform pure strings → loadMarkdownContent(KNOWN GOOD post). Reload is safe
         * when content is correct; the wipe was reloading EMPTY content.
         */
        /** A line a mark never goes on: a table, a fenced block or its fence, a rule, a
         *  callout's marker line, a line that is only a picture. */
        function isInlineUnmarkableRaw(raw) {
            raw = String(raw == null ? '' : raw);
            // "~~~" here is the scene break, a rule, not a fence.
            return isMultilineBlockRaw(raw) || tzFenceOpen(raw.split('\n')[0])
                || /^\s*(?:~~~|\||(?:---+|\*\*\*+|___+)\s*$|>\s*\[![A-Za-z]+\]|!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)\s*$)/i.test(raw);
        }

        /**
         * Put bold, italic or strike on (or take it off) characters a..b of one line's text
         * (no marker), counted in the words shown. Returns the new text, or null when no
         * way of writing it shows the same words with exactly that range changed.
         *
         * Turning on, the range first grows over neighbouring words that already have the
         * mark, so the result is one run ("**a** b" -> "**a b**") and never a mark inside a
         * mark. Each candidate is rendered and checked: same words, the range all on (or all
         * off), every other word's bold, italic and strike as they were.
         */
        function markRangeInLine(body, a, b, type, turnOn) {
            body = String(body == null ? '' : body);
            const m = type === 'bold' ? '**' : type === 'italic' ? '*' : '~~';
            const before = plainAndMarksFromMarkdown(body);
            const n = before.plain.length;
            const sp = function (c) { return /\s/.test(before.plain.charAt(c)); };
            const on = function (pm, c, t) { return !!(pm.marks[c] && pm.marks[c][t || type]); };
            a = Math.max(0, Math.min(a | 0, n)); b = Math.max(a, Math.min(b | 0, n));
            if (turnOn) {
                for (let p = a - 1; p >= 0; p--) { if (sp(p)) continue; if (on(before, p)) a = p; else break; }
                for (let p = b; p < n; p++) { if (sp(p)) continue; if (on(before, p)) b = p + 1; else break; }
            }
            while (a < b && sp(a)) a++;
            while (b > a && sp(b - 1)) b--;
            if (a >= b) return null;
            const ok = function (cand) {
                const pm = plainAndMarksFromMarkdown(cand);
                if (pm.plain !== before.plain) return false;
                for (let c = 0; c < n; c++) {
                    if (sp(c)) continue;
                    if (on(pm, c) !== ((c >= a && c < b) ? turnOn : on(before, c))) return false;
                    if (type !== 'bold' && on(pm, c, 'bold') !== on(before, c, 'bold')) return false;
                    if (type !== 'italic' && on(pm, c, 'italic') !== on(before, c, 'italic')) return false;
                    if (type !== 'strike' && on(pm, c, 'strike') !== on(before, c, 'strike')) return false;
                }
                return true;
            };
            const strip = function (s) {
                if (type === 'bold') return s.replace(/\*\*/g, '');
                if (type === 'strike') return s.replace(/~~/g, '');
                return s.replace(/(^|[^*\\])\*(?!\*)/g, '$1');
            };
            const o = plainRangeToRawOffsets(body, a, b);
            // The range's ends in the Markdown, and the same ends moved outside any marks,
            // code span or link they touch.
            const starts = [o.r0];
            let s = o.r0; while (s > 0 && /[*_~]/.test(body.charAt(s - 1))) s--;
            if (s !== o.r0) starts.push(s);
            [o.r0, s].forEach(function (x) { if (x > 0 && /[`\[]/.test(body.charAt(x - 1)) && starts.indexOf(x - 1) < 0) starts.push(x - 1); });
            const ends = [o.r1];
            let e = o.r1; while (e < body.length && /[*_~]/.test(body.charAt(e))) e++;
            if (e !== o.r1) ends.push(e);
            [o.r1, e].forEach(function (x) {
                if (body.charAt(x) === '`' && ends.indexOf(x + 1) < 0) ends.push(x + 1);
                if (body.charAt(x) === ']' && body.charAt(x + 1) === '(') {
                    const close = body.indexOf(')', x);
                    if (close > 0 && ends.indexOf(close + 1) < 0) ends.push(close + 1);
                }
            });
            // Also include enclosing/touching parsed span edges (handles nested **[link](url)**).
            const oSpans = o.spans || [];
            let spChanged = true;
            while (spChanged) {
                spChanged = false;
                for (let si = 0; si < oSpans.length; si++) {
                    const spn = oSpans[si];
                    if ((starts.indexOf(spn.openEnd) >= 0 || (spn.openStart < o.r0 && o.r0 <= spn.openEnd))
                        && starts.indexOf(spn.openStart) < 0) {
                        starts.push(spn.openStart);
                        spChanged = true;
                    }
                    if ((ends.indexOf(spn.closeStart) >= 0 || (spn.closeStart <= o.r1 && o.r1 < spn.closeEnd))
                        && ends.indexOf(spn.closeEnd) < 0) {
                        ends.push(spn.closeEnd);
                        spChanged = true;
                    }
                }
            }
            const cands = [];
            for (let i = 0; i < starts.length; i++) for (let j = 0; j < ends.length; j++) {
                const s0 = starts[i], e0 = ends[j];
                if (s0 >= e0) continue;
                const mid = body.slice(s0, e0);
                if (turnOn) { cands.push(body.slice(0, s0) + m + strip(mid) + m + body.slice(e0)); cands.push(body.slice(0, s0) + m + mid + m + body.slice(e0)); }
                else cands.push(body.slice(0, s0) + strip(mid) + body.slice(e0));
            }
            // Last: the marks model. Right, but it writes a mark round each word.
            try {
                const viaModel = applyInlineFormatToRaw(body, a, b, type, { refuseIfLossy: true });
                if (viaModel != null) cands.push(viaModel);
            } catch (eM) {}
            for (let c = 0; c < cands.length; c++) if (cands[c] !== body && ok(cands[c])) return cands[c];
            return null;
        }

        /**
         * Bold / italic / strike / code over a selection across lines: the new Markdown for
         * each selected line, keyed by line index. The first line is marked from where the
         * selection starts, the last up to where it ends, the lines between whole. One
         * decision for the whole selection, as in Word: if every selected word already has
         * the mark it comes off, otherwise it goes on everywhere (a line that already has it
         * is left alone). Returns null for other formats.
         *
         * Where the selection starts and ends comes from the remembered selection
         * (_mbSelFreeze: the words before it on the first line, after it on the last). If
         * those do not match the line as written, that line is marked whole, as before.
         */
        function inlineMarksForSelectedLines(preLines, focusIndices, type) {
            if (type !== 'bold' && type !== 'italic' && type !== 'strike' && type !== 'code' && type !== 'link') return null;
            // A link over several lines: the dialog's address on what is selected of each
            // line, each line's own words as its text -- the bold rule, and no line joined.
            if (type === 'link' && !(typeof _pendingLink !== 'undefined' && _pendingLink && _pendingLink.url)) return {};
            const keys = Object.keys(focusIndices).map(Number).filter(function (n) { return n >= 0 && n < preLines.length; })
                .sort(function (a, b) { return a - b; });
            if (!keys.length) return {};
            const first = keys[0], last = keys[keys.length - 1];
            // The freeze may run a line further than the selected lines: a selection that ends
            // at the very start of a line (or starts at the very end of one) has that line in
            // the freeze but nothing of it selected, so it is not among the lines here. The
            // other end then still counts -- it marked the whole first line before (0.27.1).
            const fz = (typeof _mbSelFreeze !== 'undefined' && _mbSelFreeze
                && _mbSelFreeze.fromIdx <= first && _mbSelFreeze.toIdx >= last
                && (_mbSelFreeze.fromIdx === first || _mbSelFreeze.toIdx === last)) ? _mbSelFreeze : null;
            const norm = function (s) { return String(s == null ? '' : s).replace(/[​﻿]/g, '').replace(/ /g, ' '); };
            const prefixRe = TZ_MARKER_PREFIX_RE;
            const lines = [];
            for (let k = 0; k < keys.length; k++) {
                const i = keys[k];
                const raw = String(preLines[i] == null ? '' : preLines[i]);
                if (!raw.trim() || isInlineUnmarkableRaw(raw)) continue;
                const pre = (raw.match(prefixRe) || [''])[0];
                let lineBody = raw.slice(pre.length);
                if (pre && /^#/.test(pre)) {
                    const closeM = lineBody.match(/\s+#+\s*$/);
                    if (closeM) lineBody = lineBody.slice(0, lineBody.length - closeM[0].length);
                }
                const pm = plainAndMarksFromMarkdown(lineBody);
                const len = pm.plain.length;
                let a = 0, b = len;
                if (fz && i === fz.fromIdx) {
                    const p = norm(fz.prefix);
                    if (p.length <= len && norm(pm.plain.slice(0, p.length)) === p) a = p.length;
                }
                if (fz && i === fz.toIdx) {
                    const s = norm(fz.suffix);
                    if (s.length <= len && norm(pm.plain.slice(len - s.length)) === s) b = Math.max(a, len - s.length);
                }
                const ix = [];
                for (let c = a; c < b; c++) if (!/\s/.test(pm.plain.charAt(c))) ix.push(c);
                if (!ix.length) continue;
                const whole = a === 0 && b === len;
                let allOn = false;
                if (type === 'link') {
                    allOn = false;
                } else if (type === 'code') {
                    if (whole) {
                        allOn = /^`[^`]+`$/.test(lineBody.trim());
                    } else if (typeof plainRangeToRawOffsets === 'function') {
                        const oCode = plainRangeToRawOffsets(lineBody, a, b);
                        const p2r = oCode.plainToRaw || [];
                        let ta = a, tb = b;
                        while (ta < tb && /\s/.test(pm.plain.charAt(ta))) ta++;
                        while (tb > ta && /\s/.test(pm.plain.charAt(tb - 1))) tb--;
                        if (ta < tb && p2r.length >= tb) {
                            const tr0 = p2r[ta], tr1 = p2r[tb - 1] + 1;
                            allOn = (oCode.spans || []).some(function (s) {
                                return s.kind === 'code' && s.openEnd <= tr0 && tr1 <= s.closeStart;
                            });
                        }
                    }
                } else {
                    allOn = ix.every(function (c) { return pm.marks[c] && pm.marks[c][type]; });
                }
                lines.push({ i: i, raw: raw, pre: pre, pm: pm, a: a, b: b, whole: whole, allOn: allOn });
            }
            const turnOff = lines.length > 0 && lines.every(function (l) { return l.allOn; });
            const out = {};
            lines.forEach(function (l) {
                if (!turnOff && l.allOn) return;
                let next = null;
                if (type === 'link') {
                    const keepText = _pendingLink.text;
                    _pendingLink.text = null;
                    try { next = applyInlineFormatToRaw(l.raw, l.a, l.b, 'link'); } finally { _pendingLink.text = keepText; }
                } else if (type === 'code') {
                    if (l.whole) next = transformRawForFormat(l.raw, type, { wholeLines: true });
                    else {
                        next = applyInlineFormatToRaw(l.raw, l.a, l.b, type);
                        // Partial-line code can turn existing markers (e.g. **) into visible text
                        // inside the code span; keep text before l.a and after l.b unchanged.
                        if (next != null) {
                            const pre2 = (String(next).match(prefixRe) || [''])[0];
                            let body2 = String(next).slice(pre2.length);
                            if (pre2 && /^#/.test(pre2)) {
                                const cm2 = body2.match(/\s+#+\s*$/);
                                if (cm2) body2 = body2.slice(0, body2.length - cm2[0].length);
                            }
                            const nextPlain = plainAndMarksFromMarkdown(body2).plain.replace(/\s+/g, ' ');
                            const beforePlain = l.pm.plain.slice(0, l.a).replace(/\s+/g, ' ');
                            const afterPlain = l.pm.plain.slice(l.b).replace(/\s+/g, ' ');
                            if (pre2 !== l.pre
                                || (beforePlain && !nextPlain.startsWith(beforePlain))
                                || (afterPlain && !nextPlain.endsWith(afterPlain))) {
                                next = null;
                            }
                        }
                    }
                } else {
                    const body2 = markRangeInLine(l.raw.slice(l.pre.length), l.a, l.b, type, !turnOff);
                    if (body2 != null) next = l.pre + body2;
                    else if (l.whole) next = transformRawForFormat(l.raw, type, { wholeLines: true });
                }
                if (next != null && next !== l.raw) out[l.i] = next;
            });
            return out;
        }

        function applyFormatInPlaceToSelection(type, forceOff, forceOn, fmtCap) {
            if (!editor) return false;
            const preLines = trustedFormatDocLines();
            if (!preLines) return false;

            const selectedIdx = getSelectedBlockIndices();
            const focusIndices = {};
            if (selectedIdx.length) {
                for (let si = 0; si < selectedIdx.length; si++) {
                    const idx = selectedIdx[si];
                    if (idx >= 0 && idx < preLines.length) focusIndices[idx] = true;
                }
            }
            // If freeze lost indices, format nothing rather than inventing blank doc
            if (!Object.keys(focusIndices).length) {
                // Single-line fallback: last frozen single index or 0
                if (_selectedFormatIndices && _selectedFormatIndices.length === 1
                    && _selectedFormatIndices[0] >= 0
                    && _selectedFormatIndices[0] < preLines.length) {
                    focusIndices[_selectedFormatIndices[0]] = true;
                } else {
                    // Prefer current line among last-good if possible
                    focusIndices[0] = true;
                }
            }

            let olNum = 1;
            const postLines = [];
            // Bold, italic, strike and code mark what is selected, not the whole of the
            // first and last lines (Ed, 2026-11-14).
            let inlinePlan = null;
            try { inlinePlan = inlineMarksForSelectedLines(preLines, focusIndices, type); } catch (ePlan) { inlinePlan = null; }
            for (let i = 0; i < preLines.length; i++) {
                let raw = preLines[i];
                if (inlinePlan) {
                    if (Object.prototype.hasOwnProperty.call(inlinePlan, i)) raw = inlinePlan[i];
                } else if (focusIndices[i] && String(raw || '').trim() && !isInlineUnmarkableRaw(raw)) {
                    const n = olNum;
                    if ((type === 'ol' || type === 'ordered') && forceOn) olNum++;
                    raw = transformRawForFormat(raw, type, {
                        forceOff: forceOff,
                        forceOn: forceOn,
                        olNum: n,
                        wholeLines: true
                    });
                }
                if (String(preLines[i] || '').trim() && !String(raw || '').trim()) {
                    raw = preLines[i];
                }
                postLines.push(raw == null ? '' : coerceBlockRaw(raw));
            }
            const focusKeys = Object.keys(focusIndices).map(Number).sort(function (a, b) { return a - b; });
            const firstIdx = focusKeys.length ? focusKeys[0] : null;
            const lastIdx = focusKeys.length ? focusKeys[focusKeys.length - 1] : null;
            const fzInline = (inlinePlan && typeof _mbSelFreeze !== 'undefined' && _mbSelFreeze
                && firstIdx != null && lastIdx != null
                && _mbSelFreeze.fromIdx === firstIdx && _mbSelFreeze.toIdx === lastIdx)
                ? String(_mbSelFreeze.suffix || '') : '';
            // Pass caretOffset 0 so the deferred sticky restore keeps the live caret we place
            // at the end of the altered span/block for both paragraph and inline formats.
            // A numbered item made into something else: the numbers below close the gap.
            if (!inlinePlan) renumberAfterFormat(preLines, postLines, Object.keys(focusIndices).map(Number));
            const ok = reloadAfterFormatEdit(preLines, postLines, focusIndices, 0);
            // A block format: the caret stays where the user put it (lines one for one).
            if (ok && !inlinePlan && fmtCap && finishBlockFormatCaret(fmtCap, sameLineMap)) return ok;
            if (ok && currentActiveBlock) {
                try {
                    const postEndOff = (!inlinePlan || !fzInline)
                        ? (currentActiveBlock.textContent || '').length
                        : Math.max(0, (currentActiveBlock.textContent || '').length - fzInline.length);
                    focusBlock(currentActiveBlock, postEndOff);
                    if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                    const postBi = formatBlockIndex(currentActiveBlock);
                    const bi = postBi >= 0 ? postBi : (lastIdx != null ? lastIdx : -1);
                    if (bi >= 0 && typeof HistoryManager !== 'undefined' && typeof HistoryManager.setTopCarets === 'function') {
                        if (!inlinePlan || !fzInline) {
                            const c = { mode: 'wysiwyg', blockIndex: bi, endOfBlock: true, exact: true };
                            if (firstIdx != null && firstIdx !== bi) c.anchorIndex = firstIdx;
                            HistoryManager.setTopCarets(c, c);
                        } else {
                            let preBody = String(preLines[bi] == null ? '' : preLines[bi]);
                            if (typeof splitInlineFormatPrefix === 'function') {
                                const sp = splitInlineFormatPrefix(preBody);
                                preBody = sp.body;
                                if (sp.prefix && /^#/.test(sp.prefix)) {
                                    const cm = preBody.match(/\s+#+\s*$/);
                                    if (cm) preBody = preBody.slice(0, preBody.length - cm[0].length);
                                }
                            }
                            const prePlainLen = (typeof plainAndMarksFromMarkdown === 'function')
                                ? plainAndMarksFromMarkdown(preBody).plain.length
                                : preBody.length;
                            const preEndOff = Math.max(0, prePlainLen - fzInline.length);
                            const redoC = { mode: 'wysiwyg', blockIndex: bi, offset: postEndOff, exact: true };
                            const undoC = { mode: 'wysiwyg', blockIndex: bi, offset: preEndOff, exact: true };
                            if (firstIdx != null && firstIdx !== bi) {
                                redoC.anchorIndex = firstIdx;
                                undoC.anchorIndex = firstIdx;
                            }
                            HistoryManager.setTopCarets(redoC, undoC);
                        }
                    }
                    _formatSelectionFrozen = false;
                    _selectedFormatRaws = {};
                    _inlineSelCache = null;
                    snapshotFormatSelectionFromEditor();
                } catch (eEnd) {}
            }
            return ok;
        }

        /**
         * The whole document as one raw per model block, from sources that survive the
         * toolbar stealing focus: the model, then the last good snapshot, overlaid with the
         * frozen selection; the undo stack and the live DOM only when those are empty.
         * Null when there is nothing trustworthy -- never a blank document.
         */
        function trustedFormatDocLines() {
            // --- Build pre lines ONLY from trusted sources (never corrupted live DOM alone) ---
            let preLines = [];
            // Virt / model-first: full document, not only the mounted window
            if (typeof DocumentModel !== 'undefined' && DocumentModel.blocks
                && DocumentModel.blocks.length
                && (DocumentModel.virtEnabled
                    || DocumentModel.blocks.length >= (editor.querySelectorAll('.block').length))) {
                try { DocumentModel.syncMountedToModel(); } catch (eSync) {}
                preLines = DocumentModel.blocks.map(function (b) {
                    return coerceBlockRaw(b && b.raw != null ? b.raw : '');
                });
            }
            if ((!preLines.length || !preLines.some(function (x) { return String(x || '').trim(); }))
                && _lastGoodDocRaws && _lastGoodDocRaws.length
                && _lastGoodDocRaws.some(function (x) { return String(x || '').trim(); })) {
                preLines = _lastGoodDocRaws.map(function (x) { return coerceBlockRaw(x == null ? '' : x); });
            }
            // Overlay any non-empty frozen selection raws (only while frozen from a toolbar/menu click)
            if (_formatSelectionFrozen && _selectedFormatRaws && typeof _selectedFormatRaws === 'object') {
                Object.keys(_selectedFormatRaws).forEach(function (k) {
                    const i = parseInt(k, 10);
                    const v = _selectedFormatRaws[k];
                    if (!isNaN(i) && i >= 0 && String(v || '').trim()) {
                        while (preLines.length <= i) preLines.push('');
                        preLines[i] = coerceBlockRaw(v);
                    }
                });
            }
            // History stack top
            if ((!preLines.length || !preLines.some(function (x) { return String(x || '').trim(); }))
                && typeof HistoryManager !== 'undefined' && HistoryManager.undoStack.length) {
                try {
                    const topC = HistoryManager._contentOf(
                        HistoryManager.undoStack[HistoryManager.undoStack.length - 1]
                    );
                    if (String(topC || '').trim()) {
                        preLines = String(topC).replace(/\r\n/g, '\n').split('\n').map(function (x) {
                            return coerceBlockRaw(x);
                        });
                    }
                } catch (e) {}
            }
            // Live DOM only if still has real text (may already be destroyed)
            if (!preLines.length || !preLines.some(function (x) { return String(x || '').trim(); })) {
                try {
                    const live = getMarkdownContent();
                    if (String(live || '').trim()) {
                        preLines = String(live).replace(/\r\n/g, '\n').split('\n').map(function (x) {
                            return coerceBlockRaw(x);
                        });
                    }
                } catch (e2) {}
            }
            if (!preLines.length || !preLines.some(function (x) { return String(x || '').trim(); })) {
                try { console.warn('TypoZen: format aborted — no last-good content'); } catch (e3) {}
                return null;
            }
            return preLines;
        }

        /**
         * Apply a formatting edit as one undo step: preLines -> postLines (the line count
         * may differ), reload the document from postLines, and keep the first focused line
         * where it was on screen. focusIndices are indices into postLines. False when the
         * edit changes nothing or would leave the document empty.
         */
        function reloadAfterFormatEdit(preLines, postLines, focusIndices, caretOffset) {
            const preNonEmpty = preLines.filter(function (x) { return String(x || '').trim(); }).length;
            const postNonEmpty = postLines.filter(function (x) { return String(x || '').trim(); }).length;
            if (preNonEmpty > 0 && postNonEmpty === 0) return false;

            const preContent = preLines.join('\n');
            const postContent = postLines.join('\n');
            if (preContent === postContent) return false;
            // Refuse blank reload
            if (!String(postContent || '').trim()) return false;

            if (typeof HistoryManager !== 'undefined') {
                HistoryManager.recordEditPair(preContent, postContent);
            }

            // Reload from KNOWN-GOOD post only (safe). Empty post was the wipe.
            // Prefer sticky line near first selected block so virt remount lands on target.
            // The first selected line on screen keeps its place (editViewAnchor); with none
            // on screen, the view goes to the first selected line as before.
            const focusKeys = Object.keys(focusIndices).map(Number).sort(function (a, b) { return a - b; });
            const va = editViewAnchor(focusKeys);
            const anchorIdx = va ? va.block : (focusKeys.length ? focusKeys[0] : -1);
            const stickyFocus = (function () {
                if (anchorIdx < 0) return 0;
                // Approximate document line from block index (1 line/block common case)
                let line = 1;
                for (let i = 0; i < anchorIdx && i < preLines.length; i++) {
                    line += linesInBlockRaw(preLines[i]);
                }
                return line;
            })();
            const hm = typeof HistoryManager !== 'undefined' ? HistoryManager : null;
            const wasRestoring = hm ? hm.isRestoring : false;
            if (hm) hm.isRestoring = true;
            try {
                const loadOpts = stickyFocus >= 1 ? { stickyLine: stickyFocus } : undefined;
                if (loadOpts && va) loadOpts.stickyPad = va.top;
                // The caller places the caret itself: the deferred restore keeps a live one.
                if (loadOpts && caretOffset != null) loadOpts.stickyCaret = caretOffset;
                loadMarkdownContent(postContent, loadOpts);
            } finally {
                if (hm) hm.isRestoring = wasRestoring;
            }
            try {
                if (stickyFocus >= 1 && typeof restoreStickyDocumentLine === 'function') {
                    restoreStickyDocumentLine(stickyFocus, false, va ? va.top : undefined, !!va);
                }
            } catch (eSt) {}
            if (anchorIdx >= 0) settlePagesAfterReload(anchorIdx);

            _lastGoodDocRaws = postLines.slice();
            try {
                const idxs = Object.keys(focusIndices).map(Number).filter(function (n) {
                    return n >= 0 && n < postLines.length;
                }).sort(function (a, b) { return a - b; });
                _selectedFormatIndices = idxs.slice();
                _selectedFormatBlocks = idxs.map(function (i) {
                    return mountedBlockAtFormatIndex(i);
                }).filter(Boolean);
                if (_selectedFormatBlocks.length) {
                    currentActiveBlock = _selectedFormatBlocks[_selectedFormatBlocks.length - 1];
                } else if (idxs.length) {
                    // Ensure last selected model row is mounted under virt
                    try {
                        if (typeof ensureModelBlockVisible === 'function') {
                            ensureModelBlockVisible(idxs[idxs.length - 1], { topPad: 48 });
                        }
                        currentActiveBlock = mountedBlockAtFormatIndex(idxs[idxs.length - 1]);
                    } catch (eVis) {}
                }
                focusEditorNoScroll();
                _formatSelectionFrozen = false;
                _selectedFormatRaws = {};
            } catch (e5) {}
            updateStats();
            updateOutline();
            return true;
        }

        /** Write format cache from current selection (call only while editor has a real gesture). */
        function snapshotFormatSelectionFromEditor() {
            if (state.mode === 'source') return;
            if (!editor) return;
            // Do not overwrite a good freeze with a destroyed post-toolbar selection
            if (_formatSelectionFrozen) return;
            const allBlocks = Array.prototype.slice.call(editor.querySelectorAll('.block'));
            if (!allBlocks.length) return;
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount) return;
            if (!sel.anchorNode || !editor.contains(sel.anchorNode)) return;

            // Refresh full-doc good snapshot when selection is collapsed (DOM still trustworthy)
            if (sel.isCollapsed) {
                refreshLastGoodDocRaws();
            }

            let indices;
            if (sel.isCollapsed) {
                const b = getAncestorBlock(sel.anchorNode);
                const bi = formatBlockIndex(b);
                if (bi < 0) return;
                indices = [bi];
            } else {
                indices = indicesFromSelectionAnchorFocus();
                if (!indices || !indices.length) return;
            }
            _selectedFormatIndices = indices.slice();
            _selectedFormatBlocks = indices.map(function (i) {
                return mountedBlockAtFormatIndex(i);
            }).filter(Boolean);
            captureFormatRawsForIndices(_selectedFormatIndices, allBlocks);
            fillEmptyFormatRaws(indices);
            _formatSelectionFrozen = false;
        }

        /** A captured raw that came back empty: take last-good text, else the model's. */
        function fillEmptyFormatRaws(indices) {
            for (let i = 0; i < indices.length; i++) {
                const bi = indices[i];
                if (!String(_selectedFormatRaws[bi] || '').trim()
                    && _lastGoodDocRaws[bi] != null
                    && String(_lastGoodDocRaws[bi]).trim()) {
                    _selectedFormatRaws[bi] = _lastGoodDocRaws[bi];
                }
                if (!String(_selectedFormatRaws[bi] || '').trim()
                    && typeof DocumentModel !== 'undefined' && DocumentModel.blocks
                    && DocumentModel.blocks[bi]
                    && String(DocumentModel.blocks[bi].raw || '').trim()) {
                    _selectedFormatRaws[bi] = DocumentModel.blocks[bi].raw;
                }
            }
        }

        function freezeFormatSelection() {
            // Capture raws once more if we have indices but no raws yet (still in editor)
            if (_selectedFormatIndices.length && editor) {
                try {
                    const allBlocks = Array.prototype.slice.call(editor.querySelectorAll('.block'));
                    if (!Object.keys(_selectedFormatRaws).length) {
                        captureFormatRawsForIndices(_selectedFormatIndices, allBlocks);
                    }
                    fillEmptyFormatRaws(_selectedFormatIndices);
                } catch (e) {}
            }
            _formatSelectionFrozen = true;
        }

        function getSelectedBlocks() {
            return getSelectedBlockIndices().map(function (i) {
                return mountedBlockAtFormatIndex(i);
            }).filter(Boolean);
        }

        /**
         * Indices for toolbar/format. After WPF steals focus, live selection is garbage —
         * always prefer frozen snapshot from last mouseup/keyup in the editor.
         * Indices are model indices when data-model-index is present (virt-safe).
         */
        function getSelectedBlockIndices() {
            const docN = formatDocBlockCount();
            if (!docN && !(editor && editor.querySelectorAll('.block').length)) return [];
            const clampN = Math.max(docN, editor ? editor.querySelectorAll('.block').length : 0);

            // Toolbar path: frozen cache only
            if (_formatSelectionFrozen && _selectedFormatIndices.length) {
                return _selectedFormatIndices.filter(function (n) {
                    return n >= 0 && n < clampN;
                });
            }

            // Still focused in editor: allow live snapshot
            const live = indicesFromSelectionAnchorFocus();
            const sel = window.getSelection();
            if (live && live.length && sel && sel.anchorNode && editor.contains(sel.anchorNode)) {
                // Do not trust a live range that covers the entire document unless
                // the user actually selected everything (cache matches) or it's a single block.
                if (!_formatSelectionFrozen) {
                    _selectedFormatIndices = live.slice();
                }
                return live.filter(function (n) { return n >= 0 && n < clampN; });
            }

            if (_selectedFormatIndices.length) {
                return _selectedFormatIndices.filter(function (n) {
                    return n >= 0 && n < clampN;
                });
            }

            if (currentActiveBlock && editor.contains(currentActiveBlock)) {
                const bi = formatBlockIndex(currentActiveBlock);
                if (bi >= 0) return [bi];
            }
            return clampN ? [0] : [];
        }

        function getFormatTargetBlock() {
            const blocks = getSelectedBlocks();
            return blocks.length ? blocks[0] : null;
        }

        function cacheSelectedBlocks() {
            // selectionchange is noisy and fires with a destroyed range on toolbar click.
            // Only refresh when not frozen and selection is still inside the editor.
            if (_formatSelectionFrozen) return;
            if (state.mode === 'source') return;
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount) return;
            if (!sel.anchorNode || !editor.contains(sel.anchorNode)) {
                freezeFormatSelection();
                return;
            }
            snapshotFormatSelectionFromEditor();
        }

        /**
         * Transform one line/block of markdown for a format type.
         * opts: { forceOff, forceOn, olNum }
         */
        /**
         * Split a line into its block marker (with indentation) and the text after it.
         * Inline formatting must only ever touch the second part — wrapping the marker
         * turns "  6. g" into a paragraph and loses the list entirely.
         */
        function splitInlineFormatPrefix(raw) {
            const s = String(raw == null ? '' : raw);
            const marker = s.match(/^(\s*(?:#{1,6}\s+|>\s+|[-*+]\s+(?:\[[ xX]?\]\s*)?|\d+[.)]\s+))/);
            if (marker) return { prefix: marker[1], body: s.slice(marker[1].length) };
            const lead = s.match(/^\s*/)[0];   // plain line: keep its indentation too
            return { prefix: lead, body: s.slice(lead.length) };
        }

        /**
         * Bold, italic or strike over the whole of one line's text (no marker), for a
         * selection across lines. Returns the new text; the same text when marking it would
         * change its words; null for `code`, which the caller wraps as before.
         *
         * It toggles: every word marked -> off, otherwise on. Each candidate is rendered and
         * used only if it shows the same words with the mark on all of them (or none): so a
         * line that is partly marked never ends up as "****Focus:** rest**".
         */
        function wholeLineInlineFormat(body, type) {
            if (type !== 'bold' && type !== 'italic' && type !== 'strike') return null;
            try {
                const lead = (body.match(/^\s*/) || [''])[0];
                const trail = (body.slice(lead.length).match(/\s*$/) || [''])[0];
                const core = body.slice(lead.length, body.length - trail.length);
                if (!core) return body;
                const before = plainAndMarksFromMarkdown(core);
                const nonSpace = function (pm) {
                    const ix = [];
                    for (let i = 0; i < pm.plain.length; i++) if (!/\s/.test(pm.plain.charAt(i))) ix.push(i);
                    return ix;
                };
                const allOn = function (pm) {
                    const ix = nonSpace(pm);
                    return ix.length > 0 && ix.every(function (i) { return pm.marks[i] && pm.marks[i][type]; });
                };
                const noneOn = function (pm) {
                    return !nonSpace(pm).some(function (i) { return pm.marks[i] && pm.marks[i][type]; });
                };
                const m = type === 'bold' ? '**' : type === 'italic' ? '*' : '~~';
                const inner = type === 'bold' ? core.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1')
                    : type === 'strike' ? core.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
                    : core.replace(/\*\*\*(?=\S)([^*]*[^*\s])\*\*\*/g, '**$1**');
                // Every word already marked: the mark comes off. Otherwise it goes on, round
                // the line as written, or round the line with the same mark inside it taken off.
                const off = allOn(before);
                const candidates = [];
                if (off) {
                    if (core.slice(0, m.length) === m && core.slice(-m.length) === m) candidates.push(core.slice(m.length, -m.length));
                    if (inner != null) candidates.push(inner);
                } else {
                    candidates.push(m + core + m);
                    if (inner != null) candidates.push(m + inner + m);
                }
                // Four or more asterisks together are asterisks to other programs: bold on
                // "***a*** b" is "***a* b**", not "*****a*** b**". Such a line is the last choice.
                const soup = function (x) { return /\*{4,}/.test(x) ? 1 : 0; };
                candidates.sort(function (x, y) { return soup(x) - soup(y); });
                for (let c = 0; c < candidates.length; c++) {
                    const pm = plainAndMarksFromMarkdown(candidates[c]);
                    if (pm.plain === before.plain && (off ? noneOn(pm) : allOn(pm))) return lead + candidates[c] + trail;
                }
                return body;
            } catch (e) { return body; }
        }

        function transformRawForFormat(raw, type, opts) {
            opts = opts || {};
            const forceOff = !!opts.forceOff;
            const forceOn = !!opts.forceOn;
            const olNum = opts.olNum != null ? opts.olNum : 1;
            raw = String(raw == null ? '' : raw);

            // Inline formats wrap the BODY ONLY, never the block's own marker.
            // "  6. g" used to become "**6. g**": the indent was trimmed away and the list
            // marker ended up inside the bold, so the line stopped being a list item at
            // all — nesting lost, numbering restarted, and the text was destroyed by the
            // next re-parse. Split the prefix off, wrap what follows, put it back.
            if (type === 'bold' || type === 'italic' || type === 'code' || type === 'strike') {
                // Never wrap raw structural blocks (fences, tables, horizontal rules, callout headers)
                // in inline markers; doing so corrupts their markdown syntax across the whole block.
                // A callout's marker line is structure with or without a title after it
                // ("> [!WARNING] Title" became "> **[!WARNING] Title**", no longer a callout),
                // and a line that is only a picture has no words to mark.
                if (isInlineUnmarkableRaw(raw)) return raw;
                const split = splitInlineFormatPrefix(raw);
                const prefix = split.prefix;
                const t = split.body.trim();
                let out;

                // Whole lines of a selection across lines (opts.wholeLines), or any line with
                // existing marks when wholeLineInlineFormat is available.
                if ((opts.wholeLines || (typeof wholeLineInlineFormat === 'function' && t && /[*_~]/.test(t))) && type !== 'code') {
                    if (!t) return raw;
                    if (typeof wholeLineInlineFormat === 'function') {
                        const whole = wholeLineInlineFormat(split.body, type);
                        if (whole != null) return prefix + whole;
                    }
                }
                if (opts.wholeLines && !t) return raw;

                if (type === 'bold') {
                    const singleBold = /^\*\*[\s\S]*\*\*$/.test(t) && t.slice(2, -2).indexOf('**') < 0;
                    out = singleBold ? t.slice(2, -2) : `**${t || 'bold text'}**`;
                }
                else if (type === 'italic') {
                    if (/^\*\*[\s\S]*\*\*$/.test(t) && t.slice(2, -2).indexOf('**') < 0) out = `*${t}*`;   // don't mangle bold
                    else {
                        const singleItalic = /^\*[\s\S]*\*$/.test(t) && !/^\*\*/.test(t) && !/\*\*$/.test(t)
                            && t.slice(1, -1).replace(/\*\*/g, '').indexOf('*') < 0;
                        out = singleItalic ? t.slice(1, -1) : `*${t || 'italic text'}*`;
                    }
                }
                else if (type === 'strike') {
                    const singleStrike = /^~~[\s\S]*~~$/.test(t) && t.slice(2, -2).indexOf('~~') < 0;
                    out = singleStrike ? t.slice(2, -2) : `~~${t || 'struck text'}~~`;
                }
                else {
                    out = /^`[^`]*`$/.test(t) ? t.slice(1, -1) : `\`${t ? t.replace(/`/g, '') : 'code'}\``;
                }
                return prefix + out;
            }
            // No heading, quote or list marker on a table, a fence, a rule, a callout's marker
            // line or a picture (in Source these arrive one line at a time).
            if (/^(h[1-6]|quote|list|ol|ordered|checklist|para)$/.test(type) && isInlineUnmarkableRaw(raw)) return raw;
            // Normal text: the line without its heading, list or quote marker, and nothing
            // else changed. A line with no marker comes back as written, indent included.
            if (type === 'para') {
                if (/^#{1,6}\s+/.test(raw)) return raw.replace(/^#{1,6}\s+/, '');
                const li = parseListLine(raw);
                if (li) return String(li.body || '');
                if (/^>/.test(raw)) return raw.replace(/^>[ \t]?/, '');
                return raw;
            }
            if (type === 'h1') {
                const isH1 = /^#\s+/.test(raw) && !/^##/.test(raw);
                // forceOff / toggle-off when already H1; forceOn always applies
                if (forceOff || (!forceOn && isH1)) return raw.replace(/^#\s+/, '');
                const body = (stripBlockPrefix(raw) || String(raw || '').replace(/^#{1,6}\s+/, '').trim() || 'Heading 1');
                return `# ${body}`;
            }
            if (type === 'h2') {
                const isH2 = /^##\s+/.test(raw) && !/^###/.test(raw);
                if (forceOff || (!forceOn && isH2)) return raw.replace(/^##\s+/, '');
                const body = (stripBlockPrefix(raw) || String(raw || '').replace(/^#{1,6}\s+/, '').trim() || 'Heading 2');
                return `## ${body}`;
            }
            if (type === 'h3') {
                const isH3 = /^###\s+/.test(raw) && !/^####/.test(raw);
                if (forceOff || (!forceOn && isH3)) return raw.replace(/^###\s+/, '');
                const body = (stripBlockPrefix(raw) || String(raw || '').replace(/^#{1,6}\s+/, '').trim() || 'Heading 3');
                return `### ${body}`;
            }
            if (type === 'h4') {
                const isH4 = /^####\s+/.test(raw) && !/^#####/.test(raw);
                if (forceOff || (!forceOn && isH4)) return raw.replace(/^####\s+/, '');
                const body = (stripBlockPrefix(raw) || String(raw || '').replace(/^#{1,6}\s+/, '').trim() || 'Heading 4');
                return `#### ${body}`;
            }
            if (type === 'h5') {
                const isH5 = /^#####\s+/.test(raw) && !/^######/.test(raw);
                if (forceOff || (!forceOn && isH5)) return raw.replace(/^#####\s+/, '');
                const body = (stripBlockPrefix(raw) || String(raw || '').replace(/^#{1,6}\s+/, '').trim() || 'Heading 5');
                return `##### ${body}`;
            }
            if (type === 'h6') {
                const isH6 = /^######\s+/.test(raw);
                if (forceOff || (!forceOn && isH6)) return raw.replace(/^######\s+/, '');
                const body = (stripBlockPrefix(raw) || String(raw || '').replace(/^#{1,6}\s+/, '').trim() || 'Heading 6');
                return `###### ${body}`;
            }
            if (type === 'quote') {
                const isQ = /^>\s+/.test(raw);
                if (forceOff || (!forceOn && isQ)) return raw.replace(/^>\s+/, '');
                const body = (stripBlockPrefix(raw) || String(raw || '').replace(/^>\s+/, '').trim() || 'Quote');
                return `> ${body}`;
            }
            if (type === 'list' || type === 'ol' || type === 'ordered' || type === 'checklist') {
                // Never stuff multi-line blobs into one list marker (breaks parse + can wipe DOM)
                if (String(raw).indexOf('\n') >= 0) {
                    let n = olNum;
                    return String(raw).split('\n').map((line) => {
                        const next = transformRawForFormat(line, type, {
                            forceOff: forceOff,
                            forceOn: forceOn,
                            olNum: n
                        });
                        if ((type === 'ol' || type === 'ordered') && forceOn && String(line).trim()) n++;
                        return next;
                    }).join('\n');
                }
            }
            if (type === 'list') {
                const cur = parseListLine(raw);
                if (forceOff || (!forceOn && cur && cur.kind === 'ul')) {
                    return cur ? (cur.body || '') : raw.replace(/^[-*+]\s+/, '');
                }
                let text;
                if (cur) {
                    text = String(cur.body || '');
                    if (!text.trim()) text = 'List item';
                } else {
                    text = stripBlockPrefix(raw) || String(raw || '').trim() || 'List item';
                }
                return formatListLine({ indent: cur ? cur.indent : 0, kind: 'ul', bullet: '-', body: text });
            }
            if (type === 'ol' || type === 'ordered') {
                const cur = parseListLine(raw);
                if (forceOff || (!forceOn && cur && cur.kind === 'ol')) {
                    return cur ? (cur.body || '') : raw.replace(/^\d+\.\s+/, '');
                }
                let text;
                if (cur) {
                    text = String(cur.body || '');
                    if (!text.trim()) text = 'List item';
                } else {
                    text = stripBlockPrefix(raw) || String(raw || '').trim() || 'List item';
                }
                return formatListLine({ indent: cur ? cur.indent : 0, kind: 'ol', num: olNum, body: text });
            }
            if (type === 'checklist') {
                const cur = parseListLine(raw);
                if (forceOff || (!forceOn && cur && cur.kind === 'task')) {
                    return cur ? (cur.body || '') : raw.replace(/^[-*+]\s+\[[ xX]?\]\s*/, '');
                }
                const wasChecked = cur && cur.kind === 'task' && cur.checked;
                let text;
                if (cur) {
                    text = String(cur.body || '');
                    if (!text.trim()) text = 'Task item';
                } else {
                    text = stripBlockPrefix(raw) || String(raw || '').trim() || 'Task item';
                }
                return formatListLine({
                    indent: cur ? cur.indent : 0,
                    kind: 'task',
                    checked: wasChecked && !forceOn,
                    body: text
                });
            }
            if (type === 'link') {
                const t = stripBlockPrefix(raw) || 'Link Text';
                return `[${t}](https://)`;
            }
            return raw;
        }

        // The host's CodeExtensions (TypoZen_App.cs), which greys the formatting controls on
        // these files: the same list here, so a shortcut refuses exactly where a menu is grey.
        const NO_MARKDOWN_EXTS = ['json', 'jsonc', 'xml', 'xaml', 'axaml', 'csproj', 'props', 'targets',
            'config', 'resx', 'svg', 'xsd', 'plist', 'xsl', 'xslt', 'html', 'htm', 'xhtml', 'css',
            'cs', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'java', 'c', 'h', 'cpp', 'hpp', 'cc', 'go',
            'rs', 'swift', 'kt', 'php', 'log', 'csv', 'bat', 'cmd', 'sh', 'bash', 'ps1', 'ini',
            'yaml', 'yml', 'sql', 'toml', 'env'];
        function takesMarkdownFormatting() {
            const ext = String((typeof state !== 'undefined' && state && state.docExt) || '').toLowerCase();
            if (ext && NO_MARKDOWN_EXTS.indexOf(ext) >= 0) return false;
            return !(typeof isCodeDocument === 'function' && isCodeDocument());
        }

        /**
         * Whether a formatting command may change the document now: it can take an edit
         * (not Reader, a book or a PDF -- Reader's contenteditable="false" is the signal),
         * and the keyboard is not in a text field such as the sidebar's search.
         */
        function formattingMayEdit() {
            if (window.tzPdfActive) return false;
            if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub') return false;
            // The Link dialog's own Enter (applyLinkAdd sets _pendingLink) is let through: in
            // Source its field still has the keyboard when the link is made, and refusing it
            // made Add Link do nothing there (0.21.4-0.21.13; the Preview-only check missed it).
            const fromLinkDialog = typeof _pendingLink !== 'undefined' && !!_pendingLink;
            const a = document.activeElement;
            if (!fromLinkDialog && a && (a.tagName === 'INPUT' || (a.tagName === 'TEXTAREA'
                && !(typeof isSourceNode === 'function' && isSourceNode(a))))) return false;
            if (state.mode === 'source') return true;
            return !!(editor && editor.isContentEditable);
        }

        // --- Where the caret goes after a block format (Ed, 2026-11-21) -----------------
        //
        // The caret stays where the user put it: at the same point in the text, whatever
        // markers the format adds or removes around it ("## ", "> ", "- ", a callout's
        // header line). A selection keeps the same characters. Undo puts the caret (or
        // selection) back where it was before the format, redo where it was after.
        // Heading, Quote, Normal Text, the lists and Callout, in Preview and Source, all
        // go through here, so there is one rule and one place that decides it.
        //
        // This replaced "the end of the line" (f257f86), which was itself a retreat from
        // carets that landed at the start of the line or elsewhere: several paths placed
        // the caret, and a reload's deferred restore then moved it again. A point is
        // { index, offset, text }: the line (model line in Preview, line of the file in
        // Source), the offset in the text that line showed when the point was taken, and
        // that text. After the change, the line maps to its new line, and the offset maps
        // through the difference between the old and new text (formatCaretMapOffset).

        const BLOCK_FORMAT_TYPES = { h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, quote: 1, list: 1, ol: 1, ordered: 1, checklist: 1, para: 1 };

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

        /** The text a Preview point's offset counts in: the line as the page shows it now. */
        function formatPointLiveText(index) {
            return visibleTextOfModelLine(index);
        }

        /** Where the caret (or selection) is now, as two points; null when it is not known. */
        function captureFormatPoints() {
            try {
                if (state.mode === 'source') {
                    if (!sourceEditor) return null;
                    const v = String(sourceEditor.value || '');
                    const pt = function (pos) {
                        pos = Math.max(0, Math.min(v.length, pos | 0));
                        const ls = v.lastIndexOf('\n', pos - 1) + 1;
                        let le = v.indexOf('\n', pos);
                        if (le < 0) le = v.length;
                        let line = 0;
                        for (let i = 0; i < ls; i++) if (v.charCodeAt(i) === 10) line++;
                        return { index: line, offset: pos - ls, text: v.slice(ls, le) };
                    };
                    const s = sourceEditor.selectionStart | 0, e = sourceEditor.selectionEnd | 0;
                    const back = sourceEditor.selectionDirection === 'backward';
                    return { mode: 'source', a: pt(back ? e : s), f: pt(back ? s : e), start: s, end: e, back: back };
                }
                if (!editor) return null;
                const targets = getSelectedBlockIndices();
                const inTargets = function (i) { return targets.indexOf(i) >= 0; };
                // A selection that ends at the very start of the next line does not format that
                // line (indicesFromSelectionAnchorFocus), but its end is still where the selection
                // goes back to afterwards.
                const tMax = targets.length ? Math.max.apply(null, targets) : -1;
                const atNextStart = function (p) { return !!p && p.offset === 0 && p.index === tMax + 1; };
                // A selection remembered across the mounted window's edge: its true ends.
                try {
                    if (typeof rememberedFreezeStandsForSelection === 'function' && rememberedFreezeStandsForSelection()
                        && _mbSelFreeze && _mbSelFreeze.anchor && _mbSelFreeze.focus) {
                        const fa = _mbSelFreeze.anchor, ff = _mbSelFreeze.focus;
                        return { mode: 'wysiwyg',
                            a: { index: fa.index, offset: fa.offset, text: formatPointLiveText(fa.index) },
                            f: { index: ff.index, offset: ff.offset, text: formatPointLiveText(ff.index) } };
                    }
                } catch (eRf) {}
                // The live selection, when the page still has it in a line.
                const sel = window.getSelection();
                if (sel && sel.rangeCount && sel.anchorNode && editor.contains(sel.anchorNode)) {
                    const live = function (node, offset) {
                        const b = getAncestorBlock(node);
                        if (!b || !editor.contains(b)) return null;
                        const i = formatBlockIndex(b);
                        if (!(i >= 0)) return null;
                        const pre = document.createRange();
                        pre.selectNodeContents(b);
                        pre.setEnd(node, offset);
                        return { index: i, offset: pre.toString().length, text: b.textContent || '' };
                    };
                    const a = live(sel.anchorNode, sel.anchorOffset), f = live(sel.focusNode, sel.focusOffset);
                    if (a && f && (inTargets(a.index) || atNextStart(a)) && (inTargets(f.index) || atNextStart(f))) return { mode: 'wysiwyg', a: a, f: f };
                }
                // A menu took the keyboard: what the page remembered when it still had it.
                const fz = _mbSelFreeze;
                if (fz && fz.fromIdx !== fz.toIdx && targets.length > 1
                    && fz.fromIdx === Math.min.apply(null, targets) && (fz.toIdx === tMax || fz.toIdx === tMax + 1)) {
                    const fe = (fz.anchor && fz.focus) ? { a: fz.anchor, f: fz.focus } : fz.ends;
                    if (fe && fe.a && fe.f) {
                        return { mode: 'wysiwyg',
                            a: { index: fe.a.index, offset: fe.a.offset, text: fe.a.text != null ? fe.a.text : formatPointLiveText(fe.a.index) },
                            f: { index: fe.f.index, offset: fe.f.offset, text: fe.f.text != null ? fe.f.text : formatPointLiveText(fe.f.index) } };
                    }
                    const ta = formatPointLiveText(fz.fromIdx), tf = formatPointLiveText(fz.toIdx);
                    return { mode: 'wysiwyg',
                        a: { index: fz.fromIdx, offset: String(fz.prefix || '').length, text: ta },
                        f: { index: fz.toIdx, offset: Math.max(0, tf.length - String(fz.suffix || '').length), text: tf } };
                }
                const mem = _editorCaretMemory;
                if (mem && mem.kind === 'preview' && inTargets(mem.index)) {
                    const t = mem.text != null ? mem.text : formatPointLiveText(mem.index);
                    return { mode: 'wysiwyg',
                        a: { index: mem.index, offset: mem.start | 0, text: t },
                        f: { index: mem.index, offset: mem.end != null ? (mem.end | 0) : (mem.start | 0), text: t } };
                }
            } catch (e) {}
            return null;
        }

        /**
         * A point taken before the change, in the document after it. lineMap(index) gives
         * { from, to } (the new line, or the lines one line became when it was split) or
         * { index, gone: true } (its line went: the point goes to the start of that line).
         */
        function mapFormatPoint(p, lineMap, newLineText) {
            const m = lineMap(p.index);
            if (!m) return null;
            if (m.gone) return { index: m.index, offset: 0, text: null };
            if (m.to == null || m.to === m.from) return { index: m.from, offset: p.offset, text: p.text };
            // One line became several (a line with Shift+Enter breaks): find the piece.
            const parts = [];
            for (let j = m.from; j <= m.to; j++) parts.push(String(newLineText(j) || ''));
            let off = formatCaretMapOffset(p.text, parts.join('\n'), p.offset);
            for (let k = 0; k < parts.length; k++) {
                if (off <= parts[k].length || k === parts.length - 1) {
                    return { index: m.from + k, offset: Math.min(off, parts[k].length), text: parts[k] };
                }
                off -= parts[k].length + 1;
            }
            return null;
        }

        /**
         * Put the caret (a == f) or the selection on Preview points { index, offset, text },
         * each offset counted in its `text` and mapped into what the line shows now.
         * Returns the points placed, in the text the lines show now, or null.
         */
        function placePreviewFormatPoints(a, f) {
            if (!editor || !a || !f) return null;
            // Mount the anchor's line (scroll, page) and make it the active line first.
            if (typeof placePreviewCaretMemory === 'function'
                && !placePreviewCaretMemory({ kind: 'preview', index: a.index, start: 0, end: 0 })) return null;
            try { updateActiveBlock(); } catch (eAb) {}
            const live = function (p) {
                const now = formatPointLiveText(p.index);
                const off = p.text == null ? Math.min(p.offset | 0, now.length) : formatCaretMapOffset(p.text, now, p.offset);
                return { index: p.index, offset: off, text: now };
            };
            const la = live(a), lf = (f.index === a.index && f.offset === a.offset && f.text === a.text) ? la : live(f);
            if (!setRememberedSelection({ index: la.index, offset: la.offset }, { index: lf.index, offset: lf.offset })) return null;
            try { updateActiveBlock(); } catch (eAb2) {}
            if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
            return { a: la, f: lf };
        }

        // The caret a block format just placed, for a reload's deferred restore to put back
        // if the remount lost it (restoreStickyDocumentLine). Briefly: it is not a memory.
        let _pendingFormatCaret = null;
        function placePendingFormatCaret() {
            const p = _pendingFormatCaret;
            // Only for the reload the format made: a later load (an undo, another edit) is not it.
            if (!p || Date.now() - p.at > 1500 || state.mode === 'source' || p.gen !== window.__tzPaintGen) return false;
            return !!placePreviewFormatPoints(p.a, p.f);
        }
        window.placePendingFormatCaret = placePendingFormatCaret;

        /**
         * After a block format: put the caret or selection taken before it (cap) where the
         * rule says, and stamp undo with the points before and redo with the points after.
         * lineMap as in mapFormatPoint. False when the points could not be placed.
         */
        function finishBlockFormatCaret(cap, lineMap) {
            if (!cap) return false;
            try {
                if (cap.mode === 'source') {
                    if (state.mode !== 'source' || !sourceEditor) return false;
                    const v = String(sourceEditor.value || '');
                    const lines = v.split('\n');
                    const lineText = function (j) { return lines[j] == null ? '' : lines[j]; };
                    const at = function (p) {
                        const q = mapFormatPoint(p, lineMap, lineText);
                        if (!q) return null;
                        const li = Math.max(0, Math.min(lines.length - 1, q.index));
                        const now = lineText(li);
                        const col = q.text == null ? 0 : formatCaretMapOffset(q.text, now, q.offset);
                        let pos = 0;
                        for (let i = 0; i < li; i++) pos += lines[i].length + 1;
                        return pos + Math.min(col, now.length);
                    };
                    const pa = at(cap.a), pf = at(cap.f);
                    if (pa == null || pf == null) return false;
                    sourceEditor.setSelectionRange(Math.min(pa, pf), Math.max(pa, pf), pf < pa ? 'backward' : 'forward');
                    _editorCaretMemory = { kind: 'source', start: Math.min(pa, pf), end: Math.max(pa, pf) };
                    // Undo: the selection as it was. Redo: as it is now.
                    if (typeof HistoryManager.setTopCarets === 'function') {
                        HistoryManager.setTopCarets(
                            { mode: 'source', start: Math.min(pa, pf), end: Math.max(pa, pf), exact: true,
                                dir: pf < pa ? 'backward' : 'forward' },
                            { mode: 'source', start: cap.start | 0, end: cap.end | 0, exact: true,
                                dir: cap.back ? 'backward' : 'forward' });
                    }
                    return true;
                }
                if (state.mode === 'source') return false;
                const ma = mapFormatPoint(cap.a, lineMap, formatPointLiveText);
                const mf = (cap.f === cap.a) ? ma : mapFormatPoint(cap.f, lineMap, formatPointLiveText);
                if (!ma || !mf) return false;
                const placed = placePreviewFormatPoints(ma, mf);
                if (!placed) return false;
                _pendingFormatCaret = { a: placed.a, f: placed.f, at: Date.now(), gen: window.__tzPaintGen };
                _formatSelectionFrozen = false;
                _selectedFormatRaws = {};
                _inlineSelCache = null;
                try { snapshotFormatSelectionFromEditor(); } catch (eSn) {}
                try { snapshotMultiBlockSelectionFromLive(); } catch (eMb) {}
                if (typeof HistoryManager !== 'undefined' && typeof HistoryManager.setTopCarets === 'function') {
                    const caretOf = function (pts) {
                        return { mode: 'wysiwyg', blockIndex: pts.f.index, offset: pts.f.offset,
                            anchorIndex: pts.a.index, exact: true, pts: { a: pts.a, f: pts.f } };
                    };
                    HistoryManager.setTopCarets(caretOf(placed), caretOf(cap));
                }
                return true;
            } catch (e) {
                try { window.tzLogException('finishBlockFormatCaret', e); } catch (eL) {}
                return false;
            }
        }

        /** Lines kept one for one: line i is line i. */
        function sameLineMap(i) { return { from: i }; }

        function applyFormatting(type) {
            // A read-only view takes no formatting. The menus are greyed there, but the
            // shortcuts went straight through: Ctrl+B (since long before 0.21) and Ctrl+2
            // changed a Markdown document in Reader, and a book's text (2026-11-21).
            if (!formattingMayEdit()) return;
            // A shortcut pressed on a live selection: remember its ends now (a menu or
            // toolbar click has already frozen them).
            if (state.mode !== 'source' && !_formatSelectionFrozen) {
                try { snapshotMultiBlockSelectionFromLive(); } catch (eSn) {}
            }
            // Markdown formatting has no meaning in a code file: H2 on a C# line wrote "## "
            // into the code. The controls are greyed there too; this covers the shortcuts.
            if (!takesMarkdownFormatting()) return;
            // Where the caret is, before anything moves it (finishBlockFormatCaret).
            const fmtCap = BLOCK_FORMAT_TYPES[type] ? captureFormatPoints() : null;
            if (/^callout:/.test(String(type))) {
                applyCallout(String(type).slice(8));
                return;
            }
            if (type === 'table') {
                openTableSizePicker();
                return;
            }
            if (type === 'table_custom') {
                openTableCustomModal();
                return;
            }

            // Inline marks (bold / italic / code / link) — selection-accurate, not whole-block
            if (type === 'bold' || type === 'italic' || type === 'code' || type === 'link' || type === 'strike') {
                // A picture alone has no text to mark: Ctrl+B on a clicked picture wrapped its
                // Markdown in ** -- no visible change, and the tab went Unsaved (2026-09-30).
                try {
                    const s0 = window.getSelection();
                    if (typeof selectionHoldsPicture === 'function' && selectionHoldsPicture()
                        && s0 && !String(s0.toString() || '').trim()) return;
                } catch (ePic) {}
                if (tryApplyInlineFormat(type)) return;
                // A code block, table or rule takes no whole-block mark. Falling through
                // changed nothing but left the WHOLE block selected, so the next letter
                // typed replaced the code block or the table (0.20.15).
                if (state.mode !== 'source' && type !== 'link') {
                    try {
                        const sA = window.getSelection();
                        const bA = sA && sA.rangeCount && sA.anchorNode && editor.contains(sA.anchorNode)
                            ? getAncestorBlock(sA.anchorNode) : null;
                        if (bA && bA === getAncestorBlock(sA.focusNode) && bA.querySelector('pre, table, hr, .tz-alert')) return;
                    } catch (eStruct) {}
                }
                // Fall through to whole-block wrap only if no usable selection
            }

            // --- Source mode: block formats (and multi-line) ---
            if (state.mode === 'source') {
                if (!sourceEditor) return;
                sourceEditor.focus();
                const start = sourceEditor.selectionStart || 0;
                const end = sourceEditor.selectionEnd || 0;
                const full = sourceEditor.value;
                const sel = full.substring(start, end);

                // Expand to full lines when selection spans multiple lines or is a block format
                const blockTypes = { h1:1, h2:1, h3:1, h4:1, h5:1, h6:1, quote:1, list:1, ol:1, ordered:1, checklist:1, para:1 };
                let s = start, e = end;
                if (blockTypes[type] || sel.indexOf('\n') >= 0) {
                    while (s > 0 && full.charAt(s - 1) !== '\n') s--;
                    while (e < full.length && full.charAt(e) !== '\n') e++;
                }
                const chunk = full.substring(s, e);
                const lines = chunk.split('\n');
                const nonEmpty = lines.filter(l => l.trim().length > 0);
                const sample = nonEmpty.length ? nonEmpty : lines;

                let forceOff = false, forceOn = false;
                if (type === 'list') {
                    forceOff = sample.every(l => {
                        if (!l.trim()) return true;
                        const p = parseListLine(l);
                        return p && p.kind === 'ul';
                    });
                    forceOn = !forceOff;
                } else if (type === 'ol' || type === 'ordered') {
                    forceOff = sample.every(l => {
                        if (!l.trim()) return true;
                        const p = parseListLine(l);
                        return p && p.kind === 'ol';
                    });
                    forceOn = !forceOff;
                } else if (type === 'checklist') {
                    forceOff = sample.every(l => {
                        if (!l.trim()) return true;
                        const p = parseListLine(l);
                        return p && p.kind === 'task';
                    });
                    forceOn = !forceOff;
                }

                let olNum = 1;
                // Code inside a fence is left alone, as are the fence lines themselves.
                // Which lines are code: the one fence rule over the whole text (01-core.js).
                const fenceStates = tzFenceLineStates(full.split('\n'));
                const firstLine = full.substring(0, s).split('\n').length - 1;
                const out = lines.map((line, j) => {
                    if (fenceStates[firstLine + j]) return line;
                    if (!line.trim() && lines.length > 1) return line; // keep blank separators
                    const next = transformRawForFormat(line, type, { forceOff, forceOn, olNum });
                    if ((type === 'ol' || type === 'ordered') && forceOn && line.trim() && next !== line) olNum++;
                    return next;
                }).join('\n');
                // Nothing to change (Normal Text on plain lines): leave the selection where
                // it is, as Preview does, rather than collapse it and record an empty undo.
                if (out === chunk) return;

                // A numbered item made into something else: the numbers below close the gap,
                // as in Preview. Only when that changes a line below is more than the chunk written.
                let renumbered = null;
                if (blockTypes[type]) {
                    const preAll = full.split('\n');
                    const postText = full.substring(0, s) + out + full.substring(e);
                    const postAll = postText.split('\n');
                    const l0 = full.substring(0, s).split('\n').length - 1;
                    const idx = [];
                    for (let k = 0; k < lines.length; k++) idx.push(l0 + k);
                    renumberAfterFormat(preAll, postAll, idx);
                    const joined = postAll.join('\n');
                    if (joined !== postText) renumbered = joined;
                }

                HistoryManager.beginEdit();
                if (renumbered != null) sourceEditor.setRangeText(renumbered, 0, full.length, 'end');
                else sourceEditor.setRangeText(out, s, e, 'end');
                resizeSourceEditor();
                updateStats();
                HistoryManager.commitEdit();
                const postEnd = s + out.length;
                const isBlockSrc = !!blockTypes[type];
                // The caret stays where the user put it (lines are kept one for one).
                if (isBlockSrc && finishBlockFormatCaret(fmtCap, sameLineMap)) {
                    if (typeof _sourceFormatSel !== 'undefined') _sourceFormatSel = null;
                    return;
                }
                if (typeof HistoryManager.setTopCarets === 'function') {
                    const rc = { mode: 'source', start: postEnd, end: postEnd, exact: true };
                    const uc = { mode: 'source', start: e, end: e, exact: true };
                    if (isBlockSrc) { rc.endOfBlock = true; uc.endOfBlock = true; }
                    HistoryManager.setTopCarets(rc, uc);
                }
                if (typeof _sourceFormatSel !== 'undefined') _sourceFormatSel = null;
                if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                return;
            }

            // --- Live Preview: block-level formats ---
            let targets = getSelectedBlocks();
            const selectedModelIdx = getSelectedBlockIndices();
            // Virt: selection may include off-window model rows with no mounted .block
            if (!targets.length && (!selectedModelIdx || !selectedModelIdx.length)) {
                // Never invent a blank block when selection was lost (wipe / empty format).
                return;
            }

            // Prefer safe reads (frozen raw / model) — getBlockRaw alone can be empty after multi-select
            const raws = selectedModelIdx.length
                ? selectedModelIdx.map(function (bi) {
                    const el = mountedBlockAtFormatIndex(bi);
                    if (el) return readBlockRawSafe(el);
                    if (_selectedFormatRaws && _selectedFormatRaws[bi] != null
                        && String(_selectedFormatRaws[bi]).trim()) {
                        return coerceBlockRaw(_selectedFormatRaws[bi]);
                    }
                    if (_lastGoodDocRaws && _lastGoodDocRaws[bi] != null
                        && String(_lastGoodDocRaws[bi]).trim()) {
                        return coerceBlockRaw(_lastGoodDocRaws[bi]);
                    }
                    if (typeof DocumentModel !== 'undefined' && DocumentModel.blocks
                        && DocumentModel.blocks[bi]) {
                        return coerceBlockRaw(DocumentModel.blocks[bi].raw || '');
                    }
                    return '';
                })
                : targets.map(function (b) { return readBlockRawSafe(b); });
            // A heading, list or quote format never goes on a code block, a table, a rule, a
            // callout's marker line or a picture: it destroyed them ("- ```js - code - ```",
            // "## | a | b |"), even with only the caret in one. Those lines take no part in
            // deciding on/off, and with nothing else selected nothing happens.
            const formattableRaws = raws.filter(function (r) { return String(r || '').trim() && !isInlineUnmarkableRaw(r); });
            if (raws.some(function (r) { return isInlineUnmarkableRaw(r); })) {
                if (!formattableRaws.length) return;
                raws.length = 0;
                formattableRaws.forEach(function (r) { raws.push(r); });
            }
            let forceOff = false, forceOn = false;
            if (type === 'list') {
                forceOff = raws.every(r => {
                    if (!String(r).trim()) return true;
                    const p = parseListLine(r);
                    return p && p.kind === 'ul';
                });
                if (raws.every(r => !String(r).trim())) { forceOff = false; forceOn = true; }
                else forceOn = !forceOff;
            } else if (type === 'ol' || type === 'ordered') {
                forceOff = raws.every(r => {
                    if (!String(r).trim()) return true;
                    const p = parseListLine(r);
                    return p && p.kind === 'ol';
                });
                if (raws.every(r => !String(r).trim())) { forceOff = false; forceOn = true; }
                else forceOn = !forceOff;
            } else if (type === 'checklist') {
                forceOff = raws.every(r => {
                    if (!String(r).trim()) return true;
                    const p = parseListLine(r);
                    return p && p.kind === 'task';
                });
                if (raws.every(r => !String(r).trim())) { forceOff = false; forceOn = true; }
                else forceOn = !forceOff;
            } else if (/^h[1-6]$/.test(type)) {
                // force ON unless every non-empty line is already exactly that heading level
                const level = parseInt(type.slice(1), 10) || 1;
                forceOff = raws.every(r => {
                    if (!String(r).trim()) return true;
                    const m = String(r).match(/^(#{1,6})\s+/);
                    return m && m[1].length === level;
                });
                if (raws.every(r => !String(r).trim())) {
                    // Nothing to format — do not invent "###### Heading 6" placeholder lines
                    return;
                }
                forceOn = !forceOff;
            } else if (type === 'quote') {
                forceOff = raws.every(r => {
                    if (!String(r).trim()) return true;
                    return /^>\s+/.test(String(r));
                });
                if (raws.every(r => !String(r).trim())) { forceOff = false; forceOn = true; }
                else forceOn = !forceOff;
            }

            const fmtOpts = { forceOff, forceOn, olNum: 1 };
            const isHeading = /^h[1-6]$/.test(type);
            const isListType = (type === 'list' || type === 'ol' || type === 'ordered' || type === 'checklist');
            const virtMulti = (typeof DocumentModel !== 'undefined' && DocumentModel.virtEnabled
                && selectedModelIdx && selectedModelIdx.length > 1);
            const modelOnly = !targets.length && selectedModelIdx && selectedModelIdx.length > 0;

            /*
             * List / multi-block formats: IN-PLACE write only.
             * mutateDocumentMarkdown + loadMarkdownContent was the wipe path when
             * multi-select had already emptied data-raw — empty snapshot reloaded a blank doc.
             * Virt multi-select uses model indices (not mounted DOM ordinals).
             */
            if (isListType || targets.length > 1 || virtMulti || modelOnly
                || (selectedModelIdx && selectedModelIdx.length > 1)) {
                applyFormatInPlaceToSelection(type, forceOff, forceOn, fmtCap);
                return;
            }

            // Single-block path: refuse if we have no real text (avoids "###### Heading 6" inserts)
            if (raws.every(function (r) { return !String(r || '').trim(); })) {
                return;
            }
            // Nothing to change (Normal Text on a plain line): the caret and any selection stay
            // where they are, as in Source, and no empty step goes on the undo stack.
            if (raws.every(function (r) {
                return transformRawForFormat(r, type, { forceOff: forceOff, forceOn: forceOn, olNum: 1 }) === r;
            })) {
                return;
            }

            const preBi = formatBlockIndex(targets[0]);
            HistoryManager.beginEdit();

            // Paragraph formats (Heading, Quote, Normal Text, Callout, Lists) always act on whole
            // block(s) rather than splitting mid-paragraph on a partial selection (Ed, 2026-11-21).

            let olNum = 1;
            // A line with Shift+Enter breaks becomes one line per piece: which, and how many.
            let splitAt = -1, splitPieces = 0;
            const preFormatRaws = targets.map(function (b) { return readBlockRawSafe(b); });
            for (let i = 0; i < targets.length; i++) {
                const block = targets[i];
                // Use safe raw — getBlockRaw alone is often empty after toolbar focus steal
                const raw = readBlockRawSafe(block);
                if (!String(raw).trim()) continue;
                // Multi-line blob in one block (Shift+Enter etc.): format line(s) at caret/selection only
                if (String(raw).indexOf('\n') >= 0 && targets.length === 1
                    && (isHeading || type === 'quote')) {
                    const at = formatBlockIndex(block);
                    const lineBlocks = formatLinesInBlock(block, type, { forceOff, forceOn, olNum });
                    if (lineBlocks) {
                        splitAt = at;
                        splitPieces = String(raw).split('\n').length;
                        targets = lineBlocks;
                        break;
                    }
                }
                const isInlineWhole = (type === 'bold' || type === 'italic' || type === 'strike' || type === 'code');
                const next = transformRawForFormat(raw, type, { forceOff, forceOn, olNum, wholeLines: isInlineWhole });
                // Never write empty over non-empty, or invent placeholder-only lines
                if (!String(next || '').trim()) continue;
                if (/^#{1,6}\s+Heading\s+[1-6]\s*$/.test(String(next))
                    && String(raw).trim()
                    && !/^#{1,6}\s+Heading\s+[1-6]\s*$/.test(String(raw))) {
                    // Placeholder invented despite having real raw — re-apply with raw body
                    const body = stripBlockPrefix(raw) || String(raw).replace(/^#{1,6}\s+/, '').trim();
                    if (body) {
                        const fixed = transformRawForFormat(body, type, { forceOff: false, forceOn: true, olNum });
                        writeBlockRaw(block, fixed);
                        if ((type === 'ol' || type === 'ordered') && forceOn) olNum++;
                        continue;
                    }
                }
                if ((type === 'ol' || type === 'ordered') && forceOn) olNum++;
                writeBlockRaw(block, next);
            }
            // A numbered item made into something else: the numbers below close the gap.
            if (splitAt < 0) {
                targets.forEach(function (b, k) {
                    const a = parseListLine(preFormatRaws[k]);
                    const now = parseListLine(b.getAttribute('data-raw'));
                    if (a && a.kind === 'ol' && !(now && now.kind === 'ol' && now.indent === a.indent)) {
                        try { renumberOrderedListBelow(formatBlockIndex(b), a.indent); } catch (eNum) {}
                    }
                });
            }

            _selectedFormatBlocks = targets.slice();
            currentActiveBlock = targets[targets.length - 1];
            try {
                currentActiveBlock.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                // Place a collapsed caret at the end of the altered block, matching Callout,
                // Quote, and Lists so every paragraph format behaves the same way.
                focusBlock(currentActiveBlock);
                placeCaretBeforeTail(currentActiveBlock, 0);
                if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                _formatSelectionFrozen = false;
                _selectedFormatRaws = {};
                _inlineSelCache = null;
                snapshotFormatSelectionFromEditor();
            } catch (e) {
                try { focusBlock(currentActiveBlock, null); } catch (e2) {}
            }
            updateStats();
            updateOutline();
            HistoryManager.commitEdit();
            // The caret stays where the user put it.
            if (fmtCap && finishBlockFormatCaret(fmtCap, function (i) {
                if (splitAt < 0 || i < splitAt) return { from: i };
                if (i === splitAt) return { from: i, to: i + splitPieces - 1 };
                return { from: i + splitPieces - 1 };
            })) return;
            try {
                const postBi = formatBlockIndex(currentActiveBlock);
                const firstPostBi = targets.length ? formatBlockIndex(targets[0]) : -1;
                if (postBi >= 0 && typeof HistoryManager !== 'undefined' && typeof HistoryManager.setTopCarets === 'function') {
                    const redoCaret = { mode: 'wysiwyg', blockIndex: postBi, endOfBlock: true, exact: true };
                    if (firstPostBi >= 0 && firstPostBi !== postBi) redoCaret.anchorIndex = firstPostBi;
                    HistoryManager.setTopCarets(
                        redoCaret,
                        { mode: 'wysiwyg', blockIndex: preBi >= 0 ? preBi : postBi, endOfBlock: true, exact: true }
                    );
                }
            } catch (eHc) {}
        }

        // --- Callouts (GitHub alerts) -------------------------------------------------
        //
        // The rules (Ed approved 2026-11-21) -- what you do, what is written:
        //   plain line(s), Callout > Note    "> [!NOTE]" above, "> " on each line; a blank
        //                                    line inside the selection becomes ">" so the box
        //                                    stays whole
        //   an empty line                    "> [!NOTE]" and an empty "> " body line
        //   inside a plain quote             a blank line before the header when the line
        //                                    above is a quote line (GitHub reads [!NOTE] only
        //                                    on a quote's first line)
        //   any text right after the box     a blank line between, or GitHub pulls it into
        //                                    the box (lazy continuation)
        //   in a callout, another type       the header's type changes; a title is kept
        //   in a callout, its own type       the header goes and its lines lose "> "; a
        //                                    title after the header stays as a line
        // A code block, table, rule, picture-only line or another callout's header in the
        // selection refuses the whole command: half a box is worse than none.

        const CALLOUT_KINDS = ['note', 'tip', 'important', 'warning', 'caution'];
        const CALLOUT_HEADER_RE = /^(>\s*\[!)(NOTE|TIP|IMPORTANT|WARNING|CAUTION)(\][\s\S]*)$/i;

        /** For each line, true when it is a fence line or inside a fenced block. */
        function fenceMapOfLines(lines) {
            // A Preview block can hold a whole fenced block (several lines): that is one entry,
            // true. The rest is the one fence rule (tzFenceLineStates, 01-core.js).
            const out = new Array(lines.length);
            const single = [], at = [];
            for (let i = 0; i < lines.length; i++) {
                const s = String(lines[i] == null ? '' : lines[i]);
                if (s.indexOf('\n') >= 0) out[i] = true;
                else { single.push(s); at.push(i); }
            }
            const st = tzFenceLineStates(single);
            for (let k = 0; k < at.length; k++) out[at[k]] = st[k];
            return out;
        }

        /** The callout holding line i: { h: header index, e: last body index, kind, m }. */
        function calloutAround(lines, i, fence) {
            const L = function (k) { return String(lines[k] == null ? '' : lines[k]); };
            fence = fence || fenceMapOfLines(lines);
            for (let j = i; j >= 0; j--) {
                if (fence[j]) return null;
                const m = L(j).match(CALLOUT_HEADER_RE);
                if (m) {
                    let e = j;
                    while (e + 1 < lines.length && !fence[e + 1] && /^>/.test(L(e + 1))
                        && !CALLOUT_HEADER_RE.test(L(e + 1))) e++;
                    return { h: j, e: e, kind: m[2].toLowerCase(), m: m };
                }
                if (!/^>/.test(L(j))) return null;
            }
            return null;
        }

        /**
         * The edit Callout > <kind> makes on lines i0..i1: replace lines start..end-1 with
         * `lines`; `focus` is [first, last] of the box's lines afterwards. Null: nothing to do.
         */
        function calloutPlan(lines, i0, i1, kind) {
            kind = String(kind || '').toLowerCase();
            if (CALLOUT_KINDS.indexOf(kind) < 0) return null;
            const n = lines.length;
            if (!n) return null;
            i0 = Math.max(0, Math.min(n - 1, i0 | 0));
            i1 = Math.max(0, Math.min(n - 1, i1 | 0));
            if (i0 > i1) { const t = i0; i0 = i1; i1 = t; }
            const L = function (k) { return String(lines[k] == null ? '' : lines[k]); };
            const fence = fenceMapOfLines(lines);
            if (fence[i0]) return null;

            const box = calloutAround(lines, i0, fence);
            if (box) {
                const m = box.m;
                if (box.kind !== kind) {
                    return { start: box.h, end: box.h + 1, lines: [m[1] + kind.toUpperCase() + m[3]],
                        focus: [box.h, box.e], action: 'retype' };
                }
                const out = [];
                const title = m[3].slice(1).trim();
                if (title) out.push(title);
                for (let k = box.h + 1; k <= box.e; k++) out.push(L(k).replace(/^>[ \t]?/, ''));
                const last = out.length ? box.h + out.length - 1 : Math.max(0, box.h - 1);
                return { start: box.h, end: box.e + 1, lines: out,
                    focus: [out.length ? box.h : last, last], action: 'remove' };
            }

            let a = i0, b = i1;
            while (a < b && !L(a).trim()) a++;
            while (b > a && !L(b).trim()) b--;
            for (let k = a; k <= b; k++) {
                if (fence[k]) return null;
                if (L(k).trim() && isInlineUnmarkableRaw(L(k))) return null;
            }
            const body = [];
            if (a === b && !L(a).trim()) body.push('> ');
            else {
                for (let k = a; k <= b; k++) {
                    const r = L(k);
                    body.push(!r.trim() ? '>' : (/^>/.test(r) ? r : '> ' + r));
                }
            }
            const out = [];
            if (a > 0 && !fence[a - 1] && /^>/.test(L(a - 1))) out.push('');
            const header = a + out.length;
            out.push('> [!' + kind.toUpperCase() + ']');
            for (let k = 0; k < body.length; k++) out.push(body[k]);
            if (b + 1 < n && L(b + 1).trim()) out.push('');
            return { start: a, end: b + 1, lines: out,
                focus: [header, header + body.length], action: 'insert' };
        }

        /**
         * Where each line goes when a callout plan is applied, for finishBlockFormatCaret.
         * The box's lines keep their order; a header that goes takes the caret to the start
         * of the line now in its place (or to its title, kept as a line).
         */
        function calloutLineMap(plan) {
            const delta = plan.lines.length - (plan.end - plan.start);
            return function (i) {
                if (i < plan.start) return { from: i };
                if (i >= plan.end) return { from: i + delta };
                if (plan.action === 'retype') return { from: i };
                if (plan.action === 'insert') {
                    const lead = plan.lines.length && plan.lines[0] === '' ? 1 : 0;
                    return { from: plan.start + lead + 1 + (i - plan.start) };
                }
                // remove: plan.start was the header, the rest were its lines.
                const title = plan.lines.length > (plan.end - plan.start - 1) ? 1 : 0;
                if (i === plan.start) return title ? { from: plan.start } : { index: plan.start, gone: true };
                return { from: plan.start + title + (i - plan.start - 1) };
            };
        }

        /** Callout > <kind> on the selected lines, in Preview or Source. */
        function applyCallout(kind) {
            const fmtCap = captureFormatPoints();
            if (state.mode === 'source') {
                if (!sourceEditor) return false;
                sourceEditor.focus();
                const full = sourceEditor.value;
                const s0 = sourceEditor.selectionStart || 0;
                let s1 = sourceEditor.selectionEnd || 0;
                // A selection ending at the very start of a line does not take that line.
                if (s1 > s0 && full.charAt(s1 - 1) === '\n') s1--;
                const lines = full.split('\n');
                const lineOf = function (pos) {
                    let n = 0;
                    for (let i = 0; i < pos && i < full.length; i++) if (full.charCodeAt(i) === 10) n++;
                    return n;
                };
                const plan = calloutPlan(lines, lineOf(s0), lineOf(s1), kind);
                if (!plan) return false;
                const lineStart = function (li) {
                    let pos = 0;
                    for (let i = 0; i < li; i++) pos += lines[i].length + 1;
                    return pos;
                };
                let from = lineStart(plan.start);
                let to = lineStart(plan.end - 1) + lines[plan.end - 1].length;
                const preEnd = to;
                let text = plan.lines.join('\n');
                if (!plan.lines.length) {
                    // The lines go entirely, with one of the line breaks around them.
                    if (to < full.length) to++;
                    else if (from > 0) from--;
                    text = '';
                }
                HistoryManager.beginEdit();
                sourceEditor.setRangeText(text, from, to, 'end');
                let postCaretPos = from + text.length;
                try {
                    const after = sourceEditor.value.split('\n');
                    const fl = Math.min(plan.focus[1], after.length - 1);
                    let p = 0;
                    for (let i = 0; i < fl; i++) p += after[i].length + 1;
                    p += after[fl].length;
                    sourceEditor.setSelectionRange(p, p);
                    postCaretPos = p;
                } catch (eSel) {}
                resizeSourceEditor();
                updateStats();
                HistoryManager.commitEdit();
                if (finishBlockFormatCaret(fmtCap, calloutLineMap(plan))) {
                    if (typeof _sourceFormatSel !== 'undefined') _sourceFormatSel = null;
                    return true;
                }
                if (typeof HistoryManager.setTopCarets === 'function') {
                    HistoryManager.setTopCarets(
                        { mode: 'source', start: postCaretPos, end: postCaretPos, endOfBlock: true, exact: true },
                        { mode: 'source', start: preEnd, end: preEnd, endOfBlock: true, exact: true }
                    );
                }
                if (typeof _sourceFormatSel !== 'undefined') _sourceFormatSel = null;
                if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                return true;
            }

            if (!editor) return false;
            let preLines = trustedFormatDocLines();
            // An empty document has no "last good" text to protect, and a callout is a fine
            // first thing to write in it.
            if (!preLines && typeof DocumentModel !== 'undefined' && DocumentModel.blocks
                && !DocumentModel.blocks.some(function (b) { return String(b && b.raw || '').trim(); })) {
                preLines = DocumentModel.blocks.length
                    ? DocumentModel.blocks.map(function () { return ''; }) : [''];
            }
            if (!preLines) return false;
            let idx = getSelectedBlockIndices().filter(function (n) { return n >= 0 && n < preLines.length; });
            if (!idx.length) return false;
            idx.sort(function (x, y) { return x - y; });
            const plan = calloutPlan(preLines, idx[0], idx[idx.length - 1], kind);
            if (!plan) return false;
            const postLines = preLines.slice(0, plan.start)
                .concat(plan.lines.map(function (x) { return coerceBlockRaw(x); }))
                .concat(preLines.slice(plan.end));
            const focusIndices = {};
            for (let k = plan.focus[0]; k <= plan.focus[1]; k++) {
                if (k >= 0 && k < postLines.length) focusIndices[k] = true;
            }
            if (!Object.keys(focusIndices).length) focusIndices[Math.min(plan.start, postLines.length - 1)] = true;
            if (!reloadAfterFormatEdit(preLines, postLines, focusIndices, 0)) return false;
            // The caret stays where the user put it.
            if (finishBlockFormatCaret(fmtCap, calloutLineMap(plan))) return true;
            try {
                const el = mountedBlockAtFormatIndex(plan.focus[1]);
                if (el) {
                    focusBlock(el);
                    placeCaretBeforeTail(el, 0);
                    currentActiveBlock = el;
                    if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                }
                const postBi = el ? formatBlockIndex(el) : Math.max(0, Math.min(postLines.length - 1, plan.focus[1]));
                if (postBi >= 0 && typeof HistoryManager !== 'undefined' && typeof HistoryManager.setTopCarets === 'function') {
                    const redoCaret = { mode: 'wysiwyg', blockIndex: postBi, endOfBlock: true, exact: true };
                    const redoAnchor = plan.focus[0] != null
                        ? Math.max(0, Math.min(postLines.length - 1, plan.focus[0]))
                        : postBi;
                    if (redoAnchor !== postBi) redoCaret.anchorIndex = redoAnchor;
                    const undoEnd = idx[idx.length - 1];
                    const undoCaret = { mode: 'wysiwyg', blockIndex: undoEnd, endOfBlock: true, exact: true };
                    if (idx.length && idx[0] !== undoEnd) undoCaret.anchorIndex = idx[0];
                    HistoryManager.setTopCarets(redoCaret, undoCaret);
                }
                _formatSelectionFrozen = false;
                _selectedFormatRaws = {};
                _inlineSelCache = null;
                snapshotFormatSelectionFromEditor();
            } catch (eF) {}
            return true;
        }

        /**
         * What the line at the caret is, for the ticks on the right-click menu:
         * { block: 'para'|'h1'..'h6'|'quote'|'list'|'ol'|'checklist', callout: kind|null }.
         */
        function formatStateAtCaret() {
            const st = { block: 'para', callout: null };
            try {
                let lines, i;
                if (state.mode === 'source') {
                    if (!sourceEditor) return st;
                    const full = sourceEditor.value;
                    const pos = sourceEditor.selectionStart || 0;
                    lines = full.split('\n');
                    i = 0;
                    for (let k = 0; k < pos && k < full.length; k++) if (full.charCodeAt(k) === 10) i++;
                } else {
                    const idx = getSelectedBlockIndices();
                    if (!idx.length || typeof DocumentModel === 'undefined' || !DocumentModel.blocks) return st;
                    i = Math.min.apply(null, idx);
                    // Only the quote run around the caret is read, not the whole document.
                    const raw = function (k) {
                        const el = mountedBlockAtFormatIndex(k);
                        if (el) return readBlockRawSafe(el);
                        const b = DocumentModel.blocks[k];
                        return b ? coerceBlockRaw(b.raw || '') : '';
                    };
                    let lo = i;
                    while (lo > 0 && /^>/.test(raw(lo))) lo--;
                    lines = [];
                    for (let k = lo; k <= i; k++) lines.push(raw(k));
                    i = i - lo;
                }
                const r = String(lines[i] == null ? '' : lines[i]);
                const hm = r.match(/^(#{1,6})\s+/);
                const li = parseListLine(r);
                if (hm) st.block = 'h' + hm[1].length;
                else if (li) st.block = li.kind === 'ul' ? 'list' : li.kind === 'ol' ? 'ol' : li.kind === 'task' ? 'checklist' : 'para';
                else if (/^>/.test(r)) st.block = 'quote';
                const box = calloutAround(lines, i);
                if (box) st.callout = box.kind;
            } catch (e) {}
            return st;
        }

        /**
         * Right-click in an editable document opens TypoZen's menu (ShowFormatMenuAtCursor in
         * the host) instead of the browser's: Cut, Copy, Paste, Select All, and in Markdown
         * or text the formatting -- its one home (Ed, 2026-11-21: no Format menu, no format
         * buttons). A code file gets the clipboard items only ("md": false). Books, PDFs,
         * Reader and the native tabs keep the menu they had.
         */
        function formatMenuOwnsRightClick(target) {
            if (window.tzPdfActive || window.tzPdfEditing) return false;
            if (typeof DocumentModel !== 'undefined' && DocumentModel.kind === 'epub') return false;
            if (!target || !target.closest || !editor) return false;
            // A picture keeps the browser's own menu -- Save image as, Copy image, Copy image
            // link, More tools (Ed, 2026-11-21): none of the text commands apply to it.
            if (target.closest('img, picture')) return false;
            if (state.mode === 'source') return typeof isSourceNode === 'function' && isSourceNode(target);
            return editor.isContentEditable && editor.contains(target);
        }
        window.tzFormatMenuOwnsRightClick = formatMenuOwnsRightClick;

        // A right-click is a right mousedown just before the contextmenu event; anything
        // else (the Menu key, Shift+F10) opens the menu at the caret, not at the pointer.
        let _rightDownAt = 0;
        document.addEventListener('mousedown', function (e) { if (e.button === 2) _rightDownAt = Date.now(); }, true);

        /** The caret (or the end of the selection), in device pixels of the view. */
        function caretPointForMenu() {
            try {
                const sel = window.getSelection();
                if (!sel || !sel.rangeCount) return null;
                const r = sel.getRangeAt(0).cloneRange();
                r.collapse(false);
                let rect = r.getClientRects()[0] || r.getBoundingClientRect();
                if ((!rect || (!rect.width && !rect.height && !rect.left && !rect.top)) && sel.focusNode) {
                    const el = sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentElement;
                    if (el) rect = el.getBoundingClientRect();
                }
                if (!rect) return null;
                const dpr = window.devicePixelRatio || 1;
                return [Math.round(rect.left * dpr), Math.round(rect.bottom * dpr)];
            } catch (e) { return null; }
        }

        document.addEventListener('contextmenu', function (e) {
            if (!formatMenuOwnsRightClick(e.target)) return;
            e.preventDefault();
            // The menu takes focus from the page, so the selection and caret memory are
            // captured now while the editor still owns them.
            try { if (typeof rememberEditorCaret === 'function') rememberEditorCaret(); } catch (eRm) {}
            try {
                if (state.mode !== 'source') {
                    _formatSelectionFrozen = false;
                    snapshotFormatSelectionFromEditor();
                }
            } catch (eSnap) {}
            try { if (typeof hideSelPop === 'function') hideSelPop(); } catch (eH) {}
            const md = takesMarkdownFormatting();
            const st = md ? formatStateAtCaret() : {};
            st.md = md;
            if (Date.now() - _rightDownAt > 1000) {
                const at = caretPointForMenu();
                if (at) st.at = at;
            }
            postMsg('format_menu:' + JSON.stringify(st));
        });

        /** Plain offsets for the current (or cached) selection inside a block. */
        function resolveBlockPlainOffsets(block) {
            if (!block) return null;
            let off = getPlainOffsetsInBlock(block);
            if (off && off.start !== off.end) return off;
            if (_inlineSelCache && _inlineSelCache.block === block
                && _inlineSelCache.start !== _inlineSelCache.end) {
                return {
                    start: _inlineSelCache.start,
                    end: _inlineSelCache.end,
                    text: _inlineSelCache.text
                };
            }
            // Collapsed caret → still useful for multi-line "current line"
            if (off) return off;
            const sel = window.getSelection();
            if (sel && sel.rangeCount && sel.isCollapsed
                && block.contains(sel.anchorNode)) {
                try {
                    const range = sel.getRangeAt(0);
                    const pre = document.createRange();
                    pre.selectNodeContents(block);
                    pre.setEnd(range.startContainer, range.startOffset);
                    const pos = pre.toString().length;
                    return { start: pos, end: pos, text: '' };
                } catch (e) {}
            }
            return null;
        }

        /**
         * Block contains hard newlines (Shift+Enter, etc.): apply format only to
         * the line(s) intersecting the selection/caret, then split into real blocks.
         */
        function formatLinesInBlock(block, type, opts) {
            const raw = String(
                (typeof readBlockRawSafe === 'function' ? readBlockRawSafe(block) : getBlockRaw(block)) || ''
            );
            if (raw.indexOf('\n') < 0) return null;

            const lines = raw.split('\n');
            const off = resolveBlockPlainOffsets(block);

            // Map plain offsets → line index range (block text uses \n as one plain char)
            let lineStart = 0;
            let lineEnd = lines.length - 1;
            if (off) {
                const p0 = Math.min(off.start, off.end);
                const p1 = Math.max(off.start, off.end);
                let pos = 0;
                let foundS = false;
                lineStart = 0;
                lineEnd = lines.length - 1;
                for (let i = 0; i < lines.length; i++) {
                    const a = pos;
                    const b = pos + lines[i].length;
                    if (!foundS && p0 <= b) {
                        lineStart = i;
                        foundS = true;
                    }
                    if (foundS) {
                        // caret: only this line; range: last line that starts before p1
                        if (off.start === off.end) {
                            lineEnd = i;
                            break;
                        }
                        if (p1 > a) lineEnd = i;
                        if (p1 <= b) break;
                    }
                    pos = b + 1; // + newline
                }
                if (!foundS) {
                    lineStart = 0;
                    lineEnd = lines.length - 1;
                }
            }

            opts = opts || {};
            let olNum = opts.olNum != null ? opts.olNum : 1;
            const out = lines.map((line, i) => {
                if (i < lineStart || i > lineEnd) return line;
                if (!line.trim() && lineStart !== lineEnd) return line;
                const next = transformRawForFormat(line, type, {
                    forceOff: opts.forceOff,
                    forceOn: opts.forceOn,
                    olNum: olNum
                });
                if ((type === 'ol' || type === 'ordered') && opts.forceOn && line.trim()) olNum++;
                return next;
            });

            const blocks = replaceBlockWithPieces(block, out);
            const formatted = blocks.slice(lineStart, lineEnd + 1);
            const activeList = formatted.length ? formatted : blocks;
            // Focus the last formatted non-empty line (matching multi-block format).
            let picked = null;
            for (let i = activeList.length - 1; i >= 0; i--) {
                const rawIdx = formatted.length ? (lineStart + i) : i;
                if (String(out[rawIdx] || '').trim()) {
                    picked = activeList[i];
                    break;
                }
            }
            if (picked || activeList.length) {
                currentActiveBlock = picked || activeList[activeList.length - 1];
            }
            return activeList;
        }

        /**
         * Replace one .block with sequential blocks for each piece string.
         * If any piece is a list line, rebuild via markdown (safe). Otherwise
         * in-place createBlock is OK for headings/paragraphs.
         */
        function replaceBlockWithPieces(block, pieces) {
            if (!pieces || !pieces.length) pieces = [''];
            const anyList = pieces.some(function (p) { return isListLine(p); });
            if (anyList && editor) {
                // A model index, because that is what the mutator is indexed by now. This
                // was allBlocks.indexOf(block) -- the position among mounted blocks -- which
                // is the same number only while the window starts at block 0.
                const idx = (typeof DocumentModel !== 'undefined')
                    ? DocumentModel.modelIndexOfEl(block) : -1;
                if (idx >= 0) {
                    const focusIndices = {};
                    focusIndices[idx] = true;
                    mutateDocumentMarkdown(function (raw, index) {
                        if (index === idx) return pieces.slice();
                        return raw;
                    }, { focusIndices: focusIndices });
                    // One block expanded to pieces.length lines at the same model index.
                    // Resolved back through the DOM, since the reload remounts and the
                    // mounted window need not start where it did.
                    const out = [];
                    for (let k = 0; k < pieces.length; k++) {
                        const el = editor.querySelector('.block[data-model-index="' + (idx + k) + '"]');
                        if (el) out.push(el);
                    }
                    if (out.length) return out;
                    const newBlocks = Array.prototype.slice.call(editor.querySelectorAll('.block'));
                    return newBlocks.slice(0, pieces.length);
                }
            }
            writeBlockRaw(block, pieces[0]);
            const result = [block];
            let prev = block;
            for (let i = 1; i < pieces.length; i++) {
                const nb = createBlock(pieces[i], prev);
                result.push(nb);
                prev = nb;
            }
            return result;
        }

        const HistoryManager = {
            undoStack: [],
            redoStack: [],
            // Soft caps: small docs keep deep undo; large docs get fewer steps and a hard
            // byte budget so multi‑MB files cannot pin hundreds of MB of full snapshots.
            maxSize: 100,
            maxBytes: 24 * 1024 * 1024,      // ~24 MB undo+redo combined (UTF-16 code units ≈ chars)
            largeDocChars: 500 * 1024,      // ≥500 KB content → fewer steps
            hugeDocChars: 2 * 1024 * 1024,  // ≥2 MB → shallow history
            isRestoring: false,
            timer: null,
            // No time-based coalesce: JS is single-threaded so host+page double-fire is
            // sequential after stack already changed — coalescing by time blocked the next
            // intentional Ctrl+Z ("worked once then stopped"). Host skips inject when
            // WebView focused; menu uses short SendHistoryCmd debounce only.
            _lastNavAt: 0,
            // Typing over a selection across lines records "selection replaced by the first
            // letter" as one step; the rest of the word belongs in that step too, as when
            // typing over a selection on one line. Set by that handler (04b-format), used
            // once by the next typing snapshot or Undo, cleared by any other edit.
            _extendTop: false,

            /** Approximate document character count from a stacked state string. */
            _docCharsFromState(stateStr) {
                try {
                    const c = this._contentOf(stateStr);
                    return c ? c.length : 0;
                } catch (e) {
                    return stateStr ? stateStr.length : 0;
                }
            },

            /**
             * Step cap by document size. Small notes keep ~100; large files keep less
             * so each full-document snapshot does not multiply into huge RAM use.
             */
            _effectiveMaxSize(docChars) {
                if (docChars >= this.hugeDocChars) return 12;
                if (docChars >= this.largeDocChars) return 24;
                if (docChars >= 16000) return 48; // plain/Source open threshold class
                return this.maxSize;
            },

            _stackBytes() {
                let n = 0;
                for (let i = 0; i < this.undoStack.length; i++) {
                    if (this.undoStack[i]) n += this.undoStack[i].length;
                }
                for (let i = 0; i < this.redoStack.length; i++) {
                    if (this.redoStack[i]) n += this.redoStack[i].length;
                }
                return n;
            },

            /**
             * Enforce step count + total byte budget. Always keep at least one undo frame
             * when possible so the first Ctrl+Z after load still has a baseline.
             */
            _trimStacks() {
                let docChars = 0;
                if (this.undoStack.length) {
                    docChars = this._docCharsFromState(
                        this.undoStack[this.undoStack.length - 1]
                    );
                } else if (this.redoStack.length) {
                    docChars = this._docCharsFromState(this.redoStack[this.redoStack.length - 1]);
                }
                const maxN = this._effectiveMaxSize(docChars);
                while (this.undoStack.length > maxN) this.undoStack.shift();
                while (this.redoStack.length > maxN) this.redoStack.shift();

                // Drop oldest undo first (keep recent history), then redo.
                while (this._stackBytes() > this.maxBytes && this.undoStack.length > 1) {
                    this.undoStack.shift();
                }
                while (this._stackBytes() > this.maxBytes && this.redoStack.length > 0) {
                    this.redoStack.shift();
                }
            },

            /**
             * Block index + plain offset (or source selection) so undo does not jump to top.
             * blockIndex is a **model** index when data-model-index is stamped (virt-safe).
             * Mounted-DOM ordinals break under virt (window starts mid-document).
             */
            _captureCaret() {
                try {
                    if (state.mode === 'source' && sourceEditor) {
                        return {
                            mode: 'source',
                            start: sourceEditor.selectionStart | 0,
                            end: sourceEditor.selectionEnd | 0
                        };
                    }
                    if (!editor) return null;
                    const blocks = editor.querySelectorAll('.block');
                    if (!blocks.length) return { mode: 'wysiwyg', blockIndex: 0, offset: 0 };
                    let block = null;
                    const sel = window.getSelection();
                    if (sel && sel.anchorNode && editor.contains(sel.anchorNode)) {
                        block = getAncestorBlock(sel.anchorNode);
                    }
                    if (!block && currentActiveBlock && editor.contains(currentActiveBlock)) {
                        block = currentActiveBlock;
                    }
                    if (!block) block = blocks[0];
                    let idx = -1;
                    try {
                        if (typeof formatBlockIndex === 'function') {
                            idx = formatBlockIndex(block);
                        } else if (typeof DocumentModel !== 'undefined') {
                            idx = DocumentModel.modelIndexOfEl(block);
                        }
                    } catch (eMi) { idx = -1; }
                    if (idx < 0) idx = Array.prototype.indexOf.call(blocks, block);
                    if (idx < 0) idx = 0;
                    let offset = 0;
                    try {
                        if (typeof getPlainOffsetsInBlock === 'function') {
                            const off = getPlainOffsetsInBlock(block);
                            if (off && off.start != null) offset = off.start | 0;
                        }
                    } catch (e) {}
                    return { mode: 'wysiwyg', blockIndex: idx, offset: offset };
                } catch (e) {
                    return null;
                }
            },

            _convertCaretForMode(caret, content, targetMode) {
                if (!caret) return null;
                const md = String(content == null ? '' : content);
                const mapLineBody = function (lineRaw) {
                    const sp = (typeof splitInlineFormatPrefix === 'function')
                        ? splitInlineFormatPrefix(lineRaw)
                        : { prefix: '', body: lineRaw };
                    let body = sp.body;
                    if (sp.prefix && /^#/.test(sp.prefix)) {
                        const cm = body.match(/\s+#+\s*$/);
                        if (cm) body = body.slice(0, body.length - cm[0].length);
                    }
                    const p2r = (typeof plainRangeToRawOffsets === 'function'
                        ? (plainRangeToRawOffsets(body, 0, 0).plainToRaw || [])
                        : []);
                    return { prefixLen: sp.prefix.length, bodyLen: body.length, p2r: p2r };
                };
                if (targetMode === 'source' && caret.mode !== 'source') {
                    if (!caret.exact) return caret;
                    const blocks = (typeof DocumentModel !== 'undefined' && DocumentModel.blocks)
                        ? DocumentModel.blocks : [];
                    const previewPointToSourceOff = function (rawBi, plainOff, isEndOfBlock) {
                        let bi = rawBi | 0;
                        if (bi < 0) bi = 0;
                        if (blocks.length && bi >= blocks.length) bi = blocks.length - 1;
                        const startLine1 = (typeof modelBlockStartLine === 'function')
                            ? modelBlockStartLine(bi) : (bi + 1);
                        const bl = (blocks[bi] && typeof linesInBlockRaw === 'function')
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
                            if (pt.text != null && blocks[pt.index] && typeof plainAndMarksFromMarkdown === 'function' && typeof formatCaretMapOffset === 'function') {
                                const sp0 = (typeof splitInlineFormatPrefix === 'function') ? splitInlineFormatPrefix(blocks[pt.index].raw) : { prefix: '', body: blocks[pt.index].raw };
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
                        const line1 = (typeof lineFromMarkdownOffset === 'function')
                            ? lineFromMarkdownOffset(md, pos) : 1;
                        const loc = (typeof modelLocationFromDocumentLine === 'function')
                            ? modelLocationFromDocumentLine(line1) : { blockIndex: 0, within: 0 };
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
                        if (typeof plainAndMarksFromMarkdown === 'function') {
                            const sp = (typeof splitInlineFormatPrefix === 'function') ? splitInlineFormatPrefix(lineRaw) : { prefix: '', body: lineRaw };
                            let b = sp.body;
                            if (sp.prefix && /^#/.test(sp.prefix)) b = b.replace(/\s+#+\s*$/, '');
                            pt.text = plainAndMarksFromMarkdown(b).plain;
                        }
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
                try {
                    if (!caret) return;
                    if (state.mode === 'source' && caret.mode === 'source' && sourceEditor) {
                        const n = sourceEditor.value.length;
                        let s = caret.start | 0;
                        let e = caret.end != null ? (caret.end | 0) : s;
                        if (s < 0) s = 0;
                        if (e < 0) e = 0;
                        if (s > n) s = n;
                        if (e > n) e = n;
                        sourceEditor.focus();
                        sourceEditor.setSelectionRange(s, e, caret.dir === 'backward' ? 'backward' : 'forward');
                        try { sourceEditor.reveal(e); } catch (eR) {}   // undone off screen: show it, as Preview does
                        if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                        if (typeof resizeSourceEditor === 'function') {
                            try { resizeSourceEditor(); } catch (e2) {}
                        }
                        return;
                    }
                    if (!editor) return;
                    let idx = caret.blockIndex | 0;
                    if (idx < 0) idx = 0;
                    let anchorIdx = caret.anchorIndex != null ? (caret.anchorIndex | 0) : idx;
                    if (anchorIdx < 0) anchorIdx = 0;
                    const off = caret.offset != null ? (caret.offset | 0) : 0;

                    // Model-aware path: mount target under virt, then focus.
                    let block = null;
                    let anchorEl = null;
                    const modelN = (typeof DocumentModel !== 'undefined' && DocumentModel.blocks)
                        ? DocumentModel.blocks.length : 0;
                    if (modelN > 0) {
                        if (idx >= modelN) idx = modelN - 1;
                        if (anchorIdx >= modelN) anchorIdx = modelN - 1;
                        try {
                            if (typeof ensureModelBlockVisible === 'function') {
                                const targetPad = keepTop != null ? keepTop : 48;
                                if (anchorIdx !== idx) {
                                    anchorEl = ensureModelBlockVisible(anchorIdx, { topPad: targetPad });
                                    if (typeof mountedBlockAtFormatIndex === 'function') {
                                        try { block = mountedBlockAtFormatIndex(idx); } catch (eM) {}
                                    }
                                    if (!block) {
                                        block = editor.querySelector('.block[data-model-index="' + idx + '"]');
                                    }
                                    if (block && keepTop == null && mainContainer
                                        && block.getBoundingClientRect().bottom > mainContainer.getBoundingClientRect().bottom) {
                                        block = null;
                                    }
                                }
                                if (!block) {
                                    // keepTop: the paragraph's height on screen before the
                                    // reload (restore); 48 px only when it was not on screen.
                                    block = ensureModelBlockVisible(idx, { topPad: (keepTop != null && anchorIdx === idx) ? keepTop : 48 });
                                }
                            }
                        } catch (eVis) {}
                        if (!block && typeof mountedBlockAtFormatIndex === 'function') {
                            try { block = mountedBlockAtFormatIndex(idx); } catch (eM) {}
                        }
                        if (!block) {
                            block = editor.querySelector('.block[data-model-index="' + idx + '"]');
                        }
                    }
                    // Fallback: full mount / legacy snapshots without model indices
                    if (!block) {
                        const blocks = editor.querySelectorAll('.block');
                        if (!blocks.length) return;
                        if (idx >= blocks.length) idx = blocks.length - 1;
                        if (anchorIdx >= blocks.length) anchorIdx = blocks.length - 1;
                        block = blocks[idx];
                        if (anchorIdx !== idx && !anchorEl) anchorEl = blocks[anchorIdx];
                    }
                    if (!block) return;
                    currentActiveBlock = block;
                    const targetOff = caret.endOfBlock ? (block.textContent || '').length : off;
                    try {
                        focusBlock(block, targetOff);
                        if (typeof rememberEditorCaret === 'function') rememberEditorCaret();
                    } catch (e3) {
                        focusEditorNoScroll();
                    }
                    // A block format's undo or redo: the caret or selection exactly as it was.
                    if (caret.pts && caret.pts.a && caret.pts.f) {
                        try { placePreviewFormatPoints(caret.pts.a, caret.pts.f); } catch (ePts) {}
                    }
                    try {
                        // Prefer main-container geometry under virt; scrollIntoView as backup
                        if (!(typeof DocumentModel !== 'undefined' && DocumentModel.virtEnabled)) {
                            block.scrollIntoView({ block: 'nearest', behavior: 'auto' });
                        }
                    } catch (e5) {}
                    // Exactly where it was: ensureModelBlockVisible lands within ~20 px of the
                    // padding it is given (height estimates); close the gap in one step.
                    try {
                        if (keepTop != null && mainContainer) {
                            let keepEl = (anchorEl && editor.contains(anchorEl)) ? anchorEl : null;
                            if (!keepEl && anchorIdx !== idx) {
                                if (typeof mountedBlockAtFormatIndex === 'function') {
                                    try { keepEl = mountedBlockAtFormatIndex(anchorIdx); } catch (eM) {}
                                }
                                if (!keepEl) {
                                    keepEl = editor.querySelector('.block[data-model-index="' + anchorIdx + '"]');
                                }
                            }
                            if (!keepEl && anchorIdx === idx && editor.contains(block)) keepEl = block;
                            if (keepEl && editor.contains(keepEl)) {
                                const d = Math.round(keepEl.getBoundingClientRect().top
                                    - mainContainer.getBoundingClientRect().top) - keepTop;
                                if (Math.abs(d) > 1) mainContainer.scrollTop += d;
                            }
                        }
                    } catch (e6) {}
                    // Pages: land on the page holding the edit through the page map, so the
                    // page numbers follow. If it was on screen, that is the page already there.
                    try {
                        if (isPaginatedLayout() && editor.contains(block)) {
                            const lp = twoColPageOfElement(block);
                            if (lp != null) PageMap.gotoLocal(lp);
                        }
                    } catch (e7) {}
                } catch (e) {}
            },

            _stateFromContent(content, caret, undoCaret) {
                const c = caret !== undefined ? caret : this._captureCaret();
                const obj = {
                    content: content == null ? '' : String(content),
                    mode: state.mode || 'wysiwyg',
                    caret: c
                };
                if (undoCaret) obj.undoCaret = undoCaret;
                return JSON.stringify(obj);
            },

            _capture() {
                // Pure read — expandAllFragmentedBlocks on a multi‑thousand-line doc
                // freezes the UI (and was the bulk-delete "crash").
                return this._stateFromContent(getMarkdownContent(false));
            },

            _contentOf(stateStr) {
                try {
                    const o = JSON.parse(stateStr);
                    return o && o.content != null ? String(o.content) : '';
                } catch (e) {
                    return '';
                }
            },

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

            _caretOf(stateStr) {
                try {
                    const o = JSON.parse(stateStr);
                    return o && o.caret ? o.caret : null;
                } catch (e) {
                    return null;
                }
            },

            _undoCaretOf(stateStr) {
                try {
                    const o = JSON.parse(stateStr);
                    return o && (o.undoCaret || o.caret) ? (o.undoCaret || o.caret) : null;
                } catch (e) {
                    return null;
                }
            },

            _push(stateStr, clearRedo) {
                if (!stateStr) return;
                if (this.undoStack.length === 0 || this.undoStack[this.undoStack.length - 1] !== stateStr) {
                    this.undoStack.push(stateStr);
                    if (clearRedo) this.redoStack = [];
                    this._trimStacks();
                }
            },

            /** Stamp explicit redo/undo carets on the most recent history frame (formatting edits). */
            setTopCarets(redoCaret, undoCaret) {
                if (this.isRestoring || !this.undoStack.length) return;
                try {
                    const idx = this.undoStack.length - 1;
                    const o = JSON.parse(this.undoStack[idx]);
                    if (!o || typeof o !== 'object') return;
                    if (redoCaret) o.caret = redoCaret;
                    if (undoCaret) o.undoCaret = undoCaret;
                    this.undoStack[idx] = JSON.stringify(o);
                } catch (e) {}
            },

            _flushTimer() {
                if (this.timer) {
                    clearTimeout(this.timer);
                    this.timer = null;
                }
            },

            /**
             * List/reload edits: push pre then post from known strings (not DOM re-read).
             * One undo step returns to preContent exactly.
             */
            recordEditPair(preContent, postContent) {
                if (this.isRestoring) return;
                this._extendTop = false;
                this._flushTimer();
                // DOM still has pre content here — capture caret before reload
                const caret = this._captureCaret();
                const pre = this._stateFromContent(preContent, caret);
                const post = this._stateFromContent(postContent, caret);
                // Do not record a no-op (compare content only; caret may differ). But typing still
                // waiting for its timer, cancelled just above, is recorded: Shift+Tab on a list
                // item that is not indented joined it to the edit before it, and one Ctrl+Z took both.
                if (String(preContent || '') === String(postContent || '')) {
                    const last = this.undoStack.length ? this._contentOf(this.undoStack[this.undoStack.length - 1]) : '';
                    if (String(preContent || '').trim() && !this._sameContent(preContent, last)) this._push(pre, true);
                    return;
                }
                // Never put an empty pre on the stack if we still have a non-empty top
                // (empty pre was the "undo wiped the doc" failure mode).
                const preEmpty = !String(preContent || '').trim();
                const top = this.undoStack.length ? this.undoStack[this.undoStack.length - 1] : null;
                const topContent = top ? this._contentOf(top) : '';
                if (preEmpty && String(topContent).trim()) {
                    // Keep existing top as pre; only push post
                    this._push(post, true);
                    return;
                }
                // If top already is pre content, do not push a duplicate pre frame
                // (caret-only differences used to burn an extra Ctrl+Z). Refresh caret.
                if (String(preContent || '') !== String(topContent || '')) {
                    this._push(pre, false);
                } else if (this.undoStack.length) {
                    this.undoStack[this.undoStack.length - 1] = pre;
                }
                this._push(post, true);
            },

            clear() {
                this.undoStack = [];
                this.redoStack = [];
                this._extendTop = false;
                this._flushTimer();
            },

            /** Seed baseline so first Ctrl+Z has a previous state after load. */
            resetToCurrent() {
                this.clear();
                this.undoStack.push(this._capture());
                this._trimStacks();
            },

            /**
             * Call BEFORE mutating content (bold, paste, etc.).
             * Do NOT pair with mutateDocumentMarkdown (that uses recordEditPair).
             */
            beginEdit() {
                if (this.isRestoring) return;
                this._extendTop = false;
                this._flushTimer();
                const cap = this._capture();
                const capContent = this._contentOf(cap);
                // Refuse empty snapshot when stack already has real content, and avoid
                // pushing a caret-only duplicate when top already has the same content.
                if (this.undoStack.length) {
                    const topContent = this._contentOf(this.undoStack[this.undoStack.length - 1]);
                    if (!String(capContent).trim() && String(topContent).trim()) return;
                    if (this._sameContent(capContent, topContent)) {
                        this.undoStack[this.undoStack.length - 1] = cap;
                        return;
                    }
                }
                this._push(cap, false);
            },

            /**
             * Call AFTER mutating content. Pushes the new document state and
             * clears redo (a new edit branch).
             */
            commitEdit() {
                if (this.isRestoring) return;
                this._extendTop = false;
                this._flushTimer();
                const after = this._capture();
                const afterContent = this._contentOf(after);
                if (!String(afterContent).trim() && this.undoStack.length) {
                    const topContent = this._contentOf(this.undoStack[this.undoStack.length - 1]);
                    if (String(topContent).trim()) {
                        const retry = this._capture();
                        if (String(this._contentOf(retry)).trim()) {
                            this._push(retry, true);
                            return;
                        }
                        // Do not push empty over real content
                        return;
                    }
                }
                this._push(after, true);
            },

            /**
             * Typing / continuous edits: debounced commit of current state.
             * immediate=true is an alias for commitEdit() (post-mutation).
             */
            snapshot(immediate = false) {
                if (this.isRestoring) return;
                if (immediate) {
                    this.commitEdit();
                    return;
                }
                this._flushTimer();
                this.timer = setTimeout(() => {
                    this.timer = null;
                    if (this.isRestoring) return;
                    const cap = this._capture();
                    const capContent = this._contentOf(cap);
                    if (!String(capContent).trim() && this.undoStack.length) {
                        const topContent = this._contentOf(this.undoStack[this.undoStack.length - 1]);
                        if (String(topContent).trim()) return;
                    }
                    // Only real content changes — caret-only frames made later Ctrl+Z no-ops
                    // and clearRedo wiped the redo stack after a successful undo.
                    const topContent = this.undoStack.length
                        ? this._contentOf(this.undoStack[this.undoStack.length - 1])
                        : '';
                    if (this._sameContent(capContent, topContent)) return;
                    if (this._extendTop && this.undoStack.length > 1) {
                        this._extendTop = false;
                        this.undoStack[this.undoStack.length - 1] = cap;
                        return;
                    }
                    this._push(cap, true);
                }, 350);
            },

            canUndo() { return this.undoStack.length > 1; },
            canRedo() { return this.redoStack.length > 0; },

            undo() {
                this._flushTimer();
                // Save unsaved typing only if content truly differs from stack top.
                if (!this.isRestoring) {
                    const live = this._capture();
                    const liveContent = this._contentOf(live);
                    const topContent = this.undoStack.length
                        ? this._contentOf(this.undoStack[this.undoStack.length - 1])
                        : '';
                    if (!this._sameContent(liveContent, topContent)) {
                        if (this._extendTop && this.undoStack.length > 1 && String(liveContent).trim()) {
                            this.undoStack[this.undoStack.length - 1] = live;
                        } else if (String(liveContent).trim() || !this.undoStack.length) {
                            this._push(live, false);
                        }
                    }
                }
                this._extendTop = false;

                if (this.undoStack.length <= 1) return;
                this.isRestoring = true;
                try {
                    const current = this.undoStack.pop();
                    this.redoStack.push(current);
                    const currentHad = String(this._contentOf(current)).trim();
                    while (this.undoStack.length > 0) {
                        const prevStr = this.undoStack[this.undoStack.length - 1];
                        const prevContent = this._contentOf(prevStr);
                        // Drop empty frames only (not content-identical non-empty — that
                        // collapsed history so a second Ctrl+Z had nothing left).
                        //
                        // Never the LAST one, though. On a new document the initial state
                        // is legitimately empty, and this rule ate it: type 1 2 3 4 5 and
                        // undo, and you walked back 1234, 123, 12, 1 -- and then the "1"
                        // stayed, because the empty base frame was popped and discarded
                        // instead of restored. The first thing you typed could never be
                        // undone. An empty frame at the bottom of the stack is the blank
                        // page you started from; only an empty frame with older history
                        // behind it is the spurious kind this is here to skip.
                        if (!String(prevContent).trim() && currentHad
                            && this.undoStack.length > 1) {
                            this.undoStack.pop();
                            continue;
                        }
                        // Put the cursor where the change was, not where it happened to be
                        // when the older state was captured. The restored state's own caret
                        // is, for the base state, wherever the file opened -- so undoing an
                        // edit on line 128 sent the cursor, and the view with it, to line 11.
                        // The caret stored with the state being undone is the edit site,
                        // which is the natural anchor for an undo.
                        let _editCaret = null;
                        try { _editCaret = this._undoCaretOf(current); } catch (eC) {}
                        this.restore(prevStr, _editCaret, 'undo');

                        // Resync top to live serialize so the next Ctrl+Z is not a no-op
                        try {
                            const actual = getMarkdownContent();
                            const top = this.undoStack[this.undoStack.length - 1];
                            if (top && !this._sameContent(actual, this._contentOf(top))) {
                                let oTop = null;
                                try { oTop = JSON.parse(top); } catch (eJp) {}
                                this.undoStack[this.undoStack.length - 1] =
                                    this._stateFromContent(actual, oTop && oTop.caret, oTop && oTop.undoCaret);
                            }
                        } catch (e) {}
                        this._trimStacks();
                        return;
                    }
                    // Nothing non-empty left — restore current back
                    this.undoStack.push(current);
                    this.redoStack.pop();
                } finally {
                    this.isRestoring = false;
                    // Undo reloads the DOM; a frozen format selection from before the undo
                    // is no longer trustworthy (Tab-after-undo used those stale indices).
                    try {
                        _formatSelectionFrozen = false;
                        _selectedFormatIndices = [];
                        _selectedFormatRaws = {};
                        _selectedFormatBlocks = [];
                        if (typeof _sourceFormatSel !== 'undefined') _sourceFormatSel = null;
                    } catch (eClr) {}
                    // Undo rebuilds the DOM, destroying the text nodes the CSS
                    // Highlight API ranges pointed at. Re-scan so squiggles return.
                    try { if (typeof scheduleSpellCheck === 'function') scheduleSpellCheck(); } catch (eSp) {}
                }
            },

            redo() {
                if (this.redoStack.length === 0) return;
                this._extendTop = false;
                this._flushTimer();
                this.isRestoring = true;
                try {
                    const nextStr = this.redoStack.pop();
                    this.undoStack.push(nextStr);
                    this._trimStacks();
                    this.restore(nextStr, undefined, 'redo');
                    try {
                        const actual = getMarkdownContent();
                        const top = this.undoStack[this.undoStack.length - 1];
                        if (top && !this._sameContent(actual, this._contentOf(top))) {
                            let oTop = null;
                            try { oTop = JSON.parse(top); } catch (eJp) {}
                            this.undoStack[this.undoStack.length - 1] =
                                this._stateFromContent(actual, oTop && oTop.caret, oTop && oTop.undoCaret);
                        }
                    } catch (e) {}
                } finally {
                    this.isRestoring = false;
                    try {
                        _formatSelectionFrozen = false;
                        _selectedFormatIndices = [];
                        _selectedFormatRaws = {};
                        _selectedFormatBlocks = [];
                        if (typeof _sourceFormatSel !== 'undefined') _sourceFormatSel = null;
                    } catch (eClr2) {}
                    // Same as undo: redo rebuilds the DOM, destroying highlight ranges.
                    try { if (typeof scheduleSpellCheck === 'function') scheduleSpellCheck(); } catch (eSp2) {}
                }
            },

            /**
             * The caret at the change undo or redo just made, as Notepad puts it: at the end of
             * what changed, in the text as it now reads. _restoreCaret alone
             * left it at the start of the line, so the next letter typed after a Ctrl+Z
             * landed at column 0 (2026-09-30). Found by comparing the paragraph's text before
             * and after the restore; a paragraph that was not on screen keeps _restoreCaret's.
             */
            _caretAtChange(blockIndex, beforeText, dir) {
                try {
                    if (beforeText == null || state.mode === 'source' || !editor) return;
                    const block = editor.querySelector('.block[data-model-index="' + (blockIndex | 0) + '"]');
                    if (!block) return;
                    const now = block.textContent || '';
                    if (now === beforeText) return;
                    // The matching tail first. Where both readings fit -- " very" out of "The
                    // very quick" is also "very " -- this takes the one the typing made, whose
                    // edge is the caret's side of the change.
                    const max = Math.min(now.length, beforeText.length);
                    let s = 0;
                    while (s < max && now.charCodeAt(now.length - 1 - s) === beforeText.charCodeAt(beforeText.length - 1 - s)) s++;
                    // The end of what changed in the text as it is now: after text that came
                    // back (an undone Backspace, a redone typing), at the spot where text went
                    // (an undone typing or Tab). One rule for undo and redo.
                    const off = now.length - s;
                    if (typeof setCaretAtOffset === 'function') setCaretAtOffset(block, off);
                } catch (e) {}
            },

            restore(stateStr, caretOverride, dir) {
                if (!stateStr) return;
                try {
                    let data;
                    try {
                        data = JSON.parse(stateStr);
                    } catch (e) {
                        data = null;
                    }
                    // caretOverride lets undo place the cursor at the edit site instead of
                    // wherever the restored state's own caret happened to be. It has to go
                    // through here: restore() schedules its caret work in a rAF, so a
                    // correction applied afterwards was overwritten a frame later.
                    let caret = caretOverride
                        || (data && data.caret ? data.caret : this._caretOf(stateStr));
                    const exactCaret = !!(caret && caret.exact);
                    const preCaret = (state.mode !== 'source' && caret && caret.mode === 'source'
                        && data && typeof data.content === 'string')
                        ? (this._convertCaretForMode(caret, data.content, 'wysiwyg') || caret)
                        : caret;
                    // Where the edited paragraph sits on screen now, if it is on screen. The
                    // reload below loses the scroll position and _restoreCaret used to pin the
                    // paragraph 48 px from the top, so an undo of a change in plain view threw
                    // it to the top of the window (Ed, 2026-09-29). Put it back where it was.
                    const anchorBi = (preCaret && preCaret.anchorIndex != null)
                        ? (preCaret.anchorIndex | 0) : (preCaret ? (preCaret.blockIndex | 0) : 0);
                    const va = (state.mode !== 'source' && preCaret && preCaret.mode !== 'source')
                        ? editViewAnchor([anchorBi]) : null;
                    const keepTop = va ? va.top : null;
                    // The edited paragraph's text now, to find the change after (_caretAtChange).
                    let beforeText = null;
                    try {
                        if (state.mode !== 'source' && preCaret && preCaret.mode !== 'source' && editor) {
                            const el0 = editor.querySelector('.block[data-model-index="' + (preCaret.blockIndex | 0) + '"]');
                            if (el0) beforeText = el0.textContent || '';
                        }
                    } catch (eBt) {}
                    // Legacy: bare array of block strings
                    if (Array.isArray(data)) {
                        editor.innerHTML = '';
                        for (let i = 0; i < data.length; i++) createBlock(data[i]);
                        if (sourceEditor) sourceEditor.value = data.join('\n');
                    } else if (data && typeof data.content === 'string') {
                        // Undo changes the text, never the view. This used to put back the
                        // mode the state was recorded in: a document opened in Preview and
                        // edited in Source jumped back to Preview on the first Ctrl+Z, with
                        // focus left on nothing, so the next letters typed went nowhere
                        // (2026-09-30).
                        const srcBefore = (state.mode === 'source' && sourceEditor) ? String(sourceEditor.value || '') : null;
                        // An edit made in Source, undone in Preview: its caret is a Source offset
                        // AFTER the edit, which in the text without the edit is past it -- three
                        // letters typed, undone, and the next letter went three characters on,
                        // into the next paragraph in a long file (2026-11-22). Find the change
                        // instead, as the Source branch below does.
                        let mdBefore = null;
                        try { if (state.mode !== 'source' && caret && caret.mode === 'source' && !exactCaret) mdBefore = String(getMarkdownContent(false) || ''); } catch (eMb) {}
                        // isRestoring already true from undo/redo — load must not resetToCurrent
                        loadMarkdownContent(data.content);
                        if (state.mode === 'source') {
                            sourceEditor.value = data.content;
                            requestAnimationFrame(resizeSourceEditor);
                            if (caret && caret.mode !== 'source' && exactCaret) {
                                caret = this._convertCaretForMode(caret, data.content, 'source') || caret;
                            }
                            // The caret at the end of what changed, as in Preview (_caretAtChange).
                            if (!(exactCaret && caret && caret.mode === 'source') && srcBefore != null) {
                                const now = String(sourceEditor.value || '');
                                const max = Math.min(now.length, srcBefore.length);
                                let s = 0;
                                while (s < max && now.charCodeAt(now.length - 1 - s) === srcBefore.charCodeAt(srcBefore.length - 1 - s)) s++;
                                const off = now.length - s;
                                caret = { mode: 'source', start: off, end: off };
                            }
                        } else if (caret && caret.mode === 'source') {
                            if (mdBefore != null) {
                                // The caret at the end of what changed, in the restored text.
                                const now = String(data.content);
                                const max = Math.min(now.length, mdBefore.length);
                                let s = 0;
                                while (s < max && now.charCodeAt(now.length - 1 - s) === mdBefore.charCodeAt(mdBefore.length - 1 - s)) s++;
                                const off = now.length - s;
                                caret = { mode: 'source', start: off, end: off };
                            }
                            caret = this._convertCaretForMode(caret, data.content, 'wysiwyg') || caret;
                        }
                        // The branches above swap which element is visible and set
                        // state.mode, but that is only half a mode switch: the container's
                        // overflow, padding and pagination class all belong to the mode too.
                        // Undoing an edit made in Source, back to a state captured in
                        // Preview, therefore showed the preview inside a container still
                        // carrying Source's overflow-y: hidden -- the document was editable
                        // and completely unscrollable until the mode was toggled by hand.
                        try { syncPaginationClass(); } catch (eP) {}
                        try { applyEditorChromeForMode(); } catch (eC) {}
                        settlePagesAfterReload((state.mode !== 'source' && caret) ? (caret.blockIndex | 0) : 0);
                    }
                    updateStatsNow();
                    updateOutline();
                    scheduleSavePreferences();
                    // Keep the page numbers honest: a restore can leave them showing a
                    // stale count in a view that is no longer paginated.
                    try { updatePageIndicator(); } catch (ePI) {}
                    // Restore caret/block — never force first block (that was the jump-to-top bug)
                    if (caret) {
                        const self = this;
                        const cFinal = caret;
                        this._restoreCaret(cFinal, keepTop);
                        if (!exactCaret) this._caretAtChange(cFinal.blockIndex, beforeText, dir);
                        const rGen = window.__tzPaintGen;
                        const rMode = state.mode;
                        const rCaretGen = window.__tzCaretGen || 0;
                        // After loadMarkdownContent DOM is ready; rAF helps focus stick unless superseded
                        requestAnimationFrame(function () {
                            if (window.__tzPaintGen !== rGen || state.mode !== rMode) return;
                            if ((window.__tzCaretGen || 0) !== rCaretGen) return;
                            self._restoreCaret(cFinal, keepTop);
                            if (!exactCaret) self._caretAtChange(cFinal.blockIndex, beforeText, dir);
                        });
                    } else if (state.mode !== 'source' && editor && editor.firstElementChild) {
                        currentActiveBlock = editor.firstElementChild;
                    }
                } catch (e) {
                    try { window.tzLogException('history restore', e); } catch (eL) {}
                }
            }
        };

