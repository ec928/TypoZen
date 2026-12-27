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

If the page code (`TypoZen_Template.html`, `css/`, `js/`, `js/modules/`, `js/vendor/codemirror/`) has not changed since `edit-fuzz-all.mjs` last passed (`random-editing.json`), `--release` skips random editing automatically (~3.5 min total).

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
- **`node tests/edit-fuzz-all.mjs [minutes]`** (default 5 min, 4 parallel lanes, new seeds each run; `Build-Installer.ps1` refuses code without `--check` passing):
  Runs `edit-fuzz.mjs` (plain text model-verified) and `edit-fuzz-mixed.mjs` (large mixed doc with tables, code, lists, images, PageDown/PageUp, Source round-trips, Find, slow-CPU throttling) across `pages` and `scroll`.
- **`node tests/selection-attack.mjs`** (~50 s, new seed each run):
  Randomized `Shift+click` / drag selections across block kinds in `scroll` and `pages`, testing Delete/Backspace/Enter/Cut/Copy/Paste/Bold/Italic/block formats and verifying exact undo and untouched-line preservation.

### 3. Real-app session & packaging (hidden desktop)
- **`core-smoke-app.mjs`** (~15 s): opens a book, verifies painted text, seeks, verifies hyphenation & justification; opens a doc, edits, saves to disk, verifies clean state and bytes on disk.
- **`app-chaos-fuzz.mjs`** (~1.5–2 min): single real-app session covering huge-file responsiveness, UTF-8 BOM/CRLF & UTF-16 LE save, `.epub`/`.docx`/`.pdf`/`.png`/`.html` + Read Aloud, randomized tab/surface/layout/Find/Library chaos + typing, Privacy Mode toggle, and crash recovery.
- **Installer & MSIX packaging (release time only):**
  - `.\tools\Test-Installer.ps1` (~15 s)
  - `.\tools\Test-Packaged.ps1` + `node tests/packaged-smoke-app.mjs` (before Microsoft Store submission)

**Every check fails on any logged fault:** `fault-watch.mjs` fails any browser suite on `TZ FAULT` / uncaught errors (and `page-suite.mjs` watches `TZ FAULT` directly for standalone runs); `app-harness.mjs` fails any real-app suite on any `FAULT` line in `debug.log`.

---

## Rules That Stop Test Bloat From Coming Back

1. **A new bug becomes a new move in random editing or a step in `app-chaos-fuzz.mjs`, never a new file.** Fix the design/owner first (and add an invariant to `one-path-selftest.mjs` if a whole class can be ruled out mechanically).
2. **Hard 15-minute cap.** If `node tests/run-gate.mjs --release` approaches 15 minutes, something comes out or gets faster — never raise the cap.
3. **A failure reruns only itself.** Fixing page code means one more random editing run.
4. **A fault already in the last release blocks only if it loses text or freezes the app.**
5. **The commit hook runs only quick checks**, never minutes of tests per commit.
6. **What is intentionally not automated:** menus, themes, PDF export/OCR, Library covers, and individual voices are checked by using the app (the 60-second pre-submission check in `docs/releasing.md`).
