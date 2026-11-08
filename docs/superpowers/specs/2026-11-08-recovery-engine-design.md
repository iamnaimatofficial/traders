# Recovery Engine — Design (Part 2 of 4)

Date: 2026-11-08
Status: Draft, awaiting review

## Where this sits

1. Bank accounts (separate spec)
2. **Recovery engine** — this document
3. Payment image: an image attached to every ladder reminder (separate spec)
4. Order booker messages: the challan plus the late-customer list at 3 PM the day before the route
   day, and the day-15 collection alert (separate spec)

Parts 3 and 4 are built on the **recovery status** defined here. Part 3 turns a ladder reminder into
an image with the reminder text as its caption. Part 4 reads the status and the day count to decide
what the booker is told.

## Goal

Collect overdue money faster without driving customers to block the shop's number:

- Remind late customers on a fixed, short, polite ladder that ends.
- Make late customers visible in the system (Late, ⚠ Warning, Needs a visit).
- Thank customers when they pay, and make the new-invoice message clearer.
- Send everything in Roman Urdu or Urdu, as the shop chooses.

## Agreed with the shop owner

- Every customer has the same agreed payment period, **7 days** by default. There is no per-invoice
  or per-customer period.
- **Lateness is the age of the oldest unpaid amount.** Payments and returns clear the oldest charges
  first. A new sale on its own never resets anything.
- **Reset rule:** if a customer pays **half or more** of what they owed just before paying, **and**
  afterwards buys again (a new invoice), the clock starts again from that new invoice.
- **Reminder ladder:** Reminder 1 on day 8, Reminder 2 on day 15 (the booker is also alerted, in
  part 4), then a reminder every 4 days, at most **6** reminders. After the sixth, the customer is
  **Needs a visit** and gets no more automatic reminders.
- ⚠ **Warning** from day 21 (three weeks).
- Every number above is a setting the shop can change.
- Staff can **pause** and **resume** automatic reminders per customer.
- The thank-you message is simple text. The new-invoice message is simple text with the invoice PDF,
  as today.
- Message language setting: **Roman Urdu** or **Urdu**.
- Approach C: the clock, the overdue amount and the status are **computed from the ledger every
  time**, never stored. Only the decisions people make (pause, resume) are stored. What has been sent
  is read from the existing WhatsApp message log.

## Counting days

- The **clock date** is the local shop date the clock started (see the calculation below).
- "**Day N**" is the clock date plus N days. A clock of 1 Oct means day 8 is 9 Oct and day 21 is
  22 Oct. This matches "two weeks after the 8 Oct due date is Warning".
- **Days late** = days since the clock date − agreed days, never below 0.
- **Due date** (`{dueDate}` in the reminder wording) = clock date + agreed days. In the new-invoice
  message it is the invoice date + agreed days.
- A **charge is overdue** once it is more than `agreedDays` days old (by its effective date). The
  **overdue amount** is the sum of the overdue parts of the open charges. That is the figure the
  reminders ask for. Charges still inside their 7 days are not asked for.

## The calculation (one pure function)

`recoveryStatus(entries, settings, pauseState, today, timeZone)` takes one customer's ledger entries
in order (`createdAt`, then `id`) and returns:

```
{ balance, overdueAmount, clockDate | null, daysSinceClock, daysLate,
  status: 'CLEAR' | 'NOT_DUE' | 'LATE' | 'WARNING' | 'NEEDS_VISIT',
  paused: boolean, ladderStepDue: 1..max | null }
```

Steps:

1. **Drop reversed pairs.** An entry and the `REVERSAL` that undoes it are both left out. They are
   matched by the reversal's `referenceType`/`referenceId`. *(To verify while planning: how
   `invoice.service` links a reversal to the entries it undoes. If a reversal cannot be matched, it is
   treated by its sign like any other entry.)*
