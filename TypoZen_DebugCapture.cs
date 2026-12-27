using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;

namespace TypoZen
{
    /// <summary>
    /// --debug only: a picture of the whole window as the user sees it, drawn by the app
    /// itself, for UI review on the hidden desktop (tools/measure/ux-tour.mjs). PrintWindow
    /// cannot do it there: the WebView pages come out but every WPF pixel is black, in all
    /// four modes (measured 2026-12-06). The WPF chrome is rendered with RenderTargetBitmap
    /// and each visible WebView is laid into its place from its own CapturePreviewAsync.
    /// Menus are not captured: on the hidden desktop WPF opens no popup at all, through
    /// IsSubmenuOpen or the template's Popup.
    /// </summary>
    public partial class TypoZenWindow
    {
        [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll", EntryPoint = "IsWindowVisible")] private static extern bool CapIsWindowVisible(IntPtr hwnd);

        private async Task DebugCaptureWindowAsync(string path)
        {
            var dpi = VisualTreeHelper.GetDpi(this);
            var root = (FrameworkElement)Content;
            var origin = root.PointToScreen(new Point(0, 0));   // device pixels
            int w = (int)Math.Round(root.ActualWidth * dpi.DpiScaleX);
            int h = (int)Math.Round(root.ActualHeight * dpi.DpiScaleY);

            using (var canvas = new System.Drawing.Bitmap(w, h))
            using (var g = System.Drawing.Graphics.FromImage(canvas))
            {
                g.Clear(System.Drawing.Color.Black);
                using (var chrome = RenderToGdi(root, w, h, dpi)) g.DrawImage(chrome, 0, 0, w, h);

                foreach (var wv in new[] { _webView, _nativeWebView, _pdfWebView, _libraryWebView })
                {
                    if (wv == null || wv.CoreWebView2 == null || !wv.IsHandleCreated || !CapIsWindowVisible(wv.Handle)) continue;
                    var at = wv.PointToScreen(System.Drawing.Point.Empty);
                    using (var ms = new MemoryStream())
                    {
                        await wv.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, ms);
                        ms.Position = 0;
                        using (var img = System.Drawing.Image.FromStream(ms))
                            g.DrawImage(img, (int)(at.X - origin.X), (int)(at.Y - origin.Y), wv.Width, wv.Height);
                    }
                }
                canvas.Save(path, System.Drawing.Imaging.ImageFormat.Png);
            }
        }

