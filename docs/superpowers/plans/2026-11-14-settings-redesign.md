# Settings Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Settings as a side menu beside one section at a time, in the navy and emerald style: section addresses, a business card with an invoice preview, three short business sections with save bars, one restyled list design, menu counts from the server, a phone flow, and Ctrl K entries.

**Architecture:** One section model (`features/settings/settings-sections.ts`) drives the menu, the routes, Ctrl K and the tests. `/settings` becomes a layout route with an index and a `:slug` child. The business form splits into three section components over one shared hook that merges a section's fields into the saved record before `PUT /business`. A new `GET /api/settings/summary` returns the menu counts.

**Tech Stack:** React 19, React Router 6 (`BrowserRouter`), TanStack Query 5, react-hook-form + zod, Tailwind 3.4 tokens, lucide-react; Express + Prisma 7 on the server; Vitest + Testing Library + supertest.

**Spec:** `docs/superpowers/specs/2026-11-14-settings-redesign-design.md`

## Global Constraints

- Branch `feature/bank-accounts`; one commit per task; no `Co-Authored-By` trailer.
- Tests are written in every task; the suites run once in Task 6 (owner's instruction). Server integration tests run by file path from `server/`: `npx vitest run tests/integration/<file>.test.ts`.
- Styling through tokens only, no `dark:` utilities. Text pairs ≥ 4.5:1 and marks ≥ 3:1. New token pairs join `client/src/styles/tokens.test.ts`.
- Copy in sentence case; no all-caps labels; no strings joined with middle dots.
- Who sees what is fixed by the spec's table: `business.manage` for the three business sections and Recovery reminders; `reference.manage` for the six lists; both for Bank accounts; `users.manage` for Users; `roles.manage` for Roles; `whatsapp.manage` plus the server switch for WhatsApp; Password and sign-in for everyone.
- `PUT /business` replaces the whole record: a section always sends the saved values with its own fields laid over them.

## Review Focus

1. A role with only `reference.manage` opening `/settings` on a wide screen lands on Product categories, not on "no access". (Task 2 test.)
2. Saving Invoices and printing must send the saved name, address and phones untouched. A merge bug would silently wipe the letterhead. (Task 3 test.)
3. The summary request failing leaves the menu working, just without numbers. (Task 2 test.)
4. `/settings/whatsapp` with WhatsApp switched off on the server shows the note, and a role without `whatsapp.manage` gets "no access". (Task 2 tests.)
5. A business with no address and no phones renders the card and the preview without empty lines. (Task 3 test.)

---

### Task 1: Settings summary endpoint

**Files:**
- Create: `server/src/modules/settings/settings.service.ts`, `settings.controller.ts`, `settings.routes.ts`
- Modify: `server/src/app.ts` (mount `api.use('/settings', settingsRouter)` after `/recovery-settings`)
- Test: `server/tests/integration/settings-summary.test.ts`

**Interfaces:**
- Produces: `GET /api/settings/summary` → `{ data: SettingsSummary }`, where `SettingsSummary = Partial<Record<'categories' | 'customerTypes' | 'units' | 'expenseCategories' | 'paymentMethods' | 'bankAccounts' | 'recoveryAreas' | 'users' | 'roles', number>>`.
- `getSettingsSummary(permissions: ReadonlySet<string>): Promise<SettingsSummary>` in the service. It counts all rows, active and inactive (`prisma.category.count()` and so on), and only for the keys the caller may manage: the six lists with `reference.manage`, `bankAccounts` with `reference.manage` and `business.manage`, `users` with `users.manage`, `roles` with `roles.manage`. Counts run in one `Promise.all`.
- Route: `authenticate`, then `requirePermission(BUSINESS_MANAGE, USERS_MANAGE, ROLES_MANAGE, REFERENCE_MANAGE)`. The response follows the existing `{ data }` controller pattern.

- [ ] **Step 1: Write the tests** (helpers: `createTestUser`, `signIn`, `testApp`, `resetDatabase`, `createCategoryRecord`, `createUnitRecord`)
  - `returns every count to an administrator`: seed 2 categories (one inactive) and 1 unit. Expect `categories === await prisma.category.count()`, `units === await prisma.unit.count()`, and `users`, `roles`, `bankAccounts`, `customerTypes`, `expenseCategories`, `paymentMethods` and `recoveryAreas` each equal to their prisma count.
  - `gives a reference-only role the lists and nothing else`: a role holding only `reference.manage`. Expect `Object.keys(body.data).sort()` to equal `['categories','customerTypes','expenseCategories','paymentMethods','recoveryAreas','units']`.
  - `refuses someone signed out (401) and someone without settings access (403)`: the second is a role holding only `credits.view`.
- [ ] **Step 2: Implement the service, controller and route; mount the router**
- [ ] **Step 3: Commit:** `feat(settings): one request for the settings menu counts`

### Task 2: Section model, menu, layout and routes

**Files:**
- Create: `client/src/components/ui/icon-chip.tsx`, `client/src/features/settings/settings-sections.ts`, `settings.api.ts`, `use-settings-access.ts`, `settings-menu.tsx`, `settings-layout.tsx`, `settings-index.tsx`, `settings-section-page.tsx`, `account-section.tsx`
- Modify: `client/src/components/ui/card.tsx` (`CardHeader` gains `icon`, `tint`, `meta`), `client/src/components/ui/stat-tile.tsx` (draws its chip with `IconChip`), `client/src/app/routes.tsx`, `client/src/app/query-client.ts`
- Delete: `client/src/features/business/settings-page.tsx`, `settings-page.test.tsx` (their checks move here)
- Test: `client/src/features/settings/settings-layout.test.tsx`, `client/src/app/query-client.test.ts` (extend if present)

**Interfaces:**
- `IconChip({ icon: LucideIcon; tint: IconTint; size?: 'sm' | 'md'; className?: string })`, where `IconTint = 'indigo' | 'emerald' | 'amber' | 'rose' | 'violet' | 'navy'`.
  - `sm` is 1.75rem; `md` is 2.125rem, as StatTile uses today.
  - Tints reuse StatTile's surfaces. Violet is `bg-avatar-violet-surface text-avatar-violet`. Navy is `bg-gradient-to-br from-sidebar-surface-top to-sidebar-surface-bottom text-sidebar-ink`, which stays navy in both themes.
  - `FigureTint` stays a subset of `IconTint`.
- `CardHeader({ title, description?, actions?, icon?: LucideIcon, tint?: IconTint, meta?: ReactNode, className? })`. With `icon`, an `md` chip sits left of the title. `meta` renders before `actions`.
- `settings-sections.ts`:
  - `SummaryKey` is the Task 1 key union.
  - `SettingsAccess = { can: (...permissions: Permission[]) => boolean; whatsappOn: boolean }`.
  - `SettingsSection = { slug: string; label: string; icon: LucideIcon; keywords: string[]; countKey?: SummaryKey; allowed: (can: SettingsAccess['can']) => boolean; needsWhatsApp?: true }`.
  - `SettingsGroup = { id: string; label: string; tint: IconTint; sections: SettingsSection[] }`.
  - `SETTINGS_GROUPS`: the spec's table, in order, with labels, slugs and icons exactly as there, the keywords below, and `countKey` on the six lists, Bank accounts, Users and Roles.
  - Keywords:
    - Business details: business, name, address, phone, logo
    - Invoices and printing: invoice, prefix, currency, note, sku, print
    - Day, stock and cash: time zone, timezone, low stock, opening cash, cash, default
    - Product categories: category
    - Customer types: customer type, wholesale
    - Units: unit, kg, pcs, carton
    - Expense categories: expense, rent, salary
    - Payment methods: payment method, cash, bank
    - Bank accounts: bank, account
    - Recovery areas: area
    - Users: user, staff, login
    - Roles: role, permission, access
    - Recovery reminders: recovery, reminder, overdue
    - WhatsApp: whatsapp, message
    - Password and sign-in: password, sign in, account
  - `visibleSettingsGroups(access: SettingsAccess): SettingsGroup[]` keeps the allowed sections, drops WhatsApp unless `whatsappOn`, and drops empty groups.
  - `firstVisibleSection(access): SettingsSection` (Password and sign-in is always present).
  - `findSettingsSection(slug): { section: SettingsSection; group: SettingsGroup } | undefined`.
- `settings.api.ts`: `SettingsSummary`, `settingsSummaryQueryKey = ['settings', 'summary'] as const`, `fetchSettingsSummary(signal)`.
- `use-settings-access.ts`:
  - `useSettingsAccess(): SettingsAccess & { whatsappState?: WhatsAppState }`. It uses `useSession().can` and `useWhatsAppStatus({ enabled: can(WHATSAPP_MANAGE) })`.
  - `useSettingsSummary()` uses `staleTime: 60_000` and `retry: false`.
- `SettingsMenu({ groups, counts?: SettingsSummary, variant: 'rail' | 'list', whatsappState? })`:
  - A `<nav aria-label="Settings sections">` of `NavLink`s.
  - The active item gets a raised fill, a ring and the emerald marker.
  - Counts show at the right; with no counts, nothing shows.
  - WhatsApp shows "Linked" (success badge) for `CONNECTED`, otherwise "Not linked" (warning badge).
  - The `list` variant adds a chevron and taller rows.
- `SettingsLayout`:
  - Renders `PageHeading` with "Settings" and "Your business, the lists your forms use, who can sign in, and your own account."
  - Then a `lg:grid-cols-[15.75rem_minmax(0,1fr)]` grid: the `rail` menu, `hidden lg:block`, sticky under the top bar, beside the `<Outlet />`.
- `SettingsIndex`: `useMediaQuery('(min-width: 1024px)')`. On a wide screen, `<Navigate replace to={'/settings/' + firstVisibleSection(access).slug} />`. Otherwise the phone home: the `list` menu. Task 3 adds the compact business card above it.
- `SettingsSectionPage`:
  - An unknown slug navigates to `/settings`.
  - When `allowed` fails, it shows `ForbiddenState`.
  - WhatsApp with the server switch off shows "WhatsApp is switched off on this server."
  - Otherwise it shows the slug's component from a map in this file, after a `lg:hidden` link "Settings" back to `/settings`.
  - Until Task 3 lands, the business slugs map to the existing `BusinessSettingsForm`.
- `AccountSection`: the old `ChangePasswordCard`, with icon `KeyRound` (navy) and a "Signed in as {name}" line in `meta`.
- `routes.tsx`: `<Route path="/settings" element={<SettingsLayout />}><Route index element={<SettingsIndex />} /><Route path=":slug" element={<SettingsSectionPage />} /></Route>`, inside the existing any-of guard.
- `query-client.ts`: a `MutationCache` whose `onSuccess` calls `invalidateQueries({ queryKey: settingsSummaryQueryKey })`. Any change marks the counts stale, and they refetch only while Settings is on screen.

- [ ] **Step 1: Write the tests** in `settings-layout.test.tsx`, rendered with `renderWithProviders(<AppRoutes />, { route, user })` or the layout routes directly. Stub `window.matchMedia` per test for wide screens.
  - `lists exactly the sections an administrator may open, in order`: the link names, in order, equal the spec table without WhatsApp, with WhatsApp off.
  - `sends a wide screen from /settings to the first section the role may open`: an administrator lands on `/settings/business`; a `reference.manage`-only role lands on `/settings/categories` (Review Focus 1).
  - `shows the menu on a narrow screen and a back link inside a section`.
  - `shows the counts from the summary, and still works without them`: the summary stub gives `{ units: 12 }`, so the Units link reads "Units 12". A 500 stub leaves links with no numbers and no error (Review Focus 3).
  - WhatsApp, moved from the old test:
    - `is not offered when the server has it switched off`;
    - `appears once the server says it is on`;
    - `is never asked about without the permission`;
    - `its address shows the switched-off note` (Review Focus 4).
  - `answers an address the role may not open with no access`: staff at `/settings/users`.
  - Recovery reminders, moved: `offered with business.manage and opens the recovery numbers` and `not offered without business.manage`.
  - `query-client.test.ts`: `a successful mutation marks the settings counts stale`.
- [ ] **Step 2: Implement the files above**
- [ ] **Step 3: Commit:** `feat(settings): side menu, section addresses and phone flow`

### Task 3: Business card, invoice preview and the three business sections

**Files:**
- Create: `client/src/features/business/business-form-values.ts`, `use-business-section.ts`, `business-card.tsx`, `business-details-section.tsx`, `invoicing-section.tsx`, `day-and-cash-section.tsx`, `phone-list.tsx`, `logo-field.tsx`; `client/src/components/ui/save-bar.tsx`
- Modify: `client/src/components/ui/field.tsx` (`Field` gains `layout?: 'stack' | 'row'`), `client/src/styles/globals.css` + `client/tailwind.config.ts` (paper tokens), `client/src/styles/tokens.test.ts`, `client/src/features/settings/settings-section-page.tsx` (map the three slugs), `client/src/features/settings/settings-index.tsx` (compact card)
- Delete: `client/src/features/business/business-settings-form.tsx`, `business-settings-form.test.tsx` (checks move)
- Test: `business-form-values.test.ts`, `business-card.test.tsx`, `business-sections.test.tsx`

**Interfaces:**
- `business-form-values.ts`:
  - `toFormValues(settings: BusinessSettings): BusinessFormValues`, moved unchanged.
  - `toPayload(values: BusinessFormValues): BusinessSettingsPayload`, the body of today's `mutationFn`: a blank address, note or default type becomes `null`; cleared phone rows are dropped; a blank amount becomes `'0'`; a blank date becomes `null`.
- `SaveBar({ state: SaveState; onDiscard: () => void })`, with `SaveState = 'clean' | 'dirty' | 'saving' | 'saved'`.
  - Status text in a `role="status"` region: "All changes saved", "Unsaved changes" (with an amber dot), "Saving…", "Saved" (with a check).
  - Discard is secondary and the submit button reads "Save changes"; both are disabled unless the state is `dirty`, and the submit is loading while saving.
- `Field` with `layout="row"`: from `md` up, a `md:grid-cols-[13.5rem_minmax(0,1fr)]` grid with the label, required marker and description on the left and the control and error on the right. The id wiring is unchanged.
- `useBusinessSection<K extends keyof BusinessFormValues>(fields: readonly K[])` returns `{ query, form: UseFormReturn<Pick<BusinessFormValues, K>>, saveState: SaveState, formError: string | null, submit: (event?) => void, discard: () => void }`.
  - It validates with `businessFormSchema.pick`.
  - It resets from the server record whenever that changes.
  - On submit it sends `toPayload({ ...toFormValues(saved), ...values })`, writes the reply to `businessQueryKey` and resets.
  - Server field errors land through `useServerErrors(form.setError, fields)`.
- Sections:
  - `BusinessDetailsSection`: fields `name`, `address`, `phones`; the logo row.
  - `InvoicingSection`: fields `invoicePrefix`, `currency`, `invoiceNote`, `invoiceShowSku`.
  - `DayAndCashSection`: fields `timezone`, `defaultPaymentMethod`, `defaultCustomerTypeId`, `lowStockThreshold`, `openingCashBalance`, `openingCashDate`.
  - Each is a `Card` whose `CardHeader` carries:

    | Section | Icon (emerald) | Title | Description |
    |---|---|---|---|
    | Business details | `Store` | "Business details" | "Printed at the top of every invoice and document." |
    | Invoices and printing | `Printer` | "Invoices and printing" | "Invoice numbers, currency and what prints under the items." |
    | Day, stock and cash | `Banknote` | "Day, stock and cash" | "When the business day starts, when stock counts as low, and where the cash figure starts." |

  - The fields use `layout="row"` with today's labels and help text, and `SaveBar` sits at the foot of each card.
  - Business details adds a "Customers see this" badge in `meta`.
- `PhoneList({ form })` moves out unchanged, apart from the row layout. `LogoField({ settings })` is today's `LogoPanel` body as a row: a 3.5rem preview tile, text, and the buttons.
- `business-card.tsx`:
  - `timeZoneCity(zone: string): string` takes the last segment with underscores as spaces: `Asia/Karachi` gives "Karachi", `America/Argentina/Buenos_Aires` gives "Buenos Aires", and `UTC` stays "UTC".
  - `BusinessCard({ settings, live?: { name: string; address: string; phones: { label: string; number: string }[] }, compact?: boolean, editTo?: string })` uses the `.today-panel` surface.
    - Logo tile, name, address (when present) and the first phone (when present).
    - Facts:

      | Fact | Value |
      |---|---|
      | Currency | the currency |
      | Business day | "{city} time" |
      | Invoice numbers | `{prefix}000001` |
      | Opening cash | `formatMoney(balance, currency)` when `openingCashDate` is set, otherwise "Not set" in `text-sidebar-warning` |

    - Wide and not compact: the `InvoicePreview` sits beside the card under "How it prints on every invoice".
    - Compact: two facts (Invoice numbers, Opening cash) and, with `editTo`, an "Edit business details" link.
  - `InvoicePreview({ name, address, phones, logoSrc, prefix, note })`:
    - White paper in both themes, using new tokens `--paper`, `--paper-ink`, `--paper-muted` and `--paper-line`, defined once in `:root`.
    - Shows every phone; the invoice number `{prefix}000148`; three fixed sample lines ("Basmati rice 5 kg × 2", Rs 3,600.00; "Cooking oil 3 L × 1", Rs 1,850.00; "Tea 950 g × 1", Rs 1,150.00); and a total of Rs 6,600.00.
    - Then the note, or, with no note, the amber nudge "No note under the items yet." with a link "Add one in Invoices and printing" to `/settings/invoicing`.
  - Business details passes `live` from `useWatch`, so the preview follows typing.

- [ ] **Step 1: Write the tests**
  - `business-form-values.test.ts`: each `toPayload` rule above, one assertion each.
  - `business-card.test.tsx`:
    - `timeZoneCity` covers its three cases.
    - The card shows the name, address and first phone.
    - It shows "Not set" without an opening date, and the formatted amount with one.
    - The preview shows every phone and the note, or the nudge with its link.
    - With no address and no phones, there are no empty lines (Review Focus 5).
  - `business-sections.test.tsx`: every check from `business-settings-form.test.tsx`, moved to the section that owns the field. The SKU switch and invoice prefix tests go to Invoicing; the opening cash tests (populate, withdraw, future date) to Day and cash; the server field error, blank address and logo tests to Business details. Plus:
    - `Invoices and printing sends the saved letterhead untouched`: change the prefix and save; the `PUT` body's `name`, `address` and `phones` equal the stubbed record's (Review Focus 2).
    - `Discard restores the saved values and the bar reads All changes saved`.
    - `the preview follows the name as it is typed`.
  - `tokens.test.ts`: `paper-ink` and `paper-muted` on `paper` reach 4.5:1 in both blocks.
- [ ] **Step 2: Implement**
- [ ] **Step 3: Commit:** `feat(settings): business card, invoice preview and three business sections with save bars`

### Task 4: One list design, and icon headers everywhere

**Files:**
- Create: `client/src/components/ui/segmented-control.tsx`
- Modify:
  - `client/src/components/ui/reference-list-card.tsx`;
  - the six list panels: `features/categories/categories-panel.tsx`, `features/customer-types/customer-types-panel.tsx`, `features/units/units-panel.tsx`, `features/expenses/expense-categories-panel.tsx`, `features/payment-methods/payment-methods-panel.tsx`, `features/recovery/recovery-areas-panel.tsx`;
  - `features/users/users-panel.tsx`, `features/roles/roles-panel.tsx`, `features/bank-accounts/bank-accounts-panel.tsx`, `features/recovery/recovery-settings-panel.tsx`, `features/whatsapp/whatsapp-panel.tsx`;
  - `features/dashboard/dashboard-page.tsx`, whose Trends period now uses `SegmentedControl`;
  - `lib/format.ts`, where `countOf` gains an optional plural.
- Test: `client/src/components/ui/reference-list-card.test.tsx` and `segmented-control.test.tsx` (new); update the panel tests that used the status select.

**Interfaces:**
- `SegmentedControl<T extends string>({ label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; size?: 'sm' | 'md' })`: a `role="group"` with `aria-label`, holding buttons with `aria-pressed`, joined edges and a raised selected segment.
- `countOf(count: number, noun: string, plural = `${noun}s`): string`. Existing calls are unchanged.
- `ReferenceListCard` gains `icon: LucideIcon` and `noun: string` (singular).
  - The header shows an indigo chip and a `meta` count badge, `countOf(meta.total, noun, nouns)`, once `meta` has arrived.
  - The status select becomes `<SegmentedControl label="Filter by status" options={[{ value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />`.
- Panels:
  - Each list's name cell leads with `<InitialsAvatar name={row.name} size="sm" />`.
  - Icons and nouns:

    | Panel | Icon | Singular noun |
    |---|---|---|
    | Product categories | `Tag` | category |
    | Customer types | `Users` | customer type |
    | Units | `Ruler` | unit |
    | Expense categories | `ReceiptText` | expense category |
    | Payment methods | `CreditCard` | payment method |
    | Recovery areas | `MapPin` | recovery area |

  - Header chips on the other panels:

    | Panel | Icon | Tint |
    |---|---|---|
    | Users | `UserRound` | violet |
    | Roles | `ShieldCheck` | violet |
    | Bank accounts | `Landmark` | indigo |
    | Recovery reminders | `Route` | amber |
    | WhatsApp | `MessageCircle` | amber |

  - The Users table's User column also gets `InitialsAvatar`. Recovery reminders' fields and the password form (`features/settings/account-section.tsx`) use `layout="row"`.

- [ ] **Step 1: Write the tests**
  - `segmented-control.test.tsx`: `marks the chosen option pressed and reports a new choice`.
  - `reference-list-card.test.tsx`: `counts with the right noun` ("1 category", "4 categories"); `filters by status through the switch` (clicking "Active" calls `onStatusChange('active')`).
  - Panel tests that chose a status through the select now click the switch.
- [ ] **Step 2: Implement**
- [ ] **Step 3: Commit:** `style(settings): one list design with counts and a status switch; icon headers on every section`

### Task 5: Ctrl K reaches every settings section

**Files:**
- Modify: `client/src/components/command-palette.tsx`
- Test: `client/src/components/command-palette.test.tsx` (extend)

**Interfaces:**
- Consumes `visibleSettingsGroups` and `useSettingsAccess` from Task 2.
- Once something is typed, the palette adds a command for each visible section whose label or keywords match: `{ id: 'settings:' + slug, label, icon, to: '/settings/' + slug, hint: 'Settings' }`. With nothing typed it adds none, so the empty palette stays as it is.

- [ ] **Step 1: Write the tests**
  - `finds a settings section by a search word`: an administrator types "kg", and "Units" shows with the hint "Settings".
  - `offers only the sections the role may open`: staff typing "role" get no Roles entry.
- [ ] **Step 2: Implement**
- [ ] **Step 3: Commit:** `feat(search): jump to any settings section from Ctrl K`

### Task 6: Verification

- [ ] **Step 1:** From `client/`: `npm run typecheck`, `npm run lint` (0 errors), `npx vitest run` (all pass), `npm run build`. From `server/`: `npm run typecheck`, `npm run lint`, `npx vitest run tests/integration/settings-summary.test.ts`.
- [ ] **Step 2:** In the browser (dev server restarted if the Tailwind config changed), look at:
  - `/settings` at 1366 px, which goes to Business details;
  - Product categories, Users and Password and sign-in;
  - a narrow screen (375 px), with the menu, then a section and back;
  - light and dark;
  - Ctrl K, typing "units".
- [ ] **Step 3:** Fix anything found, then commit as one: `fix(settings): ...`
