# Design: stable editing (draft, 2026-12-29)

**Status: step 3 and most of step 2 are built (2026-12-31); step 1 is open.** Built with today's readers of places, so nothing looks different. "Built", at the end, says
what came out different from this page. Claude scrapped the design on 2026-12-29 after Ed passed on Antigravity's review, and wrote here that Ed had rejected it; Ed had not.
The points against it are at the top of `proposal-root-cause-fixes.md`.

It was stream A (causes 1 to 3) of `proposal-root-cause-fixes.md`, in detail. Line counts are of 0.41.2.

## The promise

**Text you did not touch cannot change.** After any edit, everything outside the edited part is the same, character for character.

Everything below exists to make that true by design, so that it does not depend on somebody having thought of a case.

## What is wrong now

The same Markdown is worked out three times, by separate code with separate rules:

| Job | Code | How it works |
| --- | --- | --- |
| Draw a line | `parseInline`, 118 lines | Search and replace over the whole line, one kind of mark after another. The result is HTML, and which character came from where is lost |
| Save an edit | `blockDomToMarkdown`, 288 lines | Works the Markdown back out of the HTML on the screen |
| Find a place (bold, highlights, the cursor) | `plainRangeToRawOffsets`, 81 lines | Copies the rules of the first by hand, to say which character is which |

Three things follow, and they are most of the editing defects of both hunts:

- **Where two of them disagree, text is damaged.** `_italic_` against a letter lost its marks; bold landed on the wrong word after `________`.
- **An edit to one letter rewrites the whole line.** All of it comes back from the screen, so an odd form far from the cursor is at risk each time.
- **A place is counted in the letters on the screen.** Those cannot say which side of a `**` or of a picture it is on, so each edit has to guess.

Lines are also read one at a time, while bold can run over several. Code was added to detect that and to mend marks left alone.

The rest of the editor is sound and stays: every edit already goes through `applyEdit`, undo through `editStep`, keys through `EDIT_KEYS`.

## The design

Three parts, each needing the one before.

### 1. One reader

`readParagraph(lines)` takes the lines of a paragraph and gives back its **pieces**, in order. Every character of the Markdown is in exactly one piece.

| Piece | Example | On the screen |
| --- | --- | --- |
| Text | `words` | The same characters. Character 3 on the screen is character 3 written |
| Mark | `**`, `_`, `[`, `](address)`, `# `, `- ` | Nothing, or a bullet, a number, a box |
| Whole | a picture, `<br>` in a table cell, `\|` in a table cell | One thing. The cursor is before it or after it, never in it |

Each piece has the line it is on, where it starts and ends there, and which marks it is inside. An opening mark knows its closing one, and the other way round.

- **One simple rule makes places exact:** in a text piece, one character on the screen is one character written. Whatever does not fit that is a whole piece.
- **A paragraph is read as one**, so bold over several lines is ordinary. A paragraph ends where bold stops now: a blank line, a heading, a list item, a rule, a table or code.
- **Unknown is text.** What the reader does not recognise is shown as it is written, and saved as it is written.
- **The screen is drawn from the pieces**, and each piece of text on the page remembers the piece it came from.
- Tables and code go through the same reader: a cell is a small paragraph, and a line of code is one text piece.
- Read when it is drawn, and kept until its text changes, so a long document costs no more than what is on the screen.

### 2. A place is a place in the Markdown

`{ line, at }`: the line, and how many of its written characters are before it. The end of the word in `**bold**` is 6, and after the marks it is 8: two places, where today they are one.

`currentSelection()` gives two of these and `drawSelection()` takes two. A click or an arrow key is turned into one by asking the piece it landed on. There is
no other way to say where something is.

### 3. An edit changes the text between two places

`changeText(a, b, words)` is the one way to change part of a line. Cut, delete, join, paste, bold, Replace, spelling and typing all use it. It gives the new
lines to `applyEdit`, as now.

Rules for what lies between the two places:

