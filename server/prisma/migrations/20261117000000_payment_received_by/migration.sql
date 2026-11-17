-- Who collected a customer's payment: the order booker named when it was recorded, printed
-- on the WhatsApp receipt as "Received by". Null when nobody was named, and on every payment
-- recorded before this.
ALTER TABLE "Payment" ADD COLUMN "receivedById" UUID;

CREATE INDEX "Payment_receivedById_date_idx" ON "Payment"("receivedById", "date");

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
