using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace TypoZen
{
    /// <summary>
    /// The narration sidecar: starting it, stopping it, and knowing whether it is there.
    ///
    /// The page talks to the sidecar directly over the loopback, because the page already
    /// owns the reading queue and the highlight; relaying the text through here would only
    /// copy it out of one process and back into another. So this class does the two things
    /// the page cannot: own the process, and hand the rendered audio to the WebView through
    /// a virtual host.
    ///
    /// It is started on demand rather than at launch. The weights take seconds to load and
    /// hold a few gigabytes of VRAM, which is not something to spend on a reader who opened
    /// TypoZen to look at a document.
    /// </summary>
    internal static class QwenNarrator
    {
        /// <summary>The process itself: started, waited for, stopped (NarratorEngine, shared with Breeze).</summary>
        public static readonly NarratorEngine Engine = new NarratorEngine
        {
            Name = "Qwen",
            Port = 8765,
            Folder = "QwenTTS",
            HostName = "localnarration",
            UsualStartSeconds = 25,
            SavedVoices = SavedVoices,
            CurrentVoice = CurrentVoice,
            SetVoice = SetVoice,
            VoiceDescription = VoiceDescription,
            PageSettingsJson = PageSettingsJson,
            // Cold, a start has taken about a minute: the weights are several gigabytes and the
            // first CUDA context in a fresh process is not quick. Warm, it is seconds.
            StartingMessage = waited => "Starting the narrator: loading the voice model onto the graphics card, " + waited + "s" +
                (waited < 30 ? " (usually about 25s)." : ". The first start after a reboot is the slow one.")
        };

        public static string RootDir(string cacheDir)
        {
            return Engine.RootDir(cacheDir);
        }

        // ---- Narrator Manager and each book's cast ---------------------------------------
        //
        // narrator.json in the extension folder holds the narrator's voice, the instruction it
        // reads by and the emotion-cue setting; presets.json the reader's own saved instructions;
        // cast\<hash of the book's path>.json a book's character -> voice choices and the names
        // they were shown under. Settings and cast are sent to the page, which puts them on every
        // request it makes, before each narration and whenever they change.
        //
        // The instruction is the whole of what the narrator is told for a paragraph, shown and
        // edited as it stands. Nothing is added to it except an emotion cue, and that only when
        // the reader ticks the box -- hidden standing wording was what made the cues look like an
        // improvement until an A/B test showed the opposite (2026-09-26).

        /// <summary>What the narrator read by before instructions were editable; kept word for word
        /// so a reader's older settings migrate to exactly what they had, and its audio is still
        /// found in the cache. Not offered as a preset any more (below).</summary>
        private const string LegacyBase = "Narrate as an accomplished audiobook reader of literary fiction: measured and unhurried, phrasing that follows the sense of the sentence, understated rather than performed.";
        private const string LegacyDialogue = " Give the spoken lines a light, distinct colour without acting them out.";
        private const string StylePrefix = "Narrate as an audiobook reader of literary fiction. ";
        /// <summary>
        /// How a punctuation cue is worded when it is added; {cue} is emphatic or breaking off.
        /// A speech tag's own words are added by the page, not passed through this sentence.
        /// Plain, since 2026-10-09 (Ed): the previous default -- LegacyCue -- told the narrator to hold
        /// back ("with restraint", "measured") on exactly the lines meant to be emphatic or breaking
        /// off. It had won one Qwen take on a speech tag in 2026-09-26, before speech tags stopped going
        /// through this sentence. The wording is no longer in Narrator Manager.
        /// </summary>
        public const string DefaultCue = "Voice the lines in quotation marks as {cue}.";
        /// <summary>The default until 2026-10-09; a setting saved with it now reads as DefaultCue.</summary>
        private const string LegacyCue = "Voice the lines in quotation marks as {cue}, clearly but with restraint, and keep the narration around them measured.";

        /// <summary>
        /// The starting points offered in Narrator Manager, in order. Not editable in place; save a
        /// copy as your own. None of them tells the narrator to hold back on dialogue: "understated
        /// rather than performed" and "without acting them out" fought the emotion cues -- with
        /// them, "she snapped" was read flatter than with no instruction at all (2026-09-26).
        /// </summary>
        public static readonly KeyValuePair<string, string>[] BuiltInPresets =
        {
            new KeyValuePair<string, string>("None (the model unguided)", ""),
            new KeyValuePair<string, string>("Standard", "Narrate as an accomplished audiobook reader of literary fiction: measured and unhurried, phrasing that follows the sense of the sentence."),
            new KeyValuePair<string, string>("Warm", StylePrefix + "Warm and close, as if reading to one listener, unhurried, with a gentle smile in the voice where the text allows."),
            new KeyValuePair<string, string>("Brisk", StylePrefix + "Brisk and clear, keeping the story moving, crisp at the ends of sentences, never rushed."),
            new KeyValuePair<string, string>("Dramatic", StylePrefix + "Vivid and engaged, giving tension and emotion their full weight, with bold contrasts between quiet and intense moments.")
        };

        public sealed class Settings
        {
            public string Voice = "";
            /// <summary>The Breeze narrator's own voice choice (BreezeNarrator); everything else is shared.</summary>
            public string BreezeVoice = "";
            /// <summary>Breeze's Emotion strength: how hard an instruction steers it (1-10; Breeze recommends 4).</summary>
            public double BreezeStrength = 4;
            /// <summary>Read Aloud > Narration Monitor is open; reopened at launch.</summary>
            public bool Monitor;
            /// <summary>Play sample's own line and instruction (right-click a Sample button); empty is the default.</summary>
            public string SampleText = "";
            public string SampleInstruction = "";
            // No instruction and emotion cues on, for a reader who has set nothing: by ear on
            // 2026-09-26 the cues came through best with nothing else said, and a standing
            // instruction only competed with them. A reader's saved choice always wins.
            public string Instruction = "";
            public string Cue = DefaultCue;
            public bool Direct = true;
            public bool AutoSmartCast = false;
        }

        public sealed class Cast
        {
            public Dictionary<string, string> Voices = new Dictionary<string, string>();
            public Dictionary<string, string> Names = new Dictionary<string, string>();
            // Optional standing instruction per character, sent with that character's lines
            // the same way Settings.Instruction is sent with the narration. Empty means the
            // line keeps the stock in-character wording.
            public Dictionary<string, string> Instructions = new Dictionary<string, string>();
            // Breeze's strength for each character's lines (1-10). A character without one is at
            // CastStrengthDefault, not the narrator's Emotion strength (Ed, 2026-10-09).
            public Dictionary<string, double> Strengths = new Dictionary<string, double>();
            // AI Script Director quote attribution map: "para:normQuote" or "normQuote" -> speakerKey
            public Dictionary<string, string> QuoteScript = new Dictionary<string, string>();
            // AI Script Director delivery cue map: "para:normQuote" or "normQuote" -> cue
            public Dictionary<string, string> QuoteCues = new Dictionary<string, string>();
            // Book-wide character alias map: "alias / title / full name" -> canonical speakerKey
            public Dictionary<string, string> Aliases = new Dictionary<string, string>();
        }

        private static string SettingsPath(string cacheDir) { return Path.Combine(RootDir(cacheDir), "narrator.json"); }

        /// <summary>
        /// True when <paramref name="known"/> is another copy of the book at
        /// <paramref name="wanted"/>: both ePub or PDF, the same file name, and -- when both
        /// files are still there -- the same size. Used only to FIND what a moved or copied
        /// book had; nothing is ever written under the other path. Documents are excluded:
        /// two notes.md or CLAUDE.md files in different folders are different documents, and
        /// matching them by name overwrote one's bookmarks with the other's (0.18.14).
        /// </summary>
        internal static bool SameBookElsewhere(string known, string wanted)
        {
            if (string.IsNullOrEmpty(known) || string.IsNullOrEmpty(wanted)) return false;
            try
            {
                if (string.Equals(known, wanted, StringComparison.OrdinalIgnoreCase)) return false;
                string ext = Path.GetExtension(wanted).ToLowerInvariant();
                if (ext != ".epub" && ext != ".pdf") return false;
                if (!string.Equals(Path.GetFileName(known), Path.GetFileName(wanted), StringComparison.OrdinalIgnoreCase)) return false;
                if (File.Exists(known) && File.Exists(wanted) && new FileInfo(known).Length != new FileInfo(wanted).Length) return false;
                return true;
            }
            catch (Exception fault) { Fault.Report(fault); return false; }
        }

        /// <summary>Where this book's cast is saved. Always its own file.</summary>
        private static string CastPath(string cacheDir, string book)
        {
            using (var sha = SHA1.Create())
            {
                byte[] h = sha.ComputeHash(Encoding.UTF8.GetBytes((book ?? "").ToLowerInvariant()));
                return Path.Combine(RootDir(cacheDir), "cast", BitConverter.ToString(h).Replace("-", "").Substring(0, 16) + ".json");
            }
        }

        /// <summary>
        /// Where to read this book's cast from: its own file, or, when it has none yet, the
        /// cast of another copy of the same book (<see cref="SameBookElsewhere"/>). The next
        /// save goes to the book's own file, so the other copy's cast is never touched.
        /// </summary>
        private static string CastReadPath(string cacheDir, string book)
        {
            string direct = CastPath(cacheDir, book);
            try
            {
                lock (SessionCasts)
                    if (SessionCasts.ContainsKey(direct)) return direct;
                if (File.Exists(direct)) return direct;
                string castDir = Path.GetDirectoryName(direct);
                if (Directory.Exists(castDir))
                {
                    foreach (string f in Directory.GetFiles(castDir, "*.json"))
                    {
                        var d = ReadJson(f);
                        object bObj;
                        string savedBook = d.TryGetValue("book", out bObj) ? (bObj as string ?? "") : "";
                        if (SameBookElsewhere(savedBook, book)) return f;
                    }
                }
            }
            catch (Exception fault) { Fault.Report(fault); }
            return direct;
        }

        internal static Dictionary<string, object> ReadJson(string path)
        {
            try
            {
                string text = TypoZenWindow.ReadIfThere(path);
                if (text != null) return Json.Read(text) ?? new Dictionary<string, object>();
            }
            catch (Exception fault) { Fault.Report(fault); }
            return new Dictionary<string, object>();
        }

        public static string FormatJson(string json)
        {
            if (string.IsNullOrEmpty(json)) return json;
            var sb = new StringBuilder();
            bool inQuote = false;
            bool escape = false;
            int indent = 0;
            for (int i = 0; i < json.Length; i++)
            {
                char ch = json[i];
                if (escape)
                {
                    sb.Append(ch);
                    escape = false;
                    continue;
                }
                if (ch == '\\')
                {
                    sb.Append(ch);
                    if (inQuote) escape = true;
                    continue;
                }
                if (ch == '"')
                {
                    inQuote = !inQuote;
                    sb.Append(ch);
                    continue;
                }
                if (inQuote)
                {
                    sb.Append(ch);
                    continue;
                }
                if (ch == '{' || ch == '[')
                {
                    if (i + 1 < json.Length && ((ch == '{' && json[i + 1] == '}') || (ch == '[' && json[i + 1] == ']')))
                    {
                        sb.Append(ch);
                        sb.Append(json[++i]);
                        continue;
                    }
                    sb.Append(ch);
                    sb.AppendLine();
                    indent++;
                    sb.Append(new string(' ', indent * 2));
                }
                else if (ch == '}' || ch == ']')
                {
                    sb.AppendLine();
                    indent = Math.Max(0, indent - 1);
                    sb.Append(new string(' ', indent * 2));
                    sb.Append(ch);
                }
                else if (ch == ',')
                {
                    sb.Append(ch);
                    sb.AppendLine();
                    sb.Append(new string(' ', indent * 2));
                }
                else if (ch == ':')
                {
                    sb.Append(": ");
                }
                else if (ch == ' ' || ch == '\r' || ch == '\n' || ch == '\t')
                {
                    // Skip whitespace outside strings
                }
                else
                {
                    sb.Append(ch);
                }
            }
            return sb.ToString();
        }

        /// <summary>A cast character's strength when none was set.</summary>
        public const double CastStrengthDefault = 4;

        private static Dictionary<string, double> NumberMap(Dictionary<string, object> d, string key)
        {
            var map = new Dictionary<string, double>();
            object o;
            var inner = d.TryGetValue(key, out o) ? o as Dictionary<string, object> : null;
            if (inner != null)
                foreach (var kv in inner)
                    try { map[kv.Key] = Math.Max(1, Math.Min(10, Convert.ToDouble(kv.Value))); } catch (Exception fault) { Fault.Report(fault); }
            return map;
        }

        private static Dictionary<string, string> StringMap(Dictionary<string, object> d, string key)
        {
            var map = new Dictionary<string, string>();
            object o;
            var inner = d.TryGetValue(key, out o) ? o as Dictionary<string, object> : null;
            if (inner != null) foreach (var kv in inner) if (kv.Value is string) map[kv.Key] = (string)kv.Value;
            return map;
        }

        public static Settings LoadSettings(string cacheDir)
        {
            var d = ReadJson(SettingsPath(cacheDir));
            object v, s, c, i, q;
            var r = new Settings { Voice = d.TryGetValue("voice", out v) ? (v as string ?? "") : "" };
            if (d.TryGetValue("direct", out c) && c is bool) r.Direct = (bool)c;
            object asc;
            if (d.TryGetValue("autoSmartCast", out asc) && asc is bool) r.AutoSmartCast = (bool)asc;
            object bv;
            if (d.TryGetValue("breezeVoice", out bv) && bv is string) r.BreezeVoice = (string)bv;
            object st, si;
            if (d.TryGetValue("sampleText", out st) && st is string) r.SampleText = (string)st;
            if (d.TryGetValue("sampleInstruction", out si) && si is string) r.SampleInstruction = (string)si;
            object mon;
            if (d.TryGetValue("monitor", out mon) && mon is bool) r.Monitor = (bool)mon;
            object bs;
            if (d.TryGetValue("breezeStrength", out bs) && bs != null) { try { r.BreezeStrength = Math.Max(1, Math.Min(10, Convert.ToDouble(bs))); } catch (Exception fault) { Fault.Report(fault); } }
            if (d.TryGetValue("instruction", out i) && i is string) r.Instruction = (string)i;
            else if (d.TryGetValue("style", out s))
            {
                // Saved before instructions were editable: the same words the narrator built from
                // the style, now in the open. Cues were always on then, so they stay on.
                string style = ((s as string) ?? "").Trim();
                r.Instruction = (style.Length > 0 ? StylePrefix + style : LegacyBase) + LegacyDialogue;
            }
            if (d.TryGetValue("cue", out q) && q is string && ((string)q).Trim().Length > 0) r.Cue = (string)q;
            if (r.Cue.Trim() == LegacyCue) r.Cue = DefaultCue;
            return r;
        }

        public static void SaveSettings(string cacheDir, Settings s)
        {
            var d = new Dictionary<string, object>
            {
                { "voice", s.Voice ?? "" }, { "breezeVoice", s.BreezeVoice ?? "" }, { "breezeStrength", s.BreezeStrength }, { "monitor", s.Monitor }, { "sampleText", s.SampleText ?? "" }, { "sampleInstruction", s.SampleInstruction ?? "" }, { "instruction", s.Instruction ?? "" }, { "cue", s.Cue ?? "" }, { "direct", s.Direct }, { "autoSmartCast", s.AutoSmartCast }
            };
            TypoZenWindow.WriteKept(SettingsPath(cacheDir), FormatJson(Json.Text(d)), Encoding.UTF8);
        }

        private static string PresetsPath(string cacheDir) { return Path.Combine(RootDir(cacheDir), "presets.json"); }

        /// <summary>The reader's own saved instructions, name -> instruction, in the order saved.</summary>
        public static List<KeyValuePair<string, string>> LoadPresets(string cacheDir)
        {
            var list = new List<KeyValuePair<string, string>>();
            foreach (var kv in StringMap(ReadJson(PresetsPath(cacheDir)), "presets")) list.Add(kv);
            return list;
        }

        public static void SavePresets(string cacheDir, List<KeyValuePair<string, string>> presets)
        {
            var map = new Dictionary<string, object>();
            foreach (var kv in presets) map[kv.Key] = kv.Value;
            TypoZenWindow.WriteKept(PresetsPath(cacheDir), FormatJson(Json.Text(new Dictionary<string, object> { { "presets", map } })), Encoding.UTF8);
        }

        /// <summary>
        /// Set with Privacy Mode. A cast file names the book it belongs to, so while this is on a
        /// saved cast is held in SessionCasts instead: it still applies to the reading, and is
        /// gone when TypoZen closes. Kept past Privacy Mode being turned off, for the same reason
        /// as the private audio -- the reader may still be listening in it.
        /// </summary>
        public static bool PrivateMode
        {
            get { return NarratorEngine.PrivateMode; }
            set { NarratorEngine.PrivateMode = value; }
        }

        private static readonly Dictionary<string, Cast> SessionCasts =
            new Dictionary<string, Cast>(StringComparer.OrdinalIgnoreCase);

        /// <summary>Clear Stored Data: casts held for this session go with the saved ones.</summary>
        public static void ForgetSessionCasts()
        {
            lock (SessionCasts) SessionCasts.Clear();
        }

        private static Cast Copy(Cast c)
        {
            return new Cast
            {
                Voices = new Dictionary<string, string>(c.Voices),
                Names = new Dictionary<string, string>(c.Names),
                Instructions = new Dictionary<string, string>(c.Instructions),
                Strengths = new Dictionary<string, double>(c.Strengths),
                QuoteScript = new Dictionary<string, string>(c.QuoteScript),
                QuoteCues = new Dictionary<string, string>(c.QuoteCues),
                Aliases = new Dictionary<string, string>(c.Aliases)
            };
        }

        public static Cast LoadCast(string cacheDir, string book)
        {
            if (string.IsNullOrEmpty(book)) return new Cast();
            Cast held;
            lock (SessionCasts)
                if (SessionCasts.TryGetValue(CastPath(cacheDir, book), out held)) return Copy(held);
            var d = ReadJson(CastReadPath(cacheDir, book));
            return new Cast
            {
                Voices = StringMap(d, "cast"),
                Names = StringMap(d, "names"),
                Instructions = StringMap(d, "say"),
                Strengths = NumberMap(d, "strength"),
                QuoteScript = StringMap(d, "script"),
                QuoteCues = StringMap(d, "cues"),
                Aliases = StringMap(d, "aliases")
            };
        }

        public static void SaveCast(string cacheDir, string book, Cast c)
        {
            if (string.IsNullOrEmpty(book)) return;
            string path = CastPath(cacheDir, book);
            if (PrivateMode)
            {
                lock (SessionCasts) SessionCasts[path] = Copy(c);
                return;
            }
            // Saved for good now, so the session's copy no longer stands in front of the file.
            lock (SessionCasts) SessionCasts.Remove(path);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            var d = new Dictionary<string, object>
            {
                { "book", book },
                { "cast", c.Voices },
                { "names", c.Names },
                { "say", c.Instructions },
                { "strength", c.Strengths },
                { "script", c.QuoteScript },
                { "cues", c.QuoteCues },
                { "aliases", c.Aliases }
            };
            TypoZenWindow.WriteKept(path, FormatJson(Json.Text(d)), Encoding.UTF8);
        }

        /// <summary>The built-in voice's id and name, as the narrator lists it.</summary>
        /// <summary>
        /// What Extensions > Remove deletes from the extension folder: the Python environment and
        /// the Python it was made from, the models, the rendered audio and the download cache.
        /// Everything else -- voices, casts, narrator.json, the reference recording -- is the
        /// reader's and stays.
        /// </summary>
        public static readonly string[] RemovableParts = { "venv", "python", "models", "narration", "xet" };

        public const string DefaultVoiceId = "northern-english";
        public const string DefaultVoiceName = "Northern English (original)";

        /// <summary>
        /// The model's own English speakers (sidecar.py MODEL_SPEAKERS): id, name, description.
        /// The voices the model was trained to take instructions with.
        /// </summary>
        public static readonly string[][] ModelSpeakers =
        {
            // The model's own words for them. Ryan's accent is not stated, so nothing here names a
            // country for Look up's voice match (PickWordVoice) to guess from.
            new[] { "qwen-ryan", "Ryan (built into the model)", "Dynamic male voice with strong rhythmic drive." },
            new[] { "qwen-aiden", "Aiden (built into the model)", "Sunny American male voice with a clear midrange." }
        };

        /// <summary>
        /// Every voice the narrator can read in, (id, name), the built-in ones first -- read from
        /// the voices folder on disk, so a menu can list them without starting the narrator.
        /// </summary>
        public static List<KeyValuePair<string, string>> SavedVoices(string cacheDir)
        {
            var list = new List<KeyValuePair<string, string>> { new KeyValuePair<string, string>(DefaultVoiceId, DefaultVoiceName) };
            foreach (var m in ModelSpeakers) list.Add(new KeyValuePair<string, string>(m[0], m[1]));
            try
            {
                string dir = Path.Combine(RootDir(cacheDir), "voices");
                if (!Directory.Exists(dir)) return list;
                var kept = new List<KeyValuePair<string, string>>();
                foreach (string d in Directory.GetDirectories(dir))
                {
                    string id = Path.GetFileName(d);
                    if (id.StartsWith("_") || !File.Exists(Path.Combine(d, "print.npy"))) continue;
                    object n;
                    var meta = ReadJson(Path.Combine(d, "meta.json"));
                    kept.Add(new KeyValuePair<string, string>(id, meta.TryGetValue("name", out n) && n is string ? (string)n : id));
                }
                kept.Sort((a, b) => string.Compare(a.Value, b.Value, StringComparison.OrdinalIgnoreCase));
                list.AddRange(kept);
            }
            catch (Exception fault) { Fault.Report(fault); }
            return list;
        }

        /// <summary>The narrator's current voice id: the saved choice, or the built-in voice.</summary>
        public static string CurrentVoice(string cacheDir)
        {
            string v = LoadSettings(cacheDir).Voice;
            return string.IsNullOrEmpty(v) ? DefaultVoiceId : v;
        }

        public static void SetVoice(string cacheDir, string voiceId)
        {
            var s = LoadSettings(cacheDir);
            s.Voice = voiceId ?? "";
            SaveSettings(cacheDir, s);
        }

        /// <summary>The built-in voice as sidecar.py describes it (BUILTIN_VOICES).</summary>
        public const string DefaultVoiceDescription =
            "A British woman with a soft northern English accent, gentle and grounded, with a low steady delivery.";

        /// <summary>
        /// A voice's description -- what it was designed from -- and name, for matching it to
        /// a quick voice (Look up's speaker says a word in one of those, not in the narrator).
        /// </summary>
        public static string VoiceDescription(string cacheDir, string id)
        {
            if (string.IsNullOrEmpty(id) || id == DefaultVoiceId) return DefaultVoiceDescription;
            foreach (var m in ModelSpeakers) if (m[0] == id) return m[2] + " " + m[1];
            try
            {
                var meta = ReadJson(Path.Combine(RootDir(cacheDir), "voices", id, "meta.json"));
                object d, n;
                string desc = meta.TryGetValue("description", out d) && d is string ? (string)d : "";
                string name = meta.TryGetValue("name", out n) && n is string ? (string)n : "";
                return (desc + " " + name).Trim();
            }
            catch (Exception fault) { Fault.Report(fault); return ""; }
        }

        /// <summary>What the page is sent: the narrator's voice and style, the reading speed, and this book's cast.</summary>
        public static string PageSettingsJson(string cacheDir, string book, double speed, bool privateMode)
        {
            var s = LoadSettings(cacheDir);
            var cast = LoadCast(cacheDir, book);
            var d = new Dictionary<string, object>
            {
                { "voice", s.Voice }, { "voiceName", Engine.VoiceName(cacheDir) }, { "instruction", s.Instruction }, { "cue", s.Cue },
                { "direct", s.Direct }, { "autoSmartCast", s.AutoSmartCast }, { "speed", speed },
                { "cast", cast.Voices },
                { "castSay", cast.Instructions },
                { "castStrength", cast.Strengths },
                { "castScript", cast.QuoteScript },
                { "castCues", cast.QuoteCues },
                { "castAliases", cast.Aliases },
                // Render into this session's private folder, not the lasting cache.
                { "private", privateMode },
                // Where the page fetches this narrator's audio from (BreezeNarrator has its own).
                { "audioHost", Engine.HostName }, { "audioHostPrivate", Engine.PrivateHostName },
                { "engine", "qwen" }
            };
            return Json.Text(d);
        }
    }
}
