using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace TypoZen
{
    // Narrator Manager, Try it: the settings on screen, saved or not, heard on a piece of text and compared.
    internal sealed partial class NarratorDialog
    {
        private TextBox _sampleBox, _toldBox;
        private Button _useSelection, _openNarrationDir, _playA, _playB, _takeA, _takeB;
        private TextBlock _aSummary, _bSummary, _startLine;
        private Expander _toldFold;
        private Border _tryCard;
        private TaskCompletionSource<string> _pendingTrial;
        private Trial _lastPlayed, _onScreen;
        private int _currentTake;

        /// <summary>Try it: its own panel, always in view.</summary>
        private void BuildTryIt()
        {
            // Cue wording is no longer shown (2026-10-09): it only words punctuation cues, and its
            // default told the narrator to hold back. cueBox still carries the saved wording through Save.

            // ---- Try it: its own panel, always in view
            var tryPanel = new DockPanel();
            var tryTop = new StackPanel();
            DockPanel.SetDock(tryTop, Dock.Top);
            tryTop.Children.Add(Dialogs.Heading("Try it"));
            tryTop.Children.Add(Dialogs.Note("The settings on the left, saved or not, on this text. Ctrl+Enter plays."));
            _sampleBox = new TextBox { Text = _sample, TextWrapping = TextWrapping.Wrap, AcceptsReturn = true, Height = 170, VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
            tryTop.Children.Add(_sampleBox);
            var tryActions = new Grid { Margin = new Thickness(0, 8, 0, 8) };
            tryActions.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            tryActions.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            tryActions.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            _useSelection = Dialogs.Button("Use text selected in the document");
            _useSelection.Margin = new Thickness(0);
            Grid.SetColumn(_useSelection, 0);
            _openNarrationDir = Dialogs.Button("Open narration folder");
            _openNarrationDir.Margin = new Thickness(0);
            _openNarrationDir.ToolTip = "Open the folder where rendered narration audio (.wav) is stored.";
            Grid.SetColumn(_openNarrationDir, 2);
            tryActions.Children.Add(_useSelection);
            tryActions.Children.Add(_openNarrationDir);
            tryTop.Children.Add(tryActions);

            // Current and Previous: what each is, and a Play for each. Previous fills itself -- the
            // last different settings played -- so comparing is play, change, play, then switch.
            // ("Keep A as B", a step of its own, was not understood.)
            var ab = new Grid { Margin = new Thickness(0, 0, 0, 6) };
            ab.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            ab.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            ab.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            ab.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            ab.RowDefinitions.Add(new RowDefinition());
            ab.RowDefinitions.Add(new RowDefinition());
            Func<string, TextBlock> slot = t => new TextBlock { Text = t, FontWeight = FontWeights.SemiBold, Width = 70, VerticalAlignment = VerticalAlignment.Center };
            _aSummary = new TextBlock { TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 4, 8, 4) };
            _bSummary = new TextBlock { TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 4, 8, 4), Opacity = 0.72, Text = "Play, change something on the left, and play again: what you heard before appears here." };
            _playA = Dialogs.Button("▶ Play");
            _playB = Dialogs.Button("▶ Play");
            _takeA = Dialogs.Button("↻ New take");
            _takeB = Dialogs.Button("↻ New take");
            _takeA.ToolTip = _takeB.ToolTip = "The same settings rendered afresh, so a setting's effect can be told from one take's luck. Narration uses take 1.";
            _playA.Margin = _playB.Margin = new Thickness(0, 4, 8, 4);
            _takeA.Margin = _takeB.Margin = new Thickness(0, 4, 0, 4);
            _playA.MinWidth = _playB.MinWidth = 76;
            _playB.IsEnabled = _takeB.IsEnabled = false;
            Action<UIElement, int, int> put = (el, r, c) => { Grid.SetRow(el, r); Grid.SetColumn(el, c); ab.Children.Add(el); };
            put(slot("Current"), 0, 0); put(_aSummary, 0, 1); put(_playA, 0, 2); put(_takeA, 0, 3);
            put(slot("Previous"), 1, 0); put(_bSummary, 1, 1); put(_playB, 1, 2); put(_takeB, 1, 3);
            tryTop.Children.Add(ab);
            // While the narrator starts: its clock, here beside the Play it is holding up, not only in the footer.
            _startLine = new TextBlock { TextWrapping = TextWrapping.Wrap, Opacity = 0.75, Margin = new Thickness(0, 2, 0, 6), Visibility = Visibility.Collapsed };
            tryTop.Children.Add(_startLine);
            // No Stop of its own: the Play of whichever row is preparing or playing becomes
            // Stop (applyPlay), where the eye and the pointer already are.

            _toldBox = new TextBox
            {
                IsReadOnly = true, TextWrapping = TextWrapping.Wrap, VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                FontSize = 11.5, MinHeight = 90, MaxHeight = 320, Text = "Play something to see the instruction each paragraph was given."
            };
            _toldFold = Fold("What the narrator was told", _toldBox);
            _toldFold.IsExpanded = false;      // opened when something has been played
            _toldFold.Margin = new Thickness(0, 8, 0, 0);
            tryPanel.Children.Add(tryTop);
            tryPanel.Children.Add(_toldFold);

            _tryCard = Card(tryPanel, new Thickness(12, 0, 0, 0));
            _tryCard.VerticalAlignment = VerticalAlignment.Top;
        }

        private void WatchSettings()
        {
            // ---- Try it: Current is the settings on screen, Previous the last different ones played
            _currentTake = 1;            // Current's take; back to 1 whenever a setting changes

            _presetBox.SelectionChanged += (s, e) =>
            {
                RefreshPresetButtons();
                var p = _presetBox.SelectedItem as PresetItem;
                if (_syncing || p == null) return;
                _syncing = true;
                _instructionBox.Text = p.Text;
                _syncing = false;
                UpdateA();
            };
            _instructionBox.TextChanged += (s, e) =>
            {
                if (!_syncing)
                {
                    var p = _presetBox.SelectedItem as PresetItem;
                    string text = _instructionBox.Text.Trim();
                    if (p == null || p.Text.Trim() != text)
                    {
                        _syncing = true;
                        _presetBox.SelectedItem = _presetItems.Find(x => x.Text.Trim() == text);
                        _syncing = false;
                        RefreshPresetButtons();
                    }
                }
                UpdateA();
            };
            _directBox.Checked += (s, e) => UpdateA();
            _strengthSlider.ValueChanged += (s, e) => { ShowStrength(); UpdateA(); };
            _directBox.Unchecked += (s, e) => UpdateA();
            _cueBox.TextChanged += (s, e) => UpdateA();
            _voiceBox.SelectionChanged += (s, e) =>
            {
                var v = _voiceBox.SelectedItem as VoiceItem;
                _voiceDesc.Text = v != null ? v.Description : "";
                UpdateA();
            };
        }

        private Trial Current()
        {
            var v = _voiceBox.SelectedItem as VoiceItem;
            var p = _presetBox.SelectedItem as PresetItem;
            string instr = _instructionBox.Text.Trim();
            // Enough of the reader's own words to tell two of them apart.
            string[] w = instr.Split(new[] { ' ', '\r', '\n', '\t' }, StringSplitOptions.RemoveEmptyEntries);
            string words = instr.Length == 0 ? "no instruction"
                         : p != null ? "the " + p.Name + " instruction"
                         : "your instruction “" + string.Join(" ", w, 0, Math.Min(6, w.Length)) + (w.Length > 6 ? "…" : "") + "”";
            string cue = _cueBox.Text.Trim().Length > 0 ? _cueBox.Text.Trim() : QwenNarrator.DefaultCue;
            bool direct = _directBox.IsChecked == true;
            return new Trial
            {
                Voice = v != null ? v.Id : SavedVoice(),
                VoiceName = v != null ? v.Name : "the narrator's voice",
                Instruction = instr,
                Cue = cue,
                Direct = direct,
                Label = (v != null ? v.Name : "Narrator's voice") + ", " + words + ", cues "
                      + (!direct ? "off" : cue == QwenNarrator.DefaultCue ? "on" : "on in your wording")
                      + (_side.Breeze ? ", strength " + _strengthSlider.Value.ToString("0.#") : ""),
                Strength = _side.Breeze ? _strengthSlider.Value : 0,
                Take = _currentTake
            };
        }

        private bool SameSettings(Trial x, Trial y)
        {
            return x != null && y != null && x.Voice == y.Voice && x.Strength == y.Strength
                && x.Instruction == y.Instruction && x.Direct == y.Direct && (!x.Direct || x.Cue == y.Cue);
        }

        private void UpdateA()
        {
            var t = Current();
            if (_onScreen != null && !SameSettings(_onScreen, t)) { _currentTake = 1; t = Current(); }
            _onScreen = t;
            _aSummary.Text = t.Describe();
        }

        private void WatchTrial()
        {
            _playA.Click += (s, e) => { if (_playing == "Current") StopTrial(); else PlayCurrent(); };
            _takeA.Click += (s, e) => { _currentTake++; UpdateA(); PlayCurrent(); };
            _playB.Click += (s, e) => { if (_playing == "Previous") StopTrial(); else if (_kept != null) RunTrial(_kept, "Previous"); };
            _takeB.Click += (s, e) =>
            {
                if (_kept == null) return;
                _kept.Take++;
                _bSummary.Text = _kept.Describe();
                RunTrial(_kept, "Previous");
            };
            _useSelection.Click += (s, e) => _sendToPage("cmd:narrator_trial_selection");
            _openNarrationDir.Click += (s, e) =>
            {
                string targetDir = null;
                string selectedDir = _side.Engine.CacheDir(_cacheDir);
                bool selectedReady = _side.Engine.EnvironmentReady(_cacheDir);
                if (selectedReady || System.IO.Directory.Exists(selectedDir))
                {
                    targetDir = selectedDir;
                }
                else
                {
                    string otherDir = (_side.Breeze ? QwenNarrator.Engine : BreezeNarrator.Engine).CacheDir(_cacheDir);
                    if (System.IO.Directory.Exists(otherDir)) targetDir = otherDir;
                    else targetDir = selectedDir;
                }
                try { if (!System.IO.Directory.Exists(targetDir)) System.IO.Directory.CreateDirectory(targetDir); } catch (Exception fault) { Fault.Report(fault); }
                Folders.Show(targetDir);
            };
            TrialArrived = json =>
            {
                try
                {
                    var d = Json.Read(json);
                    string kind = Convert.ToString(d["kind"]);
                    if (kind == "selection")
                    {
                        string t = Convert.ToString(d["text"]).Trim();
                        _win.Dispatcher.BeginInvoke((Action)(() =>
                        {
                            if (t.Length == 0) { _status.Text = "Select some text in the document first, then press this again."; return; }
                            _sampleBox.Text = t.Length > 3000 ? t.Substring(0, 3000) : t;
                            _status.Text = t.Length > 3000 ? "The selection is long; its first 3000 characters are in the box." : "";
                        }));
                    }
                    else if (kind == "ended")
                    {
                        _win.Dispatcher.BeginInvoke((Action)(() => { _playing = null; ApplyPlay(); }));
                        Say("");
                    }
                    else { var p = _pendingTrial; if (p != null) p.TrySetResult(json); }
                }
                catch (Exception fault) { Fault.Report(fault); }
            };
        }

        /// <summary>
        /// The page prepares and plays the text (narrationTrial, 09-speech.js), so it goes
        /// through what narration does; this side chooses the settings and shows what the
        /// narrator was told.
        /// </summary>
        private void RunTrial(Trial t, string which)
        {
            string text = _sampleBox.Text;
            if (text.Trim().Length == 0) { Say("Type or paste something to read first."); return; }
            _sample = text;
            string json = Json.Text(new Dictionary<string, object>
            {
                { "base", _side.Engine.BaseUrl }, { "audioHost", _side.Engine.HostName }, { "audioHostPrivate", _side.Engine.PrivateHostName },
                { "text", text }, { "voice", t.Voice },
                { "instruction", t.Instruction }, { "cue", t.Cue }, { "direct", t.Direct }, { "seed", t.Seed }, { "strength", t.Strength }
            });
            // Nothing will play after all: that row's Stop goes back to Play.
            Action notPlaying = () => _win.Dispatcher.BeginInvoke((Action)(() => { _playing = null; ApplyPlay(); }));
            _playing = which;
            Work("Preparing " + which + ":", 15, () =>
            {
                bool up = _side.Engine.EnsureRunning(_cacheDir, _appDir, m => { }, CancellationToken.None).Result;
                if (!up) { notPlaying(); Say("The narrator is not running, so nothing can be tried now."); return; }
                var tcs = new TaskCompletionSource<string>();
                _pendingTrial = tcs;
                _win.Dispatcher.Invoke((Action)(() => _sendToPage("cmd:narrator_trial:" + json)));
                if (!tcs.Task.Wait(180000))
                {
                    _win.Dispatcher.Invoke((Action)(() => _sendToPage("cmd:narrator_trial_stop")));
                    notPlaying();
                    Say("No answer after three minutes; stopped.");
                    return;
                }
                var d = Json.Read(tcs.Task.Result);
                string kind = Convert.ToString(d["kind"]);
                if (kind == "error") { notPlaying(); Say("That did not work: " + Convert.ToString(d["message"])); return; }
                if (kind != "ready") { notPlaying(); Say(""); return; }
                var sb = new System.Text.StringBuilder();
                sb.Append(which).Append(": ").Append(t.Describe()).Append("\r\n");
                string last = null;
                double secs = 0;
                int n = 0;
                foreach (var o in (d["pieces"] as System.Collections.IEnumerable) ?? new object[0])
                {
                    var piece = (Dictionary<string, object>)o;
                    string ptext = Convert.ToString(piece["text"]), cue = Convert.ToString(piece["cue"]), ins = Convert.ToString(piece["instruction"]);
                    secs += Convert.ToDouble(piece["seconds"]);
                    // The Narration Monitor's layout: the text, then the instruction with its strength and
                    // where its cue came from, one line each (Ed, 2026-10-09: "what's this?").
                    string mark = (++n) + ". ", pad = new string(' ', mark.Length);
                    string strength = "";
                    object partsO;
                    if (ins.Length > 0 && piece.TryGetValue("parts", out partsO) && partsO is System.Collections.IEnumerable)
                        foreach (var po in (System.Collections.IEnumerable)partsO)
                        {
                            var p = po as Dictionary<string, object>;
                            if (p != null && Convert.ToString(p["instruction"]).Length > 0) strength = Convert.ToDouble(p["strength"]).ToString("0.#");
                        }
                    var why = new List<string>();
                    if (strength.Length > 0) why.Add("strength " + strength);
                    if (cue.Length > 0) why.Add("from “" + cue + "”");
                    sb.Append(mark).Append("Text: ").Append(ptext.Length > 100 ? ptext.Substring(0, 100) + "..." : ptext).Append("\r\n");
                    sb.Append(pad).Append("Instruction: ").Append(ins.Length == 0 ? "none" : ins);
                    if (why.Count > 0) sb.Append("  (").Append(string.Join(", ", why.ToArray())).Append(")");
                    sb.Append("\r\n");
                    last = ins;
                }
                _win.Dispatcher.Invoke((Action)(() => { _toldBox.Text = sb.ToString(); _toldFold.IsExpanded = true; }));
                Say("Playing " + which + " (" + secs.ToString("0") + "s).");
            });
            ApplyPlay();            // work() disabled the buttons; this row's Stop stays live
        }

        private void PlayCurrent()
        {
            var t = Current();
            // What was heard before becomes Previous, once the settings differ from it --
            // another take of the same settings does not.
            if (_lastPlayed != null && !SameSettings(_lastPlayed, t))
            {
                _kept = _lastPlayed;
                _bSummary.Text = _kept.Describe();
                _bSummary.Opacity = 1;
            }
            _lastPlayed = t;
            RunTrial(t, "Current");
        }

        private void StopTrial()
        {
            _sendToPage("cmd:narrator_trial_stop");
            var p = _pendingTrial;
            if (p != null) p.TrySetResult("{\"kind\":\"stopped\"}");
            _playing = null;
            ApplyPlay();
            Say("");
        }

        /// <summary>
        /// While a row is preparing or playing, its Play reads Stop and the other controls
        /// wait; once nothing is, every button is itself again.
        /// </summary>
        private void ApplyPlay()
        {
            _playA.Content = _playing == "Current" ? "■ Stop" : "▶ Play";
            _playB.Content = _playing == "Previous" ? "■ Stop" : "▶ Play";
            if (_playing != null)
            {
                _playA.IsEnabled = _playing == "Current";
                _playB.IsEnabled = _playing == "Previous";
                _takeA.IsEnabled = _takeB.IsEnabled = false;
            }
            else if (_busyBar.Visibility != Visibility.Visible)
            {
                _playA.IsEnabled = _takeA.IsEnabled = true;
                _playB.IsEnabled = _takeB.IsEnabled = _kept != null && _narratorReady;
            }
            GateNarrator();
        }
    }
}
