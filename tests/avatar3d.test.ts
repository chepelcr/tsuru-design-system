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
      expect(triangles, label).toBeLessThan(4000);
      expect(m.positions.every(Number.isFinite), label).toBe(true);
      expect(Math.max(...m.skin), label).toBeLessThan(A.BONES.length);
      expect(m.joints[A.BONES.indexOf("upperArmR")][2], label).toBeGreaterThan(0);
    }
    expect(A.BONES).toHaveLength(16);
  });

  // The game and the account must show the same person: a different digest means everyone's body changed.
  it("keeps the default person as it is", () => {
    const m = A.carveAvatar(base) as any;
    const hash = createHash("sha1").update(new Uint8Array(m.positions.buffer)).update(new Uint8Array(m.colors.buffer)).digest("hex");
    expect(hash.slice(0, 12)).toMatchInlineSnapshot(`"97d0d5b0353d"`);
  });

  it("plants the hands where it is asked to", () => {
    const carved = A.carveAvatar(base) as any;
    const pose = A.gaitPose(A.newGait(), { ...(A.rigOf(carved) as any), cellM: 0.05 });
    const held = { cane: "wood", lantern: null };
    const reach = A.heldReach(carved, held) as any;
    A.reachArms(pose, carved.joints, reach);
    const { T: at } = A.boneMatrices(carved.joints, pose) as any;
    expect(Math.hypot(...[0, 1, 2].map((i) => at[A.BONES.indexOf("handR")][i] - reach.R[i]))).toBeLessThan(0.6);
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
describe("tuning", () => {
  const code = readFileSync("src/avatar3d/voxel.js", "utf8");
  const groups = [...code.matchAll(/\{ id: "([\w.]+)", parts:/g)].map((m) => m[1]);
  const headGroups = [...code.matchAll(/\{ id: "([\w.]+)", parts: \[[^\]]*\], bone: "head"/g)].map((m) => m[1]);
  const ids = (slot: keyof typeof catalog.slots) => catalog.slots[slot].map((e) => e.id);

  it("names groups, parts, bags and bones that exist", () => {
    const parts = ["head", "face", "neck", "torso", "hips", "skirt", "hair", "bag", ...ids("accessory").map((id) => `acc.${id}`)];
    for (const [, plan] of rows(T.voxel.plan)) expect(plan.exp >= 2 && plan.slack >= 1 && plan.minHalf >= 1).toBe(true);
    for (const [group, list] of rows(T.voxel.paintOver)) {
      expect(groups).toContain(group);
      for (const part of list) expect(parts).toContain(part);
    }
    for (const [bag, spec] of rows(T.voxel.bags)) {
      expect(ids("bag").filter((id) => id !== "backpack")).toContain(bag);
      expect(["front", "center", "arm"]).toContain(spec.depth);
      expect(spec.cells).toBeGreaterThanOrEqual(1);
      if (spec.bone) expect(A.BONES).toContain(spec.bone);
    }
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
    const V = T.voxel, S = V.shoes;
    expect(Number.isInteger(V.headBackCells) && V.headBackCells >= 0 && V.headBackCells <= 5).toBe(true);
    expect(V.hairWrap.faceCells >= 1 && V.hairWrap.faceCells <= 8 && V.ears.depthCells >= 1).toBe(true);
    expect(Number.isInteger(S.scale) && S.scale >= 2).toBe(true);
    for (const id of S.closed) expect(ids("shoes")).toContain(id);
    for (const k of ["heelCells", "heelTopCells", "toeDropCells", "bevelCells", "collarCells"]) expect(S[k] > 0 && S[k] <= 2).toBe(true);
    expect(S.toeDropCells).toBeLessThan(2);
  });

  it("joins walk, jog and run without crouching", () => {
    const G = T.gait, steps = [G.walk, G.jog, G.run];
    expect(G.standMS < G.walk.upToMS && G.walk.upToMS < G.jog.upToMS && G.jog.upToMS < G.run.upToMS).toBe(true);
    for (let i = 1; i < 3; i++) expect(steps[i].stride[0]).toBe(steps[i - 1].stride[1]);
    for (const s of steps) expect(s.duty > 0 && s.duty < 1 && s.stride[0] <= s.stride[1]).toBe(true);
    expect(G.hipDropK > 0 && G.hipDropK <= 0.08 && G.walk.leanDeg === 0 && G.jog.leanDeg <= 8 && G.run.leanDeg <= 8).toBe(true);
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
    expect(0 < K.robe.fit && K.robe.fit <= K.robe.hemFit && K.robe.hemFit <= 1).toBe(true);
    expect(0 < K.robe.chestDepth && K.robe.chestDepth <= K.robe.fit && K.robe.elbowOut > 0.55).toBe(true);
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
