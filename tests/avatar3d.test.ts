import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { composeAvatar } from "../src/avatar/compose";
import { catalog, DEFAULT_AVATAR, normalizeAvatar, type AvatarProfile, type Direction, type DressedProfile } from "../src/avatar/schema";
import * as A from "../src/avatar3d/index.js";
import { CALIPSO, PUNTA, SWING, TAMBITO } from "../src/avatar3d/ticos.js";

const T = A.TUNING as any;
const rows = (table: Record<string, any>) => Object.entries(table).filter(([k]) => !k.startsWith("_"));
const directions: Direction[] = ["front", "right", "back", "left"];
const base = DEFAULT_AVATAR;
const posed = (m: any, pose: any) => { // every vertex where the pose leaves it, between its two bones
  const { M: R, T: at } = A.boneMatrices(m.joints, pose) as any, out: number[][] = [];
  const put = (b: number, v: number[]) => { const q = [0, 1, 2].map((k) => v[k] - m.joints[b][k]); return [0, 1, 2].map((k) => R[b][k * 3] * q[0] + R[b][k * 3 + 1] * q[1] + R[b][k * 3 + 2] * q[2] + at[b][k]); };
  for (let i = 0; i < m.skin.length; i++) { const v = [...m.positions.slice(i * 3, i * 3 + 3)], w = m.blend[i] / 255, a = put(m.skin[i], v), b = w ? put(m.skin2[i], v) : a; out.push(a.map((x, k) => x * (1 - w) + b[k] * w)); }
  return out;
};
const looks: [string, AvatarProfile][] = [
  ["default", base],
  ...catalog.examples.map((e): [string, AvatarProfile] => [e.label, normalizeAvatar(e.profile)]),
  ...catalog.slots.hair.map((h): [string, AvatarProfile] => [`hair ${h.id}`, { ...base, hair: { ...base.hair, style: h.id } }]),
  ...catalog.slots.dress.map((d): [string, AvatarProfile] => [`dress ${d.id}`, { ...base, top: null, bottom: null, dress: { id: d.id } }]),
  ...catalog.slots.bag.map((b): [string, AvatarProfile] => [`bag ${b.id}`, { ...base, bag: { id: b.id } }]),
  ...catalog.slots.shoes.map((s): [string, AvatarProfile] => [`shoes ${s.id}`, { ...base, shoes: { id: s.id } }]),
  ...catalog.slots.accessory.map((a): [string, AvatarProfile] => [`accessory ${a.id}`, { ...base, accessories: [{ id: a.id }] }]),
  ...[-2, 2].map((n): [string, AvatarProfile] => [`size ${n}`, { ...base, height: n, weight: n }]),
];

describe("parts channel", () => {
  it("never changes a pixel, names every painted cell and keeps each part's own layer", () => {
    for (const [label, profile] of looks)
      for (const direction of directions)
        for (const pose of ["stand", "sit"] as const) {
          const options = { direction, pose, motion: "walk", frame: 1 } as const;
          const plain = composeAvatar(profile, options);
          const tagged = composeAvatar(profile, { ...options, parts: true });
          expect(tagged.cells, `${label}/${direction}/${pose}`).toEqual(plain.cells);
          const { tags, layers } = tagged.parts!;
          let bad = 0;
          tagged.cells.forEach((row, r) =>
            row.forEach((hex, c) => {
              const tag = tags[r][c];
              if (!hex !== !tag || (tag && tag !== "ink" && layers[tag][r][c] !== hex)) bad++;
            }),
          );
          expect(bad, `${label}/${direction}/${pose}`).toBe(0);
        }
  });

  it("keeps the frame without the outline", () => {
    const inked = composeAvatar(base, { parts: true });
    const bare = composeAvatar(base, { outline: false });
    inked.cells.forEach((row, r) =>
      row.forEach((hex, c) => expect(bare.cells[r][c]).toBe(inked.parts!.tags[r][c] === "ink" ? null : hex)),
    );
  });

  it("swaps sides in the mirrored view", () => {
    expect(Object.keys(composeAvatar(base, { direction: "right", pose: "sit", parts: true }).parts!.layers)).toContain("armR.upper");
    expect(Object.keys(composeAvatar(base, { direction: "left", pose: "sit", parts: true }).parts!.layers)).toContain("armL.upper");
  });
});

describe("carving", () => {
  it("carves every look into a sane mesh within budget", () => {
    for (const [label, profile] of looks) {
      const m = A.carveAvatar(profile) as any;
      const triangles = m.indices.length / 3;
      expect(triangles, label).toBeGreaterThan(300);
      expect(triangles, label).toBeLessThan(15500);
      expect(m.positions.every(Number.isFinite), label).toBe(true);
      expect(Math.max(...m.skin), label).toBeLessThan(A.BONES.length);
      expect(m.joints[A.BONES.indexOf("upperArmR")][2], label).toBeGreaterThan(0);
    }
    // the poses and dances address the first sixteen by number: new bones only go at the end
    expect(A.BONES).toHaveLength(41);
    expect(A.BONES.slice(0, 16).at(-1)).toBe("footL");
  });

  // The game and the account must show the same person: a different digest means everyone's body changed.
  it("keeps the default person as it is", () => {
    const m = A.carveAvatar(base) as any;
    const hash = createHash("sha1").update(new Uint8Array(m.positions.buffer)).update(new Uint8Array(m.colors.buffer)).digest("hex");
    expect(hash.slice(0, 12)).toMatchInlineSnapshot(`"ffd97655d5ee"`);
  });

  it("plants the hands where it is asked to", () => {
    const carved = A.carveAvatar(base) as any;
    const pose = A.gaitPose(A.newGait(), { ...(A.rigOf(carved) as any), cellM: 0.05 });
    const held = { cane: "wood", lantern: null };
    const reach = { ...(A.heldReach(carved, held) as any), hold: undefined };
    A.reachArms(pose, carved.joints, reach);
    const { T: at } = A.boneMatrices(carved.joints, pose) as any;
    expect(Math.hypot(...[0, 1, 2].map((i) => at[A.BONES.indexOf("handR")][i] - reach.R[i]))).toBeLessThan(0.6);
  });
});

