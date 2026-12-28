using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Threading;

namespace TypoZen
{
    /// <summary>
    /// The tabs in the title bar: the Library's button, each tab and the room its name gets, the
    /// arrows when there are more than fit, and dragging one to another place. What a tab holds,
    /// opening and closing are in TypoZen_Documents.cs.
    /// </summary>
    public partial class TypoZenWindow
    {
        private void UpdateLibraryPinVisibility()
        {
            var host = FindElement("libraryPinHost") as UIElement;
            if (host != null)
                host.Visibility = _chromeHidden ? Visibility.Collapsed : Visibility.Visible;

            bool active = _librarySurfaceVisible;
            var pin = FindElement("btnLibraryPin") as Border;
            if (pin != null)
            {
                if (active)
                {
                    pin.ClearValue(FrameworkElement.HeightProperty);
                    pin.VerticalAlignment = VerticalAlignment.Stretch;
                    pin.Margin = new Thickness(0);
                    pin.CornerRadius = new CornerRadius(7, 7, 0, 0);
                    pin.Background = _tabLook.TabBg;
                    pin.BorderBrush = _tabLook.Border;
                    pin.BorderThickness = new Thickness(1, 1, 1, 0);
                }
                else
                {
                    pin.Height = 24;
                    pin.VerticalAlignment = VerticalAlignment.Center;
                    pin.Margin = new Thickness(0, 0, 0, 1);
                    pin.CornerRadius = new CornerRadius(5);
                    pin.Background = Brushes.Transparent;
                    pin.BorderBrush = Brushes.Transparent;
                    pin.BorderThickness = new Thickness(0);
                }
                pin.ToolTip = active ? "Back to document (Ctrl+L)" : "Library (Ctrl+L)";
                Panel.SetZIndex(pin, active ? 2 : 0);
            }
            var accent = FindElement("libraryPinAccent") as Border;
            if (accent != null)
            {
                accent.Visibility = active ? Visibility.Visible : Visibility.Collapsed;
                accent.BorderBrush = _modeSourceBorder;
            }
            var ico = FindElement("libraryPinIcon") as TextBlock;
            if (ico != null)
            {
                ico.Foreground = active ? _tabLook.Text : _tabLook.MutedText;
                ico.Opacity = active ? 0.95 : 0.72;
                ico.Margin = active ? new Thickness(0, 0, 0, 2) : new Thickness(0);
            }
            var div = FindElement("libraryPinDiv") as Border;
            if (div != null)
            {
                bool firstTabActive = !active && IsShownTab(0);
                div.Visibility = (active || firstTabActive) ? Visibility.Hidden : Visibility.Visible;
                div.Background = _tabLook.MutedText;
            }
        }

        private void TabScrollLeft_Click(object sender, RoutedEventArgs e)
        {
            var scroller = FindElement("tabScroller") as ScrollViewer;
            if (scroller == null) return;
            scroller.ScrollToHorizontalOffset(Math.Max(0, scroller.HorizontalOffset - 120));
            UpdateTabScrollButtons();
        }

        private void TabScrollRight_Click(object sender, RoutedEventArgs e)
        {
            var scroller = FindElement("tabScroller") as ScrollViewer;
            if (scroller == null) return;
            scroller.ScrollToHorizontalOffset(scroller.HorizontalOffset + 120);
            UpdateTabScrollButtons();
        }

        private void TabScroller_PreviewMouseWheel(object sender, MouseWheelEventArgs e)
        {
            var scroller = sender as ScrollViewer;
            if (scroller == null) return;
            // Vertical wheel → horizontal tab scroll (Notepad-like when hovering the strip).
            scroller.ScrollToHorizontalOffset(scroller.HorizontalOffset - e.Delta);
            e.Handled = true;
            UpdateTabScrollButtons();
        }

        private void TabScroller_ScrollChanged(object sender, ScrollChangedEventArgs e)
        {
            UpdateTabScrollButtons();
        }

        private void TypoZenWindow_SizeChangedForTabs(object sender, SizeChangedEventArgs e)
        {
            // Titles share the strip's width, so a resize changes how much each may show.
            try
            {
                if ((TabNameRoom() - _tabRoomBuilt).Length > 4) RebuildTabStrip();
            }
            catch (Exception fault) { Fault.Report(fault); }
            try { UpdateTabScrollButtons(); } catch (Exception fault) { Fault.Report(fault); }
        }
        private Vector _tabRoomBuilt;       // the room (TabNameRoom) the strip was last drawn for

