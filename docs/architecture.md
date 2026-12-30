# TypoZen architecture

How TypoZen is built and the rules its code keeps. What is still to be put right is in `backlog.md`, "Code health plan". The
refactoring plans of October 2026 that were here are finished or replaced; git has them (this file at `eec1b62`).

## Architecture
TypoZen is a **native shell around a browser engine**. The WPF side owns the window, tabs, menus and file I/O; everything inside the document area is HTML, CSS and JavaScript running in WebView2. Nearly every design decision follows from that split.

### Stack
| Layer | Shell (native) | Document surface (web) |
| --- | --- | --- |
| Runtime | .NET Framework 4.7.2 — `TypoZen.exe`, `WinExe` | same process |
| UI | **WPF** — `TypoZen.xaml`, loaded at runtime via `XamlReader.Load` | `TypoZen_Template.html` — HTML + CSS |
| Controls | Title-bar tabs, menus, sidebar, status bar | `contenteditable` div; **vanilla JS, no framework** |
| Bridge | `WindowsFormsHost` → WebView2 (**WinForms flavour**) | `window.chrome.webview` messages |
| Theming | Recursive logical/visual tree walk + `SystemColors` brush keys | CSS from the same `TypoZen_Themes.json` |
| Typography | — | 4 families bundled in `fonts/`, `local()` first |
| Engine | Tabs, session, file I/O, themes: `TypoZenWindow`, in `TypoZen_App.cs` and the `TypoZen_*.cs` files (see [Build](#build)) | `js/modules/*` — `DocumentModel`, `HistoryManager`, virtualization |
| Build | MSBuild / `Build_TypoZen.ps1` (CodeDom over all `*.cs`) | Runtime assets — edit without recompiling |

Because the XAML, HTML template and theme JSON are all loaded at runtime, the shell chrome, editor engine and themes can be changed without touching C# or rebuilding. Only the `.cs` sources require a recompile — see [Build](#build) for what those are.

> Sibling project **ZenSeek** uses the same content approach — WebView2 rendering a generated HTML document against a shared-shape theme JSON — but hosts it from a PowerShell script with a WinForms reader window rather than a compiled WPF shell.

### Design principles: reuse first
**Reusable components are the core of the design (Ed, 2026-12-25).** One job has one function, and every caller uses it with different parameters. A special case is a parameter, or a small rule handed to the shared function. It is never a second copy of the code with one thing changed.

- **Look before writing.** Before adding a function, listener or stored value, find the one that already does the job and extend it. If two places need the same steps, those steps become one function in the same change.
- **A bug is fixed where the job is done**, so every caller gets the fix. A fix in one caller leaves the same bug in the others; that is how editing came to have 35 functions that each changed the text and recorded their own undo step.
- **Replacing means deleting.** A change that moves work to a shared function removes the old code in the same change. If the code has grown and nothing new was added for the user, the change is not finished.
- **One module, one concern.** New code goes in the module that owns the job, or a new small module, not at the end of the largest file.
- **One job, not one look.** Two pieces of code that look alike but do different jobs, and will change for different reasons, stay apart. Joined, each change to one has to work round the other.
- **Each fact is stored once (Ed, 2026-12-26).** One place holds it and changes it; everything else asks, or works it out. A second copy is one more thing to forget to update. Where the window needs what the page knows, it keeps what the page last told it, in one field.
- **An error is never hidden (Ed, 2026-12-26).** An error is caught where Windows or the browser calls TypoZen's code, and logged there. It is caught anywhere else only when the code has something better to do about it, or when failing is normal, and then the code says why: "Errors: one door", below.
- **No silent guess (Ed, 2026-12-30).** A value that must be there is not replaced by an old copy, line 1 or a default when it is missing: that is a fault, and it is logged (`tzLogException`, `Fault.Report`), so every test fails on it. Never at the cost of typed text. A second copy "just in case" is deleted, in the same change that adds the one answer: the reading place had its one answer from 2026-12-27, but the copies from August stayed as its fallback, and lost people's place until 2026-12-30.
- **Quality comes from the design (Ed, 2026-12-26).** When the same kind of fault comes twice, change the design so that it cannot come again, and have `one-path-selftest` refuse the old way. A test for each fault only finds the ones already known.
- **Zero-New-State (2026-12-30).** Reject any bug fix that adds a new boolean flag, generation counter, `setTimeout`, or `Date.now()` expiry guard unless it deletes an older one. Prefer event-driven boundaries and single ownership over timing workarounds.
- **The shared path is always the default, except where a separate one is genuinely faster (Ed, 2026-12-25).** Then build it, with as little logic as the job needs. Time both first, and record it in the table below: what it skips, why that is safe, and the time before and after. "Might be faster" is not a reason.

Checked on 2026-12-26 against current published guidance, which says the same: [.NET, on catching every error](https://learn.microsoft.com/en-us/dotnet/fundamentals/code-analysis/quality-rules/ca1031); [React](https://react.dev/learn/choosing-the-state-structure.md) and [Flutter](https://docs.flutter.dev/app-architecture/concepts.html), on storing a fact once; [Google, on joining code too early](https://testing.googleblog.com/2024/05/dont-dry-your-code-prematurely.html).

| Fast path | Skips | Why it is safe | Measured |
| --- | --- | --- | --- |
| `rowsOf` & deferred `moveArrow` row check (`05a-edit.js`, `05b-keys.js`) | `range.selectNode` (which walks preceding siblings in Blink) and per-key `rowsOf` on normal 1-row `ArrowUp`/`ArrowDown` moves | Uses `selectNodeContents` on text nodes and element `getClientRects()` on `IMG`/`BR`; `moveArrow` runs `rowsOf` only when signed `dy <= 2` or `dy > min(h0, h1) * 1.6`, reusing the computed rows in `pointInRow` | ~30k-char formatted paragraph `ArrowDown`: `1,507.8 → 85.7 ms` first press, `426.2 → 10.6 ms` median (2026-12-30) |
| Typing a letter (`readTyping`, `05b-keys.js`) | `applyEdit`: no compare with the whole document, no redraw, no caret placing, and undo waits for a pause | The browser has changed one line only, and that line is read back into the model at once | 4,582 lines, 2 columns: 13-23 ms a letter; Enter, which does go through `applyEdit`, 60-100 ms (laptop, 2026-12-25) |
| Typing in Source (`_sourceModelDirty`, `03-shell.js`, `05-model.js`) | Full-file `DocumentModel.fromMarkdown` and synchronous `updateStatsNow` on every keypress | Preview is hidden in Source; `syncModelFromSourceIfDirty()` flushes before save, HTML export, mark resolution, and mode switches, while `updateStats(true)` debounces counts | 0 model parses per keystroke in Source (2026-12-28) |
| Line-offset prefix table (`DocumentModel.lineStarts`, `05-model.js`, `04b-reading-line.js`) | Linear `0..blockIndex` newline scan in `modelBlockStartLine` and `modelLocationFromDocumentLine` | Lazily built `Int32Array` invalidated on every structural block change and on `setBlockRaw` whenever a block's line count changes | O(1) start-line lookup and O(log N) line-to-block binary search (2026-12-28) |
| Idle scrubber hover (`scrubber_auto_idle`/`auto_off`, `TypoZen_App.cs`, `03-shell.js`) | 60 ms C# `_chromeWatch` polling timer in the default main-window layout (`StatusBar = On`/`Off`, `Scrubber = Auto-hide`) | Passive `pointermove`/`pointerleave` listeners inside WebView2 own bottom-band hover when no shell auto-hide needs the timer; C# `_chromeWatch` takes over in Zen, detached windows, and `StatusBar = Auto-hide` | 0 C# timer ticks/sec while idle vs ~17 ticks/sec before (2026-12-28) |
| Cached staged book URL & clean window snapshots (`TryGetCachedStagedBookUrl`, `CaptureOrReusePicture`, `TypoZen_Documents.cs`, `TypoZen_DetachedTabs.cs`) | Re-reading/re-staging unchanged ePub/Docx JSON on tab switches, and 500 ms synchronous `CapturePreviewAsync` on unchanged cross-window switches | Book URL validates source mtime/size, Privacy Mode hosts, and staged file existence; snapshot reuse validates tab ID, DIP dimensions, theme, zoom, and one-shot `surface_dirty` page interaction events | 0 disk writes on ePub revisit; 0 ms vs up to 500 ms snapshot capture on unchanged window switch (2026-12-28) |
| Cached `HostPrefs` (`LoadHostPrefs`, `TypoZen_Prefs.cs`) | Re-reading and JSON-parsing `settings.json` on every tab switch | Keyed by `(PrefsPath(), LastWriteTimeUtc.Ticks)` and refreshed in `ChangePrefs()`, so external, test, and Fast Start updates still invalidate immediately | Eliminates full `settings.json` read + regex parse on tab switches (2026-12-28) |

**The rebuild: 0.33.7, marked by 0.40.0 (December 2026).** The same job was being done in several places, and faults were patched one by one until Ed
stopped it and ordered one path for each job. 45,900 lines came out and 31,900 went in, across 217 files; the app's own code ended about 14,000 lines
smaller. No AI had flagged the duplication, or that this was more than a minor version. Ed made it 0.40.0. **If a job is being done in a second place,
stop and tell Ed.**

### Editing: one path
Every change to the text in Preview takes the same route, in every layout:

**key or command → a rule works out the new lines → `applyEdit` → the caret is placed from its position in the text**

| Piece | Module | Does |
| --- | --- | --- |
| `HistoryManager` | `04c-history.js` | The undo stack, for Preview and Source |
| `currentSelection()`, `drawSelection(a, f)` | `04d-selection.js` | What is selected, in lines and characters, and selecting it. One record, which outlives a menu, a redraw and scrolling away |
| `editStep(fn)` | `05a-edit.js` | Makes everything `fn` does one undo step. Steps nest: an inner one joins the outer |
| `applyEdit({ from, to, lines, caret })` | `05a-edit.js` | Replaces lines `from`..`to` in the model, redraws those lines only, places the caret. The same call works in Source |
| `applyEdit({ reload: true })` | `05a-edit.js` | For a change that can alter what other lines are (a join, undo, Replace All): the text is read into lines again and compared. Up to `REDRAW_MOST` changed lines are redrawn alone; more go to `reloadDocument`, one reload that keeps the place on screen. Undo in 2 columns went from about 360 to 160 ms or less, a delete across lines from about 360 to 110 |
| `editInPlace(block, change)` | `05a-edit.js` | A change made in the page inside one line (a table cell, one word), read back like typing |
| `placeCaret(at)` | `05a-edit.js` | The caret from `{ line, offset }`, on the element that is on the page now |
| `EDIT_KEYS` | `05b-keys.js` | The ordered list of key rules, run by one `keydown` and one `beforeinput` listener |
| `scanInlineMarkdown(raw, opts)`, `parseInline(text)` | `05e-marks.js`, `06-render-epub.js` | Single inline Markdown scanner shared by Preview rendering, caret/offset mapping (`plainRangeToRawOffsets`, `rawIndexOfVisible`), and format toggles (`plainAndMarksFromMarkdown`, linear `Uint8Array` bitmask); no-syntax fast path skips regexes on plain lines and `parseInline` skips offset-array allocation |

- **A rule decides text, nothing else.** It is given the caret and the lines and returns the new lines and where the caret goes. It does not write `data-raw`, set a selection, record undo or refresh the word count.
- **A space on the page is a space** (`white-space: pre-wrap` on a document's lines, in `typozen.css`). Until 0.41.3 a run of spaces, or one at an edge, was drawn with no-break spaces, and about twenty places swapped them back. Each place that did not, or did it for a real no-break space, lost or changed spaces: a new report every month. Only HTML for or from another program has them now (`showSpacesInHtml`, the paste code), and books. `one-path-selftest` refuses them anywhere else, and `key-smoke` types and deletes at every place in lines full of spaces.
- **No new listener for an editing key.** Add a rule to `EDIT_KEYS`. The guards (composing, Source, a dialog has the key) are in the listener, once.
- **A position is a line and an offset, never a kept element.** A long document redraws its window during an edit, and an element held across it may have left the page.
- **Typing is the browser's.** Letters, and deletes inside a line, are made by the browser and read back by `readLineBack`. So is an input method (Chinese, Japanese) while it is composing.
- **The build checks this.** `one-path-selftest` fails if another module opens an undo step, adds lines, reloads for an edit, listens for an editing key or sets the browser's selection. This page alone did not keep the code to one path; a new exception in that test's list is a second path, not a way round it.

### Read Aloud: one path
Every voice (Windows, online, Kokoro, a narrator) and every kind of page (Markdown, book, code, Source, PDF) goes through the same steps. Until 0.33.7 each pair had its own, and they disagreed: where reading starts, what Stop stops, whether choosing a voice says a sample over the reading.

| Piece | File | Job |
| --- | --- | --- |
| `selectionToRead()`, `whatToRead()` | `09-speech.js` | What is read: the selection, else from the cursor's word, else from the top of what is on screen |
| `ReadingParagraph` | `09-speech.js` | One paragraph and the words said for it, whatever it came from |
| `speakSelection()` | `09-speech.js` | The one way to start |
| `stopReading()`, `holdReading()` | `09-speech.js` | The one way to stop, and to wait and go on (pause, the Voice Sampler) |
| `showParagraph()` | `09-speech.js` | The highlight, and bringing it into view |
| `HandleReadAloudMessage` | `TypoZen_ReadAloud.cs` | The page's requests. `IsReadAloudMessage` says which messages those are; the PDF's page is let through by it |
| `EndReadingOn(view)` | `TypoZen_ReadAloud.cs` | The page behind stops when another comes on screen |
| `ChooseVoice(id, name, narrator, sample)` | `TypoZen_Voices.cs` | The one way to choose a voice, from any menu, the picker or the sampler. Says a sample only when nothing is being read |
| `PlayVoiceSample(id, text)` | `TypoZen_Voices.cs` | The one way to hear a voice |
| `NarratorEngine` | `NarratorEngine.cs` | What differs between narrators: folder, port, voices, start-up time. The rest is written once and given one of these |

- **A new voice adds a case where speech is made** (`sendTTSPlay`, `PlayVoiceSample`), not a way to start, stop or choose.
- **A new narrator is a new `NarratorEngine`.** Code that asks which narrator it has is a second path.
- **The end of a play belongs to that play.** `TypoZen_TTS.PlayAsync` takes what to do when it ends or fails. As shared handlers, a sample's end was taken for the paragraph's, and starting to play wiped the failure handler just set.
- `one-path-selftest` checks the owners; `voice-choice-app` and `read-aloud-browser` check what is heard.

### Files and tabs: one path
Every kind of document (text, Markdown, book, Word, PDF, picture, HTML) is opened, shown, left and closed by the same routines. What differs by kind is in two places: `LoadTabFromDisk`, which reads it, and `ShowTab`, which puts it on screen. Until 0.33.7 text, books, PDFs and pictures each had a routine that left the old tab, set up the new one and swapped the views its own way, and most of the tab faults of 0.33.x were one of the four missing a step.

| Piece | File | Job |
| --- | --- | --- |
| `LoadFileFromPath(path)` | `TypoZen_Documents.cs` | The one way to open, from every menu, link, drop, the Library and Explorer. A file already open is shown, not read again over its edits |
| `LeaveTab()` | `TypoZen_Documents.cs` | Before anything replaces the document on screen: its text, caret and place are kept. False when the text could not be read, and then nothing moves |
| `ShowTab(tab)` | `TypoZen_Documents.cs` | Puts a tab on screen: `ShowText`, `ShowBook`, `ShowPdf` or `ShowNative`, and what follows for all of them. `RememberEnginePageSent` records the sent tab; `ConfirmEnginePageLoad` promotes it on `MsgLoadDone` |
| `SwitchToTab`, `NewTab`, `CloseTabAt`, `RemoveTab` | `TypoZen_Documents.cs` | Leave, choose the next tab, show it. `MayCloseTab` is the one question about unsaved text |
| `BeginTabOp()`, `EndTabOp()` | `TypoZen_Documents.cs` | Around all of those. A file asked for meanwhile waits, and opens as the last one ends |
| `ActiveTab()` | `TypoZen_Documents.cs` | The tab in front, or null |
| `DocumentMessages`, `GlobalMessages`, `DispatchPageMessage`, `HOST_MESSAGES`, `PAGE_COMMANDS` | `TypoZen_PageMessages.cs`, `03-shell.js` | What a page can tell the window (document-scoped messages centrally `|gen=`-gated); what the window can tell a page; and the commands it can give one (`cmd:`): a table each, one entry for a message |
| `ShowSurface(to)` | `TypoZen_Surfaces.cs` | Which of the four views is on screen (editor, PDF, picture or HTML, Library), its focus and its buttons |
| `EpubReader.Payload(…)` | `EpubReader.cs` | What the page is given for a book or a Word document |
| `documentLeaving()`, `handleOpenTab()` | `03-shell.js` | The page's side: the document before is cleared once, whatever comes next |
| `mountBook(at)` | `06-render-epub.js` | A book on the page, on opening and after a change of layout |
| `openDocument(what)` | `10-pdf.js` | A PDF read by PDF.js, for the page, the thumbnails and print |
| `lineBeingRead()` | `02-layout.js` | Where the reader is, in every mode and layout: the one record, written by `readerIsAt()` only, held through a change of view (`holdReadingPlace`) until the reader moves. `topLineOnScreen()` is only for what is said about the screen: progress, chapter, marks |
| `laterHere(fn, ms, how)`, `stillHere(how)` | `03-shell.js` | Anything put off that knows a place in this document: not done once another is on the page |
| `selectRange(range)`, `selectPoint(node, offset)`, `drawSelection(a, f)` | `04d-selection.js` | Select something, and record it: one step |
| `goToModelBlock(i, { line, noFocus, search })` | `06-render-epub.js` | The one way to go to a place: outline, search, marks, links, Return from Jump, ZenSeek |

- **A new kind of file adds a case to `LoadTabFromDisk` and `ShowTab`**, not a way to open.
- **After an `await`, ask again which tab is in front.** A PDF or a picture takes a moment to start, and the reader may have moved on: a picture came up over another tab that way.
- **An index into the tabs is used at once or not kept.** Hold the `DocTab`.
- **Single atomic `open_tab:` contract (2026-12-30).** All editor-surface tab opens (`new`, `text`, `book`, and `reuse`) travel as one JSON `open_tab:` message carrying `{ gen, kind, ext, mode, layout, profile, content, url, plain, dirty, resumeAt, caret, marks }`, built by `SendOpenTab` (`TypoZen_Documents.cs`) sharing `BuildLookJson` (`TypoZen_Prefs.cs`). The page executes it as a single abortable session (aborting any prior in-flight `AbortController` fetch) in strict order: `documentLeaving()` → fetch (if staged/book) → apply profile/mode/layout → mount with `resumeAt` → apply `marks` → `setTabCaret`/`applyTabCaret` → post `load_done|gen=`. This replaces the interleaved `pending_resume_at:`, `resume_at:`, `caret_at:`, `new_document`, `fetch_and_load*`, `load_content*`, and tab-open `marks_load:` messages. PDF tabs keep their separate `load_pdf:` surface message; live user toggles on an already-open tab still use `cmd:view_set:*`, `cmd:view_profile:`, and `marks_load:`.
- `one-path-selftest` checks the owners; `tabs-app`, `reopen-open-tab-app` and `session-restore-app` check what is seen.

### Settings: one list

| Where | Its job |
| --- | --- |
| `WindowPrefs` (`TypoZen_Prefs.cs`) | Every setting the window keeps, with its name in the file and its value when there is none. A new setting is one line here; reading, writing, Reset View Settings and Clear Stored Data follow from it |
| `SettingsFile` | Reads and writes a settings file, and keeps what it does not know |
| `PAGE_PREFS` (`02f-preferences.js`) | The page's settings. The app sends them as one message, `view_profile:`, however few changed |
| `TypoZen_Themes.cs` | `ReadThemes` reads, `ChangeThemes` saves, `ShowThemes` fills the menu and wears one |
| `TypoZen_Layout.cs` | The page's layout as one choice (`scroll`, `page`, `pages`, and `spreads` for a PDF): the toolbar's buttons, View > Layout, what each kind of tab may have, and what a tab remembers all go through it, as `view_set:layout:` |
| `DialogTheme.SegmentColours` | The menu bar's button groups in each theme: what a group is set in, the chosen button, and its words (at least 4.5:1) |
| `DialogTheme.SelectedAlpha` | How much accent a selected control is painted with, worked out for each theme so that all look equally strong (`SelectedStrength`). The toolbar, menus and dialogs use it; the page and the Library are told it (`--sel`). The sidebar's wide tabs and rows take 70% of it (`--accent-bg-wide`) |
| `DialogTheme.Quiet` | The colour of text that steps back: other tabs' names and the status bar (`TzMutedTextBrush`). 68% of the theme's text, taken further from the page where that would be hard to read (`Readable`, `QuietLeast`). Never fade text with an opacity instead: one share is not equally readable in every theme |
| `ClearItems()` (`TypoZen_Clear.cs`) | What Clear Stored Data offers: a line each, with what it removes. **From memory as well as the disk**, or the next save writes it back |

### Writing files: one path

`SafeFile` writes every file that matters: beside the old one, then swapped in, so a crash half-way leaves the old one whole. A file the
reader could miss is never written any other way; what TypoZen can make again (a book's unpacked copy, a flag) may be. The formats a document can be saved in are chosen before it, in `ChooseSaveFormat`.

### The keyboard and the layout: one owner each
**The keyboard.** What is typed goes to one thing at a time. In the page, `04f-keyboard.js` gives it: `keyboardTo(box)`, `keyboardToText()`, `returnFocusToText(panel)` when a panel closes, `keyboardOff(panel)`. Nothing else calls `focus()` or `blur()`. Where in the text the caret then is, is another job: `placeCaret` and `placeSelection`. In the window, `KeyboardToPage()` gives it to the page on screen, whichever that is. The window's own menus and dialogs use WPF's focus.

**The layout.** The page holds it, in `state.mode`, `state.columns` and `state.pageAdvance`, and only `setLayout()` (`01-core.js`) changes them. The class `two-col-layout` is drawn from it at once; `page-mode` says that pages have been laid out, which `syncPaginationClass` does. The page tells the window with one message, `view_state:`, once a change is complete. The window keeps what it was last told in `_viewMode`, `_viewColumns` and `_viewScroll` (`TypoZen_Layout.cs`), and works the rest out. A tab's own layout, to come back to, is `KeepLayout`'s.

### Errors: one door
Every fault ends as a `FAULT` line in `debug.log`, with where it was; the same one is written once, and nothing in Privacy Mode. The action that failed stops, and the window goes on.

| | In the page (`00-faults.js`, loaded first) | In the window (`Fault.cs`) |
| --- | --- | --- |
| Nothing caught it | The browser's own `error` and `unhandledrejection` events | `Program`'s handlers: a message, and automatic saving stops |
| Caught, and it should not have failed | `tzLogException(where, error)` | `Fault.Report(error)` |
| Failing is normal there | `tzMayFail("when", function, otherwise)` | `Fault.Expected("when", error)` |
| A document may be half changed | `tzDocumentSuspect(where, error)` | `Program.SuspectDocument()` |

The page needs no `catch` to be safe: the browser ends only the one event. The window does, because there an error that nothing catches turns automatic saving off. So the window's catches report and go on, and the page's went. `one-path-selftest` refuses a `catch` that does nothing with its error, and `fault-watch.mjs` fails any browser suite, random editing included, whose page reports a fault. The suites of the real app fail on a `FAULT` line in the log.

### Windows: one builder

`Dialogs.Make` gives a window its theme, owner and size, and `Dialogs.Fill` its body and buttons: the body scrolls and the buttons are always in
view. Text, headings, boxes, buttons and rows come from `Dialogs` too. `Dialogs.Accepted` shows it and gives whether it was agreed to,
`Dialogs.Ask` asks for one line of text, and `ThemedPrompt` is every message (Windows' own only before there is a window). A window with
more than one part is a class, with a method for each part; `NarratorDialog` was one function of 3,000 lines, which no test or
duplicate check could see into.

### The Word reader: one path

`DocxReader.cs` reads a `.docx` into the same payload as a book. Whatever is added to it goes through these:

| Function | Its job |
| --- | --- |
| `Inside(xr)` | Walk what is inside an element. No loop of its own over `xr.Read()` anywhere else |
| `ReadPart(…)` | Open one part of the file (styles, numbering, notes, a header) |
| `ReadBlock(…)` | A thing on lines of its own: in the body, a cell, a text box, a header, a content control |
| `ReadInline(…)` | A thing in a line: in a paragraph, a note, a link, a tracked insertion, a content control |
| `ParaLook` | What a style and a paragraph can both say |

`docx-reader-selftest` holds the output to `docx-expected.json`. For a change here, also compare the old and new exe on real Word files
with `docx-read.ps1`.

### Document model
`DocumentModel` holds one canonical raw Markdown string per block and is the **authority for save, tab sync and host serialization** — the DOM is a projection of it, not a peer.

In Live Preview each line also carries a rendered form, so the two must never disagree. The invariants that keep them honest:

- **`data-raw` is canonical.** Every edit path updates it in the same transaction as the DOM.
- **Flush before leaving.** The active block is written back before any save, tab switch, mode toggle or host pull.
- **No length heuristics.** Truth is never decided by "whichever copy is longer" — that rule silently reverted deletions on save, and it is gone.
- **Model indices, not DOM ordinals.** Under virtualization the first mounted block is not block 0, so formatting, undo, find and caret restore all resolve through model indices.
- **A whole-document mutation reads the model, not the mounted DOM.** `documentLines()` gives every line, on the page or not; a snapshot of the mounted `.block`s is only the ~99 on screen. Every index is a model index.
- **A model splice renumbers the mounted DOM.** `data-model-index` is not decoration: an edit in a line goes to the model line its element names. Inserting or removing a block shifts every row after it, so the attributes on already-mounted elements must move too — `insertBlockAfterIndex` / `removeBlockAt` / `removeBlockRange` call `shiftMountedModelIndices` for exactly that. Leave them stale and an edit goes to the _wrong_ row: a mid-document paste destroyed the line after the caret this way, and a cross-block delete lost an untouched line. Pages drawn ahead (`_warmPageChunk`) are dropped by the same change (`invalidateLineStarts`). Do not renumber a page window by DOM order. On a window that would stamp the visible range as 0..n, and the undo snapshot after a paste would write that page over the start of the file.
- **The document is never read back from the page as a whole.** Each edit changes the model line and its element together (`writeLine`, `readLineBack`). Until 2026-12-30 `syncMountedToModel()` copied every line on the page back by its number, on each scroll and save; one stale page wrote old text over new, with no error. `edit-fuzz-mixed` checks after every key that each line on the page is the document's line of that number.
- **A structural edit splices the height map, it does not discard it.** `invalidateHeights()` throws away every measurement taken so far, so the next `prefixHeight()` for a distant row is rebuilt from estimates and the viewport pin moves with the error — 1562px per pasted block on a 3769-block document. `spliceHeights` keeps every untouched row's real height.
- **Never keep an element across an edit.** A remount replaces every mounted one. Keep the line number and ask `lineOnPage(i)` again.
- **Ordinary notes are never virtualized.** Virtualization is for large documents only; normal writing gets the full WYSIWYG DOM.
- **Two Markdown mount modes only (2026-12-30):** full synchronous mount (`< 800` blocks and `< 120 KB`) or windowed/virtualized (`>= 800` blocks or `>= 120 KB`). Progressive paint and batched rAF creation are deleted.

### Books
A book is a second **document kind**, not a second document model. `DocumentModel.kind` is `'markdown'` or `'epub'`, and everything downstream branches on it rather than on a separate code path: search, the outline, the word count, page windowing and the column round trip are the same code for both.

| Piece | Where | Does |
| --- | --- | --- |
| `EpubReader.cs` | shell | Unzips to a cache folder, reads `container.xml` → OPF → spine, returns one JSON payload (`Payload`, which `DocxReader` uses too): title, author, assets base, stylesheets, TOC, documents. **No HTML processing at all.** |
| `loadBookPayload()` | page | Splits each spine document into blocks, builds the TOC, applies the book's CSS, mounts |
| `bookBlocksFromDocs()` | page | One block per top-level element of each `<body>`; also returns each block's owning document directory |
| `applyBookStyles()` | page | Scopes every rule to `#editor` and applies the four corrections listed under Highlights |
| `rewriteBookUrls()` | page | Resolves `src` / `href` / `xlink:href` **against the document the block came from** |

Two things about that last row, because both were wrong first:

- **An image href is relative to its own spine document, not to the book root.** One test book keeps documents in `OEBPS/Text/` and images in `OEBPS/Images/`, so its covers are `../Images/…`; the other is flat at the archive root and resolved correctly under a shared base by accident. A single assets base works for exactly one of them.
- **A cover is usually not an `<img>`.** Both test books wrap it in `<svg><image xlink:href="…"></svg>`, which no `img` rule and no `src` rewrite touches.

Two things make reopening a book cheap. `EpubReader` caches the assembled payload beside the extracted assets against the same stamp, so a reopen is a file read rather than a re-read and re-escape of every spine document. And `SyncActiveTabFromEditor` skips a book entirely: it is read-only, never dirty, never saved, and reloaded from the file rather than from `Content`, so pulling it was marshalling the whole book across the WebView bridge on every tab switch — 1,043,141 characters, which the page produces in 2 ms and the bridge takes six seconds to hand over.

A book's block `raw` is the publisher's markup, so `renderBlockPreview` sets it as HTML and returns before any of the Markdown renderer runs. The editor refuses to become editable while a book is open, `GetDirtyTabs()` skips `.epub` tabs, and `ReadTextFileDetect` returns empty for one — a book cannot be edited, marked dirty, or saved over.

### Page windowing
Pagination lays out the whole document, because the browser can only fragment content it has already laid out. That is correct and it is why an unwindowed 40,656-block omnibus put every block into one multi-column flow. `PageChunks` splits the document into fixed block ranges and lays out **one range at a time**.

**A book has no whole-book page total.** The footer is the unit on screen and the page within that unit, counted from the layout, not estimated. Dune reads "Chapter 4 of 48" and "Page 2 of 23". A unit is laid out whole: ranges are cut on unit boundaries (`bookRangeStarts`, `PageChunks.setBounds`) and every unit starts a page, so that count is exact. There is no `~` and no Go to page. The outline and the scrubber move through the book. The scrubber is position in the text, by words, with a mark at each chapter start and, in an omnibus, a taller mark at each novel. The status percentage is that same position.

A paginated Markdown document still has a whole-document page number. `PageChunks` keeps a per-range page count and the sums of those counts are the number on screen. Unmeasured ranges are estimated from pages-per-block and refined in **both directions** as ranges are laid out. A ratchet that only grew was tried and reverted: every unvisited range stayed at the seed and the total sat at about double the document. While any range is still estimated the total is marked `~` (`pageTotalIsApproximate`). The page you are on is measured. Block indices, not those page numbers, are what a column change and a resume use. The range on screen is measured exactly. A structural edit splices the map rather than discarding it, the same rule as the height map.

`PageChunks.size` is 800 blocks. It was 400, tuned on a Markdown fixture; measured on two real novels, the cost that matters is the page turn that crosses a range boundary and has to lay out the next one:

| Range size | In-range turn | Boundary crossing | Pages per range |
| ---------- | ------------- | ----------------- | --------------- |
| 200        | 1 ms          | 18 / 20 ms        | 7 / 16          |
| **800**    | **2 ms**      | **74 / 84 ms**    | **28 / 62**     |
| 1600       | 3 ms          | 201 / 172 ms      | 55 / 124        |

Amortised over the pages between crossings it is flat at every size, so the choice is the worst case a reader feels against how much of the book is laid out at once — which is also how far the editor's own scrollbar reaches.

**The scrubber exists because that scrollbar cannot reach the ends.** On a book it addresses position in the text. On a paginated document it addresses pages, and `PageMap.goto()` mounts the range a page falls in, so seeking anywhere is the same operation as turning a page. It seeks on release rather than on every input event, because a drag would otherwise mount a range per pixel of travel.

### Thresholds
Live constants in `TypoZen_Template.html`. Changing them changes which strategy a document gets, so they are listed here rather than left to be rediscovered:

| Constant | Default | Role |
| --- | --- | --- |
| `VIRT_MIN_BLOCKS` | 800 | Virtualize at or above this block count (unified with `PAGE_WINDOW_MIN_BLOCKS`) |
| `VIRT_MIN_CHARS` | 120 000 | Virtualize at or above ~120 KB |
| `overscan` | 40 | Blocks kept mounted above and below the viewport |
| `LARGE_DOC_CHARS` | 16 000 | Stats/preferences throttling only — **not** an open-mode or paint threshold |
| `PAGE_WINDOW_MIN_BLOCKS` | 800 | Page windowing engages at or above this block count |
| `PageChunks.size` | 800 | Blocks per laid-out range while paginated (measured — see Page windowing) |
| `PageChunks.perBlock` | 0.06 | Seed pages-per-block for ranges not yet measured |
| `PAGE_FOOT_RESERVE` | 26 px | Strip at the foot of a page for the numbers and the scrubber |
| `MaxRememberedBooks` | 64 | Reading positions kept in `book_positions.txt` |

`LARGE_DOC_CHARS` is **only** for stats/preferences throttling. It is no longer aliased from a historical `SOURCE_FIRST_CHARS` name — size does not choose Source vs Preview; document type does.

Which path a Preview load takes (collapsed from 5 modes to 2 on 2026-12-30):

| Condition | Path |
| --- | --- |
| blocks ≥ 800 **or** chars ≥ 120 KB | **Windowed / Virtualized** |
| blocks < 800 **and** chars < 120 KB | **Full synchronous mount** |

Don't lower the virtualization floor toward 16 KB without a deliberate product decision — ordinary notes are meant to stay full WYSIWYG.

### Editor engine
Preview is standalone vanilla JavaScript — no framework. Source is [CodeMirror 6](https://codemirror.net/), bundled into the app (`js/vendor/codemirror/`, built by `tools/Update-CodeMirror.ps1`), behind an adapter that gives the rest of the editor a textarea-like surface (`js/modules/01a-source.js`).

- **Custom snapshot undo/redo** (`HistoryManager`) rather than the fragile `contenteditable` undo stack, with byte- and step-capped history
- **2-stage Backspace** on list and heading prefixes — first press strips the marker, second merges blocks
- Precision join-point caret placement on merge and split
- Cross-boundary selection guard for multi-block delete
- **IME composition protection** — CJK and accent composition is never interrupted
- Plain-text-oriented paste; multi-line paste becomes clean blocks
- Horizontal rules: `---`, `***`, `___`, and spaced forms `- - -`, `* * *`, `_ _ _`

The reasoning behind these decisions — including the failure modes that motivated them — is preserved in [`docs/archive/`](docs/archive/). Those records are historical; this README describes what the code does now.

---
## Build
From the project folder:

```powershell
.\Build_TypoZen.ps1
```

- Uses **MSBuild** when available; otherwise compiles with **`CSharpCodeProvider`** (CodeDom) against the WebView2 DLLs beside the sources. The provider is used rather than `Add-Type` because `Add-Type` collapses every failure into one opaque message with no file or line.
- Output: `TypoZen.exe` in the project folder
- The core test suites run first, and any asked for with `-Also`; one that fails, fails the build (`docs/releasing.md`, "What to test")

**Compiled sources.** Listed in `TypoZen.csproj`; the main ones are below. The CodeDom path finds them by globbing **`*.cs` in the project folder** — so anything with that extension dropped beside them is compiled too. A throwaway experiment goes somewhere else, or gets another extension.

| Source | Holds |
| --- | --- |
| `TypoZen_App.cs` | `Program` (entry point, single-instance pipe, CLI, the fault log) and `TypoZenWindow`: the window, menus, saving, the session, and the messages to the page. About 11,700 lines |
| `TypoZen_*.cs` | Parts of the same window class, one job each: `Documents` (opening, leaving and showing a tab), `PageMessages` (what a page tells the window), `Surfaces` (which view is on screen), `Layout`, `TabStrip`, `StatusBar`, `ViewMenu`, `Library`, `Settings`, `Prefs`, `Themes`, `Clear`, `Recovery`, `PdfExport`, `PdfZoom`, `ReadAloud`, `Voices`, `VoiceSampler`, `TTS`, and `DebugCapture` (what the app tests ask the window, with `--debug` only) |
| `Fault.cs` | What a `catch` does with its error ("Errors: one door") |
| `Json.cs`, `SafeFile.cs`, `SettingsFile.cs`, `Folders.cs` | JSON read and written by hand (.NET's own reader stops at 2 MB); writing a file; the settings in one; the disk a folder uses, and showing it in File Explorer |
| `Dialogs.cs`, `DialogTheme.cs`, `ThemedPrompt.cs` | Every window of TypoZen's own. The larger ones have files of their own: `TypoZen_ThemeWindow.cs`, `ExtensionsDialog.cs`, `NarratorDialog*.cs` (a file a tab) |
| `TypoZen_FastStart.cs` | Fast Start: the copy that waits unseen after closing or sign-in, how a launch wakes it, the entry that starts it with Windows |
| `EpubReader.cs` | `EpubReader` — unzip, `container.xml` → OPF → spine, and the cached JSON payload. No HTML processing (see [Books](#books)) |
| `TypoZen_Launch.cs` | `LaunchRequest` — how a document was asked for: path plus ZenSeek's `--reader` / `--search` / `--line` / `--match-index` hints |

**Referenced assemblies.** Three DLLs sit beside the sources — `Microsoft.Web.WebView2.Core`, `Microsoft.Web.WebView2.WinForms` and `WebView2Loader`. The **WinForms** flavour only: the control is hosted in a `WindowsFormsHost`, nothing imports `Microsoft.Web.WebView2.Wpf`, and neither of the other two assemblies references it, so it is not shipped. The build fails with a named list if any is missing, and falls back to a sibling `Text Search` folder for the ones it cannot find. `TypoZen.ico` is passed as `/win32icon`. `TypoZen.csproj` describes the same build for MSBuild and Visual Studio — **keep it and `Build_TypoZen.ps1` in step**, since each carries its own copy of the reference list.

**PdfPig** (Save All Images in PDF, `PdfPictures.cs`) is ten more DLLs beside the sources, about 5.5 MB: PdfPig 0.1.16's .NET Framework 4.7.1 build (`UglyToad.PdfPig`, `.Core`, `.Fonts`, `.Tokenization`, `.Tokens`) and what it needs (`Microsoft.Bcl.HashCode`, `System.Memory`, `System.Buffers`, `System.Numerics.Vectors`, `System.Runtime.CompilerServices.Unsafe`), from nuget.org. Their versions match one another exactly, so no binding redirects are needed. The build compiles with the .NET Framework C# compiler, which cannot use `Span<T>`: use PdfPig's `RawMemory` and `TryGetBytesAsMemory`, never `RawBytes` or any `Span`-typed member. They are listed in `$pdfDlls` in both build scripts, in `tools/Build-Portable.ps1` and in `TypoZen.csproj`.

**Runtime assets** (edit without recompiling C#):

- `TypoZen.xaml` — shell and menus
- `TypoZen_Template.html` — page shell; loads CSS and the engine modules by reference
- `js/modules/` — editor engine (ordered classic scripts; see `js/modules/load-order.json`)
- `js/typozen.js` — **deprecated stub** that throws if loaded; do not edit
- `css/typozen.css` — editor styling
- `TypoZen_Themes.json` — themes
- `fonts/` — bundled typefaces, with `fonts/OFL.txt` (their licence travels with them)

The engine is ordered modules sharing one global scope (not ES modules), loaded as `js/modules/load-order.json` gives. Each has one concern; a file that takes on a second is split.

| Module | Concern |
| --- | --- |
| `00-faults.js` | Where every error in the page ends; the Library loads it too |
| `01-core.js`, `01a-source.js` | State and view selectors; Source's surface (CodeMirror) |
| `02-layout.js` | Pages, columns, page geometry and page windowing |
| `02a-find.js` | Find and Replace: the bar, the matches, showing them |
| `02b-search-panel.js` | The Search panel: the box, options, history, going back after a jump |
| `02g-search-results.js` | The Search panel's results: a row for each line with a match |
| `02c-marks.js` | Bookmarks, highlights and notes |
| `02d-popups.js` | The panels for a selected word and a link; the Add Link dialog |
| `02e-spelling.js` | Spell check |
| `02f-preferences.js` | What is kept between runs |
| `03-shell.js` | `onload`, themes, host commands |
| `04-lists.js` | List rules: parse, format, indent, renumber |
| `04a-lines.js` | Lines cut and joined, keeping their marks |
| `04b-reading-line.js` | The line the reader is on, kept when the view changes |
| `04c-history.js` | Undo and redo |
| `04d-selection.js` | The caret and selection: one record |
| `04e-view-caret.js` | The caret carried to another view, layout or tab |
| `04f-keyboard.js` | Who has the keyboard: the text, a box, a list or a dialog |
| `05-model.js` | `DocumentModel`, virtualization, loading |
| `05-images.js` | Pictures: loading, and what shows when one is missing |
| `05-page-keys.js` | Keys and the wheel that move the page, not the text |
| `05-blocks.js` | A line's element: made, drawn, read back |
| `05a-edit.js` | **The one way text changes** |
| `05b-keys.js` | What each editing key does |
| `05c-tables.js` | Tables |
| `05d-paste.js` | Copy, cut, paste, drop |
| `05e-marks.js` | Bold, italic, strike, code and links, in one line's text |
| `05f-format.js` | Format commands, for Preview and Source |
| `06-render-epub.js` | Markdown render, epub load, book links and styles |
| `07-stats-host.js` | Stats bar, outline, host sync, export |
| `08-code.js` | Fence syntax highlight (Highlight API only, not a code editor) |
| `09-speech.js` | Read Aloud: what to read, start, stop, hold, and the paragraph shown |
| `09a-read-bar.js` | The reading bar, and notices about speech |
| `09b-kokoro.js` | Kokoro: loading, making and playing its speech |
| `09c-narration-text.js` | Text made ready to be spoken: numbers, homographs, respellings |
| `09d-narration-cast.js` | Who is speaking, and in which voice |
| `09e-narration-plan.js` | A narrator's directions, and the text cut into batches |
| `09f-narrator.js` | Asking a narrator for its audio and playing it |
| `10-pdf.js`, `11-print-layout.js` | PDF; print |

Edit a module and reload — no bundler step for the app. Tests concat the same files via `tests/engine-source.mjs` / `tests/build-test-template.mjs`.

Rebuild after changing any `.cs` source. The build also parses `TypoZen.xaml` before compiling: it is loaded at runtime by `XamlReader`, so markup errors are invisible to the compiler and would otherwise surface as a crash on launch.

**Other scripts in the folder:** `Build_TypoZen.bat` (double-click wrapper for the build) · `Generate_Icon.ps1`. The build leaves `TypoZen.exe` in the project folder, where packaging and the tests take it from; to try it, run the copy in `bin\`.

**Not in source control, rebuilt on demand:** `TypoZen_Template.runtime.html` (stamped with `?v=` at launch so WebView2 cannot cache stale modules), `TypoZen_Template_Test.html` (the jsdom fixture, regenerated by `tests/build-test-template.mjs`), `obj/` (MSBuild intermediates), `TypoZen.pdb`, `%LocalAppData%\TypoZen_Cache\typozen_load\` (staged document and book payloads, swept after 5 minutes; under Privacy Mode an opaque TEMP folder instead), `%LocalAppData%\TypoZen_Cache\typozen_books\` (extracted book assets), `%LocalAppData%\TypoZen_Cache\debug.log`.

### Tests

[testing-strategy.md](testing-strategy.md) has every check and what it covers. `app-harness.mjs` drives the real `TypoZen.exe` on a hidden desktop, with a
profile of its own; everything else runs in headless Chrome or in Node.

```powershell
node tests\version-smoke.mjs        # 25 s at most, run by every build
node tests\run-gate.mjs             # the core checks, no window
node tests\run-gate.mjs --release   # a release's basic tests, 3 minutes at most
node tests\run-gate.mjs --hunt      # only when Ed asks: every random test, about 30 minutes
```

The 155 suites there were until 2026-12-27 are at git tag `archive/legacy-tests-2026-12-27`. Documents that name one mean that tag.

### Known issues and agent notes
Open defects and deliberate limitations: [docs/known-issues.md](docs/known-issues.md) — reproduced and characterised only (not bare suite names).

**Agents / other tools:** read [docs/for-agents.md](docs/for-agents.md) first — keyboard matrix, non-goals (no code editor revival, no inventing defects from suite noise), and where truth lives. Parked developer-editor work: [docs/developer-editor-analysis.md](docs/developer-editor-analysis.md).

### Debugging
A normal run logs only faults, the page's and the window's, and opens no port. To debug:

```powershell
.\bin\TypoZen.exe --debug "tests\large-scroll-mixed.md"
```

This turns on the page's telemetry channel (appending to `debug.log`) and opens the DevTools port the application harness attaches to.

### Startup profiling
Set `TYPOZEN_PERF` to write a startup timeline:

```powershell
$env:TYPOZEN_PERF = '1'        # this shell only — never set it persistently
.\bin\TypoZen.exe "some\file.md"
Get-Content "$env:LOCALAPPDATA\TypoZen_Cache_Portable\perf.log"
```

Marks are milliseconds from entry to `Main`; the log is appended, so delete it between runs.

---
### Developer & Diagnostic Tools

Errors always go to `debug.log` in TypoZen's data folder ("Errors: one door"). Started with `--debug`, TypoZen also writes there what the narrators, books and printing are doing, and answers the test hooks (`debug_…` messages) that the app suites use.

---

## Where TypoZen lives

### Program files

| Install type | Location |
|---|---|
| Installer (Inno Setup, per-user), the author's daily build | `%LocalAppData%\Programs\TypoZen\` |
| Portable zip | Wherever it's extracted |
| MSIX / Microsoft Store | `C:\Program Files\WindowsApps\<package>\` (read-only, managed by Windows) |

The app folder holds `TypoZen.exe`, the `WebView2` DLLs, `TypoZen_Template.html`, `css/`, `js/` (modules plus `vendor/`: CodeMirror, PDF.js, compromise), `fonts/`, and the shipped `TypoZen_Themes.json`. Nothing in it is written at run time.

### Profile / cache (per user)

`%LocalAppData%\TypoZen_Cache<suffix>\`. The suffix is `_Portable` for installer and portable builds and `_<PackageFamilyName>` for MSIX, where Windows redirects it into `%LocalAppData%\Packages\<PFN>\LocalCache\Local\`. You can override it with the profile-dir switch (`Program.ProfileDirOverride`); E2E runs use their own folder.

| Item | Purpose |
|---|---|
| `settings.json` | Host preferences, including per-document-type view prefs and last open folder |
| `window_state.json` | Window size, position, maximised state |
| `tabs_session.txt` | Open tabs for session restore |
| `recovery\` | Unsaved text kept against a crash, one file per tab (`TypoZen_Recovery.cs`). Absent after an ordinary exit |
| `library.json`, `library_covers\` | The Library's list of books and their covers |
| `recent_files.json` | File → Open Recent |
| `book_positions.txt` | Reading position per document |
| `pdf_zoom.txt` | Zoom set by hand, per PDF; a fitted PDF has no line |
| `bookmarks.txt` | Bookmarks |
| `user_words.txt`, `typozen_user.lex` | User dictionary / lexicon |
| `TypoZen_Themes.json` | User's custom themes (the shipped copy stays in the app folder) |
| `dictionaries/` | Installed spell-check dictionaries |
| `extensions/` | Installed extensions (File → Settings → Extensions) |
| `ocr/` | OCR data |
| `typozen_books/` | Extracted EPUB cache (served as `localbooks`) |
| `typozen_load/` | Temporary staged document bodies over 96 KB (served as `localload`); old ones are swept |
| `EBWebView/` | WebView2 browser profile |
| `debug.log` | Faults of the window and of the page, always; with `--debug`, what the page tells of its work too. Size-limited, and not written in Privacy Mode |
| `perf.log` | Only when timing the start (`TYPOZEN_PERF`) |
| Narrator folder (`QwenNarrator.RootDir`) | `narrator.json`, `presets.json`, `voices/`, `narration.log`, installer `install.log` |

Clear Stored Data, in Settings (`ClearItems`, `TypoZen_Clear.cs`), is how the user removes these one by one.
