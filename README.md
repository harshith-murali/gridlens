# GridLens — Household Energy Forecasting Lab

GridLens is an interactive research prototype for household electricity demand. It loads the supplied 2023–2024 dataset, combines its 15-minute load intervals into hourly energy, trains a three-model ensemble in a browser worker, and presents forecasts, held-out scores, data quality and seasonal patterns.

## Run locally

Requires Node.js 22.13 or newer.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Create a production build with `npm run build`; preview it with `npm run preview`.

The app runs its analysis in the browser. Uploaded CSV content remains in the current tab and is not sent to a server.

## Paper and dataset scope

The reference paper is **“A Hybrid Ensemble Machine Learning Framework for Short-Term Energy Demand Forecasting with Seasonal Consumption Analysis”** by Swati Anil Patil and Mukund Kulkarni, *International Journal of Artificial Intelligence and Machine Learning*, Vol. 6, Issue 8s (2026), pp. 995–1010.

The paper describes hourly city-level demand for Kolhapur from 2020–2024. The included CSV is a different source: household-level data from 2023–2024 at 15-minute intervals. The paper dataset is not included, so GridLens is a transparent adaptation and does not claim a direct reproduction or comparable paper score.

## What the app does

- Loads the included household dataset by default and resamples its 70,176 quarter-hour readings into 17,544 hourly readings.
- Sums quarter-hour household load and solar generation into hourly kWh; averages temperature, humidity, occupancy and irradiance.
- Trains Linear Regression, Random Forest and a compact XGBoost-style gradient-boosted tree model.
- Preserves time order with 64% training, 16% validation and 20% held-out testing. A deterministic nonnegative weight search selects the blend on validation RMSE.
- Reports MAE, RMSE, R² and MAPE for all base learners, the ensemble and simple demand-history baselines.
- Shows one-step forecasts, feature availability, demand patterns by hour, weekday and month, plus downloadable held-out forecasts and a JSON experiment report.
- Supports a calendar-only ablation and optional weather, occupancy and solar context.

## Model adaptation

The paper specifies Linear Regression, a 100-estimator Random Forest and a 100-estimator XGBoost model, with nonnegative ensemble weights selected on validation predictions. The app follows that structure and uses a chronological 80/20 train-validation/test boundary, with the first 80% split into 64% training and 16% validation.

To keep the analysis self-contained in a static browser app, the forest uses histogram splits and a depth cap of 12. The boosting model uses 100 depth-6 histogram trees with learning rate 0.30; it is XGBoost-style and does not reproduce the XGBoost library’s exact implementation. The blend searches weights in 0.02 increments. These choices are exposed in the Model comparison page and exported report.

Calendar predictors describe the forecast hour. Optional measurements are taken from the preceding hour to avoid using future weather or PV readings. Missing context fields are filled with medians estimated from the training block and include missing-value flags. The provided file has temperature throughout but lacks humidity, irradiance and solar generation for 2024.

## CSV upload

Upload a complete, ascending 15-minute or hourly CSV with at least 600 resulting hourly readings and no more than 25 MB. The app accepts the supplied source headers (`Time`, `household_load(kWh)`) or a compact form such as:

```csv
timestamp,load_kwh,temperature_c,relative_humidity_pct,occupancy_index,irradiance_wm2,pv_kwh
2026-01-01T00:00,0.62,21.5,64.2,0.38,0,0
2026-01-01T01:00,0.57,21.2,65.0,0.34,0,0
```

For 15-minute data, each hour must contain all four quarter-hour timestamps. Load and solar values represent interval energy in kWh and are summed during resampling. Times without an explicit timezone are treated as local Indian Standard Time; timestamps with a timezone are converted to India local time for calendar features.

## Regenerate the app’s hourly data asset

The original 15-minute CSV remains at the repository root. If it changes, rebuild the compact browser asset with:

```sh
node scripts/prepare-household-data.mjs
```

This writes `public/data/household-hourly.csv` for the app’s default dataset.

## Source map

- `src/App.tsx` and `src/styles.css`: responsive research workspace and charts.
- `lib/engine.mjs`: CSV normalization, hourly resampling, model training and metrics.
- `lib/forecast-worker.mjs`: keeps model training off the UI thread.
- `scripts/prepare-household-data.mjs`: builds the included hourly asset from the supplied quarter-hour CSV.
- `public/data/household-hourly.csv`: browser-ready included dataset.
