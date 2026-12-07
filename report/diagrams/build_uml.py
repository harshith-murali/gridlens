"""Builds GridLens.mdj, the StarUML project behind every UML figure in the report.

    python3 build_uml.py                          # writes GridLens.mdj
    StarUML image GridLens.mdj -f png -o "out/<%=filenamify(element.name)%>.png"
"""
import math
import os
from layout import Activity, Boxes, Sequence, asyn, call, create, frag, me, tw
from staruml import Mdj, PI2, center, clip_oval, clip_rect, ref

m = Mdj('GridLens')
root = m.own(m.root, 'UMLModel', name='GridLens Model')
pkg = {k: m.own(root, 'UMLPackage', name=k) for k in ('Use Cases', 'Logical View', 'Sequences', 'Activities', 'Architecture')}
user = m.own(pkg['Use Cases'], 'UMLActor', name='Household User')
host = m.own(pkg['Use Cases'], 'UMLActor', name='Static Web Host')


# ================================================================ use case diagram
def use_cases():
    p = pkg['Use Cases']
    d = m.own(p, 'UMLUseCaseDiagram', name='Use Case Diagram', ownedViews=[])
    subject = m.own(p, 'UMLUseCaseSubject', name='GridLens')
    m.node(d, 'UMLUseCaseSubjectView', subject, 150, 10, 530, 790)
    V, M = {}, {}

    def actor(k, o, x, y):
        M[k], V[k] = o, m.node(d, 'UMLActorView', o, x, y, 90, 84, classifier=True, suppressAttributes=True, suppressOperations=True)

    def uc(k, name, cx, cy, w=186):
        M[k] = m.own(p, 'UMLUseCase', name=name)
        V[k] = m.node(d, 'UMLUseCaseView', M[k], cx - w // 2, cy - 20, w, 40, classifier=True, suppressAttributes=True, suppressOperations=True)

    def assoc(a, k, via=()):
        o = m.own(M[a], 'UMLAssociation')
        o['end1'] = m.obj('UMLAssociationEnd', o, reference=ref(M[a])); o['end2'] = m.obj('UMLAssociationEnd', o, reference=ref(M[k]))
        # every association leaves the stick figure at the hand, never across the actor's name
        hand = (V[a]['left'] + V[a]['width'] / 2 + (20 if center(V[k])[0] > center(V[a])[0] else -20), V[a]['top'] + 27)
        m.edge(d, 'UMLAssociationView', o, V[a], V[k], [hand, *via, clip_oval(V[k], via[-1] if via else center(V[a]))], style=1, ends=True)

    def rel(kind, a, b, stub=False):
        o = m.own(M[a], 'UML' + kind, source=ref(M[a]), target=ref(M[b]))
        via = []
        if stub:  # leave and enter the ellipses at their left and right tips
            via = [(V[a]['left'] - 14, center(V[a])[1]), (V[b]['left'] + V[b]['width'] + 36, center(V[b])[1])]
        pts = [clip_oval(V[a], via[0] if via else center(V[b])), *via, clip_oval(V[b], via[-1] if via else center(V[a]))]
        m.edge(d, f'UML{kind}View', o, V[a], V[b], pts, style=1, label_at=(PI2, 10))

    database = m.own(p, 'UMLActor', name='MongoDB')
    actor('u', user, 10, 370); actor('h', host, 705, 37); actor('db', database, 705, 458)
    L, R = 290, 555
    rows = [('open', 'Open GridLens', 80), ('upload', 'Upload household CSV', 160), ('inspect', 'Inspect data quality', 240),
            ('cost', 'View electricity cost', 320), ('appl', 'Plan appliance timing', 395), ('view', 'View 24-hour forecast', 485),
            ('acc', 'View model accuracy', 595), ('pat', 'Analyse usage patterns', 680), ('how', 'Read how it works', 755)]
    for k, n, y in rows: uc(k, n, L, y)
    uc('load', 'Load built-in dataset', R, 80); uc('valid', 'Validate dataset', R, 160); uc('error', 'Show validation error', R, 240)
    uc('setup', 'Set tariff and panel size', R, 320, 210); uc('solar', 'View solar estimate', R, 430); uc('save', 'Save forecast', R, 485)
    uc('export', 'Export results', R, 540); uc('month', 'Run monthly check', R, 650)
    for k, *_ in rows: assoc('u', k, [(V[k]['left'] - 18, center(V[k])[1])])
    assoc('h', 'load'); assoc('db', 'save')
    rel('Include', 'open', 'load'); rel('Include', 'upload', 'valid'); rel('Extend', 'error', 'valid'); rel('Extend', 'setup', 'cost'); rel('Extend', 'save', 'view')
    for a, b in (('solar', 'view'), ('export', 'view'), ('export', 'acc'), ('month', 'acc')): rel('Extend', a, b, stub=True)


# ================================================================ class diagram
def classes():
    p = pkg['Logical View']
    d = m.own(p, 'UMLClassDiagram', name='Class Diagram', ownedViews=[])
    V, M = {}, {}

    def cls(k, name, stereo, x, y, w, attrs=(), ops=(), kind='UMLClass'):
        o = M[k] = m.own(p, kind, name=name, stereotype=stereo)
        for vis, n, t in attrs: m.own(o, 'UMLAttribute', 'attributes', name=n, type=t, visibility=vis)
        for vis, n, args, ret in ops:
            f = m.own(o, 'UMLOperation', 'operations', name=n, visibility=vis)
            for a in args.split(', ') if args else []:
                an, _, at = a.partition(': '); m.own(f, 'UMLParameter', 'parameters', name=an, type=at)
            if ret: m.own(f, 'UMLParameter', 'parameters', name='', type=ret, direction='return')
        h = 38 + (len(attrs) * 15 + 8) + (len(ops) * 15 + 8)
        V[k] = m.node(d, 'UMLClassView', o, x, y, w, h, classifier=True, suppressAttributes=not attrs, suppressOperations=not ops)
        if not attrs: V[k]['height'] -= 8
        if not ops: V[k]['height'] -= 8

    P, R = 'public', 'private'
    cls('app', 'App', 'component', 10, 190, 268,
        [(R, 'page', 'Page'), (R, 'rows', 'HourlyRow[*]'), (R, 'result', 'ForecastResult[0..1]'), (R, 'backtest', 'BacktestResult[0..1]'),
         (R, 'includeContext', 'boolean'), (R, 'systemKw', 'number'), (R, 'tariff', 'Tariff'), (R, 'busy', 'boolean')],
        [(R, 'startWorker', 'kind, data, useContext', ''), (R, 'runForecast', 'data, useContext', ''), (R, 'upload', 'file: File', ''),
         (R, 'savePlan', '', 'Promise'), (R, 'exportPlan', '', ''), (R, 'exportPredictions', '', ''), (R, 'exportReport', '', '')])
    kids = [('plan', 'PlanChart', 'hours'), ('hist', 'HistoryChart', 'points'), ('bars', 'MiniBars', 'values'),
            ('appl', 'AppliancePlanner', 'hours'), ('setup', 'SetupPanel', 'tariff'), ('how', 'HowItWorks', 'ready'), ('saved', 'SavedForecasts', 'runs')]
    pos = [(10, 10), (150, 10), (290, 10), (10, 515), (150, 515), (290, 515), (425, 515)]
    for (k, n, a), (x, y) in zip(kids, pos): cls(k, n, 'component', x, y, 128, [(P, a, {'hours': 'PlanHour[24]', 'points': 'TestPoint[*]', 'values': 'number[*]', 'tariff': 'Tariff', 'ready': 'boolean', 'runs': 'SavedRun[*]'}[a])])
    cls('worker', 'forecast-worker.mjs', 'module', 340, 140, 170, [], [(P, 'onmessage', 'event', '')])
    cls('engine', 'engine.mjs', 'module', 575, 10, 420,
        [(P, 'RANGE_LEVEL', 'number'), (P, 'timeBlocks', 'TimeBlock[6]'), (P, 'defaultTariff', 'Tariff'), (P, 'seasons', 'Season[4]'),
         (P, 'DEFAULT_OPTIONS', 'Options'), (P, 'TUNING_GRID', 'Candidates')],
        [(P, 'parseCSV', 'text: string', 'ParsedCSV'), (P, 'summarizeRows', 'rows', 'DataSummary'), (P, 'seasonalSummary', 'rows', 'SeasonalSummary'),
         (P, 'runForecast', 'rows, includeContext, progress, options', 'ForecastResult'), (P, 'runBacktest', 'rows, includeContext, progress, options', 'BacktestResult'),
         (P, 'solarProfile', 'rows, planTimestamps', 'SolarProfile'), (P, 'energyPlan', 'plan, solar, systemKw', 'PlanHour[24]'),
         (P, 'planCost', 'hours, tariff', 'PlanCost'), (P, 'applianceOptions', 'hours, tariff, appliance', 'Options'),
         (R, 'aggregateQuarterHours', 'sourceRows', 'HourlyRow[*]'), (R, 'buildSamples', 'rows, includeContext', 'Sample[*]'),
         (R, 'dayAheadFeatures', 'rows, index, timestamp', 'number[*]'), (R, 'trainModels', 'X, y, progress, prefix, config', 'TrainedModels'),
         (R, 'pickBest', 'candidates, fit, validationRmse', 'Best'),
         (R, 'fitLinear', 'X, y, ridge', 'Predictor'), (R, 'fitForest', 'binned, y, random, settings', 'Predictor'), (R, 'fitBoosting', 'binned, y, settings, validation', 'BoostingFit'),
         (R, 'chooseBlends', 'set, predictions', 'Blends'), (R, 'chooseWeights', 'actual, linear, forest, boosting', 'number[3]'), (R, 'score', 'actual, predicted', 'Metric')])
    cls('row', 'HourlyRow', 'dataType', 400, 305, 150, [(P, 'timestamp', 'string'), (P, 'load', 'number'), (P, 'temperature', 'number?'), (P, 'humidity', 'number?'), (P, 'occupancy', 'number?'), (P, 'irradiance', 'number?'), (P, 'pv', 'number?')])
    cls('result', 'ForecastResult', 'dataType', 640, 490, 200, [(P, 'weights', 'number[3]'), (P, 'blockWeights', 'number[6][3]'), (P, 'range', 'RangeInfo'), (P, 'split', 'Split'), (P, 'settings', 'Settings'), (P, 'tuning', 'Tuning[0..1]')])
    cls('cache', 'forecast-cache.mjs', 'module', 400, 640, 280, [], [(P, 'cacheKey', 'kind, rows, includeContext', 'string'), (P, 'readSaved', 'key', 'Promise'), (P, 'save', 'key, result', 'Promise')])
    cls('client', 'database.ts', 'module', 10, 640, 270, [], [(P, 'listForecasts', '', 'Promise'), (P, 'saveForecast', 'run', 'Promise'), (P, 'deleteForecast', 'id', 'Promise')])
    cls('api', 'api/forecasts.mjs', 'module', 330, 765, 220, [], [(P, 'handle', 'req, res, connect', 'Promise')])
    cls('server', 'server/forecasts.mjs', 'module', 715, 690, 270, [], [(P, 'ownerOf', 'key', 'string'), (P, 'cleanRun', 'body', 'SavedRun'), (P, 'saveRun', 'db, owner, body', 'Promise'), (P, 'listRuns', 'db, owner', 'Promise'), (P, 'deleteRun', 'db, owner, id', 'Promise')])
    cls('run', 'SavedRun', 'dataType', 1045, 685, 150, [(P, 'owner', 'string'), (P, 'label', 'string'), (P, 'settings', 'Settings'), (P, 'metrics', 'Metric[7]'), (P, 'plan', 'PlanHour[24]'), (P, 'createdAt', 'Date')])
    cls('metric', 'Metric', 'dataType', 1045, 470, 130, [(P, 'name', 'string'), (P, 'mae', 'number'), (P, 'rmse', 'number'), (P, 'r2', 'number'), (P, 'mape', 'number')])
    cls('hour', 'PlanHour', 'dataType', 1045, 10, 130, [(P, 'timestamp', 'string'), (P, 'hour', 'number'), (P, 'load', 'number'), (P, 'lower', 'number'), (P, 'upper', 'number'), (P, 'solar', 'number'), (P, 'grid', 'number'), (P, 'exported', 'number')])
    cls('tar', 'Tariff', 'dataType', 1045, 190, 130, [(P, 'normal', 'number'), (P, 'peak', 'number'), (P, 'offPeak', 'number'), (P, 'exportRate', 'number'), (P, 'peakFrom', 'hour'), (P, 'peakTo', 'hour')])
    cls('point', 'TestPoint', 'dataType', 1045, 345, 130, [(P, 'actual', 'number'), (P, 'forecast', 'number'), (P, 'lower', 'number'), (P, 'upper', 'number')])

    def line(kind, a, b, pts, stereo=None, at=(PI2, 10)):
        o = m.own(M[a], 'UML' + kind, source=ref(M[a]), target=ref(M[b]), **({'stereotype': stereo} if stereo else {}))
        m.edge(d, f'UML{kind}View', o, V[a], V[b], pts, label_at=at)

    def whole(a, b, pts, kind='composite', ma='', mb='1'):
        o = m.own(M[a], 'UMLAssociation')
        o['end1'] = m.obj('UMLAssociationEnd', o, reference=ref(M[a]), aggregation=kind, multiplicity=ma)
        o['end2'] = m.obj('UMLAssociationEnd', o, reference=ref(M[b]), multiplicity=mb, navigable='navigable')
        m.edge(d, 'UMLAssociationView', o, V[a], V[b], pts, ends=True)

    ax, ay = center(V['app'])
    for k, t in (('plan', 74), ('hist', 200)): whole('app', k, [(t, 190), (t, 71)])
    whole('app', 'bars', [(262, 190), (262, 130), (354, 130), (354, 71)])
    for k, t in (('appl', 74), ('setup', 200)): whole('app', k, [(t, 463), (t, 515)])
    whole('app', 'how', [(255, 463), (255, 495), (354, 495), (354, 515)]); whole('app', 'saved', [(270, 463), (270, 478), (489, 478), (489, 515)])
    line('Dependency', 'app', 'worker', [(278, 240), (340, 182)], 'create', at=(PI2, 14))
    line('Dependency', 'worker', 'engine', [(510, 165), (575, 165)], 'import')
    line('Dependency', 'worker', 'cache', [(510, 190), (560, 190), (560, 600), (560, 620), (560, 640)], 'import')
    line('Dependency', 'app', 'engine', [(278, 270), (575, 270)], 'import')
    whole('app', 'row', [(278, 375), (400, 375)], mb='*')
    line('Dependency', 'engine', 'result', [(740, 454), (740, 490)], 'create', at=(PI2, 18))
    whole('result', 'metric', [(840, 550), (1045, 550)], mb='7')
    whole('result', 'point', [(840, 525), (1025, 525), (1025, 390), (1045, 390)], mb='1..*')
    whole('result', 'hour', [(840, 505), (1008, 505), (1008, 90), (1045, 90)], mb='24')
    line('Dependency', 'app', 'client', [(10, 430), (-8, 430), (-8, 685), (10, 685)], 'import', at=(.569, 59))
    line('Dependency', 'saved', 'client', [(489, 576), (489, 608), (145, 608), (145, 640)], 'import', at=(-PI2, 10))
    line('Dependency', 'client', 'api', [(145, 731), (145, 795), (330, 795)], 'HTTPS', at=(PI2, 12))
    line('Dependency', 'api', 'server', [(550, 795), (715, 795)], 'import')
    line('Dependency', 'server', 'run', [(985, 750), (1045, 750)], 'create')
    line('Dependency', 'engine', 'tar', [(995, 245), (1045, 245)], 'use')


# ================================================================ sequence diagrams
def sequences():
    p = pkg['Sequences']
    S = lambda name, people, events, **k: Sequence(m, p, name, people, events, actor=user, **k)

    S('Dataset loading', [('user', 'Household User'), ('app', 'App'), ('host', ': StaticHost'), ('eng', 'engine.mjs'), ('w', 'w : Worker')], [
        call('user', 'app', 'open URL', [
            me('app', 'loadSettings()'),
            asyn('app', 'host', 'fetch(household-hourly.csv)'),
            frag('alt', ('response ok', [
                asyn('host', 'app', 'CSV text'),
                call('app', 'eng', 'parseCSV(text)', [], 'rows'),
                create('app', 'w', 'create'),
                asyn('app', 'w', 'postMessage(rows)'),
                frag('loop', ('training', [asyn('w', 'app', 'progress')])),
                asyn('w', 'app', 'result'),
            ]), ('response not ok', [me('app', 'setError(message)')])),
        ], 'plan or error message')])

    S('CSV upload and validation', [('user', 'Household User'), ('app', 'App'), ('file', 'f : File'), ('eng', 'engine.mjs'), ('w', 'w : Worker')], [
        call('user', 'app', 'choose CSV file', [
            frag('alt', ('size > 25 MB', [me('app', 'setError(too large)')]),
                 ('size <= 25 MB', [
                     call('app', 'file', 'text()', [], 'text'),
                     call('app', 'eng', 'parseCSV(text)', [me('eng', 'check every row')], 'rows or Error'),
                     frag('alt', ('valid CSV', [me('app', 'setRows(rows)'), create('app', 'w'), asyn('app', 'w', 'postMessage(rows)')]),
                          ('invalid CSV', [me('app', 'setError(message)')])),
                 ])),
        ], 'confirmation or error')])

    S('Preprocessing and aggregation', [('app', 'App'), ('parse', 'parseCSV'), ('help', 'row helpers'), ('agg', 'aggregateQuarterHours')], [
        call('app', 'parse', 'parseCSV(text)', [
            me('parse', 'strip BOM, split lines'),
            call('parse', 'help', 'splitCSVLine(header)', [], 'column map'),
            frag('loop', ('each data row', [
                call('parse', 'help', 'splitCSVLine(line)', [], 'fields'),
                call('parse', 'help', 'parseTimestamp(text)', [], 'IST wall time'),
                call('parse', 'help', 'numeric(value)', [], 'number or null'),
                me('parse', 'check constant interval')])),
            frag('opt', ('interval = 15 min', [
                call('parse', 'agg', 'aggregateQuarterHours(rows)', [
                    frag('loop', ('each four rows', [me('agg', 'sum load and solar'), me('agg', 'average context')]))], 'hourly rows')])),
        ], '{rows, sourceRows, cadence}')])

    S('Model training and weight selection', [('w', 'w : Worker'), ('run', 'runForecast'), ('train', 'trainModels'), ('fit', 'fit functions'), ('blend', 'chooseBlends')], [
        call('w', 'run', 'runForecast(rows)', [
            me('run', 'buildSamples()'),
            me('run', 'split 64/9.6/6.4/20'),
            call('run', 'train', 'trainModels(X, y, validation)', [
                me('train', 'training medians'),
                frag('loop', ('each candidate setting', [
                    call('train', 'fit', 'fitLinear / fitForest / fitBoosting', [], 'model'),
                    me('train', 'RMSE on blend block')])),
                me('train', 'pickBest() for each learner')], 'predict, settings'),
            me('run', 'predict blend set'),
            call('run', 'blend', 'chooseBlends(set, predictions)', [
                me('blend', 'chooseWeights(all)'),
                frag('loop', ('six 4-hour blocks', [me('blend', 'chooseWeights(block)')]))], '{fixed, byBlock}'),
            me('run', 'keep out-of-sample errors'),
        ], 'result')])

    S('24-hour forecast generation', [('app', 'App'), ('w', 'w : Worker'), ('run', 'runForecast'), ('fp', 'finalPredict'), ('eng', 'planning functions')], [
        asyn('app', 'w', 'postMessage(forecast)'),
        me('w', 'readSaved(cacheKey()): none'),
        call('w', 'run', 'runForecast(rows)', [
            me('run', 'refit with tuned settings'),
            frag('loop', ('24 hours', [
                me('run', 'dayAheadFeatures()'),
                call('run', 'fp', 'finalPredict(x)', [], '[linear, forest, boosting]'),
                me('run', 'blend by time block'),
                me('run', 'range from recent errors')])),
        ], 'result'),
        me('w', 'save(key, result)'),
        asyn('w', 'app', 'result'),
        call('app', 'eng', 'solarProfile(rows, hours)', [], 'solar per kW'),
        call('app', 'eng', 'energyPlan(plan, solar, kW)', [], 'hours with grid and export'),
        call('app', 'eng', 'planCost(hours, tariff)', [], 'cost and saving'),
        me('app', 'render PlanChart')])

    S('Model evaluation', [('user', 'Household User'), ('app', 'App'), ('w', 'w : Worker'), ('eng', 'engine.mjs')], [
        call('w', 'eng', 'runForecast(rows)', [
            me('eng', 'predict held-out 20%'),
            frag('loop', ('seven methods', [me('eng', 'score(actual, predicted)')])),
            me('eng', 'measure range coverage')], 'result'),
        asyn('w', 'app', 'result'),
        call('user', 'app', 'open How accurate?', [], 'metrics table and chart'),
        frag('opt', ('monthly check requested', [
            call('user', 'app', 'Run monthly check', [
                asyn('app', 'w', 'postMessage(backtest)'),
                call('w', 'eng', 'runBacktest(rows)', [
                    frag('loop', ('four folds', [me('eng', 'retrain on history'), me('eng', 'score next 720 h')]))], 'folds'),
                asyn('w', 'app', 'result')], 'monthly table')]))])

    S('Usage pattern analysis', [('user', 'Household User'), ('app', 'App'), ('eng', 'engine.mjs'), ('bars', 'b : MiniBars')], [
        call('user', 'app', 'open Usage patterns', [
            call('app', 'eng', 'summarizeRows(rows)', [], 'mean, min, max, missing'),
            call('app', 'eng', 'seasonalSummary(rows)', [
                frag('loop', ('each hourly row', [me('eng', 'add to hour, weekday, month')])),
                me('eng', 'average each group')], 'group averages'),
            call('app', 'bars', 'render(hours)', [], 'chart'),
            call('app', 'bars', 'render(months)', [], 'chart'),
            me('app', 'render seasons and week')], 'usage patterns')])

    S('Result export', [('user', 'Household User'), ('app', 'App'), ('save', 'saveFile'), ('url', ': URL API')], [
        call('user', 'app', 'click download', [
            frag('alt', ('24-hour plan', [me('app', 'exportPlan()')]),
                 ('test predictions', [me('app', 'exportPredictions()')]),
                 ('full report', [me('app', 'exportReport()')])),
            call('app', 'save', 'saveFile(name, value)', [
                call('save', 'url', 'createObjectURL(blob)', [], 'blob URL'),
                me('save', 'link.click()'),
                asyn('save', 'url', 'revokeObjectURL after 1 s')], 'done')], 'file and confirmation')])


# ================================================================ activity diagrams
def activities():
    p = pkg['Activities']
    # ---- overall
    a = Activity(m, p, 'Overall workflow', lanes=[('Household User', 200), ('GridLens page (main thread)', 270), ('Web Worker', 220)], height=830)
    U, G, W = 110, 345, 590
    a.start('s', U, 60); a.action('open', 'Open GridLens', U, 110); a.action('load', 'Load built-in CSV', G, 110)
    a.merge('mg', G, 170); a.action('parse', 'Parse and validate CSV', G, 225); a.decide('ok', G, 285)
    a.action('err', 'Read error message', U, 285); a.action('pick', 'Choose a CSV file', U, 170)
    a.bar('fork', 'UMLForkNode', 467, 355, 330)
    a.action('browse', 'Show progress and data pages', G, 420); a.action('train', 'Train and tune learners', W, 410)
    a.action('cal', 'Choose blends, size ranges', W, 460); a.action('fc', 'Refit and forecast 24 hours', W, 510)
    a.bar('join', 'UMLJoinNode', 467, 565, 330); a.action('cost', 'Estimate solar and cost', G, 615)
    a.action('show', 'Show the five sections', G, 665); a.action('view', 'Study the results', U, 665); a.decide('what', U, 725)
    a.action('dl', 'Build and save file', G, 725); a.end('e', U, 795)
    a.chain('s', 'open', 'load', 'mg', 'parse', 'ok'); a.flow('ok', 'err', 'invalid'); a.flow('err', 'pick'); a.flow('pick', 'mg')
    a.flow('ok', 'fork', 'valid', into=(G, 352)); a.flow('fork', 'browse', out=(G, 358)); a.flow('fork', 'train', out=(W, 358)); a.chain('train', 'cal', 'fc')
    a.flow('browse', 'join', into=(G, 562)); a.flow('fc', 'join', into=(W, 562)); a.flow('join', 'cost', out=(G, 568)); a.chain('cost', 'show', 'view', 'what')
    a.flow('what', 'dl', 'export'); a.flow('dl', 'show'); a.flow('what', 'e', 'finish')

    # ---- CSV upload
    a = Activity(m, p, 'CSV upload and validation')
    X, E = 220, 520
    a.start('s', X, 20); a.action('sel', 'Select a CSV file', X, 65); a.decide('size', X, 115); a.action('read', 'Read the file as text', X, 170)
    a.decide('lines', X, 220); a.action('head', 'Match column headings', X, 275); a.decide('cols', X, 325); a.merge('lm', X, 380)
    a.action('row', 'Read the next row', X, 430); a.decide('rowok', X, 485); a.decide('more', X, 545)
    a.decide('cad', X, 605); a.action('agg', 'Sum and average each hour', X, 665); a.merge('cm', X, 715); a.decide('cnt', X, 765)
    a.action('store', 'Replace the loaded data', X, 825); a.action('run', 'Start a new forecast', X, 875); a.end('e', X, 930)
    for k, y in (('e2', 220), ('e3', 325), ('e4', 485), ('e5', 765)): a.merge(k, E, y)
    a.action('err', 'Keep old data and show error', E, 825)
    a.chain('s', 'sel', 'size'); a.flow('size', 'read', 'size <= 25 MB'); a.flow('read', 'lines'); a.flow('lines', 'head', '601 to 140,001 lines'); a.flow('head', 'cols')
    a.flow('cols', 'lm', 'time and load found'); a.chain('lm', 'row', 'rowok'); a.flow('rowok', 'more', 'row valid'); a.flow('more', 'cad', 'no more rows')
    a.flow('more', 'lm', 'more rows', via=[(50, 545), (50, 380)]); a.flow('cad', 'agg', '15-minute'); a.flow('cad', 'cm', 'hourly', via=[(380, 605), (380, 715)]); a.chain('agg', 'cm', 'cnt')
    a.flow('cnt', 'store', '600 to 35,000 hours'); a.chain('store', 'run', 'e')
    a.flow('size', 'e2', 'too large', via=[(E, 115)]); a.flow('lines', 'e2', 'wrong length'); a.flow('cols', 'e3', 'column missing'); a.flow('rowok', 'e4', 'bad value, time or gap'); a.flow('cnt', 'e5', 'too few or many')
    a.chain('e2', 'e3', 'e4', 'e5', 'err'); a.end('e6', E, 930); a.flow('err', 'e6')

    # ---- preprocessing
    a = Activity(m, p, 'Data preprocessing')
    X, Y = 200, 480
    a.start('s', X, 20); a.action('a1', 'Strip byte-order mark and blank lines', X, 65); a.action('a2', 'Map headings to known fields', X, 115)
    a.action('a3', 'Convert times to one IST clock', X, 165); a.action('a4', 'Keep missing context as null', X, 215); a.decide('c', X, 270)
    a.action('q1', 'Group four quarter-hours', Y, 270); a.action('q2', 'Sum load and solar energy', Y, 320); a.action('q3', 'Average weather and occupancy', Y, 370)
    a.merge('mg', X, 420); a.action('b1', 'Skip the first 168 hours', X, 475); a.action('b2', 'Build 10 calendar features', X, 525)
    a.action('b3', 'Add four lagged load features', X, 575); a.decide('cx', X, 630); a.action('b4', 'Add context from 24 h earlier', Y, 630); a.action('b5', 'Add missing-value flags', Y, 680)
    a.merge('m2', X, 735); a.action('b6', 'Fill gaps with training medians', X, 790); a.end('e', X, 845)
    a.chain('s', 'a1', 'a2', 'a3', 'a4', 'c'); a.flow('c', 'q1', '15-minute'); a.chain('q1', 'q2', 'q3'); a.flow('q3', 'mg', via=[(Y, 420)]); a.flow('c', 'mg', 'hourly')
    a.chain('mg', 'b1', 'b2', 'b3', 'cx'); a.flow('cx', 'b4', 'context on'); a.flow('b4', 'b5'); a.flow('b5', 'm2', via=[(Y, 735)]); a.flow('cx', 'm2', 'context off'); a.chain('m2', 'b6', 'e')

    # ---- training
    a = Activity(m, p, 'Model training and ensemble selection')
    X, Y = 190, 500
    a.start('s', X, 20); a.action('a1', 'Build day-ahead samples', X, 65); a.action('a2', 'Split by time: 64 / 9.6 / 6.4 / 20%', X, 115)
    a.action('a3', 'Compute training medians', X, 165); a.action('a4', 'Fit LR for each ridge value', X, 215); a.action('a5', 'Cut features into 16 bins', X, 265)
    a.action('a6', 'Fit forests, depth 8/12/16', X, 315); a.action('a7', 'Fit boosting, four settings', X, 365); a.action('a8', 'Keep lowest blend-set RMSE', X, 415)
    a.action('b1', 'Search whole-day weights', Y, 65); a.merge('lm', Y, 120); a.decide('en', Y, 180); a.action('b2', 'Search block weights', Y, 245)
    a.merge('m2', Y, 300); a.decide('mo', Y, 355); a.action('c1', 'Measure error of each hour', Y, 415); a.action('c2', 'Keep errors for the ranges', Y, 465); a.end('e', Y, 520)
    a.action('b3', 'Use whole-day weights', 690, 245)
    a.chain('s', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'); a.flow('a8', 'b1', via=[(345, 415), (345, 65)]); a.chain('b1', 'lm', 'en')
    a.flow('en', 'b2', '20 or more samples'); a.flow('en', 'b3', 'fewer than 20', via=[(690, 180)]); a.flow('b2', 'm2'); a.flow('b3', 'm2', via=[(690, 300)]); a.flow('m2', 'mo'); a.flow('mo', 'lm', 'more blocks', via=[(385, 355), (385, 120)]); a.flow('mo', 'c1', 'all six blocks done'); a.chain('c1', 'c2', 'e')

    # ---- forecast
    a = Activity(m, p, 'Forecast generation')
    X, Y = 200, 490
    a.start('s', X, 20); a.action('a1', 'Refit with tuned settings', X, 65); a.merge('lm', X, 120); a.action('a2', 'Build features for next hour', X, 175)
    a.action('a3', 'Predict with three learners', X, 225); a.action('a4', 'Blend with block weights', X, 275); a.action('a5', 'Range from recent errors', X, 325); a.decide('mo', X, 385)
    a.decide('so', Y, 65); a.action('b1', 'Estimate solar per hour', Y, 130); a.action('b2', 'Set solar to zero', 700, 130); a.merge('m2', Y, 190)
    a.action('b3', 'Work out grid import and export', Y, 245); a.action('b4', 'Apply time-of-day tariff', Y, 295); a.action('b5', 'Find cheapest appliance start', Y, 345); a.action('b6', 'Show the 24-hour plan', Y, 395); a.end('e', Y, 450)
    a.chain('s', 'a1', 'lm', 'a2', 'a3', 'a4', 'a5', 'mo'); a.flow('mo', 'lm', 'hours left', via=[(40, 385), (40, 120)]); a.flow('mo', 'so', '24 hours done', via=[(345, 385), (345, 65)], side='below')
    a.flow('so', 'b1', 'solar readings', side='left'); a.flow('so', 'b2', 'no solar readings', via=[(700, 65)]); a.flow('b1', 'm2'); a.flow('b2', 'm2', via=[(700, 190)]); a.chain('m2', 'b3', 'b4', 'b5', 'b6', 'e')

    # ---- evaluation
    a = Activity(m, p, 'Model evaluation')
    X, Y = 200, 520
    a.start('s', X, 20); a.action('a1', 'Predict the held-out 20%', X, 65); a.action('a2', 'Form fixed and time-of-day blends', X, 115); a.action('a3', 'Form two simple baselines', X, 165)
    a.merge('lm', X, 220); a.action('a4', 'Compute MAE, RMSE, R2 and MAPE', X, 275); a.decide('mo', X, 330); a.action('a5', 'Measure range coverage', X, 395); a.action('a6', 'Show table and chart', X, 445)
    a.decide('mc', X, 500); a.merge('lm2', Y, 65); a.action('b1', 'Train on 85% of the history', Y, 120); a.action('b2', 'Tune and blend on last 15%', Y, 170)
    a.action('b3', 'Score the next 720 hours', Y, 220); a.decide('mo2', Y, 280); a.action('b4', 'Show the monthly table', Y, 345); a.merge('m3', X, 570); a.end('e', X, 620)
    a.chain('s', 'a1', 'a2', 'a3', 'lm', 'a4', 'mo'); a.flow('mo', 'lm', 'more methods', via=[(40, 330), (40, 220)]); a.flow('mo', 'a5', 'all seven scored'); a.chain('a5', 'a6', 'mc')
    a.flow('mc', 'lm2', 'monthly check requested', via=[(365, 500), (365, 65)]); a.chain('lm2', 'b1', 'b2', 'b3', 'mo2'); a.flow('mo2', 'lm2', 'more folds', via=[(680, 280), (680, 65)]); a.flow('mo2', 'b4', 'four folds done')
    a.flow('b4', 'm3', via=[(Y, 570)]); a.flow('mc', 'm3', 'not requested'); a.flow('m3', 'e')

    # ---- visualisation and export
    a = Activity(m, p, 'Visualisation and export', lanes=[('Household User', 210), ('GridLens page', 500)], height=660)
    U, G = 115, 330
    a.start('s', U, 60); a.merge('mg', U, 110); a.action('sel', 'Choose a section', U, 165); a.action('ren', 'Draw charts and tables', G, 165)
    a.action('st', 'Study the display', U, 225); a.decide('w', U, 285); a.action('set', 'Recalculate cost', 560, 225); a.decide('k', G, 345)
    a.action('x1', 'Build plan CSV', 290, 420); a.action('x2', 'Build test CSV', 440, 420); a.action('x3', 'Build JSON report', 600, 420); a.merge('m2', 440, 485)
    a.action('bl', 'Create a Blob URL and download', 440, 540); a.action('cf', 'Show confirmation', 440, 590)
    a.action('file', 'Receive the file', U, 590); a.end('e', U, 420)
    a.chain('s', 'mg', 'sel', 'ren'); a.flow('ren', 'st', via=[(G, 225)]); a.flow('st', 'w'); a.flow('w', 'set', 'change setting', via=[(560, 285)]); a.flow('set', 'ren', via=[(560, 165)])
    a.decide('w2', U, 345); a.flow('w', 'w2', 'else'); a.flow('w2', 'k', 'export'); a.flow('w2', 'e', 'finish')
    a.flow('k', 'x1', 'plan', via=[(330, 390), (290, 390)])
    a.decide('k2', 520, 345)
    a.flow('k', 'k2', 'other file'); a.flow('k2', 'x2', 'predictions', via=[(520, 380), (440, 380)], side='left'); a.flow('k2', 'x3', 'report', via=[(600, 345)])
    a.flow('x1', 'm2', via=[(290, 485)]); a.flow('x2', 'm2'); a.flow('x3', 'm2', via=[(600, 485)]); a.chain('m2', 'bl', 'cf', 'file'); a.flow('file', 'mg', via=[(28, 590), (28, 110)])


# ================================================================ component diagram
def components():
    p = pkg['Architecture']
    d = m.own(p, 'UMLComponentDiagram', name='Component Diagram', ownedViews=[])
    V, M = {}, {}
    flat = dict(classifier=True, suppressAttributes=True, suppressOperations=True)

    def comp(k, name, x, y, w=180, h=56):
        M[k] = m.own(p, 'UMLComponent', name=name); V[k] = m.node(d, 'UMLComponentView', M[k], x, y, w, h, stereotypeDisplay='decoration', **flat)

    def iface(k, name, cx, cy):
        M[k] = m.own(p, 'UMLInterface', name=name); V[k] = m.node(d, 'UMLInterfaceView', M[k], cx - 10, cy - 10, 20, 20, stereotypeDisplay='icon', **flat)

    def provide(a, i, pts):
        o = m.own(M[a], 'UMLInterfaceRealization', source=ref(M[a]), target=ref(M[i])); m.edge(d, 'UMLInterfaceRealizationView', o, V[a], V[i], pts)

    def need(a, i, pts):
        o = m.own(M[a], 'UMLDependency', source=ref(M[a]), target=ref(M[i])); m.edge(d, 'UMLDependencyView', o, V[a], V[i], pts)

    def dep(a, b, pts, st):
        o = m.own(M[a], 'UMLDependency', source=ref(M[a]), target=ref(M[b]), stereotype=st); m.edge(d, 'UMLDependencyView', o, V[a], V[b], pts, label_at=(PI2, 12))

    comp('browser', 'Browser File and Download APIs', 20, 20, 262); comp('ui', 'GridLens UI (App)', 20, 200); comp('charts', 'Dashboard and Chart Views', 20, 610, 230)
    comp('data', 'CSV and Data Processing', 330, 90, 210); comp('worker', 'Forecast Worker', 330, 200, 165); comp('eval', 'Ensemble and Evaluation', 600, 200, 210)
    comp('learn', 'Machine Learning Models', 330, 310, 210); comp('plan', 'Solar and Cost Planner', 330, 420, 200)
    comp('api', 'Forecast API', 330, 520, 165); comp('mongo', 'MongoDB', 600, 520, 210)
    M['csv'] = m.own(p, 'UMLArtifact', name='household-hourly.csv'); V['csv'] = m.node(d, 'UMLArtifactView', M['csv'], 630, 92, 160, 52, **flat)
    dep('ui', 'browser', [(60, 200), (60, 76)], 'use'); dep('ui', 'charts', [(90, 256), (90, 610)], 'use'); dep('api', 'mongo', [(495, 548), (600, 548)], 'use'); dep('data', 'csv', [(540, 118), (630, 118)], 'read')
    iface('i1', 'IForecast', 265, 228); provide('worker', 'i1', [(330, 228), (275, 228)]); need('ui', 'i1', [(200, 228), (255, 228)])
    iface('i2', 'IEngine', 550, 228); provide('eval', 'i2', [(600, 228), (560, 228)]); need('worker', 'i2', [(495, 228), (540, 228)])
    iface('i3', 'ILearner', 620, 338); provide('learn', 'i3', [(540, 338), (610, 338)]); need('eval', 'i3', [(705, 256), (705, 338), (630, 338)])
    iface('i4', 'IData', 265, 118); provide('data', 'i4', [(330, 118), (275, 118)]); need('ui', 'i4', [(160, 200), (160, 118), (255, 118)])
    iface('i5', 'IPlan', 265, 448); provide('plan', 'i5', [(330, 448), (275, 448)]); need('ui', 'i5', [(192, 256), (192, 448), (255, 448)])
    iface('i6', 'ISaved', 265, 548); provide('api', 'i6', [(330, 548), (275, 548)]); need('ui', 'i6', [(145, 256), (145, 548), (255, 548)])


# ================================================================ deployment diagram
def deployment():
    p = pkg['Architecture']
    d = m.own(p, 'UMLDeploymentDiagram', name='Deployment Diagram', ownedViews=[])
    flat = dict(classifier=True, suppressAttributes=True, suppressOperations=True)

    def node(name, st, x, y, w, h, box=None):
        o = m.own(p, 'UMLNode', name=name, stereotype=st); v = m.node(d, 'UMLNodeView', o, x, y, w, h, **flat)
        if box: v['containerView'] = ref(box[1]); box[1].setdefault('containedViews', []).append(ref(v))
        return o, v

    def art(name, x, y, w, box):
        o = m.own(box[0], 'UMLArtifact', name=name); v = m.node(d, 'UMLArtifactView', o, x, y, w, 42, **flat)
        v['containerView'] = ref(box[1]); box[1].setdefault('containedViews', []).append(ref(v)); return o, v

    def path(a, b, pts, label, at=(PI2, 10)):
        o = m.own(a[0], 'UMLCommunicationPath', name=label)
        o['end1'] = m.obj('UMLAssociationEnd', o, reference=ref(a[0])); o['end2'] = m.obj('UMLAssociationEnd', o, reference=ref(b[0]))
        m.edge(d, 'UMLCommunicationPathView', o, a[1], b[1], pts, label=label, ends=True, label_at=at)

    h = node('Web Host (Vercel)', 'device', 10, 10, 190, 405)
    for i, n in enumerate(['index.html', 'index.js', 'index.css', 'forecast-worker.js', 'household-hourly.csv', 'forecasts.mjs (API)']): art(n, 28, 78 + i * 54, 150, h)
    pc = node("User's Computer", 'device', 290, 10, 480, 470)
    b = node('Web Browser', 'executionEnvironment', 310, 75, 448, 295, pc)
    t = node('Main Thread', 'executionEnvironment', 328, 140, 170, 215, b); w = node('Worker Thread', 'executionEnvironment', 600, 140, 140, 120, b)
    art('React UI', 344, 200, 130, t); art('engine functions', 344, 250, 130, t); art('rows and results', 344, 300, 130, t)
    art('engine functions', 610, 200, 120, w); s = art('localStorage', 515, 300, 110, b); art('IndexedDB', 637, 300, 110, b)
    f = art('meter readings (CSV)', 325, 400, 170, pc); x = art('downloads (CSV, JSON)', 520, 400, 180, pc)
    mg = node('MongoDB Atlas', 'device', 10, 480, 190, 100); art('gridlens database', 28, 528, 150, mg)
    path(h, mg, [(105, 415), (105, 470)], '«TLS»', at=(PI2, 26))
    path(h, pc, [(200, 160), (290, 160)], '«HTTPS»'); path(t, w, [(505, 215), (600, 215)], 'postMessage', at=(PI2, 12))


# ================================================================ layered architecture (package diagram)
def architecture():
    p = m.own(root, 'UMLPackage', name='Layers')
    d = m.own(p, 'UMLPackageDiagram', name='System Architecture', ownedViews=[])
    flat = dict(classifier=True, suppressAttributes=True, suppressOperations=True)

    def pack(name, x, y, w, h):
        o = m.own(p, 'UMLPackage', name=name); return o, m.node(d, 'UMLPackageView', o, x, y, w, h)

    def parts(box, names, x, y, w, cols, gap=12, h=34):
        for i, n in enumerate(names):
            o = m.own(box[0], 'UMLComponent', name=n)
            v = m.node(d, 'UMLComponentView', o, x + (i % cols) * (w + gap), y + (i // cols) * (h + 10), w, h, stereotypeDisplay='decoration', **flat)
            v['containerView'] = ref(box[1]); box[1].setdefault('containedViews', []).append(ref(v))

    a = pack('Presentation layer (src/App.tsx)', 10, 10, 780, 130); parts(a, ['Next 24 hours', 'How accurate?', 'Usage patterns', 'Your data', 'How it works'], 24, 70, 142, 5, gap=10, h=40)
    b = pack('Concurrency layer (lib/forecast-worker.mjs)', 10, 190, 412, 110); parts(b, ['Forecast request', 'Monthly check request'], 24, 245, 182, 2, gap=8)
    s = pack('Server layer (api/, server/)', 530, 190, 260, 110); parts(s, ['Forecast API', 'MongoDB'], 540, 245, 115, 2, gap=10)
    c = pack('Analytics layer (lib/engine.mjs)', 10, 350, 780, 170); parts(c, ['CSV processing', 'Feature engineering', 'Learners and tuning', 'Ensemble and range', 'Evaluation', 'Usage patterns', 'Solar estimate', 'Cost and appliances'], 24, 405, 182, 4, gap=8, h=42)
    e = pack('Data layer (browser memory and storage)', 10, 570, 780, 115); parts(e, ['Built-in CSV', 'Uploaded CSV', 'Hourly rows', 'Saved settings', 'Cached results'], 24, 625, 142, 5, gap=10, h=42)

    def dep(x, y, pts, st):
        o = m.own(x[0], 'UMLDependency', source=ref(x[0]), target=ref(y[0]), stereotype=st); m.edge(d, 'UMLDependencyView', o, x[1], y[1], pts, label_at=(PI2, 34))

    dep(a, b, [(200, 140), (200, 190)], 'use'); dep(b, c, [(200, 300), (200, 350)], 'import'); dep(a, c, [(450, 140), (450, 372)], 'import'); dep(a, s, [(620, 140), (620, 190)], 'HTTPS'); dep(c, e, [(400, 520), (400, 592)], 'use')


# ================================================================ data-flow diagrams (Gane-Sarson)
def dfds():
    model = m.own(m.root, 'DFDDataFlowModel', name='Data Flow Model')
    b = Boxes(m, model, 'DFDDiagram', 'DFD Level 0', 'DFDDataFlow')
    b.box('u', 'DFDExternalEntity', 'Household User', 80, 130, 130, 170); b.box('g', 'DFDProcess', 'GridLens', 375, 130, 150, 190, '0'); b.box('h', 'DFDExternalEntity', 'Static Web Host', 660, 75, 130, 60); b.box('db', 'DFDExternalEntity', 'MongoDB', 660, 190, 130, 80)
    for y, lab, way in ((70, 'meter readings CSV', 1), (110, 'tariff and panel size', 1), (150, 'plan, accuracy, patterns', 0), (190, 'exported files, errors', 0)):
        (b.flow('u', 'g', lab, out=(145, y), into=(300, y)) if way else b.flow('g', 'u', lab, out=(300, y), into=(145, y), at=(-PI2, 10)))
    b.flow('h', 'g', 'sample CSV', out=(595, 75), into=(450, 75), at=(-PI2, 10)); b.flow('g', 'db', 'forecast to save', out=(450, 170), into=(595, 170)); b.flow('db', 'g', 'saved forecasts', out=(595, 210), into=(450, 210), at=(-PI2, 10))

    b = Boxes(m, model, 'DFDDiagram', 'DFD Level 1', 'DFDDataFlow')
    b.box('u', 'DFDExternalEntity', 'Household User', 80, 80, 120, 70); b.box('h', 'DFDExternalEntity', 'Static Web Host', 80, 230, 120, 60)
    b.box('p1', 'DFDProcess', 'Validate and aggregate', 320, 80, 130, 90, '1', wrap=True); b.box('d1', 'DFDDataStore', 'Hourly rows', 560, 80, 150, 40, 'D1')
    b.box('p2', 'DFDProcess', 'Train and test models', 580, 225, 130, 90, '2', wrap=True); b.box('d2', 'DFDDataStore', 'Forecast result', 580, 370, 150, 40, 'D2')
    b.box('p5', 'DFDProcess', 'Analyse usage patterns', 320, 225, 130, 90, '5', wrap=True)
    b.box('p3', 'DFDProcess', 'Plan solar and cost', 320, 510, 130, 90, '3', wrap=True); b.box('p4', 'DFDProcess', 'Show and export', 320, 370, 130, 90, '4', wrap=True)
    b.box('d3', 'DFDDataStore', 'Home settings', 85, 510, 150, 40, 'D3'); b.box('d4', 'DFDDataStore', 'MongoDB', 480, 455, 130, 40, 'D4'); b.box('u2', 'DFDExternalEntity', 'Household User', 80, 370, 120, 70)
    b.flow('u', 'p1', 'meter CSV'); b.flow('h', 'p1', 'sample CSV', via=[(200, 230), (200, 105)], into=(255, 105), at=(PI2, 44)); b.flow('p1', 'd1', 'hourly rows'); b.flow('d1', 'p2', 'rows', out=(580, 100), into=(580, 180), at=(PI2, 22)); b.flow('p2', 'd2', 'metrics, plan', at=(PI2, 44))
    b.flow('d1', 'p5', 'rows', via=[(495, 225)], out=(495, 100), at=(-.25, 50)); b.flow('p5', 'p4', 'averages', at=(PI2, 34)); b.flow('d2', 'p4', 'metrics, points'); b.flow('d2', 'p3', 'plan', via=[(580, 510)], at=(-.19, 53)); b.flow('p3', 'p4', 'cost, solar', at=(-PI2, 36))
    b.flow('p4', 'u2', 'pages, files', at=(-PI2, 10)); b.flow('u2', 'd3', 'settings', out=(80, 405), into=(80, 490), at=(PI2, 32)); b.flow('d3', 'p3', 'tariff, kW'); b.flow('p4', 'd4', 'saved plan', via=[(480, 400)], out=(385, 400), at=(-.29, 50), pos=2)


# ================================================================ flowcharts (ISO 5807)
def flowcharts():
    model = m.own(m.root, 'FCFlowchart', name='Flowcharts')
    b = Boxes(m, model, 'FCFlowchartDiagram', 'Forecasting Pipeline', 'FCFlow')
    X, Y, Z = 110, 350, 590
    b.box('s', 'FCTerminator', 'Start', X, 30, 110, 36); b.box('a', 'FCData', 'Hourly rows', X, 100, 160, 44); b.box('f', 'FCProcess', 'Build 24 day-ahead features', X, 175, 180, 48); b.box('sp', 'FCProcess', 'Split in time order', X, 250, 180, 40)
    for i, (k, t) in enumerate((('t1', 'Learning set 64%'), ('t2', 'Blend set 9.6%'), ('t3', 'Calibration set 6.4%'), ('t4', 'Test set 20%'))): b.box(k, 'FCData', t, Y, 70 + i * 120, 190, 44)
    b.box('l', 'FCPredefinedProcess', 'Train and tune learners', Z, 70, 190, 44); b.box('w', 'FCProcess', 'Choose blend weights', Z, 190, 190, 44); b.box('r', 'FCProcess', 'Collect range errors', Z, 310, 190, 44); b.box('e', 'FCProcess', 'Score on unseen data', Z, 430, 190, 44)
    b.box('rf', 'FCPredefinedProcess', 'Refit on all data', Y, 530, 190, 44); b.box('pl', 'FCDocument', '24-hour forecast', X, 530, 170, 54); b.box('x', 'FCTerminator', 'End', X, 620, 110, 36)
    b.chain('s', 'a', 'f', 'sp')
    for k, y in (('t1', 70), ('t2', 190), ('t3', 310), ('t4', 430)): b.flow('sp', k, via=[(225, 250), (225, y)])
    for k, t in (('t1', 'l'), ('t2', 'w'), ('t3', 'r'), ('t4', 'e')): b.flow(k, t)
    b.chain('l', 'w', 'r', 'e'); b.flow('e', 'rf', via=[(Z, 530)]); b.chain('rf', 'pl', 'x')

    b = Boxes(m, model, 'FCFlowchartDiagram', 'Ensemble Prediction', 'FCFlow')
    b.box('x', 'FCData', 'Features of hour h', 350, 40, 210, 50)
    for k, t, x in (('l', 'Linear regression', 110), ('f', 'Bagged forest', 350), ('b', 'Boosted trees', 590)): b.box(k, 'FCPredefinedProcess', t, x, 130, 180, 46)
    b.box('w', 'FCInternalStorage', 'Weights of six time blocks', 110, 230, 200, 50); b.box('bl', 'FCProcess', 'Weighted sum for block of h', 350, 230, 210, 46); b.box('z', 'FCProcess', 'Replace negatives by zero', 350, 315, 210, 46)
    b.box('sc', 'FCInternalStorage', 'Recent errors at each hour', 110, 400, 200, 50); b.box('rg', 'FCProcess', 'Add and subtract range', 350, 400, 210, 46); b.box('o', 'FCDocument', 'Forecast with likely range', 350, 490, 210, 58)
    for k, x in (('l', 110), ('b', 590)): b.flow('x', k, via=[(x, 40)])
    b.flow('x', 'f'); b.flow('f', 'bl'); b.flow('l', 'bl', via=[(110, 180), (290, 180)], into=(290, 207)); b.flow('b', 'bl', via=[(590, 230)]); b.flow('w', 'bl'); b.chain('bl', 'z', 'rg', 'o'); b.flow('sc', 'rg')


# ================================================================ high-level overview (C4 notation)
def overview():
    model = m.own(m.root, 'C4Model', name='Architecture Overview Model')
    d = m.own(model, 'C4Diagram', name='Architecture Overview', ownedViews=[])
    M, V = {}, {}

    def boundary(name, x, y, w, h):
        o = m.own(model, 'UMLPackage', name=name); m.node(d, 'UMLPackageView', o, x, y, w, h)

    def box(k, kind, name, tech, text, x, y, w, h=80, role=None):
        M[k] = m.own(model, kind, name=name, technology=tech, description=text)
        if role: M[k]['kind'] = role
        v = V[k] = m.view(kind + 'View', d, M[k], left=x, top=y, width=w, height=h, wordWrap=True)
        v['nameLabel'] = ref(m.label(v, name, bold=True)); v['technologyLabel'] = ref(m.label(v, f'[{tech}]' if tech else '', visible=bool(tech), size=12))
        v['descriptionLabel'] = ref(m.label(v, text, size=12, wordWrap=True)); d['ownedViews'].append(v)

    def rel(a, b, pts, text='', at=None):
        """Arrow from a to b; at = centre of its label."""
        o = m.own(M[a], 'C4Relationship', source=ref(M[a]), target=ref(M[b]), description=text)
        v = m.view('C4RelationshipView', d, o, tail=ref(V[a]), head=ref(V[b]), lineStyle=0, points=';'.join(f'{x}:{y}' for x, y in pts))
        alpha, dist = PI2, 12
        if at:   # StarUML stores a label as an angle and a distance from the middle of the line
            (x1, y1), (x2, y2) = pts[len(pts) // 2 - 1], pts[len(pts) // 2]
            ox, oy = at[0] - (x1 + x2) / 2, at[1] - (y1 + y2) / 2
            alpha, dist = math.atan2(-oy, ox) - math.atan2(y1 - y2, x2 - x1), math.hypot(ox, oy)
        v['descriptionLabel'] = ref(m.edge_label(v, o, text, alpha, dist, visible=bool(text))); v['technologyLabel'] = ref(m.edge_label(v, o, '', visible=False))
        d['ownedViews'].append(v)

    boundary('Web host (Vercel)', 212, 0, 310, 122); boundary("Web browser on the user's computer", 8, 176, 842, 486); boundary('Forecasting pipeline', 20, 502, 818, 148)
    box('repo', 'C4SoftwareSystem', 'Source Repository', 'GitHub', 'Code and tests', 4, 34, 138, 74)
    box('site', 'C4Container', 'Static Site', 'Built files', 'Page and sample data', 226, 34, 130, 74)
    box('api', 'C4Container', 'Forecast API', 'Node.js', 'Saves and lists forecasts', 378, 34, 130, 74, role='serverless-function')
    box('mongo', 'C4Container', 'MongoDB', 'Atlas database', 'Saved forecasts', 596, 28, 120, 84, role='database')
    box('user', 'C4Person', 'Household User', '', 'Plans the next 24 hours', 732, 20, 120, 90)
    box('ui', 'C4Container', 'User Interface', 'React and TypeScript', 'Next 24 hours, How accurate?, Usage patterns, Your data, How it works', 30, 222, 798, 68, role='client-webapp')
    box('data', 'C4Container', 'Data Processing', 'JavaScript', 'Checks the CSV, builds hourly rows and patterns', 30, 356, 180, role='client-webapp')
    box('plan', 'C4Container', 'Energy Planner', 'JavaScript', 'Solar, grid cost and appliance timing', 232, 356, 180, role='client-webapp')
    box('work', 'C4Container', 'Forecast Worker', 'Web Worker', 'Trains and tests models in the background', 434, 356, 180, role='client-webapp')
    box('store', 'C4Container', 'Browser Storage', '', 'Settings (localStorage), results (IndexedDB)', 688, 352, 140, 88, role='database')
    for k, name, text, x in (('p1', 'Day-Ahead Features', 'Past use, calendar, weather and activity', 34), ('p2', 'Three Learners', 'Linear regression, forest, boosted trees', 241),
                             ('p3', 'Time-of-Day Blend', 'Own weights for each four-hour block', 448), ('p4', 'Ranges and Scores', '90% likely range, test on unseen data', 653)):
        box(k, 'C4Component', name, '', text, x, 556, 175, 70)
    rel('repo', 'site', [(142, 71), (226, 71)], 'Vite build', (176, 60)); rel('site', 'ui', [(291, 108), (291, 222)], 'page, scripts, sample CSV', (206, 148))
    rel('ui', 'api', [(415, 222), (415, 108)], 'forecast to save', (358, 148)); rel('api', 'ui', [(475, 108), (475, 222)], 'saved forecasts', (530, 148))
    rel('api', 'mongo', [(508, 58), (596, 58)], 'save', (558, 47)); rel('mongo', 'api', [(596, 86), (508, 86)], 'load', (558, 98))
    rel('user', 'ui', [(757, 110), (757, 222)], 'CSV, settings', (708, 148)); rel('ui', 'user', [(787, 222), (787, 110)], 'plan, files', (824, 148))
    rel('ui', 'data', [(55, 290), (55, 356)], 'CSV text', (89, 323)); rel('data', 'ui', [(135, 356), (135, 290)], 'hourly rows', (176, 323))
    rel('ui', 'plan', [(247, 290), (247, 356)], 'forecast, tariff', (297, 323)); rel('plan', 'ui', [(358, 356), (358, 290)], 'cost plan', (394, 323))
    rel('ui', 'work', [(452, 290), (452, 356)], 'hourly rows', (493, 323)); rel('work', 'ui', [(548, 356), (548, 290)], 'progress, result', (602, 323))
    rel('ui', 'store', [(722, 290), (722, 352)]); rel('store', 'ui', [(795, 352), (795, 290)], 'settings', (758, 321))
    rel('work', 'store', [(614, 386), (688, 386)], 'results', (647, 374)); rel('store', 'work', [(688, 411), (614, 411)])
    rel('work', 'p1', [(460, 436), (460, 472), (203, 472), (203, 556)], 'hourly rows', (330, 461)); rel('p4', 'work', [(740, 556), (740, 472), (585, 472), (585, 436)], 'forecast, scores', (663, 461))
    rel('p1', 'p2', [(209, 591), (241, 591)]); rel('p2', 'p3', [(416, 591), (448, 591)]); rel('p3', 'p4', [(623, 591), (653, 591)])


use_cases(); classes(); sequences(); activities(); components(); deployment(); architecture(); dfds(); flowcharts(); overview()
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'GridLens.mdj')
m.save(out)
print('wrote', out)
