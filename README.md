# GridLens: Household Energy Forecasting and Seasonal Analysis

GridLens predicts a home's electricity use for every hour of the next day. It also:

- shows a likely range for each hour;
- estimates rooftop-solar output and the day's cost under a time-of-day tariff;
- suggests the cheapest time to run an appliance;
- shows how the home's use changes by hour, weekday, month and season.

Everything runs in the user's web browser. There is no server, no database server and no login, and an uploaded CSV never leaves the browser tab. Finished forecasts are saved in the browser's own IndexedDB, so opening the same data again is instant.

![High-level architecture of GridLens: a static web host sends the page to the browser, where the user interface, data processing, energy planner, forecast worker and forecasting pipeline all run](report/figures/uml/architecture_overview.png)

This README is for team members. It shows where each part of the work is done in the code, so you can open the right file quickly during a project review. A plain-English explanation of the project with viva practice questions (`PROJECT_EXPLANATION.md`) is kept by the team and is not in this public repository.

> Line numbers below refer to the current version of the files. If you edit a file, they may shift; the function names stay the same.

---

## A. Project structure

```
gridlens/
├── index.html                     HTML page; loads src/main.tsx
├── package.json                   Scripts (dev, build, preview, test) and dependency versions
├── package-lock.json              Exact dependency versions for npm ci
├── vite.config.ts                 Vite build configuration (React plugin)
├── tsconfig.json                  TypeScript settings (type-checks src/ and lib/)
├── postcss.config.mjs             Tailwind CSS via PostCSS
├── vercel.json                    Static hosting settings (build command, dist/ output)
├── .github/workflows/ci.yml       GitHub Actions: npm ci, npm test, npm run build on Node 22
│
├── src/                           User interface (React + TypeScript)
│   ├── main.tsx                   Entry point: mounts <App /> into #root
│   ├── App.tsx                    All five pages, charts, settings, upload and downloads
│   └── styles.css                 Layout, cards, charts, responsive rules
│
├── lib/                           Forecasting engine (plain JavaScript, no libraries)
│   ├── engine.mjs                 CSV checks, features, the three models, tuning, blending, ranges,
│   │                              evaluation, solar, cost, appliance timing, usage patterns
│   ├── forecast-cache.mjs         Saved forecasts: cache key and IndexedDB read / save
│   └── forecast-worker.mjs        Web Worker: reuses a saved result or runs the engine off the main thread
│
├── public/                        Files served as-is
│   ├── data/household-hourly.csv  Sample dataset (17,544 hourly rows) loaded at start-up
│   ├── PROJECT_GUIDE.md           Short plain-language guide
│   └── favicon.svg
│
├── scripts/
│   ├── prepare-household-data.mjs Rebuilds public/data/household-hourly.csv from the 15-minute source CSV
│   └── prepare-uci-data.mjs       Converts the public UCI household minute data to an hourly GridLens CSV
│
├── tests/
│   ├── engine.test.mjs            Scripted engine checks (data loading, split sizes, plan, cost, solar)
│   └── validation.test.mjs        30 named node:test tests (metrics, leakage, tuning, ranges, cache, CSV rejection, …)
│
├── report/                        Project report and everything used to build it
│   ├── GridLens_Project_Report.tex / .pdf   (kept locally, not in the public repository)
│   ├── references.bib
│   ├── diagrams/                  StarUML project (GridLens.mdj), SVGs and the scripts that draw them
│   ├── figures/                   Diagrams, screenshots and result charts used in the report
│   ├── data/                      Hourly UCI household CSV (second dataset, made by scripts/prepare-uci-data.mjs)
│   ├── results/                   Files exported by the app and used for the report's numbers
│   └── scripts/                   End-to-end browser check, result charts, ablation, original-vs-improved runs
│
├── MiniProject (2)/               The supplied BMSCE LaTeX template and logos (kept locally, not in the public repository)
├── PV Short-Long Term Load Forecasting_2023_2024_15min.csv   Original 15-minute dataset (70,176 rows)
└── View of A Hybrid Ensemble … .pdf                         Reference paper (Patil & Kulkarni, 2026)
```

