// gait.js — EL PASO: CAMINAR, TROTAR Y CORRER CON LOS PIES EN EL SUELO.
//
// Dos mitades, y la división es lo que hace que los pies no resbalen:
//
// * `advanceGait` es del JUEGO: corre con la física y avanza la fase con la DISTANCIA que la persona de
//   verdad recorrió (no con el tiempo), así que contra una pared no camina en el lugar y a más velocidad
//   el paso se alarga solo. Guarda el largo del paso en METROS (`stepM`).
// * `gaitPose` es del DIBUJO: con esa fase y ese largo pone cada pie en un objetivo del suelo —fijo
//   mientras apoya, en un arco mientras vuela— y resuelve cadera y rodilla con un IK de dos huesos. Como el
//   pie que apoya retrocede exactamente lo que el cuerpo avanza, no resbala.
//
// La tabla es del registro (`avatars.json → gait`): caminar, trotar y correr se MEZCLAN por velocidad, sin
// saltos entre uno y otro. Puro: sin DOM ni three.js.
import TUNING from "./tuning.json";
import { restPose } from "./voxel.js";
import { curlHand } from "./skeleton.js";
import { cumbiaPose, mirrorPose } from "./cumbia.js";
import { TICOS } from "./ticos.js";

const G = TUNING.gait;
/**
 * LA EXAGERACIÓN DE LA CÁMARA LIBRE: cuánto más grande que de verdad se ve todo lo que toma sus proporciones
 * reales —la gente a pie y el vehículo del jugador—, el MISMO número para los dos. Era un 1,8 aparte para el
 * vehículo (la exageración de la gente de 3,2 m) y, con la gente a 2 m, la moto quedaba más alta que su chofer.
 */
export const FREE_K = G.scale.walkTopM / G.scale.humanM;
const STEPS = [G.walk, G.jog, G.run];
const KEYS = ["duty", "liftK", "bobK", "leanDeg", "armSwingDeg", "elbowDeg", "twistDeg", "swingReachK", "liftEarly", "toeDeg", "heelDeg", "swayCells", "dropDeg"];
const RAD = Math.PI / 180;
// lo que un tramo de la tabla puede no decir: el pie en el aire llega hasta donde apoya y sube parejo
const DEFAULTS = { swingReachK: 1, liftEarly: 1, toeDeg: 0, heelDeg: 0, swayCells: 0, dropDeg: 0 };
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);

/** Los parámetros del paso a una velocidad (m/s): cada tramo de la tabla, mezclado con el siguiente. */
export function gaitParams(speed, out = {}) {
  let lo = G.standMS, k = 0;
  for (; k < STEPS.length - 1 && speed > STEPS[k].upToMS; k++) lo = STEPS[k].upToMS;
  const S = STEPS[k], t = clamp((speed - lo) / Math.max(1e-6, S.upToMS - lo), 0, 1);
  out.stride = mix(S.stride[0], S.stride[1], t);
  // los demás parámetros se funden hacia el tramo siguiente en el último quinto del tramo
  const N = STEPS[Math.min(k + 1, STEPS.length - 1)], blend = k < STEPS.length - 1 ? smooth(clamp((t - 0.8) / 0.2, 0, 1)) : 0;
  for (const key of KEYS) out[key] = mix(S[key] ?? DEFAULTS[key], N[key] ?? DEFAULTS[key], blend);
  return out;
}

/** Un estado de paso nuevo (quieto). `own`: cada quien se mece y mira a su tiempo, y dos personas paradas no van al unísono. */
let born = 0;
export function newGait() {
  return { phase: 0, speed: 0, stepM: 0, t: 0, own: (born++ * 2.399963) % TAU };
}

/**
 * Avanza el paso: `movedM` metros recorridos en `dt` segundos por alguien con la cadera a `hipM` metros. La
 * velocidad se suaviza (la del jugador cambia de golpe con el joystick y el paso no tiene que hacerlo).
 */
export function advanceGait(st, movedM, dt, hipM) {
  st.t += dt;
  const raw = dt > 0 ? movedM / dt : 0;
  st.speed += (raw - st.speed) * (1 - Math.exp(-dt * 10));
  const P = gaitParams(st.speed);
  // el paso de la tabla, acortado si el pie que apoya tendría que alejarse más de `sweepMaxK` (sweep = paso × duty)
  st.stepM = Math.max(0.2 * hipM, Math.min(P.stride * hipM, G.sweepMaxK * hipM / P.duty));
  // UNA vuelta de fase son DOS pasos: el cuerpo avanza 2 × paso
  st.phase = (st.phase + movedM / (2 * st.stepM)) % 1;
  return st;
}

/**
 * La pose: rotaciones de los huesos (`out.rot`, x/y/z por hueso, en el orden de `voxel.js → BONES`) y el
 * corrimiento de la cadera (`out.root`, en celdas). `rig` sale del modelo tallado: alturas de cadera, rodilla
 * y tobillo en celdas, y `cellM` metros por celda a la estatura con que se dibuja.
 * `opts.seated` sienta a la persona (silla de ruedas, banca, vehículo).
 */
