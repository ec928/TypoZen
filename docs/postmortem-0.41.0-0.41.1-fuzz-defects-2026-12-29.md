# Postmortem & Root-Cause Analysis: `v0.41.0` Release Gates & `0.41.1` Soak Defects (2026-12-29)

Detailed technical record of every defect surfaced during the `v0.41.0` release pipeline (`f220859`) and the subsequent post-release fuzz soaks resolved in `0.41.1` (`a5fee25`), written so a third-party reviewer can inspect both the specific bugs and the underlying architectural patterns without reconstructing git or test logs.

---

## 1. Timeline & Process Context

1. **`v0.41.0` release pipeline (`f220859`, 2026-12-28):**
   - After UI/UX changes landed (`0.40.14`–`0.40.19` plus settings layout/theme/scrubber work in `v0.41.0`), full release validation ran multiple randomized fuzz gates (`edit-fuzz-all` + `app-chaos-fuzz`).
   - **5 defects** surfaced across those release gates (one per long run). Because failures were fixed one at a time followed by full rebuild + multi-minute re-verification cycles, the release took **2 hours 14 minutes** end-to-end.
2. **Post-`v0.41.0` extra fuzz soak & `0.41.1` patch (`a5fee25`, 2026-12-29):**
   - Two additional 5-minute `edit-fuzz-all` runs (`24` total editing runs, `5,937` operations) plus randomized `app-chaos-fuzz --random 947664` runs uncovered **4 more defects**.
   - All 4 were diagnosed, fixed, verified across all suites (`Build_TypoZen.ps1` `8/8`, `reuse-review`, `version-smoke`, `Build-Portable.ps1`, `Build-Installer.ps1 -Quick`, and `app-chaos-fuzz --random 947664` `100 s` / `79` moves), and deployed locally as `TypoZen 0.41.1` (`TypoZen-Setup-0.41.1.exe`, verified `ALL RIGHT`).

---

## 2. Inventory of All 9 Defects

### Part A — Defects Surfaced in `v0.41.0` Release Gates (`f220859`)

> Summary table first, followed by full per-defect mechanism and fix breakdowns matching Part B.

| # | Defect | Root Cause | Files Fixed (`f220859`) |
|---|---|---|---|
| **1** | Find navigation → `_sel` selection desync | 4 `selectRange(...)` calls in Find omitted `rememberSelection(true)` | `js/modules/02a-find.js` |
| **2** | Browser native `historyUndo` / `historyRedo` mutating `#editor` | `onEditorKey` blocked `insertReplacementText` / `format`, not `historyUndo` / `historyRedo` | `js/modules/05b-keys.js` |
| **3** | Split inline spans losing formatting + whitespace lines treated as blank | `mergeAdjacentInline` lacked `tags`/`data-mark`/`PRE` guards and wasn't run in `blockHtmlToMarkdown`; `onlyBlankLineSelected` used `/[^\s\u200B]/` + `blockIsVisuallyEmpty` | `js/modules/04a-lines.js`, `js/modules/05-blocks.js`, `js/modules/05b-keys.js` |
| **4** | Paginated scroll leakage & spurious caret page-turns on restore | Programmatic caret restore ran scroll snapping in paginated mode and didn't suppress `selectionchange` page turns (`suppressCaretPageTurn`); `!placed` guard missing | `js/modules/04b-reading-line.js`, `js/modules/04d-selection.js`, `js/modules/04e-view-caret.js`, `js/modules/05b-keys.js` |
| **5** | Unchanged `applyViewState` relayout churn, uncancelled `_resumeAtRaf`, and Find overlay/menu click harnesses | `applyViewState` ran mode/save work even when already matching; `stopResuming()` didn't cancel `rAF`; test harness didn't avoid `#searchModeNotice` / `tzMenuCopyOrCut` | `js/modules/01-core.js`, `js/modules/03-shell.js`, `tests/controls-browser.mjs`, `tests/edit-fuzz-mixed.mjs` |

#### Defect 1: Find → selection model (`_sel`) desync (`js/modules/02a-find.js`)
- **What happened:** Jumping to a Find match moved the browser's DOM selection (`selectRange(...)`), so the highlight visually moved, but TypoZen's internal selection tracker (`_sel`) was not updated. Any subsequent edit or keyboard command that read `currentSelection()` / `_sel` acted on the pre-Find position instead of the active match.
- **Fix (`f220859`):** Added `rememberSelection(true);` immediately after every `selectRange(...)` call across all 4 Find navigation paths in `js/modules/02a-find.js` (`L156-160`, `L899-904`, `L1137-1143`, `L1300-1307`).
- **Why it works:** Synchronizing `_sel` with the DOM range on every Find jump keeps TypoZen's model selection authoritative regardless of how `selectRange` was triggered.

