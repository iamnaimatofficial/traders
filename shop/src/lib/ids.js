/** An id nobody can guess. `crypto.randomUUID` is missing on plain http pages, such as a phone on the shop's own Wi-Fi. */
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

export const isId = (value) => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
