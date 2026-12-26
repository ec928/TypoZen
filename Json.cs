using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Web.Script.Serialization;

namespace TypoZen
{
    /// <summary>Text into JSON and back, for everything written or read by hand.</summary>
    internal static class Json
    {
        /// <summary>An object, or null when the text is not one.</summary>
        public static Dictionary<string, object> Read(string text) { return Read<Dictionary<string, object>>(text); }

        public static T Read<T>(string text) where T : class
        {
            try { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Deserialize<T>(text ?? ""); }
            catch (Exception fine) { Fault.Expected("the text need not be JSON", fine); return null; }
        }

        public static string Text(object o) { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(o); }

        /// <summary>One value of an object: null, or 0, when it is not there.</summary>
        public static string String(Dictionary<string, object> d, string key)
        {
            object v;
            return d != null && d.TryGetValue(key, out v) && v != null ? Convert.ToString(v, CultureInfo.InvariantCulture) : null;
        }

        public static double Number(Dictionary<string, object> d, string key)
        {
            double n;
            return double.TryParse(String(d, key), NumberStyles.Any, CultureInfo.InvariantCulture, out n) ? n : 0;
        }

        /// <summary>In quotes; null is "".</summary>
        public static string Quote(string s) { return "\"" + Escape(s) + "\""; }

        public static string Escape(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var sb = new StringBuilder(s.Length + 16);
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        // The two line separators end a line in JavaScript, though not in JSON.
                        if (c < 0x20 || c == '\u2028' || c == '\u2029')
                            sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else
                            sb.Append(c);
                        break;
                }
            }
            return sb.ToString();
        }

        public static string Unescape(string s)
        {
            if (string.IsNullOrEmpty(s) || s.IndexOf('\\') < 0) return s;
            var sb = new StringBuilder(s.Length);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c != '\\' || i + 1 >= s.Length) { sb.Append(c); continue; }
                char n = s[++i];
                int cp;
                if (n == 'u' && i + 4 < s.Length && int.TryParse(s.Substring(i + 1, 4), NumberStyles.HexNumber,
                    CultureInfo.InvariantCulture, out cp))
                {
                    sb.Append((char)cp);
                    i += 4;
                    continue;
                }
                int at = "nrtbf".IndexOf(n);
                sb.Append(at < 0 ? n : "\n\r\t\b\f"[at]);
            }
            return sb.ToString();
        }
    }
}
