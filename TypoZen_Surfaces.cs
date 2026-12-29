using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// The four pages the window can show, one at a time: the editor (documents and books), the
    /// PDF reader, Chromium's own viewer (images, media, web pages) and the Library, which covers
    /// the active tab without being one. ShowSurface is the one way to change which.
    /// </summary>
    public partial class TypoZenWindow
    {
        private enum Surface { Editor, Pdf, Native, Library }

        private void ShowSurface(Surface to)
        {
            if (to == Surface.Editor) { LoadDeadPageAgain(); TakeFocusFromOtherViews(); }
            // The Library covers a reading; anything else ends it.
            if (to == Surface.Library) HidePdfSurface();
            else if (to != Surface.Pdf) LeavePdfSurface();
            else if (!_pdfSurfaceVisible && !_librarySurfaceVisible) EndReadingOn(_webView);
            if (to == Surface.Native) EndReading();
            if (to != Surface.Library) HideLibrarySurface();

            _pdfSurfaceVisible = to == Surface.Pdf;
            _librarySurfaceVisible = to == Surface.Library;
            // The Library is native as far as every guard is concerned: SendMsg keeps editor
            // commands off the hidden document, the Ctrl shortcuts that edit stand down.
            _nativeSurfaceVisible = to == Surface.Native || to == Surface.Library;
            UpdateStatusBarBorder();
            if (to == Surface.Editor) FollowPageSidebar(_editorPageSidebar);
            if (to == Surface.Pdf) FollowPageSidebar(_pdfPageSidebar);
            UpdateSearchModeStatus();

            var show = to == Surface.Pdf ? _pdfWebView : to == Surface.Native ? _nativeWebView
                : to == Surface.Library ? _libraryWebView : _webView;
            try
            {
                if (show != null)
                {
                    show.Visible = true;
                    show.BringToFront();
                    if (to == Surface.Pdf || to == Surface.Library) KeyboardToPageWhenFree();
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
            // After it, never before: hiding the one with the keyboard while no other is up made Windows
            // give the keyboard to the outline, and what was typed was lost (2026-12-25).
            foreach (var view in new[] { _webView, _pdfWebView, _nativeWebView, _libraryWebView })
                try { if (view != null && view != show) view.Visible = false; } catch (Exception fault) { Fault.Report(fault); }
            if (to == Surface.Pdf) TellPdfShown(true);
            try { ApplyZoomToWebView(); } catch (Exception fault) { Fault.Report(fault); }
            if (to != Surface.Editor && to != Surface.Pdf) return;      // PaintNativeChrome locks theirs

            // Undo what PaintNativeChrome did: the native kind in lblChapter ("Image"), blank
            // counts and locked menus, none of which the page behind puts back by itself.
            try
            {
                SetDocumentMenusEnabled(true, NativeRole.None);
                SetZoomMenusEnabled(true, NativeRole.None);
                UnlockSidebarButton();
                if (to == Surface.Pdf) return;
                if (_lblChapter != null) _lblChapter.Text = "";
                // A turn later, deliberately: this runs as part of the switch, before the page has
                // finished becoming the document again -- asking now gets the outgoing tab's
                // numbers, or nothing.
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    try { SendMsg("stats_refresh"); } catch (Exception fault) { Fault.Report(fault); }
                }), DispatcherPriority.Background);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>The page a tab is shown on. A PDF whose page is not up yet has the editor's.</summary>
        private Surface SurfaceOf(DocTab tab)
        {
            return tab != null && IsPdfTab(tab) && PdfPageUp ? Surface.Pdf
                : tab != null && IsNativeTab(tab) ? Surface.Native : Surface.Editor;
        }

        private WebView2 ActiveSurfaceView()
        {
            if (_pdfSurfaceVisible && _pdfWebView != null) return _pdfWebView;
            if (_librarySurfaceVisible && _libraryWebView != null) return _libraryWebView;
            if (_nativeSurfaceVisible && _nativeWebView != null) return _nativeWebView;
            return _webView;
        }

        /// <summary>
        /// The page messages go to: the PDF reader's while it is on screen, else the editor's, which is
        /// loaded behind the library and image tabs (ActiveSurfaceView is what is seen). Null before it is up.
        /// </summary>
        private CoreWebView2 CoreOnScreen()
        {
            if (_pdfSurfaceVisible && _pdfWebView != null && _pdfWebView.CoreWebView2 != null) return _pdfWebView.CoreWebView2;
            return _webView != null ? _webView.CoreWebView2 : null;
        }

        /// <summary>
        /// The keyboard goes to the editor before the view holding it is hidden. Hiding a view that
        /// has the focus makes Windows pass it on as Tab would: out of a web page it landed beside
        /// Source or on the outline, out of a PDF nowhere, and typing was lost until a click.
        /// </summary>
        private void TakeFocusFromOtherViews()
        {
            try
            {
                if (_webView == null) return;
                bool other = false;
                foreach (WebView2 v in new[] { _pdfWebView, _nativeWebView, _libraryWebView })
                    if (v != null && v.Visible && v.ContainsFocus) other = true;
                if (!other) return;
                _webView.Visible = true;
                _webView.BringToFront();
                KeyboardToPage(_webView);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// The keyboard to a page: the one on screen, unless told which. The page then gives it to its
        /// text or a box (04f-keyboard.js). Nothing else does this: a call that named the editor sent it
        /// behind a PDF.
        /// </summary>
        private void KeyboardToPage(WebView2 view = null)
        {
            try { view = view ?? ActiveSurfaceView(); if (view != null) view.Focus(); } catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// The same, for a page that has just come up: not while a menu is open or a button is down, which would shut the
        /// one and undo the other. A menu gives the keyboard back itself as it closes; a button's click comes first.
        /// </summary>
        private void KeyboardToPageWhenFree()
        {
            if (AnyTopMenuOpen()) return;
            var held = Mouse.Captured as UIElement;
            if (held == null) { KeyboardToPage(); return; }
            MouseEventHandler freed = null;
            freed = (s, e) =>
            {
                held.LostMouseCapture -= freed;
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    // Its click may have opened a window, or a box to type in.
                    if (ActiveHostWindow().IsActive && !(Keyboard.FocusedElement is TextBox)) KeyboardToPageWhenFree();
                }), DispatcherPriority.Input);
            };
            held.LostMouseCapture += freed;
        }

        // ---- The PDF reader's page -------------------------------------------------------

        /// <summary>
        /// The reader left the PDF. Position and edits were already stashed by the
        /// switch that called this. The renderer itself stays until the fifth open.
        /// </summary>
        private void LeavePdfSurface()
        {
            if (_pdfWebView == null && !_pdfSurfaceVisible) return;
            if (_pdfSurfaceVisible) EndReadingOn(_pdfWebView);
            if (_pdfOpens >= PdfRendererRefreshOpens && _pdfWebView != null)
                RetirePdfSurface();
            else
                HidePdfSurface();
        }

        private void HidePdfSurface()
        {
            _pdfSurfaceVisible = false;
            TellPdfShown(false);
            try { if (_pdfWebView != null) _pdfWebView.Visible = false; } catch (Exception fault) { Fault.Report(fault); }
        }

        private void TellPdfShown(bool shown)
        {
            try
            {
                if (_pdfWebView != null && _pdfWebView.CoreWebView2 != null)
                    _pdfWebView.CoreWebView2.ExecuteScriptAsync("window.__tzPdfShown=" + (shown ? "true" : "false") + ";");
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>Drop the PDF renderer. The editor's renderer, and the GPU process, stay.</summary>
        private void RetirePdfSurface()
        {
            _pdfOpens = 0;
            DiscardPdfView();
            Program.PerfMark("pdf surface: retired");
        }

        private void DiscardPdfView()
        {
            _pdfSurfaceVisible = false;
            _searchModePdf = "";            // its search went with it
            UpdateSearchModeStatus();
            _pdfPageReady = false;
            _pdfGen++;
            // Its exports go with it: their progress window waited for a page that is gone.
            foreach (var job in new List<PdfExportJob>(_pdfExportJobs.Values))
                Later(() => PdfExportFinish(job, new Dictionary<string, object> { { "cancelled", true } }));
            var tcs = _pdfReadyTcs;
            _pdfReadyTcs = null;
            if (tcs != null) tcs.TrySetResult(false);
            try { if (_pdfWebView != null && _pdfWebView.CoreWebView2 != null) _pdfCoreDying = _pdfWebView.CoreWebView2; } catch (Exception fault) { Fault.Report(fault); }
            DiscardView(ref _pdfWebView);
        }

        // ---- A page that died ------------------------------------------------------------

        private readonly Dictionary<string, DateTime> _pageDied = new Dictionary<string, DateTime>();

        /// <summary>This page has died before within the minute: not brought back by itself once more.</summary>
        private bool DiedAgain(string page)
        {
            DateTime last;
            bool again = _pageDied.TryGetValue(page, out last) && (DateTime.UtcNow - last).TotalSeconds < 60;
            _pageDied[page] = DateTime.UtcNow;
            return again;
        }

        /// <summary>
        /// Every page besides the editor's (EditorPageFailed, which also hears of the browser process) is watched with this. Only
        /// the editor's was: after its page died a PDF never opened again (2026-12-29). <paramref name="died"/>: whether it died
        /// within the minute before too.
        /// </summary>
        private void WatchPage(CoreWebView2 core, string page, Action<bool> died)
        {
            core.ProcessFailed += (s, e) =>
            {
                if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited) return;
                LogFault(page + " page: " + e.ProcessFailedKind, null);
                bool again = DiedAgain(page);
                Later(() => died(again));
            };
        }

        /// <summary>The browser process ended, and all pages with it. The tabs are kept; LoadDeadPageAgain makes the editor anew.</summary>
        private void DiscardEveryPage()
        {
            NotePdfEditsLost();
            DiscardPdfView();
            _pdfOpens = 0;
            if (_librarySurfaceVisible) HideLibrarySurface();
            DiscardLibrarySurface();
            DiscardNativeView();
            DiscardView(ref _webView);
            _mappedDocFolder = null;
            _envTask = StartWebView2Environment();
        }

        private void DiscardNativeView()
        {
            _nativeSurfaceVisible = false;
            _mappedNativeFolder = null;
            DiscardView(ref _nativeWebView);
        }

        private void NativePageDied(bool again)
        {
            if (_nativeWebView == null) return;
            bool shown = _nativeSurfaceVisible && !_librarySurfaceVisible;
            var tab = ActiveTab();
            _mappedNativeFolder = null;
            DiscardView(ref _nativeWebView);
            if (!shown || tab == null) return;
            if (again) TellOpenFailed(TabDisplayName(tab) + " stopped twice within a minute.");
            else ShowAgain(tab);
        }

        private void PdfPageDied(bool again)
        {
            if (_pdfWebView == null) return;
            var tab = ActiveTab();
            bool shown = _pdfSurfaceVisible;
            NotePdfEditsLost();
            DiscardPdfView();
            _pdfOpens = 0;
            if (!shown || tab == null) return;
            if (!again) { ShowAgain(tab); return; }
            ShowSurface(Surface.Editor);
            ShowNothingFor(tab);
            TellOpenFailed("The PDF reader stopped twice within a minute on " + TabDisplayName(tab) + ".");
        }

        /// <summary>What was written on the PDF on screen since its copy was made (StashActivePdf) went with its page.</summary>
        private void NotePdfEditsLost()
        {
            var tab = ActiveTab();
            if (tab == null || !IsPdfTab(tab) || !tab.PdfEdited) return;
            bool kept = !string.IsNullOrEmpty(tab.PdfStashPath) && File.Exists(tab.PdfStashPath);
            if (kept && !_pdfStashStale) return;
            if (!kept) tab.PdfEdited = false;
            Later(() => ThemedPrompt.Show("The PDF reader stopped. What you wrote on " + TabDisplayName(tab) + (kept ? " last" : "") + " could not be kept.",
                "PDF", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Warning));
        }

        private void ShowAgain(DocTab tab)
        {
            if (WaitsItsTurn(Tuple.Create("again", tab), () => ShowAgain(tab))) return;
            if (tab == ActiveTab()) ShowTab(tab);
        }

        /// <summary>A view taken out of the window, and its renderer ended.</summary>
        private void DiscardView(ref WebView2 view)
        {
            WebView2 wv = view;
            view = null;
            if (wv == null) return;
            try { wv.Visible = false; } catch (Exception fault) { Fault.Report(fault); }
            try { if (_webViewPanel != null) _webViewPanel.Controls.Remove(wv); } catch (Exception fault) { Fault.Report(fault); }
            try { wv.Dispose(); } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
        }
    }
}
