# Reuse review

**Not kept since 0.41.1.** The list is given to the independent reviewer now.

What each release added, looked at one by one before it is built: is there already a function for this job? `docs/releasing.md`,
"What to test". The newest is first. `node tests/reuse-review.mjs` lists what is new and prints the heading.

## 0.41.1 since v0.41.0: 1 new, code bf828d30
- `unbold` inside `blockDomRebuild` (`js/modules/05-blocks.js`): single inner helper moving synthetic `data-md-bold-pre`/`data-md-bold-post` removal earlier (replacing the post-pass in `blockDomToMarkdown`) so list/heading/quote prefix checks never see synthetic `**` markers.

## 0.41.0 since v0.40.0: 126 new, code 27b1566f
- Added `suppressCaretPageTurn` in `js/modules/04d-selection.js` (one timer owner shared by `startCaret`, `placeHeldViewCaret`, and arrow/navigation keys in `05b-keys.js` to stop off-screen caret restores from turning paginated pages).

Tabs in windows of their own (`0.40.1`–`0.40.19`) plus Settings/chrome/scrubber/ePub polish (`0.41.0`). Audited all 125 new functions and listeners; two earlier repeats in detached tabs were removed (`HideTabDropMarker`, `NotifySurfacePainted`), and all new helpers have a single owner:

- `DetachedTabWindow`, `SurfaceSlot`, `MainSurfaceHost`, `MoveSurface`, `BuildPaletteFromTheme`, `DetachedTab` management (`HostOf`, `DetachTab`, `RedockTab`, `MoveTabInList`, etc.) — see detached-tab notes below.
- **Window chrome, status bar & scrubber (`TypoZen_App.cs`, `TypoZen_Settings.cs`, `TypoZen_PageMessages.cs`, `02-layout.js`, `03-shell.js`):**
  - `SetZenMode` separates temporary F12 full-chrome ZenMode from persistent `Settings → Window → Menu` (`_prefs.ChromeAutoHide`), reusing `SetChromeHidden`/`ApplyChromeVisibility`/`ChromeWatchTick`.
  - `SetBarMode`, `UpdateBottomAutoHide`, `TellPageWhatShows`, `applyScrubberMode` / `setScrubberShown` / `setScrubberMode` / passive bottom-band hover (`onScrubberAutoPointerMove`/`Leave`, `setScrubberAutoHover`/`scheduleScrubberAutoHide`) drive Status bar and Scrubber (`On | Auto-hide | Off`) without duplicate timers; `UpdateStatusBarBorder` draws the 1px divider on the active owner.
  - `SettingsChoices` adds the pillbox control helper in `TypoZen_Settings.cs`; `IsStatusChipMenuOpen` and `LblStatus_MouseLeftButtonUp` share chip-hover/save-reveal behavior.
  - `FormatRemainingMinutes`, `FormatMinutes`, `ResetBookStats`, `UpdateBookRemainingDisplay`, `ShouldShowBookProgress`, `SyncBookProgressVisibility`, `currentPageStatusText`: single host/page formatting path for remaining reading time and section/page status.
  - `bindPageScrubber`'s `mainContainer scroll` guard keeps paginated `#main-container` at `scrollTop = 0`.
- **Performance, ePubs & Source outline (`TypoZen_Documents.cs`, `TypoZen_DetachedTabs.cs`, `TypoZen_Surfaces.cs`, `03-shell.js`, `05-model.js`, `06-render-epub.js`, `07-stats-host.js`):**
  - `TryGetCachedStagedBookUrl`, `ClearStagedBook`, `CaptureOrReusePicture`, `MarkActiveSnapshotDirty`, `CurrentHostThemeKey`, `onSurfaceDirtyEvent` / `armSurfaceDirtyWatch`: single cache/invalidation path across docked and detached switches (`MiddleClickTab`, `MiddleClickAboveTab`, `KeyboardToPageWhenFree`, `scheduleRefitPages` + `resize`).
  - `syncModelFromSourceIfDirty`: single on-demand parse shared by save/marks/export instead of parsing Source on every keystroke.
  - `stampBlockId`, `parseChapterNumber`, `formatChapterUnitLabel`: shared HTML-split ID preservation and single chapter number/label formatter.
  - `isOutlinePaneVisible`, `flushOutlineIfDirty`, `setSidebarCollapsed`, `sourceOutlineKind`, `indentLevel`, `matchSourceSymbol`: table-driven Source outline replacing scattered visibility/regex checks.

