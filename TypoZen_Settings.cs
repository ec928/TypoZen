using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Threading;

namespace TypoZen
{
    /// <summary>
    /// Settings (docs/backlog.md, "Menu redesign"): what is set once and left alone -- saving, the
    /// recent list, what is on the window, PDF and Word options, the Library folder, dictionaries
    /// and extensions. How the document looks is on the menu button's card, not here.
    ///
    /// Each switch calls the same setter as its menu item and applies at once; there is nothing to
    /// confirm. Nothing here keeps a value of its own: every row reads the app's after any change.
    /// </summary>
    public partial class TypoZenWindow
    {
        private Window _settingsWindow;
        /// <summary>One per row: show the setting's present value.</summary>
        private readonly List<Action> _settingsSync = new List<Action>();

        /// <summary>What "Add your own..." does. The test puts a counter here: this opens a File Explorer window.</summary>
        private Action _openDictionariesFolder;

        /// <summary>Owner for a dialog that can be opened from Settings or from the main window.</summary>
        private Window DialogOwner() { return _settingsWindow ?? ActiveHostWindow(); }

        private void ShowSettings()
        {
            if (_settingsWindow != null) { try { _settingsWindow.Activate(); } catch (Exception fault) { Fault.Report(fault); } return; }
            try
            {
                // Only an X. Minimised, it would leave the main window locked with nothing to show why.
                double dlgWidth = Math.Min(940, Math.Max(620, SystemParameters.WorkArea.Width - 32));
                var win = Dialogs.Make(this, "Settings", dlgWidth);
                win.FontFamily = FontFamily;
                win.Resources.MergedDictionaries.Add((ResourceDictionary)XamlReader.Parse(SettingsStyles));
                win.Content = BuildSettings(win);
                // KeyDown, not Preview: a list that is open takes Esc for itself.
                win.KeyDown += (s, e) => { if (e.Key == System.Windows.Input.Key.Escape) { e.Handled = true; win.Close(); } };
                // Back from the dictionaries folder, or anywhere else: show what is there now.
                win.Activated += (s, e) => SyncSettings();
                win.Closed += (s, e) => { _settingsWindow = null; _settingsSync.Clear(); };
                _settingsWindow = win;
                SyncSettings();
                win.ShowDialog();
            }
            catch (Exception ex)
            {
                _settingsWindow = null;
                _settingsSync.Clear();
                LogFault("settings", ex);
            }
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr hwnd);
        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
        private bool _settingsClosing;

        /// <summary>
        /// A click anywhere else on TypoZen closes Settings, as it closes a menu (Ed, 2026-12-24).
        /// </summary>
        /// <remarks>
        /// While Settings is open the main window is disabled, and Windows tells a disabled window
        /// about a click with WM_SETCURSOR and HTERROR. So the click reaches nothing under it.
        /// Not while a dialog of Settings' own is open (Settings is then disabled too), and not when
        /// coming back from another program: that click brings Settings forward, as before.
        /// </remarks>
        private bool CloseSettingsOnClickOutside(int msg, IntPtr lParam)
        {
            const int WM_SETCURSOR = 0x0020, HTERROR = -2;
            if (msg != WM_SETCURSOR || _settingsWindow == null) return false;
            long l = lParam.ToInt64();
            int mouse = (int)((l >> 16) & 0xFFFF);
            if ((short)(l & 0xFFFF) != HTERROR || (mouse != 0x0201 && mouse != 0x0204 && mouse != 0x0207)) return false;
            var win = _settingsWindow;
            if (!win.IsActive || !IsWindowEnabled(new System.Windows.Interop.WindowInteropHelper(win).Handle)) return false;
            if (_settingsClosing) return true;
            _settingsClosing = true;
            // Closed a moment after the button comes up. Closed sooner, the page got the release: it is
            // still on its way when the button already reads as up (a real click, 2026-12-24).
            int up = 0;
            var wait = new DispatcherTimer(DispatcherPriority.Input) { Interval = TimeSpan.FromMilliseconds(10) };
            wait.Tick += (s, e) =>
            {
                foreach (int button in new[] { 1, 2, 4 }) if (GetAsyncKeyState(button) < 0) { up = 0; return; }
                if (++up < 5) return;
                wait.Stop();
                _settingsClosing = false;
                try { win.Close(); } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
            };
            wait.Start();
            return true;
        }

        private void SyncSettings()
        {
            foreach (var sync in _settingsSync.ToArray()) sync();
        }

