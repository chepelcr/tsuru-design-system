// lod.js — LA PERSONA, DE LEJOS: el mismo cuerpo tallado con menos caras (`tuning.json → lod`).
//
// Un avatar son unos siete mil triángulos, y a cuarenta metros mide treinta puntos de pantalla. Cada nivel junta en
// uno los vértices de un mismo hueso que caen en el mismo cubo de `cells` celdas y bota las caras que quedan sin área; el color
// y la normal son su promedio, y el punto queda en la retícula: así una cara grande y las chicas que la tocan no se abren. Cada vértice conserva sus dos huesos (el reparto, promediado), así que camina igual que el de cerca.
import TUNING from "./tuning.json";
import { BONES } from "./voxel.js";

// LA CABEZA NO SE JUNTA ASÍ: el promedio mezclaba los ojos con la piel y de lejos la cara se derretía. Se vuelve a armar en cubos parejos
// de `lod.head` celdas —sólo las caras que dan afuera, juntas las vecinas del mismo color—, cada una con el color que más manda en ella:
// los ojos siguen siendo dos cuadritos, y cuesta la quinta parte.
const HEAD = BONES.indexOf("head");
function blockyHead({ positions: P, colors: C, skin, indices, joints }, cell) {
  // la retícula calza con la del dibujo, que arranca en el cuello: corrida, cada ojo quedaba partido entre dos cubos
  const off = joints ? joints[HEAD].map((x) => x - Math.floor(x)) : [0, 0, 0];
  const box = [[1e9, -1e9], [1e9, -1e9], [1e9, -1e9]], tris = [];
  for (let i = 0; i < indices.length; i += 3) if (skin[indices[i]] === HEAD) { tris.push(i); for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) { const x = P[indices[i + j] * 3 + k] - off[k]; box[k][0] = Math.min(box[k][0], x); box[k][1] = Math.max(box[k][1], x); } }
  if (!tris.length) return null;
  // con un cubo vacío alrededor, para saber qué da afuera
  const from = box.map(([a]) => Math.floor(a / cell) - 1), D = box.map(([, b], k) => Math.floor(b / cell) - from[k] + 3), at = (x, y, z) => x + D[0] * (y + D[1] * z), step = [1, D[0], D[0] * D[1]];
  const full = new Uint8Array(D[0] * D[1] * D[2]), votes = new Map(), a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0], p = [0, 0, 0];
  for (const i of tris) {
    const o = indices[i] * 3, q = indices[i + 1] * 3, r = indices[i + 2] * 3;
    for (let k = 0; k < 3; k++) { a[k] = P[o + k] - off[k]; b[k] = P[q + k] - P[o + k]; c[k] = P[r + k] - P[o + k]; }
    const n = [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]], area = Math.hypot(...n); if (area < 1e-9) continue;
    const m = Math.min(24, Math.ceil(Math.max(Math.hypot(...b), Math.hypot(...c), Math.hypot(b[0] - c[0], b[1] - c[1], b[2] - c[2])) / cell * 3)), ax = [0, 1, 2].reduce((t, k) => (Math.abs(n[k]) > Math.abs(n[t]) ? k : t), 0), side = ax * 2 + (n[ax] > 0 ? 1 : 0);
    const ink = (Math.round(C[o] * 31) << 10) | (Math.round(C[o + 1] * 31) << 5) | Math.round(C[o + 2] * 31), w = area / (m * m);
    for (let u = 0; u < m; u++) for (let v = 0; v < m; v++) {
      let s = (u + 0.5) / m, t = (v + 0.5) / m; if (s + t > 1) { s = 1 - s; t = 1 - t; }
      for (let k = 0; k < 3; k++) p[k] = Math.floor((a[k] + b[k] * s + c[k] * t - n[k] / area * 0.4 * cell) / cell) - from[k];
      const id = at(p[0], p[1], p[2]), key = id * 8 + side; full[id] = 1; let V = votes.get(key); if (!V) votes.set(key, V = new Map());
      const e = V.get(ink); if (e) e[0] += w; else V.set(ink, [w, C[o], C[o + 1], C[o + 2]]);
    }
  }
  const out = new Uint8Array(full.length), todo = [0]; out[0] = 1;
  while (todo.length) { const id = todo.pop(), x = id % D[0], y = (id / D[0] | 0) % D[1], z = id / step[2] | 0; for (let k = 0; k < 3; k++) for (const s of [-1, 1]) { const q = [x, y, z][k] + s; if (q < 0 || q >= D[k]) continue; const to = id + s * step[k]; if (!full[to] && !out[to]) { out[to] = 1; todo.push(to); } } }
  const best = (V) => { let w = null; for (const [ink, e] of V) if (!w || e[0] > w[1][0]) w = [ink, e]; return w; };
  // la luz, a medias entre la cara y lo redondo de la cabeza: al cambiar de nivel no brinca el tono
  const mid = box.map(([a, b], k) => (a + b) / 2 + off[k]), pos = [], nor = [], col = [], idx = [], seen = new Map();
  for (let k = 0; k < 3; k++) for (const s of [0, 1]) {
    const [i, j] = [[1, 2], [2, 0], [0, 1]][k], side = k * 2 + s, dir = s ? 1 : -1;
    for (let d = 1; d < D[k] - 1; d++) {
      const mask = new Array(D[i] * D[j]).fill(null), q = [0, 0, 0]; q[k] = d;
      for (q[j] = 1; q[j] < D[j] - 1; q[j]++) for (q[i] = 1; q[i] < D[i] - 1; q[i]++) {
        const id = at(...q); if (!full[id] || !out[id + dir * step[k]]) continue;
        // una cara que el cuerpo no tenía (el canto de un escalón) toma el color del cubo
        let V = votes.get(id * 8 + side); if (!V) { V = seen.get(id); if (!V) { V = new Map(); for (let t = 0; t < 6; t++) for (const [ink, e] of votes.get(id * 8 + t) || []) { const f = V.get(ink); if (f) f[0] += e[0]; else V.set(ink, [...e]); } seen.set(id, V); } }
        mask[q[i] + q[j] * D[i]] = best(V);
      }
      for (let y = 0; y < D[j]; y++) for (let x = 0; x < D[i]; x++) {
        const M = mask[x + y * D[i]]; if (!M) continue; const same = (x, y) => mask[x + y * D[i]]?.[0] === M[0];
        let w = 1, h = 1; while (x + w < D[i] && same(x + w, y)) w++;
        grow: while (y + h < D[j]) { for (let t = 0; t < w; t++) if (!same(x + t, y + h)) break grow; h++; }
        for (let t = 0; t < h; t++) mask.fill(null, x + (y + t) * D[i], x + w + (y + t) * D[i]);
        const v = pos.length / 3; for (const [e, f] of [[0, 0], [w, 0], [w, h], [0, h]]) { const o = [0, 0, 0], n = [0, 0, 0]; o[k] = (d + s + from[k]) * cell + off[k]; o[i] = (x + e + from[i]) * cell + off[i]; o[j] = (y + f + from[j]) * cell + off[j]; for (let t = 0; t < 3; t++) n[t] = o[t] - mid[t]; const l = Math.hypot(...n) || 1; for (let t = 0; t < 3; t++) n[t] = n[t] / l + (t === k ? dir : 0); const g = Math.hypot(...n) || 1; pos.push(...o); nor.push(n[0] / g, n[1] / g, n[2] / g); col.push(M[1][1], M[1][2], M[1][3]); }
        idx.push(...(s ? [v, v + 1, v + 2, v, v + 2, v + 3] : [v, v + 2, v + 1, v, v + 3, v + 2]));
      }
    }
  }
  return { pos, nor, col, idx };
}

