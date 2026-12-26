# For agents working on TypoZen

Read this before inventing scope, filing “bugs”, or rewriting keyboard behaviour.
Product truth lives here and in the README; `docs/archive/` is history.

## What TypoZen is

- **Windows prose editor + reader**: WPF shell + WebView2; Markdown/text in Preview/Source; epubs and Word (`.docx`, via `DocxReader.cs`) in Reader; PDFs on their own WebView via PDF.js (`js/modules/10-pdf.js`, the same template, DocKind.Pdf; that view is disposed after five opens — `docs/pdf-memory.md`; text read-only, but annotations and form entries are saved into a PDF -- unsaved state is `DocTab.PdfEdited`, not `IsDirty`, which the read-only rules force false; see docs/archive/pdf-and-audit-plan.md Phase 4; the native WebView is used only to print the original); images/media as native read-only tabs.
- **Not a code editor.** A developer/code surface was attempted and **parked** (file corruption via contenteditable). See `docs/developer-editor-analysis.md`. Do not revive code-kind / fence-as-document editing unless the user explicitly reopens that work.
- **Not ZenSeek.** CLI hooks (`--reader`, `--search`, …) exist for ZenSeek; do not merge the two apps.
- **Native Reader:** HTML, images, media — second WebView. HTML Mode: **Source** = edit markup; **Reader** = read-only real page; **Preview locked** (Preview is Markdown editor mode, not HTML). CSS/XML/XAML → editor Source. See `docs/archive/native-reader-plan.md`.
- **PDF reader:** a third WebView, created on the first PDF open, disposed after five opens. The editor WebView stays up. Hiding the PDF view does not release its renderer. See `docs/pdf-memory.md`.

## Where truth lives

| Document | Use |
|----------|-----|
| `README.md` | User-facing product behaviour (current) |
| `docs/for-agents.md` | This file — constraints, keyboard matrix, non-goals |
| `docs/architecture.md` | How it is built, the design principles, the one path for each job, and where files live |
| `docs/backlog.md` | What is still to do. The code health plan is first |
| `docs/known-issues.md` | Product limits + fixed/mitigated notes (not a dump of suite noise) |
| `docs/pdf-memory.md` | PDF GPU-private growth, and the five-open renderer dispose that bounds it (installed 2026-11-18 as 0.20.23; published in 0.20.24) |
| `docs/testing-strategy.md` | 3-tier test structure (Fast Core, Attack/Gate, Scoped App/MSIX) |
| `docs/developer-editor-analysis.md` | Parked code-editor attempt |
| `docs/releasing.md` | Build, package, release, Store. Read section 5 before touching install identity |
| `docs/store-listing.md` | Store listing copy and the certification answers, with field limits |
| `docs/narrator-cues.md` | Bracket tags, speech-tag cues, and what the Qwen and Breeze narrators are told |
| `docs/archive/fonts-ab.md` | Measured: loading only the active theme's fonts does not cut startup |
| `docs/archive/scripts-ab.md` | Measured: concatenating the modules into one runtime script does not either |
| `docs/archive/` | Dated snapshots. Every health review lives here now -- none of them describes the current tree |
| `docs/archive/` | Historical plans and decision records — not current contracts |

If README and code disagree, fix one of them; do not paper over with a third story.

**Releasing, packaging and the Store:** [releasing.md](releasing.md). Build order, what
the build stages and why that list has been wrong twice, the two test tiers and how
app-tier suites have lied, MSIX and Store submission, and the install-identity rules —
read section 5 before touching the single-instance mutex, the open pipe or the profile
folder. Account-specific operational detail is in `docs/internal/`, which is not in git
because this repository is public.

## Reuse first

One job, one function, called with different parameters; a special case is a parameter or a small
rule, never a copy (Ed, 2026-12-25). Every Preview edit goes through `applyEdit` and every editing
key through `EDIT_KEYS`; `one-path-selftest` fails a second path. Read "Design principles" and "Editing: one path" in
`docs/architecture.md` before adding a function, a listener or a stored value.

**Before writing code, design the parts, and say so to Ed in a line or two:**

1. Name the job, and find what already does it: the tables in `docs/architecture.md`, then a search for what
   the code would have to touch (the message it posts, the element it paints, the value it sets).
2. Say which existing function will be used, and what parameter it needs. If a new one is needed, say why none fits,
   and what it replaces.
3. Fixing a fault: look for the same job done elsewhere first. If it is, the fix is one function, not two repairs.
4. The same kind of fault a second time: stop fixing. The design is the cause: find it, and bring it to Ed with what it would
   take to put right. Up to 0.33.6 editing faults were fixed one by one, release after release, until Ed stopped it.

**An audit or a look for faults answers this first:** which jobs are done in more than one place? Report that before any single fault. Several audits up to 0.33.6 listed faults one by one and never said it.

This step was missing up to 0.33.6: each AI fixed the case in front of it, and nothing asked what already
did the job. Two checks now stand behind it. `node tests/one-path-selftest.mjs` (every build, every commit)
fails when a job in its list is done in a second file, or when the same code appears twice.
`node tests/reuse-review.mjs` lists every function and listener added since the last release; the installer is
not built until each has been reviewed in `docs/reuse-review.md`. When you put a job on one path, add its owner to the
list in `one-path-selftest.mjs`.

**Two more rules for new code (Ed, 2026-12-26):**

- **Store a fact once.** Before adding a variable or a flag, find what already holds that fact, and ask it. The layout and the keyboard's place are
  still kept or moved in several places (`backlog.md`, "Code health plan", step 2): do not add another.
- **Never hide an error.** A `catch` that says nothing is refused at commit. Leave the error to end at the door, or report it, or say when failing
  is normal: `architecture.md`, "Errors: one door". Taking out 1,270 such catches showed three faults they had hidden: Ctrl+Z in a short
  Word file put another document on the page, copying part of a line with a picture copied nothing, and the caret was lost with a table's last row.

The shared path is always the default. The one exception is a genuine performance gain (Ed, 2026-12-25): where
timings show a separate, minimal routine is faster, build it, tell Ed, and add it to the fast-path table in
`docs/architecture.md` with the before and after times.

## Do not invent defects

- **Codebase size is not a defect.** Do not blame regressions on the size of `TypoZen_App.cs` (or any other large file) unless you have traced the exact execution path and proven it. Large files do not magically route edits to the wrong line.
- A failing or silent **test suite** is not automatically a product bug. Suite health (harness, fixtures, env) stays out of `known-issues.md` until a user-visible defect is reproduced.
- Do not list “pre-existing / not investigated” suite lines. Characterise or drop.
- Folklore from older comments is not product law. Prefer the keyboard matrix below and the handlers that implement it.
- Hygiene nitpicks (rename, reformat, “thin the arrows”) are out of scope unless asked.