        private UIElement BuildSettings(Window win)
        {
            _settingsSync.Clear();
            _openDictionariesFolder = OpenDictionariesFolder;
            var grid = new Grid { Margin = new Thickness(22, 6, 22, 20) };
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(24) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var left = new StackPanel();
            var right = new StackPanel();
            Grid.SetColumn(left, 0);
            Grid.SetColumn(right, 2);
            grid.Children.Add(left);
            grid.Children.Add(right);

            var general = SettingsGroup(win, left, "General");
            SettingsSwitch(win, general, "Fast Start", null, () => _fastStart, SetFastStart, false,
                () => _fastStart && FastStart.BlockedByWindows()
                    ? "Waits in memory after you close it. Windows' Startup apps list stops it starting with Windows."
                    : "Keeps TypoZen ready in memory so files open at once.");
            SettingsButton(win, general, "Library folder", () => string.IsNullOrEmpty(LibraryFolder()) ? "Not chosen yet" : LibraryFolder(),
                "Choose...", "Choose the Library folder", () => ChooseLibraryFolder(false));

            var saving = SettingsGroup(win, left, "Saving and history");
            SettingsSwitch(win, saving, "Autosave", "Saves a moment after you stop typing. Only documents that already have a file.",
                () => _prefs.Autosave, SetAutosave, true);
            SettingsSwitch(win, saving, "Remember unsaved documents", "Text you have not saved is still there the next time TypoZen opens. A copy of it is kept on this PC.",
                () => _prefs.SessionBodies, SetSessionRestoreContent, true);
            SettingsSwitch(win, saving, "Keep a recent files list", "Turning this off also forgets the list. Favourites stay.",
                () => _prefs.RecentFiles, SetRecentFilesEnabled, true);
            SettingsButton(win, saving, "Stored data", () => "Choose what TypoZen should forget. Your documents are not touched.",
                "Clear...", "Clear Stored Data", ClearStoredData);

            var more = SettingsGroup(win, left, "Dictionary and extensions");
            SettingsDictionary(win, more);
            SettingsButton(win, more, "Extensions", () => "More voices, a larger dictionary and voice transcription.",
                "Open...", "Open Extensions", ShowExtensionsDialog);

            var window = SettingsGroup(win, right, "Window");
            var menuModes = new[] { new[] { "on", "On" }, new[] { "auto", "Auto-hide" } };
            SettingsChoices(win, window, "Menu", "When auto-hidden, moving to the top shows the menu and tabs.",
                menuModes, () => _prefs.ChromeAutoHide ? "auto" : "on", m => SetChromeAutoHide(m == "auto"));
            var barModes = new[] { new[] { "on", "On" }, new[] { "auto", "Auto-hide" }, new[] { "off", "Off" } };
            SettingsChoices(win, window, "Status bar", null, barModes, () => _prefs.StatusBar, m => SetBarMode(false, m));
            SettingsChoices(win, window, "Scrubber", "Shows how far you have read. Drag it to move.",
                barModes, () => _prefs.Scrubber, m => SetBarMode(true, m));
            SettingsSwitch(win, window, "Open the sidebar from the left edge", "When the sidebar is closed, moving the pointer to the edge shows it.",
                () => _prefs.SidebarAutoHide, SetSidebarAutoHide, false);

            var files = SettingsGroup(win, right, "PDF and Word");
            SettingsSwitch(win, files, "PDF pages in theme colours", "Good for text. Pictures are recoloured too.",
                () => _prefs.PdfThemeColours, SetPdfThemeColours, false);
            SettingsSwitch(win, files, "Read text in scanned PDF pages", "Recognised on this computer, so it can be searched, selected and read aloud.",
                () => _prefs.PdfOcr, SetPdfOcr, false);
            SettingsSwitch(win, files, "Word documents in print layout", "Shows pages as in Word. When off, they read like a book.",
                () => _prefs.WordPrintLayout, SetDocxPrintLayout, false);

            // No Close button: X, Esc and a click outside close it, and every row fits without scrolling on a laptop.
            return Dialogs.Scrolling(grid);
        }

        /// <summary>A heading, and the box its rows go in.</summary>
        private static StackPanel SettingsGroup(Window win, StackPanel column, string title)
        {
            column.Children.Add(new TextBlock
            {
                Text = title,
                FontWeight = FontWeights.SemiBold,
                FontSize = 13.5,
                Foreground = win.TryFindResource("TzText") as Brush,
                Margin = new Thickness(2, column.Children.Count == 0 ? 0 : 14, 0, 5)
            });
            var rows = new StackPanel();
            column.Children.Add(new Border
            {
                Background = win.TryFindResource("TzCard") as Brush,
                BorderBrush = win.TryFindResource("TzBorder") as Brush,
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(8),
                Child = rows
            });
            return rows;
        }

        private static void SettingsAdd(Window win, StackPanel group, UIElement row)
        {
            if (group.Children.Count > 0)
                group.Children.Add(new Border { Height = 1, Margin = new Thickness(14, 0, 14, 0), Background = win.TryFindResource("TzBorder") as Brush, Opacity = 0.6 });
            group.Children.Add(row);
        }

