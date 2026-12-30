# Core Stabilization Plan (2026-12-30)

**Status:** Completed (2026-12-30) — Tracks 1–3 + optional Package D cleanups (Source undo without Preview reload, `placeViewCaretAfterLayout` via `laterHere`, `typeTabAtCaret` wrapped in `editStep`/`editInPlace`, dropped unused 2nd param of `createPreviewBlockEl`, `selection-attack.mjs` fault-watch/Chrome fallback) applied and verified.

**References:** [archive/stability-audit-2026-12-30.md](archive/stability-audit-2026-12-30.md), [testing-strategy.md](testing-strategy.md), [proposal-root-cause-fixes.md](proposal-root-cause-fixes.md).

**Already addressed by `0.41.6` (WIP) — do not redo:**
- Event-driven `heldViewCaretFor` fix (clock checks removed in `js/modules/04e-view-caret.js`; `settleHeldViewCaret()` added in `applyTabCaret()`).
- Single reading-place consolidation (`readerIsAt()`, `readerMayMove()`, `lineBeingRead()`, `holdReadingPlace()` in `js/modules/02-layout.js`; fallback copies removed).
- Deletion of untracked duplicate `tests/zz-source.mjs`.

**Deliberately excluded:**
- Stage 4 CodeMirror 6 / ProseMirror Preview rewrite (multi-month rewrite; conflicts with native CSS multi-column pagination and `docs/proposal-root-cause-fixes.md`).
- Creating new standalone test files (Rule 1 of `docs/testing-strategy.md`: extend existing suites instead).
- Hard `Date.now()` / `setTimeout` allowlist gates in `tests/one-path-selftest.mjs` (enforced by Rule 5 code review instead).
- Reworking `ShowTab` from `async void` (`_tabOps` is already ref-counted), removing `_sameContent()` trailing-newline normalization (intentional), or changing `EmptyPrivateLoadDir` (already handled by `TryRestageFailedTab`).

---

## 1. Parallel 3-Track Split & File Ownership

Zero file overlap between tracks. Track 2 removes the two `deferPaint: true` arguments in `03-shell.js` so Track 1 never touches `03-shell.js`.

| Track | Scope | Owns Exclusively | Thin-Slice Self-Check |
| --- | --- | --- | --- |
| **Track 1** | Mount 5 → 2 + Paste fixes (`Packages B + A-paste`) | `js/modules/05-model.js`, `js/modules/05-blocks.js`, `js/modules/05d-paste.js`, `js/modules/02-layout.js` (L740–765 only) | `one-path-selftest` + `real-files-roundtrip` + `key-smoke` (~20 s headless) |
| **Track 2** | Host fixes + atomic `open_tab:` (`Packages A-host + C`) | `TypoZen_Documents.cs`, `TypoZen_PageMessages.cs`, `TypoZen_App.cs`, `TypoZen_DetachedTabs.cs`, `TypoZen_Layout.cs`, `TypoZen_Prefs.cs`, `js/modules/03-shell.js`, `tests/one-path-selftest.mjs` | 1 build + `SMOKE_QUICK=1 core-smoke-app` (~25 s) |
| **Track 3** | Test gaps + Docs (`Package E + Housekeeping`) | `tests/key-smoke-browser.mjs`, `tests/app-chaos-fuzz.mjs`, `tests/edit-fuzz-mixed.mjs`, `docs/architecture.md`, `docs/backlog.md`, `docs/known-issues.md`, `docs/testing-strategy.md`, `docs/archive/` | Syntax check + new assertions verified on merged build |

---

## 2. Static Invariants (`tests/one-path-selftest.mjs`)

- Update `OWNERS` line 58 (`/"(?:new_document|fetch_and_load_book|load_pdf)\b/` → `/"(?:open_tab:|load_pdf:)/` in `TypoZen_Documents.cs`).
- **Later rule:** Any deferred call referencing document placement outside `02-layout.js` must go through `laterHere(...)`.
- **Duplicate scan:** No 60-token duplicate blocks across `.cs` or `.js` files.
- **No unlogged `catch` blocks:** C# must call `Fault.Report(fault)` or `Fault.Expected("...", fine)`; JS must call `tzLogException` or `tzMayFail`.

