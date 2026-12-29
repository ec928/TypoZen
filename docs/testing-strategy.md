# TypoZen Testing Strategy

**Quality comes from the design; tests check what the design cannot rule out (Ed, 2026-12-26).**
The 155-suite / 41,066-line legacy test suite was archived at git tag `archive/legacy-tests-2026-12-27` and removed from active `tests/` (Ed, 2026-12-27): 15 full 14-minute runs caught only 4 traceable product faults while random editing found ~30 in a single day, and maintaining 41,000 lines of scripted one-bug tests slowed every iteration.

**A release only proves that TypoZen works; bugs are hunted between releases (Ed, 2026-12-29).** Until 0.41.0 every release was also a random search for
bugs, and could only end when a search found nothing.

| | Command | Takes | What it does |
| --- | --- | --- | --- |
| **Release** | `node tests\run-gate.mjs --release`, run by `Build-Installer.ps1` | 3 min at most | Basic tests, the same every time, nothing random: the core checks; the real app opens a book, edits and saves a document; a huge file; odd encodings; Word, PDF, picture and web page; Privacy Mode; crash recovery |
| **Hunt** | `node tests\run-gate.mjs --hunt` | about 30 min | Every random test. It never stops at a fault; all are listed at the end. This is half of a hunt: agents reading the code are the other half (rule 4) |

### Quick installs: random testing by risk (Ed, 2026-12-27)

`tools/Quick-Install.ps1` (x.y.Z only, this PC only) runs random tests aimed at what changed, and installs nothing if they fail:

| When | Runs | For |
| --- | --- | --- |
| Editing code changed | `edit-fuzz-all.mjs` | 1 minute, and one more for every 60 lines changed (typing, selecting, undo and saving count double), up to 5 |
| Something that could lose text changed (editing, Word files, opening, saving, recovery) | `app-chaos-fuzz.mjs --random` | 60 s, and 20 s for each part of the app that changed since it last passed, up to 150 s; most moves go to those parts |

A random move must be able to fail. It says what has to be true afterwards whatever the order was (the place, the window's size, the text, the match
on screen); a loop that only moves about is not a test. Prove a new one on a build that has the bug.

---

## Active Test Inventory

### 1. Per-build & commit checks (~15–25 s, zero window)
- **`node tests/version-smoke.mjs`** (≤ 20 s hard budget; runs from `Build_TypoZen_NoTest.ps1`, and `pre-commit` on `AppVersion` bump):
  Verifies compiled `.exe` version, `one-path-selftest.mjs`, `real-files-roundtrip-browser.mjs`, `real-files-properties-browser.mjs` (`PROPERTIES_QUICK=1`), `key-smoke-browser.mjs`, and `core-smoke-app.mjs` on a hidden desktop.
- **`node tests/run-gate.mjs`** (~25 s; runs from `Build_TypoZen.ps1`):
  Explicit list — no directory-globbing of helpers:
  - `parse-check.mjs` & `modules-selftest.mjs`
  - `one-path-selftest.mjs` (single owners, zero code copies, zero hidden catches — including `js/kokoro-worker.js`)
  - `docx-reader-selftest.mjs`
  - `real-files-roundtrip-browser.mjs` & `real-files-properties-browser.mjs`
  - `key-smoke-browser.mjs` & `controls-browser.mjs`
- **`tools/hooks/pre-commit`** runs only quick checks: `one-path-selftest.mjs` on `.js`/`.cs`, plus `real-files-roundtrip-browser.mjs` and `key-smoke-browser.mjs` on editor code.

### 2. Random editing (the hunt, and quick installs)
- **`node tests/edit-fuzz-all.mjs [minutes]`** (1 to 5 min by how much editing code changed, 4 parallel lanes, new seeds each run):
  Runs `edit-fuzz.mjs` (plain text model-verified) and `edit-fuzz-mixed.mjs` (large mixed doc with tables, code, lists, images, PageDown/PageUp, Source round-trips, Find, slow-CPU throttling) across `pages` and `scroll`.