export function gaitPose(st, rig, out = restPose(), opts = {}) {
  const rot = out.rot;
  rot.fill(0);
  out.root[0] = out.root[1] = out.root[2] = 0;
  out.offset = out.fit = null;
  const a = rig.hip - rig.knee, b = rig.knee - rig.ankle, L = a + b;
  const G0 = G.idle.grip + (G.run.grip - G.idle.grip) * smooth(clamp((st.speed - 2) / 1.6, 0, 1)); curlHand(rot, "R", Math.max(G0, rig.grips?.R || 0)); curlHand(rot, "L", Math.max(G0, rig.grips?.L || 0));
  if (opts.seated) { seatPose(rig, out, a, b, opts.feet); armsPose(rot, opts.arms, st.t, opts.ph); swayHair(st, rot, 0); return out; }
  // quien va montado se mueve con su montura, no con sus pies: sentado, el paso se apaga entero (piernas, brazos y rebote)
  legsAndArms(opts.rider ? { ...st, speed: st.speed * (1 - opts.rider.seated) } : st, rig, out, a, b, L);
  // La reverencia se articula desde la cintura, con ambos pies plantados.
  if (st.bow) {
    rot[5] -= st.bow;           // columna
    rot[11] -= st.bow * 0.35;  // cabeza
  }
  if (opts.rider) {
    const { seated, swing, bench, side = 1 } = opts.rider;
    const k = Math.max(seated, swing);
    // La pelvis se apoya a la altura de la silla. Muslo hacia afuera y rodilla doblada hacia el estribo.
    for (const i of [10, 13]) {
      const sign = i === 10 ? 1 : -1;
      const pass = sign === side ? swing : 0;
      rot[i * 3] = -sign * (bench ? 0 : 0.82 * seated + 1.68 * pass);
      rot[i * 3 + 2] = mix(rot[i * 3 + 2], (bench ? 86 : 62) * RAD, seated) - pass * 0.65;
      rot[(i + 1) * 3 + 2] = mix(rot[(i + 1) * 3 + 2], -86 * RAD, seated) - pass * 0.65;
      rot[(i + 2) * 3] = sign * (bench ? 0 : 0.7 * seated);
      rot[(i + 2) * 3 + 2] = seated * (bench ? 0 : 0.42);
    }
    // en el banco del trineo la que se apoya es la PERSONA, no la articulación: la cadera sube lo que queda del
    // muslo y la pelvis por debajo de ella (`voxel.js → seatDropOf`), o se hundía en el asiento
    out.root[1] = mix(out.root[1], (typeof bench === "number" ? bench : 0.41) / rig.cellM - rig.hip + (bench ? rig.seatDrop || 0 : 0), seated);
    // EN EL BANCO, RODILLAS EN ESCUADRA Y LOS PIES EN EL PISO DEL TRINEO (la raíz): con la canilla a plomo, a la
    // estatura del juego el pie atravesaba el piso
    if (bench && seated > 0.5) {
      const { rot: [th, kn, ft], A, B } = seatedLegs(a, b, rig.hip + out.root[1] - rig.ankle, rig), k = clamp(seated * 2 - 1, 0, 1);
      for (const i of [10, 13]) {
        if ((i === 10 ? 1 : -1) === side && swing > 0) continue;
        rot[i * 3 + 2] = mix(rot[i * 3 + 2], th, seated); rot[(i + 1) * 3 + 2] = mix(rot[(i + 1) * 3 + 2], kn, seated);
        rot[(i + 2) * 3 + 2] = mix(rot[(i + 2) * 3 + 2], ft, seated);
        legBox(out, rig, i, mix(a, A, k), mix(b, B, k), k);
      }
    }
    if (opts.rider.girthM && seated > 0) astride(rig, out, a, b, opts.rider, side);
    rot[5] = -0.19 * swing - 0.05 * k;
  }
  if (DANCES[opts.arms]) DANCES[opts.arms](rig, out, a, b, opts.ph || 0, !!opts.reach && !opts.reach.R, (opts.reach?.strideM || 0) / rig.cellM);
  else armsPose(rot, opts.arms, st.t, opts.ph);
  // con falda se corre con el talón más bajo: la patada de atrás no pasa de `kickMax`, y el pie conserva su ángulo
  if (rig.leg?.cloth) for (const t of [10, 13]) { const d = -TUNING.voxel.body.skirt.kickMax - (rot[t * 3 + 2] + rot[(t + 1) * 3 + 2]); if (d > 0 && !out.fit?.[t]) { rot[(t + 1) * 3 + 2] += d; rot[(t + 2) * 3 + 2] -= d; } }
  for (const t of [10, 13]) if (!out.fit?.[t]) legBox(out, rig, t, a, b, 0); // andando también: la rodilla cierra en su ángulo
  swayHair(st, rot, opts.rider ? st.speed * (1 - opts.rider.seated) : st.speed, DANCES[opts.arms] ? opts.ph || 0 : null);
  return out;
}

/**
 * EL PELO QUE CUELGA (`hair.js`), en sus tres cadenas. Lo que se sabe del paso va aquí —se queda atrás con la velocidad, salta con cada pisada
 * y se mece de lado—, y lo que no (`st.hair`: un giro, un frenazo, un salto) lo pone el resorte de `pushHair`. Nunca entra al cuerpo.
 */
