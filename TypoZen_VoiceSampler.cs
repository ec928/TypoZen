using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace TypoZen
{
    /// <summary>
    /// The Voice Sampler: hear any voice say a line before choosing it. It plays through
    /// PlayVoiceSample and chooses through ChooseVoice, as the menus do (TypoZen_Voices.cs).
    /// </summary>
    public partial class TypoZenWindow
    {
        /// <summary>Told when a Kokoro sample starts to sound, while the sampler is open.</summary>
        private Action<string> _samplePlaying;

        private void ShowVoiceSampler()
        {
            var win = Dialogs.Make(this, "Voice Sampler", 720, 500, 600, 400);
            win.FontFamily = FontFamily;
            win.UseLayoutRounding = true;
            TextOptions.SetTextFormattingMode(win, TextFormattingMode.Display);
            TextOptions.SetTextRenderingMode(win, TextRenderingMode.ClearType);
            var subtleTxBrush = (Brush)win.FindResource("TzMuted");
            var accentBrush = (Brush)win.FindResource("TzAccent");

            var rootGrid = new Grid();
            rootGrid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            rootGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            var contentGrid = new Grid { Margin = new Thickness(20, 16, 20, 12) };
            contentGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(300) });
            contentGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(30) });
            contentGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            // Left side: Voice list
            var listBox = new ListBox { HorizontalContentAlignment = HorizontalAlignment.Stretch };
            ScrollViewer.SetHorizontalScrollBarVisibility(listBox, ScrollBarVisibility.Disabled);

            Action<string> addHeader = (title) => {
                var tb = new TextBlock { Text = title, FontWeight = FontWeights.SemiBold, Foreground = subtleTxBrush, Margin = new Thickness(12, 15, 10, 5), FontSize = 12 };
                if (listBox.Items.Count == 0) tb.Margin = new Thickness(12, 5, 10, 5);
                listBox.Items.Add(new ListBoxItem { Content = tb, IsEnabled = false, Focusable = false, Background = System.Windows.Media.Brushes.Transparent, BorderThickness = new Thickness(0) });
            };

            Action<string, string, string> addVoice = (id, name, desc) => {
                var sp = new StackPanel { Margin = new Thickness(8, 4, 8, 4) };
                var nameBlock = new TextBlock { Text = name, FontWeight = FontWeights.Medium, FontSize = 14 };
                var descBlock = new TextBlock { Text = desc, FontSize = 12, Foreground = subtleTxBrush, Margin = new Thickness(0, 2, 0, 0), TextWrapping = TextWrapping.Wrap };
                sp.Children.Add(nameBlock);
                sp.Children.Add(descBlock);
                var lbi = new ListBoxItem { Content = sp, Tag = new[] { id, name } };
                listBox.Items.Add(lbi);
                
                if (id == ChosenMenuVoice) listBox.SelectedItem = lbi;
            };

            if (ExtensionCatalog.KokoroInstalled(CacheDir())) {
                addHeader("Kokoro Neural Voices");
                foreach (string row in ExtensionCatalog.Voices)
                    addVoice(ExtensionCatalog.VoiceId(row), ExtensionCatalog.VoiceName(row), ExtensionCatalog.VoiceGroup(row) + " (" + ExtensionCatalog.VoiceGrade(row) + ")");
            }

            var windows = TypoZen_TTS.GetVoices();
            foreach (var kind in new[] { new[] { "local", "Windows Natural Voices", "Local offline processing" },
                                         new[] { "", "Windows Classic Voices", "Older local synthesis" },
                                         new[] { "cloud", "Microsoft Online Voices", "Requires internet connection" } })
            {
                var inGroup = windows.FindAll(v => v.Kind == kind[0]);
                if (inGroup.Count > 0) addHeader(kind[1]);
                foreach (var v in inGroup) addVoice(v.Id, v.Name, kind[2]);
            }

            contentGrid.Children.Add(listBox);

            // Right side: Test studio
            var rightPane = new StackPanel { Margin = new Thickness(0) };
            
            var currentVoiceLbl = new TextBlock { Text = "No voice selected", FontSize = 13, FontWeight = FontWeights.Medium, Foreground = accentBrush, Margin = new Thickness(0, 0, 0, 15) };
            rightPane.Children.Add(currentVoiceLbl);

            var sampleBox = new TextBox {
                Text = "This is a quick sample of how the selected voice will sound when reading your text out loud.",
                TextWrapping = TextWrapping.Wrap, AcceptsReturn = true, Height = 120, Padding = new Thickness(10), FontSize = 13.5,
                Margin = new Thickness(0, 0, 0, 20),
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto
            };
            rightPane.Children.Add(sampleBox);

            var speedRow = new Grid { Margin = new Thickness(0, 0, 0, 10) };
            speedRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            speedRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            // Samples play at the reading speed; it is set in one place, File > Read Aloud > Speed.
            var speedPanel = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            var lblSpeed = new TextBlock { Text = "Plays at the reading speed, " + SpeedLabel(_ttsSpeed) + ". Change it in File > Read Aloud > Speed.",
                                           TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 20, 0), Foreground = subtleTxBrush, FontSize = 13 };
            speedPanel.Children.Add(lblSpeed);
            Grid.SetColumn(speedPanel, 0);
            speedRow.Children.Add(speedPanel);

            var playTpl = (ControlTemplate)System.Windows.Markup.XamlReader.Parse(@"
<ControlTemplate xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
                 xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='Button'>
  <Border x:Name='b' Background='{DynamicResource TzAccent}' CornerRadius='21'>
    <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center' Margin='2,0,0,0'/>
  </Border>
  <ControlTemplate.Triggers>
    <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource TzAccentHover}'/></Trigger>
    <Trigger Property='IsPressed' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource TzAccentPressed}'/></Trigger>
  </ControlTemplate.Triggers>
