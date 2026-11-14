export type AvatarTint = 'indigo' | 'emerald' | 'amber' | 'violet';

const TINTS: readonly AvatarTint[] = ['indigo', 'emerald', 'amber', 'violet'];

/**
 * A soft tint for a name's initials, the same every time for the same name, so
 * a customer keeps their colour from one list to the next.
 */
export function avatarTint(name: string): AvatarTint {
  let sum = 0;
  for (const char of name.trim().toLowerCase()) sum += char.codePointAt(0) ?? 0;
  return TINTS[sum % TINTS.length] as AvatarTint;
}
