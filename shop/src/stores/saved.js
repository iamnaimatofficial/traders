import { createJSONStorage } from 'zustand/middleware';

/** The device's own storage. A full or blocked storage must not stop the shop, so a failed save is let go. */
export const savedOnDevice = createJSONStorage(() => {
  const device = globalThis.localStorage;
  if (!device) throw new Error('No storage here');
  return {
    getItem: (name) => {
      const text = device.getItem(name);
      try {
        JSON.parse(text);
        return text;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      try {
        device.setItem(name, value);
      } catch {
        // The cart still works until the page is closed.
      }
    },
    removeItem: (name) => device.removeItem(name),
  };
});
