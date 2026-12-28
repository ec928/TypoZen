using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Forms.Integration;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shell;
using System.Windows.Threading;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// Common surface host implemented by MainSurfaceHost and DetachedTabWindow.
    /// Each window owns a permanent WindowsFormsHost + WinForms Panel (HostSlot);
    /// the single live _webViewPanel moves between HostSlots via WinForms Controls.Add
    /// (Win32 SetParent) so CoreWebView2 controllers are never destroyed.
    /// </summary>
    internal interface IDocSurfaceHost
    {
        Window Window { get; }
        SurfaceSlot Surface { get; }
    }

    /// <summary>
    /// Theme palette for a single window host (main or detached), so each window keeps
    /// the colours of the document it displays without cross-contaminating other windows.
    /// </summary>
    internal sealed class HostChromePalette
    {
        public SolidColorBrush Bg;
        /// <summary>The tab you are in, one under the pointer, and the line along the top of the first.</summary>
        public SolidColorBrush TabBg, TabHover, Accent;
        public SolidColorBrush PopupBg;
        public SolidColorBrush Text;
        public SolidColorBrush MutedText;
        public SolidColorBrush Border;
        public SolidColorBrush Hover;
        public SolidColorBrush Pressed;
        public SolidColorBrush Selected;
        public System.Drawing.Color GdiBg;
        /// <summary>What it was made from, so a theme already worn is not put on again.</summary>
        public ThemeInfo Theme;
    }

    /// <summary>
    /// A panel that is solid in a window that is partly see-through: painted the usual way, Windows takes it for see-through
    /// too, and what is behind the window shines through it.
    /// </summary>
    internal sealed class SolidPanel : WinForms.Panel
    {
        private System.Drawing.Image _picture;
        /// <summary>Drawn at the top left, over the colour.</summary>
        public System.Drawing.Image Picture { get { return _picture; } set { _picture = value; Invalidate(); } }

        protected override void OnPaintBackground(WinForms.PaintEventArgs e)
        {
            var r = System.Drawing.Rectangle.Intersect(e.ClipRectangle, ClientRectangle);
            if (r.Width <= 0 || r.Height <= 0) return;
            using (var bmp = new System.Drawing.Bitmap(r.Width, r.Height, System.Drawing.Imaging.PixelFormat.Format32bppPArgb))
            {
                using (var g = System.Drawing.Graphics.FromImage(bmp))
                {
                    g.Clear(System.Drawing.Color.FromArgb(255, BackColor));
                    if (_picture != null) g.DrawImage(_picture, -r.X, -r.Y, _picture.Width, _picture.Height);
                }
                IntPtr pixels = bmp.GetHbitmap(System.Drawing.Color.FromArgb(0));       // first: it is the one that can fail
                IntPtr dc = e.Graphics.GetHdc(), from = CreateCompatibleDC(dc), old = SelectObject(from, pixels);
                BitBlt(dc, r.X, r.Y, r.Width, r.Height, from, 0, 0, 0x00CC0020);        // SRCCOPY, how solid each point is with it
                SelectObject(from, old);
                DeleteObject(pixels);
                DeleteDC(from);
                e.Graphics.ReleaseHdc(dc);
            }
        }

        [DllImport("gdi32.dll")] private static extern IntPtr CreateCompatibleDC(IntPtr dc);
        [DllImport("gdi32.dll")] private static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] private static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
        [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr o);
        [DllImport("gdi32.dll")] private static extern bool BitBlt(IntPtr to, int x, int y, int w, int h, IntPtr from, int fx, int fy, int how);
    }

    /// <summary>A page as it was when it was left, for the window it was in.</summary>
    internal sealed class SurfacePicture
    {
        public BitmapSource Bitmap;
        public byte[] Png;
        public double DipW;
        public double DipH;
        public int TabId;
        public string ThemeKey;
        public double ZoomFactor;
    }

    /// <summary>
    /// Two-layer surface owned by one window: a frozen WPF Image for the inactive illusion
    /// (waking on click or mouse-wheel, never hover) and a permanent WindowsFormsHost/HostSlot
    /// that accepts _webViewPanel when this window is active.
    /// </summary>
    internal sealed class SurfaceSlot
    {
        private readonly Image _frozenImage;
        private readonly TextBlock _caption;
        private readonly WindowsFormsHost _wfHost;
        private readonly WinForms.Panel _hostSlot;
        private readonly SolidPanel _coverBox;
        private readonly DispatcherTimer _revealTimer;
        private readonly DispatcherTimer _settleTimer;
        private readonly Action _onRevealed;

        private WinForms.Panel _offClipPanel;
        private System.Drawing.Image _coverGdi;
        private byte[] _lastPng;
        private SurfacePicture _lastPicture;

        public Grid Visual { get; private set; }
        public WinForms.Panel HostSlot { get { return _hostSlot; } }
        public bool IsRevealPending { get { return _offClipPanel != null; } }
        public bool HasFrozenSnapshot { get { return _frozenImage.Source != null; } }
        public SurfacePicture LastPicture { get { return _lastPicture; } }

        public SurfaceSlot(SolidColorBrush bgBrush, System.Drawing.Color gdiBg, bool startLive, Action onWake, Action onRevealed)
        {
            _onRevealed = onRevealed;

            _frozenImage = new Image
            {
                Stretch = Stretch.Fill,
                HorizontalAlignment = HorizontalAlignment.Left,
                VerticalAlignment = VerticalAlignment.Top,
                Visibility = startLive ? Visibility.Collapsed : Visibility.Visible,
                SnapsToDevicePixels = true
            };
            RenderOptions.SetBitmapScalingMode(_frozenImage, BitmapScalingMode.HighQuality);

            // Click or mouse-wheel wakes an inactive window; hover does nothing.
            var frozenBackdrop = new Border
            {
                Background = Brushes.Transparent
            };
            // In place of a picture, when there is none: the document's name.
            _caption = new TextBlock
            {
                FontSize = 14,
                Opacity = 0.6,
                TextAlignment = TextAlignment.Center,
                TextTrimming = TextTrimming.CharacterEllipsis,
                Margin = new Thickness(24),
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center
            };
            var frozen = new Grid();
            frozen.Children.Add(_caption);
            frozen.Children.Add(_frozenImage);
            frozenBackdrop.Child = frozen;
            frozenBackdrop.PreviewMouseDown += (s, e) => { if (onWake != null) onWake(); };
            frozenBackdrop.PreviewMouseWheel += (s, e) => { e.Handled = true; if (onWake != null) onWake(); };

            _hostSlot = new SolidPanel
            {
                Dock = WinForms.DockStyle.Fill,
                BackColor = gdiBg
            };
            _coverBox = new SolidPanel
            {
                Dock = WinForms.DockStyle.Fill,
                BackColor = gdiBg,
                Visible = false
            };
            _hostSlot.Controls.Add(_coverBox);

            _wfHost = new WindowsFormsHost
            {
                Background = bgBrush,
                Child = _hostSlot,
                Visibility = startLive ? Visibility.Visible : Visibility.Collapsed
            };

            Visual = new Grid();
            Visual.Children.Add(frozenBackdrop);
            Visual.Children.Add(_wfHost);

            _revealTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(900) };
            _revealTimer.Tick += (s, e) => RevealLiveSurface();

            _settleTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(50) };
            _settleTimer.Tick += (s, e) => RevealLiveSurface();
        }

        /// <summary>
        /// The page is in another window: show how it was left. Without a picture, its name, never an older picture:
        /// that could be of another document.
        /// </summary>
        public void ShowFrozen(SurfacePicture picture, string name)
        {
            _revealTimer.Stop();
            _settleTimer.Stop();
            _offClipPanel = null;
            ReleaseCoverBitmap();
            _coverBox.Visible = false;
            _lastPicture = picture;
            _lastPng = picture != null ? picture.Png : null;
            _frozenImage.Source = picture != null ? picture.Bitmap : null;
            if (picture != null)
            {
                _frozenImage.Width = picture.DipW;
                _frozenImage.Height = picture.DipH;
            }
            _caption.Text = picture == null && !string.IsNullOrEmpty(name) ? name + "\n\nClick to show it here" : "";
            _frozenImage.Visibility = Visibility.Visible;
            _wfHost.Visibility = Visibility.Collapsed;
        }

        /// <summary>
        /// Park _webViewPanel in this window's HostSlot. When coverUntilPainted is true,
        /// _webViewPanel sits strictly below HostSlot's Win32 client clip rect (Top >= 4000)
        /// while staying Visible at full target Width x Height: Win32 clips outgoing DirectComposition
        /// pixels completely behind _coverBox while Chromium stays un-occluded and composites
        /// the incoming document's GPU frame.
        /// </summary>
        public void AttachWebViewPanel(WinForms.Panel webViewPanel, bool coverUntilPainted, int fallbackPxW, int fallbackPxH, bool useLastPicture = true, System.Drawing.Color? coverBg = null)
        {
            _revealTimer.Stop();
            _settleTimer.Stop();
            _wfHost.Visibility = Visibility.Visible;
            _frozenImage.Visibility = Visibility.Collapsed;

            if (coverUntilPainted)
            {
                if (coverBg.HasValue) _coverBox.BackColor = coverBg.Value;
                if (useLastPicture) LoadCoverBitmap();
                else ReleaseCoverBitmap();
                _coverBox.Visible = true;
                _coverBox.BringToFront();

                int w = _hostSlot.Width > 50 ? _hostSlot.Width : Math.Max(200, fallbackPxW);
                int h = _hostSlot.Height > 50 ? _hostSlot.Height : Math.Max(200, fallbackPxH);
                int offY = Math.Max(4000, h + 400);
                webViewPanel.Dock = WinForms.DockStyle.None;
                webViewPanel.Bounds = new System.Drawing.Rectangle(0, offY, w, h);
                _hostSlot.Controls.Add(webViewPanel);
                _coverBox.BringToFront();
                _offClipPanel = webViewPanel;
                _revealTimer.Start();
            }
            else
            {
                _offClipPanel = null;
                ReleaseCoverBitmap();
                _coverBox.Visible = false;
                webViewPanel.Dock = WinForms.DockStyle.Fill;
                _hostSlot.Controls.Add(webViewPanel);
                webViewPanel.BringToFront();
            }
        }

        /// <summary>Schedule one short settle tick after DOM paint so GPU frame commits before reveal.</summary>
        public void ScheduleRevealAfterFrame()
        {
            if (_offClipPanel == null || _settleTimer.IsEnabled) return;
            _settleTimer.Start();
        }

        public void RevealLiveSurface()
        {
            _revealTimer.Stop();
            _settleTimer.Stop();
            var panel = _offClipPanel;
            _offClipPanel = null;
            bool revealed = false, resized = false;
            try
            {
                if (panel != null && panel.Parent == _hostSlot)
                {
                    var prevSize = panel.Size;
                    panel.Location = System.Drawing.Point.Empty;
                    panel.Dock = WinForms.DockStyle.Fill;
                    panel.BringToFront();
                    panel.PerformLayout();
                    resized = panel.Size != prevSize;
                    revealed = true;
                }
                _coverBox.Visible = false;
                ReleaseCoverBitmap();
            }
            catch (Exception fault) { Fault.Report(fault); }
            if (revealed && !resized && _onRevealed != null) _onRevealed();
        }

        public void ApplyTheme(SolidColorBrush bgBrush, System.Drawing.Color gdiBg)
        {
            _wfHost.Background = bgBrush;
            _hostSlot.BackColor = gdiBg;
            _coverBox.BackColor = gdiBg;
        }

        public void Dispose()
        {
            _revealTimer.Stop();
            _settleTimer.Stop();
            _offClipPanel = null;
            ReleaseCoverBitmap();
        }

        private void LoadCoverBitmap()
        {
            try
            {
                ReleaseCoverBitmap();
                if (_lastPng != null && _lastPng.Length > 0)
                {
                    _coverGdi = new System.Drawing.Bitmap(new MemoryStream(_lastPng));      // reads from it for as long as it is drawn
                    _coverBox.Picture = _coverGdi;
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        private void ReleaseCoverBitmap()
        {
            try
            {
                var prev = _coverGdi;
                _coverBox.Picture = null;
                _coverGdi = null;
                if (prev != null) prev.Dispose();
            }
            catch (Exception fault) { Fault.Report(fault); }
        }
    }

    /// <summary>
    /// Adapter wrapping the main TypoZenWindow's webViewContainer Border around a SurfaceSlot.
    /// </summary>
    internal sealed class MainSurfaceHost : IDocSurfaceHost
    {
        private readonly Window _window;
        private readonly Border _container;
        private readonly SurfaceSlot _slot;

        public Window Window { get { return _window; } }
        public SurfaceSlot Surface { get { return _slot; } }

        public MainSurfaceHost(Window window, Border container, SolidColorBrush bgBrush,
            System.Drawing.Color gdiBg, Action onWake, Action onRevealed)
        {
            _window = window;
            _container = container;
            _slot = new SurfaceSlot(bgBrush, gdiBg, startLive: true, onWake: onWake, onRevealed: onRevealed);
            _container.Child = _slot.Visual;
        }

        public void ApplyTheme(SolidColorBrush bgBrush, System.Drawing.Color gdiBg)
        {
            if (_container != null) _container.Background = bgBrush;
            _slot.ApplyTheme(bgBrush, gdiBg);
        }
    }

    /// <summary>
    /// Independent peer window (Owner = null) hosting one detached TypoZen tab.
    /// Owns its own bounds, theme chrome, and frozen snapshot — never mutates main window state.
    /// </summary>
    internal sealed class DetachedTabWindow : Window, IDocSurfaceHost
    {
        private const int WM_ENTERSIZEMOVE = 0x0231;
        private const int WM_EXITSIZEMOVE = 0x0232;
        private const int WM_MOVING = 0x0216;
        private const int WM_NCLBUTTONDOWN = 0x00A1;
        private const int HTCAPTION = 2;
        private const double ResizeInset = 6;

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT { public int X; public int Y; }
        [StructLayout(LayoutKind.Sequential)]
        private struct RECT { public int Left, Top, Right, Bottom; }
        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hwnd, out RECT r);

        [DllImport("user32.dll")]
        private static extern bool GetCursorPos(out POINT pt);

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        private readonly Border _titleBar;
        private readonly Border _tabHolder;
        private readonly Border _buttons;
        private readonly Grid _root;
        private readonly Border _contentFrame;
        private readonly SurfaceSlot _slot;
        private readonly Button _btnDock;
        private readonly Button _btnMin;
        private readonly Button _btnMax;
        private readonly Button _btnClose;

        private bool _forceClosing;
        /// <summary>It is being moved, by the pointer or the keyboard; and where it was before.</summary>
        private bool _moving;
        private RECT _movedFrom;
        private HostChromePalette _palette;

        /// <summary>The picture was clicked or wheeled over.</summary>
        public event Action WakeRequested;
        public event Action DockRequested;
        public event Action CloseTabRequested;
        public event Action<KeyEventArgs> ChromeKeyDown;
        public event Action<Point> WindowMoveHover;
        /// <summary>Where the pointer let go, and whether the window went anywhere: not after a click, or Escape.</summary>
        public event Action<Point, bool> WindowMoveEnded;

        public Window Window { get { return this; } }
        public SurfaceSlot Surface { get { return _slot; } }
        public HostChromePalette Palette { get { return _palette; } }
        /// <summary>Dock, Minimize and Close: a press on one must not wake the document too.</summary>
        public Button[] LeavingButtons { get { return new[] { _btnDock, _btnMin, _btnClose }; } }

        public DetachedTabWindow(string title, HostChromePalette palette,
            Style captionStyle, Style closeCaptionStyle, Action onRevealed)
        {
            // Peer window: Owner must stay null so main and detached windows overlap freely
            // in Z-order and appear independently in Alt+Tab and the Windows taskbar.
            Owner = null;
            ShowInTaskbar = true;
            WindowStyle = WindowStyle.SingleBorderWindow;
            ResizeMode = ResizeMode.CanResize;
            MinWidth = 360;
            MinHeight = 260;
            Title = title + " - TypoZen";

            var chrome = new WindowChrome
            {
                CaptionHeight = 0,          // the top line moves it itself: over a caption the pointer is never seen
                ResizeBorderThickness = new Thickness(ResizeInset + 2),
                GlassFrameThickness = new Thickness(1),     // Windows' own edge, corners and shadow, as the main window has
                CornerRadius = new CornerRadius(0),
                UseAeroCaptionButtons = false
            };
            WindowChrome.SetWindowChrome(this, chrome);

            var iconFont = new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets");

            _btnDock = MakeCaptionButton("\uE8A7", "Re-dock tab into main window", captionStyle, iconFont, 10);
            _btnDock.Click += (s, e) => { if (DockRequested != null) DockRequested(); };

            _btnMin = MakeCaptionButton("\uE921", "Minimize", captionStyle, iconFont, 8);
            _btnMin.Click += (s, e) => { WindowState = WindowState.Minimized; };

            _btnMax = MakeCaptionButton("\uE922", "Maximize", captionStyle, iconFont, 8);
            _btnMax.Click += (s, e) => ToggleMaximized();

            // Invoke CloseTabRequested directly so X never re-enters WPF's Closing handler.
            _btnClose = MakeCaptionButton("\uE8BB", "Close tab", closeCaptionStyle ?? captionStyle, iconFont, 8);
            _btnClose.Click += (s, e) => { if (!_forceClosing && CloseTabRequested != null) CloseTabRequested(); };

            var buttons = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                VerticalAlignment = VerticalAlignment.Stretch
            };
            buttons.Children.Add(_btnDock);
            buttons.Children.Add(_btnMin);
            buttons.Children.Add(_btnMax);
            buttons.Children.Add(_btnClose);

            _buttons = new Border
            {
                Child = buttons,
                HorizontalAlignment = HorizontalAlignment.Right
            };
            // In line with the text, and clear of the window's round corner.
            _tabHolder = new Border { Margin = new Thickness(8, 0, 0, 0), HorizontalAlignment = HorizontalAlignment.Left };

            // As the main window in Zen: the line is the page's top margin, and the tab and the buttons are there with the pointer
            // on it. Always as high as they are, so the text does not move when they come: nothing can be drawn over a page.
            var line = new Grid();
            line.Children.Add(_buttons);
            line.Children.Add(_tabHolder);
            _titleBar = new Border { Child = line };
            WindowChrome.SetIsHitTestVisibleInChrome(_tabHolder, true);
            _titleBar.MouseEnter += (s, e) => UpdateTopLine();
            _titleBar.MouseLeave += (s, e) => UpdateTopLine();
            _titleBar.MouseLeftButtonDown += (s, e) =>
            {
                e.Handled = true;
                if (e.ClickCount == 2) ToggleMaximized();
                else StartNativeTitleDragIfMouseDown();
            };

            _slot = new SurfaceSlot(palette.Bg, palette.GdiBg, startLive: false,
                onWake: () => { if (WakeRequested != null) WakeRequested(); },
                onRevealed: onRevealed);

            // The inset (UpdateMaximizeState) leaves a WPF strip outside the WebView HWND so
            // WindowChrome resize edge hits work identically to TypoZenWindow.
            // Its colour goes 1 up over the line: both can end inside a pixel, and what is behind the window shone through.
            _contentFrame = new Border { Child = _slot.Visual, Margin = new Thickness(0, -1, 0, 0) };

            var root = _root = new Grid();
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            Grid.SetRow(_titleBar, 0);
            Grid.SetRow(_contentFrame, 1);
            root.Children.Add(_titleBar);
            root.Children.Add(_contentFrame);
            Content = root;
            // Without the background a window draws all over: Background is only what dialogs take their colours from.
            Template = (ControlTemplate)System.Windows.Markup.XamlReader.Parse(
                "<ControlTemplate TargetType='Window' xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'>" +
                "<AdornerDecorator><ContentPresenter/></AdornerDecorator></ControlTemplate>");

            ApplyChromePalette(palette);
            UpdateMaximizeState();

            StateChanged += (s, e) =>
            {
                UpdateMaximizeState();
                Dispatcher.BeginInvoke(new Action(UpdateTopLine), DispatcherPriority.Background);     // again, once it is laid out where it went
            };
            SizeChanged += (s, e) => UpdateTopLine();
            PreviewKeyDown += (s, e) => { if (ChromeKeyDown != null) ChromeKeyDown(e); };
            Closing += (s, e) =>
            {
                if (_forceClosing) return;
                // OS close (Alt+F4 / taskbar): defer CloseTabRequested off the Closing callback
                // so ForceClose() never calls Close() re-entrantly while WPF is unwinding Closing.
                e.Cancel = true;
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (!_forceClosing && CloseTabRequested != null) CloseTabRequested();
                }), DispatcherPriority.Normal);
            };
            Closed += (s, e) => _slot.Dispose();
            SourceInitialized += (s, e) =>
            {
                HookWindowMessages();
                MakeSeeThrough();
                ApplyChromePalette(_palette);
            };
        }

        private static Button MakeCaptionButton(string glyph, string tooltip, Style style, FontFamily font, double size)
        {
            var btn = new Button
            {
                Content = glyph,
                ToolTip = tooltip,
                Focusable = false
            };
            if (style != null) btn.Style = style;
            else
            {
                btn.FontFamily = font;
                btn.FontSize = size;
                btn.Width = 30;
                btn.Height = 32;
                btn.Background = Brushes.Transparent;
                btn.BorderThickness = new Thickness(0);
                btn.Cursor = Cursors.Hand;
            }
            if (size != 8) btn.FontSize = size;
            WindowChrome.SetIsHitTestVisibleInChrome(btn, true);
            return btn;
        }

        /// <summary>
        /// What is not drawn on can be seen through. Not AllowsTransparency: a page does not show in such a window.
        /// Nothing in the window may be painted with plain GDI then (SolidPanel).
        /// </summary>
        private void MakeSeeThrough()
        {
            try
            {
                var src = (HwndSource)PresentationSource.FromVisual(this);
                src.CompositionTarget.BackgroundColor = Colors.Transparent;
                // Asked to blur an empty part of it, Windows minds how solid each point of the whole window is.
                IntPtr none = CreateRectRgn(0, 0, -1, -1);
                var blur = new DWM_BLURBEHIND { Flags = 3, Enable = true, Region = none };
                DwmEnableBlurBehindWindow(src.Handle, ref blur);
                DeleteObject(none);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DWM_BLURBEHIND { public int Flags; public bool Enable; public IntPtr Region; public bool OnMaximized; }
        [DllImport("dwmapi.dll")] private static extern int DwmEnableBlurBehindWindow(IntPtr hwnd, ref DWM_BLURBEHIND how);
        [DllImport("gdi32.dll")] private static extern IntPtr CreateRectRgn(int left, int top, int right, int bottom);
        [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr o);

        private void HookWindowMessages()
        {
            try
            {
                var src = PresentationSource.FromVisual(this) as HwndSource;
                if (src != null) src.AddHook(WndProc);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
        {
            if (msg == WM_ENTERSIZEMOVE) GetWindowRect(hwnd, out _movedFrom);
            else if (msg == WM_MOVING)
            {
                if (!_moving) { _moving = true; UpdateTopLine(); }
                POINT pt;
                if (GetCursorPos(out pt) && WindowMoveHover != null)
                    WindowMoveHover(new Point(pt.X, pt.Y));
            }
            else if (msg == WM_EXITSIZEMOVE && _moving)
            {
                _moving = false;
                UpdateTopLine();
                RECT now;
                GetWindowRect(hwnd, out now);
                bool moved = Math.Abs(now.Left - _movedFrom.Left) >= SystemParameters.MinimumHorizontalDragDistance
                    || Math.Abs(now.Top - _movedFrom.Top) >= SystemParameters.MinimumVerticalDragDistance;
                POINT pt;
                if (GetCursorPos(out pt) && WindowMoveEnded != null)
                    WindowMoveEnded(new Point(pt.X, pt.Y), moved);
            }
            return IntPtr.Zero;
        }

        /// <summary>The room for the tab, with that for the buttons and some of the line to hold on to left free.</summary>
        public double TabRoom { get { return (ActualWidth > 0 ? ActualWidth : Width) - 196; } }
        /// <summary>What the tab shown was drawn from.</summary>
        public object TabDrawnFor { get; private set; }

        public void ShowTab(Border tab, string title, object drawnFor)
        {
            _tabHolder.Child = tab;
            Title = title + " - TypoZen";
            TabDrawnFor = drawnFor;
        }

        /// <summary>Held over the main window's tabs, the whole line lets them be seen through it.</summary>
        public void FadeLine(bool on) { _titleBar.Opacity = on ? 0.5 : 1; }

        public void ApplyChromePalette(HostChromePalette palette)
        {
            if (palette == null) return;
            _palette = palette;
            Background = palette.Bg;
            Foreground = palette.Text;
            Resources[SystemColors.ControlTextBrushKey] = palette.Text;
            if (palette.Hover != null) Resources["TzSubtleHoverBrush"] = palette.Hover;
            if (palette.Pressed != null) Resources["TzSubtlePressedBrush"] = palette.Pressed;
            _contentFrame.Background = palette.Bg;
            _titleBar.Background = palette.Bg;
            DialogTheme.ApplyDwmWindowChrome(this, palette.GdiBg.GetBrightness() < 0.5f);
            _slot.ApplyTheme(palette.Bg, palette.GdiBg);
            UpdateTopLine();
        }

        private void ToggleMaximized() { WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized; }

        /// <summary>The tab and the buttons are there with the pointer on the line, and for as long as the window is moved by it.</summary>
        private void UpdateTopLine()
        {
            Visibility shown = _moving || (_titleBar.IsMouseOver && PointerOnTopLine()) ? Visibility.Visible : Visibility.Hidden;
            _buttons.Visibility = shown;
            _tabHolder.Visibility = shown;
        }

        public bool IsMoving { get { return _moving; } }

        /// <summary>Measured: a window that went from under the pointer (restored, minimized, snapped) is not told that it left.</summary>
        private bool PointerOnTopLine()
        {
            POINT pt;
            if (PresentationSource.FromVisual(_titleBar) == null || !GetCursorPos(out pt)) return false;
            return new Rect(_titleBar.RenderSize).Contains(_titleBar.PointFromScreen(new Point(pt.X, pt.Y)));
        }

        private void UpdateMaximizeState()
        {
            bool max = WindowState == WindowState.Maximized;
            _btnMax.Content = max ? "\uE923" : "\uE922";
            _btnMax.ToolTip = max ? "Restore" : "Maximize";
            _root.Margin = new Thickness(max ? TypoZenWindow.MaximizedOverhang(this) : 0);
            // The tab and the buttons stand where the main window's do.
            double gap = max ? 0 : TypoZenWindow.TabGap;
            _titleBar.Padding = new Thickness(0, gap, max ? 0 : ResizeInset, 0);
            _titleBar.Height = gap + TypoZenWindow.CaptionHeightExpanded;
            _contentFrame.Padding = max ? new Thickness(0, 1, 0, 0) : new Thickness(ResizeInset, 1, ResizeInset, ResizeInset);
            UpdateTopLine();
        }

        public void ForceClose()
        {
            _forceClosing = true;
            try { Close(); } catch (Exception fine) { Fault.Expected("detached window may already be closed", fine); }
        }

        public void StartNativeTitleDragIfMouseDown()
        {
            if ((WinForms.Control.MouseButtons & WinForms.MouseButtons.Left) == 0) return;
            try
            {
                var hwnd = new WindowInteropHelper(this).Handle;
                if (hwnd == IntPtr.Zero) return;
                ReleaseCapture();
                SendMessage(hwnd, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, IntPtr.Zero);
            }
            catch (Exception fine) { Fault.Expected("native title drag may be declined if mouse released", fine); }
        }
    }
}
