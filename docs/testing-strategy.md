# TypoZen Testing Strategy

**Quality comes from the design; tests check what the design cannot rule out (Ed, 2026-12-26).**
The 155-suite / 41,066-line legacy test suite was archived at git tag `archive/legacy-tests-2026-12-27` and removed from active `tests/` (Ed, 2026-12-27): 15 full 14-minute runs caught only 4 traceable product faults while random editing found ~30 in a single day, and maintaining 41,000 lines of scripted one-bug tests slowed every iteration.

**A release only proves that TypoZen works. Random tests are run on what changed, before it; the whole app is not hunted for bugs (Ed, 2026-12-29; rule 4).** Until 0.41.0 every release was also a random search for
bugs, and could only end when a search found nothing.

| | Command | Takes | What it does |
| --- | --- | --- | --- |
| **Release** | `node tests\run-gate.mjs --release`, run by `tools\Release.ps1 -Full` | 3 min at most (2 min 20 s) | Basic tests, the same every time, nothing random: the core checks; the real app opens a book, edits and saves a document; a huge file; odd encodings; Word, PDF, picture and web page; Privacy Mode; crash recovery |
| **Soak test** | `node tests\edit-fuzz-all.mjs 180` | hours, unattended | Fuzz testing of the editor for as many minutes as given. No AI credits while it runs. **Preferred for looking for editing faults** (rule 4) |
| **Hunt** | `node tests\run-gate.mjs --hunt` | about 30 min | Every random test. It never stops at a fault; all are listed at the end. **Only when Ed asks for it** (rule 4) |

**The usual names** (Ed, 2026-12-29), to be used with Ed and in new text: **smoke test** (the quick checks on every build), **release gate** (the release check), **fuzz test** (random editing, random use of the app),
**soak test** (a fuzz test left running for hours), **regression** (something that worked before and does not now), **code review**, **root cause**.

### Which test, when: the AI decides (Ed, 2026-12-29)

Ed should not have to ask for a kind of test, or manage it. Whoever does the work picks from this by what changed and what could go wrong, runs what is independent at the same time, and
says in a line what was run, what was left out and why. Ask Ed only for what needs the PC for hours, or TypoZen closed.

| Kind | Asks | Use it when | What there is |
| --- | --- | --- | --- |
| **Unit** | Does this one part do its job? | A part with clear input and output changed: the Word reader, the text model | `docx-reader-selftest`, `modules-selftest`, `real-files-*` |
| **Integration** | Do two parts agree where they meet? | The messages between window and page, Preview and Source, or the file and what is drawn changed. **Most of TypoZen's faults were here** | `real-files-roundtrip`, the Source round trips in `edit-fuzz-mixed`, `core-smoke-app` |
| **Functional** | Does the feature do what it is meant to? | A feature is added or changed: its ordinary use, its edges, and what it must refuse | `key-smoke`, `controls`, `selection-attack` |
| **System** | Does the whole app work? | The window, files, tabs, saving or recovery changed | `core-smoke-app`, `app-chaos-fuzz` |
| **End-to-end** | Can a user finish a whole job? | A release, or a change that crosses several parts: open, edit, save, close, reopen, and find the same text and place | `core-smoke-app` opens, edits and saves; `app-chaos-fuzz --random` closes and reopens tabs |
| **Regression** | Does what worked still work? | Every change: the smoke test, and the fuzz tests of what changed | `run-gate --quick`, `edit-fuzz-all` |
| **Recovery** | Is the text safe when something breaks? | Saving, recovery or start-up changed: a crash, a full or absent disk, a file changed by another program | Crash recovery in `app-chaos-fuzz` |
| **Compatibility** | Does it cope with what others make? | Reading or writing a format, or pasting, changed | `real-files-*`, odd encodings in `app-chaos-fuzz` |
| **Install** | Does it install, upgrade and uninstall cleanly? | The installer, packaging or version changed | `Test-Installer`, `Test-Packaged`, `Verify-Installed` |
| **Performance** | Is it as fast as it was? | Typing, opening, drawing, start-up or anything run on every key changed. Compare with the version before, on the same PC and power | `tools/measure/perf-probe`, `source-latency`. **Gap: they only report; no baseline is kept, so a slowdown fails nothing** |
| **Stress** | What happens at the limits? | Anything that grows with the document, or waits for a disk | The huge file in `app-chaos-fuzz`; the slowed processor and large file in `edit-fuzz-mixed` |
| **Soak** | Does it still work after hours? | Editing code changed a good deal, or stability is in question | `edit-fuzz-all.mjs 180` for the editor. **Gap: the real app has not been left running for hours, and nothing watches its memory** |

