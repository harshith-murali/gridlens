"""Result charts for the report, drawn only from files the GridLens app exported.

    python3 report/scripts/result_figures.py

Inputs (written by e2e_check.py through the app's own download buttons):
    report/results/gridlens-test-predictions.csv   held-out test hours
    report/results/gridlens-report-builtin.json    metrics, weights, ranges, monthly check
Outputs: report/figures/results/*.png and report/results/derived-metrics.json
"""
import csv
import json
import os
from datetime import datetime

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
RES, OUT = os.path.join(ROOT, 'results'), os.path.join(ROOT, 'figures', 'results')
os.makedirs(OUT, exist_ok=True)

BLUE, ORANGE, AQUA, YELLOW = '#257de0', '#f47230', '#00b894', '#f2a600'
INK, MUTED, GRID, BAND = '#191919', '#666666', '#e6e6e6', '#cce3fd'
plt.rcParams.update({
    'font.family': 'DejaVu Sans', 'font.size': 10, 'axes.edgecolor': MUTED, 'axes.labelcolor': INK,
    'xtick.color': MUTED, 'ytick.color': MUTED, 'axes.spines.top': False, 'axes.spines.right': False,
    'axes.grid': True, 'grid.color': GRID, 'grid.linewidth': 0.8, 'axes.axisbelow': True,
    'legend.frameon': False, 'savefig.dpi': 220, 'savefig.bbox': 'tight',
})

rows = list(csv.DictReader(open(os.path.join(RES, 'gridlens-test-predictions.csv'))))
t = [datetime.fromisoformat(r['timestamp']) for r in rows]
col = {k: np.array([float(r[k]) for r in rows]) for k in rows[0] if k != 'timestamp'}
actual, fc, lo, hi = col['actual_kwh'], col['forecast_kwh'], col['likely_low_kwh'], col['likely_high_kwh']
report = json.load(open(os.path.join(RES, 'gridlens-report-builtin.json')))
metrics = {m['name']: m for m in report['evaluation']['metrics']}
hours = np.array([d.hour for d in t])

# The baseline "same hour yesterday" is the actual value 24 test hours earlier (test hours are contiguous).
yday = np.full_like(actual, np.nan); yday[24:] = actual[:-24]

# ---------------------------------------------------------------- 1. actual vs forecast, last 14 days
n = 24 * 14
fig, ax = plt.subplots(figsize=(10, 3.6))
ax.fill_between(t[-n:], lo[-n:], hi[-n:], color=BAND, lw=0, label='90% likely range')
ax.plot(t[-n:], actual[-n:], color=INK, lw=1.3, label='Actual')
ax.plot(t[-n:], fc[-n:], color=BLUE, lw=1.6, label='GridLens forecast (day ahead)')
ax.set_ylabel('kWh per hour'); ax.set_ylim(0, None)
ax.legend(loc='lower left', bbox_to_anchor=(0, 1.0), ncol=3)
import matplotlib.dates as mdates
ax.xaxis.set_major_locator(mdates.DayLocator(interval=2)); ax.xaxis.set_major_formatter(mdates.DateFormatter('%d %b'))
ax.set_xlim(t[-n], t[-1])
fig.savefig(os.path.join(OUT, 'actual_vs_forecast.png')); plt.close(fig)

# ---------------------------------------------------------------- 2. scatter
fig, ax = plt.subplots(figsize=(4.6, 4.4))
ax.scatter(actual, fc, s=6, color=BLUE, alpha=0.35, lw=0)
m = max(actual.max(), fc.max()) * 1.03
ax.plot([0, m], [0, m], color=MUTED, lw=1, ls='--')
ax.text(m * 0.97, m * 0.9, 'perfect forecast', color=MUTED, ha='right', fontsize=9, rotation=40)
ax.set_xlim(0, m); ax.set_ylim(0, m); ax.set_aspect('equal')
ax.set_xlabel('Actual (kWh)'); ax.set_ylabel('Forecast (kWh)')
ax.set_title(f"{len(actual):,} held-out hours, R² = {metrics['Time-of-day mix']['r2']:.3f}", fontsize=10, color=INK, loc='left')
fig.savefig(os.path.join(OUT, 'scatter.png')); plt.close(fig)

# ---------------------------------------------------------------- 3. method comparison
names = [('Linear Regression', 'Linear\nregression'), ('Random Forest', 'Random\nforest'), ('XGBoost-style boosting', 'Boosting'),
         ('Fixed mix', 'One-mix\nblend'), ('Time-of-day mix', 'GridLens\n(time-of-day)'), ('Same hour yesterday', 'Same hour\nyesterday'),
         ('Same hour last week', 'Same hour\nlast week')]
fig, ax = plt.subplots(figsize=(9, 3.4))
x = np.arange(len(names)); w = 0.38
mae = [metrics[k]['mae'] for k, _ in names]; rmse = [metrics[k]['rmse'] for k, _ in names]
b1 = ax.bar(x - w / 2 - 0.01, mae, w, color=BLUE, label='MAE')
b2 = ax.bar(x + w / 2 + 0.01, rmse, w, color=ORANGE, label='RMSE')
for bars in (b1, b2):
    for b in bars:
        ax.text(b.get_x() + b.get_width() / 2, b.get_height() + 0.0012, f'{b.get_height():.3f}', ha='center', fontsize=7.5, color=INK)
