# TypoZen Testing Strategy

**Quality comes from the design; tests check what the design cannot rule out (Ed, 2026-12-26).** Between 23 and 26 December the full set ran 15 times at
about 14 minutes and found four faults in TypoZen that could be traced; random editing found about 30 in one day. So the full set is no longer
a step before a release, and the suites were cut to those that guard something nothing else does (`backlog.md`, "Code health plan", step 3). Do not
add a suite for one fault. Change the design so that the fault cannot come again; if a check is still needed, it is a case in a core suite or an action in random editing.

TypoZen’s tests are organized into **three outcome-focused tiers** so routine iteration stays fast, releases are guarded by randomized gesture/invariant sweeps rather than happy-path scripts alone, and real-app E2E runs stay scoped to what changed.

---

## Tier 1 — Fast Core (~2 min, every release & every editor change)

Two fast entry points:

- **`node tests/version-smoke.mjs`** (~13 s, 20 s hard budget):
  Runs automatically from `Build_TypoZen_NoTest.ps1`, `Build-Installer.ps1`, and `tools/hooks/pre-commit` (when `AppVersion` changes). Verifies the compiled `.exe` version, `real-files-roundtrip-browser.mjs`, `real-files-properties-browser.mjs` (`PROPERTIES_QUICK=1`), `key-smoke-browser.mjs`, and `core-smoke-app.mjs` on a hidden desktop.
- **`node tests/run-gate.mjs --tier fast`** (~2 min):
  Runs the high-signal headless core in parallel without the multi-minute fuzzers:
  - `parse-check.mjs` & `modules-selftest.mjs` (syntax + no cross-module function shadowing)
  - `real-files-roundtrip-browser.mjs` & `source-browser.mjs` (corpus & Source-mode serialization integrity)
  - `keyboard-editing-browser.mjs`, `find-browser.mjs`, `caret-browser.mjs`
  - `edit-keeps-source-browser.mjs`, `format-marks-browser.mjs`, `paste-browser.mjs`
  - `basic-features-browser.mjs` (each common feature used the ordinary way) & `controls-browser.mjs` (every control pressed once)

**When to run:** Every release (`Build_TypoZen.ps1` runs it) and after any editor/parser/formatter change. Add areas with `--also "table|source"`. What else a release needs is chosen by what changed: `releasing.md`, "What to test".

---

## Tier 2 — Random editing, and the suites for what changed

**Random editing comes first: it is what finds faults** (`edit-fuzz-all.mjs`, below; every release).

**Every suite also fails on a fault the page or the window reports,** whatever it was checking (`fault-watch.mjs`, loaded by `run-gate`,
`version-smoke` and `edit-fuzz-all`; `app-harness.mjs` reads `debug.log`). A suite run by hand has it with `--import ./tests/fault-watch.mjs`.

- **`.\tests\run-tests.ps1`** (or `.\Build_TypoZen.ps1 -Full`), ~14 min on the laptop, **not a step before a release**. It runs all headless suites.
  Among them, worth running alone after a change to editing:
  - **`selection-attack.mjs`**: Randomized `Shift+click` / drag selections from any block type to any block type in **both editing layouts** (`scroll`, `pages`), pressing real keys (`Delete`, `Backspace`, `Enter`, `Shift+Enter`, typing, `Ctrl+X/C/V`, `Ctrl+B`, `Ctrl+I`), and applying the bullet, numbered, quote and heading formats as the right-click menu does (`fmt:` messages), and asserting:
    1. No lost or duplicated tokens
    2. Lines outside the selection stay byte-identical (the lines of a table the selection touches are excused; a numbered list below an Enter may count on)
    3. `Ctrl+Z` restores the exact document in the expected step count
    4. The next typed character lands at the cut
    5. A word left in a table is still in its column
    6. Bold and italic do not change the words shown

    It runs for 50 seconds with **a new seed each run** (printed; `TZ_SEED=<n>` or the second argument repeats one), about 90 cases of several thousand possible. A pass means those cases passed. It counts words, so it cannot judge markup: when it is changed or a new action is added, read what it saved for a sample of cases.
  - **`key-fuzz.mjs`**: Not random: each of 10 key sequences at the start and end of 25 words, one per block kind (500 fixed cases).
  - **`long-edit-sweep.mjs`**: Eight edits at five positions in each layout of a 900-line file (`SWEEP_LINES=3000` for scrolling Preview's own window).
  - **`line-joins-browser.mjs`**: Splitting, joining and deleting lines at bold, lists, rules, pictures and spaces: 63 cases, each in a long and a short file, in two pages and one column, and what Source then shows.
  - **`controls-browser.mjs`**: Presses every visible toolbar/menu control across UI states.

**Before every release, run random editing** (not in the gate; it found about 30 defects on 2026-12-24 that the gate had passed). `Build-Installer.ps1`
refuses code it has not passed on:

      node tests/edit-fuzz-all.mjs            every layout, new seeds, about 5 minutes
      node tests/edit-fuzz-mixed.mjs <scroll|pages> <seed>
      node tests/edit-fuzz.mjs <scroll|pages> <seed>

`edit-fuzz-mixed` types, deletes, pastes, formats and undoes at random in `large-scroll-mixed.md` and checks that only the lines at the caret change, that Undo gives the document back, and that no stray marks are left. `edit-fuzz` does it in plain text and compares the file with a model of what it should be. `FUZZ_SECONDS` sets the length, four at a time is fine on the laptop, and the same seed repeats a run. Use new seeds. When one fails, press its last keys in a small document, then add the case to `line-joins-browser.mjs`.

**Layouts:** set one with `setLayout` or `layoutCmd` from `tests/layouts.mjs` (`scroll`, `page`, `pages`; `spreads` for a PDF), the command the app sends. A document has no two-column scrolling: the "2-Col scroll" cases up to 0.33.8 were two pages run twice.

**Rule for new bugs:** Prefer adding the missing gesture, block kind, or invariant to `selection-attack.mjs` (or the core editing suites) rather than creating another isolated one-off `*-selftest.mjs` file.

---

**One file for a subject, in groups:** `group(name, options, checks)` from `page-suite.mjs` (a page in headless Chrome) or `app-suite.mjs` (the real app,
opened once for all groups on one file). An argument runs only the groups with that in their name. Every page suite uses it,
and none starts Chrome itself. Three groups run at a time. `sleep(ms)` there is a limit, not a wait: it ends as soon as the page has nothing left to
do (`page-rest.mjs` counts its timers, frames, requests and transitions). `pause(ms)` is real time, for a loop that asks again.

---

## Tier 3 — Real App Shell & MSIX Packaging (scoped by subsystem)

- **Subsystem-scoped `*-app.mjs`:**
  Instead of running all 80 `*-app.mjs` suites blindly, filter to the subsystem touched:
  ```powershell
  $env:RUN_APP_E2E='1'; node tests/run-gate.mjs --app-filter edit
  $env:RUN_APP_E2E='1'; node tests/run-gate.mjs --app-filter pdf
  ```
- **Store MSIX verification (mandatory before Microsoft Store upload):**
  ```powershell
  .\tools\Test-Packaged.ps1 -Remove
  ```
  Registers the built `dist-msix\TypoZen.msix` and runs `packaged-smoke-app.mjs` inside its real Windows AppContainer.
