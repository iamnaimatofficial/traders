-- What the owner may decide about the online shop's look: its top line, banners and
-- offers, and the pictures uploaded for them. Two new tables; no existing row is changed.
CREATE TABLE "ShopDesign" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "content" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" UUID,

    CONSTRAINT "ShopDesign_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ShopPicture" (
    "id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "key" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopPicture_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShopPicture_url_key" ON "ShopPicture"("url");

ALTER TABLE "ShopDesign" ADD CONSTRAINT "ShopDesign_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
