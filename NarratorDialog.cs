using System;
using System.Collections.Generic;
using System.IO;
using System.Media;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;

namespace TypoZen
{
    /// <summary>
    /// File > Read Aloud > Narrator Manager.
    ///
    /// Three tabs, by how often each is used. Reading holds what shapes every narration -- the
    /// voice, the whole instruction, emotion cues -- on the left, and Try it on the right, always
    /// in view, so a change is made and heard without scrolling: Current plays the settings on
    /// screen, Previous the last different ones played, each labelled with what it is. Voices is the library (play,
    /// import, export, delete, design new ones), which acts at once. Cast is this book's
    /// characters, shown only with a book open. Save and Cancel cover Reading and Cast.
    ///
    /// Everything is words, not sliders. A voice is made by describing it; the narrator renders
    /// three candidates, because the same words make a slightly different person each time, and
    /// keeping one saves its voice-print so it is that same person from then on. The instruction
    /// is shown whole and edited as it stands -- nothing hidden is added to it -- with presets as
    /// starting points and the reader's own saved beside them. Try it reads text through
    /// narration's own preparation, so a setting is judged by ear rather than assumed.
    ///
    /// The narrator does the work over its loopback API; this window only asks and plays what
    /// comes back. Calls that take time run off the UI thread and say what they are doing.
    /// </summary>
    internal sealed partial class NarratorDialog
    {
        /// <summary>Set while the dialog is open: the page's answer to a cast scan (host_narrator_cast).</summary>
        public static Action<string> CastScanArrived;
        /// <summary>Set while the dialog is open: the page's dialogue excerpts for Gemini (host_narrator_gemini_payload).</summary>
        public static Action<string> GeminiPayloadArrived;
        /// <summary>Set while the dialog is open: the page's current chapter range and dialogue count (host_narrator_chapter_info).</summary>
        public static Action<string> ChapterInfoArrived;

        /// <summary>Set while the dialog is open: the page's answers to Try it (host_narrator_trial).</summary>
        public static Action<string> TrialArrived;

        private sealed class VoiceItem
        {
            public string Id;
            public string Name;
            public string Description;
            public string Preview;
            /// <summary>The narrator being edited made it, so it may be deleted and exported here.</summary>
            public bool Mine;
            /// <summary>"qwen" for a voice in the Qwen narrator's folder, which both narrators read.</summary>
            public string Source = "";
            public override string ToString() { return Name; }
        }

        private sealed class PresetItem
        {
            public string Name;
            public string Text;
            public bool Mine;
            public override string ToString() { return Mine ? Name : Name + "  (built in)"; }
        }

        /// <summary>Everything a Try it reading depends on, so one can be kept and compared.</summary>
        private sealed class Trial
        {
            public string Voice, VoiceName, Instruction, Cue, Label;
            public bool Direct;
            // Which rendering of these settings: take 1 is narration's own (seed 1234); each
            // further take is another seed, so one take can be told from the settings' effect.
            public int Take = 1;
            /// <summary>Breeze's Emotion strength; 0 with Qwen, which has none.</summary>
            public double Strength;
            public int Seed { get { return 1234 + Take - 1; } }
            public string Describe() { return Take > 1 ? Label + ", take " + Take : Label; }
        }

        /// <summary>
        /// The narrator the window edits: Qwen or Breeze, the choice at the top when both are
        /// installed (docs/internal/breeze-tts-plan.md 4.4a). Instruction, cues and casts are shared;
        /// the voice, the voice library and the calls are that narrator's.
        /// </summary>
        /// <summary>Play sample's line when the reader has not set one: the line every voice's recording says.</summary>
        private const string DefaultSample = "\u201cYou should have waited for me,\u201d she said quietly, and for a while neither of them spoke.";
        private const string SampleTip = "Plays this voice saying the sample line. Right-click to change the line, how it is said, or go back to the default.";

        private sealed class Side
        {
            public bool Breeze;
            public NarratorEngine Engine { get { return Breeze ? BreezeNarrator.Engine : QwenNarrator.Engine; } }
        }

