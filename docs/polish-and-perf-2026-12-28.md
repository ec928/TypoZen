# Polish & Performance Pass (2026-12-28)

Six concrete reliability, UX, and performance improvements identified during the `0.40.7`–`0.40.11` work. **Status: All 6 implemented and verified in `0.40.12`.**

## 1. Two deterministic fuzz bugs — Done
- **Bookmark/mark drift after rapid multi-block edits in Pages mode** (`node tests/edit-fuzz.mjs pages 1935128936`):
  Fixed in `js/modules/02c-marks.js` (`settleMarks()`): release a mark's stale `m.block` slot when its own line was deleted and an unresolved mark's line shifted into that index, preventing highlight span shrinkage (`L1425` → `[L14]`). Verified: `98 operations, 0 problems`.
- **Lost caret after `Find "zz" then click`** (`node tests/edit-fuzz-mixed.mjs pages 1633318420`):
  Fixed two issues: (1) `js/modules/02a-find.js` (`runFind`, `focusFindInput`) never yanks focus back to `#findInput` if the user has already clicked into `#editor` / Source while a debounced search ran; (2) `tests/edit-fuzz-mixed.mjs` (`pointSomewhere()`) scans past blocks covered by `#searchModeNotice` instead of skipping the click and leaving focus inside `#findInput`. Verified: `54 operations, 0 problems`.

## 2. Language-aware Source outline & active-symbol tracking — Done
- Gated `buildOutline()` (`js/modules/07-stats-host.js`) by `state.docExt` (`markdown`, `markup`, `json`, `python`, `script`, `code`) via a data-driven rule table (`matchSourceSymbol`):
  - C#/JS/TS/Go/Rust/Kotlin/Java/C++ files skip comments and `#` directives, never match embedded XAML/HTML tags (`<Border>`), and exclude assignment expressions (`= ...(`).
  - PowerShell/Bash/Python skip `#` comments and extract functions/classes cleanly.
  - Markdown Source outline skips `#` lines inside fenced code blocks.
  - XML/XAML/HTML files extract named and structural tags with indentation hierarchy.
- Stamped `data-line` on Source outline items and updated `syncOutlineSelection()` to track and highlight the active symbol as the caret moves or jumps.

## 3. Eliminate continuous 60ms `_chromeWatch` polling for default `Scrubber = Auto-hide` — Done
- Removed `_prefs.Scrubber == "auto"` from `ChromeWatchNeeded` (`TypoZen_App.cs`) so the 60ms `DispatcherTimer` stays stopped in the default desktop layout (`StatusBar = On`/`Off`, `Scrubber = Auto-hide`, main window).
- Added `scrubber_auto_idle` and `scrubber_auto_off` commands (`TypoZen_App.cs`, `js/modules/03-shell.js`) that drive bottom-band hover reveal and 400ms hide via passive `pointermove` / `pointerleave` listeners inside the page (preserving drag capture), while C# `_chromeWatch` continues handling Zen, detached windows, and `StatusBar = Auto-hide`.

## 4. Avoid re-reading & re-staging ePubs on every tab / window switch — Done
- Added cached staged book fields (`StagedBookUrl`, `StagedBookFile`, `StagedBookHost`, `StagedBookLoadHost`, `StagedBookWriteTimeUtc`, `StagedBookLength`) on `DocTab` (`TypoZen_App.cs`) and `TryGetCachedStagedBookUrl()` (`TypoZen_Documents.cs`).
- Switching back to an already-open ePub/Docx tab or detached window reuses the staged URL directly when the file's mtime/size, Privacy Mode hosts, and staged file are unchanged, skipping `ReadBook()`, `.Replace()`, and disk staging. Protected active tabs' staged files from mid-session `PruneLoadStageDir` cleanup, while still pruning on shutdown and invalidating on `EmptyPrivateLoadDir` / `TryRestageFailedTab`.

