// voxel.js — EL AVATAR DE TSURU, TALLADO EN VÓXELES.
//
// Cada parte del cuerpo se talla de sus TRES vistas de pixel art, de pie y en el cuadro 0, sin contorno:
//
//   V(parte) = (Frente(parte) ∪ Espalda(parte)) ∧ Lado(parte) ∧ Planta(parte)
//
// donde cada vista es la CAPA PROPIA de la parte (`composeAvatar(…, { parts: true })`): de lado, Tsuru pinta
// el torso encima del brazo cercano, así que el dibujo terminado no puede decir dónde está ese brazo, y la
// capa propia sí. Lo que no sale solo, y cómo se resuelve aquí:
//
//   * LA PIERNA SE TALLA ENTERA y se corta en la rodilla y el tobillo del FRENTE: el lado tiene el muslo una
//     fila más largo, y tallada por tramos quedaba una fila vacía en la rodilla. Lo mismo el brazo.
//   * EL PELO es frente ∪ espalda ∧ lado: de frente el pelo de atrás está tapado por la cabeza, y la espalda
//     lo muestra entero. Sin la espalda, la nuca de un pelo corto salía calva.
//   * LA PLANTA REDONDEA (`avatars.json → voxel.plan`): desde arriba una cabeza cuadrada se nota. Cada fila
//     se recorta a una superelipse de su propio ancho y fondo.
//   * LO QUE SÓLO PINTA no se talla: anteojos, aretes, collar. Su color cae en la cara de la parte que los
//     lleva, por la regla de quién pinta encima de quién (`voxel.paintOver`).
//   * LOS BOLSOS (salvo la mochila, que las vistas sí cuentan bien) toman su silueta del FRENTE y un fondo
//     AUTORADO (`voxel.bags`: delante del torso, al centro, o en la mano): de frente el bolso cruzado cuelga
//     adelante y de lado detrás, y tallado con las dos vistas quedaba donde no está.
//
// El COLOR de cada cara sale de la vista hacia la que mira: el dibujo terminado si en esa celda manda la
// misma parte (o una que puede pintarle encima: el pelo sobre la frente, los tirantes sobre el torso); si no,
// la capa propia de la parte (el antebrazo detrás de una manga corta). La tapa toma su fila de frente y la
// cara de abajo es el lado más oscuro.
//
// El resultado es UNA malla en celdas, con el índice de hueso de cada vértice (sus huesos, `BONES`), lista
// para un `SkinnedMesh`: cada parte es rígida en su hueso. Puro: sin DOM ni three.js, para correr en un
// Worker y en Node.
import TUNING from "./tuning.json";
import { carveHead } from "./heads.js";
import { sculptHair } from "./hair.js";
import { belly, buildOf, faceBuild, sculptBody, toneKey } from "./body.js";
import { greedy, rgb } from "./mesh.js";
import { composeAvatar } from "../avatar/compose";
import { DEFAULT_AVATAR, pieceColor } from "../avatar/schema";
import { tone } from "../pixel/raster";

export const BONES = ["hips", "spine", "neck", "head",
  "upperArmR", "lowerArmR", "handR", "upperArmL", "lowerArmL", "handL",
  "thighR", "shinR", "footR", "thighL", "shinL", "footL",
  // los que vinieron después van al final, para que los números de los primeros dieciséis no cambien (`gait.js` y los bailes los usan)
  "chest", "clavicleR", "clavicleL", "thumbR", "indexR", "indexTipR", "fingersR", "fingersTipR",
  "thumbL", "indexL", "indexTipL", "fingersL", "fingersTipL", "toeR", "toeL",
  // el pelo que cuelga: atrás, a la derecha y a la izquierda, cada uno con su punta
  "hairB", "hairTipB", "hairR", "hairTipR", "hairL", "hairTipL"];
export const PARENT = [-1, 0, 16, 2, 17, 4, 5, 18, 7, 8, 0, 10, 11, 0, 13, 14, 1, 16, 16, 6, 6, 20, 6, 22, 9, 9, 25, 9, 27, 12, 15, 3, 31, 3, 33, 3, 35];
/** Los huesos en orden de padre a hijo. */
export const BONE_ORDER = (() => { const out = [], put = (p) => PARENT.forEach((q, b) => { if (q === p) { out.push(b); put(b); } }); put(-1); return out; })();
/** Una postura en reposo: un giro por hueso y la cadera en su sitio. */
export const restPose = () => ({ rot: new Float32Array(BONES.length * 3), root: [0, 0, 0] });
const B = Object.fromEntries(BONES.map((b, i) => [b, i]));

const VOX = TUNING.voxel;
// lo que se pone en la cabeza y la tapa por arriba (`carve` → la forma redonda de la cabeza)
const HAT_GROUPS = new Set(["acc.cap", "acc.hat", "acc.santa", "acc.bandHat", "acc.headband"]);

// Los grupos que se tallan, en orden de PRIORIDAD (el último gana la celda que dos reclaman), y a qué hueso va.
// Los miembros se cortan por filas después; `paint` son las partes que sólo dan color.
const GROUPS = [
  { id: "hips", parts: ["hips"], bone: "hips", plan: "hips" },
  { id: "neck", parts: ["neck"], bone: "neck", plan: "head" },
  { id: "legR", parts: ["legR.thigh", "legR.shin", "legR.shoe"], limb: ["thighR", "shinR", "footR"], plan: "limb" },
  { id: "legL", parts: ["legL.thigh", "legL.shin", "legL.shoe"], limb: ["thighL", "shinL", "footL"], plan: "limb" },
  { id: "torso", parts: ["torso"], bone: "spine", plan: "torso" },
  { id: "skirt", parts: ["skirt"], bone: "hips", plan: "skirt" },
  // el bolso ANTES que los brazos: la bolsa de tela cuelga al costado y el brazo va por delante
  { id: "bag", parts: ["bag"], bone: "chest", plan: "box" },
  { id: "armR", parts: ["armR.upper", "armR.lower", "armR.hand"], limb: ["upperArmR", "lowerArmR", "handR"], plan: "limb" },
  { id: "armL", parts: ["armL.upper", "armL.lower", "armL.hand"], limb: ["upperArmL", "lowerArmL", "handL"], plan: "limb" },
  { id: "head", parts: ["head"], bone: "head", plan: "head", nose: true },
  { id: "acc.scarf", parts: ["acc.scarf"], bone: "chest", plan: "torso" },
  { id: "acc.headband", parts: ["acc.headband"], bone: "head", plan: "head" },
  { id: "acc.bandHat", parts: ["acc.bandHat"], bone: "head", plan: "head" },
  { id: "acc.santa", parts: ["acc.santa"], bone: "head", plan: "head" },
  { id: "acc.santaTail", parts: ["acc.santaTail"], bone: "head", plan: "head" },
  { id: "acc.pompom", parts: ["acc.pompom"], bone: "head", plan: "head" },
  { id: "acc.drum", parts: ["acc.drum"], bone: "chest", plan: "box" },
  { id: "acc.cap", parts: ["acc.cap"], bone: "head", plan: "head" },
  { id: "acc.hat", parts: ["acc.hat"], bone: "head", plan: "brim" },
  { id: "acc.headphones", parts: ["acc.headphones"], bone: "head", plan: "box" },
];

