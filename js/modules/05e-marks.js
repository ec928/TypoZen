// TypoZen module: 05e-marks.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Bold, italic, strike, code and links in one line of Markdown. Text in, text out: nothing here
// knows about the page, the caret or undo (05f-format.js does).

        /** What takes no mark: spaces, and the character of no width TypoZen once wrote between two marks. That one is counted
         *  like any other, as the page counts it: left out, Bold went to the letters one place on (2026-12-29). */
        const TZ_NO_LETTER = /[\s\u200B]/;

        /** A line's block marker, its text, and a heading's closing #s. Marks go in the text only. */
        function lineParts(raw) {
            const pre = (String(raw).match(TZ_MARKER_PREFIX_RE) || [''])[0], text = String(raw).slice(pre.length);
            const close = /^#/.test(pre) ? (text.match(/\s+#+\s*$/) || [''])[0] : '';
            return { pre: pre, body: text.slice(0, text.length - close.length), post: close };
        }

        /**
         * Strike, bold and italic, longest marker first, so that "2 * 3 and 4 * 5" stays as it is, and an underscore inside a word.
         * The one list: Preview draws by it (parseInline), and the places of the letters are counted by it (plainRangeToRawOffsets).
         * With a list each, "Name: ________ Date: today" was counted 6 letters short, and Bold went to the wrong word (2026-12-29).
         * A mark ends the nearest one that could begin there, as in other programs: "2**3 is **eight**" has one bold word.
         */
        const TZ_MARK_RULES = [['strike', '~~', ['del']], ['bolditalic', '***', ['strong', 'em']], ['bolditalic', '___', ['strong', 'em']],
            ['bold', '**', ['strong']], ['bold', '__', ['strong']], ['italic', '*', ['em']], ['italic', '_', ['em']]].map(function (r) {
            const mark = r[1].replace(/\*/g, '\\*'), under = r[1][0] === '_';
            return {
                kind: r[0], marker: r[1],
                re: new RegExp((under ? '(^|[^\\w])' : '()') + mark + '(?=\\S)((?:(?!\\s' + mark + '[^\\s*_~]).)*?\\S)' + mark + (under ? '(?!\\w)' : ''), 'g'),
                // "u", not "_": a literal underscore here fed the rules after it.
                open: r[2].map(function (t) { return '<' + t + (under ? ' data-mark="u"' : '') + '>'; }).join(''),
                close: r[2].slice().reverse().map(function (t) { return '</' + t + '>'; }).join('')
            };
        });
        /**
         * `text` with each pair of marks in it replaced by what `make` returns (rule, what is before, what is between, where).
         * A run of markers with nothing between them is text: a line of asterisks or "Signature: ______" (real notes, 2026-12-08).
         */
        function replaceMarks(text, make) {
            for (const rule of TZ_MARK_RULES) {
                text = text.replace(rule.re, function (m, lead, inner, offset) { return /^[\s*_~]*$/.test(inner) ? m : make(rule, lead, inner, offset); });
            }
            return text;
        }

        /**
         * URL for href/src on raw (unescaped) Markdown text. Rejects quotes/angle brackets
         * (real URLs percent-encode those) plus every script-bearing scheme.
         * Empty result -> caller renders the label as text.
         */
        function safeUrl(url, allowDataImage) {
            const raw = String(url == null ? '' : url).trim();
            if (!raw) return '';
            if (/["'<>]/.test(raw)) return '';
            const probe = raw.replace(/[\x00-\x20]/g, '').toLowerCase();
            if (allowDataImage && /^data:image\//.test(probe)) return raw;
            if (/^(javascript|vbscript|data|about):/.test(probe)) return '';
            return raw;
        }

        /** url "title" (raw Markdown text) as its two parts, so a titled link still works. */
        function splitLinkTitle(dest) {
            const m = String(dest).match(/^(\S.*?)(\s+(?:".*"|'.*'))\s*$/);
            return m ? { url: m[1], title: m[2] } : { url: String(dest), title: '' };
        }

        /**
         * The single inline Markdown scanner shared by rendering (parseInline), offset
         * mapping (plainRangeToRawOffsets / rawIndexOfVisible), and format toggles
         * (plainAndMarksFromMarkdown). Always operates on raw text so offsets stay exact.
         * Pass { offsets: true } only when plainToRaw/plain are needed (parseInline skips
         * the per-character array allocation).
         */
        function scanInlineMarkdown(raw, opts) {
            raw = String(raw == null ? '' : raw);
            const n = raw.length;
            const needOffsets = !!(opts && opts.offsets);
            if (!/[`*_~\[\]]/.test(raw)) {
                let plainToRaw = null;
                if (needOffsets) {
                    plainToRaw = new Array(n);
                    for (let k = 0; k < n; k++) plainToRaw[k] = k;
                }
                return { raw: raw, spans: [], plainToRaw: plainToRaw, plain: raw, left: raw };
            }

            const hidden = needOffsets ? new Uint8Array(n) : null;
            const spans = [];
            function pushSpan(kind, marker, os, oe, cs, ce, dest, url, title, alt, rule) {
                if (hidden) {
                    for (let k = os; k < oe; k++) hidden[k] = 1;
                    for (let k = cs; k < ce; k++) hidden[k] = 1;
                }
                spans.push({ kind: kind, marker: marker, openStart: os, openEnd: oe, closeStart: cs, closeEnd: ce, dest: dest, url: url, title: title, alt: alt, rule: rule });
            }

            // 1. Code spans first — literal body, no inner emphasis/links/images.
            let mask = raw;
            if (raw.indexOf('`') >= 0) {
                mask = raw.replace(/`([^`]+)`/g, function (m, body, offset) {
                    pushSpan('code', '`', offset, offset + 1, offset + 1 + body.length, offset + m.length);
                    return '\uE000'.repeat(m.length);
                });
            }

            // 2. Images before links. Safe images render 0 visible chars; unsafe render alt as link.
            if (mask.indexOf('![') >= 0) {
                mask = mask.replace(TZ_MD_IMAGE, function (m, alt, dest, offset) {
                    const rawDest = raw.slice(offset + 4 + alt.length, offset + m.length - 1);
                    const parts = splitLinkTitle(rawDest);
                    const u = safeUrl(parts.url, true);
                    if (u) {
                        if (hidden) for (let k = offset; k < offset + m.length; k++) hidden[k] = 1;
                        pushSpan('image', '![', offset, offset, offset + m.length, offset + m.length, rawDest, u, parts.title, raw.slice(offset + 2, offset + 2 + alt.length));
                        return '\uE000'.repeat(m.length);
                    }
                    const closeStart = offset + 2 + alt.length, closeEnd = offset + m.length;
                    pushSpan('image-link', '![', offset, offset + 2, closeStart, closeEnd, rawDest);
                    return '\uE000\uE000' + alt + '\uE000'.repeat(closeEnd - closeStart);
                });
            }

            // 3. Links — hide [ and ](dest), keep label exposed for emphasis.
            if (mask.indexOf('[') >= 0) {
                mask = mask.replace(TZ_MD_LINK, function (m, label, dest, offset) {
                    const rawDest = raw.slice(offset + 3 + label.length, offset + m.length - 1);
                    const parts = splitLinkTitle(rawDest);
                    const u = safeUrl(parts.url, false);
                    const closeStart = offset + 1 + label.length, closeEnd = offset + m.length;
                    pushSpan('link', '[', offset, offset + 1, closeStart, closeEnd, rawDest, u, parts.title);
                    return '\uE000' + label + '\uE000'.repeat(closeEnd - closeStart);
                });
            }

            // 4. Strike & emphasis.
            const left = /[*_~]/.test(mask) ? replaceMarks(mask, function (rule, lead, inner, offset) {
                const mLen = rule.marker.length, openStart = offset + lead.length, openEnd = openStart + mLen, closeStart = openEnd + inner.length;
                pushSpan(rule.kind, rule.marker, openStart, openEnd, closeStart, closeStart + mLen, undefined, undefined, undefined, undefined, rule);
                return lead + '\uE000'.repeat(mLen) + inner + '\uE000'.repeat(mLen);
            }) : mask;

            let plainToRaw = null, plain = null;
            if (needOffsets) {
                plainToRaw = [];
                let buf = '';
                for (let k = 0; k < n; k++) {
                    if (!hidden[k]) {
                        plainToRaw.push(k);
                        buf += raw.charAt(k);
                    }
                }
                plain = buf;
            }
            return { raw: raw, spans: spans, plainToRaw: plainToRaw, plain: plain, left: left };
        }

        /**
         * Map visible plain-text offsets [plainStart, plainEnd) -> raw markdown slice.
         * Thin wrapper over scanInlineMarkdown().
         */
        function plainRangeToRawOffsets(raw, plainStart, plainEnd) {
            raw = String(raw || '');
            if (plainStart > plainEnd) {
                const t = plainStart; plainStart = plainEnd; plainEnd = t;
            }
            plainStart = Math.max(0, plainStart | 0);
            plainEnd = Math.max(0, plainEnd | 0);
            const scanned = scanInlineMarkdown(raw, { offsets: true });
            const plainToRaw = scanned.plainToRaw;
            const plainLength = plainToRaw.length;
            const ps = Math.min(plainLength, plainStart);
            const pe = Math.min(plainLength, plainEnd);
            let r0, r1;
            if (ps === pe) {
                r0 = ps < plainLength ? plainToRaw[ps] : raw.length;
                r1 = r0;
            } else {
                r0 = plainToRaw[ps];
                r1 = plainToRaw[pe - 1] + 1;
            }
            return { r0: r0, r1: r1, plainLength: plainLength, spans: scanned.spans, plainToRaw: plainToRaw, left: scanned.left };
        }

        /**
         * Parse inline markdown -> plain text + per-character mark flags directly from
         * scanInlineMarkdown() spans (no throwaway DOM parsing).
         */
        function plainAndMarksFromMarkdown(body) {
            body = String(body == null ? '' : body);
            const scanned = scanInlineMarkdown(body, { offsets: true });
            const plain = scanned.plain;
            const p2r = scanned.plainToRaw;
            const len = plain.length;
            const marks = new Array(len);
            for (let i = 0; i < len; i++) marks[i] = { bold: false, italic: false, strike: false };
            for (let sIdx = 0; sIdx < scanned.spans.length; sIdx++) {
                const s = scanned.spans[sIdx];
                const isBold = s.kind === 'bold' || s.kind === 'bolditalic';
                const isItalic = s.kind === 'italic' || s.kind === 'bolditalic';
                const isStrike = s.kind === 'strike';
                if (!isBold && !isItalic && !isStrike) continue;
                for (let i = 0; i < len; i++) {
                    const r = p2r[i];
                    if (r >= s.openEnd && r < s.closeStart) {
                        if (isBold) marks[i].bold = true;
                        if (isItalic) marks[i].italic = true;
                        if (isStrike) marks[i].strike = true;
                    }
                }
            }
            for (let i = 0; i < len; i++) {
                if (TZ_NO_LETTER.test(plain.charAt(i))) {
                    marks[i] = { bold: false, italic: false, strike: false };
                }
            }
            return { plain: plain, marks: marks };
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
                const mark = m.bold && m.italic ? '***' : m.bold ? '**' : m.italic ? '*' : '';
                return markWords(text, (m.strike ? '~~' : '') + mark, mark + (m.strike ? '~~' : ''));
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
                    if (insideCode(spans, o.r0, o.r0)) return null;
                    return withPrefix(body.slice(0, o.r0) + m0 + m0 + body.slice(o.r0));
                }
                const words = rawOfWords(body, plainToRaw, plainStart, plainEnd);
                if (!words) return null;
                if (spans.some(s => s.kind === 'code' && s.openEnd <= words.r0 && words.r1 <= s.closeStart
                    && (words.r0 > s.openEnd || words.r1 < s.closeStart))) return null;
                const { c0: r0, c1: r1 } = growOverSpans(body, spans, words.r0, words.r1);
                const sel = body.slice(r0, r1);
                let around = body.slice(Math.max(0, r0 - m0.length), r0) === m0 && body.slice(r1, r1 + m0.length) === m0;
                if (around && m0 !== '~~') {
                    // Exactly these stars, or all three of bold and italic together.
                    const n = m0.length;
                    const exactly = (r0 <= n || body[r0 - n - 1] !== '*') && body[r1 + n] !== '*';
                    around = exactly || (r0 >= 3 && body.slice(r0 - 3, r0) === '***' && body.slice(r1, r1 + 3) === '***');
                }
                if (around) return withPrefix(body.slice(0, r0 - m0.length) + sel + body.slice(r1 + m0.length));
                return withPrefix(body.slice(0, r0) + markWords(sel, m0) + body.slice(r1));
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
                    if (i < pm.plain.length && !TZ_NO_LETTER.test(pm.plain.charAt(i))) idxs.push(i);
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
                    if (TZ_NO_LETTER.test(pm.plain.charAt(i))) {
                        pm.marks[i] = { bold: false, italic: false, strike: false };
                    }
                }
                return withPrefix(emitInlineMarkdownFromMarks(pm.plain, pm.marks));
            }
        }

        /** Is start..end inside inline code (at its edges too)? */
        function insideCode(spans, start, end) {
            return spans.some(s => s.kind === 'code' && s.openEnd <= start && end <= s.closeStart);
        }

        /** Where the words of a plain range are in the Markdown, without the spaces at its ends, or null. */
        function rawOfWords(body, plainToRaw, plainStart, plainEnd) {
            let a = Math.max(0, Math.min(plainToRaw.length, plainStart | 0));
            let b = Math.max(a, Math.min(plainToRaw.length, plainEnd | 0));
            while (a < b && /\s/.test(body.charAt(plainToRaw[a]))) a++;
            while (b > a && /\s/.test(body.charAt(plainToRaw[b - 1]))) b--;
            return a < b ? { r0: plainToRaw[a], r1: plainToRaw[b - 1] + 1 } : null;
        }

        /** The range made larger until it cuts no code or picture, and takes in marks it only just stops short of. */
        function growOverSpans(body, spans, c0, c1) {
            let changed = true;
            while (changed) {
                changed = false;
                for (const s of spans) {
                    if (s.kind === 'code' || s.kind === 'image') {
                        if (s.openStart < c1 && s.closeEnd > c0 && (s.openStart < c0 || s.closeEnd > c1)) {
                            c0 = Math.min(c0, s.openStart);
                            c1 = Math.max(c1, s.closeEnd);
                            changed = true;
                        }
                        continue;
                    }
                    if (s.openEnd <= c0 && c1 <= s.closeStart) continue;
                    if (s.openEnd <= c0 && s.closeEnd > c0 && s.openStart < c0 && s.closeStart < c1
                        && !/\S/.test(body.slice(s.openEnd, c0))) {
                        c0 = s.openStart;
                        changed = true;
                    } else if (s.openStart < c1 && s.closeEnd > c1 && c0 < s.openEnd && c1 <= s.closeStart
                        && !/\S/.test(body.slice(c1, s.closeStart))) {
                        c1 = s.closeEnd;
                        changed = true;
                    }
                }
            }
            return { c0: c0, c1: c1 };
        }

        /** A mark put after the last word of a text, or before its first. */
        function markAfter(text, mark) { return text.replace(/\s*$/, sp => mark + sp); }
        function markBefore(text, mark) { return text.replace(/^\s*/, sp => sp + mark); }

        /** The inside of a span from r0 to r1 replaced by `mid`, and the span kept on what is left at each side of it. */
        function cutFromSpan(body, s, r0, r1, mid) {
            const open = body.slice(s.openStart, s.openEnd), close = body.slice(s.closeStart, s.closeEnd);
            const left = body.slice(s.openEnd, r0), right = body.slice(r1, s.closeStart);
            return body.slice(0, s.openStart) + (/\S/.test(left) ? markAfter(open + left, close) : left) + mid
                + (/\S/.test(right) ? markBefore(right, open) + close : right) + body.slice(s.closeEnd);
        }

        function applyInlineFormatRest(body, plainStart, plainEnd, type, withPrefix) {
            const offs = plainRangeToRawOffsets(body, plainStart, plainEnd);
            const r0 = offs.r0, r1 = offs.r1;
            const spans = offs.spans || [];
            const plainToRaw = offs.plainToRaw || [];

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
                const marksOf = s => [body.slice(s.openStart, s.openEnd), body.slice(s.closeStart, s.closeEnd)];
                const dropped = s => stripLinkMid && (s.kind === 'link' || s.kind === 'image-link');
                const without = (from, to) => from >= c0 && to - c0 <= mid.length ? mid.slice(0, from - c0) + mid.slice(to - c0) : mid;
                crossStart.sort(function (a, b) { return b.openStart - a.openStart; });
                for (const s of crossStart) {
                    const [open, close] = marksOf(s);
                    before = markAfter(before, close);
                    mid = dropped(s) ? without(s.closeStart, s.closeEnd) : markBefore(mid, open);
                }
                crossEnd.sort(function (a, b) { return a.closeStart - b.closeStart; });
                for (const s of crossEnd) {
                    const [open, close] = marksOf(s);
                    mid = dropped(s) ? without(s.openStart, s.openEnd) : markAfter(mid, close);
                    after = markBefore(after, open);
                }
                return { before: before, mid: mid, after: after };
            }

            if (type !== 'link' && type !== 'code') return null;
            if (plainStart === plainEnd && insideCode(spans, r0, r0)) return null;
            const linkOn = text => '[' + ((_pendingLink && _pendingLink.text) || text) + '](' + ((_pendingLink && _pendingLink.url) || 'https://') + ')';
            if (plainStart === plainEnd) return withPrefix(body.slice(0, r0) + (type === 'link' ? linkOn('Link Text') : '``') + body.slice(r0));

            // The spaces at the ends of the selection stay outside the marks.
            const words = rawOfWords(body, plainToRaw, plainStart, plainEnd);
            if (!words) return null;
            const isAllOf = s => (r0 === s.openEnd && r1 === s.closeStart) || (words.r0 === s.openEnd && words.r1 === s.closeStart);
            const isIn = s => s.openEnd <= words.r0 && words.r1 <= s.closeStart;
            const instead = (s, text) => withPrefix(body.slice(0, s.openStart) + text + body.slice(s.closeEnd));
            const inside = s => body.slice(s.openEnd, s.closeStart);
            const selected = body.slice(words.r0, words.r1);

            if (type === 'link') {
                // Links first: the selection is one, or is inside one. Then code.
                for (const s of spans) {
                    if (s.kind !== 'link' && s.kind !== 'image-link') continue;
                    if (isAllOf(s)) return instead(s, _pendingLink ? linkOn(inside(s)) : inside(s));
                    if (isIn(s)) return withPrefix(cutFromSpan(body, s, words.r0, words.r1, linkOn(selected)));
                }
                for (const s of spans) {
                    if (s.kind !== 'code') continue;
                    if (isAllOf(s)) return instead(s, linkOn(body.slice(s.openStart, s.closeEnd)));
                    if (isIn(s)) return withPrefix(cutFromSpan(body, s, words.r0, words.r1, linkOn(selected)));
                }
            } else {
                // All of a code span: its marks go. Inside one: it is split.
                for (const s of spans) {
                    if (s.kind !== 'code') continue;
                    if (isAllOf(s)) return instead(s, inside(s));
                    if (isIn(s)) return withPrefix(cutFromSpan(body, s, words.r0, words.r1, selected));
                }
            }

            const { c0, c1 } = growOverSpans(body, spans, words.r0, words.r1);
            const split = splitSpanCrossings(c0, c1, type === 'link');
            const mid = type === 'link' ? split.mid : split.mid.replace(/`/g, '');
            if (type === 'code' && !mid.trim()) return null;
            return withPrefix(split.before + (type === 'code' ? markWords(mid, '`')
                : mid.replace(/^(\s*)([\s\S]*?)(\s*)$/, (m, a, core, z) => a + linkOn(core || 'Link Text') + z)) + split.after);
        }

        /** A line a mark never goes on: a table, a fenced block or its fence, a rule, a
         *  callout's marker line, a line that is only a picture. */
        function isInlineUnmarkableRaw(raw) {
            raw = String(raw == null ? '' : raw);
            // "~~~" here is the scene break, a rule, not a fence.
            return isMultilineBlockRaw(raw) || tzFenceOpen(raw.split('\n')[0])
                || /^\s*(?:~~~|\||(?:---+|\*\*\*+|___+)\s*$|>\s*\[![A-Za-z]+\]|!\[[^\]]*\]\([^()]*(?:\([^()]*\)[^()]*)*\)\s*$)/i.test(raw);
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
            const sp = function (c) { return TZ_NO_LETTER.test(before.plain.charAt(c)); };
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
            const viaModel = applyInlineFormatToRaw(body, a, b, type, { refuseIfLossy: true });
            if (viaModel != null) cands.push(viaModel);
            const right = cands.filter(function (c) { return c !== body && ok(c) && (c.indexOf('\u200B') < 0 || body.indexOf('\u200B') >= 0); });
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
            const lead = (body.match(/^\s*/) || [''])[0];
            const trail = (body.slice(lead.length).match(/\s*$/) || [''])[0];
            const core = body.slice(lead.length, body.length - trail.length);
            if (!core) return body;
            const before = plainAndMarksFromMarkdown(core);
            const nonSpace = function (pm) {
                const ix = [];
                for (let i = 0; i < pm.plain.length; i++) if (!TZ_NO_LETTER.test(pm.plain.charAt(i))) ix.push(i);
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
        }

        /** Has every word in a..b of a line's text this mark? */
        function rangeIsMarked(body, a, b, type) {
            const pm = plainAndMarksFromMarkdown(body), word = function (c) { return c < pm.plain.length && !TZ_NO_LETTER.test(pm.plain.charAt(c)); };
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
