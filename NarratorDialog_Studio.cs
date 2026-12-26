using System;
using System.Collections.Generic;
using System.IO;
using System.Speech.Recognition;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;

namespace TypoZen
{
    // Narrator Manager, the voice studio: a new voice from a description, or from a recording.
    internal sealed partial class NarratorDialog
    {
        private StackPanel _designPanel, _clonePanel, _candidates;
        private TextBlock _designNote, _cloneWhy, _cloneFileName, _cloneSpanNote;
        private TextBox _descBox, _cloneWords, _cloneFrom, _cloneTo;
        private Button _design, _fromSelected, _cloneFile, _recordMicBtn, _recordPcBtn, _previewClip, _cloneGo,
            _transcribeBtn;
        private string _clonePath, _recordingMode, _recordedPath;
        private double? _clipSeconds;
        private MediaPlayer _durationProbe;
        private bool _isRecording;
        private int _recordSeconds;
        private System.Windows.Threading.DispatcherTimer _recordTimer;
        private const double CloneMinSeconds = 3, CloneMaxSeconds = 20;

        private void BuildDesign()
        {
            _designPanel = new StackPanel { Margin = new Thickness(0, 8, 0, 0) };
            _designNote = Dialogs.Note("");
            _designPanel.Children.Add(_designNote);
            _descBox = new TextBox { TextWrapping = TextWrapping.Wrap, AcceptsReturn = false, Height = 54, VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
            _designPanel.Children.Add(_descBox);
            _design = Dialogs.Primary(_win, "Create 3 candidates");
            _fromSelected = Dialogs.Button("Start from selected");
            _fromSelected.ToolTip = "Puts the selected voice's description in the box, to change and design from.";
            _fromSelected.Margin = new Thickness(8, 0, 0, 0);
            _design.Margin = new Thickness(0);
            var designRow = Dialogs.Row(new UIElement[] { _design, _fromSelected });
            designRow.Margin = new Thickness(0, 8, 0, 0);
            _designPanel.Children.Add(designRow);
        }

        private void BuildClone()
        {
            _clonePanel = new StackPanel { Margin = new Thickness(0, 8, 0, 0) };
            _cloneWhy = Dialogs.Note("Clone needs the Breeze narrator: choose Breeze at the top of the Narrator window.");
            _cloneFile = Dialogs.Button("Choose recording...");
            _cloneFile.Margin = new Thickness(0, 0, 6, 4);
            _recordMicBtn = Dialogs.Button("● Mic");
            _recordMicBtn.ToolTip = "Record speech from your microphone (3 to 20 seconds).";
            _recordMicBtn.Margin = new Thickness(0, 0, 6, 4);
            _recordPcBtn = Dialogs.Button("● PC Audio");
            _recordPcBtn.ToolTip = "Record audio playing from your PC speakers (YouTube, video, media player).";
            _recordPcBtn.Margin = new Thickness(0, 0, 6, 4);
            _previewClip = Dialogs.Button("▶ Play");
            _previewClip.ToolTip = "Play the stretch named below. The whole recording, until Use from or to is set.";
            _previewClip.IsEnabled = false;
            _previewClip.Margin = new Thickness(0, 0, 6, 4);
            _cloneFileName = new TextBlock { VerticalAlignment = VerticalAlignment.Center, Opacity = 0.8, TextTrimming = TextTrimming.CharacterEllipsis, MaxWidth = 140, Margin = new Thickness(0, 2, 0, 4) };
            _cloneWords = new TextBox { TextWrapping = TextWrapping.Wrap, AcceptsReturn = false, Height = 48, VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
            _cloneFrom = new TextBox { Width = 56, Height = 26, VerticalContentAlignment = VerticalAlignment.Center, Margin = new Thickness(6, 0, 12, 0) };
            _cloneTo = new TextBox { Width = 56, Height = 26, VerticalContentAlignment = VerticalAlignment.Center, Margin = new Thickness(6, 0, 0, 0) };
            _cloneGo = Dialogs.Primary(_win, "Make a candidate");
            _cloneGo.HorizontalAlignment = HorizontalAlignment.Left;
            _cloneGo.Margin = new Thickness(0, 8, 0, 0);
            _transcribeBtn = Dialogs.Button("✨ Transcribe");
            _transcribeBtn.ToolTip = "Transcribe the same stretch Play uses.";
            _transcribeBtn.IsEnabled = false;
            _transcribeBtn.Margin = new Thickness(8, 0, 0, 0);

            _clonePanel.Children.Add(Dialogs.Note("3 to 20 seconds of one person, and exactly the words they say. Only a voice you have the right to use."));
            var cloneActionRow = new WrapPanel { Margin = new Thickness(0, 4, 0, 4) };
            cloneActionRow.Children.Add(_cloneFile);
            cloneActionRow.Children.Add(_recordMicBtn);
            cloneActionRow.Children.Add(_recordPcBtn);
            cloneActionRow.Children.Add(_previewClip);
            cloneActionRow.Children.Add(_cloneFileName);
            _clonePanel.Children.Add(cloneActionRow);
            _clonePanel.Children.Add(new TextBlock { Text = "The words said in the recording", Margin = new Thickness(0, 8, 0, 4) });
            _clonePanel.Children.Add(_cloneWords);
            var useDesign = Dialogs.Button("Use the design passage");
            useDesign.ToolTip = "The passage every designed voice is recorded reading. Record the speaker reading it, then choose that recording.";
            useDesign.Margin = new Thickness(0, 8, 0, 0);
            useDesign.HorizontalAlignment = HorizontalAlignment.Left;
            useDesign.Click += (s, e) => _cloneWords.Text = "The road ran straight across the plain, and the mountains beyond it were pale with distance. "
                + "She had been walking since the morning, and the light had not changed at all. There was nothing to mark the hours but the sound of her own steps.";
            _clonePanel.Children.Add(Dialogs.Row(new UIElement[] { useDesign, _transcribeBtn }));
            _clonePanel.Children.Add(Dialogs.Row(new UIElement[] {
                new TextBlock { Text = "Use from", VerticalAlignment = VerticalAlignment.Center }, _cloneFrom,
                new TextBlock { Text = "to", VerticalAlignment = VerticalAlignment.Center }, _cloneTo,
                new TextBlock { Text = "seconds", VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(6, 0, 0, 0) } }));
            _cloneSpanNote = new TextBlock
            {
                TextWrapping = TextWrapping.Wrap, Opacity = 0.72, Margin = new Thickness(0, 0, 0, 4),
                Text = "Optional. Empty uses the whole recording."
            };
            _clonePanel.Children.Add(_cloneSpanNote);
            _clonePanel.Children.Add(_cloneGo);
            _cloneFrom.TextChanged += (s, e) => RefreshCloneSpan();
            _cloneTo.TextChanged += (s, e) => RefreshCloneSpan();
        }

        /// <summary>
        /// The stretch Play, Transcribe and Make a candidate share. Empty boxes are the whole file.
        /// </summary>
        private bool TryCloneSpan(out double fromSec, out double? end, out string error)
        {
            fromSec = 0;
            end = null;
            error = null;
            string fromText = _cloneFrom.Text.Trim(), toText = _cloneTo.Text.Trim();
            double n;
            if (fromText.Length > 0)
            {
                if (!double.TryParse(fromText, out n) || double.IsNaN(n) || double.IsInfinity(n) || n < 0)
                { error = "From and to are seconds into the recording, such as 2.5."; return false; }
                fromSec = n;
            }
            if (toText.Length > 0)
            {
                if (!double.TryParse(toText, out n) || double.IsNaN(n) || double.IsInfinity(n) || n < 0)
                { error = "From and to are seconds into the recording, such as 2.5."; return false; }
                end = n;
            }
            if (end.HasValue && end.Value <= fromSec)
            { error = "The end is not after the start."; return false; }
            if (_clipSeconds.HasValue && fromSec >= _clipSeconds.Value - 0.001)
            { error = "That start is past the end of the recording."; return false; }
            if (end.HasValue && _clipSeconds.HasValue && end.Value > _clipSeconds.Value) end = _clipSeconds.Value;
            return true;
        }

        private string SpanLimit(double len)
        {
            if (len + 0.05 < CloneMinSeconds) return " A voice needs at least 3 seconds.";
            if (len > CloneMaxSeconds + 0.05) return " A voice needs 20 seconds or less.";
            return "";
        }

        private void RefreshCloneSpan()
        {
            if (string.IsNullOrEmpty(_clonePath))
            { _cloneSpanNote.Text = "Optional. Empty uses the whole recording."; return; }
            if (!_clipSeconds.HasValue)
            { _cloneSpanNote.Text = "Optional. Empty uses the whole recording."; return; }
            double fromSec; double? end; string error;
            if (!TryCloneSpan(out fromSec, out end, out error)) { _cloneSpanNote.Text = error; return; }
            double dur = _clipSeconds.Value;
            double b = end ?? dur;
            double len = Math.Max(0, b - fromSec);
            string usingIt = (_cloneFrom.Text.Trim().Length == 0 && _cloneTo.Text.Trim().Length == 0)
                ? "Using all of it."
                : string.Format("Using {0:0.0} to {1:0.0} ({2:0.0} seconds).", fromSec, b, len);
            _cloneSpanNote.Text = string.Format("{0:0.0} seconds in the recording. {1}{2}", dur, usingIt, SpanLimit(len));
        }

        private void ReadClipLength(string path)
        {
            _clipSeconds = null;
            Action applyDefaultSpan = () =>
            {
                if (_clipSeconds.HasValue && _clipSeconds.Value > 0)
                {
                    double defaultEnd = Math.Min(_clipSeconds.Value, CloneMaxSeconds);
                    _cloneFrom.Text = "0.0";
                    _cloneTo.Text = defaultEnd.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture);
                }
                RefreshCloneSpan();
            };
            WavFile.Layout layout;
            if (WavFile.Read(path, out layout))
            {
                _clipSeconds = layout.Seconds;
                applyDefaultSpan();
                return;
            }
            try { if (_durationProbe != null) { _durationProbe.Close(); _durationProbe = null; } } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
            var mp = new System.Windows.Media.MediaPlayer();
            _durationProbe = mp;
            string watch = path;
            mp.MediaOpened += (s, e) =>
            {
                double secs = mp.NaturalDuration.HasTimeSpan ? mp.NaturalDuration.TimeSpan.TotalSeconds : 0;
                _win.Dispatcher.BeginInvoke((Action)(() =>
                {
                    if (_clonePath != watch) return;
                    if (secs > 0) _clipSeconds = secs;
                    applyDefaultSpan();
                    try { if (_durationProbe == mp) { mp.Close(); _durationProbe = null; } } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
                }));
            };
            mp.MediaFailed += (s, e) => _win.Dispatcher.BeginInvoke((Action)(() => { if (_clonePath == watch) RefreshCloneSpan(); }));
            try { mp.Open(new Uri(System.IO.Path.GetFullPath(path))); }
            catch (Exception fault) { Fault.Report(fault); RefreshCloneSpan(); }
        }

        private void JoinStudio()
        {
            var studioTabs = new TabControl { Background = Brushes.Transparent, BorderThickness = new Thickness(0), Margin = new Thickness(0) };
            studioTabs.Items.Add(new TabItem { Header = new TextBlock { Text = "Design voice", FontSize = 12 }, Content = _designPanel, Padding = new Thickness(12, 4, 12, 4) });
            if (_haveBreeze)
            {
                var cloneTabContent = new StackPanel();
                cloneTabContent.Children.Add(_cloneWhy);
                cloneTabContent.Children.Add(_clonePanel);
                studioTabs.Items.Add(new TabItem { Header = new TextBlock { Text = "Clone voice", FontSize = 12 }, Content = cloneTabContent, Padding = new Thickness(12, 4, 12, 4) });
            }

            _candidates = new StackPanel { Margin = new Thickness(0, 8, 0, 0) };
            var studioPanel = new StackPanel();
            studioPanel.Children.Add(Dialogs.Heading("Voice studio"));
            studioPanel.Children.Add(studioTabs);
            studioPanel.Children.Add(_candidates);

            var studioCard = Card(studioPanel, new Thickness(8, 0, 0, 0));
            Grid.SetColumn(_libCard, 0);
            Grid.SetColumn(studioCard, 1);
            _lib.Children.Add(_libCard);
            _lib.Children.Add(studioCard);
        }

        private void WatchDesign()
        {
            _design.Click += (s, e) =>
            {
                string desc = _descBox.Text.Trim();
                if (desc.Length == 0) { Say("Describe the voice first."); return; }
                _candidates.Children.Clear();
                // Candidates are made with no style: what you hear is the voice itself, exactly
                // as narration will use it with the standard reading.
                string style = "";
                // Breeze: two candidates, each its one recording (about 27s). Qwen makes its three in one batch,
                // so fewer would not be quicker.
                int count = _side.Breeze ? 2 : 3;
                Work("Creating " + (count == 2 ? "two" : "three") + " candidates from your description. The graphics card is busy meanwhile.", _side.Breeze ? 30 : 90, () =>
                {
                    EnsureNarrator();
                    ShowCandidates(_side.Engine.Call("POST", "/design", Json.Text(
                        new Dictionary<string, object> { { "description", desc }, { "count", count }, { "style", style } }), 300000));
                    Say((count == 2 ? "Two" : "Three") + " candidates. Play them, then name and keep the one you want.");
                });
            };
        }

        /// <summary>
        /// The candidates a design or a clone came back with, each with Play, a name and Keep.
        /// Called off the UI thread with the narrator's answer.
        /// </summary>
        private void ShowCandidates(string json)
        {
                var d = Json.Read(json);
                var list = (d["candidates"] as System.Collections.IEnumerable) ?? new object[0];
                _win.Dispatcher.Invoke((Action)(() =>
                {
                    int n = 0;
                    foreach (var o in list)
                    {
                        var c = (Dictionary<string, object>)o;
                        string cid = Convert.ToString(c["candidate"]), path = Convert.ToString(c["preview"]);
                        n++;
                        var label = new TextBlock { Text = "Candidate " + n, Width = 90, VerticalAlignment = VerticalAlignment.Center };
                        var p = Dialogs.Button("▶ Play");
                        p.Click += (s2, e2) => Play(path);
                        var name = new TextBox { Width = 200, Margin = new Thickness(0, 0, 6, 0), VerticalContentAlignment = VerticalAlignment.Center };
                        var k = Dialogs.Button("Keep");
                        k.Click += (s2, e2) =>
                        {
                            string nm = name.Text.Trim();
                            if (nm.Length == 0) { Say("Give the voice a name first."); return; }
                            // Once only: a double click kept the same candidate twice.
                            k.IsEnabled = false;
                            name.IsEnabled = false;
                            Work("Keeping \"" + nm + "\"...", 0, () =>
                            {
                                EnsureNarrator();
                                var keptReply = Json.Read(
                                    _side.Engine.Call("POST", "/voices/keep", Json.Text(
                                        new Dictionary<string, object> { { "candidate", cid }, { "name", nm } }), 10000));
                                string keptId = keptReply != null && keptReply.ContainsKey("id") ? Convert.ToString(keptReply["id"]) : "";
                                LoadVoices();
                                // The new voice selected and in view: the list kept its old place, so a voice
                                // filed mid-alphabet looked as if it had not been kept (2026-10-09).
                                SelectVoice(keptId);
                                Say("Kept \"" + nm + "\", selected in the list. Choose it on the Reading tab, or for a character on Cast.");
                            });
                        };
                        _candidates.Children.Add(Dialogs.Row(new UIElement[] { label, p, name, k }));
                    }
                }));
        }

        private void UseRecording(string path, string label)
        {
            _clonePath = path;
            _clipSeconds = null;
            _cloneFrom.Text = "";
            _cloneTo.Text = "";
            _cloneFileName.Text = label;
            _cloneFileName.ToolTip = path;
            _previewClip.IsEnabled = true;
            _transcribeBtn.IsEnabled = path.EndsWith(".wav", StringComparison.OrdinalIgnoreCase);
            ReadClipLength(path);
        }

        private void WatchClone()
        {
            _cloneFile.Click += (s, e) =>
            {
                string recFolder = null;
                try
                {
                    recFolder = _recordingsDir != null
                        ? _recordingsDir()
                        : System.IO.Path.Combine(_cacheDir, "recordings");
                }
                catch (Exception fault) { Fault.Report(fault); }
                if (string.IsNullOrEmpty(recFolder) || !System.IO.Directory.Exists(recFolder))
                {
                    try { recFolder = System.IO.Path.Combine(_cacheDir, "recordings"); } catch (Exception fault) { Fault.Report(fault); }
                }
                try { if (!string.IsNullOrEmpty(recFolder)) System.IO.Directory.CreateDirectory(recFolder); } catch (Exception fault) { Fault.Report(fault); }

                var dlg = new Microsoft.Win32.OpenFileDialog
                {
                    Title = "A recording to clone the voice from",
                    Filter = "Recordings (*.wav, *.flac, *.ogg, *.mp3)|*.wav;*.flac;*.ogg;*.mp3",
                    InitialDirectory = (!string.IsNullOrEmpty(recFolder) && System.IO.Directory.Exists(recFolder)) ? recFolder : null
                };
                if (dlg.ShowDialog(_win) != true) return;
                UseRecording(dlg.FileName, System.IO.Path.GetFileName(dlg.FileName));
            };
        }

        private void WatchRecording()
        {
            _recordTimer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };

            _recordTimer.Tick += (s, e) =>
            {
                _recordSeconds++;
                if (_recordingMode == "mic") _recordMicBtn.Content = string.Format("■ Stop ({0}s)", _recordSeconds);
                else if (_recordingMode == "pc") _recordPcBtn.Content = string.Format("■ Stop ({0}s)", _recordSeconds);
                if (_recordSeconds >= 20) StopRecording();
            };

            _recordMicBtn.Click += (s, e) =>
            {
                if (_isRecording)
                {
                    if (_recordingMode == "mic") StopRecording();
                }
                else
                {
                    StartRecording("mic");
                }
            };

            _recordPcBtn.Click += (s, e) =>
            {
                if (_isRecording)
                {
                    if (_recordingMode == "pc") StopRecording();
                }
                else
                {
                    StartRecording("pc");
                }
            };
        }

