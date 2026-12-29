import { cn } from '@/lib/utils';

const DRAWINGS = {
  bottle: ['M10 2.5h4v3.2l2 3.3v11a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 8 20V9l2-3.3z', 'M8 11.5h8M8 17h8'],
  jar: ['M7 3.5h10v3H7zM6.5 6.5h11l1 3v9.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V9.5z', 'M5.5 12h13M5.5 17h13'],
  cup: ['M5.5 7h13l-1.7 13H7.2zM4.5 4.5h15V7h-15z', 'M6.2 12h11.6'],
  pickle: ['M8 3.5h8v3H8zM8 6.5c-2 1-2.5 2.5-2.5 4.5v8a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-8c0-2-.5-3.5-2.5-4.5', 'M9.5 12.5v5M12 11.5v6M14.5 12.5v5'],
  bag: ['M6 3.5h12l-1 3c.8 4 .8 7 0 11l1 3H6l1-3c-.8-4-.8-7 0-11z', 'M9.5 12h5'],
  box: ['M12 3.5 20 7.5v9l-8 4-8-4v-9z', 'M4 7.5l8 4 8-4M12 11.5v9'],
};

// The owner names the categories, so the drawing follows the words in the name.
const WORDS = [
  [/\b(pickle|achar|chutn)/i, 'pickle'],
  [/\b(jam|jelly|honey|spread|butter)/i, 'jar'],
  [/\b(imli|cup|yog|cream)/i, 'cup'],
  [/\b(sauce|ketchup|drink|juice|water|oil|syrup|vinegar|cola|bottle)/i, 'bottle'],
  [/\b(snack|chip|crisp|nimko|papar|slant|stick|cracker|croaker|bugle|ring|biscuit|cookie|candy|sweet|toff|masala|spice|tea|salt|sugar|rice|flour)/i, 'bag'],
];

export function CategoryIcon({ name, className, strokeWidth = 1.4 }) {
  const [, drawing] = WORDS.find(([words]) => words.test(name)) ?? [null, 'box'];
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={cn('shrink-0', className)}>
      {DRAWINGS[drawing].map((path) => (
        <path key={path} d={path} />
      ))}
    </svg>
  );
}
