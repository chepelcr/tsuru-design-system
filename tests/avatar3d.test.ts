import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { composeAvatar } from "../src/avatar/compose";
import { catalog, DEFAULT_AVATAR, normalizeAvatar, type AvatarProfile, type Direction, type DressedProfile } from "../src/avatar/schema";
import * as A from "../src/avatar3d/index.js";

const T = A.TUNING as any;
const rows = (table: Record<string, any>) => Object.entries(table).filter(([k]) => !k.startsWith("_"));
const directions: Direction[] = ["front", "right", "back", "left"];
const base = DEFAULT_AVATAR;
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
      expect(triangles, label).toBeLessThan(11500);
      expect(m.positions.every(Number.isFinite), label).toBe(true);
      expect(Math.max(...m.skin), label).toBeLessThan(A.BONES.length);
      expect(m.joints[A.BONES.indexOf("upperArmR")][2], label).toBeGreaterThan(0);
    }
    // the poses and dances address the first sixteen by number: new bones only go at the end
    expect(A.BONES).toHaveLength(37);
    expect(A.BONES.slice(0, 16).at(-1)).toBe("footL");
  });

  // The game and the account must show the same person: a different digest means everyone's body changed.
  it("keeps the default person as it is", () => {
    const m = A.carveAvatar(base) as any;
    const hash = createHash("sha1").update(new Uint8Array(m.positions.buffer)).update(new Uint8Array(m.colors.buffer)).digest("hex");
    expect(hash.slice(0, 12)).toMatchInlineSnapshot(`"dc1e9da4a425"`);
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

describe("the body", () => {
  const posed = (m: any, pose: any) => { // every vertex where the pose leaves it, between its two bones
    const { R, T: at } = A.boneMatrices(m.joints, pose) as any, out: number[][] = [];
    const put = (b: number, v: number[]) => { const q = [0, 1, 2].map((k) => v[k] - m.joints[b][k]); return [0, 1, 2].map((k) => R[b][k * 3] * q[0] + R[b][k * 3 + 1] * q[1] + R[b][k * 3 + 2] * q[2] + at[b][k]); };
    for (let i = 0; i < m.skin.length; i++) { const v = [...m.positions.slice(i * 3, i * 3 + 3)], w = m.blend[i] / 255, a = put(m.skin[i], v), b = w ? put(m.skin2[i], v) : a; out.push(a.map((x, k) => x * (1 - w) + b[k] * w)); }
    return out;
  };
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
      expect(Math.abs(foot[0] - leg[0]), `${what}: talón`).toBeLessThan(0.4);
      expect(foot[1] - leg[1], `${what}: punta`).toBeGreaterThan(1.5);
      expect(Math.abs((foot[2] + foot[3] - leg[2] - leg[3]) / 2), `${what}: centro`).toBeLessThan(0.55);
    }
  });

  it("wraps each braid with a tie that faces outwards", () => {
    const m = A.carveAvatar({ ...base, bag: null, accessories: [], hair: { style: "braids", color: "#47302a" } } as any) as any, tie = [1, 3, 5].map((i) => parseInt(T.voxel.hair.tie.slice(i, i + 2), 16) / 255);
    const at = (i: number) => [0, 1, 2].map((k) => m.positions[i * 3 + k]), red = (i: number) => Math.abs(m.colors[i * 3] / m.colors[i * 3 + 1] - tie[0] / tie[1]) < 0.4 && Math.abs(m.colors[i * 3] / m.colors[i * 3 + 2] - tie[0] / tie[2]) < 0.6;
    for (const side of [1, -1]) {
      const tris: number[][][] = []; for (let i = 0; i < m.indices.length; i += 3) { const t = [...m.indices.slice(i, i + 3)] as number[]; if (t.every(red) && t.every((v) => at(v)[2] * side > 0 && at(v)[1] > m.joints[A.BONES.indexOf("chest")][1])) tris.push(t.map(at)); }
      expect(tris.length).toBeGreaterThan(8); const all = tris.flat(), o = [0, 1, 2].map((k) => all.reduce((n, p) => n + p[k], 0) / all.length);
      for (const [a, b, c] of tris) { const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; expect(n[0] * (a[0] - o[0]) + n[2] * (a[2] - o[2])).toBeGreaterThan(0); }
    }
  });

  it("lets the hair fall over the body, whatever its build, and swing with the step", () => {
    for (const style of ["bob", "long", "wavy", "braids"]) for (const weight of [-2, 0, 2]) {
      const m = A.carveAvatar({ ...base, bag: null, weight, hair: { style, color: "#7a4a2a" } } as any) as any, name = (i: number) => A.BONES[m.skin[i]], body = new Map<string, number>(), chin = m.joints[A.BONES.indexOf("head")][1];
      const [cx] = m.joints[A.BONES.indexOf("neck")], cell = (i: number) => { const [x, y, z] = m.positions.slice(i * 3, i * 3 + 3); return [`${Math.floor(y)}|${Math.floor((Math.atan2(z, x - cx) / Math.PI + 1) * 8)}`, Math.hypot(x - cx, z), y] as [string, number, number]; };
      for (let i = 0; i < m.skin.length; i++) if (/^(chest|spine)$/.test(name(i))) { const [k, r] = cell(i); body.set(k, Math.min(body.get(k) ?? 99, r)); }
      let hung = 0; for (let i = 0; i < m.skin.length; i++) if (/^hair/.test(name(i))) { hung++; const [k, r, y] = cell(i); if (y < chin - 3 && body.has(k)) expect(r, `${style} ${weight}: se mete en el cuerpo`).toBeGreaterThan(body.get(k)! - 1.2); }
      expect(hung, style).toBeGreaterThan(40);
    }
    const run = (speed: number) => { const st = A.newGait() as any; for (let i = 0; i < 200; i++) A.advanceGait(st, speed / 60, 1 / 60, 0.48); return A.gaitPose(st, { ...(A.rigOf(A.carveAvatar(base)) as any), cellM: 0.05 }).rot[A.BONES.indexOf("hairB") * 3 + 2]; };
    expect(run(4.6)).toBeLessThan(run(1.3)); expect(run(1.3)).toBeLessThan(0); // it trails behind
    const st = A.newGait() as any; A.pushHair(st, 0, 0, 0, 0, 1 / 60); for (let i = 0; i < 12; i++) A.pushHair(st, 0, 0, 0, 6, 1 / 60); const turned = Math.abs(st.hair.z); expect(turned).toBeGreaterThan(3);
    for (let i = 0; i < 240; i++) A.pushHair(st, 0, 0, 0, 0, 1 / 60); expect(Math.abs(st.hair.z)).toBeLessThan(0.2); // and settles
  });

  it("does not come apart when it walks, runs, sits or waves", () => {
    const m = A.carveAvatar(base) as any, rig = { ...(A.rigOf(m) as any), cellM: 0.05 };
    const edges: number[][] = []; for (let i = 0; i < m.indices.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) if (m.blend[m.indices[i + a]] || m.blend[m.indices[i + b]]) edges.push([m.indices[i + a], m.indices[i + b]]);
    const size = (p: number[][], [a, b]: number[]) => Math.hypot(...[0, 1, 2].map((k) => p[a][k] - p[b][k])), rest = posed(m, A.restPose());
    for (const [speed, opts] of [[1.3, {}], [4.6, {}], [0, { seated: true }], [0, { arms: "wave" }], [0, { arms: "raised" }]] as any[]) for (let k = 0; k < 8; k++) {
      const st = A.newGait() as any; for (let i = 0; i < 200; i++) A.advanceGait(st, speed / 60, 1 / 60, 0.48); st.phase = k / 8;
      const p = posed(m, A.gaitPose(st, rig, undefined, opts)); for (const e of edges) expect(size(p, e)).toBeLessThan(size(rest, e) + 3.2);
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
    // each foot has an arch and a big toe: the inner edge is not the outer one mirrored
    expect(S.inner).not.toEqual(S.outer);
    for (const k of ["outer", "inner", "top", "bare"]) expect(S[k][0][0] === 0 && S[k].at(-1)[0] === 1).toBe(true);
    expect(S.cuts[0] === 0 && S.cuts.at(-1) === 1 && S.toes.length === 5).toBe(true);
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
      expect(far.indices.length).toBeLessThan(faces * 0.75);
      faces = far.indices.length;
      expect(Math.max(...far.indices)).toBeLessThan(far.skin.length);
      expect(new Set(far.skin)).toEqual(new Set(carved.skin));
      box(far.positions).forEach((side, k) => expect(Math.abs(side - box(carved.positions)[k])).toBeLessThan(T.lod.cells[i] * 2));
    });
  });
});
