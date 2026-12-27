using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace TypoZen
{
    /// <summary>
    /// One narration sidecar process: starting it, stopping it, and knowing whether it is there.
    /// The Qwen narrator (QwenNarrator) and the Breeze narrator (BreezeNarrator) are one of these
    /// each; both sidecars answer the same HTTP requests, so the page reads with either.
    ///
    /// Only one engine holds the graphics card at a time: the two models together do not fit a
    /// 12 GB card (Breeze about 10 GB, Qwen about 6), and Windows pages GPU memory to system RAM
    /// rather than failing, which turns a fast narrator into a crawling one. Starting one stops
    /// the other.
    /// </summary>
    internal sealed class NarratorEngine
    {
        public string Name;                 // "Qwen", "Breeze": in the log and the messages
        public int Port;
        public string Folder;               // under the extensions folder: "QwenTTS"
        public string ModelFile;            // a file its model has, in RootDir; null when Python alone says it is there
        public Func<string, string> ExtraArgs = c => ""; // cacheDir -> more command-line arguments
        /// <summary>The start clock's wording: what a normal start takes.</summary>
        public Func<int, string> StartingMessage;
        /// <summary>The longest a start may take before it is given up.</summary>
        public int StartLimitSeconds = 180;

        // The narrator as a reading voice, beside Kokoro's and Windows' own. Everything that differs
        // between the two is here, so nothing else has to ask which of them it is.
        /// <summary>Its id in the list of reading voices.</summary>
        public string VoiceId { get { return Name.ToLowerInvariant() + "_narrator"; } }
        /// <summary>The web hosts the page fetches its audio from; the second in Privacy Mode.</summary>
        public string HostName;
        public string PrivateHostName { get { return HostName + "p"; } }
        /// <summary>What a normal start takes, for the reading bar.</summary>
        public int UsualStartSeconds;
        public Func<string, List<KeyValuePair<string, string>>> SavedVoices;    // cacheDir -> (id, name)
        public Func<string, string> CurrentVoice;                               // cacheDir -> id
        public Action<string, string> SetVoice;                                 // cacheDir, id
        public Func<string, string, string> VoiceDescription;                   // cacheDir, id
        public Func<string, string, double, bool, string> PageSettingsJson;     // cacheDir, book, speed, private

        public static NarratorEngine[] All { get { return new[] { QwenNarrator.Engine, BreezeNarrator.Engine }; } }

        /// <summary>The narrator of that name, as the page or a log says it ("breeze"); Qwen for any other.</summary>
        public static NarratorEngine Named(string name)
        {
            return Array.Find(All, n => string.Equals(n.Name, name, StringComparison.OrdinalIgnoreCase)) ?? QwenNarrator.Engine;
        }

        public string RootDir(string cacheDir) { return Path.Combine(ExtensionCatalog.ExtensionsDir(cacheDir), Folder); }
        /// <summary>Where the rendered audio and the group manifests live.</summary>
        public string CacheDir(string cacheDir) { return Path.Combine(RootDir(cacheDir), "narration"); }
        private string PythonPath(string cacheDir) { return Path.Combine(RootDir(cacheDir), "venv", "Scripts", "python.exe"); }
        private string ScriptPath(string appDir) { return Path.Combine(appDir, "tools", Name.ToLowerInvariant() + "-narrator", "sidecar.py"); }

        /// <summary>
        /// The environment in the data folder is there and finished: an install still under way,
        /// or stopped part-way, leaves install.part behind (NarratorInstaller) and does not count.
        /// </summary>
        public bool EnvironmentReady(string cacheDir)
        {
            string root = RootDir(cacheDir);
            return File.Exists(PythonPath(cacheDir)) && !File.Exists(Path.Combine(root, "install.part"))
                && (ModelFile == null || File.Exists(Path.Combine(root, ModelFile)));
        }

        public string VoicesDir(string cacheDir) { return Path.Combine(RootDir(cacheDir), "voices"); }

        /// <summary>A voice's name as the reader knows it; the voice in use when no id is given.</summary>
        public string VoiceName(string cacheDir, string id = null)
        {
            if (string.IsNullOrEmpty(id)) id = CurrentVoice(cacheDir);
            foreach (var v in SavedVoices(cacheDir)) if (v.Key == id) return v.Value;
            return id;
        }

        /// <summary>This session's folder for audio rendered in Privacy Mode (set at start-up).</summary>
        public string PrivateCacheDir;
        /// <summary>Privacy Mode: no narration.log, from the host or the sidecar.</summary>
        public static bool PrivateMode;

        private Process _process;
        private readonly object _gate = new object();
        private string _logPath;

        public string BaseUrl { get { return "http://127.0.0.1:" + Port; } }

        /// <summary>
        /// The host's lines in narration.log, the file the sidecar and the page also write, so
        /// starting, running and stopping read as one timeline. Nothing in Privacy Mode.
        /// </summary>
        public void Log(string msg)
        {
            try
            {
                if (_logPath == null || PrivateMode) return;
                File.AppendAllText(_logPath, DateTime.Now.ToString("HH:mm:ss.fff") + "  host    " + msg + Environment.NewLine);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        public const long MaxCacheBytes = 1024L * 1024L * 1024L; // 1 GB cap

        /// <summary>
        /// Keep narration audio cache from growing without limit (max 1 GB per engine).
        /// Evicts the oldest .wav files first (LRU) until under 90% of the cap (~920 MB).
        /// </summary>
        public void PruneCache(string cacheDir, long maxBytes = MaxCacheBytes)
        {
            try
            {
                string dir = CacheDir(cacheDir);
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return;
                var di = new DirectoryInfo(dir);
                var files = di.GetFiles("*.wav");
                long total = 0;
                foreach (var f in files) total += f.Length;
                if (total <= maxBytes) return;
                Array.Sort(files, (a, b) => a.LastWriteTimeUtc.CompareTo(b.LastWriteTimeUtc));
                long target = (long)(maxBytes * 0.9);
                foreach (var f in files)
                {
                    if (total <= target) break;
                    try
                    {
                        long len = f.Length;
                        f.Delete();
                        total -= len;
                    }
                    catch (Exception fault) { Fault.Report(fault); }
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>Both halves present: the environment in the data folder and the script beside the exe.</summary>
        public bool Installed(string cacheDir, string appDir)
        {
            try { return EnvironmentReady(cacheDir) && File.Exists(ScriptPath(appDir)); }
            catch (Exception fault) { Fault.Report(fault); return false; }
        }

        public bool Running
        {
            get
            {
                lock (_gate)
                {
                    try { return _process != null && !_process.HasExited; }
                    catch (Exception fine) { Fault.Expected("the narrator may have gone", fine); return false; }
                }
            }
        }

        /// <summary>
        /// Tells a running narrator whether to write narration.log: off in Privacy Mode. One not
        /// running yet is started with --quiet instead. Quick and silent when nothing listens.
        /// </summary>
        public void SetLogging(bool on)
        {
            try { Call("POST", "/logging", "{\"on\":" + (on ? "true" : "false") + "}", 2000); }
            catch (Exception fine) { Fault.Expected("the narrator may have gone", fine); }
        }

        /// <summary>
        /// One request to the narrator, returning its JSON reply. A reply with an error status
        /// throws with the narrator's own error text rather than a bare "500".
        /// </summary>
        public string Call(string method, string path, string json, int timeoutMs)
        {
            var req = (HttpWebRequest)WebRequest.Create(BaseUrl + path);
            req.Method = method;
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            if (json != null)
            {
                byte[] body = Encoding.UTF8.GetBytes(json);
                req.ContentType = "application/json";
                req.ContentLength = body.Length;
                using (var s = req.GetRequestStream()) s.Write(body, 0, body.Length);
            }
            try
            {
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var r = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    return r.ReadToEnd();
            }
            catch (WebException ex)
            {
                if (ex.Response == null)
                {
                    if (_process == null || _process.HasExited)
                        throw new Exception("The " + Name + " narrator is not running.");
                    throw;
                }
                string text;
                using (var r = new StreamReader(ex.Response.GetResponseStream(), Encoding.UTF8)) text = r.ReadToEnd();
                object err;
                var d = Json.Read(text);
                throw new Exception(d != null && d.TryGetValue("error", out err) ? Convert.ToString(err) : text);
            }
        }

        /// <summary>True once the model answers, not merely once the process exists.</summary>
        public bool Ready()
        {
            object ready;
            var h = Health();
            return h != null && h.TryGetValue("ready", out ready) && ready is bool && (bool)ready;
        }

        /// <summary>The narrator's own report that its model failed to load; null when it has none.</summary>
        public string LoadError()
        {
            object error;
            var h = Health();
            return h != null && h.TryGetValue("error", out error) && error is string && ((string)error).Length > 0
                ? (string)error : null;
        }

        /// <summary>/health, parsed; null when the narrator does not answer.</summary>
        public Dictionary<string, object> Health()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(BaseUrl + "/health");
                req.Timeout = 2000;
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var reader = new StreamReader(resp.GetResponseStream()))
                    return Json.Read(reader.ReadToEnd());
            }
            catch (Exception fine) { Fault.Expected("the narrator may not be up yet", fine); return null; }
        }

        /// <summary>
        /// Start it if it is not already up, and wait for the weights. Reports progress so the
        /// reader is told what a thirty second wait is for rather than left guessing.
        /// </summary>
        public async Task<bool> EnsureRunning(string cacheDir, string appDir, Action<string> say, CancellationToken cancel)
        {
            // One start at a time. Choosing a voice, a book opening and Read Aloud each ask for
            // the narrator; while it is loading, a second request waits for the same start
            // rather than polling beside it (2026-10-17: stop and Read Aloud again mid-load).
            TaskCompletionSource<bool> mine = null;
            Task<bool> under;
            lock (_gate)
            {
                if (_start != null && !_start.IsCompleted) { under = _start; if (say != null) _sayToo.Add(say); }
                else { mine = new TaskCompletionSource<bool>(); _start = under = mine.Task; _sayToo.Clear(); }
            }
            if (mine == null)
            {
                Log("start already under way; this request waits for it");
                return await under.ConfigureAwait(false);
            }
            // Every request waiting on this start hears its progress, not just the first: a
            // Read Aloud joining a start that choosing the voice began has a bar to fill.
            Action<string> sayAll = m =>
            {
                if (say != null) say(m);
                List<Action<string>> also;
                lock (_gate) also = new List<Action<string>>(_sayToo);
                foreach (var a in also) { try { a(m); } catch (Exception fault) { Fault.Report(fault); } }
            };
            try
            {
                // Off the caller's thread: its health checks wait on the network, and that froze the window.
                bool ok = await Task.Run(() => StartOnce(cacheDir, appDir, sayAll, cancel)).ConfigureAwait(false);
                mine.TrySetResult(ok);
                return ok;
            }
            catch (Exception ex) { mine.TrySetResult(false); Log("start failed: " + ex.Message); return false; }
        }

        private Task<bool> _start;
        private readonly List<Action<string>> _sayToo = new List<Action<string>>();

        private async Task<bool> StartOnce(string cacheDir, string appDir, Action<string> say, CancellationToken cancel)
        {
            _ = Task.Run(() => PruneCache(cacheDir));
            _logPath = Path.Combine(RootDir(cacheDir), "narration.log");
            Log("---- narrate requested; script " + ScriptPath(appDir));
            if (!Installed(cacheDir, appDir))
            {
                Log("not installed: python " + File.Exists(PythonPath(cacheDir)) + ", script " + File.Exists(ScriptPath(appDir)));
                say("The narration extension is not installed.");
                return false;
            }
            // The other engine steps off the card first (see the class summary).
            foreach (var other in Others()) other.StopAny("the " + Name + " narrator is starting");
            if (Ready())
            {
                // A narrator left running by an earlier TypoZen -- one that crashed, so never
                // stopped it -- writes private audio into that session's folder, which this one
                // neither serves nor deletes. Replace it rather than use it.
                object had;
                var h = Health();
                string theirs = h != null && h.TryGetValue("private", out had) ? had as string ?? "" : "";
                if (string.Equals(theirs, PrivateCacheDir ?? "", StringComparison.OrdinalIgnoreCase))
                {
                    Log("narrator already up");
                    SetLogging(!PrivateMode);       // in case Privacy Mode changed while it ran
                    return true;
                }
                Log("narrator already up but belongs to another session; replacing it");
                say("Restarting the narrator...");
                PostStop();
                for (int i = 0; i < 20 && Health() != null; i++) await Task.Delay(250);
            }

            var started = DateTime.Now;
            lock (_gate)
            {
                if (_process == null || _process.HasExited)
                {
                    Directory.CreateDirectory(CacheDir(cacheDir));
                    var psi = new ProcessStartInfo
                    {
                        FileName = PythonPath(cacheDir),
                        Arguments = "\"" + ScriptPath(appDir) + "\""
                                  + " --cache \"" + CacheDir(cacheDir) + "\""
                                  + (string.IsNullOrEmpty(PrivateCacheDir) ? ""
                                     : " --private-cache \"" + PrivateCacheDir + "\"")
                                  + (PrivateMode ? " --quiet" : "")
                                  + " --port " + Port
                                  + ExtraArgs(cacheDir),
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        WorkingDirectory = Path.GetDirectoryName(ScriptPath(appDir))
                    };
                    _process = Process.Start(psi);
                    Log("started narrator process " + _process.Id);
                }
                else Log("narrator process " + _process.Id + " exists but is not ready yet");
            }

            say("Starting the narrator...");
            for (int waited = 0; waited < StartLimitSeconds && !cancel.IsCancellationRequested; waited++)
            {
                if (Ready())
                {
                    Log("narrator ready after " + (DateTime.Now - started).TotalSeconds.ToString("0.0") + "s");
                    say("");
                    return true;
                }
                // A failed model load leaves the process up but never ready. Waiting out the
                // limit showed "starting" all that time (2026-09-24). Say so now, and stop that
                // process so the next attempt starts a fresh one.
                string failed = LoadError();
                if (failed != null)
                {
                    Log("narrator could not load its model: " + failed + "; stopping it so the next attempt starts fresh");
                    Stop();
                    say("The narrator could not load its model. Press Read Aloud to try again. (" + failed + ")");
                    return false;
                }
                Process p;
                lock (_gate) { p = _process; }
                if (p == null) { Log("stopped while starting"); say(""); return false; }      // the other narrator was chosen
                try
                {
                    if (p.HasExited)
                    {
                        Log("narrator process EXITED with code " + p.ExitCode + " before it was ready");
                        say("The narrator stopped while starting.");
                        return false;
                    }
                }
                catch (Exception fault) { Fault.Report(fault); }
                // A clock, so a long load reads as progress rather than a hang.
                if (waited > 0 && waited % 2 == 0) say(StartingMessage(waited));
                await Task.Delay(1000, cancel).ConfigureAwait(false);
            }
            Log("narrator not ready after " + (DateTime.Now - started).TotalSeconds.ToString("0") + "s; giving up");
            say("The narrator did not start.");
            return false;
        }

        /// <summary>Every engine but this one. Named here rather than registered, so an engine whose
        /// class has not been touched yet this session is still found and stopped.</summary>
        private List<NarratorEngine> Others()
        {
            var all = new List<NarratorEngine> { QwenNarrator.Engine, BreezeNarrator.Engine };
            return all.FindAll(e => e != this);
        }

        /// <summary>Asks it to stop, then makes sure. Called when TypoZen closes.</summary>
        public void Stop()
        {
            Process p;
            lock (_gate) { p = _process; _process = null; }
            if (p == null) return;
            Log("stopping narrator process " + p.Id);
            PostStop();
            try { if (!p.WaitForExit(3000)) p.Kill(); }
            catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
        }

        /// <summary>
        /// Off the card, whoever started it: this session's process, or one answering on the port
        /// (left by a TypoZen that crashed). Quick when nothing is there.
        /// </summary>
        public void StopAny(string why)
        {
            bool ours = Running;
            if (!ours && Health() == null) return;
            Log("stopping: " + why);
            if (ours) Stop();
            else PostStop();
        }

        /// <summary>Ask whatever narrator answers on the port to shut itself down.</summary>
        public void PostStop()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(BaseUrl + "/stop");
                req.Method = "POST";
                req.Timeout = 2000;
                req.ContentLength = 2;
                using (var s = req.GetRequestStream()) { s.WriteByte((byte)'{'); s.WriteByte((byte)'}'); }
                using (req.GetResponse()) { }
            }
            catch (Exception fine) { Fault.Expected("the narrator may have gone", fine); }
        }
    }
}
