// TypoZen module: 04e-view-caret.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// The caret carried to another view, column layout or tab, as offsets in the Markdown.

        // ---- The caret across a change of view (Ed, 2026-12-23) ----
        //
        // The view and the caret are two things. A switch between Preview and Source keeps the
        // line at the top of the view at the top, and it used to put the caret on that line as
        // well: a click after "Scanned pages are read." on line 209, then Source, moved the
        // caret to line 203. The caret now goes to the same character in the other view, and
        // one that is off screen stays off screen, with nothing scrolled to it.
        //
        // Between the views it is a place in the file: an offset in the Markdown.

        /** Another document: a caret in the last one is not put back in it. A tab's own waits for its text. */
        function noteFreshDocumentForCaret() {
            _caretDocGen++;
            _sel = null;
            if (_heldViewCaret && _heldViewCaret.tab == null) _heldViewCaret = null;
        }

        /**
         * Each tab keeps its caret (0.33.6). The host asks for it when a tab is left (tzTabCaret:
         * two offsets in the file, "" when there is none) and sends it back with the text
         * (caret_at:). It was lost: the next letter went to the line at the top of the view, or
         * to where the caret had been in the other document. Put back without scrolling; the
         * view has its own place (resume_at), and a key or click here meanwhile wins.
         */
        let _tabCaretInput = 0;
        window.tzTabCaret = function () {
            if (state.mode !== 'source' && !editor.isContentEditable) return '';
            const c = takeViewCaret(state.mode === 'source' ? '' : DocumentModel.toMarkdown());
            return c ? c.a + ',' + c.f : '';
        };
        ['keydown', 'mousedown'].forEach(function (type) {
            window.addEventListener(type, function (e) {
                if (e.type === 'keydown' && (/^(Control|Shift|Alt|Meta)$/.test(e.key) || (e.ctrlKey && e.key === 'Tab'))) return;
                _tabCaretInput++;
            }, true);
        });
        function setTabCaret(spec) {
            const m = /^(\d+),(\d+)$/.exec(spec || '');
            _heldViewCaret = m ? { a: +m[1], f: +m[2], tab: _tabCaretInput } : null;
        }
        /** True when the reader has typed or clicked since this tab's caret was put back. */
        function tabCaretOvertaken() { return !!_heldViewCaret && _heldViewCaret.tab != null && _heldViewCaret.tab !== _tabCaretInput; }
        function applyTabCaret() {
            const t = _heldViewCaret;
            if (window._isFetching || pageFocusBelongsElsewhere()) return;
            if (DocumentModel.kind === 'epub' || window.tzPdfActive) return;
            if (state.mode !== 'source' && !editor.isContentEditable) return;
            if (!t || t.tab == null) {
                if (state.mode !== 'source') { keyboardToText(); startCaret(); }   // none of its own yet
                return;
            }
            if (tabCaretOvertaken()) return;
            const md = state.mode === 'source' ? sourceEditor.value : DocumentModel.toMarkdown();
            holdViewCaret({ a: Math.min(t.a, md.length), f: Math.min(t.f, md.length) }, md, 0);
            _heldViewCaret.seen = false;
            _heldViewCaret.tab = t.tab;
            settleHeldViewCaret();
            placeHeldViewCaret(_heldViewCaret);
        }

        /**
         * Where each visible character of a line stands in its Markdown. A list of runs, one for
         * a line, one per cell for a table: { from, to } in the raw text, { shown, len } in the
         * visible text, and `at`, the raw index of each visible character (null: one for one).
         * `spans`: its marks and pictures (readAsDrawn).
         * `pics` of the list: where each picture of the line stands in the raw text, { from, to }.
         */
        function visibleRunsOfRaw(raw, index) {
            raw = String(raw == null ? '' : raw);
            const runs = textRunsOfRaw(raw, index);
            runs.pics = [];
            runs.forEach(function (run) {
                run.spans.forEach(function (s) { if (s.kind === 'image') runs.pics.push({ from: s.from, to: s.to }); });
            });
            runs.pics.sort(function (p, q) { return p.from - q.from; });
            return runs;
        }

        /**
         * raw[from..to] as it is drawn: `plain`, the letters shown, `at`, where each stands in raw, and `spans`, its marks: what is
         * between them is words..end, and they are `open` and `close`. A bold that began on a line before (wrap.pre) or ends on
         * a later one (wrap.post) has that mark at the line's edge, as inlineAcross draws it, taking no room in raw.
         */
        function readAsDrawn(raw, from, to, wrap) {
            const body = raw.slice(from, to), lead = /^\s*/.exec(body)[0].length, end = Math.max(lead, body.trimEnd().length);
            const pre = wrap && wrap.pre ? '**' : '', post = wrap && wrap.post ? '**' : '';
            const read = scanInlineMarkdown(body.slice(0, lead) + pre + body.slice(lead, end) + post + body.slice(end), { offsets: true });
            const place = function (i) {
                i -= Math.max(0, Math.min(pre.length, i - lead));
                return from + i - Math.max(0, Math.min(post.length, i - end));
            };
            return { plain: read.plain, at: read.plainToRaw.map(place), spans: read.spans.map(function (s) {
                return { kind: s.kind, from: place(s.openStart), words: place(s.openEnd), end: place(s.closeStart), to: place(s.closeEnd) };
            }) };
        }

        function textRunsOfRaw(raw, index, seen) {
            const lines = raw.split('\n');
            if (tzFenceOpen(lines[0])) {
                const from = Math.min(raw.length, lines[0].length + 1);
                const code = lines.slice(1, tzFenceRawClosed(raw) ? lines.length - 1 : lines.length).join('\n');
                return [{ from: from, to: from + code.length, shown: 0, len: code.length, at: null, spans: [] }];
            }
            if (lines.length > 1 && lines[0].indexOf('|') >= 0) {
                const cells = tableRunsOfRaw(raw, lines);
                if (cells) return cells;
            }
            // Its marker by the one rule it is drawn by: "1.text" is an item, and was counted with its number (2026-12-31).
            const shown = seen == null ? visibleTextOfModelLine(index) : seen, all = DocumentModel.blocks, rule = isThematicBreakLine(raw), parts = lineParts(raw);
            let from = rule ? 0 : parts.pre.length, to = raw.length - (rule ? 0 : parts.post.length);
            if (rule || calloutTypeOfRaw(raw)) {
                // A callout's title is drawn as it is typed, marks and all; one with no title shows its kind.
                if (!rule) { from = /^>\s*\[![A-Za-z]+\]\s*/.exec(raw)[0].length; to = Math.max(from, raw.trimEnd().length); }
                const each = Array.from({ length: Math.max(shown.length, to - from) }, function (c, n) { return Math.min(from + n, to - 1); });
                return [{ from: from, to: to, shown: 0, len: shown.length, at: each, spans: [] }];
            }
            const wrap = all[index] && all[index].raw === raw ? boldAcrossAt(function (i) { return all[i].raw; }, all.length, index) : null;
            let read = readAsDrawn(raw, from, to, wrap);
            if (read.plain !== shown) read = readAsDrawn(raw, from, to);           // drawn as it is written
            const at = read.plain === shown ? read.at : rawIndexOfVisible(raw.slice(from, to), from, shown);
            return [{ from: from, to: to, shown: 0, len: shown.length, at: at, spans: read.spans }];
        }

        function tableRunsOfRaw(raw, lines) {
            if (!parseTableMarkdown(raw)) return null;
            const el = document.createElement('div');
            el.className = 'block';
            renderBlockPreview(el, raw);
            const map = tableCellMap(el);
            if (!map.length) return null;
            // The lines the table is drawn from; the second is the row of dashes, not drawn.
            const rows = [];
            let start = 0;
            for (let i = 0; i < lines.length; i++) {
                if (lines[i].trim().indexOf('|') === 0) rows.push({ start: start, text: lines[i] });
                start += lines[i].length + 1;
            }
            rows.splice(1, 1);
            const cellsOf = rows.map(function (row) {
                const out = [], t = row.text;
                let open = t.indexOf('|') + 1;
                for (let i = open; i <= t.length; i++) {
                    if (i < t.length && (t.charAt(i) !== '|' || t.charAt(i - 1) === '\\')) continue;
                    const cell = t.slice(open, i);
                    if (i < t.length || cell.trim()) {
                        const lead = cell.trim() ? cell.match(/^\s*/)[0].length : Math.min(1, cell.length);
                        out.push({ from: row.start + open + lead, to: row.start + open + lead + cell.trim().length });
                    }
                    open = i + 1;
                }
                return out;
            });
            return map.map(function (m, k) {
                const c = cellsOf[m.row] && cellsOf[m.row][m.col];
                // A short row is drawn with empty cells it does not have: the end of the row.
                const end = rows[m.row] ? rows[m.row].start + rows[m.row].text.length : raw.length;
                const run = { from: c ? c.from : end, to: c ? c.to : end, shown: m.start, len: m.len, cell: k };
                run.spans = readAsDrawn(raw, run.from, run.to).spans;
                run.at = rawIndexOfVisible(raw.slice(run.from, run.to), run.from, m.el.textContent || '', true);
                return run;
            });
        }

        /** The line breaks written in a cell. In code, "<br>" is letters. */
        function cellBreaks(body) {
            const out = [];
            if (body.indexOf('<') < 0) return out;
            const code = scanInlineMarkdown(body, { offsets: true }).spans.filter(function (s) { return s.kind === 'code'; });
            body.replace(/<br\s*\/?>/gi, function (m, off) { if (!code.some(function (s) { return s.openStart < off && off < s.closeEnd; })) out.push({ from: off, to: off + m.length }); });
            return out;
        }

        /** Those of `ix`, places in a table cell's Markdown, that are shown: not a line break's tag, nor the \ before a |. */
        function shownInCell(body, ix) {
            const drop = {};
            body.replace(/\\(?=\|)/g, function (m, off) { drop[off] = true; return m; });
            cellBreaks(body).forEach(function (t) { for (let i = t.from; i < t.to; i++) drop[i] = true; });
            return ix.filter(function (i) { return !drop[i]; });
        }

        function rawIndexOfVisible(body, base, shown, inCell) {
            let ix = scanInlineMarkdown(body, { offsets: true }).plainToRaw;
            if (!inCell && ix.length === shown.length) return ix.map(function (i) { return base + i; });
            if (inCell) ix = shownInCell(body, ix);
            const was = ix.map(function (i) { return body.charAt(i); }).join(''), now = shown;
            const n = now.length, k = ix.length, max = Math.min(n, k);
            let pre = 0, post = 0;
            while (pre < max && was.charAt(pre) === now.charAt(pre)) pre++;
            while (post < max - pre && was.charAt(k - 1 - post) === now.charAt(n - 1 - post)) post++;
            const at = [];
            for (let i = 0; i < n; i++) {
                const j = i < pre ? i : (i >= n - post ? k - (n - i) : Math.min(i, k - post - 1));
                at.push(base + (j >= 0 && j < k ? ix[j] : (k ? ix[0] : 0)));
            }
            return at;
        }

        /**
         * A visible offset in a line, as an offset in its Markdown: just after the character before it, and with `pics`, the
         * pictures before the place, on that side of them. Without, a caret after a picture came back from Source before it (2026-12-29).
         */
        function rawOffsetOfVisible(runs, off, pics) {
            const at = rawOffsetOfText(runs, off), last = pics && runs.pics[pics - 1], next = pics != null && runs.pics[pics];
            return last && at < last.to ? last.to : next && at > next.from ? next.from : at;
        }

        function rawOffsetOfText(runs, off) {
            let run = runs[0];
            for (let i = 1; i < runs.length && runs[i].shown <= off; i++) run = runs[i];
            const o = Math.max(0, Math.min(run.len, off - run.shown));
            if (o === 0) return run.from;
            if (o === run.len) return run.to;
            return run.at ? run.at[o - 1] + 1 : run.from + o;
        }

        /** The reverse: { off, pics } in the visible text, and for a table { cell, inCell }. */
        function visibleOffsetOfRaw(runs, rel) {
            let run = runs[0];
            for (let i = 1; i < runs.length && runs[i].from <= rel; i++) run = runs[i];
            let o = 0;
            if (rel >= run.to) o = run.len;
            else if (rel > run.from) {
                if (!run.at) o = rel - run.from;
                else while (o < run.len && run.at[o] < rel) o++;
            }
            return { off: run.shown + o, pics: runs.pics.filter(function (p) { return p.to <= rel; }).length, cell: run.cell, inCell: o };
        }

        /** The caret of the view being left, as offsets { a, f } in `md`; null when it has none. */
        function takeViewCaret(md, pts) {
            if (state.mode === 'source') {
                const s = sourceEditor.selectionStart | 0, e = sourceEditor.selectionEnd | 0;
                return sourceEditor.selectionDirection === 'backward' ? { a: e, f: s } : { a: s, f: e };
            }
            pts = currentSelection() || pts;
            if (!pts || startCaretStands()) return null;
            // Not moved since the last switch put it there: the very place it came from,
            // so there and back is no change even in the middle of a link's address.
            const h = _heldViewCaret;
            if (h && h.pts && h.md === md && sameSpot(h.pts.a, pts.a) && sameSpot(h.pts.f, pts.f)) return { a: h.a, f: h.f };
            const raw = function (p) {
                const b = DocumentModel.blocks[p.index];
                const at = sourceOffsetAtHardLine(md, modelBlockStartLine(p.index));
                return Math.min(md.length, at + rawOffsetOfVisible(visibleRunsOfRaw(b.raw, p.index), p.offset, p.pics));
            };
            const a = raw(pts.a);
            return { a: a, f: sameSpot(pts.a, pts.f) ? a : raw(pts.f) };
        }

        /**
         * The caret a change of view is carrying: restoreStickyDocumentLine puts it back each
         * time it puts the view back, which a switch does over several frames. It stands for
         * that switch only -- not after a click or key, another load, or a jump elsewhere (readerMoved).
         * Never by the clock: a slow PC lost the caret (2026-12-30).
         */
        let _heldViewCaret = null;
        function holdViewCaret(caret, md, viewLine) {
            _heldViewCaret = caret ? { a: caret.a, f: caret.f, md: md, line: viewLine | 0,
                seen: viewCaretIsShown(), gen: null, caretGen: window.__tzCaretGen || 0, pts: null } : null;
        }
        /** The same for a change of columns or Pages, where Preview stays and is laid out again. */
        function holdViewCaretForLayout() {
            const pts = currentSelection();
            _heldViewCaret = null;
            if (!pts || startCaretStands()) return;
            flushActiveBlockToRaw();
            const md = DocumentModel.toMarkdown();
            holdViewCaret(takeViewCaret(md, pts), md, 0);
        }
        function placeViewCaretAfterLayout() {
            if (!_heldViewCaret) return;
            settleHeldViewCaret();
            const h = _heldViewCaret;
            const place = function () { h.landing = _gotoBlockGen; if (heldViewCaretFor(h.line) === h) placeHeldViewCaret(h, true); };
            place();
            // Pages settle on their page over a few frames; keepCarriedCaretShown handles the late turn.
            laterHere(place, null, 'caret');
        }

        /** Is the caret drawn inside the visible text area? */
        function viewCaretIsShown() {
            if (state.mode === 'reader') return false;      // it draws none: a page there was turned back to a cursor nobody saw
            // In Pages, the page: the next one starts in its margin.
            const box = (state.mode !== 'source' && isPaginatedLayout() ? editor : mainContainer).getBoundingClientRect();
            let r = null;
            if (state.mode === 'source') r = sourceEditor.view.coordsAtPos(sourceEditor.view.state.selection.main.head);
            else {
                const sel = window.getSelection(), b = sel && sel.focusNode ? getAncestorBlock(sel.focusNode) : null;
                if (!b || !editor.contains(b)) return false;
                const at = document.createRange();
                at.setStart(sel.focusNode, sel.focusOffset);
                r = at.getClientRects()[0] || b.getBoundingClientRect();
            }
            return !!r && r.bottom > box.top + 2 && r.top < box.bottom - 2 && r.right > box.left - 2 && r.left < box.right + 2;
        }
        /** A caret that was on screen before the switch stays on screen: two pages hold more than Source shows. */
        function keepViewCaretShown(h, index) {
            if (!h.seen || state.mode === 'reader' || viewCaretIsShown()) return;
            if (state.mode === 'source') { sourceEditor.scrollToOffset(h.f, 40, 'nearest'); return; }
            const el = lineOnPage(index);
            // Its line can be the next range of a long document, which is not drawn.
            if (!el) { bringCaretBack(); return; }
            if (isPaginatedLayout()) { turnToPageOf(el, true); return; }
            const box = mainContainer.getBoundingClientRect(), r = el.getBoundingClientRect();
            mainContainer.scrollTop += r.top < box.top ? r.top - box.top - 40 : Math.min(r.top - box.top - 40, r.bottom - box.bottom + 40);
        }
        /** The page was put back where reading was: the carried caret stays on screen all the same. */
        function keepCarriedCaretShown() {
            const h = _heldViewCaret;       // by the page turn it belongs to
            if (h && h.pts && h.landing === _gotoBlockGen && h.gen === (window.__tzPaintGen || 0)
                && h.caretGen === (window.__tzCaretGen || 0)) keepViewCaretShown(h, h.pts.f.index);
        }
        /** The switch has loaded what it loads: from here a new load ends it. */
        function settleHeldViewCaret() { if (_heldViewCaret) _heldViewCaret.gen = window.__tzPaintGen || 0; }
        function heldViewCaretFor(line) {
            const h = _heldViewCaret;
            return h && (h.line === (line | 0) || h.line === 0)
                && (h.gen === null || h.gen === (window.__tzPaintGen || 0))
                && h.caretGen === (window.__tzCaretGen || 0) ? h : null;
        }

        /** Put the carried caret in the view now shown, scrolling nothing. Its line when it is in view's reach, or 0. */
        function placeHeldViewCaret(h, noFocus) {
            if (state.mode === 'source') {
                if (!noFocus) keyboardToText();
                sourceEditor.setSelectionRange(Math.min(h.a, h.f), Math.max(h.a, h.f), h.f < h.a ? 'backward' : 'forward');
                keepViewCaretShown(h);
                return lineFromMarkdownOffset(h.md, h.f);
            }
            const point = function (pos) {
                const line = lineFromMarkdownOffset(h.md, pos);
                const index = modelLocationFromDocumentLine(line).blockIndex;
                const rel = pos - sourceOffsetAtHardLine(h.md, modelBlockStartLine(index));
                const p = visibleOffsetOfRaw(visibleRunsOfRaw(DocumentModel.blocks[index].raw, index), rel);
                return { index: index, line: line, offset: p.off, pics: p.pics, cell: p.cell == null ? -1 : p.cell };
            };
            const a = point(h.a), f = h.a === h.f ? a : point(h.f);
            h.pts = { a: a, f: f };
            if (!noFocus && editor.isContentEditable) keyboardToText();
            // Off the page it is remembered, and the next key brings it back (onKeyAfterCaretScrolledAway).
            const drawn = drawSelection(a, f);
            if (!h.seen) _quietCaret = _sel;
            if (!drawn) return 0;
            currentActiveBlock = null;
            updateActiveBlock();
            keepViewCaretShown(h, f.index);
            return f.line;
        }
