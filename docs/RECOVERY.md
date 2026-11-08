# Recovery and WhatsApp reminders

The app keeps track of customers who have not paid on time. It shows how late each one is and,
if WhatsApp is set up, it reminds them by itself. Nothing is typed in for this. The app works it
out from each customer's ledger every time you look.

- **See who is late** on **Payments & credits → Customer credits**, and on each customer's ledger.
- **Change the rules** in **Settings → Recovery**.
- **Change how the messages read** in **Settings → WhatsApp**.

## What the labels mean

All the numbers below are the defaults. The shop can change them (see **Settings → Recovery**).

- **Late**: the customer has an unpaid amount older than the 7 agreed days. This starts on day 8.
- **⚠ Warning**: from day 21, the customer is still late. Reminders carry on.
- **Needs a visit**: every reminder day has passed (this starts on day 32) and the customer
  still owes overdue money. No more automatic reminders are sent. It is time to call or visit.
- **Paused**: a tag beside the label. Reminders for this customer have been stopped by hand.
  See *Pause and Resume* below.

On a customer's ledger you may also see **Not due yet**. It means the customer owes money, but
every bill is still inside the agreed days. A customer who owes nothing has no label at all.

## How the days are counted

The days are counted from the **clock date**. This is the date of the oldest bill the customer has
not paid off. Day 0 is that date. Day 8 is eight days later. The shop's own calendar is used.

- **Payments and returns pay the oldest bill first.** When it is fully paid, the clock moves to
  the next oldest unpaid bill.
- **A new sale on its own does not restart the clock.**
- **Overdue** is only the part of the balance that is past the agreed days. A newer bill is not
  asked for yet.
- **The reset rule.** If a customer pays **half or more** of what they owed, and then buys again,
  the clock starts again from the new bill. Everything still unpaid is counted from that day.
  Exactly half is enough. Only a payment can do this. A return never does.

### Example

1. **1 Oct:** Ali buys 1,000 on credit. The clock starts on 1 Oct. The due date is 8 Oct.
2. **9 Oct (day 8):** Ali is **Late**. It shows 1 day late. Reminder 1 goes out, if WhatsApp
   reminders are on.
3. **10 Oct:** Ali pays 600. That is more than half of 1,000. Nothing changes yet. The 400 left
   is still counted from 1 Oct.
4. **12 Oct:** Ali buys 300 more. He paid half or more and then bought again, so the clock starts
   again from 12 Oct. The 700 he now owes is counted from that day. The due date is 19 Oct, and
   he is no longer late.

Had Ali paid only 400 on 10 Oct (less than half), nothing would reset. The 600 left would still
be counted from 1 Oct, and he would stay **Late**.

## The reminder ladder

A late customer is reminded on set days, counted from the clock date. With the defaults these are
days **8, 15, 19, 23, 27 and 31**. Reminders go out only when the **Remind customers of what they
owe** switch is on in **Settings → WhatsApp**.

- Reminder 1 goes on the day after the agreed days.
- Reminder 2 goes on the day you choose (15 by default).
- After that, one goes every 4 days, until 6 reminders have gone.

How it works:

- **At most one a day.** A customer who was reminded in the last 24 hours waits a day. A reminder
  you sent by hand counts too. The waiting reminder is not lost.
- **Only between 9 am and 8 pm**, and no more than 200 messages a day for the whole shop.
- **The wording changes.** Reminder 1 is friendly. Reminder 2 is firmer and says who will call on
  them (their order booker, if they have one). From Reminder 3 the messages are short.
- **The amount is the overdue amount**, as it is at the moment the message is sent.
- **Checked again just before sending.** If the customer has paid, been paused, been marked
  **Don’t message** or been made inactive in the meantime, the message is skipped. The
  **Delivery log** in **Settings → WhatsApp** shows the reason. It also names each ladder
  reminder, for example "Reminder 2 of 6".
- **Missed reminders do not pile up.** If WhatsApp was off or disconnected for some days, only the
  latest reminder that is due goes out. The ones missed are not sent late. A reminder more than
  3 days past its day is dropped.
