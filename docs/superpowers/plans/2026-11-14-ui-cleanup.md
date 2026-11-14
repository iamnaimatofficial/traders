# UI Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the app look plain and calm instead of template-made, and put today's and this month's profit at the top of the dashboard.

**Architecture:** Restyle the shared building blocks (`Card`, `Badge`, `EmptyState`, `StatTile`/`StatGrid`, `KpiCard`/`KpiBand`) so every screen changes at once, then reshape the dashboard and the sign-in page. The server's dashboard summary gains two profit figures taken from `getExpenseSummary`, the single place net profit is derived.

**Tech Stack:** React 19, Tailwind 3.4, TanStack Query 5, Vitest + Testing Library (client); Express, Prisma 7, Vitest + Supertest against PostgreSQL (server).

**Spec:** `docs/superpowers/specs/2026-11-14-ui-cleanup-design.md`

## Global Constraints

- No new dependencies. Tailwind stays on 3.x.
- Changed code uses only the semantic colour tokens (`ink`, `ink-muted`, `ink-subtle`, `line`, `surface`, `surface-sunken`, status tokens). No legacy names (`border-border`, `bg-card`, `text-muted-foreground`) in lines you touch.
- No icon badges, gradients, glows, blur, watermark icons, hover lift or `shadow-*` on figures, bands, cards or the sign-in card.
- The figure-tile DOM contract stays: the tile root is a `Card` (`data-slot="card"`); label and value are `<p>`; no `<div>` between them and the root.
- The client never computes a money total; it formats the strings the server sends (`formatMoney`).
- Labels are sentence case in plain English ("Customers owe", not "RECEIVABLE").
- Work on the current branch. One commit per task. No `Co-Authored-By` line in commit messages.
- Before the visual checks: the local database is three migrations behind (`npm run db:status`), so Customers, Payments and New sale fail locally. Ask the owner before running `npm run db:deploy`.

## Review Focus

1. A band with an odd number of cells at a 2-column width (the 3-cell reports band on a 768px tablet): the empty cell shows plain surface, never a grey block, and the outer edge has no doubled border. Checked in Task 2's visual step.
2. A long figure ("Rs 12,345,678.00") in a 4-cell band at 1024px with the sidebar open: it stays inside its cell (wraps if it must). Checked in Task 2's visual step.
3. Dark theme: the hairlines between cells and the hover background on linked cells are visible. Checked in Tasks 2 and 5.
4. A loss today (goods sold below cost, or expenses above gross profit): the figure is red and the minus sign shows. Test in Task 5.
5. Profit "today" follows the business time zone, like sales already do. Test in Task 4.

---

### Task 1: Quieter cards, tags, labels and empty states

**Files:**
- Modify: `client/src/components/ui/card.tsx`
- Modify: `client/src/components/ui/states.tsx`
- Modify: `client/src/styles/globals.css` (the `.overline` rule, ~line 666)
- Test: `client/src/components/ui/states.test.tsx` (create)

**Interfaces:**
- Produces: `EmptyState({ title?, description, action?, className?, compact?: boolean })`. Task 5 uses `compact`.

- [ ] **Step 1: Write the failing test** in `states.test.tsx`

```tsx
it('states an empty chart in one quiet block when compact', () => {
  const { container } = render(
    <EmptyState compact title="No sales in this period" description="Record a sale and it will appear here." />,
  );
  expect(screen.getByText('No sales in this period')).toBeInTheDocument();
  expect(screen.getByText('Record a sale and it will appear here.')).toBeInTheDocument();
  expect(container.querySelector('svg')).toBeNull();
  expect(container.firstElementChild).not.toHaveClass('min-h-56');
});

it('keeps the full empty state when not compact', () => {
  const { container } = render(<EmptyState title="Nothing here" description="Add one." />);
  expect(container.querySelector('svg')).not.toBeNull();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npm --prefix client test -- states.test`
Expected: the first test FAILS (an `svg` is found).

- [ ] **Step 3: Implement**
  - `EmptyState`: when `compact`, render a left-aligned `<div className="py-6">` holding the title as `<p className="text-body-sm font-medium text-ink">` and the description as `<p className="mt-0.5 text-caption text-ink-muted">`, then `action` if given. No `Shell`, no icon.
  - `Card`: `rounded-lg border border-line bg-surface text-ink` (drop `shadow-sm`, move to semantic tokens). `CardHeader`: `border-line`, description `text-ink-muted`.
  - `Badge`: `inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium`, tones from the status triples: neutral `bg-surface-sunken text-ink-muted`, success `bg-success-surface text-success`, warning `bg-warning-surface text-warning`, danger `bg-danger-surface text-danger`, accent `bg-accent-surface text-accent`.
  - `.overline`: `@apply text-caption font-medium text-ink-subtle;` (no `uppercase`). It is used by sidebar group labels, dialogs and tabs; DOM text does not change.

