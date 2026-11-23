// Browser-local forecasting pipeline for the supplied 15-minute household data.
// The pipeline follows the paper's temporal split and three-model weighted blend.

const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

export function seeded(seed = 42) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function splitCSVLine(line) {
  const values = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        value += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      values.push(value.trim());
      value = '';
    } else {
      value += char;
    }
  }
  if (quoted) throw new Error('The CSV contains an unclosed quote.');
  values.push(value.trim());
  return values;
}

const headerKey = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');

function parseTimestamp(value, rowNumber) {
  const text = value.trim();
  // The bundled file stores Kolhapur wall time without a timezone. Keep that
  // local clock as the model timeline; the UI labels it IST.
  let match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (match) {
    const [, month, day, year, hour, minute] = match;
    return validWallTime(+year, +month, +day, +hour, +minute, rowNumber);
  }

  match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?(?:\.\d+)?)?$/);
  if (match) {
    const [, year, month, day, hour = '0', minute = '0'] = match;
    return validWallTime(+year, +month, +day, +hour, +minute, rowNumber);
  }

  const instant = Date.parse(text);
  if (!Number.isFinite(instant)) throw new Error(`Row ${rowNumber}: “${text}” is not a recognized timestamp.`);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant);
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return validWallTime(+fields.year, +fields.month, +fields.day, +fields.hour, +fields.minute, rowNumber);
}

function validWallTime(year, month, day, hour, minute, rowNumber) {
  const value = Date.UTC(year, month - 1, day, hour, minute);
  const date = new Date(value);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59) {
    throw new Error(`Row ${rowNumber}: timestamp is outside the calendar.`);
  }
  return value;
}

function findColumn(headers, candidates) {
  for (const candidate of candidates) {
    const index = headers.indexOf(headerKey(candidate));
    if (index >= 0) return index;
  }
  return -1;
}

