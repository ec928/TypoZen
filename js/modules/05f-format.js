// TypoZen module: 05f-format.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// The format commands: marks, headings, lists, quotes, callouts, links, list indent. Each asks
// commandPlace() for the lines and the selection, works out the new lines, and gives them to
// applyEdit (05a-edit.js) with the selection to put back. Preview and Source are the same here.

        /**
         * What a command acts on: the document's lines, the lines selected (first..last), and the
         * selection's ends as { index, offset, text }: a line, a place in it, the text it counts in
         * (what Preview shows of the line, the Markdown itself in Source).
         */
        function commandPlace() {
            let lines, a, f;
            if (state.mode === 'source') {
                const v = sourceEditor.value, s = sourceEditor.selectionStart, e = sourceEditor.selectionEnd;
                const point = function (pos) {
                    const above = v.slice(0, pos).split('\n'), index = above.length - 1;
                    return { index: index, offset: above[index].length, text: lines[index] };
                };
                lines = v.split('\n');
                a = point(s);
                f = point(e);
                if (sourceEditor.selectionDirection === 'backward') { const t = a; a = f; f = t; }
            } else {
                const s = currentSelection();
                if (!s) return null;
                lines = documentLines();
                a = s.a;
                f = s.f;
            }
            const back = f.index < a.index || (f.index === a.index && f.offset < a.offset), lo = back ? f : a, hi = back ? a : f;
            // A selection that only reaches the start of a line does not take that line (a triple-click does).
            const last = hi.index > lo.index && hi.offset === 0 ? hi.index - 1 : hi.index;
            return { lines: lines, a: a, f: f, lo: lo, hi: hi, first: lo.index, last: last, caret: a.index === f.index && a.offset === f.offset && (a.pics | 0) === (f.pics | 0) };
        }

        /**
         * A format command: 'bold', 'italic', 'strike', 'code', 'link', 'h1'..'h6', 'para', 'quote',
         * 'list', 'ol', 'checklist', 'callout:<kind>', 'table', 'table_custom'.
         */
        function applyFormatting(type) {
            if (!formattingMayEdit() || !takesMarkdownFormatting()) return false;
            if (type === 'table') { openTableSizePicker(); return true; }
            if (type === 'table_custom') { openTableCustomModal(); return true; }
            if (type === 'link' && !_pendingLink) { openLinkModal(null); return true; }
            const at = commandPlace();
            if (!at) return false;
            if (/^(bold|italic|strike|code|link)$/.test(type)) return applyMark(at, type);
            if (/^callout:/.test(type)) return applyCallout(at, type.slice(8));
            return applyLineFormat(at, type === 'ordered' ? 'ol' : type);
        }

        /** Headings, lists, quotes and normal text. On, unless every selected line has it already. */
        function applyLineFormat(at, type) {
            const lines = at.lines.slice(), fence = fenceMapOfLines(lines), own = [];
            for (let i = at.first; i <= at.last; i++) if (!fence[i] && !isInlineUnmarkableRaw(lines[i])) own.push(i);
            let on = own.filter(function (i) { return lines[i].trim(); });
            if (!on.length && state.mode === 'source' && at.first === at.last) on = own;
            const off = on.every(function (i) { return lineKind(lines[i]) === type; });
            on.forEach(function (i, n) {
                if (!off && type !== 'ol' && lineKind(lines[i]) === type) return;      // one already: its tick and marker stay
                lines[i] = transformRawForFormat(lines[i], type, { forceOff: off, forceOn: !off, olNum: n + 1 });
            });
            renumberAfterFormat(at.lines, lines, on);
            return applyEdit({ lines: lines, select: { a: at.a, f: at.f } });
        }

        /** What a line is, as a format command names it. */
        function lineKind(raw) {
            const h = /^(#{1,6})\s+/.exec(raw), item = parseListLine(raw);
            return h ? 'h' + h[1].length : item ? { ul: 'list', ol: 'ol', task: 'checklist' }[item.kind] : /^>/.test(raw) ? 'quote' : 'para';
        }

        /** One line of Markdown as another kind of line. opts: forceOff, forceOn (else it toggles), olNum. */
        function transformRawForFormat(raw, type, opts) {
            opts = opts || {};
            raw = String(raw == null ? '' : raw);
            if (isInlineUnmarkableRaw(raw)) return raw;
            const mark = /^(bold|italic|strike|code)$/.test(type);
            if (mark) {
                const p = lineParts(raw), n = plainAndMarksFromMarkdown(p.body).plain.length;
                const next = p.body.trim() ? markedBody(p.body, 0, n, type, !rangeIsMarked(p.body, 0, n, type)) : null;
                return next == null ? raw : p.pre + next + p.post;
            }
            if (type === 'ordered') type = 'ol';
            const item = parseListLine(raw), is = lineKind(raw) === type;
            // Off, and Normal Text: the line without its marker. One without a marker stays as written.
            if (type === 'para' || opts.forceOff || (is && !opts.forceOn)) {
                return item ? String(item.body || '') : /^#{1,6}\s/.test(raw) ? lineParts(raw).body : raw.replace(/^>[ \t]?/, '');
            }
            const words = function (none) { return (item ? String(item.body || '').trim() && item.body : stripBlockPrefix(raw) || raw.trim().replace(/^(#{1,6}|>)$/, '')) || none; };
            const h = /^h([1-6])$/.exec(type);
            if (h) return '#'.repeat(+h[1]) + ' ' + words('Heading ' + h[1]);
            if (type === 'quote') return '> ' + words('Quote');
            const kind = { list: 'ul', ol: 'ol', checklist: 'task' }[type];
            if (!kind) return raw;
            return formatListLine({ indent: item ? item.indent : 0, kind: kind, bullet: '-', num: opts.olNum || 1, checked: false,
                body: words(kind === 'task' ? 'Task item' : 'List item') });
        }

        /**
         * Bold, italic, strike, code or a link on what is selected, marker and all left alone: the first
         * line from where the selection starts, the last to where it ends. One decision for all of it, as
         * in Word: off when every word has the mark, else on. With only a caret, the caret's line.
         */
        function applyMark(at, type) {
            if (at.caret && state.mode !== 'source' && selectionHoldsPicture()) return false;       // no words to mark
            const lines = at.lines.slice(), fence = fenceMapOfLines(lines), source = state.mode === 'source';
            const wholeLine = at.caret && type !== 'link', parts = [];
            for (let i = at.first; i <= at.last; i++) {
                const raw = lines[i], runs = source ? null : visibleRunsOfRaw(raw, i);
                const col = function (p) { return source ? p.offset : rawOffsetOfVisible(runs, p.offset); };
                let from = i === at.lo.index ? col(at.lo) : 0;
                const to = i === at.hi.index ? col(at.hi) : raw.length;
                let t = lineParts(raw), base = t.pre.length;
                if (runs && runs.length > 1) {                              // a table: the text of one cell
                    const cell = runs.find(function (r) { return from >= r.from && to <= r.to; });
                    if (!cell || wholeLine) continue;
                    while (from < to && /^<br\s*\/?>/i.test(raw.slice(from, to))) from = raw.indexOf('>', from) + 1;      // a line break before the words is not one of them
                    base = cell.from;
                    t = { pre: raw.slice(0, base), body: raw.slice(base, cell.to), post: raw.slice(cell.to) };
                } else if (fence[i] || (isInlineUnmarkableRaw(raw) && !(source && !at.caret && at.first === at.last))
                    || (type === 'bold' && !source && boldRunsOn(lineOnPage(i)))) continue;      // its other mark is on another line
                const p2r = plainRangeToRawOffsets(t.body, 0, 0).plainToRaw;
                const plainAt = function (c) { let n = 0; while (n < p2r.length && p2r[n] < c - base) n++; return n; };
                const a = wholeLine ? 0 : plainAt(from), b = wholeLine ? p2r.length : plainAt(to);
                if (type === 'link' && at.caret ? true : /\S/.test(plainAndMarksFromMarkdown(t.body).plain.slice(a, b))) {
                    parts.push({ i: i, t: t, a: a, b: b, base: base, len: p2r.length, table: !!(runs && runs.length > 1) });
                }
            }
            if (!parts.length) return false;
            const marked = parts.map(function (p) { return rangeIsMarked(p.t.body, p.a, p.b, type); }), off = marked.every(Boolean);
            const link = _pendingLink && _pendingLink.text;
            if (type === 'link' && parts.length > 1) _pendingLink.text = null;    // each line's own words are its text
            parts.forEach(function (p, n) {
                p.body = !off && marked[n] ? p.t.body : markedBody(p.t.body, p.a, p.b, type, !off);
                if (p.body == null) p.body = p.t.body;
                else if (p.table && type === 'link') p.body = escapeCellPipes(p.body);       // a | in its text or address
                const next = p.t.pre + p.body + p.t.post;
                lines[p.i] = p.table && p.body !== p.t.body ? formatTableKeeping(parseTableMarkdown(next), p.t.pre + p.t.body + p.t.post) : next;
            });
            if (_pendingLink) _pendingLink.text = link;
            // The same words stay selected, inside their marks, so typing over them keeps the format and the
            // key again takes it off. After several lines, or a link put in at a caret, the caret is at the end.
            const p = parts[parts.length - 1], p2r = plainRangeToRawOffsets(p.body, 0, 0).plainToRaw;
            const end = p.b + p2r.length - p.len, past = type === 'link' && (at.caret || parts.length > 1);
            const place = function (n, atEnd) {
                if (!source) {
                    const shown = p.table ? tableCellMap(lineOnPage(p.i)).find(function (c) { return c.start + c.len >= at.lo.offset; }).start : 0;
                    return { index: p.i, offset: shown + (p.table ? shownInCell(p.body, p2r.slice(0, n)).length : n), text: null };
                }
                let c = atEnd ? (n ? p2r[n - 1] + 1 : 0) : n < p2r.length ? p2r[n] : p.body.length;
                if (past) c = p.body.indexOf(')', c) + 1;
                return { index: p.i, offset: p.base + c, text: null };
            };
            const f = place(end, true), a = parts.length > 1 || at.caret ? f : place(p.a, false);
            if (applyEdit({ lines: lines, select: { a: a, f: f } }) === false) return false;
            if (past && !source) caretPastLink();
            return true;
        }

        /** From the end of a link's text to after the link, so what is typed next is not part of it. */
        function caretPastLink() {
            const sel = window.getSelection(), n = sel.anchorNode, a = n && (n.nodeType === 1 ? n : n.parentElement).closest('a');
            if (!a) return;
            const next = a.nextSibling;
            if (next && next.nodeType === 3) sel.collapse(next, 0);
            else sel.collapse(a.parentNode, Array.prototype.indexOf.call(a.parentNode.childNodes, a) + 1);
        }

        /** Tab and Shift+Tab on list items: the selected ones move in or out a level. False when none is one. */
        function applyListIndentToSelection(delta) {
            const at = commandPlace();
            if (!at) return false;
            if (!takesMarkdownFormatting()) return false;                   // "- name" in YAML, " * " in a comment
            const lines = at.lines.slice(), fence = fenceMapOfLines(lines);
            let items = 0;
            for (let i = at.first; i <= at.last; i++) if (!fence[i] && isListLine(lines[i])) { items++; lines[i] = indentListLine(lines[i], delta); }
            if (items) applyEdit({ lines: lines, select: { a: at.a, f: at.f } });
            return items > 0;
        }

        // ---- Callouts (GitHub alerts) ----------------------------------------------------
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
         * Where each line goes when a callout plan is applied.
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

        /** Callout > <kind> on the selected lines. */
        function applyCallout(at, kind) {
            const plan = calloutPlan(at.lines, at.first, at.last, kind);
            if (!plan) return false;
            const lines = at.lines.slice(0, plan.start).concat(plan.lines, at.lines.slice(plan.end)), to = calloutLineMap(plan);
            const move = function (p) {
                const m = to(p.index);
                return m.gone ? { index: Math.min(m.index, lines.length - 1), offset: 0, text: null } : { index: m.from, offset: p.offset, text: p.text };
            };
            return applyEdit({ lines: lines, reload: true, select: { a: move(at.a), f: move(at.f) } });
        }

        /** What the line at the caret is, for the ticks on the right-click menu: { block, callout }. */
        function formatStateAtCaret() {
            const at = commandPlace();
            if (!at) return { block: 'para', callout: null };
            const box = calloutAround(at.lines, at.first);
            return { block: lineKind(at.lines[at.first]), callout: box ? box.kind : null };
        }

        // ---- Links -----------------------------------------------------------------------

        // --- Links: add and edit ----------------------------------------------------
        let _pendingLink = null;

        /** Wrap the current selection as a link with the values the dialog collected. */
        function applyLinkAdd(text, url) {
            _pendingLink = { text: text, url: url };
            try { return applyFormatting('link'); }
            finally { _pendingLink = null; }
        }

        /**
         * Rewrite an existing link.
         *
         * By POSITION among the block's anchors, not by matching text: two links in one
         * paragraph can read the same and point the same way, and the reader means the one
         * they hovered. The nth anchor in the rendered block is the nth [text](url) in its
         * raw, which sidesteps mapping a DOM range back onto markdown offsets -- the step
         * that quietly eats a character when a URL contains a bracket.
         *
         * Pictures and code are not links and are not counted. What the dialog did not change
         * is left as it was written: the text's own bold, a picture used as the link, the
         * link's title. text is null when the text was not changed.
         */
        function applyLinkEdit(a, text, url) {
            if (!a) return false;
            const block = a.closest ? a.closest('.block') : null;
            if (!block) return false;
            const anchors = Array.prototype.slice.call(block.querySelectorAll('a:not([data-md-img])'));
            const idx = anchors.indexOf(a);
            if (idx < 0) return false;
            const raw = block.getAttribute('data-raw') || '';
            const blank = function (m) { return '\uE000'.repeat(m.length); };
            const mask = raw.replace(/`[^`]+`/g, blank).replace(TZ_MD_IMAGE, blank);
            const re = new RegExp(TZ_MD_LINK.source, 'g');
            let m, i = 0, hit = null;
            while ((m = re.exec(mask)) !== null) {
                if (i === idx) { hit = m; break; }
                i++;
            }
            if (!hit) return false;
            const labelAt = hit.index + 1, destAt = labelAt + hit[1].length + 2;
            const oldDest = raw.slice(destAt, hit.index + hit[0].length - 1);
            const was = a.getAttribute('href') || '';
            const title = (oldDest.match(/\s+(?:"[^"]*"|'[^']*')\s*$/) || [''])[0];
            const cell = block.querySelector('table') ? escapeCellPipes : String;
            const label = text == null ? raw.slice(labelAt, destAt - 2) : cell(text);
            const next = raw.slice(0, labelAt) + label + '](' + (url === was ? oldDest : cell(url) + title) + ')'
                       + raw.slice(hit.index + hit[0].length);
            const line = DocumentModel.modelIndexOfEl(block);
            editStep(function () {
                writeLine(line, next);
                placeCaret({ line: line, offset: 0 });
                // To the end of the link, not where the dialog's fields had left it.
                const made = block.querySelectorAll('a:not([data-md-img])')[idx];
                if (made) { window.getSelection().selectAllChildren(made); window.getSelection().collapseToEnd(); rememberSelection(true); }
            });
            return true;
        }


        // ---- When a format may be used, and its menu ---------------------------------------

        // The host's CodeExtensions (TypoZen_App.cs), which greys the formatting controls on
        // these files: the same list here, so a shortcut refuses exactly where a menu is grey.
        const NO_MARKDOWN_EXTS = ['json', 'jsonc', 'xml', 'xaml', 'axaml', 'csproj', 'props', 'targets',
            'config', 'resx', 'svg', 'xsd', 'plist', 'xsl', 'xslt', 'html', 'htm', 'xhtml', 'css',
            'cs', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'java', 'c', 'h', 'cpp', 'hpp', 'cc', 'go',
            'rs', 'swift', 'kt', 'php', 'log', 'csv', 'bat', 'cmd', 'sh', 'bash', 'ps1', 'ini',
            'yaml', 'yml', 'sql', 'toml', 'env'];

        function takesMarkdownFormatting() {
            const ext = String((state && state.docExt) || '').toLowerCase();
            if (ext && NO_MARKDOWN_EXTS.indexOf(ext) >= 0) return false;
            return !isCodeDocument();
        }

        /**
         * Whether a formatting command may change the document now: it can take an edit
         * (not Reader, a book or a PDF -- Reader's contenteditable="false" is the signal),
         * and the keyboard is not in a text field such as the sidebar's search.
         */
        function formattingMayEdit() {
            if (window.tzPdfActive) return false;
            if (DocumentModel.kind === 'epub') return false;
            // The Link dialog's own Enter (applyLinkAdd sets _pendingLink) is let through: in
            // Source its field still has the keyboard when the link is made, and refusing it
            // made Add Link do nothing there (0.21.4-0.21.13; the Preview-only check missed it).
            const fromLinkDialog = !!_pendingLink;
            const a = document.activeElement;
            if (!fromLinkDialog && a && (a.tagName === 'INPUT' || (a.tagName === 'TEXTAREA'
                && !isSourceNode(a)))) return false;
            if (state.mode === 'source') return true;
            return !!(editor && editor.isContentEditable);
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
            if (DocumentModel.kind === 'epub') return false;
            if (!target || !target.closest || !editor) return false;
            // A picture keeps the browser's own menu -- Save image as, Copy image, Copy image
            // link, More tools (Ed, 2026-11-21): none of the text commands apply to it.
            if (target.closest('img, picture')) return false;
            if (state.mode === 'source') return isSourceNode(target);
            return editor.isContentEditable && editor.contains(target);
        }

        window.tzFormatMenuOwnsRightClick = formatMenuOwnsRightClick;

        // A right-click is a right mousedown just before the contextmenu event; anything
        // else (the Menu key, Shift+F10) opens the menu at the caret, not at the pointer.
        let _rightDownAt = 0;
        document.addEventListener('mousedown', function (e) { if (e.button === 2) _rightDownAt = Date.now(); }, true);

        /** The caret (or the end of the selection), in device pixels of the view. */
        function caretPointForMenu() {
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
        }

        document.addEventListener('contextmenu', function (e) {
            if (!formatMenuOwnsRightClick(e.target)) return;
            e.preventDefault();
            // The menu takes focus from the page, so the selection and caret memory are
            // captured now while the editor still owns them.
            rememberSelection(true);
            hideSelPop();
            const md = takesMarkdownFormatting();
            const st = md ? formatStateAtCaret() : {};
            st.md = md;
            if (Date.now() - _rightDownAt > 1000) {
                const at = caretPointForMenu();
                if (at) st.at = at;
            }
            postMsg('format_menu:' + JSON.stringify(st));
        });
