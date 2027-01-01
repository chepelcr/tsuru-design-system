// @chepelcr/tsuru-design-system/avatar3d — THE SAME PERSON, IN VOXELS. Pure: no DOM, no Three.js, so Node, a carving
// worker and any renderer can use it. The Three.js layer is apart, in `avatar3d/three`.
//
// The person is carved out of the three drawn views of `composeAvatar` (never modelled twice), rigged with 16 bones and
// posed by a gait whose phase advances with the distance walked. Apps register their own clothes with `defineArt`.
export { default as TUNING } from "./tuning.json";
export * from "./art.js";
export * from "./mesh.js";
export * from "./voxel.js";
export * from "./skeleton.js";
export { headProfile } from "./heads.js";
export * from "./wheelchair.js";
export * from "./gifts.js";
export * from "./costumes.js";
export { lanternMeshes, LANTERN_HEIGHT_CELLS } from "./lantern3d.js";
export * from "./gait.js";
export { cumbiaShift } from "./cumbia.js";
export { danceShift, isPhrase } from "./ticos.js";
export { kitColor, kitOf, wearKit } from "./kits.js";
export { accessoryGroup, dressInGear, toggleAccessory, toggleWear, wearPieces } from "./wear.js";
export { performerLook } from "./performers.js";
export * from "./models.js";
export { farBodies, fewerFaces } from "./lod.js";
export { serveCarver } from "./carver.js";
// the drawing the carver starts from, so a page that only needs the person does not load the components
export * from "../avatar/schema";
export { ALL_LAYERS, FRAMES, HEAD_ROWS, INK, PAD, SPRITE_SIZE, composeAvatar, cropSprite } from "../avatar/compose";
export { Raster, mixHex, outlined, tone } from "../pixel/raster";
