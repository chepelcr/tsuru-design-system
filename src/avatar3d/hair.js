// hair.js — EL PELO, DE MECHONES: cada uno nace de la coronilla, baja pegado al cráneo y, donde el cráneo se acaba, CAE sobre
// el cuello, los hombros y la espalda de esa persona (con su ropa y su contextura), sin meterse en ellos.
//
// La persona se talla SIN pelo (`voxel.js`) y esto se le pone encima, así que debajo siempre hay cráneo. Un peinado es data
// (`tuning.json → voxel.hair.styles`): hasta qué altura llega el pelo según hacia dónde cae, su volumen, sus ondas y sus rizos. Lo que
// cuelga va en tres cadenas de dos huesos (atrás, derecha, izquierda) que `gait.js → swayHair` mece.
// Marco: X adelante, Y arriba, Z a la derecha de la persona, en celdas. Puro: sin DOM ni three.js.
import TUNING from "./tuning.json";
import { rgb } from "./mesh.js";
import { sculptor, clamp, mix, smooth, bump, curve } from "./body.js";

const K = TUNING.voxel.hair, TAU = Math.PI * 2, RAD = Math.PI / 180;
const hash = (n) => { const v = Math.sin(n * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };
const mul = (c, k) => (k > 0 ? c.map((v) => v + (1 - v) * k) : c.map((v) => v * (1 + k)));

/** Hasta dónde sale el cuerpo alrededor del cuello, por altura y por rumbo: sobre eso descansa el pelo. */
function obstacle(meshes, bones, axis, top) {
  const N = 40, R = new Map();
  for (const m of meshes) for (let i = 0; i < m.skin.length; i++) {
    const y = m.positions[i * 3 + 1]; if (y > top || !bones.has(m.skin[i])) continue;
    const x = m.positions[i * 3] - axis[0], z = m.positions[i * 3 + 2] - axis[1], r = Math.hypot(x, z), row = Math.floor(y), a = Math.floor((Math.atan2(z, x) / TAU + 1) * N);
    for (let v = row - 1; v <= row + 1; v++) { let q = R.get(v); if (!q) R.set(v, q = new Float32Array(N)); for (let d = -1; d <= 1; d++) { const k = (a + d + N) % N; if (r > q[k]) q[k] = r; } }
  }
  return (a, y) => { const u = (a / TAU + 2) * N - 0.5, k = Math.floor(u), f = u - k, at = (row) => { const q = R.get(row); return q ? q[k % N] * (1 - f) + q[(k + 1) % N] * f : 0; }, v = y - 0.5, r0 = Math.floor(v); return mix(at(r0), at(r0 + 1), v - r0); };
}

/**
 * El pelo de `profile`. `skull` { c, h }: centro y medios largos del cráneo; `chin`, `crown`: sus alturas; `cover(y, x)`: cuánto lo aprieta lo que
 * lleva puesto en la cabeza a esa altura (0 nada, 1 del todo). Pone los huesos del pelo en `joints` y devuelve la malla, o null sin pelo.
 */
export function sculptHair({ profile, skull, chin, crown, cover, hatted = false, tuckTo = null, packed = null, joints: J, B, body = [], exp }) {
  const chains = [["hairB", "hairTipB"], ["hairR", "hairTipR"], ["hairL", "hairTipL"]];
  for (const b of chains.flat()) J[B[b]] = [...J[B.head]];
  const Y = K.styles[profile.hair?.style]; if (!Y) return null;
  const G = sculptor(), { c, h } = skull, high = crown - chin, rowY = (t) => crown - t * high, base = rgb(profile.hair.color), skin = rgb(profile.skin);
  const ink = Y.fade ? base.map((v, i) => mix(v, skin[i], Y.fade)) : base, dark = mul(ink, K.shade), axis = [c[0], c[2]];
  const solid = new Set(["chest", "spine", "neck", "clavicleR", "clavicleL", "upperArmR", "upperArmL"].map((b) => B[b]));
  const out = obstacle(body, solid, axis, chin + 2);
  // el cráneo en una dirección: la superelipse de `heads.js`
  const onSkull = (d) => { const t = (Math.abs(d[0] / h[0]) ** exp + Math.abs(d[1] / h[1]) ** exp + Math.abs(d[2] / h[2]) ** exp) ** (-1 / exp); return d.map((v, k) => c[k] + v * t); };
  const outward = (p) => { const n = p.map((v, k) => { const u = (v - c[k]) / h[k]; return Math.abs(u) ** (exp - 1) * Math.sign(u) / h[k]; }), l = Math.hypot(...n) || 1; return n.map((v) => v / l); };
  const ct = Math.cos(K.tiltDeg * RAD), st = Math.sin(K.tiltDeg * RAD);
  const dirOf = (a, f) => { const s = Math.sin(f), x = s * Math.cos(a), y = Math.cos(f); return [x * ct - y * st, x * st + y * ct, s * Math.sin(a)]; };

  // LAS CADENAS: dónde se dobla lo que cuelga. El hueso de cada una nace a la altura de las orejas y el de la punta, a media caída
  const pivotY = rowY(Y.braids ? Y.braids.from : K.pivotAt), lowest = [180, 90, -90].map((g) => rowY(Y.braids && g !== 180 ? Y.braids.to : curve(Y.ends, Math.abs(g))));
  const seat = [[c[0] - h[0], c[2]], [c[0] - 1, c[2] + h[2]], [c[0] - 1, c[2] - h[2]]];
  chains.forEach(([a, b], i) => { const low = Math.min(pivotY - 1, lowest[i]); J[B[a]] = [seat[i][0], pivotY, seat[i][1]]; J[B[b]] = [seat[i][0], mix(pivotY, low, 0.5), seat[i][1]]; });
  const bonesAt = (p, a, chain = null) => {
    if (packed != null && chain == null && tucked(a) > 0.3 && p[1] < chin + 2.2 && Y.loose) return [B.chest, B.head, smooth((p[1] - packed) / Math.max(1, chin + 2.2 - packed))];
    if (!(Y.loose || chain != null) || p[1] >= pivotY) return [B.head, B.head, 0];
    const i = chain ?? (Math.abs(a) > K.backFrom * RAD ? 0 : a > 0 ? 1 : 2), [h1, h2] = chains[i], y2 = J[B[h2]][1], k1 = smooth((pivotY - p[1]) / Math.max(1, (pivotY - y2) * 0.8)), k2 = smooth((y2 + 1.5 - p[1]) / 3);
    return k2 > 0 ? [B[h1], B[h2], k2] : [B.head, B[h1], k1];
  };

  // EL PEINADO DE TRENZAS: la raya al medio atrás, y todo lo de los lados y la nuca se recoge hacia donde nace la trenza de su lado
  const gatherTo = (a, y) => { const T = Y.braids, d = Math.abs(a) / RAD; if (!T || d < T.pullFrom) return a; const t = clamp((crown - y) / (crown - rowY(T.from)), 0, 1); return mix(a, Math.sign(a) * (T.a0 + (d - T.a0) * T.knot) * RAD, smooth(t ** T.late)); };

  // CON MOCHILA, el pelo de atrás baja por el cráneo hasta la nuca y sigue pegado a la espalda: la mochila va encima de él
  const tucked = (a) => (packed == null || !Y.loose || Y.braids ? 0 : smooth((Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) / RAD - K.packFrom) / K.packFade));

  /** El camino de una hebra: del remolino hacia abajo hasta `end`. Cada paso { p, n, s, hang }: el punto sobre lo que descansa, hacia dónde mira y cuánto lleva cayendo. */
  function path(a, end) {
    const P = []; let f = 0.02, last = null, s = 0, p, n;
    for (;;) {
      p = onSkull(dirOf(last ? gatherTo(a, last[1]) : a, f)); n = outward(p); if (last) s += Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]);
      P.push({ p, n, s, hang: 0 }); last = p;
      if (p[1] <= end || f > 2.9 || (Y.loose && n[1] < 0.02 && p[1] < mix(crown, chin + 2.2, tucked(a) ** 0.35))) break;
      f += 0.09;
    }
    if (!Y.loose || p[1] <= end) return P;
    let r = Math.hypot(p[0] - axis[0], p[2] - axis[1]), hang = 0; const tk = tucked(a), w = Math.atan2(p[2] - axis[1], p[0] - axis[0]);
    for (let y = p[1] - 0.8; y > end - 0.8; y -= 0.8) {
      const yy = Math.max(end, y), was = r; hang += 0.8; r = Math.max(r - mix(K.gather * Math.min(1, hang / 5), 1.5, tk), out(w, yy) + K.restCells * (1 - 0.7 * tk), y > chin && !tk ? r - 0.05 : y > chin ? r - mix(0.05, 1.5, tk) : 0);
      const q = [axis[0] + Math.cos(w) * r, yy, axis[1] + Math.sin(w) * r], up = clamp((r - was) / 0.8, 0, 2), l = Math.hypot(1, up);
      s += Math.hypot(r - was, 0.8); P.push({ p: q, n: [Math.cos(w) / l, up / l, Math.sin(w) / l], s, hang });
    }
    return P;
  }

  // LAS LIGAS: una por lado, separada del cráneo; por adentro de ella pasan todos los mechones de su lado, y de ella sale la trenza
  const ties = Y.braids ? [1, -1].map((s) => { const T = Y.braids, q = path(T.a0 * RAD * s, rowY(T.from)).at(-1), l = Math.hypot(q.n[0], q.n[2]) || 1, d = T.r * T.tieK + T.outCells; return [q.p[0] + q.n[0] / l * d, q.p[1] - T.dropCells, q.p[2] + q.n[2] / l * d]; }) : [];

  // ——— LO DE ABAJO: una capa lisa, a medio volumen, para que entre dos mechones se vea pelo y no el cráneo ni el cielo ———
  if (Y.volume > 0.65) {
    const n = 18, m = Y.under ? 9 : 6; let first = null, last = null;
    for (let i = 0; i <= n; i++) {
      const a = i / n * TAU - Math.PI, end = rowY(Math.min(Y.under ? 9 : K.pivotAt + 0.2, ...[-14, 0, 14].map((d) => curve(Y.under || Y.ends, Math.abs(((a / RAD + d + 540) % 360) - 180)))) - K.underUp), P = path(a, end).filter((q) => !q.hang), l = P.at(-1).s;
      const line = i === n ? first : Array.from({ length: m + 1 }, (_, j) => { const s = j / m * l; let q = 1; while (q < P.length - 1 && P[q].s < s) q++; const A = P[q - 1], C = P[q], f = clamp((s - A.s) / (C.s - A.s || 1), 0, 1), v = cover(mix(A.p[1], C.p[1], f), mix(A.p[0], C.p[0], f)) > 0.6 ? 0.15 : j === m ? (Y.under ? 0.75 : 0.15) : Y.under && j > 5 ? 0.85 : Y.volume * K.underK; return G.point(A.p.map((w, d) => mix(w, C.p[d], f) + mix(A.n[d], C.n[d], f) * v), B.head); });
      if (last) for (let j = 0; j < m; j++) G.face([last[j], line[j], line[j + 1], last[j + 1]], mul(ink, K.shade * 0.6));
      first ??= line; last = line;
    }
  }

  // ——— LOS MECHONES ———
  const N = Y.locks, sub = Y.sub ?? K.sub, half = Math.PI / N * K.overlap;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * TAU - Math.PI + (Y.off ? Math.PI / N : 0), deg = Math.abs(a0) / RAD, odd = i % 2, end = rowY(curve(Y.ends, deg) + (hash(i + 3) - 0.5) * (Y.ragged ?? 0)), tone = mul(ink, (hash(i + 40) - 0.5) * K.toneK);
    const lines = [], lean = (1 + Math.cos(a0)) / 2 * (Y.sweepDeg || 0) * RAD, endOf = (g) => curve(Y.ends, Math.abs(((g + 540) % 360) - 180));
    // donde el peinado cambia de largo de golpe (la cara), el canto del mechón se cierra contra el cráneo y no se ve por debajo
    const wall = [-1, 1].map((e) => Math.abs(endOf(a0 / RAD + e * 360 / N) - endOf(a0 / RAD)) > 0.12), sides = [[], []];
    for (let k = 0; k <= sub; k++) {
      const u = -1 + 2 * k / sub, spine = path(Y.braids ? Math.sign(a0) * clamp(Math.abs(a0 + u * half), 0.001, Math.PI - 0.001) : a0 + u * half + lean, end + (Y.point ?? 0.6) * u * u), len = spine.at(-1).s; lines.push({ u, spine, len });
    }
    const len = Math.max(...lines.map((l) => l.len)), M = clamp(Math.round(len / (Y.stepCells ?? K.stepCells)), 4, 16), grid = [], inner = [];
    const hangs = lines.some((l) => l.spine.at(-1).hang > 1);
    for (let j = 0; j <= M; j++) {
      const t = j / M;
      grid.push(lines.map(({ u, spine, len: l }) => {
        const s = t * l; let q = 1; while (q < spine.length - 1 && spine[q].s < s) q++;
        const A = spine[q - 1], C = spine[q], f = C.s > A.s ? clamp((s - A.s) / (C.s - A.s), 0, 1) : 0, p = A.p.map((v, d) => mix(v, C.p[d], f)), n = A.n.map((v, d) => mix(v, C.n[d], f)), hang = mix(A.hang, C.hang, f), left = l - s;
        const tip = Math.sqrt(1 - (1 - clamp(left / Math.max(0.6, Y.volume * 1.1), 0, 1)) ** 2), rise = smooth(s / 5), press = cover(p[1], p[0]);
        let v = mix(Y.crown ?? Y.volume * 0.6, Y.volume, rise) * (1 - (Y.groove ?? K.groove) * Math.abs(u) ** 2.4 * smooth(s / 4)) + odd * K.layer * smooth(s / 3);
        if (Y.curl) v += Y.curl * (Math.abs(Math.sin(s * Y.curlK * (0.85 + 0.3 * hash(i + 9)) + hash(i) * TAU + u * 1.1)) - 0.5) * smooth(s / 2);
        const wave = Y.wave ? Math.sin(s * Y.waveK + (odd ? 0.5 : 0)) * Y.wave * smooth((s - 5) / 6) : 0; v += wave * 0.6;
        v = mix(Y.least ?? 0.12, Math.max(0.2, v), tip); if (press) v = mix(v, Math.min(v, hatted ? TUNING.voxel.hats.tuck : tuckTo ? tuckTo(p[1], Y.volume) : 0.1), smooth(press));
        if (hang && packed != null && tucked(a0) > 0) v = mix(v, Math.min(v, K.packThick), tucked(a0));
        const w = Math.atan2(p[2] - axis[1], p[0] - axis[0]), narrow = hang && !(packed != null && tucked(a0) > 0) ? (Y.taper ?? 0.5) * smooth(1 - left / Math.max(1, l * 0.3)) * u * half * 5 : 0, sx = -Math.sin(w), sz = Math.cos(w), slide = wave * 0.7 - narrow;
        const g = [p[0] + n[0] * v + sx * slide, p[1] + n[1] * v, p[2] + n[2] * v + sz * slide], b = bonesAt(p, a0); // el mechón entero va con una sola cadena
        if (Y.braids && deg > Y.braids.tieFrom) { // …y al final se junta con los demás y entra por la liga
          const T = Y.braids, tie = ties[a0 > 0 ? 0 : 1], m = smooth(1 - (left - 1.1) / T.joinCells), side = clamp((deg + u * half / RAD - T.a0) / 76, -1, 1) * T.r * 1.05, ta = Math.atan2(tie[2] - axis[1], tie[0] - axis[0]), out1 = (v - Y.volume * 0.5) * 1.5, to = [tie[0] - Math.sin(ta) * side * Math.sign(a0) + Math.cos(ta) * out1, tie[1] + Math.min(left, 1.1), tie[2] + Math.cos(ta) * side * Math.sign(a0) + Math.sin(ta) * out1];
          for (let d = 0; d < 3; d++) g[d] = mix(g[d], to[d], m);
        }
        if (hangs) { const d = mix(0.5, 0.02, 1 - tip) + (Y.curl || 0) * 0.3, e = v - d; (inner[j] ??= []).push(hang > 0 || p[1] < c[1] ? G.point([p[0] + n[0] * e + sx * slide, p[1] + n[1] * e, p[2] + n[2] * e + sz * slide], ...b) : -1); }
        for (const e of [0, 1]) if (wall[e] && u === (e ? 1 : -1)) { const d = hang > 0 ? v - 1 : 0; sides[e].push([G.point(g, ...b), G.point([p[0] + n[0] * d + sx * slide, p[1] + n[1] * d, p[2] + n[2] * d + sz * slide], ...b)]); }
        return Object.assign([G.point(g, ...b)], { y: p[1], s });
      }));
    }
    for (let j = 0; j < M; j++) for (let k = 0; k < sub; k++) {
      const q = grid[j][k], s = q.s, edge = k === 0 || k === sub - 1, shine = !Y.fade && s > K.shine.from && s < K.shine.to && !edge && i % 3 !== 1;
      G.face([grid[j][k][0], grid[j][k + 1][0], grid[j + 1][k + 1][0], grid[j + 1][k][0]], shine ? mul(tone, K.shine.k) : edge && !Y.fade && k === sub - 1 ? mul(tone, K.grooveShade) : tone);
      if (inner[j] && inner[j][k] >= 0 && inner[j][k + 1] >= 0) G.face([inner[j][k], inner[j + 1][k], inner[j + 1][k + 1], inner[j][k + 1]], dark);
    }
    sides.forEach((w, e) => { for (let j = 1; j < w.length; j++) { const [A, a1] = w[j - 1], [C, c1] = w[j]; G.face(e ? [A, a1, c1, C] : [A, C, c1, a1], tone); } });
  }

  /** Un tubo que sigue `pts` [{ p, r, ink }]; `plait` lo arruga como una trenza. */
  function rope(pts, a, chain, plait = 0) {
    const n = 8; let last = null;
    pts.forEach((q, i) => {
      const e = pts[Math.min(pts.length - 1, i + 1)].p, d = pts[Math.max(0, i - 1)].p, t = [e[0] - d[0], e[1] - d[1], e[2] - d[2]], l = Math.hypot(...t) || 1, z = [-Math.sin(a), 0, Math.cos(a)], tt = t.map((v) => v / l), x = [z[1] * tt[2] - z[2] * tt[1], z[2] * tt[0] - z[0] * tt[2], z[0] * tt[1] - z[1] * tt[0]];
      const R = Array.from({ length: n }, (_, k) => { const g = k / n * TAU, lat = Math.cos(g), r = q.r * (q.flat ? 1 : 1 + plait * (Math.sin(i * Math.PI / 2 + (lat > 0 ? 0 : Math.PI)) * Math.abs(lat)) - plait * 0.8 * (Math.abs(lat) < 0.2 ? 1 : 0)), p = q.p.map((v, d1) => v + z[d1] * lat * r + x[d1] * Math.sin(g) * r); return G.point(p, ...bonesAt(q.p, a, chain)); });
      if (last) for (let k = 0; k < n; k++) { const m = (k + 1) % n, lat = Math.cos((k + 0.5) / n * TAU), deep = plait && (i + (lat > 0 ? 0 : 2)) % 4 === 0; G.face([last[k], R[k], R[m], last[m]], q.ink || (deep ? mul(ink, K.grooveShade * 1.6) : ink)); }
      if (i === 0 || i === pts.length - 1) { const o = G.point(q.flat ? [q.p[0], q.p[1] + q.r * 0.7, q.p[2]] : q.p, ...bonesAt(q.p, a, chain)); for (let k = 0; k < n; k++) { const m = (k + 1) % n; G.face(i ? [R[k], o, R[m]] : [o, R[k], R[m]], q.flat ? mul(ink, k % 2 ? K.grooveShade : 0) : q.ink || ink); } }
      last = R;
    });
  }
  // ——— LAS TRENZAS: nacen del pelo recogido detrás de cada oreja, amarradas con su cola, y bajan sobre el hombro hacia el pecho ———
  if (Y.braids) for (const s of [1, -1]) {
    const T = Y.braids, tie = ties[s > 0 ? 0 : 1], y0 = tie[1] + T.tieCells / 2, y1 = rowY(T.to), n = Math.round((y0 - y1) / 0.8), pts = [], from = Math.abs(Math.atan2(tie[2] - axis[1], tie[0] - axis[0])) / RAD; let r = Math.hypot(tie[0] - axis[0], tie[2] - axis[1]);
    for (let i = 0; i <= n; i++) {
      const t = i / n, y = i < 2 ? tie[1] + (i ? -0.5 : 0.5) * T.tieCells : mix(tie[1] - T.tieCells / 2 - 0.1, y1, (i - 1) / (n - 1)), a = mix(from, T.a1, smooth((t - 0.12) * 1.3)) * RAD * s, fat = T.r * (1 - 0.35 * t), rest = out(a, y) + fat * 0.9; r = i > 1 ? Math.max(r - 0.2, rest) : r;
      const end = t > 0.88 || i < 2 ? rgb(TUNING.voxel.hair.tie) : null; pts.push({ p: [axis[0] + Math.cos(a) * r, y, axis[1] + Math.sin(a) * r], r: end ? fat * (i < 2 ? T.tieK : 0.82) : fat, ink: t > 0.94 ? null : end, a, flat: i < 2 });
    }
    for (let k = 0; k < 3; k++) { const q = pts.map((v) => v.p); pts.forEach((v, i) => { if (i > 1 && i < pts.length - 1) v.p = v.p.map((w, d) => (d === 1 ? w : (q[i - 1][d] + 2 * w + q[i + 1][d]) / 4)); }); } // sin quiebres en el hombro
    pts.at(-1).r = 0.75 * T.r; const p = pts.at(-1); pts.push({ p: [p.p[0], p.p[1] - 1.1, p.p[2]], r: 0.15, ink: null });
    rope(pts, mix(T.a0, T.a1, 0.5) * RAD * s, s > 0 ? 1 : 2, T.plait);
  }
  // ——— EL MOÑO ———
  if (Y.bun && !hatted) {
    const Q = Y.bun, o = [c[0] + Q.x, crown + Q.y, c[2]], rows = 6, n = 10; let last = null;
    for (let j = 0; j <= rows; j++) { const f = j / rows * Math.PI, R = Array.from({ length: n }, (_, k) => { const g = k / n * TAU + f * 0.7, w = Math.sin(f) * Q.r * (1 + 0.07 * Math.cos(k * Math.PI)); return G.point([o[0] + Math.cos(g) * w, o[1] + Math.cos(f) * Q.r * 0.86, o[2] + Math.sin(g) * w], B.head); }); if (last) for (let k = 0; k < n; k++) { const m = (k + 1) % n; G.face([last[k], last[m], R[m], R[k]], k % 2 ? mul(ink, K.grooveShade) : j < 3 ? mul(ink, K.shine.k * 0.6) : ink); } last = R; }
  }
  // qué puntos del cráneo quedan tapados del todo: esas caras no se dibujan (`voxel.js`)
  const hides = (p) => { const a = Math.atan2(p[2] - axis[1], p[0] - axis[0]) / RAD; return Y.volume > 0.65 && [-20, 0, 20].every((d) => p[1] > rowY(Math.min(1, curve(Y.ends, Math.abs(((a + d + 540) % 360) - 180))) - K.hideUp)); };
  // y, donde el cráneo es más cuadrado que su óvalo (la nuca, contra el cuello), lo que asoma es pelo y no piel
  const under = mul(ink, K.shade * 0.6), tint = (p) => ((packed != null && Y.loose && tucked(Math.atan2(p[2] - axis[1], p[0] - axis[0])) > 0.2) || ties.some((q) => p[0] < q[0] + 1.6 && Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < Y.braids.r * 2.1) || Y.under && p[0] < axis[0] && p[1] > rowY(curve(Y.nape, Math.abs(Math.atan2(p[2] - axis[1], p[0] - axis[0])) / RAD)) ? under : null);
  return { ...G.mesh(), hides, tint };
}
