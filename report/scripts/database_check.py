"""End-to-end check of saved forecasts: the app in Chrome, the API and a real MongoDB server.

Use a throwaway local MongoDB, not the project's own database:

    mongod --dbpath <empty folder> --port 27099 &
    export MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=gridlens_check
    node scripts/seed-db.mjs
    npm run build && npx vite preview --port 4318 --strictPort &
    python3 report/scripts/database_check.py http://localhost:4318

Saves a screenshot to report/figures/screens and the list of checks to report/results/database-check.json.
"""
import json
import os
import sys

from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4318'
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOTS = os.path.join(ROOT, 'report', 'figures', 'screens')
log, problems = [], []


def check(cond, msg):
    line = ('PASS ' if cond else 'FAIL ') + msg
    print(line); log.append(line)
    if not cond:
        problems.append(msg)


def go(page, label):
    page.get_by_role('navigation').get_by_role('button', name=label).click()
    page.wait_for_timeout(800)


with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome')
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=2)
    page = ctx.new_page()
    errors, posted = [], []
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda r: posted.append(r.post_data or '') if r.method == 'POST' else None)

    status = ctx.request.get(URL + '/api/db-status').json()
    if status.get('database') != 'gridlens_check':
        sys.exit(f"Refusing to run: this check must use a database named gridlens_check, not {status.get('database')}.")
    check(status['connected'], 'the API is connected to MongoDB')
    before = status['collections']['forecast_runs']

    page.goto(URL)
    page.locator('.hero-figure').wait_for(timeout=180000)
    page.locator('.progress-card').wait_for(state='detached', timeout=180000)
    check(not posted, 'opening the app and forecasting sends nothing to the database')
    cost = page.locator('.hero-figure strong').inner_text()
    page.get_by_role('button', name='Save forecast').click()
    page.locator('.toast', has_text='Saved to the database').wait_for(timeout=15000)
    check(len(posted) == 1 and 'temperature' not in posted[0] and len(posted[0]) < 20000, f'saving sends one small request without meter readings ({len(posted[0])} bytes)')
    check(ctx.request.get(URL + '/api/db-status').json()['collections']['forecast_runs'] == before + 1, 'MongoDB holds one more forecast')

    go(page, 'Your data')
    card = page.locator('section.card', has_text='Saved forecasts')
    card.locator('tbody tr').first.wait_for()
    check(card.locator('tbody tr').count() == 1 and cost in card.inner_text(), f'the saved forecast is listed with the same cost ({cost})')
    page.reload()
    page.locator('.hero-figure').wait_for(timeout=60000)
    go(page, 'Your data')
    card.locator('tbody tr').first.wait_for()
    check(card.locator('tbody tr').count() == 1, 'it is still listed after a reload')
    page.get_by_role('button', name='Dismiss message').click() if page.locator('.toast').count() else None
    card.screenshot(path=os.path.join(SHOTS, 'saved_forecasts.png'))

    db = ctx.new_page()
    db.goto(URL + '/database.html')
    db.locator('.badge.ok').wait_for()
    check('Plan for' in db.locator('main').inner_text(), 'the database page lists the forecast saved in this browser')

    other = browser.new_context()
    second = other.new_page()
    second.goto(URL + '/database.html')
    second.locator('.badge.ok').wait_for()
    check('Plan for' not in second.locator('main').inner_text(), 'another browser cannot see it')
    check(other.request.get(URL + '/api/forecasts').status == 401, 'a request without a key is refused')

    card.get_by_role('button', name='Delete Plan for').click()
    card.get_by_text('Nothing saved yet').wait_for()
    check(ctx.request.get(URL + '/api/db-status').json()['collections']['forecast_runs'] == before, 'deleting it removes it from MongoDB')

    phone = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True).new_page()
    phone.goto(URL)
    phone.locator('.hero-figure').wait_for(timeout=180000)
    phone.get_by_role('button', name='Save forecast').click()
    phone.locator('.toast', has_text='Saved to the database').wait_for(timeout=15000)
    phone.get_by_role('button', name='Your data').click(); phone.wait_for_timeout(800)
    check(phone.evaluate('document.documentElement.scrollWidth') <= 390, 'no horizontal page overflow on a phone with a saved forecast')

    check(not errors, f'no console or page errors ({errors[:3]})')
    browser.close()

json.dump({'log': log, 'problems': problems}, open(os.path.join(ROOT, 'report', 'results', 'database-check.json'), 'w'), indent=1)
print('\nPROBLEMS:', problems or 'none')
