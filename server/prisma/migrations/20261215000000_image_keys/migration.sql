-- Where an image lives in object storage (Cloudflare R2), beside the public URL
-- the columns already hold. Both are NULL for an image that is still a local
-- file, which is every image until the storage migration has moved it. Nothing
-- is rewritten here: existing rows keep working exactly as they are.
ALTER TABLE "Business" ADD COLUMN "logoKey" TEXT;
ALTER TABLE "Product" ADD COLUMN "imageKey" TEXT;
