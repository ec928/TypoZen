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
    /// The entry point is interim (Ed, 2026-12-03): File > Library and Ctrl+L call
    /// OpenLibrary and nothing else, so moving it touches nothing here.
    /// </summary>
    public partial class TypoZenWindow
    {
        private WebView2 _libraryWebView;
        private bool _librarySurfaceVisible;
        private bool _libraryCreating;
        private bool _libraryPageReady;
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

        /// <summary>File > Library, Ctrl+L: show the Library tab, opening it at the left end if needed.</summary>
        private void OpenLibrary()
        {
            if (_tabOpInProgress) return;
            int existing = _tabs.FindIndex(IsLibraryTab);
            if (existing >= 0)
            {
                if (existing != _activeTabIndex) SwitchToTab(existing);
                else ShowLibrarySurface();
                return;
            }
            EnsureAtLeastOneTab();
            if (!SyncActiveTabFromEditor(allowStaleIfClean: true, timeoutMs: 3000))
            {
                NotifyEditorSyncFailedForTabOp();
                return;
            }
            SnapshotActiveTabView();
            _tabOpInProgress = true;
            try
            {
                // An empty Untitled left from launch would sit beside the Library doing
                // nothing; the Library takes its place, as an opened file does.
                if (_activeTabIndex >= 0 && _activeTabIndex < _tabs.Count
                    && IsReusableEmptyUntitled(_tabs[_activeTabIndex]))
                    _tabs.RemoveAt(_activeTabIndex);
                var tab = new DocTab
                {
                    Id = _nextTabId++,
                    FilePath = null,
                    Content = "",
                    IsDirty = false,
                    Kind = DocKind.Library,
                    NativeRole = NativeRole.Library
                };
                _tabs.Insert(0, tab);
                _activeTabIndex = 0;
                ApplyTabToEditor(tab);
            }
            finally { _tabOpInProgress = false; }
        }

        /// <summary>ApplyTabToEditor's branch for the Library tab.</summary>
        private void ApplyLibraryTab(DocTab tab)
        {
            tab.NativeRole = NativeRole.Library;
            tab.Content = "";
            tab.IsDirty = false;
            _currentFilePath = null;
            _isDirty = false;
            InvalidateEnginePageLoad();
            ShowLibrarySurface();
            PaintNativeChrome(NativeRole.Library);
            RefreshEditingAvailability();
            RebuildTabStrip();
            UpdateStatusDisplay();
            EnterLibraryChrome();
            if (!_restoringTabs)
            {
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    try { PersistTabSession(); } catch { }
                }), DispatcherPriority.Background);
            }
        }

        // ---- Surface ------------------------------------------------------------------

        private void ShowLibrarySurface()
        {
            LeavePdfSurface();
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
            { "commandRow", "statusIndicator", "lblStatus", "lblFilePath", "btnVoiceChip", "lblZoom" };
        private readonly Dictionary<string, Visibility> _libraryHiddenWas = new Dictionary<string, Visibility>();
        private string _libraryCounts = "";
        private string _libraryThemeName;   // null = not read from settings yet

        private void EnterLibraryChrome()
        {
            foreach (string n in LibraryHiddenChrome)
            {
                var el = FindElement(n) as UIElement;
                if (el == null) continue;
                if (!_libraryHiddenWas.ContainsKey(n)) _libraryHiddenWas[n] = el.Visibility;
                el.Visibility = Visibility.Collapsed;
            }
            try { if (_lblChapter != null) _lblChapter.Text = _libraryCounts; } catch { }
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
            try { if (_lblChapter != null) _lblChapter.Text = ""; } catch { }
            // Back to the document's theme; the document then applies its full view profile.
            if (_currentThemeIndex >= 0 && _currentThemeIndex < _themesList.Count)
            {
                ShowThemeAsChosen(_currentThemeIndex);
                ApplyThemeChrome(_themesList[_currentThemeIndex]);
            }
        }

        private bool LibraryOnScreen()
        {
            return _librarySurfaceVisible && _activeTabIndex >= 0 && _activeTabIndex < _tabs.Count
                && IsLibraryTab(_tabs[_activeTabIndex]);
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
                { "privacy", SuppressDocumentTraces() }
            };
            PostLibrary("lib_state:" + LibraryCatalog.ToJson(o));
        }

        // ---- Messages -----------------------------------------------------------------

        /// <summary>What the Library page may send beyond its own lib_* messages.</summary>
        private static bool LibrarySurfaceMessageAllowed(string msg)
        {
            if (string.IsNullOrEmpty(msg)) return false;
            if (msg == "tab:close" || msg == "tab:next" || msg == "tab:prev") return true;
            if (msg == "shortcut:new" || msg == "shortcut:open" || msg == "shortcut:fullscreen") return true;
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
                Dispatcher.BeginInvoke(new Action(ChooseLibraryFolder), DispatcherPriority.Normal);
                return true;
            }
            if (msg == "lib_rescan")
            {
                StartLibraryScan();
                return true;
            }
            if (msg.StartsWith("lib_counts:", StringComparison.Ordinal))
            {
                _libraryCounts = msg.Substring(11);
                if (LibraryOnScreen()) try { if (_lblChapter != null) _lblChapter.Text = _libraryCounts; } catch { }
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

        /// <summary>Tools > Library Folder..., and the Library's own Choose folder.</summary>
        private void ChooseLibraryFolder()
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
            string picked = FolderPicker.Pick(this, "Choose your books folder", start, "Use This Folder");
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
            // From Tools, with the Library closed: open it, so the choice shows.
            if (_tabs.FindIndex(IsLibraryTab) < 0 || !_librarySurfaceVisible)
            {
                OpenLibrary();
                if (!_libraryPageReady) return;     // lib_ready will scan
            }
            PushLibraryState();
            StartLibraryScan();
        }

        private void LoadLibraryCatalog()
        {
            // Privacy Mode: nothing that names a book is read back or written (slice 4 will
            // settle the details with Clear Stored Data).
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
            if (cts != null) try { cts.Cancel(); } catch { }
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
            List<LibraryBook> known = (_libraryBooks != null
                && string.Equals(_libraryBooksFolder, folder, StringComparison.OrdinalIgnoreCase))
                ? new List<LibraryBook>(_libraryBooks) : null;
            _libraryScanning = true;
            _libraryScanDone = 0;
            _libraryScanTotal = 0;
            PushLibraryState();
            Program.PerfMark("library scan: begin");

            Task.Run(() =>
            {
                List<LibraryBook> result = null;
                Exception err = null;
                try
                {
                    result = LibraryCatalog.Scan(folder, known, coverDir, cts.Token, (batch, done, total) =>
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
                    if (result != null && !priv)
                        LibraryCatalog.Save(cache, new LibraryCatalogFile { folder = folder, books = result });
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