## Keyboard model (product)

Implemented in:

- `js/modules/05-page-keys.js` — page / scroll keydown (capture)
- `js/modules/02-layout.js` — `bindReaderFindKeys` (Up/Down → search hits)

**Search mode** means: `findState.matches.length > 0` (a live result list), not “sidebar is open”. While that is true the status bar says so (`syncSearchModeNotice` posts `search_mode:<line>`; the host shows it in `statusSearch` for the surface on screen), even if the sidebar and the Ctrl+F bar are both closed. The page's own `#searchModeNotice` (bottom corner) stands in only while the status bar is not on screen -- off, ZenMode, or no host -- which the host reports as `cmd:statusbar_shown:0|1`. Never put it back over the text (Ed, 2026-12-02). **Clear search** in either place (`exitSearchMode`; the status bar sends `cmd:clear_search`) empties both query fields, drops the matches, hides the Find bar, and leaves the caret where it was. Source keeps normal arrows; the notice there does not claim they step matches.

| Context | PageUp / PageDown | Arrow Left / Right | Arrow Up / Down | Space / Shift+Space |
|---------|-------------------|--------------------|-----------------|---------------------|
| **Preview, Pages** (caret, no search hits) | Turn page (`PageMap.step`), **caret moves with it** | Move caret | Move caret | Type space / select |
| **Preview, Pages + search hits** | Turn page | Turn page | Prev / next hit | Type space |
| **Reader / book, Pages** (no hits) | Turn page | Turn page | Turn page | Turn page |
| **Reader / book + search hits** | Turn page | Turn page | Prev / next hit | Turn page |
| **Preview, Scroll** | Scroll `#main-container` a screen, **caret moves with it** | Caret / default | Caret; with hits → step hits | Space types (Reader-like only pages with Space) |
| **Source** | Default (CodeMirror's standard keys, which match a textarea's) | Default | Default | Default |
| **INPUT / TEXTAREA / sidebar / find bar** | Leave alone | Leave alone | Leave alone | Leave alone |

### Critical implementation rules

1. **PageUp / PageDown move the caret with the page, as in Notepad** (Ed, 2026-11-24; before, they only scrolled and left the caret behind, so the page being read vanished the moment the user typed). The caret goes to what is then under the point on screen it was at; at the top or end of the file, to the start of the first line or the end of the last. **Shift+PageUp / Shift+PageDown select** (0.20.7, Ed): the same move, extending the selection (`extendSelectionByPage`). Reader and books have no caret: the keys only turn the page.
1. **Never** early-return the page handler solely because `#editor` is `contenteditable`. That made PageUp/PageDown dead in Preview. Bail only for real fields: `INPUT`, `TEXTAREA`, Source's surface (`isSourceNode(t)` -- CodeMirror's editable element is a contenteditable `div`, so a tag check alone lets Preview's page keys fire inside Source), and chrome (`#sidebar`, `#findBar`, `#tableModal`).
2. **Reader** sets `#editor` `contenteditable="false"`. That is the reliable signal for “no caret to move” (not a mode-name guess alone).
3. **Wheel** always turns pages when `state.pageAdvance` (outside the sidebar).
4. Up/Down with hits are owned by `bindReaderFindKeys` (capture). The page handler must **return** for those keys when hits exist so search wins.
5. There is **no** `,` `.` `<` `>` search chord. Removed: collided with typing.
6. **A WebView2 virtual host mapping must be installed BEFORE the page navigates.** One
   added afterwards never reaches the live document -- the renderer goes on resolving the
   name it was given at navigation time, and `SetVirtualHostNameToFolderMapping` reports
   no error. Measured 2026-09-15 in both directions: toggling Privacy Mode re-pointed
   `localload` at the correct folder, the payload was written there, the host and the file
   agreed, and every fetch still failed with `Failed to fetch`. Renaming the host per
   generation was tried and failed too, which is what isolated the cause to navigation
   timing rather than name reuse.

   So map **every** folder the page could ever fetch from at init -- `MapLoadHosts` and
   `MapBookHosts` -- and choose between the hosts when the URL is minted
   (`LoadHostName`, `BookHostName`). Never re-map mid-session. A payload cached with the
   canonical host baked in is rewritten to the current one as it is sent, which is why the
   book payload cache does not need invalidating.
7. **Privacy Mode cleans up on exit, not on the toggle.** Leaving the mode used to delete
   the private extraction directory immediately, which destroyed the images of a book the
   reader had open -- while a comment above it claimed an open book kept its directory.
   `EndPrivateSession` now only sweeps abandoned roots; `DisposePrivateSession` removes
   this process's root at exit, and the launch-time sweep covers a crash. Staged document
   bodies *are* dropped on the toggle, because the page has already consumed them.
   **Tidying up must never cost someone the thing they are using.**

Spelling: **not** `dictionary.tsv` (that is Look up). One engine in both views: the host's WPF `TextBox` spellcheck (`SpellCheck.cs`, .NET 4 dictionaries), over the text **on screen**. Preview sends its visible blocks (`runSpellCheckNow`, `live_viewport`) and paints `::highlight(typozen-spell)`; Source sends its visible lines as `spell_check:cm<n>` (`01a-source.js`) and draws `.typozen-spell` decorations -- one CSS rule for both. **`scheduleSpellCheck()` is the single trigger** and serves whichever view is showing; call it after anything that changes the text on screen (it already runs on load/tab switch, mode switch, Preview scroll, fixes, Ignore, Add to dictionary; Source also re-checks itself on edits and scroll). Chromium's `spellcheck` is **off** in both (`#editor` and CodeMirror's content): inside CodeMirror its squiggles came and went with every redraw, and two dictionaries disagreed. **Code is never scanned** (`spellingEnabledHere` -> `isCodeDocument`, 08-code.js's table; fences skipped in both views): the checker runs on the host's UI thread and its cost grows faster than the text -- 13 s over 500 characters of minified script -- so opening a large HTML file in Source froze the app (2026-09-27). **Correction is on request**: any single selected word in an editable view is asked about (`spell_suggest:`, one word, cached in `_spellSuggs`), underlined or not; the host suggests nothing for a correct word and the row stays hidden. Guarded by `spell-scope-browser`. (Edit > Spelling -- Check Document / Next Issue -- was removed on 2026-09-27: never used, and redundant once everything on screen is underlined.) Do not feed WordNet to a spell loop.

