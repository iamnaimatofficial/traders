using System;
using Microsoft.Win32;

namespace NaimatTraders
{
    /// <summary>
    /// Start with Windows: a value under the current user's Run key, the same
    /// place Task Manager's Startup tab lists and can switch off.
    /// </summary>
    internal static class StartupEntry
    {
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        /// <summary>Where Task Manager records an entry it switched off, without deleting it.</summary>
        private const string ApprovedKey = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
        public const string ValueName = AppSettings.AppName;

        public static string CommandFor(string exePath)
        {
            return "\"" + exePath + "\" --startup";
        }

        /// <param name="valueName">The entry's name; tests use their own so the real one is never touched.</param>
        public static bool IsEnabled(string exePath, string valueName = ValueName)
        {
            using (RegistryKey run = Registry.CurrentUser.OpenSubKey(RunKey))
            {
                string command = run == null ? null : run.GetValue(valueName) as string;
                if (command == null || command.IndexOf(exePath, StringComparison.OrdinalIgnoreCase) < 0) return false;
            }
            using (RegistryKey approved = Registry.CurrentUser.OpenSubKey(ApprovedKey))
            {
                // Task Manager writes an odd first byte for "Disabled".
                byte[] state = approved == null ? null : approved.GetValue(valueName) as byte[];
                return state == null || state.Length == 0 || (state[0] & 1) == 0;
            }
        }

        public static void Enable(string exePath, string valueName = ValueName)
        {
            using (RegistryKey run = Registry.CurrentUser.CreateSubKey(RunKey))
            {
                run.SetValue(valueName, CommandFor(exePath), RegistryValueKind.String);
            }
            // Switched off earlier in Task Manager: turning it on here means on.
            using (RegistryKey approved = Registry.CurrentUser.OpenSubKey(ApprovedKey, true))
            {
                if (approved != null && approved.GetValue(valueName) != null) approved.DeleteValue(valueName, false);
            }
        }

        public static void Disable(string valueName = ValueName)
        {
            using (RegistryKey run = Registry.CurrentUser.OpenSubKey(RunKey, true))
            {
                if (run != null && run.GetValue(valueName) != null) run.DeleteValue(valueName, false);
            }
        }
    }
}
