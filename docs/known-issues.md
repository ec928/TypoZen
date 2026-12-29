# Known issues

Baseline inventory of **user-visible** residual risk for the current tree.

- **Open defects and planned work are in `docs/backlog.md`** -- the one list of what is
  still to do. This file keeps product limits (not to be "fixed"), product notes, and the
  history of fixed defects so a regression is recognised.
- Suite-only failures belong in the harness, not here. See `docs/for-agents.md`.
- Most tests named below are archived, at git tag `archive/legacy-tests-2026-12-27`.
- This file is the living record. The health reviews are archived snapshots of older
  trees (`docs/archive/`) and do not describe current state, whatever their own text says.

## Product limits (not defects — do not “fix” by inventing precision)

### A windowed Markdown file's page total is an estimate until it has been laid out — and says so

This limit is a paginated Markdown document under page windowing. A book does not use it.
A book's footer is the unit on screen and the page within that unit, counted from the
layout: "Chapter 4 of 48" and "Page 2 of 23". There is no `~` and no Go to page.

`PageChunks` measures only the ranges the reader has visited and infers the rest from
pages-per-block. So the total on a long Markdown file moves as it is read. Three rules
keep that honest rather than misleading:

- **It is marked.** The indicator reads `43 / ~264` and the Go To prompt says the total is
  an estimate, until every range has been measured. The page you are *on* is always exact.
- **It converges, in both directions.** Unmeasured ranges follow the refined pages-per-block
  as measurements come in, up or down. Making that a ratchet — "never take away a page the
  reader has been shown" — was tried and reverted: an estimate that cannot fall never
  converges, so every range the reader had not visited stayed at the seed (800 × 0.06 = 48
  pages) while the measured ones read 20, the total sat at more than double the document,
  and a column switch could not correct it. A figure that is honestly wrong both ways and
  settles beats one that is wrong in a flattering direction forever.
- **The end is exact.** Dragging the scrubber fully right seeks the last *block*, not the
  last estimated page — the end of a document is knowable without any estimate.

**User expectation:** on that Markdown file, the page you are on is right; the total is
marked `~` while it is still being learned, and is exact once the file has been read
through. Mark sidebar **p N** uses the same map and can lag until its range is real.

---

### What a book's own files can still get wrong

Measured across a 148-book library on 2026-09-27. None of it loses text.

- **A rule scoped under a container the block split removed.** Every top-level element is
  mounted in its own `.block`, and a wrapper `div` with many children is split into its
  children. `p + p`, `h2 + p` and a leading `:first-child` are translated across blocks
  (0.7.13); `div.poem p + p` is not, because the `div` may no longer be there and guessing
  would style the wrong text. Seen in one book (*Gods of Risk*, its poems).
- **A broken font file in the book itself.** *Alien: Covenant*'s `00007.ttf` (Univers
  italic) is refused by Chromium as invalid font data once unscrambled; its ten siblings
  load. That style falls back, as it would in any reader.

Not present in that library and not handled: DRM, fixed-layout (pre-paginated) books,
right-to-left or vertical text, EPUB 3 footnote markup, MathML, audio and video.

---

### Decided, leave as they are

- A file with mixed line endings is saved with whichever kind it has most of.
- A picture whose name is only mentioned in the text, not shown, stays in the `-assets` folder.
- Spaces at the end of a line are kept but not drawn, so Delete there joins the next line after them, and Enter leaves
  them on the line above. No text is lost, and Undo puts it back.

## Product notes (not defects)

### Spelling is not the bundled dictionary

`dictionary.tsv` / `thesaurus.tsv` are WordNet **Look up**. Preview spelling is
WPF’s dictionaries (English, French, German, Spanish). Source uses Chromium.
Books, PDFs and Reader are not checked.

---

## Fixed / mitigated (kept briefly so regressions are recognized)

### The wrong side of a picture -- **fixed** (0.41.4)

A picture has no characters, so a place counted in characters cannot say which side of it it is. Making a callout of the words after a picture
took the picture into the selection, and Delete removed it; after Source and back, or a change of tab, what was typed after a picture came before it. The
place kept by a callout, and the one kept through the file (`rawOffsetOfVisible`, `visibleOffsetOfRaw`), now say how many pictures are before it. `key-smoke` tries every place.

### A highlight lost by Enter and Undo -- **fixed** (0.41.4)

Enter earlier in its line took the highlight along with its words (0.41.2), but Undo removed the line it was then on, and the highlight had none. It goes back
to a line that says what its line once said. With the same word on both halves, it stayed on the first, empty: it now goes where most of what was round it is.
Far into a long paragraph it did not follow at all, as a line is known by its first 72 characters (found by the review). And text put in on both sides of a highlight
within 300 ms made it cover all between the two (found by random editing). `key-smoke` has the first three.

### Spaces lost, again and again -- **fixed at the cause** (0.41.3)

HTML draws a run of spaces as one and drops one at an edge, so extra spaces were put on the page as no-break spaces, and about twenty places in the
code swapped them back. Whichever place was missed lost or changed spaces, and each report was fixed in its own place. The last one: a letter typed between two
spaces in `` `code` `` lost one of them. The page now shows a space as a space (`white-space: pre-wrap`), and the swapping is gone
(`architecture.md`, "Editing: one path"). A no-break space in the file stays one. `key-smoke`, in every build, types and deletes at every place in lines full of spaces.

### The window froze while a file was slow to come -- **fixed** (0.41.3)

A file that was only in OneDrive, or on a slow network drive, was read and written by the window itself when saving, reloading, starting up and closing. Measured with a
file held back 3 seconds at each opening: 9 seconds frozen on saving in 0.41.2, under 0.1 now. Every document is read by `ReadTextFileDetect`, which waits with the window alive (`OffThread`);
after two seconds the status bar says what is being waited for. A save to a drive that is away says so, and the text stays unsaved.
- **A file changed by another program was not noticed** while anything else in its folder was being written all the time (a download, a log).

### A letter typed at the start of a table cell after Undo was lost -- **fixed** (0.41.3)

Undo put the cursor between two cells, where nothing can be typed. `locateOffsetInBlock` gives a place in the next cell. `key-smoke`

### PageDown onto a table, then a letter: it went to the line below the table -- **fixed** (0.33.9)

The caret came down beside the cells, where a letter goes to the line under the table. It goes to the nearest cell on screen now. It depended on
where the page ended, so `large-move-browser` failed one time in three and was first taken for the test's timing. In 0.33.8 and before.

### In 1-column, a jump to a line below a very long table went 80 lines too far -- **fixed** (0.33.9)

In a long document. A line's height was counted as 1200 pixels at most; a table, code block or picture taller than that put everything
below it out by the rest. The limit is gone. In every release up to 0.33.8. Found while looking into the fault above.

### A pause after typing "1." or " - " wrote the marker twice -- **fixed** (0.33.9)

In Preview, "1." then half a second then "5" was shown as "1.5" and saved as "1. 5"; space, "-", space at the start
of a line was saved "-  - ", and an indented item typed by hand the same way. A line still showing its marker as
text is now saved as it shows, wherever the marker is. In every release up to 0.33.8. Found by random editing;
guarded by `line-joins-browser`.

### A picture went from the document after typing in front of it -- **fixed** (0.33.9)

Delete the words in front of a picture, type others, then open Source or press Ctrl+Z somewhere else: the picture was gone, and the next save
wrote the file without it. A step that "repaired" lines before the document was read took the browser's own break beside the picture for
the end of a line. The same step had damaged books and code before. It is removed: nothing puts a break inside a line any more, and every
read of the document is now the one Save uses. In 0.33.8 and before. Found by checking what is saved in every case of `line-joins-browser`.

### A paste onto a line of only spaces took the spaces -- **fixed** (0.33.9)

A space typed on an empty line, then a word pasted after it: the space went. The spaces before and after the caret now stay.
Found by random editing; guarded by `line-joins-browser`.

### With Find open, what was typed in the text went into the Find box — **fixed** (0.33.9)

Click back into the text and press Enter, and it went to the next hit and gave Find the keyboard; so did the search that runs just after a
letter typed in Find, if the click came first. Now Enter there is a new line, a click or a later request for the keyboard always wins, and
Up and Down still step through the hits, from where they are now: straight after an edit they went by the old places, and could leave
the cursor pages away from the hit. In a book or Reader, Enter still goes to the next hit. Found by random editing, which now opens
Find, clicks away at once, and slows the page down now and then as a busy PC does. Test: `find-browser`.

In Pages, Down to a hit in a long file and then a letter at once put the letter about 200 lines from the hit, off screen; and the hit,
painted again a moment later, was selected again, so the next letter replaced it. What finishes late now moves nothing once there has
been another key or click. Clicking the "Search mode" notice no longer takes the keyboard from the text.

### Unsaved text marked as saved after going quickly through its tab — **fixed** (0.40.0)

A tab with unsaved text, opened and left again before the page had it, was asked about while the page still showed the document before: "not
edited", so it was marked saved, and closing it asked nothing. 3 times in 4 tries with 2,600 lines. The text itself was still in the tab until then.
Every question about a tab (its text, place and cursor) is now answered only when the page shows that tab (`UnlessOnPage`). Random use has the move.

### Faults found by reading the whole app at once (2026-12-27) -- **fixed** (0.40.0)

Six read-only agents each read one part of the app. All were in 0.33.9 and most long before. The ones that lost or changed text:

- **"Don't save" on one tab, then Cancel on the next, when closing:** the first tab's text was already gone. It goes only once the window closes.
- **Paste dropped the last paragraph** when it was like one of the first four, a clean-up meant for one browser's web pages. Plain text goes in as it is.
- **Text on a PDF typed and left at once** (another tab, or closing) was thrown away as no change. Writing a copy is not a save.
- **Text undone could be saved** after a change of tab and an undo; **letters typed while a save was written** were marked saved. The page keeps
  the text the window has (`_hostText`), and both questions go by it.
- **Replace changed another match** than the marked one, after an edit above it. A match is kept by its place, not its number. Replace is not for Reader.
- **A file opened from Explorer as TypoZen started** could get another tab's text under its name.
- **A file changed by another program** while the question about it was up, or twice within two seconds at the same length, was not noticed.
- **A picture another document in the folder uses** was recycled when the one it was pasted in let it go.
- **Chinese, Japanese and Korean typing** over a selection, or with the caret scrolled away, in a long file: lines came back, or letters were lost.
- **Text dropped from another program** was drawn but mostly not saved. It is a paste now, where it is let go. Several pictures at once all go in.
- **Typing in the document still shown while the first PDF starts**, and filling in a form while the PDF is being saved, was lost. Both are held.
- **"Save as..." when the file had changed on disk** wrote the text as it was before the last typing.
- **Undo after the first save of a document with a pasted picture** brought back the old link, and the next save recycled the picture. After that
  save the next letters also went to the wrong place.
- **A picture cut and not yet pasted** was recycled by autosave. Autosave recycles nothing now, and the clipboard and every open tab are asked.
- **Marks did not follow edits.** A line put in above a highlight showed it on the wrong paragraph, and a corrected word lost it. A new document's marks
  were lost with a change of tab, and Save As left them behind.
