// Browser-local day-ahead forecasting for household electricity use.
// Three methods are blended per part of the day, with calibrated likely ranges,
// plus solar, tariff and appliance-timing helpers used by the planner.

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
const HOUR = 3600000;
const DAY_LAG = 24;
const WEEK_LAG = 168;
const toMs = stamp => Date.parse(`${stamp}:00Z`);
const hourOf = stamp => new Date(toMs(stamp)).getUTCHours();

// Six four-hour parts of the day. Each gets its own blend of the three methods.
export const timeBlocks = [
  { from: 0, to: 4, label: 'Night' },
  { from: 4, to: 8, label: 'Early morning' },
  { from: 8, to: 12, label: 'Morning' },
  { from: 12, to: 16, label: 'Afternoon' },
  { from: 16, to: 20, label: 'Evening' },
  { from: 20, to: 24, label: 'Late evening' },
];
const blockOf = hour => Math.floor(hour / 4);

function calendarFeatures(timestamp) {
  const date = new Date(timestamp);
  const hour = date.getUTCHours();
  const weekday = date.getUTCDay();
  const dayOfYear = Math.floor((timestamp - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000) + 1;
  const month = date.getUTCMonth() + 1;
  return [
    Math.sin(2 * Math.PI * hour / 24), Math.cos(2 * Math.PI * hour / 24),
    Math.sin(2 * Math.PI * weekday / 7), Math.cos(2 * Math.PI * weekday / 7),
    Math.sin(2 * Math.PI * month / 12), Math.cos(2 * Math.PI * month / 12),
    Math.sin(2 * Math.PI * dayOfYear / 365.25), Math.cos(2 * Math.PI * dayOfYear / 365.25),
    date.getUTCFullYear(), weekday === 0 || weekday === 6 ? 1 : 0,
  ];
}

// Predictors for hour `index` built only from readings at least 24 hours older,
// so one model can forecast every hour of the coming day in a single pass.
function dayAheadFeatures(rows, index, timestamp, includeContext) {
  const vector = calendarFeatures(timestamp);
  const sameHourYesterday = rows[index - DAY_LAG];
  let dailyTotal = 0;
  for (let k = index - 47; k <= index - DAY_LAG; k += 1) dailyTotal += rows[k].load;
  vector.push(sameHourYesterday.load, rows[index - 48].load, rows[index - WEEK_LAG].load, dailyTotal / 24);
  if (includeContext) {
    for (const name of numericFeatures) {
      const value = sameHourYesterday[name] ?? null;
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

function fitLinear(X, y, ridge = 1e-4) {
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
  // Ridge penalty on every weight except the intercept. The smallest candidate, 1e-4,
  // only keeps the calendar harmonics numerically well conditioned.
  for (let j = 1; j < gram.length; j += 1) gram[j][j] += ridge;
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

// Random Forest (Breiman, 2001): every tree learns from a bootstrap sample and every
// split tries only a random third of the features, so the trees differ more and
// their average is steadier. ORIGINAL_OPTIONS tries all features (plain bagging).
export const forestFeatureCount = total => Math.max(1, Math.round(total / 3));

function fitForest(binned, y, random, settings, progress) {
  const trees = [];
  const n = y.length;
  const options = { maxDepth: settings.maxDepth, minLeaf: 6, featureCount: settings.featureCount, binCount: binned.binCount };
  for (let tree = 0; tree < settings.trees; tree += 1) {
    const sample = Array.from({ length: n }, () => Math.floor(random() * n));
    trees.push(buildTree(binned.bins, y, sample, random, options));
    if (tree % 10 === 9) progress?.({ stage: 'Random Forest', done: tree + 1, total: settings.trees });
  }
  return row => mean(trees.map(tree => predictTree(tree, row)));
}

// Gradient boosting on squared error. Given a validation block it records the
// validation RMSE after every tree and keeps only the best number of trees.
function fitBoosting(binned, y, settings, progress, validation) {
  const { maxDepth, learningRate } = settings;
  const base = mean(y);
  const fitted = new Float64Array(y.length).fill(base);
  const trees = [];
  const indices = Array.from({ length: y.length }, (_, i) => i);
  const trainingRows = Array.from({ length: y.length }, (_, i) => binned.bins.map(column => column[i]));
  const options = { maxDepth, minLeaf: 6, featureCount: binned.bins.length, binCount: binned.binCount };
  const validFitted = validation ? new Float64Array(validation.y.length).fill(base) : null;
  let best = { trees: settings.trees, rmse: null };
  for (let iteration = 0; iteration < settings.trees; iteration += 1) {
    const residual = y.map((actual, i) => actual - fitted[i]);
    const tree = buildTree(binned.bins, residual, indices, seeded(9000 + iteration), options);
    trees.push(tree);
    for (let i = 0; i < fitted.length; i += 1) fitted[i] += learningRate * predictTree(tree, trainingRows[i]);
    if (validation) {
      let squared = 0;
      for (let i = 0; i < validFitted.length; i += 1) {
        validFitted[i] += learningRate * predictTree(tree, validation.bins[i]);
        squared += (validation.y[i] - validFitted[i]) ** 2;
      }
      const rmse = Math.sqrt(squared / validFitted.length);
      if (best.rmse == null || rmse < best.rmse) best = { trees: iteration + 1, rmse };
    }
    if (iteration % 10 === 9) progress?.({ stage: 'XGBoost-style boosting', done: iteration + 1, total: settings.trees });
  }
  const kept = trees.slice(0, best.trees);
  return { trees: best.trees, rmse: best.rmse, predict: row => base + learningRate * kept.reduce((sum, tree) => sum + predictTree(tree, row), 0) };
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

const blend = (models, weights) => Math.max(0, models[0] * weights[0] + models[1] * weights[1] + models[2] * weights[2]);
const column = (predictions, model) => predictions.map(models => models[model]);

function binRow(thresholds, row) {
  return thresholds.map((cuts, feature) => {
    let bin = 0;
    while (bin < cuts.length && row[feature] > cuts[bin]) bin += 1;
    return bin;
  });
}

// Settings used when nothing is tuned (and by ORIGINAL_OPTIONS).
const FIXED_SETTINGS = { ridge: 1e-4, forest: { maxDepth: 12, trees: 100 }, boosting: { maxDepth: 6, learningRate: 0.3, trees: 100 } };

// Candidate settings. Each method keeps the candidate with the lowest RMSE on the
// validation block (the hours right after the training block), never on test data.
export const TUNING_GRID = {
  ridge: [1e-4, 1, 10, 100],
  forestDepth: [8, 12, 16],
  boosting: [{ maxDepth: 4, learningRate: 0.1 }, { maxDepth: 4, learningRate: 0.3 }, { maxDepth: 6, learningRate: 0.1 }, { maxDepth: 6, learningRate: 0.3 }],
  maxBoostingTrees: 200,
};

function imputer(X) {
  const medians = X[0].map((_, feature) => median(X.map(row => row[feature]).filter(Number.isFinite)));
  return row => row.map((value, feature) => Number.isFinite(value) ? value : medians[feature]);
}

// Fits every candidate setting and keeps the one with the lowest validation RMSE
// (the first one wins a tie). Without validation data there is a single candidate.
function pickBest(candidates, fit, validationRmse) {
  let best = null;
  const tried = [];
  for (const candidate of candidates) {
    const fitted = fit(candidate);
    const rmse = validationRmse(fitted);
    tried.push({ ...candidate, ...(fitted.trees ? { trees: fitted.trees } : {}), rmse });
    if (!best || rmse < best.rmse) best = { candidate, fitted, rmse };
  }
  return { ...best, tried };
}

// Trains the three methods on one block of history and returns a predictor that
// gives [linear, forest, boosting] for a raw feature vector. With a validation
// block it first tunes each method on it; otherwise it uses `settings` as given.
function trainModels(X, y, progress, prefix = '', config = {}) {
  const { validation = null, forestFeatures = 'third', settings = FIXED_SETTINGS } = config;
  const impute = imputer(X);
  const filled = X.map(impute);
  const validX = validation?.X.map(impute);
  const rmseOn = inputs => model => validation ? Math.sqrt(mean(inputs.map((row, i) => (validation.y[i] - model(row)) ** 2))) : 0;

  progress({ stage: `${prefix}Linear Regression`, done: 0, total: 1 });
  const linear = pickBest((validation ? TUNING_GRID.ridge : [settings.ridge]).map(ridge => ({ ridge })),
    ({ ridge }) => fitLinear(filled, y, ridge), rmseOn(validX));

  progress({ stage: `${prefix}Preparing the tree methods`, done: 0, total: 1 });
  const binned = makeBins(filled);
  const validBins = validX?.map(row => binRow(binned.thresholds, row));
  const featureCount = forestFeatures === 'all' ? binned.bins.length : forestFeatureCount(binned.bins.length);
  const forest = pickBest((validation ? TUNING_GRID.forestDepth : [settings.forest.maxDepth]).map(maxDepth => ({ maxDepth })),
    ({ maxDepth }) => fitForest(binned, y, seeded(42), { maxDepth, trees: settings.forest.trees, featureCount },
      event => progress({ ...event, stage: `${prefix}Random Forest${validation ? `, trying depth ${maxDepth}` : ''}` })),
    rmseOn(validBins));

  const boosting = pickBest(validation ? TUNING_GRID.boosting : [settings.boosting],
    candidate => fitBoosting(binned, y, { ...candidate, trees: validation ? TUNING_GRID.maxBoostingTrees : candidate.trees },
      event => progress({ ...event, stage: `${prefix}Boosting${validation ? `, trying depth ${candidate.maxDepth} at rate ${candidate.learningRate}` : ''}` }),
      validation && { bins: validBins, y: validation.y }),
    fit => fit.rmse ?? 0);
  const tuning = validation ? { linear: linear.tried, forest: forest.tried, boosting: boosting.tried } : null;

  const chosen = {
    ridge: linear.candidate.ridge,
    forest: { maxDepth: forest.candidate.maxDepth, trees: settings.forest.trees },
    boosting: { maxDepth: boosting.candidate.maxDepth, learningRate: boosting.candidate.learningRate, trees: boosting.fitted.trees },
  };
  const predict = row => {
    const x = impute(row);
    const bins = binRow(binned.thresholds, x);
    return [linear.fitted(x), forest.fitted(bins), boosting.fitted.predict(bins)];
  };
  return { predict, settings: chosen, featureCount, featureTotal: binned.bins.length, tuning };
}

// Context columns that are empty in every row would only add features that never
// change, so a file without weather or activity readings is treated as load only.
const hasContext = rows => rows.some(row => numericFeatures.some(name => row[name] != null));

function buildSamples(rows, includeContext) {
  if (rows.length < 600) throw new Error('Load at least 600 hourly readings (about 25 days) before forecasting.');
  const samples = [];
  for (let index = WEEK_LAG; index < rows.length; index += 1) {
    const timestamp = toMs(rows[index].timestamp);
    samples.push({ index, hour: new Date(timestamp).getUTCHours(), x: dayAheadFeatures(rows, index, timestamp, includeContext), y: rows[index].load });
  }
  return samples;
}

// One blend for the whole day, plus a separate blend for each part of the day.
function chooseBlends(set, predictions) {
  const actual = set.map(sample => sample.y);
  const fixed = chooseWeights(actual, column(predictions, 0), column(predictions, 1), column(predictions, 2));
  const byBlock = timeBlocks.map((_, block) => {
    const members = set.map((sample, i) => i).filter(i => blockOf(set[i].hour) === block);
    if (members.length < 20) return fixed;
    const pick = model => members.map(i => predictions[i][model]);
    return chooseWeights(members.map(i => actual[i]), pick(0), pick(1), pick(2));
  });
  return { fixed, byBlock };
}

export const RANGE_LEVEL = 0.9;
// A part of the day needs at least this many calibration hours for its own range size.
const MIN_BLOCK_CALIBRATION = 30;
// Rolling per-hour ranges use that hour's errors on up to the previous 30 days,
// and fall back to the single multiplier when fewer than 20 are known yet.
export const RANGE_DAYS = 30;
const MIN_HOUR_HISTORY = 20;

// What the app runs: a true Random Forest, settings tuned on validation data, and
// ranges sized for each hour of the day from that hour's recent errors.
// rangeBy: 'single' (one multiplier), 'block' (one per part of the day) or 'hour'.
export const DEFAULT_OPTIONS = { forestFeatures: 'third', tune: true, rangeBy: 'hour' };
// The earlier configuration (bagged trees, fixed settings, one range multiplier),
// kept so the report can compare both on identical data.
export const ORIGINAL_OPTIONS = { forestFeatures: 'all', tune: false, rangeBy: 'single' };

// Split-conformal quantile: the ceil((n + 1) * level)-th smallest score.
function conformalQuantile(scores) {
  const sorted = [...scores].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.ceil((sorted.length + 1) * RANGE_LEVEL) - 1);
  return sorted[Math.max(0, rank)];
}

export function runForecast(rows, includeContext = true, progress = () => {}, options = DEFAULT_OPTIONS) {
  const { forestFeatures, tune, rangeBy } = { ...DEFAULT_OPTIONS, ...options };
  includeContext = includeContext && hasContext(rows);
  const samples = buildSamples(rows, includeContext);
  // Chronological split: learn 64% · tune and pick the blend 9.6% · calibrate ranges 6.4% · final test 20%.
  const testStart = Math.floor(samples.length * 0.8);
  const trainingCut = Math.floor(testStart * 0.8);
  const blendCut = trainingCut + Math.floor((testStart - trainingCut) * 0.6);
  const train = samples.slice(0, trainingCut);
  const blendSet = samples.slice(trainingCut, blendCut);
  const calibration = samples.slice(blendCut, testStart);
  const test = samples.slice(testStart);

  const validation = tune ? { X: blendSet.map(s => s.x), y: blendSet.map(s => s.y) } : null;
  const trained = trainModels(train.map(s => s.x), train.map(s => s.y), progress, '', { validation, forestFeatures });
  const predict = trained.predict;
  const blendPredictions = blendSet.map(sample => predict(sample.x));
  const calibrationPredictions = calibration.map(sample => predict(sample.x));
  const testPredictions = test.map(sample => predict(sample.x));
  const { fixed, byBlock } = chooseBlends(blendSet, blendPredictions);
  const adaptive = (models, hour) => blend(models, byBlock[blockOf(hour)]);

  // Single-multiplier ranges (the original method, and the fall-back): errors are
  // scaled by how hard each hour of the day is, then one multiplier (or one per part
  // of the day with rangeBy 'block') is calibrated on data the blend never saw.
  const blendErrors = blendSet.map((sample, i) => Math.abs(sample.y - adaptive(blendPredictions[i], sample.hour)));
  const typicalError = mean(blendErrors) || 1e-6;
  const hourScale = Array.from({ length: 24 }, (_, hour) => {
    const errors = blendErrors.filter((_, i) => blendSet[i].hour === hour);
    return (errors.reduce((sum, value) => sum + value, 0) + 10 * typicalError) / (errors.length + 10);
  });
  const scores = calibration.map((sample, i) => Math.abs(sample.y - adaptive(calibrationPredictions[i], sample.hour)) / hourScale[sample.hour]);
  const multiplier = conformalQuantile(scores);
  const blockMultipliers = timeBlocks.map((_, block) => {
    const own = scores.filter((_, i) => blockOf(calibration[i].hour) === block);
    return rangeBy === 'block' && own.length >= MIN_BLOCK_CALIBRATION ? conformalQuantile(own) : multiplier;
  });
  const blockRange = (value, hour) => {
    const width = blockMultipliers[blockOf(hour)] * hourScale[hour];
    return [Math.max(0, value - width), value + width];
  };

  // Out-of-sample errors of the day-ahead forecast by row index: the calibration
  // block, then the test block. The range of hour t uses only the errors at the same
  // hour on the previous RANGE_DAYS days (t - 24, t - 48, ...), so like every feature
  // it needs nothing newer than 24 hours before t.
  const knownError = new Map();
  calibration.forEach((sample, i) => knownError.set(sample.index, Math.abs(sample.y - adaptive(calibrationPredictions[i], sample.hour))));
  test.forEach((sample, i) => knownError.set(sample.index, Math.abs(sample.y - adaptive(testPredictions[i], sample.hour))));
  const recentErrors = index => {
    const errors = [];
    for (let day = 1; day <= RANGE_DAYS; day += 1) if (knownError.has(index - day * DAY_LAG)) errors.push(knownError.get(index - day * DAY_LAG));
    return errors;
  };
  const range = (value, hour, index) => {
    if (rangeBy !== 'hour') return blockRange(value, hour);
    const errors = recentErrors(index);
    if (errors.length < MIN_HOUR_HISTORY) return blockRange(value, hour);
    const width = conformalQuantile(errors);
    return [Math.max(0, value - width), value + width];
  };

  const yTest = test.map(sample => sample.y);
  const forecast = test.map((sample, i) => adaptive(testPredictions[i], sample.hour));
  const fixedForecast = testPredictions.map(models => blend(models, fixed));
  const ranges = test.map((sample, i) => range(forecast[i], sample.hour, sample.index));
  const metrics = [
    { name: 'Linear Regression', ...score(yTest, column(testPredictions, 0)) },
    { name: 'Random Forest', ...score(yTest, column(testPredictions, 1)) },
    { name: 'XGBoost-style boosting', ...score(yTest, column(testPredictions, 2)) },
    { name: 'Fixed mix', ...score(yTest, fixedForecast) },
    { name: 'Time-of-day mix', ...score(yTest, forecast) },
    { name: 'Same hour yesterday', ...score(yTest, test.map(sample => rows[sample.index - DAY_LAG].load)) },
    { name: 'Same hour last week', ...score(yTest, test.map(sample => rows[sample.index - WEEK_LAG].load)) },
  ];
  const hit = ranges.map(([low, high], i) => yTest[i] >= low && yTest[i] <= high);
  const inside = hit.filter(Boolean).length;
  const coverageByBlock = timeBlocks.map((_, block) => {
    const members = test.map((sample, i) => i).filter(i => blockOf(test[i].hour) === block);
    return members.length ? members.filter(i => hit[i]).length / members.length : null;
  });

  const points = test.map((sample, i) => ({
    timestamp: rows[sample.index].timestamp,
    actual: sample.y,
    linear: testPredictions[i][0],
    forest: testPredictions[i][1],
    boosting: testPredictions[i][2],
    fixed: fixedForecast[i],
    forecast: forecast[i],
    lower: ranges[i][0],
    upper: ranges[i][1],
  }));

  // Relearn from all history with the tuned settings and the same blends. The plan's
  // ranges use the latest out-of-sample errors at each hour (from the test block).
  const finalPredict = trainModels(samples.map(s => s.x), samples.map(s => s.y), progress, 'Learning from all your data · ',
    { forestFeatures, settings: trained.settings }).predict;
  const lastTime = toMs(rows[rows.length - 1].timestamp);
  const plan = Array.from({ length: 24 }, (_, step) => {
    const timestamp = lastTime + (step + 1) * HOUR;
    const hour = new Date(timestamp).getUTCHours();
    const value = adaptive(finalPredict(dayAheadFeatures(rows, rows.length + step, timestamp, includeContext)), hour);
    const [lower, upper] = range(value, hour, rows.length + step);
    return { timestamp: isoWallTime(timestamp), hour, load: value, lower, upper };
  });
  progress({ stage: 'Complete', done: 1, total: 1 });
  const tuned = tune ? ' (tuned on validation data)' : '';

  return {
    metrics,
    points,
    plan,
    weights: fixed,
    blockWeights: byBlock,
    includeContext,
    options: { forestFeatures, tune, rangeBy },
    settings: trained.settings,
    tuning: trained.tuning,
    range: {
      level: RANGE_LEVEL,
      coverage: inside / test.length,
      coverageByBlock,
      averageWidth: mean(ranges.map(([low, high]) => high - low)),
      multiplier,
      blockMultipliers,
      hourScale,
      days: RANGE_DAYS,
    },
    split: { train: train.length, blend: blendSet.length, calibration: calibration.length, test: test.length },
    trainEnd: rows[train[train.length - 1].index].timestamp,
    blendStart: rows[blendSet[0].index].timestamp,
    calibrationStart: rows[calibration[0].index].timestamp,
    testStart: rows[test[0].index].timestamp,
    modelSettings: {
      features: `Calendar, load 24 h / 48 h / 1 week earlier, previous-day average${includeContext ? ', weather and activity from 24 h earlier' : ''}`,
      linear: `standardized least-squares regression, ridge penalty ${trained.settings.ridge}${tuned}`,
      randomForest: `${trained.settings.forest.trees} bootstrap trees, ${trained.featureCount} of ${trained.featureTotal} features tried at each split, depth cap ${trained.settings.forest.maxDepth}${tuned}`,
      boosting: `${trained.settings.boosting.trees} depth-${trained.settings.boosting.maxDepth} histogram trees, learning rate ${trained.settings.boosting.learningRate.toFixed(2)}${tuned}`,
      blend: 'Nonnegative weights in 0.02 steps, lowest RMSE, chosen separately for six 4-hour parts of the day',
      ranges: rangeBy === 'hour'
        ? `${RANGE_LEVEL * 100}% conformal ranges sized for each hour of the day from that hour's errors on the previous ${RANGE_DAYS} days`
        : `${RANGE_LEVEL * 100}% split-conformal ranges scaled by hour-of-day difficulty, ${rangeBy === 'block' ? 'one multiplier for each 4-hour part of the day' : 'one multiplier for the whole day'}`,
    },
  };
}

// Rolling check: retrain from scratch at several points in time and test each
// on the month that follows, to see whether accuracy holds across seasons.
export function runBacktest(rows, includeContext = true, progress = () => {}, folds = 4, foldHours = 720, minHistory = 2000, options = DEFAULT_OPTIONS) {
  const { forestFeatures, tune } = { ...DEFAULT_OPTIONS, ...options };
  includeContext = includeContext && hasContext(rows);
  const samples = buildSamples(rows, includeContext);
  const available = Math.floor((samples.length - minHistory) / foldHours);
  const count = Math.min(folds, available);
  if (count < 1) throw new Error('The rolling check needs at least about four months of readings.');
  const results = [];
  for (let fold = 0; fold < count; fold += 1) {
    const start = samples.length - (count - fold) * foldHours;
    const history = samples.slice(0, start);
    const cut = Math.floor(history.length * 0.85);
    const train = history.slice(0, cut);
    const blendSet = history.slice(cut);
    const test = samples.slice(start, start + foldHours);
    const validation = tune ? { X: blendSet.map(s => s.x), y: blendSet.map(s => s.y) } : null;
    const { predict, settings } = trainModels(train.map(s => s.x), train.map(s => s.y), progress, `Check ${fold + 1} of ${count} · `, { validation, forestFeatures });
    const blendPredictions = blendSet.map(sample => predict(sample.x));
    const { fixed, byBlock } = chooseBlends(blendSet, blendPredictions);
    const predictions = test.map(sample => predict(sample.x));
    const yTest = test.map(sample => sample.y);
    results.push({
      start: rows[test[0].index].timestamp,
      end: rows[test[test.length - 1].index].timestamp,
      timeOfDayMix: score(yTest, test.map((sample, i) => blend(predictions[i], byBlock[blockOf(sample.hour)]))).mae,
      fixedMix: score(yTest, predictions.map(models => blend(models, fixed))).mae,
      sameHourYesterday: score(yTest, test.map(sample => rows[sample.index - DAY_LAG].load)).mae,
      sameHourLastWeek: score(yTest, test.map(sample => rows[sample.index - WEEK_LAG].load)).mae,
      settings,
    });
  }
  progress({ stage: 'Complete', done: 1, total: 1 });
  const average = key => mean(results.map(result => result[key]));
  return { folds: results, average: { timeOfDayMix: average('timeOfDayMix'), fixedMix: average('fixedMix'), sameHourYesterday: average('sameHourYesterday'), sameHourLastWeek: average('sameHourLastWeek') } };
}

// ---------- Solar, cost and appliance timing (pure, used live by the UI) ----------

// Drops stretches where the panels were clearly not running at their normal size
// (for example before an extension was commissioned). A day is kept when the
// median daily peak of the 15 days around it reaches 20% of the system's size; the
// median ignores the odd cloudy day but reacts to a lasting change of level.
function usableSolarRows(withSolar, referenceKw) {
  const days = new Map();
  for (const row of withSolar) {
    const day = row.timestamp.slice(0, 10);
    days.set(day, Math.max(days.get(day) ?? 0, row.pv));
  }
  const peaks = [...days.values()];
  const usable = new Set([...days.keys()].filter((_, i) => median(peaks.slice(Math.max(0, i - 7), i + 8)) >= 0.2 * referenceKw));
  return withSolar.filter(row => usable.has(row.timestamp.slice(0, 10)));
}

// Learns the *shape* of a solar day from the readings, per kW of panels, so any
// system size can be planned. Uses the last two weeks if solar readings are
// recent, otherwise the same calendar month from earlier readings, or the months
// either side of it when that month has no usable readings.
export function solarProfile(rows, planTimestamps) {
  const withSolar = rows.filter(row => row.pv != null);
  if (withSolar.length < 24 * 7) return null;
  const positives = withSolar.map(row => row.pv).filter(value => value > 0).sort((a, b) => a - b);
  if (!positives.length) return null;
  const referenceKw = quantile(positives, 0.99) || 1;
  const lastSolar = toMs(withSolar[withSolar.length - 1].timestamp);
  const lastRow = toMs(rows[rows.length - 1].timestamp);
  const targetMonth = new Date(toMs(planTimestamps[0])).getUTCMonth();
  const usable = usableSolarRows(withSolar, referenceKw);
  const monthsFromTarget = row => {
    const gap = Math.abs(new Date(toMs(row.timestamp)).getUTCMonth() - targetMonth);
    return Math.min(gap, 12 - gap);
  };
  const enough = 24 * 7;
  let basis = 'recent';
  let chosen = lastRow - lastSolar <= 7 * 24 * HOUR ? usable.filter(row => toMs(row.timestamp) > lastSolar - 14 * 24 * HOUR) : [];
  if (chosen.length < enough) { basis = 'same-month'; chosen = usable.filter(row => monthsFromTarget(row) === 0); }
  if (chosen.length < enough) { basis = 'nearby-months'; chosen = usable.filter(row => monthsFromTarget(row) <= 1); }
  if (chosen.length < enough) { basis = 'all-readings'; chosen = usable.length >= enough ? usable : withSolar; }
  const sums = Array(24).fill(0);
  const counts = Array(24).fill(0);
  for (const row of chosen) {
    const hour = hourOf(row.timestamp);
    sums[hour] += row.pv;
    counts[hour] += 1;
  }
  const perKwByHour = sums.map((sum, hour) => counts[hour] ? sum / counts[hour] / referenceKw : 0);
  return {
    perKw: planTimestamps.map(stamp => perKwByHour[hourOf(stamp)]),
    basis,
    month: targetMonth,
    referenceKw,
    lastSolar: withSolar[withSolar.length - 1].timestamp,
  };
}

export const defaultTariff = { normal: 8, peak: 10, peakFrom: 18, peakTo: 22, offPeak: 6.5, offFrom: 9, offTo: 17, exportRate: 3 };

const within = (hour, from, to) => from === to ? false : from < to ? hour >= from && hour < to : hour >= from || hour < to;

export function rateKind(hour, tariff) {
  if (within(hour, tariff.peakFrom, tariff.peakTo)) return 'peak';
  if (within(hour, tariff.offFrom, tariff.offTo)) return 'offPeak';
  return 'normal';
}

export const rateAt = (hour, tariff) => tariff[rateKind(hour, tariff)];

function settle(hour, load, solar) {
  return { ...hour, load, solar, grid: Math.max(0, load - solar), exported: Math.max(0, solar - load) };
}

export function energyPlan(plan, solar, systemKw) {
  return plan.map((hour, i) => settle(hour, hour.load, solar ? solar.perKw[i] * systemKw : 0));
}

export function planCost(hours, tariff) {
  let total = 0; let gridKwh = 0; let exportKwh = 0; let solarUsed = 0; let withoutSolar = 0;
  for (const hour of hours) {
    const rate = rateAt(hour.hour, tariff);
    total += hour.grid * rate - hour.exported * tariff.exportRate;
    withoutSolar += hour.load * rate;
    gridKwh += hour.grid;
    exportKwh += hour.exported;
    solarUsed += hour.load - hour.grid;
  }
  return { total, gridKwh, exportKwh, solarUsed, withoutSolar, solarSaving: withoutSolar - total };
}

// Cost of adding an appliance run at every possible start hour in the plan.
export function applianceOptions(hours, tariff, appliance) {
  const duration = Math.max(1, Math.min(12, Math.round(appliance.hours)));
  const perHour = appliance.kwh / duration;
  const baseline = planCost(hours, tariff).total;
  const options = [];
  for (let start = 0; start + duration <= hours.length; start += 1) {
    const shifted = hours.map((hour, i) => i >= start && i < start + duration ? settle(hour, hour.load + perHour, hour.solar) : hour);
    options.push({ start, timestamp: hours[start].timestamp, hour: hours[start].hour, cost: planCost(shifted, tariff).total - baseline });
  }
  const ranked = [...options].sort((a, b) => a.cost - b.cost);
  return { options, best: ranked[0], worst: ranked[ranked.length - 1], first: options[0] };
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

// India Meteorological Department seasons.
export const seasons = [
  { label: 'Winter', span: 'Dec–Feb', months: [11, 0, 1] },
  { label: 'Summer', span: 'Mar–May', months: [2, 3, 4] },
  { label: 'Monsoon', span: 'Jun–Sep', months: [5, 6, 7, 8] },
  { label: 'Post-monsoon', span: 'Oct–Nov', months: [9, 10] },
];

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
  const bySeason = seasons.map(season => season.months.reduce((total, month) => ({ sum: total.sum + months[month].sum, count: total.count + months[month].count }), { sum: 0, count: 0 }));
  return { hours: averages(hours), weekdays: averages(weekdays), months: averages(months), dayTypes: averages(dayTypes), seasons: bySeason.map(item => item.count ? item.sum / item.count : null) };
}
