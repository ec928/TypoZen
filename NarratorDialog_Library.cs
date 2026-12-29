using System;
using System.Collections.Generic;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace TypoZen
{
    // Narrator Manager, the Manage voices tab: the list of voices, and editing, moving and deleting them.
    internal sealed partial class NarratorDialog
    {
        private Grid _lib;
        private ListBox _libList;
        private Button _libPlay, _libPlayOpt, _editVoice, _exportVoice, _deleteVoice, _importVoice, _openVoiceFolder;
        private TextBox _libDesc;
        private Border _libCard;

        /// <summary>The Manage voices tab's left side: the voices, and what can be done with one.</summary>
        private void BuildLibrary()
        {
            // Everything here acts at once -- a deleted voice goes to the Recycle Bin there and then.
            _lib = new Grid();
            _lib.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1.15, GridUnitType.Star), MinWidth = 360 });
            _lib.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1.25, GridUnitType.Star), MinWidth = 380 });

            var libPanel = new StackPanel();
            libPanel.Children.Add(Dialogs.Heading("Voice library"));
            libPanel.Children.Add(Dialogs.Note("Changes to voices take effect immediately."));
            _libList = new ListBox { Height = 220, MinWidth = 260 };
            _libPlay = Dialogs.Button("▶ Play sample");
            _libPlay.ToolTip = SampleTip;
            _libPlayOpt = Dialogs.Button("▾");
            _libPlayOpt.Width = 22;
            _libPlayOpt.Padding = new Thickness(0);
            _libPlayOpt.ToolTip = "Sample options: change sample text or instruction";
            var libPlayRow = new DockPanel { Margin = new Thickness(0, 0, 0, 8) };
            DockPanel.SetDock(_libPlayOpt, Dock.Right);
            _libPlayOpt.Margin = new Thickness(2, 0, 0, 0);
            libPlayRow.Children.Add(_libPlayOpt);
            libPlayRow.Children.Add(_libPlay);

            _editVoice = Dialogs.Button("Edit...");
            _editVoice.ToolTip = "Change this voice's name or description.";
            _exportVoice = Dialogs.Button("Export...");
            _exportVoice.ToolTip = "Saves this voice as a .tzvoice file, to keep or use on another PC. Designing from the same description makes a different person each time, so a voice you like is worth keeping.";
            _deleteVoice = Dialogs.Button("Delete...");
            _importVoice = Dialogs.Button("Import...");
            _openVoiceFolder = Dialogs.Button("Open folder");
            _openVoiceFolder.ToolTip = "Open this voice's folder in File Explorer.";
            _openVoiceFolder.IsEnabled = false;
            foreach (var b in new[] { _libPlay, _editVoice, _exportVoice, _deleteVoice, _importVoice, _openVoiceFolder })
            {
                b.HorizontalContentAlignment = HorizontalAlignment.Left;
            }
            _editVoice.Margin = new Thickness(0, 0, 0, 8);
            _exportVoice.Margin = new Thickness(0, 0, 0, 8);
            _deleteVoice.Margin = new Thickness(0, 0, 0, 8);
            _importVoice.Margin = new Thickness(0, 0, 0, 8);
            _openVoiceFolder.Margin = new Thickness(0, 0, 0, 8);

            var libButtons = new StackPanel { Margin = new Thickness(8, 0, 0, 0), Width = 144 };
            libButtons.Children.Add(libPlayRow);
            libButtons.Children.Add(_editVoice);
            libButtons.Children.Add(_exportVoice);
            libButtons.Children.Add(_deleteVoice);
            libButtons.Children.Add(new Separator { Margin = new Thickness(0, 0, 0, 8), Opacity = 0.4 });
            libButtons.Children.Add(_importVoice);
            libButtons.Children.Add(_openVoiceFolder);
            // Back to the voice list that decides the Read Aloud menu: favourites and narrator or
            // character, for this narrator. Only those here -- the reading voice is this window's
            // own choice, saved with Save, so the list offers no "Use voice" (Ed, 2026-10-18).
            var favouritesBtn = Dialogs.Button("Favourites...");
            favouritesBtn.HorizontalContentAlignment = HorizontalAlignment.Left;
            favouritesBtn.Margin = new Thickness(0, 0, 0, 8);
            favouritesBtn.ToolTip = "Star the voices to keep in the Read Aloud menu, and mark each one a narrator or a character voice.";
            favouritesBtn.Click += (s, e) =>
                VoicePicker.Show(_win, _cacheDir, _side.Engine, SavedVoice(), null, null);
            libButtons.Children.Add(new Separator { Margin = new Thickness(0, 0, 0, 8), Opacity = 0.4 });
            libButtons.Children.Add(favouritesBtn);

            var libRow = new DockPanel { Margin = new Thickness(0, 4, 0, 4) };
            DockPanel.SetDock(libButtons, Dock.Right);
            libRow.Children.Add(libButtons);
            libRow.Children.Add(_libList);
            libPanel.Children.Add(libRow);

            _libDesc = Selectable();
            _libDesc.Margin = new Thickness(0, 6, 0, 0);
            libPanel.Children.Add(_libDesc);

            _libCard = Card(libPanel, new Thickness(0, 0, 8, 0));
        }

        private void ListVoices()
        {

        }

        /// <summary>
        /// A voice the library can act on: one of the reader's, not built in.
        /// Any of the reader's voices, whichever narrator is chosen (Ed, 2026-10-09: Delete looked broken
        /// on a Qwen-made voice with Breeze chosen). Never the built-in narrator or a model's own speaker.
        /// </summary>
        private bool Removable(VoiceItem v)
        {
            return v != null && !string.IsNullOrEmpty(v.Preview) && v.Source != "builtin"
                                                  && (v.Mine || (_side.Breeze && v.Source == "qwen"));
        }

        private void RefreshLibButtons()
        {
            var v = _libList.SelectedItem as VoiceItem;
            _deleteVoice.IsEnabled = Removable(v);
            _editVoice.IsEnabled = Removable(v);
            // Any voice with its recordings on disk can be saved, including the other narrator's;
            // only deleting is limited to the narrator that owns it.
            _exportVoice.IsEnabled = v != null && !string.IsNullOrEmpty(v.Preview) && System.IO.File.Exists(v.Preview);
            _openVoiceFolder.IsEnabled = v != null;
        }

        private void FillVoices()
        {
            string keep = _voiceBox.SelectedItem is VoiceItem ? ((VoiceItem)_voiceBox.SelectedItem).Id : SavedVoice();
            string keepLib = _libList.SelectedItem is VoiceItem ? ((VoiceItem)_libList.SelectedItem).Id : keep;
            _voiceBox.Items.Clear();
            _libList.Items.Clear();
            foreach (var v in _voices) { _voiceBox.Items.Add(v); _libList.Items.Add(v); }
            _voiceBox.SelectedIndex = _voices.Count > 0 ? 0 : -1;
            _libList.SelectedIndex = _voices.Count > 0 ? 0 : -1;
            for (int i = 0; i < _voices.Count; i++)
            {
                if (_voices[i].Id == keep) _voiceBox.SelectedIndex = i;
                if (_voices[i].Id == keepLib) _libList.SelectedIndex = i;
            }
            // The cast pickers are rebuilt with the new list, keeping each choice.
            var old = new List<Tuple<string, string, ComboBox, TextBox>>(_castRows);
            _castRows.Clear();
            _castStrengthBoxes.Clear();
            _castPlays.Clear();
            _castPanel.Children.Clear();
            _castEmpty.Visibility = Visibility.Visible;
            foreach (var r in old)
                AddCastRow(r.Item1, r.Item2, CastRowVoice(r.Item3), r.Item4.Text);
            RefreshLibButtons();
        }

        private void LoadVoices()
        {
            string json = _side.Engine.Call("GET", "/voices", null, 10000);
            var d = Json.Read(json);
            var list = new List<VoiceItem>();
            foreach (var o in (d["voices"] as System.Collections.IEnumerable) ?? new object[0])
            {
                var v = o as Dictionary<string, object>;
                if (v == null) continue;
                object src, bi;
                // Breeze lists the Qwen narrator's voices too, which only Qwen may delete.
                bool mine = _side.Breeze ? (v.TryGetValue("source", out src) && Convert.ToString(src) == "breeze")
                                        : !(v.TryGetValue("builtin", out bi) && bi is bool && (bool)bi);
                list.Add(new VoiceItem
                {
                    Id = Convert.ToString(v["id"]),
                    Name = Convert.ToString(v["name"]),
                    Description = Convert.ToString(v["description"]),
                    Preview = Convert.ToString(v["preview"]),
                    Mine = mine,
                    Source = _side.Breeze ? (v.TryGetValue("source", out src) ? Convert.ToString(src) : "") : (mine ? "qwen" : "builtin")
                });
            }
            _win.Dispatcher.Invoke((Action)(() => { _voices.Clear(); _voices.AddRange(list); FillVoices(); }));
        }

        private void WatchLibrary()
        {
            _fromSelected.Click += (s, e) => StartFrom(_libList.SelectedItem as VoiceItem);
            var libMenu = new ContextMenu();
            libMenu.SetResourceReference(Control.BackgroundProperty, "TzField");
            libMenu.SetResourceReference(Control.ForegroundProperty, "TzText");
            var copyDesc = new MenuItem { Header = "Copy description" };
            copyDesc.Click += (s, e) =>
            {
                var v = _libList.SelectedItem as VoiceItem;
                if (v == null || string.IsNullOrWhiteSpace(v.Description)) { Say("This voice has no description."); return; }
                try { Clipboard.SetText(v.Description); Say("Copied the description of \"" + v.Name + "\"."); }
                catch (Exception ex) { Say("Could not copy: " + ex.Message); }
            };
            var useDesc = new MenuItem { Header = "Use as starting point" };
            useDesc.Click += (s, e) => StartFrom(_libList.SelectedItem as VoiceItem);
            var editMenu = new MenuItem { Header = "Edit voice..." };
            editMenu.Click += (s, e) => { DoEditVoice(); };
            libMenu.Items.Add(copyDesc);
            libMenu.Items.Add(useDesc);
            libMenu.Items.Add(new Separator());
            libMenu.Items.Add(editMenu);
            // Right-click picks the voice under the pointer first, as lists everywhere else do.
            _libList.PreviewMouseRightButtonDown += (s, e) =>
            {
                var hit = e.OriginalSource as DependencyObject;
                while (hit != null && !(hit is ListBoxItem)) hit = VisualTreeHelper.GetParent(hit);
                if (hit != null) ((ListBoxItem)hit).IsSelected = true;
            };
            _libList.MouseDoubleClick += (s, e) =>
            {
                var v = _libList.SelectedItem as VoiceItem;
                if (Removable(v)) DoEditVoice();
            };
            libMenu.Opened += (s, e) =>
            {
                var v = _libList.SelectedItem as VoiceItem;
                copyDesc.IsEnabled = useDesc.IsEnabled = v != null && !string.IsNullOrWhiteSpace(v.Description);
                editMenu.IsEnabled = Removable(v);
            };
            _libList.ContextMenu = libMenu;
            // A right-click menu opens in a window of its own and need not find this one's styles, so
            // it is handed the theme's just before it opens (DialogTheme; the white strip, 2026-10-09).
            _libList.ContextMenuOpening += (s, e) =>
            {
                var menuStyle = _libList.TryFindResource(typeof(ContextMenu)) as Style;
                var itemStyle = _libList.TryFindResource(typeof(MenuItem)) as Style;
                if (menuStyle != null && libMenu.Style != menuStyle) libMenu.Style = menuStyle;
                if (itemStyle != null) libMenu.ItemContainerStyle = itemStyle;
            };
            _libList.SelectionChanged += (s, e) =>
            {
                var v = _libList.SelectedItem as VoiceItem;
                _libDesc.Text = v != null ? v.Description : "";
                RefreshLibButtons();
            };
        }

        /// <summary>One voice selected and in view. Off the UI thread, after LoadVoices.</summary>
        private void SelectVoice(string id)
        {
            _win.Dispatcher.Invoke((Action)(() =>
            {
                foreach (var listed in _libList.Items)
                {
                    var v = listed as VoiceItem;
                    if (v == null || v.Id != id) continue;
                    _libList.SelectedItem = v;
                    _libList.ScrollIntoView(v);
                    break;
                }
            }));
        }

        private void StartFrom(VoiceItem v)
        {
            if (v == null || string.IsNullOrWhiteSpace(v.Description)) { Say("This voice has no description to start from."); return; }
            _descBox.Text = v.Description;
            _descBox.Focus();
            _descBox.CaretIndex = _descBox.Text.Length;
            Say("Change the description, then Create 3 candidates.");
        }

        private Tuple<string, string> EditVoiceDetails(string initialName, string initialDesc)
        {
            var w = Dialogs.Make(_win, "Edit voice", 520);
            var nameEdit = Dialogs.Box(initialName);
            var descEdit = Dialogs.Box(initialDesc, 65, 140, true);
            var panel = new StackPanel { Margin = new Thickness(20, 16, 20, 6) };
            foreach (var part in new UIElement[] { Dialogs.Heading("Name:", 0), nameEdit, Dialogs.Heading("Description:", 0), descEdit })
                panel.Children.Add(part);
            Button ok;
            Dialogs.Fill(w, panel, DialogTheme.OkCancel(w, "Save", out ok));
            w.Loaded += (s, e) => { nameEdit.Focus(); nameEdit.SelectAll(); };
            return Dialogs.Accepted(w, ok, () => string.IsNullOrWhiteSpace(nameEdit.Text) ? "Give the voice a name." : null)
                ? Tuple.Create(nameEdit.Text.Trim(), descEdit.Text.Trim()) : null;
        }

        private void WatchLibraryButtons()
        {
            _editVoice.Click += (s, e) => DoEditVoice();

            _deleteVoice.Click += (s, e) =>
            {
                var v = _libList.SelectedItem as VoiceItem;
                if (!Removable(v)) return;
                // A voice in the Qwen narrator's folder is read by Breeze too: say it goes from both.
                bool shared = v.Source == "qwen" && _haveBreeze && _haveQwen;
                if (ThemedPrompt.Show(_win, "Delete the voice \"" + v.Name + "\"? "
                                    + (shared ? "It was made with the Qwen narrator and both narrators use it, so it goes from both. " : "")
                                    + "It goes to the Recycle Bin, so it can be restored from there; copies you exported are not touched. "
                                    + "Characters using it go back to the narrator's voice.",
                                    "Narrator", MessageBoxButton.OKCancel, MessageBoxImage.Question) != MessageBoxResult.OK) return;
                string id = v.Id;
                bool both = _side.Breeze && v.Source == "qwen";
                Work("Deleting...", 0, () =>
                {
                    EnsureNarrator();
                    _side.Engine.Call("POST", "/voices/delete", Json.Text(new Dictionary<string, object> { { "id", id }, { "both", both } }), 10000);
                    LoadVoices();
                    Say("Deleted \"" + v.Name + "\".");
                });
            };

            // Export is the voice's own folder in one zip, written aside and moved into place so a
            // failed write never leaves half a file where the reader chose to keep their voice.
            _exportVoice.Click += (s, e) =>
            {
                var v = _libList.SelectedItem as VoiceItem;
                if (v == null || string.IsNullOrEmpty(v.Preview) || !System.IO.File.Exists(v.Preview)) return;
                string dir = System.IO.Path.GetDirectoryName(v.Preview);
                string file = v.Name;
                foreach (char c in System.IO.Path.GetInvalidFileNameChars()) file = file.Replace(c, '-');
                var dlg = new Microsoft.Win32.SaveFileDialog
                {
                    Title = "Export voice",
                    FileName = file + ".tzvoice",
                    DefaultExt = ".tzvoice",
                    Filter = "TypoZen voice (*.tzvoice)|*.tzvoice"
                };
                if (dlg.ShowDialog(_win) != true) return;
                string target = dlg.FileName;
                try
                {
                    SafeFile.Make(target, part =>
                    {
                        System.IO.File.Delete(part);
                        using (var z = System.IO.Compression.ZipFile.Open(part, System.IO.Compression.ZipArchiveMode.Create))
                            foreach (string f in new[] { "print.npy", "meta.json", "preview.wav", "design.wav", "reference.wav" })
                            {
                                string p = System.IO.Path.Combine(dir, f);
                                if (System.IO.File.Exists(p)) System.IO.Compression.ZipFileExtensions.CreateEntryFromFile(z, p, f);
                            }
                        return true;
                    });
                    Say("Exported \"" + v.Name + "\" to " + target + ".");
                }
                catch (Exception ex)
                {
                    Say("Could not export the voice: " + ex.Message);
                }
            };

            // Import is the narrator's: it checks the voice-print is a real one before keeping it.
            _importVoice.Click += (s, e) =>
            {
                var dlg = new Microsoft.Win32.OpenFileDialog
                {
                    Title = "Import voices",
                    Multiselect = true,
                    Filter = "Saved voices (*.tzvoice, or print.npy or reference.wav in a voice folder)|*.tzvoice;print.npy;reference.wav"
                };
                if (dlg.ShowDialog(_win) != true) return;
                string[] files = dlg.FileNames;
                Work("Importing...", 0, () =>
                {
                    EnsureNarrator();
                    // The narrator's voice is left as it is: selecting what was imported would make
                    // it the narrator's voice at the next Save, which nobody asked for.
                    var said = new List<string>();
                    foreach (string f in files)
                    {
                        try
                        {
                            var d = Json.Read(
                                _side.Engine.Call("POST", "/voices/import", Json.Text(
                                    new Dictionary<string, object> { { "path", f } }), 30000));
                            string nm = Convert.ToString(d["name"]);
                            said.Add(d["already"] is bool && (bool)d["already"]
                                ? "\"" + nm + "\" is already installed"
                                : "imported \"" + nm + "\"");
                        }
                        catch (Exception ex) { said.Add(System.IO.Path.GetFileName(f) + ": " + ex.Message); }
                    }
                    LoadVoices();
                    string all = string.Join("; ", said.ToArray());
                    bool any = said.Exists(x => x.StartsWith("imported"));
                    Say(all.Substring(0, 1).ToUpper() + all.Substring(1) + "."
                        + (any ? " Choose it on the Reading tab, or for a character on Cast." : ""));
                });
            };

            _openVoiceFolder.Click += (s, e) =>
            {
                var v = _libList.SelectedItem as VoiceItem;
                string dir = null;
                if (v != null)
                {
                    if (!string.IsNullOrEmpty(v.Preview) && System.IO.File.Exists(v.Preview))
                        dir = System.IO.Path.GetDirectoryName(v.Preview);
                    if (string.IsNullOrEmpty(dir) || !System.IO.Directory.Exists(dir))
                    {
                        string breezeDir = System.IO.Path.Combine(BreezeNarrator.RootDir(_cacheDir), "voices", v.Id);
                        string qwenDir = System.IO.Path.Combine(QwenNarrator.RootDir(_cacheDir), "voices", v.Id);
                        if (System.IO.Directory.Exists(breezeDir)) dir = breezeDir;
                        else if (System.IO.Directory.Exists(qwenDir)) dir = qwenDir;
                        else if (v.Source == "qwen") dir = qwenDir;
                        else dir = System.IO.Path.Combine(_side.Engine.VoicesDir(_cacheDir), v.Id);
                    }
                }
                if (string.IsNullOrEmpty(dir) || !System.IO.Directory.Exists(dir))
                {
                    dir = _side.Engine.VoicesDir(_cacheDir);
                }
                try { if (!System.IO.Directory.Exists(dir)) System.IO.Directory.CreateDirectory(dir); } catch (Exception fault) { Fault.Report(fault); }
                Folders.Show(dir);
            };
        }

        private async void DoEditVoice()
        {
            var v = _libList.SelectedItem as VoiceItem;
            if (!Removable(v)) return;
            string curName = v.Name ?? "";
            string curDesc = v.Description ?? "";
            var res = EditVoiceDetails(curName, curDesc);
            if (res == null) return;
            string newName = res.Item1, newDesc = res.Item2;
            if (newName == curName && newDesc == curDesc) return;
            try
            {
                string dir = !string.IsNullOrEmpty(v.Preview) ? System.IO.Path.GetDirectoryName(v.Preview) : null;
                if (string.IsNullOrEmpty(dir) || !System.IO.Directory.Exists(dir))
                {
                    string own = System.IO.Path.Combine(_side.Engine.VoicesDir(_cacheDir), v.Id);
                    dir = System.IO.Directory.Exists(own) ? own : System.IO.Path.Combine(QwenNarrator.Engine.VoicesDir(_cacheDir), v.Id);
                }
                string metaPath = System.IO.Path.Combine(dir, "meta.json");
                var meta = QwenNarrator.ReadJson(metaPath);
                meta["name"] = newName;
                meta["description"] = newDesc;
                TypoZenWindow.WriteKept(metaPath, Json.Text(meta));

                bool told = _side.Engine.Ready();
                if (told)
                {
                    try
                    {
                        string change = Json.Text(new Dictionary<string, object> { { "id", v.Id }, { "name", newName }, { "description", newDesc } });
                        var engine = _side.Engine;
                        await System.Threading.Tasks.Task.Run(() => engine.Call("POST", "/voices/update", change, 10000));      // it may be rendering
                    }
                    catch (Exception fault) { Fault.Report(fault); told = false; }
                }

                // Its own list would have the old name.
                string keptId = v.Id;
                if (told) await System.Threading.Tasks.Task.Run(() => LoadVoices());
                else { v.Name = newName; v.Description = newDesc; FillVoices(); }
                SelectVoice(keptId);
                Say(told ? "Updated voice \"" + newName + "\"." : "Saved \"" + newName + "\". " + _side.Engine.Name + " uses it from its next start.");
            }
            catch (Exception ex)
            {
                Say("Could not update voice: " + ex.Message);
            }
        }
    }
}
