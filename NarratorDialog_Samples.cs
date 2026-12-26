using System;
using System.Collections.Generic;
using System.IO;
using System.Windows;
using System.Windows.Controls;

namespace TypoZen
{
    // Narrator Manager: Play sample, and the line it says.
    internal sealed partial class NarratorDialog
    {


        private void WatchSamples()
        {
            _playVoice.Click += (s, e) => PlaySample(_voiceBox.SelectedItem as VoiceItem);
            _libPlay.Click += (s, e) => PlaySample(_libList.SelectedItem as VoiceItem);
            _playVoice.ContextMenu = SampleMenu(_playVoice);
            _libPlay.ContextMenu = SampleMenu(_libPlay);
            _sampleOpt.Click += (s, e) =>
            {
                _playVoice.ContextMenu.PlacementTarget = _sampleOpt;
                _playVoice.ContextMenu.Placement = System.Windows.Controls.Primitives.PlacementMode.Bottom;
                _playVoice.ContextMenu.IsOpen = true;
            };
            _libPlayOpt.Click += (s, e) =>
            {
                _libPlay.ContextMenu.PlacementTarget = _libPlayOpt;
                _libPlay.ContextMenu.Placement = System.Windows.Controls.Primitives.PlacementMode.Bottom;
                _libPlay.ContextMenu.IsOpen = true;
            };
            // A disabled button gets no right-click; it is only disabled while something else runs.
            ContextMenuService.SetShowOnDisabled(_playVoice, true);
            ContextMenuService.SetShowOnDisabled(_libPlay, true);
            ContextMenuService.SetShowOnDisabled(_sampleOpt, true);
            ContextMenuService.SetShowOnDisabled(_libPlayOpt, true);
        }

        private void PlayOwnSample(VoiceItem v)
        {
            if (!_narratorReady) { Say("The narrator is still starting: try again in a moment."); return; }
            string id = v != null ? v.Id : "";
            string text = string.IsNullOrWhiteSpace(_settings.SampleText) ? DefaultSample : _settings.SampleText.Trim();
            string told = (_settings.SampleInstruction ?? "").Trim();
            double strength = _side.Breeze ? _strengthSlider.Value : 0;
            Work("Reading the sample line in this voice:", 10, () =>
            {
                EnsureNarrator();
                var block = new Dictionary<string, object> { { "id", 0 }, { "text", text }, { "role", "narration" }, { "instruction", told } };
                var body = new Dictionary<string, object> { { "voice", id }, { "instruction", "" }, { "blocks", new object[] { block } }, { "reading", 0 } };
                if (strength > 0) body["strength"] = strength;
                PlayRendered(body);
            });
        }

        /// <summary>Has the narrator read one piece, and plays it. Off the UI thread.</summary>
        private void PlayRendered(Dictionary<string, object> body)
        {
            var d = Json.Read(_side.Engine.Call("POST", "/render", Json.Text(body), 120000));
            object items, priv;
            Dictionary<string, object> item = null;
            if (d != null && d.TryGetValue("items", out items))
                foreach (var o in (items as System.Collections.IEnumerable) ?? new object[0])
                    if ((item = o as Dictionary<string, object>) != null) break;
            if (item == null) { Say("Nothing came back to play."); return; }
            bool isPrivate = item.TryGetValue("private", out priv) && true.Equals(priv);
            string folder = isPrivate && !string.IsNullOrEmpty(_side.Engine.PrivateCacheDir) ? _side.Engine.PrivateCacheDir : _side.Engine.CacheDir(_cacheDir);
            _win.Dispatcher.Invoke((Action)(() => Play(System.IO.Path.Combine(folder, Json.String(item, "file")))));
            Say("");
        }

        private void PlaySample(VoiceItem v)
        {
            if (!string.IsNullOrWhiteSpace(_settings.SampleText) || !string.IsNullOrWhiteSpace(_settings.SampleInstruction)) { PlayOwnSample(v); return; }
            if (v != null && !string.IsNullOrEmpty(v.Preview) && System.IO.File.Exists(v.Preview)) { Play(v.Preview); return; }
            if (!_narratorReady) { Say("This voice has no recording yet, and the narrator is still starting: try again in a moment."); return; }
            string id = v != null ? v.Id : "";
            Work("Rendering a sample in this voice:", 15, () =>
            {
                EnsureNarrator();
                string json = _side.Engine.Call("POST", "/preview", Json.Text(
                    new Dictionary<string, object> { { "voice", id }, { "style", "" } }), 120000);
                var d = Json.Read(json);
                _win.Dispatcher.Invoke((Action)(() => Play(Convert.ToString(d["file"]))));
                Say("");
            });
        }

        /// <summary>
        /// Right-click a Sample button: the line it says and how, saved at once with the narrator
        /// settings, and the way back to the voice's own recording.
        /// </summary>
        private void SaveSample(string text, string told)
        {
            _settings.SampleText = text ?? "";
            _settings.SampleInstruction = told ?? "";
            try
            {
                var onDisk = QwenNarrator.LoadSettings(_cacheDir);
                onDisk.SampleText = _settings.SampleText;
                onDisk.SampleInstruction = _settings.SampleInstruction;
                QwenNarrator.SaveSettings(_cacheDir, onDisk);
            }
            catch (Exception ex) { Say("Could not save the sample: " + ex.Message); }
        }

        private ContextMenu SampleMenu(FrameworkElement owner2)
        {
            var m = new ContextMenu();
            var text = new MenuItem { Header = "Change sample text..." };
            var told = new MenuItem { Header = "Change sample instruction..." };
            var reset = new MenuItem { Header = "Use the default sample" };
            text.Click += (s, e) =>
            {
                string t = Dialogs.Ask(_win, "Sample text", "What Play sample says in each voice.", string.IsNullOrWhiteSpace(_settings.SampleText) ? DefaultSample : _settings.SampleText);
                if (t == null) return;
                SaveSample(t.Trim() == DefaultSample ? "" : t.Trim(), _settings.SampleInstruction);
                Say("Play sample now says your line.");
            };
            told.Click += (s, e) =>
            {
                string t = Dialogs.Ask(_win, "Sample instruction", "How the sample is said, e.g. angry and fast. Empty for none.", _settings.SampleInstruction ?? "");
                if (t == null) return;
                SaveSample(_settings.SampleText, t.Trim());
                Say(t.Trim().Length == 0 ? "The sample is said with no instruction." : "The sample is said: " + t.Trim() + ".");
            };
            reset.Click += (s, e) => { SaveSample("", ""); Say("Play sample plays each voice's own recording again."); };
            m.Items.Add(text);
            m.Items.Add(told);
            m.Items.Add(reset);
            // Opened in a window of its own: handed the theme just before (see the voice list's menu).
            owner2.ContextMenuOpening += (s, e) =>
            {
                var ms = owner2.TryFindResource(typeof(ContextMenu)) as Style;
                var its = owner2.TryFindResource(typeof(MenuItem)) as Style;
                if (ms != null && m.Style != ms) m.Style = ms;
                if (its != null) m.ItemContainerStyle = its;
                reset.IsEnabled = !string.IsNullOrWhiteSpace(_settings.SampleText) || !string.IsNullOrWhiteSpace(_settings.SampleInstruction);
            };
            return m;
        }
    }
}