        /// <summary>
        /// --debug only: "state" or "click:&lt;menu item name&gt;". Does what opening the View
        /// menu does (RefreshViewLayoutMenu), clicks the item only if it is enabled -- a greyed
        /// item cannot be clicked -- and puts the items' ticks and locks, with the view state
        /// and tab count, in the page as window.__tzMenu (tests/view-menu-app.mjs). The menu
        /// popup itself is not drawn on the hidden desktop, so this is the click without the
        /// pointer.
        /// </summary>
        private void DebugMenu(string arg)
        {
            if (arg == "recent" || arg.StartsWith("recent_", StringComparison.Ordinal)) { DebugRecentMenu(arg); return; }
            if (arg.StartsWith("bar_", StringComparison.Ordinal)) { DebugMenuBar(arg); return; }
            if (arg.StartsWith("prompt_press:", StringComparison.Ordinal))
            {
                // --debug only: press a button, by its words, on a prompt TypoZen has open.
                string words = arg.Substring("prompt_press:".Length), found = "missing";
                foreach (Window w in Application.Current.Windows)
                    foreach (var b in w == this ? new List<System.Windows.Controls.Button>() : new List<System.Windows.Controls.Button>(DebugFind<System.Windows.Controls.Button>(w)))
                        if (Convert.ToString(b.Content) == words)
                        {
                            found = w.Title;
                            var press = b;
                            Dispatcher.BeginInvoke(new Action(() => DebugPress(press)), DispatcherPriority.Normal);
                        }
                try { _webView.CoreWebView2.ExecuteScriptAsync("window.__tzMenu = { prompt: " + Json.Text(found) + " };"); } catch (Exception fault) { Fault.Report(fault); }
                return;
            }
            if (arg == "settings" || arg.StartsWith("settings_", StringComparison.Ordinal)) { DebugSettings(arg); return; }
            RefreshViewLayoutMenu();
            string clicked = "";
            if (arg.StartsWith("click:", StringComparison.Ordinal))
            {
                var mi = FindElement(arg.Substring(6)) as System.Windows.Controls.MenuItem;
                if (mi == null) clicked = "missing";
                else if (!mi.IsEnabled) clicked = "disabled";
                else
                {
                    if (mi.IsCheckable) mi.IsChecked = !mi.IsChecked;   // what a click on a checkable item does first
                    mi.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.MenuItem.ClickEvent));
                    clicked = "yes";
                }
            }
            var sb = new System.Text.StringBuilder("{");
            sb.Append("\"clicked\":\"").Append(clicked).Append("\",");
            foreach (var n in new[] { "mViewSource", "mViewPreview", "mViewReader", "menuViewLayout",
                                      "mLayoutScroll", "mLayoutPage", "mLayoutPages", "mLayoutSpreads", "mLibrary", "mCloseTab", "mGoToPage", "menuEdit", "mSavePdfPages", "mStepLines", "mStepParagraphs" })
            {
                var mi = FindElement(n) as System.Windows.Controls.MenuItem;
                sb.Append('"').Append(n).Append("\":");
                if (mi == null) sb.Append("null,");
                else sb.Append("{\"checked\":").Append(mi.IsChecked ? "true" : "false")
                       .Append(",\"enabled\":").Append(mi.IsEnabled ? "true" : "false").Append("},");
            }
            sb.Append("\"tabs\":").Append(_tabs.Count).Append(',');
            sb.Append("\"library\":").Append(_librarySurfaceVisible ? "true" : "false").Append('}');
            try { _webView.CoreWebView2.ExecuteScriptAsync("window.__tzMenu = " + sb + ";"); } catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// --debug only: "recent" lists File > Open Recent's rows; "recent_x:&lt;path&gt;" first
        /// presses that row's x through its Click, as a keyboard or screen reader does, then
        /// lists. Into window.__tzMenu as { clicked, rows: [{ path, star, x }] }, where star and
        /// x are the buttons' tags ("on"/"off", "x") and tooltips say what they are for
        /// (tests/recent-remove-app.mjs).
        /// </summary>
        /// <summary>
        /// --debug only: "recent_render:&lt;png&gt;" draws File > Open Recent's rows to a picture --
        /// rows built by the real RecentMenuRow, in the real submenu template, on the popup's own
        /// background, the second row highlighted -- with no window: a menu never opens on the
        /// hidden desktop, and an open one would cover the user's screen. Placed as the popup's
        /// ItemsPresenter places them (a vertical stack, as wide as the widest row), plus
        /// "Clear recent list" and the Keep item's width, which also set that width.
        /// </summary>
        private void DebugRenderRecentRows(string png)
        {
            var template = _mRecentMenu.TryFindResource("SubmenuItemTemplate") as System.Windows.Controls.ControlTemplate;
            var stack = new System.Windows.Controls.StackPanel();
            int n = 0;
            var rows = new List<System.Windows.Controls.MenuItem>();
            foreach (string p in _recentFiles)
            {
                var row = RecentMenuRow(p, ++n, false);
                rows.Add(row);
            }
            rows.Add(new System.Windows.Controls.MenuItem { Header = "_Clear recent list" });
            rows.Add(new System.Windows.Controls.MenuItem { Header = "_Keep recent files list", IsCheckable = true, IsChecked = true });
            foreach (var row in rows)
            {
                row.Template = template;
                row.Foreground = _mRecentMenu.Foreground;
                stack.Children.Add(row);
            }
            var border = new System.Windows.Controls.Border
            {
                Background = _mRecentMenu.TryFindResource("TzPopupBgBrush") as Brush,
                BorderBrush = _mRecentMenu.TryFindResource("TzHairlineBorderBrush") as Brush,
                BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8), Padding = new Thickness(4),
                Child = stack
            };
            // Detached from the window, so its resources come along by hand.
            var content = Content as FrameworkElement;
            foreach (var src in new[] { Application.Current != null ? Application.Current.Resources : null, Resources, content != null ? content.Resources : null })
            {
                if (src == null) continue;
                foreach (object k in src.Keys) border.Resources[k] = src[k];
            }
            border.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
            border.Arrange(new Rect(border.DesiredSize));
            border.UpdateLayout();
            if (rows.Count > 2)
            {
                // IsHighlighted has no public setter: set it as the menu does.
                var key = typeof(System.Windows.Controls.MenuItem).GetField("IsHighlightedPropertyKey",
                    System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Public);
                if (key != null) rows[Math.Min(1, rows.Count - 3)].SetValue((DependencyPropertyKey)key.GetValue(null), true);
                border.UpdateLayout();
            }
            var dpi = VisualTreeHelper.GetDpi(this);
            int w = (int)Math.Ceiling(border.ActualWidth * dpi.DpiScaleX), h = (int)Math.Ceiling(border.ActualHeight * dpi.DpiScaleY);
            using (var bmp = RenderToGdi(border, w, h, dpi)) bmp.Save(png, System.Drawing.Imaging.ImageFormat.Png);
            // Where the x sits: its right edge, and the highlighted row's, in device-independent pixels.
            var sb = new System.Text.StringBuilder();
            foreach (var row in rows)
            {
                var x = DebugRowButton(row, "x");
                if (x == null) continue;
                double xr = x.TranslatePoint(new Point(x.ActualWidth, 0), border).X;
                double rr = row.TranslatePoint(new Point(row.ActualWidth, 0), border).X;
                sb.Append(Math.Round(rr - xr, 1)).Append(' ');
            }
            File.WriteAllText(png + ".txt", "width " + Math.Round(border.ActualWidth, 1) + " | row right edge minus x right edge: " + sb);
        }

        private void DebugRecentMenu(string arg)
        {
            if (arg.StartsWith("recent_render:", StringComparison.Ordinal)) { DebugRenderRecentRows(arg.Substring("recent_render:".Length)); return; }
            string clicked = "";
            if (arg.StartsWith("recent_x:", StringComparison.Ordinal))
            {
                string want = arg.Substring("recent_x:".Length);
                clicked = "missing";
                foreach (object o in _mRecentMenu.Items)
                {
                    var row = o as System.Windows.Controls.MenuItem;
                    if (row == null || !string.Equals(row.Tag as string, want, StringComparison.OrdinalIgnoreCase)) continue;
                    var x = DebugRowButton(row, "x");
                    if (x == null) { clicked = "no x"; break; }
                    x.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent));
                    clicked = "yes";
                    break;
                }
                // The rebuild runs on the dispatcher after the click: list once it has.
                Dispatcher.BeginInvoke(new Action(() => DebugRecentReport(clicked)), DispatcherPriority.Background);
                return;
            }
            DebugRecentReport(clicked);
        }

        private void DebugRecentReport(string clicked)
        {
            var rows = new List<object>();
            foreach (object o in _mRecentMenu.Items)
            {
                var row = o as System.Windows.Controls.MenuItem;
                string p = row != null ? row.Tag as string : null;
                if (p == null) continue;
                var star = DebugRowButton(row, "on") ?? DebugRowButton(row, "off");
                var x = DebugRowButton(row, "x");
                rows.Add(new Dictionary<string, object> {
                    { "path", p },
                    { "star", star != null ? star.Tag as string : null },
                    { "x", x != null ? Convert.ToString(x.ToolTip) : null },
                    { "xFirst", x != null && star != null && System.Windows.Controls.Grid.GetColumn(VisualParentBorder(x)) > System.Windows.Controls.Grid.GetColumn(VisualParentBorder(star)) }
                });
            }
            string json = Json.Text(new Dictionary<string, object> { { "clicked", clicked }, { "rows", rows } });
            try { _webView.CoreWebView2.ExecuteScriptAsync("window.__tzMenu = " + json + ";"); } catch (Exception fault) { Fault.Report(fault); }
        }

        private static System.Windows.Controls.Button DebugRowButton(System.Windows.Controls.MenuItem row, string tag)
        {
            var grid = row.Header as System.Windows.Controls.Grid;
            if (grid == null) return null;
            foreach (UIElement c in grid.Children)
            {
                var hit = c as System.Windows.Controls.Border;
                var b = hit != null ? hit.Child as System.Windows.Controls.Button : null;
                if (b != null && string.Equals(b.Tag as string, tag, StringComparison.Ordinal)) return b;
            }
            return null;
        }

        private static UIElement VisualParentBorder(System.Windows.Controls.Button b)
        {
            return (b.Parent as UIElement) ?? b;
        }

        /// <summary>
        /// --debug only: the menu bar. "bar_browse:&lt;View&gt;Layout&gt;" opens the menus named, one inside
        /// the other, and lists the last one's items; "|&lt;png&gt;" after them draws it. "bar_press:&lt;name&gt;"
        /// clicks an item of the View menu, or a row's minus or plus, by its words; "bar_close" closes
        /// the menus; "bar_zoom" clicks the zoom in the status bar and lists its menu, "bar_zoom:&lt;name&gt;"
        /// clicks an item of that menu; "bar_theme:&lt;name&gt;" picks a theme; "bar_tabs:Left" and
        /// "bar_tabs:Right" click the tab strip's arrows, "bar_tabs:Over" and
        /// "bar_tabs:Middle" put the mouse over the tab you are in and middle-click it; "bar_maximize" maximizes, or restores; "bar_fullscreen" is F11; "bar_width:&lt;n&gt;" sets the
        /// window's width; "bar_state" only answers. Into window.__tzMenu, always with what is on screen
        /// (tests/menu-bar-app.mjs). On the hidden desktop no menu stays open.
        /// </summary>
        private void DebugMenuBar(string arg)
        {
            string clicked = "", failed = "", openMenu = "";
            var rows = new List<object>();
            var bar = (System.Windows.Controls.Menu)FindElement("topMenu");
            try
            {
                if (arg == "bar_close")
                    foreach (object o in bar.Items) ((System.Windows.Controls.MenuItem)o).IsSubmenuOpen = false;
                else if (arg == "bar_zoom")
                {
                    var chip = (System.Windows.Controls.Button)FindElement("btnZoomChip");
                    chip.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent, chip));
                    foreach (System.Windows.Controls.MenuItem mi in _zoomChipMenu.Items)
                        rows.Add(new Dictionary<string, object> { { "name", MenuWords(mi.Header) }, { "value", mi.InputGestureText }, { "enabled", mi.IsEnabled }, { "stays", mi.StaysOpenOnClick } });
                }
                else if (arg.StartsWith("bar_zoom:", StringComparison.Ordinal))
                    clicked = DebugMenuPress(_zoomChipMenu, arg.Substring("bar_zoom:".Length));
                else if (arg.StartsWith("bar_theme:", StringComparison.Ordinal))
                {
                    int at = _themesList.FindIndex(x => x.Name == arg.Substring("bar_theme:".Length));
                    _themeMenuItems[at].RaiseEvent(new RoutedEventArgs(System.Windows.Controls.MenuItem.ClickEvent, _themeMenuItems[at]));
                }
                else if (arg == "bar_maximize") { ToggleMaximizeRestore(); UpdateLayout(); }
                else if (arg == "bar_fullscreen") { ToggleFullscreen(); UpdateLayout(); }
                else if (arg == "bar_tabs:Left" || arg == "bar_tabs:Right")
                {
                    DebugPress((System.Windows.Controls.Button)FindElement("btnTabScroll" + arg.Substring("bar_tabs:".Length)));
                    UpdateLayout();
                }
                // The mouse over the tab you are in, and a middle-click on it.
                else if (arg == "bar_tabs:Over")
                    _tabChips[_activeTabIndex].RaiseEvent(new System.Windows.Input.MouseEventArgs(System.Windows.Input.Mouse.PrimaryDevice, 0) { RoutedEvent = System.Windows.Input.Mouse.MouseEnterEvent });
                else if (arg == "bar_tabs:Middle")
                    _tabChips[_activeTabIndex].RaiseEvent(new System.Windows.Input.MouseButtonEventArgs(System.Windows.Input.Mouse.PrimaryDevice, 0, System.Windows.Input.MouseButton.Middle) { RoutedEvent = UIElement.MouseUpEvent });
                else if (arg.StartsWith("bar_width:", StringComparison.Ordinal))
                {
                    Width = double.Parse(arg.Substring("bar_width:".Length), System.Globalization.CultureInfo.InvariantCulture);
                    UpdateLayout();
                }
                else if (arg.StartsWith("bar_press:", StringComparison.Ordinal))
                {
                    // Something in View, else anywhere on the bar.
                    string name = arg.Substring("bar_press:".Length);
                    clicked = DebugMenuPress((System.Windows.Controls.MenuItem)FindElement("menuView"), name);
                    if (clicked == "missing") clicked = DebugMenuPress(bar, name);
                }
                else if (arg.StartsWith("bar_browse:", StringComparison.Ordinal))
                {
                    var parts = arg.Substring("bar_browse:".Length).Split('|');
                    System.Windows.Controls.ItemsControl at = bar;
                    foreach (string name in parts[0].Split('>'))
                    {
                        System.Windows.Controls.MenuItem next = null;
                        foreach (object o in at.Items)
                        {
                            var mi = o as System.Windows.Controls.MenuItem;
                            if (mi != null && MenuWords(mi.Header) == name) next = mi;
                        }
                        if (next == null) throw new InvalidOperationException("no " + name);
                        next.IsSubmenuOpen = true;
                        next.UpdateLayout();
                        at = next;
                    }
                    foreach (object o in at.Items)
                    {
                        var mi = o as System.Windows.Controls.MenuItem;
                        if (mi == null || mi.Visibility != Visibility.Visible) continue;
                        rows.Add(new Dictionary<string, object> { { "name", ReferenceEquals(mi, _themePanelItem) ? "(themes)" : mi.Header is string ? MenuWords(mi.Header) : System.Windows.Automation.AutomationProperties.GetName(mi) },
                            { "value", mi.InputGestureText }, { "enabled", mi.IsEnabled }, { "checked", mi.IsChecked }, { "items", mi.Items.Count } });
                    }
                    if (parts.Length > 1)
                        foreach (var p in DebugFind<System.Windows.Controls.Primitives.Popup>(at))
                        {
                            var body = (FrameworkElement)p.Child;
                            body.UpdateLayout();
                            if (body.ActualWidth == 0)
                            {
                                // A menu on the bar does not open on the hidden desktop.
                                body.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
                                body.Arrange(new Rect(body.DesiredSize));
                                body.UpdateLayout();
                            }
                            var dpi = VisualTreeHelper.GetDpi(this);
                            using (var bmp = RenderToGdi(body, (int)Math.Ceiling((body.ActualWidth + 12) * dpi.DpiScaleX), (int)Math.Ceiling((body.ActualHeight + 8) * dpi.DpiScaleY), dpi))
                                bmp.Save(parts[1], System.Drawing.Imaging.ImageFormat.Png);
                            break;
                        }
                }
            }
            catch (Exception ex) { failed = ex.ToString(); }
            foreach (object o in bar.Items)
                if (((System.Windows.Controls.MenuItem)o).IsSubmenuOpen) openMenu = MenuWords(((System.Windows.Controls.MenuItem)o).Header);
            // The status bar: each item's text and its edges, against the bar's.
            var status = new List<object>();
            var strip = (FrameworkElement)FindElement("statusBar");
            strip.UpdateLayout();
            foreach (var t in DebugFind<System.Windows.Controls.TextBlock>(strip))
            {
                if (!t.IsVisible || t.ActualWidth <= 0 || t.MaxWidth == 0) continue;   // 0: stepped out (FitStatusBar)
                double x = t.TranslatePoint(new Point(0, 0), strip).X;
                status.Add(new Dictionary<string, object> { { "name", t.Name }, { "text", t.Text }, { "left", Math.Round(x, 1) }, { "right", Math.Round(x + t.ActualWidth, 1) }, { "whole", WholeWidth(t) }, { "ink", t.Foreground.ToString() } });
            }
            var voice = FindElement("lblVoice") as System.Windows.Controls.TextBlock;
            string json = Json.Text(new Dictionary<string, object> {
                { "clicked", clicked }, { "failed", failed }, { "rows", rows }, { "openMenu", openMenu },
                { "zen", _prefs.ChromeAutoHide }, { "chromeHidden", _chromeHidden }, { "voice", voice != null ? voice.Text : "" }, { "voiceTip", ((FrameworkElement)FindElement("btnVoiceChip")).ToolTip }, { "zoom", _lblZoom.Text }, { "settings", _settingsWindow != null },
                { "theme", _chromeTheme != null ? _chromeTheme.Name : "" }, { "status", status }, { "barWidth", strip.ActualWidth },
                { "rowEnd", RowEnd(strip) }, { "row", CommandRowShown() }, { "tabRow", TabRowShown() }, { "statusRoom", StatusRoom(strip) }, { "sidebar", _sidebarOpen } });
            try { _webView.CoreWebView2.ExecuteScriptAsync("window.__tzMenu = " + json + ";"); } catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>The command row's groups, left to right: "words", "icons" or "gone".</summary>
        private List<object> CommandRowShown()
        {
            var shown = new List<object>();
            foreach (string n in new[] { "btnModeSource", "btnLayoutScroll" })
            {
                var b = (System.Windows.Controls.Button)FindElement(n);
                string text = b.Content as string;
                shown.Add(!b.IsVisible ? "gone" : text != null && text.Length > 1 ? "words" : "icons");
            }
            return shown;
        }

        /// <summary>Above and below the theme button: to the line over the bar, and to the end of the window on screen.</summary>
        private double[] StatusRoom(FrameworkElement strip)
        {
            var chip = (FrameworkElement)FindElement("btnThemeChip");
            var dpi = VisualTreeHelper.GetDpi(this).DpiScaleY;
            double end = PointToScreen(new Point(0, ActualHeight)).Y;
            if (WindowState == WindowState.Maximized)
            {
                var on = System.Windows.Forms.Screen.FromHandle(new System.Windows.Interop.WindowInteropHelper(this).Handle);
                end = Math.Min(end, (WindowStyle == WindowStyle.None ? on.Bounds : on.WorkingArea).Bottom);
            }
            return new[] { chip.TranslatePoint(new Point(0, 0), strip).Y - 1, (end - chip.PointToScreen(new Point(0, chip.ActualHeight)).Y) / dpi };
        }

        /// <summary>The tab strip: its arrows, how far it is scrolled, the room before it, and the active tab in it.</summary>
        private Dictionary<string, object> TabRowShown()
        {
            var sv = (System.Windows.Controls.ScrollViewer)FindElement("tabScroller");
            var pin = (FrameworkElement)FindElement("libraryPinHost");
            var at = new Dictionary<string, object> {
                { "left", ((UIElement)FindElement("btnTabScrollLeft")).Visibility.ToString() }, { "right", ((UIElement)FindElement("btnTabScrollRight")).Visibility.ToString() },
                { "offset", sv.HorizontalOffset }, { "view", sv.ViewportWidth }, { "gap", sv.TranslatePoint(new Point(0, 0), pin).X - pin.ActualWidth } };
            if (_activeTabIndex >= 0 && _activeTabIndex < _tabChips.Count)
            {
                double x = _tabChips[_activeTabIndex].TranslatePoint(new Point(0, 0), sv).X;
                at["activeFrom"] = x; at["activeTo"] = x + _tabChips[_activeTabIndex].ActualWidth;
                at["nameNeeds"] = TabNameWidth(ActiveTab().Title, true); at["nameRoom"] = _tabRoomBuilt.X; at["othersRoom"] = _tabRoomBuilt.Y;
            }
            return at;
        }

        /// <summary>Where the last button on the command row ends, against the status bar's edges.</summary>
        private double RowEnd(UIElement strip)
        {
            double end = 0;
            foreach (string n in new[] { "grpMode", "grpLayout" })
            {
                var g = (FrameworkElement)FindElement(n);
                if (g.IsVisible) end = Math.Max(end, g.TranslatePoint(new Point(g.ActualWidth, 0), strip).X);
            }
            return end;
        }

        /// <summary>A real click: a Cancel button closes its window, which the Click event alone does not do.</summary>
        private static void DebugPress(System.Windows.Controls.Button b)
        {
            typeof(System.Windows.Controls.Primitives.ButtonBase).GetMethod("OnClick", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic).Invoke(b, null);
        }

        private static string DebugMenuPress(System.Windows.Controls.ItemsControl menu, string name)
        {
            foreach (object o in menu.Items)
            {
                var mi = o as System.Windows.Controls.MenuItem;
                if (mi == null) continue;
                if (Convert.ToString(mi.Header).Replace("_", "") == name)
                {
                    mi.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.MenuItem.ClickEvent, mi));
                    return "yes";
                }
                var grid = mi.Header as System.Windows.Controls.Grid;
                if (grid != null)
                    foreach (UIElement c in grid.Children)
                    {
                        var steps = c as System.Windows.Controls.StackPanel;
                        if (steps == null) continue;
                        foreach (UIElement s in steps.Children)
                        {
                            var b = s as System.Windows.Controls.Button;
                            if (b == null || System.Windows.Automation.AutomationProperties.GetName(b) != name) continue;
                            if (!b.IsEnabled) return "disabled";
                            b.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent, b));
                            return "yes";
                        }
                    }
                if (mi.HasItems)
                {
                    string inside = DebugMenuPress(mi, name);
                    if (inside != "missing") return inside;
                }
            }
            return "missing";
        }

        private int _debugFolderOpens;

        /// <summary>
        /// --debug only: Settings (TypoZen_Settings.cs). "settings_open" opens the real window,
        /// "settings_press:&lt;name&gt;" clicks the switch with that name if it is not locked,
        /// "settings_button:&lt;name&gt;" presses a button that opens a dialog, "settings_child_close"
        /// closes that dialog,
        /// "settings_click_outside" sends the main window what Windows sends for a click on it,
        /// "settings_render:&lt;png&gt;" draws the window, "settings_close" closes it, and
        /// "settings" lists its switches. Into window.__tzMenu (tests/settings-app.mjs).
        /// </summary>
        private void DebugSettings(string arg)
        {
            string clicked = "", failed = "";
            var rows = new List<object>();
            try
            {
                if (arg == "settings_open")
                    // It stays open until closed: opened behind this call, reported once it is up.
                    Dispatcher.BeginInvoke(new Action(ShowSettings), DispatcherPriority.Normal);
                else if (arg == "settings_child_close") { if (_settingsWindow != null) foreach (Window w in _settingsWindow.OwnedWindows) w.Close(); }
                else if (arg.StartsWith("settings_button:", StringComparison.Ordinal))
                {
                    foreach (var b in DebugFind<System.Windows.Controls.Button>(_settingsWindow))
                    {
                        if (System.Windows.Automation.AutomationProperties.GetName(b) != arg.Substring("settings_button:".Length)) continue;
                        clicked = "yes";
                        var press = b;      // its dialog stays open until closed, as above
                        Dispatcher.BeginInvoke(new Action(() => DebugPress(press)), DispatcherPriority.Normal);
                    }
                }
                else if (arg == "settings_esc")
                {
                    if (_settingsWindow != null)
                        _settingsWindow.RaiseEvent(new System.Windows.Input.KeyEventArgs(System.Windows.Input.Keyboard.PrimaryDevice, PresentationSource.FromVisual(_settingsWindow), 0, System.Windows.Input.Key.Escape) { RoutedEvent = System.Windows.Input.Keyboard.KeyDownEvent });
                }
                else if (arg == "settings_click_outside")
                    clicked = SendMessage(new System.Windows.Interop.WindowInteropHelper(this).Handle, 0x0020, IntPtr.Zero, new IntPtr(unchecked((int)0x0201FFFE))) == new IntPtr(1) ? "taken" : "left";
                else if (arg == "settings_close") { if (_settingsWindow != null) _settingsWindow.Close(); }
                else if (_settingsWindow != null)
                {
                    if (arg.StartsWith("settings_press:", StringComparison.Ordinal))
                    {
                        clicked = "missing";
                        foreach (var box in DebugFind<System.Windows.Controls.CheckBox>(_settingsWindow))
                        {
                            if (System.Windows.Automation.AutomationProperties.GetName(box) != arg.Substring("settings_press:".Length)) continue;
                            clicked = box.IsEnabled ? "yes" : "locked";
                            if (!box.IsEnabled) break;
                            box.IsChecked = box.IsChecked != true;      // what a click does first
                            box.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent, box));
                            break;
                        }
                    }
                    // The last entry of the dictionary list, by "arrow" (list closed), "enter" or "click" (list
                    // open). Counts instead of opening File Explorer.
                    if (arg.StartsWith("settings_dictionary_last:", StringComparison.Ordinal))
                    {
                        _openDictionariesFolder = () => _debugFolderOpens++;
                        foreach (var pick in DebugFind<System.Windows.Controls.ComboBox>(_settingsWindow))
                        {
                            string how = arg.Substring("settings_dictionary_last:".Length);
                            Action<System.Windows.Input.Key> press = k =>
                            {
                                foreach (var ev in new[] { System.Windows.Input.Keyboard.PreviewKeyDownEvent, System.Windows.Input.Keyboard.KeyDownEvent })
                                    pick.RaiseEvent(new System.Windows.Input.KeyEventArgs(System.Windows.Input.Keyboard.PrimaryDevice, PresentationSource.FromVisual(pick), 0, k) { RoutedEvent = ev });
                            };
                            if (how == "arrow") { press(System.Windows.Input.Key.End); continue; }
                            pick.IsDropDownOpen = true;
                            pick.UpdateLayout();
                            Dispatcher.Invoke(new Action(() => { }), DispatcherPriority.Input);     // the list is laid out
                            if (how == "enter") { press(System.Windows.Input.Key.End); press(System.Windows.Input.Key.Return); }
                            else { pick.SelectedIndex = pick.Items.Count - 1; pick.IsDropDownOpen = false; }    // a click chooses, then closes
                        }
                    }
                    if (arg.StartsWith("settings_render:", StringComparison.Ordinal))
                    {
                        var dpi = VisualTreeHelper.GetDpi(_settingsWindow);
                        using (var bmp = RenderToGdi(_settingsWindow, (int)Math.Ceiling(_settingsWindow.ActualWidth * dpi.DpiScaleX), (int)Math.Ceiling(_settingsWindow.ActualHeight * dpi.DpiScaleY), dpi))
                            bmp.Save(arg.Substring("settings_render:".Length), System.Drawing.Imaging.ImageFormat.Png);
                    }
                    foreach (var box in DebugFind<System.Windows.Controls.CheckBox>(_settingsWindow))
                        rows.Add(new Dictionary<string, object> { { "name", System.Windows.Automation.AutomationProperties.GetName(box) },
                            { "on", box.IsChecked == true }, { "locked", !box.IsEnabled } });
                    foreach (var pick in DebugFind<System.Windows.Controls.ComboBox>(_settingsWindow))
                        rows.Add(new Dictionary<string, object> { { "name", System.Windows.Automation.AutomationProperties.GetName(pick) },
                            { "value", Convert.ToString(pick.SelectedItem) }, { "count", pick.Items.Count },
                            { "last", Convert.ToString(pick.Items[pick.Items.Count - 1]) } });
                }
            }
            catch (Exception ex) { failed = ex.ToString(); }
            double hidden = 0;
            if (_settingsWindow != null)
                foreach (var sv in DebugFind<System.Windows.Controls.ScrollViewer>(_settingsWindow)) hidden = Math.Max(hidden, sv.ScrollableHeight);
            var over = new List<string>();
            if (_settingsWindow != null) foreach (Window w in _settingsWindow.OwnedWindows) if (w.IsVisible) over.Add(w.Title);
            string json = Json.Text(new Dictionary<string, object> {
                { "clicked", clicked }, { "failed", failed }, { "over", over }, { "open", _settingsWindow != null && _settingsWindow.IsVisible }, { "rows", rows },
                { "hidden", hidden }, { "folderOpens", _debugFolderOpens }, { "canMinimise", _settingsWindow != null && _settingsWindow.ResizeMode != ResizeMode.NoResize },
                { "statusBar", ((UIElement)FindElement("statusBar")).IsVisible },
                { "sidebarTip", Convert.ToString(((FrameworkElement)FindElement("btnToggleSidebar")).ToolTip) } });
            try { _webView.CoreWebView2.ExecuteScriptAsync("window.__tzMenu = " + json + ";"); } catch (Exception fault) { Fault.Report(fault); }
        }

        private static IEnumerable<T> DebugFind<T>(DependencyObject root) where T : DependencyObject
        {
            for (int i = 0; i < VisualTreeHelper.GetChildrenCount(root); i++)
            {
                var c = VisualTreeHelper.GetChild(root, i);
                if (c is T) yield return (T)c;
                foreach (var d in DebugFind<T>(c)) yield return d;
            }
        }

        private static System.Drawing.Bitmap RenderToGdi(Visual v, int pxW, int pxH, DpiScale dpi)
        {
            var rtb = new RenderTargetBitmap(pxW, pxH, 96 * dpi.DpiScaleX, 96 * dpi.DpiScaleY, PixelFormats.Pbgra32);
            rtb.Render(v);
            var enc = new PngBitmapEncoder();
            enc.Frames.Add(BitmapFrame.Create(rtb));
            var ms = new MemoryStream();
            enc.Save(ms);
            ms.Position = 0;
            return new System.Drawing.Bitmap(ms);
        }
    }
}
