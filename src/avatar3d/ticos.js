// ticos.js — LOS OTROS RITMOS QUE SE BAILAN EN COSTA RICA, con el mismo motor de pies de la cumbia (`cumbia.js → cumbiaPose`): cada baile es su tabla de dieciséis
// tiempos y lo que hacen sus brazos. Puro.
//
//   swing      SWING CRIOLLO, el de los salones de baile: brincadito, con pataditas al frente, un cruce atrás y el paso corrido a los lados.
//   calipso    CALIPSO LIMONENSE: agachadito y suave, de lado a lado, con la cadera adelante de todo.
//   tambito    TAMBITO GUANACASTECO, en 6/8: el zapateado (pie, punta, pie en cada golpe), las manos a la cintura y el sombrero arriba; con falda, abriéndola.
//   punta      LA PUNTA, garífuna, de Honduras y Belice: los pies van de puntillas, dos pasitos por tiempo, y toda la fiesta es de la cadera; el torso, quieto.
import { arm, cumbiaPose, CUMBIA, mirrorPose, shiftOf } from "./cumbia.js";

const ease = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

export const SWING = {
  steps: [
    [[0, 0.95, 0.06, 0, 1], [1, 0, 0], [4, 0.95, 0.06, 0, 1], [5, 0, 0], [8, 0, 0.8], [10, 0, 1.6], [13, 0, 0.8], [15, 0.04, 0.06, 1]],
    [[2, 0.95, -0.06, 0, 1], [3, 0, 0], [6, -0.5, 0.2, 1], [7, 0, 0], [9, 0, 0.8], [11, 0.9, 1.5, 0, 1], [12, 0, 0.8], [14, 0, 0]],
  ],
  fwd: [-0.12, 0, -0.12, 0, -0.12, 0, 0.06, 0, 0, 0, 0, -0.12, 0, 0, 0, 0],
  side: [-0.3, 0, 0.3, 0, -0.3, 0.05, 0.3, 0.1, 0.45, 0.8, 1.35, 1.9, 1.2, 0.8, 0.2, -0.3],
  open: [0.6, 0, -0.6, 0, 0.6, 0, -0.6, 0, 0.3, -0.3, 0.3, -0.7, 0.3, -0.3, 0.3, 0],
  air: 0.78, dip: 0.06, bounce: 0.085, high: 0.36, roll: 0.13,
};
export const CALIPSO = {
  steps: [
    [[0, 0, 0.55], [3, 0, 0.06, 1], [4, 0, 0.55], [7, 0, 0.06, 1], [8, 0.35, 0], [10, 0.7, 0], [13, 0.35, 0], [15, 0, 0.06, 1]],
    [[1, 0, 0.48, 1], [2, 0, 0], [5, 0, 0.48, 1], [6, 0, 0], [9, 0.35, 0], [11, 0.7, -0.05, 1], [12, 0.35, 0], [14, 0, 0]],
  ],
  fwd: [0, 0, 0, 0, 0, 0, 0, 0, 0.22, 0.36, 0.6, 0.7, 0.46, 0.34, 0.1, 0],
  side: [0.5, 0.68, 0.06, -0.26, 0.5, 0.68, 0.06, -0.26, 0.26, -0.26, 0.3, 0.3, -0.26, 0.26, -0.28, -0.3],
  open: [0.35, 0.65, -0.35, -0.65, 0.35, 0.65, -0.35, -0.65, 0.5, -0.5, 0.5, 0.6, -0.5, 0.5, -0.5, -0.6],
  air: 0.8, dip: 0.1, bounce: 0.03, high: 0.13, roll: 0.24,
};
// EL ZAPATEADO: en cada golpe, un pie pisa, el otro marca con la punta y el primero vuelve a pisar; al golpe siguiente manda el otro. `go`, por dónde
// va la pareja de pies en cada golpe: [adelante, a la derecha]
const go = [[0, 0], [0.1, 0], [0.2, 0], [0.3, 0], [0.3, 0], [0.2, 0], [0.1, 0], [0, 0], [0, 0.2], [0, 0.4], [0, 0.6], [0, 0.8], [0, 0.6], [0, 0.4], [0, 0.2], [0, 0]];
const stomps = (foot) => go.flatMap(([x, z], c) => (c % 2 === foot ? [[c, x, z], [c + 2 / 3, x, z]] : [[c + 1 / 3, x + 0.16, z, 0.8]]));
export const TAMBITO = {
  steps: [stomps(0), stomps(1)],
  fwd: go.map(([x]) => x), side: go.map(([, z], c) => z + (c % 2 ? -0.16 : 0.16)), open: go.map((_, c) => (c % 2 ? -0.4 : 0.4)),
  air: 0.34, dip: 0.07, bounce: 0.05, high: 0.14, roll: 0.1,
};
// LA PUNTA: el derecho cae en el tiempo y el izquierdo en la mitad, siempre en la bola del pie, y así se corren un poquito al frente y un poquito al lado.
// `way`, por dónde va la pareja de pies en cada tiempo
const way = [[0, 0], [0.14, 0], [0.28, 0], [0.42, 0], [0.42, 0], [0.28, 0], [0.14, 0], [0, 0], [0, 0.18], [0, 0.36], [0, 0.54], [0, 0.72], [0, 0.72], [0, 0.48], [0, 0.24], [0, 0]];
const shuffle = (half) => way.map(([x, z], c) => { const [p, q] = way[(c + 1) % 16]; return [c + half, x + (p - x) * half, z + (q - z) * half, 0.5]; });
export const PUNTA = {
  steps: [shuffle(0), shuffle(0.5)], fwd: way.map(([x]) => x), side: way.map(([, z]) => z), open: way.map((_, c) => (c % 4 < 2 ? 0.34 : -0.34)),
  air: 0.4, dip: 0.07, bounce: 0.012, high: 0.1, roll: 0.03, wag: [0.3, 0.2],
};