- [ ] **Step 4: Run the client suite**

Run: `npm --prefix client test`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/ui/card.tsx client/src/components/ui/states.tsx client/src/components/ui/states.test.tsx client/src/styles/globals.css
git commit -m "style(ui): flat cards, square tags, sentence-case labels, compact empty state"
```

---

### Task 2: Figures as a statement strip — `StatTile` and `StatGrid`

**Files:**
- Modify: `client/src/components/ui/stat-tile.tsx` (rewrite; delete the commented-out old version at the top)
- Modify: `client/src/components/ui/skeleton.tsx` (`StatBandSkeleton`)
- Modify: `client/src/features/dashboard/dashboard-page.tsx`, `client/src/features/payments/ledger-page.tsx`, `client/src/features/reports/reports-overview.tsx` (remove `icon=` / `accent=` props and unused icon imports; `className="lg:grid-cols-3"` on `StatGrid` becomes `columns={3}`; keep `mb-0` as `className`)
- Test: `client/src/components/ui/stat-tile.test.tsx` (create)

**Interfaces:**
- Produces:
  - `type StatTone = 'default' | 'success' | 'warning' | 'danger' | 'accent'`
  - `StatTile({ label: string; value: ReactNode; detail?: ReactNode; tone?: StatTone; emphasis?: 'hero' | 'primary' | 'secondary'; to?: string; className?: string })` — no `icon`, no `accent`.
  - `StatGrid({ children: ReactNode; title?: string; columns?: 3 | 4; className?: string })` — default `columns` 4. With `title`, it is a `<section>` labelled by an `<h2>` holding the title, so it has role `region`.
  - Task 3 builds `KpiCard` on `StatTile`; Task 5 uses `StatGrid title`.

- [ ] **Step 1: Write the failing tests** in `stat-tile.test.tsx` (render with `renderWithProviders(ui, { withSession: false })` for the router)

```tsx
it('keeps label, figure and detail in one card with no div between', () => {
  renderWithProviders(<StatTile label="Cash in hand" value="Rs 1,200.00" detail="Today in Rs 50.00" />, { withSession: false });
  const tile = screen.getByText('Cash in hand').closest('div') as HTMLElement;
  expect(tile).toHaveAttribute('data-slot', 'card');
  expect(within(tile).getByText('Rs 1,200.00')).toBeInTheDocument();
  expect(within(tile).getByText('Today in Rs 50.00')).toBeInTheDocument();
});

it('shows a dash for a figure that has not arrived', () => {
  renderWithProviders(<StatTile label="Sales" value={undefined} />, { withSession: false });
  expect(within(screen.getByText('Sales').closest('div') as HTMLElement).getByText('—')).toBeInTheDocument();
});

it('draws no icon or decoration, even as a link', () => {
  const { container } = renderWithProviders(<StatTile label="Low stock" value={2} to="/stock" />, { withSession: false });
  expect(container.querySelector('svg')).toBeNull();
  expect(screen.getByRole('link')).toHaveAttribute('href', '/stock');
  expect(within(screen.getByRole('link')).getByText('Low stock')).toBeInTheDocument();
});

it('colours the figure only when it is a state', () => {
  renderWithProviders(<><StatTile label="Net" value="-Rs 5.00" tone="danger" /><StatTile label="Sales" value="Rs 9.00" /></>, { withSession: false });
  expect(screen.getByText('-Rs 5.00')).toHaveClass('text-danger');
  expect(screen.getByText('Rs 9.00')).toHaveClass('text-ink');
});

