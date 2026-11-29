import { seedRows } from './seed.mjs';

export const baseFields = [
  { key: 'knee1', label: 'First-contact knee angle', unit: '°' },
  { key: 'speed', label: 'Flying 30 m speed', unit: 'm/s' },
  { key: 'time', label: 'Flying 30 m time', unit: 's' },
  ...[2, 3, 4, 5].map(i => ({ key: 'knee' + i, label: 'Knee reading ' + i, unit: '°' })),
  { key: 'meanKnee', label: 'Mean knee angle', unit: '°' },
].map(field => ({ ...field, kind: 'base' }));

function withMean(row) {
  const angles = [row.knee1, row.knee2, row.knee3, row.knee4, row.knee5];
  const meanKnee = angles.every(Number.isFinite)
    ? angles.reduce((sum, angle) => sum + angle, 0) / angles.length
    : null;
  return { ...row, meanKnee };
}

export function createStore(database) {
  return {
    async read() {
      const [fields, stored] = await Promise.all([
        database.prepare('SELECT key, label, unit FROM sf_fields ORDER BY rowid').all(),
        database.prepare('SELECT id, payload FROM sf_rows ORDER BY rowid').all(),
      ]);
      const combined = new Map(seedRows.map(row => [row.id, row]));
      for (const { id, payload } of stored.results) combined.set(id, { ...JSON.parse(payload), id });
      return {
        fields: [...baseFields, ...fields.results.map(f => ({ ...f, kind: 'custom' }))],
        rows: Array.from(combined.values(), withMean),
      };
    },
    async addField(key, label, unit) {
      const result = await database.prepare(
        'INSERT INTO sf_fields (key, label, unit) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'
      ).bind(key, label, unit).run();
      return result.meta.changes === 1;
    },
    async addRow(id, values) {
      if (seedRows.some(row => row.id.toLowerCase() === id.toLowerCase())) return false;
      const result = await database.prepare(
        'INSERT INTO sf_rows (id, payload) VALUES (?, ?) ON CONFLICT DO NOTHING'
      ).bind(id, JSON.stringify(values)).run();
      return result.meta.changes === 1;
    },
    async patchRow(id, patch) {
      // SQLite applies the merge to the current stored row in one atomic write.
      // An original athlete row is materialized only on its first edit.
      const original = seedRows.find(row => row.id === id);
      const base = original ? { ...original } : {};
      delete base.id;
      const serialized = JSON.stringify(patch);
      await database.prepare(
        'INSERT INTO sf_rows (id, payload) VALUES (?, json_patch(?, ?)) ' +
        'ON CONFLICT(id) DO UPDATE SET payload=json_patch(sf_rows.payload, ?)'
      ).bind(id, JSON.stringify(base), serialized, serialized).run();
    },
  };
}
