import { shownPicture } from './places';

/** The letters shown where there is no logo: "Naimat Traders" is NT, "Hassan" is HA. The POS makes them the same way. */
export function initialsOf(name) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map((word) => [...word][0]) : [...(words[0] ?? '')].slice(0, 2);
  return letters.join('').toUpperCase();
}

/** Two numbers in one field are one to call and one to read. */
function toPhone(written) {
  const text = written?.trim() ?? '';
  const number = text.split(/[/,;]/)[0].replace(/[^\d+]/g, '');
  return number.replace('+', '').length >= 7 ? [{ text, href: `tel:${number}` }] : [];
}

/** Whose shop it is: from Business details in the POS. What is empty there comes from the settings of this shop. */
export function toBusiness(business, settings, places) {
  const phones = (business?.phones ?? []).flatMap(toPhone);
  return {
    name: business?.name?.trim() || settings.name || 'Online shop',
    logo: shownPicture(business?.logo, places),
    address: business?.address?.trim() || settings.address,
    hours: settings.hours,
    phones: phones.length > 0 ? phones : toPhone(settings.phone),
  };
}
