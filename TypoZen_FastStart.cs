using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;

namespace TypoZen
{
    /// <summary>
    /// Fast Start: a fresh, empty TypoZen waits in memory, hidden, with its editor page loaded.
    /// Opening a file, or TypoZen itself, shows that copy instead of starting from nothing.
    ///
    /// A copy starts waiting when TypoZen closes, and when Windows starts (once the PC is quiet).
    /// It never needs the second: if that load was skipped or failed, TypoZen starts normally
    /// and leaves a copy waiting when it closes. Off, closing unloads TypoZen completely and
    /// nothing runs with Windows.
    ///
    /// It is always a NEW process, never the old window hidden: closing still asks about unsaved
    /// text, clears what Privacy Mode clears and exits, so no document and no built-up memory
    /// stays behind. And it reads the session only when it is shown, and writes NOTHING until
    /// then -- it has no tabs, so saving on its way out would save an empty session over the
    /// real one.
    ///
    /// The waiting copy is the one instance, like any other: it holds the mutex and the open
    /// pipe, so a launch hands over to it the way it does to an open window. Two named events
    /// say that it is only waiting: one for any copy, one for exactly this build (WaitingKey).
    /// A launch from another folder, or after the app's files changed, asks it to go and starts
    /// itself. If the copy is told to show itself and does not, it ends, and the launch goes on
    /// as a normal start.
    /// </summary>
    internal static class FastStart
    {
        private const string WaitArg = "--waiting";       // start hidden and wait
        private const string SignInArg = "--sign-in";     // ... when Windows starts, once it is quiet
        private const string UnloadArg = "--unload";      // ask a waiting copy to go, then exit
        /// <summary>Over the open pipe, in place of a path. An open window ignores it.</summary>
        internal const string UnloadLine = "#tz-unload";

        /// <summary>The same name is in the package manifest (tools/Build-Msix.ps1).</summary>
        private const string StoreTaskId = "TypoZenFastStart";

        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string ApprovedKey = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

        /// <summary>How long the waiting copy has to show itself, and a launch gives it.</summary>
        internal const int WakeTimeoutMs = 8000;

        internal static volatile bool SessionEnding;      // Windows (or an installer) is closing us

        private static EventWaitHandle _waitingAny, _waitingMine;

        internal static bool HasArg(string[] args, string name)
        {
            return args != null && Array.Exists(args, a => string.Equals(a, name, StringComparison.OrdinalIgnoreCase));
        }

        internal static bool IsUnload(string[] args) { return HasArg(args, UnloadArg); }
        internal static bool IsWait(string[] args) { return HasArg(args, WaitArg); }
        internal static bool IsSignIn(string[] args) { return HasArg(args, SignInArg); }
        internal static bool AtSignIn;                    // this process was started with Windows

        /// <summary>
        /// A test run uses a throwaway profile and expects TypoZen to be gone once it is closed,
        /// so it has no Fast Start unless it asks for it.
        /// </summary>
        internal static bool Available()
        {
            if (!Program.DebugLogEnabled && Program.ProfileDirOverride() == null) return true;
            return Environment.GetEnvironmentVariable("TYPOZEN_FAST_START") == "1";
        }

        /// <summary>The saved setting, for a copy that has no window yet. On unless switched off.</summary>
        internal static bool SavedSetting(string settingsPath)
        {
            try
            {
                return !File.Exists(settingsPath)
                    || !Regex.IsMatch(File.ReadAllText(settingsPath, Encoding.UTF8), "\"fastStart\"\\s*:\\s*false");
            }
            catch (Exception fault) { Fault.Report(fault); return true; }
        }

        // ---- Who is waiting ------------------------------------------------------------

        private static string _waitingKey;

