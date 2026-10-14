import { describe, expect, it } from 'vitest';
import { createAuthCipher } from '../../src/modules/whatsapp/auth-crypto.js';

const SECRET = 'a-test-secret-that-is-comfortably-over-thirty-two-characters';

describe('the WhatsApp login cipher', () => {
  it('round-trips a value, including text that is not ASCII', () => {
    const cipher = createAuthCipher(SECRET);
    const plain = JSON.stringify({ name: 'نعمت ٹریڈرز', keys: [1, 2, 3], nested: { ok: true } });

    expect(cipher.decrypt(cipher.encrypt(plain))).toBe(plain);
  });

  it('never stores the plaintext', () => {
    const stored = createAuthCipher(SECRET).encrypt('super-secret-session-key');

    expect(stored).not.toContain('super-secret-session-key');
    expect(stored.startsWith('v1.')).toBe(true);
    expect(stored.split('.')).toHaveLength(4);
  });

  it('encrypts the same value differently each time, so equal keys are not visibly equal', () => {
    const cipher = createAuthCipher(SECRET);

    expect(cipher.encrypt('same')).not.toBe(cipher.encrypt('same'));
  });

  it('refuses to decrypt with a different secret', () => {
    const stored = createAuthCipher(SECRET).encrypt('value');
    const other = createAuthCipher('a-completely-different-secret-of-sufficient-length-1234');

    expect(() => other.decrypt(stored)).toThrow(/could not be decrypted/i);
  });

  it('detects a row that has been altered, rather than decrypting it to something wrong', () => {
    const cipher = createAuthCipher(SECRET);
    const [version, iv, tag, body] = cipher.encrypt('a value long enough to flip a byte in').split('.');
    const bytes = Buffer.from(body!, 'base64');
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;

    expect(() => cipher.decrypt([version, iv, tag, bytes.toString('base64')].join('.'))).toThrow(/could not be decrypted/i);
  });

  it('does not reveal in its error whether the key or the row was at fault', () => {
    const stored = createAuthCipher(SECRET).encrypt('value');
    const wrongKey = () => createAuthCipher('another-secret-that-is-also-long-enough-to-pass-1').decrypt(stored);
    const damaged = () => createAuthCipher(SECRET).decrypt(`${stored.slice(0, -4)}AAAA`);

    expect(wrongKey).toThrow(/could not be decrypted/i);
    expect(damaged).toThrow(/could not be decrypted/i);
  });

  it('rejects a row in a format it does not know', () => {
    expect(() => createAuthCipher(SECRET).decrypt('v9.a.b.c')).toThrow(/unknown format/i);
    expect(() => createAuthCipher(SECRET).decrypt('not-encrypted-at-all')).toThrow(/unknown format/i);
  });

  it('refuses a secret too short to be one', () => {
    expect(() => createAuthCipher('short')).toThrow(/at least 32/i);
  });
});
