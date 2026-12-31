# TypoZen testing

**Ed's direction: testing is risk-based and proportional, and quality is built into the design** (`../../DIRECTION.md`). Tests check what the design cannot rule out.

Whoever makes a change asks what could go wrong, how likely it is and how bad it would be, and tests that much and no more. Lost text, a freeze or a crash is the worst that can happen; a label out of place is not. Ed is told in a line what was run, what was left out and why.

- **Typing comes first, before even Undo** (Ed, 2026-12-31): every key on the keyboard, Tab and Enter included, on new lines and old ones, in lists and in marks, and the file says just what was typed.
  Random editing never pressed Tab on a new line, and for three months the words before it were not saved.
- **Finish the changes, then test once.** A failed run is a list of things to fix together, not a reason to run it all again after each.
- **Root causes, not symptoms** (`../../DIRECTION.md`). When the design is the cause, bring Ed the redesign.
- **A test earns its place by catching real faults, or it goes.** 155 suites were archived on 2026-12-27 (git tag `archive/legacy-tests-2026-12-27`): 15 full runs had found 4 faults, and random editing about 30 in a day.
- **Quality over quantity: 5,000 lines of test code at most** (Ed, 2026-12-30). That is everything in `tests/` and `tools/Test-*`. Over that, nothing builds or commits (`TEST_LIMIT`, `one-path-selftest`; only Ed changes it). To test something new, widen a test that exists so that it covers more and finds more, or delete one that finds little; never a new file. The room below the limit is for redesigning the tests, not for filling: keep it. Every build shows the number, and warns when it has grown.
- **Design first, then look for bugs in what stays.** Code that is duplicated or badly designed is redesigned, merged or deleted, not searched for bugs. A bug hunt that reads the code, with agents, is worth doing when it brings back causes and the design change that ends each, not a list of defects: when findings share a cause, stop and fix the cause. Tell Ed first what it should give and what it costs. A soak test costs no credits, and does not replace either.
- **Of every finding:** would a real user meet it in normal use, how often, and how bad is it? What matters is fixed; the rest waits in `backlog.md`.
- **Every code change gets an independent review,** by a fresh agent that had no part in it: before the install when it touches editing, saving, opening or recovery or could do other harm, and always before a release. Give it the diff and what `node tests\reuse-review.mjs` lists as new. Start it without asking Ed. Tell Ed what it found, what was rejected and why, and what it could not check; note it under "Reviews" in `backlog.md`. If there was no review, say so.

## What there is

The scripts choose how much to run from what changed, and never check the same code twice.

| Command | Takes | For |
| --- | --- | --- |
| `node tests\run-gate.mjs --quick` | 25 s | Smoke test, in every build but a full release, which runs the release gate |
| `node tests\run-gate.mjs` | 30 s | The core checks, without the real app |
| `node tests\run-gate.mjs --release` | 3 min at most | Release gate: basic tests that prove the app works, nothing random. If it takes longer, something comes out |
| `node tests\edit-fuzz-all.mjs` | 1 to 5 min | Fuzz test of the editor, as long as the change calls for. Run by `Release.ps1 -Quick` |
| `node tests\app-chaos-fuzz.mjs --random` | 1 to 3 min | The real app used at random, when text could be lost (`RUN_APP_E2E=1`). Run by `Release.ps1 -Quick` |
| `node tests\edit-fuzz-all.mjs 180` | hours, unattended | Soak test. It keeps the PC busy, so ask Ed |
| `node tests\run-gate.mjs --hunt` | 30 min | Every random test. Only when Ed asks |

| Test | Covers |
| --- | --- |
| `one-path-selftest` | The design: one owner for each job, no copied code, no hidden error, no name used twice, no more timers, no more than 5,000 lines of tests |
| `real-files-roundtrip-browser`, `real-files-properties-browser` | Text comes back exactly as it was written |
| `key-smoke-browser` | Keys, paste, and no great slowdown in a long formatted paragraph |
| `docx-reader-selftest` | Word files |
| `edit-fuzz`, `edit-fuzz-mixed` | Random editing in every layout: ordinary typing with the whole keyboard, checked against the file, then Source, Find and Replace, a slow PC |
| `core-smoke-app` | A whole job in the real app: write, edit, save, close, reopen, same text and place |
| `app-chaos-fuzz` | Huge files, odd encodings, every kind of tab, detached tabs, a file changed on disk, Privacy Mode, crash recovery |
| `Test-Installer.ps1`, `Test-Packaged.ps1` | The installer and the Store package |

**Not tested:** menus, buttons and most windows, themes, PDF export, Library covers, the sound of a voice, Save As over a file. Look at them in the app when they changed. No baseline of speed is kept, so a gradual slowdown fails nothing: for a change to typing, arrow keys, formatting or
drawing, time the old version (`tools/measure/`) against the new on ordinary, very long and heavily formatted text.

## A test worth having

- It fails on a build with the fault. One that has never been seen to fail proves nothing.
- It works like a person: real keys and mouse, a large untidy document, going back, a wrong turn and an undo.
- It checks what the user sees and keeps: the text, the place, the bytes on disk. Not "no error". Any logged fault fails it.
- It waits for the thing itself (`settle.mjs`, `page-rest.mjs`), never for a time.

## Running the real app

- It runs on a hidden desktop with a throwaway profile. Keep TypoZen closed meanwhile: a file Ed opens would go to the hidden copy.
- `core-smoke-app` borrows the clipboard and puts it back; it cannot run while the PC is locked.
- **Never use `TYPOZEN_E2E_KILL=1`:** it ends Ed's open editor.
- `TYPOZEN_EXE=bin\TypoZen.exe` points it at staging or the installed copy.
