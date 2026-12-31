# Design: the window always knows which text it has

**Status: MEASURED on 2026-12-31. Claude now recommends NOT building it. Ed has decided nothing here.** Proposed by Claude (Opus 5.6) on 2026-12-30 and cut down the same day after Antigravity's second review. No code is written. Read from the code at `171d213` (0.42.1).

## What the measurement showed

In a throwaway copy of the real app, on mains power, 15 repeats (5 at 5 million), two launches that agree within 20% at 1 million and above. Medians of both launches, from asking until the window has the text:

| Text | Read by script (today) | Posted message (proposed) |
| --- | --- | --- |
| Real document, 100,000 characters | 5 ms | 2-3 ms |
| Real document, 1 million | 37-39 ms | 18-19 ms |
| 5 million, text only | 183-218 ms | 81-91 ms |

- **Today's way is not slow.** The six seconds in the note below is from 6 August and no longer happens. The message is about twice as fast, but at 1 million characters that is 20 ms, which nobody would notice. At 5 million it holds the window up slightly longer (39-47 ms against 30-35).
- **The message arrives during the wait,** 30 of 30, also inside another wait, and in order. Neither way works from inside a message from the page, as expected.
- **It is less safe with one character.** A NUL cuts the message short (6 of 12 characters arrived); today's way brings all of it.
- **Half an emoji** (a lone surrogate) stops both ways: no answer in 3 seconds. Why was not found, and a document that held one could not be saved. Fixed 2026-12-31 where the text is put together: it is saved as �.

**So the speed reason is gone.** What is left is tidiness, at the price of rewriting the path that saves your text, and the guards would have stayed anyway. **Done instead on 2026-12-31: 1 and 2.** Recommended:

1. **Fix the slow save** (below) where it is: a save drops the crash copy only if no newer one came while it was writing. A few lines.
2. **Delete the reading in pieces** (`prepareDocumentStateForHost`, `getDocumentStateChunk`, `releaseDocumentStateForHost`, and their half of `FetchDocumentStateBlocking`), about 60 lines. It is there because large texts were thought to fail in one go; 5 million characters took a fifth of a second. A page that is busy is waited for as long as before, in one wait.
3. **Then the Preview edits** that still work from the screen, with their own short design.

The rest of this document is the proposal as it was before the measurement.

## The question

Ed's goal is an app that can be trusted, and that does not keep producing the same kinds of fault. The question for any change is: **did the redesign remove the causes, or can those faults come back?**

For one cause the answer is that they can. While you type, only the page has your latest text, and the window, which saves it, has an older copy. This design makes that one copy, usually seconds old and 30 at most while you type without a pause, that always says which document and which version it is. It does not touch how you type.

## How it works today

The page is asked for its text at the last moment, by ten callers of `SyncActiveTabFromEditor` (`TypoZen_App.cs:9621`): Save, autosave, close a tab, close the window, switch tab, and a few more.

1. The window stops, in a message loop of its own (`WaitOnPage`, `:9494`), and runs a script in the page to ask whether the text is edited.
2. If it is, it runs another to get all of the text, and if that fails, more to get it in pieces (`FetchDocumentStateBlocking`, `:9556`).
3. Clicks and keys still arrive during that wait. So there are guards: `_tabOps`, `_scriptBlockDepth`, a queue (`WaitsItsTurn`), an answer for "that document is not on the page" (`NotOnPage`), and a way to stop typing meanwhile (`tzHoldTyping`).

**The page also sends the same text by itself**, for crash recovery: `recovery_text`, 2 seconds after typing pauses and every 30 seconds if it never does (`07-stats-host.js:195`). The window keeps that apart from the tab's text and uses it only when the page has died, or could not be read as the window closes.

So one document's text is in `tab.Content`, `tab.RecoveryText`, the page's model, `_hostText`, `_recoverySent` and `lastSavedContent`, each with its own idea of when it is current.

**What it has cost.** Notes in the code from 27 to 29 December record these, each fixed with one more guard:

| Fault | Where it is noted |
| --- | --- |
| A paste, or typing within a second of a save, then another tab at once: the text was lost | `SyncActiveTabFromEditor` |
| A tab left at once took the last one's place, and unsaved text was marked saved | `UnlessOnPage` |
| "Not edited" about the last document marked this one's unsaved text as saved | `DispatchPageMessage` |
| A tab changed during a wait was given the text and path of another | `TabsHeld` |

The guards work as far as is known, and when the page does not answer, the app refuses and says so. The point is that the design needs them.

**It was also thought to be the slow way.** A note in `SyncActiveTabFromEditor` gives six seconds to hand over 1,043,141 characters. Measured now: about 40 ms (above).

## The design