*Earlier detached-tab detail (`0.40.0` draft, folded into `0.41.0`):*

- `DetachedTabWindow` and its parts (`MakeCaptionButton`, `UpdateTopLine`, `PointerOnTopLine`, `ToggleMaximized`, `UpdateMaximizeState`,
  `FadeTab`, `ApplyChromePalette`, `HookWindowMessages`, `ForceClose`, `StartNativeTitleDragIfMouseDown`): the window itself. It wears the
  main window's own button styles.
- `MakeSeeThrough`, `SolidPanel` (`OnPaintBackground`): the see-through line at its top. Nothing else in the app has one.
  `DwmSetWindowAttribute` is declared here as in `DialogTheme` and `TypoZen_FastStart`: a Windows declaration, not a job done again.
- `SurfaceSlot`, `MainSurfaceHost` (`InitMainSurfaceHost`, `ShowFrozen`, `AttachWebViewPanel`, `ScheduleRevealAfterFrame`, `RevealLiveSurface`,
  `LoadCoverBitmap`, `ReleaseCoverBitmap`): where the one page sits, or its picture. The main window and the detached ones use the same class.
- `MoveSurface` (`TargetHostPixels`, `NudgeActiveWebViewBounds`, `TakePicture`, `NotifySurfacePainted`): the one way the page goes to another
  window. `SetPageBackground`: the colour behind the page, set in one place for a theme and for a move.
- `TabLook`: one drawing of a tab for the strip and the detached window, taken out of the strip's own.
- `BuildPaletteFromTheme`: the colours worked out from a theme, taken out of `ApplyThemeChrome`, which calls it. `ApplyPaletteToMenu`,
  `TryApplyThemeToActiveDetachedOnly`, `ThemeWorn`, `ThemeForTab`: which window's colours. `Slate`: the first colours, before a theme.
- `HostOf`, `TabOn`, `ActiveHostWindow`, `IsActiveTabDetached`, `IsAnyDetachedWindowActive`, `DockedTabCount`: one question each, asked in many places.
- `PickNextDockedTab`, `EnsureAtLeastOneDockedTab`, `NoteDockedTabShown`: what the main window shows when its tab goes. The second makes its
  tab with `AddTab`.
- `DetachTab`, `RedockTab` (`CreateDetachedWindowFor`, `PlaceForDetached`): both wait their turn in the queue there was. `MoveTabInList` is shared.
- `HoldWake`, `HoldsWake`, `WakeSoon`, `WakeHost`, `ShowHost`, `ForShownTab`, `HostActivated`: which window gets the page. One route for a click,
  a wheel, Alt+Tab and the toolbar, ending in `SwitchToTab`. `KeyboardToPageWhenFree` calls `KeyboardToPage`.
- `HitTestMainTabStrip`, `HandleDetachedMoveHover`, `HandleDetachedMoveEnded`, `ClearRedockDropMarker`: docking by hand, with the strip's own
  `TabDropSlot` and `ShowTabDropMarker`. `HideTabDropMarker`: was written out in `EndTabDrag`.
- `ShowTabChipContextMenu`, `RefreshDetachedHeaders`, `RefreshDetachedTab`, `ResetDetachedWindowsToDefaults`, `CloseAllDetachedWindowsForExit`: the
  detached side of what the main window does in the same places.
- `EffectiveTabColumns`, `SyncMainWindowGeometryFor`: ask for a tab and call `FitWindowToTab`. `MaximizedOverhang`, `RestoreIfMinimized`: taken out
  of the main window's code, for any window.
- `ShowNothingFor`: the empty page for a book that could not be read, now for a PDF whose reader did not start too.
- `DebugDetached`, `MsgDebugDetached`: for the tests, as `DebugMenu` is.

## 0.40.0 since v0.33.9: 74 new, code 47b64f0a

Released as 0.40.0. About 740 lines fewer: the test code that only the archived tests used.

- `FitWindowToTab`: asks whether the tab is code, and calls `ApplyColumnWindowGeometry`, which does the work as it did for one column
  and two. Needed because two places ask: a tab being shown, and the window coming back from maximized.
- The Word pages' own `scroll` listener: they scroll in a box of their own, which nothing reported. It calls `reportBookPosition`, and
  `currentReadingBlock` now answers for them too, so a Word document's place is kept by the same path as a book's.