it('names a titled band as a region holding its figures', () => {
  renderWithProviders(<StatGrid title="Today"><StatTile label="Sales" value="Rs 1.00" /></StatGrid>, { withSession: false });
  expect(within(screen.getByRole('region', { name: 'Today' })).getByText('Sales')).toBeInTheDocument();
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npm --prefix client test -- stat-tile`
Expected: "draws no icon" FAILS (the link arrow `svg`); "names a titled band" FAILS (no region).

- [ ] **Step 3: Implement**
  - `StatTile` cell: `Card` with `kpi-card relative rounded-none border-0 border-l border-t border-line bg-surface shadow-none`. Padding `px-5 py-4` sits on the `Link` (`block h-full`) when `to` is set, otherwise on the `Card`, so the whole cell is clickable. Linked cells: `transition-colors hover:bg-surface-sunken`, focus ring `focus-visible:outline-2 focus-visible:outline-focus focus-visible:-outline-offset-2` on the link.
  - Label `<p className="text-body-sm text-ink-muted">`. Value `<p>` with `mt-1 font-semibold tracking-tight tabular break-words` and `kpi-value-hero` / `kpi-value` / `text-h3` for `hero` / `primary` / `secondary`, plus the tone colour (`text-ink` by default). No `whitespace-nowrap`. Detail `<p className="mt-1 text-caption text-ink-muted">`.
  - `StatGrid` — the hairline trick, because the cells must divide cleanly at every column count and an empty last-row cell must show surface:

```tsx
<Wrapper /* <section aria-labelledby={id}> when title, else <div> */ className={cn('mb-6', className)}>
  {title && <h2 id={id} className="mb-2 text-body-sm font-semibold text-ink-muted">{title}</h2>}
  <div className="overflow-hidden rounded-lg border border-line bg-surface">
    <div className={cn('-m-px grid grid-cols-1 sm:grid-cols-2', columns === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4')}>
      {children}
    </div>
  </div>
</Wrapper>
```

  Each cell draws only its top and left hairline; the `-m-px` pushes the outermost ones under the clipped edge, and the outer border supplies the frame. `id` from `useId()`.
  - `StatBandSkeleton`: same outer/inner markup, each placeholder cell `border-l border-t border-line px-5 py-4` with the two bars.

- [ ] **Step 4: Run the client suite, typecheck and lint**

Run: `npm --prefix client test && npm --prefix client run typecheck && npm --prefix client run lint`
Expected: all PASS, no unused-import errors.

- [ ] **Step 5: Look at it**

With `npm run dev` running, sign in and open the Dashboard, Reports and a customer ledger at 1366px, 768px and 375px wide, light and dark. Check Review Focus 1–3. For Focus 2, temporarily pass `value="Rs 12,345,678.00"` to one dashboard tile, look at 1024px, then revert.

- [ ] **Step 6: Commit**

```bash
git add client/src/components/ui/stat-tile.tsx client/src/components/ui/stat-tile.test.tsx client/src/components/ui/skeleton.tsx client/src/features/dashboard/dashboard-page.tsx client/src/features/payments/ledger-page.tsx client/src/features/reports/reports-overview.tsx
git commit -m "style(ui): figures as one divided strip, without icon badges or washes"
```

---

### Task 3: Module-screen figures — `KpiCard` and `KpiBand`

**Files:**
- Modify: `client/src/components/ui/kpi-card.tsx`
- Modify: `client/src/components/ui/kpi-card.test.tsx`
- Modify (remove `icon=` / `accent=` and unused imports): `client/src/features/customers/customers-page.tsx`, `expenses/expenses-page.tsx`, `invoices/invoices-page.tsx`, `payments/payments-page.tsx`, `payroll/payroll-month-panel.tsx`, `products/products-page.tsx`, `recovery/recovery-page.tsx`, `stock/stock-page.tsx`, `suppliers/suppliers-page.tsx` (all under `client/src/features/`)
- Modify: `client/tailwind.config.ts` and `client/src/styles/globals.css` — remove every `tint-*` colour and `--tint-*` variable (light and dark), now unused.

**Interfaces:**
- Consumes: `StatTile` with `emphasis: 'hero' | 'primary'` (Task 2).
- Produces: `KpiCard({ label; value; detail?; tone?: 'default' | 'success' | 'warning' | 'danger'; size?: 'hero' | 'regular'; className? })` — no `icon`, no `accent`. `KpiBand` props unchanged.

- [ ] **Step 1: Write the failing test** — add to `kpi-card.test.tsx`, and drop `icon={Wallet}` and the `Wallet` import from the helper and the inline cards

```tsx
it('draws no icon, glow or watermark', () => {
  const { container } = render(<KpiBand label="Totals">{four}</KpiBand>);
  expect(container.querySelector('svg')).toBeNull();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npm --prefix client test -- kpi-card`
Expected: the new test FAILS (icons found).

- [ ] **Step 3: Implement**
  - `KpiCard` renders `<StatTile label value detail tone className emphasis={size === 'hero' ? 'hero' : 'primary'} />`. Delete `ACCENTS`.
  - `KpiBand`: wrap the loaded, pending and refreshing grids in Task 2's outer/inner band markup (drop the `gap-*` classes; keep `layout.grid` and `layout.span`). Pending cells: `border-l border-t border-line px-5 py-4` with a label bar and a figure bar, no chip bar.
  - Scope caption: each part a plain `<span className="font-medium text-ink">`, separated by `<span aria-hidden> · </span>`; no pill border or shadow.
  - Error banner: `rounded-lg`.

- [ ] **Step 4: Run the client suite, typecheck and lint; confirm the tokens are gone**

Run: `npm --prefix client test && npm --prefix client run typecheck && npm --prefix client run lint`
Expected: all PASS (the existing five-card hero test still passes).
Run: `git grep -n "tint-" -- client/src client/tailwind.config.ts`
Expected: no output.

- [ ] **Step 5: Look at it** — Sales invoices, Products and Stock (they load without the pending migrations) at 1366px and 375px, light and dark.

- [ ] **Step 6: Commit**

```bash
git add client/src/components/ui/kpi-card.tsx client/src/components/ui/kpi-card.test.tsx client/src/features client/tailwind.config.ts client/src/styles/globals.css
git commit -m "style(ui): plain figure bands on every module screen; drop identity tints"
```

---

### Task 4: Today's and this month's profit in the dashboard summary (server)

**Files:**
- Modify: `server/src/modules/dashboard/dashboard.service.ts`
- Test: `server/tests/integration/dashboard.test.ts`

**Interfaces:**
- Consumes: `getExpenseSummary({ dateFrom, dateTo })` from `expenses/expense.service.ts`; `localDateKey`, `enumerateDateKeys`, `monthRange` from `utils/date-range.ts`.
- Produces:
  - `export type ProfitFigures = Pick<ExpenseSummary, 'revenue' | 'costOfGoodsSold' | 'grossProfit' | 'expenses' | 'expenseCount' | 'netProfit'>`
  - `DashboardSummary.profit: { today: ProfitFigures; month: ProfitFigures }` — JSON at `GET /api/dashboard/summary` → `data.profit`. Task 5 reads it.

- [ ] **Step 1: Write the failing tests** — in `describe('sales figures')` and `describe('date boundaries follow the business timezone')`

```ts
it("reports today's and this month's profit with the Profit and loss report's own arithmetic", async () => {
  const rentId = (await prisma.expenseCategory.create({ data: { name: 'Shop rent' }, select: { id: true } })).id;
  // Revenue 2000, cost 200 (2 × the fixture's 100) → gross 1800; expense 500 → net 1300.
  await sell([[riceId, '2', '1000']]).expect(201);
  await request(app).post('/api/expenses').set('Cookie', adminCookies)
    .send({ categoryId: rentId, amount: '500', paymentMethod: 'Cash' }).expect(201);

  const { profit } = (await summary()).body.data;
  const expected = { revenue: '2000', costOfGoodsSold: '200', grossProfit: '1800', expenses: '500', expenseCount: 1, netProfit: '1300' };
  expect(profit.today).toEqual(expected);
  expect(profit.month).toEqual(expected);
});

it('files profit on the local day, like sales', async () => {
  const business = await prisma.business.findFirstOrThrow();
  await prisma.business.update({ where: { id: business.id }, data: { timezone: KARACHI } });
  const now = new Date('2026-09-02T06:00:00.000Z'); // 11:00 on 2 September in Karachi
  const invoice = await sell([[riceId, '1', '640']]).expect(201);
  await prisma.invoice.update({ where: { id: invoice.body.data.invoice.id }, data: { date: new Date('2026-09-01T18:00:00.000Z') } });

  const result = await getSummary(now);
  expect(result.profit.today.revenue).toBe('0');
  expect(result.profit.month.revenue).toBe('640');
});
```

The empty-system test (`reports zeroes and empty lists…`) also gains: `profit.today` and `profit.month` both equal `{ revenue: '0', costOfGoodsSold: '0', grossProfit: '0', expenses: '0', expenseCount: 0, netProfit: '0' }`.

- [ ] **Step 2: Run them and see them fail**

Run: `npm --prefix server run test:integration -- dashboard`
Expected: the three cases FAIL (`profit` is undefined).

- [ ] **Step 3: Implement** in `getSummary`: `todayKey = localDateKey(now, tz)`, `monthStartKey = enumerateDateKeys(month, tz)[0]`; add `getExpenseSummary({ dateFrom: todayKey, dateTo: todayKey })` and `getExpenseSummary({ dateFrom: monthStartKey, dateTo: todayKey })` to the existing `Promise.all`; return `profit: { today, month }` mapped through a `profitFigures(summary: ExpenseSummary): ProfitFigures` helper that keeps only the six fields.

- [ ] **Step 4: Run the server suites**

Run: `npm --prefix server run test:integration -- dashboard && npm --prefix server run typecheck`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/modules/dashboard/dashboard.service.ts server/tests/integration/dashboard.test.ts
git commit -m "feat(dashboard): today's and this month's profit in the summary"
```

---

### Task 5: Dashboard with profit first

**Files:**
- Modify: `client/src/features/dashboard/dashboard.api.ts`
- Modify: `client/src/features/dashboard/dashboard-page.tsx`
- Modify: `client/src/features/dashboard/dashboard-page.test.tsx`

**Interfaces:**
- Consumes: `data.profit` (Task 4), `StatGrid title` (Task 2), `EmptyState compact` (Task 1).
- Produces: `interface DashboardProfitFigures { revenue: string; costOfGoodsSold: string; grossProfit: string; expenses: string; expenseCount: number; netProfit: string }`; `DashboardSummary.profit: { today: DashboardProfitFigures; month: DashboardProfitFigures }`.

Page layout, top to bottom:
- `PageHeading` title **"Dashboard"**, description `` `${formatDate(today)} · ${timezone with _ as space}` ``, same three action buttons.
- `<StatGrid title="Today">`: **Sales** (`sales.todayTotal`; detail `"3 invoices"`, plus `" · Rs 3,000.00 on credit"` when `creditGiven > 0`) · **Received** (`todayMoney.received`; detail `"4 receipts · includes recoveries"`; `to="/payments"`) · **Cash in hand** (`cash.inHand`; detail line `"Today in Rs 4,500.00 · out Rs 1,250.00"`, plus a second line `"No opening balance set — movement only"` in `text-warning` when `cash.openingDate` is null) · **Gross profit** (`profit.today.grossProfit`, `tone="danger"` when negative; detail `"Net Rs 800.00 after today's expenses"`).
- `<StatGrid title="This month">`: **Sales** (`sales.monthTotal`; detail `"41 invoices"`) · **Gross profit** (`profit.month.grossProfit`; detail `"Goods cost Rs …"`) · **Expenses** (`profit.month.expenses`; detail `"12 recorded"`; `to="/expenses"`) · **Net profit** (`profit.month.netProfit`; `tone="danger"` when negative, else default).
- `<StatGrid title="Balances and stock">`: **Customers owe** (`receivables`; detail `"3 customers"`; `to="/payments"`) · **Owed to suppliers** (`payables`; detail `"3 suppliers"`; `to="/payments"`) · **Low stock** and **Out of stock** (counts, `to="/stock"`, warning/danger tone when > 0, `emphasis="secondary"`).
- Trends header and charts as today, minus `ProfitStatRow` (delete it). Every chart card's empty branch uses `EmptyState compact`. Loading branch: the same "Dashboard" heading over three `StatBandSkeleton`s.
- Pluralise counts as the page already does (`1 invoice`, `2 invoices`).

- [ ] **Step 1: Rewrite the tests.** Add `profit` to the `summary` fixture:

```ts
profit: {
  today: { revenue: '4350', costOfGoodsSold: '2900', grossProfit: '1450', expenses: '650', expenseCount: 1, netProfit: '800' },
  month: { revenue: '128400', costOfGoodsSold: '96000', grossProfit: '32400', expenses: '9600', expenseCount: 12, netProfit: '22800' },
},
```

Replace the tests that assert the old tiles ("shows the headline figures…", "shows the drawer…", "greets the signed-in user", "shows revenue, gross profit, expenses and net profit…", "tints net profit as a loss…", "separates today's money…", "handles a completely empty system…") with these, scoping lookups by band with `const band = (name: string) => screen.getByRole('region', { name })` and `tile = (region, label) => within(region).getByText(label, { selector: 'p' }).closest('div') as HTMLElement`:
  - `puts today's profit beside today's sales` — Today › Sales has `/4,350\.00/` and `/3 invoices · .*3,000\.00 on credit/`; Today › Gross profit has `/1,450\.00/` and `/Net .*800\.00 after today's expenses/`.
  - `shows the month's profit and loss in one band` — This month › Sales `/128,400\.00/`, `41 invoices`; Gross profit `/32,400\.00/`, `/Goods cost .*96,000\.00/`; Expenses `/9,600\.00/`, `12 recorded`; Net profit `/22,800\.00/`.
  - `marks a loss in red with its minus sign` — fixture `profit.today.grossProfit: '-150'`, `profit.month.netProfit: '-3260'`: Today › Gross profit value matches `/-\D*150\.00/` and has class `text-danger`; This month › Net profit matches `/-\D*3,260\.00/` and has class `text-danger`.
  - `shows the drawer with today's cash in and out` — Today › Cash in hand has `/15,250\.00/` and `/Today in .*4,500\.00 · out .*1,250\.00/`; Today › Received has `/9,800\.00/` and `/4 receipts/`.
  - `warns when cash in hand has no opening balance` — keep the existing test; it still finds `/movement only/`.
  - `shows what is owed both ways` — Balances and stock › Customers owe `/80,576\.00/`, `3 customers`; Owed to suppliers `/123,500\.00/`.
  - `titles the page Dashboard` — `getByRole('heading', { level: 1, name: 'Dashboard' })`; `queryByText(/Welcome/)` is null.
  - `handles a completely empty system without showing blanks` — as before with all-zero `profit`, looking up Today › Sales for `/0\.00/` and `0 invoices`.
  - `keeps the headline figures when only the charts fail` — unchanged.
  - `reports the ageing bands as a decomposition of the receivable figure` — keep, but read the figure from Balances and stock › Customers owe instead of `getByText('Receivable')`.

- [ ] **Step 2: Run them and see them fail**

Run: `npm --prefix client test -- dashboard-page`
Expected: the new tests FAIL (no "Today" region, no "Dashboard" heading).

- [ ] **Step 3: Implement** the layout above and the types in `dashboard.api.ts`.

- [ ] **Step 4: Run the client suite, typecheck and lint**

Run: `npm --prefix client test && npm --prefix client run typecheck && npm --prefix client run lint`
Expected: all PASS.

- [ ] **Step 5: Look at it** at 1366px and 375px, light and dark (Review Focus 3). The three bands sit above the fold at 1366×860.

- [ ] **Step 6: Commit**

```bash
git add client/src/features/dashboard
git commit -m "feat(dashboard): profit first; three plain bands; compact empty charts"
```

---

### Task 6: A plain sign-in page

**Files:**
- Modify: `client/src/features/auth/auth-layout.tsx`
- Test: `client/src/features/auth/auth-layout.test.tsx` (create)

**Interfaces:**
- `AuthLayout({ title, subtitle, children, footer? })` — props unchanged; used by `login-page.tsx` and `setup-page.tsx`.

- [ ] **Step 1: Write the failing test**

```tsx
it('is a plain form: the business named once, no slogan or feature list', () => {
  renderWithProviders(<AuthLayout title="Sign in" subtitle="Use your account."><form aria-label="Sign in" /></AuthLayout>, { withSession: false });
  expect(screen.getAllByText('Naimat Traders')).toHaveLength(1);
  expect(screen.queryByText('Run the shop from one place.')).toBeNull();
  expect(screen.queryByRole('list')).toBeNull();
  expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npm --prefix client test -- auth-layout`
Expected: FAIL (the name appears twice; the slogan is present).

- [ ] **Step 3: Implement**: delete `BrandPanel` and `CAPABILITIES`. One column on `bg-canvas`, `min-h-screen`: theme toggle top right; centred `max-w-sm` stack of the mark (`h-10 w-10 rounded-lg bg-brand text-brand-ink` with the `Store` icon) and "Naimat Traders" / "Store management", then the card `rounded-lg border border-line bg-surface p-6 sm:p-8` (no shadow, no scale-in animation), then the footer. Rewrite the file's header comment to say what it is now.

- [ ] **Step 4: Run the client suite**

Run: `npm --prefix client test`
Expected: all PASS, including `login-page.test.tsx`.

- [ ] **Step 5: Look at it** — sign out; check `/login` at 1366px and 375px, light and dark.

- [ ] **Step 6: Commit**

```bash
git add client/src/features/auth/auth-layout.tsx client/src/features/auth/auth-layout.test.tsx
git commit -m "style(auth): plain sign-in page"
```

---

### Finish

- [ ] Run: `npm run verify` from the repo root.
  Expected: lint, typecheck, unit and integration tests and both builds PASS.