describe("cumbia", () => {
  const TAU = Math.PI * 2, m = A.carveAvatar(base) as any, rig = { ...(A.rigOf(m) as any), cellM: 0.05 }, foot = ["footR", "footL"].map((b) => A.BONES.indexOf(b));
  const at = (c: number, arms = "cumbia") => A.gaitPose(A.newGait(), rig, undefined, { arms, ph: (c / 16) * TAU } as any) as any;
  const ankles = (c: number) => { const { T } = A.boneMatrices(m.joints, at(c)) as any; return foot.map((f) => [...T[f]].map(Number)); };

  it("keeps each foot where it stepped until it lifts again", () => {
    const steps = [[0, 2, 3, 5, 8, 10, 13, 15, 16], [1, 4, 6, 7, 9, 11, 12, 14, 17]];
    steps.forEach((S, i) => S.slice(0, -1).forEach((from, n) => {
      const spot = ankles(from + 0.02)[i];
      for (let c = from + 0.02; c < S[n + 1] - 0.8; c += 0.08) { const p = ankles(c)[i]; expect(Math.hypot(p[0] - spot[0], p[2] - spot[2]), `foot ${i}, count ${c.toFixed(2)}`).toBeLessThan(0.75); }
    }));
  });

  it("really strides, and never sinks or floats", () => {
    const X: number[] = [], Z: number[] = [];
    for (let c = 0; c < 16; c += 0.25) {
      for (const p of ankles(c)) { X.push(p[0]); Z.push(p[2]); }
      const low = Math.min(...posed(m, at(c)).map((v: number[]) => v[1])); expect(Math.abs(low), `count ${c}`).toBeLessThan(0.9);
    }
    const leg = rig.hip - rig.ankle;
    expect(Math.max(...X) - Math.min(...X)).toBeGreaterThan(leg * 0.6); expect(Math.max(...Z) - Math.min(...Z)).toBeGreaterThan(leg * 0.9);
  });

  it("has a partner's side: the same dance in the mirror", () => {
    for (let c = 0; c < 16; c += 0.5) {
      const [a, b] = ["cumbia", "cumbiaEspejo"].map((arms) => { const { T } = A.boneMatrices(m.joints, at(c, arms)) as any; return foot.map((f) => [...T[f]].map(Number)); });
      for (const [i, j] of [[0, 1], [1, 0]]) expect(Math.hypot(a[i][0] - b[j][0], a[i][1] - b[j][1], a[i][2] + b[j][2]), `count ${c}`).toBeLessThan(0.7);   // her own two legs are not exactly alike
    }
  });

  it("flows without jumps, also from one phrase to the next", () => {
    for (const arms of ["cumbia", "cumbiaEspejo", "cumbiaVela", "cumbiaFalda"]) for (let c = 0; c < 16; c += 0.05) {
      const p = at(c, arms), q = at(c + 0.05, arms);
      for (let i = 0; i < p.rot.length; i++) expect(Math.abs(p.rot[i] - q.rot[i]), `${arms} ${c.toFixed(2)} ${A.BONES[(i / 3) | 0]}`).toBeLessThan(0.42);
    }
  });
});

describe("the other Costa Rican dances", () => {
  const TAU = Math.PI * 2, m = A.carveAvatar(base) as any, rig = { ...(A.rigOf(m) as any), cellM: 0.05 }, foot = ["footR", "footL"].map((b) => A.BONES.indexOf(b));
  const at = (c: number, arms: string) => A.gaitPose(A.newGait(), rig, undefined, { arms, ph: (c / 16) * TAU } as any) as any;
  const ankles = (c: number, arms: string) => { const { T } = A.boneMatrices(m.joints, at(c, arms)) as any; return foot.map((f) => [...T[f]].map(Number)); };
  const tables: Record<string, any> = { swing: SWING, calipso: CALIPSO, tambito: TAMBITO, punta: PUNTA };

  for (const [name, D] of Object.entries(tables)) it(`${name}: planted feet, never under the floor, and no jumps`, () => {
    D.steps.forEach((S: number[][], i: number) => S.forEach(([from, , , , up], n) => {
      const next = n + 1 < S.length ? S[n + 1][0] : 16 + S[0][0]; if (up) return;   // a kick hangs in the air
      const spot = ankles(from + 0.02, name)[i];
      for (let c = from + 0.02; c < next - D.air - 0.02; c += 0.06) { const p = ankles(c, name)[i]; expect(Math.hypot(p[0] - spot[0], p[2] - spot[2]), `foot ${i}, count ${c.toFixed(2)}`).toBeLessThan(0.95); }
    }));
    for (let c = 0; c < 16; c += 0.25) { const low = Math.min(...posed(m, at(c, name)).map((v: number[]) => v[1])); expect(Math.abs(low), `count ${c}`).toBeLessThan(1.1); }
  });

  it("flows, also from one phrase to the next", () => {
    for (const arms of ["swing", "swingEspejo", "swingFalda", "calipso", "calipsoEspejo", "calipsoAlto", "tambito", "tambitoFalda", "punta", "puntaEspejo", "puntaAlto", "puntaFalda"]) { expect(A.isDance(arms)).toBe(true); let worst = 0, when = ""; for (let c = 0; c < 16; c += 0.05) {
      const p = at(c, arms), q = at(c + 0.05, arms);
      for (let i = 0; i < p.rot.length; i++) { const d = Math.abs(p.rot[i] - q.rot[i]); if (d > worst) { worst = d; when = `${arms} ${c.toFixed(2)} ${A.BONES[(i / 3) | 0]}`; } }
    } expect(worst, when).toBeLessThan(0.5); }
  });
});