        private static StackPanel SettingsText(Window win, string title, string about, out TextBlock note)
        {
            var text = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            text.Children.Add(new TextBlock { Text = title, FontSize = 13.5 });
            note = new TextBlock
            {
                Text = about ?? "",
                FontSize = 12,
                TextWrapping = TextWrapping.Wrap,
                Foreground = win.TryFindResource("TzMuted") as Brush,
                Margin = new Thickness(0, 1, 0, 0),
                Visibility = string.IsNullOrEmpty(about) ? Visibility.Collapsed : Visibility.Visible
            };
            text.Children.Add(note);
            return text;
        }

        /// <param name="holdsTraces">Privacy Mode overrides it: shown off and locked, with the reason.</param>
        private void SettingsSwitch(Window win, StackPanel group, string title, string about, Func<bool> get, Action<bool> set, bool holdsTraces,
            Func<string> aboutNow = null)
        {
            TextBlock note;
            if (aboutNow != null) about = aboutNow();
            var box = new CheckBox { Content = SettingsText(win, title, about, out note), Style = win.TryFindResource("TzSettingSwitch") as Style };
            AutomationProperties.SetName(box, title);
            if (!string.IsNullOrEmpty(about)) AutomationProperties.SetHelpText(box, about);
            box.Click += (s, e) => { set(box.IsChecked == true); SyncSettings(); };
            _settingsSync.Add(() =>
            {
                bool locked = holdsTraces && _prefs.PrivacyMode;
                box.IsChecked = get() && !locked;
                box.IsEnabled = !locked;
                if (holdsTraces) note.Text = locked ? "Off while Privacy Mode is on." : about;
                else if (aboutNow != null) note.Text = aboutNow();
            });
            SettingsAdd(win, group, box);
        }

        private void SettingsChoices(Window win, StackPanel group, string title, string about, string[][] choices, Func<string> get, Action<string> set)
        {
            TextBlock note;
            var text = SettingsText(win, title, about, out note);
            var panel = new StackPanel { Orientation = Orientation.Horizontal };
            var pill = new Border
            {
                Background = win.TryFindResource("TzBg") as Brush,
                BorderBrush = win.TryFindResource("TzBorder") as Brush,
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(7),
                Padding = new Thickness(2),
                VerticalAlignment = VerticalAlignment.Center,
                Child = panel
            };
            string groupName = "TzChoice_" + title;
            var style = win.TryFindResource("TzSettingChoice") as Style;
            var buttons = new List<KeyValuePair<string, RadioButton>>();
            foreach (var c in choices)
            {
                string value = c[0], label = c[1];
                var rb = new RadioButton { Content = label, GroupName = groupName, Style = style };
                AutomationProperties.SetName(rb, title + ": " + label);
                rb.Click += (s, e) => { set(value); SyncSettings(); };
                panel.Children.Add(rb);
                buttons.Add(new KeyValuePair<string, RadioButton>(value, rb));
            }
            _settingsSync.Add(() =>
            {
                string current = get();
                foreach (var pair in buttons) pair.Value.IsChecked = pair.Key == current;
            });
            SettingsAdd(win, group, SettingsRow(text, pill));
        }

        private void SettingsButton(Window win, StackPanel group, string title, Func<string> about, string caption, string spoken, Action click)
        {
            TextBlock note;
            var text = SettingsText(win, title, about(), out note);
            var button = new Button { Content = caption, MinWidth = 82, Height = 30, VerticalAlignment = VerticalAlignment.Center };
            AutomationProperties.SetName(button, spoken);
            button.Click += (s, e) => { click(); SyncSettings(); };
            _settingsSync.Add(() => note.Text = about());
            SettingsAdd(win, group, SettingsRow(text, button));
        }

