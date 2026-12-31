// TypoZen module: 05-blocks.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// A line of Markdown and its element on the page: made and drawn, and its text changed by typing.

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
            const active = document.activeElement;
            if (active === block || (block.contains && block.contains(active))) return true;
            if (editor && editor.contains && editor.contains(active)) {
                const sel = window.getSelection();
                if (sel && sel.anchorNode && block.contains(sel.anchorNode)) return true;
            }
            return false;
        }

        // Removed: isTableBlock. Nothing called it -- the places that ask whether a block
        // is a table ask the narrower question they actually need (serialisation checks
        // for a <table> child, the epub renderer walks one it already has).

        // ---- A line on the screen, and its text ---------------------------------------------

        /**
         * What a line shows, piece by piece, and where each piece stands in its text. This is how a place on the screen becomes a
         * place in the file, for a paragraph, a list, a cell and code alike.
         *   text    the line's Markdown (for code, the code alone), as the screen has it
         *   shown   the letters on the screen
         *   items   the pieces in order: { at, n } in `shown`, { from, to } in `text`, and the `run` they are in. A picture or a cell's
         *           <br> has n 0. A piece longer in the text than on the screen ("\\|") is one letter
         *   marks   bold, code, links: the marks are from..words and end..to, what is between them is words..end
         *   runs    where typing can go: the line without its marker, or each cell of a table
         *   bare    what is saved as long as nothing is typed: a callout with no title shows its kind, a code block with no line of
         *           code has no place for one, and neither has a rule (---)
         */
        function lineOf(raw, index, shown) {
            const line = { raw: raw, text: raw, shown: shown, items: [], marks: [], runs: [], drawn: shown }, rows = raw.split('\n');
            if (tzFenceOpen(rows[0])) {
                const closed = tzFenceRawClosed(raw), code = rows.slice(1, closed ? -1 : undefined);
                line.fence = { open: rows[0], close: closed ? rows[rows.length - 1] : null };
                if (!code.length) line.bare = raw;
                line.text = code.join('\n');
                line.runs = [{ from: 0, to: line.text.length }];
                if (line.text) line.items = [{ at: 0, n: line.text.length, from: 0, to: line.text.length, run: 0 }];
                return line;
            }
            if (calloutTypeOfRaw(raw) && /^\s*>\s*\[!\w+\]\s*$/.test(raw)) {
                line.bare = raw;
                line.text = raw = raw.trimEnd() + ' ' + shown;
            }
            if (isThematicBreakLine(raw)) line.bare = raw;
            const runs = textRunsOfRaw(raw, index, shown);
            line.cells = runs[0].cell != null;
            runs.forEach(function (run, r) {
                line.runs.push({ from: run.from, to: run.to });
                const things = run.spans.filter(function (s) { return s.kind === 'image'; }).map(function (s) { return { from: s.from, to: s.to, picture: true }; });
                if (line.cells) cellBreaks(raw.slice(run.from, run.to)).forEach(function (t) { things.push({ from: run.from + t.from, to: run.from + t.to }); });
                things.sort(function (a, b) { return a.from - b.from; });
                const thing = function (before, at) {
                    while (things.length && things[0].from < before) line.items.push(Object.assign(things.shift(), { at: at, n: 0, run: r }));
                };
                for (let i = 0; i < run.len; i++) {
                    let from = run.at ? run.at[i] : run.from + i, to = from + 1;
                    if (line.cells && raw[from] === '|' && raw[from - 1] === '\\') from--;
                    thing(from, run.shown + i);
                    addPiece(line.items, { at: run.shown + i, n: 1, from: from, to: to, run: r });
                }
                thing(Infinity, run.shown + run.len);
                run.spans.forEach(function (s) {
                    if (s.kind === 'image') return;
                    const mark = { from: s.from, words: s.words, end: s.end, to: s.to, tight: /^(?:strike|bold|italic|bolditalic)$/.test(s.kind), kind: s.kind };
                    // "***" is a bold with an italic in it.
                    const both = s.kind === 'bolditalic' && raw[s.from] === '*';
                    if (both) line.marks.push(Object.assign({}, mark, { kind: 'bold', words: s.words - 1, end: s.end + 1 }), Object.assign({}, mark, { kind: 'italic', from: s.words - 1, to: s.end + 1 }));
                    else line.marks.push(mark);
                });
            });
            line.marks.sort(outerFirst);
            // Two bolds that are written so, "**a****b**", stay two.
            const ends = new Set(line.marks.map(function (m) { return m.to; }));
            line.marks.forEach(function (m) { m.apart = m.to > m.from && ends.has(m.from); });
            return line;
        }

        /** The outer mark first, and first of all one that began on a line before. */
        function outerFirst(a, b) { return a.from - b.from || (a.from === a.words ? -1 : b.from === b.words ? 1 : b.to - a.to); }

        /** Line `index` of the document, or any Markdown, as a line that need not be on the page. */
        function lineOfText(raw, index) { return lineOf(raw, index, drawnOffPage(raw, index).textContent); }

        /** Pieces that go on from each other, on the screen and in the text, are one. */
        function addPiece(items, t) {
            const last = items[items.length - 1], plain = function (p) { return p.n && p.to - p.from === p.n; };
            if (last && last.run === t.run && plain(last) && plain(t) && last.to === t.from && last.at + last.n === t.at) { last.n += t.n; last.to = t.to; } else items.push(t);
        }

        /** The line of a block as it is drawn, or as typed since. `changed`: the screen has changed already, and it was not told. */
        function lineOnScreen(block, changed) {
            const raw = coerceBlockRaw(block.getAttribute('data-raw')), had = block._tzLine, index = DocumentModel.modelIndexOfEl(block);
            return had && had.raw === raw ? had : (block._tzLine = lineOf(raw, index, changed ? drawnOffPage(raw, index).textContent : block.textContent));
        }

        /**
         * A place on the screen as a place in the line: between which pieces (`k`, or `inside` piece k), and in the text `before`, right after
         * what is in front of it, and `after`, right before what follows. Marks can be between the two.
         */
        function placeInLine(line, node, offset) { return placeAt(line, pointInLine(node, offset)); }

        /** The same by numbers: after `offset` letters and `things` pictures (all there, if it does not say), in that cell. */
        function placeAt(line, p) {
            const items = line.items, most = p.things == null ? Infinity : p.things;
            let k = 0, things = 0;
            for (; k < items.length; k++) {
                const t = items[k];
                if (t.n ? t.at + t.n > p.offset : t.at > p.offset || things >= most) break;
                if (!t.n) things++;
            }
            const next = items[k], last = items[k - 1], inside = next && next.n && next.at < p.offset ? p.offset - next.at : 0;
            const run = p.cell != null ? Math.max(0, p.cell) : inside || !last ? next ? next.run : 0 : last.run, its = line.runs[run];
            const before = inside ? next.from + inside : last && last.run === run ? last.to : its.from;
            return { o: p.offset, k: k, inside: inside, run: run, before: before, after: inside ? before : next && next.run === run ? next.from : its.to };
        }

        /**
         * Beside a mark, which side of it new words are on: where the browser put them. Of the places between a and b in the text, the one
         * with the same marks round it as the words have on the screen. null: any will do.
         */
        function sideOfMarks(line, a, b, node) {
            const el = node && node.nodeType === 3 && node.parentElement;
            if (!el || a.before === b.after) return null;
            const seen = ['strong, b', 'em, i', 'del, s, strike', 'code', 'a'].map(function (q) { return !!el.closest(q); }).join();
            const at = [a.before, b.after];
            line.marks.forEach(function (m) { at.push(m.from, m.words, m.end, m.to); });
            const fits = function (x) {
                const round = line.marks.filter(function (m) { return m.words <= x && x <= m.end; }).map(function (m) { return m.kind; });
                return x >= a.before && x <= b.after && [/^bold/, /italic$/, /^strike$/, /^code$/, /^(?:image-)?link$/].map(function (re) { return round.some(function (k) { return re.test(k); }); }).join() === seen;
            };
            const x = at.find(fits);
            return x == null ? null : x;
        }

        /**
         * THE change inside a line: what is between places a and b goes, and `words` come in. A letter, a delete, a tab, a word from an
         * input method, a spelling put right, and a cell's line break are all this.
         * how: { side (sideOfMarks), thing (the words are a line break, not letters), typing (a bold just emptied waits for the next letter) }.
         */
        function changedLine(line, a, b, words, how) {
            const side = how && how.side, thing = how && how.thing;
            const text = line.text, items = [], cuts = [], seen = [];
            const piece = function (t, i, j) { return i || j < t.n ? { at: t.at + i, n: j - i, from: t.from + i, to: t.from + j, run: t.run } : Object.assign({}, t); };
            const add = function (t) { if (t.n || t.to > t.from) items.push(t); };
            line.items.forEach(function (t, k) {
                const i = k < a.k ? t.n : k === a.k ? a.inside : 0, j = k < b.k ? t.n : k === b.k ? b.inside : 0;
                if (k < a.k || k >= b.k && j <= i && !(k === a.k && i)) { add(Object.assign({}, t)); return; }
                if (i) add(piece(t, 0, i));
                if (j > i || (!t.n && k < b.k)) {
                    const gone = piece(t, i, j);
                    cuts.push([gone.from, gone.to]);
                    if (gone.n) seen.push([gone.at, gone.at + gone.n]);
                }
                if (j < t.n) add(piece(t, Math.max(i, j), t.n));
            });
            // Marks with nothing left between them go too. One that waits for the next letter is not saved (textOfLine).
            const x = side != null ? side : cuts.length ? cuts[0][0] : a.before, put = line.cells && !thing ? words.replace(/\|/g, '\\|') : words, holds = function (m) { return m.words <= x && x <= m.end; };
            const marks = line.marks.filter(function (m) {
                const inIt = function (q) { return q[0] < m.end && q[1] > m.words; };
                if (put && holds(m) || (m.words === m.end ? m.from < a.before || m.to > b.after : !cuts.some(inIt))) return true;       // not touched by this: "[](x)" elsewhere
                if (items.some(function (t) { return inIt([t.from, t.to]); })) return true;
                if (how && how.typing && m.tight && m.words < m.end && !put) return true;
                cuts.push([m.from, m.words], [m.end, m.to]);
                return false;
            });
            cuts.sort(function (p, q) { return p[0] - q[0]; });
            const less = function (list, pos) { return pos - list.reduce(function (n, c) { return n + Math.max(0, Math.min(c[1], pos) - c[0]); }, 0); };
            const without = function (s, list) { let out = '', at = 0; list.forEach(function (c) { out += s.slice(at, c[0]); at = Math.max(at, c[1]); }); return out + s.slice(at); };
            const left = without(text, cuts), at = less(cuts, x), more = put.length, n = thing ? 0 : words.length;
            const next = { text: left.slice(0, at) + put + left.slice(at), items: [], cells: line.cells, fence: line.fence, bare: line.bare, drawn: line.drawn };
            const kept = without(line.shown, seen);
            next.shown = kept.slice(0, a.o) + (thing ? '' : words) + kept.slice(a.o);
            next.marks = marks.map(function (m) {
                const to = function (pos, moves) { pos = less(cuts, pos); return moves ? pos + more : pos; }, within = holds(m), later = !within && x <= m.from;
                return Object.assign({}, m, { from: to(m.from, later), words: to(m.words, later), end: to(m.end, within || later), to: to(m.to, within || later) });
            });
            next.runs = line.runs.map(function (r, i) {
                const from = less(cuts, r.from), to = less(cuts, r.to);
                return i === a.run ? { from: from, to: to + more } : from >= at && i > a.run ? { from: from + more, to: to + more } : { from: from, to: to };
            });
            // The pieces, and the new words among them.
            let come = !put;
            const bring = function () {
                if (come) return;
                come = true;
                if (put.length === n || thing) addPiece(next.items, { at: a.o, n: n, from: at, to: at + more, run: a.run });
                else for (let i = 0, o = at; i < n; i++) { const w = words[i] === '|' ? 2 : 1; addPiece(next.items, { at: a.o + i, n: 1, from: o, to: o + w, run: a.run }); o += w; }
            };
            items.forEach(function (t) {
                const from = less(cuts, t.from), late = from > at || (from === at && t.from >= x);
                if (late) bring();
                addPiece(next.items, Object.assign(t, { at: less(seen, t.at) + (late ? n : 0), from: from + (late ? more : 0), to: less(cuts, t.to) + (late ? more : 0) }));
            });
            bring();
            return next;
        }

        /**
         * The line as it is saved: its text, with each pair of marks where it can be read. A bold, italic or strike has no space just inside its
         * marks, two that meet are one, one with nothing in it is none, and an underscore beside a letter is only an underscore.
         */
        function textOfLine(line) {
            if (line.bare != null && (line.shown === line.drawn || !line.shown)) return line.bare;
            if (line.fence) return tzCodeBlock(line.fence.open, line.shown, line.fence.close);
            const t = line.text, marks = line.marks;
            if (marks.some(function (m, i) { return i && m.from < marks[i - 1].to && m.to > marks[i - 1].to; })) return t;        // "*a***b**": they cross, and stay as written
            let k = 0;
            const part = function (from, to) {
                let out = '', at = from;
                while (k < marks.length && marks[k].from >= from && marks[k].to <= to) {
                    const m = marks[k++], word = /\w/;
                    let open = m.opens || t.slice(m.from, m.words), close = m.closes || t.slice(m.end, m.to), inner = part(m.words, m.end);
                    out += t.slice(at, m.from);
                    at = m.to;
                    if (!m.tight) { out += open + inner + close; continue; }
                    for (let n = marks[k]; n && n.tight && !n.apart && n.from === at && close && t.slice(n.from, n.words) === close && n.to <= to; n = marks[k]) {
                        k++;
                        inner += part(n.words, n.end);
                        close = t.slice(n.end, n.to);
                        at = n.to;
                    }
                    if (!inner.trim()) { out += inner; continue; }
                    if (/^_/.test(open) && (word.test(out.slice(-1)) || word.test(t.charAt(at)))) open = close = '*'.repeat(open.length);
                    out += markWords(inner, open, close);
                }
                return out + t.slice(at, to);
            };
            return part(0, t.length);
        }

        // ---- Parts of lines ----------------------------------------------------------------------

        /** The first or the last place of a line. */
        function edgeOfLine(line, end) { const x = end ? line.text.length : 0; return { o: end ? line.shown.length : 0, k: end ? line.items.length : 0, inside: 0, run: 0, before: x, after: x }; }

        /**
         * What a line has between two places, with no marker; a and b null: its start and end. Its marks go with it, and one cut in two has both.
         * A bold that runs on from the line before, or to the next, has a mark of its own where it is cut; own: { open, close }, where there must be
         * one (true) or none (false).
         */
        function partOfLine(line, a, b, own) {
            const mine = function (say, m, p) { return say != null ? say : !!p && m.words < p.before && p.before < m.end; };
            const its = Object.assign({}, line, { marks: line.marks.map(function (m) {
                return Object.assign({}, m, m.from === m.words && mine(own && own.open, m, a) && { opens: '**' }, m.end === m.to && mine(own && own.close, m, b) && { closes: '**' });
            }) });
            const left = changedLine(b ? changedLine(its, b, edgeOfLine(its, true), '') : its, edgeOfLine(its), a || edgeOfLine(its), ''), run = left.runs[0];
            return {
                text: left.items.length ? left.text.slice(run.from, run.to) : '', shown: left.shown, marks: left.marks.map(function (m) { return movedMark(m, -run.from); }),
                pics: left.items.filter(function (t) { return t.picture; }).length
            };
        }
        function movedMark(m, by) { return Object.assign({}, m, { from: m.from + by, words: m.words + by, end: m.end + by, to: m.to + by }); }

        /** Two parts as one. Where the same mark ends one and begins the other, it goes on: "**os**" and "**car**" are "**oscar**". */
        function partsJoined(one, two) {
            const marks = one.marks.slice(), first = one.text, open = function (m) { return m.opens || two.text.slice(m.from, m.words); };
            const close = function (m, text) { return m.closes || text.slice(m.end, m.to); }, over = [], more = two.marks.slice();
            let cut = first.length, from = 0;
            for (;;) {
                const i = marks.findIndex(function (m) { return m.to === cut; }), j = more.findIndex(function (m) { return m.from === from; }), m = marks[i], n = more[j];
                if (!m || !n || m.kind !== n.kind || close(m, first) !== (/link$/.test(m.kind) ? close(n, two.text) : open(n))) break;
                marks.splice(i, 1);
                more.splice(j, 1);
                over.push([m, n]);
                cut = m.end;
                from = n.words;
            }
            const by = cut - from;
            return {
                text: first.slice(0, cut) + two.text.slice(from), shown: one.shown + two.shown, pics: one.pics + two.pics,
                marks: marks.concat(over.map(function (o) { return Object.assign({}, o[0], { end: o[1].end + by, to: o[1].to + by, closes: o[1].closes }); }),
                    more.map(function (m) { return movedMark(m, by); })).sort(outerFirst)
            };
        }

        /**
         * Parts of lines as one line of Markdown, with the marker and the closing #s of `like`. null: it would not be read as those parts,
         * as where marks cross; the caller then takes the words.
         */
        function lineOfParts(parts, like) {
            const all = parts.reduce(partsJoined), run = like && like.runs[0], count = function (el) { return el.querySelectorAll('img').length; };
            if (like && like.bare != null && like.drawn && all.shown === like.drawn) return like.bare;
            const raw = !like ? textOfLine(all) : headingClosed(like.text.slice(0, run.from) + textOfLine(all), like.text.slice(run.to));
            const is = drawnOffPage(raw, -1, {
                pre: all.marks.some(function (m) { return m.from === m.words && !m.opens; }), post: all.marks.some(function (m) { return m.end === m.to && !m.closes; })
            });
            return is.textContent === all.shown && count(is) === all.pics ? raw : null;
        }

        // ---- Typing ----------------------------------------------------------------------------

        let _due = null;        // what the browser is about to do to a line: { block, line, a, b, words, thing }

        /**
         * The browser is about to put `words` in place of a range. Where that is in the text is settled now, before the screen changes.
         * words null: an input method, whose word is what stands between the two places when it is done.
         */
        function expectTyping(range, words, thing) {
            flushActiveBlockToRaw();
            _due = null;
            const block = getAncestorBlock(range.startContainer);
            if (!block || !editor.contains(block) || DocumentModel.modelIndexOfEl(block) < 0 || getAncestorBlock(range.endContainer) !== block) return;
            let line = lineOnScreen(block);
            if (line.shown !== block.textContent) { takeTyping(block); line = lineOnScreen(block); }
            const a = placeInLine(line, range.startContainer, range.startOffset);
            _due = { block: block, line: line, a: a, b: range.collapsed ? a : placeInLine(line, range.endContainer, range.endOffset), words: words, thing: thing };
        }

        /**
         * The browser has done it: the line's text changes in the same way, at the place settled before. The screen says one thing only, that
         * it now shows what the line says. If it does not, that is a logged fault, and what is on the screen is kept, spaces and all.
         */
        function takeTyping(block) {
            const due = _due && _due.block === block ? _due : null, now = block.textContent, line = due ? due.line : lineOnScreen(block, true);
            let next = line;
            _due = null;
            if (due) {
                const open = due.words == null, words = open ? now.slice(due.a.o, Math.max(due.a.o, now.length - line.shown.length + due.b.o)) : due.words;
                next = changedLine(line, due.a, due.b, words, {
                    typing: true, thing: due.thing, side: words && !due.thing ? sideOfMarks(line, due.a, due.b, window.getSelection().focusNode) : null
                });
                if (open && window.isComposing) {
                    const at = function (o) { return placeAt(next, { offset: o, things: line.items.slice(0, due.a.k).filter(function (t) { return !t.n; }).length, cell: due.a.run }); };
                    _due = Object.assign({}, due, { line: next, a: at(due.a.o), b: at(due.a.o + words.length) });
                }
            }
            if (next.shown !== now) {
                window.tzLogException('typing', new Error('the screen does not show what was typed'));
                next = lineLike(next, now);
            }
            if (next !== line) writeTyped(block, next);
        }

        /** The place right after what ends at `x` in the text. */
        function placeInText(line, x) {
            let k = line.items.findIndex(function (t) { return t.to > x; });
            if (k < 0) k = line.items.length;
            const next = line.items[k], last = line.items[k - 1], inside = next && next.from < x ? x - next.from : 0;
            return { o: inside ? next.at + inside : last ? last.at + last.n : 0, k: k, inside: inside, run: 0, before: x, after: x };
        }

        /** The line with the letters the screen has: what is not the same, up to the caret, is what was typed. */
        function lineLike(line, now) {
            const sel = window.getSelection(), at = sel.focusNode && pointInLine(sel.focusNode, sel.focusOffset), was = line.shown;
            const most = Math.min(was.length, now.length), caret = at && at.text === now ? at.offset : now.length;
            let tail = 0, head = 0;
            while (tail < Math.min(most, now.length - caret) && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
            while (head < most - tail && was[head] === now[head]) head++;
            return changedLine(line, placeAt(line, { offset: head }), placeAt(line, { offset: was.length - tail }), now.slice(head, now.length - tail));
        }

        /** The line's text into the document. The screen has it already. */
        function writeTyped(block, line) {
            const was = block.getAttribute('data-raw') || '', raw = coerceBlockRaw(textOfLine(line));
            line.raw = raw;
            block._tzLine = line;
            invalidateMarkCaches();
            block.setAttribute('data-raw', raw);
            // The words of a bold that runs on, or its mark, may have gone with the edit: the other line's mark too, then.
            if (boldRunsOn(block) && (!raw.trim() || loneBoldMarks(raw).length !== loneBoldMarks(was).length)) {
                const i = DocumentModel.modelIndexOfEl(block), all = documentLines();
                all[i] = was;
                const m = mendBold(all, i, 1, [raw]);
                m.lines.forEach(function (text, k) { if (m.from + k !== i && text !== all[m.from + k]) writeLine(m.from + k, text); });
                // A bold with no words now, waiting for the next letter, is this line's own.
                line.marks.forEach(function (k) { if (k.words === k.end) { k.opens = k.opens || '**'; k.closes = k.closes || '**'; } });
                block.removeAttribute('data-md-bold-pre');
                block.removeAttribute('data-md-bold-post');
            }
            setBlockListIndentAttr(block, raw);
            DocumentModel.syncElToModel(block);
            _contentCache = null;
            syncScratchEmpty();
        }

        /** Words put in place of the selection by a command (Tab, spelling, a plain paste), or with none, the selection deleted: as if typed. Several lines are a paste. */
        function typeWords(words) {
            const sel = window.getSelection();
            if (!sel.rangeCount || (!words && sel.isCollapsed)) return false;
            if (/[\r\n]/.test(words)) { insertPastedPlainText(words); return true; }
            return editStep(function () {
                if (words) makeRoom(whereIs({ typed: true }));
                expectTyping(sel.getRangeAt(0), words);
                const done = document.execCommand(words ? 'insertText' : 'delete', false, words);
                if (_due) takeTyping(_due.block);       // inside one of its own events the browser's `input` comes later
                return done;
            });
        }

        /** A word half made by an input method, into the text: before a save, a change of view, a count. */
        function flushActiveBlockToRaw() {
            if (_due && _due.words == null && state.mode !== 'source' && editor.contains(_due.block)) takeTyping(_due.block);
        }

        /** A line's Markdown. */
        function getBlockRaw(block) {
            const raw = block ? block.getAttribute('data-raw') : '';
            // textContent, never innerText: that has the hint the page draws in an empty document (CSS ::before).
            return normalizeBlockRaw(raw != null ? raw : block.textContent);
        }

        function writeBlockRaw(block, raw) {
            raw = coerceBlockRaw(raw);
            // The fingerprints cached for bookmarks describe the document as it was.
            invalidateMarkCaches();
            block.setAttribute('data-raw', raw);
            setBlockListIndentAttr(block, raw);
            renderBlockPreview(block, raw);
            // Stage A dual-write: model tracks the same raw as the attribute.
            syncScratchEmpty();
            let mi = DocumentModel.modelIndexOfEl(block);
            if (mi < 0 && editor && block.parentNode === editor) {
                const all = editor.querySelectorAll('.block');
                mi = Array.prototype.indexOf.call(all, block);
                if (mi >= 0) block.setAttribute('data-model-index', String(mi));
            }
            if (mi >= 0) DocumentModel.setBlockRaw(mi, raw);
        }

        /**
         * Character offset within a block -> the (node, offset) pair a Range needs.
         *
         * Split out of setCaretAtOffset so the selection restore in remountVirtualWindow
         * can place two endpoints with the same walk. One traversal to be right about,
         * rather than a caret version and a nearly-identical range version that drift.
         *
         * Returns null when the offset lies past the end of the block; callers decide
         * what that means (setCaretAtOffset puts the caret at the end).
         */
        function locateOffsetInBlock(el, targetOffset) {
            let currentOffset = 0;
            let hit = null;

            function walk(node) {
                if (hit) return;
                if (node.nodeType === Node.TEXT_NODE) {
                    const len = node.nodeValue.length;
                    // Between two cells of a table nothing can be typed: the place is in the next one. After Undo at the start of a
                    // cell, the next letter was lost (2026-12-29).
                    if (currentOffset + len >= targetOffset && !/^(?:TABLE|THEAD|TBODY|TFOOT|TR)$/.test(node.parentNode.nodeName)) {
                        let off = Math.max(0, targetOffset - currentOffset);
                        if (off > 0 && off < len) {
                            const lo = node.nodeValue.charCodeAt(off), hi = node.nodeValue.charCodeAt(off - 1);
                            if (lo >= 0xDC00 && lo <= 0xDFFF && hi >= 0xD800 && hi <= 0xDBFF) off--;
                        }
                        hit = { node: node, offset: off, before: false };
                    } else {
                        currentOffset += len;
                    }
                } else if (node.nodeName === 'IMG') {
                    // The start of a line is before its picture: after it, Enter and then Backspace took the picture away (2026-12-29).
                    if (currentOffset >= targetOffset) hit = { node: node, offset: 0, before: true };
                } else if (node.nodeName === 'BR') {
                    // No character of its own: neither textContent nor a range's text, which offsets are counted in, has one.
                    if (currentOffset >= targetOffset) hit = { node: node, offset: 0, before: true };
                } else if (/^T[DH]$/.test(node.nodeName) && !node.firstChild) {
                    if (currentOffset >= targetOffset) hit = { node: node, offset: 0, before: false };
                } else {
                    for (let i = 0; i < node.childNodes.length; i++) {
                        walk(node.childNodes[i]);
                        if (hit) return;
                    }
                }
            }
            walk(el);
            return hit;
        }

        /** The caret after `targetOffset` characters of this line. */
        function setCaretAtOffset(el, targetOffset) {
            const range = document.createRange(), hit = locateOffsetInBlock(el, targetOffset);
            if (hit) {
                if (hit.before) range.setStartBefore(hit.node); else range.setStart(hit.node, hit.offset);
            } else {
                range.selectNodeContents(el);       // no text to land in: an empty line
                range.collapse(false);
            }
            selectRange(range);
        }

        /**
         * Keep the caret's line inside the scroll viewport.
         *
         * Nothing did this outside typewriter mode, so pressing Enter at the bottom of the
         * window pushed the new line below the fold: the caret was off screen and you could
         * carry on typing with no visible change. Every editor scrolls to follow the caret.
         */
        function ensureCaretVisible(block) {
            if (!block || state.mode === 'source') return;
            if (state.typewriterMode) { applyTypewriterScroll(true); return; }
            const container = mainContainer;
            if (!container) return;

            const cRect = container.getBoundingClientRect();
            const s = window.getSelection();
            // The caret, not its line: a line can be taller than the window.
            const q = s && s.rangeCount && s.focusNode && block.contains(s.focusNode) && caretBox(s.focusNode, s.focusOffset) || block.getBoundingClientRect();
            // Pages (2-Col, two-page): the view does not scroll, it turns. A caret on a page
            // not on screen -- after a long paste it is pages on -- turns to that page
            // (Ed, 2026-11-26: the view stayed on the old page).
            if (isPaginatedLayout()) {
                // The caret's own page: its paragraph may begin on the one before. Also snap
                // when Chromium nudged scrollLeft off the page boundary to peek at the next column.
                const caret = { getBoundingClientRect: function () { return q; } };
                const lp = twoColPageOfElement(caret);
                const target = lp != null ? Math.min(lp * PageGeometry.stride(), PageGeometry.maxScroll()) : -1;
                if (lp != null && (lp !== PageGeometry.localIndex() || Math.abs((editor.scrollLeft || 0) - target) > 1)) {
                    turnToPageOf(caret);
                }
                return;
            }
            const margin = 28;   // a little breathing room, not flush against the edge

            if (q.bottom > cRect.bottom - margin) {
                container.scrollTop += q.bottom - (cRect.bottom - margin);
            } else if (q.top < cRect.top + margin) {
                container.scrollTop -= (cRect.top + margin) - q.top;
            }
        }

        /** Marks round the words of a text. The spaces at its ends stay outside: "** bold **" is not bold. */
        function markWords(text, open, close) {
            return text.replace(/^(\s*)([\s\S]*?)(\s*)$/, (m, a, words, z) => a + open + words + (close == null ? open : close) + z);
        }
