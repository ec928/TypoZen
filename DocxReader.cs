namespace TypoZen
{
    using System;
    using System.Collections.Generic;
    using System.Drawing;
    using System.Drawing.Imaging;
    using System.Globalization;
    using System.IO;
    using System.IO.Compression;
    using System.Linq;
    using System.Text;
    using System.Xml;

    /// <summary>
    /// Reads a Word (.docx) package into the exact "fmt":2 book payload EpubReader produces,
    /// so .docx files open read-only in TypoZen's existing Book/Reader surface with zero JS changes.
    /// Pure .NET Framework 4.7.2 (System.IO.Compression + System.Xml + System.Drawing); zero extra DLLs.
    /// </summary>
    public static class DocxReader
    {
        private const string PayloadFormat = "\"fmt\":2";
        private const long MaxXmlBytes = 64L * 1024L * 1024L;
        private const long MaxMediaBytes = 32L * 1024L * 1024L;

        private const string DocxCss =
            "table.docx-tbl{border-collapse:collapse;width:100%;margin:1em 0;font-size:0.95em;}" +
            "table.docx-tbl th,table.docx-tbl td{border:1px solid currentColor;border-color:color-mix(in srgb,currentColor 25%,transparent);padding:0.4em 0.6em;vertical-align:top;text-align:left;}" +
            "table.docx-tbl th{font-weight:600;background:color-mix(in srgb,currentColor 6%,transparent);}" +
            "img.docx-img{max-width:100%;height:auto;display:block;margin:0.8em auto;}" +
            "img.docx-img-inline{max-width:100%;height:auto;vertical-align:baseline;}" +
            ".docx-center{text-align:center;}.docx-right{text-align:right;}.docx-justify{text-align:justify;}" +
            "blockquote.docx-quote{margin:0.8em 0 0.8em 1.2em;padding-left:0.9em;border-left:3px solid currentColor;border-left-color:color-mix(in srgb,currentColor 35%,transparent);opacity:0.9;}" +
            "pre.docx-code{font-family:Consolas,'Cascadia Mono','Courier New',monospace;font-size:0.9em;white-space:pre-wrap;padding:0.6em 0.8em;background:color-mix(in srgb,currentColor 6%,transparent);border-radius:4px;}" +
            "code.docx-code{font-family:Consolas,'Cascadia Mono','Courier New',monospace;font-size:0.9em;}" +
            "div.docx-textbox{margin:0.8em 0;padding:0.6em 0.9em;border:1px solid currentColor;border-color:color-mix(in srgb,currentColor 25%,transparent);border-radius:4px;}" +
            "sup.docx-fn-ref{font-size:0.75em;line-height:0;}" +
            "hr.docx-hr{border:none;border-top:1px solid currentColor;opacity:0.25;margin:1.2em 0;}" +
            "ol.docx-a{list-style-type:lower-alpha;}ol.docx-A{list-style-type:upper-alpha;}ol.docx-i{list-style-type:lower-roman;}ol.docx-I{list-style-type:upper-roman;}";

        /// <summary>Empty paragraphs waiting for the next block: each one's line, and its space before and after.</summary>
        private sealed class GapList
        {
            public readonly List<string> Full = new List<string>();    // line + both spaces (floats use this)
            public readonly List<string> Lines = new List<string>();   // the line alone
            public readonly List<double> Before = new List<double>();
            public readonly List<double> After = new List<double>();
            public int Count { get { return Full.Count; } }
            public void Clear() { Full.Clear(); Lines.Clear(); Before.Clear(); After.Clear(); }
        }

        private sealed class StyleInfo
        {
            public string Id;
            public string Name;
            public string BasedOn;
            public int HeadingLevel; // 1..6, 0 = none
            public string NumId;
            public int Ilvl = -1;
            public bool IsQuote;
            public bool IsCode;
            public bool Bold;
            public bool Italic;
            public bool PageBreakBefore;
            public string Align;
            // Print Layout only.
            public string Type = "paragraph";
            public bool IsDefault;
            public bool TableBorders;
            public string CellMar;              // a table style's w:tblCellMar as CSS (Print Layout)
            public WFmt Fmt = new WFmt();
            public WFmt Resolved;       // with its basedOn chain (and, for paragraph styles, the document defaults)
            public string CssClass;     // "ws-<id>" once used
        }

        /// <summary>
        /// Word's own formatting, for Print Layout (View menu, js/modules/11-print-layout.js).
        ///
        /// The Reader shows a Word document in the reader's type and theme; Print Layout shows
        /// it the way Word draws it. Both come from one pass over the document: what Print
        /// Layout needs travels as class names on the Reader's markup, which no Reader rule
        /// matches, plus a stylesheet and page description beside it in the payload ("print").
        /// The Reader is unchanged by any of it.
        /// </summary>
        private sealed class WFmt
        {
            public string Font;          // a named font (w:ascii / w:hAnsi)
            public string FontTheme;     // or a theme font (minorHAnsi, majorHAnsi...)
            public double Size;          // points; 0 = unset
            public string Color;         // RRGGBB; null = unset
            public string Highlight;     // w:highlight name
            public string Shade;         // RRGGBB background
            public int Bold = -1, Italic = -1, Caps = -1, SmallCaps = -1, Underline = -1, Strike = -1;
            public string Align;
            public double Before = -1, After = -1;    // points
            public int ContextSp = -1;                // w:contextualSpacing: no space between paragraphs of one style
            public string BdrBottom;                  // w:pBdr/w:bottom as CSS; "" = none; null = unset
            public string BdrTop, BdrLeft, BdrRight;  // the other sides, the same way
            public double Line = -1;                  // w:line, twips or 240ths
            public string LineRule;
            public double IndLeft = double.NaN, IndRight = double.NaN, IndFirst = double.NaN;  // points; IndFirst < 0 = hanging
            public List<KeyValuePair<double, string>> Tabs;   // position (points) -> left/right/center/decimal/clear

            public void FillFrom(WFmt p)
            {
                if (p == null) return;
                if (Font == null && FontTheme == null) { Font = p.Font; FontTheme = p.FontTheme; }
                if (Size <= 0) Size = p.Size;
                if (Color == null) Color = p.Color;
                if (Highlight == null) Highlight = p.Highlight;
                if (Shade == null) Shade = p.Shade;
                if (Bold < 0) Bold = p.Bold;
                if (Italic < 0) Italic = p.Italic;
                if (Caps < 0) Caps = p.Caps;
                if (SmallCaps < 0) SmallCaps = p.SmallCaps;
                if (Underline < 0) Underline = p.Underline;
                if (Strike < 0) Strike = p.Strike;
                if (Align == null) Align = p.Align;
                if (Before < 0) Before = p.Before;
                if (After < 0) After = p.After;
                if (ContextSp < 0) ContextSp = p.ContextSp;
                if (BdrBottom == null) BdrBottom = p.BdrBottom;
                if (BdrTop == null) BdrTop = p.BdrTop;
                if (BdrLeft == null) BdrLeft = p.BdrLeft;
                if (BdrRight == null) BdrRight = p.BdrRight;
                if (Line < 0) { Line = p.Line; LineRule = p.LineRule; }
                if (double.IsNaN(IndLeft)) IndLeft = p.IndLeft;
                if (double.IsNaN(IndRight)) IndRight = p.IndRight;
                if (double.IsNaN(IndFirst)) IndFirst = p.IndFirst;
                Tabs = MergeTabs(p.Tabs, Tabs);
            }

            public WFmt Clone()
            {
                var c = (WFmt)MemberwiseClone();
                if (Tabs != null) c.Tabs = new List<KeyValuePair<double, string>>(Tabs);
                return c;
            }
        }

        private sealed class PageSetup
        {
            public double W = 612, H = 792;                       // points (US Letter until the document says)
            public double Top = 72, Right = 72, Bottom = 72, Left = 72;
            public double Header = 36, Footer = 36;
            public bool TitlePg;
            public string Type = "nextPage";                      // how the section starts: nextPage, continuous, oddPage...
            public string PgFmt;                                  // w:pgNumType fmt: decimal, lowerRoman...
            public int PgStart = -1;                              // w:pgNumType start; -1 = carry on counting
            public Dictionary<string, string> HeaderRefs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, string> FooterRefs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        }

        private sealed class FieldFrame
        {
            public StringBuilder Instr = new StringBuilder();
            public bool Separated;
            public string Replace;   // PAGE / NUMPAGES when the page fills it in
        }

        private sealed class RelInfo
        {
            public string Target;
            public bool External;
            public string Type;
        }

        private sealed class NumLevel
        {
            public string Format; // bullet, decimal, lowerLetter, upperLetter, lowerRoman, upperRoman, none
            public int Start = 1;
            public double IndLeft = double.NaN;   // points, Print Layout only
            public string Text;                   // lvlText, e.g. "%1.%2" (Print Layout's heading numbers)
            public string Suff = "tab";           // what follows the number: tab, space, nothing
            public string Font;                   // the level's rFonts (a bullet's Symbol, Wingdings...)
        }

        private sealed class NumDef
        {
            public string AbstractId;
            public Dictionary<int, NumLevel> Overrides = new Dictionary<int, NumLevel>();
        }

        private sealed class ListFrame
        {
            public int Level;
            public string Tag;   // "ul" or "ol"
            public string NumId;
        }

        private sealed class SectionBuf
        {
            public string Href;
            public StringBuilder Html = new StringBuilder();
            public bool HasInk;
        }

        private sealed class NoteItem
        {
            public string Key;
            public int Number;
            public string Html;
        }

        private sealed class ParseContext
        {
            public ZipArchive Zip;
            public string CacheDir;
            public Dictionary<string, StyleInfo> Styles = new Dictionary<string, StyleInfo>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, Dictionary<int, NumLevel>> AbstractNums = new Dictionary<string, Dictionary<int, NumLevel>>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, NumDef> Nums = new Dictionary<string, NumDef>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, RelInfo> Rels = new Dictionary<string, RelInfo>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, string> ExtractedMedia = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, string> FootnoteHtml = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, string> EndnoteHtml = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            public List<NoteItem> UsedFootnotes = new List<NoteItem>();
            public List<NoteItem> UsedEndnotes = new List<NoteItem>();
            public Dictionary<string, int> UsedFootnoteNums = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, int> UsedEndnoteNums = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            public List<SectionBuf> Sections = new List<SectionBuf>();
            public SectionBuf Current;
            public List<ListFrame> ListStack = new List<ListFrame>();
            public int HeadingSeq;
            public int NumValue;                 // Print Layout: the count NextNumber just gave this paragraph (0 = none)
            public int MediaSeq;
            // A diagram (EMF/WMF) is converted to PNG after the open, not during it
            // (QueueMetafiles): its size, from its header, so the page can keep its space.
            public Dictionary<string, int[]> MediaSize = new Dictionary<string, int[]>(StringComparer.Ordinal);
            public List<string> PendingMeta = new List<string>();   // "entry\tfile", in document order

            // Print Layout only (see WFmt). Off for the Reader's parse, which opens the document
            // and must cost what it always did; on for the second parse, in the background.
            public bool Print;
            public bool ReuseMedia;              // the Reader's parse already wrote the images
            public WFmt Defaults = new WFmt();
            public string DefaultParaStyle;
            public string MajorFont, MinorFont;
            public Dictionary<string, string> CssMap = new Dictionary<string, string>(StringComparer.Ordinal);
            public StringBuilder DirectCss = new StringBuilder();
            public StringBuilder TableCss = new StringBuilder();
            public Dictionary<string, string> CellMarCss = new Dictionary<string, string>();   // tblCellMar padding -> class
            public Dictionary<string, string> ListMarkerCss = new Dictionary<string, string>();   // list number format -> class
            public HashSet<string> TableStylesEmitted = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, int> FontIndex = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            public List<string> Fonts = new List<string>();
            public List<StyleInfo> UsedStyles = new List<StyleInfo>();
            public PageSetup Page = new PageSetup();
            public List<PageSetup> PageSections = new List<PageSetup>();   // every section but the last (that is Page)
            public int PendingSection;           // the next block starts this section (1-based); 0 = none
            public bool PendingBreak;            // the next block starts a page
            public GapList PendingGap = new GapList();   // empty paragraphs before the next block
            public double LastAfter;             // the space after the paragraph before them (0 after a table)
            public string LastStyle;             // the paragraph before's style (null after a table)
            public bool LastContextSp;           // and whether it has w:contextualSpacing
            public string LastBdr;               // and its borders (BorderKey)
            public int CellDepth;                // inside a table cell: gaps belong to the cell's next paragraph
            public int NoFloat;                  // inside a text box or a note: shapes stay in the text
            public int TextBoxDepth;             // inside a text box (Print Layout sizes its lines by the mark)
            public Dictionary<string, int[]> NumCounters = new Dictionary<string, int[]>();   // per abstractNum, Print Layout
            public List<string> PendingFloats = new List<string>();   // lines waiting for a paragraph to ride in
            public bool FieldMode;               // parsing a header or footer: PAGE/NUMPAGES become placeholders
            public List<FieldFrame> Fields = new List<FieldFrame>();
            public bool HasRenderedBreaks;       // Word recorded where it last broke pages
        }

        /// <summary>Print Layout's markup for a document, beside its payload in the cache folder.</summary>
        private const string PrintDocsFile = "print-layout.json";
        private const string StampFile = ".typozen-stamp";

        private static readonly HashSet<string> PrintJobs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        /// <summary>
        /// Print Layout's markup is a second parse of the document, made in the background once
        /// the Reader has it: the Word formatting it carries (class names, tab stops, column
        /// widths, the stylesheet) more than doubled the HTML and added 10-30 ms to every open
        /// when it rode in the payload. Written whole or not at all (a temporary file, then a
        /// rename), so Print Layout never reads half of it. Nothing to do if it is there.
        /// </summary>
        private static void QueuePrintLayout(string docxPath, string dir, string stamp)
        {
            try
            {
                string dest = Path.Combine(dir, PrintDocsFile);
                if (File.Exists(dest)) return;
                // One job per version of the document: a job for the version before (the file
                // was saved again while it ran) must not stop this one.
                string job = dir + "|" + stamp;
                lock (PrintJobs) { if (!PrintJobs.Add(job)) return; }
                System.Threading.ThreadPool.QueueUserWorkItem(delegate
                {
                    try { WritePrintLayout(docxPath, dir, dest, stamp); }
                    catch { }
                    finally { lock (PrintJobs) PrintJobs.Remove(job); }
                });
            }
            catch { }
        }

        private static void WritePrintLayout(string docxPath, string dir, string dest, string stamp)
        {
            using (var zip = ZipFile.OpenRead(docxPath))
            {
                var docEntry = FindEntry(zip, "word/document.xml");
                if (docEntry == null || docEntry.Length > MaxXmlBytes) return;
                var ctx = new ParseContext { Zip = zip, CacheDir = dir, Print = true, ReuseMedia = true };
                ParseBody(zip, docEntry, ctx);
                string meta = BuildPrintJson(ctx);
                var docs = new List<string>();
                foreach (var sec in ctx.Sections)
                {
                    if (!sec.HasInk && ctx.Sections.Count > 1) continue;
                    docs.Add(JsonStr("<!DOCTYPE html><html><body>" + sec.Html.ToString() + "</body></html>"));
                }
                string tmp = dest + "." + Guid.NewGuid().ToString("N") + ".tmp";
                File.WriteAllText(tmp, "{\"meta\":" + meta + ",\"docs\":[" + string.Join(",", docs) + "]}", new UTF8Encoding(false));
                // The Reader has moved on to a newer version of the document: these pages are
                // the old one's.
                string now = null;
                try { now = File.ReadAllText(Path.Combine(dir, StampFile)); } catch { }
                if (now != stamp) { try { File.Delete(tmp); } catch { } return; }
                if (File.Exists(dest)) File.Delete(dest);
                File.Move(tmp, dest);
            }
        }

        /// <summary>The diagrams still to be drawn, one "entry\tfile" a line; gone when all are.</summary>
        private const string PendingMediaFile = ".typozen-media-pending";

        /// <summary>
        /// Draw the document's diagrams (EMF/WMF) into their PNGs in the background, in
        /// document order, each written whole (a temporary file, then a rename) so the page
        /// never loads half of one. The list stays until every one is drawn, so a session
        /// closed part way through finishes them at the next open.
        /// </summary>
        private static void QueueMetafiles(string docxPath, string dir, string stamp)
        {
            try
            {
                string list = Path.Combine(dir, PendingMediaFile);
                if (!File.Exists(list)) return;
                string job = "media|" + dir + "|" + stamp;
                lock (PrintJobs) { if (!PrintJobs.Add(job)) return; }
                System.Threading.ThreadPool.QueueUserWorkItem(delegate
                {
                    try { DrawMetafiles(docxPath, dir, list, stamp); }
                    catch { }
                    finally { lock (PrintJobs) PrintJobs.Remove(job); }
                });
            }
            catch { }
        }

        private static bool StillCurrent(string dir, string stamp)
        {
            try { return File.ReadAllText(Path.Combine(dir, StampFile)) == stamp; } catch { return false; }
        }

        private static void DrawMetafiles(string docxPath, string dir, string list, string stamp)
        {
            string[] lines = File.ReadAllLines(list);
            using (var zip = ZipFile.OpenRead(docxPath))
            {
                foreach (string line in lines)
                {
                    int tab = line.IndexOf('\t');
                    if (tab <= 0) continue;
                    // The document was saved again, or its folder pruned: these are not its pictures.
                    if (!StillCurrent(dir, stamp)) return;
                    string dest = Path.Combine(dir, "media", line.Substring(tab + 1));
                    if (File.Exists(dest)) continue;
                    var entry = FindEntry(zip, line.Substring(0, tab));
                    if (entry == null) continue;
                    string tmp = dest + "." + Guid.NewGuid().ToString("N") + ".tmp";
                    try
                    {
                        using (var es = entry.Open())
                        using (var ms = new MemoryStream())
                        {
                            es.CopyTo(ms);
                            ms.Position = 0;
                            using (var img = Image.FromStream(ms))
                                img.Save(tmp, ImageFormat.Png);
                        }
                        if (!StillCurrent(dir, stamp)) { try { File.Delete(tmp); } catch { } return; }
                        File.Move(tmp, dest);
                    }
                    catch
                    {
                        try { File.Delete(tmp); } catch { }
                    }
                }
            }
            // Done, including any that could not be drawn: those are not tried again on every
            // open, and the page keeps their space empty. A session that ended part way
            // through never gets here, so the next open finishes the rest.
            if (StillCurrent(dir, stamp)) { try { File.Delete(list); } catch { } }
        }

        /// <summary>The document's styles, numbering, notes and body, into ctx.Sections.</summary>
        private static void ParseBody(ZipArchive zip, ZipArchiveEntry docEntry, ParseContext ctx)
        {
            ReadRels(zip, "word/_rels/document.xml.rels", ctx.Rels);
            ReadThemeFonts(zip, ctx);
            ReadStyles(zip, ctx);
            ResolveStyleInheritance(ctx);
            ReadNumbering(zip, ctx);
            ctx.NoFloat++;
            ReadNotesPart(zip, "word/footnotes.xml", "word/_rels/footnotes.xml.rels", "footnote", ctx, ctx.FootnoteHtml);
            ReadNotesPart(zip, "word/endnotes.xml", "word/_rels/endnotes.xml.rels", "endnote", ctx, ctx.EndnoteHtml);
            ctx.NoFloat--;

            StartNewSection(ctx);
            ParseMainDocument(docEntry, ctx);
            CloseAllLists(ctx, ctx.Current.Html);
            AppendNotesSection(ctx);
        }

        public static string ReadToPayload(string docxPath, string stateDir, out string assetDir)
        {
            assetDir = null;
            try
            {
                if (string.IsNullOrEmpty(docxPath) || !File.Exists(docxPath)) return null;

                string key = EpubReader.CacheKeyFor(docxPath);
                string root = EpubReader.CacheRoot(stateDir);
                Directory.CreateDirectory(root);
                PruneOldCache(root, 8);
                string dir = Path.Combine(root, key);
                assetDir = dir;

                var fi = new FileInfo(docxPath);
                string wantStamp = "docx21:" + fi.Length + ":" + fi.LastWriteTimeUtc.Ticks;
                string stampPath = Path.Combine(dir, StampFile);
                string payloadPath = Path.Combine(dir, ".typozen-payload.json");

                if (File.Exists(stampPath) && File.Exists(payloadPath))
                {
                    try
                    {
                        if (File.ReadAllText(stampPath) == wantStamp)
                        {
                            string cached = File.ReadAllText(payloadPath, new UTF8Encoding(false));
                            if (!string.IsNullOrEmpty(cached) && cached.StartsWith("{" + PayloadFormat, StringComparison.Ordinal))
                            {
                                QueuePrintLayout(docxPath, dir, wantStamp);   // if a last session closed before it was written
                                QueueMetafiles(docxPath, dir, wantStamp);     // likewise its diagrams
                                return cached;
                            }
                        }
                    }
                    catch { }
                }

                try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch { }
                Directory.CreateDirectory(dir);

                using (var zip = ZipFile.OpenRead(docxPath))
                {
                    var docEntry = FindEntry(zip, "word/document.xml");
                    if (docEntry == null || docEntry.Length > MaxXmlBytes) return null;

                    var ctx = new ParseContext { Zip = zip, CacheDir = dir };

                    string title = "";
                    string author = "";
                    ReadCoreProps(zip, out title, out author);
                    if (string.IsNullOrEmpty(title))
                        title = Path.GetFileNameWithoutExtension(docxPath) ?? "Document";

                    ParseBody(zip, docEntry, ctx);

                    var docs = new List<string>();
                    foreach (var sec in ctx.Sections)
                    {
                        if (!sec.HasInk && ctx.Sections.Count > 1) continue;
                        string html = "<!DOCTYPE html><html><body>" + sec.Html.ToString() + "</body></html>";
                        docs.Add("{\"href\":" + JsonStr(sec.Href) + ",\"html\":" + JsonStr(html) + "}");
                    }
                    if (docs.Count == 0)
                    {
                        docs.Add("{\"href\":\"section_001.html\",\"html\":\"<!DOCTYPE html><html><body><p></p></body></html>\"}");
                    }

                    var sb = new StringBuilder();
                    sb.Append("{").Append(PayloadFormat);
                    sb.Append(",\"title\":").Append(JsonStr(title));
                    sb.Append(",\"landmarks\":[]");
                    sb.Append(",\"author\":").Append(JsonStr(author));
                    sb.Append(",\"assetsBase\":").Append(JsonStr("https://localbooks/" + key + "/"));
                    sb.Append(",\"css\":[").Append(JsonStr(DocxCss)).Append("]");
                    sb.Append(",\"cssDirs\":[\"\"]");
                    // Leave toc empty so TypoZen's Outline sidebar reads <h1>..<h6> directly
                    // (07-stats-host.js) without bookBuildUnits turning every heading into a
                    // separate chapter with forced page breaks and reset "Page 1 of 1" counts.
                    sb.Append(",\"toc\":[]");
                    // Print Layout: where its markup will be (QueuePrintLayout).
                    sb.Append(",\"source\":\"docx\"");
                    sb.Append(",\"print\":{\"src\":").Append(JsonStr(PrintDocsFile)).Append('}');
                    sb.Append(",\"docs\":[").Append(string.Join(",", docs)).Append("]}");

                    string payload = sb.ToString();
                    try { File.WriteAllText(payloadPath, payload, new UTF8Encoding(false)); } catch { }
                    if (ctx.PendingMeta.Count > 0)
                    {
                        try { File.WriteAllLines(Path.Combine(dir, PendingMediaFile), ctx.PendingMeta.ToArray()); } catch { }
                    }
                    try { File.WriteAllText(stampPath, wantStamp); } catch { }
                    QueuePrintLayout(docxPath, dir, wantStamp);
                    QueueMetafiles(docxPath, dir, wantStamp);
                    return payload;
                }
            }
            catch
            {
                return null;
            }
        }

        // --- Metadata, Rels, Styles, Numbering, Notes -----------------------------------

        private static XmlReaderSettings SafeXmlSettings()
        {
            return new XmlReaderSettings
            {
                DtdProcessing = DtdProcessing.Prohibit,
                XmlResolver = null,
                IgnoreComments = true,
                IgnoreProcessingInstructions = true,
                MaxCharactersFromEntities = 1024
            };
        }

        private static void ReadCoreProps(ZipArchive zip, out string title, out string author)
        {
            title = "";
            author = "";
            var entry = FindEntry(zip, "docProps/core.xml");
            if (entry == null || entry.Length > 2 * 1024 * 1024) return;
            try
            {
                using (var s = entry.Open())
                using (var xr = XmlReader.Create(s, SafeXmlSettings()))
                {
                    while (xr.Read())
                    {
                        if (xr.NodeType != XmlNodeType.Element) continue;
                        if (xr.LocalName == "title" && string.IsNullOrEmpty(title))
                            title = ReadElementText(xr).Trim();
                        else if (xr.LocalName == "creator" && string.IsNullOrEmpty(author))
                            author = ReadElementText(xr).Trim();
                    }
                }
            }
            catch { }
        }

        private static void ReadRels(ZipArchive zip, string relsPath, Dictionary<string, RelInfo> map)
        {
            var entry = FindEntry(zip, relsPath);
            if (entry == null || entry.Length > 8 * 1024 * 1024) return;
            try
            {
                using (var s = entry.Open())
                using (var xr = XmlReader.Create(s, SafeXmlSettings()))
                {
                    while (xr.Read())
                    {
                        if (xr.NodeType != XmlNodeType.Element || xr.LocalName != "Relationship") continue;
                        string id = xr.GetAttribute("Id");
                        string target = xr.GetAttribute("Target");
                        string mode = xr.GetAttribute("TargetMode");
                        string type = xr.GetAttribute("Type");
                        if (!string.IsNullOrEmpty(id) && !string.IsNullOrEmpty(target))
                        {
                            map[id] = new RelInfo
                            {
                                Target = target,
                                External = string.Equals(mode, "External", StringComparison.OrdinalIgnoreCase),
                                Type = type ?? ""
                            };
                        }
                    }
                }
            }
            catch { }
        }

        private static void ReadStyles(ZipArchive zip, ParseContext ctx)
        {
            var entry = FindEntry(zip, "word/styles.xml");
            if (entry == null || entry.Length > 16 * 1024 * 1024) return;
            try
            {
                using (var s = entry.Open())
                using (var xr = XmlReader.Create(s, SafeXmlSettings()))
                {
                    while (xr.Read())
                    {
                        if (xr.NodeType == XmlNodeType.Element && xr.LocalName == "docDefaults" && !xr.IsEmptyElement)
                        {
                            ReadDocDefaults(xr, ctx);
                            continue;
                        }
                        if (xr.NodeType != XmlNodeType.Element || xr.LocalName != "style") continue;
                        string id = GetWAttr(xr, "styleId");
                        if (string.IsNullOrEmpty(id)) continue;
                        var st = new StyleInfo { Id = id };
                        st.Type = GetWAttr(xr, "type") ?? "paragraph";
                        st.IsDefault = IsOnValue(GetWAttr(xr, "default"));
                        if (st.IsDefault && st.Type == "paragraph" && ctx.DefaultParaStyle == null) ctx.DefaultParaStyle = id;
                        if (!xr.IsEmptyElement)
                        {
                            int depth = xr.Depth;
                            // Which property group the reader is inside, for Print Layout: the same
                            // element name means different things in pPr and rPr (spacing, shd).
                            int pDepth = -1, rDepth = -1;
                            while (xr.Read())
                            {
                                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                                if (xr.NodeType == XmlNodeType.EndElement)
                                {
                                    if (xr.Depth == pDepth) pDepth = -1;
                                    if (xr.Depth == rDepth) rDepth = -1;
                                    continue;
                                }
                                if (xr.NodeType != XmlNodeType.Element) continue;
                                string ln = xr.LocalName;
                                if (ln == "tblStylePr")
                                {
                                    // A table style's conditional parts (header row, banding).
                                    // Their b/i used to reach the flat reading below and are
                                    // nothing a paragraph or run inherits.
                                    if (!xr.IsEmptyElement) SkipSubtree(xr);
                                    continue;
                                }
                                if (ln == "pPr" && !xr.IsEmptyElement && xr.Depth == depth + 1) pDepth = xr.Depth;
                                else if (ln == "rPr" && !xr.IsEmptyElement && xr.Depth == depth + 1) rDepth = xr.Depth;
                                else if (!ctx.Print) { }   // st.Fmt is Print Layout's alone
                                else if (pDepth >= 0 && xr.Depth == pDepth + 1) ReadPprFmt(xr, ln, st.Fmt);
                                else if (rDepth >= 0 && xr.Depth == rDepth + 1) ReadRprFmt(xr, ln, st.Fmt);
                                if (ln == "tblBorders" && !xr.IsEmptyElement) { st.TableBorders = HasAnyBorder(xr); continue; }
                                if (ln == "tblCellMar" && ctx.Print) { st.CellMar = CellMarCss(xr); continue; }
                                if (ln == "name") st.Name = GetWAttr(xr, "val") ?? "";
                                else if (ln == "basedOn") st.BasedOn = GetWAttr(xr, "val");
                                else if (ln == "outlineLvl")
                                {
                                    int lvl;
                                    if (int.TryParse(GetWAttr(xr, "val"), out lvl) && lvl >= 0 && lvl <= 5)
                                        st.HeadingLevel = lvl + 1;
                                }
                                else if (ln == "numId") st.NumId = GetWAttr(xr, "val");
                                else if (ln == "ilvl")
                                {
                                    int iv;
                                    if (int.TryParse(GetWAttr(xr, "val"), out iv)) st.Ilvl = iv;
                                }
                                else if (ln == "jc") st.Align = GetWAttr(xr, "val");
                                else if (ln == "pageBreakBefore") st.PageBreakBefore = IsWOn(xr);
                                else if (ln == "b") st.Bold = IsWOn(xr);
                                else if (ln == "i") st.Italic = IsWOn(xr);
                                else if (ln == "rFonts")
                                {
                                    string f = GetWAttr(xr, "ascii") ?? GetWAttr(xr, "hAnsi") ?? "";
                                    if (IsMonospaceFont(f)) st.IsCode = true;
                                }
                            }
                        }

                        if (st.HeadingLevel == 0)
                            st.HeadingLevel = InferHeadingLevelFromName(st.Name, st.Id);
                        string lowName = ((st.Name ?? "") + " " + (st.Id ?? "")).ToLowerInvariant();
                        if (lowName.IndexOf("quote", StringComparison.Ordinal) >= 0) st.IsQuote = true;
                        if (lowName.IndexOf("code", StringComparison.Ordinal) >= 0) st.IsCode = true;
                        ctx.Styles[id] = st;
                    }
                }
            }
            catch { }
        }

        private static void ResolveStyleInheritance(ParseContext ctx)
        {
            foreach (var kv in ctx.Styles)
            {
                var st = kv.Value;
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                seen.Add(st.Id);
                string cur = st.BasedOn;
                int guard = 0;
                while (!string.IsNullOrEmpty(cur) && guard++ < 12)
                {
                    if (!seen.Add(cur)) break;
                    StyleInfo parent;
                    if (!ctx.Styles.TryGetValue(cur, out parent)) break;
                    if (st.HeadingLevel == 0 && parent.HeadingLevel > 0) st.HeadingLevel = parent.HeadingLevel;
                    if (string.IsNullOrEmpty(st.NumId) && !string.IsNullOrEmpty(parent.NumId))
                    {
                        st.NumId = parent.NumId;
                        if (st.Ilvl < 0) st.Ilvl = parent.Ilvl;
                    }
                    if (!st.IsQuote && parent.IsQuote) st.IsQuote = true;
                    if (!st.IsCode && parent.IsCode) st.IsCode = true;
                    if (string.IsNullOrEmpty(st.Align) && !string.IsNullOrEmpty(parent.Align)) st.Align = parent.Align;
                    cur = parent.BasedOn;
                }
            }

            // Print Layout: each style's formatting with its basedOn chain filled in. A
            // paragraph style also takes the document defaults, so a paragraph carrying one
            // class has everything Word would give it. A character style does not: the
            // defaults are already on the paragraph around it, and repeating them on the run
            // would undo the paragraph style's own font and size.
            if (!ctx.Print) return;
            foreach (var kv in ctx.Styles)
            {
                var st = kv.Value;
                var r = st.Fmt.Clone();
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { st.Id };
                string cur = st.BasedOn;
                int guard = 0;
                while (!string.IsNullOrEmpty(cur) && guard++ < 12 && seen.Add(cur))
                {
                    StyleInfo parent;
                    if (!ctx.Styles.TryGetValue(cur, out parent)) break;
                    r.FillFrom(parent.Fmt);
                    if (!st.TableBorders && parent.TableBorders) st.TableBorders = true;
                    // Cell margins per side: the nearer style's win (later CSS wins).
                    if (parent.CellMar != null) st.CellMar = parent.CellMar + st.CellMar;
                    cur = parent.BasedOn;
                }
                if (st.Type == "paragraph") r.FillFrom(ctx.Defaults);
                st.Resolved = r;
            }
        }

        private static void ReadNumbering(ZipArchive zip, ParseContext ctx)
        {
            var entry = FindEntry(zip, "word/numbering.xml");
            if (entry == null || entry.Length > 16 * 1024 * 1024) return;
            try
            {
                using (var s = entry.Open())
                using (var xr = XmlReader.Create(s, SafeXmlSettings()))
                {
                    while (xr.Read())
                    {
                        if (xr.NodeType != XmlNodeType.Element) continue;
                        if (xr.LocalName == "abstractNum")
                        {
                            string aid = GetWAttr(xr, "abstractNumId");
                            if (string.IsNullOrEmpty(aid) || xr.IsEmptyElement) continue;
                            var lvls = new Dictionary<int, NumLevel>();
                            int depth = xr.Depth;
                            while (xr.Read())
                            {
                                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                                if (xr.NodeType == XmlNodeType.Element && xr.LocalName == "lvl")
                                {
                                    int iv;
                                    if (int.TryParse(GetWAttr(xr, "ilvl"), out iv))
                                        lvls[iv] = ReadNumLevel(xr);
                                }
                            }
                            ctx.AbstractNums[aid] = lvls;
                        }
                        else if (xr.LocalName == "num")
                        {
                            string nid = GetWAttr(xr, "numId");
                            if (string.IsNullOrEmpty(nid) || xr.IsEmptyElement) continue;
                            var def = new NumDef();
                            int depth = xr.Depth;
                            while (xr.Read())
                            {
                                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                                if (xr.NodeType != XmlNodeType.Element) continue;
                                if (xr.LocalName == "abstractNumId")
                                    def.AbstractId = GetWAttr(xr, "val");
                                else if (xr.LocalName == "lvlOverride")
                                {
                                    int iv;
                                    if (int.TryParse(GetWAttr(xr, "ilvl"), out iv) && !xr.IsEmptyElement)
                                    {
                                        int od = xr.Depth;
                                        while (xr.Read())
                                        {
                                            if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == od) break;
                                            if (xr.NodeType == XmlNodeType.Element && xr.LocalName == "lvl")
                                                def.Overrides[iv] = ReadNumLevel(xr);
                                        }
                                    }
                                }
                            }
                            ctx.Nums[nid] = def;
                        }
                    }
                }
            }
            catch { }
        }

        private static NumLevel ReadNumLevel(XmlReader xr)
        {
            var nl = new NumLevel { Format = "decimal", Start = 1 };
            if (xr.IsEmptyElement) return nl;
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                if (xr.LocalName == "numFmt") nl.Format = GetWAttr(xr, "val") ?? "decimal";
                else if (xr.LocalName == "lvlText") nl.Text = GetWAttr(xr, "val");
                else if (xr.LocalName == "suff") nl.Suff = GetWAttr(xr, "val") ?? "tab";
                else if (xr.LocalName == "rFonts") nl.Font = GetWAttr(xr, "ascii") ?? GetWAttr(xr, "hAnsi");
                else if (xr.LocalName == "start")
                {
                    int st;
                    if (int.TryParse(GetWAttr(xr, "val"), out st)) nl.Start = st;
                }
                else if (xr.LocalName == "ind")
                {
                    double tw;
                    if (TryTwips(GetWAttr(xr, "left") ?? GetWAttr(xr, "start"), out tw)) nl.IndLeft = tw / 20.0;
                }
            }
            return nl;
        }

        private static void ReadNotesPart(ZipArchive zip, string xmlPath, string relsPath, string noteTag,
            ParseContext ctx, Dictionary<string, string> dest)
        {
            var entry = FindEntry(zip, xmlPath);
            if (entry == null || entry.Length > 16 * 1024 * 1024) return;
            var noteRels = new Dictionary<string, RelInfo>(StringComparer.OrdinalIgnoreCase);
            ReadRels(zip, relsPath, noteRels);
            try
            {
                using (var s = entry.Open())
                using (var xr = XmlReader.Create(s, SafeXmlSettings()))
                {
                    while (xr.Read())
                    {
                        if (xr.NodeType != XmlNodeType.Element || xr.LocalName != noteTag) continue;
                        string id = GetWAttr(xr, "id");
                        string type = GetWAttr(xr, "type") ?? "";
                        int numId;
                        if (string.IsNullOrEmpty(id) || (int.TryParse(id, out numId) && numId <= 0)
                            || type.IndexOf("separator", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            if (!xr.IsEmptyElement) SkipSubtree(xr);
                            continue;
                        }
                        if (xr.IsEmptyElement) continue;
                        var sb = new StringBuilder();
                        int depth = xr.Depth;
                        while (xr.Read())
                        {
                            if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                            if (xr.NodeType == XmlNodeType.Element && xr.LocalName == "p")
                            {
                                string pHtml = ReadInlineParagraphHtml(xr, ctx, noteRels, false);
                                if (!string.IsNullOrEmpty(pHtml))
                                {
                                    if (sb.Length > 0) sb.Append(" ");
                                    sb.Append(pHtml);
                                }
                            }
                        }
                        if (sb.Length > 0) dest[id] = sb.ToString();
                    }
                }
            }
            catch { }
        }

        // --- Main Document Streaming Parser ---------------------------------------------

        private static void StartNewSection(ParseContext ctx)
        {
            if (ctx.Current != null) CloseAllLists(ctx, ctx.Current.Html);
            var sec = new SectionBuf { Href = "section_" + (ctx.Sections.Count + 1).ToString("000", CultureInfo.InvariantCulture) + ".html" };
            ctx.Sections.Add(sec);
            ctx.Current = sec;
        }

        private static void ParseMainDocument(ZipArchiveEntry docEntry, ParseContext ctx)
        {
            using (var s = docEntry.Open())
            using (var xr = XmlReader.Create(s, SafeXmlSettings()))
            {
                while (xr.Read())
                {
                    if (xr.NodeType == XmlNodeType.Element && xr.LocalName == "body")
                    {
                        if (!xr.IsEmptyElement)
                            ParseContainerChildren(xr, ctx, ctx.Rels, true, ctx.Current.Html);
                        break;
                    }
                }
            }
        }

        private static void ParseContainerChildren(XmlReader xr, ParseContext ctx,
            Dictionary<string, RelInfo> rels, bool allowSections, StringBuilder target)
        {
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;
                if (ln == "p")
                {
                    ParseParagraph(xr, ctx, rels, allowSections, allowSections ? ctx.Current.Html : target);
                }
                else if (ln == "tbl")
                {
                    if (allowSections) CloseAllLists(ctx, ctx.Current.Html);
                    else if (CellLists(ctx)) CloseAllLists(ctx, target);
                    string tblHtml = ParseTable(xr, ctx, rels);
                    if (!string.IsNullOrEmpty(tblHtml))
                    {
                        if (allowSections && ctx.Print)
                        {
                            string lead = TakeBlockLeadClasses(ctx);
                            ctx.PendingFloats.Clear();   // their place was above this table: lost
                            if (lead.Length > 0 && tblHtml.StartsWith("<table class=\"docx-tbl", StringComparison.Ordinal))
                                tblHtml = "<table class=\"docx-tbl " + lead + tblHtml.Substring("<table class=\"docx-tbl".Length);
                        }
                        StringBuilder dst = allowSections ? ctx.Current.Html : target;
                        dst.Append(tblHtml);
                        ctx.LastAfter = 0;   // a table has no space after
                        ctx.LastStyle = null;
                        ctx.LastBdr = null;
                        if (allowSections) ctx.Current.HasInk = true;
                    }
                }
                else if (ln == "sdt" || ln == "sdtContent")
                {
                    if (!xr.IsEmptyElement)
                        ParseContainerChildren(xr, ctx, rels, allowSections, allowSections ? ctx.Current.Html : target);
                }
                else if (ln == "sectPr" && allowSections)
                {
                    // The body's own section properties: the last section's page, and the
                    // headers and footers, for Print Layout. (A section that ends earlier
                    // carries its own in its last paragraph, ReadParaProps.)
                    ctx.Page.Type = ReadSectPr(xr, ctx.Page);
                }
                else if (ln == "del" || ln == "sectPr" || ln == "bookmarkStart" || ln == "bookmarkEnd")
                {
                    // Skip deleted track changes and section layout props.
                    if (!xr.IsEmptyElement) SkipSubtree(xr);
                }
                else if (ln == "ins")
                {
                    if (!xr.IsEmptyElement)
                        ParseContainerChildren(xr, ctx, rels, allowSections, allowSections ? ctx.Current.Html : target);
                }
            }
        }

        private sealed class ParaProps
        {
            public string StyleId;
            public int HeadingLevel;
            public string NumId;
            public int Ilvl = -1;
            public bool PageBreakBefore;
            public bool HasHorizontalBorder;
            public string Align;
            // Print Layout only.
            public WFmt Fmt = new WFmt();
            public WFmt MarkFmt = new WFmt();   // the paragraph mark's run properties
            public PageSetup Section;        // this paragraph ends a section: that section's page setup
        }

        private static void ParseParagraph(XmlReader xr, ParseContext ctx,
            Dictionary<string, RelInfo> rels, bool allowSections, StringBuilder target)
        {
            if (xr.IsEmptyElement)
            {
                // <w:p/>: an empty paragraph in the default style, a blank line in Word like any
                // other. Print Layout carries its height to the next block (as below); dropping it
                // lost 24 blank lines in PDR, its cover page and its Executive Summary among them.
                if (ctx.Print && (allowSections || ctx.CellDepth > 0)) AddPendingGap(ctx, new ParaProps(), null);
                return;
            }
            var pp = new ParaProps();
            var inline = new StringBuilder();
            var plain = new StringBuilder();
            bool hasInk = false;
            var textBoxes = new List<string>();
            int floatsBefore = ctx.PendingFloats.Count;   // lines from paragraphs above this one
            // Print Layout: a page break inside this paragraph. Before any of its text, the
            // paragraph starts the page; after some, the next block does.
            bool breakBefore = false, breakAfter = false;

            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;

                if (ln == "pPr")
                {
                    ReadParaProps(xr, pp, ctx.Print);
                }
                else if (ln == "r")
                {
                    bool pb;
                    bool inkBefore = hasInk;
                    if (ReadRun(xr, ctx, rels, inline, plain, textBoxes, out pb)) hasInk = true;
                    if (pb) { if (inkBefore) breakAfter = true; else breakBefore = true; }
                }
                else if (ln == "hyperlink")
                {
                    if (ReadHyperlink(xr, ctx, rels, inline, plain, textBoxes)) hasInk = true;
                }
                else if (ln == "fldSimple" && ctx.FieldMode && FieldPlaceholder(GetWAttr(xr, "instr")) != null)
                {
                    // PAGE / NUMPAGES in a header or footer: the page fills in its own number.
                    inline.Append("<span class=\"w-fld\" data-fld=\"").Append(FieldPlaceholder(GetWAttr(xr, "instr"))).Append("\"></span>");
                    if (!xr.IsEmptyElement) SkipSubtree(xr);
                    hasInk = true;
                }
                else if (ln == "ins" || ln == "smartTag" || ln == "fldSimple" || ln == "sdt" || ln == "sdtContent")
                {
                    if (!xr.IsEmptyElement)
                    {
                        bool pb;
                        bool inkBefore = hasInk;
                        if (ReadInlineContainer(xr, ctx, rels, inline, plain, textBoxes, out pb)) hasInk = true;
                        if (pb) { if (inkBefore) breakAfter = true; else breakBefore = true; }
                    }
                }
                else if (ln == "del" || ln == "rPr" || ln == "bookmarkStart" || ln == "bookmarkEnd"
                         || ln == "proofErr" || ln == "commentRangeStart" || ln == "commentRangeEnd")
                {
                    if (!xr.IsEmptyElement) SkipSubtree(xr);
                }
            }

            StyleInfo st = null;
            if (!string.IsNullOrEmpty(pp.StyleId))
                ctx.Styles.TryGetValue(pp.StyleId, out st);

            int heading = pp.HeadingLevel > 0 ? pp.HeadingLevel : (st != null ? st.HeadingLevel : 0);
            string numId = !string.IsNullOrEmpty(pp.NumId) ? pp.NumId : (st != null ? st.NumId : null);
            int ilvl = pp.Ilvl >= 0 ? pp.Ilvl : (st != null && st.Ilvl >= 0 ? st.Ilvl : 0);
            string align = !string.IsNullOrEmpty(pp.Align) ? pp.Align : (st != null ? st.Align : null);
            bool pageBreakBefore = pp.PageBreakBefore || (st != null && st.PageBreakBefore);
            bool isQuote = st != null && st.IsQuote;
            bool isCode = st != null && st.IsCode;

            // numId="0" in Word explicitly turns off inherited list numbering.
            if (numId == "0") numId = null;
            // Print Layout: every numbered paragraph of the document advances its list's count,
            // so a heading shows the number Word does ("6.1"); the Reader shows none.
            string numLabel = null, numSuff = "tab";
            ctx.NumValue = 0;
            if (ctx.Print && !ctx.FieldMode && ctx.NoFloat == 0 && hasInk && numId != null)
                numLabel = NextNumber(ctx, numId, ilvl, out numSuff);
            if (heading > 0) numId = null;

            // Keep .docx as one continuous flow rather than splitting into ePub chapters,
            // so headings do not force blank columns or reset whole-document page numbers.
            string innerHtml = inline.ToString();
            if (heading > 0 && !string.IsNullOrEmpty(numLabel))
            {
                // After a page-break mark Word recorded at its start: the number is on the
                // heading's page, and a mark not at the start would cut the heading in two.
                const string Lrpb = "<span class=\"w-lrpb\"></span>";
                int at = 0;
                while (string.CompareOrdinal(innerHtml, at, Lrpb, 0, Lrpb.Length) == 0) at += Lrpb.Length;
                innerHtml = innerHtml.Substring(0, at) + "<span class=\"w-num\">" + HtmlEsc(numLabel) + "</span>"
                    + (numSuff == "space" ? " " : numSuff == "nothing" ? "" : "<span class=\"w-tab\">&#9;</span>") + innerHtml.Substring(at);
            }

            // Print Layout: the paragraph's Word formatting as class names (see WFmt), and in
            // the body, whether it starts a page and the empty paragraphs above it.
            bool lists = allowSections || CellLists(ctx);
            bool inList = !string.IsNullOrEmpty(numId) && lists && hasInk;
            if (allowSections && (breakBefore || pageBreakBefore))
            {
                // Blank lines above a page break end the page before it; they are not the
                // top of this one.
                ctx.PendingBreak = true;
                ctx.PendingGap.Clear();
                // Lines from blank paragraphs above the break were on the page before: lost.
                ctx.PendingFloats.RemoveRange(0, Math.Min(floatsBefore, ctx.PendingFloats.Count));
                floatsBefore = 0;
            }
            string pcls = "";
            string tabs = "";
            if (!ctx.Print) { }
            else if (hasInk || pp.HasHorizontalBorder)
            {
                pcls = ParagraphPrintClasses(ctx, pp, st, inList, out tabs);
                // Its spacing as Word resolves it, for the blank lines above it (which collapse
                // into its space before) and for "no space between paragraphs of the same style"
                // (w:contextualSpacing, List Paragraph's): in Word that drops this paragraph's
                // space before when the one above has its style, and that one's space after when
                // it has the setting itself. typozen.css carries w-cxb / w-cxa out.
                var rf = pp.Fmt.Clone();
                StyleInfo rps = ParaStyle(ctx, st);
                rf.FillFrom(rps != null ? rps.Resolved : ctx.Defaults);
                string sid = rps != null ? rps.Id : "";
                bool sameAsPrev = ctx.PendingGap.Count == 0 && ctx.LastStyle != null && ctx.LastStyle == sid;
                double before = Math.Max(0, rf.Before);
                if (sameAsPrev && rf.ContextSp == 1) { pcls = JoinCls(pcls, "w-cxb"); before = 0; }
                if (sameAsPrev && ctx.LastContextSp) pcls = JoinCls(pcls, "w-cxa");
                // Word draws one border round paragraphs that share it: under the last of them.
                // (Its top border is under the blank lines above it: w-bdt, typozen.css.)
                string bkey = BorderKey(rf);
                if (ctx.PendingGap.Count == 0 && bkey.Length > 0 && bkey == ctx.LastBdr)
                    pcls = JoinCls(pcls, "w-bdrj");
                else if (!string.IsNullOrEmpty(rf.BdrTop)) pcls = JoinCls(pcls, "w-bdt");
                ctx.LastBdr = bkey;
                if (allowSections) pcls = JoinCls(TakeBlockLeadClasses(ctx, before), pcls);
                else if (ctx.CellDepth > 0) pcls = JoinCls(TakeGapClass(ctx, before), pcls);
                ctx.LastAfter = Math.Max(0, rf.After);
                ctx.LastStyle = sid;
                ctx.LastContextSp = rf.ContextSp == 1;
            }
            else if ((allowSections && !breakBefore) || ctx.CellDepth > 0)
            {
                // (A paragraph that is only a page break is not a blank line on the next page:
                // since Word 2013 the break and its paragraph mark stay together.)
                // An empty paragraph is a blank line in Word. The Reader drops it, so Print
                // Layout carries its height onto the next paragraph instead -- the next block
                // in the body, the next paragraph of the same cell in a table.
                AddPendingGap(ctx, pp, st);
            }
            if (allowSections && breakAfter)
            {
                // As above: blank lines before the break end the page they are on, and do not
                // push the top of the next one down.
                ctx.PendingBreak = true;
                ctx.PendingGap.Clear();
            }
            // Print Layout: a section's page setup comes at its end; the next block starts the
            // next section, on pages of that one's size (a landscape section, say).
            if (allowSections && ctx.Print && pp.Section != null)
            {
                ctx.PageSections.Add(pp.Section);
                ctx.PendingSection = ctx.PageSections.Count;
            }
            string tabAttr = tabs.Length > 0 ? " data-wt=\"" + tabs + "\"" : "";

            if (!hasInk && pp.HasHorizontalBorder)
            {
                if (lists) CloseAllLists(ctx, target);
                target.Append(pcls.Length > 0 ? "<hr class=\"docx-hr " + pcls + "\"/>" : "<hr class=\"docx-hr\"/>");
                if (allowSections) ctx.Current.HasInk = true;
            }
            else if (hasInk)
            {
                string cls = AlignClass(align);
                string all = JoinCls(cls, pcls);
                if (!string.IsNullOrEmpty(numId) && lists)
                {
                    SyncListStack(ctx, target, numId, ilvl);
                    // Print Layout: Word's own count, so a list that carries on after other
                    // paragraphs (or in another cell) does not start again at 1.
                    if (ctx.Print && ctx.NumValue > 0 && ctx.ListStack.Count > 0 && ctx.ListStack[ctx.ListStack.Count - 1].Tag == "ol")
                        tabAttr += " value=\"" + ctx.NumValue.ToString(CultureInfo.InvariantCulture) + "\"";
                    target.Append(all.Length > 0 ? "<li class=\"" + all + "\"" + tabAttr + ">" : "<li" + tabAttr + ">");
                    target.Append(innerHtml).Append("</li>");
                }
                else
                {
                    if (lists) CloseAllLists(ctx, target);
                    // Print Layout: lines floating over the text ride in the next paragraph, from
                    // where their own paragraph was ("self" if this is it).
                    if (allowSections && ctx.Print && ctx.PendingFloats.Count > 0)
                        innerHtml = TakeFloats(ctx, floatsBefore) + innerHtml;
                    if (heading >= 1 && heading <= 6)
                    {
                        ctx.HeadingSeq++;
                        string hid = "h" + ctx.HeadingSeq.ToString(CultureInfo.InvariantCulture);
                        string tag = "h" + heading.ToString(CultureInfo.InvariantCulture);
                        target.Append("<").Append(tag).Append(" id=\"").Append(hid).Append("\"");
                        if (all.Length > 0) target.Append(" class=\"").Append(all).Append("\"");
                        target.Append(tabAttr);
                        target.Append(">").Append(innerHtml).Append("</").Append(tag).Append(">");
                    }
                    else if (isQuote)
                    {
                        target.Append("<blockquote class=\"docx-quote\"><p").Append(all.Length > 0 ? " class=\"" + all + "\"" : "")
                              .Append(tabAttr).Append(">")
                              .Append(innerHtml).Append("</p></blockquote>");
                    }
                    else if (isCode)
                    {
                        target.Append(pcls.Length > 0 ? "<pre class=\"docx-code " + pcls + "\"" : "<pre class=\"docx-code\"")
                              .Append(tabAttr).Append(">").Append(innerHtml).Append("</pre>");
                    }
                    else
                    {
                        target.Append(all.Length > 0 ? "<p class=\"" + all + "\"" : "<p").Append(tabAttr).Append(">")
                              .Append(innerHtml).Append("</p>");
                    }
                }
                if (allowSections) ctx.Current.HasInk = true;
            }

            // A floating text box is placed from its paragraph: the block just before it if that
            // paragraph is one ("prevtop"), else where the blank lines above it end ("prev").
            bool ownBlock = hasInk || pp.HasHorizontalBorder;
            foreach (string tb in textBoxes)
            {
                if (lists) CloseAllLists(ctx, target);
                target.Append(tb.Replace("@fa@", ownBlock ? "prevtop" : "prev"));
                if (allowSections) ctx.Current.HasInk = true;
            }
        }

        /// <param name="fmt">Collect Print Layout's formatting (pp.Fmt) too; the Reader's parse does not.</param>
        private static void ReadParaProps(XmlReader xr, ParaProps pp, bool fmt)
        {
            if (xr.IsEmptyElement) return;
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;
                if (xr.Depth == depth + 1)
                {
                    // The paragraph mark's own run properties: nothing below reads them, and
                    // their spacing/shd are a run's, not the paragraph's. Print Layout keeps
                    // them for an empty paragraph, whose height is its mark's.
                    if (ln == "rPr")
                    {
                        if (!xr.IsEmptyElement)
                        {
                            int rd = xr.Depth;
                            while (xr.Read())
                            {
                                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == rd) break;
                                if (xr.NodeType == XmlNodeType.Element && xr.Depth == rd + 1) ReadRprFmt(xr, xr.LocalName, pp.MarkFmt);
                            }
                        }
                        continue;
                    }
                    if (ln == "sectPr")
                    {
                        // The last paragraph of a section: that section's page setup, for Print
                        // Layout's pages of that section.
                        var tmp = new PageSetup();
                        string type = ReadSectPr(xr, tmp);
                        // Its type says how THIS section starts (Word's w:type); whether the next
                        // one starts a page is the next sectPr's to say, so the page script decides.
                        tmp.Type = type;
                        pp.Section = tmp;
                        continue;
                    }
                    if (fmt)
                    {
                        ReadPprFmt(xr, ln, pp.Fmt);
                        // ReadPprFmt read the whole w:pBdr: the rule below never sees its bottom.
                        if (ln == "pBdr" && !string.IsNullOrEmpty(pp.Fmt.BdrBottom)) pp.HasHorizontalBorder = true;
                    }
                }
                if (ln == "pStyle") pp.StyleId = GetWAttr(xr, "val");
                else if (ln == "outlineLvl")
                {
                    int lvl;
                    if (int.TryParse(GetWAttr(xr, "val"), out lvl) && lvl >= 0 && lvl <= 5)
                        pp.HeadingLevel = lvl + 1;
                }
                else if (ln == "numId") pp.NumId = GetWAttr(xr, "val");
                else if (ln == "ilvl")
                {
                    int iv;
                    if (int.TryParse(GetWAttr(xr, "val"), out iv)) pp.Ilvl = iv;
                }
                else if (ln == "pageBreakBefore") pp.PageBreakBefore = IsWOn(xr);
                else if (ln == "jc") pp.Align = GetWAttr(xr, "val");
                else if (ln == "bottom" && xr.Depth > depth + 1)
                {
                    string v = GetWAttr(xr, "val") ?? "";
                    if (v != "" && !string.Equals(v, "none", StringComparison.OrdinalIgnoreCase)
                        && !string.Equals(v, "nil", StringComparison.OrdinalIgnoreCase))
                        pp.HasHorizontalBorder = true;
                }
            }
        }

        private static bool ReadInlineContainer(XmlReader xr, ParseContext ctx, Dictionary<string, RelInfo> rels,
            StringBuilder inline, StringBuilder plain, List<string> textBoxes, out bool hasPageBreak)
        {
            hasPageBreak = false;
            bool hasInk = false;
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;
                if (ln == "r")
                {
                    bool pb;
                    if (ReadRun(xr, ctx, rels, inline, plain, textBoxes, out pb)) hasInk = true;
                    if (pb) hasPageBreak = true;
                }
                else if (ln == "hyperlink")
                {
                    if (ReadHyperlink(xr, ctx, rels, inline, plain, textBoxes)) hasInk = true;
                }
                else if (ln == "ins" || ln == "sdt" || ln == "sdtContent" || ln == "smartTag" || ln == "fldSimple")
                {
                    if (!xr.IsEmptyElement)
                    {
                        bool pb;
                        if (ReadInlineContainer(xr, ctx, rels, inline, plain, textBoxes, out pb)) hasInk = true;
                        if (pb) hasPageBreak = true;
                    }
                }
                else if (ln == "del" || ln == "sdtPr")
                {
                    if (!xr.IsEmptyElement) SkipSubtree(xr);
                }
            }
            return hasInk;
        }

        private static bool ReadHyperlink(XmlReader xr, ParseContext ctx, Dictionary<string, RelInfo> rels,
            StringBuilder inline, StringBuilder plain, List<string> textBoxes)
        {
            string rId = GetRAttr(xr, "id");
            string anchor = GetWAttr(xr, "anchor");
            if (xr.IsEmptyElement) return false;

            string href = null;
            RelInfo rel;
            if (!string.IsNullOrEmpty(rId) && rels != null && rels.TryGetValue(rId, out rel))
            {
                if (IsSafeHref(rel.Target)) href = rel.Target;
            }
            else if (!string.IsNullOrEmpty(anchor))
            {
                href = "#" + anchor;
            }

            var subHtml = new StringBuilder();
            bool pb;
            bool hasInk = ReadInlineContainer(xr, ctx, rels, subHtml, plain, textBoxes, out pb);
            if (!hasInk) return false;

            if (!string.IsNullOrEmpty(href))
            {
                inline.Append("<a href=\"").Append(HtmlAttr(href)).Append("\">")
                      .Append(subHtml.ToString()).Append("</a>");
            }
            else
            {
                inline.Append(subHtml.ToString());
            }
            return true;
        }

        private sealed class RunProps
        {
            public bool Bold;
            public bool Italic;
            public bool Underline;
            public bool Strike;
            public bool Super;
            public bool Sub;
            public bool Code;
            public bool Vanish;
            // Print Layout only.
            public WFmt Fmt = new WFmt();
            public string StyleId;
        }

        private static bool ReadRun(XmlReader xr, ParseContext ctx, Dictionary<string, RelInfo> rels,
            StringBuilder inline, StringBuilder plain, List<string> textBoxes, out bool hasPageBreak)
        {
            hasPageBreak = false;
            if (xr.IsEmptyElement) return false;
            var rp = new RunProps();
            var content = new StringBuilder();
            bool hasInk = false;

            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;

                if (ln == "rPr")
                {
                    ReadRunProps(xr, ctx, rp);
                }
                else if (ln == "t")
                {
                    string txt = ReadElementText(xr);
                    if (txt.Length > 0 && !rp.Vanish && !InReplacedField(ctx))
                    {
                        content.Append(HtmlEsc(txt));
                        plain.Append(txt);
                        if (!string.IsNullOrWhiteSpace(txt)) hasInk = true;
                    }
                }
                else if (ln == "tab")
                {
                    // For Print Layout in a span, so it can be set to the next tab stop.
                    if (!ctx.Print) { if (!rp.Vanish) { content.Append("&#9;"); plain.Append(" "); } }
                    else if (!rp.Vanish && !InReplacedField(ctx)) { content.Append("<span class=\"w-tab\">&#9;</span>"); plain.Append(" "); }
                }
                else if (ln == "lastRenderedPageBreak")
                {
                    // Where Word broke the page when it last laid the document out.
                    if (ctx.Print)
                    {
                        content.Append("<span class=\"w-lrpb\"></span>");
                        ctx.HasRenderedBreaks = true;
                    }
                }
                else if (ln == "fldChar")
                {
                    string ft = GetWAttr(xr, "fldCharType") ?? "";
                    if (ft == "begin") ctx.Fields.Add(new FieldFrame());
                    else if (ft == "separate" && ctx.Fields.Count > 0)
                    {
                        var f = ctx.Fields[ctx.Fields.Count - 1];
                        f.Separated = true;
                        if (ctx.FieldMode && !InReplacedField(ctx))
                        {
                            f.Replace = FieldPlaceholder(f.Instr.ToString());
                            if (f.Replace != null)
                            {
                                content.Append("<span class=\"w-fld\" data-fld=\"").Append(f.Replace).Append("\"></span>");
                                hasInk = true;
                            }
                        }
                    }
                    else if (ft == "end" && ctx.Fields.Count > 0) ctx.Fields.RemoveAt(ctx.Fields.Count - 1);
                    if (!xr.IsEmptyElement) SkipSubtree(xr);
                }
                else if (ln == "instrText")
                {
                    string ins = ReadElementText(xr);
                    if (ctx.Fields.Count > 0) ctx.Fields[ctx.Fields.Count - 1].Instr.Append(ins);
                }
                else if (ln == "noBreakHyphen")
                {
                    if (!rp.Vanish) { content.Append("&#8209;"); plain.Append("-"); hasInk = true; }
                }
                else if (ln == "softHyphen")
                {
                    if (!rp.Vanish) content.Append("&shy;");
                }
                else if (ln == "br" || ln == "cr")
                {
                    string btype = GetWAttr(xr, "type") ?? "";
                    if (string.Equals(btype, "page", StringComparison.OrdinalIgnoreCase))
                        hasPageBreak = true;
                    else if (!rp.Vanish)
                    {
                        content.Append("<br/>");
                        plain.Append(" ");
                    }
                }
                else if (ln == "footnoteReference")
                {
                    string id = GetWAttr(xr, "id");
                    int num = RegisterNote(id, ctx.FootnoteHtml, ctx.UsedFootnoteNums, ctx.UsedFootnotes);
                    if (num > 0)
                    {
                        content.Append("<sup class=\"docx-fn-ref\">[").Append(num.ToString(CultureInfo.InvariantCulture)).Append("]</sup>");
                        hasInk = true;
                    }
                }
                else if (ln == "endnoteReference")
                {
                    string id = GetWAttr(xr, "id");
                    int num = RegisterNote(id, ctx.EndnoteHtml, ctx.UsedEndnoteNums, ctx.UsedEndnotes);
                    if (num > 0)
                    {
                        content.Append("<sup class=\"docx-fn-ref\">[e").Append(num.ToString(CultureInfo.InvariantCulture)).Append("]</sup>");
                        hasInk = true;
                    }
                }
                else if (ln == "drawing" || ln == "pict")
                {
                    if (!xr.IsEmptyElement && ReadDrawingOrPict(xr, ctx, rels, content, textBoxes))
                        hasInk = true;
                }
                else if (ln == "AlternateContent")
                {
                    if (!xr.IsEmptyElement && ReadAlternateContent(xr, ctx, rels, content, textBoxes))
                        hasInk = true;
                }
                else if (ln == "delText" || ln == "delInstrText")
                {
                    if (!xr.IsEmptyElement) SkipSubtree(xr);
                }
            }

            if (content.Length == 0) return hasInk;

            string wrapped = content.ToString();
            if (rp.Code) wrapped = "<code class=\"docx-code\">" + wrapped + "</code>";
            if (rp.Super) wrapped = "<sup>" + wrapped + "</sup>";
            else if (rp.Sub) wrapped = "<sub>" + wrapped + "</sub>";
            if (rp.Strike) wrapped = "<s>" + wrapped + "</s>";
            if (rp.Underline) wrapped = "<u>" + wrapped + "</u>";
            if (rp.Italic) wrapped = "<em>" + wrapped + "</em>";
            if (rp.Bold) wrapped = "<strong>" + wrapped + "</strong>";
            string rcls = ctx.Print ? RunPrintClasses(ctx, rp) : "";
            // A run that is only a tab does not set the line's height in Word (a table of
            // contents' 11pt tab runs between 10pt text measured 16pt a line, not 19).
            if (rcls.Length > 0 && wrapped == "<span class=\"w-tab\">&#9;</span>") rcls = JoinCls(rcls, "w-tabrun");
            if (rcls.Length > 0) wrapped = "<span class=\"" + rcls + "\">" + wrapped + "</span>";
            inline.Append(wrapped);
            return hasInk;
        }

        private static void ReadRunProps(XmlReader xr, ParseContext ctx, RunProps rp)
        {
            if (xr.IsEmptyElement) return;
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;
                if (ctx.Print && xr.Depth == depth + 1) ReadRprFmt(xr, ln, rp.Fmt);
                if (ln == "rStyle")
                {
                    string sid = GetWAttr(xr, "val");
                    rp.StyleId = sid;
                    StyleInfo st;
                    if (!string.IsNullOrEmpty(sid) && ctx.Styles.TryGetValue(sid, out st))
                    {
                        if (st.Bold) rp.Bold = true;
                        if (st.Italic) rp.Italic = true;
                        if (st.IsCode) rp.Code = true;
                    }
                }
                else if (ln == "b") rp.Bold = IsWOn(xr);
                else if (ln == "i") rp.Italic = IsWOn(xr);
                else if (ln == "u")
                {
                    string v = GetWAttr(xr, "val") ?? "single";
                    rp.Underline = !string.Equals(v, "none", StringComparison.OrdinalIgnoreCase);
                }
                else if (ln == "strike" || ln == "dstrike") rp.Strike = IsWOn(xr);
                else if (ln == "vanish" || ln == "webHidden") rp.Vanish = IsWOn(xr);
                else if (ln == "vertAlign")
                {
                    string v = GetWAttr(xr, "val") ?? "";
                    if (string.Equals(v, "superscript", StringComparison.OrdinalIgnoreCase)) rp.Super = true;
                    else if (string.Equals(v, "subscript", StringComparison.OrdinalIgnoreCase)) rp.Sub = true;
                }
                else if (ln == "rFonts")
                {
                    string f = GetWAttr(xr, "ascii") ?? GetWAttr(xr, "hAnsi") ?? "";
                    if (IsMonospaceFont(f)) rp.Code = true;
                }
            }
        }

        private static bool ReadAlternateContent(XmlReader xr, ParseContext ctx, Dictionary<string, RelInfo> rels,
            StringBuilder content, List<string> textBoxes)
        {
            // Render Choice only; skip Fallback so text boxes and images never duplicate.
            bool gotChoice = false;
            bool hasInk = false;
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                if (xr.LocalName == "Choice")
                {
                    gotChoice = true;
                    if (!xr.IsEmptyElement && ReadDrawingOrPict(xr, ctx, rels, content, textBoxes))
                        hasInk = true;
                }
                else if (xr.LocalName == "Fallback")
                {
                    if (gotChoice) { if (!xr.IsEmptyElement) SkipSubtree(xr); }
                    else if (!xr.IsEmptyElement && ReadDrawingOrPict(xr, ctx, rels, content, textBoxes))
                        hasInk = true;
                }
            }
            return hasInk;
        }

        private static bool ReadDrawingOrPict(XmlReader xr, ParseContext ctx, Dictionary<string, RelInfo> rels,
            StringBuilder content, List<string> textBoxes)
        {
            bool hasInk = false;
            bool isInline = false;
            string altText = "";
            double widthPt = 0, heightPt = 0;   // Print Layout
            string floatSide = null;
            string tbHtml = null;
            var fl = ctx.Print ? new FloatShape() : null;   // Print Layout: where Word places it
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;

                if (ln == "inline") isInline = true;
                else if (ln == "extent" && widthPt <= 0)
                {
                    // EMU: 12,700 to the point.
                    double cx, cy;
                    if (double.TryParse(xr.GetAttribute("cx"), NumberStyles.Float, CultureInfo.InvariantCulture, out cx)
                        && double.TryParse(xr.GetAttribute("cy"), NumberStyles.Float, CultureInfo.InvariantCulture, out cy))
                    {
                        if (cx > 0 && cy > 0) { widthPt = cx / 12700.0; heightPt = cy / 12700.0; }
                        // A straight line across or down the page is one of them zero.
                        else if (fl != null && cx >= 0 && cy >= 0 && cx + cy > 0) { fl.LineW0 = cx / 12700.0; fl.LineH0 = cy / 12700.0; }
                    }
                }
                else if (ln == "align")
                {
                    string a = ReadElementText(xr).Trim();
                    if (floatSide == null && (a == "right" || a == "left")) floatSide = a;
                    if (fl != null) { if (fl.Axis == 'H') fl.HAlign = a; else if (fl.Axis == 'V') fl.VAlign = a; }
                }
                else if (fl != null && ReadFloatProp(xr, ln, fl)) { }
                else if (ln == "shape" && widthPt <= 0)
                {
                    // VML: style="width:120pt;height:80pt"
                    string style = xr.GetAttribute("style") ?? "";
                    double w = CssPt(style, "width"), h = CssPt(style, "height");
                    if (w > 0 && h > 0) { widthPt = w; heightPt = h; }
                }
                else if (ln == "docPr")
                {
                    string descr = xr.GetAttribute("descr") ?? xr.GetAttribute("title") ?? "";
                    if (!string.IsNullOrEmpty(descr)) altText = descr;
                }
                else if (ln == "blip")
                {
                    string rId = GetRAttr(xr, "embed") ?? GetRAttr(xr, "link");
                    string imgRel = ResolveAndExtractMedia(ctx, rels, rId);
                    if (!string.IsNullOrEmpty(imgRel))
                    {
                        string cls = isInline ? "docx-img-inline" : "docx-img";
                        if (ctx.Print) cls = JoinCls(cls, ImagePrintClass(ctx, widthPt, heightPt, isInline ? null : floatSide));
                        content.Append("<img class=\"").Append(cls).Append("\" src=\"")
                               .Append(HtmlAttr(imgRel)).Append('"').Append(ImgSizeAttrs(ctx, imgRel)).Append(" alt=\"")
                               .Append(HtmlAttr(altText)).Append("\"/>");
                        hasInk = true;
                    }
                }
                else if (ln == "imagedata")
                {
                    string rId = GetRAttr(xr, "id") ?? xr.GetAttribute("relid");
                    string imgRel = ResolveAndExtractMedia(ctx, rels, rId);
                    if (!string.IsNullOrEmpty(imgRel))
                    {
                        content.Append("<img class=\"").Append(ctx.Print ? JoinCls("docx-img", ImagePrintClass(ctx, widthPt, heightPt, null)) : "docx-img").Append("\" src=\"")
                               .Append(HtmlAttr(imgRel)).Append('"').Append(ImgSizeAttrs(ctx, imgRel)).Append(" alt=\"")
                               .Append(HtmlAttr(altText)).Append("\"/>");
                        hasInk = true;
                    }
                }
                else if (ln == "txbxContent")
                {
                    if (!xr.IsEmptyElement)
                    {
                        var tbBuf = new StringBuilder();
                        ctx.NoFloat++; ctx.TextBoxDepth++;
                        double tbAfter = ctx.LastAfter; string tbStyle = ctx.LastStyle; bool tbCx = ctx.LastContextSp; string tbBdr = ctx.LastBdr;
                        ctx.LastStyle = null; ctx.LastBdr = null;
                        try { ParseContainerChildren(xr, ctx, rels, false, tbBuf); }
                        finally
                        {
                            ctx.NoFloat--; ctx.TextBoxDepth--;
                            ctx.LastAfter = tbAfter; ctx.LastStyle = tbStyle; ctx.LastContextSp = tbCx; ctx.LastBdr = tbBdr;
                        }
                        if (tbBuf.Length > 0) tbHtml = tbBuf.ToString();
                    }
                }
                else if (ln == "Fallback")
                {
                    if (!xr.IsEmptyElement) SkipSubtree(xr);
                }
            }
            // Print Layout: a shape Word floats over the text (no wrapping) is put where Word puts
            // it, at its own size, and takes no room in the text -- as in Word. A text box stays
            // its own block, as in the Reader's markup (the two are matched block for block);
            // a line rides in a paragraph (FloatShape).
            bool floats = fl != null && fl.Anchor && fl.WrapNone && FloatsAllowed(ctx)
                && (widthPt > 0 || (tbHtml == null && fl.LineW0 + fl.LineH0 > 0));
            if (floats && widthPt <= 0) { widthPt = fl.LineW0; heightPt = fl.LineH0; }
            if (tbHtml != null)
            {
                textBoxes.Add(floats
                    ? FloatHtml(ctx, fl, "div", "docx-textbox w-float w-tbx", widthPt, heightPt, tbHtml)
                    : "<div class=\"docx-textbox\">" + tbHtml + "</div>");
            }
            else if (floats && fl.Geom != null && (fl.Geom == "line" || fl.Geom.IndexOf("Connector", StringComparison.Ordinal) >= 0) && !fl.LineNone)
            {
                ctx.PendingFloats.Add(FloatHtml(ctx, fl, "span", "w-float w-line", widthPt, heightPt, ""));
            }
            return hasInk;
        }

        /// <summary>A floating shape's placement and look, as Word records it (Print Layout).</summary>
        private sealed class FloatShape
        {
            public bool Anchor, WrapNone, FlipH, FlipV, LineNone, LineDash;
            public char Axis;                       // which of positionH/positionV is being read
            public string HRel, VRel, HAlign, VAlign, Geom, LineColor, VAnchor;
            public double H = double.NaN, V = double.NaN, LineW = -1;
            public double LineW0, LineH0;           // a straight line's size, one of them zero
            public string Fill;                     // the shape's own fill colour, if solid
            public bool NoFill;                     // ...or none, said outright
            public string RefFill;                  // the fill its shape style gives (fillRef), if it sets none
            public double ShBlur = -1, ShDist, ShDir;   // its outer shadow (pt, pt, degrees)
            public long Z;                          // Word's stacking order (relativeHeight)
            public double LIns = 7.2, TIns = 3.6, RIns = 7.2, BIns = 3.6;   // Word's default insets, pt
        }

        /// <summary>Floats are placed in the body only: not in a table, a text box, a note, a header.</summary>
        private static bool FloatsAllowed(ParseContext ctx)
        {
            return ctx.Print && ctx.CellDepth == 0 && ctx.NoFloat == 0 && !ctx.FieldMode;
        }

        private static double EmuAttr(XmlReader xr, string name, double fallback)
        {
            double v;
            string s = xr.GetAttribute(name);
            return s != null && double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out v) ? v / 12700.0 : fallback;
        }

        /// <summary>The float properties of one element of a drawing; true if it was one.</summary>
        private static bool ReadFloatProp(XmlReader xr, string ln, FloatShape fl)
        {
            switch (ln)
            {
                case "anchor":
                {
                    fl.Anchor = true;
                    long z;
                    if (long.TryParse(xr.GetAttribute("relativeHeight") ?? "", NumberStyles.Integer, CultureInfo.InvariantCulture, out z)) fl.Z = z;
                    return false;   // its children are read as they come
                }
                case "solidFill":
                {
                    // The shape's fill (the line's own is read with the line, below).
                    if (fl.Fill != null || xr.IsEmptyElement) return true;
                    using (var sub = xr.ReadSubtree())
                    {
                        sub.Read();
                        while (sub.Read())
                        {
                            if (sub.NodeType != XmlNodeType.Element) continue;
                            if (sub.LocalName == "srgbClr") { fl.Fill = "#" + (sub.GetAttribute("val") ?? "FFFFFF"); break; }
                            if (sub.LocalName == "sysClr") { fl.Fill = "#" + (sub.GetAttribute("lastClr") ?? (sub.GetAttribute("val") == "windowText" ? "000000" : "FFFFFF")); break; }
                            if (sub.LocalName == "schemeClr")
                            {
                                string v = sub.GetAttribute("val") ?? "";
                                fl.Fill = (v == "bg1" || v == "lt1") ? "#FFFFFF" : (v == "tx1" || v == "dk1") ? "#000000" : null;
                                break;
                            }
                        }
                    }
                    return true;
                }
                case "noFill": fl.NoFill = true; return true;   // (a line's own is read with the line)
                case "fillRef":
                {
                    // The shape style's fill: idx 0 is none, otherwise its colour.
                    string idx = xr.GetAttribute("idx") ?? "0";
                    if (idx == "0" || xr.IsEmptyElement) return true;
                    using (var sub = xr.ReadSubtree())
                    {
                        sub.Read();
                        while (sub.Read())
                        {
                            if (sub.NodeType != XmlNodeType.Element) continue;
                            if (sub.LocalName == "srgbClr") { fl.RefFill = "#" + (sub.GetAttribute("val") ?? "FFFFFF"); break; }
                            if (sub.LocalName == "schemeClr")
                            {
                                string v = sub.GetAttribute("val") ?? "";
                                fl.RefFill = (v == "bg1" || v == "lt1") ? "#FFFFFF" : (v == "tx1" || v == "dk1") ? "#000000" : null;
                                break;
                            }
                        }
                    }
                    return true;
                }
                case "outerShdw":
                    fl.ShBlur = EmuAttr(xr, "blurRad", 0);
                    fl.ShDist = EmuAttr(xr, "dist", 0);
                    { double d; fl.ShDir = double.TryParse(xr.GetAttribute("dir") ?? "", NumberStyles.Float, CultureInfo.InvariantCulture, out d) ? d / 60000.0 : 0; }
                    return false;
                case "wrapNone": fl.WrapNone = true; return true;
                case "positionH": fl.Axis = 'H'; fl.HRel = xr.GetAttribute("relativeFrom"); return true;
                case "positionV": fl.Axis = 'V'; fl.VRel = xr.GetAttribute("relativeFrom"); return true;
                case "posOffset":
                {
                    double v;
                    if (double.TryParse(ReadElementText(xr).Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out v))
                    { if (fl.Axis == 'H') fl.H = v / 12700.0; else if (fl.Axis == 'V') fl.V = v / 12700.0; }
                    return true;
                }
                case "prstGeom": if (fl.Geom == null) fl.Geom = xr.GetAttribute("prst"); return true;
                case "xfrm":
                    if (fl.Geom == null) { fl.FlipH = xr.GetAttribute("flipH") == "1"; fl.FlipV = xr.GetAttribute("flipV") == "1"; }
                    return false;
                case "bodyPr":
                    fl.LIns = EmuAttr(xr, "lIns", fl.LIns); fl.TIns = EmuAttr(xr, "tIns", fl.TIns);
                    fl.RIns = EmuAttr(xr, "rIns", fl.RIns); fl.BIns = EmuAttr(xr, "bIns", fl.BIns);
                    fl.VAnchor = xr.GetAttribute("anchor");
                    return true;
                case "ln":
                {
                    if (fl.LineW >= 0 || fl.LineColor != null) return true;   // the shape's own, not a later one
                    fl.LineW = EmuAttr(xr, "w", -1);
                    if (xr.IsEmptyElement) return true;
                    using (var sub = xr.ReadSubtree())
                    {
                        sub.Read();
                        bool first = true;
                        while (sub.Read())
                        {
                            if (sub.NodeType != XmlNodeType.Element) continue;
                            string n = sub.LocalName;
                            if (first && n == "noFill") fl.LineNone = true;
                            if (n == "srgbClr" && fl.LineColor == null) fl.LineColor = "#" + (sub.GetAttribute("val") ?? "000000");
                            else if (n == "schemeClr" && fl.LineColor == null)
                            {
                                string v = sub.GetAttribute("val") ?? "";
                                fl.LineColor = (v == "bg1" || v == "lt1") ? "#FFFFFF" : "#000000";
                            }
                            else if (n == "prstDash") fl.LineDash = (sub.GetAttribute("val") ?? "solid") != "solid";
                            first = false;
                        }
                    }
                    if (fl.LineColor == null) fl.LineColor = "#000000";
                    return true;
                }
            }
            return false;
        }

        /// <summary>
        /// A floating shape's markup. Its top is worked out by CSS: the base the page script gives
        /// it (--wfbase: where its paragraph is), the empty paragraphs between the last block and
        /// that paragraph (--wfg, the same heights Print Layout gives blank lines), and Word's offset.
        /// data-fa says what the base is; "@fa@" is settled once the paragraph is (FlushFloats).
        /// </summary>
        private static string FloatHtml(ParseContext ctx, FloatShape fl, string tag, string cls, double w, double h, string inner)
        {
            var d = new StringBuilder("position:absolute;");
            d.Append("width:").Append(Num(w)).Append("pt;height:").Append(Num(h)).Append("pt;");
            string hx = !double.IsNaN(fl.H) ? Num(fl.H) + "pt"
                : fl.HAlign == "center" ? "50% - " + Num(w / 2) + "pt"
                : fl.HAlign == "right" ? "100% - " + Num(w) + "pt" : "0pt";
            d.Append("left:calc(var(--wfx, 0px) + ").Append(hx).Append(");");
            string gap = ctx.PendingGap.Count > 0 ? string.Join(" + ", ctx.PendingGap.Full) : "0pt";
            string vy = !double.IsNaN(fl.V) ? Num(fl.V) + "pt"
                : (fl.VRel == "margin" || fl.VRel == "page") && fl.VAlign == "center" ? "50% - " + Num(h / 2) + "pt"
                : (fl.VRel == "margin" || fl.VRel == "page") && fl.VAlign == "bottom" ? "100% - " + Num(h) + "pt" : "0pt";
            d.Append("--wfg:calc(").Append(gap).Append(");");
            d.Append("top:calc(var(--wfbase, 0px) + var(--wfg) + ").Append(vy).Append(");");
            if (fl.Z > 0) d.Append("z-index:").Append((fl.Z % 1000000000L).ToString(CultureInfo.InvariantCulture)).Append(';');
            if (tag == "div")
            {
                string fill = fl.Fill ?? (fl.NoFill ? null : fl.RefFill);
                if (fill != null) d.Append("background:").Append(fill).Append(';');
                if (fl.ShBlur >= 0)
                {
                    double rad = fl.ShDir * Math.PI / 180.0;
                    d.Append("box-shadow:").Append(Num(fl.ShDist * Math.Cos(rad))).Append("pt ").Append(Num(fl.ShDist * Math.Sin(rad)))
                     .Append("pt ").Append(Num(fl.ShBlur)).Append("pt rgba(0,0,0,0.35);");
                }
                d.Append("overflow:hidden;box-sizing:border-box;margin:0;border:none;");
                d.Append("padding:").Append(Num(fl.TIns)).Append("pt ").Append(Num(fl.RIns)).Append("pt ")
                 .Append(Num(fl.BIns)).Append("pt ").Append(Num(fl.LIns)).Append("pt;");
                if (fl.VAnchor == "ctr" || fl.VAnchor == "b")
                    d.Append("display:flex;flex-direction:column;justify-content:").Append(fl.VAnchor == "ctr" ? "center" : "flex-end").Append(';');
            }
            string fv = fl.VRel == "page" || fl.VRel == "margin" || fl.VRel == "topMargin" ? fl.VRel : "para";
            string fh = fl.HRel == "page" ? "page" : "col";
            var sb = new StringBuilder();
            sb.Append('<').Append(tag).Append(" class=\"").Append(JoinCls(cls, CssClass(ctx, d.ToString()))).Append('"')
              .Append(" data-fv=\"").Append(fv).Append("\" data-fh=\"").Append(fh).Append("\" data-fa=\"@fa@\"");
            if (tag == "span")
            {
                double lw = fl.LineW > 0 ? fl.LineW : 0.75;
                sb.Append(" data-line=\"").Append(fl.FlipH ? "h" : "").Append(fl.FlipV ? "v" : "").Append('|')
                  .Append(Num(lw)).Append('|').Append(fl.LineColor ?? "#000000").Append('|').Append(fl.LineDash ? "dash" : "").Append('"');
            }
            sb.Append('>').Append(inner).Append("</").Append(tag).Append('>');
            return sb.ToString();
        }

        /// <summary>
        /// The lines waiting for a paragraph to ride in: the first fromAbove from empty paragraphs
        /// above it (placed from where the block before it ends), the rest its own.
        /// </summary>
        private static string TakeFloats(ParseContext ctx, int fromAbove)
        {
            var sb = new StringBuilder();
            for (int i = 0; i < ctx.PendingFloats.Count; i++)
                sb.Append(ctx.PendingFloats[i].Replace("@fa@", i < fromAbove ? "prev" : "self"));
            ctx.PendingFloats.Clear();
            return sb.ToString();
        }

        // --- Numbering (Print Layout: heading numbers) ----------------------------------

        private static NumLevel NumLevelOf(ParseContext ctx, string numId, int ilvl, out string absId)
        {
            absId = null;
            NumDef def;
            if (!ctx.Nums.TryGetValue(numId, out def) || def.AbstractId == null) return null;
            absId = def.AbstractId;
            NumLevel nl;
            if (def.Overrides.TryGetValue(ilvl, out nl)) return nl;
            Dictionary<int, NumLevel> lvls;
            if (ctx.AbstractNums.TryGetValue(def.AbstractId, out lvls) && lvls.TryGetValue(ilvl, out nl)) return nl;
            return null;
        }

        /// <summary>
        /// A numbered paragraph's number, as Word shows it ("6.1"), advancing its list's count.
        /// Lists that share an abstract definition share their count, as in Word; a level not yet
        /// used shows one below its start, which is Word's "0.1" when chapter numbers are missing.
        /// </summary>
        private static string NextNumber(ParseContext ctx, string numId, int ilvl, out string suff)
        {
            suff = "tab";
            if (ilvl < 0 || ilvl > 8) ilvl = 0;
            string absId;
            NumLevel nl = NumLevelOf(ctx, numId, ilvl, out absId);
            if (nl == null || absId == null) return null;
            int[] c;
            if (!ctx.NumCounters.TryGetValue(absId, out c))
            {
                c = new int[9];
                for (int k = 0; k < 9; k++) { string a; var l = NumLevelOf(ctx, numId, k, out a); c[k] = (l != null ? l.Start : 1) - 1; }
                ctx.NumCounters[absId] = c;
            }
            c[ilvl]++;
            ctx.NumValue = c[ilvl];
            for (int k = ilvl + 1; k < 9; k++) { string a; var l = NumLevelOf(ctx, numId, k, out a); c[k] = (l != null ? l.Start : 1) - 1; }
            suff = nl.Suff ?? "tab";
            if (nl.Format == "none" || nl.Format == "bullet" || string.IsNullOrEmpty(nl.Text)) return null;
            var sb = new StringBuilder();
            string t = nl.Text;
            for (int i = 0; i < t.Length; i++)
            {
                if (t[i] == '%' && i + 1 < t.Length && t[i + 1] >= '1' && t[i + 1] <= '9')
                {
                    int k = t[i + 1] - '1';
                    string a;
                    var l = NumLevelOf(ctx, numId, k, out a);
                    sb.Append(FormatNumber(c[k], l != null ? l.Format : "decimal"));
                    i++;
                }
                else sb.Append(t[i]);
            }
            return sb.ToString();
        }

        private static string FormatNumber(int n, string fmt)
        {
            switch (fmt)
            {
                case "upperRoman": return n > 0 ? Roman(n) : "0";
                case "lowerRoman": return n > 0 ? Roman(n).ToLowerInvariant() : "0";
                case "upperLetter": return n > 0 ? Letters(n) : "0";
                case "lowerLetter": return n > 0 ? Letters(n).ToLowerInvariant() : "0";
                case "decimalZero": return n < 10 && n >= 0 ? "0" + n.ToString(CultureInfo.InvariantCulture) : n.ToString(CultureInfo.InvariantCulture);
                default: return n.ToString(CultureInfo.InvariantCulture);
            }
        }

        private static string Roman(int n)
        {
            if (n >= 4000) return n.ToString(CultureInfo.InvariantCulture);
            int[] v = { 1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1 };
            string[] s = { "M", "CM", "D", "CD", "C", "XC", "L", "XL", "X", "IX", "V", "IV", "I" };
            var sb = new StringBuilder();
            for (int i = 0; i < v.Length; i++) while (n >= v[i]) { sb.Append(s[i]); n -= v[i]; }
            return sb.ToString();
        }

        /// <summary>Word's letters: A..Z, then AA..ZZ, AAA... (the letter repeated).</summary>
        private static string Letters(int n)
        {
            char ch = (char)('A' + (n - 1) % 26);
            return new string(ch, (n - 1) / 26 + 1);
        }

        // --- Tables (with gridSpan & vMerge rowspan support) ----------------------------

        private sealed class TableCell
        {
            public int ColSpan = 1;
            public int RowSpan = 1;
            public string VMerge; // null, "restart", "continue"
            public bool Skip;
            public string Html = "";
            public string PrintClass;   // Print Layout: width, shading, vertical alignment
        }

        private sealed class TableRow
        {
            public bool IsHeader;
            public bool CantSplit;               // Print Layout: the row is not cut across pages
            public string HeightCss;             // Print Layout: w:trHeight as CSS (a table row's height is its least)
            public List<TableCell> Cells = new List<TableCell>();
        }

        private static string ParseTable(XmlReader xr, ParseContext ctx, Dictionary<string, RelInfo> rels)
        {
            if (xr.IsEmptyElement) return "";
            var rows = new List<TableRow>();
            // Print Layout: the table's style, borders, width and column widths.
            string tblStyle = null, tblWidth = null, tblAlign = null, tblCellMar = null;
            int tblBorders = -1;   // -1 = as the style says
            var grid = new List<double>();
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                if (xr.LocalName == "tr")
                {
                    var row = ReadTableRow(xr, ctx, rels);
                    if (row.Cells.Count > 0) rows.Add(row);
                }
                else if (xr.LocalName == "tblPr")
                {
                    if (xr.IsEmptyElement) continue;
                    int pd = xr.Depth;
                    while (xr.Read())
                    {
                        if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == pd) break;
                        if (xr.NodeType != XmlNodeType.Element || xr.Depth != pd + 1) continue;
                        string ln = xr.LocalName;
                        if (ln == "tblStyle") tblStyle = GetWAttr(xr, "val");
                        else if (ln == "tblW") tblWidth = WidthCss(xr);
                        else if (ln == "jc") tblAlign = GetWAttr(xr, "val");
                        else if (ln == "tblBorders" && !xr.IsEmptyElement) tblBorders = HasAnyBorder(xr) ? 1 : 0;
                        else if (ln == "tblCellMar") tblCellMar = CellMarCss(xr);
                    }
                }
                else if (xr.LocalName == "tblGrid")
                {
                    if (xr.IsEmptyElement) continue;
                    int gd = xr.Depth;
                    while (xr.Read())
                    {
                        if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == gd) break;
                        double tw;
                        if (xr.NodeType == XmlNodeType.Element && xr.LocalName == "gridCol" && TryTwips(GetWAttr(xr, "w"), out tw))
                            grid.Add(tw / 20.0);
                    }
                }
            }
            if (rows.Count == 0) return "";

            // Resolve vertical merges (w:vMerge) across grid columns.
            var activeVMerge = new Dictionary<int, TableCell>();
            foreach (var row in rows)
            {
                int col = 0;
                foreach (var cell in row.Cells)
                {
                    if (cell.VMerge == "continue")
                    {
                        TableCell owner;
                        if (activeVMerge.TryGetValue(col, out owner))
                        {
                            owner.RowSpan++;
                            cell.Skip = true;
                        }
                    }
                    else if (cell.VMerge == "restart")
                    {
                        for (int c = 0; c < cell.ColSpan; c++) activeVMerge[col + c] = cell;
                    }
                    else
                    {
                        for (int c = 0; c < cell.ColSpan; c++) activeVMerge.Remove(col + c);
                    }
                    col += cell.ColSpan;
                }
            }

            // Print Layout: the grid is the column widths Word laid the table out at when it last
            // saved it, so the table takes exactly those (a fixed layout) and its width is their
            // sum. Laid out by the browser, columns grew to fit whole words: PDR's "FTE" column
            // was twice Word's, which breaks the word ("FT" / "E") in its narrow column.
            bool fixedGrid = ctx.Print && grid.Count > 0;
            double gridSum = 0;
            foreach (double gw in grid) { if (!(gw > 0)) fixedGrid = false; gridSum += gw; }
            if (fixedGrid) tblWidth = Num(gridSum) + "pt";
            string tcls = ctx.Print ? TablePrintClasses(ctx, tblStyle, tblBorders, tblWidth, tblAlign) : "";
            if (fixedGrid) tcls = JoinCls(tcls, CssClass(ctx, "table-layout:fixed;"));
            // The table style's cell margins, then the table's own over them, side by side.
            StyleInfo tstyle;
            if (ctx.Print && !string.IsNullOrEmpty(tblStyle) && ctx.Styles.TryGetValue(tblStyle, out tstyle) && !string.IsNullOrEmpty(tstyle.CellMar))
                tblCellMar = tstyle.CellMar + tblCellMar;
            if (ctx.Print && !string.IsNullOrEmpty(tblCellMar))
            {
                // The table's cell margins (PDR's 2.85pt above and below every cell: 8px a row).
                // :where() keeps a cell's own margins (w:tcMar, a class on the cell) above these.
                string mcls = "wcm" + (ctx.CellMarCss.Count + 1).ToString(CultureInfo.InvariantCulture);
                string known;
                if (ctx.CellMarCss.TryGetValue(tblCellMar, out known)) mcls = known;
                else
                {
                    ctx.CellMarCss[tblCellMar] = mcls;
                    ctx.TableCss.Append(":where(.").Append(mcls).Append(" > tr > :is(td, th), .").Append(mcls)
                        .Append(" > tbody > tr > :is(td, th)){").Append(tblCellMar).Append("}\n");
                }
                tcls = JoinCls(tcls, mcls);
            }
            var sb = new StringBuilder();
            sb.Append(tcls.Length > 0 ? "<table class=\"docx-tbl " + tcls + "\">" : "<table class=\"docx-tbl\">");
            if (ctx.Print && grid.Count > 0)
            {
                // Column widths, for Print Layout.
                sb.Append("<colgroup>");
                foreach (double w in grid)
                    sb.Append("<col class=\"").Append(CssClass(ctx, "width:" + Num(w) + "pt;")).Append("\"/>");
                sb.Append("</colgroup>");
            }
            foreach (var row in rows)
            {
                string trc = ctx.Print && row.CantSplit ? "w-cs" : "";
                if (ctx.Print && row.HeightCss != null) trc = JoinCls(trc, CssClass(ctx, row.HeightCss));
                sb.Append(trc.Length > 0 ? "<tr class=\"" + trc + "\">" : "<tr>");
                string tag = row.IsHeader ? "th" : "td";
                foreach (var cell in row.Cells)
                {
                    if (cell.Skip) continue;
                    sb.Append("<").Append(tag);
                    if (cell.PrintClass != null) sb.Append(" class=\"").Append(cell.PrintClass).Append("\"");
                    if (cell.ColSpan > 1) sb.Append(" colspan=\"").Append(cell.ColSpan.ToString(CultureInfo.InvariantCulture)).Append("\"");
                    if (cell.RowSpan > 1) sb.Append(" rowspan=\"").Append(cell.RowSpan.ToString(CultureInfo.InvariantCulture)).Append("\"");
                    sb.Append(">").Append(cell.Html).Append("</").Append(tag).Append(">");
                }
                sb.Append("</tr>");
            }
            sb.Append("</table>");
            return sb.ToString();
        }

        private static TableRow ReadTableRow(XmlReader xr, ParseContext ctx, Dictionary<string, RelInfo> rels)
        {
            var row = new TableRow();
            if (xr.IsEmptyElement) return row;
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                if (xr.LocalName == "trPr")
                {
                    if (!xr.IsEmptyElement)
                    {
                        int pd = xr.Depth;
                        while (xr.Read())
                        {
                            if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == pd) break;
                            if (xr.NodeType == XmlNodeType.Element && xr.LocalName == "tblHeader")
                                row.IsHeader = IsWOn(xr);
                            else if (xr.NodeType == XmlNodeType.Element && xr.LocalName == "cantSplit")
                                row.CantSplit = IsWOn(xr);
                            else if (xr.NodeType == XmlNodeType.Element && xr.LocalName == "trHeight" && ctx.Print)
                            {
                                // At least this tall (Word's default rule), or exactly ("exact");
                                // "auto" is the content's. (PDR's communications table: 83.7pt rows.)
                                double tw;
                                string rule = GetWAttr(xr, "hRule") ?? "atLeast";
                                if (rule != "auto" && TryTwips(GetWAttr(xr, "val"), out tw) && tw > 0)
                                    row.HeightCss = "height:" + Num(tw / 20.0) + "pt;";
                            }
                        }
                    }
                }
                else if (xr.LocalName == "tc")
                {
                    row.Cells.Add(ReadTableCell(xr, ctx, rels));
                }
            }
            return row;
        }

        private static TableCell ReadTableCell(XmlReader xr, ParseContext ctx, Dictionary<string, RelInfo> rels)
        {
            var cell = new TableCell();
            if (xr.IsEmptyElement) return cell;
            var buf = new StringBuilder();
            int depth = xr.Depth;
            // The body's pending blank lines wait for the block after the table; the cell keeps
            // its own. Any left at the cell's end (trailing empty paragraphs) are dropped: there
            // is no paragraph after them to carry them.
            var bodyGap = ctx.PendingGap;
            double bodyAfter = ctx.LastAfter;
            string bodyStyle = ctx.LastStyle;
            bool bodyCx = ctx.LastContextSp;
            string bodyBdr = ctx.LastBdr;
            var bodyLists = ctx.ListStack;
            ctx.ListStack = new List<ListFrame>();
            ctx.PendingGap = new GapList();
            ctx.LastAfter = 0;
            ctx.LastStyle = null;
            ctx.LastBdr = null;
            ctx.CellDepth++;
            try
            {
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;
                if (ln == "tcPr")
                {
                    if (!xr.IsEmptyElement)
                    {
                        int pd = xr.Depth;
                        while (xr.Read())
                        {
                            if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == pd) break;
                            if (xr.NodeType != XmlNodeType.Element) continue;
                            if (xr.Depth == pd + 1)
                            {
                                string decl = null;
                                if (xr.LocalName == "tcW") { string w = WidthCss(xr); if (w != null) decl = "width:" + w + ";"; }
                                else if (xr.LocalName == "shd") { string f = ShadeFill(xr); if (f != null) decl = "background-color:#" + f + ";"; }
                                else if (xr.LocalName == "vAlign")
                                {
                                    string v = GetWAttr(xr, "val") ?? "";
                                    if (v == "center") decl = "vertical-align:middle;";
                                    else if (v == "bottom") decl = "vertical-align:bottom;";
                                }
                                else if (xr.LocalName == "tcMar") { string m = CellMarCss(xr); if (m.Length > 0) decl = m; }
                                if (decl != null && ctx.Print) cell.PrintClass = JoinCls(cell.PrintClass, CssClass(ctx, decl));
                            }
                            if (xr.LocalName == "gridSpan")
                            {
                                int span;
                                if (int.TryParse(GetWAttr(xr, "val"), out span) && span > 1) cell.ColSpan = span;
                            }
                            else if (xr.LocalName == "vMerge")
                            {
                                string v = GetWAttr(xr, "val");
                                cell.VMerge = string.Equals(v, "restart", StringComparison.OrdinalIgnoreCase) ? "restart" : "continue";
                            }
                        }
                    }
                }
                else if (ln == "p")
                {
                    ParseParagraph(xr, ctx, rels, false, buf);
                }
                else if (ln == "tbl")
                {
                    if (CellLists(ctx)) CloseAllLists(ctx, buf);
                    buf.Append(ParseTable(xr, ctx, rels));
                    ctx.LastAfter = 0;
                    ctx.LastStyle = null;
                    ctx.LastBdr = null;
                }
                else if (ln == "sdt" || ln == "sdtContent")
                {
                    if (!xr.IsEmptyElement) ParseContainerChildren(xr, ctx, rels, false, buf);
                }
            }
            if (CellLists(ctx)) CloseAllLists(ctx, buf);
            }
            finally
            {
                ctx.ListStack = bodyLists;
                ctx.CellDepth--;
                ctx.PendingGap = bodyGap;
                ctx.LastAfter = bodyAfter;
                ctx.LastStyle = bodyStyle;
                ctx.LastContextSp = bodyCx;
                ctx.LastBdr = bodyBdr;
            }
            cell.Html = buf.ToString();
            return cell;
        }

        // --- Lists & Notes --------------------------------------------------------------

        private static void SyncListStack(ParseContext ctx, StringBuilder html, string numId, int ilvl)
        {
            if (ilvl < 0) ilvl = 0;
            if (ilvl > 8) ilvl = 8;

            string listTag;
            string listClass;
            ResolveListFormat(ctx, numId, ilvl, out listTag, out listClass);

            while (ctx.ListStack.Count > 0 && ctx.ListStack[ctx.ListStack.Count - 1].Level > ilvl)
            {
                var top = ctx.ListStack[ctx.ListStack.Count - 1];
                html.Append("</").Append(top.Tag).Append(">");
                ctx.ListStack.RemoveAt(ctx.ListStack.Count - 1);
            }

            if (ctx.ListStack.Count > 0)
            {
                var top = ctx.ListStack[ctx.ListStack.Count - 1];
                if (top.Level == ilvl && (top.Tag != listTag || !string.Equals(top.NumId, numId, StringComparison.OrdinalIgnoreCase)))
                {
                    html.Append("</").Append(top.Tag).Append(">");
                    ctx.ListStack.RemoveAt(ctx.ListStack.Count - 1);
                }
            }

            while (ctx.ListStack.Count == 0 || ctx.ListStack[ctx.ListStack.Count - 1].Level < ilvl)
            {
                int nextLvl = ctx.ListStack.Count == 0 ? ilvl : ctx.ListStack[ctx.ListStack.Count - 1].Level + 1;
                string t, cls;
                ResolveListFormat(ctx, numId, nextLvl, out t, out cls);
                // Print Layout: the level's indent, as the step from the level above.
                if (ctx.Print)
                {
                    double here = LevelIndent(ctx, numId, nextLvl);
                    double above = nextLvl > 0 ? LevelIndent(ctx, numId, nextLvl - 1) : 0;
                    if (!double.IsNaN(here) && !double.IsNaN(above) && here - above > 0)
                        cls = JoinCls(cls, CssClass(ctx, "padding-left:" + Num(here - above) + "pt;"));
                }
                html.Append("<").Append(t);
                if (!string.IsNullOrEmpty(cls)) html.Append(" class=\"").Append(cls).Append("\"");
                html.Append(">");
                ctx.ListStack.Add(new ListFrame { Level = nextLvl, Tag = t, NumId = numId });
            }
        }

        /// <summary>
        /// Print Layout: numbered and bulleted paragraphs in a table cell are lists there, as in
        /// the body -- the level's indent, Word's label. (PDR's cells showed no bullets and took
        /// List Paragraph's 36pt instead of the level's 18pt, so their text wrapped more than
        /// Word's.) The Reader's cells keep plain paragraphs; not inside text boxes.
        /// </summary>
        private static bool CellLists(ParseContext ctx)
        {
            return ctx.Print && ctx.CellDepth > 0 && ctx.TextBoxDepth == 0;
        }

        private static void CloseAllLists(ParseContext ctx, StringBuilder html)
        {
            while (ctx.ListStack.Count > 0)
            {
                var top = ctx.ListStack[ctx.ListStack.Count - 1];
                html.Append("</").Append(top.Tag).Append(">");
                ctx.ListStack.RemoveAt(ctx.ListStack.Count - 1);
            }
        }

        private static void ResolveListFormat(ParseContext ctx, string numId, int ilvl, out string tag, out string cssClass)
        {
            tag = "ul";
            cssClass = null;
            NumLevel nl = null;
            NumDef def;
            if (!string.IsNullOrEmpty(numId) && ctx.Nums.TryGetValue(numId, out def))
            {
                if (!def.Overrides.TryGetValue(ilvl, out nl) && !string.IsNullOrEmpty(def.AbstractId))
                {
                    Dictionary<int, NumLevel> lvls;
                    if (ctx.AbstractNums.TryGetValue(def.AbstractId, out lvls))
                        lvls.TryGetValue(ilvl, out nl);
                }
            }
            if (nl == null) return;
            string fmt = (nl.Format ?? "").ToLowerInvariant();
            if (fmt == "bullet" || fmt == "none" || fmt == "")
            {
                tag = "ul";
                if (ctx.Print && fmt == "bullet") cssClass = BulletMarkerClass(ctx, nl);
                return;
            }
            tag = "ol";
            if (fmt == "lowerletter") cssClass = "docx-a";
            else if (fmt == "upperletter") cssClass = "docx-A";
            else if (fmt == "lowerroman") cssClass = "docx-i";
            else if (fmt == "upperroman") cssClass = "docx-I";
            if (ctx.Print) cssClass = JoinCls(cssClass, ListMarkerClass(ctx, fmt, nl.Text, ilvl));
        }

        /// <summary>
        /// Print Layout: the level's number as Word writes it -- "a)", "(i)", "1." -- from its
        /// lvlText, when that holds this level's number alone. (PDR's "a) b) c)" came out as
        /// "1. 2. 3.": the Reader's letter classes are not in Print Layout's sheet, and nothing
        /// carried the bracket.) Texts naming other levels ("%1.%2") keep the browser's own.
        /// </summary>
        private static string ListMarkerClass(ParseContext ctx, string fmt, string text, int ilvl)
        {
            string style;
            switch (fmt)
            {
                case "decimal": style = "decimal"; break;
                case "decimalzero": style = "decimal-leading-zero"; break;
                case "lowerletter": style = "lower-alpha"; break;
                case "upperletter": style = "upper-alpha"; break;
                case "lowerroman": style = "lower-roman"; break;
                case "upperroman": style = "upper-roman"; break;
                default: return null;
            }
            if (string.IsNullOrEmpty(text)) return null;
            string own = "%" + (ilvl + 1).ToString(CultureInfo.InvariantCulture);
            int at = text.IndexOf(own, StringComparison.Ordinal);
            if (at < 0 || text.IndexOf('%') != at || text.IndexOf('%', at + 1) >= 0) return null;
            string pre = text.Substring(0, at), suf = text.Substring(at + own.Length);
            string key = style + "|" + pre + "|" + suf;
            string cls;
            if (!ctx.ListMarkerCss.TryGetValue(key, out cls))
            {
                cls = "wlm" + (ctx.ListMarkerCss.Count + 1).ToString(CultureInfo.InvariantCulture);
                ctx.ListMarkerCss[key] = cls;
                ctx.TableCss.Append("ol.").Append(cls).Append(" > li::marker{content:").Append(CssString(pre))
                    .Append(" counter(list-item, ").Append(style).Append(") ").Append(CssString(suf + " ")).Append("}\n");
            }
            return cls;
        }

        /// <summary>
        /// Print Layout: the level's own bullet ("o", a square, an arrow, a tick) instead of the
        /// browser's dot and circle. Symbol and Wingdings bullets are stored as private-use
        /// characters; the usual ones map to the Unicode shape they draw. An unknown one keeps
        /// the browser's marker.
        /// </summary>
        private static string BulletMarkerClass(ParseContext ctx, NumLevel nl)
        {
            if (string.IsNullOrEmpty(nl.Text)) return null;
            int c = nl.Text[0];
            string font = (nl.Font ?? "").ToLowerInvariant();
            if (c >= 0xF000 && c <= 0xF0FF) c -= 0xF000;
            string glyph = null;
            if (font.StartsWith("wingdings"))
            {
                switch (c)
                {
                    case 0xA7: glyph = "▪"; break;   // small square
                    case 0xD8: glyph = "➢"; break;   // arrowhead
                    case 0xFC: glyph = "✓"; break;   // tick
                    case 0x76: glyph = "❖"; break;   // diamond of four
                    case 0x71: glyph = "❑"; break;   // shadowed square
                    case 0x6E: glyph = "■"; break;   // square
                    case 0x6C: glyph = "●"; break;   // circle
                    case 0x9F: glyph = "•"; break;
                }
            }
            else if (font.StartsWith("symbol"))
            {
                if (c == 0xB7) glyph = "•";
                else if (c == 0x2D) glyph = "−";
            }
            else if (nl.Text[0] < 0xE000 || nl.Text[0] > 0xF8FF) glyph = nl.Text.Substring(0, 1);
            if (glyph == null) return null;
            string key = "bullet|" + glyph;
            string cls;
            if (!ctx.ListMarkerCss.TryGetValue(key, out cls))
            {
                cls = "wlm" + (ctx.ListMarkerCss.Count + 1).ToString(CultureInfo.InvariantCulture);
                ctx.ListMarkerCss[key] = cls;
                ctx.TableCss.Append("ul.").Append(cls).Append(" > li::marker{content:").Append(CssString(glyph + " ")).Append("}\n");
            }
            return cls;
        }

        private static string CssString(string s)
        {
            var sb = new StringBuilder("\"");
            foreach (char c in s ?? "")
            {
                if (c == '"' || c == '\\') sb.Append('\\').Append(c);
                else if (c < 0x20 || c == 0x7F) sb.Append('\\').Append(((int)c).ToString("x", CultureInfo.InvariantCulture)).Append(' ');
                else sb.Append(c);
            }
            return sb.Append('"').ToString();
        }

        private static int RegisterNote(string id, Dictionary<string, string> pool,
            Dictionary<string, int> assigned, List<NoteItem> ordered)
        {
            if (string.IsNullOrEmpty(id)) return 0;
            int existing;
            if (assigned.TryGetValue(id, out existing)) return existing;
            string html;
            if (!pool.TryGetValue(id, out html) || string.IsNullOrEmpty(html)) return 0;
            int num = ordered.Count + 1;
            assigned[id] = num;
            ordered.Add(new NoteItem { Key = id, Number = num, Html = html });
            return num;
        }

        private static void AppendNotesSection(ParseContext ctx)
        {
            if (ctx.UsedFootnotes.Count == 0 && ctx.UsedEndnotes.Count == 0) return;
            var html = ctx.Current.Html;
            html.Append("<hr class=\"docx-hr\"/>");
            if (ctx.UsedFootnotes.Count > 0)
            {
                html.Append("<h2>Footnotes</h2>");
                foreach (var n in ctx.UsedFootnotes)
                {
                    html.Append("<p><strong>[").Append(n.Number.ToString(CultureInfo.InvariantCulture))
                        .Append("]</strong> ").Append(n.Html).Append("</p>");
                }
            }
            if (ctx.UsedEndnotes.Count > 0)
            {
                html.Append("<h2>Endnotes</h2>");
                foreach (var n in ctx.UsedEndnotes)
                {
                    html.Append("<p><strong>[e").Append(n.Number.ToString(CultureInfo.InvariantCulture))
                        .Append("]</strong> ").Append(n.Html).Append("</p>");
                }
            }
            ctx.Current.HasInk = true;
        }

        private static string ReadInlineParagraphHtml(XmlReader xr, ParseContext ctx,
            Dictionary<string, RelInfo> rels, bool unused)
        {
            if (xr.IsEmptyElement) return "";
            var inline = new StringBuilder();
            var plain = new StringBuilder();
            var tbs = new List<string>();
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;
                if (ln == "r")
                {
                    bool pb;
                    ReadRun(xr, ctx, rels, inline, plain, tbs, out pb);
                }
                else if (ln == "hyperlink")
                {
                    ReadHyperlink(xr, ctx, rels, inline, plain, tbs);
                }
                else if (ln == "ins" || ln == "sdt" || ln == "sdtContent")
                {
                    if (!xr.IsEmptyElement)
                    {
                        bool pb;
                        ReadInlineContainer(xr, ctx, rels, inline, plain, tbs, out pb);
                    }
                }
                else if (ln == "pPr" || ln == "del")
                {
                    if (!xr.IsEmptyElement) SkipSubtree(xr);
                }
            }
            return inline.ToString().Trim();
        }

        // --- Print Layout ---------------------------------------------------------------
        //
        // Everything below produces what View > Word Documents in Print Layout needs and
        // nothing the Reader reads. Values reach the stylesheet only as numbers, six-digit
        // hex colours and sanitised font names, so a document cannot write its own CSS.

        private static void ReadThemeFonts(ZipArchive zip, ParseContext ctx)
        {
            var entry = FindEntry(zip, "word/theme/theme1.xml");
            if (entry == null || entry.Length > 8 * 1024 * 1024) return;
            try
            {
                using (var s = entry.Open())
                using (var xr = XmlReader.Create(s, SafeXmlSettings()))
                {
                    string which = null;
                    while (xr.Read())
                    {
                        if (xr.NodeType != XmlNodeType.Element) continue;
                        if (xr.LocalName == "majorFont") which = "major";
                        else if (xr.LocalName == "minorFont") which = "minor";
                        else if (xr.LocalName == "latin" && which != null)
                        {
                            string tf = xr.GetAttribute("typeface");
                            if (which == "major" && ctx.MajorFont == null) ctx.MajorFont = tf;
                            if (which == "minor" && ctx.MinorFont == null) ctx.MinorFont = tf;
                            which = null;
                        }
                    }
                }
            }
            catch { }
        }

        private static void ReadDocDefaults(XmlReader xr, ParseContext ctx)
        {
            int depth = xr.Depth;
            int pDepth = -1, rDepth = -1;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType == XmlNodeType.EndElement)
                {
                    if (xr.Depth == pDepth) pDepth = -1;
                    if (xr.Depth == rDepth) rDepth = -1;
                    continue;
                }
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;
                if (ln == "pPr" && !xr.IsEmptyElement) pDepth = xr.Depth;
                else if (ln == "rPr" && !xr.IsEmptyElement) rDepth = xr.Depth;
                else if (pDepth >= 0 && xr.Depth == pDepth + 1) ReadPprFmt(xr, ln, ctx.Defaults);
                else if (rDepth >= 0 && xr.Depth == rDepth + 1) ReadRprFmt(xr, ln, ctx.Defaults);
            }
        }

        /// <summary>One direct child of a pPr, into f. Consumes the element only for w:tabs.</summary>
        private static void ReadPprFmt(XmlReader xr, string ln, WFmt f)
        {
            double tw;
            if (ln == "contextualSpacing") { f.ContextSp = IsWOn(xr) ? 1 : 0; return; }
            if (ln == "pBdr")
            {
                // A paragraph's borders: bottom (PDR's Heading 1 rule), top (the rule over its
                // footer), left and right. Word keeps the text where the indent puts it and draws
                // the side borders outside it; typozen.css does the same with --wbl / --wbr, and
                // puts a top border under the blank lines above the paragraph, not over them.
                if (xr.IsEmptyElement) return;
                int d = xr.Depth;
                while (xr.Read())
                {
                    if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == d) break;
                    if (xr.NodeType != XmlNodeType.Element || xr.Depth != d + 1) continue;
                    switch (xr.LocalName)
                    {
                        case "bottom": f.BdrBottom = BorderCss(xr, "bottom"); break;
                        case "top": f.BdrTop = BorderCss(xr, "top"); break;
                        case "left": case "start": f.BdrLeft = BorderCss(xr, "left"); break;
                        case "right": case "end": f.BdrRight = BorderCss(xr, "right"); break;
                    }
                }
                return;
            }
            if (ln == "spacing")
            {
                if (TryTwips(GetWAttr(xr, "before"), out tw)) f.Before = Math.Max(0, tw / 20.0);
                if (TryTwips(GetWAttr(xr, "after"), out tw)) f.After = Math.Max(0, tw / 20.0);
                if (TryTwips(GetWAttr(xr, "line"), out tw) && tw > 0)
                {
                    f.Line = tw;
                    f.LineRule = GetWAttr(xr, "lineRule") ?? "auto";
                }
            }
            else if (ln == "ind")
            {
                if (TryTwips(GetWAttr(xr, "left") ?? GetWAttr(xr, "start"), out tw)) f.IndLeft = tw / 20.0;
                if (TryTwips(GetWAttr(xr, "right") ?? GetWAttr(xr, "end"), out tw)) f.IndRight = tw / 20.0;
                if (TryTwips(GetWAttr(xr, "hanging"), out tw)) f.IndFirst = -tw / 20.0;
                else if (TryTwips(GetWAttr(xr, "firstLine"), out tw)) f.IndFirst = tw / 20.0;
            }
            else if (ln == "jc") f.Align = GetWAttr(xr, "val");
            else if (ln == "shd") { string fill = ShadeFill(xr); if (fill != null) f.Shade = fill; }
            else if (ln == "tabs" && !xr.IsEmptyElement)
            {
                var list = new List<KeyValuePair<double, string>>();
                int d = xr.Depth;
                while (xr.Read())
                {
                    if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == d) break;
                    if (xr.NodeType != XmlNodeType.Element || xr.LocalName != "tab") continue;
                    if (TryTwips(GetWAttr(xr, "pos"), out tw))
                        list.Add(new KeyValuePair<double, string>(tw / 20.0, (GetWAttr(xr, "val") ?? "left").ToLowerInvariant()));
                }
                f.Tabs = MergeTabs(f.Tabs, list);
            }
        }

        /// <summary>One direct child of an rPr, into f. Never consumes.</summary>
        private static void ReadRprFmt(XmlReader xr, string ln, WFmt f)
        {
            if (ln == "rFonts")
            {
                string theme = GetWAttr(xr, "asciiTheme") ?? GetWAttr(xr, "hAnsiTheme");
                string named = GetWAttr(xr, "ascii") ?? GetWAttr(xr, "hAnsi");
                if (theme != null) { f.FontTheme = theme; f.Font = null; }
                else if (!string.IsNullOrEmpty(named)) { f.Font = named; f.FontTheme = null; }
            }
            else if (ln == "sz")
            {
                double hp;
                if (TryTwips(GetWAttr(xr, "val"), out hp) && hp > 0) f.Size = hp / 2.0;
            }
            else if (ln == "color")
            {
                string v = GetWAttr(xr, "val") ?? "";
                if (string.Equals(v, "auto", StringComparison.OrdinalIgnoreCase)) f.Color = "000000";
                else if (IsHex6(v)) f.Color = v.ToUpperInvariant();
            }
            else if (ln == "highlight") { string v = GetWAttr(xr, "val"); if (HighlightHex(v) != null) f.Highlight = v; }
            else if (ln == "shd") { string fill = ShadeFill(xr); if (fill != null) f.Shade = fill; }
            else if (ln == "b") f.Bold = IsWOn(xr) ? 1 : 0;
            else if (ln == "i") f.Italic = IsWOn(xr) ? 1 : 0;
            else if (ln == "caps") f.Caps = IsWOn(xr) ? 1 : 0;
            else if (ln == "smallCaps") f.SmallCaps = IsWOn(xr) ? 1 : 0;
            else if (ln == "u") f.Underline = string.Equals(GetWAttr(xr, "val") ?? "single", "none", StringComparison.OrdinalIgnoreCase) ? 0 : 1;
            else if (ln == "strike" || ln == "dstrike") f.Strike = IsWOn(xr) ? 1 : 0;
        }

        private static List<KeyValuePair<double, string>> MergeTabs(List<KeyValuePair<double, string>> parent,
            List<KeyValuePair<double, string>> child)
        {
            if (child == null || child.Count == 0) return parent == null ? null : new List<KeyValuePair<double, string>>(parent);
            var r = parent == null ? new List<KeyValuePair<double, string>>() : new List<KeyValuePair<double, string>>(parent);
            foreach (var t in child)
            {
                r.RemoveAll(x => Math.Abs(x.Key - t.Key) < 0.5);
                r.Add(t);   // "clear" stays, so a stop cleared here is not refilled from further up
            }
            r.Sort((a, b) => a.Key.CompareTo(b.Key));
            return r;
        }

        private static bool HasAnyBorder(XmlReader xr)
        {
            bool any = false;
            int d = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == d) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string v = GetWAttr(xr, "val") ?? "";
                if (v.Length > 0 && v != "none" && v != "nil") any = true;
            }
            return any;
        }

        /// <summary>Reads a w:sectPr into p (consuming it); returns its w:type.</summary>
        private static string ReadSectPr(XmlReader xr, PageSetup p)
        {
            string type = "nextPage";
            if (xr.IsEmptyElement) return type;
            int d = xr.Depth;
            double tw;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == d) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;
                if (ln == "pgSz")
                {
                    if (TryTwips(GetWAttr(xr, "w"), out tw) && tw > 1440) p.W = tw / 20.0;
                    if (TryTwips(GetWAttr(xr, "h"), out tw) && tw > 1440) p.H = tw / 20.0;
                }
                else if (ln == "pgMar")
                {
                    if (TryTwips(GetWAttr(xr, "top"), out tw)) p.Top = Math.Abs(tw) / 20.0;
                    if (TryTwips(GetWAttr(xr, "right") ?? GetWAttr(xr, "end"), out tw)) p.Right = Math.Max(0, tw / 20.0);
                    if (TryTwips(GetWAttr(xr, "bottom"), out tw)) p.Bottom = Math.Abs(tw) / 20.0;
                    if (TryTwips(GetWAttr(xr, "left") ?? GetWAttr(xr, "start"), out tw)) p.Left = Math.Max(0, tw / 20.0);
                    if (TryTwips(GetWAttr(xr, "header"), out tw)) p.Header = Math.Max(0, tw / 20.0);
                    if (TryTwips(GetWAttr(xr, "footer"), out tw)) p.Footer = Math.Max(0, tw / 20.0);
                }
                else if (ln == "titlePg") p.TitlePg = IsWOn(xr);
                else if (ln == "pgNumType")
                {
                    p.PgFmt = GetWAttr(xr, "fmt");
                    int st;
                    if (int.TryParse(GetWAttr(xr, "start"), NumberStyles.Integer, CultureInfo.InvariantCulture, out st)) p.PgStart = st;
                }
                else if (ln == "type") type = GetWAttr(xr, "val") ?? type;
                else if (ln == "headerReference" || ln == "footerReference")
                {
                    string kind = GetWAttr(xr, "type") ?? "default";
                    string id = GetRAttr(xr, "id");
                    if (!string.IsNullOrEmpty(id))
                        (ln == "headerReference" ? p.HeaderRefs : p.FooterRefs)[kind] = id;
                }
            }
            return type;
        }

        /// <summary>The classes a body block starts with: a page break, and the blank lines above it.</summary>
        private static string TakeBlockLeadClasses(ParseContext ctx, double nextBefore = 0)
        {
            string s = "";
            if (ctx.PendingBreak) { s = "w-pbb"; ctx.PendingBreak = false; }
            if (ctx.PendingSection > 0)
            {
                s = JoinCls(s, "w-s" + ctx.PendingSection.ToString(CultureInfo.InvariantCulture));
                ctx.PendingSection = 0;
            }
            return JoinCls(s, TakeGapClass(ctx, nextBefore));
        }

        /// <summary>
        /// The blank lines above a block, as the space Word leaves: their lines, and between each
        /// two paragraphs the larger of the one's space after and the next one's space before
        /// (Word collapses them, as CSS margins do). CSS already gives the larger of the block
        /// before's space after and this block's space before (nextBefore); the gap is the rest.
        /// Adding every blank line's spacing in full put 6pt too many above each heading in PDR.
        /// </summary>
        private static string TakeGapClass(ParseContext ctx, double nextBefore)
        {
            var g = ctx.PendingGap;
            if (g.Count == 0) return "";
            int n = g.Count;
            double sp = Math.Max(ctx.LastAfter, g.Before[0]);
            for (int i = 0; i + 1 < n; i++) sp += Math.Max(g.After[i], g.Before[i + 1]);
            sp += Math.Max(g.After[n - 1], nextBefore) - Math.Max(ctx.LastAfter, nextBefore);
            string s = CssClassNamed(ctx, "--wgap:calc(" + string.Join(" + ", g.Lines) + " + " + Num(sp) + "pt);", "w-gap");
            g.Clear();
            return s;
        }

        /// <summary>An empty paragraph's height: its mark's line, and its spacing.</summary>
        private static void AddPendingGap(ParseContext ctx, ParaProps pp, StyleInfo st)
        {
            if (ctx.PendingGap.Count > 40) return;
            var f = pp.Fmt.Clone();
            f.FillFrom(ParaStyle(ctx, st) != null ? ParaStyle(ctx, st).Resolved : ctx.Defaults);
            var mark = pp.MarkFmt.Clone();
            mark.FillFrom(f);
            double size = mark.Size > 0 ? mark.Size : 10;
            double b = Math.Max(0, f.Before), a = Math.Max(0, f.After);
            string rule = f.LineRule ?? "auto";
            string line;
            if (f.Line > 0 && rule == "exact") line = Num(f.Line / 20.0) + "pt";
            else
            {
                double mult = (f.Line > 0 && rule == "auto") ? f.Line / 240.0 : 1.0;
                int fi = FontIndexOf(ctx, ResolveFontName(ctx, mark));
                string factor = fi > 0 ? "var(--wlf-" + fi.ToString(CultureInfo.InvariantCulture) + ", 1.2)" : "1.2";
                line = factor + " * " + Num(size * mult) + "pt";
                if (f.Line > 0 && rule == "atLeast") line = "max(" + Num(f.Line / 20.0) + "pt, " + line + ")";
            }
            var g = ctx.PendingGap;
            g.Full.Add(line + " + " + Num(b + a) + "pt");
            g.Lines.Add(line);
            g.Before.Add(b);
            g.After.Add(a);
        }

        private static StyleInfo ParaStyle(ParseContext ctx, StyleInfo st)
        {
            if (st != null) return st;
            StyleInfo d;
            if (ctx.DefaultParaStyle != null && ctx.Styles.TryGetValue(ctx.DefaultParaStyle, out d)) return d;
            return null;
        }

        private static string ParagraphPrintClasses(ParseContext ctx, ParaProps pp, StyleInfo st, bool inList, out string tabs)
        {
            tabs = "";
            string cls = "";
            StyleInfo ps = ParaStyle(ctx, st);
            if (ps != null && ps.Resolved != null) cls = StyleClass(ctx, ps);
            else cls = CssClass(ctx, ParaDecl(ctx, ctx.Defaults, false) + RunDecl(ctx, ctx.Defaults));
            cls = JoinCls(cls, CssClass(ctx, ParaDecl(ctx, pp.Fmt, inList)));
            // Word sizes a line by its runs and the paragraph mark, not by the paragraph's
            // style: a mark set to 9 pt Calibri in a 12 pt Times style gives 9 pt lines. The
            // mark's size and font are the paragraph's, so CSS's line box (the paragraph's own
            // font) is no taller than Word's: PDR's 10 pt table text in an 11 pt style made every
            // cell line 2.5px too tall. (Once tried in text boxes only, against Word's saved page
            // counts; measured against Ed's PDF from Word, body-wide is right.)
            var mf = pp.MarkFmt;
            if ((mf.Size > 0 || mf.Font != null || mf.FontTheme != null))
                cls = JoinCls(cls, CssClass(ctx, RunDecl(ctx, new WFmt { Size = mf.Size, Font = mf.Font, FontTheme = mf.FontTheme })));

            var stops = MergeTabs(ps != null && ps.Resolved != null ? ps.Resolved.Tabs : null, pp.Fmt.Tabs);
            if (stops != null)
            {
                var sb = new StringBuilder();
                foreach (var t in stops)
                {
                    if (t.Value == "clear" || t.Value == "bar") continue;
                    string k = t.Value == "right" || t.Value == "end" ? "r" : t.Value == "center" ? "c" : t.Value == "decimal" ? "d" : "l";
                    if (sb.Length > 0) sb.Append(';');
                    sb.Append(k).Append(':').Append(Num(t.Key));
                }
                tabs = sb.ToString();
            }
            return cls;
        }

        private static string RunPrintClasses(ParseContext ctx, RunProps rp)
        {
            string cls = "";
            StyleInfo cs;
            if (!string.IsNullOrEmpty(rp.StyleId) && ctx.Styles.TryGetValue(rp.StyleId, out cs)
                && cs.Type == "character" && cs.Resolved != null)
                cls = StyleClass(ctx, cs);
            return JoinCls(cls, CssClass(ctx, RunDecl(ctx, rp.Fmt)));
        }

        private static string StyleClass(ParseContext ctx, StyleInfo st)
        {
            if (st.CssClass == null)
            {
                var safe = new StringBuilder();
                foreach (char c in st.Id) if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) safe.Append(c);
                st.CssClass = "ws-" + safe + "-" + (ctx.UsedStyles.Count + 1).ToString(CultureInfo.InvariantCulture);
                ctx.UsedStyles.Add(st);
            }
            return st.CssClass;
        }

        private static string TablePrintClasses(ParseContext ctx, string styleId, int borders, string width, string align)
        {
            string cls = "";
            StyleInfo ts = null;
            if (!string.IsNullOrEmpty(styleId)) ctx.Styles.TryGetValue(styleId, out ts);
            if (borders == 1 || (borders == -1 && ts != null && ts.TableBorders)) cls = "w-tb";
            if (ts != null && ts.Resolved != null)
            {
                // A table style's paragraph spacing goes to the cells' plain paragraphs, which is
                // why a grid table in Word sits tight while Normal text around it has space after.
                string tcls = "wt-" + StyleClass(ctx, ts).Substring(3);
                cls = JoinCls(cls, tcls);
                StyleInfo normal = ParaStyle(ctx, null);
                if (normal != null && ctx.TableStylesEmitted.Add(tcls))
                {
                    var r = ts.Resolved;
                    var sb = new StringBuilder();
                    if (r.Before >= 0) sb.Append("margin-top:").Append(Num(r.Before)).Append("pt;");
                    if (r.After >= 0) sb.Append("margin-bottom:").Append(Num(r.After)).Append("pt;");
                    if (r.Line > 0) sb.Append(LineDecl(r));
                    if (sb.Length > 0)
                        ctx.TableCss.Append(":where(.").Append(tcls).Append(") .").Append(StyleClass(ctx, normal)).Append('{').Append(sb).Append("}\n");
                }
            }
            string decl = "";
            if (width != null) decl += "width:" + width + ";";
            if (align == "center") decl += "margin-left:auto;margin-right:auto;";
            else if (align == "right" || align == "end") decl += "margin-left:auto;";
            return JoinCls(cls, CssClass(ctx, decl));
        }

        private static double LevelIndent(ParseContext ctx, string numId, int lvl)
        {
            NumDef def;
            if (string.IsNullOrEmpty(numId) || !ctx.Nums.TryGetValue(numId, out def)) return double.NaN;
            NumLevel nl;
            if (def.Overrides.TryGetValue(lvl, out nl) && !double.IsNaN(nl.IndLeft)) return nl.IndLeft;
            Dictionary<int, NumLevel> lvls;
            if (!string.IsNullOrEmpty(def.AbstractId) && ctx.AbstractNums.TryGetValue(def.AbstractId, out lvls)
                && lvls.TryGetValue(lvl, out nl)) return nl.IndLeft;
            return double.NaN;
        }

        private static string ImagePrintClass(ParseContext ctx, double w, double h, string floatSide)
        {
            if (!(w > 0) || !(h > 0)) return null;
            string decl = "width:" + Num(w) + "pt;height:auto;aspect-ratio:" + Num(w) + "/" + Num(h) + ";max-width:100%;";
            if (floatSide == "right") decl += "float:right;margin:0 0 6pt 9pt;";
            else if (floatSide == "left") decl += "float:left;margin:0 9pt 6pt 0;";
            return CssClass(ctx, decl);
        }

        private static string ParaDecl(ParseContext ctx, WFmt f, bool inList)
        {
            var sb = new StringBuilder();
            if (f.Before >= 0) sb.Append("margin-top:").Append(Num(f.Before)).Append("pt;");
            if (f.After >= 0) sb.Append("margin-bottom:").Append(Num(f.After)).Append("pt;");
            if (f.Line > 0) sb.Append(LineDecl(f));
            if (f.BdrBottom != null) sb.Append(f.BdrBottom.Length > 0 ? f.BdrBottom : "border-bottom:none;padding-bottom:0;");
            if (f.BdrTop != null) sb.Append(f.BdrTop.Length > 0 ? f.BdrTop : "border-top:none;--wbs:0pt;");
            if (f.BdrLeft != null) sb.Append(f.BdrLeft.Length > 0 ? f.BdrLeft : "border-left:none;padding-left:0;--wbl:0pt;");
            if (f.BdrRight != null) sb.Append(f.BdrRight.Length > 0 ? f.BdrRight : "border-right:none;padding-right:0;--wbr:0pt;");
            if (!inList)
            {
                // Less a side border's width and space: Word draws it outside the indent.
                if (!double.IsNaN(f.IndLeft)) sb.Append("margin-left:calc(").Append(Num(f.IndLeft)).Append("pt - var(--wbl, 0pt));");
                if (!double.IsNaN(f.IndRight)) sb.Append("margin-right:calc(").Append(Num(f.IndRight)).Append("pt - var(--wbr, 0pt));");
                if (!double.IsNaN(f.IndFirst)) sb.Append("text-indent:").Append(Num(f.IndFirst)).Append("pt;");
            }
            if (f.Align != null)
            {
                string a = f.Align;
                string css = a == "both" || a == "distribute" ? "justify" : a == "center" ? "center"
                    : a == "right" || a == "end" ? "right" : a == "left" || a == "start" ? "left" : null;
                if (css != null) sb.Append("text-align:").Append(css).Append(';');
            }
            if (f.Shade != null) sb.Append("background-color:#").Append(f.Shade).Append(';');
            return sb.ToString();
        }

        private static string LineDecl(WFmt f)
        {
            string rule = f.LineRule ?? "auto";
            // --wlx / --wlm reach the paragraph's runs, which take their own line height
            // (typozen.css, Print Layout): an exact line fixes theirs too, a multiple scales them.
            if (rule == "exact") return "line-height:" + Num(f.Line / 20.0) + "pt;--wlx:" + Num(f.Line / 20.0) + "pt;";
            if (rule == "atLeast") return "line-height:max(" + Num(f.Line / 20.0) + "pt, calc(var(--wlf, 1.2) * 1em));--wlx:initial;--wlm:1;";
            return "line-height:calc(var(--wlf, 1.2) * " + Num(f.Line / 240.0) + ");--wlx:initial;--wlm:" + Num(f.Line / 240.0) + ";";
        }

        private static string RunDecl(ParseContext ctx, WFmt f)
        {
            var sb = new StringBuilder();
            string font = ResolveFontName(ctx, f);
            if (font != null)
            {
                int fi = FontIndexOf(ctx, font);
                sb.Append("font-family:").Append(FontStack(font)).Append(";--wlf:var(--wlf-")
                  .Append(fi.ToString(CultureInfo.InvariantCulture)).Append(", 1.2);");
            }
            if (f.Size > 0) sb.Append("font-size:").Append(Num(f.Size)).Append("pt;");
            if (f.Color != null) sb.Append("color:#").Append(f.Color).Append(';');
            if (f.Bold >= 0) sb.Append(f.Bold == 1 ? "font-weight:700;" : "font-weight:400;");
            if (f.Italic >= 0) sb.Append(f.Italic == 1 ? "font-style:italic;" : "font-style:normal;");
            if (f.Caps == 1) sb.Append("text-transform:uppercase;");
            if (f.SmallCaps == 1) sb.Append("font-variant:small-caps;");
            if (f.Underline >= 0 || f.Strike >= 0)
            {
                string lines = (f.Underline == 1 ? "underline " : "") + (f.Strike == 1 ? "line-through" : "");
                sb.Append("text-decoration-line:").Append(lines.Trim().Length > 0 ? lines.Trim() : "none").Append(';');
            }
            string bg = HighlightHex(f.Highlight) ?? f.Shade;
            if (bg != null) sb.Append("background-color:#").Append(bg).Append(';');
            return sb.ToString();
        }

        private static string ResolveFontName(ParseContext ctx, WFmt f)
        {
            if (f.Font != null) return f.Font;
            if (f.FontTheme == null) return null;
            return f.FontTheme.StartsWith("major", StringComparison.OrdinalIgnoreCase) ? ctx.MajorFont : ctx.MinorFont;
        }

        private static int FontIndexOf(ParseContext ctx, string font)
        {
            if (string.IsNullOrEmpty(font)) return 0;
            string clean = CleanFontName(font);
            if (clean.Length == 0) return 0;
            int i;
            if (!ctx.FontIndex.TryGetValue(clean, out i))
            {
                ctx.Fonts.Add(clean);
                i = ctx.Fonts.Count;
                ctx.FontIndex[clean] = i;
            }
            return i;
        }

        private static string CleanFontName(string font)
        {
            var sb = new StringBuilder();
            foreach (char c in font ?? "")
                if (char.IsLetterOrDigit(c) || c == ' ' || c == '-' || c == '_') sb.Append(c);
            return sb.ToString().Trim();
        }

        private static string FontStack(string font)
        {
            string clean = CleanFontName(font);
            string low = clean.ToLowerInvariant();
            string generic = "sans-serif";
            if (low.Contains("mono") || low.Contains("courier") || low.Contains("consolas") || low.Contains("code")) generic = "monospace";
            else if (low.Contains("times") || low.Contains("cambria") || low.Contains("georgia") || low.Contains("garamond")
                     || low.Contains("book") || low.Contains("palatino") || low.Contains("constantia") || low.Contains("serif")
                     || low.Contains("century") || low.Contains("baskerville") || low.Contains("minion")) generic = "serif";
            if (low.Contains("sans")) generic = "sans-serif";
            return "\"" + clean + "\"," + generic;
        }

        private static string HighlightHex(string name)
        {
            switch ((name ?? "").ToLowerInvariant())
            {
                case "yellow": return "FFFF00";
                case "green": return "00FF00";
                case "cyan": return "00FFFF";
                case "magenta": return "FF00FF";
                case "blue": return "0000FF";
                case "red": return "FF0000";
                case "darkblue": return "000080";
                case "darkcyan": return "008080";
                case "darkgreen": return "008000";
                case "darkmagenta": return "800080";
                case "darkred": return "800000";
                case "darkyellow": return "808000";
                case "darkgray": return "808080";
                case "lightgray": return "C0C0C0";
                case "black": return "000000";
                case "white": return "FFFFFF";
            }
            return null;
        }

        private static string ShadeFill(XmlReader xr)
        {
            string fill = GetWAttr(xr, "fill");
            return IsHex6(fill) ? fill.ToUpperInvariant() : null;
        }

        /** One side of a paragraph's w:pBdr as CSS: "" when it says none. */
        private static string BorderCss(XmlReader xr, string side)
        {
            string v = (GetWAttr(xr, "val") ?? "").ToLowerInvariant();
            if (v == "" || v == "none" || v == "nil") return "";
            double sz, space;
            double w = TryTwips(GetWAttr(xr, "sz"), out sz) && sz > 0 ? Math.Max(0.25, sz / 8.0) : 0.5;   // eighths of a point
            if (!TryTwips(GetWAttr(xr, "space"), out space) || space < 0) space = 0;                      // points
            string style = "solid";
            if (v == "double") { style = "double"; w = Math.Max(w * 3, 2.25); }
            else if (v == "dotted" || v == "dot") style = "dotted";
            else if (v.Contains("dash")) style = "dashed";
            string c = GetWAttr(xr, "color");
            string color = (c != null && c.Length == 6 && !string.Equals(c, "auto", StringComparison.OrdinalIgnoreCase)) ? "#" + c : "#000";
            string line = "border-" + side + ":" + Num(w) + "pt " + style + " " + color + ";";
            if (side == "top") return line + "--wbs:" + Num(space) + "pt;";
            if (side == "bottom") return line + "padding-bottom:" + Num(space) + "pt;";
            return line + "padding-" + side + ":" + Num(space) + "pt;--wb" + side[0] + ":" + Num(w + space) + "pt;";
        }

        /// <summary>
        /// Print Layout: the paragraph's borders as one key. Word draws one box round
        /// consecutive paragraphs whose borders are the same: "" = no border.
        /// </summary>
        private static string BorderKey(WFmt f)
        {
            if (string.IsNullOrEmpty(f.BdrBottom) && string.IsNullOrEmpty(f.BdrTop)
                && string.IsNullOrEmpty(f.BdrLeft) && string.IsNullOrEmpty(f.BdrRight)) return "";
            return f.BdrTop + "|" + f.BdrLeft + "|" + f.BdrBottom + "|" + f.BdrRight;
        }

        /** w:tblCellMar / w:tcMar: padding for the sides it names (Word's own default stands for the rest). */
        private static string CellMarCss(XmlReader xr)
        {
            if (xr.IsEmptyElement) return "";
            var sb = new StringBuilder();
            int d = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == d) break;
                if (xr.NodeType != XmlNodeType.Element || xr.Depth != d + 1) continue;
                string side;
                switch (xr.LocalName)
                {
                    case "top": side = "top"; break;
                    case "bottom": side = "bottom"; break;
                    case "left": case "start": side = "left"; break;
                    case "right": case "end": side = "right"; break;
                    default: continue;
                }
                string type = GetWAttr(xr, "type") ?? "dxa";
                double tw;
                if (type == "nil") tw = 0;
                else if (type != "dxa" || !TryTwips(GetWAttr(xr, "w"), out tw)) continue;
                sb.Append("padding-").Append(side).Append(':').Append(Num(Math.Max(0, tw) / 20.0)).Append("pt;");
            }
            return sb.ToString();
        }

        private static string WidthCss(XmlReader xr)
        {
            string type = GetWAttr(xr, "type") ?? "dxa";
            string w = GetWAttr(xr, "w") ?? "";
            double v;
            if (type == "pct")
            {
                if (w.EndsWith("%")) { if (TryTwips(w.TrimEnd('%'), out v) && v > 0) return Num(Math.Min(100, v)) + "%"; return null; }
                if (TryTwips(w, out v) && v > 0) return Num(Math.Min(100, v / 50.0)) + "%";
                return null;
            }
            if (type == "dxa" && TryTwips(w, out v) && v > 0) return Num(v / 20.0) + "pt";
            return null;
        }

        private static double CssPt(string style, string prop)
        {
            var m = System.Text.RegularExpressions.Regex.Match(style ?? "",
                @"(?:^|;)\s*" + prop + @"\s*:\s*([0-9.]+)\s*(pt|in|px|cm|mm)?", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (!m.Success) return 0;
            double v;
            if (!double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out v)) return 0;
            switch (m.Groups[2].Value.ToLowerInvariant())
            {
                case "in": return v * 72;
                case "px": return v * 0.75;
                case "cm": return v * 72 / 2.54;
                case "mm": return v * 72 / 25.4;
            }
            return v;
        }

        private static string FieldPlaceholder(string instr)
        {
            string s = (instr ?? "").Trim().ToUpperInvariant();
            int sp = s.IndexOfAny(new[] { ' ', '\\' });
            string word = sp > 0 ? s.Substring(0, sp) : s;
            if (word == "PAGE") return "PAGE";
            if (word == "NUMPAGES" || word == "SECTIONPAGES") return "NUMPAGES";
            return null;
        }

        private static bool InReplacedField(ParseContext ctx)
        {
            foreach (var f in ctx.Fields) if (f.Separated && f.Replace != null) return true;
            return false;
        }

        private static string CssClass(ParseContext ctx, string decl)
        {
            // Print Layout's classes only: the Reader's parse must stay as it was.
            if (!ctx.Print) return "";
            return CssClassNamed(ctx, decl, "w");
        }

        private static string CssClassNamed(ParseContext ctx, string decl, string prefix)
        {
            if (string.IsNullOrEmpty(decl)) return "";
            string key = prefix + "|" + decl;
            string cls;
            if (!ctx.CssMap.TryGetValue(key, out cls))
            {
                cls = prefix + (ctx.CssMap.Count + 1).ToString(CultureInfo.InvariantCulture);
                ctx.CssMap[key] = cls;
                ctx.DirectCss.Append('.').Append(cls).Append('{').Append(decl).Append("}\n");
            }
            return cls;
        }

        private static string JoinCls(string a, string b)
        {
            if (string.IsNullOrEmpty(a)) return b ?? "";
            if (string.IsNullOrEmpty(b)) return a;
            return a + " " + b;
        }

        private static string Num(double v)
        {
            return Math.Round(v, 2).ToString("0.##", CultureInfo.InvariantCulture);
        }

        private static bool TryTwips(string s, out double v)
        {
            v = 0;
            return !string.IsNullOrEmpty(s) && double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out v);
        }

        private static bool IsHex6(string s)
        {
            if (s == null || s.Length != 6) return false;
            foreach (char c in s)
                if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) return false;
            return true;
        }

        private static bool IsOnValue(string v)
        {
            return v == "1" || string.Equals(v, "true", StringComparison.OrdinalIgnoreCase) || string.Equals(v, "on", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>A header or footer part as HTML, its PAGE and NUMPAGES fields left for the page to fill.</summary>
        private static string ReadHeaderFooterPart(ParseContext ctx, string relId)
        {
            RelInfo rel;
            if (string.IsNullOrEmpty(relId) || !ctx.Rels.TryGetValue(relId, out rel) || rel.External) return "";
            string target = rel.Target.Replace('\\', '/').TrimStart('/');
            string partPath = target.StartsWith("word/", StringComparison.OrdinalIgnoreCase) ? target : "word/" + target;
            var entry = FindEntry(ctx.Zip, partPath);
            if (entry == null || entry.Length > 8 * 1024 * 1024) return "";
            string fileName = partPath.Substring(partPath.LastIndexOf('/') + 1);
            var partRels = new Dictionary<string, RelInfo>(StringComparer.OrdinalIgnoreCase);
            ReadRels(ctx.Zip, "word/_rels/" + fileName + ".rels", partRels);
            var buf = new StringBuilder();
            ctx.FieldMode = true;
            ctx.Fields.Clear();
            try
            {
                using (var s = entry.Open())
                using (var xr = XmlReader.Create(s, SafeXmlSettings()))
                {
                    while (xr.Read())
                    {
                        if (xr.NodeType == XmlNodeType.Element && (xr.LocalName == "hdr" || xr.LocalName == "ftr"))
                        {
                            if (!xr.IsEmptyElement) ParseContainerChildren(xr, ctx, partRels, false, buf);
                            break;
                        }
                    }
                }
            }
            catch { }
            finally
            {
                ctx.FieldMode = false;
                ctx.Fields.Clear();
            }
            return buf.ToString();
        }

        /// <summary>
        /// Word's "different odd and even pages" (settings.xml): without it the even headers and
        /// footers a document carries are not used. (WS16 has them, unused, and Print Layout
        /// blanked the footer of every even page.)
        /// </summary>
        private static bool EvenAndOddHeaders(ZipArchive zip)
        {
            var entry = FindEntry(zip, "word/settings.xml");
            if (entry == null || entry.Length > 4 * 1024 * 1024) return false;
            try
            {
                using (var s = entry.Open())
                using (var xr = XmlReader.Create(s, SafeXmlSettings()))
                    while (xr.Read())
                        if (xr.NodeType == XmlNodeType.Element && xr.LocalName == "evenAndOddHeaders") return IsWOn(xr);
            }
            catch { }
            return false;
        }

        private static string BuildPrintJson(ParseContext ctx)
        {
            var p = ctx.Page;
            // Headers and footers per section, as Word resolves them: a section without its own
            // of a kind (default, first, even) has the one of the section before. Each part is
            // read once (its CSS joins the sheet below) and the sections name it by relationship id.
            // (Before, every page took the last section's: PDR's front pages lost their roman
            // numbers and the body counted from the cover.)
            var hf = new StringBuilder();
            var read = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var curH = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var curF = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var secRefs = new List<string>();
            for (int i = 0; i <= ctx.PageSections.Count; i++)
            {
                var s = i < ctx.PageSections.Count ? ctx.PageSections[i] : p;
                foreach (var kv in s.HeaderRefs) curH[kv.Key] = kv.Value;
                foreach (var kv in s.FooterRefs) curF[kv.Key] = kv.Value;
                var refs = new StringBuilder();
                for (int k = 0; k < 2; k++)
                {
                    var cur = k == 0 ? curH : curF;
                    refs.Append(k == 0 ? ",\"hr\":{" : ",\"fr\":{");
                    bool firstKind = true;
                    foreach (var kv in cur)
                    {
                        if (!firstKind) refs.Append(',');
                        firstKind = false;
                        refs.Append(JsonStr(kv.Key)).Append(':').Append(JsonStr(kv.Value));
                        if (read.Add(kv.Value))
                        {
                            if (hf.Length > 0) hf.Append(',');
                            hf.Append(JsonStr(kv.Value)).Append(':').Append(JsonStr(ReadHeaderFooterPart(ctx, kv.Value)));
                        }
                    }
                    refs.Append('}');
                }
                refs.Append(",\"tp\":").Append(s.TitlePg ? "true" : "false");
                if (s.PgFmt != null) refs.Append(",\"pf\":").Append(JsonStr(s.PgFmt));
                if (s.PgStart >= 0) refs.Append(",\"ps\":").Append(s.PgStart.ToString(CultureInfo.InvariantCulture));
                secRefs.Add(refs.ToString());
            }

            // The stylesheet: the page's own text, then styles, then table styles over the
            // cells' plain paragraphs, then direct formatting -- the order Word applies them,
            // so a later rule of the same weight wins exactly where Word's would.
            var css = new StringBuilder();
            var body = ctx.Defaults.Clone();
            if (body.Size <= 0) body.Size = 10;
            if (body.Color == null) body.Color = "000000";
            if (ResolveFontName(ctx, body) == null) body.Font = "Times New Roman";
            css.Append(".pl-body{").Append(RunDecl(ctx, body)).Append("}\n");
            // Styles first used while their own CSS is being written (a table style naming the
            // default paragraph style) join the list, so walk it by index.
            for (int i = 0; i < ctx.UsedStyles.Count; i++)
            {
                var st = ctx.UsedStyles[i];
                if (st.Resolved == null || st.Type == "table") continue;
                string decl = st.Type == "paragraph"
                    ? ParaDecl(ctx, st.Resolved, false) + RunDecl(ctx, st.Resolved)
                    : RunDecl(ctx, st.Resolved);
                if (decl.Length > 0) css.Append('.').Append(st.CssClass).Append('{').Append(decl).Append("}\n");
            }
            css.Append(ctx.TableCss);
            css.Append(ctx.DirectCss);

            var fonts = new StringBuilder();
            foreach (string f in ctx.Fonts)
            {
                if (fonts.Length > 0) fonts.Append(',');
                fonts.Append(JsonStr(f));
            }

            var sb = new StringBuilder();
            sb.Append("{\"w\":").Append(Num(p.W)).Append(",\"h\":").Append(Num(p.H))
              .Append(",\"mt\":").Append(Num(p.Top)).Append(",\"mr\":").Append(Num(p.Right))
              .Append(",\"mb\":").Append(Num(p.Bottom)).Append(",\"ml\":").Append(Num(p.Left))
              .Append(",\"hd\":").Append(Num(p.Header)).Append(",\"fd\":").Append(Num(p.Footer))
              .Append(",\"secs\":[");
            for (int i = 0; i <= ctx.PageSections.Count; i++)
            {
                var s = i < ctx.PageSections.Count ? ctx.PageSections[i] : p;
                if (i > 0) sb.Append(',');
                sb.Append("{\"w\":").Append(Num(s.W)).Append(",\"h\":").Append(Num(s.H))
                  .Append(",\"mt\":").Append(Num(s.Top)).Append(",\"mr\":").Append(Num(s.Right))
                  .Append(",\"mb\":").Append(Num(s.Bottom)).Append(",\"ml\":").Append(Num(s.Left))
                  .Append(",\"hd\":").Append(Num(s.Header)).Append(",\"fd\":").Append(Num(s.Footer))
                  .Append(",\"t\":").Append(JsonStr(s.Type ?? "nextPage")).Append(secRefs[i]).Append('}');
            }
            sb.Append(']')
              .Append(",\"titlePg\":").Append(p.TitlePg ? "true" : "false")
              .Append(",\"eo\":").Append(EvenAndOddHeaders(ctx.Zip) ? "true" : "false")
              .Append(",\"lrpb\":").Append(ctx.HasRenderedBreaks ? "true" : "false")
              .Append(",\"css\":").Append(JsonStr(css.ToString()))
              .Append(",\"fonts\":[").Append(fonts).Append(']')
              .Append(",\"hf\":{").Append(hf).Append("}}");
            return sb.ToString();
        }

        // --- Media Extraction & Helpers -------------------------------------------------

        /// <summary>
        /// A diagram's pixel size, as width and height attributes. The page uses them to hold
        /// the diagram's space while its PNG is still being drawn (06-render-epub.js).
        /// </summary>
        private static string ImgSizeAttrs(ParseContext ctx, string relUrl)
        {
            int[] wh;
            if (!ctx.MediaSize.TryGetValue(relUrl, out wh) || wh[0] <= 0 || wh[1] <= 0) return "";
            return " width=\"" + wh[0].ToString(CultureInfo.InvariantCulture)
                + "\" height=\"" + wh[1].ToString(CultureInfo.InvariantCulture) + "\"";
        }

        private static string ResolveAndExtractMedia(ParseContext ctx, Dictionary<string, RelInfo> rels, string rId)
        {
            if (string.IsNullOrEmpty(rId) || rels == null) return null;
            RelInfo rel;
            if (!rels.TryGetValue(rId, out rel) || rel.External || string.IsNullOrEmpty(rel.Target)) return null;

            string entryPath = rel.Target.Replace('\\', '/').TrimStart('/');
            if (!entryPath.StartsWith("word/", StringComparison.OrdinalIgnoreCase))
                entryPath = "word/" + entryPath.TrimStart('.', '/');

            string cached;
            if (ctx.ExtractedMedia.TryGetValue(entryPath, out cached)) return cached;

            var entry = FindEntry(ctx.Zip, entryPath);
            if (entry == null || entry.Length <= 0 || entry.Length > MaxMediaBytes) return null;

            string ext = (Path.GetExtension(entryPath) ?? "").ToLowerInvariant();
            if (ext != ".png" && ext != ".jpg" && ext != ".jpeg" && ext != ".gif"
                && ext != ".webp" && ext != ".bmp" && ext != ".svg" && ext != ".wmf" && ext != ".emf")
                return null;

            try
            {
                string mediaDir = Path.Combine(ctx.CacheDir, "media");
                Directory.CreateDirectory(mediaDir);
                ctx.MediaSeq++;
                bool convertMeta = (ext == ".wmf" || ext == ".emf");
                string outExt = convertMeta ? ".png" : ext;
                string fileName = "img_" + ctx.MediaSeq.ToString("000", CultureInfo.InvariantCulture) + outExt;
                string destPath = Path.Combine(mediaDir, fileName);
                string relUrl = "media/" + fileName;

                if (convertMeta)
                {
                    // Drawing a diagram into a PNG took 0.5-0.7 s for a big one (1.2 s for the
                    // PDR template's two), all of it before the document showed. Only its size
                    // is read now, from the header; the background job draws it. Same walk, same
                    // order, same names in both parses, so the job's file is the one both use.
                    using (var es = entry.Open())
                    using (var ms = new MemoryStream())
                    {
                        es.CopyTo(ms);
                        ms.Position = 0;
                        using (var img = Image.FromStream(ms))
                            ctx.MediaSize[relUrl] = new[] { img.Width, img.Height };
                    }
                    if (!ctx.ReuseMedia && !File.Exists(destPath))
                        ctx.PendingMeta.Add(entry.FullName + "\t" + fileName);
                }
                else if (ctx.ReuseMedia && File.Exists(destPath))
                {
                    // Same walk, same order, same names: the Reader's parse wrote this one,
                    // and it may be on screen now.
                }
                else
                {
                    entry.ExtractToFile(destPath, true);
                }

                ctx.ExtractedMedia[entryPath] = relUrl;
                return relUrl;
            }
            catch
            {
                return null;
            }
        }

        private static ZipArchiveEntry FindEntry(ZipArchive zip, string path)
        {
            var e = zip.GetEntry(path);
            if (e != null) return e;
            string want = path.Replace('\\', '/').TrimStart('.', '/');
            foreach (var c in zip.Entries)
            {
                if (string.Equals(c.FullName.Replace('\\', '/').TrimStart('.', '/'), want, StringComparison.OrdinalIgnoreCase))
                    return c;
            }
            return null;
        }

        private static string ReadElementText(XmlReader xr)
        {
            if (xr.IsEmptyElement) return "";
            var sb = new StringBuilder();
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType == XmlNodeType.Text || xr.NodeType == XmlNodeType.Whitespace
                    || xr.NodeType == XmlNodeType.SignificantWhitespace || xr.NodeType == XmlNodeType.CDATA)
                {
                    sb.Append(xr.Value);
                }
            }
            return sb.ToString();
        }

        private static void SkipSubtree(XmlReader xr)
        {
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
            }
        }

        private static string GetWAttr(XmlReader xr, string localName)
        {
            string v = xr.GetAttribute("w:" + localName);
            if (v != null) return v;
            return xr.GetAttribute(localName);
        }

        private static string GetRAttr(XmlReader xr, string localName)
        {
            string v = xr.GetAttribute("r:" + localName);
            if (v != null) return v;
            return xr.GetAttribute(localName, "http://schemas.openxmlformats.org/officeDocument/2006/relationships")
                ?? xr.GetAttribute(localName);
        }

        private static bool IsWOn(XmlReader xr)
        {
            string v = GetWAttr(xr, "val");
            if (string.IsNullOrEmpty(v)) return true;
            return !string.Equals(v, "0", StringComparison.Ordinal)
                && !string.Equals(v, "false", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(v, "none", StringComparison.OrdinalIgnoreCase);
        }

        private static int InferHeadingLevelFromName(string name, string id)
        {
            string[] candidates = { name ?? "", id ?? "" };
            foreach (string raw in candidates)
            {
                string s = raw.Trim().ToLowerInvariant();
                if (s == "title") return 1;
                if (s == "subtitle") return 2;
                if (s.StartsWith("heading"))
                {
                    string tail = s.Substring(7).Trim();
                    int n;
                    if (int.TryParse(tail, out n) && n >= 1 && n <= 6) return n;
                }
            }
            return 0;
        }

        private static bool IsMonospaceFont(string font)
        {
            if (string.IsNullOrEmpty(font)) return false;
            string f = font.ToLowerInvariant();
            return f.IndexOf("consolas", StringComparison.Ordinal) >= 0
                || f.IndexOf("courier", StringComparison.Ordinal) >= 0
                || f.IndexOf("cascadia", StringComparison.Ordinal) >= 0
                || f.IndexOf("menlo", StringComparison.Ordinal) >= 0
                || f.IndexOf("monaco", StringComparison.Ordinal) >= 0
                || f.IndexOf("mono", StringComparison.Ordinal) >= 0;
        }

        private static string AlignClass(string jc)
        {
            if (string.IsNullOrEmpty(jc)) return null;
            string s = jc.ToLowerInvariant();
            if (s == "center") return "docx-center";
            if (s == "right" || s == "end") return "docx-right";
            if (s == "both" || s == "distribute") return "docx-justify";
            return null;
        }

        private static bool IsSafeHref(string href)
        {
            if (string.IsNullOrEmpty(href)) return false;
            string s = href.Trim();
            return s.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
                || s.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
                || s.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase)
                || s.StartsWith("#", StringComparison.Ordinal);
        }

        private static string HtmlEsc(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var sb = new StringBuilder(s.Length + 8);
            foreach (char c in s)
            {
                if (c == '&') sb.Append("&amp;");
                else if (c == '<') sb.Append("&lt;");
                else if (c == '>') sb.Append("&gt;");
                else sb.Append(c);
            }
            return sb.ToString();
        }

        private static string HtmlAttr(string s)
        {
            return HtmlEsc(s).Replace("\"", "&quot;");
        }

        private static void PruneOldCache(string root, int keep)
        {
            try
            {
                var dirs = new DirectoryInfo(root).GetDirectories()
                    .OrderByDescending(d => d.LastWriteTimeUtc).Skip(keep);
                foreach (var d in dirs) { try { d.Delete(true); } catch { } }
            }
            catch { }
        }

        private static string JsonStr(string s)
        {
            if (s == null) return "\"\"";
            var sb = new StringBuilder(s.Length + 16);
            sb.Append('"');
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20 || c == '\u2028' || c == '\u2029')
                            sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else
                            sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
            return sb.ToString();
        }
    }
}