describe("the body", () => {
  const span = (m: any, bones: string[], axis: number) => { let lo = 1e9, hi = -1e9; for (let i = 0; i < m.skin.length; i++) if (bones.includes(A.BONES[m.skin[i]])) { lo = Math.min(lo, m.positions[i * 3 + axis]); hi = Math.max(hi, m.positions[i * 3 + axis]); } return hi - lo; };

  it("shows the build in the depth of the belly and in the limbs, not only in the width", () => {
    const [thin, mid, fat] = [-2, 0, 2].map((weight) => A.carveAvatar({ ...base, bag: null, weight } as any) as any);
    const trunk = ["spine", "chest"], arm = ["upperArmR"];
    expect(span(fat, trunk, 0)).toBeGreaterThan(span(mid, trunk, 0) + 2);
    expect(span(thin, trunk, 0)).toBeLessThan(span(mid, trunk, 0));
    expect(span(fat, arm, 0)).toBeGreaterThan(span(thin, arm, 0) * 1.4);
  });

  it("lines the foot up with its leg: the heel under the back of the shin, the toes ahead", () => {
    for (const id of ["sneakers", "boots", "sandals", "flipflops", "flats"]) for (const weight of [-2, 0, 2]) for (const bottom of ["jeans", "shorts"]) {
      const m = A.carveAvatar({ ...base, weight, shoes: { id, color: "#8a5a33" }, bottom: { id: bottom, color: "#33507a" } } as any) as any;
      const box = (bones: string[], lo: number, hi: number) => { const b = [9, -9, 9, -9]; for (let i = 0; i < m.skin.length; i++) { const [x, y, z] = m.positions.slice(i * 3, i * 3 + 3); if (y >= lo && y <= hi && bones.includes(A.BONES[m.skin[i]])) { b[0] = Math.min(b[0], x); b[1] = Math.max(b[1], x); b[2] = Math.min(b[2], z); b[3] = Math.max(b[3], z); } } return b; };
      const leg = box(["shinR"], 2.9, 5), foot = box(["footR", "toeR"], 0, 1.2), what = `${id} ${bottom} ${weight}`;
      expect(Math.abs(foot[0] - leg[0]), `${what}: talón`).toBeLessThan(0.75);
      expect(foot[1] - leg[1], `${what}: punta`).toBeGreaterThan(1.5);
      expect(Math.abs((foot[2] + foot[3] - leg[2] - leg[3]) / 2), `${what}: centro`).toBeLessThan(0.8);
    }
  });

  it("sits in boxes: a straight back under the trunk, and shins as thick as standing at any turn of the pedals", () => {
    for (const weight of [-2, 0, 2]) {
      const m = A.carveAvatar({ ...base, bag: null, weight } as any) as any, rig = { ...A.rigOf(m), cellM: 0.05 } as any, still = span(m, ["shinR"], 0);
      const hub = [6, 1]; const poses = [undefined, ...[0, 1, 2, 3, 4, 5].map((i) => { const a = (i * Math.PI) / 3, f = [hub[0] + 2 * Math.cos(a), hub[1] + 2 * Math.sin(a)]; return { hub, R: f, L: f }; })];
      for (const feet of poses) {
        const pose = A.gaitPose(A.newGait(), rig, undefined, { seated: true, feet } as any) as any, { M, T, at } = A.boneMatrices(m.joints, pose) as any, shin = A.BONES.indexOf("shinR"), low = { hips: 99, thighR: 99 } as any, back = { hips: 99, thighR: 99 } as any;
        // el hueso de la canilla no se tuerce: su grueso sigue a escuadra con su largo
        const c = [0, 1].map((q) => [M[shin][q], M[shin][3 + q], M[shin][6 + q]]); expect(Math.abs(c[0][0] * c[1][0] + c[0][1] * c[1][1] + c[0][2] * c[1][2])).toBeLessThan(1e-6); expect(Math.hypot(...(c[0] as [number, number, number])) * still).toBeCloseTo(still, 5);
        for (let i = 0; i < m.skin.length; i++) { const n = A.BONES[m.skin[i]]; if (!(n in low)) continue; const b = m.skin[i], v = [0, 1, 2].map((q) => m.positions[i * 3 + q] - m.joints[b][q]), at2 = (r: number) => M[b][r * 3] * v[0] + M[b][r * 3 + 1] * v[1] + M[b][r * 3 + 2] * v[2] + T[b][r]; low[n] = Math.min(low[n], at2(1)); back[n] = Math.min(back[n], at2(0)); }
        expect(back.thighR, "el muslo no asoma por detrás").toBeGreaterThanOrEqual(back.hips - 0.01);
        if (!feet) { expect(Math.abs(low.hips - low.thighR), "cadera y muslo al ras").toBeLessThan(0.6); expect(at[shin][0]).toBeGreaterThan(at[0][0]); }
      }
    }
  });

  it("is made of cubes: every face of the trunk looks along an axis, and neighbours share their corners' bones", () => {
    const m = A.carveAvatar(base) as any, n = m.trunk, at = new Map<string, string>();
    for (let i = 0; i < n; i++) { const v = m.indices[i], [x, y, z] = m.normals.slice(v * 3, v * 3 + 3); expect(Math.max(Math.abs(x), Math.abs(y), Math.abs(z))).toBeCloseTo(1, 5); }
    for (let i = 0; i < m.skin.length; i++) { if (!/^(chest|spine)$/.test(A.BONES[m.skin[i]])) continue; const k = [...m.positions.slice(i * 3, i * 3 + 3)].map((q: number) => q.toFixed(2)).join(), w = `${m.skin[i]}|${m.blend[i]}`; if (at.has(k)) expect(at.get(k)).toBe(w); else at.set(k, w); }
  });

  it("has no dent at the waist, whatever the build: no row of the trunk is thinner than both the one above and the one below", () => {
    for (const weight of [-2, -1, 0, 1, 2]) {
      const m = A.carveAvatar({ ...base, weight, accessories: [], bag: null } as any) as any, rows = new Map<number, number[]>();
      for (let i = 0; i < m.skin.length; i++) { if (!/^(chest|spine|clavicle.)$/.test(A.BONES[m.skin[i]])) continue; const [x, y, z] = m.positions.slice(i * 3, i * 3 + 3), r = rows.get(Math.round(y)) || [0, 0, 0]; rows.set(Math.round(y), [Math.max(r[0], -x), Math.max(r[1], x), Math.max(r[2], z)]); }
      const list = [...rows].sort((a, b) => a[0] - b[0]).map((q) => q[1]);
      for (const k of [0, 1, 2]) for (let i = 1; i < list.length - 1; i++) { const above = Math.max(...list.slice(i + 1).map((q) => q[k])), below = Math.max(...list.slice(0, i).map((q) => q[k])); expect(list[i][k], `complexión ${weight}, fila ${i}, lado ${k}`).toBeGreaterThan(Math.min(above, below) - 0.5); }
    }
  });

  it("fits a hat to the head and the hair under it: snug on short hair, wider on big hair, never wider than its cap", () => {
    const wide = (style: string, id: string) => { const p = { ...base, weight: 0, bag: null, hair: { style, color: "#7a4a2a" } }, z = (q: any) => { const m = A.carveAvatar(q) as any, c = m.joints[A.BONES.indexOf("head")][1]; let w = 0; for (let i = 0; i < m.skin.length; i++) if (A.BONES[m.skin[i]] === "head" && m.positions[i * 3 + 1] > c + 11) w = Math.max(w, Math.abs(m.positions[i * 3 + 2])); return w; }; return z({ ...p, accessories: [{ id }] }) - z({ ...p, hair: { style: "bald", color: "#7a4a2a" }, accessories: [] }); };
    expect(wide("bald", "cap")).toBeLessThan(2.1); expect(wide("short", "cap")).toBeLessThan(2.1); expect(wide("afro", "cap")).toBeGreaterThanOrEqual(wide("bald", "cap")); expect(wide("afro", "cap")).toBeLessThan(3.6);
  });

  it("paints the toes of a bare foot with thin lines", () => {
    const inks = (id: string) => { const m = A.carveAvatar({ ...base, shoes: { id, color: "#8a5a33" } } as any) as any, s = new Set<string>(); for (let i = 0; i < m.skin.length; i++) if (A.BONES[m.skin[i]] === "toeR") s.add([...m.colors.slice(i * 3, i * 3 + 3)].map((q: number) => q.toFixed(2)).join()); return s; };
    const skin = [1, 3, 5].map((i) => parseInt(base.skin.slice(i, i + 2), 16) / 255), line = skin.map((v) => (v * T.voxel.pixels.toes.lineK).toFixed(2)).join();
    expect(inks("sandals").has(line)).toBe(true); expect(inks("flipflops").has(line)).toBe(true); expect(inks("sneakers").has(line)).toBe(false);
  });

  it("lets the hair fall over the body, whatever its build, and swing with the step", () => {
    for (const style of ["long", "wavy", "braids"]) for (const weight of [-2, 0, 2]) {
      const m = A.carveAvatar({ ...base, bag: null, weight, hair: { style, color: "#7a4a2a" } } as any) as any, name = (i: number) => A.BONES[m.skin[i]], body = new Map<string, number>(), chin = m.joints[A.BONES.indexOf("head")][1];
      const [cx] = m.joints[A.BONES.indexOf("neck")], cell = (i: number) => { const [x, y, z] = m.positions.slice(i * 3, i * 3 + 3); return [`${Math.floor(y)}|${Math.floor((Math.atan2(z, x - cx) / Math.PI + 1) * 8)}`, Math.hypot(x - cx, z), y] as [string, number, number]; };
      for (let i = 0; i < m.skin.length; i++) if (/^(chest|spine)$/.test(name(i))) { const [k, r] = cell(i); body.set(k, Math.min(body.get(k) ?? 99, r)); }
      let hung = 0; for (let i = 0; i < m.skin.length; i++) if (/^hair/.test(name(i))) { hung++; const [k, r, y] = cell(i); if (y < chin - 3 && body.has(k)) expect(r, `${style} ${weight}: se mete en el cuerpo`).toBeGreaterThan(body.get(k)! - 1.3); }
      expect(hung, style).toBeGreaterThan(40);
    }
    const run = (speed: number) => { const st = A.newGait() as any; for (let i = 0; i < 200; i++) A.advanceGait(st, speed / 60, 1 / 60, 0.48); return A.gaitPose(st, { ...(A.rigOf(A.carveAvatar(base)) as any), cellM: 0.05 }).rot[A.BONES.indexOf("hairB") * 3 + 2]; };
    expect(run(4.6)).toBeLessThan(run(1.3)); expect(run(1.3)).toBeLessThan(0); // it trails behind
    const st = A.newGait() as any; A.pushHair(st, 0, 0, 0, 0, 1 / 60); for (let i = 0; i < 12; i++) A.pushHair(st, 0, 0, 0, 6, 1 / 60); const turned = Math.abs(st.hair.z); expect(turned).toBeGreaterThan(3);
    for (let i = 0; i < 240; i++) A.pushHair(st, 0, 0, 0, 0, 1 / 60); expect(Math.abs(st.hair.z)).toBeLessThan(0.2); // and settles
  });

  it("does not come apart when it walks, runs, sits or waves", () => {
    const m = A.carveAvatar(base) as any, rig = { ...(A.rigOf(m) as any), cellM: 0.05 };
    // (the hanging hair opens between its chains when it runs: it gets more room)
    const edges: number[][] = []; for (let i = 0; i < m.indices.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) if (m.blend[m.indices[i + a]] || m.blend[m.indices[i + b]]) edges.push([m.indices[i + a], m.indices[i + b]]);
    const size = (p: number[][], [a, b]: number[]) => Math.hypot(...[0, 1, 2].map((k) => p[a][k] - p[b][k])), rest = posed(m, A.restPose());
    for (const [speed, opts] of [[1.3, {}], [4.6, {}], [0, { seated: true }], [0, { arms: "wave" }], [0, { arms: "raised" }]] as any[]) for (let k = 0; k < 8; k++) {
      const st = A.newGait() as any; for (let i = 0; i < 200; i++) A.advanceGait(st, speed / 60, 1 / 60, 0.48); st.phase = k / 8;
      const p = posed(m, A.gaitPose(st, rig, undefined, opts)); for (const e of edges) expect(size(p, e)).toBeLessThan(size(rest, e) + (/^hair/.test(A.BONES[m.skin[e[0]]]) ? 4.6 : 3.2));
    }
  });

  it("keeps the planted foot on the floor", () => {
    const m = A.carveAvatar(base) as any, rig = { ...(A.rigOf(m) as any), cellM: 0.05 };
    for (let k = 0; k < 24; k++) {
      const st = A.newGait() as any; for (let i = 0; i < 200; i++) A.advanceGait(st, 1.3 / 60, 1 / 60, 0.48); st.phase = k / 24;
      const low = Math.min(...posed(m, A.gaitPose(st, rig)).map((v) => v[1])); expect(Math.abs(low), `fase ${k}`).toBeLessThan(0.75);
    }
  });
});

