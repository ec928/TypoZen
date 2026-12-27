using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace TypoZen
{
    /// <summary>
    /// The themes: the file they come from, the menu they are chosen in, and making and deleting
    /// one's own. Wearing a theme is ApplyTheme and ApplyThemeChrome (TypoZen_App.cs); keeping
    /// the choice for each kind of document is SaveThemeChoice (TypoZen_Prefs.cs).
    ///
    /// Themes are shipped read-only and saved per user, so those are two files. Save as New wrote
    /// over the copy beside the executable, which a protected or packaged install cannot, and the
    /// next update destroyed. The user's copy is read when there is one, and the first save makes it.
    /// </summary>
    public partial class TypoZenWindow
    {
        private const string ThemesFile = "TypoZen_Themes.json";

        /// <summary>
        /// The themes as the app should see them. A user's copy holds the built-in ones as they
        /// were when it was first saved, so the highlighter colour (Hi2), added later, would never
        /// reach it: a missing one is filled in from the shipped theme of the same name. In memory
        /// only; the user's file is not rewritten.
        /// </summary>
        private List<ThemeInfo> ReadThemes()
        {
            var shipped = ParseThemes(ReadIfThere(Path.Combine(_appDir, ThemesFile)));
            var mine = ParseThemes(ReadIfThere(Path.Combine(CacheDir(), ThemesFile)));
            if (mine.Count == 0) return shipped;
            foreach (var t in mine)
            {
                if (!string.IsNullOrEmpty(t.Hi2)) continue;
                var s = shipped.Find(x => string.Equals(x.Name, t.Name, StringComparison.OrdinalIgnoreCase));
                if (s != null) t.Hi2 = s.Hi2;
            }
            return mine;
        }

        private static List<ThemeInfo> ParseThemes(string json)
        {
            var list = new List<ThemeInfo>();
            foreach (Match m in Regex.Matches(json ?? "", @"\{[^{}]+\}"))
            {
                var v = SettingsFile.Values(m.Value);
                Func<string, string> text = name => { string raw; return v.TryGetValue(name, out raw) ? SettingsFile.Bare(raw) : null; };
                var t = new ThemeInfo
                {
                    Name = text("Name"), FN = text("FN") ?? "'Segoe UI', sans-serif",
                    Bg = text("Bg"), Tx = text("Tx"), Hi = text("Hi"), Hi2 = text("Hi2"),
                    Custom = string.Equals(text("Custom"), "true", StringComparison.OrdinalIgnoreCase)
                };
                if (!int.TryParse(text("FS"), out t.FS)) t.FS = 14;
                if (!string.IsNullOrEmpty(t.Name) && t.Bg != null && t.Tx != null && t.Hi != null) list.Add(t);
            }
            return list;
        }

        /// <summary>The themes for the file, or for a page: one a line.</summary>
        private string ThemesJson(bool forPage)
        {
            return "[\r\n  " + string.Join(",\r\n  ", _themesList.ConvertAll(t => ThemeJson(t, forPage)).ToArray()) + "\r\n]\r\n";
        }

        /// <param name="forPage">With how strongly a selected control is painted, which is worked out
        /// and so has no place in the file.</param>
        private static string ThemeJson(ThemeInfo t, bool forPage)
        {
            return "{\"Name\":" + Json.Quote(t.Name ?? "Preview") + ",\"FN\":" + Json.Quote(t.FN ?? "'Segoe UI', sans-serif")
                + ",\"FS\":" + (t.FS > 0 ? t.FS : 14)
                + ",\"Bg\":" + Json.Quote(Hex(t.Bg)) + ",\"Tx\":" + Json.Quote(Hex(t.Tx)) + ",\"Hi\":" + Json.Quote(Hex(t.Hi))
                + (IsHex(t.Hi2) ? ",\"Hi2\":" + Json.Quote(Hex(t.Hi2)) : "") + (t.Custom ? ",\"Custom\":true" : "")
                + (forPage ? ",\"Sel\":" + Json.Quote(SelectedShare(t)) : "") + "}";
        }

        /// <summary>DialogTheme.SelectedAlpha for this theme, as a CSS percentage.</summary>
        private static string SelectedShare(ThemeInfo t)
        {
            double a = 0.18;       // colours being typed in Customise Theme
            if (IsHex(t.Bg) && IsHex(t.Hi))
                a = DialogTheme.SelectedAlpha((Color)ColorConverter.ConvertFromString(Hex(t.Bg)), (Color)ColorConverter.ConvertFromString(Hex(t.Hi)));
            return (a * 100).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + "%";
        }

        private static bool IsHex(string s) { return Regex.IsMatch((s ?? "").Trim(), "^#[0-9A-Fa-f]{6}$"); }
        private static string Hex(string s)
        {
            return IsHex(s) ? s.Trim().ToUpperInvariant() : string.IsNullOrWhiteSpace(s) ? "#000000" : s.Trim();
        }

        // ---- The menu ---------------------------------------------------------------------

        /// <summary>
        /// Show these themes in the menu and wear one: by name, as places shift, else the one at `at`.
        /// _themeMenuItems stays in step with _themesList, place for place: ApplyTheme
        /// ticks by place, and one list left to grow put every tick on an item no longer shown.
        /// </summary>
        private void ShowThemes(List<ThemeInfo> themes, int at, string name)
        {
            _themesList = themes;
            _themeMenuItems.Clear();
            var menu = (MenuItem)FindElement("mThemesMenu");
            menu.Items.Clear();
            var dark = new List<MenuItem>(); var light = new List<MenuItem>();
            var mono = new List<MenuItem>(); var custom = new List<MenuItem>();
            for (int i = 0; i < themes.Count; i++)
            {
                int place = i;
                var t = themes[i];
                var item = new MenuItem { Header = t.Name, IsCheckable = true };
                item.Click += (s, e) =>
                {
                    _themePickByUser = true;
                    try { ApplyTheme(place); }          // and ticks it: the click unticked it, if it was worn already
                    finally { _themePickByUser = false; }
                    CloseMenuTree(menu);
                    CloseThemeChipMenu();
                };
                _themeMenuItems.Add(item);
                (t.Custom ? custom : t.FN.IndexOf("mono", StringComparison.OrdinalIgnoreCase) >= 0 ? mono
                    : IsColorLight(t.Bg) ? light : dark).Add(item);
            }

            var grid = new Grid();
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            Func<string, List<MenuItem>, StackPanel> column = (title, items) =>
            {
                var col = new StackPanel();
                AddThemeGroup(col, title, items, 8);
                Grid.SetColumn(col, grid.ColumnDefinitions.Count);
                grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                grid.Children.Add(col);
                return col;
            };
            column("Dark Themes", dark).Margin = column("Light Themes", light).Margin = new Thickness(0, 0, 16, 0);
            var last = column("Mono Themes", mono);
            if (custom.Count > 0)
            {
                last.Children.Add(ThemeRule(6));
                AddThemeGroup(last, "Custom Themes", custom, 4);
            }

            var customize = new TextBlock
            {
                Text = "Customise Theme...",
                FontWeight = FontWeights.SemiBold,
                TextAlignment = TextAlignment.Center,
                Padding = new Thickness(0, 8, 0, 8),
                Background = Brushes.Transparent,
                Cursor = Cursors.Hand
            };
            customize.MouseEnter += (s, e) => customize.Background = new SolidColorBrush(Color.FromArgb(20, 128, 128, 128));
            customize.MouseLeave += (s, e) => customize.Background = Brushes.Transparent;
            customize.MouseDown += (s, e) => { CloseMenuTree(menu); CloseThemeChipMenu(); OpenThemeCustomize(); };
            var foot = new StackPanel();
            foot.Children.Add(ThemeRule(6));
            foot.Children.Add(customize);
            Grid.SetRow(foot, 1);
            Grid.SetColumnSpan(foot, 3);
            grid.Children.Add(foot);

            // One item holds them all, drawn as its header alone.
            var show = new FrameworkElementFactory(typeof(ContentPresenter));
            show.SetBinding(ContentPresenter.ContentProperty, new System.Windows.Data.Binding("Header")
                { RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent });
            _themePanelItem = new MenuItem { Header = grid, StaysOpenOnClick = true, Template = new ControlTemplate(typeof(MenuItem)) { VisualTree = show } };
            menu.Items.Add(_themePanelItem);

            int byName = string.IsNullOrEmpty(name) ? -1
                : themes.FindIndex(t => string.Equals(t.Name, name, StringComparison.OrdinalIgnoreCase));
            ApplyTheme(byName >= 0 ? byName : at >= 0 && at < themes.Count ? at : 0);
        }

        private static void AddThemeGroup(StackPanel col, string title, List<MenuItem> items, double below)
        {
            col.Children.Add(new TextBlock
                { Text = title, FontWeight = FontWeights.SemiBold, Opacity = 0.5, Margin = new Thickness(12, 4, 8, below), FontSize = 11 });
            items.Sort((a, b) => string.Compare((string)a.Header, (string)b.Header, StringComparison.OrdinalIgnoreCase));
            foreach (var item in items) col.Children.Add(item);
        }

        private static Border ThemeRule(double above)
        {
            return new Border { Height = 1, Background = Brushes.Gray, Opacity = 0.3, Margin = new Thickness(12, above, 12, 6) };
        }

        // ---- One's own ----------------------------------------------------------------------

        private void OpenThemeCustomize()
        {
            if (_themesList.Count == 0) return;
            int was = _currentThemeIndex;
            bool there = was >= 0 && was < _themesList.Count;
            // A copy: the window changes it as the reader tries colours.
            var seed = ParseThemes(ThemeJson(there ? _themesList[was] : _themesList[0], false))[0];
            bool changed = ThemeWindow.Customise(this, seed, FontPresets, t =>
            {
                ApplyThemeChrome(t);
                SendMsg("preview_theme:" + ThemeJson(t, true));   // shown, not saved
            }, SaveThemeAsNew, over => DeleteTheme(was, over));
            if (!changed && there) ApplyTheme(was);
        }

        private bool SaveThemeAsNew(ThemeInfo t, Window over)
        {
            string name = (t.Name ?? "").Trim();
            if (name.Length == 0) return ThemeRefused(over, "Please enter a theme name.");
            if (!IsHex(t.Bg) || !IsHex(t.Tx) || !IsHex(t.Hi) || (!string.IsNullOrWhiteSpace(t.Hi2) && !IsHex(t.Hi2)))
                return ThemeRefused(over, "Colors must be #RRGGBB hex values.");
            if (string.IsNullOrWhiteSpace(t.FN)) t.FN = "'Inter', 'Segoe UI', sans-serif";
            if (t.FS < 10 || t.FS > 28) t.FS = 14;
            t.Name = name;
            for (int n = 2; _themesList.Exists(x => string.Equals(x.Name, t.Name, StringComparison.OrdinalIgnoreCase)); n++)
                t.Name = name + " (" + n + ")";
            t.Custom = true;      // may be deleted
            var themes = new List<ThemeInfo>(_themesList) { t };
            return ChangeThemes(themes, themes.Count - 1, over);
        }

        /// <summary>One of the reader's own. A built-in one would be back with the next update.</summary>
        private bool DeleteTheme(int idx, Window over)
        {
            if (idx < 0 || idx >= _themesList.Count) return false;
            string name = _themesList[idx].Name;
            if (!_themesList[idx].Custom)
                return ThemeRefused(over, "\"" + name + "\" is a built-in theme and cannot be deleted.\n\n"
                    + "Only themes you created with Customise Theme can be removed.");
            if (_themesList.Count <= 1) return ThemeRefused(over, "This is the only theme left.");
            if (ThemedPrompt.Show(over, "Delete the theme \"" + name + "\"?\n\nThis cannot be undone.", "Delete Theme",
                    MessageBoxButton.YesNo, MessageBoxImage.Warning) != MessageBoxResult.Yes) return false;
            var themes = new List<ThemeInfo>(_themesList);
            themes.RemoveAt(idx);
            // Off the one deleted, if it was worn: to its neighbour.
            return ChangeThemes(themes, Math.Max(0, _currentThemeIndex >= idx ? _currentThemeIndex - 1 : _currentThemeIndex), over);
        }

        /// <summary>The list changed: save it, show it everywhere and wear the theme at `at`.</summary>
        private bool ChangeThemes(List<ThemeInfo> themes, int at, Window over)
        {
            string file = Path.Combine(CacheDir(), ThemesFile);
            if (_unread.Contains(file))
                return ThemeRefused(over, "Your themes could not be read when TypoZen started, so they are not written over. Close TypoZen and open it again.");
            var was = _themesList;
            try
            {
                _themesList = themes;
                SafeFile.Write(file, ThemesJson(false));
            }
            catch (Exception ex)
            {
                _themesList = was;
                return ThemeRefused(over, "Could not save the themes:\n" + ex.Message);
            }
            WearFrom(themes, at, null);
            return true;
        }

        /// <summary>The reader's own themes are gone from the disk (Clear Stored Data): the shipped ones are left.</summary>
        private void ReloadThemes()
        {
            bool there = _currentThemeIndex >= 0 && _currentThemeIndex < _themesList.Count;
            WearFrom(ReadThemes(), 0, there ? _themesList[_currentThemeIndex].Name : null);
        }

        private void WearFrom(List<ThemeInfo> themes, int at, string name)
        {
            _themesList = themes;
            SendToAllPages("init_themes:" + ThemesJson(true));    // first: the page wears one by its place
            ShowThemes(themes, at, name);
            SaveThemeChoice();
        }

        private static bool ThemeRefused(Window over, string why)
        {
            ThemedPrompt.Show(over, why, "Customise Theme", MessageBoxButton.OK, MessageBoxImage.Information);
            return false;
        }
    }
}
