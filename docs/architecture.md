# TypoZen Architecture & Refactor Plan — Index

This file has three parts:

1. **[Part 1 — OBSOLETE: original Antigravity/Gemini proposal](#part-1)** — kept verbatim for the record. **Do not act on it.**
2. **[Part 2 — Errors in the Part 1 proposal](#part-2)** — every mistake found, with the verified fact.
3. **[Part 3 — Current proposal](#part-3)** — the plan to follow, including the verified file and data layout.

---

<a id="part-1"></a>

# Part 1 — OBSOLETE: Original Antigravity/Gemini Proposal (2026-10-04)

> [!CAUTION]
> **OBSOLETE — DO NOT FOLLOW.** Everything between the two `====` markers below is the original document exactly as Antigravity/Gemini wrote it (commit `dc9e30b`), text unchanged. It contains factual errors and an unsafe plan; see Part 2. The plan to follow is Part 3.

==================== BEGIN OBSOLETE TEXT (verbatim) ====================

# TypoZen Architecture & Refactor Plan

This document outlines the high-level architecture of TypoZen, its target file structure (where data and binaries live), and the active refactoring plan to dismantle the C# monolith (`TypoZen_App.cs`) into a manageable, agent-friendly file structure.

## 1. Target File Structure & Caches

TypoZen stores application binaries and user caches separately to ensure clean updates and safe uninstalls.

### Application Data & Caches
All user preferences, application state, and WebView2 cached data are stored securely in the user's Local AppData directory:
*   **Path:** `%LocalAppData%\TypoZen_Cache` (e.g., `C:\Users\<User>\AppData\Local\TypoZen_Cache`)
*   **Contents:**
    *   `EBWebView/`: The Microsoft Edge WebView2 runtime profile and cache storage.
    *   `window_state.json`: Persists window bounds, maximization state, and column layout preferences across sessions.
    *   `recent_files.json` / Type preferences: Tracks recently opened files and file-type-specific view overrides (e.g., margins, font sizes for PDFs vs. Markdown).

### Installation / Program Files
Depending on how the user installs the app, the compiled binaries and UI assets live in one of the following locations:
*   **MSIX (Microsoft Store):** Managed securely by Windows in `C:\Program Files\WindowsApps\...\`
*   **Standalone Installer:** Typically defaults to `%LocalAppData%\Programs\TypoZen\` or `C:\Program Files\TypoZen\`.
*   **Portable Zip:** Wherever the user extracts it.

At runtime, the executable (`TypoZen.exe`) expects to find its frontend assets in adjacent directories (`css/`, `js/`, `fonts/`, `TypoZen_Template.html`, `TypoZen_Themes.json`).

---

## 2. Source Code Organization

The current repository layout follows a hybrid Native-Web structure:

*   **`TypoZen_App.cs`** - The main window (about 13,500 lines; 22,300 in 0.33.6): WPF windowing, WebView2 initialization, saving, IPC bridging, and Native UI events.
*   **`TypoZen_*.cs`** - Parts of the same window class, one job each: `Documents` (tabs, opening, leaving and showing a document: "Files and tabs: one path" below), `Surfaces` (which view is on screen), `Library`, `ViewMenu`, `Settings`, `PdfZoom` (zoom kept per PDF), `StatusBar` (fits the status bar to the window), `Prefs` and `Themes` ("Settings: one list" below), `Clear` (Clear Stored Data, one list), `PdfExport`, `DebugCapture` (what the app tests ask the window, with `--debug` only), `ReadAloud`, `Voices` and `VoiceSampler` ("Read Aloud: one path" below).
*   **`Json.cs`** - Text into JSON and back, for everything that writes or reads it by hand. No size limit: .NET's own reader stops at 2 MB.
*   **`SafeFile.cs`**, **`SettingsFile.cs`** - Writing a file, and the settings in one ("Settings: one list" and "Writing files: one path" below).
*   **`Dialogs.cs`**, **`DialogTheme.cs`** - Every window of TypoZen's own ("Windows: one builder" below). **`TypoZen_ThemeWindow.cs`**, **`ExtensionsDialog.cs`** and **`NarratorDialog*.cs`** (a file a tab) are the larger ones.
*   **`WavFile.cs`**, **`SoundRecorder.cs`**, **`Folders.cs`** - Wav files, recording for a voice clone, and folders: the disk one uses, and showing it in File Explorer.
*   **`js/modules/`** - Frontend logic, broken into distinct domains:
    *   `01-core.js` & `01a-source.js` - Initialization and CodeMirror 6 (Source mode) logic.
    *   `02-layout.js` - Pagination and column logic.
    *   `07-stats-host.js` - UI Outlining, word counting, read-time estimates.
    *   `09-speech.js` to `09f-narrator.js` - Read Aloud.
    *   `10-pdf.js` - PDF.js wrapper logic.
*   **`css/typozen.css`** - Global stylesheet.
*   **`tests/`** - JavaScript-based regression suites using Puppeteer/Headless Chrome.
*   **`tools/`** - Build and release pipeline scripts (`Build-Portable.ps1`, `Build-Msix.ps1`).

---

## 3. The Refactor Implementation Plan (Monolith Split)

### Rationale
`TypoZen_App.cs` was nearly 19,000 lines long when this was written. This is a severe architectural anti-pattern that slows down IDE performance, complicates git merges, and drastically reduces the efficiency and reliability of Agentic AI development. 

### Approach: Safe Partial Classes
To avoid breaking the build or introducing runtime regressions, we will use **Partial Classes**. This allows us to physically split the file into smaller logical pieces (`TypoZen_App.WebView.cs`, `TypoZen_App.Files.cs`, etc.) without altering namespaces, access modifiers, or internal logic.

### Progress Tracker

*   [ ] **Phase 1: Extract Static Utilities & Data Models**
    *   [ ] Create `TypoZen_Models.cs`
    *   [ ] Move `enum` definitions, simple data structs, and pure helper classes out of the main file.
    *   [ ] Create `TypoZen_Utils.cs` for pure static helper functions (e.g., regex checks, string sanitization).

*   [ ] **Phase 2: Split by Domain (Partial Classes)**
    *   [ ] Add `partial` to `public class MainWindow` (or equivalent main class).
    *   [ ] Extract `TypoZen_App.Themes.cs` (Theme parsing, color management, window chrome updates).
    *   [ ] Extract `TypoZen_App.WebView.cs` (WebView2 lifecycle, `CoreWebView2_WebMessageReceived`, bridging).
    *   [ ] Extract `TypoZen_App.Files.cs` (File I/O, saving, loading, recent files list).

*   [ ] **Phase 3: IPC Modernization (Optional/Later)**
    *   [ ] Replace the massive string-matching `if-else` blocks in `CoreWebView2_WebMessageReceived` with a structured JSON dispatcher schema.

*   [ ] **Phase 4: Frontend Performance (JS)**
    *   [ ] Refactor `07-stats-host.js` -> `updateOutline()` to use `sourceEditor.view.state.doc.iterLines()` instead of allocating array copies via `sourceEditor.value.split()`.

==================== END OBSOLETE TEXT ====================

---

<a id="part-2"></a>

# Part 2 — Errors in the Part 1 Proposal

Checked against the code on 2026-10-04 (0.14.1). Grouped by kind.

## 2.1 Factual errors in the document

| # | Part 1 claim | Verified fact |
|---|---|---|
| F1 | Cache lives in `%LocalAppData%\TypoZen_Cache` | Folder is `TypoZen_Cache` + an install suffix (`Program.CacheFolderName`). Installer and portable builds: `TypoZen_Cache_Portable`. MSIX: `TypoZen_Cache_<PackageFamilyName>`, and Windows redirects it into the package's private AppData. Plain `TypoZen_Cache` belongs only to the old 0.2.40 package. |
| F2 | Cache holds `EBWebView/`, `window_state.json`, `recent_files.json` / "Type preferences" | Leaves out most of what's there: `settings.json` (prefs, including per-type prefs), `tabs_session.txt`, `book_positions.txt`, `bookmarks.txt`, `user_words.txt`, `typozen_user.lex`, `TypoZen_Themes.json`, `debug.log`, `perf.log`, `typozen_books/`, `typozen_load/`, `dictionaries/`, `extensions/`, `ocr/`, and the narrator files. "Type preferences" isn't a file. |
| F3 | Installer goes to "`%LocalAppData%\Programs\TypoZen\` or `C:\Program Files\TypoZen\`" | Always `%LocalAppData%\Programs\TypoZen` (per-user Inno Setup install). |
| F4 | "Add `partial` to `public class MainWindow` (or equivalent main class)" | There's no `MainWindow`. The class is `TypoZenWindow`; nobody checked. |
| F5 | Source layout: `TypoZen_App.cs` plus 5 JS modules | There are **11 C# files** (`EpubReader`, `Extensions`, `Lexicon`, `NarratorDialog`, `PdfPictures`, `QwenInstaller`, `QwenNarrator`, `SpellCheck`, `TypoZen_Launch`, `TypoZen_TTS`, `TypoZen_App`) and **12 JS modules**. It misses `03-shell`, `04-lists`, `04b-format`, `05-model`, `06-render-epub`, `08-code`, `08b-compromise`, and `load-order.json`. |
| F6 | "`01-core.js` & `01a-source.js` — Initialization …" / "`02-layout.js` — Pagination and column logic" | `01-core.js` is state, view selectors and sticky helpers; startup is in `03-shell.js`. `02-layout.js` (7,819 lines, a monolith of its own and not mentioned) also holds find/search, search history and reader find keys. |
| F7 | `tests/` = "Puppeteer/Headless Chrome" suites | Also wrong by omission: about **239 `Pass(`/`Fail(` self-test checks and the E2E harness live inside `TypoZen_App.cs`**. |
| F8 | Duplicates a module map | A module map already exists in `docs/for-agents.md`. Part 1 adds a second, less accurate copy, so there are now two sources of truth. |

## 2.2 Errors in the plan

| # | Part 1 claim | Problem |
|---|---|---|
| P1 | "MSBuild naturally handles multi-file compilation" | Not in this project. `TypoZen.csproj` lists every file with `<Compile Include=…>`. A new file without an entry silently isn't compiled, so the build breaks or code goes missing. |
| P2 | Phase 1: move enums, structs and models to `TypoZen_Models.cs` "without a single line of code changing" | `DocKind`, `NativeRole`, `DocTab`, `DocType`, `TypePrefs`, `HostPrefs` and others are **private types nested inside `TypoZenWindow`**. Moving them to a top-level file means changing their access and every reference. That's not a zero-change move. |
| P3 | Phase 1: `TypoZen_Utils.cs` — "update the main file to call `TypoZen_Utils.X()`" | That edits call sites, which contradicts "zero risk / no changes". |
| P4 | Calls itself "zero risk", "near-zero risk of introducing bugs" | It has no verification step: no way to prove a move was only a move, no rule of one move per commit, no test gate per step. You asked for a plan that would "hopefully avoid the regression issues"; it has no mechanism for that. |
| P5 | Phase 3: rewrite messaging between C# and the page as JSON, "Optional/Later" | Every message changes on both sides of the C#/page boundary. That's a behaviour rewrite, not a refactor. It's not safe, and since 0.14.1 fixed the NUL case it has no strong reason. |
| P6 | Phase 4: outline needs `iterLines()` because of "heavy GC pressure" / "micro-stutters" | Never measured. Measured: splitting 18,000 lines takes about 3 ms; split plus regex takes about 7 ms per 2-second debounce. There's nothing to fix. |
| P7 | Ordering | It misses the biggest, least-coupled win: moving the in-file self-tests and the standalone classes (`Program`, `ThemeInfo`, `CustomFontWindow`, `ThemeCustomizeWindow`, `FolderPicker`, `CloseAtEndFileStream`) out first. |

## 2.3 Process errors during the same session

| # | What happened | Effect |
|---|---|---|
| S1 | Wrote `architecture.md` with a double-quoted PowerShell here-string, so backticks became escape codes (`` `r `` → CR, `` `f `` → form feed, `` `0 `` → NUL, `` `t `` → tab). | The document itself was corrupted. The NUL made TypoZen show it cut short and marked it "Unsaved", one Ctrl+S from truncating the file on disk. |
| S2 | First explanation blamed the file ("the fault of the file") and guessed TypoZen "treated the null byte as an EOF marker / stripped it". | Wrong. The actual cause was that the C#→page message call (`PostWebMessageAsString`) stops at the first NUL. Identified only after you pushed back. |
| S3 | Audit said the codebase was "surprisingly clean" with "0 leftover `console.log`" and leftovers "successfully cleaned up", after you had asked it to tidy its leftovers. | Its own untracked scratch files were still in the repo root: `patch.js`, `patch2.js`, `patch_readme.js`, `patch_test.js`, `release_script.ps1`, `test.html`, `test_colspan.html`, `test_apca.js`, `test_pass.js`, `test_pass2.js`, `test_regex.js`, `tests/throwaway.md`. The `console.log` search found `test_*.js` and it didn't follow up. |
| S4 | Audit checks were narrow but reported as broad: "unused CSS variables" checked only inside `typozen.css`; "CSS duplication" checked one class name. | Overstated how far the audit actually went. |
| S5 | Said "TypoZen already has a fix … large files (>96 KB) would load perfectly" via the staged `fetch` path. | Unverified. |

---

<a id="part-3"></a>

# Part 3 — Current Proposal

## 3.0 Is it worth doing? Recommendation (2026-10-04)

**Short answer: modest value. Do steps 0–5; defer 6–11.**

**It does not:**
- Make the app faster or better for users. The compiled program is the same.
- Fix regressions. Past regressions came from behaviour bugs (layout, alignment, state) and process mistakes (e.g. S1), not edits landing in the wrong place because the file is big. Targeted search and replace edits the 18.7k-line file reliably.
- Fix an AI's refactoring record. The Part 1 failures were unchecked facts and unverified steps, which file size doesn't cause.

**It does:**
- Make the code easier to find your way around, for people and AIs: cheaper reads, and an edit is less likely to match the wrong one of two similar blocks.
- Separate concerns. Test code stops sitting next to the code it tests, and a theme change no longer means opening the file that handles saving.

**Costs:** a few hours, plus a small risk that `Verify-PureMove.ps1` and the test gate should catch. `git blame` on moved code points at the move commit; use `git log -C` / `--follow` to see past it.

**Recommendation:**
1. **Do steps 0–5:** `Program`, the standalone dialog and helper classes, then the self-tests and E2E harness. About an hour, near-zero risk because no code depends on how they're arranged, and most of the size reduction. (The exact line count moved hasn't been measured yet.)
2. **Defer steps 6–11** (splitting `TypoZenWindow` into areas). They're the riskier part and give the least back. Pick one up only when working in that area actually becomes painful.
3. **If regressions are the real problem, put the effort elsewhere:** tests around the behaviours that keep breaking. `js/modules/02-layout.js` (7.8k lines, layout and find code) has caused more regressions than `TypoZen_App.cs`.
4. Skipping the refactor entirely is also a defensible choice. Feature work being paused only makes now the cheapest time to do it.

## 3.1 Where TypoZen lives (verified 0.14.1)

> Belongs in `README.md` (section "Files and folders"). Copy it there when Part 3 is accepted, and keep this as the detailed version.

### Program files

| Install type | Location |
|---|---|
| Installer (Inno Setup, per-user), the author's daily build | `%LocalAppData%\Programs\TypoZen\` |
| Portable zip | Wherever it's extracted |
| MSIX / Microsoft Store | `C:\Program Files\WindowsApps\<package>\` (read-only, managed by Windows) |

The app folder holds `TypoZen.exe`, the `WebView2` DLLs, `TypoZen_Template.html`, `css/`, `js/` (modules plus `vendor/`: CodeMirror, PDF.js, compromise), `fonts/`, and the shipped `TypoZen_Themes.json`. Nothing in it is written at run time.

### Profile / cache (per user)

`%LocalAppData%\TypoZen_Cache<suffix>\`. The suffix is `_Portable` for installer and portable builds and `_<PackageFamilyName>` for MSIX, where Windows redirects it into `%LocalAppData%\Packages\<PFN>\LocalCache\Local\`. You can override it with the profile-dir switch (`Program.ProfileDirOverride`); E2E runs use their own folder.

| Item | Purpose |
|---|---|
| `settings.json` | Host preferences, including per-document-type view prefs and last open folder |
| `window_state.json` | Window size, position, maximised state |
| `tabs_session.txt` | Open tabs for session restore |
| `recovery\` | Unsaved text kept against a crash, one file per tab (`TypoZen_Recovery.cs`). Absent after an ordinary exit |
| `library.json`, `library_covers\` | The Library's list of books and their covers |
| `recent_files.json` | File → Open Recent |
| `book_positions.txt` | Reading position per document |
| `pdf_zoom.txt` | Zoom set by hand, per PDF; a fitted PDF has no line |
| `bookmarks.txt` | Bookmarks |
| `user_words.txt`, `typozen_user.lex` | User dictionary / lexicon |
| `TypoZen_Themes.json` | User's custom themes (the shipped copy stays in the app folder) |
| `dictionaries/` | Installed spell-check dictionaries |
| `extensions/` | Installed extensions (File → Settings → Extensions) |
| `ocr/` | OCR data |
| `typozen_books/` | Extracted EPUB cache (served as `localbooks`) |
| `typozen_load/` | Temporary staged document bodies over 96 KB (served as `localload`); old ones are swept |
| `EBWebView/` | WebView2 browser profile |
| `debug.log`, `perf.log` | Only with `--debug` / perf tracing; size-limited |
| Narrator folder (`QwenNarrator.RootDir`) | `narrator.json`, `presets.json`, `voices/`, `narration.log`, installer `install.log` |

Help → Clear data (`ClearChoices`) is the user-facing way to remove these items one by one.

## 3.2 Source layout: target

The module map stays in **`docs/for-agents.md`** (single source of truth). The C# target after the split:

| File | Contents |
|---|---|
| `TypoZen_Program.cs` | `Program` (entry, single instance, logging, version) |
| `TypoZen_Launch.cs` | (exists) launch request parsing |
| `TypoZen_App.cs` | `partial class TypoZenWindow`: fields, constructor, window chrome, menus |
| `TypoZen_App.Tabs.cs` | `DocTab`, session save/restore |
| `TypoZen_TabStrip.cs` | (done) the tabs in the title bar: how each looks, the room its name gets (`TabNameRoom`), the arrows, dragging |
| `TypoZen_App.Files.cs` | Open / save / encoding / disk watch / recent files |
| `TypoZen_App.WebView.cs` | WebView2 setup, host mappings, `CoreWebView2_WebMessageReceived`, `SendMsg` |
| `TypoZen_Prefs.cs`, `SettingsFile.cs` | (done, 0.33.7) settings and window state |
| `TypoZen_Themes.cs` | (done, 0.33.7) theme load, menu, save and delete |
| `TypoZen_PdfExport.cs` | (done, 0.33.7) PDF export (`PdfExportJob`) |
| `Dialogs.cs`, `TypoZen_ThemeWindow.cs` | (done, 0.33.7) the pieces of every window; the font and theme windows |
| `TypoZen_Interop.cs` | `FolderPicker`, `CloseAtEndFileStream` |
| Existing files | Unchanged |

`02-layout.js` (7.8k lines) is a candidate for a later, separate plan. It's out of scope here.

## 3.3 Rules: how every step is done

1. **Move only.** Cut and paste whole members. No renames, no reformatting, no "while I'm here" fixes. Nested private types stay nested: they move as part of a `partial class TypoZenWindow` block, never to top level.
2. **Prove it's only a move.** Before committing, run `tools/Verify-PureMove.ps1` (to be written as step 0). It compares the sorted set of non-blank code lines across all `*.cs` files before and after. The only allowed differences are new `partial`/`namespace`/`using`/brace wrapper lines. Any other difference fails the step.
3. **Register the file** in `TypoZen.csproj` (`<Compile Include=…>`) in the same commit.
4. **Build, then run the full gate** (`Build_TypoZen.ps1`). This is a structural change, which is what the gate is for.
5. **One step = one commit**, message `refactor(split): <step>`. If anything regresses, `git revert` that one commit.
6. **No feature work** is mixed in while a step is open.
7. An internal build goes to the author's machine after each phase (not each step) for a quick manual check.

## 3.4 Steps and tracker

| # | Step | Risk | Status |
|---|---|---|---|
| 0 | ~~Write `tools/Verify-PureMove.ps1`~~ — done, self-tested (see script header); ~~delete Part 1's leftover scratch files (S3)~~ — deleted 2026-10-04 | none | ☑ |
| 1 | `Program` → `TypoZen_Program.cs` | very low | ☐ |
| 2 | ~~The theme windows → `TypoZen_Dialogs.cs`~~ rewritten as `TypoZen_ThemeWindow.cs` (0.33.7) | very low | ☑ |
| 3 | `FolderPicker`, `CloseAtEndFileStream` → `TypoZen_Interop.cs` | very low | ☐ |
| 4 | Mark `TypoZenWindow` `partial` | very low | ☑ |
| 5 | ~~Self-tests and E2E harness → `TypoZen_App.SelfTest.cs`~~ deleted from the app (0.33.7): what they checked is in `tests/` | low | ☑ |
| — | **Checkpoint:** internal build to author, tag `refactor-a`. **Recommended stopping point (3.0).** | | ☐ |
| 6 | Prefs → `TypoZen_Prefs.cs`, `SettingsFile.cs` (0.33.7) | low | ☑ |
| 7 | Themes → `TypoZen_Themes.cs` (0.33.7) | low | ☑ |
| 8 | PDF → `TypoZen_PdfExport.cs` (0.33.7) | low | ☑ |
| 9 | Files → `TypoZen_App.Files.cs` | medium (most cross-references) | Opening: ☑ `TypoZen_Documents.cs` (0.33.7). Saving, disk watch: ☐ |
| 10 | WebView bridge → `TypoZen_App.WebView.cs` | medium | ☐ |
| 11 | Tabs and session → `TypoZen_App.Tabs.cs` | medium | Tabs: ☑ `TypoZen_Documents.cs`, `TypoZen_Surfaces.cs` (0.33.7). Tab strip: ☑ `TypoZen_TabStrip.cs`. Session: ☐ |
| — | **Checkpoint:** internal build, tag `refactor-b`; update `for-agents.md` and the `typozen-internals` skill with the new file map | | ☐ |

**Steps 6–11 are deferred** (3.0): do one only when work in that area is actually painful, using the same rules.

**Explicitly not in this plan:** the Part 1 JSON messaging rewrite (P5), outline `iterLines()` (P6), splitting `02-layout.js`, and any behaviour change.


## Architecture
TypoZen is a **native shell around a browser engine**. The WPF side owns the window, tabs, menus and file I/O; everything inside the document area is HTML, CSS and JavaScript running in WebView2. Nearly every design decision follows from that split.

### Stack
| Layer | Shell (native) | Document surface (web) |
| --- | --- | --- |
| Runtime | .NET Framework 4.7.2 — `TypoZen.exe`, `WinExe` | same process |
| UI | **WPF** — `TypoZen.xaml`, loaded at runtime via `XamlReader.Load` | `TypoZen_Template.html` — HTML + CSS |
| Controls | Title-bar tabs, menus, sidebar, status bar | `contenteditable` div; **vanilla JS, no framework** |
| Bridge | `WindowsFormsHost` → WebView2 (**WinForms flavour**) | `window.chrome.webview` messages |
| Theming | Recursive logical/visual tree walk + `SystemColors` brush keys | CSS from the same `TypoZen_Themes.json` |
| Typography | — | 4 families bundled in `fonts/`, `local()` first |
| Engine | Tabs, session, file I/O, themes — all of it in `TypoZenWindow` (`TypoZen_App.cs`) | `js/modules/*` — `DocumentModel`, `HistoryManager`, virtualization |
| Build | MSBuild / `Build_TypoZen.ps1` (CodeDom over all `*.cs`) | Runtime assets — edit without recompiling |

Because the XAML, HTML template and theme JSON are all loaded at runtime, the shell chrome, editor engine and themes can be changed without touching C# or rebuilding. Only the `.cs` sources require a recompile — see [Build](#build) for what those are.

> Sibling project **ZenSeek** uses the same content approach — WebView2 rendering a generated HTML document against a shared-shape theme JSON — but hosts it from a PowerShell script with a WinForms reader window rather than a compiled WPF shell.

### Design principles: reuse first
**Reusable components are the core of the design (Ed, 2026-12-25).** One job has one function, and every caller uses it with different parameters. A special case is a parameter, or a small rule handed to the shared function. It is never a second copy of the code with one thing changed.

- **Look before writing.** Before adding a function, listener or stored value, find the one that already does the job and extend it. If two places need the same steps, those steps become one function in the same change.
- **A bug is fixed where the job is done**, so every caller gets the fix. A fix in one caller leaves the same bug in the others; that is how editing came to have 35 functions that each changed the text and recorded their own undo step.
- **Replacing means deleting.** A change that moves work to a shared function removes the old code in the same change. If the code has grown and nothing new was added for the user, the change is not finished.
- **One module, one concern.** New code goes in the module that owns the job, or a new small module, not at the end of the largest file.
- **The shared path is always the default, except where a separate one is genuinely faster (Ed, 2026-12-25).** Then build it, with as little logic as the job needs. Time both first, and record it in the table below: what it skips, why that is safe, and the time before and after. "Might be faster" is not a reason.

| Fast path | Skips | Why it is safe | Measured |
| --- | --- | --- | --- |
| Typing a letter (`readTyping`, `05b-keys.js`) | `applyEdit`: no compare with the whole document, no redraw, no caret placing, and undo waits for a pause | The browser has changed one line only, and that line is read back into the model at once | 4,582 lines, 2 columns: 13-23 ms a letter; Enter, which does go through `applyEdit`, 60-100 ms (laptop, 2026-12-25) |

### Editing: one path
Every change to the text in Preview takes the same route, in every layout:

**key or command → a rule works out the new lines → `applyEdit` → the caret is placed from its position in the text**

| Piece | Module | Does |
| --- | --- | --- |
| `HistoryManager` | `04c-history.js` | The undo stack, for Preview and Source |
| `currentSelection()`, `drawSelection(a, f)` | `04d-selection.js` | What is selected, in lines and characters, and selecting it. One record, which outlives a menu, a redraw and scrolling away |
| `editStep(fn)` | `05a-edit.js` | Makes everything `fn` does one undo step. Steps nest: an inner one joins the outer |
| `applyEdit({ from, to, lines, caret })` | `05a-edit.js` | Replaces lines `from`..`to` in the model, redraws those lines only, places the caret. The same call works in Source |
| `applyEdit({ reload: true })` | `05a-edit.js` | For a change that can alter what other lines are (a join, undo, Replace All): the text is read into lines again and compared. Up to `REDRAW_MOST` changed lines are redrawn alone; more go to `reloadDocument`, one reload that keeps the place on screen. Undo in 2 columns went from about 360 to 160 ms or less, a delete across lines from about 360 to 110 |
| `editInPlace(block, change)` | `05a-edit.js` | A change made in the page inside one line (a table cell, one word), read back like typing |
| `placeCaret(at)` | `05a-edit.js` | The caret from `{ line, offset }`, on the element that is on the page now |
| `EDIT_KEYS` | `05b-keys.js` | The ordered list of key rules, run by one `keydown` and one `beforeinput` listener |

- **A rule decides text, nothing else.** It is given the caret and the lines and returns the new lines and where the caret goes. It does not write `data-raw`, set a selection, record undo or refresh the word count.
- **No new listener for an editing key.** Add a rule to `EDIT_KEYS`. The guards (composing, Source, a dialog has the key) are in the listener, once.
- **A position is a line and an offset, never a kept element.** A long document redraws its window during an edit, and an element held across it may have left the page.
- **Typing is the browser's.** Letters, and deletes inside a line, are made by the browser and read back by `readLineBack`. So is an input method (Chinese, Japanese) while it is composing.
- **The build checks this.** `one-path-selftest` fails if another module opens an undo step, adds lines, reloads for an edit, listens for an editing key or sets the browser's selection. This page alone did not keep the code to one path; a new exception in that test's list is a second path, not a way round it.

### Read Aloud: one path
Every voice (Windows, online, Kokoro, a narrator) and every kind of page (Markdown, book, code, Source, PDF) goes through the same steps. Until 0.33.7 each pair had its own, and they disagreed: where reading starts, what Stop stops, whether choosing a voice says a sample over the reading.

| Piece | File | Job |
| --- | --- | --- |
| `selectionToRead()`, `whatToRead()` | `09-speech.js` | What is read: the selection, else from the cursor's word, else from the top of what is on screen |
| `ReadingParagraph` | `09-speech.js` | One paragraph and the words said for it, whatever it came from |
| `speakSelection()` | `09-speech.js` | The one way to start |
| `stopReading()`, `holdReading()` | `09-speech.js` | The one way to stop, and to wait and go on (pause, the Voice Sampler) |
| `showParagraph()` | `09-speech.js` | The highlight, and bringing it into view |
| `HandleReadAloudMessage` | `TypoZen_ReadAloud.cs` | The page's requests. `IsReadAloudMessage` says which messages those are; the PDF's page is let through by it |
| `EndReadingOn(view)` | `TypoZen_ReadAloud.cs` | The page behind stops when another comes on screen |
| `ChooseVoice(id, name, narrator, sample)` | `TypoZen_Voices.cs` | The one way to choose a voice, from any menu, the picker or the sampler. Says a sample only when nothing is being read |
| `PlayVoiceSample(id, text)` | `TypoZen_Voices.cs` | The one way to hear a voice |
| `NarratorEngine` | `NarratorEngine.cs` | What differs between narrators: folder, port, voices, start-up time. The rest is written once and given one of these |

- **A new voice adds a case where speech is made** (`sendTTSPlay`, `PlayVoiceSample`), not a way to start, stop or choose.
- **A new narrator is a new `NarratorEngine`.** Code that asks which narrator it has is a second path.
- **The end of a play belongs to that play.** `TypoZen_TTS.PlayAsync` takes what to do when it ends or fails. As shared handlers, a sample's end was taken for the paragraph's, and starting to play wiped the failure handler just set.
- `one-path-selftest` checks the owners; `voice-choice-app` and `read-aloud-paths-browser` check what is heard.

### Files and tabs: one path
Every kind of document (text, Markdown, book, Word, PDF, picture, HTML) is opened, shown, left and closed by the same routines. What differs by kind is in two places: `LoadTabFromDisk`, which reads it, and `ShowTab`, which puts it on screen. Until 0.33.7 text, books, PDFs and pictures each had a routine that left the old tab, set up the new one and swapped the views its own way, and most of the tab faults of 0.33.x were one of the four missing a step.

| Piece | File | Job |
| --- | --- | --- |
| `LoadFileFromPath(path)` | `TypoZen_Documents.cs` | The one way to open, from every menu, link, drop, the Library and Explorer. A file already open is shown, not read again over its edits |
| `LeaveTab()` | `TypoZen_Documents.cs` | Before anything replaces the document on screen: its text, caret and place are kept. False when the text could not be read, and then nothing moves |
| `ShowTab(tab)` | `TypoZen_Documents.cs` | Puts a tab on screen: `ShowText`, `ShowBook`, `ShowPdf` or `ShowNative`, and what follows for all of them |
| `SwitchToTab`, `NewTab`, `CloseTabAt`, `RemoveTab` | `TypoZen_Documents.cs` | Leave, choose the next tab, show it. `MayCloseTab` is the one question about unsaved text |
| `BeginTabOp()`, `EndTabOp()` | `TypoZen_Documents.cs` | Around all of those. A file asked for meanwhile waits, and opens as the last one ends |
| `ActiveTab()` | `TypoZen_Documents.cs` | The tab in front, or null |
| `ShowSurface(to)` | `TypoZen_Surfaces.cs` | Which of the four views is on screen (editor, PDF, picture or HTML, Library), its focus and its buttons |
| `EpubReader.Payload(…)` | `EpubReader.cs` | What the page is given for a book or a Word document |
| `documentLeaving()`, `fetchDocument()` | `03-shell.js` | The page's side: the document before is cleared once, whatever comes next |
| `mountBook(at)` | `06-render-epub.js` | A book on the page, on opening and after a change of layout |
| `openDocument(what)` | `10-pdf.js` | A PDF read by PDF.js, for the page, the thumbnails and print |
| `currentReadingBlock()` | `02-layout.js` | Where the reader is, in every mode and layout |
| `goToModelBlock(i, { line, noFocus, search })` | `06-render-epub.js` | The one way to go to a place: outline, search, marks, links, Return from Jump, ZenSeek |

- **A new kind of file adds a case to `LoadTabFromDisk` and `ShowTab`**, not a way to open.
- **After an `await`, ask again which tab is in front.** A PDF or a picture takes a moment to start, and the reader may have moved on: a picture came up over another tab that way.
- **An index into the tabs is used at once or not kept.** Hold the `DocTab`.
- `one-path-selftest` checks the owners; `tabs-app`, `reopen-open-tab-app` and `session-restore-app` check what is seen.

### Settings: one list

| Where | Its job |
| --- | --- |
| `WindowPrefs` (`TypoZen_Prefs.cs`) | Every setting the window keeps, with its name in the file and its value when there is none. A new setting is one line here; reading, writing, Reset View Settings and Clear Stored Data follow from it |
| `SettingsFile` | Reads and writes a settings file, and keeps what it does not know |
| `PAGE_PREFS` (`02f-preferences.js`) | The page's settings. The app sends them as one message, `view_profile:`, however few changed |
| `TypoZen_Themes.cs` | `ReadThemes` reads, `ChangeThemes` saves, `ShowThemes` fills the menu and wears one |
| `TypoZen_Layout.cs` | The page's layout as one choice (`scroll`, `page`, `pages`, and `spreads` for a PDF): the toolbar's buttons, View > Layout, what each kind of tab may have, and what a tab remembers all go through it, as `view_set:layout:` |
| `DialogTheme.SegmentColours` | The menu bar's button groups in each theme: what a group is set in, the chosen button, and its words (at least 4.5:1) |
| `DialogTheme.SelectedAlpha` | How much accent a selected control is painted with, worked out for each theme so that all look equally strong (`SelectedStrength`). The toolbar, menus and dialogs use it; the page and the Library are told it (`--sel`). The sidebar's wide tabs and rows take 70% of it (`--accent-bg-wide`) |
| `DialogTheme.Quiet` | The colour of text that steps back: other tabs' names and the status bar (`TzMutedTextBrush`). 68% of the theme's text, taken further from the page where that would be hard to read (`Readable`, `QuietLeast`). Never fade text with an opacity instead: one share is not equally readable in every theme |
| `ClearItems()` (`TypoZen_Clear.cs`) | What Clear Stored Data offers: a line each, with what it removes. **From memory as well as the disk**, or the next save writes it back |

### Writing files: one path

`SafeFile` writes every file that matters: beside the old one, then swapped in, so a crash half-way leaves the old one whole. A file the
reader could miss is never written any other way; what TypoZen can make again (a book's unpacked copy, a flag) may be. The formats a document can be saved in are chosen before it, in `ChooseSaveFormat`.

### Windows: one builder

`Dialogs.Make` gives a window its theme, owner and size, and `Dialogs.Fill` its body and buttons: the body scrolls and the buttons are always in
view. Text, headings, boxes, buttons and rows come from `Dialogs` too. `Dialogs.Accepted` shows it and gives whether it was agreed to,
`Dialogs.Ask` asks for one line of text, and `ThemedPrompt` is every message (Windows' own only before there is a window). A window with
more than one part is a class, with a method for each part; `NarratorDialog` was one function of 3,000 lines, which no test or
duplicate check could see into.

### The Word reader: one path

`DocxReader.cs` reads a `.docx` into the same payload as a book. Whatever is added to it goes through these:

| Function | Its job |
| --- | --- |
| `Inside(xr)` | Walk what is inside an element. No loop of its own over `xr.Read()` anywhere else |
| `ReadPart(…)` | Open one part of the file (styles, numbering, notes, a header) |
| `ReadBlock(…)` | A thing on lines of its own: in the body, a cell, a text box, a header, a content control |
| `ReadInline(…)` | A thing in a line: in a paragraph, a note, a link, a tracked insertion, a content control |
| `ParaLook` | What a style and a paragraph can both say |

`docx-reader-selftest` holds the output to `docx-expected.json`. For a change here, also compare the old and new exe on real Word files
with `docx-read.ps1`.

### Document model
`DocumentModel` holds one canonical raw Markdown string per block and is the **authority for save, tab sync and host serialization** — the DOM is a projection of it, not a peer.

In Live Preview each line also carries a rendered form, so the two must never disagree. The invariants that keep them honest:

- **`data-raw` is canonical.** Every edit path updates it in the same transaction as the DOM.
- **Flush before leaving.** The active block is written back before any save, tab switch, mode toggle or host pull.
- **No length heuristics.** Truth is never decided by "whichever copy is longer" — that rule silently reverted deletions on save, and it is gone.
- **Model indices, not DOM ordinals.** Under virtualization the first mounted block is not block 0, so formatting, undo, find and caret restore all resolve through model indices.
- **A whole-document mutation reads the model, not the mounted DOM.** `documentLines()` gives every line, on the page or not; a snapshot of the mounted `.block`s is only the ~99 on screen. Every index is a model index.
- **A model splice renumbers the mounted DOM.** `data-model-index` is not decoration: `syncMountedToModel()` writes each mounted element's `data-raw` back into the slot its attribute names. Inserting or removing a block shifts every row after it, so the attributes on already-mounted elements must move too — `insertBlockAfterIndex` / `removeBlockAt` / `removeBlockRange` call `shiftMountedModelIndices` for exactly that. Leave them stale and the next remount copies the DOM's content into the _wrong_ rows: a mid-document paste destroyed the line after the caret this way, and a cross-block delete lost an untouched line. Do not renumber a page window by DOM order. On a window that would stamp the visible range as 0..n, and the undo snapshot after a paste would write that page over the start of the file.
- **A structural edit splices the height map, it does not discard it.** `invalidateHeights()` throws away every measurement taken so far, so the next `prefixHeight()` for a distant row is rebuilt from estimates and the viewport pin moves with the error — 1562px per pasted block on a 3769-block document. `spliceHeights` keeps every untouched row's real height.
- **Never keep an element across an edit.** A remount replaces every mounted one. Keep the line number and ask `lineOnPage(i)` again.
- **Ordinary notes are never virtualized.** Virtualization is for large documents only; normal writing gets the full WYSIWYG DOM.
- **Progressive paint is M-band only**, gated on block count — never on a character count.

### Books
A book is a second **document kind**, not a second document model. `DocumentModel.kind` is `'markdown'` or `'epub'`, and everything downstream branches on it rather than on a separate code path: search, the outline, the word count, page windowing and the column round trip are the same code for both.

| Piece | Where | Does |
| --- | --- | --- |
| `EpubReader.cs` | shell | Unzips to a cache folder, reads `container.xml` → OPF → spine, returns one JSON payload (`Payload`, which `DocxReader` uses too): title, author, assets base, stylesheets, TOC, documents. **No HTML processing at all.** |
| `loadBookPayload()` | page | Splits each spine document into blocks, builds the TOC, applies the book's CSS, mounts |
| `bookBlocksFromDocs()` | page | One block per top-level element of each `<body>`; also returns each block's owning document directory |
| `applyBookStyles()` | page | Scopes every rule to `#editor` and applies the four corrections listed under Highlights |
| `rewriteBookUrls()` | page | Resolves `src` / `href` / `xlink:href` **against the document the block came from** |

Two things about that last row, because both were wrong first:

- **An image href is relative to its own spine document, not to the book root.** One test book keeps documents in `OEBPS/Text/` and images in `OEBPS/Images/`, so its covers are `../Images/…`; the other is flat at the archive root and resolved correctly under a shared base by accident. A single assets base works for exactly one of them.
- **A cover is usually not an `<img>`.** Both test books wrap it in `<svg><image xlink:href="…"></svg>`, which no `img` rule and no `src` rewrite touches.

Two things make reopening a book cheap. `EpubReader` caches the assembled payload beside the extracted assets against the same stamp, so a reopen is a file read rather than a re-read and re-escape of every spine document. And `SyncActiveTabFromEditor` skips a book entirely: it is read-only, never dirty, never saved, and reloaded from the file rather than from `Content`, so pulling it was marshalling the whole book across the WebView bridge on every tab switch — 1,043,141 characters, which the page produces in 2 ms and the bridge takes six seconds to hand over.

A book's block `raw` is the publisher's markup, so `renderBlockPreview` sets it as HTML and returns before any of the Markdown renderer runs. The editor refuses to become editable while a book is open, `GetDirtyTabs()` skips `.epub` tabs, and `ReadTextFileDetect` returns empty for one — a book cannot be edited, marked dirty, or saved over.

### Page windowing
Pagination lays out the whole document, because the browser can only fragment content it has already laid out. That is correct and it is why an unwindowed 40,656-block omnibus put every block into one multi-column flow. `PageChunks` splits the document into fixed block ranges and lays out **one range at a time**.

**A book has no whole-book page total.** The footer is the unit on screen and the page within that unit, counted from the layout, not estimated. Dune reads "Chapter 4 of 48" and "Page 2 of 23". A unit is laid out whole: ranges are cut on unit boundaries (`bookRangeStarts`, `PageChunks.setBounds`) and every unit starts a page, so that count is exact. There is no `~` and no Go to page. The outline and the scrubber move through the book. The scrubber is position in the text, by words, with a mark at each chapter start and, in an omnibus, a taller mark at each novel. The status percentage is that same position.

A paginated Markdown document still has a whole-document page number. `PageChunks` keeps a per-range page count and the sums of those counts are the number on screen. Unmeasured ranges are estimated from pages-per-block and refined in **both directions** as ranges are laid out. A ratchet that only grew was tried and reverted: every unvisited range stayed at the seed and the total sat at about double the document. While any range is still estimated the total is marked `~` (`pageTotalIsApproximate`). The page you are on is measured. Block indices, not those page numbers, are what a column change and a resume use. The range on screen is measured exactly. A structural edit splices the map rather than discarding it, the same rule as the height map.

`PageChunks.size` is 800 blocks. It was 400, tuned on a Markdown fixture; measured on two real novels, the cost that matters is the page turn that crosses a range boundary and has to lay out the next one:

| Range size | In-range turn | Boundary crossing | Pages per range |
| ---------- | ------------- | ----------------- | --------------- |
| 200        | 1 ms          | 18 / 20 ms        | 7 / 16          |
| **800**    | **2 ms**      | **74 / 84 ms**    | **28 / 62**     |
| 1600       | 3 ms          | 201 / 172 ms      | 55 / 124        |

Amortised over the pages between crossings it is flat at every size, so the choice is the worst case a reader feels against how much of the book is laid out at once — which is also how far the editor's own scrollbar reaches.

**The scrubber exists because that scrollbar cannot reach the ends.** On a book it addresses position in the text. On a paginated document it addresses pages, and `PageMap.goto()` mounts the range a page falls in, so seeking anywhere is the same operation as turning a page. It seeks on release rather than on every input event, because a drag would otherwise mount a range per pixel of travel.

### Thresholds
Live constants in `TypoZen_Template.html`. Changing them changes which strategy a document gets, so they are listed here rather than left to be rediscovered:

| Constant | Default | Role |
| --- | --- | --- |
| `VIRT_MIN_BLOCKS` | 2 000 | Virtualize at or above this block count |
| `VIRT_MIN_CHARS` | 120 000 | Virtualize at or above ~120 KB |
| `PROGRESSIVE_PAINT_BLOCKS` | 800 | M-band: full mount, deferred HTML paint |
| `PROGRESSIVE_CREATE_BATCH_BLOCKS` | 1 500 | M-band: create blocks in `requestAnimationFrame` batches |
| `overscan` | 40 | Blocks kept mounted above and below the viewport |
| `LARGE_DOC_CHARS` | 16 000 | Stats/preferences throttling only — **not** an open-mode or paint threshold |
| `PAGE_WINDOW_MIN_BLOCKS` | 800 | Page windowing engages at or above this block count |
| `PageChunks.size` | 800 | Blocks per laid-out range while paginated (measured — see Page windowing) |
| `PageChunks.perBlock` | 0.06 | Seed pages-per-block for ranges not yet measured |
| `PAGE_FOOT_RESERVE` | 26 px | Strip at the foot of a page for the numbers and the scrubber |
| `MaxRememberedBooks` | 64 | Reading positions kept in `book_positions.txt` |

`LARGE_DOC_CHARS` is **only** for stats/preferences throttling. It is no longer aliased from a historical `SOURCE_FIRST_CHARS` name — size does not choose Source vs Preview; document type does.

Which path a Preview load takes:

| Condition | Path |
| --- | --- |
| blocks ≥ 2 000 **or** chars ≥ 120 KB | **Virtualized** — progressive never runs |
| 1 500 ≤ blocks < 2 000 | Progressive paint **+ windowed creation** |
| 800 ≤ blocks < 1 500 | Progressive paint, full DOM |
| blocks < 800 | Immediate full paint |

Two rules worth keeping: don't gate progressive paint on a character count (it belongs to block count), and don't lower the virtualization floor toward 16 KB without a deliberate product decision — ordinary notes are meant to stay full WYSIWYG.

### Editor engine
Preview is standalone vanilla JavaScript — no framework. Source is [CodeMirror 6](https://codemirror.net/), bundled into the app (`js/vendor/codemirror/`, built by `tools/Update-CodeMirror.ps1`), behind an adapter that gives the rest of the editor a textarea-like surface (`js/modules/01a-source.js`).

- **Custom snapshot undo/redo** (`HistoryManager`) rather than the fragile `contenteditable` undo stack, with byte- and step-capped history
- **2-stage Backspace** on list and heading prefixes — first press strips the marker, second merges blocks
- Precision join-point caret placement on merge and split
- Cross-boundary selection guard for multi-block delete
- **IME composition protection** — CJK and accent composition is never interrupted
- Plain-text-oriented paste; multi-line paste becomes clean blocks
- Horizontal rules: `---`, `***`, `___`, and spaced forms `- - -`, `* * *`, `_ _ _`

The reasoning behind these decisions — including the failure modes that motivated them — is preserved in [`docs/archive/`](docs/archive/). Those records are historical; this README describes what the code does now.

---
## Build
From the project folder:

```powershell
.\Build_TypoZen.ps1
```

- Uses **MSBuild** when available; otherwise compiles with **`CSharpCodeProvider`** (CodeDom) against the WebView2 DLLs beside the sources. The provider is used rather than `Add-Type` because `Add-Type` collapses every failure into one opaque message with no file or line.
- Output: `TypoZen.exe` in the project folder
- The full self-test suite runs first — a failing suite fails the build

**Compiled sources.** Listed in `TypoZen.csproj`; the main ones are below. The CodeDom path finds them by globbing **`*.cs` in the project folder** — so anything with that extension dropped beside them is compiled too. A throwaway experiment goes somewhere else, or gets another extension.

| Source | Holds |
| --- | --- |
| `TypoZen_App.cs` | `Program` (entry point, single-instance pipe, CLI), `TypoZenWindow` (the whole shell: tabs, session, menus, themes, file I/O, host↔page bridge), `ThemeInfo` |
| `TypoZen_FastStart.cs` | Fast Start: the copy that waits unseen after closing or sign-in, how a launch wakes it, the entry that starts it with Windows |
| `EpubReader.cs` | `EpubReader` — unzip, `container.xml` → OPF → spine, and the cached JSON payload. No HTML processing (see [Books](#books)) |
| `TypoZen_Launch.cs` | `LaunchRequest` — how a document was asked for: path plus ZenSeek's `--reader` / `--search` / `--line` / `--match-index` hints |

**Referenced assemblies.** Three DLLs sit beside the sources — `Microsoft.Web.WebView2.Core`, `Microsoft.Web.WebView2.WinForms` and `WebView2Loader`. The **WinForms** flavour only: the control is hosted in a `WindowsFormsHost`, nothing imports `Microsoft.Web.WebView2.Wpf`, and neither of the other two assemblies references it, so it is not shipped. The build fails with a named list if any is missing, and falls back to a sibling `Text Search` folder for the ones it cannot find. `TypoZen.ico` is passed as `/win32icon`. `TypoZen.csproj` describes the same build for MSBuild and Visual Studio — **keep it and `Build_TypoZen.ps1` in step**, since each carries its own copy of the reference list.

**PdfPig** (Save All Images in PDF, `PdfPictures.cs`) is ten more DLLs beside the sources, about 5.5 MB: PdfPig 0.1.16's .NET Framework 4.7.1 build (`UglyToad.PdfPig`, `.Core`, `.Fonts`, `.Tokenization`, `.Tokens`) and what it needs (`Microsoft.Bcl.HashCode`, `System.Memory`, `System.Buffers`, `System.Numerics.Vectors`, `System.Runtime.CompilerServices.Unsafe`), from nuget.org. Their versions match one another exactly, so no binding redirects are needed. The build compiles with the .NET Framework C# compiler, which cannot use `Span<T>`: use PdfPig's `RawMemory` and `TryGetBytesAsMemory`, never `RawBytes` or any `Span`-typed member. They are listed in `$pdfDlls` in both build scripts, in `tools/Build-Portable.ps1` and in `TypoZen.csproj`.

**Runtime assets** (edit without recompiling C#):

- `TypoZen.xaml` — shell and menus
- `TypoZen_Template.html` — page shell; loads CSS and the engine modules by reference
- `js/modules/` — editor engine (ordered classic scripts; see `js/modules/load-order.json`)
- `js/typozen.js` — **deprecated stub** that throws if loaded; do not edit
- `css/typozen.css` — editor styling
- `TypoZen_Themes.json` — themes
- `fonts/` — bundled typefaces, with `fonts/OFL.txt` (their licence travels with them)

The engine is ordered modules sharing one global scope (not ES modules), loaded as `js/modules/load-order.json` gives. Each has one concern; a file that takes on a second is split.

| Module | Concern |
| --- | --- |
| `01-core.js`, `01a-source.js` | State and view selectors; Source's surface (CodeMirror) |
| `02-layout.js` | Pages, columns, page geometry and page windowing |
| `02a-find.js` | Find and Replace: the bar, the matches, showing them |
| `02b-search-panel.js` | The Search panel: the box, options, history, going back after a jump |
| `02g-search-results.js` | The Search panel's results: a row for each line with a match |
| `02c-marks.js` | Bookmarks, highlights and notes |
| `02d-popups.js` | The panels for a selected word and a link; the Add Link dialog |
| `02e-spelling.js` | Spell check |
| `02f-preferences.js` | What is kept between runs |
| `03-shell.js` | `onload`, themes, host commands |
| `04-lists.js` | List rules: parse, format, indent, renumber |
| `04a-lines.js` | Lines cut and joined, keeping their marks |
| `04b-reading-line.js` | The line the reader is on, kept when the view changes |
| `04c-history.js` | Undo and redo |
| `04d-selection.js` | The caret and selection: one record |
| `04e-view-caret.js` | The caret carried to another view, layout or tab |
| `05-model.js` | `DocumentModel`, virtualization, loading |
| `05-images.js` | Pictures: loading, and what shows when one is missing |
| `05-page-keys.js` | Keys and the wheel that move the page, not the text |
| `05-blocks.js` | A line's element: made, drawn, read back |
| `05a-edit.js` | **The one way text changes** |
| `05b-keys.js` | What each editing key does |
| `05c-tables.js` | Tables |
| `05d-paste.js` | Copy, cut, paste, drop |
| `05e-marks.js` | Bold, italic, strike, code and links, in one line's text |
| `05f-format.js` | Format commands, for Preview and Source |
| `06-render-epub.js` | Markdown render, epub load, book links and styles |
| `07-stats-host.js` | Stats bar, outline, host sync, export |
| `08-code.js` | Fence syntax highlight (Highlight API only, not a code editor) |
| `09-speech.js` | Read Aloud: what to read, start, stop, hold, and the paragraph shown |
| `09a-read-bar.js` | The reading bar, and notices about speech |
| `09b-kokoro.js` | Kokoro: loading, making and playing its speech |
| `09c-narration-text.js` | Text made ready to be spoken: numbers, homographs, respellings |
| `09d-narration-cast.js` | Who is speaking, and in which voice |
| `09e-narration-plan.js` | A narrator's directions, and the text cut into batches |
| `09f-narrator.js` | Asking a narrator for its audio and playing it |
| `10-pdf.js`, `11-print-layout.js` | PDF; print |

Edit a module and reload — no bundler step for the app. Tests concat the same files via `tests/engine-source.mjs` / `tests/build-test-template.mjs`.

Rebuild after changing any `.cs` source. The build also parses `TypoZen.xaml` before compiling: it is loaded at runtime by `XamlReader`, so markup errors are invisible to the compiler and would otherwise surface as a crash on launch.

**Other scripts in the folder:** `Build_TypoZen.bat` (double-click wrapper for the build) · `TypoZen_Debug.bat` (launch with `--debug`; see [Debugging](#debugging)) · `Generate_Icon.ps1`. The build leaves `TypoZen.exe` in the project folder, where packaging and the tests take it from; to try it, run the copy in `bin\`.

**Not in source control, rebuilt on demand:** `TypoZen_Template.runtime.html` (stamped with `?v=` at launch so WebView2 cannot cache stale modules), `TypoZen_Template_Test.html` (the jsdom fixture, regenerated by `tests/build-test-template.mjs`), `obj/` (MSBuild intermediates), `TypoZen.pdb`, `%LocalAppData%\TypoZen_Cache\typozen_load\` (staged document and book payloads, swept after 5 minutes; under Privacy Mode an opaque TEMP folder instead), `%LocalAppData%\TypoZen_Cache\typozen_books\` (extracted book assets), `%LocalAppData%\TypoZen_Cache\debug.log`.

### Tests

```powershell
.\tests\run-tests.ps1                          # default gate — jsdom + browser suites
$env:RUN_APP_E2E = '1'; .\tests\run-tests.ps1  # + the suites driving the real TypoZen.exe
```

Tests are split into four tiers depending on what they need to observe:

| Tier | Naming | Runs by default | Sees |
| --- | --- | --- | --- |
| jsdom | `*-selftest.mjs`, `*-e2e.mjs` | yes | model, string and DOM-structure logic |
| browser | `*-browser.mjs` | yes | real layout, via headless Chrome |
| application | `*-app.mjs` | `RUN_APP_E2E=1` | the shipped `.exe` — WPF shell, real window |
| pending | `*-pending.mjs` | `RUN_PENDING_E2E=1` | behaviour not built yet |

- **jsdom** covers the document model, parse checks, and logic that doesn't depend on a layout engine.
- **Browser** suites load `TypoZen_Template.html` in headless Chrome to assert real layout, geometry, and search performance.
- **Application** suites use `puppeteer-core` to attach to `TypoZen.exe --debug` via the DevTools protocol, verifying WPF shell interactions and complex paginated layout behaviours. `disk-conflict-app.mjs` is the one that can see the dirty-tab disk prompt: a `MessageBox` pumps the UI thread, so the suite answers it with `TYPOZEN_DISK_PROMPT=Yes|No|Cancel` rather than clicking the dialog.
- The bookmark, annotation and privacy suites (`marks-surfaces-app`, `annotations-app`, `privacy-app`) are written against one recurring failure shape rather than against their features: **two things deciding one answer**. They assert that _pressing a control does what the control said it would_, and — for anything that claims to suppress a write — they run a **control** first, so a green result means the suppression did something rather than that the trace was never written.
- `book-to-markdown-app.mjs` guards the transition that put a Markdown document into a book's column: **leaving a book leaves nothing behind**, and **a pane that cannot be measured is refused rather than invented**. It deliberately does _not_ assert the rendering — `column-width` is a preferred width, so a single leaked column stretches to fill the pane and looks perfectly healthy; two earlier versions of that assertion passed with the bug present. The geometry checks are strictly more sensitive, because the leak has to happen before it can fragment anything.
- Some of them also drive the **chrome from outside the process** through `tests/shell-ui.ps1`, which reports menus, tab chips, dialogs and — via `-Command controls` — whether each toolbar control is actually enabled, over UI Automation as JSON. `format-availability-app.mjs` is the one that needs that last part: "greyed out" is a claim about the running window that no page-level suite can see. That is the only tier that can see what is actually painted: the page knows nothing about tabs, and the session file is written from the same model the model tests read, so both agreed with each other while the tab strip disagreed with both — see `tab-strip-paint-app.mjs`.

### Known issues and agent notes
Open defects and deliberate limitations: [docs/known-issues.md](docs/known-issues.md) — reproduced and characterised only (not bare suite names).

**Agents / other tools:** read [docs/for-agents.md](docs/for-agents.md) first — keyboard matrix, non-goals (no code editor revival, no inventing defects from suite noise), and where truth lives. Parked developer-editor work: [docs/developer-editor-analysis.md](docs/developer-editor-analysis.md).

### Debugging
A normal run writes no log and opens no port. To debug:

```powershell
.\TypoZen_Debug.bat "tests\large-scroll-mixed.md"
```

This turns on the page's telemetry channel (appending to `debug.log`) and opens the DevTools port the application harness attaches to.

### Startup profiling
Set `TYPOZEN_PERF` to write a startup timeline:

```powershell
$env:TYPOZEN_PERF = '1'        # this shell only — never set it persistently
.\bin\TypoZen.exe "some\file.md"
Get-Content "$env:LOCALAPPDATA\TypoZen_Cache_Portable\perf.log"
```

Marks are milliseconds from entry to `Main`; the log is appended, so delete it between runs.

---
### Developer & Diagnostic Tools

TypoZen includes built-in tools to help diagnose layout and focus issues:

- **Developer Debug HUD (`Ctrl+Shift+D`)**: Toggle a real-time, on-screen HUD (also accessible via `Help -> Toggle Debug HUD`). It overlays current focus state, exact layout metrics (pagination, scroll position, page width), and search state. When toggled off, it has zero performance overhead.
- **Telemetry Logging (`TypoZen_Debug.bat`)**: Launching TypoZen via this script passes the `--debug` flag, which records high-volume layout telemetry (such as progressive rendering and column measurements) to `debug.log` in TypoZen's data folder. It runs the copy in `bin\`.

---