describe("registered art", () => {
  const clear = () => A.defineArt({ kits: { test: null }, wear: { test: null }, performers: { test: null } } as any);
  afterEach(clear);

  it("dresses in the game's gear without touching the person's own clothes", () => {
    const before = JSON.stringify(base);
    expect(A.dressInGear(base, {})).toBe(base);
    const band = A.dressInGear({ ...base, accessories: [{ id: "cap" }, { id: "glasses" }] }, { suit: true, hat: "bandHat", drum: true }) as any;
    expect(band.uniform).toBe(true);
    expect(band.accessories.map((a: any) => a.id)).toEqual(["glasses", "bandHat", "drum"]);
    expect((A.dressInGear(base, { drum: true, hat: "santa" }, true) as any).accessories.map((a: any) => a.id)).not.toContain("drum");
    expect(JSON.stringify(base)).toBe(before);
  });

  it("draws nothing for an id nobody registered", () => {
    const dressed: DressedProfile = { ...base, kit: { shirt: "nope", shorts: "nope" }, wear: ["nope"], performer: "nope" };
    expect(composeAvatar(dressed).cells).toEqual(composeAvatar(base).cells);
    expect(A.wearPieces(base, ["nope"])).toBe(base);
  });

  it("paints a registered piece in the drawing and in the body", () => {
    const [r, c] = [30, 17];
    A.defineArt({ wear: { _note: "ignored", test: { inks: { a: "#ff00ff" }, cells: { front: [["torso", r, r, c, c, "a"]] } } } } as any);
    expect(A.wearIds()).toContain("test");
    expect(A.wearIds()).not.toContain("_note");
    const look = A.wearPieces(base, ["test"]) as DressedProfile;
    expect(composeAvatar(look).cells.flat()).toContain("#ff00ff");
    expect(A.carveAvatar(look)).not.toEqual(A.carveAvatar(base));
  });

  it("is dropped by the profile the account stores", () => {
    expect(normalizeAvatar({ ...base, wear: ["test"], performer: "x", kit: {}, uniform: true })).toEqual(normalizeAvatar(base));
  });
});

