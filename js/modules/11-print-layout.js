        /**
         * Print Layout: a Word document the way Word lays it out (Settings > Word documents in
         * Print Layout).
         *
         * The Reader shows a Word document in the reader's own type and theme, as a book.
         * This shows the document's own pages: its page size and margins, fonts, sizes,
         * colours, spacing, tab stops, headers and footers with their page numbers, on white
         * sheets. DocxReader.cs writes what Word would draw to print-layout.json beside the
         * Reader's payload, from a second parse in the background (payload.print.src names
         * it); this lays it out.
         *
         * It is its own surface over the Reader, not a restyling of it. The Reader's pages are
         * screen pages, sized to the window and tuned for books; a Word page is a sheet of
         * paper. The Reader stays mounted underneath, at the same place, so the outline still
         * jumps (goToModelBlock follows here) and turning Print Layout off lands where you were.
         *
         * Pages break where Word last broke them when the document records it
         * (w:lastRenderedPageBreak, written by Word on save), and where the text runs out of
         * page otherwise: by line inside paragraphs and lists, by row in tables, with two-line
         * widow and orphan control and headings kept with what follows.
         */
        (function () {
            'use strict';

            const PX = 96 / 72;              // CSS pixels per point
            const DEFAULT_TAB = 36 * PX;     // Word's default tab stops, every half inch
            // A page break Word recorded is followed only where this page is at least this full.
            const MARK_FILL = 0.8;

            let wanted = false;   // the View setting
            let book = null;      // the open Word document's payload, or null
            let pm = null;        // its page setup, headers and stylesheet, once read (print-layout.json meta)
            let root = null, pagesEl = null, styleEl = null;
            let builtKey = null;  // what pagesEl currently holds
            let seq = 0;          // bumped to abandon a layout in progress
            // The seq of the layout being built. It is measured at scale 1, and the scale is not
            // touched until it is done: every height it compares with the page is read from the
            // screen, and at another scale those are scaled while the page height is not (PDR in a
            // narrow window went to 17 pages with text past the bottom of most of them).
            let layingOut = 0;
            let goingTo = 0;      // the block that layout opens at
            let sizer = null;     // holds the pages' scaled size, so the scroll ends at the last page
            let active = false;
            let keyBound = false;
            // Where each document was left, by its key: how far down its pages, at scale 1. The
            // block alone is not enough, as one table can run over many pages.
            const leftAt = new Map();

            function isOn() {
                return wanted && !!book && !!book.print && DocumentModel.kind === 'epub'
                    && !window.tzPdfActive;
            }

            function ensureRoot() {
                if (root) return;
                const mc = document.getElementById('main-container');
                if (!mc) return;
                root = document.createElement('div');
                root.id = 'tz-print';
                root.setAttribute('tabindex', '-1');
                pagesEl = document.createElement('div');
                pagesEl.className = 'pl-pages';
                sizer = document.createElement('div');
                sizer.className = 'pl-sizer';
                sizer.appendChild(pagesEl);
                root.appendChild(sizer);
                mc.appendChild(root);
                styleEl = document.createElement('style');
                styleEl.id = 'tz-print-styles';
                document.head.appendChild(styleEl);
                new ResizeObserver(function () { if (active) fitZoom(); }).observe(root);
                root.addEventListener('scroll', function () {
                    if (!active || layingOut || !builtKey) return;
                    leftAt.set(builtKey, root.scrollTop / (+pagesEl.dataset.scale || 1));
                    reportBookPosition();
                    showPlace();
                });
            }

            function bookKey(b) {
                let n = 0;
                for (let i = 0; i < DocumentModel.blocks.length; i++) n += DocumentModel.blocks[i].raw.length;
                return String(b.assetsBase || '') + '|' + DocumentModel.blocks.length + '|' + n;
            }

            /** The status bar's progress and heading follow these pages, not the Reader behind them. */
            function showPlace() {
                postBookProgress();
                postChapterLabel();
            }

            function sync(at) {
                if (isOn()) show(at); else hide(true);
            }

            function show(at) {
                ensureRoot();
                if (!root) return;
                const key = bookKey(book);
                const anchor = at >= 0 ? at : lineBeingRead();
                root.classList.add('on');
                document.body.classList.add('tz-print-active');
                active = true;
                bindKeys();
                if (builtKey !== key) {
                    build(key, anchor);
                } else {
                    fitZoom();
                    scrollToBlock(anchor);
                }
            }

            function hide(returnReader) {
                if (!root || !active) { active = false; return; }
                // The Reader goes to where Print Layout was.
                let bi = -1;
                bi = layingOut ? goingTo : firstVisibleBlock();
                // Hidden, every height is 0: laid out like that, the rest went on one page, cut off at its end.
                if (layingOut) { seq++; layingOut = 0; }
                active = false;
                root.classList.remove('on');
                document.body.classList.remove('tz-print-active');
                if (returnReader && bi >= 0 && DocumentModel.kind === 'epub') {
                    goToModelBlock(bi);
                }
            }

            // --- Layout ------------------------------------------------------------------

            function scopeCss(css) {
                return String(css || '').split('\n').map(function (l) {
                    return l ? '#tz-print ' + l : '';
                }).join('\n');
            }

            /** Word's single line for each font, as a share of its size: what "single" means there. */
            function fontFactors(fonts) {
                const probe = document.createElement('div');
                probe.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;font-size:100px;line-height:normal;white-space:nowrap;';
                probe.textContent = 'Hg';
                document.body.appendChild(probe);
                let out = '';
                for (let i = 0; i < fonts.length; i++) {
                    probe.style.fontFamily = '"' + fonts[i] + '", sans-serif';
                    const f = probe.getBoundingClientRect().height / 100;
                    if (f > 0.5 && f < 3) out += '--wlf-' + (i + 1) + ':' + f.toFixed(4) + ';';
                }
                probe.remove();
                return out ? '#tz-print{' + out + '}\n' : '';
            }

            /** A page of a section's size and margins (g: one of pm.secs; pm itself before they existed). */
            function newSheet(g) {
                const p = g || pm;
                const sheet = document.createElement('div');
                sheet.className = 'pl-sheet';
                sheet._g = p;
                sheet.style.width = (p.w * PX) + 'px';
                sheet.style.height = (p.h * PX) + 'px';
                const body = document.createElement('div');
                body.className = 'pl-body';
                body.style.top = (p.mt * PX) + 'px';
                body.style.left = (p.ml * PX) + 'px';
                body.style.width = ((p.w - p.ml - p.mr) * PX) + 'px';
                body.style.height = ((p.h - p.mt - p.mb) * PX) + 'px';
                sheet.appendChild(body);
                pagesEl.appendChild(sheet);
                return { sheet: sheet, body: body };
            }

            function resolveImages(el) {
                const base = String(book.assetsBase || '');
                const imgs = el.querySelectorAll('img');
                for (let i = 0; i < imgs.length; i++) {
                    const s = imgs[i].getAttribute('src') || '';
                    if (s && !/^(https?:|data:|blob:)/i.test(s)) imgs[i].setAttribute('src', base + s.replace(/^\.\//, ''));
                }
            }

            /** Set each tab to the stop Word would take it to. */
            function layoutTabs(el, leftPx) {
                const tabs = el.querySelectorAll('.w-tab');
                if (!tabs.length) return;
                let lastPara = null, stops = [];
                for (let i = 0; i < tabs.length; i++) {
                    const t = tabs[i];
                    const para = t.closest('[data-wt], p, li, h1, h2, h3, h4, h5, h6, pre, td, th') || el;
                    if (para !== lastPara) {
                        lastPara = para;
                        stops = String(para.getAttribute('data-wt') || '').split(';').filter(Boolean).map(function (s) {
                            const kv = s.split(':');
                            return { k: kv[0], x: parseFloat(kv[1]) * PX };
                        }).filter(function (s) { return isFinite(s.x); });
                    }
                    t.style.width = '0px';
                    const x = t.getBoundingClientRect().left - leftPx;
                    let stop = null;
                    for (let s = 0; s < stops.length; s++) if (stops[s].x > x + 0.5) { stop = stops[s]; break; }
                    let w;
                    if (!stop) {
                        w = (Math.floor(x / DEFAULT_TAB) + 1) * DEFAULT_TAB - x;
                    } else if (stop.k === 'l') {
                        w = stop.x - x;
                    } else {
                        // Right, centre and decimal stops place the text after the tab, up to the
                        // next tab, against the stop.
                        const r = document.createRange();
                        r.setStartAfter(t);
                        const next = tabs[i + 1] && para.contains(tabs[i + 1]) ? tabs[i + 1] : null;
                        if (next) r.setEndBefore(next); else r.setEnd(para, para.childNodes.length);
                        const segW = r.getBoundingClientRect().width;
                        w = stop.k === 'c' ? stop.x - x - segW / 2 : stop.x - x - segW;
                    }
                    t.style.width = Math.max(0, w) + 'px';
                }
            }

            /**
             * Print Layout's own markup, block for block with the Reader's, and the page setup.
             * DocxReader.cs writes them to their own file from a second parse in the background,
             * so the Reader's open never pays for them. The file may still be on its way when a
             * document has just opened: wait for it, briefly. Returns null if it never comes;
             * blocks is null if they do not line up with the Reader's, and the Reader's markup
             * then stands in, on the document's pages but without its own formatting.
             */
            async function printDataOf(b, my) {
                if (b.plData) return b.plData;
                const src = b.print && b.print.src;
                if (!src) return null;
                const url = String(b.assetsBase || '') + src;
                const until = performance.now() + 20000;
                let why = '';       // not there yet is normal; never there is a fault
                for (;;) {
                    try {
                        const r = await fetch(url, { cache: 'no-store' });
                        why = 'status ' + r.status;
                        if (r.ok) {
                            const j = await r.json();
                            const docs = (j.docs || []).map(function (h) { return { href: '', html: xhtmlSelfClosingToHtml(String(h || '')) }; });
                            const split = bookBlocksFromDocs(docs);
                            let blocks = null;
                            if (split.blocks.length === DocumentModel.blocks.length) blocks = split.blocks;
                            else console.warn('Print Layout: ' + split.blocks.length + ' blocks against the Reader\'s ' + DocumentModel.blocks.length);
                            b.plData = j.meta ? { meta: j.meta, blocks: blocks } : null;
                            return b.plData;
                        }
                    } catch (e) { why = e; }
                    if (my !== seq) return null;
                    if (performance.now() > until) { window.tzLogException('Print Layout data, never came', why); return null; }
                    await new Promise(function (res) { setTimeout(res, 250); });
                    if (my !== seq) return null;
                }
            }

            let curBlocks = null;   // the document's Print Layout markup, while a layout runs

            function blockFor(i) {
                const w = document.createElement('div');
                w.className = 'pl-blk';
                w.dataset.bi = String(i);
                const raw = (curBlocks && curBlocks[i] != null) ? curBlocks[i]
                    : (DocumentModel.blocks[i] ? DocumentModel.blocks[i].raw : '');
                w.innerHTML = sanitizeBookHtml(raw);
                resolveImages(w);
                return w;
            }

            function bottomOf(el, body) {
                return el.getBoundingClientRect().bottom - body.getBoundingClientRect().top;
            }

            function textNodesOf(el) {
                const out = [];
                const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
                let n;
                while ((n = tw.nextNode())) if (n.nodeValue.length) out.push(n);
                return out;
            }

            /**
             * Where to cut a text block so that what stays fits above limitY (client px): the
             * first character of the first line that does not fit. Null if no line fits.
             */
            function lineCut(top, limitY) {
                const nodes = textNodesOf(top);
                if (!nodes.length) return null;
                const starts = [];
                let total = 0;
                for (let i = 0; i < nodes.length; i++) { starts.push(total); total += nodes[i].nodeValue.length; }
                const r = document.createRange();
                function at(k) {
                    let lo = 0, hi = nodes.length - 1;
                    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= k) lo = m; else hi = m - 1; }
                    return { node: nodes[lo], off: k - starts[lo] };
                }
                function rect(k) {
                    const p = at(k);
                    r.setStart(p.node, p.off);
                    r.setEnd(p.node, p.off + 1);
                    const rs = r.getClientRects();
                    for (let j = 0; j < rs.length; j++) if (rs[j].height > 0) return rs[j];
                    return null;
                }
                // The first character whose line ends below the limit.
                let lo = 0, hi = total;
                while (lo < hi) {
                    const m = (lo + hi) >> 1;
                    let rc = rect(m), k = m;
                    while (!rc && k > 0) rc = rect(--k);
                    if (rc && rc.bottom > limitY + 0.5) hi = m; else lo = m + 1;
                }
                if (lo >= total) return null;
                let k = lo;
                const rk = rect(k);
                if (!rk) return null;
                // Back to the start of that line.
                let guard = 0;
                while (k > 0 && guard++ < 2000) {
                    const rp = rect(k - 1);
                    if (rp && rp.bottom > rk.top + 1) k--; else if (!rp) k--; else break;
                }
                if (k <= 0) return null;
                const first = rect(0);
                const last = rect(total - 1);
                const lh = rk.height || 16;
                const before = first ? Math.round((rk.top - first.top) / lh) : 2;
                const after = last ? Math.round((last.bottom - rk.top) / lh) : 2;
                return { point: at(k), linesBefore: before, linesAfter: after, lineH: lh };
            }

            /** Split el at a DOM point: el keeps what is before it; returns a copy holding the rest. */
            function splitEl(el, node, off) {
                const r = document.createRange();
                r.setStart(node, off);
                r.setEnd(el, el.childNodes.length);
                const frag = r.extractContents();
                const el2 = el.cloneNode(false);
                el2.appendChild(frag);
                trimEmptyTail(el);
                el.classList.add('pl-cut');
                el2.classList.add('pl-cont');
                el2.classList.remove('w-pbb');
                return el2;
            }

            /**
             * A cut at the very start of a list item or paragraph (Word's recorded break before
             * one) leaves its emptied shell at the end of the half that stays: a blank line that
             * pushed that half past the page (PDR's Release list), and an item counted twice when
             * the list's numbers carry on. Those shells go.
             */
            function trimEmptyTail(el) {
                let node = el;
                while (node && node.lastChild) {
                    const c = node.lastChild;
                    if (c.nodeType === 3) {
                        if (c.nodeValue.length) return;
                        c.remove();
                        continue;
                    }
                    if (c.nodeType !== 1) return;
                    if (c.textContent === '' && !c.querySelector('img, svg, canvas, br, hr, iframe, object, .w-float')
                        && !/^(IMG|SVG|CANVAS|BR|HR|IFRAME|OBJECT)$/i.test(c.tagName)) {
                        c.remove();
                        continue;
                    }
                    node = c;
                }
            }

            /** Split w's top element at a DOM point; returns the wrapper holding the rest. */
            function splitAt(w, node, off) {
                const top = w.firstElementChild;
                const top2 = splitEl(top, node, off);
                if (top.tagName === 'OL' || top.tagName === 'UL') {
                    // A list item cut in two: its second half carries no second number.
                    const lastKept = top.lastElementChild;
                    const firstMoved = top2.firstElementChild;
                    const midItem = lastKept && firstMoved && lastKept.tagName === 'LI' && firstMoved.tagName === 'LI'
                        && lastKept.textContent.length && firstMoved.textContent.length
                        && !(node.nodeType === 3 && off === 0 && node === textNodesOf(firstMoved)[0]);
                    if (midItem) firstMoved.classList.add('pl-cont-li');
                    if (top.tagName === 'OL') {
                        let n = 0;
                        for (let c = top.firstElementChild; c; c = c.nextElementSibling) if (c.tagName === 'LI') n++;
                        top2.setAttribute('start', String((parseInt(top.getAttribute('start') || '1', 10) || 1) + n - (midItem ? 1 : 0)));
                    }
                }
                const w2 = w.cloneNode(false);
                w2.appendChild(top2);
                return w2;
            }

            /** Each cell's row and grid column, merged cells (rowspan, colspan) counted. */
            function gridOf(rows) {
                const occ = [];
                const pos = new Map();
                for (let r = 0; r < rows.length; r++) {
                    occ[r] = occ[r] || {};
                    let c = 0;
                    for (let cell = rows[r].firstElementChild; cell; cell = cell.nextElementSibling) {
                        if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue;
                        while (occ[r][c]) c++;
                        pos.set(cell, { r: r, c: c });
                        const rs = Math.max(1, cell.rowSpan || 1), cs = Math.max(1, cell.colSpan || 1);
                        for (let dr = 0; dr < rs && r + dr < rows.length; dr++) {
                            occ[r + dr] = occ[r + dr] || {};
                            for (let dc = 0; dc < cs; dc++) occ[r + dr][c + dc] = true;
                        }
                        c += cs;
                    }
                }
                return pos;
            }

            /**
             * Split a table at row tr, repeating its heading rows. With rest (tr's second half,
             * from splitRow), tr stays and rest starts the new table; without, tr moves whole.
             */
            function splitTableAt(w, tr, rest) {
                const table = w.firstElementChild;
                const t2 = table.cloneNode(false);
                t2.classList.remove('w-pbb');
                // The blank lines above the table stay above its first part.
                t2.className = t2.className.replace(/(?:^|\s)w-gap\d+/g, '');
                t2.style.removeProperty('--wgap');
                const cg = table.querySelector(':scope > colgroup');
                if (cg) t2.appendChild(cg.cloneNode(true));
                const rows = Array.prototype.slice.call(table.querySelectorAll(':scope > tr, :scope > tbody > tr, :scope > thead > tr'));
                const idx = rows.indexOf(tr);
                if (idx < 0 || (idx === 0 && !rest)) return null;
                // A merged cell (rowspan) from above that runs on past the cut: it ends with
                // this page, and an empty cell carries its column on the next -- otherwise the
                // next page's rows lose a column and their cells slide left into narrow ones.
                const pos = gridOf(rows);
                const first = rest || tr;                       // the next page's first row
                const trCells = Array.prototype.slice.call(tr.children);
                const firstCells = Array.prototype.slice.call(first.children);   // rest mirrors tr cell for cell
                pos.forEach(function (p, cell) {
                    const rs = cell.rowSpan || 1;
                    if (p.r >= idx || p.r + rs <= idx) return;  // not running past the cut
                    // Cut before tr: the cell keeps the rows above it. Cut inside tr: it keeps tr too.
                    cell.rowSpan = rest ? idx - p.r + 1 : idx - p.r;
                    const ph = cell.cloneNode(false);
                    ph.rowSpan = p.r + rs - idx;
                    ph.classList.add('pl-cont');
                    // Before the first cell of that row that sits right of it.
                    let before = null;
                    for (let k = 0; k < trCells.length; k++) {
                        const q = pos.get(trCells[k]);
                        if (q && q.c > p.c) { before = firstCells[k] || null; break; }
                    }
                    if (before) first.insertBefore(ph, before); else first.appendChild(ph);
                });
                // Headings that would fill half the next page are not repeated: nothing of the table would ever get past them.
                let heads = 0, high = 0;
                while (heads < idx && rows[heads].querySelector(':scope > th')) high += rows[heads++].getBoundingClientRect().height;
                if (high < (pm.h - pm.mt - pm.mb) * PX / 2) for (let i = 0; i < heads; i++) t2.appendChild(rows[i].cloneNode(true));
                if (rest) t2.appendChild(rest);
                for (let i = rest ? idx + 1 : idx; i < rows.length; i++) t2.appendChild(rows[i]);
                const w2 = w.cloneNode(false);
                w2.style.paddingTop = '';
                w2.appendChild(t2);
                return w2;
            }

            /**
             * A table row that runs past limitY, cut across the page as Word does unless the row
             * is marked "can't split": in each cell what fits stays, the rest -- to the line --
             * goes to a copy of the row, which is returned. Null to move the row whole. With
             * force (a break Word recorded), no widow and orphan rule: Word has already decided. 'page': taller than a page
             * of its own, even a row that is not to be split is, as in Word.
             */
            function splitRow(tr, limitY, force) {
                if (tr.classList.contains('w-cs') && force !== 'page') return null;
                const cells = Array.prototype.slice.call(tr.children);
                for (let c = 0; c < cells.length; c++) if ((cells[c].rowSpan || 1) > 1) return null;
                const tr2 = tr.cloneNode(false);
                const moves = [];
                let kept = false, moved = false;
                for (let c = 0; c < cells.length; c++) {
                    const td = cells[c];
                    const td2 = td.cloneNode(false);
                    tr2.appendChild(td2);
                    const kids = Array.prototype.slice.call(td.childNodes);
                    let i = 0;
                    let split = null;
                    for (; i < kids.length; i++) {
                        const k = kids[i];
                        if (k.nodeType !== 1) {
                            if (k.nodeType === 3 && /\S/.test(k.nodeValue)) return null;   // loose text: not ours to cut
                            continue;
                        }
                        const rc = k.getBoundingClientRect();
                        if (rc.bottom <= limitY + 0.5) { kept = true; continue; }
                        if (rc.top < limitY && /^(P|H[1-6]|UL|OL)$/.test(k.tagName)) {
                            const cut = lineCut(k, limitY);
                            // Widows and orphans in a cell too: two lines on each side.
                            if (cut && (force ? cut.linesBefore >= 1 : cut.linesBefore >= 2 && cut.linesAfter >= 2)) split = { el: k, cut: cut };
                        }
                        break;
                    }
                    moves.push({ td2: td2, kids: kids, from: i, split: split });
                    if (split) kept = true;
                    if (i < kids.length) moved = true;
                }
                if (!kept || !moved) return null;
                // Nothing is changed until every cell is known to work out.
                for (let m = 0; m < moves.length; m++) {
                    const mv = moves[m];
                    let i = mv.from;
                    if (mv.split) { mv.td2.appendChild(splitEl(mv.split.el, mv.split.cut.point.node, mv.split.cut.point.off)); i++; }
                    for (; i < mv.kids.length; i++) mv.td2.appendChild(mv.kids[i]);
                }
                // A row's least height (w:trHeight) is the whole row's, not each half's.
                tr.classList.add('pl-rsplit');
                tr2.classList.add('pl-rsplit');
                return tr2;
            }

            /** w overflows body: cut it where the page ends. Returns the rest, or null to move it whole (to run over, when it is `alone`). */
            function cutForPage(w, body, contentH, alone) {
                const top = w.firstElementChild;
                if (!top) return null;
                const limitY = body.getBoundingClientRect().top + contentH;
                if (top.tagName === 'TABLE') {
                    const rows = top.querySelectorAll(':scope > tr, :scope > tbody > tr');
                    for (let i = 0; i < rows.length; i++) {
                        if (rows[i].getBoundingClientRect().bottom <= limitY + 0.5) continue;
                        const rest = splitRow(rows[i], limitY);
                        if (rest) return splitTableAt(w, rows[i], rest);
                        // With only headings above it, which are repeated, it would be no better off on the next page: a row taller
                        // than a page made a thousand pages of headings, and it and all after it were lost (2026-12-29).
                        let heads = 0;
                        while (heads < i && rows[heads].querySelector(':scope > th')) heads++;
                        if (i > heads) return splitTableAt(w, rows[i]);
                        if (!alone) return null;
                        const tall = splitRow(rows[i], limitY, 'page');
                        return tall ? splitTableAt(w, rows[i], tall) : rows[i + 1] ? splitTableAt(w, rows[i + 1]) : null;
                    }
                    return null;
                }
                if (!/^(P|H[1-6]|UL|OL|PRE|BLOCKQUOTE|DIV)$/.test(top.tagName)) return null;
                const cut = lineCut(top, limitY);
                if (!cut) return null;
                // Widows and orphans: two lines at least on each side, as Word does by default.
                if (cut.linesBefore < 2) return null;
                if (cut.linesAfter < 2 && cut.linesBefore >= 3) {
                    const again = lineCut(top, limitY - cut.lineH);
                    if (again && again.linesBefore >= 2) return splitAt(w, again.point.node, again.point.off);
                    return null;
                }
                return splitAt(w, cut.point.node, cut.point.off);
            }

            /** Word's recorded page breaks inside w: the first one with something before it. */
            function renderedBreak(w) {
                const marks = w.querySelectorAll('.w-lrpb');
                for (let i = 0; i < marks.length; i++) {
                    const m = marks[i];
                    const pre = document.createRange();
                    pre.setStart(w, 0);
                    pre.setEndBefore(m);
                    if (/\S/.test(pre.toString())) return m;
                    m.remove();      // at the very start: the block itself begins the page
                    w.dataset.lrpbStart = '1';
                }
                return null;
            }

            function splitAtMark(w, m, body) {
                const top = w.firstElementChild;
                if (top.tagName === 'TABLE') {
                    const tr = m.closest('tr');
                    if (!tr) { m.remove(); return null; }
                    // Word broke the page inside this row: cut every cell at the mark's line, as
                    // Word did, rather than moving the whole row. The row's other cells carry
                    // their own marks for the same break; they go too.
                    const tmp = !w.isConnected;
                    if (tmp) body.appendChild(w);
                    const y = m.getBoundingClientRect().top;
                    tr.querySelectorAll('.w-lrpb').forEach(function (k) { k.remove(); });
                    const rest = splitRow(tr, y, true);
                    if (tmp) w.remove();
                    return rest ? splitTableAt(w, tr, rest) : splitTableAt(w, tr);
                }
                const parent = m.parentNode;
                const idx = Array.prototype.indexOf.call(parent.childNodes, m);
                m.remove();
                return splitAt(w, parent, idx);
            }

            /**
             * Shapes Word floats over the text (text boxes, lines; DocxReader FloatHtml) take no room
             * in it. Their CSS places them from a base this sets: where their paragraph was --
             * this block's top ("self"), the block before's top ("prevtop") or bottom ("prev", with
             * the blank lines in between in --wfg) -- or the page's edge.
             */
            function placeFloats(w, body) {
                const fl = w.querySelectorAll('.w-float');
                if (!fl.length) return;
                const bt = body.getBoundingClientRect().top;
                const prev = w.previousElementSibling;
                for (let i = 0; i < fl.length; i++) {
                    const el = fl[i];
                    const v = el.dataset.fv, a = el.dataset.fa;
                    let base = 0, ownGap = false;
                    const g = (body.parentElement && body.parentElement._g) || pm;
                    if (v === 'page' || v === 'topMargin') { base = -g.mt * PX; ownGap = true; }
                    else if (v === 'margin') { base = 0; ownGap = true; }
                    else if (a === 'self') { base = w.getBoundingClientRect().top - bt; ownGap = true; }
                    else if (a === 'prevtop') { base = prev ? prev.getBoundingClientRect().top - bt : 0; ownGap = true; }
                    else if (!prev) base = 0;
                    else if (isFloatBlock(prev)) base = prev.getBoundingClientRect().top - bt;   // takes no room
                    else {
                        // Below the block before, and the space after its last paragraph.
                        const last = prev.lastElementChild;
                        base = prev.getBoundingClientRect().bottom - bt + (last ? parseFloat(getComputedStyle(last).marginBottom) || 0 : 0);
                    }
                    el.style.setProperty('--wfbase', base + 'px');
                    if (ownGap) el.style.setProperty('--wfg', '0px');
                    el.style.setProperty('--wfx', el.dataset.fh === 'page' ? (-g.ml * PX) + 'px' : '0px');
                    if (el.dataset.line != null && !el.firstChild) drawLine(el);
                }
            }

            function isFloatBlock(w) {
                const t = w && w.firstElementChild;
                return !!t && t.classList.contains('w-float') && !t.nextElementSibling;
            }

            function drawLine(el) {
                const p = String(el.dataset.line).split('|');
                const w = el.offsetWidth, h = el.offsetHeight;
                const ns = 'http://www.w3.org/2000/svg';
                const svg = document.createElementNS(ns, 'svg');
                svg.setAttribute('width', String(Math.max(1, w)));
                svg.setAttribute('height', String(Math.max(1, h)));
                svg.style.cssText = 'position:absolute;left:0;top:0;overflow:visible;';
                const ln = document.createElementNS(ns, 'line');
                const fh = p[0].indexOf('h') >= 0, fv = p[0].indexOf('v') >= 0;
                ln.setAttribute('x1', String(fh ? w : 0)); ln.setAttribute('x2', String(fh ? 0 : w));
                ln.setAttribute('y1', String(fv ? h : 0)); ln.setAttribute('y2', String(fv ? 0 : h));
                const sw = (parseFloat(p[1]) || 0.75) * PX;
                ln.setAttribute('stroke', /^#[0-9a-f]{3,8}$/i.test(p[2]) ? p[2] : '#000');
                ln.setAttribute('stroke-width', String(sw));
                if (p[3] === 'dash') ln.setAttribute('stroke-dasharray', (4 * sw) + ' ' + (3 * sw));
                svg.appendChild(ln);
                el.appendChild(svg);
            }

            /** How far down the page its content reaches, in px. */
            function fillOf(body) {
                const last = body.lastElementChild;
                return last ? bottomOf(last, body) : 0;
            }

            function isHeadingBlock(w) {
                const t = w && w.firstElementChild;
                return !!t && /^H[1-6]$/.test(t.tagName) && !t.classList.contains('pl-cut');
            }

            async function build(key, anchor) {
                const my = ++seq;
                layingOut = my;
                goingTo = anchor;
                builtKey = null;
                pagesEl.innerHTML = '';
                setScale(1);
                const data = await printDataOf(book, my);
                if (my !== seq) return;
                if (!data) {
                    layingOut = 0;
                    pm = null;
                    const note = document.createElement('div');
                    note.className = 'pl-note';
                    note.textContent = 'This document\'s pages could not be laid out. The Reader shows all of it.';
                    pagesEl.appendChild(note);
                    return;
                }
                const p = pm = data.meta;
                styleEl.textContent = scopeCss(p.css) + fontFactors(p.fonts || []);
                if (document.fonts && document.fonts.ready) await document.fonts.ready;
                if (my !== seq) return;
                curBlocks = data.blocks;

                // Each section's page size and margins (a landscape section has its own); the
                // first block of each section after the first says which (w-s<n>).
                const secs = (p.secs && p.secs.length) ? p.secs : [p];
                let g = secs[0];
                let contentH = (g.h - g.mt - g.mb) * PX;
                const useMarks = !!p.lrpb;
                let page = newSheet(g);
                let natural = false;      // the current page began at a natural break
                let scrolled = false, putAt = 0;
                let t0 = performance.now();
                // Keep the window answering on a long document, or a long table in one.
                const breathe = async function () {
                    if (performance.now() - t0 <= 40) return;
                    await new Promise(function (res) { setTimeout(res, 0); });
                    t0 = performance.now();
                };
                const n = DocumentModel.blocks.length;

                // At a natural break, the room the page before still had: blank lines above the
                // block that moves on fitted there, as in Word, and only the rest come along.
                // (PDR's "6.2 Roles" began 36pt down its page with all of them; Word's is at the top.)
                let topRoom = null;
                const startPage = function (isNatural) {
                    page = newSheet(g);
                    natural = isNatural;
                };
                // Within a point: sections of one document often differ by a twip or two (A4 as
                // 16838 or 16840), which is the same page.
                const sameGeom = function (a, b) {
                    const near = function (x, y) { return Math.abs(x - y) < 1; };
                    return near(a.w, b.w) && near(a.h, b.h) && near(a.mt, b.mt) && near(a.mb, b.mb) && near(a.ml, b.ml) && near(a.mr, b.mr);
                };
                const place = function (w) {
                    if (natural && !page.body.childElementCount && w.firstElementChild)
                        w.firstElementChild.classList.add('pl-top');   // no space before at the top of a page
                    page.body.appendChild(w);
                    // Blank lines above a table: a table with collapsed borders takes no padding,
                    // so its wrapper carries them (PDR lost one under each section heading).
                    // A paragraph with a top border too: Word draws it under them, not over them.
                    // (The gap is kept on the element, so placing it again finds it.)
                    const t = w.firstElementChild;
                    const onWrap = !!t && !t.classList.contains('pl-cont')
                        && (t.tagName === 'TABLE' || t.classList.contains('w-bdt'));
                    if (onWrap && /(?:^|\s)w-gap/.test(t.className)) {
                        let gap = t.dataset.plGap;
                        if (gap == null) t.dataset.plGap = gap = getComputedStyle(t).getPropertyValue('--wgap').trim();
                        w.style.paddingTop = gap ? 'calc(' + gap + ')' : '';
                        if (t.tagName !== 'TABLE') t.style.setProperty('--wgap', '0px');
                    }
                    if (topRoom != null && page.body.firstElementChild === w) {
                        const el = onWrap ? w : t;
                        const gapPx = el ? parseFloat(getComputedStyle(el).paddingTop) || 0 : 0;
                        if (gapPx > 0 && /(?:^|\s)w-gap/.test(t.className)) {
                            const keep = Math.max(0, gapPx - topRoom) + 'px';
                            if (el === w) w.style.paddingTop = keep; else t.style.setProperty('--wgap', keep);
                        }
                    }
                    topRoom = null;
                    placeFloats(w, page.body);
                };

                for (let i = 0; i < n; i++) {
                    if (my !== seq) return;
                    const first = blockFor(i);
                    const fc = first.firstElementChild;
                    const sm = fc && /(?:^|\s)w-s(\d+)(?:\s|$)/.exec(fc.className);
                    if (sm) {
                        // A new section, which starts a page unless it is continuous (its own
                        // type, Word's w:type) -- and pages of another size start one anyway, as in
                        // Word. Blank lines above the break stay on the page before it. An empty
                        // page so far just takes the new size.
                        const ng = secs[Math.min(+sm[1], secs.length - 1)];
                        const resize = !sameGeom(ng, g);
                        g = ng;
                        contentH = (g.h - g.mt - g.mb) * PX;
                        if (page.body.childElementCount) {
                            if (resize || ng.t !== 'continuous') {
                                startPage(false);
                                fc.style.setProperty('--wgap', '0px');
                            } else (page.sheet._mid = page.sheet._mid || []).push(ng);   // starts part-way down: see finishPages
                        } else if (resize) {
                            const natNow = natural;
                            page.sheet.remove();
                            startPage(natNow);
                        } else page.sheet._g = ng;   // same size: the page is the new section's (its header, its numbers)
                    }
                    if (fc && fc.classList.contains('w-pbb') && page.body.childElementCount) startPage(false);
                    // The block, and the pieces it is cut into, in order.
                    const queue = [first];
                    while (queue.length) {
                        await breathe();
                        if (my !== seq) return;
                        const w = queue.shift();
                        let m = null;
                        if (useMarks) {
                            m = renderedBreak(w);
                            if (w.dataset.lrpbStart) {
                                delete w.dataset.lrpbStart;
                                if (page.body.childElementCount && fillOf(page.body) >= MARK_FILL * contentH) {
                                    const room = Math.max(0, contentH - fillOf(page.body));
                                    startPage(true);
                                    topRoom = room;
                                }
                            }
                        }
                        place(w);
                        layoutTabs(w, page.body.getBoundingClientRect().left);
                        // Word's own page breaks inside this block, where it recorded them: the
                        // text after one starts the next page -- but only when this page is
                        // nearly full there too. The marks are where Word broke when the file was
                        // last saved; some are out of date, and where this layout has already
                        // broken a little earlier, following one too would leave a page with a
                        // few lines on it (PDR went to 35 pages against Word's 27 that way).
                        while (m) {
                            const y = m.getBoundingClientRect().top - page.body.getBoundingClientRect().top;
                            if (y >= MARK_FILL * contentH && y <= contentH + 1) {
                                const rest = splitAtMark(w, m, page.body);
                                if (rest) { rest.dataset.lrpbStart = '1'; queue.unshift(rest); }
                                break;
                            }
                            m.remove();
                            m = renderedBreak(w);
                        }
                        if (bottomOf(w, page.body) <= contentH + 1) continue;
                        // It runs past the bottom of the page.
                        const lonely = page.body.childElementCount === 1;
                        const cut = cutForPage(w, page.body, contentH, lonely);
                        if (cut) {
                            startPage(true);
                            queue.unshift(cut);
                            continue;
                        }
                        if (!lonely) {
                            w.remove();
                            // A heading goes with what follows it.
                            const prev = page.body.lastElementChild;
                            const carry = (isHeadingBlock(prev) && page.body.childElementCount > 1) ? prev : null;
                            if (carry) carry.remove();
                            const room = Math.max(0, contentH - fillOf(page.body));
                            startPage(true);
                            topRoom = room;
                            if (carry) place(carry);
                            queue.unshift(w);
                            continue;
                        }
                        // Taller than a page on its own and nothing to cut: it runs over.
                    }
                    if (!scrolled && i >= anchor) {
                        scrolled = true;
                        scrollToBlock(anchor);   // at zoom 1 for now (layingOut)
                        putAt = root.scrollTop;  // short of it, when the pages below are not there yet
                    }
                }
                finishPages();
                builtKey = key;
                layingOut = 0;
                // Now fit the pages to the window, keeping the place shown (the reader may have
                // scrolled while it was laid out).
                let at = scrolled && root.scrollTop !== putAt ? firstVisibleBlock() : -1;
                if (at < 0) at = anchor;
                fitZoom();
                // Exactly where it was left, if that is still the place asked for.
                if (leftAt.has(key)) root.scrollTop = leftAt.get(key) * (+pagesEl.dataset.scale || 1);
                if (!leftAt.has(key) || firstVisibleBlock() !== at) scrollToBlock(at);
                showPlace();
                repaintFindHighlights();
                window.showDebugTelemetry('print layout: ' + pagesEl.childElementCount + ' pages');
            }

            /** Headers and footers, with their page numbers, once the pages are counted. */
            // Each page takes its own section's header and footer (DocxReader resolves what a
            // section inherits): the first page of a section with a different first page takes
            // "first", even-numbered pages "even" where the document turns them on (p.eo). The number restarts where a
            // section says (w:pgNumType start) and is written in its format (PDR's front matter is
            // i, ii; its body starts at 3, counting on from them, as in Word's PDF).
            function finishPages() {
                const p = pm;
                const parts = p.hf || {};
                addSideBlanks(p);
                const sheets = pagesEl.querySelectorAll(':scope > .pl-sheet');
                const total = sheets.length;
                const pick = function (refs, num, firstPage) {
                    if (!refs) return '';
                    const kind = firstPage ? 'first' : (p.eo && num % 2 === 0 && refs.even != null ? 'even' : 'default');
                    return refs[kind] != null ? (parts[refs[kind]] || '') : '';
                };
                for (const { sheet, g, num, first } of numberedPages(sheets, p)) {
                    const label = pageLabel(num, g.pf);
                    addBand(sheet, 'pl-hdr', pick(g.hr, num, first), 'top', g.hd, label, total);
                    addBand(sheet, 'pl-ftr', pick(g.fr, num, first), 'bottom', g.fd, label, total);
                }
            }

            /**
             * The sheets with their page numbers and sections. `blankBefore(sheet, prev, g, num)`
             * may put a blank page before one that starts a section, and says whether it did.
             */
            function* numberedPages(sheets, p, blankBefore) {
                let num = 0, prev = null;
                for (const sheet of sheets) {
                    const g = sheet._g || p, opens = g !== prev, restarts = opens && g.ps != null;
                    let next = restarts ? g.ps : num + 1;
                    if (opens && prev && blankBefore && blankBefore(sheet, prev, g, next) && !restarts) next++;
                    prev = g;
                    num = next;
                    yield { sheet: sheet, g: g, num: num, first: opens && !!g.tp };
                    // A continuous section that starts part-way down this page: the page keeps the
                    // header, footer and number of the section it began in, but it is the new
                    // section's first page -- its count restarts here, and the next page is its
                    // second. (PDR's section 2 starts low on page 3, which shows "iii"; page 4
                    // shows "ii" under the inherited header, as in Word's PDF.)
                    for (const part of sheet._mid || []) {
                        if (part.ps != null) num = part.ps;
                        prev = part;
                    }
                }
            }

            /**
             * A section that starts on an odd (or even) page (Word's w:type oddPage / evenPage):
             * when it would start on the other kind, Word leaves a blank page before it, which
             * belongs to the section before (its header, footer and numbering). "Odd" is the
             * page's number, not its place in the file.
             */
            function addSideBlanks(p) {
                const sheets = Array.from(pagesEl.querySelectorAll(':scope > .pl-sheet'));
                Array.from(numberedPages(sheets, p, function (sheet, prev, g, num) {
                    if (g.t !== 'oddPage' && g.t !== 'evenPage') return false;
                    if ((num % 2 === 1) === (g.t === 'oddPage')) return false;
                    pagesEl.insertBefore(newSheet(prev).sheet, sheet);
                    return true;
                }));
            }

            /** A page number in Word's format for it (w:pgNumType fmt). */
            function pageLabel(n, fmt) {
                const roman = function (v) {
                    if (v <= 0 || v >= 4000) return String(v);
                    const r = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
                    let s = '';
                    for (let k = 0; k < r.length; k++) while (v >= r[k][0]) { s += r[k][1]; v -= r[k][0]; }
                    return s;
                };
                // Word's letters: a..z, then aa..zz (the letter repeated).
                const letters = function (v) { return v <= 0 ? String(v) : String.fromCharCode(97 + (v - 1) % 26).repeat(Math.floor((v - 1) / 26) + 1); };
                switch (fmt) {
                    case 'lowerRoman': return roman(n);
                    case 'upperRoman': return roman(n).toUpperCase();
                    case 'lowerLetter': return letters(n);
                    case 'upperLetter': return letters(n).toUpperCase();
                    default: return String(n);
                }
            }

            function addBand(sheet, cls, html, edge, dist, pageNo, total) {
                if (!html) return;
                const p = sheet._g || pm;
                const band = document.createElement('div');
                band.className = cls;
                band.style[edge] = (dist * PX) + 'px';
                band.style.left = (p.ml * PX) + 'px';
                band.style.width = ((p.w - p.ml - p.mr) * PX) + 'px';
                band.innerHTML = sanitizeBookHtml(html);
                resolveImages(band);
                const f = band.querySelectorAll('.w-fld');
                for (let i = 0; i < f.length; i++)
                    f[i].textContent = f[i].getAttribute('data-fld') === 'NUMPAGES' ? String(total) : String(pageNo);
                sheet.appendChild(band);
                layoutTabs(band, band.getBoundingClientRect().left);
            }

            // --- Viewing -----------------------------------------------------------------

            /** Shrink the pages to the window when it is narrower than a page; never enlarge. */
            function fitZoom() {
                if (!root || !pm || (layingOut && layingOut === seq)) return;
                const avail = root.clientWidth - 32;
                let w = pm.w * PX;
                if (pm.secs) for (let i = 0; i < pm.secs.length; i++) w = Math.max(w, pm.secs[i].w * PX);
                const z = (avail > 100 && avail < w) ? Math.max(0.3, avail / w) : 1;
                const was = +pagesEl.dataset.scale || 1, top = root.scrollTop;
                setScale(z);
                if (z !== was) root.scrollTop = top * z / was;   // the same place, at the new size
            }

            /**
             * Scale the laid-out pages as a picture (a transform), not with CSS zoom: zoom lays the
             * text out again at the smaller size, where lines wrap a little differently, and pages
             * ended up to 15 px lower than they were laid out. The sizer takes the scaled size.
             */
            function setScale(z) {
                pagesEl.dataset.scale = String(z);
                if (z === 1) {
                    pagesEl.style.transform = '';
                    pagesEl.style.width = '';
                    pagesEl.style.minWidth = '';
                    sizer.style.height = '';
                    sizer.style.overflow = '';
                    return;
                }
                pagesEl.style.transformOrigin = '0 0';
                pagesEl.style.transform = 'scale(' + z + ')';
                pagesEl.style.width = (root.clientWidth / z) + 'px';   // centred in the window once scaled
                pagesEl.style.minWidth = '0';
                sizer.style.overflow = 'clip';   // not hidden: a hidden box can be scrolled by scrollIntoView, find, focus
                sizer.style.height = Math.ceil(pagesEl.offsetHeight * z) + 'px';
            }

            function scrollToBlock(bi) {
                if (!root || !pagesEl) return false;
                if (!bi) { root.scrollTop = 0; return true; }   // the first page from its top edge
                const el = pagesEl.querySelector('.pl-blk[data-bi="' + (bi | 0) + '"]');
                if (!el) return false;
                const r = el.getBoundingClientRect(), rr = root.getBoundingClientRect();
                // At the top exactly: with room above it, the block before counts as the first one
                // showing, and each return went back a paragraph.
                root.scrollTop += Math.ceil(r.top - rr.top);
                return true;
            }

            function firstVisibleBlock() {
                const rr = root.getBoundingClientRect();
                const blocks = pagesEl.querySelectorAll('.pl-blk');
                // Binary search: blocks are in document order, top to bottom.
                // Past the last line, on the empty foot of the last page: the last line. It said none, and the document came back at its top.
                let lo = 0, hi = blocks.length - 1, best = hi;
                while (lo <= hi) {
                    const m = (lo + hi) >> 1;
                    const b = blocks[m].getBoundingClientRect();
                    if (b.bottom > rr.top + 8) { best = m; hi = m - 1; } else lo = m + 1;
                }
                return best >= 0 ? (parseInt(blocks[best].dataset.bi, 10) || 0) : -1;
            }

            function bindKeys() {
                if (keyBound) return;
                keyBound = true;
                window.addEventListener('keydown', function (e) {
                    if (!active || !root) return;
                    if (e.altKey || e.metaKey) return;
                    const t = e.target;
                    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
                    if (t && t.closest && t.closest('#sidebar, .find-bar, #findBar')) return;
                    const page = root.clientHeight - 40;
                    let dy = null;
                    switch (e.key) {
                        case 'PageDown': dy = page; break;
                        case 'PageUp': dy = -page; break;
                        case ' ': if (!e.ctrlKey) dy = e.shiftKey ? -page : page; break;
                        case 'ArrowDown': if (!e.ctrlKey) dy = 40; break;
                        case 'ArrowUp': if (!e.ctrlKey) dy = -40; break;
                        case 'Home': if (e.ctrlKey) dy = -root.scrollHeight; break;
                        case 'End': if (e.ctrlKey) dy = root.scrollHeight; break;
                    }
                    if (dy == null) return;
                    root.scrollTop += dy;
                    e.preventDefault();
                    e.stopImmediatePropagation();
                }, true);
            }

            window.tzPrintLayout = {
                /** Settings > Word documents in print layout. */
                setWanted: function (on) {
                    wanted = !!on;
                    sync();
                },
                /** A document has loaded: its payload if it is a Word document, else null; and the block to open at. */
                load: function (data, at) {
                    const next = (data && data.source === 'docx' && data.print) ? data : null;
                    if (!next) {
                        seq++;
                        book = null;
                        hide(false);
                        return;
                    }
                    book = next;
                    pm = null;
                    builtKey = null;
                    sync(at);
                },
                /** The block at the top of the pages, or the one they will open at while they are being laid out. */
                readingBlock: function () { return layingOut ? goingTo : firstVisibleBlock(); },
                /** What search paints and scrolls: the pages' box and the lines on them. One cut by a page is there in parts. */
                box: function () { return root; },
                lines: function () { return layingOut ? [] : pagesEl.querySelectorAll('.pl-blk'); },
                atEnd: function () { return !layingOut && !!root && root.scrollTop + root.clientHeight >= root.scrollHeight - 4; },
                /** The Reader went to a block (the outline, a resume): follow it here. */
                followBlock: function (bi, resume) {
                    // Coming back to a block that is showing: it is already where it was left in it.
                    if (active && !(resume && firstVisibleBlock() === bi)) scrollToBlock(bi);
                },
                get active() { return active; }
            };
        })();