- **Another document's picture was shown** when two folders have a picture of the same name, and Export as HTML wrote the wrong one.
- **Export as HTML left out pictures**: a book's, and those further down a long document.
- **"Save known text"**, when the page has stopped answering, wrote the text as last saved and removed the good recovery copy.
- **Clear Stored Data deleted pictures** pasted into a new document still open.
- **A settings or marks file that could not be read for a moment** counted as empty, and the next change wrote the rest away. It is tried again, and
  never written over unread.
- **Settings changed in full screen**, Privacy Mode too, were lost when TypoZen was closed there.
- **The 25th tab, and tabs on a drive not there at the start**, were dropped from the session.
- **Word**: a file open in Word could not be opened; of grouped text boxes only the last was shown; text moved with Track Changes was shown twice.
- **ePub**: text beside a container's children was left out, and a note link could go to another chapter's note.
- **Ctrl+S, then Ctrl+Tab at once**, on a PDF being written, could save the next tab instead.

And the ones that did not: Save, Library, Ctrl+Tab, Ctrl+N and moving a tab did nothing while a tab was changing (they wait their turn); Ctrl+S, F11,
Ctrl+W and Ctrl+Tab did nothing in Find and the sidebar's search; Enter, Escape and Ctrl+Z in a dialog went to Find or the document; a finished search
came back with the next document; a search from ZenSeek ran in the wrong document or took the keyboard back; Save All Images could save another PDF's;
a PDF came back at the wrong page; the Library stopped a PDF being read aloud; Ctrl+U underlined on screen only; Enter before an item's words in Source
took its marker; and three ways a change of layout lost the place.

Random editing now uses an input method, pastes a repeated paragraph and drops text.

### A second reading of the whole app (2026-12-27) -- **fixed** (0.40.0)

Editing:
- In a table cell with a line break or a `\|`, Ctrl+B and what was typed over a selection landed one or more letters off.
- Bold that runs over two wrapped lines: Enter or Ctrl+B in it left stray asterisks, and a line put between them left both drawn bold.
- Double backticks, `* * *`, a list's own indent, a link copied out of a cell: written back differently from how they were typed.
- Highlighting words in a long document and then typing put the letters many lines away.
- Ticking a box wrote the whole line again. Overwriting an emoji left half of it.

Files and the window:
- Ctrl+S on a file moved or deleted outside put it back without a word. It asks now, and a pause in typing no longer does it at all.
- Only the first of several files opened together was shown.
- When the editor's page crashed, the window stayed blank until TypoZen was started again. A second crash within a minute asks before loading it again.
- A click in the gap between two lines or columns could leave no cursor in the text.
- Closing with an editor that did not answer, "Save known text", then Cancel on the next tab: the first was marked as saved, and what was typed last was not.
- A bookmark was lost when its line was corrected in Source together with a line added or removed.
- A voice chosen while the Library covered a reading was not used. Editing a narrator voice said it had failed, or worked, when the opposite was true.
- A narrator changed while the first passage was being prepared stopped the reading. Stop, after a narrator did not start, started it again.
- A folder on the network that did not answer froze the window. A window saved on a larger screen opened partly off this one.
- An empty new tab came back marked as unsaved. Books found while the Library was still scanning could not be opened.
- Themes that could not be read at start were written over at the next change.

Bookmarks:
- One on a line corrected but not saved was lost when the changes were thrown away, and one made in Source stayed where the text had been.
- Clear Stored Data brought them back at the next edit. A PDF saved under another name lost them. A new note's were lost in a crash.

PDF, Word and ePub:
- Printing left out what had just been written on a PDF. Closing the PDF during an export left its window waiting.
- Word: symbols, emoji and embedded objects were missing; formatting from before a tracked change was shown; numbering started again at 1
  after a paragraph, or did not where it should; links inside the document went nowhere.
- ePub: a chapter whose file name has an `&` was left out. A contents entry for a place inside a chapter went to the chapter's top; the pages still
  start only at chapters.
- PDF: a highlight or a search hit after "fi" or "fl" printed as one letter was a letter or two off. One made before this fix in such a line can now
  show a letter or two from where it was put.

Read Aloud: Stop while the first words were being made did nothing; turning End of chapter off again did not read on; a voice that failed part way
said nothing; Privacy Mode did not stop a cast being written in the background; Start and Stop spoke to the document on screen, not the one read.

### The window's X did nothing while the page was busy (2026-12-27) -- **fixed** (0.40.0)

Clicked while TypoZen was waiting for the page's text (a save, a change of tab), the X was ignored, and the window stayed until it was
clicked again. A second click while it was closing could close it without asking about unsaved text, which was then only in the recovery
copy; that way of forcing it shut is gone, as every wait for the page has a limit. A PDF whose new edits could not be kept was closed after a
warning, without the question; now it is asked about (found by reading). Now a click waits its turn with the tab changes (`WaitsItsTurn`) and closes once the page has answered. Random
use of the app found it, and now closes during a save every time.

### Typing put on line 1, or into the Find box, after a search's last match was edited away (2026-12-27) -- **fixed** (0.40.0)

An edit is searched again 0.3 seconds later, and until then the keys went by the old matches. With the last one edited away, Up or Down put
the next letter on line 1 (in a long file it only hid the cursor), F3 put it in the Find box, and Escape in Source selected the old place,
so that the next letter replaced what was there. All of it in 0.33.9 and before. Found by random editing, and traced by Antigravity, which saw
that it was worse in short files and in Pages. Whether a key belongs to the search is now asked in one place, `hasSearchHits`, which searches
again first; Escape leaves the cursor alone when the text was being typed in. Random editing (`edit-fuzz.mjs`) now does this on purpose.

### A paste lost by changing tab at once, and a file cut to 400 lines — **fixed** (0.40.0)

- **Text pasted, or typed within a second of a save, then another tab at once: gone** (6 of 6, at normal speed). The window left a tab
  unread when it had not been told of an edit. It asks the page now, every time; closing a tab does too. An unsaved text sent back
  to the page says so in the same message: told after it, the load had reported it saved.
- **A file of 800 to 1,999 lines, from Pages to Scroll, showed 400 lines**, and the first edit took those for the whole file. The save
  guard asked before that was written. Whether a part is drawn is recorded where it is drawn (`partDrawn`), not worked out from the
  length and the layout, which also went wrong for a file cut below 800 lines in Pages.
- **A tab could be given the text or path of another**, when the tab changed while the window waited for the page. Tabs keep still for
  such a wait, a question on closing, and a PDF being written (`TabsHeld`).
- Closing two tabs quickly gave an error, and ended autosave for the run.
- The corrections after a new look or column count went on into the next document, and moved it. They end with their document.
- In Pages, Down, Up and Shift with them stopped at the last line drawn, every 400 lines.
- In Pages, typing on to a later page and changing tab came back at the page before; so did another height inside a long paragraph.

### Word's pages, windows and searching, looked over — **fixed** (0.40.0)

- **Word documents in print layout:** search painted and scrolled the Reader hidden behind the pages, so a match was never highlighted and a long
  table stopped at its first row. Progress and the heading in the status bar followed that Reader too. Leaving a long file while its pages
  were still being laid out came back a line early.
- **Going to the top of a document and changing tab within a second** came back to the place before.
- **A short document left at its top, in Scroll,** came back as far down as the tab looked at in between. Leaving a tab again while it was
  still opening could save an old cursor's line as its place. Each return to a tab in Source could go back a line. Random use of the app found these three.
- **A Word document left in the moment before its text arrived** was given the last document's line as its place, and could reopen at the top.
- **A tab closed, or a PDF left, within a second of moving in it** came back at the place before: only changing tab asked the page where it was,
  and never a PDF. Closing now leaves the tab the same way (`TakeActiveTab`), and a PDF is asked too. Random use found the first.
- **A page turned, or a jump made, in the first second after a document opened** was undone: the app was still putting the reader back at their
  place, twice, and only typing stopped it. Now anything the reader does stops it, once the place has been shown (`readerMoved`).
- **A tab left just after full screen, a new window size or a jump, in Pages,** could come back hundreds of lines away or at the start. Two pieces of
  code laid the pages out for a new size, and one kept the page number, another place at that size; there is one now (`refitPages`). While pages
  move, the place is the line being gone to. And the page, busy with the new size, was given only 0.4 s to say where it was.
- **A tab left and shown again at several window sizes** slid from its place, up to a page each time: what was kept was the top line of the page,
  another one at every size. It is the line gone to now, as long as that page is up (`lineBeingRead`).
- **The last tab asked for was not always the one shown.** A file asked for again while tabs were changing kept its first turn, so going to one, another
  and back ended on the other; a click on a tab, Ctrl+Tab or Ctrl+N meanwhile did nothing. There is one queue for all of them (`WaitsItsTurn`).
- **A file in Source, scrolled to its end,** gave its last line as the place, not the top one, so a tab seen in full screen came back at the end.
- **Leaving full screen** made the tab bar 6 taller and the page that much shorter: three places set its height. One does now.
- **Pages in a window less than about 530 high inside** printed the last line over the page number and the slider: the page was never under 500 high.
- **Find in Pages,** when the match's paragraph ran on to the next page, showed the page it began on. 8 of 53 matches in one book.
- **2 Pages chosen while maximized or full screen:** once restored, the window kept the one-column size, and resizing it changed that size.
- **Opening a file from Explorer, or the file already on screen,** took the window out of maximized and full screen: it was always "restored" to
  bring it to the front. Now only a minimized one is, and to what it was before. Random use found it.
- **Leaving full screen** always gave a normal window, even when it had been maximized.
- **Shift+Left and Shift+Right with a search on, in Pages,** turned the page instead of selecting, and could lose the caret. Random editing found it.
- **The current match, in Pages,** did not follow a jump back up the document, so Up went to a match far below.

### A line of only spaces lost letters, or a space came back — **fixed** (0.33.9)

Random editing found two faults with one cause: such a line was drawn empty while its text kept the spaces, so the screen and the file
disagreed about where the cursor was. Fast typing on one could lose a letter, and a space that was selected survived Enter. Backspace at its
end and Delete at its start also acted on the line above or below. It is now drawn with its spaces, as tall as an empty line.
Test: `line-joins-browser`; `edit-fuzz` no longer steps round these lines.

### Ctrl+Z in a short Word file or book put the last document on the page — **fixed** (0.33.9)

With a document edited and then a Word file or a book opened, Ctrl+Z or Edit > Undo showed that document in its place. Only on the page:
the file was not touched. In 0.33.7 and 0.33.8, seen in the installed app with a Word file of 29 lines; a book of 800 stayed as it was, being past
`REDRAW_MOST`. Opening one clears the undo history with a function that 0.33.7 had taken out, and an empty `catch` hid the error. They now
have no undo, as they are read-only. `basic-features-browser`

### With a PDF on screen, Edit > Copy copied from the document behind it — **fixed** (0.33.9)

Or nothing, if nothing was selected there. Ctrl+C was right. The window asked the editor's page, not the one on screen. `focus-handover-app`

### Two faults that empty catches hid — **fixed** (0.33.9)

Both showed as soon as the page's errors were reported (`backlog.md`, "Code health plan", step 1).

- **Copying part of a line that also has a picture copied nothing,** when the picture was not in the selection. `line-joins-browser`
- **Deleting the last row under a table's heading lost the caret,** so the next letter went nowhere. It now goes to the heading. `controls-browser`

### Text that went to the wrong place, or was lost — **fixed** (0.33.8)

