/** Short, and different for another picture, so a browser never shows the old one. */
export const mark = (text) => [...text].reduce((sum, letter) => (Math.imul(sum, 31) + letter.codePointAt(0)) >>> 0, 7).toString(36);

/** A photo without the white around the pack, for coloured backgrounds. See app/pack. A drawing has none to begin with. */
export const packPicture = ({ id, image }) => (image.startsWith('http') ? `/pack/${id}?v=${mark(image)}` : image);
