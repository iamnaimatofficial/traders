# One-click Windows app — implementation plan

> **For agentic workers:** built natively in the session (owner's standing choice: build after approval, tests per task, one full verification at the end, no review agents). Steps use checkbox (`- [ ]`) syntax.

**Goal:** `Naimat Traders.exe` (NT logo, tray icon) starts the API, which serves the production build of the screens at `http://localhost:<WEB_PORT>`, and opens it in an app window; one installer adds the icons and Start with Windows.

**Architecture:** three opt-in server settings (`WEB_APP_DIR`, `HOST`, `STOP_WHEN_STDIN_CLOSES`) let the API serve `client/dist` alone and be stopped through its stdin. A C# 5 WinForms tray program (compiled by the `csc.exe` that ships with Windows) builds what changed, runs `node --import tsx src/server.ts`, watches it, and drives the browser window.

**Tech stack:** Express 4, Vitest + supertest (server); C# 5 / .NET Framework 4.8 WinForms, a plain C# test runner (launcher); cmd for the installer.

**Spec:** `docs/superpowers/specs/2026-12-02-windows-app-design.md`

## Global constraints

- C# 5 only (csc 4.8): no `$"…"`, `?.`, `nameof`, `=>` members, auto-property initialisers, `when` filters.
- No new npm dependencies. Nothing to download for the launcher.
- Server settings are opt-in: with none set, `npm run dev`, tests and deployments behave exactly as before (the existing "does not serve the SPA" wiring test must still pass).
- The app address is `http://localhost:<WEB_PORT>` (default 5180), resolved like `client/vite.config.ts` does: process env, then `client/.env*`, then the root `.env*`.
- Logs in `logs/` (git-ignored), compiled output in `windows-app/bin/` (to be git-ignored).
- No commit: on 2 Dec the owner asked for this work to be left uncommitted on `master` after the tests.

## Review focus

1. A second launcher started while the first is still starting must not start a second server.
2. An old `npm run dev` (.bat) holding port 5180 must give a clear message, not a silent failure or a page from the wrong server.
3. A failed screen build must leave the previous `client/dist` serving.
4. Unknown `/api/*` paths must stay JSON 404 when the SPA fallback is on.
5. The inline theme script must run under the CSP (index.html built with CRLF or LF).

---

### Task 1: The API serves the built web app, binds a host, and stops when stdin closes

**Files:**
- Create: `server/src/middleware/web-app.ts`, `server/src/utils/stdin-close.ts`
- Modify: `server/src/config/env.ts` (HOST, WEB_APP_DIR → `WEB_APP_ROOT`, STOP_WHEN_STDIN_CLOSES), `server/src/app.ts` (`createApp(options?: { webAppDir?: string })`, mount after `/api`, before the 404), `server/src/server.ts` (listen on HOST, stop on stdin close)
- Test: `server/tests/unit/web-app.test.ts`, `server/tests/unit/stdin-close.test.ts`, `server/tests/unit/app-wiring.test.ts`

**Interfaces:**
- Produces: `webApp(root: string): Router`; `contentSecurityPolicy(html: string): string`; `onStdinClose(stream: Readable, onClosed: () => void): void`; env `HOST?`, `WEB_APP_ROOT?`, `STOP_WHEN_STDIN_CLOSES: boolean`.

- [ ] Write the tests: `/`, a client route and `/index.html` answer `index.html` with `Cache-Control: no-cache`, `X-Frame-Options: DENY`, the Permissions-Policy and a CSP holding `'sha256-…'` of the inline script (hashed after CRLF→LF); `/assets/x.js` answers with `public, max-age=31536000, immutable`; a missing asset is 404 and not HTML; `/sw.js` is `no-cache`; `/api/…` and `/uploads/…` never get HTML; POST to a client route is not HTML; a rewritten `index.html` is served without a restart; a directory without `index.html` throws a message naming the directory. `onStdinClose` fires once on end, close or error. `createApp({ webAppDir })` keeps the JSON 404 for `/api/not-a-real-route`.
- [ ] Run them and watch them fail.
- [ ] Implement; run `npx vitest run tests/unit/web-app.test.ts tests/unit/stdin-close.test.ts tests/unit/app-wiring.test.ts` → pass.

### Task 2: The NT icon

**Files:** Create `windows-app/make-icon.mjs` (uses the server's `@napi-rs/canvas`), output `windows-app/app.ico` from `client/public/web-app-manifest-512x512.png`: 16, 20, 24, 32, 40, 48, 64 as 32-bit DIBs and 256 as PNG.

- [ ] Generate, then check the header lists the eight sizes and the 256 entry starts with the PNG signature.

### Task 3: Launcher logic, with a C# test runner

**Files:**
- Create in `windows-app/src/`: `EnvFile.cs` (parse `.env`), `AppSettings.cs` (paths, `ResolveWebPort`), `Fingerprint.cs` (client inputs: path, size, mtime; skips `node_modules` except `.package-lock.json`, `dist*`, `coverage`, `.vite`), `BrowserCommand.cs` (`ParseExecutable`, `IsChromium`), `AppLog.cs` (`StripAnsi`, daily file, 14-day retention), `Backoff.cs` (2, 5, 10, 20, 30 s…), `AppWindow.cs` (`IsAppWindowTitle`), `DistSwap.cs` (`SwapIn(next, current)`).
- Create: `windows-app/tests/LauncherTests.cs`, `windows-app/test.cmd` (compiles src + tests with `/main:NaimatTraders.Tests.TestRunner`, runs them).

- [ ] Write the tests, compile, watch them fail; implement; `windows-app\test.cmd` → all pass.

### Task 4: Launcher runtime

**Files:** `windows-app/src/Program.cs` (single instance: `Local\NaimatTraders.Launcher` mutex, named events Open/Restart/Stop, `AllowSetForegroundWindow` before signalling), `ServerProcess.cs` (node with redirected stdin/stdout/stderr, UTF-8, stop = close stdin then kill after 15 s), `Builder.cs` (port check on 127.0.0.1 and ::1, `prisma generate` with `server\node_modules\.bin` on PATH, `vite build --outDir dist-next` with `NODE_ENV=production`, fingerprint stamp `client/dist/.launcher-build`), `TrayApp.cs` (state machine, health poll, crash backoff, menu, balloon, launcher-source-newer note), `Splash.cs`, `StartupEntry.cs` (HKCU Run), `Shortcuts.cs` (WScript.Shell via reflection; finds Startup items pointing at the .bat).

- [ ] Compile with `windows-app\build.cmd`; covered end to end in Task 6.

### Task 5: Installer and docs

**Files:** Create `install-windows-app.cmd` (root), `windows-app/build.cmd`, `docs/WINDOWS_APP.md`; modify `.gitignore` (`windows-app/bin/`), `README.md` (link).

### Task 6: Verify on this PC

- [ ] Server: unit suite, the integration suite once, typecheck, lint.
- [ ] Launcher: `windows-app\test.cmd`; then real runs against the local database: first start builds and opens the window; a second start brings it forward; `--restart` comes back with a new server process; killing node restarts it; `--stop` stops gracefully ("Shutting down" in the log) and frees the port; port 5180 held by another program shows the message; a client file change triggers "Updating…"; Start with Windows on then off leaves the registry as it was. Browser console clear of CSP errors on the main screens.
- [ ] Stop everything started; leave the change uncommitted.
