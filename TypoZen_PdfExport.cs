using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using Microsoft.Web.WebView2.Core;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// Saving pages and pictures from a PDF (docs/archive/pdf-and-audit-plan.md, Phase 2b).
    ///
    /// File > Save Pages as Images / Save All Images in PDF. The host asks the page what it
    /// needs for the dialog (pdf_export_ask -> pdf_export_info), shows it and a folder
    /// picker, then starts a job in the page (pdf_export_run). The page does the drawing and
    /// POSTs each file to https://localpdf/export/&lt;job&gt;/&lt;name&gt;, written here into that
    /// job's folder and nowhere else; progress and the end come back as messages.
    /// </summary>
    public partial class TypoZenWindow
    {
        /// <summary>What to save and how. The last choices are offered again next time in this session.</summary>
        private sealed class PdfExportChoices
        {
            public string Kind = "pages", Folder;      // "pages" or "images"
            public List<int> Pages;
            public bool Jpeg;
            public int Dpi = 300, Quality = 90;
            public bool SkipSmall = true, Dedupe = true, PerPage;
            // Save All Images: "original" (as stored, read by PdfPictures), "png" (all converted,
            // losslessly) or "viewer" (decoded by PDF.js in the page, the method before 0.8.2).
            public string Method = "original";
            public bool OfPages { get { return Kind == "pages"; } }
            public string Title { get { return OfPages ? "Save Pages as Images" : "Save All Images in PDF"; } }
            public PdfExportChoices Copy() { return (PdfExportChoices)MemberwiseClone(); }
        }
        private PdfExportChoices _pdfExport = new PdfExportChoices();

        private sealed class PdfExportJob
        {
            public string Id;
            public PdfExportChoices Want;
            public int Files;
            public bool Finished;
            // Pictures read straight from the file (PdfPictures): the host's part of the job,
            // what it saved, and whether the reader asked it to stop. The viewer's part, if any,
            // follows under the same job id.
            public bool CancelRequested;
            public PdfPictures.Result HostResult;
            public int ViewerPictures;
            public string HostNote;
            public Window Progress;
            public TextBlock Label;
            public ProgressBar Bar;
            public Button Cancel;
        }
        private readonly Dictionary<string, PdfExportJob> _pdfExportJobs = new Dictionary<string, PdfExportJob>();

        private void AskPdfExport(string kind)
        {
            if (!ActiveIsPdf()) return;
            SendMsg("pdf_export_ask:" + kind);
        }

        /// <summary>"1-5, 8" -> [1..5, 8] within 1..n, in order, each once; null if unreadable.</summary>
        private static List<int> ParsePageList(string text, int n)
        {
            var seen = new HashSet<int>();
            var list = new List<int>();
            foreach (string raw in (text ?? "").Split(','))
            {
                string part = raw.Trim().Replace('–', '-');
                if (part.Length == 0) continue;
                int a, b;
                int dash = part.IndexOf('-');
                if (dash > 0)
                {
                    if (!int.TryParse(part.Substring(0, dash).Trim(), out a) || !int.TryParse(part.Substring(dash + 1).Trim(), out b)) return null;
                }
                else
                {
                    if (!int.TryParse(part, out a)) return null;
                    b = a;
                }
                if (a < 1 || b < a || b > n) return null;
                for (int p = a; p <= b; p++) if (seen.Add(p)) list.Add(p);
            }
            if (list.Count == 0) return null;
            list.Sort();
            return list;
        }

        private void ShowPdfExportDialog(string json)
        {
            if (!ActiveIsPdf()) return;
            var info = Json.Read(json);
            var want = _pdfExport.Copy();
            want.Kind = Json.String(info, "kind") == "images" ? "images" : "pages";
            int n = (int)Json.Number(info, "pages"), current = Math.Max(1, (int)Json.Number(info, "page"));
            double wPt = Json.Number(info, "w"), hPt = Json.Number(info, "h");
            if (n <= 0)
            {
                ThemedPrompt.Show(this, "The PDF has not finished opening yet. Try again in a moment.", want.Title,
                    MessageBoxButton.OK, MessageBoxImage.Information);
                return;
            }

            var win = Dialogs.Make(this, want.Title, 480);
            var body = new StackPanel { Margin = new Thickness(18, 16, 18, 14) };
            Action<string> heading = text => body.Children.Add(Dialogs.Heading(text, body.Children.Count == 0 ? 0 : 12));
            // One line: what is chosen, and what is typed beside it. Typing in the box chooses its line.
            Func<string, string, bool, TextBox, string, RadioButton> radio = (group, label, on, box, after) =>
            {
                var r = Dialogs.Radio(group, label, on);
                if (box == null) { body.Children.Add(r); return r; }
                box.GotFocus += (s, e) => r.IsChecked = true;
                r.VerticalAlignment = VerticalAlignment.Center;
                r.Margin = new Thickness(0);
                body.Children.Add(Dialogs.Row(r, box, new TextBlock { Text = after, Opacity = 0.75, VerticalAlignment = VerticalAlignment.Center }));
                return r;
            };
            Func<string, double, TextBox> typed = (text, width) =>
            {
                var box = Dialogs.Box(text, 26);
                box.Width = width;
                box.Padding = new Thickness(6, 0, 6, 0);
                box.Margin = new Thickness(8, 0, 0, 0);
                return box;
            };

            RadioButton jpeg = null, method = null, viewer = null;
            var dpis = new Dictionary<int, RadioButton>();
            TextBox quality = typed(want.Quality.ToString(), 44), dpiBox = null;
            CheckBox small = null, dedupe = null, perPage = null;
            Func<int> dpi = () =>
            {
                foreach (var r in dpis) if (r.Value.IsChecked == true) return r.Key;
                int v;
                return int.TryParse(dpiBox.Text.Trim(), out v) && v >= 36 && v <= 1200 ? v : 0;
            };
            const string BadDpi = "Choose a resolution from 36 to 1200 DPI.";
            if (want.OfPages)
            {
                heading("Format");
                radio("fmt", "PNG -- lossless; best for text and diagrams", !want.Jpeg, null, null);
                jpeg = radio("fmt", "JPEG -- smaller; best for photos.  Quality", want.Jpeg, quality, "");

                heading("Resolution");
                dpis[150] = radio("dpi", "150 DPI -- screen and sharing", want.Dpi == 150, null, null);
                dpis[300] = radio("dpi", "300 DPI -- print", want.Dpi == 300, null, null);
                dpis[600] = radio("dpi", "600 DPI -- archival, fine text", want.Dpi == 600, null, null);
                bool listed = dpis.ContainsKey(want.Dpi);
                dpiBox = typed(listed ? "" : want.Dpi.ToString(), 56);
                var other = radio("dpi", "Other:", !listed, dpiBox, "  DPI");
                var size = Dialogs.Text("", 0.75, 6);
                body.Children.Add(size);
                Action show = () => size.Text = dpi() == 0 ? BadDpi
                    : "Page 1 will be " + Math.Floor(wPt / 72.0 * dpi()) + " x " + Math.Floor(hPt / 72.0 * dpi()) + " pixels.";
                foreach (var r in new List<RadioButton>(dpis.Values) { other }) r.Checked += (s, e) => show();
                dpiBox.TextChanged += (s, e) => show();
                show();
            }

            heading("Pages");
            var all = radio("pages", n == 1 ? "The page" : "All " + n + " pages", true, null, null);
            RadioButton one = null;
            var range = typed("", 140);
            if (n > 1)
            {
                one = radio("pages", "This page (p. " + current + ")", false, null, null);
                radio("pages", "Pages:", false, range, "  e.g. 1-5, 8");
            }

            if (!want.OfPages)
            {
                heading("Method");
                method = radio("method", "Original files (PdfPig accelerated)", want.Method == "original", null, null);
                radio("method", "All as PNG (PdfPig accelerated)", want.Method == "png", null, null);
                viewer = radio("method", "Images extracted via PDF.js (slowest)", want.Method == "viewer", null, null);

                heading("Options");
                small = Dialogs.Check("Skip small pictures (under 32 x 32 pixels: icons, bullets)", want.SkipSmall);
                dedupe = Dialogs.Check("Save a picture used on several pages once (a logo in every header)", want.Dedupe);
                perPage = Dialogs.Check("One subfolder per page", want.PerPage);
                foreach (var box in new[] { small, dedupe, perPage }) body.Children.Add(box);
                body.Children.Add(Dialogs.Text("Original files keeps each picture exactly as stored (a JPEG stays the same JPEG) and "
                    + "saves the rest as lossless PNG. Every picture is saved at the size it is stored in the "
                    + "PDF, not as it looks on the page. One PdfPig cannot copy as it is -- with transparency, "
                    + "some scans -- is extracted via PDF.js instead. Page text is never included.", 0.75, 12));
            }

            Button ok;
            Dialogs.Fill(win, body, DialogTheme.OkCancel(win, "Choose Folder...", out ok));
            if (!Dialogs.Accepted(win, ok, () =>
            {
                want.Pages = ParsePageList(all.IsChecked == true ? "1-" + n : one.IsChecked == true ? current.ToString() : range.Text, n);
                if (want.Pages == null) return "Pages must be numbers from 1 to " + n + ", like 1-5, 8.";
                if (!want.OfPages) return null;
                want.Dpi = dpi();
                if (want.Dpi == 0) return BadDpi;
                int q;
                want.Jpeg = jpeg.IsChecked == true;
                if (!want.Jpeg) return null;
                if (!int.TryParse(quality.Text.Trim(), out q) || q < 1 || q > 100) return "JPEG quality is a number from 1 to 100 (90 is a good choice).";
                want.Quality = q;
                return null;
            })) return;
            if (!want.OfPages)
            {
                want.SkipSmall = small.IsChecked == true;
                want.Dedupe = dedupe.IsChecked == true;
                want.PerPage = perPage.IsChecked == true;
                want.Method = viewer.IsChecked == true ? "viewer" : method.IsChecked == true ? "original" : "png";
            }
            _pdfExport = want;

            string start = want.Folder;
            if (string.IsNullOrEmpty(start) || !Directory.Exists(start))
                try { start = Path.GetDirectoryName(_currentFilePath); } catch (Exception fault) { Fault.Report(fault); start = null; }
            string folder = FolderPicker.Pick(this, want.OfPages ? "Save the pages in" : "Save the pictures in", start);
            if (string.IsNullOrEmpty(folder)) return;
            want.Folder = folder;
            StartPdfExport(want.Copy());
        }

        private void StartPdfExport(PdfExportChoices want)
        {
            var job = new PdfExportJob { Id = Guid.NewGuid().ToString("N"), Want = want };
            _pdfExportJobs[job.Id] = job;
            ShowPdfExportProgress(job);
            if (!want.OfPages && want.Method != "viewer") StartDirectPictureExport(job);
            else SendViewerExport(job, want.Pages, null);
        }

        /// <summary>The page's own export (PDF.js). `only`: the pictures the host left to it.</summary>
        private void SendViewerExport(PdfExportJob job, List<int> pages, Dictionary<string, object> only)
        {
            var w = job.Want;
            var run = new Dictionary<string, object>
            {
                { "job", job.Id }, { "kind", w.Kind }, { "pages", pages }, { "format", w.OfPages && w.Jpeg ? "jpeg" : "png" }, { "dpi", w.Dpi },
                { "quality", w.Quality }, { "skipSmall", w.SkipSmall }, { "dedupe", w.Dedupe }, { "perPage", w.PerPage },
                { "base", Path.GetFileNameWithoutExtension(_currentFilePath ?? "PDF") }
            };
            if (only != null) run["only"] = only;
            SendMsg("pdf_export_run:" + Json.Text(run));
        }

        /// <summary>
        /// Save All Images read straight from the file (PdfPictures), off the UI thread. What it
        /// cannot hand over as it is goes to the viewer afterwards, picture by picture; a file it
        /// cannot open at all (a password typed into the viewer, a PDF it cannot parse) goes to
        /// the viewer whole.
        /// </summary>
        private void StartDirectPictureExport(PdfExportJob job)
        {
            var w = job.Want;
            DocTab tab = ActiveTab();
            // The PDF on screen: its unsaved-changes copy when there is one, as ShowPdf serves it.
            string source = (tab != null && tab.PdfEdited && !string.IsNullOrEmpty(tab.PdfStashPath) && File.Exists(tab.PdfStashPath))
                ? tab.PdfStashPath : _currentFilePath;
            string baseName = SafeExportName(Path.GetFileNameWithoutExtension(_currentFilePath ?? "PDF"));
            if (baseName.Length == 0) baseName = "PDF";
            System.Threading.Tasks.Task.Run(() =>
            {
                PdfPictures.Result r = null;
                string why = null;
                try
                {
                    r = PdfPictures.Extract(source, w.Pages, w.Folder, baseName, w.Method == "png", w.SkipSmall, w.Dedupe, w.PerPage,
                        () => job.CancelRequested,
                        (done, files) => Dispatcher.BeginInvoke(new Action(() =>
                            ShowPdfExportCount(job, done, w.Pages.Count, files))));
                }
                catch (Exception ex) { why = ex.Message; LogFault("pdf pictures", ex); }
                Dispatcher.BeginInvoke(new Action(() => FinishDirectPictureExport(job, r, why)));
            });
        }

        private void FinishDirectPictureExport(PdfExportJob job, PdfPictures.Result r, string why)
        {
            if (job.Finished) return;
            if (r == null)
            {
                // Nothing read: the viewer does the whole job, and the result says why.
                job.HostNote = "The pictures were saved by the viewer's method: the PDF could not be read directly"
                    + (string.IsNullOrEmpty(why) ? "." : " (" + why + ").");
                SendViewerExport(job, job.Want.Pages, null);
                return;
            }
            job.HostResult = r;
            job.Files += r.Files;
            if (r.Cancelled || r.Fallbacks.Count == 0 || job.CancelRequested)
            {
                PdfExportFinish(job, new Dictionary<string, object> { { "job", job.Id }, { "cancelled", r.Cancelled || job.CancelRequested } });
                return;
            }
            // The rest, by page: the sizes to find there (or every picture, for a page the host
            // could not read at all), numbered on after the ones the host already saved.
            var only = new Dictionary<string, object>();
            var fallbackPages = new List<int>();
            foreach (var f in r.Fallbacks)
            {
                string key = f.Page.ToString();
                object o;
                Dictionary<string, object> entry;
                if (only.TryGetValue(key, out o)) entry = (Dictionary<string, object>)o;
                else
                {
                    int start;
                    r.WrittenOnPage.TryGetValue(f.Page, out start);
                    List<int[]> saved;
                    r.SavedSizesOnPage.TryGetValue(f.Page, out saved);
                    entry = new Dictionary<string, object> { { "sizes", new List<int[]>() }, { "all", false }, { "start", start },
                        { "saved", saved ?? new List<int[]>() } };
                    only[key] = entry;
                    fallbackPages.Add(f.Page);
                }
                if (f.Width < 0) entry["all"] = true;
                else ((List<int[]>)entry["sizes"]).Add(new[] { f.Width, f.Height });
            }
            fallbackPages.Sort();
            job.ViewerPictures = r.Fallbacks.Count;
            if (job.Label != null) job.Label.Text = "Saving " + r.Fallbacks.Count + (r.Fallbacks.Count == 1 ? " picture" : " pictures") + " by the viewer's method...";
            SendViewerExport(job, fallbackPages, only);
        }

        private void ShowPdfExportProgress(PdfExportJob job)
        {
            var win = Dialogs.Make(this, job.Want.OfPages ? "Saving pages" : "Saving pictures", 420);
            var root = new StackPanel { Margin = new Thickness(18, 16, 18, 16) };
            job.Label = Dialogs.Text("Starting...");
            job.Bar = new ProgressBar { Height = 8, Minimum = 0, Maximum = Math.Max(1, job.Want.Pages.Count), Margin = new Thickness(0, 12, 0, 0) };
            job.Cancel = new Button { Content = "Cancel", MinWidth = 88, Height = 30, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 16, 0, 0), IsCancel = true };
            root.Children.Add(job.Label); root.Children.Add(job.Bar); root.Children.Add(job.Cancel);
            win.Content = root;
            Action stop = () =>
            {
                if (job.Finished) return;
                job.CancelRequested = true;                 // the host's part, if it is running
                SendMsg("pdf_export_cancel:" + job.Id);
                job.Label.Text = "Stopping after this page...";
                job.Cancel.IsEnabled = false;
            };
            job.Cancel.Click += (s, e) => stop();
            win.Closing += (s, e) => { if (!job.Finished) { e.Cancel = true; stop(); } };
            job.Progress = win;
            try { win.Show(); } catch (Exception fault) { Fault.Report(fault); }
        }

        private void PdfExportProgress(string body)
        {
            // "<job>|<pages done>|<pages in all>|<files saved>"
            string[] p = body.Split('|');
            PdfExportJob job;
            if (p.Length < 4 || !_pdfExportJobs.TryGetValue(p[0], out job)) return;
            int done, total, files;
            int.TryParse(p[1], out done); int.TryParse(p[2], out total); int.TryParse(p[3], out files);
            Dispatcher.BeginInvoke(new Action(() => ShowPdfExportCount(job, done, total, files)));
        }

        private static void ShowPdfExportCount(PdfExportJob job, int done, int total, int files)
        {
            if (job.Finished) return;
            job.Bar.Value = Math.Min(job.Bar.Maximum, done);
            if (job.Cancel.IsEnabled)
                job.Label.Text = "Page " + Math.Min(total, done + 1) + " of " + total + " -- " + Count(files, "file") + " saved";
        }

        private void PdfExportDone(string json)
        {
            var r = Json.Read(json);
            if (r == null || !r.ContainsKey("job")) return;
            PdfExportJob job;
            if (!_pdfExportJobs.TryGetValue(Convert.ToString(r["job"]), out job)) return;
            PdfExportFinish(job, r);
        }

        /// <summary>
        /// The end of a job: the page's result, with the host's own part added when it read
        /// pictures straight from the file. Summed here so the reader gets one report.
        /// </summary>
        private void PdfExportFinish(PdfExportJob job, Dictionary<string, object> r)
        {
            string id = job.Id;
            if (!_pdfExportJobs.ContainsKey(id)) return;
            var h = job.HostResult;
            if (h != null)
            {
                Func<string, int, int> add = (key, extra) => { int v = (int)Json.Number(r, key) + extra; r[key] = v; return v; };
                add("originals", h.Originals); add("small", h.Small); add("repeats", h.Repeats); add("unreadable", h.Unreadable);
                r["viewer"] = job.ViewerPictures;
            }
            if (!r.ContainsKey("kind")) r["kind"] = job.Want.Kind;
            _pdfExportJobs.Remove(id);
            job.Finished = true;
            try { if (job.Progress != null) job.Progress.Close(); } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }

            int files = job.Files;                        // what was actually written here
            bool pages = job.Want.OfPages;
            string error = Json.String(r, "error") ?? "";
            bool cancelled = r.ContainsKey("cancelled") && Convert.ToBoolean(r["cancelled"]);
            string what = pages ? (files == 1 ? "page" : "pages") : (files == 1 ? "picture" : "pictures");
            var sb = new StringBuilder();
            if (!string.IsNullOrEmpty(error)) sb.Append("Saving stopped: " + error + "\n\n");
            else if (cancelled) sb.Append("Cancelled.\n\n");
            if (files == 0 && !pages && string.IsNullOrEmpty(error) && !cancelled)
                sb.Append("No pictures were found on those pages.");
            else
                sb.Append("Saved " + files + " " + what + " to\n" + job.Want.Folder);
            int reduced = (int)Json.Number(r, "reduced"), originals = (int)Json.Number(r, "originals");
            int small = (int)Json.Number(r, "small"), repeats = (int)Json.Number(r, "repeats");
            if (reduced > 0) sb.Append("\n\n" + reduced + (reduced == 1 ? " page was" : " pages were") + " too large to draw at that resolution and "
                                       + (reduced == 1 ? "was" : "were") + " saved smaller.");
            if (!pages)
            {
                var notes = new List<string>();
                if (originals > 0) notes.Add(originals + " kept " + (originals == 1 ? "its" : "their") + " original JPEG bytes");
                if (small > 0) notes.Add(small + " small " + (small == 1 ? "picture was" : "pictures were") + " skipped");
                if (repeats > 0) notes.Add(repeats + " repeated " + (repeats == 1 ? "picture was" : "pictures were") + " saved once");
                int unreadable = (int)Json.Number(r, "unreadable");
                if (unreadable > 0) notes.Add(unreadable + (unreadable == 1 ? " picture" : " pictures") + " could not be read and " + (unreadable == 1 ? "was" : "were") + " left out");
                int viewer = (int)Json.Number(r, "viewer");
                if (viewer > 0) notes.Add(viewer + (viewer == 1 ? " picture was" : " pictures were") + " saved by the viewer's method (transparency, some scans)");
                if (notes.Count > 0) sb.Append("\n\n" + string.Join("; ", notes) + ".");
                if (!string.IsNullOrEmpty(job.HostNote)) sb.Append("\n\n" + job.HostNote);
            }
            // A test run keeps quiet; the result goes to the page for the test to read.
            if (_pdfExportTestMode)
            {
                r["files"] = files;
                if (!string.IsNullOrEmpty(job.HostNote)) r["note"] = job.HostNote;
                try { SendMsg("pdf_export_result:" + Json.Text(r)); } catch (Exception fault) { Fault.Report(fault); }
                return;
            }
            if (files > 0)
            {
                sb.Append("\n\nOpen the folder?");
                var ans = ThemedPrompt.Show(sb.ToString(), job.Want.Title,
                    WinForms.MessageBoxButtons.YesNo, WinForms.MessageBoxIcon.Information);
                if (ans == WinForms.DialogResult.Yes)
                {
                    Folders.Show(job.Want.Folder);
                }
            }
            else
            {
                ThemedPrompt.Show(this, sb.ToString(), job.Want.Title,
                    MessageBoxButton.OK, MessageBoxImage.Information);
            }
        }

        // Tests (--debug only): run an export without the dialog or the folder picker, into a
        // folder under the temp directory, and keep the result instead of showing it.
        private bool _pdfExportTestMode;

        private void StartPdfExportForTest(string json)
        {
            if (!Program.DebugLogEnabled) return;
            try
            {
                var d = Json.Read(json);
                string folder = Path.GetFullPath(Convert.ToString(d["folder"]));
                if (!folder.StartsWith(Path.GetFullPath(Path.GetTempPath()), StringComparison.OrdinalIgnoreCase)) return;
                var pages = new List<int>();
                foreach (object o in (System.Collections.IEnumerable)d["pages"]) pages.Add(Convert.ToInt32(o));
                _pdfExportTestMode = true;
                Directory.CreateDirectory(folder);
                StartPdfExport(new PdfExportChoices
                {
                    Kind = Json.String(d, "kind"), Folder = folder, Pages = pages, Jpeg = Json.String(d, "format") == "jpeg",
                    Dpi = (int)Json.Number(d, "dpi"), Quality = (int)Json.Number(d, "quality"),
                    SkipSmall = Convert.ToBoolean(d["skipSmall"]), Dedupe = Convert.ToBoolean(d["dedupe"]), PerPage = Convert.ToBoolean(d["perPage"]),
                    // The viewer's method unless the test names another: pdf-export-app predates them.
                    Method = Json.String(d, "method") ?? "viewer"
                });
            }
            catch (Exception ex) { LogFault("pdf export test", ex); }
        }

        /// <summary>A file the page is handing over for an export job.</summary>
        private void WritePdfExportFile(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs e, string rest)
        {
            Func<int, string, CoreWebView2WebResourceResponse> reply = (code, text) =>
                core.Environment.CreateWebResourceResponse(null, code, text,
                    "Access-Control-Allow-Origin: *\r\nCache-Control: no-store");
            try
            {
                int slash = rest.IndexOf('/');
                PdfExportJob job;
                if (slash <= 0 || !string.Equals(e.Request.Method, "POST", StringComparison.OrdinalIgnoreCase)
                    || !_pdfExportJobs.TryGetValue(Uri.UnescapeDataString(rest.Substring(0, slash)), out job)
                    || job.Finished || e.Request.Content == null)
                {
                    e.Response = reply(403, "Forbidden");
                    return;
                }
                // At most one subfolder, each part a plain file name: nothing can climb out
                // of the folder the reader chose.
                string[] parts = rest.Substring(slash + 1).Split('/');
                if (parts.Length > 2) { e.Response = reply(400, "Bad Request"); return; }
                string dir = job.Want.Folder;
                for (int i = 0; i < parts.Length - 1; i++)
                {
                    string d = SafeExportName(Uri.UnescapeDataString(parts[i]));
                    if (d.Length == 0) { e.Response = reply(400, "Bad Request"); return; }
                    dir = Path.Combine(dir, d);
                }
                string name = SafeExportName(Uri.UnescapeDataString(parts[parts.Length - 1]));
                string ext = Path.GetExtension(name).ToLowerInvariant();
                if (name.Length == 0 || (ext != ".png" && ext != ".jpg")) { e.Response = reply(400, "Bad Request"); return; }
                Directory.CreateDirectory(dir);
                // Never over an existing file: a second export beside the first gets " (2)".
                string path = Path.Combine(dir, name);
                for (int k = 2; File.Exists(path); k++)
                    path = Path.Combine(dir, Path.GetFileNameWithoutExtension(name) + " (" + k + ")" + ext);
                using (var fs = new FileStream(path, FileMode.CreateNew, FileAccess.Write))
                    e.Request.Content.CopyTo(fs);
                job.Files++;
                e.Response = reply(200, "OK");
            }
            catch (Exception ex)
            {
                LogFault("pdf export write", ex);
                try { e.Response = reply(500, "Error"); } catch (Exception fault) { Fault.Report(fault); }
            }
        }

        private static string SafeExportName(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var bad = Path.GetInvalidFileNameChars();
            var sb = new StringBuilder();
            foreach (char c in s) sb.Append(Array.IndexOf(bad, c) >= 0 ? '_' : c);
            string r = sb.ToString().Trim().TrimEnd('.').Trim();
            return r.Length > 150 ? r.Substring(0, 150) : r;
        }
    }
}
