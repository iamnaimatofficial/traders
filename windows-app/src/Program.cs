using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace NaimatTraders
{
    /// <summary>
    /// Naimat Traders.exe. One copy runs at a time; starting it again (the
    /// taskbar, a shortcut, Start with Windows) hands the request to the copy
    /// that is already running.
    ///
    ///   (no argument)  start if needed, and open the app's window
    ///   --startup      the same, from Start with Windows
    ///   --restart      restart the server (rebuilding the screens if they changed)
    ///   --stop         stop the server and close the program
    ///   --install      add the Desktop and Start menu icons, start with Windows, then open
    ///   --uninstall    remove the icons and the Startup entry
    /// </summary>
    internal static class Program
    {
        private const string MutexName = @"Local\NaimatTraders.Launcher";
        private const string OpenSignalName = @"Local\NaimatTraders.Launcher.Open";
        private const string RestartSignalName = @"Local\NaimatTraders.Launcher.Restart";
        private const string StopSignalName = @"Local\NaimatTraders.Launcher.Stop";

        [STAThread]
        private static int Main(string[] args)
        {
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string command = args.Length > 0 ? args[0].Trim().ToLowerInvariant() : "--open";

            AppSettings settings;
            try
            {
                settings = AppSettings.Load(Application.ExecutablePath);
            }
            catch (Exception error)
            {
                MessageBox.Show(error.Message, AppSettings.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }

            // Created or opened by every copy, so a request sent before the running
            // copy listens is kept until it does.
            using (var open = new EventWaitHandle(false, EventResetMode.AutoReset, OpenSignalName))
            using (var restart = new EventWaitHandle(false, EventResetMode.AutoReset, RestartSignalName))
            using (var stop = new EventWaitHandle(false, EventResetMode.AutoReset, StopSignalName))
            using (var mutex = new Mutex(false, MutexName))
            {
                if (!TryAcquire(mutex)) return HandOver(command, settings, mutex, open, restart, stop);

                try
                {
                    // Requests from before this copy existed were meant for one that is gone.
                    open.Reset();
                    restart.Reset();
                    stop.Reset();

                    if (command == "--stop") return 0;
                    if (command == "--uninstall") return Setup.Uninstall(settings);

                    bool installed = command == "--install" && Setup.Install(settings);
                    using (var app = new TrayApp(settings, installed, open, restart, stop))
                    {
                        Application.Run(app);
                    }
                    return 0;
                }
                finally
                {
                    mutex.ReleaseMutex();
                }
            }
        }

        private static bool TryAcquire(Mutex mutex)
        {
            try
            {
                return mutex.WaitOne(0);
            }
            catch (AbandonedMutexException)
            {
                // The previous copy ended without letting go; this one owns it now.
                return true;
            }
        }

        private static int HandOver(string command, AppSettings settings, Mutex mutex, EventWaitHandle open, EventWaitHandle restart, EventWaitHandle stop)
        {
            // This copy holds the user's click. Passing it on is what lets the running
            // copy bring its window to the front; Windows refuses that to a program in the background.
            AllowSetForegroundWindow(AsfwAny);

            bool stopping = command == "--stop" || command == "--uninstall";
            if (command == "--restart") restart.Set();
            else if (stopping) stop.Set();
            else open.Set();
            if (!stopping) return 0;

            // Wait until the running copy has stopped the server and gone, so the
            // installer can replace the program and the uninstaller can clean up after it.
            bool gone;
            try
            {
                gone = mutex.WaitOne(TimeSpan.FromSeconds(45));
            }
            catch (AbandonedMutexException)
            {
                gone = true;
            }
            if (!gone) return 1;

            try
            {
                return command == "--uninstall" ? Setup.Uninstall(settings) : 0;
            }
            finally
            {
                mutex.ReleaseMutex();
            }
        }

        private const int AsfwAny = -1;

        [DllImport("user32.dll")]
        private static extern bool AllowSetForegroundWindow(int processId);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();
    }
}
