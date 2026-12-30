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

**One build, one list of what ships, one script that installs and releases. Each check runs once for the same code** (Ed, 2026-12-30). Until 0.42.0 there were two
builds that were mostly copies, two lists, and the same checks up to three times. `one-path-selftest` now refuses a second script that does any of these jobs.

| | Command | Takes | What it does |
| --- | --- | --- | --- |
| **Try it out** | `.\Build_TypoZen.ps1` | about 25 s | Compiles, runs the quick checks, fills `bin\`. Run TypoZen from there |
| **Quick release** | `.\tools\Release.ps1 -Quick "What changed"` | about a minute | A small change onto this PC: 0.40.0 becomes 0.40.1. Longer when random tests are due |
| **Full release** | `.\tools\Release.ps1 -Full 0.41.0` | about 3 minutes | The same steps with the release check, for the version given, and the zip |
| **Publish it** | `.\tools\Release.ps1 -Publish <notes file>` | about a minute | **Only when Ed says so.** The Store package, made and tried out; then `master`, the tag and the GitHub release |

TypoZen has to be closed for all but the first. What each does, in order:

1. **Quick and Full:** raise `AppVersion` in `TypoZen_App.cs`, the only place the version is written; run `Build_TypoZen.ps1`; make the installer from `bin\`; install it silently; compare
   every installed file, the version and the Start menu shortcut (`Verify-Installed.ps1`); commit to the local `master`. If anything fails before the install, the version goes back.
   - **Quick** also runs the random tests of what changed since they last passed (`testing-strategy.md`). It refuses when x.y in the source is not released yet.
   - **Full** runs the release check in place of the quick checks, makes the zip, and commits as `Release vX.Y.Z`. Nothing random: that, and the review, are done before it.
   - `Test-Installer.ps1` (installs to an empty folder, compares, uninstalls) runs by itself when `TypoZen.iss` changed, before the real install.
2. **Look at the app** after a full release, before it is published: a narrow and a wide window, on a document, a book, a PDF and an image, switching between them. That is where all of
   0.33.0's faults were, behind a green gate.
3. **Publish:** `Build-Msix.ps1` refuses unless `bin\` is the committed, tagged release; `Test-Packaged.ps1` registers the package, opens a book in it and takes it away again. Nothing has
   been sent if either fails. If GitHub fails after that, run it again: it carries on. The zip and the package are kept in `Release Executables` where that folder is beside the
   project; they are never deleted. Ed uploads `dist-msix\TypoZen.msix` to the Store by hand. Keep the notes file outside the project, or in `docs/internal/`.

**How a check runs only once:** a quick or release check that passes leaves the fingerprint of the code, the tests and the exe in `tests/checked.json`. The commit hook asks
`node tests\run-gate.mjs --passed` and is done when nothing has changed since; otherwise it runs the checks itself. An exe older than its source is refused. Documents do not count.

**The quick checks have 25 seconds, and going over is a failure:** make them faster rather than raise the number. On a laptop on battery Windows runs windowless programs at about a third
of full speed, so the checks start `tools/Full-Speed.ps1`, which asks for full speed for the run's own processes only and changes no setting.

### The tools a build needs

Node, the .NET SDK, Git and Chrome are installed as usual. The rest may be installed too, or kept in a folder named
`TypoZen-build-refs` in your user folder (`TYPOZEN_TOOLS` names another place). Every build script looks there itself, through
`tools/Use-Build-Tools.ps1`, so there is nothing to set up first:

| In the folder | Instead of installing | Needed by |
| --- | --- | --- |
| `.NETFramework\v4.7.2\` | the .NET Framework 4.7.2 targeting pack | the build |
| `inno\ISCC.exe` | Inno Setup 6 | `Release.ps1` |
| `sdk-buildtools\bin\` | the Windows SDK (`makeappx`) | `Build-Msix.ps1`, `Test-Packaged.ps1` |
| `gh\bin\gh.exe` | the GitHub command line | `Release.ps1 -Publish` |

### What to test

Quality comes from the design (`architecture.md`, "Design principles"); these checks are for what the design cannot rule out. They are proportionate
to the change, not everything every time (Ed, 2026-12-24). The full suite had passed 0.33.0 and 0.33.4 with their faults in them; looking at the
app and random editing found those.

**A release runs basic tests that prove it works, and nothing random** (Ed, 2026-12-29; `docs/testing-strategy.md`). The random tests of
what changed, and the reuse review, are done before it, when the changes are finished. So is the review.

**Reviews, by another agent** (Ed, 2026-12-29; how it is done is in `docs/testing-strategy.md`, rule 5). The list is "Reviews" in `docs/backlog.md`:

- **Every code change is reviewed before it is released.** Only text in the docs is exempt.
- **A small change is not reviewed at once.** It may be installed on Ed's PC first, and is added to the list in the same go.
- **At a release,** whoever does it goes through every commit since the last one (`git log <last tag>..HEAD`) against the list. What was not reviewed, or is not on
  the list, is reviewed together, once. What was reviewed is not reviewed again; if that is all of it, there is no review to do.
- **Never more than 5 small changes wait.** With 5 on the list, they are reviewed together before a sixth is installed.
- **A major change is reviewed before it is installed:** anything in editing, saving, opening or recovery, whatever its size, and anything else that is more than a few lines
  or could do harm.

**The legacy 155-suite / 41,066-line suite is archived at git tag `archive/legacy-tests-2026-12-27`** (Ed, 2026-12-27). New bugs become a new move in random editing or a step in `app-chaos-fuzz.mjs`, never a new file.

**`bin/` is staging, not disposable.** It exists so a build can be proven before it
reaches the run location. `obj/` is the disposable one.

### The installer

`tools/TypoZen.iss` builds an ordinary Windows installer from the same `bin/` payload as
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

### Installing on this PC

**By running the real installer silently, never by copying files over the installed folder.** `Release.ps1` does it. A locally built exe carries no Mark of the Web, so nothing prompts, and
Windows' own record stays honest: files, registry, file associations, shortcuts and the Settings -> Apps entry all describe the build that is installed.

- It passes `/TASKS` explicitly: what Inno does with remembered choices in silent mode is unverified here.
- It starts the installer through WMI: started from the Claude app, its registry entries would go where only that app sees them.

**Check which executable the tester's shortcut actually launches before asking anyone to test anything.** Several copies can exist at once: the compile output in the project root, `bin\`,
and the installed one. A bug was once reproduced twice against a build that did not contain the fix, because the shortcut had silently moved.

### A quick release

**A major change is reviewed by another agent first; a small one is added to "Reviews" in `backlog.md`, where no more than 5 may wait** (`docs/testing-strategy.md`, rule 5). The script cannot check that.

- **Only the last number goes up,** and a public release after it takes a higher number than the one installed.
- **Random use of the app is left out** unless editing, Word files, or opening, saving and recovery changed (`COULD_LOSE_TEXT` in `app-chaos-fuzz.mjs`). That list goes by file, and some
  saving code is in `TypoZen_App.cs` with everything else: for a change there, run `RUN_APP_E2E=1 node tests/app-chaos-fuzz.mjs --random` first.
- **It always ends in a commit to the local `master`** (Ed, 2026-12-28), named with the version and what you say changed. It refuses on another branch, and while there are new files git does not
  know: `git add` them first. It tags and sends nothing.

### Version numbers

`AppVersion` is a three-part string (`"0.2.41"`). The Store requires the fourth part of a
package version to be `0`, which `Build-Msix.ps1` appends. A Store submission must have a
strictly higher version than the last one accepted.

---

## 2. What ships

**`$ships` in `Build_TypoZen.ps1` is the only list.** The build empties `bin/` and fills it from that list once its checks have passed, and the installer, the zip and the Store package are
all made from `bin/`. A new file the app reads at runtime goes in the list and nowhere else; one that is missing stops the build. Nothing is copied by hand.

Each part of that rule is there because its absence shipped a fault: `css/` was not staged, and a fix was tested against a `bin/` that had never received it; `fonts/OFL.txt`, which has to
travel with the fonts, shipped nowhere for months; a corrected licence sat in the source while the Store package carried the old one, because it had a list of its own; and staging only
ever added, so the 0.11.9 package carried 14.5 MB of files long gone from the source.

`TypoZen_Template.runtime.html` is **generated at startup** from the real template and
must not be shipped; a zip containing it is shipping a stale artefact.

---

## 3. Tests

The release check, and random tests of what changed — see [testing-strategy.md](testing-strategy.md). The legacy 155-suite / 41,066-line suite was archived at git tag `archive/legacy-tests-2026-12-27` (Ed, 2026-12-27).

**Core checks (headless, no window)** — `tests/run-gate.mjs` runs the 8 core checks (`parse-check`, `modules-selftest`, `one-path-selftest`, `docx-reader-selftest`, `real-files-roundtrip-browser`, `real-files-properties-browser`, `key-smoke-browser`, `controls-browser`). `--release` adds the real-app session; `--hunt` is every random test, only when Ed asks for it.

**The real-app session (hidden desktop)** — `core-smoke-app.mjs` (~65 s, PC unlocked) and `app-chaos-fuzz.mjs`, covering huge files, odd encodings, book/Word/PDF/image/HTML tabs + Read Aloud, Privacy Mode, and crash recovery. Every real-app run fails automatically on any `FAULT` line in `debug.log`.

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
- **Seeding state at launch is not the same as exercising the control.** An archived
  suite wrote `window_state.json` and launched with Privacy Mode already set. It proved the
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

## 3a. The sixty seconds before a submission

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
the built `dist-msix\TypoZen.msix` itself, runs `tests/packaged-smoke-app.mjs` on it and takes
it away again; it refuses while a TypoZen from the Store is installed. (`Build-Msix.ps1 -Register`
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