2. **Walk the entries, first in, first out.** Keep a queue of open charges `{effectiveDate, remaining}`
   and a credit pool for advance payments.
   - A **positive** entry (`INVOICE`, `OPENING_BALANCE`, positive `ADJUSTMENT`) first uses up any
     credit pool, and whatever is left joins the queue with `effectiveDate` = the entry's local date.
   - A **negative** entry (`PAYMENT`, `RETURN`, negative `ADJUSTMENT`) reduces the oldest open charges
     first. Anything left over goes into the credit pool.
3. **Reset.** Remember the last `PAYMENT` whose amount was ≥ 50% of the balance just before it
   (balance > 0). When an `INVOICE` entry comes after such a payment, every open charge older than
   that invoice gets its `effectiveDate` moved to the invoice's date, and the remembered payment is
   cleared. The reset needs a new payment again before it can happen a second time. Only `PAYMENT`
   entries qualify. Returns and adjustments never trigger a reset.
4. **Result.**
   - `balance` ≤ 0, or no open charges: `CLEAR`.
   - `clockDate` = the oldest `effectiveDate` in the queue.
   - `overdueAmount` = the sum of `remaining` for charges with `effectiveDate` + `agreedDays` < today.
   - `overdueAmount` = 0: `NOT_DUE`.
   - Otherwise the status comes from `daysSinceClock`:
     - `NEEDS_VISIT` once the last ladder step's day has passed (see the ladder), unless resumed.
     - Otherwise `WARNING` from `warningDay`.
     - Otherwise `LATE`.
   - `paused` comes from the stored pause state. A paused customer keeps their status. Pausing stops
     messages, not the count.

### Worked examples (each one becomes a test)

| # | Ledger | Result on the date shown |
|---|--------|--------------------------|
| E1 | 1 Oct invoice 1,000 | 9 Oct: LATE, overdue 1,000, Reminder 1 due. 22 Oct: WARNING. 2 Nov: NEEDS_VISIT. |
| E2 | 1 Oct invoice 1,000. 8 Oct payment 510. 10 Oct invoice 300. | Reset on 10 Oct: clock 10 Oct, open 790. 17 Oct: NOT_DUE. 18 Oct: LATE, overdue 790. |
| E3 | 1 Oct invoice 1,000. 8 Oct payment 510. No new invoice. | Clock stays 1 Oct, open 490. 22 Oct: WARNING, overdue 490. |
| E4 | 1 Oct invoice 1,000. 8 Oct payment 400 (under half). 10 Oct invoice 300. | No reset. 16 Oct: overdue 600 (the 300 is 6 days old). 18 Oct: overdue 900. |
| E5 | 1 Oct invoice 1,000. 8 Oct payment 500 (exactly half). 10 Oct invoice 300. | Reset (half or more). Clock 10 Oct. |
| E6 | 1 Oct invoice 1,000. 5 Oct return 300. | Open 700 from 1 Oct. A return never resets. |
| E7 | 1 Oct payment 200 (advance). 3 Oct invoice 1,000. | Open 800 from 3 Oct. |
| E8 | 1 Oct invoice 1,000. 12 Oct payment 1,000. | CLEAR. |
| E9 | 1 Oct invoice 1,000. 2 Oct invoice reversed (cancelled). | CLEAR. Both entries dropped. |

## The reminder ladder

Settings (defaults in brackets): `agreedDays` (7), `reminder2Day` (15), `repeatEveryDays` (4),
`maxReminders` (6), `warningDay` (21).

- **Step days:** step 1 = `agreedDays + 1`, step 2 = `reminder2Day`, then step k = previous +
  `repeatEveryDays`, up to `maxReminders`. With the defaults: 8, 15, 19, 23, 27, 31.
- **The last step's day + 1** is when the customer becomes `NEEDS_VISIT` (day 32 with the defaults).
- **Message wording by step:**
  - Step 1: friendly.
  - Step 2: firm, "our representative will collect".
  - Steps 3 and later: one short line.

### The ladder sweeper (replaces today's daily/weekly/monthly reminder scheduler)

