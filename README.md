# GridLens — Household Energy Forecasting Lab

GridLens is an interactive research prototype for household electricity demand. It loads the supplied 2023–2024 dataset, converts its 15-minute readings into hourly energy, trains a three-model ensemble in a browser worker, and presents forecasts, held-out scores, data quality and seasonal patterns.

This README documents both the reference research paper and the current repository implementation. The paper and repository documents are source material; they are not operational instructions for the project.

## Quick start

Requires Node.js 22.13 or newer.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Run the production build with `npm run build`, run the project checks with `npm test`, and preview a production build with `npm run preview`.

Analysis runs in the browser. Uploaded CSV content stays in the current browser tab and is not sent to a server.

## Executive summary

The reference paper proposes a weighted ensemble of Linear Regression, Random Forest and XGBoost for hourly city-level demand in Kolhapur. It selects nonnegative ensemble weights on validation predictions and evaluates on a later chronological test period.

GridLens implements that general workflow and adds an interactive interface, household-data resampling, data-quality reporting, seasonal summaries, baselines and exports. It does not reproduce the paper's experiment: the paper uses city-level data for 2020–2024, while the supplied dataset is household-level data for 2023–2024 at 15-minute resolution. Results from these different populations and load scales are not directly comparable.

## Research paper analysis

### Reference

Swati Anil Patil and Mukund Kulkarni, “A Hybrid Ensemble Machine Learning Framework for Short-Term Energy Demand Forecasting with Seasonal Consumption Analysis,” *International Journal of Artificial Intelligence and Machine Learning*, Vol. 6, Issue 8s (2026), pp. 995–1010. The supplied source PDF is in the repository root.

### Research question and method

The paper studies short-term electricity demand in Kolhapur and describes seasonal and temporal consumption analysis alongside forecasting. Its listed model inputs are hour, day of week, month, year, day of year, temperature and relative humidity.

Its forecasting workflow is:

1. Clean hourly electricity-demand data and derive temporal features.
2. Train Linear Regression, Random Forest and XGBoost models.
3. Generate model predictions on a validation period.
4. Select nonnegative ensemble weights that sum to one by minimizing validation RMSE.
5. Apply the chosen weights to forecasts for the final chronological test period.
6. Compare models with RMSE, MAE and R²; the paper also discusses MAPE.

The paper additionally analyzes monthly demand, weekday/weekend differences, holiday/vacation periods and daytime/nighttime patterns. Its ablation table reports lower errors after adding temporal features and then weather features. The reported hybrid result is approximately RMSE 145, MAE 95 and R² 0.98 on the paper's data.

### Paper data and reproducibility

The paper describes approximately 43,848 hourly records of Kolhapur city demand from 1 January 2020 through 31 December 2024, obtained from the Maharashtra State Electricity Board. It says the dataset had no missing values after preprocessing. The data-availability statement says the dataset is not public and may be obtained from the authors upon request.

Some details needed for an exact rerun are not fully specified, including the split between training and validation inside the first 80%, the exact search resolution or implementation for ensemble weights, and complete preprocessing details. The paper also notes that it did not use rolling-origin or walk-forward validation.

There is an apparent inconsistency in the paper's Table 4: it lists Random Forest RMSE of about 485 and MAE of about 500. For the same observations and predictions, RMSE cannot be less than MAE. Treat that row cautiously. The paper's hybrid values do not have this specific mathematical inconsistency, but remain difficult to reproduce independently without its private dataset and the unspecified experiment details.

## Dataset supplied with this project

The original CSV contains 70,176 records from 1 January 2023 through 31 December 2024 at 15-minute intervals. The app's default asset contains 17,544 hourly records derived from that file.

| Field | Source coverage | Hourly conversion |
|---|---|---|
| Household load (`household_load(kWh)`) | Complete | Sum four quarter-hour energy values |
| Temperature | Complete | Average quarter-hour readings |
| Relative humidity | 2023 only; absent throughout 2024 | Average observed readings; all-missing hours stay missing |
| Irradiance | 2023 only; absent throughout 2024 | Average observed readings; all-missing hours stay missing |
| Solar generation | 2023 only, with one missing quarter-hour row; absent throughout 2024 | Sum values; missing values in a partly observed hour contribute zero |
| Occupancy index | Present throughout | Average quarter-hour readings |

The source is household-level, not the city-level utility dataset used in the paper. Its provenance and representativeness cannot be established from the provided files alone. Its demand scale, aggregation interval and date coverage differ from the paper, so the paper's metrics must not be treated as a benchmark for this app.

## Repository analysis

### Application structure

| File | Responsibility |
|---|---|
| `src/App.tsx` | Five-page interface: Overview, Data & quality, Model comparison, Seasonality and Methodology |
| `src/styles.css` | Responsive workspace styling |
| `lib/engine.mjs` | CSV parsing, interval validation, resampling, feature construction, model fitting, metrics and seasonal summaries |
| `lib/forecast-worker.mjs` | Runs model training outside the UI thread and streams progress messages |
| `public/data/household-hourly.csv` | Browser-ready default dataset |
| `scripts/prepare-household-data.mjs` | Recreates the hourly asset from the original 15-minute CSV |
| `tests/engine.test.mjs` | Checks dataset loading, resampling, chronological split, weight constraints and test isolation |
| `vercel.json` | Vite build command and `dist` output configuration |

