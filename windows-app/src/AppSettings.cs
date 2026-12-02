using System;
using System.Collections.Generic;
using System.IO;

namespace NaimatTraders
{
    /// <summary>
    /// Where everything is, worked out from where the program sits: the exe lives
    /// in windows-app\bin of the checkout it starts.
    /// </summary>
    internal sealed class AppSettings
    {
        public const string AppName = "Naimat Traders";
        public const int DefaultWebPort = 5180;

        public string RepositoryRoot { get; private set; }
        public string ExePath { get; private set; }
        public int WebPort { get; private set; }

        public string ServerDir { get { return Path.Combine(RepositoryRoot, "server"); } }
        public string ClientDir { get { return Path.Combine(RepositoryRoot, "client"); } }
        public string DistDir { get { return Path.Combine(ClientDir, "dist"); } }
        public string LogDir { get { return Path.Combine(RepositoryRoot, "logs"); } }
        public string LauncherSourceDir { get { return Path.Combine(RepositoryRoot, "windows-app", "src"); } }
        public string OldStartScript { get { return Path.Combine(RepositoryRoot, "naimat-traders-sales-app.bat"); } }

        /// <summary>The address the shop has always used, so the browser's saved data stays with it.</summary>
        public string AppUrl { get { return "http://localhost:" + WebPort + "/"; } }
        public string AppOrigin { get { return "http://localhost:" + WebPort; } }
        public string HealthUrl { get { return "http://127.0.0.1:" + WebPort + "/api/health/live"; } }

        public static AppSettings Load(string exePath)
        {
            string root = FindRepositoryRoot(Path.GetDirectoryName(Path.GetFullPath(exePath)));
            if (root == null)
            {
                throw new InvalidOperationException(
                    "This program must stay in the windows-app\\bin folder of the Naimat Traders folder (it looked for the server and client folders above " +
                    Path.GetDirectoryName(exePath) + ").");
            }
            var settings = new AppSettings();
            settings.RepositoryRoot = root;
            settings.ExePath = Path.GetFullPath(exePath);
            settings.WebPort = ResolveWebPort(root, Environment.GetEnvironmentVariable);
            return settings;
        }

        /// <summary>The nearest folder above <paramref name="start"/> holding both server and client.</summary>
        public static string FindRepositoryRoot(string start)
        {
            string directory = start;
            while (!string.IsNullOrEmpty(directory))
            {
                if (File.Exists(Path.Combine(directory, "server", "package.json")) && File.Exists(Path.Combine(directory, "client", "package.json")))
                {
                    return directory;
                }
                directory = Path.GetDirectoryName(directory);
            }
            return null;
        }

        /// <summary>
        /// The web app's port, found exactly as client/vite.config.ts finds it for
        /// `npm run dev`: the environment first, then client\.env*, then the
        /// root .env*, each in Vite's order. The app must open at the same address
        /// as before, or the sales saved offline in the browser stay behind.
        /// </summary>
        public static int ResolveWebPort(string repositoryRoot, Func<string, string> environment)
        {
            int port;
            if (TryPort(environment("WEB_PORT"), out port)) return port;

            string[] names = { ".env.development.local", ".env.development", ".env.local", ".env" };
            foreach (string folder in new[] { Path.Combine(repositoryRoot, "client"), repositoryRoot })
            {
                foreach (string name in names)
                {
                    Dictionary<string, string> values = EnvFile.Read(Path.Combine(folder, name));
                    string value;
                    if (values.TryGetValue("WEB_PORT", out value) && TryPort(value, out port)) return port;
                }
            }
            return DefaultWebPort;
        }

        private static bool TryPort(string value, out int port)
        {
            return int.TryParse(value, out port) && port > 0 && port <= 65535;
        }
    }
}
