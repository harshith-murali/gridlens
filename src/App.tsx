import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Activity, ArrowDownToLine, ArrowRight, BarChart3, BookOpen, CalendarDays, Check,
  ChevronRight, CircleHelp, Clock3, CloudSun, Database, Droplets, FlaskConical,
  Gauge, LayoutDashboard, LoaderCircle, Play, ShieldCheck, Sun, Thermometer,
  Upload, X, Zap,
} from 'lucide-react';
// @ts-ignore The parsing and forecasting modules are shared with the browser worker.
import { parseCSV, seasonalSummary, summarizeRows } from '../lib/engine.mjs';

const navigation = [
  ['Overview', LayoutDashboard],
  ['Data & quality', Database],
  ['Model comparison', BarChart3],
  ['Seasonality', CalendarDays],
  ['Methodology', BookOpen],
] as const;

const fmt = (value: number | null | undefined, digits = 2) => Number.isFinite(value)
  ? Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  : '—';

function clockLabel(value: string) {
  const date = new Date(`${value}:00Z`);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date);
}

function fullDate(value: string) {
  const date = new Date(`${value}:00Z`);
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }).format(date);
}

function saveFile(name: string, value: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Chart({ points, windowSize }: { points: any[]; windowSize: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const view = points.slice(-windowSize);
  if (!view.length) return <div className="empty-chart">Run the experiment to see the held-out forecast.</div>;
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
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Observed household electricity demand and weighted ensemble forecast" onMouseMove={pick} onMouseLeave={() => setHover(null)}>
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
      ? <><strong>{clockLabel(selected.timestamp)} IST</strong><span>Observed {fmt(selected.actual)} kWh</span><span>Forecast {fmt(selected.forecast)} kWh</span></>
      : <span>Hover over the chart to inspect an hour · energy per hourly interval (kWh)</span>}</div>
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

function DataStrip({ source, sourceInfo, count, includeContext, openData }: any) {
  return <div className="data-strip">
    <div className="strip-icon"><Database size={17} /></div>
    <div className="strip-main"><strong>{source}</strong><span>{count.toLocaleString()} hourly readings · {sourceInfo.cadenceMinutes}-minute source resampled to hourly energy</span></div>
    <span className="status-pill"><i />{includeContext ? 'Context features on' : 'Calendar features only'}</span>
    <button className="quiet-button" onClick={openData}>Manage data <ArrowRight size={14} /></button>
  </div>;
}

function Methodology({ onExport }: { onExport: () => void }) {
  return <>
    <section className="paper-banner">
      <div>
        <div className="eyebrow">SOURCE RESEARCH · INTERNATIONAL JOURNAL OF AI AND MACHINE LEARNING</div>
        <h2>A Hybrid Ensemble Machine Learning Framework for Short-Term Energy Demand Forecasting with Seasonal Consumption Analysis</h2>
        <p>Swati Anil Patil · Mukund Kulkarni · Volume 6, Issue 8s (2026), pages 995–1010</p>
      </div>
      <div className="paper-callout"><span>Paper’s reported hybrid</span><strong>145 <small>RMSE</small></strong><strong>95 <small>MAE</small></strong><small>R² ≈ 0.98 · paper results only</small></div>
    </section>
    <div className="two-col">
      <section className="panel">
        <div className="panel-title"><div><span className="eyebrow">RESEARCH PIPELINE</span><h2>How the paper builds a forecast</h2></div><FlaskConical size={20} /></div>
        <div className="method-steps">
          <article><b>01</b><div><strong>Prepare hourly demand</strong><p>Check readings, derive hour, weekday, month, year and day-of-year fields, and inspect unusual peaks.</p></div></article>
          <article><b>02</b><div><strong>Train three complementary models</strong><p>Linear Regression, Random Forest and XGBoost learn from calendar and weather context.</p></div></article>
          <article><b>03</b><div><strong>Choose ensemble weights on validation</strong><p>Search nonnegative weights that sum to one, then select the combination with the lowest validation RMSE.</p></div></article>
          <article><b>04</b><div><strong>Evaluate the later time block</strong><p>The paper reserves the final 20% of the timeline for testing and reports RMSE, MAE and R².</p></div></article>
        </div>
      </section>
      <section className="panel">
        <div className="panel-title"><div><span className="eyebrow">THIS PROJECT</span><h2>Faithful workflow, different data</h2></div><ShieldCheck size={20} /></div>
        <div className="scope-callout"><strong>Important dataset distinction</strong><p>The paper describes city-level hourly demand for Kolhapur from 2020–2024. Its data is not bundled. The provided file is household-level data from 2023–2024 at 15-minute resolution.</p></div>
        <ul className="scope-list">
          <li><Check size={15} /><span>Quarter-hour energy is summed into hourly kWh; weather and occupancy are averaged.</span></li>
          <li><Check size={15} /><span>The timeline is split 64% training, 16% validation and 20% held-out test.</span></li>
          <li><Check size={15} /><span>Validation chooses a nonnegative weighted blend; final scores come from the later 20% only.</span></li>
          <li><Check size={15} /><span>The browser uses compact histogram tree learners; this is an adaptation, not an exact Python/XGBoost reproduction.</span></li>
        </ul>
        <button className="button" onClick={onExport}><ArrowDownToLine size={15} />Export experiment report</button>
      </section>
    </div>
    <section className="panel">
      <div className="panel-title"><div><span className="eyebrow">HOW TO READ THE RESULTS</span><h2>Separate the paper’s claims from this run</h2></div><CircleHelp size={20} /></div>
      <div className="caveat-grid">
        <article><strong>Published benchmark</strong><p>The paper reports about 145 RMSE, 95 MAE and 0.98 R² for its hybrid on its city demand data. Those values are context, not a target score for this project.</p></article>
        <article><strong>Measured here</strong><p>All live metrics are recalculated from the supplied household dataset and its chronological test block. They are shown in kWh and are not directly comparable to the paper’s demand scale.</p></article>
        <article><strong>Missing context</strong><p>Relative humidity, irradiance and solar generation are absent for 2024 in the supplied file. The model uses training-only median fill plus missing-value flags when context features are enabled.</p></article>
      </div>
    </section>
  </>;
}

export default function App() {
  const [page, setPage] = useState('Overview');
  const [rows, setRows] = useState<any[]>([]);
  const [source, setSource] = useState('Included household dataset');
  const [sourceInfo, setSourceInfo] = useState({ sourceRows: 70176, cadenceMinutes: 15 });
  const [result, setResult] = useState<any>(null);
  const [includeContext, setIncludeContext] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ stage: 'Loading the included dataset', done: 0, total: 1 });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [windowSize, setWindowSize] = useState(168);
  const fileInput = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const summary = useMemo(() => rows.length ? summarizeRows(rows) : null, [rows]);
  const seasonality = useMemo(() => rows.length ? seasonalSummary(rows) : null, [rows]);

  function runExperiment(data: any[], useContext: boolean) {
    workerRef.current?.terminate();
    const worker = new Worker(new URL('../lib/forecast-worker.mjs', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    setBusy(true);
    setError('');
    setProgress({ stage: 'Preparing model features', done: 0, total: 1 });
    worker.onmessage = event => {
      if (event.data.type === 'progress') setProgress(event.data.progress);
      if (event.data.type === 'result') {
        setResult(event.data.result);
        setBusy(false);
        setMessage('Experiment complete. Scores use the final chronological 20% test block.');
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
      setError('The browser worker stopped unexpectedly. Try reloading the data and running again.');
      worker.terminate();
      workerRef.current = null;
    };
    worker.postMessage({ rows: data, includeContext: useContext });
  }

  useEffect(() => {
    let alive = true;
    fetch('/data/household-hourly.csv')
      .then(response => { if (!response.ok) throw new Error('The included dataset could not be loaded.'); return response.text(); })
      .then(text => {
        if (!alive) return;
        const parsed = parseCSV(text);
        setRows(parsed.rows);
        runExperiment(parsed.rows, true);
      })
      .catch(reason => { if (alive) { setError(reason instanceof Error ? reason.message : 'Could not load the dataset.'); setBusy(false); } });
    return () => { alive = false; workerRef.current?.terminate(); };
  }, []);

  async function upload(file?: File) {
    if (!file) return;
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('Choose a CSV smaller than 25 MB.');
      const parsed = parseCSV(await file.text());
      workerRef.current?.terminate();
      setRows(parsed.rows);
      setSource(file.name);
      setSourceInfo({ sourceRows: parsed.sourceRows, cadenceMinutes: parsed.cadenceMinutes });
      setMessage(`${parsed.sourceRows.toLocaleString()} source rows converted to ${parsed.rows.length.toLocaleString()} hourly readings. Data stays in this browser tab.`);
      runExperiment(parsed.rows, includeContext);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This CSV could not be read.');
    }
    if (fileInput.current) fileInput.current.value = '';
  }

  function exportPredictions() {
    if (!result) return;
    const header = 'timestamp,actual_kwh,linear_regression,random_forest,xgboost_style,weighted_ensemble\n';
    const body = result.points.map((point: any) => [point.timestamp, point.actual, point.linear, point.forest, point.boosting, point.forecast].join(',')).join('\n');
    saveFile('gridlens-held-out-forecasts.csv', header + body);
    setMessage('Held-out forecasts exported.');
  }

  function exportReport() {
    if (!result) return;
    const report = {
      project: 'GridLens',
      paper: 'A Hybrid Ensemble Machine Learning Framework for Short-Term Energy Demand Forecasting with Seasonal Consumption Analysis',
      paperAuthors: ['Swati Anil Patil', 'Mukund Kulkarni'],
      scope: 'Research-inspired adaptation; supplied household data is not the paper dataset.',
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
      interpretation: 'This experiment uses a household dataset aggregated from 15-minute records. It does not reproduce the paper’s city-level data or claim comparable scores.',
    };
    saveFile('gridlens-experiment-report.json', JSON.stringify(report, null, 2), 'application/json');
    setMessage('Experiment report exported.');
  }

  const hybrid = result?.metrics.find((metric: any) => metric.name === 'Weighted ensemble');
  const previous = result?.metrics.find((metric: any) => metric.name === 'Previous hour baseline');
  const improvement = previous?.mae ? (1 - hybrid.mae / previous.mae) * 100 : null;
  const pending = progress.total > 1 ? `${progress.done} / ${progress.total}` : 'In progress';

  const heading: Record<string, [string, string]> = {
    Overview: ['Understand the next hour.', 'A transparent, research-led view of household electricity demand.'],
    'Data & quality': ['Your data, clearly described.', 'Review the hourly series, source resolution and missing context before interpreting results.'],
    'Model comparison': ['Compare the learners fairly.', 'Every score uses the same later time block, with weights selected before testing.'],
    Seasonality: ['See how demand changes over time.', 'Compare the household’s hourly, weekly and monthly consumption patterns.'],
    Methodology: ['Follow the evidence to the forecast.', 'See how the paper’s method maps onto the dataset supplied with this project.'],
  };

  return <div className="app">
    <aside className="sidebar">
      <a href="#overview" className="brand" onClick={event => { event.preventDefault(); setPage('Overview'); }}><span className="brand-icon"><Zap size={20} fill="currentColor" /></span>gridlens<span className="brand-dot">.</span></a>
      <div className="workspace"><FlaskConical size={19} /><div><strong>Energy research lab</strong><small>HOUSEHOLD FORECASTING</small></div><ChevronRight size={14} /></div>
      <div className="nav-label">WORKSPACE</div>
      <nav>{navigation.map(([name, Icon]) => <button key={name} className={page === name ? 'active' : ''} onClick={() => setPage(name)}><Icon size={17} />{name}{name === 'Model comparison' && result && <span className="nav-marker">3</span>}</button>)}</nav>
      <div className="side-bottom"><div className="research-note"><span className="tiny-label">RESEARCH IN CONTEXT</span><p>Model the pattern.<br />Show the evidence.</p><button onClick={() => setPage('Methodology')}>View the paper workflow <ArrowRight size={14} /></button></div><div className="profile"><span>GL</span><div>GridLens project<small>Local research prototype</small></div></div></div>
    </aside>

    <div className="main-shell">
      <header className="topbar"><div>Workspace <ChevronRight size={13} /><strong>{page}</strong></div><span className="local-badge"><i />Runs in your browser</span></header>
      <main>
        <div className="page-head"><div><div className="eyebrow">SHORT-TERM ENERGY DEMAND · RESEARCH PROTOTYPE</div><h1>{heading[page][0]}</h1><p>{heading[page][1]}</p></div><div className="head-actions">
          <input ref={fileInput} type="file" hidden accept=".csv,text/csv" onChange={event => upload(event.target.files?.[0])} />
          <button className="button" disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={15} />Upload CSV</button>
          <button className="button" disabled={!result} onClick={exportPredictions}><ArrowDownToLine size={15} />Export forecasts</button>
          <button className="button primary" disabled={busy || !rows.length} onClick={() => runExperiment(rows, includeContext)}>{busy ? <LoaderCircle size={15} className="spin" /> : <Play size={14} fill="currentColor" />}{busy ? 'Training…' : 'Run experiment'}</button>
        </div></div>

        {(message || error) && <div className={`message ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>{error || message}<button aria-label="Dismiss message" onClick={() => { setError(''); setMessage(''); }}><X size={15} /></button></div>}
        {rows.length > 0 && <DataStrip source={source} sourceInfo={sourceInfo} count={rows.length} includeContext={includeContext} openData={() => setPage('Data & quality')} />}
        {busy && <div className="progress-note"><LoaderCircle size={16} className="spin" /><span><strong>{progress.stage}</strong><small>{pending} · training is running off the main page thread</small></span></div>}

        {!rows.length && !error && <div className="loading"><LoaderCircle className="spin" /><h2>Loading the household dataset</h2><p>Preparing its hourly series for analysis.</p></div>}
        {rows.length > 0 && !result && !busy && <div className="loading"><h2>Run the experiment to see results</h2><button className="button primary" onClick={() => runExperiment(rows, includeContext)}><Play size={14} />Run experiment</button></div>}

        {result && page === 'Overview' && <>
          <section className="metrics">
            <MetricCard label="Next-hour forecast" value={fmt(result.nextHour)} unit="kWh" detail={`${clockLabel(result.nextTimestamp)} IST · weighted ensemble`} icon={Zap} tone="metric-accent" />
            <MetricCard label="Held-out MAE" value={fmt(hybrid.mae)} unit="kWh" detail={improvement == null ? 'Test block score' : `${fmt(Math.abs(improvement), 1)}% ${improvement >= 0 ? 'lower' : 'higher'} than previous hour`} icon={Gauge} />
            <MetricCard label="Held-out RMSE" value={fmt(hybrid.rmse)} unit="kWh" detail="Lower gives more weight to large misses" icon={Activity} />
            <MetricCard label="Held-out R²" value={fmt(hybrid.r2, 3)} unit="" detail="Explained variation on the test block" icon={ShieldCheck} />
          </section>
          <section className="panel chart-panel">
            <div className="section-heading"><div><span className="eyebrow">CHRONOLOGICAL HOLDOUT</span><h2>Observed demand and ensemble forecast</h2><p>{result.points.length.toLocaleString()} later hours · forecast evaluated one hour at a time</p></div><div className="segmented">{[[24, '24h'], [168, '7 days'], [720, '30 days']].map(([size, label]) => <button key={size} className={windowSize === size ? 'selected' : ''} onClick={() => setWindowSize(Number(size))}>{label}</button>)}</div></div>
            <div className="legend"><span><i className="legend-actual" />Observed load</span><span><i className="legend-forecast" />Weighted ensemble</span><em>Hourly energy (kWh)</em></div>
            <Chart points={result.points} windowSize={windowSize} />
          </section>
          <div className="bottom-grid">
            <section className="panel"><div className="section-heading"><div><span className="eyebrow">SAME TEST BLOCK</span><h2>Model performance</h2><p>Lower MAE is better · measured on held-out data</p></div><button className="icon-button" aria-label="Open model comparison" onClick={() => setPage('Model comparison')}><ArrowRight size={18} /></button></div>
              {result.metrics.slice(0, 4).map((metric: any) => <div className="performance-row" key={metric.name}><span>{metric.name}{metric.name === 'Weighted ensemble' && <b>VALIDATION WEIGHTED</b>}</span><div className="bar-track"><i style={{ width: `${Math.max(4, metric.mae / Math.max(...result.metrics.slice(0, 4).map((entry: any) => entry.mae)) * 100)}%`, background: metric.name === 'Weighted ensemble' ? '#18836a' : '#bad0c1' }} /></div><strong>{fmt(metric.mae)}</strong></div>)}
            </section>
            <section className="panel insight-panel"><div className="insight-top"><span className="tiny-label">ENSEMBLE WEIGHTS</span><CloudSun size={21} /></div><h2>A blend chosen before testing.</h2><p>Weights minimize validation RMSE. The final test block does not take part in choosing them.</p><div className="weight-list">{['Linear Regression', 'Random Forest', 'XGBoost-style boosting'].map((name, index) => <div key={name}><span>{name}</span><strong>{fmt(result.weights[index] * 100, 0)}%</strong></div>)}</div><button className="text-link" onClick={() => setPage('Methodology')}>How the blend works <ArrowRight size={14} /></button></section>
          </div>
          <div className="footnote"><CircleHelp size={14} /><span>The included file is household data aggregated from 15-minute intervals. It is not the city-level dataset used in the source paper.</span></div>
        </>}

        {result && page === 'Data & quality' && summary && <>
          <div className="two-col data-layout">
            <section className="panel"><div className="panel-title"><div><span className="eyebrow">ACTIVE DATASET</span><h2>{source}</h2></div><Database size={21} /></div>
              <div className="summary-grid"><div><span>Hourly readings</span><strong>{summary.count.toLocaleString()}</strong></div><div><span>Source records</span><strong>{sourceInfo.sourceRows.toLocaleString()}</strong></div><div><span>Time range</span><strong>{fullDate(summary.first)} – {fullDate(summary.last)}</strong></div><div><span>Load range</span><strong>{fmt(summary.minLoad)}–{fmt(summary.maxLoad)} kWh</strong></div></div>
              <div className="resample-note"><Clock3 size={17} /><p><strong>{sourceInfo.cadenceMinutes}-minute source → hourly energy</strong><br />Quarter-hour load readings are summed. Weather, occupancy and irradiance readings are averaged; solar generation is summed.</p></div>
              <button className="upload-card" disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={23} /><strong>Choose another CSV</strong><span>Accepts the included dataset schema or timestamp, load_kwh, temperature_c and humidity columns.</span><small>15-minute or hourly · at least 600 hourly readings after aggregation · up to 25 MB</small></button>
            </section>
            <section className="panel"><div className="panel-title"><div><span className="eyebrow">FEATURE AVAILABILITY</span><h2>Optional context by field</h2></div><CloudSun size={21} /></div>
              <label className="context-toggle"><div><strong>Use weather, occupancy and solar context</strong><p>Values from the previous hour only, with missingness indicators.</p></div><input type="checkbox" checked={includeContext} disabled={busy} onChange={event => { setIncludeContext(event.target.checked); runExperiment(rows, event.target.checked); }} /></label>
              <div className="quality-list">{[
                ['Temperature', summary.missing.temperature, Thermometer],
                ['Relative humidity', summary.missing.humidity, Droplets],
                ['Occupancy', summary.missing.occupancy, Activity],
                ['Irradiance', summary.missing.irradiance, Sun],
                ['Solar generation', summary.missing.pv, Zap],
              ].map(([label, missing, Icon]: any) => <div className="quality-row" key={label}><Icon size={16} /><span>{label}</span><div className="quality-track"><i style={{ width: `${100 - (missing as number) / summary.count * 100}%` }} /></div><strong>{fmt((1 - (missing as number) / summary.count) * 100, 0)}%</strong><small>available</small></div>)}</div>
              <div className="info-box"><ShieldCheck size={18} /><p>Missing context is filled using training-period medians and marked with a missing-value flag. The final test period is not used to estimate those medians.</p></div>
            </section>
          </div>
          <section className="panel"><div className="section-heading"><div><span className="eyebrow">DATA PREVIEW</span><h2>First hourly observations</h2><p>Times use the dataset’s local clock (IST).</p></div><span className="status-pill"><i />{rows.length.toLocaleString()} rows loaded</span></div>
            <div className="table-wrap"><table><thead><tr><th>Timestamp (IST)</th><th>Load (kWh)</th><th>Temperature</th><th>Humidity</th><th>Occupancy</th><th>Solar generation (kWh)</th></tr></thead><tbody>{rows.slice(0, 8).map(row => <tr key={row.timestamp}><td>{clockLabel(row.timestamp)}</td><td>{fmt(row.load, 3)}</td><td>{row.temperature == null ? 'Missing' : `${fmt(row.temperature)} °C`}</td><td>{row.humidity == null ? 'Missing' : `${fmt(row.humidity, 1)}%`}</td><td>{row.occupancy == null ? 'Missing' : fmt(row.occupancy, 2)}</td><td>{row.pv == null ? 'Missing' : fmt(row.pv, 3)}</td></tr>)}</tbody></table></div>
          </section>
          <section className="panel data-contract"><h2>CSV structure</h2><p>For 15-minute data, use <code>Time</code> and <code>household_load(kWh)</code> from the supplied file. For a clean hourly file, use <code>timestamp</code> and <code>load_kwh</code>. Optional columns include <code>temperature_c</code>, <code>relative_humidity_pct</code>, <code>occupancy_index</code>, <code>irradiance_wm2</code> and <code>pv_kwh</code>. Timestamps must be complete, ascending and evenly spaced.</p></section>
        </>}

        {result && page === 'Model comparison' && <>
          <div className="two-col">
            <section className="panel"><div className="panel-title"><div><span className="eyebrow">MODEL STACK</span><h2>Three learners, one validation blend</h2></div><Layers3Icon /></div>
              <div className="model-flow"><div>Calendar features{includeContext && ' + lagged context'}</div><span>↓</span><div className="model-chip-row"><b>Linear</b><b>Forest</b><b>Boosting</b></div><span>↓</span><div>Nonnegative weighted average</div><span>↓</span><div className="flow-output">Hourly demand forecast</div></div>
              <p className="muted">The models follow the paper’s Linear Regression + Random Forest + XGBoost structure. Browser-local histogram trees keep training responsive; tree depth and split search are constrained for this lightweight implementation.</p>
            </section>
            <section className="panel"><div className="panel-title"><div><span className="eyebrow">TIME-ORDERED VALIDATION</span><h2>Hold the future back</h2></div><ShieldCheck size={20} /></div>
              <div className="split-bar"><span style={{ flex: 64 }}>64% Train</span><span style={{ flex: 16 }}>16% Validation</span><span style={{ flex: 20 }}>20% Test</span></div>
              <div className="split-stats"><div><span>Train</span><strong>{result.split.train.toLocaleString()}</strong></div><div><span>Validation</span><strong>{result.split.validation.toLocaleString()}</strong></div><div><span>Test</span><strong>{result.split.test.toLocaleString()}</strong></div></div>
              <p className="muted small">Training ends {clockLabel(result.trainEnd)} IST. The untouched test block starts {clockLabel(result.testStart)} IST.</p>
              <div className="validation-note"><Check size={16} /><span>Weights selected on validation RMSE: {result.weights.map((weight: number) => `${Math.round(weight * 100)}%`).join(' / ')}.</span></div>
            </section>
          </div>
          <section className="panel"><div className="section-heading"><div><span className="eyebrow">HELD-OUT RESULTS</span><h2>Scores on the final 20%</h2><p>{result.points.length.toLocaleString()} observations · lower MAE / RMSE is better · higher R² is better</p></div><button className="button" onClick={exportReport}><ArrowDownToLine size={15} />Download report</button></div>
            <div className="table-wrap"><table><thead><tr><th>Model</th><th>MAE (kWh)</th><th>RMSE (kWh)</th><th>R²</th><th>MAPE</th><th>Role</th></tr></thead><tbody>{result.metrics.map((metric: any) => <tr className={metric.name === 'Weighted ensemble' ? 'highlight' : ''} key={metric.name}><td><strong>{metric.name}</strong></td><td>{fmt(metric.mae)}</td><td>{fmt(metric.rmse)}</td><td>{fmt(metric.r2, 3)}</td><td>{metric.mape == null ? '—' : `${fmt(metric.mape, 1)}%`}</td><td>{metric.name === 'Weighted ensemble' ? 'Validation-selected blend' : metric.name.includes('baseline') || metric.name.includes('yesterday') ? 'Reference baseline' : 'Base learner'}</td></tr>)}</tbody></table></div>
            <p className="muted small">The hybrid is not guaranteed to outperform each base model. MAPE is sensitive when actual demand is close to zero.</p>
          </section>
          <section className="panel settings-panel"><div><span className="eyebrow">IMPLEMENTATION SETTINGS</span><h2>Browser-local model configuration</h2></div><div className="setting-cards"><div><strong>Linear Regression</strong><span>Standardized least-squares fit</span></div><div><strong>Random Forest</strong><span>100 bootstrap trees · depth cap 12</span></div><div><strong>XGBoost-style boosting</strong><span>100 depth-6 trees · learning rate 0.30</span></div><div><strong>Weight selection</strong><span>Validation RMSE · 0.02 weight increments</span></div></div><p className="muted small">These compact learners represent the paper’s modeling approach; exact XGBoost library behavior and its unrestricted Random Forest defaults are not reproduced in the browser.</p></section>
        </>}

        {result && page === 'Seasonality' && seasonality && <>
          <section className="metrics season-metrics"><MetricCard label="Mean hourly energy" value={fmt(summary?.meanLoad)} unit="kWh" detail="Across the complete household series" icon={Gauge} tone="metric-accent" /><MetricCard label="Weekday mean" value={fmt(seasonality.dayTypes[0])} unit="kWh" detail="Monday through Friday" icon={CalendarDays} /><MetricCard label="Weekend mean" value={fmt(seasonality.dayTypes[1])} unit="kWh" detail="Saturday and Sunday" icon={Activity} /><MetricCard label="Peak hour" value={`${seasonality.hours.indexOf(Math.max(...seasonality.hours)).toString().padStart(2, '0')}:00`} unit="IST" detail={`${fmt(Math.max(...seasonality.hours))} kWh average`} icon={Clock3} /></section>
          <div className="two-col">
            <section className="panel seasonal-panel"><div className="section-heading"><div><span className="eyebrow">INTRADAY PROFILE</span><h2>Average demand by hour</h2><p>Each bar averages all matching hours in the dataset.</p></div><Clock3 size={20} /></div><MiniBars values={seasonality.hours} labels={Array.from({ length: 24 }, (_, i) => i % 3 === 0 ? String(i).padStart(2, '0') : '')} emphasis={seasonality.hours.indexOf(Math.max(...seasonality.hours))} /><div className="chart-axis-note">Hour of day (IST) · average hourly energy in kWh</div></section>
            <section className="panel seasonal-panel"><div className="section-heading"><div><span className="eyebrow">SEASONAL PROFILE</span><h2>Average demand by month</h2><p>Shows within-year variation in the supplied 2023–2024 series.</p></div><Sun size={20} /></div><MiniBars values={seasonality.months} labels={['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']} emphasis={seasonality.months.indexOf(Math.max(...seasonality.months))} /><div className="chart-axis-note">Calendar month · average hourly energy in kWh</div></section>
          </div>
          <section className="panel weekday-panel"><div className="section-heading"><div><span className="eyebrow">WEEKLY PROFILE</span><h2>Weekday and weekend pattern</h2><p>Descriptive averages from the full dataset, separate from the test metrics.</p></div><CalendarDays size={20} /></div><div className="weekday-bars">{seasonality.weekdays.map((value: number, index: number) => <div key={index}><span>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][index]}</span><div><i style={{ width: `${value / Math.max(...seasonality.weekdays) * 100}%` }} /></div><strong>{fmt(value)} kWh</strong></div>)}</div><div className="info-box"><CircleHelp size={18} /><p>Seasonal charts describe this household series; they do not establish city-wide or building-to-building generalization.</p></div></section>
        </>}

        {result && page === 'Methodology' && <Methodology onExport={exportReport} />}
        <footer><span><Zap size={13} /> GridLens · energy forecasting research lab</span><span>Research-inspired · results from your data</span></footer>
      </main>
    </div>
  </div>;
}

function Layers3Icon() {
  return <BarChart3 size={20} />;
}
