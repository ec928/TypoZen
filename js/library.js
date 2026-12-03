// The Library tab (library.html): browse the books the host found, and open one.
//
// The host (LibraryCatalog.cs) reads files and nothing else. This page does the grouping:
// author spellings, series, order. Design: docs/internal/library-design.md, sections 6-7.
//
// Host -> page:  lib_theme:{bg,tx,hi,light}   lib_state:{folder,scanning,done,total,privacy}
//                lib_books:[...]  (the whole list)    lib_add:[...]  (books read just now)
// Page -> host:  lib_ready  lib_play:<path>  lib_reveal:<path>  lib_choose_folder  lib_rescan
//                and the host's own shortcuts: tab:close/next/prev, shortcut:new/open/fullscreen,
//                menu_access:<key>, alt_cues:<0|1>
(function () {
    'use strict';

    const post = (m) => { try { window.chrome.webview.postMessage(m); } catch (e) { } };
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    let books = [];                 // as the host sent them
    let state = { folder: '', missing: false, scanning: false, done: 0, total: 0, privacy: false, loaded: false };
    let model = null;               // grouped view of books, rebuilt when they change
    let stack = [{ v: 'authors' }]; // where we are: top view, then author / series pages
    const scrollAt = new Map();     // view key -> scrollTop, so Back returns to the same place

    // ---- Names ------------------------------------------------------------------------

    const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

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
    const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const num = (i) => { const f = parseFloat(i); return isFinite(f) ? f : Infinity; };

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
            a.sort = a.key === '~unknown' ? '￿' : fold(surname(a.name) + ' ' + a.name);
            a.books.sort(bookOrder);
        }
        for (const s of series.values()) {
            s.name = titleCaseIfFlat(bestForm(s.forms));
            s.books.sort(seriesOrder);
            const names = new Map();
            for (const b of s.books) for (const k of b._authorKeys) { const a = authors.get(k); if (a) names.set(k, a.name); }
            s.authorNames = [...names.values()];
        }
        for (const b of books) b._author = b._authorKeys.map((k) => authors.get(k).name).join(', ');
        model = {
            authors: [...authors.values()].sort((x, y) => byText(x.sort, y.sort)),
            authorByKey: authors,
            series: [...series.values()].sort((x, y) => byText(sortTitle(x.name), sortTitle(y.name))),
            seriesByKey: series,
            books: books.slice().sort((x, y) => byText(sortTitle(x.title), sortTitle(y.title)))
        };
    }
    const bookOrder = (x, y) => byText(sortTitle(x.title), sortTitle(y.title));
    const seriesOrder = (x, y) => (num(x.index) - num(y.index)) || bookOrder(x, y);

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
        return '<button class="tile book" data-book="' + i + '" title="' + esc(b.title + (b._author ? ' — ' + b._author : '')) + '">' +
            '<div class="art">' + cover(b) + badge + (b.cloud ? '<span class="cloud" title="Online-only (OneDrive)">&#xE753;</span>' : '') +
            '<span class="play" aria-hidden="true">&#xE768;</span></div>' +
            '<div class="name">' + esc(b.title) + '</div>' +
            (sub ? '<div class="meta">' + esc(sub) + '</div>' : '') + '</button>';
    }

    function authorTile(a) {
        // Their covers first: a real cover says more than a drawn one.
        const picks = a.books.slice().sort((x, y) => (!!y.cover - !!x.cover)).slice(0, 4);
        const cls = picks.length === 1 ? ' one' : picks.length === 2 ? ' two' : '';
        const cells = picks.map((b) => '<div>' + cover(b, true) + '</div>').join('');
        const nSeries = new Set(a.books.map((b) => b._seriesKey).filter(Boolean)).size;
        return '<button class="tile author" data-author="' + esc(a.key) + '" title="' + esc(a.name) + '">' +
            '<div class="art"><div class="mosaic' + cls + '">' + cells + '</div></div>' +
            '<div class="name">' + esc(a.name) + '</div>' +
            '<div class="meta">' + plural(a.books.length, 'book') + (nSeries ? ' · ' + plural(nSeries, 'series', 'series') : '') + '</div></button>';
    }

    function seriesTile(s) {
        const first = s.books.find((b) => b.cover) || s.books[0];
        const layer = (cls) => '<div class="stack ' + cls + '">' + cover(first) + '</div>';
        return '<button class="tile series" data-series="' + esc(s.key) + '" title="' + esc(s.name) + '">' +
            '<div class="art">' + (s.books.length > 2 ? layer('s2') : '') + (s.books.length > 1 ? layer('s1') : '') + layer('s0') + '</div>' +
            '<div class="name">' + esc(s.name) + '</div>' +
            '<div class="meta">' + plural(s.books.length, 'book') + ' · ' + esc(s.authorNames.join(', ')) + '</div></button>';
    }

    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));

    // ---- Views ------------------------------------------------------------------------

    const here = () => stack[stack.length - 1];
    const viewKey = (v) => v.v + ':' + (v.key || '');

    function render() {
        const main = $('main');
        if (!state.loaded) { main.innerHTML = ''; paintChrome(); return; }
        if (!state.folder) {
            main.innerHTML = '<div class="empty"><div class="glyph">&#xE8F1;</div>' +
                '<h1>Choose your books folder to begin</h1>' +
                '<p>TypoZen lists the ePubs and PDFs in it, by author and series. Your books stay where they are.</p>' +
                '<button class="btn" data-act="choose">Choose folder…</button></div>';
            sendCounts('');
            paintChrome();
            return;
        }
        if (state.missing) {
            // Moved, renamed, or a drive that is not there: say so, and do not show an old
            // list as if the books were still on disk.
            main.innerHTML = '<div class="empty"><div class="glyph">&#xE8F1;</div>' +
                '<h1>Your books folder can’t be found</h1>' +
                '<p>' + esc(state.folder) + '</p>' +
                '<button class="btn" data-act="choose">Choose folder…</button>' +
                '<button class="btn quiet" data-act="rescan">Look again</button></div>';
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
            sendCounts('');
            paintChrome();
            return;
        }
        const v = here();
        let html = '', counts = '';
        // The selected view names the page and the counts go to the status bar, so a top
        // view has no heading: each thing is said once (Ed, 2026-12-03).
        if (v.v === 'authors') {
            counts = plural(model.authors.length, 'author') + ' · ' + plural(books.length, 'book');
            html = '<div class="grid">' + model.authors.map(authorTile).join('') + '</div>';
        } else if (v.v === 'series') {
            counts = plural(model.series.length, 'series', 'series') + ' · ' +
                plural(books.filter((b) => b._seriesKey).length, 'book');
            html = '<div class="grid">' + model.series.map(seriesTile).join('') + '</div>';
        } else if (v.v === 'books') {
            counts = plural(books.length, 'book');
            html = '<div class="grid">' + model.books.map((b) => bookTile(b)).join('') + '</div>';
        } else if (v.v === 'author') {
            const a = model.authorByKey.get(v.key);
            if (!a) { stack = [stack[0]]; return render(); }
            const groups = new Map();
            const other = [];
            for (const b of a.books) {
                if (!b._seriesKey) { other.push(b); continue; }
                if (!groups.has(b._seriesKey)) groups.set(b._seriesKey, []);
                groups.get(b._seriesKey).push(b);
            }
            const ordered = [...groups.entries()].map(([k, list]) => ({ s: model.seriesByKey.get(k), list: list.sort(seriesOrder) }))
                .sort((x, y) => byText(sortTitle(x.s.name), sortTitle(y.s.name)));
            counts = plural(a.books.length, 'book') + (ordered.length ? ' · ' + plural(ordered.length, 'series', 'series') : '');
            html = head(a.name);
            for (const g of ordered) {
                html += '<section class="section"><h2><a data-series="' + esc(g.s.key) + '">' + esc(g.s.name) + '</a></h2>' +
                    '<div class="grid">' + g.list.map((b) => bookTile(b, { noAuthor: true, badge: true })).join('') + '</div></section>';
            }
            if (other.length) {
                html += '<section class="section"><h2>' + (ordered.length ? 'Other books' : 'Books') + '</h2>' +
                    '<div class="grid">' + other.map((b) => bookTile(b, { noAuthor: true })).join('') + '</div></section>';
            }
        } else if (v.v === 'seriesPage') {
            const s = model.seriesByKey.get(v.key);
            if (!s) { stack = [stack[0]]; return render(); }
            counts = plural(s.books.length, 'book') + ' · ' + s.authorNames.join(', ');
            html = head(s.name) +
                '<div class="grid">' + s.books.map((b) => bookTile(b, { noAuthor: s.authorNames.length < 2, badge: true })).join('') + '</div>';
        }
        main.innerHTML = html;
        main.scrollTop = scrollAt.get(viewKey(v)) || 0;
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
        const top = stack[0].v;
        for (const b of document.querySelectorAll('#views button'))
            b.setAttribute('aria-selected', String(b.dataset.view === top));
        $('views').style.visibility = state.folder && books.length ? 'visible' : 'hidden';
        // Back only when there is somewhere to go back to.
        $('back').hidden = stack.length < 2;
        const scan = $('scan');
        if (state.scanning && state.total) { scan.hidden = false; scan.textContent = 'Reading books… ' + state.done + ' of ' + state.total; }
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

    document.addEventListener('click', (e) => {
        const menuBtn = e.target.closest('#menu button');
        if (menuBtn) {
            closeMenu();
            const act = menuBtn.dataset.act, i = +menuBtn.dataset.i;
            if (act === 'play') play(i);
            else if (act === 'reveal') post('lib_reveal:' + books[i].path);
            else if (act === 'choose') post('lib_choose_folder');
            else if (act === 'rescan') post('lib_rescan');
            return;
        }
        if (!e.target.closest('#menu')) closeMenu();
        const t = e.target.closest('[data-book],[data-author],[data-series],[data-depth],[data-view],[data-act],#back,#more');
        if (!t) return;
        if (t.id === 'back') return back();
        if (t.id === 'more') {
            const r = t.getBoundingClientRect();
            return openMenu(r.right - 240, r.bottom + 6,
                (state.folder ? '<div class="note">' + esc(state.folder) + '</div>' : '') +
                '<button data-act="choose">Choose folder…</button>' +
                (state.folder ? '<button data-act="rescan">Look for new books</button>' : ''));
        }
        if (t.dataset.act === 'choose') return post('lib_choose_folder');
        if (t.dataset.act === 'rescan') return post('lib_rescan');
        if (t.dataset.view) return setTop(t.dataset.view);
        if (t.dataset.depth != null) { const d = +t.dataset.depth; scrollAt.delete(viewKey(here())); stack = stack.slice(0, d + 1); return render(); }
        if (t.dataset.book != null) return play(+t.dataset.book, t);
        if (t.dataset.author != null) return go({ v: 'author', key: t.dataset.author });
        if (t.dataset.series != null) return go({ v: 'seriesPage', key: t.dataset.series });
    });

    document.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const t = e.target.closest('[data-book]');
        if (!t) { closeMenu(); return; }
        const i = +t.dataset.book;
        openMenu(e.clientX, e.clientY,
            '<button data-act="play" data-i="' + i + '">Play</button>' +
            '<button data-act="reveal" data-i="' + i + '">Show in File Explorer</button>');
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
        img.outerHTML = generated(b, !!img.closest('.mosaic'));
    }, true);

    let altDown = false;
    window.addEventListener('keydown', (e) => {
        if (!$('menu').hidden && e.key === 'Escape') { closeMenu(); e.preventDefault(); return; }
        const k = (e.key || '').toLowerCase();
        if (e.key === 'Alt' && !altDown) { altDown = true; post('alt_cues:1'); }
        if (e.altKey && !e.ctrlKey && e.key === 'ArrowLeft') { e.preventDefault(); back(); return; }
        if (e.altKey && !e.ctrlKey && /^[a-z]$/.test(k)) { e.preventDefault(); post('menu_access:' + k); return; }
        if (!e.ctrlKey && !e.altKey && e.key === 'Backspace') { e.preventDefault(); back(); return; }
        if (e.key === 'F11') { e.preventDefault(); post('shortcut:fullscreen'); return; }
        if (e.ctrlKey && !e.altKey) {
            if (k === 'w') { e.preventDefault(); post('tab:close'); }
            else if (e.key === 'Tab') { e.preventDefault(); post(e.shiftKey ? 'tab:prev' : 'tab:next'); }
            else if (k === 'n' && !e.shiftKey) { e.preventDefault(); post('shortcut:new'); }
            else if (k === 'o' && !e.shiftKey) { e.preventDefault(); post('shortcut:open'); }
            else if (k === 'p' || k === 'f' || k === 'r' || k === 's' || k === 'l') e.preventDefault();
        }
    }, true);
    window.addEventListener('keyup', (e) => { if (e.key === 'Alt') { altDown = false; post('alt_cues:0'); } });
    window.addEventListener('blur', () => { if (altDown) { altDown = false; post('alt_cues:0'); } });

    // ---- Host ---------------------------------------------------------------------------

    let renderTimer = 0;
    const renderSoon = () => { clearTimeout(renderTimer); renderTimer = setTimeout(() => { scrollAt.set(viewKey(here()), $('main').scrollTop); render(); }, 150); };

    function onMessage(msg) {
        if (typeof msg !== 'string') return;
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
            if (was && was !== state.folder) { stack = [stack[0]]; scrollAt.clear(); }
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
        }
    }
    try { window.chrome.webview.addEventListener('message', (e) => onMessage(e.data)); } catch (e) { }
    window.__libReceive = onMessage;   // for a browser preview without the host
    post('lib_ready');
})();
