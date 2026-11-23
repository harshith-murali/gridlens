import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'PV Short-Long Term Load Forecasting_2023_2024_15min.csv');
const output = resolve(root, 'public/data/household-hourly.csv');

function parseLine(line) {
  const fields = [];
  let value = '';
  let quote = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quote && line[i + 1] === '"') { value += '"'; i += 1; }
      else quote = !quote;
    } else if (char === ',' && !quote) { fields.push(value); value = ''; }
    else value += char;
  }
  fields.push(value);
  return fields;
}

const content = readFileSync(source, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
const header = parseLine(content.shift()).map(value => value.trim());
const index = Object.fromEntries(header.map((name, i) => [name, i]));
const number = (row, name) => row[index[name]] === '' ? null : Number(row[index[name]]);
const raw = content.map(line => {
  const fields = parseLine(line);
  const match = fields[index.Time].match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})$/);
  if (!match) throw new Error(`Unexpected source timestamp: ${fields[index.Time]}`);
  const [, month, day, year, hour, minute] = match;
  const timestamp = Date.UTC(+year, +month - 1, +day, +hour, +minute);
  return {
    timestamp,
    load: number(fields, 'household_load(kWh)'),
    temperature: number(fields, 'Temperature_C'),
    humidity: number(fields, 'Relative Humidity (%)'),
    occupancy: number(fields, 'Occupancy_index'),
    irradiance: number(fields, 'Irradiance (W/m2)'),
    pv: number(fields, 'generation(kWh)'),
  };
});

if (raw.length % 4) throw new Error('Source row count must form complete four-row hours.');
const average = values => {
  const observed = values.filter(value => value != null);
  return observed.length ? observed.reduce((sum, value) => sum + value, 0) / observed.length : null;
};
const formatNumber = value => value == null ? '' : Number(value.toFixed(6)).toString();
const rows = [];
for (let i = 0; i < raw.length; i += 4) {
  const block = raw.slice(i, i + 4);
  const hour = Math.floor(block[0].timestamp / 3600000) * 3600000;
  if (block.some((row, j) => row.timestamp !== hour + j * 900000)) throw new Error(`Incomplete hour at row ${i + 1}.`);
  const timestamp = new Date(hour).toISOString().slice(0, 16);
  rows.push([
    timestamp,
    formatNumber(block.reduce((sum, row) => sum + row.load, 0)),
    ...['temperature', 'humidity', 'occupancy', 'irradiance'].map(key => formatNumber(average(block.map(row => row[key])))),
    formatNumber(block.every(row => row.pv == null) ? null : block.reduce((sum, row) => sum + (row.pv ?? 0), 0)),
  ].join(','));
}

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, [
  'timestamp,load_kwh,temperature_c,relative_humidity_pct,occupancy_index,irradiance_wm2,pv_kwh',
  ...rows,
].join('\n') + '\n');
console.log(`Wrote ${rows.length.toLocaleString()} hourly readings to ${output}`);
