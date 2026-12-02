using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;

namespace NaimatTraders.Tests
{
    /// <summary>
    /// The launcher's logic, tested without a framework (none ships with Windows).
    /// windows-app\test.cmd compiles these with the launcher's sources and runs them.
    /// </summary>
    internal static class TestRunner
    {
        private static int failed;
        private static int passed;

        public static int Main()
        {
            Run("EnvFile reads plain, quoted, exported and commented values", EnvFileReadsValues);
            Run("the web port comes from the environment first", PortFromEnvironment);
            Run("the web port comes from client\\.env before the root .env", PortFromClientBeforeRoot);
            Run("the web port follows Vite's order inside a folder", PortFollowsViteOrder);
            Run("the web port falls back to 5180", PortDefault);
            Run("the repository root is found above the exe", FindsRepositoryRoot);
            Run("the fingerprint is stable when nothing changed", FingerprintStable);
            Run("the fingerprint changes when a source file changes", FingerprintSeesEdits);
            Run("the fingerprint changes when a file is added", FingerprintSeesNewFiles);
            Run("the fingerprint ignores build output and installed packages", FingerprintIgnoresOutput);
            Run("the fingerprint changes after npm install", FingerprintSeesInstall);
            Run("the browser's program is read from quoted and unquoted commands", ParsesBrowserCommands);
            Run("only Chromium browsers open the app as a window", KnowsAppModeBrowsers);
            Run("terminal colours are stripped from the log", StripsAnsi);
            Run("the restart delays grow, then hold at 30 seconds", BackoffGrows);
            Run("the app window is told apart from a browser tab", RecognisesAppWindowTitle);
            Run("a new build replaces the old one", SwapReplaces);
            Run("a first build is put in place", SwapFirstBuild);
            Run("a failed swap keeps the old build", SwapFailureKeepsOld);
            Run("Start with Windows switches on and off", StartupToggles);
            Run("a shortcut is saved and read back", ShortcutRoundTrip);
            Run("the old .bat is found in the Startup folder, and nothing else is", FindsOldStartScript);

            Console.WriteLine();
            Console.WriteLine(passed + " passed, " + failed + " failed");
            return failed == 0 ? 0 : 1;
        }

        private static void Run(string name, Action test)
        {
            try
            {
                test();
                passed++;
                Console.WriteLine("  ok    " + name);
            }
            catch (Exception error)
            {
                failed++;
                Console.WriteLine("  FAIL  " + name);
                Console.WriteLine("        " + error.Message);
            }
        }

        // ---- EnvFile and AppSettings ----------------------------------------

        private static void EnvFileReadsValues()
        {
            Dictionary<string, string> values = EnvFile.Parse(
                "# comment\r\nPLAIN=5180\r\nQUOTED=\"/api\"\r\nSINGLE='x y'\r\nexport EXPORTED=1\r\nTRAILING=abc # note\r\n  SPACED = value  \r\nNOVALUE\r\nEMPTY=\r\n");
            Equal("5180", values["PLAIN"], "PLAIN");
            Equal("/api", values["QUOTED"], "QUOTED");
            Equal("x y", values["SINGLE"], "SINGLE");
            Equal("1", values["EXPORTED"], "EXPORTED");
            Equal("abc", values["TRAILING"], "TRAILING");
            Equal("value", values["SPACED"], "SPACED");
            Equal("", values["EMPTY"], "EMPTY");
            True(!values.ContainsKey("NOVALUE"), "a line without = is skipped");
        }

        private static void PortFromEnvironment()
        {
            using (var repo = new TempRepo())
            {
                repo.Write("client\\.env", "WEB_PORT=6001");
                Equal(7002, AppSettings.ResolveWebPort(repo.Root, Env("WEB_PORT", "7002")), "port");
            }
        }

        private static void PortFromClientBeforeRoot()
        {
            using (var repo = new TempRepo())
            {
                repo.Write(".env", "WEB_PORT=6000");
                repo.Write("client\\.env", "WEB_PORT=6001");
                Equal(6001, AppSettings.ResolveWebPort(repo.Root, NoEnv), "client wins");
                File.Delete(Path.Combine(repo.Root, "client", ".env"));
                Equal(6000, AppSettings.ResolveWebPort(repo.Root, NoEnv), "root next");
            }
        }