Found by random editing and by reading the code before the release. All were in 0.33.7 too.

- **In Source with Ctrl+F open, only the first letter typed went into the text;** the rest went into the bar's box. Every
  search ended by giving the box the keyboard, and each letter searched again. `find-browser`
- **A cut from the start of a line into a lower row of a table lost the rest of the table** at the next key. The rows above went,
  and the caret was asked for by the cell's old number. `tables-browser`
- **Search results stayed as they were while the text was edited in Preview,** with old line numbers. One function,
  `searchAgainSoon`, now serves both views. `find-browser`
- **A table's toolbar stayed on screen** over the next tab, in Reader and after scrolling. It goes, or moves with its table.
  `tables-browser`
- **A new bullet with only spaces, deleted down into the next line,** put no-break spaces in the file; and a space typed on an
  empty line stayed after it was selected and deleted. `line-joins-browser`

### Settings, stored data and TypoZen's windows: faults from copies — **fixed** (0.33.7)

In 0.33.6 and earlier. Now `architecture.md`, "Settings: one list", "Writing files: one path" and "Windows: one builder".
- **A book's cast over 2 MB opened empty**, and Save then wrote the empty one over it. A long book scripted with Smart Cast can reach that.
- **Saving `notes.md` deleted `notes.md.bak` and `notes.md.old`** beside it, which may be the reader's own.
- **Unsaved text kept for the next start** was written straight over the last copy, so a crash at that moment lost both.
- **Clear Stored Data:** custom themes and added words came back with the next one saved. View settings also forgot the Library folder and
  Fast Start.
- **The sidebar's Marks tab** and the folder last used in Open were not remembered.
- **Extensions:** pressing Install on a second download cancelled the first without saying so. It now asks to wait.
- **Narrator Manager** said "Unsaved changes" before anything was changed, until a voice had been saved once. Stopping Script chapter
  hid that there were changes to save.
- **A link to a file whose name Windows does not allow** did nothing when clicked. It now says why.
- **Messages** came up under the Settings window, in Windows' own look.

### Opening, switching and closing tabs: faults from four ways of doing it — **fixed** (0.33.7)

All in 0.33.6 and earlier, found by reading the four routines side by side. Now there is one: `architecture.md`, "Files and
tabs: one path".
- **Edits could be taken for saved.** Opening from Explorer a file that was already open, with changes, could mark them saved.
- **A change on disk went unseen** when it left the file the same length, and saving wrote over it. The check now covers all the text.
- **Save As over a file open in another tab** could leave the wrong tab in front, and typing went into it.
- **Leaving the Library** with the editor unable to answer gave an empty window.
- **A picture or HTML page came up over another tab** if the reader had switched while it was starting.
- **A file asked for while tabs were switching** waited until the next file was opened.
- Opening the document already on screen jumped to an old place. Switching tabs reordered Open Recent. New, after a
  plain text file, could bring back that file's text. After a picture, a PDF could leave the sidebar button grey.
- **ZenSeek opened at the wrong line** below a code block or a table.
- **Return from Jump in scrolling Preview** went back to the last heading jumped to, not to where the reader had scrolled.
- **A document came back from a book in one column** when it had only taken on two columns, from the last session or the document
  before it. Pressing 2 Columns in that tab was remembered. Test: `tabs-app`.

### Read Aloud: faults from a way of its own for each voice — **fixed** (0.33.7)

All in 0.33.6 and earlier. Now `architecture.md`, "Read Aloud: one path". Tests: `read-aloud-browser`, `voice-choice-app`.
- **With no cursor** in a Markdown file, the Windows and Kokoro voices read from the top of the file, not from what is on screen.
- **A page in Pages that opens partway through a paragraph** was read from that paragraph's start, and the view turned back a page.
- **When an online voice failed**, the offer of a Windows voice could never appear.
- **On a PDF**, a voice just chosen was not used until the PDF was opened again, and the reading bar's buttons and the narrators did nothing.
- **The Voice Sampler** offered Kokoro's voices with Kokoro not installed.

### After switching tabs, typing went to the wrong line — **fixed** (0.33.6)

In 0.33.5 and earlier. A tab kept where it was being read, not where its caret was: back in it, the next letter went to
the line at the top of the view, to line 3 of a 4,582-line file, or to where the caret had been in the other document.
Each tab now keeps its caret or selection (`tzTabCaret`, `caret_at:`), and opening a file records the place in the tab
it leaves, as clicking a tab did. Typing straight away is not overtaken by the view being put back. Not kept over a
restart. Test: `tab-caret-app.mjs` (0.33.5 fails all nine cases).
Unchanged: Undo does not go back past a switch of tabs; each switch loads the text again.

### A ticked task was lost, and typing after a panel or a jump went elsewhere — **fixed** (0.33.6)

All in 0.33.5 and earlier, in long documents. Test: `caret-browser.mjs`.
- **A task box ticked in 2-Col or Pages was unticked again** once its page was left, and the tick was not saved. Only the
  page on screen had it, not the document. It is now also an undo step of its own.
- **After F1, About, Ctrl+F with nothing found, Ctrl+G or Ctrl+K and then Esc**, the next letter went hundreds of lines
  away in Pages, or nowhere in scrolling Preview. Leaving the Search sidebar, or showing Outline or Marks, moved the
  caret to the start of its line. All now go through `returnFocusToText`: the caret goes back to where it was.
- **After a click in the outline, on a mark, or Return from Jump in Pages**, typing went nowhere or to the top of a
  page out of sight. The caret now goes to the line jumped to (`goToReadingBlock`), as in scrolling Preview.
- **A click on a task box took the keyboard**, and what was typed next went nowhere.

### Links and pictures with brackets in the address, and Edit Link — **fixed** (0.33.6)

Same test. `![](photo (1).png)` showed no picture, and a link to `.../wiki/A_(b)` went to the wrong page: the address
stopped at the first bracket. Brackets that pair up are now part of it, everywhere links are read (`TZ_MD_DEST`).
**Edit Link** dropped the link's title and the bold in its text, and in a line with a picture or code changed the wrong
part. It now changes only what was changed in the dialog.
A long line of links that are never closed held the app for seconds (2,000 of them, 5.6 s; now 0.03 s).

**The bar under a link (Open, Edit)** stayed up while typing, and came up again by itself when the text was redrawn under
a mouse that had not moved. It covers the line below, so a click meant for that line did not place the caret, and the
next letter went to the top of the document. A key now puts it away, and only a move of the mouse shows it. Test: `key-fuzz.mjs`.

### Source to Preview landed two lines high in a long file — **fixed** (0.33.6)

Since 0.33.5's line heights, which are not whole pixels (22.4): each line's height was rounded, and at line 1500 that made
two lines. Heights are kept to the fraction. Test: `place-browser.mjs`.

### Resizing the window lost the reading place in scrolling Preview — **fixed** (0.33.6)

The lines above wrap differently at the new width, and in a long file the text slid away by up to thousands of pixels.
Opening the sidebar did it too. The block at the top of the view is now held (`noteView`, `holdView` in `03-shell.js`).

### Find and Replace: keys went into the document, and Replace went back to the top — **fixed** (0.33.6)

All in 0.33.5 and earlier. Test: `find-browser.mjs`.
- **After Enter in the find bar, Preview gave the keyboard to the document.** The next Backspace deleted the word
  found, a letter or a paste overwrote it, and Ctrl+Enter did not replace. A repaint a tenth of a second later selected
  the hit in the document, which moves the focus. Source was not affected.
- **Replace went back to the first hit in the document**, and "the" → "then" changed the same word again each time.
- **The first Enter skipped to the second hit in the document**, wherever the reader was. It now goes to the next hit
  from there, as the Search sidebar does.
- **Replace All in Preview went to the top of the document.** Undoing it did too, and in Source left the cursor out of sight.
- **Ctrl+H with nothing to find** started in Replace. It starts in Find.
- **Undo in Source of an edit that is off screen** now shows it, as Preview does.

### A click on a line number in Source lost the keyboard — **fixed** (0.33.6)

What was typed next went nowhere, until a click in the text. It now puts the cursor at the start of that line, as a
click left of a line does in Preview. The margin beside the numbers too. Test: `caret-browser.mjs`.

### Paragraph Spacing hardly changed anything — **fixed** (0.33.5)

Reported by Ed on 2026-12-24: the space between paragraphs looked too large, and tightening it did almost
nothing. The empty line between two paragraphs was a line tall on every step, and the setting only changed the
few pixels around it. The empty line now makes up the space the step asks for: 1, 1.3, 1.6 or 2 lines. It is
still a line, with a place for the cursor; nothing is hidden.

In a code file every line counts as a paragraph, so each took the paragraph's padding and gap too: Line Spacing
said 1.2 and gave 1.56. A line of code is now exactly what Line Spacing says.

Found with it: changing spacing or text size in a long document moved the text being read, by several
paragraphs in one column and up to a page each time in two. It now stays. Test: `place-browser.mjs`.

### A space at the start of a list item, heading or quote multiplied — **fixed** (0.33.5)

Two typed spaces were saved as nine, and every letter typed in the line after that added four more. It looked
right on screen. Five or more after a bullet is a code block in other Markdown apps. In 0.33.4 and earlier too.
A space there means nothing in Markdown and is no longer saved. Test: `edit-keeps-source-browser.mjs`.

### "## Issue #42" typed in Preview was saved as "## Issue #42 #" — **fixed** (0.33.5)

In 0.33.4 and earlier too. The "#" just typed was taken for the closing mark some people write ("## Title ##"), which is kept
but not shown. Found by random typing. Test: `paste-browser.mjs`.

### Pasting a lot of text into a long file held the app for minutes — **fixed** (0.33.5)

In 0.33.4 and earlier too. The lines went in one by one, and the page was laid out again for each: 1,000 lines pasted into a
4,582-line file took 33 seconds in one column, the whole file nearly three minutes, 13 seconds in two columns. They now go in
together (`createBlocksAfter`): about a second in every layout. Test: `large-paste-browser.mjs`, which now has a time limit.

### Typing straight after Page Up or Page Down went into two places — **fixed** (0.33.5)

The cursor moved once the page had settled, a moment after the key. Letters typed before that went into the old line and
the rest into the new one, and a click in that moment was undone. In 0.33.4 and earlier too. The next key or click now
finishes the move first. Found by random typing. Test: `large-move-browser.mjs`.

Found the same way: in a long file, Enter with the end of a code block and the start of the text below it selected left no
cursor, and what was typed next was lost. **Fixed** (0.33.5), same test.

### Pasting from Word, Google Docs, Excel and mail — **fixed** (0.33.5)

In 0.33.4 and earlier too.

- Word: a paragraph was broken wherever Word breaks its own HTML (about every 80 characters), and bullets and numbers
  came as "·" and "1." with spaces, not as a list.
- Google Docs: everything was put between `**`, real bold was lost, and nested bullets went flat.
- Excel: cells ran together when its fragment marker is inside the table.
- Mail (Gmail, Outlook on the web): blank lines were in the wrong places.
- Web pages: a list that starts at 3 started at 1, check boxes were lost, code lost its language and gained a blank line,
  and bold next to a space or other bold showed its asterisks.
- A heading pasted after words showed its "##".

Not done, parked: several table cells cut and pasted back go into one cell. Undo gives them back.

