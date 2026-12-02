using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace NaimatTraders
{
    internal enum ServerState
    {
        Idle,
        Preparing,
        Starting,
        Running,
        Waiting,
        Failed,
        Stopping,
    }

    /// <summary>
    /// The program while it runs: an icon by the clock, the server it keeps
    /// running, and the app window it opens. Everything that changes state runs on
    /// the UI thread; builds, waits and stops run on worker threads and report
    /// back through <see cref="OnUi"/>, which drops reports from a superseded start.
    /// </summary>
    internal sealed class TrayApp : ApplicationContext
    {
        private static readonly TimeSpan StopGrace = TimeSpan.FromSeconds(15);
        private static readonly TimeSpan StartTimeout = TimeSpan.FromMinutes(2);
        /// <summary>A server that ran this long before stopping was fine; its next crash starts the count again.</summary>
        private static readonly TimeSpan SteadyAfter = TimeSpan.FromMinutes(1);
        /// <summary>Tries before a start the user is waiting for shows the problem instead of trying on.</summary>
        private const int TriesWhileWatched = 5;

        private readonly AppSettings settings;
        private readonly AppLog log;
        private readonly Builder builder;
        private readonly Control ui;
        private readonly Icon appIcon;
        private readonly NotifyIcon tray;
        private readonly ToolStripMenuItem startupItem;
        private readonly EventWaitHandle openSignal;
        private readonly EventWaitHandle restartSignal;
        private readonly EventWaitHandle stopSignal;
        private readonly ManualResetEvent quitSignal = new ManualResetEvent(false);
        private readonly System.Windows.Forms.Timer retryTimer = new System.Windows.Forms.Timer();
        /// <summary>One preparation at a time: two builds at once would write the same folder.</summary>
        private readonly object prepareGate = new object();

        private volatile int generation;
        private ServerState state = ServerState.Idle;
        private ServerProcess server;
        private string node;
        private int failures;
        private bool openWhenReady;
        /// <summary>Someone is waiting for this start: show progress, and give up with a message rather than retry forever.</summary>
        private bool watched;
        private bool rebuiltThisStart;
        private bool announceInstall;
        private DateTime runningSince;
        private DateTime lastBrowserLaunch = DateTime.MinValue;
        private IntPtr appWindow = IntPtr.Zero;
        private Splash splash;
        private string statusText = "Starting Naimat Traders…";
        private Action balloonAction;

        public TrayApp(AppSettings settings, bool justInstalled, EventWaitHandle openSignal, EventWaitHandle restartSignal, EventWaitHandle stopSignal)
        {
            this.settings = settings;
            this.openSignal = openSignal;
            this.restartSignal = restartSignal;
            this.stopSignal = stopSignal;
            announceInstall = justInstalled;
            log = new AppLog(settings.LogDir);
            builder = new Builder(settings, log);

            // A handle on this thread to post work back to it from the workers.
            ui = new Control();
            ui.CreateControl();
            if (ui.Handle == IntPtr.Zero) throw new InvalidOperationException("No window handle for the launcher.");

            appIcon = LoadIcon();

            var menu = new ContextMenuStrip();
            var openItem = new ToolStripMenuItem("Open Naimat Traders", null, delegate { RequestOpen(); });
            openItem.Font = new Font(openItem.Font, FontStyle.Bold);
            var restartItem = new ToolStripMenuItem("Restart", null, delegate { Restart(); });
            var logItem = new ToolStripMenuItem("Show log", null, delegate { ShowLog(); });
            startupItem = new ToolStripMenuItem("Start with Windows", null, delegate { ToggleStartup(); });
            var stopItem = new ToolStripMenuItem("Stop and close", null, delegate { StopAndExit(); });
            menu.Items.AddRange(new ToolStripItem[] { openItem, new ToolStripSeparator(), restartItem, logItem, startupItem, new ToolStripSeparator(), stopItem });
            menu.Opening += delegate { startupItem.Checked = StartupEntry.IsEnabled(settings.ExePath); };

            tray = new NotifyIcon
            {
                Icon = new Icon(appIcon, SystemInformation.SmallIconSize),
                Text = AppSettings.AppName,
                ContextMenuStrip = menu,
                Visible = true,
            };
            tray.MouseClick += delegate(object sender, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left) RequestOpen();
            };
            tray.BalloonTipClicked += delegate
            {
                Action action = balloonAction;
                balloonAction = null;
                if (action != null) action();
            };

            retryTimer.Tick += OnRetryTimer;
            SystemEvents.SessionEnding += OnSessionEnding;

            log.DeleteOldFiles();
            log.Note("Launcher started from " + settings.ExePath + " for " + settings.AppUrl);
            ListenForOtherCopies();
            WarnIfLauncherIsOutOfDate();
            RequestOpen();
        }

        // ---- what the user asks for ------------------------------------------------

        private void RequestOpen()
        {
            openWhenReady = true;
            watched = true;
            switch (state)
            {
                case ServerState.Running:
                    openWhenReady = false;
                    OpenWindow();
                    break;
                case ServerState.Idle:
                case ServerState.Failed:
                    failures = 0;
                    BeginStart(null);
                    break;
                case ServerState.Stopping:
                    // Closing down; a start now would race the stop.
                    break;
                default:
                    ShowSplash();
                    break;
            }
        }

        private void Restart()
        {
            if (state == ServerState.Stopping) return;
            log.Note("Restart asked for.");
            ServerProcess previous = server;
            server = null;
            failures = 0;
            watched = true;
            // An open window reconnects by itself; open one only if there is none.
            openWhenReady = FindWindow() == IntPtr.Zero;
            BeginStart(previous);
        }

        private void StopAndExit()
        {
            if (state == ServerState.Stopping) return;
            log.Note("Stop asked for.");
            state = ServerState.Stopping;
            generation++;
            retryTimer.Stop();
            CloseSplash();
            UpdateTray();

            ServerProcess current = server;
            server = null;
            // Not a background thread: the stop must finish even while the UI closes.
            var worker = new Thread(delegate()
            {
                builder.CancelRunning();
                if (current != null)
                {
                    current.Stop(StopGrace);
                    current.Dispose();
                }
                Post(delegate { ExitThread(); });
            });
            worker.Start();
        }

        private void ShowLog()
        {
            log.Note("Log opened.");
            try
            {
                using (Process.Start("notepad.exe", "\"" + log.TodayPath + "\""))
                {
                }
            }
            catch (Exception error)
            {
                MessageBox.Show("The log is at " + log.TodayPath + "\n\n(" + error.Message + ")", AppSettings.AppName);
            }
        }

        private void ToggleStartup()
        {
            try
            {
                if (StartupEntry.IsEnabled(settings.ExePath))
                {
                    StartupEntry.Disable();
                    log.Note("Start with Windows: off.");
                }
                else
                {
                    StartupEntry.Enable(settings.ExePath);
                    log.Note("Start with Windows: on.");
                }
            }
            catch (Exception error)
            {
                MessageBox.Show("Start with Windows could not be changed: " + error.Message, AppSettings.AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        // ---- starting ------------------------------------------------------------

        private void BeginStart(ServerProcess previous)
        {
            int run = ++generation;
            retryTimer.Stop();
            state = ServerState.Preparing;
            rebuiltThisStart = false;
            SetStatus(previous != null ? "Restarting Naimat Traders…" : "Starting Naimat Traders…");
            if (watched) ShowSplash();

            var worker = new Thread(delegate() { Prepare(run, previous); });
            worker.IsBackground = true;
            worker.Start();
        }

        /// <summary>
        /// On a worker: everything before the server can start, which may take a
        /// minute when the screens are rebuilt. A Restart asked for during that
        /// minute waits here for the build under way to finish, then goes on.
        /// </summary>
        private void Prepare(int run, ServerProcess previous)
        {
            lock (prepareGate)
            {
                PrepareAlone(run, previous);
            }
        }

        private void PrepareAlone(int run, ServerProcess previous)
        {
            try
            {
                if (previous != null)
                {
                    previous.Stop(StopGrace);
                    previous.Dispose();
                }
                // Replaced while waiting its turn: the newer start does the work.
                if (run != generation) return;

                string foundNode = Builder.FindNode();
                if (foundNode == null)
                {
                    OnUi(run, delegate { Fail("Node.js was not found on this PC. Install it from nodejs.org, then click Try again."); });
                    return;
                }

                if (!WaitForFreePort())
                {
                    OnUi(run, delegate
                    {
                        Fail("Port " + settings.WebPort + " is already in use, most likely by the old window started from " +
                            "naimat-traders-sales-app.bat. Close that window, then click Try again.");
                    });
                    return;
                }

                if (!builder.GenerateDatabaseClient(foundNode)) log.Note("The database client was not regenerated; starting with the one already there.");
                // Stopped or restarted meanwhile: no further step for a start nobody wants.
                if (run != generation) return;

                string fingerprint;
                if (!builder.ClientIsCurrent(out fingerprint))
                {
                    bool hadBuild = builder.HasBuild;
                    OnUi(run, delegate { SetStatus("Updating the app… This takes about a minute."); });
                    bool built = builder.BuildClient(foundNode, fingerprint);
                    if (run != generation) return;
                    if (!built && !builder.HasBuild)
                    {
                        OnUi(run, delegate { Fail("The app's screens could not be built. Show log says why."); });
                        return;
                    }
                    if (!built)
                    {
                        OnUi(run, delegate { Notify("The update did not build", "The previous version is running. Click to see the log.", ShowLog); });
                    }
                    else if (hadBuild)
                    {
                        OnUi(run, delegate { rebuiltThisStart = true; });
                    }
                }

                OnUi(run, delegate
                {
                    node = foundNode;
                    SetStatus("Starting Naimat Traders…");
                    LaunchServer(run);
                });
            }
            catch (Exception error)
            {
                log.Note("Start failed: " + error);
                OnUi(run, delegate { Fail("Naimat Traders could not start: " + error.Message); });
            }
        }

        /// <summary>A server from a moment ago may still be finishing its stop; give it a few seconds.</summary>
        private bool WaitForFreePort()
        {
            for (int attempt = 0; attempt < 12; attempt++)
            {
                if (!Builder.PortInUse(settings.WebPort)) return true;
                if (attempt == 0) log.Note("Port " + settings.WebPort + " is in use; waiting for it to be free.");
                Thread.Sleep(500);
            }
            return false;
        }

        private void LaunchServer(int run)
        {
            state = ServerState.Starting;
            UpdateTray();
            try
            {
                server = ServerProcess.Start(settings, log, node, delegate(ServerProcess exited, int code)
                {
                    OnUi(run, delegate { ServerExited(exited, code); });
                });
            }
            catch (Exception error)
            {
                log.Note("The server could not be started: " + error.Message);
                Fail("Naimat Traders could not start: " + error.Message);
                return;
            }

            ServerProcess started = server;
            var waiter = new Thread(delegate() { WaitUntilHealthy(run, started); });
            waiter.IsBackground = true;
            waiter.Start();
        }

        private void WaitUntilHealthy(int run, ServerProcess started)
        {
            DateTime deadline = DateTime.UtcNow + StartTimeout;
            while (DateTime.UtcNow < deadline)
            {
                // A server that exits is handled by ServerExited; a superseded start by whoever replaced it.
                if (run != generation || started.HasExited) return;
                if (ServerProcess.IsHealthy(settings.HealthUrl))
                {
                    OnUi(run, delegate { Running(started); });
                    return;
                }
                Thread.Sleep(300);
            }
            OnUi(run, delegate { TimedOut(started); });
        }

        private void Running(ServerProcess started)
        {
            if (started != server) return;
            state = ServerState.Running;
            runningSince = DateTime.UtcNow;
            watched = false;
            log.Note("Running at " + settings.AppUrl);
            CloseSplash();

            bool windowWasOpen = FindWindow() != IntPtr.Zero;
            if (openWhenReady)
            {
                openWhenReady = false;
                OpenWindow();
            }
            if (rebuiltThisStart && windowWasOpen)
            {
                Notify("Naimat Traders was updated", "Press F5 in its window to load the new version.", null);
            }
            if (announceInstall)
            {
                announceInstall = false;
                Notify("Naimat Traders is installed", "To pin it, right-click Naimat Traders on the Desktop and choose Pin to taskbar.", null);
            }
            UpdateTray();
        }

        // ---- when it goes wrong ------------------------------------------------------

        private void ServerExited(ServerProcess exited, int code)
        {
            if (exited != server) return;
            server = null;
            exited.Dispose();

            bool wasRunning = state == ServerState.Running;
            log.Note("The server stopped by itself (exit code " + code + ").");
            if (wasRunning && DateTime.UtcNow - runningSince > SteadyAfter) failures = 0;
            failures++;

            if (watched && !wasRunning && failures >= TriesWhileWatched)
            {
                Fail("Naimat Traders could not start after " + failures + " tries. Show log says why.");
                return;
            }
            if (wasRunning && failures == 1) Notify("Naimat Traders stopped unexpectedly", "It is starting again by itself. Click to see the log.", ShowLog);
            ScheduleRetry();
        }

        private void TimedOut(ServerProcess started)
        {
            if (started != server) return;
            log.Note("The server did not answer within " + StartTimeout.TotalMinutes + " minutes.");
            server = null;
            StopInBackground(started);
            failures++;
            if (watched && failures >= TriesWhileWatched)
            {
                Fail("Naimat Traders did not answer after " + failures + " tries. Show log says why.");
                return;
            }
            ScheduleRetry();
        }

        private void ScheduleRetry()
        {
            TimeSpan delay = Backoff.Delay(failures - 1);
            generation++;
            state = ServerState.Waiting;
            SetStatus("Starting again in " + (int)delay.TotalSeconds + " seconds…");
            retryTimer.Interval = (int)delay.TotalMilliseconds;
            retryTimer.Start();
        }

        private void OnRetryTimer(object sender, EventArgs e)
        {
            retryTimer.Stop();
            if (state != ServerState.Waiting) return;
            SetStatus("Starting Naimat Traders…");
            LaunchServer(++generation);
        }

        private void Fail(string message)
        {
            retryTimer.Stop();
            generation++;
            state = ServerState.Failed;
            if (server != null)
            {
                StopInBackground(server);
                server = null;
            }
            log.Note("Problem shown: " + message);
            ShowSplash();
            splash.ShowProblem(message);
            UpdateTray();
        }

        private void StopInBackground(ServerProcess process)
        {
            var worker = new Thread(delegate()
            {
                process.Stop(StopGrace);
                process.Dispose();
            });
            worker.IsBackground = true;
            worker.Start();
        }

        // ---- the app window ----------------------------------------------------------

        private void OpenWindow()
        {
            IntPtr window = FindWindow();
            if (window != IntPtr.Zero)
            {
                appWindow = window;
                bool brought = AppWindow.BringToFront(window);
                log.Note(brought ? "Brought the open app window to the front." : "The app window did not come to the front.");
                return;
            }
            // A window asked for a moment ago is still opening; a second would be a duplicate.
            if (DateTime.UtcNow - lastBrowserLaunch < TimeSpan.FromSeconds(10)) return;
            lastBrowserLaunch = DateTime.UtcNow;
            LaunchBrowser();

            // Remember the new window, so the next click brings it forward instead of opening another.
            var watcher = new Thread(delegate()
            {
                for (int i = 0; i < 80; i++)
                {
                    Thread.Sleep(250);
                    List<IntPtr> found = AppWindow.FindAll();
                    if (found.Count > 0)
                    {
                        IntPtr first = found[0];
                        Post(delegate { appWindow = first; });
                        return;
                    }
                }
            });
            watcher.IsBackground = true;
            watcher.Start();
        }

        private IntPtr FindWindow()
        {
            if (AppWindow.IsOpen(appWindow)) return appWindow;
            List<IntPtr> open = AppWindow.FindAll();
            return open.Count > 0 ? open[0] : IntPtr.Zero;
        }

        private void LaunchBrowser()
        {
            string browser = BrowserCommand.DefaultBrowser();
            try
            {
                if (browser != null && !BrowserCommand.SupportsAppWindow(browser))
                {
                    // Firefox and the like have no app window; their own window keeps their saved data.
                    log.Note("Opening " + settings.AppUrl + " in the default browser, " + Path.GetFileName(browser) + ".");
                    using (Process.Start(settings.AppUrl))
                    {
                    }
                    return;
                }

                string program = browser ?? BrowserCommand.Edge();
                if (program == null)
                {
                    using (Process.Start(settings.AppUrl))
                    {
                    }
                    return;
                }
                log.Note("Opening " + settings.AppUrl + " as an app window in " + Path.GetFileName(program) + ".");
                using (Process.Start(new ProcessStartInfo(program, "--app=" + settings.AppUrl) { UseShellExecute = false }))
                {
                }
            }
            catch (Exception error)
            {
                log.Note("The browser did not open: " + error.Message);
                Notify("The browser did not open", "Open " + settings.AppUrl + " in your browser.", null);
            }
        }

        // ---- the small window, the tray, and notes -----------------------------------

        private void ShowSplash()
        {
            if (splash == null || splash.IsDisposed)
            {
                splash = new Splash(appIcon);
                splash.TryAgainClicked += delegate
                {
                    failures = 0;
                    watched = true;
                    openWhenReady = true;
                    BeginStart(null);
                };
                splash.ShowLogClicked += delegate { ShowLog(); };
                Splash shown = splash;
                splash.FormClosed += delegate
                {
                    if (splash == shown) splash = null;
                };
            }
            if (state != ServerState.Failed) splash.ShowProgress(statusText);
            if (!splash.Visible) splash.Show();
            splash.Activate();
        }

        private void CloseSplash()
        {
            Splash closing = splash;
            splash = null;
            if (closing != null && !closing.IsDisposed) closing.Close();
        }

        private void SetStatus(string text)
        {
            statusText = text;
            if (splash != null && !splash.IsDisposed && state != ServerState.Failed) splash.ShowProgress(text);
            UpdateTray();
        }

        private void UpdateTray()
        {
            string text;
            switch (state)
            {
                case ServerState.Running:
                    text = "Naimat Traders: running";
                    break;
                case ServerState.Preparing:
                case ServerState.Starting:
                    text = statusText.StartsWith("Updating", StringComparison.Ordinal) ? "Naimat Traders: updating…" : "Naimat Traders: starting…";
                    break;
                case ServerState.Waiting:
                    text = "Naimat Traders: starting again…";
                    break;
                case ServerState.Failed:
                    text = "Naimat Traders: stopped (see the log)";
                    break;
                case ServerState.Stopping:
                    text = "Naimat Traders: stopping…";
                    break;
                default:
                    text = AppSettings.AppName;
                    break;
            }
            tray.Text = text;
        }

        private void Notify(string title, string text, Action onClick)
        {
            balloonAction = onClick;
            tray.ShowBalloonTip(8000, title, text, ToolTipIcon.Info);
        }

        /// <summary>
        /// The installer runs `install-windows-app.cmd` again to pick up a newer
        /// launcher; after a pull, its sources are newer than this exe.
        /// </summary>
        private void WarnIfLauncherIsOutOfDate()
        {
            try
            {
                if (!Directory.Exists(settings.LauncherSourceDir)) return;
                DateTime built = File.GetLastWriteTimeUtc(settings.ExePath);
                foreach (string source in Directory.GetFiles(settings.LauncherSourceDir, "*.cs"))
                {
                    if (File.GetLastWriteTimeUtc(source) <= built.AddMinutes(1)) continue;
                    log.Note("The launcher's code is newer than this program: " + Path.GetFileName(source));
                    Notify("The Windows app has an update", "Run install-windows-app.cmd again to use it.", null);
                    return;
                }
            }
            catch (IOException)
            {
                // Only a reminder.
            }
        }

        // ---- plumbing ----------------------------------------------------------------

        /// <summary>Requests from another copy of the program: the taskbar, a shortcut, the installer.</summary>
        private void ListenForOtherCopies()
        {
            var listener = new Thread(delegate()
            {
                var handles = new WaitHandle[] { openSignal, restartSignal, stopSignal, quitSignal };
                while (true)
                {
                    int which = WaitHandle.WaitAny(handles);
                    if (which == 3) return;
                    if (which == 0) Post(RequestOpen);
                    else if (which == 1) Post(Restart);
                    else Post(StopAndExit);
                }
            });
            listener.IsBackground = true;
            listener.Start();
        }

        /// <summary>Runs on the UI thread, unless a newer start or a stop has replaced the one that asked.</summary>
        private void OnUi(int run, MethodInvoker action)
        {
            Post(delegate
            {
                if (run == generation) action();
            });
        }

        private void Post(MethodInvoker action)
        {
            try
            {
                ui.BeginInvoke(action);
            }
            catch (InvalidOperationException)
            {
                // The program is closing.
            }
        }

        private void OnSessionEnding(object sender, SessionEndingEventArgs e)
        {
            // Signing out or shutting down: ask the server to stop now. Windows will not wait long.
            ServerProcess current = server;
            server = null;
            generation++;
            if (current != null) current.Stop(TimeSpan.FromSeconds(5));
        }

        protected override void ExitThreadCore()
        {
            quitSignal.Set();
            retryTimer.Stop();
            tray.Visible = false;
            base.ExitThreadCore();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                // Whatever ended the message loop, the server does not outlive the program.
                builder.CancelRunning();
                ServerProcess current = server;
                server = null;
                if (current != null)
                {
                    current.Stop(StopGrace);
                    current.Dispose();
                }
                SystemEvents.SessionEnding -= OnSessionEnding;
                quitSignal.Set();
                retryTimer.Dispose();
                tray.Dispose();
                ui.Dispose();
            }
            base.Dispose(disposing);
        }

        private static Icon LoadIcon()
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("NaimatTraders.app.ico"))
            {
                return stream != null ? new Icon(stream) : SystemIcons.Application;
            }
        }
    }
}