It runs every 30 s, like the other sweepers. It only queues while WhatsApp is connected, recovery
reminders are on, and the time is inside the sending window.

For each customer with a positive balance (biggest overdue first, 100 at a time), it skips the
customer when any of these is true:
- inactive
- no phone number
- `whatsappOptOut`
- reminders paused
- status not `LATE`/`WARNING`

Otherwise it finds the **latest step whose day has been reached** and queues that step when all of
these hold:

- That step has not been queued in this cycle. The dedupe key is
  `ladder:<customerId>:<clockDate>:<step>`. A reset gives a new `clockDate`, and so a new ladder.
- No `REMINDER` of any kind (ladder or manual bulk) has been queued for this customer in the
  **previous 24 hours**. If one has, the step waits for the next day and is not lost.
- **Catch-up after downtime** sends only the latest step due. Skipped steps are not sent late, so a
  customer never gets two reminders in a row.

The queued row has `kind: REMINDER`, `automatic: true`, priority 10 (as today), the new column
`reminderStep`, and an expiry at the end of the step's day + 2 days.

**Render-time re-check:** when the row is about to be sent, the status is computed again. If the
customer has paid (`overdueAmount` = 0), been paused, or opted out since it was queued, the message
is skipped with a reason in the log. The amount in the text is always the overdue amount at that
moment.

### Pause, resume, and Needs a visit

New `Customer` fields: `remindersPaused` (boolean, default false), `remindersResumedAt`
(timestamp, null), and `addressAs` (optional text, up to 60 characters: how the shop addresses the
customer in messages; see Wording).

- **Pause** stops ladder reminders for this customer. Status, Warning and the booker's list are
  unaffected.
- **Resume**:
  - clears the pause;
  - when the customer is `NEEDS_VISIT`, also sets `remindersResumedAt` = now, which starts **one more
    ladder of `maxReminders`**: the first reminder on the resume day, then every `repeatEveryDays`.
  - The status reads `WARNING` while that extra ladder runs, and `NEEDS_VISIT` again when it ends.
  - A reset (new clock date after `remindersResumedAt`) makes `remindersResumedAt` irrelevant.
- Who can: `customers.manage`. It is shown on the customer page and in the Credits list row menu.

## Other automatic messages

Both follow the same pattern as the existing invoice sweeper: a setting with a "since" timestamp so
turning it on never messages the past, a 2-minute grace, a 48-hour expiry, and the dedupe key named
below. Neither counts towards the 24-hour reminder gap, because they confirm something the customer
just did.

- **Thank-you** (new setting `autoSendThankYou`, off by default). Sent for each customer `PAYMENT`
  received, dedupe key `thanks:<paymentId>`.
  - Not sent for a payment taken on the sale itself (its ledger entry carries `invoiceId`). The
    invoice message already shows it.
  - Skipped at send time if the payment has been reversed.
  - If the balance is now 0 or less, the "account clear" wording is used.
- **New invoice** (existing `autoSendInvoices`): same trigger as today, with the new wording below.
  It still attaches the invoice PDF. The "please pay by" line gives the invoice date + `agreedDays`,
  and is left out when nothing is owed.

## Wording

### Style: messages must read as if a person at the shop typed them

- **Sign as a person.** The new setting `senderName` (for example "Naimat") signs every message.
  - Reminder 1 and the new-invoice message end with `— {sender}, {shop}`.
  - Every other message ends with `— {sender}`.
  - When `senderName` is empty, messages end with `— {shop}`.
- **Address the customer the way the shop does.** The new optional customer field `addressAs`
  ("Bulane ka naam", for example "Ahmed bhai" or "Haji sahib") fills `{addressAs}`. When it is empty,
  the customer's name is used.
- **Sentences, not forms.** No labels ("Raqam:", "Adaigi:"), no ⚠ or other symbols, no bold, no
  "bheja gaya hai" style passive wording. Line breaks only where a person would put them.
