// The POS keeps unit names short, because they print in a narrow column. A customer reads the whole word.
const READ_AS = {
  piece: ['pc', 'pcs', 'pce', 'pieces', 'nos'],
  packet: ['pkt', 'pkts', 'pack', 'packs', 'packets'],
  carton: ['ctn', 'ctns', 'cartons'],
  box: ['bx', 'boxes'],
  bottle: ['btl', 'btls', 'bottles'],
  bundle: ['bdl', 'bundles'],
  bag: ['bags'],
  dozen: ['doz', 'dzn'],
  liter: ['ltr', 'ltrs', 'lit', 'litre', 'litres', 'liters'],
  meter: ['mtr', 'mtrs', 'metre', 'metres', 'meters'],
};
const WORDS = new Map(Object.entries(READ_AS).flatMap(([word, short]) => short.map((each) => [each, word])));

export function unitWord(written) {
  const word = written.trim().toLowerCase().replace(/\.$/, '');
  return WORDS.get(word) ?? word;
}

// Said the same for one and for many: "2 kg", "2 dozen".
const SAME = new Set(['dozen', 'feet', 'kilo', 'gross']);
const isMeasure = (word) => word.length <= 2 || SAME.has(word);

export function plural(word) {
  if (isMeasure(word)) return word;
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`;
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  return /[a-z]$/.test(word) ? `${word}s` : word;
}

export const count = (number, word) => `${number} ${number === 1 ? word : plural(word)}`;

/** "a carton", "an egg tray". */
export const one = (word) => `${/^[aeio]/.test(word) ? 'an' : 'a'} ${word}`;

export const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);

/** What a customer buys: "Carton of 60", "Single piece", "1 kg". */
export function unitName(word, size) {
  if (size === 1) return isMeasure(word) ? `1 ${word}` : `Single ${word}`;
  return size > 1 ? `${capital(word)} of ${size}` : capital(word);
}
