using System;
using System.IO;
using Microsoft.Win32;

namespace NaimatTraders
{
    /// <summary>
    /// Which browser opens the app. The user's default one, so the app's saved
    /// data (the sign-in, the sales saved offline) is where it has always been.
    /// </summary>
    internal static class BrowserCommand
    {
        /// <summary>Browsers that can open a page as an app window: no tabs, no address bar.</summary>
        private static readonly string[] AppModeBrowsers = { "chrome.exe", "msedge.exe", "brave.exe", "vivaldi.exe", "chromium.exe" };

        /// <summary>The program in a registry "open" command such as "C:\…\chrome.exe" --single-argument %1.</summary>
        public static string ParseExecutable(string command)
        {
            if (string.IsNullOrWhiteSpace(command)) return null;
            string text = command.Trim();

            if (text[0] == '"')
            {
                int close = text.IndexOf('"', 1);
                return close > 1 ? text.Substring(1, close - 1) : null;
            }

            int exe = text.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
            if (exe > 0) return text.Substring(0, exe + 4);

            int space = text.IndexOf(' ');
            return space > 0 ? text.Substring(0, space) : text;
        }

        public static bool SupportsAppWindow(string executable)
        {
            if (string.IsNullOrEmpty(executable)) return false;
            string name = Path.GetFileName(executable);
            foreach (string browser in AppModeBrowsers)
            {
                if (string.Equals(name, browser, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        /// <summary>The default browser's program, or null when Windows has none on record.</summary>
        public static string DefaultBrowser()
        {
            try
            {
                string progId = Registry.GetValue(
                    @"HKEY_CURRENT_USER\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice", "ProgId", null) as string;
                if (string.IsNullOrEmpty(progId)) return null;
                string command = Registry.GetValue(@"HKEY_CLASSES_ROOT\" + progId + @"\shell\open\command", "", null) as string;
                string executable = ParseExecutable(command);
                return executable != null && File.Exists(executable) ? executable : null;
            }
            catch (Exception)
            {
                return null;
            }
        }

        /// <summary>Edge ships with Windows 10 and 11, so it is the fallback when no default is recorded.</summary>
        public static string Edge()
        {
            string[] roots =
            {
                Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
                Environment.GetEnvironmentVariable("ProgramFiles"),
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            };
            foreach (string root in roots)
            {
                if (string.IsNullOrEmpty(root)) continue;
                string candidate = Path.Combine(root, "Microsoft", "Edge", "Application", "msedge.exe");
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }
    }
}
