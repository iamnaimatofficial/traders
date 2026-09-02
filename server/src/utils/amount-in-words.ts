/**
 * Amount in words, for invoice documents.
 *
 * Works from the canonical decimal string rather than a JavaScript number, so a
 * figure the rest of the system stores exactly is not first passed through a
 * float. The fractional part is spelled out too: an invoice that says "One
 * Thousand Two Hundred Fifty" for 1,250.55 is not a legally useful document.
 *
 * Short scale (thousand / million / billion). The plan does not specify a
 * numbering system, so the internationally recognisable one is used rather than
 * inventing a lakh/crore convention.
 */

const ONES = [
  'Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
  'Eighteen', 'Nineteen',
] as const;

const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'] as const;

/** Scale words, paired with the power of ten each represents. */
const SCALES: { value: bigint; name: string }[] = [
  { value: 1_000_000_000_000n, name: 'Trillion' },
  { value: 1_000_000_000n, name: 'Billion' },
  { value: 1_000_000n, name: 'Million' },
  { value: 1_000n, name: 'Thousand' },
];

/** Spells a whole number below one thousand. */
function underThousand(value: number): string {
  if (value < 20) return ONES[value] as string;
  if (value < 100) {
    const unit = value % 10;
    return `${TENS[Math.floor(value / 10)]}${unit ? ` ${ONES[unit]}` : ''}`;
  }
  const remainder = value % 100;
  return `${ONES[Math.floor(value / 100)]} Hundred${remainder ? ` ${underThousand(remainder)}` : ''}`;
}

/**
 * Spells a non-negative whole number.
 *
 * `bigint` throughout: an invoice total is bounded by Decimal(14,2), but the
 * arithmetic here should not be the thing that breaks if that ever widens.
 */
function wholeNumberInWords(value: bigint): string {
  if (value === 0n) return 'Zero';

  const parts: string[] = [];
  let remaining = value;

  for (const scale of SCALES) {
    if (remaining >= scale.value) {
      const count = remaining / scale.value;
      remaining %= scale.value;
      parts.push(`${wholeNumberInWords(count)} ${scale.name}`);
    }
  }

  if (remaining > 0n) parts.push(underThousand(Number(remaining)));
  return parts.join(' ');
}

export interface AmountInWordsOptions {
  /** Currency name for the whole part, e.g. "Rupees". */
  currencyName?: string;
  /** Name for the hundredth part, e.g. "Paisa". */
  fractionName?: string;
}

/**
 * Renders a decimal string as words.
 *
 * @param amount canonical decimal string, e.g. `"1250.55"`
 */
export function amountInWords(amount: string, options: AmountInWordsOptions = {}): string {
  const trimmed = amount.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Cannot spell "${amount}" — expected a decimal number.`);
  }

  const negative = trimmed.startsWith('-');
  const [wholePart = '0', fractionPart = ''] = trimmed.replace('-', '').split('.');

  // Rounded to two places the same way money is stored, so the words and the
  // printed figure can never disagree. Done on the digits rather than through a
  // float: `0.005 * 100` is 0.5000000000000001, and an amount that spells
  // differently depending on binary representation is not acceptable on a
  // document a customer signs.
  const digits = fractionPart.padEnd(3, '0');
  const hundredths = Number(digits.slice(0, 2));
  const roundUp = Number(digits[2]) >= 5;

  let whole = BigInt(wholePart);
  let fraction = roundUp ? hundredths + 1 : hundredths;
  if (fraction === 100) {
    whole += 1n;
    fraction = 0;
  }

  const words: string[] = [];
  if (negative && (whole > 0n || fraction > 0)) words.push('Minus');

  words.push(wholeNumberInWords(whole));
  if (options.currencyName) words.push(options.currencyName);

  if (fraction > 0) {
    words.push('and', underThousand(fraction));
    if (options.fractionName) words.push(options.fractionName);
  }

  return words.join(' ');
}
