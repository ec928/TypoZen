using System;
using System.IO;
using System.Text;

namespace TypoZen
{
    /// <summary>
    /// The one way TypoZen writes a file that matters: the reader's documents and PDFs, and its
    /// own settings, session, themes and lists. The whole new file is written beside the target
    /// and only then swapped in, so a crash or a full disk part way leaves the old one whole.
    /// </summary>
    internal static class SafeFile
    {
        // TypoZen's own endings: "notes.md.bak" and "notes.md.tmp" may be the reader's files, and
        // saving notes.md used to delete them.
        internal const string TempExt = ".tztmp";
        private const string BackupExt = ".tzbak";

        /// <summary>UTF-8 with no byte-order mark, unless an encoding is given.</summary>
        internal static void Write(string path, string text, Encoding encoding = null)
        {
            encoding = encoding ?? new UTF8Encoding(false);
            using (var ms = new MemoryStream())
            {
                using (var w = new StreamWriter(ms, encoding, 4096, true)) w.Write(text ?? "");
                Write(path, ms.ToArray());
            }
        }

        internal static void Write(string path, byte[] contents)
        {
            Make(path, tmp => { File.WriteAllBytes(tmp, contents); return true; });
        }

        internal static void Copy(string from, string to)
        {
            Make(to, tmp => { File.Copy(from, tmp, true); File.SetAttributes(tmp, FileAttributes.Normal); return true; });
        }

        /// <summary>
        /// `fill` writes the whole new file at the path it is given. Returning false drops it and
        /// leaves the target alone; so does an exception, which goes on to the caller.
        /// </summary>
        /// <param name="flush">Through to the disk before the swap. Off only for files TypoZen
        /// can make again (covers, a document's drawn pictures).</param>
        internal static bool Make(string path, Func<string, bool> fill, bool flush = true)
        {
            string dir = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            // The swap would succeed: only the old file's own contents are protected.
            if (File.Exists(path) && (File.GetAttributes(path) & FileAttributes.ReadOnly) != 0)
                throw new UnauthorizedAccessException("\"" + path + "\" is read-only.");
            string tmp = path + TempExt;
            try
            {
                if (!fill(tmp)) return false;
                if (flush)
                    using (var fs = new FileStream(tmp, FileMode.Open, FileAccess.Write, FileShare.None)) fs.Flush(true);
                Swap(tmp, path);
                return true;
            }
            finally
            {
                // Gone once swapped in. Kept only if it is the one copy left.
                if (File.Exists(path) || !File.Exists(path + BackupExt)) Delete(tmp);
            }
        }

        private static void Swap(string tmp, string path)
        {
            if (!File.Exists(path)) { File.Move(tmp, path); return; }
            string backup = path + BackupExt;
            Delete(backup);
            try { File.Replace(tmp, path, backup); }
            catch (Exception fine)
            {
                Fault.Expected("OneDrive and some network drives refuse Replace", fine);
                // OneDrive and some network drives refuse Replace: move the original aside, then
                // the new one in, and put the original back if that fails.
                if (File.Exists(path)) File.Move(path, backup);
                try { File.Move(tmp, path); }
                catch (Exception refused)
                {
                    Fault.Expected("the new file cannot be moved in: the caller is told", refused);
                    if (!File.Exists(path) && File.Exists(backup)) File.Move(backup, path);
                    throw;
                }
            }
            Delete(backup);
        }

        /// <summary>Gone if it can be: one that is in use, or not there, is passed over.</summary>
        internal static void Delete(params string[] files)
        {
            foreach (string f in files)
            {
                try { if (File.Exists(f)) File.Delete(f); } catch (Exception fine) { Fault.Expected("the file may be gone or in use", fine); }
            }
        }
    }
}