        /// <summary>
        /// Show ‹ › only when tabs overflow; keep the title bar free of a fat H-scrollbar.
        /// </summary>
        private void UpdateTabScrollButtons()
        {
            var scroller = FindElement("tabScroller") as ScrollViewer;
            var left = FindElement("btnTabScrollLeft") as UIElement;
            var right = FindElement("btnTabScrollRight") as UIElement;
            if (scroller == null) return;
            // Against the room without the arrows: tabs that fit it kept them, for want of theirs.
            bool overflow = !_chromeHidden && scroller.ExtentWidth > TabStripRoom() + 1;
            // With nothing to scroll back to, no room is held for the left arrow: it was an empty
            // gap before the first tab (Ed, 2026-12-26). It stays while the pointer is on it, so
            // one click too many does not land on the tab that would slide under the pointer.
            left.Visibility = overflow && (scroller.HorizontalOffset > 1 || left.IsMouseOver) ? Visibility.Visible : Visibility.Collapsed;
            right.Visibility = !overflow ? Visibility.Collapsed
                : scroller.HorizontalOffset < scroller.ScrollableWidth - 1 ? Visibility.Visible : Visibility.Hidden;
        }

        /// <summary>The strip's width, with what the arrows take of it when they show.</summary>
        private double TabStripRoom()
        {
            double room = 0;
            foreach (string part in new[] { "tabScroller", "btnTabScrollLeft", "btnTabScrollRight" })
            {
                var el = (FrameworkElement)FindElement(part);
                if (el.Visibility != Visibility.Collapsed) room += el.ActualWidth + el.Margin.Left + el.Margin.Right;
            }
            return room;
        }

        // What a tab takes besides its name: its symbol, its sides, and for the others a divider.
        // The symbol is small and faint, so that the names are what is seen first (Ed, 2026-12-27).
        private const double TabSymbolSize = 10, TabSymbol = 14, TabSide = 6, ActiveTabSide = 9;
        private const double LeastTabName = 56, MostTabName = 240;

        /// <summary>
        /// The room for a tab's name: X for the tab you are in, Y at most for each of the others.
        /// Yours is whole, unless it is longer than a third of the strip and there is no room to
        /// spare. The others share the rest, and what a short name does not need goes to the long.
        /// </summary>
        private Vector TabNameRoom()
        {
            double strip = TabStripRoom();
            if (strip < 200) strip = 600;       // not laid out yet

            var names = new List<double>();
            int docked = DockedTabCount();
            for (int i = 0; i < docked; i++) names.Add(TabNameWidth(_tabs[i].Title, IsShownTab(i)));
            double room = strip - 28 - docked * (TabSymbol + 2 * TabSide + 1);     // 28: the + button
            double mine = 0;
            int at = _librarySurfaceVisible ? -1 : _tabs.IndexOf(TabOn(_mainHost));
            if (at >= 0 && at < names.Count)
            {
                room -= 2 * (ActiveTabSide - TabSide);
                mine = Math.Min(names[at], Math.Max(ShareOfRoom(names, room), Math.Floor(strip / 3)));
                names.RemoveAt(at);
            }
            return new Vector(mine, Math.Max(LeastTabName, Math.Min(MostTabName, ShareOfRoom(names, room - mine))));
        }

        /// <summary>The most each may have for all to fit; those that need less leave it to the rest. The tabs' names, and the status bar's.</summary>
        private static double ShareOfRoom(List<double> needs, double room)
        {
            var left = new List<double>(needs);
            left.Sort();
            for (int i = 0; i < left.Count; i++)
            {
                double each = Math.Floor(room / (left.Count - i));
                if (left[i] > each) return each;
                room -= left[i];
            }
            return double.PositiveInfinity;
        }

        /// <summary>The tab the main window shows: the one you are in, or behind a detached window the one it goes back to.</summary>
        private bool IsShownTab(int i) { return !_librarySurfaceVisible && i < _tabs.Count && _tabs[i] == TabOn(_mainHost); }

