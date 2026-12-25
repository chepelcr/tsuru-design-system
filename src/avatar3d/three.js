// @chepelcr/tsuru-design-system/avatar3d/three — the Three.js side: one skinned mesh per person, one geometry per look,
// and the turntable (`mountTurntable`) an editor shows. `three` is an optional peer dependency.
export { buildGeometry, createAvatarLayer } from "./layer.js";
export { mountTurntable } from "./turntable.js";