// A misspelt name in the tuning does not fail, it is ignored: a part that never paints over another, a bag on no bone.
describe("what is worn and held", () => {
  const J = Object.fromEntries(A.BONES.map((b: string, i: number) => [b, i]));
  it("wears a drum whose skin faces up, in front of the body", () => {
    const { drum } = A.carveAvatar({ ...base, accessories: [{ id: "drum", color: "#b52039" }] } as any) as any;
    expect(drum.ax[1]).toBeGreaterThan(0.9);
    expect(drum.at[0]).toBeGreaterThan(drum.r);
    expect((A.carveAvatar(base) as any).drum).toBeNull();
  });

  it("has solid hands: their faces look out", () => {
    const m = A.carveAvatar(base) as any;
    for (const s of ["R", "L"]) {
      const bones = new Set([`hand${s}`, `index${s}`, `indexTip${s}`, `fingers${s}`, `fingersTip${s}`, `thumb${s}`].map((b) => J[b])), o = m.joints[J[`fingers${s}`]];
      let volume = 0; for (let i = 0; i < m.indices.length; i += 3) { const t = [...m.indices.subarray(i, i + 3)] as number[]; if (!t.every((v) => bones.has(m.skin[v]))) continue; const [a, b, c] = t.map((v) => [0, 1, 2].map((k) => m.positions[v * 3 + k] - o[k])); volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; }
      expect(volume, s).toBeGreaterThan(1.5);
    }
  });

  it("closes the fist around a pole: it runs through the palm, along the thumb", () => {
    const { joints } = A.carveAvatar(base) as any, at = [6, joints[J.neck][1] - 6, 10.5];
    for (const [s, sign] of [["R", 1], ["L", -1]] as const) {
      const pole = [at[0], at[1], at[2] * sign], pose = A.reachArms(A.restPose(), joints, { [s]: pole, hold: { [s]: { along: [0, 1, 0], r: 0.5 } } } as any);
      const { R, T } = A.boneMatrices(joints, pose), h = J[`hand${s}`], gap = Math.hypot(T[h][0] - pole[0], T[h][2] - pole[2]);
      expect(gap).toBeGreaterThan(1); expect(gap).toBeLessThan(2.6);
      const turn = A.TUNING.voxel.body.hand.turnDeg * Math.PI / 180, thumb = A.apply3(R[h], Math.cos(turn), 0, -sign * Math.sin(turn));
      expect(thumb[1]).toBeGreaterThan(0.99);
    }
  });

  /** The posed hand: its fingers, where its palm looks and how much the wrist bends, in degrees. */
  const handOf = (joints: any, pose: any, s: "R" | "L") => {
    const { R, T } = A.boneMatrices(joints, pose), K = R[J[`hand${s}`]], sign = s === "R" ? 1 : -1, c = Math.cos(A.TUNING.voxel.body.hand.turnDeg * Math.PI / 180), n = Math.sin(A.TUNING.voxel.body.hand.turnDeg * Math.PI / 180);
    const fingers = A.apply3(K, 0, -1, 0), palm = A.apply3(K, -n, 0, -sign * c), fore = T[J[`hand${s}`]].map((v: number, i: number) => v - T[J[`lowerArm${s}`]][i]), l = Math.hypot(...(fore as [number, number, number]));
    return { T, M: A.boneMatrices(joints, pose).M, fingers, palm, bend: Math.acos(fore.reduce((a: number, v: number, i: number) => a + v * fingers[i] / l, 0)) * 180 / Math.PI };
  };

  it("lays the palm where it is told, with the fingertips on the point", () => {
    const { joints } = A.carveAvatar(base) as any, G = A.TUNING.voxel.body.hand.grip;
    for (const [s, sign] of [["R", 1], ["L", -1]] as const) {
      // an open hand on a drum skin, at the height of the belt
      const point = [8, joints[J.neck][1] - 9, 5 * sign], fold = [10, 12], hold = { along: [0, 0, -sign], palm: [0, -1, 0], fold, tips: true };
      const { T, M, palm } = handOf(joints, A.reachArms(A.restPose(), joints, { [s]: point, hold: { [s]: hold } } as any), s);
      expect(palm[1]).toBeLessThan(-0.99);
      // the pad: near the end of the last segment, on its inner side
      const tip = J[`fingersTip${s}`], size = Math.hypot(...[0, 1, 2].map((i) => joints[tip][i] - joints[J[`fingers${s}`]][i]) as [number, number, number]), turn = A.TUNING.voxel.body.hand.turnDeg * Math.PI / 180;
      const pad = A.apply3(M[tip], -Math.sin(turn) * size * G.padK, -size * G.tipAt, -sign * Math.cos(turn) * size * G.padK).map((v: number, i: number) => v + T[tip][i]);
      expect(Math.abs(pad[1] - point[1])).toBeLessThan(0.15); expect(Math.abs(pad[0] - point[0])).toBeLessThan(0.25);
    }
  });

  it("leans the hand into the forearm, as far as it is allowed", () => {
    const { joints } = A.carveAvatar(base) as any;
    for (const [s, sign] of [["R", 1], ["L", -1]] as const) {
      // a stick that points forward: square to the fingers, the wrist has to bend all the way
      const point = [9, joints[J.neck][1] - 5, 7 * sign], bend = (more: object) => handOf(joints, A.reachArms(A.restPose(), joints, { [s]: point, hold: { [s]: { along: [0.9, -0.3, 0], r: 0.3, ...more } } } as any), s).bend;
      expect(bend({}) - bend({ slant: 25 })).toBeGreaterThan(20);
      // and a key that looks away from the arm
      const key = { along: [0, 1, 0], palm: [-1, 0, 0.2 * sign], r: 0.3, fold: [30, 30], tips: true };
      expect(bend({ ...key, roll: 20 })).toBeLessThan(bend(key) - 12);
    }
  });

  it("presses with the index or with the other three without moving the wrist", () => {
    const { joints } = A.carveAvatar(base) as any, point = [8, joints[J.neck][1] - 9, 5], hold = { along: [0, 0, -1], palm: [0, -1, 0], fold: [30, 30], tips: true };
    const at = (press?: number[]) => { const pose = A.reachArms(A.restPose(), joints, { R: point, hold: { R: { ...hold, press } } } as any); return { pose, T: A.boneMatrices(joints, pose).T }; };
    const calm = at(), index = at([-20, 0]);
    expect(Math.hypot(...[0, 1, 2].map((i) => calm.T[J.handR][i] - index.T[J.handR][i]) as [number, number, number])).toBeLessThan(1e-6);
    expect(index.T[J.indexTipR][1]).toBeGreaterThan(calm.T[J.indexTipR][1] + 0.1);
    expect(index.T[J.fingersTipR][1]).toBeCloseTo(calm.T[J.fingersTipR][1], 6);
  });
});