ax.set_xticks(x, [l for _, l in names], fontsize=8.5); ax.set_ylabel('kWh per hour (lower is better)')
ax.legend(loc='upper left'); ax.grid(axis='x', visible=False)
fig.savefig(os.path.join(OUT, 'method_comparison.png')); plt.close(fig)

# ---------------------------------------------------------------- 4. error and coverage by hour of day
by_hour_mae = [np.mean(np.abs(actual[hours == h] - fc[hours == h])) for h in range(24)]
ok = ~np.isnan(yday)
by_hour_yday = [np.mean(np.abs(actual[(hours == h) & ok] - yday[(hours == h) & ok])) for h in range(24)]
inside = (actual >= lo) & (actual <= hi)
cover = [inside[hours == h].mean() * 100 for h in range(24)]
fig, (a1, a2) = plt.subplots(1, 2, figsize=(10, 3.3))
a1.plot(range(24), by_hour_yday, color=ORANGE, lw=2, marker='o', ms=4, label='Same hour yesterday')
a1.plot(range(24), by_hour_mae, color=BLUE, lw=2, marker='o', ms=4, label='GridLens')
a1.set_xticks(range(0, 24, 3)); a1.set_xlabel('Hour of day'); a1.set_ylabel('MAE (kWh)'); a1.set_ylim(0, None)
a1.legend(loc='upper left'); a1.set_title('Average error by hour', fontsize=10, loc='left', color=INK)
a2.bar(range(24), cover, color=BLUE, width=0.75)
a2.axhline(90, color=INK, lw=1, ls='--'); a2.text(23.6, 91.2, 'target 90%', ha='right', fontsize=8.5, color=INK)
a2.set_ylim(60, 100); a2.set_xticks(range(0, 24, 3)); a2.set_xlabel('Hour of day'); a2.set_ylabel('Hours inside range (%)')
a2.set_title('Likely-range coverage by hour', fontsize=10, loc='left', color=INK); a2.grid(axis='x', visible=False)
fig.tight_layout(); fig.savefig(os.path.join(OUT, 'error_coverage_by_hour.png')); plt.close(fig)

# ---------------------------------------------------------------- 5. rolling monthly check
folds = report['evaluation']['rollingCheck']['folds']
labels = [datetime.fromisoformat(f['start']).strftime('%d %b') + '–\n' + datetime.fromisoformat(f['end']).strftime('%d %b %Y') for f in folds]
series = [('timeOfDayMix', 'GridLens (time-of-day)', BLUE), ('fixedMix', 'One-mix blend', AQUA),
          ('sameHourYesterday', 'Same hour yesterday', ORANGE), ('sameHourLastWeek', 'Same hour last week', YELLOW)]
fig, ax = plt.subplots(figsize=(9, 3.3))
x = np.arange(len(folds)); w = 0.2
for i, (k, lab, c) in enumerate(series):
    ax.bar(x + (i - 1.5) * (w + 0.01), [f[k] for f in folds], w, color=c, label=lab)
ax.set_xticks(x, labels, fontsize=8.5); ax.set_ylabel('MAE (kWh per hour)'); ax.grid(axis='x', visible=False)
ax.legend(ncol=4, loc='upper center', bbox_to_anchor=(0.5, 1.13), fontsize=8.5)
fig.savefig(os.path.join(OUT, 'rolling_check.png')); plt.close(fig)

# ---------------------------------------------------------------- 6. residual distribution
res = actual - fc
fig, ax = plt.subplots(figsize=(5, 3.2))
ax.hist(res, bins=60, color=BLUE, edgecolor='white', linewidth=0.4)
ax.axvline(0, color=INK, lw=1)
ax.set_xlabel('Actual − forecast (kWh)'); ax.set_ylabel('Hours'); ax.grid(axis='x', visible=False)
fig.savefig(os.path.join(OUT, 'residuals.png')); plt.close(fig)

derived = {
    'test_hours': len(actual), 'test_start': rows[0]['timestamp'], 'test_end': rows[-1]['timestamp'],
    'coverage': float(inside.mean()), 'mean_width': float(np.mean(hi - lo)),
    'residual_mean': float(res.mean()), 'residual_median': float(np.median(res)),
    'abs_error_p50': float(np.percentile(np.abs(res), 50)), 'abs_error_p90': float(np.percentile(np.abs(res), 90)),
    'worst_hour_mae': int(np.argmax(by_hour_mae)), 'worst_hour_mae_value': float(max(by_hour_mae)),
    'best_hour_mae': int(np.argmin(by_hour_mae)), 'best_hour_mae_value': float(min(by_hour_mae)),
    'coverage_by_hour_min': float(min(cover)), 'coverage_by_hour_max': float(max(cover)),
    'coverage_min_hour': int(np.argmin(cover)), 'coverage_max_hour': int(np.argmax(cover)),
    'evening_mae_18_22': float(np.mean(np.abs(res[(hours >= 18) & (hours < 22)]))),
    'night_mae_0_6': float(np.mean(np.abs(res[hours < 6]))),
}
json.dump(derived, open(os.path.join(RES, 'derived-metrics.json'), 'w'), indent=1)
print(json.dumps(derived, indent=1))
