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
    /// itself, for UI review on the hidden desktop (tests/ux-tour-app.mjs). PrintWindow
    /// cannot do it there: the WebView pages come out but every WPF pixel is black, in all
    /// four modes (measured 2026-12-06). The WPF chrome is rendered with RenderTargetBitmap
    /// and each visible WebView is laid into its place from its own CapturePreviewAsync.
    /// Menus are not captured: on the hidden desktop WPF opens no popup at all, through
    /// IsSubmenuOpen or the template's Popup.
    /// </summary>
    public partial class TypoZenWindow
    {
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
                                      "mViewColumn1", "mViewColumn2", "mViewScroll", "mViewPages", "mCloseTab", "mGoToPage", "menuEdit", "mSavePdfPages" })
            {
                var mi = FindElement(n) as System.Windows.Controls.MenuItem;
                sb.Append('"').Append(n).Append("\":");
                if (mi == null) sb.Append("null,");
                else sb.Append("{\"checked\":").Append(mi.IsChecked ? "true" : "false")
                       .Append(",\"enabled\":").Append(mi.IsEnabled ? "true" : "false").Append("},");
            }
            sb.Append("\"tabs\":").Append(_tabs.Count).Append(',');
            sb.Append("\"library\":").Append(_librarySurfaceVisible ? "true" : "false").Append('}');
            try { _webView.CoreWebView2.ExecuteScriptAsync("window.__tzMenu = " + sb + ";"); } catch { }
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
            var js = new System.Web.Script.Serialization.JavaScriptSerializer();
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
                Dispatcher.BeginInvoke(new Action(() => DebugRecentReport(clicked, js)), DispatcherPriority.Background);
                return;
            }
            DebugRecentReport(clicked, js);
        }

        private void DebugRecentReport(string clicked, System.Web.Script.Serialization.JavaScriptSerializer js)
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
            string json = js.Serialize(new Dictionary<string, object> { { "clicked", clicked }, { "rows", rows } });
            try { _webView.CoreWebView2.ExecuteScriptAsync("window.__tzMenu = " + json + ";"); } catch { }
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
