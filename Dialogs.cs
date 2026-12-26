using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace TypoZen
{
    /// <summary>
    /// The pieces every TypoZen window is made of. A window built in code starts from Make, and a
    /// dialog's body and buttons go in with Fill; the colours and control styles are DialogTheme's.
    ///
    ///   var win = Dialogs.Make(owner, "Clear Stored Data", 520);
    ///   Button ok;
    ///   Dialogs.Fill(win, body, DialogTheme.OkCancel(win, "Clear", out ok));
    /// </summary>
    internal static class Dialogs
    {
        /// <summary>
        /// A window over `owner` in the theme's colours. With no height it is as tall as what is in
        /// it and cannot be resized; with one it can, down to the smallest size given.
        /// </summary>
        public static Window Make(Window owner, string title, double width, double height = 0, double minWidth = 0, double minHeight = 0)
        {
            var win = new Window
            {
                Title = title, Width = width, ShowInTaskbar = false,
                MaxHeight = Math.Max(minHeight, SystemParameters.WorkArea.Height - 32)
            };
            if (height > 0)
            {
                win.Height = height;
                win.MinWidth = minWidth;
                win.MinHeight = minHeight;
                win.ResizeMode = ResizeMode.CanResizeWithGrip;
            }
            else
            {
                win.SizeToContent = SizeToContent.Height;
                win.ResizeMode = ResizeMode.NoResize;
            }
            // A window that has not been shown cannot own one; then it is in the middle of the screen.
            bool over = owner != null && owner.IsLoaded;
            try { if (over) win.Owner = owner; } catch (Exception fault) { Fault.Report(fault); over = false; }
            win.WindowStartupLocation = over ? WindowStartupLocation.CenterOwner : WindowStartupLocation.CenterScreen;
            DialogTheme.Apply(win, owner);
            return win;
        }

        /// <summary>
        /// What is in the window, over a footer with its buttons. The body scrolls when the screen
        /// is too short for it, so the buttons are always there.
        /// </summary>
        public static void Fill(Window win, UIElement body, UIElement buttons)
        {
            var shell = new Grid();
            shell.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            shell.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            shell.Children.Add(Scrolling(body));
            var foot = DialogTheme.MakeFooter(win, buttons, null, new Thickness(0));
            Grid.SetRow(foot, 1);
            shell.Children.Add(foot);
            win.Content = shell;
        }

        /// <summary>Scrolls down when it must, never sideways.</summary>
        public static ScrollViewer Scrolling(UIElement content)
        {
            return new ScrollViewer
            {
                Content = content, Focusable = false,
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled
            };
        }

        /// <summary>Words that wrap. Faded for a note, which explains rather than names.</summary>
        public static TextBlock Text(string text, double opacity = 1, double above = 0, double below = 0)
        {
            return new TextBlock { Text = text, TextWrapping = TextWrapping.Wrap, Opacity = opacity, Margin = new Thickness(0, above, 0, below) };
        }

        public static TextBlock Heading(string text, double above = 10)
        {
            return new TextBlock { Text = text, FontWeight = FontWeights.SemiBold, FontSize = 13.5, Margin = new Thickness(0, above, 0, 3) };
        }

        public static TextBlock Note(string text) { return Text(text, 0.72, 0, 8); }

        public static Button Button(string text)
        {
            return new Button { Content = text, Padding = new Thickness(12, 2, 12, 2), Height = 28, Margin = new Thickness(0, 0, 8, 0) };
        }

        /// <summary>The action a section exists for -- Save, Play -- in the theme's accent colour, so the eye finds it first.</summary>
        public static Button Primary(Window win, string text)
        {
            var b = Button(text);
            DialogTheme.SetPrimary(win, b);
            return b;
        }

        public static CheckBox Check(string text, bool on = false)
        {
            return new CheckBox { Content = Text(text), IsChecked = on, Margin = new Thickness(0, 4, 0, 0) };
        }

        public static RadioButton Radio(string group, string text, bool on)
        {
            return new RadioButton { GroupName = group, Content = Text(text), IsChecked = on, Margin = new Thickness(0, 4, 0, 0) };
        }

        /// <summary>Side by side, from the left.</summary>
        public static StackPanel Row(params UIElement[] items)
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 4, 0, 4) };
            foreach (var item in items) row.Children.Add(item);
            return row;
        }

        /// <summary>Two ends of one line: the first on the left, the second on the right.</summary>
        public static DockPanel Ends(UIElement left, UIElement right)
        {
            var line = new DockPanel { LastChildFill = false };
            DockPanel.SetDock(right, Dock.Right);
            line.Children.Add(left);
            line.Children.Add(right);
            return line;
        }

        /// <summary>
        /// A box for a line or a few of words. `most` over `least`: it wraps and grows with what is in
        /// it, that far (one line 26 high scrolled a sentence off to the left, 2026-10-09).
        /// </summary>
        public static TextBox Box(string text, double least = 30, double most = 0, bool lines = false)
        {
            var box = new TextBox { Text = text ?? "", MinHeight = least, Padding = new Thickness(6, 5, 6, 5), Margin = new Thickness(0, 4, 0, 12) };
            if (most <= least) { box.VerticalContentAlignment = VerticalAlignment.Center; return box; }
            box.MaxHeight = most;
            box.TextWrapping = TextWrapping.Wrap;
            box.AcceptsReturn = lines;
            box.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
            return box;
        }

        /// <summary>
        /// Shows the window and gives true when its button is pressed and `refuse` has nothing against it:
        /// it gives the reason why not, shown over the window, which then stays open.
        /// </summary>
        public static bool Accepted(Window win, Button ok, Func<string> refuse = null)
        {
            ok.Click += (s, e) =>
            {
                string why = refuse == null ? null : refuse();
                if (why == null) win.DialogResult = true;
                else ThemedPrompt.Show(win, why, win.Title, MessageBoxButton.OK, MessageBoxImage.Information);
            };
            return win.ShowDialog() == true;
        }

        /// <summary>Asks for a line of text; null if cancelled.</summary>
        public static string Ask(Window owner, string title, string prompt, string initial)
        {
            var win = Make(owner, title, 520);
            var box = Box(initial, 30, 110);
            var body = new StackPanel { Margin = new Thickness(20, 16, 20, 6) };
            body.Children.Add(Text(prompt, 1, 0, 4));
            body.Children.Add(box);
            Button ok;
            Fill(win, body, DialogTheme.OkCancel(win, "OK", out ok));
            win.Loaded += (s, e) => { box.Focus(); box.CaretIndex = box.Text.Length; };
            return Accepted(win, ok) ? box.Text.Trim() : null;
        }

        /// <summary>"6.8 MB", for reading.</summary>
        public static string Size(long bytes)
        {
            if (bytes >= 1024L * 1024L * 1024L) return (bytes / 1073741824.0).ToString("0.#") + " GB";
            if (bytes >= 1024L * 1024L) return (bytes / 1048576.0).ToString("0.#") + " MB";
            if (bytes >= 1024L) return (bytes / 1024L) + " KB";
            return bytes + " bytes";
        }
    }
}
