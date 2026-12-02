using System;
using System.Collections.Generic;
using System.IO;

namespace NaimatTraders
{
    /// <summary>
    /// Reads a .env file the way dotenv and Vite do, for the few values the
    /// launcher needs before anything else runs (the web app's port).
    /// </summary>
    internal static class EnvFile
    {
        public static Dictionary<string, string> Parse(string text)
        {
            var values = new Dictionary<string, string>(StringComparer.Ordinal);
            if (string.IsNullOrEmpty(text)) return values;

            foreach (string rawLine in text.Split('\n'))
            {
                string line = rawLine.Trim();
                if (line.Length == 0 || line[0] == '#') continue;
                if (line.StartsWith("export ", StringComparison.Ordinal)) line = line.Substring(7).TrimStart();

                int equals = line.IndexOf('=');
                if (equals <= 0) continue;

                string key = line.Substring(0, equals).Trim();
                string value = line.Substring(equals + 1).Trim();

                if (value.Length >= 2 && (value[0] == '"' || value[0] == '\'') && value.IndexOf(value[0], 1) > 0)
                {
                    char quote = value[0];
                    value = value.Substring(1, value.IndexOf(quote, 1) - 1);
                    if (quote == '"') value = value.Replace("\\n", "\n");
                }
                else
                {
                    // An unquoted value ends where a comment begins.
                    int comment = value.IndexOf(" #", StringComparison.Ordinal);
                    if (comment >= 0) value = value.Substring(0, comment).TrimEnd();
                }

                values[key] = value;
            }
            return values;
        }

        public static Dictionary<string, string> Read(string path)
        {
            return File.Exists(path) ? Parse(File.ReadAllText(path)) : new Dictionary<string, string>(StringComparer.Ordinal);
        }
    }
}