Tests: `paste-html-selftest.mjs`, `paste-browser.mjs`.

### Copying part of a code block joined its lines — **fixed** (0.33.5)

Copying or cutting some lines of code, but not the whole block, put them on the clipboard as one line with the breaks as
spaces: pasted back or into another app, the code was broken. In 0.33.4 and earlier too. Also: text that starts or ends
with a line break kept no spaces at its ends when pasted (an indent, or " two" pasted after a word), and a space alone
pasted nothing.

Test: `paste-browser.mjs`.

### Pictures and bold when cutting and pasting — **fixed** (0.33.5)

All in 0.33.4 and earlier too.

- Several lines pasted just before or after a picture deleted the picture. So did a cut or delete from after a picture
  into a code block.
- Half a bold word cut and pasted back was split: `**bol****d**`.
- The blank line under a list, cut and pasted back (alone or with lines around it), made list items of the lines after it.
- End on a clicked picture went to the end of the document.

By design: text cut from outside a code block to inside it does not go back exactly. The two ends stay apart, and the paste
goes in at the caret.

Test: `paste-browser.mjs`.

### Two more found by random typing — **fixed** (0.33.5)

- A selection that began on a line of only spaces: what was typed over it went one letter too far along
  ("1while fox303").
- Bold, links and other formatted text pasted into a list item could leave stray asterisks in the file. List
  items now take the same route as other lines.

Test: `edit-keeps-source-browser.mjs`.

### Space over a whole bold word left `****` in the file — **fixed** (0.33.5)

The space went outside the marks and the empty marks stayed; italic and strikethrough too. Found by random
typing. Test: `edit-keeps-source-browser.mjs`.

### Windows started a build being tried, not the installed TypoZen — **fixed** (0.33.5)

The copy that ran last took the start-with-Windows entry. A copy the installer did not put there no longer takes
it from one it did. Test: `fast-start-app.mjs`.

### About 30 editing defects found by random typing — **fixed** (0.33.4)

Found on 2026-12-24 by `edit-fuzz.mjs` and `edit-fuzz-mixed.mjs`, and by pressing keys at the edges they
pointed to. The ones that mattered most:

- **Undo took two steps back.** Shift+Tab on a list item that was not indented threw away typing not yet
  recorded, so one Ctrl+Z removed it and the edit before it (`recordEditPair`).
- **Tab over selected list items lost the selection** in a long file; the next letter joined other lines.
- **"- [ ] task" typed on a new line lost its box**, and a "-" typed and deleted stayed in the file.
- **Stray `****`, `` `` `` or `[](link)` in the file** after deleting, joining or splitting lines at bold,
  code or a link; bold joined to bold was left as two pieces; bold on a line starting `***x***` wrote `*****`.
- **Spaces:** those on an empty line multiplied, those at a line's end were lost on Delete and Enter, and
  Enter could save no-break spaces.
- **Rule lines:** Backspace after one, or Delete before one, wrote "---text". It now removes the rule.
- **Pictures** have no length in characters, so anything that counted characters got their side wrong: Up went
  to the top of the file, Shift+Up selected everything above, Backspace before one deleted it, words selected
  with one stayed when it was deleted, and copying words with one lost it (`endOfLinePoint`,
  `placeCaretAtJoin`, `placeCaretBeforeTail`).
- **The caret** was too far on after joining onto a heading, list item or bold, and after pasting "# text".
- Cutting and pasting list items gave "- - a"; copying from mid-line lost bold.
- Ctrl+H focused the Replace box a moment late, so the first letters typed were lost; and a replacement typed
  straight after the word to find went into the Find box, because the search took the focus back.

`line-joins-browser` presses the keys for each, in a long and a short file, in two pages and one column.

**Limit:** Down from the line above steps over a line that is only a picture (Chromium). Left, Right, Up and a
click reach it.

### Justified never hyphenated — **fixed** (0.33.4)

`hyphens: auto` was set and did nothing: WebView2 had no dictionary. Chromium downloads one after
installation, which TypoZen's switches stop. `hyphen-data\` (US and British English, 110 KB) now ships and is
copied into the profile before the browser starts (`SeedHyphenation`). `--disable-component-update` had to go,
because it also stops Chromium reading a dictionary already there; `--component-updater=url-source=` a dead
local address replaces it, and a network log shows nothing fetched. No slower on a novel or on one paragraph of
120,000 characters, in any layout. This is not the soft-hyphen attempt that froze the app
(`archive/excellent_justification_plan.md`). `core-smoke-app` and `packaged-smoke-app` check that a word really breaks.

**Limits:** other languages are not hyphenated. A page laid out before the browser has read the dictionary gets
none until the next launch: 1 in 18 in a bare WebView2 with no delay, never seen in TypoZen, whose page takes
longer to load. Looser break limits and `text-wrap: pretty` were tried: little or no gain.

### A word cut in two with no hyphen, in some books — **fixed** (0.33.4)

"Othe / r path" (*Feersum Endjinn*), with Justified on or off. The book types two non-breaking spaces after
every sentence, and a line cannot break there, so short sentences became one word longer than the column. After
sentence punctuation, two or three are now one ordinary space (`bookSentenceSpaces`, `06-render-epub.js`).
Ornaments, chapter numbers, longer runs, `<pre>` and Word documents are left alone. 15 of 148 books change, and
nothing but spacing does. With the dictionary, lines in that book with a gap over 1 em went from 286 to 41 of
about 3,500. `book-browser` covers it.

### Kokoro was slow to start, and silent after a heading — **fixed** (0.33.3)

No sound comes until a whole piece of text is made, about half as long as it takes to say on the laptop, and
the first piece was up to 250 characters: 4 to 5 seconds. A heading was over before the next paragraph's piece
was made, and what had been made was thrown away and begun again: 7.4 seconds of silence, measured. A reading,
and a paragraph after a short one, now start with a short piece and build up (`buildSentenceGroups`, `quick`),
and `makeKokoro` never makes the same piece twice. Measured: 1.4 to 2.2 seconds to the first sound, under 1
second after a heading. The very first use after an install costs about 6 more, once: the shaders are kept.

### Kokoro's Standard voice was noise, then silence — **fixed** (0.33.2)

The default download, on an Intel Iris Xe (0.33.0 and 0.33.1 measured, identical). Two faults in the shaders ONNX
Runtime Web writes for a 16-bit model, both mended in `js/kokoro-worker.js`: ConvTranspose counted
positions in 16-bit numbers, which skip past 2,048, and atan(0 / 0) was not a number, which blanked the
whole passage. The first is in the shader, not the chip, so other cards may have had it too (only this one
was measured). Blank sound now stops the reading with a message; it was played as silence.
`kokoro-whisper-selftest` covers all three. Any change to the engine or model: listen to both versions.

### Kokoro whispered the later part of a paragraph — **fixed** (0.33.1)

Full-precision Kokoro on an Intel Iris Xe. The pitch comes from a sine whose input grows through a
passage, and that chip's 32-bit `sin` and `cos` return nonsense past 131,072; the processor's audio
was right. `js/kokoro-worker.js` rewrites those two shaders to take whole turns off first. **16-bit
shaders must be left alone**: they are right on the chip, and the rewrite breaks them. Audio now matches
the processor's 99-100%. `kokoro-whisper-selftest` covers the rewrite.

### Kokoro dropped the end of a very long sentence — **fixed** (0.33.1)

It speaks 25 seconds at a time and says nothing about the rest, from roughly 370 characters. A single
sentence was never split; `splitLongSentence` (`09b-kokoro.js`) now cuts it at a pause, 250 at most.

### A PDF came back from a tab switch too large, "121% (fit)" — **fixed** (0.33.0)

The fit was worked out on page 1 before the page being read was shown, and PDF.js gives every
page page 1's size until it has read it. A PDF with a small cover and larger text pages was cut
off, until the window was resized or the zoom reset. `10-pdf.js` now reads the page first, fits
to the pages on screen (the larger of a spread), and refits in Pages mode when the size changes.
Reset View Settings returns every PDF to the fit; it changed only the editor's zoom.
`tests/pdf-fit-app.mjs`, with `pdf-mixed-sizes.pdf`.

### A PDF's zoom was lost on every tab switch — **fixed** (0.33.0)

A zoom set by hand went back to the fit whenever the PDF was opened again, and a tab switch opens
it again. It is now kept per PDF (`TypoZen_PdfZoom.cs`, `pdf_zoom.txt`) until Reset or another
layout; Privacy Mode writes nothing. The documents' zoom also magnified the PDF view and its
sidebar, so the percentage shown was wrong; it no longer reaches a PDF.
`tests/pdf-zoom-kept-app.mjs`.

### A fitted PDF could be scrolled sideways, off the window — **fixed** (0.33.0)

PDF.js's scroll area is as wide as the widest page in the file, so one wide map at the back put a
scroll bar under every fitted page. It is now as wide as the pages in view (`syncPdfWidth`,
`10-pdf.js`): no bar when they fit, and zoomed in, it stops at the page's edge. In Scroll the fit was
also to the page on screen, so opened on a small cover the text after it was cut off; it is now to
the size most of the PDF is (`usualPageSize`). `tests/pdf-fit-app.mjs`.

### What Reset View Settings reset depended on the tab — **fixed** (0.33.0)

It reset the look of the kind of document on screen only, and typeface, Focus Mode, Typewriter
Scrolling and the sidebar only on the page on screen, which left them on in the documents behind a
PDF. It now puts everything back to default for every kind of document and every open tab: theme,
spacing, margins, size, typeface, justification, wrap, mode, layout, zoom, sidebar, ZenMode,
Fullscreen, the window's size, the Library's theme, PDF theme colours and Word print layout.
Nothing else in Settings changes. `tests/reset-view-app.mjs`.

"PDF pages in theme colours" and "Read text in scanned PDF pages" had the same gap: saved, but never
told to the PDF page when it was created, so after a restart PDFs ignored them.

### Typing was lost after leaving a web page or a PDF — **fixed** (0.33.0)

Back in Source from a web page's Reader, or in a document from a PDF or an image, the keyboard was on
nothing until a click. It happened every time, in 0.32.1 too. Hiding a view that has the focus makes
Windows pass it on as the Tab key would, which lands on whatever comes next, once on the outline.
`TakeFocusFromOtherViews` gives it to the editor first, and `focusSourceIfNothing` (`01a-source.js`)
puts it in Source if the page has it on nothing. `tests/focus-handover-app.mjs`; `html-source-app`
had failed now and then for the same reason.

### Zooming straight after a page jump went back to the old page — **fixed** (0.33.0)

PDF.js notes where the reader is on the next scroll event, and a zoom returns to what it noted.
`tzPdfZoom` now has it note the place first.

### The status bar ran off the right of a one-column window — **fixed** (0.33.0)

Nothing on it had a length limit, so a long file name or heading pushed the zoom and the theme past
the edge. `FitStatusBar` (`TypoZen_StatusBar.cs`) shares the width: names shorten first, the longest
first; when they would be under 84 px, the counts step out. The file name, line, zoom and theme
always stay. The Scroll / Pages and column buttons were cut off the same way below about 600 px; they
now leave the row, and are in View > Layout. `tests/status-theme-app.mjs`.

### A theme chosen on a PDF was lost on a tab switch — **fixed** (0.33.0)

