import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { avatar, character, floorHeight, id, model, origin, request, vrm } from './avatar.mjs';

const args = process.argv.slice(3);
const register = args.at(-1) === '--register';
if (register) args.pop();
const [profile, input] = args;
const names = {
  walk: '剑客步 [walk:' + id + ']',
  quick: 'Tripo · 单手快斩',
  diagonal: 'Tripo · 大幅斜斩',
};
assert(
  Object.hasOwn(names, profile) && args.length === (profile === 'walk' ? 1 : 2),
  'Usage: node scripts/motion.mjs <id> walk|quick|diagonal [motion.glb] [--register]',
);
const name = names[profile];
const clip =
  profile === 'walk'
    ? (await import('./walk.mjs')).walk()
    : await (await import('./strike.mjs')).fitStrike(profile, input);

await avatar.loadVRMA(new File([clip], profile + '.vrma'));
const duration = avatar.action.getClip().duration;
const frames = Math.round(duration * 60);
const dt = duration / frames;
avatar.action.reset().play();
const heights = [];
for (let i = 0; i < frames; i++) {
  avatar.mixer.update(dt);
  vrm.update(dt);
  model.updateMatrixWorld(true);
  heights.push(floorHeight());
}
avatar.dispose();
const low = Math.min(...heights),
  high = Math.max(...heights);
console.log(
  name,
  duration.toFixed(2) + ' s',
  'boot height mm',
  (low * 1000).toFixed(2),
  (high * 1000).toFixed(2),
);
assert(low >= -0.0001 && high < 0.003, 'Foot contact failed for this rig');
const dir = join(import.meta.dirname, '..', 'local', id);
await mkdir(dir, { recursive: true });
const path = join(dir, profile + '.vrma');
try {
  await writeFile(path, clip, { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  assert(
    clip.equals(await readFile(path)),
    'Move the previous local VRMA before saving a different take',
  );
}
console.log(path);

if (register) {
  assert.equal(
    await (await request('/api/requests/current')).json(),
    null,
    'The dashboard has a job in progress',
  );
  const current = await (await request('/api/characters/' + id)).json();
  assert.equal(current.files.vrm, character.files.vrm, 'Character changed during conversion');
  const library = await (await request('/api/motions')).json();
  let motion = library.find((item) => item.name === name);
  if (!motion) {
    const result = await request('/api/motions?name=' + encodeURIComponent(name + '.vrma'), {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/octet-stream' },
      body: clip,
    });
    motion = await result.json();
  }
  const saved = Buffer.from(await (await request(motion.url)).arrayBuffer());
  assert(clip.equals(saved), 'A different take already has this name');
  const query = new URLSearchParams({ character: id });
  if (profile !== 'walk') query.set('motion', motion.id);
  console.log(origin + '/app/?' + query);
}
