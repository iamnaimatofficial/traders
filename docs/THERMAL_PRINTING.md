# Thermal printing

Print a sale on the counter's receipt printer as a slip, 72 mm wide on an 80 mm roll or 48 mm
on a 58 mm roll. The slip carries the same figures, labels and note as the A4 invoice, because
both are drawn from the same invoice. It is black only, as a thermal printer prints, with the
shop's logo turned black and white.

- **Turn it on** in **Settings → Business → Invoices and printing → Thermal printer**: choose
  the roll your printer takes. Off, printing stays as it was: the A4 invoice only.
- **Print a sale** from its page: **Print slip** prints the slip, **Print A4** the invoice.
  Both open the same preview first.
- **After each sale** (same settings card): tick **Open the slip after each sale** and saving a
  sale at the counter opens its slip, ready to print with one click. Drafts never open one.

## What the slip says

From the top: the logo, the shop's address and phone numbers, **Sales Invoice** with the
invoice number, the date and time, the order booker and who prepared it; the customer with
their customer number, phone and address; each item with how many at what rate and what that
comes to, any discount on the line, and its code when **Print SKUs on invoices** is on; then
the A4's figures (subtotal, discount, the **Invoice Total** in a black bar, previous balance,
payment received and the **Outstanding Balance** in figures and in words); the invoice note;
a line for the customer to sign; and a thank-you.

Names written in Urdu (a customer, a product, the note) print in Urdu, shaped as the WhatsApp
pictures are. A draft or a cancelled sale says so across the top, so it cannot pass as a bill.

## Setting up the counter PC

Nothing to install in the app. On the PC the printer is attached to:

1. **Install the printer's Windows driver**, from the maker's disc or website, and print its
   test page from Windows.
2. In the driver's **Printing preferences**, set the **paper** to the roll, for example
   *80 mm x 297 mm* or *Roll paper 80 mm*, and **cut at the end of the document** if the
   printer has a cutter.
3. The first time you print a slip, in the browser's print window: choose the thermal printer,
   set **Margins** to **None** and **Scale** to **Default** (or 100). The browser remembers
   these for next time.

To print without the print window each time, start the counter's browser with
`--kiosk-printing` added to its shortcut: Chrome and Edge then print straight to the default
printer. Make the thermal printer the default first.

## If something is wrong

- **The slip shows an error on Vercel but A4 prints:** the slip's fonts were not published with
  the server. See `includeFiles` in [VERCEL-BACKEND.md](VERCEL-BACKEND.md).
- **The slip prints small, or with wide margins:** the browser is shrinking the page to fit.
  Set **Margins** to **None** and **Scale** to **Default**, and check the driver's paper is
  the roll and not A4.
- **The edges are cut off on a 58 mm printer:** **Thermal printer** is set to 80 mm. Choose
  58 mm.
- **Blank paper feeds after the slip:** the driver's paper is longer than the slip and it does
  not cut at the end of the document. Turn that on in the driver.
- **The slip is very faint:** raise **Print density** (or *darkness*) in the driver.

## Not included

- Printing with no browser at all, or opening the cash drawer from the app: both need a small
  helper program on the counter PC. Many drivers can open the drawer on every print by
  themselves: look for *Cash drawer* in the driver's settings.
- A slip for a payment received on its own: the WhatsApp receipt picture covers that today.
