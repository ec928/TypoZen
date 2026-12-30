using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading.Tasks;

namespace TypoZen
{
    /// <summary>
    /// Crash recovery: unsaved typing survives a crash, a freeze or a power cut.
    ///
    /// A couple of seconds after typing pauses, the page posts the text it has already put
    /// together for the word count (noteRecoveryCopy, 07-stats-host.js) and it is written, off
    /// the UI thread, to recovery\ in the profile: one file per unsaved tab. Never to the
    /// document itself (Ed, 2026-11-22: most of his edits are meant to be thrown away).
    ///
    /// A copy lives only as long as the text is unsaved. It goes when the document is saved,
    /// discarded, closed or undone back to what is on disk, when Privacy Mode goes on, when
    /// Clear Stored Data says so, and on every ordinary exit. So a copy found at launch means
    /// the last run ended without asking, and it comes back as an unsaved tab over the
    /// untouched file.
    ///
    /// Not the same as "Remember unsaved documents between sessions" (session_bodies\), which
    /// is off by default and deliberately keeps text across an ordinary exit.
    /// </summary>
    public partial class TypoZenWindow
    {
        private const string RecoveryMagic = "TZRECOVERY1";
        private const string RecoveryExt = ".recovery";

        private sealed class RecoveryJob
        {
            public string Head, Text;      // a null job in the queue means "delete the copy"
        }

        // UI thread only: the tabs that have a copy, or one on its way.
        private readonly HashSet<string> _recoveryKeys = new HashSet<string>(StringComparer.Ordinal);
        private bool _recoveryClosed;      // the window has closed: write nothing more
        private bool _unsavedTextSettled;  // closing asked about every unsaved document
        private string _recoveryNotice;    // what came back at launch, until it has been said

        // Lock order: files, then queue. A job is taken off the queue only while the file lock
        // is held, so a purge never misses one that is about to write.
        private readonly object _recoveryFileLock = new object();
        private readonly object _recoveryQueueLock = new object();
        private readonly Dictionary<string, RecoveryJob> _recoveryJobs = new Dictionary<string, RecoveryJob>(StringComparer.Ordinal);
        private bool _recoveryWorkerOn;
        // Under the file lock. Copies that should be gone but could not be deleted (a virus
        // scanner holding one): listed in discard.txt so the next launch does not reopen them.
        private readonly HashSet<string> _recoveryStuck = new HashSet<string>(StringComparer.Ordinal);
        // Copies this launch could not read. Never shown, so an ordinary exit leaves them.
        private readonly HashSet<string> _recoveryUnread = new HashSet<string>(StringComparer.Ordinal);
        private bool _recoveryFailLogged;

        /// <summary>
        /// The tab whose text the page has not been given yet: restored at launch, and applied a
        /// moment later or not at all if a file was opened with the app. Until it is applied the
        /// page is showing something else, so nothing the page says is about this tab.
        /// </summary>
        private DocTab _awaitingPageTab;

        private string RecoveryDir() { return Path.Combine(CacheDir(), "recovery"); }

        private bool RecoveryOn()
        {
            return !_recoveryClosed && !SuppressDocumentTraces() && !Program.DocumentStateSuspect;
        }

        private static bool CanHaveRecovery(DocTab tab)
        {
            return tab != null && !IsReadOnlyTab(tab) && !ShownNatively(tab);
        }

        // ---- Writing ------------------------------------------------------------------

        /// <summary>
        /// "recovery_text:text" or "recovery_clean" from the editor page.
        /// </summary>
        private void NoteRecoveryMessage(string msg)
        {
            if (_recoveryClosed || Program.DocumentStateSuspect) return;     // about the tab on screen, a tab changing or not (DispatchPageMessage): the page sends it once
            var tab = ActiveTab();
            if (tab == null) return;
            if (tab == _awaitingPageTab) return;
            if (msg == "recovery_clean") DropRecovery(tab);
            else if (CanHaveRecovery(tab)) WriteRecovery(tab, msg.Substring(14));
        }

