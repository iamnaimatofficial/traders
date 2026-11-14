# Settings redesign: design

Date: 2026-11-14. Owner's pick: option A, side menu. Mockups: `.superpowers/brainstorm/3560-1794642216/content/settings-layouts.html` (the two layouts) and `settings-a-detail.html` (option A in detail).

## Intent

The owner finds Settings "very boring". Today it is a row of plain tabs over one long business form, and the Reference data tab is seven tables that look alike: no icons, no overview, nothing saying what is set or missing. The rest of the app now has the approved navy and emerald look (icon chips, raised panels, depth). Settings should match it and be quicker to find your way around.

## Goals

- A side menu beside one section at a time. Every section is one click away and the menu never moves.
- Each section has its own address (`/settings/units`), so the browser's back button works and links can point at a section.
- A navy business card heads Business details, beside a preview of how the name, address and phones print on an invoice.
- The long business form becomes three short sections, each with its own save bar saying whether anything is unsaved.
- The six lists share one restyled design: an icon, a count, Add, search, an All / Active / Inactive switch, and rows with tinted initials.
- Users, roles, bank accounts, recovery reminders, WhatsApp and the password form get the same icon headers.
- Menu counts ("Units 12") come from one server request.
- On a phone, Settings opens on the menu; a section opens on its own screen with a link back.
- Ctrl K can jump straight to a settings section.

## Non-goals

- No new settings. What each setting does, its validation and its server rules stay as they are.
- The add and edit dialogs keep their fields; they change only through shared components.
- The WhatsApp connection flow stays as it is.
- No warning when leaving a section with unsaved changes. The app uses `BrowserRouter`, which has no navigation blocker; the save bar shows the unsaved state instead.

## Anti-goals

- A settings page that reads as a generic template: grey list on the left, plain form on the right.
- Any setting taking more clicks or scrolling to change than today.
- Showing a section the person cannot use, or a count they could not otherwise see.

## Constraints

- Who sees what stays as today:

  | Section | Needs |
  |---|---|
  | Business details, Invoices and printing, Day, stock and cash, Recovery reminders | `business.manage` |
  | Product categories, Customer types, Units, Expense categories, Payment methods, Recovery areas | `reference.manage` |
  | Bank accounts | `reference.manage` and `business.manage` |
  | Users | `users.manage` |
  | Roles | `roles.manage` |
  | WhatsApp | `whatsapp.manage`, and the server has WhatsApp switched on |
  | Password and sign-in | signed in |

- `PUT /business` replaces the whole record, so a business section sends the saved values with its own fields laid over them. `GET /business` is open to anyone signed in.
- `businessFormSchema` has no rules that cross sections, so each section validates with `businessFormSchema.pick(...)`.
- Styling goes through tokens and the existing parts (Card, Badge, Button, InitialsAvatar, the icon chip tints); no `dark:` utilities. New colour pairs join the contrast test (4.5:1 text, 3:1 marks).

## Approaches

- **A. Side menu (chosen).** One click to any section and the menu always in view; best for changing things often. It costs a route per section and a narrow-screen variant.
- **B. Overview tiles.** Settings opens on tiles summarising each section, and a tile opens its section. It looks good, but every edit takes one more click and the summary needs more server data.
- **C. One long page with a contents list.** Dropped: it brings back the wall of tables and loads every list at once.

## Design

### Sections and addresses

One list of sections drives the menu, the routes, Ctrl K and the tests. Each entry has a slug, label, one-line description, icon, tint and the permission rule above.

| Group (tint) | Section | Address | Icon |
|---|---|---|---|
| Your business (emerald) | Business details | `/settings/business` | Store |
| | Invoices and printing | `/settings/invoicing` | Printer |
| | Day, stock and cash | `/settings/day-and-cash` | Banknote |
| Lists (indigo) | Product categories | `/settings/categories` | Tag |
| | Customer types | `/settings/customer-types` | Users |
| | Units | `/settings/units` | Ruler |
| | Expense categories | `/settings/expense-categories` | ReceiptText |
| | Payment methods | `/settings/payment-methods` | CreditCard |
| | Bank accounts | `/settings/bank-accounts` | Landmark |
| | Recovery areas | `/settings/recovery-areas` | MapPin |
| People and access (violet) | Users | `/settings/users` | UserRound |
| | Roles | `/settings/roles` | ShieldCheck |
| Collections (amber) | Recovery reminders | `/settings/recovery` | Route |
| | WhatsApp | `/settings/whatsapp` | MessageCircle |
| You (navy) | Password and sign-in | `/settings/account` | KeyRound |

- `/settings` on a wide screen (1024 px and up) sends you to the first section you may open, in menu order. On a narrower screen it shows the menu.
- Opening a section you may not use shows the existing "no access" screen, as other routes do. An unknown slug goes back to `/settings`.
- The page `<h1>` stays "Settings". Each section's title is an `<h2>`.

### Menu