Since 2026-11-18 (`4659f0d`): the choice was saved only when the page sent its settings, and a PDF
page's settings are ignored. The window now saves the theme itself when it is picked
(`SaveThemeChoice`), for every kind of tab. An image kept whichever theme the last tab had; it now
uses the documents'. `tests/status-theme-app.mjs`.

### One tab's figures could land on another — **fixed** (0.33.0)

Each page sends its counts in its own time. A long PDF, counted seconds after it opened, put its words
and pages on the document switched to meanwhile, **and marked that document's unsaved changes as
saved**. `OnPageMessage` now drops counts, headings and progress from a page that is not on screen, and
opening a PDF or a book clears the last tab's figures. The sidebar button had the same fault: it stayed
lit over a document after a PDF with its outline open. `tests/status-theme-app.mjs`.

### A new tab could open out of sight — **fixed** (0.32.1)

Once the tabs no longer fitted the strip, it never scrolled to the active one, so a new tab
sat past the right end until the arrows or the wheel brought it in. `ScrollActiveTabIntoView`
found the chip by its shape, and the accent line added in 0.12.7 changed that shape. It now
uses the list of chips, and scrolls only when the active tab, the tab count or the width
changes, so a save does not pull the strip back while other tabs are being looked through.
`tests/tab-strip-paint-app.mjs` opens 24 tabs and looks for the last.
### Saving a long file as it opened could drop spaces — **fixed** (0.32.0)

A file of 800 lines or more is shown as plain text first and formatted a moment later. A save in that
moment compared a line with its formatted self and wrote it without its leading spaces, if it began
with code. There since at least 0.29.2; found by the full gate reading this file. The save now compares
like with like (`blockHtmlToMarkdown`); checked in `real-files-properties-browser`.

### The cursor moved when the view changed — **fixed** (0.31.0)

A click after "Scanned pages are read." on line 209 of the README, then Source, put the cursor on
line 203; back in Preview it stayed there (Ed, 2026-12-23). A switch keeps the line at the top of the
view in place, and gave that line the cursor too. From Pages it was worse: Source opened at line 1,
view and cursor, because turning Pages off afterwards measured the hidden Preview. The cursor or
selection now goes to the same character, in every layout, and also when columns or Pages change.
Test: `caret-browser`.

### The Library lost covers and titles of online-only books — **fixed** (0.31.0)

Choosing another books folder and then the first again deleted every cover (Ed, 2026-12-23: 148).
The scan kept one folder's list and removed any cover it did not name, and an online-only (OneDrive)
book is never opened, so nothing could be read again. The same happened when OneDrive made a book
online-only, and after a scan in Privacy Mode. Now `library.json` also keeps books read in other
folders (`elsewhere`), what was read is kept when a book goes online-only, and a scan starts from
the saved list. A book that has never been on this PC still shows its file name and a drawn cover;
**Get missing covers**, on the Library's top row while there are any, downloads each one, reads it and
makes it online-only again. Tests: `library-keeps-app`, `library-covers-app`.

### The mouse wheel did not scroll a PDF's outline in Pages — **fixed** (0.31.0)

Over the sidebar the wheel turned the PDF's pages instead (Ed, 2026-12-23). The PDF's wheel handler
took every wheel in Pages; it now leaves the sidebar and the panels alone, by the same test the book's
does (`tzKeepsOwnWheel`). Test: `pdf-sidebar-wheel-app`. Found with it: after the Library, the sidebar
button's tooltip over a PDF still said it was not available.

### Theme and voice could not be reached in ZenMode — **fixed** (0.31.0)

They were only on the status bar and in the menus, and the bar hid again before the pointer could
cross the window to it. Theme is in View and the voice in File > Read Aloud, at the top of the window or by Alt+V and Alt+F.
Test: `menu-bar-app`.

### TypoZen stayed running about 5 seconds after its window closed — **fixed** (0.30.3)

In 3 of 12 closes (0.30.2, and 0.30.3 before the fix) the window went at once but the process stayed
about 5 seconds: `ExitProcess` lets every loaded DLL clean up, and one last thread waited there.
Nothing was at risk, as everything is saved before that point. `Program.EndProcess` now ends the
process outright. If it comes back, time it from outside: the exit code is set long before the
process is gone.

### A heading could be cut across two printed pages — **fixed** (0.30.3)

Printed from Scroll, a heading of two lines could end one page and start the next. Pages kept
headings whole and with their text; the print rules now do so in every layout.

### Slower and Faster did nothing while a SAPI voice was speaking — **fixed** (0.20.20)

The speed label changed, and the paragraph already being spoken kept its pace. A SAPI prompt does not change speed after it has started. That paragraph is now spoken again from the start at the new speed, and the pace is the labelled multiplier from ×0.5 to ×2. A Windows.Media voice still takes the new speed from the next paragraph.

### A short table had no right edge — **fixed** (0.20.19)

The last column and the last row draw no outer line, because the rounded frame is that edge. The frame stretched across the page, so a short table ended in the empty margin and looked open on the right. The frame now sits on the grid and stops at the page, so a wide table still wraps instead of scrolling. Same drawing for a table already in a file and one just inserted.

### The caret could not leave a table — **fixed** (0.20.18)

Arrow Down on the last row, and a click on the table border or in the empty page under it, left the caret in the table block but outside every cell. Letters typed there were drawn on the border and dropped on the next save, because a table serializes only its cells. Arrow Down on the last line and Arrow Up on the header line now move to the paragraph after or before the table, creating one when it is missing. A click in that gap does the same. Enter inside a cell still does not split the table. Text that had already been typed in the gap is kept as that paragraph. Guarded by `tests/tables-browser.mjs` and one case in `tests/key-smoke-browser.mjs`.

### Bold across lines, Ctrl+B in a code block or table, Enter and paste across table cells — **fixed** (0.20.16)

Found by `selection-attack.mjs` on seeds the gate had not run, and by reading its saved text
(it counted words, which none of these lose):

- **Bold / italic / strike over several lines** wrote `****Focus:** rest**` on a line that
  starts bold, `> **[!WARNING] Title**` on a callout with a title (no longer a callout),
  `- **bold text**` into an empty list item, `**![alt](pic)**` round a picture, and in Source
  put `**` into the code inside a fence. Each line is now toggled as text: every word marked
  takes the mark off, otherwise it goes on, and a result is used only if it shows the same
  words (`wholeLineInlineFormat` in `04-lists.js`). Lines with no words, callout marker
  lines, picture lines and code are left alone.
- **Ctrl+B / Ctrl+I with the caret or a selection in a code block or table** changed nothing
  but left the whole block selected, so the next letter typed replaced the code block or the
  table. The selection is now left as it was.
- **Enter, or a paste, over a selection that crosses table cells** removed the cells
  themselves: what was left of the row moved a column to the left, and a paste of several
  lines cut the table in two. Cells are now emptied and stay in their columns, as Delete
  already did.
- **A paste straight after a cut that ran out of a table's last cell** went after the row's
  closing `|` and broke the table. It goes into a cell.

- **Text typed or pasted after a selection that began at a code block's first character was
  lost.** With the code emptied the caret sat beside the empty `<code>`, the text went into
  the `<pre>` next to it, and the save read `<code>` alone. Typing over, Delete then typing,
  and paste all did it. The caret now goes inside the code and the save reads the whole
  `<pre>`. The text lands on a line after the emptied block.
- **Delete or typing from one list item into the next** joined the second item's marker in as
  words (`1. one 2. three`, `- a - [ ] b`). The marker of the joined line is dropped. A cut
  that ended inside a list item, or took its first word, and was pasted straight back doubled
  the marker the same way (`- [x] one - [x] two`); the paste keeps one.
- **After a cut that began at the start of a table cell** the caret, and so the next paste,
  went to the end of the cell before it. The cell the selection began in is remembered
  (`startCell` on the remembered selection).

- **Heading, quote, bullet, numbered and task formats destroyed code blocks and tables.** Over
  a selection that included one, or with only the caret in one, the block was run into a
  single line with a marker on each piece (`- ```js - code - ``` `, `## | a | b |`); rules,
  pictures and a callout's marker line got markers too. Those lines are now left exactly as
  they are and take no part in deciding on or off (`isInlineUnmarkableRaw` in `04-lists.js`);
  in Source, code inside a fence is skipped as well.
- **Quote or a heading on part of a list item, quote or heading cut a word in two**
  (`1. T021 T022` gave `> T0` / `21 T022`): the split counted the marker as text. A line with
  a marker takes the format whole. Part of a plain paragraph still splits into three lines.

**Changed (Ed, 2026-11-14): bold marks what is selected.** Over several lines, bold, italic,
strike and code used to take the whole of the first and last lines. They now start where the
selection starts and end where it ends (`inlineMarksForSelectedLines`, `markRangeInLine` in
`04-lists.js`). One decision for the whole selection, as in Word: every selected word already
marked takes it off, otherwise it goes on everywhere. A selection inside one line that starts
in a link's text and runs past it no longer writes `****` onto the page.

**Changed (Ed, 2026-11-14): several lines pasted into a list item or quote are items of the
same kind**, as in Word. They used to leave the marker as words after the last pasted line
(`A` / `B- [x] item`). With `A`, `B` pasted:

| Caret | Before | Now |
|---|---|---|
| `- \|item` | `A` / `B- item` | `- A` / `- Bitem` |
| `- [x] \|item` | `A` / `B- [x] item` | `- [ ] A` / `- [x] Bitem` (the tick stays with its words) |
| `1. \|item` | `A` / `B1. item` | `1. A` / `2. Bitem`, the numbers below counting on |
| `> \|quote` | `A` / `B> quote` | `> A` / `> Bquote` |
| `- one\|two` | `- oneA` / `Btwo` | `- oneA` / `- Btwo` (as Enter splits an item) |
| `## \|Head` | `A` / `B## Head` | `A` / `## BHead` (Word would make `A` a heading too; not followed) |

Whole lines pasted at the very start of a table (caret in front of its first cell) go above
the table as lines. They used to be joined into that cell as one line, so a cut that ran from
the lines above into the table, pasted straight back, became one long cell. Anywhere else in
a table several lines still go into the cell as one line. Shown by `selection-attack.mjs`
(cut and paste back, "order changed"); no case of its own.

A pasted line that has its own marker keeps it. Whole lines -- a paste that ends in a line
break -- in front of an item still go above it as they are (`A` / `B` / `- item`). Guarded by
`keyboard-editing-browser.mjs` (preview), five cases that fail without the change.

Guarded by `selection-attack.mjs`: "table cell moved", "changed the words shown", "marked
words outside the selection", "a list marker became words", and for the list, quote and
heading formats "a code block, table, rule or callout line was changed" and "a word was cut
in two", each checked to fail with its fix taken out. Not guarded by a kept test: the lost text after an emptied code block (the
attack's typing check covers it only when a random selection starts at a block's first word)
and the cell the caret returns to.

### Duplicate `splitTableRow` shadowing across modules — **fixed** (0.20.15)

`04-lists.js` and `06-render-epub.js` both defined a top-level `splitTableRow`, causing `06-render-epub.js`’s pipe-unescaping version to silently shadow `04-lists.js`’s raw-preserving version during multi-block table splices. Renamed the `04-lists.js` helper to `splitRawTableRow` (`modules-selftest.mjs` `49/49` passing, `selection-attack.mjs` `88/88` passing).

