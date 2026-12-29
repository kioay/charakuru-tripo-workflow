import assert from 'node:assert/strict';
import { pos, norm, footPoints, Vector3, vrm } from './avatar.mjs';
import { pack } from './vrma.mjs';
import { loadMotion } from './source.mjs';

const { Quaternion, Euler } = await import('three');
const sides = ['left', 'right'];
const capital = (s) => (s === 'left' ? 'Left' : 'Right');
const clamp = (x) => Math.min(1, Math.max(x, 0));
const ease = (t) => clamp(t) ** 2 * (3 - 2 * clamp(t));
const quat = (x, y, z) => new Quaternion().setFromEuler(new Euler(x, y, z));
const world = (n) => n.getWorldQuaternion(new Quaternion());
const rest = pos(norm('hips'));
const soles = sides.map((s, i) =>
  footPoints
    .filter((p) => p.side === i && p.v.y < 0.095)
    .map((p) => p.v.clone().sub(pos(norm(s + 'Foot')))),
);
const chain = {
  spine: 'Spine1',
  chest: 'Spine2',
  upperChest: 'Chest',
  neck: 'Neck1',
  head: 'Neck2',
};
const arm = { Shoulder: 'Shoulder', UpperArm: 'Arm', LowerArm: 'ForeArm', Hand: 'Hand' };
const mix = (a, b, t) => a.clone().slerp(b, t);
const lerp = (a, b, t) => a.clone().lerp(b, t);
const align = (a, b, rotation) =>
  new Quaternion()
    .setFromUnitVectors(a.clone().applyQuaternion(rotation).normalize(), b.clone().normalize())
    .multiply(rotation);