- `InWordPages`: the one question "is this a Word document in print layout", asked by the layout buttons, the tab's columns and the setting.
- `SetCaptionHeight`: the tab bar's height was set in three places, two of them wrong. The one there is now; `one-path-selftest` counts them.
- `UnlessOnPage`: every question to the page about a tab asks first whether the page shows it. Place, cursor and text shared no check before.
- `AboutShown` (window) and `postAboutDocument` (page): the document's number on a message, put on in one place and read in one. The place,
  the PDF's zoom and the recovery copy each had their own way of doing it, and the word count, "typing", marks, progress and heading had none.
- `documentArrived`: the other half of `documentLeaving`. A book, a text and a PDF each say here that they are on the page.
- `tzPdfUnreported`: the page a PDF was turned to and has not reported yet, asked when its tab is left. `tzPdfStats` has the page the status
  bar names, which in two pages is the right-hand one.
- `stopResuming`: the same lines were in three places, stopping the return to a place. `readerMoved`: the one place that says when the reader
  has taken over, for every page turn, jump, key, click and wheel. Only typing had one (`tabCaretOvertaken`), which also keeps the cursor.
- `CloseWindow`: the X, the Exit menu and the queue closed the window each on its own; not while it is closing already.
- `documentTextNow`: the document's text for the window. The question "is it edited" and the taking of the text each read it their own way.
- `holdTyping`: keys and drops held while a PDF starts or is written, when what is typed would be in no document. One message, `busy:`, for both.
- `compositionstart` has work to do now: an input method's first letter is a letter typed, with the same calls as any other.
- `marksMoved`, `markedLineChanged`: called from the two places where the model's lines move and change, so every edit is covered by one
  path. `settleMarksSoon`, `settleMarks`: the marks put right once typing pauses, with the matcher and the caret mapping there already were.
  `nameMarks`: written out in the load, needed by both. `markKey`: a line's words without its list number, for every comparison.
  `marksBeforeReread`, `marksNewDocument`: the text read into lines again, of the same document or another.
- `writePicturesInto` (`asData`): waits for a copy's pictures as printing does, and writes them into it.
- `tzForgetImages` was `tzForgetMissingImages`: it forgets all three lists, not one.
- `parts` (`end`) in `bookBlocksFromHtml`: the same loop was there twice; it keeps the container's own text now. `fileOf`: which file of a book.
- `WriteKept`, `LinesIfThere`: beside `ReadIfThere`, which the settings, marks, places, recent files and session now all read through.
- `OpenZip`: a Word file was opened in three places, none of which let Word have it open too.
- `hasSearchHits`: whether a key belongs to the search. Three key handlers and the results list each read the matches, out of date after an edit.
- `turnToPageOf`: three places each found an element's page and turned to it, and Find needed it too. One function for the four.
- `refitPages`, with its `resize` listener and `refitSoon`: the pages laid out for a new size, still on the line being read. It replaces two
  pieces of code that did this in two ways, one keeping the line and one the page number. `refitSoon` is the same call a frame later, for the
  size observer, which may not change sizes while it is reporting one.
- `lineBeingRead`: "the line gone to, else the top one" was written out in three places, and the two that keep a tab's place had only the top
  line. All five ask here now.
- `WaitsItsTurn`, `NextTabOp`: the queue there was for files only (`EnqueuePendingOpen`, `DrainPendingOpen`, both gone), made to take a click on a
  tab, Ctrl+Tab, Ctrl+N and closing as well, which were dropped.
- `SendInline`: the text in the message itself was sent from three places, each with "unsaved" in a second message. One now, in one message.
- `over` in `fetchDocument`: is this load still the one wanted, asked when it lands and when it fails.
- `showPlace`: `postBookProgress` and `postChapterLabel` together, for when Word's pages scroll or have just been laid out.
- `indexOf` in `highlightModelMatchInMountedDom`: a line's number, which Word's pages keep under another name. The same painter does both.
- `CarryBookmarksTo`: the lines a document's Save As had; a PDF's has them now too.
- `EditorPageFailed`, `LoadDeadPageAgain`: a page that crashed is loaded again by the start's own path, "ready", which skips the session.
- `WorkAreaAt`: the screen at a place, before the window has a handle; `WorkAreaOfWindow` needs one.
- `ToggleReading`, `EndReading`, `ReadingBook`: Start/Stop was sent from four places, each to the page on screen; which document is being read was
  taken from the one on screen in six.
