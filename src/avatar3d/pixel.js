// pixel.js — EL CUERPO, EN CUADRITOS: la malla modelada (`body.js`, `gear.js`, `hats.js`) dice DÓNDE está cada cosa —talones,
// contextura, manos que agarran, la gorra asentada en el pelo— y aquí se vuelve a armar con cubitos parejos, como el pixel art.
//
// Cada esquina de un cubito toma los huesos del punto de la malla que le queda más cerca. Dos cubitos vecinos comparten sus esquinas,
// así que un codo o una rodilla se dobla entero, sin abrirse, aunque se vea hecho de cuadritos.
// Marco: X adelante, Y arriba, Z a la derecha de la persona, en celdas. Puro: sin DOM ni three.js.

const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const key = (i, j, k) => (i + 256) + 512 * (j + 256) + 262144 * (k + 256);

/** Puntos repartidos por la superficie, a lo sumo a `step`: dónde, hacia dónde mira, de qué color y con qué huesos (`v`, el vértice de donde salen). */
function sample(m, step) {
  const { positions: P, indices: I } = m, p = [], n = [], v = [], tri = [];
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], wx = P[c] - P[a], wy = P[c + 1] - P[a + 1], wz = P[c + 2] - P[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.hypot(nx, ny, nz); if (l < 1e-9) continue;
    const N = Math.max(1, Math.ceil(Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, wx * wx + wy * wy + wz * wz, (ux - wx) ** 2 + (uy - wy) ** 2 + (uz - wz) ** 2)) / step));
    // el centro de cada pedacito: nunca justo en la orilla, que es de dos colores
    for (let i = 0; i < N; i++) for (let j = 0; j < N - i; j++) for (let e = 0; e < (i + j < N - 1 ? 2 : 1); e++) {
      const d = (e + 1) / 3, s = (i + d) / N, r = (j + d) / N, q = 1 - s - r;
      p.push(P[a] + ux * s + wx * r, P[a + 1] + uy * s + wy * r, P[a + 2] + uz * s + wz * r); n.push(nx / l, ny / l, nz / l); tri.push(I[t]); v.push(q >= s && q >= r ? I[t] : s >= r ? I[t + 1] : I[t + 2]);
    }
  }
  return { p: Float32Array.from(p), n: Float32Array.from(n), v, tri, count: v.length };
}
/** El punto más cerca de (x, y, z), en casillas de una celda; con `dir`, de los que miran para ese lado. Devuelve su número. */
function finder({ p, n, count }) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) { const f = Math.floor(p[i * 3 + k]); if (f < lo[k]) lo[k] = f; if (f > hi[k]) hi[k] = f; }
  const D = hi.map((v, k) => v - lo[k] + 1), bin = (i) => ((Math.floor(p[i * 3]) - lo[0]) * D[1] + Math.floor(p[i * 3 + 1]) - lo[1]) * D[2] + Math.floor(p[i * 3 + 2]) - lo[2];
  const start = new Uint32Array(D[0] * D[1] * D[2] + 1), list = new Uint32Array(count);
  for (let i = 0; i < count; i++) start[bin(i) + 1]++; for (let i = 1; i < start.length; i++) start[i] += start[i - 1];
  const at = start.slice(); for (let i = 0; i < count; i++) list[at[bin(i)]++] = i;
  return (x, y, z, dir = null) => {
    const X = Math.floor(x) - lo[0], Y = Math.floor(y) - lo[1], Z = Math.floor(z) - lo[2]; let best = 0, far = Infinity;
    for (let R = 0; R < 24; R++) {
      if (R > 0 && far <= (R - 1) ** 2) break;
      for (let i = Math.max(0, X - R); i <= Math.min(D[0] - 1, X + R); i++) for (let j = Math.max(0, Y - R); j <= Math.min(D[1] - 1, Y + R); j++) {
        const rim = Math.abs(i - X) === R || Math.abs(j - Y) === R;
        for (let k = Z - R; k <= Z + R; k += rim || !R ? 1 : 2 * R) {
          if (k < 0 || k >= D[2]) continue; const b = (i * D[1] + j) * D[2] + k;
          for (let q = start[b]; q < start[b + 1]; q++) {
            const s = list[q], o = s * 3, dx = p[o] - x, dy = p[o + 1] - y, dz = p[o + 2] - z; let d = dx * dx + dy * dy + dz * dz;
            if (dir) { const g = Math.sqrt(d) + (1 - n[o] * dir[0] - n[o + 1] * dir[1] - n[o + 2] * dir[2]) * 0.9; d = g * g; }
            if (d < far) { far = d; best = s; }
          }
        }
      }
    }
    return best;
  };
}
/** Las celdas de lado `size` con su centro adentro de la malla: se cuenta cuánto se entró y se salió por cada eje, y mandan dos de tres. */
function solid(m, size, votes) {
  const { positions: P, indices: I } = m, e = 0.0137;
  for (let ax = 0; ax < 3; ax++) {
    const u = (ax + 1) % 3, v = (ax + 2) % 3, cols = new Map();
    for (let t = 0; t < I.length; t += 3) {
      const q = [I[t], I[t + 1], I[t + 2]].map((i) => [P[i * 3 + u] / size - 0.5 + e, P[i * 3 + v] / size - 0.5 + e * 1.7, P[i * 3 + ax] / size]);
      const A = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1]); if (Math.abs(A) < 1e-9) continue;
      const lo = [0, 1].map((k) => Math.ceil(Math.min(q[0][k], q[1][k], q[2][k]))), hi = [0, 1].map((k) => Math.floor(Math.max(q[0][k], q[1][k], q[2][k])));
      for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) {
        const s = ((i - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (j - q[0][1])) / A, r = ((q[1][0] - q[0][0]) * (j - q[0][1]) - (i - q[0][0]) * (q[1][1] - q[0][1])) / A;
        if (s < 0 || r < 0 || s + r > 1) continue;
        const k = i * 1024 + j; let c = cols.get(k); if (!c) cols.set(k, c = { i, j, x: [] }); c.x.push([q[0][2] + s * (q[1][2] - q[0][2]) + r * (q[2][2] - q[0][2]), A > 0 ? -1 : 1]);
      }
    }
    for (const { i, j, x } of cols.values()) {
      x.sort((a, b) => a[0] - b[0]); let deep = 0;
      for (let n = 0; n < x.length - 1; n++) {
        deep += x[n][1]; if (deep <= 0) continue;
        for (let k = Math.ceil(x[n][0] - 0.5); k + 0.5 < x[n + 1][0]; k++) { const g = [0, 0, 0]; g[ax] = k; g[u] = i; g[v] = j; const id = key(...g); votes.set(id, { g, v: (votes.get(id)?.v || 0) + 1 }); }
      }
    }
  }
}