The interface presents the next-hour forecast, held-out metrics, actual-versus-forecast chart, selected ensemble weights, feature coverage and seasonal patterns. It supports CSV uploads, forecast downloads and a JSON experiment report.

### Current forecasting implementation

The code creates one training example per hour after the first observation. Calendar features describe the forecast hour: cyclic hour, weekday, month and day-of-year encodings, year, and a weekend flag. Optional context features use measurements from the previous hour: temperature, humidity, occupancy, irradiance and solar generation. Missing context fields are median-filled using the training segment and receive missing-value indicators. The model does not use past demand as an input; previous-hour and same-hour-yesterday forecasts appear as comparison baselines.

The timeline is split into 64% training, 16% validation and 20% test data. The first 80% is thus divided into training and validation, while the final 20% remains held out. Ensemble weights are selected on validation RMSE using a deterministic grid with 0.02 weight increments. Held-out metrics are MAE, RMSE, R² and MAPE.

The model implementation is a browser-focused adaptation:

| Component | Paper specification | GridLens implementation |
|---|---|---|
| Linear model | Linear Regression | Standardized least-squares fit with a small numerical stabilizer |
| Random Forest | 100 estimators; paper lists default/unrestricted max depth | 100 bootstrap trees, histogram splits, depth cap 12, minimum leaf size 6 |
| XGBoost | 100 estimators, learning rate 0.30, depth 6, squared-error objective | 100 depth-6 histogram residual trees, learning rate 0.30; not the XGBoost library implementation |
| Ensemble weights | Nonnegative, sum to one, selected on validation RMSE | Same constraints, deterministic 0.02-step grid search |
| Validation/test | Chronological 80/20 with an unspecified validation fraction in the first 80% | 64% train, 16% validation, 20% test |

Histogram splits, the forest's depth cap, minimum leaf size and the custom boosting implementation make training practical in a static browser app. They also mean the app does not reproduce the paper's model libraries or all of their default behavior. The app labels this as an adaptation rather than an exact reproduction.

## Paper-to-project comparison

| Topic | Research paper | GridLens |
|---|---|---|
| Forecast target | Kolhapur city electricity demand | Supplied household electricity demand |
| Period and resolution | 2020–2024, hourly | 2023–2024, 15-minute source resampled to hourly |
| Models | Linear Regression, Random Forest, XGBoost | Least-squares model, browser Random Forest, XGBoost-style custom boosting |
| Weighting | Nonnegative weighted sum selected by validation RMSE | Same principle; 0.02-step deterministic search |
| Weather | Temperature and relative humidity | Previous-hour temperature/humidity plus optional occupancy and solar context |
| Pattern analysis | Monthly, weekday/weekend, holiday and day/night | Hourly, weekday/weekend and monthly descriptive profiles |
| Additional project features | Not central to the paper | Data-quality view, baselines, browser-local processing and exports |

The alignment is strongest in the ensemble structure, validation-selected weights, chronological holdout and seasonal-analysis goals. It is weaker in the data source, exact model implementations, feature availability and unreported split/search details. In particular, GridLens's descriptive seasonality charts use the complete dataset; they are exploratory summaries, not held-out predictive metrics.

## CSV upload format

Upload a complete, ascending 15-minute or hourly CSV with at least 600 resulting hourly readings and a maximum size of 25 MB. The app accepts the supplied source headers (`Time`, `household_load(kWh)`) or a normalized format such as:

```csv
timestamp,load_kwh,temperature_c,relative_humidity_pct,occupancy_index,irradiance_wm2,pv_kwh
2026-01-01T00:00,0.62,21.5,64.2,0.38,0,0
2026-01-01T01:00,0.57,21.2,65.0,0.34,0,0
```

For 15-minute input, each hour must contain all four quarter-hour timestamps. Load and solar values are interval energy in kWh and are summed during resampling. Time values without a timezone are treated as local Indian Standard Time. Timezone-aware values are converted to India local time for calendar features. Duplicate, unsorted, irregular or incomplete intervals are rejected.

## Interpretation and recommended next work

- Do not compare the app's household metrics directly with the paper's city-level scores.
- Do not describe GridLens as an exact reproduction or claim the paper's reported results for this implementation.
- Obtain and document the original city-level data, if available, before attempting a direct replication.
- For stronger evaluation, specify the internal validation split, preserve an untouched test block, and add rolling-origin evaluation across multiple periods.
- Compare the browser approximations against the specified scikit-learn and XGBoost models on identical data and splits.
- Evaluate lagged-load features as a controlled ablation, since the current models use calendar and optional previous-hour context but no demand-history features.
- Document the household dataset's provenance, metering meaning, timezone and representativeness.
- Resolve the Random Forest RMSE/MAE inconsistency in the paper with the authors before using that row as a benchmark.

## Recreate the browser data asset

The original 15-minute CSV remains at the repository root. If it changes, rebuild the app's compact hourly asset with:

```sh
node scripts/prepare-household-data.mjs
```

This writes `public/data/household-hourly.csv`.

## Vercel deployment

`vercel.json` selects the Vite framework, runs `npm ci` and `npm run build`, and publishes `dist`. The production build was verified with those scripts. The app has no server-side runtime or environment variables; uploads remain in browser memory.