        private void WriteRecovery(DocTab tab, string text)
        {
            text = text ?? "";
            bool same = string.Equals(tab.RecoveryText, text, StringComparison.Ordinal);
            // In Privacy Mode it is kept here only: with nothing here, typing was lost when the page died (2026-12-29).
            tab.RecoveryText = text;
            if (!RecoveryOn() || (same && _recoveryKeys.Contains(tab.Key))) return;
            _recoveryKeys.Add(tab.Key);
            QueueRecovery(tab.Key, new RecoveryJob { Head = RecoveryHead(tab), Text = text });
        }

        /// <summary>This tab's text is saved, discarded or as it is on disk.</summary>
        private void DropRecovery(DocTab tab)
        {
            if (tab == null) return;
            tab.RecoveryText = null;
            if (_recoveryKeys.Remove(tab.Key)) QueueRecovery(tab.Key, null);
        }

        /// <summary>
        /// Bring the copies into line with the tabs. Runs with every tab-strip repaint, which
        /// follows every open, close, switch and save. A closed tab loses its copy, and so does a
        /// clean one in the background; an unsaved one in the background gets the text pulled as
        /// it was left. The tab on screen is left to the page's own messages: the host's dirty
        /// flag can be behind while a document loads.
        /// </summary>
        private void ReconcileRecovery()
        {
            if (_recoveryClosed || Program.DocumentStateSuspect || _restoringTabs) return;     // in Privacy Mode too: kept in memory
            var keep = new HashSet<string>(StringComparer.Ordinal);
            for (int i = 0; i < _tabs.Count; i++)
            {
                var tab = _tabs[i];
                if (!CanHaveRecovery(tab)) continue;
                if (i == _activeTabIndex)
                {
                    keep.Add(tab.Key);
                    if (tab.RecoveryText != null) WriteRecovery(tab, tab.RecoveryText);      // Privacy Mode is over: the page says it once
                    continue;
                }
                if (!tab.IsDirty) { tab.RecoveryText = null; continue; }
                keep.Add(tab.Key);
                WriteRecovery(tab, tab.Content);
            }
            foreach (string key in new List<string>(_recoveryKeys))
                if (!keep.Contains(key))
                {
                    _recoveryKeys.Remove(key);
                    QueueRecovery(key, null);
                }
        }

        /// <summary>Only the newest job for a tab matters, so a later one replaces it.</summary>
        private void QueueRecovery(string key, RecoveryJob job)
        {
            string dir = RecoveryDir();
            lock (_recoveryQueueLock)
            {
                _recoveryJobs[key] = job;
                if (_recoveryWorkerOn) return;
                _recoveryWorkerOn = true;
            }
            Task.Run(() => RunRecoveryJobs(dir));
        }

        private void RunRecoveryJobs(string dir)
        {
            while (true)
            {
                lock (_recoveryFileLock)
                {
                    string key = null;
                    RecoveryJob job = null;
                    lock (_recoveryQueueLock)
                    {
                        foreach (var kv in _recoveryJobs) { key = kv.Key; job = kv.Value; break; }
                        if (key == null) { _recoveryWorkerOn = false; return; }
                        _recoveryJobs.Remove(key);
                    }
                    string name = key + RecoveryExt;
                    if (job == null) { DeleteRecoveryFile(dir, name); continue; }
                    try
                    {
                        SafeFile.Write(Path.Combine(dir, name), job.Head + job.Text);
                        if (_recoveryStuck.Remove(name)) SaveRecoveryDiscards(dir);
                    }
                    catch (Exception ex)
                    {
                        // The copy before this one is still whole. Said once in the log: a full
                        // disk would otherwise add a line every two seconds.
                        if (!_recoveryFailLogged) { _recoveryFailLogged = true; LogFault("recovery copy", ex); }
                    }
                }
            }
        }

        /// <summary>Call with the file lock held.</summary>
        private void DeleteRecoveryFile(string dir, string name)
        {
            string path = Path.Combine(dir, name);
            try
            {
                File.Delete(path);
                if (_recoveryStuck.Remove(name)) SaveRecoveryDiscards(dir);
            }
            catch (DirectoryNotFoundException fine) { Fault.Expected("the file may be gone or in use", fine); }
            catch (Exception fine)
            {
                Fault.Expected("the file may be gone or in use", fine);
                if (_recoveryStuck.Add(name)) SaveRecoveryDiscards(dir);
            }
        }

