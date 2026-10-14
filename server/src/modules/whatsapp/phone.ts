/**
 * Turning a phone number as typed into the number WhatsApp wants.
 *
 * Customers' numbers are free text — `0300-1234567`, `+92 300 1234567`,
 * `3001234567` — and WhatsApp needs digits with the country code and no plus:
 * `923001234567`. Getting this wrong is not a harmless typo: a message to the
 * wrong number is a message to a stranger, and a burst of sends to numbers that
 * are not on WhatsApp is the pattern that gets an account restricted. So this is
 * strict. A number it cannot place with confidence is refused, with the reason,
 * rather than guessed at.
 *
 * What it accepts:
 *  - a Pakistani mobile, in any common spelling: `03xx xxxxxxx`, `3xx xxxxxxx`,
 *    `923xx xxxxxxx`, `+92 3xx xxxxxxx`, `0092 3xx xxxxxxx`
 *  - a foreign number only when it is explicit about it — a `+` or `00` and a
 *    country code that is not Pakistan's
 *
 * What it refuses: landlines (WhatsApp is not on them), numbers that are too
 * short or too long, and anything it would have to guess the country of.
 */

export type WhatsAppNumberResult = { ok: true; digits: string } | { ok: false; reason: string };

/** E.164 allows at most 15 digits. Shorter than 8 cannot be a full international number. */
const MIN_INTERNATIONAL = 8;
const MAX_INTERNATIONAL = 15;

export function toWhatsAppNumber(raw: string | null | undefined): WhatsAppNumberResult {
  const text = (raw ?? '').trim();
  if (!text) return { ok: false, reason: 'There is no phone number.' };

  const explicitInternational = text.startsWith('+') || text.replace(/\D/g, '').startsWith('00');
  let digits = text.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);

  // Pakistan, however it was written.
  let national: string | null = null;
  if (digits.startsWith('92') && (explicitInternational || digits.length === 12)) national = digits.slice(2);
  else if (digits.startsWith('0') && !explicitInternational) national = digits.slice(1);
  else if (!explicitInternational && digits.length === 10) national = digits;

  if (national !== null) {
    if (!/^3\d{9}$/.test(national)) {
      return national.length === 10 || national.length < 10
        ? { ok: false, reason: isLandline(national) ? 'This looks like a landline, which is not on WhatsApp.' : 'This is not a valid Pakistani mobile number.' }
        : { ok: false, reason: 'This number has too many digits for a Pakistani mobile.' };
    }
    return { ok: true, digits: `92${national}` };
  }

  // Another country: only if the person said so, and only if it is a plausible length.
  if (explicitInternational) {
    if (digits.length < MIN_INTERNATIONAL || digits.length > MAX_INTERNATIONAL) {
      return { ok: false, reason: 'This international number is not the right length.' };
    }
    return { ok: true, digits };
  }

  return { ok: false, reason: 'This is not a valid mobile number. Include the area or country code.' };
}

/** Pakistani landlines start with an area code (21 Karachi, 42 Lahore, 51 Islamabad…), never a 3. */
function isLandline(national: string): boolean {
  return national.length >= 8 && !national.startsWith('3');
}

/** `923001234567` → `+92 300 1234567`, for showing back to a person. */
export function formatWhatsAppNumber(digits: string): string {
  if (/^923\d{9}$/.test(digits)) return `+92 ${digits.slice(2, 5)} ${digits.slice(5)}`;
  return `+${digits}`;
}