**1. One message carries the text.** `doc_text` replaces `recovery_text` and every read of the text by script. A short first line says which document it is about (the number that exists already, `_docGen` / `__shownGen`), which version of its text this is (1, 2, 3...) and whether it is edited. The text follows as it is, not inside JSON.

**2. It goes to the document it names,** whichever tab is on screen. Today a message about a document that has just left the screen is dropped (`DispatchPageMessage`). A tab remembers its document number, so there is no guessing. A tab loaded again has a new number, and text for the old one is dropped.

**3. One place for it in the window: `tab.Content`,** with its version, `tab.ContentRev`. `RecoveryText` goes. The crash copy on disk is written from the same text.

**4. Whoever needs the latest text still asks and waits,** as now, so the ten callers do not change. The window says which version it has. If that is still the latest, the page answers "unchanged" and sends no text. That is the usual case, because the text was already sent when typing paused.

**5. A save marks only what it wrote as saved.** The save notes the version it is writing. Afterwards the tab is "saved" and the crash copy goes only if no newer version has come. `save_success` names that version, and the page compares with that one. The same goes for a save that fails: it may not put its older text back over a newer one (`contentBeforeAdopt` in `SaveTabNow` would).

## A fault in the app today that this ends

Found by Antigravity as a danger to step 1; part of it is there already. A save that takes more than a moment (OneDrive, a network drive) lets you go on typing. If you pause for 2 seconds before it ends, the new words are copied for crash recovery, and then the end of the save **deletes that copy** (`DropRecovery` in `SaveTabNow`). The page believes the window still has it (`_recoverySent`) and does not send it again until you type more.

Nothing is lost unless the page or the app dies in that time: the page says "edited" again at once, and the next save takes the words. Read in the code, not reproduced.

## What goes, and what does not

**Goes:** `FetchDocumentStateBlocking` (54 lines); `getDocumentDirtyFlag`, `getDocumentStateTagged`, `prepareDocumentStateForHost`, `getDocumentStateChunk`, `releaseDocumentStateForHost` (44); part of `SyncActiveTabFromEditor`; `RecoveryText`, `_recoverySent`, `_hostDocCache`. About 100 lines, fewer than the 170 of the first version. **What comes in has to be less than what goes out,** or Ed is told why first.

**Stays:** the waits, the queue (`WaitsItsTurn`), and the hold on typing while a tab changes.

**What this does not do.** The window still asks for the text at the last moment, so the guards round that wait stay. The cause is made much smaller, not removed: when a guard fails, the window has a copy that is usually seconds old and knows what it is, where today it has the text of the last save.

## Steps

| Step | What changes | Deleted at the end of it |
| --- | --- | --- |
| **0. Measure** | Nothing. A throwaway comparison in the real app of a read by script and a posted message, at 0.1, 1 and 5 MB: time in the page, and how long the window is held up. And: does a posted message arrive while the window waits in `WaitOnPage`? | The script |
| **1. One message** | All of the above | The reads by script, the pieces, `RecoveryText` and the second bookkeeping in the page |

**Stop if** step 0 shows that a posted text is not clearly faster, holds the window up for longer than a frame or two at 1 MB, or does not arrive during the wait. Then the design has to be looked at again.

## Set aside: switching, saving and closing without waiting

The first version went on to remove the wait itself. Antigravity found these in the code, and they hold:

- **A tab just left has text still on its way.** The first version thought only of going back to it. Closing it, closing the window (`GetDirtyTabs`), autosave and the check of its file on disk would each have read the old text. Every one would need a new guard.
- **A file changed on disk** is loaded again only after the page has been asked and typing is held (`CheckEngineTabDisk`). Without the wait, a word typed in between is wiped.
- **Notes and reading place** sent just before a tab is left carry the old number and would be dropped. Today the read settles them first.
- **PDFs, pictures and books not yet read, and a tab in another window,** do not go through `handleOpenTab` first, so there would be two ways to hand over the text.
- **Signing out of Windows** cannot be put off to wait for a message.

So it would swap one set of guards for another. **It is looked at again only if** step 1 proves too slow in use, or a fault turns up that comes from the wait.

## Other ways considered

- **Leave it.** The known faults of this kind are fixed, but for the narrow one above. The first sign of the next one could be lost text, and each new action on a tab has to remember every guard.
- **Send each change as it is made,** only the lines that changed. This is what Claude first told Ed. Rejected after reading the code: the window would have a second copy kept right by patches. One missed patch and the two differ without anybody knowing, which is the very fault this is meant to end.
- **Send the whole text at every key.** Simple, but the cost grows with the document.
- **The window owns the text and the page only shows it.** The cleanest idea, but every key would have to cross to the window and back. Too slow, and a rewrite of the editor.

## Antigravity's first review, point by point

