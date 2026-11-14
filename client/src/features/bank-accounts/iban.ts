/**
 * IBANs are printed in groups of four and typed in whatever case the bank used.
 * The server stores one without spaces and in upper case, and that is the form
 * it checks; these helpers only change how one is shown and how it is checked
 * before it is sent. What is sent is what was typed.
 */

/** Two letters, two digits, then 11–30 letters or digits — the server's rule. */
const IBAN_PATTERN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;

/** Spaces removed and upper case: the form the server stores. */
export const normaliseIban = (value: string): string => value.replace(/\s+/g, '').toUpperCase();

/** `PK36SCBL0000001123456702` → `PK36 SCBL 0000 0011 2345 6702`. */
export const formatIban = (value: string): string => normaliseIban(value).replace(/(.{4})(?=.)/g, '$1 ');

/** A blank IBAN is valid, because it is optional. */
export const isValidIban = (value: string): boolean => {
  const normalised = normaliseIban(value);
  return normalised === '' || IBAN_PATTERN.test(normalised);
};
