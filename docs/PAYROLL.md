# Payroll

Salaries, standing deductions and payslips for the staff. Found under **Records →
Payroll**. It is private by design: nobody sees pay until an administrator grants
them one of the two payroll permissions.

## Who can do what

| Permission | Allows |
| --- | --- |
| `payroll.view` | See every employee's salary, deductions and payslips; print and download a payslip |
| `payroll.manage` | Everything above, plus change salaries, manage standing deductions, create and edit payslips, mark them paid or unpaid, cancel them |

Administrators were given both by a migration. Staff and Order Booker roles get
neither; grant them in **Settings → Roles → Payroll**. A viewer sees the same screens
with every action removed.

## The two tabs

**Payroll** is the working view for one month (choose it with the month field):

| Column | Meaning |
| --- | --- |
| Employee | Name, role, and the commission rate for anyone paid by commission |
| Base salary | The fixed monthly salary. A small pencil beside it changes it (fixed-salary employees, until a payslip exists for the month) |
| Standing deductions | What is taken every month — click it to manage them |
| Bonus / commission | What was added on this month's payslip |
| Net salary | The payslip's net once it exists; before then a **projected** net (base less standing deductions), labelled as such |
| Status | *No payslip*, *Unpaid*, *Paid* |

Cards above the table total the month: employees, net payroll, paid, unpaid.

**Payslips** is the record of every payslip ever made, newest month first, filterable
by month, status and name. Cancelled payslips stay in the record but never count
towards a month's totals.

## Standing deductions

Per employee, with a **title** and an amount, switched on or off: an advance being
recovered, a loan instalment, a uniform. They are *templates*. A payslip copies the
ones that are on when it is created; changing or deleting one later never alters a
payslip that already exists.

## Creating a payslip

**Create payslip** opens a form that starts with the employee's base salary and their
standing deductions already on it. Add what is particular to this month:

| Type | Effect |
| --- | --- |
| Bonus, Commission, Allowance | Added to the pay |
| Deduction | Taken off the pay |

Each line has a title that prints on the payslip. A running total shows as you type,
but the **server totals the payslip again** and that is the figure stored and printed —
nothing in the browser can post its own arithmetic onto a signed document.

*Suggested commission.* For anyone with a commission rate, the form offers the figure
worked out from the month's sales — the rate applied to the total of their **posted**
invoices (drafts and cancelled sales left out) booked in that month, for the invoices
where they are the order booker — shown with how it was worked out, and added only when
you press **Add it**. It is a suggestion: what counts as the commission base is a
shop's own rule, so edit it freely.

Rules the server enforces:

- One live payslip per employee per month. A cancelled one frees the month.
- Not for a month that has not started, and not for someone who is no longer active.
- The net salary must be above zero; deductions cannot exceed the pay.
- At most **24 lines**, so a payslip always fits on one page.
- Employee name, role, CNIC, base salary and every line are **copied onto the payslip**,
  so it reads the same years later whatever happens to the employee record.

An **unpaid** payslip can be edited (its lines and notes; the base salary stays as it
was made). To start over, cancel it and make a new one.

## Paying

**Mark paid** asks how it was paid (Cash, Bank, anything), the date (today or earlier),
and an optional reference. It then:

1. marks the payslip **Paid**; and
2. records one **Salaries expense** for the net amount, dated the day it was paid.

So the cash book, the daily cash summary and net profit all see the money leave without
knowing payroll exists. A method that is configured as cash counts as cash; one that is
not does not.

**Mark unpaid** undoes it: the payslip returns to unpaid and exactly the expense it
recorded is removed. Use it for a payment marked by mistake. A paid payslip cannot be
edited or cancelled until it is marked unpaid.

## The printed payslip

**Print** previews the PDF exactly as it will print; **Download PDF** saves it. One A4
page, black on white like every printable here:

- letterhead (logo, name, address, phones) and the pay period;
- employee, role, CNIC, payslip number;
- **Earnings** (basic salary and additions) beside **Deductions**, each with its total;
- **net salary payable** in figures and in words;
- status — **UNPAID** or **PAID** with when, how and the reference — and a diagonal
  CANCELLED watermark on a withdrawn payslip;
- notes;
- the **signature block** at the foot: *"I acknowledge that I have received the net
  salary stated above, in full."* with lines for the **employee's signature**, **prepared
  by** (printed with the preparer's name) and the **authorised signature**, each with a
  date line.

The same layout is shown on the payslip's page in the app.

## Data

New tables: `EmployeeDeduction`, `Payslip`, `PayslipLine`, and one counter on
`Business` (`nextPayslipNumber`, for `PS-000001`). Migrations
`20261023000000_payroll` and `20261023000100_payroll_permissions`.

## Not included

- No tax, EOBI or provident-fund calculation: add those as deductions by hand.
- No attendance or overtime tracking: add overtime as an allowance.
- No bulk "create every payslip at once": each is made deliberately, because each is
  signed.
- Payslips are not sent on WhatsApp.
