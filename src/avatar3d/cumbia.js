// cumbia.js — LA CUMBIA, CON LOS PIES DE VERDAD (`gait.js → DANCES`).
//
// Una frase de dieciséis tiempos (`ph` de 0 a una vuelta): el paso atrás con cada pie, que regresa y cierra con un toque de
// punta, y después dos zancadas a cada lado. Cada pie tiene su lista de pisadas: se queda clavado donde cayó, viaja por el aire
// justo antes de la siguiente y cae EN el tiempo; la cadera pasa el peso de uno al otro y las piernas salen de un IK de dos
// huesos, así que ni resbala ni se hunde. Puro.
import { BONES } from "./voxel.js";

export const COUNTS = 16;
const TORSO = 14;      // de la cadera al cuello, en celdas
const TAU = Math.PI * 2, TOES = [BONES.indexOf("toeR"), BONES.indexOf("toeL")];
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), smooth = (t) => t * t * (3 - 2 * t);
// LAS PISADAS: [tiempo, adelante, a la derecha, sólo la punta, en el aire], en zancadas desde su sitio de descanso
const STEPS = [
  [[0, -1, 0.12], [2, 0, 0], [3, 0.34, 0.06, 1], [5, 0, 0], [8, 0, 0.85], [10, 0, 1.7], [13, 0, 0.85], [15, 0.26, 0.1, 1]],
  [[1, 0, 0], [4, -1, -0.12], [6, 0, 0], [7, 0.34, -0.06, 1], [9, 0, 0.85], [11, 0.26, 1.6, 1], [12, 0, 0.85], [14, 0, 0]],
];
// LA CADERA en cada tiempo: adelante y a la derecha, en zancadas; `OPEN`, hacia dónde abre el torso (+1, el hombro derecho atrás)
const FWD = [-0.52, -0.1, 0.05, 0.02, -0.52, -0.1, 0.05, 0.02, 0, 0.03, 0, 0.02, 0, 0.03, 0, 0.02];
const SIDE = [0.2, -0.24, 0.24, -0.3, -0.2, 0.24, -0.24, 0.3, 0.52, 0.66, 1.32, 1.98, 1.2, 1.02, 0.36, -0.3];
const OPEN = [1, 0.1, -0.3, -0.7, -1, -0.1, 0.3, 0.7, 0.35, -0.45, 0.4, 0.8, -0.35, 0.45, -0.4, -0.8];

/** UN BAILE ES SU TABLA, y este motor los baila todos (los demás, `ticos.js`): las pisadas de cada pie y cuánto dura el pie en el aire, por dónde
 *  va la cadera y hacia dónde abre el torso, y el genio — cuánto va agachado (`dip`), cuánto cae en el golpe (`bounce`), cuánto levanta el pie
 *  (`high`) y cuánto menea la cadera (`roll`). `wag`: [cuánto se sale de lado, en zancadas, cuánto ladea], la cadera que va y viene una vez por
 *  tiempo por debajo de un torso que no se mueve. */
export const CUMBIA = { steps: STEPS, fwd: FWD, side: SIDE, open: OPEN, air: 0.78, dip: 0.05, bounce: 0.045, high: 0.22, roll: 0.17 };

/** Una curva suave que pasa por el valor de cada tiempo. */
function through(K, c) {
  const i = Math.floor(c), t = c - i, at = (k) => K[(i + k + COUNTS) % COUNTS], [p, q, r, s] = [at(-1), at(0), at(1), at(2)];
  return q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)));
}
/** Dónde va un pie en el tiempo `c`: { x, z, lift (0..1), tip (0..1) }. */
export function footAt(side, c, D = CUMBIA) {
  const S = D.steps[side]; let n = S.findIndex((s) => s[0] > c); if (n < 0) n = 0;
  const to = S[n], from = S[(n - 1 + S.length) % S.length], left = (to[0] - c + COUNTS) % COUNTS, t = clamp(1 - left / D.air, 0, 1), k = smooth(t);
  return { x: from[1] + (to[1] - from[1]) * k, z: from[2] + (to[2] - from[2]) * k, lift: Math.max(Math.sin(Math.PI * t) ** 1.8, (from[4] || 0) * (1 - k) + (to[4] || 0) * k), tip: (from[3] || 0) * (1 - k) + (to[3] || 0) * k };
}

export const arm = (rot, k, out, up, elbow, turn = 0) => { const s = k === 4 ? -1 : 1; rot[k * 3] = s * out; rot[k * 3 + 2] = up; rot[(k + 1) * 3 + 1] = s * turn; rot[(k + 1) * 3 + 2] = elbow; };
// una pierna casi estirada no se traba de golpe: cerca de su largo cede poco a poco
const reach = (d, L) => (d < 0.9 * L ? d : L * (0.9 + 0.08 * (1 - Math.exp(-(d / L - 0.9) / 0.08))));
// EN PAREJA (`reach.strideM`) los dos dan la misma zancada en metros, mida lo que mida cada uno, y el paso atrás es más corto: no se sueltan
const PAIR_BACK = 0.3;
/** Cuánto va corrido el cuerpo de quien baila en pareja en la fase `ph`: [adelante, a su derecha], en zancadas. Para saber dónde van las manos. */
export const shiftOf = (D, ph) => { const c = ((ph / TAU) % 1 + 1) % 1 * COUNTS; return [through(D.fwd, c) * PAIR_BACK, through(D.side, c)]; };
export const cumbiaShift = (ph) => shiftOf(CUMBIA, ph);
/** La pose de un tiempo. `style`: qué hacen los brazos — "suelta", al frente alternando; "vela", una mano en alto y la otra a la cintura; "falda", abriéndola;
 *  o una función `(rot, { c, open, lean, beat })` del baile. */