- A raised panel 252 px wide, kept in view while a long section scrolls.
- Groups are headed in sentence case. Each item has its tinted icon chip and label, plus, where it applies, a count or status at the right. WhatsApp shows its link state: "Linked" in emerald or "Not linked" in amber. The section only appears when the server has WhatsApp switched on; with it off, its address shows a short note saying so rather than "no access".
- The current item gets a raised fill, a hairline ring and the emerald marker the sidebar uses. It is a `<nav aria-label="Settings sections">` of links, with `aria-current="page"` on the current one.
- On a narrow screen the same menu fills the page, every item gets a chevron, and the compact business card sits above it with "Edit business details" for those who may edit.

### Business card and invoice preview

- The navy card (the dashboard's Today panel surface) heads Business details. It shows:
  - the logo (uploaded, or the one supplied with the system), name, address and first phone;
  - four facts: Currency; Business day, the time zone's city ("Karachi time"); Invoice numbers, the prefix followed by `000001`; and Opening cash, the amount, or "Not set" in amber when no opening date has been set.
- Beside it on wide screens, "How it prints on every invoice" shows a white paper preview with the logo, name, address, every phone, a sample invoice number, three fixed sample lines, a total, and the invoice note. With no note it shows an amber nudge linking to Invoices and printing.
- The preview follows unsaved edits to the name, address and phones as you type, and shows the new logo once uploaded. The paper stays white in dark mode, because it is paper.
- On a phone the card stacks above the form and the paper preview is left out.

### Business sections

- **Business details:** name, address, phones (up to four, "1 of 4 numbers used"), and the logo (upload, remove, or the existing message when uploads are off).
- **Invoices and printing:** invoice prefix, currency, the note printed under the items, and whether item codes (SKU) print.
- **Day, stock and cash:** time zone, default customer type, default payment method, low-stock level, and opening cash with its date.

Every field sits in a two-column row: the label and a line of help on the left, the control on the right. On a narrow screen the row stacks. Help text keeps today's wording.

The save bar at the foot of each section:
- On the left, its state: "All changes saved", "Unsaved changes" with an amber dot, "Saving…", then "Saved" with a check. It is announced politely to screen readers.
- On the right: Discard, which resets to the saved values, and Save changes. Both are disabled while nothing has changed.
- Server field errors land on their fields as today, and other errors in a form alert above the bar.

### Lists

`ReferenceListCard` is restyled once, for all six lists:
- **Header:** the section's icon chip, title and description, a count chip ("4 categories") from the list's total, and the Add button.
- **Toolbar:** search, and a segmented All / Active / Inactive switch in place of the status select.
- **Rows:** the first column leads with tinted initials (InitialsAvatar), status shows as a dotted tag, and Edit stays a labelled button.

Bank accounts, Users and Roles keep their own tables with the same header. Users get initials in the User column.

### Other sections

- Recovery reminders, WhatsApp and Password and sign-in get the icon header and two-column rows.
- The password form keeps its own "Update password" button, not the save bar. Its header says who you are signed in as.

### Counts from the server

- `GET /api/settings/summary` returns the total number of records (active and inactive, matching the "All" switch) for each list the caller may manage: `categories`, `customerTypes`, `units`, `expenseCategories`, `paymentMethods`, `bankAccounts`, `recoveryAreas`, `users`, `roles`. Lists the caller cannot manage are left out.
- The route is guarded like the page: signed in, plus any of the four settings permissions.
- On the client, `useSettingsSummary()` caches the counts. Every create in those lists refreshes them. While the counts are loading or have failed, the menu shows no numbers rather than a placeholder.

### Ctrl K

The command palette lists each settings section the person can open: its label, "Settings" beside it, and its own search words (for example, Units matches "kg" and "unit").

## Testing

- **Settings page:** the menu shows exactly the sections a role allows, in order. A wide screen goes from `/settings` to the first allowed section; a narrow one shows the menu. Each address shows its section. The back link appears on narrow screens. An address for a section you may not use shows "no access".
- **Business sections:** each sends only its own changes laid over the saved values (the `PUT` body is checked), the save bar moves through its states, and Discard restores the saved values. The checks in `business-settings-form.test.tsx` move to the section that now owns each field.
- **Lists:** the count chip and the segmented switch drive the same filter as today. Existing panel tests keep passing.
- **Server:** the summary returns the right counts and leaves out lists the caller cannot manage. Signed out gets 401; a signed-in user without settings access gets 403.

## Left to the builder

- How the screen-width switch is wired (`lib/use-media-query.ts` exists), and the menu's sticky offset under the top bar.
- The sample invoice lines.
- Whether the segmented switch reuses the dashboard's period control or becomes a shared component.
- The singular noun the count chip needs ("1 category"); `ReferenceListCard` has only the plural today.
- Splitting `business-settings-form.tsx` into the three sections and a shared save bar, without changing the field components.

## Calls I made (not yet confirmed by the owner)

- The business card moved from above every section, as in the first mockup, to the head of Business details, so list sections start right under the title and the menu never moves. Shown in the detail mockup.
- Menu counts include inactive records.
- The business card shows read-only to anyone who can open Settings, because the business details are already open to everyone signed in.
- Edit stays a labelled button, as today, rather than the icon-only button in the mockup.
- The builder check was done by me rather than a separate reviewer, following the owner's no-review-agents rule.
