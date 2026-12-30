using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// What TypoZen remembers of how it is set up. To add a setting, add a public field to one
    /// of the three classes: reading, writing and the default come with it (SettingsFile).
    ///
    /// - TypePrefs: how one kind of document looks. In settings.json once for each kind.
    /// - HostPrefs: the rest of settings.json. Changed only through ChangePrefs.
    /// - WindowPrefs: the window and the Settings page's switches, in window_state.json. `_prefs`
    ///   is the live copy; SaveWindowState writes it.
    /// </summary>
    public partial class TypoZenWindow
    {
        private sealed class TypePrefs
        {
            public int ThemeIndex;
            public string ThemeName = "";
            public string Margin = "narrow";    // or "regular", "wide"
            public int LineSpacing = 1;         // steps 0-3, as LineSpacingPresets
            public int ParaSpacing = 1;         // steps 0-3, as ParaSpacingPresets
            public bool Justified;
            public int FontSize = 2;            // 0=XS, 1=S, 2=Normal, 3=L, 4=XL
            public bool WordWrap = true;
            public int Columns;                 // books only; 0 = not chosen

            /// <summary>A stale or damaged file must not name a step that does not exist.</summary>
            public void Clean()
            {
                if (Margin != "regular" && Margin != "wide") Margin = "narrow";
                LineSpacing = Math.Max(0, Math.Min(3, LineSpacing));
                ParaSpacing = Math.Max(0, Math.Min(3, ParaSpacing));
                FontSize = Math.Max(0, Math.Min(4, FontSize));
            }
        }

        /// <summary>settings.json. Never holds document text: the tab session owns that.</summary>
        private sealed class HostPrefs
        {
            private TypePrefs _documents, _code, _epub, _pdf;

            public string Mode = "wysiwyg";
            // A new install starts with the sidebar closed (2026-12-06): it opened on a blank
            // Untitled page as a third of the window saying "No headings yet". Readers and
            // word processors (Word's Navigation pane, Kindle, Edge, Apple Books) open theirs
            // on request too.
            public bool SidebarCollapsed = true;
            public bool FocusMode = false;       // set through TakeFromPage
            public bool TypewriterMode = false;
            public string LastFilePath = "";
            public string LastOpenDirectory = "";
            /// <summary>Global Search-tab recent queries (most recent first).</summary>
            public List<string> SearchHistory = new List<string>();
            /// <summary>Last text left in the Search box (restored on Alt+S).</summary>
            public string LastSearchQuery = "";
            public bool FindMatchCase;
            public bool FindWholeWord;
            public string SidebarTab = "outline";   // or "search", "marks"
            public string TtsVoiceId = "";
            public double TtsSpeed = 1.0;
            public bool EnableOnlineVoices;
            /// <summary>File &gt; Read Aloud &gt; Stop at end of chapter.</summary>
            public bool StopAtChapter;
            /// <summary>Settings &gt; Fast Start (TypoZen_FastStart.cs).</summary>
            public bool FastStart = true;
            /// <summary>The folder the Library shows ("" = not chosen yet).</summary>
            public string LibraryFolder = "";
            /// <summary>The Library's own theme, by name ("" = the default, Gruvbox).</summary>
            public string LibraryTheme = "";

            /// <summary>What the page keeps and tells the app (save_prefs:). The app owns everything else.</summary>
            private static readonly string[] FromPage = { "mode", "sidebarCollapsed", "focusMode", "typewriterMode",
                "searchHistory", "lastSearchQuery", "findMatchCase", "findWholeWord", "sidebarTab" };

            public HostPrefs(string json = null)
            {
                ResetLook();
                var values = SettingsFile.Values(json);
                SettingsFile.Read(this, values);
                EachType((suffix, look) => { SettingsFile.Read(look, values, suffix); look.Clean(); });
                Clean();
            }

            /// <summary>Every kind of document's look, as on a new install.</summary>
            public void ResetLook()
            {
                _documents = new TypePrefs { ThemeName = "Gruvbox" };
                _code = new TypePrefs { ThemeName = "Tokyo Night", LineSpacing = 0, ParaSpacing = 0, FontSize = 1, WordWrap = false };
                // Justified, as printed books are (Ed, 2026-12-24); only a file with no saved choice.
                _epub = new TypePrefs { ThemeName = "Rosé Pine Dawn", LineSpacing = 2, Margin = "regular", Justified = true, FontSize = 3, Columns = 2 };
                _pdf = new TypePrefs { ThemeName = "Catppuccin Latte" };
                LibraryTheme = "";
            }

            public TypePrefs For(DocType type)
            {
                return type == DocType.Code ? _code : type == DocType.EPub ? _epub : type == DocType.Pdf ? _pdf : _documents;
            }

            private void EachType(Action<string, TypePrefs> act)
            {
                act("", _documents); act("_code", _code); act("_epub", _epub); act("_pdf", _pdf);
            }

            public void TakeFromPage(string json)
            {
                string was = Mode;
                SettingsFile.Read(this, SettingsFile.Values(json), "", FromPage);
                if (Mode != "source" && Mode != "wysiwyg") Mode = was;
                Clean();
            }

            /// <summary>Nothing that names a document (Privacy Mode, Clear Stored Data).</summary>
            public void ForgetFiles() { LastFilePath = LastOpenDirectory = ""; }
            public void ForgetSearches() { LastSearchQuery = ""; SearchHistory = new List<string>(); }

            private void Clean()
            {
                if (SidebarTab != "search" && SidebarTab != "marks") SidebarTab = "outline";
            }

            public string ToJson()
            {
                var sb = new StringBuilder();
                EachType((suffix, look) => SettingsFile.Write(sb, look, suffix));
                SettingsFile.Write(sb, this);
                return "{" + sb + "}";
            }
        }

        private sealed class WindowPrefs
        {
            public string State = "Normal";
            public double Width, Height, Left, Top;
            public bool IsTwoCol;
            public double W1, H1, L1, T1, W2, H2, L2, T2;   // the window's place in each layout
            public bool IsCode;
            public double CodeW, CodeH;                     // its size for code files, in any layout
            public double Zoom = 1.0;
            public string Chrome = "always";                // "auto": hidden until the pointer nears the top
            public string StatusBar = "on";                 // "on", "auto", "off"
            public string Scrubber = "on";                  // "on", "auto", "off"
            /// <summary>
            /// Whether the left screen edge reveals the sidebar while it is closed. Off: the
            /// reveal fires on any pointer travel into the leftmost strip, which for someone who
            /// closed the sidebar on purpose reads as the panel opening by itself.
            /// </summary>
            public bool SidebarAutoHide;
            public bool Autosave;
            public bool PrivacyMode;
            public int FontType;                            // which of FontOverrides
            public string FontFamily = "";
            // Off costs nothing silently: closing asks about every unsaved tab, so work is
            // offered back rather than kept in the cache behind the reader's back.
            public bool SessionBodies;
            public bool RecentFiles = true;
            /// <summary>The dictionary to look words up in, by folder ("" = the built-in one). Read by the thread that loads it.</summary>
            public volatile string Dictionary = "";
            /// <summary>
            /// Settings > PDF pages in theme colours. Off: PDF.js's theme colouring redraws
            /// everything on the page in the theme's paper and ink, pictures included -- an orange
            /// and navy figure came out beige and cream -- so a designed PDF is shown as its author
            /// made it unless the reader asks. A text PDF reads better with it on.
            /// </summary>
            public bool PdfThemeColours;
            public bool PdfOcr = true;
            /// <summary>
            /// Settings > Word documents in print layout. On (Ed, 2026-12-03): a Word document
            /// shows its own pages the way Word lays it out (js/modules/11-print-layout.js). Off,
            /// the Reader shows it as a book, in the reader's own type and theme.
            /// </summary>
            public bool WordPrintLayout = true;

            public WindowPrefs(string json)
            {
                SettingsFile.Read(this, SettingsFile.Values(json));
                if (FontType < 0 || FontType >= FontOverrides.Length) FontType = 0;
                Zoom = ClampZoom(Zoom);
                StatusBar = NormalizeBarMode(StatusBar, "on");
                Scrubber = NormalizeBarMode(Scrubber, "on");
            }

            internal static string NormalizeBarMode(string value, string fallback = "on")
            {
                if (string.Equals(value, "auto", StringComparison.OrdinalIgnoreCase)) return "auto";
                if (string.Equals(value, "on", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(value, "true", StringComparison.OrdinalIgnoreCase)) return "on";
                if (string.Equals(value, "off", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(value, "false", StringComparison.OrdinalIgnoreCase)) return "off";
                return fallback;
            }

            // Not a field, so not saved: Chrome is.
            public bool ChromeAutoHide
            {
                get { return Chrome == "auto" || Chrome == "typing"; }
                set { Chrome = value ? "auto" : "always"; }
            }

            public Rect? ColumnRect(bool two, bool code)
            {
                if (code) return CodeW > 0 && CodeH > 0 ? new Rect(0, 0, CodeW, CodeH) : (Rect?)null;
                if (two) return W2 > 0 && H2 > 0 ? new Rect(L2, T2, W2, H2) : (Rect?)null;
                return W1 > 0 && H1 > 0 ? new Rect(L1, T1, W1, H1) : (Rect?)null;
            }

            public void SetColumnRect(bool two, bool code, Rect r)
            {
                if (code) { CodeW = r.Width; CodeH = r.Height; }
                else if (two) { L2 = r.Left; T2 = r.Top; W2 = r.Width; H2 = r.Height; }
                else { L1 = r.Left; T1 = r.Top; W1 = r.Width; H1 = r.Height; }
            }
        }

        // ---- The files ------------------------------------------------------------------

        /// <summary>Loaded first of all in the constructor, so everything after can read it.</summary>
        private WindowPrefs _prefs;

        /// <summary>
        /// A file of TypoZen's own, or null. A virus scan or a backup can hold one for a moment, so it is tried for a moment.
        /// One that still could not be read is not written over (WriteKept): read as empty, the next change to a setting or a
        /// mark wrote every other one away.
        /// </summary>
        internal static string ReadIfThere(string path)
        {
            for (int tries = 1; ; tries++)
            {
                try
                {
                    string text = File.Exists(path) ? File.ReadAllText(path, Encoding.UTF8) : null;
                    lock (_unread) _unread.Remove(path);
                    return text;
                }
                catch (Exception fault)
                {
                    if (tries < 5) { System.Threading.Thread.Sleep(40); continue; }
                    Fault.Report(fault);
                    lock (_unread) _unread.Add(path);
                    return null;
                }
            }
        }

        private static readonly HashSet<string> _unread = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        /// <summary>It is there and could not be read: what is in memory is not all of it.</summary>
        internal static bool CouldNotRead(string path) { lock (_unread) return _unread.Contains(path); }

        /// <summary>The one way a list or setting of TypoZen's own is written. Read it with ReadIfThere.</summary>
        internal static void WriteKept(string path, string text, Encoding encoding = null) { if (!CouldNotRead(path)) SafeFile.Write(path, text, encoding); }

        internal static string[] LinesIfThere(string path)
        {
            return (ReadIfThere(path) ?? "").Split(new[] { "\r\n", "\n" }, StringSplitOptions.RemoveEmptyEntries);
        }

        private HostPrefs _cachedHostPrefs;
        private string _cachedPrefsPath;
        private long _cachedPrefsTicks = long.MinValue;

        private HostPrefs LoadHostPrefs()
        {
            string path = PrefsPath();
            long ticks = File.Exists(path) ? File.GetLastWriteTimeUtc(path).Ticks : 0;
            if (_cachedHostPrefs != null && ticks == _cachedPrefsTicks
                && string.Equals(_cachedPrefsPath, path, StringComparison.OrdinalIgnoreCase))
                return _cachedHostPrefs;
            var p = new HostPrefs(ReadIfThere(path));
            _cachedHostPrefs = p;
            _cachedPrefsPath = path;
            _cachedPrefsTicks = ticks;
            return p;
        }

        /// <summary>The only way settings.json is written: read it, change it, write it whole.</summary>
        private void ChangePrefs(Action<HostPrefs> change)
        {
            try
            {
                string path = PrefsPath();
                var p = new HostPrefs(ReadIfThere(path));
                change(p);
                WriteKept(path, p.ToJson());
                _cachedHostPrefs = p;
                _cachedPrefsPath = path;
                _cachedPrefsTicks = File.Exists(path) ? File.GetLastWriteTimeUtc(path).Ticks : 0;
            }
            catch (Exception ex) { _cachedHostPrefs = null; LogFault("settings", ex); }
        }

        /// <summary>The page's own settings (save_prefs:), or null: just the file on screen.</summary>
        private void TakePagePrefs(string json)
        {
            ChangePrefs(p =>
            {
                if (json != null) p.TakeFromPage(json);
                if (!string.IsNullOrEmpty(_currentFilePath)) p.LastFilePath = _currentFilePath;
                // Last, so nothing merged above can bring one back.
                if (SuppressDocumentTraces()) { p.ForgetFiles(); p.ForgetSearches(); }
            });
        }

        private void SaveWindowState()
        {
            SavePdfZooms();
            try
            {
                // Full screen is not a size to come back to. The rest is kept: Privacy Mode turned on there was off the next time.
                if (WindowStyle != WindowStyle.None)
                {
                    // Fold the live size into the slot for the column count currently showing,
                    // so quitting saves it as well as switching layouts does.
                    CaptureColumnRect();
                    bool max = WindowState == WindowState.Maximized;
                    _prefs.State = max ? "Maximized" : "Normal";
                    _prefs.Width = max ? RestoreBounds.Width : Width;
                    _prefs.Height = max ? RestoreBounds.Height : Height;
                    _prefs.Left = max ? RestoreBounds.Left : Left;
                    _prefs.Top = max ? RestoreBounds.Top : Top;
                }

                var sb = new StringBuilder();
                SettingsFile.Write(sb, _prefs);
                WriteKept(WindowStatePath(), "{" + sb + "}");
            }
            catch (Exception ex) { LogFault("window state", ex); }
        }

        /// <summary>The window's saved size and place; a new install's when there is none that fits the screen.</summary>
        private void RestoreWindowState()
        {
            if (_prefs.Width >= 300 && _prefs.Height >= 200)
            {
                Width = _prefs.Width;
                Height = _prefs.Height;
                double left = SystemParameters.VirtualScreenLeft - 100, top = SystemParameters.VirtualScreenTop - 100;
                if (_prefs.Left >= left && _prefs.Left < left + SystemParameters.VirtualScreenWidth
                    && _prefs.Top >= top && _prefs.Top < top + SystemParameters.VirtualScreenHeight)
                {
                    WindowStartupLocation = WindowStartupLocation.Manual;
                    Left = _prefs.Left;
                    Top = _prefs.Top;
                }
                // Saved on a larger screen: made to fit the one it is on now.
                bool placed = WindowStartupLocation == WindowStartupLocation.Manual;
                Rect wa = WorkAreaAt(placed ? new Rect(Left, Top, Width, Height) : SystemParameters.WorkArea);
                Width = Math.Min(Width, wa.Width);
                Height = Math.Min(Height, wa.Height);
                if (placed)
                {
                    Left = Math.Max(wa.Left, Math.Min(Left, wa.Right - Width));
                    Top = Math.Max(wa.Top, Math.Min(Top, wa.Bottom - Height));
                }
            }
            else ApplyDefaultWindowBounds();
            if (_prefs.State == "Maximized") WindowState = WindowState.Maximized;
        }

        /// <summary>How far a window put against the edge of the screen by Windows reaches past it.</summary>
        private const double SnapEdge = 8;

        /// <summary>The work area of the screen a window there is on, that edge with it. Before the window has a handle.</summary>
        private static Rect WorkAreaAt(Rect r)
        {
            double k = WinForms.Screen.PrimaryScreen.Bounds.Width / SystemParameters.PrimaryScreenWidth;
            var a = WinForms.Screen.FromRectangle(new System.Drawing.Rectangle((int)(r.X * k), (int)(r.Y * k), (int)(r.Width * k), (int)(r.Height * k))).WorkingArea;
            var area = new Rect(a.X / k, a.Y / k, a.Width / k, a.Height / k);
            area.Inflate(SnapEdge, SnapEdge);
            return area;
        }

        private DispatcherTimer _windowStateSaveTimer;

        /// <summary>
        /// Zoom arrives one notch per wheel tick and used to run the whole write-flush-replace
        /// sequence on the UI thread for each, ~3.7 ms. Coalesce them; closing saves anyway.
        /// </summary>
        private void SaveWindowStateDebounced()
        {
            if (_windowStateSaveTimer == null)
            {
                _windowStateSaveTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(400) };
                _windowStateSaveTimer.Tick += (s, e) => { _windowStateSaveTimer.Stop(); SaveWindowState(); };
            }
            _windowStateSaveTimer.Stop();
            _windowStateSaveTimer.Start();
        }

        // ---- The look of the document on screen --------------------------------------------

        /// <summary>The look on screen, and the kind of document it belongs to.</summary>
        private TypePrefs _look = new TypePrefs();
        private DocType _lookType = DocType.Documents;

        /// <summary>
        /// One change to the look on screen (Text Size, Line Spacing, Margins, Justified, Word
        /// Wrap): shown, and saved for this kind of document. Only what `change` sets is saved.
        /// </summary>
        private void ChangeLook(Action<TypePrefs> change)
        {
            change(_look);
            _look.Clean();
            SendLook(_currentThemeIndex);
            ChangePrefs(p => { change(p.For(_lookType)); p.For(_lookType).Clean(); });
        }

        /// <summary>
        /// Put a document type's saved look on the page: theme, margins, justification, line
        /// and paragraph spacing, text size -- as ONE message, applied by the page in one step.
        /// </summary>
        /// <param name="contentFollows">
        /// A new document is about to be loaded. The page then holds the look and applies it
        /// in the same step that lays the new document out, so the first paint is already the
        /// final one and the document is laid out once. Without it the page applies at once,
        /// re-anchoring the reader a single time.
        /// </param>
        /// <param name="columns">For a book: its column layout, applied with the look (0 = leave).</param>
        /// <remarks>
        /// This used to send six separate commands after the document was already on screen
        /// (a book only got them at load_done). Each re-broke every line and ran its own
        /// seek-back chain, so switching to a book showed it first in the previous tab's
        /// theme and font, then changed font, margins, spacing, background and size one at a
        /// time: 4.6 s and six visible states, the book paginated about five times (measured
        /// 2026-09-30). Word wrap is not in it: RefreshWordWrapMenuAvailability sends that,
        /// because Pages and Reader force it on.
        /// </remarks>
        private Dictionary<string, object> PrepareLookForTab(DocType dt, int columns = 0, double widen = 0, double heighten = 0)
        {
            // Every document type comes through here on the way to the screen -- books, PDFs
            // and native tabs open by their own routes, and ApplyTabView alone missed them, so
            // a PDF kept the book's status layout, which has no page count (Ed, 2026-10-01).
            try { ApplyStatusLayout(dt); } catch (Exception fault) { Fault.Report(fault); }
            _lookType = dt;
            _look = LoadHostPrefs().For(dt);

            // The page's colours arrive with the rest. The window chrome follows when the page
            // reports it has applied them (view_profile_applied), so the two change together.
            int theme = ThemeIndexOf(_look);
            if (theme >= 0) { _currentThemeIndex = theme; ShowThemeAsChosen(theme); }
            SetMenuChecked("mJustify", _look.Justified);
            SetMenuChecked("mWordWrap", _look.WordWrap);
            return BuildLookObject(theme, false, columns, widen, heighten);
        }

        private void ApplyViewSettingsForType(DocType dt, bool contentFollows = false, int columns = 0,
                                              double widen = 0, double heighten = 0)
        {
            var look = PrepareLookForTab(dt, columns, widen, heighten);
            look["load"] = contentFollows ? 1 : 0;
            SendMsg("cmd:view_profile:" + Json.Text(look));
            int theme = (int)look["theme"];
            if (!contentFollows && theme >= 0 && !ReferenceEquals(_themesList[theme], ThemeWorn()))
                ApplyThemeChrome(_themesList[theme]);
        }

        private Dictionary<string, object> BuildLookObject(int theme, bool contentFollows = false, int columns = 0,
                                                           double widen = 0, double heighten = 0)
        {
            return new Dictionary<string, object>
            {
                { "theme", theme },
                { "margin", _look.Margin },
                { "justify", _look.Justified ? 1 : 0 },
                { "lh", LineSpacingPresets[_look.LineSpacing] },
                { "para", ParaSpacingPresets[_look.ParaSpacing] },
                { "code", _lookType == DocType.Code ? 1 : 0 },
                { "fs", _look.FontSize },
                { "cols", columns == 1 || columns == 2 ? columns : 0 },
                { "dw", widen },
                { "dh", heighten },
                { "dpi", WpfDpiScale() },
                { "load", contentFollows ? 1 : 0 }
            };
        }

        private void SendLook(int theme, bool contentFollows = false, int columns = 0, double widen = 0, double heighten = 0)
        {
            SendMsg("cmd:view_profile:" + Json.Text(BuildLookObject(theme, contentFollows, columns, widen, heighten)));
            SetMenuChecked("mJustify", _look.Justified);
            SetMenuChecked("mWordWrap", _look.WordWrap);
        }

        /// <summary>A document type's theme in the list now: by name, as places shift; -1 if none.</summary>
        private int ThemeIndexOf(TypePrefs tp)
        {
            int at = string.IsNullOrEmpty(tp.ThemeName) ? -1 : _themesList.FindIndex(x => x.Name == tp.ThemeName);
            return at >= 0 ? at : tp.ThemeIndex >= 0 && tp.ThemeIndex < _themesList.Count ? tp.ThemeIndex : -1;
        }

        /// <summary>Keep the theme just chosen, for the kind of document on screen.</summary>
        private void SaveThemeChoice()
        {
            ChangePrefs(p =>
            {
                p.For(_lookType).ThemeIndex = _currentThemeIndex;
                p.For(_lookType).ThemeName = _themesList[_currentThemeIndex].Name;
            });
        }
    }
}
