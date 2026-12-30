using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// Coordinates passing the single live _webViewPanel baton between the main TypoZenWindow
    /// and independent DetachedTabWindow peer frames.
    ///
    /// Separation invariants:
    /// - Main window owns its own geometry (_prefs.IsTwoCol/_prefs.IsCode), its own theme,
    ///   and its docked tab prefix _tabs[0 .. D-1].
    /// - Each DetachedTabWindow owns its own bounds, its own theme, and its single DocTab
    ///   sitting in _tabs[D .. N-1].
    /// - Loading, theming, or switching in one window never mutates another window's theme or bounds.
    /// </summary>
    public partial class TypoZenWindow
    {
        private MainSurfaceHost _mainHost;
        private IDocSurfaceHost _currentHost;
        private DocTab _lastDockedTab;

        private bool _holdWake;
        private bool _detaching;
        private SurfacePicture _leftPicture;    // of the tab LeaveTab has just left, for MoveSurface

        private void InitMainSurfaceHost(Border container)
        {
            var bg = (container.Background as SolidColorBrush)
                ?? (this.Background as SolidColorBrush)
                ?? Brushes.Black;
            _mainHost = new MainSurfaceHost(this, container, bg, _currentThemeBg,
                onWake: () => ShowHost(_mainHost),
                onRevealed: NudgeActiveWebViewBounds);
            _currentHost = _mainHost;
        }

        /// <summary>Number of tabs currently docked in the main window's strip (always _tabs[0 .. D-1]).</summary>
        private int DockedTabCount()
        {
            int n = 0;
            for (int i = 0; i < _tabs.Count; i++)
                if (_tabs[i].DetachedHost == null) n++;
            return n;
        }

        /// <summary>
        /// The keyboard is in a detached window. The menus, their underlines, full screen and Zen are the main
        /// window's: the functions that work them ask this, so no key reaches them from here, by the page or not.
        /// </summary>
        private bool IsAnyDetachedWindowActive()
        {
            for (int i = 0; i < _tabs.Count; i++)
            {
                var w = _tabs[i].DetachedHost;
                if (w != null && w.IsActive) return true;
            }
            return false;
        }

        private bool IsActiveTabDetached()
        {
            var tab = ActiveTab();
            return tab != null && tab.DetachedHost != null;
        }

        private IDocSurfaceHost HostOf(DocTab tab)
        {
            return (tab != null && tab.DetachedHost != null)
                ? (IDocSurfaceHost)tab.DetachedHost
                : _mainHost;
        }

        /// <summary>
        /// The tab a window shows, or goes back to when it is clicked: a detached window's own; the main
        /// window's active tab or, while that is a detached one, the docked tab it showed last.
        /// </summary>
        private DocTab TabOn(IDocSurfaceHost host)
        {
            if (host != _mainHost) return _tabs.Find(t => t.DetachedHost == host);
            return IsActiveTabDetached() ? PickNextDockedTab() : ActiveTab();
        }

        private Window ActiveHostWindow()
        {
            return _currentHost != null && _currentHost.Window != null ? _currentHost.Window : this;
        }

        private void NoteDockedTabShown(DocTab tab)
        {
            if (tab != null && tab.DetachedHost == null) _lastDockedTab = tab;
        }

        private int EffectiveTabColumns(DocTab tab)
        {
            if (tab == null) return 1;
            if (IsBookTab(tab)) FillBookColumns(tab);
            return tab.Columns == 2 && tab.ViewMode != "source" ? 2 : 1;
        }

        /// <summary>
        /// Reconcile the MAIN window's own saved geometry for a docked tab directly against
        /// (_prefs.IsTwoCol, _prefs.IsCode) — completely independent of whatever _viewColumns
        /// a detached window last reported.
        /// </summary>
        private void SyncMainWindowGeometryFor(DocTab tab, bool forceColumns)
        {
            if (tab == null || tab.DetachedHost != null) return;
            int cols = EffectiveTabColumns(tab);
            FitWindowToTab(cols, restored: forceColumns);
        }

        private DocTab PickNextDockedTab(DocTab excluding = null)
        {
            if (_lastDockedTab != null && _lastDockedTab != excluding
                && _lastDockedTab.DetachedHost == null && _tabs.Contains(_lastDockedTab))
                return _lastDockedTab;
            int idx = excluding != null ? _tabs.IndexOf(excluding) : -1;
            if (idx >= 0)
            {
                for (int i = idx + 1; i < _tabs.Count; i++)
                    if (_tabs[i] != excluding && _tabs[i].DetachedHost == null) return _tabs[i];
                for (int i = idx - 1; i >= 0; i--)
                    if (_tabs[i] != excluding && _tabs[i].DetachedHost == null) return _tabs[i];
            }
            for (int i = 0; i < _tabs.Count; i++)
                if (_tabs[i] != excluding && _tabs[i].DetachedHost == null) return _tabs[i];
            return null;
        }

        private DocTab EnsureAtLeastOneDockedTab(DocTab excluding = null)
        {
            DocTab found = PickNextDockedTab(excluding);
            if (found != null) return found;
            return AddTab();
        }

        private HostChromePalette BuildPaletteFromTheme(ThemeInfo t)
        {
            if (t == null) t = _chromeTheme;
            if (t != null)
            {
                try
                {
                    var conv = new BrushConverter();
                    var bg = (SolidColorBrush)conv.ConvertFromString(t.Bg); bg.Freeze();
                    var tx = (SolidColorBrush)conv.ConvertFromString(t.Tx); tx.Freeze();
                    var hi = (SolidColorBrush)conv.ConvertFromString(t.Hi); hi.Freeze();
                    bool isLight = IsColorLight(t.Bg);
                    var border = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Bg, isLight ? -0.15f : 0.15f)); border.Freeze();
                    var popupBg = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Bg, isLight ? 0.03f : 0.06f)); popupBg.Freeze();
                    var muted = new SolidColorBrush(DialogTheme.Quiet(tx.Color, bg.Color, 0.68)); muted.Freeze();
                    var tc = tx.Color;
                    var hover = new SolidColorBrush(Color.FromArgb(isLight ? (byte)0x10 : (byte)0x16, tc.R, tc.G, tc.B)); hover.Freeze();
                    var pressed = new SolidColorBrush(Color.FromArgb(isLight ? (byte)0x1A : (byte)0x22, tc.R, tc.G, tc.B)); pressed.Freeze();
                    var selColor = hi.Color;
                    selColor.A = (byte)Math.Round(255 * DialogTheme.SelectedAlpha(bg.Color, selColor));
                    var selected = new SolidColorBrush(selColor); selected.Freeze();
                    var c = bg.Color;
                    var tabBg = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Bg, isLight ? -0.06f : 0.08f)); tabBg.Freeze();
                    // A little less than the tab you are in: a lift, under the pointer.
                    var tabHover = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Bg, isLight ? -0.04f : 0.05f)); tabHover.Freeze();
                    return new HostChromePalette
                    {
                        Bg = bg,
                        TabBg = tabBg,
                        TabHover = tabHover,
                        Accent = hi,
                        PopupBg = popupBg,
                        Text = tx,
                        MutedText = muted,
                        Border = border,
                        Hover = hover,
                        Pressed = pressed,
                        Selected = selected,
                        GdiBg = System.Drawing.Color.FromArgb(c.A, c.R, c.G, c.B),
                        Theme = t
                    };
                }
                catch (Exception fault) { Fault.Report(fault); }
            }
            var fallbackBg = (this.Background as SolidColorBrush) ?? Brushes.Black;
            var fallbackTx = (this.Foreground as SolidColorBrush) ?? Brushes.White;
            return new HostChromePalette
            {
                Bg = fallbackBg,
                TabBg = _tabLook.TabBg,
                TabHover = _tabLook.TabHover,
                Accent = _tabLook.Accent,
                PopupBg = fallbackBg,
                Text = fallbackTx,
                MutedText = _tabLook.MutedText,
                Border = _tabLook.Border,
                Hover = TryFindResource("TzSubtleHoverBrush") as SolidColorBrush,
                Pressed = TryFindResource("TzSubtlePressedBrush") as SolidColorBrush,
                Selected = _modeSourceBg,
                GdiBg = _currentThemeBg
            };
        }

        /// <summary>A right-click menu in the colours of the detached window it opens in.</summary>
        private static void ApplyPaletteToMenu(ContextMenu cm, HostChromePalette p)
        {
            cm.Resources[SystemColors.MenuBrushKey] = p.Bg;
            cm.Resources[SystemColors.MenuBarBrushKey] = p.Bg;
            cm.Resources[SystemColors.MenuTextBrushKey] = p.Text;
            cm.Resources[SystemColors.ControlTextBrushKey] = p.Text;
            cm.Resources[SystemColors.ActiveBorderBrushKey] = p.Border;
            cm.Resources["TzPopupBgBrush"] = p.PopupBg ?? p.Bg;
            cm.Resources["TzHairlineBorderBrush"] = p.Border;
            cm.Resources["TzTextBrush"] = p.Text;
            cm.Resources["TzMutedTextBrush"] = p.MutedText;
            if (p.Selected != null) cm.Resources["TzSelectedBrush"] = p.Selected;
            cm.Background = p.PopupBg ?? p.Bg;
            cm.Foreground = p.Text;
            cm.BorderBrush = p.Border;
        }

        private ThemeInfo ThemeForTab(DocTab tab)
        {
            try
            {
                if (tab == null || _themesList == null || _themesList.Count == 0) return _chromeTheme;
                int idx = ThemeIndexOf(LoadHostPrefs().For(GetDocType(tab.FilePath)));
                if (idx >= 0 && idx < _themesList.Count) return _themesList[idx];
            }
            catch (Exception fault) { Fault.Report(fault); }
            return _chromeTheme;
        }

        /// <summary>
        /// Called from MsgLoadDone and MsgStats to reveal an off-clipped WebView once the
        /// incoming tab's DOM is mounted and Chromium has composited its frame.
        /// </summary>
        private bool _awaitingLoadDone;

        private void NotifySurfacePainted(bool fromLoadDone)
        {
            if (_currentHost == null || !_currentHost.Surface.IsRevealPending) return;
            if (!fromLoadDone && _awaitingLoadDone) return;
            _currentHost.Surface.ScheduleRevealAfterFrame();
            if (_activeSnapshotClean) SendMsg("cmd:watch_surface_dirty");
        }

        private bool _activeSnapshotClean;
        private void MarkActiveSnapshotDirty() { _activeSnapshotClean = false; }

        private string CurrentHostThemeKey()
        {
            var detached = _currentHost as DetachedTabWindow;
            ThemeInfo t = detached != null && detached.Palette != null ? detached.Palette.Theme : _chromeTheme;
            return t == null ? "" : (t.Bg + "|" + t.Tx + "|" + t.Hi);
        }

        // ---- The page goes to another window -------------------------------------------

        /// <summary>
        /// The one way it does: from ShowTab, or with the document it shows when a tab is detached or docked. All in
        /// one step, with nothing waited for, so the active tab and what is on the page never differ.
        /// </summary>
        /// <param name="sameDocument">It stays on the page, so nothing has to be covered until another is drawn.</param>
        private void MoveSurface(IDocSurfaceHost target, bool sameDocument = false)
        {
            if (target == null || target == _currentHost || _webViewPanel == null) return;
            DocTab left = TabOn(_currentHost);
            // None when its own document goes: the picture would be of that one.
            _currentHost.Surface.ShowFrozen(sameDocument ? null : _leftPicture, left != null ? left.Title : "");
            _leftPicture = null;
            _currentHost = target;
            _bottomHover = false;
            DocTab incoming = ActiveTab();
            SurfacePicture prevPic = target.Surface.LastPicture;
            bool useCoverPic = !sameDocument && prevPic != null && incoming != null && prevPic.TabId == incoming.Id;
            _activeSnapshotClean = useCoverPic
                && (incoming.Kind == DocKind.Engine || incoming.Kind == DocKind.Book);
            // Send zen / scrubber / statusbar changes before SetParent so the renderer
            // starts switching out of toolbar padding in parallel with the HWND handoff.
            TellPageWhatShows();
            UpdateChromeWatch();
            try
            {
                WebView2 wv = ActiveSurfaceView();
                var prevSize = (wv != null && wv.IsHandleCreated) ? wv.Size : System.Drawing.Size.Empty;
                int pxW, pxH;
                TargetHostPixels(target.Window, out pxW, out pxH);
                System.Drawing.Color coverBg = BuildPaletteFromTheme(ThemeForTab(incoming)).GdiBg;
                target.Surface.AttachWebViewPanel(_webViewPanel, coverUntilPainted: !sameDocument,
                    fallbackPxW: pxW, fallbackPxH: pxH, useLastPicture: useCoverPic, coverBg: coverBg);
                _webViewPanel.PerformLayout();
                // Only nudge when bounds stayed identical (same-size SetParent needs a compositor
                // wake); when the host already resized the WebView, w-1 -> w just forces two extra
                // full relayouts.
                if (wv == null || !wv.IsHandleCreated || wv.Size == prevSize) NudgeActiveWebViewBounds();
            }
            catch (Exception fault) { Fault.Report(fault); }

            var detached = target as DetachedTabWindow;
            var main = Background as SolidColorBrush;
            if (detached != null) SetPageBackground(detached.Palette.GdiBg);
            else if (main != null) SetPageBackground(System.Drawing.Color.FromArgb(main.Color.A, main.Color.R, main.Color.G, main.Color.B));

            // Not in front yet when it was not a click that asked: Ctrl+Tab, a file opened from Explorer.
            try
            {
                Window w = target.Window;
                // A tab closed in its own window leaves a minimized main window as it is.
                if (left != null || sameDocument) RestoreIfMinimized(w);
                if (!w.IsActive && w.WindowState != WindowState.Minimized) w.Activate();
            }
            catch (Exception fault) { Fault.Report(fault); }
            // At once, so that nothing typed is lost.
            KeyboardToPageWhenFree();
        }

        /// <summary>The colour behind the page, until it paints its own.</summary>
        private void SetPageBackground(System.Drawing.Color colour)
        {
            _currentThemeBg = colour;
            if (_webViewPanel != null) _webViewPanel.BackColor = colour;
            if (_webView == null) return;
            _webView.BackColor = colour;
            try { _webView.DefaultBackgroundColor = colour; } catch (Exception fault) { Fault.Report(fault); }
        }

        private void TargetHostPixels(Window w, out int pxW, out int pxH)
        {
            var dpi = w != null ? VisualTreeHelper.GetDpi(w) : new DpiScale(1, 1);
            double dw = w != null && w.ActualWidth > 100 ? w.ActualWidth : 900;
            double dh = w != null && w.ActualHeight > 100 ? w.ActualHeight : 700;
            pxW = (int)Math.Round(dw * (dpi.DpiScaleX > 0 ? dpi.DpiScaleX : 1.0));
            pxH = (int)Math.Round(dh * (dpi.DpiScaleY > 0 ? dpi.DpiScaleY : 1.0));
        }

        private void NudgeActiveWebViewBounds()
        {
            try
            {
                WebView2 wv = ActiveSurfaceView();
                if (wv == null || !wv.IsHandleCreated) return;
                var b = wv.Bounds;
                if (b.Width > 2 && b.Height > 2)
                {
                    wv.SetBounds(b.X, b.Y, b.Width - 1, b.Height);
                    wv.SetBounds(b.X, b.Y, b.Width, b.Height);
                }
                wv.PerformLayout();
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// Reuse the active host's last captured picture when the tab, viewport size, theme, and
        /// zoom have not changed and the user did not interact with the page (e.g. quick cross-window
        /// reference switches). Falls back to a fresh CapturePreviewAsync otherwise.
        /// </summary>
        private SurfacePicture CaptureOrReusePicture()
        {
            if (_activeSnapshotClean && _currentHost != null)
            {
                SurfacePicture cached = _currentHost.Surface.LastPicture;
                DocTab cur = ActiveTab();
                WebView2 wv = ActiveSurfaceView();
                if (cached != null && cur != null && cached.TabId == cur.Id
                    && (cur.Kind == DocKind.Engine || cur.Kind == DocKind.Book)
                    && wv != null && wv.IsHandleCreated && wv.Width > 0 && wv.Height > 0)
                {
                    var dpi = VisualTreeHelper.GetDpi(ActiveHostWindow());
                    double dipW = wv.Width / dpi.DpiScaleX, dipH = wv.Height / dpi.DpiScaleY;
                    if (Math.Abs(dipW - cached.DipW) <= 1.5 && Math.Abs(dipH - cached.DipH) <= 1.5
                        && string.Equals(cached.ThemeKey, CurrentHostThemeKey(), StringComparison.Ordinal)
                        && Math.Abs(wv.ZoomFactor - cached.ZoomFactor) < 0.001)
                    {
                        return cached;
                    }
                }
            }
            return TakePicture();
        }

        /// <summary>The page as it looks now. Null when it does not answer in time: its window then shows the name.</summary>
        private SurfacePicture TakePicture()
        {
            WebView2 wv = ActiveSurfaceView();
            if (wv == null || wv.CoreWebView2 == null || !wv.IsHandleCreated || wv.Width <= 0 || wv.Height <= 0) return null;
            var dpi = VisualTreeHelper.GetDpi(ActiveHostWindow());
            double dipW = wv.Width / dpi.DpiScaleX, dipH = wv.Height / dpi.DpiScaleY;
            DocTab cur = ActiveTab();
            int tabId = cur != null ? cur.Id : 0;
            string themeKey = CurrentHostThemeKey();
            double zoom = wv.ZoomFactor;
            var ms = new MemoryStream();
            return WaitOnPage(() => wv.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, ms).ContinueWith(t =>
            {
                t.Wait();       // it has ended: this only hands on what went wrong
                ms.Position = 0;
                var bmp = new BitmapImage();
                bmp.BeginInit();
                bmp.CacheOption = BitmapCacheOption.OnLoad;
                bmp.StreamSource = ms;
                bmp.EndInit();
                bmp.Freeze();
                return new SurfacePicture { Bitmap = bmp, Png = ms.ToArray(), DipW = dipW, DipH = dipH, TabId = tabId, ThemeKey = themeKey, ZoomFactor = zoom };
            }, TaskScheduler.Default), PictureTimeoutMs, "picture");
        }
        private const int PictureTimeoutMs = 500;

        // ---- Detach & Re-dock ----------------------------------------------------------

        private void DetachTab(DocTab tab, Point? cursorScreenPx = null)
        {
            if (tab == null || tab.DetachedHost != null || _mainHost == null) return;
            if (WaitsItsTurn(Tuple.Create("detach", tab), () => DetachTab(tab, cursorScreenPx))) return;
            if (!_tabs.Contains(tab) || tab.DetachedHost != null) return;

            // The Library is the main window's, and is over the active tab: that one would have taken it along.
            if (_librarySurfaceVisible) CloseLibrary(disposeWebView: false);

            bool live = tab == ActiveTab();
            Rect place = PlaceForDetached(tab, live, cursorScreenPx);
            _lastDockedTab = EnsureAtLeastOneDockedTab(excluding: tab);

            DetachedTabWindow win = CreateDetachedWindowFor(tab, BuildPaletteFromTheme(live ? _chromeTheme : ThemeForTab(tab)), place);
            tab.DetachedHost = win;
            // Docked tabs stay contiguous in _tabs[0 .. D-1]; detached tabs sit at _tabs[D .. N-1].
            MoveTabInList(tab, _tabs.Count - 1);
            if (!live) win.Surface.ShowFrozen(null, tab.Title);
            // Suppress HostActivated (WakeSoon + CheckAllEngineTabsDisk) while bringing up the
            // detached frame and moving the live surface into it in the same tick.
            _detaching = true;
            try
            {
                win.Show();
                // The tab on screen goes across as it is, with nothing loaded again.
                if (live) MoveSurface(win, sameDocument: true);
            }
            finally { _detaching = false; }
            RebuildTabStrip();
            if (!live) SwitchToTab(_tabs.IndexOf(tab));
            if (cursorScreenPx.HasValue)
            {
                var ignored = Dispatcher.BeginInvoke(new Action(() => win.StartNativeTitleDragIfMouseDown()),
                    DispatcherPriority.Input);
            }
        }

        private DetachedTabWindow CreateDetachedWindowFor(DocTab tab, HostChromePalette palette, Rect place)
        {
            var capStyle = TryFindResource("CaptionButtonStyle") as Style;
            var closeStyle = TryFindResource("CloseCaptionButtonStyle") as Style;
            var win = new DetachedTabWindow(tab.Title, palette, capStyle, closeStyle, NudgeActiveWebViewBounds);
            win.WindowStartupLocation = WindowStartupLocation.Manual;
            win.Left = place.Left;
            win.Top = place.Top;
            win.Width = place.Width;
            win.Height = place.Height;

            win.SizeChanged += (s, e) => RefreshDetachedTab(tab);
            win.Activated += (s, e) => HostActivated(win);
            win.WakeRequested += () => ShowHost(win);
            foreach (Button b in win.LeavingButtons) HoldsWake(b, win);
            win.DockRequested += () => RedockTab(tab, null);
            win.CloseTabRequested += () =>
            {
                int idx = _tabs.IndexOf(tab);
                if (idx >= 0) CloseTabAt(idx);
            };
            win.ChromeKeyDown += e => { if (!e.Handled) TypoZenWindow_KeyDown(this, e); };
            win.WindowMoveHover += pt => HandleDetachedMoveHover(win, pt);
            win.WindowMoveEnded += (pt, moved) => HandleDetachedMoveEnded(tab, pt, moved);
            win.Closed += (s, e) => ClearRedockDropMarker();        // closed while it was held over the tabs
            return win;
        }

        /// <summary>
        /// Size a detached window for the tab it will hold: for the live tab, match the main
        /// window's content height (subtracting toolbar + status bar chrome that the detached
        /// frame does not carry) so the page moves across without re-breaking lines; for a
        /// background tab, use that tab's own saved column/code geometry when known.
        /// </summary>
        private Rect PlaceForDetached(DocTab tab, bool live, Point? cursorScreenPx)
        {
            Rect from = WindowState == WindowState.Normal ? new Rect(Left, Top, ActualWidth, ActualHeight) : RestoreBounds;
            Rect wa = WorkAreaOfWindow(cursorScreenPx.HasValue
                ? WinForms.Screen.FromPoint(new System.Drawing.Point((int)cursorScreenPx.Value.X, (int)cursorScreenPx.Value.Y)) : null);
            // DetachedTabWindow vertical frame: TabGap (4) + bottom inset (6) + titleBar (27) - contentFrame top overlap (1) = 36.
            const double detachedFrameH = TabGap + 6 + CaptionHeightExpanded - 1;
            double extraChromeH = 0;
            var wvc = FindElement("webViewContainer") as FrameworkElement;
            if (WindowState == WindowState.Normal && wvc != null && wvc.ActualHeight > 100)
                extraChromeH = Math.Max(0, ActualHeight - wvc.ActualHeight - detachedFrameH);
            else
            {
                var tb = FindElement("topToolbar") as FrameworkElement;
                if (tb != null && tb.Visibility == Visibility.Visible) extraChromeH += tb.ActualHeight;
                var sb = FindElement("statusBar") as FrameworkElement;
                if (sb != null && sb.Visibility == Visibility.Visible) extraChromeH += sb.ActualHeight;
            }

            double rawW = from.Width, rawH = from.Height;
            if (!live && tab != null)
            {
                int cols = EffectiveTabColumns(tab);
                bool isCode = IsCodePath(tab.FilePath);
                Rect? saved = _prefs.ColumnRect(cols == 2, isCode);
                if (saved.HasValue && saved.Value.Width >= 360 && saved.Value.Height >= 260)
                {
                    rawW = saved.Value.Width;
                    rawH = saved.Value.Height;
                }
            }
            double w = Math.Min(rawW, wa.Width);
            double h = Math.Min(Math.Max(260, rawH - extraChromeH), wa.Height);
            if (cursorScreenPx.HasValue)
            {
                var dpi = VisualTreeHelper.GetDpi(this);
                double left = cursorScreenPx.Value.X / dpi.DpiScaleX - 40;
                double top = cursorScreenPx.Value.Y / dpi.DpiScaleY - 20;
                // Under the pointer, so part of it may be off the screen; its tab is not.
                return new Rect(Math.Max(wa.Left, Math.Min(left, wa.Right - 180)), Math.Max(wa.Top, Math.Min(top, wa.Bottom - 48)), w, h);
            }
            return new Rect(Math.Max(wa.Left, Math.Min(from.Left + 36, wa.Right - w)), Math.Max(wa.Top, Math.Min(from.Top + 36, wa.Bottom - h)), w, h);
        }

        private void RedockTab(DocTab tab, int? insertSlot)
        {
            if (tab == null || tab.DetachedHost == null) return;
            if (WaitsItsTurn(Tuple.Create("redock", tab), () => RedockTab(tab, insertSlot))) return;
            if (!_tabs.Contains(tab) || tab.DetachedHost == null) return;

            ClearRedockDropMarker();
            DetachedTabWindow win = tab.DetachedHost;
            int dockedCount = DockedTabCount();
            int targetIdx = insertSlot.HasValue
                ? Math.Max(0, Math.Min(dockedCount, insertSlot.Value))
                : dockedCount;

            tab.DetachedHost = null;
            MoveTabInList(tab, targetIdx);

            if (_currentHost == win)
            {
                // Its document is on the page: it goes back with it, with nothing loaded again.
                MoveSurface(_mainHost, sameDocument: true);
                NoteDockedTabShown(tab);
                win.ForceClose();
                SyncMainWindowGeometryFor(tab, forceColumns: true);
                ApplyThemeChrome(ThemeForTab(tab));
                RebuildTabStrip();
            }
            else
            {
                win.ForceClose();
                RebuildTabStrip();
                SwitchToTab(_tabs.IndexOf(tab));
            }
        }

        // ---- Waking a window (click, mouse-wheel, Alt+Tab; never hover) ----------------

        /// <summary>
        /// The press now being handled is on something that must not bring its window's document up: a tab, its x,
        /// Minimize, Dock, Close. The window was activated just before it, and wakes just after it (HostActivated).
        /// Whoever holds it asks again when the press is over, or the window would be in front with another's document live.
        /// </summary>
        private void HoldWake()
        {
            _holdWake = true;
            var ignored = Dispatcher.BeginInvoke(new Action(() => { _holdWake = false; }), DispatcherPriority.Input);
        }

        /// <summary>A button that holds it until it is let go, clicked or not. The main window's, when no other is named: its own are wired before it has a host.</summary>
        private void HoldsWake(Button b, IDocSurfaceHost host = null)
        {
            if (b == null) return;
            b.PreviewMouseLeftButtonDown += (s, e) => HoldWake();
            b.LostMouseCapture += (s, e) => WakeSoon(host ?? _mainHost);
        }

        /// <summary>Once the press or the menu now being handled is over, its click included.</summary>
        private void WakeSoon(IDocSurfaceHost host)
        {
            // Background (4) is strictly lower than HoldWake's Input (5); Loaded (6) would fire first.
            Dispatcher.BeginInvoke(new Action(() => WakeHost(host)), DispatcherPriority.Background);
        }

        /// <summary>
        /// A toolbar button of the main window, about the document it shows. While a detached one is live, that one is
        /// woken first: pressed quickly, the button changed the detached document. Not when that one cannot be left.
        /// </summary>
        private void ForShownTab(object key, Action run)
        {
            Action shown = () => { if (!IsActiveTabDetached()) run(); };
            WakeHost(_mainHost);
            if (!WaitsItsTurn(key, shown)) shown();
        }

        /// <summary>The window in front gets its document, if it is still in front and was not brought there by a press on a tab.</summary>
        private void WakeHost(IDocSurfaceHost host)
        {
            if (host == null || _holdWake || !host.Window.IsActive || host.Window.WindowState == WindowState.Minimized) return;
            if (_tabDragged != null && Mouse.LeftButton == MouseButtonState.Pressed) return;
            if (WaitsItsTurn(Tuple.Create("wake", host), () => WakeHost(host))) return;
            ShowHost(host);
        }

        /// <summary>This window's document on the page, and the keyboard with it.</summary>
        private void ShowHost(IDocSurfaceHost host)
        {
            DocTab tab = TabOn(host);
            if (tab == null) return;
            if (tab != ActiveTab()) SwitchToTab(_tabs.IndexOf(tab));
            else if (host != _mainHost && !_returnEditorFocusPending) KeyboardToPage();
        }

        // ---- Drag detached window title bar onto main tab strip to re-dock -------------

        private bool HitTestMainTabStrip(Point cursorScreenPx, out int slot)
        {
            slot = DockedTabCount();
            // At the very top of the screen Windows maximizes it. A maximized main window has its tabs there.
            if (cursorScreenPx.Y <= WinForms.Screen.FromPoint(new System.Drawing.Point((int)cursorScreenPx.X, (int)cursorScreenPx.Y)).Bounds.Top + 1) return false;
            if (this.WindowState == WindowState.Minimized || !this.IsVisible) return false;
            var tabBand = FindElement("tabBar") as FrameworkElement;
            if (tabBand == null || tabBand.ActualWidth <= 0 || tabBand.ActualHeight <= 0) return false;
            try
            {
                Point local = tabBand.PointFromScreen(cursorScreenPx);
                if (local.X < -10 || local.X > tabBand.ActualWidth + 10
                    || local.Y < -12 || local.Y > tabBand.ActualHeight + 24)
                    return false;
                if (_tabStrip != null && _tabChips.Count > 0)
                {
                    Point stripPt = _tabStrip.PointFromScreen(cursorScreenPx);
                    slot = TabDropSlot(stripPt.X);
                }
                return true;
            }
            catch (Exception fine)
            {
                Fault.Expected("tabBar may not be connected to presentation source", fine);
                return false;
            }
        }

        private void HandleDetachedMoveHover(DetachedTabWindow win, Point cursorScreenPx)
        {
            int slot;
            bool over = HitTestMainTabStrip(cursorScreenPx, out slot);
            win.FadeLine(over);      // where it would go is under it
            if (over) ShowTabDropMarker(slot);
            else ClearRedockDropMarker();
        }

        private void HandleDetachedMoveEnded(DocTab tab, Point cursorScreenPx, bool moved)
        {
            int slot;
            bool over = HitTestMainTabStrip(cursorScreenPx, out slot);
            ClearRedockDropMarker();
            if (tab.DetachedHost != null) tab.DetachedHost.FadeLine(false);
            if (over && moved) RedockTab(tab, slot);
        }

        /// <summary>Not while a tab of the strip itself is dragged: the marker is that one's.</summary>
        private void ClearRedockDropMarker() { if (!_tabDragging) HideTabDropMarker(); }

        // ---- Isolated chrome, theme, reset, and exit helpers ---------------------------

        private void ShowTabChipContextMenu(DocTab tab)
        {
            IDocSurfaceHost host = HostOf(tab);
            var cm = NewPointerMenu(host.Window);
            var move = new MenuItem { Header = host == _mainHost ? "Detach tab to window" : "Dock tab in main window" };
            move.Click += (s, e) => { if (tab.DetachedHost == null) DetachTab(tab, null); else RedockTab(tab, null); };
            var closeItem = new MenuItem { Header = "Close tab" };
            closeItem.Click += (s, e) => { int cur = _tabs.IndexOf(tab); if (cur >= 0) CloseTabAt(cur); };
            cm.Items.Add(move);
            cm.Items.Add(closeItem);
            cm.Closed += (s, e) => WakeSoon(host);
            OpenAtCursor(cm, ownerWindow: host.Window);
        }

        private void RefreshDetachedHeaders()
        {
            foreach (var tab in _tabs) RefreshDetachedTab(tab);
        }

        /// <summary>The tab on a detached window: drawn again only when it would look different, or its x would go from under the pointer.</summary>
        private void RefreshDetachedTab(DocTab tab)
        {
            var win = tab.DetachedHost;
            if (win == null) return;
            if (win == _currentHost) MarkActiveSnapshotDirty();
            double room = Math.Min(TabNameWidth(tab.Title, true) + 1, Math.Max(LeastTabName, win.TabRoom - TabSymbol - 2 * ActiveTabSide));
            object drawnFor = Tuple.Create(tab.Title, tab.FilePath, TabGlyph(tab), room, win.Palette);
            if (drawnFor.Equals(win.TabDrawnFor)) return;
            win.ShowTab(TabLook(tab, true, room, win.Palette), tab.Title, drawnFor);
        }

        /// <summary>
        /// When the active tab is detached, theme ONLY that detached window and _webView —
        /// do NOT repaint the main window's chrome/background (which displays a different tab).
        /// Returns true if handled for a detached window so ApplyThemeChrome stops before painting main.
        /// </summary>
        private bool TryApplyThemeToActiveDetachedOnly(ThemeInfo t)
        {
            var tab = ActiveTab();
            if (tab == null || tab.DetachedHost == null) return false;
            var palette = BuildPaletteFromTheme(t);
            SetPageBackground(palette.GdiBg);
            tab.DetachedHost.ApplyChromePalette(palette);
            RefreshDetachedTab(tab);
            return true;
        }

        /// <summary>
        /// The theme round the page now, in whichever window it is. Asked of the main window alone, a detached one kept
        /// its old frame when the theme was changed there.
        /// </summary>
        private ThemeInfo ThemeWorn()
        {
            return IsActiveTabDetached() ? ActiveTab().DetachedHost.Palette.Theme : _chromeTheme;
        }

        private void ResetDetachedWindowsToDefaults()
        {
            for (int i = 0; i < _tabs.Count; i++)
            {
                var w = _tabs[i].DetachedHost;
                if (w == null) continue;
                try
                {
                    if (w.WindowState != WindowState.Normal) w.WindowState = WindowState.Normal;
                    w.Width = this.Width;
                    w.Height = this.Height;
                    w.ApplyChromePalette(BuildPaletteFromTheme(ThemeForTab(_tabs[i])));
                    RefreshDetachedTab(_tabs[i]);
                }
                catch (Exception fault) { Fault.Report(fault); }
            }
        }

        private void CloseAllDetachedWindowsForExit()
        {
            // The page comes back first, or it would be destroyed with the window it is in.
            if (_currentHost != _mainHost)
                try { _mainHost.Surface.HostSlot.Controls.Add(_webViewPanel); } catch (Exception fault) { Fault.Report(fault); }
            _currentHost = _mainHost;
            foreach (var tab in _tabs)
            {
                var w = tab.DetachedHost;
                tab.DetachedHost = null;
                if (w != null) w.ForceClose();
            }
        }

        /// <summary>
        /// --debug only: drive detach, wake, re-dock, and close in automated real-app verification
        /// (same pattern as DebugMenu in TypoZen_DebugCapture.cs).
        /// </summary>
        private void DebugDetached(string arg)
        {
            string status = "ok";
            try
            {
                if (arg == "detach_active") DetachTab(ActiveTab(), null);
                else if (arg == "wake_main") ShowHost(_mainHost);
                else if (arg == "close_shown") CloseTabAt(_tabs.IndexOf(TabOn(_mainHost)));
                else if (arg.StartsWith("theme:", StringComparison.Ordinal)) _themeMenuItems[int.Parse(arg.Substring(6))].RaiseEvent(new RoutedEventArgs(MenuItem.ClickEvent));
                else if (arg == "wake_detached")
                {
                    var d = _tabs.Find(t => t.DetachedHost != null);
                    if (d != null) ShowHost(d.DetachedHost);
                    else status = "none";
                }
                else if (arg == "redock_first")
                {
                    var d = _tabs.Find(t => t.DetachedHost != null);
                    if (d != null) RedockTab(d, null);
                    else status = "none";
                }
                else if (arg == "close_detached")
                {
                    var d = _tabs.Find(t => t.DetachedHost != null);
                    if (d != null && d.DetachedHost != null)
                    {
                        int idx = _tabs.IndexOf(d);
                        if (idx >= 0) CloseTabAt(idx);
                    }
                    else status = "none";
                }
            }
            catch (Exception ex) { LogFault("DebugDetached", ex); status = "err:" + ex.Message; }

            var detachedList = new List<string>();
            for (int i = 0; i < _tabs.Count; i++)
            {
                var w = _tabs[i].DetachedHost;
                if (w != null)
                {
                    string bg = w.Background is SolidColorBrush ? ((SolidColorBrush)w.Background).Color.ToString() : "";
                    detachedList.Add("{\"title\":" + Json.Text(_tabs[i].Title)
                        + ",\"w\":" + Math.Round(w.Width)
                        + ",\"h\":" + Math.Round(w.Height)
                        + ",\"bg\":" + Json.Text(bg)
                        + ",\"frozen\":" + (w.Surface.HasFrozenSnapshot ? "true" : "false")
                        + ",\"scrubber\":" + (_scrubberSuppressed ? "false" : "true")
                        + ",\"live\":" + (_currentHost == w ? "true" : "false") + "}");
                }
            }
            string mainBg = this.Background is SolidColorBrush ? ((SolidColorBrush)this.Background).Color.ToString() : "";
            string js = "window.__tzDetached = { status: " + Json.Text(status)
                + ", tabs: " + _tabs.Count
                + ", docked: " + DockedTabCount()
                + ", activeIdx: " + _activeTabIndex
                + ", activeTitle: " + Json.Text(ActiveTab() != null ? ActiveTab().Title : "")
                + ", mainW: " + Math.Round(this.Width)
                + ", mainH: " + Math.Round(this.Height)
                + ", mainBg: " + Json.Text(mainBg)
                + ", shown: " + Json.Text(TabOn(_mainHost) != null ? TabOn(_mainHost).Title : "")
                + ", menus: " + (_chromeHidden ? "false" : "true")
                + ", mainLive: " + (_currentHost == _mainHost ? "true" : "false")
                + ", suspect: " + (Program.DocumentStateSuspect ? "true" : "false")
                + ", detached: [" + string.Join(",", detachedList) + "] };";
            try { if (_webView != null && _webView.CoreWebView2 != null) _webView.CoreWebView2.ExecuteScriptAsync(js); }
            catch (Exception fault) { Fault.Report(fault); }
        }
    }
}
