using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// The Library tab (docs/internal/library-design.md): your ePubs and PDFs as tiles,
    /// Authors -> author -> series, Series, Books. Play opens a book through the same path
    /// as Open Recent, so it comes back at its saved place.
    ///
    /// The tab is a native tab (DocKind.Library, NativeRole.Library) with no file: that gives
    /// it the read-only chrome, the Save lock and the editor-message guard for free. Its page
    /// (library.html) runs in its own WebView, created on first open and discarded when the
    /// tab closes. The catalogue (library.json) and covers (library_covers\) come from
    /// LibraryCatalog, scanned off the UI thread.
    ///
    /// It opens from the pinned icon at the left of the tabs and Ctrl+L; its folder is in
    /// Settings. Not in the File menu, which only repeated them (Ed, 2026-12-23).
    /// </summary>
    public partial class TypoZenWindow
    {
        private WebView2 _libraryWebView;
        private bool _librarySurfaceVisible;
        private bool _libraryCreating;
        private bool _libraryPageReady;
        private bool _libraryReturnWasPdf;
        private bool _libraryReturnWasNative;
        private int _libraryReturnCols;
        private string _libraryFolder;                 // null = not read from settings yet
        private List<LibraryBook> _libraryBooks;       // the last complete list
        private string _libraryBooksFolder;            // the folder that list came from
        private CancellationTokenSource _libraryScanCts;
        private bool _libraryScanning;
        private int _libraryScanDone, _libraryScanTotal;
        private const string LibraryPageUrl = "https://localapp/library.html";

        private static bool IsLibraryTab(DocTab tab)
        {
            return tab != null && tab.Kind == DocKind.Library;
        }

        /// <summary>Pinned Library icon, Ctrl+L: toggle the Library surface.</summary>
        private void ToggleLibrary()
        {
            if (_librarySurfaceVisible) CloseLibrary(disposeWebView: false);
            else OpenLibrary();
        }

        /// <summary>Show the Library surface over the active document without adding a tab.</summary>
        private void OpenLibrary()
        {
            if (_tabOpInProgress) return;
            if (_librarySurfaceVisible)
            {
                ShowLibrarySurface();
                return;
            }
            EnsureAtLeastOneTab();
            _libraryReturnWasPdf = _pdfSurfaceVisible;
            _libraryReturnWasNative = _nativeSurfaceVisible && !_librarySurfaceVisible;
            _libraryReturnCols = _viewColumns;

            ShowLibrarySurface();
            PaintNativeChrome(NativeRole.Library);
            RefreshEditingAvailability();
            EnterLibraryChrome();
            RebuildTabStrip();
            // Emptied by Clear Stored Data while its page was kept loaded: read it again.
            if (_libraryPageReady && _libraryBooks == null && !_libraryScanning) StartLibraryScan();
        }

        /// <summary>
        /// Prepare to leave Library for a tab switch / new tab / file open: hide Library and
        /// restore the underlying surface flags so SyncActiveTabFromEditor sees the real tab.
        /// </summary>
        private void PrepareToLeaveLibraryForTabSwitch()
        {
            if (!_librarySurfaceVisible) return;
            HideLibrarySurface();
            _pdfSurfaceVisible = _libraryReturnWasPdf;
            _nativeSurfaceVisible = _libraryReturnWasNative;
            if (_libraryReturnCols == 2 && _viewColumns != 2)
            {
                try { ApplyColumnWindowGeometry(2); } catch { }
                _viewColumns = 2;
            }
        }

        /// <summary>Leave Library and return immediately to the underlying active document tab.</summary>
        private void CloseLibrary(bool disposeWebView)
        {
            if (!_librarySurfaceVisible) return;
            if (disposeWebView)
            {
                DiscardLibrarySurface();
                LeaveLibraryChrome();
            }
            else
            {
                HideLibrarySurface();
            }

            DocTab tab = (_activeTabIndex >= 0 && _activeTabIndex < _tabs.Count) ? _tabs[_activeTabIndex] : null;
            if (_libraryReturnWasPdf && tab != null && IsPdfTab(tab))
            {
                _pdfSurfaceVisible = true;
                _nativeSurfaceVisible = false;
                try
                {
                    if (_pdfWebView != null)
                    {
                        _pdfWebView.Visible = true;
                        _pdfWebView.BringToFront();
                        _pdfWebView.Focus();
                        if (_pdfWebView.CoreWebView2 != null)
                            _pdfWebView.CoreWebView2.ExecuteScriptAsync("window.__tzPdfShown=true;");
                    }
                }
                catch { }
                try { SetDocumentMenusEnabled(true, NativeRole.None); } catch { }
                try { SetZoomMenusEnabled(true, NativeRole.None); } catch { }
                UnlockSidebarButton();
                RefreshEditingAvailability();
                try { ApplyStatusLayout(DocType.Pdf); } catch { }
                UpdateSearchModeStatus();
            }
            else if (_libraryReturnWasNative && tab != null && IsNativeTab(tab))
            {
                ShowNativeSurface();
                PaintNativeChrome(tab.NativeRole);
                RefreshEditingAvailability();
            }
            else
            {
                ShowEditorSurface();
                RefreshEditingAvailability();
                if (tab != null) try { ApplyStatusLayout(StatusTypeOf(tab)); } catch { }
                if (_libraryReturnCols == 2 && _viewColumns != 2)
                {
                    try { ApplyColumnWindowGeometry(2); } catch { }
                    _viewColumns = 2;
                }
                try { if (_webView != null) _webView.Focus(); } catch { }
            }
            RebuildTabStrip();
        }

        /// <summary>Legacy tab path (kept so older callers compile; redirects to OpenLibrary).</summary>
        private void ApplyLibraryTab(DocTab tab)
        {
            OpenLibrary();
        }

        // ---- Surface ------------------------------------------------------------------

        private void ShowLibrarySurface()
        {
            HidePdfSurface();
            _librarySurfaceVisible = true;
            // Native as far as every guard is concerned: SendMsg keeps editor commands off
            // the hidden document, the Ctrl shortcuts that edit stand down.
            _nativeSurfaceVisible = true;
            UpdateSearchModeStatus();
            try
            {
                if (_webView != null) _webView.Visible = false;
                if (_nativeWebView != null) _nativeWebView.Visible = false;
            }
            catch { }
            if (_libraryWebView == null || _libraryWebView.CoreWebView2 == null)
            {
                EnsureLibrarySurfaceAsync();
                return;
            }
            try
            {
                _libraryWebView.Visible = true;
                _libraryWebView.BringToFront();
                _libraryWebView.Focus();
            }
            catch { }
            PushLibraryTheme();
            PushLibraryProgress();
        }

        private void HideLibrarySurface()
        {
            // Off screen first, so the theme given back below is allowed to paint.
            _librarySurfaceVisible = false;
            LeaveLibraryChrome();
            try { if (_libraryWebView != null) _libraryWebView.Visible = false; } catch { }
        }

        // ---- The window around the Library ---------------------------------------------
        //
        // The Library is not a document, so it borrows nothing from the one shown before
        // it (Ed, 2026-12-03: back from a 2-column book in Rosé Pine Dawn, the Library was
        // that theme, that window width, with Reader / 2 Col / Pages lit on locked controls).
        //  - The command row (Read Aloud, Mode, Columns, Scroll) is hidden: none applies.
        //  - The status bar keeps only what means something here: the counts and the theme.
        //  - The window takes its 1-column size.
        //  - The theme is the Library's own (settings.json libraryTheme), picked from the
        //    theme chip while the Library is on screen; it never touches a document's theme.
        // Everything is given back on the way out, and the next document applies its own.

        private const string LibraryDefaultTheme = "Gruvbox";
        private static readonly string[] LibraryHiddenChrome =
            { "commandRow", "statusIndicator", "lblStatus", "lblFilePath", "btnVoiceChip",
              "lblProgress", "lblWordCount", "lblLineCount", "lblCharCount", "lblReadingTime", "lblEncoding", "lblZoom" };
        private readonly Dictionary<string, Visibility> _libraryHiddenWas = new Dictionary<string, Visibility>();
        private string _libraryCounts = "";
        private string _libraryThemeName;   // null = not read from settings yet
        private object _libraryChapterTipWas;
        private string _libraryChapterTextWas;
        private System.Windows.Input.Cursor _libraryChapterCursorWas;
        private bool _libraryChapterSaved;

        private void ApplyLibraryCountsLabel()
        {
            if (_lblChapter == null) return;
            try
            {
                _lblChapter.Text = _libraryCounts ?? "";
                _lblChapter.Visibility = string.IsNullOrEmpty(_libraryCounts)
                    ? Visibility.Collapsed : Visibility.Visible;
            }
            catch { }
        }

        private void EnterLibraryChrome()
        {
            foreach (string n in LibraryHiddenChrome)
            {
                var el = FindElement(n) as UIElement;
                if (el == null) continue;
                if (!_libraryHiddenWas.ContainsKey(n)) _libraryHiddenWas[n] = el.Visibility;
                el.Visibility = Visibility.Collapsed;
            }
            try
            {
                if (_lblChapter != null)
                {
                    if (!_libraryChapterSaved)
                    {
                        _libraryChapterTipWas = _lblChapter.ToolTip;
                        _libraryChapterTextWas = _lblChapter.Text;
                        _libraryChapterCursorWas = _lblChapter.Cursor;
                        _libraryChapterSaved = true;
                    }
                    _lblChapter.ToolTip = null;
                    _lblChapter.Cursor = System.Windows.Input.Cursors.Arrow;
                    ApplyLibraryCountsLabel();
                }
            }
            catch { }
            Program.PerfMark("library chrome: cols=" + _viewColumns + " twoCol=" + _isTwoColumnMode
                + " state=" + WindowState + " width=" + Width);
            if (_viewColumns == 2)
            {
                try { ApplyColumnWindowGeometry(1); } catch { }
                _viewColumns = 1;
            }
            int t = LibraryThemeIndex();
            if (t >= 0)
            {
                ShowThemeAsChosen(t);
                ApplyThemeChrome(_themesList[t]);
            }
        }

        private void LeaveLibraryChrome()
        {
            if (_libraryHiddenWas.Count == 0) return;
            foreach (var kv in _libraryHiddenWas)
            {
                var el = FindElement(kv.Key) as UIElement;
                if (el != null) el.Visibility = kv.Value;
            }
            _libraryHiddenWas.Clear();
            try
            {
                if (_lblChapter != null)
                {
                    // Back as it was: the page sends the heading only when it changes.
                    _lblChapter.Text = _libraryChapterSaved ? _libraryChapterTextWas : "";
                    _lblChapter.Visibility = Visibility.Visible;
                    if (_libraryChapterSaved)
                    {
                        _lblChapter.ToolTip = _libraryChapterTipWas;
                        _lblChapter.Cursor = _libraryChapterCursorWas;
                        _libraryChapterSaved = false;
                    }
                }
            }
            catch { }
            UpdateSearchModeStatus();
            // Back to the document's theme; the document then applies its full view profile.
            if (_currentThemeIndex >= 0 && _currentThemeIndex < _themesList.Count)
            {
                ShowThemeAsChosen(_currentThemeIndex);
                ApplyThemeChrome(_themesList[_currentThemeIndex]);
            }
        }

        private bool LibraryOnScreen()
        {
            return _librarySurfaceVisible;
        }

        private int LibraryThemeIndex()
        {
            if (_libraryThemeName == null)
            {
                try { _libraryThemeName = LoadHostPrefs().LibraryTheme ?? ""; } catch { _libraryThemeName = ""; }
            }
            string name = _libraryThemeName;
            int at = _themesList.FindIndex(x => x != null && x.Name == name);
            if (at < 0) at = _themesList.FindIndex(x => x != null && x.Name == LibraryDefaultTheme);
            if (at < 0) at = _currentThemeIndex;
            return at;
        }

        /// <summary>The theme picker and menu tick show idx, without applying anything.</summary>
        private void ShowThemeAsChosen(int idx)
        {
            if (_cmbThemes != null && _cmbThemes.SelectedIndex != idx)
            {
                _themeComboSilent = true;
                try { _cmbThemes.SelectedIndex = idx; }
                finally { _themeComboSilent = false; }
            }
            if (_themeMenuItems != null)
                for (int i = 0; i < _themeMenuItems.Count; i++)
                    if (_themeMenuItems[i] != null) _themeMenuItems[i].IsChecked = (i == idx);
        }

        /// <summary>
        /// ApplyTheme's first step: a theme picked while the Library is on screen is the
        /// Library's. The document behind it, and its type's theme, are left alone.
        /// </summary>
        private bool _themePickByUser;   // set by the theme menu's own click

        private bool IsLibraryTheme(ThemeInfo t)
        {
            int i = LibraryThemeIndex();
            return i >= 0 && i < _themesList.Count && ReferenceEquals(_themesList[i], t);
        }

        private bool LibraryTakesThemePick(int idx)
        {
            // Only a pick from the theme menu: startup and the theme editor call ApplyTheme too.
            if (!_themePickByUser || !LibraryOnScreen()) return false;
            try
            {
                var prefs = LoadHostPrefs();
                prefs.LibraryTheme = _themesList[idx].Name;
                WriteHostPrefs(prefs);
            }
            catch (Exception ex) { LogFault("library theme", ex); }
            _libraryThemeName = _themesList[idx].Name;
            ShowThemeAsChosen(idx);
            ApplyThemeChrome(_themesList[idx]);
            PushLibraryTheme();
            return true;
        }

        /// <summary>The Library tab closed: give back its renderer and stop any scan.</summary>
        private void DiscardLibrarySurface()
        {
            _librarySurfaceVisible = false;
            _libraryPageReady = false;
            CancelLibraryScan();
            WebView2 wv = _libraryWebView;
            _libraryWebView = null;
            if (wv == null) return;
            try { wv.Visible = false; } catch { }
            try { if (_webViewPanel != null) _webViewPanel.Controls.Remove(wv); } catch { }
            try { wv.Dispose(); } catch { }
        }

        private async void EnsureLibrarySurfaceAsync()
        {
            if (_libraryCreating) return;
            if (_webViewPanel == null) return;
            _libraryCreating = true;
            try
            {
                Program.PerfMark("library surface: create");
                if (_libraryWebView == null)
                {
                    var created = new WebView2();
                    created.BackColor = _currentThemeBg;
                    try { created.DefaultBackgroundColor = _currentThemeBg; } catch { }
                    created.Dock = WinForms.DockStyle.Fill;
                    created.Visible = false;
                    _libraryWebView = created;
                    _webViewPanel.Controls.Add(created);
                }
                WebView2 wv = _libraryWebView;
                Task<CoreWebView2Environment> envTask = _envTask;
                if (envTask == null)
                    envTask = CoreWebView2Environment.CreateAsync(null, CacheDir(), BuildWebView2Options());
                var env = await envTask;
                if (wv != _libraryWebView) return;          // closed while waiting
                await wv.EnsureCoreWebView2Async(env);
                if (wv != _libraryWebView || wv.CoreWebView2 == null) return;

                var core = wv.CoreWebView2;
                core.Settings.AreDevToolsEnabled = Program.DebugLogEnabled;
                core.Settings.AreDefaultContextMenusEnabled = false;   // the page has its own
                try { core.Settings.AreBrowserAcceleratorKeysEnabled = false; } catch { }
                try { core.Settings.IsStatusBarEnabled = false; } catch { }
                try { core.Settings.IsZoomControlEnabled = false; } catch { }
                // Both hosts before the first navigation: a mapping added later never
                // reaches a page that is already running (TypoZen/CLAUDE.md).
                core.SetVirtualHostNameToFolderMapping("localapp", _appDir,
                    CoreWebView2HostResourceAccessKind.Allow);
                string covers = LibraryCatalog.CoverDir(CacheDir());
                try { Directory.CreateDirectory(covers); } catch { }
                core.SetVirtualHostNameToFolderMapping(LibraryCatalog.CoverHost, covers,
                    CoreWebView2HostResourceAccessKind.Allow);
                core.NavigationStarting += (s, e) =>
                {
                    try
                    {
                        string uri = e.Uri ?? "";
                        if (uri.StartsWith(LibraryPageUrl, StringComparison.OrdinalIgnoreCase)) return;
                        e.Cancel = true;
                    }
                    catch { }
                };
                core.NewWindowRequested += (s, e) => { try { e.Handled = true; } catch { } };
                core.DownloadStarting += (s, e) => { try { e.Cancel = true; e.Handled = true; } catch { } };
                core.WebMessageReceived += CoreWebView2_WebMessageReceived;
                core.Navigate(LibraryPageUrl);
            }
            catch (Exception ex)
            {
                LogFault("library surface", ex);
                return;
            }
            finally { _libraryCreating = false; }
            if (_librarySurfaceVisible && _libraryWebView != null && _libraryWebView.CoreWebView2 != null)
                ShowLibrarySurface();
        }

        private void PostLibrary(string msg)
        {
            try
            {
                if (_libraryWebView != null && _libraryWebView.CoreWebView2 != null && _libraryPageReady)
                    _libraryWebView.CoreWebView2.PostWebMessageAsString(msg);
            }
            catch { }
        }

        /// <summary>The Library's own theme to its page -- never whatever the window shows.</summary>
        private void PushLibraryTheme()
        {
            if (!_libraryPageReady) return;
            int i = LibraryThemeIndex();
            if (i < 0 || i >= _themesList.Count) return;
            var t = _themesList[i];
            if (t == null) return;
            var o = new Dictionary<string, object>
            {
                { "bg", t.Bg }, { "tx", t.Tx }, { "hi", t.Hi }, { "light", IsColorLight(t.Bg) }
            };
            PostLibrary("lib_theme:" + LibraryCatalog.ToJson(o));
        }

        private void PushLibraryState()
        {
            string folder = LibraryFolder();
            bool missing = false;
            try { missing = folder.Length > 0 && !Directory.Exists(folder); } catch { }
            var o = new Dictionary<string, object>
            {
                { "folder", folder },
                { "missing", missing },
                { "scanning", _libraryScanning },
                { "done", _libraryScanDone },
                { "total", _libraryScanTotal },
                { "fetching", _libraryScanning && _libraryFetching },
                { "privacy", SuppressDocumentTraces() }
            };
            PostLibrary("lib_state:" + LibraryCatalog.ToJson(o));
        }

        private void PushLibraryOpenTabs()
        {
            if (!_libraryPageReady) return;
            var paths = new List<string>();
            if (_tabs != null)
            {
                foreach (var t in _tabs)
                    if (t != null && !string.IsNullOrEmpty(t.FilePath))
                        paths.Add(t.FilePath);
            }
            PostLibrary("lib_open:" + LibraryCatalog.ToJson(paths));
        }

        // ---- Reading progress & recency for the Library --------------------------------
        // Exact percentages (0..100) captured whenever a book reports progress:<pct>, kept in
        // library_progress.txt ("<pct>\t<path>"). Combined with book_positions.txt's recency
        // order so Recently read and cover progress bars work even for earlier books.

        private Dictionary<string, int> _libraryProgress;

        private string LibraryProgressPath() { return Path.Combine(CacheDir(), "library_progress.txt"); }

        private void LoadLibraryProgress()
        {
            if (_libraryProgress != null) return;
            _libraryProgress = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            if (SuppressDocumentTraces()) return;
            try
            {
                string p = LibraryProgressPath();
                if (!File.Exists(p)) return;
                foreach (string line in File.ReadAllLines(p))
                {
                    int tab = line.IndexOf('\t');
                    if (tab <= 0) continue;
                    int pct;
                    if (!int.TryParse(line.Substring(0, tab), out pct)) continue;
                    string bookPath = line.Substring(tab + 1);
                    if (bookPath.Length == 0) continue;
                    if (pct < 0) pct = 0; else if (pct > 100) pct = 100;
                    _libraryProgress[bookPath] = pct;
                }
            }
            catch { }
        }

        private void RecordLibraryProgress(string fullPath, int pct)
        {
            if (string.IsNullOrEmpty(fullPath)) return;
            if (pct < 0) pct = 0; else if (pct > 100) pct = 100;
            LoadLibraryProgress();
            int prev;
            if (_libraryProgress.TryGetValue(fullPath, out prev) && prev == pct) return;
            _libraryProgress[fullPath] = pct;
            if (!SuppressDocumentTraces())
            {
                try
                {
                    var sb = new System.Text.StringBuilder();
                    foreach (var kv in _libraryProgress)
                        sb.AppendLine(kv.Value + "\t" + kv.Key);
                    WriteStateFileAtomic(LibraryProgressPath(), sb.ToString());
                }
                catch { }
            }
            if (_libraryPageReady) PushLibraryProgress();
        }

        private void OnLibraryPositionUpdated(string fullPath, int block)
        {
            if (_libraryPageReady) PushLibraryProgress();
        }

        private void PushLibraryProgress()
        {
            if (!_libraryPageReady) return;
            LoadBookPositions();
            LoadLibraryProgress();
            var map = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
            if (_bookPositions != null)
            {
                var ordered = _bookPositionsOrder.Newest(_bookPositions.Keys, MaxRememberedBooks);
                for (int i = 0; i < ordered.Count; i++)
                {
                    string k = ordered[i];
                    int blk;
                    if (!_bookPositions.TryGetValue(k, out blk)) continue;
                    int pct = -1;
                    if (_libraryProgress != null)
                    {
                        int savedPct;
                        if (_libraryProgress.TryGetValue(k, out savedPct)) pct = savedPct;
                    }
                    map[k.ToLowerInvariant()] = new Dictionary<string, object>
                    {
                        { "r", i },
                        { "p", pct },
                        { "s", blk > 0 ? 1 : 0 }
                    };
                }
            }
            if (_libraryProgress != null)
            {
                foreach (var kv in _libraryProgress)
                {
                    string lk = kv.Key.ToLowerInvariant();
                    if (map.ContainsKey(lk)) continue;
                    map[lk] = new Dictionary<string, object>
                    {
                        { "r", 99999 },
                        { "p", kv.Value },
                        { "s", kv.Value > 0 ? 1 : 0 }
                    };
                }
            }
            PostLibrary("lib_progress:" + LibraryCatalog.ToJson(map));
        }

        // ---- Messages -----------------------------------------------------------------

        /// <summary>What the Library page may send beyond its own lib_* messages.</summary>
        private static bool LibrarySurfaceMessageAllowed(string msg)
        {
            if (string.IsNullOrEmpty(msg)) return false;
            if (msg == "tab:close" || msg == "tab:next" || msg == "tab:prev") return true;
            if (msg == "shortcut:new" || msg == "shortcut:open" || msg == "shortcut:fullscreen" || msg == "shortcut:zen" || msg == "shortcut:library") return true;
            if (msg.StartsWith("menu_access:", StringComparison.Ordinal)) return true;
            if (msg.StartsWith("alt_cues:", StringComparison.Ordinal)) return true;
            return false;
        }

        /// <summary>True when msg was the Library's own and has been handled.</summary>
        private bool HandleLibraryMessage(string msg)
        {
            if (!msg.StartsWith("lib_", StringComparison.Ordinal)) return false;
            if (msg == "lib_ready")
            {
                _libraryPageReady = true;
                PushLibraryTheme();
                if (_libraryBooks == null) LoadLibraryCatalog();
                PushLibraryState();
                PushLibraryOpenTabs();
                PushLibraryProgress();
                string folder = LibraryFolder();
                if (_libraryBooks != null && string.Equals(_libraryBooksFolder, folder, StringComparison.OrdinalIgnoreCase))
                    PostLibrary("lib_books:" + LibraryCatalog.ToJson(_libraryBooks));
                else
                    PostLibrary("lib_books:[]");
                // Every time the page comes up: an unchanged library costs a walk of the
                // folder (63 ms for Ed's 952 files) and reads nothing.
                StartLibraryScan();
                return true;
            }
            if (msg.StartsWith("lib_play:", StringComparison.Ordinal))
            {
                string path = msg.Substring(9);
                // Deferred: opening makes blocking calls into the editor page, which cannot
                // run inside this WebView callback.
                Dispatcher.BeginInvoke(new Action(() => PlayLibraryBook(path)), DispatcherPriority.Normal);
                return true;
            }
            if (msg.StartsWith("lib_reveal:", StringComparison.Ordinal))
            {
                string path = msg.Substring(11);
                if (IsLibraryBookPath(path)) RevealInExplorer(path);
                return true;
            }
            if (msg == "lib_choose_folder")
            {
                Dispatcher.BeginInvoke(new Action(() => ChooseLibraryFolder()), DispatcherPriority.Normal);
                return true;
            }
            if (msg == "lib_fetch_covers")
            {
                Dispatcher.BeginInvoke(new Action(FetchLibraryCovers), DispatcherPriority.Normal);
                return true;
            }
            // "Stop" while fetching: the scan it starts cancels that and lists what was read.
            if (msg == "lib_rescan")
            {
                StartLibraryScan();
                return true;
            }
            if (msg.StartsWith("lib_counts:", StringComparison.Ordinal))
            {
                _libraryCounts = msg.Substring(11);
                if (LibraryOnScreen()) ApplyLibraryCountsLabel();
                return true;
            }
            return true;   // an unknown lib_ message goes nowhere else
        }

        /// <summary>Only paths the catalogue holds: the page names books, not arbitrary files.</summary>
        private bool IsLibraryBookPath(string path)
        {
            if (string.IsNullOrEmpty(path) || _libraryBooks == null) return false;
            foreach (var b in _libraryBooks)
                if (b != null && string.Equals(b.path, path, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        private void PlayLibraryBook(string path)
        {
            if (!IsLibraryBookPath(path)) return;
            if (!File.Exists(path))
            {
                ThemedPrompt.Show("This book is no longer in its folder:\n\n" + path,
                    "Library", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Information);
                StartLibraryScan();
                return;
            }
            // The same door as Open Recent: an open tab is switched to, anything else opens
            // at its remembered place.
            LoadFileFromPath(path);
        }

        private static void RevealInExplorer(string path)
        {
            try
            {
                if (!File.Exists(path)) return;
                Process.Start(new ProcessStartInfo
                {
                    FileName = "explorer.exe",
                    Arguments = "/select,\"" + path + "\"",
                    UseShellExecute = true
                });
            }
            catch { }
        }

        // ---- Folder and catalogue -----------------------------------------------------

        private string LibraryFolder()
        {
            if (_libraryFolder == null)
            {
                try { _libraryFolder = LoadHostPrefs().LibraryFolder ?? ""; }
                catch { _libraryFolder = ""; }
            }
            return _libraryFolder;
        }

        /// <summary>File > Settings > Library folder, and the Library's own Choose folder.</summary>
        /// <param name="openAfter">Show the Library, so the choice shows. Not from Settings, where
        /// it would take the reader away from their document.</param>
        private void ChooseLibraryFolder(bool openAfter = true)
        {
            string start = LibraryFolder();
            if (string.IsNullOrEmpty(start) || !Directory.Exists(start))
            {
                start = null;
                try
                {
                    string od = Environment.GetEnvironmentVariable("OneDrive");
                    if (!string.IsNullOrEmpty(od) && Directory.Exists(Path.Combine(od, "Books")))
                        start = Path.Combine(od, "Books");
                }
                catch { }
                if (start == null) start = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            }
            string picked = FolderPicker.Pick(DialogOwner(), "Choose your books folder", start, "Use This Folder");
            if (string.IsNullOrEmpty(picked)) return;
            try { picked = Path.GetFullPath(picked); } catch { }
            bool changed = !string.Equals(picked, LibraryFolder(), StringComparison.OrdinalIgnoreCase);
            _libraryFolder = picked;
            try
            {
                var prefs = LoadHostPrefs();
                prefs.LibraryFolder = picked;
                WriteHostPrefs(prefs);
            }
            catch (Exception ex) { LogFault("library folder", ex); }
            if (changed)
            {
                CancelLibraryScan();
                PostLibrary("lib_books:[]");
            }
            // Asked for from the search, with the Library closed: open it, so the choice shows.
            if (!_librarySurfaceVisible)
            {
                if (openAfter) OpenLibrary();
                if (!_libraryPageReady) return;     // lib_ready will scan
            }
            PushLibraryState();
            StartLibraryScan();
        }

        private void LoadLibraryCatalog()
        {
            // Privacy Mode: nothing that names a book is read back or written.
            if (SuppressDocumentTraces()) return;
            try
            {
                var f = LibraryCatalog.Load(CacheDir());
                if (f != null && f.books != null && f.books.Count > 0 && !string.IsNullOrEmpty(f.folder))
                {
                    _libraryBooks = f.books;
                    _libraryBooksFolder = f.folder;
                }
            }
            catch (Exception ex) { LogFault("library catalogue", ex); }
        }

        private void CancelLibraryScan()
        {
            var cts = _libraryScanCts;
            _libraryScanCts = null;
            _libraryScanning = false;
            _libraryFetching = false;
            if (cts != null) try { cts.Cancel(); } catch { }
        }

        /// <summary>
        /// Clear Stored Data > Library: the catalogue and the covers, on disk and in memory.
        /// The books folder stays chosen, and the books themselves are never touched. An open
        /// Library goes empty and stays so until it is refreshed or opened again.
        /// </summary>
        private void ClearLibraryData()
        {
            var scan = _libraryScanTask;
            CancelLibraryScan();
            // A scan part-way through a book writes its cover, so let it stop first. It posts
            // to the UI thread without waiting for it, so this cannot deadlock.
            if (scan != null) try { scan.Wait(2000); } catch { }
            try { File.Delete(LibraryCatalog.CatalogPath(CacheDir())); }
            catch (Exception ex) { LogFault("clear library", ex); }
            // Emptied but kept: the folder is mapped as a virtual host for the page.
            ExtensionInstaller.Purge(LibraryCatalog.CoverDir(CacheDir()), false);
            _libraryBooks = null;
            _libraryBooksFolder = null;
            if (_libraryPageReady)
            {
                PostLibrary("lib_books:[]");
                PushLibraryState();
            }
        }

        private Task _libraryScanTask;
        private bool _libraryFetching;
        /// <summary>A cancelled fetch must not write its list after a newer scan has read it.</summary>
        private readonly object _librarySaveLock = new object();

        /// <summary>
        /// The Library's "Get missing covers": online-only ePubs are never opened by a scan, so
        /// their covers, titles and authors are missing until each has been downloaded once
        /// (Ed, 2026-12-23). Says what it will download first. The list is saved as it goes, so
        /// stopping keeps what has been read.
        /// </summary>
        private void FetchLibraryCovers()
        {
            string folder = LibraryFolder();
            if (_libraryScanning || SuppressDocumentTraces() || _libraryBooks == null) return;
            int count = 0; long bytes = 0;
            foreach (var b in _libraryBooks) if (LibraryCatalog.NeverRead(b)) { count++; bytes += b.size; }
            if (count == 0) return;
            string what = count == 1 ? "1 ePub is online-only, so its cover, title and author have not been read."
                                     : count + " ePubs are online-only, so their covers, titles and authors have not been read.";
            if (ThemedPrompt.ShowChoices(what + "\n\nTypoZen will download " + HumanSize(bytes) + " from OneDrive, one book at a time, "
                    + "and free the space again after each one. You can keep using TypoZen meanwhile.",
                    "Get missing covers", "Get covers", null, "Cancel") != WinForms.DialogResult.Yes) return;
            if (_libraryScanning || SuppressDocumentTraces()) return;

            var cts = new CancellationTokenSource();
            _libraryScanCts = cts;
            _libraryScanning = true;
            _libraryFetching = true;
            _libraryScanDone = 0;
            _libraryScanTotal = count;
            PushLibraryState();
            string cache = CacheDir();
            _libraryScanTask = Task.Run(() =>
            {
                LibraryCatalogFile list = null;
                Exception err = null;
                bool finished = true;
                try
                {
                    lock (_librarySaveLock) list = LibraryCatalog.Load(cache);
                    if (!string.Equals(list.folder, folder, StringComparison.OrdinalIgnoreCase)) list = null;
                    else
                    {
                        // Not in Privacy Mode, should it be turned on meanwhile.
                        Action save = () => { lock (_librarySaveLock) if (!cts.IsCancellationRequested && !_privacyMode) LibraryCatalog.Save(cache, list); };
                        DateTime saved = DateTime.UtcNow;
                        finished = LibraryCatalog.FetchCovers(list.books, LibraryCatalog.CoverDir(cache), cts.Token, (book, done, total) =>
                        {
                            if (_privacyMode) { cts.Cancel(); return; }
                            if ((DateTime.UtcNow - saved).TotalSeconds > 1) { save(); saved = DateTime.UtcNow; }
                            string json = LibraryCatalog.ToJson(new List<LibraryBook> { book });
                            Dispatcher.BeginInvoke(new Action(() =>
                            {
                                if (cts != _libraryScanCts) return;
                                _libraryScanDone = done;
                                _libraryScanTotal = total;
                                PostLibrary("lib_add:" + json);
                                PushLibraryState();
                            }));
                        });
                        save();
                    }
                }
                catch (Exception ex) { err = ex; }
                string all = list != null ? LibraryCatalog.ToJson(list.books) : null;
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (err != null) LogFault("library covers", err);
                    if (cts != _libraryScanCts) return;          // stopped or replaced
                    CancelLibraryScan();
                    if (list != null)
                    {
                        _libraryBooks = list.books;
                        _libraryBooksFolder = folder;
                        PostLibrary("lib_books:" + all);
                    }
                    PushLibraryState();
                    if ((!finished || err != null) && LibraryOnScreen())
                        ThemedPrompt.Show("Some books could not be downloaded. Check that OneDrive is running and online, "
                            + "then try again. The covers already fetched are kept.",
                            "Get missing covers", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Information);
                }));
            });
        }

        private void StartLibraryScan()
        {
            string folder = LibraryFolder();
            if (string.IsNullOrEmpty(folder) || !Directory.Exists(folder))
            {
                PushLibraryState();
                return;
            }
            CancelLibraryScan();
            var cts = new CancellationTokenSource();
            _libraryScanCts = cts;
            bool priv = SuppressDocumentTraces();
            string cache = CacheDir();
            string coverDir = priv ? null : LibraryCatalog.CoverDir(cache);
            // The saved list is what is known, not the one in memory: that may have been made in
            // Privacy Mode, without covers, and the scan deletes covers its list does not name.
            List<LibraryBook> known = (priv && _libraryBooks != null
                && string.Equals(_libraryBooksFolder, folder, StringComparison.OrdinalIgnoreCase))
                ? new List<LibraryBook>(_libraryBooks) : null;
            _libraryScanning = true;
            _libraryScanDone = 0;
            _libraryScanTotal = 0;
            PushLibraryState();
            Program.PerfMark("library scan: begin");

            _libraryScanTask = Task.Run(() =>
            {
                List<LibraryBook> result = null;
                Exception err = null;
                try
                {
                    if (!priv)
                    {
                        LibraryCatalogFile saved;
                        lock (_librarySaveLock) saved = LibraryCatalog.Load(cache);
                        known = new List<LibraryBook>(saved.elsewhere);
                        known.AddRange(saved.books);
                    }
                    var elsewhere = new List<LibraryBook>();
                    result = LibraryCatalog.Scan(folder, known, coverDir, elsewhere, cts.Token, (batch, done, total) =>
                    {
                        string json = LibraryCatalog.ToJson(batch);   // on the scan thread
                        Dispatcher.BeginInvoke(new Action(() =>
                        {
                            if (cts != _libraryScanCts) return;
                            _libraryScanDone = done;
                            _libraryScanTotal = total;
                            PostLibrary("lib_add:" + json);
                            PushLibraryState();
                        }));
                    });
                    if (result != null && !priv && !cts.IsCancellationRequested)
                        LibraryCatalog.Save(cache, new LibraryCatalogFile { folder = folder, books = result, elsewhere = elsewhere });
                }
                catch (Exception ex) { err = ex; }
                string all = result != null ? LibraryCatalog.ToJson(result) : null;
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (err != null) LogFault("library scan", err);
                    if (cts != _libraryScanCts) return;          // cancelled or replaced
                    _libraryScanCts = null;
                    _libraryScanning = false;
                    if (result != null)
                    {
                        _libraryBooks = result;
                        _libraryBooksFolder = folder;
                        PostLibrary("lib_books:" + all);
                    }
                    PushLibraryState();
                    Program.PerfMark("library scan: done");
                }));
            });
        }
    }
}
