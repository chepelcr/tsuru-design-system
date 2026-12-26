// lod.js — LA PERSONA, DE LEJOS: el mismo cuerpo tallado con menos caras (`tuning.json → lod`).
//
// Un avatar son unos siete mil triángulos, y a cuarenta metros mide treinta puntos de pantalla. Cada nivel junta en
// uno los vértices de un mismo hueso que caen en el mismo cubo de `cells` celdas y bota las caras que quedan sin área; el color
// y la normal son su promedio, y el punto queda en la retícula: así una cara grande y las chicas que la tocan no se abren. Cada vértice conserva sus dos huesos (el reparto, promediado), así que camina igual que el de cerca.
import TUNING from "./tuning.json";

/** `carved` con los vértices juntados en cubos de `cell` celdas: { positions, normals, colors, skin, indices }. */
export function fewerFaces(carved, cell) {
  const { positions: P, normals: N, colors: C, skin, indices } = carved, at = new Map(), of = new Uint32Array(skin.length), sum = [];
  for (let v = 0; v < skin.length; v++) {
    const o = v * 3, key = (Math.floor(P[o] / cell + 0.45) + 128) + 256 * (Math.floor(P[o + 1] / cell + 0.45) + 128) + 65536 * (Math.floor(P[o + 2] / cell + 0.45) + 128) + 16777216 * skin[v];
    let id = at.get(key); if (id === undefined) { at.set(key, id = at.size); sum.push([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, skin[v], carved.skin2?.[v] ?? skin[v], 0]); }
    of[v] = id; const s = sum[id]; for (let k = 0; k < 3; k++) { s[k] += P[o + k]; s[3 + k] += N[o + k]; s[6 + k] += C[o + k]; } s[9]++; if (carved.blend?.[v] && (s[11] === carved.skin2[v] || !s[12])) { s[11] = carved.skin2[v]; s[12] += carved.blend[v]; }
  }
  const n = sum.length, out = { positions: new Float32Array(n * 3), normals: new Float32Array(n * 3), colors: new Float32Array(n * 3), skin: new Uint8Array(n), skin2: new Uint8Array(n), blend: new Uint8Array(n), indices: null }, seen = new Set(), index = [];
  sum.forEach((s, id) => {
    const l = Math.hypot(s[3], s[4], s[5]); out.skin[id] = s[10]; out.skin2[id] = s[11]; out.blend[id] = s[12] / s[9];
    // lo que mira para los dos lados —una hoja delgada— se alumbra desde arriba
    for (let k = 0; k < 3; k++) { out.positions[id * 3 + k] = Math.floor(s[k] / s[9] / cell + 0.5) * cell; out.colors[id * 3 + k] = s[6 + k] / s[9]; out.normals[id * 3 + k] = l > 1e-3 ? s[3 + k] / l : k === 1 ? 1 : 0; }
  });
  for (let i = 0; i < indices.length; i += 3) {
    const a = of[indices[i]], b = of[indices[i + 1]], c = of[indices[i + 2]]; if (a === b || b === c || a === c) continue;
    const lo = Math.min(a, b, c), hi = Math.max(a, b, c), key = (lo * n + (a + b + c - lo - hi)) * n + hi; if (seen.has(key)) continue;
    seen.add(key); index.push(a, b, c);
  }
  out.indices = Uint32Array.from(index); return out;
}
/** Los niveles de lejos de un cuerpo tallado, uno por `lod.cells`. El hilo que talla ya los trae hechos. */
export const farBodies = (carved) => (carved.far ??= TUNING.lod.cells.map((cell) => fewerFaces(carved, cell)));
