// TypoZen module: 04a-lines.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Lines cut and joined, keeping their marks: what is left of a line a selection starts or ends in,
// and two lines made one.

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

        /** Where a line ends as it is drawn: after its characters, and its pictures. */
        function endOfLinePoint(el) {
            return { offset: visibleLengthOfBlock(el), pics: el.querySelectorAll('img').length };
        }

        /** The caret at { offset, pics } of what an element shows. */
        function placeCaretAtJoin(el, at) {
            if (!at.pics) { setCaretAtOffset(el, at.offset); return; }
            const p = pointForOffset(el, at.offset, at.pics);
            selectPoint(p.node, p.offset);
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
                    selectPoint(next.parentNode, Array.prototype.indexOf.call(next.parentNode.childNodes, next));
                    return;
                }
            }
            if (tail > 0 && el.querySelector('img')) {
                const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
                const texts = [];
                while (tw.nextNode()) texts.push(tw.currentNode);
                for (let i = texts.length - 1, left = tail; i >= 0; i--) {
                    const n = texts[i].nodeValue.length;
                    if (n >= left) { selectPoint(texts[i], n - left); return; }
                    left -= n;
                }
            }
            const end = endOfLinePoint(el);
            placeCaretAtJoin(el, tail > 0 ? { offset: Math.max(0, end.offset - tail) } : end);
        }

        /**
         * A line drawn off the page, as the page draws it: line `index` of the document, or text with the bold running on that
         * `across` says ({ pre, post }). Drawn as if it stood alone, "runs on** and more" had two characters more than on the page,
         * and Copy took the wrong letters (2026-12-29).
         */
        function drawnOffPage(raw, index, across) {
            const el = document.createElement('div');
            el.className = 'block';
            el.setAttribute('data-raw', raw);
            if (index >= 0) el.setAttribute('data-model-index', String(index));
            if (across) el._tzAcross = across;
            renderBlockPreview(el, raw);
            return el;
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
            const joined = insertMarkdownIntoLine(a, Infinity, b);
            return joined != null ? joined : a + b;
        }

        /**
         * Two whole lines joined by Backspace or Delete. As they are written, except where marks
         * meet: Enter inside bold and Backspace again left "**bo****ld**", which other programs
         * show with its asterisks.
         */
        function joinLineRaws(a, b) {
            const first = lineParts(a);
            a = first.pre + first.body;         // a heading's closing marks stay at its end, and are taken off once: "## a # ##" is "a #"
            if (first.post) return (/[*_~`]$/.test(a) && /^[*_~`]/.test(b) ? concatMarkdown(a, b) : a + b) + first.post;
            return /[*_~`]$/.test(a) && /^[*_~`]/.test(b) ? concatMarkdown(a, b) : a + b;
        }

        /**
         * Line `raw` with Markdown `pasted` in place of the letters off..endOff, each part keeping its own marks.
         * at: { from, to }, the line's pictures before the place, and before the end of what is replaced.
         * null: a table, a code block or a rule, nothing to see in what is pasted, or lineOfParts' null.
         */
        function insertMarkdownIntoLine(raw, off, pasted, endOff, index, at) {
            if (raw.indexOf('\n') >= 0 || pasted.indexOf('\n') >= 0) return null;
            const line = lineOfText(raw, index), more = partOfLine(lineOfText(pasted, -1));
            const a = placeAt(line, { offset: off, things: at && at.from }), b = placeAt(line, { offset: Math.max(off, endOff || 0), things: at && at.to });
            return more.shown && (line.shown || line.bare == null) ? lineOfParts([partOfLine(line, null, a), more, partOfLine(line, b)], line) : null;
        }

        /**
         * The Markdown of the part of one line shown between visible offsets start..end: a part that starts inside **bold**
         * comes out as **...** and a link keeps its address. A part that does not start at the line's start leaves the
         * heading / list / quote marker behind (it was not selected). null: a table, a fence, or lineOfParts' null;
         * the caller then copies the words shown.
         *
         * pics: {from, to}, the pictures before the part and up to its end. A picture has no
         * characters, so offsets alone cannot say whether it was selected ("b![](p)" copied from "ab![](p)cd" lost the picture).
         *
         * across: { index, opened, closed }, the line's number, and whether what comes before (after) it comes too, with the
         * mark of a bold that runs on. Without it the part has marks of its own.
         */
        function partialLineMarkdown(raw, start, end, pics, across) {
            if (raw.indexOf('\n') >= 0) return pics ? null : partialCellMarkdown(raw, start, end);
            const line = lineOfText(raw, across ? across.index : -1);
            const part = partOfLine(line, placeAt(line, { offset: start, things: pics ? pics.from : start ? null : 0 }), placeAt(line, { offset: end, things: pics && pics.to }),
                { open: !across || !across.opened, close: !across || !across.closed });
            return part.shown || part.pics ? lineOfParts([part], start || (pics && pics.from) ? null : line) : '';
        }

        /** The same for a part of one table cell; null when it is not in one, or the cell does not read the same as a line (<br>). */
        function partialCellMarkdown(raw, start, end) {
            const table = parseTableMarkdown(raw);
            if (!table) return null;
            const el = document.createElement('div');
            renderBlockPreview(el, raw);
            const at = tableCellMap(el).find(function (c) { return start >= c.start && end <= c.start + c.len; });
            const cell = at && (at.row ? table.rows[at.row - 1] : table.header)[at.col];
            if (!cell) return null;
            const line = document.createElement('div');
            renderBlockPreview(line, cell);
            return line.textContent === at.el.textContent ? partialLineMarkdown(cell, start - at.start, end - at.start) : null;
        }

        // ---- Deleting across a table or code block edge (0.20.9, Ed: "like normal apps") ----
        //
        // A delete that started or ended inside a table joined the rest of the table into the
        // first line as words. Word and Google Docs never merge across a table edge: the text
        // outside is deleted, rows wholly inside the selection go, and the row where the
        // selection ends keeps its shape with the selected cells emptied. Same here, and the
        // same for a code block (only its selected code goes). The two ends stay two blocks.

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
            return tzCodeBlock(lines[0], kept, closed ? lines[lines.length - 1] : null);
        }

        function isTableRaw(raw) { const l = String(raw).split('\n'); return l.length >= 2 && /^\s*\|/.test(l[0]) && /^\s*\|?\s*:?-/.test(l[1]); }
        function isFenceRaw(raw) { return tzFenceRaw(raw); }

        /**
         * The blocks that replace lines A..F when either end is in a table or code block, or
         * null when neither is (the ordinary join then applies).
         */
        function piecesAcrossBlockEdge(rawA, prefix, rawF, suffix, from, to, aPics, fPics) {
            rawA = String(rawA == null ? '' : rawA);
            rawF = String(rawF == null ? '' : rawF);
            const aBlock = isTableRaw(rawA) || isFenceRaw(rawA);
            const fBlock = isTableRaw(rawF) || isFenceRaw(rawF);
            if (!aBlock && !fBlock) return null;
            const aOff = String(prefix || '').length;
            const elF = drawnOffPage(rawF, to), visF = elF.textContent || '', allF = elF.querySelectorAll('img').length;
            const fOff = Math.max(0, visF.length - String(suffix || '').length);
            let head;
            if (isTableRaw(rawA)) head = trimTableAt(rawA, aOff, 'start');
            else if (isFenceRaw(rawA)) head = trimFenceAt(rawA, aOff, 'start');
            else head = aOff || aPics ? partialLineMarkdown(rawA, 0, aOff, { from: 0, to: aPics }, { index: from, opened: true }) : '';
            let tail;
            if (isTableRaw(rawF)) tail = trimTableAt(rawF, fOff, 'end');
            else if (isFenceRaw(rawF)) tail = trimFenceAt(rawF, fOff, 'end');
            else tail = !fOff && !fPics ? rawF : partialLineMarkdown(rawF, fOff, visF.length, { from: fPics, to: allF }, { index: to, closed: true });
            if (head == null || tail == null) return null;
            const pieces = [];
            if (head !== '') pieces.push(head);
            if (head !== '' && tail !== '') pieces.push('');          // a table needs a blank line from its neighbour
            if (tail !== '') pieces.push(tail);
            if (!pieces.length) pieces.push('');
            return pieces;
        }

        /**
         * The Markdown of line A up to the cut joined to line F from the cut, marks kept. A keeps its marker (a heading stays a
         * heading), as a delete across lines does in Source; with nothing of A kept, F keeps its own.
         * prefix, suffix: the letters kept of each. aPics, fPics: the pictures of A before the cut, which stay, and of F before its end, which go.
         * null: a table or a fence, or lineOfParts' null; the caller then joins what is shown.
         */
        function joinLinesKeepingMarks(rawA, prefix, rawF, suffix, from, to, aPics, fPics) {
            if (rawA.indexOf('\n') >= 0 || rawF.indexOf('\n') >= 0) return null;
            const a = lineOfText(rawA, from), f = lineOfText(rawF, to), at = f.shown.length - suffix.length;
            // Bold that runs through the whole of the first (last) line has its mark before (after) what goes.
            const through = function (l) { return l.marks.some(function (m) { return m.from === m.words && m.end === m.to; }); };
            if (a.shown.slice(0, prefix.length) !== prefix || f.shown.slice(Math.max(0, at)) !== suffix) return null;
            const none = !prefix && !aPics, runs = none && through(a), rest = partOfLine(f, placeAt(f, { offset: at, things: fPics }), null, { open: !runs, close: false });
            if (none && !at && !fPics && (runs || !f.marks.some(function (m) { return m.from === m.words; }))) return rawF;
            if (none) return lineOfParts([rest], f);
            const on = through(f) && !rest.marks.some(function (m) { return /^bold/.test(m.kind); });
            return lineOfParts([partOfLine(a, null, placeAt(a, { offset: prefix.length, things: aPics }), { open: false, close: !on }), rest], a);
        }

        /**
         * The edit that takes a selection across lines out: what is kept of its first and last line
         * becomes one line, marks and all. `spec` is the selection (multiLineSelection).
         */
        function joinAcrossLines(lines, spec) {
            const from = spec.fromIdx, to = spec.toIdx, suffix = String(spec.suffix || '');
            // Only spaces, or a bullet with only spaces: as the file has them.
            const words = lines[from].trim() ? lineParts(lines[from]).body : lines[from];
            const prefix = words.trim() ? String(spec.prefix || '') : words.slice(0, String(spec.prefix || '').length);
            const first = lines[from], last = lines[to], aPics = spec.headPics, fPics = spec.tailPics;
            let joined = joinLinesKeepingMarks(first, prefix, last, suffix, from, to, aPics, fPics);
            if (joined == null) {
                // A table or code block at one end joins as its words; an ordinary line keeps its marks.
                const part = function (raw, a, b, pics, across) { return raw.indexOf('\n') < 0 ? partialLineMarkdown(raw, a, b, pics, across) : null; };
                const head = ((prefix || aPics) && part(first, 0, prefix.length, { from: 0, to: aPics }, { index: from, opened: true })) || prefix;
                let tail = suffix;
                const end = last.indexOf('\n') < 0 ? lineEndPoint(to, true) : null;
                if (end && (suffix || end.pics > fPics)) {
                    const n = end.offset, mark = splitInlineFormatPrefix(last).prefix;
                    const md = part(last, n - suffix.length, n, { from: fPics, to: end.pics }, { index: to, closed: true });
                    if (md != null) tail = md;
                    // Its own marker stays behind when it joins another line.
                    if (head && mark && mark.trim() && tail.indexOf(mark) === 0 && suffix.indexOf(mark.trim()) !== 0) tail = tail.slice(mark.length);
                } else if (!end) tail = tail.replace(/[\r\n\t]+/g, ' ').replace(/\s+$/, '');
                joined = concatMarkdown(head, tail);
            }
            joined = coerceBlockRaw(joined);
            // A first line of only spaces: they stay, unless a bullet or heading comes up to them.
            let offset = prefix.length;
            if (offset && joined && !aPics && !prefix.trim() && !first.trim() && !/^[ \t]/.test(joined)) {
                if (splitInlineFormatPrefix(joined).prefix) offset = 0;
                else joined = prefix + joined;
            }
            const pieces = piecesAcrossBlockEdge(first, prefix, last, suffix, from, to, aPics, fPics);
            const cols = splitRawTableRow(last.split('\n')[0]).length;
            return {
                from: from, to: to, reload: true, lines: pieces || [joined],
                // Nothing before the cut, and it ended in a table: the caret is in that cell. The rows
                // between the header and the cell's own went with the cut.
                caret: pieces && pieces.length === 1 && !prefix && !aPics && spec.endCell >= 0
                    ? { line: from, cell: spec.endCell < cols ? spec.endCell : cols + spec.endCell % cols, tail: suffix.length } : { line: from, offset: offset, pics: aPics, cell: spec.startCell >= 0 ? spec.startCell : undefined }
            };
        }
