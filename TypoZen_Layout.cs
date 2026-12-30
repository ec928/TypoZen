using System;
using System.Windows.Controls;

namespace TypoZen
{
    /// <summary>
    /// How the page is laid out, as one choice: "scroll", "page" (one page at a time) or "pages"
    /// (two side by side), and for a PDF also "spreads" (two side by side, scrolling). The toolbar's
    /// buttons and View > Layout both come here. The page answers with the columns and scroll it
    /// arrived at (view_state:), and that is what is shown.
    /// </summary>
    public partial class TypoZenWindow
    {
        /// <summary>Each layout, its toolbar button and its item in View > Layout. "spreads" is in the menu alone.</summary>
        private static readonly string[][] Layouts = {
            new[] { "scroll", "btnLayoutScroll", "mLayoutScroll" },
            new[] { "page", "btnLayoutPage", "mLayoutPage" },
            new[] { "pages", "btnLayoutPages", "mLayoutPages" },
            new[] { "spreads", "", "mLayoutSpreads" },
        };

        /// <summary>The layout documents were last in: a document new to TypoZen opens in it, and has it from then on.</summary>
        private string _documentLayout = "scroll";

        // What is on screen: what the page last told of its layout (view_state:), or "reader" for a
        // tab or the Library that the window shows itself. One field for each fact, set below and in
        // RenderViewSelectors. A tab's own layout, which comes back with it, is KeepLayout's.
        private string _viewMode = "preview";       // "source", "preview" or "reader"
        private int _viewColumns = 1;
        private string _viewScroll = "scroll";      // or "pagination"
        private DocTab _viewTab;                    // whose these are: a tab just shown has not said yet
        private bool ShownInPages { get { return _viewScroll == "pagination"; } }

        private void ShowMode(string mode)
        {
            _viewMode = mode;
            SelectSegment("btnModeSource", mode == "source");
            SelectSegment("btnModePreview", mode == "preview");
            SelectSegment("btnModeReader", mode == "reader");
        }

        /// <summary>The window has a size for each number of columns: the one left is noted, then the other's taken.</summary>
        private void ShowColumns(int columns)
        {
            if (columns == _viewColumns) return;
            try { ApplyColumnWindowGeometry(columns, _prefs.IsCode); } catch (Exception fault) { Fault.Report(fault); }
            _viewColumns = columns;
        }

        private static string LayoutOf(int columns, string scroll)
        {
            if (scroll == "pagination") return columns == 2 ? "pages" : "page";
            return columns == 2 ? "spreads" : "scroll";
        }

        private void BindLayouts()
        {
            foreach (var l in Layouts)
            {
                string layout = l[0];
                if (l[1] != "")
                {
                    _segments[l[1]] = (Button)FindElement(l[1]);
                    _segments[l[1]].Click += (s, e) => ForShownTab("layout", () => ChooseLayout(layout));
                }
                BindClick(l[2], (s, e) => ForShownTab("layout", () => { ChooseLayout(layout); ShowLayout(); }));
            }
        }

        /// <summary>The reader picked a layout.</summary>
        private void ChooseLayout(string layout)
        {
            var tab = ActiveTab();
            if (tab != _viewTab || layout != LayoutOf(_viewColumns, _viewScroll))
            {
                if (tab != null)
                {
                    KeepLayout(tab, layout);
                    if (IsBookTab(tab)) ChangePrefs(p => p.For(DocType.EPub).Columns = tab.Columns);
                    else if (!IsPdfTab(tab)) _documentLayout = layout;
                }
                SendMsg("cmd:view_set:layout:" + layout);
            }
            KeyboardToPage();
        }

        /// <summary>With the session file, the only writer of a tab's own layout.</summary>
        private static void KeepLayout(DocTab tab, string layout)
        {
            tab.Columns = layout == "pages" || layout == "spreads" ? 2 : 1;
            tab.Scroll = layout == "scroll" || layout == "spreads" ? "scroll" : "pagination";
        }

        /// <summary>A Word document in print layout: Word's own pages, one under another, with no other layout.</summary>
        private bool InWordPages(DocTab tab)
        {
            return tab != null && _prefs.WordPrintLayout && IsDocxPath(tab.FilePath);
        }

        /// <summary>Source only scrolls, Reader and a book are always in pages, a PDF has all four,
        /// and a picture or a web page has none.</summary>
        private bool LayoutAllowed(string layout)
        {
            var tab = ActiveTab();
            if (tab != null ? ShownNatively(tab) : IsNativePath(_currentFilePath)) return false;
            if (IsPdfPath(_currentFilePath) || (tab != null && IsPdfTab(tab))) return true;
            if (layout == "spreads") return false;
            if (InWordPages(tab)) return layout == "page";
            if (_viewMode == "source") return layout == "scroll";
            return layout != "scroll" || (_viewMode != "reader" && !IsEpubPath(_currentFilePath));
        }

        /// <summary>The buttons and the menu show the layout on screen, and dim what this tab cannot have.</summary>
        private void ShowLayout()
        {
            string now = LayoutOf(_viewColumns, _viewScroll);
            bool any = false, library = _librarySurfaceVisible;
            foreach (var l in Layouts)
            {
                bool can = LayoutAllowed(l[0]);
                if (l[1] != "")
                {
                    SelectSegment(l[1], l[0] == now);
                    SetControlLocked(_segments[l[1]], !can);
                }
                var mi = (MenuItem)FindElement(l[2]);
                mi.IsChecked = l[0] == now && !library;
                mi.IsEnabled = can && !library;
                any |= mi.IsEnabled;
            }
            ((MenuItem)FindElement("menuViewLayout")).IsEnabled = any;
            UpdateStatusBarBorder();
            SyncBookProgressVisibility();
        }

        /// <summary>Compute and store the layout name for this tab (and _documentLayout for non-books).</summary>
        private string ResolveTabLayout(DocTab tab)
        {
            if (tab == null) return _documentLayout;
            if (tab.Columns == 0) KeepLayout(tab, _documentLayout);
            string layout = tab.Columns == 2 ? "pages" : LayoutOf(1, tab.Scroll);
            if (!IsBookTab(tab)) _documentLayout = layout;
            return layout;
        }

        /// <summary>Lay the page out as this tab was left. A PDF's goes with its load_pdf instead.</summary>
        private void RequestTabLayout(DocTab tab)
        {
            if (tab == null || IsPdfTab(tab)) return;
            SendMsg("cmd:view_set:layout:" + ResolveTabLayout(tab));
        }
    }
}
