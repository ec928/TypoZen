using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using WinForms = System.Windows.Forms;

namespace TypoZen
{
    /// <summary>
    /// The windows for a theme's looks: Customise Theme, and the one font of View > Font > Custom.
    /// What a theme is, and keeping it, is in TypoZen_Themes.cs.
    /// </summary>
    internal static class ThemeWindow
    {
        /// <summary>First family in a CSS font stack, unquoted: the label a reader expects.</summary>
        private static string LeadingFamily(string stack)
        {
            string s = (stack ?? "").Split(',')[0].Trim().Trim('\'', '"').Trim();
            return s.Length > 0 ? s : "Custom";
        }

        private static bool SameFamily(string a, string b)
        {
            return string.Equals(LeadingFamily(a), LeadingFamily(b), StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// The font list. `stacks` is what each line stands for, the present font's exactly as it
        /// was given, fallbacks included: choosing the family it already had is not a change. A font
        /// that is not a preset is added as itself. Matched on the family a stack leads with: a whole
        /// stack nobody here wrote matched nothing, fell to the first line, and opening Customise
        /// Theme and saving rewrote the theme's font to Inter.
        /// </summary>
        private static ComboBox FontList(string stack, string[][] presets, out List<string> stacks)
        {
            var list = new ComboBox { Height = 30 };
            stacks = new List<string>();
            foreach (var p in presets)
            {
                bool now = list.SelectedIndex < 0 && !string.IsNullOrWhiteSpace(stack) && SameFamily(stack, p[1]);
                stacks.Add(now ? stack : p[1]);
                list.Items.Add(new ComboBoxItem { Content = p[0], FontFamily = new FontFamily(p[1]) });
                if (now) list.SelectedIndex = stacks.Count - 1;
            }
            if (list.SelectedIndex < 0 && !string.IsNullOrWhiteSpace(stack))
            {
                stacks.Add(stack);
                list.Items.Add(new ComboBoxItem { Content = LeadingFamily(stack), FontFamily = new FontFamily(stack) });
                list.SelectedIndex = stacks.Count - 1;
            }
            if (list.SelectedIndex < 0) list.SelectedIndex = 0;
            return list;
        }

        /// <summary>A font stack, or null if cancelled.</summary>
        public static string PickFont(Window owner, string stack, string[][] presets)
        {
            var win = Dialogs.Make(owner, "Custom Font", 360);
            List<string> stacks;
            var list = FontList(stack, presets, out stacks);
            var body = new StackPanel { Margin = new Thickness(20, 18, 20, 18) };
            body.Children.Add(Dialogs.Heading("Select font family", 0));
            body.Children.Add(list);
            Button ok;
            Dialogs.Fill(win, body, DialogTheme.OkCancel(win, "Apply", out ok));
            return Dialogs.Accepted(win, ok) ? stacks[list.SelectedIndex] : null;
        }

        /// <summary>
        /// Name, colours, font and size, shown on the document as they change. Saves as a new theme
        /// only; `save` and `delete` say whether they were done, which closes the window. Gives
        /// whether either was.
        /// </summary>
        public static bool Customise(Window owner, ThemeInfo seed, string[][] presets, Action<ThemeInfo> preview,
                                     Func<ThemeInfo, Window, bool> save, Func<Window, bool> delete)
        {
            string name = seed.Name ?? "My Theme";
            // A new name, so Save as New feels natural.
            if (!name.EndsWith("(Custom)", StringComparison.OrdinalIgnoreCase) && !name.StartsWith("My ", StringComparison.OrdinalIgnoreCase))
                name += " (Custom)";

            var win = Dialogs.Make(owner, "Customise Theme", 460);
            var body = new StackPanel { Margin = new Thickness(16, 12, 16, 16) };
            Action<string, UIElement> field = (label, control) =>
            {
                body.Children.Add(Dialogs.Text(label, 0.8, 6, 4));
                body.Children.Add(control);
            };
            Action changed = null;
            var nameBox = Dialogs.Box(name);
            nameBox.Margin = new Thickness(0, 0, 0, 4);
            field("Name", nameBox);
            Func<string, string, TextBox> colour = (label, hex) =>
            {
                TextBox box;
                field(label, ColourRow(win, hex, () => changed(), out box));
                return box;
            };
            var bg = colour("Background", seed.Bg);
            var tx = colour("Text", seed.Tx);
            var hi = colour("Accent (selection and search)", seed.Hi);
            // A theme from an older file has no highlighter; show the amber the page uses
            // for it then, so saving does not change what the user was looking at.
            string hi2Was = string.IsNullOrWhiteSpace(seed.Hi2) ? "#E8A33D" : seed.Hi2;
            var hi2 = colour("Highlighter (marks and highlights)", hi2Was);

            List<string> stacks;
            var font = FontList(string.IsNullOrWhiteSpace(seed.FN) ? "'Inter', 'Segoe UI', sans-serif" : seed.FN, presets, out stacks);
            int fontWas = font.SelectedIndex, sizeWas = seed.FS > 0 ? seed.FS : 14;
            // Editable so any value in range can be typed, not just the presets.
            var size = new ComboBox { Height = 30, Width = 92, IsEditable = true };
            foreach (int n in new[] { 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 26, 28 }) size.Items.Add(n.ToString());
            size.Text = sizeWas.ToString();
            var both = new DockPanel();
            var sizeLabel = Dialogs.Text("Size", 0.8);
            sizeLabel.VerticalAlignment = VerticalAlignment.Center;
            sizeLabel.Margin = new Thickness(12, 0, 8, 0);
            DockPanel.SetDock(size, Dock.Right);
            DockPanel.SetDock(sizeLabel, Dock.Right);
            foreach (var part in new UIElement[] { size, sizeLabel, font }) both.Children.Add(part);
            field("Font", both);

            Func<ThemeInfo> theme = () =>
            {
                int typed;
                return new ThemeInfo
                {
                    Name = nameBox.Text.Trim(), FN = stacks[Math.Max(0, font.SelectedIndex)],
                    FS = int.TryParse((size.Text ?? "").Trim(), out typed) && typed >= 10 && typed <= 28 ? typed : sizeWas,
                    Bg = bg.Text.Trim(), Tx = tx.Text.Trim(), Hi = hi.Text.Trim(), Hi2 = hi2.Text.Trim()
                };
            };
            changed = () => preview(theme());
            // No Preview button: every change is shown as it is made.
            win.Loaded += (s, e) => changed();
            font.SelectionChanged += (s, e) => changed();
            // After the box has taken the size chosen from the list, which it does after this event.
            size.SelectionChanged += (s, e) => win.Dispatcher.BeginInvoke(changed);
            size.LostFocus += (s, e) => changed();
            size.KeyDown += (s, e) => { if (e.Key == Key.Enter) { changed(); e.Handled = true; } };

            var left = Dialogs.Row();
            left.Margin = new Thickness(0);
            var reset = Dialogs.Button("Reset");
            reset.ToolTip = "Undo all edits and restore the original theme colors";
            reset.Click += (s, e) =>
            {
                nameBox.Text = name;
                bg.Text = seed.Bg; tx.Text = seed.Tx; hi.Text = seed.Hi; hi2.Text = hi2Was;
                font.SelectedIndex = fontWas;
                size.Text = sizeWas.ToString();
                changed();
            };
            left.Children.Add(reset);
            if (seed.Custom)
            {
                var remove = Dialogs.Button("Delete");
                remove.ToolTip = "Delete this custom theme";
                remove.Click += (s, e) => { if (delete(win)) win.DialogResult = true; };
                left.Children.Add(remove);
            }
            foreach (Button b in left.Children) { b.Height = 30; b.MinWidth = 82; }
            Button ok;
            var right = DialogTheme.OkCancel(win, "Save as New", out ok);
            ok.ToolTip = "Save your changes as a new custom theme. Built-in themes are protected.";
            ok.Click += (s, e) => { if (save(theme(), win)) win.DialogResult = true; };
            Dialogs.Fill(win, body, Dialogs.Ends(left, right));
            return win.ShowDialog() == true;
        }

        /// <summary>A colour as #RRGGBB, with a swatch that opens the colour picker. `changed` when it is settled.</summary>
        private static DockPanel ColourRow(Window win, string hex, Action changed, out TextBox typed)
        {
            var swatch = new Border { Width = 24, Height = 20, CornerRadius = new CornerRadius(2), BorderThickness = new Thickness(1) };
            swatch.SetResourceReference(Border.BorderBrushProperty, "TzBorder");
            var pick = new Button { Width = 48, Height = 30, Margin = new Thickness(0, 0, 8, 0), ToolTip = "Pick color", Padding = new Thickness(0), Content = swatch };
            var box = typed = Dialogs.Box(hex);
            box.Margin = new Thickness(0);
            box.FontFamily = new FontFamily("Consolas, Courier New, monospace");
            Action paint = () => { try { swatch.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString(box.Text.Trim())); } catch (Exception fine) { Fault.Expected("a colour half typed", fine); } };
            paint();
            box.TextChanged += (s, e) => paint();
            box.LostFocus += (s, e) => changed();
            box.KeyDown += (s, e) => { if (e.Key == Key.Enter) { changed(); e.Handled = true; } };
            pick.Click += (s, e) =>
            {
                using (var dialog = new WinForms.ColorDialog { FullOpen = true })
                {
                    try
                    {
                        var c = (Color)ColorConverter.ConvertFromString(box.Text.Trim());
                        dialog.Color = System.Drawing.Color.FromArgb(c.R, c.G, c.B);
                    }
                    catch (Exception fine) { Fault.Expected("a colour half typed", fine); }
                    if (dialog.ShowDialog() != WinForms.DialogResult.OK) return;
                    box.Text = string.Format("#{0:X2}{1:X2}{2:X2}", dialog.Color.R, dialog.Color.G, dialog.Color.B);
                    changed();
                }
            };
            var row = new DockPanel { Margin = new Thickness(0, 0, 0, 4) };
            DockPanel.SetDock(pick, Dock.Left);
            row.Children.Add(pick);
            row.Children.Add(box);
            return row;
        }
    }
}
