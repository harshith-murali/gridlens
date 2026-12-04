# GridLens — Household Energy Planner

GridLens forecasts a home's electricity use for every hour of the next day, shows how sure it is, estimates rooftop-solar output and the day's cost, and suggests the cheapest time to run shiftable appliances. Everything runs in the browser; uploaded CSV content never leaves the tab.

It started as an adaptation of a published hybrid-ensemble forecasting paper (analysed below) and now goes well beyond it: the paper's three-model blend is one ingredient of a day-ahead planning tool.

## Quick start

Requires Node.js 22.13 or newer.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Run the production build with `npm run build`, run the project checks with `npm test`, and preview a production build with `npm run preview`.

## What GridLens adds beyond the paper

| | Research paper | GridLens |
|---|---|---|
| Forecast horizon | Next hour, one step at a time | **All 24 hours of the next day at once** (direct day-ahead model) |
| Inputs | Calendar + same-hour weather | Calendar + **load 24 h, 48 h and 1 week earlier and the previous day's average** + optional weather/activity from 24 h earlier |
| Output | A single number per hour | A number **plus a calibrated 90% likely range** (split-conformal, scaled by hour-of-day difficulty) |
| Blending | One fixed set of weights | **Separate weights for six 4-hour parts of the day**, compared honestly against the fixed blend |
| Evaluation | One 80/20 split | Chronological split **plus a rolling monthly check** that retrains at four points in time |
| Solar | Not modelled | Daily **solar shape learned from readings, scaled to the user's panel size**; grid import and export per hour |
| Cost | Not modelled | **Time-of-day tariff** (peak / normal / low, plus sell-back credit), editable and saved in the browser |
| Action | None | **Appliance timing**: tries every start hour and reports the cheapest, the most expensive and the saving |

### Results on the sample household (most recent 20%, 3,476 hours, predicted a full day ahead)

| Method | Average error (MAE, kWh) | R² |
|---|---|---|
| GridLens (time-of-day blend) | 0.043 | 0.943 |
| Blend, one mix all day | 0.043 | 0.943 |
| Tree forest alone | 0.045 | 0.939 |
| Same hour yesterday | 0.057 | 0.896 |
| Same hour last week | 0.062 | 0.890 |

- Day-ahead accuracy is about the same as the old next-hour-only model (0.042), while the planning horizon grows from 1 hour to 24.
- 26% lower error than "same as yesterday".
- The 90% likely range contained the actual value in 90.3% of test hours.
- The rolling monthly check (Sept–Dec 2024) beat "same as yesterday" in all four months.
- On this household the time-of-day blend ties the single blend; the app reports that rather than claiming an improvement.

## Using the app

- **Next 24 hours** – expected use per hour with likely range, solar output, rate band, expected cost, solar savings, appliance timing and the home setup (panel size, rates). Download the plan as CSV.
- **How accurate?** – plain-language verdict, forecast-vs-actual chart with ranges, all methods side by side, the time-of-day mix, the fair-test split and the optional monthly check. Download test predictions.
- **Usage patterns** – average use by hour, weekday and month.
- **Your data** – what's loaded, completeness of each reading, a preview, the upload button and the expected CSV format.
- **How it works** – what GridLens does, how a forecast is made, caveats and a jargon buster. Download a full JSON report.

### Solar and tariff notes

The sample file's solar column peaks at about 33 kWh per hour, far larger than a single home, and stops at the end of 2023. GridLens therefore uses only the *shape* of a solar day: each hour's output is divided by the system's 99th-percentile hourly output and multiplied by the user's panel size (default 3 kW). When solar readings are recent (within a week of the last reading) the last two weeks are used; otherwise the same calendar month from earlier data. This is a typical-day estimate, not a weather forecast.

Default rates (₹8 normal, ₹10 peak 6–10 pm, ₹6.50 low 9 am–5 pm, ₹3 sell-back) are examples to be replaced with the user's own tariff. Fixed charges and taxes are not included.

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

## Repository structure

| File | Responsibility |
|---|---|
| `src/App.tsx` | Five-page interface: Next 24 hours, How accurate?, Usage patterns, Your data, How it works |
| `src/styles.css` | Responsive styling |
| `lib/engine.mjs` | CSV parsing and resampling; day-ahead features; model fitting; blends; likely ranges; rolling check; solar profile; tariff, cost and appliance timing |
| `lib/forecast-worker.mjs` | Runs the forecast or the rolling check off the UI thread and streams progress |
| `public/data/household-hourly.csv` | Browser-ready default dataset |
| `scripts/prepare-household-data.mjs` | Recreates the hourly asset from the original 15-minute CSV |
| `tests/engine.test.mjs` | Data loading, resampling, split sizes, blend constraints, range ordering, 24-hour plan, held-out isolation, cost, appliance timing, solar shape and rolling check |
| `vercel.json` | Vite build command and `dist` output configuration |

## Forecasting pipeline

1. **Features.** For each target hour: cyclic hour, weekday, month and day-of-year, year and weekend flag; load 24 h, 48 h and 168 h earlier; mean load of the 24 hours ending 24 h earlier; optionally temperature, humidity, occupancy, irradiance and solar from 24 h earlier, with training-median fill and missing flags. Every input is at least 24 hours old, so one model forecasts all 24 hours of the next day directly.
2. **Chronological split.** 64% learn · 9.6% choose the blends · 6.4% calibrate the ranges · 20% final test. The first week is used only as history.
3. **Methods.** Standardized least-squares regression; 100 bootstrap histogram trees (depth cap 12); 100 depth-6 histogram boosting trees at learning rate 0.30.
4. **Blends.** Nonnegative weights summing to one, searched on a 0.02 grid by RMSE: one for the whole day, and one for each 4-hour part of the day (falls back to the whole-day blend if a part has fewer than 20 samples).
5. **Likely ranges.** Absolute errors on the blend set give a per-hour difficulty scale (shrunk toward the overall mean). Scaled errors on the calibration set give a split-conformal multiplier for 90% coverage. Range = forecast ± multiplier × hour scale, floored at zero.
6. **Test.** MAE, RMSE, R² and MAPE for each method, both blends and two baselines; range coverage and width.
7. **Plan.** All three methods are refitted on the full history and the time-of-day blend and range sizes are applied to the next 24 hours.
8. **Rolling check (on demand).** Four folds: retrain on everything before each of the last four 30-day windows (85% learn / 15% blend), then score that window.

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
- Solar estimates are typical-day shapes; adding a weather forecast (cloud cover or irradiance) would make them day-specific.
- Ranges are calibrated per hour; daily-total ranges are not shown because hourly errors are correlated.
- Compare the browser approximations against scikit-learn and XGBoost on identical data and splits.
- Test the time-of-day blend on homes with more varied routines, where it is more likely to help.
- Document the household dataset's provenance, metering meaning and representativeness.

## Recreate the browser data asset

The original 15-minute CSV remains at the repository root. If it changes, rebuild the app's compact hourly asset with:

```sh
node scripts/prepare-household-data.mjs
```

This writes `public/data/household-hourly.csv`.

## Vercel deployment

`vercel.json` selects the Vite framework, runs `npm ci` and `npm run build`, and publishes `dist`. The production build was verified with those scripts. The app has no server-side runtime or environment variables; uploads remain in browser memory.
