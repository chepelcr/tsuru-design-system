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
export function belly(t, { fat }) { return fat * K.belly.cells * bump(t, K.belly.at, K.belly.spread); }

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
export const handK = (wrist, knuckles) => (wrist[1] - knuckles[1]) / K.hand.palm.at(-1)[0];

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
  const bare = []; // los brazos con el antebrazo descubierto
  let cuffed = false; // ¿lleva pantaloneta? (la canilla va más delgada, por dentro de la tela)
  const G = sculptor(), build = buildOf(profile), { fat, thin } = build, skinInk = rgb(profile.skin);
  const torso = rowsOf("torso"), hips = rowsOf("hips"), skirt = rowsOf("skirt"), neck = rowsOf("neck");
  const under = (c) => c.map((v) => v * TUNING.voxel.underK);

  /**
   * Un tubo vertical por las filas de `rows`. `shape(t, h, piel)` → { k: [ancho, fondo], front, back, up } deforma cada anillo; `bones(p, t)` →
   * [hueso, segundo, cuánto]. `cap`/`floor` cierran arriba y abajo con un domo de ese alto. `lip`: la orilla de la ropa sobre la piel.
   */
  function tube(id, rows, { nx, ny, exp, shape, bones, cap = 0, floor = 0, capInk = null, floorInk, lining = 0 }) {
    if (!rows.length) return;
    const bare = (q) => !!q.skin || isSkin(id, q.r), w = Math.max(...rows.map((q) => q.x1 - q.x0 + 1)), d = Math.max(...rows.map((q) => q.y1 - q.y0 + 1)); nx ??= Math.max(3, w); ny ??= Math.max(3, d);
    const O = outline(nx, ny, exp), n = rows.length, M = O.at.length, rings = [], inner = [];
    const mid = rows.map((q) => [(q.x0 + q.x1 + 1) / 2, (q.y0 + q.y1 + 1) / 2, (q.x1 - q.x0 + 1) / 2, (q.y1 - q.y0 + 1) / 2]);
    const soft = mid.map((m, i) => m.map((v, k) => (v * 2 + mid[Math.max(0, i - 1)][k] + mid[Math.min(n - 1, i + 1)][k]) / 4));
    const ring = (j, row, grow = 1, lift = 0) => {
      const a = soft[clamp(j - 1, 0, n - 1)], b = soft[clamp(j, 0, n - 1)], m = a.map((v, k) => (v + b[k]) / 2), t = j / n, skin = bare(rows[row]);
      const s = shape(t, m, skin), hx = m[2] * s.k[0] * grow, hy = m[3] * s.k[1] * grow;
      return O.at.map(([u, v]) => { const y = m[1] + v * hy + (v > 0 ? (s.front || 0) * v * (1 - 0.35 * u * u) : -(s.back || 0) * v * -1 * (1 - 0.3 * u * u)) * grow + (s.shift || 0), p = P(m[0] + u * hx + (s.side || 0), y, rows[0].r + j); p[1] += lift + (s.up?.(u, v) || 0); return G.point(p, ...bones(p, t)); });
    };
    const limb = /^(arm|leg)/.test(id);
    const colour = (i, q) => { if (q.ink) return q.ink; if (limb && bare(q)) return skinInk; const [dir, k] = O.side[i], w0 = q.x1 - q.x0 + 1, d0 = q.y1 - q.y0 + 1; return dir > 1 ? ink(id, q.x0 + Math.floor((k + 0.5) / nx * w0), dir === 2 ? q.y1 : q.y0, q.r, dir) : ink(id, dir ? q.x1 : q.x0, q.y0 + Math.floor((k + 0.5) / ny * d0), q.r, dir); };
    const band = (A, C, q) => { for (let i = 0; i < M; i++) { const e = (i + 1) % M; G.face([A[i], C[i], C[e], A[e]], colour(i, q)); } };
    const dome = (R, j, row, high, ink1) => {
      let last = R; const N = K.domeRings;
      for (let c = 1; c <= N; c++) { const a = c / N * Math.PI / 2; if (c === N) { const g = [0, 0, 0]; for (const i of last) for (let k = 0; k < 3; k++) g[k] += G.pts[i].p[k] / M; g[1] += high * (1 - Math.sin((N - 1) / N * Math.PI / 2)); const tip = G.point(g, ...bones(g, j / n)); for (let i = 0; i < M; i++) { const e = (i + 1) % M; G.face(high > 0 ? [tip, last[i], last[e]] : [tip, last[e], last[i]], ink1 || colour(i, rows[row])); } }
        else { const next = ring(j, row, Math.cos(a), high * Math.sin(a)); if (high > 0) for (let i = 0; i < M; i++) { const e = (i + 1) % M; G.face([next[i], last[i], last[e], next[e]], ink1 || colour(i, rows[row])); } else for (let i = 0; i < M; i++) { const e = (i + 1) % M; G.face([last[i], next[i], next[e], last[e]], ink1 || colour(i, rows[row])); } last = next; } }
    };
    if (lining) for (let j = 0; j <= n; j++) inner.push(ring(j, Math.min(n - 1, j), 1 - lining));
    let top = ring(0, 0); if (cap) dome(top, 0, 0, cap, capInk);
    for (let j = 0; j < n; j++) {
      const edge = j + 1 < n && bare(rows[j]) !== bare(rows[j + 1]), low = ring(j + 1, j);
      band(top, low, rows[j]); top = low;
      if (edge) { const next = ring(j + 1, j + 1); band(low, next, rows[bare(rows[j]) ? j + 1 : j]); top = next; }
    }
    if (floor) dome(top, n, n - 1, -floor, floorInk !== undefined ? floorInk : under(ink(id, Math.round((rows[n - 1].x0 + rows[n - 1].x1) / 2), rows[n - 1].y0, rows[n - 1].r, 2)));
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

  // ——— EL TORSO: del pecho a la cadera baja parejo; en cuadritos, una cintura que se mete medio cuadrito se ve como un hueco ———
  const T = K.torso, half = torso.length ? Math.max(...torso.map((q) => (q.x1 - q.x0 + 1) / 2)) : 6;
  tube("torso", torso, {
    exp: T.exp, cap: T.capCells, floor: 0.35, floorInk: null, // la tapa de abajo, de la misma tela: del color de la piel se leía como una rendija
    shape: (t) => ({ k: [curve(T.width, t) * (1 + fat * T.fatK * bump(t, 0.68, 0.42)), curve(T.depth, t)], front: belly(t, build) + T.chest * bump(t, 0.27, 0.24), back: fat * 0.3 * bump(t, 0.4, 0.4) }),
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
  if (hips.length) tube("hips", reach(hips, 1, 0), { exp: H.exp, floor: H.crotch, floorInk: null, shape: (t) => ({ k: [curve(H.width, t) * (1 + 0.05 * fat) * (t ? 1 : H.tuck), H.depth * (t ? 1 : H.tuck)], front: belly(1, build) * (t ? 0.8 : 0.4) * (1 - t), back: (H.glute + 0.35 * fat - 0.25 * thin) * bump(t, 0.6, 0.7) }), bones: () => [B.hips] });

  for (const [s, sign] of [["R", 1], ["L", -1]]) {
    const b = (n) => B[n + s], j = (n) => J[b(n)];
    // ——— LA PIERNA: dos cajas rectas que se traslapan `kneeCells` en la rodilla, el muslo hasta dentro de la cadera y la canilla hasta
    // dentro del zapato. Cada una va entera en su hueso: dobladas, encajan en esquina y ninguna se angosta. La canilla
    // va un pelo más delgada: con los mismos puntos que el muslo, `pixelate` las pegaba y al doblarse quedaba un triángulo entre las dos ———
    const leg = rowsOf(`leg${s}`), L = K.leg;
    if (leg.length) {
      const hip = j("thigh")[1], knee = j("shin")[1], ankle = j("foot")[1], Y = (r) => P(0, 0, r)[1], rows = reach(leg, 1, 1), e = L.kneeCells - 0.01;
      const box = (part, bones, more, own = 1) => tube(`leg${s}`, part, { exp: L.exp, nx: 4, ny: 4, cap: 0.1, floorInk: null, ...more, bones, shape: (t, m, skin) => { const k = (skin ? L.skin : L.cloth) * (1 + fat * 0.1) * own, min = (v) => Math.max(k, L.minHalf * own / v); return { k: [min(m[2]), min(m[3])] }; } });
      // (bajo la falda el muslo no se arma: al dar el paso la atravesaba y la pierna salía por encima de la tela)
      // con falda hasta la rodilla o más sólo se arma lo que asoma por el ruedo: el muslo y la rodilla, al doblarse, atravesaban la tela
      const hem = skirt.length ? Y(skirt.at(-1).r) - 1 : Infinity, covered = knee - hem > 0.5;
      // LA PANTALONETA ES UNA SOLA TELA, la del muslo, cortada recta: con su última fila en la canilla, al doblar la rodilla quedaban dos ruedos en pico
      const id = `leg${s}`, cuff = !isSkin(id, rows[1].r) && rows.find((q) => isSkin(id, q.r)), shorts = !covered && cuff && Math.abs(Y(cuff.r) - knee) < 2.5 ? Y(cuff.r) : null;
      if (shorts !== null) cuffed = true;
      // EL MUSLO DEL VESTIDO, de su misma tela y dentro de ella: sentada es lo que une la cadera con la rodilla; sin él, de lado eran dos piezas sueltas
      if (covered) {
        const lap = [], first = rows[0], from = first.r - Math.round(hip - Y(first.r));
        for (let r = from; Y(r) > knee + e - 1 + 0.01; r++) { const q = skirt[clamp(r - skirt[0].r, 0, skirt.length - 1)]; lap.push({ ...first, r, ink: ink("skirt", Math.round((q.x0 + q.x1) / 2), q.y1, q.r, 2) }); }
        box(lap, () => [b("thigh")], { cap: 0.5, floor: 0.1 });
      } else box(rows.filter((q) => Y(q.r) > (shorts === null ? knee - e : shorts + 0.01)), () => [b("thigh")], { cap: 0.5, floor: 0.1 });
      box(rows.filter((q) => Y(q.r) - 1 < (covered ? hem + 0.3 : knee + e)).map((q) => (shorts === null ? q : { ...q, skin: true })), (p) => [b("shin"), b("foot"), bend(p[1], ankle, 0.9)], {}, 0.996);
    }
    // ——— EL BRAZO: el hombro es una bola alrededor de su articulación, así levante el brazo como lo levante sigue dentro del torso ———
    const arm = rowsOf(`arm${s}`).filter((q) => P(0, 0, q.r)[1] > j("hand")[1] + 0.01), A = K.arm;
    if (arm.length) {
      const top = j("upperArm")[1], elbow = j("lowerArm")[1], wrist = j("hand")[1], Y = (r) => P(0, 0, r)[1], rows = arm.filter((q) => Y(q.r) <= top + 0.01), big = 1 + A.fatK * fat - A.thinK * thin, long = Y(rows[0].r) - wrist;
      tube(`arm${s}`, rows, { exp: 2.15, nx: 3, ny: 3, cap: A.half * big * curve(A.cloth, 0), shape: (t, m, skin) => { const y = Y(rows[0].r) - t * long, q = y > elbow ? 1 - (y - elbow) / (top - elbow) : 1 + (elbow - y) / (elbow - wrist), h = A.half * big * curve(skin ? A.skin : A.cloth, q), loose = skin ? 0 : Math.max(0, Math.min(1.2, Math.max(m[2], m[3]) - 1)) * 0.5; return { k: [(h + loose) / m[2], (h + loose) / m[3]], side: (sign > 0 ? 1 : -1) * A.tuckCells * mix(1, 0.6, smooth(q)) }; },
        bones: (p) => { const y = p[1]; if (y > top - 0.4) return [b("upperArm"), b("clavicle"), 0.12 * smooth((y - top + 0.4) / 1.4)]; if (y > (elbow + wrist) / 2) return [b("upperArm"), b("lowerArm"), bend(y, elbow, K.bandCells)]; return [b("lowerArm"), b("hand"), bend(y, wrist, 0.8)]; } });
      if (isSkin(`arm${s}`, arm.at(-1).r)) bare.push(s);
      hand(s, sign, isSkin(`arm${s}`, rowsOf(`arm${s}`).at(-1).r) ? skinInk : ink(`arm${s}`, rowsOf(`arm${s}`).at(-1).x0, rowsOf(`arm${s}`).at(-1).y1, rowsOf(`arm${s}`).at(-1).r, 2), 1 + 0.16 * fat - 0.06 * thin);
    }
    shoe(s, sign);
  }
  // ——— LA FALDA: cuelga de la cadera y las piernas la empujan al andar ———
  if (skirt.length) {
    const S = K.skirt;
    const long = J[B.shinR][1] - P(0, 0, skirt.at(-1).r)[1] + 1 > S.longCells; // (larga: atrás se abre, y el talón del paso no la atraviesa)
    tube("skirt", skirt, { exp: S.exp, shape: (t) => ({ k: [1 + 0.04 * fat, 1], front: belly(1, build) * (1 - 0.6 * t), back: (0.4 + 0.6 * fat) * bump(t, 0.25, 0.4) + S.trainCells * (long ? 1 : 0.55) * t * t }), bones: () => [B.skirtFore] });   // (qué hueso lleva cada cuadrito, `skirtBones`)
  }

  /** LA MANO: palma, cuatro dedos de dos falanges y el pulgar, colgando de la muñeca con la palma hacia el cuerpo. */
  function hand(s, sign, c, size) {
    const h = B[`hand${s}`], o = J[h], k = K.hand.k * size, ct = Math.cos(HAND_TURN), st = Math.sin(HAND_TURN);
    // colgando, el pulgar mira adelante y hacia el cuerpo, no de frente
    const at = (x, y, z) => [o[0] + (x * ct + z * st) * k, o[1] - y * k, o[2] + sign * (z * ct - x * st) * k], O = outline(3, 2, 9), M = O.at.length;
    const loop = (cx, y, cz, hx, hz, ax, b1, b2, w2, dir) => O.at.map(([u, v]) => { const [px, pz] = [u * hx, v * hz]; return G.point(at(cx + px * ax[0] + 0, y + px * ax[1], cz + pz), b1, b2, w2, dir); });
    const flip = sign > 0, wrap = (A, C, ink1 = c) => { for (let i = 0; i < A.length; i++) { const e = (i + 1) % A.length; G.face(flip ? [A[i], C[i], C[e], A[e]] : [A[i], A[e], C[e], C[i]], ink1); } };
    const shut = (A, p, b1) => { const t = G.point(p, b1); for (let i = 0; i < A.length; i++) { const e = (i + 1) % A.length; G.face(flip ? [A[i], t, A[e]] : [A[i], A[e], t], c); } };
    // LA MUÑECA: una bola que entra en la manga, para que al doblar la mano no quede un hueco entre ella y el antebrazo
    const X = [1, 0], fore = B[`lowerArm${s}`]; let R = null;
    for (const [y, hx, hz] of K.hand.wrist) { const next = loop(0, y, 0, hx, hz, X, h, fore, 0.45); if (R) wrap(R, next); else { const t = G.point(at(0, y - 0.12, 0), h, fore, 0.45); for (let i = 0; i < next.length; i++) { const e = (i + 1) % next.length; G.face(flip ? [t, next[i], next[e]] : [t, next[e], next[i]], c); } } R = next; }
    for (const [y, hx, hz] of K.hand.palm) { const next = loop(0.04, y, 0, hx, hz, X, h, h, 0); wrap(R, next); R = next; }
    shut(R, at(0.04, K.hand.palm.at(-1)[0] + 0.02, 0), h); // (plana: en punta, dejaba un cubito en los nudillos)
    // los dedos: nudillo, media falange y punta redonda
    const tube5 = (from, dir, len, r, b1, b2) => {
      const n = 5, side = Math.abs(dir[2]) > 0.8 ? [1, 0, 0] : [0, 0, 1], u = [dir[1] * side[2] - dir[2] * side[1], dir[2] * side[0] - dir[0] * side[2], dir[0] * side[1] - dir[1] * side[0]], v = [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]];
      const circle = (d, rr, w2) => Array.from({ length: n }, (_, i) => { const a = i / n * Math.PI * 2, q = [0, 1, 2].map((e) => from[e] + dir[e] * d + (u[e] * Math.cos(a) + v[e] * Math.sin(a)) * rr); return G.point(at(...q), b1, b2, w2); });
      let A = circle(0, r, 0);
      for (const [d, rr, w2] of [[len * 0.5, r, 0.5], [len * 0.85, r * 0.92, 1]]) { const C = circle(d, rr, w2); for (let i = 0; i < n; i++) { const e = (i + 1) % n; G.face(flip ? [A[i], C[i], C[e], A[e]] : [A[i], A[e], C[e], C[i]], c); } A = C; }
      const t = G.point(at(...[0, 1, 2].map((e) => from[e] + dir[e] * (len + r * 0.35))), b2); for (let i = 0; i < n; i++) { const e = (i + 1) % n; G.face(flip ? [A[i], t, A[e]] : [A[i], A[e], t], c); }
    };
    // (los cuatro dedos se arman después, del ancho exacto de la palma: `slimArms → fingersOf`)
    const TH = K.hand.thumb; tube5(TH.from, TH.dir, TH.len, TH.r, B[`thumb${s}`], B[`thumb${s}`]);
for (const f of ["index", "fingers"]) { const end = K.hand.palm.at(-1)[0], x = f === "index" ? 0.67 : -0.2; J[B[f + s]] = at(x, end, 0); J[B[`${f}Tip${s}`]] = at(x, end + K.hand.fingerCells / 2, 0); }
    J[B[`thumb${s}`]] = at(...TH.from);
  }

  /** EL ZAPATO, a lo largo: talón, empeine y una puntera cuadrada que se dobla con los dedos del pie. */
  function shoe(s, sign) {
    const rows = rowsOf(`shoe${s}`); if (!rows.length) { J[B[`toe${s}`]] = [...J[B[`foot${s}`]]]; return; }
    const F = K.shoe, kind = profile.shoes?.id, thong = kind === "flipflops", open = thong || kind === "sandals", id = `leg${s}`, x0 = Math.min(...rows.map((q) => q.x0)), x1 = Math.max(...rows.map((q) => q.x1)), y0 = Math.min(...rows.map((q) => q.y0)), y1 = Math.max(...rows.map((q) => q.y1)), r0 = rows[0].r, r1 = rows.at(-1).r, high = r1 - r0 + 1;
    const nx = 6, ny = 3, O = outline(nx, ny, F.exp, 7), len = y1 - y0 + 1 + F.heel + F.ahead, foot = B[`foot${s}`], toe = B[`toe${s}`], cuts = [...F.cuts, ...(F.more[profile.shoes?.id] || [])].sort((a, b) => a - b), N = cuts.length - 1, cz = mix((x0 + x1 + 1) / 2, W / 2 - J[foot][2], open ? 1 : 0.6), hz = (x1 - x0 + 1) / 2 * (open ? F.bareWideK : 1), wide = (1 + 0.06 * fat - 0.08 * thin);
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
    // (los dedos y la V de la sandalia van pintados en los cuadritos: `voxel.js → toesOf`)
  }

  return { ...G.mesh(), cuffed, bare, skinInk, handSize: 1 + K.hand.fatK * fat - 0.06 * thin };
}

/**
 * QUÉ HUESO LLEVA CADA CUADRITO DE LA FALDA, por su altura: de la cadera para arriba, la cadera; hasta la rodilla, el muslo de la falda; y de ahí
 * al ruedo, su punta. En filas enteras, que es lo que deja doblarla en escuadra sobre un asiento. Al medio van los dos lados a la par.
 */
export function skirtBones(J, B) {
  const own = new Set([B.skirtFore, B.skirtAft, B.skirtForeTip, B.skirtAftTip]), hip = J[B.thighR][1] - 0.01, knee = J[B.shinR][1] + 0.5;
  const at = (x, y, b) => {
    if (!own.has(b)) return null;
    if (y > hip) return { b1: B.hips, b2: B.hips, w: 0 };
    const tip = y > knee ? "" : "Tip", d = x - J[B.shinR][0], [s, o] = d > 0 ? ["Fore", "Aft"] : ["Aft", "Fore"];
    return { b1: B[`skirt${s}${tip}`], b2: B[`skirt${o}${tip}`], w: Math.round(127 * (1 - smooth(Math.abs(d) / K.skirt.midCells))) };
  };
  /** En los dos dobleces la tela lleva revés: sentada, sus lados quedan mirando para adentro, y se veía a través. */
  const line = (m) => {
    if (!m.skin.some((b) => own.has(b))) return m;
    const part = (i) => (!own.has(m.skin[i]) ? 0 : m.skin[i] === B.skirtFore || m.skin[i] === B.skirtAft ? 1 : 2), I = m.indices, lining = [];
    for (let t = 0; t < I.length; t += 3) { const [a, b, c] = [I[t], I[t + 1], I[t + 2]], q = part(a); if (part(b) !== q || part(c) !== q) lining.push(a, c, b); }
    return { ...m, indices: Uint32Array.from([...I, ...lining]) };
  };
  return { at, line };
}

/** LOS DEDOS: cuatro bloques iguales que nacen del borde de la palma `q` ([x0, x1, z0, z1] a la altura `y`), con su ancho y su grueso, y dos falanges
 *  cada uno. La orilla de arriba va con la mano, así que al cerrarla no se despegan. */
function fingersOf(m, s, B, q, y, len, ink) {
  const n = 4, w = (q[1] - q[0]) / n, gap = K.hand.fingerGapCells / 2, mid = (q[2] + q[3]) / 2, half = (q[3] - q[2]) / 2, out = { p: [], n: [], c: [], s: [], s2: [], w: [], i: [] }, h = B[`hand${s}`];
  for (let f = 0; f < n; f++) {
    // (el índice es el de adelante y tiene sus huesos)
    const x0 = q[0] + w * f + (f ? gap : 0), x1 = q[0] + w * (f + 1) - (f < n - 1 ? gap : 0), id = f === n - 1 ? "index" : "fingers", b1 = B[id + s], b2 = B[`${id}Tip${s}`];
    const rings = [[y, 1, h, h, 0], [y - len / 2, 1 - (1 - K.hand.tipK) / 2, b1, b2, 127], [y - len, K.hand.tipK, b2, b2, 0]].map(([yy, k, a, b, wt]) => [[x0, mid - half * k], [x1, mid - half * k], [x1, mid + half * k], [x0, mid + half * k]].map(([x, z]) => ({ v: [x, yy, z], a, b, wt })));
    const face = (Q, N) => { const e = out.p.length / 3; for (const r of Q) { out.p.push(...r.v); out.n.push(...N); out.c.push(...ink); out.s.push(r.a); out.s2.push(r.b); out.w.push(r.wt); } out.i.push(e, e + 1, e + 2, e, e + 2, e + 3); };
    for (const [A, C] of [[rings[0], rings[1]], [rings[1], rings[2]]]) for (const [i, j, N] of [[0, 1, [0, 0, -1]], [1, 2, [1, 0, 0]], [2, 3, [0, 0, 1]], [3, 0, [-1, 0, 0]]]) face([A[i], A[j], C[j], C[i]], N);
    face([rings[2][0], rings[2][1], rings[2][2], rings[2][3]], [0, -1, 0]);
  }
  const at = m.positions.length / 3, join = (T, a, b) => { const o = new T(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
  return { ...m, positions: join(Float32Array, m.positions, out.p), normals: join(Float32Array, m.normals, out.n), colors: join(Float32Array, m.colors, out.c), skin: join(Uint8Array, m.skin, out.s), skin2: join(Uint8Array, m.skin2, out.s2), blend: join(Uint8Array, m.blend, out.w), indices: join(Uint32Array, m.indices, out.i.map((v) => v + at)) };
}

/** EL BRAZO DESCUBIERTO, DEL ANCHO DE LA MANO: el brazo se arma en cuadritos enteros y la mano en medios, así que en la muñeca quedaba un
 *  escalón. Cada lado del brazo se corre hasta el de la mano, entero, con su manga corta. Una manga larga sí es más ancha: es tela. */
export function slimArms(m, bare, B, rest, skin, size) {
  const cloth = (i) => { const C = m.colors; return Math.abs(C[i * 3] - skin[0]) + Math.abs(C[i * 3 + 1] - skin[1]) + Math.abs(C[i * 3 + 2] - skin[2]) > 0.02; };
  // bajo una manga larga, la muñeca va por dentro de la tela: al ras, se le salía un cuadrito
  for (const s of ["R", "L"]) if (!bare.includes(s)) {
    const O = rest[B[`hand${s}`]], Q = m.positions, arm = [B[`lowerArm${s}`], B[`hand${s}`]], own = (i) => arm.includes(m.skin[i]);
    let hem = 99; for (let i = 0; i < m.skin.length; i++) if (own(i) && cloth(i)) hem = Math.min(hem, Q[i * 3 + 1]);
    for (let i = 0; i < m.skin.length; i++) if (own(i) && !cloth(i) && Q[i * 3 + 1] > hem + 0.01) for (const k of [0, 2]) Q[i * 3 + k] += (O[k] - Q[i * 3 + k]) * 0.4;
  }
  // LA MANO, de su grueso exacto (`hand.thickCells`): los cubitos sólo saben de medias celdas, y según dónde caía el brazo salía más gorda
  for (const s of ["R", "L"]) {
    const h = B[`hand${s}`], Q = m.positions, y0 = rest[h][1] - 0.1; let a = 99, b = -99, f0 = 99, f1 = -99; for (let i = 0; i < m.skin.length; i++) if (m.skin[i] === h && Q[i * 3 + 1] < y0) { f0 = Math.min(f0, Q[i * 3]); f1 = Math.max(f1, Q[i * 3]); a = Math.min(a, Q[i * 3 + 2]); b = Math.max(b, Q[i * 3 + 2]); }
    if (b <= a) continue; const c = (a + b) / 2, k = Math.min(1, K.hand.thickCells * size / (b - a)), cx = (f0 + f1) / 2, kx = K.hand.wideCells * size / (f1 - f0), all = ["hand", "thumb", "index", "indexTip", "fingers", "fingersTip"].map((n) => B[n + s]);
    for (let i = 0; i < m.skin.length; i++) if (all.includes(m.skin[i]) && !cloth(i)) Q[i * 3] = cx + (Q[i * 3] - cx) * kx;
    for (let i = 0; i < m.skin.length; i++) if (m.skin[i] === h && !cloth(i)) Q[i * 3 + 2] = c + (Q[i * 3 + 2] - c) * k;
    // …y el pulgar, al centro del canto
    let t0 = 99, t1 = -99; for (let i = 0; i < m.skin.length; i++) if (m.skin[i] === B[`thumb${s}`]) { t0 = Math.min(t0, Q[i * 3 + 2]); t1 = Math.max(t1, Q[i * 3 + 2]); }
    for (let i = 0; i < m.skin.length; i++) if (m.skin[i] === B[`thumb${s}`]) Q[i * 3 + 2] += c - (t0 + t1) / 2;
  }
  const P = m.positions, span = (ids, top = 99) => { const q = [99, -99, 99, -99]; for (let i = 0; i < m.skin.length; i++) if (ids.includes(m.skin[i]) && P[i * 3 + 1] < top) { const x = P[i * 3], z = P[i * 3 + 2]; q[0] = Math.min(q[0], x); q[1] = Math.max(q[1], x); q[2] = Math.min(q[2], z); q[3] = Math.max(q[3], z); } return q; };
  for (const s of ["R", "L"]) {
    const slack = bare.includes(s) ? 0 : K.arm.sleeveCells, fore = span([B[`lowerArm${s}`]]), wrist = rest[B[`hand${s}`]][1] - 0.1, palm = span([B[`hand${s}`]], wrist), cx = (fore[0] + fore[1]) / 2, cz = (fore[2] + fore[3]) / 2; if (palm[0] > palm[1]) continue;
    const by = palm.map((v, k) => v - fore[k] + (k < 2 ? 0 : k === 2 ? -slack : slack)); // (la manga larga, un poquito más ancha que la mano: es tela)
    for (let i = 0; i < m.skin.length; i++) if (m.skin[i] === B[`upperArm${s}`] || m.skin[i] === B[`lowerArm${s}`]) { const x = P[i * 3], z = P[i * 3 + 2]; P[i * 3] += x < cx ? by[0] : x > cx ? by[1] : 0; P[i * 3 + 2] += z < cz ? by[2] : z > cz ? by[3] : 0; }
      else if (m.skin[i] === B[`hand${s}`] && P[i * 3 + 1] > wrist) for (const k of [0, 2]) { const e = cloth(i) && k ? slack : 0; P[i * 3 + k] = clamp(P[i * 3 + k], palm[k] - e, palm[k + 1] + e); } // (la última fila del antebrazo ya va con la mano)
  }
  for (const s of ["R", "L"]) {
    const h = B[`hand${s}`], Q = m.positions, q = [99, -99, 99, -99], y0 = rest[h][1] - 0.1; let low = 99, ink = null;
    for (let i = 0; i < m.skin.length; i++) if (m.skin[i] === h && Q[i * 3 + 1] < y0) { q[0] = Math.min(q[0], Q[i * 3]); q[1] = Math.max(q[1], Q[i * 3]); q[2] = Math.min(q[2], Q[i * 3 + 2]); q[3] = Math.max(q[3], Q[i * 3 + 2]); if (Q[i * 3 + 1] < low) { low = Q[i * 3 + 1]; ink = [...m.colors.slice(i * 3, i * 3 + 3)]; } }
    if (!ink) continue;
    for (const f of ["index", "fingers", "indexTip", "fingersTip"]) rest[B[f + s]] = [(q[0] + q[1]) / 2, low - (/Tip/.test(f) ? K.hand.fingerCells * size / 2 : 0), (q[2] + q[3]) / 2];
    m = fingersOf(m, s, B, q, low, K.hand.fingerCells * size, ink);
  }
  return m;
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
