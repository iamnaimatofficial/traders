# Navy and Emerald Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the whole app the approved navy and emerald look — tokens, depth, icons on every figure — and rebuild the dashboard and Sales invoices to the approved mockup, with the server figures the mockup needs.

**Architecture:** The theme is token-driven (`globals.css` HSL triplets → Tailwind colours), so the palette is a token swap guarded by a contrast test. Shared figure and table components gain icons, tints, change chips and meters, then the dashboard and Sales invoices are rebuilt on them. The server adds comparisons, margins, a 7-day profit trend, an over-90-days count, and a recovery attention count; the browser only formats.

**Tech Stack:** React 19, Tailwind 3.4, TanStack Query 5, lucide-react, recharts, Vitest + Testing Library; Express, Prisma 7, PostgreSQL, Vitest + Supertest.

**Spec:** `docs/superpowers/specs/2026-11-14-navy-emerald-redesign-design.md` (approved mockup: `.superpowers/brainstorm/3560-1794642216/content/navy-v5.html`)

## Global Constraints

- No new dependencies; Inter stays; Tailwind stays 3.x.
- Meaning colours: emerald = money in, profit, paid, active navigation, links; amber = money out, expenses, on credit, low stock; rose = losses, cancelled, out of stock; indigo = neutral figures (balances, counts, part paid); navy = chrome and the light-mode primary action.
- Radii: Today panel 22px, panels 18px, buttons and icon chips 11px, tags fully round.
- Every text pair ≥ 4.5:1 and every meaningful mark ≥ 3:1, in both themes.
- Status tags always carry a word; colour is never the only signal.
- The browser formats server figures; it never sums money. Comparisons and margins come from the server.
- The figure DOM contract stays: label and value are `<p>`, with no `<div>` between them and the tile root.
- Work on the current branch; one commit per task; no `Co-Authored-By` line. Tests for each task are written with the task; the full suites run once at the end (owner's instruction).

## Review Focus

1. A loss: "-Rs 150.00" keeps its minus sign and its red when split into rupees and paisa. Tests: Task 2 (`moneyParts` negative), Task 7 (loss test).
2. No earlier figure to compare with (a new shop, a first week): the chip reads "New", never "Infinity%" or "NaN%". Tests: Task 5 (`percentChange` → null), Task 2 (`ChangeChip` null).
3. The month comparison on the 31st, when last month was shorter: it compares with the whole of last month, not an invalid date. Test: Task 5 (`previousMonthToDate` on 31 March).
4. The recovery count request fails or is refused: navigation still renders, just without the badge. Test: Task 6.
5. Dark-mode contrast of the new tints and greys. Test: Task 1 (token contrast guard, both themes).

---

### Task 1: Palette and depth tokens

**Files:**
- Modify: `client/src/styles/globals.css` (`:root` and `.dark` token values; new tokens; `.money-*` classes come in Task 2)
- Modify: `client/tailwind.config.ts` (new shadows and radii; new colour names)
- Test: `client/src/styles/tokens.test.ts` (create)

**Interfaces:**
- Produces Tailwind names used by later tasks: `shadow-panel`, `shadow-hero`, `shadow-button`, `shadow-sunken`; `rounded-panel` (18px), `rounded-hero` (22px), `rounded-control` (11px); colours `chart-bar`, `chart-bar-strong`; sidebar gradient tokens `--sidebar-surface-top`, `--sidebar-surface-bottom`.

Token values (HSL triplets, as the file writes them). Light `:root`:

| token | value | | token | value |
|---|---|---|---|---|
| canvas | 223 37% 96% | | surface | 0 0% 100% |
| surface-sunken | 216 45% 98% | | surface-raised | 0 0% 100% |
| ink | 226 41% 10% | | ink-muted | 226 15% 46% |
| ink-subtle | 225 14% 47% | | brand | 229 31% 11% |
| brand-hover | 231 40% 18% | | brand-active | 230 38% 9% |
| brand-ink | 0 0% 100% | | brand-surface | 231 64% 96% |
| accent | 163 94% 24% | | accent-hover | 163 88% 20% |
| accent-active | 164 86% 16% | | accent-ink | 0 0% 100% |
| accent-surface | 152 52% 94% | | accent-line | 154 52% 77% |
| accent-solid | 160 84% 39% | | accent-solid-ink | 229 31% 11% |
| line-subtle | 218 31% 95% | | line | 222 30% 92% |
| line-strong | 225 16% 61% | | success / -solid | 163 94% 24% / 161 94% 30% |
| success-surface / -line | 152 52% 94% / 154 52% 77% | | danger / -solid | 345 83% 41% / 347 77% 50% |
| danger-surface / -line | 347 100% 95% / 348 87% 88% | | warning / -solid | 26 90% 37% / 32 95% 44% |
| warning-surface / -line | 39 94% 94% / 39 86% 80% | | info / -solid | 234 45% 45% / 235 61% 57% |
| info-surface / -line | 231 64% 96% / 232 64% 88% | | sidebar-surface | 229 31% 11% |
| sidebar-surface-top / -bottom | 231 36% 15% / 229 36% 9% | | sidebar-raised | 232 39% 18% |
| sidebar-item-hover / -active | 230 36% 16% / 229 31% 21% | | sidebar-ink | 0 0% 100% |
| sidebar-ink-muted / -subtle | 228 26% 78% / 228 21% 62% | | sidebar-line | 230 29% 21% |
| sidebar-brand / -marker | 160 84% 39% / 158 64% 52% | | chart-1 | 233 38% 50% |
| chart-bar / chart-bar-strong | 223 33% 88% / 229 31% 11% | | chart-profit | 161 94% 30% |
| chart-grid / chart-axis | 218 31% 95% / 226 15% 46% | | | |

Dark `.dark` (inside the existing `@media screen` block):

| token | value | | token | value |
|---|---|---|---|---|
| canvas | 227 41% 7% | | surface | 227 39% 12% |
| surface-sunken | 227 38% 15% | | surface-raised | 228 37% 16% |
| ink | 225 43% 95% | | ink-muted | 227 20% 63% |
| ink-subtle | 227 18% 60% | | brand / -hover / -active | 158 64% 52% / 156 72% 67% / 160 84% 39% |
| brand-ink | 159 81% 8% | | brand-surface | 162 47% 11% |
| accent / -hover / -active | 158 64% 52% / 156 72% 67% / 160 84% 39% | | accent-ink | 159 81% 8% |
| accent-surface / -line | 162 47% 11% / 158 43% 21% | | accent-solid / -solid-ink | 158 64% 52% / 159 81% 8% |
| line-subtle / line / line-strong | 226 36% 17% / 228 33% 21% / 229 20% 46% | | success / -solid | 158 64% 52% / 160 84% 39% |
| success-surface / -line | 168 45% 13% / 158 43% 21% | | danger / -solid | 351 95% 71% / 350 89% 60% |
| danger-surface / -line | 320 36% 15% / 329 38% 22% | | warning / -solid | 43 96% 56% / 38 92% 50% |
| warning-surface / -line | 46 31% 14% / 43 47% 20% | | info / -solid | 230 94% 82% / 234 89% 74% |
| info-surface / -line | 233 41% 20% / 231 37% 31% | | sidebar-surface | 231 39% 10% |
| sidebar-surface-top / -bottom | 230 39% 12% / 231 42% 9% | | sidebar-raised / item-hover / item-active | 230 37% 15% / 229 36% 15% / 229 32% 20% |
| sidebar-ink / -muted / -subtle | 0 0% 100% / 228 26% 78% / 228 21% 62% | | sidebar-line / brand / marker | 229 32% 20% / 160 84% 39% / 158 64% 52% |
| chart-1 / chart-bar / chart-bar-strong | 232 52% 66% / 227 33% 25% / 231 32% 44% | | chart-profit / chart-grid / chart-axis | 158 64% 52% / 226 36% 17% / 227 20% 63% |

Keep `--focus`, the ageing ramp, `--shadow-color` and the legacy aliases as they are. Remove the now-unused `chart-2..5` only if `git grep` finds no reader; otherwise leave them.

- [ ] **Step 1: Write the contrast guard** `tokens.test.ts`: read `globals.css` with `?raw`, parse the `:root { … }` and `.dark { … }` blocks into `{ name: 'h s% l%' }`, convert HSL → sRGB → WCAG relative luminance, and assert, for both themes:

```ts
const TEXT = [['ink','surface'],['ink-muted','surface'],['ink-muted','canvas'],['ink-subtle','surface'],['ink-subtle','surface-sunken'],
  ['accent','surface'],['brand-ink','brand'],['accent-ink','accent'],['accent','accent-surface'],
  ['success','surface'],['success','success-surface'],['danger','surface'],['danger','danger-surface'],
  ['warning','surface'],['warning','warning-surface'],['info','surface'],['info','info-surface'],
  ['sidebar-ink-muted','sidebar-surface'],['sidebar-ink-subtle','sidebar-surface'],['chart-axis','surface']];
const MARKS = [['line-strong','surface'],['success-solid','surface'],['danger-solid','surface'],
  ['warning-solid','surface'],['info-solid','surface'],['chart-1','surface'],['chart-profit','surface']];
// it.each over theme × pair: expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5) for TEXT, 3 for MARKS
```

- [ ] **Step 2: Set the token values above**; add `--sidebar-surface-top`, `--sidebar-surface-bottom`, `--chart-bar`, `--chart-bar-strong` to both blocks.
- [ ] **Step 3: Tailwind** — add `boxShadow.panel: '0 1px 2px hsl(var(--shadow-color) / 0.04), 0 14px 32px -16px hsl(var(--shadow-color) / 0.18)'`, `hero: '0 30px 56px -28px hsl(var(--shadow-color) / 0.7)'`, `button: 'inset 0 1px 0 rgb(255 255 255 / 0.14), 0 1px 2px hsl(var(--shadow-color) / 0.3), 0 10px 20px -10px hsl(var(--shadow-color) / 0.75)'`, `sunken: 'inset 0 1px 2px hsl(var(--shadow-color) / 0.07)'`; `borderRadius.panel: '18px'`, `hero: '22px'`, `control: '11px'`; colours `chart.bar`, `chart['bar-strong']`, `sidebar['surface-top']`, `sidebar['surface-bottom']`.
- [ ] **Step 4: Theme fade** — `body` gets `transition: background-color 200ms, color 200ms` (the global reduced-motion rule already cancels it).
- [ ] **Step 5: Commit** — `style(theme): navy and emerald palette, depth and radius tokens`.

---

### Task 2: Money and change formatting

**Files:**
- Modify: `client/src/lib/format.ts` (add `moneyParts`, `formatChange`)
- Create: `client/src/components/ui/money-text.tsx` (`MoneyText`, `ChangeChip`)
- Modify: `client/src/styles/globals.css` (`.money-cur`, `.money-dec`)
- Test: `client/src/lib/format-money-parts.test.ts`, `client/src/components/ui/money-text.test.tsx` (create)

**Interfaces:**
- `moneyParts(value: string | number | null | undefined, currency?: string): { sign: string; prefix: string; whole: string; fraction: string } | null` — built on the same `Intl.NumberFormat` `formatMoney` uses, via `formatToParts`: `minusSign` → sign, `currency` → prefix (trimmed), `integer`+`group` → whole, `decimal`+`fraction` → fraction; null when `formatMoney` would return '—'.
- `formatChange(percent: string): string` — "12.0" → "12%", "8.25"… the server sends one decimal: "8.2" → "8.2%", "-4.0" → "4%" (sign is shown by the arrow).
- `MoneyText({ value, currency, className })` — renders `<span class="sr-only">{formatMoney(value)}</span>` plus an `aria-hidden` visual: sign, `<span class="money-cur">Rs</span>`, whole, `<span class="money-dec">.00</span>`. The full string stays one text node, so `getByText(/4,350\.00/)` keeps working.
- `ChangeChip({ percent }: { percent: string | null })` — null → "New" (indigo); ≥ 0 → ▲ in emerald (`ArrowUpRight`); < 0 → ▼ in rose (`ArrowDownRight`); text from `formatChange`.

- [ ] **Step 1: Tests**

```ts
expect(moneyParts('4350', 'PKR')).toEqual({ sign: '', prefix: 'Rs', whole: '4,350', fraction: '.00' });
expect(moneyParts('-150', 'PKR')).toMatchObject({ sign: '-', whole: '150', fraction: '.00' });
expect(moneyParts(undefined)).toBeNull();
expect(formatChange('12.0')).toBe('12%'); expect(formatChange('8.2')).toBe('8.2%'); expect(formatChange('-4.0')).toBe('4%');
// money-text.test.tsx
render(<p><MoneyText value="4350" currency="PKR" /></p>); expect(screen.getByText(/4,350\.00/)).toBeInTheDocument();
render(<ChangeChip percent={null} />) → getByText('New'); render(<ChangeChip percent="-4.0" />) → getByText('4%') inside an element with class text-danger
```

- [ ] **Step 2: Implement**; `.money-cur { font-size: .56em; font-weight: 600; opacity: .62; margin-right: .2em }`, `.money-dec { font-size: .6em; font-weight: 600; opacity: .5 }`.
- [ ] **Step 3: Commit** — `feat(ui): money with quiet rupee sign and paisa; change chips`.

---

### Task 3: Panels, buttons, inputs, tags, tables, avatars

**Files:**
- Modify: `client/src/components/ui/card.tsx` (Card → panel; Badge → dotted pill), `button-variants.ts`, `field.tsx` (`CONTROL_BASE`), `data-table.tsx` + the `.data-table` rules in `globals.css`
- Create: `client/src/lib/initials.ts`, `client/src/components/ui/initials-avatar.tsx`, `client/src/features/invoices/payment-tag.ts`
- Test: `client/src/lib/initials.test.ts`, `client/src/features/invoices/payment-tag.test.ts` (create)

**Interfaces:**
- `Card`: `rounded-panel border border-line bg-surface text-ink shadow-panel`. `CardHeader` padding `px-5 py-4`, title `text-[0.9375rem] font-bold tracking-tight`.
- `Badge({ tone, children })` unchanged API; renders `inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold` with a leading 6px dot in `currentColor`. Tones: neutral → `bg-surface-sunken text-ink-muted`, success, warning, danger, accent (unchanged mapping) and new `info` → `bg-info-surface text-info`.
- Buttons: radius `rounded-control`; primary `bg-gradient-to-b from-brand-hover to-brand text-brand-ink shadow-button hover:from-brand hover:to-brand-active`; secondary `border border-line bg-surface shadow-xs hover:bg-surface-sunken`.
- Inputs: `rounded-control border border-line bg-surface-sunken shadow-sunken placeholder:text-ink-subtle focus:bg-surface`.
- DataTable header row `bg-surface-sunken`; header cells `text-xs font-semibold text-ink-muted`; row hover `hover:bg-surface-sunken`.
- `initialsOf(name: string): string` (first letters of the first two words, upper case; one word → its first two letters); `tintFor(name: string): 'indigo' | 'emerald' | 'amber' | 'violet'` (stable: sum of char codes mod 4).
- `InitialsAvatar({ name, size?: 'sm' | 'md' })` — 36px (md) rounded-control square.
- `paymentTag(invoice: { status: 'POSTED' | 'CANCELLED' | 'DRAFT'; total: string; creditAmount: string }): { label: 'Paid' | 'Part paid' | 'On credit' | 'Cancelled' | 'Draft'; tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral' }`.

- [ ] **Step 1: Tests**

```ts
expect(initialsOf('Bilal General Store')).toBe('BG'); expect(initialsOf('ayesha')).toBe('AY');
expect(tintFor('Ayesha Khan')).toBe(tintFor('Ayesha Khan'));
expect(paymentTag({ status: 'CANCELLED', total: '100', creditAmount: '0' })).toEqual({ label: 'Cancelled', tone: 'danger' });
expect(paymentTag({ status: 'POSTED', total: '100', creditAmount: '0' }).label).toBe('Paid');
expect(paymentTag({ status: 'POSTED', total: '100', creditAmount: '100' }).label).toBe('On credit');
expect(paymentTag({ status: 'POSTED', total: '100', creditAmount: '40' }).label).toBe('Part paid');
```

- [ ] **Step 2: Implement**; keep `Card`'s `data-slot="card"`.
- [ ] **Step 3: Commit** — `style(ui): raised panels, tactile buttons, sunken inputs, dotted tags, initials`.

---

### Task 4: Figures with icons, changes and meters

**Files:**
- Modify: `client/src/components/ui/stat-tile.tsx`, `figure-strip.tsx`, `kpi-card.tsx`, `skeleton.tsx`
- Test: `client/src/components/ui/stat-tile.test.tsx`, `kpi-card.test.tsx`

**Interfaces:**
- `type FigureTint = 'indigo' | 'emerald' | 'amber' | 'rose'` (exported from `stat-tile.tsx`).
- `StatTile` adds `icon?: LucideIcon`, `tint?: FigureTint` (default indigo), `change?: { percent: string | null; caption?: ReactNode }`, `meter?: { percent: string | null; tint: 'emerald' | 'amber'; caption: ReactNode }`. With `icon`: the cell is a grid `grid-cols-[auto_minmax(0,1fr)]`; a 34px `rounded-control` chip `<span>` (tint: indigo → `bg-info-surface text-info`, emerald → `bg-success-surface text-success`, amber → `bg-warning-surface text-warning`, rose → `bg-danger-surface text-danger`) beside the label `<p>`; value `<p>` and the rest span both columns. Change renders as a `<p>` with `<ChangeChip>` then the caption; meter as a 6px track and a caption `<p>`. Value size: `primary` 23px/800, `hero` 26px/800 (use the existing `kpi-value*` container classes, with weight 800 and −0.03em).
- `FigureStrip` frame becomes a panel: `rounded-panel border border-line bg-surface shadow-panel overflow-hidden`; dividers stay `border-line-subtle`.
- `StatGrid` adds `meta?: ReactNode` and `action?: ReactNode`; with `title` it renders the heading inside the panel as a header row (`h2` 14.5px/700 + meta + action on the right), still a region labelled by the `h2`.
- `KpiCard` passes `icon`, `tint`, `change`, `meter` through; `KpiBand` puts its "Showing …" caption in the panel header row (same `<p aria-live="polite">` markup).

- [ ] **Step 1: Tests** (add to the existing files)

```tsx
it('puts an icon chip beside the label without breaking the label-to-figure lookup', () => {
  renderPlain(<StatTile icon={Wallet} tint="emerald" label="Received" value="Rs 9.00" />);
  const tile = screen.getByText('Received').closest('div') as HTMLElement;
  expect(tile).toHaveAttribute('data-slot', 'card');
  expect(tile.querySelector('svg')).not.toBeNull();
  expect(within(tile).getByText('Rs 9.00')).toBeInTheDocument();
});
it('shows a change and a meter', () => {
  renderPlain(<StatTile label="Gross profit" value="Rs 1.00" change={{ percent: '12.0', caption: 'vs last Saturday' }}
    meter={{ percent: '25.2', tint: 'emerald', caption: '25.2% margin' }} />);
  expect(screen.getByText('12%')).toBeInTheDocument(); expect(screen.getByText('25.2% margin')).toBeInTheDocument();
});
it('names a titled strip in its own header', () => { /* StatGrid title="This month" meta={<span>1 to 14 Nov</span>} → region 'This month' contains '1 to 14 Nov' */ });
```

Update the earlier "draws no icon" tests in both files: no `icon` prop still means no chip (`querySelector('svg')` null), which stays true.

- [ ] **Step 2: Implement.**
- [ ] **Step 3: Commit** — `feat(ui): figures with icon chips, change chips and meters, in raised panels`.

---

### Task 5: Server — comparisons, margins, trend, ageing count, recovery attention

**Files:**
- Modify: `server/src/utils/date-range.ts`, `server/src/utils/numeric.ts`
- Modify: `server/src/modules/dashboard/dashboard.service.ts`
- Modify: `server/src/modules/recovery/recovery.service.ts`, `recovery.controller.ts`, `recovery.routes.ts`
- Test: `server/tests/unit/date-range.test.ts`, `server/tests/unit/numeric.test.ts`, `server/tests/integration/dashboard.test.ts`, `server/tests/integration/recovery-api.test.ts`

**Interfaces:**
- `localDayOffset(instant: Date, offsetDays: number, timeZone: string): DateRange` — the local day `offsetDays` from the day containing `instant` (calendar arithmetic through `startOfDayUtc`, not 24-hour steps).
- `previousMonthToDate(instant: Date, timeZone: string): DateRange` — from the 1st of the previous local month through the same day number, capped at that month's last day (end exclusive).
- `percentChange(current: Prisma.Decimal, previous: Prisma.Decimal): string | null` and `percentOf(part: Prisma.Decimal, whole: Prisma.Decimal): string | null` — one decimal, `ROUND_HALF_UP`, as a string; null when the denominator is zero.
- Extract from `getCharts`, unchanged in behaviour: `dailySalesAndCost(window: DateRange, timeZone: string): Promise<{ date: string; total: string; cost: string; profit: string; invoices: number }[]>` and `receivablesAgeingAt(now: Date): Promise<{ bucket: AgeingBucket; total: string; customers: number }[]>`.
- `DashboardSummary` adds:

```ts
comparison: {
  today: { date: string; sales: string; received: string; grossProfit: string;
           salesChange: string | null; receivedChange: string | null; grossProfitChange: string | null };
  month: { from: string; to: string; sales: string; salesChange: string | null };
};
profit: { today: ProfitFigures & Margins; month: ProfitFigures & Margins };
// Margins = { grossMargin: string | null; netMargin: string | null; expenseShare: string | null }
profitTrend: { date: string; grossProfit: string }[];  // 7 local days, oldest first, ending today
receivables: { total: string; parties: number; over90: number };
```

- `countRecoveryAttention(): Promise<number>` — `customerRecoveryCache.count({ where: { status: { in: ['WARNING', 'NEEDS_VISIT'] } } })`; `GET /api/recovery/attention` → `{ count }`, behind the router's existing `RECOVERY_VIEW`.

- [ ] **Step 1: Unit tests**

```ts
const nov14 = new Date('2026-11-14T06:00:00.000Z');
expect(localDayOffset(nov14, -7, 'Asia/Karachi')).toEqual({ start: new Date('2026-11-06T19:00:00.000Z'), end: new Date('2026-11-07T19:00:00.000Z') });
expect(previousMonthToDate(nov14, 'Asia/Karachi')).toEqual({ start: new Date('2026-09-30T19:00:00.000Z'), end: new Date('2026-10-14T19:00:00.000Z') });
expect(previousMonthToDate(new Date('2026-03-31T06:00:00.000Z'), 'UTC')).toEqual({ start: new Date('2026-02-01T00:00:00.000Z'), end: new Date('2026-03-01T00:00:00.000Z') });
expect(percentChange(d('112'), d('100'))).toBe('12.0'); expect(percentChange(d('95.5'), d('100'))).toBe('-4.5');
expect(percentChange(d('5'), d('0'))).toBeNull();
expect(percentOf(d('32400'), d('128400'))).toBe('25.2'); expect(percentOf(d('1'), d('0'))).toBeNull();
```

- [ ] **Step 2: Integration tests** (dashboard.test.ts; existing profit `toEqual` assertions become `toMatchObject` on the six figures):
  - `compares today with the same weekday last week` — sell `[[riceId,'2','1000']]` today; sell `[[riceId,'1','1000']]` and re-date it to `Date.now() - 7 days` → `comparison.today` matches `{ sales: '1000', salesChange: '100.0', grossProfit: '900', grossProfitChange: '100.0', received: '0', receivedChange: null }`.
  - `compares the month so far with the same days of last month` — Karachi; `now = 2026-09-14T06:00Z`; one sale re-dated to `2026-08-05T06:00Z` (1000), one to `2026-09-03T06:00Z` (2000) → `getSummary(now).comparison.month` equals `{ from: '2026-08-01', to: '2026-08-14', sales: '1000', salesChange: '100.0' }`.
  - `gives margins with one decimal, and none without sales` — empty: `profit.month.grossMargin` null; after the 2000-revenue sale and a 500 expense: `{ grossMargin: '90.0', netMargin: '65.0', expenseShare: '25.0' }`.
  - `reports the last seven days of gross profit, oldest first` — one sale today → `profitTrend` length 7, last `{ date: today, grossProfit: '1800' }`, the rest '0'.
  - `counts customers more than ninety days behind` — one credit sale, no payment → `receivables.over90` = 1.
  - recovery-api.test.ts: `counts customers who need a visit or a warning` — three customers with cache rows `LATE`, `WARNING`, `NEEDS_VISIT` (insert `customerRecoveryCache` rows directly) → `{ count: 2 }`; `requires a session` → 401.
- [ ] **Step 3: Implement** (all new figures in the existing `Promise.all`).
- [ ] **Step 4: Commit** — `feat(dashboard): comparisons, margins, profit trend, over-90 count; recovery attention count`.

---

### Task 6: Sidebar and top bar

**Files:**
- Modify: `client/src/components/app-shell.tsx`, `client/src/components/nav-model.ts`
- Create: `client/src/features/recovery/recovery-attention.ts`
- Test: `client/src/app/routes.test.tsx` (declare `GET /api/recovery/attention` where the shell renders), `client/src/components/app-shell.test.tsx` (create)

**Interfaces:**
- `NavItem.badge?: 'recoveryAttention'` (set on the Recovery item).
- `useRecoveryAttention(enabled: boolean): number | undefined` — query key `['recovery', 'attention']`, `staleTime` 5 minutes, `retry: false`; returns undefined on error.
- Sidebar: `bg-gradient-to-b from-sidebar-surface-top via-sidebar-surface to-sidebar-surface-bottom`; logo mark `rounded-control bg-gradient-to-br from-sidebar-marker to-sidebar-brand text-accent-solid-ink shadow`; active item `bg-sidebar-active shadow-[inset_0_1px_0_rgb(255_255_255/0.07),0_2px_6px_rgb(0_0_0/0.25)] text-sidebar-ink`, its icon `text-sidebar-marker`, marker bar `w-[3px] bg-sidebar-marker shadow-[0_0_10px_hsl(var(--sidebar-marker)/0.6)]`; badge `ml-auto rounded-full bg-sidebar-marker px-1.5 text-[11px] font-bold text-accent-solid-ink` with sr-only "customers need a visit".
- Top bar: `bg-surface/85 backdrop-blur border-b border-line`; search trigger `rounded-control border-line bg-surface-sunken shadow-sunken`, wider (`w-72` from `lg`), placeholder "Search customers, invoices, products".

- [ ] **Step 1: Tests** (app-shell.test.tsx renders `AppRoutes` at `/` for an administrator)

```tsx
it('shows how many customers need a visit beside Recovery', async () => {
  // stub GET /api/recovery/attention → { count: 3 } (plus the dashboard routes)
  const link = await screen.findByRole('link', { name: /Recovery/ });
  expect(await within(link).findByText('3')).toBeInTheDocument();
});
it('still shows Recovery, without a badge, when the count cannot be loaded', async () => {
  // GET /api/recovery/attention → errorResponse(500, ...)
  const link = await screen.findByRole('link', { name: /Recovery/ });
  expect(within(link).queryByText(/^\d+$/)).toBeNull();
});
```

- [ ] **Step 2: Implement.**
- [ ] **Step 3: Commit** — `style(shell): navy sidebar with emerald marker and recovery badge; glass top bar`.

---

### Task 7: Dashboard to the mockup

**Files:**
- Modify: `client/src/features/dashboard/dashboard.api.ts`, `dashboard-page.tsx`, `sales-overview-chart.tsx`, `chart-theme.ts`
- Create: `client/src/features/dashboard/today-panel.tsx`, `sparkline.tsx`
- Test: `client/src/features/dashboard/dashboard-page.test.tsx`

**Interfaces:**
- Consumes Tasks 2–5 (`MoneyText`, `ChangeChip`, `StatTile` extras, `InitialsAvatar`, `paymentTag`, the new summary fields).
- `TodayPanel({ data }: { data: DashboardSummary })` — a `<section aria-labelledby>` titled "Today" with "Compared with last {weekday of comparison.today.date}" on the right; `rounded-hero shadow-hero` navy panel (`bg-[radial-gradient(640px_260px_at_92%_-30%,hsl(var(--sidebar-marker)/0.2),transparent_62%),linear-gradient(135deg,hsl(var(--sidebar-surface-top)),hsl(var(--brand))_58%,hsl(var(--sidebar-surface-bottom)))]` — in dark use the sidebar tokens, never `--brand`, which turns emerald); four figures with glass chips (Sales `FileText`, Received `ArrowDownToLine`, Cash in hand `Banknote`, Gross profit `TrendingUp` in emerald), each figure root a `<div>` with label and value `<p>`s (the tile lookup the tests use).
- `Sparkline({ values }: { values: number[] })` — 132×44 SVG, emerald line, 45%→0% area, last point dotted; `aria-hidden`.
- Month strip: `StatGrid title="This month" meta={<chip>1 to {day} {Mon}</chip>} action={<Link>Profit and loss report</Link>}`; Sales (`FileText`, indigo, `change`), Gross profit (`TrendingUp`, emerald, `meter`), Expenses (`Receipt`, amber, `meter` = expenseShare), Net profit (`CircleDollarSign`, emerald or rose on a loss, `meter`).
- Balances panel (region "Balances"): rows Customers owe (`Users`, "3 customers, 1 over 90 days"), Owed to suppliers (`Truck`), a "Stock alerts" section listing `lowStockProducts` (Low → `TriangleAlert` amber, Out → `CircleX` rose, with Badge). Each row root is a grid `<div>` holding its label `<p>` and amount `<p>`.
- Recent invoices: rows with `InitialsAvatar`, customer, "NT-000009, {date}", `Badge` from `paymentTag`, `MoneyText`.
- Top products: list with a 8px bar, widths relative to the first product.
- Sales chart: bars `chart.bar`, the last (today) `chart.bar-strong`; profit an emerald line with a soft area; legend totals from `profitSummary.revenue` and `grossProfit`.
- Smaller screens: below `lg` the side-by-side panels stack; the Today and month figures go two by two down to phone width; the sparkline moves under the Gross profit figure when its cell is narrower than 300px.

- [ ] **Step 1: Tests** — fixture gains `comparison`, margins, `profitTrend`, `receivables.over90`; rewrite:
  - `puts today's figures in the navy panel with changes against last week` — region "Today": Sales `/4,350\.00/` and '12%'; Gross profit `/1,450\.00/`; "Compared with last Saturday".
  - `shows the month with margins` — region "This month": '25.2% margin', '7.5% of sales'; Net profit `/22,800\.00/`.
  - `marks a loss in red, with its minus sign` — Net profit `getByText(/-\D*3,260\.00/).closest('p')` has `text-danger`.
  - `says "New" when there is nothing to compare with` — `salesChange: null` → 'New' in the Today region.
  - `lists stock alerts by product name` — 'Cooking Oil 5L' with 'Low', 'Dishwash Liquid 1L' with 'Out' in region "Balances".
  - `tags each recent invoice by how it was paid` — 'Bilal General Store' row shows 'On credit'.
  - Keep the link, period, charts-fail, ageing, empty-system and table-twin tests, adjusted to the new regions.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Commit** — `feat(dashboard): navy Today panel, month margins, balances, invoices and products as designed`.

---

### Task 8: Sales invoices to the mockup

**Files:**
- Modify: `client/src/features/invoices/invoices-page.tsx`
- Test: `client/src/features/invoices/invoices-page.test.tsx` (the existing file)

**Interfaces:**
- Totals band (`KpiBand`, header "Showing …"): Total sales (`FileText`, indigo), Paid at sale (`HandCoins`, emerald, `meter` = paid share), On credit (`Clock`, amber), Invoices (`Receipt`, indigo, "Average …"), Cancelled (`Ban`, rose). The paid share comes from the existing totals response if it carries one; otherwise the caption shows the existing "N% of sales" text and no meter **(rule: never compute a money total in the browser)**.
- Table: Customer cell `InitialsAvatar` + name + item count; Total bold; On credit in `text-warning` (or "None" in `text-ink-subtle` when zero); Status → `Badge` from `paymentTag`.

- [ ] **Step 1: Tests** — `tags each invoice by how it was paid` (a fully-credit row shows 'On credit', a cancelled row 'Cancelled'); `shows customer initials` ('AK' beside 'Ayesha Khan'); existing totals and filter tests still pass.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Commit** — `feat(invoices): totals with icons, initials and payment tags in the list`.

---

### Task 9: Icons on every other screen's figures

**Files:**
- Modify: `client/src/features/customers/customers-page.tsx`, `products/products-page.tsx`, `suppliers/suppliers-page.tsx`, `stock/stock-page.tsx`, `payments/payments-page.tsx`, `payments/ledger-page.tsx`, `expenses/expenses-page.tsx`, `payroll/payroll-month-panel.tsx`, `recovery/recovery-page.tsx`, `reports/reports-overview.tsx`

**Interfaces:** each `KpiCard` / `StatTile` gets an `icon` and a `tint` by the Global Constraints' meaning colours (money in → emerald, money out or credit → amber, losses, cancelled, out of stock → rose, the rest indigo), and money values use `MoneyText`.

- [ ] **Step 1: Test** — add to `kpi-card.test.tsx`: `every band on the module screens gives each figure an icon` is not testable centrally; instead each screen's existing tests must still pass, and `git grep -L "icon=" -- <the ten files>` prints nothing.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Commit** — `style(ui): icons and meaning colours on every screen's figures`.

---

### Task 10: Sign-in

**Files:** Modify `client/src/features/auth/auth-layout.tsx`; Test `auth-layout.test.tsx` (unchanged assertions must pass).

- The mark: `rounded-control bg-gradient-to-br from-sidebar-marker to-sidebar-brand text-accent-solid-ink shadow`; the card `rounded-panel shadow-panel`; page `bg-canvas`. Primary button follows Task 3.
- [ ] **Commit** — `style(auth): sign-in in the new palette`.

---

### Finish

- [ ] `npm --prefix client run typecheck && npm --prefix client run lint && npm --prefix server run typecheck && npm --prefix server run lint`
- [ ] `npm --prefix client test` (expect all pass), then from `server/`: `npx vitest run tests/unit tests/integration/dashboard.test.ts tests/integration/recovery-api.test.ts`
- [ ] `npm --prefix client run build`
- [ ] Look at the dashboard, Sales invoices, a customer ledger and sign-in at 1366px and 375px, light and dark.
