using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace TypoZen
{
    /// <summary>
    /// The app's half of Read Aloud: what the page asks for, the sound of Windows' voices, the
    /// narrators' start, the toolbar button and the reading bar. What is read, and in what order, is
    /// the page's (09-speech.js). Which voice reads is in TypoZen_Voices.cs.
    /// </summary>
    public partial class TypoZenWindow
    {
        private void HookReadAloudMenu()
        {
            BindClick("btnReadAloud", (s, e) => ToggleReading());
            BindClick("mReadAloud", (s, e) => ToggleReading());
            BindClick("mConfigureSpeed", (s, e) => ShowVoiceSampler());
            // Speed's one home: built from the setting each time Read Aloud opens, so its tick and
            // its header always show the speed in use (the reading bar steps the same list).
            var readAloud = (MenuItem)FindElement("mReadAloudMenu");
            readAloud.SubmenuOpened += (s, e) => { if (e.OriginalSource == readAloud) RebuildSpeedMenu(); };
            RebuildSpeedMenu();
            BindClick("mStopAtChapter", (s, e) => SetStopAtChapter(!_stopAtChapter));
            foreach (var n in NarratorEngine.All)
            {
                var narrator = n;
                var menu = NarratorMenu(n);
                menu.SubmenuOpened += (s, e) => { if (e.OriginalSource == menu) RebuildNarratorMenu(narrator); };
            }
            BindClick("mNarrMonitor", (s, e) => SetNarrationMonitor(!NarrationMonitor.IsOpen));
            BindClick("mNarratorSettings", (s, e) => OpenNarratorManager(ChosenNarrator(), false));
            // Each step of a play -- synthesised, opened, ended, or why it failed -- in debug.log, so a
            // play that goes silent says where. Never the text itself.
            TypoZen_TTS.Log = line =>
            {
                try { Program.AppendBoundedLog(Path.Combine(CacheDir(), "debug.log"), string.Format("[{0:HH:mm:ss.fff}] {1}\n", DateTime.Now, line)); }
                catch (Exception fault) { Fault.Report(fault); }
            };
        }

        private void Later(Action what) { try { Dispatcher.BeginInvoke(what); } catch (Exception fault) { Fault.Report(fault); } }

        /// <summary>
        /// Whether a message is one of those below. The PDF reader's page is heard only on what is listed for
        /// it (PdfSurfaceMessageAllowed); its own copy of this list had missed the reading bar's buttons and
        /// the narrators, so on a PDF the first did nothing and the second never started.
        /// </summary>
        private static bool IsReadAloudMessage(string msg)
        {
            return StartsWithAny(msg, new[] { "host_tts_", "host_read_bar:", "host_word_", "host_kokoro_", "host_narr", "host_qwen_narrate" });
        }

        /// <summary>The page's messages about reading aloud. False for any other message.</summary>
        private bool HandleReadAloudMessage(string msg)
        {
            int colon = msg.IndexOf(':');
            string arg = colon < 0 ? "" : msg.Substring(colon + 1);
            switch (colon < 0 ? msg : msg.Substring(0, colon))
            {
                case "host_tts_play":
                    ShowReadAloudState(true);
                    // The page decides when the reading is over: a paragraph's end is only told to it, and the
                    // Library may be over it.
                    _ = TypoZen_TTS.PlayAsync(SettingsFile.Text(arg, "text"), _ttsVoiceId, _ttsSpeed,
                                              () => Later(() => SendToAllPages("tts_finished")), () => Later(OnlineVoiceFailed));
                    return true;
                case "host_tts_pause": TypoZen_TTS.Pause(); return true;
                case "host_tts_resume": TypoZen_TTS.Resume(); return true;
                case "host_tts_halt": TypoZen_TTS.Stop(); return true;          // the sound; the reading goes on
                case "host_tts_start": ShowReadAloudTransport("playing"); return true;
                case "host_tts_transport": ShowReadAloudTransport(arg); return true;
                case "host_tts_stop":
                    if (arg == "restart") { _narrateRequest++; TypoZen_TTS.Stop(); }    // to start again at once: the bar stays
                    else ReadingEnded();
                    return true;
                case "host_read_bar": HandleReadBar(arg); return true;
                case "host_word_play": SayWord(SettingsFile.Text(arg, "text")); return true;
                case "host_kokoro_voice_restored": VoiceReported(arg); return true;
                case "host_kokoro_sample_playing": if (_samplePlaying != null) _samplePlaying(arg); return true;
                case "host_qwen_narrate":
                    // Make sure the narrator is up, then the page narrates what it asked for. The reading
                    // bar is up from now, through the narrator's load, not from the first sound.
                    ShowReadAloudTransport("playing");
                    StartQwenNarration();
                    return true;
                case "host_narration_phase":
                    // The page's side of the narrator's state: preparing, reading, or "" when done.
                    _narrationPhase = arg;
                    UpdateVoiceStatus();
                    return true;
                // A piece starting to play, for Read Aloud > Narration Monitor.
                case "host_narr_monitor":
                    NarrationMonitor.Piece(arg, (engine, id) => string.IsNullOrEmpty(id) ? "the narrator's voice"
                                                               : NarratorEngine.Named(engine).VoiceName(CacheDir(), id), CastSpeakerName);
                    return true;
                // What Narrator Manager asked the page for: Find characters, the dialogue for Gemini,
                // the chapter on screen, and Try it's pieces.
                case "host_narrator_cast": Tell(NarratorDialog.CastScanArrived, arg); return true;
                case "host_narrator_gemini_payload": Tell(NarratorDialog.GeminiPayloadArrived, arg); return true;
                case "host_narrator_chapter_info": Tell(NarratorDialog.ChapterInfoArrived, arg); return true;
                case "host_narrator_trial": Tell(NarratorDialog.TrialArrived, arg); return true;
                case "host_narrator_gemini_auto": ScriptChapter(arg); return true;
                default: return false;
            }
        }

        private static void Tell(Action<string> who, string what) { if (who != null) who(what); }

        /// <summary>Background chapter scripting, when AutoSmartCast is on.</summary>
        private void ScriptChapter(string payload)
        {
            if (SuppressDocumentTraces()) { SendMsg("cmd:narrator_script_done"); return; }
            string book = ReadingBook();
            GeminiDirector.ScriptChapterInBackground(CacheDir(), book, payload,
                merged => Later(() => { if (ReadingBook() == book && !SuppressDocumentTraces()) SendToAllPages("cmd:narrator_script_merge:" + merged); }),
                // Every way out, so the read bar does not keep saying "Scripting..." after a failure, a
                // missing key, or a chapter with nothing to script.
                () => Later(() => SendToAllPages("cmd:narrator_script_done")));
        }

        /// <summary>
        /// Look up's speaker with a narrator chosen: the word in the closest quick voice, not the
        /// narrator (seconds to start, for one word). Ed, 2026-09-26.
        /// </summary>
        private void SayWord(string word)
        {
            if (string.IsNullOrWhiteSpace(word)) return;
            bool kokoro;
            string voice = PickWordVoice(out kokoro);
            if (kokoro) SendMsg("cmd:speak_word_kokoro:" + voice + "|" + word);
            else _ = TypoZen_TTS.PlayAsync(word, voice, _ttsSpeed);
        }

        /// <summary>The reading is over: nothing sounds, nothing waiting starts, and the bar goes.</summary>
        private void ReadingEnded()
        {
            _narrateRequest++;                              // a narrate still waiting is cancelled
            ShowReadAloudTransport("idle");
            TypoZen_TTS.Stop();
            if (_readBook != _currentFilePath && ChosenNarrator() != null) SendNarratorSettings();     // the cast of the book on screen now
        }

        /// <summary>Start Reading, and Stop; over the Library there is only what is being read to stop.</summary>
        private void ToggleReading()
        {
            if (_nativeSurfaceVisible) EndReading();
            else SendMsg("cmd:read_aloud_doc");
        }

        /// <summary>Whatever is being read ends, whichever page is reading it.</summary>
        private void EndReading()
        {
            if (!_readBarLive) return;
            SendToAllPages("cmd:read_aloud_stop");
            ReadingEnded();
        }

        // The document being read. A reading goes on when another tab is shown, and its cast and its
        // chapters' scripts are its own document's, not those of the one on screen.
        private string _readBook;
        private string ReadingBook() { return _readBarLive ? _readBook : _currentFilePath; }

        private CoreWebView2 _readCore;     // the page reading it, which the Library or a picture may cover
        /// <summary>To the page that is reading, else the one messages go to. SendMsg drops a command while the Library is up.</summary>
        private void SendToReader(string msg)
        {
            var core = _readBarLive ? _readCore : CoreOnScreen();
            try { if (core != null) core.PostWebMessageAsString(msg); } catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// The page that is reading is leaving the screen for another page: its reading ends there. It
        /// went on unseen, and the bar and Stop then spoke to the wrong page.
        /// </summary>
        private void EndReadingOn(WebView2 view)
        {
            if (!_readBarLive) return;
            try { if (view != null && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsString("cmd:read_aloud_stop"); }
            catch (Exception ex) { LogFault("end reading", ex); }
            ReadingEnded();
        }

        // ---- The narrators' start ------------------------------------------------------------------

        private int _narrateRequest;
        private DateTime _narrStartT0 = DateTime.MinValue;
        private string _narrLastSay = "";

        /// <summary>
        /// Start the narrator if it is not up, then let the page get on with it: the page
        /// gathers the blocks, asks the sidecar for audio and plays it through the same
        /// queue everything else reads through. Asked for by the page (host_qwen_narrate)
        /// whenever Read Aloud, Read or Read from here is used with the Qwen voice chosen.
        /// </summary>
        private async void StartQwenNarration()
        {
            // Only the latest request narrates. Read Aloud, Stop and Read Aloud again while the
            // narrator loads used to start both readings once it was up; Stop (host_tts_stop)
            // and every newer request now cancel one still waiting.
            int request = ++_narrateRequest;
            try
            {
                var engine = ChosenNarrator() ?? QwenNarrator.Engine;
                bool up = await engine.EnsureRunning(CacheDir(), _appDir, m => NarratorStatus(m, true), CancellationToken.None);
                if (request != _narrateRequest) return;
                // Another voice chosen while this one loaded: the other narrator reads, or the page already does.
                if (ChosenNarrator() == null) return;
                if (ChosenNarrator() != engine) { StartQwenNarration(); return; }
                if (!up)
                {
                    // The bar stays, saying why, with Retry and Close: a failure that just
                    // vanished read as nothing having happened.
                    NarratorFailed();
                    string why = _narrLastSay ?? "";
                    Later(() => SendToAllPages("cmd:narrate_failed:" + why));
                    return;
                }
                SendNarratorSettings();
                SendToAllPages("cmd:narrate:" + engine.BaseUrl);         // the page that asked may be under the Library
            }
            catch (Exception ex) { LogFault("start narration", ex); }
        }

        /// <summary>
        /// Start the chosen narrator now, and with a book open have the page render the passage on
        /// screen, so Read Aloud there starts at once instead of after a model load and a first
        /// render. `chosen`: its voice was just picked, so it starts whatever is open, and the page
        /// says so. Otherwise -- a book opened, or a voice restored at launch -- only a book starts it,
        /// told in the status bar alone: a book opening should not pop up a message. The narrator
        /// still stops itself after 15 idle minutes.
        /// </summary>
        private async void WakeNarrator(bool chosen)
        {
            try
            {
                string book = _currentFilePath;
                var narrator = ChosenNarrator();
                if (narrator == null || (!chosen && !IsBookPath(book)) || !narrator.Installed(CacheDir(), _appDir)) return;
                bool up = await narrator.EnsureRunning(CacheDir(), _appDir, m => NarratorStatus(m, chosen), CancellationToken.None);
                if (!up) { if (ChosenNarrator() == narrator) NarratorFailed(); return; }
                if (!IsBookPath(book) || _currentFilePath != book || ChosenNarrator() != narrator) return;
                SendNarratorSettings();
                SendMsg("cmd:narrate_warm:" + narrator.BaseUrl);
            }
            catch (Exception ex) { LogFault("wake narrator", ex); }
        }

        /// <summary>
        /// The narrator's start-up, told to the status bar and, unless it is only warming up, the
        /// page. Called from the start-up's background thread, so posted to the UI thread: SendMsg
        /// touches the WebView, which throws off it -- and a try/catch swallowed that, so every
        /// message after the first, the clock and the failure included, silently never arrived
        /// (found 2026-09-24).
        /// </summary>
        private void NarratorStatus(string m, bool toPage)
        {
            Later(() =>
            {
                try
                {
                    if (toPage)
                    {
                        SendMsg("cmd:narrator_status:" + (m ?? ""));
                        // The same, as figures for the reading bar's caption: which narrator, how long
                        // so far, how long it usually takes. A failure's words are kept for its caption.
                        if (string.IsNullOrEmpty(m)) _narrStartT0 = DateTime.MinValue;
                        else if (m.StartsWith("Starting") || m.StartsWith("Restarting"))
                        {
                            if (_narrStartT0 == DateTime.MinValue) _narrStartT0 = DateTime.Now;
                            var narrator = ChosenNarrator() ?? QwenNarrator.Engine;
                            SendMsg("cmd:narrator_starting:{\"engine\":\"" + narrator.Name + "\",\"waited\":"
                                + (int)(DateTime.Now - _narrStartT0).TotalSeconds + ",\"usual\":" + narrator.UsualStartSeconds + "}");
                        }
                        else _narrLastSay = m;
                    }
                    // Only the narrator's start-up reports through here; the page reports the rest.
                    if (!string.IsNullOrEmpty(m)) _narrationPhase = "starting";
                    else if (_narrationPhase == "starting") _narrationPhase = "";
                    UpdateVoiceStatus();
                }
                catch (Exception ex) { LogFault("narrator status", ex); }
            });
        }

        /// <summary>
        /// The narrator did not start: the status bar says so, rather than "starting" left behind.
        /// Queued behind the start-up's own status updates, so it is the last word.
        /// </summary>
        private void NarratorFailed()
        {
            Later(() => { _narrationPhase = "failed"; UpdateVoiceStatus(); });
        }

        /// <summary>
        /// The narrator's voice and style, the reading speed and the open book's cast, to the
        /// page, which puts them on every request. Before each narration, and whenever Narrator
        /// settings or the speed are saved.
        /// </summary>
        private void SendNarratorSettings()
        {
            try
            {
                SendToAllPages("cmd:narrator_settings:" + (ChosenNarrator() ?? QwenNarrator.Engine)
                    .PageSettingsJson(CacheDir(), ReadingBook(), _ttsSpeed, SuppressDocumentTraces()));
                SendToAllPages("cmd:narr_monitor:" + (NarrationMonitor.IsOpen ? "on" : "off"));
                SendToAllPages("cmd:stop_at_chapter:" + (_stopAtChapter ? "on" : "off"));
            }
            catch (Exception ex) { LogFault("narrator settings", ex); }
        }

        /// <summary>
        /// Where the page fetches each narrator's audio from: the lasting cache, and what is rendered
        /// in Privacy Mode, inside the private load folder so it shares that folder's lifetime
        /// (deleted at exit, swept after a crash). For a page before it navigates, installed or not
        /// and Privacy Mode or not: a host added later never reaches the page.
        /// </summary>
        private void MapNarratorHosts(CoreWebView2 core)
        {
            foreach (var n in NarratorEngine.All)
            {
                if (string.IsNullOrEmpty(n.PrivateCacheDir))
                    n.PrivateCacheDir = Path.Combine(PrivateLoadDir(), n == QwenNarrator.Engine ? "narration" : "narration-breeze");
                Directory.CreateDirectory(n.CacheDir(CacheDir()));
                Directory.CreateDirectory(n.PrivateCacheDir);
                core.SetVirtualHostNameToFolderMapping(n.HostName, n.CacheDir(CacheDir()), CoreWebView2HostResourceAccessKind.Allow);
                core.SetVirtualHostNameToFolderMapping(n.PrivateHostName, n.PrivateCacheDir, CoreWebView2HostResourceAccessKind.Allow);
            }
        }

        // ---- Narration Monitor, and Help > Narration -------------------------------------------------

        /// <summary>
        /// Read Aloud > Narration Monitor on or off: the window, the menu tick, the page's reports,
        /// and the saved choice, so it is open again at the next launch.
        /// </summary>
        private void SetNarrationMonitor(bool on)
        {
            try
            {
                if (on)
                    NarrationMonitor.Open(this, () =>
                    {
                        // Closed with its own X: the same as unticking the menu.
                        SetMenuChecked("mNarrMonitor", false);
                        try { SendMsg("cmd:narr_monitor:off"); } catch (Exception fault) { Fault.Report(fault); }
                        SaveMonitorChoice(false);
                        PushReadBar();
                    },
                    // Each engine's narration.log, where NarratorEngine writes it.
                    engine => Path.Combine(NarratorEngine.Named(engine).RootDir(CacheDir()), "narration.log"));
                else NarrationMonitor.Close();
                SetMenuChecked("mNarrMonitor", on);
                SendMsg("cmd:narr_monitor:" + (on ? "on" : "off"));
                SaveMonitorChoice(on);
                PushReadBar();
            }
            catch (Exception ex) { LogFault("narration monitor", ex); }
        }

        private bool _monitorRestored;

        private void SaveMonitorChoice(bool on)
        {
            try
            {
                var s = QwenNarrator.LoadSettings(CacheDir());
                if (s.Monitor == on) return;
                s.Monitor = on;
                QwenNarrator.SaveSettings(CacheDir(), s);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// A character as the open book's cast names them, for the monitor: the name Find characters
        /// found ("the Baron"), without its line count; else the key, capitalised.
        /// </summary>
        private string CastSpeakerName(string key)
        {
            if (string.IsNullOrEmpty(key)) return "A character";
            try
            {
                string name;
                if (QwenNarrator.LoadCast(CacheDir(), ReadingBook()).Names.TryGetValue(key, out name) && !string.IsNullOrWhiteSpace(name))
                {
                    int cut = name.IndexOf("  (");
                    return (cut > 0 ? name.Substring(0, cut) : name).Trim();
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
            return System.Globalization.CultureInfo.CurrentCulture.TextInfo.ToTitleCase(key);
        }

        /// <summary>Help > Narration: the page's panel, showing what the installed narrators do.</summary>
        private void ShowNarrationHelp()
        {
            var have = Array.FindAll(NarratorEngine.All, n => n.Installed(CacheDir(), _appDir));
            ShowHelpPanel("cmd:help_narration:" + string.Join(",", Array.ConvertAll(have, n => n.Name.ToLowerInvariant())));
        }

        // ---- The toolbar button and the menu ---------------------------------------------------------

        /// <summary>Read Aloud's symbol: the A with sound waves, or MDL2's speaker (Volume).</summary>
        private string ReadAloudGlyph()
        {
            return IconFont() == "Segoe Fluent Icons" ? "" : "";
        }

        /// <summary>
        /// The toolbar's read-aloud button in its two states. Idle: an "A" with sound waves,
        /// the read-aloud convention (Edge, Windows) -- it was Play, which reads as "play
        /// media". Reading: a stop square on the highlight, showing what a press will do.
        /// The A-with-waves glyph is only in Segoe Fluent Icons (Windows 11); Segoe MDL2
        /// Assets (Windows 10) gets the speaker with waves instead.
        /// </summary>
        private bool _readAloudHold;

        /// <summary>
        /// "playing", "paused" or "idle". The speaker stays Stop for both live states;
        /// Pause swaps to Resume while held. Idle collapses the group back to the speaker.
        /// </summary>
        private void ShowReadAloudTransport(string mode)
        {
            if (mode == "paused") _readAloudHold = true;
            else _readAloudHold = false;
            ShowReadAloudState(mode == "playing" || mode == "paused");
            UpdateVoiceStatus();                                   // "reading" / "paused"
        }

        private void ShowReadAloudState(bool reading)
        {
            var item = FindElement("mReadAloud") as MenuItem;
            if (item != null) item.Header = reading ? "Stop _Reading" : "Start _Reading";
            var btn = this.FindName("btnReadAloud") as System.Windows.Controls.Button;
            if (btn == null) return;
            btn.FontFamily = new FontFamily(IconFont());
            SetToolbarActive(btn, reading);
            if (reading)
            {
                btn.Content = "";                                   // StopSolid
                btn.ToolTip = "Stop reading";
            }
            else
            {
                btn.Content = ReadAloudGlyph();
                btn.ToolTip = "Read aloud (the selection, or the page)";
                _readAloudHold = false;
            }
            if (reading && !_readBarLive) { _readBook = _currentFilePath; _readCore = CoreOnScreen(); }
            _readBarLive = reading;
            PushReadBar();
        }

        /// <summary>File > Read Aloud names the voice, and has nothing to start on the Library.</summary>
        private void RefreshReadAloudItems()
        {
            ((MenuItem)FindElement("mReadAloudMenu")).InputGestureText = ShortName(_voiceName);
            ((MenuItem)FindElement("mReadAloud")).IsEnabled = _readBarLive || !_librarySurfaceVisible;
        }

        /// <summary>
        /// File > Read Aloud, opened at the pointer: a copy of the menu built from the real one
        /// each time, so it cannot drift from it, and each item does what the real one does.
        /// </summary>
        private void ShowReadAloudMenuAtCursor()
        {
            ShowReadAloudMenu(null);
        }

        /// <summary>
        /// The same copy of File > Read Aloud, above an element instead of at the pointer: the
        /// voice name in the status bar opens it there, as the theme name opens the theme list
        /// (2026-12-03). Its close hands the keyboard back to the text.
        /// </summary>
        private void ShowReadAloudMenu(FrameworkElement anchor)
        {
            var src = FindElement("mReadAloudMenu") as MenuItem;
            if (src == null) return;
            foreach (var n in NarratorEngine.All) RebuildNarratorMenu(n);
            RebuildSpeedMenu();
            RefreshReadAloudItems();
            var cm = NewPointerMenu(anchor == null ? null : this);
            MirrorMenuItems(src, cm.Items);
            if (anchor == null) { OpenAtCursor(cm); return; }
            cm.PlacementTarget = anchor;
            cm.Placement = System.Windows.Controls.Primitives.PlacementMode.Top;
            cm.VerticalOffset = MenuShadowRoom - 4;   // 4 px above the voice name, as the theme list is
            cm.Closed += (s, e) =>
            {
                if (_voiceChipMenu == cm) _voiceChipMenu = null;
                _returnEditorFocusPending = true;
                Dispatcher.BeginInvoke(new Action(TryReturnEditorFocus), DispatcherPriority.ContextIdle);
            };
            _voiceChipMenu = cm;
            cm.IsOpen = true;
        }

        // ---- The reading bar ---------------------------------------------------------------------
        // While a reading is underway its controls float at the bottom of the page (09a-read-bar.js,
        // setReadBar) instead of growing the toolbar: Previous, Pause, Next, Stop, the voice --
        // whose button opens File > Read Aloud's own menu where it is -- Narration Monitor, the
        // speed, and Stop at end of chapter. The host owns the
        // state and sends it whenever any of it changes.
        private bool _readBarLive;

        private void PushReadBar()
        {
            try
            {
                string voice = _voiceWords;
                var state = new Dictionary<string, object>
                {
                    { "show", _readBarLive }, { "paused", _readAloudHold }, { "voice", voice },
                    { "speed", _ttsSpeed }, { "chapter", _stopAtChapter }
                };
                SendToAllPages("cmd:read_bar:" + Json.Text(state));
            }
            catch (Exception ex) { LogFault("read bar", ex); }
        }

        /// <summary>The bar's buttons that the host answers: menu, speed:N, chapter.</summary>
        private void HandleReadBar(string what)
        {
            if (what == "menu") { ShowReadAloudMenuAtCursor(); return; }
            if (what == "chapter") { SetStopAtChapter(!_stopAtChapter); return; }
            if (what.StartsWith("speed:", StringComparison.Ordinal))
            {
                double sp;
                if (!double.TryParse(what.Substring(6), System.Globalization.NumberStyles.Float,
                                     System.Globalization.CultureInfo.InvariantCulture, out sp)) return;
                SetReadingSpeed(sp);
            }
        }

        /// <summary>
        /// File &gt; Read Aloud &gt; Stop at end of chapter. Remembered with the voice and the speed.
        /// The page applies it to the reading underway and to the next one.
        /// </summary>
        private bool _stopAtChapter;

        private void SetStopAtChapter(bool on)
        {
            _stopAtChapter = on;
            SetMenuChecked("mStopAtChapter", on);
            ChangePrefs(p => p.StopAtChapter = on);
            SendToAllPages("cmd:stop_at_chapter:" + (on ? "on" : "off"));
            PushReadBar();
        }

        // ---- Speed -----------------------------------------------------------------------------------

        /// <summary>Read Aloud's speed: ×0.5 to ×2 in steps of 0.1.</summary>
        private static string SpeedLabel(double v)
        {
            return "\u00d7" + v.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        }

        /// <summary>
        /// The one place the reading speed is set, from the Speed submenu or the reading bar.
        /// The narrator changes the rate of what is playing now; Kokoro from the next piece it
        /// prepares (setReadBar). A Windows voice locks the pace of the prompt it has already
        /// started, so once the clicks settle that paragraph is spoken again at the new rate.
        /// </summary>
        private void SetReadingSpeed(double v)
        {
            _ttsSpeed = Math.Max(0.5, Math.Min(2.0, Math.Round(v, 1, MidpointRounding.AwayFromZero)));
            ChangePrefs(p => p.TtsSpeed = _ttsSpeed);
            if (ChosenNarrator() != null) SendNarratorSettings();
            RebuildSpeedMenu();
            PushReadBar();
            ArmWindowsSpeedRetarget();
        }

        private DispatcherTimer _speedRetargetTimer;

        /// <summary>
        /// Several presses of plus or minus are one change. The paragraph restarts once,
        /// at the rate the label settled on.
        /// </summary>
        private void ArmWindowsSpeedRetarget()
        {
            if (_speedRetargetTimer == null)
            {
                _speedRetargetTimer = new DispatcherTimer
                {
                    Interval = TimeSpan.FromMilliseconds(350)
                };
                _speedRetargetTimer.Tick += (s, e) =>
                {
                    _speedRetargetTimer.Stop();
                    try { TypoZen_TTS.RetargetSpeed(_ttsSpeed); }
                    catch (Exception ex) { LogFault("reading speed", ex); }
                };
            }
            _speedRetargetTimer.Stop();
            _speedRetargetTimer.Start();
        }

        /// <summary>File > Read Aloud > Speed: every step, the one in use ticked and named in the header.</summary>
        private void RebuildSpeedMenu()
        {
            var menu = FindElement("mSpeedMenu") as MenuItem;
            if (menu == null) return;
            try
            {
                double now = Math.Round(_ttsSpeed, 1, MidpointRounding.AwayFromZero);
                menu.Items.Clear();
                for (int i = 5; i <= 20; i++)
                {
                    double v = i / 10.0;
                    var mi = new MenuItem { Header = SpeedLabel(v), IsCheckable = true, IsChecked = Math.Abs(v - now) < 0.001 };
                    mi.Click += (s, e) => SetReadingSpeed(v);
                    menu.Items.Add(mi);
                }
                menu.Header = "_Speed: " + SpeedLabel(now);
            }
            catch (Exception ex) { LogFault("speed menu", ex); }
        }
    }
}