const HB = 31;
export function swayHair(st, rot, speed, beat = null) {
  const H = G.hair, go = clamp(speed / 1.2, 0, 1.8), ph = ((beat ?? st.phase) - H.lag) * TAU, k = beat != null ? 1.5 : go, air = Math.sin(st.t * 1.3 + (st.own || 0)) * H.idleDeg, V = st.hair;
  const back = Math.min(speed, 6) * H.dragDeg + k * H.bounceDeg * (1 + Math.sin(ph * 2)) + H.idleDeg + air + (V ? V.x : 0), side = k * H.sideDeg * Math.sin(ph) + air * 0.6 + (V ? V.z : 0);
  // la cabeza que se agacha o se echa atrás: el pelo sigue cayendo a plomo
  const nod = (rot[5] + rot[8] + rot[11] + rot[16 * 3 + 2]) / RAD, set = (b, x, z) => { for (const [i, q] of [[b, 1], [b + 1, H.tipK]]) { rot[i * 3] = clamp(x * q, -H.maxDeg, H.maxDeg) * RAD; rot[i * 3 + 2] = clamp(z * q, -H.maxDeg, H.maxDeg) * RAD; } };
  const lift = V ? Math.max(0, V.y) : 0;
  set(HB, side, -Math.max(-H.inDeg, back * 0.55 + lift + Math.max(0, nod)));
  // a los lados: hacia afuera libre, hacia el cuello casi nada
  set(HB + 2, -Math.max(-H.inDeg, -side + lift), -back * 0.5 - nod * 0.8);
  set(HB + 4, Math.max(-H.inDeg, side + lift), -back * 0.5 - nod * 0.8);
}

/** Empuja el resorte del pelo con lo que hizo su dueña en `dt` s: `f` y `s` (m/s, adelante y a su derecha), `up` (m/s) y `turn` (rad/s). */
export function pushHair(st, f, s, up, turn, dt) {
  const H = G.hair, V = (st.hair ??= { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, f, s, up }); if (!(dt > 0)) return V;
  const kick = (now, was) => clamp((now - was) / dt, -40, 40), want = [kick(f, V.f) * H.pushK / RAD * 0.35, -up * H.fallK / RAD, (kick(s, V.s) * H.pushK * 0.35 + turn * H.turnK) / RAD];
  V.f = f; V.s = s; V.up = up;
  for (let left = dt; left > 1e-6; left -= 1 / 60) { const h = Math.min(left, 1 / 60); [["x", "vx"], ["y", "vy"], ["z", "vz"]].forEach(([q, v], i) => { V[v] += ((want[i] - V[q]) * H.stiff - V[v] * H.damp) * h; V[q] = clamp(V[q] + V[v] * h, -H.maxDeg, H.maxDeg); }); }
  return V;
}

/**
 * LOS BAILES (el público y el DJ de la feria): el cuerpo entero, no sólo los brazos. `ph` es el compás —una vuelta, dos
 * tiempos—, así que toda la gente cae junta en el golpe. `stand` mueve la cadera (corrida a un lado, abajo y arriba, en
 * celdas) y dobla las piernas para que los pies se queden en su sitio.
 */