- `StopBackground`: ends the casts being written unseen. Nothing could.
- `MainPart`, `NoteAnchor`, `ListStart`, `SymbolText` in the Word reader: each used by the Reader and Print Layout alike. `Glyph`: the table was inside
  `BulletMarkerClass`, which now asks it as well.
- `spaceBetween` (`box`): whether two pieces of a page's text have a gap between them, for the one search index.
- `marksSaved`, `rereadMarksSoon`: a bookmark's words in the file kept beside its words now, and Source's edits settled by the same function as Preview's.
- `listLineLike`: a new item in the marks and spacing of the one above, which Enter, Tab and paste each built.
- `partialCellMarkdown`: part of a cell copied as Markdown, with the serializer that saves it.
- `shownInCell`: a cell's text as drawn, for every offset taken in a cell. `boldRunsOn`: is this line drawn with bold from its neighbour.

- `SendToReader`: a command for the page that is reading, which the Library may cover; `SendMsg` is for the page on screen and drops it there.
- `drawnToText`, `textToDrawn`: a PDF's printed letters against its text, once in each direction, for highlights, search and selecting alike.
- `TabSymbolFor`: draws the symbol `TabGlyph` names, which was in `TabChip`; the code symbol is a shape, not a letter.

## 0.33.9 since v0.33.8: 85 new, code 1dcd63bf

Code health plan Steps 1, 2, and 4 plus follow-up audit fixes (`81ff529` through `bb7d952`). All 85 additions were audited against existing owners; none duplicates an existing job:

- **Errors — one door (`Fault.cs`, `00-faults.js`, `TypoZen_App.cs`):** `Fault.Report` (with `[CallerFilePath]` basename + exception type dedupe) and `Fault.Expected` replace ~620 silent C# catches; `tzDocumentSuspect`, `tzMayFail`, `tzKeep`, and global `error`/`unhandledrejection` listeners replace ~800 silent JS catches; `Program.SuspectDocument` disables automatic writes after a page or host fault; `PageScript` wraps embedded host-to-page JS pulls so failures report via `tzLogException`.
- **Single owners for keyboard & layout (`04f-keyboard.js`, `01-core.js`, `TypoZen_Layout.cs`, `TypoZen_Surfaces.cs`):** `keyboardToText`, `keyboardTo` (`give`/`again`), `keyboardOff`, `textBoxInUse`, and `KeyboardToPage` unify 43 scattered focus calls (with `_sidebarPinned` deleted in favor of `_sidebarOpen`); `setLayout`, `ShowMode`, and `ShowColumns` unify layout state; `SendToPageWithKeyboard` and `AttachNavigationGuards` replace inline navigation/focus boilerplate.
- **Message tables (`TypoZen_PageMessages.cs`, `03-shell.js`):** `PageMessageName` + 51 `Msg*` handlers extract the 1,064-line `OnPageMessage` switch into a table; `entryFor` + `HOST_MESSAGES` + `PAGE_COMMANDS` unify host→page dispatch (including the 22 previously split `cmd:` handlers).
- **Small shared utilities:** `Folders.DeleteFolder`/`MakeEmpty`/`SweepTemp` replace repeated cleanup loops; `tzDecodeUrl` (`01-core.js`) centralizes safe `decodeURIComponent`; `searchAgainNow` (`02a-find.js`) flushes pending debounced re-search before `findStep`; `viewFlagsChanged` (`03-shell.js`) pairs `postViewFlags` + `scheduleSavePreferences`; `nearestOnScreen` (`04d-selection.js`) unifies nearest block and nearest table-cell lookup for PageDown/PageUp.

## 0.33.8 since v0.33.7: 61 new, code af66bed4

The search results have a file of their own (`02g-search-results.js`), and so have the layouts (`TypoZen_Layout.cs`) and the tab
strip (`TypoZen_TabStrip.cs`, moved out of `TypoZen_App.cs`, which went from 13,374 lines to about 12,790).

**Found to repeat something, and joined in this review:**

| Was twice | Now |
| --- | --- |
| sharing a width among names so that short ones stay whole: the status bar's and the tabs' | `ShareOfRoom` |
| measuring a name before it is drawn: the status bar's and the tabs' | `WholeWidth` |

**Joined while it was made:** the four layouts, their buttons and their menu rows are one table (`Layouts`), with one place that
chooses, keeps and shows them; the colours of the menu bar's groups are one rule for every theme (`SegmentColours`); quiet text is
one colour (`Quiet`), not an opacity set in eight places; the text of a line as Preview shows it is one function for search results
and marks' names (`shownTextOfLine`).

