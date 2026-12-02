/**
 * Ends the process, even when an 'exit' listener throws.
 *
 * Node runs the 'exit' listeners inside process.exit(), and one that throws
 * abandons the exit: the process stays up, idle, until someone ends it. The
 * logger's final flush does exactly that when nobody reads its output any more
 * (the Windows app was killed and took the other end of the log pipe with it):
 * it waits ten seconds for a reader, then throws. By then the shutdown has
 * already closed the port and the database, so ending matters more than those
 * last log lines.
 */
export function exitProcess(
  code: number,
  exit: (code: number) => void = (exitCode) => process.exit(exitCode),
  kill: () => void = () => process.kill(process.pid, 'SIGKILL'),
): void {
  try {
    exit(code);
  } catch {
    // Falls through to the kill.
  }
  // Reached only when the exit above was abandoned.
  kill();
}