#### Defect 2: Chromium native `historyUndo` / `historyRedo` mutating DOM behind `HistoryManager` (`js/modules/05b-keys.js`)
- **What happened:** TypoZen implements undo/redo in JS via `HistoryManager`, rather than relying on `contenteditable`'s native undo stack (which doesn't know about `DocumentModel` / `data-raw` / virtualization). However, when undo/redo shortcuts were pressed in contexts where focus fell through to `#editor` (such as `Ctrl+Z` inside an empty Find box bubbling to `contenteditable`), Chromium fired native `beforeinput` events with `inputType === 'historyUndo'` or `'historyRedo'` and directly rewrote `#editor` DOM behind `HistoryManager`'s back.
- **Fix (`f220859`):** Extended the `beforeinput` guard at the top of `onEditorKey(e)` (`js/modules/05b-keys.js:L46-52`) from `/^(insertReplacementText|format)/` to `/^(insertReplacementText|format|historyUndo|historyRedo)/`, calling `e.preventDefault(); return;`.
- **Why it works:** Prevents Chromium from ever mutating `#editor` via its built-in undo buffer while leaving `HistoryManager`'s `Ctrl+Z`/`Ctrl+Y` handlers as the single undo/redo path.

#### Defect 3: Inline tag splitting on round-trip & false blank-line selection (`js/modules/04a-lines.js`, `05-blocks.js`, `05b-keys.js`)
- **What happened:** Two related editing/serialization faults:
  1. Adjacent inline DOM nodes split during editing (e.g., `<strong>a</strong><strong>b</strong>`, adjacent highlighted marks with differing `data-mark`, or nested tags such as `<strong><del>x</del></strong>`) could lose or corrupt delimiters or accidentally recurse into `<pre>` blocks during DOM cleanup.
  2. `onlyBlankLineSelected(k)` in `05b-keys.js` tested `/[^\s\u200B]/` on selected text and `blockIsVisuallyEmpty` on endpoints, misclassifying whitespace-only blocks (`data-raw` containing spaces/tabs) as structurally empty lines on `Shift+Down`.
- **Fix (`f220859`):**
  1. `mergeAdjacentInline(root, tags)` (`js/modules/04a-lines.js:L77-100`): added configurable `tags` filter, skipped merging spans whose `data-mark` attributes differ (`(a.getAttribute('data-mark') || '') !== (b.getAttribute('data-mark') || '')`), and stopped DOM traversal from descending into `<pre>` (`n.tagName !== 'PRE'`).
  2. `blockHtmlToMarkdown` (`js/modules/05-blocks.js:L429-435`): invoked `mergeAdjacentInline(clone, /^(STRONG|B|EM|I|DEL|S|STRIKE)$/)` on the cloned block before walking DOM children to emit Markdown.
  3. `onlyBlankLineSelected` (`js/modules/05b-keys.js:L118-125`): restricted whitespace ignore regex to `/[^\r\n\u200B\uFEFF]/` and matched endpoints strictly by `(b.getAttribute('data-raw') || '') === ''`.

#### Defect 4: Paginated vertical scroll leakage & spurious caret page-turns (`js/modules/04b-reading-line.js`, `04d-selection.js`, `04e-view-caret.js`, `05b-keys.js`)
- **What happened:**
  1. After restoring caret/reading line in `setFocusedBlock` / `restoreStickyDocumentLine` (`04b-reading-line.js`), scroll-into-view nudging ran even in paginated mode, altering `mainContainer.scrollTop` instead of keeping it locked at `0`.
  2. Programmatic caret placement (`startCaret()` in `04d-selection.js` and off-screen `placeHeldViewCaret()` in `04e-view-caret.js`) immediately triggered `selectionchange` page-turn logic, flipping a paginated document onto the next column right after opening or restoring a view.
  3. `rememberSelection` in `04d-selection.js` merged a freshly *placed* non-collapsed range with `was.drawn` (`!placed` guard was missing).
