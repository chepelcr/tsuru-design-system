// skeleton.js — EL ESQUELETO DE LA PERSONA, EN CUENTAS.
//
// Cómo cuelga cada hueso de su padre y cómo llevar una mano a un punto. Lo usan las dos capas: la 3D
// (`render/three/avatars.js`, que posa el `SkinnedMesh` de three.js) y la 2D (`bake2d.js`, que posa los
// vértices ella misma). Las cuentas son las de three.js —Euler XYZ local, la posición de cada hueso en el
// marco ya girado y escalado de su padre—, así que la persona mueve los brazos igual en las dos.
//
// Una pose es { rot: Float32Array(48) (Euler XYZ por hueso), root: [x, y, z] (el corrimiento de la cadera),
// scale?: Float32Array(48) (la escala local por hueso; sin ella, 1) }, en celdas del modelo tallado.
// Puro: sin DOM.
import TUNING from "./tuning.json";
import { BONES, BONE_ORDER, PARENT } from "./voxel.js";

const B = Object.fromEntries(BONES.map((b, i) => [b, i]));

/** Euler XYZ → matriz 3×3 por filas, igual que three.js (`Matrix4.makeRotationFromEuler`, orden "XYZ"). */
export function rotXYZ(x, y, z) {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  const ae = a * e, af = a * f, be = b * e, bf = b * f;
  return [c * e, -c * f, d, af + be * d, ae - bf * d, -b * c, bf - ae * d, be + af * d, a * c];
}
export const mul3 = (A, M) => [
  A[0] * M[0] + A[1] * M[3] + A[2] * M[6], A[0] * M[1] + A[1] * M[4] + A[2] * M[7], A[0] * M[2] + A[1] * M[5] + A[2] * M[8],
  A[3] * M[0] + A[4] * M[3] + A[5] * M[6], A[3] * M[1] + A[4] * M[4] + A[5] * M[7], A[3] * M[2] + A[4] * M[5] + A[5] * M[8],
  A[6] * M[0] + A[7] * M[3] + A[8] * M[6], A[6] * M[1] + A[7] * M[4] + A[8] * M[7], A[6] * M[2] + A[7] * M[5] + A[8] * M[8],
];
export const tr3 = (A) => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
export const apply3 = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z, M[3] * x + M[4] * y + M[5] * z, M[6] * x + M[7] * y + M[8] * z];

/** Matriz de rotación (filas) → Euler XYZ, como three.js (`Euler.setFromRotationMatrix`, orden "XYZ"). */
export function eulerXYZ(M) {
  const m13 = Math.max(-1, Math.min(1, M[2])), y = Math.asin(m13);
  if (Math.abs(m13) < 0.9999999) return [Math.atan2(-M[5], M[8]), y, Math.atan2(-M[1], M[0])];
  return [Math.atan2(M[7], M[4]), y, 0];
}