- **Switching reminders on never messages the past.** Reminder days that came before the switch
  was turned on are never sent.
- **Left out:** customers who are inactive, have no phone number, are paused, or are marked
  **Don’t message**.

### After the last reminder

On the day after the last reminder day (day 32 with the defaults), the customer becomes
**Needs a visit**. No more automatic reminders go out. The ledger says "All 6 reminders have gone
out. Resume to send one more round." This happens by date, so it happens even if WhatsApp is off.

## Pause and Resume

**Pause** stops the automatic reminders for one customer. Use it when you have agreed something
with them. The label and the day count carry on as before, and the **Paused** tag is added.

Where the buttons are:

- **Payments & credits → Customer credits:** an icon button on the customer's row, next to
  **Ledger**. Its tip says **Pause reminders** or **Resume reminders**. Inactive customers have no
  button.
- **The customer's ledger:** the **Pause reminders** or **Resume reminders** button at the top.

The app offers **Pause reminders** for a customer who is **Not due yet**, **Late** or
**⚠ Warning**. It offers **Resume reminders** for a customer who is paused, and for one who
**Needs a visit**. A customer who owes nothing has neither.

Who can use them: anyone with the *Manage customers* permission. By default that is the
Administrator, Staff and Order Booker roles. An Order Booker who has routes can only pause or
resume customers on their own routes.

What **Resume reminders** does:

- **For a paused customer who is not at Needs a visit:** it lifts the pause. Reminders carry on
  from where the calendar is. Reminders missed while paused are not sent late.
- **For a customer who Needs a visit:** it also starts **one more round**. The first reminder goes
  as soon as the sending hours allow, then one every 4 days (the **Then remind every (days)**
  number). The round has the same number of reminders as before (6 by default), and every one of
  them is the short reminder. While the round runs, the label reads **⚠ Warning**. When it ends,
  it reads **Needs a visit** again.

Pause stops the automatic reminders only. Thank-yous and new-invoice messages still go. It does
not stop a reminder you send yourself, with **Send reminder** or **Send reminders**.

## The Credits list

On **Payments & credits → Customer credits** each customer shows:

- **A label beside the name:** **Late**, **⚠ Warning**, **Needs a visit**, and **Paused**.
- **Overdue:** the amount past the agreed days. A dash means none.
- **Due date:** the clock date plus the agreed days.
- **Days late:** how many days past the due date. A dash means none.

Two choices sit with the other filters. They are for customers only:

- **Recovery:** **All owing** (the default), **Late**, **Warning**, **Needs a visit** or
  **Paused**.
- **Sort:** **Biggest balance** (the default) or **Most days late**.

**The filter can lag a few minutes.** The **Recovery** filter (apart from **Paused**) and the
**Most days late** sort use a list that is rebuilt every 5 minutes. So just after a customer pays,
they may still appear under **Late**. The figures on each row, the label, **Overdue**, **Due
date** and **Days late**, are always current. Trust the row. The **Paused** filter, saving
**Settings → Recovery**, and pressing Pause or Resume are all up to date at once.

On a customer's ledger, a block near the top shows **Recovery**, **Overdue** and **Due date**
(with how many days late). Underneath it says "Reminders are paused.", or "Next reminder: 2 of 6
on" a date, or the "All 6 reminders have gone out" line. It is left out for a customer who owes
nothing.

## Settings → Recovery

Five numbers set the rules. These work even when WhatsApp is off, because the labels in the app use
them too. A change takes effect for every customer straight away. The line under the boxes shows
the reminder days the numbers make, for example "Reminders go on days 8, 15, 19, 23, 27 and 31."

| Box | Default | Allowed |
| --- | --- | --- |
| **Agreed payment days** | 7 | 1 to 60 |
| **Reminder 2 on day** | 15 | At least 2 days after the agreed days, and no later than day 90 |
| **Then remind every (days)** | 4 | 1 to 30 |
| **Most reminders** | 6 | 2 to 20 |
| **Warning from day** | 21 | After the agreed days, and no later than day 120 |

Reminder 1 has no box of its own. It always goes on the day after the agreed days.