Help: **F1** / **Help → Syntax & Shortcuts** → `#helpModal`. **Help → About TypoZen** → `#aboutModal`. Both are themed in-page overlays (`openTzOverlay` in `03-shell.js`), not `alert` / MessageBox. Debug HUD: **Ctrl+Shift+D**. F1 is bound in **two** places because Window.KeyDown does not run while the editor WebView has focus, and `AreBrowserAcceleratorKeysEnabled=false` can swallow Chromium Help: page JS (`02-layout.js`, next to F8/F9) and the host `ThreadPreprocessMessage` filter (same path as Ctrl+Z). `cmd:help_syntax` **opens** the overlay; it does not toggle. Esc / the Close button dismisses it. Guarded by `scratch-hint-selftest` and `scratch-help-app`.

## Search UX (related)

- Whole-document model search; virtualized docs still find off-screen matches.
- **A result is a line that has a match, not a match** (`02g-search-results.js`, Ed 2026-12-26): the number first, bare (line; page in a PDF; how far through, in a book), then two lines of what the page says, without the Markdown. Source, code and plain text keep their exact text, and so does a line whose match is not shown (a link's address). Up and Down still go to every match.
- **The current match is solid accent, in the list and the text; the rest keep their own colour on a wash** (`--find-soft`). The two must always be the same match: after changing `findState.index` without going there, call `paintMatches()`.
- **Nothing in a search walks the document for each match.** Lines come from `documentLinesForModelOffsets`, all in one walk, and the list draws only the rows round the current match: "the" is 124,000 matches in a long omnibus, and from the middle of it the page froze for good (to 0.33.7).
- Results come as you type (250 ms after a key, longer when the document takes long to search).
- Match case / whole word shared between Ctrl+F and sidebar (`Alt+S`).
- Recent searches: last **8**, **global** (not per tab), in `settings.json`.
- **F3** / **Shift+F3** also step next/prev.
- **While the find bar has the keyboard it keeps it.** Never select the hit in the document then: selecting moves the focus, and the next key edits the document (0.33.6). Closing the bar selects the hit.
- **A panel that closes gives the keyboard back with `returnFocusToText(panel)`**, never `editor.focus()` alone: that puts the caret at the top of what is mounted, hundreds of lines away in a long file (0.33.6).
- **A tab is left with `LeaveTab` and shown with `ShowTab`** (`TypoZen_Documents.cs`), whatever kind of file it holds: they keep and send back the text, the reading place and the caret (`resume_at:`, `caret_at:`). See "Files and tabs: one path" in `architecture.md`.
- **Anything that writes `data-raw` writes the model too** (`writeBlockRaw`, or `DocumentModel.syncElToModel`): a page left in Pages takes its elements with it.
- Find starts from where the reader is (`findFromHere`), and the first Next goes to that hit.
- **Image-only lines** (query hits asset path): jump via block navigation; do **not** text-highlight or fall back to another match. Sidebar badge is clickable.
- **Highlighter:** only scroll when `currentRange` names this match. Never `ranges[0]` as a substitute target.
- Search and Marks jumps share **`flashMarkFocus`**. **Status Ln** in Preview and Reader: the cursor's line (the shaded one) while it is on screen, wherever the keyboard is; paged or scrolled away from, the line at the top of the view (`getCaretLineNumber`; `status-line-browser`). Source: the cursor's line, as in any code editor.

## Layout / view rules agents hit often

- **A native tab is a second surface, not a replacement.** Image, media, and HTML render in `_nativeWebView`. A PDF renders in `_pdfWebView` (the same template, disposed after five opens — `docs/pdf-memory.md`). The editor WebView stays alive behind either, holding the document. `SendMsg` refuses editor-document messages (`cmd:`, `fmt:`, `export_html`) while `_nativeSurfaceVisible` — without the gate Toggle Sidebar collapsed the sidebar of the document you were *not* looking at, About opened its modal on the hidden surface, and Ctrl+B bolded that document. While a PDF is showing, `SendMsg` posts to the PDF core. The host key filter must not swallow Ctrl+B / Ctrl+F on a native tab. Zoom reads the surface on screen: `ActiveSurfaceView` is the PDF view, then the native view, then the editor. A PDF's own zoom is `pdf_zoom:` in `10-pdf.js`, not `ZoomFactor`. `ZoomBy` used to read `_webView` unconditionally, so an image or HTML tab stepped once and then stuck. Guarded by `native-surface-app.mjs` — which also asserts every disabled menu is **given back**, because a menu greyed on a PDF and never restored is worse than the bug, and that Ctrl+B on an image or HTML tab does not dirty the hidden document (keys via `shell-ui.ps1`, not Puppeteer: for those tabs the harness still evaluates the editor page). Do not use `TypoZen_Template.html` as an HTML fixture: it runs TypoZen's own JS inside the viewer, including the Ctrl+wheel handler, so it behaves unlike any other page. Use `tests/native-sample.html`.
- **Disk vs buffer** is host-side (`DocTab.DiskWriteTimeUtc` / `DiskLength` / `DiskFingerprint`). Engine documents only. Check on window Activated, tab switch, folder `FileSystemWatcher` (debounced 400 ms), Save and Autosave. Clean → silent reload. Dirty → prompt. The **active** tab is pulled (`SyncActiveTabFromEditor`, not `allowStaleIfClean`) before a silent reload: host dirty flags lag the page, and a just-typed change plus a disk change must prompt, not wipe. `TYPOZEN_DISK_PROMPT=Yes|No|Cancel` stubs the MessageBox (a real dialog pumps the UI thread and hangs DevTools). `TYPOZEN_SAVE_AS_PATH` supplies a Save As target; unset with the stub means Save As cancelled. **Both stubs are gated on `Program.DebugLogEnabled`** and are inert in a normal launch. They have to be: the Save As stub sits in `SaveTabNow`, so ungated it would make Save As -- and saving an untitled document, and Export Book As -- return false with no dialog and no message for anyone who left the variable set in a shell. Guarded by `disk-conflict-app.mjs`. After our own atomic save, ignore watcher events for 2 s. Do not poll and do not hash on a timer. Reload uses the text already read for the stamp compare — do not `ReadTextFileDetect` a second time only to fill encoding.
- **Word Wrap**: applies in Source and **scroll** Preview only. On Pages, Reader, or epub the menu item is **disabled** (no fake tick); preference is stored and returns when wrap applies.
- **Sticky mode switch** (Preview ↔ Source ↔ Reader): the line at the **top of the view being left** goes to the top of the other view (`hardLineFromSourceScrollTop` / `hardLineFromPreviewViewport`; re-read after expand; restore with `topPad` 0). Never the caret's line, and never a `Math.max` with `_lastCaretLine` / `_stickyLineCache`: that took whichever number was furthest down, and Source on line 1 with the caret on 4000 opened Preview at 4000 (fixed 2026-09-27). **The caret goes across on its own**, to the same character (`holdViewCaret` / `placeHeldViewCaret`, 04e-view-caret.js: an offset in the Markdown between the views; the same for columns and Scroll/Pages): on screen before, on screen after; off screen, it stays there and the view does not go to it. It used to be put on the top line (Ed, 2026-12-23: Ln 209 became 203). Test: `caret-stays-browser`. The two views lay a line out alike (`view-alignment-browser`), so small documents come back to the pixel; a virtualised Preview still lands a few lines off after its window remounts. Tests: `mode-switch-line-selftest`, `view-alignment-browser` (a real browser: the position is layout, which jsdom does not have -- the jsdom `mode-switch-sticky-e2e` tested the caret rule and was removed with it).
- **The DOM is a projection; the document is `DocumentModel`.** Under virtualisation or page windowing the page holds a window — 54 blocks of 3767 while scrolling, 800 while paginated. Anything user-facing that reads the DOM instead of the model returns that window and calls it the document. This has bitten six times: saving, turning a page, Select All + copy, Print, Select All + cut/delete, and Export as HTML. Before adding any path that serialises, exports, prints, copies, cuts or persists, ask which of the two it is reading. Guarded by `page-coverage-app` (turns and scrolling), `clipboard-roundtrip-browser` (copy, cut, export, and save, on the default gate), and `page-integrity-app` — which asks the question coverage cannot: after paging deep into 2-column with 800 of 3767 blocks mounted, the save payload must still be the whole file byte for byte, the document must not have been dirtied by reading it, and the text painted at model index *i* must be block *i*'s text. `selectionIsWholeEditor` is the Select All predicate — `getAncestorBlock` stops at `#editor` and will not see it.
- **A coverage test needs a premise assertion.** "No block was skipped" cannot fail on a fully mounted document, so every such test asserts first that the DOM really is a window (`mounted < model.blocks.length`, virt on). The first version of the copy guard shipped green against a seven-line fixture and proved nothing; the first placement of the scroll walk inherited the page-windowed state and proved nothing. Both were caught by the premise, and a test that cannot fail is worse than no test because it reads as cover.
- **A page turn must never skip text.** `PageGeometry.localCount()` counts the content (`byContent`), never "pages reachable by `index x stride`" — a range's last page is partial, its start sits past `maxScroll`, and `go()` deliberately ends it there so the tail shows flush right. Dropping it from the count is how Pages mode lost a paragraph at every 800-block boundary, silently, at every font size. `localIndex()` must answer "parked at `maxScroll` = the last page", or the reader is stranded on it and `stepLocal` reads the turn as "did not move". Guarded by `page-coverage-app` — the other pagination suites only ask whether a turn *moves*, which a turn that skips a page passes. `page-coverage-app` walks **forward** for a fixed 100 turns and reaches block 1554 of 3767, so the two cases outside it have their own guard in `page-reverse-coverage-app`: paging to the **end** (the last page of the last range is the one a partial forward walk can never look at) and paging **back**, where `localIndex()` parked at `maxScroll` is what stops a step reading as "did not move".
- **Page totals on a windowed Markdown document** are estimates until every range is measured, and the UI says so (`pageTotalIsApproximate` → `43 / ~264`). A **book** does not use that label: `updatePageIndicator` returns from `bookPagePosition()`, the unit and the page within it, counted from the layout, with no `~` and no Go to page. On the Markdown total, the page you are **on** is always exact, and "the end" is the last **block**, never the last estimated page. Estimates refine in **both directions** — do *not* make `setMeasured` a ratchet "so a total never revokes a page": that was tried and reverted, because an estimate that cannot fall never converges, and every unvisited range froze at the seed (48 pages against a measured 20) leaving the total at double the document with no way back, which `pagination-browser`'s column round trip catches.
- **Never assert an exact page number against an estimated Markdown map.** Arriving measures ranges, so the total moves while a request is in flight and the number you asked for is not the number you land on — `page-count-truth-app` settles the map first (`PageChunks.allMeasured()`), `page-scrubber-app` seeks twice and asserts the second, and `pagination-browser` allows ±1 across a column switch while checking the *block* exactly. The content is the promise; the label is approximate and says so. A book's page within its chapter is a different number: the unit is laid out whole, so that count is exact.
- **The gutter is bookmarks only.** One `::before` rail on `.block`, `--mark-ink`, four opacities: `0` unmarked, `.30` hover-unmarked ("click adds"), `1` marked, `.65` hover-marked ("click removes"). Hover previews the click; that is the whole design. Do **not** add a second meaning to that lane — a hover edge, a focus bar, anything. Both previous attempts were accent-coloured left borders, which is what `blockquote` already is, and the more specific selector always erased the bookmark.
- **No block-body hover cue exists** and none should be added. `View → Block Hover` is `off` / `gutter` (default) and controls the *preview only* — a bookmark that exists is always drawn, in Reader as well as Preview.
- **Never turn a cue off with `!important`.** The reader-mode rules that did were blanket-killing `box-shadow` and `background-color`, which took the bookmark rail and the arrival wash with them. Turning a cue off means not drawing it.
- **Do not widen `.block` padding to "make room" for the gutter.** It is `2px 8px`, and the 16px click strip (`wireMarkGutter`) deliberately overlaps the first characters — the selection guard in that handler is what arbitrates. Widening it to 16px was tried and reverted: block geometry feeds pagination, page windowing and the virtualisation decision, and it broke `edit-integrity-app`, `page-window-app`, `page-arrow-keys-app`, `multi-block-edit-app`, `editing-sweep-app` and `bookmark-pane-app` at once while every browser-level suite stayed green.
- **Marks list active row:** prefer marks visible on the spread (2-col), then list-click pin (pinned by *block*, not list index — `sortMarks` reorders), then last-before reading block.
- **A new tab is empty.** Do not inject "# Untitled Document" or "Start typing here..." as markdown — that is document text, not a hint. The hint is `#editor-wrapper.scratch-empty::after`. Never put visible `content:` on `#editor .block::before` (that pseudo is the 10px bookmark gutter). `getBlockRaw` must not read `innerText` of an empty `data-raw` (Chromium includes `::before`).
- **Leave book → Preview:** set destination mode, then `setEditorEditable(true)`; `applyViewState` re-syncs editability.
- **Hyphenation needs a file, not only CSS.** `hyphens: auto` computes and does nothing without `hyphen-data\` in the browser's profile (`SeedHyphenation`, before the browser starts). Never put `--disable-component-update` back: it stops Chromium reading that file. Judge it by a word that breaks, never by the computed style.
- **A document type's look is one message, applied with the document.** Theme, margins, justification, line/paragraph spacing and text size go out as a single `cmd:view_profile:{...}` from `ApplyViewSettingsForType`. With `load:1` (a new document follows) the page holds it and every load path applies it just before laying the document out (`takePendingViewProfile`: `finishLoadContent`, `loadBookPayload` -- which also takes the book's columns --, `new_document`, `tzOpenPdf`, and leaving a book), so the first paint is the final one and the document is laid out once; otherwise it applies at once with one re-anchor. Properties already in force are skipped. The host repaints its chrome on `view_profile_applied:`. **Do not send look settings one command at a time on a switch**: each re-breaks every line and runs its own seek-back chain -- that was 4.6 s and six visible states on switching to a book (2026-09-30). Margins are saved by the host when chosen (`SetMarginChoice`), like the other type settings; the page's `save_prefs` no longer carries them, because one arriving just after a switch filed them under the wrong type. Guarded by `tab-switch-look-app`.
- **The window resizes after a book is shown, and that is deliberate.** Switching from a one-column tab to a two-column book lays the book out in the old window, then the window widens (`ApplyColumnWindowGeometry`, on the page's column report) and the range is laid out again. Resizing first, or holding the layout for the resize, was tried on 2026-09-30: it drew the book once but made the first paint of a cold open 30-110 ms later than 0.11.11, which Ed ruled out -- a cold open must never be slower. Revisit only with a way to resize that costs the first paint nothing.
- **`html.tz-instant *` stays universal.** Removing the class restyles every element (about 190 ms after a book switch), but naming only the elements that carry transitions left the book's paragraphs fading during the first frame and doubled the first paint of a cold open (2026-09-30). A per-book text-size factor cache (0.11.12) was dropped too: it cannot help a cold open, and the build that carried it measured Dune's and Nemesis Games' cold page-ready 0.3-0.4 s slower than 0.11.11.
- **A book's whole text is built in idle slices, never in one go** (`buildBookTextInIdle`, 06-render-epub.js): each block's text (`blockText`, cached), the word count by `updateStatsNow`'s large-document rule as it goes, then the saved baseline and the stats (`updateStatsNow({ precount })`). Built in the load it was one 0.7 s block on the Xeelee omnibus; cold page-ready went from ~1.9 s to ~1.1-1.2 s. The status bar's word count follows the book by up to half a second.
- **Anything that puts a document on the page calls `BumpDocGen()`**, which also clears the "this engine tab's text is already on the page" record. `OpenBook`/`OpenPdf` bumped without clearing it: open a book from a Markdown tab, switch back, and the reload was skipped -- an empty page whose model still held the book, reported as that file's text.
- **Page messages that switch, open or close tabs run deferred** (`Dispatcher.BeginInvoke`), never inside `WebMessageReceived`: they make blocking script calls the WebView cannot answer until the callback returns, so inline they wait out the timeout (Ctrl+Tab from the editor lost 400 ms and the reading position on every switch).
- **Per-tab view bag (mode + layout, kept as `Columns` and `Scroll`):** written **only** by a deliberate choice — `ChooseLayout`, the Mode segment click, session restore. `SnapshotActiveTabView` records **position only**. Nothing derived from `_viewMode` / `_viewColumns` / `view_state` may write it: during a mount those describe what the page has managed to draw, not what the tab is for, and storing a book's first 1-col paint erases its spread.
- **Marks resolve only against a settled model.** `loadMarksPayload` does *not* resolve — `marks_load` often arrives while the previous tab is still mounted, and matching against it wrote the wrong document's index into `mark.hint`, which is persisted. `resolveMarksAfterDocumentLoad` is the one place a full resolve belongs; `armMarkSettleWatch` is the fallback for the other message ordering.
- **Fingerprints are cached per document** (`markFingerprintIndex`). A book block is publisher HTML, so a fingerprint is an HTML parse — 45,390 of them on the Xeelee omnibus. Invalidate via `invalidateMarkCaches` if you add a path that rewrites block raws.
- **Deleting over several lines** in Preview goes through `deleteSelection` (`05a-edit.js`), never the browser's own delete.

## Module map (edit without rebuilding C#)

| Module | Concern |
|--------|---------|
| `01a-source.js` | Source's editing surface: CodeMirror 6, mounted in `#source-cm`, behaving like the textarea it replaced (`createSourceSurface`). There is no textarea and no fallback (removed in Phase 4); the jsdom test page inlines the CodeMirror bundle, so its suites run the same surface as the app. **Nothing reads Source text from CodeMirror's DOM** -- `source-dom-read-selftest`. Highlighting follows the document's type, which the host sends before every load (`doc_ext:` -> `setSourceDocExt`): Markdown gets CodeMirror's parser with `tzmd-*` classes styled from Preview's own rules; code files and fenced blocks get `08-code.js`'s lexers as `tzcode-*` classes (one CSS rule per colour, shared with Preview's `::highlight`); plain text gets none. See `docs/archive/codemirror-source-plan.md` |
| the rest | One concern each: the table is in `docs/architecture.md` ("Runtime assets"). A new module goes in `load-order.json` and `TypoZen_Template.html` |

Shell / host: `TypoZen_App.cs`, `TypoZen.xaml`, `EpubReader.cs`, `TypoZen_Launch.cs`. Rebuild exe only after `.cs` / project changes. JS/CSS/XAML/themes: reload.

## Tests

```powershell
node tests\run-gate.mjs --tier fast             # the core suites, ~2 min; --also "table" adds an area
node tests\edit-fuzz-all.mjs                   # random editing, 5 min: finds the most; before every release
.\tests\run-tests.ps1                          # every headless suite, 14 min; not a step before a release
$env:RUN_APP_E2E = '1'; .\tests\run-tests.ps1  # + real TypoZen.exe (slow; only if you changed the WPF shell / pagination that Chrome cannot see)
```

- **Do not run `RUN_APP_E2E` to "be thorough"** after a JS/CSS change. The default gate already includes headless Chrome (`*-browser.mjs`). The `*-app.mjs` suites launch `TypoZen.exe` and take minutes; they exist because column switching was green in Chrome and broken in the app. They are not a general confidence ritual.
- **Never `await sleep(n)` for synchronisation.** Import `settled` / `settledApp` / `untilPage` from `tests/settle.mjs` and poll the condition. `launchApp({ settleMs })` is a **timeout cap**, not a mandatory pause — do not add `settleMs: 6000` to "make it safe".
- **Never park `await sleep` inside `app.eval` / `page.evaluate`.** One CDP call, one short question. Do not raise `protocolTimeout` (tried at 600s; it does not work). `evalPatiently` waits out an in-flight evaluate; it must not send another while the first is still running (that stacked remounts and was the Xeelee density stall).

- **`*-app.mjs` run against a throwaway profile**, one directory per suite (`TYPOZEN_PROFILE_DIR`, set by `app-harness.mjs`; use `profileFile('bookmarks.txt')`, never `%LOCALAPPDATA%`). Suites used to share the reader's real profile, which made them order-dependent — `bookmark-store` and `book-position` passed or failed on what had run before them — and left fixture bookmarks and reading positions in the reader's own data. A suite needing two tabs must **open** two; it can no longer inherit them from someone's last session. `launchApp({ env })` is for per-launch stubs (`TYPOZEN_DISK_PROMPT`); the harness profile directory still wins.
- `page-arrow-keys-app.mjs` — Preview: arrows = caret, PageDown pages; Reader: arrows page. Does **not** fully cover search-mode Left/Right.
- **Never wait for a search with a fixed sleep.** `SIDEBAR_SEARCH_DEBOUNCE_MS` is 2000 and `runFind` then crosses the whole document. `search-perf-app` slept 1200ms and so could *never* pass — it reported nothing about search for as long as it was written that way — and `search-highlight-app` slept 2600ms, having already been re-tuned once from 1500. Poll for the state the assertions need (`findState.query === q && findState.matches.length > 0`); a sleep that was re-tuned once is a sleep that will be re-tuned again.
- **A red suite is more often a stale contract than a defect.** Of six failing app suites investigated in this tree, one was a product bug; three were suite debt and one asserted behaviour the product had deliberately superseded (image-only search results navigate now — the suite still demanded "the view does not move"). Read the assertion against current product truth before believing it.
- **`epub-open-app` stall is NOT a product hang.** Isolated, the omnibus is fine: windowing mounts **800 of 45,486** blocks, a 60% seek arrives in ~120 ms. The suite **relaunches between Matter and Xeelee on a wiped profile**, fires seeks once, and skips the find walk on the 8.1 MB book (one sync pass; CDP cannot wait it out). Do not raise `protocolTimeout`. See `docs/archive/health-review-2026-08-28-combined.md`.
- **Unhandled UI faults stop automatic writes.** `DocumentStateSuspect` is set from `DispatcherUnhandledException` (and AppDomain). Autosave and session persist return without touching disk; File > Save still works. Proved by `tests/fault-autosave-app.mjs` (`debug_throw_ui`, `--debug` only). Do not add a shipped throw-switch.
- Prefer characterising failures over deleting suites. Skip only when the environment truly cannot run (missing fixture / no display) — document why.

## Large documents are the default for editing tests (Ed, 2026-11-22)

Attack and prove every edit on a LARGE document first -- past the windowing thresholds
(2,000+ blocks or 120 KB; `tests/large-scroll-mixed.md` is 4,582 lines), the caret in the
middle, in scrolling 1-column, 2-column and two-page Preview -- then check a small document
quickly. A long document is the normal case, not an edge case: Preview holds only a window of
it and rebuilds the window as lines come and go, and an element held across an edit can leave
the page. Delete and Backspace on an empty line, or at a line's ends, did exactly that and
left no caret at all, the next letter going nowhere -- in a release, after a day of attacks
that all ran on ten-line documents. After an edit, re-find the line by its model index
(`lineOnPage`) before putting the caret in it, and check the caret is in the page
(`editor.contains(anchorNode)`). `tests/cross-mode-sweep-browser.mjs` and
`tests/large-context-browser.mjs` hold this; add a case there for any new edit.

**The gate runs editing suites in a long file by default.** An editing suite that loads a
small document calls `padPage(page)` (`tests/large-pad.mjs`) before `page.goto`: every
`loadMarkdownContent` from the test then loads the case followed by 2,400 paragraphs (4,805
blocks, windowed), and `getMarkdownContent` / `sourceEditor.value` read by the test return the
case's part -- or "PADDING ... CHANGED" if an edit reached outside it. The gate runs each such
suite once, in the long file; `TZ_DOC_SIZE=small` runs one on its small file by hand, and the
keyboard cases keep their small-file part. `padPage(page, { above: true })`
puts padding above too (the case in the middle); suites that find lines by model index or as
"the first block" cannot use it. The keyboard cases pad both sides
(`keyboard-editing-{preview,pages,source}-large-browser`), and the `large-*-browser` suites
attack selections, navigation, formatting and Source on `large-scroll-mixed.md`. A case about
the start or end of the FILE runs small only (`if (!LARGE)`). Write a new editing suite with
`padPage` from the start. This found two bugs on its first run that small files hid: Backspace
/ Delete joins losing the caret (0.22.8), and Undo after a Source edit putting the caret past
the change (0.22.11).

## Rules kept once, and the sweeps that hold them (2026-11-22)

- **Code fences: `tzFenceOpen`, `tzFenceClose`, `tzFenceRaw`, `tzFenceRawClosed`,
  `tzFenceLineStates`, `tzFenceAt` in `01-core.js`.** Never write a fence regex in a module.
  The rule was once in some twenty places with five regexes, and they disagreed ("~~~", the
  indent, which line closes). A selftest that sandboxes extracted functions imports
  `tests/shared-rules.mjs` to get them.
- **Text to blocks: `splitMarkdownToBlockRaws`** (`05-model.js`). Paste uses it too; a copy
  of it drifted once (it reordered a table before a code block).
- **In Source, the Preview blocks are stale.** `syncMountedToModel` does nothing in Source.
  Anything new that reads the document (an export, a reader, a scan) must work from Source
  without a switch: add it to `tests/source-mode-readers-browser.mjs`.
- **`tests/cross-mode-sweep-browser.mjs`** presses real keys on the README in every layout
  and checks what must always hold (Undo gives the file back, nearby lines only, Preview
  and Source agree). `print-every-line-browser` and `export-html-whole-browser` read every
  page of a PDF and the whole exported HTML. Add a case there for a new edit or output.
- **A line's block marker: `tzMarkerPrefix` / `TZ_MARKER_PREFIX_RE` (the marker in front of
  a line's text, to step over) and `tzStartsWithMarker` / `TZ_STARTS_WITH_MARKER_RE` (does a
  line open with a marker and its space), in `01-core.js`.** They were copied 7 and 3 times.
  They still differ on purpose (`>\s*` vs `>\s+`, `[ xX]` vs `[ xX]?`, `1.hello`); unify
  them only with a test that shows one is wrong. Other matchers that also count tables,
  fences, `1)` or callout headers answer other questions and stay beside their reasons.