/**
 * La malla `m` en cubitos. `sizeOf(hueso)`: 1 o 2 cubitos por celda del dibujo, según de qué parte es. `shell`: además de lo macizo, lo
 * que la superficie toca (lo delgado: una cadena, una correa, un ala). `free(p)`: verdadero donde un cubito sobra. `paint(p, dir, color, hueso)`:
 * retoca el color. `bone(y, z, hueso)`: a qué huesos va un punto, o nada para dejarle el suyo. `grow(hueso, orden)`: cuánto se abre una pieza para no quedar en el mismo plano que la de adentro.
 */
export function pixelate(m, opts = {}) {
  if (!m?.indices?.length) return m;
  // cada pieza por su cuenta (un brazo, una pierna, el torso): dos que se rozan no se pegan, y al moverse cada una lleva sus cubitos
  const list = pieces(m).map((q, i) => blocks(q, opts, i)), total = (k) => list.reduce((n, q) => n + q[k].length, 0), out = { ...m };
  for (const [k, T] of [["positions", Float32Array], ["normals", Float32Array], ["colors", Float32Array], ["skin", Uint8Array], ["skin2", Uint8Array], ["blend", Uint8Array], ["indices", Uint32Array]]) {
    const A = out[k] = new T(total(k)); let at = 0, nv = 0;
    for (const q of list) { if (k === "indices") { for (let i = 0; i < q.indices.length; i++) A[at + i] = q.indices[i] + nv; nv += q.skin.length; } else A.set(q[k], at); at += q[k].length; }
  }
  return out;
}
/** Las piezas sueltas de una malla: las caras que se tocan por algún punto van juntas. */
function pieces(m) {
  const n = m.positions.length / 3, up = Int32Array.from({ length: n }, (_, i) => i), find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, seen = new Map();
  for (let i = 0; i < n; i++) { const k = `${m.positions[i * 3].toFixed(3)}|${m.positions[i * 3 + 1].toFixed(3)}|${m.positions[i * 3 + 2].toFixed(3)}`, j = seen.get(k); if (j === undefined) seen.set(k, i); else up[find(i)] = find(j); }
  for (let t = 0; t < m.indices.length; t += 3) for (const k of [1, 2]) up[find(m.indices[t + k])] = find(m.indices[t]);
  const of = new Map(); for (let t = 0; t < m.indices.length; t += 3) { const r = find(m.indices[t]); let q = of.get(r); if (!q) of.set(r, q = []); q.push(m.indices[t], m.indices[t + 1], m.indices[t + 2]); }
  return [...of.values()].map((indices) => ({ ...m, indices }));
}
function blocks(m, { sizeOf = () => 1, shell = false, free = null, paint = null, grow = null, bone = null } = {}, order = 0) {
  // toda la pieza va del tamaño del hueso que más la mueve
  const main = (() => { const n = new Map(); for (const i of m.indices) n.set(m.skin[i], (n.get(m.skin[i]) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0][0]; })(), big = sizeOf(main) === 1;
  const pts = sample(m, big ? 0.5 : 0.3), near = finder(pts), cells = new Map(); // de medio cubito cada una
  const put = (g) => { if (big) { for (let i = 0; i < 8; i++) { const h = [g[0] * 2 + (i & 1), g[1] * 2 + (i >> 1 & 1), g[2] * 2 + (i >> 2)]; cells.set(key(...h), h); } } else cells.set(key(...g), g); };
  const size = big ? 1 : 0.5, votes = new Map(); solid(m, size, votes);
  for (const { g, v } of votes.values()) if (v >= 2 && !free?.(g.map((q) => (q + 0.5) * size))) put(g);
  if (shell) for (let i = 0; i < pts.count; i++) {
    const g = [0, 1, 2].map((k) => Math.floor((pts.p[i * 3 + k] - pts.n[i * 3 + k] * 0.24 * size) / size));
    if (!cells.has(key(...(big ? g.map((q) => q * 2) : g))) && !free?.(g.map((q) => (q + 0.5) * size))) put(g);
  }
  // las caras a la vista: una por cubito, cada una de un solo color
  const P = [], N = [], C = [], S = [], S2 = [], W = [], I = [], bones = new Map(), done = new Set(), rigid = new Map();
  const boneAt = (c) => { const id = key(...c); let s = bones.get(id); if (!s) { const v = pts.v[near(c[0] / 2, c[1] / 2, c[2] / 2)]; bones.set(id, s = bone?.(c[1] / 2, c[2] / 2, m.skin[v]) || { b1: m.skin[v], b2: m.skin2 ? m.skin2[v] : m.skin[v], w: m.blend ? m.blend[v] : 0 }); } return s; };
  for (const g of cells.values()) for (let d = 0; d < 6; d++) {
    const D = DIRS[d]; const next = [g[0] + D[0], g[1] + D[1], g[2] + D[2]]; if (cells.has(key(...next)) || free?.(next.map((q) => (q + 0.5) / 2))) continue; // lo que da a un hueco tapado no se dibuja
    const ax = d >> 1, u = (ax + 1) % 3, v = (ax + 2) % 3; let at = g, len = 1;
    if (big) { // la cara entera de un cubito grande, si toda se ve
      const o = g.map((q) => q & ~1), whole = [0, 1, 2, 3].every((q) => { const f = [...g]; f[u] = o[u] + (q & 1); f[v] = o[v] + (q >> 1); return !cells.has(key(f[0] + D[0], f[1] + D[1], f[2] + D[2])); });
      if (whole) { at = [...g]; at[u] = o[u]; at[v] = o[v]; len = 2; const id = key(...at) * 6 + d; if (done.has(id)) continue; done.add(id); }
    }
    const mid = at.map((q) => q / 2); mid[ax] = (at[ax] + (d & 1 ? 0 : 1)) / 2; mid[u] = (big ? (g[u] & ~1) + 1 : at[u] + 0.5) / 2; mid[v] = (big ? (g[v] & ~1) + 1 : at[v] + 0.5) / 2;
    const s = pts.tri[near(mid[0], mid[1], mid[2], D)] * 3; let col = [m.colors[s], m.colors[s + 1], m.colors[s + 2]]; if (paint) col = paint(mid, D, col, main) || col;
    const cor = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => { const c = [...at]; c[ax] += d & 1 ? 0 : 1; c[u] += a * len; c[v] += b * len; return [c, boneAt(c)]; }), b0 = cor[0][1].b1;
    if (cor.every(([, q]) => q.b1 === b0 && (!q.w || q.b2 === b0))) { const id = `${d}|${at[ax]}|${len}|${b0}|${col[0].toFixed(3)},${col[1].toFixed(3)},${col[2].toFixed(3)}`; let R = rigid.get(id); if (!R) rigid.set(id, R = { d, a: cor[0][0][ax], len, b: b0, col, at: new Set() }); R.at.add(at[u] * 4096 + at[v]); continue; }
    const base = S.length;
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const c = [...at]; c[ax] += d & 1 ? 0 : 1; c[u] += a * len; c[v] += b * len; const q = boneAt(c);
      P.push(c[0] / 2, c[1] / 2, c[2] / 2); N.push(...D); C.push(...col); S.push(q.b1); S2.push(q.b2); W.push(q.w);
    }
    if (d & 1) I.push(base, base + 2, base + 1, base, base + 3, base + 2); else I.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  // lo que va entero en un hueso no se dobla: sus cuadritos del mismo color se juntan en una sola cara
  for (const { d, a, len, b, col, at } of rigid.values()) {
    const ax = d >> 1, u = (ax + 1) % 3, v = (ax + 2) % 3;
    for (const k of [...at].sort((p, q) => p - q)) {
      if (!at.has(k)) continue; let w = 1, h = 1; while (at.has(k + h * len)) h++;
      grow: for (;;) { for (let j = 0; j < h; j++) if (!at.has(k + w * len * 4096 + j * len)) break grow; w++; }
      for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) at.delete(k + i * len * 4096 + j * len);
      const v0 = ((k % 4096) + 4096 + 2048) % 4096 - 2048, u0 = (k - v0) / 4096, base = S.length;
      for (const [i, j] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const c = [0, 0, 0]; c[ax] = a / 2; c[u] = (u0 + i * w * len) / 2; c[v] = (v0 + j * h * len) / 2; P.push(...c); N.push(...DIRS[d]); C.push(...col); S.push(b); S2.push(b); W.push(0); }
      if (d & 1) I.push(base, base + 2, base + 1, base, base + 3, base + 2); else I.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  // la que va por fuera (la falda sobre la cadera, el zapato sobre el pantalón) se abre un pelo: dos caras en el mismo plano titilan
  const k = 1 + (grow?.(main, order) || 0);
  if (k !== 1) { const mid = [0, 2].map((a) => { let lo = 1e9, hi = -1e9; for (let i = a; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); } return (lo + hi) / 2; }); for (let i = 0; i < P.length; i += 3) { P[i] = mid[0] + (P[i] - mid[0]) * k; P[i + 2] = mid[1] + (P[i + 2] - mid[1]) * k; } }
  return { ...m, positions: new Float32Array(P), normals: new Float32Array(N), colors: new Float32Array(C), skin: new Uint8Array(S), skin2: new Uint8Array(S2), blend: new Uint8Array(W), indices: new Uint32Array(I) };
}
