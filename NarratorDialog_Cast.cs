using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;

namespace TypoZen
{
    // Narrator Manager, the Cast tab: who speaks in the book, and in which voice.
    internal sealed partial class NarratorDialog
    {
        private List<Tuple<string, string, ComboBox, TextBox>> _castRows;
        private List<Button> _castPlays;
        private StackPanel _castPanel, _castPage;
        private TextBlock _castEmpty, _smartCastStatus, _chapterScriptBadge;
        private Button _findCast, _smartCast, _scriptChapter, _apiKeyBtn, _clearCast;
        private CancellationTokenSource _smartCastRun;
        private TextBox _filterBox;
        private ProgressBar _smartCastProgress;
        private CheckBox _autoSmartCastBox;
        private Dictionary<string, string> _castStrengthText;
        private Dictionary<string, TextBox> _castStrengthBoxes;
        private bool _smartCastAsking; // the run has reached Gemini (the page's excerpts arrived)
        private bool _scriptChapterOnly; // Phase 2 only (keep existing character cast & voices)
        private bool _scriptDirty; // tracks unsaved quote script changes from Smart Cast / Script chapter / Clear cast

        /// <summary>The Cast tab: who speaks in this book, and in which voice.</summary>
        private void BuildCast()
        {
            _castRows = new List<Tuple<string, string, ComboBox, TextBox>>();     // key, name, voice, instruction
            _castPlays = new List<Button>();
            _castPanel = new StackPanel();
            _castEmpty = Dialogs.Note("No characters yet. Find characters lists who speaks in this book.");
            _castEmpty.Margin = new Thickness(36, 8, 0, 0);
            // The Smart Cast run in progress, which the button then stops; null when none is.
            if (!string.IsNullOrEmpty(_book))
            {
                _castPage = new StackPanel();
                _castPage.Children.Add(Dialogs.Heading("Cast for this book"));
                _castPage.Children.Add(Dialogs.Note("Give a character a voice and their quoted lines are read in it; the narrator reads the rest. Who speaks comes from the text (\u201csaid Ferbin\u201d). Instruction and Strength are optional."));
                if (QwenNarrator.PrivateMode)
                    _castPage.Children.Add(Dialogs.Note("Privacy Mode is on: this book's cast is kept until TypoZen closes and is not saved to disk."));
                _findCast = Dialogs.Button("Find characters");
                _findCast.HorizontalAlignment = HorizontalAlignment.Left;
                _findCast.Margin = new Thickness(0, 0, 8, 0);

                _smartCast = Dialogs.Primary(_win, "Smart Cast (Gemini)");
                _smartCast.Margin = new Thickness(0, 0, 8, 0);
                _smartCast.ToolTip = "Smart Cast (Google Gemini)\r\n\r\nAutomatically discovers characters across the entire novel, assigns universal voice archetypes, and attributes quotes for accurate acting.\r\nRequires a free Gemini API key from Google AI Studio:\r\nhttps://aistudio.google.com/app/apikey";

                _scriptChapter = Dialogs.Button("Script chapter");
                _scriptChapter.Margin = new Thickness(0, 0, 8, 0);
                _scriptChapter.ToolTip = "Script chapter (Google Gemini)\r\n\r\nAttributes dialogue quotes in the current chapter using your existing character cast, without changing your character list or voice assignments.";

                _apiKeyBtn = Dialogs.Button(GeminiDirector.HasApiKey() ? "API Key \u2713" : "API Key...");
                _apiKeyBtn.Margin = new Thickness(0, 0, 8, 0);
                _apiKeyBtn.ToolTip = "Google Gemini API Key\r\n\r\nClick to manage your key. Get a free key at:\r\nhttps://aistudio.google.com/app/apikey\r\n(Stored securely on your PC via Windows DPAPI encryption)";

                _clearCast = Dialogs.Button("Clear cast");
                _clearCast.ToolTip = "Clear all character voice assignments and quotes for this book.";

                var castButtons = new StackPanel { Orientation = Orientation.Horizontal };
                castButtons.Children.Add(_findCast);
                castButtons.Children.Add(_smartCast);
                castButtons.Children.Add(_scriptChapter);
                castButtons.Children.Add(_apiKeyBtn);
                castButtons.Children.Add(_clearCast);

                _filterBox = new TextBox { Width = 200, VerticalContentAlignment = VerticalAlignment.Center };
                var filterHint = new TextBlock
                {
                    Text = "Filter characters...", Opacity = 0.45, IsHitTestVisible = false,
                    VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(7, 0, 0, 0)
                };
                _filterBox.TextChanged += (s, e) =>
                {
                    filterHint.Visibility = _filterBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
                    string q = _filterBox.Text.Trim().ToLowerInvariant();
                    foreach (UIElement child in _castPanel.Children)
                    {
                        var border = child as Border;
                        if (border == null) continue;
                        string tag = border.Tag as string;
                        border.Visibility = (string.IsNullOrEmpty(q) || (tag != null && tag.ToLowerInvariant().Contains(q)))
                            ? Visibility.Visible : Visibility.Collapsed;
                    }
                };
                var filterCell = new Grid { Margin = new Thickness(12, 0, 0, 0) };
                filterCell.Children.Add(_filterBox);
                filterCell.Children.Add(filterHint);

                var castActionRow = new DockPanel { Margin = new Thickness(0, 0, 0, 6) };
                DockPanel.SetDock(filterCell, Dock.Right);
                castActionRow.Children.Add(filterCell);
                castActionRow.Children.Add(castButtons);
                _castPage.Children.Add(castActionRow);

                _autoSmartCastBox = new CheckBox
                {
                    Content = "Auto-script new chapters in the background with Gemini",
                    IsChecked = _settings.AutoSmartCast,
                    VerticalAlignment = VerticalAlignment.Center,
                    ToolTip = "When on, TypoZen automatically attributes dialogue in the background when narration enters an unscripted chapter or approaches the next chapter.\r\nOff by default. Requires a Gemini API key and an existing cast for this book; off while Privacy Mode is on."
                };
                _chapterScriptBadge = new TextBlock
                {
                    Text = "",
                    Opacity = 0.78,
                    VerticalAlignment = VerticalAlignment.Center,
                    Margin = new Thickness(16, 0, 0, 0)
                };
                var autoRow = new DockPanel { Margin = new Thickness(0, 0, 0, 8) };
                DockPanel.SetDock(_chapterScriptBadge, Dock.Right);
                autoRow.Children.Add(_chapterScriptBadge);
                autoRow.Children.Add(_autoSmartCastBox);
                _castPage.Children.Add(autoRow);

                _smartCastStatus = new TextBlock
                {
                    Text = "", FontWeight = FontWeights.SemiBold,
                    Margin = new Thickness(0, 2, 0, 4), Opacity = 0.9,
                    Visibility = Visibility.Collapsed
                };
                _smartCastProgress = new ProgressBar
                {
                    Height = 6, Margin = new Thickness(0, 0, 0, 8),
                    Minimum = 0, Maximum = 100, Value = 0,
                    Visibility = Visibility.Collapsed
                };
                _castPage.Children.Add(_smartCastStatus);
                _castPage.Children.Add(_smartCastProgress);

                _castPage.Children.Add(Dialogs.Row(new UIElement[] {
                    new TextBlock { Width = 28, Margin = new Thickness(0, 0, 8, 0) },
                    new TextBlock { Text = "Character", Width = 180, Opacity = 0.7 },
                    new TextBlock { Text = "Lines", Width = 68, Opacity = 0.7,
                                    ToolTip = "Exact line count in current chapter, or ~estimate across the full novel for characters who speak later." },
                    new TextBlock { Text = "Voice", Width = 220, Margin = new Thickness(8, 0, 0, 0), Opacity = 0.7 },
                    new TextBlock { Text = "Instruction", Width = 360, Margin = new Thickness(8, 0, 0, 0), Opacity = 0.7 },
                    new TextBlock { Text = "Strength", Width = 52, Margin = new Thickness(8, 0, 0, 0), Opacity = 0.7, TextAlignment = TextAlignment.Center,
                                    ToolTip = "Breeze only: how hard this character's lines follow their instruction, 1 to 10." },
                    new TextBlock { Width = 24, Margin = new Thickness(8, 0, 0, 0) }
                }));
                _castPage.Children.Add(_castPanel);
                _castPage.Children.Add(_castEmpty);
            }
        }

