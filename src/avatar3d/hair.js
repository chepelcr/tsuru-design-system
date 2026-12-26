// hair.js — EL PELO QUE CUELGA. El pelo se talla del pixel art junto con la cabeza (`voxel.js`), en cuadritos; aquí lo que baja de las
// orejas toma los huesos con que `gait.js → swayHair` lo mece. Cada esquina de un cuadrito reparte su peso, así que el pelo se dobla sin abrirse.
// Marco: X adelante, Y arriba, Z a la derecha de la persona, en celdas. Puro: sin DOM ni three.js.
import { clamp, mix, smooth } from "./body.js";

/** ¿Cae en dos trenzas? Entonces, bajo `y`, no hay pelo al centro, y cada una va entera en la cadena de su lado. */
const twoBraids = (P, y) => { let any = false; for (let i = 0; i < P.length; i += 3) if (P[i + 1] < y) { any = true; if (Math.abs(P[i + 2]) < 1.2) return false; } return any; };

/** Pone los huesos del pelo en `joints` y el peso de cada vértice en `mesh`. Devuelve si cae suelto por la espalda. */
export function hangHair(mesh, { skull, chin, joints: J, B, K, fat = 0, pack = null }) {
  const chains = [["hairB", "hairTipB"], ["hairR", "hairTipR"], ["hairL", "hairTipL"]];
  for (const b of chains.flat()) J[B[b]] = [...J[B.head]];
  if (!mesh || !skull) return false;
  const { c, h } = skull, P = mesh.positions, n = P.length / 3, pivot = c[1] + h[1] * (1 - 2 * K.pivotAt), split = twoBraids(P, chin - 2), side = (v) => { if (split) return P[v * 3 + 2] > 0 ? 1 : 2; const g = Math.abs(Math.atan2(P[v * 3 + 2], P[v * 3] - c[0])) * 180 / Math.PI; return g > K.backFrom ? 0 : P[v * 3 + 2] > 0 ? 1 : 2; };
  const low = [pivot - 1, pivot - 1, pivot - 1];
  for (let v = 0; v < n; v++) { const i = side(v); low[i] = Math.min(low[i], P[v * 3 + 1]); }
  // sobre un cuerpo ancho, lo que cae se va abriendo desde la barbilla: descansa en los hombros y en la espalda
  if (fat) for (let i = 0; i < P.length; i += 3) { const k = fat * smooth((chin + 1 - P[i + 1]) / 4); P[i] -= K.fatBack * k; P[i + 2] *= 1 + K.fatOut * k; }
  // con mochila, el pelo de atrás baja pegado a la espalda y la mochila va encima de él
  if (pack) for (let i = 0; i < P.length; i += 3) { const k = smooth((chin + 1.5 - P[i + 1]) / Math.max(1, chin + 1 - pack.top)); if (P[i] < pack.back) P[i] += (pack.back - 0.02 - (pack.back - P[i]) * K.packThin - P[i]) * k; }
  const seat = [[c[0] - h[0], c[2]], [c[0] - 1, c[2] + h[2]], [c[0] - 1, c[2] - h[2]]];
  chains.forEach(([a, b], i) => { J[B[a]] = [seat[i][0], pivot, seat[i][1]]; J[B[b]] = [seat[i][0], mix(pivot, low[i], 0.5), seat[i][1]]; });
  const loose = Math.min(...low) < chin - K.looseCells; if (!loose) return false;
  mesh.skin2 = Uint8Array.from(mesh.skin); mesh.blend = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    const y = P[v * 3 + 1]; if (y >= pivot) continue;
    if (pack && P[v * 3] < c[0]) { mesh.skin2[v] = B.chest; mesh.blend[v] = Math.round(smooth((chin + 1.5 - y) / Math.max(1, chin + 1 - pack.top)) * 255); continue; }
    const i = side(v), [a, b] = chains[i], y2 = J[B[b]][1], k2 = smooth((y2 + 1.5 - y) / 3);
    if (k2 > 0) { mesh.skin[v] = B[a]; mesh.skin2[v] = B[b]; mesh.blend[v] = Math.round(k2 * 255); }
    else { mesh.skin2[v] = B[a]; mesh.blend[v] = Math.round(clamp(smooth((pivot - y) / Math.max(1, pivot - y2 - 1.5)), 0, 1) * 255); }
  }
  return true;
}
