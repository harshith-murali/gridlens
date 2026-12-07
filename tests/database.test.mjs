// Named checks on saved forecasts: what is stored in MongoDB and who can reach it. They use a small
// stand-in for the database, so they need no MongoDB server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { ObjectId } from 'mongodb';
import { handle } from '../api/forecasts.mjs';
import { cleanRun, MAX_RUNS, ownerOf } from '../server/forecasts.mjs';

function fakeDb() {
  const store = {};
  const same = (a, b) => String(a) === String(b);
  const matches = (doc, query) => Object.entries(query).every(([key, value]) => value?.$exists ? key in doc : same(doc[key], value));
  return {
    store,
    collection(name) {
      const docs = store[name] ??= [];
      return {
        insertOne: async doc => { const _id = new ObjectId(); docs.push({ _id, ...doc }); return { insertedId: _id }; },
        countDocuments: async query => docs.filter(doc => matches(doc, query)).length,
        deleteOne: async query => { const i = docs.findIndex(doc => matches(doc, query)); if (i >= 0) docs.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
        find: query => ({ sort: () => ({ limit: n => ({ toArray: async () => docs.filter(doc => matches(doc, query)).slice(0, n) }) }) }),
      };
    },
  };
}

const keyA = 'a'.repeat(64);
const keyB = 'b'.repeat(64);
const run = () => ({
  dataset: 'Sample household', hourlyRows: 900,
  settings: { includeWeatherAndActivity: true, solarPanelKw: 3, tariff: { normal: 8, peak: 10, peakFrom: 18, peakTo: 22, offPeak: 6.5, offFrom: 9, offTo: 17, exportRate: 3 } },
  metrics: [{ name: 'Linear Regression', mae: 2, rmse: 3, r2: 0.8, mape: 9 }, { name: 'Time-of-day mix', mae: 1, rmse: 2, r2: 0.9, mape: null }],
  likelyRange: { level: 0.9, coverage: 0.9, averageWidth: 0.2 },
  plan: {
    hours: Array.from({ length: 24 }, (_, i) => ({ timestamp: `2025-01-01T${String(i).padStart(2, '0')}:00`, load: 1, lower: 0.5, upper: 1.5, solar: 0, grid: 1, exported: 0 })),
    cost: { total: 190, gridKwh: 24, exportKwh: 0, solarUsed: 0, withoutSolar: 190, solarSaving: 0 },
  },
});

async function request(db, method, { key, url = '/api/forecasts', body } = {}) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [JSON.stringify(body)]), { method, url, headers: { ...(key ? { 'x-gridlens-key': key } : {}), 'content-type': 'application/json' } });
  const res = { setHeader() {}, end(text) { this.body = JSON.parse(text); } };
  await handle(req, res, async () => db);
  return { status: res.statusCode, ...res.body };
}

test('a saved forecast can be listed and deleted by the browser that saved it', async () => {
  const db = fakeDb();
  const saved = await request(db, 'POST', { key: keyA, body: run() });
  assert.equal(saved.status, 201);
  const { runs } = await request(db, 'GET', { key: keyA });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].bestModel, 'Time-of-day mix');
  assert.equal(runs[0].plan.hours.length, 24);
  assert.equal((await request(db, 'DELETE', { key: keyA, url: `/api/forecasts?id=${saved.id}` })).status, 200);
  assert.equal((await request(db, 'GET', { key: keyA })).runs.length, 0);
  assert.deepEqual(db.store.activity_log.map(entry => entry.event), ['save', 'delete']);
});

test('one browser cannot see or delete the forecasts of another', async () => {
  const db = fakeDb();
  const saved = await request(db, 'POST', { key: keyA, body: run() });
  assert.equal((await request(db, 'GET', { key: keyB })).runs.length, 0);
  assert.equal((await request(db, 'DELETE', { key: keyB, url: `/api/forecasts?id=${saved.id}` })).status, 404);
  assert.equal((await request(db, 'GET', { key: keyA })).runs.length, 1);
});

test('requests without a valid key are refused, and the key itself is never stored', async () => {
  const db = fakeDb();
  for (const key of [undefined, 'short', 'Z'.repeat(64)]) assert.equal((await request(db, 'GET', { key })).status, 401);
  await request(db, 'POST', { key: keyA, body: run() });
  assert.equal(db.store.forecast_runs[0].owner, ownerOf(keyA));
  assert.ok(!JSON.stringify(db.store).includes(keyA));
  const { runs } = await request(db, 'GET', { key: keyA });
  assert.ok(!('owner' in runs[0]));
});

test('only known fields are stored, so meter readings cannot reach the database', () => {
  const cleaned = cleanRun({ ...run(), rows: [{ timestamp: '2024-01-01T00:00', load: 1 }], owner: 'someone else', $where: '1' });
  assert.deepEqual(Object.keys(cleaned).sort(), ['bestModel', 'dataset', 'hourlyRows', 'likelyRange', 'metrics', 'plan', 'settings']);
});

test('incomplete or malformed forecasts are refused', async () => {
  const db = fakeDb();
  const broken = [null, {}, { ...run(), metrics: [] }, { ...run(), dataset: '' }, { ...run(), hourlyRows: { $gt: 0 } }, { ...run(), plan: { ...run().plan, hours: run().plan.hours.slice(1) } }, { ...run(), plan: { ...run().plan, cost: { total: 'free' } } }];
  for (const body of broken) assert.equal((await request(db, 'POST', { key: keyA, body })).status, 400);
  assert.equal((await request(db, 'POST', { key: keyA, body: { ...run(), extra: 'x'.repeat(60000) } })).status, 413);
  assert.equal((await request(db, 'PUT', { key: keyA })).status, 405);
  assert.equal(db.store.forecast_runs, undefined);
});

test('each browser keeps a limited number of saved forecasts', async () => {
  const db = fakeDb();
  for (let i = 0; i < MAX_RUNS; i += 1) assert.equal((await request(db, 'POST', { key: keyA, body: run() })).status, 201);
  assert.equal((await request(db, 'POST', { key: keyA, body: run() })).status, 409);
  assert.equal((await request(db, 'POST', { key: keyB, body: run() })).status, 201);
});

test('a lost database connection is reported without leaking its address', async () => {
  const quiet = console.error;
  console.error = () => {};
  const req = { method: 'GET', url: '/api/forecasts', headers: { 'x-gridlens-key': keyA } };
  const res = { setHeader() {}, end(text) { this.text = text; } };
  await handle(req, res, async () => { throw new Error('failed: mongodb+srv://name:secret@host/'); });
  console.error = quiet;
  assert.equal(res.statusCode, 503);
  assert.ok(!res.text.includes('secret'));
});