export function cumbiaPose(rig, out, a, b, ph, style = "suelta", pair = 0, D = CUMBIA) {
  const rot = out.rot, c = ((ph / TAU) % 1 + 1) % 1 * COUNTS, L = a + b, stride = pair || L * 0.74, ahead = pair ? stride * PAIR_BACK : stride, beat = 0.5 + 0.5 * Math.cos(c * TAU);
  const wag = D.wag ? Math.cos(c * TAU) : 0, out1 = wag * (D.wag?.[0] || 0) * stride;
  const X = through(D.fwd, c) * ahead, Z = through(D.side, c) * stride + out1, open = through(D.open, c), feet = [footAt(0, c, D), footAt(1, c, D)];
  // cuánto cae la cadera del lado que no carga: el peso está donde está el pie más cercano a plomo
  const lean = clamp((Z - (feet[0].z + feet[1].z) * 0.5 * stride) / (0.3 * stride), -1, 1), sway = D.roll * lean, shake = wag * (D.wag?.[1] || 0), roll = sway + shake, half = rig.hipZ || 0;
  const ball = 2.3, legs = feet.map((f, i) => {
    const back = clamp(-(f.x * ahead - X) / stride * 2 - 0.35, 0, 1) * (1 - f.lift), down = Math.max(0.5 * f.tip, 0.62 * back, 0.34 * f.lift), hz = (i ? -1 : 1) * half;
    return { dx: f.x * ahead - X, dz: f.z * stride - Z, up: Math.sin(down) * ball + f.lift * L * D.high + hz * Math.sin(roll), down, free: f.lift };
  });
  // la cadera baja con el golpe, y lo que haga falta para que el pie que apoya alcance su sitio
  let dip = L * (D.dip + D.bounce * beat);
  for (const q of legs) { const d = Math.hypot(q.dx, q.dz), need = L + q.up - Math.sqrt(Math.max(0, (L * 0.94) ** 2 - d * d)); dip = Math.max(dip, need * (1 - q.free * 0.5)); }
  out.root[0] += X; out.root[1] -= dip; out.root[2] += Z;
  rot[0] = roll;
  legs.forEach((q, i) => {
    const t = i ? 13 : 10, h = L - dip - q.up, tilt = Math.atan2(-q.dz, h), fall = Math.hypot(h, q.dz), d = Math.max(Math.abs(a - b) + 0.01, reach(Math.hypot(q.dx, fall), L));
    const thigh = Math.atan2(q.dx, fall) + Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1)), knee = Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1)) - Math.PI;
    rot[t * 3] = tilt - roll; rot[t * 3 + 2] = thigh; rot[(t + 1) * 3 + 2] = knee; rot[(t + 2) * 3] = -tilt; rot[(t + 2) * 3 + 2] = -thigh - knee - q.down; rot[TOES[i] * 3 + 2] = q.down * 0.9;
  });
  // el torso contesta a la cadera, abre con el pie que va atrás y cae un poquito en cada golpe; la cabeza se queda mirando al frente
  const back = out1 / TORSO;      // con la cadera afuera, el torso vuelve a su sitio y la cabeza no se entera
  rot[3] = -1.7 * sway - shake - back; rot[4] = -0.34 * open; rot[5] = -0.05 - 0.035 * beat;
  rot[9] = 0.9 * sway + back; rot[10] = 0.24 * open; rot[11] = 0.05 - 0.07 * beat;
  const pulse = 0.1 * beat;
  // (la mano en alto va abierta hacia afuera: por dentro se metía en el pelo largo o en un afro)
  if (typeof style === "function") style(rot, { c, open, lean, beat });
  else if (style === "vela") { arm(rot, 4, 1.62 + 0.03 * lean, 0.56 + 0.05 * open, 0.08 + 0.5 * pulse); rot[15] = -0.2 + 0.05 * lean; arm(rot, 7, 0.8, -0.08, 1.5, -1.05); }
  else if (style === "falda") { arm(rot, 4, 0.78 + 0.3 * open, 0.18 - 0.5 * open, 0.5 + pulse); arm(rot, 7, 0.78 - 0.3 * open, 0.18 + 0.5 * open, 0.5 + pulse); }
  else { arm(rot, 4, 0.34, 0.24 + 0.55 * open, 1.5 + pulse, 0.3); arm(rot, 7, 0.34, 0.24 - 0.55 * open, 1.5 + pulse, 0.3); }
}

const SIDES = [[4, 7], [5, 8], [6, 9], [10, 13], [11, 14], [12, 15], TOES], CENTRE = [0, 1, 2, 3];
/** La misma pose en espejo: la de la pareja, que baila de frente y pisa con el otro pie. */
export function mirrorPose(out) {
  const rot = out.rot; out.root[2] = -out.root[2];
  for (const b of CENTRE) { rot[b * 3] = -rot[b * 3]; rot[b * 3 + 1] = -rot[b * 3 + 1]; }
  for (const [r, l] of SIDES) for (let i = 0; i < 3; i++) { const s = i < 2 ? -1 : 1, v = rot[r * 3 + i]; rot[r * 3 + i] = s * rot[l * 3 + i]; rot[l * 3 + i] = s * v; }
}
