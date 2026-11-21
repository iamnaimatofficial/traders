import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import type * as BaileysModule from '@whiskeysockets/baileys';
import type { AuthenticationState } from '@whiskeysockets/baileys';
import type { AuthCipher } from './auth-crypto.js';

/**
 * Baileys, imported lazily.
 *
 * Only ever referenced as a *type* here and passed in as a value by the caller.
 * A static `import` of the library would make every process that loads this file
 * — including the serverless API, which must never run WhatsApp — pay to load it.
 */
type Baileys = typeof BaileysModule;

const CREDS_KEY = 'creds';

export interface LoadedAuth {
  state: AuthenticationState;
  /** Persists the device identity. Wired to the socket's `creds.update` event. */
  saveCreds: () => Promise<void>;
  /** True once an account has been linked — not merely once keys have been generated. */
  linked: boolean;
}

/**
 * The library's auth state, kept in Postgres instead of a folder of files.
 *
 * Its own `useMultiFileAuthState` helper is documented as not for production —
 * thousands of tiny files, no locking — and on this deployment a folder is not an
 * option anyway. The shape is the same: one record for the device identity, and a
 * key/value store the session protocol reads and writes as messages are sent.
 *
 * Everything is encrypted before it reaches the database. Nothing about messages,
 * chats or contacts passes through here; these are the protocol's own keys.
 */
export async function loadAuthState(baileys: Baileys, cipher: AuthCipher): Promise<LoadedAuth> {
  const { initAuthCreds, BufferJSON, proto } = baileys;

  // `BufferJSON` round-trips the Buffers the keys are made of; plain JSON would
  // turn them into `{type:"Buffer",data:[…]}` objects the library cannot use.
  const seal = (value: unknown) => cipher.encrypt(JSON.stringify(value, BufferJSON.replacer));
  const open = (stored: string): unknown => JSON.parse(cipher.decrypt(stored), BufferJSON.reviver);

  const row = await prisma.whatsAppAuth.findUnique({ where: { key: CREDS_KEY } });
  const creds = row ? (open(row.value) as AuthenticationState['creds']) : initAuthCreds();

  const writeCreds = () => {
    const value = seal(creds);
    return prisma.whatsAppAuth.upsert({
      where: { key: CREDS_KEY },
      create: { key: CREDS_KEY, value },
      update: { value },
    });
  };

  const keyName = (type: string, id: string) => `${type}:${id}`;

  const keys: AuthenticationState['keys'] = {
    async get(type, ids) {
      const rows = await prisma.whatsAppAuth.findMany({
        where: { key: { in: ids.map((id) => keyName(type, id)) } },
      });

      const found: Record<string, unknown> = {};
      for (const stored of rows) {
        let value = open(stored.value);
        // The one key type the library stores as a protobuf message rather than a
        // plain object; it has to be rebuilt as one or app-state sync fails.
        if (type === 'app-state-sync-key' && value) {
          value = proto.Message.AppStateSyncKeyData.fromObject(value as object);
        }
        found[stored.key.slice(type.length + 1)] = value;
      }
      return found as never;
    },

    async set(data) {
      const kept: { key: string; value: string }[] = [];
      const forgotten: string[] = [];
      for (const [type, entries] of Object.entries(data)) {
        for (const [id, value] of Object.entries(entries ?? {})) {
          const key = keyName(type, id);
          // A null value is the library's way of saying "forget this key".
          if (value) kept.push({ key, value: seal(value) });
          else forgotten.push(key);
        }
      }
      if (kept.length === 0 && forgotten.length === 0) return;

      // One transaction, so a crash mid-update cannot leave the session with half
      // of a key rotation — which would break sending until the next link. And a
      // few statements, not one per key: linking saves 812 pre-keys at once, and a
      // round trip each held the transaction past Prisma's 5-second limit wherever
      // the database was a few milliseconds away, so the save failed every retry.
      await prisma.$transaction([...keepStatements(kept), ...forgetStatements(forgotten)]);
    },
  };

  return {
    state: { creds, keys },
    saveCreds: async () => {
      await writeCreds();
    },
    // The identity (`me`) is only filled in once the phone has approved the link.
    linked: Boolean(creds.me?.id),
  };
}

/**
 * Keys per statement. The largest save, the 812 pre-keys of a new link, takes two;
 * each stays far inside Postgres's limit of 65,535 values in one statement.
 */
const KEYS_PER_STATEMENT = 500;

function inChunks<T>(items: T[]): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += KEYS_PER_STATEMENT) {
    chunks.push(items.slice(start, start + KEYS_PER_STATEMENT));
  }
  return chunks;
}

/** Stores keys, replacing any already held under the same name. */
function keepStatements(rows: { key: string; value: string }[]): Prisma.PrismaPromise<number>[] {
  return inChunks(rows).map(
    (chunk) => prisma.$executeRaw`
      INSERT INTO "WhatsAppAuth" ("key", "value", "updatedAt")
      VALUES ${Prisma.join(chunk.map(({ key, value }) => Prisma.sql`(${key}, ${value}, now())`))}
      ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = EXCLUDED."updatedAt"`,
  );
}

function forgetStatements(keys: string[]): Prisma.PrismaPromise<Prisma.BatchPayload>[] {
  return inChunks(keys).map((chunk) => prisma.whatsAppAuth.deleteMany({ where: { key: { in: chunk } } }));
}

/** Forgets the login entirely. After this the next connection starts from a QR code. */
export async function clearAuthState(): Promise<void> {
  await prisma.whatsAppAuth.deleteMany({});
}
