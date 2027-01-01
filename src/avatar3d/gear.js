// gear.js — LO QUE SE LLEVA PUESTO, sobre el cuerpo de quien lo lleva: audífonos, cadena, collar, aretes, pulsera, bufanda, los cuatro bolsos, el tambor
// de la banda y las charreteras de su uniforme.
//
// Nada de esto se pinta en la ropa ni se talla en cajas. Cada pieza le pregunta a la malla dónde está la piel o la tela en una dirección (`shell`) y se
// apoya ahí, con los mismos huesos de ese punto: así le queda igual a alguien delgado que a alguien robusto, y se mueve con él. Las medidas, en
// `tuning.json → voxel.gear`. Marco: X adelante, Y arriba, Z a la derecha de la persona, en celdas. Puro: sin DOM ni three.js.
import TUNING from "./tuning.json";
import { rgb } from "./mesh.js";
import { handK, sculptor, clamp, mix, smooth } from "./body.js";
import { wearArt } from "./art.js";
import { pieceColor } from "../avatar/schema";

const K = TUNING.voxel.gear, TAU = Math.PI * 2, RAD = Math.PI / 180;
const shade = (c, k) => c.map((v) => (k > 0 ? v + (1 - v) * k : v * (1 + k)));
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub = (a, b) => add(a, b, -1);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };

/** Las piezas que salen de aquí: Tsuru las dibuja en su pixel art, pero el cuerpo se talla sin ellas. */
const ACCESSORIES = new Set(["cap", "hat", "headband", "bandHat", "santa", "necklace", "scarf", "earrings", "drum"]), WEAR = new Set(["chain", "headphones", "bracelet"]);
export const withoutGear = (p) => ({ ...p, bag: null, accessories: (p.accessories || []).filter((a) => !ACCESSORIES.has(a.id)), ...(p.wear ? { wear: p.wear.filter((id) => !WEAR.has(id)) } : {}) });

/** LA CÁSCARA de unas mallas: desde afuera, dónde toca un rayo que viene hacia `o` por la dirección `d`. Devuelve { p, bones } o null. */
function shell(meshes, bones) {
  const T = [];
  for (const m of meshes) if (m) for (let i = 0; i < m.indices.length; i += 3) {
    const v = [m.indices[i], m.indices[i + 1], m.indices[i + 2]]; if (!v.every((k) => bones.has(m.skin[k]))) continue;
    const [a, b, c] = v.map((k) => [m.positions[k * 3], m.positions[k * 3 + 1], m.positions[k * 3 + 2]]); T.push({ a, u: sub(b, a), w: sub(c, a), v, m });
  }
  return (o, d) => {
    let far = -1, hit = null;
    for (const t of T) {
      const q = cross(d, t.w), det = dot(t.u, q); if (Math.abs(det) < 1e-9) continue;
      const s = sub(o, t.a), u = dot(s, q) / det; if (u < -1e-4 || u > 1.0001) continue;
      const r = cross(s, t.u), v = dot(d, r) / det; if (v < -1e-4 || u + v > 1.0001) continue;
      const l = dot(t.w, r) / det; if (l > far) { far = l; hit = [t, u, v]; }
    }
    if (!hit) return null;
    const [t, u, v] = hit, k = t.v[u + v < 0.5 ? 0 : u > v ? 1 : 2]; let fn = unit(cross(t.u, t.w)); if (dot(fn, d) < 0) fn = fn.map((q) => -q);
    return { p: add(o, d, far), n: fn, far, bones: [t.m.skin[k], t.m.skin2?.[k] ?? t.m.skin[k], (t.m.blend?.[k] ?? 0) / 255] };
  };
}

