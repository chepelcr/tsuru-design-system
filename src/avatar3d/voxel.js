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
import { HATS, edgeOf, sculptHat } from "./hats.js";
import { pixelate } from "./pixel.js";
import { packTop, phonesOn, sculptGear, wears, withoutGear } from "./gear.js";
import { hangHair } from "./hair.js";
import { belly, buildOf, faceBuild, sculptBody, skirtBones, slimArms, toneKey } from "./body.js";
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
  "hairB", "hairTipB", "hairR", "hairTipR", "hairL", "hairTipL",
  // la falda: el paño de adelante y el de atrás, de la cadera a la rodilla y de la rodilla al ruedo (`skeleton.js → drapeSkirt`)
  "skirtFore", "skirtForeTip", "skirtAft", "skirtAftTip"];
export const PARENT = [-1, 0, 16, 2, 17, 4, 5, 18, 7, 8, 0, 10, 11, 0, 13, 14, 1, 16, 16, 6, 6, 20, 6, 22, 9, 9, 25, 9, 27, 12, 15, 3, 31, 3, 33, 3, 35, 0, 37, 0, 39];
/** Los huesos en orden de padre a hijo. */
export const BONE_ORDER = (() => { const out = [], put = (p) => PARENT.forEach((q, b) => { if (q === p) { out.push(b); put(b); } }); put(-1); return out; })();
/** Una postura en reposo: un giro por hueso y la cadera en su sitio. */
export const restPose = () => ({ rot: new Float32Array(BONES.length * 3), root: [0, 0, 0] });
const B = Object.fromEntries(BONES.map((b, i) => [b, i]));

const VOX = TUNING.voxel;
// lo que se pone en la cabeza y la tapa por arriba (`carve` → la forma redonda de la cabeza)

// Los grupos que se tallan, en orden de PRIORIDAD (el último gana la celda que dos reclaman), y a qué hueso va.
// Los miembros se cortan por filas después; `paint` son las partes que sólo dan color.
const GROUPS = [
  { id: "hips", parts: ["hips"], bone: "hips", plan: "hips" },
  { id: "neck", parts: ["neck"], bone: "neck", plan: "head" },
  { id: "legR", parts: ["legR.thigh", "legR.shin", "legR.shoe"], limb: ["thighR", "shinR", "footR"], plan: "limb" },
  { id: "legL", parts: ["legL.thigh", "legL.shin", "legL.shoe"], limb: ["thighL", "shinL", "footL"], plan: "limb" },
  { id: "torso", parts: ["torso"], bone: "spine", plan: "torso" },
  { id: "skirt", parts: ["skirt"], bone: "hips", plan: "skirt" },
  { id: "armR", parts: ["armR.upper", "armR.lower", "armR.hand"], limb: ["upperArmR", "lowerArmR", "handR"], plan: "limb" },
  { id: "armL", parts: ["armL.upper", "armL.lower", "armL.hand"], limb: ["upperArmL", "lowerArmL", "handL"], plan: "limb" },
  { id: "head", parts: ["head"], bone: "head", plan: "head", nose: true },
  { id: "hair", parts: ["hair"], bone: "head", plan: "head" },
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
    seatDrop: seatDropOf(carved), build: carved.build, ball: Math.max(1, at("toeR")[0] - at("footR")[0]), grips: carved.grips, leg: legOf(carved), hipsAt: at("hips")[1] - at("thighR")[1] };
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
  // la cara se va redondeando hacia el lado: la patilla sale pegada a ella
  const at0 = (z) => { let x = -99; for (let i = 0; i < HP.length; i += 3) if (Math.abs(HP[i + 1] - y) < 1 && Math.abs(Math.abs(HP[i + 2]) - z) < 0.45) x = Math.max(x, HP[i]); return Math.min(front, x < -90 ? front : x); };
  // un listón que sigue una línea (adelante, a la derecha): su cara de afuera, la de adentro, la de arriba y la de abajo
  const face = (q, n) => { const at = out.p.length / 3; for (const p of q) { out.p.push(...p); out.n.push(...n); out.c.push(...ink); } out.i.push(at, at + 1, at + 2, at, at + 2, at + 3, at, at + 2, at + 1, at, at + 3, at + 2); };
  for (const s of [1, -1]) {
    const line = [[at0(E.lens - 0.1) + 0.06, E.lens - 0.1], [at0((E.lens + half) / 2) + 0.06, (E.lens + half) / 2 + 0.25], [front - turn, half + 0.02], [back, half + 0.02]].map(([x, z]) => [x, z * s]);
    for (let k = 0; k < 3; k++) {
      const [a, b] = [line[k], line[k + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l], o = n[0] + n[1] * s > 0 || (k === 2 && n[1] * s > 0) ? n : [-n[0], -n[1]];
      const at = (p, v, d) => [p[0] + o[0] * d, y + v, p[1] + o[1] * d];
      face([at(a, -h, t), at(b, -h, t), at(b, h, t), at(a, h, t)], [o[0], 0, o[1]]); face([at(a, h, 0), at(b, h, 0), at(b, h, t), at(a, h, t)], [0, 1, 0]); face([at(a, -h, 0), at(b, -h, 0), at(b, -h, t), at(a, -h, t)], [0, -1, 0]);
    }
  }
  const n = out.p.length / 3; return { positions: new Float32Array(out.p), normals: new Float32Array(out.n), colors: new Float32Array(out.c), skin: new Uint8Array(n).fill(B.head), indices: new Uint32Array(out.i) };
}