/** `carved` con los vértices juntados en cubos de `cell` celdas (y la cabeza en cubos de `head`): { positions, normals, colors, skin, indices }. */
export function fewerFaces(carved, cell, head = 0) {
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
    if (head && skin[indices[i]] === HEAD) continue;
    const a = of[indices[i]], b = of[indices[i + 1]], c = of[indices[i + 2]]; if (a === b || b === c || a === c) continue;
    const lo = Math.min(a, b, c), hi = Math.max(a, b, c), key = (lo * n + (a + b + c - lo - hi)) * n + hi; if (seen.has(key)) continue;
    seen.add(key); index.push(a, b, c);
  }
  const H = head ? blockyHead(carved, head) : null; if (!H) { out.indices = Uint32Array.from(index); return out; }
  // el resto del cuerpo, y la cabeza nueva detrás
  const keep = index.length, m = H.pos.length / 3, all = (A, B, Kind) => { const r = new Kind(A.length + B.length); r.set(A); r.set(B, A.length); return r; }, bone = new Array(m).fill(HEAD), rest = index.slice(0, keep);
  return { positions: all(out.positions, H.pos, Float32Array), normals: all(out.normals, H.nor, Float32Array), colors: all(out.colors, H.col, Float32Array), skin: all(out.skin, bone, Uint8Array), skin2: all(out.skin2, bone, Uint8Array), blend: all(out.blend, new Array(m).fill(0), Uint8Array), indices: all(rest, H.idx.map((v) => v + n), Uint32Array) };
}
/** Los niveles de lejos de un cuerpo tallado, uno por `lod.cells`. El hilo que talla ya los trae hechos. */
export const farBodies = (carved) => (carved.far ??= TUNING.lod.cells.map((cell, i) => fewerFaces(carved, cell, carved.veiled ? 1 : TUNING.lod.head[i])));