---

## 3. Track 1 — Collapse Mount Modes (5 → 2) + Paste Fixes

### 3.1 Delete Progressive Paint & Batched Creation (`Package B`)

- **Unified threshold:** Lower `VIRT_MIN_BLOCKS` from `2000` to `800` in `js/modules/05-model.js:18` to match `PAGE_WINDOW_MIN_BLOCKS = 800` (`js/modules/02-layout.js:1873`). Every Markdown document now takes exactly one of two mount paths:
  - **Full synchronous mount** (`< 800` blocks and `< 120 KB`).
  - **Windowed / Virtualized** (`>= 800` blocks or `>= 120 KB`).
- **Deletions:**
  - `js/modules/05-model.js`: delete `PROGRESSIVE_PAINT_BLOCKS` (L20), `PROGRESSIVE_CREATE_BATCH_BLOCKS` (L23), `paintBlockPreviewsProgressive()` (L146–184), `window.__tzBuildingBlocks` (L470, L1096, L1311, L1319), `data-tz-paint` in `createPreviewBlockEl` (L1033), and the `progressive` / `windowedCreate` / `createStep` branches in `loadMarkdownContent` (L1218–1321). Full mount becomes one synchronous `DocumentFragment` build → `finishLoadUi()` → `afterPaint()` (with `laterHere` sticky restore when `stickyWanted`).
  - `js/modules/05-blocks.js`: delete `data-tz-dirty` (L132, L173) and the `data-tz-paint` check (L327).
  - `js/modules/02-layout.js:760`: delete `deferPaint: true` (Track 2 deletes `03-shell.js:1994-1995`).
- **Safety note:** `getMarkdownContent` (`js/modules/06-render-epub.js:2894`) already guards on `DocumentModel.virtEnabled || DocumentModel.partDrawn || pageWindowingActive()`, so removing `window.__tzBuildingBlocks` preserves full vs. partial save authority.
- **Latency check:** Benchmark open/scroll latency on `tests/band-1600.md` and `tests/large-scroll-mixed.md` after lowering `VIRT_MIN_BLOCKS` to `800`.

### 3.2 Paste Fixes (`Package A-paste`)

All in `js/modules/05d-paste.js`:
1. **L114 (table-cell rich paste):** Stop discarding rich HTML (`text = ''`) when converted Markdown contains `\n` inside a table cell. Let L169 flatten newlines to spaces (stripping leading heading/list/quote markers per line) so bold/links/code survive pasting into a cell.
2. **L115 (paste over selected picture):** Remove the silent early `return` on `selectionHoldsPicture()` so pasting replaces the selected picture via `deleteSelection()` (already handled at L147).
3. **L257 (`pasteLines` structure re-split):** Pass `reload: true` in `pasteLines` when any pasted block contains a fence or table (`raws.some(ownLine)`).
4. **L8–24 & L739 (async image paste target):** Capture the target block index at paste time in `sendImageToHost` (keyed by `docGen` or passed alongside `image_paste:`) so moving the caret during the async host save still inserts at the original paste line.

---

## 4. Track 2 — Host Bug Fixes + Atomic `open_tab:` Protocol

### 4.1 Four Surgical C# Fixes (`Package A-host`)

