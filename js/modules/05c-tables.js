// TypoZen module: 05c-tables.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Tables: the Markdown as a model and back, the operations on it, and the caret in its cells.
// A table is one line of the document (one block), so an edit is one applyEdit.

        /** Split "| a | b |" into ["a","b"], tolerating missing outer pipes. */
        function splitTableRow(line) {
            let s = String(line == null ? '' : line).trim();
            if (s.indexOf('|') === 0) s = s.slice(1);
            if (/(^|[^\\])\|$/.test(s)) s = s.slice(0, -1);
            // "\|" is a pipe in the cell, not a new column. The model holds the plain pipe;
            // formatTableMarkdown and the serializer escape it again.
            return s.split(/(?<!\\)\|/).map(function (c) { return c.trim().replace(/\\\|/g, '|'); });
        }

        /** Markdown table -> { header, align, rows, cols }, or null if it isn't one. */
        function parseTableMarkdown(raw) {
            const lines = String(raw == null ? '' : raw)
                .split('\n')
                .map(function (l) { return l.trim(); })
                .filter(function (l) { return l.indexOf('|') === 0; });
            if (lines.length < 2) return null;

            const sepCells = splitTableRow(lines[1]);
            if (!sepCells.length) return null;
            const isSep = sepCells.every(function (c) { return /^:?-+:?$/.test(c); });
            if (!isSep) return null;

            const header = splitTableRow(lines[0]);
            const align = sepCells.map(function (c) {
                const l = c.charAt(0) === ':';
                const r = c.charAt(c.length - 1) === ':';
                if (l && r) return 'center';
                if (r) return 'right';
                if (l) return 'left';
                return '';
            });
            const rows = lines.slice(2).map(splitTableRow);

            let cols = Math.max(header.length, align.length);
            rows.forEach(function (r) { cols = Math.max(cols, r.length); });
            const pad = function (arr, fill) {
                const out = arr.slice(0, cols);
                while (out.length < cols) out.push(fill);
                return out;
            };
            return {
                header: pad(header, ''),
                align: pad(align, ''),
                rows: rows.map(function (r) { return pad(r, ''); }),
                cols: cols
            };
        }

        function tableAlignToSep(a) {
            if (a === 'center') return ':---:';
            if (a === 'right') return '---:';
            if (a === 'left') return ':---';
            return '---';
        }

        /** { header, align, rows } -> markdown. */
        function formatTableMarkdown(model) {
            if (!model) return '';
            const line = function (cells) {
                return '| ' + cells.map(function (c) { return String(c).replace(/\|/g, '\\|'); }).join(' | ') + ' |';
            };
            const out = [line(model.header), line(model.align.map(tableAlignToSep))];
            model.rows.forEach(function (r) { out.push(line(r)); });
            return out.join('\n');
        }

        /**
         * The model as Markdown, with every row that did not change exactly as it was written
         * in `prevRaw`, and the separator too. An edit to one cell changes that cell's row.
         */
        function formatTableKeeping(model, prevRaw) {
            const prev = parseTableMarkdown(prevRaw);
            if (!prev || !model) return formatTableMarkdown(model);
            const rowsWere = String(prevRaw).split('\n').filter(function (l) { return l.trim().indexOf('|') === 0; });
            const fresh = formatTableMarkdown(model).split('\n');
            const eq = function (a, b) { return JSON.stringify(a) === JSON.stringify(b); };
            // A changed row keeps each cell's own padding: only the cell that changed is rewritten.
            const rowKeeping = function (line, was, now, built) {
                if (was.length !== now.length) return built;
                const parts = line.split(/(?<!\\)\|/);
                const first = line.trim().indexOf('|') === 0 ? 1 : 0;
                for (let c = 0; c < now.length; c++) {
                    if (was[c] === now[c]) continue;
                    // Past the row's last cell, or on what follows its closing "|": a new row.
                    const closed = parts[parts.length - 1].trim() === '';
                    if (first + c >= parts.length - (closed ? 1 : 0)) return built;
                    const m = parts[first + c].match(/^(\s*)([\s\S]*?)(\s*)$/);
                    // An empty cell has no padding of its own to keep, so it gets the usual.
                    const empty = was[c] === '';
                    parts[first + c] = (empty ? ' ' : m[1]) + String(now[c]).replace(/\|/g, '\\|') + (empty ? ' ' : m[3]);
                }
                return parts.join('|');
            };
            const out = [rowKeeping(rowsWere[0], prev.header, model.header, fresh[0]),
                eq(model.align, prev.align) ? rowsWere[1] : fresh[1]];
            if (model.rows.length === prev.rows.length) {
                model.rows.forEach(function (row, i) { out.push(rowKeeping(rowsWere[i + 2], prev.rows[i], row, fresh[i + 2])); });
                return out.join('\n');
            }
            // A row added or removed: match each with the next one like it.
            let next = 0;
            model.rows.forEach(function (row, i) {
                let at = -1;
                for (let j = next; j < prev.rows.length; j++) { if (eq(row, prev.rows[j])) { at = j; break; } }
                if (at >= 0) { out.push(rowsWere[at + 2]); next = at + 1; }
                else out.push(fresh[i + 2]);
            });
            return out.join('\n');
        }

        /**
         * Table operations. rowIndex is -1 for the header row, 0..n-1 for body rows.
         * Every one returns a NEW model so callers can compare or discard.
         */
        function tableOp(model, op, rowIndex, colIndex, value) {
            if (!model) return null;
            const m = {
                header: model.header.slice(),
                align: model.align.slice(),
                rows: model.rows.map(function (r) { return r.slice(); }),
                cols: model.cols
            };
            const blankRow = function () {
                const r = [];
                for (let i = 0; i < m.cols; i++) r.push('');
                return r;
            };

            if (op === 'row_above' || op === 'row_below') {
                // A markdown table has one header. "Above" on that row means the new
                // blank row becomes the header and the old header becomes the first
                // body row. "Below" on the header still inserts the first body row.
                if (op === 'row_above' && rowIndex < 0) {
                    m.rows.unshift(m.header);
                    m.header = blankRow();
                    return m;
                }
                let at = rowIndex < 0 ? 0 : (op === 'row_below' ? rowIndex + 1 : rowIndex);
                if (at < 0) at = 0;
                if (at > m.rows.length) at = m.rows.length;
                m.rows.splice(at, 0, blankRow());
                return m;
            }
            if (op === 'row_delete') {
                if (rowIndex < 0) return m;          // never delete the header row
                if (!m.rows.length) return m;
                m.rows.splice(Math.min(rowIndex, m.rows.length - 1), 1);
                return m;
            }
            if (op === 'col_left' || op === 'col_right') {
                let at = op === 'col_right' ? colIndex + 1 : colIndex;
                if (at < 0) at = 0;
                if (at > m.cols) at = m.cols;
                m.header.splice(at, 0, '');
                m.align.splice(at, 0, '');
                m.rows.forEach(function (r) { r.splice(at, 0, ''); });
                m.cols += 1;
                return m;
            }
            if (op === 'col_delete') {
                if (m.cols <= 1) return m;           // a table needs at least one column
                const at = Math.max(0, Math.min(colIndex, m.cols - 1));
                m.header.splice(at, 1);
                m.align.splice(at, 1);
                m.rows.forEach(function (r) { r.splice(at, 1); });
                m.cols -= 1;
                return m;
            }
            if (op === 'align') {
                const at = Math.max(0, Math.min(colIndex, m.cols - 1));
                m.align[at] = value || '';
                return m;
            }
            return m;
        }

        /** The <td>/<th> holding the caret, or null. */
        function tableCellFromNode(node) {
            const el = node && node.nodeType === 1 ? node : (node ? node.parentElement : null);
            return el && el.closest ? el.closest('td, th') : null;
        }

        /** Table block under the caret plus the current cell, or null. */
        function getTableContext() {
            if (state.mode === 'source') return null;
            const sel = window.getSelection();
            const node = sel && sel.anchorNode;
            let block = node ? getAncestorBlock(node) : null;
            if (!block && currentActiveBlock) block = currentActiveBlock;
            if (!block) return null;

            const model = parseTableMarkdown(block.getAttribute('data-raw') || '');
            if (!model) return null;

            let rowIndex = -1;   // -1 = header row
            let colIndex = 0;
            const cell = tableCellFromNode(node);
            if (cell && block.contains(cell)) {
                const rowEl = cell.parentElement;
                colIndex = Array.prototype.indexOf.call(rowEl.children, cell);
                if (cell.tagName.toLowerCase() !== 'th') {
                    rowIndex = Array.prototype.indexOf.call(rowEl.parentElement.children, rowEl);
                }
            }
            return { block: block, model: model, rowIndex: rowIndex, colIndex: colIndex };
        }

        function tableCellAt(block, rowIndex, colIndex) {
            const table = block.querySelector('table');
            if (!table) return null;
            const clamp = function (list, i) {
                if (!list.length) return null;
                return list[Math.max(0, Math.min(i, list.length - 1))];
            };
            const tr = rowIndex < 0 ? null : clamp(table.querySelectorAll('tbody tr'), rowIndex);
            // The heading too when its last row has gone.
            return clamp(tr ? tr.querySelectorAll('td') : table.querySelectorAll('thead th'), colIndex);
        }

        /** The table under the caret becomes `next` (or stays as it is), and the caret goes to a cell. */
        function goToTableCell(ctx, row, col, next) {
            const i = DocumentModel.modelIndexOfEl(ctx.block), caret = { line: i, cell: [row, col] };
            if (next) applyEdit({ from: i, to: i, lines: [formatTableKeeping(next, ctx.block.getAttribute('data-raw'))], caret: caret });
            else placeCaret(caret);
            return true;
        }

        /** Apply a table operation to the table under the caret. The caret goes where the edit was. */
        function applyTableOp(op, value) {
            const ctx = getTableContext();
            if (!ctx) return false;
            const row = op === 'row_below' ? Math.max(0, ctx.rowIndex + 1) : ctx.rowIndex;
            const col = op === 'col_right' ? ctx.colIndex + 1 : op === 'col_delete' ? Math.max(0, ctx.colIndex - 1) : ctx.colIndex;
            return goToTableCell(ctx, row, col, tableOp(ctx.model, op, ctx.rowIndex, ctx.colIndex, value));
        }

        /** Tab goes along the row (back with Shift), Enter down the column (Ed, 2026-12-09). Past the last
         *  row the table grows one. False before the first cell, and outside a table. */
        function tableStep(key, back) {
            const ctx = getTableContext();
            if (!ctx) return false;
            let row = ctx.rowIndex + (key === 'Enter' ? 1 : 0), col = ctx.colIndex + (key === 'Enter' ? 0 : back ? -1 : 1);
            if (col >= ctx.model.cols) { col = 0; row++; }
            if (col < 0) { col = ctx.model.cols - 1; row--; }
            if (row < -1) return false;
            const last = ctx.model.rows.length - 1;
            return goToTableCell(ctx, row, col, row > last ? tableOp(ctx.model, 'row_below', last, 0, null) : null);
        }

        /** The caret into the same column of `row`, as near its present x as the text allows: on the
         *  first line going down, the last line going up. */
        function tableCaretToRow(cell, row, down) {
            const sel = window.getSelection(), col = Array.prototype.indexOf.call(cell.parentElement.children, cell);
            const target = row.children[Math.min(col, row.children.length - 1)];
            const at = caretBox(sel.anchorNode, sel.anchorOffset), x = at ? at.left : cell.getBoundingClientRect().left;
            const all = document.createRange();
            all.selectNodeContents(target);
            const lines = Array.prototype.filter.call(all.getClientRects(), function (r) { return r.height > 0; });
            const line = lines[down ? 0 : lines.length - 1], box = target.getBoundingClientRect();
            const hit = line && document.caretRangeFromPoint(Math.max(box.left + 1, Math.min(x, box.right - 1)), line.top + line.height / 2);
            if (hit && tableCellFromNode(hit.startContainer) === target) selectPoint(hit.startContainer, hit.startOffset);
            else selectPoint(target, down ? 0 : target.childNodes.length);
        }

        function takeStrayAroundTable(block) {
            // Anything in the block that is not a cell. The browser parks the caret
            // there once Arrow Down has left the last row, and it will also insert
            // the typed letters inside the table but outside td/th. Cell text stays.
            let text = '';
            function absorb(node) {
                if (!node || !node.parentNode) return;
                if (node.nodeType === 3) {
                    // The line break the table is drawn with stays: places in it are counted with it (renderMarkdownTable).
                    const said = node.nodeValue || '';
                    text += said;
                    if (said.indexOf('\n') >= 0) { if (said !== '\n') node.nodeValue = '\n'; return; }
                } else text += node.textContent || '';
                node.parentNode.removeChild(node);
            }
            function walkStray(parent) {
                const kids = Array.prototype.slice.call(parent.childNodes);
                for (let i = 0; i < kids.length; i++) {
                    const n = kids[i];
                    if (n.nodeType === 3) { absorb(n); continue; }
                    if (n.nodeType !== 1) continue;
                    const tag = n.tagName;
                    if (tag === 'TD' || tag === 'TH') continue;
                    if (tag === 'TABLE' || tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT'
                        || tag === 'TR' || tag === 'COLGROUP' || tag === 'COL'
                        || (n.classList && n.classList.contains('table-wrapper'))) {
                        walkStray(n);
                        continue;
                    }
                    absorb(n);
                }
            }
            walkStray(block);
            return String(text).replace(/\u00a0/g, ' ').replace(/[\u200B\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
        }

        /** Does the range start in one table cell and end in another? */
        function rangeCrossesTableCells(range) {
            const cellOf = function (n) {
                const el = n && (n.nodeType === 1 ? n : n.parentElement);
                return el && el.closest ? el.closest('td, th') : null;
            };
            const a = cellOf(range.startContainer), b = cellOf(range.endContainer);
            return !!((a || b) && a !== b);
        }

        /** A selection across a table's cells empties them. The browser took the table apart. False: it is not one. */
        function emptyCells() {
            const sel = window.getSelection(), range = sel.rangeCount && sel.getRangeAt(0), block = range && !range.collapsed && getAncestorBlock(range.startContainer);
            if (!block || !rangeCrossesTableCells(range) || !block.contains(range.endContainer)) return false;
            editStep(function () {
                expectTyping(range, '');
                const cells = Array.from(block.querySelectorAll('td, th')).filter(function (c) { return range.intersectsNode(c); }), parts = cells.map(function (c) {
                    const part = document.createRange();
                    part.selectNodeContents(c);
                    if (c.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
                    if (c.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
                    return part;
                });
                parts.forEach(function (part) { part.deleteContents(); });
                if (parts.length) selectPoint(parts[0].startContainer, parts[0].startOffset);
                takeTyping(block);
            });
            return true;
        }

        /** A line break in a cell, in place of a selection there. The page gets it here, not from the browser. */
        function breakInCell(range) {
            editStep(function () {
                if (makeRoom(whereIs({ typed: true }))) range = window.getSelection().getRangeAt(0);
                expectTyping(range, '<br>', true);
                range.deleteContents();
                insertCellBreak(range);
                takeTyping(getAncestorBlock(range.startContainer));
            });
        }

        /** A line break at the caret in a cell, saved as "<br>". At the very end of a cell a break shows no
         *  new line until something follows it, so a placeholder <br> (the browser's own kind, saved as
         *  nothing) holds the empty line for the caret. */
        function insertCellBreak(range) {
            const br = document.createElement('br');
            br.setAttribute('data-md-br', '<br>');
            range.insertNode(br);
            let after = br.nextSibling;
            while (after && after.nodeType === 3 && !after.nodeValue) after = after.nextSibling;
            if (!after) br.parentNode.appendChild(document.createElement('br'));
            range.setStartAfter(br);
            range.collapse(true);
            selectRange(range);
        }

        // A click on a table's border, in the gap under it, or in the empty page below it left the caret
        // in the table but in no cell. The empty page is the wrapper, not the editor; and the browser
        // places its caret on mouseup, so the way out runs after that.
        (function () {
            const surface = document.getElementById('editor-wrapper') || editor;
            const beside = function (e) {
                if (e.button !== 0 || e.shiftKey || state.mode === 'source' || !e.target.closest) return null;
                if (e.target.closest('#source-cm, #tablePop, #selPop, #linkPop, #findBar, td, th')) return null;
                const on = e.target.closest('#editor .block'), last = editor.querySelector('.block:last-of-type');
                const block = on || (last && e.clientY >= last.getBoundingClientRect().bottom - 2 ? last : null);
                return block && block.querySelector('table') ? block : null;
            };
            surface.addEventListener('mousedown', function (e) { if (beside(e)) e.preventDefault(); }, true);
            surface.addEventListener('mouseup', function (e) {
                const block = beside(e);
                if (!block) return;
                const box = block.getBoundingClientRect(), down = e.clientY >= box.top + box.height / 2;
                laterHere(function () { if (window.getSelection().isCollapsed) leaveTable(block, down); }, 0);
            }, true);
        })();

        // ---- The table bar, and tables wider than the page -------------------------------

        document.addEventListener('selectionchange', tablePopSoon);
        function tablePopSoon() {
            if (_tablePopTimer) clearTimeout(_tablePopTimer);
            _tablePopTimer = setTimeout(checkTablePop, 50);
        }
        /** The page moved or changed under the bar: it goes, and comes back beside the caret's table if that is on screen. */
        function tablePopMoved() {
            hideTablePop();
            tablePopSoon();
        }

        function checkTablePop() {
            if (state.mode !== 'wysiwyg') {
                hideTablePop();
                return;
            }
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) {
                hideTablePop();
                return;
            }
            const node = sel.anchorNode;
            if (!node) {
                hideTablePop();
                return;
            }

            const el = node.nodeType === 3 ? node.parentElement : node;
            const td = el.closest('td, th');
            const table = el.closest('table');
            
            if (td && table && table.closest('#editor') && lineInView(td)) {
                showTablePop(table, td);
            } else {
                hideTablePop();
            }
        }

        function showTablePop(table, td) {
            const pop = document.getElementById('tablePop');
            if (!pop) return;

            const ae = document.activeElement;
            if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' && ae.id !== 'sourceEditor')) {
                hideTablePop(); return;
            }

            // Not while the user is in the sidebar or the find bar. This was copied from
            // showSelPop(anchor), where `anchor` is the triggering event -- here it was never
            // declared, so every call threw a ReferenceError and the table toolbar had not
            // appeared at all since 0.13.15. There is no event here; focus says the same.
            if (ae && ae.closest && (ae.closest('#sidebar') || ae.closest('.title-bar') || ae.closest('#findBar'))) {
                hideTablePop(); return;
            }

            // Mutual exclusivity with selPop
            hideSelPop();

            pop.style.display = 'block';

            // Active state indication for alignment
            const align = td ? td.style.textAlign : '';
            const btnLeft = document.getElementById('tblPopAlignLeft');
            const btnCenter = document.getElementById('tblPopAlignCenter');
            const btnRight = document.getElementById('tblPopAlignRight');
            if (btnLeft) btnLeft.classList.toggle('active', align === 'left');
            if (btnCenter) btnCenter.classList.toggle('active', align === 'center');
            if (btnRight) btnRight.classList.toggle('active', align === 'right');

            const rect = table.getBoundingClientRect();
            const hz = (typeof getComputedStyle !== 'undefined') ? 
                (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--host-zoom')) || 1) : 1;

            const popHeight = pop.offsetHeight || 40;
            
            // Position above the table by default
            let top = (rect.top - popHeight - 8) / hz;
            let left = rect.left / hz;

            if (top < 4) {
                top = (rect.bottom + 8) / hz;
            }

            pop.style.top = top + 'px';
            pop.style.left = left + 'px';
        }

        function hideTablePop() {
            const pop = document.getElementById('tablePop');
            if (pop) pop.style.display = 'none';
        }

        setTimeout(() => {
            const binds = {
                'tblPopRowAbove': 'table:row_above',
                'tblPopRowBelow': 'table:row_below',
                'tblPopRowDel': 'table:row_delete',
                'tblPopColLeft': 'table:col_left',
                'tblPopColRight': 'table:col_right',
                'tblPopColDel': 'table:col_delete',
                'tblPopAlignLeft': 'table:align:left',
                'tblPopAlignCenter': 'table:align:center',
                'tblPopAlignRight': 'table:align:right'
            };

            for (const id in binds) {
                const btn = document.getElementById(id);
                if (btn) {
                    btn.addEventListener('mousedown', function(e) { e.preventDefault(); }); // prevent losing focus
                    btn.addEventListener('click', function(e) {
                        e.preventDefault();
                        const sel = window.getSelection();
                        if (sel && sel.anchorNode) {
                            const cmd = binds[id];
                            const spec = cmd.substring(6).split(':');
                            applyTableOp(spec[0], spec.length > 1 ? spec[1] : null);
                        }
                    });
                }
            }

            // New line in cell: what Shift+Enter does, on a button so it can be found
            // (Ed, 2026-12-09). Selected text in the cell is replaced, as typing would.
            const brBtn = document.getElementById('tblPopLineBreak');
            if (brBtn) {
                brBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
                brBtn.addEventListener('click', function (e) {
                    e.preventDefault();
                    const sel = window.getSelection();
                    if (!sel || !sel.rangeCount) return;
                    const r = sel.getRangeAt(0);
                    const cellOf = function (n) { const el = n && (n.nodeType === 1 ? n : n.parentElement); return el && el.closest ? el.closest('td, th') : null; };
                    const cell = cellOf(r.startContainer);
                    if (cell && cellOf(r.endContainer) === cell && cell.closest('#editor .block')) breakInCell(r);
                });
            }
        }, 1000);


        function checkWideTables() {
            if (!isPaginatedLayout()) return;
            const wrappers = document.querySelectorAll('#editor.page-mode .table-wrapper');
            for (let i = 0; i < wrappers.length; i++) {
                const w = wrappers[i];
                const cw = w.clientWidth;
                if (cw === 0) continue;
                
                // Read from a clean layout, never dirty the DOM before measuring!
                if (w.classList.contains('is-wide')) {
                    const t = w.querySelector('.zen-table');
                    if (t && t.offsetWidth <= cw) w.classList.remove('is-wide');
                } else {
                    if (w.scrollWidth > cw + 2) w.classList.add('is-wide');
                }
            }
        }


        // ---- A row's cells ------------------------------------------------------------------

        function splitRawTableRow(line) {
            let s = String(line).trim();
            if (s.charAt(0) === '|') s = s.slice(1);
            if (s.length && s.charAt(s.length - 1) === '|' && s.charAt(s.length - 2) !== '\\') s = s.slice(0, -1);
            const cells = [];
            let cur = '';
            for (let i = 0; i < s.length; i++) {
                const ch = s.charAt(i);
                if (ch === '\\' && s.charAt(i + 1) === '|') { cur += '\\|'; i++; continue; }
                if (ch === '|') { cells.push(cur.trim()); cur = ''; continue; }
                cur += ch;
            }
            cells.push(cur.trim());
            return cells;
        }
        function joinTableRow(cells) { return '| ' + cells.join(' | ') + ' |'; }
        function escapeCellPipes(md) { return String(md).replace(/(?<!\\)\|/g, '\\|'); }

        /** Cells of a rendered table block, in order: { row, col, start, len, el }. Row 0 is the header. */
        function tableCellMap(el) {
            const out = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
            // One count from start to end: from the start for every cell, a table of 2,000 rows took 0.7 s, and 4,000 four times that.
            let row = -1, col = 0, at = 0;
            for (let n; (n = walk.nextNode());) {
                if (n.nodeType === 3) at += n.nodeValue.length;
                else if (n.tagName === 'TR') { row++; col = 0; }
                else if (/^T[DH]$/.test(n.tagName)) out.push({ row: row, col: col++, start: at, len: (n.textContent || '').length, el: n });
            }
            return out;
        }

        /**
         * One end of a delete inside a table. side 'end': everything before visible offset
         * `off` goes (rows before the end row; in the end row, cells before it emptied and
         * the start of its cell). side 'start': everything after `off` goes. Returns the new
         * table Markdown, or '' when nothing of it is left, or null if it cannot be read.
         */
        function trimTableAt(raw, off, side) {
            const lines = String(raw).split('\n');
            if (lines.length < 2 || !/^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(lines[1])) return null;
            const el = document.createElement('div');
            el.className = 'block';
            renderBlockPreview(el, raw);
            const map = tableCellMap(el);
            if (!map.length) return null;
            const nRows = map[map.length - 1].row + 1;
            if (nRows !== lines.length - 1) return null;            // header + body rows, separator not rendered
            let hit = null;
            if (side === 'end') {
                hit = map.find(function (m) { return off >= m.start && off <= m.start + m.len; })
                    || map.find(function (m) { return m.start >= off; });
                if (!hit) return '';                                 // ends after the last cell: the table goes
            } else {
                for (let i = map.length - 1; i >= 0; i--) {
                    if (off >= map[i].start) { hit = map[i]; break; }
                }
                if (!hit) return '';                                 // starts before the first cell: the table goes
            }
            const inCell = Math.max(0, Math.min(off - hit.start, hit.len));
            const rawLineOf = function (r) { return r === 0 ? 0 : r + 1; };
            const rows = [];
            for (let r = 0; r < nRows; r++) rows.push(splitRawTableRow(lines[rawLineOf(r)]));
            const cellPart = function (cellRaw, a, b) {
                const m = partialLineMarkdown(cellRaw, a, b);
                if (m != null) return escapeCellPipes(m);
                const v = (function () { const d = document.createElement('div'); d.className = 'block'; renderBlockPreview(d, cellRaw); return d.textContent || ''; })();
                return escapeCellPipes(v.slice(a, b));
            };
            const out = [];
            if (side === 'end') {
                for (let r = 0; r < nRows; r++) {
                    if (r < hit.row) {
                        if (r === 0) out.push(joinTableRow(rows[0].map(function () { return ''; })));   // the header stays, emptied
                        continue;
                    }
                    if (r === hit.row) {
                        const cells = rows[r].slice();
                        for (let c = 0; c < cells.length; c++) {
                            if (c < hit.col) cells[c] = '';
                            else if (c === hit.col) cells[c] = cellPart(cells[c], inCell, hit.len);
                        }
                        out.push(joinTableRow(cells));
                    } else {
                        out.push(lines[rawLineOf(r)]);
                    }
                    if (r === 0) out.push(lines[1]);
                }
                if (hit.row > 0) out.splice(1, 0, lines[1]);
            } else {
                for (let r = 0; r <= hit.row; r++) {
                    if (r < hit.row) { out.push(lines[rawLineOf(r)]); }
                    else {
                        const cells = rows[r].slice();
                        for (let c = 0; c < cells.length; c++) {
                            if (c > hit.col) cells[c] = '';
                            else if (c === hit.col) cells[c] = cellPart(cells[c], 0, inCell);
                        }
                        out.push(joinTableRow(cells));
                    }
                    if (r === 0) out.push(lines[1]);
                }
            }
            return out.join('\n');
        }