- **Fix (`f220859`):**
  - When `isPaginatedLayout()` is active in `04b-reading-line.js` (`L530-550`), forced `mainContainer.scrollTop = 0;` instead of calling `ensureModelBlockVisible` or vertical delta adjustments.
  - Added `suppressCaretPageTurn(ms)` (`_suppressCaretPageTurnUntil`) in `04d-selection.js` (`L204-228`, `L318-323`), invoked with `120 ms` in `startCaret()` and `!h.seen` in `placeHeldViewCaret()` (`04e-view-caret.js:L290-296`), and reset immediately via `suppressCaretPageTurn(0)` whenever the user presses `Arrow`/`Home`/`End`/`Page` keys (`05b-keys.js:L54`).
  - Guarded `was.drawn` extension with `!placed` (`04d-selection.js:L119`).

#### Defect 5: Redundant `applyViewState` work, uncancelled `_resumeAtRaf`, and test/overlay focus races (`js/modules/01-core.js`, `03-shell.js`, `tests/controls-browser.mjs`, `tests/edit-fuzz-mixed.mjs`)
- **What happened:**
  1. `applyViewState(next)` re-ran relayout setup and `scheduleSavePreferences()` even when target mode, columns, scroll mode, and CSS classes (`page-mode`, `tz-pages`) already matched state (though `book -> Preview` still needed `setEditorEditable` synced).
  2. `stopResuming()` in `03-shell.js` cleared `setTimeout` (`_resumeAtTimer`) but did not cancel the `requestAnimationFrame` path (`_resumeAtRaf`), leaving an already-loaded document's next-frame resume callback uncancelled on fast leave.
  3. In test infrastructure caught during gates: `tests/controls-browser.mjs` needed direct validation of `window.tzMenuCopyOrCut(isCut)` for Copy/Cut menus, and `tests/edit-fuzz-mixed.mjs`'s `pointSomewhere()` picked block coordinates overlapping `#searchModeNotice` (missing `#editor` and focusing Find/nothing instead).
- **Fix (`f220859`):**
  - Added early equality fast-path in `applyViewState` (`js/modules/01-core.js:L282-360`) that still updates `setEditorEditable` and echoes `view_state` while skipping relayout and preference writes (`if (changed) scheduleSavePreferences()`).
  - Tracked `_resumeAtRaf` and called `cancelAnimationFrame(_resumeAtRaf)` inside `stopResuming()` (`js/modules/03-shell.js:L11-82`).
  - Updated `tests/controls-browser.mjs` Copy/Cut checks and clamped `pointSomewhere()` coordinates inside the unobstructed viewport band (`top = Math.max(124, r.top + 8)`, `bot = Math.min(innerHeight - 70, r.bottom - 8)`) in `tests/edit-fuzz-mixed.mjs`.

---

### Part B — Defects Surfaced in Post-`v0.41.0` Fuzz Soaks & Fixed in `0.41.1` (`a5fee25`)

#### Defect 6: Multi-line bold prefix round-trip (`edit-fuzz-mixed.mjs pages 1391748261`)
- **Failure observed:** After 108 mixed editing operations (`edit-fuzz-all` soak 1), round-trip serialization failed:
  `Source round-trip changed the document: ["* runs on** end#p... -> ["* * runs on** end#p...`
- **What happened:**
  1. Preview renders bold text spanning multiple lines (`**runs\non** end`) by stamping `data-md-bold-pre="1"` / `data-md-bold-post="1"` onto continuation blocks and wrapping their DOM contents in synthetic `**` delimiters (`06-render-epub.js`).
  2. When `* ` was typed at `Home` of a `<p data-md-bold-pre="1">` block, `blockDomToMarkdown` originally stripped the synthetic `**` **after** `blockDomRebuild` had already run.
  3. Inside `blockDomRebuild`, `plain` began with `*** runs on**...`, whereas `data-raw` (updated after the first pass) began with `* runs on...`.
  4. The `prevList` check saw `* ` in `data-raw`, failed to find `* ` at index `0` of `plain` (blocked by the phantom `**`), and prepended a **second** `* ` → `* * runs on**...`.
- **Fix (`js/modules/05-blocks.js`):** Moved synthetic `data-md-bold-pre`/`data-md-bold-post` stripping (`unbold`) directly into `blockDomRebuild` **before** `parseListLine(plain)`, `_tzAsTyped`, `prevList`, heading, and blockquote prefix detection.
- **Verification:** `node tests/edit-fuzz-mixed.mjs pages 1391748261` passed (`108 operations, 0 problems`); `edit-fuzz-all` passed (`4 runs, 917 operations` and `4 runs, 651 operations` in installer gate).

