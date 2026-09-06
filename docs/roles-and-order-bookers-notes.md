# Dynamic roles and order-booker routes — implementation notes

Two things arrived together because one needs the other: roles that a business
defines for itself, and an Order Booker who works assigned area routes. The
second is only meaningful if the first exists, since "is an order booker" has to
be something a shop can grant without a release.

## What was actually there before

The brief assumed a permission architecture and a multi-tenant database. Neither
existed, and both were checked before anything was designed:

- **There was no permission system.** Authorisation was a two-value
  `UserRole { ADMIN, STAFF }` enum, enforced by `authorize(UserRole.ADMIN)` at
  23 call sites. So the permission architecture had to be built, not reused.
- **The application is single-tenant.** One `Business` row, no tenant key on any
  model, no query scoped by one. "Prevent tenant data leaking" therefore has
  nothing to attach to; what does apply — that one user's routes cannot be
  silently taken by another — is enforced and tested.

Everything else the brief asked to reuse (User, Customer, Invoice, Payment,
Recovery Area, the recovery balance derivation) was reused as-is.

## Permissions live in code; roles live in the database

`server/src/modules/roles/permissions.ts` is the whole catalogue: 25 keys,
grouped and each with a sentence of explanation for the role editor.

The split is deliberate and is the load-bearing decision of the feature:

- **A permission is not data.** It only means anything because some route checks
  it. A permissions *table* would let an administrator invent `magic.powers`,
  which no code would ever consult — a grant the system cannot keep.
- **A role is data.** It is a business's own word for a job, and the set of
  permissions attached to it is a business decision. `Role` and `RolePermission`
  are ordinary tables; a shop can add a Storekeeper or a Van Salesman.

Consequently **no route names a role**. Every gate is
`requirePermission(PERMISSIONS.X)`, and `permissions.ts` is the only file in the
server that knows the seeded roles exist at all — because it seeds them.

An integration test holds this line directly: a role called "Storekeeper",
created over the API with only `stock.view` and `stock.record`, opens
`/api/stock` and is refused `/api/invoices`, `/api/reports` and `/api/users`.
Nothing anywhere names that role, so the permission set is demonstrably the only
reason for either answer.

### Reads are gated too

The first draft gated only writes, which left nine `*.view` permissions defined
and enforced nowhere — a role editor offering grants that did nothing. Read
routes are now gated on their view permission, which is what makes an Order
Booker's narrow grant actually narrow.

### The two safeguards

An administrator holding the keys can lock everyone out. Two rules prevent it,
both enforced in the service so they hold whichever entry point calls in:

1. **A system role cannot be retired**, and the **Administrator role always
   holds every permission** — its grants are not editable. It is the way back in
   when a custom role turns out wrong, so it cannot be the thing that goes wrong.
2. **At least one active user must keep `users.manage`.** Counted by permission,
   not by role name, so a shop that renames Administrator or moves user
   administration onto a role of its own is still protected.

Both are tested, including the awkward path that actually reaches the second one.

### Sessions carry no role claim

The JWT previously embedded `role`. It was never once read for a decision —
`authenticate` always re-read the user — so it was removed rather than left as a
claim that could go stale and mislead. Editing a role bumps `tokenVersion` for
every holder, so a permission change cannot be outrun by a cookie issued before
it. Tokens issued before this change still verify: the extra claim is ignored.

## Order bookers

"Is an order booker" is the `orders.book` permission, never a role name. A
business can rename Order Booker, or invent a second field role, and route
assignment and invoice crediting both keep working — there is a test for exactly
that, using a role called "Van Salesman".

### One booker per round

`UserRoute` has a unique index on `areaId`. A round has one collector, which is
what lets a challan name a single person. Assigning a round somebody already
holds is refused **by name** — "Iqbal Town is already assigned to Imran Yousaf" —
because a reassignment is a decision somebody should make deliberately, and an
administrator cannot act on "that route is taken".

Moving a user off an order-booking role deletes their `UserRoute` rows. Leaving
them would mean a round held by somebody who can no longer walk it, which nobody
else could then be given.

### A booker works only their own rounds

`routeScopeFor(actor)` returns the areas a user is confined to, or `null` for no
confinement. The predicate is deliberately the same one the invoice credit uses:
the user can book orders **and** actually holds at least one route.