        private void StopRecording()
        {
            if (!_isRecording) return;
            _isRecording = false;
            _recordTimer.Stop();
            string mode = _recordingMode;
            _recordingMode = null;
            _recordMicBtn.Content = "● Mic";
            _recordPcBtn.Content = "● PC Audio";
            _recordMicBtn.IsEnabled = true;
            _recordPcBtn.IsEnabled = true;
            _cloneFile.IsEnabled = true;

            bool hasAudio = true;
            if (mode == "mic")
            {
                SoundRecorder.mciSendString("save recsound \"" + _recordedPath + "\"", null, 0, IntPtr.Zero);
                SoundRecorder.mciSendString("close recsound", null, 0, IntPtr.Zero);
                WavFile.Normalize(_recordedPath);
            }
            else if (mode == "pc")
            {
                bool pcSaved = SoundRecorder.WasapiLoopbackRecorder.StopAndSave(_recordedPath, out hasAudio);
                if (!pcSaved)
                {
                    Say("Could not save PC audio recording.");
                    return;
                }
            }

            if (!hasAudio)
            {
                Say("No audio detected from PC speakers. Play audio on your PC and try again.");
                return;
            }

            if (System.IO.File.Exists(_recordedPath) && new System.IO.FileInfo(_recordedPath).Length > 2000)
            {
                UseRecording(_recordedPath, System.IO.Path.GetFileName(_recordedPath) + string.Format(" ({0}s)", _recordSeconds));
                TranscribeClone();
            }
            else
            {
                Say("Recording was too short or empty. Try again.");
            }
        }

