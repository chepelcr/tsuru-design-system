// body.js — EL CUERPO, DE UNA PIEZA: torso, cadera, brazos, manos, piernas y zapatos con forma, y la piel que se dobla.
//
// La cabeza se talla en vóxeles (`heads.js`), pero un cuerpo de cajas se partía en cada articulación. Aquí cada parte es un tubo
// que sigue, fila por fila, la silueta que Tsuru dibujó de frente y de costado, redondeado y con su anatomía (`tuning.json →
// voxel.body`): el hombro es una bola metida en el torso, el codo y la rodilla son un solo tubo cuya piel reparte cada punto entre
// dos huesos (`skin`, `skin2` y `blend`), y la mano tiene palma, pulgar y cuatro dedos de dos falanges. El COLOR de cada cuadrito
// sigue siendo el de su celda, así que el dibujo de la ropa no cambia.
//
// LA CONTEXTURA (`weight`, de -2 a 2) es forma y no sólo ancho: panza, cintura, glúteos, brazos, muslos, cuello y cachetes.
// Marco: X adelante, Y arriba, Z a la derecha de la persona, en celdas. Puro: sin DOM ni three.js.
import TUNING from "./tuning.json";
import { rgb } from "./mesh.js";
import { tone } from "../pixel/raster";

const K = TUNING.voxel.body, HAND_TURN = K.hand.turnDeg * Math.PI / 180;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k); };
/** Una loma suave de alto 1 en `c`, que se apaga a `w` de ahí. */
export const bump = (t, c, w) => { const d = Math.abs(t - c) / w; return d >= 1 ? 0 : (1 - d * d) ** 2; };
/** Una curva por puntos [[t, valor], …], suave entre uno y otro. */
export const curve = (pts, t) => { if (t <= pts[0][0]) return pts[0][1]; for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) return mix(pts[i - 1][1], pts[i][1], smooth((t - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]))); return pts.at(-1)[1]; };

export const buildOf = (profile) => { const w = clamp(profile?.weight || 0, -2, 2) / 2; return { fat: Math.max(0, w), thin: Math.max(0, -w) }; };

/** Dónde está cada cosa del torso, y lo que la panza lo empuja: también lo usa lo que cuelga encima (el bolso, la bufanda). */
export function belly(t, { fat, thin }) { return fat * K.belly.cells * bump(t, K.belly.at, K.belly.spread) - thin * K.belly.thin * bump(t, 0.7, 0.4); }

/** Una malla que se va armando por puntos soldados: la normal es la del punto, y cada color lleva su propio vértice. */
export function sculptor() {
  const pts = [], quads = [];
  return {
    point(p, b1, b2 = b1, w2 = 0) { if (w2 > 0.5) { [b1, b2] = [b2, b1]; w2 = 1 - w2; } return pts.push({ p, b1, b2, w: Math.round(w2 * 255), n: [0, 0, 0] }) - 1; },
    face(ids, ink) { quads.push([ids, ink]); }, pts,
    mesh() {
      const tris = [];
      for (const [q, ink] of quads) for (const t of q.length === 4 ? [[q[0], q[1], q[2]], [q[0], q[2], q[3]]] : [q]) {
        if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
        const [a, b, c] = t.map((i) => pts[i].p), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; if (Math.hypot(...n) < 1e-9) continue;
        for (const i of t) for (let k = 0; k < 3; k++) pts[i].n[k] += n[k];
        tris.push([t, ink]);
      }
      const at = new Map(), P = [], N = [], C = [], S = [], S2 = [], B = [], I = [];
      for (const [t, ink] of tris) for (const i of t) {
        const key = `${i}|${ink[0].toFixed(3)}|${ink[1].toFixed(3)}|${ink[2].toFixed(3)}`; let id = at.get(key);
        if (id === undefined) { const q = pts[i], l0 = Math.hypot(...q.n) || 1; if (q.toK) { for (let k = 0; k < 3; k++) q.n[k] = q.n[k] / l0 * (1 - q.toK) + q.to[k] * q.toK; q.toK = 0; } const l = Math.hypot(...q.n) || 1; at.set(key, id = S.length); P.push(...q.p); N.push(q.n[0] / l, q.n[1] / l, q.n[2] / l); C.push(...ink); S.push(q.b1); S2.push(q.b2); B.push(q.w); }
        I.push(id);
      }
      return { positions: new Float32Array(P), normals: new Float32Array(N), colors: new Float32Array(C), skin: new Uint8Array(S), skin2: new Uint8Array(S2), blend: new Uint8Array(B), indices: new Uint32Array(I) };
    },
  };
}

