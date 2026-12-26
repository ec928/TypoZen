using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Forms.Integration;
using System.Windows.Threading;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;
using WinForms = System.Windows.Forms;

// Assembly identity, so Explorer -> Properties -> Details reports a real version rather
// than 0.0.0.0. Derived from Program.AppVersion rather than repeated: a const string plus
// a literal is a compile-time constant, which is all an attribute argument has to be, so
// there is exactly one place to edit and the resource cannot drift from the About modal.
[assembly: System.Reflection.AssemblyTitle("TypoZen")]
[assembly: System.Reflection.AssemblyProduct("TypoZen")]
[assembly: System.Reflection.AssemblyDescription("WYSIWYG Markdown and text editor for Windows")]
[assembly: System.Reflection.AssemblyVersion(TypoZen.Program.AppVersion + ".0")]
[assembly: System.Reflection.AssemblyFileVersion(TypoZen.Program.AppVersion + ".0")]
[assembly: System.Reflection.AssemblyInformationalVersion(TypoZen.Program.AppVersion)]

namespace TypoZen
{
    public class Program
    {
        /// <summary>
        /// The app's version, and the only place it is written down.
        /// </summary>
        /// <remarks>
        /// Three digits, no "v" -- the tag carries that (v0.2.0, v0.1.0). The assembly
        /// attributes above build their values from this, and the About modal is stamped
        /// with it when the template is prepared for navigation, so a bump here reaches
        /// the file properties and the UI together. Nothing else may hold a copy.
        /// </remarks>
        internal const string AppVersion = "0.33.7";

        /// <summary>
        /// Where "Report a problem or suggest a feature" in About goes.
        /// </summary>
        /// <remarks>
        /// /issues/new/choose rather than /issues: the repo has bug_report and
        /// feature_request templates plus a Discussions contact link, so the chooser asks
        /// the reader which they have and routes the open-ended ones away from the tracker.
        /// Held here and not in the page on purpose -- the page asks for "feedback" and
        /// gets this address, so no document rendered in the editor can talk the shell into
        /// opening something else.
        /// </remarks>
        internal const string IssuesUrl = "https://github.com/ec928/TypoZen/issues/new/choose";

        /// <summary>Where "Buy me a coffee" in About goes. Empty hides the button entirely.</summary>
        /// <remarks>
        /// Held HERE, like IssuesUrl and for the same reason: the page asks for "support" and
        /// gets this address, so no document rendered in the editor can talk the shell into
        /// opening something else. The page never learns the URL.
        ///
        /// A LINK, and nothing more. It unlocks no feature and grants nothing in return -
        /// a donation that changed what the app does would be an in-app purchase outside
        /// Microsoft's commerce, which Store policy does not allow. Keep it that way.
        /// </remarks>
        internal const string SupportUrl = "https://paypal.me/ec928paypal";

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool AllowSetForegroundWindow(uint dwProcessId);

        [System.Runtime.InteropServices.DllImport("kernel32.dll")]
        private static extern IntPtr GetCurrentProcess();

        [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool TerminateProcess(IntPtr process, uint exitCode);

        /// <summary>
        /// End this process now, once everything is saved. Not ExitProcess: it ends the other
        /// threads and then lets every loaded DLL clean up, and one of them could wait 5 s for a
        /// thread already gone, with the window closed and the process still there (2026-12-23).
        /// </summary>
        internal static void EndProcess()
        {
            TerminateProcess(GetCurrentProcess(), 0);
        }

        /// <summary>
        /// The MSIX package family name, or null when running unpackaged (portable).
        ///
        /// APPMODEL_ERROR_NO_PACKAGE (15700) is the documented answer for "not in a package"
        /// and is not an error condition here -- it is how the portable build identifies
        /// itself. Anything else unexpected is treated the same way, because a copy that
        /// cannot name its package is, for every purpose below, a portable copy.
        /// </summary>
        private const int AppModelErrorNoPackage = 15700;
        private const int ErrorInsufficientBuffer = 122;

        [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
        private static extern int GetCurrentPackageFamilyName(
            ref int packageFamilyNameLength, System.Text.StringBuilder packageFamilyName);

        internal static readonly string PackageFamilyName = ResolvePackageFamilyName();

        private static string ResolvePackageFamilyName()
        {
            try
            {
                int len = 0;
                int rc = GetCurrentPackageFamilyName(ref len, null);
                if (rc == AppModelErrorNoPackage)
                {
                    // Test seam, the same shape as TYPOZEN_PROFILE_DIR above. Honoured only
                    // when the real API says unpackaged, so it can never override a genuine
                    // package identity. Everything the packaged build does differently --
                    // its own mutex, pipe, profile folder, and the first-run migration into
                    // it -- is otherwise unobservable without registering an MSIX, and
                    // "reasoned about" is not the same as "seen to work" for a code path
                    // whose failure mode is a Store update wiping somebody's settings.
                    string fake = Environment.GetEnvironmentVariable("TYPOZEN_PKG_FAMILY");
                    return string.IsNullOrWhiteSpace(fake) ? null : fake.Trim();
                }
                if (rc != ErrorInsufficientBuffer && rc != 0) return null;
                var sb = new System.Text.StringBuilder(len);
                rc = GetCurrentPackageFamilyName(ref len, sb);
                if (rc != 0) return null;
                string name = sb.ToString();
                return string.IsNullOrEmpty(name) ? null : name;
            }
            catch { return null; }   // pre-Win8 shim, or the API unavailable: portable.
        }

        /// <summary>
        /// What distinguishes this INSTALL from another of the same app by the same user.
        ///
        /// The PORTABLE build carries one too, and that is the whole point. The first
        /// version of this put a discriminator only on the packaged side, which is inert
        /// against the package already in the Store: 0.2.40 has no discriminator at all, an
        /// unpackaged build computing an empty one matches it exactly, and the two collide
        /// as before. Since 0.2.40 is the Store baseline and stays, the side that can move
        /// is this one.
        /// </summary>
        private static readonly string InstallDiscriminator =
            PackageFamilyName == null ? "_Portable" : "_" + PackageFamilyName;

        /// <summary>
        /// Profile folder name. Every install gets its own; TypoZen_Cache with no suffix
        /// now belongs to the 0.2.40 package alone.
        ///
        /// This moves WITH the identity below so the two always agree about which install
        /// a profile belongs to, and so a name in %LOCALAPPDATA% says which copy wrote it.
        ///
        /// The original reason given here was that a packaged Windows.FullTrustApplication
        /// writes to the real %LOCALAPPDATA%, so the two copies shared one profile and a
        /// split identity alone would let them race it. MEASURED, and that was wrong:
        /// registering 0.2.44 and running it showed Windows redirecting the packaged
        /// process to
        ///   %LOCALAPPDATA%\Packages\<family>\LocalCache\Local\
        /// so a packaged copy never saw the portable profile at all. The collision that
        /// was really reported is the single-instance mutex and the open-file pipe, which
        /// are named kernel objects and are NOT redirected -- those genuinely were shared,
        /// and are what the discriminator fixes.
        ///
        /// One consequence worth knowing: the first-run migration below can only ever do
        /// real work for the PORTABLE build, because that is the only one that can read
        /// the old shared folder. For a packaged first run it finds nothing and the app
        /// starts clean, which is what the packaged test run did.
        /// </summary>
        internal static readonly string CacheFolderName = "TypoZen_Cache" + InstallDiscriminator;

        // One running window; further Explorer double-clicks hand off paths over a named pipe
        // and exit (Notepad-style tabs, not a new process per file).
        //
        // Keyed to the user AND the install. Keyed to the user alone, a Store-installed and a
        // portable TypoZen were indistinguishable to each other: launching the Store copy while
        // the portable one was running handed its command line down the pipe to the portable
        // instance and exited, so the Store icon appeared to do nothing while somebody else's
        // window came forward.
        private static readonly string SingleInstanceMutexName = @"Local\TypoZen_SingleInstance_v1_" + System.Security.Principal.WindowsIdentity.GetCurrent().User.Value + InstallDiscriminator;
        internal static readonly string OpenPipeName = "TypoZen_Open_v1_" + System.Security.Principal.WindowsIdentity.GetCurrent().User.Value + InstallDiscriminator;

        /// <summary>There while a copy waits unseen (TypoZen_FastStart.cs).</summary>
        internal static readonly string WaitingEventName = @"Local\TypoZen_Waiting_v1_" + System.Security.Principal.WindowsIdentity.GetCurrent().User.Value + InstallDiscriminator;

        // Telemetry log. Off unless --debug is passed (or TYPOZEN_DEBUG is set), so an
        // ordinary run never writes debug.log next to the executable. TypoZen_Debug.bat
        // launches with the flag for column/pagination work.
        internal static bool DebugLogEnabled;

        /// <summary>
        /// Set by debug_throw_ui (--debug): a test cannot answer the fault message.
        /// </summary>
        internal static bool SuppressFaultUi;

        /// <summary>
        /// An unhandled fault has been swallowed, so nothing in memory can be trusted.
        ///
        /// The dispatcher handler keeps the process alive (e.Handled = true) so the reader
        /// can rescue their work rather than lose the window. That is the right call for a
        /// window and the wrong one for a file: after an unknown fault on the UI thread the
        /// document, the tab list and the dirty flags may all be half-updated, and the two
        /// writers that run WITHOUT the reader asking -- autosave and the session snapshot
        /// -- would then put that state over good files on disk. Staying open is worth
        /// nothing if the next thirty seconds are spent autosaving wreckage over the thing
        /// they wanted back.
        ///
        /// So: automatic writes stop, deliberate ones do not. File > Save and Save As still
        /// work, because that is the reader choosing, with the dialog having said why.
        /// volatile: written from the dispatcher and finaliser threads, read from the UI one.
        /// Runtime proof: tests/fault-autosave-app.mjs (--debug debug_throw_ui).
        /// </summary>
        internal static volatile bool DocumentStateSuspect;

        private static bool _unhandledUiShown;

        /// <summary>
        /// Always-on fault log in the profile (not beside the exe). Unhandled exceptions
        /// and persist failures write here even without --debug.
        /// </summary>
        internal static void LogFault(string where, Exception ex)
        {
            try
            {
                string dir = DefaultCacheDir();
                Directory.CreateDirectory(dir);
                AppendBoundedLog(Path.Combine(dir, "debug.log"),
                    string.Format("[{0:yyyy-MM-dd HH:mm:ss.fff}] FAULT {1}: {2}{3}",
                        DateTime.Now, where,
                        ex != null ? ex.ToString() : "",
                        Environment.NewLine));
            }
            catch { }
        }

        /// <summary>Show the status-bar note that autosave is off, from whichever thread faulted.</summary>
        private static void ShowSuspectIndicator()
        {
            try
            {
                var app = Application.Current;
                if (app == null) return;
                app.Dispatcher.BeginInvoke(new Action(() =>
                {
                    foreach (Window w in app.Windows)
                    {
                        var tz = w as TypoZenWindow;
                        if (tz != null) tz.RefreshSuspectIndicator();
                    }
                }));
            }
            catch { }
        }

        /// <summary>Set with Privacy Mode: debug.log is not written at all.</summary>
        internal static volatile bool DebugLogSuppressed;

        /// <summary>
        /// Append to a log in the profile and keep it bounded: past 2 MB the file becomes
        /// name.1, replacing any older one, and a new file starts -- so a log never holds more
        /// than about 4 MB. debug.log had no limit at all (418 KB on 2026-09-24, mostly
        /// playback lines and paths of documents opened in --debug runs).
        /// </summary>
        internal static void AppendBoundedLog(string path, string text)
        {
            // Privacy Mode: nothing is logged. Fault lines carry stack traces and the speech
            // and --debug lines carry document paths, so any of them is a trace of what was open.
            if (DebugLogSuppressed) return;
            try
            {
                var fi = new FileInfo(path);
                if (fi.Exists && fi.Length > 2L * 1024 * 1024)
                {
                    string old = path + ".1";
                    try
                    {
                        if (File.Exists(old)) File.Delete(old);
                        File.Move(path, old);
                    }
                    catch { }
                }
                File.AppendAllText(path, text);
            }
            catch { }
        }

        private static Application CreateWpfApp()
        {
            var app = new Application();
            app.DispatcherUnhandledException += (s, e) =>
            {
                LogFault("dispatcher", e.Exception);
                DocumentStateSuspect = true;
                e.Handled = true;
                ShowSuspectIndicator();
                // Nobody is looking at a copy that only waits, and it has nothing to lose.
                if (FastStart.WaitingNow) EndProcess();
                if (SuppressFaultUi) return;
                try
                {
                    if (_unhandledUiShown) return;
                    _unhandledUiShown = true;
                    // Say what it means for their work, not just that it happened. "will
                    // try to keep running" invites carrying on as normal, which is the one
                    // thing that is no longer safe.
                    WinForms.MessageBox.Show(
                        "TypoZen hit an unexpected error.\n\n" +
                        "The window stays open so you can save your work, but autosave and " +
                        "session restore are switched off for the rest of this run -- what " +
                        "is in memory can no longer be trusted to overwrite your files.\n\n" +
                        "Save anything you need with File > Save As, then restart TypoZen.\n\n" +
                        (e.Exception != null ? e.Exception.Message : ""),
                        "TypoZen",
                        WinForms.MessageBoxButtons.OK,
                        WinForms.MessageBoxIcon.Error);
                }
                catch { }
            };
            return app;
        }

        /// <summary>DevTools port opened only under --debug, for tests/app-harness.mjs.</summary>
        internal const int RemoteDebugPort = 9333;

        // --- Startup instrumentation --------------------------------------------------
        //
        // OFF unless the environment variable TYPOZEN_PERF is set and non-empty. When off,
        // PerfMark returns on a cached bool before touching the clock, the disk or a string,
        // so instrumented paths cost effectively nothing in a normal run. Nothing is created,
        // no file is opened, and no perf.log appears.
        //
        // To use it:
        //     $env:TYPOZEN_PERF = '1'      # this shell only - do NOT set it persistently
        //     .\TypoZen.exe "some\file.md"
        //     Get-Content "$env:LOCALAPPDATA\TypoZen_Cache\perf.log"
        //
        // Output is appended, so delete perf.log between runs for a clean timeline. Marks are
        // millisecond offsets from entry to Main; .NET runtime and WPF assembly load happen
        // before that and are therefore not included.
        //
        // Why in-process rather than timing from outside:
        // measuring startup externally with UI Automation is actively misleading. A FindAll
        // call marshals onto this app's UI thread and costs ~150-200 ms, so polling for a
        // control during startup starves the very startup being measured. That approach
        // reported ~9 s for a cold open, and stayed flat as the restored session grew,
        // because the measurement dominated everything it was supposed to be comparing.
        //
        // What these marks found (kept as a record of why the marks are placed where they are):
        // LoadFileFromPath was being called synchronously from inside the WebView2 "ready"
        // message handler. It pulls document state with a blocking script call, and that
        // result cannot be delivered while WebView2 is still dispatching the handler waiting
        // on it, so both attempts ran to their 3 s timeouts - 6 s of dead time on every cold
        // open from Explorer. Deferring the load with Dispatcher.BeginInvoke cut it to ~35 ms
        // and took a cold open from ~8.9 s to ~3.0 s. Template navigation is now the largest
        // remaining cost (~2.1 s), which is why a mark sits on either side of it.
        private static readonly Stopwatch _perfClock = Stopwatch.StartNew();
        private static readonly bool _perfOn =
            !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("TYPOZEN_PERF"));
        private static string _perfLog;

        /// <summary>True when TYPOZEN_PERF is set; also gates the page-side marks via ?perf=1.</summary>
        internal static bool PerfEnabled { get { return _perfOn; } }

        /// <summary>
        /// Append a timestamped milestone to perf.log. No-op unless TYPOZEN_PERF is set.
        /// Safe to call from any thread and from inside event handlers; never throws.
        /// </summary>
        internal static void PerfMark(string label)
        {
            // Privacy Mode writes no log of any kind -- this one included.
            if (!_perfOn || DebugLogSuppressed) return;
            try
            {
                if (_perfLog == null)
                {
                    _perfLog = Path.Combine(DefaultCacheDir(), "perf.log");
                    Directory.CreateDirectory(DefaultCacheDir());
                }
                File.AppendAllText(_perfLog,
                    string.Format("{0,7} ms  {1}{2}", _perfClock.ElapsedMilliseconds, label, Environment.NewLine));
            }
            catch { }
        }

        /// <summary>
        /// Profile folder for a normal run, matching CacheDir().
        ///
        /// TYPOZEN_PROFILE_DIR moves the whole profile somewhere else, and changes nothing
        /// but where the profile lives.
        /// TYPOZEN_DISK_PROMPT / TYPOZEN_SAVE_AS_PATH stub disk-conflict dialogs for
        /// disk-conflict-app.mjs; they do not move the profile.
        /// </summary>
        internal static string ProfileDirOverride()
        {
            string dir = Environment.GetEnvironmentVariable("TYPOZEN_PROFILE_DIR");
            return string.IsNullOrWhiteSpace(dir) ? null : dir.Trim();
        }

        private static string DefaultCacheDir()
        {
            return ProfileDirOverride() ?? Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                CacheFolderName);
        }

        /// <summary>
        /// Carry a profile across the first launch after the install split.
        ///
        /// 0.2.41 gave the packaged copy its own profile folder. That is right for two
        /// installs living side by side, and wrong for the same install being UPDATED: a
        /// Store user coming from 0.2.40 -- whose packaged build shared TypoZen_Cache with
        /// the portable one -- would start 0.2.41 with no settings, no themes, no bookmarks
        /// and no reading positions. Everything still on disk, and the app looking somewhere
        /// else for it. An update that silently resets the app is worse than the window
        /// handoff this whole change exists to fix.
        ///
        /// The same applies to the portable build, which now moves too: every existing
        /// user is on TypoZen_Cache, and 0.2.41 must not be the upgrade that emptied their
        /// app. So on the first run of ANY build whose own profile does not exist yet, copy
        /// the shared one across.
        ///
        /// Named files only. EBWebView is WebView2's own store, typozen_books an extraction
        /// cache and typozen_load a staging area -- all rebuildable, potentially large, and
        /// nothing a reader would miss. Copying a novel's unpacked chapters to save a
        /// re-unzip is not worth the first-launch delay.
        /// </summary>
        private static void MigrateSharedProfileOnFirstSplitRun()
        {
            try
            {
                if (InstallDiscriminator.Length == 0) return;      // no split: nothing to do
                if (ProfileDirOverride() != null) return;          // test harness owns its dir

                string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                string mine = Path.Combine(local, CacheFolderName);
                string shared = Path.Combine(local, "TypoZen_Cache");
                if (Directory.Exists(mine)) return;                // not the first run
                if (!Directory.Exists(shared)) return;             // nothing to carry

                Directory.CreateDirectory(mine);
                string[] carry = {
                    "settings.json", "recent_files.json", "favourite_files.json", "tabs_session.txt",
                    "bookmarks.txt", "book_positions.txt", "pdf_zoom.txt", "user_words.txt",
                    "window_state.json", "TypoZen_Themes.json", "typozen_user.lex"
                };
                foreach (string name in carry)
                {
                    try
                    {
                        string src = Path.Combine(shared, name);
                        if (File.Exists(src)) File.Copy(src, Path.Combine(mine, name), false);
                    }
                    catch { }   // one unreadable file must not cost the rest
                }
                PerfMark("profile migrated from the shared cache on first packaged run");
            }
            catch { }   // a failed migration is an empty profile, not a failed launch
        }

        /// <summary>
        /// The page's version: the newest change to the template, the stylesheet and the
        /// script modules. It goes on their URLs as ?v= so an edited module is never served
        /// stale -- using only the HTML's time left WebView serving old 02-layout / 03-shell
        /// after search fixes -- and it decides when the compiled-script cache is retired.
        /// </summary>
        internal static long PageAssetStamp(string appDir)
        {
            long ticks = 0;
            try
            {
                string htmlPath = Path.Combine(appDir, "TypoZen_Template.html");
                if (File.Exists(htmlPath)) ticks = File.GetLastWriteTimeUtc(htmlPath).Ticks;
                string cssPath = Path.Combine(appDir, "css", "typozen.css");
                if (File.Exists(cssPath)) ticks = Math.Max(ticks, File.GetLastWriteTimeUtc(cssPath).Ticks);
                string modDir = Path.Combine(appDir, "js", "modules");
                if (Directory.Exists(modDir))
                    foreach (string f in Directory.GetFiles(modDir, "*.js"))
                        ticks = Math.Max(ticks, File.GetLastWriteTimeUtc(f).Ticks);
            }
            catch { }
            return ticks;
        }

        [STAThread]
        public static void Main(string[] args)
        {
            PerfMark("--- Main entered (process start + .NET/WPF load precede this)");
            // Before anything reads the profile, including the perf log's own directory.
            MigrateSharedProfileOnFirstSplitRun();
            // --debug, and Phase 6 (ZenSeek): --reader --search --line --match-index + path.
            LaunchRequest launch = LaunchRequest.ParseArgs(args);
            if (launch.Debug)
                DebugLogEnabled = true;
            if (!DebugLogEnabled
                && !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("TYPOZEN_DEBUG")))
            {
                DebugLogEnabled = true;
            }

            AppDomain.CurrentDomain.UnhandledException += (s, e) =>
            {
                LogFault("domain", e.ExceptionObject as Exception);
                // Usually terminal, but not always -- a faulted finaliser or a background
                // thread can land here with the UI still up and autosave still armed. Same
                // rule as the dispatcher: stop writing over the reader's files.
                DocumentStateSuspect = true;
                ShowSuspectIndicator();
            };

            string initialFile = launch.FilePath;

            if (FastStart.IsUnload(args)) { FastStart.UnloadWaiting(); return; }
            FastStart.AtSignIn = FastStart.IsSignIn(args) || (args.Length == 0 && FastStart.StartedByWindows());
            bool waiting = FastStart.IsWait(args) || FastStart.AtSignIn;
            if (waiting && (!FastStart.Available()
                || (FastStart.AtSignIn && !FastStart.WaitForQuiet(SingleInstanceMutexName, Path.Combine(DefaultCacheDir(), "settings.json")))))
                return;
            bool createdNew;
            Mutex mutex = null;
            try
            {
                var mutexSecurity = new System.Security.AccessControl.MutexSecurity();
                mutexSecurity.AddAccessRule(new System.Security.AccessControl.MutexAccessRule(
                    System.Security.Principal.WindowsIdentity.GetCurrent().User,
                    System.Security.AccessControl.MutexRights.FullControl,
                    System.Security.AccessControl.AccessControlType.Allow));
                mutex = new Mutex(true, SingleInstanceMutexName, out createdNew, mutexSecurity);
            }
            catch
            {
                // Prefer a second window over dropping an Explorer "Open with".
                // ACL constructor throw is rare after the SID-scoped name; the more
                // common two-instance path is the pipe-not-ready fallback below.
                createdNew = true;
                mutex = null;
            }

            if (!createdNew && waiting)
            {
                // The TypoZen that left us is still on its way out. If it is another one, a
                // window is open, and that one leaves its own copy when it closes.
                try { createdNew = mutex.WaitOne(10000); }
                catch (AbandonedMutexException) { createdNew = true; }
                if (!createdNew) return;
            }
            if (!createdNew)
            {
                // Another TypoZen is running — open the file there as a tab and exit.
                try { if (mutex != null) mutex.Dispose(); } catch { }
                if (HandOff(launch))
                    return;
                // Pipe not ready yet (race on cold start): few quick retries only.
                for (int i = 0; i < 8; i++)
                {
                    Thread.Sleep(50);
                    if (HandOff(launch))
                        return;
                }
                // No pipe, but the mutex is held: the other TypoZen is closing (it stops
                // its pipe first) or still starting (its pipe not up yet). For up to 5 s,
                // become the one instance as soon as it has gone, or hand off as soon as
                // its pipe answers -- rather than open a second window beside it.
                try
                {
                    var wait = new Mutex(false, SingleInstanceMutexName);
                    var until = DateTime.UtcNow.AddSeconds(5);
                    bool got = false;
                    while (!got && DateTime.UtcNow < until)
                    {
                        try { got = wait.WaitOne(100); }
                        catch (AbandonedMutexException) { got = true; }   // it exited holding it
                        if (!got && HandOff(launch)) { wait.Dispose(); return; }
                    }
                    if (got) { mutex = wait; createdNew = true; }
                    else wait.Dispose();
                }
                catch { }
                // Still held after that: start a second window rather than drop the file
                // open. It installs the open pipe so further Explorer opens can attach.
            }
            if (createdNew)
            {
                try
                {
                    if (waiting) FastStart.NoteWaiting();
                    RunApp(launch, waiting);
                }
                finally
                {
                    if (mutex != null)
                    {
                        try { mutex.ReleaseMutex(); } catch { }
                        try { mutex.Dispose(); } catch { }
                    }
                }
                return;
            }
            RunApp(launch, false);
        }

        /// <summary>
        /// Apart from Main, so a launch that only hands a file over never loads WPF.
        /// </summary>
        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
        private static void RunApp(LaunchRequest launch, bool waiting)
        {
            var app = CreateWpfApp();
            app.SessionEnding += (s, e) => FastStart.SessionEnding = true;
            var win = new TypoZenWindow(waiting ? new LaunchRequest() : launch, waiting);
            win.StartSingleInstanceOpenServer();
            app.Run(win);
        }

        /// <summary>
        /// Give the request to the TypoZen that is running. False: nobody took it, so go on to
        /// start one. A copy waiting unseen (TypoZen_FastStart.cs) has to show itself first, and
        /// one that loaded another build is asked to go instead.
        /// </summary>
        private static bool HandOff(LaunchRequest launch)
        {
            bool waiting = FastStart.AnyWaiting();
            if (waiting && !FastStart.MineWaiting()) { FastStart.SendLine(FastStart.UnloadLine); return false; }
            if (!HandoffToRunningInstance(launch)) return false;
            return !waiting || FastStart.WaitUntilAwake(SingleInstanceMutexName);
        }

        /// <summary>
        /// Tell the running TypoZen to open a path (or just activate if path is empty).
        /// Returns true if the handoff message was delivered.
        /// </summary>
        private static bool HandoffToRunningInstance(LaunchRequest req)
        {
            try
            {
                // We are the foreground process (Explorer or ZenSeek launched us). Let the running
                // one take the foreground -- before it is told, or it can ask too early.
                try { AllowSetForegroundWindow(unchecked((uint)-1)); } catch { }
                using (var client = new NamedPipeClientStream(".", OpenPipeName, PipeDirection.Out))
                {
                    // Short connect: running instance answers immediately; long timeout
                    // made Explorer "Open with" feel 3× slower than File → Open.
                    client.Connect(250);
                    using (var writer = new StreamWriter(client, new UTF8Encoding(false)) { AutoFlush = true })
                    {
                        // One line: plain path (Explorer) or path + #tz1 options (ZenSeek).
                        writer.WriteLine(req != null ? req.ToPipeLine() : "");
                    }
                }
                return true;
            }
            catch
            {
                return false;
            }
        }
    }

    public partial class TypoZenWindow : Window
    {
        private bool _suppressNextAltMenu;

        protected override void OnSourceInitialized(EventArgs e)
        {
            base.OnSourceInitialized(e);
            var source = PresentationSource.FromVisual(this) as System.Windows.Interop.HwndSource;
            if (source != null)
            {
                source.AddHook(WndProc);
            }
            DialogTheme.ApplyDwmWindowChrome(this, true);
            if (_waiting) SetCloaked(true);
        }

        private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
        {
            const int WM_SYSCOMMAND = 0x0112;
            const int SC_KEYMENU = 0xF100;
            if (msg == WM_SYSCOMMAND && (wParam.ToInt32() & 0xFFF0) == SC_KEYMENU)
            {
                if (_suppressNextAltMenu)
                {
                    _suppressNextAltMenu = false;
                    handled = true;
                    return IntPtr.Zero;
                }
            }
            if (CloseSettingsOnClickOutside(msg, lParam)) { handled = true; return new IntPtr(1); }
            return IntPtr.Zero;
        }

        private WebView2 _webView;
        /// <summary>Second surface for image / media / HTML (Chromium-native read-only).</summary>
        private WebView2 _nativeWebView;
        /// <summary>
        /// The PDF reader. Same template as the editor, its own renderer, so closing
        /// it returns the GPU memory a document destroy inside one renderer does not.
        /// Created on the first PDF open. Discarded on the way out of every 5th open.
        /// </summary>
        private WebView2 _pdfWebView;
        private bool _pdfSurfaceVisible;
        private bool _pdfPageReady;
        private int _pdfOpens;
        private int _pdfGen;
        private TaskCompletionSource<bool> _pdfReadyTcs;
        private CoreWebView2 _pdfCoreDying;
        private string _editorPageUrl;
        /// <summary>Opens on one renderer before it is destroyed. The next open pays the create.</summary>
        private const int PdfRendererRefreshOpens = 5;
        private WinForms.Panel _webViewPanel;
        private string _mappedNativeFolder;
        /// <summary>
        /// The virtual host the page is currently told to fetch staged payloads from.
        ///
        /// It carries a generation because RE-POINTING a virtual host that is already
        /// mapped does not reach a page that is already running: the renderer goes on
        /// resolving the old name to the old folder. Privacy Mode is the one thing that
        /// moves the folder, and it deletes the old one on the way out, so every staged
        /// fetch after the toggle died as "Failed to fetch" -- the document tab came up
        /// empty and the next one raised "Load failed". Measured 2026-09-15.
        ///
        /// Retiring the name instead of re-pointing it sidesteps the whole question: a
        /// host that has never been mapped before resolves correctly first time.
        /// </summary>
        private bool _nativeSurfaceVisible;
        private System.Drawing.Color _currentThemeBg = System.Drawing.Color.FromArgb(30, 30, 30);
        private string _currentFilePath = null;
        private string _lastOpenDirectory = null;   // remembered across tabs for Open dialogs
        // Last engine document pushed into the page (tab switch skip-remount).
        private int _loadedEngineTabId = -1;
        private string _loadedEnginePath = "";
        private int _loadedEngineContentLen = -1;
        private int _loadedEngineContentHash = 0;
        private string _initialFileToOpen = null;
        private LaunchRequest _pendingLaunch;
        private int _launchHintPasses = 0;
        private bool _isDirty = false;
        private string _appDir;

        /// <summary>How a tab is painted and whether it can be edited.</summary>
        private enum DocKind
        {
            Engine = 0,  // Markdown / text — Preview / Source / Reader
            Book = 1,    // .epub — engine HTML, Reader locked
            Native = 2,  // image / media / HTML page — Chromium surface, Reader chrome
            Pdf = 3,     // .pdf — PDF.js in the editor page (10-pdf.js), read-only like a book
        }

        private enum NativeRole
        {
            None = 0,
            Pdf,
            Image,
            Video,
            Audio,
            /// <summary>HTML page — rendered by Chromium (default open policy).</summary>
            Page,
            /// <summary>The Library tab. Native, so it gets the read-only chrome and guards.</summary>
            Library
        }

        /// <summary>In-memory document tab (one buffer per open file / untitled).</summary>
        private sealed class DocTab
        {
            public int Id;
            public string FilePath;   // null = untitled
            /// <summary>Folder key for images pasted before the document had a path.</summary>
            public string PendingKey;
            public string Content;   // last known markdown (empty for Book / Native)
            public bool IsDirty;
            /// <summary>This tab across a restart: in the session file, and its recovery copy's name.</summary>
            public string Key = NewTabKey();
            /// <summary>The text last sent to the recovery copy (TypoZen_Recovery.cs); null = none.</summary>
            public string RecoveryText;
            public string SourceEncoding; // what the file was read as; see ChooseSaveFormat
            public DocKind Kind = DocKind.Engine;
            public NativeRole NativeRole = NativeRole.None;

            // Byte-fidelity: the editor works in LF internally and its serializer drops
            // trailing blank lines, so without these an untouched file came back with
            // every CRLF rewritten to LF and its final newline missing -- a whole-file
            // diff for a document nobody edited.
            /// <summary>Where reading got to in THIS tab; see the book_position handler.</summary>
            public int ResumeBlock = 0;
            /// <summary>The caret or selection when this tab was left, as "anchor,focus" offsets in its text.</summary>
            public string Caret = "";

            /// <summary>
            /// 1 or 2 columns for THIS tab; 0 = never chosen (apply path defaults only).
            /// </summary>
            public int Columns = 0;

            /// <summary>
            /// "scroll" or "pagination" for THIS tab; "" = never chosen. PDFs only: the PDF
            /// viewer's Pages setting was held in the page's memory, shared by every PDF tab
            /// and lost on restart, so a PDF read in 2-column Pages reopened as 1-column
            /// scroll. Books need no such field -- loadBookPayload always opens them in Pages.
            /// </summary>
            public string Scroll = "";

            /// <summary>A PDF's zoom set by hand; 0 = the fit, -1 = not chosen in this tab (TypoZen_PdfZoom.cs).</summary>
            public double PdfZoom = -1;

            /// <summary>
            /// Mode for THIS tab: "source", "preview", "reader", or "" = never chosen
            /// (path defaults: PreferSourceMode → source; books always Reader).
            /// Part of the same bag as Columns — one leave/enter rule, not global chrome.
            /// </summary>
            public string ViewMode = "";

            public string LineEnding = "\n";      // "\n" or "\r\n", from the file as loaded
            public string TrailingNewlines = "\n"; // exact run of newlines the file ended with

            // Last known on-disk identity, set at load and after a successful save.
            // Compared on activate / tab switch / save so an external edit is noticed.
            public DateTime DiskWriteTimeUtc = DateTime.MinValue;
            public long DiskLength = -1;
            public int DiskFingerprint;
            public bool DiskConflict; // dirty + disk newer; prompt when the tab is shown
            /// <summary>
            /// A PDF with annotations or form entries not yet saved (Phase 4). Separate from
            /// IsDirty, which every read-only rule forces false for a PDF.
            /// </summary>
            public bool PdfEdited;
            /// <summary>The PDF with its unsaved changes, kept while another tab is shown.</summary>
            public string PdfStashPath;
            /// <summary>A PDF this tab saved this session: Save goes straight back to it.</summary>
            public string PdfSavedPath;
            /// <summary>
            /// An epub's own title, from its metadata, shown on the tab instead of the file
            /// name as e-readers do ("Dune", not "7-Dune - Frank Herbert.epub"). Empty for
            /// anything else, and for a Word document, which shows its file name as Word does.
            /// </summary>
            public string BookTitle = "";
            public string Title
            {
                get
                {
                    string name = string.IsNullOrEmpty(FilePath) ? "Untitled.md" : Path.GetFileName(FilePath);
                    if (Kind == DocKind.Book && !string.IsNullOrWhiteSpace(BookTitle)) name = BookTitle;
                    return (IsDirty || PdfEdited) ? name + " *" : name;
                }
            }
        }

        private readonly List<DocTab> _tabs = new List<DocTab>();
        private int _activeTabIndex = -1;
        private int _nextTabId = 1;
        private StackPanel _tabStrip;
        private bool _restoringTabs = false; // block PersistTabSession while restoring
        private bool _diskCheckBusy;
        private DateTime _ignoreDiskWatchUntil = DateTime.MinValue;
        private readonly Dictionary<string, FileSystemWatcher> _diskWatchers =
            new Dictionary<string, FileSystemWatcher>(StringComparer.OrdinalIgnoreCase);
        private readonly HashSet<string> _pendingDiskChecks =
            new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private DispatcherTimer _diskDebounceTimer;
        private const int MaxSessionTabs = 24;

        // File → Open Recent (persisted separately from prefs JSON regex patches)
        private const int MaxRecentFiles = 12;
        private readonly List<string> _recentFiles = new List<string>();
        // Files starred in Open Recent. They stay until removed, drive unplugged or not, and are
        // not counted in the recent cap: a favourite stays in the history as well (hidden there),
        // so removing the star puts it back where it was.
        private readonly List<string> _favouriteFiles = new List<string>();
        private const int MaxFavouriteFiles = 10;

        // Privacy switches. Both default to the choice that writes least: session bodies
        // are the only place TypoZen puts document text anywhere other than the file you
        // chose, and the recent list is a record of what you opened. Defaulting bodies to
        // OFF costs nothing silently — closing already prompts to save every dirty tab,
        // so work is offered back to you rather than stashed in the cache behind your back.
        /// <summary>User chose "Don't show again" on the non-UTF-8 open warning.</summary>
        private MenuItem _mRecentMenu;

        // Tab strip palette, refreshed by ApplyThemeChrome. Defaults match the original
        // hardcoded slate scheme so the strip still renders before the first theme apply.
        private SolidColorBrush _tabActiveBg = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#1E3A5F"));
        private SolidColorBrush _tabInactiveBg = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#1E293B"));
        private SolidColorBrush _tabActiveBorder = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#3B82F6"));
        private SolidColorBrush _tabInactiveBorder = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#334155"));
        private SolidColorBrush _tabHoverBg = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#243044"));
        private SolidColorBrush _tabText = new SolidColorBrush(Colors.White);
        private SolidColorBrush _tabTextMuted = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#94A3B8"));

        // UI Controls
        private TextBlock _lblStatus;
        private TextBlock _lblSaveNote;
        private DispatcherTimer _saveNoteTimer;
        private TextBlock _lblChapter;
        /// <summary>Model block index for the chapter shown in the status bar (-1 = none).</summary>
        private int _chapterBlockIndex = -1;
        private TextBlock _lblFilePath;
        private TextBlock _lblWordCount;
        private TextBlock _lblLineCount;
        private TextBlock _lblCharCount;
        private TextBlock _lblReadingTime;
        private TextBlock _lblProgress;
        private TextBlock _lblEncoding;
        private TextBlock _lblZoom;
        private Border _statusIndicator;

        // WebView2 ZoomFactor (1.0 = 100%). Independent of theme font size.
        private const double ZoomMin = 0.5;
        private const double ZoomMax = 3.0;
        private const double ZoomStep = 0.1;
        private bool _zoomApplying; // suppress ZoomFactorChanged while we set ZoomFactor
        // Phase 3A view selectors
        private Border _grpMode;
        private UIElement _btnColumnToggle, _btnScrollToggle;
        private readonly Dictionary<string, Button> _segments = new Dictionary<string, Button>();
        // Last state the page resolved. Cached only so a two-state button knows which
        // value to ask for next and so a column change can swap the window geometry.
        private int _viewColumns = 1;
        private string _viewScroll = "scroll";
        private string _viewMode = "preview";
        private bool _viewColumnsLocked, _viewScrollLocked;
        private bool _sidebarOpen = true;
        /// <summary>Each page has its own sidebar, and reports it only when it changes. Kept for
        /// both, or the button stayed lit over a document after a PDF with its outline open.</summary>
        private bool? _editorPageSidebar, _pdfPageSidebar;

        /// <summary>The sidebar button and edge hover follow the page now on screen.</summary>
        private void FollowPageSidebar(bool? open)
        {
            if (!open.HasValue || open.Value == _sidebarOpen) return;
            _sidebarOpen = _sidebarPinned = open.Value;
            UpdateChromeWatch();
            SetToolbarActive(FindElement("btnToggleSidebar") as Button, _sidebarOpen);
        }
        /// <summary>Opacity of a selected control's fill, over the theme accent.
        /// Smallest value at which all 27 themes stay visible; see the comment in
        /// ApplyTheme and tests/theme-contrast-selftest.mjs.</summary>
        private const byte SelectionFillAlpha = 0x48;

        private string _editorMode = "wysiwyg"; // "wysiwyg", "reader", "source"
        private bool _isPageAdvanceMode;
        private SolidColorBrush _modeGhostBorder = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#667788"));
        private SolidColorBrush _modeGhostFg = new SolidColorBrush(Colors.White);
        private SolidColorBrush _modeSourceBorder = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#A855F7"));
        private SolidColorBrush _modeSourceBg = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#33A855F7"));
        private int _currentThemeIndex = 0;

        /// <summary>
        /// Which document the page is currently showing, as a number that changes on every
        /// load or tab switch.
        ///
        /// The page reports a reading position on a 1200ms debounce, so a report armed
        /// while showing one book can arrive after the reader has switched to another --
        /// and the host attributed it to whatever was active at ARRIVAL, storing one
        /// book's position against another book's path. Every report now carries the
        /// generation it was armed under, and a stale one is dropped.
        /// </summary>
        private int _docGen;

        /// <summary>A new document is going on the page: retire reports armed for the old one.</summary>
        /// <remarks>
        /// Also forgets which engine tab's text the page holds. Every route that puts a
        /// document on the page passes through here, so this is the one place that record
        /// cannot be left naming the text that has just been replaced. ShowBook and ShowPdf
        /// bumped the generation but never cleared it: open a book from a Markdown tab, switch
        /// back, and the host skipped the reload as "already on the page" -- the tab showed
        /// nothing while the page's model still held the book, and reported the book's HTML
        /// as that file's text (measured 2026-09-30). LoadContentToEditor had the same fix
        /// for its own route on 2026-09-27.
        /// </remarks>
        private void BumpDocGen()
        {
            _docGen++;
            // Something is being loaded for the active tab, so from here the page speaks for it.
            if (_awaitingPageTab != null && ActiveTab() != null
                && ActiveTab() == _awaitingPageTab) _awaitingPageTab = null;
            InvalidateEnginePageLoad();
            try { SendMsg("doc_gen:" + _docGen); } catch { }
        }
        private List<ThemeInfo> _themesList = new List<ThemeInfo>();
        private List<MenuItem> _themeMenuItems = new List<MenuItem>();
        private bool _forceClose = false;
        private bool _closePromptActive = false;
        private int _closeClickCount = 0;
        /// <summary>True while ExecuteScriptBlocking is nested — close/open must not re-enter.</summary>
        private int _scriptBlockDepth = 0;

        // Named-pipe listener: second process hands off Explorer "open file" paths here.
        private CancellationTokenSource _openPipeCts;
        private Thread _openPipeThread;
        private bool _editorReady;
        private readonly List<LaunchRequest> _pendingHandoffPaths = new List<LaunchRequest>();

        // The theme editor offers FAMILIES, not hand-written CSS stacks.
        //
        // It used to be ten literal stacks matched against a theme's FN by exact string,
        // which drifts from the palette the moment any theme is edited: a stack naming a
        // face plus its fallbacks matched none of them, so the picker fell back to entry 0
        // and Save rewrote the font to Inter. Patching that by appending the unmatched stack
        // as its own entry stopped the data loss but left a duplicate row for one typeface,
        // which is just the same modelling error made visible.

        //
        // A reader picks a typeface. The fallback chain is plumbing, so it does not belong
        // in the menu. Matching is then on the family a theme leads with, which cannot fail
        // for any stack that starts with a font we know about, however it is written.
        // Format: display name, generic fallback.
        private static readonly string[][] FontFamilies = new string[][]
        {
            new string[] { "Inter", "sans-serif" },
            new string[] { "Source Sans 3", "sans-serif" },
            new string[] { "Segoe UI", "sans-serif" },
            new string[] { "Merriweather", "serif" },
            new string[] { "Literata", "serif" },
            new string[] { "Georgia", "serif" },
            new string[] { "Palatino Linotype", "serif" },
            new string[] { "Sitka Text", "serif" },
            new string[] { "JetBrains Mono", "monospace" },
            new string[] { "Cascadia Mono", "monospace" },
            new string[] { "Consolas", "monospace" },
        };

        /// <summary>Family list as (label, CSS stack) pairs for the editor.</summary>
        private static string[][] FontPresets
        {
            get
            {
                var list = new string[FontFamilies.Length][];
                for (int i = 0; i < FontFamilies.Length; i++)
                {
                    list[i] = new string[]
                    {
                        FontFamilies[i][0],
                        "'" + FontFamilies[i][0] + "', " + FontFamilies[i][1]
                    };
                }
                return list;
            }
        }

        private bool _sessionPersistFailNotified;
        private bool _autosaveFailNotified;

        private string CacheDir()
        {
            string over = Program.ProfileDirOverride();
            if (over != null) return over;
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                Program.CacheFolderName);
        }

        /// <summary>
        /// Where a large document or book payload is staged for the page to fetch.
        ///
        /// Not the application folder: that can be OneDrive-synced, and Privacy Mode
        /// forbids writing document bytes next to the exe. Cache for ordinary use;
        /// the opaque TEMP session while Privacy Mode is on.
        /// </summary>
        private string LoadStageDir()
        {
            return SuppressDocumentTraces()
                ? PrivateLoadDir()
                : Path.Combine(CacheDir(), "typozen_load");
        }

        /// <summary>
        /// One staging folder per PROCESS for Privacy Mode, not one per private session.
        ///
        /// It has to be stable for the life of the window because its virtual host is
        /// mapped once, before the page navigates. A mapping added after that never
        /// reaches the live document -- measured on 2026-09-15, in both directions:
        /// toggling Privacy Mode either way re-pointed the host correctly, the file was
        /// written to the right folder, and every fetch still died as "Failed to fetch"
        /// because the renderer went on resolving the name it was given at navigation.
        ///
        /// Emptied when Privacy Mode goes off and removed at exit, so it holds document
        /// bytes only while Privacy Mode is actually on.
        /// </summary>
        private string _privateLoadDir;
        private string PrivateLoadDir()
        {
            if (_privateLoadDir == null)
            {
                _privateLoadDir = Path.Combine(Path.GetTempPath(),
                    "tzload-" + Guid.NewGuid().ToString("N"));
            }
            return _privateLoadDir;
        }

        /// <summary>Host for the folder LoadStageDir() is currently using.</summary>
        private string LoadHostName()
        {
            return SuppressDocumentTraces() ? "localloadp" : "localload";
        }
        /// <summary>
        /// Remove private staging folders left by a process that did not exit cleanly.
        ///
        /// The graceful path deletes this session's folder on the way out, but a crash or
        /// a force-kill leaves document bytes in TEMP, which is exactly what Privacy Mode
        /// exists to prevent.
        ///
        /// ONE hour, not the twelve the book sessions use. A book session holds an extract
        /// of a file the reader already has on disk; this holds the text of the document
        /// itself, so it should not outlive the session by half a day.
        ///
        /// The risk in the shorter window is a live sibling instance -- a packaged copy
        /// running beside an unpackaged one -- whose folder has simply been idle for an
        /// hour. It is survivable: StageLoadPayload creates the directory again before
        /// every write, and the virtual host is mapped by path, so the mapping still
        /// resolves once the folder is back. The only loss would be a body deleted between
        /// being written and being fetched, by a sweep that runs solely at another
        /// instance's launch. That costs one failed load, and reopening the file fixes it.
        /// </summary>
        private void SweepAbandonedLoadDirs()
        {
            try
            {
                var temp = new DirectoryInfo(Path.GetTempPath());
                foreach (var d in temp.GetDirectories("tzload-*"))
                {
                    if (_privateLoadDir != null &&
                        string.Equals(d.FullName, _privateLoadDir, StringComparison.OrdinalIgnoreCase))
                        continue;
                    if ((DateTime.UtcNow - d.LastWriteTimeUtc).TotalHours < 1) continue;
                    try { d.Delete(true); } catch { }
                }
            }
            catch { }
        }

        /// <summary>Drop anything staged while Privacy Mode was on. Keeps the folder.</summary>
        private void EmptyPrivateLoadDir()
        {
            try
            {
                if (_privateLoadDir == null || !Directory.Exists(_privateLoadDir)) return;
                foreach (string f in Directory.GetFiles(_privateLoadDir))
                {
                    try { File.Delete(f); } catch { }
                }
            }
            catch { }
        }

        /// <summary>
        /// Write a staged payload and return the https://localload/ URL the page fetches.
        /// </summary>
        private string StageLoadPayload(string fileName, string contents)
        {
            string dir = LoadStageDir();
            Directory.CreateDirectory(dir);
            PruneLoadStageDir(maxAgeMinutes: 5);
            File.WriteAllText(Path.Combine(dir, fileName), contents ?? "", new UTF8Encoding(false));
            return "https://" + LoadHostName() + "/" + fileName;
        }

        /// <summary>
        /// Point localload at the current stage directory. Re-mapped when Privacy Mode
        /// moves the root, same reason the book hosts are both mapped up front.
        /// </summary>
        /// <summary>
        /// Map every folder the page will ever fetch a payload from, ONCE, before it
        /// navigates. Both are mapped regardless of the current Privacy Mode, because the
        /// mode can change later and a mapping installed later does not work.
        /// StageLoadPayload picks the matching host when it mints a URL.
        /// </summary>
        private void MapLoadHosts()
        {
            if (_webView == null || _webView.CoreWebView2 == null) return;
            MapOneHost("localload", Path.Combine(CacheDir(), "typozen_load"));
            MapOneHost("localloadp", PrivateLoadDir());
        }

        private void MapOneHost(string host, string dir)
        {
            try
            {
                Directory.CreateDirectory(dir);
                // Allow: the page origin is https://localapp, and it fetch()es this host.
                _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    host, dir, CoreWebView2HostResourceAccessKind.Allow);
            }
            catch (Exception ex)
            {
                // Was a bare catch. Swallowing this is how a missing mapping becomes an
                // unexplained "Failed to fetch" with nothing anywhere to say why.
                LogFault("MapLoadHosts " + host + " dir=" + dir, ex);
            }
        }

        /// <summary>
        /// Older builds staged under _appDir/typozen_load. Sweep leftover bodies at
        /// launch so a crash cannot leave a novel next to the exe.
        /// </summary>
        private void SweepLegacyAppLoadStage()
        {
            // Guarded, not returned on. This method sweeps SEVERAL legacy locations and an early
            // return for one of them silently skips the rest - which is exactly what happened when
            // the book cache was added below and never ran, because most installs have no
            // typozen_load folder left to find.
            try
            {
                string dir = Path.Combine(_appDir, "typozen_load");
                if (Directory.Exists(dir))
                {
                    foreach (string pattern in new[] { "body_*.md", "book_*.json" })
                    {
                        foreach (string f in Directory.GetFiles(dir, pattern))
                        {
                            try { File.Delete(f); } catch { }
                        }
                    }
                }
            }
            catch { }

            // Books used to extract beside the exe too, and that one grows without limit - a few
            // novels is megabytes of unpacked HTML sitting in the install directory forever. It is
            // a pure cache and re-extracts on demand, so removing it costs a user nothing but the
            // next open of a book they had already opened.
            try
            {
                string books = Path.Combine(_appDir, "typozen_books");
                if (Directory.Exists(books))
                {
                    // Clear ReadOnly on the way down. In a synced folder the directory carries it
                    // along with a reparse point (OneDrive marks cloud placeholders that way), and
                    // a plain recursive Delete throws "access denied" ON THE DIRECTORY ITSELF even
                    // after emptying it - which reads as the sweep having done nothing at all.
                    try { new DirectoryInfo(books).Attributes = FileAttributes.Directory; } catch { }
                    foreach (string d in Directory.GetDirectories(books, "*", SearchOption.AllDirectories))
                    {
                        try { new DirectoryInfo(d).Attributes = FileAttributes.Directory; } catch { }
                    }
                    foreach (string f in Directory.GetFiles(books, "*", SearchOption.AllDirectories))
                    {
                        try { File.SetAttributes(f, FileAttributes.Normal); } catch { }
                    }
                    Directory.Delete(books, true);
                }
            }
            catch { }
        }

        /// <summary>
        /// Delete stale staged-load bodies from the current stage directory.
        /// </summary>
        /// <param name="maxAgeMinutes">
        /// Only remove files older than this. Use 5 during a session so a load still
        /// being fetched is never pulled out from under the page; use 0 on shutdown,
        /// when nothing can be in flight.
        /// </param>
        private void PruneLoadStageDir(int maxAgeMinutes)
        {
            try
            {
                string dir = LoadStageDir();
                if (!Directory.Exists(dir)) return;
                DateTime cutoff = DateTime.UtcNow.AddMinutes(-Math.Abs(maxAgeMinutes));
                foreach (string pattern in new[] { "body_*.md", "book_*.json" })
                {
                    foreach (string f in Directory.GetFiles(dir, pattern))
                    {
                        try
                        {
                            if (File.GetLastWriteTimeUtc(f) <= cutoff) File.Delete(f);
                        }
                        catch { }
                    }
                }
            }
            catch { }
        }

        private string PrefsPath() { return Path.Combine(CacheDir(), "settings.json"); }
        private string WindowStatePath() { return Path.Combine(CacheDir(), "window_state.json"); }
        private string TabSessionPath() { return Path.Combine(CacheDir(), "tabs_session.txt"); }
        private string BookPositionsPath() { return Path.Combine(CacheDir(), "book_positions.txt"); }
        private string BookmarksPath() { return Path.Combine(CacheDir(), "bookmarks.txt"); }
        private string TabSessionBodiesDir() { return Path.Combine(CacheDir(), "session_bodies"); }

        public TypoZenWindow(LaunchRequest launch = null, bool waiting = false)
        {
            _waiting = waiting;
            _prefs = new WindowPrefs(ReadIfThere(WindowStatePath()));

            // Before the XAML, not after the window loads. See _envTask.
            _envTask = StartWebView2Environment();
            Program.PerfMark("WebView2 environment requested");

            if (launch == null) launch = new LaunchRequest();
            _initialFileToOpen = launch.FilePath;
            if (launch.HasOpenHints)
            {
                _pendingLaunch = launch;
                _launchHintPasses = 0;
            }
            _appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            if (!waiting) StartLexiconLoad();   // else by Wake: it is most of the memory
            try
            {
                // The checker lives on its own thread (SpellCheck.cs); so does its setup.
                string userWords = Path.Combine(CacheDir(), "user_words.txt");
                WindowsSpell.Post(() => WindowsSpell.ConfigureUserWords(userWords));
            }
            catch { }
            Program.PerfMark("window ctor");
            SweepLegacyAppLoadStage();
            try { PruneLoadStageDir(maxAgeMinutes: 0); } catch { }
            PurgePendingWebStorage(); // must precede WebView2: it locks the store
            Program.PerfMark("storage purged");
            LoadXamlLayout();
            if (waiting) PrepareToWait();
            
            var menuDropAlignmentField = typeof(System.Windows.SystemParameters).GetField("_menuDropAlignment", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static);
            Action setAlignmentValue = () =>
            {
                if (System.Windows.SystemParameters.MenuDropAlignment && menuDropAlignmentField != null)
                {
                    menuDropAlignmentField.SetValue(null, false);
                }
            };
            setAlignmentValue();
            System.Windows.SystemParameters.StaticPropertyChanged += (s, e) =>
            {
                if (e.PropertyName == "MenuDropAlignment")
                    setAlignmentValue();
            };
            Program.PerfMark("XAML loaded");
            this.Loaded += (s, e) =>
            {
                Program.PerfMark("window Loaded");
                InitializeWebViewAsync();
                Task.Run(() =>
                {
                    foreach (var n in NarratorEngine.All) try { n.PruneCache(CacheDir()); } catch { }
                });
            };
            this.Activated += Window_Activated;
            // The open pipe and the disk watchers stop in the main Closed handler (below,
            // in the window setup). A handler here never ran: that one ends the process.
        }

        /// <summary>
        /// Listen for paths from later TypoZen processes (Explorer double-click).
        /// Each path is opened as a tab in this window instead of a new instance.
        /// </summary>
        public void StartSingleInstanceOpenServer()
        {
            if (_openPipeThread != null) return;
            _openPipeCts = new CancellationTokenSource();
            var ct = _openPipeCts.Token;
            _openPipeThread = new Thread(() => OpenPipeServerLoop(ct))
            {
                IsBackground = true,
                Name = "TypoZenOpenPipe"
            };
            _openPipeThread.Start();
        }

        private void StopSingleInstanceOpenServer()
        {
            try
            {
                if (_openPipeCts != null) _openPipeCts.Cancel();
            }
            catch { }
            // Connect once so a blocked WaitForConnection wakes up and exits.
            try
            {
                using (var client = new NamedPipeClientStream(".", Program.OpenPipeName, PipeDirection.Out))
                {
                    client.Connect(200);
                }
            }
            catch { }
        }

        private void OpenPipeServerLoop(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    var pipeSecurity = new System.IO.Pipes.PipeSecurity();
                    pipeSecurity.AddAccessRule(new System.IO.Pipes.PipeAccessRule(
                        System.Security.Principal.WindowsIdentity.GetCurrent().User,
                        System.IO.Pipes.PipeAccessRights.ReadWrite,
                        System.Security.AccessControl.AccessControlType.Allow));

                    using (var server = new NamedPipeServerStream(
                        Program.OpenPipeName,
                        PipeDirection.In,
                        2,
                        PipeTransmissionMode.Byte,
                        PipeOptions.None,
                        0, 0,
                        pipeSecurity))
                    {
                        server.WaitForConnection();
                        if (ct.IsCancellationRequested) break;
                        string line = null;
                        using (var reader = new StreamReader(server, Encoding.UTF8))
                        {
                            try { line = reader.ReadLine(); }
                            catch { line = null; }
                        }
                        if (line == FastStart.UnloadLine)
                        {
                            if (!_waiting) continue;
                            Dispatcher.BeginInvoke(new Action(LeaveWaiting), DispatcherPriority.Send);
                            Thread.Sleep(2000);
                            Program.EndProcess();         // it did not answer; it has nothing to lose
                        }
                        if (_waiting)
                            // Asked to show itself. If it cannot, it ends, and the launch that asked
                            // starts normally (Program.HandOff).
                            Task.Run(() =>
                            {
                                Thread.Sleep(FastStart.WakeTimeoutMs);
                                if (_waiting) Program.EndProcess();
                            });
                        LaunchRequest req = LaunchRequest.FromPipeLine(line);
                        try
                        {
                            Dispatcher.BeginInvoke(new Action(() => HandleExternalOpenRequest(req)),
                                DispatcherPriority.Normal);
                        }
                        catch { }
                    }
                }
                catch (Exception)
                {
                    if (ct.IsCancellationRequested) break;
                    try { Thread.Sleep(150); } catch { }
                }
            }
        }

        private void BringToFrontForHandoff()
        {
            try
            {
                if (WindowState == WindowState.Minimized)
                    WindowState = WindowState.Normal;
                Show();
                Activate();
                
                // Flash topmost so the shell actually raises us over Explorer.
                Topmost = true;
                Topmost = false;
                
                // Aggressively steal foreground if Windows is blocking it
                bool foreground = TryForceForeground();
                
                Focus();
                if (foreground && _webView != null) _webView.Focus();
            }
            catch { }
        }

        /// <summary>
        /// Explorer / second-process / ZenSeek open request. Queues until the editor is
        /// ready so session restore does not wipe a tab opened mid-startup.
        /// </summary>
        private void HandleExternalOpenRequest(LaunchRequest req)
        {
            if (_waiting) { Wake(req); return; }
            try { BringToFrontForHandoff(); } catch { }
            if (req == null) return;
            string path = req.FilePath;
            if (string.IsNullOrEmpty(path)) return;
            if (!File.Exists(path)) return;
            if (!_editorReady)
            {
                for (int i = 0; i < _pendingHandoffPaths.Count; i++)
                {
                    if (_pendingHandoffPaths[i] != null
                        && string.Equals(_pendingHandoffPaths[i].FilePath, path, StringComparison.OrdinalIgnoreCase))
                    {
                        if (req.HasOpenHints) _pendingHandoffPaths[i] = req;
                        return;
                    }
                }
                _pendingHandoffPaths.Add(req);
                return;
            }
            OpenWithLaunchRequest(req);
        }

        private void FlushPendingHandoffPaths()
        {
            if (_pendingHandoffPaths.Count == 0) return;
            var copy = new List<LaunchRequest>(_pendingHandoffPaths);
            _pendingHandoffPaths.Clear();
            for (int i = 0; i < copy.Count; i++)
            {
                try
                {
                    if (copy[i] != null && !string.IsNullOrEmpty(copy[i].FilePath)
                        && File.Exists(copy[i].FilePath))
                        OpenWithLaunchRequest(copy[i]);
                }
                catch { }
            }
        }

        private void OpenWithLaunchRequest(LaunchRequest req)
        {
            if (req == null || string.IsNullOrEmpty(req.FilePath)) return;
            if (req.HasOpenHints)
            {
                _pendingLaunch = req;
                _launchHintPasses = 0;
            }
            LoadFileFromPath(req.FilePath);
            ScheduleApplyPendingLaunch();
        }

        private void ScheduleApplyPendingLaunch()
        {
            if (_pendingLaunch == null || !_pendingLaunch.HasOpenHints) return;
            Dispatcher.BeginInvoke(new Action(() =>
            {
                try { ApplyPendingLaunchHints(); } catch { }
            }), DispatcherPriority.Background);
            var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(700) };
            timer.Tick += (s, e) =>
            {
                timer.Stop();
                try { ApplyPendingLaunchHints(); } catch { }
            };
            timer.Start();
        }

        private void ApplyPendingLaunchHints()
        {
            LaunchRequest req = _pendingLaunch;
            if (req == null || !req.HasOpenHints) return;
            if (_webView == null || _webView.CoreWebView2 == null) return;

            if (req.Reader)
                SendMsg("cmd:view_set:mode:reader");

            if (!string.IsNullOrEmpty(req.Search))
            {
                int mi = req.MatchIndex >= 0 ? req.MatchIndex : 0;
                SendMsg("external_find:" + Uri.EscapeDataString(req.Search)
                    + "|match=" + mi.ToString(System.Globalization.CultureInfo.InvariantCulture));
            }
            else if (req.Line >= 0)
            {
                SendMsg("external_goto_line:"
                    + (req.Line + 1).ToString(System.Globalization.CultureInfo.InvariantCulture));
            }

            _launchHintPasses++;
            if (_launchHintPasses >= 2)
            {
                _pendingLaunch = null;
                _launchHintPasses = 0;
            }
        }

        private void LoadXamlLayout()
        {
            string xamlPath = Path.Combine(_appDir, "TypoZen.xaml");
            if (!File.Exists(xamlPath))
            {
                WinForms.MessageBox.Show("Cannot find TypoZen.xaml in " + _appDir, "Error", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Error);
                Environment.Exit(1);
            }

            try
            {
                using (var stream = new FileStream(xamlPath, FileMode.Open, FileAccess.Read))
                {
                    var window = (Window)XamlReader.Load(stream);
                    Program.PerfMark("   xaml: XamlReader.Load");
                    this.Title = window.Title;
                    this.Width = window.Width;
                    this.Height = window.Height;
                    this.WindowStartupLocation = window.WindowStartupLocation;
                    this.Background = window.Background;
                    this.FontFamily = window.FontFamily;
                    this.Resources = window.Resources;
                    try
                    {
                        string iconPath = Path.Combine(_appDir, "TypoZen.ico");
                        if (File.Exists(iconPath))
                        {
                            this.Icon = new System.Windows.Media.Imaging.BitmapImage(new Uri(iconPath, UriKind.Absolute));
                        }
                    }
                    catch {}
                    Program.PerfMark("   xaml: icon");

                    var scope = NameScope.GetNameScope(window);
                    if (scope != null)
                    {
                        NameScope.SetNameScope(this, scope);
                    }

                    var content = window.Content as UIElement;
                    window.Content = null;
                    this.Content = content;
                    ApplyNotepadTitleChrome();
                    Program.PerfMark("   xaml: title chrome");
                    RestoreWindowState();
                    Program.PerfMark("   xaml: window state restored");
                }
            }
            catch (Exception ex)
            {
                WinForms.MessageBox.Show("Error loading UI XAML: " + ex.Message, "Error", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Error);
                Environment.Exit(1);
            }

            // Bind Status bar
            _lblStatus = (TextBlock)FindElement("lblStatus");
            _lblSaveNote = FindElement("lblSaveNote") as TextBlock;
            _lblChapter = FindElement("lblChapter") as TextBlock;
            _lblFilePath = (TextBlock)FindElement("lblFilePath");
            _lblWordCount = (TextBlock)FindElement("lblWordCount");
            _lblLineCount = (TextBlock)FindElement("lblLineCount");
            _lblCharCount = (TextBlock)FindElement("lblCharCount");
            _lblReadingTime = (TextBlock)FindElement("lblReadingTime");
            _lblProgress = FindElement("lblProgress") as TextBlock;
            _lblEncoding = FindElement("lblEncoding") as TextBlock;
            _lblZoom = (TextBlock)FindElement("lblZoom");
            _statusIndicator = (Border)FindElement("statusIndicator");
            UpdateZoomLabel(); // reflects zoom restored from window_state

            if (_lblFilePath != null)
            {
                _lblFilePath.Cursor = Cursors.Hand;
                _lblFilePath.MouseLeftButtonUp += LblFilePath_MouseLeftButtonUp;
            }

            // Bind Menu & Toolbar buttons
            BindClick("mNew", (s, e) => NewTab());
            BindClick("mOpen", (s, e) => OpenFile());
            BindClick("btnNewTab", (s, e) => NewTab());
            _tabStrip = FindElement("tabStrip") as StackPanel;
            _mRecentMenu = FindElement("mRecentMenu") as MenuItem;
            LoadRecentFiles();
            RebuildRecentFilesMenu();
            Program.PerfMark("   xaml: recent files menu");
            BindClick("mSave", (s, e) => SaveFile());
            BindClick("mSaveAs", (s, e) => SaveFileAs());
            BindClick("mExportHtml", (s, e) => SendMsg("export_html"));
            BindClick("mExportPdf", (s, e) => ExportPdf());
            BindClick("mOpenExternal", (s, e) => OpenInDefaultApp());
            BindClick("mAnnHighlight", (s, e) => SetPdfEditMode("highlight"));
            BindClick("mAnnText", (s, e) => SetPdfEditMode("text"));
            BindClick("mAnnDraw", (s, e) => SetPdfEditMode("draw"));
            BindClick("mAnnPicture", (s, e) => SetPdfEditMode("picture"));
            BindClick("mAnnStop", (s, e) => SetPdfEditMode("none"));
            BindClick("mSavePdfPages", (s, e) => AskPdfExport("pages"));
            BindClick("mSavePdfImages", (s, e) => AskPdfExport("images"));
            BindClick("mCloseTab", (s, e) => CloseActiveTab());
            BindClick("mExit", (s, e) => this.Close());
            // Once the menu has closed, so the window has the keyboard.
            BindClick("mSettings", (s, e) => Dispatcher.BeginInvoke(new Action(ShowSettings), DispatcherPriority.Input));

            BindClick("mUndo", (s, e) => SendHistoryCmd("cmd:undo"));
            BindClick("mRedo", (s, e) => SendHistoryCmd("cmd:redo"));
            BindClick("mCut", (s, e) => CopyOrCutFromPage(true));
            BindClick("mCopy", (s, e) => CopyOrCutFromPage(false));
            BindClick("mPaste", (s, e) => PasteFromClipboard(false));
            BindClick("mPastePlain", (s, e) => PasteFromClipboard(true));
            BindClick("mSelectAll", (s, e) => SendMsg("cmd:select_all"));
            BindClick("mFind", (s, e) =>
            {
                try { if (_webView != null) _webView.Focus(); } catch { }
                SendMsg("cmd:find");
            });
            BindClick("mGoToPage", (s, e) =>
            {
                try { if (_webView != null) _webView.Focus(); } catch { }
                SendMsg("cmd:goto_page");
            });
            BindClick("mMarkToggle", (s, e) => SendMsg("cmd:mark_toggle"));
            BindClick("mMarksPane", (s, e) => SendMsg("cmd:show_marks"));
            BindClick("mReturnJump", (s, e) => SendMsg("cmd:return_jump"));
            ((MenuItem)FindElement("menuEdit")).SubmenuOpened += (s, e) => RefreshReturnItem();
            HookReadAloudMenu();
            ((MenuItem)FindElement("menuFile")).SubmenuOpened += (s, e) => RefreshReadAloudItems();
            ShowReadAloudState(false);

            BindClick("mSidebarOutline", (s, e) => SendMsg("cmd:show_outline"));
            BindClick("mSidebarSearch", (s, e) => SendMsg("cmd:show_search"));
            BindClick("mSidebarMarks", (s, e) => SendMsg("cmd:show_marks"));
            BindClick("mToggleFocus", (s, e) => SendMsg("cmd:toggle_focus"));
            BindClick("mToggleTypewriter", (s, e) => SendMsg("cmd:toggle_typewriter"));
            BindClick("mZoomIn", (s, e) => ZoomBy(+ZoomStep));
            BindClick("mZoomOut", (s, e) => ZoomBy(-ZoomStep));
            BindClick("mZoomReset", (s, e) => ResetZoom());
            BindClick("mLibrary", (s, e) => ToggleLibrary());
            BindClick("mFullscreen", (s, e) => ToggleFullscreen());

            // Chrome visibility, word wrap, status bar, print
            BindClick("mChromeAutoHide", (s, e) => SetChromeAutoHide(!_prefs.ChromeAutoHide));
            BindClick("mResetView", (s, e) => ResetViewSettings());
            BindClick("mFontTheme",  (s, e) => SetFontType(0));
            BindClick("mFontSerif",  (s, e) => SetFontType(1));
            BindClick("mFontSans",   (s, e) => SetFontType(2));
            BindClick("mFontCustom", (s, e) => 
            {
                string seed = _prefs.FontFamily;
                if (string.IsNullOrWhiteSpace(seed))
                {
                    if (_prefs.FontType == 0 && _currentThemeIndex >= 0 && _currentThemeIndex < _themesList.Count)
                        seed = _themesList[_currentThemeIndex].FN;
                    else if (_prefs.FontType == 1) seed = "Georgia, serif";
                    else if (_prefs.FontType == 2) seed = "'Segoe UI', sans-serif";
                }

                string font = ThemeWindow.PickFont(this, seed, FontPresets);
                if (font != null)
                {
                    _prefs.FontFamily = font;
                    SetFontType(3);
                }
                else
                {
                    for (int i = 0; i < FontTypeItems.Length; i++)
                        SetMenuChecked(FontTypeItems[i], i == _prefs.FontType);
                }
            });

            BindClick("mJustify",     (s, e) => ChangeLook(l => l.Justified = !_look.Justified));
            var initialPrefs = LoadHostPrefs();
            _stopAtChapter = initialPrefs.StopAtChapter;
            _fastStart = initialPrefs.FastStart;
            SetMenuChecked("mStopAtChapter", _stopAtChapter);
            _enableOnlineVoices = initialPrefs.EnableOnlineVoices;
            TypoZen_TTS.EnableOnlineVoices = OnlineVoicesUsable;
            BuildVoiceMenus();

            BindClick("mPrivacyMode", (s, e) => SetPrivacyMode(!_prefs.PrivacyMode));
            BindClick("mWordWrap", (s, e) =>
            {
                // Disabled in the menu when wrap has no effect (Pages / Reader / epub).
                if (!IsWordWrapApplicable()) return;
                SetWordWrap(!_look.WordWrap);
            });
            BindClick("mRecentEnabled", (s, e) => SetRecentFilesEnabled(!_prefs.RecentFiles));

            // Status-bar chapter → jump to chapter start in the page.
            try
            {
                if (_lblChapter == null) _lblChapter = FindElement("lblChapter") as TextBlock;
                if (_lblChapter != null)
                {
                    _lblChapter.MouseLeftButtonUp += (s, e) =>
                    {
                        if (_librarySurfaceVisible || _chapterBlockIndex < 0) return;
                        try { if (_webView != null) _webView.Focus(); } catch { }
                        SendMsg("cmd:goto_chapter");
                    };
                }
            }
            catch { }

            // Status-bar Clear search: the same way out of search mode as the page's notice.
            // The keyboard goes back to the page first, as for the chapter label above, so the
            // next key lands in the text; the page then puts the caret back where it was.
            try
            {
                var clearSearch = FindElement("lnkClearSearch") as TextBlock;
                if (clearSearch != null)
                {
                    clearSearch.MouseEnter += (s, e) => clearSearch.TextDecorations = TextDecorations.Underline;
                    clearSearch.MouseLeave += (s, e) => clearSearch.TextDecorations = null;
                    clearSearch.MouseLeftButtonUp += (s, e) =>
                    {
                        try { var view = ActiveSurfaceView(); if (view != null) view.Focus(); } catch { }
                        SendMsg("cmd:clear_search");
                    };
                }
                var statusMiddle = FindElement("statusMiddle") as FrameworkElement;
                if (statusMiddle != null) statusMiddle.SizeChanged += (s, e) => FitSearchModeLine();
            }
            catch { }

            // The theme name in the status bar chooses the theme, as the language or
            // encoding does in VS Code's status bar (Ed, 2026-12-03).
            try
            {
                var themeChip = FindElement("btnThemeChip") as Button;
                if (themeChip != null) themeChip.Click += (s, e) => OpenThemeChipMenu(themeChip);
                var voiceChip = FindElement("btnVoiceChip") as Button;
                if (voiceChip != null) voiceChip.Click += (s, e) => ShowReadAloudMenu(voiceChip);
                var zoomChip = FindElement("btnZoomChip") as Button;
                if (zoomChip != null) zoomChip.Click += (s, e) => ShowZoomMenu(zoomChip);
            }
            catch { }

            // Mode is in words where the window has room and in icons where it has not, so a
            // window snapped to half the screen still shows the whole command row.
            try
            {
                var bar = FindElement("topToolbar") as FrameworkElement;
                var menuRow = FindElement("menuRow") as FrameworkElement;
                if (bar != null) bar.SizeChanged += (s, e) => FitCommandRow();
                if (menuRow != null) menuRow.SizeChanged += (s, e) => FitCommandRow();
                HookStatusFit();
            }
            catch { }

            BindClick("mHelpSyntax", (s, e) => ShowHelpPanel("cmd:help_syntax"));
            BindClick("mHelpNarration", (s, e) => ShowNarrationHelp());
            BindClick("mHelpGuide", (s, e) => OpenUserGuide());
            BindClick("mToggleDebug", (s, e) => SendMsg("cmd:toggle_debug_hud"));
            // The Debug HUD is for diagnosing, so the menu offers it only in a --debug run
            // (Ed, 2026-12-02). Ctrl+Shift+D still works in any run.
            if (!Program.DebugLogEnabled)
            {
                var dbgItem = FindElement("mToggleDebug") as UIElement;
                if (dbgItem != null) dbgItem.Visibility = Visibility.Collapsed;
            }
            // About is an in-page themed panel (same shell as F1 help), not a system MessageBox.
            BindClick("mAbout", (s, e) => ShowHelpPanel("cmd:help_about"));

            // Formatting: the Format menu lists every command, right-click shows the same
            // ones where the text is (Ed, 2026-11-21). One definition, AddFormatItems.
            var fmtMenu = FindElement("menuFormat") as MenuItem;
            if (fmtMenu != null)
            {
                _formatMenuItems = AddFormatItems(fmtMenu.Items);
                fmtMenu.SubmenuOpened += (s, e) => { if (e.OriginalSource == fmtMenu) RefreshFormatMenuTicks(); };
            }
            // The access-key underlines Alt turns on (ShowMenuKeyCues) go when a menu closes
            // with Alt no longer held, and when the window loses the keyboard.
            var topMenuForCues = FindElement("topMenu") as Menu;
            if (topMenuForCues != null)
                foreach (object o in topMenuForCues.Items)
                {
                    var top = o as MenuItem;
                    if (top == null) continue;
                    top.SubmenuClosed += (s, e) =>
                    {
                        if ((WinForms.Control.ModifierKeys & WinForms.Keys.Alt) != WinForms.Keys.Alt)
                            Dispatcher.BeginInvoke(new Action(() => ShowMenuKeyCues(false)));
                    };
                }
            Deactivated += (s, e) => ShowMenuKeyCues(false);

            BindClick("btnToggleSidebar", (s, e) => SendMsg("cmd:toggle_sidebar"));

            // Phase 3A segmented controls. Every segment just reports the click; the page's
            // resolver decides the resulting state and sends it back via view_state:, which
            // RenderViewSelectors paints. No selection state is tracked here, so the shell
            // and the page cannot disagree about which segment is on.
            BindSegment("btnModeSource", "mode", "source");
            BindSegment("btnModePreview", "mode", "preview");
            BindSegment("btnModeReader", "mode", "reader");
            // Column and Scroll are segments, same as Mode. A click asks for that value.
            // The page's resolver still decides, and tab.Columns is still written only here
            // (and by session restore).
            _btnColumnToggle = FindElement("grpColumns") as UIElement;
            BindColumnSegment("btnColumn1", 1);
            BindColumnSegment("btnColumn2", 2);
            _btnScrollToggle = FindElement("grpScroll") as UIElement;
            BindScrollSegment("btnScrollScroll", "scroll");
            BindScrollSegment("btnScrollPages", "pagination");

            _grpMode = FindElement("grpMode") as Border;
            RenderViewSelectors("preview", 1, "scroll", false, false);

            // View > Mode and Layout: the toolbar segments as menu items.
            // Each presses its button, so every rule the segment keeps (a PDF's one mode, a
            // book's locks, HTML's Source) holds here without a second copy.
            foreach (var pair in ViewLayoutMenuItems)
            {
                string seg = pair.Value;
                BindClick(pair.Key, (s, e) =>
                {
                    Button b;
                    if (_segments.TryGetValue(seg, out b) && b != null && b.IsEnabled && !_librarySurfaceVisible)
                        b.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent));
                    RefreshViewLayoutMenu();
                });
            }
            HookViewMenu();
            var viewMenu = FindElement("menuView") as MenuItem;
            if (viewMenu != null)
                viewMenu.SubmenuOpened += (s, e) => RefreshViewLayoutMenu();

            // Keyboard accelerators (WPF chrome). WebView-focused chords use
            // ComponentDispatcher filter — see InstallEditorKeyFilter.
            ApplyRestoredViewSettings(false);   // menus exist now; page settings wait for ready

            this.KeyDown += TypoZenWindow_KeyDown;
            InstallEditorKeyFilter();
            HookChromeMenuFocusReturn();
            this.Closing += TypoZenWindow_Closing;
            this.Closed += (s, e) =>
            {
                Program.PerfMark("close: Closed handler");
                // First: stop taking files from later launches. This window will never open
                // them -- a file double-clicked just after closing was accepted here and
                // dropped. With the pipe gone, the new launch waits for this process to exit
                // and opens it itself (Program.Main).
                StopSingleInstanceOpenServer();
                DisposeDiskWatchers();
                UninstallEditorKeyFilter();
                try { EndRecoveryOnExit(); } catch { }
                SaveWindowState();
                PruneLoadStageDir(maxAgeMinutes: 0);   // nothing is in flight once we are closing
                Program.PerfMark("close: state saved, stage pruned");
                // The narrator holds several gigabytes of VRAM while it is up. It was started
                // for this window's reading and must not outlive it.
                foreach (var n in NarratorEngine.All) try { n.Stop(); } catch { }
                // The last passage read aloud is an audio file in %TEMP%; it goes with us.
                try { TypoZen_TTS.DeleteAudioFiles(); } catch { }
                Program.PerfMark("close: narrators stopped");
                try
                {
                    if (_webView != null)
                    {
                        _webView.Dispose();
                        _webView = null;
                    }
                }
                catch {}
                Program.PerfMark("close: WebView disposed");
                // After the WebView is gone, never before: Chromium holds handles on the
                // images it has fetched, so deleting the extraction while it is alive fails
                // silently and leaves exactly what privacy mode is there to remove. This is
                // the trigger — an ordinary exit clears the session's extracted books, and
                // the sweep inside catches anything a previous crash left behind.
                try { EpubReader.DisposePrivateSession(); } catch { }
                // The per-process private staging folder goes with it. It is kept alive
                // for the whole session because its virtual host cannot be re-mapped
                // once the page has navigated; exit is the only safe time to remove it.
                try { if (_privateLoadDir != null && Directory.Exists(_privateLoadDir))
                          Directory.Delete(_privateLoadDir, true); } catch { }
                Program.PerfMark("close: private folders removed; exiting");
                if (_fastStart && FastStart.Available() && !FastStart.SessionEnding) FastStart.StartWaitingCopy();
                Application.Current.Shutdown();
                // EndProcess, not Environment.Exit: everything above is written, and the
                // runtime's own shutdown after this point took 2.6 s while the window was
                // already gone -- holding the single-instance mutex, so a file opened in that
                // time was dropped or took 5-6 s. Measured 2026-10-13: exit 2,650 ms -> 80 ms;
                // localStorage and the tab session still survive a relaunch.
                Program.EndProcess();
            };

            try
            {
                var documents = LoadHostPrefs().For(DocType.Documents);
                ShowThemes(ReadThemes(), documents.ThemeIndex, documents.ThemeName);
            }
            catch (Exception ex) { LogFault("themes", ex); }
            Program.PerfMark("   xaml: themes populated");
        }

        /// <summary>
        /// Notepad-style layout: document tabs live in the window caption (title bar).
        ///
        /// Drag rule: empty caption areas must NOT have IsHitTestVisibleInChrome — then
        /// WindowChrome treats the mouse as non-client and the window moves. Only tabs,
        /// +, and custom min/max/close set the flag. Marking the whole tabBar (as before)
        /// made the entire top strip client-area and killed drag + system buttons.
        ///
        /// Caption buttons are custom: UseAeroCaptionButtons + GlassFrameThickness 0
        /// often draws no ─□× at all on modern Windows.
        /// </summary>
        private void ApplyNotepadTitleChrome()
        {
            try
            {
                const double captionH = 36;
                // contentRoot Margin (XAML = 6) leaves a WPF strip outside the WebView HWND.
                // Without it, WinFormsHost covers the client and WindowChrome never sees
                // left/right/bottom edge hits — only status-bar/corners worked.
                const double resizeInset = 6;
                var chrome = new WindowChrome
                {
                    CaptionHeight = captionH,
                    ResizeBorderThickness = new Thickness(resizeInset + 2),
                    GlassFrameThickness = new Thickness(1),
                    CornerRadius = new CornerRadius(0),
                    UseAeroCaptionButtons = false
                };
                WindowChrome.SetWindowChrome(this, chrome);
                try { this.ResizeMode = ResizeMode.CanResize; } catch { }

                var tabBand = FindElement("tabBar") as FrameworkElement;
                if (tabBand != null)
                {
                    tabBand.Height = captionH;
                    // Do NOT set IsHitTestVisibleInChrome on the band: empty space must drag.
                    // Double-click caption area still maximizes via chrome.
                    tabBand.MouseLeftButtonDown -= TitleBar_MouseLeftButtonDown;
                    tabBand.MouseLeftButtonDown += TitleBar_MouseLeftButtonDown;
                }

                // Scroller/strip: leave default (false). Individual tab chips opt in when built.
                WireCaptionButton("btnWinMin", CaptionMin_Click);
                WireCaptionButton("btnWinMax", CaptionMax_Click);
                WireCaptionButton("btnWinClose", CaptionClose_Click);
                WireTabScrollButtons();
                UpdateMaximizeCaptionGlyph();
                UpdateContentResizeInset();
                this.StateChanged -= TypoZenWindow_StateChangedForCaption;
                this.StateChanged += TypoZenWindow_StateChangedForCaption;
                this.StateChanged -= TypoZenWindow_StateChangedForResizeInset;
                this.StateChanged += TypoZenWindow_StateChangedForResizeInset;
                this.SizeChanged -= TypoZenWindow_SizeChangedForTabs;
                this.SizeChanged += TypoZenWindow_SizeChangedForTabs;
            }
            catch { }
        }

        private void TypoZenWindow_StateChangedForResizeInset(object sender, EventArgs e)
        {
            UpdateContentResizeInset();
        }

        /// <summary>
        /// Keep a thin WPF margin around content so edges resize. When maximized, still
        /// leave a couple of pixels — Margin 0 put the WebView scrollbar under the
        /// monitor edge (Windows snap/hit-test zone), so it disappeared off-screen.
        /// </summary>
        private void UpdateContentResizeInset()
        {
            try
            {
                var root = FindElement("contentRoot") as FrameworkElement;
                if (root == null) return;
                if (this.WindowState == WindowState.Maximized)
                {
                    // Work-area edge still steals ~1–2px; keep scrollbar fully on-screen.
                    double m = 2;
                    try
                    {
                        var t = SystemParameters.WindowResizeBorderThickness;
                        m = Math.Max(2, Math.Max(t.Left, t.Right));
                        if (m > 8) m = 8; // don't leave a fat frame when maximized
                    }
                    catch { m = 2; }
                    root.Margin = new Thickness(m);
                }
                else
                    root.Margin = new Thickness(6);
            }
            catch { }
        }

        private void WireTabScrollButtons()
        {
            var libPin = FindElement("btnLibraryPin") as Border;
            if (libPin != null)
            {
                try { WindowChrome.SetIsHitTestVisibleInChrome(libPin, true); } catch { }
                libPin.MouseLeftButtonDown -= LibraryPin_MouseDown;
                libPin.MouseLeftButtonDown += LibraryPin_MouseDown;
                libPin.MouseLeftButtonUp -= LibraryPin_MouseUp;
                libPin.MouseLeftButtonUp += LibraryPin_MouseUp;
                libPin.MouseEnter -= LibraryPin_MouseEnter;
                libPin.MouseEnter += LibraryPin_MouseEnter;
                libPin.MouseLeave -= LibraryPin_MouseLeave;
                libPin.MouseLeave += LibraryPin_MouseLeave;
            }
            var left = FindElement("btnTabScrollLeft") as Button;
            var right = FindElement("btnTabScrollRight") as Button;
            var scroller = FindElement("tabScroller") as ScrollViewer;
            if (left != null)
            {
                try { WindowChrome.SetIsHitTestVisibleInChrome(left, true); } catch { }
                left.Click -= TabScrollLeft_Click;
                left.Click += TabScrollLeft_Click;
            }
            if (right != null)
            {
                try { WindowChrome.SetIsHitTestVisibleInChrome(right, true); } catch { }
                right.Click -= TabScrollRight_Click;
                right.Click += TabScrollRight_Click;
            }
            if (scroller != null)
            {
                scroller.PreviewMouseWheel -= TabScroller_PreviewMouseWheel;
                scroller.PreviewMouseWheel += TabScroller_PreviewMouseWheel;
                scroller.ScrollChanged -= TabScroller_ScrollChanged;
                scroller.ScrollChanged += TabScroller_ScrollChanged;
            }
        }

        private void LibraryPin_MouseDown(object sender, MouseButtonEventArgs e)
        {
            e.Handled = true;
        }

        private void LibraryPin_MouseUp(object sender, MouseButtonEventArgs e)
        {
            e.Handled = true;
            ToggleLibrary();
        }

        private void LibraryPin_MouseEnter(object sender, MouseEventArgs e)
        {
            if (_librarySurfaceVisible) return;
            var pin = sender as Border;
            if (pin != null && _tabHoverBg != null) pin.Background = _tabHoverBg;
        }

        private void LibraryPin_MouseLeave(object sender, MouseEventArgs e)
        {
            if (_librarySurfaceVisible) return;
            var pin = sender as Border;
            if (pin != null) pin.Background = Brushes.Transparent;
        }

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
                    pin.Margin = new Thickness(0, 5, 0, 0);
                    pin.CornerRadius = new CornerRadius(7, 7, 0, 0);
                    pin.Background = _tabActiveBg ?? Brushes.Transparent;
                    pin.BorderBrush = _tabActiveBorder ?? Brushes.Transparent;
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
                if (_modeSourceBorder != null) accent.Background = _modeSourceBorder;
            }
            var ico = FindElement("libraryPinIcon") as TextBlock;
            if (ico != null)
            {
                ico.Foreground = active ? (_tabText ?? Brushes.White) : (_tabTextMuted ?? Brushes.Gray);
                ico.Opacity = active ? 0.95 : 0.72;
                ico.Margin = active ? new Thickness(0, 0, 0, 2) : new Thickness(0);
            }
            var div = FindElement("libraryPinDiv") as Border;
            if (div != null)
            {
                bool firstTabActive = !active && _activeTabIndex == 0;
                div.Visibility = (active || firstTabActive) ? Visibility.Hidden : Visibility.Visible;
                if (_tabTextMuted != null) div.Background = _tabTextMuted;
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
                double w = ComputeTabTitleMaxWidth();
                if (Math.Abs(w - _tabTitleWidthBuilt) > 4) RebuildTabStrip();
            }
            catch { }
            try { UpdateTabScrollButtons(); } catch { }
        }
        private double _tabTitleWidthBuilt = -1;

        /// <summary>
        /// Show ‹ › only when tabs overflow; keep the title bar free of a fat H-scrollbar.
        /// </summary>
        private void UpdateTabScrollButtons()
        {
            var scroller = FindElement("tabScroller") as ScrollViewer;
            var left = FindElement("btnTabScrollLeft") as UIElement;
            var right = FindElement("btnTabScrollRight") as UIElement;
            if (scroller == null) return;
            bool overflow = scroller.ExtentWidth > scroller.ViewportWidth + 1;
            
            bool canScrollLeft = overflow && scroller.HorizontalOffset > 1;
            bool canScrollRight = overflow && scroller.HorizontalOffset < scroller.ScrollableWidth - 1;

            if (left != null)
                left.Visibility = _chromeHidden ? Visibility.Collapsed : (overflow ? (canScrollLeft ? Visibility.Visible : Visibility.Hidden) : Visibility.Collapsed);
            if (right != null)
                right.Visibility = _chromeHidden ? Visibility.Collapsed : (overflow ? (canScrollRight ? Visibility.Visible : Visibility.Hidden) : Visibility.Collapsed);

            var leftBtn = left as Button;
            if (leftBtn != null)
                leftBtn.IsEnabled = canScrollLeft;
            var rightBtn = right as Button;
            if (rightBtn != null)
                rightBtn.IsEnabled = canScrollRight;
        }

        /// <summary>How wide each tab title may be: the strip shared out, or by tab count before it is measured.</summary>
        private double ComputeTabTitleMaxWidth()
        {
            int n = Math.Max(1, _tabs.Count);
            // The room the strip really has, shared out: a fixed 90px each for twelve tabs cut
            // every title short while half the strip stood empty (Ed, 2026-10-01). Per chip,
            // besides its title: padding, the type symbol and the divider (~37px); the active
            // chip also keeps its close button (~62px in all), and the strip ends in +.
            var scroller = FindElement("tabScroller") as FrameworkElement;
            double avail = scroller != null ? scroller.ActualWidth : 0;
            foreach (string b in new[] { "btnTabScrollLeft", "btnTabScrollRight" })
            {
                var el = FindElement(b) as FrameworkElement;
                if (el != null && el.Visibility == Visibility.Visible) avail += el.ActualWidth;
            }
            if (avail > 200)
            {
                double share = (avail - 30 - 62 - (n - 1) * 37) / n;   // 30: the + button
                return Math.Max(56, Math.Min(240, Math.Floor(share)));
            }
            // Fit more tabs before overflow; still readable.
            if (n <= 5) return 160;
            if (n <= 8) return 120;
            if (n <= 12) return 90;
            if (n <= 16) return 72;
            return 56;
        }

        // The active tab, tab count and title width the strip was last scrolled for. The strip is
        // also rebuilt when a save changes the dirty mark, and scrolling then would pull it back
        // from under someone looking through their other tabs.
        private object _tabShown;
        private int _tabShownCount;
        private double _tabShownWidth;

        private void ScrollActiveTabIntoView()
        {
            try
            {
                var scroller = FindElement("tabScroller") as ScrollViewer;
                if (scroller == null || _chromeHidden) return;
                if (ActiveTab() == null || _activeTabIndex >= _tabChips.Count) return;
                object tab = ActiveTab();
                if (tab == _tabShown && _tabs.Count == _tabShownCount && _tabTitleWidthBuilt == _tabShownWidth) return;
                // ‹ › may have just appeared and taken some of the strip's room.
                scroller.UpdateLayout();
                FrameworkElement chip = _tabChips[_activeTabIndex];
                double left = chip.TransformToAncestor(scroller).Transform(new Point(0, 0)).X;
                double right = left + chip.ActualWidth;
                // After the last tab comes +, which should stay in reach too.
                double after = _activeTabIndex == _tabs.Count - 1 ? 34 : 8;
                if (left < 0)
                    scroller.ScrollToHorizontalOffset(scroller.HorizontalOffset + left - 8);
                else if (right + after > scroller.ViewportWidth)
                    scroller.ScrollToHorizontalOffset(scroller.HorizontalOffset + (right - scroller.ViewportWidth) + after);
                _tabShown = tab;
                _tabShownCount = _tabs.Count;
                _tabShownWidth = _tabTitleWidthBuilt;
                UpdateTabScrollButtons();
            }
            catch { }
        }

        private void CaptionMin_Click(object sender, RoutedEventArgs e)
        {
            this.WindowState = WindowState.Minimized;
        }

        private void CaptionMax_Click(object sender, RoutedEventArgs e)
        {
            ToggleMaximizeRestore();
        }

        private void CaptionClose_Click(object sender, RoutedEventArgs e)
        {
            this.Close();
        }

        private void WireCaptionButton(string name, RoutedEventHandler onClick)
        {
            var btn = FindElement(name) as Button;
            if (btn == null) return;
            try { WindowChrome.SetIsHitTestVisibleInChrome(btn, true); } catch { }
            // Avoid double-subscribe if chrome is reapplied (e.g. leave fullscreen).
            btn.Click -= onClick;
            btn.Click += onClick;
        }

        private void TypoZenWindow_StateChangedForCaption(object sender, EventArgs e)
        {
            UpdateMaximizeCaptionGlyph();
        }

        private void UpdateMaximizeCaptionGlyph()
        {
            var btn = FindElement("btnWinMax") as Button;
            if (btn == null) return;
            // MDL2: E922 Maximize, E923 Restore
            if (this.WindowState == WindowState.Maximized)
            {
                btn.Content = "\uE923";
                btn.ToolTip = "Restore";
            }
            else
            {
                btn.Content = "\uE922";
                btn.ToolTip = "Maximize";
            }
        }

        private void ToggleMaximizeRestore()
        {
            this.WindowState = this.WindowState == WindowState.Maximized
                ? WindowState.Normal
                : WindowState.Maximized;
        }

        /// <summary>
        /// Drag when the press is on empty title-bar chrome (not a tab/button).
        /// WindowChrome usually handles this alone; this is a reliable fallback if the
        /// press lands on the band background while still in the caption height.
        /// </summary>
        private void TitleBar_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
        {
            if (e.ChangedButton != MouseButton.Left) return;
            // Tabs/buttons already handle their own clicks; don't steal those.
            if (e.OriginalSource is Button) return;
            var fe = e.OriginalSource as FrameworkElement;
            if (fe != null)
            {
                // Inside a tab chip (Border with a close button child) — leave it alone.
                DependencyObject d = fe;
                while (d != null && d != sender)
                {
                    if (d is Button) return;
                    // Tab chips set Cursor=Hand and live under tabStrip; btnLibraryPin is pinned beside it.
                    var p = d as FrameworkElement;
                    if (p != null && (p.Parent == _tabStrip || p.Name == "btnLibraryPin")) return;
                    d = System.Windows.Media.VisualTreeHelper.GetParent(d);
                }
            }
            try
            {
                if (e.ClickCount == 2)
                {
                    ToggleMaximizeRestore();
                    e.Handled = true;
                    return;
                }
                this.DragMove();
            }
            catch { }
        }

        private object FindElement(string name)
        {
            var obj = this.FindName(name);
            if (obj != null) return obj;

            var contentDo = this.Content as DependencyObject;
            if (contentDo != null)
            {
                obj = LogicalTreeHelper.FindLogicalNode(contentDo, name);
                if (obj != null) return obj;
            }
            return null;
        }

        /// <summary>
        /// Help > User Guide: the README that ships beside the exe, opened in a tab. A copy in the data
        /// folder is what opens, so an edit or a save can never touch the installed file (read-only
        /// anyway in the Store package). The copy is brought up to date whenever it differs from the
        /// shipped one -- also while its tab is open: a guide tab restored with the session kept the
        /// copy made before an update, and showed the old guide (Ed, 2026-10-10). An open tab with no
        /// edits then reloads silently, one with edits asks, as any file changed on disk does. A fresh
        /// open starts at the top. File > Open keeps starting where it did before.
        /// </summary>
        private void OpenUserGuide()
        {
            try
            {
                string src = Path.Combine(_appDir, "README.md");
                if (!File.Exists(src))
                {
                    ThemedPrompt.Show(this, "The user guide is not part of this installation.", "TypoZen",
                        MessageBoxButton.OK, MessageBoxImage.Information);
                    return;
                }
                string dir = Path.Combine(CacheDir(), "help");
                string guide = Path.Combine(dir, "README.md");
                DocTab openTab = null;
                foreach (var t in _tabs)
                    if (t.FilePath != null && string.Equals(t.FilePath, guide, StringComparison.OrdinalIgnoreCase)) openTab = t;
                bool current = File.Exists(guide) && File.ReadAllText(guide) == File.ReadAllText(src);
                if (!current)
                {
                    Directory.CreateDirectory(dir);
                    File.Copy(src, guide, true);
                    if (openTab != null) CheckEngineTabDisk(openTab, true);
                }
                if (openTab == null)
                {
                    // A fresh open starts at the top, not where the last one was left: reading
                    // positions are kept per path, and the guide's path never changes.
                    LoadBookPositions();
                    if (_bookPositions.Remove(Path.GetFullPath(guide))) SaveBookPositions(null);
                }
                string lastDir = _lastOpenDirectory;
                LoadFileFromPath(guide);
                _lastOpenDirectory = lastDir;
                if (lastDir != null && !SuppressDocumentTraces()) ChangePrefs(p => p.LastOpenDirectory = lastDir);
            }
            catch (Exception ex) { LogFault("user guide", ex); }
        }

        private static bool IsDocxPath(string path)
        {
            return !string.IsNullOrEmpty(path) && path.EndsWith(".docx", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsBookPath(string path)
        {
            return !string.IsNullOrEmpty(path)
                && (path.EndsWith(".epub", StringComparison.OrdinalIgnoreCase)
                    || path.EndsWith(".docx", StringComparison.OrdinalIgnoreCase));
        }

        private void BindClick(string name, RoutedEventHandler handler)
        {
            var elem = FindElement(name);
            var mi = elem as MenuItem;
            if (mi != null)
            {
                mi.Click += handler;
                return;
            }
            var btn = elem as Button;
            if (btn != null)
            {
                btn.Click += handler;
            }
        }

        // When WebView2 has focus, WPF Window.KeyDown often never fires, and with
        // AreBrowserAcceleratorKeysEnabled=false older WebView2 builds also swallow
        // Ctrl+Z before page JS. ThreadPreprocessMessage sees WM_KEYDOWN for the
        // focused child HWND so undo/format chords always reach HistoryManager.
        // Zoom is not handled here; see OnThreadPreprocessMessage.
        private bool _editorKeyFilterInstalled;
        private const int WM_KEYDOWN = 0x0100;
        private const int WM_SYSKEYDOWN = 0x0104;
        private const int VK_MENU = 0x12, VK_LMENU = 0xA4, VK_RMENU = 0xA5;
        private const int WM_KEYUP = 0x0101, WM_SYSKEYUP = 0x0105;

        private void InstallEditorKeyFilter()
        {
            if (_editorKeyFilterInstalled) return;
            try
            {
                ComponentDispatcher.ThreadPreprocessMessage += OnThreadPreprocessMessage;
                _editorKeyFilterInstalled = true;
            }
            catch { }
        }

        private void UninstallEditorKeyFilter()
        {
            if (!_editorKeyFilterInstalled) return;
            try { ComponentDispatcher.ThreadPreprocessMessage -= OnThreadPreprocessMessage; } catch { }
            _editorKeyFilterInstalled = false;
        }

        private static System.Reflection.MethodInfo _enableKeyboardCues;

        /// <summary>
        /// Close a menu and every menu it sits in. A choice made in a submenu -- a theme in
        /// View > Theme -- must not leave View standing open behind it.
        /// </summary>
        private static void CloseMenuTree(MenuItem mi)
        {
            if (mi == null) return;
            MenuItem top = mi;
            for (var p = top.Parent as MenuItem; p != null; p = top.Parent as MenuItem) top = p;
            try { top.IsSubmenuOpen = false; } catch { }
        }

        /// <summary>
        /// Underline the menus' access keys (File, Edit, Format...) while Alt is held.
        ///
        /// WPF shows them itself only when its own window has the keyboard; here the editor's
        /// WebView nearly always does, so Alt never reached WPF and the underlines appeared
        /// only once a menu was already open. KeyboardNavigation.EnableKeyboardCues is what
        /// WPF calls on Alt; it is internal, hence reflection. Turning off is skipped while a
        /// menu is open, which keeps its underlines while it is being used.
        /// </summary>
        private void ShowMenuKeyCues(bool on)
        {
            try
            {
                if (!on)
                {
                    var top = FindElement("topMenu") as Menu;
                    if (top != null)
                        foreach (object o in top.Items)
                        {
                            var mi = o as MenuItem;
                            if (mi != null && mi.IsSubmenuOpen) return;
                        }
                }
                if (_enableKeyboardCues == null)
                    _enableKeyboardCues = typeof(KeyboardNavigation).GetMethod("EnableKeyboardCues",
                        System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static);
                if (_enableKeyboardCues == null) return;
                _enableKeyboardCues.Invoke(null, new object[] { this, on });
            }
            catch (Exception ex) { LogFault("menu key cues", ex); }
        }

        private void OnThreadPreprocessMessage(ref MSG msg, ref bool handled)
        {
            if (handled) return;
            if (!IsActive) return;

            // Zoom keys/wheel are handled in page JS → zoom:in/out/reset (WebView focus)
            // plus WPF KeyDown / View menu (chrome focus). Do not also handle here or
            // every step would fire twice.

            // Alt released: the menus' access-key underlines go again (ShowMenuKeyCues).
            if (msg.message == WM_KEYUP || msg.message == WM_SYSKEYUP)
            {
                int ku = msg.wParam.ToInt32() & 0xFFFF;
                if (ku == VK_MENU || ku == VK_LMENU || ku == VK_RMENU) ShowMenuKeyCues(false);
                return;
            }

            if (msg.message != WM_KEYDOWN && msg.message != WM_SYSKEYDOWN) return;

            // Alt arrives as WM_SYSKEYDOWN while WebView has focus. Reveal auto-hidden
            // chrome; Alt+letter opens File/Edit/Format/View/Help (and Alt+S search).
            if (msg.message == WM_SYSKEYDOWN)
            {
                int k = msg.wParam.ToInt32() & 0xFFFF;
                bool bareAlt = (k == VK_MENU || k == VK_LMENU || k == VK_RMENU);
                if (bareAlt)
                {
                    _suppressNextAltMenu = false;
                    if (_chromeHidden)
                    {
                        SetChromeHidden(false);
                        _chromeHideAfter = DateTime.UtcNow.AddMilliseconds(ChromeHideDelayMs);
                    }
                    // Holding Alt underlines each menu's access key, as Windows does: the
                    // keys were only discoverable by already knowing one (Ed, 2026-11-21).
                    // Not with Ctrl: Ctrl+Alt is AltGr, typing an accented letter.
                    if ((WinForms.Control.ModifierKeys & WinForms.Keys.Control) != WinForms.Keys.Control)
                        ShowMenuKeyCues(true);
                }
                if ((WinForms.Control.ModifierKeys & WinForms.Keys.Alt) == WinForms.Keys.Alt
                    && (WinForms.Control.ModifierKeys & WinForms.Keys.Control) != WinForms.Keys.Control)
                {
                    if (k >= 0x41 && k <= 0x5A)
                    {
                        char letter = (char)('a' + (k - 0x41));
                        if (letter == 'f' || letter == 'e' || letter == 'o' || letter == 'v' || letter == 'h')
                        {
                            handled = true;
                            char L = letter;
                            Dispatcher.BeginInvoke(new Action(() => OpenMenuByAccessKey(L)), DispatcherPriority.Send);
                        }
                        else if (letter == 's')
                        {
                            handled = true;
                            _suppressNextAltMenu = true;
                            Dispatcher.BeginInvoke(new Action(() => SendMsg("cmd:toggle_search_sidebar")),
                                DispatcherPriority.Send);
                        }
                    }
                    else if (k == 0xDC || k == 0xE2)
                    {
                        handled = true;
                        _suppressNextAltMenu = true;
                        Dispatcher.BeginInvoke(new Action(() => SendMsg("cmd:toggle_sidebar")), DispatcherPriority.Send);
                    }
                }
            }

            // Function keys the empty-tab hint and Help menu advertise. Window.KeyDown
            // never runs while the editor WebView has focus, and AreBrowserAcceleratorKeysEnabled
            // = false can swallow F1 (Chromium Help) before page JS. Same filter as Ctrl+Z.
            if ((WinForms.Control.ModifierKeys & (WinForms.Keys.Control | WinForms.Keys.Alt)) == 0)
            {
                int vkFn = msg.wParam.ToInt32() & 0xFFFF;
                if (vkFn == 0x70) // VK_F1
                {
                    handled = true;
                    // ShowHelpPanel, not SendMsg. SendMsg drops every cmd: while a
                    // native tab is showing, so F1 was swallowed and Help never opened.
                    // The Help menu already uses ShowHelpPanel.
                    Dispatcher.BeginInvoke(new Action(() => ShowHelpPanel("cmd:help_syntax")),
                        DispatcherPriority.Send);
                    return;
                }
            }

            // Ctrl held? (GetKeyState high bit)
            bool ctrl = (WinForms.Control.ModifierKeys & WinForms.Keys.Control) == WinForms.Keys.Control;
            if (!ctrl) return;
            bool shift = (WinForms.Control.ModifierKeys & WinForms.Keys.Shift) == WinForms.Keys.Shift;

            int vk = msg.wParam.ToInt32() & 0xFFFF;
            string cmd = null;

            if (vk == 0x5A) cmd = shift ? "cmd:redo" : "cmd:undo";          // Z
            else if (vk == 0x59) cmd = "cmd:redo";                           // Y
            else if (vk == 0x42) cmd = "fmt:bold";                           // B
            else if (vk == 0x49) cmd = "fmt:italic";                         // I
            else if (vk == 0x4B) cmd = "fmt:link";                           // K
            else if (vk == 0x54) cmd = "fmt:table";                          // T
            else if (vk == 0x58 && shift) cmd = "fmt:strike";                // Ctrl+Shift+X
            // Ctrl+1..6: headings. Not with Alt: Ctrl+Alt is AltGr on many layouts, and
            // AltGr+4 types the euro sign on a UK keyboard.
            else if (vk >= 0x31 && vk <= 0x36 && !shift
                     && (WinForms.Control.ModifierKeys & WinForms.Keys.Alt) != WinForms.Keys.Alt)
                cmd = "fmt:h" + (vk - 0x30);
            // Ctrl+W / Ctrl+Tab: page JS posts tab:close|next|prev when the editor has
            // focus (05-model.js). Do not also handle Ctrl+Tab here — double-fire made
            // tab targets jump. Chrome-focused Ctrl+Tab is handled in Window.KeyDown.
            else if (vk == 0x46 && !shift) cmd = "cmd:find";                 // F
            else if (vk == 0x48) cmd = "cmd:find_replace";                   // H
            else return;

            // Native surface has focus: these chords belong to that view (PDF find,
            // Chromium bold), not to the markdown sitting behind it. Swallowing them
            // and posting fmt:bold is how Ctrl+B on a PDF dirtied the other tab.
            if (_nativeSurfaceVisible) return;

            // Swallow so page JS never also runs the same chord (double undo/format).
            handled = true;

            if (cmd == "cmd:find" || cmd == "cmd:find_replace")
            {
                string c = cmd;
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    try { if (_webView != null) _webView.Focus(); } catch { }
                    SendMsg(c);
                }), DispatcherPriority.Send);
                return;
            }
            {
                string c = cmd;
                // Undo/redo: when WebView has focus, page JS handles Ctrl+Z (reliable).
                // Host only injects when focus is outside the editor (toolbar/menu chrome),
                // so we do not depend on preprocess alone and avoid double-steps when both fire.
                if (c == "cmd:undo" || c == "cmd:redo")
                {
                    bool webViewFocused = false;
                    try
                    {
                        if (_webView != null && _webView.Focused) webViewFocused = true;
                        else if (_webView != null && _webView.ContainsFocus) webViewFocused = true;
                    }
                    catch { }
                    if (webViewFocused)
                    {
                        // Page keydown will undo; still swallow native message (handled=true above)
                        return;
                    }
                    Dispatcher.BeginInvoke(new Action(() => SendHistoryCmd(c)), DispatcherPriority.Send);
                }
                else
                    Dispatcher.BeginInvoke(new Action(() => SendMsg(c)), DispatcherPriority.Send);
            }
        }

        private void TypoZenWindow_KeyDown(object sender, KeyEventArgs e)
        {
            // Plain Alt reveals auto-hidden chrome when WPF chrome has focus.
            if (e.Key == Key.LeftAlt || e.Key == Key.RightAlt
                || e.SystemKey == Key.LeftAlt || e.SystemKey == Key.RightAlt)
            {
                _suppressNextAltMenu = false;
                if (_chromeHidden)
                {
                    SetChromeHidden(false);
                    _chromeHideAfter = DateTime.UtcNow.AddMilliseconds(ChromeHideDelayMs);
                }
            }
            // Alt+F/E/O/V/H open top-level menus; Alt+S is search sidebar.
            else if ((Keyboard.Modifiers & ModifierKeys.Alt) == ModifierKeys.Alt
                     && (Keyboard.Modifiers & ModifierKeys.Control) != ModifierKeys.Control)
            {
                Key sk = e.SystemKey != Key.None ? e.SystemKey : e.Key;
                char letter = '\0';
                if (sk == Key.F) letter = 'f';
                else if (sk == Key.E) letter = 'e';
                else if (sk == Key.O) letter = 'o';
                else if (sk == Key.V) letter = 'v';
                else if (sk == Key.H) letter = 'h';
                else if (sk == Key.S)
                {
                    SendMsg("cmd:toggle_search_sidebar");
                    _suppressNextAltMenu = true;
                    e.Handled = true;
                }
                else if (sk == Key.Oem5 || sk == Key.OemBackslash)
                {
                    SendMsg("cmd:toggle_sidebar");
                    _suppressNextAltMenu = true;
                    e.Handled = true;
                }
                if (letter != '\0')
                {
                    OpenMenuByAccessKey(letter);
                    e.Handled = true;
                }
            }

            if ((Keyboard.Modifiers & ModifierKeys.Control) == ModifierKeys.Control)
            {
                if (e.Key == Key.N) { NewTab(); e.Handled = true; }
                else if (e.Key == Key.O) { OpenFile(); e.Handled = true; }
                else if (e.Key == Key.L && (Keyboard.Modifiers & ModifierKeys.Shift) != ModifierKeys.Shift)
                { ToggleLibrary(); e.Handled = true; }
                else if (e.Key == Key.F && _librarySurfaceVisible)
                { PostLibrary("lib_focus_search"); e.Handled = true; }
                else if (e.Key == Key.S)
                {
                    SaveFromShortcut((Keyboard.Modifiers & ModifierKeys.Shift) == ModifierKeys.Shift);
                    e.Handled = true;
                }
                else if (e.Key == Key.P && (Keyboard.Modifiers & ModifierKeys.Shift) != ModifierKeys.Shift)
                { ExportPdf(); e.Handled = true; }
                else if (e.Key == Key.G)
                {
                    if (_nativeSurfaceVisible) return;
                    try { if (_webView != null) _webView.Focus(); } catch { }
                    SendMsg("cmd:goto_page");
                    e.Handled = true;
                }
                else if (e.Key == Key.M && (Keyboard.Modifiers & ModifierKeys.Shift) == ModifierKeys.Shift)
                {
                    if (_nativeSurfaceVisible) return;
                    SendMsg("cmd:mark_toggle");
                    e.Handled = true;
                }
                else if (e.Key == Key.P && (Keyboard.Modifiers & ModifierKeys.Shift) == ModifierKeys.Shift)
                {
                    if (_nativeSurfaceVisible) return;
                    SendMsg("cmd:show_marks");
                    e.Handled = true;
                }
                else if (e.Key == Key.J && (Keyboard.Modifiers & ModifierKeys.Shift) == ModifierKeys.Shift)
                {
                    if (_nativeSurfaceVisible) return;
                    SendMsg("cmd:return_jump");
                    e.Handled = true;
                }
                else if (e.Key == Key.B)
                {
                    if (_nativeSurfaceVisible) return;
                    SendMsg("fmt:bold"); e.Handled = true;
                }
                else if (e.Key == Key.I)
                {
                    if (_nativeSurfaceVisible) return;
                    SendMsg("fmt:italic"); e.Handled = true;
                }
                else if (e.Key == Key.K)
                {
                    if (_nativeSurfaceVisible) return;
                    SendMsg("fmt:link"); e.Handled = true;
                }
                else if (e.Key == Key.T)
                {
                    if (_nativeSurfaceVisible) return;
                    SendMsg("fmt:table"); e.Handled = true;
                }
                else if (e.Key == Key.X && (Keyboard.Modifiers & ModifierKeys.Shift) == ModifierKeys.Shift)
                {
                    if (_nativeSurfaceVisible) return;
                    SendMsg("fmt:strike");
                    e.Handled = true;
                }
                else if (e.Key == Key.V && (Keyboard.Modifiers & ModifierKeys.Shift) == ModifierKeys.Shift
                         && (Keyboard.Modifiers & ModifierKeys.Alt) == 0)
                {
                    if (_nativeSurfaceVisible) return;
                    PasteFromClipboard(true);
                    e.Handled = true;
                }
                else if (e.Key >= Key.D1 && e.Key <= Key.D6
                         && (Keyboard.Modifiers & (ModifierKeys.Shift | ModifierKeys.Alt)) == 0)
                {
                    if (_nativeSurfaceVisible) return;
                    SendMsg("fmt:h" + (e.Key - Key.D0));
                    e.Handled = true;
                }
                // Ctrl+Z / Ctrl+Y: ONLY via ThreadPreprocessMessage + SendHistoryCmd.
                // Do not also handle here — that caused double undo when both fired.
                else if (e.Key == Key.Z || e.Key == Key.Y)
                {
                    e.Handled = true;
                }
                else if (e.Key == Key.F)
                {
                    if (_nativeSurfaceVisible) return;
                    // Give WebView keyboard focus so the find input can take caret
                    try { if (_webView != null) _webView.Focus(); } catch { }
                    SendMsg("cmd:find");
                    e.Handled = true;
                }
                else if (e.Key == Key.H)
                {
                    if (_nativeSurfaceVisible) return;
                    try { if (_webView != null) _webView.Focus(); } catch { }
                    SendMsg("cmd:find_replace");
                    e.Handled = true;
                }
                else if (e.Key == Key.W) { CloseActiveTab(); e.Handled = true; }
                else if (e.Key == Key.Tab)
                {
                    CycleTab((Keyboard.Modifiers & ModifierKeys.Shift) == ModifierKeys.Shift ? -1 : +1);
                    e.Handled = true;
                }
                else if (e.Key == Key.OemPlus || e.Key == Key.Add) { ZoomBy(+ZoomStep); e.Handled = true; }
                else if (e.Key == Key.OemMinus || e.Key == Key.Subtract) { ZoomBy(-ZoomStep); e.Handled = true; }
                else if (e.Key == Key.D0 || e.Key == Key.NumPad0) { ResetZoom(); e.Handled = true; }
                // Inside the Ctrl branch: it sat on the else of `if (Ctrl held)`, so it could
                // only run with Ctrl up and Ctrl+Shift+D never reached it.
                else if (e.Key == Key.D && (Keyboard.Modifiers & ModifierKeys.Shift) == ModifierKeys.Shift)
                {
                    SendMsg("cmd:toggle_debug_hud");
                    e.Handled = true;
                }
            }
            else if (e.Key == Key.F1) { ShowHelpPanel("cmd:help_syntax"); e.Handled = true; }
            // F7 was Reveal Markdown on Focus (removed 0.21.30); swallowed so it does nothing.
            else if (e.Key == Key.F7) { e.Handled = true; }
            else if (e.Key == Key.F8) { SendMsg("cmd:toggle_focus"); e.Handled = true; }
            else if (e.Key == Key.F9) { SendMsg("cmd:toggle_typewriter"); e.Handled = true; }
            else if (e.Key == Key.F11) { ToggleFullscreen(); e.Handled = true; }
            else if (e.Key == Key.F12) { ToggleZenMode(); e.Handled = true; }
        }

        private void TypoZenWindow_Closing(object sender, System.ComponentModel.CancelEventArgs e)
        {
            // No tabs, no settings changed: saving now would write an empty session over the real one.
            if (_waiting) LeaveWaiting();
            Program.PerfMark("close: Closing handler");
            _closeClickCount++;

            // Second close (or force): always exit. Never block on the editor again —
            // a hung sync/load used to make the window unclosable.
            if (_forceClose || _closeClickCount >= 2)
            {
                e.Cancel = false;
                try { SaveWindowState(); } catch { }
                try { TakePagePrefs(null); } catch { }
                try { PersistTabSession(); } catch { }
                return;
            }

            // A script pull is in flight (PushFrame). Quitting here skips the dirty
            // prompt and persists the host buffer, not the keystrokes still in the page.
            // Don't spend the force-quit click on that; the next click still force-exits.
            if (_scriptBlockDepth > 0)
            {
                _closeClickCount--;
                e.Cancel = true;
                return;
            }

            if (_closePromptActive)
            {
                // Nested close while prompting: force exit next path
                e.Cancel = false;
                try { SaveWindowState(); } catch { }
                try { PersistTabSession(); } catch { }
                return;
            }

            _closePromptActive = true;
            try
            {
                // Pull live text: allow stale only when the tab looks clean.
                bool synced = false;
                try
                {
                    synced = SyncActiveTabFromEditor(allowStaleIfClean: true, timeoutMs: 5000);
                }
                catch { synced = false; }

                if (!synced && !ActiveTabLooksClean())
                {
                    var stuck = ThemedPrompt.ShowChoices(
                        "Could not read the latest text from the editor.\n\n" +
                        "Recent typing may be lost if you close now.",
                        "Could not reach editor",
                        "Close anyway", "Stay open", null,
                        WinForms.MessageBoxDefaultButton.Button2, destructive: true);
                    if (stuck != WinForms.DialogResult.Yes)
                    {
                        e.Cancel = true;
                        _closeClickCount = 0;
                        return;
                    }
                }

                var pending = GetDirtyTabs();
                for (int i = 0; i < pending.Count; i++)
                {
                    var tab = pending[i];
                    bool isActive = tab == ActiveTab();

                    var res = ThemedPrompt.ShowChoices(
                        "Save changes to " + TabDisplayName(tab) + "?",
                        "Unsaved Changes",
                        "Save", "Don't save", "Cancel",
                        WinForms.MessageBoxDefaultButton.Button1);

                    if (res == WinForms.DialogResult.Cancel)
                    {
                        e.Cancel = true;
                        _closeClickCount = 0;
                        return;
                    }
                    if (res == WinForms.DialogResult.No)
                    {
                        DiscardTabEdits(tab);
                        continue;
                    }
                    // Active dirty tab: require a successful pull before write when possible.
                    if (isActive)
                    {
                        if (!SyncActiveTabFromEditor(allowStaleIfClean: false, timeoutMs: 8000))
                        {
                            var sure = ThemedPrompt.ShowChoices(
                                "Still could not read the editor.\n\n" +
                                "Save the last known text in memory? It may be incomplete.",
                                "Could not reach editor",
                                "Save known text", "Skip save", "Stay open",
                                WinForms.MessageBoxDefaultButton.Button3);
                            if (sure == WinForms.DialogResult.Cancel)
                            {
                                e.Cancel = true;
                                _closeClickCount = 0;
                                return;
                            }
                            if (sure != WinForms.DialogResult.Yes)
                                continue;
                        }
                    }
                    if (!SaveTabNow(tab, false))
                    {
                        e.Cancel = true;
                        _closeClickCount = 0;
                        return;
                    }
                }

                _isDirty = false;
                _unsavedTextSettled = true;   // the only way out that has asked about all of it
                SaveWindowState();
                TakePagePrefs(null);
                PersistTabSession();
                Program.PerfMark("close: Closing handler done, session saved");
            }
            finally { _closePromptActive = false; }
        }

        /// <summary>
        /// Pull editor before closing a tab. Dirty + failed sync → refuse (caller stays).
        /// </summary>
        private bool EnsureActiveEditorSyncedForClose()
        {
            try
            {
                if (SyncActiveTabFromEditor(allowStaleIfClean: true, timeoutMs: 5000))
                    return true;
            }
            catch { }
            if (ActiveTabLooksClean()) return true;
            NotifyEditorSyncFailedForTabOp();
            return false;
        }

        /// <summary>
        /// Every buffer with unsaved changes. Closing prompts for all of them; it used
        /// to consult the single _isDirty flag, which only tracks the active tab, so
        /// background tabs were discarded without a word.
        /// </summary>
        /// <summary>True when this tab is a read-only book (.epub/.docx). Never dirty, never save-prompt.</summary>
        private static bool IsBookTab(DocTab tab)
        {
            if (tab == null) return false;
            if (tab.Kind == DocKind.Book) return true;
            return IsBookPath(tab.FilePath);
        }

        private static bool IsNativeTab(DocTab tab)
        {
            return tab != null && (tab.Kind == DocKind.Native || tab.NativeRole != NativeRole.None);
        }

        /// <summary>Book, PDF or native: never dirty, never save-over, Reader chrome.</summary>
        private static bool IsReadOnlyTab(DocTab tab)
        {
            return IsBookTab(tab) || IsPdfTab(tab) || IsNativeTab(tab);
        }

        private static bool IsPdfPath(string path)
        {
            return !string.IsNullOrEmpty(path) && path.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsPdfTab(DocTab tab)
        {
            return tab != null && (tab.Kind == DocKind.Pdf || IsPdfPath(tab.FilePath));
        }

        private static bool IsNativePath(string path)
        {
            return ClassifyNativeRole(path) != NativeRole.None;
        }

        /// <summary>
        /// This tab's file is on the read-only viewer, not in the editor. The name settles it for
        /// pictures and media. For HTML only the tab can say: Reader is the page, Source is its
        /// markup being edited. Asking the name there refused to save it, and threw the edits
        /// away on a tab switch or a close (2026-12-23).
        /// </summary>
        private static bool ShownNatively(DocTab tab)
        {
            return tab != null && (IsNativeTab(tab)
                || (IsNativePath(tab.FilePath) && !IsHtmlPath(tab.FilePath)));
        }

        private static NativeRole ClassifyNativeRole(string path)
        {
            if (string.IsNullOrEmpty(path)) return NativeRole.None;
            string ext = Path.GetExtension(path);
            if (string.IsNullOrEmpty(ext)) return NativeRole.None;
            ext = ext.ToLowerInvariant();
            // A PDF is not native any more: it opens in the editor page through PDF.js
            // (DocKind.Pdf, ShowPdf). NativeRole.Pdf remains only for printing the original.
            if (ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".gif"
                || ext == ".webp" || ext == ".bmp" || ext == ".ico" || ext == ".svg"
                || ext == ".avif" || ext == ".jfif")
                return NativeRole.Image;
            if (ext == ".mp4" || ext == ".webm" || ext == ".ogv" || ext == ".mov")
                return NativeRole.Video;
            if (ext == ".mp3" || ext == ".wav" || ext == ".ogg" || ext == ".m4a" || ext == ".flac")
                return NativeRole.Audio;
            // HTML: render as a page (default). Relative CSS/images resolve via localview folder map.
            // CSS / XML / XAML are ordinary text — open in the editor (Source), not a native
            // "markup shell". A read-only <pre> is worse than Source and not a Chromium feature.
            if (ext == ".html" || ext == ".htm" || ext == ".xhtml")
                return NativeRole.Page;
            return NativeRole.None;
        }

        private static DocKind ClassifyDocKind(string path)
        {
            if (string.IsNullOrEmpty(path)) return DocKind.Engine;
            if (IsBookPath(path)) return DocKind.Book;
            if (IsPdfPath(path)) return DocKind.Pdf;
            if (ClassifyNativeRole(path) != NativeRole.None) return DocKind.Native;
            return DocKind.Engine;
        }

        private static string NativeRoleLabel(NativeRole role)
        {
            switch (role)
            {
                case NativeRole.Pdf: return "PDF";
                case NativeRole.Image: return "Image";
                case NativeRole.Video: return "Video";
                case NativeRole.Audio: return "Audio";
                case NativeRole.Page: return "HTML";
                case NativeRole.Library: return "Library";
                default: return "File";
            }
        }

        private List<DocTab> GetDirtyTabs()
        {
            var list = new List<DocTab>();
            for (int i = 0; i < _tabs.Count; i++)
            {
                // A PDF with unsaved annotations or form entries is the one read-only kind
                // with something to write back.
                if (_tabs[i] != null && IsPdfTab(_tabs[i]) && _tabs[i].PdfEdited) { list.Add(_tabs[i]); continue; }
                if (_tabs[i] == null || !_tabs[i].IsDirty) continue;
                // Books and native files cannot be dirty: read-only, nothing to write back.
                if (IsReadOnlyTab(_tabs[i]))
                {
                    _tabs[i].IsDirty = false;
                    continue;
                }
                list.Add(_tabs[i]);
            }
            return list;
        }

        /// <summary>
        /// The "title" an epub payload opens with (EpubReader writes it first, after the
        /// format). Read from the head only: a payload can be megabytes. "" if none.
        /// </summary>
        private static string PayloadTitle(string payload)
        {
            try
            {
                if (string.IsNullOrEmpty(payload)) return "";
                string head = payload.Length > 8192 ? payload.Substring(0, 8192) : payload;
                var m = Regex.Match(head, "\"title\":\"((?:\\\\.|[^\"\\\\])*)\"");
                if (!m.Success) return "";
                string t = Json.Unescape(m.Groups[1].Value);
                t = Regex.Replace(t, @"\s+", " ").Trim();
                return t.Length > 120 ? t.Substring(0, 120) : t;
            }
            catch { return ""; }
        }

        /// <summary>Tab name without the dirty marker, for prompts.</summary>
        private static string TabDisplayName(DocTab tab)
        {
            if (tab == null) return "Untitled.md";
            return string.IsNullOrEmpty(tab.FilePath) ? "Untitled.md" : Path.GetFileName(tab.FilePath);
        }

        /// <summary>
        /// Write one specific tab to disk, synchronously.
        ///
        /// Callers must have synced the active buffer first (SyncActiveTabFromEditor);
        /// this writes tab.Content and never touches the editor, so it cannot be raced.
        /// The old path posted request_save to the page and wrote whatever came back to
        /// _currentFilePath — but that reply lands a message-loop turn later, by which
        /// time closing/switching a tab had already repointed _currentFilePath, so one
        /// tab's text was written into another tab's file.
        /// </summary>
        /// <summary>
        /// The editor buffer as file text: restores the line-ending style and the exact
        /// trailing newlines the file had when it was loaded.
        ///
        /// The editor is LF-internal (loadMarkdownContent splits on /\r?\n/, the
        /// serializer joins with "\n") and it drops trailing blank lines. Writing the
        /// buffer straight out therefore rewrote every line of a CRLF file and dropped
        /// the final newline of almost every file — opening a document and saving it
        /// without touching it produced a diff. New documents default to LF plus a
        /// single trailing newline.
        /// </summary>
        private static string ComposeFileText(DocTab tab)
        {
            string body = (tab.Content ?? "").Replace("\r\n", "\n");
            if (tab.LineEnding == "\r\n") body = body.Replace("\n", "\r\n");
            else if (tab.LineEnding == "\r") body = body.Replace("\n", "\r");
            return body + (tab.TrailingNewlines ?? "");
        }

        // Pre-save content-loss guard. Every corruption bug this editor has had shared one
        // shape: content vanished and the save wrote the damage over the only good copy.
        // Since we keep no backups, the single moment the loss is still free to undo is
        // just before the overwrite — the old version is right there on disk.
        private const double LossRatioTrigger = 0.30;   // must lose this share of the file
        private const int LossMinDocChars = 200;        // ...of a document at least this big
        private const int LossMinLostChars = 200;       // ...and this much in absolute terms

        /// <summary>
        /// Would writing <paramref name="newText"/> over <paramref name="oldText"/> drop a
        /// suspicious amount of content? Pure decision, no UI: the dialog is the caller's
        /// job, so this stays testable and cannot hang a headless run.
        /// Thresholds are deliberately blunt — this catches bulk loss, not a mangled word.
        /// </summary>
        private static bool WouldLoseContent(string oldText, string newText, out string summary)
        {
            summary = null;
            if (oldText == null || newText == null) return false;

            string oldN = oldText.Replace("\r\n", "\n");
            string newN = newText.Replace("\r\n", "\n");
            if (oldN.Length < LossMinDocChars) return false;      // too small to judge

            int lost = oldN.Length - newN.Length;
            if (lost < LossMinLostChars) return false;
            if ((double)lost / oldN.Length < LossRatioTrigger) return false;

            // Name what is going, or the dialog is unanswerable and gets clicked through.
            var oldLines = oldN.Split('\n');
            var newLines = newN.Split('\n');
            var kept = new HashSet<string>(StringComparer.Ordinal);
            for (int i = 0; i < newLines.Length; i++) kept.Add(newLines[i].Trim());

            var vanished = new List<string>();
            for (int i = 0; i < oldLines.Length && vanished.Count < 5; i++)
            {
                string t = oldLines[i].Trim();
                if (t.Length == 0) continue;
                if (!kept.Contains(t)) vanished.Add(t.Length > 70 ? t.Substring(0, 70) + "..." : t);
            }

            var sb = new StringBuilder();
            sb.AppendLine("Saving would remove " + lost.ToString("N0") + " characters — " +
                (int)Math.Round(100.0 * lost / oldN.Length) + "% of the file.");
            sb.AppendLine();
            sb.AppendLine("On disk: " + oldLines.Length + " lines.  After saving: " + newLines.Length + " lines.");
            if (vanished.Count > 0)
            {
                sb.AppendLine();
                sb.AppendLine("Lines that would disappear:");
                for (int i = 0; i < vanished.Count; i++) sb.AppendLine("    " + vanished[i]);
            }
            summary = sb.ToString();
            return true;
        }

        /// <summary>
        /// Read the file we are about to overwrite and ask before dropping a big chunk of
        /// it. Returns false only if the user chose to cancel the save.
        /// </summary>
        private bool ConfirmOverwriteLoss(DocTab tab, string path, string newText)
        {
            if (tab == null || string.IsNullOrEmpty(path)) return true;
            if (!File.Exists(path)) return true;    // nothing to lose

            string oldText;
            try
            {
                string enc;
                oldText = ReadTextFileDetect(path, out enc);
            }
            catch { return true; }                  // unreadable: not our business to block

            string summary;
            if (!WouldLoseContent(oldText, newText, out summary)) return true;

            WinForms.DialogResult res;
            if (!TryDiskPromptStub(out res)) res = ThemedPrompt.Show(
                summary + "\nSave anyway?",
                "Large amount of content would be lost",
                WinForms.MessageBoxButtons.YesNo,
                WinForms.MessageBoxIcon.Warning,
                WinForms.MessageBoxDefaultButton.Button2);   // default is No: don't overwrite
            return res == WinForms.DialogResult.Yes;
        }

        /// <summary>
        /// A file read as damaged UTF-8 shows its unreadable bytes as U+FFFD, and saving over
        /// it writes that character in their place for good. The overwrite-loss guard cannot
        /// see it: it re-reads the old file through the same decoder. Ask first; default No.
        /// </summary>
        private bool ConfirmRecoveredSave(DocTab tab, string newText)
        {
            if (tab == null || tab.SourceEncoding != RecoveredUtf8 || string.IsNullOrEmpty(newText)) return true;
            int lost = 0;
            foreach (char c in newText) if (c == '�') lost++;
            if (lost == 0) return true;
            var res = ThemedPrompt.Show(
                (lost == 1 ? "1 character" : lost + " characters") + " in this file could not be read as text and show as �. " +
                "Saving writes � in their place, and the original bytes are lost." +
                Environment.NewLine + Environment.NewLine +
                "Save anyway? (Save As keeps the original file as it is.)",
                "Unreadable characters",
                WinForms.MessageBoxButtons.YesNo,
                WinForms.MessageBoxIcon.Warning,
                WinForms.MessageBoxDefaultButton.Button2);
            return res == WinForms.DialogResult.Yes;
        }

        /// <summary>The encoding of a file that is not plain UTF-8, from its label; otherwise null.</summary>
        private static Encoding OtherEncoding(string name)
        {
            switch (name ?? "")
            {
                case "UTF-8 (BOM)": return new UTF8Encoding(true);
                case "UTF-16 LE": return new UnicodeEncoding(false, true);
                case "UTF-16 BE": return new UnicodeEncoding(true, true);
                case "UTF-32 LE": return new UTF32Encoding(false, true);
                case "UTF-32 BE": return new UTF32Encoding(true, true);
            }
            return (name ?? "").StartsWith("ANSI", StringComparison.Ordinal) ? Encoding.Default : null;
        }

        /// <summary>
        /// The bytes of a file kept in its own encoding; null if they would not read back as
        /// this text (an emoji in an ANSI file).
        /// </summary>
        private static byte[] EncodeAsRead(string name, string text)
        {
            Encoding enc = OtherEncoding(name);
            if (enc == null) return null;
            byte[] mark = name.StartsWith("ANSI", StringComparison.Ordinal) ? new byte[0] : enc.GetPreamble();
            byte[] body = enc.GetBytes(text ?? "");
            var all = new byte[mark.Length + body.Length];
            Buffer.BlockCopy(mark, 0, all, 0, mark.Length);
            Buffer.BlockCopy(body, 0, all, mark.Length, body.Length);
            string ignored;
            return string.Equals(DecodeText(all, out ignored), text ?? "", StringComparison.Ordinal) ? all : null;
        }

        /// <summary>
        /// UTF-8 is what TypoZen writes. A file that came in another format is the reader's to
        /// decide (Ed, 2026-12-23): asked on every save, not on opening, until it is UTF-8.
        /// Another program may need the format: Windows PowerShell stops reading a script with
        /// a dash in it when its BOM goes. False = the save was cancelled.
        /// </summary>
        private bool ChooseSaveFormat(DocTab tab, string text, out bool keep)
        {
            keep = false;
            if (OtherEncoding(tab.SourceEncoding) == null) return true;
            bool canKeep = EncodeAsRead(tab.SourceEncoding, text) != null;
            // Autosave cannot ask, so it converts nothing.
            if (canKeep && _autosaving) { keep = true; return true; }
            if (_autosaving) return false;

            WinForms.DialogResult res;
            if (!TryDiskPromptStub(out res))
            {
                string name = TabDisplayName(tab);
                res = canKeep
                    ? ThemedPrompt.ShowChoices(
                        name + " is not plain UTF-8. Its format is " + tab.SourceEncoding + ".\n\n" +
                        "Convert it and TypoZen will not ask again. Your text stays the same. Keep the original format only if another program needs it.",
                        "Save as UTF-8?",
                        "Save as UTF-8", "Keep original format", "Cancel",
                        WinForms.MessageBoxDefaultButton.Button1)
                    : ThemedPrompt.ShowChoices(
                        name + " now has characters that its format, " + tab.SourceEncoding + ", cannot hold.\n\n" +
                        "It can only be saved as UTF-8.",
                        "Save as UTF-8?",
                        "Save as UTF-8", null, "Cancel",
                        WinForms.MessageBoxDefaultButton.Button1);
            }
            if (res == WinForms.DialogResult.Yes) return true;
            keep = canKeep && res == WinForms.DialogResult.No;
            return keep;
        }

        private bool SaveTabNow(DocTab tab, bool forceSaveAs)
        {
            if (tab == null) return false;
            // A PDF saves its annotations and form entries into a PDF (Phase 4).
            if (IsPdfTab(tab)) return SavePdfTab(tab, forceSaveAs);

            string path = tab.FilePath;

            // A book is a source document, never a save target.
            //
            // Opening an .epub extracted it to text and left tab.FilePath pointing at the
            // book, so Ctrl+S wrote that text straight over it. The loss guard could not
            // help: ConfirmOverwriteLoss re-reads the old file through ReadTextFileDetect,
            // which for an .epub runs the extractor -- so it compared extracted text against
            // extracted text, found nothing lost, and destroyed the book without a prompt.
            //
            // Saving an epub therefore always means Save As, defaulting to a .md beside it.
            // In the reader architecture this is not a guard but the shape of the thing: an
            // epub document is read-only and writing it out is an export.
            bool isBook = IsBookTab(tab) || IsBookPath(path);
            bool isNative = ShownNatively(tab);
            // Native files have no engine text — Save is refuse, not "export as md".
            if (isNative && !forceSaveAs)
            {
                ThemedPrompt.Show(
                    this,
                    "This file is opened for reading only." +
                    Environment.NewLine + Environment.NewLine +
                    "TypoZen does not overwrite PDF, images, or media.",
                    "Read only", MessageBoxButton.OK, MessageBoxImage.Information);
                return false;
            }
            if (isBook) forceSaveAs = true;

            if (forceSaveAs || string.IsNullOrEmpty(path))
            {
                string stubPath;
                if (TrySaveAsStub(out stubPath))
                {
                    if (string.IsNullOrEmpty(stubPath)) return false;
                    path = stubPath;
                }
                else
                {
                    using (var dlg = new WinForms.SaveFileDialog())
                    {
                        dlg.Filter = "Markdown File (*.md)|*.md|Text File (*.txt)|*.txt|All Files|*.*";
                        dlg.DefaultExt = "md";
                        dlg.Title = isBook ? "Export Book As" : "Save Document";
                        dlg.FileName = string.IsNullOrEmpty(tab.FilePath) ? "Untitled.md"
                            : (isBook || isNative
                                ? Path.GetFileNameWithoutExtension(tab.FilePath) + ".md"
                                : Path.GetFileName(tab.FilePath));
                        if (!string.IsNullOrEmpty(tab.FilePath))
                        {
                            try { dlg.InitialDirectory = Path.GetDirectoryName(tab.FilePath); } catch { }
                        }
                        if (dlg.ShowDialog() != WinForms.DialogResult.OK) return false;
                        path = dlg.FileName;
                    }
                }
            }

            try { path = Path.GetFullPath(path); } catch { }

            // Belt and braces: never write engine text over a book, a PDF or a native file.
            // A PDF used to be caught by IsNativePath; it is named now it is not native.
            // Markup from Source goes to an HTML file; a Markdown document does not.
            bool htmlToHtml = !isNative && IsHtmlPath(tab.FilePath) && IsHtmlPath(path);
            if (IsBookPath(path) || IsPdfPath(path) || (IsNativePath(path) && !htmlToHtml))
            {
                ThemedPrompt.Show(
                    this,
                    "TypoZen will not write text over that file type." +
                    Environment.NewLine + Environment.NewLine +
                    "Choose a .md or .txt name instead.",
                    "Save", MessageBoxButton.OK, MessageBoxImage.Warning);
                return false;
            }

            // Never leave two tabs on the same path (Save As collision → silent overwrite).
            int otherIdx = IndexOfTabPath(path);
            if (otherIdx >= 0 && _tabs[otherIdx] != tab)
            {
                var other = _tabs[otherIdx];
                if (other.IsDirty)
                {
                    ThemedPrompt.Show(
                        this,
                        "That file is already open in another tab with unsaved changes.\n\n" +
                        "Save or discard those edits first, or choose a different name.",
                        "File already open",
                        MessageBoxButton.OK,
                        MessageBoxImage.Warning);
                    return false;
                }
                // Clean duplicate tab: drop it so this tab becomes the sole owner.
                RemoveTab(other, tab);
            }

            // A read-only file stays read-only. The atomic write used to swap it aside and
            // put the new text in its place, which saved anyway, dropped the attribute and
            // left the old copy beside it as name.old (2026-11-22).
            if (IsReadOnlyFile(path))
            {
                ThemedPrompt.Show(
                    this,
                    Path.GetFileName(path) + " is read-only." +
                    Environment.NewLine + Environment.NewLine +
                    "Use Save As to save your changes under another name.",
                    "Read-only file", MessageBoxButton.OK, MessageBoxImage.Information);
                return false;
            }

            string outText = ComposeFileText(tab);

            // Only guard an overwrite of this tab's OWN file. Save As onto some other
            // existing document is a deliberate replacement — comparing two unrelated
            // files would fire every time, and Windows already asked about overwriting.
            bool overwritingOwnFile = !forceSaveAs &&
                string.Equals(path, FullPathOr(tab.FilePath), StringComparison.OrdinalIgnoreCase);
            if (overwritingOwnFile)
            {
                string ignored, ignoredEnc;
                if (EngineDiskTextChanged(tab, path, out ignored, out ignoredEnc))
                {
                    WinForms.DialogResult overwrite;
                    if (!TryDiskPromptStub(out overwrite)) overwrite = ThemedPrompt.Show(
                        "This file has changed on disk since it was opened or last saved.\n\n" +
                        "Save anyway and overwrite those changes?",
                        "File changed on disk",
                        WinForms.MessageBoxButtons.YesNo,
                        WinForms.MessageBoxIcon.Warning,
                        WinForms.MessageBoxDefaultButton.Button2);
                    if (overwrite != WinForms.DialogResult.Yes) return false;
                }
            }
            if (overwritingOwnFile && !ConfirmOverwriteLoss(tab, path, outText)) return false;
            if (overwritingOwnFile && !ConfirmRecoveredSave(tab, outText)) return false;
            bool keepFormat;
            if (!ChooseSaveFormat(tab, outText, out keepFormat)) return false;

            // Images pasted while the document was untitled move beside it now; see
            // AdoptPendingImages. After every prompt, so nothing is copied for a save the
            // reader then cancels.
            var imgRewrites = new List<KeyValuePair<string, string>>();
            var imgAdopted = new List<string>();
            string contentBeforeAdopt = tab.Content;
            try
            {
                tab.Content = AdoptPendingImages(tab.Content, path, imgRewrites, imgAdopted);
                if (imgRewrites.Count > 0) outText = ComposeFileText(tab);
            }
            catch (Exception ex) { LogFault("adopt pending images", ex); }

            try
            {
                _ignoreDiskWatchUntil = DateTime.UtcNow.AddSeconds(2);
                byte[] asRead = keepFormat ? EncodeAsRead(tab.SourceEncoding, outText) : null;
                if (asRead != null) SafeFile.Write(path, asRead);
                else SafeFile.Write(path, outText);
            }
            catch (Exception ex)
            {
                // Put the text back and take the copies away: the pending images are still
                // where the document's links point.
                tab.Content = contentBeforeAdopt;
                try
                {
                    string dir = Path.GetDirectoryName(Path.GetFullPath(path));
                    foreach (var kv in imgRewrites) { try { File.Delete(Path.Combine(dir, kv.Value.Replace('/', '\\'))); } catch { } }
                }
                catch { }
                ThemedPrompt.Show("Error saving file: " + ex.Message, "Error",
                    WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Error);
                return false;
            }

            tab.FilePath = path;
            tab.IsDirty = false;
            // Written as UTF-8: what is on disk now reads back as plain UTF-8.
            if (!keepFormat && (tab.SourceEncoding == RecoveredUtf8 || OtherEncoding(tab.SourceEncoding) != null))
                tab.SourceEncoding = "UTF-8";
            StampTabDisk(tab, path, outText);
            DropRecovery(tab);
            try { SyncDiskWatchers(); } catch { }
            // Images removed from the document are now unreferenced — recycle them. Not for
            // HTML or code: TypoZen put no pictures there, so they are not its to remove.
            if (!IsCodePath(path)) PruneOrphanedAssets(path, tab.Content);

            bool isActive = (ActiveTab() != null && ActiveTab() == tab);
            // The page's own copy of the text still has the pending links; rewrite them
            // before save_success records it as clean, or the next save writes them back.
            // An inactive tab reloads from tab.Content, which is already rewritten.
            FinishAdoptingPendingImages(imgRewrites, imgAdopted, isActive);
            if (isActive)
            {
                _currentFilePath = path;
                _isDirty = false;
                SendMsg("save_success");
                UpdateStatusDisplay();
            }
            TakePagePrefs(null);
            AddRecentFile(path);
            PersistTabSession();
            RebuildTabStrip();
            return true;
        }

        private static string DecodeJsStringResult(string encoded)
        {
            if (string.IsNullOrEmpty(encoded) || encoded == "null") return "";
            // WebView2 wraps script results as JSON values
            try
            {
                if (encoded.Length >= 2 && encoded[0] == '"' && encoded[encoded.Length - 1] == '"')
                {
                    // The shared one-pass unescape. This had its own copy, which read \b and
                    // \f as the letters b and f, so a document holding either character came
                    // back changed from every host pull.
                    return Json.Unescape(encoded.Substring(1, encoded.Length - 2));
                }
            }
            catch { }
            return encoded;
        }

        // ---- Reading position per book ------------------------------------------------
        //
        // A book is not a document you edit, it is one you are part way through. The tab
        // session records paths and buffers; it has no notion of "page 340 of Matter", and
        // a book's tab carries no text for a caret to sit in. So this is its own small
        // store, keyed by the book's path.
        //
        // Newest first, capped, so the file does not grow forever. The cap was 64, and the
        // order on disk was "the book just read, then whatever order the dictionary gave",
        // which after any removal is not recency: the 65th book evicted an arbitrary one,
        // not the one left longest. A line per book is tiny, so the cap is now generous and
        // the order is kept explicitly (RecencyOrder).
        private const int MaxRememberedBooks = 5000;
        private Dictionary<string, int> _bookPositions;
        private readonly RecencyOrder _bookPositionsOrder = new RecencyOrder();

        private void LoadBookPositions()
        {
            if (_bookPositions != null) return;
            _bookPositions = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            _bookPositionsOrder.Clear();
            try
            {
                string path = BookPositionsPath();
                if (!File.Exists(path)) return;
                foreach (string line in File.ReadAllLines(path))
                {
                    // "<block>\t<path>", newest first
                    int tab = line.IndexOf('\t');
                    if (tab <= 0) continue;
                    int block;
                    if (!int.TryParse(line.Substring(0, tab), out block)) continue;
                    string bookPath = line.Substring(tab + 1);
                    if (bookPath.Length == 0 || _bookPositions.ContainsKey(bookPath)) continue;
                    _bookPositions[bookPath] = block;
                    _bookPositionsOrder.Append(bookPath);
                    if (_bookPositions.Count >= MaxRememberedBooks) break;
                }
            }
            catch { }
        }

        private void SaveBookPositions(string mostRecent)
        {
            try
            {
                LoadBookPositions();
                if (!string.IsNullOrEmpty(mostRecent) && _bookPositions.ContainsKey(mostRecent))
                    _bookPositionsOrder.Touch(mostRecent);
                var sb = new StringBuilder();
                foreach (string key in _bookPositionsOrder.Newest(_bookPositions.Keys, MaxRememberedBooks))
                    sb.AppendLine(_bookPositions[key] + "\t" + key);
                SafeFile.Write(BookPositionsPath(), sb.ToString());
            }
            catch { }
        }

        /// <summary>
        /// Keys in the order they were last used, newest first. The order is the file's line
        /// order on load, and a key moves to the front whenever it is saved.
        /// </summary>
        private sealed class RecencyOrder
        {
            private readonly List<string> _keys = new List<string>();

            private int IndexOf(string key)
            {
                return _keys.FindIndex(k => string.Equals(k, key, StringComparison.OrdinalIgnoreCase));
            }

            /// <summary>A store reloading from disk (after Clear Stored Data, too) starts over.</summary>
            public void Clear() { _keys.Clear(); }

            /// <summary>Loading: the file is already newest first, so add to the end.</summary>
            public void Append(string key)
            {
                if (IndexOf(key) < 0) _keys.Add(key);
            }

            public void Touch(string key)
            {
                int i = IndexOf(key);
                if (i >= 0) _keys.RemoveAt(i);
                _keys.Insert(0, key);
            }

            /// <summary>
            /// The live keys, newest first, at most <paramref name="cap"/>. A key the store
            /// holds but this order has never seen (added without a Touch) counts as newest
            /// rather than being dropped.
            /// </summary>
            public List<string> Newest(IEnumerable<string> live, int cap)
            {
                var liveSet = new HashSet<string>(live, StringComparer.OrdinalIgnoreCase);
                var result = new List<string>();
                foreach (string k in liveSet)
                    if (IndexOf(k) < 0) result.Add(k);
                foreach (string k in _keys)
                    if (liveSet.Contains(k)) result.Add(k);
                if (result.Count > cap) result.RemoveRange(cap, result.Count - cap);
                return result;
            }
        }

        private int RememberedBookPosition(string bookPath)
        {
            LoadBookPositions();
            if (string.IsNullOrEmpty(bookPath)) return -1;
            int at;
            if (_bookPositions.TryGetValue(bookPath, out at)) return at;
            foreach (string k in _bookPositionsOrder.Newest(_bookPositions.Keys, MaxRememberedBooks))
                if (QwenNarrator.SameBookElsewhere(k, bookPath) && _bookPositions.TryGetValue(k, out at)) return at;
            return -1;
        }

        // ---- Dictionary -----------------------------------------------------------
        //
        // Lookups are answered here rather than in the page because a dictionary worth
        // having is tens of megabytes, and marshalling that across the WebView bridge to
        // sit in the document's memory would cost more than the feature is worth. The page
        // asks for one word and gets one answer.
        //
        // dictionary.tsv / thesaurus.tsv ship beside the exe (Open English WordNet 2025+, see
        // WORDNET-LICENSE.txt). CacheDir() is checked first so a drop-in file there
        // overrides the bundled one without touching the install. TSV rather than JSON
        // because a 40 MB JSON parse on first lookup would be felt. The bundled files are
        // sorted and read on disk rather than held in memory; see Lexicon.cs.
        //
        // More dictionaries can sit in the data folder, one folder each under
        // dictionaries\ -- dictionaries\Wiktionary\dictionary.tsv, and a thesaurus.tsv if it
        // has one. File > Settings > Dictionary lists whatever is there when it opens; nothing is
        // hardcoded, so a folder someone adds is simply offered. The choice is saved with
        // the other settings; "" is the built-in one and is the default.
        private Lexicon _dictionary;
        // WordNet is a thesaurus as well as a dictionary -- a synset is a set of words that
        // mean the same thing -- so the same converter writes both files from one pass, and
        // the same loader reads them. Separate rather than merged because a reader asking
        // "what does this mean" and one asking "what else could I say" are different
        // questions, and a popover answering both at once answers neither well.
        private Lexicon _thesaurus;
        private readonly object _lexiconLock = new object();
        // What the user picked, and what _dictionary / _thesaurus currently hold. They differ
        // for the moment between a switch and the load it starts; a lookup in that moment
        // waits for the load instead of answering from the old dictionary.
        private string _loadedChoice;                    // guarded by _lexiconLock

        private string DictionariesDir() { return Path.Combine(CacheDir(), "dictionaries"); }

        /// <summary>
        /// Index the chosen dictionary off the UI thread. First lookup waits if this has
        /// not finished.
        /// </summary>
        private void StartLexiconLoad()
        {
            Task.Run(() => LoadLexicons());
        }

        private void EnsureLexiconLoaded() { LoadLexicons(); }

        private void LoadLexicons()
        {
            lock (_lexiconLock)
            {
                string want = _prefs.Dictionary ?? "";
                if (_loadedChoice == want) return;
                string dir = want.Length == 0 ? null : Path.Combine(DictionariesDir(), want);
                // All of the chosen dictionary, synonyms included: a folder without a thesaurus
                // has no synonyms, rather than borrowing the built-in ones. Its folder gone
                // (deleted, renamed): the built-in one answers.
                string[] from = dir != null && Directory.Exists(dir) ? new[] { dir } : new[] { CacheDir(), _appDir };
                _dictionary = LoadLexicon(from, "dictionary");
                _thesaurus = LoadLexicon(from, "thesaurus");
                _loadedChoice = want;
            }
        }

        /// <summary>(id, menu label) for every dictionary present; the built-in one first.</summary>
        private List<KeyValuePair<string, string>> FindDictionaries()
        {
            var found = new List<KeyValuePair<string, string>>();
            found.Add(new KeyValuePair<string, string>("", "Open English WordNet (built in)"));
            try
            {
                string root = DictionariesDir();
                if (Directory.Exists(root))
                {
                    string[] dirs = Directory.GetDirectories(root);
                    Array.Sort(dirs, StringComparer.OrdinalIgnoreCase);
                    foreach (string d in dirs)
                    {
                        if (File.Exists(Path.Combine(d, "dictionary.tsv")) || File.Exists(Path.Combine(d, "dictionary.json")))
                        {
                            string name = Path.GetFileName(d);
                            found.Add(new KeyValuePair<string, string>(name, name));
                        }
                    }
                }
            }
            catch { }
            return found;
        }

        private void OpenDictionariesFolder()
        {
            try
            {
                string root = DictionariesDir();
                Directory.CreateDirectory(root);
                Folders.Show(root);
            }
            catch (Exception ex) { LogFault("open dictionaries folder", ex); }
        }

        /// <summary>
        /// File &gt; Settings &gt; Extensions... Optional downloads, and the only thing in TypoZen that
        /// makes a network request -- while its install runs, and at no other time.
        /// </summary>
        private void ShowExtensionsDialog()
        {
            try
            {
                ExtensionsDialog.Show(DialogOwner(), CacheDir(), RefreshExtensionState, id =>
                {
                    if (id == ExtensionCatalog.KokoroId) ChooseVoice(ExtensionCatalog.DefaultVoice, "Heart");
                },
                // Not offered: no row in Extensions at all (null hides it).
                EdgeSpeechClient.Offered ? (Func<bool>)(() => OnlineVoicesUsable) : null,
                EdgeSpeechClient.Offered ? (Action<bool>)(on => SetOnlineVoicesEnabled(on)) : null);
            }
            catch (Exception ex) { LogFault("extensions dialog", ex); }
        }

        /// <summary>
        /// What is installed decides what is on the menu. An extension that is not there
        /// leaves nothing behind: the Kokoro voices hide.
        /// </summary>
        private void RefreshExtensionState()
        {
            try
            {
                string cache = CacheDir();
                Action<string, bool> show = (name, on) => ((FrameworkElement)FindElement(name)).Visibility = on ? Visibility.Visible : Visibility.Collapsed;
                bool kokoro = ExtensionCatalog.KokoroInstalled(cache), narrators = false;
                show("mKokoroMenu", kokoro);
                foreach (var n in NarratorEngine.All)
                {
                    bool have = n.Installed(cache, _appDir);
                    narrators |= have;
                    NarratorMenu(n).Visibility = have ? Visibility.Visible : Visibility.Collapsed;
                }
                foreach (string name in new[] { "mNarratorSettings", "mHelpNarration", "sepNarrTools" }) show(name, narrators);
                // Open again if it was open when TypoZen last closed.
                if (narrators && !NarrationMonitor.IsOpen && !_monitorRestored)
                {
                    _monitorRestored = true;
                    try { if (QwenNarrator.LoadSettings(cache).Monitor) SetNarrationMonitor(true); } catch { }
                }
                BuildVoiceMenus();
                // A voice that is no longer installed would leave the page trying to speak
                // with an engine that is gone, so hand it back to the Windows voices. Only
                // the chosen voice's own engine counts: Kokoro missing must not take a
                // narrator away, nor the other way round.
                var chosen = ChosenNarrator();
                if (chosen != null ? !chosen.Installed(cache, _appDir) : !kokoro) ChooseVoice(_ttsVoiceId, "Windows voice");
                // A dictionary that has just been removed is still the saved choice.
                if (!string.IsNullOrEmpty(_prefs.Dictionary)
                    && !Directory.Exists(Path.Combine(DictionariesDir(), _prefs.Dictionary)))
                {
                    SetDictionaryChoice("");
                }

                SendExtensionStateToPage();
            }
            catch (Exception ex) { LogFault("refresh extension state", ex); }
        }

        /// <summary>
        /// Tells the page where the speech engine lives, or that there is none. Without
        /// this the page has no reason to load anything, which is why an uninstalled
        /// TypoZen never touches the engine at launch.
        /// </summary>
        private void SendExtensionStateToPage()
        {
            try
            {
                string cache = CacheDir();
                if (!ExtensionCatalog.KokoroInstalled(cache)) { SendMsg("cmd:kokoro_extension:none"); return; }
                SendMsg("cmd:kokoro_extension:" + ExtensionCatalog.KokoroUrlBase
                        + "|" + ExtensionCatalog.ModelRepoId
                        + "|" + ExtensionCatalog.KokoroModelName(cache));
            }
            catch { }
        }

        private void SetDictionaryChoice(string id)
        {
            _prefs.Dictionary = id ?? "";
            Task.Run(() => LoadLexicons());
            if (!_applyingRestoredSettings) SaveWindowState();
        }

        /// <summary>Read "&lt;stem&gt;.tsv" or "&lt;stem&gt;.json" from the first folder that has it.</summary>
        private static Lexicon LoadLexicon(string[] dirs, string stem)
        {
            foreach (string dir in dirs)
            {
                foreach (string name in new[] { stem + ".tsv", stem + ".json" })
                {
                    string path;
                    try { path = Path.Combine(dir, name); } catch { continue; }
                    Lexicon lex = Lexicon.Open(path);
                    if (lex != null) return lex;
                }
            }
            return null;
        }

        /// <summary>
        /// Check a block of text the page is painting. Offsets are in the same string
        /// the page walked from its text nodes, so the wavy underline lands on the word.
        /// </summary>
        private void HandleSpellCheck(string body)
        {
            if (_nativeSurfaceVisible) return;
            int nl = body.IndexOf('\n');
            string id = nl < 0 ? body : body.Substring(0, nl);
            string text = nl < 0 ? "" : body.Substring(nl + 1);
            // On the spelling thread, never this one: a check can take seconds, and here it
            // froze the whole window (SpellCheck.cs). The answer comes back to this thread.
            var perfSw = System.Diagnostics.Stopwatch.StartNew();
            WindowsSpell.CheckAsync(text, (available, lastError, hits) =>
            {
                Program.PerfMark("spell host " + id + ": " + text.Length + " chars, " +
                    (hits == null ? "dropped" : hits.Length + " hits") + ", " + perfSw.ElapsedMilliseconds + " ms queued+checked");
                var sb = new StringBuilder();
                if (hits == null)
                {
                    // Dropped by the page before it started (spell_drop:): say so, no check.
                    string skipped = "spell_hits:" + id + "\tdropped";
                    Dispatcher.BeginInvoke(new Action(() => { try { SendMsg(skipped); } catch { } }));
                    return;
                }
                sb.Append("spell_hits:").Append(id).Append('\t').Append(available ? "1" : "0");
                if (!available && !string.IsNullOrEmpty(lastError))
                    sb.Append('\t').Append(lastError.Replace('\n', ' ').Replace('\t', ' '));
                if (available)
                {
                    // Cut short at the cap: the page trusts the answer only up to the last hit.
                    if (hits.Length >= WindowsSpell.MaxHits) sb.Append("\tcapped");
                    foreach (var h in hits)
                    {
                        sb.Append('\n')
                            .Append(h.Start).Append('\t')
                            .Append(h.Length).Append('\t')
                            .Append((h.Word ?? "").Replace('\t', ' ').Replace('\n', ' '))
                            .Append('\t');
                    }
                }
                string reply = sb.ToString();
                byte late; _spellDropped.TryRemove(id, out late);   // dropped after it had started
                Dispatcher.BeginInvoke(new Action(() => { try { SendMsg(reply); } catch { } }));
            }, () => { byte gone; return !_spellDropped.TryRemove(id, out gone); });
        }

        /// <summary>
        /// Checks the page no longer needs (spell_drop:<id>): set on the UI thread, read on the
        /// spelling thread just before each check starts.
        /// </summary>
        private readonly System.Collections.Concurrent.ConcurrentDictionary<string, byte> _spellDropped =
            new System.Collections.Concurrent.ConcurrentDictionary<string, byte>();

        /// <summary>Suggestions for the one word the reader selected (spell_suggest:).</summary>
        private void HandleSpellSuggest(string word)
        {
            if (_nativeSurfaceVisible) return;
            word = (word ?? "").Replace('\t', ' ').Replace('\n', ' ').Trim();
            if (word.Length == 0) return;
            string w = word;
            WindowsSpell.SuggestAsync(w, sugg =>
            {
                string reply = "spell_suggestions:" + w + "\t" + string.Join("|", sugg ?? new string[0]);
                Dispatcher.BeginInvoke(new Action(() => { try { SendMsg(reply); } catch { } }));
            });
        }

        /// <summary>One word in, one definition out. Empty when there is nothing to look in.</summary>
        private void AnswerDefinition(string word)
        {
            EnsureLexiconLoaded();
            string def = "";
            // Set when the entry was "@run": an irregular form ("ran", "mice", "went") that
            // no suffix rule can reduce, pointing at the word it is a form of. The
            // thesaurus has no such lines and is asked about the target instead.
            string lemma = null;
            // The word the definition actually belongs to -- the selection itself, one of
            // its stems, or a redirect target. Synonyms must come from the same word.
            string answered = null;
            if (_dictionary != null && !string.IsNullOrEmpty(word))
            {
                // A reader selects the word as it appears on the page, which is inflected
                // far more often than not. Trying the obvious reductions is the difference
                // between a dictionary that answers and one that shrugs at "walking".
                foreach (string key in WordAndStems(word))
                {
                    string found;
                    if (!_dictionary.TryGetValue(key, out found)) continue;
                    if (found.StartsWith("@", StringComparison.Ordinal))
                    {
                        foreach (string target in found.Substring(1).Split('|'))
                        {
                            string t = target.Trim(), d;
                            if (t.Length > 0 && _dictionary.TryGetValue(t, out d)
                                && !d.StartsWith("@", StringComparison.Ordinal))
                            {
                                def = d; lemma = t; break;
                            }
                        }
                        if (lemma == null) continue;
                        answered = lemma;
                    }
                    else { def = found; answered = key; }
                    break;
                }
            }
            // "definition:<installed>	<word>	<definition>	<synonyms>". Both in one reply
            // because both come from one lookup, and the page decides what to show.
            string syn = "";
            if (_thesaurus != null && !string.IsNullOrEmpty(word))
            {
                // Only the word that was defined. Trying further stems here paired
                // Wiktionary's "compositing" (image construction) with the synonyms of
                // "composite" (asteracean, the daisy family). With no definition at all,
                // synonyms alone are still worth finding, so the stems are tried then.
                bool hit = false;
                foreach (string key in answered != null ? new[] { answered } : WordAndStems(word))
                {
                    if (_thesaurus.TryGetValue(key, out syn)) { hit = true; break; }
                }
                if (!hit) syn = "";
            }
            // Fifth field: the word the answer is actually for, when it is not the one
            // selected ("compositing" answered as "composite"), so the page can say so.
            string via = answered != null && !string.Equals(answered, word, StringComparison.OrdinalIgnoreCase)
                ? answered : "";
            // A dictionary line may carry a pronunciation as a third column
            // (word <TAB> senses <TAB> pronunciation); the built-in one has none. Sixth field.
            string say = "";
            int tab = (def ?? "").IndexOf('\t');
            if (tab >= 0) { say = def.Substring(tab + 1).Trim(); def = def.Substring(0, tab).Trim(); }
            SendMsg("definition:" + (_dictionary != null ? "1" : "0") + "	" + word
                + "	" + (def ?? "") + "	" + (syn ?? "") + "	" + via + "	" + say);
        }

        private static IEnumerable<string> WordAndStems(string w)
        {
            yield return w;
            foreach (string s in WordStems(w)) yield return s;
        }

        private static IEnumerable<string> WordStems(string w)
        {
            if (w.Length > 4 && w.EndsWith("ies", StringComparison.OrdinalIgnoreCase))
                yield return w.Substring(0, w.Length - 3) + "y";
            if (w.Length > 3 && w.EndsWith("s", StringComparison.OrdinalIgnoreCase))
                yield return w.Substring(0, w.Length - 1);
            if (w.Length > 4 && w.EndsWith("es", StringComparison.OrdinalIgnoreCase))
                yield return w.Substring(0, w.Length - 2);
            if (w.Length > 4 && w.EndsWith("ed", StringComparison.OrdinalIgnoreCase))
            {
                yield return w.Substring(0, w.Length - 2);
                yield return w.Substring(0, w.Length - 1);
            }
            if (w.Length > 5 && w.EndsWith("ing", StringComparison.OrdinalIgnoreCase))
            {
                yield return w.Substring(0, w.Length - 3);
                yield return w.Substring(0, w.Length - 3) + "e";
            }
            if (w.Length > 4 && w.EndsWith("ly", StringComparison.OrdinalIgnoreCase))
                yield return w.Substring(0, w.Length - 2);
        }

        // ---- Bookmarks ------------------------------------------------------------
        //
        // The host is a keyed blob store and deliberately nothing more. A mark is a block
        // index, a fingerprint of the text it was set on, and a name -- all of which are
        // the page's business, because the page is what has a document model and knows how
        // to resolve one against the other. Serialising here as well would be a second
        // implementation of a format with one owner, and the two would drift.
        //
        // So one line per document, exactly the shape book_positions.txt already uses, and
        // capped by document for the same reason: an unbounded file keyed by every path
        // ever opened is a slow leak. Marks *within* a document are not capped -- a limit
        // on how many places you may mark in a book is a limit on how carefully you are
        // allowed to read it.
        // 64 until 2026-09-25, with the same arbitrary eviction as reading positions --
        // and these are marks the reader made. See RecencyOrder.
        private const int MaxBookmarkDocs = 5000;
        private Dictionary<string, string> _bookmarks;
        private readonly RecencyOrder _bookmarksOrder = new RecencyOrder();

        private void LoadBookmarks()
        {
            if (_bookmarks != null) return;
            _bookmarks = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            _bookmarksOrder.Clear();
            try
            {
                string path = BookmarksPath();
                if (!File.Exists(path)) return;
                foreach (string line in File.ReadAllLines(path))
                {
                    // "<path>\t<payload>" — path first here, unlike book_positions, because
                    // the payload is the variable-length part and a split on the first tab
                    // must not be able to land inside it.
                    int tab = line.IndexOf('\t');
                    if (tab <= 0) continue;
                    string docPath = line.Substring(0, tab);
                    string payload = line.Substring(tab + 1);
                    if (docPath.Length == 0 || _bookmarks.ContainsKey(docPath)) continue;
                    _bookmarks[docPath] = payload;
                    _bookmarksOrder.Append(docPath);
                    if (_bookmarks.Count >= MaxBookmarkDocs) break;
                }
            }
            catch { }
        }

        private void SaveBookmarks(string mostRecent)
        {
            try
            {
                LoadBookmarks();
                if (!string.IsNullOrEmpty(mostRecent) && _bookmarks.ContainsKey(mostRecent))
                    _bookmarksOrder.Touch(mostRecent);
                var sb = new StringBuilder();
                foreach (string key in _bookmarksOrder.Newest(_bookmarks.Keys, MaxBookmarkDocs))
                    sb.AppendLine(key + "\t" + _bookmarks[key]);
                SafeFile.Write(BookmarksPath(), sb.ToString());
            }
            catch { }
        }

        private string RememberedBookmarks(string docPath)
        {
            LoadBookmarks();
            if (string.IsNullOrEmpty(docPath)) return "";
            string payload;
            if (_bookmarks.TryGetValue(docPath, out payload))
                return payload ?? "";
            foreach (string k in _bookmarksOrder.Newest(_bookmarks.Keys, MaxBookmarkDocs))
                if (QwenNarrator.SameBookElsewhere(k, docPath) && _bookmarks.TryGetValue(k, out payload))
                    return payload ?? "";
            return "";
        }

        private void RememberBookmarks(string docPath, string payload)
        {
            // Marks made in privacy mode live for the session and are not written.
            if (SuppressDocumentTraces()) return;
            if (string.IsNullOrEmpty(docPath)) return;
            LoadBookmarks();
            payload = payload ?? "";
            // A newline would break the one-line-per-document format outright; the page
            // does not send one, and this is the place that must not depend on that.
            payload = payload.Replace("\r", "").Replace("\n", "");
            string had;
            if (_bookmarks.TryGetValue(docPath, out had) && had == payload) return;
            if (payload.Length > 0) _bookmarks[docPath] = payload;
            else
            {
                // Cleared. If another copy of this book has marks, keep an empty entry so
                // the read fallback does not hand them back on the next open.
                bool copyHasMarks = false;
                foreach (string k in _bookmarks.Keys)
                    if (QwenNarrator.SameBookElsewhere(k, docPath) && !string.IsNullOrEmpty(_bookmarks[k])) { copyHasMarks = true; break; }
                if (copyHasMarks) _bookmarks[docPath] = "";
                else _bookmarks.Remove(docPath);
            }
            SaveBookmarks(payload.Length == 0 ? null : docPath);
        }

        /// <summary>Hand a document's marks to the page, or an empty list if it has none.</summary>
        private void SendBookmarksForCurrentDocument()
        {
            string p = _currentFilePath;
            string payload = "";
            if (!string.IsNullOrEmpty(p))
            {
                try { payload = RememberedBookmarks(Path.GetFullPath(p)); } catch { }
            }
            SendMsg("marks_load:" + payload);
        }

        private void RememberBookPosition(string bookPath, int block)
        {
            if (SuppressDocumentTraces()) return;
            if (string.IsNullOrEmpty(bookPath) || block < 0) return;
            LoadBookPositions();
            int had;
            if (_bookPositions.TryGetValue(bookPath, out had) && had == block) return;
            _bookPositions[bookPath] = block;
            SaveBookPositions(bookPath);
        }

        /// <summary>Number of NUL (U+0000) characters in <paramref name="s"/>.</summary>
        private static int CountNulChars(string s)
        {
            if (string.IsNullOrEmpty(s)) return 0;
            int n = 0;
            for (int i = 0; i < s.Length; i++) if (s[i] == '\0') n++;
            return n;
        }

        /// <summary>
        /// Remove NUL characters. The page bridge (PostWebMessageAsString) is null-terminated,
        /// so a NUL in a document silently cut off everything after it in the editor.
        /// </summary>
        private static string StripNulChars(string s)
        {
            if (string.IsNullOrEmpty(s) || s.IndexOf('\0') < 0) return s ?? "";
            return s.Replace("\0", "");
        }

        /// <summary>
        /// Revert a dirty tab after the user chose "No" on close — so session restore
        /// does not resurrect edits they explicitly discarded.
        /// </summary>
        private void DiscardTabEdits(DocTab tab)
        {
            if (tab == null) return;
            if (IsPdfTab(tab)) { DiscardPdfEdits(tab); return; }
            DropRecovery(tab);
            if (!string.IsNullOrEmpty(tab.FilePath) && File.Exists(tab.FilePath))
            {
                try
                {
                    LoadTabFromDisk(tab);
                    return;
                }
                catch { }
            }
            tab.Content = "";
            tab.IsDirty = false;
        }

        /// <summary>
        /// Record what the file on disk looked like after a load or save, so a later
        /// check can tell "OneDrive touched mtime" from "git wrote new bytes".
        /// </summary>
        private void StampTabDisk(DocTab tab, string path, string diskText)
        {
            if (tab == null) return;
            tab.DiskConflict = false;
            tab.DiskFingerprint = ContentFingerprint(diskText ?? "");
            if (string.IsNullOrEmpty(path) || !File.Exists(path))
            {
                tab.DiskWriteTimeUtc = DateTime.MinValue;
                tab.DiskLength = -1;
                return;
            }
            try
            {
                var fi = new FileInfo(path);
                tab.DiskWriteTimeUtc = fi.LastWriteTimeUtc;
                tab.DiskLength = fi.Length;
            }
            catch
            {
                tab.DiskWriteTimeUtc = DateTime.MinValue;
                tab.DiskLength = -1;
            }
        }

        private void StampTabDiskFromPath(DocTab tab, string path)
        {
            if (tab == null) return;
            if (string.IsNullOrEmpty(path) || !File.Exists(path))
            {
                StampTabDisk(tab, path, "");
                return;
            }
            try
            {
                string enc;
                string text = ReadTextFileDetect(path, out enc);
                StampTabDisk(tab, path, text);
                // Unsaved text restored at launch: saving still has to know what the file is.
                tab.SourceEncoding = enc;
            }
            catch
            {
                StampTabDisk(tab, path, "");
            }
        }

        private static bool IsEngineDiskTab(DocTab tab)
        {
            if (tab == null || string.IsNullOrEmpty(tab.FilePath)) return false;
            if (tab.Kind == DocKind.Book || tab.Kind == DocKind.Native) return false;
            if (IsBookPath(tab.FilePath)) return false;
            // A PDF has no text stamp to compare, so it always looked changed: coming back to
            // the window reloaded it, which stopped Read Aloud and an export mid-page.
            if (tab.Kind == DocKind.Pdf || IsPdfPath(tab.FilePath)) return false;
            return true;
        }

        /// <summary>
        /// Fast path: length and write-time still match the stamp. 2 s slop covers FAT
        /// resolution and OneDrive restamping a file it did not rewrite.
        /// </summary>
        private static bool DiskStampMatches(DocTab tab, FileInfo fi)
        {
            if (tab == null || fi == null || tab.DiskLength < 0) return false;
            if (fi.Length != tab.DiskLength) return false;
            return Math.Abs((fi.LastWriteTimeUtc - tab.DiskWriteTimeUtc).TotalSeconds) < 2.0;
        }

        /// <summary>
        /// True when the file's text is not the text we last loaded or saved.
        /// OneDrive mtime-only noise is restamped and returns false.
        /// </summary>
        private bool EngineDiskTextChanged(DocTab tab, string path, out string diskText, out string encodingName)
        {
            diskText = null;
            encodingName = null;
            if (!IsEngineDiskTab(tab) || string.IsNullOrEmpty(path)) return false;
            if (!File.Exists(path)) return false;
            FileInfo fi;
            try { fi = new FileInfo(path); }
            catch { return false; }
            if (DiskStampMatches(tab, fi)) return false;
            try
            {
                diskText = ReadTextFileDetect(path, out encodingName);
            }
            catch { return false; }
            if (ContentFingerprint(diskText ?? "") == tab.DiskFingerprint)
            {
                StampTabDisk(tab, path, diskText);
                return false;
            }
            return true;
        }

        /// <summary>
        /// TYPOZEN_DISK_PROMPT=Yes|No|Cancel answers the disk-changed MessageBox without
        /// showing it. A real MessageBox pumps the UI thread, so a *-app.mjs suite cannot
        /// click it over DevTools and the run hangs. Invalid / unset = no stub.
        /// </summary>
        private static bool TryDiskPromptStub(out WinForms.DialogResult result)
        {
            result = WinForms.DialogResult.None;
            // --debug only. Without this the variable steers a shipped build: it answers
            // disk-conflict prompts unattended, and through TrySaveAsStub it makes Save As
            // -- and therefore saving an untitled document, and Export Book As -- return
            // false with no dialog and no message. Silently doing nothing when asked to
            // save is the worst failure this app has. *-app.mjs suites all launch with
            // --debug, so nothing under test loses the stub.
            if (!Program.DebugLogEnabled) return false;
            string raw = Environment.GetEnvironmentVariable("TYPOZEN_DISK_PROMPT");
            if (string.IsNullOrWhiteSpace(raw)) return false;
            switch (raw.Trim().ToLowerInvariant())
            {
                case "yes": result = WinForms.DialogResult.Yes; return true;
                case "no": result = WinForms.DialogResult.No; return true;
                case "cancel": result = WinForms.DialogResult.Cancel; return true;
                default: return false;
            }
        }

        /// <summary>
        /// TYPOZEN_SAVE_AS_PATH supplies a Save As target. When the disk prompt is stubbed
        /// and this is unset, Save As is treated as cancelled so the suite cannot hang on
        /// SaveFileDialog. Returns true if the dialog should not be shown (empty path = cancel).
        /// </summary>
        private static bool TrySaveAsStub(out string path)
        {
            path = null;
            if (!Program.DebugLogEnabled) return false;   // see TryDiskPromptStub
            string raw = Environment.GetEnvironmentVariable("TYPOZEN_SAVE_AS_PATH");
            if (!string.IsNullOrWhiteSpace(raw))
            {
                path = raw.Trim();
                return true;
            }
            WinForms.DialogResult unused;
            if (TryDiskPromptStub(out unused)) return true;
            return false;
        }

        private void Window_Activated(object sender, EventArgs e)
        {
            // A menu closed while a dialog had the window. The caret return waited.
            if (_returnEditorFocusPending)
                Dispatcher.BeginInvoke(new Action(TryReturnEditorFocus), DispatcherPriority.ContextIdle);
            if (!_editorReady || _tabOpInProgress || _diskCheckBusy) return;
            CheckAllEngineTabsDisk();
        }

        /// <summary>
        /// Background dirty tabs only raise DiskConflict; the prompt waits until
        /// that tab is shown. Clean tabs reload without asking.
        /// </summary>
        private void CheckAllEngineTabsDisk()
        {
            if (_diskCheckBusy) return;
            for (int i = 0; i < _tabs.Count; i++)
            {
                var tab = _tabs[i];
                if (!IsEngineDiskTab(tab)) continue;
                bool prompt = (i == _activeTabIndex);
                CheckEngineTabDisk(tab, prompt);
            }
        }

        private void CheckEngineTabDisk(DocTab tab, bool canPrompt)
        {
            if (tab == null) return;
            if (_tabOpInProgress || _diskCheckBusy) return;
            if (!IsEngineDiskTab(tab)) return;
            if (DateTime.UtcNow < _ignoreDiskWatchUntil) return;

            string path = tab.FilePath;
            string diskText;
            string encodingName;
            if (!EngineDiskTextChanged(tab, path, out diskText, out encodingName))
            {
                tab.DiskConflict = false;
                return;
            }

            bool active = (ActiveTab() != null
                && ActiveTab() == tab);
            bool looksClean = !tab.IsDirty && !(active && _isDirty);

            // Host dirty flags lag the page (stats 150 ms; typing ping is best-effort).
            // Silent-reload of the active tab without a live pull can throw away a
            // keystroke if disk also changed in that window. Same reason close reads
            // getDocumentStateTagged instead of trusting the flag.
            if (looksClean && active)
            {
                _diskCheckBusy = true;
                try
                {
                    bool synced = SyncActiveTabFromEditor(allowStaleIfClean: false, timeoutMs: 3000);
                    if (!synced || tab.IsDirty || _isDirty)
                        looksClean = false;
                }
                finally { _diskCheckBusy = false; }
            }

            if (looksClean)
            {
                ReloadEngineTabFromDisk(tab, diskText, encodingName);
                return;
            }

            tab.DiskConflict = true;
            if (!canPrompt) return;
            PromptDiskNewer(tab, diskText, encodingName);
        }

        private void PromptDiskNewer(DocTab tab, string diskText, string encodingName)
        {
            if (tab == null) return;
            WinForms.DialogResult choice;
            if (!TryDiskPromptStub(out choice))
            {
                choice = ThemedPrompt.ShowChoices(
                    "This file has changed on disk:\n\n" +
                    Path.GetFileName(tab.FilePath) + "\n\n" +
                    "Keeping edits lets your next Save overwrite the file on disk.",
                    "File changed on disk",
                    "Reload from disk", "Keep editing", "Save as...",
                    WinForms.MessageBoxDefaultButton.Button2,
                    destructive: true,
                    escapeResult: WinForms.DialogResult.No);
            }
            _diskCheckBusy = true;
            try
            {
                if (choice == WinForms.DialogResult.Yes)
                    ReloadEngineTabFromDisk(tab, diskText, encodingName);
                else if (choice == WinForms.DialogResult.No)
                    StampTabDisk(tab, tab.FilePath, diskText); // accept; don't nag until another change
                else
                    SaveTabNow(tab, true);
            }
            finally
            {
                _diskCheckBusy = false;
                tab.DiskConflict = false;
            }
        }

        private void QueueDiskPathCheck(string path)
        {
            if (string.IsNullOrEmpty(path)) return;
            if (DateTime.UtcNow < _ignoreDiskWatchUntil) return;
            try { path = Path.GetFullPath(path); } catch { return; }
            _pendingDiskChecks.Add(path);
            if (_diskDebounceTimer == null)
            {
                _diskDebounceTimer = new DispatcherTimer
                {
                    Interval = TimeSpan.FromMilliseconds(400)
                };
                _diskDebounceTimer.Tick += (s, e) =>
                {
                    _diskDebounceTimer.Stop();
                    var pending = new List<string>(_pendingDiskChecks);
                    _pendingDiskChecks.Clear();
                    for (int i = 0; i < pending.Count; i++)
                    {
                        string p = pending[i];
                        for (int t = 0; t < _tabs.Count; t++)
                        {
                            var tab = _tabs[t];
                            if (!IsEngineDiskTab(tab)) continue;
                            if (!string.Equals(Path.GetFullPath(tab.FilePath), p, StringComparison.OrdinalIgnoreCase))
                                continue;
                            CheckEngineTabDisk(tab, t == _activeTabIndex);
                        }
                    }
                };
            }
            _diskDebounceTimer.Stop();
            _diskDebounceTimer.Start();
        }

        private void SyncDiskWatchers()
        {
            var want = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < _tabs.Count; i++)
            {
                var tab = _tabs[i];
                if (!IsEngineDiskTab(tab) || !File.Exists(tab.FilePath)) continue;
                try
                {
                    string dir = Path.GetDirectoryName(Path.GetFullPath(tab.FilePath));
                    if (!string.IsNullOrEmpty(dir)) want.Add(dir);
                }
                catch { }
            }
            var drop = new List<string>();
            foreach (var kv in _diskWatchers)
            {
                if (!want.Contains(kv.Key)) drop.Add(kv.Key);
            }
            for (int i = 0; i < drop.Count; i++)
            {
                try { _diskWatchers[drop[i]].Dispose(); } catch { }
                _diskWatchers.Remove(drop[i]);
            }
            foreach (string dir in want)
            {
                if (_diskWatchers.ContainsKey(dir)) continue;
                if (!Directory.Exists(dir)) continue;
                try
                {
                    var w = new FileSystemWatcher(dir);
                    w.NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.FileName;
                    w.IncludeSubdirectories = false;
                    FileSystemEventHandler onEvt = (s, e) =>
                    {
                        string full = e.FullPath;
                        try
                        {
                            Dispatcher.BeginInvoke(new Action(() => QueueDiskPathCheck(full)),
                                DispatcherPriority.Background);
                        }
                        catch { }
                    };
                    w.Changed += onEvt;
                    w.Created += onEvt;
                    w.Renamed += (s, e) =>
                    {
                        try
                        {
                            Dispatcher.BeginInvoke(new Action(() =>
                            {
                                QueueDiskPathCheck(e.FullPath);
                                QueueDiskPathCheck(e.OldFullPath);
                            }), DispatcherPriority.Background);
                        }
                        catch { }
                    };
                    w.EnableRaisingEvents = true;
                    _diskWatchers[dir] = w;
                }
                catch { }
            }
        }

        private void DisposeDiskWatchers()
        {
            try { if (_diskDebounceTimer != null) _diskDebounceTimer.Stop(); } catch { }
            foreach (var kv in _diskWatchers)
            {
                try { kv.Value.Dispose(); } catch { }
            }
            _diskWatchers.Clear();
            _pendingDiskChecks.Clear();
        }

        /// <summary>
        /// Snapshot open tabs for next launch (Notepad-style). Clean on-disk files store
        /// path only; dirty and untitled tabs store buffer bodies under session_bodies/.
        /// Bodies are written before the index and orphans are removed only after the
        /// index is committed — never wipe the body dir first (crash mid-persist used
        /// to lose every unsaved buffer).
        /// </summary>
        private class TabBodyWriteInfo
        {
            public string BodyName;
            public string Content;
        }

        private readonly object _sessionWriteLock = new object();

        private void PersistTabSession(bool runAsync = false)
        {
            if (_restoringTabs) return;
            if (Program.DocumentStateSuspect) return;
            
            if (SuppressDocumentTraces())
            {
                Action deleteAct = () => { lock(_sessionWriteLock) { try { File.Delete(TabSessionPath()); } catch { } } };
                if (runAsync) System.Threading.Tasks.Task.Run(deleteAct);
                else deleteAct();
                return;
            }

            try
            {
                EnsureAtLeastOneTab();
                string cache = CacheDir();
                string bodyDir = TabSessionBodiesDir();
                string sessionPath = TabSessionPath();

                bool restoreContent = _prefs.SessionBodies;
                int n = Math.Min(_tabs.Count, MaxSessionTabs);
                int active = _activeTabIndex;
                if (active < 0) active = 0;
                if (active >= n) active = Math.Max(0, n - 1);

                var sb = new StringBuilder();
                sb.AppendLine("TZTABS1");
                sb.AppendLine("active=" + active);
                sb.AppendLine("count=" + n);
                sb.AppendLine();

                var writes = new List<TabBodyWriteInfo>();
                var keepBodies = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                for (int i = 0; i < n; i++)
                {
                    var tab = _tabs[i];
                    string path = tab.FilePath ?? "";
                    bool dirty = tab.IsDirty;
                    
                    sb.AppendLine("[tab " + i + "]");
                    sb.AppendLine("path=" + path);
                    sb.AppendLine("key=" + tab.Key);
                    sb.AppendLine("dirty=" + (dirty ? "1" : "0"));
                    sb.AppendLine("kind=" + DocKindToken(tab));
                    sb.AppendLine("le=" + ((tab.LineEnding == "\r\n") ? "crlf" : (tab.LineEnding == "\r") ? "cr" : "lf"));
                    sb.AppendLine("trail=" + EncodeTrailToken(tab.TrailingNewlines ?? ""));
                    // So a restored book's tab shows its title before the book is reopened.
                    if (!string.IsNullOrWhiteSpace(tab.BookTitle))
                        sb.AppendLine("title=" + tab.BookTitle.Replace("\r", " ").Replace("\n", " "));
                    sb.AppendLine("resume=" + tab.ResumeBlock);
                    sb.AppendLine("cols=" + tab.Columns);
                    sb.AppendLine("scroll=" + (tab.Scroll ?? ""));
                    sb.AppendLine("mode=" + (tab.ViewMode ?? ""));

                    bool needBody = dirty || string.IsNullOrEmpty(path) || !File.Exists(path);
                    if (IsReadOnlyTab(tab)) needBody = false;

                    if (restoreContent && needBody)
                    {
                        string bodyName = "t" + i + ".md";
                        writes.Add(new TabBodyWriteInfo { BodyName = bodyName, Content = tab.Content ?? "" });
                        keepBodies.Add(bodyName);
                        sb.AppendLine("body=" + bodyName);
                    }
                    else
                    {
                        sb.AppendLine("body=");
                    }
                    sb.AppendLine();
                }

                string indexText = sb.ToString();

                Action writeAct = () =>
                {
                    lock (_sessionWriteLock)
                    {
                        try
                        {
                            if (!Directory.Exists(cache)) Directory.CreateDirectory(cache);

                            if (!restoreContent)
                            {
                                SafeFile.Write(sessionPath, indexText);
                                if (Directory.Exists(bodyDir))
                                {
                                    try
                                    {
                                        foreach (string f in Directory.GetFiles(bodyDir))
                                            try { File.Delete(f); } catch { }
                                        Directory.Delete(bodyDir);
                                    }
                                    catch { }
                                }
                                return;
                            }

                            if (!Directory.Exists(bodyDir)) Directory.CreateDirectory(bodyDir);

                            foreach (var w in writes)
                            {
                                SafeFile.Write(Path.Combine(bodyDir, w.BodyName), w.Content);
                            }

                            SafeFile.Write(sessionPath, indexText);
                            
                            Dispatcher.BeginInvoke(new Action(() => { _sessionPersistFailNotified = false; }));

                            try
                            {
                                foreach (string f in Directory.GetFiles(bodyDir))
                                {
                                    string name = Path.GetFileName(f);
                                    if (name != null && !keepBodies.Contains(name))
                                    {
                                        try { File.Delete(f); } catch { }
                                    }
                                }
                            }
                            catch { }
                        }
                        catch (Exception ex)
                        {
                            Dispatcher.BeginInvoke(new Action(() => {
                                LogFault("PersistTabSession", ex);
                                NotifyPersistFailedOnce("Could not save the session",
                                    "TypoZen could not write the tab session to disk.\n\n" +
                                    ex.Message, ref _sessionPersistFailNotified);
                            }));
                        }
                    }
                };

                if (runAsync) System.Threading.Tasks.Task.Run(writeAct);
                else writeAct();
            }
            catch (Exception ex)
            {
                LogFault("PersistTabSession", ex);
                NotifyPersistFailedOnce("Could not save the session",
                    "TypoZen could not write the tab session to disk.\n\n" +
                    ex.Message, ref _sessionPersistFailNotified);
            }
        }

        private void LogFault(string where, Exception ex) { Program.LogFault(where, ex); }

        private void NotifyPersistFailedOnce(string title, string body, ref bool onceFlag)
        {
            if (onceFlag) return;
            onceFlag = true;
            try
            {
                ThemedPrompt.Show(body, title,
                    WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Warning);
            }
            catch { }
        }

        private static string EncodeTrailToken(string trailing)
        {
            if (string.IsNullOrEmpty(trailing)) return "none";
            if (trailing == "\n") return "lf";
            if (trailing == "\r\n") return "crlf";
            if (trailing == "\n\n") return "lf2";
            // Fallback: length of trailing newlines only
            return "n" + trailing.Length;
        }

        private static string DecodeTrailToken(string token)
        {
            if (string.IsNullOrEmpty(token) || token == "none") return "";
            if (token == "lf") return "\n";
            if (token == "crlf") return "\r\n";
            if (token == "lf2") return "\n\n";
            if (token.Length > 1 && token[0] == 'n')
            {
                int n;
                if (int.TryParse(token.Substring(1), out n) && n > 0 && n < 20)
                    return new string('\n', n);
            }
            return "\n";
        }

        /// <summary>
        /// Rebuild _tabs from the last session file. Returns true if at least one tab
        /// was restored (caller should not also open lastFilePath alone).
        /// </summary>
        private bool TryRestoreTabSession()
        {
            try
            {
                string path = TabSessionPath();
                if (!File.Exists(path)) return false;
                string text = File.ReadAllText(path, Encoding.UTF8);
                if (string.IsNullOrEmpty(text) || !text.StartsWith("TZTABS1", StringComparison.Ordinal)) return false;

                string bodyDir = TabSessionBodiesDir();
                int active = 0;
                int count = 0;
                var lines = text.Replace("\r\n", "\n").Split('\n');
                for (int i = 0; i < lines.Length; i++)
                {
                    string line = lines[i].TrimEnd();
                    if (line.StartsWith("active=", StringComparison.Ordinal)) int.TryParse(line.Substring(7), out active);
                    else if (line.StartsWith("count=", StringComparison.Ordinal)) int.TryParse(line.Substring(6), out count);
                }
                if (count <= 0) return false;
                if (count > MaxSessionTabs) count = MaxSessionTabs;

                var restored = new List<DocTab>();
                for (int t = 0; t < count; t++)
                {
                    string prefix = "[tab " + t + "]";
                    int start = -1;
                    for (int i = 0; i < lines.Length; i++)
                    {
                        if (lines[i].Trim() == prefix) { start = i + 1; break; }
                    }
                    if (start < 0) continue;

                    string tabPath = "";
                    bool dirty = false;
                    string le = "lf";
                    string trailTok = "lf";
                    string bodyName = "";
                    string kindTok = "";
                    string modeTok = "";
                    int resumeBlock = 0;
                    int cols = 0;
                    string scrollTok = "";
                    string bookTitle = "";
                    string tabKey = "";
                    for (int i = start; i < lines.Length; i++)
                    {
                        string line = lines[i].TrimEnd();
                        if (line.StartsWith("[tab ", StringComparison.Ordinal)) break;
                        if (line.StartsWith("path=", StringComparison.Ordinal)) tabPath = line.Substring(5);
                        else if (line.StartsWith("dirty=", StringComparison.Ordinal)) dirty = line.Substring(6) == "1";
                        else if (line.StartsWith("kind=", StringComparison.Ordinal)) kindTok = line.Substring(5);
                        else if (line.StartsWith("le=", StringComparison.Ordinal)) le = line.Substring(3);
                        else if (line.StartsWith("trail=", StringComparison.Ordinal)) trailTok = line.Substring(6);
                        else if (line.StartsWith("resume=", StringComparison.Ordinal)) int.TryParse(line.Substring(7), out resumeBlock);
                        else if (line.StartsWith("cols=", StringComparison.Ordinal)) int.TryParse(line.Substring(5), out cols);
                        else if (line.StartsWith("scroll=", StringComparison.Ordinal)) scrollTok = line.Substring(7).Trim();
                        else if (line.StartsWith("mode=", StringComparison.Ordinal)) modeTok = line.Substring(5).Trim();
                        else if (line.StartsWith("body=", StringComparison.Ordinal)) bodyName = line.Substring(5);
                        else if (line.StartsWith("title=", StringComparison.Ordinal)) bookTitle = line.Substring(6).Trim();
                        else if (line.StartsWith("key=", StringComparison.Ordinal)) tabKey = line.Substring(4).Trim();
                    }

                    var tab = new DocTab
                    {
                        Id = _nextTabId++,
                        FilePath = string.IsNullOrWhiteSpace(tabPath) ? null : tabPath,
                        LineEnding = (le == "crlf") ? "\r\n" : (le == "cr") ? "\r" : "\n",
                        TrailingNewlines = DecodeTrailToken(trailTok),
                        IsDirty = dirty,
                        ResumeBlock = resumeBlock,
                        // A session written before this field existed says nothing, which is
                        // 0 and means "no choice recorded" -- not "one column".
                        Columns = (cols == 2) ? 2 : (cols == 1 ? 1 : 0),
                        Scroll = (scrollTok == "pagination" || scrollTok == "scroll") ? scrollTok : "",
                        ViewMode = NormalizeTabViewMode(modeTok),
                        BookTitle = bookTitle
                    };
                    if (IsTabKey(tabKey)) tab.Key = tabKey;
                    // Library is now a pinned toggle on the left of the tab strip, not a tab.
                    // Ignore any legacy "library" lines from older sessions.
                    if (string.Equals(kindTok, "library", StringComparison.OrdinalIgnoreCase))
                        continue;
                    ApplyDocKindFromSession(tab, kindTok);

                    // Book / native: path only — never ReadTextFileDetect (binary).
                    //
                    // HTML is path-classified as Native (default open = rendered page), but a
                    // session can still record kind=engine when the user was in Mode → Source
                    // (markup). Honor that so restore reloads markup as editor Source rather
                    // than forcing Native and leaving Mode chrome wrong.
                    bool sessionEngine = string.Equals(kindTok, "engine", StringComparison.OrdinalIgnoreCase);
                    bool pathBook = IsBookPath(tab.FilePath);
                    bool pathNativeDefault = !sessionEngine
                        && !pathBook
                        && ClassifyDocKind(tab.FilePath) != DocKind.Engine;
                    if (pathBook || pathNativeDefault || tab.Kind == DocKind.Book
                        || (tab.Kind == DocKind.Native && !sessionEngine))
                    {
                        if (string.IsNullOrEmpty(tab.FilePath) || !File.Exists(tab.FilePath))
                            continue;
                        if (sessionEngine && IsHtmlPath(tab.FilePath))
                        {
                            tab.Kind = DocKind.Engine;
                            tab.NativeRole = NativeRole.None;
                        }
                        else
                        {
                            tab.Kind = pathBook ? DocKind.Book : ClassifyDocKind(tab.FilePath);
                            tab.NativeRole = pathBook ? NativeRole.None : ClassifyNativeRole(tab.FilePath);
                            tab.Content = "";
                            tab.IsDirty = false;
                            restored.Add(tab);
                            continue;
                        }
                    }
                    else if (sessionEngine)
                    {
                        tab.Kind = DocKind.Engine;
                        tab.NativeRole = NativeRole.None;
                    }

                    string body = null;
                    if (!string.IsNullOrEmpty(bodyName))
                    {
                        string bodyPath = Path.Combine(bodyDir, bodyName);
                        if (File.Exists(bodyPath))
                        {
                            try { body = File.ReadAllText(bodyPath, Encoding.UTF8); }
                            catch { body = null; }
                        }
                    }

                    if (body != null)
                    {
                        tab.Content = body.Replace("\r\n", "\n");
                        // Untitled with body, or dirty path with body
                        if (string.IsNullOrEmpty(tab.FilePath))
                            tab.IsDirty = true; // unsaved buffer
                        else if (!File.Exists(tab.FilePath))
                        {
                            // Path gone — keep buffer as untitled so work is not lost
                            tab.FilePath = null;
                            tab.IsDirty = true;
                        }
                        else
                            StampTabDiskFromPath(tab, tab.FilePath);
                    }
                    else if (!string.IsNullOrEmpty(tab.FilePath) && File.Exists(tab.FilePath))
                    {
                        try
                        {
                            LoadTabFromDisk(tab);
                        }
                        catch
                        {
                            continue; // skip unreadable file
                        }
                    }
                    else
                    {
                        // No body and no readable file — skip empty junk unless sole tab later
                        if (string.IsNullOrEmpty(tab.FilePath))
                        {
                            tab.Content = "";
                            tab.IsDirty = false;
                        }
                        else
                            continue;
                    }

                    restored.Add(tab);
                }

                if (restored.Count == 0) return false;

                _tabs.Clear();
                for (int i = 0; i < restored.Count; i++)
                    _tabs.Add(restored[i]);
                if (active < 0) active = 0;
                if (active >= _tabs.Count) active = _tabs.Count - 1;
                _activeTabIndex = active;
                // Do not ShowTab here. This runs inside WebMessageReceived
                // ("ready"), and posting load_content from that handler can leave the
                // page on its onload Welcome while the strip already names the file.
                // The ready handler applies the tab on a fresh dispatcher turn.
                try { SyncDiskWatchers(); } catch { }
                return true;
            }
            catch
            {
                return false;
            }
        }

        private void CloseActiveTab()
        {
            if (_librarySurfaceVisible)
            {
                CloseLibrary(disposeWebView: true);
                return;
            }
            EnsureAtLeastOneTab();
            CloseTabAt(_activeTabIndex);
        }

        private void CycleTab(int delta)
        {
            if (_librarySurfaceVisible)
            {
                CloseLibrary(disposeWebView: false);
                return;
            }
            EnsureAtLeastOneTab();
            if (_tabs.Count <= 1) return;
            int n = _tabs.Count;
            int next = (_activeTabIndex + delta) % n;
            if (next < 0) next += n;
            SwitchToTab(next);
        }

        private string RecentFilesPath()
        {
            return Path.Combine(CacheDir(), "recent_files.json");
        }

        private string FavouriteFilesPath()
        {
            return Path.Combine(CacheDir(), "favourite_files.json");
        }

        private void LoadRecentFiles()
        {
            LoadPathList(FavouriteFilesPath(), _favouriteFiles, MaxFavouriteFiles);
            // Favourites stay in the history without counting towards its cap.
            LoadPathList(RecentFilesPath(), _recentFiles, MaxRecentFiles + MaxFavouriteFiles);
        }

        private static void LoadPathList(string path, List<string> into, int max)
        {
            into.Clear();
            try
            {
                if (!File.Exists(path)) return;
                string json = File.ReadAllText(path, Encoding.UTF8);
                // Simple ["path1","path2"] parser — no nested objects
                foreach (Match m in Regex.Matches(json, @"\""((?:\\.|[^\""])*)\"""))
                {
                    string p = Json.Unescape(m.Groups[1].Value);
                    if (string.IsNullOrWhiteSpace(p)) continue;
                    try { p = Path.GetFullPath(p); } catch { }
                    if (!ContainsPath(into, p)) into.Add(p);
                    if (into.Count >= max) break;
                }
            }
            catch { }
        }

        private static bool ContainsPath(List<string> list, string path)
        {
            for (int i = 0; i < list.Count; i++)
            {
                if (string.Equals(list[i], path, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private void SaveRecentFiles()
        {
            SavePathList(RecentFilesPath(), _recentFiles);
        }

        private void SavePathList(string path, List<string> list)
        {
            try
            {
                string cacheDir = CacheDir();
                if (!Directory.Exists(cacheDir)) Directory.CreateDirectory(cacheDir);
                var sb = new StringBuilder();
                sb.Append('[');
                for (int i = 0; i < list.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    string p = list[i] ?? "";
                    p = p.Replace("\\", "\\\\").Replace("\"", "\\\"");
                    sb.Append('"').Append(p).Append('"');
                }
                sb.Append(']');
                SafeFile.Write(path, sb.ToString());
            }
            catch { }
        }

        /// <summary>Oldest recents go first, but a favourite in the history does not count.</summary>
        private void TrimRecentFiles()
        {
            int shown = 0;
            for (int i = 0; i < _recentFiles.Count; i++)
            {
                if (ContainsPath(_favouriteFiles, _recentFiles[i])) continue;
                if (++shown > MaxRecentFiles) { _recentFiles.RemoveAt(i); i--; }
            }
        }

        /// <summary>
        /// Star or unstar a file in Open Recent. Adding names a document, so not in Privacy Mode;
        /// removing is always allowed. keyboard: put the highlight back on the row afterwards.
        /// </summary>
        private void ToggleFavouriteFile(string path, bool keyboard)
        {
            if (ContainsPath(_favouriteFiles, path))
            {
                _favouriteFiles.RemoveAll(p => string.Equals(p, path, StringComparison.OrdinalIgnoreCase));
                TrimRecentFiles();
                SaveRecentFiles();
            }
            else
            {
                if (SuppressDocumentTraces() || _favouriteFiles.Count >= MaxFavouriteFiles) return;
                _favouriteFiles.Add(path);
            }
            SavePathList(FavouriteFilesPath(), _favouriteFiles);
            RebuildRecentMenuKeepingOpen(path, keyboard);
        }

        /// <summary>
        /// Take a file off File > Open Recent: out of the recent list and, for a favourite, out of
        /// the favourites too. The file itself is not touched. Always allowed, Privacy Mode or not.
        /// keyboard: the highlight goes to the row that takes its place.
        /// </summary>
        private void RemoveRecentFile(string path, bool keyboard)
        {
            // The row the highlight moves to: the next one down, else the one above.
            string neighbour = null;
            if (keyboard && _mRecentMenu != null)
            {
                var rows = new List<string>();
                foreach (object o in _mRecentMenu.Items)
                {
                    var row = o as MenuItem;
                    string p = row != null ? row.Tag as string : null;
                    if (p != null) rows.Add(p);
                }
                int at = rows.FindIndex(p => string.Equals(p, path, StringComparison.OrdinalIgnoreCase));
                if (at >= 0) neighbour = at + 1 < rows.Count ? rows[at + 1] : (at > 0 ? rows[at - 1] : null);
            }
            bool wasFavourite = ContainsPath(_favouriteFiles, path);
            _favouriteFiles.RemoveAll(p => string.Equals(p, path, StringComparison.OrdinalIgnoreCase));
            _recentFiles.RemoveAll(p => string.Equals(p, path, StringComparison.OrdinalIgnoreCase));
            if (wasFavourite) SavePathList(FavouriteFilesPath(), _favouriteFiles);
            SaveRecentFiles();
            RebuildRecentMenuKeepingOpen(neighbour, keyboard);
        }

        /// <summary>
        /// Rebuild Open Recent after a change made from inside it (a star, an x), keeping the menu
        /// open. keyboard: highlight the row for focusPath afterwards.
        /// </summary>
        private void RebuildRecentMenuKeepingOpen(string focusPath, bool keyboard)
        {
            // Not from inside the click that is running on one of the rows being replaced.
            Dispatcher.BeginInvoke((Action)(() =>
            {
                if (_mRecentMenu == null) { RebuildRecentFilesMenu(); return; }
                // Removing the row a menu has selected closes the menu, and a mouse on a star
                // or an x has selected its row. So the selection goes to the parent first. Their
                // promise is that the menu stays open, so it is reopened if that was not enough.
                bool wasOpen = _mRecentMenu.IsSubmenuOpen;
                if (wasOpen) _mRecentMenu.Focus();
                RebuildRecentFilesMenu();
                if (wasOpen && !_mRecentMenu.IsSubmenuOpen)
                {
                    var parent = _mRecentMenu.Parent as MenuItem;
                    if (parent != null) parent.IsSubmenuOpen = true;
                    _mRecentMenu.Focus();
                    _mRecentMenu.IsSubmenuOpen = true;
                }
                if (!keyboard || focusPath == null) return;
                foreach (object o in _mRecentMenu.Items)
                {
                    var row = o as MenuItem;
                    if (row != null && string.Equals(row.Tag as string, focusPath, StringComparison.OrdinalIgnoreCase))
                    {
                        row.Focus();
                        break;
                    }
                }
            }), System.Windows.Threading.DispatcherPriority.Input);
        }

        /// <summary>
        /// Keep unsaved buffers across restarts, or don't. Off means session_bodies\ is
        /// never written; you still get the save prompt for every dirty tab on close.
        /// </summary>
        private void SetSessionRestoreContent(bool on)
        {
            _prefs.SessionBodies = on;
            if (!on)
            {
                // Take effect now rather than at next save — turning it off should mean
                // the text is gone, not gone eventually.
                ExtensionInstaller.Purge(TabSessionBodiesDir(), true);
            }
            SaveWindowState();
        }

        /// <summary>Record which files were opened, or don't. Off wipes the list too.</summary>
        private void SetRecentFilesEnabled(bool on)
        {
            _prefs.RecentFiles = on;
            SetMenuChecked("mRecentEnabled", on);
            if (!on)
            {
                _recentFiles.Clear();
                try { File.Delete(RecentFilesPath()); } catch { }
                RebuildRecentFilesMenu();
            }
            SaveWindowState();
        }

        /// <summary>
        /// Runs before WebView2 exists, because the LevelDB is locked once it does.
        /// </summary>
        private void PurgePendingWebStorage()
        {
            try
            {
                string cache = CacheDir();
                string flag = Path.Combine(cache, "purge_webstorage.flag");
                if (!File.Exists(flag)) return;
                // Local Storage, and what the browser keeps of where the page went: its
                // history, download cache and sessions (2026-10-10). Not Code Cache, which is
                // compiled script that makes the first open quick and names nothing.
                string profile = Path.Combine(cache, "EBWebView", "Default");
                bool removed = true;
                foreach (string name in new[] { "Local Storage", "Session Storage", "Sessions", "Cache",
                                                "History", "History-journal", "Visited Links",
                                                "Top Sites", "Top Sites-journal", "Favicons", "Favicons-journal",
                                                "Network Action Predictor", "Network Action Predictor-journal" })
                {
                    string p = Path.Combine(profile, name);
                    try
                    {
                        if (Directory.Exists(p)) Directory.Delete(p, true);
                        else if (File.Exists(p)) File.Delete(p);
                    }
                    catch { removed = false; }
                }
                // Only once the store is actually gone. Clear Stored Data tells the reader
                // "saved web storage is removed the next time TypoZen starts", and the
                // delete above can fail -- the profile is locked by a still-closing
                // browser process, or a file is held. Dropping the flag anyway retired a
                // promise that was never kept, silently, and nothing would retry it.
                // Keeping it means the next launch tries again, which is the whole point
                // of deferring the delete to startup.
                // Whether the DELETE succeeded, not whether the folder is absent now.
                // WebView2 recreates Local Storage the moment it starts, so the old
                // "is it gone?" test was false on every subsequent launch and the flag
                // was never cleared -- which meant web storage was wiped on EVERY start,
                // for good, from the first Clear Stored Data onwards. That is what made
                // the theme fault reproduce 100% of the time: localStorage was empty at
                // every launch. The promise this defers is "delete it next start"; once
                // the delete has actually run, it has been kept.
                if (removed) File.Delete(flag);
            }
            catch { }
        }

        /// <summary>Push a path to the top of Open Recent (MRU). Missing files stay listed until opened.</summary>
        private void AddRecentFile(string path)
        {
            if (SuppressDocumentTraces()) return;
            if (!_prefs.RecentFiles) return;
            if (string.IsNullOrWhiteSpace(path)) return;
            try { path = Path.GetFullPath(path); } catch { return; }
            for (int i = _recentFiles.Count - 1; i >= 0; i--)
            {
                if (string.Equals(_recentFiles[i], path, StringComparison.OrdinalIgnoreCase))
                    _recentFiles.RemoveAt(i);
            }
            _recentFiles.Insert(0, path);
            TrimRecentFiles();
            SaveRecentFiles();
            RebuildRecentFilesMenu();
        }

        private MenuItem _mRecentEnabled;

        private void RebuildRecentFilesMenu()
        {
            if (_mRecentMenu == null) return;
            // Keep recent files list lives at the foot of this menu, beside the list it governs
            // (Ed, 2026-10-10; it was in Privacy). It is the XAML item, kept across rebuilds so
            // its name, binding and Privacy Mode's disabling still find it, and shown when the
            // list is empty too: that is when it is needed to turn the list back on.
            if (_mRecentEnabled == null) _mRecentEnabled = FindElement("mRecentEnabled") as MenuItem;
            if (!_recentMenuKeysBound)
            {
                _recentMenuKeysBound = true;
                _mRecentMenu.PreviewKeyDown += RecentMenu_PreviewKeyDown;
            }
            _mRecentMenu.Items.Clear();
            var recents = new List<string>();
            foreach (string p in _recentFiles)
                if (!ContainsPath(_favouriteFiles, p)) recents.Add(p);

            // With no favourites the menu is just the recent list, as it always was.
            int number = 0;
            if (_favouriteFiles.Count > 0)
            {
                _mRecentMenu.Items.Add(RecentMenuCaption(_favouriteFiles.Count >= MaxFavouriteFiles
                    ? "Favourites (" + MaxFavouriteFiles + " of " + MaxFavouriteFiles + ")" : "Favourites"));
                foreach (string f in _favouriteFiles)
                    _mRecentMenu.Items.Add(RecentMenuRow(f, ++number, true));
                _mRecentMenu.Items.Add(new Separator());
                if (recents.Count > 0) _mRecentMenu.Items.Add(RecentMenuCaption("Recent"));
            }
            else if (recents.Count == 0)
            {
                _mRecentMenu.Items.Add(new MenuItem { Header = "(none)", IsEnabled = false });
                _mRecentMenu.Items.Add(new Separator());
            }
            foreach (string r in recents)
                _mRecentMenu.Items.Add(RecentMenuRow(r, ++number, false));
            if (recents.Count > 0)
            {
                _mRecentMenu.Items.Add(new Separator());
                var clearItem = new MenuItem { Header = "_Clear recent list" };
                clearItem.Click += (s, e) =>
                {
                    // Favourites are kept, and stay in the history they are hidden in.
                    _recentFiles.RemoveAll(p => !ContainsPath(_favouriteFiles, p));
                    SaveRecentFiles();
                    RebuildRecentFilesMenu();
                };
                _mRecentMenu.Items.Add(clearItem);
            }
            if (_mRecentEnabled != null) _mRecentMenu.Items.Add(_mRecentEnabled);
        }

        private bool _recentMenuKeysBound;

        /// <summary>F on the highlighted row stars or unstars it, Delete takes it off the list; for the keyboard.</summary>
        private void RecentMenu_PreviewKeyDown(object sender, System.Windows.Input.KeyEventArgs e)
        {
            bool star = e.Key == System.Windows.Input.Key.F, remove = e.Key == System.Windows.Input.Key.Delete;
            if ((!star && !remove) || System.Windows.Input.Keyboard.Modifiers != System.Windows.Input.ModifierKeys.None) return;
            foreach (object o in _mRecentMenu.Items)
            {
                var row = o as MenuItem;
                string path = row != null ? row.Tag as string : null;
                if (path == null || !row.IsHighlighted) continue;
                e.Handled = true;
                if (remove) RemoveRecentFile(path, true);
                else ToggleFavouriteFile(path, true);
                return;
            }
        }

        private static MenuItem RecentMenuCaption(string text)
        {
            return new MenuItem
            {
                Header = new TextBlock { Text = text, FontWeight = FontWeights.SemiBold, FontSize = 12 },
                Focusable = false,
                IsHitTestVisible = false,
                Opacity = 0.65,
                StaysOpenOnClick = true
            };
        }

        private MenuItem RecentMenuRow(string full, int number, bool favourite)
        {
            string label = full;
            try
            {
                // Prefer "folder\file.md" so near-identical names are distinguishable
                string dir = Path.GetDirectoryName(full);
                string name = Path.GetFileName(full);
                if (!string.IsNullOrEmpty(dir) && !string.IsNullOrEmpty(name))
                {
                    string leaf = Path.GetFileName(dir);
                    label = string.IsNullOrEmpty(leaf) ? name : (leaf + "\\" + name);
                }
            }
            catch { }
            // Doubled, or an underscore in a file name is taken for an access key.
            label = label.Replace("_", "__");
            // A figure space is as wide as a digit, so a row with no number lines up with those above.
            label = number <= 9 ? "_" + number + "  " + label : "   " + label;

            var text = new AccessText
            {
                Text = label,
                TextTrimming = TextTrimming.CharacterEllipsis,
                MaxWidth = 460,
                VerticalAlignment = VerticalAlignment.Center
            };
            bool full10 = !favourite && _favouriteFiles.Count >= MaxFavouriteFiles;
            bool privateNow = !favourite && SuppressDocumentTraces();
            var star = new Button
            {
                Content = favourite ? "" : "",
                Tag = favourite ? "on" : "off",
                IsEnabled = !full10 && !privateNow,
                ToolTip = favourite ? "Remove from favourites (F)"
                    : full10 ? "Favourites limit reached (" + MaxFavouriteFiles + " of " + MaxFavouriteFiles + ")"
                    : privateNow ? "Not while Privacy Mode is on"
                    : "Add to favourites (F)"
            };
            var starStyle = _mRecentMenu.TryFindResource("RecentStarButton") as Style;
            if (starStyle != null) star.Style = starStyle;
            ToolTipService.SetShowOnDisabled(star, true);
            System.Windows.Automation.AutomationProperties.SetName(star,
                // Doubled: a button's automation name loses its first underscore as an access key.
                (favourite ? "Remove from favourites: " : "Add to favourites: ") + full.Replace("_", "__"));
            // The button's Click is for keyboards and screen readers. The mouse is taken here,
            // before the button sees it: a button holds the mouse while pressed, and letting go
            // of it made the menu think it had lost the mouse and close. This also stops a click
            // on a disabled star falling through to the row, which would open the file.
            var starHit = new Border { Background = Brushes.Transparent, Child = star };
            // On release, as any button does: acting on the press rebuilt the menu with the button
            // still held, so the release landed on whatever had moved under the pointer.
            starHit.PreviewMouseLeftButtonDown += (s, e) => { e.Handled = true; };
            starHit.PreviewMouseLeftButtonUp += (s, e) =>
            {
                e.Handled = true;
                if (star.IsEnabled) ToggleFavouriteFile(full, false);
            };
            star.Click += (s, e) =>
            {
                e.Handled = true;
                ToggleFavouriteFile(full, false);
            };

            // The x takes the file off the list (Ed, 2026-12-14), at the far right as in other
            // apps' recent lists, and like the star shown only on the highlighted row.
            var remove = new Button
            {
                Content = "\uE711",
                Tag = "x",
                ToolTip = "Remove from list (Delete)"
            };
            if (starStyle != null) remove.Style = starStyle;
            // The x at the row's own right edge: the -14 takes back most of the header's
            // 16px right margin in the menu template, which sits between it and the edge.
            star.Margin = new Thickness(10, -3, 0, -3);
            remove.Margin = new Thickness(0, -3, -14, -3);
            remove.FontSize = 11;
            System.Windows.Automation.AutomationProperties.SetName(remove, "Remove from list: " + full.Replace("_", "__"));
            var removeHit = new Border { Background = Brushes.Transparent, Child = remove };
            // Taken before the button sees the mouse, for the same reasons as the star's.
            removeHit.PreviewMouseLeftButtonDown += (s, e) => { e.Handled = true; };
            removeHit.PreviewMouseLeftButtonUp += (s, e) =>
            {
                e.Handled = true;
                RemoveRecentFile(full, false);
            };
            remove.Click += (s, e) =>
            {
                e.Handled = true;
                RemoveRecentFile(full, false);
            };

            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            Grid.SetColumn(starHit, 1);
            Grid.SetColumn(removeHit, 2);
            grid.Children.Add(text);
            grid.Children.Add(starHit);
            grid.Children.Add(removeHit);

            var item = new MenuItem { Header = grid, ToolTip = full, Tag = full };
            // The header is a grid, so a screen reader has nothing to read without this.
            System.Windows.Automation.AutomationProperties.SetName(item, label.TrimStart('_', ' ', ' ').Replace("__", "_"));
            string openPath = full;
            item.Click += (s, e) =>
            {
                if (!File.Exists(openPath))
                {
                    bool kept = ContainsPath(_favouriteFiles, openPath);
                    ThemedPrompt.Show(
                        kept ? "This file is not available right now:\n" + openPath +
                               "\n\nIt stays in your favourites, in case its drive is unplugged. Click its \u00D7 to remove it."
                             : "This file no longer exists:\n" + openPath,
                        "Open Recent",
                        WinForms.MessageBoxButtons.OK,
                        WinForms.MessageBoxIcon.Information);
                    if (kept) return;
                    // Drop missing entry
                    _recentFiles.RemoveAll(p => string.Equals(p, openPath, StringComparison.OrdinalIgnoreCase));
                    SaveRecentFiles();
                    RebuildRecentFilesMenu();
                    return;
                }
                LoadFileFromPath(openPath);
            };
            return item;
        }

        private void ApplyDefaultWindowBounds()
        {
            double waWidth = SystemParameters.WorkArea.Width;
            double waHeight = SystemParameters.WorkArea.Height;
            
            // On ultrawide or 4K/8K monitors, limit to sensible reading dimensions
            double h = Math.Min(waHeight * 0.90, 1200);
            double w1 = Math.Min(waWidth * 0.55, 1000);
            double w2 = Math.Min(waWidth * 0.85, 1700);
            
            // One top-left for both layouts: the 2-column window is centred and the 1-column
            // one starts at the same corner, so switching only widens or narrows the window
            // to the right. Each used to be centred on its own, and the whole window jumped
            // sideways on every switch (Ed, 2026-09-30).
            double t = SystemParameters.WorkArea.Top + (waHeight - h) / 2;
            double l = SystemParameters.WorkArea.Left + (waWidth - w2) / 2;

            this.Width = _prefs.IsTwoCol ? w2 : w1;
            this.Height = h;
            this.Top = t;
            this.Left = l;
            this.WindowStartupLocation = WindowStartupLocation.Manual;

            _prefs.SetColumnRect(false, new Rect(l, t, w1, h));
            _prefs.SetColumnRect(true, new Rect(l, t, w2, h));
            _columnAnchor = null;
        }

        private static double ClampZoom(double z)
        {
            if (z < ZoomMin) return ZoomMin;
            if (z > ZoomMax) return ZoomMax;
            // Snap to one decimal so 1.0000001 from float noise stays clean
            return Math.Round(z, 2);
        }

        private void ZoomBy(double delta)
        {
            // Step from whichever surface is actually on screen.
            //
            // This read the editor's ZoomFactor unconditionally, so on an image, HTML or
            // media tab every press computed "the EDITOR's zoom, plus one notch": the
            // native surface jumped a single step and then stuck there, however many
            // times you pressed. Setting the zoom on a document tab and then switching
            // did work, because ApplyZoomToWebView runs on the way in with the right
            // factor -- which is exactly the shape this was reported in. PDFs looked fine
            // only because Chromium's PDF viewer has its own zoom controls, and those were
            // what was being used.
            if (!RoleAllowsZoom(ActiveNativeRole)) return;
            // A PDF zooms itself (10-pdf.js), redrawing its pages sharp; scaling the whole
            // WebView would magnify the drawn pages and the sidebar with them.
            if (ActiveIsPdf()) { SendMsg("pdf_zoom:" + (delta > 0 ? "in" : "out")); return; }
            double current = _prefs.Zoom;
            try
            {
                if (_nativeSurfaceVisible && _nativeWebView != null
                    && _nativeWebView.CoreWebView2 != null)
                    current = _nativeWebView.ZoomFactor;
                else if (_webView != null && _webView.CoreWebView2 != null)
                    current = _webView.ZoomFactor;
            }
            catch { }
            SetZoom(current + delta);
        }

        /// <summary>Zoom > Reset and Ctrl+0: a PDF goes back to its fit, anything else to 100%.</summary>
        private void ResetZoom()
        {
            if (ActiveIsPdf()) { SendMsg("pdf_zoom:reset"); return; }
            SetZoom(1.0);
        }

        private bool ActiveIsPdf()
        {
            return ActiveTab() != null && IsPdfTab(ActiveTab());
        }

        /// <summary>The PDF's own scale as the page last reported it (pdf_zoom:), for the status bar.</summary>
        private int _pdfZoomPct;
        /// <summary>Whether that scale is the page fitted to the window rather than one set by hand.</summary>
        private bool _pdfZoomFit;

        private void SetZoom(double factor)
        {
            _prefs.Zoom = ClampZoom(factor);
            _zoomApplying = true;
            try
            {
                ApplyZoomToWebView();
                UpdateZoomLabel();
            }
            finally { _zoomApplying = false; }
            // Persist without waiting for close — matches "remember my zoom". Coalesced
            // because zoom arrives one notch at a time; see SaveWindowStateDebounced.
            SaveWindowStateDebounced();
        }


        /// <summary>
        /// Wire one segment of a segmented control. The click only reports what was
        /// pressed; the page's resolveViewState decides what the new state is and echoes
        /// it back on view_state:, so the rules live in exactly one place.
        /// </summary>
        private void BindColumnSegment(string name, int columns)
        {
            var b = FindElement(name) as Button;
            if (b == null) return;
            _segments[name] = b;
            b.Click += (s, e) =>
            {
                if (_viewColumns == columns)
                {
                    try { if (_webView != null) _webView.Focus(); } catch { }
                    return;
                }
                // Intentional layout change for the active tab. Session restore is the
                // other writer of tab.Columns.
                if (ActiveTab() != null
                    && !_viewColumnsLocked)
                {
                    var tab = ActiveTab();
                    tab.Columns = columns;
                    if (IsBookTab(tab))
                        ChangePrefs(p => p.For(DocType.EPub).Columns = columns);
                }
                SendMsg("cmd:view_set:columns:" + columns);
                try { if (_webView != null) _webView.Focus(); } catch { }
            };
        }

        private void BindScrollSegment(string name, string scroll)
        {
            var b = FindElement(name) as Button;
            if (b == null) return;
            _segments[name] = b;
            b.Click += (s, e) =>
            {
                if (string.Equals(_viewScroll, scroll, StringComparison.OrdinalIgnoreCase))
                {
                    try { if (_webView != null) _webView.Focus(); } catch { }
                    return;
                }
                // A PDF tab remembers its own scroll, as every tab does its columns.
                if (ActiveTab() != null
                    && IsPdfTab(ActiveTab()) && !_viewScrollLocked)
                    ActiveTab().Scroll = scroll;
                SendMsg("cmd:view_set:scroll:" + scroll);
                try { if (_webView != null) _webView.Focus(); } catch { }
            };
        }

        private void BindSegment(string name, string selector, string value)
        {
            var b = FindElement(name) as Button;
            if (b == null) return;
            _segments[name] = b;
            b.Click += (s, e) =>
            {
                // HTML: rendered native page by default; Source mode is how you see markup
                // (same Mode control as Markdown — no separate "View Source" command).
                if (selector == "mode" && HandleHtmlModeSegmentClick(value))
                    return;
                // A PDF has one mode: reading it. Source and Preview sent the page a mode
                // change, which closes the PDF -- it vanished behind an empty "Unsaved"
                // document until the file was opened again (Ed, 2026-09-30). The segments are
                // locked for a PDF too (RenderViewSelectors); this is the guard behind that.
                if (selector == "mode" && ActiveTab() != null
                    && ActiveTab() != null && IsPdfTab(ActiveTab()))
                    return;
                // Intentional view change for THIS tab (same bag as columns).
                if (selector == "mode"
                    && ActiveTab() != null
                    && ActiveTab() != null
                    && !IsBookTab(ActiveTab())
                    && !IsPdfTab(ActiveTab())
                    && !IsNativeTab(ActiveTab()))
                {
                    string m = NormalizeTabViewMode(value);
                    if (!string.IsNullOrEmpty(m))
                        ActiveTab().ViewMode = m;
                }
                SendMsg("cmd:view_set:" + selector + ":" + value);
                try { if (_webView != null) _webView.Focus(); } catch { }
            };
        }

        /// <summary>
        /// HTML is not Markdown. Mode means:
        ///   Source  = editable markup (editor — the only edit path)
        ///   Preview = not used for HTML (Markdown WYSIWYG of tags is a lie; left locked)
        ///   Reader  = true HTML page, read-only
        /// Returns true if the click was fully handled.
        /// </summary>
        private bool HandleHtmlModeSegmentClick(string mode)
        {
            try
            {
                var tab = ActiveTab();
                if (tab == null) return false;
                if (tab == null || string.IsNullOrEmpty(tab.FilePath)) return false;
                if (!IsHtmlPath(tab.FilePath)) return false;

                if (mode == "preview")
                {
                    // Ignore — Preview stays locked for HTML (see PaintNativeChrome / tooltips).
                    return true;
                }

                if (IsNativeTab(tab) && tab.NativeRole == NativeRole.Page)
                {
                    if (mode == "source")
                    {
                        OpenAsEditorText(tab.FilePath);
                        return true;
                    }
                    // Reader: already on the rendered page
                    return true;
                }

                // Engine HTML (Source): Reader opens the real rendered page.
                if (!IsNativeTab(tab) && !IsBookTab(tab) && mode == "reader")
                {
                    if (!SyncActiveTabFromEditor(allowStaleIfClean: true, timeoutMs: 3000))
                        return true;
                    if (tab.IsDirty)
                    {
                        // The page is drawn from the file, so unsaved markup would not be in it.
                        WinForms.DialogResult res;
                        if (!TryDiskPromptStub(out res))
                            res = ThemedPrompt.ShowChoices(
                                "Save changes to " + TabDisplayName(tab) + "?\n\n" +
                                "Reader shows the saved file.",
                                "Unsaved Changes",
                                "Save", "Don't save", "Cancel",
                                WinForms.MessageBoxDefaultButton.Button1);
                        if (res == WinForms.DialogResult.Yes)
                        {
                            if (!SaveTabNow(tab, false)) return true;
                        }
                        else if (res == WinForms.DialogResult.No) DiscardTabEdits(tab);
                        else return true;
                    }
                    tab.Kind = DocKind.Native;
                    tab.NativeRole = NativeRole.Page;
                    ShowTab(tab);
                    return true;
                }
            }
            catch { }
            return false;
        }

        /// <summary>
        /// Paint the three segmented controls from the state the page resolved.
        /// A locked group is disabled and dimmed, which is what stops the user pressing a
        /// segment that cannot apply -- the resolver guarantees an unlocked route always
        /// exists, so this never becomes a dead end.
        /// </summary>
        private void RenderViewSelectors(string mode, int columns, string scroll,
                                         bool columnsLocked, bool scrollLocked)
        {
            SelectSegment("btnModeSource", mode == "source");
            SelectSegment("btnModePreview", mode == "preview");
            SelectSegment("btnModeReader", mode == "reader");
            // Window geometry is remembered per column count, so switching columns also
            // restores the size the user last chose for that layout. Do this before the
            // cached value moves on -- the outgoing rect belongs to the old column count.
            if (columns != _viewColumns) ApplyColumnWindowGeometry(columns);

            _viewColumns = columns;
            _viewScroll = scroll;
            _viewMode = mode;
            _viewColumnsLocked = columnsLocked;
            _viewScrollLocked = scrollLocked;
            _isPageAdvanceMode = (scroll == "pagination");

            // tab.Columns is NOT written here.
            //
            // view_state is "what the page is showing right now". After opening a book the
            // first paint is always 1-col until RequestTabColumns runs; writing that 1 back
            // erased the tab's remembered 2-col. Source→book was the worst case: columns
            // commands while Source is active are ignored (locked to 1), the book mounts
            // as 1-col, this echo stored 1, and load_done re-applied 1. Preview→book often
            // already had a free column state so the race was less visible.
            //
            // One rule: tab.Columns is only set by (1) session restore cols=, (2) the user
            // clicking the column control. RequestTabColumns / view_state only *apply* or
            // *paint* — they never overwrite memory.

            // Keep legacy mode chrome in step for Word Wrap / toolbars that still read it.
            if (mode == "source") _editorMode = "source";
            else if (mode == "reader") _editorMode = "reader";
            else _editorMode = "wysiwyg";
            RefreshEditingAvailability();

            // A book has no Source and no Preview. There is no markdown behind it to
            // show, and nothing to preview an edit of — offering both asked the reader to
            // choose between two things that do not exist for this document, and choosing
            // one is how the publisher's HTML ended up being rewritten as source.
            //
            // Pages goes with them: a book is always paginated, so Scroll is not a state
            // it has either. That leaves the column count as the only view choice on the
            // toolbar, which is the only one a book actually offers.
            bool isBook = IsEpubPath(_currentFilePath);
            bool isNative = ActiveTab() != null
                ? ShownNatively(ActiveTab()) : IsNativePath(_currentFilePath);
            bool isNativeHtml = isNative && IsHtmlPath(_currentFilePath);
            bool isEngineHtml = !isNative && !isBook && IsHtmlPath(_currentFilePath);
            bool readOnlyDoc = isBook || isNative;
            // A PDF is shown in the main page now (10-pdf.js), not as a native tab, so the
            // isNative test above no longer catches it and Source/Preview stayed live on a
            // PDF -- pressing either closed it. Locked like a book's.
            bool isPdf = IsPdfPath(_currentFilePath)
                || (ActiveTab() != null && IsPdfTab(ActiveTab()));
            // HTML: Source always available; Preview always locked; Reader for render.
            // PDF/image/media: Source+Preview locked.
            bool lockSource = (readOnlyDoc && !isNativeHtml && !isEngineHtml) || isPdf;
            bool lockPreview = isNative || isBook || isEngineHtml || isNativeHtml || isPdf;

            SelectSegment("btnColumn1", columns != 2);
            SelectSegment("btnColumn2", columns == 2);
            SetControlLocked(_btnColumnToggle, columnsLocked || isNative);
            SelectSegment("btnScrollScroll", scroll != "pagination");
            SelectSegment("btnScrollPages", scroll == "pagination");
            SetControlLocked(_btnScrollToggle, scrollLocked || readOnlyDoc);

            // The two dead segments are locked individually rather than the whole group,
            // so Reader keeps its full-strength selected fill. "You are reading" is still
            // worth saying, and dimming the group would have said it at 30%.
            //
            // The group itself stays enabled. This line used to force that unconditionally
            // and that is exactly why Source and Preview stayed live on a book: it ran
            // last and overrode whatever the resolver had asked for.
            if (_grpMode != null) { _grpMode.IsEnabled = true; _grpMode.Opacity = 1.0; }
            Button segSource, segPreview;
            if (_segments.TryGetValue("btnModeSource", out segSource))
                SetControlLocked(segSource, lockSource);
            if (_segments.TryGetValue("btnModePreview", out segPreview))
                SetControlLocked(segPreview, lockPreview);

            // And put a book that is somehow not in Reader back into it. Disabling the
            // controls stops it happening from here on; a session restored from before
            // this change, or any route that does not pass through those buttons, can
            // still arrive in the wrong place. The correction settles immediately because
            // the next view_state has mode == reader and this stops firing.
            // Native tabs do not use the engine mode machine — chrome only (see PaintNativeChrome).
            if (isBook && !string.Equals(mode, "reader", StringComparison.OrdinalIgnoreCase))
                SendMsg("cmd:view_set:mode:reader");
        }

        /// <summary>
        /// Remember the window size for the column count being left, then take the size
        /// the user last used for the one being entered -- keeping the window's top-left
        /// corner where it is, so the switch reads as the window growing or shrinking to
        /// the right rather than moving (Ed, 2026-09-30).
        ///
        /// 1-column and 2-column want genuinely different window shapes, and deriving one
        /// from the other (say, twice the width at the same height) breaks down as soon as
        /// the monitor, the margins or the font size differ. Each size is simply stored.
        /// The position is not: both layouts share the corner the user last put the
        /// window at.
        /// </summary>
        private void ApplyColumnWindowGeometry(int toColumns)
        {
            Program.PerfMark("window geometry: to " + toColumns + " cols from width " + this.Width + " (" + this.WindowState + ")");
            if (this.WindowState != WindowState.Normal) return; // maximized/fullscreen: leave alone

            CaptureColumnRect();
            _prefs.IsTwoCol = (toColumns == 2);

            Rect? next = _prefs.ColumnRect(_prefs.IsTwoCol);
            if (!next.HasValue || next.Value.Width <= 0) return;   // nothing saved yet: keep the current size

            // The corner to keep. If the last switch had to pull the window in to fit the
            // screen and the user has not moved it since, go back to where they had it, so
            // 1-Col -> 2-Col -> 1-Col returns to the same place.
            Point anchor = new Point(this.Left, this.Top);
            if (_columnAnchor.HasValue && _columnAnchorShown.HasValue &&
                Math.Abs(_columnAnchorShown.Value.X - this.Left) < 1 && Math.Abs(_columnAnchorShown.Value.Y - this.Top) < 1)
                anchor = _columnAnchor.Value;

            this.Width = next.Value.Width;
            this.Height = next.Value.Height;

            // Keep the corner unless the new size would run off the screen the window is on;
            // then shift only as far as it takes to fit.
            Rect wa = WorkAreaOfWindow();
            double left = anchor.X, top = anchor.Y;
            if (left + this.Width > wa.Right) left = Math.Max(wa.Left, wa.Right - this.Width);
            if (top + this.Height > wa.Bottom) top = Math.Max(wa.Top, wa.Bottom - this.Height);
            this.Left = left;
            this.Top = top;
            _columnAnchor = anchor;
            _columnAnchorShown = new Point(left, top);
        }

        // The corner the user chose, and where ApplyColumnWindowGeometry actually put the
        // window (they differ only when a wider layout had to be pulled in to fit).
        private Point? _columnAnchor = null;
        private Point? _columnAnchorShown = null;

        /// <summary>The work area of the monitor the window is on, in WPF units.</summary>
        private Rect WorkAreaOfWindow()
        {
            try
            {
                var hwnd = new System.Windows.Interop.WindowInteropHelper(this).Handle;
                var src = PresentationSource.FromVisual(this);
                if (hwnd != IntPtr.Zero && src != null && src.CompositionTarget != null)
                {
                    var r = WinForms.Screen.FromHandle(hwnd).WorkingArea;
                    var m = src.CompositionTarget.TransformFromDevice;
                    Point a = m.Transform(new Point(r.Left, r.Top));
                    Point b = m.Transform(new Point(r.Right, r.Bottom));
                    return new Rect(a, b);
                }
            }
            catch { }
            return SystemParameters.WorkArea;
        }

        /// <summary>Store the current window rect against the column count in force.</summary>
        private void CaptureColumnRect()
        {
            if (this.WindowState != WindowState.Normal) return;
            var r = new Rect(this.Left, this.Top, this.Width, this.Height);
            _prefs.SetColumnRect(_prefs.IsTwoCol, r);
        }

        private void SetToolbarActive(Button b, bool active)
        {
            if (b == null) return;
            b.Tag = active ? "active" : null;
            if (active)
                b.Background = _modeSourceBg ?? SystemColors.HighlightBrush;
            else
                b.ClearValue(Button.BackgroundProperty);
            b.FontWeight = active ? FontWeights.SemiBold : FontWeights.Normal;
        }

        // How far a control recedes when it cannot be pressed.
        //
        // 0.45 was chosen when two buttons used this and the reader met them one at a
        // time. Reader mode greys nine at once, and nine faint controls in a row still
        // read as a toolbar -- the group was legible enough to keep drawing the eye to
        // something it could not use. One value, not one per control: "unavailable"
        // should look the same everywhere, and the Column and Scroll buttons quieting by
        // the same amount is the point, not a side effect.
        private const double LockedOpacity = 0.50;

        // UIElement, not Control: IsEnabled and Opacity both live there, and the segment
        // groups are Borders, which are Decorators rather than Controls.
        private void SetControlLocked(UIElement c, bool locked)
        {
            if (c == null) return;
            c.IsEnabled = !locked;
            c.Opacity = locked ? LockedOpacity : 1.0;
        }

        /// <summary>The sidebar button back in use, with its own tooltip, after a tab that has no
        /// sidebar (PaintNativeChrome locks it and says why).</summary>
        private void UnlockSidebarButton()
        {
            var b = FindElement("btnToggleSidebar") as Button;
            if (b == null) return;
            SetControlLocked(b, false);
            SetToolbarActive(b, _sidebarOpen);
            object tip;
            if (_menuTipsBeforeNative.TryGetValue("btnToggleSidebar", out tip)) b.ToolTip = tip;
        }

        /// <summary>View menu item -> the toolbar segment it stands for.</summary>
        private static readonly KeyValuePair<string, string>[] ViewLayoutMenuItems = new[]
        {
            new KeyValuePair<string, string>("mViewSource", "btnModeSource"),
            new KeyValuePair<string, string>("mViewPreview", "btnModePreview"),
            new KeyValuePair<string, string>("mViewReader", "btnModeReader"),
            new KeyValuePair<string, string>("mViewColumn1", "btnColumn1"),
            new KeyValuePair<string, string>("mViewColumn2", "btnColumn2"),
            new KeyValuePair<string, string>("mViewScroll", "btnScrollScroll"),
            new KeyValuePair<string, string>("mViewPages", "btnScrollPages"),
        };

        /// <summary>
        /// Tick and lock the View menu's layout items from their toolbar segments: the
        /// segment's "active" tag is the tick, and a segment that is locked (or a Library,
        /// which hides the toolbar) greys its item. Read when the menu opens, so nothing has
        /// to keep the two in step.
        /// </summary>
        private void RefreshViewLayoutMenu()
        {
            foreach (var pair in ViewLayoutMenuItems)
            {
                var mi = FindElement(pair.Key) as MenuItem;
                Button b;
                if (mi == null || !_segments.TryGetValue(pair.Value, out b) || b == null) continue;
                mi.IsChecked = !_librarySurfaceVisible && string.Equals(b.Tag as string, "active", StringComparison.Ordinal);
                mi.IsEnabled = !_librarySurfaceVisible && b.IsEnabled;
            }
            SetMenuChecked("mLibrary", _librarySurfaceVisible);
            var layout = FindElement("menuViewLayout") as MenuItem;
            if (layout != null)
            {
                Button c1, c2, sc, pg;
                bool any = !_librarySurfaceVisible
                    && ((_segments.TryGetValue("btnColumn1", out c1) && c1.IsEnabled)
                        || (_segments.TryGetValue("btnColumn2", out c2) && c2.IsEnabled)
                        || (_segments.TryGetValue("btnScrollScroll", out sc) && sc.IsEnabled)
                        || (_segments.TryGetValue("btnScrollPages", out pg) && pg.IsEnabled));
                layout.IsEnabled = any;
            }
            bool mode = false;
            foreach (string n in new[] { "mViewSource", "mViewPreview", "mViewReader" }) mode |= ((MenuItem)FindElement(n)).IsEnabled;
            ((MenuItem)FindElement("menuViewMode")).IsEnabled = mode;
            // A PDF, a picture and the Library look the same whatever these say.
            bool text = TextLookApplies && !_nativeSurfaceVisible;
            foreach (string n in new[] { "menuFontAppearance", "mStepSize", "mStepLines", "mStepParagraphs", "mStepMargins", "mJustify" })
                ((MenuItem)FindElement(n)).IsEnabled = text;
            // A code file has lines, not paragraphs: Line Spacing is their whole height.
            if (GetDocType(_currentFilePath) == DocType.Code) ((MenuItem)FindElement("mStepParagraphs")).IsEnabled = false;
            SyncViewMenu();
        }

        private void SelectSegment(string name, bool on)
        {
            Button b;
            if (!_segments.TryGetValue(name, out b) || b == null) return;
            b.Tag = on ? "active" : null;
            if (on)
            {
                b.Background = _modeSourceBg ?? SystemColors.HighlightBrush;
                b.BorderBrush = _modeSourceBorder ?? Brushes.Gray;
                b.FontWeight = FontWeights.SemiBold;
            }
            else
            {
                b.ClearValue(Button.BackgroundProperty);
                b.ClearValue(Button.BorderBrushProperty);
                b.FontWeight = FontWeights.Normal;
            }
        }

        private void ApplyZoomToWebView()
        {
            var active = ActiveSurfaceView();
            // A PDF scales itself (ZoomBy). The documents' zoom on top magnified its sidebar and
            // made the percentage in the status bar wrong.
            double factor = active != null && active == _pdfWebView ? 1.0 : _prefs.Zoom;
            try
            {
                // The Library is laid out at its own size; the document's zoom is not its.
                if (active != null && active != _libraryWebView) active.ZoomFactor = factor;
            }
            catch { }
            // ZoomFactor scales the whole page, chrome included, while the WPF menus never
            // scale. Tell the page the factor so the sidebar can divide it back out and
            // keep sitting at menu size at any zoom.
            try { SendMsg("cmd:host_zoom:" + factor.ToString("0.####", System.Globalization.CultureInfo.InvariantCulture)); }
            catch { }
        }

        private void UpdateZoomLabel()
        {
            if (_lblZoom == null)
                _lblZoom = FindElement("lblZoom") as TextBlock;
            if (_lblZoom == null) return;
            int pct = (int)Math.Round(_prefs.Zoom * 100.0);
            // Always marshal to WPF dispatcher (filter can run on WinForms pump path)
            if (!Dispatcher.CheckAccess())
            {
                Dispatcher.BeginInvoke(new Action(UpdateZoomLabel));
                return;
            }
            bool fit = false;
            if (ActiveIsPdf() && _pdfZoomPct > 0) { pct = _pdfZoomPct; fit = _pdfZoomFit; }
            // A fitted PDF says so: Reset returns to the fit, whatever percentage that is.
            _lblZoom.Text = pct + "%" + (fit ? " (fit)" : "");
            SyncViewMenu();
        }

        /// <summary>
        /// Keep status % in sync when WebView2 changes ZoomFactor natively
        /// (Ctrl+wheel still does this even with browser accelerators disabled).
        /// </summary>
        private void WebView_ZoomFactorChanged(object sender, EventArgs e)
        {
            if (_zoomApplying) return;
            try
            {
                // Read the control that raised it, not the editor.
                //
                // This is wired to BOTH WebViews but always read _webView, so Ctrl+wheel
                // over a PDF, an image or an HTML page zoomed the native surface, raised
                // the event, and then compared the EDITOR's unchanged factor against
                // _prefs.Zoom, found no difference, and returned. The content grew and the
                // status bar went on claiming whatever it last said -- "the status bar
                // zoom value lies", reported against 160% on a page several times that.
                //
                // Ignore an event from the surface that is not on screen: a hidden
                // WebView's zoom is not what the reader is looking at.
                var src = sender as WebView2;
                var active = ActiveSurfaceView();
                if (active == null) return;
                if (src != null && !ReferenceEquals(src, active)) return;
                // Always 1 for a PDF, and never the documents' zoom (ApplyZoomToWebView).
                if (active == _pdfWebView) return;
                double raw = active.ZoomFactor;
                double z = ClampZoom(raw);
                // Chromium's own Ctrl+wheel runs to 500%; ours says 50-300%. Left alone,
                // the label would sit at 300% over a page at 500% -- truthful arithmetic,
                // still a lie on screen. Hold the control to the range the app claims,
                // rather than reporting a number the content does not match.
                if (Math.Abs(raw - z) > 0.001)
                {
                    _zoomApplying = true;
                    try { active.ZoomFactor = z; } catch { } finally { _zoomApplying = false; }
                }
                if (Math.Abs(z - _prefs.Zoom) < 0.001) return;
                _prefs.Zoom = z;
                UpdateZoomLabel();
                // Native Ctrl+wheel: one event per notch, so this is the burst that
                // SaveWindowStateDebounced exists for.
                SaveWindowStateDebounced();
            }
            catch { }
        }

        /// <summary>
        /// The WebView2 environment, started before the XAML is parsed.
        /// </summary>
        /// <remarks>
        /// Creating it needs nothing from the window -- a cache directory and the command
        /// line, both known at construction -- while the controller that follows it does
        /// need a window handle and cannot be moved. Started at the top of the constructor
        /// it overlaps the ~360ms XamlReader.Load rather than queueing behind it, and is
        /// ready by the time window.Loaded asks for it. Measured before: environment ready
        /// at 546ms, of which 90ms was spent waiting for it after the window had loaded.
        /// </remarks>
        private Task<CoreWebView2Environment> _envTask;

        internal static long PageAssetStamp(string appDir) { return Program.PageAssetStamp(appDir); }

        /// <summary>
        /// Retire WebView2's compiled-script cache when the page's scripts change.
        /// </summary>
        /// <remarks>
        /// The scripts load as js/modules/x.js?v=stamp, and Chromium keys its code cache by
        /// URL, so every new stamp -- each release, each development build -- added a fresh
        /// set of entries and none was ever used again: 1,652 files, 223 MB in a profile on
        /// 2026-10-07. Set aside by a rename, which is instant, before the browser starts and
        /// can hold the folder; deleted on a background thread, so the first start after an
        /// update does not wait on thousands of deletes. The cache itself still speeds every
        /// later start; this only throws away entries for scripts that no longer exist.
        /// </remarks>
        private static void RetireStaleCodeCache(string userDataDir)
        {
            try
            {
                string stamp = PageAssetStamp(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/'))
                    .ToString(System.Globalization.CultureInfo.InvariantCulture);
                string record = Path.Combine(userDataDir, "code_cache_stamp.txt");
                string last = null;
                try { if (File.Exists(record)) last = File.ReadAllText(record).Trim(); } catch { }
                if (last == stamp) return;
                string ebDefault = Path.Combine(userDataDir, "EBWebView", "Default");
                string cache = Path.Combine(ebDefault, "Code Cache");
                if (Directory.Exists(cache))
                {
                    string aside = Path.Combine(ebDefault, "Code Cache.retired-" + DateTime.UtcNow.Ticks);
                    try { Directory.Move(cache, aside); }
                    catch { return; }   // in use (a browser still closing): try again next start
                }
                File.WriteAllText(record, stamp);
                System.Threading.Tasks.Task.Run(() =>
                {
                    try
                    {
                        foreach (string d in Directory.GetDirectories(ebDefault, "Code Cache.retired-*"))
                            try { Directory.Delete(d, true); } catch { }
                    }
                    catch { }
                });
            }
            catch { }
        }

        /// <summary>
        /// With Kokoro removed, drop what Chromium compiled of its engine: 124 MB stayed behind
        /// (2026-12-20). At the next start, because the running browser holds the folder. Only a
        /// large one: the PDF viewer's own compiled code is small and worth keeping.
        /// </summary>
        private static void RetireLeftoverEngineCache(string userDataDir)
        {
            try
            {
                if (ExtensionCatalog.KokoroInstalled(userDataDir)) return;
                string ebDefault = Path.Combine(userDataDir, "EBWebView", "Default");
                string wasm = Path.Combine(ebDefault, "Code Cache", "wasm");
                if (!Directory.Exists(wasm)) return;
                if (Folders.Size(wasm) < 20L * 1024 * 1024) return;
                string aside = Path.Combine(ebDefault, "Code Cache.retired-wasm-" + DateTime.UtcNow.Ticks);
                Directory.Move(wasm, aside);
                System.Threading.Tasks.Task.Run(() => { try { Directory.Delete(aside, true); } catch { } });
            }
            catch { }   // in use (a browser still closing): try again next start
        }

        /// <summary>
        /// Put the hyphenation dictionaries TypoZen ships where Chromium looks for them. Without
        /// them `hyphens: auto` does nothing, so Justified never breaks a word. Must run before the
        /// browser starts: a page that asks too early gets no hyphenation until the next launch.
        /// </summary>
        private void SeedHyphenation(string userDataDir)
        {
            try
            {
                // Not _appDir: the browser is started before that is set.
                string source = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "hyphen-data");
                if (!Directory.Exists(source)) return;
                foreach (string version in Directory.GetDirectories(source))
                {
                    string to = Path.Combine(userDataDir, "EBWebView", "hyphen-data", Path.GetFileName(version));
                    Directory.CreateDirectory(to);
                    foreach (string f in Directory.GetFiles(version))
                    {
                        string dest = Path.Combine(to, Path.GetFileName(f));
                        if (!File.Exists(dest) || new FileInfo(dest).Length != new FileInfo(f).Length) File.Copy(f, dest, true);
                    }
                }
            }
            catch (Exception ex) { Program.PerfMark("hyphenation dictionary not placed: " + ex.Message); }
        }

        private Task<CoreWebView2Environment> StartWebView2Environment()
        {
            try
            {
                string userDataDir = CacheDir();
                if (!Directory.Exists(userDataDir)) Directory.CreateDirectory(userDataDir);
                RetireStaleCodeCache(userDataDir);
                RetireLeftoverEngineCache(userDataDir);
                SeedHyphenation(userDataDir);
                return CoreWebView2Environment.CreateAsync(null, userDataDir, BuildWebView2Options());
            }
            catch (Exception ex)
            {
                Program.PerfMark("WebView2 environment could not be started early: " + ex.Message);
                return null;
            }
        }

        /// <summary>Command-line switches for the browser process. One definition, so the
        /// early start and any later retry cannot drift apart.</summary>
        private CoreWebView2EnvironmentOptions BuildWebView2Options()
        {
            // With --debug, open the DevTools protocol on a fixed port so a test can drive
            // THIS process rather than a copy of the page in a separate browser.
            //
            // Every attempt to fix column switching until now was verified against
            // TypoZen_Template.html loaded in plain Chrome, where the fault does not occur --
            // so the tests passed and the app stayed broken, repeatedly. The harness needs to
            // attach to the real WebView2, with the real WPF host, real window size and real
            // focus behaviour. Off unless --debug, so an ordinary run never opens a port.
            string extraArgs =
                "--host-resolver-rules=\"MAP localapp 127.0.0.1, MAP docfolder 127.0.0.1, MAP localbooks 127.0.0.1, MAP localbooksp 127.0.0.1, MAP localview 127.0.0.1, MAP localload 127.0.0.1, MAP localloadp 127.0.0.1, MAP localpdf 127.0.0.1"
                + ", MAP " + ExtensionCatalog.HostName + " 127.0.0.1"
                + ", MAP " + QwenNarrator.Engine.HostName + " 127.0.0.1"
                + ", MAP " + QwenNarrator.Engine.PrivateHostName + " 127.0.0.1"
                + ", MAP " + BreezeNarrator.Engine.HostName + " 127.0.0.1"
                + ", MAP " + BreezeNarrator.Engine.PrivateHostName + " 127.0.0.1\""
                + " --disable-background-networking"
                // Not --disable-component-update: that also stops Chromium reading the hyphenation
                // dictionary already in the profile (SeedHyphenation). Updates are looked for at a
                // dead local address instead, so nothing is fetched.
                + " --component-updater=url-source=http://127.0.0.1:9/"
                + " --disable-sync"
                + " --no-first-run"
                + " --no-default-browser-check";
            if (Program.DebugLogEnabled)
            {
                extraArgs += " --remote-debugging-port=" + Program.RemoteDebugPort.ToString(System.Globalization.CultureInfo.InvariantCulture)
                           + " --remote-allow-origins=*";
            }            // Language is the spellcheck dictionary Chromium will load for Source
            // (a <textarea>). Preview uses Windows ISpellChecker instead: component
            // update is off, so Hunspell dictionaries never arrive, and WordNet is
            // not a spell list. Null here used to disable Source squiggles entirely.
            string lang = System.Globalization.CultureInfo.CurrentUICulture.Name;
            if (string.IsNullOrEmpty(lang)) lang = "en-US";
            return new CoreWebView2EnvironmentOptions(extraArgs, lang, null, false);
        }

        private async void InitializeWebViewAsync()
        {
            var border = (Border)FindElement("webViewContainer");
            if (border == null) return;

            var host = new WindowsFormsHost();
            host.Background = this.Background;
            // One WinForms panel holds editor + native reader WebViews (same bounds; one visible).
            _webViewPanel = new WinForms.Panel();
            _webViewPanel.Dock = WinForms.DockStyle.Fill;
            _webViewPanel.BackColor = _currentThemeBg;

            _webView = new WebView2();
            _webView.BackColor = _currentThemeBg;
            try { _webView.DefaultBackgroundColor = _currentThemeBg; } catch {}
            _webView.Dock = WinForms.DockStyle.Fill;
            _webViewPanel.Controls.Add(_webView);

            host.Child = _webViewPanel;
            border.Child = host;

            string userDataDir = CacheDir();
            if (!Directory.Exists(userDataDir)) Directory.CreateDirectory(userDataDir);

            try
            {
                // localapp/docfolder are virtual hosts served from disk by
                // SetVirtualHostNameToFolderMapping - they are not real names. Chromium still
                // runs a DNS lookup for them on every navigation, and on a machine whose DNS
                // is remote (a VPN, say) that NXDOMAIN round trip costs ~2 s *per navigation*
                // before the mapping is consulted. Measured here: 2,063 ms -> 61 ms.
                // Pinning them to loopback skips the lookup. localbooks / localview /
                // localload were added later, and Privacy Mode's localloadp / localbooksp
                // after that. Narration and the extensions host are appended from the same
                // constants the folder mapping uses (localnarration, localnarrationp,
                // localbreeze, localbreezep, localextensions). Each must stay on this list
                // or it pays the same NXDOMAIN cost. The app itself makes no network requests.
                // Second group: WebView2's browser process otherwise runs Chromium background
                // services on startup - component updates, Safe Browsing list refreshes, sync -
                // even though this app never requests a URL. Switched off here.
                //
                // Page loads are untouched: a document referencing a remote image still fetches
                // it. The cost is that such a fetch is no longer checked against a freshly
                // updated Safe Browsing list.
                //
                // NOT fully silent. Measured: the WebView2 browser process still holds two TLS
                // connections to Microsoft-owned addresses (40.99.x / 52.98.x, they vary per
                // run) from startup, with no page having requested anything. Seven flag
                // combinations were tried - domain-reliability, no-pings, no-service-autorun,
                // several --disable-features guesses, crash/breakpad - and none removed them.
                // The endpoint is NOT identified: it does not appear in the Windows DNS cache
                // (Chromium resolves independently) nor in --log-net-log output. Do not assume
                // it is any particular service without re-measuring.
                // This is runtime traffic, not the app's: the page issues no requests and no
                // document content is involved. Stopping it entirely needs something outside
                // the app - a firewall rule on msedgewebview2.exe (which would also block
                // remote images in documents), or machine-level Edge policy.
                // With --debug, open the DevTools protocol on a fixed port so a test can
                // drive THIS process rather than a copy of the page in a separate browser.
                //
                // Every attempt to fix column switching until now was verified against
                // TypoZen_Template.html loaded in plain Chrome, where the fault does not
                // occur -- so the tests passed and the app stayed broken, repeatedly. The
                // harness needs to attach to the real WebView2, with the real WPF host,
                // real window size and real focus behaviour. Off unless --debug, so an
                // ordinary run never opens a port.
                // Started before the XAML was parsed; usually finished by now. Falls back
                // to creating it here if the early start could not run.
                Task<CoreWebView2Environment> envTask = _envTask;
                if (envTask == null)
                {
                    envTask = CoreWebView2Environment.CreateAsync(null, userDataDir, BuildWebView2Options());
                    Program.PerfMark("WebView2 environment started late (no early task)");
                }
                var env = await envTask;
                Program.PerfMark("WebView2 environment ready");
                await _webView.EnsureCoreWebView2Async(env);
                Program.PerfMark("WebView2 controller ready");

                _webView.BackColor = _currentThemeBg;
                try { _webView.DefaultBackgroundColor = _currentThemeBg; } catch {}

                _webView.CoreWebView2.Settings.AreDevToolsEnabled = Program.DebugLogEnabled;
                _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
                // Disable Chromium page-find (Ctrl+F) and other browser accelerators.
                // Page-find was counting sidebar outline duplicates and failing to scroll #main-container.
                // NOTE: with this false, Ctrl+Z may never reach page JS or WPF KeyDown when WebView
                // has focus (older WebView2 builds lack AcceleratorKeyPressed). InstallEditorKeyFilter
                // hooks ComponentDispatcher.ThreadPreprocessMessage so undo/format chords always work.
                try { _webView.CoreWebView2.Settings.AreBrowserAcceleratorKeysEnabled = false; } catch {}
                _webView.CoreWebView2.SetVirtualHostNameToFolderMapping("localapp", _appDir, CoreWebView2HostResourceAccessKind.Allow);
                // Installed extensions are served from the cache folder the same way the
                // app's own files are, so the speech engine loads its model over a local
                // host name instead of reaching a CDN.
                try
                {
                    string ext = ExtensionCatalog.ExtensionsDir(CacheDir());
                    Directory.CreateDirectory(ext);
                    _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                        ExtensionCatalog.HostName, ext, CoreWebView2HostResourceAccessKind.Allow);
                    MapNarratorHosts(_webView.CoreWebView2);
                }
                catch (Exception ex) { LogFault("map extensions host", ex); }
                MapBookHosts();
                SweepAbandonedLoadDirs();
                SweepPendingImages();
                // At launch, which is what both sweeps' comments always claimed but only
                // the load one did: the book sweep ran on privacy-off and on clean exit,
                // so a copy that is repeatedly killed rather than closed never cleared
                // anything -- the one case a sweep exists for.
                try { EpubReader.SweepAbandonedPrivateSessions(); } catch { }
                MapLoadHosts();
                MapFolderOf(_currentFilePath, _webView, "docfolder", ref _mappedDocFolder);
                AttachEditorNavigationGuards(_webView.CoreWebView2);
                _webView.CoreWebView2.WebMessageReceived += CoreWebView2_WebMessageReceived;

                // PDF bytes for PDF.js, streamed from disk on request (see ShowPdf).
                try
                {
                    var pdfCore = _webView.CoreWebView2;
                    pdfCore.AddWebResourceRequestedFilter(PdfHost + "*", CoreWebView2WebResourceContext.All);
                    pdfCore.WebResourceRequested += (s, e) => ServePdfRequest(pdfCore, e);
                }
                catch (Exception ex) { LogFault("pdf host", ex); }

                // Native Ctrl+wheel still mutates ZoomFactor — mirror it into the status bar.
                try { _webView.ZoomFactorChanged += WebView_ZoomFactorChanged; } catch { }

                // Restore zoom before first paint (ZoomFactor is on the control, not CoreWebView2)
                ApplyZoomToWebView();
                UpdateZoomLabel();
                
                _webView.CoreWebView2.NavigationCompleted += (s, e) => {
                    Program.PerfMark("template navigation completed");
                    if (!e.IsSuccess)
                    {
                        if (_waiting) { LogFault("fast start: page " + e.WebErrorStatus, null); LeaveWaiting(); }
                        WinForms.MessageBox.Show("WebView navigation failed: " + e.WebErrorStatus, "Error", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Error);
                    }
                    // Navigation can reset zoom on some runtimes — re-apply
                    ApplyZoomToWebView();
                    UpdateZoomLabel();
                    if (!_waiting) _webView.Focus();

                    // The page starts with no speech engine and is told here whether one is
                    // installed. It loads nothing until a Kokoro voice is actually chosen.
                    RefreshExtensionState();

                    // The About version is set HERE rather than baked into the served HTML, so it
                    // is right whether or not the stamped copy of the template could be written.
                    // Program.AppVersion stays the single source; the page never holds a second.
                    try
                    {
                        string v = (Program.AppVersion ?? "").Replace("\\", "\\\\").Replace("'", "\'");
                        _webView.CoreWebView2.ExecuteScriptAsync(
                            "(function(){var e=document.getElementById('aboutVersion');" +
                            "if(e)e.textContent='Version " + v + "';})()");

                        // Reveal "Buy me a coffee" only when there is somewhere for it to go.
                        // The URL itself never crosses into the page - just the fact that one
                        // exists - so the button cannot be repointed by anything rendered.
                        if (!string.IsNullOrWhiteSpace(Program.SupportUrl))
                        {
                            _webView.CoreWebView2.ExecuteScriptAsync(
                                "(function(){var e=document.getElementById('aboutSupport');" +
                                "if(e)e.hidden=false;})()");
                        }
                    }
                    catch { }
                };

                string htmlPath = Path.Combine(_appDir, "TypoZen_Template.html");
                if (File.Exists(htmlPath))
                {
                    long ticks = PageAssetStamp(_appDir);

                    // Stamp ?v= onto script/link tags so module edits cannot stick in the
                    // WebView HTTP cache after a full navigation (query on the HTML alone
                    // is not enough — classic script src URLs were unversioned).
                    string navName = "TypoZen_Template.html";
                    try
                    {
                        string html = File.ReadAllText(htmlPath);
                        string v = ticks.ToString(System.Globalization.CultureInfo.InvariantCulture);
                        html = System.Text.RegularExpressions.Regex.Replace(
                            html,
                            @"src=""(js/modules/[^""]+\.js)(?:\?[^""]*)?""",
                            "src=\"$1?v=" + v + "\"");
                        html = System.Text.RegularExpressions.Regex.Replace(
                            html,
                            @"href=""(css/typozen\.css)(?:\?[^""]*)?""",
                            "href=\"$1?v=" + v + "\"");

                        // STAYS in the app folder, deliberately, and is skipped when that folder
                        // is read-only. The page is served from https://localapp/, which maps to
                        // the app folder, and every relative reference in it - modules, css, fonts
                        // - resolves against that origin. Serving the stamped copy from anywhere
                        // else means either breaking those references or moving the page to a
                        // second origin, and the origin is load-bearing: the page fetch()es
                        // localapp by name and keeps state keyed to it.
                        //
                        // Losing the stamp where the folder is read-only costs nothing that
                        // matters. Its job is to defeat the WebView cache after a MODULE EDIT,
                        // which is a development concern; an installed build's modules never
                        // change. The one user-visible part - the About version - is injected
                        // after navigation instead, so it is correct either way.
                        string stamped = Path.Combine(_appDir, "TypoZen_Template.runtime.html");
                        // Only when it would actually differ. The stamp is derived from
                        // module mtimes, so between edits every launch regenerated a file
                        // byte-identical to the one already there -- and rewrote it anyway.
                        // The app folder is a synced folder (OneDrive), where a write is not
                        // free even when the content is: it is an upload, a version, and a
                        // sync notification, on every start of the app, forever. Reading
                        // 30 KB back to compare costs less than the write it usually avoids.
                        bool needWrite = true;
                        try
                        {
                            if (File.Exists(stamped))
                                needWrite = !string.Equals(File.ReadAllText(stamped), html, StringComparison.Ordinal);
                        }
                        catch { needWrite = true; }   // unreadable: rewrite it
                        if (needWrite) File.WriteAllText(stamped, html);
                        navName = "TypoZen_Template.runtime.html";
                    }
                    catch { /* fall back to unstamped template */ }

                    Program.PerfMark(string.Format(
                        "navigating (webview {0}x{1} visible={2}, window visible={3})",
                        _webView.Width, _webView.Height, _webView.Visible, this.IsVisible));
                    // perf=1 switches on the page-side marks; absent, they are inert.
                    _editorPageUrl = "https://localapp/" + navName + "?v=" + ticks
                        + (Program.PerfEnabled ? "&perf=1" : "");
                    _webView.CoreWebView2.Navigate(_editorPageUrl);
                }
                else
                {
                    WinForms.MessageBox.Show("Cannot find TypoZen_Template.html in " + _appDir, "Error", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Error);
                }
            }
            catch (Exception ex)
            {
                if (_waiting) { LogFault("fast start: WebView2", ex); LeaveWaiting(); }
                WinForms.MessageBox.Show("Failed to initialize WebView2: " + ex.Message, "Error", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Error);
            }
        }

        private void CoreWebView2_WebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string msg = e.TryGetWebMessageAsString();
            if (string.IsNullOrEmpty(msg)) return;
            // Waiting unseen: the page has loaded, and nothing else it says may reach the settings.
            if (_waiting) { if (msg.StartsWith("ready", StringComparison.Ordinal)) HoldPageReady(); return; }
            OnPageMessage(sender, msg, e);
        }

        /// <param name="e">Null for the "ready" Wake held back.</param>
        private void OnPageMessage(object sender, string msg, CoreWebView2WebMessageReceivedEventArgs e)
        {
            // The PDF reader is a second copy of the template. Its own ready, prefs and
            // typing belong to an empty editor, and acting on them restores the session
            // twice or writes the empty page over the document that is open.
            bool fromPdf = (_pdfWebView != null && _pdfWebView.CoreWebView2 != null
                    && ReferenceEquals(sender, _pdfWebView.CoreWebView2))
                || (_pdfCoreDying != null && ReferenceEquals(sender, _pdfCoreDying));
            if (fromPdf && !PdfSurfaceMessageAllowed(msg))
                return;
            // Counts and headings describe the tab on screen, and each page sends them in its own
            // time: a long PDF is counted seconds after it opens. Late ones put the PDF's counts
            // on the document switched to, and its "not edited" with them, so unsaved changes
            // there were marked saved (2026-12-23).
            if (fromPdf != ActiveIsPdf() && (msg.StartsWith("stats:", StringComparison.Ordinal)
                    || msg.StartsWith("chapter:", StringComparison.Ordinal) || msg.StartsWith("progress:", StringComparison.Ordinal)))
                return;
            if (msg.StartsWith("sidebar_state:", StringComparison.Ordinal))
            {
                bool open = msg.Substring(14) == "1";
                if (fromPdf) _pdfPageSidebar = open; else _editorPageSidebar = open;
                if (fromPdf != ActiveIsPdf()) return;
            }
            // The Library page: its own lib_* messages, plus the shared tab and menu keys.
            if (_libraryWebView != null && _libraryWebView.CoreWebView2 != null
                && ReferenceEquals(sender, _libraryWebView.CoreWebView2))
            {
                if (HandleLibraryMessage(msg) || !LibrarySurfaceMessageAllowed(msg)) return;
            }
            else if (msg.StartsWith("lib_", StringComparison.Ordinal))
                return;
            if (msg.StartsWith("ready_pdf", StringComparison.Ordinal))
            {
                NotePdfPageReady();
                return;
            }

            // Files dropped on the page, to open as tabs. The page cannot see a dropped
            // file's path; it passes the files themselves (postMessageWithAdditionalObjects)
            // and WebView2 hands them over as CoreWebView2File with Path. A WPF AllowDrop on
            // the window cannot do this: the document area belongs to the browser process.
            if (msg == "overlay_closed")
            {
                EndHelpOverNative();
                return;
            }
            if (msg == "host_open_dropped")
            {
                var paths = new List<string>();
                try
                {
                    var objs = e.AdditionalObjects;
                    if (objs != null)
                        foreach (object o in objs)
                        {
                            var f = o as CoreWebView2File;
                            if (f != null && !string.IsNullOrEmpty(f.Path) && File.Exists(f.Path)) paths.Add(f.Path);
                        }
                }
                catch (Exception ex) { LogFault("dropped files", ex); }
                if (paths.Count > 0)
                    Dispatcher.BeginInvoke(new Action(() =>
                    {
                        foreach (string p in paths) EnqueuePendingOpen(p);
                        DrainPendingOpen();
                    }), DispatcherPriority.Normal);
                return;
            }

            // Unsaved text, a couple of seconds after typing pauses, or "nothing unsaved".
            if (msg.StartsWith("recovery_", StringComparison.Ordinal))
            {
                NoteRecoveryMessage(msg);
                return;
            }

            // Page-side startup marks, batched and flushed at "ready". Format: perf:<ms>|<label>
            // The page clock starts at navigation, so these are offsets within template load.
            if (msg.StartsWith("perf:", StringComparison.Ordinal))
            {
                int bar = msg.IndexOf('|');
                if (bar > 5) Program.PerfMark("        page +" + msg.Substring(5, bar - 5) + " ms  " + msg.Substring(bar + 1));
                return;
            }
            else if (msg.StartsWith("telemetry:", StringComparison.Ordinal))
            {
                // Only with --debug. Normal runs must not write a log beside the exe.
                if (!Program.DebugLogEnabled) return;
                try
                {
                    string logPath = System.IO.Path.Combine(CacheDir(), "debug.log");
                    Program.AppendBoundedLog(logPath, string.Format("[{0:HH:mm:ss.fff}] {1}\n", DateTime.Now, msg.Substring(10)));
                }
                catch { }
                return;
            }
            // --debug only. fault-autosave-app throws on the dispatcher so the
            // unhandled-exception handler actually runs, then checks autosave / persist
            // / File>Save. A MessageBox would hang the suite; SuppressFaultUi stops that.
            else if (msg == "debug_throw_ui")
            {
                if (!Program.DebugLogEnabled) return;
                Program.SuppressFaultUi = true;
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    throw new InvalidOperationException("debug_throw_ui");
                }), DispatcherPriority.Normal);
                return;
            }
            // --debug only: tests/ux-tour-app.mjs asks for a picture of the whole window
            // (TypoZen_DebugCapture.cs). A failure is written beside the target as .err.
            else if (msg.StartsWith("debug_capture:", StringComparison.Ordinal))
            {
                if (!Program.DebugLogEnabled) return;
                string target = msg.Substring("debug_capture:".Length);
                Dispatcher.BeginInvoke(new Action(async () =>
                {
                    try { await DebugCaptureWindowAsync(target); }
                    catch (Exception ex) { try { File.WriteAllText(target + ".err", ex.ToString()); } catch { } }
                }), DispatcherPriority.Background);
                return;
            }
            else if (msg.StartsWith("debug_menu:", StringComparison.Ordinal))
            {
                if (!Program.DebugLogEnabled) return;
                string arg = msg.Substring("debug_menu:".Length);
                Dispatcher.BeginInvoke(new Action(() => DebugMenu(arg)), DispatcherPriority.Normal);
                return;
            }
            else if (msg == "debug_save")
            {
                if (!Program.DebugLogEnabled) return;
                Dispatcher.BeginInvoke(new Action(() => SaveActiveTab(false)),
                    DispatcherPriority.Normal);
                return;
            }
            else if (msg == "debug_persist_session")
            {
                if (!Program.DebugLogEnabled) return;
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    try { SyncActiveTabFromEditor(); } catch { }
                    PersistTabSession();
                }), DispatcherPriority.Normal);
                return;
            }

            if (HandleReadAloudMessage(msg)) return;
            if (msg.StartsWith("format_menu:", StringComparison.Ordinal))
            {
                string st = msg.Substring("format_menu:".Length);
                Dispatcher.BeginInvoke(new Action(() => ShowFormatMenuAtCursor(st)));
                return;
            }
            else if (msg == "cmd:kokoro_ready")
            {
                // The engine finished loading its model. Nothing to do -- the menu already
                // reflects what is installed, not what has been loaded.
                return;
            }

            // Page-side zoom chords (editor focused) — most reliable path for hosted WebView2
            if (msg == "zoom:in")
            {
                ZoomBy(+ZoomStep);
                return;
            }
            if (msg == "zoom:out")
            {
                ZoomBy(-ZoomStep);
                return;
            }
            if (msg == "zoom:reset")
            {
                ResetZoom();
                return;
            }
            if (msg.StartsWith("pdf_export_info:", StringComparison.Ordinal))
            {
                // Out of the WebView's message callback before a modal dialog opens.
                string info = msg.Substring(16);
                Dispatcher.BeginInvoke(new Action(() => ShowPdfExportDialog(info)));
                return;
            }
            if (msg.StartsWith("pdf_modified:", StringComparison.Ordinal))
            {
                // The first annotation or form entry since opening or saving (10-pdf.js).
                if (_tabOpInProgress || msg.Substring(13) != "1" || !ActiveIsPdf()) return;
                var edited = ActiveTab();
                _pdfStashStale = true;
                if (!edited.PdfEdited)
                {
                    edited.PdfEdited = true;
                    RebuildTabStrip();
                    UpdateStatusDisplay();
                    RefreshEditingAvailability();
                }
                return;
            }
            if (msg.StartsWith("pdf_edit_mode:", StringComparison.Ordinal))
            {
                _pdfEditMode = msg.Substring(14);
                SetAnnotateChecks(_pdfEditMode);
                return;
            }
            if (msg.StartsWith("pdf_save_test:", StringComparison.Ordinal))
            {
                // Not inline: the save waits on the page, which cannot answer until this returns.
                string p = msg.Substring(14);
                Dispatcher.BeginInvoke(new Action(() => SavePdfForTest(p)), DispatcherPriority.Normal);
                return;
            }
            if (msg.StartsWith("pdf_ocr_status:", StringComparison.Ordinal))
            {
                // "Reading scanned pages 3 of 12", or why they cannot be read (10-pdf.js).
                string text = msg.Substring(15);
                if (_lblChapter != null && ActiveIsPdf()) _lblChapter.Text = text;
                return;
            }
            if (msg.StartsWith("pdf_export_test:", StringComparison.Ordinal))
            {
                StartPdfExportForTest(msg.Substring(16));
                return;
            }
            if (msg.StartsWith("pdf_export_progress:", StringComparison.Ordinal))
            {
                PdfExportProgress(msg.Substring(20));
                return;
            }
            if (msg.StartsWith("pdf_export_done:", StringComparison.Ordinal))
            {
                string done = msg.Substring(16);
                Dispatcher.BeginInvoke(new Action(() => PdfExportDone(done)));
                return;
            }
            if (msg.StartsWith("pdf_zoom_kept:", StringComparison.Ordinal))
            {
                KeepPdfZoom(msg.Substring(14));
                return;
            }
            if (msg.StartsWith("pdf_zoom:", StringComparison.Ordinal))
            {
                // "<pct>" or "<pct>,fit" while the page is fitted to the window.
                string[] z = msg.Substring(9).Split(',');
                int pct;
                if (int.TryParse(z[0], out pct) && pct > 0) _pdfZoomPct = pct;
                _pdfZoomFit = z.Length > 1 && z[1] == "fit";
                UpdateZoomLabel();
                return;
            }

            // A link in the document pointing somewhere outside it.
            //
            // Only http, https and mailto are ever handed to the shell. The address comes
            // from document content, and a document is not a trusted thing to be told
            // "start this" by: without the check, a link with a file: or a custom scheme
            // would be a way to make opening a note launch a program. Everything else that
            // looks like a path goes through open_doc below, which opens it as a document
            // and cannot run it.
            if (msg.StartsWith("open_external:", StringComparison.Ordinal))
            {
                try
                {
                    string url = Uri.UnescapeDataString(msg.Substring("open_external:".Length));
                    // Parse, do not pattern-match. See TryShellExternalUri.
                    if (!TryShellExternalUri(url))
                    {
                        NotifyLink("This link was not opened.\n\n" + url + "\n\nOnly http, https and mailto links are followed.");
                    }
                }
                catch (Exception ex)
                {
                    System.Diagnostics.Debug.WriteLine("open_external: " + ex.Message);
                }
                return;
            }

            // A link to another file, resolved against the document that contains it --
            // which only the host can do, because only the host knows where that document
            // lives. Opened the way File -> Open opens anything, never handed to the shell,
            // so a link to an .exe becomes a failed document open rather than a program.
            // "Show in Folder" on the link chip. Same resolution as open_doc, then the
            // same Explorer call the status-bar path already makes.
            if (msg.StartsWith("reveal_doc:", StringComparison.Ordinal))
            {
                try
                {
                    string full = ResolveLinkPath(Uri.UnescapeDataString(msg.Substring("reveal_doc:".Length)));
                    if (full == null) return;
                    if (File.Exists(full)) Folders.Show(full);
                    else NotifyLink("Link target not found:\n\n" + full);
                }
                catch (Exception ex) { System.Diagnostics.Debug.WriteLine("reveal_doc: " + ex.Message); }
                return;
            }

            if (msg.StartsWith("open_doc:", StringComparison.Ordinal))
            {
                try
                {
                    string full = ResolveLinkPath(Uri.UnescapeDataString(msg.Substring("open_doc:".Length)));
                    if (full == null) return;
                    if (File.Exists(full))
                    {
                        // Deferred, never straight from here. LoadFileFromPath pulls editor
                        // state with a blocking script call, and that result cannot arrive
                        // while this WebView2 message handler is still on the stack waiting
                        // for it: it stalls to the timeout and reports that the editor could
                        // not be reached. Session restore learned this the same way.
                        string openPath = full;
                        Dispatcher.BeginInvoke(new Action(delegate
                        {
                            try { LoadFileFromPath(openPath); }
                            catch (Exception ex)
                            {
                                NotifyLink("Could not open:\n\n" + openPath + "\n\n" + ex.Message);
                            }
                        }), DispatcherPriority.Background);
                    }
                    else NotifyLink("Link target not found:\n\n" + full);
                }
                catch (Exception ex) { System.Diagnostics.Debug.WriteLine("open_doc: " + ex.Message); }
                return;
            }

            // About -> "Report a problem or suggest a feature". Most readers arrive through
            // a Releases zip and never see the repository, so a feedback route that lives
            // only on GitHub is one nobody uses.
            // About -> "Buy me a coffee". Same shape as feedback: a fixed command, the host
            // holds the address, and it opens in the reader's own browser rather than in a
            // WebView the app controls - a payment page belongs somewhere the reader can see
            // the real address bar.
            if (msg == "support")
            {
                if (string.IsNullOrWhiteSpace(Program.SupportUrl)) return;
                try
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = Program.SupportUrl,
                        UseShellExecute = true
                    });
                }
                catch (Exception ex)
                {
                    System.Diagnostics.Debug.WriteLine("support link: " + ex.Message);
                }
                return;
            }

            if (msg == "open_user_guide")
            {
                // Help > Narration's "Open the User Guide": the same as Help > User Guide.
                Dispatcher.BeginInvoke(new Action(OpenUserGuide));
                return;
            }

            if (msg == "feedback")
            {
                try
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = Program.IssuesUrl,
                        UseShellExecute = true
                    });
                }
                catch (Exception ex)
                {
                    // A machine with no browser association must not take the editor down.
                    System.Diagnostics.Debug.WriteLine("feedback link: " + ex.Message);
                }
                return;
            }

            if (msg.StartsWith("ready", StringComparison.Ordinal))
            {
                Program.PerfMark("page reported ready (template JS initialised)");
                var prefs = LoadHostPrefs();
                bool savedBefore = File.Exists(PrefsPath());
                string lastFilePath = prefs.LastFilePath;

                if (_themesList.Count > 0)
                {
                    SendMsg("init_themes:" + ThemesJson());

                    // Tell the page WHICH theme, rather than letting it guess.
                    //
                    // init_themes hands over the list and nothing else, so the page chose
                    // with "state.themeIndex || 0" -- a value it seeds from its own
                    // localStorage. settings.json, which is meant to be the source of
                    // truth, never reached it. That worked only while localStorage
                    // happened to agree; when web storage was purged the page fell back to
                    // theme 0 and painted a dark page under light chrome, and then saved
                    // theme 0 over the real one, so the loss stuck.
                    try
                    {
                        _enableOnlineVoices = prefs.EnableOnlineVoices;
                        TypoZen_TTS.EnableOnlineVoices = OnlineVoicesUsable;
                        var tp = prefs.For(GetDocType(_currentFilePath));
                        if (ThemeIndexOf(tp) >= 0) SendMsg("set_theme:" + ThemeIndexOf(tp));
                        RestoreWindowsVoice(prefs.TtsVoiceId);
                        if (prefs.TtsSpeed > 0) _ttsSpeed = prefs.TtsSpeed;
                        _stopAtChapter = prefs.StopAtChapter;
                        SetMenuChecked("mStopAtChapter", _stopAtChapter);
                        SendMsg("cmd:stop_at_chapter:" + (_stopAtChapter ? "on" : "off"));
                    }
                    catch { }
                }

                ApplyRestoredViewSettings(true);   // the page is ready

                // Document tabs: start with one buffer
                EnsureAtLeastOneTab();
                RebuildTabStrip();

                // Multi-tab session first (Notepad-style). CLI file still opens/focuses after.
                bool restoredSession = false;
                bool queuedFileOpen = false;
                _restoringTabs = true;
                try
                {
                    SendMsg("restore_prefs:" + prefs.ToJson());

                    Program.PerfMark("session restore: begin");
                    restoredSession = TryRestoreTabSession();
                    if (RestoreRecoveredTabs(restoredSession) > 0) restoredSession = true;
                    if (restoredSession && ActiveTab() != null)
                        _awaitingPageTab = ActiveTab();
                    Program.PerfMark("session restore: done (" + _tabs.Count + " tabs)");

                    if (!restoredSession)
                    {
                        // Legacy single-file / scratchpad path
                        if (!string.IsNullOrEmpty(_initialFileToOpen) && File.Exists(_initialFileToOpen))
                        {
                            // fall through after block
                        }
                        else if (!string.IsNullOrEmpty(lastFilePath) && File.Exists(lastFilePath))
                        {
                            // Deferred for the same reason as the requested-file load below:
                            // LoadFileFromPath issues a blocking script call, which cannot
                            // complete while this WebView2 message handler is still running.
                            string lastToOpen = lastFilePath;
                            Dispatcher.BeginInvoke(new Action(() =>
                            {
                                Program.PerfMark("last file: load begin");
                                LoadFileFromPath(lastToOpen);
                                Program.PerfMark("last file: load done");
                            }), DispatcherPriority.Background);
                            restoredSession = true; // skip scratchpad
                            queuedFileOpen = true;
                        }
                        else if (savedBefore)
                        {
                            if (ActiveTab() != null)
                            {
                                ActiveTab().FilePath = null;
                                ActiveTab().IsDirty = false;
                            }
                            RebuildTabStrip();
                            restoredSession = true;
                        }
                    }
                }
                finally { _restoringTabs = false; }

                // CLI path: open/focus even when a session was restored
                if (!string.IsNullOrEmpty(_initialFileToOpen) && File.Exists(_initialFileToOpen))
                {
                    string fileToOpen = _initialFileToOpen;
                    LaunchRequest cliLaunch = _pendingLaunch;
                    _initialFileToOpen = null;
                    queuedFileOpen = true;
                    // Deferred out of this WebView2 message handler on purpose.
                    // LoadFileFromPath pulls editor state with a blocking script call, and
                    // that result cannot be delivered while we are still inside the handler
                    // that WebView2 is dispatching - it stalls for the full timeout instead
                    // (two 3s waits, ~6s of dead time on every cold open from Explorer).
                    Dispatcher.BeginInvoke(new Action(() =>
                    {
                        Program.PerfMark("requested file: load begin");
                        if (cliLaunch != null && cliLaunch.HasOpenHints)
                        {
                            cliLaunch.FilePath = fileToOpen;
                            OpenWithLaunchRequest(cliLaunch);
                        }
                        else
                            LoadFileFromPath(fileToOpen);
                        // It did not open (cancelled, unreadable): show the restored tab instead.
                        if (!_tabOpInProgress && _awaitingPageTab != null && ActiveTab() != null && ActiveTab() == _awaitingPageTab)
                            ShowTab(_awaitingPageTab);
                        Program.PerfMark("requested file: load done  <<< user sees their document");
                    }), DispatcherPriority.Background);
                }
                else if (!restoredSession)
                {
                    RebuildTabStrip();
                }

                // Session tabs (and the empty untitled) must be applied on a fresh
                // dispatcher turn. load_content posted from inside this ready handler
                // is how the page can keep showing Welcome while the chip already
                // names the restored file; switching away and back then "fixes" it
                // because that ShowTab is not inside WebMessageReceived.
                if (!queuedFileOpen)
                {
                    RebuildTabStrip();
                    int applyIdx = _activeTabIndex;
                    Dispatcher.BeginInvoke(new Action(() =>
                    {
                        if (applyIdx < 0 || applyIdx >= _tabs.Count) return;
                        ShowTab(_tabs[applyIdx]);
                    }), DispatcherPriority.Normal);
                }

                _editorReady = true;
                ShowRecoveryNotice();
                FlushPendingHandoffPaths();
                bool fastStart = _fastStart;
                Task.Run(() => FastStart.SyncSignInEntry(fastStart));
            }
            // Ctrl+W / Ctrl+Tab from the page. Deferred like open_file_path and the save
            // shortcut: a switch or close makes a blocking script call (the position snapshot,
            // the editor pull), which the WebView cannot answer until this callback returns.
            // Run inline, every Ctrl+Tab from the editor waited out the 400 ms snapshot budget
            // and switched without saving the reading position (measured 2026-09-30).
            else if (msg == "tab:close")
            {
                Dispatcher.BeginInvoke(new Action(CloseActiveTab), DispatcherPriority.Normal);
            }
            else if (msg == "tab:next")
            {
                Dispatcher.BeginInvoke(new Action(() => CycleTab(+1)), DispatcherPriority.Normal);
            }
            else if (msg == "tab:prev")
            {
                Dispatcher.BeginInvoke(new Action(() => CycleTab(-1)), DispatcherPriority.Normal);
            }
            else if (msg.StartsWith("cmd:search_web:", StringComparison.Ordinal))
            {
                try
                {
                    string query = Uri.EscapeDataString(msg.Substring(15));
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
                    {
                        FileName = "https://www.google.com/search?q=" + query,
                        UseShellExecute = true
                    });
                }
                catch { }
            }
            else if (msg.StartsWith("save_prefs:", StringComparison.Ordinal))
            {
                TakePagePrefs(msg.Substring(11));
            }
            else if (msg.StartsWith("stats:", StringComparison.Ordinal))
            {
                // words, chars, readTime, isDirty, totalLines, caretLine [, selWords, selChars]
                var parts = msg.Substring(6).Split(',');
                if (parts.Length >= 4)
                {
                    int selWords = 0, selChars = 0;
                    if (parts.Length >= 8)
                    {
                        int.TryParse(parts[6], out selWords);
                        int.TryParse(parts[7], out selChars);
                    }
                    if (_lblWordCount != null)
                    {
                        _lblWordCount.Text = selWords > 0 || selChars > 0
                            ? (Grouped(selWords.ToString()) + " / " + Grouped(parts[0]) + " words")
                            : parts[0].Length == 0 ? "" : (Grouped(parts[0]) + " words");   // a PDF not counted yet
                    }
                    if (_lblCharCount != null)
                    {
                        _lblCharCount.Text = selWords > 0 || selChars > 0
                            ? (Grouped(selChars.ToString()) + " / " + Grouped(parts[1]) + " chars")
                            : (Grouped(parts[1]) + " chars");
                    }
                    if (_lblReadingTime != null) _lblReadingTime.Text = ReadingTimeText(parts[2]);
                    bool dirty = parts[3] == "true";
                    _isDirty = dirty;
                    if (dirty) ArmAutosave();
                    // Not while a tab operation is in flight. Stats are debounced and the
                    // page is mid-swap, so this flag describes whichever document the page
                    // happens to hold -- not the tab this index now names. A book being
                    // opened marked the Markdown tab it replaced as unsaved.
                    // Nor before a restored tab has been put on the page at all.
                    if (!_tabOpInProgress
                        && ActiveTab() != null
                        && ActiveTab() != _awaitingPageTab)
                    {
                        var statsTab = ActiveTab();
                        // Books and native tabs are never dirty.
                        if (IsReadOnlyTab(statsTab)) dirty = false;
                        bool wasDirty = statsTab.IsDirty;
                        statsTab.IsDirty = dirty;
                        if (wasDirty != dirty) RebuildTabStrip();
                    }
                    if (_lblLineCount != null)
                    {
                        string total = parts.Length >= 5 ? parts[4] : "0";
                        string caret = parts.Length >= 6 ? parts[5] : "?";
                        // Ln current / total — answers "what line am I on?"
                        // Not Grouped(): a line number is a coordinate, not a count, and
                        // the search sidebar prints the same number raw in its gutter.
                        // Grouping here made one line read as "1,037" in the status bar
                        // and "1037" three inches to the left.
                        // A PDF reports its page in these fields (9th field "pdf").
                        bool pdfStats = parts.Length >= 9 && parts[8] == "pdf";
                        // The page holds the text without the newlines the file ends with
                        // (kept in TrailingNewlines so a save writes them back). One of them
                        // ends the last line; any more are blank lines the file really has,
                        // so count them: a file ending in a blank line said one line short.
                        int pageTotal;
                        if (!pdfStats && int.TryParse(total, out pageTotal) && !_tabOpInProgress
                            && ActiveTab() != null
                            && !IsReadOnlyTab(ActiveTab()))
                        {
                            string trail = (ActiveTab().TrailingNewlines ?? "").Replace("\r\n", "\n").Replace('\r', '\n');
                            if (trail.Length > 1) total = (pageTotal + trail.Length - 1).ToString();
                        }
                        _lblLineCount.Text = pdfStats ? ("Page " + caret + " of " + total) : ("Ln " + caret + "/" + total);
                    }
                    UpdateStatusDisplay();
                }
            }
            else if (msg.StartsWith("view_flags:", StringComparison.Ordinal))
            {
                // view_flags:focus=0,typewriter=1
                try
                {
                    string body = msg.Substring(11);
                    bool focusOn = body.Contains("focus=1");
                    bool typeOn = body.Contains("typewriter=1");
                    SetMenuChecked("mToggleFocus", focusOn);
                    SetMenuChecked("mToggleTypewriter", typeOn);
                }
                catch {}
            }
            // No save_content: / save_as_content: messages: saving pulls content
            // synchronously (SaveTabNow) so a reply can never land after the active tab
            // changed.
            else if (msg.StartsWith("image_data_req:", StringComparison.Ordinal))
            {
                // Fallback when the https://docfolder mapping does not serve the file.
                // Read the bytes here and hand them back as a data: URI — no virtual host,
                // no cross-origin question, works regardless of path oddities.
                // Answer every request: a silent return looked to the page exactly like a
                // lost reply, so it asked again for every missing picture.
                string rel = null;
                try
                {
                    rel = msg.Substring(15);
                    string pendingFile = ResolvePendingImage(rel);
                    if (pendingFile != null)
                    {
                        SendMsg("image_data:" + rel + "\n" + ImageDataUri(pendingFile));
                        return;
                    }
                    if (string.IsNullOrEmpty(_currentFilePath)) { SendMsg("image_missing:" + rel); return; }
                    // Reject path traversal early
                    if (rel.IndexOf("..", StringComparison.Ordinal) >= 0) { SendMsg("image_missing:" + rel); return; }
                    string docDir = Path.GetDirectoryName(Path.GetFullPath(_currentFilePath));
                    if (string.IsNullOrEmpty(docDir)) { SendMsg("image_missing:" + rel); return; }
                    string docDirPrefix = Path.GetFullPath(docDir);
                    if (!docDirPrefix.EndsWith(Path.DirectorySeparatorChar.ToString())
                        && !docDirPrefix.EndsWith(Path.AltDirectorySeparatorChar.ToString()))
                        docDirPrefix += Path.DirectorySeparatorChar;
                    string candidate = Path.GetFullPath(Path.Combine(docDir, rel.Replace('/', Path.DirectorySeparatorChar)));

                    // Must live under the document folder (trailing-separator prefix check).
                    if (!candidate.StartsWith(docDirPrefix, StringComparison.OrdinalIgnoreCase)) { SendMsg("image_missing:" + rel); return; }
                    if (!File.Exists(candidate)) { SendMsg("image_missing:" + rel); return; }
                    var info = new FileInfo(candidate);
                    if (info.Length > 12 * 1024 * 1024) { SendMsg("image_missing:" + rel); return; }   // don't inline huge files

                    string ext = (Path.GetExtension(candidate) ?? "").TrimStart('.').ToLowerInvariant();
                    // Only serve image types (not arbitrary co-located files).
                    if (ext != "png" && ext != "jpg" && ext != "jpeg" && ext != "gif"
                        && ext != "webp" && ext != "bmp" && ext != "svg")
                        { SendMsg("image_missing:" + rel); return; }
                    string mime =
                        ext == "jpg" || ext == "jpeg" ? "image/jpeg" :
                        ext == "gif" ? "image/gif" :
                        ext == "webp" ? "image/webp" :
                        ext == "bmp" ? "image/bmp" :
                        ext == "svg" ? "image/svg+xml" : "image/png";

                    string b64 = Convert.ToBase64String(File.ReadAllBytes(candidate));
                    SendMsg("image_data:" + rel + "\n" + "data:" + mime + ";base64," + b64);
                    return;
                }
                catch { }
                // Only an exception gets here: every other path has answered and returned.
                if (rel != null) { try { SendMsg("image_missing:" + rel); } catch { } }
            }
            else if (msg == "paste_plain")
            {
                // Ctrl+Shift+V in the page: Paste as Plain Text.
                Dispatcher.BeginInvoke(new Action(() => PasteFromClipboard(true)));
                return;
            }
            else if (msg.StartsWith("image_paste:", StringComparison.Ordinal))
            {
                // image_paste:<ext>:<base64>
                try
                {
                    string body = msg.Substring(12);
                    int sep = body.IndexOf(':');
                    string ext = sep > 0 ? body.Substring(0, sep) : "png";
                    string b64 = sep > 0 ? body.Substring(sep + 1) : "";
                    PasteImageBytes(Convert.FromBase64String(b64), ext);
                }
                catch (Exception ex)
                {
                    ThemedPrompt.Show("Could not save the image: " + ex.Message, "Paste image",
                        WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Error);
                }
            }
            else if (msg.StartsWith("export_html_content:", StringComparison.Ordinal))
            {
                string html = msg.Substring(20);
                ExecuteExportHtml(html);
            }
            else if (msg.StartsWith("search_mode:", StringComparison.Ordinal))
            {
                // Search mode's line for the status bar, empty when it ends. Kept per page:
                // the PDF reader is its own copy of the page with its own search.
                string line = msg.Substring(12);
                if (fromPdf) _searchModePdf = line; else _searchModeEditor = line;
                UpdateSearchModeStatus();
                // Answer with whether the status bar is on screen: a page that loaded after
                // the last change would otherwise not know to stand in with its own notice.
                if (line.Length > 0) PostStatusBarShown(sender as CoreWebView2);
            }
            else if (msg.StartsWith("menu_access:", StringComparison.Ordinal))
            {
                // Alt+<letter>, forwarded from the page. Open the top-level menu whose
                // access key matches — derived from the "_File" style headers, so it stays
                // correct if a header is renamed.
                OpenMenuByAccessKey(msg.Length > 12 ? msg[12] : '\0');
            }
            else if (msg.StartsWith("book_position:", StringComparison.Ordinal))
            {
                // Historical name: any saved path (epub or markdown) may remember a block.
                // "<block>" or "<block>|gen=<n>". A report without a generation is from
                // a page that has not been told one yet; treat it as current.
                string bpArg = msg.Substring(14);
                int bpGen = _docGen;
                int bar = bpArg.IndexOf("|gen=");
                if (bar >= 0)
                {
                    int.TryParse(bpArg.Substring(bar + 5), out bpGen);
                    bpArg = bpArg.Substring(0, bar);
                }
                if (bpGen != _docGen) return;
                int block;
                if (int.TryParse(bpArg, out block))
                {
                    // Not while a tab operation is in flight. The page debounces this, so a
                    // report armed by the document being left can arrive after the switch
                    // has already pointed _currentFilePath at the new one -- which wrote a
                    // .txt's block number against a book's path and reopened the book at
                    // its cover.
                    if (_tabOpInProgress) return;

                    // On the tab as well as against the path. The path store answers
                    // "reopen this file where I left it"; the tab answers "come back to
                    // this tab where I left it", which is a different question when the
                    // same file is open twice and the only one an untitled buffer can ask.
                    if (ActiveTab() != null)
                        ActiveTab().ResumeBlock = block;

                    string p = _currentFilePath;
                    if (!string.IsNullOrEmpty(p))
                    {
                        try
                        {
                            string full = Path.GetFullPath(p);
                            RememberBookPosition(full, block);
                            OnLibraryPositionUpdated(full, block);
                        }
                        catch { }
                    }
                }
            }
            else if (msg.StartsWith("define:", StringComparison.Ordinal))
            {
                AnswerDefinition(msg.Substring(7).Trim());
            }
            else if (msg.StartsWith("spell_check:", StringComparison.Ordinal))
            {
                HandleSpellCheck(msg.Substring(12));
            }
            else if (msg.StartsWith("spell_drop:", StringComparison.Ordinal))
            {
                string dropId = msg.Substring(11).Trim();
                if (dropId.Length > 0) _spellDropped[dropId] = 1;
            }
            else if (msg.StartsWith("spell_suggest:", StringComparison.Ordinal))
            {
                HandleSpellSuggest(msg.Substring(14));
            }
            else if (msg.StartsWith("spell_add:", StringComparison.Ordinal))
            {
                // On the spelling thread, in order with the checks queued before it.
                string addWord = msg.Substring(10).Trim();
                bool persist = !SuppressDocumentTraces();
                WindowsSpell.Post(() => WindowsSpell.Add(addWord, persist));
            }
            else if (msg.StartsWith("spell_ignore:", StringComparison.Ordinal))
            {
                string ignoreWord = msg.Substring(13).Trim();
                WindowsSpell.Post(() => WindowsSpell.Ignore(ignoreWord));
            }
            else if (msg.StartsWith("marks_set:", StringComparison.Ordinal))
            {
                // The page owns the format and sends the whole list; the host keys it
                // by path and writes it. Not while a tab operation is in flight, for the
                // same reason book_position is not: a report armed by the document being
                // left can arrive after _currentFilePath already points at the new one,
                // which would file one document's marks against another's path.
                if (_tabOpInProgress) return;
                string p = _currentFilePath;
                if (!string.IsNullOrEmpty(p))
                {
                    try { RememberBookmarks(Path.GetFullPath(p), msg.Substring(10)); }
                    catch { }
                }
            }
            else if (msg.StartsWith("view_state:", StringComparison.Ordinal))
            {
                // "view_state:<mode>,<columns>,<scroll>,<columnsLocked>,<scrollLocked>"
                //
                // Paint synchronously. mode_changed: updates Mode pills on this same
                // message thread. When view_state was deferred via BeginInvoke, a later
                // mode_changed could run first and then a stale view_state repainted
                // Source over a live WYSIWYG surface ("fake Source" on cold start).
                //
                // While a native tab is active the editor WebView still posts prefs
                // echoes; those must not overwrite PaintNativeChrome (Reader).
                if (ShouldIgnoreEditorModeChrome())
                    return;
                string[] p = msg.Substring(11).Split(',');
                if (p.Length >= 5)
                {
                    string vMode = p[0];
                    int vCols = p[1] == "2" ? 2 : 1;
                    string vScroll = p[2];
                    bool cLock = p[3] == "1";
                    bool sLock = p[4] == "1";
                    try
                    {
                        RenderViewSelectors(vMode, vCols, vScroll, cLock, sLock);
                        RefreshEditingAvailability();
                    }
                    catch { }
                }
            }
            else if (msg.StartsWith("sidebar_state:", StringComparison.Ordinal))
            {
                // Remembered, not just painted: a theme change recomputes the brushes and
                // has to repaint every stateful control. Without the field the sidebar
                // button kept whatever colour it was first given and drifted out of step
                // with the theme, since nothing else knew whether it was on.
                //
                // User toggles pin the sidebar open (or clear the pin when closed). Edge
                // hover does not send this — so hover cannot pin.
                _sidebarOpen = msg.Substring(14) == "1";
                _sidebarPinned = _sidebarOpen;
                UpdateChromeWatch();
                Dispatcher.BeginInvoke(new Action(() =>
                    SetToolbarActive(FindElement("btnToggleSidebar") as Button, _sidebarOpen)),
                    DispatcherPriority.Normal);
            }
            else if (msg.StartsWith("progress:", StringComparison.Ordinal))
            {
                // "progress:24" -- how far through the book, by words. Books only.
                string pct = msg.Substring(9);
                int pctNum;
                if (int.TryParse(pct, out pctNum) && !string.IsNullOrEmpty(_currentFilePath))
                {
                    try { RecordLibraryProgress(Path.GetFullPath(_currentFilePath), pctNum); } catch { }
                }
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (_lblProgress != null) _lblProgress.Text = string.IsNullOrEmpty(pct) ? "" : ("Progress: " + pct + "%");
                }));
            }
            else if (msg.StartsWith("chapter:", StringComparison.Ordinal))
            {
                // "chapter:<blockIndex>\t<title>" — index is for click-to-jump; empty title hides.
                string body = msg.Length > 8 ? msg.Substring(8) : "";
                int bi = -1;
                string title = body;
                int tab = body.IndexOf('\t');
                if (tab >= 0)
                {
                    int.TryParse(body.Substring(0, tab), out bi);
                    title = body.Substring(tab + 1);
                }
                else if (body.Length > 0 && body[0] >= '0' && body[0] <= '9')
                {
                    // Tolerate bare index with no title.
                    int.TryParse(body, out bi);
                    title = "";
                }
                _chapterBlockIndex = bi;
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    try
                    {
                        if (_lblChapter == null) _lblChapter = FindElement("lblChapter") as TextBlock;
                        if (_lblChapter != null)
                        {
                            _lblChapter.Text = string.IsNullOrEmpty(title) ? "" : title;
                            _lblChapter.Visibility = string.IsNullOrEmpty(title)
                                ? Visibility.Collapsed : Visibility.Visible;
                        }
                    }
                    catch { }
                }), DispatcherPriority.Background);
            }
            else if (msg == "focus_webview")
            {
                // The page asks for keyboard focus back. Alt chords (Alt+S) put WPF into
                // menu mode on the Alt key up, which moves focus to the menu bar after the
                // page has already focused its own control -- typing then went to the menu.
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    try { if (_webView != null) _webView.Focus(); } catch { }
                }), DispatcherPriority.Input);
            }
            else if (msg == "save_shortcut" || msg == "save_as_shortcut")
            {
                // Ctrl+S / Ctrl+Shift+S from the page. While the editor has focus the key
                // never reaches Window.KeyDown (the WebView's HWND is the browser process's),
                // so without this the shortcut did nothing at all while typing.
                // Deferred, as debug_save is: saving reads the editor synchronously, which
                // cannot complete inside the WebView's own message callback -- called inline
                // it silently saved nothing.
                bool asNew = msg == "save_as_shortcut";
                Dispatcher.BeginInvoke(new Action(() => SaveFromShortcut(asNew)), DispatcherPriority.Normal);
            }
            else if (msg.StartsWith("shortcut:", StringComparison.Ordinal))
            {
                // Ctrl+N / Ctrl+O / Ctrl+P / F11 / F12 from the page, which is the only thing that
                // sees them while the editor has focus. Deferred like the save shortcut: each
                // opens a dialog or reshapes the window, which must not happen inside the
                // WebView's message callback.
                string which = msg.Substring(9);
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (which == "new") NewTab();
                    else if (which == "open") OpenFile();
                    else if (which == "print") ExportPdf();
                    else if (which == "fullscreen") ToggleFullscreen();
                    else if (which == "zen") ToggleZenMode();
                    else if (which == "library") ToggleLibrary();
                }), DispatcherPriority.Normal);
            }
            else if (msg.StartsWith("alt_cues:", StringComparison.Ordinal))
            {
                // Alt held or released in the page, which is where the keyboard nearly
                // always is: underline the menus' access keys while it is held.
                ShowMenuKeyCues(msg == "alt_cues:1");
                return;
            }
            else if (msg == "reveal_chrome")
            {
                // Alt, forwarded from the page. Neither Window.KeyDown nor the message
                // filter sees it while the WebView owns focus: its HWND belongs to the
                // browser process, so those keys never reach our message loop.
                if (_chromeHidden)
                {
                    SetChromeHidden(false);
                    _chromeHideAfter = DateTime.UtcNow.AddMilliseconds(3000);
                }
            }
            else if (msg == "typing")
            {
                // Mark dirty immediately so leave/open cannot skip sync while stats lag.
                // Nor while a tab operation is in flight: the page is mid-swap, so this
                // describes whatever it currently holds rather than the tab this index names.
                if (_tabOpInProgress) { OnUserTyping(); return; }
                bool activeIsBook = ActiveTab() != null
                    && IsBookPath(ActiveTab().FilePath);
                if (!activeIsBook)
                {
                    _isDirty = true;
                    if (ActiveTab() != null)
                        ActiveTab().IsDirty = true;
                }
                OnUserTyping();
            }
            else if (msg.StartsWith("view_profile_applied:", StringComparison.Ordinal))
            {
                // The page has just put a view profile's colours on screen, with the document
                // it came with. The window chrome follows now, not when the profile was sent,
                // so the toolbar does not change a second before the page does.
                int ti;
                if (int.TryParse(msg.Substring(21), out ti) && ti >= 0 && ti < _themesList.Count
                    && ti == _currentThemeIndex && !ReferenceEquals(_themesList[ti], _chromeTheme))
                    ApplyThemeChrome(_themesList[ti]);
            }
            else if (msg == "load_done")
            {
                // Whatever failed before, this tab is loaded now: let it be retried again.
                _restagedBookTabId = -1;
                // Large staged open / book open finished — apply ZenSeek jump/highlight.
                ScheduleApplyPendingLaunch();
                // Re-apply THIS tab's view bag + position after content is really on the page.
                // Column remount must run before resume, or we land at the top again.
                try
                {
                    int idx = _activeTabIndex;
                    Dispatcher.BeginInvoke(new Action(() =>
                    {
                        try
                        {
                            if (idx < 0 || idx >= _tabs.Count || idx != _activeTabIndex) return;
                            var t = _tabs[idx];
                            ApplyTabView(t);
                            RequestTabResume(t);
                        }
                        catch { }
                    }), DispatcherPriority.Loaded);
                }
                catch { }
            }
            else if (msg.StartsWith("load_failed:", StringComparison.Ordinal))
            {
                // A book's payload is a staged file, and staged files go away.
                //
                // ShowBook writes book_<guid>.json into LoadStageDir() and sends the page a
                // https://localload/ URL for it. That directory is disposable by design:
                // StageLoadPayload prunes it at five minutes, Clear Stored Data empties it,
                // and turning Privacy Mode OFF deletes the whole private root the payload
                // was sitting in -- which is how this was found, switching back to a book
                // after the toggle and getting "Failed to fetch" over a novel that was still
                // perfectly readable on disk.
                //
                // The dialog's advice ("the tab still holds the file text") is true of a
                // markdown tab and false of a book: tab.Content is "" for DocKind.Book, so
                // there is nothing to push back. What a book tab does still have is its
                // .epub, and re-staging from that is exactly what opening it does. Do that
                // instead of reporting a failure the reader can do nothing about.
                //
                // Once. A book that genuinely cannot be read would otherwise re-open itself
                // forever, and the second failure is the one worth showing.
                if (TryRestageFailedTab()) return;
                ThemedPrompt.Show(
                    "Could not load the document into the editor.\n\n"
                    + (msg.Length > 12 ? msg.Substring(12) : "Unknown error")
                    + "\n\nThe tab still holds the file text; try switching away and back.",
                    "Load failed",
                    WinForms.MessageBoxButtons.OK,
                    WinForms.MessageBoxIcon.Warning);
                // Best-effort: push host buffer again as plain inline content.
                try
                {
                    if (ActiveTab() != null)
                    {
                        string c = ActiveTab().Content ?? "";
                        // 2 x 96 KB. A 205,842-character document is 9,234 over it, so this
                        // declined and said nothing while the dialog above promised "the tab
                        // still holds the file text" -- which was then simply not delivered.
                        // Re-staging from disk above is the real recovery; this remains for
                        // a dirty tab, whose edits exist nowhere else.
                        if (c.Length > 0 && c.Length <= LoadContentInlineMaxChars * 2)
                            SendMsg("load_content_plain:" + c);
                    }
                }
                catch { }
            }
            else if (msg.StartsWith("open_file_path:", StringComparison.Ordinal))
            {
                // MUST NOT run inline. We are inside the WebView's message callback, and
                // LoadFileFromPath blocks on a script round trip (SyncActiveTabFromEditor)
                // that the WebView cannot answer until this callback returns — so it waited
                // out the timeout. Defer to a fresh dispatcher turn so the round trip can
                // complete. Use Normal (not Background): large-file loads need the same
                // priority as menu Open, or nested script/message pumps starve.
                string path = msg.Substring(15);
                Dispatcher.BeginInvoke(new Action(() => LoadFileFromPath(path)),
                    DispatcherPriority.Normal);
            }
            else if (msg.StartsWith("mode_changed:", StringComparison.Ordinal))
            {
                // Word Wrap is enabled or greyed out by mode, so the field has to be
                // current before the refresh runs. RenderViewSelectors sets it too, from
                // view_state:, but a mode change is reported by both and whichever
                // arrives first must leave the same answer behind.
                //
                // Native HTML/PDF/media: ignore the hidden editor's mode (prefs often
                // restore "source") so Source does not light over Reader chrome.
                if (ShouldIgnoreEditorModeChrome())
                    return;
                string m = msg.Substring(13);
                if (string.IsNullOrEmpty(m)) m = "wysiwyg";
                _editorMode = m;
                // Keep Mode pillbox and _viewMode aligned (load_content_plain only posted
                // mode_changed without a view_state, so Source lit Reader after HTML→Source).
                if (string.Equals(m, "source", StringComparison.OrdinalIgnoreCase))
                    _viewMode = "source";
                else if (string.Equals(m, "reader", StringComparison.OrdinalIgnoreCase))
                    _viewMode = "reader";
                else
                    _viewMode = "preview";
                try
                {
                    SelectSegment("btnModeSource", _viewMode == "source");
                    SelectSegment("btnModePreview", _viewMode == "preview");
                    SelectSegment("btnModeReader", _viewMode == "reader");
                }
                catch { }
                Dispatcher.BeginInvoke(new Action(RefreshEditingAvailability),
                    DispatcherPriority.Normal);
            }
        }

        /// <summary>
        /// Host-owned settings.json fields. Page may update allowlisted view prefs only;
        /// document text is never stored here (tab session owns that).
        /// </summary>
        private enum DocType { Documents, Code, EPub, Pdf }

        /// <summary>
        /// The one list of code and markup extensions. It decides the Code document type (its
        /// view settings), which files open straight into Source, and -- through
        /// tests/file-types-selftest.mjs -- what the installer (tools/TypoZen.iss) and the Store
        /// package (tools/Build-Msix.ps1) offer under "Open with". It must hold every key of
        /// 08-code.js's CODE_LANGUAGES, plus markup and data read as plain text (.xsl, .xslt,
        /// .xhtml, .log, .csv). There were two lists and they disagreed: .xsl opened in Source
        /// with Documents settings, and .js, .ts and .cs opened in Preview (2026-09-29).
        /// </summary>
        internal static readonly string[] CodeExtensions = {
            ".json", ".jsonc", ".xml", ".xaml", ".axaml", ".csproj", ".props", ".targets", ".config",
            ".resx", ".svg", ".xsd", ".plist", ".xsl", ".xslt", ".html", ".htm", ".xhtml", ".css",
            ".cs", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".java", ".c", ".h", ".cpp", ".hpp",
            ".cc", ".go", ".rs", ".swift", ".kt", ".php", ".log", ".csv",
            ".bat", ".cmd", ".sh", ".bash", ".ps1", ".ini", ".yaml", ".yml", ".sql", ".toml", ".env" };

        private static bool IsCodePath(string path)
        {
            if (string.IsNullOrEmpty(path)) return false;
            string ext = (Path.GetExtension(path) ?? "").ToLowerInvariant();
            return ext.Length > 0 && Array.IndexOf(CodeExtensions, ext) >= 0;
        }

        private DocType GetDocType(string path)
        {
            if (string.IsNullOrEmpty(path)) return DocType.Documents;
            string ext = Path.GetExtension(path).ToLowerInvariant();
            if (ext == ".epub" || ext == ".docx") return DocType.EPub;
            if (ext == ".pdf") return DocType.Pdf;
            if (IsCodePath(path)) return DocType.Code;
            return DocType.Documents;
        }

        /// <summary>
        /// Show the status-bar encoding chip, or hide it. Pass the encoding the file was
        /// read as when it is not plain UTF-8; pass null when there is nothing to say.
        ///
        /// This replaced a modal MessageBox raised on every non-UTF-8 file opened. That
        /// dialog interrupted a read to announce something that only happens on save, gave
        /// no way to decline the conversion, and hid "never warn me again" behind a button
        /// labelled No -- the one button a hurried reader takes for "do not convert it".
        /// So opening only shows the fact here, and saving asks (ChooseSaveFormat).
        /// </summary>
        private void ShowEncodingChip(string encodingName)
        {
            if (_lblEncoding == null) return;
            if (string.IsNullOrEmpty(encodingName))
            {
                _lblEncoding.Visibility = Visibility.Collapsed;
                _lblEncoding.Text = "";
                return;
            }
            _lblEncoding.Text = encodingName;
            _lblEncoding.Visibility = Visibility.Visible;
        }

        private void SetMenuChecked(string name, bool isChecked)
        {
            var mi = FindElement(name) as MenuItem;
            if (mi != null) mi.IsChecked = isChecked;
        }

        // 0: all in words. 1: the mode in icons. 2: and without Scroll / Pages. 3: and without the
        // columns. Both are in View > Layout too; cut off at the window's edge they were no use.
        private int _commandRowShort;
        private readonly double[] _commandRowWidths = new double[4];
        private bool _commandRowSettling;

        private void FitCommandRow()
        {
            try
            {
                var bar = FindElement("topToolbar") as Border;
                var menuRow = FindElement("menuRow") as FrameworkElement;
                var cmd = FindElement("commandRow") as FrameworkElement;
                if (bar == null || menuRow == null || cmd == null || bar.ActualWidth <= 0) return;
                // The row sits in an Auto column, so its desired width is its whole width even
                // when the window clips it. Remember it for each way of showing it.
                if (_commandRowSettling) return;       // changed, not laid out yet: called again then
                if (cmd.DesiredSize.Width > 0) _commandRowWidths[_commandRowShort] = cmd.DesiredSize.Width;
                double room = bar.ActualWidth - bar.Padding.Left - bar.Padding.Right - menuRow.ActualWidth - 8;
                int to = 0;
                while (to < 3 && _commandRowWidths[to] > room) to++;
                if (to == _commandRowShort) return;
                _commandRowShort = to;
                bool words = to == 0;
                SetModeCaption("btnModeSource", "Source", "", words);
                SetModeCaption("btnModePreview", "Preview", "", words);
                ((UIElement)FindElement("grpScroll")).Visibility = to < 2 ? Visibility.Visible : Visibility.Collapsed;
                ((UIElement)FindElement("grpColumns")).Visibility = to < 3 ? Visibility.Visible : Visibility.Collapsed;
                _commandRowSettling = true;
                Dispatcher.BeginInvoke(new Action(() => { _commandRowSettling = false; FitCommandRow(); }), DispatcherPriority.Loaded);
                SetModeCaption("btnModeReader", "Reader", "", words);
            }
            catch { }
        }

        private void SetModeCaption(string name, string word, string glyph, bool words)
        {
            var b = FindElement(name) as Button;
            if (b == null) return;
            System.Windows.Automation.AutomationProperties.SetName(b, word);
            if (words)
            {
                b.Content = word;
                b.FontFamily = new FontFamily("Segoe UI Variable Text, Segoe UI");
                b.FontSize = 12;
                b.MinWidth = 46;
                b.Padding = new Thickness(8, 2, 8, 2);
            }
            else
            {
                b.Content = glyph;
                b.FontFamily = new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets");
                b.FontSize = 13;
                b.ClearValue(FrameworkElement.MinWidthProperty);
                b.ClearValue(Control.PaddingProperty);
            }
        }

        // The theme panel (Dark / Light / Mono columns and Customise) exists once. The status
        // bar borrows it from View > Theme for as long as its menu is open and hands it
        // back on close, so the two can never list different themes or ticks.
        private MenuItem _themePanelItem;
        private ContextMenu _themeChipMenu;

        private void OpenThemeChipMenu(FrameworkElement chip)
        {
            try
            {
                var item = _themePanelItem;
                var viewTheme = FindElement("mThemesMenu") as MenuItem;
                if (item == null || viewTheme == null || _themeChipMenu != null) return;
                viewTheme.Items.Remove(item);
                var cm = NewPointerMenu();
                cm.Items.Add(item);
                PlaceAboveChip(cm, chip);
                cm.Closed += (s, e) =>
                {
                    cm.Items.Remove(item);
                    // A theme saved from Customise rebuilds the panel while it is out; the new
                    // one is already in View > Theme, and this old one is dropped.
                    if (ReferenceEquals(_themePanelItem, item) && !viewTheme.Items.Contains(item))
                        viewTheme.Items.Add(item);
                    _themeChipMenu = null;
                    _returnEditorFocusPending = true;
                    Dispatcher.BeginInvoke(new Action(TryReturnEditorFocus), DispatcherPriority.ContextIdle);
                };
                _themeChipMenu = cm;
                cm.IsOpen = true;
            }
            catch { }
        }

        /// <summary>
        /// Above the status bar, right edges lined up: the theme and the zoom are at the window's
        /// right edge, so their menus grow leftwards into the window.
        /// </summary>
        private static void PlaceAboveChip(ContextMenu cm, FrameworkElement chip)
        {
            cm.PlacementTarget = chip;
            cm.Placement = System.Windows.Controls.Primitives.PlacementMode.Custom;
            cm.CustomPopupPlacementCallback = (popupSize, targetSize, offset) => new[] {
                new System.Windows.Controls.Primitives.CustomPopupPlacement(
                    new Point(targetSize.Width - popupSize.Width + MenuShadowRoom * VisualTreeHelper.GetDpi(chip).DpiScaleX,
                              -popupSize.Height - 4 + MenuShadowRoom * VisualTreeHelper.GetDpi(chip).DpiScaleY),
                    System.Windows.Controls.Primitives.PopupPrimaryAxis.Horizontal) };
        }

        /// <summary>The zoom menu last opened from the status bar.</summary>
        private ContextMenu _zoomChipMenu;

        /// <summary>
        /// A copy of View > Zoom above the percentage in the status bar (Ed, 2026-12-23). It stays
        /// open while zooming, as that menu does, with the percentage changing below it.
        /// </summary>
        private void ShowZoomMenu(FrameworkElement chip)
        {
            var cm = NewPointerMenu();
            MirrorMenuItems((MenuItem)FindElement("menuZoomGroup"), cm.Items);
            PlaceAboveChip(cm, chip);
            cm.Closed += (s, e) =>
            {
                _returnEditorFocusPending = true;
                Dispatcher.BeginInvoke(new Action(TryReturnEditorFocus), DispatcherPriority.ContextIdle);
            };
            _zoomChipMenu = cm;
            cm.IsOpen = true;
        }

        private void CloseThemeChipMenu()
        {
            try { if (_themeChipMenu != null) _themeChipMenu.IsOpen = false; } catch { }
        }

        /// <summary>
        /// Put a document type's saved look on the page: theme, margins, justification, line
        /// and paragraph spacing, text size -- as ONE message, applied by the page in one step.
        /// </summary>
        /// <param name="contentFollows">
        /// A new document is about to be loaded. The page then holds the look and applies it
        /// in the same step that lays the new document out, so the first paint is already the
        /// final one and the document is laid out once. Without it the page applies at once,
        /// re-anchoring the reader a single time.
        /// </param>
        /// <param name="columns">For a book: its column layout, applied with the look (0 = leave).</param>
        /// <remarks>
        /// This used to send six separate commands after the document was already on screen
        /// (a book only got them at load_done). Each re-broke every line and ran its own
        /// seek-back chain, so switching to a book showed it first in the previous tab's
        /// theme and font, then changed font, margins, spacing, background and size one at a
        /// time: 4.6 s and six visible states, the book paginated about five times (measured
        /// 2026-09-30). It also sent set_word_wrap, which the page has never handled; wrap is
        /// RefreshWordWrapMenuAvailability's, because Pages and Reader force it on.
        /// </remarks>
        /// <summary>
        /// How much the window will grow when it changes to the saved size for `columns`
        /// (ApplyColumnWindowGeometry), in WPF units: the saved rect minus the window now.
        /// Zero when nothing will change. The page converts it to its own pixels with the DPI
        /// scale sent beside it (WPF units x DPI scale = device pixels; device pixels /
        /// devicePixelRatio = CSS pixels, zoom included) -- dividing by the zoom alone was 25%
        /// out at 125% scaling.
        /// </summary>
        /// <remarks>
        /// The window follows the column count only after the page reports it, so a book opened
        /// from a one-column tab was laid out at the old width and again at the new one. With
        /// this the page lays it out once, at the width it is about to have (loadBookPayload).
        /// </remarks>
        private void PredictColumnWindowChange(int columns, out double dw, out double dh)
        {
            dw = 0; dh = 0;
            if (columns != 1 && columns != 2) return;
            if (columns == _viewColumns || this.WindowState != WindowState.Normal) return;
            Rect? next = _prefs.ColumnRect(columns == 2);
            if (!next.HasValue || next.Value.Width <= 0) return;
            dw = next.Value.Width - this.Width;
            dh = next.Value.Height - this.Height;
        }

        /// <summary>Device pixels per WPF unit for this window (1.25 at 125% scaling).</summary>
        private double WpfDpiScale()
        {
            try { return VisualTreeHelper.GetDpi(this).DpiScaleX; } catch { return 1.0; }
        }

        private void ApplyTheme(int idx)
        {
            if (idx < 0 || idx >= _themesList.Count) return;
            if (LibraryTakesThemePick(idx)) return;   // the Library's own theme
            _currentThemeIndex = idx;
            if (_themePickByUser) SaveThemeChoice();
            SendMsg("set_theme:" + idx);
            var t = _themesList[idx];

            ShowThemeAsChosen(idx);

            // The document's theme changed behind the Library: the picker keeps showing the
            // Library's, and ApplyThemeChrome leaves the window in it.
            if (LibraryOnScreen()) ShowThemeAsChosen(LibraryThemeIndex());
            ApplyThemeChrome(t);
        }

        /// <summary>Apply Bg/Tx/Hi to WPF chrome (shared by ApplyTheme and live preview).</summary>
        // The theme the window chrome was last painted with (a live-preview theme included), so
        // a view profile that leaves the theme as it is does not rebuild the chrome.
        private ThemeInfo _chromeTheme;

        private void ApplyThemeChrome(ThemeInfo t)
        {
            if (t == null) return;
            // While the Library is on screen the window wears the Library's theme, whatever
            // the hidden document applies meanwhile (TypoZen_Library.cs).
            if (LibraryOnScreen() && !IsLibraryTheme(t)) return;
            _chromeTheme = t;
            try
            {
                var conv = new BrushConverter();
                var bgBrush = (SolidColorBrush)conv.ConvertFromString(t.Bg); bgBrush.Freeze();
                var txBrush = (SolidColorBrush)conv.ConvertFromString(t.Tx); txBrush.Freeze();
                var hiBrush = (SolidColorBrush)conv.ConvertFromString(t.Hi); hiBrush.Freeze();

                var isLight = IsColorLight(t.Bg);
                DialogTheme.ApplyDwmWindowChrome(this, !isLight);
                var hoverBgBrush = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Bg, isLight ? -0.06f : 0.08f)); hoverBgBrush.Freeze();
                var borderBrush = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Bg, isLight ? -0.15f : 0.15f)); borderBrush.Freeze();
                var hoverTxBrush = (SolidColorBrush)conv.ConvertFromString(IsColorLight(t.Hi) ? "#000000" : "#FFFFFF"); hoverTxBrush.Freeze();
                var mutedTxBrush = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Tx, isLight ? 0.25f : -0.25f)); mutedTxBrush.Freeze();
                // Mode toggle: outline stronger than ActiveBorder alone (visible on light/parchment).
                _modeGhostBorder = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Bg, isLight ? -0.28f : 0.32f));
                _modeGhostBorder.Freeze();
                _modeGhostFg = txBrush;
                _modeSourceBorder = hiBrush;
                try
                {
                    var c = (Color)ColorConverter.ConvertFromString(t.Hi);
                    // 0x28 was too faint for every theme, not just the awkward ones: even
                    // Obsidian Pure, whose accent contrasts with its background at 19.5,
                    // produced a selection fill of only 1.400 against it (1.0 being
                    // invisible). Diluting any colour to 16% gives a weak result.
                    //
                    // 0x48 is the smallest opacity at which all 27 themes clear a 1.25
                    // contrast ratio, worst case 1.288. It is a single constant because a
                    // single constant is now sufficient: the three themes that needed more
                    // did so because their accent was too close to their background, and
                    // that is fixed in TypoZen_Themes.json where it belongs.
                    // tests/theme-contrast-selftest.mjs holds both halves of that.
                    c.A = SelectionFillAlpha;
                    _modeSourceBg = new SolidColorBrush(c);
                    _modeSourceBg.Freeze();
                }
                catch
                {
                    _modeSourceBg = Brushes.Transparent;
                }

                // The selected segment is painted with _modeSourceBg at the moment it is
                // rendered, so a theme change has to repaint it. Without this it kept
                // whatever brush it was first drawn with -- on startup that is the #33A855F7
                // purple default, which then sat there clashing with every warm theme.
                RenderViewSelectors(_viewMode, _viewColumns, _viewScroll,
                                    _viewColumnsLocked, _viewScrollLocked);
                // Painted from a message rather than from the view state, so it needs
                // repainting here too or it keeps the previous theme's accent.
                SetToolbarActive(FindElement("btnToggleSidebar") as Button, _sidebarOpen);

                this.Background = bgBrush;
                this.Foreground = txBrush;

                var wpfColor = bgBrush.Color;
                _currentThemeBg = System.Drawing.Color.FromArgb(wpfColor.A, wpfColor.R, wpfColor.G, wpfColor.B);
                if (_webView != null)
                {
                    _webView.BackColor = _currentThemeBg;
                    try { _webView.DefaultBackgroundColor = _currentThemeBg; } catch {}
                }
                var borderContainer = (Border)FindElement("webViewContainer");
                if (borderContainer != null)
                {
                    // The container too, not only the host inside it. It kept the XAML's
                    // navy, and where the WebView lands a pixel inside it after DPI rounding
                    // that navy showed as a line along the page's top and left edges -- in
                    // Zen, with nothing covering it (2026-09-29).
                    borderContainer.Background = bgBrush;
                    var h = borderContainer.Child as WindowsFormsHost;
                    if (h != null) h.Background = bgBrush;
                }

                this.Resources[SystemColors.MenuBrushKey] = bgBrush;
                this.Resources[SystemColors.MenuBarBrushKey] = bgBrush;
                this.Resources[SystemColors.MenuTextBrushKey] = txBrush;
                this.Resources[SystemColors.MenuHighlightBrushKey] = hiBrush;
                this.Resources[SystemColors.HighlightBrushKey] = hiBrush;
                this.Resources[SystemColors.HighlightTextBrushKey] = hoverTxBrush;
                this.Resources["TzThemeAccentBrush"] = hiBrush;
                this.Resources[SystemColors.ControlBrushKey] = bgBrush;
                this.Resources[SystemColors.ControlTextBrushKey] = txBrush;
                this.Resources[SystemColors.WindowBrushKey] = bgBrush;
                this.Resources[SystemColors.WindowTextBrushKey] = txBrush;
                this.Resources[SystemColors.ActiveBorderBrushKey] = borderBrush;

                var tc = txBrush.Color;
                Func<byte, SolidColorBrush> txAlpha = a =>
                {
                    var br = new SolidColorBrush(Color.FromArgb(a, tc.R, tc.G, tc.B));
                    br.Freeze();
                    return br;
                };
                var subtleHoverBrush = txAlpha(isLight ? (byte)0x10 : (byte)0x16);
                var subtlePressedBrush = txAlpha(isLight ? (byte)0x1A : (byte)0x22);
                var subtleFillBrush = txAlpha(isLight ? (byte)0x09 : (byte)0x0D);
                var hairlineBorderBrush = txAlpha(isLight ? (byte)0x1C : (byte)0x24);
                var popupBgBrush = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Bg, isLight ? 0.03f : 0.06f)); popupBgBrush.Freeze();
                this.Resources["TzSubtleHoverBrush"] = subtleHoverBrush;
                this.Resources["TzSubtlePressedBrush"] = subtlePressedBrush;
                this.Resources["TzSubtleFillBrush"] = subtleFillBrush;
                this.Resources["TzHairlineBorderBrush"] = hairlineBorderBrush;
                this.Resources["TzPopupBgBrush"] = popupBgBrush;
                this.Resources["TzMutedTextBrush"] = mutedTxBrush;

                var hc = hiBrush.Color;
                Func<byte, SolidColorBrush> hiAlpha = a =>
                {
                    var br = new SolidColorBrush(Color.FromArgb(a, hc.R, hc.G, hc.B));
                    br.Freeze();
                    return br;
                };
                this.Resources["TzAccentHoverBrush"] = hiAlpha(isLight ? (byte)0x28 : (byte)0x34);
                this.Resources["TzAccentPressedBrush"] = hiAlpha(isLight ? (byte)0x38 : (byte)0x46);

                // Elevated command surface (menu + active tab); tab strip keeps base bg.
                var chromeElevated = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Bg, isLight ? -0.06f : 0.08f));
                chromeElevated.Freeze();

                var topMenu = FindElement("topMenu") as Menu;
                if (topMenu != null)
                {
                    topMenu.Background = Brushes.Transparent;
                    topMenu.Foreground = txBrush;
                    foreach (object item in topMenu.Items)
                    {
                        var mi = item as MenuItem;
                        if (mi != null)
                        {
                            mi.ClearValue(MenuItem.ForegroundProperty);
                            mi.Background = Brushes.Transparent;
                            foreach (object subItem in mi.Items)
                            {
                                var subMi = subItem as MenuItem;
                                if (subMi != null)
                                {
                                    subMi.ClearValue(MenuItem.ForegroundProperty);
                                    subMi.ClearValue(MenuItem.BackgroundProperty);
                                    foreach (object subSubItem in subMi.Items)
                                    {
                                        var subSubMi = subSubItem as MenuItem;
                                        var subSubSep = subSubItem as Separator;
                                        if (subSubMi != null)
                                        {
                                            subSubMi.ClearValue(MenuItem.ForegroundProperty);
                                            subSubMi.ClearValue(MenuItem.BackgroundProperty);
                                        }
                                        else if (subSubSep != null) subSubSep.Background = borderBrush;
                                    }
                                }
                                else
                                {
                                    var sep = subItem as Separator;
                                    if (sep != null) sep.Background = borderBrush;
                                }
                            }
                        }
                    }
                }
                // Tab strip and command bar; seam is tabSeam (behind tabs), not a Border stroke.
                var tabBand = FindElement("tabBar") as Border;
                if (tabBand != null)
                {
                    tabBand.Background = bgBrush;
                    tabBand.BorderThickness = new Thickness(0);
                }
                var seam = FindElement("tabSeam") as System.Windows.Shapes.Rectangle;
                if (seam != null)
                {
                    seam.Fill = borderBrush;
                    seam.Visibility = _chromeHidden ? Visibility.Collapsed : Visibility.Visible;
                }
                foreach (string capName in new[] { "btnWinMin", "btnWinMax", "btnWinClose" })
                {
                    var cap = FindElement(capName) as Button;
                    if (cap == null) continue;
                    cap.ClearValue(Button.ForegroundProperty);
                    cap.ClearValue(Button.BackgroundProperty);
                    cap.ClearValue(Button.BorderBrushProperty);
                }
                var toolbar = FindElement("topToolbar") as Border;
                if (toolbar != null)
                {
                    toolbar.Background = chromeElevated;
                    toolbar.BorderBrush = hairlineBorderBrush;
                }
                var statusBar = FindElement("statusBar") as Border;
                if (statusBar != null)
                {
                    statusBar.Background = bgBrush;
                    statusBar.BorderBrush = hairlineBorderBrush;
                }
                var themeBorder = FindElement("themeIndicatorBorder") as Border;
                if (themeBorder != null)
                {
                    themeBorder.Background = hoverBgBrush;
                    themeBorder.BorderThickness = new Thickness(0);
                }
                var lblThemeName = FindElement("lblThemeName") as TextBlock;
                if (lblThemeName != null)
                {
                    lblThemeName.Text = "Theme: " + t.Name;
                    lblThemeName.Foreground = hiBrush;
                }
                SyncViewMenu();

                var lblStatus = FindElement("lblStatus") as TextBlock;
                if (lblStatus != null) lblStatus.Foreground = txBrush;
                var lblSearchMode = FindElement("lblSearchMode") as TextBlock;
                if (lblSearchMode != null) lblSearchMode.Foreground = txBrush;
                var lblFilePath = FindElement("lblFilePath") as TextBlock;
                if (lblFilePath != null) lblFilePath.Foreground = mutedTxBrush;
                var lblWordCount = FindElement("lblWordCount") as TextBlock;
                if (lblWordCount != null) lblWordCount.Foreground = txBrush;
                var lblLineCount = FindElement("lblLineCount") as TextBlock;
                if (lblLineCount != null) lblLineCount.Foreground = txBrush;
                var lblCharCount = FindElement("lblCharCount") as TextBlock;
                if (lblCharCount != null) lblCharCount.Foreground = mutedTxBrush;
                var lblReadingTime = FindElement("lblReadingTime") as TextBlock;
                if (lblReadingTime != null) lblReadingTime.Foreground = mutedTxBrush;
                var lblEncoding = FindElement("lblEncoding") as TextBlock;
                if (lblEncoding != null) lblEncoding.Foreground = mutedTxBrush;
                var lblZoom = FindElement("lblZoom") as TextBlock;
                if (lblZoom != null) lblZoom.Foreground = mutedTxBrush;

                _tabActiveBg = chromeElevated;
                _tabInactiveBg = Brushes.Transparent; // borderless labels on the strip
                _tabActiveBorder = borderBrush;
                _tabInactiveBorder = Brushes.Transparent;
                // Subtle lift on inactive hover (lighter/darker than title strip, softer than menu).
                _tabHoverBg = (SolidColorBrush)conv.ConvertFromString(AdjustHexBrightness(t.Bg, isLight ? -0.04f : 0.05f));
                _tabHoverBg.Freeze();
                _tabText = txBrush;
                _tabTextMuted = mutedTxBrush;
                RebuildTabStrip();
            }
            catch {}
        }

        private bool IsColorLight(string hex)
        {
            try
            {
                var c = (Color)ColorConverter.ConvertFromString(hex);
                double luminance = (0.299 * c.R + 0.587 * c.G + 0.114 * c.B) / 255.0;
                return luminance > 0.5;
            }
            catch { return false; }
        }

        private string AdjustHexBrightness(string hex, float factor)
        {
            try
            {
                var c = (Color)ColorConverter.ConvertFromString(hex);
                int r = (int)Math.Min(255, Math.Max(0, c.R + (255 * factor)));
                int g = (int)Math.Min(255, Math.Max(0, c.G + (255 * factor)));
                int b = (int)Math.Min(255, Math.Max(0, c.B + (255 * factor)));
                return string.Format("#{0:X2}{1:X2}{2:X2}", r, g, b);
            }
            catch { return hex; }
        }

        // --- Images -------------------------------------------------------------
        // The page is served from https://localapp/ (mapped to the app folder), so a
        // relative "![](pic.png)" beside the DOCUMENT would resolve against the app
        // folder and show a broken image. Map the current document's folder to a second
        // virtual host and rewrite relative image sources onto it at render time.
        private string _mappedDocFolder;

        /// <summary>
        /// Save a pasted/dropped image beside the document and return the relative path
        /// to reference it with. Assets live in "&lt;document&gt;-assets/" so they travel
        /// with the file and never collide between documents in one folder.
        /// </summary>
        /// <summary>
        /// Folder that holds a document's images. The name is sanitised because it ends up
        /// inside a URL: "my notes.md" produced "my notes-assets/", and the raw space made
        /// the image request fail silently. Save and prune must derive it identically.
        /// </summary>
        private static string AssetFolderName(string docPath)
        {
            string baseName = Path.GetFileNameWithoutExtension(docPath) ?? "document";
            string safe = Regex.Replace(baseName, @"[^A-Za-z0-9._-]+", "_").Trim('_');
            if (safe.Length == 0) safe = "document";
            return safe + "-assets";
        }

        // ---- Images pasted into an untitled document -----------------------------------
        //
        // The link carries its own folder key -- typozen-pending/<key>/image-....png -- so a
        // document restored next session still finds its images, and the first save finds
        // exactly the files the text references, whichever tab they were pasted in. Private
        // Mode keeps them in the session's temp folder, deleted at exit.

        private const string PendingPrefix = "typozen-pending/";
        private static readonly Regex PendingImageLink =
            new Regex(@"typozen-pending/([0-9a-f]{32})/(image-[A-Za-z0-9_.\-]{1,80})", RegexOptions.Compiled);

        private string PendingImagesDir(bool privateMode)
        {
            return privateMode ? Path.Combine(PrivateLoadDir(), "pending_images")
                               : Path.Combine(CacheDir(), "pending_images");
        }

        private string SavePendingImage(byte[] bytes, string extension)
        {
            if (bytes == null || bytes.Length == 0) return null;
            DocTab tab = ActiveTab();
            if (tab == null) return null;
            if (string.IsNullOrEmpty(tab.PendingKey)) tab.PendingKey = Guid.NewGuid().ToString("N");
            string dir = Path.Combine(PendingImagesDir(SuppressDocumentTraces()), tab.PendingKey);
            Directory.CreateDirectory(dir);
            string ext = string.IsNullOrEmpty(extension) ? "png" : extension.TrimStart('.').ToLowerInvariant();
            if (!Regex.IsMatch(ext, "^[a-z0-9]{1,5}$")) ext = "png";
            string name = "image-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "." + ext;
            for (int i = 2; File.Exists(Path.Combine(dir, name)) && i < 500; i++)
                name = "image-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "-" + i + "." + ext;
            File.WriteAllBytes(Path.Combine(dir, name), bytes);
            return PendingPrefix + tab.PendingKey + "/" + name;
        }

        /// <summary>The file behind a pending link, or null. Private folder first.</summary>
        private string ResolvePendingImage(string rel)
        {
            if (string.IsNullOrEmpty(rel) || !rel.StartsWith(PendingPrefix, StringComparison.Ordinal)) return null;
            var m = PendingImageLink.Match(rel);
            if (!m.Success || m.Index != 0 || m.Length != rel.Length) return null;
            foreach (bool priv in new[] { true, false })
            {
                string f = Path.Combine(PendingImagesDir(priv), m.Groups[1].Value, m.Groups[2].Value);
                if (File.Exists(f)) return f;
            }
            return null;
        }

        private static string ImageDataUri(string file)
        {
            string ext = (Path.GetExtension(file) ?? "").TrimStart('.').ToLowerInvariant();
            string mime = ext == "jpg" || ext == "jpeg" ? "image/jpeg" : ext == "gif" ? "image/gif"
                        : ext == "webp" ? "image/webp" : ext == "bmp" ? "image/bmp"
                        : ext == "svg" ? "image/svg+xml" : "image/png";
            return "data:" + mime + ";base64," + Convert.ToBase64String(File.ReadAllBytes(file));
        }

        /// <summary>
        /// At a document's first save: copy each pending image the text references into the
        /// document's image folder and rewrite its link. Copies, not moves: the pending files
        /// are deleted only once the save has succeeded (FinishAdoptingPendingImages), so a
        /// failed save leaves everything as it was.
        /// </summary>
        private string AdoptPendingImages(string text, string docPath,
                                          List<KeyValuePair<string, string>> rewrites, List<string> adopted)
        {
            if (string.IsNullOrEmpty(text) || text.IndexOf(PendingPrefix, StringComparison.Ordinal) < 0) return text;
            string docDir = Path.GetDirectoryName(Path.GetFullPath(docPath));
            string assetDirName = AssetFolderName(docPath);
            string assetDir = Path.Combine(docDir, assetDirName);
            var done = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (Match m in PendingImageLink.Matches(text))
            {
                if (done.ContainsKey(m.Value)) continue;
                string src = ResolvePendingImage(m.Value);
                if (src == null) continue;                 // leave a link we cannot back with a file
                Directory.CreateDirectory(assetDir);
                string name = m.Groups[2].Value;
                string stem = Path.GetFileNameWithoutExtension(name), ext = Path.GetExtension(name);
                for (int i = 2; File.Exists(Path.Combine(assetDir, name)) && i < 500; i++) name = stem + "-" + i + ext;
                File.Copy(src, Path.Combine(assetDir, name));
                string rel = assetDirName + "/" + name;
                done[m.Value] = rel;
                rewrites.Add(new KeyValuePair<string, string>(m.Value, rel));
                adopted.Add(src);
            }
            foreach (var kv in done) text = text.Replace(kv.Key, kv.Value);
            return text;
        }

        private void FinishAdoptingPendingImages(List<KeyValuePair<string, string>> rewrites, List<string> adopted, bool tellPage)
        {
            foreach (string f in adopted) { try { File.Delete(f); } catch { } }
            if (tellPage && rewrites.Count > 0)
            {
                var sb = new StringBuilder("rewrite_image_links:");
                foreach (var kv in rewrites) sb.Append(kv.Key).Append('\t').Append(kv.Value).Append('\n');
                SendMsg(sb.ToString());
            }
        }

        /// <summary>
        /// Pending images nothing will come back for: folders untouched for 30 days (a tab
        /// closed unsaved, a session not kept). Run at launch.
        /// </summary>
        private void SweepPendingImages()
        {
            try
            {
                var root = new DirectoryInfo(PendingImagesDir(false));
                if (!root.Exists) return;
                foreach (var d in root.GetDirectories())
                    if ((DateTime.UtcNow - d.LastWriteTimeUtc).TotalDays > 30) { try { d.Delete(true); } catch { } }
            }
            catch { }
        }

        private string SaveImageBesideDocument(byte[] bytes, string extension)
        {
            if (bytes == null || bytes.Length == 0) return null;
            if (string.IsNullOrEmpty(_currentFilePath))
            {
                ThemedPrompt.Show(
                    "Save the document first.\n\nImages are stored next to the file, so TypoZen needs to know where it lives.",
                    "Paste image", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Information);
                return null;
            }

            string docDir = Path.GetDirectoryName(Path.GetFullPath(_currentFilePath));
            string assetDirName = AssetFolderName(_currentFilePath);
            string assetDir = Path.Combine(docDir, assetDirName);
            Directory.CreateDirectory(assetDir);

            string ext = string.IsNullOrEmpty(extension) ? "png" : extension.TrimStart('.').ToLowerInvariant();
            if (!Regex.IsMatch(ext, "^[a-z0-9]{1,5}$")) ext = "png";

            string name = "image-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "." + ext;
            string full = Path.Combine(assetDir, name);
            for (int i = 2; File.Exists(full) && i < 500; i++)
            {
                name = "image-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "-" + i + "." + ext;
                full = Path.Combine(assetDir, name);
            }

            File.WriteAllBytes(full, bytes);
            MapFolderOf(_currentFilePath, _webView, "docfolder", ref _mappedDocFolder);
            return assetDirName + "/" + name;   // forward slashes: this goes into markdown
        }

        /// <summary>
        /// Remove asset files that the saved document no longer references.
        ///
        /// Deliberately runs on SAVE, not on every edit: deleting an image and undoing
        /// before saving must not cost you the file. Files go to the Recycle Bin, never
        /// a hard delete, and only files inside THIS document's own "-assets" folder are
        /// ever touched — an image you referenced by an absolute or shared path is not
        /// ours to remove.
        /// </summary>
        private void PruneOrphanedAssets(string docPath, string savedContent)
        {
            try
            {
                if (string.IsNullOrEmpty(docPath)) return;
                string full = Path.GetFullPath(docPath);
                string docDir = Path.GetDirectoryName(full);
                string baseName = Path.GetFileNameWithoutExtension(full);
                string assetDirName = AssetFolderName(full);
                string assetDir = Path.Combine(docDir, assetDirName);
                if (!Directory.Exists(assetDir)) return;

                // Every file here that this folder's documents still mention. Documents that
                // share the folder (notes.md and notes.txt) are asked too, or saving one would
                // recycle the other's images. If one cannot be read, nothing is recycled.
                var files = new List<string>();
                foreach (string file in Directory.GetFiles(assetDir)) files.Add(Path.GetFileName(file));
                var referenced = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                CollectAssetNames(savedContent, assetDirName, files, referenced);
                if (referenced.Count == files.Count) return;
                foreach (string sibling in Directory.GetFiles(docDir))
                {
                    if (string.Equals(Path.GetFullPath(sibling), full, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!Path.GetFileName(sibling).StartsWith(baseName + ".", StringComparison.OrdinalIgnoreCase)
                        && !string.Equals(AssetFolderName(sibling), assetDirName, StringComparison.OrdinalIgnoreCase)) continue;
                    // A book, a PDF, a picture or a video of the same name links to nothing here.
                    if (IsBookPath(sibling) || IsPdfPath(sibling)
                        || (IsNativePath(sibling) && !IsHtmlPath(sibling))) continue;
                    // Too big to read during a save (notes.zip): not known, so nothing is recycled.
                    if (new FileInfo(sibling).Length > 20000000) return;
                    string enc;
                    CollectAssetNames(ReadTextFileDetect(sibling, out enc), assetDirName, files, referenced);
                }
                // Open tabs may still hold unsaved image refs for this asset folder.
                for (int ti = 0; ti < _tabs.Count; ti++)
                {
                    var t = _tabs[ti];
                    if (t == null || string.IsNullOrEmpty(t.FilePath)) continue;
                    string tFull = Path.GetFullPath(t.FilePath);
                    if (string.Equals(tFull, full, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!string.Equals(Path.GetDirectoryName(tFull), docDir, StringComparison.OrdinalIgnoreCase)) continue;
                    CollectAssetNames(t.Content, assetDirName, files, referenced);
                }

                int recycled = 0;
                foreach (string file in Directory.GetFiles(assetDir))
                {
                    if (referenced.Contains(Path.GetFileName(file))) continue;
                    try
                    {
                        Microsoft.VisualBasic.FileIO.FileSystem.DeleteFile(
                            file,
                            Microsoft.VisualBasic.FileIO.UIOption.OnlyErrorDialogs,
                            Microsoft.VisualBasic.FileIO.RecycleOption.SendToRecycleBin);
                        recycled++;
                    }
                    catch { }
                }

                // Tidy the folder away once nothing is left in it
                if (recycled > 0 && Directory.GetFiles(assetDir).Length == 0
                    && Directory.GetDirectories(assetDir).Length == 0)
                {
                    try { Directory.Delete(assetDir); } catch { }
                }
            }
            catch { }
        }

        /// <summary>
        /// Which of <paramref name="files"/> a text mentions as "folder/name", however it does:
        /// ![](..), with a title, &lt;img src&gt;, a reference link, a plain link. It looks for
        /// the name, not the syntax: only ![](..) counted before 0.30.3, so a picture shown any
        /// other way was recycled on save. A mention in passing keeps a file, which is harmless.
        /// </summary>
        private static void CollectAssetNames(string text, string assetDirName, List<string> files,
                                              HashSet<string> referenced)
        {
            if (string.IsNullOrEmpty(text)) return;
            for (int at = 0; (at = text.IndexOf(assetDirName, at, StringComparison.OrdinalIgnoreCase)) >= 0; )
            {
                at += assetDirName.Length;
                if (referenced.Count == files.Count) return;
                if (at >= text.Length || (text[at] != '/' && text[at] != '\\')) continue;
                // To the end of the line: a name may hold spaces and brackets. Long enough for
                // the longest name with every character written as %XX%XX%XX.
                int from = at + 1, max = Math.Min(text.Length, from + 2400);
                int end = text.IndexOfAny(new[] { '\n', '\r' }, from, max - from);
                string raw = text.Substring(from, (end < 0 ? max : end) - from);
                string html = System.Net.WebUtility.HtmlDecode(raw);
                string plain = Regex.Replace(raw, @"\\([!-/:-@\[-`{-~])", "$1");     // Markdown's a\_b
                string[] ways = { raw, html, plain, Uri.UnescapeDataString(raw), Uri.UnescapeDataString(html) };
                foreach (string name in files)
                {
                    if (referenced.Contains(name)) continue;
                    foreach (string way in ways)
                        if (way.StartsWith(name, StringComparison.OrdinalIgnoreCase)) { referenced.Add(name); break; }
                }
            }
        }
        // --- Chrome visibility -----------------------------------------------------
        // "always" (default), "auto" (hidden until the pointer nears the top), or
        // "typing" (visible until you start writing, then hidden until you reach for it).
        //
        // The pointer is polled rather than handled via MouseMove: the editor is a
        // WebView2 inside a WindowsFormsHost, an HWND child that swallows mouse input, so
        // WPF never sees the cursor while it is over your text.
        // How far into the bottom of the window counts as reaching for the scrubber, and
        // how far past its edge still counts -- the pointer often overshoots onto the
        // taskbar, and losing the scrubber at that moment is exactly when it is wanted.
        private const double BottomBandPx = 56;
        private const double BottomReachPx = 24;

        private bool _chromeHidden;
        private DispatcherTimer _chromeWatch;
        private DateTime _chromeHideAfter = DateTime.MaxValue;
        // Device-independent pixels. Generous on purpose: a thin strip is a game of
        // pixel-hunting, and the cost of revealing too eagerly is trivial.
        private const int ChromeHotZonePx = 28;     // how close to the top counts as "reaching for it"
        private const int TitleBarReachPx = 80;     // also reveal from the title bar above the client area
        private const int ChromeHideDelayMs = 400;  // grace period so overshooting does not flicker

        private void StartChromeWatch()
        {
            if (_chromeWatch == null)
            {
                _chromeWatch = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(60) };
                _chromeWatch.Tick += (s, e) => ChromeWatchTick();
            }
            // Not "return if it exists": once UpdateChromeWatch can stop it, the object
            // outliving a Stop must still be restartable.
            if (!_chromeWatch.IsEnabled) _chromeWatch.Start();
        }

        /// <summary>
        /// Run the pointer watch only while a setting actually needs it.
        /// </summary>
        /// <remarks>
        /// The condition is ChromeWatchTick's own guard, stated once: chrome auto-hide, or
        /// an unpinned sidebar with edge-reveal switched on. Nothing used to stop the timer
        /// -- turning both settings off left it ticking for the life of the process, waking
        /// the UI thread ~17 times a second to re-read that guard and return. Cheap per
        /// tick, but it keeps the process off idle and out of the OS timer coalescing that
        /// a laptop on battery depends on. Every caller goes through here so the start
        /// condition and the tick's guard cannot drift apart.
        /// </remarks>
        private void UpdateChromeWatch()
        {
            if (_prefs.ChromeAutoHide || (_prefs.SidebarAutoHide && !_sidebarPinned))
            {
                StartChromeWatch();
                return;
            }
            try { if (_chromeWatch != null) _chromeWatch.Stop(); } catch { }
        }

        /// <summary>True while a menu or toolbar dropdown is open — never hide under it.</summary>
        /// <summary>The menus ChromeWatchTick polls. Created by the XAML load, never replaced.</summary>
        private Menu[] _chromeWatchMenus;

        private bool IsAnyMenuOpen()
        {
            try
            {
                // Resolved once. This is reached on most watch ticks (~17/s while chrome
                // auto-hide is on -- nearTop and nearLeft short-circuit it only when the
                // pointer is in a reveal band), and looking four controls up by name every
                // time to get objects that cannot have changed is work for nothing.
                if (_chromeWatchMenus == null)
                {
                    var found = new List<Menu>(4);
                    foreach (string name in new[] { "topMenu" })
                    {
                        var m = FindElement(name) as Menu;
                        if (m != null) found.Add(m);
                    }
                    // Nothing found means the tree is not up yet, not that there are no
                    // menus: cache that and the answer is "no menu is ever open" forever.
                    if (found.Count == 0) return false;
                    _chromeWatchMenus = found.ToArray();
                }

                for (int i = 0; i < _chromeWatchMenus.Length; i++)
                {
                    Menu menu = _chromeWatchMenus[i];
                    if (menu.IsKeyboardFocusWithin) return true;
                    foreach (object item in menu.Items)
                    {
                        var mi = item as MenuItem;
                        if (mi != null && mi.IsSubmenuOpen) return true;
                    }
                }
            }
            catch { }
            return false;
        }

        private void ChromeWatchTick()
        {
            // Always run while auto-hide is on, or while the sidebar can edge-reveal —
            // which needs both the setting (View → Sidebar Auto-hide, off by default)
            // and a sidebar the user has actually closed.
            if (!_prefs.ChromeAutoHide && (_sidebarPinned || !_prefs.SidebarAutoHide)) return;
            try
            {
                // Convert the physical cursor position into the SAME units as ActualWidth
                // (device-independent pixels). Comparing raw screen pixels against DIPs
                // made the hot zone wrong by the display scale factor — about 4 logical
                // pixels on a 150% display, which is impossible to hit on purpose.
                var screenPos = WinForms.Control.MousePosition;
                Point p = PointFromScreen(new Point(screenPos.X, screenPos.Y));
                double x = p.X;
                double y = p.Y;

                double chromeBottom = ChromeHeight();
                // Reveal from anywhere in the top band INCLUDING the title bar above the
                // client area (y is negative there) — moving the pointer to the top of the
                // window is the natural gesture, and it used to sail straight past.
                bool nearTop = ShouldRevealChrome(x, y, chromeBottom, _chromeHidden);

                // The bottom band brings the scrubber back on its own, without disturbing
                // the menu. Reading with no chrome at all is the point of auto-hide, and
                // reaching for the scrubber should not also flash the toolbar back.
                bool nearBottom = ShouldRevealScrubber(x, y);
                if (nearBottom != _bottomHover)
                {
                    _bottomHover = nearBottom;
                    ApplyChromeVisibility();
                }

                // Extreme left edge: temporary sidebar unless the user pinned it open —
                // and only when the reveal has been asked for. With the setting off the
                // band is dead, so the tick can still be running for chrome auto-hide
                // without the side panel following the pointer.
                bool nearLeft = _prefs.SidebarAutoHide && ShouldRevealSidebar(x, y);
                if (nearLeft != _leftHover)
                {
                    _leftHover = nearLeft;
                    if (!_sidebarPinned)
                    {
                        // Closing is deferred: the page refuses edge-close while the
                        // pointer is over #sidebar, and the stay band covers the full
                        // sidebar width. Immediate close at 280px used to yank the bar
                        // shut under Match case / Whole word (right side of the search row).
                        if (nearLeft)
                            SendMsg("cmd:sidebar_edge:1");
                        else
                            SendMsg("cmd:sidebar_edge:0");
                    }
                }

                if (!_prefs.ChromeAutoHide) return;

                // Keep chrome up while the pointer is in the left band too: collapsing the
                // toolbar resizes the WebView and slides the sidebar controls under the
                // cursor mid-click.
                if (nearTop || nearLeft || IsAnyMenuOpen())
                {
                    _chromeHideAfter = DateTime.MaxValue;
                    if (_chromeHidden) SetChromeHidden(false);
                    return;
                }

                // Pointer is away. Hide again after a grace period.
                if (!_chromeHidden)
                {
                    if (_chromeHideAfter == DateTime.MaxValue)
                        _chromeHideAfter = DateTime.UtcNow.AddMilliseconds(ChromeHideDelayMs);
                    else if (DateTime.UtcNow >= _chromeHideAfter)
                        SetChromeHidden(true);
                }
            }
            catch { }
        }

        /// <summary>
        /// Pure reveal test, in device-independent pixels relative to the window client
        /// area. y is negative over the title bar. Split out so the geometry can be
        /// asserted directly rather than by chasing a real cursor.
        /// </summary>
        internal bool ShouldRevealChrome(double x, double y, double chromeBottom, bool currentlyHidden)
        {
            if (x < 0 || x > ActualWidth) return false;
            if (y < -TitleBarReachPx) return false;
            double limit = currentlyHidden ? ChromeHotZonePx : chromeBottom + 12;
            return y <= limit;
        }

        /// <summary>
        /// Pure bottom-band test, in the same device-independent pixels as ActualWidth.
        /// Split out for the same reason ShouldRevealChrome is: the alternative is asserting
        /// against a real cursor, and the watcher moves the pointer state out from under any
        /// test that tries.
        /// </summary>
        internal bool ShouldRevealScrubber(double x, double y)
        {
            if (x < 0 || x > ActualWidth) return false;
            return y >= ActualHeight - BottomBandPx && y <= ActualHeight + BottomReachPx;
        }

        /// <summary>
        /// Extreme left strip (and a little past the outer edge). Reveals the outline/search
        /// sidebar temporarily unless the user pinned it open with the toolbar/menu toggle.
        /// Hysteresis: thin strip to *open*; full sidebar width to *stay* once open (edge
        /// hover sticky via _leftHover, or pinned via _sidebarOpen). Match case / Whole word
        /// sit on the right of the 280px bar — stay band must cover those buttons.
        /// </summary>
        internal bool ShouldRevealSidebar(double x, double y)
        {
            if (y < -TitleBarReachPx || y > ActualHeight + BottomReachPx) return false;
            // Stay wide while the bar is open so chrome auto-hide and edge-close do not
            // fire mid-click on search options.
            bool stayWide = _leftHover || _sidebarOpen;
            double limit = stayWide ? LeftStayPx : LeftHotZonePx;
            return x >= -LeftReachPx && x <= limit;
        }

        // Full caption with tab chips vs slim strip (drag + min/max/close only).
        private const double CaptionHeightExpanded = 30;
        private const double CaptionHeightCollapsed = 24;

        private double ChromeHeight()
        {
            // The caption band (slim and empty in Zen), and the command row when it is up.
            double h = 0;
            var band = FindElement("tabBar") as FrameworkElement;
            if (band != null && band.Visibility == Visibility.Visible)
                h += band.ActualHeight > 0 ? band.ActualHeight : CaptionHeightCollapsed;
            var bar = FindElement("topToolbar") as FrameworkElement;
            if (bar != null && bar.Visibility == Visibility.Visible) h += bar.ActualHeight;
            return h > 0 ? h : CaptionHeightCollapsed;
        }

        private void SetChromeHidden(bool hidden)
        {
            _chromeHidden = hidden;
            ApplyChromeVisibility();
        }

        /// <summary>
        /// One place decides what chrome is on screen.
        ///
        /// Three surfaces, two sources of truth. The View menu toggles say what the reader
        /// wants kept -- menu, scrubber, status bar -- and auto-hide temporarily overrides
        /// all three so a page of prose has nothing around it. Restoring does not turn
        /// things back on blindly: it returns to whatever the toggles ask for, so a reader
        /// who has switched the status bar off does not get it back every time the pointer
        /// brushes the top of the window.
        ///
        /// The scrubber is the exception that made this worth centralising: it lives in the
        /// page rather than the shell, so it is set by message, and while auto-hide is on it
        /// answers to the pointer being near the bottom instead of the top.
        /// </summary>
        private void ApplyChromeVisibility()
        {
            bool menuGone   = _chromeHidden;
            bool statusGone = _chromeHidden || !_prefs.StatusBar;
            bool scrubGone  = !_prefs.Scrubber || (_chromeHidden && !_bottomHover);

            var bar = FindElement("topToolbar") as UIElement;
            if (bar != null) bar.Visibility = menuGone ? Visibility.Collapsed : Visibility.Visible;

            var scroller = FindElement("tabScroller") as UIElement;
            if (scroller != null) scroller.Visibility = menuGone ? Visibility.Collapsed : Visibility.Visible;
            UpdateLibraryPinVisibility();
            UpdateTabScrollButtons();
            // A tab opened while the strip was hidden has not been scrolled to yet.
            if (!_chromeHidden) Dispatcher.BeginInvoke(new Action(ScrollActiveTabIntoView), DispatcherPriority.Loaded);

            var sbar = FindElement("statusBar") as UIElement;
            if (sbar != null) sbar.Visibility = statusGone ? Visibility.Collapsed : Visibility.Visible;

            // Search mode shows in the status bar; while the bar is gone the page stands in
            // with its own notice, so tell both pages when that changes. Posted directly:
            // SendMsg reaches only the surface on screen, and the other page must not keep
            // a stale answer.
            if (_statusShownSent != !statusGone)
            {
                _statusShownSent = !statusGone;
                if (_webView != null) PostStatusBarShown(_webView.CoreWebView2);
                if (_pdfWebView != null) PostStatusBarShown(_pdfWebView.CoreWebView2);
            }

            if (scrubGone != _scrubberSuppressed)
            {
                _scrubberSuppressed = scrubGone;
                SendToAllPages(scrubGone ? "cmd:scrubber_off" : "cmd:scrubber_on");
            }

            bool hidden = menuGone;

            // Zen hides the window buttons too (Ed, 2026-09-29): ─□× over a page of prose
            // broke the promise of no UI. The band itself stays, slim and empty in the
            // page's colour, as the page's top margin: collapsing it put the text against
            // the top edge, far closer than the footer is to the bottom. The pointer at the
            // top brings everything back (ShouldRevealChrome goes by ChromeHotZonePx).
            var band = FindElement("tabBar") as Border;
            if (band != null)
            {
                band.Visibility = Visibility.Visible;
                band.Height = hidden ? CaptionHeightCollapsed : CaptionHeightExpanded;
                band.BorderThickness = new Thickness(0);
            }
            foreach (string capName in new[] { "btnWinMin", "btnWinMax", "btnWinClose" })
            {
                var cap = FindElement(capName) as UIElement;
                if (cap != null) cap.Visibility = hidden ? Visibility.Collapsed : Visibility.Visible;
            }
            var seam = FindElement("tabSeam") as System.Windows.Shapes.Rectangle;
            if (seam != null)
                seam.Visibility = hidden ? Visibility.Collapsed : Visibility.Visible;

            // Keep WindowChrome caption height in sync so drag/double-click still match the strip.
            try
            {
                var chrome = WindowChrome.GetWindowChrome(this);
                if (chrome != null)
                    chrome.CaptionHeight = hidden ? CaptionHeightCollapsed : CaptionHeightExpanded;
            }
            catch { }
        }

        private bool _scrubberSuppressed;
        private bool _bottomHover;
        private bool _leftHover;
        /// <summary>True when the user opened the sidebar with the toggle (stays until closed).</summary>
        private bool _sidebarPinned = true;
        private const int LeftHotZonePx = 10;
        /// <summary>
        /// While edge-open (or while _leftHover), keep the left band live across the full
        /// sidebar (#sidebar is 280px) plus slack so the search option buttons stay usable.
        /// </summary>
        private const int LeftStayPx = 340;
        private const int LeftReachPx = 24;

        /// <summary>The reading scrubber, which lives in the page.</summary>
        private void SetScrubberVisible(bool on)
        {
            _prefs.Scrubber = on;
            ApplyChromeVisibility();
            if (!_applyingRestoredSettings) SaveWindowState();
        }

        /// <summary>
        /// One switch, because the old "hide while typing" and "auto-hide" behaved almost
        /// identically — auto-hide already retracted on the first keystroke as well as on
        /// pointer-away, so the second option earned nothing.
        /// </summary>
        /// <summary>
        /// A menu took the keyboard off the editor. Closing it does not give the caret back.
        /// </summary>
        private bool _returnEditorFocusPending;

        private void HookChromeMenuFocusReturn()
        {
            foreach (string name in new[] { "topMenu" })
            {
                var menu = FindElement(name) as Menu;
                if (menu == null) continue;
                foreach (object item in menu.Items)
                {
                    var mi = item as MenuItem;
                    if (mi == null) continue;
                    mi.SubmenuClosed += OnChromeMenuClosed;
                }
            }
        }

        private void OnChromeMenuClosed(object sender, RoutedEventArgs e)
        {
            // A nested item (Open Recent) bubbles this. Only the menu that just closed
            // should hand the caret back; doing it while that menu is still open steals
            // the access key the user is about to press.
            var mi = sender as MenuItem;
            if (mi == null || !ReferenceEquals(e.OriginalSource, mi)) return;
            if (_nativeSurfaceVisible) return;
            _returnEditorFocusPending = true;
            Dispatcher.BeginInvoke(new Action(TryReturnEditorFocus), DispatcherPriority.ContextIdle);
        }

        /// <summary>
        /// Alt+F, S saves, then the caret is gone: the menu took keyboard focus from the
        /// WebView and closing it leaves focus on the menu bar. Hand focus back and tell
        /// the page to put the caret where it was. While a dialog has the window (Save As,
        /// Open), wait until it is active again.
        /// </summary>
        private void TryReturnEditorFocus()
        {
            if (!_returnEditorFocusPending) return;
            if (!IsActive) return;
            _returnEditorFocusPending = false;
            if (_nativeSurfaceVisible) return;
            // Pointing from File to Edit closes File and opens Edit in one step. Taking focus
            // for the editor then would shut Edit as it opens, so a user could not run the
            // pointer along the bar (Ed, 2026-12-03). Edit's own close hands the caret back.
            if (AnyTopMenuOpen()) return;
            try { if (_webView != null) _webView.Focus(); } catch { }
            SendMsg("cmd:restore_editor_focus");
        }

        private bool AnyTopMenuOpen()
        {
            var topMenu = FindElement("topMenu") as Menu;
            if (topMenu == null) return false;
            foreach (object item in topMenu.Items)
            {
                var mi = item as MenuItem;
                if (mi != null && mi.IsSubmenuOpen) return true;
            }
            return false;
        }

        /// <summary>
        /// Open the top-level menu whose access key matches, and move keyboard focus to it.
        /// Focus matters: without it the menu opens but the arrow keys keep going to the
        /// editor, because the WebView still owns input.
        /// </summary>
        internal bool OpenMenuByAccessKey(char key)
        {
            if (key == '\0') return false;
            key = char.ToLowerInvariant(key);
            var topMenu = FindElement("topMenu") as Menu;
            if (topMenu == null) return false;

            if (_chromeHidden) SetChromeHidden(false);
            _chromeHideAfter = DateTime.MaxValue;   // keep it up while a menu is being used

            foreach (object item in topMenu.Items)
            {
                var mi = item as MenuItem;
                if (mi == null) continue;
                string header = mi.Header as string;
                if (string.IsNullOrEmpty(header)) continue;
                int us = header.IndexOf('_');
                if (us < 0 || us + 1 >= header.Length) continue;
                if (char.ToLowerInvariant(header[us + 1]) != key) continue;

                try
                {
                    Activate();
                    Focus();                     // pull input back from the WebView's HWND
                    mi.Focus();
                    Keyboard.Focus(mi);
                    mi.IsSubmenuOpen = true;
                }
                catch { }
                return true;
            }
            return false;
        }

        private void SetChromeAutoHide(bool on)
        {
            _prefs.ChromeAutoHide = on;
            SetMenuChecked("mChromeAutoHide", on);

            _chromeHideAfter = DateTime.MaxValue;
            if (!on) SetChromeHidden(false);
            // Pointer watch also drives left-edge sidebar hover when the bar is unpinned
            // and that reveal is switched on.
            UpdateChromeWatch();
            // Starts visible either way: you watch it retract rather than wondering where
            // it went, which is what makes the behaviour discoverable without a tutorial.
            if (!_applyingRestoredSettings) SaveWindowState();
        }

        /// <summary>F12. Unlike the menu item, it hides at once: whoever pressed the key knows how to get back.</summary>
        private void ToggleZenMode()
        {
            SetChromeAutoHide(!_prefs.ChromeAutoHide);
            if (_prefs.ChromeAutoHide) SetChromeHidden(true);
        }

        /// <summary>The page reports typing; hide the chrome if that is the chosen mode.</summary>
        private void OnUserTyping()
        {
            if (!_prefs.ChromeAutoHide) return;
            if (_chromeHidden) return;
            if (IsAnyMenuOpen()) return;
            SetChromeHidden(true);
            _chromeHideAfter = DateTime.MaxValue;
        }

        /// <summary>
        /// View > Reset View Settings: everything about how documents look and are laid out goes
        /// back to its default, for every kind of document and every open tab, whichever tab is
        /// showing (Ed, 2026-12-23). It used to reach only the kind on screen, and only that page.
        /// </summary>
        private void ResetViewSettings()
        {
            if (WindowStyle == WindowStyle.None) ToggleFullscreen();
            if (WindowState != WindowState.Normal) WindowState = WindowState.Normal;

            ChangePrefs(p => p.ResetLook());
            _libraryThemeName = null;

            ForgetPdfZooms();
            foreach (var t in _tabs)
            {
                bool book = IsBookTab(t);
                t.ViewMode = "";
                t.Columns = book ? new HostPrefs().For(DocType.EPub).Columns : 1;
                t.Scroll = book ? "" : "scroll";
            }

            try { File.Delete(WindowStatePath()); } catch { }
            ApplyDefaultWindowBounds();
            ApplyColumnWindowGeometry(_viewColumns);

            if (ActiveTab() != null) ApplyTabView(ActiveTab());
            // As at startup: the setters show each value, and must not save it as the choice for
            // the kind of document on screen.
            bool applying = _applyingRestoredSettings;
            _applyingRestoredSettings = true;
            try
            {
                SetFontType(0);
                SetZoom(1.0);
                SetChromeAutoHide(false);
                SetSidebarAutoHide(false);
                SetStatusBarVisible(true);
                SetScrubberVisible(true);
                SetPdfThemeColours(false);
                SetDocxPrintLayout(true);
            }
            finally { _applyingRestoredSettings = applying; }
            // Typeface, Focus Mode, Typewriter Scrolling, the sidebar, and the PDF viewer's layout
            // and zoom are each page's own.
            SendToAllPages("cmd:view_defaults");
            if (LibraryOnScreen())
            {
                int lib = LibraryThemeIndex();
                ShowThemeAsChosen(lib);
                ApplyThemeChrome(_themesList[lib]);
                PushLibraryTheme();
            }
            SaveWindowState();
        }

        private void SetWordWrap(bool on)
        {
            ChangeLook(l => l.WordWrap = on);
            // Only push the body class when wrap can take effect. Preference is still
            // stored so leaving Pages/Reader restores what the user chose.
            if (IsWordWrapApplicable())
                SendMsg(on ? "cmd:wordwrap_on" : "cmd:wordwrap_off");
            RefreshEditingAvailability();
        }

        /// <summary>
        /// Word wrap only affects Source and scroll Preview. In Pages / Reader / epub the
        /// page axis is horizontal, so unwrap was overridden in CSS (and used to look like
        /// a corrupt book). Grey the menu item out instead of leaving a live-looking tick.
        /// </summary>
        /// <summary>True when the active tab is on the native WebView surface (not editor Source).</summary>
        private bool ActiveTabIsNativeSurface()
        {
            if (ActiveTab() != null && IsNativeTab(ActiveTab()))
                return true;
            // Path alone is not enough: HTML may be editor Source while still ending in .html.
            return _nativeSurfaceVisible && IsNativePath(_currentFilePath);
        }

        private bool IsWordWrapApplicable()
        {
            if (!IsDocumentEditable()) return false;
            // Source always wraps via the textarea path.
            if (string.Equals(_viewMode, "source", StringComparison.OrdinalIgnoreCase)) return true;
            if (string.Equals(_editorMode, "source", StringComparison.OrdinalIgnoreCase)) return true;
            // Preview: only when scrolling, not paginated.
            return !_isPageAdvanceMode && !string.Equals(_viewScroll, "pagination", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Group a count with the local thousands separator: 40772 -> "40,772".
        ///
        /// The status bar's job is to be read at a glance, and "205842" is not read at a
        /// glance -- it is counted. Anything that is not a plain integer is passed through
        /// untouched, so a placeholder like "?" survives.
        /// </summary>
        private static string Grouped(string n)
        {
            long v;
            if (long.TryParse((n ?? "").Trim(), out v)) return v.ToString("N0");
            return n ?? "";
        }

        /// <summary>The status bar's reading time: "45 min read", and past the hour "12 h 6 min
        /// read" -- a novel read "726 min read".</summary>
        private static string ReadingTimeText(string minutes)
        {
            long m;
            if (!long.TryParse((minutes ?? "").Trim(), out m) || m < 60) return Grouped(minutes) + " min read";
            return (m / 60).ToString("N0") + " h" + (m % 60 > 0 ? " " + (m % 60) + " min" : "") + " read";
        }

        private static bool IsEpubPath(string path)
        {
            return IsBookPath(path);
        }

        private static string DocKindToken(DocTab tab)
        {
            if (tab == null) return "engine";
            if (IsPdfTab(tab)) return "pdf";
            if (IsNativeTab(tab) || tab.Kind == DocKind.Native) return "native";
            if (IsBookTab(tab) || tab.Kind == DocKind.Book) return "book";
            return "engine";
        }

        private static void ApplyDocKindFromSession(DocTab tab, string kindTok)
        {
            if (tab == null) return;
            // A PDF saved as "native" by a version before PDF.js reads as a PDF now.
            if (IsPdfPath(tab.FilePath))
            {
                tab.Kind = DocKind.Pdf;
                tab.NativeRole = NativeRole.None;
                return;
            }
            if (string.Equals(kindTok, "native", StringComparison.OrdinalIgnoreCase))
            {
                tab.Kind = DocKind.Native;
                tab.NativeRole = ClassifyNativeRole(tab.FilePath);
                return;
            }
            if (string.Equals(kindTok, "book", StringComparison.OrdinalIgnoreCase))
            {
                tab.Kind = DocKind.Book;
                return;
            }
            // Infer from path when older sessions omit kind=
            tab.Kind = ClassifyDocKind(tab.FilePath);
            tab.NativeRole = ClassifyNativeRole(tab.FilePath);
        }

        private void RefreshWordWrapMenuAvailability()
        {
            try
            {
                var mi = FindElement("mWordWrap") as MenuItem;
                if (mi == null) return;
                bool applicable = IsWordWrapApplicable();
                mi.IsEnabled = applicable;
                mi.ToolTip = applicable
                    ? "Wrap long lines (Source and scroll Preview)"
                    : "Word wrap does not apply while reading pages or a book";
                if (!applicable)
                {
                    // Do not show a live-looking tick while wrap cannot affect the page.
                    mi.IsChecked = false;
                    // Ensure unwrap is not left active under Pages/Reader (belt + CSS).
                    SendMsg("cmd:wordwrap_on");
                }
                else
                {
                    mi.IsChecked = _look.WordWrap;
                    // Restore the real preference when returning to Source / scroll Preview.
                    SendMsg(_look.WordWrap ? "cmd:wordwrap_on" : "cmd:wordwrap_off");
                }
            }
            catch { }
        }

        /// <summary>True when the document can accept an edit at all.</summary>
        /// <remarks>
        /// Reader sets #editor to contenteditable="false", for a book and for Markdown
        /// alike, so every formatting command is a no-op there. Source and Preview both
        /// take edits, paginated or not — this is about the document, not the layout.
        /// </remarks>
        private bool IsDocumentEditable()
        {
            if (IsEpubPath(_currentFilePath)) return false;
            if (ActiveTabIsNativeSurface()) return false;
            if (ActiveTab() != null && IsReadOnlyTab(ActiveTab()))
                return false;
            if (string.Equals(_viewMode, "reader", StringComparison.OrdinalIgnoreCase)) return false;
            if (string.Equals(_editorMode, "reader", StringComparison.OrdinalIgnoreCase)) return false;
            return true;
        }

        /// <summary>
        /// True when Mode pills must follow the native surface (Reader for HTML/PDF/…)
        /// rather than the hidden editor WebView's mode_changed / view_state.
        /// </summary>
        private bool ShouldIgnoreEditorModeChrome()
        {
            if (_nativeSurfaceVisible) return true;
            if (ActiveTab() != null
                && IsNativeTab(ActiveTab()))
                return true;
            return false;
        }

        /// <summary>
        /// Sync Mode pillbox + host mode fields after leaving native HTML for Source
        /// (or returning to render). Does not rely on the page's view_state echo.
        /// </summary>
        private void ApplyHostModeChrome(string mode)
        {
            if (string.IsNullOrEmpty(mode)) mode = "preview";
            mode = mode.ToLowerInvariant();
            _viewMode = mode;
            if (mode == "source") _editorMode = "source";
            else if (mode == "reader") _editorMode = "reader";
            else { _viewMode = "preview"; _editorMode = "wysiwyg"; mode = "preview"; }

            try
            {
                SelectSegment("btnModeSource", mode == "source");
                SelectSegment("btnModePreview", mode == "preview");
                SelectSegment("btnModeReader", mode == "reader");
            }
            catch { }

            try
            {
                bool html = IsHtmlPath(_currentFilePath);
                bool book = IsEpubPath(_currentFilePath) || IsPdfPath(_currentFilePath);
                bool nativeNonHtml = ActiveTabIsNativeSurface() && !html;
                Button segSource, segPreview;
                if (_segments.TryGetValue("btnModeSource", out segSource))
                    SetControlLocked(segSource, book || nativeNonHtml);
                // Preview = Markdown editor mode — never for HTML files.
                if (_segments.TryGetValue("btnModePreview", out segPreview))
                {
                    SetControlLocked(segPreview, book || nativeNonHtml || html);
                    if (html)
                        try { segPreview.ToolTip = "Not used for HTML — use Source to edit markup, Reader to view the page."; } catch { }
                }
                if (!book && !ActiveTabIsNativeSurface() && !html)
                {
                    if (_btnColumnToggle != null) SetControlLocked(_btnColumnToggle, false);
                    if (_btnScrollToggle != null) SetControlLocked(_btnScrollToggle, false);
                }
            }
            catch { }

            RefreshEditingAvailability();
        }

        // The Format menu and the Edit items that change the document (Undo, Redo, Cut,
        // Paste) lock when it cannot take an edit; Copy, Select All, Find, Go to Page and the
        // bookmark items read the document and stay. There are no format buttons on the
        // window: the Format menu and right-click are where formatting is (Ed, 2026-11-21).
        private static readonly string[] FormatControls =
        {
            "menuFormat",
            "mUndo", "mRedo", "mCut", "mPaste", "mPastePlain",
        };

        private static readonly string[] CalloutKinds = { "Note", "Tip", "Important", "Warning", "Caution" };
        private readonly Dictionary<string, object> _formatTips = new Dictionary<string, object>();

        /// <summary>
        /// Grey the Edit items that change the document (FormatControls) whenever the
        /// document cannot take an edit.
        ///
        /// They were live-looking and inert in Reader and on every epub, with no way to
        /// tell from looking. Word Wrap already greys itself and says why (RefreshWordWrap-
        /// MenuAvailability); this is the same courtesy, using the same SetControlLocked
        /// the Column and Scroll buttons use, so "unavailable" has one appearance.
        /// (The format buttons this once also greyed were removed on 2026-11-21.)
        /// </summary>
        private void RefreshFormatAvailability()
        {
            try
            {
                bool editable = IsDocumentEditable();
                string why = IsDocxPath(_currentFilePath)
                    ? "A Word document is read-only"
                    : IsEpubPath(_currentFilePath)
                    ? "A book is read-only"
                    : IsPdfPath(_currentFilePath)
                    ? "A PDF is read-only"
                    : (IsNativePath(_currentFilePath) || (ActiveTab() != null && IsNativeTab(ActiveTab())))
                        ? "This file is read-only — open a Markdown or text document to edit"
                        : "Reader is read-only — switch to Preview or Source to edit";
                foreach (string name in FormatControls)
                {
                    var c = FindElement(name) as Control;
                    if (c == null) continue;
                    // Remember the control's own tooltip once, so restoring it does not
                    // depend on this method having written the current one.
                    if (!_formatTips.ContainsKey(name)) _formatTips[name] = c.ToolTip;
                    SetControlLocked(c, !editable);
                    c.ToolTip = editable ? _formatTips[name] : why;
                }
                // A code file takes edits, but not Markdown formatting (the page refuses it
                // too: takesMarkdownFormatting).
                if (editable && IsCodePath(_currentFilePath))
                {
                    var fm = FindElement("menuFormat") as Control;
                    if (fm != null)
                    {
                        SetControlLocked(fm, true);
                        fm.ToolTip = "Formatting is for Markdown and text documents, not code";
                    }
                }
                // On a PDF, Undo and Redo are the annotation editor's (10-pdf.js).
                if (ActiveIsPdf())
                {
                    foreach (string name in new[] { "mUndo", "mRedo" })
                    {
                        var c = FindElement(name) as Control;
                        if (c == null) continue;
                        SetControlLocked(c, false);
                        if (_formatTips.ContainsKey(name)) c.ToolTip = _formatTips[name];
                    }
                }
                // Nothing to replace in a read-only document, so the item says what it does.
                var find = FindElement("mFind") as MenuItem;
                if (find != null) find.Header = editable ? "_Find & Replace..." : "_Find...";
            }
            catch { }
        }

        /// <summary>
        /// File items that write the document, by what the active tab is.
        ///
        /// A book is never written. Save and Save As both led to an "Export Book As" dialog,
        /// and on 2026-09-25 that export wrote nothing (Dune, 30s, no file, nothing logged),
        /// so both are greyed rather than offered under a name that promises an export. A
        /// native file (PDF, image, media) has no document text at all: Save refused with a
        /// message box, Save As went on to a dialog with nothing behind it, and Export as
        /// HTML was dropped silently. Print stays for both -- it prints what is on screen.
        /// </summary>
        private void RefreshFileMenuAvailability()
        {
            try
            {
                bool native, book;
                ActiveDocumentKind(out native, out book);
                bool pdfTab = ActiveIsPdf();
                string why = native ? "This file is read-only" : "A book is read-only";
                // A PDF saves its annotations and form entries: Save once there are some,
                // Save As (a copy) always.
                LockWithTip("mSave", native || (book && !(pdfTab && ActivePdfEdited())),
                    pdfTab ? "Nothing changed in this PDF yet" : why);
                LockWithTip("mSaveAs", native || (book && !pdfTab), why);
                LockWithTip("mExportHtml", native, why);
                LockWithTip("mOpenExternal", string.IsNullOrEmpty(_currentFilePath) || !File.Exists(_currentFilePath),
                    "This document has not been saved to a file yet");
                // Go to Page needs page numbers: a PDF's, or a document's in Pages. In Scroll and
                // in a book it did nothing at all (a book moves by its Outline and scrubber).
                LockWithTip("mGoToPage", !(pdfTab || (_isPageAdvanceMode && !book && !native)),
                    book || native ? "This document has no page numbers to go to" : "Only in Pages: View > Layout > Pages");
                LockWithTip("mSavePdfPages", !pdfTab, "Only for a PDF");
                LockWithTip("mSavePdfImages", !pdfTab, "Only for a PDF");
                var ann = FindElement("menuAnnotate") as UIElement;
                if (ann != null) ann.Visibility = pdfTab ? Visibility.Visible : Visibility.Collapsed;
                var annSep = FindElement("sepAnnotate") as UIElement;
                if (annSep != null) annSep.Visibility = pdfTab ? Visibility.Visible : Visibility.Collapsed;
            }
            catch { }
        }

        private void LockWithTip(string name, bool locked, string why)
        {
            var c = FindElement(name) as Control;
            if (c == null) return;
            if (!_formatTips.ContainsKey(name)) _formatTips[name] = c.ToolTip;
            SetControlLocked(c, locked);
            c.ToolTip = locked ? why : _formatTips[name];
        }

        /// <summary>
        /// One call for "the document or the view changed, so re-decide what is available".
        ///
        /// Both halves answer the same question and were drifting apart: Word Wrap knew it
        /// did not apply to a book, and the nine format controls beside it did not.
        /// </summary>
        private void RefreshEditingAvailability()
        {
            RefreshWordWrapMenuAvailability();
            RefreshFormatAvailability();
            RefreshFileMenuAvailability();
            UpdateZoomLabel();       // a PDF shows its own scale, anything else the window's
        }

        // Search mode's status-bar line, per page ("" = off). See UpdateSearchModeStatus.
        private string _searchModeEditor = "";
        private string _searchModeShown = "";   // the whole line; FitSearchModeLine may show less
        private string _searchModePdf = "";
        private bool? _statusShownSent;

        /// <summary>
        /// Show search mode for the surface on screen: the editor's or the PDF reader's own
        /// search, and none on an image, page or media tab, whose keys never step matches.
        /// Called when a page reports a change and whenever the surface changes.
        /// </summary>
        private void UpdateSearchModeStatus()
        {
            try
            {
                string line = _pdfSurfaceVisible ? _searchModePdf
                    : (_nativeSurfaceVisible ? "" : _searchModeEditor);
                if (line == null) line = "";
                var panel = FindElement("statusSearch") as UIElement;
                var lbl = FindElement("lblSearchMode") as TextBlock;
                if (panel == null || lbl == null) return;
                _searchModeShown = line;
                lbl.Text = line;
                lbl.ToolTip = line.Length > 0 ? line : null;   // the whole line when it is trimmed
                panel.Visibility = line.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
                // The voice steps aside while search mode shows: on a PDF the bar is full, and
                // Clear search is the part that must stay in reach. It is back once search ends.
                var voice = (FindElement("btnVoiceChip") ?? FindElement("statusVoice")) as UIElement;
                if (voice != null) voice.Visibility = (line.Length > 0 || _librarySurfaceVisible) ? Visibility.Collapsed : Visibility.Visible;
                FitSearchModeLine();
                Dispatcher.BeginInvoke(new Action(FitSearchModeLine), DispatcherPriority.Loaded);
            }
            catch { }
        }

        /// <summary>
        /// The search line gets what the bar has left after the counts, so it trims with an
        /// ellipsis and Clear search stays on screen. A horizontal StackPanel gives its
        /// children unlimited width, so without this the bar clipped the line, Clear search
        /// and all (a PDF tab, 2026-12-03).
        /// </summary>
        private void FitSearchModeLine()
        {
            try
            {
                var mid = FindElement("statusMiddle") as FrameworkElement;
                var lbl = FindElement("lblSearchMode") as TextBlock;
                var clear = FindElement("lnkClearSearch") as FrameworkElement;
                if (mid == null || lbl == null) return;
                double clearW = (clear != null && clear.ActualWidth > 0 ? clear.ActualWidth : 70) + 10;
                double avail = Math.Max(40, Math.Min(440, mid.ActualWidth - 16 - 17 - clearW));   // panel margin, icon
                lbl.MaxWidth = avail;
                // Drop whole phrases from the end rather than cut a word: "Search mode 3/50"
                // is the part that must survive. The tooltip keeps the whole line.
                string full = _searchModeShown ?? "";
                string[] parts = full.Split(new[] { " · " }, StringSplitOptions.None);
                string pick = parts[0];
                double ppd = VisualTreeHelper.GetDpi(lbl).PixelsPerDip;
                var face = new Typeface(lbl.FontFamily, lbl.FontStyle, lbl.FontWeight, lbl.FontStretch);
                for (int k = parts.Length; k >= 1; k--)
                {
                    string cand = string.Join(" · ", parts, 0, k);
                    var ft = new FormattedText(cand, System.Globalization.CultureInfo.CurrentUICulture,
                        FlowDirection.LeftToRight, face, lbl.FontSize, Brushes.Black, ppd);
                    if (ft.WidthIncludingTrailingWhitespace <= avail) { pick = cand; break; }
                }
                if (lbl.Text != pick) lbl.Text = pick;
            }
            catch { }
        }

        private void PostStatusBarShown(CoreWebView2 core)
        {
            if (core == null) return;
            bool shown = !_chromeHidden && _prefs.StatusBar;   // ApplyChromeVisibility's rule
            try { core.PostWebMessageAsString("cmd:statusbar_shown:" + (shown ? "1" : "0")); } catch { }
        }

        private void SetStatusBarVisible(bool on)
        {
            _prefs.StatusBar = on;
            ApplyChromeVisibility();
            if (!_applyingRestoredSettings) SaveWindowState();
        }

        // Four steps each, centred on what the stylesheet already shipped: one notch
        // tighter for readers who want more words per page, two looser for the ones who
        // find dense prose hard to track. Presets rather than a number box -- every value
        // here has been looked at on a real page, which is not true of an open field.
        private static readonly double[] LineSpacingPresets = { 1.2, 1.4, 1.6, 1.8 };
        private static readonly int[] ParaSpacingPresets = { 1, 3, 7, 12 };
        private static readonly int[] FontSizePresets = { 13, 16, 20, 24 };

        
        private static readonly string[] FontTypeItems = { "mFontTheme", "mFontSerif", "mFontSans", "mFontCustom" };

        private void SetFontType(int index)
        {
            _prefs.FontType = Math.Max(0, Math.Min(3, index));
            for (int i = 0; i < FontTypeItems.Length; i++)
                SetMenuChecked(FontTypeItems[i], i == _prefs.FontType);

            string family = "";
            if (_prefs.FontType == 1) family = "Georgia, serif";
            else if (_prefs.FontType == 2) family = "'Segoe UI', sans-serif";
            else if (_prefs.FontType == 3) family = _prefs.FontFamily;

            var customMenuItem = this.FindName("mFontCustom") as System.Windows.Controls.MenuItem;
            if (customMenuItem != null)
            {
                if (_prefs.FontType == 3 && !string.IsNullOrWhiteSpace(_prefs.FontFamily))
                    customMenuItem.Header = "Custom: " + _prefs.FontFamily;
                else
                    customMenuItem.Header = "_Custom...";
            }

            SendMsg("cmd:set_font_family:" + family);
            if (!_applyingRestoredSettings) SaveWindowState();
        }

        private void SetSidebarAutoHide(bool on)
        {
            _prefs.SidebarAutoHide = on;
            if (!on && _leftHover)
            {
                // Switched off mid-hover: the page is holding a bar open that nothing will
                // now close, because the tick that would send sidebar_edge:0 has stopped.
                _leftHover = false;
                if (!_sidebarPinned) SendMsg("cmd:sidebar_edge:0");
            }
            UpdateChromeWatch();
            if (!_applyingRestoredSettings) SaveWindowState();
        }

        /// <summary>
        /// Save a dirty document a moment after typing stops. Off unless asked for.
        ///
        /// Off by default because it changes what a file on disk means: with it on, closing
        /// without saving is no longer a way to discard an experiment. That is a choice
        /// about the reader's own files and not one to make for them.
        ///
        /// Deliberately narrow. It runs only for a tab that already has a path, is dirty,
        /// and is not a book -- so it can never raise a Save As dialog at rest, which is
        /// what an unattended save must never do. An untitled buffer stays untitled and is
        /// covered by session restore instead; a book cannot be written at all.
        ///
        /// It goes through SaveTabNow like every other save, so the atomic write, the
        /// per-tab line-ending fidelity and the overwrite-loss guard all apply unchanged.
        /// The guard can still speak up -- it fires only when a save would destroy a lot of
        /// text, and that is worth interrupting for however the save was triggered.
        /// </summary>
        private DispatcherTimer _autosaveTimer;
        private const int AutosaveIdleMs = 2000;

        /// <summary>Edit > Back to Where You Were: greyed until something has jumped. The page on screen knows.</summary>
        private async void RefreshReturnItem()
        {
            try
            {
                var core = CoreOnScreen();
                bool can = !_nativeSurfaceVisible && !_librarySurfaceVisible && core != null
                    && await core.ExecuteScriptAsync("typeof canReturnFromJump === 'function' && canReturnFromJump()") == "true";
                ((MenuItem)FindElement("mReturnJump")).IsEnabled = can;
            }
            catch (Exception ex) { LogFault("return item", ex); }
        }

        /// <summary>
        /// The right-click menu in an editable document: the one place formatting lives (Ed,
        /// 2026-11-21 -- no Format menu, no format buttons). Cut, Copy, Paste, Select All;
        /// then, in a Markdown or text document, the text styles, the line's type (ticked for
        /// the line at the caret), callouts and Insert Table. A code file gets the clipboard
        /// items only. The page asks for it (format_menu:, 04-lists.js) with the line's state:
        /// {"block":"h2","callout":"tip","md":true,"at":[x,y]}. "at" is there when the Menu
        /// key opened it: the caret, in device pixels of the editor view; otherwise the menu
        /// opens at the pointer.
        /// </summary>
        private void ShowFormatMenuAtCursor(string state)
        {
            if (_nativeSurfaceVisible || !IsDocumentEditable()) return;
            string s = state ?? "";
            bool md = !System.Text.RegularExpressions.Regex.IsMatch(s, @"""md""\s*:\s*false");

            var cm = NewPointerMenu();
            foreach (string name in new[] { "mCut", "mCopy", "mPaste", "mPastePlain", "mSelectAll" })
            {
                var one = FindElement(name) as MenuItem;
                if (one == null) continue;
                var m = new MenuItem { Header = one.Header, IsEnabled = one.IsEnabled, InputGestureText = one.InputGestureText };
                var orig = one;
                m.Click += (o, e) => orig.RaiseEvent(new RoutedEventArgs(MenuItem.ClickEvent, orig));
                cm.Items.Add(m);
            }
            if (md)
            {
                cm.Items.Add(new Separator());
                TickFormatItems(AddFormatItems(cm.Items), s);
            }

            var at = System.Text.RegularExpressions.Regex.Match(s, @"""at""\s*:\s*\[\s*(-?\d+)\s*,\s*(-?\d+)\s*\]");
            if (at.Success && _webView != null)
            {
                // The Menu key: at the caret, which the pointer may be nowhere near.
                var p = _webView.PointToScreen(new System.Drawing.Point(
                    int.Parse(at.Groups[1].Value), int.Parse(at.Groups[2].Value)));
                OpenAtScreenPoint(cm, p);
            }
            else OpenAtCursor(cm);
        }

        /// <summary>
        /// The formatting commands, defined once: the Format menu is built from this at
        /// startup and the right-click menu each time it opens, so the two cannot drift.
        /// Returns the items keyed by their fmt: message, plus "heading" and "callout" for
        /// the two submenu parents, for TickFormatItems.
        /// </summary>
        private Dictionary<string, MenuItem> AddFormatItems(ItemCollection into)
        {
            var map = new Dictionary<string, MenuItem>();
            FormatItem(map, into, "_Bold", "Ctrl+B", "fmt:bold");
            FormatItem(map, into, "_Italic", "Ctrl+I", "fmt:italic");
            FormatItem(map, into, "_Strikethrough", "Ctrl+Shift+X", "fmt:strike");
            FormatItem(map, into, "Inline Co_de", null, "fmt:code");
            FormatItem(map, into, "_Link...", "Ctrl+K", "fmt:link");
            into.Add(new Separator());
            FormatItem(map, into, "_Normal Text", null, "fmt:para");
            var heading = new MenuItem { Header = "_Heading" };
            for (int h = 1; h <= 6; h++)
                FormatItem(map, heading.Items, "Heading _" + h, "Ctrl+" + h, "fmt:h" + h);
            into.Add(heading);
            map["heading"] = heading;
            FormatItem(map, into, "_Quote", null, "fmt:quote");
            var co = new MenuItem { Header = "Call_out" };
            foreach (string k in CalloutKinds)
                FormatItem(map, co.Items, "_" + k, null, "fmt:callout:" + k.ToLowerInvariant());
            into.Add(co);
            map["callout"] = co;
            FormatItem(map, into, "B_ulleted List", null, "fmt:list");
            FormatItem(map, into, "Nu_mbered List", null, "fmt:ol");
            FormatItem(map, into, "Tas_k List", null, "fmt:checklist");
            into.Add(new Separator());
            FormatItem(map, into, "Insert Tabl_e...", "Ctrl+T", "fmt:table");
            return map;
        }

        private void FormatItem(Dictionary<string, MenuItem> map, ItemCollection into, string header, string gesture, string msg)
        {
            var m = new MenuItem { Header = header };
            if (!string.IsNullOrEmpty(gesture)) m.InputGestureText = gesture;
            m.Click += (o, e) => SendMsg(msg);
            into.Add(m);
            map[msg] = m;
        }

        /// <summary>
        /// Tick the caret line's type, from the page's state: {"block":"h2","callout":"tip"}.
        /// An empty state clears every tick.
        /// </summary>
        private static void TickFormatItems(Dictionary<string, MenuItem> map, string state)
        {
            if (map == null) return;
            string s = state ?? "";
            var rx = new Func<string, string>(key =>
            {
                var m = System.Text.RegularExpressions.Regex.Match(s, "\"" + key + @"""\s*:\s*""(\w+)""");
                return m.Success ? m.Groups[1].Value : "";
            });
            string block = rx("block");
            string callout = rx("callout").ToLowerInvariant();
            bool inCallout = callout.Length > 0;
            foreach (var kv in map)
            {
                string k = kv.Key;
                bool on;
                if (k == "heading") on = block.Length == 2 && block[0] == 'h';
                else if (k == "callout") on = inCallout;
                else if (k == "fmt:para") on = block == "para" && !inCallout;
                else if (k == "fmt:quote") on = block == "quote" && !inCallout;
                else if (k.StartsWith("fmt:callout:", StringComparison.Ordinal)) on = k.Substring(12) == callout;
                else if (k == "fmt:list" || k == "fmt:ol" || k == "fmt:checklist") on = k.Substring(4) == block;
                else if (k.Length == 6 && k.StartsWith("fmt:h", StringComparison.Ordinal)) on = k.Substring(4) == block;
                else on = false;
                kv.Value.IsChecked = on;
            }
        }

        private Dictionary<string, MenuItem> _formatMenuItems;

        /// <summary>The Format menu opened: clear its ticks, then ask the page what the caret's line is.</summary>
        private async void RefreshFormatMenuTicks()
        {
            TickFormatItems(_formatMenuItems, "");
            try
            {
                if (_webView == null || _webView.CoreWebView2 == null) return;
                string res = await _webView.CoreWebView2.ExecuteScriptAsync(
                    "typeof formatStateAtCaret === 'function' ? JSON.stringify(formatStateAtCaret()) : ''");
                // A string comes back JSON-quoted: "{\"block\":\"h2\"...}".
                if (res != null && res.Length >= 2 && res[0] == '"')
                    res = System.Text.RegularExpressions.Regex.Unescape(res.Substring(1, res.Length - 2));
                TickFormatItems(_formatMenuItems, res);
            }
            catch { }
        }

        /// <summary>A context menu in the theme, framed like the main menu's submenus.</summary>
        private ContextMenu NewPointerMenu()
        {
            var cm = new ContextMenu();
            // The theme lives in the window's resources (menu brushes, item templates); a
            // context menu is not in the window's tree, so it gets a copy.
            foreach (object k in this.Resources.Keys) cm.Resources[k] = this.Resources[k];
            var st = TryFindResource(typeof(ContextMenu)) as Style;
            if (st != null) cm.Style = st;
            // The same frame as the main menu's submenus (TopLevelHeaderTemplate): corners, inner
            // gap and shadow. WPF's own context menu template draws a pale icon gutter down the
            // left, which no theme here colours. The margin is the room the shadow is drawn in.
            cm.Template = (ControlTemplate)XamlReader.Parse(
                "<ControlTemplate TargetType='ContextMenu' xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'>" +
                "<Border Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' " +
                "BorderThickness='{TemplateBinding BorderThickness}' CornerRadius='8' Padding='4' SnapsToDevicePixels='True' " +
                "Margin='0,0," + MenuShadowRoom + "," + MenuShadowRoom + "'>" +
                "<Border.Effect><DropShadowEffect BlurRadius='14' Opacity='0.35' ShadowDepth='4' Color='#000000'/></Border.Effect>" +
                "<StackPanel IsItemsHost='True' KeyboardNavigation.DirectionalNavigation='Cycle'/></Border></ControlTemplate>");
            // A menu styles its separators by this key. ApplyThemeChrome colours the main menu's
            // one by one; these had Windows' own near-white line.
            var line = new Style(typeof(Separator), TryFindResource(MenuItem.SeparatorStyleKey) as Style);
            line.Setters.Add(new Setter(Control.BackgroundProperty, new DynamicResourceExtension(SystemColors.ActiveBorderBrushKey)));
            cm.Resources[MenuItem.SeparatorStyleKey] = line;
            return cm;
        }

        /// <summary>Room right of and below a pointer menu's frame, for its shadow.</summary>
        private const int MenuShadowRoom = 8;

        private void OpenAtCursor(ContextMenu cm)
        {
            // The click happened in the WebView, which WPF's mouse does not follow: place it
            // from the real cursor.
            OpenAtScreenPoint(cm, WinForms.Cursor.Position);
        }

        /// <summary>Open a context menu at a point in screen device pixels.</summary>
        private void OpenAtScreenPoint(ContextMenu cm, System.Drawing.Point pt)
        {
            // WPF places in device-independent units.
            double sx = 1, sy = 1;
            var ps = PresentationSource.FromVisual(this);
            if (ps != null && ps.CompositionTarget != null)
            {
                sx = ps.CompositionTarget.TransformFromDevice.M11;
                sy = ps.CompositionTarget.TransformFromDevice.M22;
            }
            cm.Placement = PlacementMode.AbsolutePoint;
            cm.HorizontalOffset = pt.X * sx;
            cm.VerticalOffset = pt.Y * sy;
            // The WebView's window keeps the keyboard while a WPF menu is open (seen
            // 2026-11-21: right-click, then H typed "h" into the line behind the open menu;
            // arrows and access keys never reached it). Pull input back to the window and
            // give it to the menu, as OpenMenuByAccessKey does for the menu bar.
            cm.Opened += (s, e) =>
            {
                try { Keyboard.Focus(cm); } catch { }
            };
            // Closing it gives the keyboard to the window, not to the WebView. Hand it back as
            // a closing top-level menu does (OnChromeMenuClosed); the page keeps a caret the
            // command has just placed.
            cm.Closed += (s, e) =>
            {
                if (_nativeSurfaceVisible) return;
                _returnEditorFocusPending = true;
                Dispatcher.BeginInvoke(new Action(TryReturnEditorFocus), DispatcherPriority.ContextIdle);
            };
            try
            {
                Activate();
                Focus();                     // pull input back from the WebView's HWND
            }
            catch { }
            cm.IsOpen = true;
        }

        private static void MirrorMenuItems(ItemsControl src, ItemCollection into)
        {
            bool lastSep = true;
            foreach (object o in src.Items)
            {
                var mi = o as MenuItem;
                if (mi != null)
                {
                    if (mi.Visibility != Visibility.Visible) continue;
                    var m = new MenuItem
                    {
                        Header = mi.Header, IsCheckable = mi.IsCheckable, IsChecked = mi.IsChecked,
                        IsEnabled = mi.IsEnabled, ToolTip = mi.ToolTip, InputGestureText = mi.InputGestureText,
                        StaysOpenOnClick = mi.StaysOpenOnClick
                    };
                    if (mi.Items.Count > 0) MirrorMenuItems(mi, m.Items);
                    else
                    {
                        var orig = mi;
                        m.Click += (s, e) => orig.RaiseEvent(new RoutedEventArgs(MenuItem.ClickEvent, orig));
                    }
                    into.Add(m);
                    lastSep = false;
                }
                else if (o is Separator)
                {
                    if (((Separator)o).Visibility != Visibility.Visible || lastSep) continue;
                    into.Add(new Separator());
                    lastSep = true;
                }
            }
            if (into.Count > 0 && into[into.Count - 1] is Separator) into.RemoveAt(into.Count - 1);
        }

        private string _iconFont;

        /// <summary>Segoe Fluent Icons where Windows has it (11), else Segoe MDL2 Assets (10).</summary>
        private string IconFont()
        {
            if (_iconFont == null)
            {
                _iconFont = "Segoe MDL2 Assets";
                foreach (var f in Fonts.SystemFontFamilies)
                    if (f.Source == "Segoe Fluent Icons") { _iconFont = f.Source; break; }
            }
            return _iconFont;
        }

        private void SetAutosave(bool on)
        {
            _prefs.Autosave = on;
            if (!on && _autosaveTimer != null) _autosaveTimer.Stop();
            if (!_applyingRestoredSettings) SaveWindowState();
        }

        /// <summary>Restart the idle clock. Typing pushes the save out, it does not stack.</summary>
        private void ArmAutosave()
        {
            if (!_prefs.Autosave) return;
            if (_autosaveTimer == null)
            {
                _autosaveTimer = new DispatcherTimer
                {
                    Interval = TimeSpan.FromMilliseconds(AutosaveIdleMs)
                };
                _autosaveTimer.Tick += (s, e) => { _autosaveTimer.Stop(); AutosaveNow(); };
            }
            _autosaveTimer.Stop();
            _autosaveTimer.Start();
        }

        private bool _autosaving;

        private void AutosaveNow()
        {
            if (!_prefs.Autosave || SuppressDocumentTraces()) return;
            // Never autosave over a real file after an unhandled fault -- see
            // Program.DocumentStateSuspect. From here the reader saves deliberately.
            if (Program.DocumentStateSuspect) return;
            if (_tabOpInProgress || _scriptBlockDepth > 0) { ArmAutosave(); return; }
            var tab = ActiveTab();
            if (tab == null) return;
            if (tab == null || !tab.IsDirty) return;
            if (string.IsNullOrEmpty(tab.FilePath)) return;      // never prompt for a path
            if (IsReadOnlyTab(tab)) return;                      // book / native never written
            if (tab.SourceEncoding == RecoveredUtf8) return;     // asks before its first save; not unattended
            // The buffer must be current, or autosave would write a stale copy over the
            // file it is meant to be protecting. A failed pull means try again later.
            if (!SyncActiveTabFromEditor()) { ArmAutosave(); return; }
            if (!tab.IsDirty) return;
            // Saving refuses a read-only file with a message; autosave must not raise it
            // every few seconds. Ctrl+S still explains.
            if (IsReadOnlyFile(tab.FilePath)) return;
            string ignored, ignoredEnc;
            if (EngineDiskTextChanged(tab, tab.FilePath, out ignored, out ignoredEnc))
            {
                // Never unattended-overwrite an external edit. Prompt if we can.
                tab.DiskConflict = true;
                CheckEngineTabDisk(tab, true);
                return;
            }
            try
            {
                _autosaving = true;
                if (SaveTabNow(tab, false))
                    _autosaveFailNotified = false;
            }
            catch (Exception ex)
            {
                LogFault("autosave", ex);
                NotifyPersistFailedOnce(
                    "Autosave failed",
                    "TypoZen could not autosave.\n\n" +
                    "Your edits are still in this window. Save with Ctrl+S.\n\n" + ex.Message,
                    ref _autosaveFailNotified);
            }
            finally { _autosaving = false; }
        }

        /// <summary>
        /// One switch that stops TypoZen writing down what you are reading or writing.
        ///
        /// The individual toggles each answer a narrow question, and a person who wants
        /// privacy should not have to find all of them and know which files each governs.
        /// This is that question asked once: while it is on, nothing that names a document,
        /// its contents, its position or its history reaches disk.
        ///
        /// Suppressed: the tab session, reading positions, bookmarks and annotations, the
        /// recent files list, autosave, and the document-identifying half of settings.json
        /// -- last file, last content, search history, last query.
        ///
        /// Deliberately NOT suppressed: window size, theme, margins, spacing and the other
        /// view settings. Those describe the application rather than the reader, and losing
        /// them every launch would be a cost with no privacy in return. Written down here
        /// because a privacy switch that quietly does less than its name is worse than one
        /// that does less openly.
        ///
        /// Forward-looking only, crash-recovery copies aside (TypoZen_Recovery.cs). Turning it on
        /// stops new writes; it does not delete what is already stored, because bookmarks and
        /// annotations are the reader's own work and a toggle that silently destroyed them would
        /// be indefensible. File > Settings > Clear Stored Data remains the deliberate way to remove what is already there.
        /// </summary>

        private void SetPrivacyMode(bool on)
        {
            if (on && EpubReader.PrivateSessionRoot == null
                && EpubReader.BeginPrivateSession() == null)
            {
                LogFault("BeginPrivateSession", new IOException("TEMP create failed"));
                if (!_applyingRestoredSettings)
                {
                    ThemedPrompt.Show(
                        "Could not create a private folder in TEMP.\n\n" +
                        "Privacy Mode was not turned on.",
                        "Privacy Mode",
                        WinForms.MessageBoxButtons.OK,
                        WinForms.MessageBoxIcon.Warning);
                }
                return;
            }

            _prefs.PrivacyMode = on;
            EpubReader.PrivateMode = on;
            QwenNarrator.PrivateMode = on;          // casts held in memory, not saved; no narration.log
            System.Threading.Tasks.Task.Run(() => { foreach (var n in NarratorEngine.All) n.SetLogging(!on); });
            Program.DebugLogSuppressed = on;        // no debug.log lines at all
            SetMenuChecked("mPrivacyMode", on);

            // Privacy mode unconditionally suppresses online voices
            OnlineVoicesChanged();
            // The switches it subsumes are disabled rather than merely overridden: a tick
            // that does nothing is a lie about what the app will do.
            // Settings does the same for the ones that are only there.
            var keepRecent = FindElement("mRecentEnabled") as MenuItem;
            if (keepRecent != null) keepRecent.IsEnabled = !on;
            if (on && _autosaveTimer != null) _autosaveTimer.Stop();
            // The one stored thing the switch does delete: unsaved text kept against a crash is
            // the app's own copy, and the text itself is still in the window.
            if (on) PurgeRecovery();

            // Extraction goes somewhere disposable while this is on.
            //
            // Leaving Privacy Mode does NOT delete that directory. A book open at that
            // moment is still fetching its images out of it, and deleting it underneath
            // the reader broke the book they were in the middle of. Tidying up must not
            // cost someone the thing they are using, so it is removed on exit instead
            // (DisposePrivateSession), with the launch-time sweep covering a crash.
            if (!on)
                EpubReader.EndPrivateSession();   // sweeps abandoned roots; keeps ours
            // Nothing is re-mapped here any more: both book roots were mapped before
            // the page navigated, and BookHostName() selects between them.
            // Bodies staged while it was on are dropped on the way out. The folder
            // itself stays: its virtual host was mapped before the page navigated and
            // cannot be re-mapped now, so the path has to survive the whole process.
            if (!on) EmptyPrivateLoadDir();
            // Narration renders into the private folder while this is on. Its audio is kept
            // when Privacy Mode ends, for the same reason as the books above -- the reader may
            // be listening to it -- and goes with the folder at exit.
            SendNarratorSettings();

            if (!_applyingRestoredSettings) SaveWindowState();
        }

        /// <summary>
        /// Point the book virtual host at wherever extraction is currently going.
        ///
        /// Re-mapped rather than set once, because privacy mode moves the root: an image
        /// URL in a book payload is https://localbooks/<key>/..., and that has to resolve
        /// whether the key sits in the application folder or in this session's temporary
        /// one.
        /// </summary>
        private void MapBookHosts()
        {
            if (_webView == null || _webView.CoreWebView2 == null) return;
            // Both roots, before the page navigates -- see MapLoadHosts.
            MapOneBookHost("localbooks", Path.Combine(CacheDir(), "typozen_books"));
            string priv = EpubReader.BeginPrivateSession();
            if (priv != null) MapOneBookHost("localbooksp", priv);
        }

        private void MapOneBookHost(string host, string dir)
        {
            try
            {
                Directory.CreateDirectory(dir);
                // Allow, not DenyCors: the page is https://localapp and a font is always
                // fetched in CORS mode, so under DenyCors no book's embedded font ever
                // loaded (18 of 148 library books embed fonts) while its images, which are
                // not CORS requests, did. Book markup cannot run script (sanitizeBookHtml),
                // and localapp itself is mapped Allow.
                _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    host, dir, CoreWebView2HostResourceAccessKind.Allow);
            }
            catch (Exception ex) { LogFault("MapBookHosts " + host + " dir=" + dir, ex); }
        }

        /// <summary>Host serving book assets for the mode we are currently in.</summary>
        private string BookHostName()
        {
            return SuppressDocumentTraces() ? "localbooksp" : "localbooks";
        }

        /// <summary>
        /// Keep the editor WebView on the template. A book sanitizer miss or a
        /// target=_blank that the page did not intercept must not replace
        /// TypoZen_Template with some other origin — chrome.webview messages still
        /// arrive after that, and open_doc / save_prefs would then run against
        /// whoever is on the page.
        /// </summary>
        private void AttachEditorNavigationGuards(CoreWebView2 core)
        {
            if (core == null) return;
            core.NavigationStarting += (s, e) =>
            {
                try
                {
                    if (!StartsWithAny(e.Uri, EditorPages, StringComparison.OrdinalIgnoreCase)) e.Cancel = true;
                }
                catch { }
            };
            core.NewWindowRequested += (s, e) =>
            {
                try
                {
                    e.Handled = true;
                    TryShellExternalUri(e.Uri);
                }
                catch { }
            };
        }

        private static bool StartsWithAny(string s, IEnumerable<string> starts, StringComparison how = StringComparison.Ordinal)
        {
            foreach (string start in starts) if (s != null && s.StartsWith(start, how)) return true;
            return false;
        }

        // localload and localloadp -- see LoadHostName().
        private static readonly string[] EditorPages = { "about:", "https://localapp/", "https://docfolder/", "https://localbooks", "https://localload" };
        private static readonly string[] NativePages = { "about:", "data:", "https://localview/" };

        private void AttachNativeNavigationGuards(CoreWebView2 core)
        {
            if (core == null) return;
            core.NavigationStarting += (s, e) =>
            {
                try
                {
                    string uri = e.Uri ?? "";
                    if (StartsWithAny(uri, NativePages, StringComparison.OrdinalIgnoreCase)) return;
                    e.Cancel = true;
                    TryShellExternalUri(uri);
                }
                catch { }
            };
            core.NewWindowRequested += (s, e) =>
            {
                try
                {
                    e.Handled = true;
                    TryShellExternalUri(e.Uri);
                }
                catch { }
            };
        }

        /// <summary>
        /// http / https / mailto only, via the parsed URI rather than the raw string.
        /// Same rule as open_external: a document is not trusted to name a scheme.
        /// </summary>
        private static bool TryShellExternalUri(string url)
        {
            if (string.IsNullOrEmpty(url)) return false;
            Uri parsed;
            if (!Uri.TryCreate(url, UriKind.Absolute, out parsed)) return false;
            if (parsed.Scheme != Uri.UriSchemeHttp
                && parsed.Scheme != Uri.UriSchemeHttps
                && parsed.Scheme != Uri.UriSchemeMailto)
                return false;
            Process.Start(new ProcessStartInfo { FileName = parsed.AbsoluteUri, UseShellExecute = true });
            return true;
        }

        /// <summary>True when nothing that names a document may be written.</summary>
        private bool SuppressDocumentTraces() { return _prefs.PrivacyMode; }

        private void SetPdfThemeColours(bool on)
        {
            _prefs.PdfThemeColours = on;
            SendToAllPages("pdf_theme_colours:" + (on ? "1" : "0"));
            if (!_applyingRestoredSettings) SaveWindowState();
        }
        private bool _applyingRestoredSettings;

        private void SetDocxPrintLayout(bool on)
        {
            _prefs.WordPrintLayout = on;
            SendToAllPages("docx_print_layout:" + (on ? "1" : "0"));
            if (!_applyingRestoredSettings) SaveWindowState();
        }

        /// <summary>
        /// Push restored View settings through their real setters.
        ///
        /// RestoreWindowState only fills the fields. Without this, a restored auto-hide
        /// never started its pointer watch (so hover could not reveal the chrome) and never
        /// ticked its menu item — leaving the setting on, the menu saying off, and the
        /// first click appearing to do nothing because it toggled the field back.
        /// </summary>
        private void ApplyRestoredViewSettings(bool includePageSettings)
        {
            _applyingRestoredSettings = true;
            try
            {
                SetChromeAutoHide(_prefs.ChromeAutoHide);
                SetSidebarAutoHide(_prefs.SidebarAutoHide);
                SetPrivacyMode(_prefs.PrivacyMode);
                SetAutosave(_prefs.Autosave);
                SetStatusBarVisible(_prefs.StatusBar);
                SetScrubberVisible(_prefs.Scrubber);
                SetMenuChecked("mRecentEnabled", _prefs.RecentFiles);
                if (includePageSettings)
                {
                    SetPdfThemeColours(_prefs.PdfThemeColours);
                    SetPdfOcr(_prefs.PdfOcr);
                    SetDocxPrintLayout(_prefs.WordPrintLayout);
                    SetFontType(_prefs.FontType);
                    // Spacing, justification, text size, wrap: each document's kind has its
                    // own, and showing the first tab applies them (ApplyViewSettingsForType).

                    // The scrubber lives in the page, so its state is only real once the
                    // page exists. ApplyChromeVisibility above ran against no WebView and
                    // its message went nowhere; resend now, or a reader who switched the
                    // scrubber off would find it back on every launch.
                    SendMsg(_scrubberSuppressed ? "cmd:scrubber_off" : "cmd:scrubber_on");
                    SendMsg("cmd:debug_log:" + (Program.DebugLogEnabled ? "1" : "0"));

                    // Restore through the resolver, not set_column_mode. The raw command
                    // applies columns and nothing else, which produced 2 columns still
                    // marked as Scroll -- a combination the rules forbid, because two
                    // columns need a bottom boundary to flow into. view_set makes the
                    // resolver turn Pagination on as it would for a click.
                    if (_prefs.IsTwoCol) SendMsg("cmd:view_set:columns:2");

                    // Then ask the page what its state actually is and paint the selectors
                    // from the answer. Without this the toolbar kept the hardcoded defaults
                    // it was built with (1-Col / Scroll) while the restored document was
                    // already showing two paginated columns.
                    SendMsg("cmd:view_sync");
                }
            }
            finally { _applyingRestoredSettings = false; }
        }

        /// <summary>
        /// Messages that act on the editor document, not the native surface.
        /// "cmd:" was gated first (Toggle Sidebar, Find, About). "fmt:" and
        /// export_html were not, so Ctrl+B on a PDF bolded the markdown behind it.
        /// Host chatter (load_content, marks_load, stats_refresh) must still pass.
        /// </summary>
        private static readonly string[] EditorDocumentMessages = { "cmd:", "fmt:", "export_html" };

        /// <summary>
        /// What the PDF reader may tell the host. Everything else is the empty editor
        /// behind that page (ready, save_prefs, typing) and must not land.
        /// </summary>
        private static bool PdfSurfaceMessageAllowed(string msg)
        {
            return !string.IsNullOrEmpty(msg)
                && (Array.IndexOf(PdfMessages, msg) >= 0 || StartsWithAny(msg, PdfMessageStarts) || IsReadAloudMessage(msg)
                    || (msg.StartsWith("stats:", StringComparison.Ordinal) && msg.EndsWith(",pdf", StringComparison.Ordinal)));
        }

        private static readonly string[] PdfMessages =
        {
            "save_shortcut", "save_as_shortcut", "reveal_chrome", "focus_webview", "overlay_closed",
            "open_user_guide", "feedback", "support", "host_open_dropped"
        };

        private static readonly string[] PdfMessageStarts =
        {
            "ready_pdf", "perf:", "telemetry:", "pdf_", "book_position:", "load_failed:", "chapter:", "view_state:reader",
            "view_profile_applied:", "sidebar_state:", "zoom:", "tab:", "shortcut:", "menu_access:", "search_mode:", "alt_cues:",
            "define:", "cmd:search_web:", "spell_", "progress:", "marks_set:", "open_doc:", "open_external:", "open_file_path:",
            "reveal_doc:", "debug_"
        };

        /// <summary>
        /// Help > Syntax &amp; Shortcuts and About, on any tab. Both are panels in the editor
        /// page, which a native tab (image, media, HTML page) hides -- so Help was greyed
        /// there whole. Over a native tab the page is shown on top for as long as the panel
        /// is open, and hidden again when the page reports it closed (overlay_closed). Only
        /// visibility changes: the tab stays a native tab, its menus and status bar untouched.
        /// </summary>
        private bool _helpOverNative;
        private void ShowHelpPanel(string cmd)
        {
            if (_nativeSurfaceVisible && _webView != null && _webView.CoreWebView2 != null)
            {
                _helpOverNative = true;
                try { _webView.Visible = true; _webView.BringToFront(); _webView.Focus(); } catch { }
                try { _webView.CoreWebView2.PostWebMessageAsString(cmd); } catch { }
                return;
            }
            SendMsg(cmd);
        }

        private void EndHelpOverNative()
        {
            if (!_helpOverNative) return;
            _helpOverNative = false;
            if (!_nativeSurfaceVisible) return;          // the reader switched tabs meanwhile
            try
            {
                if (_webView != null) _webView.Visible = false;
                if (_librarySurfaceVisible && _libraryWebView != null)
                { _libraryWebView.Visible = true; _libraryWebView.BringToFront(); }
                else if (_nativeWebView != null) { _nativeWebView.Visible = true; _nativeWebView.BringToFront(); }
            }
            catch { }
        }

        private void SendMsg(string msg)
        {
            // A chrome command must not reach the editor while a native tab is showing.
            //
            // Every toolbar button and menu item below routes here, and the editor
            // WebView is still alive behind the PDF or the image -- so pressing Toggle
            // Sidebar on a PDF collapsed the sidebar of the document you were not
            // looking at, silently, and you found it closed when you switched back.
            // About opened its modal on the hidden surface. Ctrl+B posted fmt:bold and
            // dirtied the other tab. None of that told you anything.
            if (_nativeSurfaceVisible && StartsWithAny(msg, EditorDocumentMessages))
                return;
            var core = CoreOnScreen();
            if (core != null)
            {
                try { core.PostWebMessageAsString(msg); } catch { }
            }
        }

        /// <summary>
        /// The editor's page and the PDF reader's, whichever is on screen: for a setting both
        /// keep, which SendMsg would leave stale on the one behind.
        /// </summary>
        private void SendToAllPages(string msg)
        {
            foreach (var view in new[] { _webView, _pdfWebView })
                try { if (view != null && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsString(msg); } catch { }
        }

        // Below this, ship text inline via postMessage. Above: stage file + async fetch
        // (avoids multi‑hundred‑KB COM marshaling on every open).
        private const int LoadContentInlineMaxChars = 96 * 1024;

        /// <summary>
        /// Extensions that belong in Source (Notepad-class), not Markdown Preview.
        /// Includes .txt and code/markup that is not HTML-to-render.
        /// </summary>
        private static bool PreferSourceModeForPath(string path)
        {
            if (string.IsNullOrEmpty(path)) return false;
            string ext = Path.GetExtension(path);
            if (string.IsNullOrEmpty(ext)) return false;
            ext = ext.ToLowerInvariant();
            // Code extensions default to source mode. TXT and MD default to Preview.
            return IsCodePath(path);
        }

        private static bool IsHtmlPath(string path)
        {
            if (string.IsNullOrEmpty(path)) return false;
            string ext = Path.GetExtension(path);
            if (string.IsNullOrEmpty(ext)) return false;
            ext = ext.ToLowerInvariant();
            return ext == ".html" || ext == ".htm" || ext == ".xhtml";
        }

        /// <summary>
        /// Load a file into the editor as text (Source), even if it would normally open
        /// as a native HTML page. Used when the user presses the Mode → Source segment.
        /// </summary>
        private void OpenAsEditorText(string path)
        {
            LoadFileFromPath(path, forceEditorText: true);
        }

        /// <summary>
        /// Push content into the editor without blocking. Plain/Source is chosen by
        /// document type (txt/log/csv/css/xml/xaml/…), not by size — virtualized Preview
        /// handles large markdown without building a full WYSIWYG DOM.
        /// </summary>
        private void LoadContentToEditor(string content, bool markDirty = false, string filePathHint = null, int resumeAt = 0)
        {
            content = content ?? "";
            BumpDocGen();
            // Whatever the page held, it holds this now. ShowTab records the tab after
            // calling here; any other caller must not leave the record naming the previous tab.
            // Mode -> Source on an HTML page loaded the markup through here and left the record
            // on the tab open before it, so switching back to that tab skipped its reload and
            // showed the HTML under its name -- one keystroke and a save from overwriting it
            // (2026-09-27). Clearing is always safe: the worst case is one extra reload.
            InvalidateEnginePageLoad();
            bool plain = PreferSourceModeForPath(filePathHint);
            // Source highlights by document type (js/modules/01a-source.js). The load itself
            // only says "plain or not", which puts .css with .txt, so the extension goes first.
            string docExt = "";
            try
            {
                if (!string.IsNullOrEmpty(filePathHint))
                    docExt = (Path.GetExtension(filePathHint) ?? "").TrimStart('.').ToLowerInvariant();
            }
            catch { }
            try { SendMsg("doc_ext:" + docExt); } catch { }
            try
            {
                if (content.Length <= LoadContentInlineMaxChars)
                {
                    SendMsg((plain ? "load_content_plain:" : "load_content:") + content);
                    if (markDirty) SendMsg("mark_dirty");
                    // Inline loads resume via RequestTabResume after ApplyTabView.
                    return;
                }

                // Large payload: unique stage file per load (avoids concurrent open races).
                // localload, not localapp: the app folder is not a place for document
                // bodies (OneDrive, Privacy Mode).
                string fileName = "body_" + Guid.NewGuid().ToString("N") + ".md";
                string url = StageLoadPayload(fileName, content) + (plain ? "|plain=1" : "");
                if (resumeAt > 0 && !plain)
                    url += "|at=" + resumeAt;
                // With the load, not a mark_dirty after it: that arrived while the text was
                // still being fetched, and the load then recorded the unsaved text as saved.
                // Coming back to an unsaved tab over 96 KB showed it as clean, and closing it
                // asked nothing.
                if (markDirty) url += "|dirty=1";
                SendMsg("fetch_and_load:" + url);
            }
            catch (Exception ex)
            {
                try
                {
                    SendMsg((plain ? "load_content_plain:" : "load_content:") + content);
                    if (markDirty) SendMsg("mark_dirty");
                }
                catch
                {
                    ThemedPrompt.Show(
                        "Could not load the document into the editor.\n\n" + ex.Message,
                        "Load failed",
                        WinForms.MessageBoxButtons.OK,
                        WinForms.MessageBoxIcon.Warning);
                }
            }
        }

        /// <summary>True when the active tab has no unsaved edits (skip editor sync on open).</summary>
        private bool ActiveTabLooksClean()
        {
            if (_isDirty) return false;
            if (ActiveTab() == null) return true;
            return !ActiveTab().IsDirty;
        }

        private static int ContentFingerprint(string content)
        {
            if (string.IsNullOrEmpty(content)) return 0;
            // All of it, about a millisecond per million characters. By length and three
            // characters, a word replaced elsewhere by one as long was not a change: the tab
            // kept the old text, and the next save put it back (2026-12-25).
            int h = content.Length;
            for (int i = 0; i < content.Length; i++) h = unchecked(h * 31 + content[i]);
            return h;
        }

        private bool EngineTabAlreadyOnPage(DocTab tab, string content)
        {
            if (tab == null) return false;
            if (tab.Id != _loadedEngineTabId) return false;
            if (!string.Equals(tab.FilePath ?? "", _loadedEnginePath ?? "", StringComparison.Ordinal))
                return false;
            content = content ?? "";
            if (content.Length != _loadedEngineContentLen) return false;
            if (ContentFingerprint(content) != _loadedEngineContentHash) return false;
            return true;
        }

        private void RememberEnginePageLoad(DocTab tab, string content)
        {
            if (tab == null)
            {
                _loadedEngineTabId = -1;
                return;
            }
            content = content ?? "";
            _loadedEngineTabId = tab.Id;
            _loadedEnginePath = tab.FilePath ?? "";
            _loadedEngineContentLen = content.Length;
            _loadedEngineContentHash = ContentFingerprint(content);
        }

        private void InvalidateEnginePageLoad()
        {
            _loadedEngineTabId = -1;
            _loadedEnginePath = "";
            _loadedEngineContentLen = -1;
            _loadedEngineContentHash = 0;
        }

        /// <summary>
        /// Single host entry for undo/redo. Debounces so ThreadPreprocess + Window.KeyDown
        /// (or double menu) cannot fire two steps for one physical Ctrl+Z.
        /// </summary>
        private long _lastHistoryCmdTicks;
        private void SendHistoryCmd(string cmd)
        {
            if (string.IsNullOrEmpty(cmd)) return;
            long now = Environment.TickCount;
            // Short debounce only (double menu click). Must not block rapid Ctrl+Z steps.
            int elapsed = unchecked((int)(now - _lastHistoryCmdTicks));
            if (elapsed >= 0 && elapsed < 40) return;
            _lastHistoryCmdTicks = now;
            SendMsg(cmd);
        }

        /// <summary>
        /// Menu Paste: same content path as Ctrl+V. WebView2 blocks document.execCommand('paste');
        /// host clipboard → paste_text → JS insertPastedPlainText (shared with the paste event).
        /// </summary>
        /// <summary>
        /// The menus' Paste (plain = false) does what Ctrl+V does in the page: a picture first,
        /// then formatted text as Markdown, then plain text -- the page pastes it through the
        /// same function (pasteLikeCtrlV). It used to send the plain text only, so a paste from
        /// a web page lost its bold and links by menu and kept them by Ctrl+V.
        /// plain = true is Paste as Plain Text (Edit menu, right-click, Ctrl+Shift+V).
        /// </summary>
        private void PasteFromClipboard(bool plain)
        {
            try
            {
                try { if (_webView != null) _webView.Focus(); } catch { }
                if (!plain)
                {
                    byte[] png = null;
                    try
                    {
                        if (Clipboard.ContainsImage())
                        {
                            var img = Clipboard.GetImage();
                            if (img != null)
                            {
                                var enc = new System.Windows.Media.Imaging.PngBitmapEncoder();
                                enc.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(img));
                                using (var ms = new MemoryStream()) { enc.Save(ms); png = ms.ToArray(); }
                            }
                        }
                    }
                    catch { png = null; }
                    if (png != null && png.Length > 0)
                    {
                        try { PasteImageBytes(png, "png"); }
                        catch (Exception ex)
                        {
                            ThemedPrompt.Show("Could not save the image: " + ex.Message, "Paste image",
                                WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Error);
                        }
                        return;
                    }
                }
                string text = null;
                try
                {
                    if (Clipboard.ContainsText())
                        text = Clipboard.GetText(TextDataFormat.UnicodeText);
                }
                catch { }
                if (string.IsNullOrEmpty(text))
                {
                    try
                    {
                        if (WinForms.Clipboard.ContainsText())
                            text = WinForms.Clipboard.GetText();
                    }
                    catch { }
                }
                string html = null;
                if (!plain)
                {
                    try
                    {
                        if (Clipboard.ContainsText(TextDataFormat.Html))
                            html = Clipboard.GetText(TextDataFormat.Html);
                    }
                    catch { html = null; }
                }
                if (!string.IsNullOrEmpty(html))
                {
                    var payload = new Dictionary<string, object> { { "html", html }, { "text", text ?? "" } };
                    SendMsg("paste_rich:" + Json.Text(payload));
                    return;
                }
                if (string.IsNullOrEmpty(text)) return;
                SendMsg("paste_text:" + text);
            }
            catch { }
        }

        /// <summary>
        /// Copy or Cut from the menus: Ask the page for the selection (performing the cut
        /// if requested) and write directly to the Windows clipboard, because closing the
        /// WPF menu leaves WebView2 without user activation for document.execCommand.
        /// </summary>
        private async void CopyOrCutFromPage(bool cut)
        {
            try
            {
                if (_webView == null || _webView.CoreWebView2 == null) return;
                if (cut && !IsDocumentEditable()) return;
                try { _webView.Focus(); } catch { }
                string raw = await _webView.CoreWebView2.ExecuteScriptAsync(
                    "typeof tzMenuCopyOrCut === 'function' ? JSON.stringify(tzMenuCopyOrCut(" + (cut ? "true" : "false") + ")) : ''");
                if (string.IsNullOrEmpty(raw)) return;
                string json = Json.Read<string>(raw);
                if (string.IsNullOrEmpty(json)) return;
                var dict = Json.Read(json);
                if (dict == null) return;
                string text = dict.ContainsKey("text") && dict["text"] != null ? dict["text"].ToString() : "";
                string html = dict.ContainsKey("html") && dict["html"] != null ? dict["html"].ToString() : "";
                if (string.IsNullOrEmpty(text)) return;
                SetClipboardPayload(text, html);
            }
            catch { }
        }

        private static string BuildCfHtml(string fragment)
        {
            const string headerFmt = "Version:0.9\r\nStartHTML:{0:0000000000}\r\nEndHTML:{1:0000000000}\r\nStartFragment:{2:0000000000}\r\nEndFragment:{3:0000000000}\r\n";
            const string pre = "<html><body><!--StartFragment-->";
            const string post = "<!--EndFragment--></body></html>";
            string dummyHeader = string.Format(headerFmt, 0, 0, 0, 0);
            int startHtml = Encoding.UTF8.GetByteCount(dummyHeader);
            int startFrag = startHtml + Encoding.UTF8.GetByteCount(pre);
            int endFrag = startFrag + Encoding.UTF8.GetByteCount(fragment ?? "");
            int endHtml = endFrag + Encoding.UTF8.GetByteCount(post);
            return string.Format(headerFmt, startHtml, endHtml, startFrag, endFrag) + pre + (fragment ?? "") + post;
        }

        private static void SetClipboardPayload(string text, string html)
        {
            if (string.IsNullOrEmpty(text)) return;
            for (int attempt = 0; attempt < 8; attempt++)
            {
                try
                {
                    if (!string.IsNullOrEmpty(html))
                    {
                        var data = new DataObject();
                        data.SetText(text, TextDataFormat.UnicodeText);
                        data.SetData(DataFormats.Text, text);
                        data.SetText(BuildCfHtml(html), TextDataFormat.Html);
                        Clipboard.SetDataObject(data, true);
                        return;
                    }
                    Clipboard.SetText(text, TextDataFormat.UnicodeText);
                    return;
                }
                catch
                {
                    if (attempt < 7) System.Threading.Thread.Sleep(25);
                }
            }
            try { WinForms.Clipboard.SetText(text); } catch { }
        }

        /// <summary>Save a pasted picture beside the document (or pending, if untitled) and insert it.</summary>
        private void PasteImageBytes(byte[] bytes, string ext)
        {
            // An untitled document has nowhere to keep images yet. They wait in a
            // pending folder and move beside the document at its first save
            // (AdoptPendingImages). This used to stop the paste with "Save the
            // document first".
            string rel = string.IsNullOrEmpty(_currentFilePath)
                ? SavePendingImage(bytes, ext)
                : SaveImageBesideDocument(bytes, ext);
            if (!string.IsNullOrEmpty(rel)) SendMsg("insert_image:" + rel);
        }

        // Host↔editor document pull. Keep timeouts SHORT — long PushFrame freezes Close.
        private const int DocStateChunkChars = 256 * 1024;
        private const int DocStateFetchTimeoutMs = 8000;
        private const int DocStateCloseTimeoutMs = 2000;

        /// <summary>
        /// Run a script that returns a JSON string value. Short timeout only.
        /// Re-entrant calls return null immediately (avoids nested PushFrame deadlock).
        /// </summary>
        private CoreWebView2 PdfScriptCore()
        {
            if (_pdfWebView != null && _pdfWebView.CoreWebView2 != null && _pdfPageReady)
                return _pdfWebView.CoreWebView2;
            return _webView != null ? _webView.CoreWebView2 : null;
        }

        private string ExecuteScriptBlocking(string script, int timeoutMs, CoreWebView2 core = null)
        {
            if (_scriptBlockDepth > 0) return null;
            if (timeoutMs > 15000) timeoutMs = 15000;
            if (timeoutMs < 200) timeoutMs = 200;
            try
            {
                if (core == null && _webView != null) core = _webView.CoreWebView2;
                if (core == null) return null;
                _scriptBlockDepth++;
                string result = null;
                bool done = false;
                var frame = new DispatcherFrame();
                var timer = new DispatcherTimer
                {
                    Interval = TimeSpan.FromMilliseconds(timeoutMs)
                };
                timer.Tick += (s, e) =>
                {
                    timer.Stop();
                    if (!done) { result = null; frame.Continue = false; }
                };
                timer.Start();
                var scriptTask = core.ExecuteScriptAsync(script);
                scriptTask.ContinueWith(t =>
                {
                    try
                    {
                        if (t.IsCompleted && !t.IsFaulted && !t.IsCanceled)
                            result = DecodeJsStringResult(t.Result);
                        else
                            result = null;
                    }
                    catch { result = null; }
                    finally
                    {
                        done = true;
                        Dispatcher.BeginInvoke(new Action(() =>
                        {
                            try { timer.Stop(); } catch { }
                            frame.Continue = false;
                        }), DispatcherPriority.Send);
                    }
                }, TaskScheduler.Default);
                var _perfSw = Program.PerfEnabled ? Stopwatch.StartNew() : null;
                Dispatcher.PushFrame(frame);
                try { timer.Stop(); } catch { }
                if (_perfSw != null)
                {
                    // Only the interesting ones: a stall, or a give-up. Everything else is noise.
                    _perfSw.Stop();
                    if (_perfSw.ElapsedMilliseconds >= 50 || (result == null && !done))
                    {
                        string tag = script.Length > 60 ? script.Substring(0, 60).Replace("\n", " ") : script.Replace("\n", " ");
                        Program.PerfMark(string.Format("   ExecuteScriptBlocking {0} ms{1} (budget {2} ms) :: {3}",
                            _perfSw.ElapsedMilliseconds, (done ? "" : "  *** TIMED OUT ***"), timeoutMs, tag));
                    }
                }
                return result;
            }
            catch { return null; }
            finally
            {
                if (_scriptBlockDepth > 0) _scriptBlockDepth--;
            }
        }

        /// <summary>
        /// Pull tagged document state. On large docs prefer a single tagged string when
        /// the page is in source mode (textarea). Chunk path has a hard overall budget.
        /// </summary>
        private string FetchDocumentStateBlocking(int timeoutMs = DocStateFetchTimeoutMs)
        {
            try
            {
                if (_webView == null || _webView.CoreWebView2 == null) return null;
                if (timeoutMs > 15000) timeoutMs = 15000;

                // Fast path: source mode returns textarea value in one shot (large docs open there).
                string tagged = ExecuteScriptBlocking(
                    "(function(){ try {" +
                    "  if (state && state.mode === 'source' && sourceEditor) {" +
                    "    var c = sourceEditor.value || '';" +
                    "    return (c !== state.lastSavedContent ? '1' : '0') + c;" +
                    "  }" +
                    "  return getDocumentStateTagged();" +
                    "} catch(e) { try { return getMarkdownContent(false); } catch(e2) { return null; } } })()",
                    timeoutMs);
                if (tagged != null) return tagged;

                // Chunked fallback with tight budget (save path only typically).
                string meta = ExecuteScriptBlocking(
                    "(function(){ try { return prepareDocumentStateForHost(); } catch(e) { return null; } })()",
                    Math.Min(timeoutMs, 5000));
                if (meta == null || meta.Length < 3
                    || (meta[0] != '0' && meta[0] != '1') || meta[1] != ':')
                    return null;

                int len;
                if (!int.TryParse(meta.Substring(2), out len) || len < 0) return null;
                // Too large to pull within close budget — fail fast, use host buffer.
                if (len > 2 * 1024 * 1024 && timeoutMs <= DocStateCloseTimeoutMs)
                {
                    ExecuteScriptBlocking(
                        "(function(){ try { releaseDocumentStateForHost(); } catch(e) {} return ''; })()",
                        500);
                    return null;
                }

                var sb = new StringBuilder(len + 1);
                sb.Append(meta[0]);
                int offset = 0;
                var sw = Stopwatch.StartNew();
                while (offset < len)
                {
                    int n = Math.Min(DocStateChunkChars, len - offset);
                    int remaining = timeoutMs - (int)sw.ElapsedMilliseconds;
                    if (remaining < 500) break;
                    string chunk = ExecuteScriptBlocking(
                        "(function(){ try { return getDocumentStateChunk(" + offset + "," + n + "); }" +
                        " catch(e) { return null; } })()",
                        Math.Min(remaining, 5000));
                    if (chunk == null || (n > 0 && chunk.Length == 0)) break;
                    sb.Append(chunk);
                    offset += chunk.Length;
                    if (chunk.Length < n) break;
                }
                ExecuteScriptBlocking(
                    "(function(){ try { releaseDocumentStateForHost(); } catch(e) {} return ''; })()",
                    500);
                if (offset == len) return sb.ToString();
                return null;
            }
            catch { return null; }
        }

        /// <summary>
        /// Pull live editor text + dirty flag into the active tab.
        /// Returns true only when the WebView answered. On false the tab buffer is left
        /// unchanged — callers must not treat it as "current" for Save/Close.
        /// </summary>
        /// <param name="allowStaleIfClean">
        /// When true and the editor cannot be read, succeed using the last in-memory
        /// buffer ONLY if the tab looks clean. Dirty tabs always fail closed so we never
        /// silently abandon live edits. Never use allowStale on Save of a dirty buffer.
        /// </param>
        private bool SyncActiveTabFromEditor(bool allowStaleIfClean = false, int timeoutMs = -1)
        {
            if (ActiveTab() == null) return true;

            // A book has nothing to pull. It is read-only, it is never dirty, it is never
            // saved, and ShowTab reloads it from the file rather than from Content.
            // Pulling it anyway marshalled the whole book across the WebView bridge on every
            // tab switch -- Matter is 1,043,141 characters, which the page produces in 2ms
            // and the bridge takes six seconds to hand over. That blew the 3s budget, so
            // leaving a book tab either stalled for six seconds or failed and abandoned the
            // switch entirely.
            var activeTab = ActiveTab();
            // A PDF tab has no text in the editor either; syncing one would read whatever
            // the hidden editor last held into the PDF's tab.
            bool activeIsBook = IsBookTab(activeTab) || IsPdfTab(activeTab)
                || IsBookPath(_currentFilePath)
                || IsPdfPath(_currentFilePath);
            bool activeIsNative = ShownNatively(activeTab)
                || (IsNativePath(_currentFilePath) && !IsHtmlPath(_currentFilePath));
            // A PDF's unsaved annotations live in the page's PDF.js, which the next document
            // replaces: keep them in a file first, as a document's unsaved text is kept in
            // its tab. Failing that, the tab operation does not go ahead.
            // Asked of the page, not only taken from pdf_modified: a text box being typed in
            // or a drawing not yet finished has not reported itself yet.
            if (IsPdfTab(activeTab) && _scriptBlockDepth == 0)
            {
                bool pending = (activeTab.PdfEdited && _pdfStashStale)
                    || ExecuteScriptBlocking("(function(){ try { return window.tzPdfPending ? window.tzPdfPending() : '0'; } catch (e) { return '0'; } })()", 1500, PdfScriptCore()) == "1";
                if (pending && !StashActivePdf(activeTab)) return false;
            }
            if (activeIsBook || activeIsNative)
            {
                if (!string.IsNullOrEmpty(_currentFilePath)) activeTab.FilePath = _currentFilePath;
                activeTab.Content = "";      // never the book's/native markup
                activeTab.IsDirty = false;
                _isDirty = false;
                return true;
            }

            if (timeoutMs < 0) timeoutMs = DocStateFetchTimeoutMs;

            // Restored at launch and not on the page yet: the tab's own text is the only copy,
            // and the page would answer for the empty document it is still showing. Opening a
            // file with the app marked restored unsaved text as saved this way.
            if (activeTab == _awaitingPageTab) return true;

            // Clean leave: keep the last in-memory buffer and skip the WebView round trip.
            // Typing sets _isDirty / tab.IsDirty immediately (msg "typing"), so this does
            // not drop unsaved work. Dirty tabs still pull the full body below.
            if (allowStaleIfClean && ActiveTabLooksClean())
            {
                if (!string.IsNullOrEmpty(_currentFilePath)) activeTab.FilePath = _currentFilePath;
                return true;
            }

            // If already inside a blocking script, do not nest — treat as stale/fail.
            if (_scriptBlockDepth > 0)
            {
                if (allowStaleIfClean && ActiveTabLooksClean()) return true;
                return false;
            }

            // Cheap dirty probe before a full body pull. Host may still say dirty after
            // undo-to-saved or a lagging flag; page Source compare / model join is enough
            // to clear that without marshalling multi‑MB markdown.
            try
            {
                string flag = ExecuteScriptBlocking(
                    "(function(){ try {" +
                    "  if (typeof getDocumentDirtyFlag === 'function') return getDocumentDirtyFlag();" +
                    "  return '1';" +
                    "} catch(e) { return '1'; } })()",
                    Math.Min(Math.Max(timeoutMs, 200), 800));
                if (flag == "0")
                {
                    activeTab.IsDirty = false;
                    _isDirty = false;
                    if (!string.IsNullOrEmpty(_currentFilePath)) activeTab.FilePath = _currentFilePath;
                    return true;
                }
            }
            catch { /* fall through to full pull */ }

            string tagged = FetchDocumentStateBlocking(timeoutMs);
            if (tagged == null)
            {
                if (allowStaleIfClean && ActiveTabLooksClean()) return true;
                return false;
            }

            // getDocumentStateTagged prefixes "1"/"0" for dirty. Reading it here makes
            // the close path authoritative: the stats message that sets _isDirty is
            // debounced, so a keystroke in the last few ms before closing would
            // otherwise look like a clean buffer and skip the save prompt.
            bool dirty = _isDirty;
            string content = tagged;
            if (tagged.Length >= 1 && (tagged[0] == '0' || tagged[0] == '1'))
            {
                dirty = (tagged[0] == '1');
                content = tagged.Substring(1);
            }

            var tab = ActiveTab();
            tab.Content = content;
            tab.FilePath = _currentFilePath;
            // Books and PDFs never dirty, even if the page snapshot disagrees with lastSavedContent.
            if (IsBookTab(tab) || IsPdfTab(tab)
                || IsBookPath(_currentFilePath)
                || IsPdfPath(_currentFilePath))
            {
                dirty = false;
            }
            tab.IsDirty = dirty;
            _isDirty = dirty;
            return true;
        }

        private void NotifyEditorSyncFailedForSave()
        {
            ThemedPrompt.Show(
                "Could not read the latest text from the editor.\n\n" +
                "The file was not saved. Try again in a moment.",
                "Could not reach editor",
                WinForms.MessageBoxButtons.OK,
                WinForms.MessageBoxIcon.Warning);
        }

        private void NotifyEditorSyncFailedForTabOp()
        {
            ThemedPrompt.Show(
                "Could not read the latest text from the editor.\n\n" +
                "Staying on this tab so recent typing is not lost. Try again in a moment.",
                "Could not reach editor",
                WinForms.MessageBoxButtons.OK,
                WinForms.MessageBoxIcon.Warning);
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr processId);
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [System.Runtime.InteropServices.DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        /// <summary>
        /// Take the foreground so SendKeys lands on us. Windows refuses a bare
        /// SetForegroundWindow from a process that did not start in the foreground;
        /// attaching to the current foreground thread's input queue lifts that.
        /// </summary>
        private bool TryForceForeground()
        {
            try
            {
                IntPtr ours = new System.Windows.Interop.WindowInteropHelper(this).Handle;
                if (ours == IntPtr.Zero) return false;
                if (GetForegroundWindow() == ours) return true;

                IntPtr fg = GetForegroundWindow();
                uint fgThread = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, IntPtr.Zero);
                uint self = GetCurrentThreadId();

                bool attached = false;
                if (fgThread != 0 && fgThread != self) attached = AttachThreadInput(fgThread, self, true);
                try
                {
                    ShowWindow(ours, 9); // SW_RESTORE
                    SetForegroundWindow(ours);
                    Activate();
                }
                finally
                {
                    if (attached) AttachThreadInput(fgThread, self, false);
                }
                return GetForegroundWindow() == ours;
            }
            catch { return false; }
        }

        /// <summary>
        /// ONE rule for per-tab view state (mode + columns):
        ///   the reader chooses  → the click handler writes the bag (column toggle,
        ///                         Mode segment) — and session restore fills it on load
        ///   enter tab           → ApplyTabView (read bag onto the page after content is up)
        ///   leave tab           → SnapshotActiveTabView records POSITION only
        ///
        /// Nothing derived from paint state (_viewMode / _viewColumns / view_state) ever
        /// writes the bag: during a mount the page reports what it has managed to draw so
        /// far, not what the tab is for. Path defaults only fill empty fields, in
        /// ApplyTabView, without being stored.
        /// </summary>
        private static string NormalizeTabViewMode(string mode)
        {
            if (string.IsNullOrEmpty(mode)) return "";
            mode = mode.Trim().ToLowerInvariant();
            if (mode == "wysiwyg") mode = "preview";
            if (mode == "source" || mode == "preview" || mode == "reader") return mode;
            return "";
        }

        private void SnapshotActiveTabView()
        {
            var tab = ActiveTab();
            if (tab == null) return;
            if (tab == null || IsNativeTab(tab) || tab == _awaitingPageTab) return;

            // Mode and columns are NOT written here.
            //
            // _viewMode / _viewColumns are paint state -- "what the page is showing right
            // now" -- and the whole reason ApplyViewState stopped writing the bag is that
            // paint state lies during a mount: a book's first paint is 1-col until
            // RequestTabColumns runs. Leaving a tab through this path mid-mount put that
            // 1 straight back into tab.Columns and erased the spread, which is the same
            // defect by a different door.
            //
            // The bag only needs writing when the reader makes a choice, and every such
            // route already writes it: the column toggle button, the Mode segment click
            // (view_set handler), and session restore. Books are forced to Reader by
            // loadBookPayload, so there is nothing to record for them either.
            //
            // Position is different: it is not a choice, it is where they got to, and
            // nothing else captures it in time for a quick switch. So that stays.

            // Position: one integer (model block). book_position is debounced 1.2s, so a
            // quick tab switch never updated ResumeBlock — and clean leave skips the full
            // content pull. Cheap script; no document body.
            // Prefer live viewport block, then anchor, then sticky line → block (status used
            // to show Ln 1 while sticky held the real place).
            try
            {
                string r = ExecuteScriptBlocking(
                    "(function(){ var at = (function(){ try {" +
                    "  if (typeof currentReadingBlock === 'function') {" +
                    "    var b = currentReadingBlock();" +
                    "    if (b >= 0) return String(b);" +
                    "  }" +
                    "  if (typeof _readingAnchor === 'number' && _readingAnchor >= 0)" +
                    "    return String(_readingAnchor|0);" +
                    "  if (typeof _stickyLineCache === 'number' && _stickyLineCache > 1" +
                    "      && typeof modelLocationFromDocumentLine === 'function') {" +
                    "    try {" +
                    "      var loc = modelLocationFromDocumentLine(_stickyLineCache);" +
                    "      if (loc && loc.blockIndex >= 0) return String(loc.blockIndex|0);" +
                    "    } catch (eL) {}" +
                    "  }" +
                    "  return '0';" +
                    "} catch(e) { return '0'; } })();" +
                    " return at + '|' + (" + (IsBookTab(tab) || IsPdfTab(tab) ? "''" : "window.tzTabCaret ? tzTabCaret() : ''") + "); })()",
                    400);
                string[] place = (r ?? "").Split('|');
                int bi;
                if (int.TryParse(place[0], out bi) && bi > 0)
                    tab.ResumeBlock = bi;
                // Reader has no caret: keep the one from before it.
                if (place.Length > 1 && place[1].Length > 0) tab.Caret = place[1];
            }
            catch { }
        }

        /// <summary>
        /// The status bar's counts, per document type (Ed, 2026-10-01), left to right:
        ///   Book:     Chapter title • Progress: 24% • Words • Read time • Zoom
        ///   Document: Active heading • Words • Chars • Ln X/Y • Zoom
        ///   PDF:      Outline entry • Page X of Y • Words • Zoom
        /// The theme follows in its own column; the narrator sits centred.
        /// </summary>
        private DocType StatusTypeOf(DocTab tab)
        {
            if (IsBookTab(tab)) return DocType.EPub;
            if (IsPdfTab(tab)) return DocType.Pdf;
            return GetDocType(tab.FilePath);
        }

        private void ApplyStatusLayout(DocType dt)
        {
            var panel = FindElement("statusCounts") as Panel;
            if (panel == null) return;
            var zoom = FindElement("btnZoomChip") as FrameworkElement;
            FrameworkElement[] order;
            switch (dt)
            {
                case DocType.EPub: order = new[] { _lblChapter, _lblProgress, _lblWordCount, _lblReadingTime, _lblEncoding, zoom }; break;
                case DocType.Pdf: order = new[] { _lblChapter, _lblLineCount, _lblWordCount, _lblEncoding, zoom }; break;
                default: order = new[] { _lblChapter, _lblWordCount, _lblCharCount, _lblLineCount, _lblEncoding, zoom }; break;
            }
            var all = new[] { _lblChapter, _lblProgress, _lblWordCount, _lblLineCount, _lblCharCount, _lblReadingTime, _lblEncoding, zoom };
            foreach (var t in all) if (t != null && t.Parent == panel) panel.Children.Remove(t);
            foreach (var t in order) if (t != null) { panel.Children.Add(t); if (t != _lblEncoding) t.Visibility = Visibility.Visible; }
            foreach (var t in all) if (t != null && Array.IndexOf(order, t) < 0) { panel.Children.Add(t); t.Visibility = Visibility.Collapsed; }
            // The last one shown carries no trailing gap before the theme.
            foreach (var t in all) if (t != null) t.Margin = new Thickness(0, 0, t == zoom ? 0 : 12, 0);
            FitStatusBar();
        }

        /// <summary>Apply this tab's mode + columns to the page (does not write the bag).</summary>
        /// <param name="contentFollows">This tab's document is about to be loaded; the page
        /// applies the look with it (see ApplyViewSettingsForType).</param>
        private void ApplyTabView(DocTab tab, bool contentFollows = false)
        {
            if (tab == null) return;

            if (IsNativeTab(tab))
            {
                ApplyViewSettingsForType(GetDocType(tab.FilePath));
                return;
            }
            if (IsPdfTab(tab))
            {
                ApplyViewSettingsForType(GetDocType(tab.FilePath), contentFollows);
                return;       // the PDF viewer keeps its own view
            }

            if (IsBookTab(tab))
            {
                FillBookColumns(tab);
                ApplyViewSettingsForType(GetDocType(tab.FilePath), contentFollows, tab.Columns);
                // Mode is forced by loadBookPayload; only columns are free. Arriving with the
                // book, they are in the profile; afterwards (load_done) this re-states them,
                // which the page takes as a no-op when nothing differs.
                if (!contentFollows) RequestTabColumns(tab);
                return;
            }

            string mode = NormalizeTabViewMode(tab.ViewMode);
            if (string.IsNullOrEmpty(mode) && PreferSourceModeForPath(tab.FilePath))
                mode = "source";
            if (string.IsNullOrEmpty(mode))
                mode = "preview";
            // Whatever the tab showed before this file: HTML has no Preview, and its Reader is
            // the page itself.
            if (IsHtmlPath(tab.FilePath)) mode = "source";

            // The look first: leaving a book, the mode change below empties the page for a
            // frame before the text arrives, and the page applies the held look as it does, so
            // that frame is already in this tab's colours rather than the book's.
            ApplyViewSettingsForType(GetDocType(tab.FilePath), contentFollows);
            try
            {
                ApplyHostModeChrome(mode);
                SendMsg("cmd:view_set:mode:" + mode);
            }
            catch { }

            RequestTabColumns(tab);
        }

        /// <summary>A book tab with no column choice of its own takes the ePub default.</summary>
        private void FillBookColumns(DocTab tab)
        {
            if (tab == null || tab.Columns > 0) return;
            tab.Columns = LoadHostPrefs().For(DocType.EPub).Columns;
        }

        /// <summary>Jump to the tab's ResumeBlock after view apply (remount may have moved us).</summary>
        private void RequestTabResume(DocTab tab)
        {
            if (tab == null || tab.ResumeBlock <= 0) return;
            try { SendMsg("resume_at:" + tab.ResumeBlock); } catch { }
        }

        /// <summary>
        /// Apply the tab's remembered column layout to the page (does not write tab.Columns).
        /// Books: call after load_done / Reader. While Source is active the page ignores it.
        /// </summary>
        private void RequestTabColumns(DocTab tab)
        {
            if (tab == null || tab.Columns <= 0) return;
            SendMsg("cmd:view_set:columns:" + (tab.Columns == 2 ? "2" : "1"));
            // Scroll is the page's own for a document; ResetViewSettings asks for the default once.
            if (tab.Scroll == "scroll" && !IsBookTab(tab) && !IsPdfTab(tab))
            {
                tab.Scroll = "";
                SendMsg("cmd:view_set:scroll:scroll");
            }
        }

        /// <summary>Windows' own icon font: Fluent on Windows 11, MDL2 on Windows 10.</summary>
        private static readonly FontFamily TabIconFont = new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets");

        /// <summary>
        /// The symbol for a tab's kind: book, Markdown/text, code, PDF (Ed's choice), and an
        /// image, video or audio file.
        /// </summary>
        private string TabGlyph(DocTab tab)
        {
            // A Word document opens through the book reader but is not a book: a page, not
            // the open book, and not the PDF's page either (2026-12-03).
            if (IsBookTab(tab) && IsDocxPath(tab.FilePath)) return "";
            if (IsBookTab(tab)) return "";
            if (IsPdfTab(tab)) return "";
            if (IsNativeTab(tab))
            {
                if (tab.NativeRole == NativeRole.Image) return "";
                if (tab.NativeRole == NativeRole.Video) return "";
                if (tab.NativeRole == NativeRole.Audio) return "";
                if (tab.NativeRole == NativeRole.Page) return "";
            }
            return GetDocType(tab.FilePath) == DocType.Code ? "" : "";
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

            // Layout (strip Margin top 5, tabBar height 36, seam at y=35):
            //   Inactive: height 24 → bottom at 29, gap above seam.
            //   Active: same top, height 31 → covers through the seam line; open bottom,
            //   fill = command bar so it reads as continuous with the menu.
            const double tabChipH = 26;
            const double activeExtra = 5; // gap + 1px seam
            double titleMax = ComputeTabTitleMaxWidth();
            _tabTitleWidthBuilt = titleMax;

            for (int i = 0; i < _tabs.Count; i++)
            {
                int idx = i;
                var tab = _tabs[i];
                bool active = !_librarySurfaceVisible && (i == _activeTabIndex);

                var border = new Border
                {
                    // Same top for every tab. Active only grows downward into the seam.
                    Height = active ? (tabChipH + activeExtra) : tabChipH,
                    CornerRadius = active
                        ? new CornerRadius(7, 7, 0, 0)
                        : new CornerRadius(6),
                    Padding = active
                        ? new Thickness(10, 4, 6, 4)
                        : new Thickness(8, 3, 4, 3),
                    Margin = new Thickness(0, 0, 2, 0),
                    Cursor = Cursors.Hand,
                    Background = active ? _tabActiveBg : Brushes.Transparent,
                    BorderBrush = active ? _tabActiveBorder : Brushes.Transparent,
                    // Active: open bottom into the menu. Inactive: no box — dividers only.
                    BorderThickness = active
                        ? new Thickness(1, 1, 1, 0)
                        : new Thickness(0),
                    VerticalAlignment = VerticalAlignment.Top,
                    SnapsToDevicePixels = true
                };
                Panel.SetZIndex(border, active ? 2 : 0);
                try { WindowChrome.SetIsHitTestVisibleInChrome(border, true); } catch { }

                var row = new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    VerticalAlignment = VerticalAlignment.Top
                };
                var title = new TextBlock
                {
                    Text = tab.Title,
                    FontSize = 12,
                    FontWeight = active ? FontWeights.SemiBold : FontWeights.Normal,
                    Foreground = active ? _tabText : _tabTextMuted,
                    VerticalAlignment = VerticalAlignment.Center,
                    MaxWidth = titleMax,
                    TextTrimming = TextTrimming.CharacterEllipsis
                };
                title.ToolTip = string.IsNullOrEmpty(tab.FilePath) ? "Untitled document" : tab.FilePath;

                // What kind of tab this is, as a symbol before its name (Ed, 2026-10-01).
                var icon = new TextBlock
                {
                    Text = TabGlyph(tab),
                    FontFamily = TabIconFont,
                    FontSize = 12,
                    Foreground = active ? _tabText : _tabTextMuted,
                    Opacity = active ? 0.9 : 0.6,
                    Margin = new Thickness(0, 1, 3, 0),
                    VerticalAlignment = VerticalAlignment.Center
                };
                row.Children.Add(icon);

                var closeBtn = new Button
                {
                    Style = TryFindResource("GhostToolbarButton") as Style,
                    Content = "\uE711",
                    FontFamily = TabIconFont,
                    FontSize = 9,
                    Padding = new Thickness(0),
                    // Inactive: drawn over the end of the title on hover rather than holding
                    // 30px of blank space on every tab (Ed, 2026-10-01). The negative margin
                    // cancels its own width, so the title does not jump when it appears.
                    Margin = active ? new Thickness(6, 0, 0, 0) : new Thickness(-20, 0, 0, 0),
                    MinWidth = 20,
                    Width = 20,
                    MinHeight = 20,
                    Height = 20,
                    Foreground = _tabTextMuted,
                    Opacity = active ? 0.8 : 0,
                    IsHitTestVisible = active,
                    Cursor = Cursors.Hand,
                    ToolTip = "Close tab"
                };
                try { WindowChrome.SetIsHitTestVisibleInChrome(closeBtn, true); } catch { }
                closeBtn.Click += (s, e) =>
                {
                    e.Handled = true;
                    CloseTabAt(idx);
                };

                if (!active)
                {
                    border.MouseEnter += (s, e) =>
                    {
                        border.Background = _tabHoverBg;
                        closeBtn.Background = _tabHoverBg;
                        closeBtn.Opacity = 1;
                        closeBtn.IsHitTestVisible = true;
                    };
                    border.MouseLeave += (s, e) =>
                    {
                        border.Background = Brushes.Transparent;
                        closeBtn.Background = Brushes.Transparent;
                        closeBtn.Opacity = 0;
                        closeBtn.IsHitTestVisible = false;
                    };
                }

                // Click switches; press and drag sideways reorders. A drag moves the tab and
                // nothing else -- no switch, no reload -- so the tab being read is untouched.
                border.MouseLeftButtonDown += (s, e) =>
                {
                    if (e.OriginalSource is Button) return;
                    _tabDragFrom = idx;
                    _tabDragStart = e.GetPosition(_tabStrip);
                    _tabDragging = false;
                };
                border.MouseMove += (s, e) =>
                {
                    if (_tabDragFrom != idx || e.LeftButton != MouseButtonState.Pressed) return;
                    Point p = e.GetPosition(_tabStrip);
                    if (!_tabDragging)
                    {
                        if (Math.Abs(p.X - _tabDragStart.X) < SystemParameters.MinimumHorizontalDragDistance) return;
                        if (_tabs.Count < 2 || _tabOpInProgress) return;
                        _tabDragging = true;
                        border.CaptureMouse();
                    }
                    ShowTabDropMarker(TabDropSlot(p.X));
                    UpdateTabDragAutoScroll();
                };
                border.MouseLeftButtonUp += (s, e) =>
                {
                    if (_tabDragging)
                    {
                        e.Handled = true;
                        int slot = TabDropSlot(e.GetPosition(_tabStrip).X);
                        int from = _tabDragFrom;
                        EndTabDrag();
                        MoveTabToSlot(from, slot);
                        return;
                    }
                    _tabDragFrom = -1;
                    if (e.OriginalSource is Button) return;
                    SwitchToTab(idx);
                };
                border.LostMouseCapture += (s, e) => { if (_tabDragging) EndTabDrag(); };

                row.Children.Add(title);
                row.Children.Add(closeBtn);
                
                var innerGrid = new Grid();
                if (active)
                {
                    var topAccent = new Border
                    {
                        Height = 2,
                        Background = _modeSourceBorder, // Reusing the primary accent color brush
                        VerticalAlignment = VerticalAlignment.Top,
                        CornerRadius = new CornerRadius(1),
                        Margin = new Thickness(0, -4, 0, 0),
                        IsHitTestVisible = false
                    };
                    innerGrid.Children.Add(topAccent);
                }
                innerGrid.Children.Add(row);
                border.Child = innerGrid;
                _tabStrip.Children.Add(border);
                _tabChips.Add(border);

                // Divider only between two inactive tabs. Next to the active tab the
                // selection border already marks the edge — a rule there is a double line.
                if (i < _tabs.Count - 1 && !active && (i + 1) != _activeTabIndex)
                {
                    var div = new Border
                    {
                        Width = 1,
                        Height = 14,
                        Margin = new Thickness(2, 6, 4, 0),
                        Background = _tabTextMuted,
                        Opacity = 0.25,
                        VerticalAlignment = VerticalAlignment.Top,
                        IsHitTestVisible = false,
                        SnapsToDevicePixels = true
                    };
                    _tabStrip.Children.Add(div);
                }
            }

            var addBtn = new Button
            {
                Style = TryFindResource("GhostToolbarButton") as Style,
                Content = "\uE710",
                FontFamily = TabIconFont,
                FontSize = 11,
                MinWidth = 26,
                Width = 26,
                MinHeight = tabChipH,
                Height = tabChipH,
                Padding = new Thickness(0),
                Margin = new Thickness(2, 0, 0, 0),
                Foreground = _tabTextMuted,
                Cursor = Cursors.Hand,
                VerticalAlignment = VerticalAlignment.Top,
                ToolTip = "New document tab"
            };
            try { WindowChrome.SetIsHitTestVisibleInChrome(addBtn, true); } catch { }
            addBtn.Click += (s, e) => NewTab();
            _tabStrip.Children.Add(addBtn);

            // After layout: show ‹ › only if needed; keep active tab visible.
            Dispatcher.BeginInvoke(new Action(() =>
            {
                try
                {
                    UpdateTabScrollButtons();
                    ScrollActiveTabIntoView();
                }
                catch { }
            }), DispatcherPriority.Loaded);
        }

        // --- Reordering tabs by dragging ---------------------------------------------------
        // Chips in tab order (the strip also holds dividers and +), the drag in progress, and
        // the insertion line drawn over the strip while dragging.
        private readonly List<Border> _tabChips = new List<Border>();
        private int _tabDragFrom = -1;
        private Point _tabDragStart;
        private bool _tabDragging;
        private bool _tabStripRebuildPending;
        private TabDropMarker _tabDropMarker;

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
                _tabDropMarker = new TabDropMarker(_tabStrip, _tabText);
                layer.Add(_tabDropMarker);
            }
            double x = slot < _tabChips.Count
                ? _tabChips[slot].TranslatePoint(new Point(0, 0), _tabStrip).X
                : _tabChips[_tabChips.Count - 1].TranslatePoint(new Point(_tabChips[_tabChips.Count - 1].ActualWidth, 0), _tabStrip).X;
            _tabDropMarker.X = x;
            _tabDropMarker.InvalidateVisual();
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
            _tabDragFrom = -1;
            _tabDragScrollDir = 0;
            if (_tabDragScrollTimer != null) _tabDragScrollTimer.Stop();
            if (_tabDropMarker != null)
            {
                try
                {
                    var layer = System.Windows.Documents.AdornerLayer.GetAdornerLayer(_tabStrip);
                    if (layer != null) layer.Remove(_tabDropMarker);
                }
                catch { }
                _tabDropMarker = null;
            }
            try { if (Mouse.Captured != null) Mouse.Capture(null); } catch { }
            if (was && _tabStripRebuildPending) RebuildTabStrip();
        }

        /// <summary>Move the tab at `from` to insertion slot `slot`; the active tab stays active.</summary>
        private void MoveTabToSlot(int from, int slot)
        {
            if (_tabOpInProgress) return;
            if (from < 0 || from >= _tabs.Count) return;
            int to = slot > from ? slot - 1 : slot;
            if (to < 0) to = 0;
            if (to >= _tabs.Count) to = _tabs.Count - 1;
            if (to == from) { RebuildTabStrip(); return; }
            DocTab active = ActiveTab();
            DocTab moving = _tabs[from];
            _tabs.RemoveAt(from);
            _tabs.Insert(to, moving);
            if (active != null) _activeTabIndex = _tabs.IndexOf(active);
            RebuildTabStrip();
            // The session stores tabs in list order, so the new order survives a restart.
            try { PersistTabSession(); } catch { }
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
                dc.DrawRectangle(_brush, null, new Rect(X - 1, 2, 2, 26));
            }
        }

        private void OpenFile()
        {
            using (var dlg = new WinForms.OpenFileDialog())
            {
                dlg.Filter =
                    "Supported files|*.md;*.txt;*.markdown;*.epub;*.docx;*.pdf;" +
                    "*.html;*.htm;*.xhtml;*.css;*.xml;*.xaml;*.xsl;*.xslt;*.json;*.cs;" +
                    "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.ico;*.svg;*.avif;*.jfif;" +
                    "*.mp4;*.webm;*.ogv;*.mov;*.mp3;*.wav;*.ogg;*.m4a;*.flac|" +
                    "Documents|*.md;*.txt;*.markdown;*.epub;*.docx;*.css;*.xml;*.xaml;*.json;*.cs|" +
                    "Word documents|*.docx|" +
                    "HTML pages|*.html;*.htm;*.xhtml|" +
                    "PDF|*.pdf|" +
                    "Images|*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.ico;*.svg;*.avif;*.jfif|" +
                    "Media|*.mp4;*.webm;*.ogv;*.mov;*.mp3;*.wav;*.ogg;*.m4a;*.flac|" +
                    "All Files|*.*";
                dlg.Title = "Open";
                string lastDir = _lastOpenDirectory ?? LoadHostPrefs().LastOpenDirectory;

                if (_currentFilePath != null) dlg.InitialDirectory = Path.GetDirectoryName(_currentFilePath);
                else if (!string.IsNullOrEmpty(lastDir)) dlg.InitialDirectory = lastDir;
                // Rely on Windows' native MRU fallback when no directory is specified.

                if (dlg.ShowDialog() == WinForms.DialogResult.OK)
                {
                    LoadFileFromPath(dlg.FileName);     // which remembers the folder
                }
            }
        }

        /// <summary>
        /// Read a text file honouring its BOM, falling back to the system ANSI codepage
        /// when the bytes are not valid UTF-8. Every file used to be decoded as UTF-8,
        /// which turned legacy ANSI and UTF-16 documents into mojibake — and the first
        /// save then wrote that mojibake back over the original. ChooseSaveFormat settles
        /// what it is written back as.
        /// </summary>
        private static string ReadTextFileDetect(string path, out string encodingName)
        {
            if (IsBookPath(path))
            {
                // A book (.epub/.docx) is not text and is never read as text. It is opened through
                // EpubReader/DocxReader, which hands the page HTML; this returns empty
                // so nothing downstream mistakes a book for a document it could save.
                //
                // That mattered: ConfirmOverwriteLoss used to call this to fetch the "old"
                // contents of the file it was about to overwrite, got extracted text back,
                // compared it against extracted text, concluded nothing would be lost, and
                // let a Ctrl+S write plain text over the book.
                encodingName = IsDocxPath(path) ? "Docx" : "Epub";
                return "";
            }
            
            return DecodeText(File.ReadAllBytes(path), out encodingName);
        }

        private static string DecodeText(byte[] bytes, out string encodingName)
        {
            encodingName = "UTF-8";
            if (bytes.Length == 0) return "";

            if (bytes.Length >= 4 && bytes[0] == 0xFF && bytes[1] == 0xFE && bytes[2] == 0x00 && bytes[3] == 0x00)
            {
                encodingName = "UTF-32 LE";
                return new UTF32Encoding(false, true).GetString(bytes, 4, bytes.Length - 4);
            }
            if (bytes.Length >= 4 && bytes[0] == 0x00 && bytes[1] == 0x00 && bytes[2] == 0xFE && bytes[3] == 0xFF)
            {
                encodingName = "UTF-32 BE";
                return new UTF32Encoding(true, true).GetString(bytes, 4, bytes.Length - 4);
            }
            if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF)
            {
                encodingName = "UTF-8 (BOM)";
                return new UTF8Encoding(false).GetString(bytes, 3, bytes.Length - 3);
            }
            if (bytes.Length >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE)
            {
                encodingName = "UTF-16 LE";
                return Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2);
            }
            if (bytes.Length >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF)
            {
                encodingName = "UTF-16 BE";
                return Encoding.BigEndianUnicode.GetString(bytes, 2, bytes.Length - 2);
            }

            // No BOM: strict UTF-8 first (also covers plain ASCII).
            try
            {
                return new UTF8Encoding(false, true).GetString(bytes);
            }
            catch (DecoderFallbackException)
            {
                // Not valid UTF-8: a UTF-8 file with a few damaged bytes, or a legacy ANSI file.
                // A damaged UTF-8 file still holds real UTF-8 -- multi-byte characters that
                // decode. An ANSI file holds none: its only non-ASCII bytes stand alone. Telling
                // them apart by the count of bad bytes alone (0.14.3 to 0.16.30) read any ANSI
                // note with under ten accents or curly quotes as UTF-8, "caf\u00E9" came up as
                // "caf\uFFFD", and the first save wrote that over the original.
                int good, bad;
                CountUtf8Sequences(bytes, out good, out bad);
                if (good > bad && (bad < 10 || bad < bytes.Length * 0.001))
                {
                    encodingName = RecoveredUtf8;
                    return new UTF8Encoding(false, false).GetString(bytes);
                }

                encodingName = "ANSI (codepage " + Encoding.Default.CodePage + ")";
                return Encoding.Default.GetString(bytes);
            }
        }

        /// <summary>Encoding name for UTF-8 read with damaged bytes replaced by U+FFFD.</summary>
        private const string RecoveredUtf8 = "UTF-8 (Recovered)";

        /// <summary>Well-formed multi-byte UTF-8 sequences in `bytes`, and bytes that start none.</summary>
        private static void CountUtf8Sequences(byte[] bytes, out int good, out int bad)
        {
            good = 0; bad = 0;
            int i = 0;
            while (i < bytes.Length)
            {
                byte b = bytes[i];
                if (b < 0x80) { i++; continue; }
                int len = b >= 0xC2 && b <= 0xDF ? 2 : b >= 0xE0 && b <= 0xEF ? 3 : b >= 0xF0 && b <= 0xF4 ? 4 : 0;
                bool ok = len > 0 && i + len <= bytes.Length;
                for (int k = 1; ok && k < len; k++) ok = (bytes[i + k] & 0xC0) == 0x80;
                if (ok) { good++; i += len; }
                else { bad++; i++; }
            }
        }

        /// <summary>Dominant line ending in the file as loaded ("\r\n" or "\n").</summary>
        private static string DetectLineEnding(string content)
        {
            if (string.IsNullOrEmpty(content)) return "\n";
            int crlf = 0;
            int lfOnly = 0;
            for (int i = 0; i < content.Length; i++)
            {
                if (content[i] != '\n') continue;
                if (i > 0 && content[i - 1] == '\r') crlf++;
                else lfOnly++;
            }
            // Classic Mac files break lines with a lone CR. The editor read them as one line
            // with the breaks drawn as spaces, and saving wrote the spaces (2026-11-22).
            if (crlf == 0 && lfOnly == 0 && content.IndexOf('\r') >= 0) return "\r";
            return crlf > lfOnly ? "\r\n" : "\n";
        }

        private static bool IsReadOnlyFile(string path)
        {
            try
            {
                return !string.IsNullOrEmpty(path) && File.Exists(path)
                    && (File.GetAttributes(path) & FileAttributes.ReadOnly) != 0;
            }
            catch { return false; }
        }

        /// <summary>File text as the editor holds it: every line break one LF. A lone CR
        /// is a line break too (classic Mac files); ComposeFileText puts back the style
        /// DetectLineEnding found.</summary>
        private static string ToEditorText(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return raw ?? "";
            return raw.Replace("\r\n", "\n").Replace('\r', '\n');
        }

        /// <summary>The exact run of newline characters a file ends with (often "\n").</summary>
        private static string DetectTrailingNewlines(string content)
        {
            if (string.IsNullOrEmpty(content)) return "";
            int end = content.Length;
            int i = end;
            while (i > 0 && (content[i - 1] == '\n' || content[i - 1] == '\r')) i--;
            return content.Substring(i, end - i);
        }

        // ---- PDF: read in the editor page by PDF.js -------------------------------------
        //
        // The page fetches the file from https://localpdf/<token>/<name>, answered by
        // ServePdfRequest straight from disk: no copy, and no virtual host to re-map (a host
        // mapped after navigation never reaches the page; see MapLoadHosts). The token
        // keeps the file's path out of the URL. Reading position is the page number, kept
        // in the same recency-ordered store as books.

        private readonly Dictionary<string, string> _pdfTokens = new Dictionary<string, string>(StringComparer.Ordinal);
        private const string PdfHost = "https://localpdf/";

        private string PdfUrlFor(string path)
        {
            string token = null;
            foreach (var kv in _pdfTokens)
                if (string.Equals(kv.Value, path, StringComparison.OrdinalIgnoreCase)) { token = kv.Key; break; }
            if (token == null) { token = Guid.NewGuid().ToString("N"); _pdfTokens[token] = path; }
            return PdfHost + token + "/" + Uri.EscapeDataString(Path.GetFileName(path));
        }

        private void ServePdfRequest(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs e)
        {
            try
            {
                string uri = e.Request.Uri;
                if (!uri.StartsWith(PdfHost, StringComparison.OrdinalIgnoreCase)) return;
                string rest = uri.Substring(PdfHost.Length);
                if (rest.StartsWith("export/", StringComparison.OrdinalIgnoreCase))
                {
                    WritePdfExportFile(core, e, rest.Substring(7));
                    return;
                }
                if (rest.StartsWith("ocr/", StringComparison.OrdinalIgnoreCase))
                {
                    HandleOcrRequest(core, e, rest.Substring(4));
                    return;
                }
                if (rest.StartsWith("write/", StringComparison.OrdinalIgnoreCase))
                {
                    WritePdfJob(core, e, rest.Substring(6));
                    return;
                }
                int slash = rest.IndexOf('/');
                string token = slash > 0 ? rest.Substring(0, slash) : rest;
                string path;
                if (!_pdfTokens.TryGetValue(token, out path) || !File.Exists(path))
                {
                    e.Response = core.Environment.CreateWebResourceResponse(null, 404, "Not Found", "");
                    return;
                }
                // Closed once read to the end (CloseAtEndFileStream): WebView2 never disposes
                // it, and a plain FileStream held the PDF open for the life of the process.
                var stream = new CloseAtEndFileStream(path);
                e.Response = core.Environment.CreateWebResourceResponse(stream, 200, "OK",
                    "Content-Type: application/pdf\r\nContent-Length: " + stream.Length +
                    "\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store");
            }
            catch (Exception ex)
            {
                LogFault("serve pdf", ex);
                try { e.Response = core.Environment.CreateWebResourceResponse(null, 500, "Error", ""); } catch { }
            }
        }

        // ---- Annotating a PDF and saving it (docs/archive/pdf-and-audit-plan.md, Phase 4) -----------
        //
        // The annotations and form entries live in the page's PDF.js until saved. The page
        // reports the first change (pdf_modified:1) and the tab counts as unsaved (PdfEdited,
        // separate from IsDirty, which every read-only rule forces false for a PDF). Saving
        // asks the page to write the PDF with its changes to https://localpdf/write/<job>,
        // where WritePdfJob puts it, atomically, at the path that job was given. Leaving the
        // tab stashes the same way into a temp file, and coming back reopens from it.
        //
        // Save writes a new file by default -- "<name>-annotated.pdf" -- and overwriting the
        // original is the reader's explicit choice in the Save dialog. Autosave never writes a
        // PDF: it only ever looks at IsDirty.

        private bool _pdfStashStale;
        private readonly Dictionary<string, string> _pdfWriteJobs = new Dictionary<string, string>();

        private bool ActivePdfEdited()
        {
            return ActiveTab() != null
                && IsPdfTab(ActiveTab()) && ActiveTab().PdfEdited;
        }

        /// <summary>Tick the Annotate PDF item for the page's current tool.</summary>
        private void SetAnnotateChecks(string mode)
        {
            SetMenuChecked("mAnnHighlight", mode == "highlight");
            SetMenuChecked("mAnnText", mode == "text");
            SetMenuChecked("mAnnDraw", mode == "draw");
        }

        private string _pdfEditMode = "none";

        /// <summary>Choosing the tool already in use puts it down again.</summary>
        private void SetPdfEditMode(string mode)
        {
            if (!ActiveIsPdf()) return;
            if (mode != "picture" && mode == _pdfEditMode) mode = "none";
            SendMsg("pdf_edit_mode:" + mode);
            SetAnnotateChecks(mode);
        }

        /// <summary>Let the dispatcher run for a while (for waits that poll the page).</summary>
        private void PumpFor(int ms)
        {
            var frame = new DispatcherFrame();
            var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(ms) };
            t.Tick += (s, e) => { t.Stop(); frame.Continue = false; };
            t.Start();
            Dispatcher.PushFrame(frame);
        }

        /// <summary>
        /// Have the page write the PDF on screen, with its changes, to `target`, and wait for
        /// it. The bytes come back through WritePdfJob while this pumps.
        /// </summary>
        private bool WriteActivePdfTo(string target, int timeoutMs, out string error)
        {
            bool clean;
            return WriteActivePdfTo(target, timeoutMs, out error, out clean);
        }

        /// <summary>`clean`: written, but nothing had actually changed.</summary>
        private bool WriteActivePdfTo(string target, int timeoutMs, out string error, out bool clean)
        {
            error = null;
            clean = false;
            string job = Guid.NewGuid().ToString("N");
            _pdfWriteJobs[job] = target;
            try
            {
                string started = ExecuteScriptBlocking(
                    "(function(){ if (typeof window.tzPdfSaveTo !== 'function') return 'no';" +
                    " window.tzPdfSaveTo('" + PdfHost + "write/" + job + "'); return 'started'; })()", 3000, PdfScriptCore());
                if (started != "started") { error = "the PDF is not ready"; return false; }
                var sw = Stopwatch.StartNew();
                while (sw.ElapsedMilliseconds < timeoutMs)
                {
                    PumpFor(80);
                    string st = ExecuteScriptBlocking("String(window.__tzPdfSave || '')", 2000, PdfScriptCore()) ?? "";
                    if (st == "ok") return true;
                    if (st == "ok-clean") { clean = true; return true; }
                    if (st.StartsWith("error:", StringComparison.Ordinal)) { error = st.Substring(6); return false; }
                }
                error = "it took longer than " + (timeoutMs / 1000) + " seconds";
                return false;
            }
            finally { _pdfWriteJobs.Remove(job); }
        }

        /// <summary>A PDF the page is handing over for a save or a stash: written atomically.</summary>
        private void WritePdfJob(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs e, string job)
        {
            Func<int, string, CoreWebView2WebResourceResponse> reply = (code, text) =>
                core.Environment.CreateWebResourceResponse(null, code, text,
                    "Access-Control-Allow-Origin: *\r\nCache-Control: no-store");
            string target;
            if (!string.Equals(e.Request.Method, "POST", StringComparison.OrdinalIgnoreCase)
                || !_pdfWriteJobs.TryGetValue(job ?? "", out target) || e.Request.Content == null)
            {
                e.Response = reply(403, "Forbidden");
                return;
            }
            try
            {
                SafeFile.Make(target, tmp =>
                {
                    using (var fs = new FileStream(tmp, FileMode.Create, FileAccess.Write))
                        e.Request.Content.CopyTo(fs);
                    if (new FileInfo(tmp).Length < 8) throw new IOException("the PDF came back empty");
                    // Never swap in something that is not a PDF: the target may be the reader's own
                    // file. Today the page sends a PDF or reports an error; this keeps it that way.
                    if (!LooksLikePdf(tmp)) throw new IOException("what came back was not a PDF");
                    return true;
                });
                e.Response = reply(200, "OK");
            }
            catch (Exception ex)
            {
                LogFault("pdf write", ex);
                try { e.Response = reply(500, "Error"); } catch { }
            }
        }

        /// <summary>
        /// True when the file has a PDF header, "%PDF-", within its first 1024 bytes -- the
        /// limit readers allow for leading bytes before it.
        /// </summary>
        internal static bool LooksLikePdf(string path)
        {
            try
            {
                byte[] head = new byte[1024];
                int n;
                using (var fs = File.OpenRead(path)) n = fs.Read(head, 0, head.Length);
                byte[] sig = { (byte)'%', (byte)'P', (byte)'D', (byte)'F', (byte)'-' };
                for (int i = 0; i + sig.Length <= n; i++)
                {
                    int k = 0;
                    while (k < sig.Length && head[i + k] == sig[k]) k++;
                    if (k == sig.Length) return true;
                }
            }
            catch { }
            return false;
        }

        private static bool CopyPdf(string from, string to, out string error)
        {
            error = null;
            try { SafeFile.Copy(from, to); return true; }
            catch (Exception ex) { error = ex.Message; return false; }
        }

        /// <summary>Keep the active PDF's unsaved changes in a temp file before it is replaced.</summary>
        private bool StashActivePdf(DocTab tab)
        {
            string dir = Path.Combine(PrivateLoadDir(), "pdf-edits");
            try { Directory.CreateDirectory(dir); } catch { }
            string path = Path.Combine(dir, "tab" + tab.Id + ".pdf");
            string error;
            bool clean;
            if (!WriteActivePdfTo(path, 30000, out error, out clean))
            {
                ThemedPrompt.Show(
                        "Your unsaved changes to " + Path.GetFileName(tab.FilePath) + " could not be kept (" + error + ").\n\n" +
                        "Stay on it and save them with File > Save As first.",
                        "Unsaved changes", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Warning);
                return false;
            }
            _pdfStashStale = false;
            if (clean && !tab.PdfEdited)
            {
                // A tool was in hand, but nothing was made with it: nothing to keep.
                try { File.Delete(path); } catch { }
                return true;
            }
            tab.PdfStashPath = path;
            if (!tab.PdfEdited)
            {
                // Work the page had not reported yet (a text box, a drawing): unsaved now.
                tab.PdfEdited = true;
                RebuildTabStrip();
            }
            return true;
        }

        private void DiscardPdfEdits(DocTab tab)
        {
            if (tab == null) return;
            tab.PdfEdited = false;
            if (!string.IsNullOrEmpty(tab.PdfStashPath)) { try { File.Delete(tab.PdfStashPath); } catch { } }
            tab.PdfStashPath = null;
        }

        /// <summary>
        /// Save a PDF's annotations and form entries. The first save of a file goes to a new
        /// file (the Save dialog suggests "<name>-annotated.pdf"); later saves go straight
        /// back to the file this tab saved. Choosing the original in the dialog overwrites it
        /// -- the dialog asks first -- and the write is atomic.
        /// </summary>
        private bool SavePdfTab(DocTab tab, bool saveAs)
        {
            if (tab == null || string.IsNullOrEmpty(tab.FilePath)) return false;
            bool active = ActiveTab() != null && ActiveTab() == tab;
            if (!tab.PdfEdited && !saveAs) return true;               // nothing to write
            if (!active && tab.PdfEdited && (string.IsNullOrEmpty(tab.PdfStashPath) || !File.Exists(tab.PdfStashPath)))
            {
                ThemedPrompt.Show("The changes to " + Path.GetFileName(tab.FilePath) + " are no longer available to save.",
                    "Save", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Warning);
                return false;
            }
            string target = null;
            if (!saveAs && !string.IsNullOrEmpty(tab.PdfSavedPath)
                && string.Equals(tab.PdfSavedPath, tab.FilePath, StringComparison.OrdinalIgnoreCase))
                target = tab.FilePath;
            if (target == null)
            {
                using (var dlg = new WinForms.SaveFileDialog())
                {
                    dlg.Filter = "PDF (*.pdf)|*.pdf";
                    dlg.DefaultExt = "pdf";
                    dlg.Title = tab.PdfEdited ? "Save PDF with Your Changes" : "Save a Copy of the PDF";
                    dlg.OverwritePrompt = true;
                    string stem = Path.GetFileNameWithoutExtension(tab.FilePath);
                    dlg.FileName = stem.EndsWith("-annotated", StringComparison.OrdinalIgnoreCase) ? stem + ".pdf" : stem + "-annotated.pdf";
                    try { dlg.InitialDirectory = Path.GetDirectoryName(tab.FilePath); } catch { }
                    if (dlg.ShowDialog() != WinForms.DialogResult.OK) return false;
                    target = Path.GetFullPath(dlg.FileName);
                }
                int other = IndexOfTabPath(target);
                if (other >= 0 && _tabs[other] != tab)
                {
                    ThemedPrompt.Show(this, "That PDF is open in another tab. Close it first, or choose another name.",
                        "Save", MessageBoxButton.OK, MessageBoxImage.Warning);
                    return false;
                }
            }
            return SavePdfTabTo(tab, target, active);
        }

        private bool SavePdfTabTo(DocTab tab, string target, bool active)
        {
            string error;
            bool ok = active ? WriteActivePdfTo(target, 60000, out error)
                    : (tab.PdfEdited ? CopyPdf(tab.PdfStashPath, target, out error)
                                     : CopyPdf(tab.FilePath, target, out error));
            if (!ok)
            {
                ThemedPrompt.Show("The PDF could not be saved: " + error, "Save",
                    WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Warning);
                return false;
            }
            // The tab is now the saved file, with nothing unsaved.
            tab.FilePath = target;
            tab.PdfSavedPath = target;
            DiscardPdfEdits(tab);
            if (active)
            {
                _currentFilePath = target;
                SendMsg("pdf_saved:" + PdfUrlFor(target));
            }
            try { AddRecentFile(target); } catch { }
            RebuildTabStrip();
            UpdateStatusDisplay();
            RefreshEditingAvailability();
            try { PersistTabSession(); } catch { }
            return true;
        }

        // Tests (--debug only): save the active PDF to a path in the temp folder, without the
        // dialog. Answers with pdf_test_saved:<1|0> through the page.
        private void SavePdfForTest(string path)
        {
            if (!Program.DebugLogEnabled || !ActiveIsPdf()) return;
            try
            {
                path = Path.GetFullPath(path);
                if (!path.StartsWith(Path.GetFullPath(Path.GetTempPath()), StringComparison.OrdinalIgnoreCase)) return;
                bool ok = SavePdfTabTo(ActiveTab(), path, true);
                SendMsg("cmd:pdf_test_saved:" + (ok ? "1" : "0"));
            }
            catch (Exception ex) { LogFault("pdf save test", ex); }
        }

        // ---- Text in scanned PDF pages (docs/archive/pdf-and-audit-plan.md, Phase 3) ----------------
        //
        // A page with no text is drawn by the page and sent here; Windows' own text
        // recognition (Windows.Media.Ocr, on this computer, in the languages Windows has
        // installed) returns its words and their boxes, which the page lays over the scan as
        // its text. See HandleOcrRequest for the three requests. The result the page keeps is
        // cached per file by content hash -- it is the document's text, so in Privacy Mode it
        // lives in the session's temp folder, and Clear Stored Data offers to remove it.

        /// <summary>Settings > Read text in scanned PDF pages. On unless turned off.</summary>

        private void SetPdfOcr(bool on)
        {
            _prefs.PdfOcr = on;
            SendToAllPages("pdf_ocr:" + (on ? "1" : "0"));
            if (!_applyingRestoredSettings) SaveWindowState();
        }

        private string OcrCacheRoot()
        {
            return SuppressDocumentTraces() ? Path.Combine(PrivateLoadDir(), "ocr") : Path.Combine(CacheDir(), "ocr");
        }

        // path|length|write time -> content hash, so a file is read for hashing once.
        private readonly Dictionary<string, string> _pdfContentHashes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        private async Task<string> PdfContentHashAsync(string path)
        {
            var fi = new FileInfo(path);
            string key = fi.FullName + "|" + fi.Length + "|" + fi.LastWriteTimeUtc.Ticks;
            string hash;
            if (_pdfContentHashes.TryGetValue(key, out hash)) return hash;
            hash = await Task.Run(() =>
            {
                using (var sha = System.Security.Cryptography.SHA256.Create())
                using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    var b = sha.ComputeHash(fs);
                    var sb = new StringBuilder();
                    for (int i = 0; i < 16; i++) sb.Append(b[i].ToString("x2"));
                    return sb.ToString();
                }
            });
            _pdfContentHashes[key] = hash;
            return hash;
        }

        private static Windows.Media.Ocr.OcrEngine _ocrEngine;
        private static bool _ocrEngineTried;

        /// <summary>Words and boxes as JSON, or null when Windows has no OCR language.</summary>
        private static async Task<string> RecognizeAsync(byte[] image)
        {
            if (!_ocrEngineTried)
            {
                _ocrEngineTried = true;
                try { _ocrEngine = Windows.Media.Ocr.OcrEngine.TryCreateFromUserProfileLanguages(); } catch { _ocrEngine = null; }
            }
            if (_ocrEngine == null) return null;
            var stream = new Windows.Storage.Streams.InMemoryRandomAccessStream();
            var writer = new Windows.Storage.Streams.DataWriter(stream);
            writer.WriteBytes(image);
            await writer.StoreAsync();
            await writer.FlushAsync();
            writer.DetachStream();
            stream.Seek(0);
            var decoder = await Windows.Graphics.Imaging.BitmapDecoder.CreateAsync(stream);
            var bitmap = await decoder.GetSoftwareBitmapAsync();
            uint max = Windows.Media.Ocr.OcrEngine.MaxImageDimension;
            if (bitmap.PixelWidth > max || bitmap.PixelHeight > max)
                throw new InvalidOperationException("the page image is larger than text recognition accepts (" + max + " px)");
            var result = await _ocrEngine.RecognizeAsync(bitmap);
            var lines = new List<object>();
            foreach (var line in result.Lines)
            {
                var words = new List<object>();
                foreach (var w in line.Words)
                {
                    var r = w.BoundingRect;
                    words.Add(new object[] { w.Text, Math.Round(r.X, 1), Math.Round(r.Y, 1), Math.Round(r.Width, 1), Math.Round(r.Height, 1) });
                }
                lines.Add(words);
            }
            var outp = new Dictionary<string, object>
            {
                { "lang", _ocrEngine.RecognizerLanguage != null ? _ocrEngine.RecognizerLanguage.LanguageTag : "" },
                { "w", bitmap.PixelWidth }, { "h", bitmap.PixelHeight },
                { "angle", result.TextAngle.HasValue ? result.TextAngle.Value : 0.0 },
                { "lines", lines }
            };
            bitmap.Dispose();
            return Json.Text(outp);
        }

        private async void HandleOcrRequest(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs e, string rest)
        {
            Func<int, string, string, CoreWebView2WebResourceResponse> reply = (code, text, json) =>
                core.Environment.CreateWebResourceResponse(
                    json == null ? null : new MemoryStream(Encoding.UTF8.GetBytes(json)), code, text,
                    "Content-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store");
            CoreWebView2Deferral deferral = null;
            try
            {
                // <token>/<page>            GET: the saved result, or 404
                // <token>/<page>/recognize    POST a picture: its words (not saved -- the page may
                //                             try the page turned, and keeps the best)
                // <token>/<page>/save         POST the result the page chose: saved for next time
                string[] parts = rest.Split('/');
                string path;
                int page;
                string action = parts.Length == 3 ? parts[2] : "";
                if (parts.Length < 2 || parts.Length > 3 || !_pdfTokens.TryGetValue(parts[0], out path)
                    || !int.TryParse(parts[1], out page) || page < 1 || !File.Exists(path)
                    || (action != "" && action != "recognize" && action != "save"))
                {
                    e.Response = reply(404, "Not Found", null);
                    return;
                }
                bool post = string.Equals(e.Request.Method, "POST", StringComparison.OrdinalIgnoreCase);
                if (post != (action != "")) { e.Response = reply(405, "Method Not Allowed", null); return; }
                byte[] body = null;
                if (post)
                {
                    if (e.Request.Content == null) { e.Response = reply(400, "Bad Request", null); return; }
                    using (var ms = new MemoryStream()) { e.Request.Content.CopyTo(ms); body = ms.ToArray(); }
                }
                deferral = e.GetDeferral();
                if (action == "recognize")
                {
                    string json = await RecognizeAsync(body);
                    if (json == null) { e.Response = reply(503, "No OCR language", "{\"error\":\"no-language\"}"); return; }
                    e.Response = reply(200, "OK", json);
                    return;
                }
                string hash = await PdfContentHashAsync(path);
                string dir = Path.Combine(OcrCacheRoot(), hash);
                string file = Path.Combine(dir, "p" + page + ".json");
                if (action == "save")
                {
                    if (body.Length > 8 * 1024 * 1024) { e.Response = reply(413, "Too Large", null); return; }
                    Directory.CreateDirectory(dir);
                    File.WriteAllBytes(file, body);
                    e.Response = reply(200, "OK", "{}");
                    return;
                }
                if (File.Exists(file)) { e.Response = reply(200, "OK", File.ReadAllText(file, Encoding.UTF8)); return; }
                e.Response = reply(404, "Not Found", null);
            }
            catch (Exception ex)
            {
                LogFault("pdf ocr", ex);
                try
                {
                    e.Response = reply(500, "Error", "{\"error\":" + Json.Text(ex.Message) + "}");
                }
                catch { }
            }
            finally { if (deferral != null) deferral.Complete(); }
        }

        /// <summary>
        /// Menus that act on a document, switched off while a native tab is showing.
        ///
        /// SendMsg already refuses to pass editor commands (cmd:, fmt:, export_html) to
        /// the page behind the native surface, which stops the damage -- Toggle Sidebar
        /// was collapsing the sidebar of the document you were not looking at, and
        /// Ctrl+B bolded it. It does not stop the menus LOOKING alive.
        /// Edit and Help are page-routed end to end (undo, cut, find, marks, syntax help,
        /// About), so both go grey whole. View is mixed: zoom, fullscreen, auto-hide,
        /// scrubber and status bar are the host's and still mean something over a PDF, so
        /// only the items that speak to the page are disabled.
        /// </summary>
        private static readonly string[] NativeDeadViewItems = new[]
        {
            // The groups, not just their children: a parent that opens onto nothing but
            // greyed items is still telling you to go and look.
            "menuSidebarGroup", "mSidebarOutline", "mSidebarSearch", "mSidebarMarks",
            "mToggleFocus", "mToggleTypewriter",
            "menuFontAppearance", "mStepSize", "mStepLines", "mStepParagraphs", "mStepMargins",
            "mJustify"
        };

        /// <summary>Edit and Help go whole; View loses only its document-shaped half.</summary>
        private static IEnumerable<string> AllNativeDeadMenus
        {
            get
            {
                yield return "menuEdit";
                yield return "menuFormat";
                // Help stays: ShowHelpPanel shows its panels over a native tab. Only the
                // Debug HUD goes -- it overlays the editor page, which a native tab hides.
                yield return "mToggleDebug";
                foreach (string n in NativeDeadViewItems) yield return n;
            }
        }

        /// <summary>
        /// Tooltips as the XAML wrote them, so restoring gives back what was there.
        ///
        /// The first version of this set ToolTip = null on the way back, which does not
        /// restore a tooltip, it deletes one: mHoverGutter explains what the bookmark
        /// gutter does, and one round trip through a PDF tab threw that away for the rest
        /// of the session. Captured once, on the first disable, and put back verbatim.
        /// </summary>
        private readonly Dictionary<string, object> _menuTipsBeforeNative =
            new Dictionary<string, object>();

        /// <summary>
        /// Zoom means something for a page and nothing for a waveform.
        ///
        /// A PDF, an HTML page and a video all scale usefully -- text reflows, the picture
        /// gets bigger. A still image already has Fit and the media shell is a fixed
        /// control, so zooming them moves a number in the status bar and changes nothing
        /// the reader can see. Offering a control that does nothing is the same fault as
        /// the menus that stayed bright over a PDF.
        /// </summary>
        private static bool RoleAllowsZoom(NativeRole role)
        {
            return role != NativeRole.Image && role != NativeRole.Audio && role != NativeRole.Library;
        }

        private static readonly string[] ZoomMenuItems = new[]
        {
            "menuZoomGroup", "mZoomIn", "mZoomOut", "mZoomReset"
        };

        /// <summary>The role on screen, or None when the editor is showing.</summary>
        private NativeRole ActiveNativeRole
        {
            get
            {
                if (!_nativeSurfaceVisible) return NativeRole.None;
                var t = ActiveTab();
                if (t == null) return NativeRole.None;
                return t == null ? NativeRole.None : t.NativeRole;
            }
        }

        private void SetZoomMenusEnabled(bool enabled, NativeRole role)
        {
            string why = enabled ? null
                : NativeRoleLabel(role) + " is shown at its own size — there is nothing to zoom.";
            foreach (string n in ZoomMenuItems)
            {
                var mi = FindElement(n) as MenuItem;
                if (mi == null) continue;
                try
                {
                    if (!enabled && !_menuTipsBeforeNative.ContainsKey(n))
                        _menuTipsBeforeNative[n] = mi.ToolTip;
                    mi.IsEnabled = enabled;
                    mi.Opacity = enabled ? 1.0 : 0.4;
                    object original;
                    mi.ToolTip = enabled
                        ? (_menuTipsBeforeNative.TryGetValue(n, out original) ? original : null)
                        : why;
                }
                catch { }
            }
        }

        private void SetDocumentMenusEnabled(bool enabled, NativeRole role)
        {
            string why = enabled
                ? null
                : "Not available for " + NativeRoleLabel(role) + " — this tab is not a document.";
            // Dim explicitly as well as disabling.
            //
            // The top-level menus use a custom ControlTemplate with no disabled state,
            // so IsEnabled=false stopped them
            // opening and left them looking exactly as bright as File and Themes. Reported
            // as "they still show up very visibly even if they cannot be accessed".
            // Opacity is template-independent, which is the point.
            double dim = enabled ? 1.0 : 0.4;
            foreach (string n in AllNativeDeadMenus)
            {
                var mi = FindElement(n) as MenuItem;
                if (mi == null) continue;
                try
                {
                    if (!enabled && !_menuTipsBeforeNative.ContainsKey(n))
                        _menuTipsBeforeNative[n] = mi.ToolTip;
                    mi.IsEnabled = enabled;
                    mi.Opacity = dim;
                    object original;
                    mi.ToolTip = enabled
                        ? (_menuTipsBeforeNative.TryGetValue(n, out original) ? original : null)
                        : why;
                }
                catch { }
            }
        }

        private void NotePdfPageReady()
        {
            _pdfPageReady = true;
            var tcs = _pdfReadyTcs;
            if (tcs != null) tcs.TrySetResult(true);
            try
            {
                if (_pdfWebView == null || _pdfWebView.CoreWebView2 == null) return;
                var core = _pdfWebView.CoreWebView2;
                if (_themesList.Count > 0) core.PostWebMessageAsString("init_themes:" + ThemesJson());
                // Settings made before this page existed.
                core.PostWebMessageAsString("pdf_theme_colours:" + (_prefs.PdfThemeColours ? "1" : "0"));
                core.PostWebMessageAsString("pdf_ocr:" + (_prefs.PdfOcr ? "1" : "0"));
                if (_scrubberSuppressed) core.PostWebMessageAsString("cmd:scrubber_off");
                int theme = ThemeIndexOf(LoadHostPrefs().For(GetDocType(_currentFilePath)));
                if (theme >= 0) core.PostWebMessageAsString("set_theme:" + theme);
            }
            catch { }
        }

        private string EditorPageUrl()
        {
            if (!string.IsNullOrEmpty(_editorPageUrl)) return _editorPageUrl;
            string stamped = Path.Combine(_appDir, "TypoZen_Template.runtime.html");
            string name = File.Exists(stamped) ? "TypoZen_Template.runtime.html" : "TypoZen_Template.html";
            return "https://localapp/" + name;
        }

        private void MapPdfSurfaceHosts(CoreWebView2 core)
        {
            if (core == null) return;
            try
            {
                core.SetVirtualHostNameToFolderMapping(
                    "localapp", _appDir, CoreWebView2HostResourceAccessKind.Allow);
                string ext = ExtensionCatalog.ExtensionsDir(CacheDir());
                Directory.CreateDirectory(ext);
                core.SetVirtualHostNameToFolderMapping(
                    ExtensionCatalog.HostName, ext, CoreWebView2HostResourceAccessKind.Allow);
                MapNarratorHosts(core);
                Directory.CreateDirectory(Path.Combine(CacheDir(), "typozen_books"));
                core.SetVirtualHostNameToFolderMapping(
                    "localbooks", Path.Combine(CacheDir(), "typozen_books"),
                    CoreWebView2HostResourceAccessKind.Allow);
                string privBooks = EpubReader.BeginPrivateSession();
                if (!string.IsNullOrEmpty(privBooks))
                    core.SetVirtualHostNameToFolderMapping(
                        "localbooksp", privBooks, CoreWebView2HostResourceAccessKind.Allow);
                Directory.CreateDirectory(Path.Combine(CacheDir(), "typozen_load"));
                core.SetVirtualHostNameToFolderMapping(
                    "localload", Path.Combine(CacheDir(), "typozen_load"),
                    CoreWebView2HostResourceAccessKind.Allow);
                Directory.CreateDirectory(PrivateLoadDir());
                core.SetVirtualHostNameToFolderMapping(
                    "localloadp", PrivateLoadDir(), CoreWebView2HostResourceAccessKind.Allow);
            }
            catch (Exception ex) { LogFault("pdf surface hosts", ex); }
        }

        /// <summary>
        /// The PDF page, on the same environment as the editor. Waits until it has
        /// reported ready_pdf, which does not restore the session.
        /// </summary>
        private async Task<bool> EnsurePdfSurfaceAsync()
        {
            if (_pdfWebView != null && _pdfWebView.CoreWebView2 != null && _pdfPageReady)
                return true;
            if (_webViewPanel == null || _webView == null || _webView.CoreWebView2 == null)
                return false;
            int gen = _pdfGen;
            try
            {
                Program.PerfMark("pdf surface: create");
                if (_pdfWebView == null)
                {
                    _pdfWebView = new WebView2();
                    _pdfWebView.BackColor = _currentThemeBg;
                    try { _pdfWebView.DefaultBackgroundColor = _currentThemeBg; } catch { }
                    _pdfWebView.Dock = WinForms.DockStyle.Fill;
                    _pdfWebView.Visible = false;
                    _webViewPanel.Controls.Add(_pdfWebView);
                }
                var tcs = new TaskCompletionSource<bool>();
                _pdfReadyTcs = tcs;
                _pdfPageReady = false;

                Task<CoreWebView2Environment> envTask = _envTask;
                if (envTask == null)
                    envTask = CoreWebView2Environment.CreateAsync(null, CacheDir(), BuildWebView2Options());
                var env = await envTask;
                if (gen != _pdfGen || _pdfWebView == null) return false;
                await _pdfWebView.EnsureCoreWebView2Async(env);
                if (gen != _pdfGen || _pdfWebView == null || _pdfWebView.CoreWebView2 == null) return false;

                var core = _pdfWebView.CoreWebView2;
                core.Settings.AreDevToolsEnabled = Program.DebugLogEnabled;
                core.Settings.AreDefaultContextMenusEnabled = true;
                try { core.Settings.AreBrowserAcceleratorKeysEnabled = false; } catch { }
                await core.AddScriptToExecuteOnDocumentCreatedAsync("window.__tzPdfSurface=true;");
                if (gen != _pdfGen || _pdfWebView == null) return false;
                MapPdfSurfaceHosts(core);
                try { AttachEditorNavigationGuards(core); } catch { }
                core.WebMessageReceived += CoreWebView2_WebMessageReceived;
                try
                {
                    core.AddWebResourceRequestedFilter(PdfHost + "*", CoreWebView2WebResourceContext.All);
                    core.WebResourceRequested += (s, e) => ServePdfRequest(core, e);
                }
                catch (Exception ex) { LogFault("pdf surface host", ex); }
                try { _pdfWebView.ZoomFactorChanged += WebView_ZoomFactorChanged; } catch { }

                core.Navigate(EditorPageUrl());
                var done = await Task.WhenAny(tcs.Task, Task.Delay(25000));
                if (gen != _pdfGen) return false;
                if (done != tcs.Task || !tcs.Task.Result || !_pdfPageReady)
                {
                    DiscardPdfView();
                    return false;
                }
                Program.PerfMark("pdf surface: ready");
                return true;
            }
            catch (Exception ex)
            {
                LogFault("pdf surface", ex);
                if (gen == _pdfGen) DiscardPdfView();
                return false;
            }
        }

        private void PaintNativeChrome(NativeRole role)
        {
            // Reader-like chrome. HTML: Source + Preview unlock (edit paths); Reader = render.
            try
            {
                SelectSegment("btnModeSource", false);
                SelectSegment("btnModePreview", false);
                SelectSegment("btnModeReader", true);
                _editorMode = "reader";
                _viewMode = "reader";
            }
            catch { }
            try
            {
                bool html = (role == NativeRole.Page);
                Button segSource, segPreview;
                // HTML: Source = edit markup; Preview locked (not Markdown WYSIWYG);
                // Reader = this surface. PDF/image/media: all mode locked.
                if (_segments.TryGetValue("btnModeSource", out segSource))
                {
                    SetControlLocked(segSource, !html);
                    if (html) try { segSource.ToolTip = "Edit HTML markup"; } catch { }
                }
                if (_segments.TryGetValue("btnModePreview", out segPreview))
                {
                    SetControlLocked(segPreview, true);
                    if (html)
                        try { segPreview.ToolTip = "Not used for HTML — Markdown Preview is not an HTML page. Use Source to edit, Reader to view."; } catch { }
                }
                if (_btnColumnToggle != null) SetControlLocked(_btnColumnToggle, true);
                if (_btnScrollToggle != null) SetControlLocked(_btnScrollToggle, true);
                // The sidebar belongs to the editor, and the editor is behind this surface.
                // Greyed rather than merely inert: a button that looks live and does
                // nothing is the complaint, not the fix.
                SetDocumentMenusEnabled(false, role);
                SetZoomMenusEnabled(RoleAllowsZoom(role), role);
                var sideBtn = FindElement("btnToggleSidebar") as Button;
                if (sideBtn != null)
                {
                    try
                    {
                        if (!_menuTipsBeforeNative.ContainsKey("btnToggleSidebar"))
                            _menuTipsBeforeNative["btnToggleSidebar"] = sideBtn.ToolTip;
                        SetControlLocked(sideBtn, true);
                        SetToolbarActive(sideBtn, false);
                        sideBtn.ToolTip = "The outline, search and marks belong to a document. This tab is "
                            + (role == NativeRole.Library ? "the Library" : NativeRoleLabel(role)) + ".";
                    }
                    catch { }
                }
            }
            catch { }
            try
            {
                ClearStatusFigures();
                if (_lblChapter != null) _lblChapter.Text = NativeRoleLabel(role);
            }
            catch { }
        }

        /// <summary>
        /// Nothing where the last tab's counts were, until this one's arrive: a book or a PDF
        /// takes a moment, and showed the last document's name and counts meanwhile.
        /// </summary>
        private void ClearStatusFigures()
        {
            foreach (var t in new[] { _lblChapter, _lblProgress, _lblWordCount, _lblLineCount, _lblCharCount, _lblReadingTime })
                if (t != null) t.Text = "";
        }

        private async void EnsureNativeWebViewAsync()
        {
            if (_nativeWebView != null && _nativeWebView.CoreWebView2 != null) return;
            if (_webViewPanel == null || _webView == null) return;
            try
            {
                if (_nativeWebView == null)
                {
                    _nativeWebView = new WebView2();
                    _nativeWebView.BackColor = _currentThemeBg;
                    try { _nativeWebView.DefaultBackgroundColor = _currentThemeBg; } catch { }
                    _nativeWebView.Dock = WinForms.DockStyle.Fill;
                    _nativeWebView.Visible = false;
                    _webViewPanel.Controls.Add(_nativeWebView);
                }
                string userDataDir = CacheDir();
                Task<CoreWebView2Environment> envTask = _envTask;
                if (envTask == null)
                    envTask = CoreWebView2Environment.CreateAsync(null, userDataDir, BuildWebView2Options());
                var env = await envTask;
                await _nativeWebView.EnsureCoreWebView2Async(env);
                try { _nativeWebView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true; } catch { }
                try { _nativeWebView.CoreWebView2.Settings.AreBrowserAcceleratorKeysEnabled = true; } catch { }
                try { _nativeWebView.ZoomFactorChanged += WebView_ZoomFactorChanged; } catch { }
                try { AttachNativeNavigationGuards(_nativeWebView.CoreWebView2); } catch { }
                // .xaml / some markup is treated as a download, not a document — cancel the
                // shelf so we don't stack "Open file" bubbles over the wrong surface.
                try
                {
                    _nativeWebView.CoreWebView2.DownloadStarting += (s, e) =>
                    {
                        try { e.Cancel = true; } catch { }
                        try { e.Handled = true; } catch { }
                    };
                }
                catch { }
                // HTML "Reader" must be host read-only. Navigating TypoZen_Template.html (or any
                // contenteditable page) left the document editable while the Mode pill said Reader.
                try
                {
                    _nativeWebView.CoreWebView2.NavigationCompleted += (s, e) =>
                    {
                        try
                        {
                            if (!e.IsSuccess) return;
                            if (!_nativeSurfaceVisible) return;
                            var tab = ActiveTab();
                            if (tab == null) return;
                            if (tab == null || tab.NativeRole != NativeRole.Page) return;
                            EnforceNativeHtmlReadOnly();
                        }
                        catch { }
                    };
                }
                catch { }
                ApplyZoomToWebView();
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine("Native WebView init: " + ex.Message);
            }
        }

        /// <summary>
        /// Strip editing on a rendered HTML page so Reader means read-only. Source mode
        /// is how the user edits markup.
        /// </summary>
        private async void EnforceNativeHtmlReadOnly()
        {
            try
            {
                if (_nativeWebView == null || _nativeWebView.CoreWebView2 == null) return;
                const string js =
                    @"(function(){
                        try { document.designMode = 'off'; } catch (e0) {}
                        try {
                            var all = document.querySelectorAll('[contenteditable]');
                            for (var i = 0; i < all.length; i++) {
                                all[i].setAttribute('contenteditable', 'false');
                                all[i].contentEditable = 'false';
                            }
                        } catch (e1) {}
                        try {
                            document.addEventListener('beforeinput', function (ev) {
                                ev.preventDefault();
                            }, true);
                            document.addEventListener('keydown', function (ev) {
                                if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
                                var k = ev.key;
                                if (k === 'Backspace' || k === 'Delete' || k.length === 1)
                                    ev.preventDefault();
                            }, true);
                        } catch (e2) {}
                        return 'ok';
                    })()";
                await _nativeWebView.CoreWebView2.ExecuteScriptAsync(js);
            }
            catch { }
        }

        /// <summary>
        /// Serve the folder a file is in as https://host/ in a page, for what it refers to by name.
        /// `mapped` is the folder served now.
        /// </summary>
        private static void MapFolderOf(string filePath, WebView2 view, string host, ref string mapped)
        {
            try
            {
                if (view == null || view.CoreWebView2 == null || string.IsNullOrEmpty(filePath)) return;
                string dir = Path.GetDirectoryName(Path.GetFullPath(filePath));
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return;
                if (string.Equals(dir, mapped, StringComparison.OrdinalIgnoreCase)) return;
                try { view.CoreWebView2.ClearVirtualHostNameToFolderMapping(host); } catch { }
                view.CoreWebView2.SetVirtualHostNameToFolderMapping(host, dir, CoreWebView2HostResourceAccessKind.DenyCors);
                mapped = dir;
            }
            catch { }
        }

        private void NavigateNative(DocTab tab)
        {
            string path = tab.FilePath;
            NativeRole role = tab.NativeRole;
            // Fire-and-forget ensure + navigate (the tab does not wait for it).
            Dispatcher.BeginInvoke(new Action(async () =>
            {
                try
                {
                    EnsureNativeWebViewAsync();
                    // Wait briefly for CoreWebView2
                    for (int i = 0; i < 40; i++)
                    {
                        if (_nativeWebView != null && _nativeWebView.CoreWebView2 != null) break;
                        await Task.Delay(50);
                    }
                    if (_nativeWebView == null || _nativeWebView.CoreWebView2 == null)
                    {
                        ThemedPrompt.Show("Could not start the reader surface.",
                            "Open", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Warning);
                        return;
                    }
                    if (tab != ActiveTab()) return;     // the reader has gone to another
                    MapFolderOf(path, _nativeWebView, "localview", ref _mappedNativeFolder);
                    string name = Path.GetFileName(path);
                    // Virtual host is the file's directory; URL is just the file name.
                    string fileUrl = "https://localview/" + Uri.EscapeDataString(name);

                    string bg = string.Format("#{0:X2}{1:X2}{2:X2}",
                        _currentThemeBg.R, _currentThemeBg.G, _currentThemeBg.B);
                    string fg = "#E4E4E7";

                    // Chromium's own Ctrl+wheel zoom, on only where zooming does anything.
                    // Set per navigation because the WebView is built once and reused for
                    // every native tab, so the role is not known when it is created.
                    try
                    {
                        _nativeWebView.CoreWebView2.Settings.AreBrowserAcceleratorKeysEnabled =
                            RoleAllowsZoom(role);
                    }
                    catch { }

                    // PDF / HTML: navigate file URL (relative assets for HTML).
                    if (role == NativeRole.Pdf || role == NativeRole.Page)
                    {
                        _nativeWebView.CoreWebView2.Navigate(fileUrl);
                        // NavigationCompleted also enforces; call again after settle for
                        // pages that enable contenteditable late (e.g. TypoZen_Template.html).
                        if (role == NativeRole.Page)
                        {
                            await Task.Delay(200);
                            EnforceNativeHtmlReadOnly();
                            await Task.Delay(400);
                            EnforceNativeHtmlReadOnly();
                        }
                    }
                    else if (role == NativeRole.Image)
                    {
                        string html =
                            "<!DOCTYPE html><html><head><meta charset=\"utf-8\"/>" +
                            "<style>html,body{margin:0;height:100%;background:" + bg +
                            ";display:flex;align-items:center;justify-content:center;overflow:auto}" +
                            "img{max-width:100%;max-height:100%;object-fit:contain}</style></head><body>" +
                            "<img src=\"" + fileUrl + "\" alt=\"\"/></body></html>";
                        _nativeWebView.CoreWebView2.NavigateToString(html);
                    }
                    else if (role == NativeRole.Video)
                    {
                        _nativeWebView.CoreWebView2.NavigateToString(
                            BuildNativeMediaShellHtml(fileUrl, name, bg, fg, isVideo: true));
                    }
                    else if (role == NativeRole.Audio)
                    {
                        _nativeWebView.CoreWebView2.NavigateToString(
                            BuildNativeMediaShellHtml(fileUrl, name, bg, fg, isVideo: false));
                    }
                    if (_librarySurfaceVisible || tab != ActiveTab()) return;
                    ShowSurface(Surface.Native);
                    try { _nativeWebView.Focus(); } catch { }
                }
                catch (Exception ex)
                {
                    ThemedPrompt.Show("Could not display file: " + ex.Message,
                        "Open", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Warning);
                }
            }), DispatcherPriority.Normal);
        }

        /// <summary>
        /// Minimal media page with browser controls and a clear message when the
        /// OS/Edge cannot decode the file (common for phone HEVC / HVC1 video).
        /// </summary>
        private static string BuildNativeMediaShellHtml(
            string fileUrl, string displayName, string bg, string fg, bool isVideo)
        {
            string safeName = System.Net.WebUtility.HtmlEncode(displayName ?? "");
            string tag = isVideo ? "video" : "audio";
            string mediaStyle = isVideo
                ? "video{max-width:100%;max-height:min(100%,calc(100% - 4rem));background:#000}"
                : "audio{width:min(480px,90%)}";
            // Full element error is rare for HEVC: Edge often plays AAC audio and leaves a
            // black frame without firing 'error'. Detect videoWidth/Height === 0 after load.
            string hevcHint =
                " <span class=\"hint\">Many phone recordings use <em>HEVC (H.265 / HVC1)</em>. " +
                "Install <em>HEVC Video Extensions</em> from the Microsoft Store, " +
                "or open the file in VLC / the Photos app.</span>";
            return
                "<!DOCTYPE html><html><head><meta charset=\"utf-8\"/>" +
                "<style>" +
                "html,body{margin:0;height:100%;background:" + bg + ";color:" + fg + ";" +
                "display:flex;flex-direction:column;align-items:center;justify-content:center;" +
                "font-family:system-ui,Segoe UI,sans-serif;padding:16px;box-sizing:border-box}" +
                mediaStyle +
                ".wrap{display:flex;flex-direction:column;align-items:center;gap:12px;max-width:36rem;text-align:center}" +
                ".title{font-size:13px;opacity:.75;margin:0;word-break:break-all}" +
                // High-contrast panel: theme text colour alone washes out on light themes
                // when mixed with low-alpha fills (unreadable “Video picture not available”).
                "#err{display:none;margin:0;padding:14px 16px;border-radius:8px;max-width:100%;" +
                "background:#1e293b;color:#f8fafc;border:1px solid #334155;" +
                "font-size:13px;line-height:1.5;text-align:left;box-shadow:0 4px 16px rgba(0,0,0,.2)}" +
                "#err.show{display:block}" +
                "#err strong{display:block;margin-bottom:8px;font-size:15px;font-weight:600;color:#fff}" +
                "#err .hint{margin:10px 0 0;display:block;font-size:12px;line-height:1.45;color:#cbd5e1}" +
                "#err em{font-style:normal;font-weight:600;color:#93c5fd}" +
                "</style></head><body><div class=\"wrap\">" +
                "<p class=\"title\">" + safeName + "</p>" +
                "<" + tag + " id=\"m\" src=\"" + fileUrl + "\" controls controlslist=\"nodownload\"" +
                (isVideo ? " playsinline" : "") + "></" + tag + ">" +
                "<div id=\"err\" role=\"alert\"></div>" +
                "</div><script>" +
                "(function(){" +
                "var m=document.getElementById('m'),box=document.getElementById('err');" +
                "if(!m||!box)return;" +
                "var shown=false;" +
                "function show(title,detail){" +
                "if(shown)return;shown=true;" +
                "box.innerHTML='<strong>'+title+'</strong>'+detail;" +
                "box.className='show';" +
                "}" +
                "m.addEventListener('error',function(){" +
                "var code=(m.error&&m.error.code)||0;" +
                (isVideo
                    ? "show('Cannot play video'," +
                      "'TypoZen uses the same engine as Edge. '" +
                      "+(code===4||code===3" +
                      "?'The format or video codec is not available on this PC.'" +
                      ":'The file could not be loaded.')+" +
                      "'" + hevcHint.Replace("'", "\\'") + "');"
                    : "show('Cannot play audio'," +
                      "'This audio file is not supported by Edge on this PC (codec or corrupt file).');") +
                "});" +
                (isVideo
                    ? "function checkPicture(){" +
                      "if(shown)return;" +
                      // readyState HAVE_CURRENT_DATA+ and still no decoded frame size
                      "if(m.readyState<2)return;" +
                      "var dur=m.duration;" +
                      "if(!(dur>0)||!isFinite(dur))return;" +
                      "if((m.videoWidth|0)>0&&(m.videoHeight|0)>0)return;" +
                      "show('Video picture not available'," +
                      "'Sound may still play, but there is no video frame. '" +
                      "+'Usually the container demuxes while the video codec (often HEVC) is missing.'" +
                      "+'" + hevcHint.Replace("'", "\\'") + "');" +
                      "}" +
                      "m.addEventListener('loadeddata',checkPicture);" +
                      "m.addEventListener('canplay',checkPicture);" +
                      "m.addEventListener('playing',function(){setTimeout(checkPicture,150);});" +
                      "m.addEventListener('timeupdate',function onTu(){" +
                      "if(m.currentTime>0.05){m.removeEventListener('timeupdate',onTu);checkPicture();}" +
                      "});" +
                      "setTimeout(checkPicture,800);"
                    : "") +
                "})();" +
                "</script></body></html>";
        }

        private void SaveFile()
        {
            SaveActiveTab(false);
        }

        private void SaveFileAs()
        {
            SaveActiveTab(true);
        }

        /// <summary>
        /// Ctrl+S and Ctrl+Shift+S, from the page or the window: the same as the File menu,
        /// including what the menu has greyed. A shortcut that still ran Save on a book --
        /// which opens the export dialog -- would contradict the greyed item it stands for.
        /// </summary>
        private void SaveFromShortcut(bool asNew)
        {
            bool native, book;
            ActiveDocumentKind(out native, out book);
            if (native || (book && !ActiveIsPdf())) return;
            // A PDF with nothing changed has nothing for Save to do (its menu item is greyed).
            if (!asNew && ActiveIsPdf() && !ActivePdfEdited()) return;
            if (asNew) SaveFileAs(); else SaveFile();
        }

        /// <summary>What the active tab is, for the menus: a native file, a book, or neither.</summary>
        private void ActiveDocumentKind(out bool native, out bool book)
        {
            DocTab tab = ActiveTab();
            native = ActiveTabIsNativeSurface() || (tab != null && IsNativeTab(tab));
            // "book" here means read-only reading matter: an ePub or a PDF.
            book = !native && (IsEpubPath(_currentFilePath) || IsPdfPath(_currentFilePath)
                               || (tab != null && (IsBookTab(tab) || IsPdfTab(tab))));
        }

        /// <summary>
        /// Sync the editor into the active buffer, then write that buffer.
        /// Synchronous by design — see SaveTabNow for why the async round trip went.
        /// If the editor cannot be read, do not write (avoids saving a stale buffer).
        /// </summary>
        private void SaveActiveTab(bool saveAs)
        {
            EnsureAtLeastOneTab();
            if (!SyncActiveTabFromEditor())
            {
                NotifyEditorSyncFailedForSave();
                return;
            }
            var tab = ActiveTab();
            if (tab == null) return;
            if (SaveTabNow(tab, saveAs))
                AnnounceExplicitSave(tab);
        }

        /// <summary>
        /// File &gt; Save and Ctrl+S, after the write succeeded. Autosave calls SaveTabNow
        /// directly and does not come through here, so a pause in typing stays quiet.
        /// The status chip already says Saved whenever the document is clean, which is
        /// why saving an unchanged file used to look like nothing happened. The chip is
        /// left alone: it is the dirty flag, and Zen Mode hides that whole bar.
        /// </summary>
        private void AnnounceExplicitSave(DocTab tab)
        {
            if (tab == null) return;
            if (ActiveTab() == null || ActiveTab() != tab)
                return;
            // The bar is on screen and stays there. Zen Mode hides it a moment after the
            // menu closes, which is too soon to read, so that case uses the page instead.
            bool barStays = _prefs.StatusBar && !_chromeHidden && !_prefs.ChromeAutoHide;
            if (barStays || _nativeSurfaceVisible)
            {
                ShowStatusSaveNote();
                return;
            }
            string name = "";
            try
            {
                if (!string.IsNullOrEmpty(tab.FilePath))
                    name = Path.GetFileName(tab.FilePath);
            }
            catch { }
            SendMsg("save_noted:" + Uri.EscapeDataString(name ?? ""));
        }

        private void ShowStatusSaveNote() { ShowStatusNote("Saved just now", 2500); }

        private void ShowStatusNote(string text, int ms)
        {
            if (_lblSaveNote == null) return;
            _lblSaveNote.Text = text;
            _lblSaveNote.Visibility = Visibility.Visible;
            if (_saveNoteTimer == null)
            {
                _saveNoteTimer = new DispatcherTimer();
                _saveNoteTimer.Tick += (s, e) =>
                {
                    _saveNoteTimer.Stop();
                    if (_lblSaveNote != null) _lblSaveNote.Visibility = Visibility.Collapsed;
                };
            }
            _saveNoteTimer.Stop();
            _saveNoteTimer.Interval = TimeSpan.FromMilliseconds(ms);
            _saveNoteTimer.Start();
        }

        private void ExecuteExportHtml(string html)
        {
            using (var dlg = new WinForms.SaveFileDialog())
            {
                dlg.Filter = "HTML Document (*.html)|*.html|All Files|*.*";
                dlg.DefaultExt = "html";
                dlg.Title = "Export as HTML";
                if (_currentFilePath != null) dlg.FileName = Path.GetFileNameWithoutExtension(_currentFilePath) + ".html";
                else dlg.FileName = "Document.html";

                if (dlg.ShowDialog() == WinForms.DialogResult.OK)
                {
                    try
                    {
                        SafeFile.Write(dlg.FileName, html, Encoding.UTF8);
                        ThemedPrompt.Show("Exported successfully to " + dlg.FileName, "Export Complete", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Information);
                    }
                    catch (Exception ex)
                    {
                        ThemedPrompt.Show("Error exporting HTML: " + ex.Message, "Error", WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Error);
                    }
                }
            }
        }

        /// <summary>
        /// Print a PDF as itself. PDF.js prints by drawing each page as an image; Edge's viewer
        /// prints the PDF's own vector content, so the file is loaded into the native WebView,
        /// out of sight, and printed from there with the Windows print dialog. The PDF the
        /// reader is looking at is `_pdfWebView`, not this one.
        /// </summary>
        private async void PrintOriginalPdf(string path)
        {
            try
            {
                if (string.IsNullOrEmpty(path) || !File.Exists(path)) return;
                EnsureNativeWebViewAsync();
                for (int i = 0; i < 60 && (_nativeWebView == null || _nativeWebView.CoreWebView2 == null); i++)
                    await Task.Delay(50);
                if (_nativeWebView == null || _nativeWebView.CoreWebView2 == null) return;
                var core = _nativeWebView.CoreWebView2;
                MapFolderOf(path, _nativeWebView, "localview", ref _mappedNativeFolder);
                var done = new TaskCompletionSource<bool>();
                EventHandler<CoreWebView2NavigationCompletedEventArgs> onDone = (s, e) => done.TrySetResult(e.IsSuccess);
                core.NavigationCompleted += onDone;
                try
                {
                    core.Navigate("https://localview/" + Uri.EscapeDataString(Path.GetFileName(path)));
                    var first = await Task.WhenAny(done.Task, Task.Delay(10000));
                    if (first != done.Task || !done.Task.Result) return;
                }
                finally { core.NavigationCompleted -= onDone; }
                await Task.Delay(600);               // let the viewer lay the document out
                core.ShowPrintUI(CoreWebView2PrintDialogKind.System);
            }
            catch (Exception ex) { LogFault("print pdf", ex); }
        }

        /// <summary>File > Open in Default App: hand the file to whatever Windows opens it with.</summary>
        private void OpenInDefaultApp()
        {
            try
            {
                string p = _currentFilePath;
                if (string.IsNullOrEmpty(p) || !File.Exists(p)) return;
                Process.Start(new ProcessStartInfo(p) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                ThemedPrompt.Show("Windows could not open the file: " + ex.Message, "Open in Default App",
                    WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Warning);
            }
        }

        private void ExportPdf()
        {
            if (_librarySurfaceVisible)
                return;   // nothing to print: the Library is not a document
            if (ActiveTab() != null && IsPdfTab(ActiveTab()))
            {
                PrintOriginalPdf(_currentFilePath);
                return;
            }
            try
            {
                bool nativeActive = _nativeSurfaceVisible
                    && ActiveTab() != null
                    && IsNativeTab(ActiveTab());
                if (nativeActive
                    && _nativeWebView != null
                    && _nativeWebView.CoreWebView2 != null)
                {
                    _nativeWebView.CoreWebView2.ShowPrintUI(CoreWebView2PrintDialogKind.Browser);
                    return;
                }
            }
            catch { }

            if (_webView != null && _webView.CoreWebView2 != null)
            {
                // Refuse rather than print a fraction of the document.
                //
                // Chromium prints the DOM, and under virtualisation or page windowing the
                // DOM is a window onto the document rather than the document: measured at
                // 54 blocks of 3767 while scrolling a 205,842-character file. Printing it
                // produced a PDF of about one per cent, looking entirely plausible, with
                // nothing to say the rest was missing -- the same projection-for-document
                // mistake that saving and copying are both guarded against.
                //
                // Stopped rather than papered over. Mounting the whole document to print it
                // is exactly the work windowing exists to avoid, and on a 45,486-block
                // omnibus is not obviously survivable; a partial PDF, meanwhile, is an
                // artefact the reader keeps and may send to someone.
                //
                // Now the page builds a whole copy to print from (tzPreparePrint, 03-shell.js),
                // so a novel or a large Markdown file prints complete. The refusal stays only
                // where no copy can be made: an omnibus past the page's block limit, or a page
                // that did not answer -- never a silent partial PDF.
                string partial = EditorDomPartialForPrint();
                if (!string.IsNullOrEmpty(partial))
                {
                    string prep = null;
                    try
                    {
                        prep = ExecuteScriptBlocking(
                            "(function(){ try { return window.tzPreparePrint ? window.tzPreparePrint() : ''; }" +
                            " catch (e) { return ''; } })()", 15000);
                    }
                    catch { prep = null; }
                    prep = (prep ?? "").Trim();
                    if (!prep.StartsWith("ok:", StringComparison.Ordinal))
                    {
                        bool tooLarge = prep.StartsWith("too-large:", StringComparison.Ordinal);
                        ThemedPrompt.Show(
                            (tooLarge
                                ? "This document is too long to print from TypoZen (" +
                                  prep.Substring(10) + " blocks).\n\n"
                                : "TypoZen could not prepare the whole document for printing.\n\n") +
                            "TypoZen lays out long documents a piece at a time, so only " +
                            partial + " blocks are in the page right now. Printing would " +
                            "produce a PDF containing just that piece, with nothing to show " +
                            "the rest was missing.\n\n" +
                            "Save the file and print it from another application instead.",
                            "Cannot print the whole document",
                            WinForms.MessageBoxButtons.OK,
                            WinForms.MessageBoxIcon.Warning);
                        return;
                    }
                    // The copy's pictures are loading; print them, not their placeholders.
                    // Waited out on the dispatcher so the window keeps painting, 3 s at most.
                    var sw = Stopwatch.StartNew();
                    while (sw.ElapsedMilliseconds < 3000)
                    {
                        string left = ExecuteScriptBlocking("String(window.__tzPrintPending | 0)", 500);
                        if (left == null || left.Trim() == "0") break;
                        var pause = new DispatcherFrame();
                        var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(100) };
                        t.Tick += (s2, e2) => { t.Stop(); pause.Continue = false; };
                        t.Start();
                        Dispatcher.PushFrame(pause);
                    }
                }
                else
                {
                    // A copy left by an earlier print whose afterprint never came would print
                    // in place of this document; clear it.
                    try { _webView.CoreWebView2.ExecuteScriptAsync("window.tzEndPrintCopy && window.tzEndPrintCopy();"); } catch { }
                }
                // The page title is what the PDF is named and headed with; the template's
                // "TypoZen Editor" said nothing about the document. Use the file's own name.
                try
                {
                    string title = string.IsNullOrEmpty(_currentFilePath)
                        ? "Untitled" : Path.GetFileNameWithoutExtension(_currentFilePath);
                    _webView.CoreWebView2.ExecuteScriptAsync("document.title = " +
                        Json.Text(title) + ";");
                }
                catch { }
                _webView.CoreWebView2.ShowPrintUI(CoreWebView2PrintDialogKind.Browser);
            }
        }

        /// <summary>
        /// "" when the page holds the whole document and may be printed; otherwise
        /// "mounted of total", for the message. Fails open: an unanswered page prints, so a
        /// broken probe can never make Print silently stop working.
        /// </summary>
        private string EditorDomPartialForPrint()
        {
            try
            {
                string r = ExecuteScriptBlocking(
                    "(function(){ try {" +
                    // Source draws only the lines near the screen: always print from a copy.
                    "  if (typeof state !== 'undefined' && state.mode === 'source') return 'source';" +
                    "  if (typeof DocumentModel === 'undefined' || !DocumentModel.blocks) return '';" +
                    "  var ed = document.getElementById('editor');" +
                    "  if (!ed) return '';" +
                    "  var total = DocumentModel.blocks.length;" +
                    "  var mounted = ed.querySelectorAll('.block').length;" +
                    "  var windowed = (DocumentModel.virtEnabled === true)" +
                    "    || (typeof pageWindowingActive === 'function' && pageWindowingActive());" +
                    "  if (!windowed || mounted >= total) return '';" +
                    "  return mounted + ' of ' + total;" +
                    "} catch (e) { return ''; } })()",
                    900);
                return string.IsNullOrWhiteSpace(r) ? "" : r.Trim();
            }
            catch { return ""; }
        }

        private void ToggleFullscreen()
        {
            if (this.WindowState == WindowState.Maximized && this.WindowStyle == WindowStyle.None)
            {
                this.WindowStyle = WindowStyle.SingleBorderWindow;
                ApplyNotepadTitleChrome();
                this.WindowState = WindowState.Normal;
            }
            else
            {
                this.WindowStyle = WindowStyle.None;
                this.WindowState = WindowState.Maximized;
            }
        }

        /// <summary>
        /// The error box says autosave is off once; this keeps saying it. Called when the
        /// flag is set and on every status refresh.
        /// </summary>
        internal void RefreshSuspectIndicator()
        {
            try
            {
                var lbl = FindElement("lblAutosaveOff") as TextBlock;
                if (lbl != null)
                    lbl.Visibility = Program.DocumentStateSuspect ? Visibility.Visible : Visibility.Collapsed;
            }
            catch { }
        }

        private void UpdateStatusDisplay()
        {
            RefreshSuspectIndicator();
            if (_lblFilePath != null)
            {
                if (!string.IsNullOrEmpty(_currentFilePath))
                {
                    _lblFilePath.Text = Path.GetFileName(_currentFilePath);
                    var activeTab = ActiveTab();
                    string enc = (activeTab != null && !string.IsNullOrEmpty(activeTab.SourceEncoding))
                        ? activeTab.SourceEncoding : "UTF-8";
                    // Only a text document is rewritten on save. A book or a native tab
                    // carries a kind label here ("Epub", "PDF"), not a character encoding,
                    // and saving never converts it.
                    bool isTextDoc = activeTab == null || activeTab.Kind == DocKind.Engine;
                    bool converts = isTextDoc && !(enc.StartsWith("UTF-8", StringComparison.Ordinal) && enc.IndexOf("BOM") < 0);
                    string encLine = converts
                        ? "Encoding: " + enc + " (saving asks whether to convert it to UTF-8)"
                        : "Encoding: " + enc;
                    _lblFilePath.ToolTip = _currentFilePath + "\n" + encLine + "\n\nClick to show in File Explorer";
                    _lblFilePath.Cursor = Cursors.Hand;
                    ShowEncodingChip(converts ? enc : null);
                }
                else
                {
                    _lblFilePath.Text = "Untitled.md";
                    _lblFilePath.ToolTip = "Unsaved document";
                    _lblFilePath.Cursor = Cursors.Arrow;
                    ShowEncodingChip(null);
                }
            }

            if (_lblStatus != null)
            {
                // "Saved" only where it is true: a text document that has a file. An untitled
                // document has never been saved, and a book, PDF or picture is not written by
                // TypoZen unless it is edited (a PDF's ink) -- all three said "Saved". The
                // Library hides and gives back these two itself (LibraryHiddenChrome).
                var curTab = ActiveTab();
                bool hasSaveState = _isDirty || ActivePdfEdited()
                    || (!string.IsNullOrEmpty(_currentFilePath) && (curTab == null || !IsReadOnlyTab(curTab)));
                if (!_librarySurfaceVisible)
                {
                    var vis = hasSaveState ? Visibility.Visible : Visibility.Collapsed;
                    _lblStatus.Visibility = vis;
                    if (_statusIndicator != null) _statusIndicator.Visibility = vis;
                }
                if (_isDirty || ActivePdfEdited())
                {
                    _lblStatus.Text = "Unsaved *";
                    _lblStatus.Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#F59E0B"));
                    if (_statusIndicator != null) _statusIndicator.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#F59E0B"));
                }
                else
                {
                    _lblStatus.Text = "Saved";
                    _lblStatus.Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#10B981"));
                    if (_statusIndicator != null) _statusIndicator.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#10B981"));
                }
            }
        }

        /// <summary>
        /// A link's target as a full path, or null when it cannot be resolved.
        /// </summary>
        /// <remarks>
        /// Relative to the document that contains the link, which only the host knows.
        /// A trailing #section or ?query belongs to the link, not to the filename.
        /// </remarks>
        private string ResolveLinkPath(string rel)
        {
            if (rel == null) return null;
            rel = rel.Trim();
            int cut = rel.IndexOfAny(new[] { '#', '?' });
            if (cut >= 0) rel = rel.Substring(0, cut);
            rel = rel.Replace('/', Path.DirectorySeparatorChar).Trim();
            if (rel.Length == 0) return null;
            if (Path.IsPathRooted(rel)) return Path.GetFullPath(rel);

            string baseDir = string.IsNullOrEmpty(_currentFilePath)
                ? null : Path.GetDirectoryName(_currentFilePath);
            if (string.IsNullOrEmpty(baseDir))
            {
                NotifyLink("This document has not been saved yet, so a link relative to it has nowhere to start from.\n\nSave it first, then the link will resolve beside it.");
                return null;
            }
            return Path.GetFullPath(Path.Combine(baseDir, rel));
        }

        /// <summary>
        /// Why a link the reader clicked did not open.
        /// </summary>
        /// <remarks>
        /// A dialog rather than the status bar: that bar says Saved / Unsaved and nothing
        /// else, and borrowing it would both overwrite the dirty state and be gone before
        /// it was read. Following a link is a deliberate act -- Ctrl+click in Preview -- so
        /// silence is the wrong answer when it goes nowhere, which is the whole complaint
        /// this handling exists to fix.
        /// </remarks>
        private void NotifyLink(string message)
        {
            // Deferred out of the WebView2 message handler, never shown from inside it. A
            // modal pumps its own message loop, and this handler is what WebView2 is in the
            // middle of dispatching -- the same shape as the blocking script call that once
            // sat here and cost six seconds of dead time on every cold open.
            try
            {
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    try
                    {
                        ThemedPrompt.Show(this, message, "Link",
                            MessageBoxButton.OK, MessageBoxImage.Information);
                    }
                    catch { }
                }), DispatcherPriority.Background);
            }
            catch { }
        }

        private void LblFilePath_MouseLeftButtonUp(object sender, MouseButtonEventArgs e)
        {
            if (!string.IsNullOrEmpty(_currentFilePath)) Folders.Show(_currentFilePath);
        }

    }

    /// <summary>Theme model shared by the app and the basic theme editor.</summary>
    /// <summary>
    /// A file handed to WebView2 as a response body, closed as soon as it has been read to
    /// the end. WebView2 never disposes the stream it is given, so a plain FileStream kept the
    /// file open until the process exited: a PDF once opened in TypoZen -- tab closed or not --
    /// could not be replaced by anything that wants a file to itself, such as Microsoft Print
    /// to PDF saving over it ("Printing failed", Ed, 2026-09-26). Reading again after the end
    /// (a seek back) reopens the file.
    /// </summary>
    internal sealed class CloseAtEndFileStream : Stream
    {
        private readonly string _path;
        private readonly long _length;
        private FileStream _file;
        private long _position;

        public CloseAtEndFileStream(string path)
        {
            _path = path;
            _file = Open();
            _length = _file.Length;
        }

        private FileStream Open()
        {
            return new FileStream(_path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        }

        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return _length; } }
        public override long Position
        {
            get { return _position; }
            set { Seek(value, SeekOrigin.Begin); }
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            if (_position >= _length) { CloseFile(); return 0; }
            if (_file == null) { _file = Open(); _file.Position = _position; }
            int n = _file.Read(buffer, offset, count);
            _position += n;
            if (n == 0 || _position >= _length) CloseFile();
            return n;
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            long to = origin == SeekOrigin.Begin ? offset : origin == SeekOrigin.Current ? _position + offset : _length + offset;
            if (to < 0) to = 0;
            _position = to;
            if (_file != null) _file.Position = Math.Min(to, _length);
            return _position;
        }

        private void CloseFile()
        {
            var f = _file;
            _file = null;
            if (f != null) { try { f.Dispose(); } catch { } }
        }

        public override void Flush() { }
        public override void SetLength(long value) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
        protected override void Dispose(bool disposing) { CloseFile(); base.Dispose(disposing); }
    }

    /// <summary>
    /// Windows' own folder picker (the Explorer-style dialog), not WinForms'
    /// FolderBrowserDialog, whose tree cannot take a typed or pasted path and has no Quick
    /// access. IFileOpenDialog in pick-folders mode, through a minimal COM declaration.
    /// </summary>
    internal static class FolderPicker
    {
        [System.Runtime.InteropServices.ComImport, System.Runtime.InteropServices.Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
        private class FileOpenDialogCoClass { }

        [System.Runtime.InteropServices.ComImport, System.Runtime.InteropServices.Guid("42f85136-db7e-439c-85f1-e4075d135fc8"),
         System.Runtime.InteropServices.InterfaceType(System.Runtime.InteropServices.ComInterfaceType.InterfaceIsIUnknown)]
        private interface IFileDialog
        {
            [System.Runtime.InteropServices.PreserveSig] int Show(IntPtr parent);
            void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
            void SetFileTypeIndex(uint iFileType);
            void GetFileTypeIndex(out uint piFileType);
            void Advise(IntPtr pfde, out uint pdwCookie);
            void Unadvise(uint dwCookie);
            void SetOptions(uint fos);
            void GetOptions(out uint pfos);
            void SetDefaultFolder(IShellItem psi);
            void SetFolder(IShellItem psi);
            void GetFolder(out IShellItem ppsi);
            void GetCurrentSelection(out IShellItem ppsi);
            void SetFileName([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string pszName);
            void GetFileName([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] out string pszName);
            void SetTitle([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string pszTitle);
            void SetOkButtonLabel([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string pszText);
            void SetFileNameLabel([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string pszLabel);
            void GetResult(out IShellItem ppsi);
            void AddPlace(IShellItem psi, int fdap);
            void SetDefaultExtension([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string pszDefaultExtension);
            void Close(int hr);
            void SetClientGuid(ref Guid guid);
            void ClearClientData();
            void SetFilter(IntPtr pFilter);
        }

        [System.Runtime.InteropServices.ComImport, System.Runtime.InteropServices.Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"),
         System.Runtime.InteropServices.InterfaceType(System.Runtime.InteropServices.ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellItem
        {
            void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
            void GetParent(out IShellItem ppsi);
            void GetDisplayName(uint sigdnName, [System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] out string ppszName);
            void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
            void Compare(IShellItem psi, uint hint, out int piOrder);
        }

        [System.Runtime.InteropServices.DllImport("shell32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, PreserveSig = false)]
        private static extern void SHCreateItemFromParsingName(string pszPath, IntPtr pbc,
            [System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPStruct)] Guid riid,
            out IShellItem ppv);

        private const uint FOS_PICKFOLDERS = 0x20, FOS_FORCEFILESYSTEM = 0x40, FOS_PATHMUSTEXIST = 0x800;
        private const uint SIGDN_FILESYSPATH = 0x80058000;

        /// <summary>The folder chosen, or null if cancelled.</summary>
        public static string Pick(Window owner, string title, string startIn, string okLabel = "Save Here")
        {
            IFileDialog dlg = null;
            try
            {
                dlg = (IFileDialog)new FileOpenDialogCoClass();
                uint opts;
                dlg.GetOptions(out opts);
                dlg.SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
                if (!string.IsNullOrEmpty(title)) dlg.SetTitle(title);
                dlg.SetOkButtonLabel(string.IsNullOrEmpty(okLabel) ? "Save Here" : okLabel);
                if (!string.IsNullOrEmpty(startIn) && Directory.Exists(startIn))
                {
                    try
                    {
                        IShellItem folder;
                        SHCreateItemFromParsingName(startIn, IntPtr.Zero, typeof(IShellItem).GUID, out folder);
                        dlg.SetFolder(folder);
                    }
                    catch { }
                }
                IntPtr hwnd = owner != null ? new WindowInteropHelper(owner).Handle : IntPtr.Zero;
                if (dlg.Show(hwnd) != 0) return null;                 // cancelled (or failed)
                IShellItem result;
                dlg.GetResult(out result);
                string path;
                result.GetDisplayName(SIGDN_FILESYSPATH, out path);
                return path;
            }
            catch (Exception ex)
            {
                // Fall back to the old dialog rather than leave the reader with nothing.
                try { Program.LogFault("folder picker", ex); } catch { }
                using (var fb = new WinForms.FolderBrowserDialog { Description = title, SelectedPath = startIn ?? "" })
                    return fb.ShowDialog() == WinForms.DialogResult.OK ? fb.SelectedPath : null;
            }
            finally
            {
                if (dlg != null) try { System.Runtime.InteropServices.Marshal.ReleaseComObject(dlg); } catch { }
            }
        }
    }

    public class ThemeInfo
    {
        public string Name;
        public string FN;
        public int FS;
        public string Bg;
        public string Tx;
        public string Hi;
        /// <summary>
        /// The highlighter: the colour of marks and highlights. A second colour of the
        /// theme's own, because it has to stay apart from Hi, which is selection and search.
        /// Optional -- older theme files do not have it; the page falls back to amber.
        /// </summary>
        public string Hi2;
        /// <summary>
        /// True for themes the user saved via Customise Theme. Serialized so it survives
        /// a restart. Built-in themes have no such marker and are protected from deletion.
        /// </summary>
        public bool Custom;
    }
}