| Confined | Effect |
| --- | --- |
| Customer list | Only customers on their areas |
| Customer detail and edit | Anything else answers **404**, not 403 |
| Creating a customer | Must be on one of their areas — including not "no area" |
| Recovery area list and detail | Only their own rounds |
| Recovery challan | Only their own rounds; anything else is 404 |

Two consequences of keying on *holding a route*, both wanted:

- a role that cannot book orders is never confined, whatever it is called;
- a booker who has not been given a round yet is not confined either. They are
  not yet working one, and confining them to the empty set would leave them
  staring at an empty customer book with no way to tell why.

Assigning a round is therefore the single deliberate act that narrows somebody,
and unassigning it widens them again. There is no second switch to get out of
step with the assignment — tested in both directions.

404 rather than 403 throughout: a 403 confirms the record exists, which would
turn the detail endpoint into a directory of the whole customer book.

The area list is scoped for the same reason the customer list is — a picker that
offers rounds the API will then refuse is worse than one that offers fewer.

### Snapshot on the invoice, live on the challan

This is the requirement that is easy to get wrong and expensive to find late:

| | Source | Why |
| --- | --- | --- |
| Invoice | `Invoice.orderBookerId`, written once at posting | Who *did* sell this. History must not change. |
| Challan | The current `UserRoute` assignment | Who walks this round *today*. It is a list of calls to make. |

They must stay opposite. Reassigning a round tomorrow changes tomorrow's sheet
and leaves yesterday's invoice saying exactly what it said — asserted by tests
that reassign a route, and that move a booker off the role entirely, then re-read
the old invoice.

The invoice's booker is deliberately **not** inferred from the customer's area.
That would credit a sale to whoever happens to walk the round today, which is a
guess, and the stored value would drift in meaning as routes moved.

### Who gets credited

- The request named someone → used, once confirmed to be an active user whose
  role can book orders. Naming someone who cannot is an error the operator sees,
  not a value quietly dropped.
- The request named nobody → the person posting, **but only if they actually
  work a round**: they can book orders *and* hold at least one area route.

The second condition is not decoration. The Administrator role holds every
permission by construction, so testing the permission alone would put the
owner's name on every counter sale they rang up. Holding a route is a fact about
the person rather than about their role, which is what this needs to be.

### The absent case hides, never says "N/A"

Both documents omit the Order Booker line entirely when there is none — an
unbooked counter sale, or a round with nobody assigned. The renderer tests
assert this the only way binary output allows: the document without a booker
draws strictly fewer text runs, so a placeholder would fail them.

The challan also reports no booker when the assignee has been **deactivated**.
Printing their name would be an instruction to send out somebody who no longer
works here.

## Migration

`20260915000000_dynamic_roles_and_order_bookers` is written to be safe on a live
database: every existing user keeps exactly the access they had. `ADMIN` becomes
Administrator (every permission); `STAFF` becomes Staff, seeded with precisely
what the previously ungated routes allowed. Nobody gains anything and nobody
loses anything on deploy.

System role ids are derived from the slug with `md5(...)::uuid` rather than
generated, so the backfill can name them and every environment ends up with the
same ids. No extension is needed for that.

`Invoice.orderBookerId` is nullable and never backfilled. Sales raised before
this existed were not booked on a round, and inventing a booker for them would
be a fabrication.

## Interface

- **Settings → Roles** — the role list and editor. The permission catalogue is
  fetched from the server, so the editor can only ever offer grants the API
  actually enforces. Administrator's checkboxes are disabled with the reason
  stated; a system role's Active toggle likewise.
- **Settings → Users** — the role picker is fetched, not hardcoded. The **Area
  routes** section appears only when the selected role can book orders, and
  reacts to changing the picker before anything is saved. Rounds are shown on
  the user row itself, since that is what an administrator most often opens the
  screen to check.
- **Settings tabs** are filtered by permission, so a role granted only
  reference-data management reaches Settings and sees the one panel it can use.
- **Routes and navigation** are gated per screen on the permission that screen's
  own API calls need, so reaching one by URL says so plainly instead of
  rendering a page whose every request then fails.
- **New sale** offers an Order Booker picker to anyone who can look users up.
  A booker posting their own sale needs no picker — the server credits them.
- `isAdmin` is gone from the client. `useSession().can(...permissions)` replaced
  it: a flag could only ask "is this person the one role we shipped", which
  stops being a meaningful question the moment a business defines its own.
