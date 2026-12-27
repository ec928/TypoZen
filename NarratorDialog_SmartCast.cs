using System;
using System.Collections.Generic;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;

namespace TypoZen
{
    // Narrator Manager, Smart Cast: finding who says each line, with Gemini.
    internal sealed partial class NarratorDialog
    {
        private int _chapStart, _chapEnd, _chapDlgBlocks;

        private void WatchChapter()
        {
            _chapStart = -1;
            _chapEnd = -1;
            _chapDlgBlocks = -1;

            if (_chapterScriptBadge != null)
            {
                UpdateChapterScriptBadge();
                ChapterInfoArrived = json =>
                {
                    _win.Dispatcher.BeginInvoke((Action)(() =>
                    {
                        try
                        {
                            var d = Json.Read(json);
                            if (d != null)
                            {
                                object oS, oE, oD;
                                if (d.TryGetValue("start", out oS)) _chapStart = Convert.ToInt32(oS);
                                if (d.TryGetValue("end", out oE)) _chapEnd = Convert.ToInt32(oE);
                                if (d.TryGetValue("dialogueBlocks", out oD)) _chapDlgBlocks = Convert.ToInt32(oD);
                                UpdateChapterScriptBadge();
                            }
                        }
                        catch (Exception fault) { Fault.Report(fault); }
                    }));
                };
                try { if (_sendToPage != null) _sendToPage("cmd:narrator_chapter_info"); } catch (Exception fault) { Fault.Report(fault); }
            }
        }

        /// <summary>The characters' rows on screen, into the cast.</summary>
        private void TakeCastRows()
        {
            foreach (var r in _castRows)
            {
                string who = r.Item1, id = CastRowVoice(r.Item3), line = (r.Item4.Text ?? "").Trim();
                if (id.Length > 0)
                {
                    _cast.Voices[who] = id;
                    _cast.Names[who] = r.Item2;
                    _cast.Strengths[who] = CastStrengthOf(who);
                }
                else
                {
                    _cast.Voices.Remove(who);
                    _cast.Names.Remove(who);
                    _cast.Strengths.Remove(who);
                }
                if (id.Length > 0 && line.Length > 0) _cast.Instructions[who] = line;
                else _cast.Instructions.Remove(who);
            }
        }

        private void UpdateChapterScriptBadge()
        {
            if (_chapterScriptBadge == null) return;
            int totalBlocksInBook = 0;
            int blocksInChapter = 0;
            var seenBookBlocks = new HashSet<int>();
            var seenChapBlocks = new HashSet<int>();
            if (_cast.QuoteScript != null)
            {
                foreach (var k in _cast.QuoteScript.Keys)
                {
                    if (string.IsNullOrEmpty(k) || k[0] != '@') continue;
                    int colon = k.IndexOf(':');
                    int bi;
                    if (colon > 1 && int.TryParse(k.Substring(1, colon - 1), out bi))
                    {
                        seenBookBlocks.Add(bi);
                        if (_chapStart >= 0 && _chapEnd > _chapStart && bi >= _chapStart && bi < _chapEnd)
                            seenChapBlocks.Add(bi);
                    }
                }
            }
            totalBlocksInBook = seenBookBlocks.Count;
            blocksInChapter = seenChapBlocks.Count;
            int aliasesCount = _cast.Aliases != null ? _cast.Aliases.Count : 0;
            string aliasNote = aliasesCount > 0 ? string.Format(" · {0} aliases active book-wide", aliasesCount) : "";

            if (blocksInChapter > 0)
            {
                _chapterScriptBadge.Text = string.Format("\u2713 Current chapter scripted ({0} dialogue paragraphs · {1} in book{2})",
                    blocksInChapter, totalBlocksInBook, aliasNote);
            }
            else if (_chapDlgBlocks == 0)
            {
                _chapterScriptBadge.Text = string.Format("No dialogue in current chapter · {0} scripted paragraphs in book{1}",
                    totalBlocksInBook, aliasNote);
            }
            else if (_chapDlgBlocks > 0)
            {
                _chapterScriptBadge.Text = string.Format("Current chapter not scripted ({0} dialogue paragraphs) · {1} in book{2}",
                    _chapDlgBlocks, totalBlocksInBook, aliasNote);
            }
            else if (totalBlocksInBook > 0 || aliasesCount > 0)
            {
                _chapterScriptBadge.Text = string.Format("{0} scripted paragraphs in book{1}", totalBlocksInBook, aliasNote);
            }
            else
            {
                _chapterScriptBadge.Text = "No chapter script saved for this book yet";
            }
        }