        /// <summary>
        /// This build, run this way. Any other -- a second folder, files replaced since, a test
        /// run -- must not be answered by a copy that loaded something else.
        /// </summary>
        private static string WaitingKey()
        {
            if (_waitingKey != null) return _waitingKey;
            string dir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            string what = dir.ToLowerInvariant() + "|" + Program.AppVersion + "|" + Program.PageAssetStamp(dir)
                + "|" + FileTicks(Path.Combine(dir, "TypoZen.exe")) + "|" + FileTicks(Path.Combine(dir, "TypoZen.xaml"))
                + "|" + Program.DebugLogEnabled + "|" + (Program.ProfileDirOverride() ?? "").ToLowerInvariant();
            using (var sha = SHA256.Create())
                _waitingKey = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(what)), 0, 12).Replace("-", "");
            return _waitingKey;
        }

        private static long FileTicks(string path)
        {
            try { return File.GetLastWriteTimeUtc(path).Ticks; } catch (Exception fine) { Fault.Expected("the file may be gone or in use", fine); return 0; }
        }

        private static bool Exists(string eventName)
        {
            try
            {
                EventWaitHandle h;
                if (!EventWaitHandle.TryOpenExisting(eventName, out h)) return false;
                h.Dispose();
                return true;
            }
            catch (Exception fine) { Fault.Expected("the waiting copy may have gone", fine); return false; }
        }

        internal static bool AnyWaiting() { return Exists(Program.WaitingEventName); }
        internal static bool MineWaiting() { return Exists(Program.WaitingEventName + "_" + WaitingKey()); }

        /// <summary>From here until NoteAwake a launch knows this copy is only waiting.</summary>
        internal static void NoteWaiting()
        {
            try
            {
                _waitingAny = new EventWaitHandle(false, EventResetMode.ManualReset, Program.WaitingEventName);
                _waitingMine = new EventWaitHandle(false, EventResetMode.ManualReset, Program.WaitingEventName + "_" + WaitingKey());
            }
            catch (Exception ex) { Program.LogFault("fast start events", ex); }
        }

        /// <summary>This process is a copy nobody has asked for yet.</summary>
        internal static bool WaitingNow { get { return _waitingAny != null; } }

        internal static void NoteAwake()
        {
            if (_waitingMine != null) { _waitingMine.Dispose(); _waitingMine = null; }
            if (_waitingAny != null) { _waitingAny.Dispose(); _waitingAny = null; }
        }

        internal static bool SendLine(string line)
        {
            try
            {
                using (var client = new NamedPipeClientStream(".", Program.OpenPipeName, PipeDirection.Out))
                {
                    client.Connect(250);
                    using (var writer = new StreamWriter(client, new UTF8Encoding(false)) { AutoFlush = true })
                        writer.WriteLine(line);
                }
                return true;
            }
            catch (Exception fine) { Fault.Expected("the waiting copy may have gone", fine); return false; }
        }

        /// <summary>
        /// After handing over to a waiting copy: true once its window is up. False if it ended
        /// instead (Program's caller then starts normally), or never answered.
        /// </summary>
        internal static bool WaitUntilAwake(string mutexName)
        {
            var clock = Stopwatch.StartNew();
            while (AnyWaiting())
            {
                if (clock.ElapsedMilliseconds > WakeTimeoutMs + 2000) return false;
                Thread.Sleep(15);
            }
            // Awake still holds the mutex; ended does not.
            try
            {
                using (var m = new Mutex(false, mutexName))
                {
                    bool free;
                    try { free = m.WaitOne(0); }
                    catch (AbandonedMutexException) { free = true; }
                    if (free) m.ReleaseMutex();
                    return !free;
                }
            }
            catch (Exception fault) { Fault.Report(fault); return true; }
        }

        /// <summary>--unload: before an update or an uninstall. An open window is left alone.</summary>
        internal static void UnloadWaiting()
        {
            var clock = Stopwatch.StartNew();
            while (AnyWaiting() && clock.ElapsedMilliseconds < 10000)
            {
                SendLine(UnloadLine);
                Thread.Sleep(100);
            }
        }

        // ---- Starting a copy ------------------------------------------------------------

        /// <summary>
        /// Leave a fresh copy waiting. Called when everything is saved and this process is about
        /// to end; the new one waits for its mutex.
        /// </summary>
        internal static void StartWaitingCopy()
        {
            try
            {
                string dir = AppDomain.CurrentDomain.BaseDirectory;
                using (Process.Start(new ProcessStartInfo
                {
                    FileName = Path.Combine(dir, "TypoZen.exe"),
                    Arguments = WaitArg + (Program.DebugLogEnabled ? " --debug" : ""),
                    WorkingDirectory = dir,       // never the folder of the document last opened
                    UseShellExecute = false
                })) { }
            }
            catch (Exception ex) { Program.LogFault("fast start", ex); }
        }

        /// <summary>
        /// Started with Windows: hold back until nobody would notice. At least a minute, then a
        /// quiet spell. False: do not load -- TypoZen is already open, the setting is off,
        /// battery saver is on, memory is short, or the PC never went quiet. Until then this
        /// process has loaded nothing and holds no mutex, so opening a file starts TypoZen
        /// normally.
        /// </summary>
        internal static bool WaitForQuiet(string mutexName, string settingsPath)
        {
            int leastMs = TestMs("TYPOZEN_FAST_START_WAIT_MS", 60000);
            var clock = Stopwatch.StartNew();
            int quiet = 0;
            ulong idle0, busy0;
            CpuTimes(out idle0, out busy0);
            int step = Math.Min(5000, Math.Max(100, leastMs));
            while (true)
            {
                Thread.Sleep(step);
                Mutex open;
                if (Mutex.TryOpenExisting(mutexName, out open)) { open.Dispose(); return false; }
                ulong idle, all;
                CpuTimes(out idle, out all);
                double busy = all > busy0 ? 1.0 - (idle - idle0) / (double)(all - busy0) : 1.0;
                idle0 = idle; busy0 = all;
                quiet = busy < 0.25 ? quiet + 1 : 0;
                if (clock.ElapsedMilliseconds < leastMs) continue;
                if (quiet >= 2 || leastMs < 60000) break;
                if (clock.ElapsedMilliseconds > 15 * 60000) return false;
            }
            return SavedSetting(settingsPath) && !BatterySaverOn() && !MemoryShort();
        }

        internal static int TestMs(string name, int normal)
        {
            int ms;
            return Program.ProfileDirOverride() != null
                && int.TryParse(Environment.GetEnvironmentVariable(name), out ms) ? ms : normal;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PowerStatus { public byte AC, Battery, Percent, Saver; public int Life, FullLife; }

        [StructLayout(LayoutKind.Sequential)]
        private struct MemoryStatus
        {
            public uint Length, Load;
            public ulong TotalPhys, AvailPhys, TotalPage, AvailPage, TotalVirtual, AvailVirtual, AvailExtended;
        }

        [DllImport("kernel32.dll")] private static extern bool GetSystemPowerStatus(out PowerStatus s);
        [DllImport("kernel32.dll")] private static extern bool GlobalMemoryStatusEx(ref MemoryStatus s);
        [DllImport("kernel32.dll")] private static extern bool GetSystemTimes(out ulong idle, out ulong kernel, out ulong user);

        /// <summary>"all" counts idle time too, as Windows' kernel time does.</summary>
        private static void CpuTimes(out ulong idle, out ulong all)
        {
            ulong kernel, user;
            if (!GetSystemTimes(out idle, out kernel, out user)) { idle = 0; all = 0; return; }
            all = kernel + user;
        }

        private static bool BatterySaverOn()
        {
            PowerStatus s;
            return GetSystemPowerStatus(out s) && s.Saver == 1;
        }

        private static bool MemoryShort()
        {
            var m = new MemoryStatus { Length = (uint)Marshal.SizeOf(typeof(MemoryStatus)) };
            return GlobalMemoryStatusEx(ref m) && (m.Load >= 85 || m.AvailPhys < 1024UL * 1024 * 1024);
        }

        // ---- Starting with Windows ---------------------------------------------------------

        private static string RunName() { return Program.ProfileDirOverride() == null ? "TypoZen" : "TypoZen (test)"; }

        /// <summary>
        /// Bring the "runs when Windows starts" entry into line with the setting. The copy that
        /// ran last owns it, but a build being tried does not take it from an installed copy: Windows
        /// would then start the build. Not from a USB stick. The Store package's registry is private to it,
        /// so it asks Windows through its manifest instead (StoreTask).
        /// </summary>
        internal static void SyncSignInEntry(bool on)
        {
            if (!Available()) return;
            if (Program.PackageFamilyName != null)
            {
                try { StoreTask(on); } catch (Exception ex) { Program.LogFault("fast start task", ex); }
                return;
            }
            try
            {
                string exe = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "TypoZen.exe");
                using (var key = Registry.CurrentUser.CreateSubKey(RunKey))
                {
                    if (!on) { key.DeleteValue(RunName(), false); return; }
                    if (new DriveInfo(Path.GetPathRoot(exe)).DriveType != DriveType.Fixed) return;
                    if (!Installed(exe) && Installed(ExeOf(key.GetValue(RunName()) as string))) return;
                    string want = "\"" + exe + "\" " + WaitArg + " " + SignInArg;
                    if (!want.Equals(key.GetValue(RunName()) as string, StringComparison.Ordinal))
                        key.SetValue(RunName(), want, RegistryValueKind.String);
                }
            }
            catch (Exception ex) { Program.LogFault("fast start entry", ex); }
        }

        /// <summary>The program in a Run entry: what is between its first two quotes.</summary>
        private static string ExeOf(string entry)
        {
            string[] parts = (entry ?? "").Split('"');
            return parts.Length > 2 ? parts[1] : "";
        }

        /// <summary>Put there by the installer, which leaves its uninstaller beside it.</summary>
        private static bool Installed(string exe)
        {
            try { return exe.Length > 0 && File.Exists(exe) && File.Exists(Path.Combine(Path.GetDirectoryName(exe), "unins000.exe")); }
            catch (Exception fault) { Fault.Report(fault); return false; }
        }

        /// <summary>
        /// Switched off in Windows' own Startup apps list. Windows keeps that beside the entry
        /// and goes by it; TypoZen leaves it alone and only says so in Settings.
        /// </summary>
        internal static bool BlockedByWindows()
        {
            try
            {
                if (Program.PackageFamilyName != null) return StoreTask(null);
                using (var key = Registry.CurrentUser.OpenSubKey(ApprovedKey))
                {
                    var v = key == null ? null : key.GetValue(RunName()) as byte[];
                    return v != null && v.Length > 0 && (v[0] & 1) == 1;
                }
            }
            catch (Exception fault) { Fault.Report(fault); return false; }
        }

        /// <summary>
        /// The Store package's startup task, declared in its manifest (tools/Build-Msix.ps1).
        /// true or false switches it; null only asks. True back: Windows has it switched off,
        /// by the reader or by a policy, and TypoZen cannot turn it on.
        /// Apart from its callers, so nothing else loads these Windows types.
        /// </summary>
        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
        private static bool StoreTask(bool? on)
        {
            var work = Task.Run(async () =>
            {
                var task = await Windows.ApplicationModel.StartupTask.GetAsync(StoreTaskId);
                var state = task.State;
                if (on == true && state == Windows.ApplicationModel.StartupTaskState.Disabled)
                    state = await task.RequestEnableAsync();
                else if (on == false && state == Windows.ApplicationModel.StartupTaskState.Enabled)
                    task.Disable();
                return state == Windows.ApplicationModel.StartupTaskState.DisabledByUser
                    || state == Windows.ApplicationModel.StartupTaskState.DisabledByPolicy;
            });
            return work.Wait(3000) && work.Result;
        }

        /// <summary>
        /// The Store package's startup task passes no arguments, so ask Windows what started us.
        /// </summary>
        internal static bool StartedByWindows()
        {
            if (Program.PackageFamilyName == null) return false;
            try { return StartedByStoreTask(); }
            catch (Exception ex) { Program.LogFault("fast start activation", ex); return false; }
        }

        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
        private static bool StartedByStoreTask()
        {
            var why = Windows.ApplicationModel.AppInstance.GetActivatedEventArgs();
            return why != null && why.Kind == Windows.ApplicationModel.Activation.ActivationKind.StartupTask;
        }

        // ---- Giving memory back ---------------------------------------------------------------

        [DllImport("kernel32.dll")] private static extern bool K32EmptyWorkingSet(IntPtr process);

        internal static void TrimMemory()
        {
            try
            {
                GC.Collect();
                GC.WaitForPendingFinalizers();
                GC.Collect();
                using (var me = Process.GetCurrentProcess()) K32EmptyWorkingSet(me.Handle);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }
    }

    public partial class TypoZenWindow
    {
        private bool _fastStart = true;                   // the setting
        private volatile bool _waiting;                   // hidden, and nobody has asked for us yet
        private bool _pageReadyHeld;                      // the page is loaded; its "ready" is kept for Wake

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        /// <summary>
        /// Cloaked, a window is laid out and painted but never on screen, in the taskbar or in
        /// Alt+Tab. WebView2 needs a real, shown window to start in.
        /// </summary>
        private void SetCloaked(bool on)
        {
            try
            {
                const int DWMWA_CLOAK = 13;
                int v = on ? 1 : 0;
                DwmSetWindowAttribute(new System.Windows.Interop.WindowInteropHelper(this).Handle, DWMWA_CLOAK, ref v, 4);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>After the window is built, before it is shown.</summary>
        private void PrepareToWait()
        {
            ShowActivated = false;
            ShowInTaskbar = false;
            if (WindowState != WindowState.Normal) WindowState = WindowState.Normal;   // Wake puts it back
            // At sign-in, below everything the reader is doing. The browser processes inherit it.
            if (FastStart.AtSignIn)
                try { using (var me = Process.GetCurrentProcess()) me.PriorityClass = ProcessPriorityClass.BelowNormal; } catch (Exception fine) { Fault.Expected("the process may have ended", fine); }
        }

        /// <summary>A waiting copy that cannot load, or is told to go. It has nothing to save.</summary>
        private void LeaveWaiting()
        {
            try { if (_webView != null) { _webView.Dispose(); _webView = null; } } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
            try { if (_privateLoadDir != null && Directory.Exists(_privateLoadDir)) Directory.Delete(_privateLoadDir, true); } catch (Exception fine) { Fault.Expected("the file may be gone or in use", fine); }
            Program.EndProcess();
        }

        /// <summary>The page has loaded. Once it has painted, hide for good and give memory back.</summary>
        private void HoldPageReady()
        {
            _pageReadyHeld = true;
            Program.PerfMark("waiting: page ready");
            var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(700) };
            timer.Tick += async (s, e) =>
            {
                timer.Stop();
                if (!_waiting) return;
                try
                {
                    Hide();
                    _webView.Visible = false;            // a page on screen cannot be suspended
                    var core = _webView.CoreWebView2;
                    core.ProcessFailed += (s2, e2) => { if (_waiting) LeaveWaiting(); };
                    core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low;
                    bool asleep = await core.TrySuspendAsync();
                    if (!_waiting) { core.Resume(); return; }
                    NormalPriority();
                    FastStart.TrimMemory();
                    Program.PerfMark("waiting: settled, suspended=" + asleep);
                }
                catch (Exception ex) { LogFault("fast start: settling", ex); }
            };
            timer.Start();
        }

        private void NormalPriority()
        {
            try
            {
                using (var me = Process.GetCurrentProcess())
                {
                    if (me.PriorityClass == ProcessPriorityClass.Normal) return;
                    me.PriorityClass = ProcessPriorityClass.Normal;
                }
                // Not the renderers: Chromium sets theirs itself.
                foreach (var info in _webView.CoreWebView2.Environment.GetProcessInfos())
                    if (info.Kind != CoreWebView2ProcessKind.Renderer)
                        try { using (var p = Process.GetProcessById(info.ProcessId)) p.PriorityClass = ProcessPriorityClass.Normal; } catch (Exception fine) { Fault.Expected("the process may have ended", fine); }
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// Somebody opened TypoZen, or a file with it: become the window they would have got
        /// from a normal start. From here on nothing knows this copy was waiting.
        /// </summary>
        private void Wake(LaunchRequest req)
        {
            if (!_waiting) return;
            Program.PerfMark("wake: asked");
            Thread.Sleep(FastStart.TestMs("TYPOZEN_FAST_START_HANG_MS", 0));
            _waiting = false;
            FastStart.NoteAwake();
            StartLexiconLoad();
            if (req != null)
            {
                _initialFileToOpen = req.FilePath;
                if (req.HasOpenHints) { _pendingLaunch = req; _launchHintPasses = 0; }
            }
            NormalPriority();
            // Where the last window was -- read again, because a screen may have gone since.
            ShowInTaskbar = true;
            ShowActivated = true;
            RestoreWindowState();
            bool pageUp = _pageReadyHeld && _webView != null && _webView.CoreWebView2 != null;
            if (pageUp)
            {
                try { _webView.Visible = true; } catch (Exception fault) { Fault.Report(fault); }
                try { if (_webView.CoreWebView2.IsSuspended) _webView.CoreWebView2.Resume(); } catch (Exception fault) { Fault.Report(fault); }
                try { _webView.CoreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal; } catch (Exception fault) { Fault.Report(fault); }
            }
            Show();
            SetCloaked(false);
            BringToFrontForHandoff();
            Program.PerfMark("wake: window up");
            if (!pageUp) return;                          // still loading: its own "ready" goes on from here
            _pageReadyHeld = false;
            OnPageMessage(_webView.CoreWebView2, "ready", null);
            ReloadIfPageIsDead();
        }

        /// <summary>
        /// A page that slept and does not answer is loaded again, which is what a normal start
        /// would have done; its "ready" then restores the session.
        /// </summary>
        private async void ReloadIfPageIsDead()
        {
            try
            {
                var core = _webView.CoreWebView2;
                Task<string> answer = core.ExecuteScriptAsync("1");
                if (await Task.WhenAny(answer, Task.Delay(5000)) == answer && answer.Result == "1") return;
                LogFault("fast start: the page did not wake", null);
                core.Navigate(_editorPageUrl);
            }
            catch (Exception ex) { LogFault("fast start: page check", ex); }
        }

        /// <summary>Settings > Fast Start.</summary>
        private void SetFastStart(bool on)
        {
            _fastStart = on;
            ChangePrefs(p => p.FastStart = on);
            FastStart.SyncSignInEntry(on);
        }
    }
}
