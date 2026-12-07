// Saved forecasts in MongoDB: what may be stored, and who may read or delete it.
// There are no accounts. Each browser makes a long random key and keeps it in localStorage; the
// database stores only the key's SHA-256 hash, and every query is limited to that hash, so one
// browser can never list or delete another browser's forecasts.
import { createHash, randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';

export const MAX_RUNS = 20;            // saved forecasts per browser
export const MAX_TOTAL = 5000;         // saved forecasts in all: keeps a public site inside a free database
export const MAX_BODY = 50_000;        // bytes in one request

export class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function ownerOf(key) {
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) throw new RequestError(401, 'This browser has no valid GridLens key.');
  return createHash('sha256').update(key).digest('hex');
}

const bad = what => new RequestError(400, `The forecast could not be saved: ${what} is missing or not valid.`);
const number = (value, what) => { if (!Number.isFinite(value) || Math.abs(value) > 1e7) throw bad(what); return value; };
const numbers = (source, keys, what) => Object.fromEntries(keys.map(key => [key, number(source?.[key], `${what} (${key})`)]));
const text = (value, max, what) => { if (typeof value !== 'string' || !value.trim() || value.length > max) throw bad(what); return value.trim(); };

// Copies only the known fields, so nothing else (for example raw meter readings) can be stored.
export function cleanRun(body) {
  if (body?.plan?.hours?.length !== 24 || !Array.isArray(body.plan.hours)) throw bad('the 24-hour plan');
  if (!Array.isArray(body.metrics) || !body.metrics.length || body.metrics.length > 12) throw bad('the accuracy table');
  const hours = body.plan.hours.map(hour => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(hour?.timestamp) || hour.timestamp.length > 30) throw bad('a plan time');
    return { timestamp: hour.timestamp, ...numbers(hour, ['load', 'lower', 'upper', 'solar', 'grid', 'exported'], 'a plan hour') };
  });
  const metrics = body.metrics.map(metric => ({
    name: text(metric?.name, 60, 'a method name'),
    ...numbers(metric, ['mae', 'rmse', 'r2'], 'a score'),
    mape: Number.isFinite(metric.mape) ? metric.mape : null,
  }));
  return {
    dataset: text(body.dataset, 60, 'the data name'),
    hourlyRows: number(body.hourlyRows, 'the number of hours'),
    settings: {
      includeWeatherAndActivity: body.settings?.includeWeatherAndActivity === true,
      solarPanelKw: number(body.settings?.solarPanelKw, 'the panel size'),
      tariff: numbers(body.settings?.tariff, ['normal', 'peak', 'peakFrom', 'peakTo', 'offPeak', 'offFrom', 'offTo', 'exportRate'], 'the tariff'),
    },
    bestModel: [...metrics].sort((a, b) => a.rmse - b.rmse)[0].name,
    metrics,
    likelyRange: numbers(body.likelyRange, ['level', 'coverage', 'averageWidth'], 'the likely range'),
    plan: { hours, cost: numbers(body.plan.cost, ['total', 'gridKwh', 'exportKwh', 'solarUsed', 'withoutSolar', 'solarSaving'], 'the cost') },
  };
}

const log = (db, event, message) => db.collection('activity_log').insertOne({ event, message, at: new Date() });

export async function saveRun(db, owner, body) {
  const run = cleanRun(body);
  const runs = db.collection('forecast_runs');
  if (await runs.countDocuments({ owner }) >= MAX_RUNS) throw new RequestError(409, `You already have ${MAX_RUNS} saved forecasts. Delete one and try again.`);
  if (await runs.countDocuments({ owner: { $exists: true } }) >= MAX_TOTAL) throw new RequestError(409, 'The database is full, so this forecast was not saved.');
  // The short code keeps every label different, which the collection's unique index requires.
  const label = `Plan for ${run.plan.hours[0].timestamp.slice(0, 10)} (${randomBytes(4).toString('hex')})`;
  const doc = { owner, label, ...run, createdAt: new Date() };
  const { insertedId } = await runs.insertOne(doc);
  await log(db, 'save', label);
  return { id: String(insertedId), label };
}

export async function listRuns(db, owner) {
  const found = await db.collection('forecast_runs').find({ owner }).sort({ createdAt: -1 }).limit(MAX_RUNS).toArray();
  return found.map(({ _id, owner: hidden, ...run }) => ({ id: String(_id), ...run }));
}

export async function deleteRun(db, owner, id) {
  if (!/^[0-9a-f]{24}$/.test(id ?? '')) throw new RequestError(400, 'That saved forecast was not recognised.');
  const { deletedCount } = await db.collection('forecast_runs').deleteOne({ _id: new ObjectId(id), owner });
  if (!deletedCount) throw new RequestError(404, 'That saved forecast no longer exists.');
  await log(db, 'delete', id);
}