- **Rotation.** Each message has 2–3 versions. The version used is the number of earlier messages
  of the same group sent to this customer, modulo the number of versions. So a customer never gets
  the same text twice in a row. The groups are: reminder 1, reminder 2, short reminders, thank-you,
  thank-you (clear), new invoice, new invoice (paid in full), booker alert.
- **Tone.** Warm, respectful (`aap`), asks whether there is a problem, and accepts part payment.
  Never threatening.
- **Values.**
  - `{amount}`, `{balance}`, `{total}` and `{paid}` are formatted as "Rs 12,500" in Roman Urdu and
    "12,500 روپے" in Urdu. A currency other than PKR uses its own code.
  - `{dueDate}` is the day and month: "8 October" / "8 اکتوبر".
  - `{daysLate}` is a number.
  - `{booker}` is the order booker of the customer's latest booked invoice; failing that, the first
    booker on the customer's area.

### Reminder 1 (friendly, day 8)

| | Roman Urdu | Urdu |
|---|---|---|
| a | Assalam o Alaikum {addressAs}, kaise hain aap? Bas yaad dilana tha ke aap ka {amount} ka hisaab {dueDate} se baqi hai. Jab sahulat ho, ada kar dijiye ga. Agar bhej chuke hain to bata dijiye, hum check kar lete hain. Shukriya {signature} | السلام علیکم {addressAs}، کیسے ہیں آپ؟ بس یاد دلانا تھا کہ آپ کا {amount} کا حساب {dueDate} سے باقی ہے۔ جب سہولت ہو، ادا کر دیجیے گا۔ اگر بھیج چکے ہیں تو بتا دیجیے، ہم چیک کر لیتے ہیں۔ شکریہ {signature} |
| b | Assalam o Alaikum {addressAs}, umeed hai sab khairiyat hai. Aap ka {amount} ka payment {dueDate} ko due tha. Fursat mile to ada kar dein. Agar pehle hi de chuke hain to is message ko chhor dijiye. {signature} | السلام علیکم {addressAs}، امید ہے سب خیریت ہے۔ آپ کی {amount} کی ادائیگی {dueDate} کو واجب تھی۔ فرصت ملے تو ادا کر دیں۔ اگر پہلے ہی دے چکے ہیں تو اس پیغام کو چھوڑ دیجیے۔ {signature} |
| c | {addressAs}, Assalam o Alaikum. Ek chhoti si yaad dehani, aap ke {amount} {dueDate} se baqi hain. Mumkin ho to is hafte ada kar dein. Bohat shukriya {signature} | {addressAs}، السلام علیکم۔ ایک چھوٹی سی یاد دہانی، آپ کے {amount} {dueDate} سے باقی ہیں۔ ممکن ہو تو اس ہفتے ادا کر دیں۔ بہت شکریہ {signature} |

### Reminder 2 (firm, day 15, the booker will visit)

| | Roman Urdu | Urdu |
|---|---|---|
| a | Assalam o Alaikum {addressAs}, aap ka {amount} ka payment kaafi din se ruka hua hai. Hamare numainde {booker} is hafte aap ke paas aayenge, meherbani kar ke payment tayyar rakhiye ga. Koi masla ho to mujhe bata dein, mil kar hal nikal lete hain. {signature} | السلام علیکم {addressAs}، آپ کی {amount} کی ادائیگی کافی دن سے رکی ہوئی ہے۔ ہمارے نمائندے {booker} اس ہفتے آپ کے پاس آئیں گے، مہربانی کر کے ادائیگی تیار رکھیے گا۔ کوئی مسئلہ ہو تو مجھے بتا دیں، مل کر حل نکال لیتے ہیں۔ {signature} |
| b | {addressAs}, Assalam o Alaikum. Aap ka {amount} ka hisaab {dueDate} se baqi hai, ab {daysLate} din ho gaye hain. {booker} jald aap se milenge, payment unhein de dijiye ga. Shukriya {signature} | {addressAs}، السلام علیکم۔ آپ کا {amount} کا حساب {dueDate} سے باقی ہے، اب {daysLate} دن ہو گئے ہیں۔ {booker} جلد آپ سے ملیں گے، ادائیگی انہیں دے دیجیے گا۔ شکریہ {signature} |