        private void SaveRecoveryDiscards(string dir)
        {
            string list = Path.Combine(dir, "discard.txt");
            try
            {
                if (_recoveryStuck.Count == 0) File.Delete(list);
                else SafeFile.Write(list, string.Join("\r\n", _recoveryStuck) + "\r\n");
            }
            catch (Exception fine) { Fault.Expected("the file may be gone or in use", fine); }
        }

        /// <summary>
        /// Delete every copy now, before returning. <paramref name="keepUnread"/>: leave the ones
        /// this launch could not open, which nobody has been shown yet.
        /// </summary>
        private void PurgeRecovery(bool keepUnread = false)
        {
            string dir = RecoveryDir();
            lock (_recoveryFileLock)
            {
                lock (_recoveryQueueLock) _recoveryJobs.Clear();
                try
                {
                    if (Directory.Exists(dir))
                    {
                        foreach (string f in Directory.GetFiles(dir))
                        {
                            string name = Path.GetFileName(f);
                            if (name == "discard.txt") continue;
                            if (keepUnread && _recoveryUnread.Contains(name)) continue;
                            DeleteRecoveryFile(dir, name);
                        }
                        if (_recoveryStuck.Count == 0) SaveRecoveryDiscards(dir);
                        if (Directory.GetFileSystemEntries(dir).Length == 0) Directory.Delete(dir);
                    }
                }
                catch (Exception fault) { Fault.Report(fault); }
            }
            _recoveryKeys.Clear();
        }

        /// <summary>
        /// The window has closed. Every unsaved document was asked about, so nothing is kept --
        /// except when it closed before it could ask (a second click on X past a hung editor,
        /// Windows shutting down over the question), which is as good as a crash.
        /// </summary>
        private void EndRecoveryOnExit()
        {
            if (_recoveryClosed) return;
            bool keep = !_unsavedTextSettled && !SuppressDocumentTraces();
            _recoveryClosed = true;
            if (keep) RunRecoveryJobs(RecoveryDir());   // let what is queued reach the disk
            else PurgeRecovery(keepUnread: true);
        }

        // ---- The file -----------------------------------------------------------------
        // "name=value" lines, an empty line, then the text exactly as the editor holds it.

        private static string RecoveryHead(DocTab tab)
        {
            var sb = new StringBuilder();
            sb.Append(RecoveryMagic).Append('\n');
            sb.Append("path=").Append(tab.FilePath ?? "").Append('\n');
            sb.Append("le=").Append(NewlineCode(tab.LineEnding)).Append('\n');
            sb.Append("trail=").Append(NewlineCode(tab.TrailingNewlines)).Append('\n');
            sb.Append("enc=").Append(tab.SourceEncoding ?? "").Append('\n');
            sb.Append("mode=").Append(tab.ViewMode ?? "").Append('\n');
            sb.Append("cols=").Append(tab.Columns).Append('\n');
            sb.Append("scroll=").Append(tab.Scroll ?? "").Append('\n');
            sb.Append("resume=").Append(tab.ResumeBlock).Append('\n');
            sb.Append("caret=").Append(tab.Caret).Append('\n');
            // Of a document with no file; the others are kept by their file's name.
            sb.Append("marks=").Append((tab.Marks ?? "").Replace("\r", "").Replace("\n", "")).Append('\n');
            // The file as it was when these edits began, so a change made to it since the crash
            // is noticed and asked about before a save writes over it.
            sb.Append("disktime=").Append(tab.DiskWriteTimeUtc.Ticks).Append('\n');
            sb.Append("disklen=").Append(tab.DiskLength).Append('\n');
            sb.Append("diskprint=").Append(tab.DiskFingerprint).Append('\n');
            return sb.Append('\n').ToString();
        }

        /// <summary>A run of line ends as letters: "\r\n" is "rn".</summary>
        private static string NewlineCode(string s) { return (s ?? "").Replace('\r', 'r').Replace('\n', 'n'); }
        private static string NewlineFromCode(string s) { return (s ?? "").Replace('r', '\r').Replace('n', '\n'); }