**And while looking for faults:** Source searched again after an edit and Preview did not; both use `searchAgainSoon` now.

**Left at the release, done since:** `resolveViewState` took `columns` and `scroll`, which only the tests asked for. It takes `mode` and `layout`
now; the tests set a layout with `tests/layouts.mjs`. Six tests each had their own "go to a line and click it", after a fixed wait: `goToLine` in
`tests/settle.mjs`.

## 0.33.7 since v0.33.6: 464 new, code 89fa5c72

New code is what replaced the old paths, so most of this is one new function in the place of several. The page went from
41,416 lines to about 32,700, and the app from 42,809 to about 37,400.

**Found to repeat something, and deleted in this review:**

| Was new | Already done by |
| --- | --- |
| `tellHost` (`09-speech.js`), 13 uses | `postMsg` (`03-shell.js`) |
| `caretToJumpTarget` (`02b-search-panel.js`) | `placeCaret` (`05a-edit.js`) |
| `clearFindPaint` (`10-pdf.js`) | `clearFindHighlights` (`02a-find.js`) |
| the loop in `renumberMovedItem` (`04-lists.js`) | now `numberAbove`, shared with `renumberOrderedLinesBelow` |
| saving the folder in the Open window (`TypoZen_App.cs`) | `RememberOpenFolder` (`TypoZen_Documents.cs`) |
| `JsonStr` twice, `JsonEscape`, `EscapeJsonString`, an unescape inside `ExtractJsonStringArray` | `Json.cs` |
| `MapDocumentFolder`, `MapNativeFolder` | `MapFolderOf` |
| the end of `ReadToPayload` in `EpubReader` and `DocxReader`, and their cache clearing | `EpubReader.Payload`, `EpubReader.PruneOldBooks` |
| in `DocxReader`: the same walk through an element about 30 times, opening a part 8 times, what a line can hold 3 times, what a page or cell can hold twice, pictures, colours, list markers and background jobs twice each | `Inside`, `ReadPart`, `ReadInline`, `ReadBlock`, `AddImage`, `ColourInside`, `MarkerClass`, `InBackground` |
| `modelIndexAtViewportCenter`, `currentReadingBlockIndex`, and a third inside the view switch | `currentReadingBlock` (`02-layout.js`) |
| `SizeOfDir` (`TypoZen_Clear.cs`), `SizeOf` (`Extensions.cs`), and the same loop in `TypoZen_App.cs` and `QwenInstaller.cs` | `Folders.Size` |
| showing a file or folder in File Explorer, eleven times | `Folders.Show` |
| two ways to delete a file quietly | `SafeFile.Delete` |
| in the Extensions window: a card for downloads, one for narrators and one for online voices, and two ways to install | `Add`, `AddFrame`, `Install` (`ExtensionsDialog.cs`) |
| in Narrator Manager: playing a rendered piece, selecting a voice, the cast's rows, starting Smart Cast, a shaded box, twice or three times each | `PlayRendered`, `SelectVoice`, `TakeCastRows`, one `press`, `Card` |
| about 30 JSON readers of their own | `Json.Read`, `Json.Text` |
| in `05e-marks.js`: growing a range over marks, its words without the end spaces, splitting a link or code, each two or three times | `growOverSpans`, `rawOfWords`, `cutFromSpan` |
| putting marks round words, eight times | `markWords` (`05-blocks.js`) |
| in Find: going to a match, gathering a page's text, taking the selection as the query, twice each | `showCurrentMatch`, `textIndex`, `selectionAsQuery` |
| opening the sidebar on a tab, four times | `openSidebarOn` |
| drawing a range of lines, in `05-model.js` and `06-render-epub.js` | `blocksFragment` |
| counting printed pages twice; a book's selectors twice; the end of a string or word in the code colours | `numberedPages`, `bookCombinators`, `stringEnd`, `runEnd` |
| in the app: launch options, a book's contents list, a file kept inside its folder, a link's file | `TakesValue`, `Nested`, `InsideDir`, `LinkedFile` |
| four allow-lists written as ladders of `if` | `StartsWithAny` and a list each |
| the theme drop-down the window no longer has | `_currentThemeIndex` |

**Kept, and why.** Each group is one job with one owner; `one-path-selftest` holds most of them to it.

- **`TypoZen_Documents.cs`** (all): one way to open, leave, show and close a tab. Replaces about 30 routines of `TypoZen_App.cs`.
  `ShowText`, `ShowBook`, `ShowPdf` and `ShowNative` are what differs by kind, called by `ShowTab` only. `TellOpenFailed` is the
  message of a file that will not open, silent under test; the other message boxes ask something.