#### Defect 7: Fullscreen exit WPF window size race (`app-chaos-fuzz.mjs --random 947664`)
- **Failure observed:**
  `the page area is not the size for one column (2520 x 1535, was 1206 x 896); after draft@0 > leave full screen`
- **What happened:** Exiting fullscreen via `ToggleFullscreen()` called `ApplyNotepadTitleChrome()`, which re-installed `WindowChrome` while `this.WindowState` was still `Maximized` and stacked duplicate `Loaded` handlers before `WindowState.Normal` restored window bounds.
- **Fix (`TypoZen_App.cs:11604-11621`):** Restored `if (!_maximizedBeforeFullscreen) this.WindowState = WindowState.Normal;` **before** setting `this.WindowStyle = WindowStyle.SingleBorderWindow; UpdateContentResizeInset(); UpdateMaximizeCaptionGlyph();`.

#### Defect 8: `Pages -> Scroll` layout switch dropped `_readingAnchor` (`app-chaos-fuzz.mjs --random 947664`)
- **Failure observed:**
  `another layout moved note (line 108, was 130 ... after at once note@108 > layout scroll)`
- **What happened:** On a 2-column spread, `_readingAnchor` held `130` (on the spread), while `currentReadingBlock()` returned `108` (top-left block of the spread). Switching from `Pages` to `Scroll` via `applyViewState` measured `currentReadingBlock()` instead of `lineBeingRead()`, discarding `_readingAnchor` (unlike `set_column_mode:` and `SnapshotActiveTabView`).
- **Fix (`js/modules/01-core.js:310-335`):** Updated `applyViewState` to read via `typeof lineBeingRead === 'function' ? lineBeingRead : currentReadingBlock`.

#### Defect 9: Outgoing Markdown progressive paint callback hijacked incoming `.epub` position (`app-chaos-fuzz.mjs --random 947664`)
- **Failure observed:** Seen in two forms during seed `947664`:
  - `word@6 > 2 Pages@6 > at once pdf > at once draft > at once pdf > at once code > at once word@6 > book`: `book did not come back at its place (line 381, was 0)`
  - `book@0 > Library@0 > leave full screen@0 > PageDown@8 > close and reopen book`: `book did not come back at its place (line 382, was 8)`
- **Exact forensic trace (`book_positions.txt` + wrapped JS calls during `reopen`):**
  1. Closing `book` (`alices-adventures-in-wonderland3.epub`, `800` blocks) via `tab:close` recorded `8` cleanly into `book_positions.txt` and switched the main window to the next docked tab (`note`, `use-note.md`), whose remembered block was `391`.
  2. Opening `use-note.md` triggered `loadMarkdownContent()` -> `startPaint()` -> `paintBlockPreviewsProgressive(paintGen, afterPaint)` (in `05-model.js`), queuing `requestAnimationFrame(step)`.
  3. Within `600 ms`, `open(book)` ran `ShowBook` -> `fetch_and_load_book:<url>|at=8` -> `loadBookPayload(payload, 8)` -> `goToModelBlock(8, { resume: true })` -> `goToPageHoldingBlock(8)`.
  4. **`window.__tzPaintGen` was only bumped inside `loadMarkdownContent()` and `finishLoadContent()`, NOT in `documentLeaving()` or `documentArrived()` (`03-shell.js`).**
  5. After `loadBookPayload` had already replaced `DocumentModel` and mounted `book` at block `8`, the orphaned `paintBlockPreviewsProgressive` `rAF` loop from `use-note.md` finished its batch, passed `if (paintGen !== window.__tzPaintGen) return;`, and executed `afterPaint()`:
     `goToModelBlock(391, { resume: true, noFocus: true })` (`05-model.js:1268`) — scrolling `Alice` to block `391` (`topLeftModelIndexTwoCol() == 382`).
- **Fix (`js/modules/03-shell.js:726-742`):** Bumped `window.__tzPaintGen = (window.__tzPaintGen || 0) + 1;` inside both `documentLeaving()` (cancelling outgoing work immediately when a replacement begins) and `documentArrived()` (covering direct `loadBookPayload` callers).
- **Verification:** Re-ran `node tests/app-chaos-fuzz.mjs --random 947664` (`RANDOM_SECONDS=100`): `79 random moves, 4 words typed`, `passed=1 failed=0 (114s)`.

