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
| Not linked | No account linked | Press **Link WhatsApp** |
| Waiting for scan | QR code is showing | Scan it from the phone; the code refreshes itself |
| Connecting / Reconnecting | Reaching WhatsApp; retries are automatic, 2 s growing to 60 s | Nothing |
| Connected | Ready to send | — |
| Unlinked | The phone removed the device | Link again |
| Taken over | The same login was opened somewhere else | Close the other session, then restart the API |
| Refused | WhatsApp refused the connection | Wait; check the number is not restricted |
| Problem | The stored login could not be read (wrong key?) | Restore the key, or press **Link again** to start over |

The QR code is only ever sent to people with the `whatsapp.manage` permission.
People with `whatsapp.send` can see the status but not the code.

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
owe**, **off by default**. Choose how often, and on which day:

| Frequency | When | What is sent |
| --- | --- | --- |
| Every day | Each shop day | One short text with the balance |
| Every week | A weekday you pick (Saturday by default) | **One** message: a PDF statement of the last 90 days, with the reminder as its caption |
| Every month | A day from the 1st to the 28th | The same, once a month |

Weekly and monthly are one message, not a text plus a PDF, so a customer is never
messaged twice for the same thing.

How it decides, and why it can be trusted not to repeat itself:

- **Periods.** A reminder belongs to a day, a week (Monday to Sunday) or a month, and
  each customer gets at most one per period. The key `reminder:<customer>:<period>` is
  unique in the database, so a restart, a second sweep or a catch-up cannot send a
  second one.
- **Catch-up.** "Due" means the scheduled day has been reached and the period is not
  over. If the server was off on Saturday it sends on Sunday; if it was off on the
  5th of the month it sends up to eight days later. A missed period is never made up
  in the next one.
- **Not for the past.** The time the schedule was switched on is recorded, and
  changing the schedule restarts it. A period whose day was before that is skipped, so
  switching on a Wednesday does not send last Saturday's reminders.
- **Only inside the sending hours**, and behind everything a person is waiting on:
  reminders have lower priority than a message typed by hand or a new invoice, so a
  few hundred of them never hold up an invoice. If more are due than the daily cap
  allows, the biggest balances go first.
- **Who.** Customers who owe money (balance above zero), are active, have a number,
  and are not marked **Don't message**. The balance is read again at the moment of
  sending, so a customer who pays while the reminder waits is skipped. A number that
  cannot be messaged is shown once in the log as *Skipped*; it is not repeated each
  day.
- **Expiry.** A daily reminder expires at the end of its day, a weekly one four days
  after its scheduled day, a monthly one eight.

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
  scheduled reminders, biggest balance first, at the usual pace and daily limit — so
  a few hundred take a while, and anything past the day's cap continues the next day.
  A reminder not sent within three days is dropped.
- At most **500** customers per press (the biggest balances). Beyond that, narrow the
  list by route or search and send in parts.
- Needs `whatsapp.send` and `credits.view`.

### Don't message

Each customer has a **Don't message** option on their form (shown only where WhatsApp
is on). It stops everything automatic — invoices and reminders. A message sent by
hand from the Message, Send reminder or Send on WhatsApp buttons is a person's own
decision and still goes.

## Permissions

| Permission | Allows |
| --- | --- |
| `whatsapp.manage` | Link and unlink the number; see the QR code |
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

## Pinned version

The library is pinned to an exact release (`7.0.0-rc14`, a release candidate). Upgrade deliberately and re-run the checks above; do not let it float.