- **`TypoZen_Surfaces.cs`** (all): which view is on screen. `ActiveSurfaceView` is the view seen and `CoreOnScreen` the page messages go to,
  which differ behind the Library and a picture.
- **`TypoZen_Library.cs`**: `UncoverActiveTab` takes the Library away without showing anything, for a switch about to show another tab;
  `ShowActiveTabAgain` is that and the tab behind it.
- **`DocxReader.cs`**: `ParaLook` is what a style and a paragraph can both say, read once for both; `ReadFmt` picks between the two property
  groups. `ReadPart` finds a part by name and forgives a damaged one, or takes the main document, whose damage must show.
- **`TypoZen_ReadAloud.cs`, `TypoZen_Voices.cs`, `TypoZen_VoiceSampler.cs`, `NarratorEngine.cs`**: moved out of the window's file and made one
  per job. Two narrators had a class each; `NarratorEngine` holds what differs. `Later` is `Dispatcher.BeginInvoke` that survives the window
  closing.
- **`DialogTheme.OkCancel`**: the two buttons four windows each built. **`DebugPress`**: a real key press, for the app tests.
- **`02-layout.js`**: `lineOnPage` (a line's element) and `lineInView` (is it on screen) replace dozens of queries.
- **`03-shell.js`**: `documentLeaving`, `loadSpec` and `fetchDocument` replace a copy for text and one for books.
- **`04c-history.js`, `04d-selection.js`, `05a-edit.js`, `05b-keys.js`**: editing (`architecture.md`, "Editing: one path"). Looked at for overlap:
  `placeCaret` takes a line number and draws the line if it has to, `putCaretInLine` takes its element and is called by `placeCaret` and
  `stepOffRule`; `drawSelection` selects between two points on the page, `placeSelection` does it after the text has changed, in Preview or
  Source, through the other two. `currentSelection` is the record, `multiLineSelection` what a delete needs of it.
- **`04-lists.js`**: `renumberOrderedLinesBelow` closes a gap and `renumberFrom` pushes numbers on past an item put in. They stop on
  opposite conditions, and one with a switch for that reads worse than two of eight lines.
- **`04a-lines.js`, `05c-tables.js`, `05d-paste.js`, `05e-marks.js`, `05f-format.js`**: the rules. Each works out lines and hands them to `applyEdit`.
  `pasteInLine` is a paste of words, `pasteLines` of whole lines. `rangeIsMarked` asks, `markedBody` does.
- **`05-model.js`** `partIsOnPage`: the end of loading a long document, written twice before. **`05-page-keys.js`**: the overwrite key's listeners,
  moved with it.
- **`06-render-epub.js`**: `showBookView` and `mountBook`, for opening a book and for laying it out again.
- **`09-speech.js` to `09f-narrator.js`**: Read Aloud (`architecture.md`, "Read Aloud: one path"). `silence` ends the sound and
  `stopReading` the reading; `silenceKokoro`, `stopNarrating` and `cancelRender` are the parts of those that belong to one kind of voice.
- **`10-pdf.js`**: `openDocument` for three copies, and `showBand`, `bandRange` and `drawBand` for the two bands (reading, and a place jumped to).

- **`SettingsFile.cs`, `TypoZen_Prefs.cs`, `TypoZen_Themes.cs`, `TypoZen_Clear.cs`, `TypoZen_PdfExport.cs`** (all): one list each for settings, themes,
  what can be cleared and an export's choices. `ShowThemes` fills the menu, `WearFrom` also tells the pages and keeps the choice.
- **`SafeFile.cs`**: `Write`, `Copy` and `Make` differ in where the new file comes from, and end in the same `Swap`.
- **`Dialogs.cs`** (all): the pieces of a window. **`NarratorDialog*.cs`**: one function of 3,000 lines cut into its steps. `Build…` makes what is seen
  and `Watch…` says what it does, in the order they always ran.
- **`WavFile.cs`, `SoundRecorder.cs`, `Folders.cs`**: moved out of `NarratorDialog.cs` and `Extensions.cs`.

**Checked:** the 25 smaller copies older than this release, joined last, were run old against new: 60,000 random lines formatted, 36,000 code
lines, 12,000 selectors, 3,000 pastes, the six test books and 19 sets of launch options, with no difference.
