# Backlog

Work agreed but not built, and open defects, newest decisions first. Product limits and fixed
defects live in `known-issues.md`; completed pre-`0.41.0` plans and releases are archived in
[`archive/backlog-completed-2026-12.md`](archive/backlog-completed-2026-12.md). This file is what is still to do.

Open: resuming Read Aloud, two checks on the main PC (Fast Start, below), one day deleting `ux-tour`, and the rare defects listed below. The rest is built or decided,
kept so it is not redone.

## Faults Ed has hit

One line for each, added when Ed reports it: date, version, what Ed was doing, what happened, the cause once known, and whether that cause has been seen before. This, not a count of what tests or agents
find, says how stable the app is, and whether editing in Preview needs its redesign (`design-editing.md`).

None yet: started 2026-12-30.

## Reviews -- code changes since v0.41.0, the last public release

No more than 5 small ones wait, and none is left at a public release.

**Reviewed:** everything up to `0.41.11` (all commits `v0.41.0..HEAD` reviewed; ready for `v0.42.0` with no unreviewed code changes — `0.41.11` reviewed by a fresh, unsteered read-only subagent using the same model family: 3 findings reported, 2 accepted + 1 partial [first-press test assertion accepted / Scroll-mode `rowsLeft` special-case rejected to avoid branching]; second look on fix lines reported nothing found; could not check runtime Chromium timings, `LoadContentInlineMaxChars`, `pointForOffset`, or a short row between two tall inline-image rows).

**`0.41.7` to `0.41.10` had no independent review before they were installed:** the agent that passed them was directing the work. Audits afterwards found nine faults and two slowdowns; all are fixed, the last in `0.41.11`.

**The build and release scripts and the test runner** (after `v0.42.0`; no app code): reviewed 2026-12-30, 4 findings fixed.

**The timer limit** (`one-path-selftest`, `run-gate`; no app code): independent review 2026-12-30 by a fresh read-only agent (Sonnet), 6 findings and a wording slip, all accepted and fixed; its second look found nothing wrong.

**The warning when test code grows, and about 1,500 lines of tests deleted** (`tests/`, `run-gate`; no app code): independent review 2026-12-30 by a fresh read-only agent, 3 small findings, 2 fixed and the app leftovers listed below; its second look found nothing. The 5,000-line limit (`TEST_LIMIT`), same day and reviewer: 2 small findings, both fixed.

**`0.43.0`** (the crash copy after a slow save, reading the text at once, half an emoji, page turns between the parts of a long document): reviewed 2026-12-31 by fresh read-only agents (Sonnet), in two parts. 3 findings, all fixed: the half emoji put right
where the text is put together and not only at a paste, page turns that stopped at some books' own `class="block"`, and lines put in after the empty last column in 2-Col. Not run by the reviewer; each was run afterwards.

**Waiting:** nothing.

**Next time those files change:** `js/typozen.js` (nothing loads it) and `window.__lastChunkUrl` in `09f-narrator.js` (nothing reads it) can be deleted.

