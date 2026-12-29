import assert from 'node:assert/strict';
import { vrm, norm, pos, Vector3, footPoints } from './avatar.mjs';
import { pack } from './vrma.mjs';
const { Quaternion, Euler } = await import('three');

export function walk() {
  const cycle = 1.2,
    frames = 144;
  const body = Object.entries(vrm.humanoid.normalizedHumanBones).map(([name, b]) => [name, b.node]);
  const names = new Map(body.map(([name, node]) => [node, name]));
  const tau = 2 * Math.PI;
  const q = (x, y, z) => new Quaternion().setFromEuler(new Euler(x, y, z, 'XYZ'));
  const range = (s, lo, hi) => Math.max(lo, Math.min(hi, s));
  function ramp(x) {
    const t = range(x, 0, 1);
    return t * t * (3 - 2 * t);
  }
  const rest = Object.fromEntries(body.map(([name, node]) => [name, pos(node)]));
  const parents = Object.fromEntries(body.map(([name, node]) => [name, node.position.clone()]));
  const footCloud = [0, 1].map((i) =>
    footPoints
      .filter((p) => p.side === i && p.v.y < 0.065)
      .map((p) => p.v.clone().sub(rest[i ? 'rightFoot' : 'leftFoot'])),
  );
  const samples = [];
  const v = new Vector3();
  function anchor(index, t) {
    const sign = index ? -1 : 1;
    const step = (t + index * 0.5) % 1;
    const takeoff = 0.565;
    const u = range((step - takeoff) / (1 - takeoff), 0, 1);
    const travel = 0.86;
    const z = 0.221 - travel * step + travel * ramp(u);
    const lift = 0.08 * Math.sin(Math.PI * u) ** 2 * (1 + 0.2 * Math.cos(Math.PI * u));
    const pitch =
      -0.138 * (1 - ramp(step / 0.12)) +
      0.36 * ramp((step - 0.41) / 0.2) -
      0.498 * ramp((step - 0.62) / 0.325);
    const rot = q(pitch, sign * 0.067, 0);
    let bottom = 0;
    for (const p of footCloud[index]) bottom = Math.min(bottom, v.copy(p).applyQuaternion(rot).y);
    const side = index ? 'right' : 'left';
    const foot = new Vector3(
      rest.hips.x + sign * (0.084 + 0.009 * Math.sin(Math.PI * u) ** 2),
      lift - bottom + 0.00038,
      rest[side + 'Foot'].z + z,
    );
    return { rot, foot, sign, side };
  }
  function leg(p, global, leg) {
    const { side, foot, sign, rot } = leg;
    const upper = side + 'UpperLeg',
      lower = side + 'LowerLeg',
      ankle = side + 'Foot';
    const origin = parents[upper].clone().applyQuaternion(global.hips).add(p);
    const target = foot.clone().sub(origin);
    const d = target.length(),
      a = parents[lower].length(),
      b = parents[ankle].length();
    assert(d < a + b, side + ' out of reach ' + (d - a - b));
    const axis = target.normalize(),
      along = (d * d + a * a - b * b) / (2 * d);
    const pole = new Vector3(sign * 0.12, 0, 1).projectOnPlane(axis).normalize();
    const knee = axis
      .clone()
      .multiplyScalar(along)
      .addScaledVector(pole, Math.sqrt(Math.max(0, a * a - along * along)));
    const shin = axis.multiplyScalar(d).sub(knee);
    const align = (ref, want) =>
      new Quaternion().setFromUnitVectors(ref.clone().normalize(), want.normalize());
    global[upper] = align(parents[lower], knee);
    global[lower] = align(parents[ankle], shin);
    global[ankle] = rot;
  }
  for (let i = 0; i <= frames; i++) {
    const t = i / frames,
      phase = t * tau;
    const advance = Math.cos(phase - 0.15),
      sway = Math.sin(phase - 0.1);
    const p = rest.hips.clone();
    p.x += 0.018 * sway;
    p.y -= 0.028 + 0.013 * Math.cos(phase * 2 - 0.18);
    const global = { hips: q(0.026, -0.067 * advance, -0.021 * sway) };
    const feet = [anchor(0, t), anchor(1, t)];
    for (const { side, foot } of feet) {
      const offset = parents[side + 'UpperLeg'].clone().applyQuaternion(global.hips);
      const d = foot.clone().sub(offset);
      const reach = parents[side + 'LowerLeg'].length() + parents[side + 'Foot'].length() - 0.003;
      const ceiling = d.y + Math.sqrt(reach ** 2 - (d.x - p.x) ** 2 - (d.z - p.z) ** 2);
      p.y = Math.min(p.y, ceiling);
    }
    for (const foot of feet) leg(p, global, foot);
    const local = {
      hips: global.hips,
      spine: q(0.018, 0.067 * advance, 0.011 * sway),
      chest: q(0.015, 0.079 * advance, 0.015 * sway),
      neck: q(-0.03, -0.034 * advance, 0),
      head: q(-0.03, -0.036 * advance, -0.005 * sway),
    };
    for (const { sign, side } of feet) {
      for (const part of ['UpperLeg', 'LowerLeg', 'Foot']) {
        const boneName = side + part;
        const parent = names.get(norm(boneName).parent);
        local[boneName] = global[parent].clone().invert().multiply(global[boneName]);
      }
      const armSwing = sign * Math.cos(phase - 0.32);
      local[side + 'Shoulder'] = q(0, 0.035 * advance, -0.024 * sign);
      const caped = side === 'right';
      local[side + 'UpperArm'] = q(
        (caped ? 0.196 : 0.3) * armSwing + (caped ? 0.07 : 0.16),
        -sign * 0.045,
        -sign * (1.348 - 0.02 * Math.sin(phase * 2)),
      );
      local[side + 'LowerArm'] = q(0, -sign * (0.395 - 0.055 * armSwing), sign * 0.025);
      local[side + 'Hand'] = q(-0.03, sign * 0.09, -sign * 0.054);
      for (const [j, finger] of ['Index', 'Middle', 'Ring', 'Little'].entries()) {
        const curl = -sign * (0.42 + 0.046 * j - 0.04 * armSwing);
        local[side + finger + 'Proximal'] = q(0, 0, curl);
        local[side + finger + 'Intermediate'] = q(0, 0, curl * 1.28);
        local[side + finger + 'Distal'] = q(0, 0, curl * 0.67);
      }
      local[side + 'ThumbMetacarpal'] = q(0.25, sign * 0.15, -sign * 0.15);
      local[side + 'ThumbProximal'] = q(0, sign * 0.21, -sign * 0.14);
    }

    samples.push({ hips: p, joints: local });
  }
  return pack(vrm, 'Swordsman walk', samples, frames / cycle);
}