## Auditing for dead or duplicated code

Four mechanical scans cover this tree. Each produces candidates, **not findings** — every
one on the 2026-09-17 pass had false positives, and the checking is the work:

1. **Unreferenced functions.** Every declaration in `js/modules/*.js` against every name
   occurrence in the other modules, the template, the `.cs` files (host script strings),
   `tools/` and `tests/`. Same for `private`/`internal` members in the `.cs` files, plus
   `TypoZen.xaml` (handlers are wired there by name). **Strip comments first** or a
   function named only in a war-story comment counts as live.
2. **The message protocol, both ways.** `postMsg(...)` / `SendMsg(...)` literals against
   `msg.startsWith` / `msg ==` / `cmd.startsWith` handlers at the other end. This is where
   dead code survives: a handler with no sender costs nothing and shows no symptom.
3. **Repeated runs of code.** Windows of 6–8 normalised lines occurring more than once.
4. **CSS.** Ids, classes and custom properties whose token appears nowhere else; and the
   same selector declared twice, where the earlier declaration is overridden.

**False positives this tree actually produces:**

- Names built by concatenation: `outline-h' + level`, `'list-indent-' + n` — the exact
  token `outline-h4` appears only in the CSS, and the class is live.
- Messages sent from a ternary (`e.shiftKey ? 'tab:prev' : 'tab:next'`), built with a
  `StringBuilder` (`spell_hits:`), or posted from a host script string (`open_file_path:`).
