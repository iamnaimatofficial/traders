# Staff pay (salary, sales %, recovery %) and the "never sold" return rule

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pay each person by salary, by commission, or by both, with separate percentages for sales and recovery, and refuse a return of goods the customer was never sold.

**Architecture:** One new server file works out a month's commission. The payroll table, the payslip form and the payslip all read it, so they cannot disagree. Pay settings stay on the user record. The return rule is enforced on the server and shown early on the return screen.

**Tech stack:** Express, Prisma, PostgreSQL, React, TanStack Query, Tailwind, vitest. No new packages.

**Status:** Approved 2026-12-31. Recovery is earned by the booker who made the credit sale. Built by 2027-01-01.

**Changed after review:** `SalesReturnItem.orderBookerId` became the table `SalesReturnSource`, which records every sale a returned item came from. One booker per item was wrong when several had sold the same product, and a bill could still be cancelled after its goods came back without it.

---

# Part 1: What will change

## Three ways to be paid

Set per person in Settings, Users.

| Paid by | Fields | Pay for the month |
| --- | --- | --- |
| Salary only | Salary | Salary |
| Commission only | % on sales, % on recovery | Commission |
| Salary + incentive | Salary, % on sales, % on recovery | Salary + commission |

Either percentage can be left empty, so "sales only" or "recovery only" works. At least one is needed for the last two types.

People already on commission keep their sales percentage, with recovery at 0%.

## How it is worked out

Example: salary Rs 30,000, 2% on sales, 4% on recovery.

| | Amount | Rate | Commission |
| --- | --- | --- | --- |
| Sales booked | Rs 500,000 | | |
| Less goods returned | − Rs 20,000 | | |
| Net sales | Rs 480,000 | 2% | Rs 9,600 |
| Recovery | Rs 200,000 | 4% | Rs 8,000 |
| **Commission** | | | **Rs 17,600** |
| Salary | | | Rs 30,000 |
| **Pay before deductions** | | | **Rs 47,600** |

