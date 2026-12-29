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
            if (isThematicBreakLine(raw)) return null;          // "* * *"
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

        /** The number of the item above line `i` at that level, 0 if it is not a numbered one. */
        function numberAbove(lines, i, indent) {
            while (--i >= 0) {
                const p = parseListLine(lines[i]);
                if (!p || p.indent < indent) return 0;
                if (p.indent === indent) return p.kind === 'ol' ? p.num : 0;
            }
            return 0;
        }

        /** The same on an array of lines (Preview's model lines or Source's): changes it in
         *  place and returns the indices it changed. */
        function renumberOrderedLinesBelow(lines, mi, indent) {
            const changed = [];
            let prev = numberAbove(lines, mi, indent);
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

        function isListLine(raw) {
            return parseListLine(raw) != null;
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

        /** Change list indent by delta (±1), the marker as it is written. No-op if not a list line, or at 0 or LIST_MAX_INDENT. */
        function indentListLine(raw, delta) {
            const p = parseListLine(raw);
            raw = String(raw == null ? '' : raw);
            if (!p || p.indent + delta < 0 || p.indent + delta > LIST_MAX_INDENT) return raw;
            const lead = /^[ \t]*/.exec(raw)[0], tabs = /\t$/.test(lead);
            return (delta > 0 ? lead + (tabs ? '\t' : listIndentPad(1)) : p.indent + delta ? lead.slice(0, tabs ? -1 : -LIST_INDENT_SPACES) : '') + raw.slice(lead.length);
        }

        /** Another item like this one, its indent and marker as they are written: the number given, and no tick. */
        function listLineLike(raw, num, body) {
            const m = /^([ \t]*)(?:([-*+]\s+)(\[[ xX]\]\s?)?|\d+(\.\s*))/.exec(raw);
            return m[1] + (m[2] ? m[2] + (m[3] ? '[ ] ' : '') : num + (m[4].length > 1 ? m[4] : '. ')) + body;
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
            return lineParts(text || '').body.trim();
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
            block.classList.toggle('only-spaces', !!raw && !String(raw).trim());     // as tall as an empty line (typozen.css)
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
            if (!editor || !mainContainer || state.mode === 'source') return null;
            if (isPaginatedLayout()) return null;
            const h = mainContainer.clientHeight;
            const top0 = mainContainer.getBoundingClientRect().top;
            for (let i = 0; i < indices.length; i++) {
                const bi = indices[i] | 0;
                const el = lineOnPage(bi);
                if (!el) continue;
                const top = el.getBoundingClientRect().top - top0;
                if (top >= 0 && top < h) return { block: bi, top: Math.round(top) };
            }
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
            if (state.mode === 'source' || !isPaginatedLayout()) return;
            bi = Math.max(0, bi | 0);
            if (pageWindowingActive()) {
                window.__tzPaintGen = (window.__tzPaintGen || 0) + 1;
                PageChunks.ensure(DocumentModel.blocks.length);
                mountPageChunk(PageChunks.chunkOfBlock(bi));
            }
            if (!turnToPageOf(lineOnPage(bi))) updatePageIndicator();
        }

        /** The first (or last) place in a line's text, past a task item's checkbox. */
        function lineEdgePoint(block, atEnd) {
            const text = block.querySelector('.task-text') || block, tw = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
            let n = tw.nextNode(), last = n;
            if (!n) return { node: text, offset: 0 };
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
            if (selectionIsWholeEditor(r)) return;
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

        /** The marker a new line in this quote starts with ("> ", "> > "), or '' when the
         *  line is not a quote. A callout's header gives "> ": its body is a quote. */
        function quoteContinuation(raw) {
            const m = String(raw == null ? '' : raw).match(/^((?:>[ \t]?)+)/);
            if (!m) return '';
            const p = m[1].replace(/[ \t]+$/, '');
            return p.split('>').slice(1).map(function () { return '>'; }).join(' ') + ' ';
        }

        /** From line `i`, a new or moved numbered item: the items below it at its level move up one, until
         *  the numbers no longer collide. A list that skips numbers keeps its gaps. */
        function renumberFrom(lines, i) {
            const at = parseListLine(lines[i]);
            if (!at || at.kind !== 'ol') return;
            let num = at.num;
            for (i++; i < lines.length; i++) {
                const p = parseListLine(lines[i]);
                if (!p || p.indent < at.indent) break;
                if (p.indent > at.indent) continue;
                if (p.kind !== 'ol' || p.num > num) break;
                lines[i] = lines[i].replace(/^([ \t]*)\d+/, '$1' + ++num);
            }
        }

        /** Line `i` was a numbered item at `indent`, and has left that level: the numbers below it close the
         *  gap. One that moved out a level takes the next number there, and the items after it follow. */
        function renumberMovedItem(lines, i, indent) {
            renumberOrderedLinesBelow(lines, i, indent);
            const now = parseListLine(lines[i]);
            if (!now || now.kind !== 'ol' || now.indent >= indent) return;
            lines[i] = lines[i].replace(/^([ \t]*)\d+/, '$1' + (numberAbove(lines, i, now.indent) + 1));
            renumberFrom(lines, i);
        }