/** El tamaño de la mano de esta persona, de su muñeca a sus nudillos: la de alguien robusto es más grande. */
export const handK = (wrist, knuckles) => (wrist[1] - knuckles[1]) / (K.hand.palm.at(-1)[0] - 0.2);

/** El contorno de una sección: el borde de un cuadrado de `nx` × `ny` cuadritos llevado a una superelipse. Cada paso dice su cara. */
function outline(nx, ny, exp, low = exp) {
  const sq = [], side = [];
  for (let i = 0; i < nx; i++) { sq.push([-1 + 2 * i / nx, 1]); side.push([2, i]); }
  for (let i = 0; i < ny; i++) { sq.push([1, 1 - 2 * i / ny]); side.push([1, ny - 1 - i]); }
  for (let i = 0; i < nx; i++) { sq.push([1 - 2 * i / nx, -1]); side.push([3, nx - 1 - i]); }
  for (let i = 0; i < ny; i++) { sq.push([-1, -1 + 2 * i / ny]); side.push([0, i]); }
  return { side, at: sq.map(([u, v]) => { const n = v < 0 ? low : exp, k = (Math.abs(u) ** n + Math.abs(v) ** n) ** (1 / n); return [u / k, v / k]; }) };
}

/**
 * EL CUERPO de una persona. `rowsOf(id)` da las filas [{ r, x0, x1, y0, y1 }] de una parte (la silueta de sus dos vistas), `ink(id, x, y, r,
 * cara)` el color de una celda y `isSkin(id, r)` si esa fila es piel. Mueve los hombros de `joints` a su sitio y agrega los de los huesos nuevos.
 */