</ControlTemplate>");
            var btnPlay = new Button {
                Content = "\uE768", FontFamily = new System.Windows.Media.FontFamily(IconFont()),
                Width = 42, Height = 42, FontSize = 15, Cursor = Cursors.Hand,
                Template = playTpl, ToolTip = "Play sample", VerticalAlignment = VerticalAlignment.Bottom
            };
            btnPlay.SetResourceReference(Button.ForegroundProperty, "TzAccentText");
            Grid.SetColumn(btnPlay, 1);
            speedRow.Children.Add(btnPlay);

            rightPane.Children.Add(speedRow);

            Grid.SetColumn(rightPane, 2);
            contentGrid.Children.Add(rightPane);

            Grid.SetRow(contentGrid, 0);
            rootGrid.Children.Add(contentGrid);

            // Footer
            Button btnOk;
            var footerPanel = DialogTheme.OkCancel(win, "Save and Apply", out btnOk);
            var foot = DialogTheme.MakeFooter(win, footerPanel, new Thickness(20, 12, 20, 14), new Thickness(0));
            Grid.SetRow(foot, 1);
            rootGrid.Children.Add(foot);

            win.Content = rootGrid;

            const string prefix = "Hi, I am ", suffix = ". This is a quick sample of how I will sound when reading your text out loud.";
            string untouched = sampleBox.Text;
            Func<string[]> picked = () => { var item = listBox.SelectedItem as ListBoxItem; return item != null ? item.Tag as string[] : null; };
            // The voice selected says the line; its own name is in it until the reader writes one.
            Action playSample = () => {
                var voice = picked();
                if (voice == null) return;
                if (sampleBox.Text == untouched) sampleBox.Text = untouched = prefix + voice[1] + suffix;
                currentVoiceLbl.Text = IsKokoroVoiceId(voice[0]) ? "Starting Kokoro AI engine for " + voice[1] + "..." : "Currently testing: " + voice[1];
                PlayVoiceSample(voice[0], string.IsNullOrWhiteSpace(sampleBox.Text) ? "Please type something." : sampleBox.Text.Trim());
            };
            _samplePlaying = id => { var voice = picked(); if (voice != null && voice[0] == id) currentVoiceLbl.Text = "Currently testing: " + voice[1]; };

            win.Loaded += (s, e) => {
                playSample();
                listBox.SelectionChanged += (s2, e2) => playSample();
            };
            btnPlay.Click += (s, e) => playSample();
            btnOk.Click += (s, e) => {
                var voice = picked();
                if (voice != null) ChooseVoice(voice[0], voice[1]);
                win.DialogResult = true;
            };

            // A reading underway waits while samples play, then goes on from the start of its paragraph.
            SendMsg("cmd:read_aloud_hold:on");
            TypoZen_TTS.Stop();
            win.Closed += (s, e) => {
                _samplePlaying = null;
                TypoZen_TTS.Stop();
                SendMsg("cmd:read_aloud_hold:off");
            };
            win.ShowDialog();
        }
    }
}
