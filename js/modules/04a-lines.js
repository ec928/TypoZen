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
         * A line drawn off the page, as the page draws it: line `index` of the document, or, with `like`, text with the bold
         * running on that `like` has. Drawn as if it stood alone, "runs on** and more" had two characters more than on the page,
         * and Copy took the wrong letters (2026-12-29).
         */
        function drawnOffPage(raw, index, like, across) {
            const el = document.createElement('div');
            el.className = 'block';
            el.setAttribute('data-raw', raw);
            if (index >= 0) el.setAttribute('data-model-index', String(index));
            if (across) el._tzAcross = across;
            if (like) el._tzAcross = { pre: !!like.querySelector('[data-md-opened-before]'), post: !!like.querySelector('[data-md-closed-after]') };
            renderBlockPreview(el, raw);
            return el;
        }
        /** Bold that ran on from a line before (or to a later one) no longer does: this line has the mark now. */
        function ownBoldMark(el, name) {
            el.querySelectorAll('[' + name + ']').forEach(function (b) { b.removeAttribute(name); });
        }

        /** Merge neighbouring inline elements that mean the same (bold next to bold, a link
         *  next to the same link), so a line put back together does not save as **a****b**. */
        function mergeAdjacentInline(root, tags) {
            const allow = tags || /^(STRONG|B|EM|I|CODE|DEL|S|STRIKE|MARK|U|A)$/;
            const same = function (a, b) {
                if (!a || !b || a.nodeType !== 1 || b.nodeType !== 1 || a.tagName !== b.tagName) return false;
                if (!allow.test(a.tagName)) return false;
                if ((a.getAttribute('data-mark') || '') !== (b.getAttribute('data-mark') || '')) return false;
                if (a.tagName === 'A' && a.getAttribute('href') !== b.getAttribute('href')) return false;
                return true;
            };
            const walk = function (el) {
                let n = el.firstChild;
                while (n) {
                    const next = n.nextSibling;
                    if (same(n, next)) {
                        while (next.firstChild) n.appendChild(next.firstChild);
                        n.toggleAttribute('data-md-closed-after', next.hasAttribute('data-md-closed-after'));
                        next.remove();
                        continue;   // compare n with its new neighbour
                    }
                    if (n.nodeType === 1 && n.tagName !== 'PRE') walk(n);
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
            const r = insertMarkdownIntoLine(a, 1e9, b);   // the end of a (| 0 safe, unlike MAX_SAFE_INTEGER)
            return r ? r.raw : a + b;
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
         * Line `raw` with Markdown `pasted` inserted at visible offset `off` (or replacing
         * `[off, endOff)` when `endOff > off`), each part keeping its own marks.
         * at: { from, to }, the line's pictures before the place, and before the end of what is replaced.
         * Returns { raw, addedLength } or null (a table or fence line, or a result that
         * does not read as the line with the paste in it).
         */
        function insertMarkdownIntoLine(raw, off, pasted, endOff, index, at) {
            raw = String(raw == null ? '' : raw);
            pasted = String(pasted == null ? '' : pasted);
            if (raw.indexOf('\n') >= 0 || pasted.indexOf('\n') >= 0) return null;
            const unwrap = function (nodes) {
                while (nodes.length === 1 && nodes[0].nodeType === 1
                       && (/^(P|H[1-6]|BLOCKQUOTE|LI|UL|OL|DIV)$/.test(nodes[0].tagName) || nodes[0].classList.contains('task-text'))) {
                    nodes = Array.from(nodes[0].childNodes);
                }
                return nodes;
            };
            const el = drawnOffPage(raw, index);
            const pics = at ? el.querySelectorAll('img').length - (at.to - at.from) : endOff > off ? -1 : el.querySelectorAll('img').length;
            const vis = el.textContent || '';
            const atEnd = off > vis.length;                   // past a picture there too
            off = Math.max(0, Math.min(off | 0, vis.length));
            endOff = endOff != null ? Math.max(off, Math.min(endOff | 0, vis.length)) : off;
            const leadSp = (/^[ \t\u00a0]+/.exec(pasted) || [''])[0].replace(/\u00a0/g, ' ');
            const trailSp = (/[ \t\u00a0]+$/.exec(pasted) || [''])[0].replace(/\u00a0/g, ' ');
            // In the middle of a bold that runs through the whole line: put in as words, which take the bold as typing does.
            if (el.querySelector('[data-md-opened-before][data-md-closed-after]')) return null;
            const p = drawnOffPage(pasted);
            const pastedPics = p.querySelectorAll('img').length;
            const pNodes = unwrap(Array.from(p.childNodes));
            // Rendered, those spaces are no-break spaces: read them as spaces, or each edge
            // space was added a second time.
            const pVis = (p.textContent || '').replace(/ /g, ' ');
            if (leadSp && !pVis.startsWith(leadSp)) pNodes.unshift(document.createTextNode(leadSp));
            if (trailSp && !pVis.endsWith(trailSp)) pNodes.push(document.createTextNode(trailSp));
            const pastedVis = pNodes.map(function (n) { return n.textContent || ''; }).join('');
            if (!pastedVis) return null;
            if (endOff > off || (at && at.to > at.from)) {
                const pcA = pointForOffset(el, off, at && at.from);
                const pcB = pointForOffset(el, endOff, at && at.to);
                if (!pcA || !pcB) return null;
                const delRange = document.createRange();
                delRange.setStart(pcA.node, pcA.offset);
                delRange.setEnd(pcB.node, pcB.offset);
                delRange.deleteContents();
            }
            const pc = atEnd ? { node: el, offset: el.childNodes.length } : pointForOffset(el, off, at && at.from);
            if (!pc) return null;
            const tailRange = document.createRange();
            tailRange.setStart(pc.node, pc.offset);
            tailRange.setEnd(el, el.childNodes.length);
            const rest = tailRange.extractContents();
            dropEmptyMarks(rest);
            dropEmptyMarks(el);
            // Bold cut in two by it: the first half ends here, and the second begins.
            const inBoth = function (name) { return el.querySelector('[' + name + ']') && rest.querySelector('[' + name + ']'); };
            if (inBoth('data-md-opened-before')) ownBoldMark(rest, 'data-md-opened-before');
            if (inBoth('data-md-closed-after')) ownBoldMark(el, 'data-md-closed-after');
            const tailNodes = unwrap(Array.from(rest.childNodes));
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
            dropEmptyMarks(el);
            mergeAdjacentInline(el);
            let md = null;
            md = blockHtmlToMarkdown(el);
            if (md == null) return null;
            const check = drawnOffPage(String(md), -1, el);
            const plainSp = function (t) { return String(t || '').replace(/\u00a0/g, ' '); };   // an edge space is drawn as a no-break one
            if (plainSp(check.textContent) !== plainSp(vis.slice(0, off) + pastedVis + vis.slice(endOff))) return null;
            // A picture is not in that text: lines pasted after one deleted it.
            if (pics >= 0 && check.querySelectorAll('img').length !== pics + pastedPics) return null;
            return { raw: String(md), addedLength: pastedVis.length };
        }

        /**
         * Takes out bold, links and so on with nothing left in them. Cutting the words after a caret at the
         * start of "**The Focus:** text" leaves an empty <strong>, which saved as "****" and hid a heading's
         * or list's marker from structuralMarkerOnly.
         */
        function dropEmptyMarks(el) {
            const marks = el.querySelectorAll('strong, b, em, i, del, s, strike, code, mark, u, a:not([id]):not([name])');
            for (let i = marks.length - 1; i >= 0; i--) {
                if (!marks[i].textContent && !marks[i].querySelector('img, br, input') && !marks[i].closest('pre')) marks[i].remove();
            }
        }

        /** Takes out what a drawn line shows before a point, its first word or picture on. False when it shows nothing. */
        function deleteBefore(el, point) {
            const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode(), img = el.querySelector('img'), head = document.createRange();
            if (!text && !img) return false;
            if (img && (!text || (img.compareDocumentPosition(text) & 4))) head.setStartBefore(img); else head.setStart(text, 0);
            head.setEnd(point.node, point.offset);
            head.deleteContents();
            return true;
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
         *
         * across: { index, opened, closed }, the line's number, and whether what comes before (after) it comes too, with the
         * mark of a bold that runs on. Without it the part has marks of its own.
         */
        function partialLineMarkdown(raw, start, end, pics, across) {
            raw = String(raw == null ? '' : raw);
            if (raw.indexOf('\n') >= 0) return pics ? null : partialCellMarkdown(raw, start, end);
            const el = drawnOffPage(raw, across ? across.index : -1);
            const vis = el.textContent || '';
            start = Math.max(0, Math.min(start | 0, vis.length));
            end = Math.max(start, Math.min(end | 0, vis.length));
            const want = vis.slice(start, end);
            const kept = pics ? pics.to - pics.from : 0;
            if (!want && !kept) return '';
            const pe = pointForOffset(el, end, pics && pics.to);
            const tail = document.createRange();
            tail.setStart(pe.node, pe.offset);
            tail.setEnd(el, el.childNodes.length);
            tail.deleteContents();
            if ((start > 0 || (pics && pics.from > 0)) && !deleteBefore(el, pointForOffset(el, start, pics && pics.from))) return null;
            dropEmptyMarks(el);
            if (!across || !across.opened) ownBoldMark(el, 'data-md-opened-before');
            if (!across || !across.closed) ownBoldMark(el, 'data-md-closed-after');
            let md = null;
            md = blockHtmlToMarkdown(el);
            if (md == null) return null;
            md = String(md);
            if (start > 0) md = md.replace(/^[ \t]*(#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+(?:\[[ xX]?\][ \t]+)?|\d+[.)][ \t]+)/, '');
            // The serializer drops a line's leading space. Here it is part of what was selected, and
            // without it the check below failed: " a **b**" copied from mid-line lost its bold.
            const lead = start > 0 ? /^[ \t\u00a0]*/.exec(want)[0].replace(/\u00a0/g, ' ') : '';
            if (lead) md = md.replace(/^[ \t]+/, '');
            const check = drawnOffPage(md, -1, el);
            if (pics && check.querySelectorAll('img').length !== kept) return null;
            return sameVisibleText(check.textContent, want.slice(lead.length)) ? lead + md : null;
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
            return sameVisibleText(line.textContent, at.el.textContent) ? partialLineMarkdown(cell, start - at.start, end - at.start) : null;
        }

        // ---- Deleting across a table or code block edge (0.20.9, Ed: "like normal apps") ----
        //
        // A delete that started or ended inside a table joined the rest of the table into the
        // first line as words. Word and Google Docs never merge across a table edge: the text
        // outside is deleted, rows wholly inside the selection go, and the row where the
        // selection ends keeps its shape with the selected cells emptied. Same here, and the
        // same for a code block (only its selected code goes). The two ends stay two blocks.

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
         * aPics, fPics: the pictures of A before the cut, which stay, and of F before its end, which go.
         *
         * Returns null when the result's visible text and pictures are not exactly those, or for
         * a table or a fence; the caller then joins the visible text as before.
         */
        function joinLinesKeepingMarks(rawA, prefix, rawF, suffix, from, to, aPics, fPics) {
            rawA = String(rawA == null ? '' : rawA);
            rawF = String(rawF == null ? '' : rawF);
            prefix = String(prefix || '');
            suffix = String(suffix || '');
            if (rawA.indexOf('\n') >= 0 || rawF.indexOf('\n') >= 0) return null;
            const a = drawnOffPage(rawA, from), f = drawnOffPage(rawF, to);
            // Bold that runs through the whole of the first (last) line has its mark before (after) what goes.
            const THROUGH = '[data-md-opened-before][data-md-closed-after]', from1 = !!a.querySelector(THROUGH), past = !!f.querySelector(THROUGH);
            const visA = a.textContent || '', visF = f.textContent || '';
            if (visA.slice(0, prefix.length) !== prefix) return null;
            if (suffix && visF.slice(visF.length - suffix.length) !== suffix) return null;
            if (suffix.length > visF.length) return null;
            const fOff = visF.length - suffix.length, after = f.querySelectorAll('img').length - fPics;

            // Nothing of A is kept (the selection started at the start of its line): line F
            // keeps its own structure and marks, as deleting whole lines does in Source.
            if (!prefix.length && !aPics) {
                const opened = !from1 && !!f.querySelector('[data-md-opened-before]');
                if (opened) ownBoldMark(f, 'data-md-opened-before');
                if (fOff === 0 && !fPics && !opened) return rawF;
                if (!deleteBefore(f, pointForOffset(f, fOff, fPics))) return null;
                // The bold (or code, or link) all of whose words went: "****" was left in the file.
                dropEmptyMarks(f);
                let md0 = null;
                md0 = blockHtmlToMarkdown(f);
                if (md0 == null) return null;
                const check0 = drawnOffPage(String(md0), -1, f);
                return sameVisibleText(check0.textContent, suffix) && check0.querySelectorAll('img').length === after ? String(md0) : null;
            }

            // A: keep what is before the caret.
            const pa = pointForOffset(a, prefix.length, aPics);
            const ra = document.createRange();
            ra.setStart(pa.node, pa.offset);
            ra.setEnd(a, a.childNodes.length);
            ra.deleteContents();

            // F: what is after the caret, marks and all; F's own structure stays behind.
            let nodes = [];
            if (suffix.length || after) {
                const pf = pointForOffset(f, fOff, fPics);
                const rf = document.createRange();
                rf.setStart(pf.node, pf.offset);
                rf.setEnd(f, f.childNodes.length);
                const frag = rf.extractContents();
                ownBoldMark(frag, 'data-md-opened-before');
                dropEmptyMarks(frag);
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
            if (!past || nodes.some(function (n) { return n.nodeType === 1 && (n.matches('strong') || n.querySelector('strong')); })) ownBoldMark(a, 'data-md-closed-after');
            // Append inside A's line, after any inline mark the caret was in.
            let host = a;
            while (host.children.length === 1 && host.firstElementChild
                   && /^(P|H[1-6]|BLOCKQUOTE|LI|DIV)$/.test(host.firstElementChild.tagName)) {
                host = host.firstElementChild;
            }
            const textHost = host.querySelector('.task-text') || host;
            nodes.forEach(function (nd) { textHost.appendChild(nd); });
            dropEmptyMarks(a);
            mergeAdjacentInline(a);
            let md = null;
            md = blockHtmlToMarkdown(a);
            if (md == null) return null;
            // The words must be exactly what the reader kept; otherwise do not trust the marks.
            const check = drawnOffPage(String(md), -1, a);
            if (!sameVisibleText(check.textContent, prefix + suffix) || check.querySelectorAll('img').length !== aPics + after) return null;
            return String(md);
        }

        /**
         * The edit that takes a selection across lines out: what is kept of its first and last line
         * becomes one line, marks and all. `spec` is the selection (multiLineSelection).
         */
        function joinAcrossLines(lines, spec) {
            const from = spec.fromIdx, to = spec.toIdx, suffix = String(spec.suffix || '');
            // Only spaces, or a bullet with only spaces, are drawn with no-break ones: as the file has them.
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
