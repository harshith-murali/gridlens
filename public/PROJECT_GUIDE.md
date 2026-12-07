# GridLens Project Guide

## What GridLens does

GridLens predicts a home's electricity use for every hour of the next day, shows a likely range for each hour, estimates rooftop-solar output and the day's cost, and suggests the cheapest time to run appliances you can shift. All forecasting runs in the browser, and uploaded files are never sent anywhere. If you press “Save forecast”, the finished plan, your rates and the accuracy scores are stored in a MongoDB database.

## Data

The sample is one household's readings from January 2023 to December 2024, recorded every 15 minutes (70,176 rows) and combined into 17,544 hourly rows. Use and solar output are added up for each hour; temperature, humidity, occupancy and sunlight are averaged. Humidity, sunlight and solar readings are missing for 2024.

The sample's solar column comes from a system much larger than one home and stops at the end of 2023, so GridLens uses only the daily solar shape, scaled to the panel size you choose.

## How a forecast is made

1. For each hour, GridLens notes the hour of day, weekday, month and season, plus use at the same hour yesterday, two days ago and last week, and yesterday's average. Optionally it adds yesterday's weather and activity readings for the same hour. Every clue is at least a day old, so all 24 hours of tomorrow can be forecast at once.
2. The data is split by time: 64% to learn, 9.6% to choose how to mix the methods, 6.4% to size the likely ranges and the final 20% for testing.
3. Three methods learn from the first part: a simple trend line, a forest of 100 decision trees and a boosting method of 100 trees that each correct the last.
4. A separate mix of the three is chosen for each four-hour part of the day.
5. Typical misses for each hour of the day set the size of the likely range, calibrated so the real value lands inside about 90% of the time.
6. Everything is scored on the final 20%. The models are then relearned from all the data to make the real plan.
7. An optional monthly check repeats the whole process at four points in time and tests on the month after each.

## Reading the pages

- **Next 24 hours:** expected use per hour with likely range, solar output and rate band; expected cost and solar saving; best time for an appliance; your panel size and electricity rates.
- **How accurate?:** a plain verdict, forecast-versus-actual chart, every method side by side, the time-of-day mix, the fair-test split and the monthly check.
- **Usage patterns:** average use by hour, weekday and month.
- **Your data:** what is loaded, how complete each reading is, a preview, your saved forecasts and the upload format.
- **How it works:** a plain-language explanation and a jargon buster.

## Limits

- The sample is one household; other homes will behave differently.
- Solar is a typical-day estimate, not a weather forecast.
- The default electricity rates are examples. Enter your own from your bill. Fixed charges and taxes are not included.
- The tree methods are lightweight browser versions and may differ slightly from full Python libraries.