/** La rotación más corta que lleva la dirección unitaria `a` a la `b`. */
export function rotBetween(a, b) {
  const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  const s = Math.hypot(x, y, z);
  if (s < 1e-9) {
    if (c > 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    // opuestas: media vuelta alrededor de cualquier eje perpendicular
    const p = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    x = a[1] * p[2] - a[2] * p[1]; y = a[2] * p[0] - a[0] * p[2]; z = a[0] * p[1] - a[1] * p[0];
    const n = Math.hypot(x, y, z);
    x /= n; y /= n; z /= n;
    return [2 * x * x - 1, 2 * x * y, 2 * x * z, 2 * y * x, 2 * y * y - 1, 2 * y * z, 2 * z * x, 2 * z * y, 2 * z * z - 1];
  }
  x /= s; y /= s; z /= s;
  const t = Math.atan2(s, c), C = Math.cos(t), S = Math.sin(t), V = 1 - C;
  return [x * x * V + C, x * y * V - z * S, x * z * V + y * S, y * x * V + z * S, y * y * V + C, y * z * V - x * S,
    z * x * V - y * S, z * y * V + x * S, z * z * V + C];
}

/**
 * Los huesos posados: `M[b]` (giro y escala) y `T[b]` llevan un punto en reposo (celdas) a `M[b]·(v − J_b) + T[b]`.
 * `pose.offset[b]` = [x, y] corre el arranque de un hueso en el marco de su padre (las piernas de quien va sentado).
 * `R[b]` es el giro solo, para quien necesite el marco de un hueso sin su estiramiento.
 */
export function boneMatrices(joints, pose) {
  const n = BONES.length, M = new Array(n), R = new Array(n), T = new Array(n), S = pose.scale;
  for (const b of BONE_ORDER) {
    const p = PARENT[b], Rl = rotXYZ(pose.rot[b * 3] || 0, pose.rot[b * 3 + 1] || 0, pose.rot[b * 3 + 2] || 0), J = joints[b];
    const Ml = S ? mul3(Rl, [S[b * 3], 0, 0, 0, S[b * 3 + 1], 0, 0, 0, S[b * 3 + 2]]) : Rl;
    if (p < 0) {
      M[b] = Ml; R[b] = Rl;
      T[b] = [J[0] + pose.root[0], J[1] + pose.root[1], J[2] + pose.root[2]];
      continue;
    }
    const f = pose.offset?.[b], o = apply3(M[p], J[0] - joints[p][0] + (f?.[0] || 0), J[1] - joints[p][1] + (f?.[1] || 0), J[2] - joints[p][2]);
    M[b] = mul3(M[p], Ml); R[b] = mul3(R[p], Rl);
    T[b] = [T[p][0] + o[0], T[p][1] + o[1], T[p][2] + o[2]];
  }
  return { M, R, T };
}

/**
 * LA MANO: `k` de 0 (abierta) a 1 (cerrada, agarrando). `point` deja el índice estirado, para señalar. Los dedos se cierran hacia la palma,
 * que cuelga girada (`voxel.body.hand.turnDeg`).
 */
const TURN = TUNING.voxel.body.hand.turnDeg * Math.PI / 180;
export function curlHand(rot, s, k, point = false) {
  const g = s === "R" ? 1 : -1, axis = [g * Math.cos(TURN), 0, -Math.sin(TURN)];
  const put = (bone, a) => {
    const c = Math.cos(a), n = Math.sin(a), v = 1 - c, [x, y, z] = axis;
    rot.set(eulerXYZ([x * x * v + c, x * y * v - z * n, x * z * v + y * n, y * x * v + z * n, y * y * v + c, y * z * v - x * n, z * x * v - y * n, z * y * v + x * n, z * z * v + c]), B[bone + s] * 3);
  };
  put("fingers", k * 1.45); put("fingersTip", k * 1.5); put("index", point ? 0.05 : k * 1.35); put("indexTip", point ? 0 : k * 1.45); put("thumb", k * 0.75);
}

const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/**
 * LAS MANOS A UN PUNTO: brazo y antebrazo con su IK analítico, el codo hacia abajo y afuera. `targets` =
 * { R: [x, y, z], L: [x, y, z] } en celdas del marco de la persona (adelante, arriba, a su derecha) desde sus
 * pies. `targets.elbowOut` permite separar los codos sin mover las manos.
 * Si el punto queda más lejos que el brazo, el brazo va derecho hacia él y SE ESTIRA lo justo (la mano
 * conserva su tamaño): el arte de los vehículos es más grande que la vida para leerse desde arriba, y el
 * manubrio queda a dos y tres brazos del hombro. Escribe `rot` y `scale` de los huesos de cada brazo.
 */
export function reachArms(pose, joints, targets, maxStretch = 6) {
  if (!targets) return pose;
  pose.scale ??= new Float32Array(BONES.length * 3).fill(1);
  const { R, T } = boneMatrices(joints, pose);
  for (const s of ["R", "L"]) {
    const P = targets[s];
    if (!P) continue;
    const iu = B[`upperArm${s}`], il = B[`lowerArm${s}`], ih = B[`hand${s}`], ip = PARENT[iu];
    const r1 = norm(sub(joints[il], joints[iu])), r2 = norm(sub(joints[ih], joints[il]));
    const L1 = Math.hypot(...sub(joints[il], joints[iu])), L2 = Math.hypot(...sub(joints[ih], joints[il]));
    const S = T[iu], d = sub(P, S), D = Math.hypot(d[0], d[1], d[2]) || 1e-6, dir = [d[0] / D, d[1] / D, d[2] / D];
    let u1 = dir, u2 = dir, stretch = 1;
    if (D < (L1 + L2) * 0.999) {
      // el codo, por la ley de los cosenos, en el plano del punto y del polo (abajo y afuera)
      const out = targets.elbowOut ?? 0.55;
      const pole = norm([-0.25, -1, s === "R" ? out : -out]), pd = pole[0] * dir[0] + pole[1] * dir[1] + pole[2] * dir[2];
      let pp = [pole[0] - dir[0] * pd, pole[1] - dir[1] * pd, pole[2] - dir[2] * pd];
      pp = Math.hypot(...pp) < 1e-6 ? norm([0, -1 - dir[1], 0]) : norm(pp);
      const Dc = Math.max(D, Math.abs(L1 - L2) + 1e-3);
      const A = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + Dc * Dc - L2 * L2) / (2 * L1 * Dc))));
      u1 = norm([dir[0] * Math.cos(A) + pp[0] * Math.sin(A), dir[1] * Math.cos(A) + pp[1] * Math.sin(A), dir[2] * Math.cos(A) + pp[2] * Math.sin(A)]);
      const E = [S[0] + u1[0] * L1, S[1] + u1[1] * L1, S[2] + u1[2] * L1];
      u2 = norm(sub([S[0] + dir[0] * Dc, S[1] + dir[1] * Dc, S[2] + dir[2] * Dc], E));
    } else stretch = Math.min(maxStretch, D / (L1 + L2));
    // estirado, el estirón va por el eje grande del brazo en reposo, que no es exactamente el del hueso: el antebrazo se alinea con el
    // brazo ANTES de estirar, y los dos se giran ya estirados. Así la muñeca cae justo en el punto
    let rest = r1, k = 1;
    if (stretch > 1) {
      const axis = axisScale(r1, 0).indexOf(0), off = 1 - r1[axis] ** 2;
      k = Math.sqrt(Math.max(1, stretch * stretch - off)) / Math.abs(r1[axis]); rest = norm(r1.map((v, i) => (i === axis ? v * k : v)));
    }
    const Wu = rotBetween(rest, u1), lower = stretch > 1 ? rotBetween(r2, r1) : mul3(tr3(Wu), rotBetween(r2, u2));
    const lu = eulerXYZ(mul3(tr3(R[ip]), Wu)), ll = eulerXYZ(lower);
    curlHand(pose.rot, s, targets.grip ?? 0.85);
    pose.rot.set(lu, iu * 3); pose.rot.set(ll, il * 3); pose.rot.set([0, 0, 0], ih * 3);
    // estirado a lo largo del brazo (su eje en reposo es el de su hueso); la mano vuelve a su tamaño
    pose.scale.set(axisScale(r1, k), iu * 3);
    pose.scale.set([1, 1, 1], il * 3);
    pose.scale.set(axisScale(r1, 1 / k), ih * 3);
  }
  return pose;
}

