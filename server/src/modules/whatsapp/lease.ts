import { prisma } from '../../config/prisma.js';

/**
 * The single-holder lease on the WhatsApp connection.
 *
 * See the `WhatsAppLease` model for why this is a row and not a lock. The holder
 * renews well inside the expiry; one that stops — crashed, powered off, lost its
 * network — is replaced after `LEASE_SECONDS`, which is the longest anyone has to
 * wait to take over from a process that died without letting go.
 */

export const LEASE_SECONDS = 45;
export const RENEW_EVERY_MS = 15_000;

export interface Lease {
  /** Takes the lease, or renews it if this holder already has it. True when held. */
  acquire(holder: string): Promise<boolean>;
  /** Lets go, so the next process does not have to wait out the expiry. */
  release(holder: string): Promise<void>;
}

export const databaseLease: Lease = {
  async acquire(holder) {
    // One statement, so two processes racing for an expired lease cannot both win.
    // The WHERE is the whole rule: take the row if it is ours, or if it has run out.
    const rows = await prisma.$queryRaw<{ holder: string }[]>`
      INSERT INTO "WhatsAppLease" ("id", "holder", "expiresAt")
      VALUES (1, ${holder}, NOW() + make_interval(secs => ${LEASE_SECONDS}))
      ON CONFLICT ("id") DO UPDATE
        SET "holder" = EXCLUDED."holder", "expiresAt" = EXCLUDED."expiresAt"
        WHERE "WhatsAppLease"."holder" = EXCLUDED."holder" OR "WhatsAppLease"."expiresAt" < NOW()
      RETURNING "holder"
    `;
    return rows.length > 0 && rows[0]?.holder === holder;
  },

  async release(holder) {
    await prisma.whatsAppLease.deleteMany({ where: { id: 1, holder } });
  },
};
