# Staff map and simple location: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Nothing is committed: the owner commits.

**Goal:** The office sees every booker on one map; the phone app asks for location once, takes no order without it, and opens on a coloured dashboard.

**Asked for by the owner, 26 December 2026:**
1. No new order in the app while location is not allowed.
2. No complicated settings: the person allows location and sees where they are.
3. The admin sees all users' positions on a map, full screen on a mobile.
4. A better dashboard: figures in different colours, and an order summary.

**Repos:** the POS (`Documents/client`: `server`, `client`) and the app (`Documents/field`).

## Decisions

- **"Location allowed"** means the phone's location is on and the app has *precise* location. "While using the app" is enough: tracking runs as a foreground service with a notification, which Android allows without "Allow all the time".
- **"Allow all the time" is no longer asked for**, and leaves the app's manifest. Cost: after a phone restart, tracking carries on when the app is next opened, not before. Opening the app resumes an open day by itself.
- **Notifications** are asked for once and never block the day.
- **Orders carry a position whenever location is allowed**, also before the day is started. It is read once, at the moment the order is sent.
- **Changing an order already sent** is not blocked. Only new orders are.
- **New permission `staff.locate`** ("See staff on the map"). Only Administrator gets it; the owner can give it to others under Roles.
- **The office sees working days only.** After End day the last position of that day stays with "Day ended"; nothing is read outside a day except an order's own position.
- **Map:** MapLibre with OpenFreeMap, as in the app. Free, no key. The page policy gains that one address.
- The existing web dashboard is left as it is. The coloured office figures sit on the new map page.

## Global constraints

- App in JavaScript, POS in TypeScript. Existing navy look, light and dark.
- PostgreSQL on 5432 is never touched. Tests use 127.0.0.1:5499.
- Money is added up on the server, never in the browser.
- No made-up positions: somebody without one is listed, not pinned.

## Review focus

- A day left open and forgotten: not "working" after 16 hours.
- An open day whose phone went quiet: says so, with the time of the last position.
- Location switched off between opening the cart and tapping Send: refused, and the cart is kept.
- A booker, or staff without the permission, asking for somebody's day: refused.
- No map (no internet, or no WebGL): the staff list still works.

## Task 1: Server, staff positions

**Files:** create `server/src/modules/gps/staff.service.ts`, `server/prisma/migrations/20261226000000_staff_locate/migration.sql`, `server/tests/integration/gps-staff.test.ts`; modify `gps.routes.ts`, `gps.controller.ts`, `gps.schema.ts`, `gps.rules.ts`, `tracking.service.ts`, `roles/permissions.ts`, `docs/FIELD-APP-API.md`.

**Produces:**
- `GET /api/gps/staff` → `{ date, serverTime, totals: { working, orders, total, cashReceived, visits }, staff: StaffMember[] }`
- `StaffMember = { userId, name, state, startedAt, endedAt, last, orders, total, cashReceived, visits, visiting }`; `state` is `WORKING | SILENT | ENDED | NOT_STARTED`; `last` is `{ latitude, longitude, accuracy, recordedAt, battery, mocked } | null`; `visiting` is `{ customerName, since } | null`.
- `GET /api/gps/staff/:id/day?date=YYYY-MM-DD` → `{ userId, name, date, distanceMetres, sessions, points, visits, orders }`; visits and orders carry their position when they have one.
- `staffState(day, lastAt, now)` in `gps.rules.ts`. `SILENT` after 10 minutes without a position (`GPS.GAP_MS`).

- [ ] Unit tests for `staffState`: not started, working, silent, ended, forgotten past 16 hours.
- [ ] Integration tests: 403 for a booker and for staff, 401 signed out; every active booker listed, not only those with a day; last position; day figures match `/bookings/summary`'s rule (rejected and expired left out); another day's orders left out; one person's day with visit names off their route; 404 for an unknown person.
- [ ] Watch them fail, implement, watch them pass.

## Task 2: Web, the map page

**Files:** create `client/src/features/staff-map/{staff-map.api.ts,staff-map-page.tsx,staff-panel.tsx,staff-day.tsx,staff-figures.tsx,map-canvas.tsx,staff-map-page.test.tsx}`; modify `routes.tsx`, `nav-model.ts`, `auth/permissions.ts`, `vercel.json`, `docker/app-body.conf`, `deploy/nginx/naimat-traders.conf`, `package.json`.

- `/staff-map`, in the menu as "Staff map". Refreshes every 30 seconds while it is in front.
- Desktop: figures and staff on the left, map on the right, filling the window.
- Mobile: the map fills the screen under the header; figures float on top; the staff list is a panel at the bottom that opens on a tap.
- Pins carry initials, coloured by state: green working, amber silent, grey ended. The word is always written beside the colour.
- Choosing a person moves the map to them and shows their route, visits, orders and distance for a day; earlier days can be chosen.
- The map library loads only on this page.

- [ ] Tests with the map replaced by a stand-in: list, states, figures, choosing a person, no permission, server error, nobody working.
- [ ] Page policy test: the map's address is allowed in `connect-src`, and `script-src` is unchanged.

## Task 3: App, location once

**Files:** modify `src/core/status.js`, `src/phone/{tracking,actions,live}.js`, `src/ui/{day-flow,MapBox}.js`, `src/screens/{LocationInfo,Gps,NewOrder,Cart,Home,Profile}Screen.js`, `app.json`; create `src/ui/AskLocation.js`; tests in `tests/status.test.js`.

- `locationNeed({ servicesOn, permission })` → `null | 'off' | 'none' | 'approximate'`.
- `AskLocation`: one icon, two sentences, one button. The button shows Android's own question; when Android will not ask again it opens the app's settings; when location is off it opens location settings. It goes away by itself once location is allowed.
- New Order and its cart show `AskLocation` while there is a need. Send checks the phone again at that moment.
- GPS tab: the map fills the screen with "you are here", also before the day starts; a small panel at the bottom holds the state, the time, today's distance and one button. At most one problem is shown, with one button.
- Opening the app with an open day and stopped tracking resumes it.

- [ ] Unit tests for `locationNeed` and for the one-problem rule, seen failing first.

## Task 4: App, the dashboard

**Files:** modify `src/screens/HomeScreen.js`, `src/ui/{theme,parts}.js`; create `src/core/dashboard.js`, `tests/dashboard.test.js`.

- A navy card: booked today, with the tracking state.
- Six coloured figures: orders (indigo), confirmed (green), waiting (amber), cash received (teal), left on credit (red), shops visited (violet). Each opens its list.
- Order summary: a bar of confirmed, waiting and not accepted; what was sold by unit; the last three orders with their state; "See all".
- Orders still on the phone are said separately, as now.

- [ ] Unit test for the bar's parts: they add up to the whole, and none for a day without orders.

## Task 5: Prove it

- [ ] Server: whole suite on 5499, lint, typecheck. Web: suite, lint, typecheck, build. App: `npm test`, `npm run check-pos`.
- [ ] Look at the web page in the browser, desktop and mobile, light and dark, against the test POS with sample days; look at the app's screens in the browser harness.
- [ ] One fresh reviewer over all changes; fix what matters.
- [ ] Build `naimat-field-0.3.0.apk`.

Not provable here: tracking on a real phone. It stays "not tested" until it is.
