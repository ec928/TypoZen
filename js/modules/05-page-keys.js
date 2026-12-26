// TypoZen module: 05-page-keys.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Keys and the wheel that move the page, not the text, and typing over (Insert).

        /**
         * Overwrite mode (Insert key). Typing replaces the character after the caret
         * instead of pushing it along; never the end of a line, so text cannot run into
         * the next one. Preview: onEditorOverwriteKey below. Source: the inputHandler in
         * 01a-source.js. Both read window.tzOverwrite.
         */
        window.tzOverwrite = false;
        function tzSetOverwrite(on) {
            window.tzOverwrite = !!on;
            try { document.body.classList.toggle('tz-overwrite', window.tzOverwrite); } catch (e) {}
        }


        // Alt reveals hidden chrome. The page is the ONLY component that sees this key
        // while the editor has focus: the WebView's HWND belongs to the browser process,
        // so it never reaches the host's message loop or WPF's KeyDown.
        window.addEventListener('keyup', (e) => {
            if (e.key === 'Alt' || e.key === 'AltGraph' || e.keyCode === 18) postMsg('alt_cues:0');
        }, true);
        // Switching away with Alt held (Alt+Tab) never sends the keyup here.
        window.addEventListener('blur', () => { postMsg('alt_cues:0'); });
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Alt' || e.keyCode === 18) {
                postMsg('reveal_chrome');
                // Underline the menus' access keys while Alt is held (the host turns them off
                // on keyup, below). Not AltGr: that is Ctrl+Alt, typing an accented letter.
                if (e.key === 'Alt' && !e.ctrlKey && !e.repeat) postMsg('alt_cues:1');
                return;
            }
            // Alt+F / Alt+E / ... must open the matching menu. WPF drew the underlines
            // but never sees the key while the editor has focus, so forward it. AltGr
            // sets ctrlKey too and is excluded, or accented input would trigger menus.
            if (e.altKey && !e.ctrlKey && !e.metaKey && e.key && e.key.length === 1 && /[a-zA-Z]/.test(e.key)) {
                // Snapshot the caret before the host menu takes focus. Blur clears the
                // selection, and by then there is nothing left to remember.
                rememberSelection(true);
                // Alt+S is the search sidebar, handled here. It must be claimed before the
                // menu_access forward below, or the host would hunt for a top-level menu
                // with S as its access key. No menu uses S (they are F/E/O/V/H).
                if (e.key.toLowerCase() === 's') {
                    handleCommand('toggle_search_sidebar');
                    e.preventDefault();
                    return;
                }
                postMsg('menu_access:' + e.key.toLowerCase());
                e.preventDefault();
            }
            // Alt+\ toggles the sidebar (show/hide without changing tab or clearing search).
            // Backslash is not [a-zA-Z] so it needs its own check.
            if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === '\\' || e.key === '|')) {
                handleCommand('toggle_sidebar');
                e.preventDefault();
                return;
            }
        }, true);

        window.addEventListener('keydown', (e) => {
            if (window.isComposing || e.isComposing || e.keyCode === 229) return;
            // Ctrl+S / Ctrl+Shift+S: the host's Save and Save As. The host never sees the key
            // while the page has focus, so the shortcut did nothing while typing.
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key && e.key.toLowerCase() === 's') {
                e.preventDefault();
                e.stopPropagation();
                postMsg(e.shiftKey ? 'save_as_shortcut' : 'save_shortcut');
                return;
            }
            // The rest of the File and View shortcuts, for the same reason: New, Open, Print
            // and Fullscreen belong to the host; the Debug HUD is the page's own.
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key) {
                const k = e.key.toLowerCase();
                const hostKey = !e.shiftKey && (k === 'n' ? 'new' : k === 'o' ? 'open' : k === 'p' ? 'print' : k === 'l' ? 'library' : null);
                if (hostKey) { e.preventDefault(); e.stopPropagation(); postMsg('shortcut:' + hostKey); return; }
                if (e.shiftKey && k === 'd') {
                    e.preventDefault(); e.stopPropagation();
                    if (typeof window.toggleDebugHUD === 'function') window.toggleDebugHUD();
                    return;
                }
            }
            if ((e.key === 'F11' || e.key === 'F12') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
                e.preventDefault();
                if (!e.repeat) postMsg(e.key === 'F11' ? 'shortcut:fullscreen' : 'shortcut:zen');
                return;
            }
            // Do not handle editor shortcuts while typing in Find
            if (isFindBarOpen()) {
                const t = e.target;
                if (t && (t.id === 'findInput' || (t.closest && t.closest('#findBar')))) return;
            }
            // Insert switches between inserting and overwriting, as in Notepad. One mode
            // for both views; the caret turns into a block while overwriting.
            if (e.key === 'Insert' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
                const a = document.activeElement;
                if (editor && a && (a === editor || editor.contains(a) || isSourceNode(a))) {
                    e.preventDefault();
                    tzSetOverwrite(!window.tzOverwrite);
                    return;
                }
            }
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a') {
                if (state.mode === 'source') return; // textarea already selects all
                if (document.activeElement === editor || (editor && editor.contains(document.activeElement))) {
                    e.preventDefault();
                    selectAllDocument();
                    return;
                }
            }
            // Ctrl+Z / Ctrl+Y: run HistoryManager here. Host may also send cmd:undo when
            // focus is outside WebView; HistoryManager._navCoalesceMs collapses doubles.
            // (Host-only was completely broken when preprocess did not see the key.)
            // On a PDF, PDF.js's annotation editor has these keys (10-pdf.js); the hidden
            // document behind it has nothing to undo.
            if (window.tzPdfActive && (e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) return;
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                e.stopPropagation();
                if (e.shiftKey) HistoryManager.redo();
                else HistoryManager.undo();
                return;
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
                e.preventDefault();
                e.stopPropagation();
                HistoryManager.redo();
                return;
            }
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
                e.preventDefault();
                applyFormatting('bold');
            }
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
                e.preventDefault();
                applyFormatting('italic');
            }
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                applyFormatting('link');
            }
            else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'x') {
                e.preventDefault();
                applyFormatting('strike');
            }
            // Ctrl+Shift+V: Paste as Plain Text. The host reads the clipboard's text and sends
            // it back (paste_text:), the same route as the menu item.
            else if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === 'KeyV' && formattingMayEdit()) {
                e.preventDefault();
                postMsg('paste_plain');
            }
            // Ctrl+1..6: headings (the host's key filter sends the same; whichever sees the
            // key first swallows it, as for Ctrl+B). By key position, so it is the digit row
            // on every layout; never with Alt, which with Ctrl is AltGr.
            else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && /^Digit[1-6]$/.test(e.code || '')) {
                e.preventDefault();
                applyFormatting('h' + e.code.slice(5));
            }
            // Zoom: host owns WebView2.ZoomFactor — page only requests (reliable when editor focused)
            else if ((e.ctrlKey || e.metaKey) && zoomOfKey(e)) {
                e.preventDefault();
                e.stopPropagation();
                postMsg('zoom:' + zoomOfKey(e));
            }
            // Tabs: host owns DocTab list
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w') {
                e.preventDefault();
                e.stopPropagation();
                postMsg('tab:close');
            }
            else if ((e.ctrlKey || e.metaKey) && e.key === 'Tab') {
                e.preventDefault();
                e.stopPropagation();
                postMsg(e.shiftKey ? 'tab:prev' : 'tab:next');
            }
        });

        // Ctrl+wheel: ask host to step ZoomFactor (preventDefault stops any leftover browser zoom)
        let lastPageScrollTime = 0;
        let currentTwoColPage = 0;
        /** Over something with its own scrollbar, where the wheel must not turn the page. */
        window.tzKeepsOwnWheel = function (el) {
            return !!(el && el.closest
                && el.closest('#sidebar, .tz-help-overlay, #tableModal, #selPop, #tz-print'));
        };
        window.addEventListener('wheel', function (e) {
            // A PDF on screen handles its own wheel (10-pdf.js). The editor behind it can be
            // left in Pages mode by a book, and then this handler cancelled every wheel on
            // the page -- the PDF would not scroll at all.
            if (window.tzPdfActive) return;
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                if (e.deltaY < 0) postMsg('zoom:in');
                else if (e.deltaY > 0) postMsg('zoom:out');
                return;
            }
            if (state.pageAdvance) {
                // Anything with its own scrollbar keeps its own wheel.
                //
                // This is capture-phase and calls preventDefault, so in Pages mode it ate
                // every wheel event on the window and turned the page instead. The sidebar
                // was already excused; the modals were not, so About and Syntax & Shortcuts
                // could not be scrolled with the wheel at all -- the page turned behind
                // them instead. Reported as "I cannot wheel scroll the About window", and
                // it looks like a focus problem from the outside, which is what makes it
                // annoying to place.
                // Print Layout (#tz-print) is a scrolling column of sheets over the Reader:
                // it had the same fault, and could only be moved by its scrollbar or keys.
                if (window.tzKeepsOwnWheel(e.target)) return;
                
                e.preventDefault();
                let now = Date.now();
                if (now - lastPageScrollTime < 150) return; // debounce quick spins
                lastPageScrollTime = now;
                
                // One page per gesture, to an absolute offset from the page map. The old
                // path scrolled by a fraction of the window height, so pages never lined up
                // and the error compounded with every turn.
                PageMap.step((e.deltaY < 0 || e.deltaX < 0) ? -1 : 1);
            }
        }, { passive: false, capture: true });

        /** Which way a key zooms, with Ctrl. */
        function zoomOfKey(e) {
            if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') return 'in';
            if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') return 'out';
            return e.key === '0' || e.code === 'Numpad0' ? 'reset' : '';
        }

        /** Was a key pressed in a text field, Source, the sidebar or a window, not in the document as shown? */
        function keyIsForAField(t) {
            return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || isSourceNode(t)
                || !!(t.closest && t.closest('#sidebar, #findBar, #tableModal, #helpModal, #aboutModal, #narrHelpModal')));
        }

        /**
         * Page / scroll keyboard navigation. Product rules (docs/for-agents.md, README):
         *
         *   Preview (caret real): arrows edit; PageUp/PageDown (and wheel) turn pages.
         *   Search mode (live matches): Up/Down = hits (bindReaderFindKeys); Left/Right
         *     and PageUp/PageDown turn pages when paginated. In Reader / book,
         *     Space and Shift+Space still turn the page.
         *   Reader / book (no caret): Left/Up/PageUp and Right/Down/PageDown turn pages;
         *     Space / Shift+Space too.
         *
         * Never skip PageUp/PageDown just because #editor is contenteditable — that made
         * paging dead in Preview. Only INPUT/TEXTAREA and chrome fields bail out above.
         */
        document.addEventListener('keydown', function (e) {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const t = e.target;
            if (keyIsForAField(t)) return;

            const hasSearchHits = !!(findState.matches && findState.matches.length);
            // Reader sets contenteditable=false; Preview keeps a real caret.
            const readerLike = !(t && t.isContentEditable);

            // Shift+PageUp/PageDown in Preview select a page, as in Notepad and Source.
            if ((e.key === 'PageDown' || e.key === 'PageUp') && e.shiftKey && !readerLike
                && state.mode !== 'source') {
                e.preventDefault();
                e.stopPropagation();
                extendSelectionByPage(e.key === 'PageDown' ? 1 : -1);
                return;
            }

            // --- Paginated: PageMap owns page turns ---
            if (state.pageAdvance && isPaginatedLayout() && PageMap.step) {
                // Up/Down with live hits → search step (other capture handler).
                if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && hasSearchHits) {
                    return;
                }

                let dir = 0;
                if (e.key === 'PageDown') dir = 1;
                else if (e.key === 'PageUp') dir = -1;
                else if (hasSearchHits) {
                    // Search mode: Left/Right page; Up/Down already returned above.
                    // Reader / book: Space still turns the page (for-agents.md). Preview
                    // types the space, so it falls through the return below.
                    if (e.key === 'ArrowRight') dir = 1;
                    else if (e.key === 'ArrowLeft') dir = -1;
                    else if (readerLike && e.key === ' ') dir = e.shiftKey ? -1 : 1;
                    else return;
                } else if (readerLike) {
                    // Reader / book: all arrows + Space page.
                    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') dir = 1;
                    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') dir = -1;
                    else if (e.key === ' ') dir = e.shiftKey ? -1 : 1;
                    else return;
                } else {
                    // Preview editing: only PageUp/PageDown (and wheel elsewhere).
                    return;
                }

                e.preventDefault();
                e.stopPropagation();
                const now = Date.now();
                if (now - lastPageScrollTime < 90) return;
                lastPageScrollTime = now;
                // Preview: the caret turns the page with the view, as in Notepad (Ed, 2026-11-24).
                if (!readerLike && (e.key === 'PageDown' || e.key === 'PageUp')) {
                    extendSelectionByPage(dir, false);
                    return;
                }
                PageMap.step(dir);
                try {
                    rememberStickyFromPreviewScroll();
                } catch (eSt) {}
                return;
            }

            // --- Scroll Preview: PageUp/Down scroll #main-container (not caret-only) ---
            if (!state.pageAdvance && state.mode !== 'source') {
                const main = document.getElementById('main-container');
                if (!main) return;
                const inDoc = !t || t === editor || (editor && editor.contains(t))
                    || t === main || t === document.body || t === document.documentElement;
                if (!inDoc) return;

                // Search mode: Up/Down still step hits (other handler); don't scroll.
                if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && hasSearchHits) return;

                let delta = 0;
                if (e.key === 'PageDown') delta = 1;
                else if (e.key === 'PageUp') delta = -1;
                else if (e.key === ' ' && !e.shiftKey && readerLike) delta = 1;
                else if (e.key === ' ' && e.shiftKey && readerLike) delta = -1;
                else return;

                e.preventDefault();
                e.stopPropagation();
                // Preview: the caret moves a screen with the view, as in Notepad (Ed, 2026-11-24).
                if (!readerLike && (e.key === 'PageDown' || e.key === 'PageUp')) {
                    extendSelectionByPage(delta, false);
                    return;
                }
                const amount = Math.max(120, (main.clientHeight || 400) - 48);
                main.scrollBy(0, delta * amount);
                try {
                    rememberStickyFromPreviewScroll();
                } catch (eSt2) {}
            }
        }, { capture: true });