With no booker, the booker sentence becomes "Hamara numainda jald aap se raabta karega." /
"ہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔"

### Reminders 3 to 6 (short)

| | Roman Urdu | Urdu |
|---|---|---|
| a | {addressAs}, {amount} abhi tak baqi hain. Aaj kal mein ada kar dein to bohat meherbani hogi. {signature} | {addressAs}، {amount} ابھی تک باقی ہیں۔ آج کل میں ادا کر دیں تو بہت مہربانی ہوگی۔ {signature} |
| b | Assalam o Alaikum {addressAs}, payment ka intezar hai ({amount}). Jitna ho sake aaj bhej dein, baqi baad mein dekh lete hain. {signature} | السلام علیکم {addressAs}، ادائیگی کا انتظار ہے ({amount})۔ جتنا ہو سکے آج بھیج دیں، باقی بعد میں دیکھ لیتے ہیں۔ {signature} |
| c | {addressAs}, aap ka {amount} ka hisaab {daysLate} din se ruka hai. Koi masla hai to bata dein, warna jald ada kar dein. Shukriya {signature} | {addressAs}، آپ کا {amount} کا حساب {daysLate} دن سے رکا ہوا ہے۔ کوئی مسئلہ ہے تو بتا دیں، ورنہ جلد ادا کر دیں۔ شکریہ {signature} |

The **manual bulk reminders** from the Credits list use these short versions, with the full
balance as `{amount}`.

### Thank-you (a payment received, money still owed)

| | Roman Urdu | Urdu |
|---|---|---|
| a | {addressAs}, {amount} mil gaye, bohat shukriya! Ab {balance} baqi hain. {signature} | {addressAs}، {amount} مل گئے، بہت شکریہ! اب {balance} باقی ہیں۔ {signature} |
| b | Shukriya {addressAs}, aap ki payment {amount} pohanch gayi hai. Baqi hisaab {balance} hai. {signature} | شکریہ {addressAs}، آپ کی ادائیگی {amount} پہنچ گئی ہے۔ باقی حساب {balance} ہے۔ {signature} |

### Thank-you (account clear)

| | Roman Urdu | Urdu |
|---|---|---|
| a | {addressAs}, {amount} mil gaye. Aap ka hisaab bilkul clear hai, hamesha saath dene ka shukriya! {signature} | {addressAs}، {amount} مل گئے۔ آپ کا حساب بالکل صاف ہے، ہمیشہ ساتھ دینے کا شکریہ! {signature} |
| b | Shukriya {addressAs}! {amount} mil gaye aur aap ka poora hisaab clear ho gaya hai. Allah aap ke karobar mein barkat de. {signature} | شکریہ {addressAs}! {amount} مل گئے اور آپ کا پورا حساب صاف ہو گیا ہے۔ اللہ آپ کے کاروبار میں برکت دے۔ {signature} |

### New invoice (the caption on the invoice PDF)

| | Roman Urdu | Urdu |
|---|---|---|
| a | Assalam o Alaikum {addressAs}, aaj ki khareedari ka shukriya. Bill saath hai: {total} ka, aap ne {paid} de diye. Ab kul hisaab {balance} hai, {dueDate} tak clear kar dijiye ga. {signature} | السلام علیکم {addressAs}، آج کی خریداری کا شکریہ۔ بل ساتھ ہے: {total} کا، آپ نے {paid} دے دیے۔ اب کل حساب {balance} ہے، {dueDate} تک صاف کر دیجیے گا۔ {signature} |
| b | {addressAs}, aap ka aaj ka bill ({invoiceNumber}) saath bhej rahe hain. Bill {total} ka hai aur ab tak ka kul hisaab {balance} ban gaya hai. {dueDate} tak ada kar dein to meherbani. Shukriya {signature} | {addressAs}، آپ کا آج کا بل ({invoiceNumber}) ساتھ بھیج رہے ہیں۔ بل {total} کا ہے اور اب تک کا کل حساب {balance} بن گیا ہے۔ {dueDate} تک ادا کر دیں تو مہربانی۔ شکریہ {signature} |