function stand(rig, out, a, b, side, dip, hop = 0) {
  const rot = out.rot, L = a + b, tilt = Math.asin(clamp(side / L, -0.4, 0.4)), bend = Math.acos(clamp(1 - dip / L, 0.5, 1));
  out.root[1] += hop - dip; out.root[2] += side;
  for (const i of [10, 13]) {
    rot[i * 3] = tilt; rot[i * 3 + 2] = bend; rot[(i + 1) * 3 + 2] = -2 * bend; rot[(i + 2) * 3] = -tilt; rot[(i + 2) * 3 + 2] = bend;
  }
}
const arm = (rot, k, out, up, elbow) => { rot[k * 3] = (k === 4 ? -1 : 1) * out; rot[k * 3 + 2] = up; rot[(k + 1) * 3 + 2] = elbow; };
const DANCES = {
  // de lado a lado, un brazo arriba y el otro al pecho, cambiando con la cadera
  groove(rig, out, a, b, ph) {
    const w = Math.sin(ph), hit = Math.abs(Math.sin(ph)), rot = out.rot;
    stand(rig, out, a, b, w * 2.2, 0.6 + 1.6 * (1 - hit));
    rot[3] = -w * 0.2; rot[4] = w * 0.35; rot[9] = w * 0.22; rot[11] = -0.12 * hit;
    for (const [k, s] of [[4, 1], [7, -1]]) { const u = smooth(0.5 + 0.5 * s * w); arm(rot, k, mix(0.45, 2.45, u), mix(0.9, 0.25, u), mix(1.5, 0.25, u)); }
  },
  // brincando con los dos brazos arriba
  party(rig, out, a, b, ph) {
    const up = Math.abs(Math.sin(ph)), rot = out.rot;
    stand(rig, out, a, b, 0, 2.2 * (1 - up) ** 2, 4.5 * up);
    rot[4] = 0.25 * Math.sin(ph); rot[11] = 0.15 * up;
    for (const k of [4, 7]) arm(rot, k, 2.2 + 0.3 * up, 0.2, 0.7 - 0.6 * up);
  },
  // la cabeza y el torso al golpe, un puño en alto que baja con él
  rage(rig, out, a, b, ph) {
    const down = 0.5 + 0.5 * Math.cos(2 * ph), rot = out.rot;
    stand(rig, out, a, b, 0.7 * Math.sin(ph), 0.8 + 1.8 * down);
    rot[5] = -0.08 - 0.34 * down; rot[8] = -0.12 * down; rot[11] = 0.12 - 0.5 * down;
    arm(rot, 4, 2.4, 0.3 + 0.5 * down, 0.1 + 0.8 * down); arm(rot, 7, 0.5, 0.5, 1.5);
  },
  // mezclando (el DJ): inclinado sobre la mesa, la cabeza abajo asintiendo al golpe y los brazos al frente. En 3D las manos
  // van a la controladora (`djStage.js → djReach`), y cuando suelta una, esta pose la tiene en alto
  mix(rig, out, a, b, ph, free) {
    const hit = 0.5 + 0.5 * Math.cos(2 * ph), w = Math.sin(ph), rot = out.rot;
    stand(rig, out, a, b, 0.9 * w, 0.4 + 1.1 * hit);
    rot[3] = -0.05 * w; rot[4] = 0.08 * w; rot[5] = -0.16 - 0.05 * hit; rot[11] = -0.12 - 0.2 * hit; rot[10] = 0.16 * Math.sin(ph * 0.5);
    if (free) arm(rot, 4, 2.5 + 0.12 * hit, 0.3 + 0.25 * hit, 0.15 + 0.5 * hit); else arm(rot, 4, 0.1, 0.75, 0.75 + 0.1 * w);
    arm(rot, 7, 0.1, 0.75, 0.75 - 0.1 * w);
  },
  // EN EL TRAMPOLÍN, la fase no es un compás sino el momento del brinco: de 0 a una vuelta va agachado (las rodillas dobladas y los
  // brazos atrás), parado, estirado con los brazos arriba, y hecho un puño, para la voltereta
  brinco(rig, out, a, b, ph) {
    const p = clamp(ph / (Math.PI * 2), 0, 1) * 3 - 1, low = Math.max(0, -p), up = clamp(p, 0, 1), tuck = clamp(p - 1, 0, 1), rot = out.rot;
    stand(rig, out, a, b, 0, (a + b) * 0.36 * low);
    rot[5] = -0.34 * low - 0.4 * tuck; rot[11] = 0.2 * low - 0.35 * tuck;
    for (const k of [4, 7]) arm(rot, k, mix(mix(0.35, 0.5, low), mix(2.45, 0.2, tuck), up), mix(mix(0.1, -0.85, low), mix(0.15, 1.35, tuck), up), mix(mix(0.3, 0.6, low), mix(0.2, 0.9, tuck), up));
    for (const i of [10, 13]) { rot[i * 3 + 2] = mix(rot[i * 3 + 2], 2.05, tuck); rot[(i + 1) * 3 + 2] = mix(rot[(i + 1) * 3 + 2], -2.2, tuck); }
  },
  // LA CUMBIA (`cumbia.js`): `ph` da una vuelta cada dieciséis tiempos, con las manos sueltas, una en alto o a la falda
  cumbia(rig, out, a, b, ph, _, pair) { cumbiaPose(rig, out, a, b, ph, "suelta", pair); },
  cumbiaEspejo(rig, out, a, b, ph, _, pair) { cumbiaPose(rig, out, a, b, ph, "suelta", pair); mirrorPose(out); },   // la pareja, de frente
  cumbiaVela(rig, out, a, b, ph) { cumbiaPose(rig, out, a, b, ph, "vela"); },
  cumbiaFalda(rig, out, a, b, ph) { cumbiaPose(rig, out, a, b, ph, "falda"); },
  // swing criollo, calipso limonense, tambito guanacasteco y punta, con la misma frase de dieciséis tiempos
  ...TICOS,
  // las palmas al frente, abriendo bien los brazos
  clap(rig, out, a, b, ph) {
    const w = Math.sin(ph), shut = Math.abs(Math.sin(ph)) ** 2, rot = out.rot;
    stand(rig, out, a, b, w * 1.4, 0.5 + 1.3 * (1 - shut));
    rot[3] = -w * 0.12; rot[9] = w * 0.15;
    for (const k of [4, 7]) arm(rot, k, mix(1.5, 0.1, shut), mix(0.7, 1.5, shut), 0.6);
  },
};
/** EN LA GRADA (sólo las piernas; el resto del cuerpo, `fans.js`): sentada como quien va en una moto o en bici (`seatedLegs`: el muslo largo desde la cadera, la
 *  rodilla al ras y la canilla a plomo hasta su piso), con el asiento en 0 en vez de los pies y el escalón de abajo a
 *  `sit.dropM`; las rodillas casi juntas. `sit`: `football.json`. */
export function benchPose(rig, pose, sit) {
  const st = newGait(), seat = rig.hip + gaitPose(st, rig, pose, { seated: true }).root[1] - rig.seatDrop;
  const floor = [null, seat - sit.dropM / rig.cellM], rot = pose.rot;
  gaitPose(st, rig, pose, { seated: true, feet: { R: floor, L: floor } });
  for (const [t, s] of [[10, -1], [13, 1]]) rot[t * 3 + 1] = s * sit.kneesDeg * RAD;
  pose.root[1] -= seat;
  return pose;
}

export const isDance = (arms) => !!DANCES[arms];
/** Con qué baila, para pasar de un baile a otro sin brincos (`layer.js`): cada cuál, con las manos agarradas o sueltas. El brinco y la mezcla del DJ no. */
export const danceKey = (o) => (o.arms !== "brinco" && o.arms !== "mix" && DANCES[o.arms] ? o.arms + (o.reach?.R ? "+" : "") : "");