/**
 * LA CORONILLA DE REFERENCIA, en filas: de los pies a lo alto de la cabeza —sin pelo ni sombrero— de una persona
 * de estatura media (la de omisión de Tsuru, con `height` 0). Es la vara con que todo se pasa a metros: el
 * `heightM` de quien dibuja es esta coronilla. Escalar a cada quien por su propio tope cancelaba la estatura
 * de Tsuru (dos filas por paso, `compose.js → proportion`) —la persona alta salía con la cabeza más chica en
 * vez de más alta— y encogía a quien llevara pelo alto o sombrero. Con una vara fija las dos cosas se suman.
 */
let crown = 0;
/**
 * CUÁNTO MÁS GRANDE O MÁS CHICA ES ESTA PERSONA ENTERA, además de las filas que Tsuru le suma o le quita por su
 * estatura (`avatars.json → stature`). La usan las dos capas: es la misma persona en 2D y en 3D.
 */
export const statureOf = (profile) => 1 + TUNING.stature.stepK * (profile?.height || 0);

/** La cadera de una persona tallada, en filas desde el piso: de ahí sale su zancada (`gait.js → advanceGait`). */
export const hipRows = (carved) => carved.joints[BONES.indexOf("thighR")][1];

/** Las alturas de cadera, rodilla y tobillo (celdas) que el paso necesita (`gait.js → gaitPose`), del modelo tallado. */
export function rigOf(carved) {
  const at = (name) => carved.joints[BONES.indexOf(name)];
  return { hip: hipRows(carved), hipX: at("thighR")[0], hipZ: Math.abs(at("thighR")[2]), knee: at("shinR")[1], ankle: at("footR")[1], tall: carved.tall, crown: carved.crown,
    seatDrop: seatDropOf(carved), build: carved.build, ball: Math.max(1, at("toeR")[0] - at("footR")[0]), shinFront: shinFrontOf(carved), hipsBack: hipsBackOf(carved) };
}