        private static void PortFollowsViteOrder()
        {
            using (var repo = new TempRepo())
            {
                repo.Write(".env", "WEB_PORT=6000");
                repo.Write(".env.local", "WEB_PORT=6100");
                repo.Write(".env.development", "WEB_PORT=6200");
                Equal(6200, AppSettings.ResolveWebPort(repo.Root, NoEnv), ".env.development beats .env.local");
                repo.Write(".env.development.local", "WEB_PORT=6300");
                Equal(6300, AppSettings.ResolveWebPort(repo.Root, NoEnv), ".env.development.local beats all");
            }
        }

        private static void PortDefault()
        {
            using (var repo = new TempRepo())
            {
                repo.Write(".env", "WEB_PORT=not-a-port\nPORT=4010");
                Equal(5180, AppSettings.ResolveWebPort(repo.Root, NoEnv), "default");
            }
        }

        private static void FindsRepositoryRoot()
        {
            using (var repo = new TempRepo())
            {
                string bin = Path.Combine(repo.Root, "windows-app", "bin");
                Directory.CreateDirectory(bin);
                Equal(repo.Root, AppSettings.FindRepositoryRoot(bin), "root");
                Equal(null, AppSettings.FindRepositoryRoot(Path.GetTempPath()), "none above temp");
            }
        }

        // ---- Fingerprint -----------------------------------------------------

        private static void FingerprintStable()
        {
            using (var repo = new TempRepo())
            {
                repo.Write("client\\src\\main.tsx", "render()");
                Equal(Fingerprint.OfClient(repo.Client), Fingerprint.OfClient(repo.Client), "same twice");
            }
        }

        private static void FingerprintSeesEdits()
        {
            using (var repo = new TempRepo())
            {
                repo.Write("client\\src\\main.tsx", "render()");
                string before = Fingerprint.OfClient(repo.Client);
                repo.Write("client\\src\\main.tsx", "render(<App />)");
                NotEqual(before, Fingerprint.OfClient(repo.Client), "after an edit");

                string afterEdit = Fingerprint.OfClient(repo.Client);
                File.SetLastWriteTimeUtc(Path.Combine(repo.Client, "src", "main.tsx"), DateTime.UtcNow.AddMinutes(5));
                NotEqual(afterEdit, Fingerprint.OfClient(repo.Client), "after a checkout moves the time");
            }
        }

        private static void FingerprintSeesNewFiles()
        {
            using (var repo = new TempRepo())
            {
                repo.Write("client\\src\\main.tsx", "render()");
                string before = Fingerprint.OfClient(repo.Client);
                repo.Write("client\\src\\features\\new-screen.tsx", "x");
                NotEqual(before, Fingerprint.OfClient(repo.Client), "after adding a file");
            }
        }

        private static void FingerprintIgnoresOutput()
        {
            using (var repo = new TempRepo())
            {
                repo.Write("client\\src\\main.tsx", "render()");
                string before = Fingerprint.OfClient(repo.Client);
                repo.Write("client\\dist\\index.html", "<html>");
                repo.Write("client\\dist-next\\index.html", "<html>");
                repo.Write("client\\node_modules\\react\\index.js", "react");
                repo.Write("client\\src\\node_modules\\odd.js", "x");
                Equal(before, Fingerprint.OfClient(repo.Client), "build output and packages");
            }
        }

        private static void FingerprintSeesInstall()
        {
            using (var repo = new TempRepo())
            {
                repo.Write("client\\src\\main.tsx", "render()");
                repo.Write("client\\node_modules\\.package-lock.json", "{\"v\":1}");
                string before = Fingerprint.OfClient(repo.Client);
                repo.Write("client\\node_modules\\.package-lock.json", "{\"v\":2,\"more\":true}");
                NotEqual(before, Fingerprint.OfClient(repo.Client), "after npm install");
            }
        }

        // ---- Browser, log, backoff, window -------------------------------------