/** Hasta dónde sube un hueso desde su articulación; negativo si empieza más abajo (la canilla bajo una falda). */
const topOf = (carved, name) => { const b = BONES.indexOf(name); let t = -99; for (let i = 0; i < carved.skin.length; i++) if (carved.skin[i] === b) t = Math.max(t, carved.positions[i * 3 + 1] - carved.joints[b][1]); return t; };

/** LA TELA QUE CUELGA DE LA RODILLA Y LO QUE LE CABE ADENTRO (celdas), para `skeleton.js → drapeSkirt`: por filas desde la
 *  rodilla, hasta dónde llega adelante y atrás; el largo hasta el ruedo; y el zapato, en el marco del tobillo. */
function clothOf(carved, L) {
  const J = carved.joints, P = carved.positions, id = (n) => BONES.indexOf(n), tips = [id("skirtForeTip"), id("skirtAftTip")], knee = J[id("shinR")], ankle = J[id("footR")], shoe = [id("footR"), id("toeR")], rows = [], foot = { front: 0, back: 0, up: 0, down: 0 };
  let drop = 0, z0 = 99, z1 = -99; const uppers = [id("skirtFore"), id("skirtAft")], lap = {};
  for (let i = 0; i < carved.skin.length; i++) if (shoe.includes(carved.skin[i])) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    foot.front = Math.max(foot.front, x - ankle[0]); foot.back = Math.max(foot.back, ankle[0] - x); foot.up = Math.max(foot.up, y - ankle[1]); foot.down = Math.max(foot.down, ankle[1] - y);
  }
  // (el ruedo es redondo: cuenta lo que llega donde va el zapato, no en el centro)
  const bins = [];
  for (let i = 0; i < carved.skin.length; i++) if (tips.includes(carved.skin[i])) {
    const x = P[i * 3] - knee[0], d = knee[1] - P[i * 3 + 1], z = P[i * 3 + 2]; drop = Math.max(drop, d); if (Math.abs(z - (z0 + z1) / 2) > 3.2) continue;
    const r = bins[Math.max(0, Math.round(d))] ??= {}, q = r[Math.round(z)] ??= { front: 0, back: 0 }; q.front = Math.max(q.front, x); q.back = Math.max(q.back, -x);
  }
  // el paño de arriba, en las filas donde le pega la rodilla
  for (let i = 0; i < carved.skin.length; i++) if (uppers.includes(carved.skin[i])) {
    const x = P[i * 3] - knee[0], y = P[i * 3 + 1] - knee[1], z = P[i * 3 + 2]; if (y > 2.1 || Math.abs(z - (z0 + z1) / 2) > 3.2) continue;
    const q = lap[Math.round(y) + "," + Math.round(z)] ??= { front: 0, back: 0 }; q.front = Math.max(q.front, x); q.back = Math.max(q.back, -x);
  }
  const top = Object.fromEntries(["front", "back"].map((k) => [k, Math.min(...Object.values(lap).map((q) => q[k]).filter((n) => n > 1), 9)]));
  for (let i = 0; i < bins.length; i++) { const f = Object.values(bins[i] || {}), low = (k) => { const v = f.map((q) => q[k]).filter((n) => n > 1); return v.length ? Math.min(...v) : null; }; rows[i] = { front: low("front") ?? rows[i - 1]?.front ?? 2, back: low("back") ?? rows[i - 1]?.back ?? 2 }; }
  for (let i = 1; i < rows.length; i++) for (const k of ["front", "back"]) rows[i][k] = Math.max(rows[i][k], rows[i - 1][k] - 1); // (la última fila es la tapa de abajo: ahí sólo hay celdas de adentro)
  return { rows, top, drop, foot, a: J[id("thighR")][1] - knee[1], b: knee[1] - ankle[1], calf: L.shin.back, shin: L.shin.front };
}

/** LA PIERNA, MEDIDA (celdas): el muslo y la canilla son dos cajas que se traslapan en la rodilla. De cada una, hasta dónde sube y baja
 *  desde su articulación (`up`, `down`) y cuánto sale adelante y atrás (`front`, `back`); y lo mismo de la cadera, que sentada baja al ras del muslo. Con eso `gait.js → legBox` las encaja en escuadra al sentarse. */