        /// <summary>False if this is not a whole recovery file.</summary>
        private static bool ParseRecovery(string all, out Dictionary<string, string> head, out string text)
        {
            head = new Dictionary<string, string>(StringComparer.Ordinal);
            text = null;
            if (all == null || !all.StartsWith(RecoveryMagic + "\n", StringComparison.Ordinal)) return false;
            int end = all.IndexOf("\n\n", StringComparison.Ordinal);
            if (end < 0) return false;
            foreach (string line in all.Substring(0, end).Split('\n'))
            {
                int eq = line.IndexOf('=');
                if (eq > 0) head[line.Substring(0, eq)] = line.Substring(eq + 1);
            }
            text = all.Substring(end + 2);
            return head.ContainsKey("path");
        }

        private static string HeadText(Dictionary<string, string> head, string name)
        {
            string v;
            return head.TryGetValue(name, out v) ? v : "";
        }

        private static int HeadInt(Dictionary<string, string> head, string name)
        {
            int n;
            return int.TryParse(HeadText(head, name), out n) ? n : 0;
        }

        private static string NewTabKey() { return Guid.NewGuid().ToString("N"); }

        /// <summary>A key names a file, so one read from disk is taken only in its own shape.</summary>
        private static bool IsTabKey(string s)
        {
            Guid g;
            return s != null && s.Length == 32 && Guid.TryParseExact(s, "N", out g);
        }

        // ---- Coming back after a crash --------------------------------------------------

        /// <summary>
        /// Put unsaved text from a run that ended without asking back into its tabs. Runs at
        /// launch after the tab session, before anything is on the page. Returns how many tabs
        /// have it. <paramref name="sessionRestored"/>: _tabs holds the last session's tabs,
        /// rather than one new empty tab.
        /// </summary>
        private int RestoreRecoveredTabs(bool sessionRestored)
        {
            string dir = RecoveryDir();
            var back = new List<DocTab>();
            try
            {
                if (!Directory.Exists(dir)) return 0;
                if (SuppressDocumentTraces()) { PurgeRecovery(); return 0; }

                FileInfo[] files;
                lock (_recoveryFileLock)
                {
                    try
                    {
                        string list = Path.Combine(dir, "discard.txt");
                        if (File.Exists(list))
                            foreach (string name in File.ReadAllLines(list))
                                if (name.EndsWith(RecoveryExt, StringComparison.Ordinal)
                                    && IsTabKey(Path.GetFileNameWithoutExtension(name))) _recoveryStuck.Add(name);
                    }
                    catch (Exception fault) { Fault.Report(fault); }
                    foreach (string name in new List<string>(_recoveryStuck)) DeleteRecoveryFile(dir, name);
                    files = new DirectoryInfo(dir).GetFiles("*" + RecoveryExt);
                }
                // Oldest first: the one written last is what was being typed in.
                Array.Sort(files, (a, b) => a.LastWriteTimeUtc.CompareTo(b.LastWriteTimeUtc));
                foreach (var fi in files)
                {
                    if (_recoveryStuck.Contains(fi.Name)) continue;
                    try
                    {
                        Dictionary<string, string> head;
                        string text, key = Path.GetFileNameWithoutExtension(fi.Name);
                        if (!IsTabKey(key) || !ParseRecovery(File.ReadAllText(fi.FullName, Encoding.UTF8), out head, out text))
                            throw new InvalidDataException("not a recovery file: " + fi.Name);
                        var tab = RecoverTab(key, head, text);
                        if (tab != null) back.Add(tab);
                        else lock (_recoveryFileLock) DeleteRecoveryFile(dir, fi.Name);
                    }
                    catch (Exception ex)
                    {
                        _recoveryUnread.Add(fi.Name);
                        LogFault("recovery file", ex);
                    }
                }
            }
            catch (Exception ex) { LogFault("recovery", ex); }
            if (back.Count == 0) return 0;

            // Nothing came back beside it, so the empty tab a new window starts with is not wanted.
            if (!sessionRestored) _tabs.RemoveAll(t => !back.Contains(t) && IsReusableEmptyUntitled(t));
            _activeTabIndex = _tabs.IndexOf(back[back.Count - 1]);
            // What the page posts before it is given a document is not about any of these. The
            // page is not told: telling it would put the new number on what it is showing now.
            _docGen++;
            _recoveryNotice = back.Count == 1
                ? "Unsaved text recovered: " + TabDisplayName(back[0])
                : "Unsaved text recovered in " + back.Count + " tabs";
            try { SyncDiskWatchers(); } catch (Exception fault) { Fault.Report(fault); }
            return back.Count;
        }

