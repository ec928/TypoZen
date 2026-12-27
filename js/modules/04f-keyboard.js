        // ---- The keyboard --------------------------------------------------------------
        //
        // What is typed goes to one thing at a time: the text, a box, a list or a dialog. It is given,
        // and given back, here and nowhere else (one-path-selftest). The caret is another matter:
        // placeCaret (05a-edit.js) and placeSelection (04d-selection.js) say where in the text it is.

        let _asked = 0;         // who has the keyboard was decided again: by a call here, or by the mouse
        let _pressed = 0;       // keys and clicks so far: what finishes late moves nothing if there has been another
        window.addEventListener('pointerdown', () => { _asked++; _pressed++; }, true);
        window.addEventListener('keydown', () => { _pressed++; }, true);

        /**
         * To the text: Source, or Preview's editor. Whoever calls places the caret, so nothing scrolls:
         * #editor is the whole document, and the browser would bring its top edge into view, line 1.
         */
        function keyboardToText() {
            _asked++;
            if (state.mode === 'source') sourceEditor.focus();
            else editor.focus({ preventScroll: true });
        }

        /**
         * To a box, a list or a button. True when it has it.
         *   select  what is in the box is selected, so that typing replaces it
         *   until   the window can take the keyboard as the box gets it (a menu closing, Alt let go):
         *           ask again, for about a fifth of a second, until it has it or this says to stop.
         *           A later call or a press of the mouse stops it too: the last to ask has the keyboard
         */
        function keyboardTo(el, opts) {
            if (!el) return false;
            const until = opts && opts.until, asked = ++_asked;
            const give = function () {
                el.focus({ preventScroll: true });
                if (opts && opts.select && el.select) el.select();
                return document.activeElement === el;
            };
            const given = give();
            if (until) {
                let tries = 0;
                const again = function () {
                    if (document.activeElement === el || ++tries > 6 || asked !== _asked || until()) return;
                    give();
                    setTimeout(again, 40);
                };
                requestAnimationFrame(again);
            }
            return given;
        }

        /** From a panel that is closing, now: a hidden box keeps the keyboard until the next frame. */
        function keyboardOff(panel) {
            const at = document.activeElement;
            if (at && panel && panel.contains(at)) at.blur();
        }

        /**
         * Source with the keyboard on nothing at all takes it: coming back from a web page or a
         * PDF, the page has the focus but the element that held it is hidden, and typing was lost.
         */
        function focusSourceIfNothing() {
            const at = document.activeElement;
            if (state.mode === 'source' && document.hasFocus() && (!at || at === document.body)) keyboardToText();
        }
        window.addEventListener('focus', () => setTimeout(focusSourceIfNothing, 0));

        function isTextUiInput(el) {
            if (!el || el === sourceEditor || (editor && editor.contains(el))) return false;
            if (el.tagName === 'TEXTAREA') return true;
            if (el.tagName !== 'INPUT') return false;
            const tp = String(el.type || 'text').toLowerCase();
            return tp === 'text' || tp === 'search' || tp === 'url' || tp === 'email' || tp === 'tel' || tp === 'password';
        }
        if (typeof window !== 'undefined') window.tzIsTextUiInput = isTextUiInput;
        if (typeof window !== 'undefined' && window.__tzLastUiInput == null) window.__tzLastUiInput = null;
        if (typeof document !== 'undefined' && !window.__tzUiInputTrackers) {
            window.__tzUiInputTrackers = true;
            const trackUiInput = function (e) {
                const t = e && e.target;
                if (!t) return;
                if (isTextUiInput(t)) {
                    window.__tzLastUiInput = t;
                } else if (e.type === 'mousedown' || e.type === 'pointerdown' || e.type === 'focusin'
                    || (editor && (t === editor || editor.contains(t)))
                    || t === sourceEditor
                    || isSourceNode(t)) {
                    window.__tzLastUiInput = null;
                }
            };
            document.addEventListener('focusin', trackUiInput, true);
            document.addEventListener('mousedown', trackUiInput, true);
            document.addEventListener('pointerdown', trackUiInput, true);
            document.addEventListener('mouseup', trackUiInput, true);
            document.addEventListener('keyup', trackUiInput, true);
            document.addEventListener('select', trackUiInput, true);
        }

        function pageFocusBelongsElsewhere() {
            const a = document.activeElement;
            if (!a || a === document.body || a === document.documentElement) return false;
            if (editor && (a === editor || editor.contains(a))) return false;
            if (isSourceNode(a)) return false;
            return true;
        }

        /**
         * Put the keyboard back in the editor, on the selection the menu (or a blur) took.
         * A control that already has focus — Find, the sidebar, Help — keeps it.
         * A caret the user has already placed again is left where they put it, unless the command needs
         * the range there was (needRange).
         */
        function restoreEditorFocusAfterChrome(opts) {
            if (pageFocusBelongsElsewhere()) return false;
            if (state.mode === 'source') { keyboardToText(); return true; }      // it keeps its own selection
            const s = currentSelection(), lost = caretIsLost(), bare = window.getSelection().isCollapsed;
            if (editor.isContentEditable && !editor.contains(document.activeElement)) keyboardToText();
            if (!s) { startCaret(); return false; }
            if (lost || (bare && !isCaret(s) && opts && opts.needRange)) placeSelection(s.a, s.f);
            return true;
        }
        window.restoreEditorFocusAfterChrome = restoreEditorFocusAfterChrome;

        /**
         * A panel closed (Help, Find, Go to Page, Add Link): the keyboard goes back to the text,
         * and the caret to where it was. Focusing the editor alone put the caret at the top of
         * what is mounted, so in a long document the next letter went hundreds of lines away, or
         * nowhere (0.33.6). A hidden field keeps the keyboard until the next frame: blur it first.
         * The view does not move: a caret scrolled out of reach stays remembered, and the next
         * key goes to it (onKeyAfterCaretScrolledAway).
         */
        function returnFocusToText(panel) {
            keyboardOff(panel);
            if (pageFocusBelongsElsewhere()) return;
            if (state.mode === 'source') { keyboardToText(); return; }
            if (!editor.isContentEditable) return;              // Reader has no caret to go back to
            const s = currentSelection(), top = mainContainer.scrollTop, left = editor.scrollLeft;
            keyboardToText();
            if (s) drawSelection(s.a, s.f);
            updateActiveBlock();
            if (mainContainer.scrollTop !== top) mainContainer.scrollTop = top;
            if (editor.scrollLeft !== left) editor.scrollLeft = left;
        }