const legs = new WeakMap();
function legOf(carved) {
  if (!carved.positions || !carved.skin) return null;
  let L = legs.get(carved); if (L) return L;
  // sólo la pierna: la tela de la falda, que va entre la cadera y el muslo (`blend`), hacía creer que el muslo era gordísimo, y la canilla se
  // estiraba para cerrar la rodilla con él: salía por encima de la falda
  const of = (name) => { const b = BONES.indexOf(name), J = carved.joints[b], P = carved.positions, q = { up: 0, down: 0, front: 0, back: 0 }; for (let i = 0; i < carved.skin.length; i++) if (carved.skin[i] === b && (name === "shinR" || !carved.blend?.[i])) { const y = P[i * 3 + 1] - J[1]; q.up = Math.max(q.up, y); q.down = Math.max(q.down, -y); q.front = Math.max(q.front, P[i * 3] - J[0]); q.back = Math.max(q.back, J[0] - P[i * 3]); } return q; };
  legs.set(carved, L = { thigh: of("thighR"), shin: of("shinR"), hips: of("hips") });
  // bajo una falda la canilla empieza en el ruedo, y ahí se queda: no sube a cerrar la rodilla, que es de la tela
  if (carved.skin.includes(BONES.indexOf("skirtForeTip"))) { L.under = topOf(carved, "shinR"); L.cloth = clothOf(carved, L); }
  return L.thigh.down && L.shin.down ? L : null;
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
  // lo que lleva puesto se modela sobre el cuerpo ya hecho (`hats.js`, `gear.js`), así que se talla sin eso. El cuerpo, además, SIN pelo,
  // para que el pelo que cae no le pinte la ropa; la cabeza y el pelo salen de sus propias vistas, con pelo y con la vincha, en la
  // contextura media: con un cuerpo ancho Tsuru corre de golpe lo que cae bajo la barbilla, y una trenza quedaba suelta en el aire (`hangHair` lo abre parejo)
  const bare = withoutGear(profile), tied = (profile.accessories || []).filter((q) => q.id === "headband");
  const V = views({ ...bare, hair: { ...profile.hair, style: "bald" } }), VH = views({ ...bare, weight: 0, accessories: [...bare.accessories, ...tied] });
  // la cabeza sobre el cuello; el busto talla la misma y la devuelve adelante para su bronce (`busts.js`)
  V.side = alignHead(V.side, headBackOf(profile)); VH.side = alignHead(VH.side, headBackOf(profile));
  const HEADED = new Set(["head", "hair"]), viewOf = (id) => (HEADED.has(id) ? VH : V);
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
  const backs = new Map([V, VH].map((q) => [q, Object.fromEntries(Object.entries(q.back.parts.layers).map(([k, g]) => [k, mirror(g)]))]));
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
  const headClaim = new Uint8Array(N), origHair = new Uint8Array(N);
  // EL PELO SE REDONDEA CON LA CABEZA: medido sobre su propia caja, el pelo de atrás de un corto es una cáscara de
  // cinco celdas de fondo y su planta la volvía un lente, así que a los lados asomaba una franja de piel entre el pelo
  // y la cara. Medido sobre la caja de cabeza y pelo juntos, sigue la curva de la cabeza
  let headMask = null;
  const withHead = (F, S) => headMask && {
    F: F.map((row, r) => Uint8Array.from(row, (v, c) => v | headMask.F[r][c])),
    S: S.map((row, r) => Uint8Array.from(row, (v, c) => v | headMask.S[r][c])),
  };
  for (const G of GROUPS) {
    const Q = viewOf(G.id), backLayers = backs.get(Q);
    const present = G.parts.filter((p) => Q.front.parts.layers[p] || Q.side.parts.layers[p] || backLayers[p]);
    if (!present.length) continue;
    let F, S, group = G;
    F = union([Q.front.parts.layers, G.back !== false ? backLayers : null], present);
    S = union([Q.side.parts.layers], present);
    const gi = groups.push(group) - 1;
    masks[G.id] = { F, S, gi };
    const plan = VOX.plan[G.plan] || null;
    let box = null;
    if (G.id === "hair") {
      claimCells(F, S, plan, (x, y, r) => { origHair[at(x, y, r)] = 1; }, withHead(F, S));
      S = napeHair(VH, wrapHair(VH, S), backLayers.hair);
      box = withHead(F, S);
    }
    if (G.id === "head") {
      headMask = { F, S };
      for (let r = 0; r < H; r++) for (let c = W - 1; c >= 0; c--) if (S[r][c]) { headFront[r] = c; break; }
    }
    claimCells(F, S, plan, (x, y, r) => {
      const i = at(x, y, r);
      owner[i] = gi;
      if (G.id === "head") headClaim[i] = 1;
    }, box);
  }
  // ——— LA NARIZ: lo que la vista de lado saca del perfil, con un ancho AUTORADO (`voxel.nose`) ———
  const headGi = groups.findIndex((G) => G.id === "head"), faceSide = VH.side.parts.layers.face, hairGi = groups.findIndex((G) => G.id === "hair");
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
  // Ahí el cráneo empieza donde termina el pelo o, sin pelo, una celda detrás del cuello, como en el dibujo ———
  {
    const skull = VH.side.parts.layers.head, hairG = groups.findIndex((G) => G.id === "hair");
    const neckBack = (VH.side.parts.layers.neck || []).map(spanOf).find(Boolean)?.[0] ?? -1;
    let full = 0;
    for (const row of skull || []) { const sp = spanOf(row); if (sp) full = Math.max(full, sp[1] - sp[0] + 1); }
    let chin = -1;
    for (let r = (skull?.length ?? 0) - 1; r >= 0 && chin < 0; r--) if (spanOf(skull[r])) chin = r;
    if (headGi >= 0 && neckBack > 0 && chin > 0) {
      // sólo abajo (la quijada): la coronilla también se angosta, pero ahí manda el pelo
      for (let r = chin - 3; r <= chin; r++) {
        const hs = spanOf(skull[r]);
        if (!hs || hs[1] - hs[0] + 1 >= full - 1) continue;
        let hairFront = -1;
        for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if (hairG >= 0 && owner[at(x, y, r)] === hairG) hairFront = Math.max(hairFront, y);
        const from = hairFront >= 0 ? hairFront + 1 : neckBack - 1;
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
  const fallback = groups.map((G) => dominant(viewOf(G.id).front.parts.layers, G.parts) || dominant(viewOf(G.id).side.parts.layers, G.parts) || "#888888");
  const neckGi = groups.findIndex((G) => G.id === "neck"), neckInk = neckGi >= 0 ? fallback[neckGi] : null;
  const faceColor = (gi, x, y, r, dir) => {
    let hex = null; const Q = viewOf(groups[gi].id);
    if (dir === 2) hex = colorFrom(Q.front, Q.front.parts.layers, gi, r, x); // mira al frente: +y es adelante… ver abajo
    else if (dir === 3) hex = colorFrom(Q.back, Q.back.parts.layers, gi, r, W - 1 - x);
    else if (dir === 0 || dir === 1) hex = colorFrom(Q.side, Q.side.parts.layers, gi, r, y, true);
    else if (dir === 4) hex = colorFrom(Q.front, Q.front.parts.layers, gi, r, x) || colorFrom(Q.side, Q.side.parts.layers, gi, r, y, true);
    else hex = colorFrom(Q.side, Q.side.parts.layers, gi, r, y, true) || colorFrom(Q.front, Q.front.parts.layers, gi, r, x);
    // EL CUELLO, DE LA PIEL DE LA CARA: Tsuru lo pinta en sombra (`skinShade`) para que se lea bajo la barbilla; en 3D
    // la sombra la pone la luz, y con la suya propia se veía de otro color que la cabeza
    if (gi === neckGi && (!hex || hex === neckInk)) hex = profile.skin;
    if (gi === headGi && ears.has(at(x, y, r))) hex = ears.get(at(x, y, r)); // la oreja, de su tono por todos lados
    // LA RAYA DEL PELO: Tsuru la pinta de piel arriba, al frente; en 3D era un rectángulo de piel sobre el pelo
    if (gi === hairGi && hex === profile.skin) hex = profile.hair?.color || null;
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
    const FH = VH.front.parts.layers.head, seenF = VH.front.parts.tags, sideH = VH.side.parts.layers.head;
    for (let r = 3; r < H - 3; r++) {
      const sp = spanOf(FH[r]), up = spanOf(FH[r - 3]), dn = spanOf(FH[r + 3]);
      if (!sp || !up || !dn) continue;
      const cols = [];
      for (let x = sp[0]; x < Math.min(up[0], dn[0]); x++) cols.push(x);
      for (let x = Math.max(up[1], dn[1]) + 1; x <= sp[1]; x++) cols.push(x);
      for (const x of cols) {
        if (seenF[r][x] !== "head") continue; // el pelo la tapa también en el dibujo
        const ink = VH.front.cells[r][x];
        // de costado: la mancha de la oreja (su mismo tono) o, si no se ve, el medio de la cabeza
        let y0 = -1, y1 = -1;
        sideH[r]?.forEach((v, y) => { if (v && VH.side.cells[r][y] === ink) { if (y0 < 0) y0 = y; y1 = y; } });
        if (y0 < 0) { const hs = spanOf(sideH[r]); if (!hs) continue; y0 = Math.round((hs[0] + hs[1]) / 2) - 1; y1 = y0 + 1; }
        let front = -1;
        for (let y = 0; y < W; y++) if (hairGi >= 0 && owner[at(x, y, r)] === hairGi) front = y;
        if (front >= y0 + 2) continue; // el pelo la tapa entera: corrida hasta delante de él asomaba en el cachete
        if (front >= y0) { y1 = front + (y1 - y0) + 1; y0 = front + 1; }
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
  // la caja de la forma redonda de la cabeza: la de siempre (con el pelo original de Tsuru)
  const shapeBox = [...gbox];
  let shared = null;
  if (headGi >= 0) {
    const sb = [W, -1, W, -1, H, -1];
    for (let r = 0; r < H; r++) for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const i = at(x, y, r), o = owner[i];
      if (o === headGi || (headClaim[i] && o === hairGi && !origHair[i])) grow(sb, x, y, r);
    }
    if (sb[1] >= 0) shapeBox[headGi] = sb;
  }
  if (headGi >= 0 && hairGi >= 0) {
    const sb = shapeBox[headGi];
    // EL PELO PEGADO A LA CABEZA (el rapado, el corto) se redondea con ella como UNA forma: con dos, el cráneo no se
    // redondeaba donde lo toca el pelo y atrás, abajo, la cabeza quedaba cuadrada. Pegado es que no sale de lo que
    // talló la cabeza ni por los lados, ni por atrás, ni por abajo (el afro, la melena y el pelo largo sí salen)
    const hb = shapeBox[hairGi], cb = [W, -1, W, -1, H, -1];
    for (let r = 0; r < H; r++) for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if (headClaim[at(x, y, r)]) grow(cb, x, y, r);
    if (sb[1] >= 0 && hb[1] >= 0 && hb[0] >= cb[0] && hb[1] <= cb[1] && hb[2] >= cb[2] && hb[3] <= cb[3] && hb[5] <= cb[5]) {
      shapeBox[headGi] = shapeBox[hairGi] = [Math.min(sb[0], hb[0]), Math.max(sb[1], hb[1]), Math.min(sb[2], hb[2]),
        Math.max(sb[3], hb[3]), Math.min(sb[4], hb[4]), Math.max(sb[5], hb[5])];
      shared = new Set([headGi, hairGi]);
    }
  }
  // LO QUE LLEVA EN LA CABEZA APRIETA EL PELO: de la orilla del sombrero para arriba, y debajo de los audífonos, sólo queda el cráneo
  const hat = profile.accessories?.find((q) => HATS.includes(q.id));
  let skull = null, lift = 0; // cuánto subió la cabeza sobre el cuello (`voxel.neckCells`)
  if (headGi >= 0 && shapeBox[headGi][1] >= 0) {
    // el cráneo entero, también donde el pelo le ganó la celda
    const q = [W, -1, W, -1, H, -1]; for (let r = 0; r < H; r++) for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if (headClaim[at(x, y, r)] && !ears.has(at(x, y, r))) grow(q, x, y, r); // sin las orejas: ensanchaban la gorra
    const lo = P(q[1] + 1, q[2], q[5] + 1), hi = P(q[0], q[3] + 1, q[4]);
    skull = { c: lo.map((v, k) => (v + hi[k]) / 2), h: lo.map((v, k) => (hi[k] - v) / 2) };
    const edge = hat && edgeOf(hat.id, skull), phones = wears(profile, "headphones") && !hat ? phonesOn(skull) : null;
    if (hairGi >= 0 && (edge || phones)) for (let r = 0; r < H; r++) for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const i = at(x, y, r); if (owner[i] !== hairGi) continue; const p = P(x + 0.5, y + 0.5, r + 0.5);
      if (edge ? p[1] > edge(p[0]) - 0.2 : Math.abs(p[2]) > skull.h[2] && phones.press(p[1], p[0]) > 0.4) { if (headClaim[i]) owner[i] = headGi; else { owner[i] = -1; bone[i] = -1; } }
    }
  }
  const chinRow = lastRow(VH.side.parts.layers.head);
  const [headMesh, hairMesh] = split(carveHead({ groups, gbox: shapeBox, keep: ears, shared, owner, bone, at, faceColor, P, W, H, floor, headBone: B.head, cut: profile.weight ? 1 : 0, hangs: (g, r) => g === hairGi && skull && floor - r < skull.c[1], whole: (g, r) => g === hairGi && r > chinRow }), hairGi);
  if (headOnly) return hairMesh ? merge(headMesh, hairMesh) : headMesh;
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
  const ink = (id, x, y, r, dir, foot) => { if (id === "torso" && dir < 2) { const f = masks.torso && spanOf(masks.torso.S[clampRow(masks.torso.gi, r)]); if (f && y > f[1] - 2) dir = 2; } const twin = (dir < 2 || dir === 4) && masks[id.replace(/L$/, "R")] && dir < 2 ? id.replace(/L$/, "R") : id, g = masks[twin].gi, top = shoeTop(id); let q = clampRow(g, r); if (!foot && id.startsWith("leg")) q = Math.min(q, top - 1); return plain(faceColor(g, x, y, q, dir)); };
  const bareRow = new Map(), isSkin = (id, r) => { const k = id + r; if (!bareRow.has(k)) { const f = masks[id] && spanOf(masks[id].F[clampRow(masks[id].gi, r)]); const c = f && ink(id, Math.floor((f[0] + f[1]) / 2), 0, r, 2); bareRow.set(k, !!c && c.every((v, i) => Math.abs(v - rgb(profile.skin)[i]) < 0.003)); } return bareRow.get(k); };
  const build = buildOf(profile), worn = greedy(owner, bone, W, H, at, faceColor, P);
  // EL CUELLO: la cabeza y todo lo que lleva encima suben, y el cuello se estira hasta ella
  lift = headMesh ? VOX.neckCells : 0; joints[B.head][1] += lift;
  for (const m of [headMesh, hairMesh]) if (m) for (let i = 1; i < m.positions.length; i += 3) m.positions[i] += lift;
  if (skull) skull.c[1] += lift;
  for (let i = 0; i < worn.skin.length; i++) if (worn.skin[i] === B.head) worn.positions[i * 3 + 1] += lift;
  const PX = VOX.pixels, fine = new Set(BONES.map((b, k) => (/hand|thumb|index|finger|foot|toe/i.test(b) ? k : -1))), gearCells = { sizeOf: () => 2, shell: true };
  const smooth = sculptBody({ profile, rowsOf, ink, isSkin, joints, B, P, W, lift });
  for (const s of ["Fore", "Aft"]) for (const [b, leg] of [[`skirt${s}`, "thigh"], [`skirt${s}Tip`, "shin"]]) joints[B[b]] = [...joints[B[leg + "R"]].slice(0, 2), (joints[B[leg + "R"]][2] + joints[B[leg + "L"]][2]) / 2];
  for (let b = 16; b < BONES.length; b++) if (!joints[b]) joints[b] = [...joints[PARENT[b]]];
  // EL CUERPO, EN CUADRITOS (`pixel.js`): del tamaño del pixel art, y las manos y los pies a la mitad, para que tengan dedos
  const cloth = skirtBones(joints, B), sculpted = slimArms(cloth.line(pixelate(smooth, { bone: cloth.at, sizeOf: (b) => (fine.has(b) ? 2 : 1), grow: (b, i) => (b === B.hips && i > 3 ? 0.022 : i === 0 ? 0.01 : /foot|toe/.test(BONES[b]) ? 0.02 : smooth.cuffed && (b === B.shinR || b === B.shinL) ? PX.cuffK : 0), paint: toesOf({ profile, joints, B, K: PX.toes }) })), smooth.bare, B, joints, smooth.skinInk, smooth.handSize);
  const loose = hangHair(hairMesh, { skull, chin: joints[B.head][1], joints, B, K: VOX.hair, fat: Math.max(0, profile.weight || 0) / 2, pack: profile.bag?.id === "backpack" ? { top: packTop(joints, B), back: backOf(sculpted, packTop(joints, B) - 2, B) } : null });
  const gear = (phase, more) => sculptGear({ profile, body: sculpted, skull, joints, B, phase, ...more }), scarf = pixelate(gear("under"), gearCells);
  for (const [m, reach] of [[headMesh, 99], [hairMesh, 7]]) faceBuild(m, profile, joints[B.head][1], floor - head[4] + lift, joints[B.head][0], reach); // los cachetes de cada contextura
  let topper = null;
  if (skull && hat) { // EL SOMBRERO, A LA MEDIDA: la cabeza ya con sus cachetes, y el pelo que asoma justo debajo de la orilla
    const rim = edgeOf(hat.id, skull), F = TUNING.voxel.hats.fit, tuck = TUNING.voxel.hats.tuck, sized = fitted(headMesh, hairMesh, skull, rim, F);
    // el pelo abierto entra apretado: a la orilla del sombrero llega a su medida, y de ahí para abajo se abre
    if (hairMesh) for (let i = 0; i < hairMesh.positions.length; i += 3) {
      const Q = hairMesh.positions, low = Math.max(0, rim(Q[i]) - Q[i + 1] - 1) * F.flare, x = Q[i] - sized.c[0], z = Q[i + 2] - sized.c[2], e = TUNING.voxel.round.shape.head.exp;
      const out = (Math.abs(x / (sized.h[0] + low)) ** e + Math.abs(z / (sized.h[2] + low)) ** e) ** (1 / e); if (out > 1) { Q[i] = sized.c[0] + x / out; Q[i + 2] = sized.c[2] + z / out; }
    }
    for (const m of [headMesh, hairMesh]) if (m) for (let i = 0; i < m.positions.length; i += 3) { // lo que queda tapado se mete un poco: no roza el sombrero por dentro
      const Q = m.positions, up = Q[i + 1] - rim(Q[i]) - tuck.from; if (up <= 0) continue; const k = 1 - tuck.in * Math.min(1, up / tuck.over);
      for (const [o, v] of [[0, sized.c[0]], [2, sized.c[2]]]) Q[i + o] = v + (Q[i + o] - v) * k; Q[i + 1] = Math.min(Q[i + 1], skull.c[1] + skull.h[1] * (1 - tuck.in));
    }
    topper = pixelate(sculptHat({ id: hat.id, hex: pieceColor("accessory", hat), skull: sized, exp: TUNING.voxel.round.shape.head.exp, bone: B.head }), { ...gearCells, free: inSkull(sized) });
  }
  const extras = pixelate(gear("over", { head: headMesh, hair: hairMesh, hat: hat && !TUNING.voxel.hats.kinds[hat.id].brim ? topper : null, loose }), gearCells);
  const drum = gear("drum"); // liso, sin armarlo en cuadritos: redondo de verdad
  let mesh = sculpted; for (const m of [worn, scarf, extras, drum, headMesh, hairMesh, topper]) if (m?.indices.length) mesh = merge(mesh, m);
  const arms = headMesh && temples(profile, headMesh, V.front.parts.layers, floor + lift, ears.size ? Math.max(...[...ears.keys()].map((i) => P(0, Math.floor(i / W) % W + 1, 0)[0])) : null); if (arms) mesh = merge(mesh, arms);
  let tall = lift + floor - box.reduce((m, b) => (b[1] >= 0 ? Math.min(m, b[4]) : m), H); for (const m of [hairMesh, topper]) if (m) for (let i = 1; i < m.positions.length; i += 3) tall = Math.max(tall, m.positions[i]);
  // `trunk`: cuántos índices, desde el primero, son del cuerpo y su ropa (lo que un manto envuelve)
  // `drum`: el parche del tambor de la banda (centro, eje y radio, en celdas), para quien le ponga los palillos
  // `grips`: la mano que va cerrada porque lleva algo (la cartera)
  return { ...mesh, grips: profile.bag?.id === "handbag" ? { L: TUNING.voxel.body.hand.grip.curl } : null, drum: drum?.drum || null, trunk: sculpted.indices.length, build, joints, tall, crown: crownRows(), bones: BONES, parent: PARENT };
}

/** Una malla sin los vértices que ninguna cara usa. */
function compact(m) {
  const at = new Map(), ids = [], indices = Uint32Array.from(m.indices, (i) => { let k = at.get(i); if (k === undefined) { at.set(i, k = ids.length); ids.push(i); } return k; }), pick = (A, n) => { if (!A) return A; const out = new A.constructor(ids.length * n); ids.forEach((i, k) => { for (let d = 0; d < n; d++) out[k * n + d] = A[i * n + d]; }); return out; };
  return { ...m, positions: pick(m.positions, 3), normals: pick(m.normals, 3), colors: pick(m.colors, 3), skin: pick(m.skin, 1), skin2: pick(m.skin2, 1), blend: pick(m.blend, 1), groups: pick(m.groups, 1), indices };
}

/** La cabeza y el pelo, que se tallan juntos, en sus dos mallas. */
function split(m, hairGi) {
  if (!m) return [null, null];
  const of = (mine) => { const I = []; for (let i = 0; i < m.indices.length; i += 3) if ((m.groups[m.indices[i]] === hairGi) === mine) I.push(m.indices[i], m.indices[i + 1], m.indices[i + 2]); return I.length ? compact({ ...m, indices: I }) : null; };
  return [of(false), of(true)];
}
/** Hasta dónde llega la espalda alrededor de la altura `y`. */
function backOf(m, y, B) { let x = 0; for (let i = 0; i < m.skin.length; i++) if ((m.skin[i] === B.chest || m.skin[i] === B.spine) && Math.abs(m.positions[i * 3 + 1] - y) < 2) x = Math.min(x, m.positions[i * 3]); return x; }
/** Lo que queda bien adentro del cráneo no se dibuja: el sombrero es hueco. */
/** El cráneo que se pone el sombrero: lo ancho y lo largo de la cabeza y del pelo a la altura de la orilla, con un tope para el pelo muy abierto. */
function fitted(head, hair, skull, rim, F) {
  const lo = [1e9, 1e9], hi = [-1e9, -1e9];
  for (const [m, a, b] of [[head, -F.below, F.above], [hair, -F.hair, 0]]) if (m) for (let t = 0; t < m.indices.length; t++) {
    const p = m.indices[t] * 3, q = m.indices[t % 3 === 2 ? t - 2 : t + 1] * 3, P = m.positions; // por las orillas de cada cara, que pueden cruzar la franja sin tener un vértice en ella
    for (let k = 0; k < 4; k++) { const f = k / 4, x = P[p] + (P[q] - P[p]) * f, y = P[p + 1] + (P[q + 1] - P[p + 1]) * f - rim(x), z = P[p + 2] + (P[q + 2] - P[p + 2]) * f; if (y < a || y > b) continue; lo[0] = Math.min(lo[0], x); hi[0] = Math.max(hi[0], x); lo[1] = Math.min(lo[1], z); hi[1] = Math.max(hi[1], z); }
  }
  const { c, h } = skull; if (hi[0] < lo[0]) return skull;
  const side = (k, v, w) => Math.min(Math.max(v, w * F.min), w * F.max), x0 = c[0] - side(0, c[0] - lo[0], h[0]), x1 = c[0] + side(0, hi[0] - c[0], h[0]);
  return { c: [(x0 + x1) / 2, c[1], c[2]], h: [(x1 - x0) / 2, h[1], side(1, Math.max(hi[1] - c[2], c[2] - lo[1]), h[2])] };
}
const inSkull = ({ c, h }) => (p) => p.reduce((v, q, k) => v + Math.abs((q - c[k]) / (h[k] - 1.4)) ** 2.6, 0) < 1;

/** LOS DEDOS DEL PIE, PINTADOS (`voxel.pixels.toes`): rayitas en la puntera de un pie descubierto, y la V de la sandalia de dedo. */
function toesOf({ profile, joints: J, B, K }) {
  const kind = profile.shoes?.id, thong = kind === "flipflops"; if (!thong && kind !== "sandals") return null;
  const skin = rgb(profile.skin), dark = skin.map((v) => v * K.lineK), strap = rgb(pieceColor("shoes", profile.shoes)), same = (c) => c.every((v, i) => Math.abs(v - skin[i]) < 0.02);
  return (p, dir, col, b) => {
    const R = b === B.footR || b === B.toeR; if (!R && b !== B.footL && b !== B.toeL) return null;
    if (dir[1] < 0 || !same(col)) return null;
    const foot = J[B[R ? "footR" : "footL"]], u = (p[2] - foot[2]) * (R ? -1 : 1), x = p[0] - J[B[R ? "toeR" : "toeL"]][0]; // u: hacia el dedo gordo
    if (thong && dir[1] > 0) { const d = K.post - x; if (d >= 0 && d < K.vCells && Math.abs(Math.abs(u - K.gapAt) - d * K.vSlope) < 0.36) return strap; }
    return x > K.from && K.lines.some((q) => Math.abs(u - q) < 0.26) ? dark : null;
  };
}

/** [primera, última] columna pintada de una fila, o null. */
function spanOf(row) {
  if (!row) return null;
  let a = -1, b = -1;
  for (let c = 0; c < row.length; c++) if (row[c]) { if (a < 0) a = c; b = c; }
  return a < 0 ? null : [a, b];
}

/**
 * EL PELO ENVUELVE LA CABEZA (`voxel.hairWrap`). De costado Tsuru dibuja el pelo detrás de la oreja; de frente, el
 * flequillo sobre la frente y los mechones a los lados de la cara. Cruzadas tal cual, los mechones quedaban detrás
 * de la cara —un bloque de piel por delante del pelo— y la frente asomaba una columna de piel delante del
 * flequillo. Fila por fila, sólo hacia adelante: donde el frente cruza la cara con pelo (el flequillo, la coronilla)
 * el pelo llega hasta la frente; donde sólo lo tiene a los lados, sigue por los costados hasta `faceCells` de la
 * cara, que queda a la vista.
 */
/**
 * EL PELO DE LA NUCA. De costado Tsuru corta el afro dos filas antes que la quijada, pero de espalda lo pinta hasta la
 * barbilla; tallado con el costado, el afro terminaba arriba y la quijada colgaba debajo, oscura con la barba. Las
 * filas que la espalda tiene de pelo y el costado no, se llenan detrás de la quijada: desde el borde de atrás del pelo
 * hasta dos celdas antes del cuello, así la quijada empieza una celda detrás de él, como la barbilla del dibujo. Donde
 * la espalda tampoco tiene pelo (la nuca del corto y del rapado) la piel se sigue viendo.
 */
function napeHair(V, S, back) {
  const skull = V.side.parts.layers.head;
  const neckBack = (V.side.parts.layers.neck || []).map(spanOf).find(Boolean)?.[0] ?? -1;
  if (!skull || !back || neckBack <= 1) return S;
  let chin = -1, last = -1;
  for (let r = skull.length - 1; r >= 0 && chin < 0; r--) if (spanOf(skull[r])) chin = r;
  for (let r = Math.min(chin, S.length - 1); r >= 0 && last < 0; r--) if (spanOf(S[r])) last = r;
  if (chin < 0 || last < 0 || last >= chin) return S;
  const from = spanOf(S[last])[0], out = S.map((row) => Uint8Array.from(row));
  for (let r = last + 1; r <= chin; r++) {
    if (!spanOf(back[r])) continue;
    for (let c = from; c <= neckBack - 2; c++) out[r][c] = 1;
  }
  return out;
}

function wrapHair(V, S) {
  // lo que SE VE de frente (la etiqueta de cada celda), no la capa del pelo: ésa trae también la melena que Tsuru
  // pinta detrás de la cabeza, y entonces el medio de la cara contaba como flequillo
  const skull = V.side.parts.layers.head, skullF = V.front.parts.layers.head, seen = V.front.parts.tags;
  if (!skull || !skullF || !seen) return S;
  const hairAt = (r, c) => seen[r]?.[c] === "hair";
  // el fondo entero de la cabeza: abajo, donde la quijada se angosta hacia la barbilla, el pelo no la acompaña (se
  // metía entre la barbilla y el cuello como unas marquitas oscuras)
  let full = 0;
  for (const row of skull) { const sp = spanOf(row); if (sp) full = Math.max(full, sp[1] - sp[0] + 1); }
  const neckBack = (V.side.parts.layers.neck || []).map(spanOf).find(Boolean)?.[0] ?? -1;
  const H = S.length, kind = new Int8Array(H); // 0 nada, 1 flequillo, 2 a los lados (3 su hueco), 4 la quijada
  for (let r = 0; r < H; r++) {
    const hs = spanOf(skull[r]), hf = spanOf(skullF[r]);
    if (!hs || !hf || !spanOf(S[r])) continue;
    const mid = (hf[0] + hf[1]) / 2;
    if (hairAt(r, Math.floor(mid)) || hairAt(r, Math.ceil(mid))) { kind[r] = 1; continue; }
    // pelo a los lados de la cara: afuera de la cabeza, o encima de la oreja (la celda del borde)
    const beside = hairAt(r, hf[0] - 1) || hairAt(r, hf[1] + 1) || hairAt(r, hf[0]) || hairAt(r, hf[1]);
    if (beside && hs[1] - hs[0] + 1 >= full - 1) kind[r] = 2;
    else if (beside && neckBack > 0) kind[r] = 4; // la quijada, donde se angosta
  }
  // los rizos tienen el borde ondulado: una o dos filas sin pelo junto a la cara entre filas que sí lo tienen no
  // cortan el mechón (si no, el pelo bajaba en unas filas sí y en otras no, y la mejilla salía rayada)
  for (let r = 1; r < H - 1; r++) {
    if (kind[r]) continue;
    const hs = spanOf(skull[r]);
    if (!hs || hs[1] - hs[0] + 1 < full - 1) continue;
    const up = kind[r - 1] === 2 || (r > 1 && kind[r - 2] === 2), dn = kind[r + 1] === 2 || (r + 2 < H && kind[r + 2] === 2);
    if (up && dn) kind[r] = 3;
  }
  const out = S.map((row) => Uint8Array.from(row));
  for (let r = 0; r < H; r++) {
    if (!kind[r]) continue;
    const hs = spanOf(skull[r]), hr = spanOf(out[r]) || spanOf(out[r - 1]) || spanOf(out[r + 1]);
    if (!hs || !hr) continue;
    // la quijada: por detrás, hasta donde empieza el cuello, sin pasarlo (si no, la barbilla asomaba atrás del cuello)
    const to = kind[r] === 1 ? hs[1] : kind[r] === 4 ? neckBack - 1 : hs[1] - VOX.hairWrap.faceCells;
    for (let c = hr[0]; c <= to; c++) out[r][c] = 1;
  }
  return out;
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
