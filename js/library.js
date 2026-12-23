// The Library tab (library.html): browse the books the host found, sort & filter them, and open one.
//
// The host (LibraryCatalog.cs) reads files and nothing else. This page does the grouping:
// author spellings, series, order. Design: docs/internal/library-design.md, sections 6-7.
//
// Host -> page:  lib_theme:{bg,tx,hi,light}   lib_state:{folder,scanning,done,total,privacy}
//                lib_books:[...]  (the whole list)    lib_add:[...]  (books read just now)
//                lib_open:[...]   (paths currently open in tabs)
//                lib_progress:{lowerPath:{r,p,s}}     lib_focus_search
// Page -> host:  lib_ready  lib_play:<path>  lib_reveal:<path>  lib_choose_folder  lib_rescan
//                lib_counts:<text>
//                and the host's own shortcuts: tab:close/next/prev, shortcut:new/open/fullscreen/zen,
//                menu_access:<key>, alt_cues:<0|1>
(function () {
    'use strict';

    const post = (m) => { try { window.chrome.webview.postMessage(m); } catch (e) { } };
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const TILE_SIZES = { compact: 112, medium: 136, large: 172 };
    let tileSize = 'medium';
    try {
        const saved = localStorage.getItem('tz_lib_size');
        if (saved && TILE_SIZES[saved]) tileSize = saved;
    } catch (e) { }
    function applyTileSize(sz) {
        if (!TILE_SIZES[sz]) return;
        tileSize = sz;
        document.documentElement.style.setProperty('--tile', TILE_SIZES[sz] + 'px');
        try { localStorage.setItem('tz_lib_size', sz); } catch (e) { }
    }
    applyTileSize(tileSize);

    // Per-view Sort choices (key + dir: 1 asc / -1 desc)
    const SORT_OPTIONS = {
        authors: [
            { id: 'name',   label: 'Name',           defDir: 1 },
            { id: 'count',  label: 'Most books',     defDir: -1 },
            { id: 'recent', label: 'Recently read',  defDir: 1 },
            { id: 'added',  label: 'Recently added', defDir: -1 }
        ],
        series: [
            { id: 'name',   label: 'Name',           defDir: 1 },
            { id: 'count',  label: 'Most books',     defDir: -1 },
            { id: 'recent', label: 'Recently read',  defDir: 1 },
            { id: 'added',  label: 'Recently added', defDir: -1 }
        ],
        books: [
            { id: 'title',  label: 'Title',          defDir: 1 },
            { id: 'author', label: 'Author',         defDir: 1 },
            { id: 'recent', label: 'Recently read',  defDir: 1 },
            { id: 'added',  label: 'Recently added', defDir: -1 }
        ]
    };
    let sortPrefs = {
        authors: { id: 'name',  dir: 1 },
        series:  { id: 'name',  dir: 1 },
        books:   { id: 'title', dir: 1 }
    };
    try {
        const raw = localStorage.getItem('tz_lib_sort');
        if (raw) {
            const parsed = JSON.parse(raw);
            for (const k of ['authors', 'series', 'books']) {
                if (parsed && parsed[k] && SORT_OPTIONS[k].some((o) => o.id === parsed[k].id))
                    sortPrefs[k] = { id: parsed[k].id, dir: parsed[k].dir === -1 ? -1 : 1 };
            }
        }
    } catch (e) { }
    function saveSortPrefs() {
        try { localStorage.setItem('tz_lib_sort', JSON.stringify(sortPrefs)); } catch (e) { }
    }

    let books = [];                 // as the host sent them
    let openPaths = new Set();      // lowercase paths currently open in tabs
    let progressMap = {};           // lowercase path -> { r: recencyRank, p: pct|-1, s: 0|1 }
    let lastOpenJson = '';
    let lastProgressJson = '';
    let state = { folder: '', missing: false, scanning: false, done: 0, total: 0, privacy: false, loaded: false };
    let model = null;               // grouped view of books, rebuilt when they change
    let stack = [{ v: 'authors' }]; // where we are: top view, then author / series pages
    let query = '';                 // live filter text
    const scrollAt = new Map();     // view key -> scrollTop, so Back returns to the same place

    // ---- Names ------------------------------------------------------------------------

    const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

    // "Corey, James S. A." -> "James S. A. Corey"; "COREY, JAMES" -> "James Corey".
    function personDisplay(raw) {
        let n = String(raw || '').replace(/\s+/g, ' ').trim();
        const m = /^([^,]+),\s*([^,]+)$/.exec(n);
        if (m) n = m[2] + ' ' + m[1];
        if (n === n.toUpperCase() && /[A-Z]{3}/.test(n))
            n = n.toLowerCase().replace(/(^|[\s.'-])(\p{L})/gu, (a, p, c) => p + c.toUpperCase());
        return n;
    }
    // Same person, whatever the spelling: case, spaces, full stops and "Last, First".
    // Different initials stay different people (Peter Hamilton / Peter F. Hamilton).
    const personKey = (display) => fold(display).replace(/[^a-z0-9]/g, '');
    function surname(display) {
        const w = display.split(' ').filter((x) => !/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(x));
        return w.length ? w[w.length - 1] : display;
    }

    const isPlaceholderSeries = (s) => /^(?:\d+\s*-\s*)?(?:no series|none|standalone)$/i.test(s.trim());
    const seriesKey = (s) => fold(s).replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '');
    const sortTitle = (t) => fold(t || '').replace(/^(the|a|an)\s+/, '');
    // Core title for mosaic deduplication: strips "(The Expanse, Book 6)", "[Series]", ": Subtitle", etc.
    function baseTitle(t) {
        let s = fold(t || '')
            .replace(/\s*[\(\[].*?[\)\]]\s*/g, ' ')
            .replace(/\s*[:\u2014\u2013].*$/, '')
            .replace(/\s+-\s+.*$/, '')
            .replace(/^(the|a|an)\s+/, '')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
        return s || sortTitle(t);
    }
    const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const num = (i) => { const f = parseFloat(i); return isFinite(f) ? f : Infinity; };

    function azBucket(sortStr) {
        const c = String(sortStr || '').trim().charAt(0).toUpperCase();
        return (c >= 'A' && c <= 'Z') ? c : '#';
    }

    // The spelling most books use; on a tie, the one with more capitals, then the longer.
    function bestForm(counts) {
        let best = null, bn = -1;
        for (const [form, n] of counts) {
            const caps = (form.match(/[A-Z]/g) || []).length;
            const bcaps = best ? (best.match(/[A-Z]/g) || []).length : -1;
            if (n > bn || (n === bn && (caps > bcaps || (caps === bcaps && form.length > best.length)))) { best = form; bn = n; }
        }
        return best;
    }

    // A series written all in one case ("greg mandel", "NIGHT'S DAWN") reads as a title.
    // Mixed case is left as the book has it.
    function titleCaseIfFlat(s) {
        if (!s || !/\p{L}{3}/u.test(s)) return s;
        if (s !== s.toLowerCase() && s !== s.toUpperCase()) return s;
        return s.toLowerCase().replace(/(^|[\s(-])(\p{L})(\p{L}*)/gu, (all, p, c, rest, at) =>
            (at > 0 && /^(of|the|and|a|an|in|on|to|for)$/.test(c + rest)) ? all : p + c.toUpperCase() + rest);
    }

    // ---- Reading progress helpers -----------------------------------------------------

    function bookProg(b) {
        return progressMap[b._pathLower] || null;
    }
    function bookRecency(b) {
        const p = bookProg(b);
        return (p && typeof p.r === 'number') ? p.r : Infinity;
    }
    function groupRecency(list) {
        let best = Infinity;
        for (const b of list) {
            const r = bookRecency(b);
            if (r < best) best = r;
        }
        return best;
    }
    function groupAdded(list) {
        let best = 0;
        for (const b of list) if ((b.added || 0) > best) best = b.added || 0;
        return best;
    }

    // ---- Model ------------------------------------------------------------------------

    function buildModel() {
        const authors = new Map();   // key -> { key, forms: Map, books: [] }
        const series = new Map();    // key -> { key, forms: Map, books: [] }
        books.forEach((b, i) => { b._i = i; });
        for (const b of books) {
            const names = (b.authors || []).map(personDisplay).filter((n) => n && !/^unknown/i.test(n));
            b._authorKeys = [];
            b._authorNames = names;
            const list = names.length ? names : ['Unknown author'];
            for (const name of list) {
                const k = names.length ? personKey(name) : '~unknown';
                if (!k || b._authorKeys.includes(k)) continue;
                b._authorKeys.push(k);
                let a = authors.get(k);
                if (!a) authors.set(k, a = { key: k, forms: new Map(), books: [] });
                a.forms.set(name, (a.forms.get(name) || 0) + 1);
                a.books.push(b);
            }
            b._seriesKey = null;
            if (b.series && !isPlaceholderSeries(b.series)) {
                const sk = seriesKey(b.series);
                if (sk) {
                    b._seriesKey = sk;
                    let s = series.get(sk);
                    if (!s) series.set(sk, s = { key: sk, forms: new Map(), books: [] });
                    s.forms.set(b.series.trim(), (s.forms.get(b.series.trim()) || 0) + 1);
                    s.books.push(b);
                }
            }
        }
        for (const a of authors.values()) {
            a.name = a.key === '~unknown' ? 'Unknown author' : bestForm(a.forms);
            a.sort = a.key === '~unknown' ? '\uFFFD' : fold(surname(a.name) + ' ' + a.name);
            a.az = a.key === '~unknown' ? '#' : azBucket(a.sort);
            a.books.sort(bookOrder);
            a._nameFold = fold(a.name);
        }
        for (const s of series.values()) {
            s.name = titleCaseIfFlat(bestForm(s.forms));
            s.sort = sortTitle(s.name);
            s.az = azBucket(s.sort);
            s.books.sort(seriesOrder);
            const names = new Map();
            for (const b of s.books) for (const k of b._authorKeys) { const a = authors.get(k); if (a) names.set(k, a.name); }
            s.authorNames = [...names.values()];
            s._headFold = fold(s.name + ' ' + s.authorNames.join(' '));
        }
        for (const b of books) {
            b._author = b._authorKeys.map((k) => authors.get(k).name).join(', ');
            const firstA = b._authorKeys.length ? authors.get(b._authorKeys[0]) : null;
            b._authorSort = firstA ? firstA.sort : '\uFFFD';
            b._authorAz = firstA ? firstA.az : '#';
            b._sort = sortTitle(b.title);
            b._az = azBucket(b._sort);
            b._pathLower = String(b.path || '').toLowerCase();
            const sn = b._seriesKey && series.get(b._seriesKey) ? series.get(b._seriesKey).name : (b.series || '');
            b._hay = fold((b.title || '') + ' ' + b._author + ' ' + sn + ' ' + (b.kind || ''));
        }
        model = {
            authors: [...authors.values()],
            authorByKey: authors,
            series: [...series.values()],
            seriesByKey: series,
            books: books.slice()
        };
    }
    const bookOrder = (x, y) => byText(sortTitle(x.title), sortTitle(y.title));
    const seriesOrder = (x, y) => (num(x.index) - num(y.index)) || bookOrder(x, y);

    // ---- Sorting ----------------------------------------------------------------------

    function sortAuthorsList(items, pref) {
        const d = pref.dir;
        return items.slice().sort((x, y) => {
            if (pref.id === 'count') {
                const c = (x.a.books.length - y.a.books.length) * d;
                return c || byText(x.a.sort, y.a.sort);
            }
            if (pref.id === 'recent') {
                const rx = groupRecency(x.a.books), ry = groupRecency(y.a.books);
                if (rx !== ry) {
                    if (rx === Infinity) return 1;
                    if (ry === Infinity) return -1;
                    return (rx - ry) * d;
                }
                return byText(x.a.sort, y.a.sort);
            }
            if (pref.id === 'added') {
                const ax = groupAdded(x.a.books), ay = groupAdded(y.a.books);
                if (ax !== ay) return (ax - ay) * d;
                return byText(x.a.sort, y.a.sort);
            }
            return byText(x.a.sort, y.a.sort) * d;
        });
    }

    function sortSeriesList(items, pref) {
        const d = pref.dir;
        return items.slice().sort((x, y) => {
            if (pref.id === 'count') {
                const c = (x.s.books.length - y.s.books.length) * d;
                return c || byText(x.s.sort, y.s.sort);
            }
            if (pref.id === 'recent') {
                const rx = groupRecency(x.s.books), ry = groupRecency(y.s.books);
                if (rx !== ry) {
                    if (rx === Infinity) return 1;
                    if (ry === Infinity) return -1;
                    return (rx - ry) * d;
                }
                return byText(x.s.sort, y.s.sort);
            }
            if (pref.id === 'added') {
                const ax = groupAdded(x.s.books), ay = groupAdded(y.s.books);
                if (ax !== ay) return (ax - ay) * d;
                return byText(x.s.sort, y.s.sort);
            }
            return byText(x.s.sort, y.s.sort) * d;
        });
    }

    function sortBooksList(list, pref) {
        const d = pref.dir;
        return list.slice().sort((x, y) => {
            if (pref.id === 'author') {
                const a = byText(x._authorSort, y._authorSort) * d;
                return a || byText(x._sort, y._sort);
            }
            if (pref.id === 'recent') {
                const rx = bookRecency(x), ry = bookRecency(y);
                if (rx !== ry) {
                    if (rx === Infinity) return 1;
                    if (ry === Infinity) return -1;
                    return (rx - ry) * d;
                }
                return byText(x._sort, y._sort);
            }
            if (pref.id === 'added') {
                const ax = x.added || 0, ay = y.added || 0;
                if (ax !== ay) return (ax - ay) * d;
                return byText(x._sort, y._sort);
            }
            return byText(x._sort, y._sort) * d;
        });
    }

    // ---- Filter helpers ---------------------------------------------------------------

    function queryTerms() {
        const q = fold(query).trim();
        return q ? q.split(/\s+/).filter(Boolean) : [];
    }
    const hayMatches = (hay, terms) => terms.every((t) => hay.includes(t));

    function filterAuthor(a, terms) {
        if (!terms.length) return { ok: true, count: a.books.length, filtered: false };
        if (hayMatches(a._nameFold, terms)) return { ok: true, count: a.books.length, filtered: false };
        let n = 0;
        for (const b of a.books) if (hayMatches(b._hay, terms)) n++;
        return { ok: n > 0, count: n, filtered: true };
    }
    function filterSeries(s, terms) {
        if (!terms.length) return { ok: true, count: s.books.length, filtered: false };
        if (hayMatches(s._headFold, terms)) return { ok: true, count: s.books.length, filtered: false };
        let n = 0;
        for (const b of s.books) if (hayMatches(b._hay, terms)) n++;
        return { ok: n > 0, count: n, filtered: true };
    }

    // ---- Pieces -----------------------------------------------------------------------

    function hueOf(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) >>> 0; return h % 360; }
    const coverUrl = (b) => 'https://libcovers/' + encodeURIComponent(b.cover);

    function generated(b, small) {
        return '<div class="gen" style="--h:' + hueOf(b.title) + '"><div class="t">' + esc(b.title) + '</div>' +
            (small ? '' : '<div class="a">' + esc((b._authorNames && b._authorNames[0]) || '') + '</div>') +
            '<div class="k">' + (b.kind === 'pdf' ? 'PDF' : '') + '</div></div>';
    }
    function cover(b, small) {
        return b.cover
            ? '<img src="' + coverUrl(b) + '" alt="" loading="lazy" decoding="async" data-i="' + b._i + '">'
            : generated(b, small);
    }

    function bookTile(b, opts) {
        const i = b._i;
        const sub = opts && opts.noAuthor ? (b.kind === 'pdf' ? 'PDF' : '') : b._author;
        const badge = opts && opts.badge && b.index != null ? '<span class="badge">' + esc(b.index) + '</span>' : '';
        const isOpen = openPaths.has(b._pathLower);
        const p = bookProg(b);
        let progHtml = '', doneHtml = '', progTip = '';
        if (p && p.p >= 98) {
            progHtml = '<div class="prog"><div class="prog-fill" style="width:100%"></div></div>';
            if (!b.cloud) doneHtml = '<span class="done-mark" title="Finished">&#xE73E;</span>';
            progTip = ' · Finished';
        } else if (p && p.p > 0) {
            const w = Math.max(4, Math.min(99, p.p));
            progHtml = '<div class="prog"><div class="prog-fill" style="width:' + w + '%"></div></div>';
            progTip = ' · ' + p.p + '% read';
        } else if (p && p.s) {
            progHtml = '<div class="prog started"><div class="prog-fill" style="width:16%"></div></div>';
            progTip = ' · Started';
        }
        const azAttr = opts && opts.az ? ' data-az="' + esc(opts.az) + '"' : '';
        const tip = b.title + (b._author ? ' — ' + b._author : '') + progTip;
        return '<button class="tile book' + (isOpen ? ' is-open' : '') + (progHtml ? ' has-prog' : '') + '" data-book="' + i + '"' + azAttr +
            ' title="' + esc(tip) + '">' +
            '<div class="art">' + cover(b) + badge + doneHtml +
            (b.cloud ? '<span class="cloud" title="Online-only (OneDrive)">&#xE753;</span>' : '') +
            (isOpen ? '<span class="open-pill" title="Open in a tab">Open</span>' : '') +
            progHtml +
            '<span class="play" aria-hidden="true">&#xE768;</span></div>' +
            '<div class="name">' + esc(b.title) + '</div>' +
            (sub ? '<div class="meta">' + esc(sub) + '</div>' : '') + '</button>';
    }

    function authorTile(a, matchInfo) {
        // Real covers first, deduplicated by core title + cover so duplicate editions never double up.
        const sorted = a.books.slice().sort((x, y) => (!!y.cover - !!x.cover) || bookOrder(x, y));
        const seenTitle = new Set();
        const seenCover = new Set();
        const picks = [];
        for (const b of sorted) {
            const tKey = baseTitle(b.title);
            if (seenTitle.has(tKey)) continue;
            if (b.cover && seenCover.has(b.cover)) continue;
            seenTitle.add(tKey);
            if (b.cover) seenCover.add(b.cover);
            picks.push(b);
            if (picks.length === 4) break;
        }
        const cls = picks.length === 1 ? ' one' : picks.length === 2 ? ' two' : picks.length === 3 ? ' three' : '';
        const stackCls = (picks.length === 2 || picks.length === 3) ? ' stack-tile' : '';
        const smallGen = picks.length >= 2;
        const cells = picks.map((b) => '<div>' + cover(b, smallGen) + '</div>').join('');
        const nSeries = new Set(a.books.map((b) => b._seriesKey).filter(Boolean)).size;
        const meta = matchInfo && matchInfo.filtered
            ? matchInfo.count + ' of ' + plural(a.books.length, 'book') + ' match'
            : plural(a.books.length, 'book') + (nSeries ? ' · ' + plural(nSeries, 'series', 'series') : '');
        return '<button class="tile author' + stackCls + '" data-author="' + esc(a.key) + '" data-az="' + esc(a.az) + '" title="' + esc(a.name) + '">' +
            '<div class="art"><div class="mosaic' + cls + '">' + cells + '</div></div>' +
            '<div class="name">' + esc(a.name) + '</div>' +
            '<div class="meta">' + meta + '</div></button>';
    }

    function seriesTile(s, matchInfo) {
        const first = s.books.find((b) => b.cover) || s.books[0];
        const layer = (cls) => '<div class="stack ' + cls + '">' + cover(first) + '</div>';
        const meta = matchInfo && matchInfo.filtered
            ? matchInfo.count + ' of ' + plural(s.books.length, 'book') + ' match · ' + esc(s.authorNames.join(', '))
            : plural(s.books.length, 'book') + ' · ' + esc(s.authorNames.join(', '));
        return '<button class="tile series" data-series="' + esc(s.key) + '" data-az="' + esc(s.az) + '" title="' + esc(s.name) + '">' +
            '<div class="art">' + (s.books.length > 2 ? layer('s2') : '') + (s.books.length > 1 ? layer('s1') : '') + layer('s0') + '</div>' +
            '<div class="name">' + esc(s.name) + '</div>' +
            '<div class="meta">' + meta + '</div></button>';
    }

    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));

    function emptyFilterHtml() {
        return '<div class="empty"><div class="glyph">&#xE721;</div>' +
            '<h1>No matches for “' + esc(query.trim()) + '”</h1>' +
            '<p>Try a different title, author or series name.</p>' +
            '<button class="btn quiet" data-act="clear-search">Clear filter</button></div>';
    }

    function renderAzRail(letters) {
        const az = $('az');
        if (!letters || letters.length < 4) {
            az.hidden = true;
            az.innerHTML = '';
            return;
        }
        az.innerHTML = letters.map((l) => '<button data-jump="' + esc(l) + '" title="Jump to ' + esc(l) + '">' + esc(l) + '</button>').join('');
        az.hidden = false;
    }

    // ---- Views ------------------------------------------------------------------------

    const here = () => stack[stack.length - 1];
    const viewKey = (v) => v.v + ':' + (v.key || '');

    function render() {
        const main = $('main');
        if (!state.loaded) { main.innerHTML = ''; renderAzRail(null); paintChrome(); return; }
        if (!state.folder) {
            main.innerHTML = '<div class="empty"><div class="glyph">&#xE8F1;</div>' +
                '<h1>Choose your books folder to begin</h1>' +
                '<p>TypoZen lists the ePubs and PDFs in it, by author and series. Your books stay where they are.</p>' +
                '<button class="btn" data-act="choose">Choose folder…</button></div>';
            renderAzRail(null);
            sendCounts('');
            paintChrome();
            return;
        }
        if (state.missing) {
            main.innerHTML = '<div class="empty"><div class="glyph">&#xE8F1;</div>' +
                '<h1>Your books folder can’t be found</h1>' +
                '<p>' + esc(state.folder) + '</p>' +
                '<button class="btn" data-act="choose">Choose folder…</button>' +
                '<button class="btn quiet" data-act="rescan">Look again</button></div>';
            renderAzRail(null);
            sendCounts('');
            paintChrome();
            return;
        }
        if (!model) buildModel();
        if (!books.length) {
            main.innerHTML = '<div class="empty"><div class="glyph">&#xE8F1;</div>' +
                '<h1>' + (state.scanning ? 'Looking for books…' : 'No ePubs or PDFs here') + '</h1>' +
                '<p>' + esc(state.folder) + '</p>' +
                (state.scanning ? '' : '<button class="btn" data-act="choose">Choose another folder…</button>') + '</div>';
            renderAzRail(null);
            sendCounts('');
            paintChrome();
            return;
        }
        const v = here();
        const terms = queryTerms();
        let html = '', counts = '', azLetters = null;

        if (v.v === 'authors') {
            const pref = sortPrefs.authors;
            const matched = [];
            for (const a of model.authors) {
                const m = filterAuthor(a, terms);
                if (m.ok) matched.push({ a, m });
            }
            const ordered = sortAuthorsList(matched, pref);
            counts = terms.length
                ? ordered.length + ' of ' + plural(model.authors.length, 'author')
                : plural(model.authors.length, 'author') + ' · ' + plural(books.length, 'book');
            html = ordered.length
                ? '<div class="grid">' + ordered.map(({ a, m }) => authorTile(a, m)).join('') + '</div>'
                : emptyFilterHtml();
            if (ordered.length >= 16 && pref.id === 'name')
                azLetters = [...new Set(ordered.map(({ a }) => a.az))];
        } else if (v.v === 'series') {
            const pref = sortPrefs.series;
            const matched = [];
            for (const s of model.series) {
                const m = filterSeries(s, terms);
                if (m.ok) matched.push({ s, m });
            }
            const ordered = sortSeriesList(matched, pref);
            const totalSeriesBooks = books.filter((b) => b._seriesKey).length;
            counts = terms.length
                ? ordered.length + ' of ' + plural(model.series.length, 'series', 'series')
                : plural(model.series.length, 'series', 'series') + ' · ' + plural(totalSeriesBooks, 'book');
            html = ordered.length
                ? '<div class="grid">' + ordered.map(({ s, m }) => seriesTile(s, m)).join('') + '</div>'
                : emptyFilterHtml();
            if (ordered.length >= 16 && pref.id === 'name')
                azLetters = [...new Set(ordered.map(({ s }) => s.az))];
        } else if (v.v === 'books') {
            const pref = sortPrefs.books;
            const matched = terms.length ? model.books.filter((b) => hayMatches(b._hay, terms)) : model.books;
            const ordered = sortBooksList(matched, pref);
            const azProp = pref.id === 'author' ? '_authorAz' : (pref.id === 'title' ? '_az' : null);
            counts = terms.length
                ? ordered.length + ' of ' + plural(books.length, 'book')
                : plural(books.length, 'book');
            html = ordered.length
                ? '<div class="grid">' + ordered.map((b) => bookTile(b, { az: azProp ? b[azProp] : null })).join('') + '</div>'
                : emptyFilterHtml();
            if (ordered.length >= 16 && azProp)
                azLetters = [...new Set(ordered.map((b) => b[azProp]))];
        } else if (v.v === 'author') {
            const a = model.authorByKey.get(v.key);
            if (!a) { stack = [stack[0]]; return render(); }
            const visibleBooks = terms.length && !hayMatches(a._nameFold, terms)
                ? a.books.filter((b) => hayMatches(b._hay, terms))
                : a.books;
            const groups = new Map();
            const other = [];
            for (const b of visibleBooks) {
                if (!b._seriesKey) { other.push(b); continue; }
                if (!groups.has(b._seriesKey)) groups.set(b._seriesKey, []);
                groups.get(b._seriesKey).push(b);
            }
            const ordered = [...groups.entries()].map(([k, list]) => ({ s: model.seriesByKey.get(k), list: list.sort(seriesOrder) }))
                .sort((x, y) => byText(sortTitle(x.s.name), sortTitle(y.s.name)));
            counts = terms.length && visibleBooks.length !== a.books.length
                ? visibleBooks.length + ' of ' + plural(a.books.length, 'book')
                : plural(a.books.length, 'book') + (ordered.length ? ' · ' + plural(ordered.length, 'series', 'series') : '');
            html = head(a.name);
            if (!visibleBooks.length) {
                html += emptyFilterHtml();
            } else {
                for (const g of ordered) {
                    html += '<section class="section"><h2><a data-series="' + esc(g.s.key) + '">' + esc(g.s.name) + '</a></h2>' +
                        '<div class="grid">' + g.list.map((b) => bookTile(b, { noAuthor: true, badge: true })).join('') + '</div></section>';
                }
                if (other.length) {
                    html += '<section class="section"><h2>' + (ordered.length ? 'Other books' : 'Books') + '</h2>' +
                        '<div class="grid">' + other.map((b) => bookTile(b, { noAuthor: true })).join('') + '</div></section>';
                }
            }
        } else if (v.v === 'seriesPage') {
            const s = model.seriesByKey.get(v.key);
            if (!s) { stack = [stack[0]]; return render(); }
            const visibleBooks = terms.length && !hayMatches(s._headFold, terms)
                ? s.books.filter((b) => hayMatches(b._hay, terms))
                : s.books;
            counts = terms.length && visibleBooks.length !== s.books.length
                ? visibleBooks.length + ' of ' + plural(s.books.length, 'book') + ' · ' + s.authorNames.join(', ')
                : plural(s.books.length, 'book') + ' · ' + s.authorNames.join(', ');
            html = head(s.name) + (visibleBooks.length
                ? '<div class="grid">' + visibleBooks.map((b) => bookTile(b, { noAuthor: s.authorNames.length < 2, badge: true })).join('') + '</div>'
                : emptyFilterHtml());
        }
        main.innerHTML = html;
        main.scrollTop = terms.length ? 0 : (scrollAt.get(viewKey(v)) || 0);
        renderAzRail(azLetters);
        sendCounts(counts);
        paintChrome();
    }

    const head = (title) => '<div class="head"><h1>' + esc(title) + '</h1></div>';
    // What is on screen, counted, for the status bar.
    let sentCounts = null;
    function sendCounts(text) {
        if (text === sentCounts) return;
        sentCounts = text;
        post('lib_counts:' + text);
    }

    function paintChrome() {
        const hasBooks = !!(state.folder && !state.missing && books.length);
        const top = stack[0].v;
        const cur = here();
        for (const b of document.querySelectorAll('#views button'))
            b.setAttribute('aria-selected', String(b.dataset.view === top));
        $('views').style.visibility = hasBooks ? 'visible' : 'hidden';
        $('searchWrap').hidden = !hasBooks;
        $('searchClear').hidden = !query;
        // Sort pill applies to top-level grids (Authors, Series, Books).
        const showSort = hasBooks && !!SORT_OPTIONS[cur.v];
        const sortBtn = $('sortBtn');
        sortBtn.hidden = !showSort;
        if (showSort) {
            const pref = sortPrefs[cur.v];
            const opt = SORT_OPTIONS[cur.v].find((o) => o.id === pref.id) || SORT_OPTIONS[cur.v][0];
            const isDefault = pref.id === SORT_OPTIONS[cur.v][0].id && pref.dir === SORT_OPTIONS[cur.v][0].defDir;
            const dirGlyph = pref.dir === opt.defDir ? '' : (pref.dir === 1 ? ' ↑' : ' ↓');
            $('sortLabel').textContent = opt.label + dirGlyph;
            sortBtn.classList.toggle('active', !isDefault);
        }
        // Back only when there is somewhere to go back to.
        $('back').hidden = stack.length < 2;
        // Online-only ePubs nothing has been read from (LibraryCatalog.NeverRead).
        const unread = state.privacy || state.scanning || !hasBooks ? 0
            : books.filter((b) => b.kind === 'epub' && b.cloud && !b.read && !b.cover).length;
        const get = $('getCovers');
        get.hidden = !unread;
        get.title = (unread === 1 ? '1 ePub is' : unread + ' ePubs are') + ' online-only and not read yet. Download each once for its cover, title and author.';
        get.setAttribute('aria-label', 'Get missing covers');
        const scan = $('scan');
        if (state.fetching) {
            scan.hidden = false;
            scan.innerHTML = 'Getting covers… ' + (+state.done) + ' of ' + (+state.total) + ' <button data-act="rescan">Stop</button>';
        }
        else if (state.scanning && state.total) { scan.hidden = false; scan.textContent = 'Reading books… ' + state.done + ' of ' + state.total; }
        else if (state.scanning) { scan.hidden = false; scan.textContent = 'Looking for books…'; }
        else scan.hidden = true;
    }

    function go(v) {
        scrollAt.set(viewKey(here()), $('main').scrollTop);
        stack.push(v);
        render();
        $('main').scrollTop = 0;
    }
    function back() {
        if (stack.length < 2) return;
        scrollAt.delete(viewKey(here()));
        stack.pop();
        render();
    }
    function setTop(view) {
        if (stack.length === 1 && stack[0].v === view) return;
        scrollAt.set(viewKey(here()), $('main').scrollTop);
        stack = [{ v: view }];
        render();
    }

    function setQuery(val) {
        query = val;
        const inp = $('search');
        if (inp.value !== val) inp.value = val;
        $('searchClear').hidden = !query;
        render();
    }
    function focusSearch() {
        if ($('searchWrap').hidden) return;
        const inp = $('search');
        inp.focus();
        inp.select();
    }

    // ---- Menus ------------------------------------------------------------------------

    function openMenu(x, y, html) {
        const m = $('menu');
        m.innerHTML = html;
        m.hidden = false;
        const r = m.getBoundingClientRect();
        m.style.left = Math.max(6, Math.min(x, innerWidth - r.width - 6)) + 'px';
        m.style.top = Math.max(6, Math.min(y, innerHeight - r.height - 6)) + 'px';
        const first = m.querySelector('button');
        if (first) first.focus();
    }
    const closeMenu = () => { $('menu').hidden = true; };

    function play(i, tile) {
        const b = books[i];
        if (!b) return;
        if (tile) { tile.classList.remove('opening'); void tile.offsetWidth; tile.classList.add('opening'); }
        post('lib_play:' + b.path);
    }

    // ---- Events -----------------------------------------------------------------------

    let filterTimer = 0;
    $('search').addEventListener('input', (e) => {
        query = e.target.value;
        $('searchClear').hidden = !query;
        clearTimeout(filterTimer);
        filterTimer = setTimeout(render, 60);
    });
    $('searchClear').addEventListener('click', () => {
        setQuery('');
        $('search').focus();
    });

    document.addEventListener('click', (e) => {
        const menuBtn = e.target.closest('#menu button');
        if (menuBtn) {
            closeMenu();
            const act = menuBtn.dataset.act, i = +menuBtn.dataset.i;
            if (act === 'play') play(i);
            else if (act === 'reveal') post('lib_reveal:' + books[i].path);
            else if (act === 'open-author') go({ v: 'author', key: menuBtn.dataset.key });
            else if (act === 'open-series') go({ v: 'seriesPage', key: menuBtn.dataset.key });
            else if (act === 'choose') post('lib_choose_folder');
            else if (act === 'rescan') post('lib_rescan');
            else if (act === 'size') applyTileSize(menuBtn.dataset.size);
            else if (act === 'sort') {
                const view = here().v;
                const opts = SORT_OPTIONS[view];
                if (opts) {
                    const id = menuBtn.dataset.sort;
                    const opt = opts.find((o) => o.id === id);
                    if (opt) {
                        const cur = sortPrefs[view];
                        if (cur.id === id) cur.dir = -cur.dir;
                        else sortPrefs[view] = { id: id, dir: opt.defDir };
                        saveSortPrefs();
                        scrollAt.delete(viewKey(here()));
                        render();
                        $('main').scrollTop = 0;
                    }
                }
            }
            return;
        }
        if (!e.target.closest('#menu')) closeMenu();
        const t = e.target.closest('[data-book],[data-author],[data-series],[data-depth],[data-view],[data-act],[data-jump],#back,#more,#sortBtn');
        if (!t) return;
        if (t.id === 'back') return back();
        if (t.id === 'sortBtn') {
            const view = here().v;
            const opts = SORT_OPTIONS[view];
            if (!opts) return;
            const cur = sortPrefs[view];
            const r = t.getBoundingClientRect();
            const items = opts.map((o) => {
                const active = cur.id === o.id;
                const glyph = active ? (cur.dir === 1 ? '&#xE74A;' : '&#xE74B;') : '';
                return '<button data-act="sort" data-sort="' + o.id + '"><span>' + esc(o.label) + '</span>' +
                    (active ? '<span class="chk" title="Click again to reverse">' + glyph + '</span>' : '') + '</button>';
            }).join('');
            return openMenu(r.left, r.bottom + 6, '<div class="label">Sort by (click active to reverse)</div>' + items);
        }
        if (t.id === 'more') {
            const r = t.getBoundingClientRect();
            const szItem = (id, label) => '<button data-act="size" data-size="' + id + '"><span>' + label + '</span>' +
                (tileSize === id ? '<span class="chk">&#xE73E;</span>' : '') + '</button>';
            return openMenu(r.right - 240, r.bottom + 6,
                (state.folder ? '<div class="note">' + esc(state.folder) + '</div>' : '') +
                '<button data-act="choose">Choose folder…</button>' +
                (state.folder ? '<button data-act="rescan">Look for new books</button>' : '') +
                '<hr><div class="label">Cover size</div>' +
                szItem('compact', 'Compact') +
                szItem('medium', 'Medium') +
                szItem('large', 'Large'));
        }
        if (t.dataset.jump) {
            const target = $('main').querySelector('[data-az="' + CSS.escape(t.dataset.jump) + '"]');
            if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
        }
        if (t.dataset.act === 'choose') return post('lib_choose_folder');
        if (t.dataset.act === 'rescan') return post('lib_rescan');
        if (t.dataset.act === 'fetch') return post('lib_fetch_covers');
        if (t.dataset.act === 'clear-search') { setQuery(''); $('main').focus(); return; }
        if (t.dataset.view) return setTop(t.dataset.view);
        if (t.dataset.depth != null) { const d = +t.dataset.depth; scrollAt.delete(viewKey(here())); stack = stack.slice(0, d + 1); return render(); }
        if (t.dataset.book != null) return play(+t.dataset.book, t);
        if (t.dataset.author != null) return go({ v: 'author', key: t.dataset.author });
        if (t.dataset.series != null) return go({ v: 'seriesPage', key: t.dataset.series });
    });

    document.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const bookEl = e.target.closest('[data-book]');
        if (bookEl) {
            const i = +bookEl.dataset.book;
            openMenu(e.clientX, e.clientY,
                '<button data-act="play" data-i="' + i + '">Play</button>' +
                '<button data-act="reveal" data-i="' + i + '">Show in File Explorer</button>');
            return;
        }
        const authorEl = e.target.closest('[data-author]');
        if (authorEl) {
            openMenu(e.clientX, e.clientY,
                '<button data-act="open-author" data-key="' + esc(authorEl.dataset.author) + '">Open author</button>');
            return;
        }
        const seriesEl = e.target.closest('[data-series]');
        if (seriesEl) {
            openMenu(e.clientX, e.clientY,
                '<button data-act="open-series" data-key="' + esc(seriesEl.dataset.series) + '">Open series</button>');
            return;
        }
        closeMenu();
    });

    // The mouse's back button, as in File Explorer.
    document.addEventListener('mouseup', (e) => { if (e.button === 3) { e.preventDefault(); back(); } });

    // Broken covers fall back to a drawn one.
    document.addEventListener('error', (e) => {
        const img = e.target;
        if (!(img instanceof HTMLImageElement) || img.dataset.i == null) return;
        const b = books[+img.dataset.i];
        if (!b) return;
        b.cover = null;
        const mosaic = img.closest('.mosaic');
        img.outerHTML = generated(b, !!(mosaic && !mosaic.classList.contains('one')));
    }, true);

    let altDown = false;
    window.addEventListener('keydown', (e) => {
        const inInput = document.activeElement && document.activeElement.tagName === 'INPUT';
        if (!$('menu').hidden && e.key === 'Escape') { closeMenu(); e.preventDefault(); return; }
        if (e.key === 'Escape') {
            if (query) { setQuery(''); e.preventDefault(); return; }
            if (inInput) { $('main').focus(); e.preventDefault(); return; }
        }
        const k = (e.key || '').toLowerCase();
        if (e.key === 'Alt' && !altDown) { altDown = true; post('alt_cues:1'); }
        if (e.altKey && !e.ctrlKey && e.key === 'ArrowLeft') { e.preventDefault(); back(); return; }
        if (e.altKey && !e.ctrlKey && /^[a-z]$/.test(k)) { e.preventDefault(); post('menu_access:' + k); return; }
        if (!inInput && !e.ctrlKey && !e.altKey && e.key === 'Backspace') { e.preventDefault(); back(); return; }
        if (!inInput && !e.ctrlKey && !e.altKey && e.key === '/') { e.preventDefault(); focusSearch(); return; }
        if (e.key === 'F11') { e.preventDefault(); post('shortcut:fullscreen'); return; }
        if (e.key === 'F12') { e.preventDefault(); if (!e.repeat) post('shortcut:zen'); return; }
        if (e.ctrlKey && !e.altKey) {
            if (k === 'w') { e.preventDefault(); post('tab:close'); }
            else if (e.key === 'Tab') { e.preventDefault(); post(e.shiftKey ? 'tab:prev' : 'tab:next'); }
            else if (k === 'n' && !e.shiftKey) { e.preventDefault(); post('shortcut:new'); }
            else if (k === 'o' && !e.shiftKey) { e.preventDefault(); post('shortcut:open'); }
            else if (k === 'f') { e.preventDefault(); focusSearch(); }
            else if (k === 'l') { e.preventDefault(); post('shortcut:library'); }
            else if (k === 'p' || k === 'r' || k === 's') e.preventDefault();
        }
    }, true);
    window.addEventListener('keyup', (e) => { if (e.key === 'Alt') { altDown = false; post('alt_cues:0'); } });
    window.addEventListener('blur', () => { if (altDown) { altDown = false; post('alt_cues:0'); } });
    // When returning to the Library WebView via mouse click on the pinned tab button,
    // Chromium focuses the first focusable button (#back). Move passive focus to #main
    // so scrolling and shortcuts work without highlighting #back.
    window.addEventListener('focus', () => {
        if (document.activeElement === $('back') || document.activeElement === document.body) {
            try { $('main').focus({ preventScroll: true }); } catch (e) { }
        }
    });

    // ---- Host ---------------------------------------------------------------------------

    let renderTimer = 0;
    const renderSoon = () => { clearTimeout(renderTimer); renderTimer = setTimeout(() => { scrollAt.set(viewKey(here()), $('main').scrollTop); render(); }, 150); };

    function onMessage(msg) {
        if (typeof msg !== 'string') return;
        if (msg === 'lib_focus_search') { focusSearch(); return; }
        const colon = msg.indexOf(':');
        const cmd = colon < 0 ? msg : msg.slice(0, colon);
        const body = colon < 0 ? '' : msg.slice(colon + 1);
        if (cmd === 'lib_theme') {
            const t = JSON.parse(body);
            const r = document.documentElement.style;
            r.setProperty('--bg', t.bg); r.setProperty('--tx', t.tx); r.setProperty('--hi', t.hi);
            document.documentElement.classList.toggle('light', !!t.light);
        } else if (cmd === 'lib_state') {
            const was = state.folder, wasMissing = state.missing;
            state = Object.assign(state, JSON.parse(body), { loaded: true });
            if (was && was !== state.folder) { stack = [stack[0]]; scrollAt.clear(); query = ''; $('search').value = ''; }
            paintChrome();
            if (!state.folder || !books.length || state.missing || wasMissing) render();
        } else if (cmd === 'lib_books') {
            books = JSON.parse(body) || [];
            model = null;
            state.loaded = true;
            renderSoon();
        } else if (cmd === 'lib_add') {
            const add = JSON.parse(body) || [];
            const at = new Map(books.map((b, i) => [b.path, i]));
            for (const b of add) { if (at.has(b.path)) books[at.get(b.path)] = b; else books.push(b); }
            model = null;
            renderSoon();
        } else if (cmd === 'lib_open') {
            if (body === lastOpenJson) return;
            lastOpenJson = body;
            const list = JSON.parse(body) || [];
            openPaths = new Set(list.map((p) => String(p || '').toLowerCase()));
            if (state.loaded && books.length) renderSoon();
        } else if (cmd === 'lib_progress') {
            if (body === lastProgressJson) return;
            lastProgressJson = body;
            progressMap = JSON.parse(body) || {};
            if (state.loaded && books.length) renderSoon();
        }
    }
    try { window.chrome.webview.addEventListener('message', (e) => onMessage(e.data)); } catch (e) { }
    window.__libReceive = onMessage;   // for a browser preview without the host
    post('lib_ready');
})();
