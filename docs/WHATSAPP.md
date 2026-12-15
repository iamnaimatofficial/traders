# WhatsApp

The system can send WhatsApp messages to customers from one linked number. It is
**off by default** and is meant to run on **one always-on machine** — the shop's
own server — not on Vercel.

This page covers the connection, the send queue and the delivery log. Invoices,
reminders and the other automatic sends are built on the queue in later steps and
are described here as each one lands.

## What it is, and what it is not

- It uses [Baileys](https://github.com/WhiskeySockets/Baileys), an **unofficial**
  library that behaves like WhatsApp Web. It is not WhatsApp's Business API.
  WhatsApp can restrict a number that sends too much, too fast, or to people who
  do not expect it. Use a number you can afford to lose, keep the volume low, and
  only message customers who deal with the shop. The sending steps add rails for
  this (a daily cap, a sending window, random gaps, an opt-out per customer), but
  no rail makes an unofficial library risk-free.
- It **only sends**. No incoming message is read, stored or shown; there is no
  chat inside the application; history sync is switched off.
- Nothing is stored as a file. The linked login lives **encrypted in the
  database** (`WhatsAppAuth`). While a PDF is uploading, the library writes an
  encrypted temporary copy to the operating system's temp folder and removes it
  in the same second; anything left behind by a crash is swept on start-up and
  every 30 minutes.

## Turning it on

On the always-on machine only, in the repository-root `.env`:

```
WHATSAPP_ENABLED=true
WHATSAPP_AUTH_KEY=<at least 32 random characters>
```

Generate a key with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

Then restart the API. Sign in as an Administrator, open **Settings → WhatsApp**
(the tab appears only once the server reports WhatsApp is on), press **Link
WhatsApp**, and scan the code from the shop's phone: *WhatsApp → Settings →
Linked devices → Link a device*.

### Keep the key safe

`WHATSAPP_AUTH_KEY` encrypts the stored login. Whoever holds both the database
and the key can send as the shop's number, so treat it like a password. **Back
it up**: if it is lost the stored login cannot be read and the number has to be
linked again. Changing it has the same effect.

### Everywhere else, leave it off

`WHATSAPP_ENABLED` defaults to `false`. The hosted copy (Vercel) must stay off;
the server **refuses to start** with it on there, because a serverless function
cannot hold a WhatsApp connection open and two copies linking at once knock each
other off the account. `server/vercel.json` also leaves the library out of the
function bundle. (That exclusion has not been verified on a real Vercel build —
the start-up refusal is what actually protects it.)

## Running it

Run **one** copy of the API with WhatsApp enabled. The repository's PM2 file
(`deploy/ecosystem.config.cjs`) already runs a single instance; keep it that way.
If a second copy is started by mistake it waits in a **Waiting** state and takes
over only if the first stops renewing a short database lease (45 seconds), so the
two never hold the connection together.

A normal stop (PM2 restart, Ctrl+C) releases the lease and closes the connection
**without** unlinking the phone, so a restart reconnects by itself.

## What the status means

| Status | Meaning | What to do |
| --- | --- | --- |
| Off | `WHATSAPP_ENABLED` is false here | Nothing — this is the default |
| Waiting | Another copy holds the connection | Normally nothing; it takes over if that copy stops |
| Not linked | No account linked — including a link whose connection dropped before its code was scanned, which is never retried on its own (the message names WhatsApp's code) | Press **Link WhatsApp** |
| Waiting for scan | QR code is showing | Scan it from the phone; the code refreshes itself |
| Connecting / Reconnecting | Reaching WhatsApp with a linked account; retries are automatic, 2 s growing to 60 s, and the screen shows which attempt is next | Normally nothing. **Reconnect now** skips the wait; if it keeps failing (after 5 tries the message changes and names WhatsApp's code), check the internet, then **Unlink and link again** |
| Connected | Ready to send | — |
| Unlinked | The phone logged the device out (WhatsApp's "device removed", whichever code it comes with), or WhatsApp reported that the account no longer matches the saved login (code 411) three times in a row. A server error on WhatsApp's side (code 500) never unlinks: it is retried like any dropped connection, however long it lasts | Press **Link again** |
| Taken over | The same login was opened somewhere else | Close the other session, then press **Reconnect now**, or **Unlink and link again** |
| Refused | WhatsApp refused the connection | Check the number is not restricted on the phone, then **Reconnect now**, or **Unlink and link again** |
| Problem | The stored login could not be read (wrong key?) | Restore the key, or press **Link again** to start over |

**Disconnect** logs the device out on WhatsApp first, while the connection is still
open, so it leaves the phone's *Linked devices* too; then the login is forgotten.

**Unlink and link again** forgets the saved login, working or not, and shows a new
QR code straight away; the plain Link is refused while a login is still saved. If
WhatsApp cannot be reached for the code, it stops at **Not linked** with the reason,
never at Reconnecting. A login that cannot connect cannot log itself out either, so
its entry usually stays on the phone: remove it under *Linked devices* before
scanning, since a phone holds only a few linked devices. Messages already waiting
stay queued and go out once it is linked again.

The QR code is only ever sent to people with the `whatsapp.manage` permission.
People with `whatsapp.send` can see the status but not the code, and are shown none
of the buttons above.

## The send queue

Nothing sends from a button press. Everything that wants a message sent adds a row
to the **outbox** (`WhatsAppMessage`), and one **worker** inside the API takes rows
from it, one at a time. That is what makes the safety limits enforceable: there is
exactly one place a message leaves from. The same table is the **delivery log**.

The worker only sends when all of these hold:

- WhatsApp is **Connected**.
- It is inside the **sending hours**, 9 am to 8 pm in the shop's time zone
  (`Business.timezone`, Karachi by default).
- Fewer than **200** messages have been sent today (the shop's day).
- At least **4 to 10 seconds** (random) have passed since the last one.

Outside the hours, over the cap or offline, messages simply wait; nothing is lost
and nothing is dropped. These numbers live in `server/src/modules/whatsapp/policy.ts`.

For each message the worker:

1. Normalises the number (`phone.ts`). A Pakistani mobile in any common spelling
   becomes `923001234567`; a foreign number is accepted only with a `+` or `00`;
   landlines and anything it would have to guess are refused. A bad number is
   refused when the message is queued, while the person is still looking at it.
2. Checks the number is on WhatsApp, and remembers the answer (a "yes" for 30 days,
   a "no" for 7). Not on WhatsApp means the message is **Skipped**, not Failed.
3. Sends. On an error it tries again after 1 minute, then 5 minutes, then marks the
   message **Failed** after the third try. The log shows a plain-language reason;
   the technical error is only in the server log.

A message found stuck in *Sending* after the process died is marked **Failed**
("may or may not have reached the customer") rather than sent again, because
sending twice is worse than a person pressing **Try again**.

Settings → WhatsApp shows **Send a message** (to any number) and the **Delivery
log**: today's count against the cap, what is waiting and failed, whether the
sending hours are open, and **Try again** / **Cancel** on a message. Sending
messages needs `whatsapp.send`.

Free text is the only thing stored (a person typed it). Documents are generated at
the moment of sending and are never kept.

### Sending from the screens

When WhatsApp is on, and the person has `whatsapp.send`, these controls appear. They
sit **beside** the existing Share buttons, which are unchanged: Share hands a PDF to
the device's own share sheet; these send from the shop's linked number.

| Where | Control | What goes out |
| --- | --- | --- |
| Invoice page (posted sales only) | **Send on WhatsApp** | The invoice PDF, with a short caption: number, total, balance due |
| Customer ledger → Account statement | **Send on WhatsApp** | The statement PDF for the dates chosen (all activity if none) |
| Customer ledger (customer owes money) | **Send reminder** | A short text with the balance **at the moment it is sent** |
| Customers list (active customers) | **Message** | Text the person types |

Every control opens a confirmation showing *who* and *which number* — prefilled from
the customer, and changeable for that one send — and then queues the message. They
need the matching view permission too (`invoices.view` for invoices, `credits.view`
for statements and reminders), so a role that cannot open invoices cannot have them
delivered to a number of its choosing.

Rules worth knowing:

- **Pressing twice sends once.** If the same document is already waiting for the same
  number, the second press says so instead of queuing again. Once the first has gone,
  sending again is allowed.
- **The reminder is read at send time.** A customer who pays while the reminder waits
  for the sending hours is skipped ("no balance to remind about"); nobody who owes
  nothing is ever reminded.
- **Only posted invoices are sent.** An invoice cancelled while it waited is skipped.
- **Nothing is written to disk.** The PDF is built, uploaded and forgotten.

## Automatic invoices

Settings → WhatsApp → **Automatic sending** has one switch, **off by default**: send
each new invoice to its customer. It needs `whatsapp.manage`, because it changes what
customers receive.

It works without touching the sales code. Every 30 seconds, while WhatsApp is
connected, a sweeper asks the ledger "which sales since the switch was turned on have
not been sent?" — a sale is recognised by the ledger entry written in the same
transaction that posts it — and puts each one in the outbox like any other message.
The sweeper's rules:

- **Only after the switch.** The time it was turned on is recorded; earlier sales are
  never sent, however recent. Turning it off and on again starts a fresh clock.
- **A two-minute wait.** A sale must be two minutes old first, so a mistake can be
  cancelled before the customer hears of it. A cancelled invoice is never sent.
- **48 hours, then dropped.** The deadline is counted from the sale. A waiting message
  past it is skipped, not sent: an invoice arriving two days late is confusing.
- **Once.** One row per invoice, and nothing if a person already sent or queued that
  invoice by hand.
- **No number, no message.** A customer without a phone is ignored (most walk-in
  sales) and leaves no trace. A number that cannot be messaged — a landline, say —
  shows in the log as *Skipped* with the reason, once, so it can be fixed. A number
  that is valid but not on WhatsApp is found out by the sender, as for any message.
- **Same limits as everything else.** Sending hours, the daily cap and the pause
  between messages all apply; automatic messages queue behind them like any other.

Automatic messages are marked "Sent automatically" in the delivery log.

## Balance reminders

Settings → WhatsApp → **Automatic sending** also has **Remind customers of what they
owe**, **off by default**. Reminders follow a short ladder for each late customer,
and the ladder ends. The full rules, including Late, Warning and Needs a visit,
pausing, and the settings, are in [RECOVERY.md](RECOVERY.md).

The parts that matter for sending:

- **The ladder.** By default a reminder goes on day 8, 15, 19, 23, 27 and 31 after the
  oldest unpaid bill: at most 6, then the customer is **Needs a visit** and gets no
  more automatic reminders. The days are set in Settings → Recovery.
- **Never twice.** Each step has a unique key,
  `ladder:<customer>:<clock date>:<step>`, so a restart or a second sweep cannot
  send it again. If any reminder (automatic or sent by hand) went to the customer in
  the last 24 hours, the step waits a day.
- **Catch-up sends only the latest step.** If the server was off for days, the
  customer gets the step due now, not every step they missed.
- **Not for the past.** Steps whose day was before reminders were switched on are not
  sent.
- **Checked again at sending.** If the customer has paid, been paused, been marked
  **Don't message** or been deactivated while the reminder waited, it is skipped
  with the reason in the log. The amount in the text is what is overdue at that
  moment.
- **Only inside the sending hours**, at priority 10, behind messages typed by hand
  and new invoices, biggest overdue amount first.
- **Expiry.** A reminder not sent by the end of the second day after its step's day is
  dropped.

Thank-you messages for payments (**off by default**) follow the same pattern as
automatic invoices: only after the switch, after a two-minute wait, and dropped after
48 hours. They are never sent for money taken with a sale. See [RECOVERY.md](RECOVERY.md).

### Reminding a whole list

On **Payments → Customer credits**, **Send reminders** reminds everyone the list is
showing who owes money. It follows the filters on screen — filter to one route, or
search, then press — so "remind Iqbal Town" is a filter and a click. It is only on the
customer list; a supplier is owed money, not owing it.

Because one press can reach hundreds of people, nothing is queued before you have
seen the numbers. The dialog first asks the server for a **preview** that queues
nothing and shows how many will be reminded, how many already have a reminder
waiting, and who is skipped and why (no number, a number that cannot be messaged,
marked **Don't message**). Only then does the button appear, naming the count. You
choose a short text, or a text with a 90-day PDF statement (one message).

- It is the same reminder as a single one, and the balance is read again at sending.
- Pressing twice is safe: anyone with a reminder already waiting is left alone.
- **"Don't message" is honoured.** Bulk is the last place to override it.
- They go **behind** messages typed by hand and new invoices, **ahead of** the
  ladder reminders, biggest balance first, at the usual pace and daily limit — so
  a few hundred take a while, and anything past the day's cap continues the next day.
  A reminder not sent within three days is dropped.
- At most **500** customers per press (the biggest balances). Beyond that, narrow the
  list by route or search and send in parts.
- Needs `whatsapp.send` and `credits.view`.

### Don't message

Each customer has a **Don't message** option on their form (shown only where WhatsApp
is on). It stops everything automatic: invoices, reminders and thank-yous. A message sent by
hand from the Message, Send reminder or Send on WhatsApp buttons is a person's own
decision and still goes.

## Pictures

Thank-yous and reminders go as a picture, with their wording as its caption. It is
**on by default**, and switched off or on again in Settings → WhatsApp → **How the
messages read** → **Send as pictures**. Off, the same messages go as their wording
alone. The switch is read at the moment of sending, so it applies to everything still
waiting. The pictures are:

- **The payment receipt**: what was received, how and when, what is left, and what was
  owed before the payment. "Before" is left off once anything else has touched the
  account, so the figures on a receipt always add up. Under the receipt's date it gives
  the time the payment was recorded and the order booker who collected it, as chosen
  under **Received by** when the payment was taken. That starts on the booker of the
  customer's route; "Nobody, paid at the shop" leaves the line off.
- **Account clear**: the same receipt when nothing is left to pay.
- **The balance reminder**: what is still open, since when it has been late, and the
  order booker who will call (or "our representative" when nobody is known). A
  reminder sent by hand is for the whole balance, so it has no "since" date.

Each carries the customer's name and the logo from **Settings → Business**: the one
uploaded there, or the one the app ships with. None carries the shop's phone numbers
or address. The figures are the same ones the caption gives, read at the moment of
sending.

- **Language.** Urdu messages carry the Urdu picture, right to left in Nastaliq; Roman
  Urdu messages carry the English one.
- **Drawn by the server itself.** The server draws each picture on a worker thread of its
  own, with the fonts it ships with: no browser, and nothing to install or download.
  About half a second for the first picture, a tenth of a second after that; the app's
  own pages are no slower while it draws (the server's thread never waits more than a
  few milliseconds). The worker holds about 100 MB of memory and is ended a minute after
  the last picture, so a run of reminders keeps one worker and an idle shop keeps none.
  Each picture is a 1080 × 1350 JPEG of about 230 KB.
- **Never in the way.** If a picture cannot be drawn, the message goes as text, exactly
  as it did before pictures, and the reason is logged once.
- **See them first.** Settings → WhatsApp → **Preview messages** shows all three for the
  example customer, in either language, whether pictures are on or off; press one to
  see it full size.
- A reminder sent with the account statement stays one message: the statement PDF,
  with the reminder as its caption.

## Permissions

| Permission | Allows |
| --- | --- |
| `whatsapp.manage` | Link, unlink and reconnect the number; see the QR code |
| `whatsapp.send` | See the connection status, send messages, see the delivery log, retry and cancel |

Both were added to the Administrator role by a migration. Staff and Order Booker
roles do not get them; grant them in **Settings → Roles**.

## Checking it for real

The automated tests cover the connection logic against a fake library, and the
database and permission behaviour against a real database. They cannot cover
WhatsApp itself. After first linking, confirm by hand, using a spare number first:

1. Scan the code and see **Connected** with the right (masked) number.
2. Restart the API and see it return to **Connected** with no new scan.
3. Disconnect the machine's network for a minute and reconnect it; the status
   should go **Reconnecting** and then **Connected** on its own.
4. Remove the device from the phone (*Linked devices*) and see **Unlinked**.
5. Turn the network off until it shows **Reconnecting**, then back on, and press
   **Unlink and link again** before the next try: a new QR code appears; scan it and
   see **Connected**.

## Pinned version

The library is pinned to an exact release (`7.0.0-rc14`, a release candidate). Upgrade deliberately and re-run the checks above; do not let it float.

The *WhatsApp Web* version the app presents is a different thing, and it is not pinned:
WhatsApp turns an out-of-date one away with "Connection Failure" (**WhatsApp code
405**) — at the QR code and at every reconnect — however good the internet is. The
app presents the version WhatsApp Web itself serves (`fetchLatestWaWebVersion`),
looked up at start and again after any 405; the library repository's version is the
fallback, then the library's own. The repository's lagged behind (December 2026:
`2.3000.1043857760` refused, WhatsApp Web's `2.3000.1056658690` accepted), which is
what stopped new links and kept a linked number reconnecting. A 405 that persists
means neither lookup can be read from that computer, or the library needs updating.
