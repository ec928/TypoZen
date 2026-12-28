// TypoZen module: 02f-preferences.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// What is kept between runs, saved and put back.

        let _prefsSaveTimer = null;

        /** Debounced prefs write — avoids thrashing disk on every keystroke. */
        function scheduleSavePreferences() {
            if (isRestoring) return;
            clearTimeout(_prefsSaveTimer);
            _prefsSaveTimer = setTimeout(() => savePreferences(true), 800);
        }

        /**
         * What the page itself remembers: name, how it stands now, and how to put it back
         * (called with undefined when nothing was saved). The one list, for saving and for
         * restoring. The app takes only names it knows: HostPrefs.FromPage, TypoZen_Prefs.cs.
         */
        const PAGE_PREFS = [
            ['sidebarCollapsed', () => !!sidebar && sidebar.classList.contains('collapsed'), v => {
                // Only when the prefs say: page load applies an empty set before the host's
                // arrive, and reopening here undid a new install's closed sidebar (2026-12-06).
                if (v === undefined) return;
                sidebar.classList.toggle('collapsed', !!v);
                if (v) postMsg('sidebar_state:0');
                else if (typeof flushOutlineIfDirty === 'function') flushOutlineIfDirty();
            }],
            ['focusMode', () => !!state.focusMode, v => {
                state.focusMode = !!v;
                if (editor) editor.classList.toggle('focus-mode', state.focusMode);
            }],
            ['typewriterMode', () => !!state.typewriterMode, v => { state.typewriterMode = !!v; }],
            ['searchHistory', () => _searchHistory.slice(0, SEARCH_HISTORY_MAX), v => { if (Array.isArray(v)) setSearchHistory(v); }],
            ['lastSearchQuery', () => _lastSearchQuery || '', v => {
                if (typeof v === 'string') _lastSearchQuery = v;      // Alt+S puts it in the box; there already, it was searched for
            }],
            ['findMatchCase', () => findOption('findMatchCase').checked, v => { findOption('findMatchCase').checked = !!v; }],
            ['findWholeWord', () => findOption('findWholeWord').checked, v => { findOption('findWholeWord').checked = !!v; syncSearchOptionButtons(); }],
            ['sidebarTab', () => {
                const on = document.querySelector('.sidebar-tab.active');
                return on ? on.getAttribute('data-tab') : 'outline';
            }, v => { if (v) window.switchTab(v, true); }],
            // Last, with everything above in place. One surface+chrome path so the host's mode
            // buttons match #editor vs Source.
            ['mode', () => state.mode || 'wysiwyg', v => {
                // Never force a book into Source mode or dump its raw HTML into sourceEditor.
                const want = (v === 'source' && DocumentModel.kind !== 'epub') ? 'source'
                    : (v === 'reader' || DocumentModel.kind === 'epub') ? 'reader' : 'wysiwyg';
                setLayout({ mode: want });
                if (state.mode === 'source') {
                    const text = getMarkdownContent();
                    if (text && text.trim() !== '') sourceEditor.value = text;
                } else setEditorEditable(state.mode === 'wysiwyg');
                syncModeSurface();
                postViewState(currentViewState());
            }]
        ];
        function findOption(id) { return document.getElementById(id) || {}; }

        function savePreferences(fromScheduler) {
            // This page shares the editor's origin, so a prefs write here would replace
            // the real document's saved prefs. The host never asked this page to own them.
            if (window.__tzPdfSurface) return;
            if (isRestoring) return;
            if (!fromScheduler) {
                scheduleSavePreferences();
                return;
            }
            const prefs = {};
            PAGE_PREFS.forEach(([name, now]) => { prefs[name] = now(); });
            postMsg('save_prefs:' + JSON.stringify(prefs));
            // The look is the app's to save. It is kept here only so the next launch paints in
            // the right colours before the app has answered.
            prefs.themeIndex = state.themeIndex || 0;
            prefs.themeName = state.themeName || '';
            prefs.margin = state.margin || 'narrow';
            tzKeep('typozen_prefs', JSON.stringify(prefs));
        }

        function applySavedPrefs(saved) {
            if (!saved) return;
            isRestoring = true;
            try {
                // Recorded even when the theme list has not arrived yet: the themes: handler
                // paints whatever these name. Dropped, it painted theme 0 -- a dark one --
                // inside the real theme's window.
                if (saved.themeName) state.themeName = saved.themeName;
                if (saved.themeIndex != null) state.themeIndex = saved.themeIndex;
                const themes = window.allThemes || [];
                // By name first: places shift as themes are added.
                const named = themes.findIndex(t => t && t.Name === saved.themeName);
                const at = named >= 0 ? named : saved.themeIndex;
                if (themes[at]) {
                    state.themeIndex = at;
                    state.themeName = themes[at].Name || '';
                    applyTheme(themes[at]);
                }
                setMargin(saved.margin);
                PAGE_PREFS.forEach(([name, , put]) => put(saved[name]));
                postViewState(currentViewState());
                postViewFlags();
                postSidebarState();   // shade the toolbar button to match the restored state
                updateStatsNow();
                updateOutline();
            } finally {
                isRestoring = false;
            }
        }


// --- Table Popover -------------------------------------------------------------
let _tablePopTimer = null;