        private static void ParsesBrowserCommands()
        {
            Equal(@"C:\Program Files\Google\Chrome\Application\chrome.exe",
                BrowserCommand.ParseExecutable("\"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe\" --single-argument %1"), "quoted");
            Equal(@"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                BrowserCommand.ParseExecutable(@"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe --single-argument %1"), "unquoted with spaces");
            Equal(null, BrowserCommand.ParseExecutable("  "), "blank");
        }

        private static void KnowsAppModeBrowsers()
        {
            True(BrowserCommand.SupportsAppWindow(@"C:\x\chrome.exe"), "chrome");
            True(BrowserCommand.SupportsAppWindow(@"C:\x\MSEDGE.EXE"), "edge, any case");
            True(BrowserCommand.SupportsAppWindow(@"C:\x\brave.exe"), "brave");
            True(!BrowserCommand.SupportsAppWindow(@"C:\x\firefox.exe"), "firefox has no app window");
            True(!BrowserCommand.SupportsAppWindow(null), "none");
        }

        private static void StripsAnsi()
        {
            Equal("[12:00:01] INFO: Naimat Traders API started",
                AppLog.StripAnsi("\u001b[90m[12:00:01]\u001b[39m \u001b[32mINFO\u001b[39m: \u001b[36mNaimat Traders API started\u001b[39m"), "colours");
            Equal("plain", AppLog.StripAnsi("plain"), "plain text");
        }

        private static void BackoffGrows()
        {
            int[] expected = { 2, 5, 10, 20, 30, 30, 30 };
            for (int i = 0; i < expected.Length; i++)
            {
                Equal(expected[i], (int)Backoff.Delay(i).TotalSeconds, "after " + i + " failures");
            }
        }

        private static void RecognisesAppWindowTitle()
        {
            True(AppWindow.IsAppWindowTitle("Naimat Traders — Store Management"), "app window");
            True(!AppWindow.IsAppWindowTitle("Naimat Traders — Store Management - Google Chrome"), "chrome tab");
            True(!AppWindow.IsAppWindowTitle("Naimat Traders — Store Management - Profile 1 - Microsoft\u200b Edge"), "edge tab");
            True(!AppWindow.IsAppWindowTitle("Naimat Traders — Store Management - Brave"), "brave tab");
            True(!AppWindow.IsAppWindowTitle("app.ts - naimat-traders - Visual Studio Code"), "an editor");
            True(!AppWindow.IsAppWindowTitle(""), "untitled");
        }

        // ---- DistSwap ----------------------------------------------------------

        private static void SwapReplaces()
        {
            using (var repo = new TempRepo())
            {
                repo.Write("client\\dist\\index.html", "old");
                repo.Write("client\\dist-next\\index.html", "new");
                DistSwap.SwapIn(Path.Combine(repo.Client, "dist-next"), Path.Combine(repo.Client, "dist"));
                Equal("new", File.ReadAllText(Path.Combine(repo.Client, "dist", "index.html")), "served build");
                True(!Directory.Exists(Path.Combine(repo.Client, "dist-next")), "next folder gone");
                True(!Directory.Exists(Path.Combine(repo.Client, "dist-old")), "old folder gone");
            }
        }

        private static void SwapFirstBuild()
        {
            using (var repo = new TempRepo())
            {
                repo.Write("client\\dist-next\\index.html", "first");
                DistSwap.SwapIn(Path.Combine(repo.Client, "dist-next"), Path.Combine(repo.Client, "dist"));
                Equal("first", File.ReadAllText(Path.Combine(repo.Client, "dist", "index.html")), "served build");
            }
        }

        private static void SwapFailureKeepsOld()
        {
            using (var repo = new TempRepo())
            {
                repo.Write("client\\dist\\index.html", "old");
                bool threw = false;
                try
                {
                    // No next build: the move fails after the old one was set aside.
                    DistSwap.SwapIn(Path.Combine(repo.Client, "dist-missing"), Path.Combine(repo.Client, "dist"));
                }
                catch (Exception)
                {
                    threw = true;
                }
                True(threw, "the failure is reported");
                Equal("old", File.ReadAllText(Path.Combine(repo.Client, "dist", "index.html")), "old build still served");
            }
        }

        // ---- Startup and shortcuts (a test-only name; the real entry is never touched)

        private static void StartupToggles()
        {
            const string name = "Naimat Traders (launcher test)";
            string exe = @"C:\Shop\traders\windows-app\bin\Naimat Traders.exe";
            try
            {
                StartupEntry.Disable(name);
                True(!StartupEntry.IsEnabled(exe, name), "off to begin with");
                StartupEntry.Enable(exe, name);
                True(StartupEntry.IsEnabled(exe, name), "on");
                Equal("\"" + exe + "\" --startup",
                    Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run", name, null) as string,
                    "the command Windows runs");
                True(!StartupEntry.IsEnabled(@"D:\Other copy\Naimat Traders.exe", name), "another copy's entry is not this one's");
            }
            finally
            {
                StartupEntry.Disable(name);
            }
            True(!StartupEntry.IsEnabled(exe, name), "off again");
        }

        private static void ShortcutRoundTrip()
        {
            using (var repo = new TempRepo())
            {
                string target = Path.Combine(repo.Root, "Naimat Traders.exe");
                File.WriteAllText(target, string.Empty);
                string link = Path.Combine(repo.Root, "Naimat Traders.lnk");
                Shortcuts.Create(link, target, "test");
                True(File.Exists(link), "saved");
                True(Shortcuts.Describe(link).StartsWith(target, StringComparison.OrdinalIgnoreCase), "points at the program: " + Shortcuts.Describe(link));
            }
        }

        private static void FindsOldStartScript()
        {
            using (var repo = new TempRepo())
            {
                string bat = Path.Combine(repo.Root, "naimat-traders-sales-app.bat");
                File.WriteAllText(bat, "npm run dev");
                string startup = Path.Combine(repo.Root, "Startup");
                Directory.CreateDirectory(startup);
                Shortcuts.Create(Path.Combine(startup, "Sales app.lnk"), bat, "old");
                File.WriteAllText(Path.Combine(startup, "start-shop.cmd"), "call \"" + bat + "\"");
                File.WriteAllText(Path.Combine(startup, "other.cmd"), "echo something else");
                string unrelated = Path.Combine(repo.Root, "notes.txt");
                File.WriteAllText(unrelated, string.Empty);
                Shortcuts.Create(Path.Combine(startup, "Notes.lnk"), unrelated, "unrelated");

                List<StartupItem> found = Shortcuts.OldStartScriptEntries(bat, startup);
                Equal(2, found.Count, "entries found");
                foreach (StartupItem item in found) item.Remove();
                True(!File.Exists(Path.Combine(startup, "Sales app.lnk")), "shortcut removed");
                True(!File.Exists(Path.Combine(startup, "start-shop.cmd")), "script removed");
                True(File.Exists(Path.Combine(startup, "Notes.lnk")) && File.Exists(Path.Combine(startup, "other.cmd")), "the rest left alone");
                True(File.Exists(bat), "the .bat itself stays");
            }
        }

        // ---- helpers -----------------------------------------------------------

        private static string NoEnv(string name)
        {
            return null;
        }

        private static Func<string, string> Env(string key, string value)
        {
            return delegate(string name) { return name == key ? value : null; };
        }

        private static void Equal<T>(T expected, T actual, string what)
        {
            if (!EqualityComparer<T>.Default.Equals(expected, actual))
            {
                throw new Exception(what + ": expected <" + expected + "> but was <" + actual + ">");
            }
        }

        private static void NotEqual<T>(T unexpected, T actual, string what)
        {
            if (EqualityComparer<T>.Default.Equals(unexpected, actual)) throw new Exception(what + ": did not change from <" + actual + ">");
        }

        private static void True(bool condition, string what)
        {
            if (!condition) throw new Exception(what);
        }

        /// <summary>A throwaway checkout: server\package.json and client\package.json, nothing else.</summary>
        private sealed class TempRepo : IDisposable
        {
            public readonly string Root;

            public TempRepo()
            {
                Root = Path.Combine(Path.GetTempPath(), "naimat-launcher-test-" + Guid.NewGuid().ToString("N").Substring(0, 8));
                Write("server\\package.json", "{}");
                Write("client\\package.json", "{}");
            }

            public string Client
            {
                get { return Path.Combine(Root, "client"); }
            }

            public void Write(string relative, string content)
            {
                string path = Path.Combine(Root, relative);
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.WriteAllText(path, content);
            }

            public void Dispose()
            {
                for (int attempt = 0; attempt < 5; attempt++)
                {
                    try
                    {
                        if (Directory.Exists(Root)) Directory.Delete(Root, true);
                        return;
                    }
                    catch (IOException)
                    {
                        Thread.Sleep(100);
                    }
                }
            }
        }
    }
}