/** LAS PATILLAS DE LOS ANTEOJOS (`voxel.eyewear`): del lente a la oreja, pegadas a la cabeza y por debajo del pelo. */
function temples(profile, head, drawn, floor, earFront) {
  const E = VOX.eyewear, worn = profile.accessories?.find((a) => E.row[`acc.${a.id}`] != null); if (!worn) return null;
  const top = drawn[`acc.${worn.id}`]?.findIndex((row) => row.some(Boolean)) ?? -1; if (top < 0) return null;
  const y = floor - top - E.row[`acc.${worn.id}`], hex = pieceColor("accessory", worn), ink = rgb(worn.id === "sunglasses" ? tone(hex, -0.6) : hex), HP = head.positions;
  // la cara a esa altura: hasta dónde llega de frente junto al lente, y qué tan ancha es
  let front = -99, half = 0;
  for (let i = 0; i < HP.length; i += 3) if (Math.abs(HP[i + 1] - y) < 1.6 && Math.abs(HP[i + 2]) > 2.5 && Math.abs(HP[i + 2]) < E.lens) front = Math.max(front, HP[i]);
  for (let i = 0; i < HP.length; i += 3) if (Math.abs(HP[i + 1] - y) < 1.6 && HP[i] < front - 1.5 && HP[i] > front - 4.5) half = Math.max(half, Math.abs(HP[i + 2]));
  half = Math.min(half, 6.95); // sin contar el pelo if (front < -90 || !half) return null;
  const out = { p: [], n: [], c: [], i: [] }, back = Math.min(front - 3, earFront ?? front - E.backCells);
  const h = E.high / 2, t = E.thick, turn = 1.6;
  // un listón que sigue una línea (adelante, a la derecha): su cara de afuera, la de adentro, la de arriba y la de abajo
  const face = (q, n) => { const at = out.p.length / 3; for (const p of q) { out.p.push(...p); out.n.push(...n); out.c.push(...ink); } out.i.push(at, at + 1, at + 2, at, at + 2, at + 3, at, at + 2, at + 1, at, at + 3, at + 2); };
  for (const s of [1, -1]) {
    const line = [[front + 0.06, E.lens - 0.1], [front - 0.25, (E.lens + half) / 2 + 0.25], [front - turn, half + 0.02], [back, half + 0.02]].map(([x, z]) => [x, z * s]);
    for (let k = 0; k < 3; k++) {
      const [a, b] = [line[k], line[k + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l], o = n[0] + n[1] * s > 0 || (k === 2 && n[1] * s > 0) ? n : [-n[0], -n[1]];
      const at = (p, v, d) => [p[0] + o[0] * d, y + v, p[1] + o[1] * d];
      face([at(a, -h, t), at(b, -h, t), at(b, h, t), at(a, h, t)], [o[0], 0, o[1]]); face([at(a, h, 0), at(b, h, 0), at(b, h, t), at(a, h, t)], [0, 1, 0]); face([at(a, -h, 0), at(b, -h, 0), at(b, -h, t), at(a, -h, t)], [0, -1, 0]);
    }
  }
  const n = out.p.length / 3; return { positions: new Float32Array(out.p), normals: new Float32Array(out.n), colors: new Float32Array(out.c), skin: new Uint8Array(n).fill(B.head), indices: new Uint32Array(out.i) };
}

/** CUÁNTO SE EXTIENDE LA PELVIS DETRÁS DE LA ARTICULACIÓN DEL MUSLO (celdas): sentada, el muslo acostado arranca en
 *  la articulación y la pelvis, más delgada, queda atrás y más alta — un escalón. `gait.js → seatedLegs` arranca
 *  el muslo desde ahí, y cadera y muslo se leen como un solo bloque sobre el asiento. */
function hipsBackOf(carved) {
  if (!carved.positions || !carved.skin) return 0;
  const hips = BONES.indexOf("hips"), J = carved.joints[BONES.indexOf("thighR")], P = carved.positions;
  let back = 0;
  for (let i = 0; i < carved.skin.length; i++) if (carved.skin[i] === hips) back = Math.max(back, J[0] - P[i * 3]);
  return back;
}

/** CUÁNTO SOBRESALE LA CANILLA DELANTE DE LA RODILLA (celdas): sentada, eso asoma más allá del final del muslo y
 *  la silueta baja en dos escalones; `gait.js → seatedLegs` corre la rodilla eso hacia atrás. */
function shinFrontOf(carved) {
  if (!carved.positions || !carved.skin) return 0;
  const shin = BONES.indexOf("shinR"), J = carved.joints[shin], P = carved.positions;
  let front = 0;
  for (let i = 0; i < carved.skin.length; i++) if (carved.skin[i] === shin) front = Math.max(front, P[i * 3] - J[0]);
  return front;
}

/**
 * CUÁNTO QUEDA DEL CUERPO DEBAJO DE LA CADERA CON EL MUSLO AL FRENTE (celdas): la articulación está ARRIBA del muslo,
 * así que sentada, con el muslo a 90°, lo que era su parte de atrás queda abajo — y la cadera misma tiene su
 * fondo, que no cuenta. Sentar la ARTICULACIÓN en el banco metía todo eso en el asiento: en el trineo la persona se hundía.
 */
const seatDrops = new WeakMap();
function seatDropOf(carved) {
  if (seatDrops.has(carved)) return seatDrops.get(carved);
  if (!carved.positions || !carved.skin) return 0;
  const thigh = BONES.indexOf("thighR"), J = carved.joints[thigh], P = carved.positions;
  let back = 0;
  for (let i = 0; i < carved.skin.length; i++) {
    const b = carved.skin[i];
    if (b === thigh) back = Math.max(back, J[0] - P[i * 3]);
  }
  // se apoya el MUSLO, no la pelvis: la pelvis de Tsuru baja más que el muslo acostado y, apoyada ella, el muslo
  // flotaba sobre el asiento con un hueco y la silueta salía en dos escalones. Lo que baja de la pelvis queda
  // dentro del asiento
  // y el muslo se aplasta un poco contra el asiento
  const drop = back * 0.78;
  seatDrops.set(carved, drop);
  return drop;
}

export function crownRows() {
  if (!crown) {
    const f = composeAvatar({ ...DEFAULT_AVATAR, height: 0 }, { pose: "stand", motion: "idle", frame: 0, outline: false, parts: true, direction: "front" });
    crown = f.anchorY - layerBox(f.parts.layers.head)[0] + VOX.neckCells;
  }
  return crown;
}

/** Las tres vistas del cuadro 0, de pie y sin contorno, con el canal de partes. */
function views(profile) {
  const body = profile.wheelchair?.enabled ? { ...profile, wheelchair: { ...profile.wheelchair, enabled: false } } : profile;
  const opts = { pose: "stand", motion: "idle", frame: 0, outline: false, parts: true };
  return {
    front: composeAvatar(body, { ...opts, direction: "front" }),
    side: composeAvatar(body, { ...opts, direction: "right" }),
    back: composeAvatar(body, { ...opts, direction: "back" }),
  };
}

/**
 * Talla un perfil de Tsuru. Devuelve la malla en CELDAS (x lateral a la IZQUIERDA de la persona, y hacia
 * adelante, z hacia arriba desde el piso; el origen al centro de los pies), las articulaciones de los 16
 * huesos en esas mismas celdas, su tope en celdas (`tall`, pelo y sombrero incluidos) y la coronilla de
 * referencia (`crown`, la misma para todos: `crownRows`) con que se escala a metros.
 */
export function carveAvatar(profile) {
  return carve(profile, false);
}

/** Misma malla que el hueso head del NPC, sin mallar el cuerpo para una escultura. */
export function carveAvatarHead(profile) {
  return carve(profile, true);
}

/**
 * CUÁNTO SE CORRE LA CABEZA HACIA ATRÁS sobre el cuello. Con pelo, la nuca la tapa el pelo y la cabeza va
 * `headBackCells` atrás; calva, el cráneo que sobresale detrás del cuello tapa el cuello desde atrás y desde abajo
 * —la cabeza se veía flotando sobre el torso—, así que se corre `headBackBaldCells` y el cuello queda bajo el cráneo.
 */
export function headBackOf(profile) {
  return profile?.hair?.style === "bald" ? (VOX.headBackBaldCells ?? VOX.headBackCells) : VOX.headBackCells;
}

function carve(profile, headOnly) {
  // se talla SIN pelo: el cráneo queda entero y el pelo se le pone encima, de mechones (`hair.js`)
  const V = views({ ...profile, hair: { ...profile.hair, style: "bald" } });
  // la cabeza sobre el cuello; el busto talla la misma y la devuelve adelante para su bronce (`busts.js`)
  V.side = alignHead(V.side, headBackOf(profile));
  const W = V.front.width, H = V.front.height;
  const floor = V.front.anchorY; // la fila de abajo de los pies es floor - 1
  const lastFront = (part) => lastRow(V.front.parts.layers[part]);
  // ——— las máscaras de cada grupo en cada vista ———
  const mirror = (grid) => grid && grid.map((row) => [...row].reverse());
  const union = (views, parts) => {
    const out = Array.from({ length: H }, () => new Uint8Array(W));
    for (const view of views) {
      if (!view) continue;
      for (const part of parts) {
        const layer = view[part];
        if (!layer) continue;
        for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (layer[r][c]) out[r][c] = 1;
      }
    }
    return out;
  };
  const backLayers = Object.fromEntries(Object.entries(V.back.parts.layers).map(([k, g]) => [k, mirror(g)]));
  // las celdas de un grupo: su frente por su costado, fila por fila, recortadas por su planta (`voxel.plan`), que se
  // mide sobre su propia caja o sobre la que se le pase (`box`: el pelo se redondea con la cabeza entera)
  const claimCells = (F, S, plan, fn, box = null) => {
    const BF = box?.F || F, BS = box?.S || S;
    for (let r = 0; r < H; r++) {
      let x0 = W, x1 = -1, y0 = W, y1 = -1;
      for (let c = 0; c < W; c++) { if (BF[r][c]) { x0 = Math.min(x0, c); x1 = Math.max(x1, c); } if (BS[r][c]) { y0 = Math.min(y0, c); y1 = Math.max(y1, c); } }
      if (x1 < 0 || y1 < 0) continue;
      const cx = (x0 + x1 + 1) / 2, cy = (y0 + y1 + 1) / 2, rx = (x1 - x0 + 1) / 2, ry = (y1 - y0 + 1) / 2;
      const n = plan?.exp ?? 0, slack = plan?.slack ?? 1;
      for (let x = x0; x <= x1; x++) {
        if (!F[r][x]) continue;
        for (let y = y0; y <= y1; y++) {
          if (!S[r][y]) continue;
          if (n && rx >= (plan.minHalf ?? 1.5) && ry >= (plan.minHalf ?? 1.5)) {
            const ux = Math.abs((x + 0.5 - cx) / rx), uy = Math.abs((y + 0.5 - cy) / ry);
            if (ux ** n + uy ** n > slack) continue;
          }
          fn(x, y, r);
        }
      }
    }
  };
  // ——— la rejilla de dueños: grupo por celda (x, y, fila), el último en el orden gana ———
  const N = W * W * H;
  const owner = new Int16Array(N).fill(-1);
  const headFront = new Int16Array(H).fill(-1); // la columna de lado más adelante de la cabeza, por fila
  const at = (x, y, r) => (r * W + y) * W + x;
  const groups = [];
  // lo que talló la cabeza y lo que el pelo ORIGINAL de Tsuru le habría tapado: la forma redonda de la cabeza y del
  // pelo sale de esas cajas (`heads.js`), las de siempre, aunque el pelo que envuelve se quede con más celdas
  const masks = {};
  const headClaim = new Uint8Array(N);
  for (const G of GROUPS) {
    const present = G.parts.filter((p) => V.front.parts.layers[p] || V.side.parts.layers[p] || backLayers[p]);
    if (!present.length) continue;
    let F, S, group = G;
    const bagSpec = G.id === "bag" && profile.bag && profile.bag.id !== "backpack" ? VOX.bags[profile.bag.id] : null;
    if (bagSpec) {
      // EL BOLSO: su silueta de frente, y el fondo autorado contra el torso o contra el brazo
      F = union([V.front.parts.layers], present);
      const ref = union([V.side.parts.layers], bagSpec.depth === "arm"
        ? ["armL.upper", "armL.lower", "armR.upper", "armR.lower"] : ["torso"]);
      let lo = W, hi = -1;
      for (const row of ref) for (let c = 0; c < W; c++) if (row[c]) { if (c < lo) lo = c; if (c > hi) hi = c; }
      if (hi < 0) continue;
      const n = bagSpec.cells, mid0 = Math.round((lo + hi + 1) / 2 - n / 2);
      const [y0, y1] = bagSpec.depth === "front" ? [hi + 1, hi + n] : [mid0, mid0 + n - 1];
      S = Array.from({ length: H }, () => new Uint8Array(W));
      for (let r = 0; r < H; r++) if (F[r].some(Boolean)) for (let y = Math.max(0, y0); y <= Math.min(W - 1, y1); y++) S[r][y] = 1;
      group = { ...G, bone: bagSpec.bone || G.bone };
    } else {
      F = union([V.front.parts.layers, G.back !== false ? backLayers : null], present);
      S = union([V.side.parts.layers], present);
    }
    const gi = groups.push(group) - 1;
    masks[G.id] = { F, S, gi };
    const plan = VOX.plan[G.plan] || null;
    let box = null;
    if (G.id === "head") {
      for (let r = 0; r < H; r++) for (let c = W - 1; c >= 0; c--) if (S[r][c]) { headFront[r] = c; break; }
    }
    claimCells(F, S, plan, (x, y, r) => {
      const i = at(x, y, r);
      owner[i] = gi;
      if (G.id === "head") headClaim[i] = 1;
    }, box);
  }
  // ——— LA NARIZ: lo que la vista de lado saca del perfil, con un ancho AUTORADO (`voxel.nose`) ———
  const headGi = groups.findIndex((G) => G.id === "head"), faceSide = V.side.parts.layers.face;
  if (headGi >= 0 && faceSide) {
    const half = VOX.nose.halfCells, x0 = Math.round(W / 2 - half), x1 = Math.round(W / 2 + half) - 1;
    for (let r = 0; r < H; r++) {
      if (headFront[r] < 0) continue;
      for (let c = headFront[r] + 1; c < W; c++) {
        if (!faceSide[r][c]) continue;
        for (let x = x0; x <= x1; x++) if (owner[at(x, c, r)] < 0) owner[at(x, c, r)] = headGi;
      }
    }
  }
  // ——— LA QUIJADA NO CUELGA DETRÁS DEL CUELLO: con la cabeza corrida hacia atrás, las filas de abajo de la cabeza
  // (donde se angosta) quedaban detrás del cuello y, sin pelo que las tapara, se veían como un chonguito en la nuca.
  // Ahí el cráneo empieza una celda detrás del cuello, como en el dibujo ———
  {
    const skull = V.side.parts.layers.head;
    const neckBack = (V.side.parts.layers.neck || []).map(spanOf).find(Boolean)?.[0] ?? -1;
    let full = 0;
    for (const row of skull || []) { const sp = spanOf(row); if (sp) full = Math.max(full, sp[1] - sp[0] + 1); }
    let chin = -1;
    for (let r = (skull?.length ?? 0) - 1; r >= 0 && chin < 0; r--) if (spanOf(skull[r])) chin = r;
    if (headGi >= 0 && neckBack > 0 && chin > 0) {
      // sólo abajo (la quijada): la coronilla también se angosta, pero ahí manda el pelo
      for (let r = chin - 3; r <= chin; r++) {
        const hs = spanOf(skull[r]);
        if (!hs || hs[1] - hs[0] + 1 >= full - 1) continue;
        const from = neckBack - 1;
        for (let y = 0; y < from; y++) for (let x = 0; x < W; x++) if (owner[at(x, y, r)] === headGi) owner[at(x, y, r)] = -1;
      }
    }
  }
  // ——— a qué hueso va cada celda: los miembros se cortan por las filas del frente ———
  const limbCut = (G) => {
    const [a, b] = G.limb[0].startsWith("thigh")
      ? [lastFront(`${G.id}.thigh`), lastFront(`${G.id}.shin`)]
      : [lastFront(`${G.id}.upper`), lastFront(`${G.id}.lower`)];
    return (r) => B[r <= a ? G.limb[0] : r <= b ? G.limb[1] : G.limb[2]];
  };
  const boneOf = groups.map((G) => (G.limb ? limbCut(G) : () => B[G.bone]));
  const bone = new Int8Array(N).fill(-1);
  // las cajas de cada hueso y de cada GRUPO: el pivote de la cabeza es la base de la cabeza, no la punta
  // del pelo largo que cuelga del mismo hueso
  const box = Array.from({ length: BONES.length }, () => [W, -1, W, -1, H, -1]); // x0 x1 y0 y1 r0 r1
  const gbox = groups.map(() => [W, -1, W, -1, H, -1]);
  const grow = (bx, x, y, r) => {
    if (x < bx[0]) bx[0] = x; if (x > bx[1]) bx[1] = x;
    if (y < bx[2]) bx[2] = y; if (y > bx[3]) bx[3] = y;
    if (r < bx[4]) bx[4] = r; if (r > bx[5]) bx[5] = r;
  };
  for (let r = 0; r < H; r++) for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = at(x, y, r), g = owner[i];
    if (g < 0) continue;
    const b = boneOf[g](r);
    bone[i] = b;
    grow(box[b], x, y, r);
    grow(gbox[g], x, y, r);
  }
  const groupBox = (id) => { const k = groups.findIndex((G) => G.id === id); return k >= 0 && gbox[k][1] >= 0 ? gbox[k] : null; };
  // ——— el color de cada cara ———
  const allowed = (G) => new Set([...G.parts, ...(VOX.paintOver[G.id] || [])]);
  const allow = groups.map(allowed);
  // LO QUE EL COSTADO NO REPITE (`voxel.sideSkip`): los rasgos de la cara siempre, y los lentes cerca del frente
  const SK = VOX.sideSkip, always = new Set(SK.always), nearFront = new Set(SK.nearFront);
  const sideSkips = (tag, r, c) => always.has(tag)
    || (nearFront.has(tag) && headFront[r] >= 0 && c > headFront[r] - SK.frontBandCells);
  const colorFrom = (view, layers, gi, r, c, side = false) => {
    const tag = view.parts.tags[r]?.[c];
    if (tag && allow[gi].has(tag) && !(side && sideSkips(tag, r, c))) return view.cells[r][c];
    for (const part of groups[gi].parts) {
      const own = layers[part]?.[r]?.[c];
      if (own) return own;
    }
    return null;
  };
  const fallback = groups.map((G) => dominant(V.front.parts.layers, G.parts) || dominant(V.side.parts.layers, G.parts) || "#888888");
  const neckGi = groups.findIndex((G) => G.id === "neck"), neckInk = neckGi >= 0 ? fallback[neckGi] : null;
  const faceColor = (gi, x, y, r, dir) => {
    let hex = null;
    if (dir === 2) hex = colorFrom(V.front, V.front.parts.layers, gi, r, x); // mira al frente: +y es adelante… ver abajo
    else if (dir === 3) hex = colorFrom(V.back, V.back.parts.layers, gi, r, W - 1 - x);
    else if (dir === 0 || dir === 1) hex = colorFrom(V.side, V.side.parts.layers, gi, r, y, true);
    else if (dir === 4) hex = colorFrom(V.front, V.front.parts.layers, gi, r, x) || colorFrom(V.side, V.side.parts.layers, gi, r, y, true);
    else hex = colorFrom(V.side, V.side.parts.layers, gi, r, y, true) || colorFrom(V.front, V.front.parts.layers, gi, r, x);
    // EL CUELLO, DE LA PIEL DE LA CARA: Tsuru lo pinta en sombra (`skinShade`) para que se lea bajo la barbilla; en 3D
    // la sombra la pone la luz, y con la suya propia se veía de otro color que la cabeza
    if (gi === neckGi && (!hex || hex === neckInk)) hex = profile.skin;
    if (gi === headGi && ears.has(at(x, y, r))) hex = ears.get(at(x, y, r)); // la oreja, de su tono por todos lados
    // LA RAYA DEL PELO: Tsuru la pinta de piel arriba, al frente; en 3D era un rectángulo de piel sobre el pelo
    const base = rgb(hex || fallback[gi]);
    return dir === 5 ? base.map((v) => v * VOX.underK) : base;
  };
  // ——— LAS ARTICULACIONES, en el marco del avatar: X adelante, Y arriba, Z a la DERECHA de la persona ———
  // (el de three, con la persona mirando a +X: así el renderer sólo gira y traslada). En la rejilla la
  // columna del frente crece hacia la izquierda de la persona —de frente, su izquierda cae a la derecha de la
  // pantalla—, así que Z = centro - x.
  const cx0 = W / 2, cy0 = W / 2;
  const P = (x, y, r) => [y - cy0, floor - r, cx0 - x];
  // ——— LAS OREJAS (`voxel.ears`): de frente, donde Tsuru pinta la oreja (una celda de piel en sombra a cada lado, a la
  // altura de los ojos, que sobresale de la cara); de fondo, donde la pinta de costado o, si
  // no se ve, a media cabeza. No se redondean: el redondeo de la cabeza se las comía ———
  const ears = new Map();
  if (headGi >= 0) {
    const FH = V.front.parts.layers.head, seenF = V.front.parts.tags, sideH = V.side.parts.layers.head;
    for (let r = 3; r < H - 3; r++) {
      const sp = spanOf(FH[r]), up = spanOf(FH[r - 3]), dn = spanOf(FH[r + 3]);
      if (!sp || !up || !dn) continue;
      const cols = [];
      for (let x = sp[0]; x < Math.min(up[0], dn[0]); x++) cols.push(x);
      for (let x = Math.max(up[1], dn[1]) + 1; x <= sp[1]; x++) cols.push(x);
      for (const x of cols) {
        if (seenF[r][x] !== "head") continue; // el pelo la tapa también en el dibujo
        const ink = V.front.cells[r][x];
        // de costado: la mancha de la oreja (su mismo tono) o, si no se ve, el medio de la cabeza
        let y0 = -1, y1 = -1;
        sideH[r]?.forEach((v, y) => { if (v && V.side.cells[r][y] === ink) { if (y0 < 0) y0 = y; y1 = y; } });
        if (y0 < 0) { const hs = spanOf(sideH[r]); if (!hs) continue; y0 = Math.round((hs[0] + hs[1]) / 2) - 1; y1 = y0 + 1; }
        y1 = Math.min(y1, y0 + VOX.ears.depthCells - 1);
        // (los huesos ya se repartieron: la celda que se va pierde el suyo, la oreja toma el de la cabeza)
        for (let y = 0; y < W; y++) {
          const i = at(x, y, r);
          if (owner[i] === headGi && (y < y0 || y > y1)) { owner[i] = -1; bone[i] = -1; }
        }
        for (let y = y0; y <= y1; y++) { const i = at(x, y, r); owner[i] = headGi; bone[i] = B.head; ears.set(i, ink); }
      }
    }
  }
  // la caja de la forma redonda de la cabeza: la de siempre.
  // UN SOMBRERO SE PONE, NO SE APOYA: lo que el sombrero le tomó a la cabeza sigue contando para su
  // forma. Sin eso la cabeza se redondeaba en la caja que le dejaba el sombrero —una esfera entera debajo de él— y
  // el sombrero quedaba encima como una tapa; con la caja de antes, la coronilla queda adentro del sombrero
  const hats = new Set(groups.map((G, g) => (HAT_GROUPS.has(G.id) ? g : -1)).filter((g) => g >= 0));
  const shapeBox = [...gbox];
  if (headGi >= 0) {
    const sb = [W, -1, W, -1, H, -1];
    for (let r = 0; r < H; r++) for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const i = at(x, y, r), o = owner[i];
      if (o === headGi || (headClaim[i] && hats.has(o))) grow(sb, x, y, r);
    }
    if (sb[1] >= 0) shapeBox[headGi] = sb;
  }
  const headMesh = carveHead({ groups, gbox: shapeBox, keep: ears, owner, bone, at, faceColor, P, W, H, floor, headBone: B.head, cut: profile.weight ? 1 : 0 });
  // LO QUE LLEVA EN LA CABEZA APRIETA EL PELO: bajo la copa de un sombrero queda pegado al cráneo; la vincha y los audífonos, sólo en su franja
  const worn3 = groups.map((G, g) => (/^acc\.(cap|hat|santa|bandHat|headband)$/.test(G.id) && gbox[g][5] >= 0 ? [G.id === "headband" ? 0 : 1, floor - gbox[g][5] - 1, floor - gbox[g][4]] : null)).filter(Boolean);
  const cover = (y) => worn3.some(([, low]) => y - lift > low - 0.2) ? 1 : 0;
  let lift = 0; // cuánto subió la cabeza sobre el cuello (`voxel.neckCells`)
  const hairOn = (joints, body) => {
    if (headGi < 0 || !headMesh) return null;
    const q = shapeBox[headGi], lo = P(q[1] + 1, q[2], q[5] + 1 - lift), hi = P(q[0], q[3] + 1, q[4] - lift);
    return sculptHair({ profile, skull: { c: lo.map((v, k) => (v + hi[k]) / 2), h: lo.map((v, k) => (hi[k] - v) / 2) }, chin: lo[1], crown: hi[1], cover, joints, B, body, exp: TUNING.voxel.round.shape.head.exp });
  };
  // el cráneo que el pelo tapa no se dibuja
  const underHair = (hair) => { if (!hair) return headMesh; const I = headMesh.indices, P3 = headMesh.positions, keep = [], hid = new Uint8Array(P3.length / 3); for (let v = 0; v < hid.length; v++) hid[v] = hair.hides([P3[v * 3], P3[v * 3 + 1], P3[v * 3 + 2]]) ? 1 : 0; for (let i = 0; i < I.length; i += 3) if (!(hid[I[i]] && hid[I[i + 1]] && hid[I[i + 2]])) keep.push(I[i], I[i + 1], I[i + 2]); for (let v = 0; v < hid.length; v++) { const c = hair.tint([P3[v * 3], P3[v * 3 + 1], P3[v * 3 + 2]]); if (c) headMesh.colors.set(c, v * 3); } return compact({ ...headMesh, indices: keep }); };
  if (headOnly) { const J = new Array(BONES.length).fill([0, 0, 0]), hair = hairOn(J, []); return hair ? merge(underHair(hair), hair) : headMesh; }
  const mid = (b, k) => (box[b][k] + box[b][k + 1] + 1) / 2;
  const top = (b) => box[b][4];
  const has = (b) => box[b][1] >= 0;
  const joints = new Array(BONES.length);
  const center = (b) => [mid(b, 0), mid(b, 2)];
  const gmid = (bx, k) => (bx[k] + bx[k + 1] + 1) / 2;
  const torso = groupBox("torso") || box[B.spine], head = groupBox("head") || box[B.head];
  const hips = groupBox("hips") || box[B.hips];
  const hipRow = has(B.thighR) ? top(B.thighR) : hips[5] + 1;
  joints[B.hips] = P(W / 2, gmid(hips, 2), hipRow);
  joints[B.spine] = P(W / 2, gmid(torso, 2), torso[5] + 1);
  joints[B.neck] = P(W / 2, gmid(torso, 2), torso[4]);
  joints[B.head] = P(W / 2, gmid(head, 2), head[5] + 1);
  // LOS MIEMBROS, DE LAS VISTAS Y NO DE LOS VÓXELES: bajo un vestido largo el muslo y la canilla no tienen
  // vóxeles propios (son falda), pero la pierna sigue en su capa y el pie tiene que girar en el tobillo, no en
  // la cadera. El eje de la pierna es su canilla; el del brazo, su brazo.
  const frontBox = (part) => layerBox(V.front.parts.layers[part]);
  const sideBox = (part) => layerBox(V.side.parts.layers[part]);
  const axis = (part) => {
    const f = frontBox(part), sd = sideBox(part);
    return f && sd ? [(f[2] + f[3] + 1) / 2, (sd[2] + sd[3] + 1) / 2] : null;
  };
  for (const s of ["R", "L"]) {
    const arm = axis(`arm${s}.upper`);
    if (arm) {
      const at = (seg, bone) => { const f = frontBox(`arm${s}.${seg}`); if (f) joints[B[bone]] = P(arm[0], arm[1], f[0]); };
      at("upper", `upperArm${s}`); at("lower", `lowerArm${s}`); at("hand", `hand${s}`);
    }
    const leg = axis(`leg${s}.shin`) || axis(`leg${s}.thigh`);
    if (leg) {
      const at = (seg, bone) => { const f = frontBox(`leg${s}.${seg}`); if (f) joints[B[bone]] = P(leg[0], leg[1], f[0]); };
      at("thigh", `thigh${s}`); at("shin", `shin${s}`); at("shoe", `foot${s}`);
    }
  }
  if (joints[B.thighR]) joints[B.hips] = P(W / 2, gmid(hips, 2), floor - joints[B.thighR][1]);
  for (let b = 0; b < 16; b++) if (!joints[b]) joints[b] = joints[PARENT[b] > 15 ? B.spine : PARENT[b]] ? [...joints[PARENT[b]]] : [0, 0, 0];
  // ——— EL CUERPO (`body.js`): lo que era de cajas sale de la rejilla y se modela de una pieza; el bolso y la bufanda siguen en ella ———
  const skinTones = toneKey(profile.skin), BODY = new Set(["hips", "neck", "legR", "legL", "torso", "skirt", "armR", "armL"]);
  groups.forEach((G, g) => { if (BODY.has(G.id)) for (let i = 0; i < N; i++) if (owner[i] === g) bone[i] = -1; });
  const shoeTop = (id) => { const f = frontBox(`${id}.shoe`); return f ? f[0] : H; };
  const rowsOf = (part) => {
    const id = part.replace("shoe", "leg"), m = masks[id], out = [], cut = id.startsWith("leg") ? shoeTop(id) : H; if (!m) return out;
    for (let r = 0; r < H; r++) {
      if (id !== part ? r < cut || r >= floor : r >= cut) continue;
      const f = spanOf(m.F[r]), sd = spanOf(m.S[r]) || (out.length ? [out.at(-1).y0, out.at(-1).y1] : null); if (f && sd) out.push({ r, x0: f[0], x1: f[1], y0: sd[0], y1: sd[1] });
    }
    return out;
  };
  const clampRow = (g, r) => { const b = gbox[g]; return b[5] < 0 ? r : Math.max(b[4], Math.min(b[5], r)); };
  // (de costado Tsuru pinta el brazo y la pierna de allá más oscuros: el izquierdo toma el color del derecho, y la piel es la de la cara)
  const plain = (c) => { const hex = "#" + c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join(""); return skinTones.has(hex) ? rgb(profile.skin) : c; };
  const ink = (id, x, y, r, dir, foot) => { const twin = (dir < 2 || dir === 4) && masks[id.replace(/L$/, "R")] && dir < 2 ? id.replace(/L$/, "R") : id, g = masks[twin].gi, top = shoeTop(id); let q = clampRow(g, r); if (!foot && id.startsWith("leg")) q = Math.min(q, top - 1); return plain(faceColor(g, x, y, q, dir)); };
  const bareRow = new Map(), isSkin = (id, r) => { const k = id + r; if (!bareRow.has(k)) { const f = masks[id] && spanOf(masks[id].F[clampRow(masks[id].gi, r)]); const c = f && ink(id, Math.floor((f[0] + f[1]) / 2), 0, r, 2); bareRow.set(k, !!c && c.every((v, i) => Math.abs(v - rgb(profile.skin)[i]) < 0.003)); } return bareRow.get(k); };
  const build = buildOf(profile), worn = greedy(owner, bone, W, H, at, faceColor, P), t0 = torso[4], t1 = torso[5] + 1;
  // lo que cuelga delante del torso sale con la panza
  for (let i = 0; i < worn.skin.length; i++) if (worn.skin[i] === B.chest && worn.positions[i * 3] > joints[B.spine][0] + 1) worn.positions[i * 3] += Math.max(0, belly((floor - worn.positions[i * 3 + 1] - t0) / (t1 - t0), build));
  // EL CUELLO: la cabeza y todo lo que lleva encima suben, y el cuello se estira hasta ella
  lift = headMesh ? VOX.neckCells : 0; joints[B.head][1] += lift;
  if (headMesh) for (let i = 1; i < headMesh.positions.length; i += 3) headMesh.positions[i] += lift;
  for (let i = 0; i < worn.skin.length; i++) if (worn.skin[i] === B.head) worn.positions[i * 3 + 1] += lift;
  const sculpted = sculptBody({ profile, rowsOf, ink, isSkin, joints, B, P, W, lift });
  for (let b = 16; b < BONES.length; b++) if (!joints[b]) joints[b] = [...joints[PARENT[b]]];
  const hair = hairOn(joints, [sculpted, worn]);
  for (const m of [headMesh, hair]) faceBuild(m, profile, joints[B.head][1], floor - head[4] + lift, joints[B.head][0], m === hair ? 7 : 99);
  let mesh = merge(sculpted, worn); if (headMesh) mesh = merge(mesh, underHair(hair)); if (hair) mesh = merge(mesh, hair);
  const arms = headMesh && temples(profile, headMesh, V.front.parts.layers, floor + lift, ears.size ? Math.max(...[...ears.keys()].map((i) => P(0, Math.floor(i / W) % W + 1, 0)[0])) : null); if (arms) mesh = merge(mesh, arms);
  let tall = lift + floor - box.reduce((m, b) => (b[1] >= 0 ? Math.min(m, b[4]) : m), H); if (hair) for (let i = 1; i < hair.positions.length; i += 3) tall = Math.max(tall, hair.positions[i]);
  return { ...mesh, build, joints, tall, crown: crownRows(), bones: BONES, parent: PARENT };
}