        private static Grid SettingsRow(UIElement text, FrameworkElement control)
        {
            var row = new Grid { Margin = new Thickness(14, 6, 14, 6) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            control.Margin = new Thickness(12, 0, 0, 0);
            Grid.SetColumn(control, 1);
            row.Children.Add(text);
            row.Children.Add(control);
            return row;
        }

        /// <summary>The dictionary in use, from what is on disk; last, the folder more can be put in.</summary>
        private void SettingsDictionary(Window win, StackPanel group)
        {
            TextBlock note;
            var text = SettingsText(win, "Dictionary", "Used by Look up. Extensions has a larger one.", out note);
            var pick = new ComboBox { Width = 170, Height = 30 };
            AutomationProperties.SetName(pick, "Dictionary");
            var ids = new List<string>();
            bool filling = false, keyOnOpenList = false;
            // Enter closes the list before it reports the choice, so what counts is whether it was open.
            pick.PreviewKeyDown += (s, e) =>
            {
                keyOnOpenList = pick.IsDropDownOpen;
                win.Dispatcher.BeginInvoke(new Action(() => keyOnOpenList = false));
            };
            pick.SelectionChanged += (s, e) =>
            {
                if (filling || pick.SelectedIndex < 0) return;
                if (pick.SelectedIndex < ids.Count) { SetDictionaryChoice(ids[pick.SelectedIndex]); return; }
                // "Add your own" is a command, not a choice: the list goes back to the one in use.
                // Only from the open list -- the arrow keys step onto it when the list is closed.
                if (pick.IsDropDownOpen || keyOnOpenList) _openDictionariesFolder();
                win.Dispatcher.BeginInvoke(new Action(SyncSettings));
            };
            _settingsSync.Add(() =>
            {
                filling = true;
                try
                {
                    ids.Clear();
                    pick.Items.Clear();
                    int current = 0;        // a saved choice whose folder has gone: the built-in one answers
                    foreach (var d in FindDictionaries())
                    {
                        if (d.Key == _prefs.Dictionary) current = ids.Count;
                        ids.Add(d.Key);
                        pick.Items.Add(d.Value);
                    }
                    pick.Items.Add("Add your own...");
                    pick.SelectedIndex = current;
                }
                finally { filling = false; }
            });
            SettingsAdd(win, group, SettingsRow(text, pick));
        }

        /// <summary>A whole row that is one switch, so a click anywhere on it counts.</summary>
        private const string SettingsStyles = @"
<ResourceDictionary xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
                    xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml'>
  <Style x:Key='TzSettingSwitch' TargetType='CheckBox'>
    <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
    <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
    <Setter Property='Cursor' Value='Hand'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='CheckBox'>
          <Border x:Name='row' Background='Transparent' BorderBrush='Transparent' BorderThickness='1' CornerRadius='7' Padding='13,5'>
            <Grid>
              <Grid.ColumnDefinitions><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
              <ContentPresenter x:Name='words' VerticalAlignment='Center'/>
              <Border x:Name='track' Grid.Column='1' Width='40' Height='20' CornerRadius='10' Margin='16,0,0,0' VerticalAlignment='Center'
                      Background='{DynamicResource TzField}' BorderBrush='{DynamicResource TzMuted}' BorderThickness='1'>
                <Ellipse x:Name='thumb' Width='10' Height='10' Margin='4,0' HorizontalAlignment='Left' Fill='{DynamicResource TzMuted}'/>
              </Border>
            </Grid>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='row' Property='Background' Value='{DynamicResource TzButton}'/></Trigger>
            <Trigger Property='IsChecked' Value='True'>
              <Setter TargetName='track' Property='Background' Value='{DynamicResource TzAccent}'/>
              <Setter TargetName='track' Property='BorderBrush' Value='{DynamicResource TzAccent}'/>
              <Setter TargetName='thumb' Property='Fill' Value='{DynamicResource TzAccentText}'/>
              <Setter TargetName='thumb' Property='HorizontalAlignment' Value='Right'/>
              <Setter TargetName='thumb' Property='Width' Value='12'/>
              <Setter TargetName='thumb' Property='Height' Value='12'/>
            </Trigger>
            <Trigger Property='IsKeyboardFocused' Value='True'><Setter TargetName='row' Property='BorderBrush' Value='{DynamicResource TzAccent}'/></Trigger>
            <Trigger Property='IsEnabled' Value='False'>
              <Setter TargetName='words' Property='Opacity' Value='0.6'/>
              <Setter TargetName='track' Property='Opacity' Value='0.4'/>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>
  <Style x:Key='TzSettingChoice' TargetType='RadioButton'>
    <Setter Property='Foreground' Value='{DynamicResource TzMuted}'/>
    <Setter Property='FontSize' Value='12'/>
    <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
    <Setter Property='Cursor' Value='Hand'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='RadioButton'>
          <Border x:Name='chip' Background='Transparent' BorderBrush='Transparent' BorderThickness='1' CornerRadius='5' Padding='10,3'>
            <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'>
              <Setter TargetName='chip' Property='Background' Value='{DynamicResource TzButton}'/>
              <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
            </Trigger>
            <Trigger Property='IsChecked' Value='True'>
              <Setter TargetName='chip' Property='Background' Value='{DynamicResource TzAccent}'/>
              <Setter Property='Foreground' Value='{DynamicResource TzAccentText}'/>
              <Setter Property='FontWeight' Value='SemiBold'/>
            </Trigger>
            <Trigger Property='IsKeyboardFocused' Value='True'>
              <Setter TargetName='chip' Property='BorderBrush' Value='{DynamicResource TzAccent}'/>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>
</ResourceDictionary>";
    }
}
