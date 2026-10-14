import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

/**
 * Encryption for the stored WhatsApp login.
 *
 * AES-256-GCM: confidentiality and tamper detection in one. A modified or
 * truncated row fails to decrypt instead of decrypting to something wrong, which
 * matters because a corrupted session key does not fail loudly inside the
 * WhatsApp library — it produces messages that never arrive.
 *
 * The operator's secret is any string of at least 32 characters, so it is stretched
 * to a 32-byte key with scrypt. The salt is fixed and public on purpose: its job
 * is to make this key different from every other use of the same passphrase, not
 * to defeat precomputation, and the passphrase is already long and random.
 *
 * Output is `v1.<iv>.<tag>.<ciphertext>`, base64 each. The version prefix is what
 * lets the format change later without guessing what an old row is.
 */

const VERSION = 'v1';
const SALT = 'naimat-traders/whatsapp-auth/v1';

export interface AuthCipher {
  encrypt(plain: string): string;
  decrypt(stored: string): string;
}

export function createAuthCipher(secret: string): AuthCipher {
  if (secret.length < 32) throw new Error('The WhatsApp auth key must be at least 32 characters.');
  const key = scryptSync(secret, SALT, 32);

  return {
    encrypt(plain) {
      // A fresh IV per value. Reusing one under GCM would break its guarantees.
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return [VERSION, iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join('.');
    },

    decrypt(stored) {
      const [version, iv, tag, body] = stored.split('.');
      if (version !== VERSION || !iv || !tag || body === undefined) {
        throw new Error('The stored WhatsApp login is in an unknown format.');
      }
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
        decipher.setAuthTag(Buffer.from(tag, 'base64'));
        return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8');
      } catch {
        // Wrong key or damaged row — indistinguishable, and the message must not
        // suggest which, or what the key might be.
        throw new Error('The stored WhatsApp login could not be decrypted. Check WHATSAPP_AUTH_KEY, or link WhatsApp again.');
      }
    },
  };
}
