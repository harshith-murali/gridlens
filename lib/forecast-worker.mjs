import { runBacktest, runForecast } from './engine.mjs';

self.onmessage = event => {
  const { kind = 'forecast', rows, includeContext } = event.data;
  const progress = value => self.postMessage({ type: 'progress', progress: value });
  try {
    const result = kind === 'backtest' ? runBacktest(rows, includeContext, progress) : runForecast(rows, includeContext, progress);
    self.postMessage({ type: 'result', kind, result });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'The forecast could not be completed.' });
  }
};