        private void StartCastRows()
        {
            // Each character's Breeze strength as typed, kept across the rows being rebuilt; the
            // boxes themselves, so the narrator choice can grey them under Qwen.
            _castStrengthText = new Dictionary<string, string>();
            _castStrengthBoxes = new Dictionary<string, TextBox>();
        }

        /// <summary>
        /// The voice a cast row is set to. Rows are built before the voice list exists, so
        /// the combo's only item is then "Narrator's voice" and its selection is not a
        /// choice. Tag keeps the id the row was given until the reader actually picks one,
        /// including Narrator's voice. Save uses this, so opening the window cannot wipe a
        /// character.
        /// </summary>
        private string CastRowVoice(ComboBox cb)
        {
            var sel = cb == null ? null : cb.SelectedItem as VoiceItem;
            string shown = sel != null && sel.Id != null ? sel.Id : "";
            string want = cb != null && cb.Tag is string ? (string)cb.Tag : "";
            if (shown.Length > 0) return shown;
            if (want.Length == 0 || cb == null) return "";
            foreach (var o in cb.Items)
            {
                var v = o as VoiceItem;
                if (v != null && v.Id == want) return "";
            }
            return want;
        }

        private ComboBox DoVoicePicker(string selected)
        {
            var cb = new ComboBox { Width = 220, Margin = new Thickness(8, 0, 0, 0), Tag = selected ?? "" };
            cb.Items.Add(new VoiceItem { Id = "", Name = "Narrator's voice" });
            foreach (var v in _voices) cb.Items.Add(v);
            cb.SelectedIndex = 0;
            for (int i = 1; i < cb.Items.Count; i++) if (((VoiceItem)cb.Items[i]).Id == selected) cb.SelectedIndex = i;
            if (!string.IsNullOrEmpty(selected) && cb.SelectedIndex == 0)
            {
                var arch = GeminiDirector.UniversalArchetypes.Find(a => a.Id == selected);
                if (arch != null)
                {
                    var vi = new VoiceItem { Id = arch.Id, Name = arch.Name, Description = arch.Description, Source = "archetype" };
                    cb.Items.Add(vi);
                    cb.SelectedItem = vi;
                }
            }
            cb.SelectionChanged += (s, e) =>
            {
                var item = cb.SelectedItem as VoiceItem;
                if (item == null) return;
                string id = item.Id ?? "";
                if (id.Length == 0)
                {
                    string want = cb.Tag as string ?? "";
                    if (want.Length > 0)
                    {
                        bool listed = false;
                        foreach (var o in cb.Items)
                        {
                            var v = o as VoiceItem;
                            if (v != null && v.Id == want) { listed = true; break; }
                        }
                        // The placeholder, while the saved voice is not in the list yet.
                        if (!listed) return;
                    }
                }
                cb.Tag = id;
            };
            return cb;
        }

