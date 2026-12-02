using System;
using System.IO;
using System.Threading;

namespace NaimatTraders
{
    /// <summary>
    /// Puts a finished build in place of the one being served. The new build is
    /// written beside the old one and only renamed in once it is complete, so a
    /// failed or interrupted build never leaves the shop without screens.
    /// </summary>
    internal static class DistSwap
    {
        public static void SwapIn(string next, string current)
        {
            string old = current + "-old";
            if (Directory.Exists(old)) Directory.Delete(old, true);

            bool hadCurrent = Directory.Exists(current);
            if (hadCurrent) Move(current, old);
            try
            {
                Move(next, current);
            }
            catch (Exception)
            {
                // Put the previous build back, so the app still opens.
                if (hadCurrent && !Directory.Exists(current)) Move(old, current);
                throw;
            }

            try
            {
                if (Directory.Exists(old)) Directory.Delete(old, true);
            }
            catch (Exception)
            {
                // Harmless: the next build removes it first.
            }
        }

        /// <summary>A rename, retried briefly: an antivirus scan or Explorer can hold a folder for a moment.</summary>
        private static void Move(string from, string to)
        {
            for (int attempt = 1; ; attempt++)
            {
                try
                {
                    Directory.Move(from, to);
                    return;
                }
                catch (IOException)
                {
                    if (attempt >= 10) throw;
                }
                catch (UnauthorizedAccessException)
                {
                    if (attempt >= 10) throw;
                }
                Thread.Sleep(300);
            }
        }
    }
}
