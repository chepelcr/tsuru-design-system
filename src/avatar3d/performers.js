// performers.js — LOS ARTISTAS DEL PUERTO: gente con nombre y aspecto propio (DJ Urtech en la feria), no sacada de
// un guardarropa.
//
// Es un perfil de Tsuru más las piezas que lleva encima (`wear.js`: los audífonos, la camiseta sin mangas, la cadena) y lo
// que es sólo suyo (`cells`), y todo es data (`art.js → performers.<id>`). `compose.ts` lo pinta de último,
// así que el 3D, el 2D y el perfil lo llevan sin saber de él. Puro: sin DOM.
import { performerArt } from "./art.js";
import { normalizeAvatar } from "../avatar/schema";
import { paintCells, paintWear } from "./wear.js";

const looks = new Map();
/** El perfil de un artista, siempre el mismo objeto; null si no existe. */
export function performerLook(id) {
  const P = performerArt(id);
  if (!P) return null;
  if (!looks.has(id)) looks.set(id, { ...normalizeAvatar(P.profile), performer: id, wear: P.wear });
  return looks.get(id);
}

/** Lo suyo encima del dibujo de Tsuru: las piezas que lleva y sus propias celdas. `T`: los verbos de `compose.ts`. */
export function paintExtras(ctx, T) {
  const P = performerArt(ctx.p.performer);
  if (P) paintCells(ctx, T, P.cells[ctx.view]);
  for (const id of ctx.p.wear || []) paintWear(ctx, T, id);
}
