# TypoZen Testing Strategy

**Quality comes from the design; tests check what the design cannot rule out (Ed, 2026-12-26).**
The 155-suite / 41,066-line legacy test suite was archived at git tag `archive/legacy-tests-2026-12-27` and removed from active `tests/` (Ed, 2026-12-27): 15 full 14-minute runs caught only 4 traceable product faults while random editing found ~30 in a single day, and maintaining 41,000 lines of scripted one-bug tests slowed every iteration.

**Release testing has a hard cap of 15 minutes total**, with **5–10 minutes reserved for adversarial fuzzing**. One command runs the whole release check:

```powershell
node tests\run-gate.mjs --release
```

| Part | Normal | Worst | What it covers |
| --- | --- | --- | --- |
| Quick core checks (`run-gate.mjs`) | ~25 s | 30 s | Syntax, module load, single-owner/copy/error checks, Word golden test, real-files roundtrip & properties, key smoke, all visible controls |
| Adversarial fuzzing (`edit-fuzz-all.mjs` + `selection-attack.mjs`) | 5–6 min | 10 min | Randomized real keystrokes, PageDown/PageUp near tables, Source round-trips, Find, paste, cross-block selections, formatting, undo/redo on large windowed docs (`pages` + `scroll`) |
| One real-app session (`core-smoke-app.mjs` + `app-chaos-fuzz.mjs`) | ~2–3 min | 4 min | Huge file responsiveness, odd encodings (UTF-8 BOM+CRLF, UTF-16 LE), book/Word/PDF/image/HTML tabs + Read Aloud, randomized multi-surface chaos, Privacy Mode toggle, crash recovery |
| **Total** | **~8.5 min** | **≤ 15 min** | Hard stop at 15 min — going over fails the release check |

If the code editing uses (`TypoZen_Template.html`, `js/`, `js/modules/` without Read Aloud, PDF and Word's pages, `js/vendor/codemirror/`; not `css/`) has not changed since `edit-fuzz-all.mjs` last passed (`random-editing.json`), `--release` skips random editing automatically (~3.5 min total).

### By risk, and never only scripted (Ed, 2026-12-27; first asked for six months before)

A scripted check that always passes finds nothing: on 2026-12-27 they all passed over nine bugs. So **every installer has at least a minute of
random testing, aimed at what changed, and longer the riskier the change.** `Build-Installer.ps1` runs it and builds nothing if it fails:

| Always | `app-chaos-fuzz.mjs --random` | 60 s, and 20 s for each part of the app that changed since it last passed, up to 150 s; most moves go to those parts |
| --- | --- | --- |
| When editing code changed | `edit-fuzz-all.mjs` | 1 minute, and one more for every 60 lines changed (typing, selecting, undo and saving count double), up to 5 |

**A quick install** (`tools/Quick-Install.ps1`, x.y.Z only, this PC only; Ed, 2026-12-27) leaves out the first row unless code that could lose text
changed: editing, Word files, opening, saving, recovery. The second row stays as it is. A release never leaves anything out.

A random move must be able to fail. It says what has to be true afterwards whatever the order was (the place, the window's size, the text, the match
on screen); a loop that only moves about is not a test. Prove a new one on a build that has the bug.

---

## Active Test Inventory

### 1. Per-build & commit checks (~15–25 s, zero window)
- **`node tests/version-smoke.mjs`** (≤ 20 s hard budget; runs from `Build_TypoZen_NoTest.ps1`, `Build-Installer.ps1`, and `pre-commit` on `AppVersion` bump):
  Verifies compiled `.exe` version, `one-path-selftest.mjs`, `real-files-roundtrip-browser.mjs`, `real-files-properties-browser.mjs` (`PROPERTIES_QUICK=1`), `key-smoke-browser.mjs`, and `core-smoke-app.mjs` on a hidden desktop.
- **`node tests/run-gate.mjs`** (~25 s; runs from `Build_TypoZen.ps1`):
  Explicit list — no directory-globbing of helpers:
  - `parse-check.mjs` & `modules-selftest.mjs`
  - `one-path-selftest.mjs` (single owners, zero code copies, zero hidden catches — including `js/kokoro-worker.js`)
  - `docx-reader-selftest.mjs`
  - `real-files-roundtrip-browser.mjs` & `real-files-properties-browser.mjs`
  - `key-smoke-browser.mjs` & `controls-browser.mjs`
- **`tools/hooks/pre-commit`** runs only quick checks: `one-path-selftest.mjs` on `.js`/`.cs`, plus `real-files-roundtrip-browser.mjs` and `key-smoke-browser.mjs` on editor code.

### 2. Adversarial fuzzing (5–10 min before release)
- **`node tests/edit-fuzz-all.mjs [minutes]`** (1 to 5 min by how much editing code changed, 4 parallel lanes, new seeds each run; `Build-Installer.ps1` runs it):
  Runs `edit-fuzz.mjs` (plain text model-verified) and `edit-fuzz-mixed.mjs` (large mixed doc with tables, code, lists, images, PageDown/PageUp, Source round-trips, Find, slow-CPU throttling) across `pages` and `scroll`.
- **`node tests/selection-attack.mjs`** (~50 s, new seed each run):
  Randomized `Shift+click` / drag selections across block kinds in `scroll` and `pages`, testing Delete/Backspace/Enter/Cut/Copy/Paste/Bold/Italic/block formats and verifying exact undo and untouched-line preservation.

### 3. Real-app session & packaging (hidden desktop)
- **`core-smoke-app.mjs`** (~15 s): opens a book, verifies painted text, seeks, verifies hyphenation & justification; opens a doc, edits, saves to disk, verifies clean state and bytes on disk.
- **`app-chaos-fuzz.mjs`** (~1.5–2 min): single real-app session covering huge-file responsiveness, UTF-8 BOM/CRLF & UTF-16 LE save, `.epub`/`.docx`/`.pdf`/`.png`/`.html` + Read Aloud, Privacy Mode toggle, crash recovery, and random use: tabs, layouts, full screen, Find, typing and the Library in any order, checked after each move. `--random` runs the last part alone, as `Build-Installer.ps1` does.
- **Installer & MSIX packaging (release time only):**
  - `.\tools\Test-Installer.ps1` (~15 s)
  - `.\tools\Test-Packaged.ps1` + `node tests/packaged-smoke-app.mjs` (before Microsoft Store submission)

**Every check fails on any logged fault:** `fault-watch.mjs` fails any browser suite on `TZ FAULT` / uncaught errors (and `page-suite.mjs` watches `TZ FAULT` directly for standalone runs); `app-harness.mjs` fails any real-app suite on any `FAULT` line in `debug.log`.

---

## Rules That Stop Test Bloat From Coming Back

1. **A new bug becomes a new move in random editing or a step in `app-chaos-fuzz.mjs`, never a new file.** Fix the design/owner first (and add an invariant to `one-path-selftest.mjs` if a whole class can be ruled out mechanically).
2. **Hard 15-minute cap.** If `node tests/run-gate.mjs --release` approaches 15 minutes, something comes out or gets faster — never raise the cap.
3. **Fix everything first, then one final run** (Ed, 2026-12-27; a day was lost to a 13-minute run after every defect). A failed run is a list of
   things to fix: fix them all, with anything related found on the way, trying each fix by itself. Then the final tests, once. Never after each fix.
4. **A fault already in the last release blocks only if it loses text or freezes the app.**
5. **The commit hook runs only quick checks**, never minutes of tests per commit.
6. **What is intentionally not automated:** menus, themes, PDF export/OCR, Library covers, and individual voices are checked by using the app (the 60-second pre-submission check in `docs/releasing.md`).
