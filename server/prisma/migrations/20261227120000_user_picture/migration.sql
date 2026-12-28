-- A person's own profile picture: the address it is read from, and its R2 key once it is
-- in object storage. Both are NULL until they add one; no existing row is changed.
ALTER TABLE "User" ADD COLUMN "imagePath" TEXT;
ALTER TABLE "User" ADD COLUMN "imageKey" TEXT;
