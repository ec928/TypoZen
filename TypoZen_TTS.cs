using System;
using System.IO;
using System.Linq;
using System.Media;
using System.Threading.Tasks;
using System.Collections.Generic;
using Windows.Media.SpeechSynthesis;

namespace TypoZen
{
    public class VoiceInfo
    {
        public string Id { get; set; }
        public string Name { get; set; }
        public bool IsSapi { get; set; }

        /// <summary>
        /// What kind of engine speaks it: "local" for a neural voice running on this
        /// computer, "cloud" for one that sends the text to a web service, "" for the
        /// classic voices Windows has always had and for third-party ones.
        ///
        /// Read from the voice's own NaturalVoiceType attribute rather than from its
        /// name: an adapter that registers Narrator's natural voices reports
        /// "Narrator;Local", and the online ones "Edge;Cloud". Names vary per machine,
        /// this does not.
        /// </summary>
        public string Kind { get; set; }

        /// <summary>Language and country, e.g. "en-GB"; "" if the voice does not say.</summary>
        public string Culture { get; set; }

        /// <summary>"Female", "Male", or "" if the voice does not say.</summary>
        public string Gender { get; set; }
    }

    public static class TypoZen_TTS
    {
        private static Windows.Media.SpeechSynthesis.SpeechSynthesizer _winrtSynth;
        private static System.Speech.Synthesis.SpeechSynthesizer _sapiSynth;
        private static System.Windows.Media.MediaPlayer _player;
        // What to do when the play underway ends, and when an online voice cannot be reached. Given
        // with each play, so one play's ending can never be taken for another's: a sample that ended
        // used to move the reading on, and the failure handler was wiped by the play it was set for.
        private static Action _finished, _failed;
        /// <summary>One line per step, for debug.log. Never passed the text being read.</summary>
        public static Action<string> Log;
        /// <summary>Strictly opt-in: online natural voices (Edge Speech) enabled via File -> Settings -> Extensions.</summary>
        public static bool EnableOnlineVoices { get; set; } = false;
        private static System.Threading.CancellationTokenSource _edgeCts;

        // Every play used to share one typozen_tts_temp.wav, rewritten while the player
        // might still hold the previous one; and any failure -- synthesis, a file the
        // player could not open -- was swallowed without OnPlaybackFinished, so the page
        // sat on "Stop" for ever with nothing playing. Now each play has its own file,
        // every failure ends the play, and a newer play retires an older one.
        private static int _generation;
        private static string _currentWav;
        /// <summary>The generation the open player belongs to. A later Stop or Halt retires it,
        /// so MediaEnded from the file just closed is not the end of the next paragraph.</summary>
        private static int _playerGen;
        /// <summary>Pause arrived before this play had a sound to hold. Resume starts it.</summary>
        private static bool _held;

        // SAPI voices speak straight to the audio device, from the first audio they have.
        // They used to be synthesised whole into a wav and only then played: fine for IVONA
        // (866 chars in 982 ms), but the natural voices through NaturalVoiceSAPIAdapter took
        // 17,421 ms for the same 866 chars (debug.log, 2026-09-19) -- 17 s of nothing.
        private static System.Speech.Synthesis.Prompt _sapiPrompt;   // the one speaking now
        private static System.Diagnostics.Stopwatch _sapiClock;
        private static int _sapiGen;
        private static bool _sapiHeard;
        // The paragraph this SAPI voice is in the middle of, so a speed change can say it
        // again. The rate is fixed when Speak starts; the engine will not change it live.
        private static string _liveText;
        private static string _liveVoice;
        private static double _liveSpeed = 1;
        private static bool _liveSapi;

        // HDMI (and some USB / Bluetooth) outputs sleep after a few seconds of silence and
        // drop the first second or so of the next sound while they re-lock. Measured on
        // 2026-09-19: plays 32 s apart were silent though TypoZen played every sample
        // (debug.log: opened, 716 ms of audio, ended). So a play starts with a second of
        // silence for the output to wake up in.
        //
        // Every play, not only after a quiet spell. An 8 s threshold was tried first: a
        // dictionary pronunciation 3.9 s after the last sound was not padded and not heard,
        // while a 4 s gap earlier had been -- the output's sleep time varies, and a second
        // of delay is the cheaper mistake.
        private const int WakeSilenceMs = 1000;
        private static readonly TimeSpan QuietAfter = TimeSpan.FromMilliseconds(3000);
        private static DateTime _lastSound = DateTime.MinValue;
        private static bool _sounding;

