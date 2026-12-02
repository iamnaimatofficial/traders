using System;

namespace NaimatTraders
{
    /// <summary>
    /// How long to wait before starting the server again after it stopped on its
    /// own. Quick at first, for a one-off crash; then every half minute, for a
    /// cause that takes time to clear (PostgreSQL still starting after Windows does).
    /// </summary>
    internal static class Backoff
    {
        private static readonly int[] Seconds = { 2, 5, 10, 20, 30 };

        /// <summary>The wait before the next try, given how many tries in a row have already failed (0 for the first).</summary>
        public static TimeSpan Delay(int failuresSoFar)
        {
            int index = Math.Max(0, Math.Min(failuresSoFar, Seconds.Length - 1));
            return TimeSpan.FromSeconds(Seconds[index]);
        }
    }
}
