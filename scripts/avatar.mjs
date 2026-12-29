import assert from 'node:assert/strict';
import { loadThree } from '../Charakuru/scripts/tripo-receive.mjs';

await loadThree();
const { Scene, Vector3 } = await import('three');
const { PreviewAvatar } = await import('../Charakuru/public/preview-avatar.mjs');
const { geometryOnly, inspectSpringStructure } = await import(
  '../Charakuru/public/spring-physics.mjs'
);

export const origin = 'http://127.0.0.1:' + Number(process.env.PORT || 8766);
export async function request(path, init) {
  assert(path.startsWith('/api/'));
  const response = await fetch(origin + path, { ...init, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error(path + ' returned ' + response.status);
  return response;
}

export const id = process.argv[2];
assert(/^c_[a-z0-9]{8}$/.test(id), 'Use the character ID from the local dashboard URL');
export const character = await (await request('/api/characters/' + id)).json();
assert(
  character.id === id && character.files.vrm && character.integrated,
  'An integrated review VRM is required',
);
const bytes = Buffer.from(await (await request(character.files.vrm)).arrayBuffer());
const { json } = inspectSpringStructure(bytes);
export const avatar = new PreviewAvatar({ scene: new Scene() });
avatar.setActive(true);
await avatar.loadVRM(new File([geometryOnly(bytes, json)], 'review.vrm'));
avatar.setPhysics(true);

export const { vrm, model } = avatar;
export const norm = (name) => vrm.humanoid.getNormalizedBoneNode(name);
export const pos = (node) => node.getWorldPosition(new Vector3());
export { Vector3 };
model.updateMatrixWorld(true);

// Use the actual boots in the neutral pose. The motion profiles are fitted to the 180 cm rig.
export const footPoints = [];
const vertex = new Vector3();
for (const mesh of model.getObjectsByProperty('isSkinnedMesh', true)) {
  if (!mesh.name.startsWith('body_')) continue;
  for (let index = 0; index < mesh.geometry.attributes.position.count; index++) {
    mesh.getVertexPosition(index, vertex).applyMatrix4(mesh.matrixWorld);
    if (vertex.y < 0.16) {
      footPoints.push({ mesh, index, side: vertex.x > 0 ? 0 : 1, v: vertex.clone() });
    }
  }
}
for (const side of [0, 1]) {
  assert(
    footPoints.some((p) => p.side === side && p.v.y < 0.065),
    'Check the foot meshes and ground level',
  );
}

export function floorHeight() {
  let lowest = Infinity;
  for (const { mesh, index } of footPoints) {
    mesh.getVertexPosition(index, vertex).applyMatrix4(mesh.matrixWorld);
    lowest = Math.min(lowest, vertex.y);
  }
  return lowest;
}
