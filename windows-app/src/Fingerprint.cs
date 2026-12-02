using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace NaimatTraders
{
    /// <summary>
    /// A short hash of everything the screens are built from, so the launcher
    /// rebuilds them only when something changed (a pull, an edit, npm install).
    /// Names, sizes and modification times are enough: git and editors move the
    /// time of every file they change.
    /// </summary>
    internal static class Fingerprint
    {
        /// <summary>Build output and tool caches at the top of client\; their changes are the build's, not the code's.</summary>
        private static readonly HashSet<string> SkippedAtTop = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "dist", "dist-next", "dist-old", "coverage", ".vite",
        };

        public static string OfClient(string clientDir)
        {
            var entries = new List<string>();
            Collect(clientDir, clientDir, true, entries);
            // npm install changes what gets bundled without touching any file of the app itself.
            AddFile(clientDir, Path.Combine(clientDir, "node_modules", ".package-lock.json"), entries);
            entries.Sort(StringComparer.Ordinal);

            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(string.Join("\n", entries)));
                var hex = new StringBuilder(24);
                for (int i = 0; i < 12; i++) hex.Append(hash[i].ToString("x2"));
                return hex.ToString();
            }
        }

        private static void Collect(string root, string directory, bool atTop, List<string> entries)
        {
            foreach (string file in Directory.GetFiles(directory)) AddFile(root, file, entries);
            foreach (string child in Directory.GetDirectories(directory))
            {
                string name = Path.GetFileName(child);
                if (string.Equals(name, "node_modules", StringComparison.OrdinalIgnoreCase)) continue;
                if (atTop && SkippedAtTop.Contains(name)) continue;
                Collect(root, child, false, entries);
            }
        }

        private static void AddFile(string root, string file, List<string> entries)
        {
            var info = new FileInfo(file);
            if (!info.Exists) return;
            string relative = info.FullName.Substring(Path.GetFullPath(root).TrimEnd('\\').Length + 1).Replace('\\', '/');
            entries.Add(relative + "|" + info.Length + "|" + info.LastWriteTimeUtc.Ticks);
        }
    }
}