function numeric(value, rowNumber, name, optional = false) {
  if (value === '' || value == null) return optional ? null : NaN;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Row ${rowNumber}: ${name} must be numeric.`);
  return parsed;
}

export function parseCSV(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim());
  if (lines.length < 601) throw new Error('Add at least 600 hourly readings (about 25 days).');
  if (lines.length > 140001) throw new Error('This browser app supports at most 140,000 source rows.');

  const headers = splitCSVLine(lines[0]).map(headerKey);
  const timeColumn = findColumn(headers, ['Time', 'timestamp', 'datetime', 'date']);
  const loadColumn = findColumn(headers, ['household_load(kWh)', 'load_kwh', 'demand_kwh', 'load']);
  if (timeColumn < 0 || loadColumn < 0) {
    throw new Error('Required columns: Time or timestamp, and household_load(kWh) or load_kwh.');
  }
  const columns = {
    temperature: findColumn(headers, ['Temperature_C', 'temperature_c', 'temperature']),
    humidity: findColumn(headers, ['Relative Humidity (%)', 'relative_humidity_pct', 'humidity_pct', 'humidity']),
    occupancy: findColumn(headers, ['Occupancy_index', 'occupancy_index', 'occupancy']),
    irradiance: findColumn(headers, ['Irradiance (W/m2)', 'irradiance_wm2', 'irradiance']),
    pv: findColumn(headers, ['generation(kWh)', 'pv_kwh', 'solar_kwh', 'generation']),
  };

  const sourceRows = [];
  for (let line = 1; line < lines.length; line += 1) {
    const fields = splitCSVLine(lines[line]);
    if (fields.length !== headers.length) throw new Error(`Row ${line + 1}: column count does not match the header.`);
    const timestamp = parseTimestamp(fields[timeColumn], line + 1);
    const load = numeric(fields[loadColumn], line + 1, 'load');
    if (!Number.isFinite(load)) throw new Error(`Row ${line + 1}: load is required.`);
    if (load < 0) throw new Error(`Row ${line + 1}: load cannot be negative.`);
    const row = { timestamp, load };
    for (const [name, index] of Object.entries(columns)) {
      row[name] = index < 0 ? null : numeric(fields[index], line + 1, name, true);
    }
    if (sourceRows.length) {
      const interval = timestamp - sourceRows[sourceRows.length - 1].timestamp;
      if (interval <= 0) throw new Error(`Row ${line + 1}: timestamps must be unique and ascending.`);
      if (sourceRows.length === 1 && interval !== 900000 && interval !== 3600000) {
        throw new Error('Use a complete 15-minute or hourly time series.');
      }
      const expected = sourceRows.length === 1 ? interval : sourceRows[1].timestamp - sourceRows[0].timestamp;
      if (interval !== expected) throw new Error(`Row ${line + 1}: the time series has a gap or a mixed interval.`);
    }
    sourceRows.push(row);
  }

  const cadenceMinutes = sourceRows[1].timestamp - sourceRows[0].timestamp === 900000 ? 15 : 60;
  const rows = cadenceMinutes === 15 ? aggregateQuarterHours(sourceRows) : sourceRows.map(row => ({ ...row, timestamp: isoWallTime(row.timestamp) }));
  if (rows.length < 600) throw new Error('At least 600 hourly readings are needed for a stable chronological evaluation.');
  if (rows.length > 35000) throw new Error('This browser model is sized for at most 35,000 hourly readings.');
  return { rows, sourceRows: sourceRows.length, cadenceMinutes };
}

function aggregateQuarterHours(sourceRows) {
  if (sourceRows.length % 4 !== 0) throw new Error('The 15-minute data must contain four readings for every hour.');
  const fieldsToAverage = ['temperature', 'humidity', 'occupancy', 'irradiance'];
  const rows = [];
  for (let i = 0; i < sourceRows.length; i += 4) {
    const group = sourceRows.slice(i, i + 4);
    const hour = Math.floor(group[0].timestamp / 3600000) * 3600000;
    if (group[0].timestamp !== hour || group.some((row, j) => row.timestamp !== hour + j * 900000)) {
      throw new Error(`The readings around ${isoWallTime(hour)} do not form a complete quarter-hour set.`);
    }
    const row = {
      timestamp: isoWallTime(hour),
      load: group.reduce((sum, item) => sum + item.load, 0),
      pv: group.every(item => item.pv == null) ? null : group.reduce((sum, item) => sum + (item.pv ?? 0), 0),
    };
    for (const field of fieldsToAverage) {
      const values = group.map(item => item[field]).filter(value => value != null);
      row[field] = values.length ? mean(values) : null;
    }
    rows.push(row);
  }
  return rows;
}

function isoWallTime(timestamp) {
  return new Date(timestamp).toISOString().slice(0, 16);
}

const numericFeatures = ['temperature', 'humidity', 'occupancy', 'irradiance', 'pv'];

function featureVector(rows, index, includeContext) {
  const timestamp = index < rows.length
    ? Date.parse(`${rows[index].timestamp}:00Z`)
    : Date.parse(`${rows[rows.length - 1].timestamp}:00Z`) + 3600000;
  const date = new Date(timestamp);
  const hour = date.getUTCHours();
  const weekday = date.getUTCDay();
  const dayOfYear = Math.floor((timestamp - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000) + 1;
  const month = date.getUTCMonth() + 1;
  const vector = [
    Math.sin(2 * Math.PI * hour / 24), Math.cos(2 * Math.PI * hour / 24),
    Math.sin(2 * Math.PI * weekday / 7), Math.cos(2 * Math.PI * weekday / 7),
    Math.sin(2 * Math.PI * month / 12), Math.cos(2 * Math.PI * month / 12),
    Math.sin(2 * Math.PI * dayOfYear / 365.25), Math.cos(2 * Math.PI * dayOfYear / 365.25),
    date.getUTCFullYear(), weekday === 0 || weekday === 6 ? 1 : 0,
  ];
  if (includeContext) {
    const previous = rows[Math.min(index - 1, rows.length - 1)];
    for (const name of numericFeatures) {
      const value = previous?.[name] ?? null;
      vector.push(value, value == null ? 1 : 0);
    }
  }
  return vector;
}

function solve(matrix, vector) {
  const n = vector.length;
  const augmented = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(augmented[row][col]) > Math.abs(augmented[pivot][col])) pivot = row;
    }
    [augmented[col], augmented[pivot]] = [augmented[pivot], augmented[col]];
    const divisor = augmented[col][col] || 1e-12;
    for (let j = col; j <= n; j += 1) augmented[col][j] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const scale = augmented[row][col];
      for (let j = col; j <= n; j += 1) augmented[row][j] -= scale * augmented[col][j];
    }
  }
  return augmented.map(row => row[n]);
}

function fitLinear(X, y) {
  const dimensions = X[0].length;
  const centers = Array.from({ length: dimensions }, (_, j) => mean(X.map(row => row[j])));
  const scales = centers.map((center, j) => Math.sqrt(mean(X.map(row => (row[j] - center) ** 2))) || 1);
  const design = X.map(row => [1, ...row.map((value, j) => (value - centers[j]) / scales[j])]);
  const gram = Array.from({ length: dimensions + 1 }, () => Array(dimensions + 1).fill(0));
  const rhs = Array(dimensions + 1).fill(0);
  for (let i = 0; i < design.length; i += 1) {
    const row = design[i];
    for (let j = 0; j < row.length; j += 1) {
      rhs[j] += row[j] * y[i];
      for (let k = 0; k < row.length; k += 1) gram[j][k] += row[j] * row[k];
    }
  }
  // A small stabilizer keeps calendar harmonics numerically well conditioned.
  for (let j = 1; j < gram.length; j += 1) gram[j][j] += 1e-4;
  const weights = solve(gram, rhs);
  return row => {
    let prediction = weights[0];
    for (let j = 0; j < dimensions; j += 1) prediction += ((row[j] - centers[j]) / scales[j]) * weights[j + 1];
    return prediction;
  };
}

function quantile(sorted, fraction) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * (sorted.length - 1)))];
}

function median(values) {
  if (!values.length) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function makeBins(X, binCount = 16) {
  const dimensions = X[0].length;
  const thresholds = Array.from({ length: dimensions }, (_, feature) => {
    const sorted = X.map(row => row[feature]).sort((a, b) => a - b);
    const values = [];
    for (let bin = 1; bin < binCount; bin += 1) values.push(quantile(sorted, bin / binCount));
    return values;
  });
  const bins = thresholds.map((cuts, feature) => {
    const column = new Uint8Array(X.length);
    for (let row = 0; row < X.length; row += 1) {
      let bin = 0;
      while (bin < cuts.length && X[row][feature] > cuts[bin]) bin += 1;
      column[row] = bin;
    }
    return column;
  });
  return { bins, thresholds, binCount };
}

function buildTree(binned, targets, indices, random, options) {
  const { maxDepth, minLeaf, featureCount, binCount } = options;
  const featureTotal = binned.length;
  const parentSum = indices.reduce((sum, index) => sum + targets[index], 0);
  const leafValue = parentSum / indices.length;
  if (maxDepth === 0 || indices.length < minLeaf * 2) return { value: leafValue };

  const features = Array.from({ length: featureTotal }, (_, i) => i);
  if (featureCount < featureTotal) {
    for (let i = 0; i < featureCount; i += 1) {
      const j = i + Math.floor(random() * (featureTotal - i));
      [features[i], features[j]] = [features[j], features[i]];
    }
    features.length = featureCount;
  }

  let bestFeature = -1;
  let bestThreshold = -1;
  let bestLoss = Infinity;
  for (const feature of features) {
    const counts = new Int32Array(binCount);
    const sums = new Float64Array(binCount);
    const squares = new Float64Array(binCount);
    const column = binned[feature];
    for (const index of indices) {
      const bin = column[index];
      const target = targets[index];
      counts[bin] += 1;
      sums[bin] += target;
      squares[bin] += target * target;
    }
    let leftCount = 0;
    let leftSum = 0;
    let leftSquares = 0;
    const totalSum = sums.reduce((sum, value) => sum + value, 0);
    const totalSquares = squares.reduce((sum, value) => sum + value, 0);
    for (let threshold = 0; threshold < binCount - 1; threshold += 1) {
      leftCount += counts[threshold];
      leftSum += sums[threshold];
      leftSquares += squares[threshold];
      const rightCount = indices.length - leftCount;
      if (leftCount < minLeaf || rightCount < minLeaf) continue;
      const rightSum = totalSum - leftSum;
      const rightSquares = totalSquares - leftSquares;
      const loss = leftSquares - leftSum * leftSum / leftCount + rightSquares - rightSum * rightSum / rightCount;
      if (loss < bestLoss) {
        bestLoss = loss;
        bestFeature = feature;
        bestThreshold = threshold;
      }
    }
  }
  if (bestFeature < 0) return { value: leafValue };
  const left = [];
  const right = [];
  const column = binned[bestFeature];
  for (const index of indices) (column[index] <= bestThreshold ? left : right).push(index);
  if (!left.length || !right.length) return { value: leafValue };
  return {
    feature: bestFeature,
    threshold: bestThreshold,
    left: buildTree(binned, targets, left, random, { ...options, maxDepth: maxDepth - 1 }),
    right: buildTree(binned, targets, right, random, { ...options, maxDepth: maxDepth - 1 }),
  };
}

function predictTree(tree, row) {
  let node = tree;
  while (node.value == null) node = row[node.feature] <= node.threshold ? node.left : node.right;
  return node.value;
}

function fitForest(binned, y, random, progress) {
  const trees = [];
  const n = y.length;
  const options = { maxDepth: 12, minLeaf: 6, featureCount: binned.bins.length, binCount: binned.binCount };
  for (let tree = 0; tree < 100; tree += 1) {
    const sample = Array.from({ length: n }, () => Math.floor(random() * n));
    trees.push(buildTree(binned.bins, y, sample, random, options));
    if (tree % 10 === 9) progress?.({ stage: 'Random Forest', done: tree + 1, total: 100 });
  }
  return row => mean(trees.map(tree => predictTree(tree, row)));
}

function fitBoosting(binned, y, progress) {
  const learningRate = 0.3;
  const base = mean(y);
  const fitted = new Float64Array(y.length).fill(base);
  const trees = [];
  const indices = Array.from({ length: y.length }, (_, i) => i);
  const trainingRows = Array.from({ length: y.length }, (_, i) => binned.bins.map(column => column[i]));
  const options = { maxDepth: 6, minLeaf: 6, featureCount: binned.bins.length, binCount: binned.binCount };
  for (let iteration = 0; iteration < 100; iteration += 1) {
    const residual = y.map((actual, i) => actual - fitted[i]);
    const tree = buildTree(binned.bins, residual, indices, seeded(9000 + iteration), options);
    trees.push(tree);
    for (let i = 0; i < fitted.length; i += 1) fitted[i] += learningRate * predictTree(tree, trainingRows[i]);
    if (iteration % 10 === 9) progress?.({ stage: 'XGBoost-style boosting', done: iteration + 1, total: 100 });
  }
  return row => base + learningRate * trees.reduce((sum, tree) => sum + predictTree(tree, row), 0);
}

function score(actual, predicted) {
  const errors = actual.map((value, i) => value - predicted[i]);
  const absolute = errors.map(Math.abs);
  const mae = mean(absolute);
  const rmse = Math.sqrt(mean(errors.map(error => error * error)));
  const actualMean = mean(actual);
  const total = actual.reduce((sum, value) => sum + (value - actualMean) ** 2, 0);
  const residual = errors.reduce((sum, error) => sum + error * error, 0);
  const nonzero = actual.map((value, i) => ({ value, i })).filter(item => Math.abs(item.value) > 1e-9);
  const mape = nonzero.length ? mean(nonzero.map(item => Math.abs(errors[item.i] / item.value))) * 100 : null;
  return { mae, rmse, r2: total ? 1 - residual / total : null, mape, mapeExcluded: actual.length - nonzero.length };
}

function chooseWeights(actual, linear, forest, boosting) {
  let best = { rmse: Infinity, weights: [1, 0, 0] };
  // Dense, deterministic search over nonnegative weights that sum to one.
  const steps = 50;
  for (let i = 0; i <= steps; i += 1) {
    for (let j = 0; j <= steps - i; j += 1) {
      const weights = [i / steps, j / steps, (steps - i - j) / steps];
      let squaredError = 0;
      for (let row = 0; row < actual.length; row += 1) {
        const prediction = Math.max(0, weights[0] * linear[row] + weights[1] * forest[row] + weights[2] * boosting[row]);
        squaredError += (actual[row] - prediction) ** 2;
      }
      const rmse = Math.sqrt(squaredError / actual.length);
      if (rmse < best.rmse) best = { rmse, weights };
    }
  }
  return best.weights;
}

function averageForecast(predictions, weights) {
  return predictions[0].map((_, i) => Math.max(0, predictions.reduce((sum, model, modelIndex) => sum + model[i] * weights[modelIndex], 0)));
}

export function runExperiment(rows, includeContext = true, progress = () => {}) {
  if (rows.length < 600) throw new Error('Load at least 600 hourly observations before running the experiment.');
  const samples = [];
  for (let i = 1; i < rows.length; i += 1) samples.push({ index: i, x: featureVector(rows, i, includeContext), y: rows[i].load });
  const testStart = Math.floor(samples.length * 0.8);
  const trainingCut = Math.floor(testStart * 0.8);
  const train = samples.slice(0, trainingCut);
  const validation = samples.slice(trainingCut, testStart);
  const test = samples.slice(testStart);
  const yTrain = train.map(sample => sample.y);
  const yValidation = validation.map(sample => sample.y);
  const yTest = test.map(sample => sample.y);
  const medians = train[0].x.map((_, feature) => median(train.map(sample => sample.x[feature]).filter(Number.isFinite)));
  const impute = row => row.map((value, feature) => Number.isFinite(value) ? value : medians[feature]);
  const xTrain = train.map(sample => impute(sample.x));
  const xValidation = validation.map(sample => impute(sample.x));
  const xTest = test.map(sample => impute(sample.x));

  progress({ stage: 'Linear Regression', done: 0, total: 1 });
  const linear = fitLinear(xTrain, yTrain);
  const linearValidation = xValidation.map(row => linear(row));
  const linearTest = xTest.map(row => linear(row));

  progress({ stage: 'Preparing tree features', done: 0, total: 1 });
  const binnedTrain = makeBins(xTrain);
  const binRows = X => binnedTrain.bins.map((_, feature) => {
    const cuts = binnedTrain.thresholds[feature];
    const column = new Uint8Array(X.length);
    for (let i = 0; i < X.length; i += 1) {
      let bin = 0;
      while (bin < cuts.length && X[i][feature] > cuts[bin]) bin += 1;
      column[i] = bin;
    }
    return column;
  });
  const trainBins = binnedTrain.bins;
  const validationBins = binRows(xValidation);
  const testBins = binRows(xTest);
  const validationBinRows = Array.from({ length: xValidation.length }, (_, i) => validationBins.map(column => column[i]));
  const testBinRows = Array.from({ length: xTest.length }, (_, i) => testBins.map(column => column[i]));

  progress({ stage: 'Random Forest', done: 0, total: 100 });
  const forest = fitForest({ bins: trainBins, binCount: binnedTrain.binCount }, yTrain, seeded(42), event => progress(event));
  // Rows are built once so validation, holdout evaluation and blending align.
  const forestPredict = forest;
  const forestValPred = validationBinRows.map(row => forestPredict(row));
  const forestTestPred = testBinRows.map(row => forestPredict(row));

  progress({ stage: 'XGBoost-style boosting', done: 0, total: 100 });
  const boosting = fitBoosting({ bins: trainBins, binCount: binnedTrain.binCount }, yTrain, event => progress(event));
  const boostingValidation = validationBinRows.map(row => boosting(row));
  const boostingTest = testBinRows.map(row => boosting(row));
  const weights = chooseWeights(yValidation, linearValidation, forestValPred, boostingValidation);
  const hybridValidation = averageForecast([linearValidation, forestValPred, boostingValidation], weights);
  const modelPredictions = [linearTest, forestTestPred, boostingTest, averageForecast([linearTest, forestTestPred, boostingTest], weights)];
  const names = ['Linear Regression', 'Random Forest', 'XGBoost-style boosting', 'Weighted ensemble'];
  const metrics = names.map((name, index) => ({ name, ...score(yTest, modelPredictions[index]) }));
  const previousHour = test.map(sample => rows[sample.index - 1].load);
  const yesterday = test.map(sample => rows[Math.max(0, sample.index - 24)].load);
  metrics.push({ name: 'Previous hour baseline', ...score(yTest, previousHour) });
  metrics.push({ name: 'Same hour yesterday', ...score(yTest, yesterday) });

  const points = test.map((sample, i) => ({
    timestamp: rows[sample.index].timestamp,
    actual: sample.y,
    linear: modelPredictions[0][i],
    forest: modelPredictions[1][i],
    boosting: modelPredictions[2][i],
    forecast: modelPredictions[3][i],
  }));
  const nextX = impute(featureVector(rows, rows.length, includeContext));
  const nextBins = binnedTrain.bins.map((_, feature) => {
    const cuts = binnedTrain.thresholds[feature];
    let bin = 0;
    while (bin < cuts.length && nextX[feature] > cuts[bin]) bin += 1;
    return bin;
  });
  const nextModels = [linear(nextX), forest(nextBins), boosting(nextBins)];
  const nextHour = Math.max(0, nextModels.reduce((sum, prediction, i) => sum + prediction * weights[i], 0));
  const last = Date.parse(`${rows[rows.length - 1].timestamp}:00Z`) + 3600000;
  progress({ stage: 'Complete', done: 1, total: 1 });

  return {
    metrics,
    points,
    weights,
    nextHour,
    nextTimestamp: isoWallTime(last),
    includeContext,
    split: { train: train.length, validation: validation.length, test: test.length },
    trainEnd: rows[train[train.length - 1].index].timestamp,
    validationStart: rows[validation[0].index].timestamp,
    testStart: rows[test[0].index].timestamp,
    validationRmse: Math.sqrt(mean(hybridValidation.map((prediction, i) => (prediction - yValidation[i]) ** 2))),
    modelSettings: {
      linear: 'standardized least-squares regression',
      randomForest: '100 bootstrap trees, histogram splits, depth cap 12',
      boosting: '100 depth-6 histogram trees, learning rate 0.30',
      weightSearch: 'Nonnegative simplex grid, 0.02 increments, validation RMSE objective',
    },
  };
}

export function summarizeRows(rows) {
  const missing = Object.fromEntries(numericFeatures.map(name => [name, rows.filter(row => row[name] == null).length]));
  return {
    count: rows.length,
    first: rows[0]?.timestamp,
    last: rows[rows.length - 1]?.timestamp,
    missing,
    minLoad: Math.min(...rows.map(row => row.load)),
    maxLoad: Math.max(...rows.map(row => row.load)),
    meanLoad: mean(rows.map(row => row.load)),
  };
}

export function seasonalSummary(rows) {
  const hours = Array.from({ length: 24 }, () => ({ sum: 0, count: 0 }));
  const weekdays = Array.from({ length: 7 }, () => ({ sum: 0, count: 0 }));
  const months = Array.from({ length: 12 }, () => ({ sum: 0, count: 0 }));
  const dayTypes = [{ sum: 0, count: 0 }, { sum: 0, count: 0 }];
  for (const row of rows) {
    const date = new Date(`${row.timestamp}:00Z`);
    const hour = hours[date.getUTCHours()];
    hour.sum += row.load; hour.count += 1;
    const day = date.getUTCDay();
    weekdays[day].sum += row.load; weekdays[day].count += 1;
    const month = months[date.getUTCMonth()];
    month.sum += row.load; month.count += 1;
    const dayType = day === 0 || day === 6 ? 1 : 0;
    dayTypes[dayType].sum += row.load; dayTypes[dayType].count += 1;
  }
  const averages = group => group.map(item => item.count ? item.sum / item.count : 0);
  return { hours: averages(hours), weekdays: averages(weekdays), months: averages(months), dayTypes: averages(dayTypes) };
}
