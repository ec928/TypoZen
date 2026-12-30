# Known issues

Baseline inventory of **user-visible** residual risk for the current tree.

- **Open defects and planned work are in `docs/backlog.md`** -- the one list of what is
  still to do. This file keeps product limits (not to be "fixed"), product notes, and the
  history of fixed defects so a regression is recognised.
- Suite-only failures belong in the harness, not here. See `docs/for-agents.md`.
- Most tests named below are archived, at git tag `archive/legacy-tests-2026-12-27`.
- This file is the living record. Fixed entries older than `0.41.0` are archived in
  [`archive/known-issues-history-2026-12.md`](archive/known-issues-history-2026-12.md).
  Health reviews are archived snapshots of older trees (`docs/archive/`) and do not
  describe current state, whatever their own text says.

## Product limits (not defects — do not “fix” by inventing precision)

### A windowed Markdown file's page total is an estimate until it has been laid out — and says so

This limit is a paginated Markdown document under page windowing. A book does not use it.
A book's footer is the unit on screen and the page within that unit, counted from the
layout: "Chapter 4 of 48" and "Page 2 of 23". There is no `~` and no Go to page.

`PageChunks` measures only the ranges the reader has visited and infers the rest from
pages-per-block. So the total on a long Markdown file moves as it is read. Three rules
keep that honest rather than misleading:

- **It is marked.** The indicator reads `43 / ~264` and the Go To prompt says the total is
  an estimate, until every range has been measured. The page you are *on* is always exact.
- **It converges, in both directions.** Unmeasured ranges follow the refined pages-per-block
  as measurements come in, up or down. Making that a ratchet — "never take away a page the
  reader has been shown" — was tried and reverted: an estimate that cannot fall never
  converges, so every range the reader had not visited stayed at the seed (800 × 0.06 = 48
  pages) while the measured ones read 20, the total sat at more than double the document,
  and a column switch could not correct it. A figure that is honestly wrong both ways and
  settles beats one that is wrong in a flattering direction forever.
- **The end is exact.** Dragging the scrubber fully right seeks the last *block*, not the
  last estimated page — the end of a document is knowable without any estimate.

**User expectation:** on that Markdown file, the page you are on is right; the total is
marked `~` while it is still being learned, and is exact once the file has been read
through. Mark sidebar **p N** uses the same map and can lag until its range is real.

---

### What a book's own files can still get wrong

Measured across a 148-book library on 2026-09-27. None of it loses text.

- **A rule scoped under a container the block split removed.** Every top-level element is
  mounted in its own `.block`, and a wrapper `div` with many children is split into its
  children. `p + p`, `h2 + p` and a leading `:first-child` are translated across blocks
  (0.7.13); `div.poem p + p` is not, because the `div` may no longer be there and guessing
  would style the wrong text. Seen in one book (*Gods of Risk*, its poems).
- **A broken font file in the book itself.** *Alien: Covenant*'s `00007.ttf` (Univers
  italic) is refused by Chromium as invalid font data once unscrambled; its ten siblings
  load. That style falls back, as it would in any reader.

Not present in that library and not handled: DRM, fixed-layout (pre-paginated) books,
right-to-left or vertical text, EPUB 3 footnote markup, MathML, audio and video.

---

### Decided, leave as they are

- A file with mixed line endings is saved with whichever kind it has most of.
- A picture whose name is only mentioned in the text, not shown, stays in the `-assets` folder.

## Product notes (not defects)

### Spelling is not the bundled dictionary

`dictionary.tsv` / `thesaurus.tsv` are WordNet **Look up**. Preview spelling is
WPF’s dictionaries (English, French, German, Spanish). Source uses Chromium.
Books, PDFs and Reader are not checked.

---

## Fixed / mitigated (kept briefly so regressions are recognized)

### ArrowDown speed & deterministic Fault 1 test (0.41.11) -- **fixed**

