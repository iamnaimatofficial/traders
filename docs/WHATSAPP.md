# WhatsApp

The system can send WhatsApp messages to customers from one linked number. It is
**off by default** and is meant to run on **one always-on machine** — the shop's
own server — not on Vercel.

This page covers what exists today (the connection) and how to run it safely.
Sending itself — invoices, reminders, the outbox and delivery log — is built on
top of this in later steps and is described here as each one lands.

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

## Permissions

| Permission | Allows |
| --- | --- |
| `whatsapp.manage` | Link and unlink the number; see the QR code |
| `whatsapp.send` | See the connection status (and, as sending steps land, send messages) |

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
