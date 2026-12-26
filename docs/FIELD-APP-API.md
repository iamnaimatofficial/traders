# Field app API

The server side of the order bookers' Android app: working days, route points, customer visits,
customer locations and where orders were taken. The code is in `server/src/modules/gps/`.

Taking orders is **not** here. The app books orders through `POST /api/bookings`, the same as the web app.

## Rules for every endpoint

- Address: `/api/gps/...`. Success is `{ data }`; failure is `{ error: { code, message, details? } }`.
- Needs a signed-in user whose role holds `orders.book`. Otherwise 401 or 403. The two under "The office" need `staff.locate` instead.
- The user is always the signed-in one. A user ID in the request is ignored.
- Another person's day, visit or order answers 404. So does saving a location for a customer off the booker's route.
- Times are full ISO dates with a zone. A time in the future is recorded as now, except on a route point, which is refused for the moment.
- Coordinates, accuracy and distances are numbers. Distances are whole metres.
- Sending anything a second time is safe. Days, points, visits and orders are known by an ID made on the phone; a
  customer location is known by its position.

### What the phone should do with an answer

| Answer | Do |
|---|---|
| 200, 201 | Remove the item from the queue |
| No answer, 429, 500 and above | Keep it, wait, try again |
| 401 | Keep everything, ask the person to sign in |
| 404 for an item whose day, visit or order is still in the queue | Send that one first, then try again |
| 400, 403, 404, 409, 413, 422 | Keep it, mark it "Needs attention", show the message. Never delete it silently |

Send in this order: the day's start, its points and visits, its end, and only then the next day. Send an order before its
position. The server copes with days arriving in the wrong order, but this keeps the office's picture right meanwhile.

Drop an order's position on 404 once the order itself is no longer in the queue: the office has cleared the order.

### The phone's clock

Start and batch answers carry `serverTime`. If the phone is online and more than 5 minutes away from it, the app must ask
the person to correct the clock before a day can start, and warn during one. The server does not shift times itself: a GPS
time comes from the satellites and may be right while the phone's own clock is wrong.

## Working day

### `POST /session/start`

`{ clientId, startedAt, deviceModel?, appVersion? }` → 201, or 200 for a repeat:
`{ session: { id, clientId, startedAt, endedAt, endReason }, serverTime }`

A person has one open day. Starting another closes the open one at its last known point, with `endReason: "REPLACED"`.
That is only what was known: its late points are still taken, up to the start of the next day or 16 hours, and its real end
still counts. An older day that arrives after a newer one is stored as `REPLACED` and does not disturb the newer one.
A `clientId` used by another account answers 409.

### `POST /session/end`

`{ clientId, endedAt }` → 200, the same shape, with `endReason: "USER"`. A second end changes nothing. 404 if the day is not known.

### `POST /location/batch`

`{ sessionClientId, points: [{ id, latitude, longitude, accuracy, recordedAt, speed?, heading?, altitude?, battery?, mocked? }] }`

1 to 200 points → 200 `{ saved: [id], repeated: [id], refused: [{ id, reason }], serverTime }`

Remove saved and repeated points from the queue. A refused point never holds up the others. Only a missing or invalid `id`,
a missing `sessionClientId`, or the wrong number of points fails the whole request (422). 404 if the day is not known.