---

## B. Important code locations

`E` = `lib/engine.mjs`, `A` = `src/App.tsx`, `W` = `lib/forecast-worker.mjs`, `C` = `lib/forecast-cache.mjs`.

| Component / Operation | File Path | Function / Class | Explanation |
|---|---|---|---|
| Main application entry point | `index.html`, `src/main.tsx` | `createRoot(...).render(<App />)` | The browser loads `index.html`, which loads `main.tsx`; that mounts the `App` component. |
| Main UI component | `A` line 313 | `App()` | Holds all state (rows, result, settings) and renders the five pages. |
| Data collection / data input | `A` line 402; file input at line 498 | `upload(file)` | The user picks a CSV (max 25 MB). Its text is read in the browser and passed to `parseCSV`. |
| Data loading (sample data) | `A` lines 382–394 | `useEffect` with `fetch('/data/household-hourly.csv')` | On start-up the sample CSV is fetched, parsed and a forecast is started. |
| Data cleaning / validation | `E` line 91 | `parseCSV(text)` | Removes the byte-order mark and blank lines, finds the columns, and rejects bad rows: wrong cell count, unreadable or impossible dates, empty, text or negative load, repeated or unsorted times, gaps or a mixed interval, too few or too many rows. |
| CSV helpers | `E` lines 14, 39, 41, 67, 76, 84 | `splitCSVLine`, `headerKey`, `parseTimestamp`, `validWallTime`, `findColumn`, `numeric` | Split a line (with quotes); normalise header names; read three timestamp formats; check that a date exists; find a column by name; read a number (empty optional value → `null`). |
| Handling missing values | `E` line 84 (`numeric`), lines 211–214 (`dayAheadFeatures`), line 473 (`imputer`, used by `trainModels`) | `numeric`, `dayAheadFeatures`, `imputer` | Missing optional readings become `null`, get a 0/1 "missing" flag in the features, and are filled with the **training-set median** before the models use them. |
| Data preprocessing / transformation | `E` line 141 | `aggregateQuarterHours(sourceRows)` | 15-minute data → hourly rows: load and solar are summed; temperature, humidity, occupancy and irradiance are averaged. |
| Feature engineering | `E` lines 187 and 204 | `calendarFeatures(timestamp)`, `dayAheadFeatures(rows, index, timestamp, includeContext)` | 10 calendar features (sin/cos of hour, weekday, month, day of year; year; weekend), 4 load lags (24 h, 48 h, 168 h, previous-day mean), optional context from 24 h earlier. |
| Building the samples | `E` line 539 (+ `hasContext` line 537) | `buildSamples(rows, includeContext)` | Makes one feature vector per hour, skipping the first 168 hours (needed for the one-week lag). A file with no weather or activity values at all is run as load-only (14 features). |
| Core algorithm 1: Linear Regression | `E` line 240 (+ `solve` line 220) | `fitLinear(X, y, ridge)` | Standardised least squares with a ridge penalty (tuned; 100 on the sample data), solved by Gauss–Jordan elimination. |
| Core algorithm 2: Random Forest | `E` lines 277, 297, 372, 374 | `makeBins`, `buildTree`, `forestFeatureCount`, `fitForest` | 100 trees on bootstrap samples, 16 histogram bins per feature, a random third of the features (8 of 24) tried at each split, depth tuned from {8, 12, 16}; predictions averaged. |
| Core algorithm 3: Boosting | `E` line 388 | `fitBoosting(binned, y, settings, progress, validation)` | Trees fitted one after another to the remaining errors ("XGBoost-style"). Depth and learning rate are tuned; the number of trees (up to 200) is where the validation RMSE was lowest. Sample data: depth 6, rate 0.1, 165 trees. |
| Hyperparameter tuning | `E` lines 462–471, 480, 495 | `FIXED_SETTINGS`, `TUNING_GRID`, `pickBest`, `trainModels` | 11 candidate fits (4 ridge penalties, 3 forest depths, 4 boosting set-ups); each method keeps the lowest RMSE on the blend (validation) block. |
| Ensemble (weighted blend) | `E` lines 431, 450, 550 | `chooseWeights`, `blend`, `chooseBlends` | Tries all 1,326 weight combinations in 0.02 steps (non-negative, summing to 1) and keeps the lowest RMSE; one blend for the whole day and one per 4-hour block. |
| Model training (orchestration) | `E` line 495 | `trainModels(X, y, progress, prefix, config)` | Computes training medians, tunes (or reuses given settings) and fits all three models, and returns one predictor that gives all three predictions plus the chosen settings. |
| Main forecasting pipeline | `E` line 585 | `runForecast(rows, includeContext, progress, options)` | Chronological split (64 / 9.6 / 6.4 / 20 %), tuning and training, blends, 90 % likely ranges, test scores, then a refit on all data with the tuned settings and the 24-hour forecast. `ORIGINAL_OPTIONS` (line 576) reproduces the earlier version. |
| Likely ranges (uncertainty) | `E` lines 610–645 (+ `conformalQuantile` line 579) | inside `runForecast` | Default: for each hour, the 90 % conformal quantile of that hour's out-of-sample errors on the previous 30 days (lines 627–645). Fall-back with fewer than 20 errors: one multiplier from the calibration set times a per-hour error scale (lines 610–625). |
| Mathematical calculations: metrics | `E` line 418 | `score(actual, predicted)` | MAE, RMSE, R², MAPE (zero actual values skipped). |
| Model evaluation | `E` lines 647–665 | inside `runForecast` | Scores 7 methods on the last 20 %: 3 models, 2 blends, "same hour yesterday", "same hour last week"; measures range coverage. |
| Rolling monthly check | `E` line 734 | `runBacktest(rows, includeContext, progress)` | Retrains (and re-tunes) 4 times and tests each on the following 720 hours (about a month). |
| Prediction / inference | `E` lines 679–690 | inside `runForecast` (`finalPredict`) | Refits on all data and predicts the 24 hours after the last reading, with ranges. |
| Running off the main thread | `W`; `A` line 347 | `self.onmessage`; `startWorker(kind, data, useContext)` | The page creates a module Web Worker, sends the rows, receives `progress`, `result` (with `cached: true` when it was reused) or `error`. |
| Saved forecasts (cache) | `C` lines 13, 25, 48, 62 | `fingerprint`, `cacheKey`, `readSaved`, `save` | Key = engine version + job + context flag + row count + first/last time + two FNV-1a hashes of the rows. Stored in IndexedDB (`gridlens` / `results`); the 6 newest are kept. Does nothing where IndexedDB is missing (Node). |
| Solar estimate | `E` lines 776, 791 | `usableSolarRows`, `solarProfile(rows, planTimestamps)` | Learns the solar shape per kW from the household's readings; skips stretches recorded at a different scale. |
| Energy balance and cost | `E` lines 828–860 | `defaultTariff`, `rateKind`, `rateAt`, `settle`, `energyPlan`, `planCost` | Grid import = max(0, use − solar); export = max(0, solar − use); cost under peak / normal / off-peak rates minus export credit. |
| Appliance timing | `E` line 862; `A` line 197 | `applianceOptions(hours, tariff, appliance)`; `AppliancePlanner` | Tries every start hour and reports the cheapest, the most expensive and the saving. |
| Usage patterns (seasonal analysis) | `E` lines 876, 890, 897 | `summarizeRows`, `seasons`, `seasonalSummary` | Average use by hour, weekday, month, Indian season, weekday vs weekend; missing-value counts. |
| Visualisations and charts | `A` lines 119, 149, 181 | `PlanChart`, `HistoryChart`, `MiniBars` | Hand-drawn SVG charts: 24-hour plan with range, solar and tariff bands; forecast vs actual with hover; small bar charts. |
| Frontend pages | `A` lines 509, 536, 593, 614, 643 | JSX blocks for `Plan`, `Accuracy`, `Patterns`, `Data`, `How` | The five pages: Next 24 hours, How accurate?, Usage patterns, Your data, How it works (`HowItWorks`, line 261). |
| Other UI components | `A` lines 87–118, 224, 248 | `Explain`, `Term`, `Stat`, `Card`, `Segmented`, `SetupPanel`, `GettingStarted` | Building blocks; `SetupPanel` edits panel size and tariff; `GettingStarted` is the first-visit guide. |
| Downloads (exports) | `A` lines 67, 419, 427, 435 | `saveFile`, `exportPlan`, `exportPredictions`, `exportReport` | 24-hour plan CSV, test-prediction CSV, full JSON report, saved via a Blob URL. |
| Saved settings | `A` lines 76, 342 | `loadSettings`, `useEffect` writing `localStorage` | Panel size and tariff are kept in the browser (`gridlens-settings`); the guide's hidden state in `gridlens-guide`. |
| Error handling | `E` `parseCSV` and helpers; `W` `try/catch`; `C` failures ignored; `A` lines 369–371, 392, 404–415, 504 | `throw new Error(...)`, `worker.onerror`, error toast | Every rejection carries a plain message, often with the row number. Errors are shown in a toast, and the previously loaded data stays in place. |
| Configuration | `package.json`, `vite.config.ts`, `tsconfig.json`, `postcss.config.mjs`, `vercel.json` | — | Build, type-checking, CSS and hosting settings. Model settings (fixed settings, tuning grid, 90 % level, 30-day range window, default tariff) are constants in `lib/engine.mjs`. |
| Environment variables | — | **Not applicable** | The app reads no environment variables and needs no `.env` file. |
| Backend API routes | — | **Not applicable** | There is no backend. All processing runs in the browser. |
| Database models / operations | `C` | **No database server** | Data lives in browser memory. Settings use `localStorage`; finished forecasts use the browser's built-in IndexedDB (`lib/forecast-cache.mjs`). Nothing is stored on a server. |
| Authentication / authorisation | — | **Not applicable** | There are no user accounts or logins. |
| Tests | `tests/engine.test.mjs`, `tests/validation.test.mjs` | — | Run with `npm test`. |