export function sculptBody({ profile, rowsOf, ink, isSkin, joints: J, B, P, W, lift = 0 }) {
  const G = sculptor(), build = buildOf(profile), { fat, thin } = build, skinInk = rgb(profile.skin);
  const torso = rowsOf("torso"), hips = rowsOf("hips"), skirt = rowsOf("skirt"), neck = rowsOf("neck");
  const under = (c) => c.map((v) => v * TUNING.voxel.underK);

  /**
   * Un tubo vertical por las filas de `rows`. `shape(t, h, piel)` → { k: [ancho, fondo], front, back, up } deforma cada anillo; `bones(p, t)` →
   * [hueso, segundo, cuánto]. `cap`/`floor` cierran arriba y abajo con un domo de ese alto. `lip`: la orilla de la ropa sobre la piel.
   */
  function tube(id, rows, { nx, ny, exp, shape, bones, cap = 0, floor = 0, capInk = null, lining = 0 }) {
    if (!rows.length) return;
    const w = Math.max(...rows.map((q) => q.x1 - q.x0 + 1)), d = Math.max(...rows.map((q) => q.y1 - q.y0 + 1)); nx ??= Math.max(3, w); ny ??= Math.max(3, d);
    const O = outline(nx, ny, exp), n = rows.length, M = O.at.length, rings = [], inner = [];
    const mid = rows.map((q) => [(q.x0 + q.x1 + 1) / 2, (q.y0 + q.y1 + 1) / 2, (q.x1 - q.x0 + 1) / 2, (q.y1 - q.y0 + 1) / 2]);
    const soft = mid.map((m, i) => m.map((v, k) => (v * 2 + mid[Math.max(0, i - 1)][k] + mid[Math.min(n - 1, i + 1)][k]) / 4));
    const ring = (j, row, grow = 1, lift = 0) => {
      const a = soft[clamp(j - 1, 0, n - 1)], b = soft[clamp(j, 0, n - 1)], m = a.map((v, k) => (v + b[k]) / 2), t = j / n, skin = isSkin(id, rows[row].r);
      const s = shape(t, m, skin), hx = m[2] * s.k[0] * grow, hy = m[3] * s.k[1] * grow;
      return O.at.map(([u, v]) => { const y = m[1] + v * hy + (v > 0 ? (s.front || 0) * v * (1 - 0.35 * u * u) : -(s.back || 0) * v * -1 * (1 - 0.3 * u * u)) * grow + (s.shift || 0), p = P(m[0] + u * hx + (s.side || 0), y, rows[0].r + j); p[1] += lift + (s.up?.(u, v) || 0); return G.point(p, ...bones(p, t)); });
    };
    const limb = /^(arm|leg)/.test(id);
    const colour = (i, q) => { if (limb && isSkin(id, q.r)) return skinInk; const [dir, k] = O.side[i], w0 = q.x1 - q.x0 + 1, d0 = q.y1 - q.y0 + 1; return dir > 1 ? ink(id, q.x0 + Math.floor((k + 0.5) / nx * w0), dir === 2 ? q.y1 : q.y0, q.r, dir) : ink(id, dir ? q.x1 : q.x0, q.y0 + Math.floor((k + 0.5) / ny * d0), q.r, dir); };
    const band = (A, C, q) => { for (let i = 0; i < M; i++) { const e = (i + 1) % M; G.face([A[i], C[i], C[e], A[e]], colour(i, q)); } };
    const dome = (R, j, row, high, ink1) => {
      let last = R; const N = K.domeRings;
      for (let c = 1; c <= N; c++) { const a = c / N * Math.PI / 2; if (c === N) { const g = [0, 0, 0]; for (const i of last) for (let k = 0; k < 3; k++) g[k] += G.pts[i].p[k] / M; g[1] += high * (1 - Math.sin((N - 1) / N * Math.PI / 2)); const tip = G.point(g, ...bones(g, j / n)); for (let i = 0; i < M; i++) { const e = (i + 1) % M; G.face(high > 0 ? [tip, last[i], last[e]] : [tip, last[e], last[i]], ink1 || colour(i, rows[row])); } }
        else { const next = ring(j, row, Math.cos(a), high * Math.sin(a)); if (high > 0) for (let i = 0; i < M; i++) { const e = (i + 1) % M; G.face([next[i], last[i], last[e], next[e]], ink1 || colour(i, rows[row])); } else for (let i = 0; i < M; i++) { const e = (i + 1) % M; G.face([last[i], next[i], next[e], last[e]], ink1 || colour(i, rows[row])); } last = next; } }
    };
    if (lining) for (let j = 0; j <= n; j++) inner.push(ring(j, Math.min(n - 1, j), 1 - lining));
    let top = ring(0, 0); if (cap) dome(top, 0, 0, cap, capInk);
    for (let j = 0; j < n; j++) {
      const edge = j + 1 < n && isSkin(id, rows[j].r) !== isSkin(id, rows[j + 1].r), low = ring(j + 1, j);
      band(top, low, rows[j]); top = low;
      if (edge) { const next = ring(j + 1, j + 1); band(low, next, rows[isSkin(id, rows[j].r) ? j + 1 : j]); top = next; }
    }
    if (floor) dome(top, n, n - 1, -floor, under(ink(id, Math.round((rows[n - 1].x0 + rows[n - 1].x1) / 2), rows[n - 1].y0, rows[n - 1].r, 2)));
    // el forro, que nadie mira de cerca, con la cuarta parte de las caras
    if (lining) for (let j = 0; j < n; j += 2) for (let i = 0; i < M; i += 2) { const e = (i + 2) % M, d = Math.min(n, j + 2); G.face([inner[j][i], inner[j][e], inner[d][e], inner[d][i]], under(colour(i, rows[j]))); }
    return rings;
  }
  /** Cuánto del hueso de ABAJO lleva un punto a la altura `y`, con la articulación en `at`. */
  const bend = (y, at, band) => smooth((at + band - y) / (2 * band));
  /** Repite la primera o la última fila para meter un tubo dentro del vecino. */
  const reach = (rows, up, down) => [...Array.from({ length: up }, (_, i) => ({ ...rows[0], r: rows[0].r - up + i, of: rows[0].r })), ...rows, ...Array.from({ length: down }, (_, i) => ({ ...rows.at(-1), r: rows.at(-1).r + 1 + i, of: rows.at(-1).r }))];

  // ——— LOS HUESOS NUEVOS (`voxel.js → BONES`): el pecho a media espalda, las clavículas al lado del cuello, y las puntas ———
  const tTop = torso[0] ? P(0, 0, torso[0].r)[1] : J[B.neck][1], tLow = J[B.spine][1], tall = tTop - tLow;
  J[B.chest] = [J[B.spine][0], tLow + tall * K.chestAt, 0];
  for (const [s, k] of [["R", 1], ["L", -1]]) {
    const u = J[B[`upperArm${s}`]]; u[1] -= K.arm.shoulderDrop; u[2] -= k * K.arm.tuckCells;
    J[B[`clavicle${s}`]] = [u[0], u[1] + 0.4, k * 1.6];
    for (const seg of ["lowerArm", "hand"]) J[B[seg + s]][2] -= k * K.arm.tuckCells * 0.6;
  }

  // ——— EL TORSO ———
  const T = K.torso, half = torso.length ? Math.max(...torso.map((q) => (q.x1 - q.x0 + 1) / 2)) : 6;
  tube("torso", torso, {
    exp: T.exp, cap: T.capCells, floor: 0.35,
    shape: (t) => ({ k: [curve(T.width, t) * (1 - thin * 0.05 * bump(t, 0.62, 0.35) + fat * T.fatK * bump(t, 0.68, 0.42)), curve(T.depth, t)], front: belly(t, build) + T.chest * bump(t, 0.27, 0.24), back: -T.lumbar * bump(t, 0.62, 0.3) * (1 - fat) + fat * 0.3 * bump(t, 0.4, 0.4) }),
    bones: (p, t) => {
      const lat = Math.abs(p[2]) / half, sh = smooth((lat - 0.5) / 0.4) * smooth((0.34 - t) / 0.3); if (sh > 0.02) return [B.chest, p[2] > 0 ? B.clavicleR : B.clavicleL, 0.75 * sh];
      if (t > 0.86) return [B.spine, B.hips, 0.45 * smooth((t - 0.86) / 0.14)];
      return [B.chest, B.spine, bend(p[1], J[B.chest][1], tall * 0.2)];
    },
  });
  // ——— EL CUELLO, metido en el torso y en la cabeza ———
  if (neck.length) tube("neck", reach(neck, 1, 1), { exp: 2, nx: 6, ny: 6, shape: (t) => ({ up: () => lift * (1 - t), shift: -K.neck.backFat * fat * (1 - 0.6 * t), k: [K.neck.k * (1 + 0.42 * fat - 0.12 * thin) * (1 + 0.16 * t), K.neck.k * (1 + K.neck.deepFat * fat - 0.1 * thin)] }), bones: (p, t) => (t < 0.45 ? [B.neck, B.head, 0.5] : [B.neck, B.chest, smooth((t - 0.45) / 0.5)]) });
  // ——— LA CADERA: entra en el torso, y abajo se cierra entre las piernas ———
  const H = K.hips;
  if (hips.length) tube("hips", reach(hips, 1, 0), { exp: H.exp, floor: H.crotch, shape: (t) => ({ k: [curve(H.width, t) * (1 + 0.05 * fat) * (t ? 1 : 0.84), H.depth * (t ? 1 : 0.8)], front: belly(1, build) * (t ? 0.8 : 0.4) * (1 - t), back: (H.glute + 0.35 * fat - 0.25 * thin) * bump(t, 0.6, 0.7) }), bones: (p, t) => [B.hips, p[2] > 0 ? B.thighR : B.thighL, 0.4 * smooth((t - 0.45) / 0.55) * smooth(Math.abs(p[2]) / 2.5)] });

  for (const [s, sign] of [["R", 1], ["L", -1]]) {
    const b = (n) => B[n + s], j = (n) => J[b(n)];
    // ——— LA PIERNA: sube hasta dentro de la cadera y baja hasta dentro del zapato ———
    const leg = rowsOf(`leg${s}`), L = K.leg;
    if (leg.length) {
      const hip = j("thigh")[1], knee = j("shin")[1], ankle = j("foot")[1], Y = (r) => P(0, 0, r)[1], rows = reach(leg, 1, 1), long = Y(rows[0].r) - Y(rows.at(-1).r + 1);
      tube(`leg${s}`, rows, { exp: L.exp, nx: 4, ny: 4, cap: 0.5, shape: (t, m, skin) => { const y = Y(rows[0].r) - t * long, q = y > knee ? 1 - (y - knee) / Math.max(0.1, hip - knee) : 1 + (knee - y) / Math.max(0.1, knee - ankle), k = curve(skin ? L.skin : L.cloth, clamp(q, 0, 2)) * (1 + fat * 0.1 * bump(q, 0.1, 1)), min = (v) => Math.max(k, L.minHalf / v); return { k: [min(m[2]), min(m[3])], back: skin || thin ? L.calf * bump(q, 1.35, 0.5) : L.calf * 0.4 * bump(q, 1.35, 0.5), side: 0 }; },
        bones: (p) => { const y = p[1]; if (y > hip - 1.2) return [b("thigh"), B.hips, 0.55 * smooth((y - hip + 1.2) / 2.2)]; if (y > (knee + ankle) / 2) return [b("thigh"), b("shin"), bend(y, knee, K.bandCells)]; return [b("shin"), b("foot"), bend(y, ankle, 0.9)]; } });
    }
    // ——— EL BRAZO: el hombro es una bola alrededor de su articulación, así levante el brazo como lo levante sigue dentro del torso ———
    const arm = rowsOf(`arm${s}`).filter((q) => P(0, 0, q.r)[1] > j("hand")[1] + 0.01), A = K.arm;
    if (arm.length) {
      const top = j("upperArm")[1], elbow = j("lowerArm")[1], wrist = j("hand")[1], Y = (r) => P(0, 0, r)[1], rows = arm.filter((q) => Y(q.r) <= top + 0.01), big = 1 + A.fatK * fat - A.thinK * thin, long = Y(rows[0].r) - wrist;
      tube(`arm${s}`, rows, { exp: 2.15, nx: 3, ny: 3, lining: isSkin(`arm${s}`, rows.at(-1).r) ? 0 : 0.08, cap: A.half * big * curve(A.cloth, 0), shape: (t, m, skin) => { const y = Y(rows[0].r) - t * long, q = y > elbow ? 1 - (y - elbow) / (top - elbow) : 1 + (elbow - y) / (elbow - wrist), h = A.half * big * curve(skin ? A.skin : A.cloth, q), loose = skin ? 0 : Math.max(0, Math.min(1.2, Math.max(m[2], m[3]) - 1)) * 0.5; return { k: [(h + loose) / m[2], (h + loose) / m[3]], side: (sign > 0 ? 1 : -1) * A.tuckCells * mix(1, 0.6, smooth(q)) }; },
        bones: (p) => { const y = p[1]; if (y > top - 0.4) return [b("upperArm"), b("clavicle"), 0.12 * smooth((y - top + 0.4) / 1.4)]; if (y > (elbow + wrist) / 2) return [b("upperArm"), b("lowerArm"), bend(y, elbow, K.bandCells)]; return [b("lowerArm"), b("hand"), bend(y, wrist, 0.8)]; } });
      hand(s, sign, isSkin(`arm${s}`, rowsOf(`arm${s}`).at(-1).r) ? skinInk : ink(`arm${s}`, rowsOf(`arm${s}`).at(-1).x0, rowsOf(`arm${s}`).at(-1).y1, rowsOf(`arm${s}`).at(-1).r, 2), 1 + 0.16 * fat - 0.06 * thin);
    }
    shoe(s, sign);
  }
  // ——— LA FALDA: cuelga de la cadera y las piernas la empujan al andar ———
  if (skirt.length) {
    const S = K.skirt;
    tube("skirt", skirt, { exp: S.exp, lining: 0.05, shape: (t) => ({ k: [1 + 0.04 * fat, 1], front: belly(1, build) * (1 - 0.6 * t), back: (0.4 + 0.6 * fat) * bump(t, 0.25, 0.4) }), bones: (p, t) => [B.hips, p[2] > 0 ? B.thighR : B.thighL, mix(S.follow, S.lap, smooth((p[0] - J[B.hips][0] + 1) / 3)) * smooth(t * 1.4) * mix(0.55, 1, smooth(Math.abs(p[2]) / 3))] });
  }

  /** LA MANO: palma, cuatro dedos de dos falanges y el pulgar, colgando de la muñeca con la palma hacia el cuerpo. */
  function hand(s, sign, c, size) {
    const h = B[`hand${s}`], o = J[h], k = K.hand.k * size, ct = Math.cos(HAND_TURN), st = Math.sin(HAND_TURN);
    // colgando, el pulgar mira adelante y hacia el cuerpo, no de frente
    const at = (x, y, z) => [o[0] + (x * ct + z * st) * k, o[1] - y * k, o[2] + sign * (z * ct - x * st) * k], O = outline(3, 2, 2.6), M = O.at.length;
    const loop = (cx, y, cz, hx, hz, ax, b1, b2, w2, dir) => O.at.map(([u, v]) => { const [px, pz] = [u * hx, v * hz]; return G.point(at(cx + px * ax[0] + 0, y + px * ax[1], cz + pz), b1, b2, w2, dir); });
    const flip = sign > 0, wrap = (A, C, ink1 = c) => { for (let i = 0; i < A.length; i++) { const e = (i + 1) % A.length; G.face(flip ? [A[i], C[i], C[e], A[e]] : [A[i], A[e], C[e], C[i]], ink1); } };
    const shut = (A, p, b1) => { const t = G.point(p, b1); for (let i = 0; i < A.length; i++) { const e = (i + 1) % A.length; G.face(flip ? [A[i], t, A[e]] : [A[i], A[e], t], c); } };
    // LA MUÑECA: una bola que entra en la manga, para que al doblar la mano no quede un hueco entre ella y el antebrazo
    const X = [1, 0], fore = B[`lowerArm${s}`]; let R = null;
    for (const [y, hx, hz] of K.hand.wrist) { const next = loop(0, y, 0, hx, hz, X, h, fore, 0.45); if (R) wrap(R, next); else { const t = G.point(at(0, y - 0.12, 0), h, fore, 0.45); for (let i = 0; i < next.length; i++) { const e = (i + 1) % next.length; G.face(flip ? [t, next[i], next[e]] : [t, next[e], next[i]], c); } } R = next; }
    for (const [y, hx, hz] of K.hand.palm) { const next = loop(0.04, y, 0, hx, hz, X, h, h, 0); wrap(R, next); R = next; }
    shut(R, at(0.04, K.hand.palm.at(-1)[0] + 0.12, 0), h);
    // los dedos: nudillo, media falange y punta redonda
    const root = K.hand.palm.at(-1)[0] - 0.2, tube5 = (from, dir, len, r, b1, b2) => {
      const n = 5, side = Math.abs(dir[2]) > 0.8 ? [1, 0, 0] : [0, 0, 1], u = [dir[1] * side[2] - dir[2] * side[1], dir[2] * side[0] - dir[0] * side[2], dir[0] * side[1] - dir[1] * side[0]], v = [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]];
      const circle = (d, rr, w2) => Array.from({ length: n }, (_, i) => { const a = i / n * Math.PI * 2, q = [0, 1, 2].map((e) => from[e] + dir[e] * d + (u[e] * Math.cos(a) + v[e] * Math.sin(a)) * rr); return G.point(at(...q), b1, b2, w2); });
      let A = circle(0, r, 0);
      for (const [d, rr, w2] of [[len * 0.5, r, 0.5], [len * 0.85, r * 0.92, 1]]) { const C = circle(d, rr, w2); for (let i = 0; i < n; i++) { const e = (i + 1) % n; G.face(flip ? [A[i], C[i], C[e], A[e]] : [A[i], A[e], C[e], C[i]], c); } A = C; }
      const t = G.point(at(...[0, 1, 2].map((e) => from[e] + dir[e] * (len + r * 0.35))), b2); for (let i = 0; i < n; i++) { const e = (i + 1) % n; G.face(flip ? [A[i], t, A[e]] : [A[i], A[e], t], c); }
    };
    K.hand.fingers.forEach(([x, len, r], i) => tube5([x, root, 0], [0, 1, 0], len, r, B[(i ? "fingers" : "index") + s], B[(i ? "fingersTip" : "indexTip") + s]));
    const TH = K.hand.thumb; tube5(TH.from, TH.dir, TH.len, TH.r, B[`thumb${s}`], B[`thumb${s}`]);
    J[B[`index${s}`]] = at(K.hand.fingers[0][0], root, 0); J[B[`fingers${s}`]] = at(K.hand.fingers[2][0], root, 0);
    J[B[`indexTip${s}`]] = at(K.hand.fingers[0][0], root + K.hand.fingers[0][1] * 0.5, 0); J[B[`fingersTip${s}`]] = at(K.hand.fingers[2][0], root + K.hand.fingers[2][1] * 0.5, 0); J[B[`thumb${s}`]] = at(...TH.from);
  }

  /** Una bolita de piel (un dedo del pie). */
  function blob([x, y, z], rx, ry, rz, bone) {
    const n = 6, up = G.point([x, y + ry, z], bone), down = G.point([x, y - ry, z], bone);
    const ring = (h) => Array.from({ length: n }, (_, i) => { const a = i / n * Math.PI * 2, c = Math.sqrt(1 - h * h); return G.point([x + Math.cos(a) * rx * c, y + h * ry, z - Math.sin(a) * rz * c], bone); }), A = ring(0.5), C = ring(-0.4);
    for (let i = 0; i < n; i++) { const e = (i + 1) % n; G.face([up, A[i], A[e]], skinInk); G.face([A[i], C[i], C[e], A[e]], skinInk); G.face([down, C[e], C[i]], skinInk); }
  }

  /** EL ZAPATO, a lo largo: talón, empeine y una puntera redonda que se dobla con los dedos del pie. */
  function shoe(s, sign) {
    const rows = rowsOf(`shoe${s}`); if (!rows.length) { J[B[`toe${s}`]] = [...J[B[`foot${s}`]]]; return; }
    const F = K.shoe, kind = profile.shoes?.id, thong = kind === "flipflops", open = thong || kind === "sandals", id = `leg${s}`, x0 = Math.min(...rows.map((q) => q.x0)), x1 = Math.max(...rows.map((q) => q.x1)), y0 = Math.min(...rows.map((q) => q.y0)), y1 = Math.max(...rows.map((q) => q.y1)), r0 = rows[0].r, r1 = rows.at(-1).r, high = r1 - r0 + 1;
    const nx = 6, ny = 3, O = outline(nx, ny, 2.6, 7), len = y1 - y0 + 1 + F.heel + F.ahead, foot = B[`foot${s}`], toe = B[`toe${s}`], cuts = [...F.cuts, ...(F.more[profile.shoes?.id] || [])].sort((a, b) => a - b), N = cuts.length - 1, cz = mix((x0 + x1 + 1) / 2, W / 2 - J[foot][2], open ? 1 : 0.6), hz = (x1 - x0 + 1) / 2 * (open ? F.bareWideK : 1), wide = (1 + 0.06 * fat - 0.08 * thin);
    const ball = P(0, y0 - F.heel + len * F.ballAt, 0)[0]; J[toe] = [ball, 0.5, J[foot][2]];
    const ankleQ = (J[foot][0] - P(0, y0 - F.heel, 0)[0]) / len;
    let last = null, prev = 0;
    // un punto del pie: `q` a lo largo, `u` a lo ancho (de -1 a 1) y `v` de la suela (-1) al empeine (1)
    const spot = (u, v, q, grow = 1, lift = 0) => {
      const y = y0 - F.heel + len * q, side = curve(u * sign > 0 ? F.inner : F.outer, q) * hz * wide, top = Math.max(0.3, curve(open ? F.bare : F.top, q) * high) * grow, inside = clamp(0.5 + u * sign * 0.5, 0, 1);
      const low = F.arch * bump(q, 0.42, 0.26) * inside + F.spring * smooth((q - 0.8) / 0.2) + 0.18 * (1 - smooth(q / 0.12)), up = (v + 1) / 2, near = bump(q, ankleQ, 0.42), wrap = F.collar * near * (1 - u * u) * up * up;
      const p = P(cz + u * side * (1 - F.hugK * near * up * up), y, r1 + 1 - low - up * Math.max(0.25, top - low) - wrap - lift), id1 = G.point(p, foot, toe, smooth((p[0] - ball + 0.7) / 1.4));
      // el empeine descubierto se alumbra como el tobillo del que baja: pie y pierna se leen como una sola piel
      if (open && v > 0 && near > 0) { const dx = p[0] - J[foot][0], dz = p[2] - J[foot][2], l = Math.hypot(dx, dz) || 1; G.pts[id1].to = [dx / l, 0, dz / l]; G.pts[id1].toK = near * up; }
      return id1;
    };
    const sect = (q, grow) => O.at.map(([u, v]) => spot(u, v, q, grow));
    // LOS COLORES, por zona y no por celda: la suela abajo y el resto según qué zapato es; la sandalia deja ver el pie y sus dedos
    const most = (r) => { const n = new Map(); for (let x = x0; x <= x1; x++) { const c = ink(id, x, y1, r, 2, true), key = c.join(); n.set(key, [(n.get(key)?.[0] || 0) + 1, c]); } return [...n.values()].sort((a, b) => b[0] - a[0])[0][1]; };
    const sole = most(r1), main = open || kind === "flats" ? sole : most(r0), lace = main.map((v) => v * 0.62), within = (q, [a, b]) => q > a && q < b;
    const tint = (i, q) => {
      const [dir, k] = O.side[i]; if (dir === 3) return under(sole); if (dir < 2 && k === 0) return sole;
      if (open) return !thong && F.straps.some((b) => within(q, b)) ? main : skinInk;
      if (kind === "flats") return dir === 2 && within(q, F.opening) ? skinInk : main;
      return kind === "sneakers" && dir === 2 && (k === 2 || k === 3) && F.laces.some((b) => within(q, b)) ? lace : main;
    };
    const M = O.at.length;
    for (let i = 0; i <= N; i++) {
      const q = cuts[i], R = sect(q, i === 0 ? 0.85 : 1);
      if (last) for (let e = 0; e < M; e++) { const g = (e + 1) % M; G.face([last[e], R[e], R[g], last[g]], tint(e, (q + prev) / 2)); }
      if (i === 0 || i === N) { const g = [0, 1, 2].map((e) => R.reduce((a, p) => a + G.pts[p].p[e], 0) / M); g[0] += i ? 0.28 : -0.14; const c0 = G.point(g, i ? toe : foot); for (let e = 0; e < M; e++) { const h = (e + 1) % M; G.face(i ? [R[e], c0, R[h]] : [R[e], R[h], c0], tint(e, q)); } }
      last = R; prev = q;
    }
    if (!open) return;
    // LOS DEDOS, del gordo al chiquito; con la tira de por medio, el gordo va aparte
    const T = F.thong, wT = (curve(F.inner, 0.8) + curve(F.outer, 0.8)) / 2 * hz * wide, tight = thong ? 1 - T.gap / 2 : 1; let at = 1, split = 0;
    F.toes.forEach(([r0k, q], i) => { const r = r0k * tight; at -= r; blob(P(cz + sign * at * wT, y0 - F.heel + len * q, r1 + 1 - F.bare.at(-1)[1] * high - r * wT * 0.6), r * wT * 1.7, r * wT * 0.95, r * wT * 0.98, toe); at -= r; if (!i && thong) { split = at - T.gap / 2; at -= T.gap; } });
    if (thong) for (const e of [1, -1]) { // la V: del hueco del dedo gordo a los dos lados del pie
      let A = null; const n = 5, from = split * sign;
      for (let i = 0; i <= n; i++) {
        const t = i / n, u = mix(from, e * 0.97, t ** 0.8), q = mix(T.postQ, T.sideQ, t), v = (1 - Math.min(1, Math.abs(u)) ** 2.6) ** (1 / 2.6);
        const C = [spot(u, v, q - T.wideQ, 1, T.liftCells * 0.2), spot(u, v, q, 1, T.liftCells * (i ? 1.6 : 2.4)), spot(u, v, q + T.wideQ, 1, T.liftCells * 0.2)];
        if (A) for (const k of [0, 1]) G.face([A[k], C[k], C[k + 1], A[k + 1]], main), G.face([A[k], A[k + 1], C[k + 1], C[k]], main);
        A = C;
      }
    }
  }
  
  return G.mesh();
}

