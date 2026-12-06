// Named checks on forecasting correctness, leakage, missing values and CSV rejection.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applianceOptions, defaultTariff, energyPlan, forestFeatureCount, ORIGINAL_OPTIONS, parseCSV, planCost, RANGE_DAYS, runForecast,
  seasonalSummary, solarProfile, summarizeRows, TUNING_GRID,
} from '../lib/engine.mjs';
import { CACHE_VERSION, cacheKey, readSaved, save } from '../lib/forecast-cache.mjs';

const HOURS = 900;
const stamp = index => new Date(Date.UTC(2024, 0, 1) + index * 3600000).toISOString().slice(0, 16);
// Deterministic household-like series: daily and weekly cycles plus a repeatable wobble.
const demand = index => 0.6 + 0.3 * Math.sin(index / 24 * 2 * Math.PI) + 0.05 * Math.cos(index / 168 * 2 * Math.PI) + 0.04 * Math.sin(index * 12.9898);
const csv = (edit = (_, line) => line, header = 'timestamp,load_kwh,temperature_c', count = HOURS) =>
  [header, ...Array.from({ length: count }, (_, i) => edit(i, `${stamp(i)},${demand(i)},${i % 7 === 0 ? '' : 20 + i % 5}`))].join('\n');
const rows = parseCSV(csv()).rows;
const base = runForecast(rows, true);
const near = (a, b, tolerance = 1e-9) => Math.abs(a - b) < tolerance;

test('MAE, RMSE, R2 and MAPE match their definitions', () => {
  const metric = base.metrics.find(item => item.name === 'Time-of-day mix');
  const errors = base.points.map(point => point.actual - point.forecast);
  const n = errors.length;
  const average = base.points.reduce((sum, point) => sum + point.actual, 0) / n;
  const sse = errors.reduce((sum, e) => sum + e * e, 0);
  assert.ok(near(metric.mae, errors.reduce((sum, e) => sum + Math.abs(e), 0) / n));
  assert.ok(near(metric.rmse, Math.sqrt(sse / n)));
  assert.ok(near(metric.r2, 1 - sse / base.points.reduce((sum, point) => sum + (point.actual - average) ** 2, 0)));
  assert.ok(near(metric.mape, 100 * errors.reduce((sum, e, i) => sum + Math.abs(e / base.points[i].actual), 0) / n, 1e-7));
});

test('RMSE is never below MAE for any method', () => {
  for (const metric of base.metrics) assert.ok(metric.rmse >= metric.mae, metric.name);
});

test('the chronological blocks are ordered and do not overlap', () => {
  const { train, blend, calibration, test: held } = base.split;
  assert.equal(train + blend + calibration + held, HOURS - 168);
  assert.ok(base.trainEnd < base.blendStart && base.blendStart < base.calibrationStart && base.calibrationStart < base.testStart);
});

test('no test-period value influences weights, ranges or the first day of test forecasts', () => {
  const changed = structuredClone(rows);
  const start = changed.findIndex(row => row.timestamp === base.testStart);
  for (let i = start; i < changed.length; i += 1) { changed[i].load = 5 + i % 3; changed[i].temperature = 99; }
  const rerun = runForecast(changed, true);
  assert.deepEqual(rerun.weights, base.weights);
  assert.deepEqual(rerun.blockWeights, base.blockWeights);
  assert.equal(rerun.range.multiplier, base.range.multiplier);
  assert.deepEqual(rerun.range.hourScale, base.range.hourScale);
  assert.deepEqual(rerun.settings, base.settings);
  assert.deepEqual(rerun.tuning, base.tuning);
  for (let i = 0; i < 24; i += 1) {
    assert.equal(rerun.points[i].forecast, base.points[i].forecast);
    assert.equal(rerun.points[i].lower, base.points[i].lower);
    assert.equal(rerun.points[i].upper, base.points[i].upper);
  }
});

test('each method keeps the tuning candidate with the lowest validation RMSE', () => {
  const lowest = list => list.reduce((best, item) => item.rmse < best.rmse ? item : best);
  assert.deepEqual(base.tuning.linear.map(item => item.ridge), TUNING_GRID.ridge);
  assert.deepEqual(base.tuning.forest.map(item => item.maxDepth), TUNING_GRID.forestDepth);
  assert.equal(base.tuning.boosting.length, TUNING_GRID.boosting.length);
  assert.equal(base.settings.ridge, lowest(base.tuning.linear).ridge);
  assert.equal(base.settings.forest.maxDepth, lowest(base.tuning.forest).maxDepth);
  const boosting = lowest(base.tuning.boosting);
  assert.deepEqual(base.settings.boosting, { maxDepth: boosting.maxDepth, learningRate: boosting.learningRate, trees: boosting.trees });
  assert.ok(base.tuning.boosting.every(item => item.trees >= 1 && item.trees <= TUNING_GRID.maxBoostingTrees));
});

