# GridLens Project Guide

## Research question

Can a compact weighted ensemble forecast the next hour of household electricity demand, and how do the observed demand patterns change by hour, weekday and month?

## Research source

Swati Anil Patil and Mukund Kulkarni, “A Hybrid Ensemble Machine Learning Framework for Short-Term Energy Demand Forecasting with Seasonal Consumption Analysis,” *International Journal of Artificial Intelligence and Machine Learning*, Vol. 6, Issue 8s (2026), pp. 995–1010.

The paper’s framework combines Linear Regression, Random Forest and XGBoost. It selects nonnegative weights that sum to one by minimizing validation RMSE and evaluates the final chronological 20% of the series. It reports MAE, RMSE and R² and analyzes seasonal and weekly demand behavior.

## Data used in this project

The source paper describes city-level hourly demand for Kolhapur from 2020 through 2024. Its data is not included with the paper. This project instead uses the supplied household CSV from January 2023 through December 2024 at 15-minute resolution.

There are 70,176 quarter-hour source rows and 17,544 hourly rows after aggregation. Quarter-hour load and solar generation are summed to hourly kWh. Temperature, relative humidity, occupancy and irradiance are averaged. Temperature is present throughout; relative humidity, irradiance and solar generation are missing for 2024. The live app shows those data limits and does not compare its household scores directly with the paper’s city-level scores.

## Forecast experiment

1. Calendar predictors encode the forecast hour, weekday, month, day of year and year.
2. Optional weather, occupancy and solar predictors use values from the preceding hour. Training-only medians fill missing values and a separate flag marks missing context.
3. Data remains in chronological order: first 64% for model training, next 16% for validation and final 20% for held-out testing.
4. Linear Regression, Random Forest and gradient-boosted trees produce separate forecasts.
5. A deterministic search over nonnegative weights in 0.02 steps chooses the blend with the lowest validation RMSE.
6. MAE, RMSE, R² and MAPE are reported on the final test block for each learner, the blend and reference baselines.

The forest uses 100 bootstrap trees, histogram splits and a browser-friendly depth cap of 12. The boosted model uses 100 depth-6 histogram trees at learning rate 0.30. It is XGBoost-style, not the XGBoost library itself, so the project is a research-inspired adaptation rather than an exact reproduction.

## Reading the interface

- **Overview:** next-hour estimate, held-out metrics, observed-versus-forecast chart and validation-selected weights.
- **Data & quality:** active source, time span, aggregation details, optional-field coverage and a row preview. Upload another complete 15-minute or hourly CSV here.
- **Model comparison:** base-model and ensemble metrics, time split and browser model settings.
- **Seasonality:** descriptive hourly, weekly and monthly demand averages from the complete dataset.
- **Methodology:** paper workflow, dataset distinction, implementation choices and limits on interpreting scores.

Use “Export forecasts” to save test predictions. “Export experiment report” includes source metadata, split boundaries, model settings, selected weights, feature coverage and held-out metrics.

## Interpretation limits

The data represents a household, not Kolhapur city demand. Its load scale and period differ from the paper. Seasonal plots are descriptive; they do not establish generalization to other homes or buildings. The browser tree models use constrained histogram splits and do not match the paper’s full library implementations. A single chronological test segment also cannot measure performance across every season or a new building.