### Enter, paste, and bold over selections across blocks — **fixed** (0.20.14)

Found by `tests/selection-attack.mjs` across 1-column, 2-column, and paginated Preview:
- **Enter over a selection** left the selected text in place on cross-block and single-block selections (including inside table cells). `onEditorEnterCapture` and `handleEnterAtBlock` now delete the selected range first and record one undo step.
- **Ctrl+B / inline formatting across raw blocks** wrapped fenced code blocks, tables, horizontal rules, and callout headers in `**…**`. `transformRawForFormat` and `applyFormatting` now leave structural blocks untouched.
- **Paste / typing across a callout** was silently refused because `selectionHoldsPicture` matched the callout’s `<svg class="tz-alert-icon">` icon, and pasting over a selection took 2–3 `Ctrl+Z` steps. Decorative UI icons are excluded, `paste` shares one undo step with its cross-block delete, and `HistoryManager.beginEdit` refreshes caret-only top frames instead of pushing duplicates.
- **Multi-line paste over a selection in a code fence** saw a stale `data-raw` mismatch after `sel.deleteFromDocument()` and shattered the fence; `pasteIntoCodeFence` now reads the live `<code>` text.

### Enter before a space in a list item hid the space; typing over lines took two undos — **fixed** (0.20.11)

Enter at `W06| bullet` made `-  bullet`: the carried space sat after the marker, where
Markdown does not show it, and a letter typed next ran into the word (`-  Ybullet`, seen as
"Ybullet"). The marker brings its own space, so the carried text's leading spaces go
(`- bullet`). Found by `compare-release.mjs` against v0.20.0. And typing over a selection
across lines (0.20.9) needed two Ctrl+Z -- one for the letter, one for the deleted lines;
it is one step again. Guarded by `keyboard-editing-browser.mjs` (preview).

### Each PDF opened left a PDF.js worker behind — **fixed** (0.20.12)

`getDocument` made a worker per document and destroying the document did not end it, so
every PDF opened kept a worker, and its memory, for the rest of the session: nine workers
and over 1 GB after four round trips to a 536-page scanned PDF, even with a forced garbage
collection. The viewer, export and OCR now share one worker (`sharedWorker` in
`10-pdf.js`). Guarded by `pdf-worker-app.mjs` (1 worker after seven PDFs; 7 on 0.20.11).

### Memory still grew after the worker was shared — **halved** (0.20.13); image-PDF climb bounded after five opens (`pdf-memory.md`)

PDF.js 6 has no `PDFDocumentProxy.destroy`. The viewer's teardown called it, the throw was
swallowed, and each document stayed in the shared worker for the session. That is the growth
left after the worker fix: about 75–85 MB per round trip to the 536-page Dune Encyclopedia
(98 → 711 MB over eight), with both JavaScript heaps under 25 MB. Export and OCR already
destroy the loading task `getDocument` returns. That sends `Terminate` for the one document,
which is what frees it in the worker, and does not end the shared worker, because a task
that was given a worker does not own it. The viewer now does the same (`dropTask` in
`10-pdf.js`), and waits for it before opening the next PDF.

Measured on 0.20.13 (2026-11-14), eight round trips to the encyclopedia: total 405 → 759 MB
(0.20.12: 417 → 1,266 MB), the renderer about 37 MB per round (was 75–85), the worker heap
flat at 6–7 MB, event listeners flat at 299, GPU flat at about 160 MB. That
encyclopedia run was not repeated. What one renderer still does, and what
disposing it bounds, is below.

A 12-page generated image PDF, probed 2026-11-18 from the project tree (not the
installed 0.20.22), still grows after close while one renderer is kept:
GPU-process private bytes about 60–80 MB per round trip with about ten pages
drawn, four trips, no level-off. The encyclopedia was not opened again.

The app now opens that PDF on its own WebView and disposes the renderer after
five opens. On the same file, GPU private went 192, 227, 255, 270, 269 MB;
leaving the fifth dropped the renderer count from 2 to 1 and GPU private
eased to 258 MB; the sixth open painted in 537 ms at 251 MB. Installed
2026-11-18 as 0.20.23. Published in 0.20.24. One continuous scroll of a
single PDF is not capped. Detail is in `pdf-memory.md`.

### Not a problem: pdf.js errors when switching PDFs mid-render

Opening another PDF while one is still drawing throws `Cannot read properties of undefined
(reading 'pdfPage')` from the vendored viewer. The PDF shown afterwards is complete, and no
work keeps running (CPU back to idle within 3 s, 2026-11-14).

### Microsoft Online voices stopped working — **removed** (0.20.10)

