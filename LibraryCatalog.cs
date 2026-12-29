namespace TypoZen
{
    using System;
    using System.Collections.Generic;
    using System.IO;
    using System.IO.Compression;
    using System.Linq;
    using System.Security.Cryptography;
    using System.Text;
    using System.Text.RegularExpressions;
    using System.Threading;
    using System.Web.Script.Serialization;
    using System.Xml;

    /// <summary>
    /// One book the Library found on disk: what the scan read from the file (or its name).
    /// Grouping, author spellings and series order are the page's job (js/library.js); this
    /// side only reads files, so it never has to agree with the page about how to group.
    /// </summary>
    public sealed class LibraryBook
    {
        public string path;
        public string kind;          // "epub" | "pdf"
        public long size;
        public long mtime;           // last write, UTC ticks -- with size, says "unchanged"
        public long added;           // file creation time, ms since 1970 (the "Added" column)
        public string title;
        public List<string> authors;
        public string series;
        public string index;         // series number as written ("1", "2.5"), or null
        public string cover;         // file name in library_covers, or null (generated cover)
        public bool cloud;           // OneDrive placeholder: never opened by the scan
        internal LibraryBook At(string where) { var b = (LibraryBook)MemberwiseClone(); b.path = where; return b; }
        public bool read;            // the ePub itself was opened, so a missing cover is final
    }

    internal sealed class LibraryCatalogFile
    {
        public int version = 1;
        public string folder;
        public List<LibraryBook> books = new List<LibraryBook>();
        /// <summary>Books read before that are not in this folder. What was read from an
        /// online-only book cannot be read again without downloading it, so choosing another
        /// folder must not lose it (2026-12-23: 148 covers went that way).</summary>
        public List<LibraryBook> elsewhere = new List<LibraryBook>();
    }

    /// <summary>
    /// The Library's catalogue: a scan of one folder for ePubs and PDFs, kept in
    /// library.json with cover thumbnails in library_covers\ (docs/internal/library-design.md).
    ///
    /// Rules the scan keeps:
    /// - It never writes to a book, and never opens a cloud-only file (that would download it).
    /// - A file whose size and modified time are unchanged is not read again, whichever folder is
    ///   chosen, and what was read from it is kept when OneDrive makes it online-only.
    /// - A PDF is never parsed: its details come from its file name (D5). Opening a big PDF
    ///   to read its info costs up to 2 s and the info inside is mostly junk.
    /// - Everything runs off the UI thread; a newer scan cancels an older one.
    /// </summary>
    internal static class LibraryCatalog
    {
        public const string CoverHost = "libcovers";
        const int CoverMaxW = 320, CoverMaxH = 480;

        public static string CatalogPath(string cacheDir) { return Path.Combine(cacheDir, "library.json"); }
        public static string CoverDir(string cacheDir) { return Path.Combine(cacheDir, "library_covers"); }

        static JavaScriptSerializer NewSerializer()
        {
            return new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 16 };
        }

        public static string ToJson(object o) { return NewSerializer().Serialize(o); }

        public static LibraryCatalogFile Load(string cacheDir)
        {
            try
            {
                string text = TypoZenWindow.ReadIfThere(CatalogPath(cacheDir));
                if (text == null) return new LibraryCatalogFile();
                var f = NewSerializer().Deserialize<LibraryCatalogFile>(text);
                if (f == null) return new LibraryCatalogFile();
                if (f.books == null) f.books = new List<LibraryBook>();
                if (f.elsewhere == null) f.elsewhere = new List<LibraryBook>();
                return f;
            }
            catch (Exception fault) { Fault.Report(fault); return new LibraryCatalogFile(); }   // unreadable: the next scan rebuilds it
        }

        public static void Save(string cacheDir, LibraryCatalogFile f)
        {
            TypoZenWindow.WriteKept(CatalogPath(cacheDir), ToJson(f));
        }

        // ---- Scan ---------------------------------------------------------------------

        /// <summary>
        /// Every .epub and .pdf under folder, reusing what <paramref name="known"/> already
        /// says about unchanged files. onBatch gets newly read books as they arrive (on the
        /// scan thread); the result is the whole list, or null when cancelled. Known books that
        /// are not in the folder but still exist go in <paramref name="elsewhere"/>, and their
        /// covers stay.
        /// </summary>
        public static List<LibraryBook> Scan(string folder, List<LibraryBook> known, string coverDir, List<LibraryBook> elsewhere,
                                             CancellationToken ct, Action<List<LibraryBook>, int, int> onBatch)
        {
            var files = new List<FileInfo>();
            Walk(new DirectoryInfo(folder), files, ct, 0);
            if (ct.IsCancellationRequested) return null;

            var byPath = new Dictionary<string, LibraryBook>(StringComparer.OrdinalIgnoreCase);
            if (known != null)
                foreach (var b in known) if (b != null && b.path != null) byPath[b.path] = b;
            // The folder was moved or renamed: the same file, name, size and time, is the same book. What was read from one that
            // is online-only now cannot be read again, and went with its cover (2026-12-29).
            Func<string, long, long, string> asFile = (path, size, time) => Path.GetFileName(path).ToLowerInvariant() + "|" + size + "|" + time;
            var byFile = new Dictionary<string, LibraryBook>();
            foreach (var b in byPath.Values) if (b.mtime != 0) byFile[asFile(b.path, b.size, b.mtime)] = b;

            var result = new List<LibraryBook>(files.Count);
            var batch = new List<LibraryBook>();
            DateTime lastFlush = DateTime.UtcNow;
            int done = 0;
            if (coverDir != null) { try { Directory.CreateDirectory(coverDir); } catch (Exception fault) { Fault.Report(fault); coverDir = null; } }

            foreach (var fi in files)
            {
                if (ct.IsCancellationRequested) return null;
                LibraryBook b;
                bool cloud = IsCloudOnly(fi);
                if (!byPath.ContainsKey(fi.FullName) && byFile.TryGetValue(asFile(fi.FullName, fi.Length, fi.LastWriteTimeUtc.Ticks), out b))
                    byPath[fi.FullName] = b.At(fi.FullName);
                // Online-only now: whatever was read before is all there is, so it is kept, even
                // with its cover missing. A book that has been downloaded since is read properly.
                if (byPath.TryGetValue(fi.FullName, out b) && b.size == fi.Length
                    && b.mtime == fi.LastWriteTimeUtc.Ticks
                    && (cloud || (!b.cloud
                        && (b.cover == null || coverDir == null || File.Exists(Path.Combine(coverDir, b.cover))))))
                {
                    b.cloud = cloud;
                    if (!cloud) b.read = b.kind == "epub";
                    else if (b.cover != null && coverDir != null && !File.Exists(Path.Combine(coverDir, b.cover)))
                    {
                        b.cover = null;      // its picture has gone: "Get missing covers" offers it
                        b.read = false;
                    }
                    result.Add(b);
                }
                else
                {
                    b = ReadBook(fi, cloud, coverDir);
                    result.Add(b);
                    batch.Add(b);
                }
                done++;
                if (batch.Count > 0 && (DateTime.UtcNow - lastFlush).TotalMilliseconds > 300)
                {
                    if (onBatch != null) onBatch(batch, done, files.Count);
                    batch = new List<LibraryBook>();
                    lastFlush = DateTime.UtcNow;
                }
            }
            if (onBatch != null && batch.Count > 0) onBatch(batch, done, files.Count);

            var listed = new HashSet<string>(result.Select(x => x.path), StringComparer.OrdinalIgnoreCase);
            var drives = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
            foreach (var k in byPath.Values)
            {
                if (ct.IsCancellationRequested) return null;
                if (!listed.Contains(k.path) && !IsGone(k.path, drives)) elsewhere.Add(k);
            }

            // Covers nothing refers to any more (a book changed or went away).
            if (coverDir != null)
            {
                try
                {
                    var live = new HashSet<string>(result.Concat(elsewhere).Where(x => x.cover != null).Select(x => x.cover),
                                                   StringComparer.OrdinalIgnoreCase);
                    foreach (string f in Directory.GetFiles(coverDir, "*.jpg"))
                        if (!live.Contains(Path.GetFileName(f))) SafeFile.Delete(f);
                }
                catch (Exception fault) { Fault.Report(fault); }
            }
            return result;
        }

        /// <summary>Deleted, as opposed to on a drive that is not connected now.</summary>
        static bool IsGone(string path, Dictionary<string, bool> drives)
        {
            try
            {
                string root = Path.GetPathRoot(path);
                bool there;
                if (!drives.TryGetValue(root, out there)) drives[root] = there = Directory.Exists(root);
                return there && !File.Exists(path);
            }
            catch (Exception fine) { Fault.Expected("the drive may be away", fine); return true; }
        }

        static void Walk(DirectoryInfo dir, List<FileInfo> into, CancellationToken ct, int depth)
        {
            if (ct.IsCancellationRequested || depth > 24) return;
            FileInfo[] files;
            try { files = dir.GetFiles(); } catch (Exception fine) { Fault.Expected("Windows can refuse a folder", fine); return; }   // no access: skip the folder
            foreach (var f in files)
            {
                string ext = f.Extension.ToLowerInvariant();
                if ((ext == ".epub" || ext == ".pdf") && f.Length > 0) into.Add(f);
            }
            DirectoryInfo[] subs;
            try { subs = dir.GetDirectories(); } catch (Exception fine) { Fault.Expected("Windows can refuse a folder", fine); return; }
            foreach (var d in subs)
            {
                // Not skipping reparse points: OneDrive folders are reparse points. The depth
                // cap is what stops a junction that loops.
                if ((d.Attributes & (FileAttributes.Hidden | FileAttributes.System)) != 0) continue;
                Walk(d, into, ct, depth + 1);
            }
        }

        /// <summary>
        /// A OneDrive "online-only" file: reading it would download it. RECALL_ON_DATA_ACCESS
        /// (0x400000), RECALL_ON_OPEN (0x40000) or Offline.
        /// </summary>
        static bool IsCloudOnly(FileInfo fi)
        {
            int a = (int)fi.Attributes;
            return (a & 0x400000) != 0 || (a & 0x40000) != 0 || (a & (int)FileAttributes.Offline) != 0;
        }

        // ---- Get missing covers ---------------------------------------------------------

        const int Pinned = 0x80000, Unpinned = 0x100000;     // "Always keep on this device", "Free up space"

        /// <summary>An ePub the scan could not open: its name and a drawn cover are all there is.</summary>
        public static bool NeverRead(LibraryBook b)
        {
            return b != null && b.kind == "epub" && b.cloud && !b.read && b.cover == null;
        }

        /// <summary>
        /// Download each ePub that has never been read, read it, and give the space back, one at
        /// a time. Only when the reader asks (the button in the Library). Books are replaced in
        /// <paramref name="books"/> as they are read. False when it gave up: three in a row that
        /// OneDrive would not deliver.
        /// </summary>
        public static bool FetchCovers(List<LibraryBook> books, string coverDir, CancellationToken ct, Action<LibraryBook, int, int> onBook)
        {
            Directory.CreateDirectory(coverDir);
            int total = books.Count(NeverRead), done = 0, failed = 0;
            for (int i = 0; i < books.Count; i++)
            {
                if (ct.IsCancellationRequested) return true;
                if (!NeverRead(books[i])) continue;
                done++;
                var fi = new FileInfo(books[i].path);
                if (!fi.Exists) continue;
                // It may have been downloaded since the scan; then it is not ours to free.
                bool cloud = IsCloudOnly(fi);
                var b = ReadBook(fi, false, coverDir);      // reading it is what downloads it
                if (cloud) cloud = FreeUp(fi.FullName);
                if (b.mtime == 0)
                {
                    if (++failed >= 3) return false;
                    continue;
                }
                failed = 0;
                b.cloud = cloud;
                books[i] = b;
                if (onBook != null) onBook(b, done, total);
            }
            return true;
        }

        /// <summary>File Explorer's "Free up space". Not for a file marked to be kept.</summary>
        static bool FreeUp(string path)
        {
            try
            {
                int a = (int)File.GetAttributes(path);
                if ((a & Pinned) != 0) return false;
                const int settable = 0x1 | 0x2 | 0x4 | 0x20 | 0x1000 | 0x2000;
                File.SetAttributes(path, (FileAttributes)((a & settable) | Unpinned));
                return true;
            }
            catch (Exception fine) { Fault.Expected("the file may be gone or in use", fine); return false; }
        }

        static long ToUnixMs(DateTime utc)
        {
            return (long)(utc - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        }

        public static LibraryBook ReadBook(FileInfo fi, bool cloud, string coverDir)
        {
            var b = new LibraryBook
            {
                path = fi.FullName,
                kind = fi.Extension.Equals(".pdf", StringComparison.OrdinalIgnoreCase) ? "pdf" : "epub",
                size = fi.Length,
                mtime = fi.LastWriteTimeUtc.Ticks,
                added = ToUnixMs(fi.CreationTimeUtc),
                authors = new List<string>(),
                cloud = cloud
            };
            var fromName = ParseFileName(Path.GetFileNameWithoutExtension(fi.Name));

            if (b.kind == "epub" && !cloud)
            {
                b.read = true;
                try { ReadEpub(fi.FullName, b, coverDir); }
                // Locked by another program: no stamp, so the next scan reads it again.
                // (A damaged zip throws InvalidDataException, not IOException, and is final.)
                catch (IOException) { b.mtime = 0; b.read = false; }
                catch (UnauthorizedAccessException) { b.mtime = 0; b.read = false; }
                catch (Exception fine) { Fault.Expected("the file may not be a readable ePub", fine); /* not a readable ePub: the file name is all there is */ }
            }

            if (string.IsNullOrWhiteSpace(b.title)) b.title = fromName.Title;
            if (b.authors.Count == 0 && !string.IsNullOrEmpty(fromName.Author)) b.authors.Add(fromName.Author);
            if (string.IsNullOrWhiteSpace(b.series) && !string.IsNullOrEmpty(fromName.Series))
            {
                b.series = fromName.Series;
                b.index = fromName.Index;
            }
            if (string.IsNullOrWhiteSpace(b.title)) b.title = Path.GetFileNameWithoutExtension(fi.Name);
            return b;
        }

        // ---- ePub ---------------------------------------------------------------------

        static ZipArchiveEntry Entry(ZipArchive zip, string name)
        {
            if (string.IsNullOrEmpty(name)) return null;
            var e = zip.GetEntry(name);
            if (e != null) return e;
            foreach (var x in zip.Entries)
                if (string.Equals(x.FullName, name, StringComparison.OrdinalIgnoreCase)) return x;
            return null;
        }

        static string ReadEntryText(ZipArchiveEntry e)
        {
            using (var s = e.Open())
            using (var r = new StreamReader(s, Encoding.UTF8, true))
                return r.ReadToEnd();
        }

        static XmlDocument LoadXml(string text)
        {
            var doc = new XmlDocument { XmlResolver = null };
            var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Ignore, XmlResolver = null };
            using (var sr = new StringReader(text))
            using (var xr = XmlReader.Create(sr, settings))
                doc.Load(xr);
            return doc;
        }

        static string Attr(XmlNode n, string localName)
        {
            if (n == null || n.Attributes == null) return null;
            foreach (XmlAttribute a in n.Attributes)
                if (a.LocalName == localName) return a.Value;
            return null;
        }

        static string Clean(string s)
        {
            if (s == null) return null;
            s = Regex.Replace(s, @"\s+", " ").Trim();
            return s.Length == 0 ? null : s;
        }

        static void ReadEpub(string path, LibraryBook b, string coverDir)
        {
            using (var zip = ZipFile.OpenRead(path))
            {
                var container = Entry(zip, "META-INF/container.xml");
                if (container == null) return;
                var cdoc = LoadXml(ReadEntryText(container));
                var rootfile = cdoc.SelectSingleNode("//*[local-name()='rootfile']");
                string opfPath = Attr(rootfile, "full-path");
                var opfEntry = Entry(zip, opfPath);
                if (opfEntry == null) return;
                var opf = LoadXml(ReadEntryText(opfEntry));
                string opfDir = opfPath.Contains("/") ? opfPath.Substring(0, opfPath.LastIndexOf('/') + 1) : "";

                var meta = opf.SelectSingleNode("//*[local-name()='metadata']");
                if (meta == null) return;

                // EPUB 3 keeps refinements (role, file-as, group-position) in <meta refines="#id">.
                var refines = new Dictionary<string, Dictionary<string, string>>(StringComparer.Ordinal);
                foreach (XmlNode m in meta.SelectNodes("*[local-name()='meta']"))
                {
                    string r = Attr(m, "refines"), prop = Attr(m, "property");
                    if (string.IsNullOrEmpty(r) || string.IsNullOrEmpty(prop)) continue;
                    r = r.TrimStart('#');
                    Dictionary<string, string> d;
                    if (!refines.TryGetValue(r, out d)) refines[r] = d = new Dictionary<string, string>(StringComparer.Ordinal);
                    if (!d.ContainsKey(prop)) d[prop] = Clean(m.InnerText);
                }

                foreach (XmlNode t in meta.SelectNodes("*[local-name()='title']"))
                {
                    string v = Clean(t.InnerText);
                    if (v != null) { b.title = v; break; }
                }

                foreach (XmlNode c in meta.SelectNodes("*[local-name()='creator']"))
                {
                    string name = Clean(c.InnerText);
                    if (name == null) continue;
                    string role = Attr(c, "role");
                    string id = Attr(c, "id");
                    Dictionary<string, string> rd;
                    if (role == null && id != null && refines.TryGetValue(id, out rd)) rd.TryGetValue("role", out role);
                    if (!string.IsNullOrEmpty(role) && !role.Equals("aut", StringComparison.OrdinalIgnoreCase)) continue;
                    // "Brian Herbert & Kevin J. Anderson" in one creator is two authors.
                    foreach (string part in Regex.Split(name, @"\s*(?:&|;|\band\b)\s*"))
                    {
                        string p = Clean(part);
                        if (p != null && !b.authors.Contains(p)) b.authors.Add(p);
                    }
                }

                // Series: Calibre's meta, else EPUB 3's collection.
                foreach (XmlNode m in meta.SelectNodes("*[local-name()='meta']"))
                {
                    string n = Attr(m, "name");
                    if (n == "calibre:series") b.series = Clean(Attr(m, "content"));
                    else if (n == "calibre:series_index") b.index = NormIndex(Attr(m, "content"));
                }
                if (string.IsNullOrEmpty(b.series))
                {
                    foreach (XmlNode m in meta.SelectNodes("*[local-name()='meta']"))
                    {
                        if (Attr(m, "property") != "belongs-to-collection" || Attr(m, "refines") != null) continue;
                        b.series = Clean(m.InnerText);
                        string id = Attr(m, "id");
                        Dictionary<string, string> rd;
                        string pos;
                        if (id != null && refines.TryGetValue(id, out rd) && rd.TryGetValue("group-position", out pos))
                            b.index = NormIndex(pos);
                        break;
                    }
                }

                if (coverDir != null) b.cover = ExtractCover(zip, opf, opfDir, coverDir, b);
            }
        }

        static string NormIndex(string s)
        {
            s = Clean(s);
            if (s == null) return null;
            double d;
            if (!double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out d))
                return null;
            return d.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        }

        static string ExtractCover(ZipArchive zip, XmlDocument opf, string opfDir, string coverDir, LibraryBook b)
        {
            var items = new List<XmlNode>();
            foreach (XmlNode it in opf.SelectNodes("//*[local-name()='manifest']/*[local-name()='item']")) items.Add(it);
            Func<XmlNode, bool> isImage = it => (Attr(it, "media-type") ?? "").StartsWith("image/", StringComparison.OrdinalIgnoreCase)
                                               && !(Attr(it, "media-type") ?? "").Contains("svg");
            XmlNode pick = items.FirstOrDefault(it => (" " + (Attr(it, "properties") ?? "") + " ").Contains(" cover-image ") && isImage(it));
            if (pick == null)
            {
                var m = opf.SelectSingleNode("//*[local-name()='meta'][@name='cover']");
                string id = Attr(m, "content");
                if (id != null) pick = items.FirstOrDefault(it => Attr(it, "id") == id && isImage(it));
            }
            // Named as a cover. "cvi" is Random House's cover image (A Feast for Crows, the
            // Asimov Bantam editions), whose meta points at an id that does not exist.
            Func<XmlNode, string, bool> named = (it, word) =>
                (Attr(it, "id") ?? "").IndexOf(word, StringComparison.OrdinalIgnoreCase) >= 0
                || (Attr(it, "href") ?? "").IndexOf(word, StringComparison.OrdinalIgnoreCase) >= 0;
            if (pick == null) pick = items.FirstOrDefault(it => isImage(it) && named(it, "cover"));
            if (pick == null) pick = items.FirstOrDefault(it => isImage(it) && named(it, "_cvi"));
            if (pick == null) return null;

            string href = Uri.UnescapeDataString(Attr(pick, "href") ?? "");
            // Relative to the package file, as the spec says; some books write it from the
            // root of the zip instead (I, Robot: "OEBPS/images/..." beside OEBPS/content.opf).
            var e = Entry(zip, CombineZipPath(opfDir, href)) ?? Entry(zip, CombineZipPath("", href));
            if (e == null || e.Length <= 0 || e.Length > 40L * 1024 * 1024) return null;

            string name = CoverName(b) + ".jpg";
            string dest = Path.Combine(coverDir, name);
            if (File.Exists(dest)) return name;
            try
            {
                using (var ms = new MemoryStream())
                {
                    using (var s = e.Open()) s.CopyTo(ms);
                    ms.Position = 0;
                    using (var img = System.Drawing.Image.FromStream(ms, false, false))
                    {
                        double scale = Math.Min(1.0, Math.Min((double)CoverMaxW / img.Width, (double)CoverMaxH / img.Height));
                        int w = Math.Max(1, (int)Math.Round(img.Width * scale));
                        int h = Math.Max(1, (int)Math.Round(img.Height * scale));
                        using (var bmp = new System.Drawing.Bitmap(w, h))
                        {
                            using (var g = System.Drawing.Graphics.FromImage(bmp))
                            {
                                g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
                                g.Clear(System.Drawing.Color.White);   // transparent PNG covers
                                g.DrawImage(img, 0, 0, w, h);
                            }
                            var codec = System.Drawing.Imaging.ImageCodecInfo.GetImageEncoders()
                                .First(c => c.FormatID == System.Drawing.Imaging.ImageFormat.Jpeg.Guid);
                            var ep = new System.Drawing.Imaging.EncoderParameters(1);
                            ep.Param[0] = new System.Drawing.Imaging.EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 86L);
                            SafeFile.Make(dest, tmp => { bmp.Save(tmp, codec, ep); return true; }, false);
                        }
                    }
                }
                return name;
            }
            catch (Exception fault) { Fault.Report(fault); return null; }   // an image GDI+ cannot read: the page draws a cover
        }

        static string CombineZipPath(string dir, string href)
        {
            var parts = new List<string>((dir + href).Split('/'));
            var outp = new List<string>();
            foreach (string p in parts)
            {
                if (p == "" || p == ".") continue;
                if (p == "..") { if (outp.Count > 0) outp.RemoveAt(outp.Count - 1); continue; }
                outp.Add(p);
            }
            return string.Join("/", outp);
        }

        /// <summary>Changes when the file changes, so a replaced book gets a new cover.</summary>
        static string CoverName(LibraryBook b)
        {
            using (var sha = SHA1.Create())
            {
                byte[] h = sha.ComputeHash(Encoding.UTF8.GetBytes(b.path.ToLowerInvariant() + "|" + b.size + "|" + b.mtime));
                var sb = new StringBuilder();
                for (int i = 0; i < 10; i++) sb.Append(h[i].ToString("x2"));
                return sb.ToString();
            }
        }

        // ---- File names ---------------------------------------------------------------

        public sealed class NameParts
        {
            public string Title, Author, Series, Index;
        }

        static readonly Regex BracketSeries = new Regex(@"\[([^\]]*?[A-Za-z][^\]]*?)\s+(\d+(?:\.\d+)?)\]");
        static readonly Regex ParenSeries = new Regex(@"\(([^(),]*?[A-Za-z][^(),]*?),\s*(?:book|vol\.?|volume|n\.?|no\.?|#)\s*(\d+(?:\.\d+)?)\)", RegexOptions.IgnoreCase);
        static readonly Regex Junk = new Regex(@"\s*[\(\[](?:epub|mobi|pdf|epub\s*&?\s*mobi|v\d[\d.]*|[^)\]]*formatted[^)\]]*)[\)\]]", RegexOptions.IgnoreCase);
        static readonly Regex TrailingNumber = new Regex(@"^(.*?[A-Za-z][^\d]*?)\s+(\d{1,3}(?:\.\d+)?)$");
        static readonly HashSet<string> Small = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            { "of", "the", "and", "a", "an", "in", "on", "to", "for", "with", "at", "by", "from", "is", "into" };

        /// <summary>
        /// Title, author and series from a file name as people actually name them:
        /// "Saberhagen, Fred - Berserker 01 - Berserker", "David Brin - Uplift 1 - Sundiver",
        /// "James S A Corey - [The Expanse 01] - Leviathan Wakes (epub)",
        /// "All Systems Red (Murderbot Diaries, Book 1) by Martha Wells",
        /// "Zones of Thought Trilogy - Vernor Vinge".
        /// </summary>
        public static NameParts ParseFileName(string name)
        {
            var r = new NameParts();
            string n = Regex.Replace((name ?? "").Replace('_', ' '), @"\s+", " ").Trim();

            var m = BracketSeries.Match(n);
            if (m.Success) { r.Series = Clean(m.Groups[1].Value); r.Index = NormIndex(m.Groups[2].Value); n = n.Remove(m.Index, m.Length); }
            m = ParenSeries.Match(n);
            if (m.Success)
            {
                if (r.Series == null) { r.Series = Clean(m.Groups[1].Value); r.Index = NormIndex(m.Groups[2].Value); }
                n = n.Remove(m.Index, m.Length);
            }
            n = Junk.Replace(n, "");
            n = Regex.Replace(n, @"^\d{1,3}\s*[-.]\s*(?=\D)", "");          // "15-Hunters of Dune", "12 - Irvine, ..."
            n = Regex.Replace(n, @"\s+", " ").Trim().Trim('-', ' ');

            var parts = Regex.Split(n, @"\s+-\s+|\s+-(?=\S)|(?<=\S)-\s+")
                             .Select(p => p.Trim()).Where(p => p.Length > 0).ToList();
            while (parts.Count > 1 && Regex.IsMatch(parts[0], @"^\d+$")) parts.RemoveAt(0);

            if (parts.Count <= 1)
            {
                string only = parts.Count == 1 ? parts[0] : n;
                int by = only.LastIndexOf(" by ", StringComparison.OrdinalIgnoreCase);
                if (by > 0 && NameScore(only.Substring(by + 4)) > 0)
                {
                    r.Title = Clean(only.Substring(0, by));
                    r.Author = Clean(only.Substring(by + 4));
                }
                else r.Title = Clean(only);
                return r;
            }

            int first = NameScore(parts[0]), last = NameScore(parts[parts.Count - 1]);
            List<string> rest;
            if (first > 0 && first >= last) { r.Author = parts[0]; rest = parts.Skip(1).ToList(); }
            else if (last > 0) { r.Author = parts[parts.Count - 1]; rest = parts.Take(parts.Count - 1).ToList(); }
            else rest = parts;

            if (rest.Count >= 2)
            {
                if (r.Series == null)
                    for (int i = 0; i < rest.Count - 1; i++)
                    {
                        var tm = TrailingNumber.Match(rest[i]);
                        if (tm.Success) { r.Series = Clean(tm.Groups[1].Value); r.Index = NormIndex(tm.Groups[2].Value); break; }
                    }
                r.Title = Clean(rest[rest.Count - 1]);
            }
            else r.Title = Clean(rest[0]);
            return r;
        }

        /// <summary>
        /// How much a piece of a file name looks like a person's name; 0 = not a name.
        /// "Saberhagen, Fred" and initials ("James S. A. Corey") count for more than two
        /// capitalised words, so "Dune Encyclopedia - Dr. Willis E. McNelly" picks the doctor.
        /// </summary>
        static int NameScore(string s)
        {
            s = (s ?? "").Trim();
            if (s.Length == 0 || s.Length > 48 || Regex.IsMatch(s, @"\d")) return 0;
            if (Regex.IsMatch(s, @"^[A-Z][\p{L}'’.-]+,\s*[A-Z][\p{L}'’. ]+$")) return 4;     // Last, First
            string[] words = s.Split(' ');
            if (words.Length < 2 || words.Length > 5) return 0;
            int score = 1;
            foreach (string w in words)
            {
                if (Small.Contains(w)) return 0;
                if (!Regex.IsMatch(w, @"^(?:[A-Z]\.){1,3}$|^[A-Z][\p{L}'’.]*$")) return 0;
                if (Regex.IsMatch(w, @"^(?:[A-Z]\.){1,3}$|^[A-Z]$")) score = Math.Max(score, 3);
                if (w == "Dr." || w == "Sir") score = Math.Max(score, 3);
            }
            return score;
        }
    }
}
