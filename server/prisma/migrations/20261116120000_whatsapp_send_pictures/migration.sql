-- Thank-yous and reminders go as a picture with the shop's logo, their wording as its
-- caption, unless the shop switches it off in Settings → WhatsApp.
ALTER TABLE "WhatsAppSettings" ADD COLUMN "sendPictures" BOOLEAN NOT NULL DEFAULT true;