Its review was of an earlier proposal, to take typing over from the browser.

| Its point | Answer |
| --- | --- |
| Drop point 5 (the current paragraph as plain Markdown) | **Agreed.** Dropped |
| Do not take typing over from the browser: input methods, voice typing, the emoji panel, dead keys, the caret at a wrapped line | **Agreed.** Typing is not touched here. The caret and voice typing claims were not tested, but the risk is enough |
| A one-paragraph trial could give a false green light | **Agreed.** The trial is withdrawn |
| Spelling corrections are not part of the problem | **Agreed; Claude was wrong.** The browser's spelling is off, and `insertReplacementText` is refused (`05b-keys.js:51`) |
| Marks would collapse under the cursor, and the two sides of `**bold**` look the same | **Agreed** as an argument against that proposal. It does not arise here |
| Redrawing at every key is slower (13-23 ms against 60-100 ms), and a fast path for it would be a second path | **Agreed.** The figures are in `architecture.md` |
| Only the changed characters of a line are written back | **Mostly right.** When the edit is inside text that the screen does not show in full, `applyEditToRaw` saves the line as shown, with only a note in the console. That should at least be a logged fault, by the project's own rule |
| What is left in Preview is narrower: `cutLine`, `tailRangeToMarkdown`, `execCommand('delete')`, and bold that runs on over lines | **Agreed.** All four are there. `cutLine` is used by Enter, erasing a picture, and paste |
| The middle path: do those edits on the Markdown, using `scanInlineMarkdown`, and stop there | **Agreed, as the next piece of work after this one,** with its own short design. It is separate: neither needs the other |
| Hold, and let real use decide | **Agreed for typing. Not for this.** Here real use would report it as lost text. (The rule in `backlog.md` that the review quotes was written by Claude; whether it is Ed's is for Ed to say) |
| "Your December 29 instinct was right" | **Not Ed's.** Claude scrapped the editing redesign itself and wrote that Ed had rejected it. Corrected in `design-editing.md`. The argument about typing stands without it |
| The bigger risk is the window and the page agreeing, through loops inside loops | **Agreed, and it changed the plan.** One difference: the loops are the symptom. The cause is that the window has to ask for the text at the last moment. Taking the loops out turned out to need as many new guards (above), so they stay |
| 126 clock timers | **Partly.** 126 is the count kept by `one-path-selftest`, and it includes reading the clock and deadlines: about 97 are `setTimeout` or `setInterval`, and 8 of those are 0 ms. Not each is a race. This design does not set out to lower the number; timers should go when the reason for them goes, not in a campaign |
| Four web pages, their memory, and large files such as `TypoZen_App.cs` | **True, and left out.** Neither decides whether text is safe. The read-back code leaves `TypoZen_App.cs` as part of this |

## Antigravity's second review

| Its point | Answer |
| --- | --- |
| Do steps 0 and 1, and stop there | **Agreed.** The design is cut down to that |
| A slow save marks newer text as saved | **Right,** and part of it is in the app today. Point 5 |
| The dangers of steps 2 and 3 | **Right.** Each was checked in the code. That is why they are set aside |
| Send the text plain, not in JSON | **Agreed.** That JSON is why the present way is slow is likely, not measured |
| Log a fault if the window ever waits inside a message from the page | **Agreed.** The limit is not new: Ctrl+S once "silently saved nothing" because of it (`MsgSaveShortcut`), and is put off for that reason |
| Step 1 gives the same promise | **Not quite.** The last-moment question stays, and so do its guards. It is still the better bargain |
| The Preview cleanup is separate and can wait | **Agreed.** One line of it is worth doing with the next change: `applyEditToRaw` logs a fault when it has to save a line as shown |

## Open questions

1. **Does the message arrive during the wait?** Step 0 answers it, and it can stop the design.
2. **A first save changes picture links** (`rewrite_image_links`), in the page and in `_hostText`, after the text was written. Which version is then "saved" has to be worked out before any code.
3. **`EngineTabAlreadyOnPage`** compares the tab's text with what was last sent. With `tab.Content` changing as you type, it has to go by document number and version.
4. **An unfinished input-method word** at the moment of asking: not checked, and no different from today.

## How it is proven

- No new test files, and the test code stays under its limit (`testing-strategy.md`). `app-chaos-fuzz` already switches, saves, detaches and kills the app at random; its random moves are pointed at typing during a slow save, and a kill straight after.
- **Shown to fail first:** that check must find the fault described above in today's app. Otherwise it proves nothing.
- `one-path-selftest` refuses the old way: nothing but `doc_text` brings a document's text to the window.
- Typing is timed before and after on the 4,582-line test document in two columns. It may not be slower.
- Ed uses it before anything else is built on it.