**Found by the review of 2026-12-29 and left, small and rare** (its other five are fixed in 0.41.4): deleting from the line above into a cell that ends in a picture takes the picture (`cellPart`, 05c-tables.js); a ``` line pasted into a code block that was never
   closed can get a closing fence that is too short (`insertInCode`, 05b-keys.js); a book on a drive that is off says "Waiting for the drive" and then nothing (`PlayLibraryBook`).

## Antigravity's audit and 20-minute soak test (2026-12-31) -- three findings **fixed in 0.43.0**, the rest **open, small**

Nine findings, each checked against the code and most of them run. The soak test: 48 runs, 10,544 operations, no text lost and no fault logged; two runs stopped, one of them the `****` case below.

Fixed: words typed and taken back during a slow save were missing from the crash copy; in Pages, the page after an edit skipped or repeated lines where one 400-line part meets the next; backticks inside a link's address or a picture's description drew a piece of code that was not there, and typing in it wrote it into the document. Found while fixing that: turning
back into the part that has the caret jumped to the caret's page. Not faults: the cost of `prefixHeight` (26 ms at 22,900 lines), and the place lost after a reload in Pages (it is kept).

- **A late message about the document before reaches a picture or video tab** (`book_position`, `stats`) — **fixed (0.43.1)**: one surface-ownership gate in `DispatchPageMessage(msg, fromPdf)` drops `DocumentMessages` when `ActiveTab().Kind == DocKind.Native` or `fromPdf != ActiveIsPdf()`, replacing the 4-prefix filter in `OnPageMessage` and the per-handler guard in `MsgMarksSet`.
- **A line of 20,000 characters of marks that never close** (`___a ` over and over) takes a quarter of a second to read; ordinary text of 164,000 characters takes 4 ms.
- **Ctrl+G or the scrubber within about a tenth of a second of an earlier jump** — **fixed (0.43.1)**: shared `goToUserPage` calls `cancelPendingGoto()` and `readerMoved(true)` for both `Ctrl+G` and the scrubber. (Key presses like `Shift` do not cancel pending jumps.)
- **Two flags that could stay on:** `_externalFindPending` if `findJumpTo` throws — **fixed (0.43.1)**, cleared right after `_externalFindGen++` before `findJumpTo`. Still open: the flag `markProgrammaticScroll` sets, which waits for two quiet frames with no limit (from reading; not reproduced).
- **Find, then text dropped elsewhere:** the text lands where it should, but the selection stays on the match found. `node tests/edit-fuzz.mjs pages 443722021`

## What the soak test of 2026-12-29 left (3 hours on 0.41.4) -- **open, small and rare** (Ed: not critical)

Fixed from it: Shift+Up beside a picture selected hundreds of lines, so Backspace deleted them; text put in by an input method over a selection, and what was typed next, was not kept; and **old text written over new in a long document in page view**: pages drawn ahead were taken as current when the number of lines was the same (seen as an undo a blank line short); and the caret moving lines up after Source and back on a slow PC: it was let go by a clock, now only by an event (`readerMoved`, another load). Replay one with
`FUZZ_SECONDS=170 node tests/edit-fuzz.mjs scroll 1693880298`.

- **Search counter can step back to an earlier match after you jump and change view** — minor (2026-12-30).
- **1-line Scroll-mode reading-place diff after `at once full screen` + `type` + tab switch** — minor (2026-12-30, `app-chaos-fuzz --random 800057`: `note` returned to line `51`, `kept()` had recorded `52` — `lineBeingRead()` vs `topLineOnScreen()`).
- **An input method's text can land one character along** when it replaces a selection over several lines (seed above, and scroll 1439803222).
- **Ctrl+B on a double-clicked word did nothing** (`edit-fuzz-mixed.mjs pages 3160977`) — **non-issue / not reproduced on `0.43.0`** (2026-12-31: manual check works, and replaying seed `3160977` passed 54 operations with 0 problems; logged on `0.41.4` before `0.41.9`'s `scanInlineMarkdown`).
- **Up and Down unified into one rule (`moveArrow`, `05b-keys.js`) — fixed in `0.41.8`:** replaced `arrowOffPicture`, `arrowOffPage`, `extendShiftPastBlankLine`, and `noteShiftStart`.
- **Not seen again:** a letter one place off after the last search match was edited away (pages 859133876); a mark one line off (scroll 1565505708; another, after an undo and redo, `edit-fuzz.mjs pages 962841986`, not replayed). Not replayed: the caret after a highlight (scroll 1332012291).
- **`****` after pasting `src/**` into bold, or Ctrl+B there:** the pasted asterisks are kept as they are, so this may be the test being too strict. The same after pasting `5 ** 2 and __init__` inside a bold word: `**init****ld text**` (2026-12-30, `edit-fuzz-mixed.mjs scroll 504`, on 0.42.1).

## The causes behind the 0.41 defects (Ed, 2026-12-29) -- **1 to 4 changed in the code**; what the hunt found is below

Each is a class of defect: fixed everywhere, the old way deleted, and refused by `one-path-selftest`. The nine cases are in
`postmortem-0.41.0-0.41.1-fuzz-defects-2026-12-29.md`; 0.41.1 fixed those cases, not the causes.

1. **The selection moved and the app's own record of it did not.** They were two calls. `selectRange` and `selectPoint` now do both.
2. **Something left for later ran after another document had come.** `laterHere` is the one way to say "later, if this document is still here".
   The 120 ms wait before a page could turn is gone: a caret the page put there itself is known as such.
3. **Two answers to "where is the reader?"** `lineBeingRead` is the answer. `topLineOnScreen` is only for what is said about the screen.
   Ticked on 2026-12-29 with the older copies still in place as its fallback; they went on 2026-12-30.
4. **Marks drawn only for the screen got into the text.** Bold that runs on over lines says so on the bold words, and no ** is added and taken off.
   Deleting one bold phrase on such a line took another word's mark in 0.41.1.

**The plan to a stable app (Ed, corrected 2026-12-30):** design first, then look for bugs in the code that stays (`testing-strategy.md`). Hunts are not banned, as this said until then: the two below
found symptoms in code that should have been redesigned, at too high a price. A redesign is brought to Ed first. The one proposed for editing
(`design-editing.md`) is still open: Claude scrapped it, not Ed. `design-one-text.md` (one message for the text between the page and the window) was measured on 2026-12-31 and is not worth building: today's way takes 40 ms for a million characters. Fixed from it on 2026-12-31, both reproduced first: a slow save deleted the crash copy of words typed while it was writing; and half an emoji in the text (pasted, dragged in, or Enter inside one) made the document impossible to save: it is now saved as �. Done in 0.43.1: `applyEditToRaw` (`05-blocks.js`) now logs a fault via `tzLogException` instead of `console.warn` when saving a line as shown; and `locateOffsetInBlock` (`05-blocks.js`) snaps off low UTF-16 surrogates so caret placement across `pointForOffset` / `pointInRow` / `setCaretAtOffset` cannot land inside an emoji.

## The two full hunts (2026-12-29) -- **faults fixed** in 0.41.2

Hunt 1 found 51 defects, hunt 2 about 54 (50 by seven agents reading, 4 by the random tests), nearly all old. Two agents then checked the fixes of hunt 2 and found
20 more points, some of them made by the fixes; those are fixed too, and that last batch was tested and not read again. **The faults listed were fixed. The groups below
are broad, so other faults of the same kind may still turn up.** The number found says little about how stable the app is.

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
- **Late `tzHoldTyping(true)` arriving after `busy:0` — fixed in `0.41.8`:** `tzHoldTyping(on, gen)` drops stale holds from prior documents and `documentArrived()` clears `_held`.
- Word print layout pauses; repaint near a big table; Word content shown as nothing (form fields, equations, SmartArt).


The random tests passed for 27 minutes. Seven agents reading the code reported 51 different defects, one of them not so, nearly all old ones. "Real" means tried out or
traced again in the code; the others are still to be tried. The aim was to fix each cause as a class; that
was not fully reached. When a fault of one of these classes turns up, its root cause analysis covers the whole class.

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

## The place lost in Source and back -- **fixed 2026-12-30** (0.41.6)

Two things kept the place, a line and a block, each with its own idea of when to change, and each step of a change of view asked the
half-drawn page again. Now there is one record, read once before the change (`architecture.md`, `lineBeingRead()`), and nothing to fall back on.
Checked by round trips through every view and layout on a slowed-down PC, and random use of the app.

## A code file that did not come up (2026-12-30) -- **seen once**

Random use, on battery at a third of the speed: up to five tab switches with half a second or less between them, in and out of full screen, and the code file was not
up 6 seconds later (`app-chaos-fuzz.mjs --random 663284`). Not seen in three replays or six other runs at full speed. The failure now says what the page was waiting for.

## Waits that go by the clock (2026-12-30) -- **fixed in `0.41.8`**

Both remaining clock guards are now event-driven: `_externalFindActiveUntil` is replaced by `_externalFindPending` (cleared on match, reader move, document leave, or final attempt), and `markProgrammaticScroll(ms)` / `getProgScrollUntil` is replaced by `_progScrolling` + `_progScrollSeq` settled by 2 quiet animation frames and `scrollend` (without any `Date.now()` window).

## Delete ux-tour one day (Ed, 2026-12-27) -- **not now**

`tools/measure/ux-tour.mjs` takes pictures of the main screens, to compare before and after a design change. It is not a test. Kept while the
look of the app is being worked on. When it goes, so does the code only it uses: the `debug_capture:` message (`TypoZen_PageMessages.cs`) and
`DebugCaptureWindowAsync` with `RenderToGdi` (`TypoZen_DebugCapture.cs`). `DebugMenu` in that file stays: `app-chaos-fuzz` uses it.

## Open checks from earlier releases

- **Fast Start (0.32.0):** check sign-in with it on, and memory, on the main PC.

## Resume Read Aloud when a book is reopened (2026-12-03) — **noted, not built** (deferred from the first Library phase)

Today Read Aloud is purely manual: it does not keep playing and it is not part of any saved
state (only the voice and speed are remembered). Wanted later: remember, per book, whether
Read Aloud was playing when you left it, and on reopening continue reading aloud from the
saved position. To settle when it is built: what counts as "left" (tab closed, app closed),
which ways of opening a book resume it (the Library's Play, Open Recent, File Explorer), and
that restoring tabs at startup must not start audio on its own. It follows Privacy Mode and
Clear Stored Data the way reading positions do.

