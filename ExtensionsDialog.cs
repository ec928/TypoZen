using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace TypoZen
{
    /// <summary>
    /// The Extensions window: what is available, what is installed, and its size. One card for each;
    /// a card is the same whether it is a download or a narrator, which only differ in what
    /// installs them (Card.Narrator) and what Remove leaves behind.
    /// </summary>
    internal sealed class ExtensionsDialog
    {
        private sealed class Card
        {
            /// <summary>The extension as chosen now: Kokoro's precision and Whisper's size are choices on the card.</summary>
            public Func<ExtensionInfo> Now;
            public NarratorExtension Narrator;      // null for a plain download
            public ComboBox Choice;
            public Func<int> InstalledChoice;       // which of the choices is on the disk; -1 for none
            public TextBlock State;
            public Button Button, ClearAudio;
            public Action Cancel;                   // set while it installs
        }

        private sealed class Sizes { public long All, Audio, Compiled, Missing; public int NewFiles; }

        /// <summary>As last measured, shown until it has been measured again: a big folder takes a moment.</summary>
        private static readonly Dictionary<string, Sizes> _sizes = new Dictionary<string, Sizes>();

        private readonly string _cacheDir;
        private readonly Action _changed;
        private readonly Action<string> _installed;
        private readonly Window _win;
        private readonly List<Card> _cards = new List<Card>();
        private readonly TextBlock _status = new TextBlock { TextTrimming = TextTrimming.CharacterEllipsis, Opacity = 0.85, VerticalAlignment = VerticalAlignment.Center };
        private readonly ProgressBar _bar = new ProgressBar { Height = 5, Margin = new Thickness(0, 0, 0, 4), Visibility = Visibility.Collapsed, Maximum = 1000 };

        /// <param name="installed">Given the id of an extension that has just been
        /// installed, for whatever should follow from having it.</param>
        public static void Show(Window owner, string cacheDir, Action changed, Action<string> installed, Func<bool> onlineVoices, Action<bool> setOnlineVoices)
        {
            // Not swallowed: a dialog that fails to open is invisible twice over if the
            // reason is thrown away, which cost an afternoon the first time.
            new ExtensionsDialog(owner, cacheDir, changed, installed, onlineVoices, setOnlineVoices)._win.ShowDialog();
        }

        private ExtensionsDialog(Window owner, string cacheDir, Action changed, Action<string> installed, Func<bool> onlineVoices, Action<bool> setOnlineVoices)
        {
            _cacheDir = cacheDir;
            _changed = changed;
            _installed = installed;
            _win = Dialogs.Make(owner, "Extensions", 980, 740, 820, 520);

            var left = Column("Reading & Reference");
            var right = Column("Neural Narrators");
            if (onlineVoices != null) AddOnlineVoices(left, onlineVoices, setOnlineVoices);
            AddKokoro(left);
            var wiktionary = ExtensionCatalog.Wiktionary(cacheDir);
            Add(left, () => wiktionary, "Offline TSV");
            AddWhisper(left);
            // Breeze first (preferred narrator), then Qwen
            var breeze = ExtensionCatalog.Breeze(cacheDir);
            Add(right, () => breeze, "3B Model · CUDA");
            var qwen = ExtensionCatalog.Qwen(cacheDir);
            Add(right, () => qwen, "1.7B Model · CUDA");

            var columns = new Grid();
            foreach (double width in new[] { 1.0, 0, 1.0 })
                columns.ColumnDefinitions.Add(new ColumnDefinition { Width = width > 0 ? new GridLength(width, GridUnitType.Star) : new GridLength(18) });
            Grid.SetColumn(right, 2);
            columns.Children.Add(left);
            columns.Children.Add(right);
            var middle = Dialogs.Scrolling(columns);
            middle.Padding = new Thickness(22, 0, 22, 4);

            var header = new StackPanel { Margin = new Thickness(22, 14, 22, 10) };
            header.Children.Add(new TextBlock { Text = "Extensions", FontSize = 18, FontWeight = FontWeights.SemiBold });
            header.Children.Add(Dialogs.Text("Optional extras that are too large to bundle with TypoZen. Nothing here is downloaded "
                + "unless you choose to install it, and removing an extension restores the default menus.", 0.75, 4));

            var close = Dialogs.Button("Close");
            close.Width = 90;
            close.Margin = new Thickness(16, 0, 0, 0);
            close.IsCancel = true;
            DockPanel.SetDock(close, Dock.Right);
            var progress = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            progress.Children.Add(_bar);
            progress.Children.Add(_status);
            var foot = new DockPanel();
            foot.Children.Add(close);
            foot.Children.Add(progress);

            var all = new DockPanel();
            var footer = DialogTheme.MakeFooter(_win, foot, new Thickness(22, 10, 22, 10), new Thickness(0));
            DockPanel.SetDock(header, Dock.Top);
            DockPanel.SetDock(footer, Dock.Bottom);
            foreach (var part in new UIElement[] { header, footer, middle }) all.Children.Add(part);
            _win.Content = all;

            RefreshAll();
            _win.Closing += (s, e) =>
            {
                // Open again, it would let a narrator be installed into the folder still being deleted.
                if (_deleting) { e.Cancel = true; return; }
                foreach (var c in _cards) if (c.Cancel != null) c.Cancel();
            };
        }

        // ---- The cards --------------------------------------------------------------------

        private static StackPanel Column(string title)
        {
            var col = new StackPanel();
            col.Children.Add(new TextBlock { Text = title, FontWeight = FontWeights.SemiBold, FontSize = 12.5, Opacity = 0.65, Margin = new Thickness(2, 0, 0, 8) });
            return col;
        }

        private static SolidColorBrush Grey(byte alpha) { return new SolidColorBrush(Color.FromArgb(alpha, 128, 128, 128)); }

        private static Border Box(double corner, byte edge, byte fill, Thickness padding, UIElement child)
        {
            return new Border
            {
                CornerRadius = new CornerRadius(corner), BorderThickness = new Thickness(1), BorderBrush = Grey(edge), Background = Grey(fill),
                Padding = padding, Child = child
            };
        }

        private static TextBlock Small(string text, double size, double opacity, double above)
        {
            var t = Dialogs.Text(text, opacity, above);
            t.FontSize = size;
            return t;
        }

        /// <summary>A card's frame: its title, a badge on the right, and what it is. More goes under that.</summary>
        private static StackPanel AddFrame(StackPanel column, string title, string badge, string warning, string blurb)
        {
            var tag = Small(badge, 10.5, 0.8, 0);
            tag.FontWeight = FontWeights.Medium;
            var name = new TextBlock { Text = title, FontWeight = FontWeights.SemiBold, FontSize = 13.5, VerticalAlignment = VerticalAlignment.Center };
            var panel = new StackPanel();
            panel.Children.Add(Dialogs.Ends(name, Box(4, 35, 20, new Thickness(6, 2, 6, 2), tag)));
            if (warning != null) panel.Children.Add(Small(warning, 11, 0.7, 2));
            panel.Children.Add(Small(blurb, 11.5, 0.85, 6));
            var box = Box(6, 40, 12, new Thickness(14, 10, 14, 10), panel);
            box.Margin = new Thickness(0, 0, 0, 10);
            column.Children.Add(box);
            return panel;
        }

        private static Button Action(string text, double before = 0)
        {
            return new Button { Content = text, Width = 95, Height = 26, Margin = new Thickness(before, 0, 0, 0) };
        }

        private StackPanel Add(StackPanel column, Func<ExtensionInfo> now, string badge, Card card = null)
        {
            var info = now();
            card = card ?? new Card();
            card.Now = now;
            card.Narrator = NarratorExtension.For(info.Id);
            card.State = Small("", 11.5, 0.85, 7);
            card.Button = Action("Install");
            card.ClearAudio = Action("Clear audio", 8);
            card.Button.Click += (s, e) => Pressed(card);
            card.ClearAudio.Click += (s, e) => ClearAudio(card);
            var panel = AddFrame(column, info.Title, badge, card.Narrator != null ? "Experimental · Runs local model on NVIDIA GPU" : null, info.Blurb);
            if (card.Choice != null)
            {
                card.Choice.Height = 26;
                card.Choice.HorizontalAlignment = HorizontalAlignment.Left;
                card.Choice.Margin = new Thickness(0, 4, 0, 0);
                card.Choice.SelectionChanged += (s, e) => Refresh(card);
                panel.Children.Add(card.Choice);
            }
            panel.Children.Add(card.State);
            var buttons = Dialogs.Row(card.Button, card.ClearAudio);
            buttons.Margin = new Thickness(0, 5, 0, 0);
            panel.Children.Add(buttons);
            _cards.Add(card);
            return panel;
        }

        /// <summary>Kokoro's two precisions are one extension with a choice, not two extensions.</summary>
        private void AddKokoro(StackPanel column)
        {
            var card = new Card { Choice = new ComboBox { Width = 230 } };
            // From the file list, as the card's own "to download" figure is: typed in by hand,
            // these said 186 / 348 MB long after the voices went from 14 to 28.
            card.Choice.Items.Add("Standard - " + Dialogs.Size(ExtensionCatalog.Kokoro(_cacheDir, false).DownloadBytes) + " download");
            card.Choice.Items.Add("Full precision - " + Dialogs.Size(ExtensionCatalog.Kokoro(_cacheDir, true).DownloadBytes) + " download");
            card.InstalledChoice = () =>
            {
                string model = ExtensionCatalog.KokoroModelName(_cacheDir);
                return model == "" ? -1 : model == "fp32" ? 1 : 0;
            };
            card.Choice.SelectedIndex = Math.Max(0, card.InstalledChoice());
            var panel = Add(column, () => ExtensionCatalog.Kokoro(_cacheDir, card.Choice.SelectedIndex == 1), "WebGPU Neural", card);
            panel.Children.Insert(panel.Children.IndexOf(card.Choice), Small("Model precision:", 11, 0.7, 6));
        }

        private void AddWhisper(StackPanel column)
        {
            var card = new Card { Choice = new ComboBox { Width = 320 }, InstalledChoice = () => ExtensionCatalog.WhisperInstalledIndex(_cacheDir) };
            foreach (var m in ExtensionCatalog.WhisperModels)
                card.Choice.Items.Add(m.Label + " - " + Dialogs.Size(m.Bytes + ExtensionCatalog.WhisperRuntimeBytes) + (m.Recommended ? " (recommended)" : ""));
            card.Choice.SelectedIndex = card.InstalledChoice() >= 0 ? card.InstalledChoice() : ExtensionCatalog.WhisperRecommendedIndex;
            var panel = Add(column, () => ExtensionCatalog.Whisper(_cacheDir, card.Choice.SelectedIndex), "Speech to text · CPU", card);
            int at = panel.Children.IndexOf(card.Choice);
            panel.Children.Insert(at + 1, Small("The choice is fixed once it is installed. Remove it to pick another size.", 11, 0.7, 4));
            panel.Children.Insert(at, Small("Model:", 11, 0.7, 6));
        }

        private void AddOnlineVoices(StackPanel column, Func<bool> get, Action<bool> set)
        {
            var panel = AddFrame(column, "Microsoft Natural voices", "Cloud · Edge Speech", null,
                "Stream studio-quality natural voices (Jenny, Sonia, Guy, Ryan, Libby, and 30+ international voices) via Microsoft's cloud speech service. Zero local disk footprint.\n\n"
                + "• Privacy notice: Reading aloud sends the text to Microsoft\n"
                + "• Privacy Mode: Blocked automatically when Privacy Mode is on");
            var state = Small("", 11.5, 0.85, 7);
            state.Margin = new Thickness(0, 7, 0, 5);
            var button = Action("");
            button.HorizontalAlignment = HorizontalAlignment.Left;
            System.Action show = () =>
            {
                state.Text = get() ? "Enabled · Online voices available in voice menus" : "Disabled (default) · Zero network traffic";
                button.Content = get() ? "Disable" : "Enable";
            };
            show();
            button.Click += (s, e) => { set(!get()); show(); _changed(); };
            panel.Children.Add(state);
            panel.Children.Add(button);
        }

        // ---- What a card says --------------------------------------------------------------

        private void RefreshAll() { foreach (var c in _cards) Refresh(c); }

        private void Refresh(Card c)
        {
            var now = c.Now();
            bool on = now.Installed;
            if (c.Choice != null)
            {
                if (on && c.InstalledChoice() >= 0) c.Choice.SelectedIndex = c.InstalledChoice();
                c.Choice.IsEnabled = !on && c.Cancel == null;
            }
            c.ClearAudio.Visibility = c.Narrator != null && on ? Visibility.Visible : Visibility.Collapsed;
            if (!on)
            {
                c.Button.Content = c.Cancel != null ? "Cancel" : "Install";
                string voices = Path.Combine(now.Dir, "voices");
                c.State.Text = c.Narrator == null ? "Not installed · " + Dialogs.Size(now.DownloadBytes) + " to download"
                    : File.Exists(c.Narrator.Installer().InstallFlag(_cacheDir)) ? "Incomplete download (resumes on Install)"
                    : "Not installed · ~" + Dialogs.Size(c.Narrator.DownloadBytes) + " to download"
                        + (Directory.Exists(voices) && Directory.GetDirectories(voices).Length > 0 ? " · Saved voices kept" : "");
                return;
            }
            Sizes known;
            _sizes.TryGetValue(now.Id, out known);
            Describe(c, known);
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    var measured = new Sizes { All = Folders.Size(now.Dir), Missing = now.MissingBytes(), NewFiles = now.Missing().Count };
                    if (c.Narrator != null) measured.Audio = Folders.Size(c.Narrator.AudioDir(_cacheDir));
                    // What the browser compiled of Kokoro's engine, kept outside its folder.
                    if (now.Id == ExtensionCatalog.KokoroId)
                        measured.Compiled = Folders.Size(Path.Combine(_cacheDir, "EBWebView", "Default", "Code Cache", "wasm"));
                    _win.Dispatcher.BeginInvoke((Action)(() =>
                    {
                        _sizes[now.Id] = measured;
                        if (c.Now().Installed) Describe(c, measured);       // it may have been removed meanwhile
                    }));
                }
                catch (Exception fault) { Fault.Report(fault); }
            });
        }

        private static void Describe(Card c, Sizes n)
        {
            c.Button.Content = c.Cancel != null ? "Cancel" : n != null && n.Missing > 0 ? "Update" : "Remove";
            c.ClearAudio.IsEnabled = n != null && n.Audio > 0;
            c.State.Text = "Installed" + (n == null ? "" : " · " + Dialogs.Size(n.All) + " on disk"
                + (n.Audio > 0 ? " (" + Dialogs.Size(n.Audio) + " audio cache)" : "")
                + (n.Missing > 0 ? " (" + n.NewFiles + (n.NewFiles == 1 ? " new file" : " new files") + " to download, " + Dialogs.Size(n.Missing) + ")"
                    : n.Compiled > 0 ? " + " + Dialogs.Size(n.Compiled) + " compiled engine" : ""));
        }

        // ---- What a card does --------------------------------------------------------------

        private bool _deleting;

        /// <summary>Measuring or deleting a folder of gigabytes, with the window alive; then `done`, on its thread.</summary>
        private void Off(string status, Action work, Action done)
        {
            _deleting = true;
            _status.Text = status;
            var worker = new Thread(() =>
            {
                try { work(); } catch (Exception fault) { Fault.Report(fault); }
                _win.Dispatcher.BeginInvoke((Action)(() => { _deleting = false; _status.Text = ""; done(); }));
            });
            worker.IsBackground = true;
            worker.Start();
        }

        private void Pressed(Card c)
        {
            if (_deleting) return;
            var now = c.Now();
            if (c.Cancel != null) { _status.Text = "Stopping..."; c.Cancel(); }
            else if (now.Installed && now.MissingBytes() == 0) Remove(c, now);
            else Install(c, now);
        }

        private bool Agreed(string text, string title = "Extensions", MessageBoxImage image = MessageBoxImage.Question)
        {
            return ThemedPrompt.Show(_win, text, title, MessageBoxButton.OKCancel, image) == MessageBoxResult.OK;
        }

        private void ClearAudio(Card c)
        {
            if (_deleting) return;
            string dir = c.Narrator.AudioDir(_cacheDir);
            long size = 0;
            Off("Looking how much there is...", () => size = Folders.Size(dir), () =>
            {
                if (!Agreed("Delete the narration audio? " + Dialogs.Size(size) + " will be deleted, and anything narrated again will render again.")) return;
                // The narrator writes into this folder; stopped first so nothing is
                // half-written into it while it goes. It starts again on the next Narrate.
                c.Narrator.Stop();
                Off("Deleting...", () => { ExtensionInstaller.Purge(dir, true); size = Folders.Size(dir); }, () =>
                {
                    Changed(c);
                    _status.Text = size > 0 ? "Some narration audio could not be deleted." : "Narration audio deleted.";
                });
            });
        }

        private void Remove(Card c, ExtensionInfo now)
        {
            // Narration's voices cannot be downloaded again -- the same description
            // makes a different person -- so Remove takes the program, its models and
            // the audio, and keeps the voices, casts and settings for when it is set up
            // again. It used to delete the whole folder, voices included, without a word.
            var parts = new List<string>();
            if (c.Narrator == null) parts.Add(now.Dir);
            else foreach (string part in c.Narrator.RemovableParts) parts.Add(Path.Combine(now.Dir, part));
            long goes = 0;
            Off("Looking how much there is...", () => { foreach (string part in parts) goes += Folders.Size(part); }, () => RemoveParts(c, now, parts, goes));
        }

        private void RemoveParts(Card c, ExtensionInfo now, List<string> parts, long goes)
        {
            if (!Agreed("Remove " + now.Title + "? " + (c.Narrator == null ? Dialogs.Size(goes) + " will be deleted."
                : "The program and its models, " + Dialogs.Size(goes) + ", will be deleted. "
                  + "Your voices, casts and narrator settings are kept, and are there again if it is set up again."))) return;
            // Hand it back before deleting it: while the reader has this
            // dictionary chosen, the application is the thing reading the file.
            _changed();
            // The narrator runs out of this folder; a running python.exe would
            // hold its own files and most of the folder would stay behind.
            if (c.Narrator != null) c.Narrator.Stop();
            Off("Removing " + now.Title + "...", () => { foreach (string part in parts) ExtensionInstaller.Purge(part, true); }, () =>
            {
                Changed(c);
                _changed();
                _status.Text = now.Installed
                    ? "Some of " + now.Title + " could not be removed -- close TypoZen and delete the folder by hand."
                    : now.Title + " removed.";
            });
        }

        private void Changed(Card c)
        {
            _sizes.Remove(c.Now().Id);
            RefreshAll();
        }

        private void Install(Card c, ExtensionInfo now)
        {
            // One at a time: they share the bar and the line that says how far it is.
            var other = _cards.Find(x => x.Cancel != null);
            if (other != null) { _status.Text = other.Now().Title + " is still installing. Wait for it, or cancel it first."; return; }

            Func<ExtensionInstaller.Progress, string> install;
            if (c.Narrator == null)
            {
                var installer = new ExtensionInstaller();
                install = report => installer.Install(now, report);
                c.Cancel = installer.Cancel;
            }
            else
            {
                var installer = c.Narrator.Installer();
                string why = installer.Preflight(_cacheDir);
                if (why != null) { _status.Text = why; return; }
                // Asked on a fresh install, not when carrying on from a cancelled one.
                if (!File.Exists(installer.InstallFlag(_cacheDir)) && !Agreed(installer.Name + " is experimental.\n\n"
                    + "Install downloads about " + Dialogs.Size(c.Narrator.DownloadBytes) + " from other parties' "
                    + "servers (github.com, pypi.org, download.pytorch.org and huggingface.co) and runs a "
                    + "large speech model on your graphics card. It has been tested on one PC only.\n\n"
                    + (c.Narrator.Licence != null ? c.Narrator.Licence + "\n\n" : "")
                    + "Download and use it at your own risk. Install?", installer.Name, MessageBoxImage.Warning)) return;
                // Breeze's install ends by loading its model to prepare the graphics card; a
                // narrator already on the card would leave too little room for it.
                foreach (var n in NarratorEngine.All) n.Stop();
                install = report => installer.Install(_cacheDir, AppDomain.CurrentDomain.BaseDirectory, report);
                c.Cancel = installer.Cancel;
            }
            Refresh(c);
            _bar.Visibility = Visibility.Visible;
            _bar.IsIndeterminate = true;
            _status.Text = "Starting...";
            var worker = new Thread(() =>
            {
                string problem = install((done, total, what) => _win.Dispatcher.BeginInvoke((Action)(() =>
                {
                    _bar.IsIndeterminate = total <= 0;
                    if (total > 0) _bar.Value = (double)done / total * 1000.0;
                    _status.Text = what + (total > 0 ? "   " + Dialogs.Size(done) + " of " + Dialogs.Size(total) : "");
                })));
                _win.Dispatcher.BeginInvoke((Action)(() => Finished(c, now, problem)));
            });
            worker.IsBackground = true;
            worker.Start();
        }

        private void Finished(Card c, ExtensionInfo now, string problem)
        {
            bool narrator = c.Narrator != null;
            c.Cancel = null;
            _bar.IsIndeterminate = false;
            _bar.Visibility = Visibility.Collapsed;
            Changed(c);
            if (problem == null)
            {
                _status.Text = narrator ? c.Narrator.ReadyText : now.Title + " is ready.";
                _changed();
                _installed(now.Id);
            }
            else if (problem == "cancelled")
                _status.Text = narrator ? "Install stopped. What was downloaded is kept; Install continues from there." : "Install cancelled - nothing was kept.";
            else
                _status.Text = "Install failed: " + problem + (narrator ? " Details are in install.log in the extension folder." : "");
        }
    }
}