        private double CastStrengthOf(string key)
        {
            string t; double v;
            if (_castStrengthText.TryGetValue(key, out t) && double.TryParse(t, out v)) return Math.Max(1, Math.Min(10, v));
            return QwenNarrator.CastStrengthDefault;
        }

        private void AddCastRow(string key, string name, string chosen, string line)
        {
            foreach (var r in _castRows) if (r.Item1 == key) return;
            var cb = DoVoicePicker(chosen);
            if (!_castStrengthText.ContainsKey(key))
            {
                double had;
                _castStrengthText[key] = (_cast.Strengths.TryGetValue(key, out had) ? had : QwenNarrator.CastStrengthDefault).ToString("0.#");
            }
            var strengthBox = new TextBox
            {
                Text = _castStrengthText[key], Width = 52, Height = 28, Margin = new Thickness(8, 0, 0, 0),
                TextAlignment = TextAlignment.Center,
                VerticalContentAlignment = VerticalAlignment.Center, MaxLength = 4, IsEnabled = _side.Breeze,
                ToolTip = "Breeze only: how hard this character's lines follow their instruction, 1 to 10 (default 4). A tag's own number, [sad:9], still wins."
            };
            strengthBox.TextChanged += (s, e) => _castStrengthText[key] = strengthBox.Text;
            _castStrengthBoxes[key] = strengthBox;
            var sayBox = new TextBox
            {
                Text = line ?? "", Width = 360, Height = 28, Margin = new Thickness(8, 0, 0, 0),
                VerticalContentAlignment = VerticalAlignment.Center, MaxLength = 1500,
                ToolTip = "Sent with this character's lines. Leave empty to keep the usual in-character line."
            };
            // One short line, in the voice and instruction on this row, the same way a cast
            // line is told them. The box is read at the click, so it can be heard before Save.
            var playLine = Dialogs.Button("\u25B6");
            playLine.Width = 28;
            playLine.Padding = new Thickness(0);
            playLine.FocusVisualStyle = null;
            playLine.ToolTip = "Play \u201cYou should have waited for me.\u201d in the voice chosen here, told the instruction in this row.";
            if (_busyWhat != null) playLine.IsEnabled = false;
            _castPlays.Add(playLine);
            playLine.Click += (s, e) =>
            {
                string id = CastRowVoice(cb);
                if (id.Length == 0)
                {
                    var narr = _voiceBox.SelectedItem as VoiceItem;
                    id = narr != null && narr.Id != null ? narr.Id : SavedVoice();
                }
                if (id.Length == 0) { Say("Choose a voice for this character first."); return; }
                string spoken = (sayBox.Text ?? "").Trim();
                string who = name ?? "";
                int cut = who.IndexOf("  (");
                if (cut > 0) who = who.Substring(0, cut);
                try { if (_player != null) _player.Stop(); } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
                if (_playing != null)
                {
                    _playing = null;
                    try { _sendToPage("cmd:narrator_trial_stop"); } catch (Exception fault) { Fault.Report(fault); }
                    ApplyPlay();
                }
                Work("Playing " + who + ":", 12, () =>
                {
                    var body = new Dictionary<string, object>
                    {
                        { "voice", id },
                        { "blocks", new object[] {
                            new Dictionary<string, object> {
                                { "id", 0 },
                                { "text", "You should have waited for me." },
                                { "role", "dialogue" },
                                { "voice", id },
                                { "instruction", spoken },
                                { "strength", CastStrengthOf(key) }
                            }
                        }}
                    };
                    PlayRendered(body);
                });
            };
            _castRows.Add(Tuple.Create(key, name, cb, sayBox));
            // "Anna  (4 lines)", as Find characters names them: the name and the count in columns of their own.
            string shownName = name ?? key, lineCount = "";
            int paren = shownName.IndexOf("  (");
            if (paren > 0)
            {
                lineCount = shownName.Substring(paren + 3).Replace(" lines)", "").Replace(" line)", "").TrimEnd(')');
                shownName = shownName.Substring(0, paren);
            }
            var label = new TextBlock
            {
                Text = shownName, Width = 180, VerticalAlignment = VerticalAlignment.Center,
                TextTrimming = TextTrimming.CharacterEllipsis, ToolTip = name
            };
            string lineTip = null;
            if (lineCount.StartsWith("~"))
            {
                lineTip = string.Format("Estimated {0} spoken dialogue lines across the entire novel (speaks in later chapters)", lineCount);
            }
            else if (!string.IsNullOrEmpty(lineCount) && int.TryParse(lineCount, out _))
            {
                lineTip = string.Format("{0} spoken dialogue lines in loaded chapter", lineCount);
            }
            else if (lineCount == "book cast")
            {
                lineTip = "Cast member from the novel";
            }
            else if (!string.IsNullOrEmpty(lineCount))
            {
                lineTip = lineCount;
            }
            var lines = new TextBlock
            {
                Text = lineCount, Width = 68, VerticalAlignment = VerticalAlignment.Center, Opacity = 0.7,
                ToolTip = lineTip
            };
            // An empty instruction box says what it is for, rather than looking unfinished.
            var sayCell = new Grid { Margin = sayBox.Margin };
            sayBox.Margin = new Thickness(0);
            var sayHint = new TextBlock { Text = "Optional: how they speak, e.g. gruff and slow", Opacity = 0.45, IsHitTestVisible = false,
                                          VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(7, 0, 0, 0) };
            sayHint.Visibility = sayBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
            sayBox.TextChanged += (s, e) => sayHint.Visibility = sayBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
            sayCell.Children.Add(sayBox);
            sayCell.Children.Add(sayHint);
            // Up and Down step the strength by a half, within 1 to 10.
            strengthBox.PreviewKeyDown += (s, e) =>
            {
                if (e.Key != Key.Up && e.Key != Key.Down) return;
                double v = CastStrengthOf(key) + (e.Key == Key.Up ? 0.5 : -0.5);
                strengthBox.Text = Math.Max(1, Math.Min(10, v)).ToString("0.#");
                strengthBox.CaretIndex = strengthBox.Text.Length;
                e.Handled = true;
            };
            var removeBtn = Dialogs.Button("\u2715");
            removeBtn.Width = 24;
            removeBtn.Height = 26;
            removeBtn.Padding = new Thickness(0);
            removeBtn.Margin = new Thickness(8, 0, 0, 0);
            removeBtn.ToolTip = "Remove " + shownName + " from cast";
            if (_busyWhat != null) removeBtn.IsEnabled = false;

            var castLine = Dialogs.Row(new UIElement[] { playLine, label, lines, cb, sayCell, strengthBox, removeBtn });
            castLine.Margin = new Thickness(0);
            var stripe = new Border { Child = castLine, Padding = new Thickness(0, 3, 4, 3), CornerRadius = new CornerRadius(4), Tag = shownName };

            removeBtn.Click += (s, e) =>
            {
                _castPanel.Children.Remove(stripe);
                _castRows.RemoveAll(r => r.Item1 == key);
                _castPlays.Remove(playLine);
                _castStrengthText.Remove(key);
                _castStrengthBoxes.Remove(key);
                _cast.Voices.Remove(key);
                _cast.Names.Remove(key);
                _cast.Instructions.Remove(key);
                _cast.Strengths.Remove(key);
                if (_castRows.Count == 0) _castEmpty.Visibility = Visibility.Visible;
                Say("Removed " + shownName + " from cast. Click Save to apply.");
                _unsaved.Visibility = Visibility.Visible;
            };

            if (_filterBox != null && !string.IsNullOrWhiteSpace(_filterBox.Text))
            {
                string q = _filterBox.Text.Trim().ToLowerInvariant();
                if (!shownName.ToLowerInvariant().Contains(q)) stripe.Visibility = Visibility.Collapsed;
            }
            if (_castPanel.Children.Count % 2 == 1) stripe.SetResourceReference(Border.BackgroundProperty, "TzButton");
            _castPanel.Children.Add(stripe);
            _castEmpty.Visibility = Visibility.Collapsed;
        }

