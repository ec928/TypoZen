using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;

namespace TypoZen
{
    /// <summary>
    /// A zoom set by hand on a PDF, kept for that PDF. PDFs are fitted to the window unless the
    /// reader zooms one, and the right zoom depends on the PDF's page size, so it is neither the
    /// documents' shared zoom nor one level for every PDF. Only zoomed PDFs have an entry:
    /// going back to the fit forgets it.
    /// </summary>
    public partial class TypoZenWindow
    {
        private Dictionary<string, double> _pdfZooms;
        private readonly RecencyOrder _pdfZoomsOrder = new RecencyOrder();
        private bool _pdfZoomsUnsaved;

        private string PdfZoomsPath() { return Path.Combine(CacheDir(), "pdf_zoom.txt"); }

        private void LoadPdfZooms()
        {
            if (_pdfZooms != null) return;
            _pdfZooms = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            _pdfZoomsOrder.Clear();
            try
            {
                if (!File.Exists(PdfZoomsPath())) return;
                foreach (string line in File.ReadAllLines(PdfZoomsPath()))
                {
                    // "<scale>\t<path>", newest first, as book_positions.txt is.
                    int tab = line.IndexOf('\t');
                    if (tab <= 0) continue;
                    double scale = ReadPdfScale(line.Substring(0, tab));
                    string path = line.Substring(tab + 1);
                    if (scale <= 0 || path.Length == 0 || _pdfZooms.ContainsKey(path)) continue;
                    _pdfZooms[path] = scale;
                    _pdfZoomsOrder.Append(path);
                    if (_pdfZooms.Count >= MaxRememberedBooks) break;
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>A scale within the PDF viewer's own limits (10-pdf.js), or 0 for the fit.</summary>
        private static double ReadPdfScale(string text)
        {
            double scale;
            return double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out scale)
                && scale >= 0.25 && scale <= 8 ? scale : 0;
        }

        /// <summary>
        /// The page's "pdf_zoom_kept:&lt;scale, 0 for the fit&gt;|gen=&lt;n&gt;". The tab has it at
        /// once, for coming back to it; the file is written with the window state, a beat after
        /// the last notch. In Privacy Mode only the tab has it.
        /// </summary>
        private void KeepPdfZoom(string arg)
        {
            int bar = arg.IndexOf("|gen=", StringComparison.Ordinal), gen;
            if (bar < 0 || !int.TryParse(arg.Substring(bar + 5), out gen) || gen != _docGen) return;
            if (_tabOpInProgress || !ActiveIsPdf()) return;
            var tab = ActiveTab();
            double scale = ReadPdfScale(arg.Substring(0, bar));
            tab.PdfZoom = scale;
            if (SuppressDocumentTraces() || string.IsNullOrEmpty(tab.FilePath)) return;
            LoadPdfZooms();
            string path = Path.GetFullPath(tab.FilePath);
            if (scale > 0) { _pdfZooms[path] = scale; _pdfZoomsOrder.Touch(path); }
            else if (!_pdfZooms.Remove(path)) return;
            _pdfZoomsUnsaved = true;
            SaveWindowStateDebounced();
        }

        /// <summary>The zoom to open this tab's PDF at, or 0 for the fit.</summary>
        private double RememberedPdfZoom(DocTab tab)
        {
            if (tab.PdfZoom >= 0) return tab.PdfZoom;
            LoadPdfZooms();
            double scale;
            return _pdfZooms.TryGetValue(Path.GetFullPath(tab.FilePath), out scale) ? scale : 0;
        }

        private void SavePdfZooms()
        {
            if (!_pdfZoomsUnsaved || _pdfZooms == null) return;
            _pdfZoomsUnsaved = false;
            try
            {
                var sb = new StringBuilder();
                foreach (string path in _pdfZoomsOrder.Newest(_pdfZooms.Keys, MaxRememberedBooks))
                    sb.AppendLine(_pdfZooms[path].ToString("0.####", CultureInfo.InvariantCulture) + "\t" + path);
                SafeFile.Write(PdfZoomsPath(), sb.ToString());
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>Clear Stored Data, with the reading positions: both name the files read.</summary>
        private void ForgetPdfZooms()
        {
            SafeFile.Delete(PdfZoomsPath());
            _pdfZooms = null;
            _pdfZoomsUnsaved = false;
            foreach (var t in _tabs) t.PdfZoom = -1;
        }
    }
}