- **Quadratic `rowsOf` & per-key `moveArrow` row walk (`05a-edit.js`, `05b-keys.js`, `tests/key-smoke-browser.mjs`):** replaced `range.selectNode(n)` with `selectNodeContents(n)` on text nodes and element `getClientRects()` on `IMG`/`BR` (fixing Blink's quadratic sibling-index walk from `audit-0.41.10`); deferred `rowsOf(block)` in `moveArrow` to suspicious vertical jumps/no-ops using signed `dy` and `Math.min(h0, h1) * 1.6`; passed `preRows` into `pointInRow` to avoid duplicate walks. On a ~30k-char heavily formatted paragraph (`1,000` bold, `1,000` italic, `1,000` code), `ArrowDown` dropped from `1,507.8 ms` first / `426.2 ms` median to **`85.7 ms` first / `10.6 ms` median** (`29k` unformatted: `8.4 ms` median; `4.4k` formatted: `7.1 ms` median).
- **Deterministic Fault 1 test (`tests/app-chaos-fuzz.mjs`):** replaced fixed `15/60 ms` `setTimeout`s with a `fetch` hold on the first `localload` request while switching to a picture tab and back. Verified to **fail red on `0.41.9` (`e2be3a8`, `passed=27 failed=1`)** and pass on `0.41.11` (`passed=28 failed=0`).

### Audit regressions & inline-format speed (0.41.10) -- **fixed**

- **Cross-file save race & untagged document messages (`TypoZen_App.cs`, `TypoZen_Documents.cs`, `TypoZen_PageMessages.cs`, `03-shell.js`):** split `_sentEngine*` (`RememberEnginePageSent`) from confirmed `_loadedEngine*` (`ConfirmEnginePageLoad` on `MsgLoadDone`), clear both on `InvalidateEnginePageLoad` / `MsgLoadFailed`, check both tab IDs in `SetTabText`, report untagged `DocumentMessages` via `Fault.Report`, and make `open_tab` `reuse` log + post `load_failed:reuse mismatch` instead of overwriting `__shownGen`.
- **Arrow navigation & tall-block scrolling (`05-blocks.js`, `05a-edit.js`, `05b-keys.js`):** unified browser-first `moveArrow` (removing blank-line skipping on Shift+arrows, table/fence branches, and adding a multi-column skipped-row guard excluding tables + null-`pointInLine` guard), `rowsOf`/`rowAt`/`pointInRow` (with numeric row index and `!rows.length`/`!at` guards), and caret-based `ensureCaretVisible` in Scroll and Pages modes.
- **Rich clipboard HTML on unmounted selections (`05a-edit.js`):** `selectionForClipboard` renders HTML from Markdown via `splitMarkdownToBlockRaws` + `createPreviewBlockEl` + `showSpacesInHtml` up to 10,000 blocks (falling back to plain Markdown above 10,000 blocks).
- **Numbered image paste requests & table-cell leading numbers (`05d-paste.js`, `03-shell.js`, `TypoZen_PageMessages.cs`, `TypoZen_App.cs`):** replaced FIFO `_pendingImageTargets` with `_picturesOnTheirWay` `Map` keyed by request number, tracked target block objects (chaining subsequent table pastes onto the newly inserted picture block), always replied `insert_image:<reqNum>:<path>` on failure or success, split `insert_image:` on the first colon only, and removed `|\d+\.\s+` from the `pasteLikeCtrlV` table-cell flatten regex.
- **10× bold/italic slowdown & small cleanups (`05e-marks.js`, `05-model.js`, `docs/archive/stability-audit-2026-12-30.md`):** replaced the quadratic `spans × len` loop in `plainAndMarksFromMarkdown` with a linear `Uint8Array` bitmask (`93,779`-char paragraph with 4,000 bold + 4,000 italic words runs `Ctrl+I` in `79.3 ms` in headless Chrome); removed redundant early `sourceEditor.scrollTop = 0;`; repaired all 9 control-character corruptions in `docs/archive/stability-audit-2026-12-30.md`.

### Single inline Markdown scanner (0.41.9) -- **fixed**

- **Unified inline Markdown parser (`05e-marks.js`, `06-render-epub.js`, `04e-view-caret.js`, `tests/one-path-selftest.mjs`):** replaced the three separate inline parsers (`parseInline`, `plainRangeToRawOffsets`, and DOM-based `plainAndMarksFromMarkdown`) with one raw-text scanner (`scanInlineMarkdown`) enforced by `one-path-selftest.mjs` (`44` single-owner jobs). `parseInline` emits HTML straight from spans using an active-tag stack (eliminating `@@TZCODE@@`/`@@TZTAG@@` placeholder collisions and keeping crossed emphasis+link spans clickable), `rawIndexOfVisible` fast-paths matching lengths, and format toggles no longer create throwaway DOM nodes. Also fixed a `rawDest` off-by-one (`+4`/`+3`) in image/link offset scanning. Verified against `0.41.8` across 301 real files (23,648 unique lines + `HOSTILE`): 0 diffs on real files, 32% faster rendering (`326.4 ms → 222.3 ms` over 5 passes), and 60% faster `plainAndMarksFromMarkdown` (`37.1 ms → 14.8 ms`).

### Design cleanups (0.41.8) -- **fixed**

- **Central page-to-host `|gen=` dispatch (`TypoZen_PageMessages.cs`, `TypoZen_App.cs`, `01-core.js`, `05-images.js`, `10-pdf.js`, `03-shell.js`):** split `PageMessages` into `DocumentMessages` (19 document-scoped messages, all centrally gated on `_docGen` via `DispatchPageMessage` with no untagged escape hatch) and `GlobalMessages` (46 global/window entries). Added generation checking to `tzHoldTyping(on, gen)` and cleared `_held` in `documentArrived()`. Captured `loadGen` at the start of `tzOpenPdf` so failures before `documentArrived()` still report with the right generation.
- **Unified arrow navigation (`05b-keys.js`, `04d-selection.js`):** replaced `arrowOffPicture`, `arrowOffPage`, `extendShiftPastBlankLine`, and `noteShiftStart` with one `moveArrow` rule covering vertical transitions (including tables, fenced code blocks with trailing newline handling, horizontal rules, blank lines when selecting, picture lines, and unmounted virtualized targets) and horizontal page-edge transitions while preserving column offset and selection anchor.
- **Event-driven scroll & external-find guards (`02-layout.js`, `03-shell.js`, `04b-reading-line.js`, `05-model.js`):** replaced `markProgrammaticScroll(ms)` / `getProgScrollUntil` with `_progScrolling` + `_progScrollSeq` (settled via 2 quiet animation frames + `scrollend`) and replaced `_externalFindActiveUntil` with `_externalFindPending` (cleared on match, reader move, document leave, or final attempt).

### Stabilization batch (2026-12-30) -- **fixed**

- **Rich paste & picture replacement (`05d-paste.js`):** multiline rich HTML pasted into a Markdown table cell now keeps its Markdown formatting and flattens newlines instead of discarding the HTML conversion; pasting over a selected picture replaces it instead of returning silently; `pasteLines` passes `reload: true` when pasted content includes fences or tables so surrounding structure re-splits cleanly; async `sendImageToHost` captures its paste target block index at paste time so moving the caret while the host saves does not insert at the new position.
- **Host / tab message & wake races (`TypoZen_PageMessages.cs`, `TypoZen_App.cs`, `TypoZen_DetachedTabs.cs`):** `MsgStats` moves `_isDirty` / `ArmAutosave()` behind the `_tabOpInProgress` and active-tab guard; `MsgViewState` gates on active surface (`fromPdf != ActiveIsPdf()`) so a late PDF `view_state:` cannot overwrite a Markdown tab; `MsgLoadDone` captures `DocTab` identity instead of `_activeTabIndex`; `HoldWake`/`WakeSoon` ordering is fixed so clicking a detached window never leaves it stuck behind a stale `_holdWake`.
- **Markdown mount strategies collapsed 5 → 2 (`05-model.js`, `05-blocks.js`):** `VIRT_MIN_BLOCKS` lowered from `2000` to `800`, deleting progressive paint and batched creation (`< 800` blocks and `< 120 KB` full synchronous mount; `>= 800` blocks or `>= 120 KB` windowed/virtualized).
- **Atomic `open_tab:` host ↔ page contract (`TypoZen_Documents.cs`, `03-shell.js`):** replaces interleaved tab-open messages (`pending_resume_at:`, `caret_at:`, `fetch_and_load*`, `new_document`, `load_content*`, `marks_load:`) with one abortable JSON payload executed in deterministic order.
- **Package D cleanups (`04c-history.js`, `04e-view-caret.js`, `05b-keys.js`, `05-model.js`, `selection-attack.mjs`):** Source-mode Undo/Redo updates CodeMirror lazily instead of reloading Preview; `placeViewCaretAfterLayout` uses `laterHere` instead of a blind `150 ms` timer; `typeTabAtCaret` wraps `Tab`/`Shift+Tab` mutations in `editStep`/`editInPlace`; dropped the unused 2nd param from `createPreviewBlockEl(raw, modelIndex)`; `selection-attack.mjs` imports `fault-watch.mjs` for system Chrome/Edge fallback and fault monitoring.

### The wrong side of a picture -- **fixed** (0.41.4)

A picture has no characters, so a place counted in characters cannot say which side of it it is. Making a callout of the words after a picture
took the picture into the selection, and Delete removed it; after Source and back, or a change of tab, what was typed after a picture came before it. The
place kept by a callout, and the one kept through the file (`rawOffsetOfVisible`, `visibleOffsetOfRaw`), now say how many pictures are before it. `key-smoke` tries every place.

### A highlight lost by Enter and Undo -- **fixed** (0.41.4)

Enter earlier in its line took the highlight along with its words (0.41.2), but Undo removed the line it was then on, and the highlight had none. It goes back
to a line that says what its line once said. With the same word on both halves, it stayed on the first, empty: it now goes where most of what was round it is.
Far into a long paragraph it did not follow at all, as a line is known by its first 72 characters (found by the review). And text put in on both sides of a highlight
within 300 ms made it cover all between the two (found by random editing). `key-smoke` has the first three.

### Spaces lost, again and again -- **fixed at the cause** (0.41.3)

HTML draws a run of spaces as one and drops one at an edge, so extra spaces were put on the page as no-break spaces, and about twenty places in the
code swapped them back. Whichever place was missed lost or changed spaces, and each report was fixed in its own place. The last one: a letter typed between two
spaces in `` `code` `` lost one of them. The page now shows a space as a space (`white-space: pre-wrap`), and the swapping is gone
(`architecture.md`, "Editing: one path"). A no-break space in the file stays one. `key-smoke`, in every build, types and deletes at every place in lines full of spaces.

### The window froze while a file was slow to come -- **fixed** (0.41.3)

A file that was only in OneDrive, or on a slow network drive, was read and written by the window itself when saving, reloading, starting up and closing. Measured with a
file held back 3 seconds at each opening: 9 seconds frozen on saving in 0.41.2, under 0.1 now. Every document is read by `ReadTextFileDetect`, which waits with the window alive (`OffThread`);
after two seconds the status bar says what is being waited for. A save to a drive that is away says so, and the text stays unsaved.
- **A file changed by another program was not noticed** while anything else in its folder was being written all the time (a download, a log).

### A letter typed at the start of a table cell after Undo was lost -- **fixed** (0.41.3)

Undo put the cursor between two cells, where nothing can be typed. `locateOffsetInBlock` gives a place in the next cell. `key-smoke`


## Preferences (not bugs)

- Search and Marks jumps share **`flashMarkFocus`**: a brief wash in the theme's text colour
  (`--arrive-bg`), not the marks' colour.

---


## If something still feels wrong

1. Reproduce once and look in `debug.log`.
2. Prefer a new entry here over reopening a “fixed” section without evidence.
3. Page-number drift on first pass through a huge book is the product limit above, not a
   regression of mark resolve or search jump.
