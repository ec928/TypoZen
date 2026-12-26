// TypoZen module: 05e-marks.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Bold, italic, strike, code and links in one line of Markdown. Text in, text out: nothing here
// knows about the page, the caret or undo (05f-format.js does).

        /** A line's block marker, its text, and a heading's closing #s. Marks go in the text only. */
        function lineParts(raw) {
            const pre = (String(raw).match(TZ_MARKER_PREFIX_RE) || [''])[0], text = String(raw).slice(pre.length);
            const close = /^#/.test(pre) ? (text.match(/\s+#+\s*$/) || [''])[0] : '';
            return { pre: pre, body: text.slice(0, text.length - close.length), post: close };
        }

        /**
         * Map visible plain-text offsets [plainStart, plainEnd) → raw markdown slice.
         * Mirrors parseInline() delimiter rules so markers/links/images/code spans stay
         * aligned with what Preview actually renders, and returns parsed span bounds.
         */
        function plainRangeToRawOffsets(raw, plainStart, plainEnd) {
            raw = String(raw || '');
            if (plainStart > plainEnd) {
                const t = plainStart; plainStart = plainEnd; plainEnd = t;
            }
            plainStart = Math.max(0, plainStart | 0);
            plainEnd = Math.max(0, plainEnd | 0);

            const n = raw.length;
            const hidden = new Array(n).fill(false);
            const spans = [];

            function isSafeUrlForOffset(dest, allowDataImage) {
                const esc = String(dest).replace(/&/g, '&amp;').replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
                return !!safeUrl(splitLinkTitle(esc).url, allowDataImage);
                const parts = esc.match(/^(\S+)(\s+(?:&quot;.*&quot;|&#39;.*&#39;))\s*$/);
                const u = String(parts ? parts[1] : esc).trim();
                if (!u || /&quot;|&#39;|&lt;|&gt;/.test(u)) return false;
                const probe = u.replace(/[\x00-\x20]/g, '').toLowerCase();
                if (allowDataImage && /^data:image\//.test(probe)) return true;
                return !/^(javascript|vbscript|data|about):/.test(probe);
            }

            // 1. Code spans first — literal body, no inner emphasis/links/images.
            let mask = raw.replace(/`([^`]*)`/g, function (m, body, offset) {
                const openStart = offset;
                const openEnd = offset + 1;
                const closeStart = openEnd + body.length;
                const closeEnd = offset + m.length;
                hidden[openStart] = true;
                hidden[closeStart] = true;
                spans.push({
                    kind: 'code',
                    marker: '`',
                    openStart: openStart,
                    openEnd: openEnd,
                    closeStart: closeStart,
                    closeEnd: closeEnd
                });
                return '\uE000'.repeat(m.length);
            });

            // 2. Images before links. Safe images render 0 visible chars; unsafe render alt as link.
            mask = mask.replace(TZ_MD_IMAGE, function (m, alt, dest, offset) {
                const rawDest = raw.slice(offset + 3 + alt.length, offset + m.length - 1);
                if (isSafeUrlForOffset(rawDest, true)) {
                    for (let k = offset; k < offset + m.length; k++) hidden[k] = true;
                    spans.push({
                        kind: 'image',
                        marker: '![',
                        openStart: offset,
                        openEnd: offset,
                        closeStart: offset + m.length,
                        closeEnd: offset + m.length
                    });
                    return '\uE000'.repeat(m.length);
                }
                const openStart = offset;
                const openEnd = offset + 2;
                const closeStart = openEnd + alt.length;
                const closeEnd = offset + m.length;
                for (let k = openStart; k < openEnd; k++) hidden[k] = true;
                for (let k = closeStart; k < closeEnd; k++) hidden[k] = true;
                spans.push({
                    kind: 'image-link',
                    marker: '![',
                    openStart: openStart,
                    openEnd: openEnd,
                    closeStart: closeStart,
                    closeEnd: closeEnd
                });
                return '\uE000\uE000' + alt + '\uE000'.repeat(closeEnd - closeStart);
            });

            // 3. Links — hide [ and ](dest), keep label exposed for emphasis.
            mask = mask.replace(TZ_MD_LINK, function (m, label, dest, offset) {
                const openStart = offset;
                const openEnd = offset + 1;
                const closeStart = openEnd + label.length;
                const closeEnd = offset + m.length;
                hidden[openStart] = true;
                for (let k = closeStart; k < closeEnd; k++) hidden[k] = true;
                spans.push({
                    kind: 'link',
                    marker: '[',
                    openStart: openStart,
                    openEnd: openEnd,
                    closeStart: closeStart,
                    closeEnd: closeEnd
                });
                return '\uE000' + label + '\uE000'.repeat(closeEnd - closeStart);
            });

            // 4. Strike & emphasis in parseInline's exact order.
            const rules = [
                { kind: 'strike', marker: '~~', re: /~~(?=\S)(.*?\S)~~/g, hasLead: false },
                { kind: 'bolditalic', marker: '***', re: /\*\*\*(?=\S)(.*?\S)\*\*\*/g, hasLead: false },
                { kind: 'bolditalic', marker: '___', re: /(^|[^\w])___(?=\S)(.*?\S)___(?!\w)/g, hasLead: true },
                { kind: 'bold', marker: '**', re: /\*\*(?=\S)(.*?\S)\*\*/g, hasLead: false },
                { kind: 'bold', marker: '__', re: /(^|[^\w])__(?=\S)(.*?\S)__(?!\w)/g, hasLead: true },
                { kind: 'italic', marker: '*', re: /\*(?=\S)(.*?\S)\*/g, hasLead: false },
                { kind: 'italic', marker: '_', re: /(^|[^\w])_(?=\S)(.*?\S)_(?!\w)/g, hasLead: true }
            ];
            for (let ri = 0; ri < rules.length; ri++) {
                const rule = rules[ri];
                mask = mask.replace(rule.re, function () {
                    const offset = arguments[arguments.length - 2];
                    const lead = rule.hasLead ? arguments[1] : '';
                    const inner = rule.hasLead ? arguments[2] : arguments[1];
                    const mLen = rule.marker.length;
                    const openStart = offset + lead.length;
                    const openEnd = openStart + mLen;
                    const closeStart = openEnd + inner.length;
                    const closeEnd = closeStart + mLen;
                    for (let k = openStart; k < openEnd; k++) hidden[k] = true;
                    for (let k = closeStart; k < closeEnd; k++) hidden[k] = true;
                    spans.push({
                        kind: rule.kind,
                        marker: rule.marker,
                        openStart: openStart,
                        openEnd: openEnd,
                        closeStart: closeStart,
                        closeEnd: closeEnd
                    });
                    return lead + '\uE000'.repeat(mLen) + inner + '\uE000'.repeat(mLen);
                });
            }

            const plainToRaw = [];
            for (let k = 0; k < n; k++) {
                if (!hidden[k]) plainToRaw.push(k);
            }
            const plainLength = plainToRaw.length;
            const ps = Math.min(plainLength, plainStart);
            const pe = Math.min(plainLength, plainEnd);
            let r0, r1;
            if (ps === pe) {
                r0 = ps < plainLength ? plainToRaw[ps] : n;
                r1 = r0;
            } else {
                r0 = plainToRaw[ps];
                r1 = plainToRaw[pe - 1] + 1;
            }
            return { r0: r0, r1: r1, plainLength: plainLength, spans: spans, plainToRaw: plainToRaw };
        }

        /**
         * Parse inline markdown → plain text + per-character mark flags.
         * Uses parseInline HTML so Preview and the toggle model share one truth.
         */
        function plainAndMarksFromMarkdown(body) {
            body = String(body == null ? '' : body);
            const htmlStr = parseInline(body);
            const plainChars = [];
            const marks = [];
            try {
                if (typeof document !== 'undefined' && document.createElement) {
                    const div = document.createElement('div');
                    div.innerHTML = htmlStr;
                    function walk(node, st) {
                        if (!node) return;
                        if (node.nodeType === 3) {
                            const t = String(node.nodeValue || '');
                            for (let i = 0; i < t.length; i++) {
                                const ch = t.charAt(i);
                                if (ch === '​') continue;
                                plainChars.push(ch);
                                marks.push({
                                    bold: !!st.bold,
                                    italic: !!st.italic,
                                    strike: !!st.strike
                                });
                            }
                            return;
                        }
                        if (node.nodeType !== 1) return;
                        const tag = (node.tagName || '').toLowerCase();
                        const next = {
                            bold: st.bold || tag === 'strong' || tag === 'b',
                            italic: st.italic || tag === 'em' || tag === 'i',
                            strike: st.strike || tag === 'del' || tag === 's' || tag === 'strike'
                        };
                        const kids = node.childNodes;
                        for (let k = 0; k < kids.length; k++) walk(kids[k], next);
                    }
                    walk(div, { bold: false, italic: false, strike: false });
                    const plainJoined = plainChars.join('');
                    for (let i = 0; i < plainJoined.length; i++) {
                        if (/\s/.test(plainJoined.charAt(i))) {
                            marks[i] = { bold: false, italic: false, strike: false };
                        }
                    }
                    return { plain: plainJoined, marks: marks, html: htmlStr };
                }
            } catch (eDom) {}
            const stripped = String(htmlStr).replace(/<[^>]+>/g, '');
            for (let i = 0; i < stripped.length; i++) {
                plainChars.push(stripped.charAt(i));
                marks.push({ bold: false, italic: false, strike: false });
            }
            return { plain: plainChars.join(''), marks: marks, html: htmlStr };
        }

        /**
         * Emit clean inline markdown from plain text + per-character marks.
         * bold+italic uses **_text_** so adjacent runs do not glue into ***** soup.
         */
        function emitInlineMarkdownFromMarks(plain, marks) {
            plain = String(plain == null ? '' : plain);
            if (!marks || !marks.length) return plain;
            function same(a, b) {
                return !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.strike === !!b.strike;
            }
            function wrapRun(text, m) {
                if (!text) return '';
                // parseInline requires markers to hug non-space (\S). Keep leading/trailing
                // spaces outside markers so "hello " / " hi" never produce **hello **.
                if (!/\S/.test(text)) return text;
                const lead = (text.match(/^\s*/) || [''])[0];
                const trail = (text.match(/\s*$/) || [''])[0];
                const core = text.slice(lead.length, text.length - trail.length);
                if (!core) return text;
                let s = core;
                if (m.bold && m.italic) s = '***' + s + '***';
                else if (m.bold) s = '**' + s + '**';
                else if (m.italic) s = '*' + s + '*';
                if (m.strike) s = '~~' + s + '~~';
                return lead + s + trail;
            }
            let out = '';
            let i = 0;
            let prevPiece = '';
            while (i < plain.length) {
                const m = marks[i] || { bold: false, italic: false, strike: false };
                let j = i + 1;
                while (j < plain.length && same(marks[j] || {}, m)) j++;
                let piece = wrapRun(plain.slice(i, j), m);
                // Prevent **aa*****bb*** glue across runs (ZWSP skipped on decode).
                if (prevPiece && /[*~]$/.test(prevPiece) && /^[*~]/.test(piece)) {
                    out += '​';
                }
                out += piece;
                prevPiece = piece;
                i = j;
            }
            return out;
        }

        /**
         * Wrap/toggle inline mark around a plain-text range inside one block's Markdown.
         * Bold/italic/strike: decode → toggle per-character marks → emit clean markdown
         * (no marker-soup surgery). Prefixes (# / > / - / 1.) preserved; offsets are plain.
         */
        function applyInlineFormatToRaw(raw, plainStart, plainEnd, type, opts) {
            raw = String(raw || '');
            if (raw.indexOf('\n') >= 0) return null;
            if (plainStart > plainEnd) {
                const t = plainStart; plainStart = plainEnd; plainEnd = t;
            }
            const pref = raw.match(TZ_MARKER_PREFIX_RE);
            const prefix = pref ? pref[0] : '';
            let body = raw.slice(prefix.length);
            let suffix = '';
            if (prefix && /^#/.test(prefix)) {
                const closeM = body.match(/\s+#+\s*$/);
                if (closeM) {
                    suffix = closeM[0];
                    body = body.slice(0, body.length - suffix.length);
                }
            }

            function withPrefix(newBody) { return prefix + newBody + suffix; }

            if (type === 'bold' || type === 'italic' || type === 'strike') {
                // The marks model below holds text and bold/italic/strike, nothing else. Written
                // back, it deleted link addresses, images and code marks from the whole line. So
                // its answer is used only if nothing but those marks changed; otherwise only the
                // selection is touched.
                // Underscores count as text: the model writes __b__ back as **b**.
                const marksOnly = function (s) { return String(s).replace(/[*~​]/g, ''); };
                const modelled = applyMarksModelToBody(body, plainStart, plainEnd, type);
                if (marksOnly(modelled) === marksOnly(body)) return withPrefix(modelled);
                if (opts && opts.refuseIfLossy) return null;
                const m0 = type === 'bold' ? '**' : type === 'italic' ? '*' : '~~';
                const o = plainRangeToRawOffsets(body, plainStart, plainEnd);
                const spans = o.spans || [];
                const plainToRaw = o.plainToRaw || [];
                if (plainStart === plainEnd) {
                    for (let si = 0; si < spans.length; si++) {
                        const s = spans[si];
                        if (s.kind === 'code' && s.openEnd <= o.r0 && o.r0 <= s.closeStart) return null;
                    }
                    return withPrefix(body.slice(0, o.r0) + m0 + m0 + body.slice(o.r0));
                }
                const ps = Math.max(0, Math.min(plainToRaw.length, plainStart | 0));
                const pe = Math.max(ps, Math.min(plainToRaw.length, plainEnd | 0));
                let tps = ps, tpe = pe;
                while (tps < tpe && /\s/.test(body.charAt(plainToRaw[tps]))) tps++;
                while (tpe > tps && /\s/.test(body.charAt(plainToRaw[tpe - 1]))) tpe--;
                if (tps >= tpe) return null;
                let r0 = plainToRaw[tps];
                let r1 = plainToRaw[tpe - 1] + 1;
                for (let si = 0; si < spans.length; si++) {
                    const s = spans[si];
                    if (s.kind === 'code' && s.openEnd <= r0 && r1 <= s.closeStart
                        && (r0 > s.openEnd || r1 < s.closeStart)) {
                        return null;
                    }
                }
                let changed = true;
                while (changed) {
                    changed = false;
                    for (let si = 0; si < spans.length; si++) {
                        const s = spans[si];
                        if (s.kind === 'code' || s.kind === 'image') {
                            if (s.openStart < r1 && s.closeEnd > r0) {
                                const n0 = Math.min(r0, s.openStart);
                                const n1 = Math.max(r1, s.closeEnd);
                                if (n0 !== r0 || n1 !== r1) { r0 = n0; r1 = n1; changed = true; }
                            }
                            continue;
                        }
                        if (s.openEnd <= r0 && r1 <= s.closeStart) continue;
                        if (s.openStart < r0 && s.closeEnd > r0 && s.closeStart < r1) {
                            const betweenOpen = body.slice(s.openEnd, r0);
                            if (s.openEnd <= r0 && !/\S/.test(betweenOpen)) {
                                r0 = s.openStart;
                                changed = true;
                                continue;
                            }
                        }
                        if (s.openStart < r1 && s.closeEnd > r1 && r0 < s.openEnd) {
                            const betweenClose = body.slice(r1, s.closeStart);
                            if (r1 <= s.closeStart && !/\S/.test(betweenClose)) {
                                r1 = s.closeEnd;
                                changed = true;
                                continue;
                            }
                        }
                    }
                }
                const sel = body.slice(r0, r1);
                let around = body.slice(Math.max(0, r0 - m0.length), r0) === m0 && body.slice(r1, r1 + m0.length) === m0;
                if (around && m0 === '*') {
                    const singleStar = (r0 < 2 || body[r0 - 2] !== '*') && body[r1 + 1] !== '*';
                    const tripleStar = r0 >= 3 && body.slice(r0 - 3, r0) === '***' && body.slice(r1, r1 + 3) === '***';
                    around = singleStar || tripleStar;
                } else if (around && m0 === '**') {
                    const exactDouble = (r0 < 3 || body[r0 - 3] !== '*') && body[r1 + 2] !== '*';
                    const tripleStar = r0 >= 3 && body.slice(r0 - 3, r0) === '***' && body.slice(r1, r1 + 3) === '***';
                    around = exactDouble || tripleStar;
                }
                if (around) return withPrefix(body.slice(0, r0 - m0.length) + sel + body.slice(r1 + m0.length));
                const sp = sel.match(/^(\s*)([\s\S]*?)(\s*)$/);
                return withPrefix(body.slice(0, r0) + sp[1] + m0 + sp[2] + m0 + sp[3] + body.slice(r1));
            }
            return applyInlineFormatRest(body, plainStart, plainEnd, type, withPrefix);
        }

        /** The marks model: bold, italic and strike toggled over a plain-text range of a line. */
        function applyMarksModelToBody(body, plainStart, plainEnd, type) {
            const withPrefix = function (x) { return x; };
            {
                const pm = plainAndMarksFromMarkdown(body);
                const n = pm.plain.length;
                let a = Math.max(0, plainStart | 0);
                let b = Math.max(0, plainEnd | 0);
                if (a > n) a = n;
                if (b > n) b = n;
                if (a > b) { const t = a; a = b; b = t; }

                if (a === b) {
                    const left = emitInlineMarkdownFromMarks(pm.plain.slice(0, a), pm.marks.slice(0, a));
                    const right = emitInlineMarkdownFromMarks(pm.plain.slice(a), pm.marks.slice(a));
                    const empty = type === 'bold' ? '****' : type === 'italic' ? '**' : '~~~~';
                    return withPrefix(left + empty + right);
                }

                const flag = type;
                // Only non-space characters participate (spaces never carry marks).
                const idxs = [];
                for (let i = a; i < b; i++) {
                    if (i < pm.plain.length && !/\s/.test(pm.plain.charAt(i))) idxs.push(i);
                }
                let allOn = idxs.length > 0;
                for (let i = 0; i < idxs.length; i++) {
                    const ix = idxs[i];
                    if (!pm.marks[ix] || !pm.marks[ix][flag]) { allOn = false; break; }
                }
                for (let i = 0; i < idxs.length; i++) {
                    const ix = idxs[i];
                    if (!pm.marks[ix]) pm.marks[ix] = { bold: false, italic: false, strike: false };
                    pm.marks[ix][flag] = !allOn;
                }
                // Whitespace cannot carry emphasis through parseInline — drop flags on spaces.
                for (let i = 0; i < pm.plain.length; i++) {
                    if (/\s/.test(pm.plain.charAt(i))) {
                        pm.marks[i] = { bold: false, italic: false, strike: false };
                    }
                }
                return withPrefix(emitInlineMarkdownFromMarks(pm.plain, pm.marks));
            }
        }

        function applyInlineFormatRest(body, plainStart, plainEnd, type, withPrefix) {
            const offs = plainRangeToRawOffsets(body, plainStart, plainEnd);
            const r0 = offs.r0, r1 = offs.r1;
            const spans = offs.spans || [];
            const plainToRaw = offs.plainToRaw || [];

            function expandSpanBounds(tr0, tr1) {
                let c0 = tr0, c1 = tr1;
                let changed = true;
                while (changed) {
                    changed = false;
                    for (let si = 0; si < spans.length; si++) {
                        const s = spans[si];
                        if (s.kind === 'code' || s.kind === 'image') {
                            if (s.openStart < c1 && s.closeEnd > c0) {
                                const n0 = Math.min(c0, s.openStart);
                                const n1 = Math.max(c1, s.closeEnd);
                                if (n0 !== c0 || n1 !== c1) { c0 = n0; c1 = n1; changed = true; }
                            }
                            continue;
                        }
                        if (s.openEnd <= c0 && c1 <= s.closeStart) continue;
                        if (s.openStart < c0 && s.closeEnd > c0 && s.closeStart < c1) {
                            const betweenOpen = body.slice(s.openEnd, c0);
                            if (s.openEnd <= c0 && !/\S/.test(betweenOpen)) {
                                c0 = s.openStart;
                                changed = true;
                                continue;
                            }
                        }
                        if (s.openStart < c1 && s.closeEnd > c1 && c0 < s.openEnd) {
                            const betweenClose = body.slice(c1, s.closeStart);
                            if (c1 <= s.closeStart && !/\S/.test(betweenClose)) {
                                c1 = s.closeEnd;
                                changed = true;
                                continue;
                            }
                        }
                    }
                }
                return { c0: c0, c1: c1 };
            }

            function splitSpanCrossings(c0, c1, stripLinkMid) {
                let before = body.slice(0, c0);
                let mid = body.slice(c0, c1);
                let after = body.slice(c1);
                const crossStart = [];
                const crossEnd = [];
                for (let si = 0; si < spans.length; si++) {
                    const s = spans[si];
                    if (s.kind === 'code' || s.kind === 'image') continue;
                    if (s.openStart < c0 && c0 < s.closeStart && s.closeStart < c1) {
                        crossStart.push(s);
                    } else if (c0 <= s.openStart && s.openStart < c1 && c1 < s.closeStart) {
                        crossEnd.push(s);
                    }
                }
                crossStart.sort(function (a, b) { return b.openStart - a.openStart; });
                for (let si = 0; si < crossStart.length; si++) {
                    const s = crossStart[si];
                    const openStr = body.slice(s.openStart, s.openEnd);
                    const closeStr = body.slice(s.closeStart, s.closeEnd);
                    const mb = before.match(/^([\s\S]*?)(\s*)$/);
                    before = mb[1] + closeStr + mb[2];
                    if (stripLinkMid && (s.kind === 'link' || s.kind === 'image-link')) {
                        const relClose = s.closeStart - c0;
                        const relEnd = s.closeEnd - c0;
                        if (relClose >= 0 && relEnd <= mid.length) {
                            mid = mid.slice(0, relClose) + mid.slice(relEnd);
                        }
                    } else {
                        const mm = mid.match(/^(\s*)([\s\S]*)$/);
                        mid = mm[1] + openStr + mm[2];
                    }
                }
                crossEnd.sort(function (a, b) { return a.closeStart - b.closeStart; });
                for (let si = 0; si < crossEnd.length; si++) {
                    const s = crossEnd[si];
                    const openStr = body.slice(s.openStart, s.openEnd);
                    const closeStr = body.slice(s.closeStart, s.closeEnd);
                    if (stripLinkMid && (s.kind === 'link' || s.kind === 'image-link')) {
                        const relOpen = s.openStart - c0;
                        const relOpenEnd = s.openEnd - c0;
                        if (relOpen >= 0 && relOpenEnd <= mid.length) {
                            mid = mid.slice(0, relOpen) + mid.slice(relOpenEnd);
                        }
                    } else {
                        const mm = mid.match(/^([\s\S]*?)(\s*)$/);
                        mid = mm[1] + closeStr + mm[2];
                    }
                    const ma = after.match(/^(\s*)([\s\S]*)$/);
                    after = ma[1] + openStr + ma[2];
                }
                return { before: before, mid: mid, after: after };
            }

            if (type === 'link') {
                if (plainStart === plainEnd) {
                    for (let si = 0; si < spans.length; si++) {
                        const s = spans[si];
                        if (s.kind === 'code' && s.openEnd <= r0 && r0 <= s.closeStart) return null;
                    }
                    const lt0 = (_pendingLink && _pendingLink.text) || 'Link Text';
                    const lu0 = (_pendingLink && _pendingLink.url) || 'https://';
                    return withPrefix(body.slice(0, r0) + '[' + lt0 + '](' + lu0 + ')' + body.slice(r0));
                }

                const ps = Math.max(0, Math.min(plainToRaw.length, plainStart | 0));
                const pe = Math.max(ps, Math.min(plainToRaw.length, plainEnd | 0));
                let tps = ps, tpe = pe;
                while (tps < tpe && /\s/.test(body.charAt(plainToRaw[tps]))) tps++;
                while (tpe > tps && /\s/.test(body.charAt(plainToRaw[tpe - 1]))) tpe--;
                if (tps >= tpe) return null;
                const tr0 = plainToRaw[tps];
                const tr1 = plainToRaw[tpe - 1] + 1;

                // Existing link matching or enclosing selection.
                for (let si = 0; si < spans.length; si++) {
                    const s = spans[si];
                    if (s.kind !== 'link' && s.kind !== 'image-link') continue;
                    if ((r0 === s.openEnd && r1 === s.closeStart) || (tr0 === s.openEnd && tr1 === s.closeStart)) {
                        if (!_pendingLink) {
                            return withPrefix(body.slice(0, s.openStart) + body.slice(s.openEnd, s.closeStart) + body.slice(s.closeEnd));
                        }
                        const lt1 = _pendingLink.text || body.slice(s.openEnd, s.closeStart);
                        const lu1 = _pendingLink.url || 'https://';
                        return withPrefix(body.slice(0, s.openStart) + '[' + lt1 + '](' + lu1 + ')' + body.slice(s.closeEnd));
                    }
                    if (s.openEnd <= tr0 && tr1 <= s.closeStart) {
                        const destPart = body.slice(s.closeStart, s.closeEnd);
                        const left = body.slice(s.openEnd, tr0);
                        const midText = body.slice(tr0, tr1);
                        const right = body.slice(tr1, s.closeStart);
                        const lm = left.match(/^([\s\S]*?)(\s*)$/);
                        const rm = right.match(/^(\s*)([\s\S]*)$/);
                        const leftOut = lm[1] ? '[' + lm[1] + destPart + lm[2] : left;
                        const rightOut = rm[2] ? rm[1] + '[' + rm[2] + destPart : right;
                        const lt2 = (_pendingLink && _pendingLink.text) || midText;
                        const lu2 = (_pendingLink && _pendingLink.url) || 'https://';
                        return withPrefix(body.slice(0, s.openStart) + leftOut + '[' + lt2 + '](' + lu2 + ')' + rightOut + body.slice(s.closeEnd));
                    }
                }

                // Existing code span matching or enclosing selection.
                for (let si = 0; si < spans.length; si++) {
                    const s = spans[si];
                    if (s.kind !== 'code') continue;
                    if ((r0 === s.openEnd && r1 === s.closeStart) || (tr0 === s.openEnd && tr1 === s.closeStart)) {
                        const codeRaw = body.slice(s.openStart, s.closeEnd);
                        const lt3 = (_pendingLink && _pendingLink.text) || codeRaw;
                        const lu3 = (_pendingLink && _pendingLink.url) || 'https://';
                        return withPrefix(body.slice(0, s.openStart) + '[' + lt3 + '](' + lu3 + ')' + body.slice(s.closeEnd));
                    }
                    if (s.openEnd <= tr0 && tr1 <= s.closeStart) {
                        const left = body.slice(s.openEnd, tr0);
                        const midText = body.slice(tr0, tr1);
                        const right = body.slice(tr1, s.closeStart);
                        const lm = left.match(/^([\s\S]*?)(\s*)$/);
                        const rm = right.match(/^(\s*)([\s\S]*)$/);
                        const leftOut = lm[1] ? '`' + lm[1] + '`' + lm[2] : left;
                        const rightOut = rm[2] ? rm[1] + '`' + rm[2] + '`' : right;
                        const lt4 = (_pendingLink && _pendingLink.text) || midText;
                        const lu4 = (_pendingLink && _pendingLink.url) || 'https://';
                        return withPrefix(body.slice(0, s.openStart) + leftOut + '[' + lt4 + '](' + lu4 + ')' + rightOut + body.slice(s.closeEnd));
                    }
                }

                const bndL = expandSpanBounds(tr0, tr1);
                const splitL = splitSpanCrossings(bndL.c0, bndL.c1, true);
                const matchL = splitL.mid.match(/^(\s*)([\s\S]*?)(\s*)$/);
                const lt = (_pendingLink && _pendingLink.text) || (matchL && matchL[2]) || 'Link Text';
                const lu = (_pendingLink && _pendingLink.url) || 'https://';
                return withPrefix(splitL.before + matchL[1] + '[' + lt + '](' + lu + ')' + matchL[3] + splitL.after);
            }

            if (type === 'code') {
                if (plainStart === plainEnd) {
                    for (let si = 0; si < spans.length; si++) {
                        const s = spans[si];
                        if (s.kind === 'code' && s.openEnd <= r0 && r0 <= s.closeStart) return null;
                    }
                    return withPrefix(body.slice(0, r0) + '``' + body.slice(r0));
                }

                // Trim outer whitespace in plain coordinates so trailing spaces stay outside backticks.
                const ps = Math.max(0, Math.min(plainToRaw.length, plainStart | 0));
                const pe = Math.max(ps, Math.min(plainToRaw.length, plainEnd | 0));
                let tps = ps, tpe = pe;
                while (tps < tpe && /\s/.test(body.charAt(plainToRaw[tps]))) tps++;
                while (tpe > tps && /\s/.test(body.charAt(plainToRaw[tpe - 1]))) tpe--;
                if (tps >= tpe) return null;
                const tr0 = plainToRaw[tps];
                const tr1 = plainToRaw[tpe - 1] + 1;

                // Toggle OFF when selection matches an existing code span, or split inside one.
                for (let si = 0; si < spans.length; si++) {
                    const s = spans[si];
                    if (s.kind !== 'code') continue;
                    if ((r0 === s.openEnd && r1 === s.closeStart) || (tr0 === s.openEnd && tr1 === s.closeStart)) {
                        return withPrefix(body.slice(0, s.openStart) + body.slice(s.openEnd, s.closeStart) + body.slice(s.closeEnd));
                    }
                    if (s.openEnd <= tr0 && tr1 <= s.closeStart) {
                        const left = body.slice(s.openEnd, tr0);
                        const mid = body.slice(tr0, tr1);
                        const right = body.slice(tr1, s.closeStart);
                        const lm = left.match(/^([\s\S]*?)(\s*)$/);
                        const rm = right.match(/^(\s*)([\s\S]*)$/);
                        const leftOut = lm[1] ? '`' + lm[1] + '`' + lm[2] : left;
                        const rightOut = rm[2] ? rm[1] + '`' + rm[2] + '`' : right;
                        return withPrefix(body.slice(0, s.openStart) + leftOut + mid + rightOut + body.slice(s.closeEnd));
                    }
                }

                const bnd = expandSpanBounds(tr0, tr1);
                const split = splitSpanCrossings(bnd.c0, bnd.c1, false);
                const cleanMid = split.mid.replace(/`/g, '');
                const match = cleanMid.match(/^(\s*)([\s\S]*?)(\s*)$/);
                if (!match || !match[2]) return null;
                return withPrefix(split.before + match[1] + '`' + match[2] + '`' + match[3] + split.after);
            }

            return null;
        }

        /** A line a mark never goes on: a table, a fenced block or its fence, a rule, a
         *  callout's marker line, a line that is only a picture. */
        function isInlineUnmarkableRaw(raw) {
            raw = String(raw == null ? '' : raw);
            // "~~~" here is the scene break, a rule, not a fence.
            return isMultilineBlockRaw(raw) || tzFenceOpen(raw.split('\n')[0])
                || /^\s*(?:~~~|\||(?:---+|\*\*\*+|___+)\s*$|>\s*\[![A-Za-z]+\]|!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)\s*$)/i.test(raw);
        }

        /**
         * Put bold, italic or strike on (or take it off) characters a..b of one line's text
         * (no marker), counted in the words shown. Returns the new text, or null when no
         * way of writing it shows the same words with exactly that range changed.
         *
         * Turning on, the range first grows over letters touching it that already have the
         * mark, so one mark never starts right where another ends. A marked word next to it stays
         * as it was written. Each candidate is rendered and checked: same words, the range all on (or all
         * off), every other word's bold, italic and strike as they were.
         */
        function markRangeInLine(body, a, b, type, turnOn) {
            body = String(body == null ? '' : body);
            const m = type === 'bold' ? '**' : type === 'italic' ? '*' : '~~';
            const before = plainAndMarksFromMarkdown(body);
            const n = before.plain.length;
            const sp = function (c) { return /\s/.test(before.plain.charAt(c)); };
            const on = function (pm, c, t) { return !!(pm.marks[c] && pm.marks[c][t || type]); };
            a = Math.max(0, Math.min(a | 0, n)); b = Math.max(a, Math.min(b | 0, n));
            if (turnOn) {
                while (a > 0 && !sp(a - 1) && on(before, a - 1)) a--;
                while (b < n && !sp(b) && on(before, b)) b++;
            }
            while (a < b && sp(a)) a++;
            while (b > a && sp(b - 1)) b--;
            if (a >= b) return null;
            const ok = function (cand) {
                const pm = plainAndMarksFromMarkdown(cand);
                if (pm.plain !== before.plain) return false;
                for (let c = 0; c < n; c++) {
                    if (sp(c)) continue;
                    if (on(pm, c) !== ((c >= a && c < b) ? turnOn : on(before, c))) return false;
                    if (type !== 'bold' && on(pm, c, 'bold') !== on(before, c, 'bold')) return false;
                    if (type !== 'italic' && on(pm, c, 'italic') !== on(before, c, 'italic')) return false;
                    if (type !== 'strike' && on(pm, c, 'strike') !== on(before, c, 'strike')) return false;
                }
                return true;
            };
            const strip = function (s) {
                if (type === 'bold') return s.replace(/\*\*/g, '');
                if (type === 'strike') return s.replace(/~~/g, '');
                return s.replace(/(^|[^*\\])\*(?!\*)/g, '$1');
            };
            const o = plainRangeToRawOffsets(body, a, b);
            // The range's ends in the Markdown, and the same ends moved outside any marks,
            // code span or link they touch.
            const starts = [o.r0];
            let s = o.r0; while (s > 0 && /[*_~]/.test(body.charAt(s - 1))) s--;
            if (s !== o.r0) starts.push(s);
            [o.r0, s].forEach(function (x) { if (x > 0 && /[`\[]/.test(body.charAt(x - 1)) && starts.indexOf(x - 1) < 0) starts.push(x - 1); });
            const ends = [o.r1];
            let e = o.r1; while (e < body.length && /[*_~]/.test(body.charAt(e))) e++;
            if (e !== o.r1) ends.push(e);
            [o.r1, e].forEach(function (x) {
                if (body.charAt(x) === '`' && ends.indexOf(x + 1) < 0) ends.push(x + 1);
                if (body.charAt(x) === ']' && body.charAt(x + 1) === '(') {
                    const close = body.indexOf(')', x);
                    if (close > 0 && ends.indexOf(close + 1) < 0) ends.push(close + 1);
                }
            });
            // Also include enclosing/touching parsed span edges (handles nested **[link](url)**).
            const oSpans = o.spans || [];
            let spChanged = true;
            while (spChanged) {
                spChanged = false;
                for (let si = 0; si < oSpans.length; si++) {
                    const spn = oSpans[si];
                    if ((starts.indexOf(spn.openEnd) >= 0 || (spn.openStart < o.r0 && o.r0 <= spn.openEnd))
                        && starts.indexOf(spn.openStart) < 0) {
                        starts.push(spn.openStart);
                        spChanged = true;
                    }
                    if ((ends.indexOf(spn.closeStart) >= 0 || (spn.closeStart <= o.r1 && o.r1 < spn.closeEnd))
                        && ends.indexOf(spn.closeEnd) < 0) {
                        ends.push(spn.closeEnd);
                        spChanged = true;
                    }
                }
            }
            const cands = [];
            for (let i = 0; i < starts.length; i++) for (let j = 0; j < ends.length; j++) {
                const s0 = starts[i], e0 = ends[j];
                if (s0 >= e0) continue;
                const mid = body.slice(s0, e0);
                if (turnOn) { cands.push(body.slice(0, s0) + m + strip(mid) + m + body.slice(e0)); cands.push(body.slice(0, s0) + m + mid + m + body.slice(e0)); }
                else cands.push(body.slice(0, s0) + strip(mid) + body.slice(e0));
            }
            // Last: the marks model. Right, but it writes a mark round each word.
            try {
                const viaModel = applyInlineFormatToRaw(body, a, b, type, { refuseIfLossy: true });
                if (viaModel != null) cands.push(viaModel);
            } catch (eM) {}
            const right = cands.filter(function (c) { return c !== body && ok(c); });
            // Four or more asterisks together are asterisks to other programs: the last choice.
            const best = right.find(function (c) { return !/\*{4,}/.test(c); }) || right[0];
            if (best || !turnOn) return best || null;
            // It starts or ends part-way through words that have the mark: theirs is made longer.
            let from = a, to = b;
            while (from > 0 && (sp(from - 1) || on(before, from - 1))) from--;
            while (to < n && (sp(to) || on(before, to))) to++;
            while (sp(from)) from++;
            while (sp(to - 1)) to--;
            return from < a || to > b ? markRangeInLine(body, from, to, type, true) : null;
        }

        /**
         * Transform one line/block of markdown for a format type.
         * opts: { forceOff, forceOn, olNum }
         */
        /**
         * Split a line into its block marker (with indentation) and the text after it.
         * Inline formatting must only ever touch the second part — wrapping the marker
         * turns "  6. g" into a paragraph and loses the list entirely.
         */
        function splitInlineFormatPrefix(raw) {
            const s = String(raw == null ? '' : raw);
            const marker = s.match(/^(\s*(?:#{1,6}\s+|>\s+|[-*+]\s+(?:\[[ xX]?\]\s*)?|\d+[.)]\s+))/);
            if (marker) return { prefix: marker[1], body: s.slice(marker[1].length) };
            const lead = s.match(/^\s*/)[0];   // plain line: keep its indentation too
            return { prefix: lead, body: s.slice(lead.length) };
        }

        /**
         * Bold, italic or strike over the whole of one line's text (no marker), for a
         * selection across lines. Returns the new text; the same text when marking it would
         * change its words; null for `code`, which the caller wraps as before.
         *
         * It toggles: every word marked -> off, otherwise on. Each candidate is rendered and
         * used only if it shows the same words with the mark on all of them (or none): so a
         * line that is partly marked never ends up as "****Focus:** rest**".
         */
        function wholeLineInlineFormat(body, type) {
            if (type !== 'bold' && type !== 'italic' && type !== 'strike') return null;
            try {
                const lead = (body.match(/^\s*/) || [''])[0];
                const trail = (body.slice(lead.length).match(/\s*$/) || [''])[0];
                const core = body.slice(lead.length, body.length - trail.length);
                if (!core) return body;
                const before = plainAndMarksFromMarkdown(core);
                const nonSpace = function (pm) {
                    const ix = [];
                    for (let i = 0; i < pm.plain.length; i++) if (!/\s/.test(pm.plain.charAt(i))) ix.push(i);
                    return ix;
                };
                const allOn = function (pm) {
                    const ix = nonSpace(pm);
                    return ix.length > 0 && ix.every(function (i) { return pm.marks[i] && pm.marks[i][type]; });
                };
                const noneOn = function (pm) {
                    return !nonSpace(pm).some(function (i) { return pm.marks[i] && pm.marks[i][type]; });
                };
                const m = type === 'bold' ? '**' : type === 'italic' ? '*' : '~~';
                const inner = type === 'bold' ? core.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1')
                    : type === 'strike' ? core.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
                    : core.replace(/\*\*\*(?=\S)([^*]*[^*\s])\*\*\*/g, '**$1**');
                // Every word already marked: the mark comes off. Otherwise it goes on, round
                // the line as written, or round the line with the same mark inside it taken off.
                const off = allOn(before);
                const candidates = [];
                if (off) {
                    if (core.slice(0, m.length) === m && core.slice(-m.length) === m) candidates.push(core.slice(m.length, -m.length));
                    if (inner != null) candidates.push(inner);
                } else {
                    candidates.push(m + core + m);
                    if (inner != null) candidates.push(m + inner + m);
                }
                // Four or more asterisks together are asterisks to other programs: bold on
                // "***a*** b" is "***a* b**", not "*****a*** b**". Such a line is the last choice.
                const soup = function (x) { return /\*{4,}/.test(x) ? 1 : 0; };
                candidates.sort(function (x, y) { return soup(x) - soup(y); });
                for (let c = 0; c < candidates.length; c++) {
                    const pm = plainAndMarksFromMarkdown(candidates[c]);
                    if (pm.plain === before.plain && (off ? noneOn(pm) : allOn(pm))) return lead + candidates[c] + trail;
                }
                return body;
            } catch (e) { return body; }
        }

        /** Has every word in a..b of a line's text this mark? */
        function rangeIsMarked(body, a, b, type) {
            const pm = plainAndMarksFromMarkdown(body), word = function (c) { return /\S/.test(pm.plain.charAt(c)); };
            while (a < b && !word(a)) a++;
            while (b > a && !word(b - 1)) b--;
            if (a >= b || type === 'link') return false;
            if (type !== 'code') {
                for (let c = a; c < b; c++) if (word(c) && !(pm.marks[c] && pm.marks[c][type])) return false;
                return true;
            }
            const at = plainRangeToRawOffsets(body, a, b);
            return at.spans.some(function (s) { return s.kind === 'code' && s.openEnd <= at.r0 && at.r1 <= s.closeStart; });
        }

        /** A line's text with the mark put on (or taken off) a..b, or null when it cannot be written. */
        function markedBody(body, a, b, type, on) {
            const plain = plainAndMarksFromMarkdown(body).plain;
            if (type !== 'code' && type !== 'link') {
                const next = markRangeInLine(body, a, b, type, on);
                return next == null && a === 0 && b >= plain.length ? wholeLineInlineFormat(body, type) : next;
            }
            const next = applyInlineFormatRest(body, a, b, type, function (x) { return x; });
            if (next == null || type === 'link') return next;
            // Code over part of a mark can leave its asterisks showing: the words around stay as they were.
            const flat = function (s) { return s.replace(/\s+/g, ' '); }, now = flat(plainAndMarksFromMarkdown(next).plain);
            return now.startsWith(flat(plain.slice(0, a))) && now.endsWith(flat(plain.slice(b))) ? next : null;
        }
