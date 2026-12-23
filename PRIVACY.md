# TypoZen Privacy Policy

_Last updated: 23 December 2026._

**Short version: TypoZen sends nothing anywhere unless you turn on its one optional online
feature: Smart Cast with your own Google Gemini key (see [Network activity](#network-activity)). Everything it remembers stays on your
computer, and you can delete all of it from inside the app.**

TypoZen is a Markdown editor and epub reader that runs entirely on your machine. There
is no account to create, no sign-in, no sync service, no analytics, no advertising, and
no crash reporting. The developer receives no data about you or your documents — not
your files, not your file names, not usage statistics, not even a count of installations
beyond what the Microsoft Store reports to any publisher.

## What TypoZen stores, and where

TypoZen keeps its settings and reading state in a folder on your own computer:

```
%LOCALAPPDATA%\TypoZen_Cache_Portable
```

(The Microsoft Store version uses a folder of its own, which Windows keeps inside the app's
package data.)

| File | What it holds |
| --- | --- |
| `settings.json` | Your preferences, including the last 8 search terms |
| `recent_files.json` | Paths of documents you have opened recently |
| `tabs_session.txt` | Which documents were open when you last closed the app |
| `book_positions.txt` | How far through each epub you have read |
| `bookmarks.txt` | Bookmarks you have placed |
| `typozen_user.lex` | Words you added to the spelling dictionary |
| `window_state.json` | Window size and position |
| `debug.log` | Diagnostic output: errors, and the steps of each read-aloud (voice, timings — never the text). Run with `--debug` it also records the editor's own diagnostics, which can include file paths. Kept to about 4 MB |
| `perf.log` | Start-up timings, written only when the `TYPOZEN_PERF` environment variable is set |
| `gemini\gemini.key`, `gemini\gemini.json` | Only if you use Smart Cast: your Gemini API key, encrypted with Windows' own data protection for your user account (if Windows cannot encrypt it, it is saved as plain text), and the Gemini models to use |

If you install the optional extensions in **File → Settings → Extensions**, they keep their files in
`extensions\` and `dictionaries\` in the same folder. Qwen narration adds, in
`extensions\QwenTTS\`:

| File | What it holds |
| --- | --- |
| `narration\` | Audio of text you have had narrated, kept so it plays at once next time |
| `cast\` | For each book you gave characters voices: the book's path, and which voice each character has |
| `voices\`, `narrator.json` | Voices you designed, with the descriptions you wrote, and the narrator's voice and style |
| `narration.log`, `install.log` | Timings and steps; no book text and no file paths |

Breeze narration adds, in `extensions\BreezeTTS\`, its own `narration\` audio, its
`narration.log` and `install.log`, and `voices\` — the voices you designed or cloned with it.
**A cloned voice holds the recording you gave it and the words you typed for it.** Its
settings and each book's cast are the same files as Qwen's, in `extensions\QwenTTS\`.

Voices you design stay in that folder. A voice cannot be made again, so Narrator Manager
can **Export** one to a `.tzvoice` file wherever you choose, and **Import** it back. TypoZen
makes no copy of its own. (Versions 0.5.2 and earlier copied each voice to
`OneDrive\TypoZen\Narrator voices` when OneDrive was set up; those copies are left where
they are.)

Your documents themselves are saved wherever you choose to save them. TypoZen does not
copy them anywhere else.

Reading aloud with a Windows voice writes the audio of the
passage being read to Windows' temporary folder (`typozen_tts_*` files). TypoZen deletes
them when it closes. (Versions 0.16.34 and earlier left the last passage's audio there.)

Some of this data can identify you indirectly — a file path may contain your user name,
and recent files and search terms describe what you have been working on. That data
never leaves your computer, but it is on your computer, which is why the controls below
exist.

## Your controls

- **Privacy Mode** (**File → Privacy Mode**) — stops TypoZen writing anything that names a document: no session, no
  reading positions, no bookmarks, no recent files, no autosave, no `debug.log`. Books are
  unpacked, and narration audio rendered, into a temporary folder deleted when TypoZen
  closes; a narrator cast you save is kept only until then. It also switches off the
  online feature, Smart Cast. It is forward-looking: it
  prevents new writes but does not delete what is already stored.
- **Remember unsaved documents** (**File → Settings**) — turn off to stop unsaved content being
  kept between runs.
- **Stored data** (**File → Settings**, **Clear...**) — deletes the stored data described above, including the
  diagnostic logs, the browsing history of TypoZen's own web view, and, if you choose,
  narration audio, logs and casts. It remembers which boxes you ticked last time. Voices are kept;
  delete them one at a time in Narrator Manager. Extensions are removed in
  **File → Settings → Extensions**.

Elsewhere:

- **Keep recent files list**, at the foot of **File → Open Recent** — turn off to stop
  recording opened documents.
- **Clear recent searches**, at the foot of the Search box's history list — erases the
  stored search terms.

You can also simply delete that folder.

## Network activity

TypoZen makes no network requests of its own unless you install an extension or turn on
the online feature below. (Microsoft's online voices, which sent the text being read
to `speech.platform.bing.com`, were removed in version 0.20.10.) Fonts are bundled with the app rather than
fetched, the editor page is served from local disk, and the dictionary and thesaurus are
local files.

One optional feature sends text to an online service, and only while you use it. It is
off until you turn it on, and Privacy Mode switches it off:

- **Smart Cast** (Narrator Manager → Cast for this book, with a Google Gemini API key you
  supply). When you click it, TypoZen sends Google's Gemini service
  (`generativelanguage.googleapis.com`) the title of the book or document that is open, up
  to 75 of its paragraphs of dialogue (or its first 50 paragraphs if it has none), and the
  names and descriptions of your voices. Google sends back the characters, their voices and
  who speaks each line. Each click sends this again. The request is made under your own key,
  so Google's terms for the Gemini API apply to it, not this policy. Do not use Smart Cast on
  writing you do not want to share with Google.

The following can also cause network traffic, and you should know about all of them:

- **Extensions you install.** **File → Settings → Extensions** downloads only while an install you
  started is running, and nothing about you or your documents is sent. Kokoro voices come
  from cdn.jsdelivr.net and huggingface.co; the Wiktionary dictionary from this project's
  GitHub releases. Qwen narration fetches Python from github.com, its libraries from
  pypi.org and download.pytorch.org, and its models from huggingface.co, each at a pinned
  version. Breeze narration fetches the same from the same places, its code from
  codeload.github.com, and its model from huggingface.co. Whisper transcription fetches
  its program from github.com and its English model from huggingface.co, each checked
  against a pinned SHA-256. Once installed, a narrator runs with the network off and
  answers only programs on the same PC. Whisper runs on this PC and makes no further request.
- **Documents you open.** If a document references a remote image (`![](https://…)`), that
  image is fetched when the document is displayed. That is the document's request, made
  because you opened it — not something TypoZen initiates on its own. Links you click are
  opened in your own browser.
- **Microsoft Edge WebView2.** TypoZen displays its editor using WebView2, a Microsoft
  component that is part of Windows. WebView2 may contact Microsoft for its own updating
  and diagnostics, independently of TypoZen and outside the app's control. That traffic is
  governed by [Microsoft's privacy statement](https://privacy.microsoft.com/privacystatement).

## Fast Start

With Fast Start on (File > Settings), an empty copy of TypoZen waits in memory after you close it and after
Windows starts. It has no document open, reads your session only when you open TypoZen, and writes nothing
while it waits. To start with Windows, TypoZen adds one entry, naming its own program file, to your list of
startup apps; turning Fast Start off removes it. The Microsoft Store version uses the startup setting Windows
keeps for its package instead, which the same switch turns off.

## Children

TypoZen collects nothing from anyone, including children.

## Changes

If this policy changes, the updated version will be published at this address and the date
above will change.

## Contact

Questions: <https://github.com/ec928/TypoZen/issues/new/choose>
