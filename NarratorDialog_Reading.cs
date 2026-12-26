using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace TypoZen
{
    // Narrator Manager, the Reading tab: the voice, the instruction and its presets, cues, and Breeze's strength.
    internal sealed partial class NarratorDialog
    {
        private StackPanel _left, _breezePanel;
        private RadioButton _pickQwen, _pickBreeze;
        private ComboBox _voiceBox, _presetBox;
        private Button _playVoice, _sampleOpt, _manageVoices, _savePreset, _deletePreset;
        private TextBox _voiceDesc, _instructionBox, _cueBox;
        private CheckBox _directBox;
        private Slider _strengthSlider;
        private TextBlock _strengthValue, _breezeWhy;
        private Grid _reading;
        private List<PresetItem> _presetItems;
        private bool _syncing;

        /// <summary>The Reading tab's left side: the voice, the instruction, the cues and Breeze's strength.</summary>
        private void BuildReading()
        {
            _left = new StackPanel { Margin = new Thickness(0, 0, 16, 0) };

            if (_haveQwen && _haveBreeze)
            {
                _left.Children.Add(Dialogs.Heading("Narrator"));
                _pickQwen = new RadioButton { Content = "Qwen", GroupName = "narrator", IsChecked = !_side.Breeze, Margin = new Thickness(0, 0, 16, 0) };
                _pickBreeze = new RadioButton { Content = "Breeze", GroupName = "narrator", IsChecked = _side.Breeze };
                if (_win.Foreground != null) { _pickQwen.Foreground = _win.Foreground; _pickBreeze.Foreground = _win.Foreground; }
                _left.Children.Add(Dialogs.Row(new UIElement[] { _pickQwen, _pickBreeze }));
                _left.Children.Add(Dialogs.Note("Read Aloud uses the one you save. Voices are each narrator's own; the instruction, cues and casts are shared."));
            }

            _left.Children.Add(Dialogs.Heading("Voice"));
            _voiceBox = new ComboBox { MinWidth = 220 };
            _playVoice = Dialogs.Button("▶ Sample");
            _playVoice.ToolTip = SampleTip;
            _sampleOpt = Dialogs.Button("▾");
            _sampleOpt.Width = 22;
            _sampleOpt.Padding = new Thickness(0);
            _sampleOpt.ToolTip = "Sample options: change sample text or instruction";
            // The library acts at once, so it has a tab of its own.
            _manageVoices = Dialogs.Button("Manage voices");
            _manageVoices.ToolTip = "Go to the Manage voices tab to design, clone, import, export or delete voices";
            var voiceRow = new DockPanel { Margin = new Thickness(0, 4, 0, 4) };
            DockPanel.SetDock(_manageVoices, Dock.Right);
            DockPanel.SetDock(_sampleOpt, Dock.Right);
            DockPanel.SetDock(_playVoice, Dock.Right);
            _sampleOpt.Margin = new Thickness(2, 0, 0, 0);
            _playVoice.Margin = new Thickness(8, 0, 0, 0);
            _manageVoices.Margin = new Thickness(8, 0, 0, 0);
            voiceRow.Children.Add(_manageVoices);
            voiceRow.Children.Add(_sampleOpt);
            voiceRow.Children.Add(_playVoice);
            voiceRow.Children.Add(_voiceBox);
            _left.Children.Add(voiceRow);
            _voiceDesc = Selectable();
            _left.Children.Add(_voiceDesc);

            _left.Children.Add(Dialogs.Heading("Instruction"));
            _left.Children.Add(Dialogs.Note("How every paragraph is read, in your words. Empty means none."));
            _presetBox = new ComboBox { MinWidth = 300 };
            var presetRow = new DockPanel { Margin = new Thickness(0, 3, 0, 3) };
            var presetLabel = new TextBlock { Text = "Preset", Width = 56, VerticalAlignment = VerticalAlignment.Center };
            DockPanel.SetDock(presetLabel, Dock.Left);
            presetRow.Children.Add(presetLabel);
            presetRow.Children.Add(_presetBox);
            _left.Children.Add(presetRow);
            _instructionBox = new TextBox { Text = _settings.Instruction, TextWrapping = TextWrapping.Wrap, AcceptsReturn = true, Height = 64, VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
            // Empty is a real choice, so it says what it means rather than looking unfinished.
            var instructionHint = new TextBlock
            {
                Text = "No instruction: the narrator reads with nothing but the text.", Margin = new Thickness(6, 4, 6, 0),
                Foreground = Brushes.Gray, IsHitTestVisible = false, TextWrapping = TextWrapping.Wrap
            };
            var instructionCell = new Grid { Margin = new Thickness(0, 4, 0, 4) };
            instructionCell.Children.Add(_instructionBox);
            instructionCell.Children.Add(instructionHint);
            _left.Children.Add(instructionCell);
            instructionHint.Visibility = _instructionBox.Text.Trim().Length == 0 ? Visibility.Visible : Visibility.Collapsed;
            _instructionBox.TextChanged += (s, e) => instructionHint.Visibility = _instructionBox.Text.Trim().Length == 0 ? Visibility.Visible : Visibility.Collapsed;
            _savePreset = Dialogs.Button("Save as preset...");
            _deletePreset = Dialogs.Button("Delete preset");
            _left.Children.Add(Dialogs.Row(new UIElement[] { _savePreset, _deletePreset }));

            _left.Children.Add(Dialogs.Heading("Emotion cues"));
            _directBox = Dialogs.Check("Add a cue to lines tagged with how they are said");
            _directBox.IsChecked = _settings.Direct;
            _left.Children.Add(_directBox);
            var cueExample = Dialogs.Note("“Go,” she whispered  →  “whispered” is added to the instruction.");
            cueExample.Margin = new Thickness(22, 0, 0, 4);
            _left.Children.Add(cueExample);
            _cueBox = new TextBox { Text = _settings.Cue, TextWrapping = TextWrapping.Wrap, Height = 48, VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
            var cuePanel = new StackPanel();
            cuePanel.Children.Add(_cueBox);
            cuePanel.Children.Add(Dialogs.Note("Added after the instruction when a line has a cue. {cue} becomes the cue itself."));
            // The original wording is always one click away, so trying another loses nothing.
            var restoreCue = Dialogs.Button("Restore default wording");
            restoreCue.HorizontalAlignment = HorizontalAlignment.Left;
            restoreCue.Click += (s, e) => _cueBox.Text = QwenNarrator.DefaultCue;
            Action refreshRestore = () => restoreCue.IsEnabled = _cueBox.Text.Trim() != QwenNarrator.DefaultCue;
            _cueBox.TextChanged += (s, e) => refreshRestore();
            refreshRestore();
            cuePanel.Children.Add(restoreCue);
            var cueFold = Fold("Cue wording", cuePanel);
            cueFold.Margin = new Thickness(22, 2, 0, 2);

            // ---- Breeze's own settings: shown once Breeze is installed; greyed, saying why, while
            // Qwen is chosen at the top (the window's one rule for what only one narrator has).
            _strengthSlider = new Slider
            {
                Minimum = 1, Maximum = 10, TickFrequency = 0.5, IsSnapToTickEnabled = true, Width = 220,
                Value = _settings.BreezeStrength, VerticalAlignment = VerticalAlignment.Center
            };
            _strengthValue = new TextBlock
            {
                Width = 36, VerticalAlignment = VerticalAlignment.Center, TextAlignment = TextAlignment.Center,
                FontWeight = FontWeights.SemiBold
            };
            var strengthBadge = new Border
            {
                Child = _strengthValue, CornerRadius = new CornerRadius(4),
                Padding = new Thickness(6, 2, 6, 2), Margin = new Thickness(8, 0, 0, 0),
                Background = new SolidColorBrush(Color.FromArgb(0x24, 0x80, 0x80, 0x80)),
                VerticalAlignment = VerticalAlignment.Center
            };
            ShowStrength();
            _breezePanel = new StackPanel();
            _breezeWhy = Dialogs.Note("Breeze only.");
            _breezeWhy.Margin = new Thickness(22, 0, 0, 4);
            if (_haveBreeze)
            {
                var strengthLabel = new TextBlock { Text = "Emotion strength", Width = 120, VerticalAlignment = VerticalAlignment.Center };
                _breezePanel.Margin = new Thickness(22, 4, 0, 0);
                _breezePanel.ToolTip = "How hard Breeze follows an instruction: an emotion cue, your own words in square brackets "
                    + "or a mood tag such as [sad]. 1 barely; 4 is Breeze's own recommendation; higher pushes harder and may start to sound strained. "
                    + "A tag's own number, [sad:9], wins for its line; a cast character has their own on Cast for this book. "
                    + "Narration with no instruction is not affected. Above 1, those lines take about half as long again to prepare.";
                _breezePanel.Children.Add(Dialogs.Row(new UIElement[] { strengthLabel, _strengthSlider, strengthBadge }));
                _breezePanel.Children.Add(Dialogs.Note("1 barely · 4 recommended · 10 strongest. [sad:9] sets one line."));
                _left.Children.Add(_breezePanel);
                _left.Children.Add(_breezeWhy);
            }
        }

        /// <summary>
        /// A voice's description can be selected and copied (Ed, 2026-10-09): read-only text, drawn as
        /// a note is -- no box, no border -- so it looks the same as before.
        /// </summary>
        private TextBox Selectable()
        {
            return new TextBox
            {
                IsReadOnly = true, TextWrapping = TextWrapping.Wrap, BorderThickness = new Thickness(0),
                Background = Brushes.Transparent, Padding = new Thickness(0), Opacity = 0.72, Margin = new Thickness(0, 0, 0, 8),
                Cursor = Cursors.IBeam
            };
        }

        private void ShowStrength()
        {
            _strengthValue.Text = _strengthSlider.Value.ToString("0.#");
        }

        private void JoinReading()
        {
            _reading = new Grid();
            _reading.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star), MinWidth = 360 });
            _reading.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star), MinWidth = 360 });
            var leftScroll = Dialogs.Scrolling(_left);
            leftScroll.Margin = new Thickness(0, 0, 12, 0);
            Grid.SetColumn(leftScroll, 0);
            Grid.SetColumn(_tryCard, 1);
            _reading.Children.Add(leftScroll);
            _reading.Children.Add(_tryCard);
        }

        private void WatchPresets()
        {
            // ---- presets: the built-in starting points, then the reader's own
            _presetItems = new List<PresetItem>();
        }

        private void RefreshPresetButtons()
        {
            var sel = _presetBox.SelectedItem as PresetItem;
            _deletePreset.IsEnabled = sel != null && sel.Mine;
        }

        private void FillPresets(string select)
        {
            _presetItems.Clear();
            foreach (var kv in QwenNarrator.BuiltInPresets) _presetItems.Add(new PresetItem { Name = kv.Key, Text = kv.Value });
            foreach (var kv in QwenNarrator.LoadPresets(_cacheDir)) _presetItems.Add(new PresetItem { Name = kv.Key, Text = kv.Value, Mine = true });
            _syncing = true;
            _presetBox.Items.Clear();
            foreach (var p in _presetItems) _presetBox.Items.Add(p);
            // The preset the box's text is, if any: which one is in use shows, and an edit
            // shows as no preset rather than as the one it started from.
            string text = _instructionBox.Text.Trim();
            _presetBox.SelectedItem = _presetItems.Find(p => p.Name == select && p.Text.Trim() == text) ?? _presetItems.Find(p => p.Text.Trim() == text);
            _syncing = false;
            RefreshPresetButtons();
        }

        private void WatchPresetButtons()
        {
            _savePreset.Click += (s, e) =>
            {
                var sel = _presetBox.SelectedItem as PresetItem;
                string name = Dialogs.Ask(_win, "Save as preset", "A name for this instruction. Saving under the name of one of your presets replaces it.", sel != null && sel.Mine ? sel.Name : "");
                if (name == null) return;
                if (name.Length == 0) { Say("A preset needs a name."); return; }
                foreach (var kv in QwenNarrator.BuiltInPresets)
                    if (string.Equals(kv.Key, name, StringComparison.OrdinalIgnoreCase)) { Say("\"" + kv.Key + "\" is a built-in preset; choose another name."); return; }
                try
                {
                    var mine = QwenNarrator.LoadPresets(_cacheDir);
                    int at = mine.FindIndex(kv => string.Equals(kv.Key, name, StringComparison.OrdinalIgnoreCase));
                    var entry = new KeyValuePair<string, string>(name, _instructionBox.Text.Trim());
                    if (at >= 0) mine[at] = entry; else mine.Add(entry);
                    QwenNarrator.SavePresets(_cacheDir, mine);
                    FillPresets(name);
                    UpdateA();
                    Say((at >= 0 ? "Updated" : "Saved") + " the preset \"" + name + "\".");
                }
                catch (Exception ex) { Say("Could not save the preset: " + ex.Message); }
            };
            _deletePreset.Click += (s, e) =>
            {
                var p = _presetBox.SelectedItem as PresetItem;
                if (p == null || !p.Mine) return;
                if (ThemedPrompt.Show(_win, "Delete the preset \"" + p.Name + "\"? The instruction in the box stays as it is.", "Narrator",
                                    MessageBoxButton.OKCancel, MessageBoxImage.Question) != MessageBoxResult.OK) return;
                try
                {
                    var mine = QwenNarrator.LoadPresets(_cacheDir);
                    mine.RemoveAll(kv => kv.Key == p.Name);
                    QwenNarrator.SavePresets(_cacheDir, mine);
                    FillPresets(null);
                    UpdateA();
                    Say("Deleted the preset \"" + p.Name + "\".");
                }
                catch (Exception ex) { Say("Could not delete the preset: " + ex.Message); }
            };
            FillPresets(null);
        }
    }
}