---

## C. Important functions explained

### `parseCSV(text)` — `lib/engine.mjs` line 91
- **Purpose:** turn raw CSV text into clean hourly rows, or reject it with a clear message.
- **Input:** the file's text.
- **Output:** `{ rows, sourceRows, cadenceMinutes }`. Each row is `{ timestamp, load, temperature, humidity, occupancy, irradiance, pv }`, with `null` for missing optional values.
- **Called from:** `App` start-up (`A` line 388) and `upload()` (`A` line 406), and by the tests.
- **Role:** the gatekeeper. Everything after it can assume complete, ordered, hourly data.

### `aggregateQuarterHours(sourceRows)` — line 141
- **Purpose:** convert 15-minute readings to hourly ones.
- **Input:** validated 15-minute rows.
- **Output:** hourly rows. Load and solar are summed; the other readings are averaged.
- **Called from:** `parseCSV` when the interval is 15 minutes.

### `dayAheadFeatures(rows, index, timestamp, includeContext)` — line 204
- **Purpose:** build the inputs for one target hour, using only data at least 24 hours older.
- **Output:** an array of 14 numbers (24 with weather and activity context).
- **Called from:** `buildSamples` (training and testing) and the final 24-hour forecast in `runForecast`.

### `trainModels(X, y, progress, prefix, config)` — line 495
- **Purpose:** fit all three models on one block of data, tuning their settings when validation data is given.
- **Output:** `{ predict, settings, featureCount, featureTotal, tuning }`; `predict(x)` returns `[linear, forest, boosting]`.
- **Called from:** `runForecast` (twice: on the learning block with tuning, then on all data with the chosen settings) and `runBacktest` (once per fold).
- **Inside:** training medians for missing values (`imputer`), `fitLinear`, `makeBins`, `fitForest`, `fitBoosting`, each wrapped in `pickBest`.