        private static void SoundStopped()
        {
            if (_sounding) _lastSound = DateTime.UtcNow;
            _sounding = false;
        }

        /// <summary>
        /// Put `ms` of silence in front of a PCM wav, in place. False (file untouched) for
        /// anything that is not plain PCM -- silence there is not a run of zero bytes.
        /// </summary>
        private static bool PadLeadingSilence(string path, int ms)
        {
            byte[] b = File.ReadAllBytes(path);
            if (b.Length < 44 || b[0] != 'R' || b[1] != 'I' || b[2] != 'F' || b[3] != 'F') return false;
            int pos = 12, fmtAt = -1, dataAt = -1;
            while (pos + 8 <= b.Length)
            {
                string id = System.Text.Encoding.ASCII.GetString(b, pos, 4);
                int size = BitConverter.ToInt32(b, pos + 4);
                if (id == "fmt ") fmtAt = pos + 8;
                if (id == "data") { dataAt = pos; break; }
                pos += 8 + size + (size & 1);
            }
            if (fmtAt < 0 || dataAt < 0) return false;
            short format = BitConverter.ToInt16(b, fmtAt);
            int rate = BitConverter.ToInt32(b, fmtAt + 4);
            short align = BitConverter.ToInt16(b, fmtAt + 12);
            short bits = BitConverter.ToInt16(b, fmtAt + 14);
            if (format != 1 || rate <= 0 || align <= 0) return false;
            int pad = (int)((long)rate * ms / 1000) * align;
            byte fill = bits == 8 ? (byte)0x80 : (byte)0;   // 8-bit PCM is unsigned
            int payload = dataAt + 8;
            var outBytes = new byte[b.Length + pad];
            Buffer.BlockCopy(b, 0, outBytes, 0, payload);
            for (int i = 0; i < pad; i++) outBytes[payload + i] = fill;
            Buffer.BlockCopy(b, payload, outBytes, payload + pad, b.Length - payload);
            BitConverter.GetBytes(BitConverter.ToInt32(b, dataAt + 4) + pad).CopyTo(outBytes, dataAt + 4);
            BitConverter.GetBytes(outBytes.Length - 8).CopyTo(outBytes, 4);
            File.WriteAllBytes(path, outBytes);
            return true;
        }

        static TypoZen_TTS()
        {
            _winrtSynth = new Windows.Media.SpeechSynthesis.SpeechSynthesizer();
            _sapiSynth = new System.Speech.Synthesis.SpeechSynthesizer();
            _player = new System.Windows.Media.MediaPlayer();
            _player.MediaOpened += (s, e) => { _sounding = true; Note("opened, " + DurationText() + ", playing"); };
            _player.MediaEnded += (s, e) =>
            {
                if (_playerGen != _generation) { Note("ended after this play was replaced"); return; }
                SoundStopped(); Note("ended"); Finish();
            };
            _player.MediaFailed += (s, e) =>
            {
                if (_playerGen != _generation) return;
                SoundStopped();
                string why = e.ErrorException != null ? e.ErrorException.Message : "unknown";
                Note("player failed: " + why);
                Broke(why);
            };

            _sapiSynth.SetOutputToDefaultAudioDevice();
            // Not SpeakProgress: System.Speech throws inside its own dispatch of that event
            // ("Length cannot be less than zero") for a prompt that opens with a break, and
            // the exception took the whole app down. SpeakStarted is when audio begins.
            _sapiSynth.SpeakStarted += (s, e) =>
            {
                if (e.Prompt != _sapiPrompt || _sapiHeard) return;
                _sapiHeard = true;
                Note("play #" + _sapiGen + " audio started after " + _sapiClock.ElapsedMilliseconds
                    + " ms, then " + WakeSilenceMs + " ms of wake-up silence before the first word");
            };
            _sapiSynth.SpeakCompleted += (s, e) =>
            {
                // Completions of prompts already replaced or stopped are not this play's end.
                if (e.Prompt != _sapiPrompt) return;
                _sapiPrompt = null;
                SoundStopped();
                if (e.Cancelled) { Note("play #" + _sapiGen + " cancelled"); return; }
                Note("play #" + _sapiGen + (e.Error != null ? " failed: " + e.Error.Message : " ended")
                    + " after " + _sapiClock.ElapsedMilliseconds + " ms");
                if (e.Error != null) Broke(e.Error.Message); else Finish();
            };
        }

