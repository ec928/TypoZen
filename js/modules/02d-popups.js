// TypoZen module: 02d-popups.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// The small panels beside the text: for a selected word, a link, and the Add Link dialog.

        let _selPopWord = '';
        /** Words looked up on the way here, so following a synonym can be walked back. */
        let _lookupTrail = [];

        function hideSelPop() {
            const el = document.getElementById('selPop');
            if (el) { 
                el.hidden = true; 
                const b = document.getElementById('selPopBody'); 
                if (b) b.hidden = true; 
                const lookupBtn = document.getElementById('selPopLookup');
                if (lookupBtn) lookupBtn.classList.remove('active');
            }
        }

        // --- Link chip -------------------------------------------------------------
        //
        // Clicking a link in Preview must still put the caret where it was clicked: the
        // text of a link has to stay editable. So the click cannot follow the link, and
        // for a long time that meant it did nothing at all and the only way through was
        // Ctrl+click -- a chord with no affordance anywhere on screen.
        //
        // The chip is the answer the app already had a shape for. Same surface as the
        // selection popover, anchored to the link, naming where it goes and offering the
        // one action. Nothing to know in advance.
        let _linkPopHref = '';
        let _linkPopAnchor = null;
        let _linkPopExternal = false;
        let _linkPopQuiet = null;
        let _linkHoverTimer = null;

        function cancelHideLinkPop() {
            if (_linkHoverTimer) { clearTimeout(_linkHoverTimer); _linkHoverTimer = null; }
        }
        function scheduleHideLinkPop() {
            cancelHideLinkPop();
            _linkHoverTimer = setTimeout(hideLinkPop, 260);
        }

        function hideLinkPop() {
            const el = document.getElementById('linkPop');
            if (el) el.hidden = true;
            _linkPopHref = '';
            _linkPopAnchor = null;
        }

        function showLinkPop(a) {
            const pop = document.getElementById('linkPop');
            if (!pop || !a) return;
            const href = a.getAttribute('data-book-href') || a.getAttribute('href') || '';
            if (!href) return;
            _linkPopHref = href;
            _linkPopAnchor = a;
            _linkPopExternal = /^(https?:|mailto:)/i.test(href);
            const isAnchor = href.charAt(0) === '#';

            // Show in Folder only means something for a file on disk -- not for a web
            // address, and not for a heading in this document.
            const rev = document.getElementById('linkPopReveal');
            if (rev) rev.hidden = _linkPopExternal || isAnchor;
            const openBtn = document.getElementById('linkPopOpen');
            if (openBtn) openBtn.lastChild.textContent = _linkPopExternal ? ' Open in Browser'
                                                       : isAnchor ? ' Go to Heading' : ' Open Link';

            try { hideSelPop(); } catch (e) {}
            pop.hidden = false;

            const r = a.getBoundingClientRect();
            
            let hz = 1;
            if (typeof getComputedStyle !== 'undefined') {
                hz = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--host-zoom')) || 1;
            }

            const w = (pop.offsetWidth || 260) / hz, h = (pop.offsetHeight || 36) / hz;
            let x = r.left + r.width / 2 - w / 2;
            let y = r.bottom + 8;                       // below, so it never covers the link
            if (y + h > window.innerHeight - 4) y = Math.max(4, r.top - h - 8);
            x = Math.max(6, Math.min(x, window.innerWidth - w - 6));
            pop.style.left = Math.round(x * hz) + 'px';
            pop.style.top = Math.round(y * hz) + 'px';
        }

        function followLinkTarget(href) {
            if (!href) return;
            if (/^(https?:|mailto:)/i.test(href)) postMsg('open_external:' + encodeURIComponent(href));
            else postMsg('open_doc:' + encodeURIComponent(href));
        }

        (function wireLinkPop() {
            const pop = document.getElementById('linkPop');
            if (!pop || pop.__tzWired) return;
            pop.__tzWired = true;
            // Same reason as the selection popover: taking focus would move the caret the
            // reader just placed.
            pop.addEventListener('mousedown', function (e) { e.preventDefault(); });
            const open = document.getElementById('linkPopOpen');
            if (open) open.addEventListener('click', function () {
                const href = _linkPopHref;
                hideLinkPop();
                if (href && href.charAt(0) === '#') {
                    try { goToHeadingAnchor(href); } catch (eA) {}
                    return;
                }
                followLinkTarget(href);
            });
            // Esc, and typing: it covers the line below the link, and a click meant for that
            // line landed on it (0.33.6).
            document.addEventListener('keydown', function (e) {
                if (/^(Control|Shift|Alt|Meta)$/.test(e.key)) return;
                _linkPopQuiet = _linkPopAnchor;
                hideLinkPop();
            }, true);
            // Anything that moves the document out from under it closes it.
            try {
                if (mainContainer) mainContainer.addEventListener('scroll', hideLinkPop, { passive: true });
                if (editor) editor.addEventListener('scroll', hideLinkPop, { passive: true });
            } catch (eS) {}

            const reveal = document.getElementById('linkPopReveal');
            if (reveal) reveal.addEventListener('click', function () {
                const href = _linkPopHref;
                hideLinkPop();
                if (href && !/^(https?:|mailto:)/i.test(href)) postMsg('reveal_doc:' + encodeURIComponent(href));
            });

            const editBtn = document.getElementById('linkPopEdit');
            if (editBtn) editBtn.addEventListener('click', function () {
                const a = _linkPopAnchor;
                hideLinkPop();
                if (a) openLinkModal(a);
            });

            // Hovering the chip keeps it up: the reader has to be able to travel from the
            // link to the button without it vanishing on the way.
            pop.addEventListener('mouseenter', cancelHideLinkPop);
            pop.addEventListener('mouseleave', scheduleHideLinkPop);
        })();

        // Hover shows the chip; moving away hides it. No click needed to discover that a
        // link can be acted on, and no click spent getting to the action.
        (function wireLinkHover() {
            if (!editor) return;
            // On a move of the mouse, not mouseover: that fires too when the text is redrawn or
            // scrolled under a mouse that is still, and the chip came up over the line below.
            editor.addEventListener('mousemove', function (e) {
                const a = e.target && e.target.closest ? e.target.closest('a') : null;
                if (!a) { _linkPopQuiet = null; return; }
                if (a === _linkPopQuiet) return;                       // put away with a key: until the mouse leaves
                if (a === _linkPopAnchor) { cancelHideLinkPop(); return; }
                if (DocumentModel.kind === 'epub') return;
                const href = a.getAttribute('href') || '';
                if (!href) return;
                // Chromium adds its own tooltip for a link in an editable region, saying
                // the same thing a second later. An empty title takes it away.
                try { if (!a.hasAttribute('title')) a.setAttribute('title', ''); } catch (eT) {}
                cancelHideLinkPop();
                showLinkPop(a);
            });
            editor.addEventListener('mouseout', function (e) {
                const a = e.target && e.target.closest ? e.target.closest('a') : null;
                if (a) scheduleHideLinkPop();
            });
        })();

        // --- Link dialog ------------------------------------------------------------
        let _linkEditAnchor = null;

        function closeLinkModal() {
            const m = document.getElementById('linkModal');
            if (!m) return;
            m.hidden = true;
            m.classList.remove('open');
            _linkEditAnchor = null;
            // Back to the view in use: in Source this focused the hidden Preview editor, and
            // what was typed after Add Link went nowhere.
            try {
                returnFocusToText(m);
            } catch (e) {}
        }

        /** anchor = the link being edited, or null to make a new one from the selection. */
        function openLinkModal(anchor) {
            const m = document.getElementById('linkModal');
            if (!m) return;
            _linkEditAnchor = anchor || null;
            const title = document.getElementById('linkModalTitle');
            const tIn = document.getElementById('linkModalText');
            const hIn = document.getElementById('linkModalHref');
            if (title) title.textContent = anchor ? 'Edit link' : 'Add link';
            if (tIn) tIn.value = anchor ? (anchor.textContent || '') : (currentSelectionText() || '');
            if (hIn) hIn.value = anchor ? (anchor.getAttribute('href') || '') : '';
            hideLinkPop();
            try { hideSelPop(); } catch (e) {}
            m.hidden = false;
            m.classList.add('open');
            // The half most likely to need typing gets the caret: a new link already has
            // its text from the selection, an edit usually needs neither or both.
            try { (anchor ? hIn : (tIn.value ? hIn : tIn)).focus(); } catch (e2) {}
        }

        (function wireLinkModal() {
            const m = document.getElementById('linkModal');
            if (!m || m.__tzWired) return;
            m.__tzWired = true;
            const ok = document.getElementById('linkModalOk');
            const close = document.getElementById('linkModalClose');
            const cancel = document.getElementById('linkModalCancel');
            const commit = function () {
                const t = (document.getElementById('linkModalText') || {}).value || '';
                const u = (document.getElementById('linkModalHref') || {}).value || '';
                if (!u.trim()) { closeLinkModal(); return; }
                const anchor = _linkEditAnchor;
                closeLinkModal();
                try {
                    if (anchor) applyLinkEdit(anchor, t === (anchor.textContent || '') ? null : (t.trim() || u.trim()), u.trim());
                    else applyLinkAdd(t.trim() || u.trim(), u.trim());
                } catch (e) {}
            };
            if (ok) ok.addEventListener('click', commit);
            if (close) close.addEventListener('click', closeLinkModal);
            if (cancel) cancel.addEventListener('click', closeLinkModal);
            m.addEventListener('click', function (e) { if (e.target === m) closeLinkModal(); });
            m.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLinkModal(); }
                else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commit(); }
            });
        })();

        /** True while the popover is showing an answer, which must outlive its selection. */
        function selPopHoldsResult() {
            const pop = document.getElementById('selPop');
            const body = document.getElementById('selPopBody');
            return !!(pop && !pop.hidden && body && !body.hidden && body.childNodes.length);
        }

        /** The single word under a selection, if that is what it is. */
        function selectedWord(text) {
            const t = String(text || '').trim();
            if (!t || t.length > 40) return '';
            // Letters, apostrophes and hyphens: "well-being" and "don't" are words.
            return /^[\p{L}][\p{L}'’-]*$/u.test(t) ? t.replace(/[’']s$/u, '') : '';
        }

        /** How often the selected word appears in this document -- always available. */
        function occurrenceCount(word) {
            if (!word) return 0;
            let n = 0;
            // A PDF's words are its text, not the (empty) document behind it.
            const pdfText = (window.tzPdfActive && typeof window.tzPdfFindSurface === 'function')
                ? window.tzPdfFindSurface().haystack : null;
            try {
                // A function replacement, deliberately, where the idiomatic escape would be
                // the string '\\$&'. Every tool that inlines this engine into an HTML fixture
                // does it with String.replace, and a literal $& in the *source* is read there
                // as "the matched text" -- which spliced the whole engine bundle into the
                // middle of itself. The fixture came out corrupt and the only symptom was a
                // sanity check failing in a different file.
                const re = new RegExp('\\b' + word.replace(/[.*+?^${}()|[\]\\]/g,
                    function (ch) { return '\\' + ch; }) + '\\b', 'giu');
                if (pdfText != null) { const m = pdfText.match(re); return m ? m.length : 0; }
                const blocks = DocumentModel.blocks;
                for (let i = 0; i < blocks.length; i++) {
                    const m = String(blocks[i].raw || '').match(re);
                    if (m) n += m.length;
                }
            } catch (e) { return 0; }
            return n;
        }

        /**
         * The selected text, wherever the selection happens to live.
         *
         * Source is a <textarea>, and a textarea's selection is not a DOM Selection --
         * window.getSelection() reports collapsed there. That is the whole reason the
         * popover never appeared in Source: showSelPop asked the DOM and the DOM said
         * nothing was selected. Nobody decided Source should not offer Look up; it fell
         * out of an implementation detail.
         */
        function currentSelectionText() {
            if (state.mode === 'source' && sourceEditor) {
                const a = sourceEditor.selectionStart, b = sourceEditor.selectionEnd;
                if (a == null || b == null || b <= a) return '';
                return String(sourceEditor.value || '').slice(a, b);
            }
            const sel = window.getSelection();
            return (sel && !sel.isCollapsed) ? sel.toString() : '';
        }

        /** What is selected, to search for: Ctrl+F and the Search tab start with it. */
        function selectionAsQuery() { return currentSelectionText().trim().slice(0, 200); }

        /**
         * Raise the popover.
         *
         * `anchor` is where to put it, and it is optional only because a DOM selection
         * carries its own rectangle. A textarea selection does not: working one out means
         * mirroring the textarea in a hidden div to measure the caret, which is a lot of
         * machinery for a tooltip. The pointer is where the reader just finished dragging
         * and is close enough to the words in question, so Source passes the mouse
         * position and Preview keeps using the selection's own box.
         */
        function showSelPop(anchor) {
            if (window._tzSuppressSelPop) { hideSelPop(); return; }
            const pop = document.getElementById('selPop');
            if (!pop) return;

            if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA' && document.activeElement.id !== 'sourceEditor')) {
                hideSelPop(); return;
            }

            if (anchor && anchor.target && anchor.target.closest) {
                if (anchor.target.closest('#sidebar') || anchor.target.closest('.title-bar') || anchor.target.closest('#findBar')) {
                    hideSelPop(); return;
                }
            }

            // Annotating a PDF: a selection is the highlight tool's, not the popup's.
            if (window.tzPdfEditing) { hideSelPop(); return; }
            const inSource = state.mode === 'source';
            let rect = anchor || null;
            let text = '';

            if (inSource) {
                text = currentSelectionText();
                if (!text.trim() || !rect) { hideSelPop(); return; }
            } else {
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed || !sel.rangeCount) { hideSelPop(); return; }
                const r = sel.getRangeAt(0);
                const host = r.startContainer.nodeType === 1
                    ? r.startContainer : r.startContainer.parentElement;
                // The document, or a PDF's text layer (10-pdf.js), which is where a PDF's
                // words can be selected.
                const onPdf = !!(window.tzPdfActive && host && host.closest && host.closest('#pdfView .textLayer, #pdfView .tzOcrLayer'));
                if (!host || !editor || !(editor.contains(host) || onPdf)) { hideSelPop(); return; }
                rect = r.getBoundingClientRect();
                if (!rect || (!rect.width && !rect.height)) { hideSelPop(); return; }
                text = r.toString();
            }

            // Highlight is a block anchor, and Source has no blocks. Hidden rather than
            // shown-and-inert, the same courtesy the format controls get on a book.
            const markBtn = document.getElementById('selPopMark');
            if (markBtn) markBtn.hidden = inSource;

            _selPopWord = selectedWord(text);
            _lookupTrail = [];      // a new selection is a new walk, not a continuation

            const body = document.getElementById('selPopBody');
            if (body) { body.hidden = true; body.innerHTML = ''; }
            pop.hidden = false;

            // Offered, not fired.
            //
            // This looked the word up on selection for a while, on the reasoning that
            // selecting a word is the whole gesture. It is not: a word is selected to copy
            // it at least as often as to ask about it, and an unasked-for definition then
            // sits over the text being worked with. So the button appears -- only for a
            // single word, because a paragraph has no definition -- and the answer waits to
            // be asked for.
            const lookup = document.getElementById('selPopLookup');
            if (lookup) lookup.hidden = !_selPopWord;
            try { fillSpellSuggestions(_selPopWord); } catch (eSp) {}
            
            // Hide any group that has all its buttons hidden
            const groups = pop.querySelectorAll('.selpop-group');
            groups.forEach(group => {
                const buttons = Array.from(group.querySelectorAll('.selpop-btn'));
                group.hidden = buttons.every(btn => btn.hidden || btn.style.display === 'none');
            });

            // Above the selection when there is room for it and a Look Up answer, else below.
            let hz = 1;
            if (typeof getComputedStyle !== 'undefined') {
                hz = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--host-zoom')) || 1;
            }

            const w = (pop.offsetWidth || 240) / hz;
            const h = (pop.offsetHeight || 40) / hz;
            
            // Center the middle group under the pointer/anchor by offsetting the left group width
            const leftGroup = document.getElementById('selPopGroupLeft');
            const leftW = (leftGroup && !leftGroup.hidden) ? (leftGroup.offsetWidth / hz) : 0;
            let x = rect.left + rect.width / 2 - leftW - (w / 3) / 2; // Rough center of middle group
            
            // Above the selection, where it covers text already read, as selection bars
            // usually sit; below only where the room above could not take the bar and a Look
            // Up answer growing up from it (the body is up to 240px; 200 is enough to read
            // one). It was above only in the window's lower half, so in the upper half --
            // where most reading happens -- it covered the next lines (2026-12-06).
            const isAbove = (rect.top - 8 >= h + 200);
            
            // Clamp X to window boundaries
            x = Math.max(6, Math.min(x, window.innerWidth - w - 6));
            pop.style.left = Math.round(x * hz) + 'px';
            
            if (isAbove) {
                // Place above the text, grow upwards
                pop.classList.add('pop-above');
                let b = window.innerHeight - rect.top + 8;
                b = Math.max(4, Math.min(b, window.innerHeight - h - 4));
                pop.style.top = '';
                pop.style.bottom = Math.round(b * hz) + 'px';
            } else {
                // Place below the text, grow downwards
                pop.classList.remove('pop-above');
                let y = rect.bottom + 8;
                y = Math.max(4, Math.min(y, window.innerHeight - h - 4));
                pop.style.bottom = '';
                pop.style.top = Math.round(y * hz) + 'px';
            }
        }

        /** Senses (and synonym groups) shown before "more". */
        const SELPOP_SENSES = 3;

        /** "+ 4 more meanings" after `after`; reveal() fills them in and the link goes. */
        function addSelPopMore(body, after, hiddenCount, noun, reveal) {
            if (hiddenCount <= 0) return;
            const more = document.createElement('button');
            more.type = 'button';
            more.className = 'selpop-more';
            more.textContent = '+ ' + hiddenCount + ' more ' + noun + (hiddenCount === 1 ? '' : 's');
            more.addEventListener('click', function () {
                reveal();
                more.remove();
                showSelPopKeepPosition();
            });
            after.insertAdjacentElement('afterend', more);
        }

        /** Render whatever the host found, or say plainly that there is nothing to look in. */
        function showDefinition(word, definition, installed, synonyms, answeredAs, pronunciation) {
            const body = document.getElementById('selPopBody');
            if (!body) return;
            body.innerHTML = '';

            const head = document.createElement('div');
            head.className = 'selpop-word';
            if (_lookupTrail.length) {
                // Following synonyms is a walk, and a walk needs a way back. Only shown
                // once there is somewhere to go, so it is not a permanently dead control.
                const back = document.createElement('button');
                back.type = 'button';
                back.className = 'selpop-back';
                back.textContent = '‹';
                back.title = 'Back to ' + _lookupTrail[_lookupTrail.length - 1];
                back.setAttribute('data-back', '1');
                head.appendChild(back);
            }
            head.appendChild(document.createTextNode(word));
            if (answeredAs && definition) {
                // The dictionary had no entry for the word itself and answered for a
                // shorter form ("compositing" -> "composite") or an irregular form's base
                // ("ran" -> "run"). Said, so a nearby word's meaning is not read as this one's.
                const via = document.createElement('span');
                via.className = 'selpop-via';
                via.textContent = ' → ' + answeredAs;
                via.title = 'No entry for "' + word + '"; showing "' + answeredAs + '"';
                head.appendChild(via);
            }
            // After the "-> run" note rather than between it and the word, which split
            // "ran" from what it is a form of.
            if (word) {
                // Say it, with the voice and speed from File > Configure Voice. The word
                // as selected ("ran"), not the entry it was answered from ("run"). Works
                // with any dictionary, and for words none of them can transcribe.
                const speak = document.createElement('button');
                speak.type = 'button';
                speak.className = 'selpop-speak';
                // A speaker, the dictionary convention for "hear this word"; a media play
                // triangle read as "play something". Inline SVG like the read-aloud icon.
                speak.innerHTML = '<svg class="tts-icon" viewBox="0 0 16 16" aria-hidden="true">' +
                    '<path d="M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z" fill="currentColor"/>' +
                    '<path d="M10.3 6a2.8 2.8 0 0 1 0 4M12.2 4.2a5.4 5.4 0 0 1 0 7.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>' +
                    '</svg>';
                speak.title = 'Pronounce "' + word + '"';
                speak.setAttribute('aria-label', 'Pronounce ' + word);
                speak.addEventListener('click', function () {
                    try { startReading(word); } catch (e) {}
                });
                head.appendChild(speak);
            }
            if (pronunciation && definition) {
                // IPA, from dictionaries that have it (Wiktionary does; WordNet does not).
                // Its own line under the word rather than beside it: "UK /…/ · US /…/" beside
                // a long word would wrap mid-transcription.
                const say = document.createElement('div');
                say.className = 'selpop-say';
                say.textContent = pronunciation;
                head.appendChild(say);
            }
            body.appendChild(head);

            /* Definition, then synonyms, then where else the word appears. One answer, in
               the order the question is usually asked.

               This used to be two buttons and a setting to fold them together. Selecting a
               word is the whole gesture: pressing something afterwards to find out what it
               means is a step too many for something done mid-sentence, and a reader who
               wants the definition almost always wants the near-words too. */

            if (definition) {
                // The bundled dictionary separates senses with " | ", most common first,
                // and carries all of them: the popover sits beside a sentence, so it shows
                // three and keeps the rest one click away. A dictionary of someone's own
                // without the separator is one sense and shows whole, as it always did.
                //
                // One numbered line per sense. Joined into a paragraph with "; " they could
                // not be told apart -- a gloss has semicolons of its own -- and "more" turned
                // that into a wall of text.
                const senses = String(definition).split(' | ');
                if (senses.length === 1) {
                    const d = document.createElement('div');
                    d.className = 'selpop-def';
                    d.textContent = senses[0];
                    body.appendChild(d);
                } else {
                    const d = document.createElement('ol');
                    d.className = 'selpop-def selpop-senses';
                    const addSense = function (s) {
                        const li = document.createElement('li');
                        li.textContent = s;
                        d.appendChild(li);
                    };
                    senses.slice(0, SELPOP_SENSES).forEach(addSense);
                    body.appendChild(d);
                    addSelPopMore(body, d, senses.length - SELPOP_SENSES, 'meaning', function () {
                        senses.slice(SELPOP_SENSES).forEach(addSense);
                    });
                }
            } else {
                const h = document.createElement('div');
                h.className = 'selpop-hint';
                if (installed) {
                    h.textContent = 'Not in the installed dictionary.';
                } else {
                    // A setup state, not an error, so it says what to do rather than what
                    // went wrong -- and names the script, because "supply a dictionary
                    // file" is not an instruction anyone can act on without one.
                    h.innerHTML = 'No dictionary found. TypoZen ships one as ' +
                        '<code>dictionary.tsv</code> beside the executable, so this ' +
                        'usually means the file was moved or deleted. Rebuild it with ' +
                        '<code>tools\\Make-Dictionary.ps1</code> against a WordNet download.';
                }
                body.appendChild(h);
            }

            if (synonyms) {
                const label = document.createElement('div');
                label.className = 'selpop-label';
                label.textContent = 'Synonyms';
                body.appendChild(label);

                // One element per word, not one blob of text: a synonym you cannot look up
                // is a dead end, and following one is the whole point of a thesaurus.
                // Senses are separated by "; " and words within a sense by ", ".
                // One line per sense, for the same reason as the definitions: run together
                // with " · " a dozen groups were one undivided block.
                const sy = document.createElement('ul');
                sy.className = 'selpop-def selpop-syn';
                const groups = String(synonyms).split(';');
                const addGroup = function (sense) {
                    const li = document.createElement('li');
                    sense.split(',').forEach(function (w) {
                        const t = w.trim();
                        if (!t) return;
                        if (li.childNodes.length) li.appendChild(document.createTextNode(', '));
                        const b = document.createElement('button');
                        b.type = 'button';
                        b.className = 'selpop-synlink';
                        b.textContent = t;
                        b.setAttribute('data-word', t);
                        b.title = 'Look up ' + t;
                        li.appendChild(b);
                    });
                    if (li.childNodes.length) sy.appendChild(li);
                };
                groups.slice(0, SELPOP_SENSES).forEach(addGroup);
                body.appendChild(sy);
                addSelPopMore(body, sy, groups.length - SELPOP_SENSES, 'sense', function () {
                    groups.slice(SELPOP_SENSES).forEach(addGroup);
                });
            } else if (installed) {
                // Only worth saying when there is a thesaurus to have looked in. With
                // nothing installed the dictionary hint above has already said so, and
                // repeating it under every word would be noise.
                const h = document.createElement('div');
                h.className = 'selpop-hint';
                h.textContent = 'No synonyms for this word.';
                body.appendChild(h);
            }

            // Always useful, dictionary or not: where else this word is in what you are
            // reading. In a novel that is often the question actually being asked.
            const n = occurrenceCount(word);
            if (n > 0) {
                const o = document.createElement('div');
                o.className = 'selpop-occ';
                o.textContent = n === 1
                    ? 'Appears once in this document.'
                    : 'Appears ' + n.toLocaleString() + ' times in this document.';
                body.appendChild(o);
            }

            body.hidden = false;
            const lookupBtn = document.getElementById('selPopLookup');
            if (lookupBtn) lookupBtn.classList.add('active');
            
            showSelPopKeepPosition();
        }

        /** Re-clamp after the body grows, without moving it away from the selection. */
        function showSelPopKeepPosition() {
            const pop = document.getElementById('selPop');
            if (!pop || pop.hidden) return;
            
            let hz = 1;
            if (typeof getComputedStyle !== 'undefined') {
                hz = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--host-zoom')) || 1;
            }
            const h = (pop.offsetHeight || 40) / hz;
            
            if (pop.style.bottom) {
                let b = parseFloat(pop.style.bottom) / hz || 0;
                if (window.innerHeight - b - h < 6) {
                    b = Math.max(4, window.innerHeight - h - 6);
                    pop.style.bottom = Math.round(b * hz) + 'px';
                }
            } else {
                let y = parseFloat(pop.style.top) / hz || 0;
                if (y + h > window.innerHeight - 6) {
                    y = Math.max(4, window.innerHeight - h - 6);
                    pop.style.top = Math.round(y * hz) + 'px';
                }
            }
        }

        function wireSelPop() {
            const pop = document.getElementById('selPop');
            if (!pop || pop.__tzWired) return;
            pop.__tzWired = true;
            
            // Anything that moves the document out from under it closes it.
            try {
                window.addEventListener('scroll', function(e) {
                    if (e.target && e.target.closest && e.target.closest('#selPop')) return;
                    // The sidebar scrolling moves nothing under it. Its Outline glides to the
                    // heading the selection is under, a scroll event every frame, and on a long
                    // document the bar was closed 1 ms after it opened, every time the Outline
                    // had to move (2026-12-06).
                    if (e.target && e.target.closest && e.target.closest('#sidebar')) return;
                    hideSelPop();
                    tablePopMoved();
                }, { passive: true, capture: true });
                
                // When the dictionary is conceptually "in focus", hijack document scrolling 
                // (mouse wheel and keyboard arrows) and route it into the dictionary body.
                window.addEventListener('wheel', function(e) {
                    const body = document.getElementById('selPopBody');
                    if (!pop.hidden && body && !body.hidden) {
                        if (e.target && e.target.closest && e.target.closest('#selPopBody')) return;
                        body.scrollTop += e.deltaY;
                        e.preventDefault();
                        e.stopImmediatePropagation();
                    }
                }, { passive: false, capture: true });
                
                window.addEventListener('keydown', function(e) {
                    const body = document.getElementById('selPopBody');
                    if (!pop.hidden && body && !body.hidden) {
                        if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(e.key)) {
                            let amt = (e.key === 'PageDown' || e.key === 'PageUp') ? body.clientHeight * 0.8 : 40;
                            if (e.key === 'ArrowUp' || e.key === 'PageUp') amt = -amt;
                            body.scrollTop += amt;
                            e.preventDefault();
                            e.stopImmediatePropagation();
                        }
                    }
                }, { capture: true });
            } catch (eS) {}

            // mousedown/preventDefault throughout: the popover taking focus would collapse
            // the selection its buttons are about, which is the same trap the Marks pane
            // button fell into.
            pop.addEventListener('mousedown', function (e) { e.preventDefault(); });

            const mark = document.getElementById('selPopMark');
            if (mark) mark.addEventListener('click', function () {
                let made = false;
                try { made = !!annotateSelection(); } catch (e) {}
                hideSelPop();
                // Show the reader where the highlight went. A highlight is a faint wash
                // on text you are already looking at, so on its own the button gave no
                // evidence it had done anything -- and the list it joined was behind a
                // collapsed sidebar and an unselected tab. Same move Find in document
                // makes below, and through the same command the menu and Ctrl+Shift+P
                // use, so there is one implementation of "open the Marks pane".
                //
                // Only when a highlight was actually made: annotateSelection() returns
                // false when there is no range to mark, and opening a pane to show a
                // thing that does not exist is worse than doing nothing.
                if (made) {
                    try { handleCommand('show_marks'); } catch (e2) {}
                }
            });
            const searchWebBtn = document.getElementById('selPopSearchWeb');
            if (searchWebBtn) {
                searchWebBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
                searchWebBtn.addEventListener('click', function () {
                    const q = currentSelectionText().trim();
                    hideSelPop();
                    if (!q) return;
                    try { postMsg('cmd:search_web:' + q); } catch (e) {}
                });
            }

            const lookupBtn = document.getElementById('selPopLookup');
            if (lookupBtn) lookupBtn.addEventListener('click', function () {
                if (!_selPopWord) return;
                const body = document.getElementById('selPopBody');
                if (body && !body.hidden) {
                    body.hidden = true;
                    lookupBtn.classList.remove('active');
                    showSelPopKeepPosition();
                    return;
                }
                try { postMsg('define:' + _selPopWord); } catch (e) {}
            });

            const find = document.getElementById('selPopFind');
            if (find) find.addEventListener('click', function () {
                // Not window.getSelection(): in Source the selection lives on the
                // textarea and the DOM reports nothing.
                const q = currentSelectionText().trim();
                hideSelPop();
                if (!q) return;
                try {
                    openSidebarOn('search');
                    const input = document.getElementById('sidebarSearchInput');
                    if (input) {
                        input.value = q;
                        input.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                } catch (e) {}
            });
            // Following a synonym, and walking back out again. Delegated to the body
            // because it is rebuilt on every lookup, and mousedown-prevented for the same
            // reason the buttons above are: taking focus would collapse the selection the
            // popover is anchored to and close it mid-walk.
            const body = document.getElementById('selPopBody');
            if (body && !body.__tzWired) {
                body.__tzWired = true;
                body.addEventListener('mousedown', function (e) { e.preventDefault(); });
                body.addEventListener('click', function (e) {
                    const t = e.target;
                    if (!t || !t.getAttribute) return;
                    if (t.getAttribute('data-back')) {
                        const prev = _lookupTrail.pop();
                        if (!prev) return;
                        _selPopWord = prev;
                        try { postMsg('define:' + prev); } catch (err) {}
                        return;
                    }
                    const w = t.getAttribute('data-word');
                    if (!w) return;
                    if (_selPopWord && _selPopWord !== w) _lookupTrail.push(_selPopWord);
                    _selPopWord = w;
                    try { postMsg('define:' + w); } catch (err) {}
                });
            }

            document.addEventListener('keydown', function (e) {
                if (e.key === 'Escape' && !pop.hidden) hideSelPop();
            }, true);
            document.addEventListener('mousedown', function (e) {
                if (pop.hidden) return;
                if (e.target && e.target.closest && e.target.closest('#selPop')) return;
                hideSelPop();
            }, true);
        }

        /* ---- Spelling (the Windows checker via the host) ------------------------
           dictionary.tsv is definitions, not a spell list. The host's checker decides; the
           page asks about the text on screen and draws the answers -- Preview here, Source
           in 01a-source.js, both through spellCheckTexts().

           Answers are remembered per word, and put together per paragraph (Preview) or
           line (Source), keyed by the text itself: scrolling back, switching tabs or
           modes costs a repaint, and a pause in typing sends at most the words it added.

           Suggestions are not part of a check. The host works them out for one word when
           the reader selects it (spell_suggest:): doing it for every misspelling on screen
           took seconds on a page of unknown words, on the window's own thread.

           The host is asked about WORDS, not paragraphs. Its checker costs about 4-5 ms a
           character whatever shape the text is in (measured 2026-09-29: 500 characters
           2.6 s, 3,000 12 s, 7,500 35 s; cutting a paragraph into pieces saved nothing),
           so the only saving is sending less text. A paragraph's unique words were a
           third of its length, and a word seen once is never sent again -- so an edit
           asks about the word typed, not the paragraph around it, and the second page of a
           document mostly answers from memory. */