---

## 3. Architectural Analysis: Root Classes & Open Surface

The 9 defects above compress into **3 recurring structural patterns**:

### Pattern 1: Dual Editor State Machine (`contenteditable` DOM vs. TypoZen Model)
*(Covers Defects 1, 2, 3, 6)*
- TypoZen intercepts browser editing on a live `contenteditable` surface and reconciles it with `DocumentModel` (`data-raw`), `_sel`, and `HistoryManager`.
- Bugs occur wherever either:
  - A browser-native mutation path isn't intercepted (`historyUndo`/`historyRedo` in `05b-keys.js`, `selectRange` callers forgetting `rememberSelection(true)` in `02a-find.js`), or
  - Preview convenience DOM (`<b>a</b><b>b</b>` splits, `data-md-bold-pre`/`post` synthetic `**` delimiters) leaks back into parser/prefix logic (`blockDomRebuild`, `blockHtmlToMarkdown`).
- **Status after `0.41.1`:** Defect 6 is fixed at the parser boundary (`blockDomRebuild`), and `data-md-bold-pre`/`post` are the only synthetic inline continuation attributes currently used. Future preview-only DOM decorations remain vulnerable unless always stripped inside `blockDomRebuild`.

### Pattern 2: Fragmented Async Cancellation Tokens Across Document Transitions
*(Covers Defects 4, 5 (`_resumeAtRaf`), 7, 9)*
- Switching tabs/modes spans WPF window state, WebView2 fetches, progressive Markdown chunk builds (`__tzPaintGen`), jump settling (`_gotoBlockGen` + `_gotoRecheckTimer`), resume polling (`_resumeAtTimer`/`_resumeAtRaf`), Find highlights, image rescans, and book idle text builders (`buildBookTextInIdle`).
- Instead of one single monotonic document-session token checked by all deferred `rAF` / `setTimeout` / idle callbacks, each subsystem maintains its own counter (`__docGen`, `__shownGen`, `__tzPaintGen`, `_gotoBlockGen`, `_externalFindGen`, `_caretDocGen`).
- **Status after `0.41.1`:** Moving `__tzPaintGen` invalidation into `documentLeaving()`/`documentArrived()` closes the Markdown→Book/PDF `05-model.js` progressive-paint leak completely. However, other subsystem callbacks (e.g., Find highlight timing in `02a-find.js`, idle workers in `06-render-epub.js`) still rely on local state checks rather than one shared document token.

### Pattern 3: Split Reading-Position API (`lineBeingRead()` vs. `currentReadingBlock()`)
*(Covers Defect 8 and recurrent layout/column anchor drift)*
- Two functions answer "where is the reader?":
  - `currentReadingBlock()` (`02-layout.js:1287`) returns the top-left visible block of the spread (used for "what starts at top-left right now").
  - `lineBeingRead()` (`02-layout.js:1258`) preserves `_readingAnchor` while that anchor remains visible on the current spread (preventing backwards/top-left decay across `1 Page ↔ 2 Pages ↔ Scroll`).
- **Status after `0.41.1`:** `applyViewState`, `set_column_mode:` (`03-shell.js:1935`), and `SnapshotActiveTabView` all use `lineBeingRead()`. Other sites still call `currentReadingBlock()` directly — including `stickyLine` initialization in `set_column_mode:` (`03-shell.js:1931`), `02c-marks.js:791`, `04b-reading-line.js:317`, `07-stats-host.js:869`, and `09-speech.js:246`.

---

## 4. Why These Passed Initial Core Tests (Test Gap Summary)

The 8 fast core suites (`~74 s`) test static invariants, single-feature flows, and scripted key/control sequences cleanly, so none of the 9 issues failed fast gates. They required:
1. Long multi-step random edit sequences hitting synthetic `data-md-bold-*` blocks (`edit-fuzz-mixed`), or
2. Sub-second interleaved multi-surface switches (`< 600 ms` between closing a book, loading a progressive Markdown tab, toggling fullscreen, and reopening the book) while previous `rAF` work was mid-flight (`app-chaos-fuzz`).

Adding deterministic regression cases for Defects 6–9 to the fast core suite would turn multi-minute probabilistic fuzz discoveries into `< 5 s` repeatable checks.
