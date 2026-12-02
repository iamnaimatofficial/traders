using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace NaimatTraders
{
    /// <summary>A Startup entry found on this PC, with the way to remove it.</summary>
    internal sealed class StartupItem
    {
        public string Description;
        public Action Remove;
    }

    /// <summary>
    /// Desktop and Start menu icons, made through Windows Script Host, which every
    /// Windows has: no extra library to ship for the .lnk format.
    /// </summary>
    internal static class Shortcuts
    {
        public static string Desktop
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppSettings.AppName + ".lnk"); }
        }

        public static string StartMenu
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppSettings.AppName + ".lnk"); }
        }

        public static void Create(string shortcutPath, string target, string description)
        {
            object shell = null;
            object link = null;
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                shell = Activator.CreateInstance(shellType);
                link = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
                Type linkType = link.GetType();
                Set(linkType, link, "TargetPath", target);
                Set(linkType, link, "WorkingDirectory", Path.GetDirectoryName(target));
                Set(linkType, link, "Description", description);
                Set(linkType, link, "IconLocation", target + ",0");
                linkType.InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
            }
            finally
            {
                Release(link);
                Release(shell);
            }
        }

        public static void Delete(string shortcutPath)
        {
            if (File.Exists(shortcutPath)) File.Delete(shortcutPath);
        }

        /// <summary>A shortcut's program and arguments, as one line.</summary>
        public static string Describe(string shortcutPath)
        {
            object shell = null;
            object link = null;
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                shell = Activator.CreateInstance(shellType);
                link = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
                Type linkType = link.GetType();
                string target = linkType.InvokeMember("TargetPath", BindingFlags.GetProperty, null, link, null) as string;
                string arguments = linkType.InvokeMember("Arguments", BindingFlags.GetProperty, null, link, null) as string;
                return (target ?? string.Empty) + " " + (arguments ?? string.Empty);
            }
            catch (Exception)
            {
                return string.Empty;
            }
            finally
            {
                Release(link);
                Release(shell);
            }
        }

        /// <summary>
        /// Entries that start the old development window (the .bat) when the user
        /// signs in. It listens on the same port, so with both, only one would work.
        /// </summary>
        public static List<StartupItem> OldStartScriptEntries(string batPath)
        {
            return OldStartScriptEntries(batPath, Environment.GetFolderPath(Environment.SpecialFolder.Startup));
        }

        /// <param name="startup">The user's Startup folder; tests pass a folder of their own.</param>
        public static List<StartupItem> OldStartScriptEntries(string batPath, string startup)
        {
            string batName = Path.GetFileName(batPath);
            var found = new List<StartupItem>();

            if (Directory.Exists(startup))
            {
                foreach (string file in Directory.GetFiles(startup))
                {
                    string extension = Path.GetExtension(file).ToLowerInvariant();
                    string content = extension == ".lnk"
                        ? Describe(file)
                        : extension == ".bat" || extension == ".cmd" || extension == ".vbs" ? SafeRead(file) : string.Empty;
                    bool isTheScript = string.Equals(Path.GetFileName(file), batName, StringComparison.OrdinalIgnoreCase);
                    if (isTheScript || content.IndexOf(batName, StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        string path = file;
                        found.Add(new StartupItem
                        {
                            Description = "Startup folder: " + Path.GetFileName(file),
                            Remove = delegate { File.Delete(path); },
                        });
                    }
                }
            }

            using (RegistryKey run = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"))
            {
                if (run != null)
                {
                    foreach (string name in run.GetValueNames())
                    {
                        string command = run.GetValue(name) as string;
                        if (command == null || command.IndexOf(batName, StringComparison.OrdinalIgnoreCase) < 0) continue;
                        string valueName = name;
                        found.Add(new StartupItem
                        {
                            Description = "Startup entry: " + name,
                            Remove = delegate
                            {
                                using (RegistryKey writable = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                                {
                                    if (writable != null) writable.DeleteValue(valueName, false);
                                }
                            },
                        });
                    }
                }
            }
            return found;
        }

        private static void Set(Type type, object target, string property, string value)
        {
            type.InvokeMember(property, BindingFlags.SetProperty, null, target, new object[] { value });
        }

        private static void Release(object comObject)
        {
            if (comObject != null && Marshal.IsComObject(comObject)) Marshal.ReleaseComObject(comObject);
        }

        private static string SafeRead(string file)
        {
            try
            {
                return File.ReadAllText(file);
            }
            catch (Exception)
            {
                return string.Empty;
            }
        }
    }
}
