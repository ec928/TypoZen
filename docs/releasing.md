# Releasing TypoZen

How a change becomes a release, and the things that have gone wrong doing it.

This file is **public**, like the rest of the repository. Keep account-specific detail —
dashboard URLs, local paths, machine names — in `docs/internal/` instead, which is
ignored by git. Anything here should be true and useful to a stranger.

`README.md` is the product's public face: what TypoZen is and how it behaves. This is the
operational counterpart, and the two should not overlap. If you are tempted to explain
build machinery in the README, it belongs here.

---

## 1. The loop

One version number, one build, one deploy target. In order:

| Step | Command | Notes |
| --- | --- | --- |
| Bump | edit `AppVersion` in `TypoZen_App.cs` | the single authority; everything else derives from it |
| Random editing | `node tests\edit-fuzz-all.mjs` | ~5 min, no window. See **What to test** below |
| Build | `.\Build_TypoZen.ps1` (`-Also "table\|source"`) | runs the core suites and any you add, compiles, stages assets to `bin/` |
| Portable | `.\tools\Build-Portable.ps1` | assembles `dist/` |
| Installer | `.\tools\Build-Installer.ps1` | writes `dist-installer\TypoZen-Setup-X.Y.Z.exe` |
| Verify it | `.\tools\Test-Installer.ps1` | ~15s; installs, hash-checks, uninstalls |
| Deploy | run the setup exe silently | see **Deploying a build** below |
| Zip | `Compress-Archive -Path dist\* …` | archive it; shipped zips are never deleted |
| Release | `gh release create vX.Y.Z <zip> <setup.exe> --notes-file …` | |
| Package, **last** | `.\tools\Build-Msix.ps1`, then `.\tools\Test-Packaged.ps1` | writes `dist-msix\TypoZen.msix`, unsigned |

