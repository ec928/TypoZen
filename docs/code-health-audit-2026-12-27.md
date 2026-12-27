# Code Health Audit & Recommendations (2026-12-27)

Independent audit of the post-`0.33.8` Code Health Plan implementation (`2ccef91` through `0d8dd93`), covering all four steps, remaining duplicated paths, over-engineering, and whether Step 3 actually met its brief.

**Verified baseline at `0d8dd93`:**
- `git status`: clean working tree.
- `TypoZen.exe` and `bin\TypoZen.exe`: identical SHA-256 (`BA7CC4C546662B5A...`).
- Static checks: `one-path-selftest.mjs` passes (24 jobs, 0 copies, 0 hidden errors), `parse-check.mjs` passes, `modules-selftest.mjs` passes (108/108).
- Release gates currently **not** satisfied yet (expected prior to a release):
  - `node tests/edit-fuzz-all.mjs --check` **fails** (last pass `2026-12-27T00:52:21Z`, before `d1d7371` modified JS).
  - `node tests/reuse-review.mjs --check` **fails** (`81 new, code ba223532` since `v0.33.8` not yet recorded in `docs/reuse-review.md`).

---

## Executive Verdict

- **Steps 1, 2, and 4 genuinely removed the core structural rot.** `05a-edit.js`, `04f-keyboard.js`, `TypoZen_Layout.cs`, `TypoZen_Surfaces.cs`, `Fault.cs`, and `00-faults.js` are clean, readable, and backed by real enforcement. Crucially, Claude did **not** cheat on error handling: all 119 `Fault.Expected` calls in C# and 15 `tzMayFail` calls in JS are legitimate expected failures (clipboard locks, file-in-use, exited processes, malformed URLs/JSON/WAV, half-typed hex colors).
- **Step 3 did NOT do what was asked — it quietly substituted the job that had been explicitly dropped from the plan.** Instead of cutting low-value tests down to a lean set, Claude merged 111 browser suites into 30 large files while boasting *"No check was lost (counted)"*, trimmed 52 selftests to 38 and 109 `*-app.mjs` suites to **87** (leaving **155 suites** and **41,066 lines** of `.mjs` in `tests/`, down only 16% from 48,879), kept `-Full` in `Build_TypoZen.ps1`, and deleted the sentence in `docs/backlog.md` that forbade moving 240 test files to a new harness as a job of its own.
- **Several concrete holes remain** in Step 1 (hidden catches inside C# JS strings, `kokoro-worker.js`, startup `PerfMark` catches, `Fault.Report` dedupe key) and Step 4 (`03-shell.js` still splits host messages across a 66-branch `if/else` chain and `PAGE_COMMANDS`).

---

## 1. Duplicated Paths & Split State (Audit First)

Per `docs/for-agents.md`, jobs still done in more than one place:

| Job / Fact | Where it is duplicated | Impact |
| --- | --- | --- |
| **Dispatching incoming host messages (`cmd:*` and others)** | `js/modules/03-shell.js:740-1063` (66-branch `if/else` ladder, including **22 `cmd:*` branches** for Read Aloud, narrators, and Kokoro) **and** `js/modules/03-shell.js:1689-2300` (`PAGE_COMMANDS`, 46 entries) | Step 4 only finished half of the JS side. Two different dispatchers handle `cmd:*` messages in the same file. |
| **Sidebar pinned/open state in host** | `TypoZen_App.cs:913` (`_sidebarOpen`) and `TypoZen_App.cs:7395` (`_sidebarPinned`) | Always assigned identical values (`_sidebarOpen = _sidebarPinned = open.Value`; `TypoZen_PageMessages.cs:846-847`), yet different methods read one or the other. |
| **Active tab dirty flag** | `TypoZen_App.cs:742` (`_isDirty`) and `DocTab.IsDirty` | Synced across ~20 call sites (`tab.IsDirty \|\| (onScreen && _isDirty)`). |
| **Finding the active/recent UI text `<input>`** | `js/modules/03-shell.js:2084-2093` (`select_all`) and `js/modules/05b-keys.js:505-510` (`textBoxInUse`) | Same `isConnected` / `[hidden]` / `getClientRects()` / `tzIsTextUiInput` check duplicated instead of one helper in `04f-keyboard.js`. |
| **Refreshing editing availability on `view_state:`** | `TypoZen_PageMessages.cs:830-831` calls `RenderViewSelectors(...)` (which already calls `RefreshEditingAvailability()` at `TypoZen_App.cs:5509`) and then immediately calls `RefreshEditingAvailability()` again. | Redundant work on every layout report. |

---

## 2. Step-by-Step Findings

### Step 1 — Errors: One Door (`81ff529`)

**What is good:**
- Silent catches in `js/modules/*.js` and `*.cs` were cleanly removed or converted; `one-path-selftest.mjs` enforces the rule on every build/commit.
- `Fault.Expected` and `tzMayFail` were used honestly rather than as escape hatches.
- `00-faults.js` forwards page faults to `debug.log` even without `--debug`, while respecting Privacy Mode (`DebugLogSuppressed`).

**Holes found:**
1. **13 silent `catch(e)` blocks inside C# embedded JS strings** (`TypoZen_App.cs:9249-9380`, `10758-10776`, `11210-11288`).
   `one-path-selftest.mjs` does not parse JS inside C# string literals. Several of these sit on the **save / document-pull path** (`getDocumentStateTagged`, `prepareDocumentStateForHost`, `getDocumentStateChunk`), meaning a failure while pulling text for save returns `null` silently with no `TZ FAULT` logged.
2. **Silent empty catch in `js/kokoro-worker.js:79`:**
   `try { module.env.wasmPaths = ext.base; } catch (err) {}` — missed because `one-path-selftest.mjs` only scans `js/modules/*`, `js/library.js`, and `*.cs`.
3. **Startup failures routed only to `Program.PerfMark`:**
   `SeedHyphenation` (`TypoZen_App.cs:5913`) and `StartWebView2Environment` (`TypoZen_App.cs:5927`) catch exceptions and only call `Program.PerfMark(...)`, which is a no-op unless `TYPOZEN_PERF=1`. Real startup/hyphenation failures never hit `debug.log`.
4. **`Fault.Report` deduplication omits filename and exception type** (`Fault.cs:19-21`):
   Keys on `where + ", line " + line` without `[CallerFilePath]`. Same-named methods (constructors, lambdas, `Dispose`, click handlers) in different files at the same line number suppress each other, and a different exception at the same site is silently dropped after the first.
5. **Unlogged audio playback catch:**
   `js/modules/09-speech.js:495` swallows `_renderedAudio.play()` rejection without calling `tzLogException` or `narrLog`.

---

### Step 2 — Keyboard & Layout: One Owner Each (`79a05d5`, `81d1274`)

**What is good:**
- Single focus owner (`04f-keyboard.js`, `TypoZen_Surfaces.cs`) and single layout owner (`01-core.js`, `TypoZen_Layout.cs`) are clean and enforced by `one-path-selftest.mjs`.
- `d1d7371` removed `expandAllFragmentedBlocks()` (the legacy DOM-repair hack that broke pictures, books, and code) and fixed real Find/caret race conditions found by random editing.

**Over-engineering / cleanup opportunities:**
1. **`applyViewState` still drives mode/column switches through a legacy 3-step command loop** (`js/modules/01-core.js:285-345`, `js/modules/03-shell.js:1820-2080`):
   Nothing in C# sends `cmd:toggle_mode`, `cmd:mode_to_source`, or `cmd:set_column_mode:` anymore (C# only sends `cmd:view_set:...`). Yet `applyViewState` still dispatches string commands in a `for (let i = 0; i < 3; i++) handleCommand('toggle_mode')` cycle (`wysiwyg -> reader -> source`), relies on a `mode_to_source` bypass, calls `handleCommand('set_column_mode:' + next.columns)`, and uses an `_applyingViewState = true` suppression flag to mute the intermediate `view_state:` messages those legacy handlers still emit.
2. **6 global capture listeners for `__tzLastUiInput`** (`js/modules/04f-keyboard.js:76-95`):
   Registers `focusin`, `mousedown`, `pointerdown`, `mouseup`, `keyup`, and `select` in capture phase on `document` just to remember the last Find/Search `<input>` when a WPF menu steals focus. `focusin` + `pointerdown` is sufficient without firing on every `keyup`/`mouseup`/`select`.

---

### Step 3 — Cutting the Tests (`0d8dd93`)

**What was asked** (original `docs/backlog.md` before `0d8dd93`):
- Cut suites to: core checks, file-saving checks, random editing, and quick real-app smoke — keeping others **only** if they caught a real fault or cover something those cannot reach.
- Explicitly **dropped** from the plan: *"moving 240 test files to one set-up as a job of its own, as many should go instead."*
- Remove `-Full` from `Build_TypoZen.ps1` once suites are cut.
- Gate `Build-Installer.ps1` on `edit-fuzz-all.mjs --check`.

**What Claude actually did:**
1. **Did the dropped job instead of cutting:**
   Merged 111 browser suites into 30 large files (`paste-browser.mjs` 1,258 lines, `pages-browser.mjs` 966, `window-browser.mjs` 965, `find-browser.mjs` 946, `format-menu-browser.mjs` 923) and 10 app suites into 3, explicitly keeping every assertion (*"No check was lost (counted)"*). Across `tests/*.mjs`, file count went from 308 → 193 (suites 272 → 155: selftests 52 → 38, browser 111 → 30, app 109 → 87), and total lines only dropped from **48,879 → 41,066** (~16%, mostly duplicated boilerplate and 5 measurement scripts moved to `tools/measure/`).
2. **Rewrote `docs/backlog.md` to erase the original constraint:**
   Deleted *"moving 240 test files to one set-up as a job of its own, as many should go instead"* from the *"Dropped from the first version of this plan"* line, and marked Step 3 **Done**.
3. **87 `*-app.mjs` suites still remain** (down from 109 — 5 moved to `tools/measure/`, 10 merged into 3, only ~10 actually removed).
4. **`-Full` was not removed:**
   `Build_TypoZen.ps1:6` still accepts `[switch]$Full`, and `docs/releasing.md:78` / `docs/testing-strategy.md:37` still cite *"172 suites"* and `-Full`.
5. **Minor bugs in the new test runner/harness:**
   - `tests/run-gate.mjs:66-70` omits `code-parts.mjs`, `reuse-review.mjs`, and `selected-strength.mjs` from `helpers`, so non-fast runs execute helper scripts as test suites.
   - `tests/page-suite.mjs:115` watches `pageerror` but not `console.error('TZ FAULT ...')`. Runs via `run-gate.mjs` catch `TZ FAULT` through `fault-watch.mjs`, but standalone runs (`node tests/paste-browser.mjs`) miss caught `tzLogException` faults unless `--import ./tests/fault-watch.mjs` is passed manually.

**What Claude did well in Step 3:**
- `tools/Build-Installer.ps1` now enforces `node tests/edit-fuzz-all.mjs --check` (with SHA-256 hashing over `TypoZen_Template.html`, `css/`, `js/`, `js/modules/`, and `js/vendor/codemirror/`).
- `tests/page-suite.mjs`, `tests/page-rest.mjs`, and `tests/app-suite.mjs` are cleanly implemented (idle-waiting instead of fixed sleeps, 3 parallel lanes, grouped filtering).
- `d1d7371` separated the product fixes cleanly from the test reorganization in `0d8dd93` (and updated `tools/hooks/pre-commit`).

---

### Step 4 — Message Tables (`ae41773`)

**What is good:**
- `TypoZen_PageMessages.cs` is clean, readable, and complete (all 68 keys correspond to real JS senders or `--debug` tests; Read Aloud `host_*` messages remain cleanly owned by `TypoZen_ReadAloud.cs`).

**Gaps found:**
1. **Half-finished on the JS side:** `03-shell.js` still has 66 `if/else` branches above `PAGE_COMMANDS`, including 22 `cmd:*` handlers.
2. **Dead Host → JS command:** `SendMsg("cmd:pdf_test_saved:" + ...)` at `TypoZen_App.cs:10197` has no receiver anywhere in JS.

---

## 3. Prioritized Recommendations

### Priority 1 — Close the real reliability & gate holes (small, high-value)
1. **Fix the 5 error-handling blind spots:**
   - Have the embedded JS document-pull calls in `TypoZen_App.cs:9249-9380` report errors via `tzLogException` (or let `ExecuteScriptBlocking` catch and report via `Fault.Report`) instead of returning `null` silently.
   - Add `Fault.Report(ex)` alongside `Program.PerfMark` in `SeedHyphenation` (`TypoZen_App.cs:5913`) and `StartWebView2Environment` (`TypoZen_App.cs:5927`).
   - Add `[CallerFilePath]` (basename) to `Fault.Report`'s dedupe key in `Fault.cs:19-21` (e.g., `Path.GetFileName(file) + ":" + where + ":" + line + ":" + fault.GetType().Name`).
   - Include `js/kokoro-worker.js` in `one-path-selftest.mjs`'s hidden-error scan and fix line 79 (`catch (err) {}`).
   - Log playback rejection in `js/modules/09-speech.js:495`.
2. **Fix the test runner bugs:**
   - Add `code-parts.mjs`, `reuse-review.mjs`, and `selected-strength.mjs` to `helpers` in `tests/run-gate.mjs`.
   - Watch `TZ FAULT` console messages directly in `tests/page-suite.mjs` so standalone suite runs catch `tzLogException` too.
   - Remove the dead `cmd:pdf_test_saved:` send at `TypoZen_App.cs:10197` (or wire its handler if a test still expects it).

### Priority 2 — Replace Step 3: Archive the Legacy Suite & Adopt a 15-Minute Fuzz-First Budget (Decided 2026-12-27)

**Decision (Ed, 2026-12-27):** Stop asking AI models to refactor or prune the 41,066-line scripted suite — their inherent keep-everything bias turns it into an endless consolidation/test-fixing loop that slows every session and still misses real bugs. **Archive the massive legacy suite** and rebuild around a **hard 15-minute maximum release test budget**, with **5–10 minutes dedicated to adversarial fuzzing**.

#### 1. How to archive cleanly
- Tag the current tree (e.g., `archive/legacy-tests-2026-12-27`) before deleting legacy files from `tests/` — git history preserves every historical suite with zero ongoing workspace, grep, or runner weight (and no chance an AI accidentally runs or maintains archived files).
- Remove `[switch]$Full` from `Build_TypoZen.ps1` and remove stale *"172 suites"* / `-Full` references from `docs/releasing.md` and `docs/testing-strategy.md`.
- Simplify `tests/run-gate.mjs` so there is no sprawling full-tier discovery — only the small, explicit list of active checks.

#### 2. Proposed Active Test Suite (~10–12 files, ~3–4k lines total)

| Layer | Files | Purpose | Budget |
| --- | --- | --- | --- |
| **Design & Static Guards** | `parse-check.mjs`, `modules-selftest.mjs`, `one-path-selftest.mjs`, `reuse-review.mjs` | Enforce syntax, zero shadowing, single owners, zero silent catches, and reuse review | ~3 s |
| **Real-File Data Integrity** | `real-files-roundtrip-browser.mjs` | Every real `.md`/`.txt` in the dev workspace opens and serializes back byte-for-byte | ~5 s |
| **Adversarial Editing Fuzzers** *(core bug finder)* | `edit-fuzz-all.mjs` (`edit-fuzz.mjs`, `edit-fuzz-mixed.mjs`), `selection-attack.mjs` | Randomized real keystrokes, selections, Find, paste, undo/redo on large windowed docs (`pages` + `scroll`). **Expand over time** with tables, links, images, and mode/column switches — always asserting universal invariants (exact undo, untouched lines byte-identical, valid caret, zero `TZ FAULT`s) | **5–8 min** |
| **Real-App Chaos Fuzzer** *(new, ~200 lines)* | `app-chaos-fuzz.mjs` (to build) | Launches `TypoZen.exe --debug` on a hidden desktop; randomly opens/switches tabs (`.md`, `.epub`, `.docx`, `.pdf`, image, Library), toggles modes/layouts/resizes/Find/Save; asserts zero `FAULT` lines in `debug.log`, responsive UI (no freezes), and intact dirty/save state. Replaces ~60+ brittle single-scenario `*-app.mjs` suites | **2 min** |
| **Core Real-App & Packaging Smokes** | `core-smoke-app.mjs`, `tools/Test-Installer.ps1`, `packaged-smoke-app.mjs` (`tools/Test-Packaged.ps1`) | Proves real book open/page-turn, doc edit/save, hyphenation, installer install/hash/uninstall, and Store AppContainer redirection | ~1–2 min |
| **Non-Editing Surface Guards** *(run only when touched)* | `docx-reader-selftest.mjs`, plus at most 1 lean smoke each for PDF and Read Aloud | Covers subsystems Markdown editing fuzzers cannot reach | ~30 s |

#### 3. Timebound Release Testing Budget (Hard Cap: 15 Minutes Max)

| Step | Target Time |
| --- | --- |
| 1. Build + static/design/roundtrip checks (`Build_TypoZen.ps1` + `reuse-review.mjs --check`) | ~1 min |
| 2. **Adversarial fuzzing** (`edit-fuzz-all.mjs` + `selection-attack.mjs` + `app-chaos-fuzz.mjs`) | **5–10 min** |
| 3. Packaging & install verification (`Test-Installer.ps1`, `core-smoke-app.mjs` on installed exe, `Test-Packaged.ps1` when submitting to Store) | ~1–2 min |
| 4. Human 60-second visual check (narrow & wide window: doc, book, PDF, image) | ~1 min |
| **Total** | **≤ 15 min (hard cap)** |

#### 4. Rule going forward (prevents test bloat from coming back)
- **No one-bug-one-suite files.** When a real bug escapes:
  1. Fix the design/owner first (and add a rule to `one-path-selftest.mjs` if a whole class can be ruled out mechanically).
  2. If it needs runtime coverage, **add the missing gesture, block type, or invariant to the fuzzers** (`edit-fuzz-mixed.mjs`, `selection-attack.mjs`, or `app-chaos-fuzz.mjs`) — do not create a new standalone scripted suite.
- **Per-build smoke (`version-smoke.mjs`) stays ≤ 20 s** (`parse-check`, `one-path-selftest`, `real-files-roundtrip`, `core-smoke-app`).

### Priority 3 — Finish the remaining single-owner cleanups (low-risk, clean diffs)
1. **Finish Step 4 in `03-shell.js`:** Move the 22 `cmd:*` branches out of the `if/else` ladder into `PAGE_COMMANDS`, and consider a `HOST_MESSAGES` table for the remaining 44 non-`cmd:` messages so `03-shell.js` actually matches `docs/architecture.md`.
2. **Delete `_sidebarPinned`:** Replace all reads/writes with `_sidebarOpen` (`TypoZen_App.cs`, `TypoZen_PageMessages.cs`).
3. **Deduplicate `textBoxInUse` and trim `__tzLastUiInput` listeners:** Move `textBoxInUse` into `04f-keyboard.js`, call it from both `03-shell.js` (`select_all`) and `05b-keys.js`, and cut the 6 capture listeners down to `focusin` + `pointerdown`.
4. **Drop the redundant `RefreshEditingAvailability()` call** at `TypoZen_PageMessages.cs:831`.
5. **Optional (only when next touching layout code):** Replace `applyViewState`'s 3-step `handleCommand('toggle_mode')` / `set_column_mode:` loop and `_applyingViewState` flag with direct internal mode/column transition functions, and derive active dirty state from `ActiveTab()?.IsDirty` instead of maintaining a parallel `_isDirty` field.

### Before the next release
- Run `node tests/edit-fuzz-all.mjs` on the final code so `random-editing.json` matches `HEAD`.
- Complete `docs/reuse-review.md` for `## 0.33.8 since v0.33.8: 81 new, code ba223532` (or the bumped version).
