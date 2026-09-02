import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/modules/auth/auth.service.js';

describe('password hashing', () => {
  it('never stores the plaintext password', async () => {
    const hash = await hashPassword('CorrectHorse1!');
    expect(hash).not.toContain('CorrectHorse1!');
    expect(hash.startsWith('$2')).toBe(true);
  });

  it('uses a cost factor of 12', async () => {
    const hash = await hashPassword('CorrectHorse1!');
    expect(hash.split('$')[2]).toBe('12');
  });

  it('salts each hash, so identical passwords hash differently', async () => {
    const [first, second] = await Promise.all([hashPassword('SamePassword1!'), hashPassword('SamePassword1!')]);
    expect(first).not.toBe(second);
  });

  it('verifies the correct password and rejects anything else', async () => {
    const hash = await hashPassword('CorrectHorse1!');
    await expect(verifyPassword('CorrectHorse1!', hash)).resolves.toBe(true);
    await expect(verifyPassword('correcthorse1!', hash)).resolves.toBe(false);
    await expect(verifyPassword('', hash)).resolves.toBe(false);
  });
});