### `pickBest(candidates, fit, validationRmse)` — line 480
- **Purpose:** fit every candidate setting and keep the one with the lowest validation RMSE (the first wins a tie).
- **Output:** `{ candidate, fitted, rmse, tried }`; `tried` lists every candidate's RMSE (shown in the report's tuning table).
- **Called from:** `trainModels`, once per method.

### `chooseWeights(actual, linear, forest, boosting)` and `chooseBlends(set, predictions)` — lines 431, 550
- **Purpose:** decide how much to trust each model.
- **Output:** `[wLR, wRF, wGB]` for the whole day (`fixed`) and one triple per 4-hour block (`byBlock`).
- **Called from:** `runForecast` and `runBacktest`, always on data the models did not learn from.

### `runForecast(rows, includeContext, progress, options)` — line 585
- **Purpose:** the full pipeline.
- **Steps:** split by time → tune and train → choose blends → score the test block → refit on all data with the tuned settings → size the 90 % ranges from recent out-of-sample errors → forecast the next 24 hours.
- **Output:** `{ metrics, points, plan, weights, blockWeights, settings, tuning, range, split, modelSettings, … }`.
- **Options:** `DEFAULT_OPTIONS` (line 573) is the app's setting; `ORIGINAL_OPTIONS` (line 576) reproduces the version before the improvements (all features at each split, fixed settings, one range multiplier).
- **Called from:** `lib/forecast-worker.mjs` when the page asks for a forecast, and by the tests.

