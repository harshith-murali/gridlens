import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  Activity, ArrowDownToLine, ArrowRight, BarChart3, BookOpen, CalendarDays, Check,
  ChevronRight, CircleHelp, Clock3, CloudSun, Database, Droplets, FlaskConical,
  Gauge, LayoutDashboard, LoaderCircle, Play, ShieldCheck, Sun, Thermometer,
  Upload, X, Zap, Lightbulb,
} from 'lucide-react';
// @ts-ignore The parsing and forecasting modules are shared with the browser worker.
import { parseCSV, seasonalSummary, summarizeRows } from '../lib/engine.mjs';

const navigation = [
  ['Overview', LayoutDashboard, 'The forecast at a glance'],
  ['Your data', Database, 'What was loaded and what is missing'],
  ['Compare methods', BarChart3, 'Which prediction method did best'],
  ['Usage patterns', CalendarDays, 'When electricity is used most'],
  ['How it works', BookOpen, 'How the forecast is made'],
] as const;

const modelNames: Record<string, string> = {
  'Linear Regression': 'Simple trend line',
  'Random Forest': 'Many decision trees (Random Forest)',
  'XGBoost-style boosting': 'Step-by-step corrected trees (Boosting)',
  'Weighted ensemble': 'Combined forecast',
  'Previous hour baseline': 'Just repeat the last hour',
};
const friendly = (name: string) => modelNames[name] ?? name.replace(/^Same hour yesterday.*/i, 'Copy the same hour yesterday');

const fmt = (value: number | null | undefined, digits = 2) => Number.isFinite(value)
  ? Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  : '—';

function clockLabel(value: string) {
  const date = new Date(`${value}:00Z`);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(date);
}

function fullDate(value: string) {
  const date = new Date(`${value}:00Z`);
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }).format(date);
}

function hourLabel(hour: number) {
  const suffix = hour < 12 ? 'am' : 'pm';
  return `${hour % 12 === 0 ? 12 : hour % 12} ${suffix}`;
}

