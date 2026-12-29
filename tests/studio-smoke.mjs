import { unzip, zipStore } from '../Charakuru/public/archive.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';
import { IMAGE_KEYS } from '../Charakuru/public/app/steps/early-data.mjs';

const kit = resolve(import.meta.dirname, '../Charakuru');
const scratch = await mkdtemp(join(import.meta.dirname, 'test-'));
const fixture = join(kit, 'assets/expression-authoring/pose-guide.png');
const reserve = createServer().listen(0, '127.0.0.1');
await once(reserve, 'listening');
const port = reserve.address().port;
reserve.close();
await once(reserve, 'close');
const base = 'http://127.0.0.1:' + port;
const options = {
  cwd: kit,
  env: { ...process.env, PORT: String(port), CHARAKURU_DATA_DIR: scratch },
  windowsHide: true,
};
const service = spawn(process.execPath, ['server.mjs'], {
  ...options,
  stdio: ['ignore', 'pipe', 'inherit'],
});
const run = (script, ...args) =>
  JSON.parse(
    execFileSync(process.execPath, ['scripts/' + script + '.mjs', ...args], {
      ...options,
      encoding: 'utf8',
      timeout: 15000,
    }),
  );
async function api(route, method = 'GET', data) {
  const bytes = Buffer.isBuffer(data);
  const response = await fetch(base + '/api/' + route, {
    method,
    headers: { 'Content-Type': bytes ? 'application/octet-stream' : 'application/json' },
    body: bytes ? data : JSON.stringify(data),
    signal: AbortSignal.timeout(5000),
  });
  const result = await response.json();
  assert(response.ok, route + ' ' + JSON.stringify(result?.error));
  return result;
}
async function download(route) {
  const response = await fetch(base + route, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  return Buffer.from(await response.arrayBuffer());
}
try {
  await once(service.stdout, 'data', { signal: AbortSignal.timeout(7000) });
  const settings = await api('settings');
  assert.equal(settings.dataDir, join(scratch, 'characters'));
  await api('settings', 'PATCH', { agent: 'codex', language: 'zh-CN', onboardedVersion: '2.0.0' });
  const char = await api('characters', 'POST', { name: '本地测试' });
  const endpoint = 'characters/' + char.id;
  const png = await readFile(fixture);
  await api(endpoint + '/early/source', 'PUT', png);
  const features = '仅用于测试读写';
  await api(endpoint + '/early', 'PATCH', { features });
  const early = await api(endpoint + '/early');
  assert.equal(early.features, features);
  assert.deepEqual(await download(early.source.url), png);
  console.log('PNG and Chinese autosave OK', early.source.width, early.source.height);
  const draft = await api('requests', 'POST', {
    characterId: char.id,
    kind: 'images',
    preview: true,
  });
  const { request } = await api('requests', 'POST', {
    characterId: char.id,
    kind: 'images',
    id: draft.request.id,
    text: draft.text,
  });
  assert.equal(request.id, draft.request.id);
  const session = run('agent-session', 'begin', base, request.id);
  assert.equal(session.input.features, features);
  assert.equal(session.language, 'zh-CN');
  const progress = run(
    'agent-session',
    'progress',
    base,
    request.id,
    '--step',
    '1/' + session.steps.length,
    '--line',
    '本地读取测试',
  );
  assert.equal(progress.stage, 'run');
  console.log('Agent request / begin / progress OK');
  const testImage = { file: fixture, prompt: 'Local I/O fixture' };
  const config = join(scratch, 'fixtures.json');
  await writeFile(
    config,
    JSON.stringify({
      images: IMAGE_KEYS.map((key) => ({ key, ...testImage })),
      threeViews: ['front', 'side', 'back'].map((view) => ({ view, ...testImage })),
    }),
  );
  const result = run('register-images', session.character.folder, config);
  assert.equal(result.images.length, 8);
  const completed = run('agent-session', 'complete', base, request.id);
  assert.equal(completed.step, 'images');
  assert.equal(run('agent-session', 'status', base), null);
  const images = await api(endpoint + '/early');
  assert.equal(Object.values(images.images).filter(Boolean).length, 8);
  assert.equal(Object.keys(images.threeViews).length, 3);
  const url = '/api/' + endpoint + '/early/studio';
  const views = await unzip(await download(url));
  for (const part of ['head', 'body']) {
    for (const name of ['01-front', '02-left', '03-right', '04-back']) {
      const path = part + '/' + name + '.png';
      assert(
        Buffer.from(views[path]).equals(
          await download(images.images[part + '-' + name.slice(3)].url),
        ),
        path,
      );
    }
  }
  console.log('Eight Studio views match');
  const head = await readFile(join(import.meta.dirname, 'head.fbx'));
  const body = await readFile(join(import.meta.dirname, 'body.fbx'));
  const again = await readFile(join(import.meta.dirname, 'again.fbx'));
  const zipped = zipStore({ 'model/body.fbx': body });
  async function submit(stamp, parts, code = 200) {
    const data = new FormData();
    data.set('updatedAt', stamp);
    for (const [role, mesh] of Object.entries(parts)) {
      if (mesh === zipped) data.set(role, mesh, 'mesh.zip');
      else data.set(role, new Blob([mesh]), role + '.fbx');
    }
    const res = await fetch(base + url, { method: 'POST', body: data });
    const json = await res.json();
    assert.equal(res.status, code, JSON.stringify(json));
    return json;
  }
  const preview = await api('requests', 'POST', {
    characterId: char.id,
    kind: 'models',
    preview: true,
    input: { provider: 'studio' },
  });
  assert.equal(preview.request.input.provider, 'studio');
  assert.match(preview.text, /免费重试/);
  const ask = await api('requests', 'POST', {
    characterId: char.id,
    kind: 'models',
    input: preview.request.input,
  });
  const job = run('agent-session', 'begin', base, ask.request.id);
  assert.equal(job.input.provider, 'studio');
  assert(job.read.some((path) => path.includes('tripo-agent-workflow')));
  await submit(images.updatedAt, { head, body }, 409);
  await api('requests/' + job.request + '/cancel', 'POST', {});
  await submit(images.updatedAt, { head }, 409);
  await submit(images.updatedAt, { head, body: png }, 400);
  await submit(images.updatedAt, { head, body: head }, 400);
  const clean = await api(endpoint + '/early');
  const retry = (input, preview = false) =>
    api('requests', 'POST', { characterId: char.id, kind: 'regenerate', input, preview });
  const free = { part: 'body', provider: 'studio', freeOnly: true };
  await assert.rejects(retry(free, true), /not_ready/);
  assert.equal(clean.updatedAt, images.updatedAt);
  assert(!clean.candidates?.head && !clean.candidates?.body);
  console.log('Studio request, lock, cancellation, invalid pair, duplicate, atomic save OK');
  await submit(clean.updatedAt, { head, body: zipped });
  const chosen = await api(endpoint + '/early');
  assert.equal((await api(endpoint)).step, 'candidates');
  for (const [role, file] of Object.entries({ head, body })) {
    assert(file.equals(await download(chosen.candidates[role].url)));
    assert.deepEqual(chosen.candidates[role].orientation, [0, 0, 0]);
  }
  await submit(clean.updatedAt, { head: again }, 409);
  const previewRetry = await api('requests', 'POST', {
    characterId: char.id,
    kind: 'regenerate',
    preview: true,
    input: { part: 'body', provider: 'studio' },
  });
  assert.deepEqual(previewRetry.request.input, { part: 'body', provider: 'studio' });
  assert(previewRetry.text.includes('免费重试'));
  await submit(chosen.updatedAt, { head: again });
  const result2 = await api(endpoint + '/early');
  assert.equal(chosen.candidates.body.id, result2.candidates.body.id);
  assert(again.equals(await download(result2.candidates.head.url)));
  console.log('Pair FBX + ZIP, stale retry rejection, single head retry and mesh review OK');
  const materials = await api('requests', 'POST', {
    characterId: char.id,
    kind: 'materials',
    preview: true,
  });
  assert.equal(materials.request.input.head, result2.candidates.head.id);
  assert.equal(materials.request.input.body, result2.candidates.body.id);
  const saved = await download('/api/' + endpoint + '/export.charakit');
  const restored = await api('characters/import', 'POST', saved);
  assert.equal(restored.step, 'candidates');
  console.log('Materials selection, close & restore OK');
  const responses = await Promise.all(
    [head, head].map(async (file) => {
      const form = new FormData();
      form.set('head', new Blob([file]), 'head.fbx');
      form.set('updatedAt', result2.updatedAt);
      return (await fetch(base + url, { method: 'POST', body: form })).status;
    }),
  );
  assert.deepEqual(responses.sort(), [200, 409]);
  console.log('Concurrent import protected');
  const current = await api(endpoint + '/early');
  const page = 'https://studio.tripo3d.ai/zh/3d-model/test-body';
  const form = new FormData();
  form.set('updatedAt', current.updatedAt);
  form.set('body', new Blob([body]), 'body.fbx');
  form.set('bodyUrl', 'https://invalid.example/3d-model/oops');
  const upload = () => fetch(base + url, { method: 'POST', body: form });
  assert.equal((await upload()).status, 400);
  form.set('bodyUrl', page + '?token=redacted#ignored');
  assert.equal((await upload()).status, 200);
  const meshes = (await api(endpoint + '/early')).candidates;
  assert.deepEqual(meshes.body.studio.url, page);
  assert.equal(meshes.body.studio.remaining, undefined);
  await assert.rejects(
    retry({ ...free, candidateId: current.candidates.body.id }, true),
    /conflict/,
  );
  const freeInput = { ...free, candidateId: meshes.body.id };
  const view = await retry(freeInput, true);
  assert.match(view.text, /0 积分/);
  assert.equal(view.request.input.studioUrl, page);
  assert.equal(view.request.input.otherId, meshes.head.id);
  assert.equal(view.request.steps.length, 3);
  const queued = (await retry(view.request.input)).request;
  const who = async () => (await api('characters')).find((c) => c.id === char.id).job;
  const queuedInfo = await who();
  assert(queuedInfo.studio && queuedInfo.freeOnly && queuedInfo.part === 'body');
  await assert.rejects(retry(freeInput), /request_busy/);
  await api('requests/' + queued.id + '/cancel', 'POST', {});
  assert.equal(await who(), null);
  const newJob = (await retry(freeInput)).request;
  const start = run('agent-session', 'begin', base, newJob.id);
  assert.equal(start.input.candidateId, meshes.body.id);
  assert.equal(start.input.freeOnly, true);
  assert.match(start.make, /0 积分/);
  const resumed = run('agent-session', 'begin', base, newJob.id);
  assert(resumed.resumed);
  await assert.rejects(api('requests/' + newJob.id + '/complete', 'POST', {}), /not_ready/);
  run('agent-session', 'progress', base, newJob.id, '--step', '2/3', '--line', '只测离线回传');
  const receipt = {
    requestId: newJob.id,
    credits: 0,
    retryOf: meshes.body.id,
    url: page + '-new',
    remaining: 1,
  };
  const receive = async (studio, role = 'body') => {
    const file = join(import.meta.dirname, 'again.fbx');
    await writeFile(config, JSON.stringify([{ role, file, orientation: [0, 0, 0], studio }]));
    return run('tripo-receive', config, start.character.folder);
  };
  await assert.rejects(receive({ ...receipt, credits: 1 }), /0 积分/);
  await assert.rejects(receive({ ...receipt, requestId: queued.id }), /请求/);
  await assert.rejects(receive(receipt, 'head'), /部件/);
  await assert.rejects(receive(undefined), /请求/);
  assert.deepEqual((await api(endpoint + '/early')).candidates, meshes);
  const accepted = await receive(receipt);
  assert.equal(accepted.registered.length, 1);
  await assert.rejects(receive(receipt), /网格已变更/);
  run('agent-session', 'complete', base, newJob.id);
  const received = (await api(endpoint + '/early')).candidates;
  assert.equal(await who(), null);
  assert.equal(received.head.id, meshes.head.id);
  assert.notEqual(received.body.id, meshes.body.id);
  assert.equal(received.body.studio.remaining, 1);
  assert.equal(received.body.studio.credits, 0);
  assert.equal(received.body.studio.retryOf, meshes.body.id);
  assert.equal(received.body.studio.url, receipt.url);
  assert(again.equals(await download(received.body.url)));
  await assert.rejects(receive(receipt), /请求/);
  const exported = await download('/api/' + endpoint + '/export.charakit');
  const reopened = await api('characters/import', 'POST', exported);
  const earlyAgain = await api('characters/' + reopened.id + '/early');
  assert.deepEqual(earlyAgain.candidates.body.studio, received.body.studio);
  const headJob = (await retry({ ...free, part: 'head', candidateId: meshes.head.id })).request;
  run('agent-session', 'begin', base, headJob.id);
  run('agent-session', 'fail', base, headJob.id, '--reason', '测试账号未登录');
  assert.equal((await who()).stage, 'failed');
  assert.deepEqual((await api(endpoint + '/early')).candidates, received);
  await api('requests/' + headJob.id + '/dismiss', 'POST', {});
  const rollback = (await retry({ ...free, part: 'head', candidateId: meshes.head.id })).request;
  run('agent-session', 'begin', base, rollback.id);
  const replacing = { requestId: rollback.id, credits: 0, retryOf: meshes.head.id, remaining: 0 };
  const replaceFile = join(import.meta.dirname, 'body.fbx');
  await writeFile(
    config,
    JSON.stringify([
      { role: 'head', file: replaceFile, orientation: [0, 0, 0], studio: replacing },
    ]),
  );
  run('tripo-receive', config, start.character.folder);
  assert.equal((await api(endpoint + '/early')).candidates.head.studio.remaining, 0);
  await api('requests/' + rollback.id + '/cancel', 'POST', {});
  assert.deepEqual((await api(endpoint + '/early')).candidates, received);
  assert(head.equals(await download(received.head.url)));
  assert.equal(await who(), null);
  console.log(
    'Free-only queue, duplicate/cancel/restart, stale/paid/wrong-part rejection, captured zero-credit result, history, failed check and saved project all OK',
  );
} finally {
  service.kill();
}
