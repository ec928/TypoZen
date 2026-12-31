// TypoZen module: 05d-paste.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Paste and drop: what the clipboard holds as Markdown, the lines it makes with the line it goes
// into, and one applyEdit. Ctrl+V and the menus' Paste are the same function.

        /** Pictures the window is still saving, by number: the line each goes on, the line itself and not its place in the file. */
        const _picturesOnTheirWay = new Map();
        let _pictureNumber = 0;

        /** Hand a pasted/dropped image to the host, which stores it beside the document. */
        function sendImageToHost(file) {
            if (!file || !mayEdit()) return false;
            const tell = tellAboutThis();       // another document may be on the page once it is read
            const n = ++_pictureNumber, place = commandPlace();
            _picturesOnTheirWay.set(n, { still: stillHere(), line: state.mode === 'source' || !place ? null : DocumentModel.blocks[place.hi.index] });
            const reader = new FileReader();
            reader.onerror = function () { _picturesOnTheirWay.delete(n); window.tzLogException('a pasted picture', reader.error); };
            reader.onload = function () {
                const res = String(reader.result || '');
                const comma = res.indexOf(',');
                if (comma < 0) { _picturesOnTheirWay.delete(n); return; }
                let ext = (file.type || 'image/png').split('/')[1] || 'png';
                ext = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
                if (ext === 'jpeg') ext = 'jpg';
                tell('image_paste:' + n + ':' + ext + ':' + res.slice(comma + 1));
            };
            reader.readAsDataURL(file);
            return true;
        }

        /** First image on the clipboard, or null. */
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

        /** Paste and drop, in Preview and in Source. Words win over the picture beside them: Excel's cells come as both. */
        [editor, sourceEditor].forEach(function (into) {
            const mine = function () { return (state.mode === 'source') === (into === sourceEditor); };
            into.addEventListener('paste', function (e) {
                if (!mine()) return;
                e.preventDefault();
                const plain = e.clipboardData.getData('text/plain'), img = !plain.trim() && firstImageFile(e.clipboardData);
                if (img) sendImageToHost(img);
                else pasteLikeCtrlV(e.clipboardData.getData('text/html'), plain);
            });
            into.addEventListener('drop', function (e) {
                const files = Array.from(e.dataTransfer.files), preview = into === editor;
                if (!mine() || (preview ? !editor.isContentEditable : !files.length)) return;     // Source takes text itself
                e.preventDefault();
                const at = preview && document.caretRangeFromPoint(e.clientX, e.clientY);
                keyboardToText();
                if (!preview) sourceEditor.caretToPoint(e.clientX, e.clientY);
                else if (at && editor.contains(at.startContainer)) selectRange(at);
                // Left to the browser, text made lines inside the line, and all but the first went at the next save.
                if (files.length) files.forEach(sendImageToHost);
                else pasteLikeCtrlV(e.dataTransfer.getData('text/html'), e.dataTransfer.getData('text/plain'));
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
            window.chrome.webview.postMessageWithAdditionalObjects('host_open_dropped', files);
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
            if (!mayEdit()) return;
            // TypoZen's own copy is marked, and its text keeps the Markdown. In code, marks would be letters.
            const rich = !plainOnly && html && html.indexOf('data-source="typozen"') < 0 && takesMarkdownFormatting() && !(plain && caretInCode());
            let text = rich ? htmlToMarkdownForPaste(html, plain) : '';
            // A cell holds words, not headings, lists, fences or tables; flatten multi-line Markdown keeping inline marks.
            if (plain && text.indexOf('\n') >= 0 && state.mode !== 'source' && whereIs({}).cell) {
                if (/(?:^|\n)\s*(?:```|~~~|\|)/.test(text)) {
                    text = '';
                } else {
                    text = text.split('\n').map(function (l) {
                        return l.trim().replace(/^(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?)/, '').trim();
                    }).filter(Boolean).join(' ');
                }
            }
            insertPastedPlainText(text || plain, !!text);
        }
        window.pasteLikeCtrlV = pasteLikeCtrlV;

        /** Is the caret in a code block? */
        function caretInCode() {
            if (state.mode === 'source') return tzFenceAt(sourceEditor.value, sourceEditor.selectionStart);
            const k = whereIs({});
            return !!k.block && !!k.block.querySelector('pre');
        }

        function insertPastedPlainText(text, fromHtml) {
            text = cleanPastedText(text == null ? '' : String(text), fromHtml);
            if (!text) return;
            if (state.mode === 'source') keyboardToText(); else bringCaretBack();
            if (state.mode === 'source') {
                sourceEdit(sourceEditor.selectionStart, sourceEditor.selectionEnd, text);
            } else editStep(function () { pasteAtCaret(text, fromHtml); });
            scheduleSavePreferences();
        }

        /** Plain text goes in as it is, as in Notepad: a last paragraph like the first was taken for a web page's
         *  repeat and dropped (2026-12-27). One line of formatted text keeps the spaces at its ends. */
        function cleanPastedText(was, fromHtml) {
            if (!fromHtml) return was.replace(/\r\n?/g, '\n');
            const text = was.trim(), lead = /^\s*/.exec(was)[0], trail = /\s*$/.exec(was)[0];
            return text.indexOf('\n') < 0 ? lead.replace(/[^ \t]/g, '') + text + trail.replace(/[^ \t]/g, '') : text;
        }

        function pasteAtCaret(text, fromHtml) {
            const oneLine = text.indexOf('\n') < 0;
            let k = whereIs({});
            // Over words in one line it takes their place, marks and all. Several lines in a code block or a cell go in at a caret.
            if (k.block && !k.caret && ((!oneLine && k.block.querySelector('pre, table')) || k.block !== getAncestorBlock(k.range.endContainer) || !k.block.contains(k.range.startContainer)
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
            const cell = cells[Math.max(0, n)];
            selectPoint(cell, n < 0 ? 0 : cell.childNodes.length);
        }

        function markAround(node, marks) {
            return (node.nodeType === 1 ? node : node.parentElement).closest(marks);
        }

        /** One line pasted into a line, or over words in it. */
        function pasteInLine(k, text) {
            const i = k.line, raw = documentLines()[i], at = getPlainOffsetsInBlock(k.block);
            // Onto an empty line it is that line, as written: a task keeps its box. Spaces already on it stay.
            if (!raw.trim() && text.trim()) {
                const after = raw.slice(at.end);
                applyEdit({ from: i, to: i, lines: [raw.slice(0, at.start) + text + after], caret: after ? { line: i, tail: after.length } : { line: i, end: true } });
                return;
            }
            // A line has one marker: in front of a list item's words the pasted one is dropped.
            if (at.start === 0 && k.caret && raw.indexOf('\n') < 0 && TZ_STARTS_WITH_MARKER_RE.test(raw)) {
                text = text.replace(TZ_STARTS_WITH_MARKER_RE, '') || text;
            }
            const rest = document.createRange();
            rest.selectNodeContents(k.block);
            rest.setStart(k.range.endContainer, k.range.endOffset);
            const caret = { line: i, tail: rest.toString().length, tailPics: rest.cloneContents().querySelectorAll('img').length };
            const marked = markAround(k.sel.anchorNode, 'strong, b, em, i, del, s, strike, code, a');
            // Markdown keeps its own marks rather than taking the caret's.
            const next = /[*_`~\[]/.test(text)
                ? insertMarkdownIntoLine(raw, at.start, text, at.end, i, at.pics) : null;
            if (next) { applyEdit({ from: i, to: i, lines: [next.raw], caret: caret }); return; }
            // Plain words take the caret's marks, as typing does: the browser puts them in, and the line
            // is drawn again, so Markdown in them shows as what it is.
            if (marked && marked.closest('strong, b')) text = text.replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2');
            editInPlace(k.block, function () { document.execCommand('insertText', false, text); });
            const line = lineOnPage(i);
            renderBlockPreview(line, line.getAttribute('data-raw'));
            placeCaret(caret);
        }

        /** Several lines pasted into a line split it: what was after the caret ends the last of them. */
        function pasteLines(k, raws) {
            const i = k.line, lines = documentLines(), cut = splitLine(k.range);
            const ownLine = function (raw) { return tzFenceRaw(raw) || /^\s*\|/.test(raw); };
            let head = cut.head, tail = cut.tail, end = cut.end, whole = false;
            const bare = structuralMarkerOnly(head), own = ownLine(raws[0]);      // a code block or table is a line of its own
            if (own && head.trim() && !bare) raws.unshift('');
            if (tail && ownLine(raws[raws.length - 1])) raws.push('');
            const last = raws.length - 1;
            if (bare) {
                // The caret is in front of a heading's, quote's or item's words. A line has one marker.
                if (!tail) {
                    if (own) head = '';
                    else if (tzStartsWithMarker(raws[0])) {
                        if (!/^\s/.test(raws[0])) raws[0] = /^\s*/.exec(head)[0] + raws[0];
                        head = '';
                    }
                } else if (tzStartsWithMarker(raws[last])) {
                    head = '';
                } else if (!raws[last].trim()) {                          // whole lines go above, and the line stays whole
                    tail = head + tail + end;
                    head = '';
                    whole = true;
                } else if (own || (!parseListLine(head) && !/^\s*>\s*$/.test(head))) {   // a heading's words keep it
                    raws[last] = head + raws[last];
                    tail += end;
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
            if (head) raws[0] = headingClosed(concatMarkdown(head, raws[0]), end);
            lines.splice.apply(lines, [i, 1].concat(raws));
            if (item && item.kind === 'ol') renumberFrom(lines, i + last);
            applyEdit({ lines: lines, reload: raws.some(ownLine), caret: whole ? { line: i + last, offset: 0 }
                : Object.assign({ line: i + last }, cut.left) });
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
                            pre.textContent = run.map(el => el.nodeName === 'BR' ? '' : codeText(el).replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');
                            parent.insertBefore(pre, run[0]);
                            for (const el of run) el.remove();
                        }
                        run = [];
                    };
                    for (const child of Array.prototype.slice.call(parent.children)) {
                        const tag = child.tagName.toLowerCase();
                        const isLeafBlock = BLOCKISH.test(tag) &&
                            !child.querySelector('div, p, li, section, article, pre, table');
                        // Between lines of code a <br> is a blank one.
                        if ((isLeafBlock || (tag === 'br' && run.length)) && isMonospaceStyled(child)) run.push(child);
                        else flush();
                    }
                    flush();
                }
            }

            /** The text of code as it is on screen: a <br> is a line's end, and so is each block of its own (VS Code: a <div> a line). */
            function codeText(el) {
                let out = '';
                (function walk(n) {
                    if (n.nodeType === 3) { out += n.nodeValue; return; }
                    if (n.nodeName === 'BR') { out += '\n'; return; }
                    const own = n !== el && /^(DIV|P|LI|TR)$/.test(n.nodeName);
                    if (own && out && !/\n$/.test(out)) out += '\n';
                    n.childNodes.forEach(walk);
                    if (own && !/\n$/.test(out)) out += '\n';
                })(el);
                return out.replace(/\r\n?/g, '\n');
            }

            let divsAreLines = false, inCell = false;
            const LINE_BLOCKS = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|ASIDE|FIGURE|FIGCAPTION|DL|DT|DD|ADDRESS|FORM|FIELDSET|BLOCKQUOTE)$/;
            {
                const doc = new DOMParser().parseFromString(extractClipboardHtmlFragment(html), 'text/html');
                groupMonospaceBlocks(doc.body);
                tidyPastedHtml(doc.body);
                // Gmail and Outlook on the web: one <div> a line, and <div><br></div> for a blank one.
                divsAreLines = Array.prototype.some.call(doc.body.querySelectorAll('div > br:only-child'),
                    function (b) { return !b.parentElement.textContent.trim(); });
                const md = walkNode(doc.body).trim();
                // One blank line between things is enough, but not in code, where each is a line of it.
                const lines = md.split('\n');
                // In a list in a list a code block is too far in to be one: three spaces at the most, for all its lines.
                for (let i = 0, out = 0, ticks = ''; i < lines.length; i++) {
                    const deep = ticks ? null : /^( {4,})(`{3,})[^`]*$/.exec(lines[i]);
                    if (deep) { out = deep[1].length - 3; ticks = deep[2]; }
                    if (!ticks) { if (tzFenceOpen(lines[i])) { ticks = tzFenceOpen(lines[i]).ticks; out = 0; } continue; }
                    lines[i] = lines[i].replace(new RegExp('^ {0,' + out + '}'), '');
                    if (!deep && tzFenceClose(lines[i], ticks)) ticks = '';
                }
                const code = tzFenceLineStates(lines);
                return lines.filter(function (l, i) { return code[i] || l || !i || lines[i - 1] || code[i - 1]; }).join('\n');
            }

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
                        const ws = a.style && (a.style.whiteSpace || a.style.whiteSpaceCollapse);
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
                if (node.hasAttribute && (node.hasAttribute('hidden')
                    || node.getAttribute('aria-hidden') === 'true')) return '';
                const role = (node.getAttribute && (node.getAttribute('role') || '')) || '';
                if (/^(banner|navigation|search|complementary)$/i.test(role)) return '';
                if (node.style && String(node.style.display).toLowerCase() === 'none') return '';
                if (node.style && String(node.style.visibility).toLowerCase() === 'hidden') return '';
                // These read their own rows and items: once here too, and again in each one inside another, was twice the work a level.
                if (tag === 'table') return '\n' + walkTable(node) + '\n\n';
                if (tag === 'ul' || tag === 'ol') return '\n' + walkList(node, tag === 'ol') + '\n\n';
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
                if (kids.trim() && !/^(em|i|strong|b|code|pre|h[1-6]|a|del|s)$/.test(tag) && !node.querySelector('pre')) {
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
                        if (bold && kids.trim()) kids = markWords(kids, '**');
                        if (italic && kids.trim()) kids = markWords(kids, '*');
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
                        kids = markWords(kids, '`');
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
                    case 'strong': case 'b': case 'em': case 'i':
                        return node.querySelector('pre') ? kids : inMarks(kids, /^[sb]/.test(tag) ? '**' : '*');
                    case 'input':
                        return node.getAttribute('type') === 'checkbox' && node.closest('li')
                            ? (node.hasAttribute('checked') ? '[x] ' : '[ ] ') : '';
                    case 'code':
                        // If inside <pre>, don't wrap in backticks (walkNode for <pre> handles it)
                        if (node.parentElement && node.parentElement.tagName === 'PRE') return kids;
                        return kids.trim() ? markWords(codeText(node).replace(/\s+/g, ' '), '`') : kids;     // a highlighter's bold is no mark here
                    case 'pre': {
                        const codeEl = node.querySelector('code'), content = codeText(node);
                        const named = [codeEl, node, node.parentElement].map(function (el) {
                            const m = el && /(?:^|\s)(?:language-|lang-|highlight-source-)([\w+#.-]+)/.exec(el.getAttribute('class') || '');
                            return m ? m[1] : '';
                        }).filter(Boolean)[0] || '';
                        // A cell is one line: its code is inline code, a <br> between the lines.
                        if (inCell) return content.replace(/\n+$/, '').split('\n').map(function (l) { return l.trim() ? markWords(l, '`') : ''; }).join('<br>');
                        return '\n' + tzCodeBlock('```' + named, content.replace(/\n$/, ''), '```') + '\n\n';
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
                    case 'li': return kids.trim();
                    case 'td': case 'th': return kids.trim() + '\n\n';     // of a table that only lays out a page (walkTable)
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
                const lines = [], first = ordered ? parseInt(ul.getAttribute('start'), 10) : 1;
                let n = first >= 0 ? first : 1;
                ul.childNodes.forEach(function (c) {
                    let content = walkNode(c).trim();
                    if (!content) return;
                    if (c.nodeName !== 'LI') { lines.push(content); return; }        // words or a list straight in a list are kept too
                    const prefix = ordered ? n++ + '. ' : '- ';
                    if (tzFenceOpen(content.split('\n')[0])) content = '\n' + content;       // code begins on a line of its own
                    // A nested list straight under its item, and in as far as the item's words. Lines of code stay as they are.
                    const rows = content.replace(/^(\[[ x]\])\s+/, '$1 ').split('\n'), code = tzFenceLineStates(rows);
                    lines.push(prefix + rows.filter(function (l, i) {
                        const next = rows.findIndex(function (r, j) { return j > i && r.trim(); });
                        return code[i] || l.trim() || !i || !(next > 0 && !code[next] && /^\s*([-*+]|\d+\.) /.test(rows[next]));
                    }).map(function (l, i) { return i && l ? ' '.repeat(prefix.length) + l : l; }).join('\n'));
                });
                return lines.join('\n');
            }

            function walkTable(table) {
                // Its own rows and cells, not those of a table in a cell: those words came two and three times (2026-12-29).
                const rows = Array.from(table.rows), title = table.caption ? walkKids(table.caption).trim() : '';
                const above = title ? title + '\n\n' : '';
                if (!rows.length) return title;
                // One that holds another lays out a page or a mail: its cells are read one after the other.
                if (!inCell && table.querySelector('table')) {
                    return above + rows.map(function (tr) { return Array.from(tr.cells).map(walkNode).join(''); }).join('').trim();
                }
                const matrix = [], aligns = [], wasInCell = inCell;
                inCell = true;
                rows.forEach(function (tr, ri) {
                    matrix.push(Array.from(tr.cells).map(function (cell, ci) {
                        if (ri === 0) {
                            const v = ((cell.style && cell.style.textAlign) || cell.getAttribute('align') || '').toLowerCase();
                            aligns[ci] = /^(center|right|left)$/.test(v) ? v : '';
                        }
                        return walkKids(cell).trim().replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
                    }));
                });
                inCell = wasInCell;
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
                }).join(' | ') + ' |');
                for (let r = 1; r < matrix.length; r++) {
                    lines.push('| ' + matrix[r].join(' | ') + ' |');
                }
                return above + lines.join('\n');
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
        /** A heading, quote, or list marker with no body. The words live in the other half. */
        function structuralMarkerOnly(md) {
            const s = String(md == null ? '' : md);
            if (!s.length) return false;
            const p = parseListLine(s);
            if (p && String(p.body || '') === '') return true;
            if (/^#{1,6}[ \t]*$/.test(s)) return true;
            if (/^>[ \t]*$/.test(s)) return true;
            return false;
        }


        /** The window has saved picture `n` as `path`, or could not (no path). It goes at the end of the line it was pasted on; with no
         *  number (the menu's Paste), or that line gone, of the caret's. */
        function insertPicture(path, n) {
            const asked = _picturesOnTheirWay.get(n);
            _picturesOnTheirWay.delete(n);
            if (!path) return;
            const at = commandPlace(), lines = at ? at.lines : documentLines(), its = asked && asked.still() && asked.line ? DocumentModel.blocks.indexOf(asked.line) : -1;
            const i = its >= 0 && state.mode !== 'source' ? its : at ? at.hi.index : lines.length - 1;
            const own = isMultilineBlockRaw(lines[i]), line = own ? i + 1 : i;      // a table or code block: below it
            applyEdit({ from: line, to: i, lines: [(own ? '' : lines[i]) + '![](' + path + ')'], caret: { line: line, end: true } });
            if (own && its >= 0 && state.mode !== 'source') _picturesOnTheirWay.forEach(function (p) { if (p.line === asked.line) p.line = DocumentModel.blocks[line]; });      // the next goes after this one
        }