| Reason | Meaning | The phone should |
|---|---|---|
| `BAD_COORDINATES` | Not a place, not a number, or exactly 0,0 | Drop it |
| `POOR_ACCURACY` | Worse than 100 m, or not known | Drop it |
| `BAD_TIME` | The time cannot be read | Drop it |
| `FUTURE_TIME` | More than 5 minutes ahead of the server | Keep it and send it again later. The clock is wrong: warn |
| `TOO_OLD` | More than 7 days old | Set it aside and show the count |
| `OUTSIDE_SESSION` | Before the start, after the end, or more than 16 hours after the start (a minute's grace at each end) | Set it aside and show the count |

An optional reading that makes no sense is stored as empty; the point is kept.

### `GET /my-location`

The last recorded point `{ latitude, longitude, accuracy, recordedAt }`, or `null`.

### `GET /my-history?date=YYYY-MM-DD`

`{ date, distanceMetres, sessions: [{ …session, gaps: [{ from, to }] }], points, visits }`

The date is the shop's. A day belongs to the date it started on, a visit to the date of its check-in. A gap is more than
10 minutes without a point, counting from the start and to the end of a day that has ended; it adds no distance and must be shown as a gap, not joined with a line.

## Visits

### `POST /customer-visit/check-in`

`{ clientId, customerId, sessionClientId?, checkInAt, position?: { latitude, longitude, accuracy } }` → 201, or 200 for a repeat:
`{ id, clientId, customer: { id, name }, checkInAt, checkOutAt, place, distanceMetres, noOrderReason, noOrderNote, orderRequestIds }`

| `place` | Meaning |
|---|---|
| `AT_SHOP` | Within 100 m of the saved location, plus the GPS error |
| `AWAY` | Further than that |
| `NO_SAVED_LOCATION` | The customer has none yet |
| `NO_POSITION` | The phone had no position, or one vaguer than 100 m |
| `NOT_ON_ROUTE` | The customer had left the booker's route by the time the visit arrived. It is kept, with no distance |

`customer.name` is null while the customer is not on the booker's route. 404 if the customer does not exist, 409 if the
`clientId` was used by another account. Checking in at the shop with 50 m or better renews the location's `lastVerifiedAt`.

Only this endpoint makes a visit. Route points never do. The app allows one open visit at a time; the server does not
refuse a second, because that could lose a real visit that waited offline.

### `POST /customer-visit/check-out`

`{ clientId, checkOutAt, position?, orderRequestIds?, noOrderReason?, noOrderNote? }` → 200, the visit.

Exactly one of `orderRequestIds` (each order's `clientRequestId`) or `noOrderReason`: `ENOUGH_STOCK`, `OWNER_ABSENT`,
`SHOP_CLOSED`, `PAYMENT_ISSUE`, `PRICE_TOO_HIGH`, `OTHER` (which needs `noOrderNote`). Otherwise 422. The orders may still be
waiting on the phone. A second check-out changes nothing. 404 if the visit is not known.

## Customer locations

### `GET /customer-locations`

`[{ customerId, latitude, longitude, accuracy, source, capturedAt, lastVerifiedAt }]` for the booker's own routes.

### `PUT /customers/:id/location`

`{ latitude, longitude, accuracy, source: "GPS" | "MAP", capturedAt, replaces? }` → 200, the location.

- A `GPS` position needs an accuracy of 100 m or better. A `MAP` pin needs none.
- If the customer already has a location, the answer is 409 with it in `details.current`. Show both, ask the person, and
  send again with `replaces` set to that location's `capturedAt`. If it changed in between, the answer is 409 again.
- 404 if the customer is not on the booker's route. 422 for an impossible or vague position.
- The old location is kept in `CustomerLocationHistory`. Nothing else about the customer changes.

## Orders

### `POST /order-location`

`{ clientRequestId, latitude, longitude, accuracy, recordedAt }` → 200 `{ saved }`

Send it after the order itself was accepted. The first position stands; `saved` is false for a repeat.
404 if the order is not known, 422 for an impossible position or one vaguer than 100 m.

The app sends it for every order taken while location is allowed, also when the person has not started their day.

## The office

For the web POS's staff map. Both need `staff.locate`, which only an Administrator has until it is given to another role.

### `GET /staff`

→ `{ date, serverTime, totals: { working, orders, total, cashReceived, visits }, staff: [...] }`, for the shop's today.

Each person: `{ userId, name, state, startedAt, endedAt, last, orders, total, cashReceived, visits, visiting }`.
- `state` is `NOT_STARTED`, `WORKING`, `SILENT` (a day is open, but no position for over 10 minutes) or `ENDED`.
- `last` is the latest position of that working day, with `battery` and `mocked` (Android said another app supplied it), or null.
- `visiting` is `{ customerName, since }` while they are checked in somewhere.
- Orders the office rejected or that expired are not counted, as on the order list.
- Active order bookers are always listed. Anybody else is listed on a day they worked or took an order.

### `GET /staff/:id/day?date=YYYY-MM-DD`

→ `{ userId, name, date, distanceMetres, sessions, points, visits, orders }`. Visits and orders have a `position`, or null.

- For today, `sessions` also holds a day that began last night and is still going on.
- `orders` holds every order of the day with its `state`, also rejected and expired ones. The POS deletes a closed order after 30 days.
- A date that does not exist answers 422.

## What is kept

The detailed points of a day are deleted 90 days after it, when somebody starts a new one; its distance is stored first. There is no background job for it, because
the server may run without a permanent process. Days, distances, visits and locations stay.

## Putting it live

Two migrations: `20261225000000_field_gps` adds six new tables and changes nothing existing, and `20261226000000_staff_locate`
gives the Administrator role `staff.locate`. Apply them before the new server code
(`docs/DEPLOYMENT.md`, or section 4 of `docs/VERCEL-BACKEND.md`), after a backup.

## Copying this to ZarCloud

ZarCloud was forked before this existed. It needs the `gps` folder, the `staff.locate` permission, the models at the end of `schema.prisma` with their
back-relations on `User` and `Customer`, a migration, the two lines in `app.ts`, and the tests. Every table there also
needs the shop's own key, as its other tables have.