/**
 * A CABALLO, UNA PIERNA A CADA LADO (los venados de la villa): el muslo cruza el lomo hacia afuera y adelante, y la canilla
 * cae por el costado, por FUERA del animal (`girthM`, la mitad de su ancho en la montura). Las piernas de Tsuru son más
 * cortas que medio lomo: sin estirar el muslo, los pies quedaban adentro del cuerpo. Y se apoya la persona, no su cadera.
 */
const ASTRIDE = { yaw: 1.05, legCells: 3, maxK: 4, kneeDeg: 88, shinK: [0.6, 2.2] };
function astride(rig, out, a, b, { seated, swing, girthM, stirrupM = 0 }, side) {
  const rot = out.rot, A = ASTRIDE;
  const kT = mix(1, clamp((girthM / rig.cellM + A.legCells - (rig.hipZ || 0)) / (a * Math.sin(A.yaw)), 1, A.maxK), seated);
  out.root[1] += (rig.seatDrop || 0) * seated;
  // la planta, en el estribo (`stirrupM` sobre la raíz)
  const kS = mix(1, clamp((rig.hip + out.root[1] - rig.ankle - stirrupM / rig.cellM) / b, ...A.shinK), seated);
  for (const i of [10, 13]) {
    const sign = i === 10 ? 1 : -1, pass = sign === side ? swing : 0, put = (k, v) => { rot[k] = mix(rot[k], v, seated * (1 - pass)); };
    put(i * 3, 0); put(i * 3 + 1, -sign * A.yaw); put(i * 3 + 2, A.kneeDeg * RAD);
    put((i + 1) * 3, 0); put((i + 1) * 3 + 2, -A.kneeDeg * RAD);
    put((i + 2) * 3, 0); put((i + 2) * 3 + 1, sign * A.yaw); put((i + 2) * 3 + 2, 0);
    legBox(out, rig, i, a * kT, b * kS, seated);
  }
}

/**
 * LAS PIERNAS DE QUIEN VA SENTADO, CON UN SOLO QUIEBRE: el muslo sale horizontal del asiento y la canilla baja en
 * escuadra hasta el piso. Las piernas de Tsuru son cortas (la cadera a `gait.scale.hipK` del alto): sentada, el muslo mide
 * `seat.thighK` veces lo suyo y la canilla lo que falte para tocar el piso (hasta `seat.shinMaxK`). `A` y `B`: de la cadera a la rodilla y de
 * la rodilla al tobillo, en celdas, para `legBox`. Si el piso queda más arriba que la canilla, la rodilla sube.
 */
function seatedLegs(a, b, h, rig) {
  const S = G.seat, long = a * (S.thighK || 1), A = long - Math.min(rig.leg?.shin.front || 0, long * 0.5), B = b * clamp(h / b, 1, S.shinMaxK || 1);
  return { rot: squareKnee(A, B, h), A, B };
}

/**
 * LA PIERNA SENTADA, DOS CAJAS EN ESCUADRA (`t`: el hueso del muslo): la rodilla a `A` celdas de la cadera y el tobillo a `B` de la rodilla. El
 * muslo llega hasta el frente de la canilla y la canilla sube hasta el lomo del muslo, así que la rodilla cierra en esquina y las dos
 * conservan su grueso. `k`: qué tan sentada va (la cadera). Se llama con la rodilla ya girada. El estirón es sólo de la piel de cada hueso (`skeleton.js → boneMatrices`, `fit`): heredado, le torcía la canilla.
 */
export function legBox(out, rig, t, A, B, k = 1) {
  // cuánto pasa cada caja de la rodilla para cerrar justo en la esquina de afuera, según lo doblada que va
  const turn = Math.abs(out.rot[(t + 1) * 3 + 2]), corner = (own, other) => (turn < 0.02 ? 0 : Math.max(0, (other - own * Math.abs(Math.cos(turn))) / Math.max(0.2, Math.sin(turn))));
  const a = rig.hip - rig.knee, b = rig.knee - rig.ankle, L = rig.leg; if (!L) return;
  if (L.cloth) out.cloth = L.cloth;
  // con pantaloneta la canilla es más delgada que la tela: la rodilla queda por dentro, y la tela la tapa hasta el frente
  const slim = L.under == null && L.thigh.front - L.shin.front > 0.05 ? 0.2 : 0;
  const between = (up, down, top, low) => { const s = (top + low) / (up + down); return [s, top - s * up]; };
  Object.assign((out.offset ??= {}), { [t + 1]: [0, a - A], [t + 2]: [0, b - B] });
  Object.assign((out.fit ??= {}), {
    // la cadera baja al ras del muslo y él arranca adentro de ella: por detrás se ve un solo bloque recto
    ...(k && L.hips.down ? { 0: between(L.hips.up, L.hips.down, L.hips.up, mix(L.hips.down, L.thigh.back + rig.hipsAt, k)) } : null),
    [t]: between(L.thigh.up, L.thigh.down, mix(L.thigh.up, G.seat.insideCells, k), A + corner(L.thigh.front, L.shin.front) + slim),
    // la tela de la falda llega acostada hasta la orilla de la rodilla, y de ahí cae
    [t === 10 ? 37 : 39]: [mix(1, (A + TUNING.voxel.body.skirt.kneeCells) / Math.max(1, a - 1), k), 0],
    [t + 1]: L.under != null ? between(L.under, L.shin.down, L.under, B + L.shin.down - b) : between(L.shin.up, L.shin.down, corner(L.shin.front, L.thigh.front) - slim, B + L.shin.down - b),
  });
}