        private double TabNameWidth(string name, bool active)
        {
            return WholeWidth(TabName(name, active, _tabLook));
        }

        private TextBlock TabName(string name, bool active, HostChromePalette look)
        {
            return new TextBlock
            {
                Text = name,
                FontFamily = FontFamily,
                FontSize = 12,
                FontWeight = active ? FontWeights.SemiBold : FontWeights.Normal,
                Foreground = active ? look.Text : look.MutedText,
                VerticalAlignment = VerticalAlignment.Center
            };
        }

        /// <summary>A colour that fades away sideways: all there at `solid`, gone at `gone`.</summary>
        private static Brush Fading(SolidColorBrush b, double solid, double gone)
        {
            Color c = b.Color;
            return new LinearGradientBrush(c, Color.FromArgb(0, c.R, c.G, c.B), new Point(solid, 0), new Point(gone, 0)) { MappingMode = BrushMappingMode.Absolute };
        }

        // The active tab, tab count and room for names the strip was last scrolled for. The strip is
        // also rebuilt when a save changes the dirty mark, and scrolling then would pull it back
        // from under someone looking through their other tabs.
        private object _tabShown;
        private int _tabShownCount;
        private Vector _tabShownRoom;

        private void ScrollActiveTabIntoView()
        {
            try
            {
                var scroller = FindElement("tabScroller") as ScrollViewer;
                if (scroller == null || _chromeHidden) return;
                DocTab tab = TabOn(_mainHost);
                int at = _tabs.IndexOf(tab);
                if (at < 0 || at >= _tabChips.Count) return;
                if (tab == _tabShown && _tabs.Count == _tabShownCount && _tabRoomBuilt == _tabShownRoom) return;
                FrameworkElement chip = _tabChips[at];
                // After the last tab comes +, which should stay in reach too.
                double after = at == _tabChips.Count - 1 ? 34 : 8;
                // Twice at most: the left arrow, appearing as the strip scrolls, takes some of its room.
                for (int pass = 0; pass < 2; pass++)
                {
                    scroller.UpdateLayout();
                    double left = chip.TransformToAncestor(scroller).Transform(new Point(0, 0)).X;
                    double over = left + chip.ActualWidth + after - scroller.ViewportWidth;
                    if (left >= 0 && over <= 0) break;
                    scroller.ScrollToHorizontalOffset(scroller.HorizontalOffset + (left < 0 ? left - 8 : over));
                    scroller.UpdateLayout();
                    UpdateTabScrollButtons();
                }
                _tabShown = tab;
                _tabShownCount = _tabs.Count;
                _tabShownRoom = _tabRoomBuilt;
                UpdateTabScrollButtons();
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>Windows' own icon font: Fluent on Windows 11, MDL2 on Windows 10.</summary>
        private static readonly FontFamily TabIconFont = new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets");
        private const double TabHeight = 26;

        /// <summary>
        /// The symbol for a tab's kind: book, Markdown/text, code, PDF (Ed's choice), and an
        /// image, video or audio file.
        /// </summary>
        private string TabGlyph(DocTab tab)
        {
            // A Word document opens through the book reader but is not a book: a page, not
            // the open book, and not the PDF's page either (2026-12-03).
            if (IsBookTab(tab) && IsDocxPath(tab.FilePath)) return "\uE7C3";
            if (IsBookTab(tab)) return "\uE736";
            if (IsPdfTab(tab)) return "\uE8A5";
            if (IsNativeTab(tab))
            {
                if (tab.NativeRole == NativeRole.Image) return "\uE91B";
                if (tab.NativeRole == NativeRole.Video) return "\uE714";
                if (tab.NativeRole == NativeRole.Audio) return "\uE8D6";
                if (tab.NativeRole == NativeRole.Page) return CodeSymbol;
            }
            return GetDocType(tab.FilePath) == DocType.Code ? CodeSymbol : LinesSymbol;
        }

        // Windows has no </> in its icon fonts, and typed it is twice as wide as a symbol: drawn, it is as wide as the rest.
        private const string CodeSymbol = "</>";
        private const string LinesSymbol = "\uE700";     // fills its square, where the rest do not: a little smaller
        private static readonly Geometry CodeShape = Geometry.Parse("M 2.9,2.4 L 0.5,5 L 2.9,7.6 M 5.9,1.7 L 4.1,8.3 M 7.1,2.4 L 9.5,5 L 7.1,7.6");

        private FrameworkElement TabSymbolFor(DocTab tab, Brush colour)
        {
            string glyph = TabGlyph(tab);
            if (glyph != CodeSymbol) return new TextBlock
            {
                Text = glyph,
                FontFamily = TabIconFont,
                FontSize = glyph == LinesSymbol ? TabSymbolSize - 1 : TabSymbolSize,
                Foreground = colour,
                Width = TabSymbolSize,
                TextAlignment = TextAlignment.Center
            };
            return new System.Windows.Shapes.Path
            {
                Data = CodeShape,
                Stroke = colour,
                StrokeThickness = 0.8,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                StrokeLineJoin = PenLineJoin.Round,
                Width = TabSymbolSize,
                Height = TabSymbolSize
            };
        }

        private void RebuildTabStrip()
        {
            ReconcileRecovery();
            if (_tabStrip == null) return;
            // Mid-drag the chip under the pointer holds mouse capture; clearing it would drop
            // the drag. The drop (or its cancel) rebuilds instead.
            if (_tabDragging) { _tabStripRebuildPending = true; return; }
            _tabStripRebuildPending = false;
            _tabStrip.Children.Clear();
            _tabChips.Clear();
            EnsureAtLeastOneTab();

            // Tab chips stay rebuilt in the strip even while auto-hide has them tucked —
            // only the scroller's Visibility follows chrome. Forcing Visible here used to
            // undo SetChromeHidden on the first stats/dirty RebuildTabStrip after typing.
            var tabScroller = FindElement("tabScroller") as UIElement;
            if (tabScroller != null)
                tabScroller.Visibility = _chromeHidden ? Visibility.Collapsed : Visibility.Visible;
            UpdateLibraryPinVisibility();
            PushLibraryOpenTabs();

            _tabRoomBuilt = TabNameRoom();
            int docked = DockedTabCount();
            for (int i = 0; i < docked; i++)
            {
                Border chip = TabChip(i);
                _tabStrip.Children.Add(chip);
                _tabChips.Add(chip);
                // A divider between two of the others; the tab you are in has its own edges.
                if (i < docked - 1 && !IsShownTab(i) && !IsShownTab(i + 1))
                    _tabStrip.Children.Add(new Border
                    {
                        Width = 1,
                        Height = 14,
                        Margin = new Thickness(0, 6, 0, 0),
                        Background = _tabLook.MutedText,
                        Opacity = 0.25,
                        VerticalAlignment = VerticalAlignment.Top,
                        IsHitTestVisible = false,
                        SnapsToDevicePixels = true
                    });
            }

            var addBtn = new Button
            {
                Style = TryFindResource("GhostToolbarButton") as Style,
                Content = "\uE710",
                FontFamily = TabIconFont,
                FontSize = 11,
                MinWidth = 26,
                Width = 26,
                MinHeight = TabHeight,
                Height = TabHeight,
                Padding = new Thickness(0),
                Margin = new Thickness(2, 0, 0, 0),
                Foreground = _tabLook.MutedText,
                Cursor = Cursors.Hand,
                VerticalAlignment = VerticalAlignment.Top,
                ToolTip = "New document tab"
            };
            try { WindowChrome.SetIsHitTestVisibleInChrome(addBtn, true); } catch (Exception fault) { Fault.Report(fault); }
            addBtn.Click += (s, e) => NewTab();
            _tabStrip.Children.Add(addBtn);
            RefreshDetachedHeaders();

            // After layout: show ‹ › only if needed; keep active tab visible.
            Dispatcher.BeginInvoke(new Action(() =>
            {
                try
                {
                    UpdateTabScrollButtons();
                    ScrollActiveTabIntoView();
                }
                catch (Exception fault) { Fault.Report(fault); }
            }), DispatcherPriority.Loaded);
        }

        /// <summary>
        /// One tab: its symbol, its name and, with the mouse over it, a close button on the end of the
        /// name, so that no tab keeps room for one (Ed, 2026-12-26: the tab you are in did, and showed
        /// the least of its name of them all). The tabs start at the top of the bar, CaptionHeightExpanded:
        /// the tab you are in reaches over its line and is open below, one piece with the menu bar.
        /// </summary>
        private Border TabChip(int idx)
        {
            bool active = IsShownTab(idx);
            Border chip = TabLook(_tabs[idx], active, active ? _tabRoomBuilt.X : _tabRoomBuilt.Y, _tabLook);
            Panel.SetZIndex(chip, active ? 2 : 0);
            WindowChrome.SetIsHitTestVisibleInChrome(chip, true);
            WireTabDrag(chip, _tabs[idx]);
            return chip;
        }

        /// <summary>The same tab in the strip and on top of a detached window, with its close button and its menu.</summary>
        /// <param name="room">The most its name may have.</param>
        /// <param name="look">The colours of the window it is in. On a detached one it is its name under a flat bar, with nothing behind it.</param>
        private Border TabLook(DocTab tab, bool active, double room, HostChromePalette look)
        {
            IDocSurfaceHost host = tab.DetachedHost;        // null: the main window, which may not have its own yet
            double side = active ? ActiveTabSide : TabSide;
            SolidColorBrush behind = host != null ? look.Bg : active ? look.TabBg : look.TabHover;
            // With its edge of 1 the tab you are in has its name level with the others'; alone on a detached window, with the buttons.
            double above = !active ? 3 : host != null ? 4 : 2;
            var chip = new Border
            {
                Height = active ? TabHeight + 5 : TabHeight,
                CornerRadius = host != null ? new CornerRadius(0) : active ? new CornerRadius(7, 7, 0, 0) : new CornerRadius(6),
                Padding = active ? new Thickness(side - 1, above, side - 1, 4) : new Thickness(side, above, side, 3),
                BorderThickness = active ? new Thickness(1, 1, 1, 0) : new Thickness(0),
                BorderBrush = host != null ? Brushes.Transparent : look.Border,
                Background = active && host == null ? look.TabBg : Brushes.Transparent,
                Cursor = Cursors.Hand,
                VerticalAlignment = VerticalAlignment.Top,
                SnapsToDevicePixels = true,
                ToolTip = string.IsNullOrEmpty(tab.FilePath) ? "Untitled document" : tab.FilePath
            };

            var row = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Top };
            FrameworkElement symbol = TabSymbolFor(tab, active ? look.Text : look.MutedText);
            symbol.Opacity = active ? 0.8 : 0.5;
            symbol.Margin = new Thickness(0, 1, TabSymbol - TabSymbolSize, 0);
            symbol.VerticalAlignment = VerticalAlignment.Center;
            row.Children.Add(symbol);

            // A name too long for its room fades out: three dots took the room of a letter or two.
            // The star of a tab with unsaved changes stays in sight after it.
            TextBlock name = TabName(tab.Title, active, look), star = null;
            if (TabNameWidth(tab.Title, active) > room + 0.5)
            {
                if (tab.Title.EndsWith(" *", StringComparison.Ordinal))
                {
                    star = TabName("*", active, look);
                    room -= TabNameWidth("*", active);
                }
                name.Width = room;
                name.Foreground = Fading((SolidColorBrush)name.Foreground, room - 14, room);
            }
            row.Children.Add(name);
            if (star != null) row.Children.Add(star);

            var closeBtn = new Button
            {
                Style = TryFindResource("GhostToolbarButton") as Style,
                Content = "\uE711",
                FontFamily = TabIconFont,
                FontSize = 9,
                Padding = new Thickness(0),
                MinWidth = 20,
                Width = 20,
                MinHeight = 20,
                Height = 20,
                HorizontalAlignment = HorizontalAlignment.Right,
                Foreground = look.MutedText,
                Cursor = Cursors.Hand,
                ToolTip = "Close tab"
            };
            WindowChrome.SetIsHitTestVisibleInChrome(closeBtn, true);
            HoldsWake(closeBtn, host);
            closeBtn.Click += (s, e) => { e.Handled = true; CloseTabAt(_tabs.IndexOf(tab)); };
            // On a piece of the tab's own colour that takes no width, so nothing moves when it shows.
            var close = new Border
            {
                Width = 28,
                Margin = new Thickness(-24, 0, -4, 0),
                Background = Fading(behind, 8, 0),
                Child = closeBtn,
                Opacity = 0,
                IsHitTestVisible = false
            };
            row.Children.Add(close);
            Action<bool> over = on =>
            {
                if (!active) chip.Background = on ? look.TabHover : Brushes.Transparent;
                close.Opacity = on ? 1 : 0;
                close.IsHitTestVisible = on;
            };
            chip.MouseEnter += (s, e) => over(true);
            chip.MouseLeave += (s, e) => { over(false); if (e.RightButton == MouseButtonState.Pressed || e.MiddleButton == MouseButtonState.Pressed) WakeSoon(host ?? _mainHost); };
            chip.MouseDown += (s, e) => { if (e.ChangedButton == MouseButton.Right || e.ChangedButton == MouseButton.Middle) HoldWake(); };
            chip.MouseUp += (s, e) =>
            {
                if (e.ChangedButton == MouseButton.Middle)
                {
                    e.Handled = true;
                    MiddleClickTab(tab, host ?? _mainHost);
                }
                else if (e.ChangedButton == MouseButton.Right)
                {
                    e.Handled = true;
                    HoldWake();
                    ShowTabChipContextMenu(tab);
                }
            };

            var all = new Grid();
            all.Children.Add(row);
            if (active)     // the accent, along the top and round its corners
                all.Children.Add(new Border
                {
                    Height = 12,
                    VerticalAlignment = VerticalAlignment.Top,
                    Margin = new Thickness(-side, -above - 1, -side, 0),
                    CornerRadius = chip.CornerRadius,
                    BorderThickness = new Thickness(0, 2, 0, 0),
                    BorderBrush = look.Accent,
                    IsHitTestVisible = false
                });
            chip.Child = all;
            return chip;
        }

        private void MiddleClickTab(DocTab tab, IDocSurfaceHost host)
        {
            CloseTabAt(_tabs.IndexOf(tab));
            WakeSoon(host);
        }

        /// <summary>
        /// The strip above the tabs is the window's edge, for sizing it. For the middle button it is the tab's below it, as in a
        /// browser (2026-12-27). Maximized there is none: the tabs are at the top of the screen.
        /// </summary>
        private bool MiddleClickAboveTab(int msg, IntPtr lParam)
        {
            const int WM_NCMBUTTONDOWN = 0x00A7, WM_NCMBUTTONUP = 0x00A8;
            if (msg != WM_NCMBUTTONDOWN && msg != WM_NCMBUTTONUP) return false;
            var scroller = FindElement("tabScroller") as FrameworkElement;
            if (scroller == null || !scroller.IsVisible) return false;
            long at = lParam.ToInt64();
            Point p = scroller.PointFromScreen(new Point((short)(at & 0xFFFF), (short)((at >> 16) & 0xFFFF)));
            if (p.X < 0 || p.X >= scroller.ActualWidth || p.Y >= scroller.ActualHeight) return false;
            int i = _tabChips.FindIndex(c => { double x = p.X - c.TranslatePoint(new Point(0, 0), scroller).X; return x >= 0 && x < c.ActualWidth; });
            if (i < 0) return false;
            DocTab tab = _tabs[i];
            if (msg == WM_NCMBUTTONDOWN) HoldWake();
            else Later(() => MiddleClickTab(tab, _mainHost));      // it may ask about unsaved text: not from inside a message
            return true;
        }

        // --- Reordering tabs by dragging ---------------------------------------------------
        // Chips in tab order (the strip also holds dividers and +), the drag in progress, and
        // the insertion line drawn over the strip while dragging.
        private readonly List<Border> _tabChips = new List<Border>();
        /// <summary>The tab pressed on: a tab, not its place, which can change under the drag.</summary>
        private DocTab _tabDragged;
        private Point _tabDragStart;
        private bool _tabDragging;
        private bool _tabStripRebuildPending;
        private TabDropMarker _tabDropMarker;

        /// <summary>
        /// Click switches; press and drag sideways reorders. A drag moves the tab and nothing else
        /// -- no switch, no reload -- so the tab being read is untouched.
        /// </summary>
        private void WireTabDrag(Border chip, DocTab tab)
        {
            chip.MouseLeftButtonDown += (s, e) =>
            {
                if (e.OriginalSource is Button) return;
                _tabDragged = tab;
                _tabDragStart = e.GetPosition(_tabStrip);
                _tabDragging = false;
            };
            chip.MouseLeave += (s, e) =>
            {
                // Slid off before it was a drag: the release goes elsewhere. Not when the strip was drawn again under the press.
                if (_tabDragging || _tabDragged != tab || !_tabChips.Contains(chip)) return;
                _tabDragged = null;
                WakeSoon(_mainHost);
            };
            chip.MouseMove += (s, e) =>
            {
                if (_tabDragged != tab || e.LeftButton != MouseButtonState.Pressed) return;
                Point p = e.GetPosition(_tabStrip);
                if (!_tabDragging)
                {
                    bool movedX = Math.Abs(p.X - _tabDragStart.X) >= SystemParameters.MinimumHorizontalDragDistance;
                    bool movedY = Math.Abs(p.Y - _tabDragStart.Y) >= SystemParameters.MinimumVerticalDragDistance;
                    if (!movedX && !movedY) return;
                    if (_tabOpInProgress) return;
                    _tabDragging = true;
                    chip.CaptureMouse();
                }
                // Pulling off the strip in any direction (down, up above the title bar, or
                // sideways past the main window edge — or sideways when it's the sole docked tab)
                // tears this tab into its own window.
                Point winPt = e.GetPosition(this);
                int docked = DockedTabCount();
                bool tearDown = (p.Y - _tabDragStart.Y) > 36 || p.Y > TabHeight + 24;
                bool tearUp = (p.Y - _tabDragStart.Y) < -18 || p.Y < -12;
                bool tearSide = winPt.X < -20 || winPt.X > this.ActualWidth + 20
                    || (docked < 2 && Math.Abs(p.X - _tabDragStart.X) > 42);
                if (tearDown || tearUp || tearSide)
                {
                    var cur = System.Windows.Forms.Control.MousePosition;
                    EndTabDrag();
                    if (_tabs.Contains(tab)) DetachTab(tab, new Point(cur.X, cur.Y));
                    return;
                }
                if (docked >= 2)
                {
                    ShowTabDropMarker(TabDropSlot(p.X));
                    UpdateTabDragAutoScroll();
                }
            };
            chip.MouseLeftButtonUp += (s, e) =>
            {
                if (_tabDragging)
                {
                    e.Handled = true;
                    int slot = TabDropSlot(e.GetPosition(_tabStrip).X);
                    EndTabDrag();
                    if (DockedTabCount() >= 2 && _tabs.Contains(tab)) MoveTabToSlot(_tabs.IndexOf(tab), slot);
                    WakeSoon(_mainHost);        // brought up by the press
                    return;
                }
                _tabDragged = null;
                if (e.OriginalSource is Button || !_tabs.Contains(tab)) return;
                SwitchToTab(_tabs.IndexOf(tab));
            };
            chip.LostMouseCapture += (s, e) => { if (_tabDragging) { EndTabDrag(); WakeSoon(_mainHost); } };
        }

        /// <summary>Where a drop at x (strip coordinates) would insert: 0.._tabs.Count.</summary>
        private int TabDropSlot(double x)
        {
            int slot = 0;
            for (int i = 0; i < _tabChips.Count; i++)
            {
                var c = _tabChips[i];
                double mid = c.TranslatePoint(new Point(c.ActualWidth / 2, 0), _tabStrip).X;
                if (x > mid) slot = i + 1;
            }
            return slot;
        }

        private void ShowTabDropMarker(int slot)
        {
            if (_tabChips.Count == 0) return;
            if (_tabDropMarker == null)
            {
                var layer = System.Windows.Documents.AdornerLayer.GetAdornerLayer(_tabStrip);
                if (layer == null) return;
                _tabDropMarker = new TabDropMarker(_tabStrip, _tabLook.Text);
                layer.Add(_tabDropMarker);
            }
            double x = slot < _tabChips.Count
                ? _tabChips[slot].TranslatePoint(new Point(0, 0), _tabStrip).X
                : _tabChips[_tabChips.Count - 1].TranslatePoint(new Point(_tabChips[_tabChips.Count - 1].ActualWidth, 0), _tabStrip).X;
            _tabDropMarker.X = x;
            _tabDropMarker.InvalidateVisual();
        }

        private void HideTabDropMarker()
        {
            if (_tabDropMarker == null) return;
            try
            {
                var layer = System.Windows.Documents.AdornerLayer.GetAdornerLayer(_tabStrip);
                if (layer != null) layer.Remove(_tabDropMarker);
            }
            catch (Exception fault) { Fault.Report(fault); }
            _tabDropMarker = null;
        }

        // With more tabs than fit, the strip scrolls while a tab is held near either end, so a
        // tab can be dragged to a place that is off screen (2026-09-29).
        private System.Windows.Threading.DispatcherTimer _tabDragScrollTimer;
        private int _tabDragScrollDir;
        private const double TabDragEdge = 32, TabDragStep = 14;

        private void UpdateTabDragAutoScroll()
        {
            var sv = FindElement("tabScroller") as ScrollViewer;
            if (sv == null || !_tabDragging) { _tabDragScrollDir = 0; return; }
            double x = Mouse.GetPosition(sv).X;
            _tabDragScrollDir = x < TabDragEdge ? -1 : (x > sv.ActualWidth - TabDragEdge ? 1 : 0);
            if (_tabDragScrollDir == 0) { if (_tabDragScrollTimer != null) _tabDragScrollTimer.Stop(); return; }
            if (_tabDragScrollTimer == null)
            {
                _tabDragScrollTimer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromMilliseconds(40) };
                _tabDragScrollTimer.Tick += (s, e) =>
                {
                    var v = FindElement("tabScroller") as ScrollViewer;
                    if (v == null || !_tabDragging || _tabDragScrollDir == 0) { _tabDragScrollTimer.Stop(); return; }
                    v.ScrollToHorizontalOffset(v.HorizontalOffset + _tabDragScrollDir * TabDragStep);
                    v.UpdateLayout();
                    ShowTabDropMarker(TabDropSlot(Mouse.GetPosition(_tabStrip).X));
                };
            }
            if (!_tabDragScrollTimer.IsEnabled) _tabDragScrollTimer.Start();
        }

