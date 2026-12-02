using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

namespace NaimatTraders
{
    /// <summary>
    /// The app's window: a browser window in app mode, which Windows lists as the
    /// browser's. Found by its title (the page's title, with no browser name after
    /// it, which is how an app window differs from a tab) and brought to the front.
    /// </summary>
    internal static class AppWindow
    {
        /// <summary>The start of index.html's &lt;title&gt;. The page never changes it.</summary>
        public const string TitleText = "Naimat Traders";

        /// <summary>
        /// A tab's window carries the browser's name after the page title; an app
        /// window does not. Edge writes its name with an invisible zero-width space
        /// and a space between the two words.
        /// </summary>
        private static readonly Regex BrowserSuffix = new Regex(
            @" - (Google Chrome|Microsoft\W{0,3}Edge|Brave|Vivaldi|Chromium)$", RegexOptions.IgnoreCase);

        private static readonly HashSet<string> BrowserProcesses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "chrome", "msedge", "brave", "vivaldi", "chromium",
        };

        public static bool IsAppWindowTitle(string title)
        {
            return !string.IsNullOrEmpty(title)
                && title.StartsWith(TitleText, StringComparison.OrdinalIgnoreCase)
                && !BrowserSuffix.IsMatch(title);
        }

        /// <summary>Every visible app window open now.</summary>
        public static List<IntPtr> FindAll()
        {
            var found = new List<IntPtr>();
            EnumWindows(delegate(IntPtr window, IntPtr unused)
            {
                if (IsVisibleWindow(window) && IsAppWindowTitle(TitleOf(window)) && BelongsToBrowser(window)) found.Add(window);
                return true;
            }, IntPtr.Zero);
            return found;
        }

        public static bool IsOpen(IntPtr window)
        {
            return window != IntPtr.Zero && IsWindow(window) && IsVisibleWindow(window) && IsAppWindowTitle(TitleOf(window));
        }

        /// <summary>Restores the window if it was minimised and puts it in front.</summary>
        public static bool BringToFront(IntPtr window)
        {
            if (!IsOpen(window)) return false;
            if (IsIconic(window)) ShowWindow(window, SwRestore);
            SetForegroundWindow(window);
            return true;
        }

        private static bool IsVisibleWindow(IntPtr window)
        {
            return IsWindowVisible(window) && GetWindowTextLength(window) > 0;
        }

        private static string TitleOf(IntPtr window)
        {
            int length = GetWindowTextLength(window);
            if (length <= 0) return string.Empty;
            var text = new StringBuilder(length + 1);
            GetWindowText(window, text, text.Capacity);
            return text.ToString();
        }

        private static bool BelongsToBrowser(IntPtr window)
        {
            uint processId;
            GetWindowThreadProcessId(window, out processId);
            try
            {
                using (Process process = Process.GetProcessById((int)processId))
                {
                    return BrowserProcesses.Contains(process.ProcessName);
                }
            }
            catch (ArgumentException)
            {
                return false;
            }
        }

        private const int SwRestore = 9;

        private delegate bool EnumWindowsProc(IntPtr window, IntPtr parameter);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr parameter);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr window);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr window);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr window);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr window, int command);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr window);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr window, StringBuilder text, int maxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowTextLength(IntPtr window);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    }
}
