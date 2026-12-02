using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;

namespace NaimatTraders
{
    /// <summary>
    /// What happens before the server starts: finding Node, checking the port is
    /// free, regenerating the database client, and rebuilding the screens when
    /// the code behind them changed.
    /// </summary>
    internal sealed class Builder
    {
        /// <summary>Written into a finished build: the fingerprint of the code it was built from.</summary>
        public const string StampName = ".launcher-build";

        private readonly AppSettings settings;
        private readonly AppLog log;
        /// <summary>The step under way, so stopping the app can end it rather than leave it running alone.</summary>
        private volatile Process running;

        public Builder(AppSettings settings, AppLog log)
        {
            this.settings = settings;
            this.log = log;
        }

        public bool HasBuild
        {
            get { return File.Exists(Path.Combine(settings.DistDir, "index.html")); }
        }

        public static string FindNode()
        {
            string path = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
            foreach (string entry in path.Split(';'))
            {
                string folder = entry.Trim().Trim('"');
                if (folder.Length == 0) continue;
                try
                {
                    string candidate = Path.Combine(folder, "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch (ArgumentException)
                {
                    // A malformed PATH entry; the next one may do.
                }
            }
            string programFiles = Environment.GetEnvironmentVariable("ProgramFiles");
            if (!string.IsNullOrEmpty(programFiles))
            {
                string installed = Path.Combine(programFiles, "nodejs", "node.exe");
                if (File.Exists(installed)) return installed;
            }
            return null;
        }

        /// <summary>
        /// Whether anything answers on the port, over IPv4 or IPv6: Vite (the old
        /// .bat) listens on "localhost", which can mean either.
        /// </summary>
        public static bool PortInUse(int port)
        {
            return Answers(IPAddress.Loopback, port) || Answers(IPAddress.IPv6Loopback, port);
        }

        private static bool Answers(IPAddress address, int port)
        {
            try
            {
                using (var client = new TcpClient(address.AddressFamily))
                {
                    IAsyncResult attempt = client.BeginConnect(address, port, null, null);
                    // A closed port on Windows takes about two seconds to refuse; a listening one answers at once.
                    if (!attempt.AsyncWaitHandle.WaitOne(500)) return false;
                    client.EndConnect(attempt);
                    return client.Connected;
                }
            }
            catch (SocketException)
            {
                return false;
            }
            catch (ObjectDisposedException)
            {
                return false;
            }
        }

        /// <summary>
        /// `prisma generate`, as `npm run dev` runs it before every start (owner's
        /// fix 111f8ca). `--no-hints` skips Prisma's tips, one of which is a question
        /// that waits 30 seconds for an answer nobody here can give.
        /// </summary>
        public bool GenerateDatabaseClient(string node)
        {
            var environment = new Dictionary<string, string>();
            environment["PATH"] = Path.Combine(settings.ServerDir, "node_modules", ".bin") + ";" + Environment.GetEnvironmentVariable("PATH");
            return Run(node, @"scripts\with-env.mjs prisma generate --no-hints", settings.ServerDir, environment, TimeSpan.FromMinutes(3)) == 0;
        }

        public bool ClientIsCurrent(out string fingerprint)
        {
            fingerprint = Fingerprint.OfClient(settings.ClientDir);
            string stamp = Path.Combine(settings.DistDir, StampName);
            return HasBuild && File.Exists(stamp) && File.ReadAllText(stamp).Trim() == fingerprint;
        }

        /// <summary>
        /// The production build of the screens, written to dist-next and swapped
        /// in only once complete. `vite build` alone, without the `tsc -b` that
        /// `npm run build` runs first: `npm run dev` never type-checks either, so a
        /// type error that does not stop the app today does not stop an update.
        /// </summary>
        public bool BuildClient(string node, string fingerprint)
        {
            string next = Path.Combine(settings.ClientDir, "dist-next");
            try
            {
                if (Directory.Exists(next)) Directory.Delete(next, true);
            }
            catch (Exception error)
            {
                log.Note("Could not clear " + next + ": " + error.Message);
                return false;
            }

            var environment = new Dictionary<string, string>();
            // React's fast build is chosen by NODE_ENV; a stray development value would undo the whole point.
            environment["NODE_ENV"] = "production";
            int code = Run(node, @"node_modules\vite\bin\vite.js build --outDir dist-next --emptyOutDir", settings.ClientDir, environment, TimeSpan.FromMinutes(10));
            if (code != 0 || !File.Exists(Path.Combine(next, "index.html")))
            {
                log.Note("The screens were not built (exit code " + code + ").");
                return false;
            }

            File.WriteAllText(Path.Combine(next, StampName), fingerprint);
            try
            {
                DistSwap.SwapIn(next, settings.DistDir);
            }
            catch (Exception error)
            {
                log.Note("The new screens could not be put in place: " + error.Message);
                return false;
            }
            log.Note("The screens were rebuilt.");
            return true;
        }

        private int Run(string file, string arguments, string workingDirectory, Dictionary<string, string> environment, TimeSpan timeout)
        {
            var info = new ProcessStartInfo(file, arguments)
            {
                WorkingDirectory = workingDirectory,
                UseShellExecute = false,
                CreateNoWindow = true,
                // Closed straight after the start: a tool that stops to ask a question
                // reads "no answer" at once instead of holding up the start.
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            info.EnvironmentVariables["NO_COLOR"] = "1";
            info.EnvironmentVariables.Remove("FORCE_COLOR");
            foreach (KeyValuePair<string, string> pair in environment) info.EnvironmentVariables[pair.Key] = pair.Value;

            log.Note("Running " + Path.GetFileName(file) + " " + arguments + " in " + workingDirectory);
            using (var process = new Process { StartInfo = info })
            {
                process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) log.Output(e.Data);
                };
                process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) log.Output(e.Data);
                };
                process.Start();
                running = process;
                try
                {
                    process.StandardInput.Close();
                    process.BeginOutputReadLine();
                    process.BeginErrorReadLine();
                    if (!process.WaitForExit((int)timeout.TotalMilliseconds))
                    {
                        log.Note("Stopped after " + timeout.TotalMinutes + " minutes without finishing.");
                        ServerProcess.KillTree(process.Id);
                        return -1;
                    }
                    // The parameterless wait also waits for the last lines of output.
                    process.WaitForExit();
                    return process.ExitCode;
                }
                finally
                {
                    running = null;
                }
            }
        }

        /// <summary>Ends the build step under way, if any: the app is closing and nobody will use its result.</summary>
        public void CancelRunning()
        {
            Process current = running;
            if (current == null) return;
            try
            {
                if (!current.HasExited)
                {
                    log.Note("Ending the build step under way.");
                    ServerProcess.KillTree(current.Id);
                }
            }
            catch (InvalidOperationException)
            {
                // It finished on its own.
            }
        }
    }
}