        /// <summary>Stop dragging: capture, marker, state. Safe to call twice.</summary>
        private void EndTabDrag()
        {
            bool was = _tabDragging;
            _tabDragging = false;
            _tabDragged = null;
            _tabDragScrollDir = 0;
            if (_tabDragScrollTimer != null) _tabDragScrollTimer.Stop();
            HideTabDropMarker();
            try { if (Mouse.Captured != null) Mouse.Capture(null); } catch (Exception fault) { Fault.Report(fault); }
            if (was && _tabStripRebuildPending) RebuildTabStrip();
        }

        /// <summary>Move the tab at `from` to insertion slot `slot`; the active tab stays active.</summary>
        private void MoveTabToSlot(int from, int slot)
        {
            int docked = DockedTabCount();
            if (from < 0 || from >= docked) return;
            DocTab moving = _tabs[from];
            if (WaitsItsTurn("move", () => MoveTabToSlot(_tabs.IndexOf(moving), slot))) return;
            int to = slot > from ? slot - 1 : slot;
            if (to < 0) to = 0;
            if (to >= docked) to = docked - 1;
            if (to == from) { RebuildTabStrip(); return; }
            DocTab active = ActiveTab();
            _tabs.RemoveAt(from);
            _tabs.Insert(to, moving);
            if (active != null) _activeTabIndex = _tabs.IndexOf(active);
            RebuildTabStrip();
            // The session stores tabs in list order, so the new order survives a restart.
            try { PersistTabSession(); } catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>The insertion line shown while a tab is dragged.</summary>
        private sealed class TabDropMarker : System.Windows.Documents.Adorner
        {
            public double X = -1;
            private readonly Brush _brush;
            public TabDropMarker(UIElement strip, Brush brush) : base(strip)
            {
                _brush = brush ?? Brushes.White;
                IsHitTestVisible = false;
            }
            protected override void OnRender(DrawingContext dc)
            {
                if (X < 0) return;
                dc.DrawRectangle(_brush, null, new Rect(X - 1, 2, 2, 23));
            }
        }
    }
}