/**
 * LA RODILLA EN ESCUADRA: el muslo baja θ desde la horizontal y la canilla va a 90° de él, con el tobillo a `h`
 * celdas bajo la cadera (`a` muslo, `b` canilla). a·sen θ + b·cos θ = h. Si el piso queda más arriba que la canilla,
 * θ es negativo y las rodillas suben; si queda más abajo, el muslo se queda horizontal y el pie cuelga. Devuelve las tres
 * rotaciones (muslo, rodilla, pie plano).
 */
function squareKnee(a, b, h) {
  const R = Math.hypot(a, b), phi = Math.atan2(b, a);
  // el muslo nunca baja de la horizontal: con el piso más lejos que la canilla, los pies cuelgan con la rodilla en
  // escuadra (sentado como en una silla alta), en vez de que la canilla se vaya para atrás
  const theta = Math.min(0, Math.asin(clamp(h / R, -1, 1)) - phi);
  const thigh = Math.PI / 2 - theta, knee = -Math.PI / 2;
  return [thigh, knee, -(thigh + knee)];
}

/**
 * LO QUE HACE CON LOS BRAZOS (`people3d.js → motionOf`): la afición con los brazos arriba, la clienta que
 * saluda, al teléfono, con papeles enfrente o tecleando sentada. Pisa sólo los brazos: las piernas siguen
 * caminando o sentadas.
 */
function armsPose(rot, arms, t = 0, ph = 0) {
  const set = (bone, x, z) => { rot[bone * 3] = x; rot[bone * 3 + 2] = z; };
  if (!arms) return;
  const G1 = { raised: 0.95, wave: 0.02, phone: 0.8, carry: 0.7, type: 0.4, swim: 0.05 }[arms];
  if (G1 != null) for (const s of arms === "wave" || arms === "phone" ? ["R"] : ["R", "L"]) curlHand(rot, s, arms === "type" ? G1 + 0.14 * Math.sin(t * 17 + ph + (s === "R" ? 0 : 2)) : G1);
  if (arms === "point") { set(4, -0.12, 1.45); set(5, 0, 0.1); curlHand(rot, "R", 0.95, true); return; }
  const R = 4, L = 7; // brazo derecho e izquierdo (`voxel.js → BONES`)
  if (arms === "raised") {
    for (const [k, s] of [[R, -1], [L, 1]]) {
      set(k, s * 0.28, Math.PI - 0.3 + 0.12 * Math.sin(t * 6 + s));
      set(k + 1, 0, 0.2 + 0.2 * Math.sin(t * 6 + s + ph));
    }
  } else if (arms === "wave") {
    set(R, -0.35, 2.65);
    set(R + 1, 0, 0.45 + 0.45 * Math.sin(t * 9 + ph));
  } else if (arms === "phone") {
    set(R, -0.55, 0.55);
    set(R + 1, 0, 2.35);
  } else if (arms === "carry") {
    for (const k of [R, L]) { set(k, 0, 0.65); set(k + 1, 0, 1.05); }
  } else if (arms === "type") {
    for (const [k, s] of [[R, -1], [L, 1]]) { set(k, s * 0.12, 0.55); set(k + 1, 0, 1.05 + 0.09 * Math.sin(t * 14 + s * 1.6 + ph)); }
  } else if (arms === "swim") {
    // NADANDO (el balneario): crol, un brazo adelante por encima del agua mientras el otro tira atrás
    for (const [k, s] of [[R, 0], [L, Math.PI]]) { const w = Math.sin(t * 3.2 + ph + s); set(k, 0, 1.55 + 1.45 * w); set(k + 1, 0, 0.35 - 0.3 * w); }
  }
}

