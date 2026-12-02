# The Windows app

On the shop's PC, Naimat Traders runs as a normal Windows program: one icon starts everything, the app opens in its own window, and it can start with Windows. It replaces `naimat-traders-sales-app.bat` for daily use (the .bat stays, for development).

## Install

1. Double-click **`install-windows-app.cmd`** in the Naimat Traders folder.
2. The app opens by itself. The first start prepares the screens and takes about a minute; later starts take a few seconds.
3. To pin it: right-click **Naimat Traders** on the Desktop and choose **Pin to taskbar**. Windows does not let a program pin itself.

The installer needs Node.js and the database settings (`server\.env`) that `npm run dev` already uses. It installs the packages if they are missing, builds `windows-app\bin\Naimat Traders.exe` with the C# compiler that ships with Windows (nothing is downloaded), adds Desktop and Start menu icons, and turns on Start with Windows. If the old .bat is in Windows Startup, it offers to take it out, since both use the same address and only one of them could start.

## Every day

Click the icon. If the app is already open, its window comes to the front instead of a second one opening.

The NT icon next to the clock is the program itself. Left-click it to open the app; right-click it for:

| Item | What it does |
|---|---|
| Open Naimat Traders | Opens the app's window, or brings it to the front. |
| Restart | Restarts the server. Rebuilds the screens first if the code changed. |
| Show log | Opens today's log in Notepad. |
| Start with Windows | Ticked: the app starts when you sign in to Windows. |
| Stop and close | Stops the server and removes the icon. |

Closing the app's window does not stop the server, so WhatsApp reminders and thank-yous keep going. If the server stops by itself, it is started again within seconds, and the icon says so once.

The app opens at the address the shop has always used, `http://localhost:5180` (or `WEB_PORT` from `.env`), in your default browser as an app window. Your sign-in and any sales saved offline are kept, because both live in that browser for that address. With Firefox as the default browser, the app opens as a normal Firefox window, since Firefox has no app windows.

## After an update

After `git pull`:

- **Restart** from the icon. The screens are rebuilt (the small window says "Updating the app…") and the server restarts. If the app's window is open, press F5 in it to load the new version. If the rebuild fails, the previous version keeps running and the log says why.
- If the update added packages (`package-lock.json` changed), run `npm run setup` first.
- If it added database changes, run `npm run db:deploy` first, as before.
- If the icon says "The Windows app has an update", run `install-windows-app.cmd` again.

## When something is wrong

| What you see | What to do |
|---|---|
| "Port 5180 is already in use" | The old window from `naimat-traders-sales-app.bat` is still open. Close it, then click Try again. |
| "Node.js was not found" | Install Node.js LTS from nodejs.org, then click Try again. |
| "could not start after 5 tries" | Click Show log. A database that is not running is the usual cause: start PostgreSQL, then Try again. |
| The window does not open | Open `http://localhost:5180` in the browser yourself. |

Logs are in the `logs` folder, one file a day (`app-YYYY-MM-DD.log`), kept for 14 days.

## Development

`npm run dev` (or the .bat) still works and is what to use while changing the code. It needs the same port, so close the Windows app first (Stop and close), and start it again afterwards.

## Remove

```bat
"windows-app\bin\Naimat Traders.exe" --uninstall
```

This stops the app and removes the Desktop and Start menu icons and the Startup entry. The folder and the shop's data are untouched. Unpin a taskbar icon by right-clicking it.

## How it works

- `windows-app\src` is the program (C# 5, for the compiler in .NET Framework 4.8). `windows-app\build.cmd` compiles it; `windows-app\test.cmd` runs its tests. `windows-app\app.ico` is made from the web app's logo by `node windows-app/make-icon.mjs`.
- The program runs the API the way `npm run dev` does (`node --import tsx src/server.ts` in `server\`, after `prisma generate`), without the file watcher, and with these settings:
  - `WEB_APP_DIR`: the API serves the built screens (`client\dist`) itself, with the same caching and page security headers as the production Nginx site (`deploy/nginx/naimat-traders.conf`).
  - `HOST=127.0.0.1`: reachable from this PC only.
  - `PORT` and `APP_ORIGIN`: the shop's usual address.
  - `TRUST_PROXY_HOPS=0`: no proxy in front any more.
  - `STOP_WHEN_STDIN_CLOSES=true`: the program stops the server by closing its input, and the server stops by itself if the program is ever killed.
- The screens are rebuilt with `vite build` (production mode) when any file under `client\` changed since the last build. The new build is written to `client\dist-next` and swapped in only once it is complete.
- The server's own `NODE_ENV` is not changed: in production mode it refuses plain http, which is right for a server on the internet and wrong for one that only this PC can reach.
