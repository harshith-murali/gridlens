import { runBacktest, runForecast } from './engine.mjs';
import { cacheKey, readSaved, save } from './forecast-cache.mjs';

self.onmessage = async event => {
  const { kind = 'forecast', rows, includeContext } = event.data;
  const progress = value => self.postMessage({ type: 'progress', progress: value });
  try {
    // Same data and settings as an earlier visit: reuse the saved result.
    const key = cacheKey(kind, rows, includeContext);
    const saved = await readSaved(key);
    if (saved) {
      self.postMessage({ type: 'result', kind, result: saved, cached: true });
      return;
    }
    const result = kind === 'backtest' ? runBacktest(rows, includeContext, progress) : runForecast(rows, includeContext, progress);
    // Save before replying: the page closes this worker as soon as the result arrives.
    await save(key, result);
    self.postMessage({ type: 'result', kind, result, cached: false });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'The forecast could not be completed.' });
  }
};
