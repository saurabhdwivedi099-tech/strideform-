import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// Exercise the shipped HTTP entry point and its production SQLite adapter.
// Each test gets its own in-memory database and operating-system assigned port.
async function startApp(t) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../local-server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: '0', STRIDEFORM_DB: ':memory:' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, 'exit');
    child.kill();
    await closed;
  });
  let log = '';
  child.stderr.on('data', chunk => { log += chunk; });
  const origin = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server startup timeout. ' + log)), 10000);
    child.once('error', error => { clearTimeout(timeout); reject(error); });
    child.once('exit', () => { clearTimeout(timeout); reject(new Error('Server exited. ' + log)); });
    child.stdout.on('data', chunk => {
      log += chunk;
      const address = log.match(/Strideform is running at (http:\/\/127\.0\.0\.1:\d+)\//);
      if (address) { clearTimeout(timeout); resolve(address[1]); }
    });
  });
  const request = (method, path, body) => fetch(origin + path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  async function json(method, path, body, status = 200) {
    const response = await request(method, path, body);
    const data = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ' returned ' + JSON.stringify(data));
    return data;
  }
  return { request, json };
}

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} vs ${expected}`);

test('all 25 source rows retain their recorded measurements and CSV precision', async t => {
  const { request, json } = await startApp(t);
  const { rows, fields } = await json('GET', '/api/data');
  assert.equal(rows.length, 25);
  assert.deepEqual(fields.map(f => f.key), ['knee1', 'speed', 'time', 'knee2', 'knee3', 'knee4', 'knee5', 'meanKnee']);
  const tuples = rows.map(r => [r.id, r.knee1, r.knee2, r.knee3, r.knee4, r.knee5, r.time, r.speed, r.meanKnee]);
  // Reference digest computed from the independent, page-checked transcription of Book (2).pdf.
  const digest = createHash('sha256').update(JSON.stringify(tuples)).digest('hex');
  assert.equal(digest, '86100468b7554999ec18776966a6bde14ef01460239f1353197780a548e8370a');
  const csv = await request('GET', '/api/export.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('Content-Type'), /text\/csv/);
  const lines = (await csv.text()).trim().split('\r\n');
  assert.equal(lines.length, 26);
  assert.match(lines[0], /First-contact knee angle \(°\)/);
  assert.match(lines[0], /Flying 30 m speed \(m\/s\)/);
  assert.equal(lines[8], '"A8",158,9.009,3.33,154,143,149,151,151');
});

test('speed and recorded angle predictions use only permitted predictors', async t => {
  const { json } = await startApp(t);
  const predict = (body, status) => json('POST', '/api/predict', body, status);
  const inputs = { knee1: 154 };
  const { estimate, points, model } = await predict({ inputs });
  close(estimate, 9.120740783132531);
  close(model.mae, 0.48569379289049813);
  close(model.r2, 0.2646186822418417);
  close(model.baselineMae, 0.56587);
  assert.equal(model.n, 25);
  assert.equal(points.length, model.n);
  assert.deepEqual(model.ranges.knee1, [143, 166]);
  close((await predict({ target: 'knee2', inputs })).estimate, 154.36903614457833);
  for (const leaked of ['speed', 'time', 'knee2', 'meanKnee']) {
    await predict({ features: ['knee1', leaked], inputs: { ...inputs, [leaked]: 9 } }, 422);
  }
  await predict({ target: 'knee1', inputs }, 422);
  assert.equal((await predict({ inputs: { knee1: 142.99 } }, 422)).code, 'outside_range');
  await predict({ inputs: { knee1: '154' } }, 422);
});

test('creates, edits, clears and validates measured observations without changing other values', async t => {
  const { json } = await startApp(t);
  const create = (body, status) => json('POST', '/api/observations', body, status);
  const patch = (id, values, status) => json('PATCH', '/api/observations/' + id, { values }, status);
  const values = { knee1: 154, speed: 9.2 };
  const { id } = await create({ values }, 201);
  assert.ok(id.length);
  await create({ id: id.toLowerCase(), values }, 409);
  await create({ id: 'a1', values }, 409);
  await create({ values: { knee1: 153 } }, 422);
  await create({ values: { knee1: 184, speed: 9 } }, 422);
  await patch(id, { speed: null }, 422);
  await patch(id, { meanKnee: 155 }, 422);
  await patch('missing', { speed: 9.5 }, 404);
  await patch(id, { knee2: 150, knee3: 153, knee4: 154, knee5: 149 });
  const before = await json('GET', '/api/data');
  assert.equal(before.rows.find(r => r.id === id).meanKnee, 152);
  await Promise.all([patch('a1', { knee2: null }), patch('A1', { time: 2.9 })]);
  const after = await json('GET', '/api/data');
  const first = after.rows.find(r => r.id === 'A1');
  assert.equal(after.rows.length, 26);
  assert.equal(first.knee2 ?? null, null);
  assert.equal(first.meanKnee, null);
  assert.equal(first.time, 2.9);
  assert.equal(first.speed, 10.71);
  assert.equal(first.knee3, 146);
});

test('new measurement can be recorded and fitted alongside the first-contact knee angle', async t => {
  const { json, request } = await startApp(t);
  const field = (label, status) => json('POST', '/api/fields', { label, unit: '°' }, status);
  const { key } = await field('Hip angle, contact', 201);
  await field('HIP ANGLE, CONTACT', 409);
  await field('speed', 409);
  const predict = (knee1, hip, status) => json('POST', '/api/predict', {
    features: ['knee1', key], inputs: { knee1, [key]: hip }
  }, status);
  assert.equal((await predict(147, 81, 422)).code, 'insufficient_data');
  const hips = [83, 84, 81, 90, 90, 101.5, 91];
  await Promise.all(hips.map((value, i) => json('PATCH', '/api/observations/A' + (i + 1), {
    values: { [key]: value }
  })));
  const { model, estimate } = await predict(147, 81);
  assert.equal(model.n, 7);
  assert.equal(model.excluded, 18);
  close(estimate, 9.782309505349668);
  assert.equal((await predict(166, 81, 422)).code, 'unsupported_combination');
  const csv = await (await request('GET', '/api/export.csv')).text();
  assert.match(csv.split('\r\n')[0], /,"Hip angle, contact \(°\)"$/);
  await json('PATCH', '/api/observations/A1', { values: { [key]: null } });
  assert.equal((await predict(147, 81)).model.n, 6);
});