        // Narration, a line tagged as said quietly, one tagged as snapped, and an amount: each of
        // the things the Reading settings change is in it. Kept for the session once edited.
        private static string _sample =
            "The rain had not stopped for three days, and the harbour lights were smeared across the black water. Mara pushed the door open and stood there, dripping.\r\n"
            + "“You said you’d be back by Tuesday,” Tom said quietly. “It’s Friday.”\r\n"
            + "“I know,” she snapped. “The ferry cost me £86 and it still ran four hours late.”";

        /// <summary>
        /// `readsWith`: the narrator Read Aloud uses now, if any. `narratorChosen` is told, on Save,
        /// when the reader picked the other narrator at the top.
        /// </summary>
        public static void Show(Window owner, string cacheDir, string appDir, string book, Action<string> sendToPage, Action saved,
                                NarratorEngine readsWith, Action<NarratorEngine> narratorChosen, Func<string> recordingsDir, bool openVoices = false)
        {
            new NarratorDialog(owner, cacheDir, appDir, book, sendToPage, saved, readsWith, narratorChosen, recordingsDir, openVoices)._win.ShowDialog();
        }

        private Window _owner, _win;
        private string _cacheDir, _appDir, _book, _busyWhat;
        private Action<string> _sendToPage;
        private Action _saved;
        private NarratorEngine _readsWith;
        private Action<NarratorEngine> _narratorChosen;
        private Func<string> _recordingsDir;
        private bool _openVoices, _haveQwen, _haveBreeze, _openedBreeze, _narratorReady;
        private QwenNarrator.Settings _settings;
        private Side _side;
        private QwenNarrator.Cast _cast;
        private List<VoiceItem> _voices;
        private SoundPlayer _player;
        private MediaPlayer _clipPlayer;
        private System.Windows.Threading.DispatcherTimer _clipLimit, _clock, _dirtyTimer;
        private TabControl _tabs;
        private TabItem _voicesTab;
        private TextBlock _status, _unsaved, _statusNow;
        private ProgressBar _busyBar, _busyNow;
        private Button _save;
        private DateTime _busySince;
        private double _busyExpect;
        private List<Button> _busyButtons, _needNarrator;
        private int _startGen;
        private Trial _kept; // Try it: Previous, the last different settings played
        private string _playing; // Try it: "Current" or "Previous" while one is preparing or playing

        private NarratorDialog(Window owner, string cacheDir, string appDir, string book, Action<string> sendToPage, Action saved,
                                     NarratorEngine readsWith, Action<NarratorEngine> narratorChosen, Func<string> recordingsDir,
                                     bool openVoices)
        {
            _owner = owner;
            _cacheDir = cacheDir;
            _appDir = appDir;
            _book = book;
            _sendToPage = sendToPage;
            _saved = saved;
            _readsWith = readsWith;
            _narratorChosen = narratorChosen;
            _recordingsDir = recordingsDir;
            _openVoices = openVoices;
            Load();
            BuildReading();
            BuildTryIt();
            JoinReading();
            BuildLibrary();
            BuildDesign();
            BuildClone();
            JoinStudio();
            BuildCast();
            BuildTabs();
            StartClock();
            StartCastRows();
            ListVoices();
            ListBusyButtons();
            WatchPresets();
            WatchSettings();
            WatchLibrary();
            WatchPresetButtons();
            WatchTrial();
            WatchSamples();
            WatchLibraryButtons();
            WatchDesign();
            WatchClone();
            WatchRecording();
            WatchTranscribe();
            WatchFindCast();
            WatchCastButtons();
            WatchChapter();
            WatchSmartCast();
            WatchSaving();
            FillAtStart();
            WatchClosing();
        }

        /// <summary>What was saved, and the window itself.</summary>
        private void Load()
        {
            _settings = QwenNarrator.LoadSettings(_cacheDir);
            _haveQwen = QwenNarrator.Engine.Installed(_cacheDir, _appDir);
            _haveBreeze = BreezeNarrator.Engine.Installed(_cacheDir, _appDir);
            // The narrator Read Aloud uses, when it is one of these; otherwise whichever is installed.
            _side = new Side { Breeze = _haveBreeze && (_readsWith == BreezeNarrator.Engine || !_haveQwen) };
            _openedBreeze = _side.Breeze;
            _cast = QwenNarrator.LoadCast(_cacheDir, _book);
            _voices = new List<VoiceItem>();

            // Below 640 high, "What the narrator was told" has no room.
            _win = Dialogs.Make(_owner, "Narrator Manager", 1080, 740, 1000, 640);
        }

