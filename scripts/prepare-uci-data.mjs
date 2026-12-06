// Converts the public UCI "Individual household electric power consumption" dataset
// (Hebrail and Berard, 2006; CC BY 4.0; https://doi.org/10.24432/C58K54) into an
// hourly GridLens CSV for 1 January 2007 to 31 December 2008, a second household for
// testing GridLens. The source has one reading per minute of the average active power
// in kW; missing minutes are written as "?".
//
//   node scripts/prepare-uci-data.mjs <path to household_power_consumption.txt>
//
// Hourly energy (kWh) = mean of the valid one-minute kW readings x 1 hour, for every
// hour with at least 45 valid minutes. An hour with fewer valid minutes is filled with
// the value of the same hour one week earlier; every filled hour is listed in the
// summary file, so the report can say exactly how many there are.
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = process.argv[2];
if (!source) throw new Error('Pass the path of household_power_consumption.txt');
const output = resolve(root, 'report/data/uci-household-hourly-2007-2008.csv');
const summaryFile = resolve(root, 'report/results/uci-preparation.json');
const FIRST = Date.UTC(2007, 0, 1);
const HOURS = (Date.UTC(2009, 0, 1) - FIRST) / 3600000;
const MIN_MINUTES = 45;

const sums = new Float64Array(HOURS);
const valid = new Int32Array(HOURS);
let sourceMinutes = 0;
let missingMinutes = 0;
const lines = createInterface({ input: createReadStream(source), crlfDelay: Infinity });
let header = true;
for await (const line of lines) {
  if (header) { header = false; continue; }
  const [date, time, power] = line.split(';');
  const [day, month, year] = date.split('/').map(Number);
  const [hour] = time.split(':').map(Number);
  const slot = (Date.UTC(year, month - 1, day, hour) - FIRST) / 3600000;
  if (slot < 0 || slot >= HOURS) continue;
  sourceMinutes += 1;
  const kw = Number(power);
  if (power === '?' || power === '' || !Number.isFinite(kw)) { missingMinutes += 1; continue; }
  sums[slot] += kw;
  valid[slot] += 1;
}

const load = new Array(HOURS);
const filled = [];
const stamp = slot => new Date(FIRST + slot * 3600000).toISOString().slice(0, 16);
for (let slot = 0; slot < HOURS; slot += 1) {
  if (valid[slot] >= MIN_MINUTES) { load[slot] = sums[slot] / valid[slot]; continue; }
  let earlier = slot - 168;
  while (earlier >= 0 && valid[earlier] < MIN_MINUTES) earlier -= 168;
  if (earlier < 0) throw new Error(`No earlier week to fill ${stamp(slot)}`);
  load[slot] = load[earlier];
  filled.push({ timestamp: stamp(slot), validMinutes: valid[slot], copiedFrom: stamp(earlier) });
}

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, ['timestamp,load_kwh', ...load.map((value, slot) => `${stamp(slot)},${value.toFixed(4)}`)].join('\n') + '\n');
const summary = {
  source: 'UCI Machine Learning Repository, Individual household electric power consumption (Hebrail and Berard, 2006), CC BY 4.0, doi:10.24432/C58K54',
  period: `${stamp(0)} to ${stamp(HOURS - 1)}`,
  sourceMinutes,
  missingMinutes,
  hours: HOURS,
  minValidMinutesPerHour: MIN_MINUTES,
  partialHoursAveraged: Array.from(valid).filter(count => count >= MIN_MINUTES && count < 60).length,
  filledHours: filled.length,
  filled,
};
mkdirSync(dirname(summaryFile), { recursive: true });
writeFileSync(summaryFile, JSON.stringify(summary, null, 1));
console.log(`${HOURS} hourly rows written to ${output}; ${filled.length} hours filled from one week earlier; ${missingMinutes} of ${sourceMinutes} source minutes missing.`);
