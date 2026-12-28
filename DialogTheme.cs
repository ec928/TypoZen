using System;
using System.Windows;
using System.Windows.Markup;
using System.Windows.Media;

namespace TypoZen
{
    /// <summary>
    /// The reader's theme for a code-built window: text boxes, dropdowns, buttons, lists and tabs in
    /// the theme's colours rather than Windows' own white controls, which glared out of a dark theme
    /// in Narrator Manager (Ed, 2026-10-09). The window's background, text colour and accent come
    /// from the main window; everything else is derived from those, so any theme works.
    ///
    ///   DialogTheme.Apply(win, owner);
    /// </summary>
    internal static class DialogTheme
    {
        public static void Apply(Window win, Window owner)
        {
            if (win == null) return;
            var bg = (owner != null ? owner.Background : null) as SolidColorBrush;
            var fg = (owner != null ? owner.Foreground : null) as SolidColorBrush;
            Color b = bg != null ? bg.Color : Colors.White;
            Color t = fg != null ? fg.Color : Colors.Black;
            bool dark = Luma(b) < 0.5;
            Color accent = Accent(owner, b);
            bool darkAccent = ContrastRatio(Colors.White, accent) >= 3.0;
            Color accentHover = Mix(accent, darkAccent ? 0.14 : -0.10);
            Color accentPressed = Mix(accent, darkAccent ? -0.15 : -0.22);
            Color accentText = darkAccent ? Colors.White : Colors.Black;
            Color danger = Color.FromRgb(0xC4, 0x2B, 0x1C);
            Func<double, SolidColorBrush> shade = amount => Freeze(new SolidColorBrush(Mix(b, amount)));
            Func<Color, double, SolidColorBrush> alpha = (c, a) => Freeze(new SolidColorBrush(Color.FromArgb((byte)(255 * a), c.R, c.G, c.B)));

            var d = (ResourceDictionary)XamlReader.Parse(Styles);
            d["TzBg"] = Freeze(new SolidColorBrush(b));
            d["TzText"] = Freeze(new SolidColorBrush(t));
            d["TzMuted"] = alpha(t, 0.68);
            // Inputs sit a little into the page; cards lift slightly off it; buttons stand out of it.
            d["TzField"] = shade(dark ? -0.28 : 0.6);
            d["TzCard"] = shade(dark ? 0.04 : 0.45);
            d["TzButton"] = shade(dark ? 0.10 : -0.05);
            d["TzHover"] = shade(dark ? 0.18 : -0.10);
            d["TzPressed"] = shade(dark ? 0.25 : -0.16);
            d["TzBorder"] = shade(dark ? 0.24 : -0.22);
            d["TzSelected"] = alpha(accent, SelectedAlpha(b, accent));
            d["TzRowHover"] = alpha(t, 0.09);      // of the text, and less than a selected row
            d["TzThemeAccentBrush"] = Freeze(new SolidColorBrush(accent));
            d["TzAccent"] = Freeze(new SolidColorBrush(accent));
            d["TzAccentHover"] = Freeze(new SolidColorBrush(accentHover));
            d["TzAccentPressed"] = Freeze(new SolidColorBrush(accentPressed));
            d["TzAccentText"] = Freeze(new SolidColorBrush(accentText));
            d["TzDanger"] = Freeze(new SolidColorBrush(danger));
            d["TzDangerHover"] = Freeze(new SolidColorBrush(Mix(danger, 0.12)));
            d["TzDangerPressed"] = Freeze(new SolidColorBrush(Mix(danger, -0.18)));
            d["TzDangerText"] = Brushes.White;
            d["TzPrimaryButton"] = BuildSolidButtonStyle("TzAccent");
            d["TzDangerButton"] = BuildSolidButtonStyle("TzDanger");
            win.Resources.MergedDictionaries.Add(d);
            if (bg != null) win.Background = bg;
            if (fg != null) win.Foreground = fg;
            ApplyDwmWindowChrome(win, dark, b, t);
            win.SourceInitialized += (s, e) => ApplyDwmWindowChrome(win, dark, b, t);
        }

        /// <summary>1px top-bordered footer strip shared across TypoZen dialogs.</summary>
        public static System.Windows.Controls.Border MakeFooter(
            Window win, UIElement content, Thickness? padding = null, Thickness? margin = null)
        {
            return new System.Windows.Controls.Border
            {
                BorderThickness = new Thickness(0, 1, 0, 0),
                BorderBrush = win != null ? win.TryFindResource("TzBorder") as Brush : null,
                Padding = padding ?? new Thickness(16, 12, 16, 14),
                Margin = margin ?? new Thickness(0, 8, 0, 0),
                Child = content
            };
        }

