"""End-to-end check of the running GridLens build, and the source of the report's screenshots.

    npm run build && npx vite preview --port 4317 --strictPort &
    python3 report/scripts/e2e_check.py http://localhost:4317

Drives all five sections in Chrome, checks that a reload reuses the saved forecast, uploads invalid
CSVs, the 15-minute source CSV and the UCI household CSV, downloads the three exports, runs the monthly check, saves screenshots to report/figures/screens and writes everything it measured
(including the app's own JSON report) to report/results/.
"""
import json
import os
import sys
import time

from playwright.sync_api import sync_playwright, expect

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4317'
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOTS = os.path.join(ROOT, 'report', 'figures', 'screens')
OUT = os.path.join(ROOT, 'report', 'results')
os.makedirs(SHOTS, exist_ok=True); os.makedirs(OUT, exist_ok=True)
log, problems = [], []


def note(msg):
    print(msg); log.append(msg)


def check(cond, msg):
    note(('PASS ' if cond else 'FAIL ') + msg)
    if not cond:
        problems.append(msg)


def go(page, label):
    page.get_by_role('navigation').get_by_role('button', name=label).click()
    page.wait_for_timeout(400)


def shot(page, name, full=False, el=None):
    path = os.path.join(SHOTS, name + '.png')
    (el or page).screenshot(path=path, **({'full_page': full} if el is None else {}))
    note(f'screenshot {name}.png')


def wait_plan(page, timeout=180000):
    page.locator('.hero-figure').wait_for(timeout=timeout)
    page.locator('.progress-card').wait_for(state='detached', timeout=timeout)


def download(page, button_name, scope=None):
    with page.expect_download() as info:
        (scope or page).get_by_role('button', name=button_name).first.click()
    d = info.value
    path = os.path.join(OUT, d.suggested_filename)
    d.save_as(path)
    return path