        private void WatchSmartCast()
        {
            if (_smartCast == null) return;
            Action<string> smartCastEnded = msg =>
            {
                _smartCastRun = null;
                _smartCastAsking = false;
                _scriptChapterOnly = false;
                _smartCast.Content = "Smart Cast (Gemini)";
                _smartCast.IsEnabled = true;
                if (_scriptChapter != null)
                {
                    _scriptChapter.Content = "Script chapter";
                    _scriptChapter.IsEnabled = true;
                }
                if (_smartCastProgress != null) _smartCastProgress.Visibility = Visibility.Collapsed;
                if (_smartCastStatus != null) _smartCastStatus.Visibility = Visibility.Collapsed;
                _busyBar.Visibility = Visibility.Collapsed;
                if (msg != null) Say(msg);
            };

            // Stops the run there is, or starts one: the whole cast, or this chapter's lines with the cast there is.
            Action<bool> press = chapter =>
            {
                string what = chapter ? "Chapter scripting" : "Smart Cast";
                if (_smartCastRun != null)
                {
                    _smartCastRun.Cancel();
                    // Still waiting on the page: nothing has gone to Gemini, so it is over now.
                    if (!_smartCastAsking) { smartCastEnded(what + " stopped. The cast was not changed."); return; }
                    _smartCast.IsEnabled = false;
                    if (_scriptChapter != null) _scriptChapter.IsEnabled = false;
                    Say("Stopping " + what + "...");
                    return;
                }
                // It sends the book's dialogue to Google. Privacy Mode blocks it,
                // as it blocks the online Edge voices.
                if (QwenNarrator.PrivateMode)
                {
                    Say(what + " is off while Privacy Mode is on: it sends the book's dialogue to Google.");
                    return;
                }
                if (chapter)
                {
                    // The cast as it is on screen, saved or not; still to be saved if it was.
                    _scriptDirty = Dirty();
                    TakeCastRows();
                    if (_cast.Voices.Count == 0)
                    {
                        Say("Assign at least one character voice (or run Smart Cast first) before scripting a chapter.");
                        return;
                    }
                }
                if (!GeminiDirector.HasApiKey())
                {
                    ShowApiKeyModal();
                    if (!GeminiDirector.HasApiKey()) return;
                }
                string doing = chapter ? "Extracting current chapter dialogue for Gemini..." : "Extracting dialogue excerpts for Gemini Script Director...";
                if (_smartCastStatus != null)
                {
                    _smartCastStatus.Text = doing;
                    _smartCastStatus.Visibility = Visibility.Visible;
                }
                if (_smartCastProgress != null)
                {
                    _smartCastProgress.IsIndeterminate = true;
                    _smartCastProgress.Visibility = Visibility.Visible;
                }
                _scriptChapterOnly = chapter;
                _smartCastRun = new CancellationTokenSource();
                (chapter ? _scriptChapter : _smartCast).Content = chapter ? "Stop Scripting" : "Stop Smart Cast";
                if (chapter) _smartCast.IsEnabled = false;
                else if (_scriptChapter != null) _scriptChapter.IsEnabled = false;
                Say(doing);
                _busyBar.Visibility = Visibility.Visible;
                _sendToPage("cmd:narrator_cast_gemini");
            };
            _smartCast.Click += (s, e) => press(false);
            if (_scriptChapter != null) _scriptChapter.Click += (s, e) => press(true);

            GeminiPayloadArrived = json =>
            {
                if (_smartCastRun == null) return;   // stopped before the page answered
                _smartCastAsking = true;
                bool onlyScript = _scriptChapterOnly;
                var stop = _smartCastRun.Token;
                new System.Threading.Thread(() =>
                {
                    try
                    {
                        Action<int, int, string> onProgress = (cur, total, msg) =>
                        {
                            _win.Dispatcher.BeginInvoke((Action)(() =>
                            {
                                if (_smartCastProgress != null)
                                {
                                    _smartCastProgress.IsIndeterminate = false;
                                    _smartCastProgress.Minimum = 0;
                                    _smartCastProgress.Maximum = total;
                                    _smartCastProgress.Value = cur;
                                }
                                if (_smartCastStatus != null)
                                {
                                    _smartCastStatus.Text = msg;
                                    _smartCastStatus.Visibility = Visibility.Visible;
                                }
                                Say(msg);
                            }));
                        };

                        if (onlyScript)
                        {
                            List<int> chapterParas;
                            var scriptRes = GeminiDirector.AttributePayloadForExistingCast(json, _cast, onProgress, stop, out chapterParas);
                            if (scriptRes == null)
                            {
                                _win.Dispatcher.BeginInvoke((Action)(() => smartCastEnded("No dialogue quotes found to script in this chapter.")));
                                return;
                            }
                            _win.Dispatcher.BeginInvoke((Action)(() =>
                            {
                                smartCastEnded(null);
                                GeminiDirector.StoreAttributedQuotesIntoCast(_cast, scriptRes.Quotes, chapterParas);
                                _scriptDirty = true;
                                UpdateChapterScriptBadge();
                                Say(string.Format(scriptRes.Failed == null ? "Chapter scripted via {0}: {1} dialogue quotes mapped to your existing cast. Click Save to apply."
                                    : "Only part of the chapter was scripted ({1} quotes): {2}. Click Save to keep that part.",
                                    scriptRes.ModelUsed ?? "Gemini", scriptRes.Quotes.Count, scriptRes.Failed));
                                _unsaved.Visibility = Visibility.Visible;
                            }));
                            return;
                        }

                        var baseVoices = new List<GeminiDirector.VoiceOption>();
                        foreach (var vi in _voices)
                        {
                            if (!string.IsNullOrEmpty(vi.Id))
                                baseVoices.Add(new GeminiDirector.VoiceOption { Id = vi.Id, Name = vi.Name, Description = vi.Description });
                        }

                        List<int> parasList;
                        var result = GeminiDirector.AnalyzePayload(json, _book, _cacheDir, baseVoices, onProgress, stop, out parasList);

                        if (result == null)
                        {
                            _win.Dispatcher.BeginInvoke((Action)(() => smartCastEnded("No dialogue quotes found to analyze in this book.")));
                            return;
                        }

                        _win.Dispatcher.BeginInvoke((Action)(() =>
                        {
                            smartCastEnded(null);
                            try
                            {
                                // Clear existing rows and populate with Gemini's character casting
                                _castPanel.Children.Clear();
                                _castRows.Clear();
                                _castPlays.Clear();

                                int shown = 0;
                                int speakingCount = 0;
                                foreach (var c in result.Characters)
                                {
                                    if (shown++ >= 60) break;
                                    if (c.Lines > 0) speakingCount++;
                                    string key = c.Key;
                                    string name = c.Lines > 0
                                        ? string.Format("{0}  ({1} lines)", c.Name, c.Lines)
                                        : (c.BookLines > 0
                                            ? string.Format("{0}  (~{1} lines)", c.Name, c.BookLines)
                                            : string.Format("{0}  (book cast)", c.Name));
                                    AddCastRow(key, name, c.Voice, c.Instruction);
                                    if (c.Strength > 0)
                                    {
                                        _castStrengthText[key] = c.Strength.ToString("0.#");
                                        TextBox sb;
                                        if (_castStrengthBoxes.TryGetValue(key, out sb)) sb.Text = _castStrengthText[key];
                                    }
                                }

                                // Populate quote attribution script and book-wide aliases. When the mapping
                                // failed part way, the scripts there were stay.
                                if (result.Failed == null)
                                {
                                    _cast.QuoteScript.Clear();
                                    _cast.QuoteCues.Clear();
                                    _cast.Aliases.Clear();
                                }
                                if (result.ResolvedAliases != null)
                                {
                                    foreach (var kv in result.ResolvedAliases)
                                    {
                                        _cast.Aliases[kv.Key] = kv.Value;
                                    }
                                }
                                GeminiDirector.StoreAttributedQuotesIntoCast(_cast, result.Quotes, parasList);
                                _scriptDirty = true;
                                UpdateChapterScriptBadge();

                                Say(string.Format(result.Failed == null ? "AI Cast complete via {0}: {1} novel characters cast ({2} in this chapter), {3} quotes mapped. Click Save to apply."
                                    : "{1} characters cast, but the dialogue was not all mapped ({3} quotes): {4}. Earlier scripts are kept. Click Save to apply.",
                                    result.ModelUsed ?? "Gemini", result.Characters.Count, speakingCount, result.Quotes.Count, result.Failed));
                                _unsaved.Visibility = Visibility.Visible;
                            }
                            catch (Exception popEx)
                            {
                                Say("Could not display cast: " + popEx.Message);
                            }
                        }));
                    }
                    catch (OperationCanceledException)
                    {
                        _win.Dispatcher.BeginInvoke((Action)(() => smartCastEnded("Smart Cast stopped. The cast was not changed.")));
                    }
                    catch (Exception ex)
                    {
                        _win.Dispatcher.BeginInvoke((Action)(() => smartCastEnded("Gemini error: " + ex.Message)));
                    }
                }) { IsBackground = true }.Start();
            };
        }
    }
}