### `runBacktest(rows, includeContext, progress)` — line 734
- **Purpose:** the rolling monthly check (4 folds of 720 hours).
- **Output:** `{ folds, average }` with the MAE of both blends and both baselines.
- **Called from:** the worker, when the user clicks **Run monthly check**.

### `score(actual, predicted)` — line 418
- **Purpose:** compute MAE, RMSE, R² and MAPE.
- **Called from:** `runForecast` (7 methods) and `runBacktest`.

### `solarProfile(rows, planTimestamps)`, `energyPlan(plan, solar, systemKw)`, `planCost(hours, tariff)` — lines 791, 844, 848
- **Purpose:** turn the forecast into a solar, grid and cost plan.
- **Called from:** `App` with `useMemo` (`A` lines 338–340), so changing the panel size or tariff updates the plan instantly without retraining.

### `applianceOptions(hours, tariff, appliance)` — line 862
- **Purpose:** find the cheapest start hour for an appliance.
- **Output:** `{ options, best, worst, first }`.
- **Called from:** `AppliancePlanner` (`A` line 197).

### `seasonalSummary(rows)` — line 897
- **Purpose:** compute average use by hour, weekday, month, weekday vs weekend, and season.
- **Called from:** `App` (`A` line 337), and drives the **Usage patterns** page.

### `startWorker(kind, data, useContext)` — `src/App.tsx` line 347
- **Purpose:** start the Web Worker for a `'forecast'` or `'backtest'` job.
- **Called from:** `runForecast()` in `App` (line 375) and the **Run monthly check** button.
- **Role:** updates the progress bar, stores the result and shows errors. When the worker reports `cached: true`, the toast says the plan was reused from the browser.

