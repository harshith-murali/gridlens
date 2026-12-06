import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applianceOptions, defaultTariff, energyPlan, parseCSV, planCost, rateKind, runBacktest, runForecast,
  seasonalSummary, solarProfile, summarizeRows,
} from '../lib/engine.mjs';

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

const result = runForecast(parsed.rows, false);
// 600 hours minus one week of history needed for the lag features.
assert.deepEqual(result.split, { train: 276, blend: 41, calibration: 28, test: 87 });
assert.equal(result.points.length, 87);
assert.equal(result.points[0].timestamp, result.testStart);
assert.ok(result.metrics.every(metric => Number.isFinite(metric.mae) && Number.isFinite(metric.rmse) && Number.isFinite(metric.r2)));
for (const weights of [result.weights, ...result.blockWeights]) {
  assert.ok(weights.every(weight => weight >= 0 && weight <= 1));
  assert.ok(Math.abs(weights.reduce((sum, weight) => sum + weight, 0) - 1) < 1e-10);
}
assert.ok(result.points.every(point => point.lower <= point.forecast && point.forecast <= point.upper), 'ranges surround each forecast');
assert.ok(result.range.coverage >= 0 && result.range.coverage <= 1);

// The plan covers the 24 hours straight after the last reading.
assert.equal(result.plan.length, 24);
assert.equal(result.plan[0].timestamp, '2024-01-26T00:00');
assert.equal(result.plan[23].timestamp, '2024-01-26T23:00');
assert.ok(result.plan.every(hour => hour.load >= 0 && hour.lower <= hour.load && hour.load <= hour.upper));

const changedTestTarget = structuredClone(parsed.rows);
const firstTestIndex = parsed.rows.findIndex(row => row.timestamp === result.points[0].timestamp);
changedTestTarget[firstTestIndex].load += 30;
const rerun = runForecast(changedTestTarget, false);
assert.equal(result.points[0].forecast, rerun.points[0].forecast, 'held-out targets do not affect their forecasts');
assert.deepEqual(result.blockWeights, rerun.blockWeights, 'held-out targets do not influence blend selection');
assert.equal(result.range.multiplier, rerun.range.multiplier, 'held-out targets do not influence range calibration');

// Cost and appliance timing.
const tariff = { ...defaultTariff };
assert.equal(rateKind(19, tariff), 'peak');
assert.equal(rateKind(12, tariff), 'offPeak');
assert.equal(rateKind(3, tariff), 'normal');
assert.equal(rateKind(23, { ...tariff, peakFrom: 22, peakTo: 2 }), 'peak', 'windows can wrap past midnight');
const flat = Array.from({ length: 24 }, (_, hour) => ({ timestamp: `2024-01-26T${String(hour).padStart(2, '0')}:00`, hour, load: 1 }));
const sunny = { perKw: flat.map(hour => hour.hour >= 10 && hour.hour < 14 ? 0.5 : 0) };
const hours = energyPlan(flat, sunny, 4);
const cost = planCost(hours, tariff);
assert.ok(Math.abs(cost.exportKwh - 4) < 1e-9, 'surplus solar is exported');
assert.ok(Math.abs(cost.solarUsed - 4) < 1e-9);
const washer = applianceOptions(hours, tariff, { kwh: 1, hours: 1 });
assert.ok(washer.best.hour >= 10 && washer.best.hour < 14, 'cheapest run uses surplus solar');
assert.ok(Math.abs(washer.best.cost - tariff.exportRate) < 1e-9, 'running on surplus solar only costs the lost export credit');
assert.equal(applianceOptions(hours, tariff, { kwh: 2, hours: 3 }).options.length, 22);

// Solar shape learned from included readings.
const solar = solarProfile(included.rows, result.plan.map(hour => hour.timestamp.replace('2024', '2025')));
assert.equal(solar.basis, 'nearby-months', 'sample January solar is recorded at a tenth of the normal scale, so the months either side are used');
assert.equal(solarProfile(included.rows, ['2025-07-01T00:00']).basis, 'same-month', 'sample solar readings stop in 2023, so the same month is used');
const sunnyDay = solar.perKw.reduce((sum, value) => sum + value, 0);
assert.ok(sunnyDay > 1.5 && sunnyDay < 7, 'a day of solar is a plausible number of kWh per kW of panels');
assert.ok(solar.perKw.every(value => value >= 0 && value <= 1.5));
assert.equal(solarProfile(parsed.rows, result.plan.map(hour => hour.timestamp)), null, 'no solar column means no solar plan');

const check = runBacktest(parsed.rows, false, () => {}, 2, 72, 250);
assert.equal(check.folds.length, 2);
assert.ok(Number.isFinite(check.average.timeOfDayMix));

assert.throws(() => parseCSV(quarters.replace('2024-01-01T00:15', '2024-01-01T00:00')), /unique and ascending|complete quarter-hour/);
console.log('PASS: data loading, quarter-hour aggregation, day-ahead split, blends, likely ranges, 24-hour plan, held-out isolation, cost, appliance timing, solar shape and rolling check.');