## 5. Avoid redundant synchronous `TakePicture()` stalls on cross-window switches — Done
- Stored `TabId`, `ThemeKey`, and `ZoomFactor` on `SurfacePicture` and retained `LastPicture` on `SurfaceSlot` (`DetachedTabWindow.cs`).
- Added `CaptureOrReusePicture()` (`TypoZen_DetachedTabs.cs`) and one-shot passive interaction watching (`cmd:watch_surface_dirty` → `surface_dirty` in `js/modules/03-shell.js`). When switching away from an unchanged `Engine`/`Book` window (same tab, viewport DIP size, theme, zoom, and no page interaction or position/sidebar change), the existing `SurfacePicture` is reused in 0 ms instead of blocking on a 500 ms synchronous `CapturePreviewAsync` round-trip.

## 6. Defer Source outline rebuilds while the sidebar is collapsed & batch DOM writes — Done
- Added `_outlineDirty`, `isOutlinePaneVisible()`, and `flushOutlineIfDirty()` (`js/modules/07-stats-host.js`, `js/modules/03-shell.js`, `js/modules/02f-preferences.js`) so Source outline scanning is skipped while the sidebar is collapsed or on another tab and flushed synchronously on reveal.
- Batched all outline DOM insertions in `buildOutline()` through a single `DocumentFragment`.


---

# Part 2 — Source Typing, Line-Offset Cache, ePub Anchors & Tab Close (`0.40.13`)

Six additional performance and polish items identified in a follow-up code audit. **Status: All 6 implemented and verified in `0.40.13`.**

## 7. Defer full-file Markdown re-parsing & debounce stats during Source typing (`js/modules/03-shell.js`, `js/modules/05-model.js`, `js/modules/06-render-epub.js`, `js/modules/02c-marks.js`, `js/modules/07-stats-host.js`) — Done
- Source `input` now sets `_sourceModelDirty = true` and calls debounced `updateStats(true)` instead of running synchronous `DocumentModel.fromMarkdown(sourceEditor.value)` and `updateStatsNow()` on every keypress.
- Added `syncModelFromSourceIfDirty()` called on demand by `getMarkdownContent({ flushActive: true })`, `rereadMarksSoon()`, `markTargetBlock()`, and `generateExportHtml()`, and avoided forcing a model lookup when clicking Source outline items.

## 8. Guard CodeMirror `nowrap` `MutationObserver` against unrelated body classes (`js/modules/01a-source.js`) — Done
- Cached `lastNowrap = document.body.classList.contains('nowrap')` in the body class observer so scrubber hover (`tz-scrubber-idle`), Zen, and status-bar class changes no longer trigger `wrapping.reconfigure(...)`.

## 9. Cache `DocumentModel` line-offset prefix table (`js/modules/05-model.js`, `js/modules/04b-reading-line.js`) — Done
- Added lazily built `Int32Array` prefix table `DocumentModel.lineStarts()` invalidated on structural edits or line-count-changing `setBlockRaw` edits (single-line character edits keep the cache valid).
- Rewrote `modelBlockStartLine()` as O(1) lookup and `modelLocationFromDocumentLine()` as O(log N) binary search.

## 10. Preserve ePub 3 wrapper `id`s when splitting container blocks (`js/modules/06-render-epub.js`) — Done
- Updated `bookBlocksFromHtml()` to stamp unwrapped `<section id="...">` / `<div id="...">` IDs onto their first emitted child block via `data-tz-ids="..."` (supporting nested wrappers), and extended `buildBookAnchorIndex()` to index `data-tz-ids`.

## 11. Follow wheel scrolling in Source outline (`js/modules/03-shell.js`, `js/modules/07-stats-host.js`) — Done
- Wired a 120ms debounced `syncOutlineSelection(false, true)` on Source `scroll` using `sourceEditor.topLine()` when the Outline pane is visible.

## 12. Immediate staged-book cleanup & async session persist on tab close (`TypoZen_Documents.cs`) — Done
- `RemoveTab()` deletes `tab.StagedBookFile` immediately when no other open tab references it, and `CloseTabAt()` uses `SaveSessionSoon()` instead of blocking the UI thread on synchronous `PersistTabSession()`.