**End-to-end scenarios are the backbone of the smoke test and the release gate** (Ed, 2026-12-29). One real job, done the way a user does it, covers functional, integration, regression, recovery and
compatibility at once. Look first at whether a scenario can take the new check as a step. The ones a release has to pass:

1. **Write:** new document, type, format, list, table and picture, undo and redo, Source and back, save, close, reopen: the same text and the same place.
2. **Somebody else's file:** open a Word file and an oddly encoded text file, paste from another program, edit, save, reopen: nothing lost or changed that was not edited.
3. **It breaks:** type without saving, end the app, start it again: the text is back, in its place, and can be saved.
4. **Read:** open a book, go to a chapter, change layout and size, highlight, close, reopen: the same place and the same highlight.

**A scenario is only worth having if** (Ed, 2026-12-29: there are useful ones and useless ones):

- **It has failed on a build with a real fault.** Run it on an old version with a known one (0.41.2 loses spaces and highlights). One that passes there proves nothing: change it or drop it.
- **It works like a person:** real keys and mouse, a long and untidy document, going back to change the middle, a wrong turn and an undo. Not one word typed at the end of an empty file.
- **It checks what the user would see and keep:** the bytes in the file, the text on the screen, the cursor and the place, against what was worked out beforehand. Not "no error", and not the app's own word for it.
- **It checks at every join** (after Source, after save, after reopening), so a failure says where. Everything not touched must be exactly as it was.
- **The document and the order of the middle steps vary from run to run** outside the release gate, with a seed to repeat them. In the gate they are fixed.

**Where they are:** 1 is `core-smoke-app`, 3 is in `app-chaos-fuzz`, 2 and 4 are only partly in either. They say that something is broken, not always where, and take the usual path: unit tests find the place, and fuzz tests the unusual.

These kinds overlap, and one test can serve several. It is a list to think with, not one to tick off: name the way the change could fail, and run what would show it.
A gap is closed by a step in a test that exists, not a new file (rule 1).

### Quick installs: random testing by risk (Ed, 2026-12-27)

`tools/Release.ps1 -Quick` (x.y.Z only, this PC only) runs random tests aimed at what changed, and installs nothing if they fail:

| When | Runs | For |
| --- | --- | --- |
| Editing code changed | `edit-fuzz-all.mjs` | 1 minute, and one more for every 60 lines changed (typing, selecting, undo and saving count double), up to 5 |
| Something that could lose text changed (editing, Word files, opening, saving, recovery) | `app-chaos-fuzz.mjs --random` | 60 s, and 20 s for each part of the app that changed since it last passed, up to 150 s; most moves go to those parts |

A random move must be able to fail. It says what has to be true afterwards whatever the order was (the place, the window's size, the text, the match
on screen); a loop that only moves about is not a test. Prove a new one on a build that has the bug.

---

## Active Test Inventory

### 1. Per-build & commit checks (~15–25 s, zero window)
- **`node tests/run-gate.mjs --quick`** (≤ 25 s hard budget; runs from `Build_TypoZen.ps1`, and from `pre-commit` on an `AppVersion` bump that has not passed yet):
  Verifies compiled `.exe` version, `one-path-selftest.mjs`, `real-files-roundtrip-browser.mjs`, `real-files-properties-browser.mjs` (`PROPERTIES_QUICK=1`), `key-smoke-browser.mjs`, and `core-smoke-app.mjs` on a hidden desktop.
- **`node tests/run-gate.mjs`** (~45 s, no window; the first part of `--release`):
  Explicit list — no directory-globbing of helpers:
  - `parse-check.mjs` & `modules-selftest.mjs`
  - `one-path-selftest.mjs` (single owners, zero code copies, zero hidden catches — including `js/kokoro-worker.js`)
  - `docx-reader-selftest.mjs`
  - `real-files-roundtrip-browser.mjs` & `real-files-properties-browser.mjs`
  - `key-smoke-browser.mjs` & `controls-browser.mjs` (`key-smoke-browser.mjs` includes compact `pasteLikeCtrlV` checks for Word, Google Docs, Excel `<table>`, multiline rich HTML pasted into a table cell, and pasting over a selected picture)
- **`tools/hooks/pre-commit`** runs nothing when this exact code has passed (`run-gate.mjs --passed`), and otherwise only quick checks: `one-path-selftest.mjs` on `.js`/`.cs`, plus `real-files-roundtrip-browser.mjs` and `key-smoke-browser.mjs` on editor code.