/** Una malla sin los vértices que ninguna cara usa. */
function compact(m) {
  const at = new Map(), ids = [], indices = Uint32Array.from(m.indices, (i) => { let k = at.get(i); if (k === undefined) { at.set(i, k = ids.length); ids.push(i); } return k; }), pick = (A, n) => { if (!A) return A; const out = new A.constructor(ids.length * n); ids.forEach((i, k) => { for (let d = 0; d < n; d++) out[k * n + d] = A[i * n + d]; }); return out; };
  return { ...m, positions: pick(m.positions, 3), normals: pick(m.normals, 3), colors: pick(m.colors, 3), skin: pick(m.skin, 1), skin2: pick(m.skin2, 1), blend: pick(m.blend, 1), groups: pick(m.groups, 1), indices };
}

/** [primera, última] columna pintada de una fila, o null. */
function spanOf(row) {
  if (!row) return null;
  let a = -1, b = -1;
  for (let c = 0; c < row.length; c++) if (row[c]) { if (a < 0) a = c; b = c; }
  return a < 0 ? null : [a, b];
}

/**
 * LA CABEZA SOBRE EL CUELLO (`voxel.headBackCells`). De costado Tsuru dibuja la cara del chibi hacia adelante: el
 * cuello quedaba bajo la parte de atrás de la barbilla y en 3D la cabeza se veía corrida, separada del cuello. En la
 * vista de costado que se talla, las filas de la cabeza (hasta la barbilla) se corren hacia atrás, enteras: la cabeza
 * conserva su volumen, su forma y sus colores. El pelo que cae por la espalda, debajo de la barbilla, se queda pegado
 * a la espalda y se alarga hacia atrás lo mismo, para seguir la línea del pelo de la cabeza: corrida la cabeza sola,
 * su pelo quedaba separado del que cae, y parecía que el pelo salía del cuello.
 */