        private string SavedVoice()
        {
            string id = _side.Breeze ? _settings.BreezeVoice : _settings.Voice;
            return string.IsNullOrEmpty(id) ? QwenNarrator.DefaultVoiceId : id;
        }

        /// <summary>
        /// A tab's content in the window's own colours: the tab strip keeps the system look,
        /// the page under it matches TypoZen's theme.
        /// </summary>
        private Border Page(UIElement content)
        {
            var b = new Border { Child = content, Padding = new Thickness(16, 4, 16, 16), Background = _win.Background };
            if (_win.Foreground != null) b.SetValue(TextElement.ForegroundProperty, _win.Foreground);
            return b;
        }

        /// <summary>A shaded box round one part of a tab.</summary>
        private static Border Card(UIElement content, Thickness margin)
        {
            return new Border
            {
                Child = content, Padding = new Thickness(14), CornerRadius = new CornerRadius(6), Margin = margin, BorderThickness = new Thickness(1),
                Background = new SolidColorBrush(Color.FromArgb(0x18, 0x80, 0x80, 0x80)),
                BorderBrush = new SolidColorBrush(Color.FromArgb(0x38, 0x80, 0x80, 0x80))
            };
        }

        private Expander Fold(string title, UIElement content)
        {
            var x = new Expander { Header = new TextBlock { Text = title, FontWeight = FontWeights.SemiBold }, Content = content, Margin = new Thickness(0, 8, 0, 4) };
            if (_win.Foreground != null) x.Foreground = _win.Foreground;
            return x;
        }

        /// <summary>The tabs, and the footer with the status and Save.</summary>
        private void BuildTabs()
        {
            _tabs = new TabControl { Margin = new Thickness(16, 16, 16, 0), Background = _win.Background, BorderThickness = new Thickness(0) };
            Func<string, UIElement, TabItem> tab = (title, content) => new TabItem { Header = new TextBlock { Text = title, FontSize = 13 }, Content = Page(content), Padding = new Thickness(16, 4, 16, 4) };
            var readingTab = tab("Reading", _reading);
            _voicesTab = tab("Manage voices", Dialogs.Scrolling(_lib));
            _tabs.Items.Add(readingTab);
            _tabs.Items.Add(_voicesTab);
            if (_castPage != null) _tabs.Items.Add(tab("Cast for this book", Dialogs.Scrolling(_castPage)));

            _status = new TextBlock { TextWrapping = TextWrapping.Wrap, Opacity = 0.9, VerticalAlignment = VerticalAlignment.Center };
            _busyBar = new ProgressBar { IsIndeterminate = true, Height = 4, Margin = new Thickness(0, 0, 0, 8), Visibility = Visibility.Collapsed };
            _save = Dialogs.Primary(_win, "Save");
            _save.Width = 92; _save.IsDefault = true;
            var cancel = Dialogs.Button("Cancel");
            cancel.Width = 92; cancel.IsCancel = true; cancel.Margin = new Thickness(0);
            // Try it plays unsaved settings, so it is easy to forget to save them.
            _unsaved = new TextBlock { Text = "Unsaved changes", Opacity = 0.8, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 12, 0), Visibility = Visibility.Hidden };
            var buttons = Dialogs.Row(new UIElement[] { _unsaved, _save, cancel });
            var footerRow = new DockPanel();
            DockPanel.SetDock(buttons, Dock.Right);
            footerRow.Children.Add(buttons);
            footerRow.Children.Add(_status);
            var footer = new StackPanel();
            footer.Children.Add(_busyBar);
            footer.Children.Add(footerRow);
            var footerBar = DialogTheme.MakeFooter(_win, footer, new Thickness(16, 12, 16, 14), new Thickness(0));
            var outer = new DockPanel();
            DockPanel.SetDock(footerBar, Dock.Bottom);
            outer.Children.Add(footerBar);
            outer.Children.Add(_tabs);
            if (_win.Foreground != null) footer.SetValue(TextElement.ForegroundProperty, _win.Foreground);
            _win.Content = outer;
        }

