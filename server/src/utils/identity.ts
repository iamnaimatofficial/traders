/**
 * Canonical forms for the two identifiers a person is recognised by.
 *
 * Both exist because these values are looked up, not just displayed. A phone
 * number is a login identifier and a unique index; if it were stored however it
 * was typed, `0300 1234567` and `0300-1234567` would be two different accounts,
 * and somebody who registered with one and signed in with the other would be
 * told their number does not exist.
 *
 * Normalising on the way in — rather than on the way out, or at comparison time
 * — means the database holds one spelling per number and the unique index does
 * the work it was created to do.
 */

/**
 * Digits, keeping a leading `+` when the caller gave one.
 *
 * Everything else goes: spaces, dashes, brackets, the dots people type. The `+`
 * is kept because it is the only character that carries meaning — it marks an
 * international number, and dropping it would make `+92 300 …` collide with a
 * local `0300 …` that belongs to somebody else.
 */
export function normalisePhone(value: string): string {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, '');
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}

/** How many actual digits a phone number carries, ignoring punctuation. */
export function phoneDigitCount(value: string): number {
  return value.replace(/\D/g, '').length;
}

/**
 * A Pakistani CNIC in its canonical `#####-#######-#` form.
 *
 * Stored formatted rather than as bare digits because that is how it is printed
 * on the card and how anyone reading a record expects to see it. The dashes are
 * derived, never trusted from input, so `1234512345671` and `12345-1234567-1`
 * cannot both be stored as different values for the same person.
 */
export function formatCnic(value: string): string {
  const digits = value.replace(/\D/g, '');
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12, 13)}`;
}

/** True when the value carries exactly the 13 digits a CNIC has. */
export function isCnicShaped(value: string): boolean {
  return value.replace(/\D/g, '').length === 13;
}

/**
 * Whether a sign-in identifier should be looked up as an email or as a phone.
 *
 * An `@` is the discriminator: no phone number contains one, and every email
 * does. Deliberately not a full email validation — that is the login form's
 * job, and guessing wrong here would only mean looking in the wrong column and
 * failing the sign-in, which is what an unknown identifier does anyway.
 */
export function looksLikeEmail(identifier: string): boolean {
  return identifier.includes('@');
}
