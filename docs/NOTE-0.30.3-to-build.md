# Note for Claude (main PC): 0.30.3 is built and tested, not released

Written on Ed's laptop 2026-12-22, built and tested there 2026-12-23. Committed on the laptop only:
**not pushed, no installer, not released**. Delete this note once it ships.

## 1. Kokoro stored its 310 MB model twice

- `js/kokoro-worker.js`: the engine gets a browser cache that keeps nothing. The earlier idea,
  `env.useBrowserCache = false`, does nothing: kokoro-js 1.2.1 exports an `env` with `wasmPaths`
  only. The voices use a second cache, `kokoro-voices`, which that setting never covered.
- `js/modules/09-speech.js`: both old caches are deleted at startup and on removal, Kokoro
  installed or not. Removing it also ends the worker. The worker now loads with the `?v=` stamp.
- `js/modules/03-shell.js`: `cmd:kokoro_clear` removed; nothing ever sent it.
- `TypoZen_App.cs`: `RetireLeftoverEngineCache` drops `Code Cache\wasm` at the next start when
  Kokoro is not installed and it is over 20 MB. `AppVersion` is 0.30.3.
- `Extensions.cs`: Kokoro's size line adds the compiled engine.

## 2. Clear Stored Data missed the Library

A "Library list and covers" box, unticked by default. `ClearLibraryData` in `TypoZen_Library.cs`.

## 3. A crash lost unsaved typing

- `TypoZen_Recovery.cs` (new, in the csproj): writes, deletes and restores the copies, in
  `recovery\` in the profile. On by default, no setting. The rules are in the file's header.
- `07-stats-host.js`, `noteRecoveryCopy`: sends the text the word count already built, 2 s after
  typing pauses, at the latest every 30 s; 10 s for text over 2 million characters.
- Copies are kept only when the window closed before it could ask about unsaved text.

Two older defects found and fixed with it:

- An unsaved tab over 96 KB came back marked saved after a tab switch, so closing it asked
  nothing: `mark_dirty` arrived before the text. The load now carries `|dirty=1`.
- Opening a file with the app marked a restored unsaved tab as saved (`_awaitingPageTab`).

## 4. Edits to an HTML file in Source could not be saved, and were lost

The host took the `.html` name to mean "read-only page" even with the markup open in Source: Save
refused it, and a tab switch, a close, Reader or opening the file again dropped the edits without
asking. Read in the code, not reproduced in the old build.

- `ShownNatively(tab)` asks the tab, not the name. Used by save, sync, `ApplyTabToEditor`, the view
  buttons and crash recovery.
- Reader with unsaved markup asks Save / Don't save / Cancel. Opening the file again shows its tab.
- Saving a code or HTML file no longer runs `PruneOrphanedAssets`, which would have recycled every
  picture in the page's `-assets` folder.

## 5. Saving recycled pictures the document still used

`PruneOrphanedAssets` counted only a plain `![](notes-assets/a.png)`. A picture in the document's own
`-assets` folder went to the Recycle Bin on save if it was used through an `<img>` tag, a reference
link, `./`, `%20`, `<...>`, or a name with brackets; or by `my_notes.md` when saving `my notes.md`.
Reproduced: the old method fails 14 of the 23 cases it was run on (the 20 MB one came later).

- `CollectAssetNames` looks for the file's name after the folder's name, whatever the syntax.
- If a document sharing the folder cannot be read, or is over 20 MB, nothing is recycled.

## 6. Every save turned a file into plain UTF-8

A script with a dash in it stopped running in Windows PowerShell once its BOM was gone (tried).
Ed's decision, 2026-12-23: UTF-8 stays the default; a file in another format asks **at every save**
(Save as UTF-8 / Keep original format / Cancel) until it is converted. The nagging is wanted.

- `ChooseSaveFormat` and `EncodeAsRead` in `TypoZen_App.cs`. Text the old format cannot hold can
  only be saved as UTF-8. Opening a file asks nothing; the status bar shows its format.
- Autosave cannot ask, so it keeps the format, or does not save if the format cannot hold the text.

## 7. TypoZen stayed running about 5 seconds after its window closed

`Program.EndProcess` replaces `ExitProcess(0)` at the end of the Closed handler. The story is in
`known-issues.md`.

## Tested on the laptop, 2026-12-23

- Build with the quick checks.
- The full gate, once: 153 of 156 suites passed. The other three pass alone since: a heading cut
  across two printed pages (fixed), `dual-source` (its list of functions was out of date since
  2026-12-08) and `hyphenation` (skips its last check: no dictionary in Chrome here; `backlog.md`).
- Real app: `crash-recovery`, `html-source`, `save-format`, `session-restore`, `tabs`,
  `reopen-open-tab`, `privacy`, `code-cache-retire`, `library-states`, `core-smoke`: all pass.
  `library-states` had two checks to correct: covers of books that are online-only, and the number
  of tabs, out of date since 0.27.1.
- Browser: `recovery-copy-browser`, `kokoro-one-copy-browser`.
- Closing: 24 of 24 closes gone within 2 seconds.

## Left to do

1. `extensions-app.mjs <profile with Kokoro>`: the only check with the real model speaking.
2. When Ed is away: `favourites-app.mjs` (shows a window), which now clears the Library too.
3. By hand, as no suite can click the exit question: type, close, Don't save, and the profile has
   no `recovery` folder. The same with an HTML file in Source: closing it must ask. Save a UTF-16
   file from Notepad and look at the format question.
4. Build the installer (`TypoZen-Setup-0.30.3.exe`); the laptop has no Inno Setup.
