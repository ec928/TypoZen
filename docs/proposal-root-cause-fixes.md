# Proposal: how root causes get fixed (2026-12-29)

**Status: NOT DECIDED BY ED.** Claude scrapped it on 2026-12-29 after Ed passed on Antigravity's review, and wrote here that Ed had rejected it. Ed had not (corrected 2026-12-30). Part of it was built all the same in 0.41.9: see the top of `design-editing.md`. The points against it:

- **The app does not need it.** The same edits were run on 0.41.0 and 0.41.2 in Chrome: 179 in single lines at human speed gave 1 fault and none, and 171 random
  actions, with Enter, paste, lists and tables, gave none in either. Everyday editing was sound before the fixes and still is.
- **"Seven of nine came back" is misleading.** The causes are so broad that almost any fault fits one. Most of the faults in hunt 2 were other faults, not the same ones again.
- **It would repeat what has been tried.** 0.33.7 and 0.41.2 both changed much of the code for the sake of stability.

What is done instead: `testing-strategy.md`. The rest of this page is as it was proposed.

## Why

Two whole-app hunts found about 105 defects. The hunts worked; the fixing did not go deep enough. Of the nine causes "fixed" after hunt 1, at least seven came
back in hunt 2. Only one clearly held, number 9 (editing in Reader), because every edit has to pass through its one check. For most of the others a shared
function was added and the known places were moved to it, while the design still let code go round it.

No feature was added, and the app grew: 776 lines more than in 0.41.1, 558 of them code.

## The rules

1. **List every way in before writing anything.** Search the code for every place that does the job, not only those the hunt named. That list is the size of the fix.
2. **Handle the unknown case first.** One safe rule for whatever is not recognised, before any rule for what is. Pasted content of an unknown kind keeps its
   words and loses its formatting; it never loses text.
3. **Close the old way.** The old code is deleted, and `one-path-selftest` refuses it. A shared function that code can go round is not a fix.
4. **Test the class, not the cases.** The check makes up its own variations and must fail on the old code first. It is a new move in the random tests, never a
   new test file.
5. **One agent attacks each cause.** As soon as a cause is fixed, an agent is given that cause alone, and its only job is to find a way round the fix. The cause is
   not closed until it fails to.
6. **If a class comes back, stop patching it.** The design is wrong, and Ed is given the choice.
7. **The app's code ends up smaller.** If a fix makes it larger, Ed is told exactly why before it is installed.

Before a fix is started, Ed is told two things about it: **what gets deleted, and what stops it coming back.** If either cannot be named, it is called a patch.

## The work, in parallel

Three streams run at the same time, each in its own copy of the project. They are split by the code they change, so that no two change the same part. Inside a
stream, searching for the ways in, writing the check and the agent's attack overlap wherever one does not wait for another.

| Stream | Causes (numbers as in `backlog.md`) | What gets deleted | What stops it coming back |
| --- | --- | --- | --- |
| **A. Editing** | 1 a place counted differently from the screen; 2 drawing and saving have separate rules; 3 pasted text cleaned up wrongly | The code that reads Markdown back from the screen, and the separate paste code for each known shape | Every edit changes the Markdown directly, through one map made when a line is drawn. The build refuses a read back |
| **B. Open documents** | 4 one fact kept in two places; 5 a late action hits the wrong document | The page's own copy of what is open, saved and unsaved | One owner for each open document, the Windows side. A message that changes a document and does not name it is refused |
| **C. Files, failures, slow work** | 6 a file written over without looking; 7 a failure nobody notices; 8 slow work that freezes the window | Every direct file, voice or disk call beside the shared one | The build refuses a direct call |

**One exception in stream A:** Chinese and Japanese input has to go through the browser while a word is being composed. Those letters are read from the screen, and
nothing else is.

**Where the streams meet:** A and B both touch how an edit marks a document as unsaved. That one point is agreed before either starts. The streams are then
brought together once, built once and given the final checks once.

## How we know it worked

- For each cause: the old code is gone, the build refuses it, and its agent found no way round.
- The app has fewer lines than 0.41.2.
- One whole-app hunt at the end is the measure. A class that was closed and comes back means that fix failed.

## Risks

- **Stream A changes the part that holds the text.** Typing has to stay instant, so its speed is timed before and after on the large test document.
- **Cost.** Running in parallel saves time, not credits. The share it will take cannot be told in advance.
- **0.41.2 stays the installed version** until all of this has passed.

## If this is agreed

- The seven rules go into `docs/testing-strategy.md`, rule 4, in place of what is there on fixing.
- `docs/backlog.md` is corrected: it calls the causes of both hunts fixed, and most are not.