### 2. Random editing (when editing code changed)
- **`node tests/edit-fuzz-all.mjs [minutes]`** (1 to 5 min by how much editing code changed, 4 parallel lanes, new seeds each run):
  Runs `edit-fuzz.mjs` (plain text model-verified) and `edit-fuzz-mixed.mjs` (large mixed doc with tables, code, lists, images, PageDown/PageUp, Source round-trips, Source editing round-trips with `Ctrl+Z`/Backspace, Find/Replace + `Ctrl+Z`, Find, slow-CPU throttling) across `pages` and `scroll`.
- **`node tests/selection-attack.mjs`** (~50 s, new seed each run):
  Randomized `Shift+click` / drag selections across block kinds in `scroll` and `pages`, testing Delete/Backspace/Enter/Cut/Copy/Paste/Bold/Italic/block formats and verifying exact undo and untouched-line preservation.

### 3. Real-app session & packaging (hidden desktop)
- **`core-smoke-app.mjs`** (rebuilt 2026-12-30): one working session in the real app, with real keys, mouse, clipboard and Windows' own dialogs. It keeps its own copy of the text and compares the app's text, what is painted and the file on disk with it after every step. A seed varies words and places: `RUN_APP_E2E=1 node tests/core-smoke-app.mjs 41`.
  - **Whole, about 55 s** (release; up to 85 s on a busy PC): a new note and its first save; code, a web page, a PDF and a book copied into it; the note pasted into the middle of a 4,582-line document and edited in 2 pages, 1 page and scroll; undo and redo step by step; Reset, search, panels, Library; Privacy Mode; close, start again, same text and place.
  - **Quick, 15 to 25 s** (`SMOKE_QUICK=1`, every small build): a book, then the round of editing in 2 pages, and the save.
  - **It needs the clipboard:** it puts back what was there, and it cannot run while the PC is locked. It says so.
  - **Left out, because it cost more time than it proved** (Ed: efficiency and outcomes before full scope): Settings, Stored Data, Voice Sampler, Syntax & Shortcuts and About, opened only to see that they open; copying from Word (it is only shown); zoom, fonts and themes; Save As over a file, a file changed by another program, moving and detaching tabs, Read Aloud, Zen and full screen.
- **`app-chaos-fuzz.mjs`**: huge-file responsiveness, UTF-8 BOM/CRLF & UTF-16 LE save, `.epub`/`.docx`/`.pdf`/`.png`/`.html` + Read Aloud, Privacy Mode toggle, external disk conflict (clean auto-reload vs. dirty buffer not silently overwritten), detached-tab lifecycle (detach → edit → wake main → wake detached → redock via `debug_detached:`), crash recovery: the same every time, for the release check. `--random` is random use alone (with `TypoZen_DetachedTabs.cs` tracked under `window`), for when code that could lose text changed: tabs, layouts, full screen, Find, typing and the Library in any order, checked after each move.
- **Installer & MSIX packaging (release time only):**
  - `Test-Installer.ps1` (~15 s): run by `Release.ps1` when `TypoZen.iss` changed
  - `Test-Packaged.ps1` with `packaged-smoke-app.mjs` (~20 s): run by `Release.ps1 -Publish`, before anything is sent

**Every check fails on any logged fault:** `fault-watch.mjs` fails any browser suite on `TZ FAULT` / uncaught errors (and `page-suite.mjs` watches `TZ FAULT` directly for standalone runs); `app-harness.mjs` fails any real-app suite on any `FAULT` line in `debug.log`.

---

## Rules That Stop Test Bloat From Coming Back

1. **A new bug becomes a new move in random editing or a step in `app-chaos-fuzz.mjs`, never a new file.** Fix the design/owner first (and add an invariant to `one-path-selftest.mjs` if a whole class can be ruled out mechanically).
2. **The release check takes 3 minutes at most.** If it takes longer, something comes out — never put random testing back in it.
3. **Fix everything first, then one final run** (Ed, 2026-12-27; a day was lost to a 13-minute run after every defect). A failed run is a list of
   things to fix: fix them all, with anything related found on the way, trying each fix by itself. Then the final tests, once. Never after each fix.
   0.41.0 broke this two days after it was written: five faults, fixed one at a time with a new run after each, took 2 hours 14 minutes.