test('the Random Forest tries a third of the features at each split; the original setup tries all', () => {
  assert.deepEqual([forestFeatureCount(24), forestFeatureCount(14), forestFeatureCount(2)], [8, 5, 1]);
  assert.match(base.modelSettings.randomForest, / 8 of 24 features /);
  const original = runForecast(rows, true, () => {}, ORIGINAL_OPTIONS);
  assert.match(original.modelSettings.randomForest, / 24 of 24 features /);
  assert.equal(original.tuning, null);
  assert.deepEqual(original.settings, { ridge: 1e-4, forest: { maxDepth: 12, trees: 100 }, boosting: { maxDepth: 6, learningRate: 0.3, trees: 100 } });
});

test('a forecast ignores everything in the 23 hours before its target hour', () => {
  const target = 100;
  const changed = structuredClone(rows);
  const index = changed.findIndex(row => row.timestamp === base.points[target].timestamp);
  for (let i = index - 23; i <= index; i += 1) changed[i].load += 2;
  assert.equal(runForecast(changed, true).points[target].forecast, base.points[target].forecast);
});

// A longer series, so that every test hour has 30 days of earlier errors for its range.
const longRows = parseCSV(csv(undefined, undefined, 4000)).rows;
const long = runForecast(longRows, true);
const conformal = values => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil((values.length + 1) * 0.9) - 1)];
const errorAt = point => Math.abs(point.actual - point.forecast);

test("each hour's range is the 90% conformal quantile of that hour's errors on the previous 30 days", () => {
  const n = long.points.length;
  for (const t of [n - 1, n - 30, 24 * RANGE_DAYS + 5]) {
    const errors = Array.from({ length: RANGE_DAYS }, (_, d) => errorAt(long.points[t - 24 * (d + 1)]));
    assert.ok(near(long.points[t].upper - long.points[t].forecast, conformal(errors)));
  }
  for (const step of [0, 12, 23]) {
    const errors = Array.from({ length: RANGE_DAYS }, (_, d) => errorAt(long.points[n + step - 24 * (d + 1)]));
    assert.ok(near(long.plan[step].upper - long.plan[step].load, conformal(errors)));
  }
});

test('a range uses only errors from at least 24 hours before its hour', () => {
  const target = long.points.length - 10;
  const changed = structuredClone(longRows);
  const index = changed.findIndex(row => row.timestamp === long.points[target].timestamp);
  for (let i = index - 23; i <= index; i += 1) changed[i].load += 2;
  const rerun = runForecast(changed, true).points[target];
  assert.deepEqual([rerun.forecast, rerun.lower, rerun.upper], [long.points[target].forecast, long.points[target].lower, long.points[target].upper]);
});

test('saved forecasts are keyed by the data, the job and the settings', async () => {
  const key = cacheKey('forecast', rows, true);
  assert.ok(key.startsWith(CACHE_VERSION));
  assert.equal(key, cacheKey('forecast', structuredClone(rows), true));
  assert.notEqual(key, cacheKey('backtest', rows, true));
  assert.notEqual(key, cacheKey('forecast', rows, false));
  const edited = structuredClone(rows);
  edited[500].load += 0.001;
  assert.notEqual(key, cacheKey('forecast', edited, true));
  // Node has no IndexedDB: nothing is stored and nothing is found, without errors.
  await save(key, { saved: true });
  assert.equal(await readSaved(key), null);
});

test('a file without any weather or activity readings is treated as load only', () => {
  const loadOnly = parseCSV(csv((i, line) => line.split(',').slice(0, 2).join(','), 'timestamp,load_kwh')).rows;
  const asked = runForecast(loadOnly, true);
  assert.equal(asked.includeContext, false);
  assert.deepEqual(asked.points, runForecast(loadOnly, false).points);
});

test('the same data always gives the same forecast', () => {
  const again = runForecast(rows, true);
  assert.deepEqual(again.plan, base.plan);
  assert.deepEqual(again.metrics, base.metrics);
});

test('blend weights are non-negative, sum to one and lie on the 0.02 grid', () => {
  for (const weights of [base.weights, ...base.blockWeights]) {
    assert.ok(near(weights.reduce((sum, w) => sum + w, 0), 1));
    for (const w of weights) assert.ok(w >= 0 && near(w * 50, Math.round(w * 50), 1e-7));
  }
});

test('missing context values are tolerated and counted', () => {
  assert.equal(summarizeRows(rows).missing.temperature, Math.ceil(HOURS / 7));
  assert.equal(summarizeRows(rows).missing.humidity, HOURS);
  assert.ok(base.plan.every(hour => Number.isFinite(hour.load)));
});

test('ranges contain their forecast and never go below zero', () => {
  for (const item of [...base.plan.map(h => [h.lower, h.load, h.upper]), ...base.points.map(p => [p.lower, p.forecast, p.upper])]) {
    assert.ok(item[0] >= 0 && item[0] <= item[1] && item[1] <= item[2]);
  }
});