/** Una escala diagonal que estira `k` el eje dominante de la dirección `r` (el del hueso en reposo). */
function axisScale(r, k) {
  const ax = Math.abs(r[0]), ay = Math.abs(r[1]), az = Math.abs(r[2]);
  return ay >= ax && ay >= az ? [1, k, 1] : ax >= az ? [k, 1, 1] : [1, 1, k];
}

/**
 * Las piernas estiradas de quien va sentado (`pose.legs`, `gait.js → seatedLegs`) como escala por hueso: el muslo y la
 * canilla a lo largo de su hueso, devolviéndole a cada hijo el estirón de su padre. El pie va girado respecto de la
 * canilla (en el pedal): el estirón de ella le cae de sesgo, y se le devuelve por eje según su ángulo.
 */
export function legScale(pose) {
  const { thigh: kT, shin: kS } = pose.legs, scale = new Float32Array(BONES.length * 3).fill(1);
  for (const t of [10, 13]) {
    const own = pose.legs.sides?.[t]; // la pierna estirada con la rodilla a cualquier ángulo (`gait.js → stretchedLeg`)
    if (own) {
      scale.set([1, kT, 1], t * 3);
      scale.set([...own.shin, 1], (t + 1) * 3);
      scale.set([...own.foot, 1], (t + 2) * 3);
      continue;
    }
    const sn = Math.sin(pose.rot[(t + 2) * 3 + 2]) ** 2;
    scale.set([1, kT, 1], t * 3);
    scale.set([1 / kT, kS, 1], (t + 1) * 3);
    scale.set([1 / (1 + (kS - 1) * sn), 1 / (1 + (kS - 1) * (1 - sn)), 1], (t + 2) * 3);
  }
  return scale;
}