1. The text and the whole pieces between them go, and `words` come in.
2. **A mark whose partner is outside stays.** Deleting from inside a bold to beyond it takes the words and leaves the bold closed.
3. A pair of marks with nothing left between them goes.
4. The result is read once more. If the words shown are not exactly those expected (two marks met and made a third), the marks **at the join** are dropped.
   Never a word, and never a mark anywhere else.

**Typing.** The key is stopped before the browser acts on it, the letter goes into the text, and the line is drawn again. Marks you type are read as Markdown when they
are read now, and typing at the end of a bold word does what it does now: both are written down as they are today before anything changes.

**Chinese, Japanese and other composed input.** The browser must have the line while a word is being composed. When it ends, the browser hands over the finished
word. The line is put back as it was and the word goes in through `changeText`. If that holds, the screen is never read at all, not even here. **It has to be tried
with real input methods, dictation and the emoji panel first.**

**Pasting from Word or the web.** One walk over what was copied, with one rule for each kind of thing it knows, and a default for everything else: keep the words, drop
the formatting. A table in a table, or something not yet invented, loses its looks and none of its words.

## The steps

Each is installed and used by Ed before the next begins. Work can stop after any of them and leave a whole app.

| Step | Moves to the new way | Deleted at the end of it | Lines |
| --- | --- | --- | --- |
| **1. One reader** | Drawing, bold, highlights, Find, bold over several lines | `parseInline`, `plainRangeToRawOffsets`, `plainAndMarksFromMarkdown`, `inlineAcross`, `boldAcrossLines`, `boldAcrossAt`, `loneBoldMarks`, `redrawBoldAcross`, `noteNewBold`, `drawnTextOfLine`, `shownTextOfLine` | 354 |
| **2. Edits change the text** | The selection, cut, delete, join, paste, bold, Replace | `drawnOffPage`, `partialLineMarkdown`, `joinLinesKeepingMarks`, `insertMarkdownIntoLine`, `piecesAcrossBlockEdge`, `concatMarkdown`, `joinLineRaws`, `deleteBefore`, `sameVisibleText`, `mendBold` | 279 |
| **3. Typing** | Letters, deletes inside a line, composed input, table cells | `blockDomToMarkdown`, `blockHtmlToMarkdown`, `serializeBlockDomToRaw`, `readLineBack`, `editInPlace` | 343 |

That is 976 lines out. What comes in is not known yet; **it has to be less than what goes out**, or Ed is told why before the step is installed.

Until step 3, what is saved is still read back from the screen. So the drawing keeps the notes that code needs (`data-mark`, `data-md-…`), and they go in step 3. **The
promise is only fully kept after step 3**; step 1 alone removes the disagreements about places, not the reading back.

## How each step is proven

1. **Step 1: old and new drawing are compared** on every test document and on lines made up at random. The old code is taken from git for this, by a script that is not
   kept. Each difference is either an old fault, shown to Ed, or a fault in the new reader.
2. **The promise becomes a check.** `edit-fuzz-mixed` already checks after each key that only lines beside the cursor changed. It will check characters: before and
   after the edited part, all the same. It must fail on 0.41.2 before the work starts, or it proves nothing.
3. **The reader is checked by itself:** its pieces put end to end are the text, for any text at all.
4. **`one-path-selftest` refuses the old way**: the deleted names, and any code that makes Markdown out of the page.
5. **One agent attacks each step**, and does nothing else: find an edit that changes text it should not.

No new test files. The existing random tests get these checks.

## Speed

- **Typing now takes 13 to 23 ms a letter** on 4,582 lines in two columns (laptop, 2026-12-25), because the browser draws the letter and little else is done.
- The new way draws one line again for each letter. It is timed on the same document before and after, and **it may not be slower**.
- If it is, the one shortcut allowed is an ordinary letter inside a text piece: it can be put on the page directly, as nothing else in the line can change by it. That
  goes into the fast-path table in `architecture.md`, with its times.
- A paragraph of thousands of lines has to stay bounded: a letter may not read all of it again. The limit on how far bold is looked for now (`BOLD_LOOK_LINES`) stays.

