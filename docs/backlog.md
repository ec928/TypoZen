# Backlog

Work agreed but not built, and open defects, newest decisions first. Product limits and fixed
defects live in `known-issues.md`; this file is what is still to do.

Open: a place lost once in Source and back, resuming Read Aloud, two checks on the main PC (Fast Start, below), and one day deleting `ux-tour`. Everything else is built or decided,
kept so it is not redone.

## Reviews -- code changes since v0.41.0, the last public release

The rule is in `testing-strategy.md`, rule 5: no more than 5 small ones wait, and none of these is left at a public release.

**Reviewed:** everything up to 0.41.4, and the quick checks' limit of 25 seconds.

**Waiting:** none of the big ones. After the review of 2026-12-30 (Shift+Up, input method, pages drawn ahead, spelling bar), its own findings were fixed, and Enter before spaces at a line's end no longer drops them: a few lines in `05b-keys.js`.

**Found by the review of 2026-12-29 and left, small and rare** (its other five are fixed in 0.41.4): deleting from the line above into a cell that ends in a picture takes the picture (`cellPart`, 05c-tables.js); a ``` line pasted into a code block that was never
   closed can get a closing fence that is too short (`insertInCode`, 05b-keys.js); a book on a drive that is off says "Waiting for the drive" and then nothing (`PlayLibraryBook`).

## What the soak test of 2026-12-29 left (3 hours on 0.41.4) -- **open, small and rare** (Ed: not critical)

Fixed from it: Shift+Up beside a picture selected hundreds of lines, so Backspace deleted them; text put in by an input method over a selection, and what was typed next, was not kept; and **old text written over new in a long document in page view**: pages drawn ahead were taken as current when the number of lines was the same (seen as an undo a blank line short). Replay one with
`FUZZ_SECONDS=170 node tests/edit-fuzz.mjs scroll 1693880298`.

- **An input method's text can land one character along** when it replaces a selection over several lines (seed above, and scroll 1439803222).
- **The caret can move up a few lines after Source and back, or a change of layout, on a slow PC** (`edit-fuzz-mixed.mjs pages 719056526`, `pages 638390718`). `heldViewCaretFor` (04e-view-caret.js) lets go by the clock. Two tries at the clock, both taken out. The design to try: only events end it (a key or click, another load, a jump), never time.
- **Up and Down have a rule for each kind of line** (picture, edge of the page, blank line, rule), about 130 lines; each new kind of trouble added one. Shift+Up beside a picture is patched, not solved. The design to try: one rule, from the end being moved, that goes to the next line of the document whatever it is, a blank one too. It replaces `arrowOffPicture`, `arrowOffPage`, `extendShiftPastBlankLine`, `noteShiftStart`.
- **Not seen again:** a letter one place off after the last search match was edited away (pages 859133876); a mark one line off (scroll 1565505708). Not replayed: the caret after a highlight (scroll 1332012291).
- **`****` after pasting `src/**` into bold, or Ctrl+B there:** the pasted asterisks are kept as they are, so this may be the test being too strict.

## The causes behind the 0.41 defects (Ed, 2026-12-29) -- **1 to 4 changed in the code**; what the hunt found is below

Each is a class of defect: fixed everywhere, the old way deleted, and refused by `one-path-selftest`. The nine cases are in
`postmortem-0.41.0-0.41.1-fuzz-defects-2026-12-29.md`; 0.41.1 fixed those cases, not the causes.

1. **The selection moved and the app's own record of it did not.** They were two calls. `selectRange` and `selectPoint` now do both.
2. **Something left for later ran after another document had come.** `laterHere` is the one way to say "later, if this document is still here".
   The 120 ms wait before a page could turn is gone: a caret the page put there itself is known as such.
3. **Two answers to "where is the reader?"** `lineBeingRead` is the answer. `topLineOnScreen` is only for what is said about the screen.
4. **Marks drawn only for the screen got into the text.** Bold that runs on over lines says so on the bold words, and no ** is added and taken off.
   Deleting one bold phrase on such a line took another word's mark in 0.41.1.

**The plan to a stable app was changed (Ed, 2026-12-29):** no more hunts of the whole app, and no rewrite. What Ed runs into is fixed, and anything
that loses text or freezes the app; the random tests are run on what changed (`testing-strategy.md`, rule 4). The rewrite that was proposed is rejected, with the reasons, in
`proposal-root-cause-fixes.md`.

## The two full hunts (2026-12-29) -- **faults fixed** in 0.41.2; no more are planned

Hunt 1 found 51 defects, hunt 2 about 54 (50 by seven agents reading, 4 by the random tests), nearly all old. Two agents then checked the fixes of hunt 2 and found
20 more points, some of them made by the fixes; those are fixed too, and that last batch was tested and not read again. **The faults listed were fixed. The groups below
are broad, so other faults of the same kind may still turn up; that is accepted.** The number found says little about how stable the app is.

What hunt 2 and its check added to the causes below:
- **A place in a line is characters and pictures.** Characters cannot say which side of a picture it is, and pasting after one took it. `pointForOffset` takes both.
- **"Not there" is not "gone".** A file on a drive that is away kept neither its path nor its text. `Folders.DriveThere` is asked first; a slow drive is waited for (`WhenAwake`).
- **What is noted about a document says which one** (`stillHere`). The view kept over a change of window size took the next document to the last one's line.

Left from hunt 2, none known to lose text: reading progress in the Library is kept by exact path, so a moved book starts again; the marks on a PDF are
dropped at a change of theme if they could not be written; Next pressed just as a sentence ends; Pause just as a Windows voice ends;
`SweepAbandonedLoadDirs` may delete the folder of another running copy left idle for an hour. **A page that did not answer the test for three minutes, twice
(seed 689683) -- not pursued (2026-12-29).** Four replays of the same run went through, two of them on 0.41.3. What was seen is the test's own link timing out, in a run that crashes a page on
purpose; no window was seen frozen. The one suspect in the app, the loop that lays out Word's pages, lets the page answer at every step. If it comes back, `app-chaos-fuzz` says which page and after what.

Left from it, none known to lose text:
- If the page is stuck and answers late, can `tzHoldTyping(true)` arrive after `busy:0` and stop typing until the next change of tab? Needs a try.
- Word print layout pauses; repaint near a big table; Word content shown as nothing (form fields, equations, SmartArt).


The random tests passed for 27 minutes. Seven agents reading the code reported 51 different defects, one of them not so, nearly all old ones. "Real" means tried out or
traced again in the code; the others are still to be tried. The aim was to fix each cause as a class; that
was not fully reached, and is not being taken further. Those that lose text or freeze the app come first.

1. **A position counted in one drawing of a line and used in another.** Replace changes a hidden link address and not the word marked (real). Bold lands on
   the wrong word after `________` (real). After the caret has left a table, cut, delete and bold hit another cell (real). Copy in bold that runs on
   (real). *Class: one map between the text and what is shown, made from the drawing itself; nothing else counts.*
2. **Drawing and saving have two sets of rules for the same Markdown.** Typing in an empty code block loses its closing fence. Deleting all the words of
   a bold that runs on, or Enter at its end, leaves `**` (real). `_italic_` touching a letter is lost (real). A `[` earlier in the line is taken into a link.
   "Untitled Document" is saved as nothing (real). Enter dead at the end of an unclosed fence (real). Source's outline has its own fence rule (real).
   *Class: a rule is written once and asked by both; an edit whose result does not draw as what is on screen is refused or put right.*
3. **Clean-up of pasted text that does not know what it is cleaning, or where it goes.** The last paragraph dropped when it begins like an early one (real).
   Code run together, blank lines lost, marks in it (real). ``` put into a code block (real). Excel cells as a picture.
   *Class: ask where the caret is first; code is never cleaned; the repeat rule goes.*
4. **One fact kept in two places.** Unsaved PDF marks not counted after a first save. Reading progress wiped, and a private book written down, after Privacy
   Mode (real). No crash copy after Privacy Mode on and off (real). Text typed in Privacy Mode not kept in memory if the page dies (real). Old text shown as
   Saved over a newer file at start (real). Copy gives Word the lines drawn, not those selected: 142 of 2,995 (real). Source says Unsaved for spaces at
   the end (real). Pictures of an open book deleted (real). *Class: one owner for each; the others ask it.*
5. **Something late reaches another document.** A pasted picture goes into the document shown by then (real). Letters typed while the next one loads are lost (real). Print
   prints another tab. *Class: every message from the page that acts on a document names it, unless listed as not about one; a document on its way out
   takes no keys.*
6. **A file written over without looking.** A PDF another program changed. A list that could not be read is taken for empty and written over. A book of the
   same size shows its old text (real). A moved Library folder loses titles and covers. *Class: one way to read and write TypoZen's own lists
   (`ReadIfThere`/`WriteKept`), and the disk check for every kind of file that is saved.*
7. **Something died or failed, and nothing noticed.** The PDF page (real), the Library page, WebView2 itself. A voice that fails races to the end of the book.
   Kokoro and text not in Latin letters (real); Kokoro after one failure; a paragraph cut at 30,000 characters (real). Signing out loses the last seconds.
   *Class: one handler for every page; a voice that fails stops the reading and says so.*
8. **Work that grows with the square of the document, or waits on the window's thread.** Tables of thousands of rows (real), page turns in one long
   paragraph: 2.7 s by the 24th (real), many `[` in a line (real), a large table in Word's print layout, redrawing all near a big table, `File.Exists` for
   every tab at each change of tab (real), a book read or downloaded. (A very large text saved or left was reported too, and is not so: 4 MB takes 0.2 s.)
   *Class: a running total or a search by halves in place of measuring from the start; no disk on the window's thread.*
9. **A command that goes round the check.** Ctrl+Z, and perhaps paste, change the text in Reader (real). *Class: the check is in the one place every edit
   goes through, not in the menu.*

Also: Word and ePub content dropped without a word (form fields, equations: 1/2 shown as 12, SmartArt, notes under other names; a paragraph round one inner
box (real)). *Class: what is not known is said to be left out.* Undo can bring back half a Japanese word.

## Middle-click on a tab sometimes did nothing (Ed, 2026-12-27) -- **built** (0.40.2)

The strip of 5 above the tabs, the very top of a maximized screen included, is the title bar's, so a middle click there closed nothing: 0 of 20 with the
real mouse, and 40 of 40 on the middle and the bottom of the tabs (Antigravity). It is the tab's below it now (`MiddleClickAboveTab`); the left button still
moves the window there.
For the next test with a real mouse: one that stops while it moves the mouse (`execFileSync`) holds up new PDF pages, as it is attached to them. That
looked like a PDF reader taking 7 to 12 seconds to start, and cost an evening. It takes 0.3.

## Tab symbols (Ed, 2026-12-27) -- **built**

They overpowered the names. Smaller (10) and fainter (80% on the tab you are in, 50% on the others); 9 with 70% and 40% was tried, and too faint.
Three lines for Markdown and text, a size smaller, as that symbol fills its square. Code is `</>`, drawn, because typed it takes twice the width.

## Left open by the second reading of the app (2026-12-27)

- **A book's contents entry for a section goes to the chapter's top when the id is on a box round the section** (`<section id="s2">`, usual in ePub 3) — **fixed** (`0.40.13`, `bookBlocksFromHtml` preserves unwrapped wrapper `id`s via `data-tz-ids` and `buildBookAnchorIndex` indexes them).
- **A bookmark made on a line already edited is lost if the edits are then thrown away.** Its words were never in the file, and
  guessing the line it came from could put it on the wrong one: left as it is, shown as not found.

## The place lost in Source and back (2026-12-27) -- **open, seen once, no text lost**

Random use of the app: a 1,000-line note, typed in at line 31, then Find, a PDF, a book, back to the note, Source and back to Preview. It came
back at line 31, and line 62, on screen before, was not. The layout and window size at the time were not noted. Seed 281889
(`node tests/app-chaos-fuzz.mjs --random 281889`), but the moves depend on timing, so it need not come again.
Tried by hand and not seen: 15 runs of typing at 31, Find or a jump, another tab, Source and back, in Scroll, Page and 2 Pages.
Not looked at: full screen, which that run went in and out of. Line 31 is where the cursor was, so what puts the cursor back after a change of view
(`placeHeldViewCaret`) is the first suspect. When looking, wait 2 seconds after a change of view: the window takes its size in two steps.
Read since: a cursor at the start of the next page counted as on screen, and the view went to it (`viewCaretIsShown`, fixed 2026-12-27), which may
have been this. If it comes again, the other suspect is that Source opens at the page's top line, so the line gone to lower on that page is forgotten
(`_readingAnchor`, set again by `set_column_mode`) and a page that holds less by the time of coming back does not reach it.
A reading of the code (2026-12-27) found the same: two pages showing lines 31 to 65 open Source at 31, and come back at 31; if the window then holds
less, 62 is on the next page. That Source opens at the top line is meant, so this is left.

## Delete ux-tour one day (Ed, 2026-12-27) -- **not now**

`tools/measure/ux-tour.mjs` takes pictures of the main screens, to compare before and after a design change. It is not a test. Kept while the
look of the app is being worked on. When it goes, so does the code only it uses: the `debug_capture:` message (`TypoZen_PageMessages.cs`) and
`DebugCaptureWindowAsync` with `RenderToGdi` (`TypoZen_DebugCapture.cs`). `DebugMenu` in that file stays: `app-chaos-fuzz` uses it.

## Code health plan (2026-12-26, revised the same day) -- **done** (released in 0.33.9; what it brought to light, in 0.40.0)

Steps 2 and 4 follow step 1 without a release between them, so that the long test runs are done once; step 3 is then decided on what
those runs show (Ed, 2026-12-26). **The aim (Ed): quality by design, not a look of quality from testing before a release.** Make a
kind of fault impossible, or make it show itself; test only what the design cannot rule out. The rules are in `architecture.md`,
"Design principles". What a step puts right, `one-path-selftest` then refuses at every commit, so it cannot come back.

**Measured at 0.33.8**

| What | Found |
| --- | --- |
| Copied code | About 70 lines of 71,000 left. More hunting for copies is not worth it |
| Hidden errors | 1,279 places catch an error and say nothing: 755 in the page, 524 in the window. They cost no time (a few billionths of a second each, 5 millionths when one fires). Counted while 16 suites ran, one of the page's fired, and it was a real fault: undo in a Word file or book (`known-issues.md`, fixed) |
| Errors the page does report | Kept in memory; written to `debug.log` only with `--debug` |
| Who has the keyboard | 43 places in 16 of the page's files move it, and none owns it. Roughly 4 in 10 of the faults in `known-issues.md` are about the caret, focus or typing (a search for the words) |
| Which layout is on | In the page: `state.mode`, `viewMode`, `viewColumns`, `viewScroll`, `pageAdvance` and a CSS class. In the window: `_editorMode`, `_viewMode`, `_viewColumns`, `_viewScroll`, `_isPageAdvanceMode` |
| Tests, 23 to 26 December, laptop | 15 full runs of about 14 minutes, 9 of them failed. 14 of the 17 failed runs of any size were traced: 3 showed faults in TypoZen, four in all, and most of the rest were faults in the tests or time limits. 153 of 172 suites failed in none. Random editing found about 30 faults in one day, after the full set had passed |
| Slow suites | Mostly waiting: `keyboard-editing-pages-large` takes 110 s, with 24 s of work |

**Rules for every step.** One kind of change per commit; moving code and changing it are separate commits
(`tools/Verify-PureMove.ps1` proves a move). A check that exists is not changed in the same commit as the code it checks. What is
replaced is deleted in the same change. Each step leaves the app working, so the work can stop after any of them. Test only what
the change touches. A release only when it holds something Ed would notice.

1. **Errors cannot hide. Done** (after 0.33.8). How it works is in `architecture.md`, "Errors: one door". In the page about 800 silent
   catches are gone, 30 report, and the few places where failing is normal say when. In the window all 620 or so report or say when: there an
   error that nothing catches turns automatic saving off, so they were not simply deleted. `one-path-selftest` refuses a new one. Two more
   faults they had hidden came to light and are put right (`known-issues.md`).
2. **One owner for each fact. Done** (after 0.33.8): `architecture.md`, "The keyboard and the layout: one owner each". The 43 places in 16 files that
   moved the keyboard call one of four functions; the layout's seven copies in the page and the window are gone, and so is one of the two messages
   that told the window of it. In the window, calls that named the editor sent the keyboard behind a PDF. `one-path-selftest` refuses another owner.
3. **Fewer tests: archive the bloated suite & adopt a 15-minute fuzz-first budget. Done** (2026-12-27, Ed).
   - The 155-suite / 41,066-line legacy suite is preserved at git tag `archive/legacy-tests-2026-12-27` and removed from active `tests/` (~29 `.mjs` files / ~4,300 lines stay: static/design guards, real-file corpus, fuzzers, and core real-app/MSIX smokes).
   - One release command: `node tests/run-gate.mjs --release`, hard-capped at **15 minutes** (with **5–10 minutes** reserved for adversarial fuzzing: widened `edit-fuzz-mixed.mjs`, `edit-fuzz.mjs`, `selection-attack.mjs`, plus the new single-session real-app chaos fuzzer `app-chaos-fuzz.mjs`). Skips random editing (~3.5 min total) when page code has not changed since the last pass.
   - `[switch]$Full` is gone from `Build_TypoZen.ps1`; `Build-Installer.ps1` refuses code without `edit-fuzz-all.mjs --check` passing; `pre-commit` runs quick checks only.
   - Rules going forward (`docs/testing-strategy.md`): a new bug becomes a new move in random editing or a step in `app-chaos-fuzz.mjs`, never a new file; if the release check goes over 15 minutes, something comes out.
4. **The two largest functions. Done** (after 0.33.8). What a page tells the window is a table in `TypoZen_PageMessages.cs`, and what the window asks
   of a page is `PAGE_COMMANDS` in `03-shell.js`: one entry for each message, each with its own function. They were one function of 1,064 lines
   and one of 643. The code was moved, not rewritten. The other large functions wait until work takes us there.

**Along the way. Done** (after 0.33.8). The Debug HUD (Ctrl+Shift+D, Help) and its launcher are gone, with nine unused styles, the traces only
they showed, and names nothing used. `debug.log`, `--debug` and the test hooks stay: every fault is logged, and the app suites need them.

**What to expect.** Fewer faults, and faults that say where they are; a shorter release. Less code mostly in the tests (48,000 lines):
the app gets less than 2% smaller, as 0.33.7 already took out 14,000 lines. No faster app: in a 4,582-line file a letter takes
about 10 ms, Enter 40 to 60 and undo 80 to 90 (laptop, in Chrome).

**Dropped from the first version of this plan:** the full set of tests before each release; finding faults by using the app for a few days, as the page's were not being logged.

**Thinking level.** High for the design: where the doors go (step 1), and step 2. Medium for deleting the silent catches, cutting the tests,
step 4 and an ordinary release; high if a check before a release finds a real fault. Extra only for a fault that high has not solved. More
thinking did not prevent the copies up to 0.33.6: the check at every commit does. A new session for each step.

**Not planned:** rewriting the Word, book or PDF readers; a new framework or message format; splitting files only for size.

## Fast Start (2026-12-23) -- **built** in 0.32.0

A fresh copy waits in memory after TypoZen closes, and from Windows start-up. `TypoZen_FastStart.cs` says
how; the rules are in `for-agents.md`. On by default, with a switch in Settings (Ed).

Measured on the laptop, launch to document on screen, README.md: 1.4 to 1.7 s normally, 0.32 to 0.41 s with
a copy waiting. In RAM it uses 90 to 100 MB at first and 25 to 35 MB after about a minute; the 250 MB some
tools show is reserved, not used. Installing Kokoro does not add to it.

**Kokoro loads at every start, on purpose. Closed (Ed, 2026-12-23).** With a Kokoro voice chosen, the model
loads about 2 s after the page (`setKokoroExtension`, `09-speech.js`), so Read Aloud starts at once. It takes
about 1.5 GB while TypoZen is open and one freeze of about 0.25 s, 6 s in; opening is no slower. Loading it on
the first Read Aloud instead was offered and turned down, because the cost is only while TypoZen is open.

The Store package starts with Windows through a startup task in its manifest (`tools/Build-Msix.ps1`),
because a package's Run entry is private to it.

**Worth knowing for Store updates:** Windows may hold an update back while a package is running, and a
waiting copy is running. If so the update goes in at the next restart. Watch the first one after 0.32.1.
**To look at on the main PC:** sign-in with it on, and memory there.

## 0.33.8 -- **released** 2026-12-26

**Quieter highlights on what is selected** (Ed, 2026-12-26: "simply an indicator"). One fixed 28% of the accent looked twice
as strong in some themes as in others. The app now works out the share for each theme, 12% to 25%, from its page and accent
colours: `architecture.md`, `DialogTheme.SelectedAlpha`. The border round selected tabs is gone. Selected
text is as it was.

**A clearer sidebar** (Ed, 2026-12-26, from the look of the first Marks design). One flat strip of tabs, the current one
underlined; rows in the theme's text colour, with line numbers, chapters and pages in a quieter shade of it instead of plain
grey; Marks rows at the size and spacing of the Outline's; the current row is a fill and bold, without the bar at its left.
In the Outline only the title and the chapter you are in are bold. The sidebar's tab and row take 70% of the tint the menu
bar's buttons do: in the very same tint they looked louder, being so much bigger.

**Search results** (Ed, 2026-12-26). One row for each line with a match, not one for each match ("the" in the README: 389
rows, not 1,443). The number comes first, then two lines of what the page says, without the Markdown; Source and code keep
theirs. A PDF's rows have the page, a book's how far through. The current match is solid accent in the list and the text, the
others keep their own colour on a wash. Results come a quarter of a second after a key (it was two seconds). "Match case" and
"Whole word" are written out. Fixed with it: scrolling the list to its end adds more rows, and adding them no longer goes back
to the top; the list and the text could light different matches after a new search or an option. `find-browser`.
A search for a common word from the middle of a very long book froze the app; it now takes under half a second (124,269 matches
in an 8-million-character omnibus).
Left for later: marks beside the scroll bar showing where the matches are.

**Mark this paragraph marks the one the cursor is in** (Ed, 2026-12-26). A mark is named by its words as Preview shows them
(it kept the Markdown's stars); older ones are put right when the file is opened. It always took the first line on screen; now that is
only for when the cursor is not on screen (`cursorBlock`), in documents, Source, books and PDFs, and with `Ctrl+Shift+M`.
After it, typing goes on where it was. The ribbon is beside a heading's words, not in the space above them. Read Aloud in a
PDF starts at the top of the view once the cursor has been scrolled away, as it does elsewhere. `format-marks-browser`.

**View > Font uses the fonts that come with the app** (Ed, 2026-12-26). Serif is Literata (it was Georgia), Sans-Serif is Inter
(it was Segoe UI), and there is a Mono, JetBrains Mono. One table, `FontOverrides`. Fixed with it: in Source the override never
reached the words, which stayed in the theme's font; and changing it keeps the place in the text.

**Tidier window** (Ed, 2026-12-26). Pages start 11 px below the toolbar (2 before), in Preview, Reader and books, and hold as many lines: the room is the
foot's. The status bar is one shade, "Saved" is plain text beside its green dot and
"Unsaved" stands out. As the window narrows, both groups of buttons in the menu bar turn to icons before either goes. Outline levels step in evenly, its rows are closer together, and the sidebar's
scroll bar shows while the pointer or the keyboard is in the sidebar. Each tab comes back exactly where it was after TypoZen closes, its caret included (the view used to begin a paragraph higher each time), and a document nobody has clicked in starts with the caret in its first line on screen, not in the corner of the page. Two columns show one page number, at the right. The status bar's text has 6 px above it and 7 below, counting the resize strip (it was 4 and 10), and a maximized window no longer runs a few pixels past the screen's edges. With more tabs than fit, no gap is held before the first tab for an arrow that has nothing to scroll back to. The theme button shows the theme's name alone, in normal weight and slightly faded (90%), and the scrubber's bookmark ticks are as tall as its section marks, clear of the status bar's line. Icons, text, scrubber and status bar share one left edge and one right edge, 16 px from the window's (Narrow margins were 22). `---` is as thin as the line under a title, and the menu bar has one layout control, `Scroll | 1 Page | 2 Pages`, for `1 Col | 2 Col` and `Scroll | Pages` (four pairs, of which a document has three, and Scroll was locked in two columns); each group set into the bar in the page's colour, the chosen button tinted with the accent, by one rule in every theme (light ones had a white button with accent words, too loud); Read Aloud a plain icon; the divider beside the sidebar button, and the Library's over it, 12 px closer to their neighbours at 175%; the window's own buttons 30 units wide with symbols of 8, not 46 and 10, so the close button's cross ends in line with the buttons under it and the tabs have 84 px more; and the bar 30 units high, not 37 (52 px, not 65, on Ed's laptop at 175%). **Tidied after the release:** the tests ask for `view_set:layout` as the app does (`tests/layouts.mjs`), and the old commands for columns and scroll, with their locks, are gone from `resolveViewState`. A document's heading no longer has a book's room (1.25em) on top of its blank lines. **Fixed with it:** each document tab keeps its layout, across restarts too (scrolling and 1 Page came back as whichever was used last, and 1 Page not at all after a restart); Source or Reader and back to Preview returns to the layout it had, not to one column scrolling; Reader, from far down a long scrolled document, opens at that place and not hundreds of lines back; typing at the top of a page that begins partway through a paragraph turned back a page; changing to two columns could turn back from the page the caret is on; the status bar's line number went to the
top line on screen when the page lost the keyboard, though the shaded line had not moved, and stayed behind when pages were turned.

**Tabs show more of their names** (Ed, 2026-12-26: "READM..." had the widest tab and the fewest letters). The tab you are in has
its whole name, up to a third of the strip; its × shows with the mouse over it, as on the others, and a middle-click closes a tab.
A name too long fades out instead of ending in dots, and keeps its star for unsaved changes, which the dots hid. The accent
runs round the tab's corners, and the Library button's. Fixed with it: after widening the window the arrows stayed though
everything fitted. The strip has its own file, `TypoZen_TabStrip.cs`.

**Four refinements** (Ed, 2026-12-26). *Quiet text can be read in every theme:* other tabs' names, the status bar and the theme's
name were faded by one share for all, which left them at 2.7:1 to 3.6:1 in Latte and Rosé Pine Dawn. Now at least 4.5:1, or 85% of what the
theme gives its own text (Solarized's is hardly more): `DialogTheme.Quiet`. Dark themes hardly change. *Less room round `---`:* the
rule took a line of text's height on top of the blank lines beside it; those are as they were. *Inline code* is the accent on its fill,
without bold or a border, in JetBrains Mono, in Preview and Source. Fenced blocks stay in Consolas: the JetBrains Mono in the app has no
box-drawing characters, so diagrams would not line up. *Status bar:* a person speaking and "Heart" for "Voice: Heart (Kokoro)", which the tooltip says; the same gap
between all its items; and a heading may take 280 units, not 220.

## 0.33.7 -- **released** 2026-12-26

One path for every edit (Ed, 2026-12-25), and the editor split into files with one job each: `architecture.md`, "Design
principles" and "Editing: one path". `modules-selftest` fails a second path. Behaviour that changed with it:
- Undo of bold and the other marks puts the selection back as it was, as it already did for headings and lists.
- Bold over a line that is partly bold makes one bold (`**a and b**`), not `****a** and **b****`.
- Undo, and deleting or cutting across lines, redraw only the lines that changed. In 2 columns on a 4,582-line file: undo
  about 360 ms to 160 or less, a delete across lines about 360 to 110.
- A selection that has scrolled off the page is still deleted, cut or typed over; the key did nothing.
- A second Backspace pressed quickly at the start of a list item joins the line above; it was ignored.
- Blank lines at the very end of a document stay on the page after an undo.
- Known and left: 13 functions still set the browser's selection for one key or click each (0.33.6 had 49).

Read Aloud on one path as well: `architecture.md`, "Read Aloud: one path"; faults it fixed: `known-issues.md`. Behaviour that changed:
- With no cursor in a Markdown file, every voice starts at what is on screen. The Windows and Kokoro voices went back to the top of the file.
- The Voice Sampler lists Kokoro's voices only when Kokoro is installed.

Files, tabs, books and PDFs on one path too: `architecture.md`, "Files and tabs: one path"; faults it fixed: `known-issues.md`. Behaviour that changed:
- Switching tabs no longer changes the order of Open Recent. Opening a file does.
- Changing between scrolling and Pages keeps the line at the top of the view, not one a quarter of the way down.

The Word reader on one path as well: `architecture.md`, "The Word reader: one path". 3,628 lines to 3,234, with the same output for every
Word file tried and the same speed. One fault fixed: a page number inside a content control in a header or footer showed the number saved
in the file on every page.

Settings, saving, themes, Clear Stored Data, PDF export and every window on one path each: `architecture.md`, "Settings: one list", "Writing
files: one path" and "Windows: one builder"; faults it fixed: `known-issues.md`. The self-tests inside the app are gone: `tests/` has them.
The page lost 443 checks for things that are always there. Since 0.33.6 the page went from 41,416 lines to about 32,700, the app from 42,809
to about 37,400, and `TypoZen_App.cs` from 22,300 to 13,500.

The 25 smaller copies older than 0.33.6 are joined too: `one-path-selftest` now refuses any code that is there twice.

## 0.33.6 -- **released** 2026-12-25

Typing after switching tabs, Find and Replace, ticked tasks lost in Pages, typing after a panel or a jump, links and pictures with brackets, the
reading place on resizing, and a click on a line number in Source: `known-issues.md`.

## 0.33.5 -- **released** 2026-12-25

Pasting from Word, Google Docs, Excel and mail, copied code, and pictures and bold when cutting and pasting: `known-issues.md`.
**Parked:** several table cells cut and pasted back as cells. Today they go into one cell. A feature, not a small fix.

Changing spacing or text size keeps the text being read in place (`known-issues.md`).
**Spacing values (Ed, 2026-12-24)**, set beside Notepad (1.17) and Word (about 1.3 to 1.5). Tight / Normal /
Relaxed / Loose:
- Line Spacing: 1.2 / 1.4 / 1.6 / 1.8 of the text size (was 1.4 / 1.6 / 1.8 / 2.0), for every kind of document.
- Paragraph Spacing: 1 / 1.3 / 1.6 / 2 lines between two paragraphs of a document, at any line spacing. In a
  book, which has no empty lines, it stays 1 / 3 / 7 / 12 px.
- Code files: a line is exactly as tall as Line Spacing says, and Paragraph Spacing is greyed out.
- Building on the font's natural line height, as Notepad and Word do: looked at, not worth it. **Closed.** It runs from
  1.21 (Inter) to 1.49 (Literata) without following what a font needs to read well, so each step would look
  different in every theme.

## 0.33.4 -- **released** 2026-12-24

Hyphenation with Justified, and words cut in two in some books: both in `known-issues.md`. Settings tidied
(below, "Menu redesign"). Books are justified by default, as printed ones are (Ed); an existing install keeps
its saved setting.

**The search for defects before it (Ed: too many are found after a release).** Books, tabs and settings: nothing
wrong. Editing: about 30 defects, all fixed; listed in `known-issues.md`. They were found by pressing keys at
random and comparing with what the file should be (`edit-fuzz.mjs`, `edit-fuzz-mixed.mjs`), which is worth running
before each release: see `testing-strategy.md`.

**Still true:** `version-smoke` takes 17 to 21 s of its 25 s (20 until 2026-12-29: a busy PC failed it with nothing wrong). If it goes over, make it faster; do not
raise the number.

## Menu redesign (2026-12-23) -- **built** in 0.31.0

**Why (Ed):** using the menus was a chore. They held 114 items, 57 of them in View, and Ed uses about
eight. So: remove items, do not rearrange them.

- **Menu bar:** File, Edit, Format, View, Help. Tools is gone: Read Aloud (with Start Reading), Export /
  Print, Privacy Mode and Settings are in File (Ed).
- **Settings** (`TypoZen_Settings.cs`) has what is set once, in five groups: General (Fast Start, Library
  folder); Saving and history; Window; PDF and Word; Dictionary and extensions. Reviewed and tidied in
  0.33.4: it all fits without scrolling on the laptop (no Close button; X, Esc or, since 0.33.5, a click anywhere else on TypoZen closes it), and it cannot
  be minimised, which would leave the main window locked with nothing to show why.
- **View** (`TypoZen_ViewMenu.cs`) is in groups: the Library, first because its icon is easy to miss (Ed, 0.33.0); the page (Mode, Layout, Zoom); its type (Theme, Font,
  Text Size); its spacing (Line Spacing, Paragraph Spacing, Margins, Justified, Word Wrap); the window
  (Sidebar, ZenMode, Fullscreen, Focus Mode, Typewriter Scrolling); Reset View Settings.
  Submenus say what they are set to, and size, spacing and margins are minus and plus. The menu stays
  open while the look of the text is changed.
- **Status bar** names the voice beside a symbol of its own, a person speaking, not a second Read Aloud
  symbol. The theme and voice names still open their menus, and the zoom opens View > Zoom's (Ed, 0.33.0).

Tests: `menu-bar-app`, `view-menu-app`, `settings-app`.

**Tried and dropped:**
- A ☰ button in place of the menu bar, opening two cards (commands with a search box, and the look of
  the page), then the same as a small quick menu beside the bar. Once View did what the second card
  did, the quick menu was redundant (Ed). `archive/menu-redesign-mockup.html` shows that
  first design. The search over every command went with it.
- Bringing the status bar back when the pointer reaches the bottom edge in ZenMode: theme and voice
  are in the menus, so nothing needs it.

## Resume Read Aloud when a book is reopened (2026-12-03) — **noted, not built** (deferred from the first Library phase)

Today Read Aloud is purely manual: it does not keep playing and it is not part of any saved
state (only the voice and speed are remembered). Wanted later: remember, per book, whether
Read Aloud was playing when you left it, and on reopening continue reading aloud from the
saved position. To settle when it is built: what counts as "left" (tab closed, app closed),
which ways of opening a book resume it (the Library's Play, Open Recent, File Explorer), and
that restoring tabs at startup must not start audio on its own. It follows Privacy Mode and
Clear Stored Data the way reading positions do.

## A proper autosave / crash recovery (2026-11-22) — **built** in 0.30.3

As built: `TypoZen_Recovery.cs` and `noteRecoveryCopy` in `07-stats-host.js`, on by default with
no setting, to the rule below. Every ordinary exit deletes the copies; Privacy Mode keeps none.
If the window closes before it could ask about unsaved text (a second click on X past a hung
editor, Windows shutting down), they are kept, as after a crash. `tests/crash-recovery-app.mjs`,
`tests/window-browser.mjs`. The original note follows.

"Remember unsaved documents between sessions" (a menu item beside Privacy Mode, off by default) stores unsaved
tab text only when the session is written -- on opening, switching, moving or closing a tab,
and on exit -- never while typing. Working in one tab, a crash loses everything typed since
the file was opened (measured: `tests/session-restore-app.mjs`). Exit always asks Save / Don't
save, and Don't save discards, so on a normal exit it keeps nothing either.

When this is built, the rule (Ed): **unsaved work goes to a recovery copy, never over the
file.** Ed adds temporary notes he does not mean to keep (a video call) and reverts most of
the time; Word's autosave on by default writes those into the file, and a crash leaves the
file damaged. So: write the recovery copy a couple of seconds after typing stops, off the UI
thread; after a crash, reopen it as an unsaved document over the untouched original; Don't
save on exit deletes it. Not wanted: "hot exit" (closing without the Save / Don't save prompt
and restoring the edits next time) -- Ed discards changes about 75% of the time.

## Indented code fences show as plain lines in Preview (2026-11-22) — **built** in 0.22.3

As built: a fence may be indented up to three spaces wherever Preview finds one (the block
split, the renderer, the paste split, the height estimate). The code lines are drawn and
saved as written, indent included, so the round trip is exact by construction; the
serializer already kept the fence lines. An opening fence may not have a backtick after it
(Markdown's rule), so "```` ```css ```` and" stays inline code. `tests/source-browser.mjs`;
real-files-roundtrip passes on every real file. The original report follows.

Preview only takes a fence that starts in column 0 (`splitMarkdownToBlockRaws`, 05-model.js).
Markdown and Source allow up to three spaces, so a code block inside a list item
(`- step` then `  ```js`) shows in Preview as one paragraph per code line, and a closing
fence indented by one to three spaces (`   ```) is missed, so the code block runs on into
the text after it. Source shows both correctly. **Display only:** the file's text is kept
exactly (real-files-roundtrip passes on every real file, including one with this shape).
Formatting such a line differs between the two modes: Heading on the line in Preview makes
it a heading; Source, which knows it is code, leaves it alone.

Accepting the indent in the split alone (`/^ {0,3}(`{3,})/`) was tried and reverted the same
day: the renderer, serializer and round-trip all assume column 0 (05-model.js around 490 and
2365), so the block drew as one inline-code paragraph and real-files-roundtrip failed on six
files. A fix has to change the code-block path end to end and keep the fence's indent on
save; it touches Tier 1 (no data loss), so it waits for Ed.

## Re-opening a file that is open with unsaved edits (2026-11-22) — **built** in 0.22.1

Opening a file that is already open in a tab with unsaved edits (File > Open, Recent, a
double-click in Explorer) asked *Reload from disk / Keep edits / Cancel* even when the file
on disk had not changed since it was loaded. Ed: just switch. It now asks only when the disk
copy changed since load or the last save (the tab's disk fingerprint); otherwise it switches
to the tab, as Keep edits does. `LoadFileFromPath`, "Dirty tab + disk differs";
`tests/reopen-open-tab-app.mjs`.

## AI Script Director / Gemini Smart Cast for complex literary dialogue (2026-10-11) — **built** (first released in 0.16.25)

**As built, it differs from the proposal below.** The README section "Smart Cast & Voice
Repertory Ensemble" describes what users get; `GeminiDirector.cs` is the code.

| Proposal | As built |
|---|---|
| `HttpClient` over TLS 1.3, in `TypoZen_App.cs` | `HttpWebRequest` with TLS 1.2 enabled, in `GeminiDirector.cs`; the key goes in the `x-goog-api-key` header only |
| The whole novel, or a chapter, in one request | Two phases: the cast from the title and 12 sampled excerpts, then up to 200 dialogue paragraphs of the loaded chapter or document, 40 per request (preserving partial progress if a later batch fails). An optional **Auto-script new chapters in the background with Gemini** checkbox (off by default) scripts unscripted chapters in the background during reading and when the next chapter is imminent |
| Schema-enforced JSON | JSON response mode (`responseMimeType`); the schema is in the prompt, not enforced |
| A script cached next to the book | Saved with the book's cast under the profile folder (`extensions\QwenTTS\cast\<BookHash>.json`) |
| The script annotates every quote | It covers the paragraphs sent (with both exact and punctuation-normalized quote matching). A quote matched to its paragraph overrides the page's speaker rules; the same words elsewhere in the book give way to a speaking word that names someone (`"What?" said Paul.`). README, "Who reads a line of dialogue" |

Smart Cast can be stopped while it runs (the button reads **Stop Smart Cast**), and both on-demand and background Smart Cast are off while Privacy Mode is on.

The proposal as agreed follows.

In complex literary fiction (such as *Dune*, *A Song of Ice and Fire*, classic Russian literature), character dialogue attribution using pure regex/heuristic rules hits an unavoidable ceiling. Characters are continually referred to by shifting aliases, epithets, and relational descriptions (*"Paul's mother"*, *"the Duke's concubine"*, *"the Bene Gesserit lady"*, *"the boy"*, *"the old woman"*), and multi-turn banter often carries no speech tags. While TypoZen's conservative narrator fallback prevents jarring misattribution, users who take time to assign custom cast voices miss having those voices utilized across the novel.

**Proposed Solution:**
An optional **"AI Script Director"** pre-pass integrated into Narrator Manager, powered by Google Gemini (`gemini-3.8-flash` default) via a user-supplied API key.

- **Pipeline & Security:**
  - The C# host (`GeminiDirector.cs`) communicates directly over HTTPS with Google's REST API endpoint (`https://generativelanguage.googleapis.com/v1beta/models/...`). No middleman server.
  - The API key is stored securely in the user's Windows profile via the Windows Data Protection API (`ProtectedData.Protect`).
- **Context Window Advantage:**
  - Gemini's token context window allows full chapters (up to 200 dialogue paragraphs per pass) to be analyzed in batches.
- **Output & Integration:**
  - Gemini returns structured JSON mapping:
    1. **Character Entity & Alias Map:** Discovers all characters and resolves aliases (*Jessica* ➔ *Lady Jessica*, *Paul's mother*, *the Duke's concubine*).
    2. **Vocal Profiles:** Extracts gender, age, and timbre to auto-suggest best-fit voices from installed engines.
    3. **Dialogue Script Index:** Annotates dialogue quotes with the resolved speaker ID and delivery cue.
  - The script is cached locally in the book's cast file; subsequent playback is **100% offline** with zero extra VRAM required during TTS audio generation.

## Voice capture and the host-pin list (2026-10-11) — **done** (verified and closed)

Audit of the tree at 0.16.10 (shipped in 0.16.14+, including 16-bit 44.1 kHz microphone capture, Privacy Mode recording isolation, Clear Stored Data cleanup, WebView2 virtual-host pins, Whisper CPU transcription via `whisper-cli.exe`, and the 20.05s clone-take tolerance). Book export to Markdown is permanently out of scope (books are read-only in Reader).

| Item | What was wrong | Plan | Status |
|---|---|---|---|
| Microphone capture | `NarratorDialog` opened the wave device and set only the channel count. Windows then records 8-bit, 11 kHz. | Record 16-bit, 44.1 kHz, mono, and leave the file alone unless it really is 16-bit PCM. | **Done & verified.** |
| Where recordings go | Files land in `TypoZen_Cache_Portable\recordings`. Privacy Mode still wrote them there, and Clear Stored Data's narration box did not remove them. | While Privacy Mode is on, write new recordings under the private temp folder. Add the cache folder to the narration clear. | **Done & verified.** |
| Virtual-host pins | `BuildWebView2Options` pinned the book and load hosts and not `localnarration`, `localnarrationp`, `localbreeze`, `localbreezep`, or `localextensions`. | Add those five, taken from the same constants the mapping uses. | **Done & verified.** |
| Merriweather in the README | The README stated outdated font sizes. | Say the size that is on disk (`662 KB` and `667 KB`). | **Done & verified.** |

## 0. File associations (added 2026-09-28) — **done**, see Done

Capture both custom and hardcoded file extensions (e.g. `.md`, `.txt`, `.epub`, `.pdf`) for
proper file type handling and integration. *(Moved here from a Backlog section that had been
added to the README.)*

## 1. View settings per document type — **built** (0.9.9–0.9.29, 2026-09-28/29)

Built on branch `feature/per-type-view-settings`, merged to `master` on 2026-09-29. As built,
it goes further than the plan below: text size, Word Wrap and columns are per type as
well, ePub defaults to two columns, and Code's default theme is **Tokyo Night** (Ed,
2026-09-29: intentional; it replaces Monokai in the table below). The plan as agreed follows.

**Decided (Ed, 2026-09-28):** change nothing in the UI and add no menu items. The existing theme and View settings are saved **per document type** instead of once globally. They stay the user's to set; a change is saved to the type of the document on screen and persists.

### Customizable View Defaults
The following view settings are saved per document type and can be customized by the user:

| Type | Files | Theme | Line | Paragraph | Margins | Justified | Font Size | Word Wrap | Columns |
|---|---|---|---|---|---|---|---|---|---|
| **Code** | the code table in `js/modules/08-code.js` (HTML in Source, XML, XAML, CSS, JSON, JS/TS, C#, …) plus `.log` and `.csv` | Tokyo Night | Tight | n/a (since 0.33.5) | Narrow | off | Normal | off | n/a |
| **Documents** | `.md`, `.txt`, untitled | Gruvbox | Normal | Normal | Narrow | off | Normal | on | n/a |
| **ePub** | `.epub` | Rosé Pine Dawn | Relaxed | Normal (Loose until 0.33.5) | Regular | on (since 0.33.4) | Large | n/a | Inherits from ePub TypePrefs |
| **PDF** | `.pdf` | Catppuccin Latte | — | — | — | — | — | — | n/a |

These are the out-of-box defaults. PDF takes the theme only: PDF.js lays the page out itself.
Images, video and rendered HTML pages have no text layout of TypoZen's and are not a type.

### Hardcoded Interactions (Not customizable by user)
The following behaviors are hardcoded per media type for *newly opened* files and cannot be configured globally as defaults. While some can be toggled per-tab (and saved to the session), their initial state on open is fixed:

| Type | Default Mode | Default Layout | Default Columns | User can change Mode per-tab? | User can change Layout per-tab? | User can change Columns per-tab? |
|---|---|---|---|---|---|---|
| **Code** | Source | Scroll | 1-Col | Yes (to Preview/Reader) | No (Source is strictly Scroll) | No (Source is strictly 1-Col) |
| **Documents** | Preview | Scroll | 1-Col | Yes | Yes (in Preview/Reader) | Yes (in Preview/Reader) |
| **ePub** | Reader | Pagination | Inherits from ePub TypePrefs | No (forced by engine) | Yes (can toggle Scroll/Pagination) | Yes |
| **PDF** | PDF View | Scroll | 1-Col | No (forced by engine) | Yes (can toggle Scroll/Pagination) | Yes |

**How (sketch):**
- The host already owns all of these (theme, `_lineSpacing`, `_paraSpacing`, margin,
  justified, `_fontSize`, `_wordWrap`) and every tab switch and open goes through `ShowTab`, which knows the kind. Store one set per type in `settings.json`; apply the
  tab's type set before its text loads, with the View menu ticks following; on a change,
  write it to the current type.
- **Upgrade:** an existing install's current global values become **Documents**; Code, ePub
  and PDF start from the defaults above. A fresh install gets the defaults for all four.
- Focus and Typewriter stay global (not decided otherwise). (Reveal was removed in 0.21.30.)

**Risks and tests:**
- The tab-switch path — it produced two defects on 2026-09-27. New real-app suite (hidden
  desktop): open `.md`, `.epub`, `.css`, `.pdf`; each shows its own theme and spacing; change
  one, switch away and back, restart — the change sticks to its type only.
- Books repaginate the first time they open in the new layout: `place-browser` covers
  staying on the same paragraph.
- Source/Preview alignment within a type: `place-browser`.

Estimate: ~200–300 lines, nearly all host C#; one focused session.

## 2. Performance decisions (closed)

**Performance priorities (Ed, 2026-10-07):** **cold starts** are the main use case and come
first, then performance inside the app (opening, reading, typing, scrolling). **Warm starts
are dropped** -- not worth making faster (changed since: Fast Start, 0.32.0, above). (The idea parked for them -- persisting each
book's text-size factor -- only ever helped a reopen, and since the chapter-pages branch would
skip one style read per book.)

**Cold start, measured 2026-10-07** (process-cold, disk cache warm, perf.log; median runs):
a document is on screen ~2.1 s after launch, the Xeelee omnibus ~3.6 s (4.7 s on a book's
first open). Before Main ~50 ms; WebView2 browser start ~840 ms + controller ~420 ms + page
~250 ms; window/XAML and the themes menu run alongside and are not on the critical path.
Book open (Xeelee, ~780 ms blocking): first chapter range laid out ~336 ms, the book split
into 45,486 blocks ~253 ms, text-size/position/styles ~210 ms. Not yet measured: a true
disk-cold start after a reboot (needs one launch with TYPOZEN_PERF set, then perf.log).

Options recorded, **no action (Ed, 2026-10-07):**
- **Keep each book's split blocks between launches -- built, measured, REJECTED and reverted
  (Ed, 2026-10-07).** The page posted its split to the host after a book's first open; later
  opens and tab switches were served the split instead of the chapters. Measured on Xeelee,
  same build, A/B: reopen in a fresh app ~920 -> ~685 ms, switch back to its tab ~1,210 ->
  ~1,065 ms. **The cost lands on the first open, which matters most:** saving the split froze
  the page for ~180 ms (JSON.stringify of 10 MB ~86 ms + postMsg ~94 ms) ~2.5 s after the
  book appeared -- the user can do nothing during it. Any optimisation that makes the first
  open worse, even after the book is shown, is not acceptable. Do not rebuild this unless
  the split can be saved with no measurable pause on the page (e.g. built by the host
  itself) -- and measure the first open's long tasks before calling it a gain. It also
  doubled the book cache on disk (~10 MB more for Xeelee).
- **Lay out only the chapter being opened** (part of the ~336 ms). Faster to the first page,
  but more total work: the rest of the range is laid out later, while reading (a stutter, or
  a page turn waiting on it), and page counts ("Page 6 of 33") depend on whole chapters being
  laid out -- estimates or a second layout meanwhile. Pagination has had the most bugs. Not
  recommended.
- **WebView2 start-up -- investigated, no gain.** --no-proxy-server, Edge's extra services
  off (SmartScreen, translate, autofill, optimization hints, media router, collections), both
  together, and a full-size real profile vs an empty one: all within run-to-run noise once
  run order was controlled (an apparent 150 ms first came from warm-up order). The ~1.3 s is
  Edge's own start. Nothing added.
- **Second layout of the first chapter on book open -- tried, no gain, reverted.** Skipping
  the ResizeObserver's echo relayout removed the call, but the first layout grew by the same
  amount: the browser does that layout before painting either way.

## Done (recorded so it is not re-raised)

- **Dropped (Ed, 2026-12-23), do not raise again:** the dictionary read at launch (21 MB in the
  background, never measured to delay anything) and everything else left over in
  `health-review-2026-10-06.md`.
- **PDF memory: done** (installed 2026-11-18; confirmed closed by Ed, 2026-12-23). The PDF renderer is reset after five opens, so memory does not keep growing.
  On 0.20.13 each round trip to the 536-page scanned Dune Encyclopedia adds about 37 MB to the
  renderer (405 → 759 MB total over eight). That file was not on this machine for the later
  probes. A 12-page generated image PDF, kept in one renderer, adds about 60–80 MB of
  GPU-process private bytes per round trip with about ten pages drawn, and closing the
  document in script does not return them. The holder is the PDF renderer: disposing that
  WebView, while the editor WebView stays up, drops the renderer and stops the next open
  stacking on it. The project tree does that after five opens (`PdfRendererRefreshOpens`).
  Measured on that 12-page file: GPU private 192, 227, 255, 270, 269 MB, then 258 MB after
  the renderer exited, and the sixth open painted in 537 ms at 251 MB. A continuous scroll
  of one long PDF is not capped. Installed 2026-11-18 as 0.20.23. Published in 0.20.24.
  Detail: `pdf-memory.md`. History: `known-issues.md`, "Memory still grew after the worker
  was shared".

- **0.14.12 (2026-10-06, released):** from the 2026-10-06 health review
  (`docs/health-review-2026-10-06.md`) and Ed's
  testing: Replace All corrupting text after `İ` and its quadratic splice; the table
  toolbar, dead since 0.13.15 (`anchor` undeclared); Highlight selection also bookmarking
  the paragraph at the top of the view; PDF read aloud reading the footer first, then
  skipping running headers and footers entirely (chapter headings still read); saving
  turning form feed / backspace into `f` / `b`; outline and status line re-reading the
  document on caret moves and scrolls; a Content-Security-Policy on the editor page.
  **Dropped:** the per-keystroke model rebuild in Source -- single-digit milliseconds at
  1 MB, not worth the risk (Ed).
- **After 0.14.12 (2026-10-06, local):** a missing picture requested once instead of three
  times (host answers `image_missing:`); closing the find bar releases focus at once.
  Flaky tests fixed: `pdf-ocr-app` (that focus), `book-position-app` (sampled a frame with
  nothing mounted yet, range -1, as "the front of the book"), and `packaged-smoke-app`'s
  seek check (compared text that does not change in a one-chunk book). The 0.14.12 Store
  package passed `packaged-smoke-app` 8/8 via `tools/Test-Packaged.ps1`.
- **Save All Images in PDF, fast method** (raised 2026-09-28, closed 2026-10-06). Tried on 17
  of pdf.js's image-encoding test PDFs (JPEG 2000, JBIG2, CCITT, CMYK and progressive JPEG,
  indexed, CalGray, 1-bit, soft masks). PdfPig handles most itself; JBIG2, progressive JPEG,
  soft-masked and some Flate pictures go to the viewer, as designed, and the time is the
  same either way at these sizes. Found and fixed instead: pictures the two readers size
  differently (a soft mask larger than its picture; a form-drawn picture) were handed to the
  viewer and **silently not saved** -- the viewer matched by size only. It now makes up the
  shortfall from the page's other pictures (`pdf-smask-size.pdf`, `pdf-pictures-direct-app`).
  All 17 now save every picture.

- **0.12.1 (2026-10-01, local baseline -- not released):** scrubber marks: chapter starts as hairlines and, in an omnibus, novel starts as taller marks; in paginated documents, section and subsection headings.
- **0.12.0 (2026-10-01, Ed's redesign, local baseline -- not released):** book page numbers
  by chapter ("Chapter 2 of 38 • Page 2 of 15", the book's name first in an omnibus), sections
  classified from structure and the book's own numbering, the scrubber by position in the
  text, the status bar per document type with the right-hand page rule, tab type symbols,
  the narrator marked and left-aligned, the book text size held per book, and the first page
  turn after opening no longer lost. Entries for each are under the chapter-pages branch
  below.

- **After 0.11.0, from Ed's testing (0.11.1-0.11.3, 2026-09-30):**
  - Source/Preview on a PDF closed the PDF behind an empty "Unsaved" document: PDFs moved
    into the main page and the native-tab lock no longer caught them. Locked now, and the
    click and the page's own mode commands are ignored on a PDF.
  - Tab on a clicked picture deleted it (typed over the selection), and so did a letter,
    Space or a paste. 0.11.4 put the typing after the picture instead -- on the picture's
    own Markdown line, easy to miss, with the tab marked Unsaved for no visible change (Ed).
    0.11.6: with a picture selected, typing, Space, Tab and paste do nothing; Delete,
    Backspace and Cut remove it; Enter adds a line after it (selectionHoldsPicture).
  - Preview lost spaces: Enter just before a space dropped it, a typed double space saved
    as one, and a single-line cut left its HTML unmarked so a pasted "quick " came back
    "quick". Spaces were then drawn as no-break spaces and swapped back (gone since 0.41.3:
    a space on the page is a space), and a one-line cut writes the clipboard as Copy does.
  - PDF in Pages mode: the page scrubber now works there, and the scroll bar that did
    nothing is hidden while the page is fitted (0.11.3). The corner page indicator numbers
    the PDF's own pages (it showed the hidden document's "1 | 2 / 2") and opens Go to Page;
    the status-bar click added in 0.11.3 was taken out again as redundant (Ed). A fitted
    spread was ~14 px taller than the view -- PDF.js's page frame is a 9 px border its
    page-fit does not budget for -- so one route to a page showed the frame and another
    cut it off; Pages mode now draws the page without the frame, and nothing scrolls
    (checked at 640-820 px high, 100/125/156% scaling). 0.11.5.
  - Undo (0.11.7): the caret went to the start of the line after any Ctrl+Z, so the next
    letter landed at column 0; it now returns to the end of what changed, as in Notepad.
    In Source, Ctrl+Z switched the view back to Preview (the mode the state was recorded
    in) and left focus on nothing, so typing went nowhere; undo now changes only the text.
    Ctrl+B on a selected picture wrapped its Markdown in ** for no visible change (and an
    Unsaved tab); inline formatting now does nothing on a picture alone.
  - Undo (0.11.8): a Tab or Space on an empty line, or at the end of a line, marked the
    tab Unsaved and Ctrl+Z did nothing (Ed). Undo history compared snapshots with spaces
    and tabs stripped from line ends, so the edit never counted as a change. The
    comparison now ignores only line-ending style and trailing newlines. The 0.11.7 check
    typed its tab mid-line, where the strip did not reach.
  - Store description (2026-09-30): the privacy paragraph no longer claims "zero network
    requests" (untrue once an extension is installed); Ed updated Partner Center.
  - 1-Col / 2-Col (0.11.9): switching moved the whole window, because each layout stored
    and centred its own position (Ed: "too jarring"). Both now share the top-left corner
    the user last put the window at, each keeping its own size, so a switch only widens or
    narrows the window to the right; the default 1-Col window starts where the centred
    2-Col one does. A layout that would run off the screen shifts in only as far as it
    must, and switching back returns to the user's corner. Measured on the real window.
  - Tab switch (0.11.11; Ed saw it change "one at a time"): switching to a book showed it in
    the previous tab's look, then changed font, margins, spacing, background and size one
    command at a time -- 4.6 s, six visible states, the book paginated about five times. The
    look settings had been added one by one and were sent after the document was on screen.
    Now one view profile travels with the document and is applied as it is laid out: the
    book appears once, final, at 0.56 s. Found on the way: opening a book from a Markdown
    tab and switching back showed an empty page whose model still held the book (and
    reported the book's HTML as the file's text); Ctrl+Tab from the editor waited out a
    400 ms script timeout and lost the reading position; the theme selector's own handler
    re-sent the theme; margins were saved by a round trip that could file them under the
    wrong type; font-size changes read the reader's place after re-breaking the lines.
    Guarded by tab-switch-look-app (8 of its first 9 checks failed on 0.11.10).
  - Book open (0.11.13; 0.11.12 withdrawn): spike metric Xeelee omnibus, cold start, page
    ready -- ~1.89 s -> ~1.1-1.2 s. The book's whole text (saved baseline, word count) was one
    0.7 s block in the load; it is now built in idle slices with the word count counted as it
    goes. Cold on the other five books unchanged within run-to-run spread (Alice checked
    three times after one outlier run). 0.11.12's per-book text-size factor, a narrowed
    tz-instant selector and resizing the window before a book is laid out were all tried and
    dropped: each made some cold open slower (Ed: no cold start may be slower than before).
  - Book open, one-column tab -> two-column book (0.11.15): the book was laid out in the
    one-column window and again when the window widened. The host now sends how much the
    window will change (the saved two-column rect minus the window, in WPF units, plus its
    DPI scale); the page holds the document area at that size while it lays the book out,
    then lets go when the window catches up -- one layout, at exactly the final width
    (959.04 = 959.04 measured). First try divided by the zoom only and was 25% out at 125%
    scaling. Cold, 0.11.14 -> 0.11.15, ready: Alice 1287 -> 1040, P&P 1045 -> 865, Dune
    1050 -> 960, Nemesis 1006 -> 891, Matter 874 -> 639 ms; Xeelee neutral within its spread.
    Warm reopens and Ctrl+Tab on 0.11.15 checked by Ed: fine. Released: GitHub v0.11.15, Store
    Submission 9 in certification (2026-09-30).
  - Pages after ZenMode (0.11.16; Ed): turning ZenMode on in the middle of the Xeelee
    omnibus left the page numbers wrong ("1 | 2 / ~5458" over mid-book text) and the start
    unreachable until a tab switch. A window resize retired the page map with
    PageChunks.invalidate(), which also forgot the range still on screen; navigation then
    worked from "nothing mounted" and the total fell to the seed estimate. Resizes (and the
    settle after a mode change) now use invalidateCounts(), which keeps the mounted range and
    what the book has taught the estimate. Guarded by page-book-app (fails 2/5 on 0.11.15).
  - Page numbers (0.11.16, **reverted in 0.11.17**): a range's page count was estimated from
    its markup length plus 200 per paragraph instead of its paragraph count. Chosen on one
    book at one window size, averaged over the book rather than judged at the start where it
    is first seen; at Ed's window it was no better.
  - Book text size held still (chapter-pages branch; Ed: the same Dune contents page at two
    sizes). The correction divided every em/% font-size in the book's CSS and re-measured on
    every mount; nested sizes compound, so no divisor fit and it never settled (Dune 1.13 ->
    1.42 -> 1.60 in its first second, 1.80 mid-book, 2.03 on return), and each correction
    re-laid out a page already on screen. Now each paragraph box takes an em factor per book
    (per novel in an omnibus) -- linear, so publisher proportions are exact -- measured once
    from chapter text before layout and held. It also targets the reader's chosen size, not
    the theme's --fs: Matter's body had been 16px beside Dune's 18px. Body measured at 18px at
    2/50/90% of Dune, Matter, Xeelee and Alice, identical on return.
  - First PageDown after opening (same branch): a page turn now cancels any programmatic jump
    still settling (open, resume, column switch). The leftover open-anchor jump landed in the
    same frame as the turn and took it back.
  - Scrubber to the end (0.11.19; Ed): dragging to the end of the Gutenberg Alice
    (alices-adventures-in-wonderland3.epub) stopped at 162 / 180 every time; PageDown still
    reached the end. The drag went to the page holding the last block, and that book's last
    block is the whole licence, 11 pages long. It now lands on the last character of that
    block. Guarded by page-book-app (a real mouse drag; fails on 0.11.18). Other callers
    that jump to a block (outline, search, resume, speech) want its start and are unchanged.
  - Page numbers (0.11.18; Ed's design): on the Xeelee omnibus the last page read 6186, 6600,
    8262 and 8188 on different visits at one window size. Every range not laid out was
    re-estimated each time a new one was, so the whole book's numbers moved together. Books
    now take words per page from the first range laid out and hold it until the layout
    changes (ZenMode, font, window); unvisited ranges are their words / that rate. A/B on
    Xeelee, 2-Col, 1700x1037: total spread while moving 228 -> 7 pages, error at open 5.3% ->
    2.3%, page-number error mean 67 -> 38. Ed at his layout: "2 / ~5974" at open, "5976 /
    ~5976" at the end. Counting every range for exact numbers was measured (57 ranges, ~9 s
    of work, 122-213 ms blocks, +190 MB, again after every layout change) and declined.
  - Ctrl+Tab (0.11.14; Ed): fast Ctrl+Tab just after launch created a duplicate tab of a
    book or PDF, and Ctrl+Tab then stalled on it until the copy was closed. The duplicate
    was never reproduced by page-sent Ctrl+Tab (restored session, 40 ms presses); three holes
    that could produce it are closed: a switch's deferred open now loads exactly the tab it
    was for, only while that tab is still active, and never creates a tab; switches and
    opens mark themselves in progress BEFORE their blocking page pulls, whose nested message
    loop could run a queued Ctrl+Tab in the middle of them; an open re-checks for a tab with
    its path just before it would create one. Ed's retry with real keys: no duplicate.
- **Not a report:** a "~5 s jank opening a medium document" was listed here from a perf log
  read during the 2026-09-29 audit -- inferred by the assistant, never seen by Ed, and not
  reproducible on 0.11.0 (one 130 ms frame on a 106 KB file). Closed.

- **0.11.0 audit and real-app pass** (2026-09-30). All 67
  real-app suites were run; 6 failed at first, each checked against 0.10.12 and the Store's
  0.10.10 to tell regressions from drift:
  - **Print / Export PDF prints long documents whole** instead of refusing (novels, large
    Markdown) -- a whole copy built from the model, beside the live editor (known-issues.md).
  - **Book pictures with `srcset` were broken on scaled displays**: the 2x candidate
    resolved against the app, not the book (every Standard Ebooks picture at 156%).
  - **PDF: 2 Columns lost the page** (PDF.js 6.3 jumps to page 1 when spreads are switched
    on while scrolling at page width), surfaced by 0.10.12's new default window sizes.
  - **Opening a large document straight into 2-Col** built and painted the whole document
    before narrowing to one range (24 long frames, 1.3 s at 3,000 lines); it now mounts the
    one range (1 frame, 77 ms).
  - **Epub cover SVGs** get their natural size from the viewBox, so a clamped cover keeps
    its shape in scrolling layouts.
  - Test drift fixed, not app bugs: `big-file` (fixture shrank below a fixed 2,000,000; the
    host keeps a file's trailing newlines and restores them on save, by design),
    `epub-open` theme size (set `--fs` by hand, bypassing applySpacing), `core-smoke` (the
    smallest book now fits one range, so mounted text never changed; it now reads the text
    in view), `read-aloud` (pinned to a prose book; Alice's one-word first block ended the
    capture early), `epub-open` cover (measured the box, not the picture, which is
    letterboxed, never stretched).

- **Tab and the everyday keys** (0.10.17-0.10.18, 2026-09-30). Tab had never worked in
  ordinary text: Preview swallowed it outside lists, Source had no binding and lost focus,
  and a typed tab was saved as a space. It now types a tab in both views (Shift+Tab removes
  one; several Source lines indent together). Backspace/Delete over a blank line left the
  caret at the wrong end, so the next press deleted a letter. `keyboard-editing-browser`
  now presses every everyday key in Preview, Source, a large document and 2-Col (68 checks);
  `typing-browser` covers Tab. Known: Enter just before a space drops that space in
  Preview, which cannot show a line's leading space; Source keeps it.
- **Tabs wrap; Insert overwrites** (0.10.19, 2026-09-30). A run of typed tabs sat in
  Chromium's `white-space:pre` span, which cannot wrap: past the right edge more Tabs
  changed nothing on screen and the next word broke mid-word with its first letter hidden
  ("croll marker row 107"; the text itself was intact). Tabs now wrap like any whitespace.
  Insert toggles overwrite in Preview and Source, as in Notepad, with a block caret; it
  never overwrites the end of a line.

- **Edits keep the view steady** (0.10.14-0.10.16, 2026-09-29/30). Edits that reload the
  document -- undo/redo; bold, italic, strikethrough, code, heading, quote and list across
  several lines; Tab/Shift+Tab on list items; a delete, cut or paste across lines -- pinned
  the edited line 48 px from the top (Tab: the top of a large document). An edit on screen
  now stays exactly where it was; one off screen is brought into view. In 2-Col only the
  range holding the edit is laid out again (it was the whole document, ~5 s), and the page
  numbers stay right (they read 1-2 of ~36 for pages 3-4 after Ctrl+Y).
  `place-browser` covers it -- but it calls the indent function, not the Tab key.
- **2-Col Enter and startup** (0.10.13, from the 2026-09-29 audit). Enter no longer rebuilds
  the outline on the keypress (deferred 250 ms); the compromise NLP library and the Kokoro
  voice preload load when the app is idle after startup instead of before the first paint.
- **Store screenshots** -- Ed's new screenshots and their captions
  went live with Submission 8 (0.10.10, 2026-09-29). `docs/store-listing.md` synced with
  the live text on 2026-09-30.

- **Store product name** "TypoZen: ePub & PDF Reader, Markdown Editor" -- live with
  Submission 8 (0.10.10, 2026-09-29).

- **Visible-window UI suites** — all seven run on 2026-09-29 (0.9.29 + spelling/2-Col
  fixes): 110 checks, none failed.

- **Spelling speed on long paragraphs** (2026-09-29). Measured first: the checker costs
  ~4-5 ms a character in any shape (3,000 characters 12 s whole, 11.4 s in pieces), so
  splitting paragraphs would not have helped. The page now sends each word once (per word,
  cached, `spellTokens` in `02-layout.js`): 3,000 characters' unique words took 3.5 s, and a
  word already seen costs nothing. Requests are ~1,500 characters so a dropped one is short.
  Known difference: a word is checked without its sentence, and "The"/"the" are asked
  separately.
- **Spell-check queue** — checks run at Background priority on the spelling thread, so
  suggestions go first; requests for pages scrolled away are dropped (`spell_drop:`).
- **`perf.log` under Privacy Mode** — PerfMark returns when `DebugLogSuppressed`.
- **Source/Preview switch in large documents** lands exactly (`place-browser`,
  line 1500).
- **Preview keeps code files' indentation** (`body.tz-code-doc`, pre-wrap).
- **`docs/store-listing.md`** synced with the live 0.9.6 listing.
- **IME (CJK) in Source and Preview** — `typing-browser` commits a composed word once.
- **Tab dragging** auto-scrolls the strip past its edge (confirmed by Ed, 2026-09-29).
- **`big-file-app` deadline clean-up** ends the apps it launched by PID
  (`harness-kill-app`).
- **Release notes:** 0.9.4's notes folded into 0.9.6; 0.9.4 removed.
- **File associations** (section 0): "Open with" and types for all code extensions and
  `.pdf`, in the installer and the MSIX.

- **2-Col position after a theme change** (found 2026-09-29, `place-browser` 2 of 14
  on 0.9.29). Not the dynamic gap itself: it moved the page breaks and exposed two anchor
  bugs in `applySpacing`. A second change in a row re-read the page the first had landed on,
  whose top can be an earlier paragraph's tail, so each change walked back a page; and a
  blank-line block opening a page made `firstVisibleTextPosition` give up and fall back to
  the next paragraph. Fixed in `03-shell.js` / `02-layout.js`; 14 of 14.

- **`docs/audit_report.md`** — its findings are all fixed (Ed, 2026-09-28).
- **Typewriter and Focus modes** are deliberate features and stay. Typewriter keeps the caret
  line centred and so blocks wheel scrolling by design (2026-09-28).
- **v0.9.5's GitHub release** was deleted (it carried the 2-Col freeze); tag and archived zip
  kept.
- **Store 0.9.6.0** submitted with the updated description and features (2026-09-28).






