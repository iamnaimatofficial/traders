/**
 * Which of a build's files the app keeps so it can open with no connection.
 *
 * The staff map is left out: it is larger than everything else together, only the
 * office opens it, and it is no use without the internet. It is fetched, and then
 * kept, the first time somebody opens it.
 */
export const neededOffline = (file: string): boolean =>
  file !== 'sw.js' && !file.endsWith('.map') && !/^assets\/map(-canvas|libre)/.test(file);
