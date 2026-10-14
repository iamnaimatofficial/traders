-- WhatsApp connection: the encrypted login and the single-holder lease.
--
-- Nothing here touches existing tables. Both are written only by a process that
-- has WHATSAPP_ENABLED=true; on a deployment that never turns it on they stay empty.

CREATE TABLE "WhatsAppAuth" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppAuth_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "WhatsAppLease" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "holder" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "WhatsAppLease_pkey" PRIMARY KEY ("id")
);
