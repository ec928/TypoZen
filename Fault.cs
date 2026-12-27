using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;

namespace TypoZen
{
    /// <summary>
    /// What a catch does with an error it goes on from, so that none is hidden (docs/architecture.md,
    /// "Errors: one door"). one-path-selftest refuses a catch that does neither.
    /// </summary>
    internal static class Fault
    {
        /// <summary>Writes one to debug.log: Program.LogFault, set as the app starts.</summary>
        internal static Action<string, Exception> Log = null;

        private static readonly HashSet<string> _said = new HashSet<string>();

        /// <summary>It should not have failed. Written once for each kind of error at each place, with where that is.</summary>
        internal static void Report(Exception fault, [CallerMemberName] string where = "", [CallerLineNumber] int line = 0, [CallerFilePath] string file = "")
        {
            string at = Path.GetFileName(file) + ", " + where + ", line " + line;
            lock (_said) if (!_said.Add(at + ", " + fault.GetType().Name)) return;
            var log = Log;
            if (log != null) log(at, fault);
        }

        /// <summary>It fails in ordinary use, and <paramref name="why"/> says when. Nothing is written.</summary>
        internal static void Expected(string why, Exception fine) { }
    }
}