function alignHead(side, d) {
  const L = side.parts.layers, skull = L.head;
  if (!d || !skull) return side;
  let chin = -1;
  for (let r = skull.length - 1; r >= 0 && chin < 0; r--) if (skull[r].some(Boolean)) chin = r;
  if (chin < 0) return side;
  const back = (row) => { const out = new Array(row.length).fill(null); for (let c = d; c < row.length; c++) out[c - d] = row[c] ?? null; return out; };
  const rows = (grid) => grid.map((row, r) => (r <= chin ? back(row) : [...row]));
  const layers = Object.fromEntries(Object.entries(L).map(([k, grid]) => [k, rows(grid)]));
  const cells = rows(side.cells), tags = rows(side.parts.tags);
  // el pelo que cae: cada tramo de pelo bajo la barbilla gana `d` columnas atrás, del color de su borde
  const hair = layers.hair;
  if (hair) {
    for (let r = chin + 1; r < hair.length; r++) {
      const row = L.hair[r];
      for (let c = 0; c < row.length; c++) {
        if (!row[c] || row[c - 1]) continue;
        for (let k = Math.max(0, c - d); k < c; k++) {
          if (tags[r][k]) continue;
          hair[r][k] = row[c]; cells[r][k] = side.cells[r][c] ?? row[c]; tags[r][k] = "hair";
        }
      }
    }
  }
  return { ...side, cells, parts: { ...side.parts, layers, tags } };
}