        /// <summary>Cancel and the button that does it, side by side on the right, for a dialog's footer.</summary>
        public static System.Windows.Controls.StackPanel OkCancel(Window win, string okText, out System.Windows.Controls.Button ok)
        {
            var row = new System.Windows.Controls.StackPanel
            {
                Orientation = System.Windows.Controls.Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right
            };
            row.Children.Add(new System.Windows.Controls.Button
            {
                Content = "Cancel", MinWidth = 88, Height = 30, Margin = new Thickness(0, 0, 8, 0), IsCancel = true
            });
            ok = new System.Windows.Controls.Button { Content = okText, MinWidth = 88, Height = 30, IsDefault = true, Padding = new Thickness(12, 4, 12, 4) };
            SetPrimary(win, ok);
            row.Children.Add(ok);
            return row;
        }

        /// <summary>Style a button as the dialog's primary (or destructive) action with accessible hover states.</summary>
        public static void SetPrimary(Window win, System.Windows.Controls.Button btn, bool destructive = false)
        {
            if (win == null || btn == null) return;
            var st = win.TryFindResource(destructive ? "TzDangerButton" : "TzPrimaryButton") as Style;
            if (st != null) btn.Style = st;
        }

        [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        internal static void ApplyDwmWindowChrome(Window win, bool dark, Color? captionColor = null, Color? textColor = null)
        {
            if (win == null) return;
            try
            {
                var hwnd = new System.Windows.Interop.WindowInteropHelper(win).Handle;
                if (hwnd == IntPtr.Zero) return;
                int round = 2; // DWMWCP_ROUND (Windows 11; safe no-op on Windows 10)
                DwmSetWindowAttribute(hwnd, 33, ref round, sizeof(int));
                int darkMode = dark ? 1 : 0;
                DwmSetWindowAttribute(hwnd, 20, ref darkMode, sizeof(int));
                if (captionColor.HasValue)
                {
                    int cap = captionColor.Value.R | (captionColor.Value.G << 8) | (captionColor.Value.B << 16);
                    DwmSetWindowAttribute(hwnd, 35, ref cap, sizeof(int)); // DWMWA_CAPTION_COLOR (Win11+)
                }
                if (textColor.HasValue)
                {
                    int tx = textColor.Value.R | (textColor.Value.G << 8) | (textColor.Value.B << 16);
                    DwmSetWindowAttribute(hwnd, 36, ref tx, sizeof(int));  // DWMWA_TEXT_COLOR (Win11+)
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>The theme's highlight: TypoZen's real accent when readable on bg, or a Fluent blue fallback.</summary>
        private static Color Accent(Window owner, Color bg)
        {
            SolidColorBrush b = null;
            if (owner != null) b = owner.TryFindResource("TzThemeAccentBrush") as SolidColorBrush;
            if (b == null && Application.Current != null && Application.Current.MainWindow != null)
                b = Application.Current.MainWindow.TryFindResource("TzThemeAccentBrush") as SolidColorBrush;
            if (b != null && ContrastRatio(b.Color, bg) >= 2.1) return b.Color;
            return Luma(bg) < 0.5 ? Color.FromRgb(0x5B, 0x9B, 0xF0) : Color.FromRgb(0x2F, 0x6B, 0xD6);
        }

        /// <summary>
        /// How far a selected control stands out from what it is on, the same in every theme: the
        /// distance between the two colours as the eye sees it (OKLab, times 100). The mouse over a
        /// row is 2 to 5. One fixed opacity, 28% until 0.33.8, came out twice as strong in some
        /// themes as in others. To change how strong selected looks everywhere, change this.
        /// </summary>
        private const double SelectedStrength = 8;

        /// <summary>
        /// How much of the accent a selected control is painted with, on this page colour: 12% to
        /// 25% in the themes shipped. Worked out, not kept in the theme file: it follows from two
        /// colours that are there already, and the reader may change them.
        /// </summary>
        internal static double SelectedAlpha(Color page, Color accent)
        {
            // The toolbar and the sidebar stand a little off the page.
            Color ground = Mix(page, Luma(page) < 0.5 ? 0.05 : -0.05);
            double[] g = Seen(ground.R, ground.G, ground.B);
            double low = 0, high = 0.5;     // an accent close to the page never gets there: half of it is the most
            for (int i = 0; i < 12; i++)
            {
                double a = (low + high) / 2;
                Func<byte, byte, double> over = (f, b) => f * a + b * (1 - a);
                double[] s = Seen(over(accent.R, ground.R), over(accent.G, ground.G), over(accent.B, ground.B));
                double apart = 100 * Math.Sqrt(Math.Pow(s[0] - g[0], 2) + Math.Pow(s[1] - g[1], 2) + Math.Pow(s[2] - g[2], 2));
                if (apart < SelectedStrength) low = a; else high = a;
            }
            return high;
        }

        /// <summary>
        /// A group of buttons set into the command bar: what it is set in, the chosen button standing
        /// on that, and the chosen button's words. One rule for every theme: the group is the page's
        /// colour, and the chosen button is the bar's with the accent in it, no stronger than
        /// anything else that is selected. Its words are the theme's own, taken further from the
        /// button only if they could not be read on it.
        /// </summary>
        internal static Color[] SegmentColours(Color page, Color bar, Color accent, Color text)
        {
            Color chosen = Over(accent, bar, SelectedAlpha(page, accent));
            return new[] { page, chosen, Readable(text, chosen, 4.5) };
        }

        /// <summary>
        /// Text that steps back from the rest: this much of its colour, but still read easily (4.5:1).
        /// One share for all left it at 2.7 in some light themes.
        /// </summary>
        internal static Color Quiet(Color text, Color ground, double share)
        {
            return Readable(Over(text, ground, share), ground, QuietLeast(text, ground));
        }

        /// <summary>
        /// The least contrast quiet text may have. Where the theme's own text is hardly above 4.5, a
        /// little less than the text has: it never stands out more than what it is beside.
        /// </summary>
        internal static double QuietLeast(Color text, Color ground)
        {
            return Math.Min(4.5, 0.85 * ContrastRatio(text, ground));
        }

        /// <summary>A colour for words on this ground: itself, or taken further from it until it reads.</summary>
        internal static Color Readable(Color words, Color ground, double least)
        {
            double further = Luma(ground) < 0.5 ? 0.04 : -0.04;
            for (int i = 0; i < 40 && ContrastRatio(words, ground) < least; i++) words = Mix(words, further);
            return words;
        }

        /// <summary>One colour laid over another, this much of it.</summary>
        internal static Color Over(Color top, Color ground, double share)
        {
            Func<byte, byte, byte> one = (t, g) => (byte)Math.Round(t * share + g * (1 - share));
            return Color.FromRgb(one(top.R, ground.R), one(top.G, ground.G), one(top.B, ground.B));
        }

        /// <summary>A colour as the eye places it (OKLab), so that equal distances look equal.</summary>
        private static double[] Seen(double red, double green, double blue)
        {
            double r = Linear(red), g = Linear(green), b = Linear(blue);
            double l = Math.Pow(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 1 / 3.0);
            double m = Math.Pow(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 1 / 3.0);
            double s = Math.Pow(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b, 1 / 3.0);
            return new[]
            {
                0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
                1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
                0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
            };
        }

        /// <summary>The light in a colour value of 0 to 255.</summary>
        private static double Linear(double v)
        {
            double s = v / 255.0;
            return s <= 0.03928 ? s / 12.92 : Math.Pow((s + 0.055) / 1.055, 2.4);
        }

        private static double Luma(Color c) { return (0.2126 * c.R + 0.7152 * c.G + 0.0722 * c.B) / 255.0; }

        private static double RelLuma(Color c)
        {
            return 0.2126 * Linear(c.R) + 0.7152 * Linear(c.G) + 0.0722 * Linear(c.B);
        }

        private static double ContrastRatio(Color a, Color b)
        {
            double l1 = RelLuma(a), l2 = RelLuma(b);
            return (Math.Max(l1, l2) + 0.05) / (Math.Min(l1, l2) + 0.05);
        }

        /// <summary>Towards white (amount &gt; 0) or black (&lt; 0), by that fraction.</summary>
        private static Color Mix(Color c, double amount)
        {
            Func<byte, byte> one = v => amount >= 0
                ? (byte)Math.Round(v + (255 - v) * amount)
                : (byte)Math.Round(v * (1 + amount));
            return Color.FromRgb(one(c.R), one(c.G), one(c.B));
        }

        private static SolidColorBrush Freeze(SolidColorBrush b) { b.Freeze(); return b; }

        private static Style BuildSolidButtonStyle(string prefix)
        {
            string xaml = @"<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
       xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='Button'>
  <Setter Property='Foreground' Value='{DynamicResource {PREFIX}Text}'/>
  <Setter Property='Background' Value='{DynamicResource {PREFIX}}'/>
  <Setter Property='BorderBrush' Value='{DynamicResource {PREFIX}}'/>
  <Setter Property='BorderThickness' Value='1'/>
  <Setter Property='Padding' Value='12,4'/>
  <Setter Property='FontWeight' Value='SemiBold'/>
  <Setter Property='Cursor' Value='Hand'/>
  <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
  <Setter Property='HorizontalContentAlignment' Value='Center'/>
  <Setter Property='Template'>
    <Setter.Value>
      <ControlTemplate TargetType='Button'>
        <Border x:Name='b' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}'
                BorderThickness='{TemplateBinding BorderThickness}' CornerRadius='4' Padding='{TemplateBinding Padding}'>
          <ContentPresenter HorizontalAlignment='{TemplateBinding HorizontalContentAlignment}' VerticalAlignment='Center' RecognizesAccessKey='True'/>
        </Border>
        <ControlTemplate.Triggers>
          <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource {PREFIX}Hover}'/><Setter TargetName='b' Property='BorderBrush' Value='{DynamicResource {PREFIX}Hover}'/></Trigger>
          <Trigger Property='IsPressed' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource {PREFIX}Pressed}'/><Setter TargetName='b' Property='BorderBrush' Value='{DynamicResource {PREFIX}Pressed}'/></Trigger>
          <Trigger Property='IsKeyboardFocused' Value='True'><Setter TargetName='b' Property='BorderBrush' Value='{DynamicResource TzText}'/></Trigger>
          <Trigger Property='IsEnabled' Value='False'><Setter TargetName='b' Property='Opacity' Value='0.45'/></Trigger>
        </ControlTemplate.Triggers>
      </ControlTemplate>
    </Setter.Value>
  </Setter>
</Style>".Replace("{PREFIX}", prefix);
            return (Style)XamlReader.Parse(xaml);
        }

        private const string Styles = @"
<ResourceDictionary xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
                    xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml'>
  <Style TargetType='Button'>
    <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
    <Setter Property='Background' Value='{DynamicResource TzButton}'/>
    <Setter Property='BorderBrush' Value='{DynamicResource TzBorder}'/>
    <Setter Property='BorderThickness' Value='1'/>
    <Setter Property='Padding' Value='12,4'/>
    <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='Button'>
          <Border x:Name='b' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}'
                  BorderThickness='{TemplateBinding BorderThickness}' CornerRadius='4' Padding='{TemplateBinding Padding}'>
            <ContentPresenter HorizontalAlignment='{TemplateBinding HorizontalContentAlignment}' VerticalAlignment='Center' RecognizesAccessKey='True'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource TzHover}'/></Trigger>
            <Trigger Property='IsPressed' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource TzPressed}'/></Trigger>
            <Trigger Property='IsKeyboardFocused' Value='True'><Setter TargetName='b' Property='BorderBrush' Value='{DynamicResource TzAccent}'/></Trigger>
            <Trigger Property='IsEnabled' Value='False'><Setter TargetName='b' Property='Opacity' Value='0.45'/></Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <Style TargetType='TextBox'>
    <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
    <Setter Property='Background' Value='{DynamicResource TzField}'/>
    <Setter Property='BorderBrush' Value='{DynamicResource TzBorder}'/>
    <Setter Property='CaretBrush' Value='{DynamicResource TzText}'/>
    <Setter Property='SelectionBrush' Value='{DynamicResource TzAccent}'/>
    <Setter Property='BorderThickness' Value='1'/>
    <Setter Property='Padding' Value='8,2'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='TextBox'>
          <Border x:Name='b' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}'
                  BorderThickness='{TemplateBinding BorderThickness}' CornerRadius='4'>
            <ScrollViewer x:Name='PART_ContentHost' Margin='{TemplateBinding Padding}' Focusable='False'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='VerticalContentAlignment' Value='Center'><Setter TargetName='PART_ContentHost' Property='VerticalAlignment' Value='Center'/></Trigger>
            <Trigger Property='VerticalContentAlignment' Value='Bottom'><Setter TargetName='PART_ContentHost' Property='VerticalAlignment' Value='Bottom'/></Trigger>
            <Trigger Property='IsKeyboardFocusWithin' Value='True'><Setter TargetName='b' Property='BorderBrush' Value='{DynamicResource TzAccent}'/></Trigger>
            <Trigger Property='IsEnabled' Value='False'><Setter TargetName='b' Property='Opacity' Value='0.5'/></Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <Style TargetType='ComboBoxItem'>
    <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
    <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
    <Setter Property='Padding' Value='8,5'/>
    <Setter Property='Margin' Value='2,1'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='ComboBoxItem'>
          <Border x:Name='b' Background='Transparent' CornerRadius='4' Padding='{TemplateBinding Padding}'><ContentPresenter/></Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsSelected' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource TzSelected}'/></Trigger>
            <Trigger Property='IsHighlighted' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource TzRowHover}'/></Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <Style TargetType='ComboBox'>
    <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
    <Setter Property='Height' Value='28'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='ComboBox'>
          <Grid>
            <ToggleButton Focusable='False' ClickMode='Press'
                          IsChecked='{Binding IsDropDownOpen, Mode=TwoWay, RelativeSource={RelativeSource TemplatedParent}}'>
              <ToggleButton.Template>
                <ControlTemplate TargetType='ToggleButton'>
                  <Border x:Name='bd' Background='{DynamicResource TzField}' BorderBrush='{DynamicResource TzBorder}' BorderThickness='1' CornerRadius='4'>
                    <Path HorizontalAlignment='Right' VerticalAlignment='Center' Margin='0,0,9,0' Data='M0,0 L4,4 L8,0'
                          Stroke='{DynamicResource TzText}' StrokeThickness='1.5'/>
                  </Border>
                  <ControlTemplate.Triggers>
                    <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='bd' Property='BorderBrush' Value='{DynamicResource TzAccent}'/></Trigger>
                  </ControlTemplate.Triggers>
                </ControlTemplate>
              </ToggleButton.Template>
            </ToggleButton>
            <ContentPresenter x:Name='ContentSite' IsHitTestVisible='False' Margin='8,2,26,2' VerticalAlignment='Center'
                              Content='{TemplateBinding SelectionBoxItem}' ContentTemplate='{TemplateBinding SelectionBoxItemTemplate}'/>
            <TextBox x:Name='PART_EditableTextBox' Style='{x:Null}' Visibility='Hidden' IsReadOnly='{TemplateBinding IsReadOnly}'
                     Margin='2,1,24,1' Padding='6,0,2,0' VerticalContentAlignment='Center'
                     Background='Transparent' BorderThickness='0' Focusable='True'
                     Foreground='{DynamicResource TzText}' CaretBrush='{DynamicResource TzText}'
                     SelectionBrush='{DynamicResource TzAccent}'/>
            <Popup x:Name='PART_Popup' Placement='Bottom' IsOpen='{TemplateBinding IsDropDownOpen}' AllowsTransparency='True'
                   Focusable='False' PopupAnimation='Fade'>
              <Border Background='{DynamicResource TzField}' BorderBrush='{DynamicResource TzBorder}' BorderThickness='1' CornerRadius='8' Padding='2'
                      MinWidth='{TemplateBinding ActualWidth}' MaxHeight='{TemplateBinding MaxDropDownHeight}'>
                <ScrollViewer SnapsToDevicePixels='True'><ItemsPresenter KeyboardNavigation.DirectionalNavigation='Contained'/></ScrollViewer>
              </Border>
            </Popup>
          </Grid>
          <ControlTemplate.Triggers>
            <Trigger Property='IsEditable' Value='True'>
              <Setter Property='IsTabStop' Value='False'/>
              <Setter TargetName='PART_EditableTextBox' Property='Visibility' Value='Visible'/>
              <Setter TargetName='ContentSite' Property='Visibility' Value='Hidden'/>
            </Trigger>
            <Trigger Property='IsEnabled' Value='False'><Setter Property='Opacity' Value='0.5'/></Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <Style TargetType='ListBox'>
    <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
    <Setter Property='Background' Value='{DynamicResource TzField}'/>
    <Setter Property='BorderBrush' Value='{DynamicResource TzBorder}'/>
    <Setter Property='BorderThickness' Value='1'/>
  </Style>
  <Style TargetType='ListBoxItem'>
    <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
    <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
    <Setter Property='Padding' Value='8,4'/>
    <Setter Property='Margin' Value='2,1'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='ListBoxItem'>
          <Border x:Name='b' Background='Transparent' CornerRadius='4' Padding='{TemplateBinding Padding}'>
            <ContentPresenter HorizontalAlignment='{TemplateBinding HorizontalContentAlignment}'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource TzRowHover}'/></Trigger>
            <Trigger Property='IsSelected' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource TzSelected}'/></Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <Style TargetType='TabItem'>
    <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
    <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='TabItem'>
          <Border x:Name='b' Background='Transparent' BorderBrush='Transparent' BorderThickness='0,0,0,2'
                  Padding='{TemplateBinding Padding}' Margin='0,0,4,0'>
            <ContentPresenter ContentSource='Header' VerticalAlignment='Center'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource TzHover}'/></Trigger>
            <Trigger Property='IsSelected' Value='True'><Setter TargetName='b' Property='BorderBrush' Value='{DynamicResource TzAccent}'/></Trigger>
            <Trigger Property='IsSelected' Value='False'><Setter Property='Opacity' Value='0.7'/></Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <!-- Right-click menus: Windows' own keeps a pale strip for icons down the left, a white
       blob in a dark theme (2026-10-09). -->
  <Style TargetType='ContextMenu'>
    <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='ContextMenu'>
          <Border Background='{DynamicResource TzField}' BorderBrush='{DynamicResource TzBorder}' BorderThickness='1' CornerRadius='8' Padding='4'>
            <StackPanel IsItemsHost='True' KeyboardNavigation.DirectionalNavigation='Cycle'/>
          </Border>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>
  <Style TargetType='MenuItem'>
    <Setter Property='Foreground' Value='{DynamicResource TzText}'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='MenuItem'>
          <Border x:Name='b' Background='Transparent' Padding='10,6,20,6' Margin='2,1' CornerRadius='4'>
            <ContentPresenter ContentSource='Header' RecognizesAccessKey='True'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsHighlighted' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource TzHover}'/></Trigger>
            <Trigger Property='IsEnabled' Value='False'><Setter Property='Opacity' Value='0.45'/></Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <Style TargetType='ProgressBar'>
    <Setter Property='Foreground' Value='{DynamicResource TzAccent}'/>
    <Setter Property='Background' Value='{DynamicResource TzField}'/>
    <Setter Property='BorderBrush' Value='{DynamicResource TzBorder}'/>
    <Setter Property='BorderThickness' Value='1'/>
  </Style>
  <Style TargetType='ScrollBar'>
    <Setter Property='Width' Value='10'/>
    <Setter Property='MinWidth' Value='10'/>
    <Setter Property='Background' Value='Transparent'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='ScrollBar'>
          <Track x:Name='PART_Track' IsDirectionReversed='True'>
            <Track.DecreaseRepeatButton><RepeatButton x:Name='back' Command='ScrollBar.PageUpCommand' Opacity='0' Focusable='False'/></Track.DecreaseRepeatButton>
            <Track.IncreaseRepeatButton><RepeatButton x:Name='on' Command='ScrollBar.PageDownCommand' Opacity='0' Focusable='False'/></Track.IncreaseRepeatButton>
            <Track.Thumb>
              <Thumb>
                <Thumb.Template>
                  <ControlTemplate TargetType='Thumb'>
                    <Border x:Name='t' Background='{DynamicResource TzBorder}' CornerRadius='3' Margin='2,2'/>
                    <ControlTemplate.Triggers>
                      <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='t' Property='Background' Value='{DynamicResource TzMuted}'/></Trigger>
                    </ControlTemplate.Triggers>
                  </ControlTemplate>
                </Thumb.Template>
              </Thumb>
            </Track.Thumb>
          </Track>
          <ControlTemplate.Triggers>
            <Trigger Property='Orientation' Value='Horizontal'>
              <Setter TargetName='PART_Track' Property='IsDirectionReversed' Value='False'/>
              <Setter TargetName='back' Property='Command' Value='ScrollBar.PageLeftCommand'/>
              <Setter TargetName='on' Property='Command' Value='ScrollBar.PageRightCommand'/>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
    <Style.Triggers>
      <Trigger Property='Orientation' Value='Horizontal'>
        <Setter Property='Width' Value='Auto'/>
        <Setter Property='MinWidth' Value='0'/>
        <Setter Property='Height' Value='10'/>
      </Trigger>
    </Style.Triggers>
  </Style>
  <Style TargetType='CheckBox'><Setter Property='Foreground' Value='{DynamicResource TzText}'/><Setter Property='FocusVisualStyle' Value='{x:Null}'/></Style>
  <Style TargetType='RadioButton'><Setter Property='Foreground' Value='{DynamicResource TzText}'/><Setter Property='FocusVisualStyle' Value='{x:Null}'/></Style>
</ResourceDictionary>";
    }
}
