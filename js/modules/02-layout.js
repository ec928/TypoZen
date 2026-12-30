// TypoZen module: 02-layout.js
// Lines 499-3027 of the former monolith. Classic script; shares page globals.
// Load order is fixed -- see js/modules/load-order.json and TypoZen_Template.html.

        /**
         * --- Two-column paging geometry ---
         *
         * A "page" is one screenful: both visible columns plus the gap after them, which is
         * exactly how far scrollLeft moves to turn a page.
         *
         * These read the layout Chromium produced rather than trying to predict it. The
         * previous version walked the blocks accumulating offsetHeight and incremented a
         * column counter whenever the running total passed the column height, then derived
         * the page from that. It is a reimplementation of the browser's column breaker, and
         * it disagreed with the real thing as soon as margin collapsing, blockquote spacing
         * or a heading's break behaviour came into play. The error accumulated over the
         * document, so paging away and back landed pages earlier than it started -- exactly
         * what "go to pages 5 and 6, switch to 1-Col, switch back, arrive at 3 and 4" is.
         *
         * The single-column path never had this problem because it always used real rects.
         *
         * Safe to measure because virtualisation is off in 2-column mode
         * (DocumentModel.shouldVirtualize returns false for .two-col-layout), so every
         * block is mounted and has a real position in the column flow.
         */
        /**
         * Is the document laid out as pages right now?
         *
         * This, not .two-col-layout, is what the paging machinery keys off. Both 1- and
         * 2-column pagination are the same CSS multi-column layout scrolled horizontally;
         * the column count only decides how much fits on a page.
         */
        function isPaginatedLayout() {
            return !!(editor && editor.classList.contains('page-mode'));
        }

        /**
         * PageMap counts *spreads* (one horizontal step = one screenful). In 2-column
         * mode a spread is two leaf pages under the columns. Leaf numbers are display
         * only — never seek, mount, or store them. All * 2 / + 1 arithmetic lives here.
         *
         * @param {number} spread0 0-based spread index from PageMap.current()
         * @param {number} spreadCount total spreads from PageMap.count()
         * @param {boolean} twoCol
         * @returns {{ twoCol:boolean, left:number, right:number, totalLeaves:number,
         *            bubble:string, spread0:number, spreadCount:number }}
         */
        /**
         * Is the page total still part guess?
         *
         * True while page windowing has ranges it has never laid out. Only the ranges the
         * reader has actually visited are measured; the rest are inferred from pages-per-
         * block, and that figure is refined every time another range is measured. So the
         * total is an estimate that improves, and saying so is the difference between an
         * error bar and a lie.
         */
        function pageTotalIsApproximate() {
            if (!pageWindowingActive()) return false;
            return !PageChunks.allMeasured();
        }

        /**
         * Where the reader is in a book, in the book's own terms: the unit (chapter, or named
         * front/back matter) the page belongs to, and its page within that unit -- counted from
         * the layout on screen, never estimated (Ed, 2026-10-01). In 2-Col it describes the
         * right-hand page, which is where the label sits. Null when this is not a book or the
         * layout cannot be measured yet.
         *
         * Exact because a unit is always laid out whole: ranges are cut on unit boundaries
         * (PageChunks.setBounds) and every unit starts a page (data-unit-start).
         */
        function bookPagePosition() {
            if (window.tzPrintLayout && window.tzPrintLayout.active) return null;   // Word's pages, not these
            if (!_bookUnits || !_bookUnits.length) return null;
            if (!editor || !DocumentModel || DocumentModel.kind !== 'epub' || !DocumentModel.blocks) return null;
            const n = DocumentModel.blocks.length;
            const twoCol = state.columns === 2;
            const stride = PageGeometry.stride();
            if (!(stride > 1)) return null;
            const pitch = twoCol ? stride / 2 : stride;
            let leaves;
            if (twoCol) {
                leaves = Math.max(1, Math.round((editor.scrollWidth + getPageTwoColGap()) / pitch));
                if (PageGeometry._spreadPad()) leaves = Math.max(1, leaves - 1);
            } else {
                leaves = PageGeometry.localCount();
            }
            const spread = PageGeometry.localIndex();
            const rightLeaf = Math.min(leaves - 1, twoCol ? spread * 2 + 1 : spread);
            let leaf = twoCol ? spread * 2 : spread;
            if (leaf > leaves - 1) leaf = leaves - 1;

            let a = 0, b = n;
            if (pageWindowingActive() && PageChunks.mounted >= 0) {
                a = PageChunks.firstBlockOfChunk(PageChunks.mounted);
                b = PageChunks.endBlockOfChunk(PageChunks.mounted, n);
            }
            // Measured on every call, never cached: a text-size correction can move a
            // chapter by a page while the range keeps its width, and a cache keyed on the
            // width then labelled Chapter One's first page as the Prologue's last (Ed,
            // 2026-10-01, Nemesis Games). It is a few dozen rectangles from a settled layout.
            const list = [];
            {
                const edRect = editor.getBoundingClientRect();
                const sl = editor.scrollLeft || 0;
                const leafOf = function (bi) {
                    for (let k = bi; k < Math.min(b, bi + 8); k++) {
                        const el = lineOnPage(k);
                        if (!el) continue;
                        const r = drawnRect(el);
                        if (!r) continue;
                        return Math.max(0, Math.floor(((r.left - edRect.left) + sl + PAGE_EDGE_SLOP) / pitch));
                    }
                    return null;
                };
                for (let i = 0; i < _bookUnits.length; i++) {
                    const u = _bookUnits[i];
                    if (u.end <= a || u.start >= b) continue;
                    const lf = u.start <= a ? 0 : leafOf(u.start);
                    if (lf == null) continue;
                    if (list.length && lf <= list[list.length - 1].leaf) { list[list.length - 1] = { u: u, leaf: lf }; continue; }
                    list.push({ u: u, leaf: lf });
                }
            }
            if (!list.length) return null;
            let k = 0;
            while (k + 1 < list.length && list[k + 1].leaf <= leaf) k++;
            const first = list[k].leaf;
            const next = (k + 1 < list.length) ? list[k + 1].leaf : leaves;
            return { label: list[k].u.label, title: list[k].u.title, page: leaf - first + 1,
                pages: Math.max(1, next - first), unit: list[k].u,
                atEnd: b >= n && rightLeaf >= leaves - 1 };
        }

        /** Progress to the status bar ("progress:24|0.2415"), when percent or minute-scale fraction changes. */
        let _lastProgressPosted = '';
        function postBookProgress() {
            const prog = Math.max(0, Math.min(1, bookProgress()));
            const p = Math.round(prog * 100);
            const sig = p + '|' + Math.round(prog * 1000);
            if (sig === _lastProgressPosted) return;
            _lastProgressPosted = sig;
            postAboutDocument('progress:' + p + '|' + prog.toFixed(4));
        }

        /** Progress through a book, 0..1, by words before the page on screen. */
        function bookProgress() {
            const pos = bookPagePosition();
            if (pos ? pos.atEnd : window.tzPrintLayout && window.tzPrintLayout.active && window.tzPrintLayout.atEnd()) return 1;
            const bi = topLineOnScreen();
            return bookProgressOfBlock(bi >= 0 ? bi : 0);
        }

        function pageDisplayFromSpread(spread0, spreadCount, twoCol) {
            const n = Math.max(1, spreadCount | 0);
            const s = Math.max(0, Math.min(spread0 | 0, n - 1));
            if (twoCol) {
                const totalLeaves = n * 2;
                const left = s * 2 + 1;
                const right = Math.min(left + 1, totalLeaves);
                return {
                    twoCol: true,
                    left: left,
                    right: right,
                    totalLeaves: totalLeaves,
                    bubble: left + '–' + right + ' / ' + totalLeaves,
                    spread0: s,
                    spreadCount: n
                };
            }
            return {
                twoCol: false,
                left: s + 1,
                right: s + 1,
                totalLeaves: n,
                bubble: (s + 1) + ' / ' + n,
                spread0: s,
                spreadCount: n
            };
        }

        /**
         * The page number, at the bottom right.
         *
         * Read straight from the page map, so they are a check on it rather than
         * decoration: if the numbering skips, repeats, or disagrees with what a page turn
         * does, the map is wrong and it shows immediately.
         *
         * A 2-column page is a spread: it shows the right-hand page's number. A book shows its
         * place under the left column and the page under the right.
         */
        // A picture that finishes loading changes the layout, and the label said what it was
        // before: American Gods opened on "Front Matter, Page 1 of 1" with three pages there,
        // until the next key (2026-11-22). Load events do not bubble: listen in the capture
        // phase, and redraw once per burst of pictures.
        let _pageLabelAfterPics = null;
        if (editor && !editor.__tzPicLabel) {
            editor.__tzPicLabel = true;
            const onPic = function (e) {
                if (!e.target || e.target.tagName !== 'IMG') return;
                if (_pageLabelAfterPics) return;
                _pageLabelAfterPics = setTimeout(function () {
                    _pageLabelAfterPics = null;
                    if (isPaginatedLayout()) updatePageIndicator();
                }, 150);
            };
            editor.addEventListener('load', onPic, true);
            editor.addEventListener('error', onPic, true);
        }

        function currentPageStatusText() {
            if (window.tzPdfActive || (window.tzPrintLayout && window.tzPrintLayout.active)) return '';
            if (!isPaginatedLayout() || !PageMap.ensure()) return '';
            const bookPos = bookPagePosition();
            if (bookPos) {
                let picsLoading = false;
                const u = bookPos.unit || {};
                Array.prototype.some.call(editor.querySelectorAll('img'), function (im) {
                    if (im.complete && !im.hasAttribute('data-pending')) return false;
                    const blk = im.closest && im.closest('.block[data-model-index]');
                    const mi = blk ? +blk.getAttribute('data-model-index') : -1;
                    if (u.start != null && u.end != null && !(mi >= u.start && mi < u.end)) return false;
                    picsLoading = true;
                    return true;
                });
                return 'Page ' + bookPos.page + ' of ' + (picsLoading ? '~' : '') + bookPos.pages;
            }
            const d = pageDisplayFromSpread(PageMap.current(), PageMap.count(), state.columns === 2);
            return 'Page ' + d.left + ' of ' + (pageTotalIsApproximate() ? '~' : '') + d.totalLeaves;
        }

        function updatePageIndicator() {
            updatePageScrubber();
            const host = document.getElementById('page-indicator');
            if (host) host.style.display = 'none';
            if (window.tzPdfActive || (window.tzPrintLayout && window.tzPrintLayout.active)) return;
            if (!isPaginatedLayout() || !PageMap.ensure()) return;
            if (bookPagePosition()) postBookProgress();
            postChapterLabel();
        }

        /**
         * Leaf page number → spread index (PageMap addresses spreads). In 2-column mode
         * the display shows two leaf numbers per spread; the user enters a leaf.
         */
        function openGoToPageDialog() {
            if (window.tzPdfActive) { window.tzPdfGotoPrompt(); return; }
            // A book has no whole-book page numbers to go to; the outline and scrubber move
            // through it instead.
            if (bookPagePosition() || (window.tzPrintLayout && window.tzPrintLayout.active)) return;
            if (!isPaginatedLayout() || !PageMap.ensure()) return;
            const twoCol = state.columns === 2;
            const d = pageDisplayFromSpread(PageMap.current(), PageMap.count(), twoCol);
            openPageNumberDialog({
                total: d.totalLeaves, current: d.left, approx: pageTotalIsApproximate(),
                go: function (leaf) {
                    if (!isPaginatedLayout() || !PageMap.ensure()) return;
                    const clamped = Math.min(leaf, d.totalLeaves);
                    const spread0 = twoCol ? Math.floor((clamped - 1) / 2) : (clamped - 1);
                    captureReturnJump();
                    PageMap.goto(spread0);
                    // The last page, or past it, means the end. The total shown is an estimate
                    // until the last range is laid out, and going there corrects it: go again
                    // until the end stops moving (it landed short of the end, 2026-12-06).
                    if (leaf >= d.totalLeaves) {
                        for (let i = 0; i < 4 && PageMap.current() < PageMap.count() - 1; i++) PageMap.goto(PageMap.count() - 1);
                    }
                    const t = topLeftModelIndexTwoCol();
                    if (t >= 0) readerIsAt(t);
                    updatePageIndicator();
                    postChapterLabel();
                    caretToTopOfPageInView();
                }
            });
        }

        /**
         * After Go to page, where you can type: the caret at the start of the first line on the
         * page in view, as Word's Go To puts it. It stayed where it was, pages away, so the
         * first letter typed turned the view back there and landed there (2026-12-06). The
         * first LINE in view, not the first block: a paragraph begun on the page before starts
         * off screen.
         */
        function caretToTopOfPageInView() {
            if (state.mode === 'source' || !editor || !editor.isContentEditable) return;
            const range = startOfTextInView();
            if (!range) return;
            focusBlock(getAncestorBlock(range.startContainer));
            selectRange(range);
            updateActiveBlock();
        }
        /** The start of the first line on screen, as a range; null when there is no line there. */
        function startOfTextInView() {
            const view = mainContainer.getBoundingClientRect();
            const ed = editor.getBoundingClientRect();
            const lo = Math.max(view.left, ed.left) - 1, hi = Math.min(view.right, ed.right) + 1;
            let best = null;
            for (const b of editor.querySelectorAll('.block')) {
                for (const r of b.getClientRects()) {
                    if (r.width < 1 || r.height < 1 || r.left < lo || r.right > hi
                        || r.bottom < view.top || r.top > view.bottom) continue;
                    if (!best || r.left < best.r.left - 2 || (Math.abs(r.left - best.r.left) <= 2 && r.top < best.r.top)) best = { b, r };
                }
            }
            if (!best) return null;
            let range = document.caretRangeFromPoint
                ? document.caretRangeFromPoint(best.r.left + 1, best.r.top + Math.min(4, best.r.height / 2)) : null;
            if (!range || !best.b.contains(range.startContainer)) {
                range = document.createRange();
                range.selectNodeContents(best.b);
                range.collapse(true);
            }
            return range;
        }

        // --- Go to page dialog ---------------------------------------------------------
        // One panel for a document's pages and a PDF's (tzPdfGotoPrompt). Focus goes back
        // where it was before go() runs, as it did when this was window.prompt.
        let _gotoPageGo = null;
        function closeGoToPageModal() {
            const m = document.getElementById('gotoModal');
            if (!m || m.hidden) return;
            m.hidden = true;
            m.classList.remove('open');
            _gotoPageGo = null;
            if (window.tzPdfActive) return;
            returnFocusToText(m);
        }

        /** opts: { total, current, approx, go(page) }; page is 1-based and at least 1. */
        function openPageNumberDialog(opts) {
            const m = document.getElementById('gotoModal');
            const input = document.getElementById('gotoModalPage');
            if (!m || !input) return false;
            const label = document.getElementById('gotoModalRange');
            const note = document.getElementById('gotoModalNote');
            if (label) label.textContent = 'Page number (1\u2013' + (opts.approx ? '~' : '') + opts.total + ')';
            if (note) note.hidden = !opts.approx;
            input.max = String(opts.total);
            input.value = String(opts.current);
            _gotoPageGo = opts.go;
            hideSelPop();
            hideLinkPop();
            m.hidden = false;
            m.classList.add('open');
            keyboardTo(input, { select: true });
            return true;
        }

        (function wireGoToPageModal() {
            const m = document.getElementById('gotoModal');
            if (!m || m.__tzWired) return;
            m.__tzWired = true;
            const commit = function () {
                const raw = (document.getElementById('gotoModalPage') || {}).value || '';
                const page = parseInt(String(raw).replace(/[^\d].*$/, '').trim(), 10);
                const go = _gotoPageGo;
                closeGoToPageModal();
                if (!go || !isFinite(page) || page < 1) return;
                go(page);
            };
            const ok = document.getElementById('gotoModalOk');
            const close = document.getElementById('gotoModalClose');
            const cancel = document.getElementById('gotoModalCancel');
            if (ok) ok.addEventListener('click', commit);
            if (close) close.addEventListener('click', closeGoToPageModal);
            if (cancel) cancel.addEventListener('click', closeGoToPageModal);
            m.addEventListener('click', function (e) { if (e.target === m) closeGoToPageModal(); });
            // Its own keys: Enter goes, Esc closes, and nothing reaches the page-turning and
            // editing handlers behind it.
            m.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeGoToPageModal(); }
                else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commit(); }
                else e.stopPropagation();
            });
        })();

        /**
         * Position in the whole book, in pages.
         *
         * The editor's own scrollbar spans the range currently laid out and nothing more --
         * about 28 pages of a 1400-page novel -- so dragging it could not reach either end.
         * This addresses pages, which is the coordinate the paginated model is built on and
         * the only one that describes the document however little of it is mounted.
         * PageMap.goto() already mounts the range a page falls in, so seeking anywhere is
         * the same operation as turning a page.
         */
        let _scrubDragging = false;

        function updatePageScrubber() {
            const host = document.getElementById('page-scrubber');
            const range = document.getElementById('page-scrubber-range');
            if (!host || !range) return;
            const setScrubberShown = function (on) {
                host.style.display = on ? 'block' : 'none';
                document.body.classList.toggle('tz-scrubber-active', on);
            };
            // A PDF in Pages mode gets the same scrubber, over its own pages (tzPdfPaging,
            // 10-pdf.js). It had a scroll bar there that did nothing useful and no way to
            // cross the document at a glance (Ed, 2026-09-30).
            if (window.tzPdfActive) {
                paintChapterMarks();   // hides the marks: a PDF has none
                const p = window.tzPdfPaging();
                if (!p) { setScrubberShown(false); return; }
                setScrubberShown(true);
                if (_scrubDragging) return;
                range.max = String(Math.max(0, p.pages - 1));
                range.value = String(Math.max(0, Math.min(p.page - 1, p.pages - 1)));
                return;
            }
            if (!isPaginatedLayout() || !PageMap.ensure()) {
                setScrubberShown(false);
                return;
            }
            setScrubberShown(true);
            // While a drag is in flight the thumb belongs to the reader: writing a position
            // into it from the view they have not arrived at yet fights their hand.
            if (_scrubDragging) return;
            // A book: the track is the whole text, in thousandths, by words read.
            if (scrubberIsBookProgress()) {
                range.max = '1000';
                range.value = String(Math.round(bookProgress() * 1000));
                paintChapterMarks();
                schedulePaintScrubberTicks();
                return;
            }
            paintChapterMarks();
            const total = Math.max(1, PageMap.count());
            range.max = String(total - 1);
            range.value = String(Math.max(0, Math.min(PageMap.current(), total - 1)));
            schedulePaintScrubberTicks();
        }

        /**
         * Where each chapter starts, along the scrubber -- and in an omnibus, where each novel
         * starts, taller; in a paginated document, its sections and subsections by heading (Ed,
         * 2026-10-01). Drawn on a canvas behind the track at the same coordinate the thumb uses
         * (text position for a book, page for a document), so a mark is where dragging to it
         * lands. Hundreds of marks as CSS gradients (how bookmark ticks are drawn) would restyle
         * on every turn; this redraws only when the width, theme, document or page total changes.
         */
        let _chapterMarksKey = '';
        function paintChapterMarks() {
            const host = document.getElementById('page-scrubber');
            const range = document.getElementById('page-scrubber-range');
            if (!host || !range) return;
            let cv = document.getElementById('page-scrubber-marks');
            const book = scrubberIsBookProgress();
            const doc = !book && !window.tzPdfActive && DocumentModel.kind !== 'epub' && DocumentModel.blocks && isPaginatedLayout();
            if (!book && !doc) {
                if (cv) cv.style.display = 'none';
                _chapterMarksKey = '';
                return;
            }
            if (!cv) {
                cv = document.createElement('canvas');
                cv.id = 'page-scrubber-marks';
                cv.setAttribute('aria-hidden', 'true');
                host.insertBefore(cv, range);
            }
            cv.style.display = 'block';
            const w = range.clientWidth, h = range.clientHeight || 15;
            const tx = getComputedStyle(document.documentElement).getPropertyValue('--tx').trim() || '#888888';
            const dpr = window.devicePixelRatio || 1;
            // A document's thumb moves by page, and its page total is part estimate until every
            // range has been laid out, so the total is in the key: marks follow it as it settles.
            const pages = doc ? Math.max(1, PageMap.count()) : 0;
            const key = (book ? 'b' : 'd') + '|' + w + 'x' + h + '|' + dpr + '|' + tx + '|' + (book ? _bookUnits.length : pages)
                + '|' + (book && bookWordPrefix() ? 'w' : '') + '|' + DocumentModel.blocks.length + '|' + (window.__docGen || 0);
            if (key === _chapterMarksKey) return;
            _chapterMarksKey = key;
            cv.width = Math.max(1, Math.round(w * dpr));
            cv.height = Math.max(1, Math.round(h * dpr));
            const ctx = cv.getContext('2d');
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, w, h);
            // The thumb's centre travels from half a thumb in from each end (11px thumb).
            const half = 5.5;
            const minor = [], major = [];
            if (book) {
                const xAt = function (bi) { return half + (w - 2 * half) * bookProgressOfBlock(bi); };
                let lastBook = -1;
                for (const u of _bookUnits) {
                    if ((u.bookId | 0) > 0 && u.bookId !== lastBook) { major.push(xAt(u.start)); lastBook = u.bookId; }
                    if (u.isChapter && !/ • Section (?!1 of)/.test(u.label)) minor.push(xAt(u.start));
                }
                if (major.length < 2) major.length = 0;   // one book: no novel marks
            } else {
                // Headings, by one rule for any document: the top level used more than once is
                // its sections (taller marks) -- a level used once is the title -- and the next
                // level down its subsections (hairlines). Placed by page, as the thumb moves.
                const heads = [];
                const blocks = DocumentModel.blocks;
                for (let i = 0; i < blocks.length; i++) {
                    const m = /^(#{1,6})\s/.exec(String(blocks[i] && blocks[i].raw != null ? blocks[i].raw : ''));
                    if (m) heads.push({ bi: i, level: m[1].length });
                }
                const counts = [0, 0, 0, 0, 0, 0, 0];
                for (const hd of heads) counts[hd.level]++;
                let top = 0, next = 0;
                for (let l = 1; l <= 6; l++) if (counts[l] >= 2) { top = l; break; }
                if (top) for (let l = top + 1; l <= 6; l++) if (counts[l] >= 1) { next = l; break; }
                const den = Math.max(1, pages - 1);
                const xAt = function (bi) {
                    const p = PageMap.pageOfBlock(bi);
                    return half + (w - 2 * half) * Math.max(0, Math.min(1, (p >= 0 ? p : 0) / den));
                };
                for (const hd of heads) {
                    if (hd.level === top) major.push(xAt(hd.bi));
                    else if (hd.level === next) minor.push(xAt(hd.bi));
                }
            }
            // A minor mark is skipped where it would touch the one before it (closer than 3px
            // reads as a smear) or a major mark; the rest are drawn.
            const mid = h / 2;
            ctx.fillStyle = tx;
            ctx.globalAlpha = 0.3;
            let lastX = -10;
            for (const x of minor) {
                if (x - lastX < 3) continue;
                if (major.some(function (n) { return Math.abs(n - x) < 3; })) { lastX = x; continue; }
                ctx.fillRect(Math.round(x) - 0.5, mid - 2, 1, 4);
                lastX = x;
            }
            ctx.globalAlpha = 0.45;   // quiet: glanced at, not read (Ed, 2026-10-01)
            for (const x of major) ctx.fillRect(Math.round(x) - 0.5, mid - 4, 1, 8);
            ctx.globalAlpha = 1;
        }

        /** Books move by position in the text, not by whole-book page numbers (there are none). */
        function scrubberIsBookProgress() {
            return !window.tzPdfActive && _bookUnits && _bookUnits.length > 0
                && DocumentModel.kind === 'epub';
        }

        function bindPageScrubber() {
            if (mainContainer && !mainContainer.__tzPageScrollGuard) {
                mainContainer.__tzPageScrollGuard = true;
                mainContainer.addEventListener('scroll', function () {
                    if (isPaginatedLayout() && (mainContainer.scrollTop !== 0 || mainContainer.scrollLeft !== 0)) {
                        mainContainer.scrollTop = 0;
                        mainContainer.scrollLeft = 0;
                    }
                }, { passive: true });
            }
            const range = document.getElementById('page-scrubber-range');
            const bubble = document.getElementById('page-scrubber-bubble');
            if (!range || range.__tzBound) return;
            range.__tzBound = true;

            function showBubble() {
                if (!bubble) return;
                if (window.tzPdfActive) {
                    const max = parseInt(range.max, 10) || 0;
                    const at = parseInt(range.value, 10) || 0;
                    bubble.textContent = (at + 1) + ' / ' + (max + 1);
                    bubble.style.left = (max > 0 ? (at / max) * 100 : 0) + '%';
                    bubble.classList.add('showing');
                    return;
                }
                if (scrubberIsBookProgress()) {
                    const at = parseInt(range.value, 10) || 0;
                    const u = bookUnitOfBlock(bookBlockAtProgress(at / 1000));
                    bubble.textContent = (u ? u.label + ' • ' : '') + Math.round(at / 10) + '%';
                    bubble.style.left = (at / 10) + '%';
                    bubble.classList.add('showing');
                    return;
                }
                const total = Math.max(1, PageMap.count());
                const v = parseInt(range.value, 10) || 0;
                // Scrubber steps are spreads; the bubble shows leaf pages via the helper.
                const twoCol = state.columns === 2;
                const d = pageDisplayFromSpread(v, total, twoCol);
                const approx = pageTotalIsApproximate();
                bubble.textContent = approx
                    ? String(d.bubble).replace(/\/ (\d+)$/, '/ ~$1')
                    : d.bubble;
                bubble.style.left = (total > 1 ? (v / (total - 1)) * 100 : 0) + '%';
                bubble.classList.add('showing');
            }
            function hideBubble() { if (bubble) bubble.classList.remove('showing'); }

            function seek() {
                _scrubDragging = false;
                hideBubble();
                const v = parseInt(range.value, 10);
                if (!isFinite(v)) return;
                if (window.tzPdfActive) {
                    window.tzPdfGotoPage(v + 1);
                    return;
                }
                const wantedEnd = v >= (parseInt(range.max, 10) || 0);
                if (scrubberIsBookProgress()) {
                    captureReturnJump();
                    if (!wantedEnd) {
                        goToPageHoldingBlock(bookBlockAtProgress(v / 1000));
                        updatePageIndicator();
                        return;
                    }
                } else {
                    PageMap.goto(v);
                }
                // Pages beyond the ranges that have been laid out are an estimate, so
                // arriving somewhere re-measures it and the total moves: dragging to the end
                // of a 2,907-page estimate landed on page 5,210 of a now 5,355-page book --
                // the last range of the book, but visibly short of its end. Settle onto
                // whatever the last page turns out to be once we are standing on it.
                if (wantedEnd) {
                    // Go to the last BLOCK, not the last estimated page.
                    //
                    // The end of a document is knowable exactly -- it is the final block --
                    // whereas count() is part estimate until every range has been laid out.
                    // Chasing count()-1 chased a number that moved underneath the chase:
                    // each arrival measured another range, the total changed, and three
                    // attempts still stopped 126 blocks short of the end of the 45,486-block
                    // omnibus. Asking for the page holding the last block's last character
                    // needs no estimate and cannot be short.
                    let landed = false;
                    const lastBlock = (DocumentModel.blocks && DocumentModel.blocks.length)
                        ? DocumentModel.blocks.length - 1 : -1;
                    if (lastBlock >= 0) {
                        goToPageHoldingBlock(lastBlock);
                        // Its last character, not its first line: a last block can
                        // span pages (holdBlockEndForCurrentGoto).
                        holdBlockEndForCurrentGoto();
                        landed = true;
                    }
                    if (!landed) {
                        for (let i = 0; i < 3; i++) {
                            const last = Math.max(0, PageMap.count() - 1);
                            if (PageMap.current() >= last) break;
                            PageMap.goto(last);
                        }
                    }
                }

                // Dragging the scrubber is a reader saying where they are, so it moves the
                // reading anchor -- the same as turning a page, and for the same reason.
                //
                // Only PageMap.step() used to set it, and the anchor is what a column switch
                // restores. So: read to page 576, drag the thumb back to the title page,
                // switch to 2-column, and the switch put you back at page 576 -- it had been
                // told the reader was still there. Reported exactly that way.
                //
                // Set here rather than inside PageMap.goto(), which would look tidier and be
                // wrong: goto() is also the tail of the column switch itself, and re-reading
                // the anchor from the view a switch just produced replaces "what I was
                // reading" with "the top of the page it landed on", so switching back and
                // forth walks backwards a page at a time. That is the decay the comment on
                // step() describes. The distinction is not where the code sits, it is
                // whether a person asked to move.
                const t = topLeftModelIndexTwoCol();
                if (t >= 0) readerIsAt(t);

                updatePageIndicator();
            }

            // Seek on release rather than on every input event: a drag across a novel would
            // otherwise mount a range per pixel of travel, and a mount lays out 800 blocks.
            // The bubble is what makes that acceptable -- it names the page under the thumb
            // while the view stays where it is.
            range.addEventListener('pointerdown', function () { _scrubDragging = true; showBubble(); });
            range.addEventListener('input', showBubble);
            range.addEventListener('change', seek);
            range.addEventListener('blur', function () { _scrubDragging = false; hideBubble(); });
        }

        /** Put the editor into or out of page layout to match the current view state. */
        function syncPaginationClass() {
            if (!editor) return;
            const on = state.pageAdvance && state.mode !== 'source';
            const was = editor.classList.contains('page-mode');
            if (on === was) {
                document.body.classList.toggle('tz-pages', on);
                return;
            }
            editor.classList.toggle('page-mode', on);
            document.body.classList.toggle('tz-pages', on);
            PageMap.invalidate();
            // Entering or leaving pagination changes what a page is, so nothing measured
            // under the old layout describes the new one.
            PageChunks.invalidate();
            if (on && mainContainer) {
                mainContainer.scrollTop = 0;
                mainContainer.scrollLeft = 0;
                mainContainer.style.overflow = 'hidden';
            }
            if (!on) {
                editor.scrollLeft = 0;
                currentTwoColPage = 0;
                // Drop any leftover inline column overrides from broken experiments.
                editor.style.columnWidth = '';
                editor.style.columnGap = '';
                editor.style.columnCount = '';
                editor.style.columnFill = '';
                editor.style.paddingLeft = '';
                editor.style.paddingRight = '';
            }
            // Leaving pagination: hide the scrubber immediately before any remount.
            // Entering pagination: wait until after any remount so PageMap doesn't measure
            // the stale virtualized blocks first and throw the work away.
            if (!on) updatePageIndicator();

            // Pagination and virtualisation are incompatible: the browser can only break
            // content into pages it has actually laid out, so a mounted window of blocks
            // yields a handful of pages for a whole book. shouldVirtualize() already
            // refuses in page mode, but that is only consulted on a (re)mount -- without
            // forcing one here the document stays virtualised and 4582 lines reported 3
            // pages. This is the cost the page model buys: full layout while paginated.
            try {
                // Going to Source: Preview is hidden and is built afresh on the way back. A
                // remount here laid out the whole document unseen and moved Source's caret to
                // the start of its line (2026-12-23).
                if (state.mode === 'source') {
                    if (on) updatePageIndicator();
                    return;
                }
                const shouldVirt = DocumentModel.shouldVirtualize();
                // Pages drew one part: out of it the rest has to come, or the page is taken for the whole document.
                if (DocumentModel.virtEnabled === shouldVirt && !DocumentModel.partDrawn) {
                    if (on) updatePageIndicator();
                    return;
                }
                const wasRestoring = HistoryManager.isRestoring;
                HistoryManager.isRestoring = true;
                const at = _readingAnchor;        // not measured: the page is another shape already
                // Entering pagination on a large document lays out ONE range instead of
                // remounting the whole thing.
                //
                // Not "remount everything, then narrow it": loadMarkdownContent paints
                // progressively, so a window mounted synchronously beforehand was buried by
                // the deferred batches arriving after it -- 4167 elements for a 3767-block
                // document. The full mount is skipped entirely, which is also where the
                // saving is. Turning virtualisation off by hand is what the remount was for.
                //
                // This is the only chokepoint that catches every route into pagination:
                // applyViewState turns pages on itself rather than through a
                // command, so hooking a command missed the selector entirely.
                const windowing = PAGE_WINDOWING_ENABLED
                    && on
                    && DocumentModel.blocks
                    && DocumentModel.blocks.length >= PAGE_WINDOW_MIN_BLOCKS;
                // Books must never remount via loadMarkdownContent(toMarkdown()): that
                // treats publisher HTML as Markdown and paints raw <div class="calibre…">.
                if (DocumentModel.kind === 'epub') {
                    remountBookSurface(at);
                    if (on) updatePageIndicator();
                } else if (windowing) {
                    DocumentModel.virtEnabled = false;
                    unbindVirtScroll();
                    PageChunks.ensure(DocumentModel.blocks.length);
                    mountPageChunk(PageChunks.chunkOfBlock(at));
                    if (on) updatePageIndicator();
                } else {
                    PageChunks.mounted = -1;
                    // DocumentModel.blocks is already parsed in memory; skip toMarkdown/fromMarkdown.
                    // When applyViewState is driving the switch, it owns the landing jump via
                    // goToPageHoldingBlock / restoreStickyDocumentLine so omit the competing 20ms timer.
                    loadMarkdownContent(null, {
                        reuseModel: true,
                        stickyLine: _applyingViewState ? 0 : modelBlockStartLine(at), stickyAtTop: true
                    });
                    if (on) updatePageIndicator();
                }
                HistoryManager.isRestoring = wasRestoring;
            } catch (e) {
                window.tzLogException('syncPaginationClass: remount', e);
            }
        }

        // A block that begins a page can measure a few pixels short of the boundary: the
        // column break falls on its margin edge, and sub-pixel layout adds to that.
        // Measured in the running app, a block starting page 4 at x=3452 reported 3450, so
        // a 1px epsilon floored it onto page 3 and every switch landed a page early.
        // --- PAGE GEOMETRY (complete rewrite) -----------------------------------------
        // One owner for: page height, column sizing, page stride, and horizontal seek.
        // Callers: PageMap, applyPageModeHeight, mountPageChunk, resize, scrubber.
        //
        // Contract (1-column):
        //   column-width = paneW (integer px), column-gap = 0, column-count = auto
        //   pageStride   = paneW   (identical integer — never clientWidth+gap guesswork)
        //   scrollLeft   = pageIndex * pageStride
        //
        // Contract (2-column):
        //   column-width = floor((paneW - gap) / 2), column-gap = 60
        //   pageStride   = paneW + gap   (one screen of two columns, then the following gap)
        //   scrollLeft   = pageIndex * pageStride
        //   An odd leftover column is padded so the last spread is [leftover | empty],
        //   never [previous-right | leftover]. Without the pad, go() clamps that last
        //   seek to maxScroll, which is half a stride, and the right-hand leaf slides
        //   onto the left (page 104 becoming page 105).
        //
        // Native scrollbars are hidden (body.tz-pages); the scrubber is the only track.
        // -----------------------------------------------------------------------------
        const PAGE_EDGE_SLOP = 12;
        const PAGE_FOOT_RESERVE = 20;
        function getPageTwoColGap() {
            const ed = document.getElementById('editor');
            const fs = (ed && parseFloat(window.getComputedStyle(ed).fontSize)) || 16;
            return Math.max(Math.round(fs * 2.5), getPageMarginPads().left);
        }

        const PageGeometry = {
            _stride: 0,
            _paneW: 0,
            _pageH: 0,
            _twoCol: false,

            /** The height a page has: the document's area, less top padding and scrubber clearance. */
            _roomH: function () {
                const box = document.getElementById('editor-wrapper') || mainContainer;
                if (!box) return 0;
                const padTop = parseFloat(window.getComputedStyle(box).paddingTop) || 0;
                return Math.max(0, box.clientHeight - Math.round(padTop) - PAGE_FOOT_RESERVE);
            },

            /** Has the area changed size since the pages were laid out for it? */
            outgrown: function () {
                return this._stride > 0 && (Math.abs(editor.getBoundingClientRect().width - this._paneW) > 1 || this._roomH() !== this._pageH);
            },

            clear: function () {
                this._stride = 0;
                this._paneW = 0;
                this._twoCol = false;
                if (!editor) return;
                this._removeSpreadPad();
                editor.style.height = '';
                editor.style.width = '';
                editor.style.maxWidth = '';
                editor.style.minWidth = '';
                editor.style.columnWidth = '';
                editor.style.columnGap = '';
                editor.style.columnCount = '';
                editor.style.columnFill = '';
                editor.style.paddingLeft = '';
                editor.style.paddingRight = '';
                editor.style.boxSizing = '';
                // relayout() sets this; clear() is its opposite and must undo all of it.
                editor.style.removeProperty('--tz-page-h');
                editor.scrollLeft = 0;
            },

            _spreadPad: function () {
                return editor ? editor.querySelector('.tz-spread-pad') : null;
            },

            _removeSpreadPad: function () {
                const pad = this._spreadPad();
                if (pad && pad.parentNode) pad.parentNode.removeChild(pad);
            },

            /**
             * A 2-col range with an odd column count cannot park its leftover column on
             * the left of a spread: maxScroll is half a stride short of that, so the last
             * turn shows the previous right-hand leaf on the left. Force an even count
             * with an empty trailing column. Even counts are left alone — a pad there
             * would invent a blank extra spread.
             */
            _syncSpreadPad: function () {
                if (!editor) return;
                const existing = this._spreadPad();
                if (!this._twoCol || !(this._stride > 0)) {
                    if (existing) this._removeSpreadPad();
                    return;
                }
                const pitch = this._stride / 2;
                if (!(pitch > 0)) return;
                const nColNow = Math.max(1, Math.round(
                    (editor.scrollWidth + getPageTwoColGap()) / pitch));
                const contentCols = existing ? Math.max(1, nColNow - 1) : nColNow;
                if (contentCols % 2 === 1) {
                    if (existing) return;
                    const el = document.createElement('div');
                    el.className = 'tz-spread-pad';
                    el.setAttribute('aria-hidden', 'true');
                    el.style.breakBefore = 'column';
                    el.style.height = '1px';
                    el.style.visibility = 'hidden';
                    editor.appendChild(el);
                    void editor.offsetWidth;
                } else if (existing) {
                    this._removeSpreadPad();
                    void editor.offsetWidth;
                }
            },

            /** Recompute pane size, lock columns, cache stride. Returns stride. */
            relayout: function () {
                if (!editor || !isPaginatedLayout()) {
                    this.clear();
                    document.body.classList.remove('tz-pages');
                    return 0;
                }
                document.body.classList.add('tz-pages');
                if (mainContainer) {
                    mainContainer.scrollLeft = 0;
                    mainContainer.scrollTop = 0;
                    mainContainer.style.overflow = 'hidden';
                }

                const h = this._pageH = this._roomH();

                // Every write here is guarded on change. relayout() runs from a
                // ResizeObserver on the editor, so any style that alters its box schedules
                // another observation -- and re-applying identical values on every pass is
                // what produced "ResizeObserver loop completed with undelivered
                // notifications" for each layout.
                const setStyle = function (prop, value) {
                    if (editor.style[prop] !== value) editor.style[prop] = value;
                };

                setStyle('boxSizing', 'border-box');
                setStyle('minWidth', '0');
                setStyle('paddingLeft', '0');
                setStyle('paddingRight', '0');
                setStyle('height', h > 40 ? (h + 'px') : '');
                setStyle('columnFill', 'auto');
                setStyle('columnCount', 'auto');

                // Publish the page box so CSS can size a plate against the page rather than
                // against the window.
                //
                // vh is the window, and the page is the window minus the tab strip, toolbar
                // and status bar -- so a cover bounded by 66vh stopped 240px short of the
                // bottom of a 763px page, and stopped there harder the more chrome was on
                // screen. Worse, it shrank covers below their own resolution: Matter ships
                // 510x680 and was being painted at 391x521. This is the only number that
                // actually describes the space a page has, and it is already computed here.
                if (h > 40) editor.style.setProperty('--tz-page-h', h + 'px');
                else editor.style.removeProperty('--tz-page-h');

                // Force layout, then read the only width we will ever trust.
                //
                // Fractional, deliberately. width:100% resolves against a parent that is very
                // often fractional -- 911.36px and 1848.32px, measured in the running app --
                // and the browser lays the columns out on that. Flooring it to an integer
                // made the stride disagree with the real column pitch by a third of a pixel a
                // page: invisible on page 2, 148px of drift by page 411, with the previous
                // column showing down the margin.
                //
                // Pinning the pane to a whole number of pixels fixed the arithmetic and broke
                // something worse: a pixel width does not follow its container, so collapsing
                // the sidebar or resizing the window left the column at its old size and the
                // text ran off the edge of the window until something happened to relayout.
                //
                // A fractional stride costs nothing, because drift only accumulates when
                // pages are stepped by addition. Every seek here is index * stride computed
                // from the page number, so the error is one rounding, once, and never grows.
                void editor.offsetWidth;
                // getBoundingClientRect(), not clientWidth: clientWidth is rounded to an
                // integer and rounding it back is the whole bug. Padding and border are set
                // to zero above, so the border box and the content box are the same.
                //
                // Refuse a pane we cannot measure, rather than inventing one. A hidden
                // editor -- Source mode, or the gap in a tab switch where the outgoing
                // document has been torn down -- measures 0, and Math.max(1, 0) turned
                // "I cannot measure this" into a one-pixel column. One pixel is a
                // perfectly valid-looking number: it is > 0, so _stride passed every
                // later guard, and column-width: 1px went out to the layout, where a
                // document sets one glyph per line. Returning 0 puts this back in the
                // same shape as go(), which already refuses rather than seeking to zero.
                // The previous column styles stay put; the ResizeObserver re-measures the
                // moment the editor is on screen again.
                const measured = editor.getBoundingClientRect().width || editor.clientWidth;
                if (!(measured > 1)) {
                    this._stride = 0;
                    this._paneW = 0;
                    return 0;
                }
                let paneW = measured;
                setStyle('width', '100%');
                setStyle('maxWidth', '100%');
                const twoCol = state.columns === 2;
                const gap = twoCol ? getPageTwoColGap() : 0;

                // The exact width the browser will use, not a floor of it: with column-count
                // auto the used width is (pane - gap) / N whatever we ask for, so asking for
                // the same figure keeps our arithmetic and its layout identical.
                let colW;
                let stride;
                if (twoCol) {
                    colW = Math.max(1, (paneW - gap) / 2);
                    // Two columns plus the gap between them fill the pane; the next spread
                    // begins after the trailing gap.
                    stride = paneW + gap;
                } else {
                    colW = paneW;
                    stride = paneW; // gap 0 => stride is the column pitch exactly
                }

                setStyle('columnGap', gap + 'px');
                setStyle('columnWidth', colW + 'px');
                void editor.offsetWidth;

                this._paneW = paneW;
                this._twoCol = twoCol;
                this._stride = stride;
                this._syncSpreadPad();
                return this._stride;
            },

            stride: function () {
                if (!(this._stride > 0)) this.relayout();
                return this._stride > 0 ? this._stride : 1;
            },

            maxScroll: function () {
                if (!editor) return 0;
                return Math.max(0, editor.scrollWidth - editor.clientWidth);
            },

            localCount: function () {
                if (!editor || !isPaginatedLayout()) return 1;
                const s = this.stride();
                // scrollWidth is the multicol overflow extent; with our lock it is ~ n * stride
                // (or n*stride - gap for 2-col). ceil((sw-1)/s) matches PageMap's old contract.
                const byContent = Math.max(1, Math.ceil((Math.max(editor.scrollWidth, s) - 1) / s));

                // ...but never more pages than the reader can actually reach.
                //
                // Those are different numbers. Content extent says how far the text runs;
                // maxScroll says how far the view can travel, and it is scrollWidth minus a
                // viewport. Paging assigns scrollLeft = i * stride and clamps to maxScroll,
                // so any page whose start lies beyond it is not a page you can turn to --
                // the seek lands on the same pixels as the one before, localIndex reports
                // the page you were already on, and stepLocal's safety net falls through to
                // crossing into the next range. At the end of the document there is no next
                // range, so the reader is simply stuck: "cannot get past page 164 of 166".
                //
                // In one column the two agree, which is why this survived so long. They
                // part company where the stride covers two columns and a gap.
                //
                // That reasoning was right about the symptom and wrong about the cure. The
                // page whose start lies past maxScroll is still a page of TEXT -- go() ends
                // it at maxScroll precisely so its tail shows flush to the right edge --
                // and dropping it from the count means nobody ever asks for it. The view
                // then stops at the last whole boundary and everything between there and
                // the end of the content is never painted at all: reading a .txt in
                // 2-column Pages lost blocks 792-799 crossing every 800-block range
                // boundary, silently, with no sign to the reader that a paragraph had gone.
                //
                // So the count is the content, and localIndex() below is what keeps the
                // reader from being stranded on it.
                return byContent;
            },

            localIndex: function () {
                if (!editor || !isPaginatedLayout()) return 0;
                const s = this.stride();
                const sl = editor.scrollLeft || 0;
                const n = this.localCount();
                // Parked at the end of the scroll range IS the last page.
                //
                // The final page of a range is usually partial, so its start sits beyond
                // maxScroll and go() clamps there. Rounding scrollLeft/stride then names
                // the page before it, the map and the view disagree about whether the range
                // is exhausted, and stepLocal reads a turn onto that page as "did not move"
                // -- which is the stranding the count clamp above was trying to prevent.
                // Answering from the scroll position instead keeps both honest: the tail
                // gets a page of its own, and the turn after it crosses into the next range.
                //
                // Guarded by "the last page actually overhangs" -- (n-1)*stride > maxScroll
                // -- and not by scroll position alone. Being at maxScroll is ordinary when
                // the last page starts within it, and claiming the last page then reports a
                // number from the wrong layout: a 2-col -> 1-col -> 2-col round trip came
                // back saying page 48 of a 21-page map, with the right content under it,
                // because the geometry is briefly inconsistent while columns are changing.
                const max = this.maxScroll();
                if (n > 1 && max > 0 && sl >= max - 1 && (n - 1) * s > max) return n - 1;
                return Math.max(0, Math.min(n - 1, Math.round(sl / s)));
            },

            /**
             * Go to a local page. The ONLY place that assigns editor.scrollLeft for paging.
             * Always: scrollLeft = index * stride (clamped to maxScroll).
             */
            go: function (localIndex) {
                if (!editor || !isPaginatedLayout()) return false;
                if (!(this._stride > 0)) this.relayout();

                // Refuse rather than seek to zero.
                //
                // This read _stride raw where every other caller goes through stride(),
                // which floors at 1. A relayout does not always produce a stride -- during
                // a column switch the multicol has been asked for but not yet applied, so
                // the measurement comes back 0 -- and then target = i * 0 = 0, the reader
                // is put at the very front of the book, and this returned true. The caller
                // believed the seek had happened.
                //
                // That is not a hypothetical: window-browser lost this race about
                // one run in three, seeking to 60% of a 384-page book and landing on block
                // 0, and it was patched twice in the suite -- first by waiting for the page
                // map to have counted, then by retrying the seek -- because the failure
                // looked like a flaky test rather than a seek that had reported success
                // without moving. Reporting false lets the caller retry, which is what the
                // retry in that suite was standing in for.
                if (!(this._stride > 0)) return false;

                const s = this._stride;
                const maxL = Math.max(0, this.localCount() - 1);
                const i = Math.max(0, Math.min(localIndex | 0, maxL));
                const max = this.maxScroll();
                // Integer math only — never fractional page positions, except the last one.
                //
                // The final page of a range is usually partial: content ends part way into
                // it, so its start offset sits just past the end of the scroll range.
                // Measured on Xeelee -- page 39 of 40 begins at 70200 while the furthest
                // scrollLeft can reach is 70181, nineteen pixels short.
                //
                // This used to snap back to the previous whole boundary, which had two
                // costs. It hid the tail of every range -- close to a page of text per
                // chunk, unreachable by paging. And it stranded the reader: PageMap.step
                // sees a page it believes is in range, seeks to it, is silently returned to
                // where it started, and reports success -- so it never tries the next range
                // and every further press does nothing. That is the "cannot go beyond this
                // page unless I force the scrubber" report, and the scrubber escapes only
                // because it seeks into a different range and remounts.
                //
                // Ending at maxScroll shows the tail flush to the right edge, which is what
                // a short last page should look like, and it keeps localIndex() in step:
                // 70181 rounds to page 39, so the map and the view agree that the range is
                // exhausted and the next turn crosses into the next one.
                let target = i * s;
                if (target > max) target = max;
                if (target < 0) target = 0;

                markProgrammaticScroll();
                if (mainContainer) {
                    mainContainer.scrollLeft = 0;
                    mainContainer.scrollTop = 0;
                }
                editor.scrollTop = 0;
                editor.scrollLeft = target;
                // Re-assert once; some engines clamp then leave a fraction.
                if (editor.scrollLeft !== target) editor.scrollLeft = target;
                return true;
            },

            /** Snap whatever scrollLeft is to the nearest page (user scroll / trackpad). */
            snap: function () {
                if (!editor || !isPaginatedLayout()) return false;
                return this.go(this.localIndex());
            }
        };

        function twoColPageWidth() {
            return PageGeometry.stride();
        }

        /** The mounted .block element for a model index, or null. */
        function lineOnPage(i) {
            return editor ? editor.querySelector('.block[data-model-index="' + (i | 0) + '"]') : null;
        }

        /**
         * Which page an element sits on, from its measured x in the column flow.
         * Returns null when the element is not laid out.
         */
        /** Where an element is on screen, or null when nothing of it is drawn. */
        function drawnRect(el) {
            const r = el.getBoundingClientRect();
            return r.width || r.height ? r : null;
        }

        /** Turn to the page an element starts on, or anything with a rect (a match, a caret). False: it has none. `carried`: a caret kept in view, which is not the reader going there. */
        function turnToPageOf(el, carried) {
            const lp = el ? twoColPageOfElement(el) : null, was = PageMap.localCurrent();
            if (lp != null && lp !== was && !_gotoPending) cancelPendingGoto();
            if (lp != null) PageMap.gotoLocal(lp);
            // Another page: that is what is being read now.
            const top = lp != null && !carried && PageMap.localCurrent() !== was ? topLeftModelIndexTwoCol() : -1;
            if (top >= 0) readerIsAt(top);
            return lp != null;
        }

        function twoColPageOfElement(el) {
            if (!el || !editor) return null;
            const r = drawnRect(el);
            if (!r) return null;
            const edRect = editor.getBoundingClientRect();
            // Position within the scrollable column flow, independent of where it is
            // scrolled to right now.
            const absX = (r.left - edRect.left) + (editor.scrollLeft || 0);
            // A block that begins a page can measure a few pixels short of the
            // boundary -- the column break lands on its margin edge, and sub-pixel
            // layout adds to that. Measured in the real app: a block starting page 4
            // at x=3452 reported absX 3450, so a 1px epsilon floored it onto page 3.
            // Everything downstream followed: the switch landed a page early, and the
            // anchor filter then rejected every block on screen.
            // PAGE_EDGE_SLOP is far below a page width, so it cannot pull a block onto
            // the wrong page, only onto the one it visually starts.
            return Math.max(0, Math.floor((absX + PAGE_EDGE_SLOP) / twoColPageWidth()));
        }

        /**
         * Model index of the block a reader would start on: topmost block of the leftmost
         * visible column. Blocks scrolled onto another page are excluded horizontally, so
         * this answers for the page actually on screen.
         */
        /**
         * Where the reader is in a book, reported to the host so it can be restored.
         *
         * Driven by scrolling rather than by _readingAnchor: the anchor records deliberate
         * jumps -- an outline click, a page turn we performed -- and someone who simply
         * reads for an hour never sets it. The position that matters is where they are, not
         * where they were last sent.
         *
         * Debounced, and only sent when the block actually changes, so turning pages does
         * not write a file per page.
         */
        let _bookPosLast = -1;
        let _bookPosTimer = null;

        /**
         * Remember where the reader is (block index). The host stores it only when
         * _currentFilePath is set — untitled buffers and the welcome screen are ignored
         * there. Works for epub and markdown alike.
         */
        /**
         * Forget a position report that has not been sent yet.
         *
         * The report is debounced, so one armed by scrolling a document can fire after the
         * host has already switched to another tab -- and the host attributes it to whatever
         * document is current by then. Reading a .txt and switching to a book wrote the
         * .txt's block number against the book's path, and the book then reopened at its
         * cover. Called wherever the host announces that this document is being replaced.
         */
        function cancelPositionReport() {
            if (_bookPosTimer) {
                clearTimeout(_bookPosTimer);
                _bookPosTimer = null;
            }
            _bookPosLast = -1;
        }

        function reportBookPosition() {
            if (_bookPosTimer) clearTimeout(_bookPosTimer);
            _bookPosTimer = setTimeout(function () {
                _bookPosTimer = null;
                const bi = lineBeingRead();
                if (bi < 0 || bi === _bookPosLast) return;
                _bookPosLast = bi;
                postAboutDocument('book_position:' + bi);
            }, 1200);
        }

        /**
         * THE READING PLACE: the one record of where the reader is, in every view, layout, window size and tab, and in
         * what is saved. It changes when the reader goes somewhere, never because the text was drawn again: a change of
         * view asked the half-drawn page where they were at each step, and a slow PC answered line 1 (2026-12-30).
         *   readerIsAt(line)      put there: a page turned, a jump, a view drawn again. The only place it is written.
         *   readerMayMove()       a key, the wheel, a press, an edit: from now on the screen says, once it has scrolled.
         *   lineBeingRead()       the answer, a line of the model. lineOfFileBeingRead(), the same as a line of the file.
         *   holdReadingPlace()    before the text is drawn again: read once, and it stands until the reader moves.
         * There is always one: a document arrives at its top, or at the place it is opened at (documentArrived). There is
         * no other copy, and nothing to fall back on: a place that is not in the document is a fault in the log.
         */
        let _readingAnchor = 0, _readingRow = 0, _readerMoves = 0, _readingPutAt = -1, _readingViewAt = -1;
        function readerIsAt(index, row) {
            if (index !== _readingAnchor || row != null) _readingRow = row | 0;     // the row inside a line of several, from Source
            _readingAnchor = index;
            _readingPutAt = _readerMoves;
            _readingViewAt = -1;
        }
        function scrolledTo() { return state.mode === 'source' ? sourceEditor.scrollTop : mainContainer.scrollTop; }
        function readingPlaceStands() {
            if (_readingPutAt === _readerMoves) return true;
            // Pressed something, and nothing scrolled: near the end of a file the line put there is not the top one.
            return _readingViewAt >= 0 && (state.mode === 'source' || !isPaginatedLayout()) && Math.abs(scrolledTo() - _readingViewAt) <= 2;
        }
        function readerMayMove(edited) {
            if (edited) _readingViewAt = -1;            // lines come and go: the number may be another line's
            else if (_readingPutAt === _readerMoves) _readingViewAt = scrolledTo();
            _readerMoves++;
        }
        /** Scrolling: the screen says. Where it was put stands. */
        function noteReadingPlace() {
            if (readingPlaceStands()) return;
            const at = lineBeingRead();
            if (at !== _readingAnchor) { _readingAnchor = at; _readingRow = 0; _readingViewAt = -1; }
        }
        function holdReadingPlace() {
            const line = lineOfFileBeingRead(), at = lineBeingRead(), lines = DocumentModel.blocks.length;
            if (at < 0 || (lines && at >= lines)) window.tzLogException('reading place', new Error(at + ' of ' + lines + ', in ' + state.mode));
            readerIsAt(at, line - modelBlockStartLine(at));
            return at;
        }
        function lineOfFileBeingRead() {
            const stands = readingPlaceStands();
            if (state.mode === 'source' && !stands) return sourceEditor.topLine();
            const at = lineBeingRead();
            return modelBlockStartLine(at) + (stands && at === _readingAnchor ? _readingRow : 0);
        }
        /** The line of the model. In Pages, the one gone to while it is on this page: its top line is another at every window size. */
        function lineBeingRead() {
            if ((_resumeAtTimer || _resumeAtRaf) && !_resumeOver && _resumeTo > 0) return _resumeTo;       // just opened, and not yet back there
            // A Word document's pages lie over the Reader and scroll on their own: what a jump or a search shows there is not at the top.
            const page = window.tzPrintLayout && window.tzPrintLayout.active ? window.tzPrintLayout.readingBlock() : -1;
            if (page >= 0) return page;
            if (readingPlaceStands()) return _readingAnchor;
            const paged = isPaginatedLayout() && state.mode !== 'source';
            if (paged) {
                if (_gotoPending || PageGeometry.outgrown()) return _readingAnchor;
                const el = lineOnPage(_readingAnchor);
                if (el) {
                    const lp = twoColPageOfElement(el), cur = PageMap.localCurrent();
                    if (lp === cur) return _readingAnchor;
                    const r = drawnRect(el), host = editor && editor.getBoundingClientRect();
                    if (r && host && r.right > host.left + 1 && r.left < host.right - 1) return _readingAnchor;
                }
            }
            const top = topLineOnScreen();
            return top >= 0 ? top : _readingAnchor;       // nothing drawn at this moment
        }

        /**
         * The first line on the screen, for what is said about the screen itself: progress, the chapter, what a mark would go
         * on. Not where the reader is: that is lineBeingRead, above, which asks this. -1 when nothing is on screen.
         *
         * Paginated, that is the top-left block of the spread. Scrolling, it is the first
         * block at or below the top of the *viewport* -- and the viewport is
         * #main-container, not #editor, because in a scrolling layout the editor is the
         * whole document and every mounted block intersects it. Measured against the editor
         * it answered "the first block in the mounted window", roughly the overscan ahead of
         * where the reader actually was: 558 reported for a reader sitting at 600, then 516
         * for one sitting at 558. Storing that and restoring it walks backwards through the
         * document a screenful at a time, every time the tab is reopened.
         */
        function topLineOnScreen() {
            if (!editor) return -1;
            // A Word document's pages lie over the Reader and scroll on their own.
            if (window.tzPrintLayout && window.tzPrintLayout.active) return window.tzPrintLayout.readingBlock();
            // Source: the block holding the line at the top of its view. Source never
            // reported at all, so a tab left in Source came back wherever an old Preview
            // report had put it -- the top of an HTML file reopened at line 3904 (2026-09-27).
            if (state.mode === 'source' && sourceEditor) {
                const loc = modelLocationFromDocumentLine(sourceEditor.topLine());
                return loc && loc.blockIndex >= 0 ? loc.blockIndex : -1;
            }
            if (isPaginatedLayout()) return topLeftModelIndexTwoCol();
            const host = (mainContainer || editor).getBoundingClientRect();
            const blocks = editor.querySelectorAll('.block');
            for (let i = 0; i < blocks.length; i++) {
                const r = drawnRect(blocks[i]);
                if (!r) continue;
                if (r.bottom <= host.top + 8) continue;      // scrolled past, or its last pixels
                if (r.top >= host.bottom - 1) break;         // below the fold
                const mi = DocumentModel.modelIndexOfEl(blocks[i]);
                if (mi >= 0) return mi;
            }
            // A long file just scrolled, its lines there not drawn yet: from their heights. Without
            // it the status bar said "Ln 1" for a moment at every scroll (2026-12-25).
            return DocumentModel.virtEnabled && mainContainer ? DocumentModel.indexAtScrollTop(mainContainer.scrollTop) : -1;
        }

        /**
         * The first character actually on screen, and the block it belongs to.
         *
         * Finer than topLeftModelIndexTwoCol, which answers with the first block that STARTS
         * on the page. When a page opens partway through a paragraph -- the usual case in a
         * plain text file, where a paragraph is one long line -- that is the block after the
         * one being read, and returning to it after a relayout lands on the page where the
         * next paragraph begins: close, and a page late. Reported on a theme change with a
         * different font size. This names the text itself.
         *
         * Reading order is DOM order, so the first block with a fragment on screen holds
         * it. Blocks and text nodes are rejected whole before any single character is
         * measured, so the per-character walk only ever runs inside one text node.
         */
        function firstVisibleTextPosition() {
            if (!editor || !isPaginatedLayout()) return null;
            const host = editor.getBoundingClientRect();
            const on = function (rc) {
                return !!rc && rc.width >= 1 && rc.right > host.left + 1 && rc.left < host.right - 1
                    && rc.bottom > host.top + 1 && rc.top < host.bottom - 1;
            };
            const any = function (list) {
                for (let k = 0; k < list.length; k++) if (on(list[k])) return true;
                return false;
            };
            const blocks = editor.querySelectorAll('.block');
            for (let b = 0; b < blocks.length; b++) {
                if (!any(blocks[b].getClientRects())) continue;
                const walker = document.createTreeWalker(blocks[b], NodeFilter.SHOW_TEXT);
                let n, hasText = false, before = 0, v = '';
                while ((n = walker.nextNode())) {
                    before += v.length;
                    v = n.nodeValue || '';
                    if (!v.trim()) continue;
                    hasText = true;
                    const whole = document.createRange();
                    whole.selectNodeContents(n);
                    if (!any(whole.getClientRects())) continue;
                    const r = document.createRange();
                    // By halves to the first letter with something on screen up to it: letter by letter, a long paragraph took 2 s.
                    let lo = 0, hi = v.length - 1;
                    r.setStart(n, 0);
                    while (lo < hi) {
                        const mid = (lo + hi) >> 1;
                        r.setEnd(n, mid + 1);
                        if (any(r.getClientRects())) hi = mid; else lo = mid + 1;
                    }
                    for (let i = lo; i < v.length; i++) {
                        r.setStart(n, i);
                        r.setEnd(n, i + 1);
                        if (on(r.getClientRects()[0])) {
                            return { node: n, offset: i, block: DocumentModel.modelIndexOfEl(blocks[b]), inBlock: before + i };
                        }
                    }
                }
                // Only a picture or a rule is a reason to stop: the block is then the best
                // anchor there is. A blank line between paragraphs is a block too, and
                // one opening a page answered "no text here", which fell back to the
                // first block that STARTS on the page -- the paragraph after the one the
                // page opens with -- and a theme change lost the text being read (2-Col,
                // 2026-09-29). Same for a block whose text is all on the previous page.
                const media = 'img,hr,svg,video,canvas,iframe,picture';
                if (hasText || !(blocks[b].matches(media) || blocks[b].querySelector(media))) continue;
                return null;   // the first visible block is a picture or a rule
            }
            return null;
        }

        /**
         * The same position after the page was rebuilt. A long document mounts only a range,
         * and every relayout makes its elements anew, so the node is gone though the text is
         * not. Without this each change of spacing or size in two pages held the top of the
         * page instead of the text being read, and walked back a page at a time (2026-12-24).
         */
        function reviveTextPosition(pos) {
            if (!pos || !pos.node || pos.node.isConnected || !(pos.inBlock >= 0)) return pos;
            const el = pos.block >= 0 ? lineOnPage(pos.block) : null;
            if (!el) return pos;
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let left = pos.inBlock;
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                const len = (n.nodeValue || '').length;
                if (left < len) { pos.node = n; pos.offset = left; break; }
                left -= len;
            }
            return pos;
        }

        /** Is a position from firstVisibleTextPosition still in the document and on screen? */
        function textPositionOnScreen(pos) {
            reviveTextPosition(pos);
            if (!editor || !pos || !pos.node || !pos.node.isConnected) return false;
            const len = (pos.node.nodeValue || '').length;
            if (!(pos.offset < len)) return false;
            const host = editor.getBoundingClientRect();
            const r = document.createRange();
            r.setStart(pos.node, pos.offset);
            r.setEnd(pos.node, pos.offset + 1);
            const rc = r.getClientRects()[0];
            return !!rc && rc.width >= 1 && rc.right > host.left + 1 && rc.left < host.right - 1
                && rc.bottom > host.top + 1 && rc.top < host.bottom - 1;
        }

        function topLeftModelIndexTwoCol() {
            if (!editor) return -1;
            // On the way to a line, or not yet laid out for a new size: what is on screen is neither place.
            if (isPaginatedLayout() && (_gotoPending || PageGeometry.outgrown())) return _readingAnchor;
            const host = editor.getBoundingClientRect();
            const blocks = editor.querySelectorAll('.block');
            // Hoisted: both of these are constant for the whole scan, and PageMap.width()
            // reaches getComputedStyle, which is not something to do per block.
            const paged = isPaginatedLayout();
            const pageW = paged ? twoColPageWidth() : 0;
            const scrollLeft = editor.scrollLeft || 0;
            
            if (paged && pageW > 0) {
                const rem = scrollLeft % pageW;
                if (rem > 5 && rem < pageW - 5) {
                    return -1; // Stale scrollLeft due to layout change; fallback to _readingAnchor
                }
            }

            const curPage = paged ? Math.max(0, Math.round(scrollLeft / pageW)) : -1;
            let best = null;
            for (let i = 0; i < blocks.length; i++) {
                const r = drawnRect(blocks[i]);
                if (!r) continue;
                if (r.bottom <= host.top + 1 || r.top >= host.bottom - 1) continue;   // above/below
                if (r.right <= host.left + 1 || r.left >= host.right - 1) continue;   // another page
                // Only blocks that this page reports as its own. A block split across a
                // page break has a bounding rect spanning both fragments, so it is visible
                // here while its page resolves to the previous one. Picking such a block as
                // the anchor made the two disagree, and a round trip came back a page early.
                //
                // Computed from the rect already in hand. This used to call
                // PageMap.pageOfBlock(mi), which looked the element up again by scanning
                // every block -- a nested scan inside a scan, on a hot path.
                if (paged) {
                    const absX = (r.left - host.left) + scrollLeft;
                    if (Math.floor((absX + PAGE_EDGE_SLOP) / pageW) !== curPage) continue;
                }
                const mi = DocumentModel.modelIndexOfEl(blocks[i]);
                if (mi < 0) continue;
                if (best === null || r.left < best.left - 1 ||
                    (Math.abs(r.left - best.left) <= 1 && r.top < best.top)) {
                    best = { mi: mi, left: r.left, top: r.top };
                }
            }
            return best ? best.mi : -1;
        }

        /**
         * Re-check the page after the column layout has settled, and correct it.
         *
         * Entering 2-column on a long document turns virtualisation off, which remounts
         * every block through loadMarkdownContent. The synchronous seed/snap inside
         * ensureModelBlockVisible therefore measures a layout that is still changing: it
         * converges on a self-consistent answer, but against stale geometry, landing a page
         * or two early. Re-measuring across a few frames catches that; each pass is a no-op
         * once the answer stops moving.
         */
        /**
         * === PAGE MAP ===
         *
         * Pagination needs a model of where pages begin. Without one there is nothing to
         * navigate to, and every operation degrades into nudging the scroll offset and
         * hoping: 1-column "page down" was scrollBy(window.innerHeight * 0.9) with smooth
         * behaviour, so pages were never aligned to anything, the offset drifted a little
         * further on every press, and going back stuttered because there was no boundary to
         * return to. 2-column paging inferred its page from scrollLeft, which is a
         * reasonable guess but still not a model.
         *
         * So: lay the content out once, find every break, and store page -> position.
         * Navigation then sets a known offset instead of accumulating deltas, and switching
         * columns is "which page holds this block in the other layout", answered by lookup
         * rather than by re-measuring on a timer.
         *
         * Two layouts, two ways to find the breaks:
         *
         *   1-column  walk DocumentModel's height map and break when the next block would
         *             cross the bottom of the viewport. Blocks are never split across a
         *             page. Uses the same heights virtualisation scrolls by, so the map and
         *             the scrollbar always agree.
         *   2-column  Chromium already broke the content into columns; read back where each
         *             block landed and group columns into pages, two per page.
         *
         * Built on demand and thrown away whenever anything that affects layout changes.
         */
        /**
         * === PAGES ===
         *
         * Paginated layouts are uniform: every page is the same width, so page N simply
         * lives at N * pageWidth. There is nothing to precompute and nothing to keep in
         * step with the layout.
         *
         * This replaces a 110-line page map that walked every block, recorded which page
         * each one started on, cached the result and invalidated it on resize, edit and
         * mode change. All of that only to answer questions arithmetic already answers --
         * and it answered one of them wrongly: a block fragmented across a page break
         * reports the bounding box of all its fragments, so the recorded start blocks
         * stopped increasing, and looking a block up returned a page hundreds of blocks
         * early.
         *
         * The only question needing measurement is "which page is this block on", and that
         * is one rect, not a scan of the document.
         */

        /**
         * Pagination in ranges, so the browser is not asked to fragment the whole document.
         *
         * Pagination and virtualisation are mutually exclusive: the browser can only break
         * content it has laid out, so entering page mode mounts everything. That is correct
         * and it is what costs ~66ms per keystroke on a 3767-block document against ~7ms in
         * a scrolling view -- one multi-column flow, re-fragmented per character. An epub is
         * the same shape with an order of magnitude more content.
         *
         * The document is therefore laid out one fixed range of blocks at a time. Each range
         * has a page count; the cumulative sum gives the global page number. This is exactly
         * DocumentModel.blockHeights and prefixHeight() one level up -- per-range pages
         * instead of per-block pixels -- and it carries the same rules, which were all
         * learned the expensive way:
         *
         *   - estimate, then refine from measurement (estimateBlockHeight)
         *   - a structural edit SPLICES the map, it does not discard it: throwing away every
         *     measurement moved the viewport by the accumulated estimate error
         *   - the range on screen is measured exactly, never trusted from its estimate
         *
         * Blocks are the anchor, not page numbers. Page numbers move as estimates are
         * refined; block indices do not, and the column round trip already depends on that.
         */
        const PageChunks = {
            /**
             * Blocks per range. 400 was tuned on a Markdown fixture; measured on two real
             * novels, the cost that matters is the page turn that crosses a boundary and
             * has to lay out the next range:
             *
             *   size    turn (ms)    cross (ms)         pages per range
             *            in-range    Xeelee / Matter    Xeelee / Matter
             *    200        1          18 /  20            7 /  16
             *    400        1          58 /  46           14 /  31
             *    800        2          74 /  84           28 /  62
             *   1600        3         201 / 172           55 / 124
             *
             * Amortised over the pages between crossings it is flat -- about 1.5-4 ms a
             * turn at every size -- so the choice is the worst case a reader feels against
             * how much of the book is laid out at once. 800 keeps that hitch under 100ms
             * while halving how often it happens, and doubles how far the scrollbar reaches,
             * since the scroll extent is the mounted range and nothing more. That last part
             * is a symptom, not a reason: a book-wide position control is the real answer.
             */
            size: 800,
            /** Blocks per range for a document being edited rather than a book (ensure). */
            editSize: 400,
            /** Pages per range: measured where known, estimated elsewhere. */
            counts: null,
            /** Which entries in counts came from a real layout. */
            measured: null,
            /** Pages per block, refined as ranges are measured. Seeds the estimates. */
            perBlock: 0.06,
            /** The figure invalidate() goes back to. */
            seedPerBlock: 0.06,
            /** The range currently laid out, or -1. */
            mounted: -1,
            /** Blocks in the document, so the last (partial) range is not counted as full. */
            docBlocks: 0,

            /**
             * Range starts for a book, aligned to its chapters (bookRangeStarts), so a chapter
             * is laid out whole and its pages can be counted exactly. Only for the document they
             * were made for (_boundsDoc); anything else uses fixed-size ranges.
             */
            _bounds: null,
            _boundsDoc: null,
            setBounds: function (starts, docBlocksArr) {
                const ok = !!(starts && starts.length && starts[0] === 0);
                this._bounds = ok ? starts.slice() : null;
                this._boundsDoc = ok ? docBlocksArr : null;
                this.counts = null;
                this.measured = null;
                this.mounted = -1;
                this.perBlock = this.seedPerBlock;
            },
            bounds: function () {
                if (!this._bounds) return null;
                const dm = DocumentModel;
                return (dm && dm.blocks === this._boundsDoc) ? this._bounds : null;
            },

            chunkCount: function (nBlocks) {
                const b = this.bounds();
                if (b) return b.length;
                return Math.max(1, Math.ceil(Math.max(0, nBlocks | 0) / this.size));
            },

            chunkOfBlock: function (bi) {
                const b = this.bounds();
                if (b) {
                    let lo = 0, hi = b.length - 1;
                    const x = Math.max(0, bi | 0);
                    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (b[mid] <= x) lo = mid; else hi = mid - 1; }
                    return lo;
                }
                const c = Math.floor(Math.max(0, bi | 0) / this.size);
                return this.counts ? Math.min(c, this.counts.length - 1) : c;
            },

            firstBlockOfChunk: function (c) {
                const b = this.bounds();
                if (b) return b[Math.max(0, Math.min(c | 0, b.length - 1))];
                return Math.max(0, c | 0) * this.size;
            },

            /** One past the last block of a range. */
            endBlockOfChunk: function (c, nBlocks) {
                const total = (nBlocks !== undefined) ? (nBlocks | 0)
                    : (this.docBlocks > 0 ? this.docBlocks : (this.counts ? this.counts.length * this.size : 0));
                const b = this.bounds();
                if (b) return (c + 1 < b.length) ? b[c + 1] : total;
                return Math.min(total, this.firstBlockOfChunk(c) + this.size);
            },

            /** How many blocks a range really holds. The last one is short. */
            blocksInChunk: function (c) {
                return Math.max(1, this.endBlockOfChunk(c) - this.firstBlockOfChunk(c));
            },

            /** Build or resize the map. Existing measurements survive. */
            ensure: function (nBlocks) {
                // Books keep 800, tuned above for page turns. A document you edit pays for
                // the whole laid-out range on every structural change instead: an Enter in
                // 2-Col re-lays out every mounted block, 65 ms of a 115 ms keypress at 800
                // (measured 2026-09-29, Ed: "useless as an editor"). At 400 an Enter is
                // ~64 ms in all. 200 was faster (~48 ms) but a range then held about five
                // 2-Col pages, so ordinary paging crossed range boundaries, where estimated
                // page numbers can shift by one.
                const want = (DocumentModel.kind !== 'epub')
                    ? this.editSize : 800;
                if (this.size !== want) {
                    this.size = want;
                    this.counts = null;
                    this.measured = null;
                    this.mounted = -1;
                    this.perBlock = this.seedPerBlock;
                }
                this.docBlocks = Math.max(0, nBlocks | 0);
                const n = this.chunkCount(nBlocks);
                if (!this.counts) { this.counts = []; this.measured = []; }
                while (this.counts.length < n) {
                    this.counts.push(this.estimateChunkPages(this.counts.length, nBlocks));
                    this.measured.push(false);
                }
                if (this.counts.length > n) {
                    this.counts.length = n;
                    this.measured.length = n;
                }
                return n;
            },

            /** Pages a range is expected to need, from its block count. */
            estimateChunkPages: function (c, nBlocks) {
                const blocks = (nBlocks === undefined)
                    ? this.blocksInChunk(c)
                    : Math.max(1, this.endBlockOfChunk(c, nBlocks) - this.firstBlockOfChunk(c));
                return Math.max(1, Math.round(blocks * this.perBlock));
            },

            /**
             * Record a real page count. Only this range's entry changes; every other
             * measurement is left alone, so the pages before the edit do not move.
             */
            setMeasured: function (c, pages) {
                if (!this.counts || c < 0 || c >= this.counts.length) return;
                this.counts[c] = Math.max(1, pages | 0);
                this.measured[c] = true;
                // Refine the estimate for ranges not yet laid out.
                // Each measured range contributes the blocks it actually holds. Adding a
                // full size for every one counts the last, short range as though it were
                // full: Matter ends on 376 blocks, so two measured ranges totalling 180
                // pages were divided by 1600 instead of 1176 and every unmeasured range was
                // estimated at 90 pages when the one that had been laid out took 121. The
                // book read 540 pages in one column and 708 in two, for the same text.
                let sumPages = 0, sumBlocks = 0;
                for (let i = 0; i < this.counts.length; i++) {
                    if (!this.measured[i]) continue;
                    sumPages += this.counts[i];
                    sumBlocks += this.blocksInChunk(i);
                }
                if (sumBlocks > 0) {
                    const next = Math.max(0.005, Math.min(1, sumPages / sumBlocks));
                    const changed = Math.abs(next - this.perBlock) > 1e-6;
                    this.perBlock = next;
                    // Ranges that have never been laid out follow the refined figure. Without
                    // this the total stayed at the seed estimate for every unmeasured range
                    // -- 203 pages reported for a document that is really about 106 -- and
                    // only converged as the reader happened to visit each range.
                    //
                    // Both directions. This was briefly a ratchet -- unmeasured ranges could
                    // only grow -- on the reasoning that an estimate which falls takes away
                    // a page the reader has already been shown. True, and not worth the
                    // price: an estimate that cannot come down never converges. Every range
                    // the reader has not visited stays at the seed (800 x 0.06 = 48 pages)
                    // while the measured ones say 20, so the total reads more than double
                    // the document and stays there, and a column switch cannot correct it.
                    // Measured [20,20,48,48] against a refined 0.025 pages per block.
                    //
                    // A total that is honestly wrong in both directions and converges beats
                    // one that is wrong in a flattering direction forever. What makes that
                    // acceptable is saying so: pageTotalIsApproximate marks the figure "~"
                    // until every range is real, which is the actual fix for "the page I was
                    // shown stopped existing" -- it was never a promise we could keep.
                    if (changed && this.counts) {
                        for (let i = 0; i < this.counts.length; i++) {
                            if (!this.measured[i]) this.counts[i] = this.estimateChunkPages(i);
                        }
                    }
                }
            },

            /**
             * Has every range been laid out, or is part of the total still a guess?
             *
             * The reader is told which. A page number derived from an estimate is not the
             * same promise as one derived from a layout, and printing both as a bare
             * integer is what made "go to page 263" landing on 256 look like a broken seek
             * rather than an error bar.
             */
            allMeasured: function () {
                if (!this.measured || !this.measured.length) return false;
                for (let i = 0; i < this.measured.length; i++) {
                    if (!this.measured[i]) return false;
                }
                return true;
            },

            /** Pages before range c. */
            prefixPages: function (c) {
                if (!this.counts) return 0;
                let n = 0;
                const end = Math.min(c | 0, this.counts.length);
                for (let i = 0; i < end; i++) n += this.counts[i] || 1;
                return n;
            },

            totalPages: function () {
                return this.prefixPages(this.counts ? this.counts.length : 0);
            },

            /** Which range holds a global page, and the page's index within it. */
            locatePage: function (p) {
                if (!this.counts || !this.counts.length) return { chunk: 0, local: 0 };
                let want = Math.max(0, p | 0);
                for (let i = 0; i < this.counts.length; i++) {
                    const n = this.counts[i] || 1;
                    if (want < n) return { chunk: i, local: want };
                    want -= n;
                }
                const last = this.counts.length - 1;
                return { chunk: last, local: (this.counts[last] || 1) - 1 };
            },

            /**
             * A structural edit. The range that changed loses its measurement -- its page
             * count really is unknown now -- and ranges after it shift if the block count
             * crossed a boundary. Everything else keeps what it measured, which is the rule
             * that stopped the viewport moving on every insert in the scrolling path.
             */
            spliceBlocks: function (atBlock, delta, nBlocksAfter) {
                if (!this.counts) return;
                const c = this.chunkOfBlock(atBlock);
                if (c >= 0 && c < this.measured.length) {
                    this.measured[c] = false;
                    this.counts[c] = this.estimateChunkPages(c, nBlocksAfter);
                }
                this.ensure(nBlocksAfter);
            },

            /**
             * Forget every page count.
             *
             * This was an empty function, which is not the same as "nothing needs doing":
             * a page count belongs to a layout, and one column's measurements describe
             * nothing about two. They survived a column switch, so the totals a reader saw
             * after switching were part measurement of the layout they had just left.
             *
             * The seed goes back too. A refined pages-per-block is a fact about a document
             * *in a layout*, and carrying it across is the same mistake one level down.
             */
            invalidate: function () {
                this.counts = null;
                this.measured = null;
                this.mounted = -1;
                this.perBlock = this.seedPerBlock;
            },

            /**
             * The page counts no longer hold -- the page changed size, or the text re-broke --
             * but the range on screen is still the range on screen. For those, not
             * invalidate(): that also forgot which range was mounted while it stayed in the
             * DOM, and navigation then worked from "nothing mounted". After ZenMode made the
             * page taller in the middle of the Xeelee omnibus, Ctrl+Home and the scrubber
             * could not get back to the start and the page numbers were wrong until a tab
             * switch remounted the book (Ed, 2026-09-30). The refined pages-per-block is kept:
             * the range on screen is re-measured at the new size straight away and corrects
             * it, whereas going back to the seed made the total collapse (~5,458 on the omnibus).
             */
            invalidateCounts: function () {
                this.counts = null;
                this.measured = null;
            }
        };

        /**
         * Below this many blocks a paginated document is mounted whole, as before.
         * Windowing buys nothing on a normal note and every extra path is somewhere for a
         * bug to live, so it only engages where the cost is real.
         */
        const PAGE_WINDOW_MIN_BLOCKS = 800;

        /**
         * Page windowing is on.
         *
         * Held disabled for one commit while the column round trip was chased down. The
         * suspicion was a real off-by-one in the windowed anchoring; it was not. The app's
         * own telemetry showed goToPage running twice on a column switch -- "block 73 is on
         * page 4 of 230" and then "page 3 of 210" -- because the layout settles twice: once
         * for the new column count and again when the host finishes resizing the window to
         * that mode's saved geometry. The assertion was landing between the two.
         *
         * Both halves of that are now fixed. The test waits for the geometry to hold still
         * rather than sleeping, and goToPageHoldingBlock re-anchors itself if the geometry
         * moves under it, so the landing corrects instead of depending on some other caller
         * happening to re-run. That second part is the product fix: without it the round
         * trip was correct in one run and a page early in the next.
         */
                const PAGE_WINDOWING_ENABLED = true;

        function pageWindowingActive() {
            return PAGE_WINDOWING_ENABLED
                && isPaginatedLayout()
                && DocumentModel.blocks
                && (DocumentModel.blocks.length >= PAGE_WINDOW_MIN_BLOCKS || DocumentModel.partDrawn);   // cut below it since, too
        }

        /**
         * Lay out one range of blocks and measure how many pages it really needs.
         *
         * The measurement is the point. An estimated page count for the range on screen is
         * the 2px page-boundary bug in another form: everything downstream -- the page
         * indicator, a page turn, the block a column switch anchors on -- is derived from
         * it, so it has to come from the layout rather than from arithmetic about it.
         */
        // Off-DOM chunk built on idle so a boundary turn can attach instead of building 800
        // blocks on the critical path. Invalidated whenever the document is replaced.
        let _warmPageChunk = null; // { index, frag, start, end }

        function clearWarmPageChunk() {
            _warmPageChunk = null;
        }
        /** A line's text changed: a range built from the old text must not be put on screen. */
        function warmPageChunkChanged(index) {
            if (_warmPageChunk && index >= _warmPageChunk.start && index < _warmPageChunk.end) _warmPageChunk = null;
        }

        function buildPageChunkFragment(c) {
            const n = DocumentModel.blocks.length;
            PageChunks.ensure(n);
            c = Math.max(0, Math.min(c | 0, PageChunks.counts.length - 1));
            const start = PageChunks.firstBlockOfChunk(c);
            const end = Math.min(n, PageChunks.endBlockOfChunk(c, n));
            const frag = blocksFragment(start, end);
            return { index: c, frag: frag, start: start, end: end };
        }

        /** Build neighbour chunk off-DOM after a turn (idle). No dual live mount. */
        function scheduleWarmAdjacentPageChunks() {
            if (!pageWindowingActive() || !editor) return;
            const mounted = PageChunks.mounted;
            if (!(mounted >= 0)) return;
            const nChunks = PageChunks.counts ? PageChunks.counts.length : 0;
            if (nChunks <= 1) return;
            const next = mounted + 1;
            const prev = mounted - 1;
            const target = (next < nChunks) ? next : ((prev >= 0) ? prev : -1);
            if (target < 0) return;
            if (_warmPageChunk && _warmPageChunk.index === target) return;
            const run = function () {
                if (!pageWindowingActive()) return;
                if (PageChunks.mounted !== mounted) return; // reader moved on
                _warmPageChunk = buildPageChunkFragment(target);
            };
            if (typeof requestIdleCallback === 'function') {
                requestIdleCallback(run, { timeout: 400 }); return;
            }
            setTimeout(run, 0);
        }

        function mountPageChunk(c) {
            if (!editor || !pageWindowingActive()) return false;
            // Same rebuild, same casualty as the scrolling window: everything below throws
            // the editor away, so a selection pointing into it has to be carried across.
            // Without this, dragging to select in Pages died the moment a chunk remounted --
            // the fix for scroll mode lives in the other mount path and never ran here.
            const _savedSel = captureSelectionForRemount();
            const n = DocumentModel.blocks.length;
            PageChunks.ensure(n);
            c = Math.max(0, Math.min(c | 0, PageChunks.counts.length - 1));

            let start;
            let end;
            // A selection spanning more than this chunk needs BOTH its ends in the DOM, and
            // Pages mounts exactly one 800-block range -- so scrolling to another range took
            // the anchor's blocks away and the selection lost its far end. That is the whole
            // reason selecting from section 33 back to section 1 failed while section 30
            // back to 1 worked: 30 is still inside chunk 0, 33 is not.
            const _span = selectionHoldSpan();
            const _base0 = PageChunks.firstBlockOfChunk(c);
            const _base1 = Math.min(n, PageChunks.endBlockOfChunk(c, n));
            const _wide = !!(_span && (_span.lo < _base0 || _span.hi >= _base1));

            if (_wide) {
                // Mount the union of this range and the selection. Deliberately NOT reusing
                // the warm fragment and NOT recording a measured page count below: both of
                // those describe one chunk, and this is not one chunk. Page totals stay
                // estimates for the ranges involved rather than being taught a wrong number.
                start = Math.min(_base0, _span.lo);
                end = Math.max(_base1, Math.min(n, _span.hi + 1));
                const frag = blocksFragment(start, end);
                editor.innerHTML = '';
                editor.appendChild(frag);
            } else if (_warmPageChunk && _warmPageChunk.index === c) {
                // Built while idle, and no line has changed since (invalidateLineStarts, warmPageChunkChanged).
                start = _warmPageChunk.start;
                end = _warmPageChunk.end;
                editor.innerHTML = '';
                editor.appendChild(_warmPageChunk.frag);
                _warmPageChunk = null;
            } else {
                const built = buildPageChunkFragment(c);
                start = built.start;
                end = built.end;
                editor.innerHTML = '';
                editor.appendChild(built.frag);
                if (_warmPageChunk && _warmPageChunk.index === c) _warmPageChunk = null;
            }
            PageChunks.mounted = c;
            DocumentModel.partDrawn = end - start < n;

            // The book's text size before the range is laid out, so the one layout below is
            // the final one (normaliseBookTextSize: computed styles only).
            normaliseBookTextSize(true);
            // One relayout after attach (was two — second only repeated measure work).
            PageGeometry.relayout();
            // Only when the mount really is this chunk. localCount() over a widened mount
            // counts pages for a different amount of document, and teaching that to the
            // chunk as a measured figure would corrupt the page totals -- the one number
            // the reader is told is exact.
            if (!_wide) PageChunks.setMeasured(c, PageGeometry.localCount());

            if (!currentActiveBlock || !editor.contains(currentActiveBlock)) {
                currentActiveBlock = editor.querySelector('.block');
            }
            restoreSelectionAfterRemount(_savedSel);
            repaintFindHighlights();
            // Remount wiped .tz-marked and Highlight ranges — put them back now.
            repaintMarkSurface();
            // Book text-size normalise off the turn path — it was full reflow on every boundary.
            // After it rewrites text nodes, annotation ranges must be rebuilt again.
            if (DocumentModel.kind === 'epub') {
                const norm = function () {
                    scheduleNormaliseBookTextSize();
                    repaintMarkSurface();
                };
                if (typeof requestAnimationFrame === 'function')
                    requestAnimationFrame(function () { setTimeout(norm, 0); });
                else setTimeout(norm, 0);
            }
            scheduleWarmAdjacentPageChunks();
            return true;
        }


        /**
         * Make sure a large paginated document is windowed, whatever route got it here.
         *
         * syncPaginationClass only fires on a transition -- `if (on === was) return` -- so a
         * session restored straight into Pages never passed through it and mounted the whole
         * document every launch. Since that is the state a reader actually saves, the
         * transition hook alone would have missed the common case entirely.
         */
        function ensurePageWindow() {
            try {
                if (!pageWindowingActive()) return false;
                const mountedBlocks = editor ? editor.querySelectorAll('.block').length : 0;
                if (PageChunks.mounted >= 0 && mountedBlocks <= Math.max(PageChunks.size, PageChunks.blocksInChunk(PageChunks.mounted))) return false;
                DocumentModel.virtEnabled = false;
                unbindVirtScroll();
                PageChunks.ensure(DocumentModel.blocks.length);
                // The line being read, not the caret's: a caret in another part brought that part up at its first line.
                const anchor = lineBeingRead(), pending = _gotoPending;
                const ok = mountPageChunk(PageChunks.chunkOfBlock(anchor));
                if (!pending) turnToPageOf(lineOnPage(anchor));
                // The numbers on screen were counted over the whole document; recount.
                updatePageIndicator();
                return ok;
            } catch (e) {
                window.tzLogException('ensurePageWindow', e);
                return false;
            }
        }

        const PageMap = {
            width: function () {
                return PageGeometry.stride();
            },

            /**
             * Pages in the mounted range only, measured from the layout every time.
             *
             * The measurement is also written back to the map. A single reading taken when
             * the range was mounted went stale the moment anything reflowed -- a column
             * change, a font change, a window resize -- and a stale count for the range on
             * screen poisons every global page number after it: chunk 0 recorded as 1 page
             * made the second range start at page 1, so turning past its end reported page 1
             * of a document the reader was ten pages into.
             */
            localCount: function () {
                if (!isPaginatedLayout() || !editor) return 0;
                const n = PageGeometry.localCount();
                if (pageWindowingActive() && PageChunks.mounted >= 0) {
                    if (PageChunks.counts && PageChunks.counts[PageChunks.mounted] !== n) {
                        PageChunks.setMeasured(PageChunks.mounted, n);
                    }
                }
                return n;
            },

            /** Page within the mounted range only. */
            localCurrent: function () {
                if (!isPaginatedLayout() || !editor) return 0;
                return PageGeometry.localIndex();
            },

            count: function () {
                if (!isPaginatedLayout() || !editor) return 0;
                if (!pageWindowingActive()) return this.localCount();
                PageChunks.ensure(DocumentModel.blocks.length);
                // Never report a total below the page actually on screen. Ranges that have
                // not been laid out are estimates, and an estimate that undershoots turned
                // the total into a clamp: "10 pages, currently 7" then a page turn clamped
                // to 9 and the way back landed somewhere else.
                const floor = PageChunks.prefixPages(PageChunks.mounted) + this.localCount();
                return Math.max(1, PageChunks.totalPages(), floor);
            },

            current: function () {
                if (!isPaginatedLayout() || !editor) return 0;
                if (!pageWindowingActive()) return this.localCurrent();
                return PageChunks.prefixPages(PageChunks.mounted) + this.localCurrent();
            },

            /**
             * Which page a model block sits on.
             *
             * Measured when its range is the one on screen. For a block in a range that is
             * not laid out, place it proportionally inside that range's page budget
             * (height-weighted when the model has heights, otherwise by block index).
             *
             * The old answer was "always the range start" — an honest lower bound for a
             * single anchor, and a disaster for the scrubber: every mark in an unvisited
             * chapter stacked on one tick at the chapter head, so the track looked like a
             * map of the book and was not. Estimates still move as ranges are measured
             * (see PageChunks), but marks no longer pretend to share one page.
             */
            pageOfBlock: function (bi) {
                if (!pageWindowingActive()) {
                    const p0 = twoColPageOfElement(lineOnPage(bi));
                    return (p0 == null) ? this.current() : p0;
                }
                PageChunks.ensure(DocumentModel.blocks.length);
                const c = PageChunks.chunkOfBlock(bi);
                const base = PageChunks.prefixPages(c);
                if (c === PageChunks.mounted) {
                    const p = twoColPageOfElement(lineOnPage(bi));
                    return (p == null) ? this.current() : base + p;
                }
                const first = PageChunks.firstBlockOfChunk(c);
                const nBlocks = Math.max(1, PageChunks.blocksInChunk(c));
                const nPages = Math.max(1, (PageChunks.counts && PageChunks.counts[c]) || 1);
                let frac = Math.max(0, Math.min(0.9999,
                    (Math.max(0, (bi | 0) - first)) / nBlocks));
                // Prefer height mass when the model has it: a 30-line fence is not one row.
                if (DocumentModel.prefixHeight) {
                    const end = first + nBlocks;
                    const y0 = DocumentModel.prefixHeight(first);
                    const span = DocumentModel.prefixHeight(end) - y0;
                    if (span > 0) {
                        const y = DocumentModel.prefixHeight(
                            Math.min(Math.max(bi | 0, first), end - 1)) - y0;
                        frac = Math.max(0, Math.min(0.9999, y / span));
                    }
                }
                const local = Math.min(nPages - 1, Math.floor(frac * nPages));
                return base + local;
            },

            goto: function (n) {
                if (!isPaginatedLayout() || !editor) return false;
                if (!(PageGeometry._stride > 0)) PageGeometry.relayout();
                const last = this.count() - 1;
                n = Math.max(0, Math.min(last, n | 0));

                if (!pageWindowingActive()) {
                    PageGeometry.go(n);
                    currentTwoColPage = n;
                    updatePageIndicator();
                    return true;
                }

                // Mounting re-measures the range, so its page count -- and every global
                // number after it -- can change. Resolve the target again against the map as
                // it now stands, and keep going until the answer stops moving.
                //
                // This used to resolve exactly once and then give up: if re-measuring moved
                // page n into a *different* range, it applied the local index from the stale
                // estimate to the range it had just mounted. Asking the scrubber for page
                // 2101 landed on 1960, and asking it for the title page landed 431 pages in.
                // The page turn that followed then reported the true number, so a single
                // press appeared to jump hundreds of pages -- which is how this was
                // reported, and why it looked like a broken Page Up rather than a broken
                // seek. Each mount measures one more range, so this tightens rather than
                // oscillates; the bound is only there so a pathological map cannot spin.
                let loc = PageChunks.locatePage(n);
                for (let tries = 0; tries < 4 && loc.chunk !== PageChunks.mounted; tries++) {
                    mountPageChunk(loc.chunk);
                    loc = PageChunks.locatePage(n);
                }
                if (loc.chunk !== PageChunks.mounted) {
                    // Still disagreeing after four measurements: land inside the range that
                    // is actually mounted rather than at an index belonging to another one.
                    return this.gotoLocal(Math.max(0, Math.min(loc.local, this.localCount() - 1)));
                }
                // A false here means the geometry was not ready, not that the page does not
                // exist. One relayout and one retry, because the caller has no better
                // information than we do and silently landing at the front of the book is
                // the failure this replaced.
                if (this.gotoLocal(loc.local) !== false) return true;
                PageGeometry.relayout();
                return this.gotoLocal(loc.local);
            },

            /**
             * A page turn by the reader. This is what moves the reading anchor; switching
             * columns must not, or the anchor decays: a switch lands you at the start of
             * the page holding your content, so re-reading the anchor from the new view
             * replaces "what I was reading" with "the top of its page", and switching back
             * lands a page earlier every time.
             */
            step: function (dir) {
                // A page turn is the reader's latest word on where they are: any programmatic
                // jump still settling (an open, a resume, a column switch) is superseded, or it
                // lands after the turn and takes it back. The first PageDown after opening a
                // book was lost exactly so -- turned to spread 1, re-landed on spread 0 within
                // the same frame (2026-10-01).
                cancelPendingGoto();
                readerMoved();
                let ok;
                if (!pageWindowingActive()) {
                    ok = this.goto(this.current() + (dir < 0 ? -1 : 1));
                } else {
                    // A page turn is "the next page", not "global page N + 1".
                    //
                    // Global numbers are part estimate while ranges are unmeasured, so
                    // routing a turn through them made the turn inherit the estimate error:
                    // forward then back did not return, and in 1-column every turn landed on
                    // offset 0. Within the mounted range this is exact arithmetic on a
                    // measured page count, and crossing a boundary lands on the neighbouring
                    // range's first or last page -- which is precisely where you came from.
                    ok = this.stepLocal(dir < 0 ? -1 : 1);
                }
                if (ok) {
                    let t = topLeftModelIndexTwoCol();
                    if (t < 0) t = (firstVisibleTextPosition() || { block: -1 }).block;    // inside a paragraph longer than a page
                    if (t >= 0) readerIsAt(t);
                    scheduleWarmAdjacentPageChunks();
                }
                return ok;
            },

            /** One page forward or back, crossing into the neighbouring range at the edge. */
            stepLocal: function (dir) {
                if (!isPaginatedLayout() || !editor) return false;
                PageChunks.ensure(DocumentModel.blocks.length);
                const from = this.localCurrent();
                const target = from + dir;
                if (target >= 0 && target < this.localCount()) {
                    // A turn that lands back where it started is not a turn.
                    //
                    // The page count and the seek derive from different numbers -- the
                    // content extent and the scrollable range -- and any disagreement
                    // between them used to trap the reader here forever: the target looked
                    // in range, the seek clamped back, success was reported, and the branch
                    // that crosses into the next range below was never reached. The clamp
                    // that caused it is fixed, but this is the safety net: whatever the
                    // geometry decides, paging forward cannot stand still.
                    if (this.gotoLocal(target) && this.localCurrent() !== from) return true;
                }
                const c = PageChunks.mounted + dir;
                if (c < 0 || c >= PageChunks.counts.length) return false;
                mountPageChunk(c);
                return this.gotoLocal(dir < 0 ? this.localCount() - 1 : 0);
            },

            /** Scroll to a page within the mounted range. */
            gotoLocal: function (local) {
                if (!isPaginatedLayout() || !editor) return false;
                // Do not relayout on every turn — that reflows multicol mid-read.
                // Geometry is locked on enter/remount/resize only.
                if (!(PageGeometry._stride > 0)) PageGeometry.relayout();
                const l = Math.max(0, Math.min(local | 0, PageGeometry.localCount() - 1));
                PageGeometry.go(l);
                currentTwoColPage = pageWindowingActive()
                    ? PageChunks.prefixPages(PageChunks.mounted) + l
                    : l;
                updatePageIndicator();
                // No mark repaint here: same mounted DOM, ribbons/ticks still valid.
                // Remount paths (mountPageChunk, text normalise, goToPage after mount)
                // call repaintMarkSurface when nodes are actually replaced.
                return true;
            },

            /** Page offsets within the mounted range. Used by the tests to check alignment. */
            get pages() {
                const w = this.width(), c = this.localCount(), out = [];
                const max = PageGeometry.maxScroll();
                for (let i = 0; i < c; i++) out.push({ offset: Math.min(i * w, max) });
                return out;
            },

            ensure: function () { return this.count() > 0; },
            invalidate: function () { }
        };

        // --- Column position memory -------------------------------------------------
        //
        // "Going back to the original column mode without making any changes returns you
        // to the original layout and position." That is delivered by the reading anchor and
        // nothing else -- there is no separate
        // per-column memory of the scroll position. One was scaffolded here (_colMemory,
        // _colMemoryDirty, noteUserMovement on every scroll) and nothing ever read it, so it
        // is gone; only the programmatic-scroll window below is real.
        let _progScrolling = false;
        let _progScrollSeq = 0;
        let _progScrollRaf = 0;
        let _progQuietFrames = 0;
        let _progLastLeft = 0, _progLastTop = 0;

        window.isProgrammaticScroll = function () { return _progScrolling; };
        window.getProgScrollSeq = function () { return _progScrollSeq; };
        /** Scrolls we cause ourselves must not count as the reader moving. */
        window.markProgrammaticScroll = function () {
            _progScrollSeq++;
            _progScrolling = true;
            _progQuietFrames = 0;
            _progLastLeft = editor ? editor.scrollLeft : 0;
            _progLastTop = mainContainer ? mainContainer.scrollTop : 0;
            if (_progScrollRaf) cancelAnimationFrame(_progScrollRaf);
            const settle = function () {
                _progScrollRaf = 0;
                if (!_progScrolling) return;
                const curLeft = editor ? editor.scrollLeft : 0;
                const curTop = mainContainer ? mainContainer.scrollTop : 0;
                if (curLeft !== _progLastLeft || curTop !== _progLastTop) {
                    _progLastLeft = curLeft;
                    _progLastTop = curTop;
                    _progQuietFrames = 0;
                } else if (++_progQuietFrames >= 2) {
                    _progScrolling = false;
                    return;
                }
                _progScrollRaf = requestAnimationFrame(settle);
            };
            _progScrollRaf = requestAnimationFrame(settle);
        };
        function markProgrammaticScroll() { window.markProgrammaticScroll(); }
        function onProgScrollEnd() { if (_progScrolling) _progQuietFrames = Math.max(_progQuietFrames, 1); }
        if (editor) editor.addEventListener('scrollend', onProgScrollEnd, { passive: true });
        if (mainContainer) mainContainer.addEventListener('scrollend', onProgScrollEnd, { passive: true });


        /**
         * Run a correction repeatedly over the second or so after a column switch.
         *
         * Switching columns remounts the whole document, and the column flow keeps moving
         * while thousands of block heights resolve. A chain of animation frames is not
         * enough: it finishes within ~150ms, long before the layout is final, and a value
         * that is merely stale looks perfectly stable while it does. These delays keep
         * checking well past that, at a cost of a handful of measurements.
         */
        // Fewer passes than the old 10×/1.5s chain: enough for multicol reflow to settle,
        // without re-anchoring for a full second and a half after every column switch.
        // A new schedule cancels prior ones so stacked switches do not fight.
        const COLUMN_SETTLE_DELAYS_MS = [0, 50, 150, 400];
        let _columnSettleGen = 0;
        function scheduleColumnSettle(fn) {
            const gen = ++_columnSettleGen;
            COLUMN_SETTLE_DELAYS_MS.forEach(function (d) {
                setTimeout(function () {
                    if (gen !== _columnSettleGen) return;
                    fn();
                }, d);
            });
        }


        /**
         * Keep the anchor line's page correct while the column layout settles.
         *
         * Never exits early on "the value did not change": right after the switch the page
         * is wrong AND unchanging, because the layout it was measured against has not
         * finished. That looked stable and stopped several pages short of the target.
         */
        /**
         * You were on a page. Work out which page holds the same content in the layout you
         * just switched to, and go there.
         *
         * The wait exists only because the layout being measured does not exist yet:
         * switching turns virtualisation off and remounts the document. It goes once, when
         * the columns are there, and stops.
         *
         * Only the latest call wins. Search jumps, resume-at, and column switches used to
         * stack concurrent chains; book font normalisation keeps changing scrollWidth, so
         * each chain's "geometry moved → re-anchor" fought the others (page 13 ↔ 141 forever).
         */
        let _gotoBlockGen = 0;
        let _gotoPending = false;       // a jump that has not landed yet
        let _gotoRecheckTimer = null;

        // A character to land on instead of the block's first line, bound to ONE jump by its
        // generation. Only applySpacing sets it, straight after starting that jump; any
        // other caller starts a new generation and so never sees it. Falls back to the block
        // if the node has left the DOM.
        let _gotoText = null;
        function holdTextForCurrentGoto(pos) {
            _gotoText = (pos && pos.node) ? { gen: _gotoBlockGen, node: pos.node, offset: pos.offset | 0, block: pos.block, inBlock: pos.inBlock } : null;
        }
        /**
         * Land this jump on the LAST character of its block rather than its first line. For the
         * end of the book: the page holding the last block is only the last page when that block
         * fits on one. Alice (Project Gutenberg) ends in one block holding the whole licence, 11
         * pages long, so dragging the scrubber to the end stopped on page 97 of 108 -- where the
         * licence starts (Ed, 2026-09-30). Resolved when the jump measures, since the block may
         * not be mounted when it is asked for.
         */
        function holdBlockEndForCurrentGoto() {
            _gotoText = { gen: _gotoBlockGen, end: true };
        }
        function lastCharRangeOfBlock(block) {
            const el = lineOnPage(block);
            if (!el) return null;
            const nodes = [];
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
            // Last visible character: whitespace between elements has no box to measure.
            for (let k = nodes.length - 1; k >= 0; k--) {
                const s = nodes[k].nodeValue || '';
                for (let i = s.length - 1; i >= 0; i--) {
                    if (/\S/.test(s[i])) {
                        const r = document.createRange();
                        r.setStart(nodes[k], i);
                        r.setEnd(nodes[k], i + 1);
                        return r;
                    }
                }
            }
            return null;
        }
        function gotoTextRange(gen, block) {
            const t = _gotoText;
            if (t && t.end && t.gen === gen) {
                return lastCharRangeOfBlock(block);
            }
            if (t && t.gen === gen) reviveTextPosition(t);
            if (!t || t.gen !== gen || !t.node || !t.node.isConnected) return null;
            const len = (t.node.nodeValue || '').length;
            if (!len) return null;
            const i = Math.min(t.offset, len - 1);
            const r = document.createRange();
            r.setStart(t.node, i);
            r.setEnd(t.node, i + 1);
            return r;
        }

        /**
         * The document is being replaced: nothing remembered about where the reader was in
         * it applies to the next one.
         *
         * _readingAnchor is a block index, and a block index means nothing in another book.
         * Opening a book at page 1 never sets it -- only a resume, a page turn or a jump do --
         * so the previous book's anchor survived, and the next remount (a column switch, a
         * layout change) put the new book on the previous book's block: Hilldiggers on
         * Prador Moon's Ln 112. A book opened at a remembered block overwrote the anchor
         * with its own, which is why only a book sitting on its first page showed it.
         * Pending rechecks from a jump are retired with it for the same reason.
         */
        /** Retire any goToPageHoldingBlock still settling, keeping the reading anchor. */
        function cancelPendingGoto() {
            _gotoBlockGen++;
            _gotoPending = false;
            if (_gotoRecheckTimer) {
                clearTimeout(_gotoRecheckTimer);
                _gotoRecheckTimer = null;
            }
        }

        /** Another document: `at`, the line it is opened at. */
        function forgetReadingAnchor(at) {
            cancelPendingGoto();
            _spacingSeekToken++; _columnSettleGen++;    // and the corrections still due to it
            readerIsAt(at | 0, 0);
            _spacingText = null;
            _returnJumpBlock = -1;      // a place in the old document is nowhere in the new one
        }

        /** Is any of a line on screen: on the page, in Pages, or in the window, in scroll? */
        function lineInView(el) {
            // Inside the editor's box (the page, in Pages) and inside the window (in scroll, where
            // the editor is as tall as everything laid out). A pixel over the edge is not on it.
            const host = editor.getBoundingClientRect(), rc = el.getBoundingClientRect();
            return rc.right > Math.max(host.left, 0) + 1 && rc.left < Math.min(host.right, window.innerWidth) - 1
                && rc.bottom > Math.max(host.top, 0) + 1 && rc.top < Math.min(host.bottom, window.innerHeight) - 1;
        }

        function goToPageHoldingBlock(anchorBlock, tries, lastWidth, gen) {
            const isTopLevel = (tries == null && gen == null);
            if (isTopLevel) {
                _gotoBlockGen++;
                _gotoPending = true;
                readerIsAt(anchorBlock);
                if (_gotoRecheckTimer) {
                    clearTimeout(_gotoRecheckTimer);
                    _gotoRecheckTimer = null;
                }
            }
            if (gen == null) gen = _gotoBlockGen;
            tries = (tries == null) ? 40 : tries;
            if (tries <= 0) { _gotoPending = false; return; }
            requestAnimationFrame(function () {
                if (gen !== _gotoBlockGen) return; // superseded by a newer jump
                if (!isPaginatedLayout() || !editor) { _gotoPending = false; return; }

                // The block has to be laid out before its page can be measured. Under
                // windowing only one range is, and asking for a page in a range that is not
                // mounted can only return that range's first page -- so a column switch
                // anchored on block 140 landed in the range holding block 800, wherever the
                // window happened to be. Mount the anchor's range first; if that changes the
                // layout the width check below will simply wait another frame.
                if (pageWindowingActive()) {
                    PageChunks.ensure(DocumentModel.blocks.length);
                    const want = PageChunks.chunkOfBlock(anchorBlock);
                    if (want !== PageChunks.mounted) {
                        mountPageChunk(want);
                        goToPageHoldingBlock(anchorBlock, tries - 1, null, gen);
                        return;
                    }
                }

                // Wait for the relayout to finish before asking anything about it. The flow
                // keeps growing while the remounted blocks lay out, and asking too early
                // answers against the layout being replaced: switching 2-col to 1-col
                // returned the 2-column page number, so the view never moved.
                //
                // scrollWidth alone is not the relayout. A page is clientWidth + gap wide,
                // and a column switch asks the host to resize the window, so clientWidth
                // changes after the switch and on its own schedule. scrollWidth could hold
                // still across a frame while the viewport was still moving -- the block was
                // then measured onto a page the layout was about to renumber, which is the
                // off-by-one that had a 2-col -> 1-col -> 2-col round trip come back a page
                // early. Wait on everything the page geometry is derived from.
                const w = editor.scrollWidth + 'x' + editor.clientWidth + 'x' + editor.clientHeight;
                if (w !== lastWidth) {
                    goToPageHoldingBlock(anchorBlock, tries - 1, w, gen);
                    return;
                }

                // Go by the page the block is measurably on, in the range that is mounted.
                //
                // Routing this through a global page number was wrong in a way that only
                // showed up under windowing: pageOfBlock measures a LOCAL page and adds the
                // prefix, goto() then resolves that number against the counts as they stand
                // -- and the mounted range had just been re-measured for the new column
                // count, so its page count shrank and the same number resolved into a
                // different range. A switch anchored on block 140 landed on block 800.
                // Locally there is nothing to disagree with.
                // twoColPageOfElement only reads getBoundingClientRect, which a Range has
                // too, so measuring the character uses exactly the page math below.
                const textHere = gotoTextRange(gen, anchorBlock);
                if (pageWindowingActive()) {
                    const el = textHere || lineOnPage(anchorBlock);
                    const lp = twoColPageOfElement(el);
                    PageMap.gotoLocal(lp == null ? 0 : lp);
                } else {
                    const tp = textHere ? twoColPageOfElement(textHere) : null;
                    const want = (tp != null) ? tp : PageMap.pageOfBlock(anchorBlock);
                    PageMap.goto(want);
                }
                _gotoPending = false;

                // Ranges are over live DOM; remount/page turn/column switch invalidates them.
                // mountPageChunk already repaints, but goToPage without a remount does not.
                repaintFindHighlights();
                repaintMarkSurface();

                // One late correction only. Book text normalise rewrites font-size and
                // changes scrollWidth for hundreds of ms; re-entering the full 40-frame wait
                // on every wobble fought concurrent resume/search jumps forever.
                const settledKey = editor.scrollWidth + 'x' + editor.clientWidth +
                    'x' + editor.clientHeight;
                if (_gotoRecheckTimer) {
                    clearTimeout(_gotoRecheckTimer);
                }
                _gotoRecheckTimer = setTimeout(function () {
                    _gotoRecheckTimer = null;
                    if (gen !== _gotoBlockGen) return;
                    if (!isPaginatedLayout() || !editor) return;
                    const nowKey = editor.scrollWidth + 'x' + editor.clientWidth +
                        'x' + editor.clientHeight;
                    // Same generation, same target: only re-measure local page, do not
                    // start a brand-new multi-frame chain (that was the thrash fuel).
                    // Same target as the landing, or this re-lands on the block.
                    const textThere = gotoTextRange(gen, anchorBlock);
                    if (pageWindowingActive()) {
                        const el2 = textThere || lineOnPage(anchorBlock);
                        if (el2) {
                            const lp2 = twoColPageOfElement(el2);
                            if (lp2 != null) PageMap.gotoLocal(lp2);
                        }
                    } else if (nowKey !== settledKey) {
                        const tp2 = textThere ? twoColPageOfElement(textThere) : null;
                        PageMap.goto((tp2 != null) ? tp2 : PageMap.pageOfBlock(anchorBlock));
                    }
                    keepCarriedCaretShown();
                    repaintFindHighlights();
                    repaintMarkSurface();
                }, 280);
            });
        }


        /**
         * Virt find: scroll/mount the block that owns the model match, then highlight the
         * query in that block's rendered text (best-effort when raw ≠ visual).
         */
        /**
         * Exactly one block carries .focused at a time.
         *
         * The search reveals added it to the block they landed on and never removed it from
         * the one before, so every jump left another permanently shaded row behind: line 3
         * stayed lit from the first jump while the caret was on line 12. updateActiveBlock
         * only clears the class from currentActiveBlock when the caret moves, which cannot
         * help once a second block has been given it directly.
         */
        function setFocusedBlock(el) {
            const lit = editor.querySelectorAll('.block.focused');
            for (let i = 0; i < lit.length; i++) {
                if (lit[i] !== el) lit[i].classList.remove('focused');
            }
            if (el && el.classList) {
                // We must add .focused so Focus Mode (F8) can keep this block opaque.
                // The gray wash is already suppressed by CSS in reader/book mode via transparent bg.
                el.classList.add('focused');
                currentActiveBlock = el;
            }
        }

        function applyPageModeHeight() {
            if (!editor) return;
            if (!isPaginatedLayout()) {
                PageGeometry.clear();
                return;
            }
            PageGeometry.relayout();
        }

        bindPageScrubber();

        /**
         * The pages have another size (the window, the sidebar, zoom): laid out for it, still on the page of the line being
         * read. The one path for it. Another kept the page number, a different place at another size, until this one came
         * a moment later: a tab left in between came back hundreds of lines away (2026-12-27).
         */
        let _pagesFit = '';
        function refitPages() {
            const was = _pagesFit, line = lineBeingRead();
            // Inside a paragraph longer than a page, no line starts on this one: the text itself is the place. Only while the
            // width is the same: at another the text has moved already.
            const here = was && !_gotoPending && isPaginatedLayout() && PageGeometry.outgrown()
                && Math.abs(editor.getBoundingClientRect().width - PageGeometry._paneW) <= 1
                && twoColPageOfElement(lineOnPage(line)) !== PageMap.localCurrent() ? firstVisibleTextPosition() : null;
            _pagesFit = isPaginatedLayout() ? Math.round(PageGeometry.relayout()) + 'x' + PageGeometry._pageH : '';
            if (!_pagesFit || _pagesFit === was) return;
            checkWideTables();
            if (!was) return;                       // pages just turned on: whoever did it goes to the place
            const to = here ? here.block : line;
            if (to >= 0) goToPageHoldingBlock(to);          // now, and again once it has settled
            holdTextForCurrentGoto(here);
            if (!turnToPageOf(gotoTextRange(_gotoBlockGen, to) || lineOnPage(to))) { PageGeometry.snap(); updatePageIndicator(); }
        }

