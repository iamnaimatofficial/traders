import { describe, expect, it } from 'vitest';
import { avatarTint } from './avatar-tint';
import { initials } from './format';

describe('avatarTint', () => {
  it('gives the same name the same tint every time, whatever its case or spacing', () => {
    expect(avatarTint('Ayesha Khan')).toBe(avatarTint('Ayesha Khan'));
    expect(avatarTint(' ayesha khan ')).toBe(avatarTint('Ayesha Khan'));
  });

  it('spreads names across the tints', () => {
    const names = ['Ayesha Khan', 'Bilal General Store', 'Hamza Kiryana', 'Al-Madina Store', 'Sara Iqbal', 'Imran Yousaf'];
    expect(new Set(names.map(avatarTint)).size).toBeGreaterThan(1);
  });
});

describe('initials', () => {
  it('takes the first letters of the first two words', () => {
    expect(initials('Bilal General Store')).toBe('BG');
    expect(initials('ayesha')).toBe('A');
  });
});
