import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCSV, runExperiment, seasonalSummary, summarizeRows } from '../lib/engine.mjs';

const asset = readFileSync(new URL('../public/data/household-hourly.csv', import.meta.url), 'utf8');
const included = parseCSV(asset);
assert.equal(included.sourceRows, 17544);
assert.equal(included.rows.length, 17544);
assert.equal(included.cadenceMinutes, 60);
assert.equal(included.rows[0].timestamp, '2023-01-01T00:00');
assert.equal(included.rows[0].load, 0.269423);
assert.equal(included.rows[0].humidity, 69.2251);
assert.equal(included.rows.at(-1).humidity, null, '2024 humidity gaps remain visible');
assert.equal(summarizeRows(included.rows).missing.humidity, 8784);
assert.equal(seasonalSummary(included.rows).hours.length, 24);

const quarters = ['timestamp,load_kwh,temperature_c,relative_humidity_pct', ...Array.from({ length: 600 * 4 }, (_, index) => {
  const timestamp = new Date(Date.UTC(2024, 0, 1) + index * 15 * 60_000).toISOString().slice(0, 16);
  const hour = Math.floor(index / 4);
  const quarterLoad = 0.4 + 0.08 * Math.sin(hour / 24 * Math.PI * 2) + 0.02 * Math.cos(hour / 168 * Math.PI * 2);
  return `${timestamp},${quarterLoad},${20 + Math.sin(hour / 24)},${60 + Math.cos(hour / 24)}`;
})].join('\n');
const parsed = parseCSV(quarters);
assert.equal(parsed.sourceRows, 2400);
assert.equal(parsed.cadenceMinutes, 15);
assert.equal(parsed.rows.length, 600);
assert.ok(Math.abs(parsed.rows[0].load - 1.68) < 1e-10, 'quarter-hour energy is summed into hourly kWh');
assert.ok(Math.abs(parsed.rows[0].temperature - 20) < 1e-10, 'weather context is averaged within the hour');

const result = runExperiment(parsed.rows, false);
assert.deepEqual(result.split, { train: 383, validation: 96, test: 120 });
assert.equal(result.split.train + result.split.validation + result.split.test, parsed.rows.length - 1);
assert.equal(result.points.length, 120);
assert.ok(result.metrics.every(metric => Number.isFinite(metric.mae) && Number.isFinite(metric.rmse) && Number.isFinite(metric.r2)));
assert.ok(result.weights.every(weight => weight >= 0 && weight <= 1));
assert.ok(Math.abs(result.weights.reduce((sum, weight) => sum + weight, 0) - 1) < 1e-10);
assert.equal(result.points[0].timestamp, result.testStart);

const changedTestTarget = structuredClone(parsed.rows);
const firstTestIndex = parsed.rows.findIndex(row => row.timestamp === result.points[0].timestamp);
changedTestTarget[firstTestIndex].load += 30;
const rerun = runExperiment(changedTestTarget, false);
assert.equal(result.points[0].forecast, rerun.points[0].forecast, 'held-out targets do not affect their forecasts');
assert.deepEqual(result.weights, rerun.weights, 'held-out targets do not influence validation weight selection');

assert.throws(() => parseCSV(quarters.replace('2024-01-01T00:15', '2024-01-01T00:00')), /unique and ascending|complete quarter-hour/);
console.log('PASS: included data, quarter-hour aggregation, data quality, model split, deterministic validation blend, and held-out isolation.');