test('the bundled household data reproduces the documented accuracy', async () => {
  const { readFileSync } = await import('node:fs');
  const household = parseCSV(readFileSync(new URL('../public/data/household-hourly.csv', import.meta.url), 'utf8')).rows;
  const result = runForecast(household, true);
  const metric = result.metrics.find(item => item.name === 'Time-of-day mix');
  assert.deepEqual(result.split, { train: 11120, blend: 1668, calibration: 1112, test: 3476 });
  assert.ok(near(metric.mae, 0.0424, 5e-4) && near(metric.r2, 0.944, 5e-3) && near(metric.mape, 7.35, 0.05));
  assert.ok(Math.abs(result.range.coverage - 0.9) < 0.02);
  assert.deepEqual(result.settings, { ridge: 100, forest: { maxDepth: 12, trees: 100 }, boosting: { maxDepth: 6, learningRate: 0.1, trees: 165 } });
});

test('seasonal averages agree with a direct calculation', () => {
  const monsoon = [];
  const long = Array.from({ length: 8784 }, (_, i) => ({ timestamp: stamp(i), load: demand(i) }));
  for (const row of long) if (['06', '07', '08', '09'].includes(row.timestamp.slice(5, 7))) monsoon.push(row.load);
  assert.ok(near(seasonalSummary(long).seasons[2], monsoon.reduce((sum, v) => sum + v, 0) / monsoon.length));
  assert.equal(seasonalSummary(rows).seasons[2], null, 'a season with no readings is reported as missing');
});

test('every kWh of use is either solar or grid, and every kWh of solar is used or sold', () => {
  const hours = energyPlan(base.plan, { perKw: base.plan.map(h => h.hour > 8 && h.hour < 16 ? 0.6 : 0) }, 3);
  const cost = planCost(hours, defaultTariff);
  const load = hours.reduce((sum, h) => sum + h.load, 0);
  const solar = hours.reduce((sum, h) => sum + h.solar, 0);
  assert.ok(near(cost.gridKwh + cost.solarUsed, load));
  assert.ok(near(cost.exportKwh + cost.solarUsed, solar));
  assert.ok(near(cost.withoutSolar - cost.solarSaving, cost.total));
});

test('the appliance planner finds the true minimum', () => {
  const hours = energyPlan(base.plan, null, 0);
  const result = applianceOptions(hours, defaultTariff, { kwh: 2, hours: 2 });
  assert.equal(result.options.length, 23);
  assert.ok(result.options.every(option => option.cost >= result.best.cost && option.cost <= result.worst.cost));
  assert.ok(near(result.best.cost, 13) && near(result.worst.cost, 20));
});

test('a stretch of solar recorded at the wrong scale is skipped', () => {
  const day = i => Math.max(0, Math.sin((i % 24 - 6) / 12 * Math.PI));
  const year = Array.from({ length: 365 * 24 }, (_, i) => ({ timestamp: new Date(Date.UTC(2023, 0, 1) + i * 3600000).toISOString().slice(0, 16), load: 1, pv: day(i) * (i < 31 * 24 ? 0.3 : 3) }));
  const gap = Array.from({ length: 30 * 24 }, (_, i) => ({ timestamp: new Date(Date.UTC(2024, 0, 1) + i * 3600000).toISOString().slice(0, 16), load: 1, pv: null }));
  const profile = solarProfile([...year, ...gap], ['2024-01-31T12:00']);
  assert.equal(profile.basis, 'nearby-months');
  assert.ok(near(profile.perKw[0], 1, 0.05));
});

const rejects = (name, text, pattern) => test(`CSV rejected: ${name}`, () => assert.throws(() => parseCSV(text), pattern));
rejects('fewer than 600 readings', csv(undefined, undefined, 300), /at least 600/);
rejects('no load column', csv(undefined, 'timestamp,kettle,temperature_c'), /Required columns/);
rejects('negative load', csv((i, line) => i === 50 ? `${stamp(i)},-1,20` : line), /Row 52: load cannot be negative/);
rejects('text in the load column', csv((i, line) => i === 50 ? `${stamp(i)},high,20` : line), /Row 52: load must be numeric/);
rejects('empty load', csv((i, line) => i === 50 ? `${stamp(i)},,20` : line), /Row 52: load is required/);
rejects('a skipped hour', csv().split('\n').filter((_, i) => i !== 80).join('\n'), /gap or a mixed interval/);
rejects('a repeated hour', csv((i, line) => i === 50 ? `${stamp(49)},1,20` : line), /unique and ascending/);
rejects('an impossible date', csv((i, line) => i === 50 ? `2024-02-31T00:00,1,20` : line), /outside the calendar/);
rejects('an unreadable date', csv((i, line) => i === 50 ? `yesterday,1,20` : line), /not a recognized timestamp/);
rejects('a row with a missing cell', csv((i, line) => i === 50 ? `${stamp(i)},1` : line), /column count/);
