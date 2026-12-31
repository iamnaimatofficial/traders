# Counting cash

**Count cash** in the top header (Alt+C) counts the drawer note by note.

## What finalizing does

Cash in hand already holds every cash sale, so a counted drawer is never added on top of it.

| Choice | Cash in hand |
| --- | --- |
| All the cash in the drawer | Becomes the counted amount. The difference is recorded as short or over. |
| Extra cash put into the drawer | Goes up by the counted amount. For money the app does not have yet. |
| "Add to today's cash" switched off | Does not change. Only the count is kept. |

- The change is one cash movement, shown as **Cash count** in the cash book. The dashboard, cash book and daily cash summary all read it.
- A finalized count is locked. To correct one, count the drawer again.
- The bank amount is only written on the count. It changes neither cash in hand nor a bank account.
- If cash in hand moves between counting and finalizing, the server refuses and shows the new difference.

## Who can use it

The permission is **Count cash** (`cash.count`). Administrator and Staff have it from the start. Give it to other roles in Settings, Roles.

## Putting it live

Run the database update `20261231120000_cash_counts` **before** the new server code: the dashboard reads the new table. It adds two tables and the permission, and changes no existing record.

## API

All under `/api/cash-counts`, all needing `cash.count`.

| Request | Does |
| --- | --- |
| `GET /` | Lists counts, newest first |
| `GET /now` | Today's cash in the app |
| `PUT /:id` | Saves a draft. The browser makes the id, so saving again is the same count |
| `POST /:id/finalize` | Finalizes. `use` is `DRAWER`, `EXTRA` or `NONE`; `DRAWER` needs `expectedCash` |
| `DELETE /:id` | Removes a draft |
