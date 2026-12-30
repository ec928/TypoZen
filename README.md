# 🧘 TypoZen: ePub & PDF Reader, Markdown Editor
**Write in the morning, read in the evening, in the same quiet window.**

TypoZen is a beautifully simple, distraction-free app for Windows that combines a seamless Markdown editor with a proper ePub reader and a full PDF reader.

Whether you're drafting a new note or settling in with a good book, TypoZen gives you a calm, clean space to do it. It opens your `.md`, `.txt`, `.epub`, `.docx` and PDF files—as well as code, markup, images, and media—and remembers exactly where you left off in your documents and books.

**Privacy-first and completely free.** There are no accounts, no sign-ins, and no tracking or telemetry; it just opens straight into your document. TypoZen goes online only for things you turn on yourself: downloading an extension, or Smart Cast with your own Google Gemini key. Turn on neither and it makes no network request at all.

*(For the technically curious: Under the hood, TypoZen is a lightweight, native Windows app built with WPF and WebView2, offering both a live block-based preview and a Source mode built on CodeMirror 6 for Markdown and code.)*

---

## Get TypoZen
**[Install from the Microsoft Store](https://apps.microsoft.com/detail/9NGKCK27GTS1)** (Recommended)  
The easiest way. It installs cleanly, updates automatically, and gives no security warnings.

**[Run the installer](https://github.com/ec928/TypoZen/releases/latest)**  
Download `TypoZen-Setup-<version>.exe`. A standard Windows installer that doesn't require administrator privileges, making it perfect for locked-down work machines. You can optionally associate it with `.md` and `.epub` files.

**[Download the portable zip](https://github.com/ec928/TypoZen/releases/latest)**  
Just unzip and run. Nothing is installed, and it leaves no trace outside your user profile. Great for running straight from a USB stick.

*Note on versions:* The installer and portable versions are unsigned, so Windows may show a "Windows protected your PC" warning on the first run (click "More info" → "Run anyway"). They also won't update automatically. The Store copy can sit alongside either of the others and keeps its own settings, themes, bookmarks and reading positions; the installer and the portable zip are the same build, so those two share one set of settings and only one of them runs at a time. See [Where it installs](#where-it-installs) and [Where your data is kept](#where-your-data-is-kept).

*Requirements: Windows 10 version 1809 or later, 64-bit. Requires the WebView2 runtime, which is already present on current Windows.*

## Highlights

### Writing
- **Preview or Source, your choice:** write in a live, formatted Preview, or in Source, a real code editor built on CodeMirror 6. The two lay text out alike, so the line you are on stays where it is.
- **Markdown without the fuss:** headings, lists, tasks, tables, emphasis and fenced code, formatted as you type.
- **Room to think:** Focus mode dims everything except the paragraph you are on, Typewriter scroll keeps your line centred, and ZenMode hides the interface until you reach for it.
- **Big files, no waiting:** a novel-length manuscript (200,000+ characters) scrolls like a short note, and Find still searches every word. Source opens multi-megabyte files and code too: HTML, CSS, JSON, JavaScript, C# and more, in your theme's colours.
- **Spelling as you type:** misspellings are underlined in Preview and Source; select a word for replacements.
- **Save, export, print:** saves that never leave a half-written file, standalone HTML export, and Print / PDF.

### Reading
- **Your book library (`Ctrl+L`):** a pinned Library button at the far left of the tab strip, or **View → Library**, opens a cover-art browser of your ePub and PDF folder—grouped by **Authors**, **Series**, or **Books**—with live multi-word filtering (`Ctrl+F`), **Sort by** (name, count, recently read, recently added), A–Z quick jump, cover density options, and subtle reading progress bars on book covers. Books that are online-only in OneDrive show a drawn cover until **Get missing covers** reads them. Your files stay untouched on disk.
- **A proper ePub reader:** turning pages or a true two-page spread, with the book's own styling and contents, and your place remembered.
- **Word documents (`.docx`), natively:** opens modern Word documents read-only without Office installed—on pages laid out as Word lays them out (Print Layout), or read like a book in your theme (Reader mode)—preserving headings, lists, tables, images, links and footnotes, with clean copy-and-paste, search, outline navigation and Read Aloud in Reader mode.
- **A full PDF reader:** spreads, selectable text, Find and Search, forms, highlights and notes, plus local text recognition (OCR) that makes scanned pages selectable and searchable on your own computer.
- **Dictionary and thesaurus, offline:** over 150,000 definitions and 110,000 synonym sets. Select a word to look it up and hear it said.
- **Search, marks and notes:** a search sidebar (`Alt+S`), plus highlights, notes and bookmarks that stay in place when the document changes.
- **Everything else, safely:** HTML, images and media open read-only and are never saved over.

### Listening
- **Read aloud anywhere:** select a passage, or just press Read aloud to hear any document, ePub or PDF in any voice installed in Windows. A floating reading bar gives you pause, previous and next paragraph, the voice and the speed.
- **Natural neural voices, offline or online:** install Kokoro for 28 natural US and British voices that run locally on your PC, or switch on Microsoft's online natural voices.
- **Full-cast audiobook narration (experimental):** with an NVIDIA graphics card, the local Breeze and Qwen narrators let you design or clone voices, give every character in a book a voice of their own, and direct delivery with emotion cues.

### Make it yours
- **25 themes and five bundled typefaces:** Inter, Literata, Merriweather, Source Sans 3 and JetBrains Mono, or build your own palette with Customise Theme…
- **Picks up where you left off:** your window, tabs, theme and reading positions come back next time.
- **Private by design:** no account, no telemetry, and nothing sent anywhere unless you turn on an online feature. Privacy Mode stops TypoZen remembering what you open.

Everything optional (more voices, the narrators, a 1.3-million-word dictionary, voice transcription) installs from **File → Settings → Extensions**, and removing one takes away everything it added.

**Contents:** [Writing & editing](#writing--editing) · [Reading & research](#reading--research) · [Looking a word up](#looking-a-word-up) · [Reading aloud](#reading-aloud) · [Files & export](#files--export) · [Themes & typography](#themes--typography) · [Data, privacy & network](#your-data-privacy--network) · [Extensions](#extensions) · [Narration with Qwen & Breeze](#narration-with-qwen-and-breeze) · [Keyboard shortcuts](#keyboard-shortcuts) · [Architecture & tech stack](#architecture--tech-stack) · [Licence](#licence)

---

## Writing & editing

### Dual-mode editing
- **Live Preview** — block-based WYSIWYG (headings, lists, tasks, tables, code fences, GFM callouts / alerts, emphasis)
- **Source Mode** — the raw Markdown/text, highlighted in your theme's colours. Code blocks and markup files (CSS, HTML, JSON, C#) are automatically syntax-highlighted. Built on CodeMirror 6 for massive-file performance.
- Switch with the **Mode** control on the toolbar (Source / Preview / Reader); the lit segment is the **current** mode
- **Sticky mode switching** — the line at the top of the screen stays at the top when you toggle, for both the status readout _and_ the scroll position. Source and Preview lay a line out alike (same margins, width and spacing), so text does not shift between them
- **Large code files** — a 2.2 MB HTML file with a 356 KB line opens in Source and reaches that line in a fraction of a second; code is not spell-checked
- Source uses the **active theme font** (pick a **(Mono)** theme if you want monospaced source and preview)

### Large documents
TypoZen opens Markdown of any size in Live Preview.
- **Virtualized Preview:** For massive files, TypoZen mounts only what is on-screen, keeping scrolling perfectly smooth without dropping your reading place.
- **Raw Performance:** `.txt`, `.log`, and `.csv` files open natively in Source mode for raw Notepad-class performance.

### Writing tools

#### Find & search
- **Find & Replace (`Ctrl+F` / `Ctrl+H`):** Searches the entire document model instantly, even virtualized off-screen sections.
- **Live Match Highlighting:** All search matches are highlighted concurrently in both Source and Preview modes.
- **Search Sidebar (`Alt+S`):** Results as you type, one for each line that has a match: the line number (the page in a PDF, how far through in a book), then what it says, with every match picked out. The match you are on is solid in the list and in the text. **Match case** and **Whole word** toggles. Remembers your last 8 searches across all sessions.
- **Search mode** (a live result list — sidebar need not stay open): **Up / Down** step previous / next match with eyes on the text; **Left / Right** turn the page when the layout is paginated. The status bar says search mode is on, which match you are on and what the arrow keys do, until you use **Clear search** there; with the status bar hidden (ZenMode, or View → Status Bar off) a small notice in the bottom corner of the page says it instead. Without results, Up/Down are normal (caret in Preview, page turn in Reader). **F3** / **Shift+F3** also step next/prev. In Source, arrows stay with the caret and the notice does not say otherwise.

#### Formatting
The **Format** menu (`Alt+O`) lists every formatting command with its shortcut, and **right-click** in a Markdown or text document opens the same commands where the text is, under Cut, Copy, Paste and Select All. There are no formatting buttons on the toolbar. The **Menu** key (or `Shift+F10`) opens the right-click menu at the text cursor. Each command acts on the line the cursor is on, or on every selected line, and both menus tick what that line is now. You can also type the Markdown itself (`## `, `> `, `- `, `**bold**`); **F1** lists it.

- **Text:** Bold (`Ctrl+B`), Italic (`Ctrl+I`), Strikethrough (`Ctrl+Shift+X`), Inline Code, Link (`Ctrl+K`). On a selection, formats only the selected span (keeping it selected afterward, or putting a collapsed caret at the end when spanning multiple lines); with no selection, toggles the whole current line cleanly (doing nothing on an empty line or structural block) and leaves a collapsed caret at the end, in both Preview and Source. Undo (`Ctrl+Z`) and Redo (`Ctrl+Y`) leave the caret collapsed at the end of the formatted span or line. **Link** with nothing selected puts the caret after the inserted link text.
- **Paragraph:** Normal Text (takes the heading, list or quote marker off), Heading 1–6 (`Ctrl+1` … `Ctrl+6`; the same key again goes back to normal text), Quote, Callout, Bulleted, Numbered and Task List. A heading, list or quote replaces the line's marker rather than adding to it. Every paragraph command always applies to the entire line(s) touched by the cursor or selection (never splitting a paragraph mid-sentence) and **keeps the caret (or selection) at the same point in your text**, whatever markers appear or disappear around it, in both Preview and Source. **Undo** (`Ctrl+Z`) puts the caret or selection back where it was before the format, and **Redo** (`Ctrl+Y`) puts it where it was after the format.
- **Callout** (Note, Tip, Important, Warning, Caution) — GitHub's boxed notes:
  - On a line or a selection, it writes `> [!NOTE]` above and `> ` in front of each line; a blank line inside the selection becomes `>` so the box stays whole. On an empty line it starts an empty box with the caret inside.
  - Inside a callout, another type changes the box's type and keeps its title; the type it already is takes the box apart, back to plain lines (a title stays as a line).
  - It adds a blank line after the box when text follows, and before it when the line above is a quote, because GitHub would otherwise run them together.
  - A code block, table, rule, picture or another callout in the selection: nothing happens.
  - **Enter** in a callout or quote, in Preview and Source, starts the next line with `> ` so you keep writing in the box; Enter on an empty `> ` line leaves it, as with a list. `Shift+Enter` gives a line without the marker.
- **Insert Table** (`Ctrl+T`) — puts the caret in the first cell.
- Code and data files (`.cs`, `.js`, `.json`, `.html`, `.css`, `.log`, `.csv`, `.yaml` and similar) take no Markdown formatting: the Format menu is greyed, right-click offers Cut, Copy, Paste and Select All only, and the formatting shortcuts do nothing. A book, a PDF, Reader, and any picture in a document keep the browser's own right-click menu.
- **Selecting text** raises a small popup of reading tools — Look up, Find, Read, Read from here, Highlight, Search web — the same in a document as in a book. It changes nothing in the text; that is right-click's job.

#### Links, tables & editing
- **Spelling:** The Windows spell checker underlines misspellings in both Preview and Source (not in code, inline code or fenced code blocks). Select a word for replacements; see [Spelling](#spelling) below.
- **Links** — hover a link for **Open Link**, **Show in Folder** and **Edit Link**; select text and use **Link** on the right-click menu (or `Ctrl+K`) to make one. Both open a dialog with the visible text and the target.
  - A link to a file, relative to the document that contains it (`[notes](other-file.md)`) opens as a tab.
  - `http`, `https` and `mailto` open in the default browser and carry a `↗`. **Only** those three schemes are handed to the shell; anything path-shaped is opened safely as a document rather than executed.
  - `#heading` jumps within the document, through the same path an outline click uses. Slugs follow the usual Markdown convention — lower-cased, punctuation dropped, each remaining space becoming its own hyphen, so `## Look & feel` is `#look--feel` — and letters in any script are kept, so `## 日本語` is `#日本語`. An anchor that matches no heading does nothing rather than guessing.
  - A plain click still places the caret — this is an editor, and link text has to stay editable. `Ctrl+click` opens directly.
- **Tables** — **Insert Table** on the right-click menu, or `Ctrl+T`, inserts one; inside a table, `Tab` moves between cells and grows the table at the end.
  - `Enter` goes to the same column of the next row, and in the last row adds a row first.
  - `Up` and `Down` go to the cell above and below (line by line in a cell of several lines); `Left` and `Right` run on into the next cell at the edge of one. From the header or the last row, they leave the table.
  - `Shift+Enter`, `Ctrl+Enter` or `Alt+Enter`, or **New line in cell** on the table bar, starts a new line inside the cell. A table row is one line of the file, so the break is saved as `<br>`, the form GitHub and most Markdown apps show as a line break; a `<br>` already in a cell shows as one too.
- **Tab types a tab**, in Preview and Source, as in Notepad; `Shift+Tab` takes one back. On a list item Tab nests the list instead, and in a table it moves between cells. A run of tabs wraps onto the next line like any other space, and a tab is saved as a tab.
- **Spaces are kept as typed** in Preview as in Source — a double space, a space at the start of a line, a space or tab at the end of one — and each is its own step for Undo.
- **Enter keeps your indentation in Source** — indented blocks (fences, YAML, nested lists) keep their indent, ordered lists advance their marker (`3.` becomes `4.`), and Enter on an empty bullet ends the list. A quote or callout line carries its `> ` on the same way (not inside a code fence), and Enter on an empty `> ` line ends it. Brackets and quote marks are deliberately not auto-closed.
- **Enter in Preview keeps what it moves** — the rest of a line goes down with its bold, links and pictures, and at the start of a line the whole line moves down, heading or quote marker included (inside a quote or callout an empty `> ` line stays behind, so the box is not cut in two). At the end of a quote or callout line, or in the middle of one, the new line stays in the quote. In a code block Enter is a new line of code, and on an empty last line it leaves the block. In a table it does nothing (Tab moves between cells). `Backspace` and `Delete` do not join text onto a code block or table; beside a rule line (`---`) they remove the rule. A new numbered item moves the numbers below it down, and a list that skips numbers keeps its gaps. An edit in a table changes that cell and leaves the rest of the table as you wrote it.
- **Fenced code is syntax highlighted** — `json`, `xml`/`xaml`, and a C-family lexer covering `cs`, `js`, `ts`, Java, Go, Rust and similar. A fence with no language, or one that is not recognised, is left plain rather than guessed at.
- **A clicked picture is removed only by a deliberate `Delete`, `Backspace` or Cut.** Typing, Space, Tab, paste and bold/italic do nothing to it; `Enter` adds a line after it. Words selected together with a picture are deleted, cut and copied with it.
- **Undo** puts the caret back where the change was and leaves the view (Source or Preview) as it is.
- **Insert** switches between inserting and overwriting, in both views; the caret turns into a block while overwriting, and overwriting stops at the end of the line rather than running into the next.
- The Edit items that change the document (Undo, Redo, Cut, Paste) grey themselves out whenever it cannot take an edit (Reader mode and every epub) rather than hiding, so the menu reads the same in every mode.

#### View, focus & layout
- **Focus & immersion:** Focus mode (`F8`), Typewriter scroll (`F9`), Fullscreen (`F11`), ZenMode (`F12`).
- **ZenMode** (`F12`, or **View → ZenMode**) — hides everything but the page: the command row, the tabs, the window buttons, the status bar and the scrubber. Pointer to the **top** (or bare `Alt`) brings the top chrome back, window buttons and dragging included; pointer to the **bottom** reveals the scrubber alone so seeking does not flash the toolbar back.
- **Independent Window chrome controls** (**File → Settings → Window**) — set **Menu** (`On | Auto-hide`), **Status bar** (`On | Auto-hide | Off`), and **Scrubber** (`On | Auto-hide | Off`, `On` by default in paginated views along the bottom edge) independently without entering full ZenMode. Settings lays its groups out across two columns with full theme colours (including the title bar).
- **Left-edge sidebar hover** (**File → Settings → Open the sidebar from the left edge**) — **off by default**, and separate from ZenMode. When switched on and with the sidebar unpinned, moving the pointer to the extreme left temporarily opens Outline/Search; moving away closes it. Opening with the toolbar, `Alt+\`, or `Alt+S` **pins** it until you close it again. A new install starts with the sidebar closed; after that it stays as you left it.
- **Sidebar (`Alt+\`):** live outline (headings, or a book's own TOC), Marks, and the Search pane.
- **The menu bar** — File, Edit, Format, View and Help. In **View**, each submenu shows what it is set to (theme, font, zoom), and text size, line spacing, paragraph spacing and margins are changed with − and + (or `Left` and `Right`). The menu stays open while you change how the text looks, so you can try several. What is set once is in **File → Settings**.
- **Notepad-style chrome** — document tabs in the **title bar** with min/max/close; the menu bar and, on the same command row, Read Aloud and the view controls (Mode, and Scroll, 1 Page or 2 Pages).
- **Editor margins:** Narrow / Regular / Wide — real side padding, grouped in **View** with Line Spacing and Paragraph Spacing.
- **Headings** are separated by space rather than horizontal rules: in a document, the blank lines you typed and a little more above (0.3em); in a book with no spacing of its own, 1.25em above and 0.3em below. A subtle hairline under `h1` in scroll view only, and `---` is drawn as quietly, with no more room round it than the blank lines you typed.
- **Justified & hyphenation** (**View → Justified**) — **on by default for books, off for everything else**, and remembered for each. Word documents read as a book follow the book setting. An install from before 0.33.4 keeps the setting it has; **View → Reset View Settings** gives the new one. Automatic hyphenation (`6 3 3` break limits; US and British English, from the dictionaries that ship with TypoZen) turns on with it so narrow columns do not open rivers of white space. Headings are never stretched or hyphenated.
- **Word Wrap** (**View**) — applies in **Source** and **scroll Preview** only. On **Pages**, **Reader**, or an **epub**, the menu item is **disabled** (no fake tick); the stored preference returns when wrap can apply again.
- **Block Hover** (**View**) — whether hovering a paragraph previews its bookmark in the gutter. **On** by default. Turning it off removes the preview only; bookmarks you have set are always drawn.
- **Zoom:** `Ctrl++` / `Ctrl+-` / `Ctrl+0` or `Ctrl`+scroll.

### Lists
Bullet, ordered and task lists, with real nesting.

- **`Tab` / `Shift+Tab`** indent and outdent list lines — 2 spaces per level, maximum depth 6, spaces only (tabs are normalised on parse)
- Inside a table, `Tab` moves between cells instead and grows the table at the end (the other keys in a table: see **Tables** above)
- **Backspace at column 0** walks a ladder: outdent one level → strip the marker (including ordered `1.` and task `- [ ]`) → merge with the previous block
- `Enter` continues the list at the same indent and kind, at the end or in the middle of an item; ordered numbering follows the previous item _at that level_
- `Enter` on an empty item ends the list, as in Source
- Formatting and toolbar list toggles preserve indent; un-listing clears it to level 0
- Indentation is a property of the raw Markdown (leading spaces), rendered with `margin-left` rather than nested `<ul>` DOM — so Source round-trips exactly

### Spelling
**Spelling is checked by the Windows spell checker, the same way in Preview and Source**, with suggestions and a personal dictionary:

- **Every misspelling on screen is underlined** (wavy red), re-checked after a pause in typing, when you scroll, switch tabs or switch between Preview and Source — so the underlines do not come and go.
- **Code is not spell-checked**: HTML, XML, CSS, JavaScript, C# and the other code files, and fenced code blocks inside Markdown. Tags and identifiers are not words.
- **Select a word** — underlined or not, in any editable document including code — and if Windows thinks it is misspelled the popover offers replacements, **Ignore**, and **Add to dictionary** (persisted in the cache folder as `user_words.txt`, not in the document). A correctly spelled word shows no spelling row.
- Chromium's own spell checker is switched off in both views, so there is one dictionary and one look.
- **Checked word by word, each word once.** The checker is slow over long text (about 4–5 ms a character), so it is sent each new word rather than whole paragraphs: a long paragraph underlines in a fraction of the time, and a word it has seen before costs nothing. A word is judged on its own, without its sentence.

The checker uses **WPF’s built-in dictionaries** — English, French, German and Spanish, the same engine a WPF TextBox uses — in your Windows display language. Other languages will not underline until a dictionary for them is available.

*Not to be confused with the bundled dictionary:* `dictionary.tsv` is WordNet, used for **Look up** (definitions and synonyms) below. It is not a spell list — it does not know `teh` from `the`, and using it as one would underline every inflection.

### Live statistics
The status bar updates continuously with save status (click `Saved` / `Unsaved` to reveal the file in Explorer; hover for its full path), active Read Aloud voice, current section (`# Heading` in Markdown, `Chapter X of Y: Title · Page A of ~B` in ePubs; click to jump to its start), word count (both grouped — `40,772 words` is read, `40772` is counted; characters and estimated ~200 wpm reading time appear in its tooltip, while ePubs show rounded remaining reading time), total lines, **current line** (caret in Source/Preview — same document-line coordinate as Search result gutters after a jump), zoom (click for Zoom In, Zoom Out and Reset Zoom), and — when text is selected — **selected** word and character counts. Serialization is debounced so counters stay responsive on very large documents.

### Supported Markdown (practical)
**Yes:** headings, bold/italic/strike, inline code, fenced code (with strict monospace alignment for ASCII art), links, images (stored beside the document after save), blockquotes, GFM callouts / alerts (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`), bullet/ordered/task lists with basic indent, tables, thematic breaks (`---`, `- - -`, and friends).

**Limits — not full CommonMark or Typora:** advanced nested-list edge cases, math, Mermaid and similar extensions are not first-class features. Each line is its own paragraph, as in Notepad, so a file wrapped by hand shows its lines separately. A `**bold**` that wraps onto a later line of the same paragraph is still shown bold; `*italic*` and `` `code` `` that wrap show their markers as written.

## Reading & research

### Reading ePubs
Open a `.epub` and TypoZen becomes a reader: **Reader mode, paginated, read-only**, with the book's own table of contents in the outline.

- **Native publisher HTML & styling:** A book's blocks carry the publisher's own HTML and stylesheets (applied through a safe allowlist), preserving every image, footnote link, list item, heading, paragraph indent and embedded font (including IDPF and Adobe obfuscated fonts).
- **Your page, your margins, your font size:** While the book's internal typography and proportions are kept, **View → Margins**, **View → Justified**, the theme's colours, and the base font size are always yours. TypoZen automatically normalises books that hardcode unusually small or large body sizes in their CSS so body text matches your chosen theme size while headings keep their relative scale.
- **Full-page plates:** Covers, frontispieces and part-title illustrations stand on their own page box, while smaller inline portraits and figures stay at their natural proportions.
- **Chapter pagination & word scrubber:** Chapters start on a new page, and the footer shows your exact place in the chapter ("Chapter 4 of 48 · Page 2 of 23"). The scrubber at the foot tracks your position across the whole book by word count, with tick marks at each chapter (and taller marks where each novel starts in an omnibus). Click the chapter name in the status bar to jump to its start.
- **Safe & read-only:** Your reading position is remembered per book across sessions. A book is never marked dirty, never saved over, and Save As refuses any path ending `.epub`.

### Reading Word documents (`.docx`)
Open a `.docx` file directly without Microsoft Office installed. TypoZen parses the document natively in C# and shows it read-only, either on pages laid out the way Word lays them out (Print Layout) or in Reader mode with your chosen theme, typeface and column layout.

- **Print Layout:** *File → Settings → Word documents in print layout*, on by default. Each page has the document's own size and margins, portrait or landscape section by section, in the document's fonts, colours, spacing and indents, with its headers, footers and page numbers. Headings carry their numbers ("6", "6.1"), and text boxes and connector lines that float over the text (an organisation chart, say) sit where Word places them. Page breaks follow the ones Word recorded when the file was last saved, where the page is nearly full at that point too. Each document comes back at the place you left it, and *Scroll* and *2 Pages* are dimmed, as it has Word's pages only. Turn the setting off to read the document like a book in your theme, with Read Aloud and marks.
- **Diagrams drawn after opening:** pictures saved as `.wmf`/`.emf` (often diagrams pasted from Visio or older Office) are converted in the background, so the document opens without waiting for them; each one appears in its place, at its own size, once it is ready.
- **Structured content:** headings (`Heading 1`–`6`, `Title`, `Subtitle`), paragraphs, bold/italic/underline/strikethrough, blockquotes, monospace code, hyperlinks, nested bulleted and numbered lists, tables (including header rows and merged cells), embedded images (including `.wmf`/`.emf`), text boxes, footnotes and endnotes. Track Changes shows accepted insertions and hides deleted text.
- **Copy, search, outline & Read Aloud:** select and copy formatted or plain text out to other apps, search with `Ctrl+F` / Search sidebar, jump via the Outline sidebar (which follows your reading position), and use Read Aloud or bookmarks.
- **Safe & read-only:** `.docx` files are never dirtied or saved over (Save As refuses `.docx`), and extracted images follow Privacy Mode. Legacy pre-2007 binary `.doc` files are not supported.

### Reading PDFs
A PDF opens in the reader itself, drawn by **PDF.js** (bundled, nothing downloaded). Its text is never edited; annotations and form entries can be added and saved (below).

- **Real text:** select and copy it; **Find** (`Ctrl+F`) and the **Search** sidebar work across every page, with hits listed by page.
- **The PDF's own outline** fills the sidebar; click an entry to turn to it. **Go to Page** (`Ctrl+G`, or a click on the page indicator) asks for a page of the PDF.
- **The view buttons apply:** **Scroll**, **1 Page** or **2 Pages** (a spread), the last two fitted to the window with no scroll bar and turned by the wheel and arrow keys, and the **scrubber** at the foot seeks through the PDF's pages. The corner page indicator shows the PDF's own page numbers (both pages of a spread); click it for Go to Page. **View → Layout → 2 Pages, Scrolling** scrolls through the spreads. Source and Preview do not apply to a PDF and are greyed. `Ctrl`+wheel zooms and redraws the page sharp, and that zoom is kept for that PDF, across tabs and restarts (other PDFs stay fitted, and the zoom of your documents and books does not affect PDFs); Reset Zoom (`Ctrl+0`) and **View → Reset View Settings** return to the fit, which is to the page on screen even when a PDF mixes page sizes, and the status bar says so ("99% (fit)") while the page is fitted to the window.
- **Your place is remembered** and the PDF reopens on the page you left. Each PDF tab also keeps its own layout, across restarts.
- **File → Settings → PDF pages in theme colours** redraws pages in the theme's colours. It is off by default because it recolours pictures too.
- The status bar shows the PDF's word count and **Page N/M**.
- **Read Aloud and narration** read the PDF paragraph by paragraph from the one on screen (or the one you clicked in), highlighting each on the page. PDF text has no paragraphs of its own, so they are worked out from the layout: headings, list items and captions stand alone. A page's running header and footer — page numbers and running titles, found because they repeat from page to page — are not read; a chapter heading is.
- **Select text** for the same popup as in a book: Look up, Read, Find in document, Highlight.
- **Bookmarks and highlights** are kept with the PDF and listed in the Marks pane with their page.
- **A password-protected PDF** asks for its password.
- **File → Export / Print → Save Pages as Images...** saves pages as PNG or JPEG at 150, 300 or 600 DPI (or your own figure): all pages, this page, or a range like `1-5, 8`. The DPI is written into each file, so a page opens at its paper size.
- **File → Export / Print → Save All Images in PDF...** saves every picture as its own file, at the size it is stored in the PDF, by one of three methods:
  - **Original files (PdfPig accelerated)**, the default, reads the pictures straight from the file: a JPEG or JPEG 2000 is saved as the very bytes the PDF holds, anything else as a lossless PNG of its stored samples (a 1-bit scan stays a 1-bit PNG).
  - **All as PNG (PdfPig accelerated)** does the same but converts JPEGs to lossless PNG too, for one format throughout.
  - **Images extracted via PDF.js (slowest)** takes each picture as the viewer's engine decodes it — the method before 0.8.2.

  The first two read the PDF with [PdfPig](https://github.com/UglyToad/PdfPig) rather than asking the viewer, which only ever hands over decoded pixels — measured on 20 pages of a picture book, 3.6 s against 17.4 s, and on 60 pages of a scanned book 1.9 s against 6.1 s with files a quarter the size. A picture they cannot hand over as it is (one with a transparency mask, a JBIG2 scan) is saved by the viewer's method in the same run, and the result says how many. Small icons are skipped and a picture repeated on many pages (a logo) is saved once, both optional; one subfolder per page if you like. Page text is never included.
- **Print** prints the original file through Edge's PDF printing, so the output is the PDF, not a screen capture. **File → Open in Default App** hands it to your usual PDF program.
- **Scanned pages are read.** A page that is only a picture of text has its words recognised by Windows' own text recognition, on your computer, in the languages Windows has installed: they can then be found, selected, looked up and read aloud like any other text. Pages scanned sideways or upside down are turned until they read. The words are kept for next time (in Privacy Mode only for the session), and Clear Stored Data can remove them. About half a second a page; a picture with no words stays a picture. Handwriting and poor scans read badly. **File → Settings → Read text in scanned PDF pages** turns it off.
- **Annotate and fill in.** **Edit → Annotate PDF** offers Highlight (drag across text), Add Text, Draw and Add Picture; **Stop Annotating** goes back to reading. Each annotation has PDF.js's small toolbar when selected (delete; colour for a highlight), and **Undo/Redo** step through them. Form fields are filled in where they are. These go *into the PDF* when saved — unlike TypoZen's own bookmarks and highlights from the selection popup, which TypoZen keeps.
- **Saving a changed PDF.** The tab shows `*` and **Save** asks where: it suggests `<name>-annotated.pdf` beside the original, so the original is only replaced if you choose it (the dialog asks first). The file is written whole and then swapped in. Later saves go straight back to the file you saved. Switching to another tab keeps unsaved changes, and closing the tab or TypoZen asks, as for a document. Autosave never writes a PDF.
- Not built: signatures, and page operations (delete, reorder, rotate, merge). Letter-spaced headings ("W E L C O M E") come out of a PDF as separate letters, so a voice spells them.

### Reading web, images, and media
Open these **read-only** on a Chromium surface (same tab strip). No document scrubber on these tabs — that control belongs to paginated engine/book reading.

| Type | Behaviour |
| --- | --- |
| **HTML** (`.html` / `.htm` / `.xhtml`) | **Source** = edit markup. **Reader** = real page (read-only). **Preview** is off for HTML — it is Markdown WYSIWYG, not an HTML editor |
| **CSS / XML / XAML / JSON** (and `.txt` / logs) | Normal **editor** document in **Source** |
| **Images** | Fit-to-pane shell; **right‑click → Magnify** (Edge) for zoom/pan |
| **Video / audio** | Browser controls; missing codecs (often **HEVC / HVC1**) show a clear error (audio-only black frame is explained too) |

**Menus that cannot apply are greyed, not left looking live.** A native tab is not a
document, so **Edit** greys out whole — every item in it acts on the editor —
and **View** loses only its document-shaped half: the Sidebar group, Focus Mode, Typewriter
Scrolling, Font, Text Size, Line and Paragraph Spacing, Margins
and Justified (Mode and Layout follow the toolbar's buttons). Library, Theme, ZenMode, Fullscreen and Reset View Settings
stay, because they are the window's and still mean something over a picture. They were all
still live once, and pressing Toggle Sidebar on a native tab collapsed the sidebar of the document
you were *not* looking at, silently, so you found it shut when you switched back. **Help**
opens over the native tab.

**Zoom applies where zooming does something.** HTML pages and video scale; a still
image is shown at its own size (use **right-click → Magnify**) and audio is a fixed
control, so **Zoom is greyed for images and audio** — in the menu, on the keyboard, and for
Ctrl+wheel alike, since greying a menu is not the same as disabling a feature.

Editing and Source/Preview are locked; the file is never marked dirty and never saved over. **File → Export / Print → Print or Save as PDF** (`Ctrl+P`) prints the surface you are looking at (native tab → native WebView; document tab → editor). **A long document prints whole.** TypoZen lays out long documents a piece at a time and the print engine can only take what is on the page, so before printing it builds a complete copy from the document itself — invisible on screen, with the same styling and the book's own typography and pictures — and prints that (Pride and Prejudice: 458 pages, built in about a tenth of a second). Only an omnibus beyond 20,000 blocks is refused, with the reason, rather than printed in part: a PDF with a piece of a document and nothing to say so is worse than no PDF. **Privacy Mode** (File → Privacy Mode) already applies — see [Privacy & what is remembered](#privacy--what-is-remembered). Details: `docs/archive/native-reader-plan.md`.

### Position in a long document
The editor's own scrollbar can only span what is currently laid out — about 28 pages of a 1400-page novel — so a paginated view has a scrubber that spans the whole thing.

- **A book** shows the chapter and the page within that chapter, as described under [Reading epubs](#reading-epubs). The scrubber moves by position in the text. `Ctrl+G` does nothing there.
- **A paginated document** shows a whole-document page number, and the scrubber addresses those pages. **Click the page number** (in two columns, the right-hand page's) or press **`Ctrl+G`** to open the Go to page panel (leaf page number; in two-column mode that maps to the correct spread; the last page or any number past it goes to the end of the document, whatever the estimate said). In Scroll there are no pages, and Edit → Go to Page is greyed. **The total is marked `~` while it is still being learned** — `43 / ~264`. Only ranges you have actually reached are measured; the rest are inferred, so the total is an estimate until the whole document has been laid out, and it says so rather than printing a guess as a fact. The page you are **on** is always exact: you are looking at it. Three rules keep the estimate honest — it **converges in both directions** as ranges are measured (a ratchet that only grew was tried and reverted: unvisited ranges froze at the seed and the total sat at double the document); measured ranges are exact; and **dragging the scrubber fully right goes to the end of the document**, which is the last block and needs no estimate at all
- **Turning pages** follows a fixed keyboard matrix (full detail in [docs/for-agents.md](docs/for-agents.md)). `PageUp` / `PageDown` and the wheel always turn the page in a paginated layout. **Without a live search**, arrows and `Space` turn the page only where nothing is editable — **Reader** and any **book** — because in **Preview** the arrows belong to the caret. **With search results**, Up/Down step hits everywhere except Source, and Left/Right turn the page (so you can page through a document while hunting a match without giving up hit navigation). In **Reader** and in a **book**, `Space` and `Shift+Space` still turn the page while results are showing. In **Preview**, `Space` still types. Reader sets `#editor` to `contenteditable="false"`, which is the reliable “no caret” signal rather than a mode-name guess.
- The status bar shows the **current chapter** from the book TOC or document outline, updated as you read. **Click the chapter label** to jump to that chapter's start.
- **Bookmarks** — see below. Separately, jumping via search, outline, go-to-page, or chapter click remembers where you were reading — **Edit → Back to Where You Were** (`Ctrl+Shift+J`) returns there. It is automatic, holds the last jump only, and lasts until you open another document or close this one.

### Bookmarks
Named places that survive the exit, in a **Marks** tab beside Outline and Search.

Three ways to set one, because the single place marker this replaced went unused for being two shortcuts and nothing on screen:

| Where | What |
| --- | --- |
| **The gutter** | A 3px amber rail in the left margin, and hovering a paragraph previews what clicking will do: faint rail on an unmarked one (_click adds_), the existing rail dimmed on a marked one (_click removes_). One shape, one colour, four intensities — the gutter is a toggle button that explains itself. Drawn with `::before` and hit-tested by coordinate — a real element inside a `.block` would end up in `data-raw` and therefore in your document. **View → Block Hover** turns the preview off; a bookmark you have set is always drawn |
| **Marks pane** | **Mark this paragraph** (the one the cursor is in, or the first on screen when the cursor is elsewhere), which becomes **Remove this mark** |
| **Keyboard** | `Ctrl+Shift+M` toggles, `Ctrl+Shift+P` opens the pane |

- **Ordered by position, never by when they were made.** You read forwards; a list in creation order has to be translated every time you look at it. The mark you are nearest is highlighted
- **Named from their own text**, so a new one is legible without being typed. Double-click to rename; empty the name to get the text back
- **Ticks on the scrubber** show every mark across the whole book — five marks over 604 pages is a shape you read at a glance
- **They survive the document being edited.** A mark stores the text it was set on as well as where it was: the index is a hint, the fingerprint is the truth, and they are resolved against each other once the document has settled. Insert a paragraph above a mark and it follows its own sentence rather than staying on a number. The match is whole-document, because an epub re-split can move a paragraph thousands of blocks and "your bookmark is gone" while the sentence is still in the book is the one answer a bookmark may never give. Affordable because one pass over the text builds an index for _every_ mark at once, and that index is cached per document — fingerprinting means parsing a block's HTML, and the 45,390-block Xeelee omnibus would otherwise pay for that again on every resolve
- **A mark whose text is gone is shown struck through**, not deleted. It is yours; dropping it silently on open is how a feature loses work
- Marks land on a block that renders something — a blank line is a block, and one marked there would have no fingerprint and so no anchor at all
- Stored in `bookmarks.txt` in the cache, keyed by path, last **64** documents; marks _within_ a document are not capped. Your file never grows metadata because you read it, at the honest cost that marks do not travel with it

### Annotations
Select text and the Mark button becomes **Highlight selection**. A highlight is a bookmark with a range, and a note is a highlight with text attached — which is why bookmarks were built first: the anchoring is the whole problem, and this reuses it unchanged.

- Painted with the **CSS Custom Highlight API**, the same mechanism search uses for its matches in Preview (Source search uses a mirror layer, for the reason given above). Not a `<mark>` element: a `.block` round-trips into `data-raw`, so anything wrapped round the words would become part of your document
- **Named by the words it quotes.** Double-click the row to write a **note** — for a highlight that edits the note, not the quotation, since renaming it would be rewriting the book
- Highlighting the same range twice removes it, the same toggle the gutter and the button use
- Stored beside bookmarks, with the same fingerprint anchor, so a highlight follows its sentence when the document is edited above it
- **Highlighting a selection opens the Marks pane on it.** A highlight is a faint wash over text you are already looking at, so pressing the button gave almost no evidence it had worked — and the list it joined was behind a collapsed sidebar and an unselected tab. Same move _Find in document_ makes, through the same command the menu and `Ctrl+Shift+P` use

> **Set Place Marker / Go to Place Marker are gone.** They were a one-item bookmark list that forgot itself on exit. Note that neither was your _reading position_, which is automatic, written atomically as you read, and unaffected by any of this.

## Looking a word up
Select text and a popover appears beside it — **Highlight** and **Find in document**, and for a single word the lookup itself. Beside the sentence rather than in a panel you have to look away to, which is the point of it; it is also what makes highlighting discoverable without the Marks pane open.

**A dictionary and thesaurus are included, and nothing is downloaded.** `dictionary.tsv` and `thesaurus.tsv` ship beside `TypoZen.exe` — about 152,000 definitions and 114,000 synonym entries from the **Open English WordNet** (2025+ edition), the maintained successor to Princeton WordNet, freely licensed under CC BY 4.0. Lookups and synonyms work on first launch, with no setup and no network access. See [WORDNET-LICENSE.txt](WORDNET-LICENSE.txt) for the attribution both require.

**You can add other dictionaries.** Put each one in its own folder under `dictionaries\` in TypoZen's data folder (`%LocalAppData%\TypoZen_Cache_Portable\dictionaries\<Name>\`), holding a `dictionary.tsv` (word, tab, definition) or `dictionary.json` (`{"word": "definition"}`), and a `thesaurus.tsv` if it has synonyms. **File → Settings → Dictionary** lists them all by folder name, with the built-in one first; the choice is remembered and takes effect at the next lookup. A chosen dictionary answers everything, synonyms included — a folder with no thesaurus has no synonyms rather than borrowing the built-in ones. **Add your own...**, last in that list, opens the dictionaries folder. A file sorted by word is read from disk; an unsorted one works but is loaded into memory, which for a large dictionary costs time at startup.

Most people will never need this, and that is fine. If you do want to rebuild from a WordNet download of your own, `tools\Make-Dictionary.ps1` does the parsing and writes both files beside `TypoZen.exe`:

```powershell
.\tools\Make-Dictionary.ps1 -Source C:\wordnet\dict -Counts C:\wordnet3.1\dict\cntlist.rev
```

`-Counts` is Princeton WordNet 3.1's sense frequency list. It is what puts the most common meaning first — "run" as in moving fast on foot, not a score in baseball. Open English WordNet carries no counts of its own, so without it senses come out in WordNet's order within each part of speech, nouns first.

TSV first, because that is what a WordNet or Wiktionary export converts to in one line of script, and because a 40 MB JSON parse on startup would be felt. Lookups are answered by the **shell**, not the page: a dictionary worth having is tens of megabytes, and marshalling that across the bridge to sit in the document's memory would cost more than the feature.

**The dictionary is read from disk, not loaded.** The bundled files are sorted by word, so at startup TypoZen notes every 64th word and where it sits in the file — about 50 ms and 200 KB — and a lookup reads the few lines around it, about 0.15 ms on an SSD. Holding the whole dictionary in memory cost 39 MB. A file of your own that is not sorted, or a `.json` one, is loaded into memory as before.

- **The most common meanings first, and the rest behind "more".** Every sense is kept; the popover shows three, most common first, and **+ N more meanings** shows the others. In `dictionary.tsv`, senses are separated by ` | `; a file of your own without that separator shows as one definition
- A reader selects the word as it appears on the page, which is inflected more often than not, so a miss retries the obvious stems — `walking` → `walk`, `bodies` → `body` (`ies` → `y`, plus `s` / `es` / `ed` / `ing` / `ly`)
- **Irregular forms** no rule can reduce — `ran`, `went`, `mice`, `thought` — come from WordNet's own lists and answer with their base word (about 3,800 of them)
- If the dictionary file is missing — moved or deleted — it says so, and how to rebuild it
- **Follow a synonym** to its own entry — each word is a control, and a back arrow appears once there is somewhere to return to. A synonym you cannot look up is a dead end, which is most of what a thesaurus is for
- **One button, one answer.** Press **Look up** and the popover gives the **definition**, the **synonyms** below it, and **how many times the word appears** in what you are reading — together, in that order. It is deliberately not automatic: a word is selected to _copy_ it at least as often as to ask about it, and a definition that arrives uninvited sits on top of the text you were working with. Offered only for a single word, since a paragraph has no definition
- **Synonyms** come from the same WordNet pass — a synset is a set of words that mean the same thing — written to `thesaurus.tsv` alongside the dictionary
- **Occurrence count works with no dictionary at all** — "appears 2,135 times in this document" is often the question actually being asked, especially in a novel
- **Hear the word** — the speaker beside the word in the popover says it aloud, in the voice chosen for Read aloud, whichever dictionary answered. It says the word as selected (`ran`), not the entry it was answered from (`run`)
- **"ran → run"** — when there is no entry for the selected word and the answer is for a shorter or base form, the title says so, so a nearby word's meaning is not read as this one's. Synonyms always belong to the word that was defined
- **Pronunciations** show under the word when the dictionary has them: a third column in `dictionary.tsv` (word, tab, senses, tab, pronunciation). The bundled WordNet has none, so this appears only with a dictionary of your own that includes them
- **Look up and Find in document work in Source too.** They did not, and nobody had decided that: a textarea selection is not a DOM Selection, so the popover check for "is this inside the editor" failed and it never appeared. **Highlight stays out of Source** — it anchors to a block and Source has none, so it is hidden rather than shown-and-inert

## Reading aloud
**Read aloud** is the speaker button at the right of the toolbar, and **Read aloud** in the selection popover. With text selected it reads the selection. With nothing selected it starts at the **text cursor** — from the start of the word it is in — when the cursor is on the page you are looking at, and reads on from there: to the end of the page in a book in Pages, to the end of the document otherwise (in Source mode, the raw text). With no cursor on screen — a book just opened, or a cursor left on a page since turned away from — it starts at the top of what is on screen, or of the document. While it reads, the popover's control becomes **Stop** and the toolbar's speaker button highlights. **Stop** ends the reading. Both return to idle by themselves when the speech ends.

While a reading is underway, including while it is paused, the **reading bar** floats at the bottom of the page, centred under the text. It comes up as soon as you press Read Aloud — with the Qwen or Breeze narrator, while it is still starting — stays up through a change of voice or a jump to another paragraph, and goes when you stop, when the text runs out, or if the narrator cannot start. It floats rather than taking a strip of the window, so a book's pages do not change while you listen. From the left:

- **Previous paragraph**, **Pause** and **Next paragraph**. **Pause** holds the place in the paragraph that is playing and continues from there; it becomes **Resume** while paused, and the toolbar's speaker stays highlighted. **Previous** and **Next** move to the paragraph before or after the one highlighted — **Previous** further back than where the reading started, and **Next** to a paragraph the narrator has not prepared yet, which plays once it is. A paragraph the narrator has split into pieces is still one paragraph.
- **Stop**, the same as the toolbar's.
- **The voice**, by name. It opens the **File → Read Aloud** menu where you are: the voices, Narrator Manager, Voice Sampler, then Speed, Stop at end of chapter and Narration Monitor, which apply whatever the voice. Read Aloud's settings are reached from that menu; the bar also shows the ones you change while listening.
- **Slower** and **Faster**, with the speed between them, from ×0.5 to ×2 in steps of 0.1. It is the same setting as **File → Read Aloud → Speed**, one speed for every voice, and it is remembered. The Qwen and Breeze narrators change the speed of what is playing at once. A SAPI voice speaks the current paragraph again from the start at the new speed. A Windows.Media voice takes the new speed from the next paragraph, and a Kokoro voice from the next piece it prepares.
- **End of chapter**, the same setting as **Stop at end of chapter** below, ticked when on.

When the reading is not simply playing, a **caption** on top of the bar says what it is doing: *Starting Breeze · 18 s of ~40 s* while a narrator loads, *Preparing · 2 s of ~3 s* while it prepares a passage (each with a line that fills as it goes), *Catching up* if it falls behind, *Paused*. While it starts or prepares, **Previous**, **Pause** and **Next** are dimmed — there is nothing for them to act on yet — and **Stop** still stops it. If the narrator cannot start, the caption says so with **Retry** and **Close**, and the bar stays until you choose. While the bar is up, these are said on its caption rather than in pop-up messages, and the status bar keeps a single word (*starting*, *preparing*, *reading*, *paused*). Any other message appears above the bar, never on it.

**File → Read Aloud → Stop at end of chapter** finishes the chapter and stops. In a book, that is the chapter named in the status bar. In a text or Markdown file, it is the section under the current heading, up to the next heading. Where the document has no such chapter, reading continues to the end. The tick is remembered. Set it before Read aloud, or while a reading is underway.

**Narration Monitor.** **File → Read Aloud → Narration Monitor**, also in the reading bar's voice menu while a reading is underway, opens a window beside the reading that shows, as each piece starts to play, who is speaking and in which voice, the speed (×1, ×1.2), the exact text the narrator was given, its instruction and strength, whether it was rendered just now or came from saved audio — and the settings behind every piece. Each Read Aloud is a run under its own header — the time, the narrator, the voice, the speed, the instruction and whether Emotion cues were on — with its pieces newest first, so one run never blurs into the next. **Copy all** copies the lot, **Clear** empties it, and the label at the foot shows `narration.log` in File Explorer (that file records when pieces were asked for and played, never their text). It shows the book's text on screen only; the monitor itself writes nothing.

With a Windows, online or Kokoro voice the monitor shows less, because those voices take no instruction, cues or cast and read every line in the one voice: each paragraph's voice and speed, and the exact text the voice was given. Before those voices speak, TypoZen respells a few words so they are said right: "lives" as a verb becomes "livz" and "read" in the past tense "red" (the compromise word tagger decides which), and some Dune names are spelled out ("Harkonnen" becomes "Har-ko-nen"). Each word changed is listed under the text, as `Changed: lives → livz`. The narrators get the text as written. These voices keep no narration log.

**The voices are Windows' own**, running on your machine. **File → Read Aloud → Windows Installed Voices** lists every voice installed in Windows — both kinds Windows has, the classic SAPI 5 voices and the newer Windows.Media ones — and **Voice Sampler** plays a sample in each. **File → Read Aloud → Speed** sets the pace, from ×0.5 to ×2 in steps of 0.1, for every voice; the choices are remembered. TypoZen itself ships no voices; any beyond Windows' own come from an extension you choose to install.

The list is **grouped by what each voice actually is**, read from the voice's own description rather than its name: **Natural** ones running on this computer, **Classic** older ones, and **Online** ones — which are kept in a submenu of their own and labelled, because unlike everything else here they are spoken by a web service, and what TypoZen reads aloud is sent to it. On a machine with only the voices Windows ships, there is nothing to group and the list appears plain.

- **A second of silence first.** HDMI, and some USB and Bluetooth outputs, go to sleep after a few seconds of quiet and swallow the start of the next sound while they wake — measured, a single spoken word could vanish entirely. Every play therefore begins with one second of silence. It is a second's wait every time, which is the cheaper mistake
- **Long passages start at once.** SAPI 5 voices speak straight to the audio device from the first audio they produce; they used to be rendered whole before a word was heard, which for a slow voice meant a 17-second wait on a long selection. Windows.Media voices are rendered first — they are fast — into a temporary file in `%TEMP%` that is replaced by the next one
- **Nothing is left hanging.** A voice that fails, or audio the player cannot open, ends the play and puts the controls back to Read aloud, rather than leaving them on Stop with nothing playing. Each play's steps — voice, length of text, time to first audio, end or failure — go to `debug.log` in the data folder, except in Privacy Mode; the text itself is never logged

**Neural voices, if you install them.** **File → Settings → Extensions** offers Kokoro, a voice model that runs on your graphics card and reads far more naturally than the Windows voices. It is a 192.3 MB download (347.1 MB at full precision) — the model, the runtime and 28 American and British voices — and once it is there, everything happens on your computer: the engine is loaded from the data folder, not a CDN, and the model is read from disk. Measured on a WebGPU card it generates about eleven seconds of speech per second of work, so it keeps well ahead of itself; without WebGPU it is slower than speech and TypoZen says so and stays with the Windows voices. The **Kokoro Voices** menu exists only while the extension is installed. The two narrators are separate: [the Qwen narrator](#the-qwen-narrator) and [the Breeze narrator](#the-breeze-narrator); [Characters, voices and directing a line](#characters-voices-and-directing-a-line) covers both.

## Files & export
- New / Open / Save / Save As — UTF-8 by default. A file in another format (UTF-8 with a BOM, UTF-16, ANSI) asks at each save: convert it to UTF-8, or keep its format
- **Atomic document save** — write to a temp file, flush, then replace the target
- **Reload when the file changes on disk** — engine documents only (not books or PDF/images). A stamp of write-time, size and a cheap fingerprint is taken on load and after Save. Coming back to the window, switching to the tab, a watcher on the file's folder, or Save / Autosave, compares that stamp. If the tab is **clean**, it reloads quietly. If it is **dirty**, a prompt offers Reload (discard edits), Keep editing (the next Save overwrites disk), or Save As. Autosave will not overwrite an external edit: it shows the same prompt instead. OneDrive touching mtime without changing bytes is ignored; TypoZen's own atomic save is ignored for two seconds so the temp/`Replace` dance does not look like someone else's write. Untitled buffers have no path and are not watched.
- **Standalone HTML export** — self-contained, with the active theme's styles embedded
- **Select All copies the whole document**, not the part of it currently laid out. On a long file only a window of paragraphs exists in the page at a time, and copying what was on screen put one per cent of a 205,842-character document on the clipboard with nothing to say so
- Print or Save as PDF (**File → Export / Print**, `Ctrl+P`) — Chromium print UI; a long document or book prints whole, from a complete copy built for the print (see [Reading web, images, and media](#reading-web-images-and-media)). In Source it prints the source text, every line of it
- CLI and Explorer: `TypoZen.exe "C:\path\doc.md"`; ZenSeek uses `--reader --search "q" --match-index N path`. When installed, TypoZen appears under **Open with** in Explorer for Markdown, text, epub, code files and PDFs
- **Links:** hover a link for Open, Show in Folder and Edit. Local files open in a tab, http links open in your browser, and `#heading` jumps within the document

### Supported formats
TypoZen opens files intelligently based on their type. View settings are saved per document type and can be changed.

| Media Type | Extensions | Default Mode | Default Layout (User Editable?) | Default Theme | Font Size / Spacing |
|---|---|---|---|---|---|
| **Code / Scripts** | .html, .css, .js, .cs, .json, .bat, .ps1, .log, .csv | Source | Scroll (Fixed) | Tokyo Night | Small / Tight |
| **Documents** | .md, .txt, untitled | Preview | Scroll (Yes) | Gruvbox | Normal / Normal |
| **E-books** | .epub | Reader | Pagination 2-Col (Yes) | Rosé Pine Dawn | Large / Relaxed |
| **PDFs** | .pdf | PDF View | Scroll 1-Col (Yes) | Catppuccin Latte | N/A |
| **Native Media** | .png, .jpg, .mp4, .mp3 | Read-only | N/A | N/A | N/A |

*Note: If you toggle a tab to Source or Preview mode, or change its column layout, TypoZen remembers that preference for that specific tab via session memory. Click the Mode buttons to reset it!*

### Tabs
Full multi-document editing, with the tab strip living in the title bar.

- **New** with the `+` button or `Ctrl+N`; close with the × that shows with the mouse over a tab, a middle-click, **File → Close Tab** or `Ctrl+W`
- **The tab you are in shows its whole name** (a very long one, a third of the strip); the others share the rest, and a name that does not fit fades out
- Cycle with `Ctrl+Tab` / `Ctrl+Shift+Tab`
- **Drag a tab** sideways to move it; a line shows where it will land. Dragging past either end of a full strip scrolls it. Dragging only reorders — the tab you are reading stays on screen — and the order is kept with the session
- **Detach tabs into their own windows** — drag a tab out of the title bar (or use its right-click menu) to open it in a lightweight Zen window with auto-hidden scrubber and matching theme palette; drag a detached tab back over the main tab bar to re-dock it
- **Scroll arrows** appear only when the strip overflows, and the active tab is always scrolled into view
- **Per-tab unsaved indicator**, tracked independently of every other tab
- **Per-tab file fidelity** — each tab remembers its file's line-ending style (LF, CRLF, or CR from old Mac files) and the newlines it ended with, so saving keeps them as they were. A file that mixes styles is saved in the style most of its lines use
- **Read-only files** are not saved over: Save says so and points to Save As, and autosave skips them
- **Per-tab view** — Scroll / 1 Page / 2 Pages **and** Source / Preview belong to the document, not the window: a novel wants a two-column spread and the notes file in the next tab does not. Both are recorded per tab and restored with the session. Only a deliberate choice is written down — the layout buttons, the Mode buttons, or the session file. What the page happens to be painting mid-load never is, because a book's first paint is one column until its layout arrives and storing that would forget the spread. Switching between them keeps the window's top-left corner where you put it and only widens or narrows the window to the right; each layout remembers its own size, and one that would run off the screen moves in only as far as it has to
- **Fail-closed switching** — if the editor's content cannot be synced back to the tab, the switch or new-tab operation is _refused_ rather than proceeding and risking unsaved edits
- **Opening a file that is already open** switches to its tab, unsaved edits and all. It asks first (Reload from disk / Keep edits / Cancel) only when the file has changed on disk since the tab loaded or saved it
- **Session restore** reopens your tabs on next launch (their unsaved text only if **File → Settings → Remember unsaved documents** is on)

## Themes & typography
**25 built-in themes** in `TypoZen_Themes.json`. Each entry is a **named, established palette** (Bg / text / accent) plus a font stack and base size. **Save as New** writes back into the same file with a `Custom` flag, so the count on disk is 25 plus whatever has been saved — worth knowing before sharing the file, since a personal theme travels with it. **View → Theme** lays them out in four columns at runtime: **Dark**, **Light**, **Mono** (font stack ends in `monospace`), and **Custom Themes** (where the **Customise Theme…** option lives).

| Column | Themes |
| --- | --- |
| **Dark** | Ayu Mirage, Catppuccin Mocha, Everforest, GitHub Dark Classic, Gruvbox, Gruvbox Serif, Kanagawa, Material Oceanic, Material Palenight, One Dark, Rosé Pine, Solarized Dark, Tomorrow Night, VSCode Dark+ |
| **Light** | Ayu Light, Catppuccin Latte, Gruvbox Light, One Light, Rosé Pine Dawn, Solarized Light, VSCode Light+ |
| **Mono** | Dracula, Monokai, Nord, Tokyo Night |
| **Custom Themes** | Custom saved themes, plus **Customise Theme…** |

**All set `FS` to 16** (base size for document and book normalisation). Palettes are reduced to four colours for the shell + page — background, text, accent (`Hi`) and highlighter (`Hi2`, marks and highlights) — and are not full syntax-highlight schemes. The highlighter is chosen from each palette and kept clear of its accent; on dark themes it is never a yellow, which reads as brown as a see-through wash over a dark page.

Font stacks are TypoZen’s pairing: reading-oriented entries lean **Literata** / **Merriweather** (Gruvbox Light leads with Literata, Merriweather fallback); UI-oriented entries lean **Inter** / **Source Sans 3**; Mono uses **JetBrains Mono** (on Windows). Inline code is in JetBrains Mono in every theme.

**For epub / long reading** prefer serif + soft paper or low-glare dark over Mono/IDE themes:
| Situation | Themes |
| --- | --- |
| Daytime novel | **Rosé Pine Dawn**, **Solarized Light**, **Gruvbox Light** |
| Night, still bookish | **Rosé Pine**, **Gruvbox Serif** |
| Night, soft green | **Everforest** |

Avoid the Mono column (Dracula, Nord, Tokyo Night, Monokai) for immersion; fine for code.

- **View → Font** — overrides the theme's typeface in every document: **Serif** (Literata), **Sans-Serif** (Inter), **Mono** (JetBrains Mono), or **Custom…** for any other.
- **Fonts ship with the app** in `fonts/`. No network font fetch. `local()` first so an installed copy wins. (WebView2 itself still does Microsoft traffic — see [Network behaviour](#network-behaviour).)
- **Deep recursive theming** — menus, toolbar, sidebar and status bar take the same brushes as the page.
- **View → Theme → Customise Theme…** — background, text, accent and highlighter colours, font and size; live preview, **Save as New** (built-ins never overwritten), Reset, Cancel.

Bundled OFL faces: Inter, Source Sans 3, Merriweather, Literata. Every face that ships is openly licensed, so there is nothing to strip before handing a build to anyone.

> **Merriweather ships as two variable faces**, regular and italic, 662 KB and 667 KB (`fonts/Merriweather.woff2`, `fonts/Merriweather-Italic.woff2`). Each declares weights 300 to 900, so a bold weight is the font's own rather than one the browser synthesises.

> Earlier versions pulled these from Google Fonts via a `<link>` in `<head>`. That was a render-blocking network round trip on every cold start of a local editor, and because Google's CSS omits `local()`, it shadowed already-installed copies and re-downloaded them. Bundling removed both problems.

## Your data, privacy & network

### Where it installs

The program and your data are kept apart: the program goes here, and your data goes in one folder of its own (see [Where your data is kept](#where-your-data-is-kept)).

| Component | Path | Notes |
| --- | --- | --- |
| **Installed app** | `%LocalAppData%\Programs\TypoZen\` | Per-user executable (`TypoZen.exe`), DLLs, and bundled assets. |
| **Portable app** | *Folder of your choice* | Anywhere you unpack the zip; no files are created beside the executable. |
| **Store app** | `%ProgramFiles%\WindowsApps\` | Sandboxed Windows package directory. |

### Where your data is kept
Everything the installer and portable builds write lives in one folder,
`%LocalAppData%\TypoZen_Cache_Portable\` (press `Win + R` and paste to open it); the Store version
keeps a folder of its own. **Nothing is written beside the executable**, so TypoZen runs correctly
from a read-only or protected location.

- **Recordings (`\recordings\`):** Microphone and PC audio recordings captured for voice cloning (`.wav`).
- **Narration audio (`\extensions\<Engine>\narration\`):** Speech rendered by Breeze or Qwen. Saved as `.wav` chunks for instant, replayable reading without re-running the GPU. Automatically capped at 1 GB per engine (oldest recordings are automatically evicted when new speech is rendered).
- **Voice profiles (`\extensions\<Engine>\voices\`):** Cloned and custom voice profiles, metadata, and reference audio. Kept safe even if an extension is uninstalled.
- **AI Extensions (`\extensions\`):** Python runtimes, model weights, and inference sidecars for Breeze, Qwen, or Kokoro.
- **Settings & books:** `settings.json` (preferences), `TypoZen_Themes.json` (custom themes), `book_positions.txt` (reading progress), `pdf_zoom.txt` (zoom set on a PDF), unzipped ePub caches, staged document payloads and `debug.log`.
- **Privacy Mode (`%TEMP%\TypoZen_Private_*`):** When Privacy Mode is active, all narration, logs, and temporary document traces are routed to an ephemeral directory deleted immediately upon closing the window.

Themes are shipped and saved separately. `TypoZen_Themes.json` beside the app is the read-only
set that ships; **Save as New** writes your copy to the data folder, which is
preferred on load once it exists. An update replaces the shipped file and cannot touch yours.

### Privacy & what is remembered

| Setting | Default | Meaning |
| --- | --- | --- |
| **Privacy Mode** | **Off** | One switch: while on, **nothing that names a document, its contents, its position or its history is written**. Suppresses the tab session, reading positions, bookmarks and annotations, recent files, autosave, `debug.log`, and the document-identifying half of `settings.json` (last file, last content, search history, last query). Narration, with either narrator, renders into a temporary folder deleted when the window closes, a narrator cast saved meanwhile is kept only until then, and nothing is written to `narration.log`. A voice-clone recording started while Privacy Mode is on goes into that same temporary folder and goes with it when the window closes. The three switches it subsumes are **disabled** in the menu rather than silently overridden. **Not** suppressed: window size, theme, margins, spacing — those describe the app, not the reader, and losing them every launch would cost you something for no privacy in return. **Forward-looking**: it stops new writes, it does not delete what is already stored, except crash-recovery copies of unsaved text — bookmarks and annotations are your work, and a toggle that destroyed them silently would be indefensible. Use **Clear Stored Data** for that |
| **Privacy Mode — books** | — | A book must be unzipped to be read, and extraction is keyed by a _readable_ name (`Matter_-_Iain_M_Banks_68aa4804`), so the folder's existence alone says what you opened. Privacy Mode therefore **changes the destination** rather than sweeping afterwards: extraction goes to an opaquely-named directory under `%TEMP%`, deleted when the window closes and swept on a later launch if a crash prevented that. Large document and book *payloads* staged for the page (`localload`) follow the same rule. Books are served from their own virtual host (`localbooks`) so image URLs resolve from either root. The cost is re-extraction each session; within a session reopening stays fast |
| **Fast Start** (File → Settings) | On | After you close TypoZen, and once Windows has started and gone quiet, a fresh, empty copy waits in memory, unseen, so the next file opens in about a third of a second instead of one and a half. It holds no document and reads your session only when it is shown. It uses about 260 MB while it waits. Off, closing TypoZen unloads it completely and nothing starts with Windows. Switching it off in Windows' own Startup apps list is respected. The Store version starts with Windows through the package itself. To replace the files of the portable version, turn this off first or run `TypoZen.exe --unload` |
| **Autosave** (File → Settings) | **Off** | Saves a dirty document ~2s after typing stops. Only for a tab that **already has a file** — an unattended save must never raise a Save As dialog, so an untitled buffer stays untitled and is covered by session restore instead. A book is never written. Goes through the same save path as `Ctrl+S`, so the atomic write, per-tab line-ending fidelity and the overwrite-loss guard all apply. If the file changed on disk, Autosave does **not** overwrite it — it shows the disk-changed prompt instead |
| **Remember unsaved documents between sessions** | **Off** | When on, dirty/untitled tab bodies are stored for restore. When off, no unsaved text is kept once you close TypoZen. |
| **Crash recovery** | On | A couple of seconds after you stop typing, unsaved text is copied to TypoZen's own data folder, never to your file. If TypoZen or the PC stops without closing properly, the text comes back as an unsaved document the next time you start it, and your file is as you last saved it. The copy is deleted when you save, choose Don't save, undo back to the saved text, close the tab or close TypoZen. Privacy Mode makes no copies and deletes any there are. The last couple of seconds of typing can still be lost, and while a copy exists it is plain text on your disk |
| **Keep recent files list** | On | At the foot of **File → Open Recent**. Off stops listing the files you open and forgets the list, but not your favourites. Privacy Mode turns it off too |
| **Favourite files** | — | In **File → Open Recent**, the star on a highlighted row (or **F**) keeps a file in Favourites at the top, up to 10. A favourite stays until you remove it, even when its drive is unplugged, and **Clear recent list** leaves it alone. Privacy Mode adds none; **Clear Stored Data** removes them with the recent files |
| **Remove one file** | — | In **File → Open Recent**, the **×** at the right of a highlighted row (or **Delete**) takes that file off the list, recent or favourite. The file itself is not touched |
| **Clear Stored Data** | — | Wipes TypoZen cache/session data only — **not** your documents. One box per kind of data: unsaved text (kept for session restore and after a crash), open tabs, recent files (with the last file and folder), recent Search queries (with match-case/whole-word), pasted images, text read from scanned PDFs, saved web storage and browsing history (on next launch), reading positions, extracted books, the Library list and covers, bookmarks, added words, custom themes, view settings, diagnostic logs, and, once a narrator is installed or a voice recording is stored, narration audio, logs, casts and voice-clone recordings. Voices are kept. Each box remembers how you left it the last time you cleared; **Select all** and **Select none** set them all. Search history can also be cleared from the foot of the Search box's history list |

Also restored: window size and position, theme, margins, mode, line and paragraph spacing, justification, F8/F9, zoom, scrubber/status-bar visibility, chrome auto-hide, side-panel auto-hide, open tab paths **and each tab's column layout** (bodies only if the option above is on), last eight Search queries, last Search-box text, match case / whole word, and which sidebar tab (Outline/Search) was active.

### Network behaviour
**TypoZen itself requests nothing over the network** unless you turn on a feature that needs it: installing an extension (**File → Settings → Extensions**) downloads it while you watch, and nothing is fetched before or after; and **Smart Cast**, given your own Google Gemini key, sends the book's dialogue to Google. Privacy Mode switches Smart Cast off. Fonts are bundled, the editor page is served from disk through a virtual host, and the page issues no outbound requests — an installed extension is served the same way, from the data folder through a virtual host, so the speech engine and its model are read from disk rather than a CDN. A document that references a remote image (`![](https://…)`) will still load it — that is the document's request, not the app's.

**Read aloud uses the voices installed in Windows**, which run locally, and the optional Kokoro, Breeze and Qwen voices, which run on this PC. (Microsoft's online voices were removed in 0.20.10: Microsoft's service stopped accepting TypoZen.) A voice added to Windows by third-party software may itself go online — some adapters register web-based voices that send the text being read to a server. That is the voice's request, not TypoZen's, and choosing a local voice avoids it.

**The WebView2 runtime is a different matter, and it is not fully silent.** The environment is created with Chromium's background services disabled:

```
--disable-background-networking  --component-updater=url-source=http://127.0.0.1:9/
--disable-sync  --no-first-run  --no-default-browser-check
```

The second one points Chromium's component updates at a dead address on this PC, so nothing is fetched. Switching updates off outright also stops Chromium reading the hyphenation dictionary that ships with TypoZen.

Even so, the browser process holds **two TLS connections to Microsoft-owned addresses** from startup, with no page having requested anything. Measured, not assumed — and several further flag combinations (`--disable-domain-reliability`, `--no-pings`, `--no-service-autorun`, `--disable-breakpad`, various `--disable-features`) did **not** remove them.

The endpoint is **not identified**. It does not appear in the Windows DNS cache (Chromium resolves independently) nor in `--log-net-log` output, so no claim is made here about which service it is. No document content is involved either way.

Removing it entirely requires something outside the app — a firewall rule on `msedgewebview2.exe`, which is the shared runtime binary and would also block remote images, or machine-level Edge policy. Neither is applied.

## Extensions
**File → Settings → Extensions** downloads only while an install you asked for is running. Nothing is contacted at launch, and an extension you have not installed leaves no menu behind. See [Network behaviour](#network-behaviour).

| | Download | Where it goes |
|---|---|---|
| **Kokoro voices** | 192.3 MB (or 347.1 MB at full precision) | `extensions\Kokoro\` in the data folder |
| **Wiktionary dictionary** | 34 MB, 108 MB unpacked | `dictionaries\Wiktionary\` |
| **Whisper transcription** | 485.7 MB recommended (Small English). Also 161.8 MB (Base) or 1.4 GB (Medium). The program is included | `extensions\Whisper\` |
| **Qwen narration** (experimental) | about 13 GB; needs an NVIDIA graphics card with CUDA | `extensions\QwenTTS\` |
| **Breeze narration** (experimental) | about 12.3 GB; needs an NVIDIA graphics card with at least 12 GB | `extensions\BreezeTTS\` |

- **Install shows progress and can be cancelled.** Kokoro, Wiktionary and Whisper files land in a staging folder and are moved into place only when every one has arrived, so a cancelled or failed install leaves nothing behind. A cancelled Qwen install keeps what it has downloaded and carries on from there next time
- **Qwen narration is experimental: download and use it at your own risk.** It has been tested on one PC (an RTX 4070 Ti) and asks before it downloads anything. It is a 1.7-billion-parameter speech model running on your own graphics card. Install fetches its own Python (checked against its SHA-256), its libraries and its models, each at a pinned version; afterwards it runs with the network off. On an RTX 4070 Ti it holds about 4.3 GB of the card's memory while loaded, about 6 GB while rendering, and gives the card back after 15 minutes unused. Remove keeps your voices, casts and settings. The narrator is not reliable with digits (it read "£86,000 - £117,800" as "minus", and dropped or invented digits), so TypoZen gives it numbers as words, British style: amounts, ranges ("to"), dates, times, percentages, years and plain numbers — "£86,000 - £117,800" is spoken as "eighty-six thousand pounds to one hundred and seventeen thousand eight hundred pounds". Only what is spoken changes; the Windows and Kokoro voices do this themselves. Designing a voice is in [The Qwen narrator](#the-qwen-narrator); giving characters their own and directing a line are in [Characters, voices and directing a line](#characters-voices-and-directing-a-line)
- **Breeze narration is experimental too**, tested on the same PC. It is a 3-billion-parameter speech model; install fetches its own Python, its libraries, its code (each file checked against its SHA-256) and its model (checked against the published checksums), each at a pinned version, and afterwards it runs with the network off. It holds about 10 GB of the card's memory while reading, so the Qwen narrator is stopped while Breeze runs, and the other way round. Remove keeps your voices. See [The Breeze narrator](#the-breeze-narrator)
- **The Wiktionary archive is checked against its SHA-256** before it is unpacked. The Whisper program and its model are checked the same way
- **Whisper runs on the processor**, not the graphics card, so a narrator can stay loaded. It is English. Small is selected until you choose another; remove the extension to pick Base or Medium. It is not in the installer
- **Remove deletes the folder.** A menu that extension added disappears with it
- **The speech engine is rewritten as it installs.** `kokoro-js` has two addresses baked in — a model host and one hardcoded URL for the voice files — that no setting covers. Both are rewritten to point at the local folder, and each must appear exactly once: if a future version of the library moves them, the install stops rather than leaving an engine that quietly calls out
- **All are optional in the real sense.** The built-in dictionary and the Windows voices are unaffected, and **File → Settings → Dictionary** switches between dictionaries once there is more than one

**More voices.** Any voice installed into Windows appears in **Windows Installed Voices** and **Voice Sampler** with no change to TypoZen — commercial SAPI 5 voice packs, for example. Windows' Narrator "natural" voices are a special case: Windows makes them available to Narrator only, not to other apps. Third-party adapters exist that register them as ordinary SAPI 5 voices, and TypoZen lists whatever such an adapter registers; they are not part of TypoZen, depend on details of Windows that can change with an update, and some also offer online voices that send the text being read to a web service.

## Narration with Qwen and Breeze

The two optional narrators, Qwen and Breeze, install from **File → Settings → Extensions** and read with expressive, local neural voices; everything here applies only once one of them is installed.

### The Qwen narrator

Once Qwen narration is installed, **File → Read Aloud → Qwen Narrator** lists the voice in use, your favourites and the last few you chose, with **All voices...** at its foot for the rest (see *Choosing among many voices* below). Choosing one makes **Read aloud**, **Read** and **Read from here** use it. **Narrator Manager...**, in the same menu, is where the narrator voice, the instructions and this book's characters are set. A line that has not been rendered before can take about a minute while the model starts; a line rendered before plays at once. The status bar names the voice, and says when the narrator is starting or preparing. One word from **Look up** is spoken by the quick voice on the computer closest to the narrator, because the narrator takes too long to start for a single word.

**A voice is a person. An instruction is how they speak.** **Manage voices...** designs a voice from a short description — age, accent, pitch, pace — and brings back three candidates in about a minute and a half. Name the one you want and it is kept. The same description will not produce that voice again, so **Export...** writes a `.tzvoice` file and **Import...** brings it back, on this PC or another. Import checks that the file is a real voice. Those actions happen at once. **Save** and **Cancel** on Narrator Manager cover the instruction, the cues and the cast; closing that window with unsaved changes asks. The model also includes two English speakers, Ryan and Aiden. A voice you design is the one to assign: the description fixes who is speaking, and the instruction is what shifts the delivery.

**Working with voices.** **Play sample** plays the selected voice. Right-click it to **Change sample text...**, **Change sample instruction...**, or **Use the default sample**, which plays each voice's own recording; your choice is kept between sessions. A voice's description can be selected and copied, and right-clicking a voice in the list offers **Copy description** and **Use as starting point**; **Start from the selected voice** does the same, putting its description in the design box to change and design again. **Delete...** removes a voice you made. A voice made with the Qwen narrator is used by Breeze too, so it goes from both, and TypoZen says so before it does.

**The narrator's instruction** is told, and not spoken, for the narration. It is used exactly as written. Leave it empty and the narration is read with no instruction. The presets are starting points: **None (the model unguided)**, **Standard**, **Warm**, **Brisk** and **Dramatic**. **Save as preset...** keeps one of your own.

**Cast for this book** is there when a document is open. **Find characters** reads the quotations. In an ePub it reads the chapter you have open; in a text or Markdown file it reads the file. A name is listed once it has at least two quotations, the most frequent first, up to thirty. Give a character a voice and their quotations are spoken in it. Leave the voice empty and those lines stay with the narrator, and an instruction on that row is not kept. The instruction on a row that has a voice is that character's standing delivery, told and not spoken, on every line of theirs. Leave it empty and their lines get no instruction. The play control on the row speaks "You should have waited for me." in that row's voice and instruction, saved or not, so the voice can be heard before Save. Read aloud uses the cast that was saved.

Who reads each quotation, and how each line is directed — the boxes, Emotion cues and the tags you can write in the text — are in [Characters, voices and directing a line](#characters-voices-and-directing-a-line), which applies to both narrators.

**Speed** for the narrator is the one Read Aloud speed, in **File → Read Aloud → Speed** or on the reading bar. The narrator's audio is played faster or slower, not prepared again, and **Try it** plays at that speed.

**Try it**, on the right of Narrator Manager, plays the text in its box with the settings on the left, saved or not. One paragraph per line. **Use text selected in the document** fills the box, and **Ctrl+Enter** plays. **What the narrator was told** shows the instruction each piece was given. Play, change a setting, and play again: **Current** and **Previous** switch between the two. **New take** renders the same settings again, so a real change can be heard apart from one take's luck. Reading the book always uses the first take. Try it reads the whole line in the narrator voice and does not give a character their own voice. To hear a character, use the play control on their cast row, or read the book.

### The Breeze narrator

Breeze narration is a second narrator, beside Qwen rather than instead of it. Once installed, **File → Read Aloud → Breeze Narrator** offers its voices, as the Qwen menu does, and reads with it. It starts speaking within a few seconds of **Read aloud**, because it renders one piece at a time; the narrator itself takes about 40 seconds to start (about two and a half minutes the very first time, while it prepares the graphics card).

**Choosing among many voices.** A narrator can have dozens of voices, so its menu keeps to the voice in use, your favourites (marked ★) and the last five you chose, grouped female, male, then neutral or not known, with a divider between the groups. **All voices...** at the foot of the menu, also reached from the reading bar's voice button, opens the whole list: type to search names and descriptions, narrow it to **Narrator** or **Character** voices and to a gender, and press **Sample** to hear one. Double-click a voice, or select it and press **Use voice**, to read with it; a reading already under way goes on from the same paragraph. The star beside each voice makes it a favourite. The **narrator / character** button says what the voice is for: character voices, such as the generated archetypes, are meant for a cast and are left out of the Narrator view, and you can move any voice either way. A voice's gender comes from its own details or its description; where neither says, it appears only under **Any gender**. **Manage voices...** opens Narrator Manager on its **Manage voices** tab, where voices are made, cloned and deleted; its **Favourites...** button opens the same list again for stars and narrator / character only, without **Use voice**, because Narrator Manager sets the voice with its own **Save**.

**When it is on the graphics card.** With a Breeze voice chosen, the narrator starts in the background when you open an ePub (or TypoZen reopens one), when you choose a Breeze voice, when you open Narrator Manager, and on Read aloud. That is what lets Read aloud start at once in a book; in a Markdown or text file the first Read aloud waits for it. While loaded it holds about 10 GB of the card's memory, whether or not anything is being read. It lets go 15 minutes after it was last used, when TypoZen closes, or at once when you choose a Kokoro voice, which runs on the card too; closing the book or choosing a Windows voice does not release it sooner. A game or another program that needs the card's memory meanwhile may run slower, or refuse to start.

**It reads your Qwen voices.** Every voice designed for the Qwen narrator is a recording, and Breeze speaks in it from that recording, so the voices and the casts you made work with either narrator. With both installed, the **Narrator** choice at the top of **Narrator Manager** says which one you are setting up and, when you save, which one Read Aloud uses. The instruction, the emotion cues and the casts are shared by both.

**Design a voice.** **Manage voices...** with Breeze chosen designs from a description, as with Qwen, but brings back two candidates in about half a minute. Each candidate's **Play** plays the voice reading the design passage, which is the recording Breeze speaks from afterwards. A voice designed with Breeze is Breeze's only.

**Clone a voice from a recording.** On **Manage voices**, with Breeze chosen, the **Clone voice** tab takes 3 to 20 seconds of one person speaking clearly, and exactly the words they say. The easiest way is to record them reading the design passage, which **Use the design passage** puts in the box. **Use from** and **to** are seconds into a longer recording. Play, Transcribe and the candidate all use that stretch, and it still has to be 3 to 20 seconds. Leave them empty to use the whole recording. Transcribe uses Whisper when that extension is installed, and Windows speech recognition when it is not. Breeze makes one candidate; play it, name it, keep it. A cloned voice is Breeze's only. Clone only a voice you have the right to use: your own, or with the speaker's permission.

**Sounds in the text.** Breeze performs **Performative Audio Cues**: a sound written in round brackets, such as `(giggles)` or `(cough)`, where it should happen. They are for Breeze; with Qwen they are simply part of the text it is given. The instructions and moods in [Characters, voices and directing a line](#characters-voices-and-directing-a-line) work with Breeze too.

**How strongly it acts.** Every instruction Breeze is given — an emotion cue, a bracket of your own words, a mood tag — is followed with an **Emotion strength**, set in Narrator Manager under **Emotion cues**: 1 barely, 4 by default (Breeze's own recommendation), up to 10. A number at the end of a bracket sets it for the stretch that bracket directs: `"[shouts loudly:9] Get out!"`, `[sad:9]`. A character in **Cast for this book** has a strength of their own for all their lines, 4 unless you change it on their row; the Emotion strength setting then applies to the narration. The number is never spoken, and the Qwen narrator, which has no strength, ignores it. A line with no instruction is not affected; a line with one takes about half as long again to prepare.

**Licence.** Breeze TTS 2's model is licensed by its makers for research and non-commercial use only, and that includes the audio it makes on your PC: listening to your own books is fine; selling or publishing the audio is not, without their permission. Install shows this before anything is downloaded.

### Characters, voices and directing a line

This applies to both narrators. The narrator reads the whole book, except the dialogue of characters you give a voice: their quoted lines are read in that voice, and the narrator reads everything else, "she said" included. How each line sounds comes from **global** instructions, which you set once in Narrator Manager, and — in a Markdown or text file — **local** instructions you write in the text.

#### Using tags

To determine how tags affect delivery, TypoZen uses a **strict positional logic**. Square brackets hold instructions: your own words, or one of the built-in moods below.

1. **In-Quote Instructions `[ ]`**: written inside a quote, they direct that quote only. They take effect from their exact position until the end of the quote or until a new instruction inside the quote is hit.
2. **Narrator Instructions `[ ]`**: written outside quotes, they direct the narrator — including a quote the narrator reads for a character with no voice, unless that quote has its own instruction. They take effect from their exact position until the end of the paragraph or until a new outside-quote instruction is hit.
3. **Single and double brackets**: `[ ]` is added to that voice's usual instruction — the character's cast box, or the narrator's box — and the Emotion cue words still follow. `[[ ]]` replaces both. Either kind takes over from the instruction before it.
4. **Performative Audio Cues `( )`**: a sound in round brackets, such as `(giggles)` or `(cough)`. They are not instructions: TypoZen leaves them in the text as written, and Breeze performs them where they stand, in the voice reading that text. Breeze only. See **Performative Audio Cues** below for which words work.

In your own text, square brackets are always instructions; a sound is never written in them. `[laughing]` is an instruction, like `[sadly]`.

Because tags apply exactly from where they are placed, placing a tag in the middle of a sentence will cleanly cut the audio piece there and shift the delivery going forward. 

**Example:** `[steady, whisper] Anna said "[Angry] I am mad at you. [Softly] But I forgive you anyway (giggles)". [excited, loud] Surprising even herself.`

| Text Segment | Read by | Directed by | Notes |
|---|---|---|---|
| `Anna said` | narrator | *steady, whisper* | Applied immediately outside the quote. |
| `I am mad at you.` | Anna | *Angry* | Applied immediately inside the quote. |
| `But I forgive you anyway (giggles)` | Anna | *Softly* | Takes over from *Angry*. `(giggles)` is performed natively by Breeze. |
| `Surprising even herself.` | narrator | *excited, loud* | Takes over from *steady, whisper*. |

- An ePub cannot be edited, so it has no instructions of yours; how its own brackets are read is under **ePubs** below.

#### Who reads a line of dialogue

The same in every kind of document. The first row that fits wins.

| In the text | Read by |
|---|---|
| A quote **Smart Cast** (AI Script Director) mapped in this paragraph | the scripted character, with their delivery cue |
| A name and a speaking word in the quote's sentence: `"Go," Tom said.` · `Tom asked, "Where?"` · `"Go," said Tom.` | Tom |
| One person speaking to another: `"Go," Jill told Paul.` | Jill, the speaker, not Paul |
| The same words as a quote Smart Cast mapped in another paragraph | the scripted character, with their delivery cue |
| No speaking word, but someone acts beside the quote: `Tom turned to Anna. "We have to go."` | Tom, who acts, not Anna |
| Voice attribution right after a quote: `“Here we are!” The voice was Duke Leto’s.` | Duke Leto |
| *she* or *he*: `Anna stood up. "Go," she said.` | Anna, when the paragraph names only one character |
| *she* or *he* beside someone else's name: `"Go," she told Tom.` | the narrator: Tom is being spoken to, so "she" is someone else |
| *she* or *he* in a paragraph naming two characters, or none | the narrator |
| A line with nothing naming its speaker, even in a back-and-forth: `"Hello," Tom said.` / `"Hi," Anna said.` / `"How are you?"` | the narrator for `"How are you?"`: TypoZen does not guess who speaks next. Smart Cast maps such lines in the paragraphs it reads |
| A character with no voice in the cast | the narrator |

- When the speaker is unclear, the narrator reads the line — never the wrong character.
- Names count as written in full: **Mr Bennet** and **Mrs Bennet** are two characters. A surname on its own matches only when one character has it.
- Backward voice attribution: sentences like `The voice was [Name]’s` or `The voice belonged to [Name]` immediately following a quotation attribute that line to the named character.
- Dialogue can use double quotes (`"…"` or `“…”`) or, as British books do, single curly quotes (`‘…’`).
- To make sure a line goes to the right character in your own text, give it a name and a speaking word: `"Go," Tom said.`

#### Global instructions — set once, apply everywhere

| Setting | Where | Applies to |
|---|---|---|
| The character's **Instruction** box | Narrator Manager > Cast for this book | every line of that character: `gruff and slow` |
| The narrator's **Instruction** box | Narrator Manager > Reading | everything the narrator reads; never a character who has a voice |
| **Emotion cues** (ticked, the default) | Narrator Manager > Reading | each quote's own describing words are added for that quote only: `"Go," she whispered.` is whispered, the narration around it is not. Words that only say someone spoke — *said*, *asked*, *told*, *replied*, *answered*, *added* and the like — and the person spoken to are left out. A quote with `!` sounds emphatic; one ending in `—` or `...` sounds broken off. A mostly italic paragraph is read as a private thought |
| **Emotion strength** (Breeze) | Narrator Manager > Emotion cues | how strongly Breeze follows any instruction, 1 to 10; 4 by default |

An empty box means no instruction.

#### Detailed local examples

With Tom's **Instruction** box set to `gruff and slow`, and the narrator's to `measured`:

| Text | Tom reads the quote and is told | The narrator reads the rest and is told |
|---|---|---|
| `"Go," Tom said.` | `gruff and slow` | `measured` |
| `"Go," Tom said quietly.` | `gruff and slow, quietly` | `measured` |
| `"[angrily] Go," Tom said quietly.` | `gruff and slow, angrily, quietly` | `measured` |
| `"[[angrily]] Go," Tom said quietly.` | `angrily` | `measured` |
| `"[angrily] Get out. [softly] Please," Tom said.` | `gruff and slow, angrily` for *Get out.*, then `gruff and slow, softly` for *Please,* | `measured` |
| `[angrily] "Go," Tom said.` | `gruff and slow` | `measured, angrily` — the bracket is outside the quote |
| `"Go," Tom [wearily] said.` | `gruff and slow` | `measured` for *Tom*, then `measured, wearily` for *said.* |
| `[slowly] The door opened. "Go," Tom said.` | `gruff and slow` | `measured, slowly`, for *The door opened.* and *Tom said.* |
| `[[slowly]] The door opened. "Go," Tom said.` | `gruff and slow` | `slowly`, for both |

- A character with no voice is read by the narrator, told the quote's own bracket if it has one, and otherwise whatever the narrator is being told there: `[slowly] The door opened. "Go," Mara said.` is all `measured, slowly`.
- Brackets side by side are one instruction: two singles are both added, in order; a double overrides them.
- `:1` to `:10` at the end, inside the brackets, is Breeze's strength for that stretch: `"[shouts:9] Get out!"`.
- An instruction can be a full sentence: `[Read it plainly. Speak softly]`.

#### Performative audio cues

A sound in round brackets, where it should happen: `"Stop it (giggles)," Anna said.` TypoZen does not read or change it; Breeze decides whether it knows the word. Breeze only.

- Tried in TypoZen and performed: `(laughing)` `(giggles)` `(gasp)` `(sigh)` `(sighing)` `(cough)` `(clears throat)` `(snorts)`; `(snorts)` is the weakest.
- Tried in TypoZen and **not** performed: `(laughs)`.
- Named in Breeze's own documentation: `(laugh)` `(sigh)` `(cough)` `(clears throat)`.
- Reported to work elsewhere, not yet tried in TypoZen: `(chuckles)` `(gasps)` `(sighs)` `(coughs)` `(inhales)` `(exhales)` `(breathing heavily)` `(yawns)` `(smacks lips)` `(sobs)`.

#### Built-in moods

These words in square brackets change the delivery from where they stand, single or double. Put them inside a quote for that character, outside quotes for the narrator. Qwen follows them only slightly.

| Kind | Tags |
|---|---|
| Moods — to the end of that quote, or of that stretch of narration | `[sad]` `[angry]` `[excited]` `[amazed]` `[serious]` `[sarcastic]` `[curious]` `[mischievously]` `[crying]` `[panicked]` `[tired]` `[asmr]` `[singing]` `[whispers]` `[very slowly]` `[very fast]` `[like dracula]` `[deep and loud shouting]` |

#### Smart Cast & the voice repertory

Under **Narrator Manager > Cast for this book**, TypoZen provides automated casting and script direction:

- **Find characters**: Scans the book locally and extracts every named speaker, counting their spoken lines.
- **Smart Cast** (Google Gemini): Runs a two-phase AI Script Director pass with live batch progress:
  1. *Dramatis Personae:* Uses the book's title and up to 12 dialogue excerpts sampled across the chapter/document to identify the work's speaking cast (or, for unrecognized texts, only the speakers present in the excerpts), canonicalizing names and aliases/honorifics, estimating novel dialogue prominence, and matching each character to the best voice in your library or the 19 universal vocal archetypes.
  2. *Dialogue Attribution:* Attributes up to 200 dialogue paragraphs from the current chapter/document in 40-block batches (preserving partial progress if a later batch fails) to resolve multi-turn banter, unlabelled quotes, and emotional delivery cues without gateway timeouts; later chapters and remaining dialogue use the local speaker rules above together with the saved character alias map (`aliases`).
  - **Script chapter**: Runs Phase 2 dialogue attribution only for the current chapter using your existing character list and custom voice choices, merging the new chapter's quotes into the book's script without re-running Phase 1 or overwriting your cast.
  - **Auto-script new chapters in the background with Gemini** *(off by default)*: Optional checkbox right below **Smart Cast**. When ticked on a book that has a cast and a configured Gemini API key, TypoZen automatically scripts unscripted chapters in the background when narration begins on a new chapter or when the next chapter is imminent during reading, merging the new dialogue attributions seamlessly without interrupting playback.
  - Both on-demand and background Smart Cast are switched off while Privacy Mode is on, because they send the chapter's dialogue to Google.
  - While an on-demand pass runs, the button reads **Stop Smart Cast** (or **Stop Scripting**). Stopping leaves the cast as it was.
- **Clear cast & Row Removal (`✕`)**: **Clear cast** resets all character assignments, line instructions, and AI script overrides for the current book in one click, while the **`✕`** button on each row removes an individual character.
- **Readable Cast Storage**: Per-book casts, character alias maps, and Smart Cast quote mappings are saved as clean, multiline formatted JSON in `%LocalAppData%\TypoZen_Cache_Portable\extensions\QwenTTS\cast\<BookHash>.json` (`book`, `cast`, `names`, `say`, `strength`, `script`, `cues`, and `aliases`).
- **API Key & Model Settings**: Configure your Google AI Studio API key and choose Gemini models:
  - *Storage:* The API key is stored on your PC, encrypted with Windows DPAPI, in `gemini\gemini.key` inside TypoZen's own data folder (`%LOCALAPPDATA%\TypoZen_Cache_Portable` for the installer build; the Store build has its own). A key saved by 0.16.25 or earlier in `%LOCALAPPDATA%\TypoZen\` is moved there the first time it is used.
  - *Model Configuration (`gemini.json`):* Stored beside the key, in `gemini\gemini.json`. You can inspect or update the primary model (`gemini-3.8-flash` by default), the automated fallback model chain, and the REST endpoint URL whenever Google releases new models.
  - *Direct In-App Access:* In the **API Key...** dialog in Narrator Manager, click **Find gemini.json 📁** to reveal and highlight the configuration file in Windows File Explorer, or click **Open File ✎** to open it directly in your text editor. You can also adjust the primary model directly in the dialog.
  - *Automatic Fallback Protection:* If the primary model hits a quota limit (HTTP 429/503) or is retired (HTTP 404), TypoZen automatically cycles through the configured fallback chain (`gemini-3.5-flash-lite`, `gemini-flash-lite-latest`, `gemini-3.1-flash-lite`, `gemini-3.6-flash`, etc.). If `gemini.json` is missing or corrupted, TypoZen safely falls back to built-in defaults.
  - *Developer Overrides:* `GEMINI_MODEL`, `GEMINI_API_KEY`, and `GEMINI_API_ENDPOINT` environment variables take precedence if specified.
  - *Quota Note:* Developer API keys from [Google AI Studio](https://aistudio.google.com/app/apikey) use their own platform quotas. A consumer Google One / Gemini Advanced ($20/month) subscription applies only to consumer chat (`gemini.google.com`) and does not increase AI Studio API limits. For higher API rate limits, link pay-as-you-go billing in Google AI Studio / Google Cloud.

##### The 19 universal voice archetypes (Breeze)

| Archetype ID | Voice Archetype | Profile | Example Roles |
|:---|:---|:---|:---|
| `hero-youth-m` | **Hero / Youth (Male)** | Clear bright tenor, earnest, thoughtful, sharp diction | Protagonists, young heroes, squires |
| `noble-matriarch-f` | **Noble Matriarch (Female)** | Soft contralto, composed, serene, quiet authority | Queens, matriarchs, diplomats |
| `ruler-commander-m` | **Ruler / Commander (Male)** | Deep resonant baritone, dignified, natural command | Emperors, dukes, fleet commanders |
| `crone-inquisitor-f` | **Crone / Inquisitor (Female)** | Dry, raspy elderly voice, cold imperious severity | High priestesses, dowagers, witches |
| `veteran-soldier-m` | **Veteran Soldier (Male)** | Rough gravelly baritone, battle-scarred, loyal warmth | Veteran captains, warriors, marshals |
| `servant-companion-m` | **Servant / Companion (Male)** | Grounded baritone, candid, loyal retainer, dry wit | Sidekicks, faithful retainers, companions |
| `maid-attendant-f` | **Maid / Attendant (Female)** | Practical warm alto, bustling, firm, slightly maternal | Housekeepers, attendants, maids |
| `guard-sentry-m` | **Guard / Sentry (Male)** | Gruff tenor/baritone, blunt military brevity, vigilant | Palace guards, sentries, watchmen |
| `fierce-warrior-f` | **Fierce Warrior (Female)** | Clear resonant mezzo, fierce, direct, ringing intensity | Shieldmaidens, rebels, desert fighters |
| `arrogant-noble-m` | **Arrogant Noble (Male)** | High-strung tenor, petulant, proud, theatrical | Spoiled princes, vain rivals, duelists |
| `scheming-courtier-m` | **Scheming Courtier (Male)** | Silky smooth baritone, oily, polished, sinister warmth | Whispering viziers, corrupt advisors |
| `scholar-mentat-m` | **Scholar / Mentat (Male)** | Precise elderly intellectual, dry calculating diction | Mentats, philosophers, librarians |
| `twisted-minion-m` | **Twisted Minion (Male)** | Sibilant tenor, purring whisper, gloating, cruel | Poisoners, torturers, sinister henchmen |
| `tyrant-overlord-m` | **Tyrant / Overlord (Male)** | Deep rumbling bass, heavy, guttural, menacing | Galactic tyrants, warlords, autocrats |
| `nomad-chieftain-m` | **Nomad Chieftain (Male)** | Weathered desert baritone, solemn, sand-blown, reverent | Clan naibs, desert elders, guides |
| `sorrowful-healer-m` | **Sorrowful Healer (Male)** | Soft-spoken tenor, melancholic, weary grief | Tragic informants, healers, doctors |
| `synthetic-drone-x` | **Synthetic Drone (Neutral)** | Crisp synthesized cadence, ultra-articulate, dry wit | Ship AIs, androids, culture drones |
| `ingenue-ward-f` | **Ingenue / Ward (Female)** | Lyrical soprano, sweet, innocent, melodic delivery | Young princesses, gentle wards, maidens |
| `alien-emissary-x` | **Alien Emissary (Neutral)** | Spacious ethereal cadence, ancient, enigmatic | Cosmic entities, telepaths, emissaries |

#### ePubs — what the app does by itself

An ePub cannot be edited, so it has no instructions of yours:

| | What happens |
|---|---|
| Who reads each line | the rules in **Who reads a line of dialogue** above |
| Global instructions | the character's and narrator's boxes, as everywhere |
| Each line's own colour | **Emotion cues**: the book's describing words (`she whispered`), `!`, a trailing `—` or `...`, and italic thoughts |
| Square brackets in the book | the built-in mood words (`[sad]`) are performed, and Breeze performs the sound words `[laughing]` `[giggles]` `[gasp]` `[sighing]` `[cough]` `[clears throat]` `[snorts]`; any other brackets are read aloud as part of the text |
| Round brackets in the book | sent to the narrator as part of the text, so Breeze performs a word it knows as a sound: `(sigh)` |

#### Checking

- **Narration Monitor** (**File > Read Aloud**, also in the reading bar's voice menu while a reading is underway) shows, as a book is read, who spoke each line, in which voice, and exactly what the narrator was told.
- **Try it** in Narrator Manager plays any text with the settings on screen and shows what the narrator was told. It has no cast, so every line in it is the narrator's.

#### Tips

- `"Go," Tom said.` is the most reliable way to give a line to a character.
- Several similar words move a voice more than one: `whispers, speaks very quietly, softly, low pitched and very slowly`.
- Keep describing words simple — *she said quietly* — and leave Emotion cues ticked.

## Keyboard shortcuts
| Action | Shortcut |
| --- | --- |
| Sidebar (Outline/Search) | `Alt+\` |
| Find | `Ctrl+F` |
| New | `Ctrl+N` |
| Open | `Ctrl+O` |
| Save | `Ctrl+S` |
| Save As | `Ctrl+Shift+S` |
| Print, or save as PDF | `Ctrl+P` |
| Fullscreen | `F11` |
| ZenMode | `F12` |
| Go to page (paginated document or PDF; a book has none) | `Ctrl+G` |
| Search sidebar | `Alt+S` |
| Previous / next search result (when matches exist) | `Up` / `Down`, or `F3` / `Shift+F3` |
| Turn the page (any paginated mode) | `PageUp` / `PageDown`, or the wheel |
| Move a screen up / down, the cursor with it (Preview and Source, as in Notepad) | `PageUp` / `PageDown` |
| Select a page up / down from the caret (Preview and Source) | `Shift+PageUp` / `Shift+PageDown` |
| Turn the page while search has matches | `Left` / `Right` (paginated); also `PageUp` / `PageDown`. In Reader or a book, `Space` / `Shift+Space` too |
| Turn the page (Reader / book, no search hits) | Arrows, or `Space` / `Shift+Space` |
| Find & Replace | `Ctrl+H` |
| Bookmark this paragraph (toggle) | `Ctrl+Shift+M` |
| Show the Marks pane | `Ctrl+Shift+P` |
| Back to where you were (after a search result, outline entry, bookmark or Go to Page) | `Ctrl+Shift+J` |
| Bold / Italic / Link | `Ctrl+B` / `Ctrl+I` / `Ctrl+K` |
| Strikethrough | `Ctrl+Shift+X` |
| Heading 1–6 (the same key again: normal text) | `Ctrl+1` … `Ctrl+6` |
| Insert table | `Ctrl+T` |
| In a table: next cell / next row / new line in the cell | `Tab` / `Enter` / `Shift+Enter` or `Ctrl+Enter` |
| Close tab (or exit Library & free its renderer) | `Ctrl+W` |
| Toggle book Library | `Ctrl+L` |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` |
| Paste as plain text | `Ctrl+Shift+V` |
| Open File / Edit / Format / View / Help | `Alt+F` / `Alt+E` / `Alt+O` / `Alt+V` / `Alt+H` |
| Run a menu item | its underlined letter, once the menu is open: `Alt+E`, `P` pastes |
| Right-click menu at the text cursor | `Menu` key or `Shift+F10` |
| Help (syntax & shortcuts) | `F1` |
| Focus mode | `F8` |
| Typewriter scroll | `F9` |

Each underlined letter is used once in its menu (the right-click menu included), so one key runs the item. Lists of names — recent files, voices, themes — have no letters.

**Menus (no default shortcut):** View → Theme → Customise Theme… · View → Line Spacing, Paragraph Spacing, Margins, Justified · File → Privacy Mode, Settings

Mode (Source / Preview / Reader) is the toolbar's Mode control, and **View → Mode**, with **View → Layout** (Scroll / 1 Page / 2 Pages, and 2 Pages, Scrolling for a PDF) for its layout control; an item is greyed exactly where its button is. Mode has no keyboard shortcut. `Ctrl+/` used to toggle Source and was removed: it duplicated one third of a three-state control, and a chord that cycles a state you cannot see is worse than the control that shows it.

## Architecture & tech stack
TypoZen is a hybrid native-web application: a **C# WPF host shell** wrapping a **Microsoft Edge WebView2** document engine, designed for instant startup, local-first privacy, and a small footprint. Because `TypoZen.xaml`, `TypoZen_Template.html`, the JavaScript modules, and `TypoZen_Themes.json` are loaded from disk at runtime, the UI, editor engine, and themes can be modified without recompiling C#.

### System overview & source layout

| Layer | Files | Responsibility |
| --- | --- | --- |
| **WPF Host & Window Shell** | `TypoZen_App.cs` and the `TypoZen_*.cs` parts of the same window, `DetachedTabWindow.cs`, `Dialogs.cs`, `DialogTheme.cs`, `SafeFile.cs`, `SettingsFile.cs`, `TypoZen.xaml` | Single-instance IPC pipe, title-bar tab strip, detachable peer windows sharing the live WebView surface, recursive theme & DWM title-bar styling, atomic file I/O, session & per-type view profiles, `FileSystemWatcher` disk-conflict guard, and the `WebMessageReceived` host↔page bridge. |
| **Books, Library, PDFs & Lexicon (C#)** | `EpubReader.cs`, `LibraryCatalog.cs`, `TypoZen_Library.cs`, `PdfPictures.cs`, `SpellCheck.cs`, `Lexicon.cs` | Zip/OPF/spine ePub extraction (`localbooks` virtual host), background Library scanner & cover cache (`library.html`, `css/library.css`, `js/library.js`), **PdfPig** raw stream image extraction and Windows OCR, background STA thread WPF spellchecker (`SpellCheck.cs`), and stride-indexed on-disk WordNet lookup (~200 KB RAM, ~0.15 ms/lookup). |
| **Speech, AI & Extensions (C#)** | `TypoZen_TTS.cs`, `EdgeSpeechClient.cs`, `Extensions.cs`, `ExtensionsDialog.cs`, `NarratorEngine.cs`, `BreezeNarrator.cs`, `QwenNarrator.cs`, `QwenInstaller.cs`, `GeminiDirector.cs`, `NarratorDialog*.cs`, `VoicePicker.cs`, `NarrationMonitor.cs` | SAPI 5 and `Windows.Media` speech, the Microsoft Edge online-voice client (switched off since 0.20.10, `EdgeSpeechClient.Offered`), SHA-256 verified extension installer, loopback HTTP management for the local Python CUDA sidecars (Breeze TTS 2 & Qwen3-TTS), and DPAPI-encrypted Google Gemini Smart Cast director. |
| **Document Engine (WebView2)** | `TypoZen_Template.html`, `css/typozen.css`, `js/modules/load-order.json` | Hosted via `WindowsFormsHost` (`Microsoft.Web.WebView2.WinForms`). Classic scripts sharing global scope, one concern each, loaded in the order that file gives. |
| **Editor & Layout Modules (JS)** | `01`–`03`: state, layout, find, marks, spelling, shell. `04`–`05`: lists, undo, selection, the document and every edit (`05a-edit.js`). `06`–`11`: rendering and ePub, stats, code colours, speech, PDF, print. Table: `docs/architecture.md` | **Live Preview** is a bespoke vanilla-JS block engine (`DocumentModel` + viewport virtualization and 800-block `PageChunks` windowing). **Source Mode** wraps **CodeMirror 6** (`01a-source.js`). **PDF View** wraps **PDF.js** (`10-pdf.js`) with layout-inferred paragraph extraction for Read Aloud and in-place PDF annotation saving. |

### Speech & AI engines
- **Windows voices:** The host speaks through Windows' own SAPI 5 (`System.Speech`) and `Windows.Media` engines, with 1 second of leading silence so sleeping HDMI/Bluetooth outputs do not clip the first word.
- **Microsoft Online Voices**: removed in 0.20.10. Microsoft's Edge speech service began refusing TypoZen (403); the client is kept, switched off, in `EdgeSpeechClient.cs`.
- **Kokoro-JS** (extension): On-device neural TTS using `fp16` ONNX models over WebGPU (`localextensions` virtual host, rewritten on install so zero external URLs remain).
- **Breeze narrator** (extension): Breeze TTS 2 (3B parameters) in an isolated local Python/CUDA sidecar (~10 GB VRAM while active), supporting zero-shot voice cloning, emotion strength (`1`–`10`), and performative audio cues (`(giggles)`, `(sigh)`).
- **Qwen narrator** (extension): Qwen3-TTS (1.7B parameters) in its own local Python/CUDA sidecar (~4.3–6 GB VRAM), supporting natural-language voice design. Only one GPU narrator runs at a time, releasing VRAM after 15 minutes idle or immediately when switching to Kokoro.
- **Narration pipeline & homograph resolution:** Text is normalised with British-style number expansion (`speakNumbers` in `09c-narration-text.js`), grammatical homographs (*lives*, *read*) are resolved offline via **Compromise.js** (`08b-compromise.js`), and character casts/cues are dispatched per paragraph and inspected live in `NarrationMonitor.cs`.
- **Smart Cast & Whisper:** `GeminiDirector.cs` maps novel dramatis personae and chapter dialogue batches via the Gemini REST API (`gemini.json` fallback chain); `whisper-cli.exe` (CPU OpenBLAS build) transcribes reference audio for voice cloning without contending for GPU memory.

### Key engineering invariants
- **`DocumentModel` is the single source of truth:** Under scroll virtualization (≥ 2,000 blocks or ≥ 120 KB) or page windowing (`PageChunks.size = 800` blocks), the DOM holds only a sliding window. Every save, copy, export, print, and search operates on `DocumentModel`, never by scraping mounted DOM nodes.
- **Non-destructive highlights via the CSS Custom Highlight API:** Search hits, user annotations, spellcheck squiggles, and fenced code syntax tokens (`08-code.js`) are painted with `CSS.highlights` ranges rather than injecting `<span>` or `<mark>` elements into `.block` nodes, preventing DOM mutations from corrupting `data-raw` during Markdown round-trips.
- **ePub stylesheet allowlisting & character-weighted font normalisation:** `EpubReader.cs` extracts raw spine HTML without lossy Markdown conversion. In `06-render-epub.js`, publisher CSS is parsed and filtered through a safe property allowlist (`rem` → `em`, `page-break-before` → `break-before: column`, `text-align: justify` → `var(--tz-align, left)`). Because publishers size body text against arbitrary baselines (e.g. `0.88em` in *Xeelee*, `1.33333em` in *Matter*), TypoZen measures the character-weighted computed font factor across text-owning elements and divides the stylesheet declarations so body text lands on the user's `--fs` while headings keep their relative proportion. Cover plates (standalone images ≥ 400 px) are sized to the page box rather than `vh`.
- **Dual WebView2 surface isolation:** Native read-only tabs (HTML Reader, images, video/audio) render on a secondary WebView2 (`_nativeWebView`) while the primary editor WebView stays alive behind it; `SendMsg` gates editor commands while the native surface is visible, and overlays (`#helpModal`, `#aboutModal`) temporarily raise the host page when invoked over a native tab.
- **PDF reader:** its own WebView2 (`_pdfWebView`), the same template, created on the first PDF open and disposed after five opens. The editor WebView stays up. Printing a PDF still loads the original file into the native WebView. See `docs/pdf-memory.md`.

### Building, testing & diagnostics

```powershell
# Compile TypoZen.exe, run the quick checks (25 seconds), and put what ships in bin\
.\Build_TypoZen.ps1

# Run the core checks (no window)
node tests\run-gate.mjs

# Before a release: the core checks, and the real app on a hidden desktop (3 minutes at most)
node tests\run-gate.mjs --release

# Every random test (about 30 minutes); not part of a normal release
node tests\run-gate.mjs --hunt
```

- **Diagnostics:** Errors are always written to `debug.log`. Start TypoZen with `--debug` for more detail there, or set `$env:TYPOZEN_PERF = '1'` to profile cold-start milestones in `perf.log`.
- **Developer documentation:**
  - [docs/architecture.md](docs/architecture.md) — Document model invariants, page windowing benchmarks, virtualization thresholds, and file/cache layout.
  - [docs/for-agents.md](docs/for-agents.md) — Keyboard matrix, WebView2 virtual-host navigation rules, test harness conventions, and non-goals.
  - [docs/narrator-cues.md](docs/narrator-cues.md) — Complete specification of bracket tags, speech-tag cues, and Qwen/Breeze prompt assembly.
  - [docs/releasing.md](docs/releasing.md) — Portable zip, Inno Setup installer, MSIX packaging, and install-identity rules.
  - [docs/testing-strategy.md](docs/testing-strategy.md) — Every check, what it covers and when it runs.
  - [docs/known-issues.md](docs/known-issues.md) — Characterised product limits and platform edge cases.

## Licence
TypoZen is **MIT** (`LICENSE`). The bundled components carry their own terms, and all
of them permit commercial use and redistribution:

| Component | Licence | Text |
| --- | --- | --- |
| TypoZen itself | MIT | `LICENSE` |
| Inter, Literata, Merriweather, Source Sans 3, JetBrains Mono | SIL Open Font License 1.1 | `fonts/OFL.txt` |
| Dictionary and thesaurus data | Open English WordNet (CC BY 4.0), derived from Princeton WordNet | `WORDNET-LICENSE.txt` |
| PDF.js (the PDF viewer) | Apache 2.0, with its own component notices | `js/vendor/pdfjs/LICENSE` and beside it |
| PdfPig and the .NET libraries it needs | Apache 2.0; MIT | `THIRD-PARTY-NOTICES.txt` |
| CodeMirror 6 (Source mode's editor) | MIT | `THIRD-PARTY-NOTICES.txt` |
| Hyphenation patterns, US and British English | Free to copy with its notice; MIT | `THIRD-PARTY-NOTICES.txt` |
| Kokoro (Optional Extension) | Relies on its own license and terms | Fetched on install |
| Qwen (Optional Extension) | Relies on its own license and terms | Fetched on install |
| Breeze TTS 2 (Optional Extension) | Code Apache 2.0; model, and the audio it makes, research and non-commercial use only | Fetched on install; summary in `extensions\BreezeTTS\LICENSE.txt` |

**Privacy:** [PRIVACY.md](PRIVACY.md) — TypoZen sends nothing anywhere unless you turn on an online feature ([Network behaviour](#network-behaviour)); everything it
remembers is in `%LOCALAPPDATA%\TypoZen_Cache_Portable` and can be cleared from **File → Settings → Stored data**.

The OFL allows these faces to be bundled, redistributed and sold with software, on
the condition that the notice and licence go with them — which is why `fonts/OFL.txt`
ships in every build rather than living only in this repository. The copyright lines
in it are reproduced from each font file's own `name` table.

---
_Built with zen and focus for writers, developers, and Markdown enthusiasts._
