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
            public int MediaSeq;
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
                string wantStamp = "docx2:" + fi.Length + ":" + fi.LastWriteTimeUtc.Ticks;
                string stampPath = Path.Combine(dir, ".typozen-stamp");
                string payloadPath = Path.Combine(dir, ".typozen-payload.json");

                if (File.Exists(stampPath) && File.Exists(payloadPath))
                {
                    try
                    {
                        if (File.ReadAllText(stampPath) == wantStamp)
                        {
                            string cached = File.ReadAllText(payloadPath, new UTF8Encoding(false));
                            if (!string.IsNullOrEmpty(cached) && cached.StartsWith("{" + PayloadFormat, StringComparison.Ordinal))
                                return cached;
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

                    ReadRels(zip, "word/_rels/document.xml.rels", ctx.Rels);
                    ReadStyles(zip, ctx);
                    ResolveStyleInheritance(ctx);
                    ReadNumbering(zip, ctx);
                    ReadNotesPart(zip, "word/footnotes.xml", "word/_rels/footnotes.xml.rels", "footnote", ctx, ctx.FootnoteHtml);
                    ReadNotesPart(zip, "word/endnotes.xml", "word/_rels/endnotes.xml.rels", "endnote", ctx, ctx.EndnoteHtml);

                    StartNewSection(ctx);
                    ParseMainDocument(docEntry, ctx);
                    CloseAllLists(ctx, ctx.Current.Html);
                    AppendNotesSection(ctx);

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
                    sb.Append(",\"docs\":[").Append(string.Join(",", docs)).Append("]}");

                    string payload = sb.ToString();
                    try { File.WriteAllText(payloadPath, payload, new UTF8Encoding(false)); } catch { }
                    try { File.WriteAllText(stampPath, wantStamp); } catch { }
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
                        if (xr.NodeType != XmlNodeType.Element || xr.LocalName != "style") continue;
                        string id = GetWAttr(xr, "styleId");
                        if (string.IsNullOrEmpty(id)) continue;
                        var st = new StyleInfo { Id = id };
                        if (!xr.IsEmptyElement)
                        {
                            int depth = xr.Depth;
                            while (xr.Read())
                            {
                                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                                if (xr.NodeType != XmlNodeType.Element) continue;
                                string ln = xr.LocalName;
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
                else if (xr.LocalName == "start")
                {
                    int st;
                    if (int.TryParse(GetWAttr(xr, "val"), out st)) nl.Start = st;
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
                    string tblHtml = ParseTable(xr, ctx, rels);
                    if (!string.IsNullOrEmpty(tblHtml))
                    {
                        StringBuilder dst = allowSections ? ctx.Current.Html : target;
                        dst.Append(tblHtml);
                        if (allowSections) ctx.Current.HasInk = true;
                    }
                }
                else if (ln == "sdt" || ln == "sdtContent")
                {
                    if (!xr.IsEmptyElement)
                        ParseContainerChildren(xr, ctx, rels, allowSections, allowSections ? ctx.Current.Html : target);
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
        }

        private static void ParseParagraph(XmlReader xr, ParseContext ctx,
            Dictionary<string, RelInfo> rels, bool allowSections, StringBuilder target)
        {
            if (xr.IsEmptyElement) return;
            var pp = new ParaProps();
            var inline = new StringBuilder();
            var plain = new StringBuilder();
            bool hasInk = false;
            var textBoxes = new List<string>();

            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;

                if (ln == "pPr")
                {
                    ReadParaProps(xr, pp);
                }
                else if (ln == "r")
                {
                    bool pb;
                    if (ReadRun(xr, ctx, rels, inline, plain, textBoxes, out pb)) hasInk = true;
                }
                else if (ln == "hyperlink")
                {
                    if (ReadHyperlink(xr, ctx, rels, inline, plain, textBoxes)) hasInk = true;
                }
                else if (ln == "ins" || ln == "smartTag" || ln == "fldSimple" || ln == "sdt" || ln == "sdtContent")
                {
                    if (!xr.IsEmptyElement)
                    {
                        bool pb;
                        if (ReadInlineContainer(xr, ctx, rels, inline, plain, textBoxes, out pb)) hasInk = true;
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
            if (heading > 0) numId = null;

            // Keep .docx as one continuous flow rather than splitting into ePub chapters,
            // so headings do not force blank columns or reset whole-document page numbers.
            string innerHtml = inline.ToString();

            if (!hasInk && pp.HasHorizontalBorder)
            {
                if (allowSections) CloseAllLists(ctx, target);
                target.Append("<hr class=\"docx-hr\"/>");
                if (allowSections) ctx.Current.HasInk = true;
            }
            else if (hasInk)
            {
                string cls = AlignClass(align);
                if (!string.IsNullOrEmpty(numId) && allowSections)
                {
                    SyncListStack(ctx, target, numId, ilvl);
                    target.Append(cls != null ? "<li class=\"" + cls + "\">" : "<li>");
                    target.Append(innerHtml).Append("</li>");
                }
                else
                {
                    if (allowSections) CloseAllLists(ctx, target);
                    if (heading >= 1 && heading <= 6)
                    {
                        ctx.HeadingSeq++;
                        string hid = "h" + ctx.HeadingSeq.ToString(CultureInfo.InvariantCulture);
                        string tag = "h" + heading.ToString(CultureInfo.InvariantCulture);
                        target.Append("<").Append(tag).Append(" id=\"").Append(hid).Append("\"");
                        if (cls != null) target.Append(" class=\"").Append(cls).Append("\"");
                        target.Append(">").Append(innerHtml).Append("</").Append(tag).Append(">");
                    }
                    else if (isQuote)
                    {
                        target.Append("<blockquote class=\"docx-quote\"><p").Append(cls != null ? " class=\"" + cls + "\">" : ">")
                              .Append(innerHtml).Append("</p></blockquote>");
                    }
                    else if (isCode)
                    {
                        target.Append("<pre class=\"docx-code\">").Append(innerHtml).Append("</pre>");
                    }
                    else
                    {
                        target.Append(cls != null ? "<p class=\"" + cls + "\">" : "<p>")
                              .Append(innerHtml).Append("</p>");
                    }
                }
                if (allowSections) ctx.Current.HasInk = true;
            }

            foreach (string tb in textBoxes)
            {
                if (allowSections) CloseAllLists(ctx, target);
                target.Append("<div class=\"docx-textbox\">").Append(tb).Append("</div>");
                if (allowSections) ctx.Current.HasInk = true;
            }
        }

        private static void ReadParaProps(XmlReader xr, ParaProps pp)
        {
            if (xr.IsEmptyElement) return;
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;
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
                    if (txt.Length > 0 && !rp.Vanish)
                    {
                        content.Append(HtmlEsc(txt));
                        plain.Append(txt);
                        if (!string.IsNullOrWhiteSpace(txt)) hasInk = true;
                    }
                }
                else if (ln == "tab")
                {
                    if (!rp.Vanish) { content.Append("&#9;"); plain.Append(" "); }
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
                else if (ln == "instrText" || ln == "delText" || ln == "delInstrText" || ln == "fldChar")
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
                if (ln == "rStyle")
                {
                    string sid = GetWAttr(xr, "val");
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
            int depth = xr.Depth;
            while (xr.Read())
            {
                if (xr.NodeType == XmlNodeType.EndElement && xr.Depth == depth) break;
                if (xr.NodeType != XmlNodeType.Element) continue;
                string ln = xr.LocalName;

                if (ln == "inline") isInline = true;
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
                        content.Append("<img class=\"").Append(cls).Append("\" src=\"")
                               .Append(HtmlAttr(imgRel)).Append("\" alt=\"")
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
                        content.Append("<img class=\"docx-img\" src=\"")
                               .Append(HtmlAttr(imgRel)).Append("\" alt=\"")
                               .Append(HtmlAttr(altText)).Append("\"/>");
                        hasInk = true;
                    }
                }
                else if (ln == "txbxContent")
                {
                    if (!xr.IsEmptyElement)
                    {
                        var tbBuf = new StringBuilder();
                        ParseContainerChildren(xr, ctx, rels, false, tbBuf);
                        if (tbBuf.Length > 0) textBoxes.Add(tbBuf.ToString());
                    }
                }
                else if (ln == "Fallback")
                {
                    if (!xr.IsEmptyElement) SkipSubtree(xr);
                }
            }
            return hasInk;
        }

        // --- Tables (with gridSpan & vMerge rowspan support) ----------------------------

        private sealed class TableCell
        {
            public int ColSpan = 1;
            public int RowSpan = 1;
            public string VMerge; // null, "restart", "continue"
            public bool Skip;
            public string Html = "";
        }

        private sealed class TableRow
        {
            public bool IsHeader;
            public List<TableCell> Cells = new List<TableCell>();
        }

        private static string ParseTable(XmlReader xr, ParseContext ctx, Dictionary<string, RelInfo> rels)
        {
            if (xr.IsEmptyElement) return "";
            var rows = new List<TableRow>();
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
                else if (xr.LocalName == "tblPr" || xr.LocalName == "tblGrid")
                {
                    if (!xr.IsEmptyElement) SkipSubtree(xr);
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

            var sb = new StringBuilder();
            sb.Append("<table class=\"docx-tbl\">");
            foreach (var row in rows)
            {
                sb.Append("<tr>");
                string tag = row.IsHeader ? "th" : "td";
                foreach (var cell in row.Cells)
                {
                    if (cell.Skip) continue;
                    sb.Append("<").Append(tag);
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
                    buf.Append(ParseTable(xr, ctx, rels));
                }
                else if (ln == "sdt" || ln == "sdtContent")
                {
                    if (!xr.IsEmptyElement) ParseContainerChildren(xr, ctx, rels, false, buf);
                }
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
                html.Append("<").Append(t);
                if (!string.IsNullOrEmpty(cls)) html.Append(" class=\"").Append(cls).Append("\"");
                html.Append(">");
                ctx.ListStack.Add(new ListFrame { Level = nextLvl, Tag = t, NumId = numId });
            }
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
            if (fmt == "bullet" || fmt == "none" || fmt == "") { tag = "ul"; return; }
            tag = "ol";
            if (fmt == "lowerletter") cssClass = "docx-a";
            else if (fmt == "upperletter") cssClass = "docx-A";
            else if (fmt == "lowerroman") cssClass = "docx-i";
            else if (fmt == "upperroman") cssClass = "docx-I";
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

        // --- Media Extraction & Helpers -------------------------------------------------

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

                if (convertMeta)
                {
                    using (var es = entry.Open())
                    using (var ms = new MemoryStream())
                    {
                        es.CopyTo(ms);
                        ms.Position = 0;
                        using (var img = Image.FromStream(ms))
                            img.Save(destPath, ImageFormat.Png);
                    }
                }
                else
                {
                    entry.ExtractToFile(destPath, true);
                }

                string relUrl = "media/" + fileName;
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