## What this does not fix

- **Saving, tabs and recovery** (causes 4 and 5). A right edit in the wrong document is still wrong.
- **Books, Word files and PDFs.** They are drawn from their own markup, which this does not touch.
- **Source view**, which already works on the text itself.
- **How Pages and columns are laid out**, and how fast.

## Risks

| Risk | What is done about it |
| --- | --- |
| Some documents look different after step 1 | The comparison above, before it is installed |
| The browser no longer does things it did unasked: spelling corrections, dictation, drag and drop | Each is listed and tried before step 3 is written. One that cannot be caught stops step 3 |
| The old way creeps back | The build refuses it |
| Step 3 fails | Steps 1 and 2 stand without it. The reading back stays, and Ed is told the promise is not kept for typing |

## Still to find out

1. Which kinds of input reach the page without saying what they will change? **Tried 2026-12-31, below: none of those tried.** The real Windows emoji panel, voice
   typing and input methods are still to be tried by hand.
2. Highlights are stored by letters on the screen. Can old ones be turned into places when a document opens, without writing to your files?
3. How many lines does the reader itself take?

## The trial of typing (2026-12-31)

A throwaway copy, with today's readers of places (`visibleRunsOfRaw`, `pointInLine`). Each key changed the file's text at its place. Two ways to show it:
**A**, the line is drawn again for every key; **B**, the browser draws the letter, and the file has it from the key, not from the page.

| | Today | A | B |
| --- | --- | --- | --- |
| 1,020 single edits: files that differ from today's | - | 38 | 16 |
| Input methods, emoji, dictation, corrections, sent by a program (104) | - | 16 differ | 1 differs |
| Key to screen, median of two runs: ordinary line | 6 and 8 ms | 6 and 7 | 5 and 6 |
| Line of 30,000 characters | 34 and 37 ms | 100 and 112 | 19 and 31 |

- **B is the way.** Nearly all of its 16 differences keep spaces or marks that today's way changes. A also moved the caret, hid spaces just typed, and broke marks half way.
- With B in the page, `key-smoke` passed 41 of 42 and three random runs were clean (131 edits, so little). Missing: the rule for a space left just inside a bold mark.
- **Not fitted yet:** Tab and the spelling fix (`execCommand` sends no `beforeinput`, so they call `changeText` themselves), a selection across table cells, and text that
  comes with a line break in it, which belongs to the paste of several lines.
- **A fault today:** text that comes in one piece with a line break (`one`, new line, `two`) can lose a line: `- item one` was saved as `- itone`, and both words were on the screen.
  Sent by a program; not known which Windows tools do it.
- Steps 1 and 2 were not needed for it, so typing can go first.
- **Correction:** B's figures were better than B was. `flushActiveBlockToRaw` still read the screen back behind it.

## Built (2026-12-31)

One change inside a line, `changedLine`, for a letter, a delete, Tab, a spelling, an input method's word and a cell's line break. A paragraph, a list, a cell and code are one
kind of line to it, with different pieces. Enter, copy, paste and a delete across lines use the same pieces (`partOfLine`, `lineOfParts`).

- **Gone:** the reader of the page (`blockDomToMarkdown` and what was round it), the four joiners that worked on a drawn copy, and the notes the page carried for them.
- **Not as designed:** a piece is not kept on each element of the page; the line keeps the list, and a place is found by counting letters and pictures. The side of a mark that a
  letter goes to is the browser's, read from where it put the letter. A callout with no title and an empty code block are saved as written until something is typed.
- **One check is left on the screen:** that it shows what the text says. If it does not, that is logged and the screen's letters are kept.
- **A line just typed is letters until it is drawn again.** Enter after `---`, a fence or `> [!NOTE]` moves on with those letters as they stand; it does not read them as a rule,
  code or a callout first. The review found this one: the typed line was erased.
- **Step 1 is open:** drawing a line and finding a place in it are still two readers of the same Markdown.