- Functions referenced only by suites. They are live; the suite is a caller.
- Hex colours read as ids (`#A78BFA`), and doc comments that spell out a CSS function —
  `assets-selftest` reads every `url(` in the built page as a bundled file reference.
- C# `using` directives: a text scan cannot judge them, because types are used without
  their namespace prefix. Only the compiler can, one removal at a time.

**Before removing anything, establish what it does and what stops working without it** —
by reading the code and measuring, not by asking. "It is sent twice" is not evidence that
one is dead: `OpenBook` sends the column request before the book arrives *and* again at
`load_done`, and the early one is what makes the book paint 2-col on its first paint
(measured: without it, 1-col, 120 pages, then a second layout to 113).

Removals that change rendering are checked by computed style before and after, not by eye.

## Extensions (File > Settings > Extensions)

Optional downloads, and **the only network request TypoZen makes** -- while an install
runs, never at launch, on a lookup or while reading. `Extensions.cs` owns all of it.

- **Kokoro voices** -> `%LocalAppData%\TypoZen_Cache<disc>\extensions\Kokoro\`, served to
  the page through the `localextensions` virtual host. **fp16 by default**: on a WebGPU
  card it matches fp32's speed for half the download. Both need the shader repairs in
  `js/kokoro-worker.js` (`known-issues.md`). Quantised builds hang on WebGPU, and
  the CPU path generates about twice as slowly as the speech plays -- so there is no
  fallback, and a machine without WebGPU is told to stay on the Windows voices
- **Wiktionary dictionary** -> `dictionaries\Wiktionary\`, which the existing dictionary
  discovery then finds. Published as a GitHub release asset, checked by SHA-256
- **Whisper transcription** -> `extensions\Whisper\`. Optional, and not in the installer.
  Clone voice Transcribe uses it only when `Release\whisper-cli.exe` and the chosen ggml
  model are both on disk. Otherwise Windows speech recognition, and the status says so.
  An installed Whisper that fails is reported and is not replaced by Windows. The program
  is whisper.cpp 1.9.5, Windows CPU build b5454 (OpenBLAS, not CUDA), so it does not take
  the graphics card from a narrator. Three English sizes; Small is selected by default
- **A missing extension leaves no menu.** The Kokoro node hides, exactly as the dictionary
  menu already hides itself while there is only one dictionary
- **`kokoro-js` reaches the network in two places no setting covers** -- the model host
  inside its copy of Transformers.js, and one hardcoded URL for the voice files. The
  install rewrites both and **fails if either is not found exactly once**, rather than
  shipping an engine that quietly calls out. That check is the point; do not relax it to
  make a version bump work
- **Never install by renaming a folder into place.** It was done that way once: removing
  an extension the app was reading from left the folder behind, the rename then failed,
  the staged download was discarded, and the reader was left with an empty folder. Files
  are moved in one at a time over whatever is there
- Claims about the network in README, About and the Store listing must keep saying "unless
  you install an extension". `docs/releasing.md` section 7 applies to these too

## Formatting: where it lives (Ed, 2026-11-21)

**Fast Start: the TypoZen in memory may be one nobody has opened** (`TypoZen_FastStart.cs`, 0.32.0). Closing
leaves a new process waiting, hidden, with the page loaded; the next launch shows it. Rules:

- **While `_waiting` it writes nothing.** It has no tabs, so any save would put an empty session over the
  real one. Closing it is `LeaveWaiting`, never the `Closing`/`Closed` path, and page messages are dropped.
- Anything read at startup is read when it is *shown* if it can change meanwhile (`Wake`).
- It only answers the build it loaded (`WaitingKey`). Another folder, changed files or `--debug` makes it leave.
- It holds the exe and the page files open. Scripts call `tools\Unload-Waiting.ps1` before copying over them;
  the installer runs `TypoZen.exe --unload`.
- The Store package starts with Windows through its manifest's startup task, not the Run entry (`StoreTask`).
  Windows passes it no arguments, so Main asks what started it.
- A run with a throwaway profile or `--debug` has no Fast Start unless `TYPOZEN_FAST_START=1`, so suites
  still find TypoZen gone after a close. Test: `tests/fast-start-app.mjs`.

**The menu bar holds the commands, Settings holds what is set once, right-click shows what applies where you are.** File, Edit, Format, View, Help (`topMenu`, always there except in ZenMode). A switch somebody sets and leaves alone goes in `TypoZen_Settings.cs`, not on the bar. View's rows (submenus that say what they are set to, minus and plus) are `TypoZen_ViewMenu.cs`: a setting shown there calls `SyncViewMenu` when it changes. A ☰ quick menu with a command search was built and removed in December 2026 (`docs/backlog.md`). Each surface has one job; do not add another route to a formatting command.

| Surface | Job | Holds |
|---|---|---|
| **Format menu** (`Alt+O`) | The catalogue: find a command | Bold, Italic, Strikethrough, Inline Code, Link; Normal Text, Heading 1-6, Quote, Callout, the three lists; Insert Table. Shortcuts shown, the caret's line ticked |
| **Right-click** (editable document) | Change the text where it is | Cut, Copy, Paste, Select All; in Markdown/text also the Format menu's items |
| **Selection popup** (drag) | About the words, never changes them | Look up, Find, Read, Read from here, Highlight, Search web -- the same in a book and a document |
| **Command row** | How you read and view | Read Aloud, Mode, Layout (Scroll, 1 Page, 2 Pages: `TypoZen_Layout.cs`) -- no format buttons. In a narrow window each group turns to icons, left to right, before any group goes (`FitCommandRow`) |

- **The formatting items are defined once** (`AddFormatItems` in the host): the Format menu is filled from it at startup, the right-click menu (`ShowFormatMenuAtCursor`) each time it opens. Every item sends a `fmt:` message; `applyFormatting` (04-lists.js) is where they all land. `TickFormatItems` ticks both from the page's `formatStateAtCaret()`: sent with `format_menu:` for right-click, asked for with `ExecuteScriptAsync` as the Format menu opens (`RefreshFormatMenuTicks`).
- **Greyed**: the Format menu is in `FormatControls` (Reader, books, PDFs), in `AllNativeDeadMenus` (native tabs), and locked on code files (`IsCodePath`).
- **The page decides who owns a right-click** (`formatMenuOwnsRightClick`): any editable document in Preview or Source posts `format_menu:` and cancels the browser's menu (`md: false` in a code file: clipboard items only). Books, PDFs, Reader, the native tabs, and pictures (`img, picture`) keep the browser's menu. A right-click it owns does not also raise the selection popup.
- **Paragraph formats act on whole block(s) and keep the caret (or selection) where the user put it.** Heading 1-6, Quote, Normal Text, Callout, and the three lists never split a paragraph mid-line on a partial selection, in Preview or Source, and keep the caret or selection at the same offset in the user's text regardless of markers appearing or disappearing around it (`BLOCK_FORMAT_TYPES`, `captureFormatPoints` / `placePreviewFormatPoints` / `finishBlockFormatCaret` in `04-lists.js`, Ed, 2026-11-21). Undo and Redo of paragraph formats restore the exact pre-format (`undoCaret`) and post-format (`caret.pts` / Source `start..end`) caret or selection across Preview (including 2-col/virtualized long docs) and Source, with `window.__tzCaretGen` / `window.__tzPaintGen` cancelling late mode-switch sticky/restore timers so they never steal a placed caret; typing/Backspace/Tab undo keeps `_caretAtChange`. The two exceptions that insert new text — **Insert Table** (`Ctrl+T`) and **Link** (`Ctrl+K`) with nothing selected — put the caret where you type next (the first cell for Insert Table; after the inserted link text for Link). Collapsed-caret inline commands (`Ctrl+B`/`I`/Strike/Code) toggle the whole current line in both Preview and Source with a collapsed end-of-line caret, multi-block inline format leaves a collapsed caret at span end on the last altered block, and single-item list `Tab`/`Shift+Tab` keeps a collapsed caret at its relative text offset across indent/outdent/Undo/Redo in both views.
- **The Menu key / Shift+F10** carry `"at"`: the caret in device pixels of the editor view (`caretPointForMenu`), which the host turns into a screen point. A right mousedown in the last second means the pointer.
- **Holding Alt underlines the menus' access keys.** The page posts `alt_cues:1` / `alt_cues:0` on Alt down / up, and `alt_tap` when nothing else was pressed meanwhile (05-page-keys.js; not with Ctrl, which is AltGr) because the WebView owns the keyboard and WPF never sees Alt; the host key filter does the same for WM_SYSKEYDOWN/KEYUP. `ShowMenuKeyCues` calls WPF's internal `KeyboardNavigation.EnableKeyboardCues` by reflection; turning off waits while a menu is open, and happens on menu close or deactivation.
- **No Markdown formatting on code or data files.** The page refuses by `NO_MARKDOWN_EXTS`, which is the host's `CodeExtensions`: change both together.
- **Callouts:** the rules are written above `calloutPlan` in 05f-format.js (approved 2026-11-21) and checked by `callout-format-browser`. The edit goes through `applyEdit` like every other, as one undo step. Typing in a callout header with no title extends the shown name ("Tip" + "s" = title "Tips"): pinned by `callout-edit-browser`, by design.
- **Enter in a quote or callout** carries `> ` on and an empty `> ` line ends it, as with lists (`quoteContinuation`, 04-lists.js; Source in `onSourceKey`, 05b-keys.js). Checked by `quote-enter-browser`.
- **Ctrl+1..6** are in the host key filter and in page JS, like Ctrl+B; never with Alt (Ctrl+Alt is AltGr).

## Explicit non-goals (unless the user reopens them)

- True IDE / Scintilla-class code editing in Preview
- Merging TypoZen and ZenSeek
- “Thinning” or inventing alternate arrow schemes beyond the matrix above
- Remote git / PR unless asked (local repo is fine)
- Filing known-issues from suite names alone

## When you change product behaviour

1. Update the handlers and any suite that asserts the old rule.
2. Update **README** (user-facing) and **this file** (agent-facing) in the same change.
3. Only add to `known-issues.md` after reproduce + characterisation (or a deliberate tolerated limitation with a short why).

## An edit changes what was edited

Opening and saving changes nothing. An edit changes only what was edited: other text, markers, spacing and link addresses stay byte for byte. Every Preview edit is saved through `blockHtmlToMarkdown` in `05-model.js`, which applies only the change to the line as written (`applyEditToRaw`); `blockDomToMarkdown` underneath it rebuilds a line from the screen and should round-trip too.

- **One quote line is one block**, callouts included. Enter, Backspace, the quote toggle and Read Aloud all work line by line. 0.19.2 merged them and Backspace deleted a callout's body.
- **Changing how lines become blocks, or how a block is saved, needs Ed's approval first**, as a table of what people write, what they see and what each key does. Then a test that presses the keys.
- `tests/real-files-roundtrip-browser.mjs` puts every line of every Markdown and text file in the development folder through the save logic, with no exceptions, in the gate. If it fails, the code is wrong: never add an exception for a "harmless" difference.
- `tools/hooks/pre-commit` runs it and `edit-keeps-source-browser` when editor code is staged, for whoever commits. Set up once per clone: `git config core.hooksPath tools/hooks`. Do not use `--no-verify`.
