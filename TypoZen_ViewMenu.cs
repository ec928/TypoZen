using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;

namespace TypoZen
{
    /// <summary>
    /// The View menu's rows: each submenu shows its present choice before its arrow, and text
    /// size, spacing and margins are minus and plus. What changes how the text looks leaves the
    /// menu open, so several can be tried.
    /// </summary>
    public partial class TypoZenWindow
    {
        /// <summary>One per row: put the setting's present value on it.</summary>
        private readonly List<Action> _viewMenuSync = new List<Action>();

        private static readonly string[] SizeNames = { "X small", "Small", "Normal", "Large", "X large" };
        private static readonly string[] SpacingNames = { "Tight", "Normal", "Relaxed", "Loose" };
        private static readonly string[] MarginNames = { "Narrow", "Regular", "Wide" };
        private static readonly string[] MarginKeys = { "narrow", "regular", "wide" };

        private void SyncViewMenu()
        {
            foreach (var sync in _viewMenuSync) sync();
        }

        private void HookViewMenu()
        {
            FillStepRows((MenuItem)FindElement("mStepSize"), (MenuItem)FindElement("mStepLines"),
                (MenuItem)FindElement("mStepParagraphs"), (MenuItem)FindElement("mStepMargins"));
            Action<string, Func<string>> value = (name, get) =>
            {
                var mi = (MenuItem)FindElement(name);
                _viewMenuSync.Add(() => mi.InputGestureText = get());
            };
            value("menuViewMode", () => TickedIn("menuViewMode"));
            value("menuViewLayout", () => TickedIn("menuViewLayout"));
            value("mThemesMenu", () => _chromeTheme != null ? _chromeTheme.Name : "");
            value("menuFontAppearance", FontRowName);
            value("menuZoomGroup", () => _lblZoom != null ? _lblZoom.Text : "");

            foreach (string n in new[] { "mFontTheme", "mFontSerif", "mFontSans", "mJustify", "mWordWrap", "mZoomIn", "mZoomOut", "mZoomReset" })
            {
                var mi = (MenuItem)FindElement(n);
                mi.StaysOpenOnClick = true;
                mi.Click += (s, e) => SyncViewMenu();
            }
            var themes = (MenuItem)FindElement("mThemesMenu");
            themes.SubmenuOpened += (s, e) => { foreach (var t in _themeMenuItems) t.StaysOpenOnClick = true; };
            themes.SubmenuClosed += (s, e) => { foreach (var t in _themeMenuItems) t.StaysOpenOnClick = false; };
        }

        private string TickedIn(string menu)
        {
            var on = new List<string>();
            foreach (object o in ((MenuItem)FindElement(menu)).Items)
            {
                var mi = o as MenuItem;
                if (mi != null && mi.IsChecked) on.Add(MenuWords(mi.Header));
            }
            return string.Join(", ", on);
        }

        /// <summary>Font, size, spacing, margins and Justified: a PDF's pages come as they are, and none of these changes them.</summary>
        private bool TextLookApplies { get { return !_librarySurfaceVisible && !ActiveIsPdf(); } }

        private string FontRowName()
        {
            if (_prefs.FontType == 1) return "Serif";
            if (_prefs.FontType == 2) return "Sans-Serif";
            if (_prefs.FontType != 3) return "Theme";
            string first = (_prefs.FontFamily ?? "").Split(',')[0].Trim(' ', '\'', '"');
            return first.Length > 0 ? ShortName(first) : "Custom";
        }

        private static string ShortName(string s)
        {
            return s.Length > 24 ? s.Substring(0, 23).TrimEnd() + "…" : s;
        }

        /// <summary>A header as it reads: "Save _As..." is "Save As...". Empty when it is not words.</summary>
        private static string MenuWords(object header)
        {
            string s = header as string;
            if (s == null) return "";
            return s.Replace("__", "\u0001").Replace("_", "").Replace("\u0001", "_").Trim();
        }

        private void FillStepRows(MenuItem size, MenuItem lines, MenuItem paragraphs, MenuItem margins)
        {
            FillStepRow(size, "Text Size", "text size", SizeNames, () => _look.FontSize, i => ChangeLook(l => l.FontSize = i));
            FillStepRow(lines, "Line Spacing", "line spacing", SpacingNames, () => _look.LineSpacing, i => ChangeLook(l => l.LineSpacing = i));
            FillStepRow(paragraphs, "Paragraph Spacing", "paragraph spacing", SpacingNames, () => _look.ParaSpacing, i => ChangeLook(l => l.ParaSpacing = i));
            FillStepRow(margins, "Margins", "margins", MarginNames,
                () => Math.Max(0, Array.IndexOf(MarginKeys, _look.Margin)), i => ChangeLook(l => l.Margin = MarginKeys[i]));
        }

        /// <summary>Label, minus, value, plus. Left and Right step it from the keyboard.</summary>
        private void FillStepRow(MenuItem row, string label, string spoken, string[] names, Func<int> get, Action<int> set)
        {
            row.StaysOpenOnClick = true;
            Action<int> step = by =>
            {
                int to = get() + by;
                if (to < 0 || to >= names.Length) return;
                set(to);
                SyncViewMenu();
            };

            var less = MenuStepButton("\uE738", "Less " + spoken, () => step(-1));
            var more = MenuStepButton("\uE710", "More " + spoken, () => step(+1));
            var value = new TextBlock { Width = 58, TextAlignment = TextAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Opacity = 0.75 };

            // The negative margins put the plus over the other rows' arrows, and keep a row with
            // buttons as tall as the rest.
            var steps = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(12, -4, -18, -4) };
            steps.Children.Add(less);
            steps.Children.Add(value);
            steps.Children.Add(more);
            Grid.SetColumn(steps, 1);

            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            grid.Children.Add(new TextBlock { Text = label, VerticalAlignment = VerticalAlignment.Center });
            grid.Children.Add(steps);
            row.Header = grid;

            row.PreviewKeyDown += (s, e) =>
            {
                if (e.Key != Key.Left && e.Key != Key.Right) return;
                step(e.Key == Key.Left ? -1 : +1);
                e.Handled = true;
            };
            _viewMenuSync.Add(() =>
            {
                int i = get();
                // A step that does nothing here is not shown as if it did.
                value.Text = !row.IsEnabled ? "\u2013" : i >= 0 && i < names.Length ? names[i] : "";
                less.IsEnabled = i > 0;
                more.IsEnabled = i < names.Length - 1;
                AutomationProperties.SetName(row, label + ": " + value.Text);
            });
        }

        private Button MenuStepButton(string glyph, string name, Action click)
        {
            var b = new Button { Content = glyph, Style = TryFindResource("MenuStepButton") as Style };
            AutomationProperties.SetName(b, name);
            b.Click += (s, e) => { click(); e.Handled = true; };
            return b;
        }
    }
}