1. **`MsgStats` guard (`TypoZen_PageMessages.cs:580-595`):** Move `_isDirty = dirty; if (dirty) ArmAutosave();` *inside* `if (!_tabOpInProgress && ActiveTab() != null && ActiveTab() != _awaitingPageTab)` (after the `IsReadOnlyTab(statsTab)` check).
2. **`MsgViewState` surface gate (`TypoZen_App.cs:6441-6443`):** Add `|| msg.StartsWith("view_state:", StringComparison.Ordinal)` to the `fromPdf != ActiveIsPdf()` gate so a late PDF `view_state:` cannot overwrite a Markdown tab's mode or columns.
3. **`MsgLoadDone` tab identity (`TypoZen_PageMessages.cs:1069-1083`):** Capture `DocTab loadedTab = ActiveTab();` instead of `int idx = _activeTabIndex;` and bail if `loadedTab == null || ActiveTab() != loadedTab`. Remove the redundant `ApplyTabView(t)` call once `open_tab:` applies view/layout atomically (keep `NotifySurfacePainted(fromLoadDone: true)`).
4. **Detached-tab wake race (`TypoZen_DetachedTabs.cs:576-595`):** Fix the same-priority `DispatcherPriority.Input` collision between `HoldWake()` and `WakeSoon()` (use a monotonic counter or schedule `WakeSoon` at `DispatcherPriority.Loaded` so `WakeHost` never runs before `HoldWake`'s reset).

### 4.2 Single Atomic `open_tab:` Contract (`Package C`)

Keep `load_pdf:` separate (it targets `_pdfWebView`, not the editor surface). Consolidate all 5 editor-surface open paths (`new_document`, inline `load_content*`, staged `fetch_and_load:`, `fetch_and_load_book:`, and `A→B→A` already-on-page hit) into one JSON message:

```json
open_tab:{
  "gen": 42,
  "kind": "text | book | new | reuse",
  "ext": "md",
  "mode": "preview | source | reader",
  "layout": "scroll | page | pages",
  "profile": { "theme": 0, "margin": "normal", "justify": 0, "lh": 1.4, "para": 1.3, "code": 0, "fs": 16, "cols": 2, "dw": 0, "dh": 0, "dpi": 1.75 },
  "content": "...inline text or null...",
  "url": "https://localload/... or null",
  "plain": false,
  "dirty": false,
  "resumeAt": 120,
  "caret": "120:4:0",
  "marks": "...serialized marks payload or empty..."
}
```

- **C# side (`TypoZen_Documents.cs`, `TypoZen_Prefs.cs`, `TypoZen_App.cs`, `TypoZen_Layout.cs`):**
  - Extract `BuildLookJson(...)` in `TypoZen_Prefs.cs` (shared by `SendLook` for live pref/theme updates and `open_tab:` for tab opens — no duplicate builder).
  - Add one `SendOpenTab(DocTab tab, ...)` in `TypoZen_Documents.cs` called by `ShowText`, `ShowBook`, and `ShowNothingFor`.
  - Remove `pending_resume_at:`, `resume_at:`, `caret_at:`, `new_document`, `fetch_and_load:`, `fetch_and_load_book:`, and `load_content*` from tab-open paths (retain `cmd:view_set:*`, `cmd:view_profile:`, and `marks_load:` only for live user-initiated toggles on an already-open tab).
  - Send editor/book bookmarks inside `open_tab.marks`; keep `SendBookmarksForCurrentDocument()` for PDF tabs only (`ShowNative` continues to skip it).
- **JS side (`js/modules/03-shell.js`):**
  - Single `HOST_MESSAGES['open_tab:']` handler creating one abortable session (`{ gen: p.gen, aborted: false }`, aborting any prior `_activeOpenSession` and its `AbortController` fetch).
  - Strict execution order:
    1. `documentLeaving()`; set `window.__docGen = p.gen` and `window.__tzDocExt = p.ext`.
    2. If `kind === 'reuse'`: apply `profile` + `mode` + `layout`, `setTabCaret(p.caret)` → `applyTabCaret()`, jump to `p.resumeAt` if needed, load `p.marks`. Done.
    3. If `kind === 'book'` or staged `p.url`: fetch with `AbortController` signal; on arrival verify `!session.aborted && window.__docGen === p.gen`.
    4. Apply `profile` + `mode` + `layout` synchronously *before* mounting (tearing down book DOM first when leaving a book).
    5. Mount (`loadBookPayload` for `book`, `finishLoadContent` for `text`/`new`) passing `resumeAt` directly.
    6. Apply `p.marks` synchronously immediately after model build.
    7. `setTabCaret(p.caret)` → `applyTabCaret()` synchronously.
    8. Post `load_done|gen=` once.
  - Eliminates the `_pendingViewProfileTimer` 20 s race, the `marks_load:` `setTimeout(0)` race, the `_resumeAtTimer` / `caret_at:` timer collision, and the blind `450 ms` `caret_at:` retry.
  - Also remove the two `deferPaint: true` arguments at `js/modules/03-shell.js:1994-1995`.

---

## 5. Track 3 — Test Gaps & Documentation (`Package E + Docs`)

### 5.1 Test Additions (No New Files)

1. **`tests/key-smoke-browser.mjs`:** Add compact `pasteLikeCtrlV` cases (~40 lines):
   - Word `<p class="MsoListParagraph">` / `<b>`, Google Docs `<b style="font-weight:normal">`, Excel `<table>`.
   - Multiline bold HTML pasted into a Markdown table cell (verifies bold is preserved and flattened).
   - Plain/rich paste over a selected `![pic](a.png)` (verifies picture replacement).
2. **`tests/app-chaos-fuzz.mjs`:** Add 2 deterministic checks to the basic suite + register detached-tab moves in `--random`:
   - **Detached-tab lifecycle:** detach active doc tab → type in detached window → switch to main window tab → click back to detached window (guards `HoldWake`/`WakeSoon`) → redock → verify edited text survived.
   - **External disk conflict:** modify clean file on disk (auto-reloads); modify dirty file on disk (conflict detected without silent overwrite).
3. **`tests/edit-fuzz-mixed.mjs`:** Add weighted moves for Source-mode editing (switch to Source → type/backspace/`Ctrl+Z` → return to Preview, checking round-trip and caret) and Find/Replace (`Ctrl+H` single replace + Undo).

### 5.2 Documentation Updates (`TypoZen/docs/`)

- **[architecture.md](architecture.md):** Document the single `open_tab:` host ↔ page contract, the 2-mode mounting boundary (`< 800` full vs. `>= 800` windowed/virtualized), and the Zero-New-State guardrail (reject bug fixes that add flags, counters, `setTimeout`s, or `Date.now()` expiry guards unless they delete an older one).
- **[testing-strategy.md](testing-strategy.md):** Record closure of the rich-paste, detached-tab, disk-conflict, and Source/Find coverage gaps inside existing suites.
- **[known-issues.md](known-issues.md):** Archive pre-`0.41.0` resolved history to `docs/archive/known-issues-history-2026-12.md`; add brief entries for the paste and host/tab fixes shipped in this batch.
- **[backlog.md](backlog.md):** Archive completed pre-`0.41.0` plans to `docs/archive/backlog-completed-2026-12.md`; keep only active open items and update the `Reviews` tracker (Rule 5).
- **[stability-audit-2026-12-30.md](stability-audit-2026-12-30.md):** Move to `docs/archive/stability-audit-2026-12-30.md` with a concise status header listing what was implemented vs. parked.

---

## 6. Execution Sequence, Combined Test Wave & Re-Plan Triggers

1. **Step 0 — Rebase check (2 min, after `0.41.6` commits):** Run `git log -n 3` and `git diff 0e19ad5..HEAD --stat` to adjust any shifted line numbers in `02-layout.js`, `03-shell.js`, `04b-reading-line.js`, and `04e-view-caret.js` before fanning out.
2. **Step 1 — Parallel execution:** Fan out Tracks 1–3 concurrently; each track runs its own thin-slice self-check from Section 1.
3. **Step 2 — Merge once → Build once → 1 combined verification wave:**
   - **Parallel Headless Tier (~2–3 min):** `node tests/run-gate.mjs` + `node tests/selection-attack.mjs` + `node tests/edit-fuzz-all.mjs 2`.
   - **Concurrent Real-App Tier (~2–3 min, serial pair):** `RUN_APP_E2E=1 node tests/core-smoke-app.mjs 41` followed by `RUN_APP_E2E=1 node tests/app-chaos-fuzz.mjs`.
   - Fix all failures from the wave together before re-running (Rule 3).
4. **Step 3 — Code review pass (Rule 5):** One read-only review pass across the full diff before install.

### Re-Plan Triggers (Escalate to Planner — Do Not Improvise Flags or Timers)

- Unexpected `tests/one-path-selftest.mjs` owner or `Later` failures.
- Regressions in Word Print Layout (`11-print-layout.js`), ePub cover/resume position, cold PDF open, or detached-window geometry sync.
- Noticeable open/scroll latency regression on `tests/band-1600.md` after lowering `VIRT_MIN_BLOCKS` to `800`.
- Any `core-smoke-app` or `app-chaos-fuzz` failure without an obvious single-line root cause.