function legsAndArms(st, rig, out, a, b, L) {
  const rot = out.rot;
  const P = gaitParams(st.speed);
  const moving = smooth(clamp((st.speed - G.standMS * 0.5) / G.standMS, 0, 1));
  const S = (st.stepM || 0) / rig.cellM;               // el paso en celdas
  const sweep = S * P.duty * moving;                   // el pie que apoya va de +sweep a -sweep
  const flight = clamp((0.5 - P.duty) / 0.15, 0, 1);   // al trotar y correr, los dos pies en el aire
  // la cadera: baja lo justo para que el pie más lejano llegue, y sube y baja con el paso (arriba a media
  // pisada al caminar, como un péndulo; abajo a media pisada al correr, que es cuando amortigua)
  // (de pie, la pierna recta; andando, un pelo doblada para que el IK no se trabe en la singularidad)
  const reach = Math.sqrt(Math.max(0, (L * (1 - 0.015 * moving)) ** 2 - sweep * sweep));
  const m = st.phase - P.duty / 2;
  const bob = P.bobK * L * Math.cos(2 * TAU * m) * (1 - 2 * flight) * moving;
  // NO SE AGACHA (`gait.hipDropK`): la cadera baja a lo sumo eso para alcanzar el pie lejano; si el pie queda más
  // lejos, la pierna se estira hacia él y el pie apoya de talón (adelante) o de punta (atrás)
  // y el rebote sólo SUBE desde ahí: a media pisada al caminar, en el vuelo al correr; nunca la hunde
  const hipY = Math.min(L, Math.max(L * (1 - (0.015 + G.hipDropK) * moving), Math.min(L, reach)) + Math.max(0, bob));
  out.root[1] = hipY - L;
  const feet = [];
  // EL PIE RUEDA (`toeDeg`, `heelDeg`): apoya de talón, y al irse se levanta sobre la bola del pie con los dedos todavía en el suelo
  const toe = P.toeDeg * RAD, heel = P.heelDeg * RAD, ball = rig.ball || 2.4, ank = rig.ankle;
  // EL PESO PASA de una pierna a la otra: la cadera se corre sobre la que apoya y baja del lado que va en el aire
  const over1 = Math.cos(TAU * (st.phase - P.duty / 2)), wide = 1 + 0.7 * (rig.build?.fat || 0), still = 1 - moving, own = st.own || 0;
  const side = P.swayCells * wide * over1 * moving + G.idle.shiftCells * Math.sin(st.t * 0.55 + own) * still, tilt = Math.asin(clamp(side / L, -0.3, 0.3)), drop = -P.dropDeg * RAD * wide * over1 * moving - 0.02 * Math.sin(st.t * 0.55 + own) * still;
  out.root[2] += side; rot[0] = drop; rot[3] = -drop;
  for (const [side, offset] of [["R", 0], ["L", 0.5]]) {
    const f = (st.phase + offset) % 1;
    let x, lift;
    if (f < P.duty) { x = sweep * (1 - 2 * (f / P.duty)); lift = 0; }
    else {
      // EN EL AIRE, EL PIE NO VUELVE POR DEBAJO DE LA CADERA. Al correr primero patea hacia atrás (talón a la
      // cola: el alto llega temprano, `liftEarly`) y después la pierna se estira adelante, más lejos de lo que
      // apoya (`swingReachK`). Con el pie subiendo justo bajo la cadera, y los dos en el aire a la vez, la
      // persona corría con las dos rodillas al frente: en cuclillas
      const s = (f - P.duty) / (1 - P.duty);
      x = sweep * (-1 + 2 * smooth(s)) - (P.swingReachK - 1) * sweep * Math.sin(TAU * s);
      lift = P.liftK * L * Math.sin(Math.PI * s ** P.liftEarly) * moving;
    }
    feet.push(x);
    const q = f / P.duty, s1 = (f - P.duty) / (1 - P.duty);
    const pitch = moving * (f < P.duty ? heel * (1 - smooth(clamp(q / 0.2, 0, 1))) - toe * smooth(clamp((q - 0.52) / 0.48, 0, 1)) : heel * smooth(clamp((s1 - 0.6) / 0.4, 0, 1)) - toe * (1 - smooth(clamp(s1 / 0.5, 0, 1))));
    if (pitch < 0) { const c = Math.cos(pitch), n = -Math.sin(pitch); x += ball * (1 - c) + ank * n; lift += ball * n - ank * (1 - c); }
    else { x -= ank * Math.sin(pitch); lift += 1.4 * Math.sin(pitch); }
    // IK de dos huesos en el plano de la marcha (X adelante, Y arriba), desde la cadera
    const dx = x, dy = lift - hipY;
    const far = Math.hypot(dx, dy), d = Math.min(far, L * 0.9999);
    // lo que le falta a la pierna estirada para llegar al suelo lo pone el pie: talón adelante, punta atrás
    const over = pitch < -0.05 || f >= P.duty ? 0 : Math.max(0, far - L * 0.9999);
    const roll = over > 0 ? (x > 0 ? Math.asin(clamp(over / G.heelCells, 0, 0.6)) : -Math.asin(clamp(over / G.toeCells, 0, 0.6))) : 0;
    const phi = Math.atan2(dx, -dy);
    const alpha = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
    const gamma = Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
    const thigh = phi + alpha, knee = -(Math.PI - gamma);
    const ti = side === "R" ? 10 : 13;
    rot[ti * 3 + 2] = thigh;
    rot[(ti + 1) * 3 + 2] = knee;
    rot[(ti + 2) * 3 + 2] = -(thigh + knee) + roll + pitch;
    rot[(side === "R" ? 29 : 30) * 3 + 2] = Math.max(0, -pitch);   // los dedos se quedan planos
    rot[ti * 3] = tilt - drop; rot[(ti + 2) * 3] = -tilt;
  }
  // los brazos, al revés que la pierna de su lado; el codo dobla más cuanto más rápido
  const swing = P.armSwingDeg * RAD, elbow = P.elbowDeg * RAD;
  for (const [side, k, foot] of [["R", 4, feet[0]], ["L", 7, feet[1]]]) {
    const u = sweep > 1e-6 ? foot / sweep : 0, g = side === "R" ? 1 : -1, late = Math.cos(TAU * (st.phase + (g > 0 ? 0 : 0.5) - 0.09));   // el antebrazo y la mano llegan tarde
    rot[(g > 0 ? 17 : 18) * 3 + 1] = -g * 0.16 * u * moving; rot[(g > 0 ? 17 : 18) * 3] = -g * 0.03 * Math.abs(u) * moving;
    rot[(k + 2) * 3 + 2] = 0.16 * late * moving + 0.03 * Math.sin(st.t * 0.7 + own + g) * still;
    rot[k * 3 + 2] = -swing * u * moving;
    rot[k * 3] = -g * (G.idle.armOutDeg + 6 * (rig.build?.fat || 0) - 2 * Math.max(0, -u) * moving) * RAD;   // un poco hacia afuera: no rozar el torso
    rot[(k + 1) * 3 + 2] = mix(0.12, elbow, moving) + (0.05 - 0.17 * late) * moving;
  }
  // el torso se inclina al correr y gira contra la cadera; la cabeza compensa la inclinación
  const lean = P.leanDeg * RAD * moving, twist = P.twistDeg * RAD * moving * (sweep > 1e-6 ? feet[0] / sweep : 0);
  const breath = G.idle.breathDeg * RAD * Math.sin(TAU * G.idle.breathHz * st.t) * (1 - moving);
  rot[1 * 3 + 2] = -lean + breath;
  rot[1 * 3 + 1] = twist;
  rot[0 * 3 + 1] = -twist * 0.6;
  // el pecho gira más que la cintura, y la cabeza se queda mirando adelante
  const look = 0.1 * Math.sin(st.t * 0.31 + own) * Math.sin(st.t * 0.13 + own * 2) * still;
  rot[16 * 3 + 1] = twist * 0.6; rot[16 * 3 + 2] = breath * 0.8; rot[16 * 3] = -drop * 0.4;
  rot[3 * 3 + 1] = -twist * 0.9 + look; rot[3 * 3] = drop * 0.3;
  rot[3 * 3 + 2] = lean * 0.6 - breath * 0.5;
  return out;
}