        private void WatchFindCast()
        {
            if (_findCast == null) return;
            _findCast.Click += (s, e) =>
            {
                Say("Looking for who speaks in this book...");
                _sendToPage("cmd:narrator_cast_scan");
            };
            CastScanArrived = json =>
            {
                _win.Dispatcher.BeginInvoke((Action)(() =>
                {
                    try
                    {
                        bool whole = false;
                        List<Dictionary<string, object>> list;
                        if (json != null && json.TrimStart().StartsWith("{"))
                        {
                            var wrap = Json.Read(json);
                            object w, chars;
                            list = new List<Dictionary<string, object>>();
                            if (wrap != null && wrap.TryGetValue("whole", out w) && w is bool) whole = (bool)w;
                            if (wrap != null && wrap.TryGetValue("characters", out chars))
                            {
                                foreach (var o in (chars as System.Collections.IEnumerable) ?? new object[0])
                                {
                                    var c = o as Dictionary<string, object>;
                                    if (c != null) list.Add(c);
                                }
                            }
                        }
                        else list = Json.Read<List<Dictionary<string, object>>>(json)
                                   ?? new List<Dictionary<string, object>>();
                        int shown = 0;
                        foreach (var c in list)
                        {
                            if (shown++ >= 30) break;
                            string key = Convert.ToString(c["key"]);
                            string name = Convert.ToString(c["name"]) + "  (" + Convert.ToString(c["lines"]) + " lines)";
                            string chosen;
                            string line;
                            AddCastRow(key, name, _cast.Voices.TryGetValue(key, out chosen) ? chosen : "",
                                       _cast.Instructions.TryGetValue(key, out line) ? line : "");
                        }
                        Say(list.Count == 0
                            ? (whole ? "No named speakers found in this book."
                                     : "No named speakers found in the part of the book that is loaded.")
                            : (whole ? "The most frequent speakers in this book. Give voices to the ones you want."
                                     : "The most frequent speakers in the loaded part of the book. Give voices to the ones you want."));
                    }
                    catch (Exception ex) { Say("Could not read the character list: " + ex.Message); }
                }));
            };
        }

