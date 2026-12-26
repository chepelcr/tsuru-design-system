// hats.js — LOS SOMBREROS, medidos sobre el cráneo de quien los lleva: la gorra, el chambergo, el quepis de la banda y el gorro de
// Navidad. Cada uno es una copa que sigue el cráneo a unas celdas de distancia (`tuning.json → voxel.hats`), así que se asienta a la altura de
// la frente, baja un poco hacia la nuca y el pelo le entra por debajo (`hair.js` se aplasta contra el cráneo desde `edgeOf`).
// Marco: X adelante, Y arriba, Z a la derecha de la persona, en celdas. Puro: sin DOM ni three.js.
import TUNING from "./tuning.json";
import { rgb } from "./mesh.js";
import { sculptor, clamp, mix, smooth } from "./body.js";

const K = TUNING.voxel.hats, TAU = Math.PI * 2;
const shade = (c, k) => c.map((v) => (k > 0 ? v + (1 - v) * k : v * (1 + k)));
export const HATS = Object.keys(K.kinds).filter((id) => K.kinds[id].shape !== "strap");

/** A qué altura queda la orilla de un sombrero en la `x` de un punto: en la frente y en la nuca no es la misma. */
export function edgeOf(id, { c, h }) {
  const Q = K.kinds[id], top = c[1] + h[1], tall = h[1] * 2;
  return (x) => top - tall * mix(Q.edge[1], Q.edge[0], clamp((x - c[0]) / h[0] * 0.5 + 0.5, 0, 1));
}