### `cacheKey(kind, rows, includeContext)`, `readSaved(key)`, `save(key, result)` — `lib/forecast-cache.mjs` lines 25, 48, 62
- **Purpose:** name, find and store finished results in IndexedDB.
- **Called from:** `lib/forecast-worker.mjs`, before running a job (`readSaved`) and after it (`save`, awaited before replying because the page closes the worker on the result).
- **Role:** a reload with the same data shows the forecast in about 0.2 s instead of about 12.5 s. Changing the data, the job, the context toggle or the engine version (`CACHE_VERSION`) gives a new key.

---

## D. Data processing pipeline

```
Input ─► Loading ─► Cleaning & validation ─► Preprocessing ─► Saved? ─► Features ─► Split ─► Tuning & training ─► Blending ─► Evaluation ─► Refit ─► Ranges ─► 24-hour forecast ─► Save ─► Planning ─► Charts & downloads
```

| Stage | What happens | Where |
|---|---|---|
| 1. Input | Sample CSV is fetched at start-up, or the user uploads a CSV (≤ 25 MB). | `src/App.tsx`: `useEffect` (line 381), `upload()` (line 401) |
| 2. Loading | File text is read in the browser. | `src/App.tsx`: `fetch(...).text()`, `file.text()` |
| 3. Cleaning & validation | Columns found; every row checked; bad files rejected with a message. | `lib/engine.mjs`: `parseCSV()` and helpers |
| 4. Preprocessing | 15-minute data summed or averaged into hours; missing optional values kept as `null`. | `aggregateQuarterHours()` |
| 4a. Saved result | The worker looks for a result saved earlier for the same data and job; if found, steps 5–11 are skipped. | `lib/forecast-cache.mjs`: `cacheKey()`, `readSaved()` |
| 5. Features | Calendar features, load lags, optional context and missing flags. | `calendarFeatures()`, `dayAheadFeatures()`, `buildSamples()` |
| 6. Split | Learn 64 % → validate and blend 9.6 % → calibrate 6.4 % → test 20 %, in time order. | `runForecast()` lines 589–596 |
| 7. Tuning & training | Missing values filled with training medians; 11 candidate settings fitted; each method keeps its lowest validation RMSE. | `trainModels()`, `pickBest()`, `fitLinear()`, `fitForest()`, `fitBoosting()` |
| 8. Blending | Weights chosen on the blend set (whole day and per 4-hour block). | `chooseBlends()`, `chooseWeights()` |
| 9. Ranges | 90 % likely ranges: each hour sized from that hour's out-of-sample errors on the previous 30 days (calibration multiplier as fall-back). | `runForecast()` lines 610–645 |
| 10. Evaluation | 7 methods scored on the test set; coverage measured. Optional monthly check. | `score()`, `runForecast()`, `runBacktest()` |
| 11. Forecast | Models refitted on all data with the tuned settings; next 24 hours predicted; result saved in IndexedDB. | `runForecast()` lines 679–690; `save()` |
| 12. Planning | Solar estimate, grid import and export, cost, appliance timing. | `solarProfile()`, `energyPlan()`, `planCost()`, `applianceOptions()` |
| 13. Output | Five pages of charts and tables; CSV and JSON downloads. | `src/App.tsx`: `PlanChart`, `HistoryChart`, `MiniBars`, `exportPlan()`, `exportPredictions()`, `exportReport()` |

Steps 4a–11 run inside the Web Worker (`lib/forecast-worker.mjs`), so the page stays responsive. Usage patterns (`seasonalSummary`) and planning (step 12) run on the main thread because they are fast.

---

## E. How to run the project

### Prerequisites
- **Node.js 22.13 or newer.** This is declared in `package.json`; CI uses Node 22. Older Node versions may print a warning.
- **npm**, which comes with Node.
- A current web browser: Chrome, Edge, Firefox or Safari.

### Install dependencies
```sh
npm ci            # installs the exact versions from package-lock.json
```
Main dependencies: `react` and `react-dom` 19.2.6, `lucide-react` (icons). Development tools: `vite` 8.0.13, `@vitejs/plugin-react`, `typescript` 5.9.3, `tailwindcss` and `@tailwindcss/postcss` 4.2.1, and the React type definitions.

