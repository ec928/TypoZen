using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// Settings > Stored data > Clear: everything TypoZen keeps about the reader's documents, and
    /// taking away what they choose. The documents themselves are never touched, only the cache folder.
    ///
    /// ClearItems is the one list of it: a new thing TypoZen keeps is one more entry there.
    /// </summary>
    public partial class TypoZenWindow
    {
        private sealed class ClearItem
        {
            public string Key, Label;
            /// <summary>What it will actually cost: "6.8 MB, the text of 2 books" is a different offer from "some cached data".</summary>
            public string Detail;
            /// <summary>
            /// Ticked until the reader has chosen for themselves. What they made by hand -- bookmarks,
            /// added words, custom themes -- is not: a "clear" that silently takes those away is the
            /// same mistake as deleting a book someone is reading.
            /// </summary>
            public bool On;
            public string Done;
            public Action Clear;
            public CheckBox Box;
        }

        private List<ClearItem> ClearItems()
        {
            string cache = CacheDir();
            var items = new List<ClearItem>();
            Action<string, string, string, bool, string, Action> add = (key, label, detail, on, done, clear) =>
                items.Add(new ClearItem { Key = key, Label = label, Detail = detail, On = on, Done = done, Clear = clear });

            add("session", "Unsaved text kept for session restore and after a crash",
                SizeOrEmpty(Folders.Size(TabSessionBodiesDir()) + Folders.Size(RecoveryDir())), true, "unsaved session text", () =>
            {
                ExtensionInstaller.Purge(TabSessionBodiesDir(), true);
                PurgeRecovery();
                foreach (var t in _tabs) t.RecoveryText = null;
                // Images pasted into unsaved documents belong with their unsaved text: an open one keeps its own.
                string pasted = PendingImagesDir(false);
                if (Directory.Exists(pasted) && SyncActiveTabFromEditor())
                    foreach (string dir in Directory.GetDirectories(pasted))
                        if (!_tabs.Exists(t => (t.Content ?? "").Contains(Path.GetFileName(dir)))) Folders.DeleteFolder(dir);
            });
            add("tabs", "The list of open tabs", null, true, "open tabs", () => { _awayTabs.Clear(); File.Delete(TabSessionPath()); });
            add("recent", "Recent files and favourites",
                CountLines(RecentFilesPath()) + CountLines(FavouriteFilesPath()) > 0 ? "" : "empty", true, "recent files", () =>
            {
                _recentFiles.Clear();
                _favouriteFiles.Clear();
                RebuildRecentFilesMenu();
                // The last file and the Open dialog's folder name files too. They were cleared
                // only with recent searches, so Recent files alone left them (2026-10-10).
                ChangePrefs(p => p.ForgetFiles());
                _lastOpenDirectory = null;
                SafeFile.Delete(RecentFilesPath(), FavouriteFilesPath());
            });
            add("search", "Recent search queries", null, true, "recent searches",
                () => ChangePrefs(p => { p.ForgetSearches(); p.FindMatchCase = p.FindWholeWord = false; }));
            string assets = Path.Combine(cache, "assets");
            add("images", "Pasted images held in the cache", SizeOrEmpty(Folders.Size(assets)), true, "pasted images",
                () => ExtensionInstaller.Purge(assets, false));
            // The words read from scanned PDF pages: document text, so it is offered here.
            string ocr = Path.Combine(cache, "ocr");
            add("ocr", "Text read from scanned PDF pages", SizeOrEmpty(Folders.Size(ocr)), true, "text read from scanned pages", () =>
            {
                _pdfContentHashes.Clear();
                ExtensionInstaller.Purge(ocr, true);
                ExtensionInstaller.Purge(Path.Combine(PrivateLoadDir(), "ocr"), true);
            });
            // The WebView2 profile holds localStorage in a LevelDB, which keeps superseded values on
            // disk until it feels like compacting, and is locked while the browser runs. Flag it and
            // delete the store at next launch (PurgePendingWebStorage).
            add("web", "Saved web storage and browsing history", "cleared on next launch", true, "web storage and browsing history (next launch)", () =>
            {
                SendMsg("cmd:clear_local_storage");
                File.WriteAllText(Path.Combine(cache, "purge_webstorage.flag"), "1");
            });
            add("positions", "Reading positions, and zoom set on PDFs", CountLines(BookPositionsPath()) + " remembered", true, "reading positions", () =>
            {
                ForgetPdfZooms();
                _bookPositions = null;              // drop the in-memory copy, or it is rewritten
                _libraryProgress = null;
                foreach (var t in _tabs) t.ResumeBlock = 0;
                SafeFile.Delete(BookPositionsPath(), LibraryProgressPath());
                if (_libraryPageReady) PushLibraryProgress();
            });
            // Unticked, like the Library: nothing is lost, but the next opening unpacks the book again.
            int books; long bookBytes;
            BookCacheStats(out books, out bookBytes);
            add("books", "Extracted book data", books > 0 ? Count(books, "book") + ", " + SizeOrEmpty(bookBytes) : "none unpacked", false, null, null);
            long libBytes = SizeOfFile(LibraryCatalog.CatalogPath(cache)) + Folders.Size(LibraryCatalog.CoverDir(cache));
            add("library", "Library list and covers", libBytes > 0 ? Dialogs.Size(libBytes) + ", made again when you open the Library" : "empty", false,
                "the Library list and covers", ClearLibraryData);
            add("bookmarks", "Bookmarks", CountLines(BookmarksPath()) + " document(s) with marks", false, "bookmarks", () =>
            {
                _bookmarks = null;
                foreach (var t in _tabs) t.Marks = null;
                File.Delete(BookmarksPath());
                SendBookmarksForCurrentDocument();      // the page has them too, and sent them back at the next edit
            });
            add("words", "Words you added to the dictionary", UserWordCountLabel(), false, "added words",
                () => WindowsSpell.Post(WindowsSpell.ForgetUserWords));
            string themes = Path.Combine(cache, ThemesFile);
            add("themes", "Custom themes", SizeOrEmpty(SizeOfFile(themes)), false, "custom themes", () =>
            {
                File.Delete(themes);
                ReloadThemes();
            });
            add("view", "View settings", "font size, line spacing, margins, layout", true, "view settings", ResetViewSettings);
            long logBytes = 0;
            foreach (string f in DiagnosticLogFiles()) logBytes += SizeOfFile(f);
            add("logs", "Diagnostic logs", SizeOrEmpty(logBytes) + ", may name files you opened", true, "diagnostic logs", () => SafeFile.Delete(DiagnosticLogFiles().ToArray()));
            // Only offered once the narrator has been installed; there is nothing to clear before.
            if (Array.Exists(NarratorEngine.All, n => Directory.Exists(n.RootDir(cache))) || Directory.Exists(Path.Combine(cache, "recordings")))
            {
                List<string> dirs;
                var files = NarrationTraceFiles(out dirs);
                long bytes = 0;
                foreach (string f in files) bytes += SizeOfFile(f);
                foreach (string d in dirs) bytes += Folders.Size(d);
                add("narration", "Narration: audio, logs, book casts and voice recordings", SizeOrEmpty(bytes) + "; voices are kept", false,
                    "narration audio, logs, casts and voice recordings", () =>
                {
                    // The narrator writes into these folders and its log; it is stopped first so
                    // nothing is half-written while they go, and the page stops reading and
                    // rendering ahead. It starts again on the next Read Aloud.
                    SendMsg("cmd:narration_stop");
                    foreach (var n in NarratorEngine.All) try { n.Stop(); } catch (Exception fault) { Fault.Report(fault); }
                    SafeFile.Delete(files.ToArray());
                    // Folders are emptied but kept: two are mapped as virtual hosts for the page.
                    foreach (string d in dirs) ExtensionInstaller.Purge(d, false);
                    QwenNarrator.ForgetSessionCasts();
                });
            }
            return items;
        }

        /// <summary>
        /// Asks what to remove, and removes it. A list of checkboxes rather than a chain of Yes/No
        /// boxes: these are independent choices, and asking them one at a time made the reader answer
        /// a question they could not see the whole of.
        /// </summary>
        private void ClearStoredData()
        {
            var items = ClearItems();
            var win = Dialogs.Make(DialogOwner(), "Clear Stored Data", 520);
            var body = new StackPanel { Margin = new Thickness(18, 16, 18, 14) };
            body.Children.Add(Dialogs.Text("Choose what to remove. Your documents, .epub and .docx files are never touched.", 1, 0, 12));
            // Each box as it was ticked the last time Clear was pressed (Ed, 2026-10-10).
            var last = LoadClearChoices();
            foreach (var item in items)
            {
                bool was;
                item.Box = Dialogs.Check(item.Label + (string.IsNullOrEmpty(item.Detail) ? "" : "   -- " + item.Detail),
                    last.TryGetValue(item.Key, out was) ? was : item.On);
                body.Children.Add(item.Box);
            }
            body.Children.Add(Dialogs.Text("Bookmarks, added words and custom themes are things you made, so they "
                + "start unticked; so does narration, which takes minutes to render again and "
                + "holds the casts you chose. Voice recordings are in that box; the voices themselves are not. "
                + "After that, each box is as you left it the last time you cleared. "
                + "A book that is open stays unpacked. "
                + "Extensions you installed -- the Kokoro voices, the Wiktionary dictionary, Whisper -- are removed in File > Settings > Extensions, "
                + "which shows what each one is using.", 0.75, 14));

            // "Select none", not "Clear all": beside a Clear button that deletes, "Clear all"
            // reads as "delete everything".
            var all = Dialogs.Button("Select all");
            var none = Dialogs.Button("Select none");
            all.Height = none.Height = 30;
            all.Click += (s, e) => items.ForEach(i => i.Box.IsChecked = true);
            none.Click += (s, e) => items.ForEach(i => i.Box.IsChecked = false);
            Button ok;
            var pick = Dialogs.Row(all, none);
            pick.Margin = new Thickness(0);
            Dialogs.Fill(win, body, Dialogs.Ends(pick, DialogTheme.OkCancel(win, "Clear", out ok)));
            if (!Dialogs.Accepted(win, ok)) return;     // cancelled: nothing has been touched

            // Kept only when Clear is pressed. A box not offered this time (narration before it
            // is installed) keeps what it had.
            foreach (var item in items) last[item.Key] = item.Box.IsChecked == true;
            SaveClearChoices(last);

            var done = new List<string>();
            string left = "";
            foreach (var item in items)
            {
                if (item.Box.IsChecked != true) continue;
                if (item.Key == "books") { done.Add(ClearExtractedBooks(out left)); continue; }
                try { item.Clear(); } catch (Exception ex) { LogFault("clear " + item.Key, ex); }
                done.Add(item.Done);
            }
            ThemedPrompt.Show(DialogOwner(), (done.Count == 0 ? "Nothing was selected, so nothing was removed."
                    : "Removed: " + string.Join(", ", done.ToArray()) + ".") + left,
                "Clear Stored Data", MessageBoxButton.OK, MessageBoxImage.Information);
        }

        // ---- What is there --------------------------------------------------------------------

        private static string SizeOrEmpty(long bytes) { return bytes <= 0 ? "empty" : Dialogs.Size(bytes); }
        private static string Count(int n, string what) { return n + " " + what + (n == 1 ? "" : "s"); }

        private static long SizeOfFile(string path)
        {
            try { return File.Exists(path) ? new FileInfo(path).Length : 0; } catch (Exception fine) { Fault.Expected("the file may be gone or in use", fine); return 0; }
        }

        private static int CountLines(string path)
        {
            try { return File.Exists(path) ? File.ReadAllLines(path).Length : 0; } catch (Exception fine) { Fault.Expected("the file may be gone or in use", fine); return 0; }
        }

        private void BookCacheStats(out int books, out long bytes)
        {
            books = 0; bytes = 0;
            try
            {
                string root = EpubReader.CacheRoot(CacheDir());
                if (Directory.Exists(root)) books = Directory.GetDirectories(root).Length;
                bytes = Folders.Size(root);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        private HashSet<string> OpenBookFolders()
        {
            var open = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var t in _tabs)
                if (t.Kind == DocKind.Book && !string.IsNullOrEmpty(t.FilePath))
                    try { open.Add(EpubReader.CacheKeyFor(t.FilePath)); } catch (Exception fault) { Fault.Report(fault); }
            return open;
        }

        /// <summary>
        /// Deletes the extracted book folders, but never a book that is open. Gives what was removed;
        /// `left` says what was not.
        /// </summary>
        private string ClearExtractedBooks(out string left)
        {
            int removed = 0, kept = 0;
            var open = OpenBookFolders();
            try
            {
                string root = EpubReader.CacheRoot(CacheDir());
                if (Directory.Exists(root))
                    foreach (var d in new DirectoryInfo(root).GetDirectories())
                    {
                        if (open.Contains(d.Name)) { kept++; continue; }
                        try { d.Delete(true); removed++; } catch (Exception fine) { Fault.Expected("the file may be gone or in use", fine); }
                    }
            }
            catch (Exception fault) { Fault.Report(fault); }
            left = kept == 0 ? "" : "\n" + kept + (kept == 1
                ? " book is open and was left unpacked; close it and clear again."
                : " books are open and were left unpacked; close them and clear again.");
            return Count(removed, "extracted book");
        }

        /// <summary>
        /// The Qwen narrator's traces of what was read: rendered audio (the lasting cache and
        /// this session's private one), its logs, and each book's cast, which is keyed by the
        /// book's path. Voices are not in it -- they are things the reader made, and are
        /// deleted one by one in Narrator Manager.
        /// </summary>
        private List<string> NarrationTraceFiles(out List<string> dirs)
        {
            // Microphone and PC-audio takes for a voice clone. Not a voice, and not the rendered
            // narration. Voices stay in the extension's voices folder.
            dirs = new List<string> { Path.Combine(CacheDir(), "recordings") };
            var files = new List<string>();
            foreach (var n in NarratorEngine.All)
            {
                string root = n.RootDir(CacheDir());
                dirs.Add(n.CacheDir(CacheDir()));
                dirs.Add(Path.Combine(root, "cast"));
                if (!string.IsNullOrEmpty(n.PrivateCacheDir)) dirs.Add(n.PrivateCacheDir);
                foreach (string f in new[] { "narration.log", "narration.log.1", "install.log" })
                    files.Add(Path.Combine(root, f));
            }
            return files;
        }

        /// <summary>debug.log, its previous file, and perf.log.</summary>
        private List<string> DiagnosticLogFiles()
        {
            var files = new List<string>();
            foreach (string f in new[] { "debug.log", "debug.log.1", "perf.log" })
                files.Add(Path.Combine(CacheDir(), f));
            return files;
        }

        /// <summary>
        /// How many words are in the personal spelling dictionary -- the ones added with
        /// "Add to dictionary" on a red-underlined word. Counted, not measured: the file
        /// always carries a "#LID 1033" header, so an empty one still has a size.
        /// </summary>
        private string UserWordCountLabel()
        {
            int n = 0;
            try
            {
                foreach (string line in File.ReadAllLines(Path.Combine(CacheDir(), "typozen_user.lex"), Encoding.UTF8))
                    if (line.Trim().Length > 0 && !line.Trim().StartsWith("#", StringComparison.Ordinal)) n++;
            }
            catch (Exception fault) { Fault.Report(fault); }
            return n == 0 ? "none added" : Count(n, "word");
        }

        // ---- Which boxes were ticked last time: "key=1" lines ------------------------------------

        private string ClearChoicesPath() { return Path.Combine(CacheDir(), "clear-choices.txt"); }

        private Dictionary<string, bool> LoadClearChoices()
        {
            var d = new Dictionary<string, bool>();
            foreach (string line in (ReadIfThere(ClearChoicesPath()) ?? "").Split('\n'))
            {
                int eq = line.IndexOf('=');
                if (eq > 0) d[line.Substring(0, eq).Trim()] = line.Substring(eq + 1).Trim() == "1";
            }
            return d;
        }

        private void SaveClearChoices(Dictionary<string, bool> d)
        {
            var lines = new List<string>();
            foreach (var kv in d) lines.Add(kv.Key + "=" + (kv.Value ? "1" : "0"));
            try { WriteKept(ClearChoicesPath(), string.Join("\r\n", lines) + "\r\n"); } catch (Exception fault) { Fault.Report(fault); }
        }
    }
}
