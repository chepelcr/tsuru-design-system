// art.js — THE CLOTHES AN APP BRINGS. The catalog belongs to the account; an app (La Ruta del Churchill's shop, a fair)
// can dress the same person in more: football kits, wearable pieces and performers. Those drawings are data of the app
// that sells them, so the engine has none of its own: the app registers them once, before drawing, and also inside its
// carving worker. An id nobody registered draws nothing.
const art = { kits: {}, wear: {}, performers: {} };

const entries = (group) => Object.fromEntries(Object.entries(group).filter(([id]) => id[0] !== "_"));

/** Registers (adds or replaces) kits, wearable pieces and performers. `_note` keys are ignored. */
export function defineArt({ kits, wear, performers } = {}) {
  if (kits) Object.assign(art.kits, entries(kits));
  if (wear) Object.assign(art.wear, entries(wear));
  if (performers) Object.assign(art.performers, entries(performers));
}

export const kitArt = (id) => art.kits[id] || null;
export const wearArt = (id) => art.wear[id] || null;
export const performerArt = (id) => art.performers[id] || null;
/** The ids of every wearable piece, in the order they were registered (they are painted in that order). */
export const wearIds = () => Object.keys(art.wear);