/** LA CARA CON SU CONTEXTURA: cachetes y papada, o la quijada angosta. Mueve los vértices de la cabeza ya tallada (el pelo, con ella):
 *  cada fila se ensancha pareja, y como ninguna cara pasa de una fila (`mesh.js → cut`), no se abre. */
export function faceBuild(mesh, profile, chinY, topY, midX, reach = 99) { // `reach`: el pelo se corre lo que la cara, no en proporción a su volumen
  const near = (v) => clamp(v, -reach, reach);
  const { fat, thin } = buildOf(profile); if (!mesh || (!fat && !thin)) return mesh;
  const P = mesh.positions, F = K.face, h = (topY - chinY) * F.upToK;
  for (let i = 0; i < P.length; i += 3) {
    const y = Math.floor(P[i + 1]), u = P[i + 1] - y, at = (v) => bump((v - chinY) / h, F.at, F.spread) * smooth(1 + (v - chinY) / F.belowCells), k = at(y) * (1 - u) + at(y + 1) * u; if (k <= 0) continue;
    P[i + 2] += near(P[i + 2]) * k * (F.fat * fat - F.thin * thin); P[i] += near(P[i] - midX) * k * (F.fatFront * fat - F.thinFront * thin);
  }
  return mesh;
}

export const toneKey = (hex) => new Set([hex, tone(hex, -0.2), tone(hex, -0.35), tone(hex, -0.12)].map((h) => h.toLowerCase()));