Choose **Save changes**. The foot of the card shows who last changed it, and when.

Only people with the *Manage business settings* permission see this tab. By default that is the
Administrator.

The old **How often**, **On** and **On day** reminder settings are gone. The ladder replaces them.

## Settings → WhatsApp

This tab shows only when WhatsApp is switched on for the server, and only to people with the
*Manage WhatsApp* permission (by default, the Administrator). The **Automatic sending** card has
three switches: **Send each new invoice to the customer**, **Remind customers of what they owe**
and **Thank customers when they pay**. All of them start off. When you turn one on, a note says
since when it is on. Only things that happen after that are sent.

### Message language, sender name and signature

Under **How the messages read**:

- **Message language:** **Roman Urdu** or **اردو (Urdu)**. It applies to every automatic message,
  and to reminders sent by hand. It is saved as soon as you choose it.
- **Sender name:** the person who signs the messages (up to 40 letters). It is saved when you click
  out of the box. Leave it empty to sign with the shop's name alone.

The signature works like this. Reminder 1 and the new-invoice messages end with the sender and the
shop, for example "— Naimat, Naimat Traders". Every other message ends with the sender only. With
no sender name, every message ends with the shop's name.

Each kind of message has two or three wordings. The app rotates them, so a customer does not get
the same text twice in a row.

### Preview messages

Choose **Preview messages** to read every message, filled in for an example customer ("Ahmed
bhai"). It uses your real shop name, currency and sender name. The two language buttons show the
other language without saving anything. Choose **Hide preview** to close it. Read the previews
before you turn anything on.

### Thank customers when they pay

The switch is **Thank customers when they pay**. The thank-you says how much was received. It also
says what the customer still owes, or that the account is clear.

It is sent when:

- the payment is recorded on its own, for example with **Receive**, and
- the payment was recorded after the switch was turned on, and
- the customer has a phone number and is not marked **Don’t message**.

It goes about 2 minutes after the payment, so a mistake can be put right first. It is dropped if it
cannot be sent within 48 hours.

It is **not** sent when:

- the money was taken with a sale. The invoice message already shows it.
- the payment is taken off the customer's account before the thank-you goes out.
- the customer is marked **Don’t message**, even if that was set while the thank-you waited.

A paused customer is still thanked. A thank-you never delays a reminder.

### The new invoice message

The switch is **Send each new invoice to the customer**. The invoice PDF goes to the customer about
2 minutes after the sale, with a message. The message gives the bill total, the customer's whole
balance now, and a pay-by date. The pay-by date is the invoice date plus the agreed days. If the customer owes nothing after the sale, a shorter "paid in full" message is used
and no date is given. An invoice sent by hand uses the same wording. An invoice that cannot be
sent within 48 hours is dropped.

### Bulane ka naam

On the customer form (**Customers**, then add or edit), **Bulane ka naam (messages mein)** is how
the shop addresses the customer, for example "Ahmed bhai" or "Haji sahib" (up to 60 letters). It
is optional. Reminders, thank-yous and invoice messages all use it. If it is empty, the customer's
name is used.

## When messages are really sent

- **Only from the shop's own server.** WhatsApp is switched on by whoever looks after the server,
  and it is meant to run on one computer that stays on. A copy of the app that runs online, where
  the server does not stay running, cannot send WhatsApp messages. There, the WhatsApp tab, the
  **Send reminders** buttons and the **Don’t message** box are hidden.
- **The shop's number must be linked.** The card at the top of **Settings → WhatsApp** must show
  **Connected**. If it does not, nothing goes out.
- **Without WhatsApp, the rest still works.** **Late**, **⚠ Warning**, **Needs a visit**, **Paused**,
  **Pause reminders** and **Resume reminders**, and **Settings → Recovery** do not need WhatsApp.

### Don’t message

A customer marked **Don’t message** on the customer form is never messaged automatically. That
covers the new invoice message, the reminder ladder and the thank-you. **Send reminders** for the
whole list skips them too. A message you send yourself to one customer, such as **Send reminder** on
their ledger, still goes.