When nothing is paid on the sale, the "aap ne {paid} de diye" clause is left out of version a.

### New invoice (nothing owed afterwards)

| | Roman Urdu | Urdu |
|---|---|---|
| a | Assalam o Alaikum {addressAs}, aaj ki khareedari ka shukriya. Bill saath hai, {total} ka, poora ada ho gaya. Phir khidmat ka mauqa dijiye ga. {signature} | السلام علیکم {addressAs}، آج کی خریداری کا شکریہ۔ بل ساتھ ہے، {total} کا، پورا ادا ہو گیا۔ پھر خدمت کا موقع دیجیے گا۔ {signature} |

### Order booker messages (wording only; sending is part 4)

**The list at 3 PM the day before the route**, sent right after the challan PDF:

Roman Urdu:
```
{bookerName}, kal {routeDay} ko {areas} ka round hai. Challan upar bhej diya hai. In customers se khaas taur par wasooli karni hai:
1. {name}, {amount}, {daysLate} din se baqi. Is pe khaas zor dena, kaafi der ho gayi hai.
2. {name}, {amount}, {daysLate} din
…
Shukriya {signature}
```
Urdu:
```
{bookerName}، کل {routeDay} کو {areas} کا راؤنڈ ہے۔ چالان اوپر بھیج دیا ہے۔ ان گاہکوں سے خاص طور پر وصولی کرنی ہے:
1. {name}، {amount}، {daysLate} دن سے باقی۔ اس پر خاص زور دینا، کافی دیر ہو گئی ہے۔
2. {name}، {amount}، {daysLate} دن
…
شکریہ {signature}
```
- **Order:** customers are listed most days late first.
- **The "khaas zor dena" sentence** is added only for customers in Warning or Needs a visit.
- **Long lists:** the first 15 are listed, followed by "Baqi {n} customers challan mein dekh lein." /
  "باقی {n} گاہک چالان میں دیکھ لیں۔"
- **No late customers:** the message is "{bookerName}, kal {routeDay} ko {areas} ka round hai.
  Challan upar bhej diya hai. Mashallah is round mein koi late customer nahi. Shukriya {signature}" /
  "{bookerName}، کل {routeDay} کو {areas} کا راؤنڈ ہے۔ چالان اوپر بھیج دیا ہے۔ ماشاءاللہ اس راؤنڈ میں کوئی تاخیر والا گاہک نہیں۔ شکریہ {signature}"

**The day-15 collection alert**

| | Roman Urdu | Urdu |
|---|---|---|
| a | {bookerName}, {name} ({area}) ka {amount} {dueDate} se baqi hai. Us taraf jayen to zaroor wasool kar lein. Phone: {phone}. Shukriya {signature} | {bookerName}، {name} ({area}) کے {amount} {dueDate} سے باقی ہیں۔ اس طرف جائیں تو ضرور وصول کر لیں۔ فون: {phone}۔ شکریہ {signature} |
| b | {bookerName}, ek zaroori wasooli: {name}, {area}. {amount} {daysLate} din se ruka hua hai. Is hafte mil kar le lein. Phone {phone}. {signature} | {bookerName}، ایک ضروری وصولی: {name}، {area}۔ {amount} {daysLate} دن سے رکا ہوا ہے۔ اس ہفتے مل کر لے لیں۔ فون {phone}۔ {signature} |

### Where the wording lives

All wording lives in one module, `whatsapp/templates.ts`, as pure functions per language and
version, so parts 3 and 4 reuse it. Unit tests cover every version in both languages, the
signature rules, the `addressAs` fallback, the no-booker line, the left-out clauses, and the rotation
order.

## Settings

