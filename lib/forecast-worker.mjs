import { runExperiment } from './engine.mjs';

self.onmessage = event => {
  const { rows, includeContext } = event.data;
  try {
    const result = runExperiment(rows, includeContext, progress => self.postMessage({ type: 'progress', progress }));
    self.postMessage({ type: 'result', result });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'The experiment could not be completed.' });
  }
};
