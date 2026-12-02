# One-click Windows app — design

Date: 2 Dec 2026. Approved by the owner on 2 Dec ("Yes, start setup"), after the 54 stale tests and the request limit were fixed first.

## Why

The shop opens the app with `naimat-traders-sales-app.bat`, which runs `npm run dev`: two development programs in a black window. The screens arrive as hundreds of separate, unoptimised files and React runs in its slow checking mode. The owner wants it to behave like PC software: one click, the NT logo, pinned to the taskbar, started with Windows, everything working.

## Goals

- One program, `Naimat Traders.exe` with the NT logo, starts everything and opens the app in its own window. A second click brings the open window to the front.
- The fast (production) build of the screens, served by the API itself at the address the shop already uses (`http://localhost:5180`, or the `WEB_PORT` in `.env`), so the sign-in, sales saved offline and settings carry over.
- An NT icon next to the clock: Open, Restart, Show log, Start with Windows, Stop and close.
- Closing the app window does not stop the server, so WhatsApp keeps sending. A server that crashes restarts by itself.
- After new code is pulled, the next start (or Restart) rebuilds the screens first and says "Updating…". A failed build keeps the previous version running.
- `install-windows-app.cmd`, double-clicked once: builds the program with the C# compiler Windows already has, adds Desktop and Start menu icons, turns Start with Windows on, and opens the app.

## Non-goals

- A Windows service: it needs admin rights and an extra download, and it shows no icon.
- Use from other devices on the shop network: the app stays on this PC only, as it is today.
- Running `npm install` or database migrations on start. Both stay manual, as with the .bat (`npm run setup`, `npm run db:deploy`).
- Any change to the server deployments (Nginx, Vercel, Docker).

## Anti-goals

- Sales saved offline must never be stranded: same address, same browser.
- No black console window.
- No two servers fighting over the port (for example the old .bat still in Startup).

## Constraints found

- `NODE_ENV=production` refuses plain http (`assertProductionSafety`), so the server keeps its current mode; only the screens switch to the production build.
- The offline outbox lives in the browser's storage for one address. The launcher keeps `http://localhost:<WEB_PORT>` and opens the user's default browser.
- `csc.exe` 4.8 ships with Windows and compiles C# 5 only: no `$"…"`, `?.`, `nameof` or expression-bodied members.
- `npm run dev` already regenerates the database client on every start (owner's fix 111f8ca, under a second); the launcher does the same.
- The production Nginx and Vercel configs set the page's security headers (CSP); the API itself never served HTML before.

## Approaches

1. **Picked: the API serves the built screens, and a small C# tray program starts it** and opens the default browser in app mode (no address bar). Nothing to download, same address and storage, one process.
2. An Electron or WebView2 shell: its own window and icon, but a large download (Electron) or extra DLLs (WebView2), and its storage is separate from the browser's, so offline sales made in the browser would be left behind.
3. A Windows service (NSSM or node-windows): starts before sign-in, but needs admin rights and a download, and shows nothing.
4. Keep the .bat and swap Vite's dev server for `vite preview`: still two programs and a black window, no tray, no restart.

## Design

### Server (all opt-in by environment, so `npm run dev` and the deployments are unchanged)

- `WEB_APP_DIR`: when set, the API serves the built web app from it. `/assets/*` is cached for a year (`immutable`); every other file is `no-cache`; any other GET outside `/api` and `/uploads` gets `index.html` (`no-cache`) with the production page headers: the Nginx CSP plus the SHA-256 of each inline script in `index.html` (so the theme boot script runs), `X-Frame-Options: DENY` and the Permissions-Policy. Unknown `/api` paths keep their JSON 404. A missing `index.html` refuses the start with a clear message.
- `HOST`: the bind address. The launcher uses `127.0.0.1`.
- `STOP_WHEN_STDIN_CLOSES=true`: the server shuts down gracefully when its standard input closes. That is how the launcher stops it (Windows has no SIGTERM for a windowless child), and why the server never outlives the launcher, even when the launcher is killed.

### Launcher (`windows-app/`, C# 5 WinForms, tray only)

- One running copy. Starting it again (shortcut, taskbar, Start with Windows) asks the running copy to open the window.
- Start: check the port is free → `prisma generate` → rebuild the screens if any file under `client/` changed since the last build (built into `client/dist-next`, swapped in only on success) → `node --import tsx src/server.ts` in `server/` with `PORT=<WEB_PORT>`, `HOST=127.0.0.1`, `WEB_APP_DIR`, `TRUST_PROXY_HOPS=0`, `APP_ORIGIN=http://localhost:<WEB_PORT>`, `STOP_WHEN_STDIN_CLOSES=true`, `NO_COLOR=1` → wait for `/api/health/live` → open the window.
- Window: the default browser with `--app` when it is Chromium-based (Chrome, Edge, Brave, Vivaldi, Chromium); otherwise the default browser normally, which keeps that browser's saved data. An open app window is brought to the front instead of opening another.
- Crash: restart after 2, 5, 10, 20, then every 30 seconds, with one tray message. Five failed attempts on a start the user is watching show the error with Show log and Try again.
- Log: `logs/app-YYYY-MM-DD.log` in the repository (already git-ignored), colours stripped, 14 days kept. Show log opens it in Notepad.
- Start with Windows: `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value `Naimat Traders`.
- A small window with the logo shows "Starting…" or "Updating the app…" while the user waits, and errors with Show log / Try again.
- Command line: none (open), `--startup`, `--restart`, `--stop`, `--install`, `--uninstall`.

### Install

`install-windows-app.cmd` at the repository root: checks Node, runs `npm run setup` if packages are missing, stops a running launcher, compiles `windows-app/bin/Naimat Traders.exe` with `windows-app/app.ico` (made from `client/public/web-app-manifest-512x512.png`), then runs `--install`: Desktop and Start menu shortcuts, Start with Windows on, an offer to remove an old Startup entry for the .bat, and the app opens. Windows does not let a program pin itself, so the owner right-clicks the icon and chooses Pin to taskbar.

## Left to the builder (my calls)

- The file split of the C# code and the look of the small start window.
- A plain C# test runner for the launcher's logic (no test framework ships with Windows).
- The launcher shows a tray note when its own source is newer than the exe, asking to run the installer again.

## Found while building

- `prisma generate` (7.10) asks "Install Prisma's agent skills?" and waits 30 seconds for an answer when no one can give one. The launcher passes `--no-hints` and closes the input of every build step, so no question can hold up a start.
- When the launcher is killed, the server's shutdown completes, but the logger's final flush to the now-dead log pipe throws after 10 seconds, and a throwing exit listener abandons `process.exit()`: the server process stayed up, idle, until reboot. `utils/exit-process.ts` now ends the process in that case.
- The server's pretty log printed UTC times beside the launcher's local ones in the same file; it now uses the PC's clock (`SYS:HH:MM:ss`), in `npm run dev` too.
- Edge writes its name in window titles with a zero-width space and a space ("Microsoft​ Edge"), which the app-window check allows for.