        private void WatchCastButtons()
        {
            if (_apiKeyBtn != null)
            {
                _apiKeyBtn.Click += (s, e) => ShowApiKeyModal();
            }

            if (_clearCast != null)
            {
                _clearCast.Click += (s, e) =>
                {
                    if (_castRows.Count == 0 && _cast.Voices.Count == 0)
                    {
                        Say("Cast is already empty.");
                        return;
                    }
                    if (ThemedPrompt.Show(_win, "Clear all character voice assignments and dialogue quotes for this book?", "Clear cast",
                                        MessageBoxButton.OKCancel, MessageBoxImage.Question) != MessageBoxResult.OK) return;

                    _castPanel.Children.Clear();
                    _castRows.Clear();
                    _castPlays.Clear();
                    _castStrengthText.Clear();
                    _castStrengthBoxes.Clear();
                    _castEmpty.Visibility = Visibility.Visible;

                    _cast.Voices.Clear();
                    _cast.Names.Clear();
                    _cast.Instructions.Clear();
                    _cast.Strengths.Clear();
                    _cast.QuoteScript.Clear();
                    _cast.QuoteCues.Clear();
                    _cast.Aliases.Clear();

                    _scriptDirty = true;
                    Say("Cleared all cast characters and quotes for this book. Click Save to apply.");
                    _unsaved.Visibility = Visibility.Visible;
                    if (_chapterScriptBadge != null) _chapterScriptBadge.Text = "Current chapter not scripted · 0 quotes in book";
                };
            }
        }

        private void ShowApiKeyModal()
        {
            GeminiDirector.ShowApiKeyDialog(_win, _apiKeyBtn);
        }
    }
}
