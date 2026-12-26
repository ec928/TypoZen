using System;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;

namespace TypoZen
{
    /// <summary>
    /// A settings object to flat JSON and back. The object's public fields are the only list of
    /// what is saved: "public bool Autosave;" is read and written as "autosave". A setting used
    /// to be named by hand in up to six places, and one missed in any of them was lost quietly.
    /// Text, true/false, whole numbers, decimals and lists of text; other fields are ignored.
    /// </summary>
    internal static class SettingsFile
    {
        private const string Quoted = "\"((?:\\\\.|[^\"\\\\])*)\"";
        private static readonly Regex Pair = new Regex(
            Quoted + "\\s*:\\s*(\"(?:\\\\.|[^\"\\\\])*\"|\\[(?:[^\\]\"]|\"(?:\\\\.|[^\"\\\\])*\")*\\]|[^\\s,}\\]\\[{]+)", RegexOptions.Singleline);
        private static readonly Regex Item = new Regex(Quoted, RegexOptions.Singleline);
        private const int MaxListItems = 8;

        /// <summary>Each name in flat JSON with its value as written.</summary>
        internal static Dictionary<string, string> Values(string json)
        {
            var d = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (Match m in Pair.Matches(json ?? ""))
            {
                string name = Json.Unescape(m.Groups[1].Value);
                if (!d.ContainsKey(name)) d[name] = m.Groups[2].Value;
            }
            return d;
        }

        internal static string Text(string json, string name)
        {
            string raw;
            return Values(json).TryGetValue(name, out raw) ? Bare(raw) : null;
        }

        /// <summary>What `values` has for the object's fields; the rest keep what they hold.</summary>
        /// <param name="only">Just these names, for values that did not come from our own file.</param>
        internal static void Read(object into, Dictionary<string, string> values, string suffix = "", ICollection<string> only = null)
        {
            foreach (var f in Fields(into))
            {
                string name = Name(f), raw;
                if (only != null && !only.Contains(name) || !values.TryGetValue(name + suffix, out raw)) continue;
                int i; double n;
                if (f.FieldType == typeof(string)) f.SetValue(into, Bare(raw));
                else if (f.FieldType == typeof(bool)) { if (raw == "true" || raw == "false") f.SetValue(into, raw == "true"); }
                else if (f.FieldType == typeof(int)) { if (int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out i)) f.SetValue(into, i); }
                else if (f.FieldType == typeof(double))
                {
                    if (double.TryParse(Bare(raw), NumberStyles.Float, CultureInfo.InvariantCulture, out n)
                        && !double.IsNaN(n) && !double.IsInfinity(n)) f.SetValue(into, n);
                }
                else if (f.FieldType == typeof(List<string>) && raw[0] == '[')
                {
                    var list = new List<string>();
                    foreach (Match m in Item.Matches(raw))
                    {
                        string s = Json.Unescape(m.Groups[1].Value).Trim();
                        if (s.Length > 0 && list.Count < MaxListItems && !list.Contains(s)) list.Add(s);
                    }
                    f.SetValue(into, list);
                }
            }
        }

        /// <summary>The object's fields as "name":value, comma separated, onto the end of `sb`.</summary>
        internal static void Write(StringBuilder sb, object from, string suffix = "")
        {
            foreach (var f in Fields(from))
            {
                object v = f.GetValue(from);
                string s;
                if (f.FieldType == typeof(string)) s = Json.Quote((string)v);
                else if (f.FieldType == typeof(bool)) s = (bool)v ? "true" : "false";
                else if (f.FieldType == typeof(int) || f.FieldType == typeof(double)) s = Convert.ToString(v, CultureInfo.InvariantCulture);
                else if (f.FieldType == typeof(List<string>))
                    s = "[" + string.Join(",", ((List<string>)v ?? new List<string>()).ConvertAll(Json.Quote).ToArray()) + "]";
                else continue;
                if (sb.Length > 0) sb.Append(',');
                sb.Append(Json.Quote(Name(f) + suffix)).Append(':').Append(s);
            }
        }

        private static FieldInfo[] Fields(object o) { return o.GetType().GetFields(BindingFlags.Public | BindingFlags.Instance); }
        private static string Name(FieldInfo f) { return char.ToLowerInvariant(f.Name[0]) + f.Name.Substring(1); }
        internal static string Bare(string raw)
        {
            return raw.Length > 1 && raw[0] == '"' ? Json.Unescape(raw.Substring(1, raw.Length - 2)) : raw;
        }
    }
}
