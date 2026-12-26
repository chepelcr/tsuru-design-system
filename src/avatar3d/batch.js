// batch.js — TODA LA GENTE EN UN PUÑADO DE DIBUJOS.
//
// Con un `SkinnedMesh` por persona, cada una era una llamada de dibujo —y otra por cada sombra— más una textura de huesos por
// cuadro: doscientas personas eran seiscientas órdenes a la tarjeta. Aquí los huesos de todas van en UNA textura (un renglón
// por persona) y sus cuerpos en PÁGINAS: una `BatchedMesh` con la geometría de unas treinta personas, que se dibuja de una vez.
//
// Los huesos se guardan respecto de un origen cercano al ojo (`around`), porque a kilómetros del origen del mundo los números
// de la tarjeta sólo distinguen milímetros.
import { BatchedMesh, BufferAttribute, BufferGeometry, DataTexture, FloatType, Frustum, Matrix4, MeshDepthMaterial, NearestFilter, RGBAFormat, Sphere, Vector3 } from "three";
import { bonesOf } from "./mesh.js";
import { BONES } from "./voxel.js";

const REACH_M = 2, NB = BONES.length, WIDE = NB * 3, PAGE_VERTS = 1 << 17, PAGE_PEOPLE = 256, STEP_M = 64;
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

const HEAD = `attribute vec4 aBone; uniform highp sampler2D uBones;
mat4 boneRow(int who, float bone) {
  int b = int(bone + 0.5) * 3;
  vec4 x = texelFetch(uBones, ivec2(b, who), 0), y = texelFetch(uBones, ivec2(b + 1, who), 0), z = texelFetch(uBones, ivec2(b + 2, who), 0);
  return mat4(x.x, y.x, z.x, 0.0, x.y, y.y, z.y, 0.0, x.z, y.z, z.z, 0.0, x.w, y.w, z.w, 1.0);
}
// la piel que se dobla: cada punto va entre dos huesos (\`body.js\`)
mat4 boneOf(int who) {
  mat4 m = boneRow(who, aBone.x);
  return aBone.z < 0.5 ? m : m * (1.0 - aBone.z / 255.0) + boneRow(who, aBone.y) * (aBone.z / 255.0);
}`;
// el renglón de cada quien viaja en la primera casilla de su matriz; la matriz de verdad son sus huesos
const WHO = `#ifdef USE_BATCHING
  mat4 batchingMatrix = mat4(1.0);
  mat4 personBone = boneOf(int(getBatchingMatrix(getIndirectIndex(gl_DrawID))[0][0] + 0.5));
#endif`;

function boned(material, bones, tag) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}|${tag}`;
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    shader.uniforms.uBones = bones;
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\n${HEAD}`)
      .replace("#include <batching_vertex>", WHO)
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = normalize(mat3(personBone) * normal);")
      .replace("#include <begin_vertex>", "vec3 transformed = (personBone * vec4(position, 1.0)).xyz;");
  };
  return material;
}

/** La geometría de un cuerpo para una página: normales y colores apretados, y su hueso. */
function pack({ positions, normals, colors, skin, skin2, blend, indices }) {
  const n = skin.length, g = new BufferGeometry(), N = new Int8Array(n * 4), C = new Uint16Array(n * 4);
  for (let v = 0; v < n; v++) for (let k = 0; k < 3; k++) { N[v * 4 + k] = Math.round(normals[v * 3 + k] * 127); C[v * 4 + k] = Math.round(toLinear(colors[v * 3 + k]) * 65535); }
  for (let v = 0; v < n; v++) C[v * 4 + 3] = 65535;
  g.setAttribute("position", new BufferAttribute(positions, 3));
  g.setAttribute("normal", new BufferAttribute(N, 4, true));
  g.setAttribute("color", new BufferAttribute(C, 4, true));
  g.setAttribute("aBone", new BufferAttribute(bonesOf({ skin, skin2, blend }), 4));
  g.setIndex(new BufferAttribute(indices, 1));
  return g;
}