describe("tuning", () => {
  const code = readFileSync("src/avatar3d/voxel.js", "utf8");
  const groups = [...code.matchAll(/\{ id: "([\w.]+)", parts:/g)].map((m) => m[1]);
  const headGroups = [...code.matchAll(/\{ id: "([\w.]+)", parts: \[[^\]]*\], bone: "head"/g)].map((m) => m[1]);
  const ids = (slot: keyof typeof catalog.slots) => catalog.slots[slot].map((e) => e.id);

  it("names groups, parts and bags that exist", () => {
    const parts = ["head", "face", "neck", "torso", "hips", "skirt", "hair", "bag", ...ids("accessory").map((id) => `acc.${id}`)];
    for (const [, plan] of rows(T.voxel.plan)) expect(plan.exp >= 2 && plan.slack >= 1 && plan.minHalf >= 1).toBe(true);
    for (const [group, list] of rows(T.voxel.paintOver)) {
      expect(groups).toContain(group);
      for (const part of list) expect(parts).toContain(part);
    }
    for (const id of ["backpack", "crossbody", "tote", "handbag"]) expect(ids("bag")).toContain(id);
  });

  it("carves fine only what hangs from the head", () => {
    const R = T.voxel.round;
    expect([2, 3]).toContain(R.scale);
    for (const id of R.fine) expect(headGroups).toContain(id);
    for (const [id, shape] of rows(R.shape)) expect(R.fine.includes(id) && shape.exp >= 2 && shape.slack >= 1).toBe(true);
    for (const id of R.smooth.groups) expect(Object.keys(R.shape)).toContain(id);
    expect(R.smooth.k >= 0 && R.smooth.k <= 1).toBe(true);
  });

  it("keeps the head over the neck and the shoes in shape", () => {
    const V = T.voxel, S = V.body.shoe;
    expect(Number.isInteger(V.headBackCells) && V.headBackCells >= 0 && V.headBackCells <= 5).toBe(true);
    expect(V.ears.depthCells >= 1).toBe(true);
    // the foot is a block, the same on both sides; its toes are painted
    expect(S.inner).toEqual(S.outer); expect(V.pixels.toes.lines.length).toBeGreaterThan(2);
    for (const k of ["outer", "inner", "top", "bare"]) expect(S[k][0][0] === 0 && S[k].at(-1)[0] === 1).toBe(true);
    expect(S.cuts[0] === 0 && S.cuts.at(-1) === 1).toBe(true);
    for (const [id] of rows(S.more)) expect(ids("shoes")).toContain(id);
  });

  it("joins walk, jog and run without crouching", () => {
    const G = T.gait, steps = [G.walk, G.jog, G.run];
    expect(G.standMS < G.walk.upToMS && G.walk.upToMS < G.jog.upToMS && G.jog.upToMS < G.run.upToMS).toBe(true);
    for (let i = 1; i < 3; i++) expect(steps[i].stride[0]).toBe(steps[i - 1].stride[1]);
    for (const s of steps) expect(s.duty > 0 && s.duty < 1 && s.stride[0] <= s.stride[1]).toBe(true);
    expect(G.hipDropK > 0 && G.hipDropK <= 0.08 && G.walk.leanDeg <= 3 && G.jog.leanDeg <= 8 && G.run.leanDeg <= 8).toBe(true);
    expect(G.toeCells > G.heelCells && G.sweepMaxK > 0 && G.scale.hipK > 0 && G.scale.hipK < 0.5).toBe(true);
    expect(G.scale.walkTopM).toBeGreaterThan(G.scale.humanM);
    expect(T.stature.stepK >= 0 && T.stature.stepK < 0.25).toBe(true);
  });

  it("has one hollow-wheeled chair per catalog model", () => {
    const C = T.chair3d;
    expect(rows(C.models).map(([id]) => id).sort()).toEqual(ids("wheelchair").sort());
    for (const [, M] of rows(C.models)) {
      expect(M.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(["plates", "bar"]).toContain(M.footrest);
      expect(M.kneeDeg >= 60 && M.kneeDeg <= 110 && M.liftCells > 0 && M.camberDeg >= 0 && M.camberDeg <= 15).toBe(true);
    }
    expect(0 < C.wheel.rimK && C.wheel.rimK < C.wheel.tyreK && C.wheel.tyreK < 1).toBe(true);
    expect(C.wheel.spokes >= 4 && C.wheel.spokeCells < C.wheel.hubCells).toBe(true);
  });

  it("fits robes, veils, helmets and swimmers", () => {
    const K = T.costumes;
    expect(K.robe.elbowOut).toBeGreaterThan(0.55);
    expect(K.cape.lift > 0 && K.cape.armGap > 1 && K.cape.hemHalf > 0).toBe(true);
    expect(K.veil.radiusCells).toBeGreaterThan(K.headCells / 2 + 1.5);
    expect(T.helmet3d.radiusCells > 0 && T.helmet3d.liftCells > 0).toBe(true);
    expect(T.swim.lieLiftK >= 0 && T.swim.lieLiftK < 0.3).toBe(true);
  });
});

describe("far bodies", () => {
  it("keeps the figure with a fraction of the faces, one bone per vertex", () => {
    const carved = A.carveAvatar(base) as any;
    const box = (P: Float32Array) => [0, 1, 2].map((k) => { let a = Infinity, b = -Infinity; for (let i = k; i < P.length; i += 3) { a = Math.min(a, P[i]); b = Math.max(b, P[i]); } return b - a; });
    let faces = carved.indices.length;
    (A.farBodies(carved) as any[]).forEach((far, i) => {
      expect(far.indices.length).toBeLessThan(faces * (i ? 0.85 : 0.9));   // (the first one keeps the head on the drawn grid)
      faces = far.indices.length;
      expect(Math.max(...far.indices)).toBeLessThan(far.skin.length);
      expect(new Set(far.skin)).toEqual(new Set(carved.skin));
      box(far.positions).forEach((side, k) => expect(Math.abs(side - box(carved.positions)[k])).toBeLessThan(T.lod.cells[i] * 2));
    });
  });
});

describe("far bodies", () => {
  // the first two far levels keep the drawn face: eyes and mouth stay the same inks, on the head's own bounds
  it("keep the drawn face and the head's size", () => {
    const head = A.BONES.indexOf("head");
    for (const [label, profile] of looks.slice(0, 4)) {
      const body = A.carveAvatar(profile) as any;
      const of = (m: any) => {
        const inks = new Set<string>(), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
        for (let i = 0; i < m.skin.length; i++) if (m.skin[i] === head) { inks.add([0, 1, 2].map((k) => Math.round(m.colors[i * 3 + k] * 40)).join()); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], m.positions[i * 3 + k]); hi[k] = Math.max(hi[k], m.positions[i * 3 + k]); } }
        return { inks, lo, hi };
      };
      const near = of(body), dark = [...near.inks].filter((k) => k.split(",").every((v) => +v < 8));
      (A.farBodies(body) as any[]).slice(0, 2).forEach((m, level) => {
        const far = of(m);
        expect(dark.some((k) => far.inks.has(k)), `${label}/${level}: eyes`).toBe(dark.length > 0);
        for (let k = 0; k < 3; k++) { expect(Math.abs(far.lo[k] - near.lo[k]), `${label}/${level}`).toBeLessThan(2.1); expect(Math.abs(far.hi[k] - near.hi[k]), `${label}/${level}`).toBeLessThan(2.1); }
        expect(m.indices.length).toBeLessThan(body.indices.length);
      });
    }
  });
});