        /// <summary>One recovery file into its tab; null if the file on disk already has the text.</summary>
        private DocTab RecoverTab(string key, Dictionary<string, string> head, string text)
        {
            string path = HeadText(head, "path");
            if (path.Length == 0) path = null;
            if (path == null && string.IsNullOrWhiteSpace(text)) return null;
            // The file has gone, or is one TypoZen would not write text to: untitled, so the
            // text is not lost and Save asks where to put it.
            bool away = path != null && !Folders.DriveThere(path, 4000);       // not gone: it is still that file's text
            bool gone = path != null && ((!away && !File.Exists(path)) || IsBookPath(path) || IsPdfPath(path)
                || (IsNativePath(path) && !IsHtmlPath(path)));

            DocTab tab = _tabs.Find(t => t.Key == key
                && string.Equals(t.FilePath ?? "", path ?? "", StringComparison.OrdinalIgnoreCase));
            if (tab == null && path != null)
            {
                int at = IndexOfTabPath(path);
                if (at >= 0) tab = _tabs[at];
            }
            // HTML may have been written down as the page before it was opened in Source.
            if (tab != null && IsReadOnlyTab(tab) && !(IsNativeTab(tab) && IsHtmlPath(tab.FilePath))) tab = null;

            if (path != null && !gone && !away)
            {
                // Saved, then stopped before the copy could be deleted: nothing to recover.
                var disk = new DocTab { FilePath = path };
                try
                {
                    LoadTabFromDisk(disk);
                    if (string.Equals(disk.Content, text, StringComparison.Ordinal)) return null;
                }
                catch (Exception fault) { Fault.Report(fault); }      // unreadable just now: keep the unsaved text
            }

            if (tab == null)
            {
                tab = new DocTab { Id = _nextTabId++ };
                _tabs.Add(tab);
            }
            foreach (var other in _tabs) if (other != tab && other.Key == key) other.Key = NewTabKey();
            tab.Key = key;
            tab.FilePath = gone ? null : path;
            tab.Kind = DocKind.Engine;
            tab.NativeRole = NativeRole.None;
            tab.Content = text;
            tab.IsDirty = true;
            tab.LineEnding = NewlineFromCode(HeadText(head, "le"));
            tab.TrailingNewlines = NewlineFromCode(HeadText(head, "trail"));
            string enc = HeadText(head, "enc");
            tab.SourceEncoding = enc.Length > 0 ? enc : null;
            tab.ViewMode = NormalizeTabViewMode(HeadText(head, "mode"));
            tab.Columns = HeadInt(head, "cols");
            tab.Scroll = HeadText(head, "scroll");
            tab.ResumeBlock = HeadInt(head, "resume");
            tab.Caret = HeadText(head, "caret");
            if (HeadText(head, "marks").Length > 0) tab.Marks = HeadText(head, "marks");
            long ticks, len;
            tab.DiskWriteTimeUtc = long.TryParse(HeadText(head, "disktime"), out ticks) && ticks > 0
                ? new DateTime(ticks, DateTimeKind.Utc) : DateTime.MinValue;
            tab.DiskLength = long.TryParse(HeadText(head, "disklen"), out len) ? len : -1;
            tab.DiskFingerprint = HeadInt(head, "diskprint");
            // Still unsaved, so the copy stays until it is saved or discarded.
            tab.RecoveryText = text;
            _recoveryKeys.Add(key);
            return tab;
        }

        /// <summary>Say it once, in the status bar, when the recovered document goes on screen.</summary>
        private void ShowRecoveryNotice()
        {
            if (_recoveryNotice == null) return;
            ShowStatusNote(_recoveryNotice, 20000);
            _recoveryNotice = null;
        }
    }
}
