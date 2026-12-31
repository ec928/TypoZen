using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// What the pages tell the window (postMsg): one entry for each message, and a method for each that
    /// takes more than a line. OnPageMessage (TypoZen_App.cs) decides whether a page may say it.
    /// </summary>
    public partial class TypoZenWindow
    {
        private Dictionary<string, Action<string>> _documentMessages;
        private Dictionary<string, Action<string>> DocumentMessages
        {
            get
            {
                return _documentMessages ?? (_documentMessages = new Dictionary<string, Action<string>>(StringComparer.Ordinal)
                {
                    // Unsaved text, a couple of seconds after typing pauses, or "nothing unsaved".
                    { "recovery_clean|", NoteRecoveryMessage },
                    { "recovery_text:", NoteRecoveryMessage },
                    { "stats:", MsgStats },
                    { "image_data_req:", MsgImageDataReq },
                    { "image_paste:", MsgImagePaste },
                    { "export_html_content:", MsgExportHtmlContent },
                    { "book_position:", MsgBookPosition },
                    { "marks_set:", MsgMarksSet },
                    { "view_state:", MsgViewState },
                    { "progress:", MsgProgress },
                    { "chapter:", MsgChapter },
                    { "typing|", MsgTyping },
                    { "load_done|", MsgLoadDone },
                    { "load_failed:", MsgLoadFailed },
                    { "pdf_modified:", MsgPdfModified },
                    { "pdf_edit_mode:", MsgPdfEditMode },
                    { "pdf_ocr_status:", MsgPdfOcrStatus },
                    { "pdf_zoom_kept:", msg => KeepPdfZoom(msg.Substring(14)) },
                    { "pdf_zoom:", MsgPdfZoom },
                });
            }
        }

        private Dictionary<string, Action<string>> _globalMessages;
        private Dictionary<string, Action<string>> GlobalMessages
        {
            get
            {
                return _globalMessages ?? (_globalMessages = new Dictionary<string, Action<string>>(StringComparer.Ordinal)
                {
                    { "ready_pdf:", msg => NotePdfPageReady() },
                    { "overlay_closed", msg => EndHelpOverNative() },
                    { "perf:", MsgPerf },
                    { "telemetry:", MsgTelemetry },
                    { "debug_capture:", MsgDebugCapture },
                    { "debug_menu:", MsgDebugMenu },
                    { "debug_detached:", MsgDebugDetached },
                    { "debug_save", MsgDebugSave },
                    { "format_menu:", MsgFormatMenu },
                    // Page-side zoom chords (editor focused) — most reliable path for hosted WebView2
                    { "zoom:in", msg => ZoomBy(+ZoomStep) },
                    { "zoom:out", msg => ZoomBy(-ZoomStep) },
                    { "zoom:reset", msg => ResetZoom() },
                    { "pdf_export_info:", MsgPdfExportInfo },
                    { "pdf_export_progress:", msg => PdfExportProgress(msg.Substring(20)) },
                    { "pdf_export_done:", MsgPdfExportDone },
                    { "open_external:", MsgOpenExternal },
                    { "open_doc:", MsgOpenDoc },
                    { "reveal_doc:", MsgOpenDoc },
                    { "support", MsgSupport },
                    { "open_user_guide", MsgOpenUserGuide },
                    { "feedback", MsgFeedback },
                    { "ready", MsgReady },
                    { "ready:", MsgReady },
                    // Ctrl+W / Ctrl+Tab from the page. Deferred like open_file_path and the save
                    // shortcut: a switch or close makes a blocking script call (the position snapshot,
                    // the editor pull), which the WebView cannot answer until this callback returns.
                    // Run inline, every Ctrl+Tab from the editor waited out the 400 ms snapshot budget
                    // and switched without saving the reading position (measured 2026-09-30).
                    { "tab:close", msg => Dispatcher.BeginInvoke(new Action(CloseActiveTab), DispatcherPriority.Normal) },
                    { "tab:next", msg => Dispatcher.BeginInvoke(new Action(() => CycleTab(+1)), DispatcherPriority.Normal) },
                    { "tab:prev", msg => Dispatcher.BeginInvoke(new Action(() => CycleTab(-1)), DispatcherPriority.Normal) },
                    { "cmd:search_web:", MsgCmdSearchWeb },
                    { "save_prefs:", msg => TakePagePrefs(msg.Substring(11)) },
                    { "view_flags:", MsgViewFlags },
                    { "paste_plain", MsgPastePlain },
                    { "menu_access:", MsgMenuAccess },
                    { "define:", msg => AnswerDefinition(msg.Substring(7).Trim()) },
                    { "spell_check:", msg => HandleSpellCheck(msg.Substring(12)) },
                    { "spell_drop:", MsgSpellDrop },
                    { "spell_suggest:", msg => HandleSpellSuggest(msg.Substring(14)) },
                    { "spell_add:", MsgSpellAdd },
                    { "spell_ignore:", MsgSpellIgnore },
                    { "sidebar_state:", MsgSidebarState },
                    { "focus_webview", MsgFocusWebview },
                    { "save_shortcut", MsgSaveShortcut },
                    { "save_as_shortcut", MsgSaveShortcut },
                    { "shortcut:", MsgShortcut },
                    { "alt_cues:", MsgAltCues },
                    { "reveal_chrome", MsgRevealChrome },
                    { "view_profile_applied:", MsgViewProfileApplied },
                    { "open_file_path:", MsgOpenFilePath },
                });
            }
        }

        /// <summary>
        /// Dispatch a page-to-host message. Every entry in DocumentMessages carries the shown document's
        /// generation suffix (postAboutDocument, 03-shell.js); sent before the tab on screen now had its
        /// document there, it is about the last one and dropped. Untagged document messages are dropped too:
        /// taken as this tab's, "not edited" marked unsaved text as saved (2026-12-27).
        /// </summary>
        private void DispatchPageMessage(string msg, bool fromPdf)
        {
            string name = PageMessageName(msg);
            Action<string> run;
            if (DocumentMessages.TryGetValue(name, out run))
            {
                int bar = msg.LastIndexOf("|gen=", StringComparison.Ordinal), gen;
                if (bar < 0)
                {
                    Fault.Report(new InvalidOperationException("Untagged document message dropped: " + name));
                    return;
                }
                bool forPdf = ActiveIsPdf();
                bool forNative = !forPdf && ActiveTab() != null && ActiveTab().Kind == DocKind.Native;
                if (forNative || fromPdf != forPdf) return;
                if (int.TryParse(msg.Substring(bar + 5), out gen) && gen == _docGen) run(msg.Substring(0, bar));
                return;
            }
            if (GlobalMessages.TryGetValue(name, out run)) run(msg);
        }

        /// <summary>Which message it is: up to its first colon, or all of it. After "cmd:", "zoom:" and "tab:" comes the rest of its name.</summary>
        private static string PageMessageName(string msg)
        {
            int at = msg.IndexOfAny(new[] { ':', '|' });
            string start = at < 0 ? msg : msg.Substring(0, at + 1);
            if (start != "cmd:" && start != "zoom:" && start != "tab:") return start;
            at = msg.IndexOf(':', at + 1);
            return at < 0 ? msg : msg.Substring(0, at + 1);
        }

        // Files dropped on the page, to open as tabs. The page cannot see a dropped
        // file's path; it passes the files themselves (postMessageWithAdditionalObjects)
        // and WebView2 hands them over as CoreWebView2File with Path. A WPF AllowDrop on
        // the window cannot do this: the document area belongs to the browser process.
        private void MsgHostOpenDropped(CoreWebView2WebMessageReceivedEventArgs e)
        {
            var paths = new List<string>();
            try
            {
                var objs = e.AdditionalObjects;
                if (objs != null)
                    foreach (object o in objs)
                    {
                        var f = o as CoreWebView2File;
                        if (f != null && !string.IsNullOrEmpty(f.Path) && File.Exists(f.Path)) paths.Add(f.Path);
                    }
            }
            catch (Exception ex) { LogFault("dropped files", ex); }
            if (paths.Count > 0)
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    foreach (string p in paths) LoadFileFromPath(p);
                }), DispatcherPriority.Normal);
        }

        // Page-side startup marks, batched and flushed at "ready". Format: perf:<ms>|<label>
        // The page clock starts at navigation, so these are offsets within template load.
        private void MsgPerf(string msg)
        {
            int bar = msg.IndexOf('|');
            if (bar > 5) Program.PerfMark("        page +" + msg.Substring(5, bar - 5) + " ms  " + msg.Substring(bar + 1));
        }

        private void MsgTelemetry(string msg)
        {
            // Only with --debug. Normal runs must not write a log beside the exe.
            if (!Program.DebugLogEnabled) return;
            try
            {
                string logPath = System.IO.Path.Combine(CacheDir(), "debug.log");
                Program.AppendBoundedLog(logPath, string.Format("[{0:HH:mm:ss.fff}] {1}\n", DateTime.Now, msg.Substring(10)));
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        // --debug only: tools/measure/ux-tour.mjs asks for a picture of the whole window
        // (TypoZen_DebugCapture.cs). A failure is written beside the target as .err.
        private void MsgDebugCapture(string msg)
        {
            if (!Program.DebugLogEnabled) return;
            string target = msg.Substring("debug_capture:".Length);
            Dispatcher.BeginInvoke(new Action(async () =>
            {
                Window window = this;
                if (target.StartsWith("live:", StringComparison.Ordinal)) { target = target.Substring(5); window = ActiveHostWindow(); }
                try { await DebugCaptureWindowAsync(target, window); }
                catch (Exception ex) { try { File.WriteAllText(target + ".err", ex.ToString()); } catch (Exception fault) { Fault.Report(fault); } }
            }), DispatcherPriority.Background);
        }

        private void MsgDebugMenu(string msg)
        {
            if (!Program.DebugLogEnabled) return;
            string arg = msg.Substring("debug_menu:".Length);
            Dispatcher.BeginInvoke(new Action(() => DebugMenu(arg)), DispatcherPriority.Normal);
        }

        private void MsgDebugDetached(string msg)
        {
            if (!Program.DebugLogEnabled) return;
            string arg = msg.Substring("debug_detached:".Length);
            Dispatcher.BeginInvoke(new Action(() => DebugDetached(arg)), DispatcherPriority.Normal);
        }

        private void MsgDebugSave(string msg)
        {
            if (!Program.DebugLogEnabled) return;
            Dispatcher.BeginInvoke(new Action(() => SaveActiveTab(false)),
                DispatcherPriority.Normal);
        }

        private void MsgFormatMenu(string msg)
        {
            string st = msg.Substring("format_menu:".Length);
            Dispatcher.BeginInvoke(new Action(() => ShowFormatMenuAtCursor(st)));
        }

        private void MsgPdfExportInfo(string msg)
        {
            // Out of the WebView's message callback before a modal dialog opens.
            string info = msg.Substring(16);
            Dispatcher.BeginInvoke(new Action(() => ShowPdfExportDialog(info)));
        }

        private void MsgPdfModified(string msg)
        {
            // The first annotation or form entry since opening or saving (10-pdf.js).
            if (_tabOpInProgress || msg.Substring(13) != "1" || !ActiveIsPdf()) return;
            var edited = ActiveTab();
            _pdfStashStale = true;
            if (!edited.PdfEdited)
            {
                edited.PdfEdited = true;
                RebuildTabStrip();
                UpdateStatusDisplay();
                RefreshEditingAvailability();
            }
        }

        private void MsgPdfEditMode(string msg)
        {
            _pdfEditMode = msg.Substring(14);
            SetAnnotateChecks(_pdfEditMode);
        }

        private void MsgPdfOcrStatus(string msg)
        {
            // "Reading scanned pages 3 of 12", or why they cannot be read (10-pdf.js).
            string text = msg.Substring(15);
            if (_lblChapter == null || !ActiveIsPdf()) return;
            _lblChapter.Text = text;
            _lblChapter.Visibility = text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        }

        private void MsgPdfExportDone(string msg)
        {
            string done = msg.Substring(16);
            Dispatcher.BeginInvoke(new Action(() => PdfExportDone(done)));
        }

        private void MsgPdfZoom(string msg)
        {
            // "<pct>" or "<pct>,fit" while the page is fitted to the window.
            string[] z = msg.Substring(9).Split(',');
            int pct;
            if (int.TryParse(z[0], out pct) && pct > 0) _pdfZoomPct = pct;
            _pdfZoomFit = z.Length > 1 && z[1] == "fit";
            UpdateZoomLabel();
        }

        // A link in the document pointing somewhere outside it.
        //
        // Only http, https and mailto are ever handed to the shell. The address comes
        // from document content, and a document is not a trusted thing to be told
        // "start this" by: without the check, a link with a file: or a custom scheme
        // would be a way to make opening a note launch a program. Everything else that
        // looks like a path goes through open_doc below, which opens it as a document
        // and cannot run it.
        private void MsgOpenExternal(string msg)
        {
            try
            {
                string url = Uri.UnescapeDataString(msg.Substring("open_external:".Length));
                // Parse, do not pattern-match. See TryShellExternalUri.
                if (!TryShellExternalUri(url))
                {
                    NotifyLink("This link was not opened.\n\n" + url + "\n\nOnly http, https and mailto links are followed.");
                }
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine("open_external: " + ex.Message);
            }
        }

        // A link to another file, resolved against the document that contains it --
        // which only the host can do, because only the host knows where that document
        // lives. Opened the way File -> Open opens anything, never handed to the shell,
        // so a link to an .exe becomes a failed document open rather than a program.
        // "Show in Folder" on the link chip shows the same file in Explorer.
        private void MsgOpenDoc(string msg)
        {
            try
            {
                string full = LinkedFile(msg.Substring(msg.IndexOf(':') + 1));
                if (full == null) return;
                if (msg.StartsWith("reveal_doc:", StringComparison.Ordinal)) { Folders.Show(full); return; }
                // Deferred, never straight from here. LoadFileFromPath pulls editor
                // state with a blocking script call, and that result cannot arrive
                // while this WebView2 message handler is still on the stack waiting
                // for it: it stalls to the timeout and reports that the editor could
                // not be reached. Session restore learned this the same way.
                Dispatcher.BeginInvoke(new Action(delegate
                {
                    try { LoadFileFromPath(full); }
                    catch (Exception ex) { NotifyLink("Could not open:\n\n" + full + "\n\n" + ex.Message); }
                }), DispatcherPriority.Background);
            }
            catch (Exception ex) { NotifyLink("This link was not opened.\n\n" + ex.Message); }
        }

        // About -> "Buy me a coffee". Same shape as feedback: a fixed command, the host
        // holds the address, and it opens in the reader's own browser rather than in a
        // WebView the app controls - a payment page belongs somewhere the reader can see
        // the real address bar.
        private void MsgSupport(string msg)
        {
            if (string.IsNullOrWhiteSpace(Program.SupportUrl)) return;
            try
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = Program.SupportUrl,
                    UseShellExecute = true
                });
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine("support link: " + ex.Message);
            }
        }

        private void MsgOpenUserGuide(string msg)
        {
            // Help > Narration's "Open the User Guide": the same as Help > User Guide.
            Dispatcher.BeginInvoke(new Action(OpenUserGuide));
        }

        // About -> "Report a problem or suggest a feature". Most readers arrive through
        // a Releases zip and never see the repository, so a feedback route that lives
        // only on GitHub is one nobody uses.
        private void MsgFeedback(string msg)
        {
            try
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = Program.IssuesUrl,
                    UseShellExecute = true
                });
            }
            catch (Exception ex)
            {
                // A machine with no browser association must not take the editor down.
                System.Diagnostics.Debug.WriteLine("feedback link: " + ex.Message);
            }
        }

        private void MsgReady(string msg)
        {
            Program.PerfMark("page reported ready (template JS initialised)");
            _editorPageLoading = false;
            // Loaded again, and another page is on screen by now, which would get what follows: once more when next shown.
            if (_editorReady && (_pdfSurfaceVisible || _nativeSurfaceVisible)) { _editorPageDead = true; return; }
            var prefs = LoadHostPrefs();
            bool savedBefore = File.Exists(PrefsPath());
            string lastFilePath = prefs.LastFilePath;

            if (_themesList.Count > 0)
            {
                SendMsg("init_themes:" + ThemesJson(true));

                // Tell the page WHICH theme, rather than letting it guess.
                //
                // init_themes hands over the list and nothing else, so the page chose
                // with "state.themeIndex || 0" -- a value it seeds from its own
                // localStorage. settings.json, which is meant to be the source of
                // truth, never reached it. That worked only while localStorage
                // happened to agree; when web storage was purged the page fell back to
                // theme 0 and painted a dark page under light chrome, and then saved
                // theme 0 over the real one, so the loss stuck.
                try
                {
                    _enableOnlineVoices = prefs.EnableOnlineVoices;
                    TypoZen_TTS.EnableOnlineVoices = OnlineVoicesUsable;
                    var tp = prefs.For(GetDocType(_currentFilePath));
                    if (ThemeIndexOf(tp) >= 0) SendMsg("set_theme:" + ThemeIndexOf(tp));
                    RestoreWindowsVoice(prefs.TtsVoiceId);
                    if (prefs.TtsSpeed > 0) _ttsSpeed = prefs.TtsSpeed;
                    _stopAtChapter = prefs.StopAtChapter;
                    SetMenuChecked("mStopAtChapter", _stopAtChapter);
                    SendMsg("cmd:stop_at_chapter:" + (_stopAtChapter ? "on" : "off"));
                }
                catch (Exception fault) { Fault.Report(fault); }
            }

            ApplyRestoredViewSettings(true);   // the page is ready

            // Loaded again after it died: the tabs are here, and the one on screen goes back on it.
            if (_editorReady)
            {
                InvalidateEnginePageLoad();         // nothing is on it, whatever was there before
                SendMsg("restore_prefs:" + prefs.ToJson());
                Later(() => ShowTab(ActiveTab()));       // a picture's too: its page went with the browser
                return;
            }

            // Document tabs: start with one buffer
            EnsureAtLeastOneTab();
            RebuildTabStrip();

            // Multi-tab session first (Notepad-style). CLI file still opens/focuses after.
            bool restoredSession = false;
            bool queuedFileOpen = false;
            _restoringTabs = true;
            try
            {
                SendMsg("restore_prefs:" + prefs.ToJson());

                Program.PerfMark("session restore: begin");
                restoredSession = TryRestoreTabSession();
                if (RestoreRecoveredTabs(restoredSession) > 0) restoredSession = true;
                if (restoredSession && ActiveTab() != null)
                    _awaitingPageTab = ActiveTab();
                Program.PerfMark("session restore: done (" + _tabs.Count + " tabs)");

                if (!restoredSession)
                {
                    // Legacy single-file / scratchpad path
                    if (!string.IsNullOrEmpty(_initialFileToOpen) && File.Exists(_initialFileToOpen))
                    {
                        // fall through after block
                    }
                    else if (!string.IsNullOrEmpty(lastFilePath) && File.Exists(lastFilePath))
                    {
                        // Deferred for the same reason as the requested-file load below:
                        // LoadFileFromPath issues a blocking script call, which cannot
                        // complete while this WebView2 message handler is still running.
                        string lastToOpen = lastFilePath;
                        Dispatcher.BeginInvoke(new Action(() =>
                        {
                            Program.PerfMark("last file: load begin");
                            LoadFileFromPath(lastToOpen);
                            Program.PerfMark("last file: load done");
                        }), DispatcherPriority.Background);
                        restoredSession = true; // skip scratchpad
                        queuedFileOpen = true;
                    }
                    else if (savedBefore)
                    {
                        if (ActiveTab() != null)
                        {
                            ActiveTab().FilePath = null;
                            ActiveTab().IsDirty = false;
                        }
                        RebuildTabStrip();
                        restoredSession = true;
                    }
                }
            }
            finally { _restoringTabs = false; }

            // CLI path: open/focus even when a session was restored
            if (!string.IsNullOrEmpty(_initialFileToOpen) && File.Exists(_initialFileToOpen))
            {
                string fileToOpen = _initialFileToOpen;
                LaunchRequest cliLaunch = _pendingLaunch;
                _initialFileToOpen = null;
                queuedFileOpen = true;
                // Deferred out of this WebView2 message handler on purpose.
                // LoadFileFromPath pulls editor state with a blocking script call, and
                // that result cannot be delivered while we are still inside the handler
                // that WebView2 is dispatching - it stalls for the full timeout instead
                // (two 3s waits, ~6s of dead time on every cold open from Explorer).
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    Program.PerfMark("requested file: load begin");
                    if (cliLaunch != null && cliLaunch.HasOpenHints)
                    {
                        cliLaunch.FilePath = fileToOpen;
                        OpenWithLaunchRequest(cliLaunch);
                    }
                    else
                        LoadFileFromPath(fileToOpen);
                    // It did not open (cancelled, unreadable): show the restored tab instead.
                    if (!_tabOpInProgress && _awaitingPageTab != null && ActiveTab() != null && ActiveTab() == _awaitingPageTab)
                        ShowTab(_awaitingPageTab);
                    Program.PerfMark("requested file: load done  <<< user sees their document");
                }), DispatcherPriority.Background);
            }
            else if (!restoredSession)
            {
                RebuildTabStrip();
            }

            // Session tabs (and the empty untitled) must be applied on a fresh
            // dispatcher turn. load_content posted from inside this ready handler
            // is how the page can keep showing Welcome while the chip already
            // names the restored file; switching away and back then "fixes" it
            // because that ShowTab is not inside WebMessageReceived.
            if (!queuedFileOpen)
            {
                RebuildTabStrip();
                Dispatcher.BeginInvoke(new Action(() => ShowTab(ActiveTab())), DispatcherPriority.Normal);
            }

            _editorReady = true;
            ShowRecoveryNotice();
            // After the tab above is up: opened from in here, a file got that tab's text under its name (2026-12-27).
            Dispatcher.BeginInvoke(new Action(FlushPendingHandoffPaths), DispatcherPriority.Background);
            bool fastStart = _fastStart;
            Task.Run(() => FastStart.SyncSignInEntry(fastStart));
        }

        private void MsgCmdSearchWeb(string msg)
        {
            try
            {
                string query = Uri.EscapeDataString(msg.Substring(15));
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
                {
                    FileName = "https://www.google.com/search?q=" + query,
                    UseShellExecute = true
                });
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        private void MsgStats(string msg)
        {
            NotifySurfacePainted(fromLoadDone: false);
            // words, chars, readTime, isDirty, totalLines, caretLine [, selWords, selChars]
            var parts = msg.Substring(6).Split(',');
            if (parts.Length >= 4)
            {
                int selWords = 0, selChars = 0;
                if (parts.Length >= 8)
                {
                    int.TryParse(parts[6], out selWords);
                    int.TryParse(parts[7], out selChars);
                }
                var curTab = ActiveTab();
                bool isBook = curTab != null && IsBookTab(curTab);
                string readTime = ReadingTimeText(parts[2]);
                if (isBook)
                {
                    long bw, bc, bm;
                    _bookTotalWords = long.TryParse((parts[0] ?? "").Trim(), out bw) ? bw : -1;
                    _bookTotalChars = long.TryParse((parts[1] ?? "").Trim(), out bc) ? bc : -1;
                    _bookTotalMinutes = long.TryParse((parts[2] ?? "").Trim(), out bm) ? bm : -1;
                    _bookSelWords = selWords;
                    _bookSelChars = selChars;
                    UpdateBookRemainingDisplay();
                }
                else
                {
                    if (_lblWordCount != null)
                    {
                        bool hasSel = selWords > 0 || selChars > 0;
                        _lblWordCount.Text = hasSel
                            ? (Grouped(selWords.ToString()) + " / " + Grouped(parts[0]) + " words")
                            : parts[0].Length == 0 ? "" : (Grouped(parts[0]) + " words");   // a PDF not counted yet
                        string rtSuffix = readTime.Length > 0 ? " · " + readTime : "";
                        _lblWordCount.ToolTip = hasSel
                            ? (Grouped(selChars.ToString()) + " / " + Grouped(parts[1]) + " characters" + rtSuffix + "\nWord count (selection / document)")
                            : (parts[1].Length > 0 ? Grouped(parts[1]) + " characters" + rtSuffix : "Word count");
                    }
                    if (_lblReadingTime != null)
                    {
                        _lblReadingTime.Text = readTime;
                        _lblReadingTime.ToolTip = null;
                    }
                }
                bool dirty = parts[3] == "true";
                // Not while a tab operation is in flight. Stats are debounced and the
                // page is mid-swap, so this flag describes whichever document the page
                // happens to hold -- not the tab this index now names. A book being
                // opened marked the Markdown tab it replaced as unsaved.
                // Nor before a restored tab has been put on the page at all.
                if (!_tabOpInProgress
                    && ActiveTab() != null
                    && ActiveTab() != _awaitingPageTab)
                {
                    var statsTab = ActiveTab();
                    // Books and native tabs are never dirty.
                    if (IsReadOnlyTab(statsTab)) dirty = false;
                    _isDirty = dirty;
                    if (dirty) ArmAutosave();
                    bool wasDirty = statsTab.IsDirty;
                    statsTab.IsDirty = dirty;
                    if (wasDirty != dirty) RebuildTabStrip();
                }
                if (_lblLineCount != null)
                {
                    string total = parts.Length >= 5 ? parts[4] : "0";
                    string caret = parts.Length >= 6 ? parts[5] : "?";
                    // Ln current / total — answers "what line am I on?"
                    // Not Grouped(): a line number is a coordinate, not a count, and
                    // the search sidebar prints the same number raw in its gutter.
                    // Grouping here made one line read as "1,037" in the status bar
                    // and "1037" three inches to the left.
                    // A PDF reports its page in these fields (9th field "pdf").
                    bool pdfStats = parts.Length >= 9 && parts[8] == "pdf";
                    // The page holds the text without the newlines the file ends with
                    // (kept in TrailingNewlines so a save writes them back). One of them
                    // ends the last line; any more are blank lines the file really has,
                    // so count them: a file ending in a blank line said one line short.
                    int pageTotal;
                    if (!pdfStats && int.TryParse(total, out pageTotal) && !_tabOpInProgress
                        && ActiveTab() != null
                        && !IsReadOnlyTab(ActiveTab()))
                    {
                        string trail = (ActiveTab().TrailingNewlines ?? "").Replace("\r\n", "\n").Replace('\r', '\n');
                        if (trail.Length > 1) total = (pageTotal + trail.Length - 1).ToString();
                    }
                    _lblLineCount.Text = pdfStats ? ("Page " + caret + " of " + total) : ("Ln " + caret + "/" + total);
                }
                UpdateStatusDisplay();
            }
        }

        private void MsgViewFlags(string msg)
        {
            // view_flags:focus=0,typewriter=1
            try
            {
                string body = msg.Substring(11);
                bool focusOn = body.Contains("focus=1");
                bool typeOn = body.Contains("typewriter=1");
                SetMenuChecked("mToggleFocus", focusOn);
                SetMenuChecked("mToggleTypewriter", typeOn);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        // No save_content: / save_as_content: messages: saving pulls content
        // synchronously (SaveTabNow) so a reply can never land after the active tab
        // changed.
        private void MsgImageDataReq(string msg)
        {
            // Fallback when the https://docfolder mapping does not serve the file.
            // Read the bytes here and hand them back as a data: URI — no virtual host,
            // no cross-origin question, works regardless of path oddities.
            // Answer every request: a silent return looked to the page exactly like a
            // lost reply, so it asked again for every missing picture.
            string rel = null;
            try
            {
                rel = msg.Substring(15);
                string pendingFile = ResolvePendingImage(rel);
                if (pendingFile != null)
                {
                    SendMsg("image_data:" + rel + "\n" + ImageDataUri(pendingFile));
                    return;
                }
                if (string.IsNullOrEmpty(_currentFilePath)) { SendMsg("image_missing:" + rel); return; }
                // Reject path traversal early
                if (rel.IndexOf("..", StringComparison.Ordinal) >= 0) { SendMsg("image_missing:" + rel); return; }
                string docDir = Path.GetDirectoryName(Path.GetFullPath(_currentFilePath));
                if (string.IsNullOrEmpty(docDir)) { SendMsg("image_missing:" + rel); return; }
                string docDirPrefix = Path.GetFullPath(docDir);
                if (!docDirPrefix.EndsWith(Path.DirectorySeparatorChar.ToString())
                    && !docDirPrefix.EndsWith(Path.AltDirectorySeparatorChar.ToString()))
                    docDirPrefix += Path.DirectorySeparatorChar;
                string candidate = Path.GetFullPath(Path.Combine(docDir, rel.Replace('/', Path.DirectorySeparatorChar)));

                // Must live under the document folder (trailing-separator prefix check).
                if (!candidate.StartsWith(docDirPrefix, StringComparison.OrdinalIgnoreCase)) { SendMsg("image_missing:" + rel); return; }
                if (!File.Exists(candidate)) { SendMsg("image_missing:" + rel); return; }
                var info = new FileInfo(candidate);
                if (info.Length > 12 * 1024 * 1024) { SendMsg("image_missing:" + rel); return; }   // don't inline huge files

                string ext = (Path.GetExtension(candidate) ?? "").TrimStart('.').ToLowerInvariant();
                // Only serve image types (not arbitrary co-located files).
                if (ext != "png" && ext != "jpg" && ext != "jpeg" && ext != "gif"
                    && ext != "webp" && ext != "bmp" && ext != "svg")
                    { SendMsg("image_missing:" + rel); return; }
                string mime =
                    ext == "jpg" || ext == "jpeg" ? "image/jpeg" :
                    ext == "gif" ? "image/gif" :
                    ext == "webp" ? "image/webp" :
                    ext == "bmp" ? "image/bmp" :
                    ext == "svg" ? "image/svg+xml" : "image/png";

                string b64 = Convert.ToBase64String(File.ReadAllBytes(candidate));
                SendMsg("image_data:" + rel + "\n" + "data:" + mime + ";base64," + b64);
                return;
            }
            catch (Exception fault) { Fault.Report(fault); }
            // Only an exception gets here: every other path has answered and returned.
            if (rel != null) { try { SendMsg("image_missing:" + rel); } catch (Exception fault) { Fault.Report(fault); } }
        }

        private void MsgPastePlain(string msg)
        {
            // Ctrl+Shift+V in the page: Paste as Plain Text.
            Dispatcher.BeginInvoke(new Action(() => PasteFromClipboard(true)));
        }

        private void MsgImagePaste(string msg)
        {
            // image_paste:<number>:<ext>:<base64>
            // After a save still being written: it takes away the pictures its text does not have.
            DocTab into = ActiveTab();
            if (WaitsItsTurn(new object(), () => { if (ActiveTab() == into) MsgImagePaste(msg); })) return;
            int reqNum = 0;
            try
            {
                string body = msg.Substring(12);
                int numSep = body.IndexOf(':');
                if (numSep <= 0 || !int.TryParse(body.Substring(0, numSep), out reqNum) || reqNum < 0)
                    throw new FormatException("Malformed image_paste request number.");
                int extSep = body.IndexOf(':', numSep + 1);
                if (extSep < 0)
                    throw new FormatException("Malformed image_paste payload.");
                string ext = extSep > numSep + 1 ? body.Substring(numSep + 1, extSep - numSep - 1) : "png";
                string b64 = body.Substring(extSep + 1);
                if (string.IsNullOrEmpty(b64))
                    throw new FormatException("Empty image_paste payload.");
                PasteImageBytes(Convert.FromBase64String(b64), ext, reqNum);
            }
            catch (Exception ex)
            {
                try { SendMsg("insert_image:" + reqNum + ":"); } catch (Exception fault) { Fault.Report(fault); }
                ThemedPrompt.Show("Could not save the image: " + ex.Message, "Paste image",
                    WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Error);
            }
        }

        private void MsgExportHtmlContent(string msg)
        {
            string html = msg.Substring(20);
            ExecuteExportHtml(html);
        }

        private void MsgSearchMode(string msg, bool fromPdf, CoreWebView2 sender)
        {
            // Search mode's line for the status bar, empty when it ends. Kept per page:
            // the PDF reader is its own copy of the page with its own search.
            string line = msg.Substring(12);
            if (fromPdf) _searchModePdf = line; else _searchModeEditor = line;
            UpdateSearchModeStatus();
            // Answer with whether the status bar is on screen: a page that loaded after
            // the last change would otherwise not know to stand in with its own notice.
            if (line.Length > 0) PostStatusBarShown(sender);
        }

        private void MsgMenuAccess(string msg)
        {
            // Alt+<letter>, forwarded from the page. Open the top-level menu whose
            // access key matches — derived from the "_File" style headers, so it stays
            // correct if a header is renamed.
            OpenMenuByAccessKey(msg.Length > 12 ? msg[12] : '\0');
        }

        private void MsgBookPosition(string msg)
        {
            // Historical name: any saved path (epub or markdown) may remember a block.
            int block;
            if (int.TryParse(msg.Substring(14), out block))
            {
                DocTab cur = ActiveTab();
                if (cur != null && cur.ResumeBlock != block) MarkActiveSnapshotDirty();
                // Not while a tab operation is in flight. The page debounces this, so a
                // report armed by the document being left can arrive after the switch
                // has already pointed _currentFilePath at the new one -- which wrote a
                // .txt's block number against a book's path and reopened the book at
                // its cover.
                if (_tabOpInProgress) return;

                // On the tab as well as against the path. The path store answers
                // "reopen this file where I left it"; the tab answers "come back to
                // this tab where I left it", which is a different question when the
                // same file is open twice and the only one an untitled buffer can ask.
                if (ActiveTab() != null)
                    ActiveTab().ResumeBlock = block;

                string p = _currentFilePath;
                if (!string.IsNullOrEmpty(p))
                {
                    try
                    {
                        string full = Path.GetFullPath(p);
                        RememberBookPosition(full, block);
                        OnLibraryPositionUpdated(full, block);
                    }
                    catch (Exception fault) { Fault.Report(fault); }
                }
            }
        }

        private void MsgSpellDrop(string msg)
        {
            string dropId = msg.Substring(11).Trim();
            if (dropId.Length > 0) _spellDropped[dropId] = 1;
        }

        private void MsgSpellAdd(string msg)
        {
            // On the spelling thread, in order with the checks queued before it.
            string addWord = msg.Substring(10).Trim();
            bool persist = !SuppressDocumentTraces();
            WindowsSpell.Post(() => WindowsSpell.Add(addWord, persist));
        }

        private void MsgSpellIgnore(string msg)
        {
            string ignoreWord = msg.Substring(13).Trim();
            WindowsSpell.Post(() => WindowsSpell.Ignore(ignoreWord));
        }

        private void MsgMarksSet(string msg)
        {
            // The page owns the format and sends the whole list; the host keys it by path and writes it.
            // DispatchPageMessage drops messages from hidden surfaces or older generations.
            string p = _currentFilePath, marks = msg.Substring(10);
            bool kept = !string.IsNullOrEmpty(p) && !SuppressDocumentTraces();
            ActiveTab().Marks = kept ? null : marks;
            if (!kept) return;
            try { RememberBookmarks(Path.GetFullPath(p), marks); }
            catch (Exception fault) { Fault.Report(fault); }
        }

        private void MsgViewState(string msg)
        {
            // "view_state:<mode>,<columns>,<scroll>"
            //
            // Paint synchronously: put off, one could arrive after the next and show the wrong mode.
            //
            // While a native tab is active the editor WebView still posts prefs
            // echoes; those must not overwrite PaintNativeChrome (Reader).
            if (ShouldIgnoreEditorModeChrome())
                return;
            string[] p = msg.Substring(11).Split(',');
            if (p.Length >= 3)
            {
                string vMode = p[0];
                int vCols = p[1] == "2" ? 2 : 1;
                string vScroll = p[2];
                try
                {
                    RenderViewSelectors(vMode, vCols, vScroll);
                }
                catch (Exception fault) { Fault.Report(fault); }
            }
        }

        private void MsgSidebarState(string msg)
        {
            // Remembered, not just painted: a theme change recomputes the brushes and
            // has to repaint every stateful control. Without the field the sidebar
            // button kept whatever colour it was first given and drifted out of step
            // with the theme, since nothing else knew whether it was on.
            //
            // User toggles pin the sidebar open (or clear the pin when closed). Edge
            // hover does not send this — so hover cannot pin.
            _sidebarOpen = msg.Substring(14) == "1";
            UpdateChromeWatch();
            Dispatcher.BeginInvoke(new Action(() =>
                SetToolbarActive(FindElement("btnToggleSidebar") as Button, _sidebarOpen)),
                DispatcherPriority.Normal);
        }

        private long _bookTotalWords = -1;
        private long _bookTotalChars = -1;
        private long _bookTotalMinutes = -1;
        private double _bookProgressFrac = -1;
        private int _bookSelWords;
        private int _bookSelChars;

        private void ResetBookStats()
        {
            _bookTotalWords = -1;
            _bookTotalChars = -1;
            _bookTotalMinutes = -1;
            _bookProgressFrac = -1;
            _bookSelWords = 0;
            _bookSelChars = 0;
        }

        private void UpdateBookRemainingDisplay()
        {
            if (_lblReadingTime == null) return;
            var curTab = ActiveTab();
            if (curTab == null || !IsBookTab(curTab)) return;
            if (_bookTotalMinutes < 0)
            {
                _lblReadingTime.Text = "";
                _lblReadingTime.ToolTip = null;
                return;
            }
            double frac = _bookProgressFrac >= 0 ? Math.Max(0.0, Math.Min(1.0, _bookProgressFrac)) : 0.0;
            long remMin = Math.Max(0L, (long)Math.Round(_bookTotalMinutes * (1.0 - frac)));
            _lblReadingTime.Text = FormatRemainingMinutes(remMin) + " remaining";
            string totalTip = (_bookTotalWords >= 0 ? Grouped(_bookTotalWords.ToString()) + " words · " : "")
                + (_bookTotalChars >= 0 ? Grouped(_bookTotalChars.ToString()) + " characters · " : "")
                + FormatMinutes(_bookTotalMinutes) + " total";
            _lblReadingTime.ToolTip = (_bookSelWords > 0 || _bookSelChars > 0)
                ? ("Selection: " + Grouped(_bookSelWords.ToString()) + " words · " + Grouped(_bookSelChars.ToString()) + " characters\n" + totalTip)
                : totalTip;
        }

        private void MsgProgress(string msg)
        {
            // "progress:24|0.2415" -- how far through the book, by words. Books only.
            string body = msg.Substring(9);
            int sep = body.IndexOf('|');
            string pct = sep >= 0 ? body.Substring(0, sep) : body;
            int pctNum;
            double frac = -1;
            if (sep >= 0) double.TryParse(body.Substring(sep + 1), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out frac);
            if (int.TryParse(pct, out pctNum))
            {
                if (frac < 0) frac = pctNum / 100.0;
                if (!string.IsNullOrEmpty(_currentFilePath))
                {
                    try { RecordLibraryProgress(Path.GetFullPath(_currentFilePath), pctNum); } catch (Exception fault) { Fault.Report(fault); }
                }
            }
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (_lblProgress != null) _lblProgress.Text = string.IsNullOrEmpty(pct) ? "" : ("Progress: " + pct + "%");
                SyncBookProgressVisibility();
                if (frac >= 0) _bookProgressFrac = frac;
                UpdateBookRemainingDisplay();
            }));
        }

        private void MsgChapter(string msg)
        {
            // "chapter:<blockIndex>\t<title>" — index is for click-to-jump; empty title hides.
            string body = msg.Length > 8 ? msg.Substring(8) : "";
            int bi = -1;
            string title = body;
            int tab = body.IndexOf('\t');
            if (tab >= 0)
            {
                int.TryParse(body.Substring(0, tab), out bi);
                title = body.Substring(tab + 1);
            }
            else if (body.Length > 0 && body[0] >= '0' && body[0] <= '9')
            {
                // Tolerate bare index with no title.
                int.TryParse(body, out bi);
                title = "";
            }
            _chapterBlockIndex = bi;
            Dispatcher.BeginInvoke(new Action(() =>
            {
                try
                {
                    if (_lblChapter == null) _lblChapter = FindElement("lblChapter") as TextBlock;
                    if (_lblChapter != null)
                    {
                        bool hasSection = bi >= 0;
                        var curTab = ActiveTab();
                        bool markdownSection = hasSection && curTab != null && !IsBookTab(curTab) && !IsPdfTab(curTab);
                        _lblChapter.Text = string.IsNullOrEmpty(title) ? "" : (markdownSection ? "# " + title : title);
                        _lblChapter.ToolTip = hasSection ? "Current section — click to jump to its start" : "Current page — click to go to page";
                        _lblChapter.Visibility = string.IsNullOrEmpty(title)
                            ? Visibility.Collapsed : Visibility.Visible;
                    }
                }
                catch (Exception fault) { Fault.Report(fault); }
            }), DispatcherPriority.Background);
        }

        private void MsgFocusWebview(string msg)
        {
            // The page asks for keyboard focus back. Alt chords (Alt+S) put WPF into
            // menu mode on the Alt key up, which moves focus to the menu bar after the
            // page has already focused its own control -- typing then went to the menu.
            Dispatcher.BeginInvoke(new Action(() =>
            {
                KeyboardToPage();
            }), DispatcherPriority.Input);
        }

        private void MsgSaveShortcut(string msg)
        {
            // Ctrl+S / Ctrl+Shift+S from the page. While the editor has focus the key
            // never reaches Window.KeyDown (the WebView's HWND is the browser process's),
            // so without this the shortcut did nothing at all while typing.
            // Deferred, as debug_save is: saving reads the editor synchronously, which
            // cannot complete inside the WebView's own message callback -- called inline
            // it silently saved nothing.
            bool asNew = msg == "save_as_shortcut";
            Dispatcher.BeginInvoke(new Action(() => SaveFromShortcut(asNew)), DispatcherPriority.Normal);
        }

        private void MsgShortcut(string msg)
        {
            // Ctrl+N / Ctrl+O / Ctrl+P / F11 / F12 from the page, which is the only thing that
            // sees them while the editor has focus. Deferred like the save shortcut: each
            // opens a dialog or reshapes the window, which must not happen inside the
            // WebView's message callback.
            string which = msg.Substring(9);
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (which == "new") NewTab();
                else if (which == "open") OpenFile();
                else if (which == "print") ExportPdf();
                else if (which == "fullscreen") ToggleFullscreen();
                else if (which == "zen") ToggleZenMode();
                else if (which == "library") ToggleLibrary();
            }), DispatcherPriority.Normal);
        }

        private void MsgAltCues(string msg)
        {
            // Alt held or released in the page, which is where the keyboard nearly
            // always is: underline the menus' access keys while it is held.
            ShowMenuKeyCues(msg == "alt_cues:1");
        }

        private void MsgRevealChrome(string msg)
        {
            // Alt, forwarded from the page. Neither Window.KeyDown nor the message
            // filter sees it while the WebView owns focus: its HWND belongs to the
            // browser process, so those keys never reach our message loop.
            if (_chromeHidden && !IsAnyDetachedWindowActive())
            {
                SetChromeHidden(false);
                _chromeHideAfter = DateTime.UtcNow.AddMilliseconds(3000);
            }
        }

        private void MsgTyping(string msg)
        {
            // Mark dirty immediately so leave/open cannot skip sync while stats lag.
            // Nor while a tab operation is in flight: the page is mid-swap, so this
            // describes whatever it currently holds rather than the tab this index names.
            if (_tabOpInProgress) { OnUserTyping(); return; }
            bool activeIsBook = ActiveTab() != null
                && IsBookPath(ActiveTab().FilePath);
            if (!activeIsBook)
            {
                _isDirty = true;
                if (ActiveTab() != null)
                    ActiveTab().IsDirty = true;
            }
            OnUserTyping();
        }

        private void MsgViewProfileApplied(string msg)
        {
            // The page has just put a view profile's colours on screen, with the document
            // it came with. The window chrome follows now, not when the profile was sent,
            // so the toolbar does not change a second before the page does.
            int ti;
            if (int.TryParse(msg.Substring(21), out ti) && ti >= 0 && ti < _themesList.Count
                && ti == _currentThemeIndex && !ReferenceEquals(_themesList[ti], ThemeWorn()))
                ApplyThemeChrome(_themesList[ti]);
        }

        private void MsgLoadDone(string msg)
        {
            ConfirmEnginePageLoad();
            _awaitingLoadDone = false;
            // Whatever failed before, this tab is loaded now: let it be retried again.
            _restagedBookTabId = -1;
            // Large staged open / book open finished — apply ZenSeek jump/highlight.
            ScheduleApplyPendingLaunch();
            // Mark this tab painted once content is really on the page; open_tab: already
            // applied the view profile and layout atomically before paint.
            try
            {
                DocTab loadedTab = ActiveTab();
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    try
                    {
                        if (loadedTab == null || ActiveTab() != loadedTab) return;
                        NotifySurfacePainted(fromLoadDone: true);
                    }
                    catch (Exception fault) { Fault.Report(fault); }
                }), DispatcherPriority.Loaded);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        private void MsgLoadFailed(string msg)
        {
            InvalidateEnginePageLoad();
            _awaitingLoadDone = false;
            // A book's payload is a staged file, and staged files go away.
            //
            // ShowBook writes book_<guid>.json into LoadStageDir() and sends the page a
            // https://localload/ URL for it. That directory is disposable by design:
            // StageLoadPayload prunes it at five minutes, Clear Stored Data empties it,
            // and turning Privacy Mode OFF deletes the whole private root the payload
            // was sitting in -- which is how this was found, switching back to a book
            // after the toggle and getting "Failed to fetch" over a novel that was still
            // perfectly readable on disk.
            //
            // The dialog's advice ("the tab still holds the file text") is true of a
            // markdown tab and false of a book: tab.Content is "" for DocKind.Book, so
            // there is nothing to push back. What a book tab does still have is its
            // .epub, and re-staging from that is exactly what opening it does. Do that
            // instead of reporting a failure the reader can do nothing about.
            //
            // Once. A book that genuinely cannot be read would otherwise re-open itself
            // forever, and the second failure is the one worth showing.
            if (TryRestageFailedTab()) return;
            ThemedPrompt.Show(
                "Could not load the document into the editor.\n\n"
                + (msg.Length > 12 ? msg.Substring(12) : "Unknown error")
                + "\n\nThe tab still holds the file text; try switching away and back.",
                "Load failed",
                WinForms.MessageBoxButtons.OK,
                WinForms.MessageBoxIcon.Warning);
            // Best-effort: push host buffer again as plain inline content.
            try
            {
                if (ActiveTab() != null)
                {
                    string c = ActiveTab().Content ?? "";
                    // 2 x 96 KB. A 205,842-character document is 9,234 over it, so this
                    // declined and said nothing while the dialog above promised "the tab
                    // still holds the file text" -- which was then simply not delivered.
                    // Re-staging from disk above is the real recovery; this remains for
                    // a dirty tab, whose edits exist nowhere else.
                    if (c.Length > 0 && c.Length <= LoadContentInlineMaxChars * 2)
                        SendOpenTab(ActiveTab(), "text", "source", "scroll", null, c, null, true, ActiveTab().IsDirty, 0);
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        private void MsgOpenFilePath(string msg)
        {
            // MUST NOT run inline. We are inside the WebView's message callback, and
            // LoadFileFromPath blocks on a script round trip (SyncActiveTabFromEditor)
            // that the WebView cannot answer until this callback returns — so it waited
            // out the timeout. Defer to a fresh dispatcher turn so the round trip can
            // complete. Use Normal (not Background): large-file loads need the same
            // priority as menu Open, or nested script/message pumps starve.
            string path = msg.Substring(15);
            Dispatcher.BeginInvoke(new Action(() => LoadFileFromPath(path)),
                DispatcherPriority.Normal);
        }
    }
}