4. **No whole-app hunts by agents, and no rewrites for stability** (Ed, 2026-12-29). Two hunts, with seven agents reading the app each time, reported 51 faults and then 50,
   nearly all old. Their brief was careful, and some of the faults were well worth fixing. But it sent them to unusual cases that the random tests do not reach, and the
   second time to code the first hunt had not named, and it did not ask how likely a fault is in everyday use. So the number says little about how stable the app
   is, a second 50 does not mean the first fixes failed, and "hunt until nothing is found" may not end. It took a large share of a week's credits, and Ed noticed no difference. Instead:
   - **Ask of every finding, before anything else: would a real user do this in normal use, and how often?** Then: how bad is it if it happens? The AI running the
     work answers this itself, and does not leave it to Ed. Rank by both, and drop the noise. What only happens to somebody trying to break the app (a hundred tab
     changes in a few seconds) is not fixed, unless it destroys a saved file. Rare but ordinary counts as normal use: a drive that goes away, the PC going to
     sleep, a file only in OneDrive.
   - **Fix what a user is likely to meet, and anything in normal use that loses text or freezes the app.** The rest goes in `backlog.md` with how likely it is, and waits there.
   - **Test what changed.** The quick checks on every build. The random tests in the table above when editing code, or code that could lose text, changed, and
     the review (rule 5). Nothing for a search or a question.
   - **Fix the cause, at the size of the fault.** Use the function that already does the job, look for the same fault in the other places that do that job, and
     have `one-path-selftest` refuse the old way where it can. That is not a reason to rework the area round it.
   - **Measure before calling an area unstable.** Run the same everyday actions on an older version and on this one, at human speed: keys sent faster than a person
     types, or before the app has taken the new place, give faults that are not there. A rewrite needs such a measured fault, and Ed's yes.
   - **Prefer the PC to agents for finding faults** (Ed, 2026-12-29). A priority, not a sequence: the goal is a good outcome for a sensible use of credits, and nothing waits for a soak test that does not need its result. A soak test costs no credits while it runs, and what it finds did happen and can be replayed. The hunts had it backwards: about half an
     hour of random tests, and fourteen agents. When editing code has changed a good deal, or somebody asks how stable the editor is, offer Ed a soak test for when the PC is free; it needs Ed's yes, as it
     keeps the PC busy. It is never part of a release. Afterwards: all failures together, grouped by cause, each with the questions above, and the faults per 10,000 edits, to compare versions.
     An agent looks only at a named area the random tests cannot reach (opening files, books, saving), never at everything, and can do so while the run is going.
   - **The whole app is hunted by agents only if Ed asks for it.** Then nothing is fixed until all of it is in, and every finding is tried out before it is believed.
5. **Every code change is reviewed by another agent before it is released, and none is reviewed twice** (Ed, 2026-12-29). In 0.41.3 the review took 7 minutes and
   found that a delete could flatten a code block, a fault made by the fix itself, which every test had passed. Text in the docs alone needs none.
   - **A major change is reviewed at once:** when its batch is finished, before the final tests and the install. Major is anything in editing, saving, opening or
     recovery, whatever its size, and anything else that is more than a few lines or could do harm.
   - **A small change can wait.** It can be installed on Ed's PC, and is added to "Reviews" in `backlog.md` in the same go. **Never more than 5 wait:** with 5 on
     the list, they are reviewed together before a sixth is installed. A review of a major change takes the waiting ones with it.
   - **Before a public release,** whoever does it goes through every commit since the last release (`git log <last tag>..HEAD`) against that list. What has no review, or is
     not on the list at all, is reviewed together, once. What has been reviewed is not reviewed again. If all of it has been, there is no review to do.
   - **How:** one read-only agent for the batch, Sonnet at medium thinking (Ed, 2026-12-29): no edits, builds, commits or agents of its own, and as much work as the change is worth. On Ed's PC `.claude/agents/reviewer.md` sets all of that. It gets the diff as a file, what each change is for,
   - **Asked of every fix: does this fix the cause, or just this case?** (Ed, 2026-12-30.) Spaces needed care in about twenty places until they became ordinary characters. A fix that adds a condition for one kind of line, key or view is a warning: look for the design change that lets it, and others like it, be deleted.
     and the question in rule 4 (would a real user meet it, how often, how bad). No quota: "nothing found" is a good answer. Whoever made the changes checks each finding
     in the code before acting on it. Fixes made because of the review get a short second look, at those lines only.
   - **Written down when done:** the change is taken off the waiting list and its version goes on the reviewed line. No need to ask Ed first: this is the yes to starting that agent.
6. **A release is stopped only by a basic test that fails**, or by a known fault that loses text or freezes the app.
7. **The commit hook runs only quick checks**, never minutes of tests per commit, and **the same code is never checked twice** (`docs/releasing.md`, section 1).
   Real-app suites run one at a time, after the core checks: side by side was no faster (144 s against 139) and nearly used up a 16 GB laptop's memory.
8. **What is intentionally not automated:** most menus and windows, themes, PDF export/OCR, Library covers, and individual voices are checked by using the app (the 60-second pre-submission check in `docs/releasing.md`).