with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome')
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=2, accept_downloads=True)
    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    for _ in range(30):
        try:
            page.goto(URL); break
        except Exception:
            time.sleep(1)
    t0 = time.time()
    wait_plan(page)
    note(f'built-in dataset forecast ready in {time.time() - t0:.1f} s')

    # ---------------- saved forecast: a reload reuses the result stored in IndexedDB
    page.locator('.toast').wait_for()
    check('saved in this browser' not in page.locator('.toast').inner_text(), 'the first visit trains the models')
    page.reload()
    t0 = time.time()
    wait_plan(page)
    reload_seconds = time.time() - t0
    page.locator('.toast').wait_for()
    check('saved in this browser' in page.locator('.toast').inner_text(), f'a reload reuses the saved forecast ({reload_seconds:.1f} s)')
    note(f'built-in dataset forecast ready after a reload in {reload_seconds:.1f} s')
    page.get_by_role('button', name='Dismiss message').click()

    # ---------------- 1. Next 24 hours
    check(page.get_by_text('Expected cost').first.is_visible(), 'plan page shows the expected cost')
    shot(page, 'plan_full', full=True)
    shot(page, 'plan_top')
    page.locator('.chart svg').first.hover(position={'x': 600, 'y': 150})
    shot(page, 'plan_chart', el=page.locator('section.card', has=page.locator('.chart')).first)
    appliance = page.locator('section.card', has_text='Best time to run an appliance')
    appliance.get_by_role('button', name='Water heater').click()
    shot(page, 'plan_appliance', el=page.locator('.grid-2').first)
    path = download(page, 'Download plan')
    lines = open(path).read().strip().split('\n')
    check(len(lines) == 25 and lines[0].startswith('timestamp,expected_kwh'), f'plan CSV has a header and 24 hours ({len(lines) - 1} rows)')
    rows = [l.split(',') for l in lines[1:]]
    check(all(float(r[2]) <= float(r[1]) <= float(r[3]) for r in rows), 'every exported hour lies inside its likely range')
    check(all(abs(max(0, float(r[1]) - float(r[4])) - float(r[5])) < 1e-9 for r in rows), 'exported grid import = max(0, use - solar) for every hour')

    # ---------------- 2. How accurate?
    go(page, 'How accurate?')
    shot(page, 'accuracy_full', full=True)
    shot(page, 'accuracy_top')
    table = page.locator('section.card', has_text='Every method, side by side')
    shot(page, 'accuracy_table', el=table)
    shot(page, 'accuracy_chart', el=page.locator('section.card', has_text='Forecast vs. what really happened'))
    path = download(page, 'Download predictions')
    check(sum(1 for _ in open(path)) > 1000, 'test-prediction CSV downloaded')
    monthly = page.locator('section.card', has_text='Does it hold up month after month?')
    t0 = time.time()
    monthly.get_by_role('button', name='Run monthly check').click()
    monthly.locator('table').wait_for(timeout=300000)
    note(f'monthly check finished in {time.time() - t0:.1f} s')
    shot(page, 'accuracy_monthly', el=monthly)
    shot(page, 'accuracy_mix_split', el=page.locator('.grid-2').first)

    # ---------------- 3. Usage patterns
    go(page, 'Usage patterns')
    shot(page, 'patterns_full', full=True)
    shot(page, 'patterns_top')

    # ---------------- 5. How it works (report export includes the monthly check run above)
    go(page, 'How it works')
    shot(page, 'how_full', full=True)
    shot(page, 'how_top')
    path = download(page, 'Download full report')
    report = json.load(open(path))
    check(report['evaluation']['rollingCheck'] is not None, 'JSON report includes the monthly check')
    os.replace(path, os.path.join(OUT, 'gridlens-report-builtin.json'))

    # ---------------- 4. Your data, CSV validation and upload
    go(page, 'Your data')
    shot(page, 'data_full', full=True)
    shot(page, 'data_top')
    bad = os.path.join(OUT, 'invalid-gap.csv')
    good_rows = open(os.path.join(ROOT, 'public', 'data', 'household-hourly.csv')).read().strip().split('\n')
    with open(bad, 'w') as f:
        f.write('\n'.join(good_rows[:400] + good_rows[401:1000]))   # one skipped hour
    page.locator('input[type=file]').set_input_files(bad)
    toast = page.locator('.toast.error')
    toast.wait_for()
    msg = toast.inner_text()
    check('gap' in msg or 'mixed interval' in msg, f'a CSV with a skipped hour is rejected: "{msg.strip()}"')
    check('Sample household' in page.locator('.side-data').inner_text(), 'the previous data stays loaded after a rejected upload')
    shot(page, 'upload_error')
    tiny = os.path.join(OUT, 'invalid-short.csv')
    open(tiny, 'w').write('\n'.join(good_rows[:200]))
    page.locator('input[type=file]').set_input_files(tiny)
    page.wait_for_timeout(300)
    check('600' in page.locator('.toast.error').inner_text(), 'a CSV with fewer than 600 readings is rejected')
    page.get_by_role('button', name='Dismiss message').click()

    original = os.path.join(ROOT, 'PV Short-Long Term Load Forecasting_2023_2024_15min.csv')
    t0 = time.time()
    page.locator('input[type=file]').set_input_files(original)
    page.locator('.progress-card').wait_for(timeout=20000)
    page.locator('.progress-card').wait_for(state='detached', timeout=300000)
    note(f'15-minute source CSV parsed and forecast in {time.time() - t0:.1f} s')
    side = page.locator('.side-data').inner_text()
    check('17,544 hours' in side, f'original 15-minute file aggregates to 17,544 hours ({side.splitlines()[2] if len(side.splitlines()) > 2 else side})')
    facts = page.locator('.facts').inner_text()
    check('70,176' in facts, 'Your data reports 70,176 original readings')
    shot(page, 'data_uploaded')
    go(page, 'How it works')
    path = download(page, 'Download full report')
    os.replace(path, os.path.join(OUT, 'gridlens-report-15min-upload.json'))

    # ---------------- a second household: the public UCI dataset, uploaded like any CSV
    uci = os.path.join(ROOT, 'report', 'data', 'uci-household-hourly-2007-2008.csv')
    t0 = time.time()
    page.locator('input[type=file]').set_input_files(uci)
    page.locator('.progress-card').wait_for(timeout=20000)
    page.locator('.progress-card').wait_for(state='detached', timeout=300000)
    note(f'UCI household CSV uploaded and forecast in {time.time() - t0:.1f} s')
    check('17,544 hours' in page.locator('.side-data').inner_text(), 'UCI household upload: 17,544 hours loaded')
    go(page, 'How accurate?')
    shot(page, 'accuracy_uci_table', el=page.locator('section.card', has_text='Every method, side by side'))
    go(page, 'How it works')
    path = download(page, 'Download full report')
    uci_report = json.load(open(path))
    os.replace(path, os.path.join(OUT, 'gridlens-report-uci-upload.json'))
    node_run = json.load(open(os.path.join(OUT, 'improvements-uci.json')))['runs']['improved']
    browser_mae = {m['name']: m['mae'] for m in uci_report['evaluation']['metrics']}
    check(all(abs(browser_mae[k] - v['mae']) < 1e-12 for k, v in node_run['metrics'].items()), 'UCI upload: browser metrics equal the Node.js run exactly')

    # ---------------- responsive layouts
    m = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
    mp = m.new_page()
    mp.on('pageerror', lambda e: errors.append(str(e)))
    mp.goto(URL)
    wait_plan(mp)
    width = mp.evaluate('document.documentElement.scrollWidth')
    check(width <= 390, f'no horizontal page overflow on a 390 px phone (scrollWidth {width})')
    shot(mp, 'mobile_plan')
    for label, name in (('How accurate?', 'mobile_accuracy'), ('Usage patterns', 'mobile_patterns'), ('Your data', 'mobile_data')):
        mp.get_by_role('button', name=label).click(); mp.wait_for_timeout(400)
        width = mp.evaluate('document.documentElement.scrollWidth')
        check(width <= 390, f'{label}: no horizontal page overflow on a phone (scrollWidth {width})')
        shot(mp, name)
    t = browser.new_context(viewport={'width': 820, 'height': 1180}, device_scale_factor=2)
    tp = t.new_page(); tp.goto(URL); wait_plan(tp)
    check(tp.evaluate('document.documentElement.scrollWidth') <= 820, 'no horizontal page overflow on an 820 px tablet')
    shot(tp, 'tablet_plan')

    check(not errors, f'no console or page errors ({errors[:3]})')
    browser.close()

json.dump({'log': log, 'problems': problems}, open(os.path.join(OUT, 'e2e-log.json'), 'w'), indent=1)
print('\nPROBLEMS:', problems or 'none')