/** Sentada: muslos al frente, canillas abajo, pies planos y las manos en el regazo. */
function seatPose(rig, out, a, b, feet = null) {
  const rot = out.rot, S = G.seat;
  const hip = S.hipDeg * RAD, knee = S.kneeDeg * RAD;
  for (const ti of [10, 13]) {
    rot[ti * 3 + 2] = hip;
    rot[(ti + 1) * 3 + 2] = -knee;
    rot[(ti + 2) * 3 + 2] = -(hip - knee);
    legBox(out, rig, ti, a, b);
  }
  // la cadera baja hasta que el tobillo, con el muslo al frente y la canilla abajo, queda donde estaba de pie
  // (en el suelo o en el apoyapiés): Δ = a·(cos θ − 1) + b·(cos(θ − κ) − 1)
  out.root[1] = a * (Math.cos(hip) - 1) + b * (Math.cos(hip - knee) - 1);
  // LOS PIES SOBRE SU APOYO (`feet` = { R: [x, y], L: [x, y] }: la PLANTA, en celdas desde la raíz, x adelante e
  // y arriba): el piso de la scooter, el pedal de la bici. Con la canilla siempre a plomo el pie bajaba hasta donde
  // estaría el suelo y se metía en la carrocería. La cadera no se mueve (el asiento manda); la pierna se dobla
  // hacia el punto con el mismo IK de dos huesos que el paso, y el pie queda plano
  if (feet) {
    const hy = rig.hip + out.root[1], hx = rig.hipX || 0;
    // EN LA BICI (`hub`, el eje de los pedales): la rodilla queda sobre el eje y la canilla llega hasta él; con ese largo, los pies
    // siguen su pedal y las rodillas suben y bajan solas
    let A = a, B = b;
    if (feet.hub) { A = clamp(feet.hub[0] - hx, a, a * (S.thighK || 1)); B = b * clamp((hy - feet.hub[1] - rig.ankle) / b, S.shinMinK, S.shinMaxK || 1); }
    for (const [side, ti] of [["R", 10], ["L", 13]]) {
      const f = feet[side];
      if (!f) continue;
      // sólo el piso (`x` null): rodilla en escuadra, el pie donde caiga
      if (f[0] == null) {
        const Q = seatedLegs(a, b, hy - (f[1] + rig.ankle), rig), [th, kn, ft] = Q.rot; legBox(out, rig, ti, Q.A, Q.B);
        rot[ti * 3 + 2] = th; rot[(ti + 1) * 3 + 2] = kn; rot[(ti + 2) * 3 + 2] = ft;
        continue;
      }
      const dx = f[0] - hx, dy = f[1] + rig.ankle - hy;
      const far = Math.hypot(dx, dy), d = Math.min(far, (A + B) * 0.9999);
      const phi = Math.atan2(dx, -dy);
      const alpha = Math.acos(clamp((A * A + d * d - B * B) / (2 * A * d), -1, 1));
      const gamma = Math.acos(clamp((A * A + B * B - d * d) / (2 * A * B), -1, 1));
      const thigh = phi + alpha, kn = -(Math.PI - gamma);
      rot[ti * 3 + 2] = thigh;
      rot[(ti + 1) * 3 + 2] = kn;
      rot[(ti + 2) * 3 + 2] = -(thigh + kn);
      legBox(out, rig, ti, A, B);
    }
  }
  for (const k of [4, 7]) {
    rot[k * 3 + 2] = S.armDeg * RAD;
    rot[(k + 1) * 3 + 2] = S.elbowDeg * RAD;
  }
  return out;
}
