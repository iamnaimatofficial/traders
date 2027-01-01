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

## How a person is paid

Set for each person in **Settings → Users → Pay**.

| Paid by | What to fill in | Pay for the month |
| --- | --- | --- |
| Salary only | Salary | The salary |
| Commission only | % on sales, % on recovery | The commission |
| Salary + incentive | Salary, % on sales, % on recovery | The salary and the commission |

Either percentage can be left empty; the last two types need at least one.

- **Sales** are the full totals of posted invoices that name the person as order booker,
  dated in that month, cash and credit. Drafts and cancelled invoices do not count, and a
  sale with no order booker earns nobody a commission. Goods returned in the month come off
  the sales of whoever booked the original sale, in the month they came back. If more came
  back than was sold, sales commission is zero, never a minus. Goods brought back without their bill are matched
  to that customer's newest sales that still have some of them.
- **Recovery** is money customers paid later that cleared credit this person sold, oldest
  credit first, whoever collected it. The dashboard and the Order booker report show the
  same figure. Cash taken at the time of sale is part of the sale, not recovery.

Example: 2% of sales and 4% of recovery, on a salary of 30,000. Sales of 500,000 less 20,000
returned is 480,000, so 9,600. Recovery of 200,000 gives 8,000. Pay is 47,600.

## The two tabs

**Payroll** is the working view for one month (choose it with the month field):

| Column | Meaning |
| --- | --- |
| Employee | Name, role, and the percentages for anyone paid commission |
| Salary | The monthly salary. A small pencil beside it changes it (until a payslip exists for the month) |
| Sales commission | What sales have earned in the month so far, with the percentage and the sales it is of |
| Recovery commission | The same for recovery |
| Standing deductions | What is taken every month — click it to manage them |
| Net salary | The payslip's net once it exists, with what was added to the salary on it; before then a **projected** net (salary and commission less standing deductions), labelled as such. Under it, where the payslip stands: *No payslip*, *Unpaid*, *Paid* |

The commission columns always show the month as it stands now. A payslip keeps the figures
it was made with, so the two can differ if money came in after it was made.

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

**Create payslip** opens a form that starts with the employee's base salary, the month's
commission and their standing deductions already on it. Add what is particular to this month:

| Type | Effect |
| --- | --- |
| Bonus, Commission, Allowance | Added to the pay |
| Deduction | Taken off the pay |

Each line has a title that prints on the payslip. A running total shows as you type,
but the **server totals the payslip again** and that is the figure stored and printed —
nothing in the browser can post its own arithmetic onto a signed document.

*Commission.* Sales and recovery each get their own line, titled with how it was worked out
("Sales commission, 2% of 480,000"). A note above shows what was sold, returned and
recovered. Change or remove the lines like any other. While the month is still running, the
note says the commission counts only up to today: make the payslip after the month ends to
include all of it.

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
`20261023000000_payroll` and `20261023000100_payroll_permissions`. Migration
`20261231190000_salary_and_incentive` adds the third pay type, `User.recoveryRate` and
the table `SalesReturnSource` (which sale each returned item came from). It changes no existing row: people already on commission
keep their sales percentage, with recovery at 0%. Run it (`npm run db:deploy` in `server`)
before the new server goes live.

## Not included

- No commission by product, targets or slabs, and none for a role that cannot book orders.
- No tax, EOBI or provident-fund calculation: add those as deductions by hand.
- No attendance or overtime tracking: add overtime as an allowance.
- No bulk "create every payslip at once": each is made deliberately, because each is
  signed.
- Payslips are not sent on WhatsApp.