function saveFile(name: string, value: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A short plain-English explanation box. */
function Explain({ children, title = 'What this means' }: { children: ReactNode; title?: string }) {
  return <div className="explain"><Lightbulb size={17} /><div><strong>{title}</strong><p>{children}</p></div></div>;
}

/** Inline help: a term with a hover/tap definition. */
function Term({ children, tip }: { children: ReactNode; tip: string }) {
  return <span className="term" tabIndex={0} title={tip}>{children}<CircleHelp size={12} /></span>;
}

function Chart({ points, windowSize }: { points: any[]; windowSize: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const view = points.slice(-windowSize);
  if (!view.length) return <div className="empty-chart">Press “Run forecast” to see the chart.</div>;
  const W = 1060; const H = 300; const L = 58; const R = 20; const T = 22; const B = 38;
  const max = Math.max(...view.flatMap(point => [point.actual, point.forecast]), 1) * 1.12;
  const x = (index: number) => L + index * (W - L - R) / Math.max(1, view.length - 1);
  const y = (value: number) => H - B - value / max * (H - T - B);
  const path = (key: string) => view.map((point, index) => `${index ? 'L' : 'M'}${x(index)},${y(point[key])}`).join(' ');
  const pick = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const svgX = (event.clientX - box.left) * W / box.width;
    setHover(Math.max(0, Math.min(view.length - 1, Math.round((svgX - L) * (view.length - 1) / (W - L - R)))));
  };
  const selected = hover == null ? null : view[hover];
  return <div className="chart-shell">
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Actual electricity use compared with the predicted use" onMouseMove={pick} onMouseLeave={() => setHover(null)}>
      {[0, 1, 2, 3, 4].map(tick => {
        const value = max * tick / 4;
        return <g key={tick}>
          <line x1={L} x2={W - R} y1={y(value)} y2={y(value)} className="chart-grid" />
          <text x={L - 10} y={y(value) + 4} textAnchor="end">{fmt(value, 1)}</text>
        </g>;
      })}
      <path d={path('actual')} className="line-actual" />
      <path d={path('forecast')} className="line-forecast" />
      {[0, .25, .5, .75, 1].map((fraction, index) => {
        const pointIndex = Math.round((view.length - 1) * fraction);
        return <text key={index} x={x(pointIndex)} y={H - 9} textAnchor={index === 0 ? 'start' : index === 4 ? 'end' : 'middle'}>{clockLabel(view[pointIndex].timestamp)}</text>;
      })}
      {selected && <line x1={x(hover!)} x2={x(hover!)} y1={T} y2={H - B} className="chart-crosshair" />}
    </svg>
    <div className="chart-caption">{selected
      ? <><strong>{clockLabel(selected.timestamp)}</strong><span>Actually used {fmt(selected.actual)} kWh</span><span>Predicted {fmt(selected.forecast)} kWh</span><span>Off by {fmt(Math.abs(selected.actual - selected.forecast))} kWh</span></>
      : <span>Move your mouse over the chart to see any hour. Numbers are electricity used in that hour (kWh).</span>}</div>
  </div>;
}

function MiniBars({ values, labels, emphasis = -1 }: { values: number[]; labels: string[]; emphasis?: number }) {
  const max = Math.max(...values, 1);
  return <div className="mini-bars">{values.map((value, index) => <div className="mini-bar-column" key={index} title={`${labels[index] || `Hour ${index}`} · ${fmt(value)} kWh`}>
    <div className={`mini-bar ${index === emphasis ? 'emphasis' : ''}`} style={{ height: `${Math.max(4, value / max * 100)}%` }} />
    <span>{labels[index]}</span>
  </div>)}</div>;
}

function MetricCard({ label, value, unit, detail, icon: Icon, tone = '' }: any) {
  return <article className={`metric-card ${tone}`}>
    <div className="metric-card-head"><span>{label}</span><Icon size={17} /></div>
    <div className="metric-card-value">{value}<span>{unit}</span></div>
    <div className="metric-card-detail">{detail}</div>
  </article>;
}

function DataStrip({ source, count, includeContext, openData }: any) {
  return <div className="data-strip">
    <div className="strip-icon"><Database size={17} /></div>
    <div className="strip-main"><strong>Using: {source}</strong><span>{count.toLocaleString()} hours of electricity readings</span></div>
    <span className="status-pill"><i />{includeContext ? 'Weather & activity included' : 'Time of day / date only'}</span>
    <button className="quiet-button" onClick={openData}>Change data <ArrowRight size={14} /></button>
  </div>;
}

function GettingStarted({ onClose }: { onClose: () => void }) {
  return <section className="panel start-guide">
    <div className="section-heading"><div><h2>New here? GridLens in 30 seconds</h2><p>This tool looks at a home’s past electricity use and predicts how much it will use in the next hour.</p></div><button className="icon-button" aria-label="Hide this guide" onClick={onClose}><X size={16} /></button></div>
    <ol className="start-steps">
      <li><b>1</b><div><strong>Data is loaded</strong><span>A sample household is already loaded. You can upload your own meter readings (CSV file) any time.</span></div></li>
      <li><b>2</b><div><strong>The forecast runs</strong><span>Three prediction methods learn from older readings, then their answers are blended. It all happens on your computer — nothing is uploaded.</span></div></li>
      <li><b>3</b><div><strong>Check how good it is</strong><span>We test it on the most recent 20% of the data, which it never saw while learning, and show how close it got.</span></div></li>
    </ol>
  </section>;
}

function Methodology({ onExport }: { onExport: () => void }) {
  return <>
    <Explain title="In one sentence">The idea: instead of trusting one prediction method, train three different ones and combine their answers — the mix is usually more reliable than any single one.</Explain>
    <div className="two-col">
      <section className="panel">
        <div className="panel-title"><div><span className="eyebrow">THE STEPS</span><h2>How a forecast is made</h2></div><FlaskConical size={20} /></div>
        <div className="method-steps">
          <article><b>01</b><div><strong>Tidy the readings</strong><p>Group readings into hours and note the hour of day, day of week and month — electricity use follows these rhythms.</p></div></article>
          <article><b>02</b><div><strong>Train three different methods</strong><p>A simple trend line, a “forest” of decision trees, and a boosting method that keeps correcting its own mistakes.</p></div></article>
          <article><b>03</b><div><strong>Decide how much to trust each</strong><p>On a practice slice of data, try every mix (e.g. 20% / 50% / 30%) and keep the one that was most accurate.</p></div></article>
          <article><b>04</b><div><strong>Test on unseen data</strong><p>The last 20% of the timeline is kept hidden until the very end, so the score reflects real-world performance.</p></div></article>
        </div>
      </section>
      <section className="panel">
        <div className="panel-title"><div><span className="eyebrow">THIS APP</span><h2>Same method, different data</h2></div><ShieldCheck size={20} /></div>
        <div className="scope-callout"><strong>Good to know</strong><p>The sample data is one household’s readings from 2023–2024. Upload your own to forecast your home.</p></div>
        <ul className="scope-list">
          <li><Check size={15} /><span>15-minute readings are added up into hourly totals.</span></li>
          <li><Check size={15} /><span>Data is split by time: 64% to learn, 16% to practise and pick the mix, 20% for the final test.</span></li>
          <li><Check size={15} /><span>The final test data is never used to make choices — keeping the score honest.</span></li>
          <li><Check size={15} /><span>Lightweight versions of the methods run entirely in your browser.</span></li>
        </ul>
        <button className="button" onClick={onExport}><ArrowDownToLine size={15} />Download full report (JSON)</button>
      </section>
    </div>
    <section className="panel">
      <div className="panel-title"><div><span className="eyebrow">JARGON BUSTER</span><h2>The terms you’ll see</h2></div><CircleHelp size={20} /></div>
      <div className="caveat-grid">
        <article><strong>kWh</strong><p>Kilowatt-hour — the unit on your electricity bill. A 1,000-watt heater running for one hour uses 1 kWh.</p></article>
        <article><strong>Average error (MAE)</strong><p>On average, how far the prediction was from what actually happened. Smaller is better.</p></article>
        <article><strong>Typical error (RMSE)</strong><p>Like average error, but big misses count extra. Smaller is better.</p></article>
        <article><strong>Fit score (R²)</strong><p>How well the forecast follows the ups and downs, from 0 (not at all) to 1 (perfectly). Bigger is better.</p></article>
        <article><strong>% error (MAPE)</strong><p>The average miss as a percentage of actual use. Can look huge when use is near zero.</p></article>
        <article><strong>Missing data</strong><p>Humidity, sunlight and solar readings are missing for 2024 in the sample file. Gaps are filled with typical values and flagged so the methods know.</p></article>
      </div>
    </section>
  </>;
}

export default function App() {
  const [page, setPage] = useState('Overview');
  const [rows, setRows] = useState<any[]>([]);
  const [source, setSource] = useState('Sample household');
  const [sourceInfo, setSourceInfo] = useState({ sourceRows: 70176, cadenceMinutes: 15 });
  const [result, setResult] = useState<any>(null);
  const [includeContext, setIncludeContext] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ stage: 'Loading the sample data', done: 0, total: 1 });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [windowSize, setWindowSize] = useState(168);
  const [showGuide, setShowGuide] = useState(() => localStorage.getItem('gridlens-guide') !== 'hidden');
  const fileInput = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const summary = useMemo(() => rows.length ? summarizeRows(rows) : null, [rows]);
  const seasonality = useMemo(() => rows.length ? seasonalSummary(rows) : null, [rows]);

  function hideGuide() { localStorage.setItem('gridlens-guide', 'hidden'); setShowGuide(false); }

  function runExperiment(data: any[], useContext: boolean) {
    workerRef.current?.terminate();
    const worker = new Worker(new URL('../lib/forecast-worker.mjs', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    setBusy(true);
    setError('');
    setProgress({ stage: 'Getting the data ready', done: 0, total: 1 });
    worker.onmessage = event => {
      if (event.data.type === 'progress') setProgress(event.data.progress);
      if (event.data.type === 'result') {
        setResult(event.data.result);
        setBusy(false);
        setMessage('Forecast ready. Accuracy is measured on the most recent 20% of the data, which the methods never saw while learning.');
        worker.terminate();
        workerRef.current = null;
      }
      if (event.data.type === 'error') {
        setBusy(false);
        setError(event.data.message);
        worker.terminate();
        workerRef.current = null;
      }
    };
    worker.onerror = () => {
      setBusy(false);
      setError('Something went wrong while calculating. Please reload the page and try again.');
      worker.terminate();
      workerRef.current = null;
    };
    worker.postMessage({ rows: data, includeContext: useContext });
  }

  useEffect(() => {
    let alive = true;
    fetch('/data/household-hourly.csv')
      .then(response => { if (!response.ok) throw new Error('The sample data could not be loaded.'); return response.text(); })
      .then(text => {
        if (!alive) return;
        const parsed = parseCSV(text);
        setRows(parsed.rows);
        runExperiment(parsed.rows, true);
      })
      .catch(reason => { if (alive) { setError(reason instanceof Error ? reason.message : 'Could not load the data.'); setBusy(false); } });
    return () => { alive = false; workerRef.current?.terminate(); };
  }, []);

  async function upload(file?: File) {
    if (!file) return;
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('That file is too large. Please choose a CSV smaller than 25 MB.');
      const parsed = parseCSV(await file.text());
      workerRef.current?.terminate();
      setRows(parsed.rows);
      setSource(file.name);
      setSourceInfo({ sourceRows: parsed.sourceRows, cadenceMinutes: parsed.cadenceMinutes });
      setMessage(`Loaded ${parsed.sourceRows.toLocaleString()} readings (${parsed.rows.length.toLocaleString()} hours). Your file stays on this computer.`);
      runExperiment(parsed.rows, includeContext);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This CSV could not be read. See “Your data” for the expected format.');
    }
    if (fileInput.current) fileInput.current.value = '';
  }

  function exportPredictions() {
    if (!result) return;
    const header = 'timestamp,actual_kwh,linear_regression,random_forest,xgboost_style,weighted_ensemble\n';
    const body = result.points.map((point: any) => [point.timestamp, point.actual, point.linear, point.forest, point.boosting, point.forecast].join(',')).join('\n');
    saveFile('gridlens-held-out-forecasts.csv', header + body);
    setMessage('Predictions downloaded as a spreadsheet (CSV).');
  }

  function exportReport() {
    if (!result) return;
    const report = {
      project: 'GridLens',
      data: { source, sourceRows: sourceInfo.sourceRows, sourceCadenceMinutes: sourceInfo.cadenceMinutes, hourlyRows: rows.length, first: summary?.first, last: summary?.last },
      features: result.includeContext ? 'Calendar, lagged weather, occupancy and solar context with missingness flags' : 'Calendar features only',
      split: result.split,
      trainEnd: result.trainEnd,
      validationStart: result.validationStart,
      testStart: result.testStart,
      validationRmse: result.validationRmse,
      selectedWeights: { linearRegression: result.weights[0], randomForest: result.weights[1], xgboostStyle: result.weights[2] },
      modelSettings: result.modelSettings,
      heldOutMetrics: result.metrics,
      missingFeatures: summary?.missing,
      interpretation: 'Scores are measured on the most recent 20% of the data, which the methods never saw while learning.',
    };
    saveFile('gridlens-experiment-report.json', JSON.stringify(report, null, 2), 'application/json');
    setMessage('Full report downloaded.');
  }

  const hybrid = result?.metrics.find((metric: any) => metric.name === 'Weighted ensemble');
  const previous = result?.metrics.find((metric: any) => metric.name === 'Previous hour baseline');
  const improvement = previous?.mae ? (1 - hybrid.mae / previous.mae) * 100 : null;
  const pending = progress.total > 1 ? `Step ${progress.done} of ${progress.total}` : 'Working…';
  const meanLoad = summary?.meanLoad ?? 0;
  const errorShare = hybrid && meanLoad ? hybrid.mae / meanLoad * 100 : null;
  const fitWord = !hybrid ? '' : hybrid.r2 >= .8 ? 'very well' : hybrid.r2 >= .5 ? 'reasonably well' : hybrid.r2 >= .2 ? 'roughly' : 'only loosely';

  const heading: Record<string, [string, string]> = {
    Overview: ['How much electricity will this home use next hour?', 'GridLens learns from past meter readings to predict the next hour — and shows you how accurate it is.'],
    'Your data': ['Your data', 'See what was loaded, check for gaps, or upload your own readings.'],
    'Compare methods': ['Which prediction method works best?', 'Every method is tested on the same recent data it has never seen, so the comparison is fair.'],
    'Usage patterns': ['When does this home use the most electricity?', 'Average use by time of day, day of week and month of year.'],
    'How it works': ['How it works', 'How GridLens makes a forecast, in plain language.'],
  };

  return <div className="app">
    <aside className="sidebar">
      <a href="#overview" className="brand" onClick={event => { event.preventDefault(); setPage('Overview'); }}><span className="brand-icon"><Zap size={20} fill="currentColor" /></span>gridlens<span className="brand-dot">.</span></a>
      <div className="workspace"><FlaskConical size={19} /><div><strong>Home electricity forecaster</strong><small>PREDICT · CHECK · EXPLORE</small></div></div>
      <div className="nav-label">PAGES</div>
      <nav>{navigation.map(([name, Icon, hint]) => <button key={name} title={hint} className={page === name ? 'active' : ''} onClick={() => setPage(name)}><Icon size={17} /><span className="nav-text">{name}<small>{hint}</small></span></button>)}</nav>
      <div className="side-bottom"><div className="research-note"><span className="tiny-label">CURIOUS HOW IT WORKS?</span><p>Three methods.<br />One blended forecast.</p><button onClick={() => setPage('How it works')}>Read the simple explanation <ArrowRight size={14} /></button></div><div className="profile"><span>GL</span><div>GridLens<small>Runs privately in your browser</small></div></div></div>
    </aside>

    <div className="main-shell">
      <header className="topbar"><div>GridLens <ChevronRight size={13} /><strong>{page}</strong></div><span className="local-badge"><i />Private: your data never leaves this computer</span></header>
      <main>
        <div className="page-head"><div><h1>{heading[page][0]}</h1><p>{heading[page][1]}</p></div><div className="head-actions">
          <input ref={fileInput} type="file" hidden accept=".csv,text/csv" onChange={event => upload(event.target.files?.[0])} />
          <button className="button" disabled={busy} title="Load your own meter readings from a CSV file" onClick={() => fileInput.current?.click()}><Upload size={15} />Upload my data</button>
          <button className="button" disabled={!result} title="Save actual vs predicted values as a spreadsheet" onClick={exportPredictions}><ArrowDownToLine size={15} />Download predictions</button>
          <button className="button primary" disabled={busy || !rows.length} title="Re-calculate the forecast with the current data and settings" onClick={() => runExperiment(rows, includeContext)}>{busy ? <LoaderCircle size={15} className="spin" /> : <Play size={14} fill="currentColor" />}{busy ? 'Calculating…' : 'Run forecast'}</button>
        </div></div>

        {(message || error) && <div className={`message ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>{error || message}<button aria-label="Dismiss message" onClick={() => { setError(''); setMessage(''); }}><X size={15} /></button></div>}
        {page === 'Overview' && showGuide && <GettingStarted onClose={hideGuide} />}
        {rows.length > 0 && <DataStrip source={source} count={rows.length} includeContext={includeContext} openData={() => setPage('Your data')} />}
        {busy && <div className="progress-note"><LoaderCircle size={16} className="spin" /><span><strong>{progress.stage}</strong><small>{pending} · this usually takes a few seconds</small></span></div>}

        {!rows.length && !error && <div className="loading"><LoaderCircle className="spin" /><h2>Loading sample data…</h2><p>Getting a household’s electricity readings ready.</p></div>}
        {rows.length > 0 && !result && !busy && <div className="loading"><h2>Press “Run forecast” to see results</h2><button className="button primary" onClick={() => runExperiment(rows, includeContext)}><Play size={14} />Run forecast</button></div>}

        {result && page === 'Overview' && <>
          <section className="verdict">
            <div><span className="tiny-label">THE SHORT ANSWER</span>
              <p>Next hour ({clockLabel(result.nextTimestamp)}) this home will likely use about <strong>{fmt(result.nextHour)} kWh</strong>.
              {errorShare != null && <> When we tested on recent hours, predictions were off by <strong>{fmt(hybrid.mae)} kWh</strong> on average (about {fmt(errorShare, 0)}% of a typical hour) and followed the daily ups and downs {fitWord}.</>}
              {improvement != null && <> That’s {fmt(Math.abs(improvement), 0)}% {improvement >= 0 ? 'better' : 'worse'} than simply guessing “same as last hour”.</>}</p>
            </div>
          </section>
          <section className="metrics">
            <MetricCard label="Next hour prediction" value={fmt(result.nextHour)} unit="kWh" detail={`Expected use at ${clockLabel(result.nextTimestamp)}`} icon={Zap} tone="metric-accent" />
            <MetricCard label={<Term tip="Mean Absolute Error (MAE): on average, how far each prediction was from the real value. Smaller is better.">Average error</Term>} value={fmt(hybrid.mae)} unit="kWh" detail={improvement == null ? 'How far off, on average · smaller is better' : `${fmt(Math.abs(improvement), 0)}% ${improvement >= 0 ? 'better' : 'worse'} than “repeat last hour”`} icon={Gauge} />
            <MetricCard label={<Term tip="Root Mean Square Error (RMSE): like average error, but large misses are penalised more. Smaller is better.">Typical error</Term>} value={fmt(hybrid.rmse)} unit="kWh" detail="Big misses count extra · smaller is better" icon={Activity} />
            <MetricCard label={<Term tip="R² (R-squared): how well the forecast tracks the real ups and downs. 1 = perfect, 0 = no better than a flat average.">Fit score</Term>} value={fmt(hybrid.r2, 2)} unit="/ 1" detail="How well it follows the pattern · closer to 1 is better" icon={ShieldCheck} />
          </section>
          <section className="panel chart-panel">
            <div className="section-heading"><div><h2>Predicted vs. actual use</h2><p>Recent hours the forecast had never seen. The closer the two lines, the better.</p></div><div className="segmented" aria-label="Time range">{[[24, 'Last day'], [168, 'Last week'], [720, 'Last month']].map(([size, label]) => <button key={size} className={windowSize === size ? 'selected' : ''} onClick={() => setWindowSize(Number(size))}>{label}</button>)}</div></div>
            <div className="legend"><span><i className="legend-actual" />What actually happened</span><span><i className="legend-forecast" />What GridLens predicted</span><em>Electricity per hour (kWh)</em></div>
            <Chart points={result.points} windowSize={windowSize} />
          </section>
          <div className="bottom-grid">
            <section className="panel"><div className="section-heading"><div><h2>How each method did</h2><p>Average error per method · shorter bar = more accurate</p></div><button className="icon-button" aria-label="Open Compare methods" onClick={() => setPage('Compare methods')}><ArrowRight size={18} /></button></div>
              {result.metrics.slice(0, 4).map((metric: any) => <div className="performance-row" key={metric.name}><span>{friendly(metric.name)}{metric.name === 'Weighted ensemble' && <b>USED FOR FORECAST</b>}</span><div className="bar-track"><i style={{ width: `${Math.max(4, metric.mae / Math.max(...result.metrics.slice(0, 4).map((entry: any) => entry.mae)) * 100)}%`, background: metric.name === 'Weighted ensemble' ? '#18836a' : '#bad0c1' }} /></div><strong>{fmt(metric.mae)} kWh</strong></div>)}
            </section>
            <section className="panel insight-panel"><div className="insight-top"><span className="tiny-label">THE MIX</span><CloudSun size={21} /></div><h2>How much each method counts</h2><p>The final forecast blends three methods. These shares were picked on practice data — before the final test — so the score stays fair.</p><div className="weight-list">{['Linear Regression', 'Random Forest', 'XGBoost-style boosting'].map((name, index) => <div key={name}><span>{friendly(name)}</span><strong>{fmt(result.weights[index] * 100, 0)}%</strong></div>)}</div><button className="text-link" onClick={() => setPage('How it works')}>How the blend works <ArrowRight size={14} /></button></section>
          </div>
          <div className="footnote"><CircleHelp size={14} /><span>Sample data comes from one household. Results for your home depend on your own readings — upload them with “Upload my data”.</span></div>
        </>}

        {result && page === 'Your data' && summary && <>
          <div className="two-col data-layout">
            <section className="panel"><div className="panel-title"><div><span className="eyebrow">CURRENTLY LOADED</span><h2>{source}</h2></div><Database size={21} /></div>
              <div className="summary-grid"><div><span>Hours of data</span><strong>{summary.count.toLocaleString()}</strong></div><div><span>Original readings</span><strong>{sourceInfo.sourceRows.toLocaleString()}</strong></div><div><span>Covers</span><strong>{fullDate(summary.first)} – {fullDate(summary.last)}</strong></div><div><span>Hourly use ranges from</span><strong>{fmt(summary.minLoad)} to {fmt(summary.maxLoad)} kWh</strong></div></div>
              <div className="resample-note"><Clock3 size={17} /><p><strong>Readings every {sourceInfo.cadenceMinutes} minutes → combined into hours</strong><br />Electricity use is added up for each hour. Temperature, humidity and similar readings are averaged.</p></div>
              <button className="upload-card" disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={23} /><strong>Upload your own readings</strong><span>A CSV file (export from a spreadsheet) with a time column and an electricity-use column. See the format below.</span><small>Readings every 15 min or every hour · at least 25 days · up to 25 MB</small></button>
            </section>
            <section className="panel"><div className="panel-title"><div><span className="eyebrow">EXTRA INFORMATION</span><h2>Weather & activity data</h2></div><CloudSun size={21} /></div>
              <label className="context-toggle"><div><strong>Use weather and activity to improve the forecast</strong><p>Adds last hour’s temperature, humidity, occupancy and solar readings. Turn off to predict from time and date alone. Changing this re-runs the forecast.</p></div><input type="checkbox" checked={includeContext} disabled={busy} onChange={event => { setIncludeContext(event.target.checked); runExperiment(rows, event.target.checked); }} /></label>
              <p className="muted small">How complete each kind of reading is:</p>
              <div className="quality-list">{[
                ['Temperature', summary.missing.temperature, Thermometer],
                ['Humidity', summary.missing.humidity, Droplets],
                ['People at home', summary.missing.occupancy, Activity],
                ['Sunlight', summary.missing.irradiance, Sun],
                ['Solar panel output', summary.missing.pv, Zap],
              ].map(([label, missing, Icon]: any) => <div className="quality-row" key={label}><Icon size={16} /><span>{label}</span><div className="quality-track"><i style={{ width: `${100 - (missing as number) / summary.count * 100}%` }} /></div><strong>{fmt((1 - (missing as number) / summary.count) * 100, 0)}%</strong><small>present</small></div>)}</div>
              <Explain>Where readings are missing, GridLens fills in a typical value (taken only from the learning period) and marks the gap so the methods aren’t misled.</Explain>
            </section>
          </div>
          <section className="panel"><div className="section-heading"><div><h2>A peek at the data</h2><p>The first few hours, as GridLens sees them.</p></div><span className="status-pill"><i />{rows.length.toLocaleString()} hours loaded</span></div>
            <div className="table-wrap"><table><thead><tr><th>Time</th><th>Electricity used (kWh)</th><th>Temperature</th><th>Humidity</th><th>People at home</th><th>Solar output (kWh)</th></tr></thead><tbody>{rows.slice(0, 8).map(row => <tr key={row.timestamp}><td>{clockLabel(row.timestamp)}</td><td>{fmt(row.load, 3)}</td><td>{row.temperature == null ? '—' : `${fmt(row.temperature)} °C`}</td><td>{row.humidity == null ? '—' : `${fmt(row.humidity, 1)}%`}</td><td>{row.occupancy == null ? '—' : fmt(row.occupancy, 2)}</td><td>{row.pv == null ? '—' : fmt(row.pv, 3)}</td></tr>)}</tbody></table></div>
            <p className="muted small">“—” means that reading is missing.</p>
          </section>
          <section className="panel data-contract"><h2>What your file should look like</h2>
            <p>The simplest format is two columns: <code>timestamp</code> (date and time) and <code>load_kwh</code> (electricity used). For example:</p>
            <pre className="csv-sample">timestamp,load_kwh{'\n'}2024-01-01 00:00,0.42{'\n'}2024-01-01 01:00,0.38</pre>
            <p>You can optionally add <code>temperature_c</code>, <code>relative_humidity_pct</code>, <code>occupancy_index</code>, <code>irradiance_wm2</code> and <code>pv_kwh</code>. Files in the sample’s own format (<code>Time</code>, <code>household_load(kWh)</code>) also work. Rows must be in time order with no skipped intervals.</p></section>
        </>}

        {result && page === 'Compare methods' && <>
          <Explain title="Why compare?">GridLens doesn’t rely on one method. It trains three, plus two “common sense” guesses for reference, then checks which is closest to reality. The combined forecast is the one shown on the Overview.</Explain>
          <div className="two-col">
            <section className="panel"><div className="panel-title"><div><span className="eyebrow">THE METHODS</span><h2>Three methods, one blended answer</h2></div><BarChart3 size={20} /></div>
              <div className="model-flow"><div>Time of day, day of week, month{includeContext && ' + weather & activity'}</div><span>↓</span><div className="model-chip-row"><b>Trend line</b><b>Tree forest</b><b>Boosting</b></div><span>↓</span><div>Blend their answers</div><span>↓</span><div className="flow-output">Next-hour prediction</div></div>
              <ul className="plain-list">
                <li><strong>Simple trend line</strong> (Linear Regression) — draws the best straight-line relationship. Fast, but misses complex patterns.</li>
                <li><strong>Tree forest</strong> (Random Forest) — many yes/no flowcharts vote together.</li>
                <li><strong>Boosting</strong> (XGBoost-style) — builds trees one after another, each fixing the last one’s mistakes.</li>
              </ul>
            </section>
            <section className="panel"><div className="panel-title"><div><span className="eyebrow">A FAIR TEST</span><h2>Learn on the past, test on the future</h2></div><ShieldCheck size={20} /></div>
              <div className="split-bar"><span style={{ flex: 64 }}>64% Learn</span><span style={{ flex: 16 }}>16% Practise</span><span style={{ flex: 20 }}>20% Test</span></div>
              <div className="split-stats"><div><span>Learn (hours)</span><strong>{result.split.train.toLocaleString()}</strong></div><div><span>Practise (hours)</span><strong>{result.split.validation.toLocaleString()}</strong></div><div><span>Test (hours)</span><strong>{result.split.test.toLocaleString()}</strong></div></div>
              <p className="muted small">Methods learn from data up to {clockLabel(result.trainEnd)}. The hidden test period starts {clockLabel(result.testStart)}.</p>
              <div className="validation-note"><Check size={16} /><span>Blend chosen on the practice data: {result.weights.map((weight: number, i: number) => `${['Trend line', 'Forest', 'Boosting'][i]} ${Math.round(weight * 100)}%`).join(' · ')}.</span></div>
            </section>
          </div>
          <section className="panel"><div className="section-heading"><div><h2>Results on the hidden test data</h2><p>{result.points.length.toLocaleString()} hours · the best value in each column wins</p></div><button className="button" onClick={exportReport}><ArrowDownToLine size={15} />Download full report</button></div>
            <div className="table-wrap"><table><thead><tr><th>Method</th><th><Term tip="Mean Absolute Error: average distance from the real value. Smaller is better.">Average error</Term><small> kWh ↓</small></th><th><Term tip="Root Mean Square Error: big misses count extra. Smaller is better.">Typical error</Term><small> kWh ↓</small></th><th><Term tip="R²: how well it follows the ups and downs, 0 to 1. Bigger is better.">Fit score</Term><small> ↑</small></th><th><Term tip="Mean Absolute Percentage Error: average miss as a % of actual use. Smaller is better; unreliable when use is near zero.">% error</Term><small> ↓</small></th><th>What it is</th></tr></thead><tbody>{result.metrics.map((metric: any) => <tr className={metric.name === 'Weighted ensemble' ? 'highlight' : ''} key={metric.name}><td><strong>{friendly(metric.name)}</strong></td><td>{fmt(metric.mae)}</td><td>{fmt(metric.rmse)}</td><td>{fmt(metric.r2, 3)}</td><td>{metric.mape == null ? '—' : `${fmt(metric.mape, 1)}%`}</td><td>{metric.name === 'Weighted ensemble' ? 'The forecast you see' : metric.name.includes('baseline') || metric.name.toLowerCase().includes('yesterday') ? 'Common-sense guess (for reference)' : 'One of the three methods'}</td></tr>)}</tbody></table></div>
            <p className="muted small">↓ smaller is better · ↑ bigger is better. The blend isn’t guaranteed to beat every single method, but it’s usually the most dependable.</p>
          </section>
          <section className="panel settings-panel"><div><span className="eyebrow">FOR THE CURIOUS</span><h2>Technical settings</h2></div><div className="setting-cards"><div><strong>Trend line (Linear Regression)</strong><span>Standardised least-squares fit</span></div><div><strong>Tree forest (Random Forest)</strong><span>100 trees · up to 12 levels deep</span></div><div><strong>Boosting (XGBoost-style)</strong><span>100 trees · 6 levels deep · learning rate 0.30</span></div><div><strong>Choosing the blend</strong><span>Tries mixes in 2% steps · keeps the most accurate</span></div></div><p className="muted small">Lightweight browser versions of these methods; results may differ slightly from full Python libraries.</p></section>
        </>}

        {result && page === 'Usage patterns' && seasonality && <>
          <section className="metrics season-metrics"><MetricCard label="Average per hour" value={fmt(summary?.meanLoad)} unit="kWh" detail="Across all the data" icon={Gauge} tone="metric-accent" /><MetricCard label="Weekdays" value={fmt(seasonality.dayTypes[0])} unit="kWh" detail="Average hour, Mon–Fri" icon={CalendarDays} /><MetricCard label="Weekends" value={fmt(seasonality.dayTypes[1])} unit="kWh" detail="Average hour, Sat–Sun" icon={Activity} /><MetricCard label="Busiest hour" value={hourLabel(seasonality.hours.indexOf(Math.max(...seasonality.hours)))} unit="" detail={`Uses ${fmt(Math.max(...seasonality.hours))} kWh on average`} icon={Clock3} /></section>
          <Explain>Weekends use {seasonality.dayTypes[1] >= seasonality.dayTypes[0] ? 'more' : 'less'} electricity than weekdays here, and the busiest time of day is around {hourLabel(seasonality.hours.indexOf(Math.max(...seasonality.hours)))}. These rhythms are exactly what the forecast learns from. The tallest (dark) bar in each chart is the peak.</Explain>
          <div className="two-col">
            <section className="panel seasonal-panel"><div className="section-heading"><div><h2>Through the day</h2><p>Average use for each hour of the day.</p></div><Clock3 size={20} /></div><MiniBars values={seasonality.hours} labels={Array.from({ length: 24 }, (_, i) => i % 3 === 0 ? hourLabel(i) : '')} emphasis={seasonality.hours.indexOf(Math.max(...seasonality.hours))} /><div className="chart-axis-note">Time of day · average kWh per hour</div></section>
            <section className="panel seasonal-panel"><div className="section-heading"><div><h2>Through the year</h2><p>Average hourly use in each month (2023–2024 data).</p></div><Sun size={20} /></div><MiniBars values={seasonality.months} labels={['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']} emphasis={seasonality.months.indexOf(Math.max(...seasonality.months))} /><div className="chart-axis-note">Month · average kWh per hour</div></section>
          </div>
          <section className="panel weekday-panel"><div className="section-heading"><div><h2>Through the week</h2><p>Average hourly use on each day of the week.</p></div><CalendarDays size={20} /></div><div className="weekday-bars">{seasonality.weekdays.map((value: number, index: number) => <div key={index}><span>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][index]}</span><div><i style={{ width: `${value / Math.max(...seasonality.weekdays) * 100}%` }} /></div><strong>{fmt(value)} kWh</strong></div>)}</div><div className="info-box"><CircleHelp size={18} /><p>These patterns describe this one household. Other homes will look different.</p></div></section>
        </>}

        {result && page === 'How it works' && <Methodology onExport={exportReport} />}
        <footer><span><Zap size={13} /> GridLens · home electricity forecasting</span><span>Everything runs privately in your browser</span></footer>
      </main>
    </div>
  </div>;
}