/** Las piezas de armar: una cinta, un tubo, una bola, un cuerpo redondeado y un aro. */
function parts() {
  const G = sculptor();
  /** Une dos anillos de puntos (en el mismo sentido); `out` dice si miran hacia afuera tal como vienen. */
  const band = (A, C, ink, flip) => { const n = A.length; for (let i = 0; i < n; i++) { const e = (i + 1) % n, c = typeof ink === "function" ? ink(i) : ink; G.face(flip ? [A[i], A[e], C[e], C[i]] : [A[i], C[i], C[e], A[e]], c); } };
  const cap = (R, p, bones, ink, flip) => { const t = G.point(p, ...bones), n = R.length; for (let i = 0; i < n; i++) { const e = (i + 1) % n; G.face(flip ? [R[i], R[e], t] : [R[e], R[i], t], ink); } };
  /** Un tubo o una cinta por `pts` [{ p, n, bones, w?, t?, ink? }]: `w` medio ancho, `t` medio grueso, `n` hacia afuera del cuerpo. */
  const along = (pts, { w, t, ink, sides = 6, flat = false, closed = false }) => {
    const n = pts.length; let last = null, first = null;
    for (let i = 0; i < n + (closed ? 1 : 0); i++) {
      if (i === n) { band(last, first, pts[n - 1].ink || ink, false); break; }
      const q = pts[i], a = pts[closed ? (i + n - 1) % n : Math.max(0, i - 1)].p, b = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)].p, d = unit(sub(b, a)), s = unit(cross(d, q.n)), o = unit(cross(s, d)), hw = q.w ?? w, ht = q.t ?? t;
      const R = Array.from({ length: flat ? 4 : sides }, (_, k) => { const g = ((flat ? k + 0.5 : k) / (flat ? 4 : sides)) * TAU, [u, v] = flat ? [Math.sign(Math.cos(g)), Math.sign(Math.sin(g))] : [Math.cos(g), Math.sin(g)]; return G.point(add(add(q.p, s, u * hw), o, v * ht), ...q.bones); });
      if (last) band(last, R, pts[i - 1].ink || ink, false); else { first = R; if (!closed) cap(R, q.p, q.bones, q.ink || ink, true); }
      if (!closed && i === n - 1) cap(R, q.p, q.bones, q.ink || ink, false);
      last = R;
    }
  };
  /** UN CUERPO REDONDEADO: superelipsoide con ejes `A` (derecha, arriba, afuera) y medios largos `h`. `ink(u, v, w)` recibe el lugar de cada cara (de -1 a 1). */
  const lump = (o, A, h, bones, ink, { exp = 4, n = 16, m = 8, grow = null } = {}) => {
    const e = 2 / exp, p1 = (v, k) => Math.sign(v) * Math.abs(v) ** k; let last = null, at = null; const flip = dot(cross(A[0], A[1]), A[2]) < 0;
    const spot = (i, j) => { const f = -Math.PI / 2 + Math.PI * j / m, g = i / n * TAU, c = p1(Math.cos(f), e); let u = c * p1(Math.cos(g), e), w = c * p1(Math.sin(g), e); const v = p1(Math.sin(f), e), k = grow ? grow(v) : 1; return [u * k, v, w * k]; };
    const put = (q) => add(add(add(o, A[0], q[0] * h[0]), A[1], q[1] * h[1]), A[2], q[2] * h[2]);
    for (let j = 0; j <= m; j++) {
      const Q = Array.from({ length: n }, (_, i) => spot(i, j)), R = j === 0 || j === m ? new Array(n).fill(G.point(put([0, j ? 1 : -1, 0]), ...bones)) : Q.map((q) => G.point(put(q), ...bones));
      if (last) for (let i = 0; i < n; i++) { const k = (i + 1) % n, mid = [0, 1, 2].map((d) => (Q[i][d] + Q[k][d] + at[i][d] + at[k][d]) / 4), c = typeof ink === "function" ? ink(...mid) : ink; G.face(flip ? [last[i], last[k], R[k], R[i]] : [last[i], R[i], R[k], last[k]], c); }
      last = R; at = Q;
    }
  };
  const ball = (p, r, bones, ink, n = 6) => lump(p, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [r, r, r], bones, ink, { exp: 2, n, m: Math.max(2, n >> 1) });
  /** UN CILINDRO de eje `ax`: `rows` son [altura, radio, tinta de lo que sube desde ahí]; `tops`, las tintas de abajo y arriba. */
  const drum = (o, ax, rows, bones, tops, n = 20) => {
    const x = unit(cross(ax, Math.abs(ax[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), z = cross(ax, x); let last = null;
    rows.forEach(([y, r], j) => { const R = Array.from({ length: n }, (_, i) => { const g = i / n * TAU; return G.point(add(add(add(o, ax, y), x, Math.cos(g) * r), z, Math.sin(g) * r), ...bones); }); if (last) band(last, R, rows[j - 1][2], true); if (!j) cap(R, add(o, ax, y), bones, tops[0], false); if (j === rows.length - 1) cap(R, add(o, ax, y), bones, tops[1], true); last = R; });
  };
  return { G, along, lump, ball, drum };
}

/** El sitio de los audífonos sobre el cráneo: la oreja y lo que el arco aprieta el pelo (`voxel.js → cover`). */
export function phonesOn(skull) {
  const H = K.headphones, x = skull.c[0] + H.earX * skull.h[0], y = skull.c[1] + H.earY * skull.h[1], top = skull.c[1] + skull.h[1];
  return { x, y, top, press: (py, px) => { const near = 1 - smooth((Math.abs(px - x) - H.band.half) / H.over), cup = 1 - smooth((Math.hypot(px - x, py - y) - H.cup.r) / H.over); return py < y - H.cup.r - H.over ? 0 : Math.max(py > y ? near : 0, cup); }, tuck: (py, volume) => mix(H.earTuck, Math.max(H.earTuck, volume * H.topTuck), smooth((py - y) / (top - y))) };
}
export const wears = (p, id) => !!(p.wear?.includes(id) || p.accessories?.some((a) => a.id === id));

/** Lo que va ANTES del pelo, porque el pelo cae encima: la bufanda. Y lo que va DESPUÉS, encima de él. */
export function sculptGear({ profile, body, head = null, hair = null, hat = null, loose = false, skull, joints: J, B, phase }) {
  const Q = parts(), { G } = Q, acc = (id) => profile.accessories?.find((a) => a.id === id), core = new Set(["chest", "spine", "hips", "neck", "clavicleR", "clavicleL"].map((b) => B[b]));
  const skin = shell([body], core), axis = [J[B.spine][0], 0, 0], top = J[B.neck][1], low = J[B.hips][1];
  /** El cuerpo hacia `a` (0 al frente, 90 a su derecha) a la altura `y`, despegado `lift`. */
  const at = (a, y, lift = 0, from = axis) => { const d = [Math.cos(a), 0, Math.sin(a)], h = skin([from[0], y, from[2]], d); return h && { p: add(h.p, d, lift), n: d, bones: h.bones }; };
  /** UNA CORREA: la vuelta que da un plano por el cuerpo. `S` arriba y `H` abajo son dos puntos por los que pasa. */
  const loop = (S, H, lift, n = 30) => { const c = add(S, sub(H, S), 0.5), e1 = unit(sub(S, H)), out = []; for (let i = 0; i < n; i++) { const g = i / n * TAU, d = [e1[0] * Math.cos(g) + Math.sin(g), e1[1] * Math.cos(g), e1[2] * Math.cos(g)], h = skin(c, unit(d)); if (h) out.push({ p: add(h.p, h.n, lift), n: h.n, bones: h.bones, g }); } level(out, true); return soften(out, 2, true); };
  // la correa se acuesta sobre la tela: sus normales, promediadas con las vecinas
  const level = (pts, closed) => { for (let t = 0; t < 3; t++) { const N = pts.map((q) => q.n), n = pts.length; pts.forEach((q, i) => { q.n = unit(add(add(N[i], N[closed ? (i + n - 1) % n : Math.max(0, i - 1)], 0.8), N[closed ? (i + 1) % n : Math.min(n - 1, i + 1)], 0.8)); }); } };
  const soften = (pts, k = 1, closed = false) => { for (let t = 0; t < k; t++) { const P = pts.map((q) => q.p), n = pts.length; pts.forEach((q, i) => { if (!closed && (i === 0 || i === n - 1)) return; const a = P[(i + n - 1) % n], b = P[(i + 1) % n], m = add(add([0, 0, 0], add(a, b), 0.25), P[i], 0.5), up = dot(sub(m, P[i]), q.n); q.p = up < 0 ? add(m, q.n, -up) : m; }); } return pts; };

  // ——— EL TAMBOR de la banda: redondo y derecho, contra el pecho, con sus paños de dos rojos, la cuerda en zigzag, los aros y las dos correas doradas
  // sobre los hombros. Va aparte (`voxel.js`) porque es liso: no se arma en cuadritos ———
  if (phase === "drum") {
    if (!acc("drum")) return null;
    const D = K.drum, inks = [rgb(pieceColor("accessory", acc("drum"))), rgb(D.dark)], cord = rgb(D.cord), gold = rgb(D.gold), b = [B.spine, B.chest, 0.5], up = [0, 1, 0], y = D.low + D.high / 2, H = D.high / 2;
    // el frente de la panza de quien lo lleva, por lo que tapa el tambor: una persona robusta lo lleva más adelante
    const belly = Math.max(3, ...[0, 0.25, 0.5, 0.75, 1].flatMap((t) => [-2, 0, 2].map((z) => skin([axis[0], D.low + D.high * t, z], [1, 0, 0])?.p[0] ?? 0))), o = [belly + D.gap + D.r, y, 0];
    const n = D.sides, per = n / D.panels, ring = (v, r) => Array.from({ length: n }, (_, i) => { const g = i / n * TAU; return [o[0] + Math.cos(g) * r, y + v, Math.sin(g) * r]; });
    for (let i = 0; i < D.panels; i++) { const at = (v) => Array.from({ length: per + 1 }, (_, k) => G.point(ring(v, D.r)[(i * per + k) % n], ...b)), lo = at(-H), hi = at(H); for (let k = 0; k < per; k++) G.face([lo[k], hi[k], hi[k + 1], lo[k + 1]], inks[i % 2 ? 0 : 1]); }
    for (const [v, ink, flip] of [[H, rgb(D.skin), false], [-H, shade(inks[1], -0.4), true]]) { const R = ring(v, D.r).map((p) => G.point(p, ...b)), t = G.point([o[0], y + v, 0], ...b); R.forEach((q, i) => { const e = R[(i + 1) % n]; G.face(flip ? [q, e, t] : [e, q, t], ink); }); }
    for (const v of [-H, H]) Q.along(ring(v, D.r).map((p) => ({ p, n: up, bones: b })), { w: D.hoop, t: D.hoop, ink: gold, sides: 6, closed: true });
    const rim = (i, v) => ring(v, D.r + D.cordOut)[(i * per) % n], reach = H - D.cordIn;
    for (let i = 0; i < D.panels; i++) Q.along([rim(i, i % 2 ? -reach : reach), rim(i + 1, i % 2 ? reach : -reach)].map((p) => ({ p, n: unit([p[0] - o[0], 0, p[2]]), bones: b })), { w: D.cordR, t: D.cordR, ink: cord, sides: 4 });
    for (const s of [-1, 1]) {
      // la correa sigue el cuerpo: sube por la espalda, pasa sobre el hombro, baja por el pecho y entra al aro de atrás
      const wide = skin([axis[0], D.strapAt, 0], [0, 0, s])?.far ?? 5, z = s * Math.min(D.strapZ, wide - D.strapHalf - 0.4), from = [axis[0], D.strapAt, z], pts = [];
      for (let a = 190; a >= 30; a -= 4) { const d = [Math.cos(a * RAD), Math.sin(a * RAD), 0], h = skin(from, d); if (h) pts.push({ p: add(h.p, h.n, D.strapT), n: h.n, bones: h.bones }); }
      soften(pts, 2); level(pts);
      const chest = pts.filter((q) => q.n[0] < 0.5 || q.p[1] > D.strapIn + 0.4), end = chest.at(-1), x = o[0] - Math.sqrt(D.r ** 2 - z * z);
      chest.push({ p: [end.p[0], D.strapIn, z], n: unit([1, 1, 0]), bones: end.bones }, { p: [Math.max(x, end.p[0] + 0.3), D.strapIn, z], n: up, bones: b });
      Q.along(chest, { w: D.strapHalf, t: D.strapT, ink: gold, flat: true });
    }
    return { ...G.mesh(), drum: { at: add(o, up, H), ax: up, r: D.r } };
  }
  if (phase === "under") {
    // ——— LA BUFANDA: dos vueltas gorditas alrededor del cuello, una encima de la otra, y sus dos puntas sobre el pecho ———
    const s = acc("scarf"); if (!s) return null;
    const F = K.scarf, ink = rgb(pieceColor("accessory", s)), n = 30, nk = at(Math.PI / 2, top + F.neckAt), neck = nk ? Math.abs(nk.p[2]) : 2.4;
    F.coils.forEach(([y0, out, r, tilt, turn]) => {
      const pts = Array.from({ length: n }, (_, i) => { const a = i / n * TAU, R = neck + out, x = axis[0] + F.ahead + Math.cos(a) * R, z = Math.sin(a) * R, bed = skin([x, low, z], [0, 1, 0]), y = Math.max(top + y0 - Math.cos(a + turn) * tilt, (bed ? bed.p[1] : 0) + (y0 < F.coils[1][0] ? r * 0.55 : r * 1.5)), fold = 1 + F.fold * Math.sin(a * 5 + y0 * 3); return { p: [x, y, z], n: [Math.cos(a), 0, Math.sin(a)], bones: [B.chest, B.neck, 0.35], w: r * F.tallK * fold, t: r, ink: i % 2 ? ink : shade(ink, -0.1) }; });
      for (let t = 0; t < 3; t++) { const Y = pts.map((q) => q.p[1]); pts.forEach((q, i) => { q.p[1] = Math.max(Y[i] - 0.1, (Y[(i + n - 1) % n] + 2 * Y[i] + Y[(i + 1) % n]) / 4); }); }
      Q.along(pts, { ink, sides: 8, closed: true });
    });
    for (const [z, long, lean] of F.tails) {
      const pts = Array.from({ length: 8 }, (_, i) => { const t = i / 7, y = top + F.restAt + 0.4 - long * t, zz = z + lean * t, h = skin([axis[0], y, zz], [1, 0, 0]); return h && { p: add(h.p, [1, 0, 0], F.tailLift + (1 - t) * 0.9), n: [1, 0, 0], bones: h.bones, w: F.tailHalf * (0.8 + 0.25 * smooth(t * 1.5)), t: F.tailThick, ink: i === 5 || i === 6 ? shade(ink, i === 6 ? -0.35 : 0.3) : i % 2 ? ink : shade(ink, -0.1) }; }).filter(Boolean);
      Q.along(soften(pts), { ink, sides: 8 });
    }
    return G.mesh();
  }

  // ——— LA CADENA Y EL COLLAR: eslabones que dan la vuelta al cuello y caen en el pecho ———
  for (const id of ["chain", "necklace"]) {
    const on = wears(profile, id); if (!on) continue;
    const C = K[id], hex = id === "chain" ? wearArt("chain")?.inks?.chain || "#d5dae2" : pieceColor("accessory", acc(id)), ink = rgb(hex), line = [];
    for (let i = 0; i < 48; i++) { const a = i / 48 * TAU, y = top + C.high - C.drop * ((1 + Math.cos(a)) / 2) ** C.point, h = at(a, y, C.lift); if (h) line.push(h); }
    soften(line, 3, true);
    // repartidos parejo a lo largo
    let left = 0, k = 0; const all = [...line, line[0]];
    for (let i = 1; i < all.length; i++) { const a = all[i - 1], b = all[i], l = Math.hypot(...sub(b.p, a.p)); while (left <= l) { const t = left / l; Q.ball(add(a.p, sub(b.p, a.p), t), C.r * (k++ % 2 ? 0.8 : 1), a.bones, k % 2 ? ink : shade(ink, -0.18), 4); left += C.step; } left -= l; }
    if (C.gem) { const p = line[0]; Q.ball(add(p.p, [0.1, -C.gem.r * 0.8, 0]), C.gem.r, p.bones, rgb(C.gem.ink), 8); }
  }
  // ——— LOS ARETES, colgando del lóbulo ———
  if (acc("earrings") && skull) { const E = K.earrings, ink = rgb(pieceColor("accessory", acc("earrings"))), H = K.headphones, face = shell([head], new Set([B.head])); for (const s of [1, -1]) { const y = skull.c[1] + E.y * skull.h[1], x = skull.c[0] + H.earX * skull.h[0], h = face([x, y, 0], [0, 0, s]); if (h) { Q.ball(add(h.p, [0, 0, s * 0.3]), E.r * 0.7, [B.head], ink); Q.ball(add(h.p, [0, -E.r * 1.5, s * 0.45]), E.r, [B.head], shade(ink, 0.12)); } } }
  // ——— LA PULSERA ———
  if (wears(profile, "bracelet")) {
    const P = wearArt("bracelet"), L = (P?.arm || "armL").at(-1), W = K.bracelet, o = J[B[`hand${L}`]], arm = shell([body], new Set([B[`lowerArm${L}`], B[`hand${L}`]])), c = [o[0], o[1] + W.up, o[2]];
    const pts = Array.from({ length: 12 }, (_, i) => { const a = i / 12 * TAU, d = [Math.cos(a), 0, Math.sin(a)], h = arm(c, d); return h && { p: add(h.p, d, W.lift), n: d, bones: [B[`lowerArm${L}`]] }; }).filter(Boolean); if (pts.length > 6) Q.along(pts, { w: W.high, t: W.thick, ink: rgb(P?.ink || "#d5dae2"), closed: true });
  }
  // ——— LAS CHARRETERAS del uniforme de la banda ———
  if (profile.uniform) for (const s of [1, -1]) { const U = K.epaulette, h = skin([axis[0], low + 2, s * U.z], [0, 1, 0]); if (!h) continue; const b = [B.clavicleR + 0, B.chest, 0.4]; b[0] = s > 0 ? B.clavicleR : B.clavicleL; const up = unit([0, 1, s * 0.35]), side = unit([0, -0.35, s]); Q.lump(add(h.p, up, 0.1), [side, up, [1, 0, 0]], [U.wide, U.high, U.deep], b, rgb(U.ink), { exp: 3, n: 12, m: 6 }); for (let i = -2; i <= 2; i++) Q.along([0, 1].map((t) => ({ p: add(add(h.p, side, U.wide * 0.92), [i * U.deep * 0.36, -t * U.fringe - 0.1, 0]), n: side, bones: b })), { w: 0.22, t: 0.22, ink: rgb(U.fringeInk), sides: 5 }); }

  // ——— LOS BOLSOS ———
  const bag = profile.bag;
  if (bag) {
    const ink = rgb(pieceColor("bag", bag)), dark = shade(ink, -0.25), strap = shade(ink, -0.4), gold = rgb("#e2b33c");
    if (bag.id === "backpack") {
      const M = K.backpack, y = packTop(J, B) - M.high, back = [-1, 0, 1].reduce((v, k) => { const h = skin([axis[0], y + k * M.high * 0.6, 0], [-1, 0, 0]); return v + (h ? h.p[0] : -3) / 3; }, 0), gap = loose ? M.hairGap : M.gap, o = [back - gap - M.deep, y, 0], b = [B.chest, B.spine, 0.2], A = [[0, 0, 1], [0, 1, 0], [-1, 0, 0]];
      Q.lump(o, A, [M.wide, M.high, M.deep], b, (u, v, w) => (v > 0.42 ? dark : Math.abs(v - 0.42) < 0.12 ? strap : ink), { exp: 3.4, n: 20, m: 12, grow: (v) => 1 - 0.1 * smooth((v - 0.2) / 0.8) });
      Q.lump(add(o, [-M.deep * 0.92, -M.high * 0.36, 0]), A, [M.wide * 0.7, M.high * 0.42, M.deep * 0.42], b, (u, v) => (v > 0.45 ? strap : dark), { exp: 3.4 });
      Q.ball(add(o, [-M.deep * 0.99, M.high * 0.36, 0]), 0.42, b, gold);
      Q.along([-1, -0.4, 0.4, 1].map((k) => ({ p: add(o, [M.deep * 0.4, M.high * 0.94 + (1 - k * k) * 1.2, k * 1.2]), n: [1, 0, 0], bones: b })), { w: 0.3, t: 0.3, ink: strap });
      // las correas: de la mochila por encima del hombro, bajan por el pecho y vuelven a ella por debajo del brazo
      for (const s of [1, -1]) {
        const z = s * M.strapZ, yl = y - M.high * M.strapLow, ring = loop([axis[0], top - 0.6, z], [axis[0], low, z], M.lift, 72), over = ring.filter((q) => q.g > Math.PI && q.p[1] > y + M.high * 0.6), front = ring.filter((q) => q.g <= Math.PI && q.p[1] > yl), last = front.at(-1), a0 = Math.atan2(last.p[2], last.p[0] - axis[0]), a1 = s * M.strapEnd * RAD;
        const tail = Array.from({ length: 18 }, (_, i) => at(mix(a0, a1, (i + 1) / 18), yl - (i + 1) / 18 * 1.4, M.lift)).filter(Boolean), dip = (q, k) => ({ p: [back - gap - M.deep * 0.5, q.p[1] - k, q.p[2] * 0.8], n: q.n, bones: b }), line = [...over, ...front, ...tail]; level(line); soften(line, 2);
        Q.along([dip(line[0], 0.8), ...line, dip(line.at(-1), 0)], { w: M.strapHalf, t: M.strapThick, ink: strap, flat: true });
      }
    } else {
      const M = K[bag.id], place = (a, y, deep) => { const h = at(a, y, deep) || { p: [0, y, -6], bones: [B.hips] }; return h; };
      if (bag.id === "handbag") {
        // cuelga del puño cerrado: el asa pasa por la palma, a lo largo de los nudillos, y sus lados bajan por fuera de los dedos
        const H = TUNING.voxel.body.hand, turn = H.turnDeg * RAD, k = handK(J[B.handL], J[B.fingersL]), o = J[B.handL], b = [B.handL], x = [Math.cos(turn), 0, Math.sin(turn)], out = [Math.sin(turn), 0, -Math.cos(turn)], A = [x, [0, 1, 0], out];
        const r = M.barR, bar = add(add(o, [0, -1, 0], M.gripAlong * k), out, -(M.gripPalm * k + r)), c = add(bar, [0, -1, 0], M.handle + M.high * 0.9), side = M.barHalf;
        Q.lump(c, A, [M.wide, M.high, M.deep], b, (u, v) => (v > 0.35 ? dark : ink), { exp: 3.6, n: 14, grow: (v) => 1 - 0.16 * (v + 1) / 2 }); Q.ball(add(add(c, [0, 1, 0], M.high * 0.3), out, M.deep * 0.95), 0.4, b, gold);
        Q.along([[-0.9, 1], [-1, 0.45], [-1, 0.14], [-0.82, 0], [0, 0], [0.82, 0], [1, 0.14], [1, 0.45], [0.9, 1]].map(([u, v]) => ({ p: add(add(bar, x, u * side), [0, -1, 0], v * M.handle), n: out, bones: b })), { w: r, t: r, ink: strap });
      } else {
        const a = M.at * RAD, y = low + M.y, h = place(a, y, M.deep + 0.15), side = [-Math.sin(a), 0, Math.cos(a)], A = [side, [0, 1, 0], h.n || [0, 0, -1]], b = [B.hips, B.spine, 0.35];
        // cuelga POR FUERA de todo lo que tiene detrás —la cadera, el muslo, la panza—: su espalda toca lo que más sale, no el centro
        const near = shell([body], new Set([...core, B.thighR, B.thighL])), dot = (p) => p[0] * A[2][0] + p[2] * A[2][2]; let out = -99;
        for (const u of [-0.85, -0.4, 0, 0.4, 0.85]) for (const v of [-0.85, -0.3, 0.3, 0.85]) { const q = near(add([axis[0], y + v * M.high, 0], side, u * M.wide), A[2]); if (q) out = Math.max(out, dot(q.p)); }
        if (out > -99) h.p = add(h.p, A[2], Math.max(0, out + M.deep + 0.15 - dot(h.p)));
        // la correa pasa por donde hay hombro y por donde hay cadera, también en alguien delgado
        const half = (yy) => { const q = skin([axis[0], yy, 0], [0, 0, Math.sign(M.from) || -1]); return q ? Math.abs(q.p[2]) : 9; }, fit = (z, yy, edge) => Math.sign(z) * Math.min(Math.abs(z), half(yy) - edge);
        const ring = loop([axis[0], top - 0.7, fit(M.from, top - 1.6, 0.9)], [axis[0] + (M.ahead || 0), y + M.high * 0.6, bag.id === "tote" ? fit(M.to, low + 1, 0.3) : M.to], M.lift, 40); Q.along(ring, { w: M.strapHalf, t: 0.16, ink: strap, flat: true, closed: true });
        Q.lump(h.p, A, [M.wide, M.high, M.deep], b, (u, v, w) => (bag.id === "crossbody" ? (v > 0.02 && w > -0.2 ? dark : ink) : v > 0.78 ? dark : ink), { exp: 3.6, n: 16, m: 8, grow: bag.id === "tote" ? (v) => 0.92 + 0.08 * v : null });
        if (bag.id === "crossbody") Q.ball(add(h.p, A[2], M.deep), 0.42, b, gold);
        else for (const [u, v, r, hex] of [[-0.5, 0.2, 1, "#5d9c45"], [0.6, -0.3, 0.85, "#3f7a35"]]) Q.lump(add(add(add(h.p, A[2], M.deep * 0.98), side, u), [0, 1, 0], v), A, [r * 0.62, r, 0.16], b, rgb(hex), { exp: 2, n: 8, m: 4 });
      }
    }
  }
  // ——— LOS AUDÍFONOS: el arco pegado a la cabeza y al pelo hasta la bisagra, que entra en la copa; y una copa redonda en cada oreja ———
  if (wears(profile, "headphones") && skull) {
    const H = K.headphones, I = wearArt("headphones")?.inks || {}, ink = (k, d) => rgb(I[k] || d), black = ink("shell", "#15161b"), shine = ink("shine", "#4a4d58"), pad = ink("pad", "#b9b4ae"), ring = ink("ring", "#8d909b"), P = phonesOn(skull), b = [B.head], hug = shell([head, hair, hat].filter(Boolean), new Set([B.head, B.hairR, B.hairL, B.hairB]));
    const cupZ = {}; for (const s of [1, -1]) { const z = Math.max(...[[0, 0], [1.2, 0], [-1.2, 0], [0, 1.4], [0, -1.4]].map(([dx, dy]) => { const h = hug([P.x + dx, P.y + dy, 0], [0, 0, s]); return h ? h.far : 0; })), cz = Math.min(z, skull.h[2] + H.maxOut); cupZ[s] = cz;
      const o = [P.x, P.y, s * cz], ax = [0, 0, s], r = H.cup.r; Q.drum(o, ax, [[-0.9, r * 0.8, pad], [-0.1, r * 1.02, pad], [H.cup.pad, r, black], [H.cup.pad + 0.15, r * 1.06, black], [H.cup.deep, r * 1.02, black], [H.cup.deep + 0.35, r * 0.84, ring], [H.cup.deep + 0.42, r * 0.62, black], [H.cup.deep + 0.3, r * 0.56, black]], b, [pad, shine], 18); }
    const c = [P.x, P.y + 1, 0], n = 22, arc = Array.from({ length: n + 1 }, (_, i) => { const g = Math.PI * i / n, d = [0, Math.sin(g), Math.cos(g)], h = hug(c, d); return { r: h ? h.far : 6, g, d }; });
    for (let k = 0; k < H.band.smooth; k++) { const R = arc.map((q) => q.r); arc.forEach((q, i) => { q.r = Math.max(q.r, ((R[i - 1] ?? R[i]) + (R[i + 1] ?? R[i])) / 2); }); }
    arc.forEach((q, i) => { const e = Math.abs(Math.cos(q.g)), s = Math.cos(q.g) > 0 ? 1 : -1; q.r += H.band.out; if (e > 0.8) q.r = mix(q.r, (cupZ[s] + H.cup.pad * 0.6) / e, smooth((e - 0.86) / 0.12)); });
    const line = arc.map((q) => ({ p: add(c, q.d, q.r), n: q.d, bones: b, w: mix(H.band.half * 0.6, H.band.half, smooth(Math.sin(q.g) * 1.6)), ink: Math.abs(q.g - Math.PI / 2) < 0.5 ? shine : black })); Q.along(line, { t: H.band.thick, w: H.band.half, ink: black, sides: 8 });
  }
  return G.pts.length ? G.mesh() : null;
}

/** Hasta dónde sube la mochila: el pelo largo pasa por detrás de ella desde ahí para abajo (`hair.js`). */
export const packTop = (J, B) => J[B.neck][1] - K.backpack.belowNeck;

/** UNA TELA de `rows` filas de puntos [[x, y, z], ...bones]: dos caras, la de adentro más oscura, cerradas por el borde. */
function cloth(rows, thick, ink, folds) {
  const G = sculptor(), n = rows[0].length, deep = shade(ink, folds.deep ?? -0.22), tone = (r, i) => shade(ink, -0.16 * (1 - (folds.at(r, (i + 0.5) / (n - 1)))));
  const normal = (r, i) => { const a = sub(rows[r][Math.min(n - 1, i + 1)][0], rows[r][Math.max(0, i - 1)][0]), b = sub(rows[Math.min(rows.length - 1, r + 1)][i][0], rows[Math.max(0, r - 1)][i][0]), q = cross(b, a); return Math.hypot(...q) < 1e-6 ? [0, 1, 0] : unit(q); };
  const out = rows.map((R) => R.map(([p, ...b]) => G.point(p, ...b))), inn = rows.map((R, r) => R.map(([p, ...b], i) => G.point(add(p, normal(r, i), -thick), ...b)));
  for (let r = 0; r + 1 < rows.length; r++) for (let i = 0; i + 1 < n; i++) {
    G.face([out[r][i], out[r + 1][i], out[r + 1][i + 1], out[r][i + 1]], tone(r, i)); G.face([inn[r][i], inn[r][i + 1], inn[r + 1][i + 1], inn[r + 1][i]], deep);
  }
  const edge = (a, b, c, d) => { G.face([a, b, c, d], ink); G.face([d, c, b, a], ink); };
  const L = rows.length - 1;
  for (let i = 0; i < n - 1; i++) { edge(out[L][i], inn[L][i], inn[L][i + 1], out[L][i + 1]); edge(out[0][i], inn[0][i], inn[0][i + 1], out[0][i + 1]); }
  for (let r = 0; r < L; r++) for (const i of [0, n - 1]) edge(out[r][i], inn[r][i], inn[r + 1][i], out[r + 1][i]);
  return G.mesh();
}

/**
 * EL MANTO (`costumes.cape`): se posa sobre los hombros, de adelante hacia atrás y rodeando el cuello, y de ahí cae por la espalda hasta el ruedo.
 * Arriba termina antes de donde nace el brazo, y más abajo se abre por DETRÁS de él: los brazos se mueven libres y nunca lo atraviesan.
 */
export function sculptCape(carved, ink, B, C, under = []) {
  const J = carved.joints, bones = new Set(["hips", "spine", "chest", "clavicleR", "clavicleL", "thighR", "thighL"].map((k) => B[k])), arm = J[B.upperArmR], X = J[B.spine][0];
  const skin = shell([{ ...carved, indices: carved.indices.subarray(0, carved.trunk) }, ...under], bones), n = C.cols, m = C.rows, over = C.overRows, rows = [], chest = [B.chest];
  const wide = arm[2] - C.armGap, low = arm[1] - C.dropCells, back = arm[0] - C.behindArm;
  // sobre el hombro: rayos que giran de adelante-arriba a atrás; junto al cuello arrancan más atrás
  for (let r = 0; r < over; r++) rows.push(Array.from({ length: n + 1 }, (_, i) => {
    const z = mix(wide, -wide, i / n), f = mix(mix(C.neckDeg, C.frontDeg, smooth(clamp((Math.abs(z) - C.neckCells) / 1.6, 0, 1))), C.backDeg, r / over) * RAD, d = [Math.cos(f), Math.sin(f), 0], o = [X, low, z], q = skin(o, d);
    return [q ? add(q.p, d, C.lift) : add(o, d, C.dropCells), ...chest];
  }));
  const start = rows.at(-1).map(([p]) => p), far = start.map((p) => p[0]);
  for (let r = 1; r <= m; r++) {
    const t = r / m, half = mix(wide, C.hemHalf, smooth(clamp(t / C.openAt, 0, 1))), row = [];
    for (let i = 0; i <= n; i++) { const z = mix(half, -half, i / n), y = mix(start[i][1], C.hem, t), q = skin([X, y, z], [-1, 0, 0]); row.push({ y, z, x: q ? q.p[0] - C.lift : null, bones: q ? q.bones : null }); }
    // lo que pasa del costado del cuerpo sigue la línea de lo de adentro
    for (const dir of [1, -1]) for (let i = n >> 1; i >= 0 && i <= n; i += dir) if (row[i].x == null) { row[i].x = row[i - dir]?.x ?? back; row[i].bones = row[i - dir]?.bones ?? chest; }
    const even = row.map((q, i) => Math.min(...[-2, -1, 0, 1, 2].map((d) => row[clamp(i + d, 0, n)].x))); // el cuerpo es de cuadritos: la tela pasa por fuera del que más sale
    rows.push(row.map((q, i) => {
      const side = smooth(clamp((Math.abs(q.z) - wide + 1.2) / 1.2, 0, 1)), x = far[i] = Math.min(q.x, even[i], far[i] + C.cling, mix(q.x, Math.min(q.x, back), side));
      return [[x - C.fold * t * (0.5 + 0.5 * Math.cos((i / n) * TAU * C.folds)), q.y, q.z], ...q.bones];
    }));
  }
  return cloth(rows, C.thick, ink, { at: (r, f) => 1 - smooth(((r - over) / m) * 2.5) * (0.5 - 0.5 * Math.cos(f * TAU * C.folds)) });
}

/**
 * LA TOGA (`costumes.toga`), de la cintura al suelo: a diferencia del vestido no hace vuelo, cae derecha en pliegues hasta el ruedo y adelante se
 * levanta un poquito para que asomen los pies. Con su orilla (`trim`) y el cinto de cuerda amarrado, con las dos puntas colgando.
 * `top` es el alto de la cintura; envuelve lo que el cuerpo mida ahí.
 */
export function sculptToga(carved, top, inks, B, C) {
  const bones = new Set(["hips", "spine", "chest", "thighR", "thighL"].map((k) => B[k])), O = carved.joints[B.hips];
  const skin = shell([{ ...carved, indices: carved.indices.subarray(0, carved.trunk) }], bones), n = C.cols, m = C.rows;
  const dirs = Array.from({ length: n + 1 }, (_, i) => { const a = (i % n) / n * TAU; return [Math.cos(a), 0, Math.sin(a)]; });
  const reach = (y) => dirs.map((d) => skin([O[0], y, O[2]], d)?.far ?? null), r0 = reach(top).map((r) => (r ?? 3) + C.lift), hip = reach(top - C.hipCells).map((r, i) => Math.max(r0[i], (r ?? 0) + C.lift));
  const row = (t, grow = 0) => dirs.map((d, i) => {
    const hem = 1 / Math.hypot(d[0] / C.hemCells[0], d[2] / C.hemCells[1]), h = C.hipCells / (top - C.hem), k = t < h ? mix(r0[i], hip[i], smooth(t / h)) : mix(hip[i], Math.max(hip[i], hem), smooth((t - h) / (1 - h)));
    const r = k + grow - C.fold * smooth(t * 1.6) * (0.5 + 0.5 * Math.cos(i / n * TAU * C.folds)), y = mix(top, C.hem + C.toesCells * smooth((d[0] - 0.35) / 0.5), t);
    return [[O[0] + d[0] * r, y, O[2] + d[2] * r], B.hips];
  });
  const rows = Array.from({ length: m + 1 }, (_, j) => row(j / m)), tone = { at: (r, f) => 1 - smooth(r / m * 2) * (0.5 + 0.5 * Math.cos(f * TAU * C.folds)), deep: -0.1 }, flat = { at: () => 1, deep: -0.08 };
  const edge = 1 - C.trimCells / (top - C.hem), belt = (y, grow) => r0.map((r, i) => [[O[0] + dirs[i][0] * (r + grow), y, O[2] + dirs[i][2] * (r + grow)], B.hips]);
  const f = Math.round(n * C.knotAt), at = (i, y, out) => [O[0] + dirs[i][0] * (hip[i] + out), y, O[2] + dirs[i][2] * (hip[i] + out)];
  return [
    cloth(rows, C.thick, inks.robe, tone), cloth([row(edge, 0.25), row(1, 0.25)], C.thick, inks.trim, flat), cloth([belt(top + C.beltCells / 2, 0.3), belt(top - C.beltCells / 2, 0.35)], 0.3, inks.belt, flat),
    ...[0, 1].map((q) => cloth([top, top - C.tailCells[q]].map((y) => [f + q, f + q + 0.6].map((i) => [at(Math.floor(i), y, 0.55).map((v, k) => (k === 2 ? v - (i % 1) * 1.4 : v)), B.hips])), 0.3, inks.belt, flat)),
  ];
}

/** EL VELO (`costumes.veil`) alrededor del centro `c` de la cabeza: `rows` son [alto sobre la nuca o ángulo, radio, medio ángulo abierto al frente]. */
export function sculptVeil(c, nape, ink, V) {
  const rows = [], n = V.cols;
  const put = (y, r, open, deep, back = 0) => rows.push(Array.from({ length: n + 1 }, (_, i) => {
    const a = open * RAD + (TAU - 2 * open * RAD) * (1 - i / n), R = r + deep * (0.5 + 0.5 * Math.cos((i / n) * TAU * V.folds));
    return [[c[0] - back + R * Math.cos(a) * V.long, y, c[2] + R * Math.sin(a)], 0];
  }));
  for (let j = 0; j <= V.domeRows; j++) { const f = (j / V.domeRows) * V.domeDeg * RAD; put(c[1] + V.radiusCells * V.tallK * Math.cos(f), V.radiusCells * Math.sin(f), V.openDeg * Math.sqrt(clamp((f / RAD - V.faceDeg) / 26, 0, 1)), 0); }
  for (const [y, k, open, deep, back] of V.fall) put(nape + y, V.radiusCells * k, open, deep, back);
  return cloth(rows, V.thick, ink, { at: (r, f) => 1 - smooth((r - V.domeRows) / 3) * (0.5 - 0.5 * Math.cos(f * TAU * V.folds)) });
}
