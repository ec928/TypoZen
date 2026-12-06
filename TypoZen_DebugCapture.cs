using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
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