### Environment variables
None. No `.env` file is needed.

### Run in development
```sh
npm run dev
```
Open the address Vite prints, usually `http://localhost:5173`. The sample data loads and the first forecast appears after about 12 seconds; after a reload it appears at once because it was saved in the browser.

### Test
```sh
npm test          # engine script + 30 node:test tests (about 30 s)
```

### Production build
```sh
npm run build     # tsc --noEmit (type check), then vite build → dist/
npm run preview   # serves dist/, usually at http://localhost:4173
```

### Optional
```sh
node scripts/prepare-household-data.mjs   # rebuild public/data/household-hourly.csv from the 15-minute CSV
node scripts/prepare-uci-data.mjs household_power_consumption.txt   # public UCI file → report/data/ (download it first, see report/README.md)
node report/scripts/improvements.mjs household   # original vs improved engine → report/results/
node report/scripts/improvements.mjs uci         # same on the UCI household
cd report && tectonic GridLens_Project_Report.tex   # rebuild the report PDF (see report/README.md)
```

### Deployment
`vercel.json` tells Vercel to run `npm ci` and `npm run build` and to publish `dist/`. Any static host works, because there is no server code.

---

## F. Where to find things during a project review

| If the teacher asks about… | Open this | Show this |
|---|---|---|
| **How data enters the system** | `src/App.tsx` | `upload()` (line 402) and the start-up `fetch` (line 384) |
| **Data cleaning / validation** | `lib/engine.mjs` | `parseCSV()` (line 91): each `throw new Error(...)` is one cleaning rule |
| **Missing values** | `lib/engine.mjs` | `numeric()` (line 84), the missing flags in `dayAheadFeatures()` (lines 211–214), median filling with `imputer()` (line 473), used by `trainModels()` |
| **Preprocessing (15-min → hourly)** | `lib/engine.mjs` | `aggregateQuarterHours()` (line 141) |
| **Feature engineering** | `lib/engine.mjs` | `calendarFeatures()` (line 187), `dayAheadFeatures()` (line 204) |
| **Train / test split** | `lib/engine.mjs` | `runForecast()` lines 589–596 |
| **Linear Regression** | `lib/engine.mjs` | `fitLinear()` (line 240) |
| **Random Forest** | `lib/engine.mjs` | `fitForest()` (line 374), `buildTree()` (line 297; random feature subset at lines 304–311), `forestFeatureCount()` (line 372) |
| **XGBoost / boosting** | `lib/engine.mjs` | `fitBoosting()` (line 388; early stopping on validation RMSE) |
| **Hyperparameter tuning** | `lib/engine.mjs` | `TUNING_GRID` (line 466), `pickBest()` (line 480), `trainModels()` (line 495) |
| **The main algorithm (ensemble)** | `lib/engine.mjs` | `chooseWeights()` (line 431), `chooseBlends()` (line 550), `blend` (line 450) |
| **Confidence / likely range** | `lib/engine.mjs` | `runForecast()` lines 627–645 (rolling per-hour), 610–625 (fall-back); `conformalQuantile()` (line 579) |
| **Accuracy metrics (MAE, RMSE, R², MAPE)** | `lib/engine.mjs` | `score()` (line 418) |
| **How you tested on unseen data** | `lib/engine.mjs` | `runForecast()` lines 647–665; `runBacktest()` (line 734); second dataset: `report/data/` and `report/scripts/improvements.mjs` |
| **Seasonal analysis** | `lib/engine.mjs` | `seasonalSummary()` (line 897), `seasons` (line 890) |
| **Solar and cost** | `lib/engine.mjs` | `solarProfile()` (line 791), `planCost()` (line 848) |
| **Appliance suggestion** | `lib/engine.mjs` | `applianceOptions()` (line 862) |
| **The frontend** | `src/App.tsx` | `App()` (line 313); pages from line 509; charts `PlanChart` (119), `HistoryChart` (149), `MiniBars` (181) |
| **"Backend" processing** | `lib/forecast-worker.mjs` | There is no server. The heavy work runs in this Web Worker in the browser; it is started by `startWorker()` in `src/App.tsx` (line 347). |
| **Database** | `lib/forecast-cache.mjs` | No database server. Data stays in browser memory; settings go to `localStorage` (`src/App.tsx` lines 76, 342); finished forecasts go to the browser's IndexedDB (`readSaved()` line 48, `save()` line 62). |
| **Downloads** | `src/App.tsx` | `exportPlan()` (419), `exportPredictions()` (427), `exportReport()` (435), `saveFile()` (67) |
| **Error messages** | `lib/engine.mjs` and `src/App.tsx` | `throw new Error` in `parseCSV`; the error toast in `App` (line 504) |
| **Tests** | `tests/validation.test.mjs` | Named tests such as "no test-period value influences weights, tuned settings, range calibration or the first day of test forecasts and ranges" |
| **The overall architecture** | `report/figures/uml/architecture_overview.png` | The whole system on one page (Figure 4.1 of the report) |
| **UML / design diagrams** | `report/diagrams/GridLens.mdj` | Open it in StarUML; images are in `report/figures/uml/` |