function pose(source, index, center) {
  source.sample(index);
  const bones = source.objects;
  const joints = { hips: world(bones.Hips) };
  for (const [to, from] of Object.entries(chain)) joints[to] = bones[from].quaternion.clone();
  joints.head.multiply(bones.Head.quaternion);
  const scaled = (n) => pos(n).sub(center).multiplyScalar(0.71).add(rest);
  const hips = scaled(bones.Hips);
  hips.y = rest.y + (pos(bones.Hips).y - 1.004) * 0.667 + 0.031;
  const legs = sides.map((s, i) => {
    const side = capital(s),
      sign = i ? -1 : 1;
    for (const [to, from] of Object.entries(arm))
      joints[s + to] = bones[side + from].quaternion.clone();
    const curl = Math.abs(bones[side + 'HandMiddleEnd'].quaternion.z);
    for (const [k, f] of ['Index', 'Middle', 'Ring', 'Little'].entries()) {
      const angle = -sign * (Math.min(0.91, 0.3 + curl * 1.34) + 0.028 * k);
      joints[s + f + 'Proximal'] = quat(0, 0, angle);
      joints[s + f + 'Intermediate'] = quat(0, 0, angle * 1.24);
      joints[s + f + 'Distal'] = quat(0, 0, angle * 0.68);
    }
    joints[s + 'ThumbMetacarpal'] = quat(0.25, sign * 0.24, -sign * 0.22);
    joints[s + 'ThumbProximal'] = quat(0.15, sign * 0.24, -sign * 0.23);
    const ankle = bones[side + 'Foot'],
      toe = bones[side + 'ToeBase'];
    const floor = Math.min(pos(ankle).y - 0.072, pos(toe).y - 0.02);
    const point = scaled(ankle);
    point.y = 0;
    return {
      point,
      lift: Math.max(0, floor - 0.003) * 0.87,
      rotation: world(ankle),
      thigh: world(bones[side + 'Leg']),
      calf: world(bones[side + 'Shin']),
    };
  });
  const ground = Math.min(...legs.map((f) => f.lift));
  for (const f of legs) f.lift -= ground;
  return { hips, joints, legs };
}
function blend(a, b, t) {
  const joints = {};
  for (const key of Object.keys(a.joints)) joints[key] = mix(a.joints[key], b.joints[key], t);
  const legs = a.legs.map((f, i) => {
    const g = b.legs[i];
    return {
      point: lerp(f.point, g.point, t),
      lift: f.lift + (g.lift - f.lift) * t,
      rotation: mix(f.rotation, g.rotation, t),
      thigh: mix(f.thigh, g.thigh, t),
      calf: mix(f.calf, g.calf, t),
    };
  });
  return { joints, legs, hips: lerp(a.hips, b.hips, t) };
}
// Ease the upper body back to guard while each foot takes its own return step.
function recover(last, first, t, quick) {
  const steps = quick ? 2 : 4,
    phase = t * steps;
  const out = blend(last, first, ease(t));
  const center = out.legs.map((f) => f.point.clone());
  for (const [i, leg] of out.legs.entries()) {
    const start = last.legs[i],
      end = first.legs[i];
    const order = quick ? 1 - i : i;
    const step = clamp(phase - order);
    let progress = ease(step);
    if (steps === 4) progress = 0.5 * (progress + ease(phase - 2 - order));
    leg.point = lerp(start.point, end.point, progress);
    leg.rotation = mix(start.rotation, end.rotation, progress);
    leg.lift = (1 - progress) * start.lift + progress * end.lift;
    if (Math.floor(phase) % 2 === order) leg.lift += 0.079 * Math.sin(Math.PI * (phase % 1)) ** 2;
    out.hips.addScaledVector(leg.point.clone().sub(center[i]), 0.5);
  }
  out.hips.y += (0.84 - out.hips.y) * Math.sin(t * Math.PI) ** 2;
  return out;
}
// Fit the boot sole to the floor and solve both legs using the source knee axes.
function fit({ hips, joints, legs }) {
  const v = new Vector3();
  const ground = Math.min(...legs.map((l) => l.lift));
  for (const [i, l] of legs.entries()) {
    const s = sides[i];
    let low = 0;
    for (const p of soles[i]) low = Math.min(low, v.copy(p).applyQuaternion(l.rotation).y);
    l.point.y = l.lift - ground - low + 0.00082;
    l.offset = norm(s + 'UpperLeg')
      .position.clone()
      .applyQuaternion(joints.hips);
    l.femur = norm(s + 'LowerLeg').position;
    l.shin = norm(s + 'Foot').position;
    const reach = l.femur.length() + l.shin.length() - 0.012;
    const delta = l.point.clone().sub(hips).sub(l.offset);
    const ceiling = l.point.y - l.offset.y + Math.sqrt(reach ** 2 - delta.x ** 2 - delta.z ** 2);
    const overlap = Math.max(0, 0.083 - Math.abs(ceiling - hips.y));
    hips.y = Math.min(hips.y, ceiling) - (overlap * overlap) / (4 * 0.083);
  }
  assert(hips.y > 0.43, String(hips.y));
  for (const [i, l] of legs.entries()) {
    const s = sides[i];
    const target = l.point.clone().sub(hips).sub(l.offset);
    const distance = target.length(),
      axis = target.clone().normalize();
    const a = l.femur.length(),
      b = l.shin.length();
    const along = (distance ** 2 + a * a - b * b) / (2 * distance);
    const pole = axis
      .clone()
      .cross(new Vector3(1, 0, 0).applyQuaternion(l.thigh))
      .normalize();
    const knee = axis.multiplyScalar(along).addScaledVector(pole, Math.sqrt(a * a - along * along));
    const thigh = align(l.femur, knee, l.thigh);
    const calf = align(l.shin, target.sub(knee), l.calf);
    joints[s + 'UpperLeg'] = joints.hips.clone().invert().multiply(thigh);
    joints[s + 'LowerLeg'] = thigh.clone().invert().multiply(calf);
    joints[s + 'Foot'] = calf.clone().invert().multiply(l.rotation);
  }
  return { joints, hips };
}
export async function fitStrike(name, path) {
  const input = await loadMotion(path);
  assert.equal(
    input.times.length,
    name === 'quick' ? 30 : 90,
    'Wrong sword profile for this input duration',
  );
  const n = input.times.length - 1,
    quick = name === 'quick';
  input.sample(0);
  const center = pos(input.objects.Hips);
  input.sample(n);
  center.lerp(pos(input.objects.Hips), 0.5).setY(0);
  const source = Array.from(input.times, (_, i) => pose(input, i, center));
  const samples = [],
    rate = 90;
  const hold = quick ? 5 : 1,
    returnSteps = quick ? 28 : 44;
  for (let i = 0; i <= (n + hold + returnSteps + 4) * 3; i++) {
    const t = i / 3,
      f = Math.min(n, Math.floor(t));
    const frame =
      t <= n
        ? blend(source[f], source[Math.min(f + 1, n)], t - f)
        : recover(source[n], source[0], clamp((t - n - hold) / returnSteps), quick);
    samples.push(fit(frame));
  }
  return pack(
    vrm,
    quick ? 'Tripo - Fast Single Hand Sword Slash' : 'Tripo - Large Diagonal Sword Slash',
    samples,
    rate,
  );
}