        private void StartClock()
        {
            _busySince = DateTime.Now;
            // Where progress and messages show: this window's footer.
            _statusNow = _status;
            _busyNow = _busyBar;
            _clock = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            _clock.Tick += (s, e) => ShowClock();
        }

        private void ShowClock()
        {
            if (_busyWhat == null) return;
            int s = (int)(DateTime.Now - _busySince).TotalSeconds;
            string c = _busyExpect <= 0 ? s + "s"
                     : s <= _busyExpect ? s + "s of about " + _busyExpect + "s"
                     : s + "s, longer than the usual " + _busyExpect + "s";
            _statusNow.Text = _busyWhat + " " + c;
        }

        /// <summary>
        /// A message from inside a job replaces the running one and stops its clock: the
        /// narrator's start-up reports its own seconds.
        /// </summary>
        private void Say(string m)
        {
            _win.Dispatcher.BeginInvoke((Action)(() => { _busyWhat = null; _statusNow.Text = m ?? ""; }));
        }

        private void Play(string path)
        {
            PlayFrom(path, 0, null);
        }

        private void PlayFrom(string path, double fromSec, double? end)
        {
            if (_clipLimit != null) { _clipLimit.Stop(); _clipLimit = null; }
            // Windows' simpler player takes a whole WAV that the first one refuses.
            Func<bool> playsSimply = () =>
            {
                if (fromSec > 0 || end.HasValue || !path.EndsWith(".wav", StringComparison.OrdinalIgnoreCase)) return false;
                try { _player = new SoundPlayer(path); _player.Play(); return true; }
                catch (Exception fault) { Fault.Report(fault); return false; }
            };
            try
            {
                if (_player != null) { _player.Stop(); _player = null; }
                if (_clipPlayer != null) { _clipPlayer.Stop(); _clipPlayer.Close(); _clipPlayer = null; }
                var mp = new System.Windows.Media.MediaPlayer();
                _clipPlayer = mp;
                mp.Volume = 1.0;
                mp.MediaFailed += (s, e) =>
                {
                    if (_clipPlayer != mp) return;
                    if (playsSimply()) return;
                    Say(fromSec > 0 || end.HasValue ? "Could not play that stretch." : "Could not play audio.");
                };
                mp.MediaOpened += (s, e) =>
                {
                    if (_clipPlayer != mp) return;
                    double dur = mp.NaturalDuration.HasTimeSpan ? mp.NaturalDuration.TimeSpan.TotalSeconds : 0;
                    if (fromSec > 0)
                    {
                        if (dur > 0 && fromSec >= dur)
                        {
                            Say("That start is past the end of the recording.");
                            mp.Stop();
                            return;
                        }
                        mp.Position = TimeSpan.FromSeconds(fromSec);
                    }
                    double stopAt = end ?? (dur > 0 ? dur : double.MaxValue);
                    if (dur > 0 && stopAt > dur) stopAt = dur;
                    mp.Play();
                    if (end.HasValue)
                    {
                        double limit = stopAt;
                        var limitTimer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromMilliseconds(40) };
                        _clipLimit = limitTimer;
                        limitTimer.Tick += (s2, e2) =>
                        {
                            if (_clipPlayer != mp || _clipLimit != limitTimer)
                            {
                                limitTimer.Stop();
                                if (_clipLimit == limitTimer) _clipLimit = null;
                                return;
                            }
                            if (mp.Position.TotalSeconds >= limit - 0.03)
                            {
                                mp.Pause();
                                limitTimer.Stop();
                                if (_clipLimit == limitTimer) _clipLimit = null;
                            }
                        };
                        limitTimer.Start();
                    }
                };
                mp.Open(new Uri(System.IO.Path.GetFullPath(path)));
            }
            catch (Exception ex)
            {
                if (playsSimply()) return;
                Say("Could not play audio: " + ex.Message);
            }
        }

        private void ListBusyButtons()
        {
            // Anything that needs the narrator goes through here: off the UI thread, with the
            // buttons that would start another such call disabled until it is done.
            _busyButtons = new List<Button> { _playVoice, _libPlay, _deleteVoice, _editVoice, _design, _importVoice, _playA, _takeA, _cloneGo, _previewClip, _recordMicBtn, _recordPcBtn, _transcribeBtn };
            // Find characters asks the page, not the narrator, so it is never held up by one (it was: the
            // whole window sat greyed for the narrator's 40-second start, 2026-10-09).
            // These need the narrator itself, and wait while it starts; the rest of the window does not.
            _needNarrator = new List<Button> { _playA, _takeA, _design, _cloneGo, _importVoice, _deleteVoice };
        }

        private void GateNarrator()
        {
            if (_narratorReady) return;
            foreach (var b in _needNarrator) { b.IsEnabled = false; b.ToolTip = "Waiting for the narrator to start"; }
        }

        private void EnsureNarrator()
        {
            if (_side.Engine.Ready()) return;
            _win.Dispatcher.Invoke((Action)(() => Say("Starting the " + _side.Engine.Name + " narrator...")));
            bool up = _side.Engine.EnsureRunning(_cacheDir, _appDir, m => { if (!string.IsNullOrEmpty(m)) _win.Dispatcher.Invoke((Action)(() => Say(m))); }, CancellationToken.None).Result;
            if (!up) throw new Exception("The " + _side.Engine.Name + " narrator could not be started.");
            _narratorReady = true;
        }

        /// <summary>
        /// `expect` is the usual time in seconds, shown against a running clock; 0 for none.
        /// </summary>
        private void Work(string what, double expect, Action job)
        {
            foreach (var b in _busyButtons) b.IsEnabled = false;
            foreach (var b in _castPlays) b.IsEnabled = false;
            _playB.IsEnabled = _takeB.IsEnabled = false;
            _busyWhat = what; _busySince = DateTime.Now; _busyExpect = expect;
            var bar = _busyNow;
            var line = _statusNow;
            bar.Visibility = Visibility.Visible;
            ShowClock();
            _clock.Start();
            Task.Run(() =>
            {
                try { job(); }
                catch (Exception ex) { Say("That did not work: " + ex.Message); }
                finally
                {
                    _win.Dispatcher.BeginInvoke((Action)(() =>
                    {
                        _clock.Stop();
                        bar.Visibility = Visibility.Collapsed;
                        if (_busyWhat != null) { _busyWhat = null; line.Text = ""; }
                        foreach (var b in _busyButtons) b.IsEnabled = true;
                        foreach (var b in _castPlays) b.IsEnabled = true;
                        _playB.IsEnabled = _takeB.IsEnabled = _kept != null;
                        ApplyPlay();
                        RefreshLibButtons();
                        GateNarrator();
                    }));
                }
            });
        }

        private void WatchSaving()
        {
            _save.Click += (s, e) => { if (DoSave()) _win.DialogResult = true; };
            _dirtyTimer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromMilliseconds(400) };
            _dirtyTimer.Tick += (s, e) => _unsaved.Visibility = Dirty() ? Visibility.Visible : Visibility.Hidden;
            _dirtyTimer.Start();
            // Closing with the window's X while changes are unsaved asks; Cancel means discard.
            _win.Closing += (s, e) =>
            {
                if (_busyWhat != null && _busyBar.Visibility == Visibility.Visible)
                {
                    e.Cancel = true;
                    Say("Wait for this to finish: " + _busyWhat);
                    return;
                }
                if (_isRecording)
                {
                    e.Cancel = true;
                    Say("Stop recording before closing.");
                    return;
                }
                if (_win.DialogResult != null || !Dirty()) return;
                var answer = ThemedPrompt.Show(_win, "Save the changes to the narrator settings?", "Narrator",
                                             MessageBoxButton.YesNoCancel, MessageBoxImage.Question);
                if (answer == MessageBoxResult.Cancel) e.Cancel = true;
                else if (answer == MessageBoxResult.Yes && !DoSave()) e.Cancel = true;
            };

            _sampleBox.PreviewKeyDown += (s, e) =>
            {
                if (e.Key == Key.Enter && (Keyboard.Modifiers & ModifierKeys.Control) != 0)
                {
                    e.Handled = true;
                    if (_playing == null && _playA.IsEnabled) PlayCurrent();
                }
            };

            _manageVoices.Click += (s, e) => _tabs.SelectedItem = _voicesTab;
        }

        private bool DoSave()
        {
            try
            {
                var v = _voiceBox.SelectedItem as VoiceItem;
                if (v != null) { if (_side.Breeze) _settings.BreezeVoice = v.Id; else _settings.Voice = v.Id; }
                _settings.Instruction = _instructionBox.Text.Trim();
                _settings.Cue = _cueBox.Text.Trim().Length > 0 ? _cueBox.Text.Trim() : QwenNarrator.DefaultCue;
                _settings.Direct = _directBox.IsChecked == true;
                if (_autoSmartCastBox != null) _settings.AutoSmartCast = _autoSmartCastBox.IsChecked == true;
                _settings.BreezeStrength = _strengthSlider.Value;
                QwenNarrator.SaveSettings(_cacheDir, _settings);
                TakeCastRows();
                if (!_scriptDirty)
                {
                    // Chapters scripted in the background since this window opened stay scripted.
                    var now = QwenNarrator.LoadCast(_cacheDir, _book);
                    _cast.QuoteScript = now.QuoteScript;
                    _cast.QuoteCues = now.QuoteCues;
                    _cast.Aliases = now.Aliases;
                }
                QwenNarrator.SaveCast(_cacheDir, _book, _cast);
                _scriptDirty = false;
                // The other narrator picked at the top: Read Aloud reads with it from now on.
                if (_side.Breeze != _openedBreeze && _narratorChosen != null) _narratorChosen(_side.Engine);
                _openedBreeze = _side.Breeze;
                if (_saved != null) _saved();
                return true;
            }
            catch (Exception ex) { Say("Could not save: " + ex.Message); return false; }
        }

        /// <summary>
        /// Unsaved changes: the settings on screen against what is saved, cast included.
        /// </summary>
        private bool Dirty()
        {
            if (_scriptDirty) return true;
            var v = _voiceBox.SelectedItem as VoiceItem;
            string cue = _cueBox.Text.Trim().Length > 0 ? _cueBox.Text.Trim() : QwenNarrator.DefaultCue;
            if (_side.Breeze != _openedBreeze
                || (v != null && v.Id != SavedVoice()) || _instructionBox.Text.Trim() != (_settings.Instruction ?? "").Trim()
                || cue != (_settings.Cue ?? "").Trim() || (_directBox.IsChecked == true) != _settings.Direct
                || (_autoSmartCastBox != null && (_autoSmartCastBox.IsChecked == true) != _settings.AutoSmartCast)
                || Math.Abs(_strengthSlider.Value - _settings.BreezeStrength) > 0.01) return true;
            foreach (var r in _castRows)
            {
                string now = CastRowVoice(r.Item3), was;
                if (!_cast.Voices.TryGetValue(r.Item1, out was)) was = "";
                if (now != was) return true;
                string sayNow = (r.Item4.Text ?? "").Trim(), sayWas;
                if (!_cast.Instructions.TryGetValue(r.Item1, out sayWas)) sayWas = "";
                if (sayNow != sayWas.Trim()) return true;
                double strengthWas;
                if (!_cast.Strengths.TryGetValue(r.Item1, out strengthWas)) strengthWas = QwenNarrator.CastStrengthDefault;
                if (now.Length > 0 && Math.Abs(CastStrengthOf(r.Item1) - strengthWas) > 0.01) return true;
            }
            return false;
        }

        /// <summary>
        /// Unkept candidates from "Create 3 candidates" are files on disk until the next
        /// design; they go when the window closes, so nothing half-chosen is left behind.
        /// </summary>
        private void ClearCandidates()
        {
            try
            {
                foreach (var narrator in NarratorEngine.All)
                {
                    string dir = System.IO.Path.Combine(narrator.VoicesDir(_cacheDir), "_candidates");
                    if (System.IO.Directory.Exists(dir)) System.IO.Directory.Delete(dir, true);
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        private void FillAtStart()
        {
            // Opened from All voices' "Manage voices...": straight to the voice library, as this
            // window's own Manage voices button does (it opened on Reading, 2026-10-18).
            if (_openVoices) _win.Loaded += (s, e) => _tabs.SelectedItem = _voicesTab;
            _tabs.SelectionChanged += (s, e) =>
            {
                if (e.Source != _tabs) return;
                if (_tabs.SelectedItem != _voicesTab)
                {
                    try { if (_clipPlayer != null) _clipPlayer.Stop(); } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
                }
            };

            // Saved cast rows show at once, before any scan.
            foreach (var kv in _cast.Voices)
            {
                string name;
                string savedSay;
                AddCastRow(kv.Key, _cast.Names.TryGetValue(kv.Key, out name) ? name : kv.Key, kv.Value,
                           _cast.Instructions.TryGetValue(kv.Key, out savedSay) ? savedSay : "");
            }

            // The narrator is needed for everything else here: start it (a no-op when it is up), then list the voices.
            ApplySide();

            if (_pickQwen != null)
            {
                RoutedEventHandler switched = (s, e) =>
                {
                    bool breeze = _pickBreeze.IsChecked == true;
                    if (breeze == _side.Breeze) return;
                    // A trial in the other narrator's voice would go on playing from its folder.
                    if (_playing != null) StopTrial();
                    _side.Breeze = breeze;
                    ApplySide();
                    StartSide();
                };
                _pickQwen.Checked += switched;
                _pickBreeze.Checked += switched;
            }

            StartSide();
        }

        /// <summary>
        /// The saved voices are on disk: list them now, so the choice is there while the
        /// narrator loads. The narrator's own list replaces this once it is up.
        /// Breeze's list holds the Qwen narrator's voices as well as its own: each is read from
        /// whichever folder has it, its own first.
        /// </summary>
        private void FillFromDisk()
        {
            _voices.Clear();
            string ownDir = _side.Engine.VoicesDir(_cacheDir), qwenDir = QwenNarrator.Engine.VoicesDir(_cacheDir);
            foreach (var v in _side.Engine.SavedVoices(_cacheDir))
            {
                string dir = System.IO.Path.Combine(ownDir, v.Key);
                bool mine = System.IO.Directory.Exists(dir);
                if (!mine) dir = System.IO.Path.Combine(qwenDir, v.Key);
                string prev = System.IO.Path.Combine(dir, "preview.wav");
                object d;
                var meta = QwenNarrator.ReadJson(System.IO.Path.Combine(dir, "meta.json"));
                var model = Array.Find(QwenNarrator.ModelSpeakers, m => m[0] == v.Key);
                _voices.Add(new VoiceItem
                {
                    Id = v.Key, Name = v.Value,
                    Description = meta.TryGetValue("description", out d) ? Convert.ToString(d)
                                : v.Key == QwenNarrator.DefaultVoiceId ? QwenNarrator.DefaultVoiceDescription
                                : model != null ? model[2] : "",
                    Preview = System.IO.File.Exists(prev) ? prev : "",
                    Mine = mine && v.Key != QwenNarrator.DefaultVoiceId && model == null,
                    Source = v.Key == QwenNarrator.DefaultVoiceId || model != null ? "builtin" : mine && _side.Breeze ? "breeze" : "qwen"
                });
            }
        }

        private void StartSide()
        {
            int gen = ++_startGen;
            _narratorReady = false;
            GateNarrator();
            Action<string> show = m => _win.Dispatcher.BeginInvoke((Action)(() =>
            {
                if (gen != _startGen) return;
                _startLine.Text = m ?? "";
                _startLine.Visibility = string.IsNullOrEmpty(m) ? Visibility.Collapsed : Visibility.Visible;
            }));
            show("Starting the " + _side.Engine.Name + " narrator...");
            var engine = _side.Engine;
            Task.Run(() =>
            {
                bool up = false;
                try { up = engine.EnsureRunning(_cacheDir, _appDir, m => { if (!string.IsNullOrEmpty(m)) show(m); }, CancellationToken.None).Result; }
                catch (Exception ex) { show("The narrator did not start: " + ex.Message); }
                if (gen != _startGen) return;
                if (!up) { show("The narrator did not start, so Play, Design and Clone are not available now."); return; }
                try { LoadVoices(); } catch (Exception fault) { Fault.Report(fault); }
                _win.Dispatcher.BeginInvoke((Action)(() =>
                {
                    if (gen != _startGen) return;
                    _narratorReady = true;
                    foreach (var b in _needNarrator) b.ToolTip = null;
                    if (_busyWhat == null) foreach (var b in _needNarrator) b.IsEnabled = true;
                    RefreshLibButtons();
                    ApplyPlay();
                    _startLine.Visibility = Visibility.Collapsed;
                }));
            });
        }

        /// <summary>
        /// What depends on which narrator is chosen: the voices, Design's wording, Clone.
        /// </summary>
        private void ApplySide()
        {
            _designNote.Text = _side.Breeze ? "Age, accent, texture. Two candidates come back, in about half a minute."
                                          : "Age, accent, texture. Three candidates come back, in about a minute and a half.";
            _design.Content = _side.Breeze ? "Create 2 candidates" : "Create 3 candidates";
            _clonePanel.IsEnabled = _side.Breeze;
            _breezePanel.IsEnabled = _side.Breeze;
            foreach (var box in _castStrengthBoxes.Values) box.IsEnabled = _side.Breeze;
            _breezePanel.Opacity = _side.Breeze ? 1 : 0.5;
            _breezeWhy.Visibility = _side.Breeze ? Visibility.Collapsed : Visibility.Visible;
            _clonePanel.Opacity = _side.Breeze ? 1 : 0.5;
            _cloneWhy.Visibility = _side.Breeze ? Visibility.Collapsed : Visibility.Visible;
            _candidates.Children.Clear();
            FillFromDisk();
            FillVoices();
            UpdateA();
        }

        private void WatchClosing()
        {
            // While the Narrator Manager window is open, ping the engine every 2 minutes so the
            // sidecar's 15-minute idle watchdog does not shut down while the user is actively working.
            var keepAliveTimer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromMinutes(2) };
            keepAliveTimer.Tick += (s, e) =>
            {
                if (_side.Engine.Running) Task.Run(() => { try { _side.Engine.SetLogging(!NarratorEngine.PrivateMode); } catch (Exception fault) { Fault.Report(fault); } });
            };
            keepAliveTimer.Start();

            _win.Closed += (s, e) =>
            {
                try { keepAliveTimer.Stop(); } catch (Exception fault) { Fault.Report(fault); }
                _dirtyTimer.Stop();
                ClearCandidates();
                CastScanArrived = null;
                GeminiPayloadArrived = null;
                ChapterInfoArrived = null;
                try { if (_smartCastRun != null) _smartCastRun.Cancel(); } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
                TrialArrived = null;
                _sample = _sampleBox.Text;
                try { _sendToPage("cmd:narrator_trial_stop"); } catch (Exception fault) { Fault.Report(fault); }
                var p = _pendingTrial;
                if (p != null) p.TrySetResult("{\"kind\":\"stopped\"}");
                try { if (_isRecording) StopRecording(); } catch (Exception fault) { Fault.Report(fault); }
                try { SoundRecorder.WasapiLoopbackRecorder.Stop(); } catch (Exception fault) { Fault.Report(fault); }
                try { if (_clipLimit != null) _clipLimit.Stop(); } catch (Exception fault) { Fault.Report(fault); }
                try { if (_durationProbe != null) { _durationProbe.Close(); _durationProbe = null; } } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
                try { if (_player != null) _player.Stop(); if (_clipPlayer != null) { _clipPlayer.Stop(); _clipPlayer.Close(); } } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
            };
        }
    }
}
