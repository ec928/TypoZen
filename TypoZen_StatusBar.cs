using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;

namespace TypoZen
{
    /// <summary>
    /// Fits the status bar to the window. The file name, heading and voice each had a widest size
    /// of their own that took no account of the others, so in a narrow window they pushed the zoom
    /// and the theme off the right-hand end (Ed, 2026-12-23). Now the long names share what is
    /// left after the short items, the longest giving way first; when even that is too tight the
    /// least useful items step out, and the file name, line, zoom and theme always stay.
    /// </summary>
    public partial class TypoZenWindow
    {
        // The items whose text can be shortened, and the widest each may ever be.
        private static readonly string[] StatusNames = { "lblFilePath", "lblAutosaveOff", "lblChapter", "lblVoice", "lblSearchMode" };
        private static readonly double[] StatusNameMax = { 280, 420, 220, 260, 440 };
        // Shortened below this, a name says nothing: something steps out instead, in this order.
        private const double StatusNameLeast = 84;
        private static readonly string[] StatusStepsOut = { "lblCharCount", "lblReadingTime", "lblVoice", "lblWordCount", "lblChapter" };
        private static readonly string[] StatusShort = { "lblStatus", "lblSaveNote", "lblProgress", "lblWordCount", "lblLineCount", "lblCharCount", "lblReadingTime", "lblEncoding", "lblZoom", "lblThemeName", "lnkClearSearch" };

        private void HookStatusFit()
        {
            var names = new List<string>(StatusNames);
            names.AddRange(StatusShort);
            names.AddRange(new[] { "statusBar", "statusCounts", "statusSearch", "btnVoiceChip" });
            foreach (string n in names)
            {
                var el = FindElement(n) as FrameworkElement;
                if (el == null) continue;
                el.SizeChanged += (s, e) => { if (e.WidthChanged) FitStatusBar(); };
                el.IsVisibleChanged += (s, e) => FitStatusBar();
            }
        }

        /// <summary>The width a label's whole text needs, whatever it is held to now.</summary>
        private static double WholeWidth(TextBlock t, string text = null)
        {
            var probe = new TextBlock { Text = text ?? t.Text, FontFamily = t.FontFamily, FontSize = t.FontSize, FontWeight = t.FontWeight };
            Typography.SetNumeralAlignment(probe, Typography.GetNumeralAlignment(t));
            TextOptions.SetTextFormattingMode(probe, TextOptions.GetTextFormattingMode(t));
            probe.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
            return Math.Ceiling(probe.DesiredSize.Width);
        }

        private bool StatusItemShown(TextBlock t)
        {
            // Its own and its holders' choice to show, up to the bar: not whether the bar is on screen.
            for (DependencyObject o = t; o != null; o = VisualTreeHelper.GetParent(o))
            {
                var el = o as FrameworkElement;
                if (el != null && el.Name == "statusBar") return true;
                if (el != null && el.Visibility != Visibility.Visible) return false;
            }
            return false;
        }

        private void FitStatusBar()
        {
            try
            {
                var bar = FindElement("statusBar") as Border;
                if (bar == null || bar.ActualWidth <= 0) return;
                // The gaps that are always there: the bar's own padding, the middle's margins
                // (28), the counts' (12), the theme's padding and margin (18), and the dot (15).
                double room = bar.ActualWidth - bar.Padding.Left - bar.Padding.Right - 28 - 12 - 18 - 15 - 4;
                var width = new Dictionary<string, double>();      // each short item, with its gap
                foreach (string n in StatusShort)
                {
                    var t = FindElement(n) as TextBlock;
                    if (t == null || !StatusItemShown(t)) continue;
                    double gap = n == "lblZoom" || n == "lblThemeName" ? 0 : n == "lnkClearSearch" ? 43 : 12;   // 43: the search icon and margins
                    width[n] = WholeWidth(t) + gap;
                }
                var want = new Dictionary<string, double>();       // each name, whole or at its widest
                for (int i = 0; i < StatusNames.Length; i++)
                {
                    var t = FindElement(StatusNames[i]) as TextBlock;
                    if (t == null || !StatusItemShown(t)) continue;
                    want[StatusNames[i]] = Math.Min(StatusNameMax[i], WholeWidth(t, StatusNames[i] == "lblSearchMode" ? _searchModeShown : null));
                }

                var outOf = new HashSet<string>();
                double left = 0;
                for (int step = 0; ; step++)
                {
                    left = room;
                    foreach (var kv in width) if (!outOf.Contains(kv.Key)) left -= kv.Value;
                    double least = 0;
                    foreach (var kv in want)
                    {
                        if (outOf.Contains(kv.Key)) continue;
                        if (kv.Key == "lblChapter" || kv.Key == "lblAutosaveOff") left -= 12;
                        least += Math.Min(kv.Value, StatusNameLeast);
                    }
                    if (least <= left || step >= StatusStepsOut.Length) break;
                    outOf.Add(StatusStepsOut[step]);
                }

                // One limit for every name, so short ones stay whole and the longest give way.
                double limit = double.PositiveInfinity;
                var sizes = new List<double>();
                foreach (var kv in want) if (!outOf.Contains(kv.Key)) sizes.Add(kv.Value);
                sizes.Sort();
                for (int i = 0; i < sizes.Count; i++)
                {
                    double share = left / (sizes.Count - i);
                    if (sizes[i] > share) { limit = Math.Max(24, Math.Floor(share)); break; }
                    left -= sizes[i];
                }

                for (int i = 0; i < StatusNames.Length; i++)
                {
                    if (StatusNames[i] == "lblSearchMode") continue;   // takes what the middle has (FitSearchModeLine)
                    HoldStatusItem(StatusNames[i], outOf.Contains(StatusNames[i]), Math.Min(StatusNameMax[i], limit));
                }
                foreach (string n in StatusStepsOut)
                    if (Array.IndexOf(StatusNames, n) < 0) HoldStatusItem(n, outOf.Contains(n), double.PositiveInfinity);
            }
            catch (Exception ex) { LogFault("status bar fit", ex); }
        }

        private void HoldStatusItem(string name, bool steppedOut, double max)
        {
            var t = FindElement(name) as TextBlock;
            if (t == null) return;
            if (steppedOut) max = 0;
            if (t.MaxWidth != max) t.MaxWidth = max;
            if (Array.IndexOf(StatusStepsOut, name) < 0 || name == "lblVoice") return;   // no gap of its own
            var gap = new Thickness(0, 0, steppedOut ? 0 : 12, 0);
            if (t.Margin != gap) t.Margin = gap;
        }
    }
}