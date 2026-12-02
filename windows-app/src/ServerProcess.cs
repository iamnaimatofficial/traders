using System;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Text;

namespace NaimatTraders
{
    /// <summary>
    /// One run of the API: `node --import tsx src/server.ts` in server\, the way
    /// `npm run dev` runs it minus the file watcher, with no window. The settings
    /// passed here make it serve the built screens at the shop's usual address.
    /// </summary>
    internal sealed class ServerProcess : IDisposable
    {
        private readonly Process process;
        private readonly AppLog log;
        private volatile bool stopRequested;

        private ServerProcess(Process process, AppLog log)
        {
            this.process = process;
            this.log = log;
        }

        public int Id { get; private set; }

        public bool HasExited
        {
            get
            {
                try
                {
                    return process.HasExited;
                }
                catch (InvalidOperationException)
                {
                    return true;
                }
            }
        }

        /// <param name="onUnexpectedExit">Called, on a pool thread, if the server stops without being asked to.</param>
        public static ServerProcess Start(AppSettings settings, AppLog log, string node, Action<ServerProcess, int> onUnexpectedExit)
        {
            var info = new ProcessStartInfo(node, "--import tsx src/server.ts")
            {
                WorkingDirectory = settings.ServerDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            // The real environment beats server\.env, so these win over whatever the file says.
            info.EnvironmentVariables["PORT"] = settings.WebPort.ToString(CultureInfo.InvariantCulture);
            info.EnvironmentVariables["HOST"] = "127.0.0.1";
            info.EnvironmentVariables["WEB_APP_DIR"] = settings.DistDir;
            info.EnvironmentVariables["APP_ORIGIN"] = settings.AppOrigin;
            // The browser talks to this process directly: no proxy in front to trust.
            info.EnvironmentVariables["TRUST_PROXY_HOPS"] = "0";
            info.EnvironmentVariables["STOP_WHEN_STDIN_CLOSES"] = "true";
            info.EnvironmentVariables["NO_COLOR"] = "1";
            info.EnvironmentVariables.Remove("FORCE_COLOR");

            var process = new Process { StartInfo = info, EnableRaisingEvents = true };
            var server = new ServerProcess(process, log);
            process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
            {
                if (e.Data != null) log.Output(e.Data);
            };
            process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
            {
                if (e.Data != null) log.Output(e.Data);
            };
            process.Exited += delegate
            {
                int code;
                try
                {
                    code = process.ExitCode;
                }
                catch (InvalidOperationException)
                {
                    code = -1;
                }
                if (!server.stopRequested && onUnexpectedExit != null) onUnexpectedExit(server, code);
            };

            process.Start();
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            server.Id = process.Id;
            log.Note("Server started (process " + process.Id + ") for " + settings.AppUrl);
            return server;
        }

        /// <summary>
        /// Asks the server to stop by closing its standard input (see
        /// STOP_WHEN_STDIN_CLOSES in server\src\config\env.ts), waits for it to
        /// finish what it is doing, and ends it only if it does not.
        /// </summary>
        public void Stop(TimeSpan grace)
        {
            stopRequested = true;
            if (HasExited) return;

            try
            {
                process.StandardInput.Close();
            }
            catch (Exception)
            {
                // Already closed: the wait below still applies.
            }

            if (!process.WaitForExit((int)grace.TotalMilliseconds))
            {
                log.Note("The server did not stop within " + grace.TotalSeconds + " seconds; ending it.");
                KillTree(process.Id);
                process.WaitForExit(5000);
            }
            else
            {
                log.Note("Server stopped.");
            }
        }

        public void Dispose()
        {
            process.Dispose();
        }

        /// <summary>Whether the API answers its liveness probe, which never touches the database.</summary>
        public static bool IsHealthy(string url)
        {
            try
            {
                var request = (HttpWebRequest)WebRequest.Create(url);
                // A system proxy must never see a request for this PC's own app.
                request.Proxy = null;
                request.Timeout = 2000;
                request.ReadWriteTimeout = 2000;
                request.KeepAlive = false;
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    return response.StatusCode == HttpStatusCode.OK;
                }
            }
            catch (WebException)
            {
                return false;
            }
        }

        public static void KillTree(int processId)
        {
            try
            {
                var info = new ProcessStartInfo("taskkill", "/PID " + processId + " /T /F")
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                };
                using (Process kill = Process.Start(info))
                {
                    kill.WaitForExit(10000);
                }
            }
            catch (Exception)
            {
                // Gone already.
            }
        }
    }
}