describe("nativity robes", () => {
  it("hang as a toga down to the floor all around, with nothing of the cut skirt left", () => {
    const look = { robe: ["#7a1f2b", "#a33241", "#b5404f"], mantle: "#c9a24a" }, K = T.costumes.toga;
    const body = A.carveAvatar({ ...base, top: null, bottom: null, dress: { id: catalog.slots.dress[0].id } }) as any, robed = A.robedBody(body, look) as any;
    const O = body.joints[A.BONES.indexOf("hips")], low = Array(12).fill(1e9), used = new Set<number>(robed.indices);
    for (const v of used) if (v >= body.skin.length) { const a = Math.atan2(robed.positions[v * 3 + 2] - O[2], robed.positions[v * 3] - O[0]), i = Math.floor(((a / (2 * Math.PI) + 1) % 1) * 12); low[i] = Math.min(low[i], robed.positions[v * 3 + 1]); }
    for (const y of low) expect(y).toBeLessThan(K.hem + K.toesCells + 0.6);
    expect(A.robedBody(body, look)).toBe(robed);
  });
});

describe("skirts", () => {
  it("measure the leg and not the cloth, so the shin never grows out over the skirt", () => {
    const legOf = (over: any) => (A.rigOf(A.carveAvatar({ ...base, ...over } as any)) as any).leg, bare = legOf({ dress: null, bottom: { id: "shorts" } });
    for (const over of [{ dress: null, bottom: { id: "skirt" } }, ...catalog.slots.dress.map((d) => ({ top: null, bottom: null, dress: { id: d.id } }))]) {
      const L = legOf(over); expect(L.thigh.front).toBeLessThan(bare.thigh.front + 0.6); expect(L.shin.front).toBeLessThan(bare.shin.front + 0.6);
    }
  });
  it("hang while walking and go with the thighs only when sitting", () => {
    const B = A.BONES as string[], pose = A.restPose() as any, z = (b: string) => pose.rot[B.indexOf(b) * 3 + 2];
    pose.rot[B.indexOf("thighR") * 3 + 2] = 0.5; pose.rot[B.indexOf("thighL") * 3 + 2] = -0.5; A.drapeSkirt(pose);
    expect(Math.abs(z("skirtFore"))).toBeLessThan(0.15); expect(Math.abs(z("skirtAft"))).toBeLessThan(0.15);
    for (const s of ["R", "L"]) { pose.rot[B.indexOf("thigh" + s) * 3 + 2] = 1.5; pose.rot[B.indexOf("shin" + s) * 3 + 2] = -1.5; }
    A.drapeSkirt(pose); expect(z("skirtFore")).toBeCloseTo(1.5, 5); expect(z("skirtFore") + z("skirtForeTip")).toBeCloseTo(0, 5);
  });
  it("are pushed by the shoe instead of letting it through, walking and running", () => {
    const B = A.BONES as string[], cloth = ["skirtFore", "skirtForeTip", "skirtAft", "skirtAftTip"].map((b) => B.indexOf(b)), shoe = ["footR", "toeR", "footL", "toeL", "shinR", "shinL"].map((b) => B.indexOf(b)), worst: string[] = [];
    for (const over of [{ dress: null, bottom: { id: "skirt" } }, ...catalog.slots.dress.map((d) => ({ top: null, bottom: null, dress: { id: d.id } }))]) {
      const m = A.carveAvatar({ ...base, ...over } as any) as any, rig = { ...(A.rigOf(m) as any), cellM: 0.05 }, I = m.indices as Uint32Array, J = m.joints[B.indexOf("hips")], used = [...new Set(I)], floor = Math.min(...used.filter((v) => cloth.includes(m.skin[v])).map((v) => m.positions[v * 3 + 1])), hem = used.filter((v) => cloth.includes(m.skin[v]) && m.positions[v * 3 + 1] < floor + 0.1), feet = used.filter((v) => shoe.includes(m.skin[v])), tris: number[] = [];
      for (let t = 0; t < I.length; t += 3) if (cloth.includes(m.skin[I[t]])) tris.push(t);
      for (const speed of [1.3, 4.4]) for (let k = 0; k < 8; k++) {
        const st = A.newGait() as any; for (let i = 0; i < 200; i++) A.advanceGait(st, speed / 60, 1 / 60, 0.48); st.phase = k / 8;
        const p = posed(m, A.gaitPose(st, rig)), T3 = tris.map((t) => [p[I[t]], p[I[t + 1]], p[I[t + 2]]]).map((q) => ({ q, y0: Math.min(q[0][1], q[1][1], q[2][1]), y1: Math.max(q[0][1], q[1][1], q[2][1]), z0: Math.min(q[0][2], q[1][2], q[2][2]), z1: Math.max(q[0][2], q[1][2], q[2][2]) }));
        let out = 0;
        for (const v of feet) {
          const [x, y, z] = p[v]; let lo = 1e9, hi = -1e9;
          for (const { q: [a, b, c], y0, y1, z0, z1 } of T3) {
            if (y < y0 || y > y1 || z < z0 || z > z1) continue;
            const D = (b[1] - a[1]) * (c[2] - a[2]) - (c[1] - a[1]) * (b[2] - a[2]); if (Math.abs(D) < 1e-6) continue;
            const s = ((y - a[1]) * (c[2] - a[2]) - (c[1] - a[1]) * (z - a[2])) / D, t = ((b[1] - a[1]) * (z - a[2]) - (y - a[1]) * (b[2] - a[2])) / D; if (s < 0 || t < 0 || s + t > 1) continue;
            const h = a[0] + s * (b[0] - a[0]) + t * (c[0] - a[0]); lo = Math.min(lo, h); hi = Math.max(hi, h);
          }
          // (por debajo de la orilla de ese lado el zapato va libre: cuenta sólo donde hay tela que lo tape)
          const over = (side: number) => { const h = hem.filter((e) => Math.sign(m.positions[e * 3] - J[0]) === side && Math.abs(m.positions[e * 3] - J[0]) > 3 && Math.abs(p[e][2] - z) < 2).map((e) => p[e][1]); return h.length > 0 && y > Math.max(...h) + 0.1; };
          const e = hi - lo < 1 ? 0 : Math.max(over(1) ? x - hi : 0, over(-1) ? lo - x : 0); out = Math.max(out, e);
        }
        if (out > 0.25) worst.push(`${(over as any).dress?.id || "skirt"} ${speed} m/s fase ${k / 8}: ${out.toFixed(2)}`);
      }
    }
    expect(worst).toEqual([]);
  });
});

describe("bare arms", () => {
  it("are as wide as the hand on every build, and a long sleeve stays wider", () => {
    const B = A.BONES as string[], wide = (over: any, bones: string[]) => { const m = A.carveAvatar({ ...base, ...over } as any) as any, ids = bones.map((b) => B.indexOf(b)); return [0, 2].map((a) => { const v = [...m.skin].flatMap((b, i) => (ids.includes(b) ? [m.positions[i * 3 + a]] : [])); return Math.max(...v) - Math.min(...v); }); };
    for (const weight of [-2, 0, 2]) {
      const over = { weight, top: null, bottom: null, dress: { id: "midi" } }, arm = wide(over, ["lowerArmR"]), hand = wide(over, ["handR"]);
      for (const k of [0, 1]) expect(arm[k], `contextura ${weight}`).toBeCloseTo(hand[k], 5);
    }
    expect(wide({ top: null, bottom: null, dress: { id: "long" } }, ["lowerArmR"])[1]).toBeGreaterThan(wide({ top: null, bottom: null, dress: { id: "midi" } }, ["lowerArmR"])[1]);
  });
});
