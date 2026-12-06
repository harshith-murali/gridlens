// Runs the real GridLens engine on the bundled data with and without the weather/activity context
// (the app's "Use weather and activity readings" switch) and records metrics and run time.
//   node report/scripts/ablation.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { parseCSV, runForecast } from '../../lib/engine.mjs';
const rows = parseCSV(readFileSync(new URL('../../public/data/household-hourly.csv', import.meta.url), 'utf8')).rows;
const out = {};
for (const ctx of [true, false]) {
  const t0 = performance.now();
  const r = runForecast(rows, ctx);
  const seconds = (performance.now() - t0) / 1000;
  out[ctx ? 'withContext' : 'withoutContext'] = { seconds, coverage: r.range.coverage, width: r.range.averageWidth, multiplier: r.range.multiplier,
    metrics: Object.fromEntries(r.metrics.map(m => [m.name, { mae: m.mae, rmse: m.rmse, r2: m.r2, mape: m.mape }])) };
  console.log(ctx ? 'with context' : 'without context', seconds.toFixed(1) + ' s', r.metrics.map(m => `${m.name}: ${m.mae.toFixed(4)}/${m.rmse.toFixed(4)}/${m.r2.toFixed(4)}/${m.mape.toFixed(2)}`).join(' | '), 'cov', r.range.coverage.toFixed(4));
}
out.node = process.version;
writeFileSync(new URL('../results/ablation.json', import.meta.url), JSON.stringify(out, null, 1));
