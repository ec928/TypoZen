// TypoZen module: 05d-paste.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Paste and drop: what the clipboard holds as Markdown, the lines it makes with the line it goes
// into, and one applyEdit. Ctrl+V and the menus' Paste are the same function.

        /** Hand a pasted/dropped image to the host, which stores it beside the document. */
        function sendImageToHost(file) {
            if (!file) return false;
            try {
                const reader = new FileReader();
                reader.onload = function () {
                    const res = String(reader.result || '');
                    const comma = res.indexOf(',');
                    if (comma < 0) return;
                    const b64 = res.slice(comma + 1);
                    let ext = (file.type || 'image/png').split('/')[1] || 'png';
                    ext = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
                    if (ext === 'jpeg') ext = 'jpg';
                    postMsg('image_paste:' + ext + ':' + b64);
                };
                reader.readAsDataURL(file);
                return true;
            } catch (e) { return false; }
        }

        /** First image on the clipboard/drop payload, or null. */
        function firstImageFile(dataTransfer) {
            if (!dataTransfer) return null;
            const items = dataTransfer.items;
            if (items) {
                for (let i = 0; i < items.length; i++) {
                    if (items[i].kind === 'file' && /^image\//.test(items[i].type || '')) {
                        const f = items[i].getAsFile();
                        if (f) return f;
                    }
                }
            }
            const files = dataTransfer.files;
            if (files) {
                for (let i = 0; i < files.length; i++) {
                    if (/^image\//.test(files[i].type || '')) return files[i];
                }
            }
            return null;
        }

        /** Paste and drop, in Preview and in Source. A picture wins over the text beside it. */
        [editor, sourceEditor].forEach(function (into) {
            const mine = function () { return (state.mode === 'source') === (into === sourceEditor); };
            into.addEventListener('paste', function (e) {
                if (!mine()) return;
                e.preventDefault();
                const img = firstImageFile(e.clipboardData);
                if (img) sendImageToHost(img);
                else pasteLikeCtrlV(e.clipboardData.getData('text/html'), e.clipboardData.getData('text/plain'));
            });
            into.addEventListener('dragover', function (e) {
                if (mine() && firstImageFile(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
            });
            into.addEventListener('drop', function (e) {
                const img = mine() && firstImageFile(e.dataTransfer);
                if (img) { e.preventDefault(); sendImageToHost(img); }
            });
        });

        // Files dropped anywhere on the page open as tabs, as dropping a file on an editor
        // does everywhere else. Before this a dropped .md or .epub did nothing: only images
        // were handled, and the navigation guard cancelled the browser's own file load.
        // The page cannot see a dropped file's path, so the files themselves go to the
        // host, which gets their paths from WebView2. The one exception is images dropped
        // into a document that can take them: the handlers above insert those, as before.
        window.addEventListener('dragover', (e) => {
            const types = e.dataTransfer && e.dataTransfer.types;
            if (types && Array.prototype.indexOf.call(types, 'Files') >= 0) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
            }
        }, true);
        window.addEventListener('drop', (e) => {
            const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
            if (!files.length) return;
            const allImages = files.every(f => /^image\//i.test(f.type || ''));
            const t = e.target;
            const inText = t && (isSourceNode(t) || (editor && editor.contains(t)));
            const editable = state.mode === 'source'
                ? !!(sourceEditor && !sourceEditor.readOnly)
                : !!(editor && editor.isContentEditable);
            if (allImages && inText && editable) return;
            e.preventDefault();
            e.stopPropagation();
            try { window.chrome.webview.postMessageWithAdditionalObjects('host_open_dropped', files); }
            catch (err) { }
        }, true);

        /**
         * Paste, as Ctrl+V does it: formatted text from a web page or Word becomes its Markdown,
         * anything else goes in as plain text. plainOnly is Paste as Plain Text.
         */
        function pasteLikeCtrlV(html, plain, plainOnly) {
            const box = textBoxInUse();
            if (box && !box.readOnly && !box.disabled) {
                const words = plain || (html ? htmlToMarkdown(html) : '');
                if (words) replaceInTextBox(box, words);
                return;
            }
            // TypoZen's own copy is marked, and its text keeps the Markdown.
            const rich = !plainOnly && html && html.indexOf('data-source="typozen"') < 0 && takesMarkdownFormatting();
            const text = rich ? htmlToMarkdownForPaste(html, plain) : '';
            if (state.mode !== 'source' && selectionHoldsPicture()) return;
            insertPastedPlainText(text || plain, !!text);
        }
        window.pasteLikeCtrlV = pasteLikeCtrlV;

        function insertPastedPlainText(text, fromHtml) {
            text = cleanPastedText(text == null ? '' : String(text), fromHtml);
            if (!text) return;
            if (state.mode === 'source') sourceEditor.focus(); else bringCaretBack();
            if (state.mode === 'source') {
                sourceEdit(sourceEditor.selectionStart, sourceEditor.selectionEnd, text);
            } else editStep(function () { pasteAtCaret(text, fromHtml); });
            scheduleSavePreferences();
        }

        /** The clean-up trims and drops a repeated lead block (stripClipboardLeadRepeat). Plain text keeps
         *  the spaces and line breaks at its ends, as in Notepad; one line of formatted text its spaces. */
        function cleanPastedText(was, fromHtml) {
            const text = stripClipboardLeadRepeat(was);
            if (!text && was.trim()) return '';
            if (!fromHtml && text === was.trim()) return was.replace(/\r\n?/g, '\n');
            const lead = /^\s*/.exec(was)[0], trail = /\s*$/.exec(was)[0], breaks = function (s) { return s.replace(/[^\n]/g, ''); };
            if (!fromHtml && /\n/.test(lead + trail)) return breaks(lead) + text + breaks(trail);
            return text.indexOf('\n') < 0 ? lead.replace(/[^ \t]/g, '') + text + trail.replace(/[^ \t]/g, '') : text;
        }

        function pasteAtCaret(text, fromHtml) {
            const oneLine = text.indexOf('\n') < 0;
            let k = whereIs({});
            // One line over words in one line takes their place, marks and all (pasteInLine).
            if (k.block && !k.caret && (!oneLine || k.block !== getAncestorBlock(k.range.endContainer) || !k.block.contains(k.range.startContainer)
                || rangeCrossesTableCells(k.range) || k.range.cloneContents().querySelector('img')) || (!k.block && !k.caret)) {
                deleteSelection();
                k = whereIs({});
            }
            if (!k.block) {
                placeCaret({ line: DocumentModel.blocks.length - 1, end: true });
                k = whereIs({});
            }
            // The same split a loaded document gets.
            const raws = splitMarkdownToBlockRaws(text);
            if (k.block.querySelector('pre')) {
                // An empty code block, and code to paste: the paste takes its place.
                const fences = raws.some(function (r) { return tzFenceRaw(r); });
                if (!fences || codeAt(k.block, k.range).text.trim()) { insertInCode(k.block, k.range, text); return; }
                applyEdit({ from: k.line, to: k.line, lines: [''], caret: { line: k.line, offset: 0 } });
                k = whereIs({});
            }
            if (k.block.querySelector('table')) {
                if (!k.cell) { putCaretInCellBefore(k); k = whereIs({}); }
                // Whole lines at the very start of a table go above it; elsewhere a cell holds one line.
                if (/\n[ \t]*$/.test(text) && k.line > 0 && atLineEdge(k.block, false, k.sel.anchorNode, k.sel.anchorOffset)) {
                    if (raws[raws.length - 1] === '') raws.pop();
                    applyEdit({ from: k.line, to: k.line - 1, lines: raws, caret: { line: k.line + raws.length, offset: 0 } });
                    return;
                }
                text = text.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).join(' ');
                if (oneLine || text) pasteInLine(k, oneLine ? raws[0] : text);
                return;
            }
            // A heading or list item from a web page, pasted after words, is words there.
            const at = getPlainOffsetsInBlock(k.block);
            if (fromHtml && at && at.start > 0) raws[0] = raws[0].replace(/^(#{1,6}|[-*+](?: \[[ x]\])?|\d+\.|>)[ ]+/, '');
            if (raws.length === 1 && raws[0].indexOf('\n') < 0) pasteInLine(k, raws[0]); else pasteLines(k, raws);
        }

        /** The caret beside a table's cells goes to the end of the cell before it. */
        function putCaretInCellBefore(k) {
            const cells = Array.prototype.slice.call(k.block.querySelectorAll('td, th'));
            const n = cells.filter(function (c) { return k.range.comparePoint(c, 0) < 0; }).length - 1;
            k.sel.selectAllChildren(cells[Math.max(0, n)]);
            if (n < 0) k.sel.collapseToStart(); else k.sel.collapseToEnd();
        }

        function markAround(node, marks) {
            return (node.nodeType === 1 ? node : node.parentElement).closest(marks);
        }

        /** One line pasted into a line, or over words in it. */
        function pasteInLine(k, text) {
            const i = k.line, raw = documentLines()[i], at = getPlainOffsetsInBlock(k.block);
            // Onto an empty line it is that line, as written: a task keeps its box.
            if (!raw.trim() && text.trim()) { applyEdit({ from: i, to: i, lines: [text], caret: { line: i, end: true } }); return; }
            // A line has one marker: in front of a list item's words the pasted one is dropped.
            if (at.start === 0 && k.caret && raw.indexOf('\n') < 0 && TZ_STARTS_WITH_MARKER_RE.test(raw)) {
                text = text.replace(TZ_STARTS_WITH_MARKER_RE, '') || text;
            }
            const rest = document.createRange();
            rest.selectNodeContents(k.block);
            rest.setStart(k.range.endContainer, k.range.endOffset);
            const caret = { line: i, tail: rest.toString().length, tailPics: rest.cloneContents().querySelectorAll('img').length };
            const marked = markAround(k.sel.anchorNode, 'strong, b, em, i, del, s, strike, code, a');
            // Markdown keeps its own marks rather than taking the caret's. By offsets, which cannot say
            // which side of a picture the caret is on; inside a mark it has to.
            const next = /[*_`~\[]/.test(text) && (marked || !k.block.querySelector('img'))
                ? insertMarkdownIntoLine(raw, at.start, text, at.end) : null;
            if (next) { applyEdit({ from: i, to: i, lines: [next.raw], caret: caret }); return; }
            // Plain words take the caret's marks, as typing does: the browser puts them in, and the line
            // is drawn again, so Markdown in them shows as what it is.
            if (marked && marked.closest('strong, b')) text = text.replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2');
            editInPlace(k.block, function () { document.execCommand('insertText', false, withKeptEdgeSpaces(text)); });
            const line = lineOnPage(i);
            renderBlockPreview(line, line.getAttribute('data-raw'));
            placeCaret(caret);
        }

        /** Several lines pasted into a line split it: what was after the caret ends the last of them. */
        function pasteLines(k, raws) {
            const i = k.line, lines = documentLines(), cut = cutLine(k.block, k.range);
            const ownLine = function (raw) { return tzFenceRaw(raw) || /^\s*\|/.test(raw); };
            let head = cut.head, tail = cut.tail, whole = false;
            if (raws.length === 1 && head.trim()) raws.unshift('');       // a code block or table is a line of its own
            if (tail && ownLine(raws[raws.length - 1])) raws.push('');
            const last = raws.length - 1;
            if (structuralMarkerOnly(head)) {
                // The caret is in front of a heading's, quote's or item's words. A line has one marker.
                if (!tail) {
                    if (tzStartsWithMarker(raws[0])) {
                        if (!/^\s/.test(raws[0])) raws[0] = /^\s*/.exec(head)[0] + raws[0];
                        head = '';
                    }
                } else if (tzStartsWithMarker(raws[last])) {
                    head = '';
                } else if (!raws[last].trim()) {                          // whole lines go above, and the line stays whole
                    tail = head + tail;
                    head = '';
                    whole = true;
                } else if (!parseListLine(head) && !/^\s*>\s*$/.test(head)) {   // a heading's words keep it
                    raws[last] = head + raws[last];
                    head = '';
                }
            }
            // In a list or a quote the lines are items of the same kind.
            const item = whole ? null : parseListLine(head), quote = !item && !whole && !/^\s*>\s*\[!/.test(head) && /^(\s*>)\s?/.exec(head);
            const ticked = item && item.checked && !String(item.body || '').trim() && !!tail;
            if (ticked) head = formatListLine(Object.assign({}, item, { body: '', checked: false }));
            if (tail) raws[last] = whole ? raws[last] + tail : concatMarkdown(raws[last], tail);
            for (let n = 1; (item || quote) && n <= last; n++) {
                if (!raws[n].trim() && (n < last || !tail)) break;         // a blank line ends the list, as Enter twice does
                if (!raws[n].trim() || raws[n].indexOf('\n') >= 0 || /^[ \t]*(#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]?\]\s+)?|\d+\.\s+|```|~~~|\|)/.test(raws[n])) continue;
                raws[n] = (quote ? quote[1] + ' ' : formatListLine(Object.assign({}, item, {
                    body: '', checked: ticked && n === last, num: item.kind === 'ol' ? (item.num || 1) + n : item.num
                }))) + raws[n];
            }
            const rest = tail && !whole ? drawnEnd(tail) : null;
            raws[0] = concatMarkdown(head, raws[0]);
            lines.splice.apply(lines, [i, 1].concat(raws));
            if (item && item.kind === 'ol') renumberFrom(lines, i + last);
            applyEdit({ lines: lines, caret: whole ? { line: i + last, offset: 0 }
                : { line: i + last, tail: rest ? rest.offset : 0, tailPics: (tail.match(TZ_MD_IMAGE) || []).length } });
        }

        /**
         * Ctrl+A of a web page selects chrome as well as the article. The first
         * *visible* sentence is often not markdown block 0 (a title or skip-link
         * sits above it), and Firefox / the site then repeat that sentence at the
         * end. Comparing only first-block == last-block missed it.
         */
        function stripClipboardLeadRepeat(md) {
            const t = String(md == null ? '' : md).trim();
            if (!t) return t;
            const blocks = t.split(/\n{2,}/);
            if (blocks.length < 2) return t;

            function norm(s) {
                return String(s || '')
                    .replace(/[#*_`~\[\]()>]/g, '')
                    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
                    .replace(/\s+/g, ' ')
                    .trim()
                    .toLowerCase();
            }
            function leadKeys(block) {
                const out = [];
                const n = norm(block);
                if (n.length >= 24) out.push(n);
                const raw = String(block || '').trim();
                const sent = raw.match(/^([\s\S]{24,}?[.!?])(?:\s|$)/);
                if (sent) {
                    const sn = norm(sent[1]);
                    if (sn.length >= 24) out.push(sn);
                }
                return out;
            }
            function matchesLead(text, keys) {
                const n = norm(text);
                if (n.length < 24) return false;
                for (let i = 0; i < keys.length; i++) {
                    const k = keys[i];
                    if (n === k) return true;
                    if (k.length >= 40 && (n.startsWith(k) || k.startsWith(n))) return true;
                }
                return false;
            }

            // Only the opening, never the tail: in a short paste, "first 8
            // blocks" is the whole document, so popping the duplicate made
            // the unique middle the new last -- and then that matched itself.
            const leadLimit = Math.min(4, Math.max(1, blocks.length - 2));
            const keys = [];
            for (let i = 0; i < leadLimit; i++) {
                const ks = leadKeys(blocks[i]);
                for (let j = 0; j < ks.length; j++) keys.push(ks[j]);
            }
            if (!keys.length) return t;

            while (blocks.length >= 2 && matchesLead(blocks[blocks.length - 1], keys)) {
                blocks.pop();
            }
            if (blocks.length >= 1) {
                const last = blocks[blocks.length - 1].trim();
                const chopped = last.match(/^([\s\S]*[.!?]["']?)\s+(.{24,})$/);
                if (chopped && matchesLead(chopped[2], keys)) {
                    blocks[blocks.length - 1] = chopped[1].trim();
                }
            }
            return blocks.join('\n\n');
        }

        /**
         * Convert HTML to markdown for rich-paste from browsers.
         * Handles headings, bold, italic, code, tables, lists, links, blockquotes.
         */
        function htmlToMarkdown(html) {
            /**
             * Families that mean "this is code". Only what a source actually writes into a
             * clipboard font-family, which is a short list in practice.
             */
            const MONO_FAMILY = /(^|[\s,'"])(monospace|consolas|menlo|monaco|courier|cascadia|sf ?mono|roboto mono|source code pro|fira ?code|fira mono|jetbrains mono|ubuntu mono|dejavu sans mono|liberation mono|andale mono|lucida console)([\s,'"]|$)/i;

            /** The nearest declared font-family wins: an inner span can opt back out of code. */
            function isMonospaceStyled(el) {
                for (let a = el; a && a.nodeType === 1; a = a.parentElement) {
                    const f = a.style && a.style.fontFamily;
                    if (f) return MONO_FAMILY.test(f);
                }
                return false;
            }

            /**
             * Turn runs of monospaced block elements into a <pre>, before anything is converted.
             *
             * Almost nothing puts code on a clipboard as <pre><code>. An editor or a chat page
             * emits one styled <div> per line with a coloured <span> per token, and some of
             * those spans are bold -- so a pasted function arrived as prose with its
             * indentation collapsed and its keywords turned into **def** and **return**. The
             * fence was never lost; it was never there, because nothing said "code" except the
             * font.
             *
             * Only leaf blocks, so a wrapper does not swallow the lines inside it, and only
             * consecutive ones, so two separate snippets stay two fences.
             */
            function groupMonospaceBlocks(root) {
                const BLOCKISH = /^(div|p|li|section|article|figure)$/;
                const parents = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
                for (const parent of parents) {
                    if (!parent.children || !parent.children.length) continue;
                    if (parent.tagName && parent.tagName.toLowerCase() === 'pre') continue;

                    let run = [];
                    const flush = () => {
                        if (run.length) {
                            const pre = (parent.ownerDocument || document).createElement('pre');
                            // Trailing whitespace only: leading whitespace is the indentation,
                            // which is the part of a code block people notice losing.
                            pre.textContent = run.map(el => el.textContent.replace(/\s+$/, '')).join('\n');
                            parent.insertBefore(pre, run[0]);
                            for (const el of run) el.remove();
                        }
                        run = [];
                    };
                    for (const child of Array.prototype.slice.call(parent.children)) {
                        const tag = child.tagName.toLowerCase();
                        const isLeafBlock = BLOCKISH.test(tag) &&
                            !child.querySelector('div, p, li, section, article, pre, table');
                        if (isLeafBlock && isMonospaceStyled(child)) run.push(child);
                        else flush();
                    }
                    flush();
                }
            }

            let divsAreLines = false;
            const LINE_BLOCKS = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|ASIDE|FIGURE|FIGCAPTION|DL|DT|DD|ADDRESS|FORM|FIELDSET|BLOCKQUOTE)$/;
            try {
                const doc = new DOMParser().parseFromString(extractClipboardHtmlFragment(html), 'text/html');
                try { groupMonospaceBlocks(doc.body); } catch (eG) {}
                try { tidyPastedHtml(doc.body); } catch (eT) {}
                // Gmail and Outlook on the web: one <div> a line, and <div><br></div> for a blank one.
                divsAreLines = Array.prototype.some.call(doc.body.querySelectorAll('div > br:only-child'),
                    function (b) { return !b.parentElement.textContent.trim(); });
                const md = walkNode(doc.body).trim();
                // Collapse runs of 3+ newlines to 2
                return stripClipboardLeadRepeat(md.replace(/\n{3,}/g, '\n\n'));
            } catch (e) { return ''; }

            /**
             * Clipboard HTML is a CF_HTML document, not "what you selected".
             * Firefox Ctrl+A in particular puts the selection between
             * <!--StartFragment--> … <!--EndFragment--> and often repeats the
             * opening sentence after the marker (or a skip-link / title before it).
             * Walking the whole body pasted that leftover at the end.
             */
            function extractClipboardHtmlFragment(html) {
                const s = String(html == null ? '' : html);
                const open = '<!--StartFragment-->';
                const close = '<!--EndFragment-->';
                const a = s.indexOf(open);
                const b = s.indexOf(close);
                if (a >= 0 && b > a) {
                    const part = s.slice(a + open.length, b);
                    // Excel puts the marker inside its <table>: rows on their own are dropped.
                    return /^\s*<(col|colgroup|thead|tbody|tr|td|th)\b/i.test(part) ? '<table>' + part + '</table>' : part;
                }
                const sm = /StartFragment:(\d+)/i.exec(s);
                const em = /EndFragment:(\d+)/i.exec(s);
                if (sm && em) {
                    const x = parseInt(sm[1], 10);
                    const y = parseInt(em[1], 10);
                    if (x >= 0 && y > x && y <= s.length) return s.slice(x, y);
                }
                return s;
            }

            /**
             * What the source's markup means, before any of it becomes Markdown (2026-12-24): Word
             * breaks its HTML at about 80 characters, writes bullets as text, and Google Docs wraps
             * everything in a <b> that is not bold.
             */
            function tidyPastedHtml(root) {
                const BLOCK = /^(p|div|h[1-6]|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|pre|hr|section|article|main|header|footer|aside|figure|figcaption|dl|dt|dd|address|form|fieldset|body|br)$/i;
                const make = function (tag) { return root.ownerDocument.createElement(tag); };
                const all = function (q) { return Array.prototype.slice.call(root.querySelectorAll(q)); };
                all('b, strong, i, em').forEach(function (el) {
                    const st = el.style || {}, w = String(st.fontWeight || '');
                    const not = /^(b|strong)$/i.test(el.tagName) ? w === 'normal' || (parseInt(w, 10) > 0 && parseInt(w, 10) < 600) : st.fontStyle === 'normal';
                    if (!not) return;
                    while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
                    el.remove();
                });
                // Word's list items: paragraphs with their bullet or number as words in front.
                let lists = [], lastItem = null;
                all('p, div, h1, h2, h3, h4, h5, h6').forEach(function (p) {
                    const css = p.getAttribute('style') || '', lv = /mso-list:\s*l\d+\s+level(\d+)/i.exec(css);
                    if (!lv) return;
                    let mark = '';
                    Array.prototype.slice.call(p.querySelectorAll('span')).forEach(function (sp) {
                        if (/mso-list:\s*ignore/i.test(sp.getAttribute('style') || '')) { mark += sp.textContent; sp.remove(); }
                    });
                    const ordered = /^\s*\(?[0-9a-z]+[.)]/i.test(mark), level = Math.max(1, parseInt(lv[1], 10));
                    let prev = p.previousSibling;
                    while (prev && prev.nodeType !== 1) prev = prev.textContent.trim() && prev.nodeType === 3 ? null : prev.previousSibling;
                    if (!prev || !lists.length || prev !== lists[0]) { lists = []; lastItem = null; }
                    lists.length = Math.min(lists.length, level);
                    if (lists.length && (lists[lists.length - 1].tagName === 'OL') !== ordered && lists.length === level) lists.pop();
                    if (lists.length < level) {
                        const list = make(ordered ? 'ol' : 'ul'), n = parseInt(mark.replace(/^\s*\(?/, ''), 10);
                        if (ordered && n > 1) list.setAttribute('start', n);
                        if (lists.length && lastItem) lists[lists.length - 1].lastElementChild.appendChild(list);
                        else { p.parentNode.insertBefore(list, p); lists = []; }
                        lists.push(list);
                    }
                    const li = make('li');
                    while (p.firstChild) li.appendChild(p.firstChild);
                    lists[lists.length - 1].appendChild(li);
                    lastItem = li;
                    p.remove();
                });
                // Google Docs puts a nested list beside its item, not in it.
                all('ul > ul, ul > ol, ol > ul, ol > ol').forEach(function (list) {
                    const item = list.previousElementSibling;
                    if (item && item.tagName === 'LI') item.appendChild(list);
                });
                // "<b>one</b><b> two</b>" is one bold run: apart, the asterisks meet and show.
                all('b + b, strong + strong, b + strong, strong + b, i + i, em + em, i + em, em + i, del + del, s + s').forEach(function (el) {
                    const before = el.previousSibling;
                    if (!before || before !== el.previousElementSibling) return;
                    while (el.firstChild) before.appendChild(el.firstChild);
                    el.remove();
                });
                // Line breaks and runs of spaces in the markup are one space, and none beside a block.
                root.normalize();
                const tw = root.ownerDocument.createTreeWalker(root, 4), texts = [];
                while (tw.nextNode()) texts.push(tw.currentNode);
                texts.forEach(function (n) {
                    for (let a = n.parentElement; a; a = a.parentElement) {
                        if (/^(pre|textarea)$/i.test(a.tagName)) return;
                        const ws = a.style && a.style.whiteSpace;
                        if (ws) { if (/^pre/.test(ws)) return; break; }
                    }
                    let t = n.nodeValue.replace(/[ \t\r\n\f]+/g, ' ');
                    const near = function (step) {
                        for (let a = n; a && a !== root; a = a.parentNode) {
                            if (a[step]) return a[step].nodeType === 1 && BLOCK.test(a[step].tagName);
                            if (BLOCK.test(a.parentNode.tagName || '')) return a.parentNode !== root;
                        }
                        return false;
                    };
                    if (/^ /.test(t) && near('previousSibling')) t = t.slice(1);
                    if (/ $/.test(t) && near('nextSibling')) t = t.slice(0, -1);
                    // A no-break space that only holds a space open; one inside "10 km" is kept.
                    n.nodeValue = t.replace(/(^|[ \u00a0])\u00a0+|\u00a0+(?=[ \u00a0]|$)/g, function (m) { return ' '.repeat(m.length); });
                });
            }

            /** `kids` in Markdown marks: line by line, with the spaces at its ends outside them. */
            function inMarks(kids, mark) {
                if (!kids.trim()) return kids;
                return kids.split('\n').map(function (line) {
                    const m = /^(\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ x]\]\s+)?|\d+\.\s+)?)([\s\S]*?)(\s*)$/.exec(line);
                    return m && m[2] && !/^(\||```|---$)/.test(m[2]) ? m[1] + mark + m[2] + mark + m[3] : line;
                }).join('\n');
            }

            function walkKids(node) {
                let out = '';
                Array.prototype.forEach.call(node.childNodes, function (c) {
                    const md = walkNode(c);
                    // "Hi Ed,<div>next</div>": a block after words starts a line of its own.
                    if (md && c.nodeType === 1 && LINE_BLOCKS.test(c.tagName) && out.trim() && !/\n\s*$/.test(out)) out += divsAreLines ? '\n' : '\n\n';
                    out += md;
                });
                return out;
            }

            function walkNode(node) {
                if (node.nodeType === 3) return node.textContent;
                if (node.nodeType !== 1) return '';
                const tag = node.tagName.toLowerCase();
                // Skip style/script
                if (tag === 'style' || tag === 'script' || tag === 'noscript'
                    || tag === 'template' || tag === 'iframe' || tag === 'nav') return '';
                try {
                    if (node.hasAttribute && (node.hasAttribute('hidden')
                        || node.getAttribute('aria-hidden') === 'true')) return '';
                    const role = (node.getAttribute && (node.getAttribute('role') || '')) || '';
                    if (/^(banner|navigation|search|complementary)$/i.test(role)) return '';
                    if (node.style && String(node.style.display).toLowerCase() === 'none') return '';
                    if (node.style && String(node.style.visibility).toLowerCase() === 'hidden') return '';
                } catch (eH) {}
                let kids = walkKids(node);

                // Emphasis carried by CSS rather than by <em>/<strong>.
                //
                // Most rich sources emit styled elements, not semantic ones: a chat
                // transcript italicises with a class on a <div>, Word and Google Docs use
                // <span style="font-weight:700">. Recognising only <em> and <b> threw all
                // of that away silently -- a whole italic paragraph pasted in as plain text
                // with nothing to show it had ever been emphasised.
                //
                // Applied here, before the tag switch, so it composes with whatever the tag
                // itself contributes. Skipped for tags that already carry the meaning, or
                // that would put marks around a heading's own text.
                if (kids.trim() && !/^(em|i|strong|b|code|pre|h[1-6]|a|del|s)$/.test(tag)) {
                    // ...and not INSIDE one either. A heading is already bold, a <strong>
                    // is already strong: marking a styled span within them yields
                    // "## **Quarterly** Results" from a heading whose own weight is simply
                    // being restated by the source's CSS.
                    let inherited = '';
                    for (let a = node.parentElement; a; a = a.parentElement) {
                        inherited += a.tagName.toLowerCase() + ' ';
                    }
                    // Nor inside code. A highlighter's bold keyword is syntax colouring,
                    // not emphasis, and `**def**` inside a fence is just wrong.
                    const inHeading = /\b(h[1-6]|th)\b/.test(inherited) ||
                        /\b(pre|code)\b/.test(inherited) || isMonospaceStyled(node);
                    const st = inHeading ? null : node.style;
                    if (st) {
                        const w = String(st.fontWeight || '').toLowerCase();
                        let bold = w === 'bold' || w === 'bolder' || (parseInt(w, 10) >= 600);
                        let italic = /italic|oblique/.test(String(st.fontStyle || ''));
                        if (/\b(strong|b)\b/.test(inherited)) bold = false;
                        if (/\b(em|i)\b/.test(inherited)) italic = false;
                        // Wrap the text, not the surrounding whitespace: "** bold **" is
                        // not emphasis in Markdown, it is literal asterisks.
                        const wrap = (mark) => kids.replace(/^(\s*)([\s\S]*?)(\s*)$/,
                            (m, a, core, z) => core ? a + mark + core + mark + z : m);
                        if (bold) kids = wrap('**');
                        if (italic) kids = wrap('*');
                    }
                }

                // A monospaced run inside a sentence is inline code, whether the source
                // said so with <code> or only with a font. Not inside a fence, where the
                // backticks would be literal, and not across lines, where it is a block and
                // groupMonospaceBlocks has already dealt with it.
                if (/^(span|font|tt|kbd|samp|var)$/.test(tag) && kids.trim() &&
                    kids.indexOf('\n') < 0 && kids.indexOf('`') < 0) {
                    let inCode = false;
                    for (let a = node.parentElement; a; a = a.parentElement) {
                        const t = a.tagName.toLowerCase();
                        if (t === 'pre' || t === 'code') { inCode = true; break; }
                    }
                    if (!inCode && (/^(tt|kbd|samp|var)$/.test(tag) || isMonospaceStyled(node))) {
                        kids = kids.replace(/^(\s*)([\s\S]*?)(\s*)$/,
                            (m, a, core, z) => core ? a + '`' + core + '`' + z : m);
                    }
                }

                switch (tag) {
                    case 'h1': return '\n# ' + kids.trim() + '\n\n';
                    case 'h2': return '\n## ' + kids.trim() + '\n\n';
                    case 'h3': return '\n### ' + kids.trim() + '\n\n';
                    case 'h4': return '\n#### ' + kids.trim() + '\n\n';
                    case 'h5': return '\n##### ' + kids.trim() + '\n\n';
                    case 'h6': return '\n###### ' + kids.trim() + '\n\n';
                    case 'p': return kids.trim() + '\n\n';
                    case 'br': return '\n';
                    case 'strong': case 'b': return inMarks(kids, '**');
                    case 'em': case 'i': return inMarks(kids, '*');
                    case 'input':
                        return node.getAttribute('type') === 'checkbox' && node.closest('li')
                            ? (node.hasAttribute('checked') ? '[x] ' : '[ ] ') : '';
                    case 'code':
                        // If inside <pre>, don't wrap in backticks (walkNode for <pre> handles it)
                        if (node.parentElement && node.parentElement.tagName === 'PRE') return kids;
                        return '`' + kids + '`';
                    case 'pre': {
                        let codeEl = node.querySelector('code');
                        let content = codeEl ? codeEl.textContent : node.textContent;
                        const named = [codeEl, node, node.parentElement].map(function (el) {
                            const m = el && /(?:^|\s)(?:language-|lang-|highlight-source-)([\w+#.-]+)/.exec(el.getAttribute('class') || '');
                            return m ? m[1] : '';
                        }).filter(Boolean)[0] || '';
                        const fence = /^\s*```/m.test(content) ? '````' : '```';
                        return '\n' + fence + named + '\n' + content.replace(/\n$/, '') + '\n' + fence + '\n\n';
                    }
                    case 'a': {
                        let href = node.getAttribute('href') || '';
                        const label = String(kids || '').replace(/\s+/g, ' ').trim();
                        // Skip-to-content and empty icon/sidebar links. Firefox Ctrl+A of
                        // a web app puts those in the DOM; they are not part of the
                        // visible prose (Notepad's text/plain omits the empty ones).
                        if (/^skip\s+to(\s+\S+)?\s+content$/i.test(label)) return '';
                        if (!href || href === '#' || href.charAt(0) === '#') return label;
                        if (!label) return '';
                        return '[' + label + '](' + href + ')';
                    }
                    case 'blockquote':
                        return kids.trim().split('\n').map(function(l) { return '> ' + l; }).join('\n') + '\n\n';
                    case 'ul': return '\n' + walkList(node, false) + '\n\n';
                    case 'ol': return '\n' + walkList(node, true) + '\n\n';
                    case 'li': return kids.trim();
                    case 'table': return '\n' + walkTable(node) + '\n\n';
                    case 'thead': case 'tbody': case 'tfoot': case 'colgroup': case 'col': return kids;
                    case 'tr': case 'th': case 'td': return ''; // handled by walkTable
                    case 'img': {
                        let alt = node.getAttribute('alt') || '';
                        let src = node.getAttribute('src') || '';
                        return '![' + alt + '](' + src + ')';
                    }
                    case 'hr': return '\n---\n\n';
                    case 'del': case 's': case 'strike': return inMarks(kids, '~~');
                    case 'sup': return '<sup>' + kids + '</sup>';
                    case 'sub': return '<sub>' + kids + '</sub>';
                    // Block containers. Without these a <div> returned its children with no
                    // separator at all, so two adjacent blocks ran together mid-sentence --
                    // "…the same underlying habit.Four distinct defects…" -- and a code
                    // block built from one div per line collapsed onto a single line.
                    // Over-separating is harmless: the caller collapses 3+ newlines to 2.
                    case 'div': case 'section': case 'article': case 'main':
                    case 'header': case 'footer': case 'aside': case 'nav':
                    case 'figure': case 'figcaption': case 'dl': case 'dd': case 'dt':
                    case 'address': case 'form': case 'fieldset':
                        return kids.trim() ? kids.trim() + (divsAreLines && !/(^|\n)[ ]*([-*+] |\d+\. |>|\|)[^\n]*$/.test(kids.trim()) ? '\n' : '\n\n') : '\n';
                    default: return kids;
                }
            }

            function walkList(ul, ordered) {
                let items = [];
                for (let c = ul.firstElementChild; c; c = c.nextElementSibling) {
                    if (c.tagName === 'LI') items.push(c);
                }
                const lines = [], first = ordered ? parseInt(ul.getAttribute('start'), 10) : 1;
                for (let i = 0; i < items.length; i++) {
                    let prefix = ordered ? ((first >= 0 ? first : 1) + lines.length) + '. ' : '- ';
                    // A nested list straight under its item, and in as far as the item's words.
                    let content = walkNode(items[i]).trim().replace(/^(\[[ x]\])\s+/, '$1 ').replace(/\n+(?=\s*([-*+]|\d+\.) )/g, '\n')
                        .replace(/\n(?=.)/g, '\n' + ' '.repeat(prefix.length));
                    if (!content) continue;
                    lines.push(prefix + content);
                }
                return lines.join('\n');
            }

            function walkTable(table) {
                let rows = table.querySelectorAll('tr');
                if (!rows.length) return '';
                let matrix = [];
                let aligns = [];
                for (let ri = 0; ri < rows.length; ri++) {
                    let cells = rows[ri].querySelectorAll('th, td');
                    let row = [];
                    for (let ci = 0; ci < cells.length; ci++) {
                        // Walk the cell's children, not the cell. walkNode() returns '' for
                        // th/td (it defers to this function), so passing the cell itself made
                        // every cell empty -- a table pasted from any source arrived as a
                        // correctly shaped grid of blanks.
                        let cellMd = Array.from(cells[ci].childNodes).map(walkNode).join('');
                        row.push(cellMd.trim().replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' '));
                        if (ri === 0) {
                            let a = '';
                            try {
                                const st = (cells[ci].style && cells[ci].style.textAlign) || '';
                                const at = (cells[ci].getAttribute('align') || '').toLowerCase();
                                const v = (st || at || '').toLowerCase();
                                if (v === 'center' || v === 'right' || v === 'left') a = v;
                            } catch (eA) {}
                            aligns[ci] = a;
                        }
                    }
                    matrix.push(row);
                }
                // Prefer alignment from stored markdown (DOM often has no align attrs).
                try {
                    const blk = table.closest ? table.closest('.block') : null;
                    const stored = blk
                        ? parseTableMarkdown(blk.getAttribute('data-raw') || '')
                        : null;
                    if (stored && stored.align && stored.align.length) {
                        aligns = stored.align.slice();
                    }
                } catch (eS) {}
                let colCount = 0;
                for (let r = 0; r < matrix.length; r++) {
                    if (matrix[r].length > colCount) colCount = matrix[r].length;
                }
                for (let r = 0; r < matrix.length; r++) {
                    while (matrix[r].length < colCount) matrix[r].push('');
                }
                while (aligns.length < colCount) aligns.push('');
                let lines = [];
                lines.push('| ' + matrix[0].join(' | ') + ' |');
                lines.push('| ' + aligns.slice(0, colCount).map(function (a) {
                    return tableAlignToSep(a);
                    if (a === 'center') return ':---:';
                    if (a === 'right') return '---:';
                    if (a === 'left') return ':---';
                    return '---';
                }).join(' | ') + ' |');
                for (let r = 1; r < matrix.length; r++) {
                    lines.push('| ' + matrix[r].join(' | ') + ' |');
                }
                return lines.join('\n');
            }
        }

        function htmlToMarkdownForPaste(html, plain) {
            let text = htmlToMarkdown(html);
            if (!text || text.indexOf('\n') !== -1) return text;
            const pStr = plain != null ? String(plain) : '';
            if (pStr && !/[\r\n]/.test(pStr)) {
                const lm = /^[ \t\u00a0]+/.exec(pStr);
                const tm = /[ \t\u00a0]+$/.exec(pStr);
                if (lm && !/^[ \t\u00a0]/.test(text)) text = lm[0].replace(/\u00a0/g, ' ') + text;
                if (tm && !/[ \t\u00a0]$/.test(text)) text = text + tm[0].replace(/\u00a0/g, ' ');
            } else if (!pStr) {
                const sf = /<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/i.exec(html);
                const frag = (sf ? sf[1] : String(html).replace(/<\/?(?:html|body)[^>]*>/gi, ''))
                    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ');
                if (/^[ \t\u00a0]+/.test(frag) && !/^[ \t\u00a0]/.test(text)) text = ' ' + text;
                if (/[ \t\u00a0]+$/.test(frag) && !/[ \t\u00a0]$/.test(text)) text = text + ' ';
            }
            return text;
        }

        /**
         * Insert plain text like Ctrl+V. Used by the paste event and host menu (paste_text:).
         * One undo step. Source mode inserts at caret; WYSIWYG uses the block paste path.
         */
        /**
         * Text for execCommand('insertText') with its spaces kept. Chromium drops an
         * ordinary space it inserts at the end of a line (a cut "quick " pasted back came
         * out "quick"). keepTypedSpaces then collapses every remaining ordinary run and
         * only afterwards turns no-break spaces back into spaces — a second space you
         * type arrives as a no-break space, so it survives, but a paste is ordinary
         * spaces, so "go!   [weeping]" was saved and shown as "go! [weeping]".
         */
        function withKeptEdgeSpaces(s) {
            return String(s)
                .replace(/ {2,}/g, function (m) { return ' '.repeat(m.length); })
                .replace(/^ | $/g, ' ');
        }

        /** A heading, quote, or list marker with no body. The words live in the other half. */
        function structuralMarkerOnly(md) {
            const s = String(md == null ? '' : md);
            if (!s.length) return false;
            try {
                const p = parseListLine(s);
                if (p && String(p.body || '') === '') return true;
            } catch (e) {}
            if (/^#{1,6}[ \t]*$/.test(s)) return true;
            if (/^>[ \t]*$/.test(s)) return true;
            return false;
        }


        /** The host saved a picture beside the document: it goes at the end of the caret's line. */
        function insertPicture(path) {
            const at = commandPlace(), lines = at ? at.lines : documentLines(), i = at ? at.hi.index : lines.length - 1;
            const own = isMultilineBlockRaw(lines[i]), line = own ? i + 1 : i;      // a table or code block: below it
            applyEdit({ from: line, to: i, lines: [(own ? '' : lines[i]) + '![](' + path + ')'], caret: { line: line, end: true } });
        }
