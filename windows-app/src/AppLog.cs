using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace NaimatTraders
{
    /// <summary>
    /// One log file a day in the repository's logs folder (already git-ignored):
    /// the server's own output and the launcher's notes, in the order they happened.
    /// </summary>
    internal sealed class AppLog
    {
        public const int KeepDays = 14;

        private static readonly Regex AnsiCodes = new Regex(@"\x1B\[[0-?]*[ -/]*[@-~]", RegexOptions.Compiled);
        private static readonly Encoding Utf8 = new UTF8Encoding(false);

        private readonly string directory;
        private readonly object gate = new object();

        public AppLog(string directory)
        {
            this.directory = directory;
            Directory.CreateDirectory(directory);
        }

        public string TodayPath
        {
            get { return Path.Combine(directory, "app-" + DateTime.Now.ToString("yyyy-MM-dd") + ".log"); }
        }

        /// <summary>A line from the server or a build, as it was printed, minus terminal colours.</summary>
        public void Output(string line)
        {
            Append(StripAnsi(line));
        }

        /// <summary>A line from the launcher itself.</summary>
        public void Note(string message)
        {
            Append("[" + DateTime.Now.ToString("HH:mm:ss") + "] LAUNCHER: " + message);
        }

        public static string StripAnsi(string text)
        {
            return text == null ? string.Empty : AnsiCodes.Replace(text, string.Empty);
        }

        public void DeleteOldFiles()
        {
            DateTime cutoff = DateTime.Now.Date.AddDays(-KeepDays);
            foreach (string file in Directory.GetFiles(directory, "app-*.log"))
            {
                try
                {
                    if (File.GetLastWriteTime(file) < cutoff) File.Delete(file);
                }
                catch (IOException)
                {
                    // Open in Notepad, perhaps. Tomorrow's clean-up gets it.
                }
            }
        }

        private void Append(string line)
        {
            lock (gate)
            {
                try
                {
                    File.AppendAllText(TodayPath, line + Environment.NewLine, Utf8);
                }
                catch (IOException)
                {
                    // A log line is never worth stopping the shop's app for.
                }
            }
        }
    }
}