// los puños al frente, uno sube y el otro baja con cada brinco
const pump = (rot, { c, open }) => { const w = Math.cos(c * Math.PI); arm(rot, 4, 0.36, 0.3 + 0.4 * w + 0.15 * open, 1.45, 0.25); arm(rot, 7, 0.36, 0.3 - 0.4 * w - 0.15 * open, 1.45, 0.25); };
// los codos abiertos y las manos flojas, que se van con la cadera
const loose = (rot, { lean, beat }) => { arm(rot, 4, 0.72 + 0.2 * lean, 0.3 + 0.1 * beat, 1.3, 0.1); arm(rot, 7, 0.72 - 0.2 * lean, 0.3 + 0.1 * beat, 1.3, 0.1); };
const high = (rot, { lean, beat }) => { for (const [k, s] of [[4, 1], [7, -1]]) { arm(rot, k, 1.5 + 0.05 * s * lean, 0.34, 0.1 + 0.1 * beat); rot[(k + 1) * 3] = -s * (0.8 + 0.1 * beat); } };
const waist = (rot, k) => arm(rot, k, 0.8, -0.08, 1.5, -1.05);
// las dos manos a la cintura, y en el último cuarto de la frase el sombrero al aire
const hat = (rot, { c, beat }) => { const k = ease((c - 11.4) / 0.8) * ease((16 - c) / 0.8), from = [0.8, -0.08, 1.5, -1.05], to = [1.5, 0.34, 0.1, 0]; arm(rot, 4, ...from.map((v, i) => v + (to[i] - v) * k)); rot[15] = -(0.8 + 0.12 * beat) * k; waist(rot, 7); };
// la falda de punta a punta: un lado arriba y el otro abajo, dos golpes cada uno
const skirt = (rot, { c, beat }) => { const w = Math.sin(c * Math.PI / 2); arm(rot, 4, 0.95 + 0.34 * w, 0.16, 0.34 + 0.08 * beat); arm(rot, 7, 0.95 - 0.34 * w, 0.16, 0.34 + 0.08 * beat); };
// los codos afuera y las manos sueltas a la altura de la cintura, que tiemblan con la cadera
const shaken = (rot, { c, open }) => { const w = Math.cos(c * Math.PI * 2); arm(rot, 4, 0.62 - 0.1 * w, 0.24 + 0.3 * open, 1.24 + 0.16 * w, 0.12); arm(rot, 7, 0.62 + 0.1 * w, 0.24 - 0.3 * open, 1.24 - 0.16 * w, 0.12); };
// las dos manos a la falda, que la sacuden de lado a lado
const shake = (rot, { c }) => { const w = Math.cos(c * Math.PI * 2); arm(rot, 4, 0.56 + 0.16 * w, 0.14, 0.42); arm(rot, 7, 0.56 - 0.16 * w, 0.14, 0.42); };

const TABLES = { cumbia: CUMBIA, swing: SWING, calipso: CALIPSO, tambito: TAMBITO, punta: PUNTA };
/** Cuánto va corrido el cuerpo de quien baila `dance` en pareja en la fase `ph`, para saber dónde van las manos: [adelante, a su derecha], en zancadas. */
export const danceShift = (dance, ph) => shiftOf(TABLES[dance] || CUMBIA, ph);
const make = (D, style, mirror) => (rig, out, a, b, ph, _, pair) => { cumbiaPose(rig, out, a, b, ph, style, pair, D); if (mirror) mirrorPose(out); };
export const TICOS = {
  swing: make(SWING, pump), swingEspejo: make(SWING, pump, true), swingFalda: make(SWING, "falda"),
  calipso: make(CALIPSO, loose), calipsoEspejo: make(CALIPSO, loose, true), calipsoAlto: make(CALIPSO, high),
  tambito: make(TAMBITO, hat), tambitoFalda: make(TAMBITO, skirt), tambitoEspejo: make(TAMBITO, hat, true), tambitoFaldaEspejo: make(TAMBITO, skirt, true),
  punta: make(PUNTA, shaken), puntaEspejo: make(PUNTA, shaken, true), puntaAlto: make(PUNTA, high), puntaFalda: make(PUNTA, shake), puntaFaldaEspejo: make(PUNTA, shake, true),
};
/** ¿Va por frases de dieciséis tiempos (una vuelta de `ph`, la frase) y no por compás? */
export const isPhrase = (arms) => !!arms && (arms in TICOS || arms.startsWith("cumbia"));