        private static void Note(string what)
        {
            try { var l = Log; if (l != null) l("tts " + what); } catch (Exception fault) { Fault.Report(fault); }
        }

        private static string DurationText()
        {
            try
            {
                return _player.NaturalDuration.HasTimeSpan
                    ? _player.NaturalDuration.TimeSpan.TotalMilliseconds.ToString("0") + " ms of audio"
                    : "length unknown";
            }
            catch (Exception fault) { Fault.Report(fault); return "length unknown"; }
        }

        private static Action<string> _broken;

        /// <summary>It could not be said. Taken as the end of the paragraph, the reading ran through the document in silence (2026-12-29).</summary>
        private static void Broke(string why)
        {
            var tell = _broken;
            if (tell == null) { Finish(); return; }
            try { tell(why); } catch (Exception fault) { Fault.Report(fault); }
        }

        private static void Finish()
        {
            try { _finished?.Invoke(); } catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// On exit: stop, and delete this process's read-aloud audio from the temp folder. A
        /// play's file was only ever removed by the next play, so the last passage read stayed
        /// in %TEMP% for good -- Privacy Mode included. Only this process's files: another
        /// TypoZen (the Store copy beside the portable one) may be playing its own.
        /// </summary>
        public static void DeleteAudioFiles()
        {
            try { Stop(); } catch (Exception fault) { Fault.Report(fault); }
            try
            {
                string mine = "typozen_tts_" + System.Diagnostics.Process.GetCurrentProcess().Id + "_*.*";
                foreach (string f in Directory.GetFiles(Path.GetTempPath(), mine))
                {
                    SafeFile.Delete(f);
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>This play's own audio file; earlier ones are deleted once nothing holds them.</summary>
        private static string NewAudioPath(int gen, string ext = ".wav")
        {
            string dir = Path.GetTempPath();
            try
            {
                foreach (string old in Directory.GetFiles(dir, "typozen_tts_*.*"))
                {
                    if (string.Equals(old, _currentWav, StringComparison.OrdinalIgnoreCase)) continue;
                    SafeFile.Delete(old);
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
            return Path.Combine(dir, "typozen_tts_" + System.Diagnostics.Process.GetCurrentProcess().Id + "_" + gen + ext);
        }

        public static List<VoiceInfo> GetVoices(bool? enableOnline = null)
        {
            bool allowCloud = (enableOnline ?? EnableOnlineVoices) && EdgeSpeechClient.Offered;
            var voices = new List<VoiceInfo>();
            
            // 1. WinRT (OneCore) Voices
            voices.AddRange(Windows.Media.SpeechSynthesis.SpeechSynthesizer.AllVoices
                .Select(v => new VoiceInfo { Id = "winrt:" + v.Id, Name = v.DisplayName, IsSapi = false, Kind = "",
                                             Culture = v.Language ?? "", Gender = v.Gender.ToString() }));
                
            // 2. SAPI5 (Desktop / IVONA / 3rd Party) Voices
            try 
            {
                var sapiInstalled = _sapiSynth.GetInstalledVoices()
                    .Where(v => v.Enabled)
                    .Select(v => new VoiceInfo
                    {
                        Id = "sapi:" + v.VoiceInfo.Name,
                        Name = v.VoiceInfo.Name,
                        IsSapi = true,
                        Kind = KindOf(v.VoiceInfo),
                        Culture = v.VoiceInfo.Culture != null ? v.VoiceInfo.Culture.Name : "",
                        Gender = v.VoiceInfo.Gender == System.Speech.Synthesis.VoiceGender.Female ? "Female"
                               : v.VoiceInfo.Gender == System.Speech.Synthesis.VoiceGender.Male ? "Male" : ""
                    });

                foreach (var sv in sapiInstalled)
                {
                    // Filter out legacy SAPI adapter cloud voices (which cause Defender/ArgumentException issues)
                    if (sv.Kind == "cloud" || sv.Name.EndsWith(" Online", StringComparison.OrdinalIgnoreCase))
                        continue;
                    voices.Add(sv);
                }
            } catch (Exception fault) { Fault.Report(fault); }

            // 3. Microsoft Natural Voices (Edge Speech, Strictly Opt-In)
            // Separate IDs (edge:...) ensure zero conflict with local SAPI voices (sapi:...).
            if (allowCloud)
            {
                voices.AddRange(EdgeSpeechClient.GetVoices());
            }

            return voices;
        }

        /// <summary>
        /// "local", "cloud" or "" -- see VoiceInfo.Kind. A voice that says nothing about
        /// itself is classic, which is the safe reading: it claims neither to be neural
        /// nor to need the network.
        /// </summary>
        private static string KindOf(System.Speech.Synthesis.VoiceInfo info)
        {
            try
            {
                string type;
                if (!info.AdditionalInfo.TryGetValue("NaturalVoiceType", out type) || type == null) return "";
                if (type.IndexOf("Cloud", StringComparison.OrdinalIgnoreCase) >= 0) return "cloud";
                if (type.IndexOf("Local", StringComparison.OrdinalIgnoreCase) >= 0) return "local";
            }
            catch (Exception fault) { Fault.Report(fault); }
            return "";
        }

        public static async Task PlayAsync(string text, string voiceId, double speed, Action finished = null, Action failed = null, Action<string> broken = null)
        {
            Stop();
            _broken = broken;
            _finished = finished;
            _failed = failed;
            _liveSapi = false;
            int gen = ++_generation;
            var sw = System.Diagnostics.Stopwatch.StartNew();
            Note("play #" + gen + ": " + (text ?? "").Length + " chars, voice " + (voiceId ?? "(default)"));

            try
            {
                // An online voice that is off (not offered, switched off, or Privacy Mode) --
                // a saved choice or a character's cast from before -- is spoken with the default
                // local voice. It used to finish silently, so reading just stopped.
                if (voiceId != null && voiceId.StartsWith("edge:") && !(EnableOnlineVoices && EdgeSpeechClient.Offered))
                {
                    Note("play #" + gen + " online voice is off; spoken with the default local voice");
                    voiceId = null;
                }
                if (voiceId != null && voiceId.StartsWith("edge:"))
                {

                    string shortName = voiceId.Substring("edge:".Length);
                    string mp3 = NewAudioPath(gen, ".mp3");
                    _edgeCts = new System.Threading.CancellationTokenSource();
                    var ct = _edgeCts.Token;

                    bool ok = await EdgeSpeechClient.SynthesizeToFileAsync(text, shortName, speed, mp3, Note, ct);

                    if (gen != _generation)
                    {
                        Note("play #" + gen + " superseded");
                        return;
                    }

                    if (!ok || !File.Exists(mp3))
                    {
                        Note("play #" + gen + " edge synthesis failed or returned no audio");
                        if (_failed != null) _failed();
                        else Finish();
                        return;
                    }

                    OpenAndPlay(gen, mp3);
                    return;
                }
                else if (voiceId != null && voiceId.StartsWith("sapi:"))
                {
                    string realName = voiceId.Substring("sapi:".Length);
                    // Straight to the audio device, on this (UI) thread's synthesizer:
                    // SpeakAsync returns at once and sound starts with the first audio the
                    // voice produces. Stop() has already cancelled whatever was speaking.
                    try { _sapiSynth.SelectVoice(realName); }
                    catch (ArgumentException)
                    {
                        // Voice was removed or disabled (e.g. an online duplicate filtered out).
                        // Fall back to the first available installed voice rather than failing
                        // every chunk and racing the cursor silently through the document.
                        Note("play #" + gen + " voice \"" + realName + "\" not available, falling back");
                        var fallback = _sapiSynth.GetInstalledVoices().FirstOrDefault(v => v.Enabled);
                        if (fallback != null) _sapiSynth.SelectVoice(fallback.VoiceInfo.Name);
                    }
                    // prosody rate is a multiplier of the voice's own pace, so x2 is twice
                    // as fast. SpeechSynthesizer.Rate (-10..10) is not that scale, and a
                    // prompt already speaking ignores a later change to it.
                    if (speed < 0.5) speed = 0.5;
                    if (speed > 2.0) speed = 2.0;
                    _sapiSynth.Rate = 0;
                    var culture = _sapiSynth.Voice != null ? _sapiSynth.Voice.Culture : null;
                    string lang = (culture != null && !string.IsNullOrEmpty(culture.Name)) ? culture.Name : "en-US";
                    bool wake = DateTime.UtcNow - _lastSound >= QuietAfter;
                    string rate = speed.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
                    string ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='"
                        + XmlText(lang) + "'>"
                        + (wake ? "<break time='" + WakeSilenceMs + "ms'/>" : "")
                        + "<prosody rate='" + rate + "'>" + XmlText(text) + "</prosody></speak>";
                    _liveText = text ?? "";
                    _liveVoice = voiceId;
                    _liveSpeed = speed;
                    _liveSapi = true;
                    _sapiGen = gen;
                    _sapiHeard = false;
                    _sapiClock = System.Diagnostics.Stopwatch.StartNew();
                    _sounding = true;
                    try
                    {
                        _sapiPrompt = _sapiSynth.SpeakSsmlAsync(ssml);
                    }
                    catch (Exception ex)
                    {
                        Note("play #" + gen + " ssml rate failed (" + ex.GetType().Name + "); using the engine rate");
                        _sapiSynth.Rate = SapiRate(speed);
                        var pb = new System.Speech.Synthesis.PromptBuilder(culture ?? System.Globalization.CultureInfo.CurrentCulture);
                        if (wake) pb.AppendBreak(TimeSpan.FromMilliseconds(WakeSilenceMs));
                        pb.AppendText(text ?? "");
                        _sapiPrompt = _sapiSynth.SpeakAsync(pb);
                    }
                    if (_held)
                    {
                        try { _sapiSynth.Pause(); } catch (Exception fault) { Fault.Report(fault); }
                        Note("play #" + gen + " held before it started");
                    }
                    else Note("play #" + gen + " speaking directly at x" + rate + ", voice ready after " + sw.ElapsedMilliseconds + " ms");
                    return;
                }
                else
                {
                    string wav = NewAudioPath(gen, ".wav");
                    string realId = voiceId?.StartsWith("winrt:") == true ? voiceId.Substring("winrt:".Length) : voiceId;
                    if (!string.IsNullOrEmpty(realId))
                    {
                        var voice = Windows.Media.SpeechSynthesis.SpeechSynthesizer.AllVoices.FirstOrDefault(v => v.Id == realId);
                        if (voice != null) _winrtSynth.Voice = voice;
                    }

                    _winrtSynth.Options.SpeakingRate = speed;

                    var stream = await _winrtSynth.SynthesizeTextToStreamAsync(text);

                    var reader = new Windows.Storage.Streams.DataReader(stream.GetInputStreamAt(0));
                    await reader.LoadAsync((uint)stream.Size);
                    byte[] buffer = new byte[(uint)stream.Size];
                    reader.ReadBytes(buffer);

                    if (gen == _generation) System.IO.File.WriteAllBytes(wav, buffer);

                    if (gen != _generation)
                    {
                        // A newer play (or Stop) took over while this one was synthesising.
                        Note("play #" + gen + " superseded");
                        return;
                    }
                    long bytes = File.Exists(wav) ? new FileInfo(wav).Length : 0;
                    Note("play #" + gen + " synthesised in " + sw.ElapsedMilliseconds + " ms, " + bytes + " bytes");
                    if (bytes <= 44)
                    {
                        // A wav header and no sound: nothing to play, so say so and end.
                        Note("play #" + gen + " produced no audio");
                        Finish();
                        return;
                    }
                    if (DateTime.UtcNow - _lastSound >= QuietAfter)
                    {
                        bool padded = false;
                        try { padded = PadLeadingSilence(wav, WakeSilenceMs); } catch (Exception fault) { Fault.Report(fault); }
                        Note("play #" + gen + (padded
                            ? ": " + WakeSilenceMs + " ms of silence first, for the output to wake"
                            : ": not plain PCM, played without the wake-up silence"));
                    }
                    OpenAndPlay(gen, wav);
                }
            }
            catch (Exception ex)
            {
                Note("play #" + gen + " failed: " + ex.GetType().Name + ": " + ex.Message);
                if (gen == _generation) Broke(ex.Message);
            }
        }

        /// <summary>Open this play's file and start it, unless Pause is already held.</summary>
        private static void OpenAndPlay(int gen, string path)
        {
            _currentWav = path;
            _playerGen = gen;
            _player.Open(new Uri(path));
            if (_held)
            {
                Note("play #" + gen + " held before it started");
                return;
            }
            _player.Play();
        }

        public static void Pause()
        {
            _held = true;
            if (_sapiPrompt != null) { try { _sapiSynth.Pause(); } catch (Exception fault) { Fault.Report(fault); } return; }
            try { _player.Pause(); } catch (Exception fault) { Fault.Report(fault); }
        }

        public static void Resume()
        {
            _held = false;
            if (_sapiPrompt != null) { try { _sapiSynth.Resume(); } catch (Exception fault) { Fault.Report(fault); } return; }
            try { _player.Play(); } catch (Exception fault) { Fault.Report(fault); }
        }

        /// <summary>
        /// Say the paragraph already in progress again, at <paramref name="speed"/>.
        /// A SAPI voice locks its pace when the prompt starts, so the minus and plus
        /// buttons otherwise do nothing until the next paragraph. No prompt means the
        /// next paragraph will pick the rate up itself.
        /// </summary>
        public static void RetargetSpeed(double speed)
        {
            if (!_liveSapi || _sapiPrompt == null || _liveText == null) return;
            if (Math.Abs(_liveSpeed - speed) < 0.001) return;
            string text = _liveText;
            string voice = _liveVoice;
            bool held = _held;
            _ = PlayAsync(text, voice, speed, _finished, _failed, _broken);
            if (held) Pause();
        }

        /// <summary>SAPI's -10..10 dial. Used only if the voice rejects prosody.</summary>
        private static int SapiRate(double speed)
        {
            int rate = (int)Math.Round((speed - 1.0) * 10.0);
            if (rate < -10) rate = -10;
            if (rate > 10) rate = 10;
            return rate;
        }

        /// <summary>Text inside SSML. Quotes are legal there; controls are not.</summary>
        private static string XmlText(string text)
        {
            if (string.IsNullOrEmpty(text)) return "";
            var sb = new System.Text.StringBuilder(text.Length);
            foreach (char c in text)
            {
                if (c == '<') sb.Append("&lt;");
                else if (c == '>') sb.Append("&gt;");
                else if (c == '&') sb.Append("&amp;");
                else if (char.IsControl(c) && c != '\t' && c != '\n' && c != '\r') continue;
                else sb.Append(c);
            }
            return sb.ToString();
        }

        /// <summary>Drop the sound without reporting that the paragraph ended.</summary>
        public static void Stop()
        {
            // Also retires a play still synthesising, so it cannot start after Stop.
            // Bumped before the player is closed, so a MediaEnded from this close does not
            // match _playerGen and is not reported as the paragraph ending.
            _held = false;
            _generation++;
            _finished = _failed = null;
            SoundStopped();
            try { _edgeCts?.Cancel(); _edgeCts?.Dispose(); _edgeCts = null; } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
            if (_sapiPrompt != null)
            {
                // Its SpeakCompleted arrives later as cancelled, and is not reported as an end.
                _sapiPrompt = null;
                try { _sapiSynth.Resume(); } catch (Exception fault) { Fault.Report(fault); }   // a paused synthesizer will not cancel
                try { _sapiSynth.SpeakAsyncCancelAll(); } catch (Exception fault) { Fault.Report(fault); }
            }
            _player.Stop();
            _player.Close();
        }
    }

    public static class AsyncExtensions
    {
        public static System.Runtime.CompilerServices.TaskAwaiter<T> GetAwaiter<T>(this Windows.Foundation.IAsyncOperation<T> operation)
        {
            var tcs = new TaskCompletionSource<T>();
            operation.Completed = (info, status) => {
                if (status == Windows.Foundation.AsyncStatus.Completed) tcs.SetResult(info.GetResults());
                else if (status == Windows.Foundation.AsyncStatus.Error) tcs.SetException(info.ErrorCode);
                else if (status == Windows.Foundation.AsyncStatus.Canceled) tcs.SetCanceled();
            };
            return tcs.Task.GetAwaiter();
        }
    }
}
