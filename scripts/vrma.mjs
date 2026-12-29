export function pack(vrm, clipName, samples, rate) {
  const body = Object.entries(vrm.humanoid.normalizedHumanBones).map(([name, b]) => [name, b.node]);
  const names = new Map(body.map(([name, node], i) => [node, i]));
  const nodes = body.map(([name, node]) => ({
    name,
    translation: node.position.toArray(),
    children: node.children.filter((c) => names.has(c)).map((c) => names.get(c)),
  }));
  for (const n of nodes) if (!n.children.length) delete n.children;
  const humanBones = Object.fromEntries(
    body.map(([name, node]) => [name, { node: names.get(node) }]),
  );
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [humanBones.hips.node] }],
    nodes,
    extensionsUsed: ['VRMC_vrm_animation'],
    extensions: { VRMC_vrm_animation: { specVersion: '1.0', humanoid: { humanBones } } },
    bufferViews: [],
    accessors: [],
    animations: [{ name: clipName, samplers: [], channels: [] }],
  };
  const parts = [];
  let length = 0;
  function data(values, n) {
    const bytes = Buffer.from(new Float32Array(values).buffer);
    const bufferView =
      json.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length }) - 1;
    parts.push(bytes);
    length += bytes.length;
    const acc = {
      bufferView,
      componentType: 5126,
      count: values.length / n,
      type: { 1: 'SCALAR', 3: 'VEC3', 4: 'VEC4' }[n],
    };
    if (n === 1) {
      acc.min = [values[0]];
      acc.max = [values.at(-1)];
    }
    return json.accessors.push(acc) - 1;
  }
  const frames = samples.length - 1,
    cycle = frames / rate;
  const time = data(
    Array.from({ length: frames + 1 }, (_, i) => (cycle * i) / frames),
    1,
  );
  function track(name, path, values) {
    const anim = json.animations[0];
    const sampler =
      anim.samplers.push({
        input: time,
        output: data(values, path === 'rotation' ? 4 : 3),
        interpolation: 'LINEAR',
      }) - 1;
    anim.channels.push({ sampler, target: { node: humanBones[name].node, path } });
  }
  track(
    'hips',
    'translation',
    samples.flatMap((s) => s.hips.toArray()),
  );
  for (const name of Object.keys(samples[0].joints)) {
    const rotations = [];
    let last;
    for (const { joints } of samples) {
      const next = joints[name].clone().normalize();
      if (last && last.dot(next) < 0) next.set(-next.x, -next.y, -next.z, -next.w);
      rotations.push(...next.toArray());
      last = next;
    }
    track(name, 'rotation', rotations);
  }
  json.buffers = [{ byteLength: length }];
  let s = JSON.stringify(json);
  s = s.padEnd(Math.ceil(Buffer.byteLength(s) / 4) * 4, ' ');
  const glb = Buffer.alloc(28 + Buffer.byteLength(s) + length);
  const j = Buffer.byteLength(s);
  [0x46546c67, 2, glb.length, j, 0x4e4f534a].forEach((v, i) => glb.writeUInt32LE(v, 4 * i));
  glb.write(s, 20);
  glb.writeUInt32LE(length, 20 + j);
  glb.writeUInt32LE(0x004e4942, 24 + j);
  Buffer.concat(parts).copy(glb, 28 + j);
  return glb;
}
