// TypoZen module: 05b-keys.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Every key that edits Preview or moves its caret. One listener reads the key, EDIT_KEYS lists
// the rules in order, and a rule that changes the text gives the new lines to applyEdit
// (05a-edit.js). A new case is a rule here, never another listener.
//
// A rule returns true when the key is done, 'type' when it made room and the browser types the
// letter, and nothing when the key is not its business.

        const EDIT_KEYS = [
            typeOverPicture, editOverLines, erasePicture, eraseAtLineStart, eraseAtLineEnd,
            enterInCode, enterInTable, enterCompletesBlock, enterInLine, moveInTable, tabKey, typeOnRule, overwriteNext, makeRoom,
            toFileEdge, toLineEdge, moveArrow
        ];
        /** What the browser calls a key when the edit does not come from one (a menu, an IME). */
        const INPUT_KEYS = {
            deleteContentBackward: 'Backspace', deleteContentForward: 'Delete', deleteByCut: 'Delete', deleteByDrag: 'Delete',
            insertParagraph: 'Enter', insertLineBreak: 'Enter'
        };

        /** The key and where the caret is, or null when the key is not Preview's to handle. */
        function keyPress(e) {
            if (state.mode === 'source' || !editor.isContentEditable || e.defaultPrevented) return null;
            if (window.isComposing || e.isComposing || e.keyCode === 229) return null;
            const input = e.type === 'beforeinput';
            const key = input ? INPUT_KEYS[e.inputType] || '' : e.key || '';
            if (/^(Control|Shift|Alt|Meta|Dead)$/.test(key)) return null;
            const mod = !!(e.ctrlKey || e.metaKey || e.altKey);
            const typed = input ? !key && /^insert/.test(e.inputType) : key.length === 1 && !mod;
            selectionIntoLines();
            return whereIs({ e: e, key: key, input: input, shift: !!e.shiftKey, mod: mod, typed: typed });
        }

        function whereIs(k) {
            const sel = window.getSelection(), node = sel.rangeCount ? sel.anchorNode : null;
            k.sel = sel;
            k.block = node && editor.contains(node) ? getAncestorBlock(node) : null;
            k.line = k.block ? DocumentModel.modelIndexOfEl(k.block) : -1;
            k.caret = !!node && sel.isCollapsed;
            k.range = node ? sel.getRangeAt(0) : null;
            k.cell = k.block ? tableCellFromNode(node) : null;
            return k;
        }

        function onEditorKey(e) {
            // The browser's own spelling menu replaced the marker it had stored, not the word on
            // screen, and deleted paragraphs (2026-10-05). TypoZen's popover replaces words itself.
            // Nor its own formatting (Ctrl+U) or native undo/redo on #editor behind HistoryManager
            // (which also fires if Ctrl+Z in an empty Find box falls through to contenteditable).
            if (/^(insertReplacementText|format|historyUndo|historyRedo)/.test(e.inputType)) { e.preventDefault(); return; }
            // The browser knows: compositionend may never come, when what was selected went, and nothing typed after was kept (2026-12-30).
            if (!e.isComposing && e.keyCode !== 229) window.isComposing = false;
            const k = keyPress(e);
            if (!k) return;
            _quietCaret = null;             // the user's now
            noteCaretDirection(k);
            for (let i = 0; i < EDIT_KEYS.length; i++) {
                const done = EDIT_KEYS[i](k);
                if (!done) continue;
                if (done === 'type' && !k.input) return;
                e.preventDefault();
                e.stopImmediatePropagation();
                if (done === 'type' && e.data) typeWords(e.data);
                return;
            }
            if (k.input) browserTypes(k);
        }
        editor.addEventListener('keydown', onEditorKey, true);
        editor.addEventListener('beforeinput', onEditorKey, true);

        // ---- Selections ----------------------------------------------------------------

        /** A selected picture is not typed over: it went with no sign of it. Enter adds a line after it. */
        function typeOverPicture(k) {
            if (k.key === 'Enter' && leavePicture()) whereIs(k);
            return k.typed && selectionHoldsPicture();
        }

        /** From a selected picture to right after it. */
        function leavePicture() {
            if (!selectionHoldsPicture()) return false;
            const at = window.getSelection().getRangeAt(0);
            selectPoint(at.endContainer, at.endOffset);
            return true;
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
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || !sel.rangeCount || !editor.contains(sel.anchorNode)) return false;
            const inSel = sel.getRangeAt(0).cloneContents();
            // Exclude decorative UI icons (e.g. callout alert icons) so selecting across a callout doesn't block typing/paste.
            if (!(inSel.querySelector && inSel.querySelector('img, svg:not(.tz-alert-icon):not([aria-hidden="true"]), video, audio, iframe, object, embed'))) return false;
            // A selected picture is the picture alone. A selection that also holds text --
            // lines either side of a picture, Select All -- is replaced like any other:
            // paste over it did nothing at all (2026-11-22), while typing over it worked.
            return !String(sel.toString() || '').replace(/[\s ​﻿]/g, '');
        }
        // Click a picture to select it: the browser often will not put the caret on one.
        editor.addEventListener('click', function (e) {
            const img = state.mode !== 'source' && e.target.closest ? e.target.closest('#editor img') : null;
            if (!img) return;
            const at = Array.prototype.indexOf.call(img.parentNode.childNodes, img);
            const range = document.createRange();
            range.setStart(img.parentNode, at);
            range.setEnd(img.parentNode, at + 1);
            selectRange(range);
            currentActiveBlock = getAncestorBlock(img) || currentActiveBlock;
            e.preventDefault();
        }, true);

        /** Over a selection of several lines: it goes, and the letter or Enter carries on there. */
        function editOverLines(k) {
            const erases = k.key === 'Backspace' || (k.key === 'Delete' && !k.shift);
            if (k.caret || !(k.typed || erases || k.key === 'Enter')) return false;
            const gap = k.typed && onlyBlankLineSelected(k);
            if (gap) { placeCaret({ line: gap.line, end: true }); return 'type'; }
            const edit = selectionEdit();
            if (!edit) return emptyCells() && (k.typed ? 'type' : true);
            if (k.typed) { edit.typing = true; applyEdit(edit); return 'type'; }
            editStep(function () {
                applyEdit(edit);
                if (k.key === 'Enter' && edit.from != null && !whereIs(k).cell) enterInCode(k) || enterInLine(k);
            });
            return true;
        }

        /** Shift+Down from a line's end selects only the blank line below: the letter goes on that line. */
        function onlyBlankLineSelected(k) {
            if (!k.block || /[^\r\n\u200B\uFEFF]/.test(k.sel.toString()) || k.range.cloneContents().querySelector('img')) return null;
            const ends = [k.range.endContainer, k.range.startContainer].map(getAncestorBlock);
            const blank = ends[0] !== ends[1] && ends.find(function (b) { return b && (b.getAttribute('data-raw') || '') === ''; });
            return blank ? { line: DocumentModel.modelIndexOfEl(blank) } : null;
        }

        // ---- Backspace and Delete --------------------------------------------------------

        /** A picture beside the caret, or in the selection with the words selected with it. */
        function erasePicture(k) {
            const back = k.key === 'Backspace';
            if (!k.block || !(back || (k.key === 'Delete' && !k.shift))) return false;       // Shift+Delete is Cut
            const img = k.caret ? imageBesideCaret(k.range, back)
                : Array.prototype.find.call(k.block.querySelectorAll('img'), function (p) { return k.range.intersectsNode(p); });
            if (!img) return false;
            const cut = document.createRange();
            cut.selectNode(img);
            // Across a table's cells just the picture goes.
            if (!k.caret && !k.block.querySelector('table') && k.block.contains(k.range.endContainer)) {
                cut.setStart(k.range.startContainer, k.range.startOffset);
                cut.setEnd(k.range.endContainer, k.range.endOffset);
            }
            const left = splitLine(cut);
            applyEdit({ from: k.line, to: k.line, lines: [left.whole], caret: { line: k.line, offset: left.at.offset, pics: left.at.pics } });
            return true;
        }

        /** The picture right before (or after) the caret, with nothing in between, in the same cell. */
        function imageBesideCaret(range, before) {
            const node = range.startContainer, off = range.startOffset, cell = tableCellFromNode(node);
            const imgs = Array.from(getAncestorBlock(node).querySelectorAll('img'));
            return (before ? imgs.reverse() : imgs).find(function (img) {
                const at = Array.prototype.indexOf.call(img.parentNode.childNodes, img), r = document.createRange();
                if (tableCellFromNode(img) !== cell || (range.comparePoint(img.parentNode, at) < 0) !== before) return false;
                if (before) { r.setStartAfter(img); r.setEnd(node, off); } else { r.setStart(node, off); r.setEndBefore(img); }
                return !/[^\u200B\uFEFF]/.test(r.toString()) && !r.cloneContents().querySelector('img, br');
            }) || null;
        }

        /** Backspace at a line's start: its marker goes first (an indented item moves out), then the
         *  line joins the one above. */
        function eraseAtLineStart(k) {
            if (k.key !== 'Backspace' || !k.caret || !k.block || !atLineEdge(k.block, false, k.sel.anchorNode, k.sel.anchorOffset)) return false;
            const lines = documentLines(), i = k.line;
            const item = parseListLine(lines[i]), mark = /^(#{1,6}\s|>)/.test(lines[i]);
            if (!item && !mark) return joinLines(lines, i - 1, true);
            if (!item) lines[i] = lineWithoutMarker(lines[i]);
            else {
                lines[i] = item.indent ? indentListLine(lines[i], -1) : item.body || '';
                if (item.kind === 'ol') renumberMovedItem(lines, i, item.indent);
            }
            applyEdit({ lines: lines, caret: { line: i, offset: 0 } });
            return true;
        }

        function eraseAtLineEnd(k) {
            if (k.key !== 'Delete' || k.shift || !k.caret || !k.block || !atLineEdge(k.block, true, k.sel.anchorNode, k.sel.anchorOffset)) return false;
            return joinLines(documentLines(), k.line, false);
        }

        /** Lines `i` and `i + 1` become one. `back`: the caret is on the second of them. */
        function joinLines(lines, i, back) {
            const a = lines[i], b = lines[i + 1];
            if (a == null || b == null || wouldBreakMultilineBlock(a, b)) return true;
            if ((back ? b : a) !== '' && isThematicBreakLine(back ? a : b)) {      // a rule goes, whole
                const rule = back ? i : i + 1;
                applyEdit({ from: rule, to: rule, lines: [], caret: { line: i, end: !back } });
                return true;
            }
            // Onto words, a line comes without its own marker; onto an empty line it keeps it.
            const caret = a === '' ? { offset: 0 } : b === '' ? { end: true } : endOfLinePoint(lineOnPage(i) || createPreviewBlockEl(a));
            caret.line = i;
            applyEdit({ from: i, to: i + 1, lines: [a === '' ? b : joinLineRaws(a, lineWithoutMarker(b))], caret: caret });
            return true;
        }

        /** Only the marker goes: "one" + " two" is "one two". */
        function lineWithoutMarker(raw) {
            return isListLine(raw) ? stripListMarkerKeepBody(raw) || '' : /^(#{1,6}\s|>)/.test(raw) ? lineParts(raw).body : raw;
        }

        // ---- Enter -----------------------------------------------------------------------

        /** In a code block Enter is a new line of code; on an empty last line it leaves the block. */
        function enterInCode(k) {
            if (k.key !== 'Enter' || !k.block || !k.block.querySelector('pre')) return false;
            const at = codeAt(k.block, k.range);
            if (k.caret && at.start === at.text.length && /\n$/.test(at.text)) {
                applyEdit({ from: k.line, to: k.line, lines: [at.rawOf(at.text.slice(0, -1)), ''], caret: { line: k.line + 1, offset: 0 } });
            } else insertInCode(k.block, k.range, '\n');
            return true;
        }

        /**
         * Enter at the end of a typed line that completes a code block (its closing ```) or a table (the line under its header,
         * or one more row): those lines are drawn as one from then on. They stayed loose lines until the file was opened again,
         * and Enter, bold and lists worked in the code as in words (2026-12-29).
         */
        function enterCompletesBlock(k) {
            if (k.key !== 'Enter' || !k.caret || !k.block || k.cell || !atLineEdge(k.block, true, k.sel.anchorNode, k.sel.anchorOffset)) return false;
            const blocks = DocumentModel.blocks, row = /^\s*\|/, end = k.block.getAttribute('data-raw') || '';
            const raw = function (i) { return coerceBlockRaw(blocks[i].raw); };
            let from = k.line;
            if (end.indexOf('\n') >= 0) return false;
            if (row.test(end)) while (from > 0 && row.test(raw(from - 1))) from--;
            else if (tzFenceClose(end)) {
                // The opening one: of the single lines above, the last that no other has closed.
                let first = k.line, open = null;
                while (first > 0 && raw(first - 1).indexOf('\n') < 0) first--;
                for (let i = first; i < k.line; i++) {
                    const line = raw(i);
                    if (open) { if (tzFenceClose(line, open.ticks)) open = null; } else if ((open = tzFenceOpen(line))) from = i;
                }
                if (!open || !tzFenceClose(end, open.ticks)) return false;
            }
            if (from === k.line) return false;
            const lines = documentLines().slice(from, k.line + 1).join('\n');
            if (splitMarkdownToBlockRaws(lines).length !== 1) return false;
            applyEdit({ from: from, to: k.line, lines: [lines, ''], caret: { line: from + 1, offset: 0 } });
            return true;
        }

        /** A code block's code, where a range is in it, and the block's Markdown for other code. */
        function codeAt(block, range) {
            const code = block.querySelector('pre code') || block.querySelector('pre');
            const raw = documentLines()[DocumentModel.modelIndexOfEl(block)], lines = raw.split('\n');
            const close = tzFenceRawClosed(raw) ? lines[lines.length - 1] : null;
            const before = document.createRange();
            before.selectNodeContents(code);
            const inside = code.contains(range.startContainer);
            if (inside) before.setEnd(range.startContainer, range.startOffset);
            const start = before.toString().length;
            return {
                text: code.textContent, start: start, end: inside ? start + range.toString().length : start,
                rawOf: function (text) { return tzCodeBlock(lines[0], text, close); }
            };
        }

        function insertInCode(block, range, text) {
            const at = codeAt(block, range), i = DocumentModel.modelIndexOfEl(block), code = at.text.slice(0, at.start) + text + at.text.slice(at.end);
            // An empty last line needs the closing fence after it: an open block lost it, and Enter did nothing.
            const open = /\n$/.test(code) && !tzFenceRawClosed(documentLines()[i]) && tzFenceOpen(documentLines()[i].split('\n')[0]);
            return applyEdit({
                from: i, to: i, lines: [at.rawOf(code) + (open ? '\n' + open.ticks : '')],
                caret: { line: i, offset: at.start + text.length }
            });
        }

        /** In a cell: the cell below, or with Shift, Ctrl or Alt a line break (Ed, 2026-12-09). */
        function enterInTable(k) {
            if (k.key !== 'Enter' || !k.block || !k.block.querySelector('table')) return false;
            const breaks = k.shift || k.mod;
            if (!k.cell && k.caret) leaveTable(k.block, true);
            else if (k.caret && !breaks) tableStep('Enter');
            else if (breaks) breakInCell(k.range); else typeWords('');
            return true;
        }

        /** Anywhere else Enter makes a new line. A list, a quote and a callout go on; on an empty item they end. */
        function enterInLine(k) {
            if (k.key !== 'Enter') return false;
            if (!k.block) {
                placeCaret({ line: DocumentModel.blocks.length - 1, end: true });
                if (!whereIs(k).block) return true;
            }
            const lines = documentLines(), i = k.line, raw = lines[i];
            const item = parseListLine(raw), quote = quoteContinuation(raw);
            let head, tail;
            if (k.caret && !k.shift && ((item && !String(item.body || '').trim()) || /^(?:>[ \t]?)+$/.test(raw))) {
                head = tail = '';
            } else if (k.caret && !isMultilineBlockRaw(raw) && atLineEdge(k.block, false, k.sel.anchorNode, k.sel.anchorOffset)) {
                // At its start the whole line moves down, marker and all. Inside a quote the line
                // left behind is an empty quote line, so the box is not cut in two.
                head = item ? listLineLike(raw, item.num, '')
                    : quote && /^>/.test(lines[i - 1] || '') ? quote : '';
                tail = item && item.kind === 'ol' ? raw.replace(/^([ \t]*)\d+/, '$1' + (item.num + 1)) : raw;
            } else {
                const cut = splitLine(k.range);
                head = headingClosed(cut.head, cut.end);
                tail = cut.tail;
                const left = parseListLine(head), q = quoteContinuation(head), rest = tail.replace(/^[ \t]+/, '');
                if (!k.shift && left && !parseListLine(tail)) tail = listLineLike(head, left.num + 1, rest);
                else if (!k.shift && q && !/^>/.test(tail)) tail = q + rest;
            }
            lines.splice(i, 1, head, tail);
            renumberFrom(lines, i + 1);
            applyEdit({ lines: lines, caret: { line: i + 1, offset: 0 } });
            return true;
        }

        // ---- Tables ------------------------------------------------------------------------

        /** Up and Down go to the cell above and below, Tab along the row, and all of them off the edge
         *  leave the table. With the caret beside the cells, a letter goes on the line below. */
        function moveInTable(k) {
            const arrow = /^Arrow/.test(k.key) && !k.shift && !k.mod, erases = /^(?:Backspace|Delete)$/.test(k.key) && !k.shift;
            if (!k.block || !(k.typed || arrow || erases || (k.key === 'Tab' && !k.mod)) || !k.block.querySelector('table')) return false;
            if (k.key === 'Tab') return tableStep('Tab', k.shift);
            if (!k.caret) return false;
            const down = k.key === 'ArrowDown';
            if (!k.cell) {
                if (!erases) leaveTable(k.block, k.typed || down || k.key === 'ArrowRight', { typing: k.typed });        // nothing there to erase
                return k.typed ? 'type' : true;
            }
            // Inside a cell of several lines the browser moves line by line, which is right.
            if (erases || !(down || k.key === 'ArrowUp') || !onEdgeRow(k.cell, k.sel.anchorNode, k.sel.anchorOffset, down)) return false;
            const rows = k.block.querySelectorAll('tr');
            const to = rows[Array.prototype.indexOf.call(rows, k.cell.parentElement) + (down ? 1 : -1)];
            if (to) tableCaretToRow(k.cell, to, down); else leaveTable(k.block, down);
            return true;
        }

        /** Out of a table, to the line after it (or before). A table at that end of the file gets a
         *  line to go to, and what was typed beside the cells, which no save keeps, goes there too. */
        function leaveTable(block, down, opts) {
            const i = DocumentModel.modelIndexOfEl(block), stray = takeStrayAroundTable(block);
            const at = down ? i + 1 : i;
            if (!stray && (down ? at < DocumentModel.blocks.length : at > 0)) {
                placeCaret({ line: down ? at : at - 1, end: !down });
            } else {
                applyEdit(Object.assign({ from: at, to: at - 1, lines: [stray], caret: { line: at, end: true } }, opts));
            }
        }

        // ---- Tab, rules, overwriting ---------------------------------------------------------

        /** Tab indents list items; elsewhere it types a tab, as in Notepad, and Shift+Tab removes one. */
        function tabKey(k) {
            if (k.key !== 'Tab' || k.mod) return false;
            if (!applyListIndentToSelection(k.shift ? -1 : 1)) typeTabAtCaret(k.shift);
            return true;
        }

        function typeTabAtCaret(back) {
            const sel = window.getSelection(), n = sel.anchorNode, o = sel.anchorOffset;
            const block = n && editor.contains(n) ? getAncestorBlock(n) : null;
            if (!block || block !== getAncestorBlock(sel.focusNode) || selectionHoldsPicture()) return false;
            if (!back) return typeWords('\t');
            if (!sel.isCollapsed || n.nodeType !== 3 || n.nodeValue.charAt(o - 1) !== '\t') return false;
            const tab = document.createRange();
            tab.setStart(n, o - 1);
            tab.setEnd(n, o);
            selectRange(tab);
            return typeWords('');
        }

        /** A letter on a rule ("---") goes on the next line: beside the rule it would not be saved. */
        function typeOnRule(k) {
            if (!k.typed || !k.caret || !isRuleBlock(k.block)) return false;
            return stepOffRule(k.block, true) ? 'type' : true;
        }

        /** A cell the row is too short for, or with no room in it ("||"), gets its place in the text first. */
        function makeRoom(k) {
            if (!k.typed || !k.cell || k.cell.textContent) return false;
            const at = tableCellMap(k.block).findIndex(function (c) { return c.el === k.cell; }), c = tableCellMap(k.block)[at], rows = documentLines()[k.line].split('\n');
            const row = c.row ? c.row + 1 : 0, cells = rows[row].trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').split(/(?<!\\)\|/);
            if (cells.length > c.col && cells[c.col].length > 1) return false;
            while (cells.length <= c.col) cells.push('  ');
            cells[c.col] = '  ';
            rows[row] = /^\s*/.exec(rows[row])[0] + '|' + cells.join('|') + '|';
            applyEdit({ from: k.line, to: k.line, lines: [rows.join('\n')], caret: { line: k.line, cell: at }, typing: true });
            return 'type';
        }

        /** Overwriting (Insert): the next letter is selected, for the one typed to replace. */
        function overwriteNext(k) {
            if (!k.typed || !window.tzOverwrite || !k.caret || !k.block || atLineEdge(k.block, true, k.sel.anchorNode, k.sel.anchorOffset)) return false;
            k.sel.modify('extend', 'forward', 'character');
            if (getAncestorBlock(k.sel.focusNode) !== k.block || /\n/.test(k.sel.toString())) selectPoint(k.sel.anchorNode, k.sel.anchorOffset);
            return 'type';
        }

        // ---- Moving the caret -----------------------------------------------------------------

        let _caretGoingBack = false;        // which way it was travelling, for stepOffRule
        let _arrowGoalOffset = null;
        editor.addEventListener('mousedown', function () { _caretGoingBack = false; _arrowGoalOffset = null; }, true);

        function noteCaretDirection(k) {
            if (/^(Arrow|Page)|^Delete$/.test(k.key)) _caretGoingBack = k.key === 'ArrowUp' || k.key === 'PageUp';
            if (k.key !== 'ArrowUp' && k.key !== 'ArrowDown') _arrowGoalOffset = null;
        }

        /** Only part of a long document is on the page, and the browser's Ctrl+Home and Ctrl+End stop at
         *  the edge of it. These go to the file's own first and last line; Shift selects to there. */
        function toFileEdge(k) {
            const end = k.key === 'End', last = DocumentModel.blocks.length - 1;
            if (!(end || k.key === 'Home') || !(k.e.ctrlKey || k.e.metaKey) || k.e.altKey) return false;
            if (!DocumentModel.virtEnabled && !pageWindowingActive()) return false;
            const to = end ? last : 0;
            if (k.shift) {
                const from = currentSelection();
                if (!from) return false;
                goToModelBlock(to);
                drawSelection(from.a, { index: to, offset: end ? -1 : 0 });
            } else {
                goToModelBlock(to);
                placeCaret({ line: to, end: end });
            }
            return true;
        }

        /** Home and End stay in the line: where it ends at a picture, the browser went on to the next one. */
        function toLineEdge(k) {
            const end = k.key === 'End';
            const block = k.shift ? getAncestorBlock(k.sel.focusNode) : k.block;
            if (!(end || k.key === 'Home') || k.mod || !block) return false;
            const imgs = /\S/.test(block.textContent) || block.querySelector('table') ? [] : block.querySelectorAll('img');
            if (imgs.length) {
                const img = imgs[end ? imgs.length - 1 : 0];
                const at = Array.prototype.indexOf.call(img.parentNode.childNodes, img) + (end ? 1 : 0);
                if (k.shift) k.sel.extend(img.parentNode, at); else selectPoint(img.parentNode, at);
                return true;
            }
            if (k.shift || !k.caret) return false;
            const from = k.range.cloneRange();
            k.sel.modify('move', end ? 'forward' : 'backward', 'lineboundary');
            if (getAncestorBlock(k.sel.anchorNode) !== k.block) {
                k.sel.modify('move', end ? 'backward' : 'forward', 'character');
                if (getAncestorBlock(k.sel.anchorNode) !== k.block) selectPoint(from.startContainer, from.startOffset);
            }
            return true;
        }

        /** Where the row a place is in begins. */
        function rowsLeft(block, node, off) { const rows = rowsOf(block), r = rows[rowAt(rows, node, off)]; return r ? r.left : block.getBoundingClientRect().left; }
        /** One rule for Arrow keys leaving a line (vertical between lines, horizontal off the page edge):
         *  skips rules, keeps the column on Up/Down, mounts unmounted targets in long documents,
         *  and lands beside pictures, inside table cells, or at the file edge. */
        function moveArrow(k) {
            const m = /^Arrow(Up|Down|Left|Right)$/.exec(k.key);
            if (!m || k.e.altKey || k.e.metaKey || (!k.shift && !k.caret)) return false;
            const node = k.sel.focusNode, off = k.sel.focusOffset, block = node && editor.contains(node) ? getAncestorBlock(node) : null;
            if (!block || block.parentElement !== editor) return false;
            const down = m[1] === 'Down' || m[1] === 'Right', upDown = m[1] === 'Down' || m[1] === 'Up', step = down ? 1 : -1;
            const inFile = function (n) { return n >= 0 && n < DocumentModel.blocks.length; };
            const isRuleIndex = function (n) { return isRuleBlock(lineOnPage(n)) || /^\s*([-*_])(?:\s*\1){2,}\s*$/.test(DocumentModel.blocks[n].raw || ''); };
            const next = function (b) { return down ? b.nextElementSibling : b.previousElementSibling; };

            if (!upDown) {
                let edge = block, beside = next(block);
                while (isRuleBlock(beside)) { edge = beside; beside = next(beside); }      // the caret does not stop on one
                if (beside && beside.classList.contains('block')) return false;
                if (!atLineEdge(block, down, node, off)) return false;
                const i = DocumentModel.modelIndexOfEl(edge);
                const to = i + step;
                if (i >= 0 && inFile(to)) {
                    if (!k.shift) placeCaret({ line: to, end: !down });
                    else if (DocumentModel.virtEnabled) return false;      // the browser extends, and the window follows
                    else {
                        const from = currentSelection();
                        if (!from) return false;
                        showLine(to);
                        drawSelection(from.a, { index: to, offset: !down ? -1 : 0 });
                        ensureCaretVisible(lineOnPage(to));
                    }
                } else if (k.shift) {
                    const pt = lineEdgePoint(block, down);
                    k.sel.extend(pt.node, pt.offset);
                    rememberSelection(true);
                } else if (k.e.ctrlKey) {
                    putCaretInLine(block, { end: down });
                }
                return true;
            }

            // Up and Down. The browser moves: it knows the rows, and the column. What it did stands while it stays in the line, or comes to
            // the words of the next one. Else the caret goes to the next line of the document, whatever it is, blank or a picture too; only a
            // rule holds none. The same lines with Shift, so out and back is the same way.
            if (k.e.ctrlKey) return false;
            const x0 = caretBox(node, off);
            if (_arrowGoalOffset == null) _arrowGoalOffset = x0 ? Math.max(0, x0.left - rowsLeft(block, node, off)) : 0;
            const curIdx = DocumentModel.modelIndexOfEl(block), from = currentSelection();
            if (curIdx < 0 || !from) return false;
            let to = curIdx + step;
            while (inFile(to) && isRuleIndex(to)) to += step;
            k.sel.modify(k.shift ? 'extend' : 'move', down ? 'forward' : 'backward', 'line');
            const now = getAncestorBlock(k.sel.focusNode), x1 = caretBox(k.sel.focusNode, k.sel.focusOffset);
            const dy = x0 && x1 ? (x1.top - x0.top) * step : -1;
            const lh = x0 && x1 ? Math.max(1, Math.min(x0.bottom - x0.top, x1.bottom - x1.top)) : 0;
            if (!from.drawn && now === block && !block.querySelector('table') && x0 && x1 && (dy > lh * 1.6 || dy <= 2)) {
                const rows0 = rowsOf(block), r0 = rowAt(rows0, node, off), r1 = rowAt(rows0, k.sel.focusNode, k.sel.focusOffset);
                if (r0 >= 0 && r1 >= 0 && r1 !== r0 + step && r0 + step >= 0 && r0 + step < rows0.length) {
                    const spot = pointInRow(block, r0 + step, rows0[r0 + step].left + _arrowGoalOffset, rows0);
                    if (k.shift) drawSelection(from.a, pointInLine(spot.node, spot.offset) || lineEndPoint(curIdx, down));
                    else selectPoint(spot.node, spot.offset);
                    rememberSelection(true);
                    ensureCaretVisible(block);
                    return true;
                }
            }
            const kept = now === block && x0 && x1 ? Math.abs(x1.top - x0.top) > 2 : now === block && (k.sel.focusNode !== node || k.sel.focusOffset !== off);
            if (!from.drawn && (kept || (now && now === lineOnPage(to) && /\S/.test(now.textContent || '') && !now.querySelector('table')))) {
                rememberSelection(true);
                ensureCaretVisible(now);
                return true;
            }
            if (!inFile(to)) {
                if (k.shift) drawSelection(from.a, lineEndPoint(curIdx, down)); else putCaretInLine(block, { end: down });
                return true;
            }
            if (!lineOnPage(to)) showLine(to);
            const line = lineOnPage(to);
            if (!line) return false;
            let into = line;
            const trs = line.querySelectorAll('tr'), tr = trs.length && trs[down ? 0 : trs.length - 1];
            if (tr) into = Array.prototype.filter.call(tr.cells, function (c) { return c.getBoundingClientRect().left <= line.getBoundingClientRect().left + _arrowGoalOffset; }).pop() || tr.cells[0];
            const rows = rowsOf(into), row = rows[down ? 0 : rows.length - 1], words = /[^\u200B\uFEFF]/.test(into.textContent || '');
            const spot = words && row ? pointInRow(into, !down, (tr ? line.getBoundingClientRect().left : row.left) + _arrowGoalOffset, rows) : null;
            if (k.shift) drawSelection(from.a, spot ? pointInLine(spot.node, spot.offset) : lineEndPoint(to, !down));
            else if (spot) selectPoint(spot.node, spot.offset);
            else putCaretInLine(into, { end: !down });
            ensureCaretVisible(line);
            return true;
        }

        // A caret never rests on a rule: nothing typed there would show or be saved.
        document.addEventListener('selectionchange', function () {
            if (state.mode === 'source' || !editor.isContentEditable) return;
            const at = whereIs({});
            if (at.caret && isRuleBlock(at.block)) stepOffRule(at.block, !_caretGoingBack);
        });

        // ---- What the browser typed --------------------------------------------------------------

        // An input method shows half-formed text while its window is open: nothing is read until it is done.
        // What it makes is put in the text when it is done (expectTyping, with no words yet).
        // Its first letter is a letter typed: the caret comes back on screen, and what is selected goes, as the
        // document has it and not only the page (a long file has only part of itself on the page, 2026-12-27).
        editor.addEventListener('compositionstart', function () {
            if (editor.isContentEditable) {
                bringCaretBack();
                leavePicture();
                const edit = selectionEdit();
                if (edit) { edit.typing = true; applyEdit(edit); } else emptyCells();
                makeRoom(whereIs({ typed: true }));
                const sel = window.getSelection();
                if (sel.rangeCount) expectTyping(sel.getRangeAt(0), null);
            }
            window.isComposing = true;
        });
        editor.addEventListener('compositionend', function () { window.isComposing = false; readTyping(); });
        editor.addEventListener('input', function (e) { if (!e.isComposing) readTyping(); });

        /** No rule took the key: the browser draws it, and the line hears of it here first. */
        function browserTypes(k) {
            const e = k.e, erases = /^delete/.test(e.inputType), words = erases ? '' : e.data != null ? e.data : e.dataTransfer ? e.dataTransfer.getData('text/plain') : '';
            if (/[\r\n]/.test(words)) { e.preventDefault(); typeWords(words); return; }
            const range = e.getTargetRanges()[0] || k.range;
            if (range && (words || erases)) expectTyping(range, words);
        }

        /** It has: the line's text changes with it, and undo hears of it. */
        function readTyping() {
            if (state.mode === 'source' || window.isComposing) return;
            window.__tzLastUserEditAt = Date.now();         // the host's "unsaved" goes by this
            const at = whereIs({});
            // Beside a table's cells no save would read it.
            if (at.caret && at.block && !at.cell && at.block.querySelector('table')) { _due = null; leaveTable(at.block, true); return; }
            const block = _due ? _due.block : at.block || currentActiveBlock;
            if (block && editor.contains(block)) takeTyping(block);
            if (!_editDepth) HistoryManager.snapshot();
            updateStats();
            searchAgainSoon();
            scheduleSpellCheck();
        }

        // ---- Copy and cut ------------------------------------------------------------------------

        function onCopyOrCut(e) {
            if (state.mode === 'source') return;
            if (e.type === 'cut') bringCaretBack();         // copying leaves the view where it is
            const got = selectionForClipboard();
            if (!got.text && window.getSelection().isCollapsed) return;
            e.preventDefault();          // never the browser's own: it has only what is on the page
            if (!got.text) return;
            e.clipboardData.setData('text/plain', got.text);
            if (got.html) e.clipboardData.setData('text/html', got.html);
            if (e.type === 'cut' && editor.isContentEditable) deleteSelection();
        }
        editor.addEventListener('copy', onCopyOrCut);
        editor.addEventListener('cut', onCopyOrCut);
        // With nothing selected CodeMirror takes the whole line: Ctrl+X removed one unasked (2026-12-29).
        ['copy', 'cut'].forEach(function (type) {
            sourceEditor.addEventListener(type, function (e) { if (sourceEditor.selectionStart === sourceEditor.selectionEnd) e.preventDefault(); });
        });

        // Dragging text about moved elements between lines behind the document's back. Files can be dropped.
        editor.addEventListener('dragstart', function (e) { if (state.mode !== 'source') e.preventDefault(); });

        function replaceInTextBox(box, text) {
            keyboardTo(box);
            box.setRangeText(text, box.selectionStart, box.selectionEnd, 'end');
            box.dispatchEvent(new Event('input', { bubbles: true }));
        }

        /** The menus' Copy and Cut: { text, html } for the host's clipboard. A closed menu leaves the
         *  page without the right to use the clipboard itself. */
        window.tzMenuCopyOrCut = function tzMenuCopyOrCut(isCut) {
            const nothing = { text: '', html: '' };
            try {
                const box = textBoxInUse(true);
                if (box) {
                    const text = box.value.slice(box.selectionStart, box.selectionEnd);
                    if (text && isCut && !box.readOnly && !box.disabled) replaceInTextBox(box, '');
                    return { text: text, html: '' };
                }
                if (window.tzPdfActive) return { text: String(window.getSelection()), html: '' };
                const source = state.mode === 'source';
                if (source ? sourceEditor.selectionEnd <= sourceEditor.selectionStart : window.getSelection().isCollapsed) {
                    restoreEditorFocusAfterChrome({ needRange: true });
                }
                if (source) {
                    const s = sourceEditor.selectionStart, end = sourceEditor.selectionEnd;
                    const text = sourceEditor.value.slice(s, end);
                    if (text && isCut) { keyboardToText(); sourceEdit(s, end, ''); }
                    return { text: text, html: '' };
                }
                if (window.getSelection().isCollapsed && !multiLineSelection()) return nothing;
                const got = selectionForClipboard();
                if (got.text && isCut && editor.isContentEditable) deleteSelection();
                return got;
            } catch (err) {
                window.tzLogException('menuCopyOrCut', err);
                return nothing;
            }
        };

        /**
         * Source's own keys. Tab moves list items in and out. Enter carries the line's indent, list or
         * quote marker down, and on an item or quote with nothing in it ends the list. Backspace takes
         * away a marker with nothing after it whole. In a code fence ">" and "- " are code.
         */
        function onSourceKey(e) {
            if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || window.isComposing) return;
            if (e.key === 'Tab' && applyListIndentToSelection(e.shiftKey ? -1 : 1)) return e.preventDefault();
            const at = sourceEditor.selectionStart;
            if (!/^(Enter|Backspace)$/.test(e.key) || e.shiftKey || at !== sourceEditor.selectionEnd) return;
            const text = sourceEditor.value, start = at ? text.lastIndexOf('\n', at - 1) + 1 : 0;
            const before = text.slice(start, at), after = text.slice(at).split('\n', 1)[0];
            const item = isThematicBreakLine(before + after) ? null : /^([ \t]*)([-*+]|\d+[.)])(\s+)(\[[ xX]\](?:[ \t]+|$))?(.*)$/.exec(before);
            const quote = item ? null : /^([ \t]*)((?:>[ \t]?)+)(.*)$/.exec(before);
            const inFence = (item || quote) && tzFenceAt(text, start);
            let from = at, put = '';
            if (e.key === 'Backspace') {
                const bare = item ? !item[5] : quote && !quote[3] && /[ \t]$/.test(before);
                if (!bare || after || inFence) return;
                from = start;
            } else if (item) {
                const number = /^\d/.test(item[2]) ? parseInt(item[2], 10) + 1 + item[2].slice(-1) : item[2];
                // Before its words they go down as the item they are, tick and all.
                if (item[5].trim() || after.trim()) put = '\n' + item[1] + number + item[3] + (item[4] && item[5].trim() ? '[ ] ' : item[4] || '');
                else { from = start; put = '\n'; }
            } else if (quote && !inFence) {
                if (quote[3].trim() || after.trim()) put = '\n' + quote[1] + quoteContinuation(quote[2]);
                else { from = start; put = '\n'; }
            } else {
                put = '\n' + /^[ \t]*/.exec(before)[0];
                if (put === '\n') return;                    // nothing to carry
            }
            e.preventDefault();
            sourceEdit(from, at, put);
        }