**The MSIX is built last, once everything else has passed and nothing is left to fix.** Ed uploads it
by hand, and 0.32.1's was obsolete the same day: the faults were found after it was built. Before
it, look at the app itself in a narrow and a wide window, on a document, a book, a PDF and an image,
switching between them -- that is where all of 0.33.0's faults were, behind a green gate. `Build-Msix.ps1`
refuses unless `bin\` is the committed, tagged release.

**Every build also runs `tests/version-smoke.mjs`:** `Build_TypoZen_NoTest.ps1` after compiling, `tools/hooks/pre-commit` when `AppVersion` changes, and `Build-Installer.ps1` before it packages. The exe's version, no job done in a second place (`one-path-selftest`), the real-files checks, the worst keys pressed for real, and the real app on a hidden desktop, all at once. 20 seconds, and going over is a failure: make it faster rather than raise the number.
On a laptop on battery Windows runs windowless programs at about a third of full speed, so
`version-smoke` and `run-gate` start `tools/Full-Speed.ps1`, which asks for full speed for the
run's own processes only and changes no setting.

### What to test

Quality comes from the design (`architecture.md`, "Design principles"); these checks are for what the design cannot rule out. They are proportionate
to the change, not everything every time (Ed, 2026-12-24). The full suite had passed 0.33.0 and 0.33.4 with their faults in them; looking at the
app and random editing found those.

**Every release, the minimum** (about 10 minutes, most of it unattended):

1. `.\Build_TypoZen.ps1`: the core suites, about 2 minutes. Saving leaves real files as they were, the
   ordinary writing keys, undo, each common feature used once, every control pressed once.
2. `node tests\edit-fuzz-all.mjs`: 5 minutes of random editing with new seeds. **Never skip it: it finds the most.** Nothing checks yet that it was
   run (`backlog.md`, "Code health plan", step 3).
3. Look at the app: a narrow and a wide window; a document, a book, a PDF and an image; switch between them.
4. `core-smoke` on the installed copy: 10 seconds. It also fails if the app logged a fault of its own while it ran.
5. **Review the code for reuse** (Ed, 2026-12-25). `node tests\reuse-review.mjs` lists every function and listener that
   is new since the last release. For each: does something already do this job? If so, use that and delete the new
   one. Write up what was found in `docs/reuse-review.md` under the heading it prints. `Build-Installer.ps1` refuses
   without it, and refuses again if code is added afterwards. Tests find what a change broke; this finds what
   will break next, when one of two copies is fixed and the other is not.

**Then add what the change could have broken:**

| Changed | Add |
| --- | --- |
| How lines are typed, joined, pasted or saved | random editing for 15 minutes; `-Also "line-joins\|paste\|undo\|large-"` |
| Tables, lists, formatting | `-Also "table"`, `"list\|bullet\|ol-"`, `"format\|mark"` |
| Source view | `-Also "source"` |
| Columns, pages, scrolling, what Preview mounts | `-Also "page\|pagin\|twocol\|virt\|scroll"`; `long-edit-sweep.mjs` |
| Books | `-Also "epub\|book\|read"`; app suites `--app-filter "epub\|book"` |
| PDF | app suites `--app-filter pdf` |
| Read Aloud | `-Also "narrat\|speech\|voice\|kokoro"`; listen to a page |
| Window, menus, Settings, Fast Start | the app suite of that name |
| Tabs, opening and closing files | app suites `--app-filter "tab"` |
| The installer or package | `Test-Installer.ps1`, `Test-Packaged.ps1` |

**The full set (`-Full`, 172 suites, about 14 minutes on the laptop) is not a step before a release** (Ed, 2026-12-26). For a change that reaches most of
these, such as the document model or the page's layout, run random editing for 15 minutes and the areas above. `-Full` goes when the suites have been cut.

**`bin/` is staging, not disposable.** It exists so a build can be proven before it
reaches the run location. `obj/` is the disposable one.

### The installer

`tools/TypoZen.iss` builds an ordinary Windows installer from the same `dist/` payload as
the zip, for users who want a Start Menu entry and an uninstall entry. It is **per-user**
(`PrivilegesRequired=lowest`), installs to `%LocalAppData%\Programs\TypoZen`, and
raises no UAC prompt — which also means it works on a locked-down machine, where a
machine-wide installer does not.

It is **unsigned like everything else here**, so it does not reduce the two warnings a
downloader clicks through; it only improves what they have afterwards. Unlike the MSIX it
*is* safe to publish beside the zip: an unsigned installer runs after a SmartScreen
override, whereas an unsigned MSIX cannot be installed at all.

`AppId` in the `.iss` is a fixed GUID. **Never change it** — it is how Windows
recognises an upgrade rather than a second copy.

**`Test-Installer.ps1` backs up the Start Menu shortcut, and that is not paranoia.**
`[Icons]` writes to `{autoprograms}`, the real per-user Start Menu, no matter what `/DIR`
says on the command line, and it silently overwrites what is already there. `/NOICONS`
does not prevent it: that switch only ticks a checkbox on the wizard page this installer
disables. A silent test install therefore clobbers the developer's own TypoZen shortcut,
and the uninstall that follows deletes it. That happened on 2026-09-15, and the shortcut
had to be rebuilt by hand from the sibling apps' pattern.

The same run first reported the optional tasks as correctly skipped while it was in fact
reading a desktop shortcut that had been there since July — the check could not have
failed. Assertions about shortcuts and file associations must compare against a snapshot
taken *before* the install, and be control-verified with the tasks switched on.

### Deploying a build

**Deploy by running the real installer silently, not by copying files over the installed
folder:**

```
.\tools\Build-Portable.ps1
.\tools\Build-Installer.ps1
dist-installer\TypoZen-Setup-<version>.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS="assocmd,assocepub"
```

A locally built exe carries no Mark of the Web, so nothing prompts and no window appears.
It costs about 25 seconds more than a file copy and keeps Windows' own record honest:
files, registry, file associations, shortcuts and the Settings -> Apps entry all end up
describing the build that is actually installed. Copying files over the top updates the
app but leaves the installed version, so Settings reports a version nobody is running.

Pass `/TASKS` explicitly. Inno remembers wizard selections for a repeat install, but what
it does with them in silent mode is unverified here -- state the tasks rather than find
out.

**Check which executable the tester's shortcut actually launches before asking anyone to
test anything.** Several copies of this app can exist at once -- the compile output in the
project root, the staging copy, and the installed one -- and running the installer
repoints the Start Menu and desktop shortcuts at the installed copy without saying so. A
bug was once reproduced twice against a build that did not contain the fix under test,
because the shortcut had silently moved. Neither party noticed.

### Version numbers

`AppVersion` is a three-part string (`"0.2.41"`). The Store requires the fourth part of a
package version to be `0`, which `Build-Msix.ps1` appends. A Store submission must have a
strictly higher version than the last one accepted.

---

## 2. What the build actually stages

`Build_TypoZen.ps1` copies `css/`, `js/`, `fonts/` and the template, themes, XAML and icon
into `bin/` alongside the exe. **All of these are read from disk at runtime**, so an exe
without them is not a build.

This list has been wrong twice, and both times the symptom was the same: a fix that
appeared to do nothing because it never reached the running app.

- `css/` was missing once, and a source-mode CSS fix was tested against a `bin/` that had
  never received it.
- `fonts/` was hand-populated, so `fonts/OFL.txt` — which the SIL Open Font Licence
  requires to travel with the faces — shipped nowhere for months.

- Root-level files that ship -- the licences, the dictionary and thesaurus, the WebView2
  DLLs -- were not staged at all. `bin/` held hand-copied ones from an earlier publish and
  kept them, so a corrected licence sat in source while staging served the stale copy.
  That one mattered beyond tidiness: `Build-Msix.ps1` packs `bin/` while the zip is built
  from the project root, so the Store package and the portable zip could ship different
  bytes of the same file.

- The opposite failure: staging only ever **added**. `css/`, `js/` and `fonts/` were copied
  over the top of `bin/`, so a file removed from source stayed there for good, and
  `Build-Msix.ps1` packs `bin/` whole. The 0.11.9 package was 32 MB where the zip was
  17.5: the Merriweather TTFs the woff2 subsets had replaced, stale `fonts/fonts`,
  `js/js` and `css/css` copies, and every build script in `tools/`. The app never read
  them, so nothing failed. Staging now replaces each asset folder, and `Build-Msix.ps1`
  refuses to pack a file that the portable build (`dist/`, assembled fresh) does not have.
  0.11.10 is 0.11.9 rebuilt with a clean 17.8 MB package, for the Store.

If you add a runtime asset directory add it to `$assetDirs`, and a root-level file that
ships to `$assetFiles`. Do not copy either by hand.

`TypoZen_Template.runtime.html` is **generated at startup** from the real template and
must not be shipped; a zip containing it is shipping a stale artefact.

---

## 3. Tests

Two tiers (plus a fast `--tier fast` core mode — see [testing-strategy.md](testing-strategy.md)), and the distinction matters more than the count.

**The headless suites** — 172 of them, to be cut (`backlog.md`, "Code health plan"), invisible, run by `tests/run-gate.mjs` four at a time
(`TZ_GATE_JOBS` to change it). `Build_TypoZen.ps1` runs the core ones, and more when asked
(**What to test**, above); `tests/run-tests.ps1` runs them all.
Everything that can be tested this way should be.

The suites grew one per bug that had already happened, so they covered nothing that had not
broken yet: the table toolbar was dead from 0.13.15 to 0.14.12 behind a green gate.
`controls-browser` is the broad check underneath them -- every toolbar and menu message, and
every button the page shows in each state that shows it, pressed once; each must not throw
and must visibly do something, and each state must put its own surface on screen. Proven
against the toolbar bug put back: it fails. A new control needs nothing added there unless it
lives in a state the suite does not yet enter.

"Did something" is not "did the right thing" -- Highlight selection made two marks and passed
that sweep. `basic-features-browser` uses each common writing feature the ordinary way and
checks the result: headings, lists, quote, bold/italic/strike, Insert link through its
dialog, undo/redo, Preview/Source round trip, word count, the focus/typewriter
toggles, choosing a theme, Export as HTML. Not edge cases -- the basic use of what was built.

**The app tier** — `tests/*-app.mjs`, run with `RUN_APP_E2E=1`. These launch the real
executable and drive a **visible window on the developer's screen** for minutes. They are
not part of the gate and must not be run casually.

Risk-based, not exhaustive: run the app-tier suites that cover what you changed. Running
the native-reader suite because you edited a wheel handler wastes someone's machine for
twenty minutes and tells you nothing.

### Things that have made app-tier suites lie

- **`evalPatiently` can return null while the thing is plainly happening.** Prefer an
  explicit polling loop when a wait matters.
- **WPF submenus populate when opened**, so a menu read that lands early returns a partial
  list — an item simply missing, which reads as "disabled" and is neither. Ask again until
  the count stops growing.
- **A modal dialog blocks the harness.** `TYPOZEN_DISK_PROMPT` answers the
  save and disk questions; nothing answers the rest.
- **Assert on the mechanism, not a proxy.** A suite that deletes a staged file and reopens
  a document proves nothing, because opening re-stages a fresh one and takes the ordinary
  path.
- **Control-verify anything load-bearing.** Break the fix, rebuild, watch the suite go
  red, restore. A test that passes against a broken build is worse than no test.
- **Seeding state at launch is not the same as exercising the control.** `privacy-app.mjs`
  writes `window_state.json` and launches with Privacy Mode already set. It proves the
  flags are honoured, and it passed for months while *toggling* the mode mid-session broke
  document loading in both directions. Nothing tested the switch a reader actually flips.
- **`TogglePattern.Toggle()` on a checkable WPF menu item does not raise `Click`.** It
  flips `IsChecked` directly, so a handler wired to `Click` never runs: the menu shows the
  new state while the application is still in the old one. That is a state no user can
  produce, and a test built on it verifies nothing. Only a real click exercises the path.
- **Measure the element the product actually renders into.** Book text lands in `#editor`,
  not `#editor-wrapper`. A probe on the wrong element reported zero characters for every
  book, which reads exactly like a failure and would pass silently if the assertion were
  inverted.
- **Run a control before believing a negative.** A bespoke launcher used to chase one bug
  turned out not to open books at all, so every "book did not load" reading from it was
  meaningless. One run against a known-good path exposed that in seconds.
- **Prefer the harness over a hand-rolled launcher.** It resets a throwaway profile,
  attaches over the debug port and waits properly. Reproducing those steps by hand is how
  the two faults above were introduced.

---

## 3a0. Favourites and the native menu

    RUN_APP_E2E=1 node tests/favourites-app.mjs
    RUN_APP_E2E=1 FAV_REAL_MOUSE=1 node tests/favourites-app.mjs

A WPF menu cannot open on a hidden desktop (it needs mouse capture), so this shows a window and takes focus for about two minutes: run it when no one is using the machine. The second form moves the real pointer, and refuses if anyone has touched the machine in the last 20 seconds. It is worth the trouble: automation pressing the star's button passed while a real click closed the menu every time.

## 3a. What changed in editing since the last release

    node tests/compare-release.mjs

The same keys at every kind of block, on this tree and on the last GitHub release, about two
and a half minutes. It lists every case where the saved text differs. **Read each one**: a
difference is not a failure, some are the point of the release, but each has to be something
you meant. It exits 1 only for a broken invariant the release did not have. 0.19.2 changed how
quotes behave under Enter and Backspace and nothing said so; this would have.

## 3b. The sixty seconds before a submission

Run this by hand, in the build that is about to go out. Not because automation could not
do it, but because these are the things that keep reaching Ed *after* a green suite, and
looking takes less time than arguing about why a test did not see it.

1. Open a large Markdown document. **Type a sentence.** It should feel instant -- no
   stutter, no catching up after you stop.
2. **Paste a line of markdown** with `**bold**` in it. The screen must show bold text, not
   asterisks.
3. **Undo it.** Twice. The document comes back exactly.
4. **Save.** The title stops showing as edited.
5. **Open an ePub. Turn a page.** Text appears, the page moves.
6. **Read aloud, then Stop.** It speaks, the highlight follows, and the button returns to
   Read aloud by itself.
7. **Open File > Settings > Extensions.** Both rows show a sensible state and the right button.
8. **Select a word.** The popover does not cover the word it is about.

Each is one action. The whole pass is under a minute, and every release since 0.3.10 that
went out with a defect would have failed one of these lines: 0.3.12 (a highlight in the
margin), 0.3.13-0.3.15 (the read-aloud highlight on large documents), 0.3.16 (raw markdown
after a paste, and typing latency).

---

## 4. MSIX and the Store

The package is **unsigned**. It therefore cannot be installed by double-clicking, and
must not be offered alongside the portable zip: a user who downloads it gets a
certificate error and no app. Its only destination is the Store, which signs it on
submission. To test locally you need Developer Mode. `tools\Test-Packaged.ps1` registers
the built `dist-msix\TypoZen.msix` itself and launches it with a book for
`tests/packaged-smoke-app.mjs`; `-Remove` takes it away again. (`Build-Msix.ps1 -Register`
registers a fresh stage of `bin\` instead, which can hold later work than the package being
submitted -- test the artefact that ships.)

### Submission gotchas, all learned the hard way

- **Restricted capabilities is a hard 500-character box** that stops accepting input
  silently, mid-word, with no warning. Paste-ready text of exactly 500 is in
  `docs/store-listing.md`.
- **"Notes for certification" on the Submission Options page is a link, not a box.** It
  points at the separate Additional Testing Information page.
- `runFullTrust` raises a validation warning on every packaged desktop app. Expected;
  answer it rather than removing the capability.
- **Poster art and box art are for games, not apps** (Microsoft Learn, "App screenshots,
  images, and trailers", checked 2026-09-29). An app listing uses the package's own tile
  icon, or an optional 300x300 app tile icon. `tools\Build-StoreArt.ps1` still draws the
  poster and box art, but they are not uploaded.
- **16:9 Super hero art must contain no text at all** -- not the title, not anything
  ("must not include the product's title or other text"), and should avoid app UI. The
  version before 2026-09-29 set a paragraph of prose beside the mark.
- Xbox images, Short title and Voice title are Xbox-only. Skip them for a desktop app.
- **Do not upload a new package while a submission is in certification.** Fixes go into
  the next submission.

Listing copy, field limits and the certification answers live in
[store-listing.md](store-listing.md).

---

## 5. Install identity — read before touching it

A packaged copy and a portable copy are **different installs of the same app on one
machine**, and they must not recognise each other.

Both the single-instance mutex and the file-open pipe were once keyed to the user's SID
alone. The result: launching the Store copy while the portable one was running handed its
command line down the pipe to the portable instance and exited, so the Store icon
appeared to do nothing while another install's window came forward.

The identity is resolved at runtime, not compiled in:

```
GetCurrentPackageFamilyName()  ->  APPMODEL_ERROR_NO_PACKAGE  ->  "_Portable"
                               ->  a family name              ->  "_" + name
```

That one value suffixes the mutex name, the pipe name and the profile folder
(`TypoZen_Cache…`). Every failure path resolves to portable, deliberately: an install
that cannot name a package is treated as a folder someone unzipped.

**Two rules follow.**

1. **The discriminator must be non-empty on both sides.** A first attempt gave one only
   to the packaged build. Against a package already published without one, an unpackaged
   build computing the empty string matches it byte for byte and the collision survives
   untouched. Whichever side can still move is the side that must carry it.

2. **Identity and profile move together**, so the two always agree about which install a
   profile belongs to, and a folder name says which copy wrote it.

   This rule was first written on a claim that turned out to be false: that a packaged
   `Windows.FullTrustApplication` is *not* redirected and writes to the real
   `%LOCALAPPDATA%`, so both copies shared one profile. Registering 0.2.44 and running it
   showed the packaged process redirected into
   `%LOCALAPPDATA%\Packages\<family>\LocalCache\Local\` — read off the `--user-data-dir`
   of its own WebView2 children — so a packaged copy never saw the portable profile.
   What genuinely *was* shared is the single-instance mutex and the open-file pipe: named
   kernel objects, not redirected, and the collision that was actually reported.

   The first-run migration below therefore only ever does real work for the **portable**
   build, the only one that can read the old shared folder. A packaged first run finds
   nothing and starts clean, which is what the registered test run did.

Because the profile folder moves, **the first run after a split migrates the shared
profile into the new one** — named files only, not the WebView2 store or the book
extraction cache. An update that silently empties someone's app is not an acceptable cost
of a correctness fix.

`TYPOZEN_PKG_FAMILY` is a test seam of the same shape as `TYPOZEN_PROFILE_DIR`, honoured
only when the real API has already reported no package, so it can never mask a genuine
identity. Without it none of the packaged behaviour is observable outside a registered
MSIX.

---

## 6. Licences that must ship

| Component | Licence | File |
| --- | --- | --- |
| TypoZen | MIT | `LICENSE` |
| Inter, Literata, Merriweather, Source Sans 3 | SIL OFL 1.1 | `fonts/OFL.txt` |
| Dictionary and thesaurus data | Open English WordNet (CC BY 4.0), derived from Princeton WordNet | `WORDNET-LICENSE.txt` |
| PDF.js (pdfjs-dist, the PDF reader) | Apache 2.0 | `js/vendor/pdfjs/LICENSE` |
| Hyphenation patterns (`hyphen-data/`), US and British English | Kuiken's free-copying notice; MIT | `THIRD-PARTY-NOTICES.txt` |

Extensions are downloaded, not bundled, so their licences travel with the download rather
than with the build:

| Extension | Component | Licence |
| --- | --- | --- |
| Kokoro voices | Kokoro-82M model and voices | Apache 2.0 |
| Kokoro voices | kokoro-js (bundles Transformers.js, ONNX Runtime Web) | MIT / Apache 2.0 / MIT |
| Wiktionary dictionary | English Wiktionary text | CC BY-SA 3.0 and GFDL |
| Whisper transcription | whisper.cpp 1.9.5 (build b5454) | MIT |
| Whisper transcription | OpenAI Whisper English weights | MIT |
| Whisper transcription | OpenBLAS (`libopenblas.dll` in that build) | BSD-3-Clause |

`ExtensionInfo.Notice` is written into the extension folder as `LICENSE.txt` as it
installs; the Wiktionary archive carries its own. CC BY-SA is share-alike, which is why
that data is a separate download under its own notice and not merged into the app: it
attaches to the data, not to TypoZen.

The OFL permits bundling **and selling** these faces with software, on the condition that
the notice and licence travel with them — which is why `fonts/OFL.txt` is in every build
and not only in the repository. Copyright lines in it are reproduced from each font
file's own `name` table rather than typed.

---

## 7. Claims in the product must be true

(Since the move to Open English WordNet 2025+ on 2026-09-19 the file holds 152,459, so
"over 150,000" is now true. It was not when it was first written.)

The About dialog once said "over 150,000 offline definitions" when the file held 147,478,
and "40,000+ block documents" — a figure that came from a design aspiration in a planning
document, not a measurement.

Both were found by checking About against the build before reusing its wording for the
Store listing. Any number stated in About, the README or a listing should be verifiable
from the tree in one command. `docs/store-listing.md` records where each of its figures
comes from.
