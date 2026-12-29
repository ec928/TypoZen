using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Windows;

namespace TypoZen
{
    internal static class Folders
    {
        /// <summary>Deletes a folder and all in it, which may be gone or in use. What it cannot delete stays.</summary>
        internal static void DeleteFolder(string dir)
        {
            try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch (Exception fine) { Fault.Expected("the folder may be gone or in use", fine); }
        }

        /// <summary>A folder with nothing in it.</summary>
        internal static void MakeEmpty(string dir)
        {
            DeleteFolder(dir);
            Directory.CreateDirectory(dir);
        }

        /// <summary>Deletes the folders an earlier run left in the temporary folder: by name, and untouched for some hours.</summary>
        internal static void SweepTemp(string pattern, double hours, Func<DirectoryInfo, bool> keep)
        {
            try
            {
                foreach (var d in new DirectoryInfo(Path.GetTempPath()).GetDirectories(pattern))
                    if (!keep(d) && (DateTime.UtcNow - d.LastWriteTimeUtc).TotalHours >= hours) DeleteFolder(d.FullName);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        private sealed class DriveAsk { public DateTime At; public Task<bool> Answer; public bool Slow; }
        private static readonly Dictionary<string, DriveAsk> _drives = new Dictionary<string, DriveAsk>(StringComparer.OrdinalIgnoreCase);

        /// <summary>
        /// Does the drive (or the network share) of a path answer? A network drive that is away takes many seconds to say so, for
        /// each file asked about: it is asked once, off this thread, and waited for once, `ms` at most.
        /// </summary>
        internal static bool DriveThere(string path, int ms = 1000)
        {
            string root;
            try { root = Path.GetPathRoot(path); } catch (Exception fine) { Fault.Expected("not a path", fine); return true; }
            if (string.IsNullOrEmpty(root)) return true;
            DriveAsk ask;
            lock (_drives)
            {
                if (!_drives.TryGetValue(root, out ask) || (ask.Answer.IsCompleted && (DateTime.UtcNow - ask.At).TotalSeconds > 5))
                    _drives[root] = ask = new DriveAsk { At = DateTime.UtcNow, Answer = Task.Run(() => Directory.Exists(root)) };
            }
            if (!ask.Answer.IsCompleted && !ask.Slow) ask.Slow = !ask.Answer.Wait(ms);
            return ask.Answer.IsCompleted && ask.Answer.Result;
        }

        /// <summary>A drive that has not answered yet is asleep, not gone: `then` is done once it answers that it is there. False if it has answered.</summary>
        internal static bool WhenAwake(string path, Action then)
        {
            DriveAsk ask;
            lock (_drives) if (!_drives.TryGetValue(Path.GetPathRoot(path) ?? "", out ask) || ask.Answer.IsCompleted) return false;
            ask.Answer.ContinueWith(answer => { if (answer.Status == TaskStatus.RanToCompletion && answer.Result) then(); });
            return true;
        }

        internal static bool FileThere(string path) { return DriveThere(path) && File.Exists(path); }
        internal static bool FolderThere(string path) { return DriveThere(path) && Directory.Exists(path); }

        /// <summary>File Explorer with a file selected, or at a folder. For a file that has gone, its folder.</summary>
        public static void Show(string path)
        {
            try
            {
                bool file = File.Exists(path);
                if (!file && !Directory.Exists(path)) path = Path.GetDirectoryName(path);
                if (file || Directory.Exists(path)) Process.Start("explorer.exe", (file ? "/select," : "") + "\"" + path + "\"");
            }
            catch (Exception ex)
            {
                ThemedPrompt.Show(null, "Could not open File Explorer:\n" + ex.Message, "TypoZen", MessageBoxButton.OK, MessageBoxImage.Information);
            }
        }

        /// <summary>
        /// Disk used by a folder. A file hard-linked under two names -- the speech tokenizer the
        /// two Qwen models share -- is on disk once and counted once, by its NTFS file id.
        /// Only files over a megabyte are checked: that is where sharing is worth the handle.
        /// </summary>
        public static long Size(string dir)
        {
            try
            {
                if (!Directory.Exists(dir)) return 0;
                long n = 0;
                var seen = new HashSet<string>();
                foreach (var f in new DirectoryInfo(dir).EnumerateFiles("*", SearchOption.AllDirectories))
                {
                    try
                    {
                        if (f.Length > (1 << 20))
                        {
                            string id = FileId(f.FullName);
                            if (id != null && !seen.Add(id)) continue;
                        }
                        n += f.Length;
                    }
                    catch (Exception fault) { Fault.Report(fault); }
                }
                return n;
            }
            catch (Exception fine) { Fault.Expected("the file may be gone or in use", fine); return 0; }
        }

        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        private struct ByHandleFileInformation
        {
            public uint FileAttributes;
            public System.Runtime.InteropServices.ComTypes.FILETIME CreationTime, LastAccessTime, LastWriteTime;
            public uint VolumeSerialNumber, FileSizeHigh, FileSizeLow, NumberOfLinks, FileIndexHigh, FileIndexLow;
        }

        [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetFileInformationByHandle(Microsoft.Win32.SafeHandles.SafeFileHandle file, out ByHandleFileInformation info);

        /// <summary>Volume and file index, the same for every name of one file; null if unreadable.</summary>
        private static string FileId(string path)
        {
            try
            {
                using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    ByHandleFileInformation info;
                    if (!GetFileInformationByHandle(fs.SafeFileHandle, out info)) return null;
                    if (info.NumberOfLinks < 2) return null;
                    return info.VolumeSerialNumber + ":" + info.FileIndexHigh + ":" + info.FileIndexLow;
                }
            }
            catch (Exception fine) { Fault.Expected("the file may be gone or in use", fine); return null; }
        }
    }
}
