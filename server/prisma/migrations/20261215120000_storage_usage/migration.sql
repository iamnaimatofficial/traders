-- How many requests the application has made to Cloudflare R2 in each calendar
-- month (UTC), by Cloudflare's two billed classes. The server counts a request
-- here before it makes it, and stops using R2 for the rest of the month once a
-- limit is reached, so the free tier is not exceeded. One small row a month; a
-- new table, nothing existing is touched.
CREATE TABLE "StorageUsage" (
    "month" TEXT NOT NULL,
    "classA" INTEGER NOT NULL DEFAULT 0,
    "classB" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StorageUsage_pkey" PRIMARY KEY ("month")
);