export function createPeopleBatch(group, material) {
  const bones = { value: null }, origin = new Vector3(), M4 = new Matrix4(), lit = new Frustum(), seen = new Matrix4(), ball = new Sphere();
  boned(material, bones, "gente");
  const depth = boned(new MeshDepthMaterial(), bones, "gente");
  let rows = 0, data = null, moved = false;
  const free = [], pages = [], homes = new Map();   // cuerpo → { page, id, users }

  function room(n) {
    const old = data; rows = n; data = new Float32Array(WIDE * rows * 4); if (old) data.set(old);
    bones.value?.dispose();
    const tex = bones.value = new DataTexture(data, WIDE, rows, RGBAFormat, FloatType); tex.minFilter = tex.magFilter = NearestFilter; tex.needsUpdate = true;
  }
  function pageWith(verts, index) {
    let P = pages.find((q) => q.mesh.unusedVertexCount >= verts && q.mesh.unusedIndexCount >= index && q.people < PAGE_PEOPLE);
    if (P) return P;
    const mesh = new BatchedMesh(PAGE_PEOPLE, Math.max(PAGE_VERTS, verts), Math.max(PAGE_VERTS * 1.6 | 0, index), material);
    // quién se ve ya se sabe al posarla, y a la tarjeta le da igual el orden: ni se recorta ni se ordena por dibujo
    mesh.perObjectFrustumCulled = false; mesh.sortObjects = false; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true;
    // LA SOMBRA, SÓLO DE QUIEN ESTÁ EN SU LUZ: una lámpara alumbra a tres personas, y volvía a dibujar a las doscientas de la página
    const draw = mesh.onBeforeRender;
    mesh.onBeforeShadow = function (renderer, object, camera, light, geometry, material) {
      lit.setFromProjectionMatrix(seen.multiplyMatrices(light.projectionMatrix, light.matrixWorldInverse));
      const off = []; for (const it of P.who) if (it.on && !lit.intersectsSphere(ball.set(it.at, REACH_M))) { off.push(it); mesh.setVisibleAt(it.id, false); }
      draw.call(mesh, renderer, null, light, geometry, material);
      for (const it of off) mesh.setVisibleAt(it.id, true);
    };
    mesh.customDepthMaterial = depth; mesh.name = "gente"; mesh.position.copy(origin); group.add(mesh);
    pages.push(P = { mesh, people: 0, bodies: 0, who: new Set() });
    return P;
  }
  /** La página donde vive un cuerpo (se sube la primera vez que alguien lo usa). */
  function home(body) {
    let H = homes.get(body);
    if (!H) {
      const P = pageWith(body.skin.length, body.indices.length), g = pack(body);
      homes.set(body, H = { page: P, id: P.mesh.addGeometry(g), users: 0 }); P.bodies++; g.dispose();
    }
    return H;
  }
  function leave(it) {
    if (!it.home) return;
    it.home.page.mesh.deleteInstance(it.id); it.home.page.people--; it.home.page.who.delete(it); it.home.users--; it.home = null;
  }
  return {
    /** Un lugar para una persona: `body` es su cuerpo, o uno de sus niveles de lejos. */
    join() { if (!free.length) { const from = rows; room(Math.max(64, rows * 2)); for (let r = rows - 1; r >= from; r--) free.push(r); } return { row: free.pop(), home: null, id: -1, on: true, at: new Vector3() }; },
    wear(it, body) {
      const H = home(body); if (it.home === H) return;
      leave(it);
      if (H.page.people >= PAGE_PEOPLE) return;
      it.home = H; H.users++; H.page.people++; H.page.who.add(it); it.id = H.page.mesh.addInstance(H.id); it.on = true;
      M4.identity(); M4.elements[0] = it.row; H.page.mesh.setMatrixAt(it.id, M4);
    },
    show(it, on) { if (it.home && it.on !== on) { it.on = on; it.home.page.mesh.setVisibleAt(it.id, on); } },
    /** Los huesos de alguien, ya puestos en el mundo, contra su postura de reposo (`rest`: dónde nace cada uno en el cuerpo). */
    pose(it, list, joints, fit = null) {
      it.at.setFromMatrixPosition(list[0].matrixWorld);
      for (let b = 0; b < NB; b++) {
        const e = list[b].matrixWorld.elements, J = joints[b], o = (it.row * WIDE + b * 3) * 4, F = fit?.[b], k = F ? F[0] : 1, far = F ? F[1] : 0, lean = F?.[2] || 0;
        for (let i = 0; i < 3; i++) {
          const x = e[i], y = e[4 + i] * k - x * lean, z = e[8 + i];
          data[o + i * 4] = x; data[o + i * 4 + 1] = y; data[o + i * 4 + 2] = z;
          data[o + i * 4 + 3] = e[12 + i] + e[4 + i] * far - (x * J[0] + y * J[1] + z * J[2]) - origin.getComponent(i);
        }
      }
    },
    /** La misma postura, corrida: a lo lejos nadie nota que el paso va de a dos o tres cuadros. */
    slide(it, dx, dy, dz) { it.at.x += dx; it.at.y += dy; it.at.z += dz; const d = [dx, dy, dz]; for (let b = 0; b < WIDE; b++) data[(it.row * WIDE + b) * 4 + 3] += d[b % 3]; },
    /** …y lo mismo a quien va en un asiento que se voltea: la postura entera, movida por `M` (de cómo iba la raíz a cómo va). */
    carry(it, M) {
      const m = M.elements, w = [0, 0, 0, 0], O = [origin.x, origin.y, origin.z]; it.at.applyMatrix4(M);
      for (let b = 0; b < NB; b++) {
        const o = (it.row * WIDE + b * 3) * 4;
        for (let c = 0; c < 4; c++) {
          const x = data[o + c] + (c === 3 ? O[0] : 0), y = data[o + 4 + c] + (c === 3 ? O[1] : 0), z = data[o + 8 + c] + (c === 3 ? O[2] : 0);
          for (let i = 0; i < 3; i++) w[i] = m[i] * x + m[4 + i] * y + m[8 + i] * z + (c === 3 ? m[12 + i] - O[i] : 0);
          data[o + c] = w[0]; data[o + 4 + c] = w[1]; data[o + 8 + c] = w[2];
        }
      }
    },
    leave(it) { leave(it); free.push(it.row); },
    /** El ojo de este cuadro; `true` si el origen cambió y hay que posar a todos de nuevo. */
    around(x, y, z) {
      const X = Math.round(x / STEP_M) * STEP_M, Y = Math.round(y / STEP_M) * STEP_M, Z = Math.round(z / STEP_M) * STEP_M; moved = Math.abs(x - origin.x) > STEP_M || Math.abs(y - origin.y) > STEP_M || Math.abs(z - origin.z) > STEP_M;
      if (moved) { origin.set(X, Y, Z); for (const P of pages) P.mesh.position.copy(origin); }
      return moved;
    },
    end() { if (bones.value) bones.value.needsUpdate = true; for (const P of pages) P.mesh.visible = P.people > 0; },
    /** Un cuerpo que ya nadie usa. Su sitio en la página se recupera cuando la página entera queda vacía. */
    forget(body) {
      const H = homes.get(body); if (!H || H.users > 0) return;
      homes.delete(body); const P = H.page; P.mesh.deleteGeometry(H.id);
      if (--P.bodies > 0) return;
      group.remove(P.mesh); P.mesh.dispose(); pages.splice(pages.indexOf(P), 1);
    },
    pages,
  };
}
