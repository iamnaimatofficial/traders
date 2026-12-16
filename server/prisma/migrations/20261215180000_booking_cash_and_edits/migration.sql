-- Cash an order booker took at the shop, kept with the booking as a note for the
-- office (nothing is posted until the order is approved), and when the booker last
-- changed an order, so the office can be told the order was edited. Existing
-- bookings get 0 and NULL: nothing about them changes.
ALTER TABLE "OrderBooking" ADD COLUMN "bookerEditedAt" TIMESTAMPTZ(3),
ADD COLUMN "cashReceived" DECIMAL(14,2) NOT NULL DEFAULT 0;
