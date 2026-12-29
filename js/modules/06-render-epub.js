// TypoZen module: 06-render-epub.js
// Lines 11013-12338 of the former monolith. Classic script; shares page globals.
// Load order is fixed -- see js/modules/load-order.json and TypoZen_Template.html.

        // --- MARKDOWN TO WYSIWYG HTML RENDERING ---

        /**
         * CommonMark-style thematic break on a single line:
         * three or more -, *, or _ (same character), optional spaces between.
         * So ---, ***, ___, - - -, * * *, _ _ _ all count; -- or - - do not.
         */
        function isThematicBreakLine(line) {
            const s = String(line == null ? '' : line).trim();
            if (!s) return false;
            return /^(-(?:\s*-){2,}|\*(?:\s*\*){2,}|_(?:\s*_){2,})\s*$/.test(s);
        }

        function clearListIndentClasses(block) {
            if (!block || !block.classList) return;
            block.classList.remove('list-block');
            for (let i = 0; i <= LIST_MAX_INDENT; i++) {
                block.classList.remove('list-indent-' + i);
            }
        }

        /**
         * Open a book.
         *
         * The host has done the parts that need a filesystem -- unzip, container.xml, the
         * OPF spine in reading order, the table of contents, and a URL the extracted assets
         * can be fetched from. Everything that needs an HTML parser happens here, because
         * the browser is the HTML authority and a second parser in C# would disagree with
         * this one at the edges.
         *
         * Payload:
         *   { title, author, assetsBase, css: [text...],
         *     docs: [{ href, html }...], toc: [{ title, level, href }...] }
         */
        /**
         * @param {string} payload  the staged JSON
         * @param {number} [resumeAt]  block to open at, if the reader has been here before
         */
        /**
         * Chapters are XHTML, and every parse of them here is an HTML parse, which ignores
         * the "/>" on an element that is not void. Project Gutenberg's chapters open with
         * <a id="chap01"/>: as HTML that <a> never closes and swallows the whole chapter, so
         * the chapter became one block (one paragraph to read aloud, bookmark and search)
         * and printed underlined as a link (2026-09-29). Write such tags out as an open and
         * a close, once, before anything reads the markup. Void elements (<br/>, <img/>)
         * are left alone; HTML already reads those as closed.
         */
        const XHTML_SELF_CLOSING_RE = /<(?!(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)\b)([a-zA-Z][\w:.-]*)(\s[^<>]*?)?\s*\/>/g;
        function xhtmlSelfClosingToHtml(html) {
            const s = String(html);
            if (s.indexOf('/>') < 0) return s;
            return s.replace(XHTML_SELF_CLOSING_RE, function (m, tag, attrs) {
                return '<' + tag + (attrs || '') + '></' + tag + '>';
            });
        }
        window.xhtmlSelfClosingToHtml = xhtmlSelfClosingToHtml;

        /**
         * Two non-breaking spaces typed after every sentence, made one ordinary space.
         *
         * A line cannot break at a non-breaking space, so a run of short sentences became one
         * word as long as the column, cut wherever the line ended ("Othe / r path", Feersum
         * Endjinn, 2026-12-24), and justified lines counted each pair as two gaps to stretch.
         * Only after sentence punctuation, and only two or three: ornaments (* * *), chapter
         * numbers and longer runs that place something are the publisher's, and stay. Search and
         * Read Aloud already read any run as one space (htmlFragmentToText).
         */
        // Inline tags may sit either side of the run or around it (Word writes
        // "page.<span>&nbsp; </span>The"). Never a block's: an empty <p>&nbsp;</p> is a gap.
        const SENTENCE_NBSP_RE = /([.!?\u2026:;,\u2014]["'\u201d\u2019)\]]*(?:<\/?(?:span|i|b|em|strong|a|small|u|font|cite)\b[^<>]*>)*)([ \r\n\u00a0]{2,4})(?=(?:<\/?(?:span|i|b|em|strong|a|small|u|font|cite)\b[^<>]*>)*[^\s\u00a0<])/gi;
        function bookSentenceSpaces(html) {
            const s = String(html);
            // As characters first: "&nbsp;" ends in a semicolon, which is not the sentence's.
            const plain = s.replace(/&nbsp;|&#160;|&#xa0;/gi, '\u00a0');
            if (plain.indexOf('\u00a0') < 0 || /<pre\b/i.test(plain)) return s;
            const out = plain.replace(SENTENCE_NBSP_RE, function (m, before, run) {
                const n = run.split('\u00a0').length - 1;   // four or more place something
                return n < 1 || n > 3 ? m : before + ' ';
            });
            return out === plain ? s : out;
        }
        /**
         * SVG written with a namespace prefix -- <svg:svg><svg:image xlink:href="cover.jpg"/>
         * -- is valid XHTML, and some publishers draw the cover that way. An HTML parse knows
         * <svg> but no prefixes, so <svg:svg> became an unknown element: the cover was never
         * requested and the book opened on an empty page (2 of 148 real books, 2026-12-08).
         * Drop whichever prefix the chapter binds to the SVG namespace, once, before anything
         * reads the markup. A prefix means SVG only where it is declared, so a chapter that
         * never names the namespace costs one search and is returned as it is -- this runs on
         * every chapter of every book as it opens.
         */
        const SVG_NS_PREFIX_RE = /xmlns:([A-Za-z_][\w.-]*)\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/g;
        function xhtmlPrefixedSvgToHtml(html) {
            const s = String(html);
            if (s.indexOf('www.w3.org/2000/svg') < 0) return s;
            const prefixes = {};
            SVG_NS_PREFIX_RE.lastIndex = 0;
            let m;
            while ((m = SVG_NS_PREFIX_RE.exec(s))) prefixes[m[1]] = 1;
            let out = s;
            for (const p in prefixes) {
                if (out.indexOf('<' + p + ':') < 0 && out.indexOf('</' + p + ':') < 0) continue;
                const re = new RegExp('<(/?)' + p.replace(/[.\-]/g, '\\$&') + ':(?=[A-Za-z])', 'g');
                out = out.replace(re, '<$1');
            }
            return out;
        }
        window.xhtmlPrefixedSvgToHtml = xhtmlPrefixedSvgToHtml;

        /**
         * Give the document area (#main-container) the size it is about to have, until the
         * window has been resized to match; then hand sizing back to the flex layout, which by
         * then produces the same numbers, so nothing is laid out again. The page shows the
         * wider layout cropped by the still-narrow window for the moment in between. Released
         * after 1.5 s whatever happens, so a resize that never comes cannot pin the page.
         */
        let _pageSizeHoldRelease = null;
        function holdPageSizeUntilResize(w, h) {
            if (_pageSizeHoldRelease) _pageSizeHoldRelease();
            const mc = mainContainer;
            mc.style.flex = '0 0 ' + w + 'px';
            mc.style.width = w + 'px';
            mc.style.height = h + 'px';
            let timer = null;
            const release = function () {
                if (_pageSizeHoldRelease !== release) return;
                _pageSizeHoldRelease = null;
                window.removeEventListener('resize', onResize);
                clearTimeout(timer);
                mc.style.flex = ''; mc.style.width = ''; mc.style.height = '';
                refitPages();
            };
            const onResize = function () { release(); };
            _pageSizeHoldRelease = release;
            window.addEventListener('resize', onResize);
            timer = setTimeout(release, 1500);
        }

        /**
         * Parse every block of the book on screen into its text (DocumentModel.blockText caches
         * it), a few milliseconds at a time, then set the saved baseline and post the word
         * count. Stops if another document replaces the book.
         */
        function buildBookTextInIdle() {
            const blocks = DocumentModel.blocks;
            let i = 0;
            // Counted as the text is built, by updateStatsNow's large-document rule (runs of
            // non-space, newlines as line breaks), across the blocks as toPlainText joins them.
            const c = { words: 0, lines: 1, chars: 0 };
            let inWord = false;
            const count = function (t) {
                for (let k = 0; k < t.length; k++) {
                    const ch = t.charCodeAt(k);
                    if (ch === 10) { c.lines++; inWord = false; continue; }
                    if (ch === 13) continue;
                    if (ch === 32 || ch === 9) inWord = false;
                    else if (!inWord) { inWord = true; c.words++; }
                }
                c.chars += t.length;
            };
            const alive = function () { return DocumentModel.blocks === blocks && DocumentModel.kind === 'epub'; };
            // Words before each block, for progress through the book and the scrubber.
            const prefix = new Int32Array(blocks.length + 1);
            const slice = function () {
                if (!alive()) return;
                const until = performance.now() + 8;
                while (i < blocks.length && performance.now() < until) {
                    for (let n = 0; n < 50 && i < blocks.length; n++, i++) {
                        if (i > 0) { c.lines++; c.chars++; inWord = false; }   // the '\n' between blocks
                        prefix[i] = c.words;
                        count(DocumentModel.blockText(i));
                    }
                }
                if (i < blocks.length) { setTimeout(slice, 0); return; }
                prefix[blocks.length] = c.words;
                _bookWordPrefix = { blocks: blocks, prefix: prefix };
                // Chapter marks on the scrubber move to their positions by words.
                updatePageScrubber();
                _lastProgressPosted = ''; postBookProgress();
                // Two more steps, each short: join the text (its parts are cached), then post
                // the count without re-scanning it.
                setTimeout(function () {
                    if (!alive()) return;
                    let text = '';
                    text = DocumentModel.toPlainText();
                    state.lastSavedContent = text;
                    _contentCache = text;
                    setTimeout(function () {
                        if (!alive()) return;
                        updateStatsNow({ precount: c });
                    }, 0);
                }, 0);
            };
            setTimeout(slice, 0);
        }

        function loadBookPayload(payload, resumeAt) {
            // A book replaces a PDF on screen (10-pdf.js).
            if (window.tzPdfActive) window.tzClosePdf();
            let data = payload;
            if (typeof data === 'string') {
                try { data = JSON.parse(data); } catch (e) { window.tzLogException('book data', e); data = null; }
            }
            if (!data || !data.docs || !data.docs.length) {
                window.showDebugTelemetry('loadBookPayload: empty payload');
                return false;
            }

            const t0 = (typeof performance !== 'undefined') ? performance.now() : 0;

            // The ePub look and the tab's columns, held for this book (view_profile in
            // 03-shell.js): in force before anything is laid out, so the book paints once,
            // already in its own theme, text size and spacing, in its own column layout.
            // The columns used to arrive as a separate command that remounted whatever was
            // on the page first, and the look only at load_done.
            // The window is about to change size for the book's column layout (the host sends
            // the change, dw/dh, with the profile). Lay the book out at the size the page is
            // about to have, once, instead of at today's size and again when the window
            // catches up (150-230 ms more on every one-column -> two-column switch). Measured
            // here, before the profile restyles the page, while its layout is still clean.
            let sizeHold = null;
            const pv = _pendingViewProfile;
            if (pv && mainContainer && (Math.abs(+pv.dw || 0) >= 1 || Math.abs(+pv.dh || 0) >= 1)) {
                // The host's change is in WPF units: x its DPI scale = device pixels,
                // / devicePixelRatio (which includes the zoom) = this page's pixels.
                const s = (+pv.dpi > 0 ? +pv.dpi : 1) / (window.devicePixelRatio || 1);
                const r = mainContainer.getBoundingClientRect();
                sizeHold = { w: r.width + (+pv.dw || 0) * s, h: r.height + (+pv.dh || 0) * s };
            }
            if (sizeHold) holdPageSizeUntilResize(sizeHold.w, sizeHold.h);
            const vp = takePendingViewProfile();
            if (vp && (vp.cols === 1 || vp.cols === 2)) setLayout({ columns: vp.cols });

            // The last document off the page, and the last book's leavings with it, before anything
            // below restyles what is there.
            editor.innerHTML = '';
            clearBookSession();

            for (let i = 0; i < data.docs.length; i++) {
                if (!data.docs[i] || !data.docs[i].html) continue;
                data.docs[i].html = xhtmlPrefixedSvgToHtml(xhtmlSelfClosingToHtml(data.docs[i].html));
                if (data.source !== 'docx') data.docs[i].html = bookSentenceSpaces(data.docs[i].html);
            }
            const split = bookBlocksFromDocs(data.docs);
            const toc = bookRepairTocByTitle(bookTocToBlockIndices(data.toc, split.docStart),
                split.blocks, split.docStarts);
            for (let i = 0; i < split.docStarts.length; i++) _bookDocStarts[split.docStarts[i]] = 1;
            try {
                _bookUnits = bookBuildUnits(toc, split.blocks, data.landmarks, split.docStart, split.docStarts);
            } catch (eU) { window.tzLogException('the book\'s chapters', eU); _bookUnits = []; }
            for (let i = 0; i < _bookUnits.length; i++) if (_bookUnits[i].start > 0) _bookUnitStarts[_bookUnits[i].start] = 1;
            _bookPlateBlocks = bookFindPlateBlocks(split.blocks, split.docStarts);
            _bookAssetsBase = String(data.assetsBase || '');
            _bookDocIndex = split.docStart;
            _bookBlockDirs = split.dirs || [];
            _bookBlockFile = split.files;

            // A different book is arriving: the scroller must start at the beginning.
            //
            // The page number is scrollLeft / pageWidth. Nothing reset the offset when
            // one book replaced another -- the only reset lives in
            // leaveBookViewForMarkdown, which is the book-to-markdown path -- so the new
            // book inherited the previous book's offset and therefore its page NUMBER,
            // identically whatever the length of either book. That is why it was always
            // exactly the other page and never proportional, and why the reader really
            // was parked mid-book rather than merely mislabelled.
            //
            // resumeAt is applied after this by the caller, so a book with a remembered
            // position still lands where the reader left it.
            if (editor) editor.scrollLeft = 0;
            currentTwoColPage = 0;

            // Styles before blocks: the first paint should already be the book's own
            // typography rather than a flash of unstyled text a reader would notice.
            // Kept because the size correction re-applies them with a divisor, and it has to
            // divide the publisher's own numbers rather than numbers it divided before.
            _bookCssTexts = data.css || [];
            _bookCssDirs = data.cssDirs || [];
            try { applyBookStyles(_bookCssTexts, data.assetsBase || ''); } catch (eS) { window.tzLogException('the book\'s styles', eS); }
            try { applyBookLanguage(data.docs); } catch (eLang) { window.tzLogException('the book\'s language', eLang); }

            documentArrived();
            DocumentModel.fromBookBlocks(split.blocks, toc);
            // Ranges laid out together end on unit boundaries, so the whole of a chapter is
            // always laid out at once and its pages can be counted, not estimated.
            PageChunks.setBounds(bookRangeStarts(_bookUnits, split.blocks.length), DocumentModel.blocks);
            _contentCache = null;
            // Immediately, not thirty lines further down.
            //
            // Between the model becoming the book and lastSavedContent being told about it,
            // the document is "different from what was last saved" -- which is what dirty
            // means. Anything in that window that posts stats reports a dirty document, and
            // the host applies that flag to whichever tab it currently thinks is active. A
            // Markdown tab that had never been touched came back marked unsaved, and closing
            // offered to save the book's text over it.
            //
            // Empty for now, filled by buildBookTextInIdle below. Every dirty check answers
            // "clean" for a book outright (07-stats-host.js), so nothing compares against it
            // meanwhile -- and building the whole book's text here was one uninterruptible
            // block: 0.7 s on a 45,000-paragraph omnibus (2026-09-30).
            state.lastSavedContent = '';

            showBookView();

            // Straight to the place being resumed into, rather than mounting the front of the
            // book and correcting afterwards. The correction works, but it is a second layout the
            // reader watches happen: opening a book you are 3,000 blocks into showed its cover
            // for a moment and then jumped.
            PageChunks.invalidate();
            const wantBlock = resumeAt > 0 && resumeAt < DocumentModel.blocks.length ? resumeAt : 0;
            mountBook(wantBlock);
            if (wantBlock > 0) goToModelBlock(wantBlock, { resume: true });
            // Page numbers and the scrubber, now rather than at the first page turn: a book
            // that has just opened is exactly when a reader looks for where they are.
            updatePageIndicator();
            updateOutline();
            // The word count needs the whole book's text; built in slices when the page is
            // idle, so the reader can turn pages meanwhile. The count follows when it is done.
            buildBookTextInIdle();
            HistoryManager.clear();
            // Marks often arrive while the previous document is still in the model (host
            // sends marks_load with fetch_and_load_book). Markdown re-resolves at the end
            // of finishLoadContent; books never did, so every mark stayed "lost" for the
            // whole session even though the paragraphs were still in the epub.
            //
            // Drop the fingerprint cache first: it was built from the previous document's
            // blocks, and this is the point at which the book is the model.
            invalidateMarkCaches();
            resolveMarksAfterDocumentLoad();
            // Search results belonged to the previous tab/document — re-run or clear.
            invalidateSearchForDocumentChange();

            // A Word document can also be shown in Print Layout (11-print-layout.js).
            if (window.tzPrintLayout) window.tzPrintLayout.load(data, wantBlock);

            const ms = (typeof performance !== 'undefined')
                ? Math.round(performance.now() - t0) : 0;
            window.showDebugTelemetry('book: ' + (data.title || '(untitled)') + ' — ' +
                data.docs.length + ' documents, ' + split.blocks.length + ' blocks, ' +
                toc.length + ' TOC entries, ' + ms + 'ms');
            return true;
        }


        /**
         * Where a book's extracted assets live, and where each of its documents begins.
         *
         * Both are set when a book loads and are what turn a relative href into something
         * that resolves: an <img src="../images/plate.jpg"> means nothing until it is
         * anchored to the directory the book was unpacked into, and an
         * <a href="chapter7.xhtml"> means nothing until it is turned into a block index.
         */
        let _bookAssetsBase = '';
        let _bookDocIndex = {};
        let _bookBlockDirs = [];

        /** Resolve a book-relative path against the extracted assets, keeping ../ honest. */
        function bookResolveUrl(href, docDir) {
            const h = String(href == null ? '' : href).trim();
            if (!h || /^(data:|https?:|mailto:|blob:)/i.test(h)) return h;
            if (!_bookAssetsBase) return h;
            // The base is the book root plus the directory of the document this markup came
            // from. new URL then does the ../ walking, so a chapter in Text/ reaching into
            // Images/ resolves the way the publisher wrote it.
            const base = _bookAssetsBase + String(docDir || '');
            return tzMayFail('a book can hold an address that is none', () => new URL(h.replace(/^\.\//, ''), base).href,
                base + h.replace(/^(\.\/|\/)/, ''));
        }

        /** The directory of the spine document a mounted block came from. */
        function bookDirOfBlockEl(el) {
            if (!el || !_bookBlockDirs.length) return '';
            const n = parseInt(el.getAttribute('data-model-index'), 10);
            if (!isFinite(n) || n < 0) return '';
            return _bookBlockDirs[n] || '';
        }

        /**
         * Rewrite a book fragment's URLs so images load and links can be followed.
         *
         * Done at render rather than at load: the raw stays exactly as the publisher wrote
         * it, which keeps the model a faithful copy of the book and means a change of
         * asset location does not require re-parsing every block.
         *
         * Internal links keep their original target in data-book-href. Following them is a
         * jump within the document, not a navigation -- the whole book is already open, and
         * letting the browser follow the link would replace the application with a chapter.
         */
        function rewriteBookUrls(root) {
            if (!root) return;
            const dir = bookDirOfBlockEl(root);
            try {
                const imgs = root.querySelectorAll('img');
                for (let i = 0; i < imgs.length; i++) {
                    const el = imgs[i];
                    const raw = el.getAttribute('src');
                    if (!raw) continue;
                    const abs = bookResolveUrl(raw, dir);
                    if (abs !== raw) el.setAttribute('src', abs);
                    // srcset too: on a scaled display the browser takes the 2x candidate,
                    // and left relative it resolved against the app's own address
                    // (https://localapp/images/titlepage-2x.png) -- every Standard Ebooks
                    // picture showed broken at 156% scaling while its src was fine.
                    const set = el.getAttribute('srcset');
                    if (set) {
                        const fixed = set.split(',').map(function (part) {
                            const bits = part.trim().split(/\s+/);
                            if (!bits[0]) return part.trim();
                            bits[0] = bookResolveUrl(bits[0], dir);
                            return bits.join(' ');
                        }).join(', ');
                        if (fixed !== set) el.setAttribute('srcset', fixed);
                    }
                    if (!el.getAttribute('loading')) el.setAttribute('loading', 'lazy');
                }

                // Covers are almost always an SVG wrapper around <image xlink:href>, not an
                // <img> at all -- both test books do it, and it is the first thing a reader
                // sees. Nothing above touches those, so the cover never loaded.
                // Calibre's title pages carry preserveAspectRatio="none" on that wrapper,
                // which tells the renderer to stretch the cover to whatever box it is given
                // -- so bounding its height squashes it instead of scaling it. Dropping the
                // attribute restores the xMidYMid meet default. Chromium will not take this
                // from CSS, so it has to be done in the markup.
                const svgs = root.querySelectorAll('svg[preserveAspectRatio]');
                for (let i = 0; i < svgs.length; i++) {
                    const pav = svgs[i].getAttribute('preserveAspectRatio') || '';
                    if (/\bnone\b/i.test(pav)) svgs[i].removeAttribute('preserveAspectRatio');
                }

                const svgImgs = root.querySelectorAll('image');
                const XLINK = 'http://www.w3.org/1999/xlink';
                for (let i = 0; i < svgImgs.length; i++) {
                    const el = svgImgs[i];
                    const raw = el.getAttributeNS(XLINK, 'href') || el.getAttribute('href')
                        || el.getAttribute('xlink:href');
                    if (!raw) continue;
                    const abs = bookResolveUrl(raw, dir);
                    if (abs === raw) continue;
                    el.setAttributeNS(XLINK, 'xlink:href', abs);
                    el.setAttribute('href', abs);
                }

                // A url() in an inline style="" is relative to this chapter, like an img src.
                // bookInlineStyle leaves it relative for exactly this; resolving it there
                // used the package folder, so Text/ch1.xhtml reaching ../Images/ missed.
                const styled = root.querySelectorAll('[style*="url"]');
                for (let i = 0; i < styled.length; i++) {
                    const el = styled[i];
                    const was = el.getAttribute('style') || '';
                    const now = was.replace(/\burl\(\s*(['"]?)([^'")]+)\1\s*\)/gi, function (m, q, u) {
                        return 'url("' + bookResolveUrl(u, dir) + '")';
                    });
                    if (now !== was) el.setAttribute('style', now);
                }
                const links = root.querySelectorAll('a[href]');
                for (let i = 0; i < links.length; i++) {
                    const a = links[i];
                    const href = a.getAttribute('href');
                    if (!href || /^(https?:|mailto:)/i.test(href)) continue;
                    a.setAttribute('data-book-href', href);
                    a.removeAttribute('href');   // nothing navigates away from the book
                    a.style.cursor = 'pointer';
                }
            } catch (e) { window.tzLogException('the book\'s pictures and links', e); }
        }

        /**
         * Jump to a place in the book named by an href, e.g. "chapter7.xhtml#s3".
         *
         * Resolves to the block the document begins at, then refines to the element bearing
         * the fragment id if that block is on screen -- an anchor part way into a long
         * chapter should land there, not at the chapter's first paragraph.
         */
        /**
         * Titles to blocks, for links whose hrefs are dangling in the book itself.
         *
         * Matter's contents page links to #filepos3742 and the book contains no filepos
         * anchor at all -- 70 anchors, every one of them calibre_pb_*. No reader can follow
         * that by href. The outline already recovers those chapters by title, so a link
         * whose href resolves to nothing lands wherever clicking the outline would.
         *
         * The outline's own targets come first: they have been repaired where the hrefs
         * collapsed, so the two routes agree by construction.
         */
        let _bookTitleIndex = null;

        function bookTitleKey(s) {
            return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
        }

        function buildBookTitleIndex() {
            const map = {};
            if (DocumentModel.kind !== 'epub') return map;
            const toc = DocumentModel.toc || [];
            for (let i = 0; i < toc.length; i++) {
                const key = bookTitleKey(toc[i].title);
                if (key && toc[i].blockIndex >= 0 &&
                    !Object.prototype.hasOwnProperty.call(map, key)) map[key] = toc[i].blockIndex;
            }
            const raws = [];
            for (let i = 0; i < DocumentModel.blocks.length; i++) raws.push(DocumentModel.blocks[i].raw);
            const headings = bookHeadingIndex(raws);
            const keys = Object.keys(headings);
            for (let i = 0; i < keys.length; i++) {
                if (!Object.prototype.hasOwnProperty.call(map, keys[i])) map[keys[i]] = headings[keys[i]];
            }
            return map;
        }

        /** `from`: the block the link is in. */
        function bookGoToHref(href, linkText, from) {
            const raw = String(href == null ? '' : href);
            const file = bookNormalizeHref(raw);
            const hash = raw.indexOf('#') >= 0 ? raw.slice(raw.indexOf('#') + 1) : '';

            let idx = -1;
            let hashHit = false;
            if (file && Object.prototype.hasOwnProperty.call(_bookDocIndex, file)) {
                idx = _bookDocIndex[file];
            } else if (file) {
                const bare = file.slice(file.lastIndexOf('/') + 1);
                const keys = Object.keys(_bookDocIndex);
                for (let i = 0; i < keys.length; i++) {
                    if (keys[i] === bare || keys[i].endsWith('/' + bare)) {
                        idx = _bookDocIndex[keys[i]];
                        break;
                    }
                }
            }
            // A bare "#id" means somewhere in the document already open.
            if (hash) {
                const byId = findBookBlockWithId(hash, idx >= 0 ? idx : from);
                if (byId >= 0) { idx = byId; hashHit = true; }
            }

            // Title fallback when the fragment is missing (or the whole href failed).
            // Matter-style links are often `chapter.xhtml#filepos3742` where the file
            // resolves but the fragment does not exist — landing on the file start is
            // wrong when the link text names a chapter the outline already knows.
            // Sound books hit hashHit and never enter this branch.
            if (!hashHit && (hash || idx < 0)) {
                const key = bookTitleKey(linkText);
                if (key) {
                    if (!_bookTitleIndex) _bookTitleIndex = buildBookTitleIndex();
                    if (Object.prototype.hasOwnProperty.call(_bookTitleIndex, key)) {
                        idx = _bookTitleIndex[key];
                    }
                }
            }
            if (idx < 0) return false;

            goToModelBlock(idx);
            return true;
        }

        /**
         * Every anchor in the book, mapped to the block that carries it.
         *
         * Built once and kept, because a link click would otherwise scan 40,000 blocks of
         * markup. Matches `name` as well as `id`: books converted from older formats
         * anchor with <a name="filepos3742">, and Matter's internal links are all of that
         * shape -- looking only for id= found none of them and every link went nowhere.
         */
        let _bookAnchorIndex = null;

        function buildBookAnchorIndex() {
            const map = {};
            if (DocumentModel.kind !== 'epub') return map;
            const re = /\b(?:id|name)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
            const add = function (id, idx) {
                if (!id) return;
                if (!Object.prototype.hasOwnProperty.call(map, id)) map[id] = [];
                map[id].push(idx);
            };
            const blocks = DocumentModel.blocks;
            for (let i = 0; i < blocks.length; i++) {
                const r = blocks[i].raw;
                if (!r || r.indexOf('=') < 0) continue;
                let m;
                re.lastIndex = 0;
                while ((m = re.exec(r))) add(m[1] || m[2] || m[3], i);
                const tzIds = r.match(/\bdata-tz-ids="([^"]+)"/);
                if (tzIds) tzIds[1].split(/\s+/).forEach(function (eid) { add(eid, i); });
            }
            return map;
        }

        /**
         * The block carrying a given anchor, or -1. An anchor belongs to one file of the book, and every chapter may have
         * its "fn1": the one in the same file as block `near` first, or the first in the book. One in the blank lines
         * before a chapter means the chapter: those lines are at the end of the page before it.
         */
        function findBookBlockWithId(id, near) {
            if (!id || DocumentModel.kind !== 'epub') return -1;
            if (!_bookAnchorIndex) _bookAnchorIndex = buildBookAnchorIndex();
            const at = Object.prototype.hasOwnProperty.call(_bookAnchorIndex, id) ? _bookAnchorIndex[id] : [-1];
            const file = _bookBlockFile, here = at.find(function (i) { return file[i] === file[near]; });
            const hit = here == null ? at[0] : here;
            const start = Object.keys(_bookDocStarts).find(function (s) { return file[s] === file[hit]; });
            return Math.max(hit, start == null ? -1 : +start);
        }

        /**
         * Show a line of the document: the one way there, whatever the view (the outline, a link,
         * a mark, a search result, Return from Jump, a line number, a resume). In Pages it turns
         * to the line's page; in scroll it brings the line up and puts the caret on it.
         * opts.line: the row, for a line of several. opts.noFocus: leave the keyboard where it is.
         * opts.search: a search result, so the search is not re-pointed at what is nearest.
         * opts.resume: back to where reading stopped, which is the line at the top of the view: there
         * exactly. With the usual room above it, each reopening began a paragraph higher (2026-12-26).
         */
        function goToModelBlock(idx, opts) {
            opts = opts || {};
            if (!DocumentModel.blocks.length) return;
            const bi = Math.max(0, Math.min(idx | 0, DocumentModel.blocks.length - 1));
            if (opts.resume) _resumeShown = true; else readerMoved(true);
            try {
                const line = opts.line || modelBlockStartLine(bi);
                if (isPaginatedLayout()) {
                    goToPageHoldingBlock(bi);
                    rememberStickyLine(line);
                    // The paged path does not go through restoreStickyDocumentLine, so
                    // status Ln stayed at 1 after a resume or a tab's return.
                    updateStatsNow({ forceCaretLine: line });
                } else {
                    restoreStickyDocumentLine(line, opts.noFocus, opts.resume ? 0 : undefined, opts.resume);
                    _readingAnchor = bi;
                }
                // Search 1/N follows the reading place, without moving the view.
                if (!opts.search && !window.__tzExternalSearchActive) syncSearchIndexToLocation(line);
                // Print Layout over the Reader goes there too.
                if (window.tzPrintLayout) window.tzPrintLayout.followBlock(bi, opts.resume);
            } catch (e) {
                window.tzLogException('goToModelBlock', e);
            }
        }

        /**
         * Split one spine document into blocks: the top-level children of <body>.
         *
         * The browser is the HTML authority, so the host sends each document as it was
         * written and the splitting happens here. Doing it in C# would mean a second HTML
         * parser, of the regex kind, disagreeing with this one at the edges -- which is the
         * shape of most of the bugs already fixed in this project.
         *
         * One paragraph-ish unit per block, matching the granularity the Markdown model
         * uses, so pagination breaks where a reader expects and PageChunks ranges stay
         * meaningful. A chapter wrapped in a single container contributes its children
         * rather than itself: one block per chapter would defeat pagination entirely.
         */
        function bookBlocksFromHtml(html) {
            const out = [];
            let doc;
            doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
            const body = doc.body;
            if (!body) return out;

            const WRAP = /^(DIV|SECTION|ARTICLE|MAIN|BODY)$/;
            const BLOCK = /^(DIV|SECTION|ARTICLE|MAIN|P|H[1-6]|UL|OL|DL|TABLE|BLOCKQUOTE|PRE|FIGURE|HR|ASIDE|NAV|HEADER|FOOTER)$/;
            // Text of the container's own, between its children, is a paragraph too: it was left out of the book (2026-12-27).
            const parts = function (el, depth) {
                const own = Array.prototype.some.call(el.childNodes, function (n) { return n.nodeType === 3 && n.nodeValue.trim(); });
                if (!own) {
                    for (let i = 0; i < el.children.length; i++) push(el.children[i], depth + 1);
                    return;
                }
                let run = null;
                const end = function () { if (run && (run.textContent.trim() || run.querySelector(':not(br)'))) out.push(run.outerHTML); run = null; };
                el.childNodes.forEach(function (n) {
                    if (n.nodeType === 1 && BLOCK.test(n.tagName)) { end(); push(n, depth + 1); return; }
                    if (!run) run = doc.createElement('div');
                    if (!run.className && el.className) run.className = el.className;
                    run.appendChild(n.cloneNode(true));
                });
                end();
            };
            const stampBlockId = function (frag, id) {
                if (!id || !frag) return frag;
                const safe = String(id).replace(/"/g, '&quot;');
                const existing = frag.match(/\bdata-tz-ids="([^"]*)"/);
                if (existing) {
                    if (existing[1].split(/\s+/).indexOf(safe) >= 0) return frag;
                    return frag.replace(/\bdata-tz-ids="([^"]*)"/, 'data-tz-ids="' + existing[1] + ' ' + safe + '"');
                }
                const gt = frag.indexOf('>');
                if (gt <= 0) return frag;
                const pos = frag.charCodeAt(gt - 1) === 47 ? gt - 1 : gt;
                return frag.slice(0, pos) + ' data-tz-ids="' + safe + '"' + frag.slice(pos);
            };
            const push = function (el, depth) {
                const kids = el.children;
                // Descend through pure wrappers. Depth is capped because a book that nests
                // containers deeply would otherwise be split down to individual spans.
                //
                // Also descend a single wrapper (Calibre often wraps a whole chapter in one
                // DIV with one child DIV) and oversized containers with a few children —
                // one enormous block defeats pagination and page windowing.
                const unwrap = function (fn) {
                    const start = out.length;
                    fn();
                    if (el.id && out.length > start) out[start] = stampBlockId(out[start], el.id);
                };
                const tagOk = WRAP.test(el.tagName);
                if (depth < 4 && tagOk && kids.length === 1 && WRAP.test(kids[0].tagName)) {
                    unwrap(function () { parts(el, depth); });
                    return;
                }
                if (depth < 3 && tagOk && kids.length > 3) {
                    unwrap(function () { parts(el, depth); });
                    return;
                }
                // The text length only decides this last case, so it is measured only here.
                // It used to be read for every element visited -- a full walk and a string
                // for each of an omnibus's 45,000 paragraphs, used for none of them.
                if (depth < 3 && tagOk && kids.length >= 2 && (el.textContent || '').length > 8000) {
                    unwrap(function () { parts(el, depth); });
                    return;
                }
                const frag = el.outerHTML;
                if (frag && frag.trim()) out.push(frag);
            };
            push(body, 0);
            return out;
        }

        /** A TOC href reduced to something comparable: no fragment, no ./, decoded. */
        function bookNormalizeHref(href) {
            let h = String(href == null ? '' : href).split('#')[0].replace(/^\.\//, '');
            h = tzDecodeUrl(h);
            return h;
        }

        /**
         * Does this block put anything on the page?
         *
         * A picture counts; so does any text. `&nbsp;` and friends do not -- a spacer
         * paragraph is exactly what a publisher uses to push content down a page it is
         * already laying out separately, and it is the thing a forced break cannot hang on.
         */
        function bookBlockHasInk(b) {
            const raw = String((b && b.raw != null) ? b.raw : (b || ''));
            if (/<(img|svg|image|table|hr)\b/i.test(raw)) return true;
            return !!raw.replace(/<[^>]*>/g, ' ')
                .replace(/&nbsp;|&#160;|&#xa0;/gi, ' ')
                .replace(/\s+/g, ' ')
                .trim();
        }

        /**
         * Blocks for a whole book, and where each spine document starts.
         *
         * The start map is what turns a table of contents into something navigable: a TOC
         * entry names a document, and the reader needs a block index to scroll to.
         */

        function bookBlocksFromDocs(docs) {
            const blocks = [];
            const docStart = {};
            const starts = [];
            // A block's images are relative to the document it came from, not to the book
            // root, so each block has to remember its own directory. Xeelee's cover lives in
            // OEBPS/Text/cover_page.xhtml and points at ../Images/cover.jpeg; resolving that
            // against one shared base lands a level too high and the image 404s. Matter is
            // flat at the root, which is the only reason a shared base ever appeared to work.
            const dirs = [], files = [];
            for (let i = 0; i < (docs ? docs.length : 0); i++) {
                const href = String(docs[i].href || '').replace(/\\/g, '/');
                const dir = href.indexOf('/') >= 0 ? href.slice(0, href.lastIndexOf('/') + 1) : '';
                const bs = bookBlocksFromHtml(docs[i].html);
                for (let j = 0; j < bs.length; j++) { dirs.push(dir); files.push(i); }
                // A spine document is a chapter, and a chapter starts a page. Without this
                // a book runs continuously and a chapter heading turns up halfway down a
                // column, which no printed book does and no reader expects.
                //
                // Anchored on the first block that renders something, not simply the first.
                // Xeelee's stories each begin with a blank spacer -- part0451.xhtml is four
                // blocks and the first is empty -- so the boundary landed on a block with
                // nothing in it, the forced break before it did not fire, and FORMIDABLE
                // CARESS, THE TIME PIT and THE LOWLAND EXPEDITION all ran on mid-column with
                // a dozen paragraphs of the previous story above them. The document boundary
                // was never wrong; it was attached to something that cannot carry a break.
                //
                // The table of contents and the book's own internal links resolve through
                // docStart, so it takes the same anchor. It used to record the raw first
                // block, which was the same thing while the boundary was there too -- and
                // stopped being the same thing the moment the boundary moved. Leaving them
                // apart would have sent every outline entry and every in-book link to a
                // spacer sitting at the tail of the previous page: one page early, every
                // time. One anchor, computed once, used by both.
                let anchor = blocks.length;
                if (bs.length) {
                    let k = 0;
                    while (k < bs.length - 1 && !bookBlockHasInk(bs[k])) k++;
                    anchor = blocks.length + k;
                    starts.push(anchor);
                }
                docStart[bookNormalizeHref(docs[i].href)] = anchor;
                for (let j = 0; j < bs.length; j++) blocks.push(bs[j]);
            }
            return { blocks: blocks, docStart: docStart, docStarts: starts, dirs: dirs, files: files };
        }
        /**
         * When a book's TOC hrefs are useless, match its chapter titles instead.
         *
         * Matter's ncx points all 36 entries at the same document with #filepos fragments
         * that Calibre did not carry over, so every entry resolved to block 1 and the
         * outline could only ever jump to the front of the book. Its chapters are perfectly
         * good <h2>1. Factory</h2> headings; the titles in the ncx match them exactly.
         *
         * Only used when the href resolution has visibly collapsed, so books whose hrefs are
         * sound -- Xeelee resolves 441 entries to 441 distinct blocks -- are untouched.
         */
        function bookHeadingIndex(blocks) {
            const map = {};
            for (let i = 0; i < blocks.length; i++) {
                const m = String(blocks[i] || '').match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
                if (!m) continue;
                const key = htmlFragmentToText(m[1]).toLowerCase();
                if (key && !Object.prototype.hasOwnProperty.call(map, key)) map[key] = i;
            }
            return map;
        }

        function bookRepairTocByTitle(toc, blocks, docStarts) {
            if (!toc || toc.length < 3) return toc;
            const distinct = {};
            for (let i = 0; i < toc.length; i++) distinct[toc[i].blockIndex] = 1;
            // Sound hrefs give roughly one target per entry. Anything under half is a
            // collapse, not a book with a few duplicate destinations.
            if (Object.keys(distinct).length * 2 >= toc.length) return toc;

            const headings = bookHeadingIndex(blocks);
            let repaired = 0;
            const byTitle = [];
            for (let i = 0; i < toc.length; i++) {
                const key = String(toc[i].title || '').replace(/\s+/g, ' ').trim().toLowerCase();
                if (Object.prototype.hasOwnProperty.call(headings, key)) {
                    toc[i].blockIndex = headings[key];
                    byTitle[i] = true;
                    repaired++;
                }
            }
            // Second pass: a table of contents is in order, and that is information.
            //
            // Title matching gets the chapters, because a chapter has its title printed at
            // the top of it. It cannot get "Title Page", "Copyright Page", "Dedication" or
            // "About the Author" -- labels a converter invented for sections that carry no
            // such heading -- so those entries stayed on the block the collapse left them on
            // and every one of them opened the table of contents itself. Measured on Matter:
            // 36 entries sharing 28 targets, with five landing on "Table of Contents".
            //
            // Anything that did not move is therefore placed on the next spine boundary after
            // the entry before it. That uses two facts the book really does provide -- the
            // documents, and the order of the list -- instead of an anchor it does not:
            // Matter's TOC points at filepos3742 and friends, and the file contains only
            // calibre_pb_0..68. Those anchors do not exist and no amount of care will resolve
            // them; the order of the list is the only thing left that is true.
            let ordered = 0;
            if (docStarts && docStarts.length) {
                const starts = docStarts.slice().sort(function (a, b) { return a - b; });
                // Trusted only where the title matched. An entry the title pass could not
                // place is still sitting on the collapse, and a collapsed value happens to
                // be a perfectly ordinary number -- the first entry's was block 1, greater
                // than nothing before it, so a monotonicity test accepted it and shifted
                // every placement after it by one. "About the Author" kept pointing at the
                // table of contents while the author's biography went to "Title Page".
                // Seeded at the file the collapsed hrefs pointed into, not at the start of
                // the book. The href is not useless -- its fragment is dead, but its file
                // still says "at or after here", and the documents before it (a cover, the
                // contents page itself) have no entry pointing at them. Walking from zero
                // handed those to the first entries and pushed everything down by two.
                let prev = -1, si = 0;
                for (const k of Object.keys(distinct)) {
                    const v = +k;
                    if (v >= 0 && (prev < 0 || v < prev)) prev = v;
                }
                prev = prev < 0 ? -1 : prev;
                for (let i = 0; i < toc.length; i++) {
                    if (byTitle[i] && toc[i].blockIndex > prev) { prev = toc[i].blockIndex; continue; }
                    while (si < starts.length && starts[si] <= prev) si++;
                    if (si >= starts.length) break;
                    toc[i].blockIndex = starts[si];
                    prev = starts[si];
                    ordered++;
                }
            }

            window.showDebugTelemetry('book toc: hrefs collapsed to ' +
                Object.keys(distinct).length + ' targets for ' + toc.length +
                ' entries; matched ' + repaired + ' by title, placed ' + ordered + ' by order');
            return toc;
        }


        /**
         * Resolve a table of contents onto block indices.
         *
         * Entries arrive as { title, level, href }. hrefs in a nav document are relative to
         * that document, which is not always the OPF directory, so a plain lookup misses and
         * the fallback compares filenames. A book whose TOC silently resolves to nothing
         * looks exactly like a book with no TOC at all, which is why this is worth being
         * careful about rather than clever.
         */
        /**
         * Some converters leave a chapter's label as the URL of the file they converted
         * (Children of Dune: "file:///F|/rah/Herbert,%20Frank/Dune%203%20-%20Children%20Of%20Dune.txt",
         * shown in the Outline, the page footer and the status bar). Such a label reads as its
         * file name, decoded, without the extension: "Dune 3 - Children Of Dune". Any other
         * label is the book's own word and is kept as it is. Here and not in the host, so books
         * whose payload is already cached are read the same way.
         */
        function bookReadableTocTitle(title) {
            const t = String(title == null ? '' : title).trim();
            if (!/^(?:file|https?):\/|^[A-Za-z]:[\\/]/i.test(t)) return title;
            let name = t.split(/[?#]/)[0];
            name = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'), name.lastIndexOf('|')) + 1);
            name = tzDecodeUrl(name);
            name = name.replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
            return name || title;
        }

        function bookTocToBlockIndices(toc, docStart) {
            const out = [];
            if (!toc || !toc.length || !docStart) return out;
            const keys = Object.keys(docStart);
            for (let i = 0; i < toc.length; i++) {
                const e = toc[i];
                if (!e || !e.title) continue;
                const want = bookNormalizeHref(e.href);
                let idx = Object.prototype.hasOwnProperty.call(docStart, want)
                    ? docStart[want] : -1;
                if (idx < 0) {
                    const bare = want.slice(want.lastIndexOf('/') + 1);
                    for (let k = 0; k < keys.length; k++) {
                        if (keys[k] === bare || keys[k].endsWith('/' + bare)) {
                            idx = docStart[keys[k]];
                            break;
                        }
                    }
                }
                if (idx < 0) continue;
                out.push({
                    title: bookReadableTocTitle(String(e.title).replace(/\s+/g, ' ').trim()),
                    level: Math.max(1, Math.min(6, (e.level | 0) || 1)),
                    blockIndex: idx,                    // its file: where a chapter, and its page, starts
                    file: idx,                          // the same, whatever bookRepairTocByTitle makes of blockIndex
                    id: tzDecodeUrl(String(e.href || '').split('#')[1] || '')      // and the place in it, for the outline
                });
            }
            return out;
        }

        /**
         * The book's sections as a reader names them (Ed, 2026-10-01): chapters, and front and
         * back matter by their own names. Book-agnostic by design -- it reads structure and the
         * book's own words, never a list of section names:
         *
         *  1. Boundaries are structural: every file start and every contents entry starts a
         *     unit, and every unit starts a page. A file with no entry of its own continues the
         *     unit before it (a long chapter split across files), unless that unit is a divider
         *     -- a part's title page -- whose chapters the contents does not list (Dune: "Book
         *     One - DUNE" and then one file per chapter).
         *  2. A unit's name is the book's own: its contents entry, else its first heading, else
         *     the book's landmark for it, else what contains it. An image with no words is the
         *     cover.
         *  3. Chapters come from the book's own numbering where it numbers them ("Chapter 56",
         *     "16. Seed Drill", "XXXIII", "Chapter Twenty-four") -- the label uses that number
         *     and everything unnumbered is named, not counted (Prologue, Epilogue, "The
         *     Expeditionary"). A book that does not number its chapters has them counted in
         *     order: the files under its parts if it has them, else the units holding the body
         *     of the text, between its front and back matter.
         *  4. An omnibus is read as several books: each top-level contents entry with entries
         *     under it numbers its own chapters.
         *  5. A unit too long to lay out at once is split into sections.
         *
         * Returns [{ start, end, label, title }] covering every block, in order.
         */
        const BOOK_LANDMARK_NAMES = {
            'cover': 'Cover', 'title-page': 'Title Page', 'titlepage': 'Title Page', 'copyright-page': 'Copyright',
            'toc': 'Contents', 'dedication': 'Dedication', 'acknowledgements': 'Acknowledgements',
            'foreword': 'Foreword', 'preface': 'Preface', 'prologue': 'Prologue', 'epilogue': 'Epilogue',
            'afterword': 'Afterword', 'appendix': 'Appendix', 'glossary': 'Glossary', 'index': 'Index',
            'bibliography': 'Bibliography', 'colophon': 'Colophon', 'imprint': 'Imprint', 'loi': 'Illustrations',
            'epigraph': 'Epigraph', 'notes': 'Notes', 'endnotes': 'Notes'
        };
        const BOOK_BODY_MARKS = { 'bodymatter': 1, 'chapter': 1, 'text': 1, 'start': 1 };
        const BOOK_UNIT_MAX_BLOCKS = 1600;
        const BOOK_DIVIDER_WORDS = 150;

        /** The number a chapter title carries, or 0: "Chapter 56", "16. Seed Drill", "XXXIII". */
        const BOOK_NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
            eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
            nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
        function parseChapterNumber(raw) {
            const word = raw ? String(raw).replace(/[.:\-–—]+$/, '') : '';
            if (!word) return 0;
            if (/^[0-9]+$/.test(word)) return +word;
            if (/^[ivxlcdm]+$/i.test(word)) {
                const v = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
                const s = word.toLowerCase();
                let n = 0;
                for (let i = 0; i < s.length; i++) {
                    const a = v[s[i]], b = i + 1 < s.length ? v[s[i + 1]] : 0;
                    n += a < b ? -a : a;
                }
                return n > 0 && n < 400 ? n : 0;
            }
            let n = 0;
            for (const part of word.toLowerCase().split(/[\s-]+/)) {
                if (!BOOK_NUMBER_WORDS[part]) return 0;
                n += BOOK_NUMBER_WORDS[part];
            }
            return n;
        }
        function bookTitleNumber(title) {
            const t = String(title || '').trim();
            const m = t.match(/^(?:chapter|ch\.)\s+([^\s:.\-–—]+(?:[\s-][^\s:.\-–—]+)?)/i);
            const raw = m ? m[1] : (t.match(/^([0-9]+|[ivxlcdm]+)(?=$|[\s.:\-–—])/i) || [])[1];
            return parseChapterNumber(raw);
        }

        function formatChapterUnitLabel(numStr, rawTitle) {
            const t = (rawTitle || '').trim();
            if (!t) return numStr;
            const m = t.match(/^(?:chapter|ch\.)\s+([^\s:.\-–—•]+(?:[\s-]+[^\s:.\-–—•]+)?)([\s:.\-–—•]*)(.*)$/i)
                || t.match(/^(\d+)([\s:.\-–—•]*)(.*)$/);
            let sep = '';
            let clean = t;
            if (m && parseChapterNumber(m[1]) > 0) {
                sep = m[2] || '';
                clean = (m[3] || '').trim();
            }
            if (!clean || clean.toLowerCase() === 'chapter') return numStr;
            return numStr + (sep.indexOf(':') >= 0 ? ': ' : ' • ') + clean;
        }

        function bookBuildUnits(toc, blocks, landmarks, docStart, docStarts) {
            const n = blocks ? blocks.length : 0;
            if (!n) return [];
            const textOf = function (i) { return String(blocks[i] || '').replace(/<[^>]*>/g, ' '); };
            const wordsIn = function (a, b, cap) {
                let w = 0;
                for (let i = a; i < b && w < cap; i++) { const t = textOf(i).match(/\S+/g); if (t) w += t.length; }
                return w;
            };
            const rawLen = function (a, b) { let s = 0; for (let i = a; i < b; i++) s += String(blocks[i] || '').length; return s; };
            const headingIn = function (a, b) {
                for (let i = a; i < Math.min(b, a + 6); i++) {
                    const m = String(blocks[i] || '').match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
                    if (m) { const t = htmlFragmentToText(m[1]).replace(/\s+/g, ' ').trim(); if (t) return t; }
                }
                return '';
            };
            const imageOnly = function (a, b) {
                return wordsIn(a, b, 5) < 5 && /<(img|image|svg)\b/i.test(blocks.slice(a, Math.min(b, a + 4)).join(''));
            };

            // The book's landmarks, by block.
            const markAt = {};
            const keys = docStart ? Object.keys(docStart) : [];
            for (let i = 0; i < (landmarks ? landmarks.length : 0); i++) {
                const lm = landmarks[i];
                if (!lm || !lm.type || !lm.href) continue;
                const want = bookNormalizeHref(lm.href);
                let bi = Object.prototype.hasOwnProperty.call(docStart, want) ? docStart[want] : -1;
                if (bi < 0) {
                    const bare = want.slice(want.lastIndexOf('/') + 1);
                    for (let k = 0; k < keys.length; k++) if (keys[k] === bare || keys[k].endsWith('/' + bare)) { bi = docStart[keys[k]]; break; }
                }
                if (bi >= 0 && !markAt[bi]) markAt[bi] = String(lm.type).toLowerCase();
            }

            // Contents entries with their nesting: parent, and whether entries sit under them.
            const entries = [];
            const stack = [];
            for (let i = 0; i < (toc ? toc.length : 0); i++) {
                const e = toc[i];
                if (!e || !(e.blockIndex >= 0) || e.blockIndex >= n) continue;
                const lv = Math.max(1, e.level | 0 || 1);
                while (stack.length && stack[stack.length - 1].level >= lv) stack.pop();
                const parent = stack.length ? stack[stack.length - 1] : null;
                if (parent) parent.hasChildren = true;
                const it = { title: String(e.title || '').replace(/\s+/g, ' ').trim(), level: lv, start: e.blockIndex,
                    parent: parent, hasChildren: false };
                entries.push(it);
                stack.push(it);
            }
            // The entry naming each block: where several land on one block, the deepest.
            const entryAt = {};
            for (const it of entries) entryAt[it.start] = it;
            // The book each entry belongs to: its top-level ancestor, when the contents is an
            // omnibus (top-level entries holding others); otherwise one book.
            const omnibus = entries.some(function (it) { return it.level === 1 && it.hasChildren; })
                && entries.filter(function (it) { return it.level === 1 && it.hasChildren; }).length > 1;
            const bookOf = function (it) {
                if (!omnibus || !it) return null;
                let p = it;
                while (p.parent) p = p.parent;
                return p.hasChildren ? p : null;
            };

            // 1. Boundaries: every contents entry and every file start.
            const starts = {};
            starts[0] = 1;
            for (const it of entries) starts[it.start] = 1;
            for (const s of (docStarts || [])) if (s >= 0 && s < n) starts[s] = 1;
            const cuts = Object.keys(starts).map(Number).sort(function (a, b) { return a - b; });
            const units = [];
            let current = null;      // the contents entry the unit is under
            const partEntries = new Set();   // entries whose own first unit is a divider
            for (let k = 0; k < cuts.length; k++) {
                const a = cuts[k], b = k + 1 < cuts.length ? cuts[k + 1] : n;
                const own = entryAt[a] || null;
                if (own) current = own;
                const heading = own ? '' : headingIn(a, b);
                const prev = units[units.length - 1];
                // A file with no entry and no heading continues the unit before it -- unless that
                // unit is a divider, in which case it is one of the divider's unlisted chapters.
                if (own && b - a < 400 && wordsIn(a, b, BOOK_DIVIDER_WORDS) < BOOK_DIVIDER_WORDS && !entryAt[b]) partEntries.add(own);
                if (!own && !heading && !markAt[a] && prev && prev.entry && prev.entry === current && !partEntries.has(current)) {
                    prev.end = b;
                    continue;
                }
                const u = { start: a, end: b, entry: current, own: !!own, named: !!heading, title: own ? own.title : heading,
                    mark: markAt[a] || '', divider: false, derived: !own && !!current };
                if (!u.title && u.mark && BOOK_LANDMARK_NAMES[u.mark]) u.title = BOOK_LANDMARK_NAMES[u.mark];
                if (!current && !u.title) u.title = (!units.length && imageOnly(a, b)) ? 'Cover' : 'Front Matter';
                units.push(u);
            }
            for (const u of units) {
                const len = rawLen(u.start, u.end);
                u.size = len;
                u.divider = len < 6000 && wordsIn(u.start, u.end, BOOK_DIVIDER_WORDS) < BOOK_DIVIDER_WORDS;
                u.number = u.own ? bookTitleNumber(u.title) : 0;
                u.book = bookOf(u.entry);
            }

            // 3. Chapters, per book.
            const books = [];
            for (const u of units) if (books.indexOf(u.book) < 0) books.push(u.book);
            // Which book a unit's text belongs to, for its text size (normaliseBookTextSize).
            for (const u of units) u.bookId = u.book ? books.indexOf(u.book) + 1 : 0;
            for (const bk of books) {
                const mine = units.filter(function (u) { return u.book === bk; });
                const numbered = mine.filter(function (u) { return u.number > 0 && !u.divider; });
                let chapters, numberOf;
                if (numbered.length >= 3) {
                    chapters = numbered;
                    numberOf = function (u) { return u.number; };
                } else {
                    // The files under a part whose chapters are not listed, if the book has them.
                    const derived = mine.filter(function (u) { return u.derived && !u.divider; });
                    if (derived.length >= 3) {
                        chapters = derived;
                    } else {
                        // Otherwise the body: from the first to the last unit holding a real share
                        // of the text, or the book's own bodymatter mark where it has one.
                        const sizes = mine.map(function (u) { return u.size; }).sort(function (x, y) { return x - y; });
                        const median = sizes.length ? sizes[sizes.length >> 1] : 0;
                        const big = function (u) { return !u.divider && u.size >= median * 0.5; };
                        let first = mine.findIndex(function (u) { return BOOK_BODY_MARKS[u.mark]; });
                        if (first < 0) first = mine.findIndex(big);
                        let last = -1;
                        for (let i = mine.length - 1; i >= 0; i--) if (big(mine[i])) { last = i; break; }
                        chapters = (first >= 0 && last >= first)
                            ? mine.slice(first, last + 1).filter(function (u) { return !u.divider && !(u.mark && !BOOK_BODY_MARKS[u.mark]); })
                            : [];
                    }
                    const order = new Map();
                    chapters.forEach(function (u, i) { order.set(u, i + 1); });
                    numberOf = function (u) { return order.get(u); };
                }
                const total = chapters.reduce(function (m, u) { return Math.max(m, numberOf(u)); }, 0);
                for (const u of mine) {
                    if (chapters.indexOf(u) >= 0) {
                        const numStr = 'Chapter ' + numberOf(u) + ' of ' + total;
                        u.label = formatChapterUnitLabel(numStr, u.title);
                        u.isChapter = true;
                    }
                }
            }
            // 2. Everything else by its own name, or by what contains it.
            for (let i = 0; i < units.length; i++) {
                const u = units[i];
                if (u.label) continue;
                let name = u.title;
                if (!name && u.entry) name = u.entry.title;
                if (!name) name = 'Untitled';
                u.label = name;
                if (!u.title) u.title = name;
            }

            // In an omnibus, which book you are in comes first: "Ring • Chapter 1 of 35" (Ed,
            // 2026-10-01: a chapter number alone loses you among twelve novels). The book's own
            // title page is just its name.
            if (omnibus) {
                for (const u of units) {
                    if (!u.book || !u.book.title || u.label === u.book.title) continue;
                    u.label = u.book.title + ' • ' + u.label;
                }
            }

            // 5. Too long to lay out at once: sections of up to 800 blocks.
            const out = [];
            for (const u of units) {
                const len = u.end - u.start;
                // The name the status bar shows: the unit's own (its entry or heading), else the
                // entry it sits under (each of Dune's chapter files shows "Book One - DUNE").
                const title = (u.own || u.named || !u.entry) ? u.title : u.entry.title;
                if (len <= BOOK_UNIT_MAX_BLOCKS) { out.push({ start: u.start, end: u.end, label: u.label, title: title, isChapter: !!u.isChapter, bookId: u.bookId | 0 }); continue; }
                const m = Math.ceil(len / 800);
                for (let s = 0; s < m; s++) {
                    const a = u.start + Math.floor(len * s / m), b = u.start + Math.floor(len * (s + 1) / m);
                    out.push({ start: a, end: b, label: u.label + ' • Section ' + (s + 1) + ' of ' + m, title: title, isChapter: !!u.isChapter, bookId: u.bookId | 0 });
                }
            }
            return out;
        }

        /**
         * Where each range laid out together starts: whole units, packed up to 800 blocks, so
         * a chapter is never split across two ranges (a unit over 800 is a range of its own).
         */
        function bookRangeStarts(units, n) {
            if (!units || !units.length) return null;
            const starts = [0];
            let rangeStart = 0;
            for (let i = 0; i < units.length; i++) {
                const u = units[i];
                if (u.start > rangeStart && u.end - rangeStart > 800) {
                    starts.push(u.start);
                    rangeStart = u.start;
                }
            }
            return starts;
        }

        /** Words before each block of the open book (buildBookTextInIdle), or null until counted. */
        let _bookWordPrefix = null;
        function bookWordPrefix() {
            const w = _bookWordPrefix;
            return (w && w.blocks === DocumentModel.blocks) ? w.prefix : null;
        }
        /** How far through the book a block is, 0..1: by words once counted, by blocks until then. */
        function bookProgressOfBlock(bi) {
            const n = DocumentModel.blocks ? DocumentModel.blocks.length : 0;
            if (!n) return 0;
            const p = bookWordPrefix();
            const i = Math.max(0, Math.min(n, bi | 0));
            if (p && p[n] > 0) return p[i] / p[n];
            return i / n;
        }
        /** The block at a fraction of the way through the book. */
        function bookBlockAtProgress(f) {
            const n = DocumentModel.blocks ? DocumentModel.blocks.length : 0;
            if (!n) return 0;
            const p = bookWordPrefix();
            const x = Math.max(0, Math.min(1, f));
            // The start is the first block, cover and all: by words alone 0% is the last block
            // before the first word, one block in on a book whose cover has none (Xeelee).
            if (x <= 0) return 0;
            if (!p || !(p[n] > 0)) return Math.min(n - 1, Math.floor(x * n));
            const want = x * p[n];
            let lo = 0, hi = n - 1;
            while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (p[mid] <= want) lo = mid; else hi = mid - 1; }
            return lo;
        }

        /** The unit holding a block, or null. */
        function bookUnitOfBlock(bi) {
            const u = _bookUnits;
            if (!u || !u.length) return null;
            let lo = 0, hi = u.length - 1;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (u[mid].start <= bi) lo = mid; else hi = mid - 1;
            }
            return u[lo];
        }

        /**
         * The book's own stylesheets, scoped to the editor.
         *
         * This is what makes carrying HTML worth the trouble: small caps, drop caps, poetry
         * indentation and epigraph alignment are the book's CSS doing its job, and the
         * browser resolves them. Both regex converters spend real effort recovering a
         * fraction of this by hand and still lose most of it.
         *
         * Scoped so a book cannot restyle the application around it, and replaced whole on
         * each load so one book's rules never leak into the next.
         */
        /**
         * Make the reader's chosen size the size the book's body text renders at.
         *
         * A publisher's stylesheet sizes text against a device default it cannot see:
         * Xeelee asks for 0.88 of base for every paragraph, so it came out at 12.32px
         * while the theme said 14 and Matter, which asks for 1em, sat at 14. Two books
         * open side by side in different sizes, and neither is the one that was chosen.
         *
         * The book keeps its own proportions -- a heading it wants at 1.5 stays half again
         * as large as its body -- and only the base moves. Measured rather than parsed,
         * because which selector carries body text is a question about a specific book and
         * not one a stylesheet answers: the most common size among the long paragraphs on
         * screen is the body, whatever it is called.
         *
         * Expressed as a multiple of --fs rather than a fixed pixel size, so changing the
         * theme's font size still moves the book.
         */
        // 1 once a book's text size has been set (normaliseBookTextSize), 0 otherwise.
        let _bookTextScaleK = 0;
        // The publisher's stylesheets as delivered. Their declared sizes are no longer divided
        // (_bookEmDivisor stays 1): the container is scaled instead, see normaliseBookTextSize.
        let _bookCssTexts = [];
        // Each stylesheet's folder relative to the OPF (EpubReader cssDirs), because a url()
        // in CSS is relative to the stylesheet: "Styles/" for OEBPS/Styles/x.css.
        let _bookCssDirs = [];
        let _bookEmDivisor = 1;

        /**
         * The book's body text at the reader's size: one factor per book, measured once and
         * then held, applied to each paragraph box (2026-10-01).
         *
         * A publisher sizes against a device default it cannot see -- Xeelee 0.88em, Matter
         * 1.33333em -- so the body has to be brought to the reader's size. This used to divide
         * every em and % font-size in the book's CSS by a divisor and re-measure whenever a range
         * mounted. Two things made that unstable: a nested size is divided once per level (a
         * 1.33em span in a 1.33em div divided twice), so no divisor is right and each
         * re-measurement lands somewhere new; and each correction re-laid the page out after it
         * was on screen. Dune went 1.13 -> 1.42 -> 1.60 in its first second (a key press then was
         * lost), to 1.80 after a jump mid-book (the view moved after landing), and to 2.03 on
         * coming back -- the same contents page smaller than before (Ed, 2026-10-01). It also
         * aimed at the theme's --fs, not the reader's chosen size, so Matter's body came out at
         * 16px beside Dune's 18px.
         *
         * Now each paragraph box (.block) carries a font-size in em of the editor, so every
         * em-relative size inside it moves by the same factor -- linear, the publisher's
         * proportions kept exactly, one measurement enough. The factor is the reader's size over
         * the book's body size with no factor in force, from chapter text (front matter carries
         * other classes), and it does not depend on the reader's size, so it is never taken
         * again. An omnibus is several books from different sources, each with its own factor
         * (Xeelee's later novels set their body smaller than Raft does). It needs computed
         * styles, not layout, so mountPageChunk applies it before laying a range out.
         */
        let _bookTextKs = {};   // book id (bookId on the units) -> held factor
        let _bookTextProvisional = {};   // book id -> factor from non-chapter text, until held

        /** beforeLayout: the caller lays the range out next, so no relayout here (mountPageChunk). */
        function normaliseBookTextSize(beforeLayout) {
            if (!editor) return;
            if (DocumentModel.kind !== 'epub') {
                editor.style.fontSize = '';
                _bookTextScaleK = 0;
                return;
            }
            if (editor.style.fontSize !== 'var(--fs, 16px)') editor.style.fontSize = 'var(--fs, 16px)';
            _bookTextScaleK = 1;
            const readerPx = parseFloat(getComputedStyle(editor).fontSize) || 16;
            const blocks = editor.querySelectorAll('.block');
            const unitOf = function (el) {
                const bi = DocumentModel.modelIndexOfEl ? DocumentModel.modelIndexOfEl(el) : -1;
                return (bi >= 0) ? bookUnitOfBlock(bi) : null;
            };
            // Group what is mounted by book; measure any book not yet known, unscaled.
            const groups = new Map();
            for (let i = 0; i < blocks.length; i++) {
                const u = unitOf(blocks[i]);
                const id = u ? (u.bookId | 0) : 0;
                if (!groups.has(id)) groups.set(id, []);
                groups.get(id).push({ el: blocks[i], chapter: !!(u && u.isChapter) });
            }
            const provisional = _bookTextProvisional;
            groups.forEach(function (list, id) {
                if (_bookTextKs[id] > 0) return;
                // Measured once already without chapter text, and still none mounted: keep that
                // answer. Measuring means clearing the boxes' sizes, and doing it on every call
                // re-laid the page out after each turn (the omnibus's own front matter has no
                // chapters), which re-anchored the view behind a key press.
                if (provisional[id] > 0 && !list.some(function (item) { return item.chapter; })) return;
                const measure = function (chaptersOnly) {
                    const counts = new Map();
                    let chars = 0;
                    for (const item of list) {
                        if (chaptersOnly && !item.chapter) continue;
                        if (item.el.style.fontSize) item.el.style.fontSize = '';
                        // The element that owns each run of text, weighted by its characters:
                        // what the eye judges is the bulk of the text, not a drop cap.
                        const walker = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT, null);
                        let node;
                        while ((node = walker.nextNode())) {
                            const s = (node.nodeValue || '').trim();
                            if (s.length < 20 || !node.parentElement) continue;
                            const fs = Math.round(parseFloat(getComputedStyle(node.parentElement).fontSize) * 100) / 100;
                            if (!fs || fs < 6) continue;
                            counts.set(fs, (counts.get(fs) || 0) + s.length);
                            chars += s.length;
                        }
                        if (chars >= 20000) break;
                    }
                    let dominant = 0, best = 0;
                    counts.forEach(function (n, fs) { if (n > best) { best = n; dominant = fs; } });
                    return { dominant: dominant, chars: chars };
                };
                // Chapter text where enough of it is mounted, and only then held; otherwise the
                // best this range offers, taken again when the book's chapters mount.
                let s = measure(true);
                const held = s.chars >= 2000 && s.dominant > 0;
                if (!held) s = measure(false);
                let k = s.dominant > 0 ? readerPx / s.dominant : 1;
                if (!isFinite(k) || k < 0.4 || k > 2.5) k = 1;
                if (Math.abs(k - 1) < 0.02) k = 1;
                if (held) _bookTextKs[id] = k; else provisional[id] = k;
                window.showDebugTelemetry('book text: book ' + id + ' body at ' + s.dominant + 'px against ' +
                    readerPx + 'px, scaled by ' + k.toFixed(4) + (held ? ' (held)' : ' (provisional)'));
            });
            // Every mounted paragraph box at its book's factor.
            let changed = false;
            groups.forEach(function (list, id) {
                const k = _bookTextKs[id] > 0 ? _bookTextKs[id] : (provisional[id] || 1);
                const want = Math.abs(k - 1) < 0.0005 ? '' : (k.toFixed(4) + 'em');
                for (const item of list) {
                    if (item.el.style.fontSize !== want) { item.el.style.fontSize = want; changed = true; }
                }
            });
            if (!changed || beforeLayout) return;
            // If the range was already laid out, lay it out again on the same page.
            if (isPaginatedLayout() && PageGeometry._stride > 0) {
                const page = PageGeometry.localIndex();
                PageGeometry.relayout();
                PageGeometry.go(page);
                updatePageIndicator();
            }
        }

        /**
         * Apply the book's text factors to what is mounted, measuring any book not known yet.
         * Synchronous: computed styles only. Once a book's factor is held this only restyles
         * newly mounted boxes.
         */
        function scheduleNormaliseBookTextSize() {
            if (DocumentModel.kind !== 'epub') return;
            normaliseBookTextSize();
        }

        /**
         * A book is read-only and in pages: that is what it is, not a preference. The page's state
         * and classes for it, and the shell told. Pages is set here, not through
         * syncPaginationClass, which would lay the document out as Markdown first; and the editor
         * is shown before the book is mounted, since a layout measured at width 0 poisons PageChunks.
         */
        function showBookView() {
            setLayout({ mode: 'reader', pages: true });
            editor.classList.add('page-mode', 'reader-mode');
            setEditorEditable(false);
            PageMap.invalidate();
            syncModeSurface();
            postViewState(currentViewState());
        }

        /** Lay the book out around a block: its range, or the whole of a short book. */
        function mountBook(at) {
            const n = DocumentModel.blocks.length;
            DocumentModel.virtEnabled = false;
            unbindVirtScroll();
            if (pageWindowingActive()) {
                PageChunks.ensure(n);
                mountPageChunk(PageChunks.chunkOfBlock(at));
            } else {
                PageChunks.mounted = -1;
                const all = blocksFragment(0, n);
                editor.innerHTML = '';
                editor.appendChild(all);
            }
            currentActiveBlock = lineOnPage(at) || editor.querySelector('.block');
            scheduleNormaliseBookTextSize();
        }

        /**
         * The book on the page laid out again, at a block (columns, a change of view). Never
         * through loadMarkdownContent, which would read its HTML as Markdown.
         */
        function remountBookSurface(at) {
            const n = DocumentModel.blocks.length;
            if (DocumentModel.kind !== 'epub' || !n) return;
            at = Math.max(0, Math.min(at | 0, n - 1));
            showBookView();
            mountBook(at);
            updatePageIndicator();
            goToPageHoldingBlock(at);
        }

        /**
         * Tear down everything a book leaves on the page so a markdown/txt tab is not
         * painted under publisher CSS, Reader locks, or page-mode multicol.
         *
         * Without this, switching from Xeelee/Matter to README left #book-styles active
         * (often black text on a dark theme = "empty" document) and Pages still on
         * (1/35 of a short note). The buffer was fine; the surface was not.
         */
        /**
         * The book's own language, on #editor, so hyphenation can work at all.
         *
         * `hyphens: auto` is silent without one -- not wrong, simply inert -- so a feature
         * that looks switched on does nothing, which is the worst kind of failure to
         * diagnose. The page declares lang="en" for Markdown; a book brings its own.
         *
         * Taken from the spine document's own <html lang> (or xml:lang), which is where a
         * publisher actually puts it, and which DOMParser hands back already normalised.
         * The first document that declares one wins: a book is overwhelmingly one
         * language, and front matter is as likely to carry the declaration as a chapter.
         * Hyphenating French text by English rules breaks words in places no French
         * reader would accept, so a wrong answer here is worse than none -- if no
         * document declares anything, the attribute is left off and the book inherits the
         * page, which is the honest default rather than a guess.
         */
        function applyBookLanguage(docs) {
            if (!editor) return;
            let lang = '';
            for (let i = 0; i < (docs ? docs.length : 0) && !lang; i++) {
                const doc = new DOMParser().parseFromString(
                    String(docs[i].html || ''), 'text/html');
                const root = doc && doc.documentElement;
                if (!root) continue;
                lang = (root.getAttribute('lang')
                    || root.getAttribute('xml:lang') || '').trim();
            }
            if (lang) editor.setAttribute('lang', lang);
            else editor.removeAttribute('lang');
        }

        function clearBookSession() {
            const el = document.getElementById('book-styles');
            if (el) el.textContent = '';
            if (window.tzPrintLayout) window.tzPrintLayout.load(null);
            // Back to the page's own language, or the next Markdown document would be
            // hyphenated by the last book's rules.
            if (editor) editor.removeAttribute('lang');
            if (editor) {
                editor.style.fontSize = '';
                editor.style.height = '';
            }
            _bookTextScaleK = 0; _bookTextKs = {}; _bookTextProvisional = {};
            _bookAssetsBase = '';
            _bookDocIndex = {};
            _bookBlockDirs = [];
            _bookDocStarts = {};
            _bookBlockFile = [];
            _bookUnits = []; _bookUnitStarts = {}; PageChunks.setBounds(null);
            _bookPlateBlocks = null;
            _bookCssTexts = []; _bookCssDirs = []; _bookEmDivisor = 1;
            _bookAnchorIndex = null;
            _bookTitleIndex = null;
            _bookPosLast = -1;
            if (_bookPosTimer) {
                clearTimeout(_bookPosTimer);
                _bookPosTimer = null;
            }
        }

        /**
         * Leave Reader + Pages that a book forced on so a markdown/txt tab can paint.
         * Only call when leaving an epub for a non-book document (not for sticky mode-switch).
         *
         * Does NOT own the destination mode. Host ApplyTabView (per-tab bag) does.
         * Forcing Preview here wiped Source that the host had already requested when a
         * large file finished loading *after* view_set:mode:source (book → Source tab).
         */
        function leaveBookViewForMarkdown() {
            clearBookSession();
            try {
                // Strip book layout always. Drop forced Pages; Preview/Source decide scroll.
                setLayout({ pages: false, columns: 1 });       // two columns are only ever in pages
                if (editor) {
                    editor.classList.remove('page-mode', 'reader-mode');
                    PageGeometry.clear();
                    editor.scrollLeft = 0;
                }
                PageMap.invalidate();
                PageChunks.invalidate();
                currentTwoColPage = 0;

                // Destination mode FIRST, then editability. Calling setEditorEditable while
                // state.mode was still 'reader' left contenteditable=false and re-applied
                // .reader-mode after we stripped it — Preview chrome, dead typing.
                if (state.mode === 'reader') setLayout({ mode: 'wysiwyg' });
                // Markdown/txt: Preview edits; Source uses the textarea; never Reader.
                setEditorEditable(state.mode === 'wysiwyg');

                syncModeSurface();
                updatePageIndicator();
                postViewState(currentViewState());
            } catch (e) {
                window.tzLogException('leaveBookViewForMarkdown', e);
            }
        }

        /**
         * True when a CSS colour value is black, white or a grey -- a publisher assuming a
         * white page rather than choosing a colour. Anything else, including a value that is
         * not a bare colour (a background with an image in it), is false and left alone.
         */
        function bookColourIsNeutral(value) {
            const v = String(value || '').replace(/!\s*important/i, '').trim().toLowerCase();
            if (/^(black|white|gray|grey|silver|gainsboro|whitesmoke|dimgray|dimgrey|darkgray|darkgrey|lightgray|lightgrey|snow|ivory)$/.test(v)) return true;
            let r, g, b;
            let m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v);
            if (m) { r = parseInt(m[1] + m[1], 16); g = parseInt(m[2] + m[2], 16); b = parseInt(m[3] + m[3], 16); }
            else if ((m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(v))) {
                r = parseInt(m[1], 16); g = parseInt(m[2], 16); b = parseInt(m[3], 16);
            } else if ((m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(,[^)]*)?\)$/.exec(v))) {
                r = +m[1]; g = +m[2]; b = +m[3];
            } else return false;
            return Math.max(r, g, b) - Math.min(r, g, b) <= 16;
        }

        /**
         * A book's stylesheets, rewritten through an allowlist before they reach the page.
         *
         * Publisher CSS is data, like publisher HTML (sanitizeBookHtml), and it is treated
         * the same way: what is allowed is named, and everything else is dropped. The
         * first version worked the other way -- apply the stylesheet, then strip each thing
         * a book had already broken -- and every book with an unusual stylesheet was a
         * new bug found by the reader: leading (Xeelee), black ink (Hilldiggers), page
         * breaks that emptied pages (Xeelee again, a day to bisect), rem sizes, and body
         * margins that pushed Zones of Thought's right column off the window. A blocklist
         * can only ever be one book behind.
         *
         * The browser parses the CSS (a constructed stylesheet), not a regex. The regex
         * version never scoped rules inside @media, so those reached the application
         * itself, and it rewrote any selector starting with body -- `body p` included --
         * to the page element, so a paragraph rule landed on the page.
         *
         * Who owns what:
         *   the page (#editor: a book's html, body and :root rules)
         *       text properties only, and never size or place: the reader's View > Margins,
         *       the theme's paper and PageGeometry own the page box;
         *   everything inside the book
         *       text properties, plus the bounded box properties a book legitimately uses
         *       -- indents, paragraph spacing, borders, image sizes -- none of which can
         *       take an element out of its column;
         *   the app's own blocks (.block, one per top-level element)
         *       nothing: a publisher `div` rule used to restyle the app's paragraph boxes,
         *       so every selector's subject is kept off .block.
         * Leading, justification and hyphenation are the reader's (View), and the ink and
         * paper are the theme's, so those are dropped or rewritten here as before.
         *
         * emDivisor: how the reader's text size is honoured without touching the box the
         * text sits in. A publisher sizes against a device default it cannot see -- Xeelee
         * 0.88em, Matter 1.33333em -- so declared relative sizes are divided through,
         * which keeps #editor at exactly --fs and the publisher's proportions intact.
         */
        const BOOK_TEXT_PROPS = new Set([
            'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch',
            'font-variant', 'font-variant-caps', 'font-variant-ligatures', 'font-variant-numeric',
            'font-variant-east-asian', 'font-variant-position', 'font-variant-alternates',
            'font-feature-settings', 'font-variation-settings', 'font-kerning',
            'font-optical-sizing', 'font-size-adjust', 'font-variant-emoji', 'font-synthesis-weight',
            'font-synthesis-style', 'font-synthesis-small-caps',
            'color', 'text-align', 'text-align-last', 'text-indent', 'text-transform',
            'text-decoration-line', 'text-decoration-style', 'text-decoration-color',
            'text-decoration-thickness', 'text-decoration-skip-ink', 'text-underline-position',
            'text-underline-offset', 'text-emphasis-style', 'text-emphasis-color',
            'text-emphasis-position', 'text-shadow', 'letter-spacing', 'word-spacing',
            'white-space', 'white-space-collapse', 'text-wrap-mode', 'word-break',
            'overflow-wrap', 'tab-size', 'vertical-align', 'direction', 'unicode-bidi',
            'quotes', 'orphans', 'widows'
        ]);
        // On the page element: inherited typography only. No vertical-align, no box.
        const BOOK_PAGE_PROPS = new Set([
            'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch',
            'font-variant', 'font-variant-caps', 'font-variant-ligatures', 'font-variant-numeric',
            'font-feature-settings', 'font-variation-settings', 'font-kerning',
            'color', 'text-align', 'text-indent', 'text-transform', 'letter-spacing',
            'word-spacing', 'direction', 'quotes', 'orphans', 'widows'
        ]);
        const BOOK_BOX_PROPS = new Set([
            'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
            'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
            'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
            'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
            'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
            'border-top-left-radius', 'border-top-right-radius',
            'border-bottom-left-radius', 'border-bottom-right-radius',
            // Chromium stores border-spacing as these two; the plain name never appears.
            'border-collapse', '-webkit-border-horizontal-spacing', '-webkit-border-vertical-spacing',
            'caption-side', 'empty-cells', 'table-layout',
            'background-color', 'background-image', 'background-repeat', 'background-size',
            'background-position-x', 'background-position-y', 'background-clip', 'background-origin',
            'box-sizing', 'width', 'min-width', 'max-width', 'height', 'max-height',
            'float', 'clear', 'display', 'position', 'visibility', 'opacity',
            'object-fit', 'object-position', 'aspect-ratio', 'image-rendering',
            'list-style-type', 'list-style-position', 'list-style-image',
            'counter-reset', 'counter-increment', 'counter-set', 'content',
            'break-before', 'break-after', 'break-inside'
        ]);
        const BOOK_DISPLAY_OK = /^(none|block|inline|inline-block|list-item|flow-root|contents|table|inline-table|table-row|table-cell|table-row-group|table-header-group|table-footer-group|table-column|table-column-group|table-caption)$/;
        // Selectors that would reach the application's own chrome rather than the book.
        const BOOK_SELECTOR_BANNED = /::?(selection|highlight|-webkit-scrollbar|scrollbar|backdrop|placeholder)\b/i;

        /** One declaration's value as the page may use it, or null to drop it. */
        function bookCssValue(prop, value, divisor, base, page) {
            let v = String(value || '').trim();
            if (!v) return null;
            // rem is rooted at the application, not the reader's text.
            v = v.replace(/(\d*\.?\d+)rem\b/gi, '$1em');
            v = v.replace(/\burl\(\s*(['"]?)([^'")]+)\1\s*\)/gi, function (m, q, u) {
                if (/^(data:|https?:|\/)/i.test(u)) return m;
                return 'url("' + base + u.replace(/^\.\//, '') + '")';
            });
            // vh is the window, not the page; a page is --tz-page-h tall (PageGeometry).
            v = v.replace(/(\d*\.?\d+)vh\b/gi, 'calc(var(--tz-page-h, 100vh) * $1 / 100)');
            v = v.replace(/(\d*\.?\d+)vw\b/gi, '$1%');
            switch (prop) {
                case 'color':
                case 'background-color':
                    // A publisher assuming a white page; the theme owns ink and paper.
                    return bookColourIsNeutral(v) ? null : v;
                case 'text-align':
                    // The reader's Justified setting, keeping the rule's specificity.
                    return /^justify$/i.test(v) ? 'var(--tz-align, left)' : v;
                case 'text-align-last':
                    return /justify/i.test(v) ? null : v;
                case 'font-size': {
                    const d = Number(divisor);
                    if (!(isFinite(d) && d > 0 && Math.abs(d - 1) > 0.001)) return v;
                    const m = /^(\d*\.?\d+)(em|%)$/i.exec(v);
                    if (!m) return v;
                    return (Math.round(parseFloat(m[1]) / d * 10000) / 10000) + m[2];
                }
                case 'margin-top': case 'margin-right': case 'margin-bottom': case 'margin-left':
                    // A negative margin is how an element leaves its column.
                    return /^-/.test(v) ? null : v;
                case 'min-width':
                    // min-width beats max-width, so an absolute one can force a line wider
                    // than the column. Only a share of the column, or nothing.
                    if (/^(0|auto)$/i.test(v)) return v;
                    { const m = /^(\d*\.?\d+)%$/.exec(v); return m && parseFloat(m[1]) <= 100 ? v : null; }
                case 'width': case 'max-width': {
                    const m = /^(\d*\.?\d+)%$/.exec(v);
                    if (m && parseFloat(m[1]) > 100) return '100%';
                    return v;
                }
                case 'display':
                    return BOOK_DISPLAY_OK.test(v) ? v : 'block';
                case 'position':
                    return /^(static|relative)$/i.test(v) ? v : null;
                case 'float':
                    return /^(left|right|none|inline-start|inline-end)$/i.test(v) ? v : null;
                case 'white-space':
                    if (/^nowrap$/i.test(v)) return null;          // a line longer than its column
                    return /^pre$/i.test(v) ? 'pre-wrap' : v;
                case 'text-wrap-mode':
                    return /^nowrap$/i.test(v) ? null : v;
                case 'break-before':
                    // left/right mean recto/verso, which a spread has no notion of; a
                    // column break is the honest reading of "start on a new page".
                    return /^(page|left|right|recto|verso|always)$/i.test(v) ? 'column' : v;
                case 'break-after':
                    // Neutralised, not translated. Xeelee puts it on ordinary paragraph
                    // classes; honoured, it swallowed TypoZen's own chapter breaks, and
                    // translated to a column break it emptied nearly every page.
                    return /^(page|left|right|recto|verso|always)$/i.test(v) ? 'auto' : v;
                case 'break-inside':
                    return /^avoid/i.test(v) ? 'avoid' : v;
            }
            return v;
        }

        /** The declarations of one CSSStyleDeclaration that survive, as CSS text. */
        function bookCssDeclarations(style, page, divisor, base) {
            const out = [];
            let width = null, maxWidth = null;
            for (let i = 0; i < style.length; i++) {
                const prop = style[i];
                const allowed = page ? BOOK_PAGE_PROPS.has(prop)
                    : (BOOK_TEXT_PROPS.has(prop) || BOOK_BOX_PROPS.has(prop));
                if (!allowed) continue;
                const v = bookCssValue(prop, style.getPropertyValue(prop), divisor, base, page);
                if (v == null) continue;
                if (prop === 'width') width = v;
                if (prop === 'max-width') maxWidth = v;
                out.push(prop + ': ' + v);
            }
            // A fixed width is kept as a preference, never as a way out of the column.
            if (width && !/%$|^auto$/i.test(width) && !(maxWidth && /%$/.test(maxWidth)))
                out.push('max-width: 100%');
            return out.join('; ');
        }

        /** Split a selector list on its top-level commas (:is(a, b) is one selector). */
        function bookSplitSelectors(text) {
            const out = [];
            let depth = 0, from = 0;
            for (let i = 0; i < text.length; i++) {
                const c = text[i];
                if (c === '(' || c === '[') depth++;
                else if (c === ')' || c === ']') depth--;
                else if (c === ',' && depth === 0) { out.push(text.slice(from, i)); from = i + 1; }
            }
            out.push(text.slice(from));
            return out.map(function (s) { return s.trim(); }).filter(Boolean);
        }

        /**
         * One selector scoped into the book: { page: true } for the page element, or
         * { sel } for the elements inside it; null to drop it.
         */
        function bookScopeSelector(sel) {
            if (BOOK_SELECTOR_BANNED.test(sel)) return null;
            let s = sel;
            let lead = false;
            // A leading :root / html / body, with any class or attribute on it and the
            // combinator after it, is the page. What follows is inside the page -- as a
            // descendant, because every element sits inside a .block, so `body > p`
            // would match nothing if it stayed a child combinator.
            let m = /^(?::root|html)(?=$|[\s>.#:\[])[^\s>+~]*\s*>?\s*/i.exec(s);
            if (m) { s = s.slice(m[0].length); lead = true; }
            m = /^body(?=$|[\s>.#:\[])[^\s>+~]*\s*>?\s*/i.exec(s);
            if (m) { s = s.slice(m[0].length); lead = true; }
            if (!s) return lead ? { page: true } : null;
            if (/^[+~]/.test(s)) return null;                   // a sibling of <body>
            const sels = ['#editor ' + bookKeepOffBlocks(bookHonestPositions(s))];
            const across = bookAcrossBlocks(s);
            if (across) sels.push('#editor ' + bookKeepOffBlocks(across));
            return { sels: sels };
        }

        /** Where a selector's combinators are (a space, > + ~), at the top level. */
        function bookCombinators(s) {
            const at = [];
            let depth = 0;
            for (let i = 0; i < s.length; i++) {
                const c = s[i];
                if (c === '(' || c === '[') depth++;
                else if (c === ')' || c === ']') depth--;
                else if (depth === 0 && (c === ' ' || c === '>' || c === '+' || c === '~')) at.push(i);
            }
            return at;
        }

        /** A selector's compounds and the combinators between them, at the top level. */
        function bookCompounds(s) {
            const parts = [];
            let from = 0, comb = null;
            for (const i of bookCombinators(s).concat(s.length)) {
                if (i > from) { parts.push({ comb: comb, sel: s.slice(from, i) }); comb = ' '; }
                if (i < s.length && s[i] !== ' ') comb = s[i];
                from = i + 1;
            }
            return parts;
        }

        const BOOK_POSITIONAL = /:(first-child|last-child|nth-child|nth-last-child|only-child|first-of-type|last-of-type|nth-of-type|nth-last-of-type|only-of-type)\b(\([^)]*\))?/;

        /**
         * Every top-level element of a book sits alone in its own .block, so it is the first,
         * last and only child there whatever it was in the book. A publisher's
         * `p:first-child { text-indent: 0 }` therefore matched every paragraph. Positions are
         * kept for elements still inside their own parent, and never claimed for a top-level
         * one (its position is answered by bookAcrossBlocks instead).
         */
        function bookHonestPositions(s) {
            if (!BOOK_POSITIONAL.test(s)) return s;
            return bookCompounds(s).map(function (p, i) {
                const sel = BOOK_POSITIONAL.test(p.sel) ? bookBeforePseudoElement(p.sel, ':not(.block > *)') : p.sel;
                return (i === 0 ? '' : (p.comb === ' ' ? ' ' : ' ' + p.comb + ' ')) + sel;
            }).join('');
        }

        /**
         * The same rule written across blocks, for what the book said about neighbours at the
         * top level of a chapter, or null. Blindsight's `p + p { text-indent: 1.5em }` and The
         * Churn's `h2 + p { text-indent: 0 }` compare two top-level paragraphs, which here are
         * in neighbouring .blocks and never siblings: `.block:has(> h2) + .block > p`. A
         * leading :first-child / :first-of-type is the first element of a chapter
         * (data-chapter-start, one per spine document). Only a rule that starts at the pair
         * is translated: one scoped under an ancestor (`div.poem p + p`) names a container
         * the block split may have removed, and guessing at it would style the wrong text.
         */
        function bookAcrossBlocks(s) {
            const parts = bookCompounds(s);
            if (parts.length >= 2 && (parts[1].comb === '+' || parts[1].comb === '~')) {
                const first = parts[0].sel.replace(BOOK_POSITIONAL, '');
                if (!first || /::/.test(first)) return null;
                const rest = parts.slice(1).map(function (p, i) {
                    return (i === 0 ? '' : (p.comb === ' ' ? ' ' : ' ' + p.comb + ' ')) + p.sel;
                }).join('');
                return '.block:has(> ' + first + ') ' + parts[1].comb + ' .block > ' + rest;
            }
            const lead = parts.length ? /:(first-child|first-of-type)\b/.exec(parts[0].sel) : null;
            if (lead && !/\(/.test(parts[0].sel)) {
                const own = parts[0].sel.replace(lead[0], '') || '*';
                const rest = parts.slice(1).map(function (p) { return (p.comb === ' ' ? ' ' : ' ' + p.comb + ' ') + p.sel; }).join('');
                return '.block[data-chapter-start] > ' + own + rest;
            }
            return null;
        }

        function bookSelectorOk(sel) {
            return !window.CSS || !CSS.supports || CSS.supports('selector(' + sel + ')');
        }

        /** Insert text into a compound before any pseudo-element (::before, :after...). */
        function bookBeforePseudoElement(compound, text) {
            const pm = /::?(before|after|first-line|first-letter|marker)\b|::[\w-]+/i.exec(compound);
            const at = pm ? pm.index : compound.length;
            return compound.slice(0, at) + text + compound.slice(at);
        }

        /** Add :not(.block) to the selector's subject, before any pseudo-element. */
        function bookKeepOffBlocks(s) {
            const at = bookCombinators(s), from = at.length ? at[at.length - 1] + 1 : 0;
            return s.slice(0, from) + bookBeforePseudoElement(s.slice(from), ':not(.block)');
        }

        /** A list of CSSRules rewritten through the allowlist, as CSS text. */
        function bookCssRules(rules, divisor, base) {
            let out = '';
            for (let i = 0; i < rules.length; i++) {
                const r = rules[i];
                if (r instanceof CSSStyleRule) {
                    const pageSels = [], innerSels = [];
                    bookSplitSelectors(r.selectorText).forEach(function (one) {
                        const sc = bookScopeSelector(one);
                        if (!sc) return;
                        if (sc.page) pageSels.push('#editor');
                        // One selector the browser cannot parse invalidates the whole rule,
                        // the book's own selectors with it, so each is checked on its own.
                        else sc.sels.forEach(function (x) { if (bookSelectorOk(x)) innerSels.push(x); });
                    });
                    if (pageSels.length) {
                        const d = bookCssDeclarations(r.style, true, divisor, base);
                        if (d) out += '#editor { ' + d + ' }\n';
                    }
                    if (innerSels.length) {
                        const d = bookCssDeclarations(r.style, false, divisor, base);
                        if (d) out += innerSels.join(', ') + ' { ' + d + ' }\n';
                    }
                } else if (r instanceof CSSMediaRule) {
                    const inner = bookCssRules(r.cssRules, divisor, base);
                    if (inner) out += '@media ' + r.media.mediaText + ' {\n' + inner + '}\n';
                } else if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule) {
                    const inner = bookCssRules(r.cssRules, divisor, base);
                    if (inner) out += '@supports ' + r.conditionText + ' {\n' + inner + '}\n';
                } else if (r instanceof CSSFontFaceRule) {
                    // Embedded fonts stay: a book may need its own glyphs.
                    const parts = [];
                    for (let k = 0; k < r.style.length; k++) {
                        const p = r.style[k];
                        let v = r.style.getPropertyValue(p);
                        if (p === 'src') v = bookCssValue('src', v, 1, base, false);
                        if (v) parts.push(p + ': ' + v);
                    }
                    if (parts.length) out += '@font-face { ' + parts.join('; ') + ' }\n';
                }
                // Everything else -- @page, @import, @keyframes, @layer, @container,
                // @namespace -- is the publisher's packaging or pagination, not this page's.
            }
            return out;
        }

        /**
         * A book's inline style="" run through the same allowlist (sanitizeBookHtml).
         * Its url()s stay relative: they are relative to the chapter, which is not known
         * here, and rewriteBookUrls resolves them once the block is mounted.
         */
        function bookInlineStyle(el) {
            try {
                if (!el.getAttribute('style')) return;
                const d = bookCssDeclarations(el.style, false, 1, '');
                if (d) el.setAttribute('style', d); else el.removeAttribute('style');
            } catch (e) { window.tzLogException('a book\'s inline style', e); el.removeAttribute('style'); }
        }

        function applyBookStyles(cssTexts, assetsBase, emDivisor) {
            let el = document.getElementById('book-styles');
            if (!el) {
                el = document.createElement('style');
                el.id = 'book-styles';
                document.head.appendChild(el);
            }
            if (!cssTexts || !cssTexts.length) { el.textContent = ''; return; }
            const base = String(assetsBase || '');
            let out = '';
            for (let i = 0; i < cssTexts.length; i++) {
                const sheet = new CSSStyleSheet();
                try {
                    // @import is refused by a constructed sheet; the host has already
                    // fetched every stylesheet the book lists.
                    sheet.replaceSync(String(cssTexts[i] || '').replace(/@import[^;]*;/gi, ''));
                } catch (e) { window.tzLogException('a book\'s style sheet', e); continue; }
                // Relative urls resolve against this stylesheet's own folder.
                const dir = (_bookCssDirs[i]) || '';
                out += bookCssRules(sheet.cssRules, emDivisor, base + dir);
            }
            el.textContent = out;
        }


        /**
         * A book's HTML fragment as the text a reader sees.
         *
         * Never a regex over the markup: search, the outline and the word count all run on
         * this, and matching inside `class` or `href` would be both wrong and invisible.
         * DOMParser gives the browser's own answer.
         */
        function htmlFragmentToText(html) {
            if (html == null) return '';
            const s = String(html);
            if (s.indexOf('<') < 0 && s.indexOf('&') < 0) return s;          // plain text already
            // A new line, cell or item is a space between words, as it is on the page (textIndex, 02a-find.js).
            const doc = new DOMParser().parseFromString(s.replace(/<(?=(?:br|td|th|li|p|div)\b)/gi, ' <'), 'text/html');
            return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
        }

        /**
         * Strip anything executable from a book's markup before it enters the page.
         *
         * The HTML comes from a file the user opened, which is not the same as trusting it.
         * Scripts, event handlers and javascript: URLs are removed; everything structural is
         * left exactly as the book wrote it, because that fidelity is the whole reason for
         * carrying HTML rather than converting it.
         */
        function sanitizeBookHtml(html) {
            if (html == null) return '';
            const doc = new DOMParser().parseFromString(String(html), 'text/html');
            // Executable / navigation chrome the book must not bring into the page.
            const kill = doc.body.querySelectorAll(
                'script, iframe, object, embed, link, meta, base, form, template, style, ' +
                'foreignObject, handler, set, animate, animateTransform');
            for (let i = 0; i < kill.length; i++) kill[i].remove();
            const all = doc.body.querySelectorAll('*');
            for (let i = 0; i < all.length; i++) {
                const el = all[i];
                // Inline style is the second way a book's CSS reaches the page, so it
                // goes through the same allowlist as its stylesheets (applyBookStyles).
                bookInlineStyle(el);
                const attrs = el.attributes;
                for (let a = attrs.length - 1; a >= 0; a--) {
                    const name = attrs[a].name.toLowerCase();
                    const val = String(attrs[a].value || '');
                    if (name.indexOf('on') === 0) { el.removeAttribute(attrs[a].name); continue; }
                    // Read the scheme the way the browser will: a URL parser drops tabs
                    // and newlines anywhere and leading control characters, so
                    // "java\tscript:" is still javascript: and a plain regex missed it.
                    const url = val.replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+/, '');
                    // External SVG use / xlink can pull remote markup; strip those.
                    if ((name === 'href' || name === 'src' || name === 'xlink:href')
                        && (/^javascript:/i.test(url)
                            || /^data\s*:\s*text\/html/i.test(url)
                            // localName, not tagName: an SVG element's tagName keeps
                            // the case it was written in, so 'use' never equalled 'USE'
                            // and this guard had never once fired. HTML elements report
                            // uppercase, which is what made it look right.
                            || (el.localName === 'use' && /^https?:/i.test(url)))) {
                        el.removeAttribute(attrs[a].name);
                    }
                }
            }
            return doc.body.innerHTML;
        }

        /**
         * Is this block a plate -- a picture that is the whole of the page it sits on?
         *
         * Two conditions, and the second was learned the hard way. The block must carry no
         * text, so an illustration set beside prose is left alone. And the picture has to be
         * page art in the first place: Matter's "About the Author" is a 230x233 portrait
         * alone in its block, which satisfies the first condition perfectly and looked
         * ridiculous blown up to 718x757 -- a three-fold upscale of a thumbnail, filling a
         * page nobody wanted filled.
         *
         * An <svg> wrapper always qualifies: that is the shape every epub cover in the test
         * set uses, <svg viewBox><image/></svg>, and it exists precisely to say "this
         * picture is the page". A bare <img> has to prove its size instead.
         *
         * naturalHeight is 0 until the image loads, so a picture that has not arrived yet is
         * re-judged when it does rather than being written off on first sight.
         */
        const PLATE_MIN_NATURAL_PX = 400;

        /**
         * Which blocks belong to a document that is nothing but pictures.
         *
         * "A picture alone in its block" is not enough to mean "this picture is the page",
         * and Matter's appendix proves it: a heading, a table of abbreviations as an image,
         * another heading, and four character lists as images. Every one of those images is
         * alone in its block, so every one became a full-page plate and the appendix ran to
         * six columns where a real reader uses two pages. They are reference tables set as
         * pictures, not cover art.
         *
         * A spine document is the unit that means "page" in an epub. If a document contains
         * no text at all, then its pictures *are* the page -- that is what a cover, a
         * frontispiece or a full-page plate looks like in the file. If the document has any
         * prose in it, its pictures are illustrations sitting inside a page, however alone
         * they may be in their own block.
         */
        let _bookPlateBlocks = null;

        function bookFindPlateBlocks(blocks, docStarts) {
            const plates = {};
            if (!blocks || !docStarts || !docStarts.length) return plates;
            const strip = (s) => String(s == null ? '' : s)
                .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
            for (let d = 0; d < docStarts.length; d++) {
                const from = docStarts[d];
                const to = (d + 1 < docStarts.length) ? docStarts[d + 1] : blocks.length;
                let hasPicture = false, hasText = false;
                for (let i = from; i < to; i++) {
                    const raw = blocks[i] && blocks[i].raw != null ? blocks[i].raw : blocks[i];
                    if (/<(img|svg)\b/i.test(String(raw))) hasPicture = true;
                    if (strip(raw)) { hasText = true; break; }
                }
                if (!hasPicture || hasText) continue;
                for (let i = from; i < to; i++) plates[i] = 1;
            }
            return plates;
        }

        function markBookPlate(block) {
            // An epub cover is usually <svg viewBox="0 0 W H" width="100%" height="100%">:
            // no natural size, so when max-height clamps it in a scrolling layout the width
            // stays at the column's and the box goes the wrong shape. An <img> keeps its shape
            // under the same CSS because it has a natural size -- give the svg its viewBox's.
            // (In page mode a plate is given the page height outright, and in a narrow column
            // its box is taller than the picture; the picture is letterboxed inside, not
            // stretched, since the book's preserveAspectRatio="none" is not kept.)
            const svgs = block.querySelectorAll('svg[viewBox]');
            for (const s of svgs) {
                const w = s.getAttribute('width'), h = s.getAttribute('height');
                if (w && h && !/%/.test(w + h)) continue;
                const vb = (s.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
                if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
                    s.setAttribute('width', String(vb[2]));
                    s.setAttribute('height', String(vb[3]));
                }
            }
            const pics = block.querySelectorAll('img, svg');
            if (!pics.length || (block.textContent || '').trim()) {
                block.classList.remove('tz-plate');
                return;
            }
            // Its document has to be a picture document, not merely its block.
            if (_bookPlateBlocks) {
                const mi = +block.getAttribute('data-model-index');
                if (!(mi >= 0) || !_bookPlateBlocks[mi]) {
                    block.classList.remove('tz-plate');
                    return;
                }
            }
            let qualifies = false, waiting = [];
            for (const el of pics) {
                if (el.localName === 'svg') { qualifies = true; continue; }
                if ((el.naturalHeight || 0) >= PLATE_MIN_NATURAL_PX ||
                    (el.naturalWidth || 0) >= PLATE_MIN_NATURAL_PX) { qualifies = true; continue; }
                if (!el.complete) waiting.push(el);
            }
            block.classList.toggle('tz-plate', qualifies);
            if (qualifies || !waiting.length) return;
            for (const el of waiting) {
                el.addEventListener('load', function once() {
                    el.removeEventListener('load', once);
                    // The block may have been unmounted and reused by then.
                    if (el.isConnected) { markBookPlate(block); }
                }, { once: true });
            }
        }

        const ALERT_ICONS = {
            note: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" class="tz-alert-icon" style="width:16px!important;height:16px!important;max-width:16px!important;max-height:16px!important;display:inline-block!important;margin:0!important;vertical-align:middle!important;flex-shrink:0!important;"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><line x1="12" y1="16" x2="12" y2="12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="8" r="1" fill="currentColor"/></svg>',
            tip: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" class="tz-alert-icon" style="width:16px!important;height:16px!important;max-width:16px!important;max-height:16px!important;display:inline-block!important;margin:0!important;vertical-align:middle!important;flex-shrink:0!important;"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-7 7c0 2.5 1.5 4.5 3 6h8c1.5-1.5 3-3.5 3-6a7 7 0 0 0-7-7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
            important: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" class="tz-alert-icon" style="width:16px!important;height:16px!important;max-width:16px!important;max-height:16px!important;display:inline-block!important;margin:0!important;vertical-align:middle!important;flex-shrink:0!important;"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><line x1="12" y1="8" x2="12" y2="12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="15" r="1" fill="currentColor"/></svg>',
            warning: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" class="tz-alert-icon" style="width:16px!important;height:16px!important;max-width:16px!important;max-height:16px!important;display:inline-block!important;margin:0!important;vertical-align:middle!important;flex-shrink:0!important;"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><line x1="12" y1="9" x2="12" y2="13" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17" r="1" fill="currentColor"/></svg>',
            caution: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" class="tz-alert-icon" style="width:16px!important;height:16px!important;max-width:16px!important;max-height:16px!important;display:inline-block!important;margin:0!important;vertical-align:middle!important;flex-shrink:0!important;"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><line x1="12" y1="8" x2="12" y2="12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="16" r="1" fill="currentColor"/></svg>'
        };

        const CALLOUT_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i;
        function calloutTypeOfRaw(raw) {
            const m = String(raw == null ? '' : raw).match(CALLOUT_RE);
            return m ? m[1].toLowerCase() : null;
        }
        function isQuoteBlock(b) {
            return !!(b && b.classList && b.classList.contains('block') && /^>/.test(b.getAttribute('data-raw') || ''));
        }
        function setCalloutBodyType(b, type) {
            const cl = b.classList;
            const was = Array.prototype.filter.call(cl, function (c) { return /^tz-alert-/.test(c); });
            was.forEach(function (c) { cl.remove(c); });
            cl.toggle('tz-callout-body', !!type);
            if (type) cl.add('tz-alert-' + type);
        }

        /**
         * Style the quote lines after a callout header as its body. Each quote line is its own
         * block, so this is presentation only: data-raw and every editing path stay as they
         * are for any other quote. Runs from the start of the quote run the block is in.
         */
        function restyleCalloutRun(from, seen) {
            let b = from;
            while (isQuoteBlock(b.previousElementSibling)) b = b.previousElementSibling;
            if (seen.has(b)) return;
            seen.add(b);
            let type = null;
            for (; isQuoteBlock(b); b = b.nextElementSibling) {
                const t = calloutTypeOfRaw(b.getAttribute('data-raw'));
                if (t) { type = t; setCalloutBodyType(b, null); }
                else setCalloutBodyType(b, type);
            }
            if (b && b.classList && b.classList.contains('tz-callout-body')) setCalloutBodyType(b, null);
        }

        // Rendering one block can change how its neighbours look (a header added, removed or
        // retyped), so restyle after the current batch of renders has finished.
        let calloutRestyleQueue = null;
        function queueCalloutRestyle(block) {
            if (!calloutRestyleQueue) {
                calloutRestyleQueue = new Set();
                Promise.resolve().then(function () {
                    const q = calloutRestyleQueue;
                    calloutRestyleQueue = null;
                    const seen = new Set();
                    q.forEach(function (b) {
                        if (!b.isConnected) return;
                        // Paragraph indent needs the block above, which a block rendered
                        // before it is inserted cannot see.
                        if (b.firstElementChild && b.firstElementChild.tagName === 'P') {
                            const ind = parseInt(b.getAttribute('data-list-indent') || '0', 10);
                            clearListIndentClasses(b);
                            if (ind > 0 && followsListItem(b)) b.classList.add('list-indent-' + ind);
                        }
                        if (isQuoteBlock(b)) restyleCalloutRun(b, seen);
                        else {
                            if (b.classList.contains('tz-callout-body')) setCalloutBodyType(b, null);
                            if (isQuoteBlock(b.nextElementSibling)) restyleCalloutRun(b.nextElementSibling, seen);
                        }
                    });
                });
            }
            calloutRestyleQueue.add(block);
        }

        /** True if the nearest non-blank block before this one is a list item or its continuation. */
        function followsListItem(block) {
            let p = block.previousElementSibling;
            while (p && p.classList && p.classList.contains('block') && !(p.getAttribute('data-raw') || '').trim()) p = p.previousElementSibling;
            if (!p || !p.classList || !p.classList.contains('block')) return false;
            if (parseListLine(p.getAttribute('data-raw') || '')) return true;
            return /\blist-indent-\d\b/.test(p.className) && /^[ \t]{2,}/.test(p.getAttribute('data-raw') || '');
        }

        const BOLD_LOOK_LINES = 12;
        const _loneBold = new Map();            // a line drawn asks about the 24 around it
        /**
         * The ** of a line that no other mark on it goes with, in order: { opens, closes }, whether a bold could begin or end there.
         * As in other programs, one begins right before a word and ends right after one. They were only counted, and two lines with
         * a ** of their own (src/**, 5 ** 2, **kwargs) were taken for one bold: an edit wrote more ** into them (2026-12-29).
         */
        function loneBoldMarks(raw) {
            raw = String(raw);
            if (raw.indexOf('**') < 0) return [];
            let found = _loneBold.get(raw);
            if (found) return found;
            const left = plainRangeToRawOffsets(raw, 0, 0).left, re = /\*{2,}/g, blank = /^(?:\s|$)/, sign = /^[^\s\p{L}\p{N}\uE000]$/u;
            found = [];
            for (let m = re.exec(left); m; m = re.exec(left)) {
                const before = left.charAt(m.index - 1), after = left.charAt(m.index + m[0].length);
                const opens = !blank.test(after) && (!sign.test(after) || blank.test(before) || sign.test(before));
                const closes = !blank.test(before) && (!sign.test(before) || blank.test(after) || sign.test(after));
                for (let n = m[0].length >> 1; n > 0; n--) found.push({ opens: opens, closes: closes });
            }
            if (_loneBold.size > 500) _loneBold.clear();
            _loneBold.set(raw, found);
            return found;
        }
        /**
         * A bold that opens on one line and closes on a later one in the same paragraph (a
         * hard-wrapped file). One line is one block, so neither line alone has a pair and the
         * asterisks showed as text. Returns which of the two marks is on another line; inlineAcross
         * draws the line so.
         * Looks a bounded way each side, so the cost per line is fixed.
         */
        function boldAcrossLines(block, raw) {
            if (block._tzAcross) return block._tzAcross;                // drawnOffPage
            const none = { pre: false, post: false };
            const mi = parseInt(block.getAttribute('data-model-index'), 10);
            if (!(mi >= 0) || !DocumentModel.blocks) return none;
            const all = DocumentModel.blocks;
            return all[mi] && all[mi].raw === raw ? boldAcrossAt(function (i) { return all[i].raw; }, all.length, mi) : none;
        }
        /** The same for line `mi` of any `count` lines, `rawAt(i)` each. */
        function boldAcrossAt(rawAt, count, mi) {
            const none = { pre: false, post: false }, raw = rawAt(mi);
            // This runs for every line drawn, and nearly always there is no ** anywhere near.
            let near = false;
            const nearEnd = Math.min(count - 1, mi + BOLD_LOOK_LINES);
            for (let i = Math.max(0, mi - BOLD_LOOK_LINES); i <= nearEnd && !near; i++) near = rawAt(i).indexOf('**') >= 0;
            if (!near) return none;
            const stops = function (r) { return !String(r).trim() || r.indexOf('\n') >= 0 || /^#{1,6}\s/.test(r) || isThematicBreakLine(r); };
            if (stops(raw)) return none;
            let from = mi;
            while (from > 0 && mi - from < BOLD_LOOK_LINES && !parseListLine(rawAt(from)) && !stops(rawAt(from - 1))) from--;
            let to = mi;
            while (to + 1 < count && to - mi < BOLD_LOOK_LINES && !stops(rawAt(to + 1)) && !parseListLine(rawAt(to + 1))) to++;
            // Open from the line `open` on; a line can end one bold and begin the next. One that is never closed is no bold.
            let open = -1;
            const here = { pre: false, post: false };
            for (let i = from; i <= to; i++) {
                loneBoldMarks(rawAt(i)).forEach(function (m) {
                    if (open >= 0 && open < i && m.closes) {                   // the bold from line `open` ends on line i
                        if (open < mi && mi <= i) here.pre = true;
                        if (open <= mi && mi < i) here.post = true;
                        open = -1;
                    } else if (m.opens) open = i;
                });
            }
            return here;
        }
        /** A line's Markdown with a bold ended at its end, or begun before its first word. */
        function boldEnded(raw) { return raw.replace(/\s*$/, '**$&'); }
        function boldBegun(raw) { const m = tzMarkerPrefix(raw); return m + raw.slice(m.length).replace(/^\s*/, '$&**'); }
        /**
         * The lines `now` in place of `count` lines at `from`, and no mark of a bold that ran on left alone: where the line that
         * had its other mark is gone, or a blank line or an item came between, each side gets a mark of its own. An edit on one
         * line left "**" on the other (2026-12-29). Returns { from, count, lines }, wider if other lines change.
         */
        function mendBold(all, from, count, now) {
            const lo = Math.max(0, from - BOLD_LOOK_LINES), hi = Math.min(all.length, from + count + BOLD_LOOK_LINES);
            const was = all.slice(lo, hi), old = { from: from, count: count, lines: now };
            const runs = was.map(function (r, i) { return boldAcrossAt(function (k) { return was[k]; }, was.length, i); });
            if (!runs.some(function (r) { return r.pre || r.post; })) return old;
            const next = was.slice(0, from - lo).concat(now, was.slice(from - lo + count)), shift = now.length - count;
            const at = function (i) { return boldAcrossAt(function (k) { return next[k]; }, next.length, i); };
            const close = function (i) { next[i] = boldEnded(next[i]); };
            const open = function (i) { next[i] = boldBegun(next[i]); };
            // Outwards from the edit: with the nearest line mended, those behind it are a whole bold again.
            for (let i = from - lo - 1; i >= 0; i--) if (runs[i].post && !at(i).post) close(i);
            for (let i = from - lo + now.length; i < next.length; i++) if (runs[i - shift].pre && !at(i).pre) open(i);
            // Of the lines written, those of a bold that ran on. Any other with one ** in it is the reader's own (2**3, src/**): an
            // Enter anywhere put a second one on every such line of the document (2026-12-29).
            const inRun = function (i) { return !!runs[i] && (runs[i].pre || runs[i].post); };
            const alone = new Set(was.filter(function (r, i) { return !inRun(i); }));
            const cut = runs.slice(from - lo, from - lo + count).some(function (r) { return r.pre || r.post; });
            for (let i = from - lo; i < from - lo + now.length; i++) {
                if (now.length === count ? !inRun(i) : !cut || alone.has(next[i])) continue;
                const r = at(i), lone = next[i].indexOf('\n') >= 0 ? [] : loneBoldMarks(next[i]);
                if (r.pre || r.post || !lone.length) continue;
                if (lone[0].closes) open(i); else if (lone[lone.length - 1].opens) close(i);
            }
            return { from: lo, count: was.length, lines: next };
        }
        /** Is a line on the page drawn with bold that runs on from the line before, or to the next? */
        function boldRunsOn(block) {
            return !!block && (block.hasAttribute('data-md-bold-pre') || block.hasAttribute('data-md-bold-post'));
        }
        /** Lines from..to-1 were written, put in or taken out: a bold may run on across them now, or no longer. */
        function redrawBoldAcross(from, to) {
            for (let i = Math.max(0, from - BOLD_LOOK_LINES); i < Math.min(DocumentModel.blocks.length, to + BOLD_LOOK_LINES); i++) {
                const el = lineOnPage(i), raw = DocumentModel.blocks[i].raw, want = el && boldAcrossLines(el, raw);
                if (el && (want.pre !== el.hasAttribute('data-md-bold-pre') || want.post !== el.hasAttribute('data-md-bold-post'))) writeBlockRaw(el, raw);
            }
        }
        /**
         * The line's text drawn, bold where the bold began on a line before (pre) or ends on a later one (post). The bold words
         * say so themselves, and are saved without that mark. The mark was drawn as if it were the line's, and the first or last
         * ** of whatever the line said by then was taken off again: after an edit, that was another word's (2026-12-29).
         */
        function inlineAcross(text, wrap) {
            if (!wrap.pre && !wrap.post) return parseInline(text);
            const box = document.createElement('div'), gap = document.createRange();
            box.innerHTML = parseInline(String(text).replace(/^\s*/, wrap.pre ? '$&**' : '$&').replace(/\s*$/, wrap.post ? '**$&' : '$&'));
            const bold = Array.prototype.filter.call(box.querySelectorAll('strong'), function (b) { return !b.parentElement.closest('strong'); });
            const first = bold[0], last = bold[bold.length - 1];
            const atEdge = function (el, end) {
                if (!el) return false;
                gap.selectNodeContents(box);
                if (end) gap.setStartAfter(el); else gap.setEndBefore(el);
                return !gap.toString().trim();
            };
            const drawn = (!wrap.pre || atEdge(first, false)) && (!wrap.post || atEdge(last, true));
            if (!drawn) box.innerHTML = parseInline(text);                  // as it is written
            else {
                if (wrap.pre) first.setAttribute('data-md-opened-before', '');
                if (wrap.post) last.setAttribute('data-md-closed-after', '');
            }
            box.querySelectorAll('strong').forEach(function (b) { b.setAttribute('data-md-drawn', ''); });      // noteNewBold
            return box.innerHTML;
        }
        /**
         * Typing over all of a bold that runs on, the browser puts the words in a bold element of its own. It is in the place of
         * the one that was there, so its mark is on the other line too.
         */
        function noteNewBold(block) {
            if (!block.isConnected || !boldRunsOn(block)) return;
            const note = function (side, name) {
                const fresh = block.hasAttribute(side) && !block.querySelector('[' + name + ']') && block.querySelector('strong:not([data-md-drawn]), b');
                if (fresh) fresh.setAttribute(name, '');
            };
            note('data-md-bold-pre', 'data-md-opened-before');
            note('data-md-bold-post', 'data-md-closed-after');
        }

        function renderBlockPreview(block, rawInput = null) {
            const raw = rawInput !== null ? rawInput : (block.getAttribute('data-raw') || '');
            clearListIndentClasses(block);
            block._tzSaid = null;
            block._tzAsTyped = false;       // blockHtmlToMarkdown: what is on screen is this drawing now

            // A book's block renders its own markup. Everything below this is the Markdown
            // renderer, and none of it applies: there is no list indent to derive, no fence
            // to detect, no inline syntax to parse. The book already said what it meant.
            if (DocumentModel.kind === 'epub') {
                block.innerHTML = sanitizeBookHtml(raw);
                // At render, not at load: the raw stays exactly as the publisher wrote it.
                rewriteBookUrls(block);

                // Tagged here because this is the one function that fills a block's content.
                // Five separate mount paths set data-chapter-start, and adding a sixth thing
                // for each of them to remember is how one of them ends up not remembering.
                markBookPlate(block);
                return;
            }

            setBlockListIndentAttr(block, raw);
            block.removeAttribute('data-md-bold-pre');
            block.removeAttribute('data-md-bold-post');

            // A line of only spaces is drawn with them, as it is when they are typed. Drawn empty, the
            // screen and the file did not agree on it, and an edit there put the spaces elsewhere.
            if (!raw.trim()) {
                block.textContent = String(raw).replace(/ /g, '\u00a0');
                return;
            }

            const cleanRaw = String(raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
            let html = cleanRaw;
            const lines = cleanRaw.split('\n');
            queueCalloutRestyle(block);

            // Code Blocks (fenced). Fences must take precedence over tables so ASCII art and diagrams with pipes survive.
            // Backticks only, as splitMarkdownToBlockRaws: "~~~" is a scene break in prose.
            // The fence rule is tzFenceOpen / tzFenceClose (01-core.js), as the block split and
            // the serializer use it, so all three agree on which line closes the block. The
            // code lines are drawn as written, indent included, so what is saved is what was there.
            const fenceOpen = tzFenceOpen(lines[0]);
            if (fenceOpen) {
                clearListIndentClasses(block);
                block.classList.remove('list-block');
                block.removeAttribute('data-list-indent');
                const lang = fenceOpen.info;
                const end = tzFenceRawClosed(cleanRaw) ? lines.length - 1 : lines.length;
                const code = lines.slice(1, end).join('\n');
                // A last empty line has no height of its own; the <br> gives the caret somewhere
                // to be, and textContent, which the serializer reads, does not see it.
                const lastLineBox = /\n$/.test(code) ? '<br>' : '';
                block.innerHTML = `<pre><code class="lang-${escapeHtml(lang)}">${escapeHtml(code)}${lastLineBox}</code></pre>`;
                return;
            }

            // Tables (must parse into a valid table, otherwise falls through)
            // Leading spaces too: a table under a list item is indented, and drawn as a paragraph
            // it was flattened onto one line by the next edit.
            if (/^\s*\|.*\|/m.test(html) && /\|[\s-:]+\|/.test(html)) {
                const tableHtml = renderMarkdownTable(html);
                if (tableHtml) {
                    clearListIndentClasses(block);
                    block.classList.remove('list-block');
                    block.removeAttribute('data-list-indent');
                    block.innerHTML = tableHtml;
                    return;
                }
            }

            // Headings (no leading indent)
            if (/^#{1,6}\s/.test(html)) {
                clearListIndentClasses(block);
                block.classList.remove('list-block');
                block.removeAttribute('data-list-indent');
                const level = html.match(/^#+/)[0].length;
                const text = parseInline(html.replace(/^#+\s*/, '').replace(/\s+#+\s*$/, ''));
                const close = html.match(/\s+#+\s*$/);     // "## closed ##": kept for the file, not shown
                block.innerHTML = `<h${level} id="heading-${Math.random().toString(36).substr(2, 6)}"${close ? ` data-md-close="${close[0]}"` : ''}>${text}</h${level}>`;
                return;
            }

            const boldWrap = html.indexOf('\n') < 0 ? boldAcrossLines(block, html) : { pre: false, post: false };
            if (boldWrap.pre) block.setAttribute('data-md-bold-pre', '1');
            if (boldWrap.post) block.setAttribute('data-md-bold-post', '1');

            // Blockquotes, one line per block. A "> [!NOTE]" line is a callout header; the
            // quote lines after it are styled as its body by restyleCalloutRun.
            if (html.startsWith('>')) {
                const alertType = calloutTypeOfRaw(html);
                if (alertType) {
                    const defaultTitle = alertType.charAt(0).toUpperCase() + alertType.slice(1);
                    const titleText = html.replace(/^>\s*\[![A-Za-z]+\]\s*/, '').trim() || defaultTitle;
                    const iconSvg = ALERT_ICONS[alertType] || ALERT_ICONS.note;
                    block.innerHTML = `<div class="tz-alert tz-alert-${alertType}">` +
                        `<div class="tz-alert-header">` +
                        iconSvg +
                        `<span class="tz-alert-title">${escapeHtml(titleText)}</span>` +
                        `</div></div>`;
                    return;
                }
                const text = inlineAcross(html.replace(/^>\s*/, ''), boldWrap);
                block.innerHTML = `<blockquote>${text}</blockquote>`;
                return;
            }

            // Horizontal rule BEFORE lists: "- - -" is a thematic break in CommonMark,
            // but also matches a bullet line ("- " + body "- -") if lists run first.
            // Accept --- / *** / ___ and spaced forms - - - / * * * / _ _ _.
            if (isThematicBreakLine(html)) {
                block.innerHTML = `<hr/>`;
                return;
            }

            // Lists (optional leading spaces = nest level)
            const list = parseListLine(html);
            if (list) {
                block.classList.add('list-block');
                if (list.indent > 0) block.classList.add('list-indent-' + list.indent);
                const text = inlineAcross(list.body, boldWrap);
                if (list.kind === 'task') {
                    block.innerHTML =
                        `<ul class="task-list"><li class="task-list-item">` +
                        `<input type="checkbox" class="task-checkbox" contenteditable="false" ` +
                        `${list.checked ? 'checked ' : ''}/>` +
                        `<span class="task-text">${text || '&nbsp;'}</span>` +
                        `</li></ul>`;
                    return;
                }
                if (list.kind === 'ul') {
                    block.innerHTML = `<ul><li>${text}</li></ul>`;
                    return;
                }
                if (list.kind === 'ol') {
                    const num = list.num != null ? list.num : 1;
                    block.innerHTML = `<ol start="${num}"><li value="${num}">${text}</li></ol>`;
                    return;
                }
            } else {
                block.classList.remove('list-block');
                // An indented paragraph under a list item lines up with it (set after render,
                // in queueCalloutRestyle). Only there: a prose paragraph indented with spaces
                // is not a list continuation.
            }

            // Standard Paragraph
            block.innerHTML = `<p>${inlineAcross(html, boldWrap)}</p>`;
            tzRequestPendingImages(block);
        }

        // --- TABLE MODEL ---------------------------------------------------------
        // A table is ONE .block whose data-raw holds the whole markdown, so every edit
        // is a pure string transform. Keeping these free of DOM lets them be read
        // and tested on their own.

        /**
         * Render a markdown table, INCLUDING its column alignment.
         *
         * The separator row used to be parsed only to be skipped, so ":---:" and "---:"
         * were decoration that never moved any text — writing alignment was possible but
         * seeing it was not. Build from the shared model instead, which already reads the
         * alignments, and emit them per cell. Inline styles beat .zen-table's
         * "text-align: left" (no !important), so they actually take effect.
         */
        /**
         * A cell's text, with "<br>" drawn as a line break. A table row is one line of the
         * file, so a cell can hold a break only as the tag (as on GitHub); Shift+Enter in a
         * cell types one (Ed, 2026-12-09). The break keeps the tag as written in data-md-br,
         * so the cell saves back byte for byte. Not inside a code span, which stays literal.
         */
        function tableCellInline(cell) {
            return parseInline(cell).split(/(<code[^>]*>[\s\S]*?<\/code>)/).map(function (part, i) {
                return i % 2 ? part : part.replace(/&lt;br\s*\/?&gt;/gi, function (m) { return '<br data-md-br="' + m + '">'; });
            }).join('');
        }

        function renderMarkdownTable(markdown) {
            const model = parseTableMarkdown(markdown);
            if (!model) return null;

            const alignStyle = function (a) {
                return a ? ' style="text-align:' + a + '"' : '';
            };

            // A line break between the cells: without it the end of one and the start of the next are the same place in the text
            // every place is counted in, and bold on a cell found none. takeStrayAroundTable leaves them.
            let html = '<div class="table-wrapper"><table class="zen-table"><thead><tr>\n';
            model.header.forEach(function (cell, i) {
                html += '<th' + alignStyle(model.align[i]) + '>' + tableCellInline(cell) + '</th>\n';
            });
            html += '</tr></thead>\n';

            if (model.rows.length) {
                html += '<tbody>\n';
                model.rows.forEach(function (row) {
                    html += '<tr>\n';
                    row.forEach(function (cell, i) {
                        html += '<td' + alignStyle(model.align[i]) + '>' + tableCellInline(cell) + '</td>\n';
                    });
                    html += '</tr>\n';
                });
                html += '</tbody>\n';
            }
            html += '</table></div>';
            return html;
        }

        /**
         * URL for href/src. Input is already HTML-escaped, so quotes cannot break out
         * of the attribute; reject them anyway (a real URL percent-encodes those) plus
         * every script-bearing scheme. Empty result → caller renders the label as text.
         */
        function safeUrl(url, allowDataImage) {
            const raw = String(url == null ? '' : url).trim();
            if (!raw) return '';
            if (/&quot;|&#39;|&lt;|&gt;/.test(raw)) return '';
            const probe = raw.replace(/[\x00-\x20]/g, '').toLowerCase();
            if (allowDataImage && /^data:image\//.test(probe)) return raw;
            if (/^(javascript|vbscript|data|about):/.test(probe)) return '';
            return raw;
        }

        /** url "title" (already HTML-escaped) as its two parts, so a titled link still works. */
        function splitLinkTitle(dest) {
            const m = String(dest).match(/^(\S.*?)(\s+(?:&quot;.*&quot;|&#39;.*&#39;))\s*$/);
            return m ? { url: m[1], title: m[2] } : { url: String(dest), title: '' };
        }

        /** Source text the DOM cannot otherwise hold, as an attribute the serializer reads back. */
        function keptSourceAttr(name, escapedText) {
            if (!escapedText) return '';
            const text = String(escapedText).replace(/&quot;/g, '"').replace(/&#39;/g, "'")
                .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
            return tzMayFail('half of a character pair cannot be encoded', () => ' ' + name + '="' + encodeURIComponent(text) + '"', '');
        }

        function parseInline(text) {
            // 1. Code spans first — body must stay literal (no emphasis, no links inside).
            //    Serializing back through blockHtmlToMarkdown then round-trips exactly.
            const codeSpans = [];
            let res = String(text == null ? '' : text).replace(/`([^`]+)`/g, function (m, body) {
                codeSpans.push(body);
                return '@@TZCODE' + (codeSpans.length - 1) + '@@';
            });

            // 2. Escape once — quotes included, so nothing below can break out of an attribute.
            res = escapeHtml(res);

            // Spaces are text. HTML shows a line's leading space and a run of spaces as
            // nothing and one, so a line split just before a space lost it on the next save
            // (Ed, 2026-09-30). Drawn as no-break spaces they show, as in Notepad, and the
            // serializer (keepTypedSpaces) keeps them. The last space of a run stays an
            // ordinary one so the line can still wrap there.
            // Spaces at the END of a line too, every one of them: there is no wrap to keep
            // after the last word, and an ordinary space there is one the browser treats as
            // nothing -- typing next to it deleted it, so "fix. " + Q saved "fix.Q", and a
            // Markdown line break ("virt.  ") lost a space (2026-11-22).
            res = res.replace(/^ +/, function (m) { return '&nbsp;'.repeat(m.length); })
                .replace(/ +$/, function (m) { return '&nbsp;'.repeat(m.length); })
                .replace(/ {2,}/g, function (m) { return '&nbsp;'.repeat(m.length - 1) + ' '; });

            // 3. Images BEFORE links: ![alt](src) also matches the link pattern, and the
            //    link rule used to win, so images rendered as "!" + hyperlink.
            res = res.replace(TZ_MD_IMAGE, function (m, alt, dest) {
                const parts = splitLinkTitle(dest);
                const src = parts.url;
                const titleAttr = keptSourceAttr('data-md-title', parts.title);
                const u = safeUrl(src, true);
                // Shown as its alt text, but the source is kept: every edit re-saves the line
                // from what is on screen, and it used to save the alt text in its place.
                if (!u) return '<a' + keptSourceAttr('data-md-img', dest) + '>' + alt + '</a>';
                // Relative paths are relative to the DOCUMENT, but the page is served from
                // https://localapp/ (the app folder), so they would 404. The host maps the
                // document's folder to https://docfolder/ — display through that, and keep
                // the authored path in data-src so serializing back cannot rewrite the
                // markdown to an absolute URL.
                // Relative images are served by the host as bytes, NOT through the
                // https://docfolder virtual host. That mapping registers fine but never
                // serves: the request hangs instead of failing, so waiting for onerror
                // meant a ~5 second wait before the image appeared. Ask up front instead,
                // and reuse an already-fetched image immediately on re-render.
                const isAbsolute = /^(https?:|data:)/i.test(u);
                if (!isAbsolute) {
                    const cached = _tzImageData[u];
                    if (cached) {
                        return '<img src="' + cached + '" data-src="' + u + '"' + titleAttr + ' alt="' + alt +
                            '" contenteditable="false" draggable="true" class="zen-img"' +
                            ' style="max-width:100%;border-radius:6px;margin:8px 0;" />';
                    }
                    // 1x1 transparent placeholder: no network request, no broken-image flash
                    return '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"' +
                        ' data-src="' + u + '"' + titleAttr + ' data-pending="1" alt="' + alt +
                        '" contenteditable="false" draggable="true" class="zen-img"' +
                        ' style="max-width:100%;border-radius:6px;margin:8px 0;" />';
                }
                // Percent-encode the characters that actually break a URL path. A document
                // called "my notes.md" produced "my notes-assets/…", and the raw space made
                // the browser fail the request — the image just silently never appeared.
                // A lone % is escaped, but an existing valid %XX escape is left alone so
                // already-encoded paths do not get double-encoded.
                const display = isAbsolute ? u : 'https://docfolder/' + u.replace(/^\.?\//, '')
                    .replace(/%(?![0-9A-Fa-f]{2})/g, '%25')
                    .replace(/ /g, '%20')
                    .replace(/#/g, '%23')
                    .replace(/\?/g, '%3F');
                // On a load error (caught for every .zen-img by the capturing listener beside
                // toggleTask -- no inline onerror, the page's CSP refuses it): if the mapped
                // host does not serve the file, ask the host for the bytes instead. An <img> that fails with alt="" collapses to nothing, so
                // without this a missing mapping looks exactly like "no image was inserted".
                return '<img src="' + display + '" data-src="' + u + '"' + titleAttr + ' alt="' + alt +
                    '" contenteditable="false" draggable="true" class="zen-img"' +
                    ' style="max-width:100%;border-radius:6px;margin:8px 0;" />';
            });
            // The tags made here are set aside for what comes next, as code spans are, so that it sees only text. The underscore
            // of target="_blank" opened an _italic_ (2026-10-17), and a picture's "x[1].png" a link (2026-12-29).
            // A link's text stays outside, so [**bold**](url) is still bold.
            const tagSpans = [];
            const setTagsAside = function () {
                res = res.replace(/<a [^>]*>|<\/a>|<img [^>]*\/>/g, function (m) {
                    tagSpans.push(m);
                    return '@@TZTAG' + (tagSpans.length - 1) + '@@';
                });
            };
            setTagsAside();
            res = res.replace(TZ_MD_LINK, function (m, label, dest) {
                const parts = splitLinkTitle(dest);
                const u = safeUrl(parts.url, false);
                // Not clickable, but the source is kept (see images above).
                if (!u) return '<a' + keptSourceAttr('data-md-dest', dest) + '>' + label + '</a>';
                return '<a href="' + u + '" target="_blank"' + keptSourceAttr('data-md-title', parts.title) + '>' + label + '</a>';
            });

            setTagsAside();

            // 4. Strike and emphasis (TZ_MARK_RULES). data-mark says which marker was typed, so that it is saved again:
            // without it every _italic_ became *italic* on the first save.
            res = replaceMarks(res, function (rule, lead, inner) { return lead + rule.open + inner + rule.close; });

            // A tab shows at its width (Tab types one, typeTabAtCaret); plain HTML
            // collapses it to a space. The span serializes back to the tab itself.
            res = res.replace(/\t/g, '<span class="tz-tab">\t</span>');

            res = res.replace(/@@TZTAG(\d+)@@/g, function (m, i) { return tagSpans[Number(i)] || ''; });
            // A space right before an inline image: typing at the end of the word before it
            // made the browser drop an ordinary one. A no-break space survives, and saves as
            // a space (keepTypedSpaces).
            res = res.replace(/ (<img )/g, '&nbsp;$1');

            // 5. Restore code spans as literal text.
            res = res.replace(/@@TZCODE(\d+)@@/g, function (m, i) {
                return '<code>' + escapeHtml(codeSpans[Number(i)] || '') + '</code>';
            });
            return res;
        }

        function escapeHtml(str) {
            return String(str)
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;")
                .replace(/'/g, "&#39;");
        }

        function toggleTask(checkbox, event) {
            event.stopPropagation();
            if (!mayEdit()) { event.preventDefault(); return; }
            const i = DocumentModel.modelIndexOfEl(checkbox.closest('.block'));
            const raw = documentLines()[i], item = parseListLine(raw);
            if (!item || item.kind !== 'task') return;
            applyEdit({ from: i, to: i, lines: [raw.replace(/\[[ xX]\]/, checkbox.checked ? '[x]' : '[ ]')] });
        }

        // Rendered markup carries no inline handlers -- the page's Content-Security-Policy
        // refuses them -- so the two that rendered blocks need are caught here instead.
        //
        // Task checkbox: in the capture phase, so it runs before the editor's own click
        // listeners and toggleTask's stopPropagation keeps them out of it, as the inline
        // handler on the checkbox did. The browser has already flipped `checked` by now.
        if (editor) {
            editor.addEventListener('click', function (e) {
                const t = e.target;
                if (t && t.classList && t.classList.contains('task-checkbox')) toggleTask(t, e);
            }, true);
            // A tick box never takes the keyboard: the caret stays where it was. It used to go
            // to the box, and what was typed next went nowhere (0.33.6). When the document does not
            // have the keyboard, it goes to the end of the box's own line.
            editor.addEventListener('mousedown', function (e) {
                const t = e.target;
                if (e.button !== 0 || !t || !t.classList || !t.classList.contains('task-checkbox')) return;
                e.preventDefault();
            }, true);
            editor.addEventListener('click', function (e) {
                const t = e.target, a = document.activeElement;
                if (!t || !t.classList || !t.classList.contains('task-checkbox')) return;
                if (!editor.isContentEditable || (a && (a === editor || editor.contains(a)))) return;
                const line = t.closest('li') || t.closest('.block');
                const r = document.createRange();
                r.selectNodeContents(line);
                r.collapse(false);
                selectRange(r);
                keyboardToText();
                updateActiveBlock();
            }, true);
        }
        // Image load failure: error does not bubble, but it can be captured, and on the
        // document this covers every place a rendered block's <img> ends up.
        document.addEventListener('error', function (e) {
            const t = e.target;
            if (t && t.tagName === 'IMG' && t.classList.contains('zen-img')) tzImageFallback(t);
            // A book that names a picture it does not contain shows nothing there, as
            // e-readers do, instead of the browser's broken-image icon (Dune's opening
            // spread). The fault is the book's and the reader cannot fix it. Your own
            // Markdown keeps the icon: there a broken link is yours to see and fix.
            // Hidden, not removed: the space stays, so the page map does not move.
            if (t && t.tagName === 'IMG' && DocumentModel.kind === 'epub' && t.closest && t.closest('#editor')) {
                t.classList.add('tz-img-broken');
            }
            if (t && t.tagName === 'IMG') tzDiagramLater(t);
        }, true);

        /**
         * A Word document's diagram (EMF/WMF) is drawn into its PNG after the document opens
         * (DocxReader.QueueMetafiles), so on a first open its file may not be there yet. Until
         * it is, the picture is an empty one of the diagram's own size -- the width and height
         * the reader wrote from its header -- so it takes the same space under the Reader's and
         * Print Layout's CSS and nothing moves when the diagram arrives. Then the real one.
         * Every copy of the same picture (the Reader's, Print Layout's, a remount) waits on one
         * check of the file.
         */
        const _diagramWaits = new Map();   // file URL -> the pictures waiting for it
        function tzDiagramLater(img) {
            if (!img.classList || !(img.classList.contains('docx-img') || img.classList.contains('docx-img-inline'))) return;
            const w = parseInt(img.getAttribute('width'), 10), h = parseInt(img.getAttribute('height'), 10);
            const src = img.getAttribute('src') || '';
            if (!(w > 0) || !(h > 0) || !src || /^data:/i.test(src)) return;
            const url = img.src;
            img.dataset.tzLater = src;
            img.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"/>');
            let wait = _diagramWaits.get(url);
            if (wait) { wait.add(img); return; }
            wait = new Set([img]);
            _diagramWaits.set(url, wait);
            const until = performance.now() + 120000;
            const poll = function () {
                fetch(url, { cache: 'no-store' }).then(function (r) { return r.ok; }, function () { return false; }).then(function (ok) {
                    if (ok) {
                        _diagramWaits.delete(url);
                        wait.forEach(function (p) {
                            if (p.dataset.tzLater == null) return;
                            const s = p.dataset.tzLater;
                            delete p.dataset.tzLater;
                            p.setAttribute('src', s);
                        });
                    } else if (performance.now() < until) {
                        setTimeout(poll, 250);
                    } else {
                        _diagramWaits.delete(url);   // never drawn: its space stays empty
                    }
                });
            };
            setTimeout(poll, 250);
        }
        // The fallback above can still deliver the picture later; show it when it does.
        document.addEventListener('load', function (e) {
            const t = e.target;
            if (t && t.tagName === 'IMG' && t.classList.contains('tz-img-broken')) t.classList.remove('tz-img-broken');
        }, true);

        /**
         * The document as Markdown. Only reads: what is on the page is not changed by asking for it. Until after 0.33.8
         * it could first split lines that held a break of the browser's own. That lost a picture with words typed in
         * front of it, and before that lines of books and of code. Enter and paste put no break inside a line.
         * opts.flushActive: the focused line's text into the model first (the window's Save, close and tab change).
         */
        function getMarkdownContent(opts) {
            // Stage B: DocumentModel is save authority after flush / source read.
            if (state.mode === 'source') {
                const v = sourceEditor ? sourceEditor.value : '';
                if (opts && opts.flushActive === true && typeof syncModelFromSourceIfDirty === 'function') {
                    syncModelFromSourceIfDirty();
                }
                return v;
            }
            if (opts && opts.flushActive === true) {
                try { flushActiveBlockToRaw(); } catch (eF) {
                    window.tzLogException('flushActive getMarkdownContent', eF);
                }
            }
            // A book is read-only and its blocks are HTML, so there is nothing to serialise
            // back: the model is the document, full stop. Falling through would reach the
            // full-mount branch below, which rebuilds the model from whatever is mounted --
            // the same shape of mistake as windowing, with a whole novel at stake.
            if (DocumentModel.kind === 'epub') {
                return DocumentModel.toPlainText();
            }

            try {
                // Whenever the DOM holds only part of the document, the model is the
                // document and the DOM is a projection of it. That is true under
                // virtualisation and equally true under page windowing.
                //
                // This matters more than anything else in the windowing work: the full-mount
                // branch below rebuilds the model from the DOM when the counts differ, which
                // is right when the DOM really is everything and catastrophic when it is one
                // range of 400 blocks out of 3767. Saving would have written the window and
                // discarded the rest of the file.
                if (DocumentModel.virtEnabled || DocumentModel.partDrawn || pageWindowingActive()) {
                    DocumentModel.syncMountedToModel();
                    return DocumentModel.toMarkdown();
                }
                // Full mount: push each block into model (handles inserts/deletes not dual-written).
                if (editor) {
                    const blocks = editor.querySelectorAll('.block');
                    if (blocks.length) {
                        // If counts diverge (Enter/delete), rebuild model from DOM.
                        if (blocks.length !== DocumentModel.blocks.length) {
                            DocumentModel.rebuildFromFullDom();
                        } else {
                            for (let i = 0; i < blocks.length; i++) {
                                if (DocumentModel.modelIndexOfEl(blocks[i]) < 0) {
                                    blocks[i].setAttribute('data-model-index', String(i));
                                }
                                // Prefer live getBlockRaw for focused; attribute for rest after flush.
                                try {
                                    DocumentModel.setBlockRaw(i, getBlockRaw(blocks[i]));
                                } catch (e1) { window.tzLogException('text for saving, from the page', e1);
                                    DocumentModel.setBlockRaw(i, blocks[i].getAttribute('data-raw') || '');
                                }
                            }
                        }
                    }
                }
                return DocumentModel.toMarkdown();
            } catch (e2) {
                window.tzLogException('getMarkdownContent', e2);
                // Under virt / page windowing the DOM is a projection — walking it
                // is the old 1% save. Answer from the model, or fail.
                const partial = DocumentModel.virtEnabled || DocumentModel.partDrawn
                    || pageWindowingActive();
                if (partial) return DocumentModel.toMarkdown();
                const blocks = editor ? editor.querySelectorAll('.block') : [];
                const lines = [];
                for (let i = 0; i < blocks.length; i++) {
                    try { lines.push(coerceBlockRaw(getBlockRaw(blocks[i]))); }
                    catch (e3) { window.tzLogException('text for saving, line by line', e3); lines.push(blocks[i].getAttribute('data-raw') || ''); }
                }
                while (lines.length > 1 && !String(lines[lines.length - 1]).trim()) lines.pop();
                return lines.join('\n');
            }
        }

