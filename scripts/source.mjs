import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const { Object3D } = await import('three');

// Animation Lab skeleton-only GLB. Use embedded tracks, with no external URIs.
export async function loadMotion(path) {
  const b = await readFile(path);
  assert(
    b.toString('ascii', 0, 4) === 'glTF' && b.readUInt32LE(8) === b.length,
    'Expected a binary glTF file',
  );
  const data = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8'));
  const buffer = b.readUInt32LE(12) + 28;
  assert(
    data.asset.generator === 'Animation Lab Motion' && data.animations?.length === 1,
    'Expected Tripo Animation Lab Motion',
  );
  const tracks = data.animations[0],
    objects = Object.create(null);
  const links = data.nodes.map((n) => {
    const bone = new Object3D();
    bone.name = n.name;
    bone.position.fromArray(n.translation);
    bone.quaternion.fromArray(n.rotation);
    objects[n.name] = bone;
    return bone;
  });
  for (const [i, n] of data.nodes.entries())
    for (const c of n.children || []) links[i].add(links[c]);
  const acc = (index) => {
    const a = data.accessors[index];
    const view = data.bufferViews[a.bufferView];
    assert(a.componentType === 5126 && !view.byteStride);
    const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type];
    return new Float32Array(
      b.buffer,
      b.byteOffset + buffer + (view.byteOffset || 0) + (a.byteOffset || 0),
      a.count * size,
    );
  };
  const times = acc(tracks.samplers[0].input);
  const channels = tracks.channels.map(({ sampler, target }) => {
    const { input, output } = tracks.samplers[sampler];
    assert.deepEqual(acc(input), times);
    const isQ = target.path === 'rotation';
    return { obj: links[target.node], isQ, values: acc(output) };
  });
  assert(
    times.every((t, i) => Math.abs(t - i / 30) < 0.0001),
    'Expected 30 fps',
  );
  const root = objects.Hips;
  root.updateMatrixWorld(true);
  function sample(frame) {
    for (const { obj, isQ, values } of channels) {
      if (isQ) obj.quaternion.fromArray(values, 4 * frame).normalize();
      else obj.position.fromArray(values, 3 * frame);
    }
    root.updateMatrixWorld(true);
  }
  return { times, objects, sample };
}