        private void StartRecording(string mode)
        {
            if (_isRecording) return;
            try { if (_player != null) _player.Stop(); } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
            try { if (_clipLimit != null) { _clipLimit.Stop(); _clipLimit = null; } } catch (Exception fault) { Fault.Report(fault); }
            try { if (_clipPlayer != null) { _clipPlayer.Stop(); } } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }

            string recFolder;
            try
            {
                recFolder = _recordingsDir != null
                    ? _recordingsDir()
                    : System.IO.Path.Combine(_cacheDir, "recordings");
            }
            catch (Exception fault) { Fault.Report(fault); recFolder = System.IO.Path.Combine(_cacheDir, "recordings"); }
            try { System.IO.Directory.CreateDirectory(recFolder); } catch (Exception fault) { Fault.Report(fault); }

            if (mode == "mic")
            {
                try { SoundRecorder.mciSendString("close recsound", null, 0, IntPtr.Zero); } catch (Exception fault) { Fault.Report(fault); }
                _recordedPath = System.IO.Path.Combine(recFolder, "recording_mic_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".wav");

                int rOpen = SoundRecorder.mciSendString("open new Type waveaudio alias recsound", null, 0, IntPtr.Zero);
                int rFmt = rOpen == 0 ? SoundRecorder.mciSendString(SoundRecorder.MicFormatCommand, null, 0, IntPtr.Zero) : -1;
                int rRec = rFmt == 0 ? SoundRecorder.mciSendString("record recsound", null, 0, IntPtr.Zero) : -1;

                if (rOpen != 0 || rFmt != 0 || rRec != 0)
                {
                    try { SoundRecorder.mciSendString("close recsound", null, 0, IntPtr.Zero); } catch (Exception fault) { Fault.Report(fault); }
                    Say(rOpen == 0 && rFmt != 0
                        ? "Could not set a 16-bit recording format."
                        : "Could not access microphone. Check Windows microphone permissions.");
                    return;
                }

                _isRecording = true;
                _recordingMode = "mic";
                _recordSeconds = 0;
                _recordMicBtn.Content = "■ Stop (0s)";
                _recordPcBtn.IsEnabled = false;
                _cloneFile.IsEnabled = false;
                _previewClip.IsEnabled = false;
                _recordTimer.Start();
                Say("Recording from microphone... Click Stop when done (up to 20s).");
            }
            else if (mode == "pc")
            {
                _recordedPath = System.IO.Path.Combine(recFolder, "recording_pc_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".wav");
                bool ok = SoundRecorder.WasapiLoopbackRecorder.Start();
                if (!ok)
                {
                    Say("Could not access PC audio. Make sure audio output is enabled.");
                    return;
                }

                _isRecording = true;
                _recordingMode = "pc";
                _recordSeconds = 0;
                _recordPcBtn.Content = "■ Stop (0s)";
                _recordMicBtn.IsEnabled = false;
                _cloneFile.IsEnabled = false;
                _previewClip.IsEnabled = false;
                _recordTimer.Start();
                Say("Recording PC audio... Play audio on your PC and click Stop when done (up to 20s).");
            }
        }

        private void WatchTranscribe()
        {
            _transcribeBtn.Click += (s, e) => TranscribeClone();

            _previewClip.Click += (s, e) =>
            {
                if (_isRecording) StopRecording();
                if (string.IsNullOrEmpty(_clonePath) || !System.IO.File.Exists(_clonePath)) return;
                double fromSec; double? end; string error;
                if (!TryCloneSpan(out fromSec, out end, out error)) { Say(error); return; }
                PlayFrom(_clonePath, fromSec, end);
            };
            _cloneGo.Click += (s, e) =>
            {
                if (_clonePath == null) { Say("Choose the recording first."); return; }
                string words = _cloneWords.Text.Trim();
                if (words.Length == 0) { Say("Type exactly what is said in the recording."); return; }
                double fromSec; double? end; string error;
                if (!TryCloneSpan(out fromSec, out end, out error)) { Say(error); return; }
                bool sendStart = _cloneFrom.Text.Trim().Length > 0;
                bool sendEnd = _cloneTo.Text.Trim().Length > 0;
                if (_clipSeconds.HasValue)
                {
                    double len = Math.Max(0, (end ?? _clipSeconds.Value) - fromSec);
                    string limit = SpanLimit(len);
                    if (limit.Length > 0) { Say(limit.Trim()); return; }
                    // A 20 second take is 20.01 on disk: the recorder's last buffer. The note
                    // already calls that 20. The sidecar refuses anything over 20, so send 20.
                    double cap = fromSec + CloneMaxSeconds;
                    if ((end ?? _clipSeconds.Value) > cap + 0.0001)
                    {
                        end = cap;
                        sendEnd = true;
                    }
                }
                _candidates.Children.Clear();
                string path = _clonePath;
                string startText = fromSec.ToString(System.Globalization.CultureInfo.InvariantCulture);
                string endText = (end ?? fromSec).ToString(System.Globalization.CultureInfo.InvariantCulture);
                Work("Cloning the voice from the recording:", 10, () =>
                {
                    EnsureNarrator();
                    var body = new Dictionary<string, object> { { "path", path }, { "transcript", words } };
                    if (sendStart) body["start"] = startText;
                    if (sendEnd) body["end"] = endText;
                    ShowCandidates(_side.Engine.Call("POST", "/voices/clone", Json.Text(body), 120000));
                    Say("Play the candidate, then name and keep it. If it does not sound like the recording, check that the words match it exactly.");
                });
            };
        }

        private void TranscribeClone()
        {
            if (string.IsNullOrEmpty(_clonePath) || !System.IO.File.Exists(_clonePath))
            {
                Say("Choose or record audio first.");
                return;
            }
            if (!_clonePath.EndsWith(".wav", StringComparison.OrdinalIgnoreCase))
            {
                Say("Speech-to-text requires a WAV file (such as a microphone or PC audio recording).");
                return;
            }
            double fromSec; double? end; string error;
            if (!TryCloneSpan(out fromSec, out end, out error)) { Say(error); return; }
            string sourceFile = _clonePath;
            bool isFull = fromSec <= 0.001 && (!end.HasValue || (_clipSeconds.HasValue && end.Value >= _clipSeconds.Value - 0.05));
            bool partial = !isFull;
            string slice = null;
            if (partial)
            {
                slice = WavFile.Slice(sourceFile, fromSec, end);
                if (slice == null) { Say("Could not take that stretch from the recording."); return; }
            }
            bool whisperOn = ExtensionCatalog.WhisperInstalledIndex(_cacheDir) >= 0;
            Say(whisperOn
                ? (partial ? "Transcribing that stretch with Whisper..." : "Transcribing with Whisper...")
                : (partial ? "Transcribing that stretch..." : "Transcribing audio..."));
            _transcribeBtn.IsEnabled = false;
            string heard = slice ?? sourceFile;
            Task.Run(() =>
            {
                try
                {
                    string problem;
                    string words = WhisperTranscriber.Transcribe(_cacheDir, heard, out problem);
                    bool windows = false;
                    // Installed Whisper that fails stays failed. Windows is only the stand-in while Whisper is absent.
                    if (problem == null && words == null)
                    {
                        words = TranscribeWav(heard);
                        windows = true;
                    }
                    _win.Dispatcher.BeginInvoke((Action)(() =>
                    {
                        _transcribeBtn.IsEnabled = true;
                        if (_clonePath != sourceFile) return;
                        if (!string.IsNullOrEmpty(problem)) { Say(problem); return; }
                        if (!string.IsNullOrWhiteSpace(words))
                        {
                            _cloneWords.Text = words;
                            Say(windows
                                ? "Transcribed with Windows speech recognition. Whisper, in File > Settings > Extensions, is used instead once it is installed."
                                : "Transcribed with Whisper. Check the words match what you hear.");
                        }
                        else
                        {
                            Say(partial
                                ? "Recorded. Type the words said in that stretch, or use the design passage."
                                : "Could not transcribe speech. Please type the words spoken.");
                        }
                    }));
                }
                finally
                {
                    if (slice != null) { SafeFile.Delete(slice); }
                }
            });
        }

        private static string TranscribeWav(string path)
        {
            if (string.IsNullOrEmpty(path) || !System.IO.File.Exists(path)) return null;
            try
            {
                using (var engine = new SpeechRecognitionEngine())
                {
                    engine.LoadGrammar(new DictationGrammar());
                    engine.SetInputToWaveFile(path);
                    var sb = new System.Text.StringBuilder();
                    while (true)
                    {
                        try
                        {
                            var result = engine.Recognize();
                            if (result == null) break;
                            if (!string.IsNullOrWhiteSpace(result.Text))
                            {
                                if (sb.Length > 0) sb.Append(" ");
                                sb.Append(result.Text);
                            }
                        }
                        catch (Exception fault) { Fault.Report(fault); break; }
                    }
                    string text = sb.ToString().Trim();
                    return string.IsNullOrEmpty(text) ? null : text;
                }
            }
            catch (Exception fault)
            {
                Fault.Report(fault);
                return null;
            }
        }
    }
}
