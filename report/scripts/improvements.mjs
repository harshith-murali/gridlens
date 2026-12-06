// Runs the real GridLens engine in its original and improved configurations on one
// dataset and records accuracy, range coverage (overall, by part of the day and by
// hour), chosen settings and run time. Every number in the report's comparison
// tables comes from the files this script writes.
//   node report/scripts/improvements.mjs household   (bundled data, weather/activity context on)
//   node report/scripts/improvements.mjs uci         (UCI household, load only)
import { readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_OPTIONS, ORIGINAL_OPTIONS, parseCSV, runBacktest, runForecast } from '../../lib/engine.mjs';

const name = process.argv[2] ?? 'household';
const file = { household: '../../public/data/household-hourly.csv', uci: '../data/uci-household-hourly-2007-2008.csv' }[name];
const rows = parseCSV(readFileSync(new URL(file, import.meta.url), 'utf8')).rows;
const includeContext = name === 'household';

const configurations = {
  original: ORIGINAL_OPTIONS,
  improvedOneMultiplier: { ...DEFAULT_OPTIONS, rangeBy: 'single' },
  improvedPerBlock: { ...DEFAULT_OPTIONS, rangeBy: 'block' },
  improved: DEFAULT_OPTIONS,
};

const hourOf = timestamp => Number(timestamp.slice(11, 13));
const out = { dataset: name, rows: rows.length, first: rows[0].timestamp, last: rows[rows.length - 1].timestamp, includeContext, node: process.version, runs: {} };
for (const [key, options] of Object.entries(configurations)) {
  const t0 = performance.now();
  const result = runForecast(rows, includeContext, () => {}, options);
  const seconds = (performance.now() - t0) / 1000;
  const byHour = Array.from({ length: 24 }, (_, hour) => {
    const points = result.points.filter(point => hourOf(point.timestamp) === hour);
    return points.filter(point => point.actual >= point.lower && point.actual <= point.upper).length / points.length;
  });
  out.runs[key] = {
    options: result.options,
    seconds,
    metrics: Object.fromEntries(result.metrics.map(m => [m.name, { mae: m.mae, rmse: m.rmse, r2: m.r2, mape: m.mape }])),
    weights: result.weights,
    blockWeights: result.blockWeights,
    settings: result.settings,
    tuning: result.tuning,
    modelSettings: result.modelSettings,
    range: {
      coverage: result.range.coverage,
      averageWidth: result.range.averageWidth,
      coverageByBlock: result.range.coverageByBlock,
      coverageByHour: byHour,
      hourMin: Math.min(...byHour),
      hourMax: Math.max(...byHour),
      hourRmsGapFromTarget: Math.sqrt(byHour.reduce((sum, value) => sum + (value - 0.9) ** 2, 0) / 24),
      multiplier: result.range.multiplier,
      blockMultipliers: result.range.blockMultipliers,
    },
    split: result.split,
    testStart: result.testStart,
  };
  console.log(name, key, seconds.toFixed(1) + ' s', 'mix MAE', result.metrics[4].mae.toFixed(4), 'coverage', (result.range.coverage * 100).toFixed(1),
    'hours', (Math.min(...byHour) * 100).toFixed(1) + '-' + (Math.max(...byHour) * 100).toFixed(1));
}
for (const [key, options] of Object.entries({ original: ORIGINAL_OPTIONS, improved: DEFAULT_OPTIONS })) {
  const t0 = performance.now();
  const check = runBacktest(rows, includeContext, () => {}, 4, 720, 2000, options);
  out[`rolling_${key}`] = { seconds: (performance.now() - t0) / 1000, ...check };
  console.log(name, 'rolling', key, out[`rolling_${key}`].seconds.toFixed(1) + ' s', check.folds.map(f => f.timeOfDayMix.toFixed(4)).join(' '));
}
writeFileSync(new URL(`../results/improvements-${name}.json`, import.meta.url), JSON.stringify(out, null, 1));
