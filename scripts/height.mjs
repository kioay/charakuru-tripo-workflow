import assert from 'node:assert/strict';
import { resolveCharacter } from '../Charakuru/scripts/store/characters.mjs';
import { readProject } from '../Charakuru/scripts/store/project-folder.mjs';
import { measureModel } from '../Charakuru/scripts/early-place.mjs';
import { toPlacements } from '../Charakuru/public/app/steps/early-data.mjs';

const [id, mode] = process.argv.slice(2);
assert(
  /^c_[a-z0-9]{8}$/.test(id) && (!mode || mode === '--apply'),
  'Usage: node scripts/height.mjs <character-id> [--apply]',
);
const folder = resolveCharacter(id);
const origin = 'http://127.0.0.1:' + Number(process.env.PORT || 8766);
const url = origin + '/api/characters/' + id;
async function request(path, options) {
  const res = await fetch(path, { signal: AbortSignal.timeout(45000), ...options });
  if (!res.ok) throw Error(res.status + ' ' + (await res.text()).slice(0, 300));
  return res;
}
const get = async (path) => (await request(path)).json();
const current = await get(url);
assert.equal(current.id, id);
assert.equal(current.step, 'proportion');
const early = await get(url + '/early');
const { project } = await readProject(folder);
assert.equal(early.production.phase, 'assembled');
assert.deepEqual(early.placements, project.placements);
assert.equal(early.assembled.length, 3);
const model = await measureModel(folder, project);
function measure({ body, head, hair }) {
  assert.deepEqual(head, hair);
  for (const part of [body, head]) assert.deepEqual(part.rotation, [0, 0, 0]);
  const floor = body.position[2] + body.scale * model.body.feet;
  const top = head.position[2] + head.scale * model.head.top;
  assert(top > body.position[2] + body.scale * model.body.top);
  assert(floor < head.position[2] + head.scale * model.head.bottom);
  return { floor, top, height: top - floor };
}
function check(placements) {
  const result = measure(placements);
  assert(Math.abs(result.floor) < 0.000002);
  assert(Math.abs(result.height - 1.8) < 0.000002);
  return result;
}
const before = measure(early.placements);
const scale = 1.8 / before.height;
const proportion = structuredClone(early.proportion);
const offset = proportion.bodyOff;
proportion.bodyScale *= scale;
offset.x *= scale;
offset.y = (offset.y - before.floor) * scale;
offset.z *= scale;
const placed = JSON.parse(JSON.stringify(toPlacements(proportion, early.placements)));
console.log('measured', before, 'factor', scale, 'target', check(placed));
if (mode === '--apply' && Math.abs(before.height - 1.8) > 0.000002) {
  assert.equal(await get(origin + '/api/requests/current'), null);
  const latest = await get(url + '/early');
  assert.deepEqual(latest.placements, early.placements);
  assert.deepEqual(latest.assembled, early.assembled);
  await request(url + '/early', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ proportion }),
  });
  const updated = await get(url + '/early');
  assert.deepEqual(updated.placements, placed);
  const saved = await readProject(folder);
  assert.deepEqual(saved.project.placements, placed);
  assert.deepEqual(saved.project.assets, project.assets);
  console.log(
    'saved',
    check(updated.placements),
    'ruler cm',
    ((measure(placed).top - updated.proportion.bodyOff.y) * 100).toFixed(1),
  );
}