- **`node tests/selection-attack.mjs`** (~50 s, new seed each run):
  Randomized `Shift+click` / drag selections across block kinds in `scroll` and `pages`, testing Delete/Backspace/Enter/Cut/Copy/Paste/Bold/Italic/block formats and verifying exact undo and untouched-line preservation.

### 3. Real-app session & packaging (hidden desktop)
- **`core-smoke-app.mjs`** (~15 s): opens a book, verifies painted text, seeks, verifies hyphenation & justification; opens a doc, edits, saves to disk, verifies clean state and bytes on disk.
- **`app-chaos-fuzz.mjs`**: huge-file responsiveness, UTF-8 BOM/CRLF & UTF-16 LE save, `.epub`/`.docx`/`.pdf`/`.png`/`.html` + Read Aloud, Privacy Mode toggle, crash recovery: the same every time, for the release check. `--random` is random use alone, for the hunt and quick installs: tabs, layouts, full screen, Find, typing and the Library in any order, checked after each move.
- **Installer & MSIX packaging (release time only):**
  - `.\tools\Test-Installer.ps1` (~15 s)
  - `.\tools\Test-Packaged.ps1` + `node tests/packaged-smoke-app.mjs` (before Microsoft Store submission)

**Every check fails on any logged fault:** `fault-watch.mjs` fails any browser suite on `TZ FAULT` / uncaught errors (and `page-suite.mjs` watches `TZ FAULT` directly for standalone runs); `app-harness.mjs` fails any real-app suite on any `FAULT` line in `debug.log`.

---

## Rules That Stop Test Bloat From Coming Back

1. **A new bug becomes a new move in random editing or a step in `app-chaos-fuzz.mjs`, never a new file.** Fix the design/owner first (and add an invariant to `one-path-selftest.mjs` if a whole class can be ruled out mechanically).
2. **The release check takes 3 minutes at most.** If it takes longer, something comes out — never put random testing back in it.
3. **Fix everything first, then one final run** (Ed, 2026-12-27; a day was lost to a 13-minute run after every defect). A failed run is a list of
   things to fix: fix them all, with anything related found on the way, trying each fix by itself. Then the final tests, once. Never after each fix.
   0.41.0 broke this two days after it was written: five faults, fixed one at a time with a new run after each, took 2 hours 14 minutes.
4. **Hunt for bugs between releases: find them, and do NOT stop to fix them. Then fix them in one go** (Ed, 2026-12-29). At least 7 of the 9 faults
   found around 0.41.0 were already in 0.40.0. When a batch of changes is finished:
   - **Find, both ways at the same time.** `node tests\run-gate.mjs --hunt`, and agents that read the whole app for defects, old and new, one for
     each area, fresh (not copies of the session that wrote the code), thinking high: opening, saving and recovery; page to Markdown; editing,
     clipboard and undo; tabs and late actions; layout, place, Find and Source; Word, ePub, PDF and the Library; crashes, freezes and threads. Tell
     them the past causes and what the random tests cannot reach (their documents had no bold over two lines, so no length of run would have
     found that Copy took the wrong letters there). They only report. Every finding is tried out before it is believed; every fault goes in
     `backlog.md`, with its seed if it has one. No code changes until all of it is in.
   - **As many agents as the job needs, no more.** The whole app, one agent for each area: only for a hunt between releases. One agent: to check a
     batch of fixes. None: for a small change, a search or a question. Each area has one agent, and one brief is shared by all, so nothing is read
     or explained twice. Thinking levels are in `CLAUDE.md`.
   - **Fix.** Fix the cause of the whole class of defect, not the case that was found: group the list by cause, find every other place the
     same thing can happen, change the design so that it cannot, delete the old way, and have `one-path-selftest` refuse it. Then the reuse
     review (`node tests\reuse-review.mjs`), and the final tests once (rule 3).
5. **A release is stopped only by a basic test that fails**, or by a known fault that loses text or freezes the app.
6. **The commit hook runs only quick checks**, never minutes of tests per commit.
7. **What is intentionally not automated:** menus, themes, PDF export/OCR, Library covers, and individual voices are checked by using the app (the 60-second pre-submission check in `docs/releasing.md`).