/** La malla del sombrero `id` en su `hex`, sobre el cráneo `skull` { c, h } de exponente `exp`; va toda en el hueso `bone`. */
export function sculptHat({ id, hex, skull, exp, bone }) {
  const Q = K.kinds[id], G = sculptor(), { c, h } = skull, ink = rgb(hex), edge = edgeOf(id, skull), N = K.around, top = c[1] + h[1];
  const dot = (p) => G.point(p, bone), dir = (i) => i / N * TAU;
  // el cráneo, `out` celdas más grande, a la altura `y` y hacia `a`
  const around = (a, y, out) => {
    const H = h.map((v) => v + out), t = clamp(Math.abs(y - c[1]) / H[1], 0, 1), k = (1 - t ** exp) ** (1 / exp), u = Math.cos(a), v = Math.sin(a), r = k / (Math.abs(u / H[0]) ** exp + Math.abs(v / H[2]) ** exp) ** (1 / exp);
    return [c[0] + u * r, y, c[2] + v * r];
  };
  const lip = Array.from({ length: N }, (_, i) => { const a = dir(i); let y = edge(c[0] + Math.cos(a) * h[0]); return { a, y, p: around(a, y, Q.ease) }; });
  const ring = (at) => lip.map((q, i) => dot(at(q, i)));
  const band = (A, C, col) => { for (let i = 0; i < N; i++) { const e = (i + 1) % N; G.face([A[i], C[i], C[e], A[e]], typeof col === "function" ? col(i) : col); } }; // de abajo hacia arriba, mirando afuera
  const close = (R, o, col) => { const t = dot(o); for (let i = 0; i < N; i++) G.face([R[(i + 1) % N], R[i], t], typeof col === "function" ? col(i) : col); };
  if (Q.shape === "strap") { // LA VINCHA: una franja ceñida, con su grueso arriba y abajo
    const R = [[0, 0], [0, 1], [0.5, 1.12], [1, 1], [1.2, 0.45], [1.2, -0.6]].map(([f, o]) => ring((q) => around(q.a, q.y + Q.tall * f, Q.ease * o)));
    for (let j = 0; j < R.length - 1; j++) band(R[j], R[j + 1], j === 0 ? shade(ink, -0.4) : j >= 3 ? shade(ink, 0.1) : ink);
    return G.mesh();
  }
  let tip = [c[0], top, c[2]];
  const inner = ring((q) => around(q.a, q.y + 0.5, 0.2)), first = ring((q) => q.p); band(inner, first, shade(Q.shape === "crown" && Q.band ? rgb(Q.band) : ink, -0.18)); // el grueso de la orilla, visto desde abajo

  if (Q.shape === "dome") { // LA GORRA: casquete de gajos, con su botón y su visera
    const M = 7, high = top + Q.ease + Q.rise; let last = first;
    for (let j = 1; j < M; j++) { const R = ring((q) => { const y = mix(q.y, high, Math.sin(j / M * Math.PI / 2)); const s = around(q.a, Math.min(y, top + Q.ease - 0.15), Q.ease); return [s[0], y, s[2]]; }); band(last, R, (i) => (i % (N / 6) === 0 ? shade(ink, -0.22) : ink)); last = R; }
    close(last, [c[0], high, c[2]], ink);
    const B = [0, 1].map((k) => Array.from({ length: 6 }, (_, i) => dot([c[0] + Math.cos(i / 6 * TAU) * 0.7, high - 0.2 + k * 0.6, c[2] + Math.sin(i / 6 * TAU) * 0.7]))), t = dot([c[0], high + 0.55, c[2]]);
    for (let i = 0; i < 6; i++) { const e = (i + 1) % 6; G.face([B[0][i], B[1][i], B[1][e], B[0][e]], shade(ink, -0.2)); G.face([B[1][e], B[1][i], t], shade(ink, 0.12)); }
  } else if (Q.shape === "cone") { // EL CONO, que se dobla y se cae hacia un lado
    const level = edge(c[0]), P = Q.path, M = 14, side = Q.side ?? -1; let last = first, o = null;
    // `path`: [cuánto se corre al lado, altura, ancho, inclinación]; cada anillo va atravesado a la línea, así el cono se dobla y no se aplasta
    for (let j = 1; j <= M; j++) {
      const u = j / M * (P.length - 1), i = Math.min(P.length - 2, Math.floor(u)), f = u - i, at = (k) => { const [p0, p1, p2, p3] = [-1, 0, 1, 2].map((d) => P[clamp(i + d, 0, P.length - 1)][k]); return 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f ** 3); };
      const k = at(2), g = at(3) * Math.PI / 180, y = at(1); o = [c[0] - at(0) * 0.12, level + y, c[2] + side * at(0)];
      const R = ring((q) => { const dz = (q.p[2] - c[2]) * k; return [o[0] + (q.p[0] - c[0]) * k, o[1] + (q.y - level) * (1 - smooth(y / 4)) - side * dz * Math.sin(g), o[2] + dz * Math.cos(g)]; });
      band(last, R, ink); last = R;
    }
    close(last, o, ink); tip = o;
  } else { // UNA COPA: cinta, paredes que se angostan y la tapa
    const T = Q.crown, base = ring((q) => [q.p[0], q.y + 0.02, q.p[2]]), bandInk = rgb(Q.band), rows = [[0, 1, bandInk], [T.band, mix(1, T.top, 0.25), null], [T.tall * 0.8, mix(1, T.top, 0.85), null], [T.tall, T.top * 0.94, null]];
    let last = base; const level = edge(c[0]);
    rows.slice(1).forEach(([y, k], j) => { const R = ring((q) => [c[0] + (q.p[0] - c[0]) * k, mix(q.y, level, smooth(y / T.tall)) + y, c[2] + (q.p[2] - c[2]) * k]); band(last, R, j === 0 ? bandInk : ink); last = R; });
    const dent = ring((q) => [c[0] + (q.p[0] - c[0]) * T.top * 0.6, level + T.tall - (T.dent || 0), c[2] + (q.p[2] - c[2]) * T.top * 0.6]); band(last, dent, shade(ink, 0.08)); close(dent, [c[0], level + T.tall - (T.dent || 0), c[2]], shade(ink, 0.04));
    if (Q.badge) { const f = around(0, level, Q.ease)[0] + 0.5, y = level + T.tall * 0.55, r = 1.3, P = [[0, r], [r, 0], [0, -r], [-r, 0]].map(([z, d]) => dot([f - 0.25 + (d < 0 ? 0.25 : 0), y + d, c[2] - z])); G.face([P[0], P[1], P[2], P[3]], rgb(Q.badge)); G.face([P[3], P[2], P[1], P[0]], rgb(Q.badge)); }
  }

  if (Q.brim) { // EL ALA, dando toda la vuelta: cae adelante y atrás y se levanta a los lados
    const W = Q.brim, at = (f, low) => ring((q) => { const s = Math.sin(q.a), l = Math.hypot(q.p[0] - c[0], q.p[2] - c[2]), r = (l + W.cells * f) / l; return [c[0] + (q.p[0] - c[0]) * r, q.y + (s * s * W.up - (1 - s * s) * W.down) * f * f - low, c[2] + (q.p[2] - c[2]) * r]; });
    const U = [0, 0.5, 1].map((f) => at(f, 0)), D = [0, 0.5, 1].map((f) => at(f, W.thick));
    for (const j of [0, 1]) { band(U[j + 1], U[j], shade(ink, 0.06)); band(D[j], D[j + 1], shade(ink, -0.32)); } band(D[2], U[2], shade(ink, -0.16));
  }
  if (Q.visor) { // LA VISERA: sólo adelante, curva
    const V = Q.visor, n = 10, half = V.halfDeg * Math.PI / 180, m = 3, tone = Q.visorInk ? rgb(Q.visorInk) : shade(ink, -0.18);
    const at = (low) => Array.from({ length: m + 1 }, (_, j) => Array.from({ length: n + 1 }, (_, i) => { const u = -1 + 2 * i / n, a = u * half, y = edge(c[0] + Math.cos(a) * h[0]), p = around(a, y, Q.ease), f = j / m, r0 = Math.max(0, 1 - j) * 0.7, go = V.cells * f * Math.sqrt(1 - Math.abs(u) ** 2.6 * 0.96); return dot([p[0] + go - r0 * Math.cos(a), y + 0.3 + r0 * 0.4 - low - V.drop * f * f - V.arch * u * u, p[2] * (1 + 0.04 * f) - r0 * Math.sin(a)]); }));
    const U = at(0), D = at(V.thick); for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { G.face([U[j][i], U[j][i + 1], U[j + 1][i + 1], U[j + 1][i]], tone); G.face([D[j][i + 1], D[j][i], D[j + 1][i], D[j + 1][i + 1]], shade(tone, -0.3)); }
    for (let i = 0; i < n; i++) G.face([U[m][i], U[m][i + 1], D[m][i + 1], D[m][i]], shade(tone, -0.12));
  }
  if (Q.fur) { // EL GORRO DE NAVIDAD: orilla de peluche, un cono que se cae para atrás y el pompón
    const F = Q.fur, fur = rgb(F.ink); let last = null; const n = 6, rows = [];
    for (let j = 0; j <= n; j++) { const g = j / n * TAU - Math.PI / 2; rows.push(ring((q) => { const o = around(q.a, q.y, Q.ease + 0.3), l = Math.hypot(o[0] - c[0], o[2] - c[2]), r = (l + Math.cos(g) * F.r) / l; return [c[0] + (o[0] - c[0]) * r, q.y + 0.5 + Math.sin(g) * F.r, c[2] + (o[2] - c[2]) * r]; })); }
    for (const R of rows) { if (last) band(last, R, (i) => (i % 2 ? fur : shade(fur, -0.06))); last = R; }
  }
  if (Q.ball) { const B = Q.ball, o = [tip[0], tip[1] - B.r * 0.6, tip[2]], n = 8, m = 5, R = Array.from({ length: m - 1 }, (_, j) => { const f = (j + 1) / m * Math.PI; return Array.from({ length: n }, (_, i) => dot([o[0] + Math.cos(i / n * TAU) * Math.sin(f) * B.r, o[1] - Math.cos(f) * B.r, o[2] + Math.sin(i / n * TAU) * Math.sin(f) * B.r])); }), fur = rgb(B.ink), lo = dot([o[0], o[1] - B.r, o[2]]), hi = dot([o[0], o[1] + B.r, o[2]]);
    for (let i = 0; i < n; i++) { const e = (i + 1) % n; G.face([R[0][i], R[0][e], lo], fur); G.face([R[m - 2][e], R[m - 2][i], hi], fur); for (let j = 0; j < m - 2; j++) G.face([R[j][i], R[j + 1][i], R[j + 1][e], R[j][e]], fur); } }
  return G.mesh();
}