**Demo tip:** to show validation live, upload a CSV with one row deleted from the middle. GridLens rejects it with "Row N: the time series has a gap or a mixed interval." and keeps the previous data loaded.

---

## Dataset and reference paper (background)

- **Dataset:**
  - The original file has 70,176 quarter-hour rows (1 Jan 2023 – 31 Dec 2024), which become 17,544 hourly rows.
  - Humidity, irradiance and solar are missing for all of 2024.
  - Its provenance is not documented, so treat it as demonstration data.
- **Reference paper:** Patil and Kulkarni, "A Hybrid Ensemble Machine Learning Framework for Short-Term Energy Demand Forecasting with Seasonal Consumption Analysis", *IJAIML* 6(8s), 2026, pp. 995–1010 (PDF in the repository root).
  - It forecasts Kolhapur **city** demand with a weighted blend of Linear Regression, Random Forest and XGBoost.
  - Its numbers are not comparable with GridLens's **single-household** results.
- **Results on the sample** (last 20 %, 3,476 hours, predicted a day ahead):
  - MAE 0.0424 kWh, RMSE 0.0660 kWh, R² 0.944, MAPE 7.35 %;
  - 26 % lower error than "same hour yesterday";
  - the 90 % ranges held the actual value in 90.3 % of hours, and in 87.6–93.8 % at every hour of the day;
  - the time-of-day blend practically ties the single whole-day blend on this household.
- **Second dataset:** the public UCI *Individual Household Electric Power Consumption* data (Hebrail & Berard, 2006, CC BY 4.0, doi:10.24432/C58K54), 2007–2008 converted to 17,544 hourly rows. GridLens: MAE 0.532 kWh, 9.6 % lower than "same hour yesterday", ranges 88.2 %. There, Linear Regression alone had a slightly lower MAE (0.527) than the blend.

## CSV upload format

The minimum is a `timestamp` column and a `load_kwh` column. The original dataset's headers (`Time`, `household_load(kWh)`) are also accepted. Optional columns are `temperature_c`, `relative_humidity_pct`, `occupancy_index`, `irradiance_wm2` and `pv_kwh` (solar output, needed for the solar plan). The file must:

- use a constant 15-minute or 60-minute interval with no gaps;
- be in time order;
- give at least 600 hourly readings;
- be at most 25 MB.

```csv
timestamp,load_kwh,temperature_c,relative_humidity_pct,occupancy_index,irradiance_wm2,pv_kwh
2026-01-01T00:00,0.62,21.5,64.2,0.38,0,0
2026-01-01T01:00,0.57,21.2,65.0,0.34,0,0
```
