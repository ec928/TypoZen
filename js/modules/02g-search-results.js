// TypoZen module: 02g-search-results.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// The results in the Search panel: a row for each line that has a match, with where it is and
// what it says. The panel around them (the box, options, history, keys) is 02b-search-panel.js.

        // How many rows to draw at a time. A search of a long book has tens of thousands: only those
        // round the current match are drawn, and more at either end as the list is scrolled.
        const SEARCH_ROWS_AT_A_TIME = 150;
        const NO_SEARCH_LIST = { sig: null, rows: [], from: 0, to: 0, current: -1 };

        // The list. `rows`: every row, { first, count, from, to, where }: the first match on a line
        // and how many, where the line is in `hay`, and what to call it. Rows `from` up to `to` are
        // drawn. `current`: the match shown as the current one.
        let _searchList = NO_SEARCH_LIST;

        /** The next search is to be listed afresh, whatever it is for. */
        function forgetSearchList() { _searchList = NO_SEARCH_LIST; }

        /**
         * Document line numbers for a list of ascending model-markdown offsets, in one
         * walk of the blocks.
         *
         * The obvious spelling -- markdownOffsetToBlock(off) then modelBlockStartLine(bi)
         * per row -- is O(blocks) twice per row. Stepping to match 4581 of a 3769-block
         * document therefore raised the render window to ~4650 rows and cost roughly 26
         * million iterations (each allocating a string, each calling linesInBlockRaw) on
         * every single , or . keypress. It looked like a hang because it very nearly was.
         *
         * Matches arrive in document order, so one pointer over the blocks answers all of
         * them: O(blocks + rows), ~8k iterations for the same search.
         *
         * `blockOf`, when given, is filled with the block each one is in.
         */
        function documentLinesForModelOffsets(offsets, blockOf) {
            const out = new Array(offsets.length);
            const blocks = DocumentModel.blocks
                ? DocumentModel.blocks : null;
            if (!blocks || !blocks.length) { out.fill(1); return out; }

            // Same surface as the offsets themselves: a book's are into its text.
            const book = DocumentModel.kind === 'epub';
            const rawOf = function (i) {
                return book ? DocumentModel.blockText(i)
                            : String(blocks[i].raw == null ? '' : blocks[i].raw);
            };
            let bi = 0;              // block under the pointer
            let pos = 0;             // char offset of that block's start
            let line = 1;            // document line of that block's start
            let raw = rawOf(0);
            let rawLen = raw.length;
            let within = 0;          // line breaks in that block, up to `counted`
            let counted = 0;

            for (let i = 0; i < offsets.length; i++) {
                const off = Math.max(0, offsets[i] | 0);
                // Offsets ascend, so the pointer only ever moves forward.
                while (bi < blocks.length - 1 && off > pos + rawLen) {
                    line += linesInBlockRaw(raw);
                    pos += rawLen + 1;          // +1 for the joining newline
                    bi++;
                    raw = rawOf(bi);
                    rawLen = raw.length;
                    within = counted = 0;
                }
                // Block start alone is wrong: a multi-line paragraph/chapter body would
                // label every hit with the first line of its block, while the status bar
                // (and the page) report the real line within the block. Count newlines from the
                // block start up to the match, going on from the match before.
                for (const lim = Math.min(Math.max(0, off - pos), rawLen); counted < lim; counted++) {
                    if (raw.charCodeAt(counted) === 10) within++;
                }
                out[i] = line + within;
                if (blockOf) blockOf[i] = bi;
            }
            return out;
        }

        /** 1-based document line for a model-surface match offset (same basis as status Ln). */
        function documentLineForModelOffset(offset) {
            const lines = documentLinesForModelOffsets([Math.max(0, offset | 0)]);
            return lines[0] | 0 || 1;
        }

        /**
         * Shows the results, or moves the current one: stepping through them changes a row or
         * two, never the list.
         */
        function updateSearchSidebar() {
            const list = document.getElementById('search-results-list');
            if (!list) return;
            // Listeners live on the containers, so they survive the rows being replaced.
            wireSearchResults(list);
            wireSearchResultKeys();
            wireSidebarSearch();
            updateSidebarSearchCount();
            const n = findState.matches.length;
            if (!findState.query || !n) {
                forgetSearchList();
                list.innerHTML = findState.query ? '<div class="search-none">No matches</div>' : '';
                return;
            }
            const sig = findState.query + '|' + n;
            if (_searchList.sig !== sig) {
                const surface = getFindHaystack();
                _searchList = { sig: sig, hay: surface.haystack || '', kind: surface.kind, map: surface.map, rows: [], from: 0, to: 0, current: -1 };
                findSearchRows();
                // Every number in a column as wide as the widest, so the text starts in one place.
                list.style.setProperty('--where-w', _searchList.rows.reduce(function (w, r) { return Math.max(w, String(r.where).length); }, 1) + 'ch');
                list.innerHTML = '';
            }
            showCurrentRow(list);
        }

        /** Puts the matches into rows, a line each. */
        function findSearchRows() {
            const L = _searchList, matches = findState.matches;
            for (let i = 0; i < matches.length;) {
                const first = i, at = lineBoundsAt(L.hay, matches[i++].start);
                while (i < matches.length && matches[i].start < at.end) i++;
                L.rows.push({ first: first, count: i - first, from: at.start, to: at.end });
            }
            placeSearchRows(L.rows);
        }

        /** Draws rows `from` up to `to`: at the end of those drawn, before them, or in their place. */
        function drawSearchRows(list, from, to) {
            const L = _searchList;
            from = Math.max(0, from);
            to = Math.min(L.rows.length, to);
            let html = '';
            for (let k = from; k < to; k++) {
                const row = L.rows[k];
                html += '<div class="search-item" data-i="' + row.first + '" title="' + escapeHtml(searchRowTip(row)) + '">' +
                    '<span class="search-line">' + row.where + '</span>' +
                    '<span class="search-text">' + searchRowText(row, -1) + '</span></div>';
            }
            for (const more of list.querySelectorAll('.search-more')) more.remove();
            const above = to === L.from, below = from === L.to, high = list.scrollHeight, at = list.scrollTop;
            if (list.firstChild && (above || below)) {
                list.insertAdjacentHTML(above ? 'afterbegin' : 'beforeend', html);
                L.from = Math.min(L.from, from);
                L.to = Math.max(L.to, to);
            } else {
                list.innerHTML = html;
                L.from = from;
                L.to = to;
                L.current = -1;
            }
            const before = L.from > 0 ? L.rows[L.from].first : 0;
            const after = L.to < L.rows.length ? findState.matches.length - L.rows[L.to].first : 0;
            if (before) list.insertAdjacentHTML('afterbegin', '<div class="search-item search-more">' + before + ' more</div>');
            if (after) list.insertAdjacentHTML('beforeend', '<div class="search-item search-more">' + after + ' more</div>');
            // What was in view stays there.
            if (above) list.scrollTop = at + list.scrollHeight - high;
        }

        /** More rows, after those drawn or before them, when there are any. */
        function drawMoreSearchRows(list, after) {
            const L = _searchList;
            if (after && L.to < L.rows.length) drawSearchRows(list, L.to, L.to + SEARCH_ROWS_AT_A_TIME);
            else if (!after && L.from > 0) drawSearchRows(list, L.from - SEARCH_ROWS_AT_A_TIME, L.from);
        }

        /**
         * Where each row is, in what the document is measured in: a PDF's page, how far through
         * a book, and the line of anything else, as the status bar counts them.
         */
        function placeSearchRows(rows) {
            const L = _searchList, at = rows.map(function (r) { return findState.matches[r.first].start; });
            const blocks = [];
            let where, unit = 'Line ';
            if (L.kind === 'pdf') {
                unit = 'Page ';
                where = at.map(window.tzPdfPageOfOffset);
            } else if (L.kind === 'source') {
                where = lineNumbersForOffsets(L.hay, at);
            } else if (L.kind === 'model') {
                where = documentLinesForModelOffsets(at, blocks);
                if (DocumentModel.kind === 'epub') {
                    unit = '';
                    where = blocks.map(function (b) { return Math.round(bookProgressOfBlock(b) * 100) + '%'; });
                }
            } else {
                where = at.map(function (off) { return modelBlockStartLine(blockIndexFromMap(L.map, off)); });
            }
            rows.forEach(function (row, i) {
                row.where = where[i];
                row.unit = unit;
                // Only a line of Markdown has marks to leave out; code between fences does not.
                row.markdown = L.kind === 'model' && blockIsMarkdown(blocks[i]);
            });
        }

        function searchRowTip(row) {
            return row.unit + row.where + (row.count > 1 ? ', ' + row.count + ' matches' : '');
        }

        // Set round each match before the Markdown is read, to find them again after it. (Private
        // characters; parseInline's own is U+E000.)
        const HIT_OPEN = '\uE010', HIT_CLOSE = '\uE011';
        const HIT_MARKS_RE = /[\uE010\uE011]/g;

        /**
         * What a row says, as HTML: the words round its first match, or round the current one
         * when that is in it, with every match in them picked out.
         */
        function searchRowText(row, current) {
            const L = _searchList, focus = current >= row.first && current < row.first + row.count ? current : row.first;
            // A line that is nothing but an image is shown as what it is, not as the Markdown for
            // it: the match is in the file's name, and is nowhere on the page.
            const img = imageOnlyLine(L.hay.substring(row.from, row.to));
            if (img) {
                return '<span class="search-badge"><span class="search-badge-icon" aria-hidden="true">\u{1F5BC}</span>' +
                    escapeHtml(imageBadgeLabel(img)) + '</span>';
            }
            // A paragraph can be a page long; a row shows two lines of it.
            const near = findState.matches[focus], from = Math.max(row.from, near.start - 600), to = Math.min(row.to, near.end + 600);
            let text = '', pos = from, focusNo = 0;
            for (let i = row.first; i < row.first + row.count; i++) {
                const m = findState.matches[i];
                if (m.start < from) continue;
                if (m.end > to) break;
                if (i < focus) focusNo++;
                text += L.hay.substring(pos, m.start) + HIT_OPEN + L.hay.substring(m.start, m.end) + HIT_CLOSE;
                pos = m.end;
            }
            text += L.hay.substring(pos, to);
            if (row.markdown) {
                const shown = shownTextOfLine(text);
                // A match in what is not shown, a link's address say: the line as it is written.
                if (shown.split(HIT_OPEN).length === text.split(HIT_OPEN).length) text = shown;
            }
            return cutRoundMatch(text.replace(/\s+/g, ' ').trim(), focusNo, focus === current, from > row.from);
        }

        /** A block whose text is Markdown: not a book's, nor code between fences. */
        function blockIsMarkdown(i) {
            const block = DocumentModel.kind === 'markdown' ? DocumentModel.blocks[i] : null;
            return !!block && !tzFenceOpen(String(block.raw || '').split('\n', 1)[0]);
        }

        /** A line of Markdown as Preview shows it; a table row as its cells. */
        function shownTextOfLine(text) {
            const bare = text.replace(HIT_MARKS_RE, '');
            if (/^\s*\|.*\|\s*$/.test(bare)) {
                text = text.replace(/\\?\|/g, function (m) { return m.length > 1 ? '|' : ' \u00B7 '; })
                    .replace(/^[\s\u00B7]+|[\s\u00B7]+$/g, '');
                return plainAndMarksFromMarkdown(text).plain;
            }
            // The mark before the line's own words may be on the far side of its marker.
            const pre = tzMarkerPrefix(bare);
            if (pre && text.indexOf(pre) === 0) text = lineParts(text).body;
            return plainAndMarksFromMarkdown(text).plain;
        }

        /** The part of a line a row has room for, from a few words before a match, as HTML. */
        function cutRoundMatch(text, focusNo, isCurrent, cutBefore) {
            let at = -1;
            for (let k = 0; k <= focusNo; k++) at = text.indexOf(HIT_OPEN, at + 1);
            let start = 0;
            if (at > 40) {
                start = at - 28;
                // At a word, not inside one.
                const word = text.substring(start, at).search(/\s\S/);
                if (word >= 0) start += word + 1;
            }
            // Not from inside a match before it.
            if (text.lastIndexOf(HIT_OPEN, start) > text.lastIndexOf(HIT_CLOSE, start)) start = text.lastIndexOf(HIT_OPEN, start);
            const end = Math.min(text.length, start + 200);
            const part = text.substring(start, end);
            let html = escapeHtml((start > 0 || cutBefore ? '\u2026' : '') + part), no = 0;
            const before = text.substring(0, start).split(HIT_OPEN).length - 1;
            html = html.replace(/\uE010([^\uE011]*)\uE011?/g, function (m, hit) {
                return '<strong' + (isCurrent && before + no++ === focusNo ? ' class="current"' : '') + '>' + hit + '</strong>';
            });
            return html.replace(HIT_MARKS_RE, '');
        }

        /** Lights the row the current match is in, and the match in it. */
        function showCurrentRow(list) {
            const L = _searchList, now = findState.index;
            const rowOf = function (i) {
                let lo = 0, hi = L.rows.length - 1;
                while (lo < hi) {
                    const mid = (lo + hi + 1) >> 1;
                    if (L.rows[mid].first <= i) lo = mid; else hi = mid - 1;
                }
                return lo;
            };
            const elOf = function (k) { return list.children[k - L.from + (L.from > 0 ? 1 : 0)]; };
            const paint = function (k, current) {
                if (k < L.from || k >= L.to) return;
                elOf(k).classList.toggle('active', current >= 0);
                elOf(k).querySelector('.search-text').innerHTML = searchRowText(L.rows[k], current);
            };
            const k = rowOf(Math.max(0, now));
            if (k === L.to || k === L.from - 1) drawMoreSearchRows(list, k === L.to);
            if (k < L.from || k >= L.to) drawSearchRows(list, k - 30, k - 30 + SEARCH_ROWS_AT_A_TIME);
            const was = L.current;
            L.current = now;
            if (was !== now) {
                if (was >= 0 && (now < 0 || rowOf(was) !== k)) paint(rowOf(was), -1);
                if (now >= 0) paint(k, now);
            }
            if (now >= 0) elOf(k).scrollIntoView({ block: 'nearest' });
        }

        /** One set of listeners for every row the list will ever hold. */
        function wireSearchResults(list) {
            if (list.__tzRowsWired) return;
            list.__tzRowsWired = true;
            list.addEventListener('click', function (e) {
                const item = e.target.closest('.search-item');
                if (!item) return;
                if (item.classList.contains('search-more')) { drawMoreSearchRows(list, item !== list.firstElementChild); return; }
                window.findJumpTo(parseInt(item.getAttribute('data-i'), 10));
                try { list.focus({ preventScroll: true }); } catch (eF) {}
            });
            list.addEventListener('scroll', function () {
                if (list.scrollTop + list.clientHeight >= list.scrollHeight - 200) drawMoreSearchRows(list, true);
                else if (list.scrollTop < 200) drawMoreSearchRows(list, false);
            }, { passive: true });
        }

        window.updateSearchSidebar = updateSearchSidebar;