Every request to Microsoft's read-aloud service (`speech.platform.bing.com`) was refused with
`403 Forbidden` at the WebSocket handshake (Ed's debug.log, 2026-11-14), so a chosen online
voice read nothing. The service now wants a different `Sec-MS-GEC` token; the only known
implementation is in the edge-tts project, which is LGPLv3, and the endpoint is undocumented
and changes. Ed's decision (2026-11-14): turn them off. `EdgeSpeechClient.Offered = false`:
no online voice is listed, Extensions has no online-voices row, a saved online voice moves
to a local one at startup, and any request for one (a narrator cast, say) is spoken with the
default local voice instead of nothing. The client is kept, switched off.

### Delete across lines lost the formatting of the two partial lines — **fixed** (0.20.6)

The joined line was built from what the reader sees, so bold, italic, code and links on
the first line before the cut and the last line after it were dropped -- a link lost its
address. `Start **bold words** one` … `End and [a link](…) two`, selected from inside
the bold to before the link, saved as `Start bond a link two`. Every cross-line Delete,
Backspace, cut and paste-over did it, in short files too. The lines are now joined as
Markdown and checked: if the result does not read exactly as the two kept parts, the old
join is used. The first line keeps its heading, list or quote marker, as in Source; a
selection from the start of a line keeps the last line whole. Tables and code blocks still
join as text. Guarded by `keyboard-editing-browser.mjs` (preview).

### A key after PageDown or the wheel went nowhere in a long file — **fixed** (0.20.6)

PageUp/PageDown scroll and leave the caret where it was. Once its line left the window
the caret was lost: a letter, Delete or Enter did nothing, and in 2-Col the caret was put
back into the wrong line (the 26th of the page window instead of line 26) by the restore
0.20.1 added for menus. An editing or arrow key now puts the caret back on its line,
bringing it into view, and then acts. Guarded by `keyboard-editing-browser.mjs` (large).

### Holding Shift+Down past the window lost the selection — **fixed** (0.20.6)

Rebuilding the window dropped a selection with one end outside it. It is now drawn to the
window's edge and kept whole (copy, cut and Delete use the whole), and Shift+Down goes on
extending it. Shown by a probe on a 3000-line file of mixed blocks; no suite case
reproduced it in 0.20.5, so none guards it.

### Shift+Down at the end of a paragraph selected only the blank line — **fixed** (0.20.22)

The blank line under a paragraph is its own block, and it draws as a gap of a few pixels.
Shift+Down from the end of the paragraph selected only that gap. The next paragraph was
not selected, and the next letter was written onto the paragraph above while the gap was
deleted. The words of the next paragraph stayed. From the end of a paragraph, Shift+Down
now selects the next paragraph. From the start of a paragraph, Shift+Up selects the
previous one. Typing replaces the selected paragraph, and one undo restores both.
Guarded by `keyboard-editing-browser.mjs` (preview). Shown in the project window on
Alpha / Beta / Gamma: the selection was the blank line plus Beta, typing Q left
`Alpha one two three.Q` and Gamma, and Ctrl+Z restored both paragraphs. Pages was
shown headless, not in that window.

### A paste ending in a blank line lost it — **fixed** (0.20.6)

Pasting text that ended in two line breaks kept one: whole lines cut with the blank line
under them came back without it.

### Delete from inside a line into a table lost the line's marks — **fixed** (0.20.8)

When one end of a cross-line delete is a table or code block, the join falls back to text.
The fallback also stripped the ordinary line's bold, italic, code and links: `Start
**bold words** one` deleted from inside the bold into a table saved as `Start boc d`. The
ordinary end now keeps its Markdown (`Start **bo**c d`); the table's remaining words still
join as text, as before. Guarded by `keyboard-editing-browser.mjs` (preview).

### A delete into or out of a table flattened the table into the line — **changed** (0.20.9)

A delete that ended (or started) inside a table joined the rest of the table into the line
as words. Ed's decision (2026-11-14): "like normal apps" (Word, Google Docs) -- nothing is
merged across a table edge. The line keeps its text up to the cut, with its marks; the
table stays a table; rows wholly inside the selection go; the row where the selection ends
keeps its shape with its selected cells emptied (the header stays, emptied, while the table
survives); from inside a table out, the rows before the start stay. A code block the same:
the block stays and only its selected code goes. Typing over such a selection is Delete,
then the letter (it was left to the browser, which deleted the lines and left the table).
Guarded by `keyboard-editing-browser.mjs` (preview).

### Part of a line copied as plain words, so a cut pasted back lost its marks — **changed** (0.20.7)

Copy and cut put a line that is only partly selected on the clipboard as the words shown,
while whole lines went as Markdown. Pasting a mid-line cut back lost the bold or link at
its ends; a cut from inside bold pasted back made the rest of the line bold. Ed's decision
(2026-11-14): part of a line copies as the Markdown of that part (`**ld words** and
[a link](…) he`), one rule for whole and partial lines. Pasted into another app, a partial
line now shows its `**` as whole lines always did. A one-line paste keeps its own marks
instead of taking the caret's, and marks either side of a join merge (`**os**` +
`**car**` is `**oscar**`). Tables and code blocks still copy their words. Guarded by
`keyboard-editing-browser.mjs` (preview).

### Shift+PageDown and Shift+PageUp did not select — **changed** (0.20.7)

PageUp/PageDown scroll and leave the caret; Shift was ignored. Ed's decision (2026-11-14):
they select a page, as in Notepad. The view scrolls a page and the selection's end moves
to what is then under the point it was at; at the end of the document it selects to the
end. PageDown alone still only scrolls. Guarded by `keyboard-editing-browser.mjs` (preview,
large).

### Not a bug: Shift+click inside one paragraph in headless Chrome

In headless Chrome a Shift+click in the same paragraph as the caret moves the caret instead
of selecting. In the app it selects (checked on the installed 0.20.9, 2026-11-14). Tests
that need a selection inside one paragraph use Shift+arrows.

### Not supported: Shift+click on a link

Chromium handles a Shift+click on a link itself (open in a new window) rather than
extending the selection. Not changed.

### Shift+click after scrolling a long file selected only the lines on screen — **fixed** (0.20.5)

Only part of a long file is in the page. Once the caret's line scrolled (or paged) out of
it, the browser moved the selection out of the text, and a Shift+click extended from there:
Delete took "Line " from the clicked line and left the rest, cut removed nothing and pasting
back added 52 lines, Ctrl+C copied the 50 lines above the click, and in 2-Col and Pages Delete
removed from the first line in the page window instead of from the caret. The caret is
remembered by line number, and a Shift+click whose anchor line is gone selects from there:
Delete, Backspace, typing, cut, copy and paste act on the whole range, Shift+arrows extend
it, and a click, a drag or Ctrl+A end it. Same in 0.20.1. Guarded by
`keyboard-editing-browser.mjs` (large).

Two fixes went with it. A long file's progressive repaint dropped a caret already placed in
a line it redrew to the start of that line, so after Delete over such a range the next key
landed there. A multi-line plain-text paste lost a space at either end (`Line ` pasted back
as `Line2000`); it keeps them, as a one-line paste does.

### A paste of several lines into a table cell broke the table — **fixed** (0.20.4)

The lines were split into blocks, cutting the table at the caret: `| ap |  |X` / `Y| ple |`,
or extra header rows when the caret was in the header. A cell holds one line, so the pasted
lines now go into the cell separated by spaces; a `|` in them is escaped, as in a one-line
paste. Pasting rows as new table rows is not supported. Wrong since at least 0.19.0.
Guarded by `keyboard-editing-browser.mjs`.

### A paste of several lines at the start of a bold-first line wrote "****" — **fixed** (0.20.3)

`**The Focus:** text`, `## **Big** head`, `- **Task:** two`, `> **q** text`: the caret sat
inside the bold, so cutting the rest of the line left an empty bold behind. It saved as
`****`, and a heading, list or quote marker then went onto the pasted line instead of
staying on its own. Wrong since at least 0.19.0. Empty formatting is dropped before the
split. Guarded by `keyboard-editing-browser.mjs`.

### A paste of several lines inside a code block broke the fence — **fixed** (0.20.3)

The lines were split into blocks, closing the fence at the caret and leaving
`` ``` line ``` `` behind. A multi-line paste in a fence now goes into the code at the caret.
Wrong since at least 0.19.0. Same test.

### After a cut or Backspace across lines the caret went to the start of the line — **fixed** (0.20.3)

The text was right; the caret was then moved to the line's start 20 ms later by the reload's
sticky-line restore, so the next letter or paste landed in the wrong place. The restore keeps
a live caret, and otherwise uses the cut point. Wrong since at least 0.19.0. Same test.

### Enter in the middle of a list item, or on an empty one — **fixed** (0.20.3)

`- one|two` gave `- one` and a plain `two`; it now gives `- two` (ordered lists number on,
a task starts unticked). Enter on an empty item kept adding bullets; it now ends the list,
as Source already did. Shift+Enter still gives a line without a marker. Same test.

### Clear search moved the caret to the start of the line — **fixed** (0.20.3)

New in 0.20.2: the notice's **Clear search** went through the sidebar's clear, which puts the
caret at the start of the reading line. It now goes back where it was. Guarded by
`find-browser.mjs`.

### Copy, then a click, then paste wrote nothing — **fixed** (0.20.2)

Selecting several lines and copying, then clicking somewhere else, left that selection
stored. Paste treated the click as a dead selection, deleted those lines, and wrote the
copy back over them, so the page looked unchanged and the caret jumped to the end of the
old selection. A caret in the editor drops that stored selection. The paste lands at the
caret, and the caret sits just after the pasted text. A whole-block copy still has no
extra blank line. Guarded by `paste-browser.mjs`.

### Cut with only a caret deleted the character before it — **fixed** (0.20.2)

Ctrl+X with nothing selected deleted the previous character and copied nothing. A caret
cut now does nothing. A real selection still cuts. Same test.

### A paste at the start of a heading, quote, or list ate the marker — **fixed** (0.20.2)

A multi-line paste at the start of `## Heading`, `> Quote`, `- item`, or `- [ ] task`
glued the marker onto the first pasted line. The marker stays on the original line.
Pasting into the middle of a list item still keeps the first half. Same test.

### Search mode gave no sign it was on — **fixed** (0.20.2)

Once a search has matches, Up and Down step through them even when the sidebar and the
Find bar are both closed. A notice stays at the top of the page until **Clear search**.
On a paginated layout it also says Left and Right turn the page. In Source it only says
search mode is on, because the arrows still move the caret. Escape in the document does
not clear it. Guarded by `find-browser.mjs`.

### File > Save took the caret — **fixed** (0.20.1)

Alt+F, S (and any menu) moved keyboard focus to the menu. Chromium then dropped the
selection, so after Save the caret was gone until a click. Closing the menu puts focus
back on the editor and restores the caret, in Preview and Source. A paste with no live
caret uses that same memory. Find keeps the cursor when it was the thing opened. A live
caret is not moved. Guarded by `caret-browser.mjs`.

### File > Save gave no sign the file was written — **fixed** (0.20.1)

Saving a document that was already clean left the status chip on Saved, so the keypress
looked like it had done nothing. File > Save and Ctrl+S now say so: "Saved just now" on
the status bar for a couple of seconds, or "Saved · filename" on the page when that bar
is hidden (Zen Mode, or the status bar switched off). The Saved / Unsaved chip is left
alone. Autosave does not say it. Guarded by `window-browser.mjs` for the page note.

### A book's stylesheet could move the page — **fixed** (0.7.10–0.7.11)

Zones of Thought's `body { margin: 0 1.5em 0 1em }` landed on `#editor`, the element that
is the page, and pushed the right column of every spread off the window whatever View >
Margins said. It was a class, not a book: 36 of 148 library books put layout on the page
this way, and 49 had rules that escaped the book into the application (rules inside
`@media` were never scoped). Book CSS is now parsed by the browser and rewritten through
an allowlist (`applyBookStyles`): the page takes text properties only; elements inside the
book take text properties and bounded box properties; the app's `.block` boxes take
nothing. Inline `style=""` goes through the same allowlist. Guarded by
`book-browser` (a hostile stylesheet).

### No book's embedded fonts ever loaded — **fixed** (0.7.13)

Three faults in a row. The book host was mapped `DenyCors`, and a font is always fetched
in CORS mode, so none of the 18 library books with `@font-face` got their fonts (images are
not CORS requests, which is why nothing else looked wrong). Fonts EPUB obfuscates
(`META-INF/encryption.xml`, IDPF and Adobe schemes) were served still scrambled
(`RestoreObfuscatedFonts`, on extraction). And a stylesheet's `url()`s were resolved
against the OPF folder instead of the stylesheet's own, so `Styles/x.css` asking for
`../Fonts/a.ttf` looked outside the book (`cssDirs` in the payload).

### Sibling rules and tables in books — **fixed** (0.7.13)

Each top-level element sits alone in a `.block`, so Blindsight's `p + p` indent and The
Churn's `h2 + p` never matched, and `p:first-child` matched every paragraph. Sibling rules
between top-level elements are translated across blocks, a leading `:first-child` means a
chapter's first element, and positions are never claimed for a top-level element. A book
table is capped at its column and its cells may break anywhere (a Zones of Thought table
was 337px in a 290px column). Guarded by `book-browser`.

### PDF selection painted twice, and on line breaks — **fixed** (0.7.12)

PDF.js's own selection painter stacked with the theme's, and the theme's rule painted the
text layer's line breaks, a dashed column at the page's left edge.

### A PDF tab forgot its columns and Pages — **fixed** (0.7.11)

The PDF viewer held its layout in page memory, shared by every PDF tab and lost on
restart. `DocTab.Scroll` beside `Columns`, saved in the session and sent with `load_pdf`.
Guarded by `pdf-layout-restore-app`.

### Keyboard shortcuts did nothing while typing — **fixed** (0.5.7)

Ctrl+S, Ctrl+Shift+S, Ctrl+N, Ctrl+O, Ctrl+P and F11 were handled only by `Window.KeyDown`,
which never sees a key while the editor has focus: the WebView's HWND belongs to the browser
process, so the key goes to the page and nowhere else. Save therefore worked only after
clicking outside the text. The page now forwards them (`save_shortcut`, `shortcut:*`) and the
host runs them on the next dispatcher turn -- called inside the WebView's message callback,
saving read nothing from the editor and silently wrote nothing. Ctrl+Shift+D also sat on the
`else` of the Ctrl check, so it could not run at all. Guarded by `save-shortcut-app` (app
tier). A host-side key filter does **not** fix this; that was tried and measured to do nothing.

### Menus offered what the tab could not do — **fixed** (0.5.7)

On a book or in Reader, Undo/Redo/Cut/Paste/Spelling were live and Insert Table stayed bright
(the lock list named `tableMenu`, which does not exist; the button is `btnTable`). On a book,
PDF, image or media tab, Save and Save As are disabled by design (books and media tabs are
read-only in TypoZen; Export as HTML is also disabled on PDF, image and media tabs).

### Book links unreadable on dark themes — **fixed** (0.5.6)

Dune's stylesheet sets its contents links `color: blue` (`#0000FF`): about 1.7:1 on a dark
theme. Links in the editor now take the theme accent. A book link has no `href` when shown
(06-render-epub.js moves it to `data-book-href`), so a rule on `a[href]` matched none of them
-- 0.5.5 shipped that and changed nothing.

### Backspace at the top of a later page did not join the line above — **fixed** (0.17.1)

Two-page Preview shows one range of a long file. Backspace at the start of that range
looked for the previous line on the page, found none, and did nothing. The line above
is in the document. Backspace now joins onto it and shows that line. Delete at the end
of a range pulls the next line up the same way. The first line of the file and the last
line still have nothing to join. Guarded by `edit-lines-browser.mjs`.

### Delete at the end of a long file added a space — **fixed** (0.17.2)

In scrolling Preview, a file of 2,000 lines or more is mounted as a window, with a spacer
after the last line. Delete at the end of the last line has nothing to pull up, so it went to
the browser, which merged a space in from the spacer: the file was saved with it. The last
line now ignores Delete. Guarded by `edit-lines-browser.mjs`; the wider class (editing
a long file in every layout and position) by `long-edit-sweep.mjs`, run on demand.

### A link and `_italic_` in one paragraph broke the link, and an edit saved it — **fixed** (0.17.10)

Preview's emphasis rules ran over the link HTML it had just made, so the underscore of
`target="_blank"` opened an `_italic_` (or `__bold__`) later in the same paragraph, and a `_`
or `*` inside a URL could do the same. The paragraph showed `blank">` before the link text,
and typing anything in it saved the damage to the file:
`See [blank">the docs](https://x.y/z) and _soft text.` -- or, with `_` and `*` in the URL,
an `<em>` tag inside it. `*italic*` alone was safe. Links and pictures are now set aside while
emphasis runs, as code spans already were. Files edited in Preview before this could still
carry the damage: look for `blank">` in link text. Guarded by `format-text-browser.mjs`.

### Pasting at the end of a long file in two-page Preview overwrote the start — **fixed** (0.17.1)

A page window is one range. After a multi-line paste, the blocks on screen were numbered
0, 1, 2. The paste's undo snapshot then wrote that page into the start of the file, and
the later lines of the paste landed in the middle. A page window's indices are left
alone; `shiftMountedModelIndices` is what moves them. A missing index no longer rebuilds
the model from the mounted range. Guarded by `paste-browser.mjs`.

### Several lines pasted inside a line — **fixed** (0.16.32)

A multi-line paste in Preview never split the line at the caret: a whole line pasted at the
start of another ran into it (`unoalpha`), and one pasted mid-line came out in the wrong order.
Plain text that began with a line break lost it to a trim added in 0.2.36. Guarded by
two cases in `keyboard-editing-browser.mjs`.

### Windows-1252 notes opened as damaged UTF-8 — **fixed** (0.16.31)

From 0.14.3, a file with fewer than ten non-ASCII bytes that were not UTF-8 -- "café", Word's
curly apostrophes -- opened with U+FFFD in their place, and saving wrote that over the original.
Damaged UTF-8 now needs real UTF-8 in the file; a file still read that way asks before the save
that would write U+FFFD. Guarded by `tests/save-format-app.mjs`.

### Pasting into a line — **fixed** (0.5.5)

A paste lost its own leading and trailing spaces, and `**bold**` pasted into bold text saved as
unnestable `**a **b** c**`, showing stray asterisks. Guarded by `paste-browser`.

### A book opened on the other tab's page — **fixed** (0.2.49–0.2.51)

One symptom, three causes, each hidden behind the one before, which is why it survived
several rounds of fixes that were each correct as far as they went:

1. **Scroll offset (0.2.49).** `loadBookPayload` never reset `editor.scrollLeft`, and the
   page number is `scrollLeft / stride`, so a book with no remembered position opened on
   the previous book's page *number*, whatever either book's length.
2. **Pending resume (0.2.50).** The jump to a remembered block retries for up to ~5s and
   jumps again 700ms later; nothing cancelled it when another document arrived. A tab
   switch under a second landed the next book on the previous book's block.
3. **Stale reading anchor (0.2.51).** `_readingAnchor` was never cleared. A book opened at
   a remembered block overwrote it, so only a book on page 1 kept the previous book's —
   and the next remount (`set_column_mode`) moved it there. Showed as Hilldiggers on its
   cover coming back at Prador Moon's exact line.

`cancelResumeAt()` (which also calls `forgetReadingAnchor()`) runs beside
`cancelPositionReport()` on every document-replacing host message. Confirmed in the app by
the reader who reported it. Guarded by `typing-browser` (~12s, headless), which fails
all three cases on 0.2.48 and the third on 0.2.50.

Every message about the document on the page carries its number (`postAboutDocument`, 03-shell.js), and the host drops
one about the last document (`AboutShown`). Until 2026-12-27 only the place did: a late word count marked the unsaved
text of the tab just opened as saved. When measuring anything here in two-column mode, read the
`.page-num` spans individually: the indicator's `textContent` runs pages 9 and 10 together
as `910`, and that produced two false reproductions.

### Book text unreadable on dark themes — **fixed** (0.2.49)

Hilldiggers' stylesheet sets `color: black` on its paragraph classes. `applyBookStyles` now
drops neutral `color` / `background-color` / bare-colour `background` declarations (black,
white, greys) so the theme decides; coloured declarations stay. Inline `style=` in a book's
markup now goes through the same rules (0.7.11).

### Source search highlighting jumped to the wrong place — **fixed** (0.2.30)

The mirror that paints hits on a `<textarea>` scrolled by hard-line-index /
line-count × scrollHeight. Wrapped paragraphs are many visual rows, so Search
landed far from the match. It now paints first, then scrolls so the current
`<mark>` is in the textarea viewport. Wrap width follows `clientWidth` (not the
scrollbar box). `source-browser` asserts a late jump is on screen.

### F1 / Help → Syntax & Shortcuts did nothing — **fixed** (0.2.28)

The empty-tab hint and the Help menu advertised F1. Only F7/F8/F9 were bound in
the page. `Window.KeyDown` has F1, but that event never runs while the editor
WebView has focus, and disabled Chromium accelerator keys can swallow F1
(browser Help) before page JS. The key looked dead.

**Now:** page JS binds F1 next to F7/F8/F9; the host key filter posts
`cmd:help_syntax` the same way it posts Ctrl+Z. The overlay **opens** (does not
toggle, so a page+host double-fire cannot close it). CSS `.open` wins over
`[hidden]`. `scratch-help-app` presses a real `{F1}` into the window.

### New-tab placeholder was real document text — **fixed** (0.2.27)

New Tab loaded `# Untitled Document` / `Start typing here...` as markdown.
The CSS hint lived on `.block::before`, which is the 10px bookmark gutter
(`width:10px`), so the sentence painted one glyph per line. Chromium
`innerText` includes `::before`, so a tab switch saved that string as the
file — including after the user had deleted it. Selection drags on that
rail also jumped from the start of the document.

**Now:** new documents are empty. The hint is an overlay on
`#editor-wrapper`, `pointer-events: none`, not in the block. `getBlockRaw`
does not prefer `innerText` over empty `data-raw`.

### Ctrl+B on a PDF formatted the hidden document — **fixed** (0.2.26)

`SendMsg` gated `cmd:` on a native tab but not `fmt:` / `export_html`. The
host key filter posted `fmt:bold` at the editor WebView sitting behind the
PDF, so a chord on a picture dirtied the markdown you were editing.

**Now:** those messages are refused while the native surface is showing;
the filter does not swallow the chord (the viewer can have it).
`native-surface-app` asserts Ctrl+B leaves the hidden document clean.

### Seeking into a very large book looked hung — **harness, not a hang**

`epub-open-app` stalled on the 45,486-block Xeelee omnibus. Isolated,
`goToModelBlock` into the middle is ~120 ms and windowing mounts 800 blocks.
The red run was stacked CDP evaluates (`evalPatiently` abandoning an in-flight
remount and sending another) plus Matter's throwaway-profile session leaking
into the Xeelee relaunch. Suite now passes both books (93/0). Do not raise
`protocolTimeout`.

### Search jumped to the wrong place when a match had no DOM range — **fixed**

Image-only path matches and other no-text-node hits used to fall back to `ranges[0]` and
scroll to the first mounted highlight (often the top of the document).

**Now:** `highlightModelMatchInMountedDom` only scrolls when `currentRange` names this
match. Image-only hits navigate via `ensureModelBlockVisible` / page map and never use
the text highlighter. Status Ln is pinned after jumps (`pinStatusLineAfterJump` + sticky
preferred when focus is outside the editor).

### Marks list active row wrong in 2-col — **fixed**

Active row used “last mark ≤ top-left block,” missing marks on the right of the spread.
**Now:** prefer marks visible on screen, then list-click pin, then last-before.

### Preview not editable after leaving a book — **fixed**

`leaveBookViewForMarkdown` set `contenteditable` while mode was still Reader, then
flipped mode without re-enabling edit. **Now:** mode first, then
`setEditorEditable(true)` for Preview; `applyViewState` re-syncs editability.

### Marks unresolved after reopen — **fixed** (re-verify if seen)

Load-order / fingerprint / hint handling for marks across book open and Marks tab.

### Tab after undo (list indent) — **mitigated**

Clear format freeze on undo/redo; list Tab prefers live selection.

---

### Select All copied the window, not the document — **fixed**

`Ctrl+A` selects the editor's *contents*, and under virtualisation those are a window: 54
blocks of 3767. `selectionToPlainText` walked the mounted blocks, so Select All + Copy put
**2,797 characters of a 205,842-character document** on the clipboard — one per cent,
silently. **Now:** a whole-editor selection over a partial DOM is answered from
`DocumentModel`. The `text/html` flavour is omitted in that case rather than fixed, so no
rich target can take the window while the plain text carries the document.

### Print produced a fraction of the document — **now prints whole**

Chromium prints the DOM, so `Ctrl+P` on a long document made a PDF of roughly what was on
screen, with nothing to indicate the rest was missing. Worse than a skipped paragraph: it is
an artefact you keep and may send on. It was then refused outright, which meant no novel and
no large Markdown file could be printed at all.

**Now (0.11.0):** the host asks the page for a whole copy first (`tzPreparePrint`, 03-shell.js):
every block built from the model, beside the live editor and carrying the same id, so every
`#editor` rule and the book's own stylesheet apply unchanged. It is hidden on screen, and in
print the live editor is hidden instead; `afterprint` removes it. The live editor is never
touched, so nothing has to be remounted. Pictures in the copy are made eager and the host
waits up to 3 s for them. Measured: Pride and Prejudice (2,099 blocks) builds in ~100 ms and
prints 458 pages with its pictures; `large-scroll-mixed.md` prints 168 pages in Scroll and in
2-Col (`print-browser`). Above 20,000 blocks (an omnibus) Print still refuses and says
why. Still fails open: an unanswered probe prints what is in the page.

**Cut / Delete after Select All, and Export as HTML, used the window too — now fixed.**
`getAncestorBlock` stops at `#editor`, so a `selectNodeContents(editor)` range was not
treated as multi-block. Cut fell through to the browser: clipboard got the window, the view
blanked, the model survived. Delete after Select All was the same hole. Export as HTML
dumped `editor.innerHTML`. **Now:** a whole-editor selection copies/cuts/deletes via
`DocumentModel`, and export renders every model block. Guarded by `paste-browser`.

---

### Turning a page silently skipped text — **fixed**

The worst defect found in this tree. Reading any long document in **Pages** mode, text was
lost at every 800-block range boundary, with nothing on screen to say a paragraph had gone.

A range's last page is usually partial, so its start offset (`index x stride`) lies past the
furthest the view can scroll. `PageGeometry.localCount()` treated that as "not a page you can
turn to" and dropped it — but `go()` had already been fixed to end that page at `maxScroll`
so its tail shows flush right. The page was reachable; nothing was ever allowed to ask for
it. The view stopped at the last whole boundary and everything from there to the end of the
range was never painted.

Measured on `tests/large-scroll-mixed.md`, 2-column, over 200 spreads: **16px lost 16 blocks
across three boundaries** (7, 1 and 8); 18px lost 8 across one. The default font size was the
worse case, so this was not an exotic configuration.

**Now:** the count is the content, and `localIndex()` answers from the scroll position — being
parked at `maxScroll` *is* the last page. That keeps the reader from being stranded on it,
which is what the dropped-page clamp had been guarding against. Guarded by
`page-turns-app`, which walks spreads and asserts no gap in the blocks actually painted.

---

### Hover paint erased bookmarks — **fixed**

The hover cue and the bookmark were both drawn as an inset left `box-shadow`, and the
hover rule was written more specifically, so mousing over a bookmarked paragraph in
Preview swapped its amber edge for the accent one. In Reader the "hover off" rules used
`box-shadow: none !important` / `background-color: transparent !important`, which erased
the bookmark rail *and* the arrival wash on whichever paragraph the pointer rested over.

**Now:** the gutter holds one ribbon beside a marked paragraph's first line, owned by
bookmarks, and nothing appears on hover (0.7.4 removed the hover preview and its View menu
item: the gutter click it previewed had gone in f673fc2). Nothing in that lane uses
`!important`.

---

## Preferences (not bugs)

- Search and Marks jumps share **`flashMarkFocus`**: a brief wash in the theme's text colour
  (`--arrive-bg`), not the marks' colour.

---

### The selection popover sits on the text it is about - **fixed** (0.3.5)

Selecting a word near the top of a document raised the bar *above* the selection, covering the text. Selecting near the bottom put it below, off screen. It frequently overlapped the selected line itself.
This was caused by the native `host-zoom` CSS scaling not being canceled out correctly in the JavaScript absolute positioning logic, inverting the coordinate math.
The bar was also redesigned into a 3x2 grid with new icons, a "Read from here" button, and automatic layout flipping when it expands the dictionary body.

## If something still feels wrong

1. Reproduce once and look in `debug.log`.
2. Prefer a new entry here over reopening a “fixed” section without evidence.
3. Page-number drift on first pass through a huge book is the product limit above, not a
   regression of mark resolve or search jump.