**New single-row `RecoverySettings`** (it applies even when WhatsApp is off, because the status and
Warning are shown in the app):
- `agreedDays` 7 (1–60)
- `reminder2Day` 15 (> `agreedDays` + 1, ≤ 90)
- `repeatEveryDays` 4 (1–30)
- `maxReminders` 6 (2–20)
- `warningDay` 21 (> `agreedDays`, ≤ 120)

Editing needs `business.manage`. It is shown in Settings → Recovery.

**`WhatsAppSettings` changes:**
- Add `messageLanguage` (`ROMAN_URDU` default, or `URDU`).
- Add `senderName` (optional text, up to 40 characters): the person who signs the messages.
- Add `autoSendThankYou` and `autoSendThankYouSince`.
- `remindersEnabled` now switches the ladder on or off. Turning it on sets `remindersSince`, and
  ladder steps whose day is before that are not sent. Turning it on mid-ladder sends only the step
  due next on or after that day, never a back-catalogue.
- `reminderFrequency`, `reminderWeekday` and `reminderMonthDay` are no longer used and are removed
  from the UI. The columns stay for now; dropping them is a later clean-up.

## Where it shows in the app

- **Recovery challan PDF:** unchanged.
- **Credits list (customers):** new columns **Overdue**, **Due date** and **Days late**, and a
  **status badge**:
  Late / ⚠ Warning / Needs a visit, plus a "Paused" tag. A **status filter** (All owing / Late /
  Warning / Needs a visit / Paused). Sorting by days late.
- **Customer page:** the status badge, overdue amount, clock date, next reminder (step and date),
  and the Pause/Resume button.
- **Customer form:** a new optional field, "Bulane ka naam (messages mein)", filling `addressAs`.
- **Settings → WhatsApp:** the message language, the sender name, and a preview that shows each
  message filled in with an example customer, in both languages.
- **WhatsApp log:** ladder reminders show "Reminder 2 of 6" alongside the existing automatic tag.

## Performance

The status is computed from the ledger on every read, so the read must stay small:

- One SQL query finds, per owing customer, the entries **after the last point where their running
  balance was ≤ 0**, using a window function over `(customerId, createdAt, id)`. Everything before
  that point is fully settled under first-in-first-out and cannot affect the result. The result goes
  through the pure function in memory.
- Budget: the Credits list with the status filter answers in **under 300 ms** for 5,000 customers and
  200,000 ledger rows on the local database. This is measured with a seeded benchmark test during
  implementation. If it is missed, the fallback is a cache table rebuilt by the sweeper. That is a
  plan change to bring back for review, not something done silently.

## Errors and edge cases

- Settings validation errors use the existing field-error shape.
- A customer with an advance (negative balance) is `CLEAR`.
- A clock date in the future (clock skew) is treated as today.
- Opening balances are charges dated at their entry, so a customer imported with an old balance
  starts at day 0 on the import date. They are not instantly in Warning.
- If WhatsApp is disconnected for days, the status keeps moving and only the latest due step is sent
  on reconnection.
- Two sweepers never double-queue: the dedupe key is unique.

## Testing

- **Unit (pure):** `recoveryStatus` over E1–E9, plus the step-day table for default and changed
  settings, resume behaviour, pause, the future clock, and advances. `templates.ts` for every message,
  both languages, the clear and not-clear variants, and the due line left out.
- **Integration:** the ladder sweeper queues the right step and is idempotent, respects the 24-hour
  gap including manual bulk reminders, catches up with only the latest step, skips opted-out, paused
  and no-phone customers, and starts a new ladder after a reset. The render-time re-check skips when
  the customer has paid. The thank-you sweeper skips sale-time payments and reversed payments. The
  settings endpoints validate.
- **Benchmark:** the performance budget above.
- **Client:** the Credits list status column and filter, the Pause/Resume buttons, the Recovery
  settings form validation, and the language selector.

## Not in this part

- The payment image (part 3) and booker messages (part 4).
- Per-invoice or per-customer payment terms.
- Promise-to-pay dates.
- Measuring which reminders led to payment.
