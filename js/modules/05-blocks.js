// TypoZen module: 05-blocks.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// A line of Markdown and its element on the page: made, drawn, and read back after typing.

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
            try {
                const active = document.activeElement;
                if (active === block || (block.contains && block.contains(active))) return true;
                if (editor && editor.contains && editor.contains(active)) {
                    const sel = window.getSelection();
                    if (sel && sel.anchorNode && block.contains(sel.anchorNode)) return true;
                }
            } catch (e) {}
            return false;
        }

        // Removed: isTableBlock. Nothing called it -- the places that ask whether a block
        // is a table ask the narrower question they actually need (serialisation checks
        // for a <table> child, the epub renderer walks one it already has).

        /**
         * One edit flag for every block type.
         *
         * data-raw is canonical until a real edit (input / composition / explicit mark).
         * A caret click alone must not re-serialize DOM → markdown: that round-trip is
         * lossy for tables, quotes, fences, lists, emphasis style, etc., and used to
         * flip Saved → Unsaved with no typing. Type-specific guards (table-edit,
         * quote-edit) collapsed into this.
         */
        const BLOCK_EDITED_ATTR = 'data-tz-edited';

        function markBlockEdited(block) {
            if (!block) return;
            try { block.setAttribute(BLOCK_EDITED_ATTR, '1'); } catch (e) {}
            // A block's text is about to change, so the bookmark fingerprint cache built
            // from the old raws is no longer the document. Cheap: it only drops a reference.
            try {
                invalidateMarkCaches();
            } catch (eM) {}
        }

        function blockWasEdited(block) {
            if (!block) return false;
            try {
                if (block.getAttribute(BLOCK_EDITED_ATTR) === '1') return true;
                // Legacy in-session flags from the table/quote-only era
                if (block.getAttribute('data-tz-table-edit') === '1') return true;
                if (block.getAttribute('data-tz-quote-edit') === '1') return true;
            } catch (e) {}
            return false;
        }

        /**
         * Serialize one block's live DOM to markdown storage form (no write).
         * Shared by input sync, flush, and focused getBlockRaw.
         */
        function serializeBlockDomToRaw(block) {
            if (!block) return '';
            try {
                // Always tree-walk (blockHtmlToMarkdown). Joining child innerText used to
                // strip nested ** / * / ~~ after toolbar or contenteditable splits.
                const md = coerceBlockRaw(blockHtmlToMarkdown(block));
                return isScratchHintText(md) ? '' : md;
            } catch (e) {
                const fb = coerceBlockRaw(block.getAttribute('data-raw') || block.innerText || '');
                return isScratchHintText(fb) ? '' : fb;
            }
        }

        /**
         * Phase 1 invariant: write live DOM → data-raw for the active/focused block
         * only after a real edit. Caret-only visits leave data-raw alone.
         * Call before host serialize, mode switch to Source, or any leave-Preview path
         * (no-op when nothing was edited — stored raw is already correct).
         */
        function flushActiveBlockToRaw() {
            if (state.mode === 'source') return;
            if (!editor) return;
            try {
                let blk = null;
                const sel = window.getSelection();
                if (sel && sel.anchorNode) blk = getAncestorBlock(sel.anchorNode);
                if (!blk) blk = currentActiveBlock;
                if (!blk || !editor.contains(blk)) return;
                if (!blockWasEdited(blk)) return;
                const raw = serializeBlockDomToRaw(blk);
                blk.setAttribute('data-raw', raw);
                setBlockListIndentAttr(blk, raw);
                try { blk.setAttribute('data-tz-dirty', '1'); } catch (e3) {}
                try { DocumentModel.syncElToModel(blk); } catch (e4) {}
                _contentCache = null;
                try { syncScratchEmpty(); } catch (e5) {}
            } catch (e) {
                try { window.tzLogException('flushActiveBlockToRaw', e); } catch (eL) {}
            }
        }

        /**
         * Read markdown for a block.
         * Unfocused → data-raw. Focused without edit → data-raw (click is not a rewrite).
         * Focused after edit → live DOM serialize. No "longer wins" length heuristic.
         */
        function getBlockRaw(block) {
            if (!block) return '';
            const focusedHere = isBlockFocused(block);
            const raw = block.getAttribute('data-raw');
            // Images never appear in innerText. Fewer <img>s than data-raw ⇒ deleted image.
            if (raw != null && raw !== '' && countMdImages(raw) > block.querySelectorAll('img').length) {
                try { return normalizeBlockRaw(blockHtmlToMarkdown(block)); } catch (e) {}
            }
            // Focused + real edit: DOM is the live surface.
            // Focused + caret only (or unfocused): data-raw is canonical.
            if (focusedHere && blockWasEdited(block)) {
                return normalizeBlockRaw(serializeBlockDomToRaw(block));
            }
            if (raw != null && raw !== '') return normalizeBlockRaw(raw);
            // data-raw="" is a real empty block. Do not fall through to innerText:
            // Chromium includes CSS ::before, and the old scratch hint lived on
            // .block::before (the 10px gutter), so a tab switch saved that sentence
            // as the document.
            if (raw != null) return '';
            if (focusedHere) {
                const live = normalizeBlockRaw(serializeBlockDomToRaw(block));
                return isScratchHintText(live) ? '' : live;
            }
            const fromDom = String(block.innerText || '').replace(/\u00a0/g, ' ');
            if (isScratchHintText(fromDom)) return '';
            if (fromDom.trim()) return normalizeBlockRaw(fromDom);
            return '';
        }

        function writeBlockRaw(block, raw) {
            raw = coerceBlockRaw(raw);
            // Same reason as markBlockEdited: this rewrites a block's text, so the
            // fingerprints cached for bookmark resolution describe the previous document.
            try {
                invalidateMarkCaches();
            } catch (eM) {}
            block.setAttribute('data-raw', raw);
            try { block.removeAttribute('data-tz-dirty'); } catch (e0) {}
            setBlockListIndentAttr(block, raw);
            renderBlockPreview(block, raw);
            // Stage A dual-write: model tracks the same raw as the attribute.
            try { syncScratchEmpty(); } catch (eSc) {}
            try {
                let mi = DocumentModel.modelIndexOfEl(block);
                if (mi < 0 && editor && block.parentNode === editor) {
                    const all = editor.querySelectorAll('.block');
                    mi = Array.prototype.indexOf.call(all, block);
                    if (mi >= 0) block.setAttribute('data-model-index', String(mi));
                }
                if (mi >= 0) DocumentModel.setBlockRaw(mi, raw);
            } catch (eM) {}
        }

        /**
         * Best-effort markdown for a block. Never prefer empty over DOM text — multi-select
         * and toolbar focus-steal often blank data-raw while <p>/<h1> still show text.
         */
        function readBlockRawSafe(block) {
            if (!block) return '';
            let attr = block.getAttribute('data-raw');
            if (attr != null && String(attr).trim()) return coerceBlockRaw(attr);
            try {
                const fromGet = getBlockRaw(block);
                if (fromGet != null && String(fromGet).trim()) return coerceBlockRaw(fromGet);
            } catch (e) {}
            try {
                const fromMd = blockHtmlToMarkdown(block);
                if (fromMd != null && String(fromMd).trim()) return coerceBlockRaw(fromMd);
            } catch (e2) {}
            try {
                const fromText = (block.innerText || block.textContent || '').replace(/\u00a0/g, ' ');
                if (String(fromText).trim()) return coerceBlockRaw(fromText);
            } catch (e3) {}
            return coerceBlockRaw(attr != null ? attr : '');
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
                    if (currentOffset + len >= targetOffset) {
                        hit = { node: node, offset: targetOffset - currentOffset, before: false };
                    } else {
                        currentOffset += len;
                    }
                } else if (node.nodeName === 'BR') {
                    if (currentOffset >= targetOffset) {
                        hit = { node: node, offset: 0, before: true };
                    } else {
                        currentOffset += 1;
                    }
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
                // No text to land in: an empty line, or a picture, whose start is before it.
                const pic = targetOffset === 0 && !/\S/.test(el.textContent || '') ? el.querySelector('img') : null;
                range.selectNodeContents((pic && pic.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6')) || el);
                range.collapse(!!pic);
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
            try {
                if (!block || state.mode === 'source') return;
                if (state.typewriterMode) { applyTypewriterScroll(true); return; }
                const container = mainContainer;
                if (!container) return;

                const cRect = container.getBoundingClientRect();
                const bRect = block.getBoundingClientRect();
                // Pages (2-Col, two-page): the view does not scroll, it turns. A caret on a page
                // not on screen -- after a long paste it is pages on -- turns to that page
                // (Ed, 2026-11-26: the view stayed on the old page).
                if (isPaginatedLayout()) {
                    let q = bRect;
                    try {
                        const s = window.getSelection();
                        if (s && s.rangeCount && block.contains(s.anchorNode)) {
                            const r = s.getRangeAt(0).cloneRange(); r.collapse(true);
                            q = r.getClientRects()[0] || bRect;
                        }
                    } catch (eQ) {}
                    const off = q.right <= cRect.left || q.left >= cRect.right || q.bottom <= cRect.top || q.top >= cRect.bottom;
                    if (off && PageMap.gotoLocal) {
                        const lp = twoColPageOfElement(block);
                        if (lp != null) PageMap.gotoLocal(lp);
                    }
                    return;
                }
                const margin = 28;   // a little breathing room, not flush against the edge

                if (bRect.bottom > cRect.bottom - margin) {
                    container.scrollTop += bRect.bottom - (cRect.bottom - margin);
                } else if (bRect.top < cRect.top + margin) {
                    container.scrollTop -= (cRect.top + margin) - bRect.top;
                }
            } catch (e) {}
        }

        /**
         * The Markdown for a block after an edit: what was edited, and the rest of the line as
         * it was written.
         *
         * blockDomToMarkdown rebuilds a line from what is on screen, and the screen does not
         * hold everything the line says (a run of spaces, a marker's spacing, a form nobody
         * has thought of yet). So this works out what the edit actually changed, by comparing
         * with what the same line gives before the edit, and applies only that to the original.
         * If the screen did not change, neither does the line. This is what kept the next
         * "lost on any edit" bug from needing its own fix (2026-10-30).
         */
        function blockHtmlToMarkdown(block) {
            const out = blockDomToMarkdown(block);
            try {
                const raw = block.getAttribute('data-raw');
                if (!raw || raw === out) { block._tzSaid = { raw: out, out: out }; return out; }
                if (DocumentModel.kind === 'epub') return out;
                // A long file is on screen as plain text before it is formatted; compare like with like.
                // Against the formatted line, a save in that moment lost a line's leading spaces.
                const plain = block.hasAttribute('data-tz-paint') && !block.firstElementChild;
                // Typed since it was last drawn: what the screen said when this Markdown was made from
                // it, not a fresh drawing of it. A line of only spaces draws as an empty one, so its
                // spaces counted as newly typed at every key and every word count, and were added
                // again each time (two spaces and two Backspaces saved up to seven, 2026-12-24).
                const said = block._tzSaid;       // forgotten when the line is redrawn (renderBlockPreview)
                const before = said && said.raw === raw ? said.out : blockDomToMarkdown(createPreviewBlockEl(raw, plain));
                const next = before === raw ? out       // the screen holds the whole line: nothing to keep
                    : before === out ? raw              // the screen did not change
                    : applyEditToRaw(raw, before, out);
                block._tzSaid = { raw: next, out: out };
                return next;
            } catch (e) { return out; }
        }

        /**
         * Apply the change from `before` to `after` onto `raw`, where `before` is what the
         * serializer makes of `raw`. Only where the two agree can a position in one be read as
         * a position in the other; an edit inside the part they disagree on takes `after`.
         */
        function applyEditToRaw(raw, before, after) {
            // A no-break space in the line comes back from the screen as a space (the rebuild
            // turns them all to spaces, because Chromium puts them in as you type a run of
            // spaces). One character for one, so positions still agree there: count it as the
            // same character. Otherwise an edit between two of them saved the line "as shown",
            // every no-break space in it a space (text pasted from Word or a web page; 190
            // lines in 22 of a real user's files, 2026-12-08).
            const sameCh = function (r, b) { return r === b || (r === '\u00A0' && b === ' '); };
            let same = 0;
            while (same < raw.length && same < before.length && sameCh(raw[same], before[same])) same++;
            let sameEnd = 0;
            while (sameEnd < raw.length - same && sameEnd < before.length - same
                && sameCh(raw[raw.length - 1 - sameEnd], before[before.length - 1 - sameEnd])) sameEnd++;
            let from = 0;
            while (from < before.length && from < after.length && before[from] === after[from]) from++;
            let tail = 0;
            while (tail < before.length - from && tail < after.length - from
                && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
            const to = before.length - tail;
            const typed = after.slice(from, after.length - tail);
            if (to <= same) return raw.slice(0, from) + typed + raw.slice(to);
            if (from >= before.length - sameEnd) {
                const shift = raw.length - before.length;
                return raw.slice(0, from + shift) + typed + raw.slice(to + shift);
            }
            try { console.warn('[TypoZen] edit inside text the screen does not show; saved as shown'); } catch (e) {}
            return after;
        }

        /** The line from the screen, without the markers boldAcrossLines drew it with. */
        function blockDomToMarkdown(block) {
            let out = blockDomRebuild(block);
            if (!block || !block.hasAttribute || typeof out !== 'string') return out;
            if (block.hasAttribute('data-md-bold-pre')) {
                const at = out.indexOf('**');
                if (at >= 0) out = out.slice(0, at) + out.slice(at + 2);
            }
            if (block.hasAttribute('data-md-bold-post')) {
                const at = out.lastIndexOf('**');
                if (at >= 0) out = out.slice(0, at) + out.slice(at + 2);
            }
            return out;
        }

        function blockDomRebuild(block) {
            // Nest level is not in the DOM list structure — keep it from the block attribute / prior data-raw
            let indentLevel = 0;
            const attr = block && block.getAttribute('data-list-indent');
            if (attr != null && attr !== '') {
                indentLevel = parseInt(attr, 10) || 0;
            } else if (block) {
                const prevRaw = block.getAttribute('data-raw');
                const prevP = parseListLine(prevRaw);
                if (prevP) indentLevel = prevP.indent;
            }
            // The line's own marker and indent, unless its level changed: an edit must not turn
            // "   * item" into "  - item", and 3 spaces under "1." is what nests it there.
            const rawForList = block ? block.getAttribute('data-raw') : null;
            const parsedForList = parseListLine(rawForList);
            const pad = parsedForList && parsedForList.indent === indentLevel
                ? String(rawForList).match(/^[ \t]*/)[0] : listIndentPad(indentLevel);
            const bulletMatch = parsedForList ? String(rawForList).match(/^[ \t]*([-*+])(\s+)/) : null;
            const bullet = bulletMatch ? bulletMatch[1] : '-';
            const bulletGap = bulletMatch ? bulletMatch[2] : ' ';
            const olGapMatch = parsedForList ? String(rawForList).match(/^[ \t]*\d+\.(\s*)/) : null;
            const olGap = olGapMatch ? olGapMatch[1] : ' ';
            // A space typed at the start of the text, after the marker. Markdown gives it no meaning, and
            // the marker's own spacing read it back from the last save and added it again: two typed
            // spaces were four, then eight, and every letter after that added more (0.33.5).
            const afterMarker = (body) => String(body).replace(/^[ \t]+/, '');
            // Headings and quotes keep their own marker spacing, and "## closed ##" its close.
            const wasRaw = String(rawForList == null ? '' : rawForList);
            const headingAs = function (level, body) {
                const m = wasRaw.match(new RegExp('^#{' + level + '}(\\s+)'));
                // The close is not on screen, so the drawing says what it was (renderBlockPreview). Read from
                // the line, a "#" just typed counted as one: "## Issue #42" was saved "## Issue #42 #".
                const drawn = m && block.querySelector('[data-md-close]');
                return coerceBlockRaw('#'.repeat(level) + (m ? m[1] : ' ') + afterMarker(body) + (drawn ? drawn.getAttribute('data-md-close') : ''));
            };

            let clone = block.cloneNode(true);
            // Tree walk preserves nested marks. The old order (em → strong → del) used
            // innerText on outer tags, so <strong><del>x</del></strong> became **x** and
            // strikethrough vanished when Preview → Source / flush. Walk children first.
            function keptSource(node, name) {
                const v = node.getAttribute(name);
                if (!v) return '';
                try { return decodeURIComponent(v); } catch (e) { return ''; }
            }
            function inlineNodeToMarkdown(node, keepBr) {
                if (!node) return '';
                if (node.nodeType === 3) {
                    // No-break spaces are kept here and become spaces in keepTypedSpaces,
                    // after the collapse: they are the spaces a person typed.
                    return String(node.nodeValue || '');
                }
                if (node.nodeType !== 1) return '';
                const tag = (node.tagName || '').toLowerCase();
                // A line break in a table cell (tableCellInline, Shift+Enter) saves as the tag it
                // was written as. Other <br>s are the browser's own placeholders.
                if (tag === 'br' && node.getAttribute && node.getAttribute('data-md-br')) return node.getAttribute('data-md-br');
                // Chrome puts one before a picture when the words before it are deleted.
                if (tag === 'br' && !keepBr && node.nextSibling && node.nextSibling.nodeName === 'IMG') return '';
                if (tag === 'br') return keepBr ? '\n' : ' ';
                let inner = '';
                const kids = node.childNodes;
                for (let k = 0; k < kids.length; k++) {
                    inner += inlineNodeToMarkdown(kids[k], keepBr);
                }
                // Only a space left in it, after Space over a whole bold word: "****" went into the file.
                if (/^(?:del|s|strike|strong|b|em|i)$/.test(tag) && !inner.trim()) return inner;
                if (tag === 'del' || tag === 's' || tag === 'strike') {
                    const match = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
                    return match[1] + '~~' + match[2] + '~~' + match[3];
                }
                if (tag === 'strong' || tag === 'b') {
                    const mark = node.getAttribute('data-mark') === 'u' ? '__' : '**';
                    const match = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
                    return match[1] + mark + match[2] + mark + match[3];
                }
                if (tag === 'em' || tag === 'i') {
                    const mark = node.getAttribute('data-mark') === 'u' ? '_' : '*';
                    const match = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
                    return match[1] + mark + match[2] + mark + match[3];
                }
                if (tag === 'code') {
                    if (node.parentElement && (node.parentElement.tagName || '').toLowerCase() === 'pre') {
                        return inner;
                    }
                    // Spaces in code are literal, so they go through keepTypedSpaces as typed ones.
                    return '`' + inner.replace(/ /g, ' ') + '`';
                }
                if (tag === 'a') {
                    // A destination safeUrl refused: shown as text, its source kept here.
                    if (node.hasAttribute('data-md-img')) return '![' + inner + '](' + keptSource(node, 'data-md-img') + ')';
                    if (node.hasAttribute('data-md-dest')) return '[' + inner + '](' + keptSource(node, 'data-md-dest') + ')';
                    return '[' + inner + '](' + (node.getAttribute('href') || '') + keptSource(node, 'data-md-title') + ')';
                }
                if (tag === 'img') {
                    return '![' + (node.getAttribute('alt') || '') + ']('
                        + (node.getAttribute('data-src') || node.getAttribute('src') || '')
                        + keptSource(node, 'data-md-title') + ')';
                }
                if (tag === 'input' && (node.getAttribute('type') || '').toLowerCase() === 'checkbox') {
                    return node.checked ? '[x] ' : '[ ] ';
                }
                return inner;
            }
            /**
             * Plain text of a block as the person typed it.
             *
             * Ordinary spaces in the DOM collapse as HTML shows them, and a line's own
             * leading one is dropped; a trailing one is kept (a pasted "quick " lost its
             * space at the end of a line, where Source keeps it). Spaces that were TYPED are no-break
             * spaces -- Chromium writes a typed leading space or a second space that way, and
             * parseInline renders a stored leading space or run of spaces that way -- so they
             * survive, and only then become ordinary spaces. A tab is typed text and stays.
             * This used to turn no-break spaces into spaces first and collapse and trim
             * after: Enter just before a space lost the space ("X" + " brown" saved as
             * "Xbrown", Ed, 2026-09-30), and a double space typed in Preview saved as one.
             */
            function keepTypedSpaces(text, keepBreaks) {
                let s = String(text || '').replace(/\r\n/g, '\n');
                if (!keepBreaks) s = s.replace(/\n+/g, ' ');
                return s
                    .replace(/ +/g, ' ')
                    .replace(keepBreaks ? /^ +/gm : /^ +/, '')
                    .replace(/ /g, ' ');
            }
            // Serialize an element's content with nested marks intact (not innerText).
            function childInlineMd(el, keepBr) {
                if (!el) return '';
                let out = '';
                const kids = el.childNodes;
                for (let k = 0; k < kids.length; k++) {
                    out += inlineNodeToMarkdown(kids[k], keepBr);
                }
                return keepTypedSpaces(out, keepBr);
            }
            // data-src holds the path the author wrote; src may have been rewritten onto
            // the https://docfolder/ virtual host purely for display.

            if (clone.querySelector('table')) {
                const table = clone.querySelector('table');
                let md = [];
                const headerCells = Array.from(table.querySelectorAll('thead th'));
                const cellMd = (c) => (childInlineMd(c) || (c.innerText || '').trim()).replace(/\|/g, '\\|');
                const headers = headerCells.map(cellMd);
                if (headers.length > 0) {
                    md.push('| ' + headers.join(' | ') + ' |');
                    // Read alignment back off the cells. This used to emit '---' for every
                    // column, so serializing an aligned table silently reset it — one
                    // keystroke in the table and your :---: was gone.
                    md.push('| ' + headerCells.map(th => {
                        const a = (th.style && th.style.textAlign) || '';
                        return tableAlignToSep(a);
                    }).join(' | ') + ' |');
                }
                table.querySelectorAll('tbody tr').forEach(tr => {
                    const cells = Array.from(tr.querySelectorAll('td')).map(cellMd);
                    md.push('| ' + cells.join(' | ') + ' |');
                });
                const built = parseTableMarkdown(md.join('\n'));
                return built ? formatTableKeeping(built, block.getAttribute('data-raw')) : md.join('\n');
            }

            // Fenced code: allow multi-line
            if (clone.querySelector('pre')) {
                const codeEl = clone.querySelector('pre code') || clone.querySelector('pre');
                const langClass = codeEl.className || '';
                const match = langClass.match(/lang-(\w+)/);
                const lang = match ? match[1] : '';
                // The fence lines stay as written: a ```` block holding ``` lines, or a tag
                // like c++, must not change because a letter was typed in the code.
                const was = String(block.getAttribute('data-raw') || '').split('\n');
                const lastWas = was[was.length - 1];
                const open = tzFenceOpen(was[0]) ? was[0] : '```' + lang;
                // Closed by the same rule the renderer uses to decide what is code (01-core.js).
                // The two rules differed (any backtick line here, a long-enough one there), so
                // they could disagree about a "```" last line of a "````" block; not seen to
                // lose or double text (fence-rule-browser checks it), but they now agree.
                const wasClosed = tzFenceRawClosed(was.join('\n'));
                // The whole <pre>, not only the <code> in it. With the code emptied (a delete or
                // a typed letter over a selection that began at the block's first character)
                // the caret sits beside the empty <code>, what is typed or pasted next goes
                // into the <pre> next to it, and reading <code> alone saved none of it.
                const preEl = clone.querySelector('pre');
                const code = (preEl && preEl.contains(codeEl) ? preEl.textContent : '') || codeEl.textContent || codeEl.innerText || '';
                // A fence the author never closed stays open: it runs to the end of the file.
                if (tzFenceOpen(was[0]) && !wasClosed) return open + '\n' + code;
                const close = wasClosed ? lastWas : '```';
                return open + '\n' + code + '\n' + close;
            }

            // Callout header line ("> [!NOTE] Optional title"). Its body lines are ordinary
            // quote blocks after it. The marker keeps the case it was written in; the title
            // is whatever the header shows, unless that is just the type's own name.
            if (clone.querySelector('.tz-alert')) {
                const alertEl = clone.querySelector('.tz-alert');
                const m = (alertEl.className || '').match(/tz-alert-(\w+)/);
                const type = m ? m[1] : 'note';
                const was = String(block.getAttribute('data-raw') || '').match(/\[!(\w+)\]/);
                const kind = was && was[1].toLowerCase() === type ? was[1] : type.toUpperCase();
                const titleEl = alertEl.querySelector('.tz-alert-title');
                const title = titleEl ? keepTypedSpaces(childInlineMd(titleEl)).trim() : '';
                const custom = title && title.toLowerCase() !== type ? ' ' + title : '';
                return coerceBlockRaw('> [!' + kind + ']' + custom);
            }

            /**
             * ONE .block → ONE markdown line (except table/pre above).
             * contenteditable injects extra <br>/<div>; never join those with \n
             * (that reintroduced blank Source lines / doubled Preview rows).
             * Use the first meaningful child only; body newlines → spaces.
             */
            function childText(el) {
                return keepTypedSpaces(el.innerText || el.textContent || '');
            }

            function firstMeaningfulChild(root) {
                const kids = root.children;
                for (let i = 0; i < kids.length; i++) {
                    const child = kids[i];
                    const tag = child.tagName.toLowerCase();
                    if (tag === 'br') continue;
                    // Image-only lines: <p><img></p> has empty innerText — still meaningful.
                    if (tag === 'img' || child.querySelector && child.querySelector('img')) return child;
                    const t = childText(child);
                    if (!t && tag !== 'hr' && tag !== 'ul' && tag !== 'ol') continue;
                    return child;
                }
                return null;
            }

            const first = firstMeaningfulChild(clone);
            // Prefer mark-preserving serialize for bodies (headings, paragraphs, list items).
            const inlineBody = first ? childInlineMd(first) : childInlineMd(clone);
            const plain = inlineBody || childText(clone);

            if (first) {
                const tag = first.tagName.toLowerCase();
                if (/^h[1-6]$/.test(tag)) return headingAs(Number(tag.charAt(1)), plain);
                if (tag === 'blockquote') {
                    const q = wasRaw.match(/^>\s*/);
                    return coerceBlockRaw((q ? q[0] : '> ') + afterMarker(plain));
                }
                if (tag === 'ul' && clone.querySelector('.task-list-item')) {
                    const cb = clone.querySelector('input[type="checkbox"]');
                    const mark = cb && cb.checked ? 'x' : ' ';
                    const bodyEl = clone.querySelector('.task-text');
                    let body = bodyEl
                        ? (childInlineMd(bodyEl) || childText(bodyEl))
                        : plain.replace(/^\[[ xX]?\]\s*/, '');
                    const t = wasRaw.match(/\[([ xX])\](\s?)/);
                    const boxMark = t && (t[1] !== ' ') === (mark === 'x') ? t[1] : mark;
                    return coerceBlockRaw(pad + bullet + bulletGap + '[' + boxMark + ']' + (t ? t[2] : ' ') + body);
                }
                if (tag === 'ul') {
                    const li = first.querySelector('li') || first;
                    return coerceBlockRaw(pad + bullet + bulletGap + afterMarker(childInlineMd(li) || childText(li)));
                }
                if (tag === 'ol') {
                    const start = first.getAttribute('start') || '1';
                    const li = first.querySelector('li') || first;
                    const olBody = childInlineMd(li) || childText(li);
                    return coerceBlockRaw(pad + start + '.' + olGap + afterMarker(olBody));
                }
                if (tag === 'hr') return isThematicBreakLine(wasRaw) ? wasRaw : '---';
            }

            // Prefer preserving list/heading markers from data-raw when DOM is ambiguous
            const prev = block.getAttribute('data-raw');
            const prevList = parseListLine(prev);
            // The line still shows its marker as typed (it is drawn as a list item, heading or
            // quote later): it is what it shows, not what it was a letter ago. "- [ ] buy milk"
            // typed on a new line was saved "- buy milk", and a "-" typed and then deleted stayed.
            if (/^(?:[-*+]|\d+\.|#{1,6}|>)\s/.test(plain)) {
                block._tzAsTyped = true;
                return coerceBlockRaw(pad + plain);
            }
            if (block._tzAsTyped) return coerceBlockRaw(pad + plain);
            if (prevList) {
                prevList.body = plain.replace(/^[-*+]\s+/, '').replace(/^\d+\.\s*/, '').replace(/^\[[ xX]?\]\s*/, '');
                return formatListLine(prevList);
            }
            if (prev && /^(#{1,6})\s+/.test(prev)) {
                const hashes = prev.match(/^(#{1,6})\s+/);
                return coerceBlockRaw(hashes[1] + ' ' + plain.replace(/^#{1,6}\s+/, ''));
            }
            if (prev && /^>\s+/.test(prev)) {
                return coerceBlockRaw('> ' + plain.replace(/^>\s+/, ''));
            }
            // A bare ">" (the blank line inside a quote) has no text to rebuild it from.
            if (prev && /^>\s*$/.test(prev) && !plain) return prev;

            return coerceBlockRaw(plain);
        }