/** Dos mallas en una: los índices de la segunda corren detrás de los vértices de la primera. */
function merge(a, b) {
  const nv = a.positions.length / 3;
  const cat = (x, y, T) => { const out = new T(x.length + y.length); out.set(x); out.set(y, x.length); return out; };
  const idx = new Uint32Array(a.indices.length + b.indices.length);
  idx.set(a.indices);
  for (let i = 0; i < b.indices.length; i++) idx[a.indices.length + i] = b.indices[i] + nv;
  return {
    positions: cat(a.positions, b.positions, Float32Array), normals: cat(a.normals, b.normals, Float32Array),
    colors: cat(a.colors, b.colors, Float32Array), skin: cat(a.skin, b.skin, Uint8Array), indices: idx,
    skin2: cat(a.skin2 || a.skin, b.skin2 || b.skin, Uint8Array), blend: cat(a.blend || new Uint8Array(a.skin.length), b.blend || new Uint8Array(b.skin.length), Uint8Array),
  };
}

/** La caja [fila0, fila1, col0, col1] de lo pintado en una capa, o null. */
function layerBox(grid) {
  if (!grid) return null;
  let r0 = Infinity, r1 = -1, c0 = Infinity, c1 = -1;
  grid.forEach((row, r) => row.forEach((hex, c) => {
    if (!hex) return;
    if (r < r0) r0 = r; if (r > r1) r1 = r;
    if (c < c0) c0 = c; if (c > c1) c1 = c;
  }));
  return r1 < 0 ? null : [r0, r1, c0, c1];
}

/** La última fila con algo pintado de una capa (o -1). */
function lastRow(grid) {
  if (!grid) return -1;
  for (let r = grid.length - 1; r >= 0; r--) if (grid[r].some(Boolean)) return r;
  return -1;
}

/** El color que más celdas ocupa de unas partes en una vista: el respaldo de una cara sin dibujo. */
function dominant(layers, parts) {
  const n = new Map();
  for (const part of parts) {
    const g = layers[part];
    if (!g) continue;
    for (const row of g) for (const hex of row) if (hex) n.set(hex, (n.get(hex) || 0) + 1);
  }
  let best = null, most = 0;
  for (const [hex, k] of n) if (k > most) { best = hex; most = k; }
  return best;
}
