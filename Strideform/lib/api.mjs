import { fitModel, predictModel, ModelError } from './model.mjs';

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireValue(condition, message, status = 422) {
  if (!condition) throw new RequestError(status, message);
}

function jsonResponse(value, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

const isRecord = x => x !== null && typeof x === 'object' && !Array.isArray(x);

async function readBody(request) {
  const origin = request.headers.get('Origin');
  requireValue(!origin || origin === new URL(request.url).origin, 'Request origin does not match this app.', 403);
  requireValue(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json',
    'Send the data as JSON.', 415);
  const body = await request.text();
  requireValue(body.length <= 65536, 'This submission is too large.', 413);
  let parsed;
  try { parsed = JSON.parse(body); } catch { throw new RequestError(400, 'The request contains invalid JSON.'); }
  requireValue(isRecord(parsed), 'Provide a JSON object.');
  return parsed;
}

function cleanText(value, max, name) {
  requireValue(typeof value === 'string', 'Enter a ' + name + '.');
  const cleaned = value.trim();
  requireValue(cleaned.length > 0 && cleaned.length <= max && !/[\u0000-\u001f\u007f]/.test(cleaned),
    'Use 1 to ' + max + ' printable characters for the ' + name + '.');
  return cleaned;
}

function validateValues(values, fields, isNew) {
  requireValue(isRecord(values) && Object.keys(values).length > 0, 'Enter at least one measurement.');
  const writable = new Map(fields.filter(f => f.key !== 'meanKnee').map(f => [f.key, f]));
  if (isNew) requireValue(Object.hasOwn(values, 'knee1') && Object.hasOwn(values, 'speed'),
    'Enter the first-contact angle and measured flying 30 m speed.');
  for (const [key, value] of Object.entries(values)) {
    const field = writable.get(key);
    requireValue(field, 'This measurement is unavailable or calculated by the app.');
    if (value === null && key !== 'knee1' && key !== 'speed') continue;
    requireValue(Number.isFinite(value), 'Enter a finite number for ' + field.label + '.');
    if (/^knee[1-5]$/.test(key)) requireValue(value >= 0 && value <= 180, field.label + ' must be between 0 and 180 degrees.');
    if (key === 'speed' || key === 'time') requireValue(value > 0, field.label + ' must be greater than zero.');
  }
  return values;
}

function predict(data, body) {
  const { features = ['knee1'], target = 'speed', inputs } = body;
  const options = new Set(['knee1', ...data.fields.filter(f => f.kind === 'custom').map(f => f.key)]);
  requireValue(Array.isArray(features) && features[0] === 'knee1' && features.every(k => options.has(k)),
    'Use the first-contact angle and any recorded additional measurements as inputs.');
  requireValue(['speed', 'knee2', 'knee3', 'knee4', 'knee5'].includes(target), 'Choose a supported prediction target.');
  requireValue(isRecord(inputs), 'Enter the measurement values.');
  let fit, estimate;
  try {
    fit = fitModel(data.rows, features, target);
    estimate = predictModel(fit, inputs);
  } catch (error) {
    if (error instanceof ModelError) {
      const labels = new Map(data.fields.map(field => [field.key, field.label]));
      error.message = error.message.replace(/\b(?:knee1|measure_[a-f0-9]+)\b/g, key => labels.get(key) || key);
    }
    throw error;
  }
  requireValue(Number.isFinite(estimate) && Number.isFinite(fit.mae), 'The selected measurements cannot produce a finite estimate.');
  const { n, excluded, r2, mae, baselineMae, intercept } = fit;
  const ranges = Object.fromEntries(features.map(key => [key, [fit.ranges[key].min, fit.ranges[key].max]]));
  return { estimate, model: {
    n, excluded, r2, mae, baselineMae, features, target, ranges,
    coefficients: [intercept, ...features.map(key => fit.coefficients[key])],
  }, points: fit.points.map(({ id, x, y }) => ({ id, x, y })) };
}

function toCsv({ rows, fields }) {
  function cell(value) {
    if (value == null) return '';
    if (typeof value === 'number') return String(value);
    const safe = /^[=+@\-\t\r]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  const header = ['Athlete ID', ...fields.map(f => f.label + ' (' + f.unit + ')')];
  const lines = [header, ...rows.map(r => [r.id, ...fields.map(f => r[f.key])])];
  return new Response('\uFEFF' + lines.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n', {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="strideform-observations.csv"', 'X-Content-Type-Options': 'nosniff' },
  });
}

export async function handleApi(request, store) {
  try {
    const { pathname } = new URL(request.url);
    const route = request.method + ' ' + pathname;
    if (route === 'GET /api/data') return jsonResponse(await store.read());
    if (route === 'GET /api/export.csv') return toCsv(await store.read());
    if (!['POST /api/predict', 'POST /api/fields', 'POST /api/observations'].includes(route)
        && !(request.method === 'PATCH' && /^\/api\/observations\/[a-zA-Z0-9_-]+$/.test(pathname))) {
      return jsonResponse({ error: 'Unknown API endpoint or method.' }, 404);
    }
    const body = await readBody(request);
    const data = await store.read();
    if (route === 'POST /api/predict') return jsonResponse(predict(data, body));
    if (route === 'POST /api/fields') {
      const label = cleanText(body.label, 60, 'measurement name');
      const unit = cleanText(body.unit, 16, 'measurement unit');
      requireValue(!data.fields.some(f => [f.label, f.key].some(s => s.toLowerCase() === label.toLowerCase())),
        'A measurement with this name already exists.', 409);
      const key = 'measure_' + crypto.randomUUID().replaceAll('-', '');
      requireValue(await store.addField(key, label, unit), 'A measurement with this name already exists.', 409);
      return jsonResponse({ key, label, unit, kind: 'custom' }, 201);
    }
    if (route === 'POST /api/observations') {
      const id = body.id === undefined ? 'P-' + crypto.randomUUID().slice(0, 12) : body.id;
      requireValue(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(id),
        'Use up to 32 letters, digits, hyphens or underscores for the athlete ID.');
      const values = validateValues(body.values, data.fields, true);
      requireValue(await store.addRow(id, values), 'This athlete ID already exists. Edit the existing observation.', 409);
      return jsonResponse({ id }, 201);
    }
    const id = pathname.split('/').at(-1);
    const row = data.rows.find(r => r.id.toLowerCase() === id.toLowerCase());
    requireValue(row, 'The requested observation could not be found.', 404);
    await store.patchRow(row.id, validateValues(body.values, data.fields, false));
    return jsonResponse({ id: row.id });
  } catch (error) {
    if (error instanceof ModelError) return jsonResponse({ error: error.message, code: error.code }, 422);
    if (error instanceof RequestError) return jsonResponse({ error: error.message }, error.status);
    console.error('Strideform API error', error?.message);
    return jsonResponse({ error: 'The app could not access the dataset. Try again.' }, 500);
  }
}
