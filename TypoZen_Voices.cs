using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// Which voice reads. Every choice -- a menu, the picker, the Voice Sampler, Narrator Manager, a
    /// voice that is no longer there -- goes through ChooseVoice, and every sample through
    /// PlayVoiceSample. Reading itself is in TypoZen_ReadAloud.cs and, for the page, 09-speech.js.
    /// </summary>
    public partial class TypoZenWindow
    {
        private const string WindowsVoice = "windows_voice";
        private static readonly string[] VoiceMenus = { "mKokoroMenu", "mWindowsVoices", "mOnlineVoices" };

        /// <summary>Who reads: a Kokoro voice's id, a narrator's VoiceId, or WindowsVoice.</summary>
        private string _readingVoice = "";
        /// <summary>The Windows or online voice last chosen; it reads when _readingVoice is WindowsVoice.</summary>
        private string _ttsVoiceId = "";
        private double _ttsSpeed = 1.0;
        private bool _enableOnlineVoices;
        private readonly Dictionary<string, string> _voiceNames = new Dictionary<string, string>();

        /// <summary>Online voices can be listed and spoken: offered at all (EdgeSpeechClient.Offered),
        /// switched on in Extensions, and Privacy Mode off. Every switch reads this one rule.</summary>
        private bool OnlineVoicesUsable { get { return EdgeSpeechClient.Offered && _enableOnlineVoices && !_prefs.PrivacyMode; } }

        /// <summary>
        /// The narrator the chosen reading voice belongs to -- Qwen or Breeze -- or null for a
        /// Kokoro or Windows voice. Both answer the same requests; this decides which is asked.
        /// </summary>
        private NarratorEngine ChosenNarrator()
        {
            return Array.Find(NarratorEngine.All, n => n.VoiceId == _readingVoice);
        }

        /// <summary>Whether this is one of Kokoro's voices rather than a Windows one.</summary>
        private static bool IsKokoroVoiceId(string id)
        {
            if (string.IsNullOrEmpty(id)) return false;
            foreach (string row in ExtensionCatalog.Voices)
                if (ExtensionCatalog.VoiceId(row) == id) return true;
            return false;
        }

        /// <summary>The chosen voice in the Kokoro, Windows and online menus; null when a narrator reads.</summary>
        private string ChosenMenuVoice
        {
            get { return ChosenNarrator() != null ? null : IsKokoroVoiceId(_readingVoice) ? _readingVoice : _ttsVoiceId; }
        }

        /// <summary>
        /// The one way a reading voice is chosen: it is saved, ticked and named, and the page is told,
        /// which goes on in the new voice from the start of the paragraph it is reading.
        /// `narrator`: whose voice it is, when it is a narrator's; that narrator then starts in the
        /// background, so its model load is paid while the reader finds their place.
        /// `sample`: say a few words in it, unless a reading is on, which says more than a sample would.
        /// </summary>
        private void ChooseVoice(string id, string name, NarratorEngine narrator = null, bool sample = false)
        {
            try
            {
                if (narrator != null)
                {
                    VoiceList.Used(CacheDir(), id);
                    narrator.SetVoice(CacheDir(), id);
                }
                else if (!IsKokoroVoiceId(id)) SaveWindowsVoice(id);
            }
            catch (Exception ex) { LogFault("choose voice", ex); }
            _readingVoice = narrator != null ? narrator.VoiceId : IsKokoroVoiceId(id) ? id : WindowsVoice;
            ShowChosenVoice();
            SendToReader("cmd:kokoro_voice:" + _readingVoice + ":" + name);
            if (narrator != null)
            {
                SendNarratorSettings();
                WakeNarrator(true);
            }
            else if (sample && !_readBarLive) PlayVoiceSample(id, "Hi, I am " + name);
        }

        private void SaveWindowsVoice(string id)
        {
            if (id == _ttsVoiceId) return;
            _ttsVoiceId = id ?? "";
            ChangePrefs(p => p.TtsVoiceId = _ttsVoiceId);
        }

        /// <summary>The page's own report of its voice: at launch, and whenever it changed.</summary>
        private void VoiceReported(string id)
        {
            var was = ChosenNarrator();
            _readingVoice = id;
            ShowChosenVoice();
            // A narrator voice restored at launch: warm up if a book is open.
            if (ChosenNarrator() != null && ChosenNarrator() != was) WakeNarrator(false);
            // A Kokoro voice runs on the graphics card too: a narrator there, running or
            // still loading, steps off it, as the narrators do for each other. Both at once
            // overfill a 12 GB card, and Windows then stalls -- keyboard included -- until
            // TypoZen closes (2026-10-17). Off the UI thread: a stop waits up to 3 s.
            if (!IsKokoroVoiceId(id)) return;
            _narrateRequest++;
            Task.Run(() =>
            {
                foreach (var n in NarratorEngine.All) try { n.StopAny("a Kokoro voice was chosen"); } catch (Exception fault) { Fault.Report(fault); }
            });
        }

        /// <summary>The saved Windows voice, at launch. It may be gone: uninstalled, or an online one now off.</summary>
        private void RestoreWindowsVoice(string saved)
        {
            if (string.IsNullOrEmpty(saved)) return;
            _ttsVoiceId = saved;
            if (!TypoZen_TTS.GetVoices().Exists(v => v.Id == saved))
            {
                var instead = LocalVoiceLike(saved);
                SaveWindowsVoice(instead != null ? instead.Id : "");
            }
            ShowChosenVoice();
        }

        /// <summary>
        /// The voice on this computer to use when `id` cannot be: the same country and gender as an
        /// online one, else a natural voice, else a classic one. Null when Windows has none.
        /// </summary>
        private static VoiceInfo LocalVoiceLike(string id)
        {
            var local = TypoZen_TTS.GetVoices(false);
            var was = EdgeSpeechClient.GetVoices().Find(v => v.Id == id);
            Func<VoiceInfo, bool> country = v => was != null && string.Equals(v.Culture, was.Culture, StringComparison.OrdinalIgnoreCase);
            return local.Find(v => country(v) && string.Equals(v.Gender, was.Gender, StringComparison.OrdinalIgnoreCase))
                ?? local.Find(v => country(v))
                ?? local.Find(v => v.Kind == "local")
                ?? local.Find(v => v.Kind == "")
                ?? (local.Count > 0 ? local[0] : null);
        }

        private void SetOnlineVoicesEnabled(bool on)
        {
            _enableOnlineVoices = on;
            ChangePrefs(p => p.EnableOnlineVoices = on);
            OnlineVoicesChanged();
        }

        /// <summary>Online voices came or went (Extensions, Privacy Mode): the menus, and the voice if it was one.</summary>
        private void OnlineVoicesChanged()
        {
            TypoZen_TTS.EnableOnlineVoices = OnlineVoicesUsable;
            BuildVoiceMenus();
            if (OnlineVoicesUsable || !_ttsVoiceId.StartsWith("edge:")) return;
            var local = LocalVoiceLike(_ttsVoiceId);
            if (local == null) return;
            // A Kokoro or narrator voice reading goes on reading.
            if (_readingVoice == WindowsVoice) ChooseVoice(local.Id, local.Name);
            else { SaveWindowsVoice(local.Id); ShowChosenVoice(); }
        }

        /// <summary>An online voice could not be reached in the middle of a reading.</summary>
        private void WindowsVoiceFailed(string why)
        {
            SendToAllPages("cmd:read_aloud_stop");
            ThemedPrompt.Show("The voice could not read this: " + why + "\n\nChoose another one in File > Read Aloud.", "Read Aloud",
                WinForms.MessageBoxButtons.OK, WinForms.MessageBoxIcon.Warning);
        }

        private void OnlineVoiceFailed()
        {
            var local = LocalVoiceLike(_ttsVoiceId);
            var res = ThemedPrompt.Show(
                "Microsoft Online Voices could not be reached (connection failed or offline).\n\n" +
                "Would you like to carry on reading with \"" + (local != null ? local.Name : "Windows installed voice") + "\"?",
                "Read Aloud - Online Speech Unavailable",
                WinForms.MessageBoxButtons.YesNo,
                WinForms.MessageBoxIcon.Question);
            if (res == WinForms.DialogResult.Yes && local != null) ChooseVoice(local.Id, local.Name);
            else SendMsg("cmd:read_aloud_stop");
        }

        /// <summary>
        /// A voice saying a few words, at the reading speed: the menus and the Voice Sampler. Whatever
        /// sample is still sounding stops first, in either engine.
        /// </summary>
        private async void PlayVoiceSample(string id, string text)
        {
            try
            {
                text = text.Replace("\r", "").Replace("\n", " ");
                if (IsKokoroVoiceId(id))
                {
                    TypoZen_TTS.Stop();
                    SendMsg("cmd:kokoro_sample:" + _ttsSpeed.ToString(System.Globalization.CultureInfo.InvariantCulture) + ":" + id + ":" + text);
                    return;
                }
                // The reader's own pronunciations are the page's to apply.
                string said = await CoreOnScreen().ExecuteScriptAsync("silenceKokoro(), applyTTSOverrides(" + Json.Text(text) + ")");
                await TypoZen_TTS.PlayAsync(Json.Read<string>(said) ?? text, id, _ttsSpeed);
            }
            catch (Exception ex) { LogFault("voice sample", ex); }
        }

        // ---- The menus ---------------------------------------------------------------------------

        private MenuItem VoiceItem(string header, string id, string name, NarratorEngine narrator = null)
        {
            if (narrator == null) _voiceNames[id] = name;
            var item = new MenuItem { Header = header, IsCheckable = true, Tag = id };
            item.Click += (s, e) => ChooseVoice(id, name, narrator, true);
            return item;
        }

        /// <summary>
        /// Kokoro's, Windows' and the online voices, in their menus under File > Read Aloud. Kokoro's
        /// come from ExtensionCatalog.Voices, the list that also decides what the installer downloads.
        /// </summary>
        private void BuildVoiceMenus()
        {
            var kokoro = (MenuItem)FindElement("mKokoroMenu");
            var windows = (MenuItem)FindElement("mWindowsVoices");
            var online = (MenuItem)FindElement("mOnlineVoices");
            foreach (var menu in new[] { kokoro, windows, online }) menu.Items.Clear();

            string lastGroup = null;
            foreach (string row in ExtensionCatalog.Voices)
            {
                string group = ExtensionCatalog.VoiceGroup(row), name = ExtensionCatalog.VoiceName(row);
                if (lastGroup != null && group != lastGroup) kokoro.Items.Add(new Separator());
                lastGroup = group;
                kokoro.Items.Add(VoiceItem(name + " - " + group + " (" + ExtensionCatalog.VoiceGrade(row) + ")", ExtensionCatalog.VoiceId(row), name));
            }

            var local = TypoZen_TTS.GetVoices(false);
            bool grouped = local.Exists(v => !string.IsNullOrEmpty(v.Kind));
            foreach (string kind in new[] { "local", "" })
            {
                var inGroup = local.FindAll(v => (v.Kind ?? "") == kind);
                if (inGroup.Count == 0) continue;
                if (grouped)
                {
                    if (windows.Items.Count > 0) windows.Items.Add(new Separator());
                    windows.Items.Add(new MenuItem
                    {
                        Header = kind == "local" ? "Natural - on this computer" : "Classic - older voices on this computer",
                        IsEnabled = false, FontWeight = FontWeights.SemiBold
                    });
                }
                foreach (var v in inGroup) windows.Items.Add(VoiceItem(v.Name, v.Id, v.Name));
            }

            online.Visibility = OnlineVoicesUsable ? Visibility.Visible : Visibility.Collapsed;
            if (OnlineVoicesUsable)
            {
                var all = EdgeSpeechClient.GetVoices();
                foreach (string place in new[] { "United Kingdom:en-GB", "United States:en-US", "Australia & New Zealand:en-AU,en-NZ",
                                                 "Canada & Ireland:en-CA,en-IE", "India & South Africa:en-IN,en-ZA", "International:" })
                {
                    string[] part = place.Split(':');
                    var here = all.FindAll(v => part[1].Length == 0 || Array.IndexOf(part[1].Split(','), v.Culture) >= 0);
                    if (here.Count == 0) continue;
                    all.RemoveAll(here.Contains);
                    var sub = new MenuItem { Header = part[0] };
                    foreach (var v in here) sub.Items.Add(VoiceItem(v.Name, v.Id, v.Name));
                    online.Items.Add(sub);
                }
            }
            ShowChosenVoice();
        }

        /// <summary>
        /// Every voice item under the menu -- skipping headings and separators, and
        /// stepping into submenus if any.
        /// </summary>
        private static IEnumerable<MenuItem> VoiceMenuItems(MenuItem root)
        {
            foreach (var o in root.Items)
            {
                var item = o as MenuItem;
                if (item == null) continue;
                if (item.Tag != null) { yield return item; continue; }
                foreach (var child in item.Items)
                {
                    var sub = child as MenuItem;
                    if (sub != null && sub.Tag != null) yield return sub;
                }
            }
        }

        /// <summary>The voice in use ticked and named, everywhere it is: one voice speaks, so one is ticked.</summary>
        private void ShowChosenVoice()
        {
            string chosen = ChosenMenuVoice;
            foreach (string name in VoiceMenus)
                foreach (var item in VoiceMenuItems((MenuItem)FindElement(name)))
                {
                    item.IsChecked = (string)item.Tag == chosen;
                    var place = item.Parent as MenuItem;
                    if (name == "mOnlineVoices" && item == place.Items[0]) place.InputGestureText = "";
                    if (name == "mOnlineVoices" && item.IsChecked) place.InputGestureText = "in use";
                }
            foreach (var n in NarratorEngine.All) RebuildNarratorMenu(n);
            UpdateVoiceStatus();
        }

        private MenuItem NarratorMenu(NarratorEngine narrator) { return (MenuItem)FindElement("m" + narrator.Name + "Voice"); }

        /// <summary>
        /// Read Aloud > a narrator: its voices, with the one reading ticked and named in the header.
        /// Built from disk each time it opens, so a voice kept in Narrator Manager is there at once,
        /// and the label can never show a voice that is not the one in use.
        /// </summary>
        private void RebuildNarratorMenu(NarratorEngine narrator)
        {
            try
            {
                if (!narrator.Installed(CacheDir(), _appDir)) return;
                var menu = NarratorMenu(narrator);
                bool reading = ChosenNarrator() == narrator;
                FillNarratorVoiceMenu(menu, narrator, reading);
                // Only the narrator that is reading names its voice: two names read as two readers.
                menu.Header = "_" + narrator.Name + " Narrator" + (reading ? ": " + narrator.VoiceName(CacheDir()).Replace("_", "__") : "");
            }
            catch (Exception ex) { LogFault("narrator voice menu", ex); }
        }

        /// <summary>
        /// A narrator's voice submenu, kept short however many voices there are: the voice in use,
        /// the favourites (starred), the last few chosen, grouped by gender, then "All voices..."
        /// for the rest, in the picker (VoicePicker). Breeze can make dozens; the menu listed them
        /// all (Ed, 2026-10-18).
        /// </summary>
        private void FillNarratorVoiceMenu(MenuItem menu, NarratorEngine narrator, bool reading)
        {
            string cache = CacheDir(), current = narrator.CurrentVoice(cache);
            var entries = VoiceList.Entries(cache, narrator);
            var byId = new Dictionary<string, VoiceEntry>();
            foreach (var e in entries) byId[e.Id] = e;
            menu.Items.Clear();
            var shown = new HashSet<string>();
            Action<VoiceEntry> add = e =>
            {
                if (e == null || !shown.Add(e.Id)) return;
                var mi = VoiceItem((e.Favourite ? "\u2605 " : "") + e.Name.Replace("_", "__"), e.Id, e.Name, narrator);
                mi.IsChecked = reading && e.Id == current;
                menu.Items.Add(mi);
            };
            // Which voices: the favourites, the last few chosen that are not favourites, and the
            // voice in use if it is neither.
            var picked = new List<VoiceEntry>();
            foreach (var e in entries) if (e.Favourite) picked.Add(e);
            var recentOnes = new List<VoiceEntry>();
            foreach (string id in VoiceList.Recent(cache))
            {
                if (recentOnes.Count >= VoiceList.RecentKept) break;
                VoiceEntry e;
                if (byId.TryGetValue(id, out e) && !e.Favourite) recentOnes.Add(e);
            }
            VoiceEntry cur;
            bool curListed = byId.TryGetValue(current ?? "", out cur) && (cur.Favourite || recentOnes.Contains(cur));
            // Grouped by gender, a divider between groups, so a favourite is found by eye (Ed,
            // 2026-10-18): female, male, then neutral or not known. In each, the voice in use if
            // it is not otherwise listed, the favourites, then the recent ones.
            bool first = true;
            foreach (string g in new[] { "female", "male", "" })
            {
                Func<VoiceEntry, bool> inGroup = e => g.Length > 0 ? e.Gender == g : (e.Gender != "female" && e.Gender != "male");
                var group = new List<VoiceEntry>();
                if (cur != null && !curListed && inGroup(cur)) group.Add(cur);
                foreach (var e in picked) if (inGroup(e)) group.Add(e);
                foreach (var e in recentOnes) if (inGroup(e)) group.Add(e);
                if (group.Count == 0) continue;
                if (!first) menu.Items.Add(new Separator());
                first = false;
                foreach (var e in group) add(e);
            }
            menu.Items.Add(new Separator());
            var allVoices = new MenuItem { Header = "_All voices (" + entries.Count + ")..." };
            allVoices.Click += (s, a) => ShowVoicePicker(narrator);
            menu.Items.Add(allVoices);
        }

        /// <summary>
        /// Narrator Manager, on the narrator given (null: whichever is installed), and on its Manage voices tab when
        /// `openVoices` -- as All voices' "Manage voices..." asks.
        /// </summary>
        private void OpenNarratorManager(NarratorEngine narrator, bool openVoices)
        {
            try
            {
                NarratorDialog.Show(this, CacheDir(), _appDir, _currentFilePath, SendMsg,
                                    () => { SendNarratorSettings(); ShowChosenVoice(); },
                                    narrator,
                                    // The narrator chosen at the top of Narrator Manager becomes the reading voice.
                                    n => ChooseVoice(n.CurrentVoice(CacheDir()), n.VoiceName(CacheDir()), n),
                                    // Chosen when a recording starts, so Privacy Mode turning on
                                    // while the window is open still keeps the take out of the cache.
                                    () => Path.Combine(SuppressDocumentTraces() ? PrivateLoadDir() : CacheDir(), "recordings"),
                                    openVoices);
            }
            catch (Exception ex) { LogFault("narrator settings", ex); }
        }

        /// <summary>All voices: the picker, searchable; choosing there is choosing in the menu.</summary>
        private void ShowVoicePicker(NarratorEngine narrator)
        {
            try
            {
                VoicePicker.Show(this, CacheDir(), narrator, narrator.CurrentVoice(CacheDir()),
                    (id, name) => ChooseVoice(id, name, narrator),
                    () => OpenNarratorManager(narrator, true));
            }
            catch (Exception ex) { LogFault("voice picker", ex); }
        }

        // ---- The voice named in the status bar and on the reading bar -----------------------------

        /// <summary>What the narrator is doing: "" (idle), "starting", "preparing", "reading" or "failed".</summary>
        private string _narrationPhase = "";

        /// <summary>The voice in use: "George", and "George (Windows)" (UpdateVoiceStatus).</summary>
        private string _voiceName = "", _voiceWords = "";

        private string VoiceWords(string name, string engine)
        {
            if (name.StartsWith("Microsoft ", StringComparison.Ordinal) && name.IndexOf(engine, StringComparison.Ordinal) < 0) name = name.Substring(10);
            _voiceName = name;
            if (name.IndexOf(engine, StringComparison.Ordinal) >= 0) return name;
            return name.IndexOf('(') >= 0 ? name + ", " + engine : name + " (" + engine + ")";
        }

        /// <summary>
        /// The status bar's voice label: in which voice it reads aloud (the tooltip adds which engine), and while
        /// a narrator is starting or preparing, that it is -- so a wait is visibly a wait.
        /// </summary>
        private void UpdateVoiceStatus()
        {
            try
            {
                string name, state = "", id = ChosenMenuVoice ?? "";
                var narrator = ChosenNarrator();
                string engine = narrator != null ? narrator.Name : IsKokoroVoiceId(id) ? "Kokoro" : id.StartsWith("edge:") ? "Online" : "Windows";
                if (narrator != null)
                {
                    name = narrator.VoiceName(CacheDir());
                    if (_narrationPhase == "starting") state = " \u00b7 starting\u2026";
                    else if (_narrationPhase == "preparing") state = " \u00b7 preparing\u2026";
                    else if (_narrationPhase == "reading") state = _readAloudHold ? " \u00b7 paused" : " \u00b7 reading";
                    else if (_narrationPhase == "failed") state = " \u00b7 could not start";
                }
                else if (!_voiceNames.TryGetValue(id, out name))
                {
                    // No voice chosen yet reads in Windows' default voice: name it.
                    name = "Windows voice";
                    try { name = global::Windows.Media.SpeechSynthesis.SpeechSynthesizer.DefaultVoice.DisplayName; } catch (Exception fault) { Fault.Report(fault); }
                }
                _voiceWords = VoiceWords(name, engine);
                // A symbol says it is the voice, and the tooltip which engine: in words they took room
                // from the heading's name (Ed, 2026-12-26).
                ((TextBlock)FindElement("lblVoice")).Text = _voiceName + state;
                var chip = (Button)FindElement("btnVoiceChip");
                chip.ToolTip = "Read Aloud voice: " + _voiceWords + ". Click to change it.";
                System.Windows.Automation.AutomationProperties.SetName(chip, "Read Aloud voice: " + _voiceWords);
                PushReadBar();
            }
            catch (Exception ex) { LogFault("voice status", ex); }
        }

        // ---- Look up's speaker with a narrator chosen ---------------------------------------------

        /// <summary>
        /// The quick voice closest to the narrator's: the same country (British, American...)
        /// and gender, read from the words the narrator voice was designed from ("A British
        /// woman with a soft northern English accent"). Only voices on this computer -- an
        /// "Online" voice would send the word to Microsoft. Neural voices beat classic ones,
        /// and a Windows voice beats Kokoro on a tie: it answers at once, Kokoro loads a model
        /// first. `kokoro` says which kind the answer is. Falls back to the Windows voice last
        /// chosen.
        /// </summary>
        private string PickWordVoice(out bool kokoro)
        {
            kokoro = false;
            string desc = "";
            try
            {
                var narrator = ChosenNarrator() ?? QwenNarrator.Engine;
                desc = narrator.VoiceDescription(CacheDir(), narrator.CurrentVoice(CacheDir())) ?? "";
            }
            catch (Exception fault) { Fault.Report(fault); }
            string d = " " + desc.ToLowerInvariant() + " ";
            // Female words first: "woman" contains "man".
            string gender = Regex.IsMatch(d, @"\b(female|woman|girl|lady|she|her)\b") ? "Female"
                          : Regex.IsMatch(d, @"\b(male|man|boy|gentleman|he|his)\b") ? "Male" : "";
            string country = Regex.IsMatch(d, @"\b(american|usa|u\.s\.)\b") ? "en-US"
                           : Regex.IsMatch(d, @"\b(australian)\b") ? "en-AU"
                           : Regex.IsMatch(d, @"\b(british|english|england|scottish|scotland|welsh|irish|rp|received pronunciation|northern|london|yorkshire)\b") ? "en-GB"
                           : "";
            Func<string, string, double> fit = (culture, g) =>
                (country != "" && string.Equals(culture, country, StringComparison.OrdinalIgnoreCase) ? 4 : 0)
                + (gender != "" && string.Equals(g, gender, StringComparison.OrdinalIgnoreCase) ? 2 : 0);

            string best = _ttsVoiceId;
            double bestScore = -1;
            try
            {
                foreach (var v in TypoZen_TTS.GetVoices())
                {
                    if (v.Kind == "cloud") continue;
                    double s = fit(v.Culture ?? "", v.Gender ?? "") + (v.Kind == "local" ? 1 : 0);
                    if (s > bestScore) { bestScore = s; best = v.Id; }
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
            try
            {
                if (ExtensionCatalog.KokoroInstalled(CacheDir()))
                {
                    foreach (string row in ExtensionCatalog.Voices)
                    {
                        string group = ExtensionCatalog.VoiceGroup(row);          // "British female"
                        string c = group.StartsWith("British", StringComparison.Ordinal) ? "en-GB" : group.StartsWith("American", StringComparison.Ordinal) ? "en-US" : "";
                        string g = group.EndsWith("female") ? "Female" : group.EndsWith("male") ? "Male" : "";
                        double s = fit(c, g) + 1 - 0.5;                            // neural, but loads first
                        if (s > bestScore) { bestScore = s; best = ExtensionCatalog.VoiceId(row); kokoro = true; }
                    }
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
            return best;
        }
    }
}
