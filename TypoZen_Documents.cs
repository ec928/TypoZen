using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// Opening files and moving between tabs, one way for every kind of file
    /// (docs/architecture.md, "Files and tabs: one path"):
    ///   LoadFileFromPath  a file is asked for, from anywhere: finds or makes its tab
    ///   LeaveTab          the tab being left keeps its text and its place
    ///   ShowTab           a tab comes on screen, whoever asked
    /// What differs between kinds is ShowText, ShowBook, ShowPdf and ShowNative: putting that
    /// kind on its page, and nothing else.
    /// </summary>
    public partial class TypoZenWindow
    {
        // ---- One at a time -------------------------------------------------------------

        private int _tabOps;
        /// <summary>
        /// A tab is being opened, left, shown or closed. Each waits on the page in a nested
        /// message loop, and a Ctrl+Tab queued behind it would otherwise run inside that wait:
        /// a second switch in the middle of the first (2026-09-30: a book's tab twice over).
        /// </summary>
        private bool _tabOpInProgress { get { return _tabOps > 0; } }

        private void BeginTabOp() { _tabOps++; }

        /// <summary>The page was told to take no more typing, in the same script that read its text (FetchDocumentStateBlocking).</summary>
        private bool _typingHeld;

        private void EndTabOp()
        {
            if (--_tabOps == 0 && _typingHeld)
            {
                _typingHeld = false;
                if (_pdfWriteJobs.Count == 0) SendToAllPages("busy:0");      // else when it is written (WriteActivePdfTo)
            }
            NextTabOp();
        }

        /// <summary>
        /// What was asked for while a tab was changing, in the order asked. The same twice in a row is once. Nothing overtakes:
        /// save, the next tab, save is two documents saved (2026-12-27).
        /// </summary>
        private readonly List<KeyValuePair<object, Action>> _tabOpsAsked = new List<KeyValuePair<object, Action>>();
        private bool _itsTurn;

        /// <summary>
        /// A tab is changing, or the page is being asked about the one it shows. That wait runs whatever is queued: a tab
        /// changed inside it would be given the answer meant for the last one, text and path (2026-12-27).
        /// </summary>
        private bool TabsHeld { get { return _tabOpInProgress || _scriptBlockDepth > 0; } }

        /// <summary>True: the tabs are held, or others were asked for first, and <paramref name="run"/> follows them.</summary>
        private bool WaitsItsTurn(object what, Action run)
        {
            if (!TabsHeld && (_itsTurn || _tabOpsAsked.Count == 0)) return false;
            int n = _tabOpsAsked.Count;
            if (n > 0 && _tabOpsAsked[n - 1].Key.Equals(what)) _tabOpsAsked.RemoveAt(n - 1);
            _tabOpsAsked.Add(new KeyValuePair<object, Action>(what, run));
            return true;
        }

        private void NextTabOp()
        {
            if (TabsHeld || _tabOpsAsked.Count == 0) return;
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (TabsHeld || _tabOpsAsked.Count == 0) return;    // whatever holds them comes back here
                Action run = _tabOpsAsked[0].Value;
                _tabOpsAsked.RemoveAt(0);
                _itsTurn = true;
                try { run(); }
                finally { _itsTurn = false; NextTabOp(); }
            }), DispatcherPriority.Normal);
        }

        // ---- The tabs ------------------------------------------------------------------

        private DocTab ActiveTab()
        {
            return _activeTabIndex >= 0 && _activeTabIndex < _tabs.Count ? _tabs[_activeTabIndex] : null;
        }

        private DocTab AddTab()
        {
            var tab = new DocTab { Id = _nextTabId++, Content = "" };
            int at = DockedTabCount();
            _tabs.Insert(at, tab);
            if (_activeTabIndex >= at) _activeTabIndex++;
            return tab;
        }

        private void MoveTabInList(DocTab tab, int toIndex)
        {
            int from = _tabs.IndexOf(tab);
            if (from < 0) return;
            DocTab active = ActiveTab();
            _tabs.RemoveAt(from);
            int clamped = Math.Max(0, Math.Min(_tabs.Count, toIndex));
            _tabs.Insert(clamped, tab);
            if (active != null) _activeTabIndex = _tabs.IndexOf(active);
        }

        private void EnsureAtLeastOneTab()
        {
            if (_tabs.Count == 0) AddTab();
            if (ActiveTab() == null) _activeTabIndex = 0;
        }

        /// <summary>
        /// The tab a file being opened goes into, made active: the tab already holding it
        /// (existing &gt;= 0), else the active tab if it is an empty untitled one, else a
        /// new tab appended to the strip.
        /// </summary>
        private DocTab ActivateTabForOpen(int existing)
        {
            if (existing >= 0) _activeTabIndex = existing;
            else if (IsActiveTabDetached() && DockedTabCount() == 1 && IsReusableEmptyUntitled(_tabs[0]))
            {
                _activeTabIndex = 0;
            }
            else if (!IsReusableEmptyUntitled(ActiveTab()))
            {
                DocTab created = AddTab();
                _activeTabIndex = _tabs.IndexOf(created);
            }
            return _tabs[_activeTabIndex];
        }

        /// <summary>Clean untitled buffer we can replace on Open (empty or default new_document text).</summary>
        private static bool IsReusableEmptyUntitled(DocTab tab)
        {
            if (tab == null || tab.DetachedHost != null || !string.IsNullOrEmpty(tab.FilePath) || tab.IsDirty) return false;
            string c = (tab.Content ?? "").Trim();
            if (c.Length == 0) return true;
            // TypoZen_Template new_document / empty scratchpad
            if (c.IndexOf("Start typing here", StringComparison.OrdinalIgnoreCase) >= 0) return true;
            if (c.IndexOf("Start typing...", StringComparison.OrdinalIgnoreCase) >= 0
                && c.IndexOf("F1", StringComparison.OrdinalIgnoreCase) >= 0) return true;
            if (c.StartsWith("# Untitled Document", StringComparison.OrdinalIgnoreCase)
                && c.Length < 80) return true;
            // First-run welcome document from the template. Generated, never authored by
            // the user (editing it sets IsDirty, which already disqualifies reuse above),
            // so opening a file on a fresh profile should not strand it in its own tab.
            return c.StartsWith("# Welcome to TypoZen", StringComparison.OrdinalIgnoreCase);
        }

        private int IndexOfTabPath(string path)
        {
            if (string.IsNullOrEmpty(path)) return -1;
            string full = FullPathOr(path);
            return _tabs.FindIndex(t => !string.IsNullOrEmpty(t.FilePath)
                && string.Equals(FullPathOr(t.FilePath), full, StringComparison.OrdinalIgnoreCase));
        }

        private static string FullPathOr(string path)
        {
            if (string.IsNullOrEmpty(path)) return path;     // an untitled document, on its first save
            try { return Path.GetFullPath(path); } catch (Exception fault) { Fault.Report(fault); return path; }
        }

        // ---- Leaving, switching, closing -----------------------------------------------

        /// <summary>
        /// The active tab keeps its text and its place, before another takes the screen. False:
        /// its text could not be read, so it stays, and the reader has been told.
        /// </summary>
        /// <param name="to">The window the next tab is in. Another one: this one keeps a picture, taken here, while the tab
        /// is still the active one and before its text is read. Taken in ShowTab, what was typed meanwhile was lost, and the
        /// page's crash copy went to the next tab (2026-12-27).</param>
        private bool LeaveTab(IDocSurfaceHost to)
        {
            bool library = _librarySurfaceVisible;
            _leftPicture = !library && to != _currentHost ? CaptureOrReusePicture() : null;
            if (library) UncoverActiveTab();
            EnsureAtLeastOneTab();
            if (!TakeActiveTab(LeaveTimeoutMs))
            {
                if (library) ShowActiveTabAgain();
                NotifyEditorSyncFailedForTabOp();
                ActiveHostWindow().Activate();      // the one clicked would ask for its tab again, and be told again
                return false;
            }
            Program.PerfMark("tab: left, its state pulled");
            return true;
        }

        /// <summary>
        /// How long a tab being left may take to say what it holds and where it was. A page busy laying out full screen answers
        /// late; given 0.4 s for the place, two in five were lost (2026-12-27). It cannot show the next document before it is free.
        /// </summary>
        private const int LeaveTimeoutMs = 3000;

        /// <summary>The active tab takes its text, its place and its caret from the page. False: its text could not be read.</summary>
        private bool TakeActiveTab(int timeoutMs)
        {
            SnapshotActiveTabView();        // first: what is typed during this wait is in the text read next
            _typingHeld = _tabOps > 0;      // and what comes after that is in nobody's: the page takes no more until the tab has changed
            if (!SyncActiveTabFromEditor(allowStaleIfClean: true, timeoutMs: timeoutMs)) return false;
            if (ActiveTab() != null && ActiveTab().IsDirty) ArmAutosave();      // it may not have said so itself yet
            return true;
        }

        private void SwitchToTab(int index)
        {
            if (index < 0 || index >= _tabs.Count) return;
            DocTab to = _tabs[index];
            if (WaitsItsTurn(to, () => SwitchToTab(_tabs.IndexOf(to)))) return;
            if (index == _activeTabIndex)
            {
                if (_librarySurfaceVisible) { CloseLibrary(disposeWebView: false); return; }
                RebuildTabStrip();
            }
            else
            {
                Program.PerfMark("tab switch: begin (pulling editor state)");
                BeginTabOp();
                try
                {
                    if (!LeaveTab(HostOf(to))) return;
                    _activeTabIndex = index;
                    ShowTab(_tabs[index]);
                }
                finally { EndTabOp(); }
                Program.PerfMark("tab switch: done  <<< new tab content on screen");
            }
            CheckEngineTabDisk(ActiveTab(), true);
        }

        private void NewTab()
        {
            if (WaitsItsTurn(new object(), NewTab)) return;      // each one asked for is another
            BeginTabOp();
            try
            {
                if (!LeaveTab(_mainHost)) return;
                DocTab created = AddTab();
                _activeTabIndex = _tabs.IndexOf(created);
                ShowTab(ActiveTab());
            }
            finally { EndTabOp(); }
        }

        private void CloseTabAt(int index)
        {
            if (index < 0 || index >= _tabs.Count) return;
            var tab = _tabs[index];
            if (WaitsItsTurn(Tuple.Create("close", tab), () => CloseTabAt(_tabs.IndexOf(tab)))) return;
            bool active = index == _activeTabIndex;
            BeginTabOp();       // from here: a second Ctrl+W during the wait below closed a tab under this one
            try
            {
                // Closing the live tab: require a successful sync, or an explicit
                // "close anyway" after the same Retry dialog used on app exit.
                if (active && !EnsureActiveEditorSyncedForClose()) return;
                if (!MayCloseTab(tab, active))
                {
                    _tabOpsAsked.RemoveAll(a => a.Key.Equals("close") || a.Key.Equals("quit") || a.Key.Equals(Tuple.Create("close", tab)));     // not asked again
                    return;
                }
                RemoveTab(tab);
                if (!active)
                {
                    RebuildTabStrip();
                    SaveSessionSoon();
                }
            }
            finally { EndTabOp(); }
            try { SyncDiskWatchers(); } catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// Take a tab out of the strip. The tab on screen stays the active one; when that is the
        /// one taken out, `next` comes up, or else its neighbour.
        /// </summary>
        private void RemoveTab(DocTab tab, DocTab next = null)
        {
            DocTab active = ActiveTab();
            DetachedTabWindow closing = tab.DetachedHost;
            bool shownInMain = tab == TabOn(_mainHost);
            int at = _tabs.IndexOf(tab);
            _tabs.Remove(tab);
            ClearStagedBook(tab, deleteIfUnshared: true);
            if (DockedTabCount() == 0) AddTab();
            if (tab != active)
            {
                _activeTabIndex = _tabs.IndexOf(active);
                if (shownInMain) _mainHost.Surface.ShowFrozen(null, TabOn(_mainHost).Title);     // not a picture of what is closed
            }
            else
            {
                DocTab target = next ?? (closing != null ? PickNextDockedTab() : _tabs[Math.Min(at, DockedTabCount() - 1)]);
                _activeTabIndex = _tabs.IndexOf(target);
                ShowTab(target);        // takes the page out of the window closed below
            }
            tab.DetachedHost = null;
            if (closing != null) closing.ForceClose();
        }

        /// <summary>Asks about unsaved changes. True when the tab can go: saved, let go of, or nothing to save.</summary>
        private bool MayCloseTab(DocTab tab, bool active)
        {
            bool pdf = IsPdfTab(tab) && tab.PdfEdited;
            if (!pdf && IsReadOnlyTab(tab))
            {
                tab.IsDirty = false;
                if (active) _isDirty = false;
                return true;
            }
            if (!pdf && !tab.IsDirty) return true;
            var choice = ThemedPrompt.ShowChoices(
                pdf ? "Save your changes to " + Path.GetFileName(tab.FilePath) + "?\n\n" +
                      "They are saved as a new PDF unless you choose the original."
                    : "Save changes to " + TabDisplayName(tab) + "?",
                "Unsaved Changes",
                "Save", "Don't save", "Cancel",
                WinForms.MessageBoxDefaultButton.Button1);
            if (choice == WinForms.DialogResult.Cancel) return false;
            if (choice != WinForms.DialogResult.Yes)
            {
                if (pdf) DiscardPdfEdits(tab);
                return true;
            }
            if (pdf) return SavePdfTab(tab, false);
            // Active tab must re-sync successfully before write (never save stale
            // after a "close anyway" from a failed editor pull).
            if (active && !SyncActiveTabFromEditor())
            {
                NotifyEditorSyncFailedForSave();
                return false;
            }
            // Writes this tab's own buffer, so removing the tab cannot redirect the write
            // elsewhere. Untitled tabs prompt for a path in place.
            return SaveTabNow(tab, false);
        }

        // ---- Opening -------------------------------------------------------------------

        /// <summary>
        /// Open a file from any entry point (menu, Files list, Windows Explorer / CLI args).
        /// Dirty leave is fail-closed. Unsaved edits are never replaced without asking.
        /// </summary>
        private void LoadFileFromPath(string path, bool forceEditorText = false)
        {
            if (string.IsNullOrWhiteSpace(path)) return;
            path = path.Trim().Trim('"');
            path = FullPathOr(path);
            if (WaitsItsTurn(path.ToUpperInvariant(), () => LoadFileFromPath(path, forceEditorText))) return;
            BeginTabOp();
            try
            {
                if (OffThread(() => File.Exists(path))) OpenInTab(path, forceEditorText);
                else TellOpenFailed((Folders.DriveThere(path) ? "File not found:\n" : "The drive or network folder is not answering:\n") + path);
            }
            catch (Exception ex) { TellOpenFailed("Could not open " + Path.GetFileName(path) + ":\n\n" + ex.Message); }
            finally { EndTabOp(); }
        }

        private void TellOpenFailed(string what)
        {
            ThemedPrompt.Show(what, "Open", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Warning);
        }

        private void OpenInTab(string path, bool asText)
        {
            RememberOpenFolder(path);
            int at = IndexOfTabPath(path);
            DocTab open = at >= 0 ? _tabs[at] : null;
            bool onScreen = open != null && at == _activeTabIndex && open != _awaitingPageTab;
            if (onScreen && _librarySurfaceVisible)
            {
                CloseLibrary(disposeWebView: false);
                return;
            }
            Func<bool> isUnsaved = () => open != null && !IsReadOnlyTab(open) && (open.IsDirty || (onScreen && _isDirty));
            bool unsaved = isUnsaved();

            DocKind kind = ClassifyDocKind(path);
            // A web page as its markup: asked for (Mode, Source), or open with unsaved edits,
            // which the page drawn from the file would not have.
            if (kind == DocKind.Native && (asText || unsaved)) kind = DocKind.Engine;

            // What the file holds, before the tab on screen is given up for it.
            string text = null, encoding = null, book = null;
            if (kind == DocKind.Engine)
            {
                text = ReadTextFileDetect(path, out encoding);
                if (!OpenDespiteNulls(path, text)) return;
                // Typed in while it was read, or just before: asked of the page, which is then held until this is done.
                if (onScreen && !TakeActiveTab(LeaveTimeoutMs)) { NotifyEditorSyncFailedForTabOp(); return; }
                unsaved = isUnsaved();
            }
            else if (onScreen && open.Kind == kind)
                return;                                 // it is what is being looked at
            else if (kind == DocKind.Book && (book = ReadBook(path)) == null)
                return;

            if (at != _activeTabIndex)
            {
                if (!LeaveTab(HostOf(open))) return;
                at = IndexOfTabPath(path);              // it may have been opened meanwhile
                open = at >= 0 ? _tabs[at] : null;
            }

            if (unsaved)
            {
                // Opened again, a file being edited means "show me it" (Ed, 2026-11-22: it asked
                // on every Explorer double-click). Only a file changed by something else asks.
                var choice = ContentFingerprint(text) == open.DiskFingerprint
                    ? WinForms.DialogResult.No
                    : ThemedPrompt.ShowChoices(
                        "This file is already open with unsaved edits.\n\n" +
                        "Reloading from disk will discard those unsaved edits.",
                        "Unsaved changes",
                        "Reload from disk", "Keep edits", "Cancel",
                        WinForms.MessageBoxDefaultButton.Button2,
                        destructive: true);
                if (choice == WinForms.DialogResult.Cancel) return;
                if (choice == WinForms.DialogResult.No)
                {
                    open.DiskFingerprint = ContentFingerprint(text);     // not asked about again until it changes once more
                    text = null;
                }
                else text = ReadTextFileDetect(path, out encoding);      // it may have changed again behind the question
            }

            DocTab tab = ActivateTabForOpen(at);
            if (open == null) tab.Marks = null;             // a blank tab, put to use
            if (kind != DocKind.Engine)
            {
                tab.FilePath = path;
                tab.Kind = kind;
                tab.NativeRole = kind == DocKind.Native ? ClassifyNativeRole(path) : NativeRole.None;
            }
            else if (text != null && (open == null || unsaved || open.Kind != kind
                || ContentFingerprint(text) != open.DiskFingerprint))
            {
                if (onScreen) SnapshotActiveTabView();
                tab.FilePath = path;
                SetTabText(tab, text, encoding);
                // Code, and a web page's markup, open in Source.
                if (asText || PreferSourceModeForPath(path)) tab.ViewMode = "";
                onScreen = false;                       // the page has the text from before
            }
            if (onScreen && kind == DocKind.Engine)
            {
                RebuildTabStrip();
                BringToFrontForHandoff(HostOf(tab).Window);
            }
            else ShowTab(tab, book);
            Dispatcher.BeginInvoke(new Action(() =>
            {
                try { AddRecentFile(path); } catch (Exception fault) { Fault.Report(fault); }
                try { SyncDiskWatchers(); } catch (Exception fault) { Fault.Report(fault); }
            }), DispatcherPriority.Background);
        }

        /// <summary>Where Open starts next time.</summary>
        private void RememberOpenFolder(string path)
        {
            try
            {
                _lastOpenDirectory = Path.GetDirectoryName(path);
                if (LoadHostPrefs().LastOpenDirectory != _lastOpenDirectory && !SuppressDocumentTraces())
                    ChangePrefs(p => p.LastOpenDirectory = _lastOpenDirectory);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// NUL characters (U+0000) cut a document short: the page bridge
        /// (PostWebMessageAsString) is a null-terminated string, so everything after the first
        /// never reached the editor -- and the page then reported the shortened text as an
        /// unsaved change, one Ctrl+S from truncating the file on disk (2026-10-04). Ask, then
        /// load without them (SetTabText).
        /// </summary>
        private bool OpenDespiteNulls(string path, string text)
        {
            int nulls = CountNulChars(text);
            return nulls == 0 || ThemedPrompt.Show(
                "This file appears to be corrupted.\n\n" +
                Path.GetFileName(path) + " contains " + nulls.ToString("N0") +
                " null character" + (nulls == 1 ? "" : "s") +
                ", which a text document should not have.\n\n" +
                "Open it with the null characters removed? The file on disk is not " +
                "changed unless you save.",
                "Corrupted File",
                WinForms.MessageBoxButtons.YesNo,
                WinForms.MessageBoxIcon.Warning,
                WinForms.MessageBoxDefaultButton.Button2) == WinForms.DialogResult.Yes;
        }

        // ---- A tab's text, from its file -------------------------------------------------

        /// <summary>
        /// The tab holds what its file says: text, encoding, line endings, clean, and the disk
        /// stamp, which keeps the text as read, so the change watcher does not take the cleaned
        /// text for an outside edit.
        /// </summary>
        private void SetTabText(DocTab tab, string text, string encodingName)
        {
            string clean = StripNulChars(text);
            tab.LineEnding = DetectLineEnding(clean);
            tab.TrailingNewlines = DetectTrailingNewlines(clean);
            tab.Content = ToEditorText(clean).TrimEnd('\n');
            tab.SourceEncoding = encodingName;
            tab.IsDirty = false;
            tab.Kind = DocKind.Engine;
            tab.NativeRole = NativeRole.None;
            StampTabDisk(tab, tab.FilePath, text);
            if (tab.Id == _loadedEngineTabId || tab.Id == _sentEngineTabId) InvalidateEnginePageLoad();
        }

        /// <summary>The same, reading the file. Throws if it cannot be read; callers decide what that means.</summary>
        private void LoadTabFromDisk(DocTab tab)
        {
            string encoding;
            string text = ReadTextFileDetect(tab.FilePath, out encoding);
            SetTabText(tab, text, encoding);
        }

        /// <summary>The file changed on disk: the tab takes it, on screen at the place being read.</summary>
        private bool ReloadEngineTabFromDisk(DocTab tab)
        {
            if (tab == null || string.IsNullOrEmpty(tab.FilePath) || !File.Exists(tab.FilePath)) return false;
            try
            {
                bool active = tab == ActiveTab();
                if (active) SnapshotActiveTabView();
                LoadTabFromDisk(tab);       // as it is now: it may have changed again since it was looked at
                if (active) ShowTab(tab); else RebuildTabStrip();
                return true;
            }
            catch (Exception ex) { LogFault("reload from disk", ex); return false; }
        }

        // ---- Showing a tab ---------------------------------------------------------------

        /// <summary>
        /// Put the active tab on screen. Every switch, open, close, reload and restored session
        /// ends here. A book, a PDF and a web page carry no text (Content is empty), so nothing
        /// that saves, compares or restores text finds any; they are read from the file again.
        /// Runs to its end at once, except that the first PDF waits for the PDF page to load.
        /// </summary>
        /// <param name="book">A book's payload, when the caller has read it.</param>
        private async void ShowTab(DocTab tab, string book = null)
        {
            if (tab == null) return;
            if (tab == _awaitingPageTab) _awaitingPageTab = null;
            BeginTabOp();
            _typingHeld = true;                 // until it is up (EndTabOp): what is typed meanwhile is for a document not there yet
            SendToAllPages("busy:1");
            try
            {
                IDocSurfaceHost host = HostOf(tab);
                bool moved = host != _currentHost;
                if (moved) MoveSurface(host);
                else MarkActiveSnapshotDirty();
                NoteDockedTabShown(tab);

                DocKind kind = IsBookPath(tab.FilePath) || IsPdfPath(tab.FilePath) ? ClassifyDocKind(tab.FilePath)
                    : ShownNatively(tab) ? DocKind.Native : DocKind.Engine;
                tab.Kind = kind;
                tab.NativeRole = kind == DocKind.Native ? ClassifyNativeRole(tab.FilePath) : NativeRole.None;
                if (kind != DocKind.Engine)
                {
                    tab.Content = "";
                    tab.IsDirty = false;
                    tab.SourceEncoding = kind == DocKind.Pdf ? "PDF" : kind == DocKind.Native ? NativeRoleLabel(tab.NativeRole)
                        : IsDocxPath(tab.FilePath) ? "Docx" : "Epub";
                }
                _currentFilePath = tab.FilePath;
                _isDirty = tab.IsDirty;

                // The strip, menus and status bar follow at once: a big book takes a moment. For
                // a PDF the page on screen stays until its own is up -- the editor in between
                // would hide a PDF still showing, and end its renderer (LeavePdfSurface).
                if (kind != DocKind.Pdf) ShowSurface(kind == DocKind.Native ? Surface.Native : Surface.Editor);
                try { ApplyStatusLayout(StatusTypeOf(tab)); } catch (Exception fault) { Fault.Report(fault); }
                RefreshEditingAvailability();
                RebuildTabStrip();
                if (kind != DocKind.Engine) ClearStatusFigures();
                UpdateStatusDisplay();

                // Check BEFORE ShowText, because ShowText calls RememberEnginePageSent right after
                // queueing the async load_content / fetch_and_load message. Checking after made
                // every cross-window switch to Markdown reveal the old ePub/document immediately.
                bool wasAlreadyOnPage = kind == DocKind.Engine && EngineTabAlreadyOnPage(tab, tab.Content ?? "");

                if (_editorPageLoading && kind != DocKind.Native && kind != DocKind.Pdf) _awaitingPageTab = tab;     // MsgReady shows it
                else if (kind == DocKind.Engine) ShowText(tab);
                else if (kind == DocKind.Native) ShowNative(tab);
                else if (kind == DocKind.Pdf) await ShowPdf(tab);
                else
                {
                    string cachedUrl = book == null ? TryGetCachedStagedBookUrl(tab) : null;
                    if (cachedUrl == null && book == null) BumpDocGen();        // read with the window alive: what the page says meanwhile is of the last one
                    if (cachedUrl != null) ShowBook(tab, null, moved, cachedUrl);
                    else if ((book = book ?? ReadBook(tab.FilePath)) != null) ShowBook(tab, book, moved, null);
                    else ShowNothingFor(tab);
                }
                if (kind == DocKind.Pdf) SendBookmarksForCurrentDocument();
                // After the document is on its way: resizing first would hold up a book.
                // When returning to the main window from a detached host, force column/code
                // geometry reconciliation so main window always matches this docked tab.
                SyncMainWindowGeometryFor(tab, forceColumns: moved);
                if (moved && (kind == DocKind.Pdf || kind == DocKind.Native || wasAlreadyOnPage))
                    NotifySurfacePainted(true);
            }
            catch (Exception ex)
            {
                LogFault("show tab", ex);
                TellOpenFailed("Could not show " + TabDisplayName(tab) + ":\n\n" + ex.Message);
            }
            finally { EndTabOp(); }
            if (!_restoringTabs) SaveSessionSoon();
        }

        /// <summary>Off the open hot path: it added disk latency to every click.</summary>
        private void SaveSessionSoon()
        {
            Dispatcher.BeginInvoke(new Action(() =>
            {
                try { TakePagePrefs(null); } catch (Exception fault) { Fault.Report(fault); }
                try { PersistTabSession(); } catch (Exception fault) { Fault.Report(fault); }
            }), DispatcherPriority.Background);
        }

        /// <summary>Send one atomic open_tab message carrying view, layout, profile, content/url, caret, and marks.</summary>
        private void SendOpenTab(DocTab tab, string kind, string mode, string layout,
            Dictionary<string, object> profile, string content, string url, bool plain, bool dirty, int resumeAt)
        {
            string ext = "";
            try
            {
                if (tab != null && !string.IsNullOrEmpty(tab.FilePath))
                    ext = (Path.GetExtension(tab.FilePath) ?? "").TrimStart('.').ToLowerInvariant();
            }
            catch (Exception fault) { Fault.Report(fault); }

            var payload = new Dictionary<string, object>
            {
                { "gen", _docGen },
                { "kind", kind },
                { "ext", ext },
                { "mode", mode },
                { "layout", layout },
                { "profile", profile },
                { "content", content },
                { "url", url },
                { "plain", plain },
                { "dirty", dirty },
                { "resumeAt", resumeAt },
                { "caret", tab != null ? (tab.Caret ?? "") : "" },
                { "marks", tab != null ? BookmarksPayloadForTab(tab) : "" }
            };
            SendMsg("open_tab:" + Json.Text(payload));
        }

        private void ShowText(DocTab tab)
        {
            MapFolderOf(tab.FilePath, _webView, "docfolder", ref _mappedDocFolder);   // images resolve per document
            string content = tab.Content ?? "";
            // Path-keyed store fills ResumeBlock before load so staged open lands first paint.
            if (tab.ResumeBlock <= 0 && !string.IsNullOrEmpty(tab.FilePath))
                tab.ResumeBlock = Math.Max(0, RememberedBookPosition(FullPathOr(tab.FilePath)));
            bool onPage = EngineTabAlreadyOnPage(tab, content);
            string mode = ResolvedTabMode(tab);
            ApplyHostModeChrome(mode);
            string layout = ResolveTabLayout(tab);
            var profile = PrepareLookForTab(GetDocType(tab.FilePath), 0, 0, 0);

            if (onPage)
            {
                _awaitingLoadDone = false;
                SendOpenTab(tab, "reuse", mode, layout, profile, null, null, false, tab.IsDirty, tab.ResumeBlock);
                return;
            }
            if (content.Length == 0 && string.IsNullOrEmpty(tab.FilePath) && !tab.IsDirty)
            {
                _awaitingLoadDone = false;
                BumpDocGen();
                SendOpenTab(tab, "new", mode, layout, profile, "", null, false, false, 0);
                RememberEnginePageSent(tab, content);
                return;
            }

            bool plain = PreferSourceModeForPath(tab.FilePath);
            BumpDocGen();
            try
            {
                if (content.Length <= LoadContentInlineMaxChars)
                {
                    _awaitingLoadDone = false;
                    SendOpenTab(tab, "text", mode, layout, profile, content, null, plain, tab.IsDirty, tab.ResumeBlock);
                }
                else
                {
                    // Large payload: unique stage file per load (avoids concurrent open races).
                    // localload, not localapp: the app folder is not a place for document bodies.
                    string fileName = "body_" + Guid.NewGuid().ToString("N") + ".md";
                    string url = StageLoadPayload(fileName, content);
                    _awaitingLoadDone = true;
                    SendOpenTab(tab, "text", mode, layout, profile, null, url, plain, tab.IsDirty, tab.ResumeBlock);
                }
            }
            catch (Exception ex)
            {
                Fault.Report(ex);
                try
                {
                    _awaitingLoadDone = false;
                    SendOpenTab(tab, "text", mode, layout, profile, content, null, plain, tab.IsDirty, tab.ResumeBlock);
                }
                catch (Exception fault)
                {
                    Fault.Report(fault);
                    ThemedPrompt.Show(
                        "Could not load the document into the editor.\n\n" + ex.Message,
                        "Load failed",
                        WinForms.MessageBoxButtons.OK,
                        WinForms.MessageBoxIcon.Warning);
                }
            }
            RememberEnginePageSent(tab, content);
        }

        /// <summary>
        /// Something slow (a big book, a file OneDrive has to fetch), waited for with the window alive. It is a tab operation, so
        /// that no other tab comes up meanwhile, nor does the window close. What is done in a moment is waited for here, as
        /// nearly every file is; what is not done in two seconds is said.
        /// </summary>
        private T OffThread<T>(Func<T> work)
        {
            var job = Task.Run(work);
            if (Task.WaitAny(new Task[] { job }, 30) < 0)
            {
                var frame = new DispatcherFrame();
                var say = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
                say.Tick += (s, e) => ShowStatusNote("Waiting for a file. It may be in OneDrive or on a network drive...", 2500);
                BeginTabOp();
                try
                {
                    say.Start();
                    job.ContinueWith(t => Dispatcher.BeginInvoke(new Action(() => frame.Continue = false), DispatcherPriority.Send), TaskScheduler.Default);
                    Dispatcher.PushFrame(frame);
                }
                finally { say.Stop(); EndTabOp(); }
            }
            return job.GetAwaiter().GetResult();
        }

        /// <summary>A book's payload, or null when it cannot be read, and the reader has been told.</summary>
        private string ReadBook(string path)
        {
            Program.PerfMark("open book: begin");
            bool docx = IsDocxPath(path);
            string cache = CacheDir();
            EpubReader.OpenBooks = OpenBookFolders();
            string payload = OffThread(() =>
            {
                string assets;
                return docx ? DocxReader.ReadToPayload(path, cache, out assets) : EpubReader.ReadToPayload(path, cache, out assets);
            });
            Program.PerfMark("open book: payload read");
            if (payload == null)
            {
                TellOpenFailed("That file could not be read as " + (docx ? "a Word document." : "an epub.") + "\n\n" + Path.GetFileName(path));
                return null;
            }
            // assetsBase is baked into the payload -- and into the copy cached beside the
            // extracted book -- as https://localbooks/... Rewrite that one prefix to the
            // host for the mode we are in now, so a cached payload built in the other mode
            // still resolves. Cheaper and safer than invalidating the cache.
            return BookHostName() == "localbooks" ? payload
                : payload.Replace("https://localbooks/", "https://" + BookHostName() + "/");
        }

        /// <summary>Clear a tab's cached staged book URL/file, optionally deleting the temp file if unshared.</summary>
        private void ClearStagedBook(DocTab tab, bool deleteIfUnshared = false)
        {
            if (tab == null) return;
            string staged = tab.StagedBookFile;
            tab.StagedBookUrl = null;
            tab.StagedBookFile = null;
            if (deleteIfUnshared && !string.IsNullOrEmpty(staged)
                && !_tabs.Exists(t => string.Equals(t.StagedBookFile, staged, StringComparison.OrdinalIgnoreCase)))
                SafeFile.Delete(staged);
        }

        /// <summary>
        /// Reuse a tab's previously staged book JSON URL when the file, privacy host, and
        /// staged file on disk are all unchanged.
        /// </summary>
        private string TryGetCachedStagedBookUrl(DocTab tab)
        {
            if (tab == null || string.IsNullOrEmpty(tab.StagedBookUrl) || string.IsNullOrEmpty(tab.StagedBookFile))
                return null;
            if (!string.Equals(tab.StagedBookHost, BookHostName(), StringComparison.OrdinalIgnoreCase)
                || !string.Equals(tab.StagedBookLoadHost, LoadHostName(), StringComparison.OrdinalIgnoreCase))
                return null;
            try
            {
                if (string.IsNullOrEmpty(tab.FilePath) || !File.Exists(tab.StagedBookFile)) return null;
                var fi = new FileInfo(tab.FilePath);
                if (!fi.Exists || fi.LastWriteTimeUtc != tab.StagedBookWriteTimeUtc || fi.Length != tab.StagedBookLength)
                    return null;
                try { File.SetLastWriteTimeUtc(tab.StagedBookFile, DateTime.UtcNow); } catch (Exception fine) { Fault.Expected("mtime refresh best-effort", fine); }
                return tab.StagedBookUrl;
            }
            catch (Exception fault) { Fault.Report(fault); return null; }
        }

        /// <summary>
        /// A book: the page gets its own HTML, not text. The payload is staged to a file and
        /// fetched, because a single omnibus runs to tens of megabytes of markup.
        /// </summary>
        private void ShowBook(DocTab tab, string payload, bool moved, string cachedStagedUrl = null)
        {
            string url = cachedStagedUrl;
            if (string.IsNullOrEmpty(url))
            {
                bool docx = IsDocxPath(tab.FilePath);
                string title = docx ? "" : PayloadTitle(payload);
                if (title != tab.BookTitle)
                {
                    tab.BookTitle = title;
                    RebuildTabStrip();
                }
                string fileName = "book_" + Guid.NewGuid().ToString("N") + ".json";
                url = StageLoadPayload(fileName, payload);
                try
                {
                    var fi = new FileInfo(tab.FilePath);
                    tab.StagedBookUrl = url;
                    tab.StagedBookFile = Path.Combine(LoadStageDir(), fileName);
                    tab.StagedBookHost = BookHostName();
                    tab.StagedBookLoadHost = LoadHostName();
                    tab.StagedBookWriteTimeUtc = fi.Exists ? fi.LastWriteTimeUtc : DateTime.MinValue;
                    tab.StagedBookLength = fi.Exists ? fi.Length : -1;
                }
                catch (Exception fault) { Fault.Report(fault); }
            }
            // With a Qwen voice reading, start the narrator while the book opens.
            WakeNarrator(false);
            BumpDocGen();
            // Where they stopped reading, or the cover. Not for the book a ZenSeek launch searches:
            // the match and the remembered place fought over the view (page thrash 13↔141). Only
            // for that one: the request outlives two loads, and sent every book to its cover.
            string path = FullPathOr(tab.FilePath);
            bool searched = _pendingLaunch != null && !string.IsNullOrEmpty(_pendingLaunch.Search)
                && !string.IsNullOrEmpty(_pendingLaunch.FilePath)
                && string.Equals(FullPathOr(_pendingLaunch.FilePath), path, StringComparison.OrdinalIgnoreCase);
            // The tab's own place first: the saved one is a second behind a quick switch.
            int resumeAt = searched ? -1 : tab.ResumeBlock > 0 ? tab.ResumeBlock : RememberedBookPosition(path);
            // The ePub look and the tab's columns go with the book, so its first paint
            // is its final one: laid out once, in its own theme, at the reader's place.
            // Sending the columns separately remounted whatever was on the page first.
            FillBookColumns(tab);
            double dw, dh;
            PredictColumnWindowChange(tab.Columns, moved, out dw, out dh);
            var profile = PrepareLookForTab(DocType.EPub, tab.Columns, dw, dh);
            string layout = ResolveTabLayout(tab);
            _awaitingLoadDone = true;
            SendOpenTab(tab, "book", "reader", layout, profile, null, url, false, false, resumeAt);
            Program.PerfMark("open book: sent to the page");
        }

        /// <summary>It could not be read: an empty page, not the last tab's text under this one's name, nor its top as the place in it.</summary>
        private void ShowNothingFor(DocTab tab)
        {
            _awaitingLoadDone = false;
            BumpDocGen();
            SendOpenTab(tab, "new", "preview", "scroll", null, "", null, false, false, 0);
            _awaitingPageTab = tab;
        }

        /// <summary>A PDF, on its own page, read by PDF.js (10-pdf.js).</summary>
        private async Task ShowPdf(DocTab tab)
        {
            _awaitingLoadDone = false;
            // Opens 1-5 share one renderer. Leaving the fifth destroys it (see
            // LeavePdfSurface). Opening another while the fifth is still up destroys
            // it here, before this open is counted, so the sixth open is the slow one
            // and is open 1 of the next five. A theme redraw never reaches this method.
            if (_pdfOpens >= PdfRendererRefreshOpens) RetirePdfSurface();
            BumpDocGen();                       // what it says from here is not about this tab
            if (!await EnsurePdfSurfaceAsync())
            {
                ShowSurface(Surface.Editor);
                ShowNothingFor(tab);
                TellOpenFailed("Could not open the PDF reader.");
                return;
            }
            _pdfOpens++;
            ShowSurface(Surface.Pdf);
            RefreshEditingAvailability();
            // After the PDF page is the one SendMsg reaches, so the generation
            // and the file both land on that page.
            BumpDocGen();
            string path = FullPathOr(tab.FilePath);
            int page = tab.ResumeBlock > 0 ? tab.ResumeBlock : RememberedBookPosition(path);     // as a book's (ShowBook)
            // Coming back to a PDF with unsaved changes: open the copy that holds them.
            string serve = tab.PdfEdited && !string.IsNullOrEmpty(tab.PdfStashPath) && File.Exists(tab.PdfStashPath)
                ? tab.PdfStashPath : path;
            _pdfStashStale = false;
            // The PDF look (its theme) arrives with the PDF, as a book's does.
            ApplyViewSettingsForType(DocType.Pdf, true);
            // With the tab's own layout: ApplyTabView skips PDF tabs, so this is the only
            // way a PDF tab's columns and Pages setting reach the viewer.
            SendMsg("load_pdf:" + PdfUrlFor(serve) + (page > 1 ? "|page=" + page : "")
                + (tab.Columns > 0 ? "|cols=" + tab.Columns : "")
                + (!string.IsNullOrEmpty(tab.Scroll) ? "|scroll=" + tab.Scroll : "")
                + "|zoom=" + RememberedPdfZoom(tab).ToString("0.####", System.Globalization.CultureInfo.InvariantCulture));
            SendMsg("pdf_edit_mode:none");
            SetAnnotateChecks("none");
        }

        /// <summary>An image, media file or web page, read-only on Chromium's own surface (docs/archive/native-reader-plan.md).</summary>
        private void ShowNative(DocTab tab)
        {
            _awaitingLoadDone = false;
            ApplyTabView(tab);          // its own look, the documents': it kept whichever the last tab had
            NavigateNative(tab);
            PaintNativeChrome(tab.NativeRole);
            RefreshEditingAvailability();
        }

        /// <summary>
        /// Show the active tab again after its staged payload went missing (load_failed).
        /// True when a reload was started, so the caller can skip the error dialog.
        ///
        /// Never for a dirty tab: what was typed since is only in the page. A dirty tab keeps
        /// the caller's inline path, and the dialog when even that will not fit.
        /// </summary>
        private bool TryRestageFailedTab()
        {
            var tab = ActiveTab();
            if (tab == null || (tab.Kind != DocKind.Book && tab.Kind != DocKind.Engine)) return false;
            if (string.IsNullOrEmpty(tab.FilePath) || !File.Exists(tab.FilePath)) return false;
            if (tab.Kind == DocKind.Engine && (tab.IsDirty || _isDirty)) return false;
            // One attempt per tab per failure. Cleared on any successful load.
            if (_restagedBookTabId == tab.Id) return false;
            _restagedBookTabId = tab.Id;
            // Not inline: we are inside the WebView message callback, and this blocks on script
            // round trips the WebView cannot answer until it returns.
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (tab != ActiveTab()) return;
                ClearStagedBook(tab);
                InvalidateEnginePageLoad();
                ShowTab(tab);
            }), DispatcherPriority.Normal);
            return true;
        }

        /// <summary>Tab last re-staged, so one failure cannot loop.</summary>
        private int _restagedBookTabId = -1;
    }
}