- **Sales:** the full total of posted bills naming this person as order booker, cash and credit, in that month. This is the rule used today. A counter sale with no order booker named earns nobody a commission.
- **Returns:** taken off the sales of whoever booked the original sale, in the month the goods came back. This is new. The Order booker report shows sales before returns, so payroll shows both: booked and returned.
- **Recovery:** money customers paid later against credit. Cash paid at the time of sale is not recovery; it earns the sales percentage only.
- **Who earns the recovery (the user's choice):** the order booker whose credit sale the money pays off, oldest first. The dashboard and the Order booker report already count it this way, so payroll will match them. The other choice is whoever collected the money. The profile page counts it that way, and it depends on "Received by" being filled in on every payment.
- A month with more returns than sales earns Rs 0 on sales, never a minus.

## What you will see

**Users form**

```
Paid by        [ Salary + incentive  v ]
Salary         [ 30000 ]
% on sales     [ 2 ]      % on recovery  [ 4 ]
```

**Payroll table**, before the payslip is made. The month so far is shown, so it grows during the month.

```
Employee       Salary    Sales commission       Recovery commission    Deductions   Net (projected)
Bilal Ahmed    30,000    9,600                  8,000                  − 2,000      45,600
Order Booker             2% of 480,000          4% of 200,000
```

**Create payslip** opens with both commission lines already filled in, and they can be changed or removed:

```
Salary                                     30,000
Commission   Sales, 2% of Rs 480,000        9,600
Commission   Recovery, 4% of Rs 200,000     8,000
Deduction    Advance recovery             − 2,000
Net                                        45,600
```

If the month has not ended, the form says the commission only counts up to today.

The printed payslip shows the same lines. Once made, it never changes, so money entered later for that month is not added by itself.

## Returns

- A product never sold to that customer cannot be added or saved: "Tapal Tea was never sold to Al-Madina Store, so it cannot be returned."
- The same goes for quantity. If 5 were sold and 8 come back, 3 were never sold, so only 5 can be saved. Earlier returns count.
- Walk-in customers share one record, so the check is against everything ever sold to walk-ins.
- **Effect to know about:** goods sold before this system was in use have no bill here, so they cannot be returned.

## Not included

- Different percentages per product, targets or slabs.
- Commission for staff whose role cannot book orders. Bills only name order bookers, as today.

---

# Part 2: Build steps

## Global constraints

- Work in `C:\Users\Naimat16 PC\Documents\client` only. ZarCloud is not touched.
- Do not commit or push. The user asks for that separately.
- Test only against the throwaway PostgreSQL on 127.0.0.1:5499, never 5432.
- Money is a decimal string on the wire and `Prisma.Decimal` on the server. Commission is rounded per part to 2 places, half up.
- Keep the app's current look and its existing shared components.
- `commissionRate` keeps its name and means the sales percentage.

## Review focus

1. A receipt paying off two bookers' credit: each gets only their own part.
2. A bill cancelled after its month: its sales and its credit both leave the commission.
3. A return in a later month than its sale: it lowers the month it came back, not the month sold.
4. A sale at 11:30 pm Karachi time on the last day: it counts in that month.
5. Two returns of the last items saved at the same moment: only one is saved.

Each has a test below, marked (R1) to (R5).

## Task 1: Refuse returns of goods never sold

**Files:** modify `server/src/modules/sales-returns/sales-return.service.ts` (`resolveLines`), `client/src/features/returns/return-lines.ts`, `return-product-picker.tsx`, `return-line-row.tsx`, `return-form-page.tsx`; tests `server/tests/integration/sales-returns.test.ts`, `client/src/features/returns/return-lines.test.ts`, `return-form-page.test.tsx`.

**Produces:** `WorkedLine.blocked: string | null`, the reason a line cannot be saved.

- [ ] Replace the test "uses the list price for something never sold to them" with "refuses something never sold to them": `otherCustomerId` returning tea gives 422, the message names the product and customer, and no `SalesReturn` row or stock movement exists.
- [ ] Add server tests. With 10 pkt of tea sold: 11 is refused; 6 + 5 on two lines is refused; 6 saved then 5 is refused with "Only 4 pkt"; 1 carton of 24 is refused; a cancelled bill's goods count as never sold; a cancelled return frees its quantity; two returns of 10 at once save exactly one (R5).
- [ ] Three existing places return more than was sold, or something never sold. Sell the goods first so each still proves its own point: "converts the last price paid into any unit" (1 carton), "refuses more cash than the return is worth, or than is in the drawer" (50 pkt), and the setup of "the list" (rice to `otherCustomerId`).
- [ ] Run `npx vitest run tests/integration/sales-returns.test.ts`. The new tests fail.
- [ ] In `resolveLines`, refuse when `purchases` has no entry, and keep a running `bought − returned` per product across all lines, bill lines included. The product lock taken before this step already covers R5.
- [ ] Client: in `work()`, set `blocked` for both cases. The picker disables Add and shows it, the line shows it as an error, and Save goes to the first blocked line. Walk-ins get the same check while their price rule stays as it is.
- [ ] Client tests: a never-sold product cannot be added; 11 of 10 blocks Save; a line turns blocked when the customer is changed.
- [ ] Both suites pass.

## Task 2: Store the pay settings

**Files:** modify `server/prisma/schema.prisma`, `server/src/modules/users/users.schema.ts`, `users.service.ts`, `sales-returns/sold-lines.ts`, `sales-return.service.ts`; create `server/prisma/migrations/20261231190000_salary_and_incentive/migration.sql`; tests `server/tests/integration/users.test.ts`, `sales-returns.test.ts`, `server/tests/unit/validation.test.ts`.

**Produces:** `SalaryType` value `SALARY_COMMISSION`; `User.recoveryRate Decimal(5,2) default 0`; `SalesReturnItem.orderBookerId uuid null`; `recoveryRate: string` on the user API.

- [ ] Write failing tests. Users: salary 30000 + 2 + 4 is saved and read back; `COMMISSION` with recovery only is accepted; either commission type with both rates 0 is refused on `commissionRate`; `SALARY_COMMISSION` without a salary is refused on `salary`; a rate of 101 is refused; switching to `FIXED` zeroes both rates; an edit that leaves pay out keeps all three figures.
- [ ] Write failing tests. Returns: a line from a bill stores that bill's booker; a line without a bill stores the booker of the customer's latest sale of that product.
- [ ] Write the migration: add the enum value, the rate column, and the booker column with its index and foreign key (`ON DELETE RESTRICT`). It changes no existing rows.
- [ ] Extend `payShape`, `requirePayForType`, `payColumns` and the update check. Add `orderBookerId` to `Purchases` and `BillLine`, and save it on each return line.
- [ ] Tests pass.

## Task 3: Work out the commission

**Files:** create `server/src/modules/payroll/commission.ts`, `server/tests/integration/commission.test.ts`.

**Consumes:** `recoveryByBooker(range)`, `returnsIn(range)`.

**Produces:**

```ts
export interface CommissionPart { base: string; rate: string; amount: string }
export interface Commission {
  sales: CommissionPart & { sold: string; returned: string; invoiceCount: number };
  recovery: CommissionPart;
  total: string;
}
export interface PaidStaff { id: string; salaryType: SalaryType; commissionRate: Prisma.Decimal; recoveryRate: Prisma.Decimal }
/** Keyed by user id. People on salary only are absent. */
export function commissionFor(staff: PaidStaff[], month: string, timeZone: string): Promise<Map<string, Commission>>;
```

- [ ] Write failing tests. The worked example above gives exactly 9600, 8000 and 17600; cash paid with a sale earns no recovery; (R1) a Rs 1,000 receipt clearing Rs 600 of one booker and Rs 400 of another gives 24 and 16 at 4%; (R2); (R3); (R4); returns above sales give sales commission 0 and leave recovery alone; 2.5% of 333.33 rounds to 8.33; someone on salary only is absent.
- [ ] Add a test that recovery here equals the Order booker report's figure for the same month.
- [ ] Implement with one grouped query for sales and one for returns. Call `recoveryByBooker` once, and only when someone has a recovery rate.
- [ ] Tests pass.

## Task 4: Use it in payroll

**Files:** modify `server/src/modules/payroll/payroll.service.ts`; tests `server/tests/integration/payroll.test.ts`, `payslip-document.test.ts`.

**Produces:** `EmployeePayrollRow` gains `recoveryRate: string` and `commission: Commission | null`; `projectedNet` becomes salary + commission − standing deductions. `PayslipDraft.suggestedCommission` is replaced by `commission: Commission | null`, `commissionLines: PayslipLineView[]` and `monthOpen: boolean`.

- [ ] Write failing tests. The overview row for the example, with a Rs 2,000 deduction, has projected net 45600. The draft has lines "Sales, 2% of Rs 480,000" and "Recovery, 4% of Rs 200,000"; a part worth 0 gives no line. A payslip for `SALARY_COMMISSION` stores base 30000, and its PDF shows basic salary and both lines. `setSalary` works for `SALARY_COMMISSION` and is still refused for `COMMISSION`. A sale added after the payslip changes nothing on it.
- [ ] Implement with one `paysSalary(type)` helper in place of the three `=== 'FIXED'` checks.
- [ ] Update the existing suggested-commission tests to the new shape, keeping what each one proves.
- [ ] Tests pass.

## Task 5: Users form and list

**Files:** modify `client/src/features/users/users.api.ts`, `user-form-dialog.tsx`, `users-panel.tsx`; tests `users-panel.test.tsx`.

- [ ] Write failing tests. Each type shows only its own fields; "Salary + incentive" sends all three figures; both rates empty shows "Enter a percentage on sales, on recovery, or both."; the list shows "Rs 30,000 + 2% sales, 4% recovery".
- [ ] Implement with options Salary only, Commission only, Salary + incentive.
- [ ] Tests pass.

## Task 6: Payroll table and payslip form

**Files:** modify `client/src/features/payroll/payroll.api.ts`, `payroll-month-panel.tsx`, `payslip-form-dialog.tsx`; tests `payroll-month-panel.test.tsx`, `payslip-form-dialog.test.tsx`.

- [ ] Write failing tests. The table shows both commission amounts with their rate and base; someone on salary only shows a dash; the form opens with both commission lines filled in and the net at Rs 45,600; removing one lowers the net; the "counts up to today" note shows only while `monthOpen`; editing an existing payslip adds no lines.
- [ ] Implement. The "Bonus / commission" column becomes "Sales commission" and "Recovery commission", with the payslip's own additions shown once a payslip exists. Remove the "Add it" suggestion box.
- [ ] Tests pass.

## Task 7: Guides and full check

**Files:** modify `docs/PAYROLL.md`, `docs/SALES_RETURNS.md`.

- [ ] Update both guides: the three pay types, what counts as sales and recovery, and the return rule.
- [ ] Run type checks, lint, all client tests and all server tests (server in four parallel parts).
- [ ] In a browser with a throwaway shop: set up one person of each type, make sales, a recovery and a return, check the payroll table against hand-worked figures, make and print a payslip, and try to return something never sold. Check phone width and dark mode.

## Going live

`npm run db:deploy` in `server` on the live database first, then the new server. One run covers this and the customer returns update.
