# Design: splitting a line (built 2026-12-31, in 0.43.1)

`splitLine` in `05a-edit.js`. A small part of step 2 of `design-editing.md`, which is still open.

## The cause

Press Enter inside a line, or paste several lines there, and TypoZen usually does not split what the file says. It copies the line **from the screen**, cuts the copy in two, and
works out what the file should say from each half. The screen does not hold everything the file does, such as which kind of bold mark was used. So the code compares and guesses,
and when it cannot tell, it saves the line as shown (`applyEditToRaw`'s fallback). Random editing reached that once in 2,243 edits, from Enter.

## The design

**Split the file's own text. The screen only says where.**

1. The two ends of the selection (or the cursor) become places in the file's text. Everything outside them stays as it was written. A selection starts right before its first letter or picture, so a line break before it in a table cell is not taken.
2. A mark with none of its words left goes, closing mark and link address included.
3. **A cut inside bold, italic, a link or code closes it on the first half and opens it again on the second**, inner marks first. This is the same for bold that runs over several
   lines: no special case.
4. Spaces at the cut go outside bold, italic and strike. In code and links they stay where they are.
5. A heading's closing `##` is kept apart, and goes back at the end of the line that is still the heading, if it has words.
6. Each half is read once more. If it shows other words, the text is cut as it is written, at the point between the same two letters where the words come right.

One function does this for the three that split a line today: **Enter, pasting several lines, and deleting a picture**, in a table cell too.

- **Pasting over a selection** deletes it first and splits afterwards, and the first step can leave stray marks. The new function takes the selection itself, so that step goes, except in a code block or a table.
- **Reading a line as it is drawn**, with the bold mark that is on another line, is `readAsDrawn`, used by `visibleRunsOfRaw`, which guessed there. Bold and changing views gain it too.
- **The splitter says how much is left after the cut.** Pasting worked that out by drawing the second half by itself, and put the cursor in the wrong place.
- **A line just typed is not drawn yet:** it shows its marks (`**bold**`) and spaces the file has not. Then the place is found by reading the line back with a sign at the cursor
  (`placeAsWritten`). If that does not fit the file's text either, it is a logged fault.
- **A line's marker is found by the rule it is drawn by** (`lineParts`). `1.text` is an item, and was counted with its number.
- **Pasting plain words into a line is left alone.** The browser knows whether the cursor is just inside or just outside a bold word; a count of letters does not. (Antigravity)

**What went:** `cutLine`, `tailRangeToMarkdown` and `drawnEnd`.

## Compared with the old way

The real Enter, Backspace, Delete and paste, in the old build and in this one. After each, every letter had to be there with the bold, italic, strike, code and link it had before.

| | Tries | Wrong before | Wrong now | Right before, wrong now |
| --- | --- | --- | --- | --- |
| Words selected, 60 real lines | 1,348 | 4 | 4 | 0 |
| Cursor and selections, 20 awkward lines | 761 | 3 | 3 | 0 |
| Bold over several lines, 11 real places | 980 | 2 | 0 | 0 |
| Bold over several lines, 13 awkward ones | 864 | 21 | 10 | 0 |
| Pasting two lines, 45 lines | 557 | 0 | 0 | 0 |
| Pasting two lines, bold over several lines | 363 | 3 | 2 | 0 |
| The same, the cursor right after what was pasted | 363 | 158 | 0 | 0 |
| Deleting a picture, 6 of the 28 in tables | 28 | 0 | 0 | 0 |

- **Still wrong, as before:** `***` that opens on one line and closes on another, and lines where a `**` belongs to nothing.
- **What looks different in the file:** Enter inside bold that runs over several lines writes marks on both sides of the cut. Before, it sometimes did and sometimes did not.
- **Undo** takes back each of 24 edits in one step. **A line of 150,000 characters** takes Enter in about 0.7 s, as before.

## From Antigravity's review

Six findings, each repeated on the old build and the new. New faults, corrected: a line break lost with a picture in a table cell, a code block pasted over all of another, blank lines
pasted over a cell, the `##` shown when a heading's only picture is deleted, and a false alarm in the log for a callout with no title. The others were old, and corrected with them:

- **Pasting into a heading that ends in `##`** lost a space, or showed the `##`.
- **Pasting a code block or a table over a whole heading or item** left an empty one above it.
- **Pasting a code block with a line after it, in the middle of a line,** ran the code into that line. Found while correcting the one above.

Left as it is: `*hel***ld**`, after deleting from italic into bold. It is right Markdown, and shows as it should.

## What the install check found

Random editing refused the first install. The comparison above loads its text, so it never had a line as it is typed: there the cut could land some letters away. Corrected as described above.

The same search found **an old fault that loses text, in every version since early October (0.14):** on a new line, `name`, Tab, `value` was saved without `name`. The line reader (`firstMeaningfulChild`) took the first
element on the line, the tab, and not the words lying beside it. Corrected there, with a case in the quick checks, and random editing now checks that every letter on the caret's line is in the file. It compared only the file before and after.

## What it does not fix

Typing a letter, and deleting across lines, still read the line back from the screen. They are the rest of `design-editing.md`. The fallback therefore stays, and stays logged.
Joining pasted text to a line (`insertMarkdownIntoLine`) can still turn `__bold__` into `**bold**` beside the paste.
