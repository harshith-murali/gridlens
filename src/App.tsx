import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  Activity, ArrowDownToLine, ArrowRight, BookOpen, CalendarClock, CalendarDays, ChartColumn, ChartLine, Check,
  CircleHelp, Clock3, Database, Droplets, Gauge, House, Lightbulb, LoaderCircle, Play, PlugZap, RotateCcw,
  Save, ShieldCheck, SlidersHorizontal, Sparkles, Sun, Target, Thermometer, Trash2, Upload, Wallet, X, Zap,
} from 'lucide-react';
// @ts-ignore The forecasting module is shared with the browser worker.
import { applianceOptions, defaultTariff, energyPlan, parseCSV, planCost, rateKind, seasonalSummary, seasons, solarProfile, summarizeRows, timeBlocks } from '../lib/engine.mjs';
import { deleteForecast, listForecasts, saveForecast } from './database';

type Page = 'Plan' | 'Accuracy' | 'Patterns' | 'Data' | 'How';
type Tariff = typeof defaultTariff;

const pages: [Page, string, any, string][] = [
  ['Plan', 'Next 24 hours', CalendarClock, 'Use, solar, cost and best times'],
  ['Accuracy', 'How accurate?', Target, 'Tested on data it never saw'],
  ['Patterns', 'Usage patterns', ChartColumn, 'When this home uses most'],
  ['Data', 'Your data', Database, 'What is loaded and what is missing'],
  ['How', 'How it works', BookOpen, 'Plain-language explanation'],
];

const appliances = [
  { label: 'Washing machine', kwh: 1, hours: 2 },
  { label: 'Dishwasher', kwh: 1.2, hours: 2 },
  { label: 'Water heater', kwh: 2, hours: 1 },
  { label: 'Water pump', kwh: 0.75, hours: 1 },
  { label: 'E-scooter charging', kwh: 2, hours: 4 },
  { label: 'Clothes iron', kwh: 1, hours: 1 },
];

const methodNames: Record<string, string> = {
  'Linear Regression': 'Simple trend line',
  'Random Forest': 'Tree forest',
  'XGBoost-style boosting': 'Boosting',
  'Fixed mix': 'Blend · one mix all day',
  'Time-of-day mix': 'GridLens forecast',
  'Same hour yesterday': 'Guess: same as yesterday',
  'Same hour last week': 'Guess: same as last week',
};
const methodRole: Record<string, string> = {
  'Linear Regression': 'One of the three methods',
  'Random Forest': 'One of the three methods',
  'XGBoost-style boosting': 'One of the three methods',
  'Fixed mix': 'Same blend for every hour',
  'Time-of-day mix': 'Blend tuned for each part of the day — what you see',
  'Same hour yesterday': 'Common-sense guess, for reference',
  'Same hour last week': 'Common-sense guess, for reference',
};

const rateLabels = { peak: 'Peak', normal: 'Normal', offPeak: 'Low' } as const;

const fmt = (value: number | null | undefined, digits = 2) => Number.isFinite(value)
  ? Number(value).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  : '—';
const money = (value: number) => `${value < 0 ? '−' : ''}₹${fmt(Math.abs(value))}`;
const toDate = (stamp: string) => new Date(`${stamp}:00Z`);
const hourLabel = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? 'am' : 'pm'}`;
const clockLabel = (stamp: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: 'numeric', hour12: true }).format(toDate(stamp));
const dayLabel = (stamp: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(toDate(stamp));
const shortDate = (stamp: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(toDate(stamp));
const monthName = (month: number) => ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][month];

const solarBasis = (solar: any) => solar.basis === 'recent' ? 'the last two weeks of solar readings'
  : solar.basis === 'same-month' ? `${monthName(solar.month)} in your earlier solar readings`
  : solar.basis === 'nearby-months' ? `the months either side of ${monthName(solar.month)}, because your ${monthName(solar.month)} solar readings are missing or unusually low`
  : 'all your solar readings';

function saveFile(name: string, value: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem('gridlens-settings') || '{}');
    return { systemKw: Number.isFinite(saved.systemKw) ? saved.systemKw : 3, tariff: { ...defaultTariff, ...(saved.tariff || {}) } as Tariff };
  } catch {
    return { systemKw: 3, tariff: { ...defaultTariff } };
  }
}

/* ---------- Small building blocks ---------- */

function Explain({ children, title = 'What this means' }: { children: ReactNode; title?: string }) {
  return <div className="explain"><Lightbulb size={18} /><div><strong>{title}</strong><p>{children}</p></div></div>;
}

function Term({ children, tip }: { children: ReactNode; tip: string }) {
  return <span className="term" tabIndex={0} data-tip={tip}>{children}<CircleHelp size={13} /></span>;
}

function Stat({ label, value, unit, note, icon: Icon, tone = '' }: any) {
  return <article className={`stat ${tone}`}>
    <div className="stat-head"><span>{label}</span><Icon size={18} /></div>
    <div className="stat-value">{value}{unit && <small>{unit}</small>}</div>
    {note && <div className="stat-note">{note}</div>}
  </article>;
}

function Card({ title, subtitle, icon: Icon, action, children, className = '' }: any) {
  return <section className={`card ${className}`}>
    {(title || action) && <header className="card-head">
      <div>{title && <h2>{Icon && <Icon size={18} />}{title}</h2>}{subtitle && <p>{subtitle}</p>}</div>
      {action}
    </header>}
    {children}
  </section>;
}

function Segmented({ value, options, onChange, label }: any) {
  return <div className="segmented" role="group" aria-label={label}>{options.map(([key, text]: any) => <button key={key} className={value === key ? 'on' : ''} aria-pressed={value === key} onClick={() => onChange(key)}>{text}</button>)}</div>;
}

/* ---------- Charts ---------- */

function PlanChart({ hours, tariff, hasSolar }: { hours: any[]; tariff: Tariff; hasSolar: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 1060; const H = 330; const L = 52; const R = 14; const T = 18; const B = 70;
  const slot = (W - L - R) / hours.length;
  const cx = (i: number) => L + slot * (i + 0.5);
  const max = Math.max(...hours.flatMap(hour => [hour.upper, hour.solar]), 0.1) * 1.12;
  const y = (value: number) => T + (1 - value / max) * (H - T - B);
  const band = `${hours.map((hour, i) => `${i ? 'L' : 'M'}${cx(i)},${y(hour.upper)}`).join(' ')} ${[...hours].reverse().map((hour, j) => `L${cx(hours.length - 1 - j)},${y(hour.lower)}`).join(' ')} Z`;
  const line = hours.map((hour, i) => `${i ? 'L' : 'M'}${cx(i)},${y(hour.load)}`).join(' ');
  const selected = hover == null ? null : hours[hover];
  return <div className="chart">
    <div className="chart-scroll"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Predicted electricity use for each of the next 24 hours, with likely range, solar output and electricity rates">
      {[0, 1, 2, 3, 4].map(tick => <g key={tick}><line x1={L} x2={W - R} y1={y(max * tick / 4)} y2={y(max * tick / 4)} className="grid" /><text x={L - 10} y={y(max * tick / 4) + 4} textAnchor="end">{fmt(max * tick / 4, 1)}</text></g>)}
      {hasSolar && hours.map((hour, i) => hour.solar > 0.001 && <rect key={i} x={cx(i) - slot * 0.32} width={slot * 0.64} y={y(hour.solar)} height={y(0) - y(hour.solar)} rx={4} className="solar-bar" />)}
      <path d={band} className="band" />
      <path d={line} className="forecast-line" />
      {hours.map((hour, i) => <circle key={i} cx={cx(i)} cy={y(hour.load)} r={hover === i ? 6 : 3.5} className="forecast-dot" />)}
      {hover != null && <line x1={cx(hover)} x2={cx(hover)} y1={T} y2={H - B} className="crosshair" />}
      {hours.map((hour, i) => i % 3 === 0 && <text key={i} x={cx(i)} y={H - B + 20} textAnchor="middle">{hourLabel(hour.hour)}</text>)}
      {hours.map((hour, i) => <rect key={i} x={L + slot * i + 1} width={slot - 2} y={H - B + 34} height={10} rx={3} className={`rate-${rateKind(hour.hour, tariff)}`} />)}
      <text x={L} y={H - 8} className="axis-note">Electricity rate each hour</text>
      <text x={L} y={T - 8} className="axis-note">kWh per hour</text>
      {hours.map((_, i) => <rect key={i} x={L + slot * i} width={slot} y={T} height={H - T - B + 46} fill="transparent" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(i)} />)}
    </svg></div>
    <div className="chart-caption">{selected
      ? <><strong>{hourLabel(selected.hour)}</strong><span>Expected use <b>{fmt(selected.load)} kWh</b></span><span>Likely {fmt(selected.lower)}–{fmt(selected.upper)} kWh</span>{hasSolar && <span>Solar <b>{fmt(selected.solar)} kWh</b></span>}<span>{rateLabels[rateKind(selected.hour, tariff) as keyof typeof rateLabels]} rate ₹{fmt(tariff[rateKind(selected.hour, tariff) as keyof Tariff] as number)}/kWh</span></>
      : <span>Hover or tap any hour for details.</span>}</div>
  </div>;
}

function HistoryChart({ points, windowSize }: { points: any[]; windowSize: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const view = points.slice(-windowSize);
  const W = 1060; const H = 300; const L = 52; const R = 14; const T = 18; const B = 36;
  const max = Math.max(...view.flatMap(point => [point.actual, point.upper]), 0.1) * 1.08;
  const x = (i: number) => L + i * (W - L - R) / Math.max(1, view.length - 1);
  const y = (value: number) => T + (1 - value / max) * (H - T - B);
  const path = (key: string) => view.map((point, i) => `${i ? 'L' : 'M'}${x(i)},${y(point[key])}`).join(' ');
  const band = `${path('upper')} ${[...view].reverse().map((point, j) => `L${x(view.length - 1 - j)},${y(point.lower)}`).join(' ')} Z`;
  const pick = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const svgX = (event.clientX - box.left) * W / box.width;
    setHover(Math.max(0, Math.min(view.length - 1, Math.round((svgX - L) * (view.length - 1) / (W - L - R)))));
  };
  const selected = hover == null ? null : view[hover];
  const inside = selected && selected.actual >= selected.lower && selected.actual <= selected.upper;
  return <div className="chart">
    <div className="chart-scroll"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Actual electricity use compared with the forecast and its likely range" onMouseMove={pick} onMouseLeave={() => setHover(null)}>
      {[0, 1, 2, 3, 4].map(tick => <g key={tick}><line x1={L} x2={W - R} y1={y(max * tick / 4)} y2={y(max * tick / 4)} className="grid" /><text x={L - 10} y={y(max * tick / 4) + 4} textAnchor="end">{fmt(max * tick / 4, 1)}</text></g>)}
      <path d={band} className="band" />
      <path d={path('actual')} className="actual-line" />
      <path d={path('forecast')} className="forecast-line thin" />
      {[0, .25, .5, .75, 1].map((fraction, i) => { const index = Math.round((view.length - 1) * fraction); return <text key={i} x={x(index)} y={H - 10} textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}>{clockLabel(view[index].timestamp)}</text>; })}
      {selected && <line x1={x(hover!)} x2={x(hover!)} y1={T} y2={H - B} className="crosshair" />}
      <text x={L} y={T - 8} className="axis-note">kWh per hour</text>
    </svg></div>
    <div className="chart-caption">{selected
      ? <><strong>{clockLabel(selected.timestamp)}</strong><span>Actual <b>{fmt(selected.actual)} kWh</b></span><span>Forecast <b>{fmt(selected.forecast)} kWh</b></span><span>Range {fmt(selected.lower)}–{fmt(selected.upper)}</span><span className={inside ? 'good' : 'bad'}>{inside ? 'Inside the range' : 'Outside the range'}</span></>
      : <span>Hover over the chart to compare any hour.</span>}</div>
  </div>;
}

function MiniBars({ values, labels, names, emphasis = -1 }: { values: number[]; labels: string[]; names: string[]; emphasis?: number }) {
  const max = Math.max(...values, 1e-9);
  const present = values.map((value, i) => ({ value, i })).filter(item => item.value > 0);
  const high = present.reduce((best, item) => item.value > best.value ? item : best, present[0] ?? { value: 0, i: 0 });
  const low = present.reduce((best, item) => item.value < best.value ? item : best, present[0] ?? { value: 0, i: 0 });
  return <>
    <div className="mini-bars" role="img" aria-label={`Highest ${names[high.i]} at ${fmt(high.value)} kWh, lowest ${names[low.i]} at ${fmt(low.value)} kWh`}>{values.map((value, i) => <div className="mini-col" key={i} title={`${names[i]} · ${fmt(value)} kWh`}>
      <div className={`mini-bar ${i === emphasis ? 'peak' : ''}`} style={{ height: `${Math.max(3, value / max * 100)}%` }} />
      <span>{labels[i]}</span>
    </div>)}</div>
    <div className="mini-summary"><span><b className="dot peak" />Highest <strong>{names[high.i]}</strong> · {fmt(high.value)} kWh</span><span><b className="dot" />Lowest <strong>{names[low.i]}</strong> · {fmt(low.value)} kWh</span><span>Range {fmt(high.value / Math.max(low.value, 1e-9), 1)}×</span></div>
  </>;
}

/* ---------- Plan page pieces ---------- */

function AppliancePlanner({ hours, tariff }: { hours: any[]; tariff: Tariff }) {
  const [choice, setChoice] = useState(0);
  const [custom, setCustom] = useState(appliances[0]);
  const result = useMemo(() => applianceOptions(hours, tariff, custom), [hours, tariff, custom]);
  const saving = result.worst.cost - result.best.cost;
  const ties = result.options.filter((option: any) => option.cost - result.best.cost < 0.01);
  const tieRun = ties.length > 1 && ties.every((option: any, i: number) => !i || option.start === ties[i - 1].start + 1);
  const maxCost = Math.max(...result.options.map((option: any) => option.cost), 1e-9);
  const pick = (index: number) => { setChoice(index); setCustom(appliances[index]); };
  return <Card title="Best time to run an appliance" icon={PlugZap} subtitle="Pick something you can run any time. GridLens finds the cheapest start in the next 24 hours.">
    <div className="chips">{appliances.map((item, i) => <button key={item.label} className={choice === i ? 'on' : ''} onClick={() => pick(i)}>{item.label}</button>)}</div>
    <div className="appliance-inputs">
      <label>Energy per run<span><input type="number" min="0.1" max="20" step="0.1" value={custom.kwh} onChange={event => setCustom({ ...custom, kwh: Math.max(0.1, Number(event.target.value) || 0.1) })} /> kWh</span></label>
      <label>Runs for<span><input type="number" min="1" max="12" step="1" value={custom.hours} onChange={event => setCustom({ ...custom, hours: Math.max(1, Math.min(12, Math.round(Number(event.target.value) || 1))) })} /> hours</span></label>
    </div>
    <div className="best-time">
      <div><span>Best start</span><strong>{hourLabel(result.best.hour)}</strong><small>adds about {money(result.best.cost)}</small></div>
      <div><span>Worst start</span><strong>{hourLabel(result.worst.hour)}</strong><small>adds about {money(result.worst.cost)}</small></div>
      <div className="saving"><span>You save</span><strong>{money(saving)}</strong><small>by picking the best time</small></div>
    </div>
    <div className="cost-bars" aria-label="Extra cost for each possible start time">{result.options.map((option: any) => <div key={option.start} className={option.start === result.best.start ? 'best' : ties.includes(option) ? 'tie' : option.start === result.worst.start ? 'worst' : ''} title={`Start ${hourLabel(option.hour)} · adds ${money(option.cost)}`}>
      <i style={{ height: `${Math.max(6, Math.max(0, option.cost) / maxCost * 100)}%` }} /><span>{option.start % 3 === 0 ? hourLabel(option.hour) : ''}</span>
    </div>)}</div>
    <p className="hint">{tieRun ? <>Any start from <strong>{hourLabel(ties[0].hour)}</strong> to <strong>{hourLabel(ties[ties.length - 1].hour)}</strong> costs the same, so pick whichever suits you. </> : ties.length > 1 ? <>{ties.length} start times tie for cheapest. </> : null}Each bar is the extra cost if you start at that hour. Shorter is cheaper.</p>
  </Card>;
}

function SetupPanel({ systemKw, setSystemKw, tariff, setTariff, solar }: any) {
  const rate = (key: keyof Tariff, label: string) => <label className="rate-input">{label}<span>₹<input type="number" min="0" max="100" step="0.1" value={tariff[key]} onChange={event => setTariff({ ...tariff, [key]: Math.max(0, Number(event.target.value) || 0) })} />/kWh</span></label>;
  const hourSelect = (key: keyof Tariff) => <select value={tariff[key]} onChange={event => setTariff({ ...tariff, [key]: Number(event.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select>;
  return <Card title="Your home setup" icon={SlidersHorizontal} subtitle="Change these to match your home and bill. They are saved in this browser." action={<button className="link-button" onClick={() => { setSystemKw(3); setTariff({ ...defaultTariff }); }}><RotateCcw size={14} />Reset</button>}>
    <div className="setup-block">
      <div className="setup-label"><Sun size={16} /><strong>Solar panels</strong><span className="value-pill">{systemKw === 0 ? 'None' : `${fmt(systemKw, 1)} kW`}</span></div>
      <input type="range" min="0" max="10" step="0.5" value={systemKw} disabled={!solar} onChange={event => setSystemKw(Number(event.target.value))} aria-label="Solar panel size in kilowatts" />
      <p className="hint">{solar
        ? <>A typical Indian rooftop system is 2–5 kW. Set 0 if you have no panels. The daily solar shape comes from {solarBasis(solar)}.</>
        : <>Your data has no solar readings, so solar is left out of the plan.</>}</p>
    </div>
    <div className="setup-block">
      <div className="setup-label"><Wallet size={16} /><strong>Electricity rates</strong></div>
      <div className="rate-grid">
        <div className="rate-row"><i className="rate-peak" />{rate('peak', 'Peak')}<span className="window">{hourSelect('peakFrom')} to {hourSelect('peakTo')}</span></div>
        <div className="rate-row"><i className="rate-offPeak" />{rate('offPeak', 'Low')}<span className="window">{hourSelect('offFrom')} to {hourSelect('offTo')}</span></div>
        <div className="rate-row"><i className="rate-normal" />{rate('normal', 'Normal')}<span className="window muted">all other hours</span></div>
        <div className="rate-row"><i className="rate-export" />{rate('exportRate', 'Sold back')}<span className="window muted">credit per kWh sent to the grid</span></div>
      </div>
      <p className="hint">These are example rates. Check your electricity bill or your supplier’s time-of-day tariff and enter yours.</p>
    </div>
  </Card>;
}

function GettingStarted({ onClose }: { onClose: () => void }) {
  return <section className="card guide">
    <header className="card-head"><div><h2><Sparkles size={18} />New here? GridLens in 30 seconds</h2><p>GridLens predicts a home’s electricity use for the next 24 hours, then helps you spend less.</p></div><button className="icon-button" aria-label="Hide this guide" onClick={onClose}><X size={16} /></button></header>
    <ol className="guide-steps">
      <li><b>1</b><div><strong>See tomorrow</strong><span>Expected use each hour, with a likely range, solar output and the rate you’ll pay.</span></div></li>
      <li><b>2</b><div><strong>Plan around it</strong><span>Set your solar size and rates, then pick an appliance to find its cheapest start time.</span></div></li>
      <li><b>3</b><div><strong>Trust, but check</strong><span>The “How accurate?” page shows how well it did on recent data it never saw.</span></div></li>
    </ol>
  </section>;
}

/* ---------- Saved forecasts (MongoDB) ---------- */

function SavedForecasts() {
  const [runs, setRuns] = useState<any[] | null>(null);
  const [problem, setProblem] = useState('');
  const load = () => listForecasts().then(found => { setRuns(found); setProblem(''); }, reason => setProblem(reason.message));
  useEffect(() => { load(); }, []);
  const remove = (id: string) => deleteForecast(id).then(load, reason => setProblem(reason.message));
  return <Card title="Saved forecasts" icon={Save} subtitle="Forecasts you saved from this browser, kept in the GridLens database (MongoDB).">
    {problem && <p className="hint" role="alert">{problem}</p>}
    {!problem && !runs && <p className="hint">Loading…</p>}
    {runs?.length === 0 && <p className="hint">Nothing saved yet. Press “Save forecast” on the “Next 24 hours” page.</p>}
    {!!runs?.length && <div className="table-wrap"><table><thead><tr><th>Forecast</th><th>Saved</th><th>Data</th><th>Expected use</th><th>Expected cost</th><th>Average error</th><th aria-label="Delete" /></tr></thead>
      <tbody>{runs.map(run => <tr key={run.id}><td><strong>{run.label}</strong></td><td>{new Date(run.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</td><td>{run.dataset}</td><td>{fmt(run.plan.hours.reduce((sum: number, hour: any) => sum + hour.load, 0), 1)} kWh</td><td>{money(run.plan.cost.total)}</td><td>{fmt(run.metrics.find((m: any) => m.name === 'Time-of-day mix')?.mae, 3)} kWh</td><td><button className="icon-button" aria-label={`Delete ${run.label}`} onClick={() => remove(run.id)}><Trash2 size={15} /></button></td></tr>)}</tbody></table></div>}
    <p className="hint">Saving sends the 24-hour plan, its cost, your rates and the accuracy scores. Your meter readings are never sent.</p>
  </Card>;
}

/* ---------- How it works ---------- */

function HowItWorks({ onExport, ready }: { onExport: () => void; ready: boolean }) {
  return <>
    <Explain title="In one sentence">GridLens learns your home’s daily rhythm from past meter readings, predicts every hour of the next day with an honest likely range, and turns that into a cost and a best time to run your appliances.</Explain>
    <Card title="What GridLens does" icon={Sparkles}>
      <div className="feature-grid">
        <article><CalendarClock size={20} /><strong>Plans a whole day ahead</strong><p>All 24 hours of tomorrow are forecast at once, using only readings from at least a day earlier, so the plan is ready before the day starts.</p></article>
        <article><ShieldCheck size={20} /><strong>Shows how sure it is</strong><p>Every hour has a likely range. It is sized so the real value lands inside about 9 times in 10, and the Accuracy page checks that it does.</p></article>
        <article><Clock3 size={20} /><strong>Blends by time of day</strong><p>Three methods are mixed differently for night, morning, afternoon and evening, because each one is better at different times.</p></article>
        <article><Sun size={20} /><strong>Counts your solar</strong><p>Solar output is estimated for your panel size, so you see how much comes from the roof and how much from the grid.</p></article>
        <article><Wallet size={20} /><strong>Puts a price on it</strong><p>Your peak, normal and low rates (and solar sold back) turn the forecast into an expected cost for the day.</p></article>
        <article><PlugZap size={20} /><strong>Suggests the best time</strong><p>For any appliance you can shift, it tries every start time and shows the cheapest one and how much you save.</p></article>
      </div>
    </Card>
    <div className="grid-2">
      <Card title="How a forecast is made" icon={ChartLine}>
        <div className="steps">
          <article><b>1</b><div><strong>Tidy the readings</strong><p>15-minute readings are added up into hours. Hour of day, weekday and month are noted.</p></div></article>
          <article><b>2</b><div><strong>Look back a day and a week</strong><p>The same hour yesterday, two days ago and last week, plus yesterday’s average, are strong clues for tomorrow.</p></div></article>
          <article><b>3</b><div><strong>Train and tune three methods</strong><p>A simple trend line, a forest of decision trees, and boosting, which keeps correcting its own mistakes. A few settings are tried for each, and the one that does best on practice data is kept.</p></div></article>
          <article><b>4</b><div><strong>Blend and size the range</strong><p>On practice data, pick the best mix for each part of the day. Each hour’s likely range is then sized from that hour’s misses on the last 30 days.</p></div></article>
          <article><b>5</b><div><strong>Test honestly, then relearn</strong><p>Score everything on the most recent 20% it never saw. Then relearn from all data to make the real plan.</p></div></article>
        </div>
      </Card>
      <Card title="Good to know" icon={CircleHelp}>
        <ul className="checks">
          <li><Check size={16} /><span>All the forecasting runs in your browser, and your meter readings are never uploaded.</span></li>
          <li><Check size={16} /><span>Press “Save forecast” to keep a plan in the GridLens database (MongoDB). Only the plan, your rates and the scores are stored, and only this browser can list or delete them.</span></li>
          <li><Check size={16} /><span>Finished forecasts are saved in this browser, so the same data opens straight away next time without training again.</span></li>
          <li><Check size={16} /><span>The sample is one household’s readings from 2023–2024. Upload your own to plan your home.</span></li>
          <li><Check size={16} /><span>The sample’s solar readings come from a much larger system, are unusually low until mid-February 2023 and stop at the end of 2023. GridLens skips the low stretch and uses only the daily shape, scaled to your panel size.</span></li>
          <li><Check size={16} /><span>Solar is estimated from typical days, not a weather forecast, so cloudy days will produce less.</span></li>
          <li><Check size={16} /><span>Costs are worked out hour by hour using the rates you enter. Fixed charges and taxes on your bill aren’t included.</span></li>
        </ul>
        <button className="button" disabled={!ready} onClick={onExport}><ArrowDownToLine size={16} />Download full report</button>
      </Card>
    </div>
    <Card title="Jargon buster" icon={BookOpen}>
      <div className="glossary">
        <article><strong>kWh</strong><p>Kilowatt-hour, the unit on your bill. A 1,000-watt heater running for an hour uses 1 kWh.</p></article>
        <article><strong>kW (solar size)</strong><p>How much power your panels make in full sun. A 3 kW system makes about 3 kWh in a sunny hour.</p></article>
        <article><strong>Likely range</strong><p>The band where the real value should land about 90% of the time.</p></article>
        <article><strong>Average error</strong><p>How far off the forecast is, on average, per hour. Smaller is better.</p></article>
        <article><strong>Typical error</strong><p>Like average error, but big misses count extra. Smaller is better.</p></article>
        <article><strong>Fit score</strong><p>How well the forecast follows the ups and downs, from 0 to 1. Bigger is better.</p></article>
        <article><strong>Peak / low rates</strong><p>Many suppliers charge more in the evening peak and less at quieter times. Your bill shows yours.</p></article>
        <article><strong>Missing readings</strong><p>Gaps are filled with typical values from the learning period and flagged so the methods aren’t misled.</p></article>
      </div>
    </Card>
  </>;
}

/* ---------- App ---------- */

export default function App() {
  const [page, setPage] = useState<Page>('Plan');
  const [rows, setRows] = useState<any[]>([]);
  const [source, setSource] = useState('Sample household');
  const [sourceInfo, setSourceInfo] = useState({ sourceRows: 70176, cadenceMinutes: 15 });
  const [result, setResult] = useState<any>(null);
  const [includeContext, setIncludeContext] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ stage: 'Loading the sample data', done: 0, total: 1 });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [windowSize, setWindowSize] = useState(168);
  const [showGuide, setShowGuide] = useState(() => localStorage.getItem('gridlens-guide') !== 'hidden');
  const [settings] = useState(loadSettings);
  const [systemKw, setSystemKw] = useState<number>(settings.systemKw);
  const [tariff, setTariff] = useState<Tariff>(settings.tariff);
  const [backtest, setBacktest] = useState<any>(null);
  const [checking, setChecking] = useState(false);
  const [checkProgress, setCheckProgress] = useState({ stage: '', done: 0, total: 1 });
  const fileInput = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const checkRef = useRef<Worker | null>(null);

  const summary = useMemo(() => rows.length ? summarizeRows(rows) : null, [rows]);
  const seasonality = useMemo(() => rows.length ? seasonalSummary(rows) : null, [rows]);
  const solar = useMemo(() => result && rows.length ? solarProfile(rows, result.plan.map((hour: any) => hour.timestamp)) : null, [result, rows]);
  const hours = useMemo(() => result ? energyPlan(result.plan, solar, solar ? systemKw : 0) : [], [result, solar, systemKw]);
  const cost = useMemo(() => hours.length ? planCost(hours, tariff) : null, [hours, tariff]);

  useEffect(() => { localStorage.setItem('gridlens-settings', JSON.stringify({ systemKw, tariff })); }, [systemKw, tariff]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [page]);

  function hideGuide() { localStorage.setItem('gridlens-guide', 'hidden'); setShowGuide(false); }

  function startWorker(kind: 'forecast' | 'backtest', data: any[], useContext: boolean) {
    const ref = kind === 'forecast' ? workerRef : checkRef;
    ref.current?.terminate();
    const worker = new Worker(new URL('../lib/forecast-worker.mjs', import.meta.url), { type: 'module' });
    ref.current = worker;
    const setRunning = kind === 'forecast' ? setBusy : setChecking;
    const setStep = kind === 'forecast' ? setProgress : setCheckProgress;
    setRunning(true);
    setError('');
    setStep({ stage: 'Getting the data ready', done: 0, total: 1 });
    const finish = () => { setRunning(false); worker.terminate(); ref.current = null; };
    worker.onmessage = event => {
      if (event.data.type === 'progress') setStep(event.data.progress);
      if (event.data.type === 'result') {
        if (kind === 'forecast') {
          setResult(event.data.result);
          setMessage(event.data.cached ? 'Your 24-hour plan is ready. It was saved in this browser last time, so nothing had to be retrained.' : 'Your 24-hour plan is ready.');
        } else {
          setBacktest(event.data.result);
        }
        finish();
      }
      if (event.data.type === 'error') { setError(event.data.message); finish(); }
    };
    worker.onerror = () => { setError('Something went wrong while calculating. Please reload the page and try again.'); finish(); };
    worker.postMessage({ kind, rows: data, includeContext: useContext });
  }

  function runForecast(data = rows, useContext = includeContext) {
    checkRef.current?.terminate();
    setChecking(false);
    setBacktest(null);
    startWorker('forecast', data, useContext);
  }

  useEffect(() => {
    let alive = true;
    fetch('/data/household-hourly.csv')
      .then(response => { if (!response.ok) throw new Error('The sample data could not be loaded.'); return response.text(); })
      .then(text => {
        if (!alive) return;
        const parsed = parseCSV(text);
        setRows(parsed.rows);
        runForecast(parsed.rows, true);
      })
      .catch(reason => { if (alive) { setError(reason instanceof Error ? reason.message : 'Could not load the data.'); setBusy(false); } });
    return () => { alive = false; workerRef.current?.terminate(); checkRef.current?.terminate(); };
  }, []);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 5000);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function upload(file?: File) {
    if (!file) return;
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('That file is too large. Please choose a CSV smaller than 25 MB.');
      const parsed = parseCSV(await file.text());
      setRows(parsed.rows);
      setSource(file.name);
      setSourceInfo({ sourceRows: parsed.sourceRows, cadenceMinutes: parsed.cadenceMinutes });
      setResult(null);
      setMessage(`Loaded ${parsed.rows.length.toLocaleString()} hours of readings. Your file stays on this computer.`);
      runForecast(parsed.rows, includeContext);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This CSV could not be read. See “Your data” for the expected format.');
    }
    if (fileInput.current) fileInput.current.value = '';
  }

  function exportPlan() {
    if (!hours.length) return;
    const header = 'timestamp,expected_kwh,likely_low_kwh,likely_high_kwh,solar_kwh,from_grid_kwh,sold_back_kwh,rate_type,rate_per_kwh\n';
    const body = hours.map((hour: any) => { const kind = rateKind(hour.hour, tariff); return [hour.timestamp, hour.load, hour.lower, hour.upper, hour.solar, hour.grid, hour.exported, kind, tariff[kind as keyof Tariff]].join(','); }).join('\n');
    saveFile('gridlens-24-hour-plan.csv', header + body);
    setMessage('24-hour plan downloaded as a spreadsheet (CSV).');
  }

  async function savePlan() {
    if (!result || !cost) return;
    setSaving(true);
    setError('');
    try {
      const saved = await saveForecast({
        dataset: source === 'Sample household' ? source : 'Uploaded file',   // a file name can be personal, so it is not sent
        hourlyRows: rows.length,
        settings: { includeWeatherAndActivity: result.includeContext, solarPanelKw: solar ? systemKw : 0, tariff },
        metrics: result.metrics.map(({ name, mae, rmse, r2, mape }: any) => ({ name, mae, rmse, r2, mape })),
        likelyRange: { level: result.range.level, coverage: result.range.coverage, averageWidth: result.range.averageWidth },
        plan: { hours: hours.map(({ timestamp, load, lower, upper, solar: pv, grid, exported }: any) => ({ timestamp, load, lower, upper, solar: pv, grid, exported })), cost },
      });
      setMessage(`Saved to the database as “${saved.label}”. See it under “Your data”.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The forecast could not be saved.');
    }
    setSaving(false);
  }

  function exportPredictions() {
    if (!result) return;
    const header = 'timestamp,actual_kwh,forecast_kwh,likely_low_kwh,likely_high_kwh,one_mix_kwh,trend_line_kwh,tree_forest_kwh,boosting_kwh\n';
    const body = result.points.map((point: any) => [point.timestamp, point.actual, point.forecast, point.lower, point.upper, point.fixed, point.linear, point.forest, point.boosting].join(',')).join('\n');
    saveFile('gridlens-test-predictions.csv', header + body);
    setMessage('Test predictions downloaded as a spreadsheet (CSV).');
  }

  function exportReport() {
    if (!result) return;
    const report = {
      project: 'GridLens',
      data: { source, sourceRows: sourceInfo.sourceRows, sourceCadenceMinutes: sourceInfo.cadenceMinutes, hourlyRows: rows.length, first: summary?.first, last: summary?.last, missing: summary?.missing },
      settings: { includeWeatherAndActivity: result.includeContext, solarPanelKw: solar ? systemKw : 0, tariff },
      plan: { hours: hours.map(({ timestamp, load, lower, upper, solar: pv, grid, exported }: any) => ({ timestamp, load, lower, upper, solar: pv, grid, exported })), cost, solarBasis: solar && { basis: solar.basis, month: solar.month, referenceKw: solar.referenceKw } },
      evaluation: {
        split: result.split, trainEnd: result.trainEnd, blendStart: result.blendStart, calibrationStart: result.calibrationStart, testStart: result.testStart,
        metrics: result.metrics, likelyRange: { level: result.range.level, coverage: result.range.coverage, averageWidth: result.range.averageWidth },
        oneMixWeights: result.weights, timeOfDayWeights: timeBlocks.map((block: any, i: number) => ({ ...block, weights: result.blockWeights[i] })),
        rollingCheck: backtest,
      },
      modelSettings: result.modelSettings,
    };
    saveFile('gridlens-report.json', JSON.stringify(report, null, 2), 'application/json');
    setMessage('Full report downloaded.');
  }

  const forecastMetric = result?.metrics.find((m: any) => m.name === 'Time-of-day mix');
  const fixedMetric = result?.metrics.find((m: any) => m.name === 'Fixed mix');
  const yesterdayMetric = result?.metrics.find((m: any) => m.name === 'Same hour yesterday');
  const beatsYesterday = forecastMetric && yesterdayMetric ? (1 - forecastMetric.mae / yesterdayMetric.mae) * 100 : null;
  const totalUse = hours.reduce((sum: number, hour: any) => sum + hour.load, 0);
  const peakHour = hours.length ? hours.reduce((best: any, hour: any) => hour.load > best.load ? hour : best, hours[0]) : null;
  const pending = progress.total > 1 ? Math.round(progress.done / progress.total * 100) : null;
  // A score is marked best when it ties the best one at the precision shown in the table.
  const bestShown = (key: string, digits: number, higher = false) => {
    if (!result) return '';
    const values = result.metrics.map((m: any) => m[key]).filter(Number.isFinite);
    return fmt(higher ? Math.max(...values) : Math.min(...values), digits);
  };
  const best = { mae: bestShown('mae', 3), rmse: bestShown('rmse', 3), r2: bestShown('r2', 3, true), mape: bestShown('mape', 1) };
  const mixDifference = forecastMetric && fixedMetric ? (1 - forecastMetric.mae / fixedMetric.mae) * 100 : 0;

  const needsForecast = page === 'Plan' || page === 'Accuracy';

  const titles: Record<Page, [string, string]> = {
    Plan: ['Your next 24 hours', result ? `Forecast for the 24 hours after your last reading, starting ${dayLabel(result.plan[0].timestamp)}` : 'Predicting electricity use, solar and cost for the coming day.'],
    Accuracy: ['How accurate is GridLens?', 'Every number here comes from recent data the forecast never saw while learning.'],
    Patterns: ['When does this home use the most?', 'Average use by time of day, day of week, month and season.'],
    Data: ['Your data', 'See what was loaded, check for gaps, or upload your own readings.'],
    How: ['How it works', 'What GridLens does and how, in plain language.'],
  };

  return <div className="app">
    <aside className="sidebar">
      <a href="#plan" className="brand" onClick={event => { event.preventDefault(); setPage('Plan'); }}><span className="brand-mark"><Zap size={19} fill="currentColor" /></span>gridlens</a>
      <p className="tagline">Plan tomorrow’s electricity, privately.</p>
      <nav>{pages.map(([key, label, Icon, hint]) => <button key={key} className={page === key ? 'active' : ''} onClick={() => setPage(key)} aria-current={page === key ? 'page' : undefined}><Icon size={18} /><span>{label}<small>{hint}</small></span></button>)}</nav>
      <div className="side-data">
        <span className="eyebrow">DATA IN USE</span>
        <strong>{source}</strong>
        <small>{rows.length ? `${rows.length.toLocaleString()} hours · ${summary ? `${shortDate(summary.first)} – ${shortDate(summary.last)}` : ''}` : 'Loading…'}</small>
        <button className="link-button" disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={14} />Upload my own</button>
      </div>
      <div className="privacy"><ShieldCheck size={15} />Readings stay in your browser</div>
    </aside>

    <div className="main">
      <header className="page-head">
        <div><h1>{titles[page][0]}</h1><p>{titles[page][1]}</p></div>
        <div className="head-actions">
          <input ref={fileInput} type="file" hidden accept=".csv,text/csv" onChange={event => upload(event.target.files?.[0])} />
          <button className="button" disabled={busy} title="Load your own meter readings from a CSV file" onClick={() => fileInput.current?.click()}><Upload size={16} />Upload data</button>
          <button className="button primary" disabled={busy || !rows.length} title="Recalculate the forecast with the current data" onClick={() => runForecast()}>{busy ? <LoaderCircle size={16} className="spin" /> : <Play size={15} fill="currentColor" />}{busy ? 'Calculating…' : 'Refresh forecast'}</button>
        </div>
      </header>

      {(message || error) && <div className={`toast ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>{error ? <X size={16} /> : <Check size={16} />}<span>{error || message}</span><button aria-label="Dismiss message" onClick={() => { setError(''); setMessage(''); }}><X size={15} /></button></div>}
      {busy && <div className="progress-card"><LoaderCircle size={18} className="spin" /><div><strong>{progress.stage}</strong><small>{pending == null ? 'Working…' : `${pending}%`} · usually 10–20 seconds</small><div className="progress-track"><i style={{ width: `${pending ?? 8}%` }} /></div></div></div>}
      {needsForecast && !result && !busy && rows.length > 0 && !error && <div className="empty"><h2>Press “Refresh forecast” to build your plan</h2><button className="button primary" onClick={() => runForecast()}><Play size={15} />Build plan</button></div>}
      {needsForecast && !result && busy && <div className="skeleton"><div /><div /><div /></div>}

      {result && page === 'Plan' && cost && <>
        {showGuide && <GettingStarted onClose={hideGuide} />}
        <section className="hero">
          <div className="hero-text">
            <span className="eyebrow light">THE SHORT ANSWER</span>
            <p>This home will likely use about <strong>{fmt(totalUse, 1)} kWh</strong> over the next 24 hours, busiest around <strong>{hourLabel(peakHour.hour)}</strong>.
              {solar && systemKw > 0 ? <> With {fmt(systemKw, 1)} kW of solar, about <strong>{fmt(cost.solarUsed, 1)} kWh</strong> comes from your roof and the day should cost around <strong>{money(cost.total)}</strong>, saving {money(cost.solarSaving)}.</> : <> At your rates the day should cost around <strong>{money(cost.total)}</strong>.</>}
            </p>
          </div>
          <div className="hero-figure"><span>Expected cost</span><strong>{money(cost.total)}</strong><small>for the next 24 hours</small></div>
        </section>
        <section className="stats">
          <Stat label="Expected use" value={fmt(totalUse, 1)} unit="kWh" note={`Busiest hour: ${hourLabel(peakHour.hour)} (${fmt(peakHour.load)} kWh)`} icon={Zap} tone="green" />
          <Stat label="From solar" value={fmt(cost.solarUsed, 1)} unit="kWh" note={solar && systemKw > 0 ? `${fmt(totalUse ? cost.solarUsed / totalUse * 100 : 0, 0)}% of your use · ${fmt(cost.exportKwh, 1)} kWh sold back` : solar ? 'Set your panel size below' : 'No solar readings in your data'} icon={Sun} tone="amber" />
          <Stat label="From the grid" value={fmt(cost.gridKwh, 1)} unit="kWh" note={`${fmt(hours.filter((hour: any) => rateKind(hour.hour, tariff) === 'peak').reduce((sum: number, hour: any) => sum + hour.grid, 0), 1)} kWh of it at peak rates`} icon={PlugZap} />
          <Stat label={<Term tip="How often the real value landed inside the likely range on recent test data.">Forecast reliability</Term>} value={fmt(result.range.coverage * 100, 0)} unit="%" note="of recent hours landed inside the likely range" icon={ShieldCheck} />
        </section>
        <Card title="Hour by hour" icon={ChartLine} subtitle="The line is the expected use. The shaded band is the likely range." action={<div className="card-actions"><button className="button small" disabled={saving || busy} onClick={savePlan}>{saving ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}{saving ? 'Saving…' : 'Save forecast'}</button><button className="button small" onClick={exportPlan}><ArrowDownToLine size={15} />Download plan</button></div>}>
          <div className="legend"><span><i className="key-line" />Expected use</span><span><i className="key-band" />Likely range (9 in 10)</span>{solar && systemKw > 0 && <span><i className="key-solar" />Solar output</span>}<span className="rate-keys"><i className="rate-peak" />Peak<i className="rate-normal" />Normal<i className="rate-offPeak" />Low rate</span></div>
          <PlanChart hours={hours} tariff={tariff} hasSolar={!!solar && systemKw > 0} />
        </Card>
        <div className="grid-2">
          <AppliancePlanner hours={hours} tariff={tariff} />
          <SetupPanel systemKw={systemKw} setSystemKw={setSystemKw} tariff={tariff} setTariff={setTariff} solar={solar} />
        </div>
      </>}

      {result && page === 'Accuracy' && <>
        <section className="hero soft">
          <div className="hero-text">
            <span className="eyebrow">THE SHORT ANSWER</span>
            <p>On the most recent {result.split.test.toLocaleString()} hours ({shortDate(result.testStart)} – {shortDate(result.points[result.points.length - 1].timestamp)}), predicted a full day ahead, GridLens was off by <strong>{fmt(forecastMetric.mae, 3)} kWh</strong> per hour on average{beatsYesterday != null && <> — <strong>{fmt(Math.abs(beatsYesterday), 0)}% {beatsYesterday >= 0 ? 'better' : 'worse'}</strong> than guessing “same as yesterday”</>}. The likely range caught the real value <strong>{fmt(result.range.coverage * 100, 0)}%</strong> of the time (aim: 90%).</p>
          </div>
        </section>
        <section className="stats">
          <Stat label={<Term tip="Mean absolute error: how far off each hourly forecast was, on average. Smaller is better.">Average error</Term>} value={fmt(forecastMetric.mae, 3)} unit="kWh" note={`per hour · about ${fmt(forecastMetric.mape, 1)}% of actual use`} icon={Gauge} tone="green" />
          <Stat label="Better than a simple guess" value={beatsYesterday == null ? '—' : fmt(beatsYesterday, 0)} unit="%" note="compared with “same as yesterday”" icon={Target} />
          <Stat label={<Term tip="The share of test hours where the real value landed inside the likely range. The range is designed for 90%.">Range hit rate</Term>} value={fmt(result.range.coverage * 100, 0)} unit="%" note={`aim 90% · average width ${fmt(result.range.averageWidth)} kWh`} icon={ShieldCheck} />
          <Stat label={<Term tip="R²: how well the forecast follows the ups and downs. 1 is perfect, 0 is no better than a flat average.">Fit score</Term>} value={fmt(forecastMetric.r2, 2)} unit="/ 1" note="closer to 1 is better" icon={Activity} />
        </section>
        <Card title="Forecast vs. what really happened" icon={ChartLine} subtitle="Recent hours the forecast never saw. Each was predicted at least a day ahead." action={<Segmented label="Time range" value={windowSize} onChange={setWindowSize} options={[[48, '2 days'], [168, 'Week'], [720, 'Month']]} />}>
          <div className="legend"><span><i className="key-actual" />What really happened</span><span><i className="key-line" />GridLens forecast</span><span><i className="key-band" />Likely range</span></div>
          <HistoryChart points={result.points} windowSize={windowSize} />
        </Card>
        <Card title="Every method, side by side" icon={ChartColumn} subtitle={`Scored on the same ${result.split.test.toLocaleString()} test hours. The best score in each column is in green; ties at the precision shown are all marked.`} action={<button className="button small" onClick={exportPredictions}><ArrowDownToLine size={15} />Download predictions</button>}>
          <div className="table-wrap"><table><thead><tr><th>Method</th><th><Term tip="Mean absolute error: the average distance from the real value. Smaller is better.">Average error</Term> <small>MAE, kWh ↓</small></th><th><Term tip="Root mean squared error: big misses count extra. Smaller is better.">Typical error</Term> <small>RMSE, kWh ↓</small></th><th><Term tip="How well it follows the ups and downs. 1 is perfect. Bigger is better.">Fit score</Term> <small>R² ↑</small></th><th><Term tip="Mean absolute percentage error: the average miss as a share of actual use. Smaller is better.">Percent error</Term> <small>MAPE ↓</small></th><th>What it is</th></tr></thead>
            <tbody>{result.metrics.map((m: any) => <tr key={m.name} className={m.name === 'Time-of-day mix' ? 'highlight' : ''}><td><strong>{methodNames[m.name] ?? m.name}</strong></td><td className={fmt(m.mae, 3) === best.mae ? 'best' : ''}>{fmt(m.mae, 3)}</td><td className={fmt(m.rmse, 3) === best.rmse ? 'best' : ''}>{fmt(m.rmse, 3)}</td><td className={fmt(m.r2, 3) === best.r2 ? 'best' : ''}>{fmt(m.r2, 3)}</td><td className={fmt(m.mape, 1) === best.mape ? 'best' : ''}>{fmt(m.mape, 1)}%</td><td className="muted">{methodRole[m.name]}</td></tr>)}</tbody></table></div>
          <p className="hint">↓ smaller is better · ↑ bigger is better.</p>
        </Card>
        <div className="grid-2">
          <Card title="How the three methods are mixed" icon={Clock3} subtitle="Each part of the day gets its own mix, chosen on practice data before the test.">
            <div className="mix-rows">{timeBlocks.map((block: any, i: number) => <div className="mix-row" key={block.label}><span>{block.label}<small>{hourLabel(block.from)}–{hourLabel(block.to % 24)}</small></span><div className="mix-bar">{result.blockWeights[i].map((w: number, j: number) => w > 0 && <i key={j} className={`mix-${j}`} style={{ flex: w }} title={`${['Trend line', 'Tree forest', 'Boosting'][j]} ${Math.round(w * 100)}%`}>{w >= 0.12 ? `${Math.round(w * 100)}%` : ''}</i>)}</div></div>)}</div>
            <div className="legend compact"><span><i className="mix-0" />Trend line</span><span><i className="mix-1" />Tree forest</span><span><i className="mix-2" />Boosting</span></div>
            <p className="hint">{Math.abs(mixDifference) < 0.5
              ? <>On this data the time-of-day mix scores about the same as one mix for the whole day ({fmt(forecastMetric.mae, 3)} vs {fmt(fixedMetric.mae, 3)} kWh). It helps more for homes whose routine changes a lot through the day.</>
              : <>The time-of-day mix is {fmt(Math.abs(mixDifference), 1)}% {mixDifference > 0 ? 'more' : 'less'} accurate than using one mix all day ({fmt(forecastMetric.mae, 3)} vs {fmt(fixedMetric.mae, 3)} kWh).</>}</p>
          </Card>
          <Card title="A fair test" icon={ShieldCheck} subtitle="Data is split by time, so the forecast is always judged on the future.">
            <div className="split-bar"><span style={{ flex: 64 }}>Learn 64%</span><span style={{ flex: 9.6 }} title="Tune the methods and choose the mix" /><span style={{ flex: 6.4 }} title="Size the likely range" /><span style={{ flex: 20 }}>Test 20%</span></div>
            <ul className="split-list">
              <li><b className="s0" /><span>Learn from <strong>{result.split.train.toLocaleString()}</strong> hours, up to {shortDate(result.trainEnd)}</span></li>
              <li><b className="s1" /><span>Tune the methods and choose the mix on the next <strong>{result.split.blend.toLocaleString()}</strong> hours</span></li>
              <li><b className="s2" /><span>Measure misses for the likely range on the next <strong>{result.split.calibration.toLocaleString()}</strong> hours</span></li>
              <li><b className="s3" /><span>Test on the final <strong>{result.split.test.toLocaleString()}</strong> hours, from {shortDate(result.testStart)}</span></li>
            </ul>
            <p className="hint">Each test hour’s range uses only misses from at least a day earlier. For the real plan, GridLens relearns from all your data with the same settings and mix.</p>
          </Card>
        </div>
        <Card title="Does it hold up month after month?" icon={CalendarDays} subtitle="Relearn from scratch at four points in time and test on the month after each. Takes about a minute." action={!backtest && <button className="button small" disabled={checking || busy} onClick={() => startWorker('backtest', rows, includeContext)}>{checking ? <LoaderCircle size={15} className="spin" /> : <Play size={14} />}{checking ? 'Checking…' : 'Run monthly check'}</button>}>
          {checking && <div className="inline-progress"><span>{checkProgress.stage}</span><div className="progress-track"><i style={{ width: `${checkProgress.total > 1 ? checkProgress.done / checkProgress.total * 100 : 8}%` }} /></div></div>}
          {!backtest && !checking && <p className="hint">One test period can be lucky. This check repeats the whole process on several different months.</p>}
          {backtest && <>
            <div className="table-wrap"><table><thead><tr><th>Tested month</th><th>GridLens</th><th>One mix all day</th><th>Same as yesterday</th><th>Same as last week</th></tr></thead>
              <tbody>{backtest.folds.map((fold: any) => <tr key={fold.start}><td>{shortDate(fold.start)} – {shortDate(fold.end)}</td><td><strong>{fmt(fold.timeOfDayMix, 3)}</strong></td><td>{fmt(fold.fixedMix, 3)}</td><td>{fmt(fold.sameHourYesterday, 3)}</td><td>{fmt(fold.sameHourLastWeek, 3)}</td></tr>)}
                <tr className="highlight"><td><strong>Average</strong></td><td><strong>{fmt(backtest.average.timeOfDayMix, 3)}</strong></td><td>{fmt(backtest.average.fixedMix, 3)}</td><td>{fmt(backtest.average.sameHourYesterday, 3)}</td><td>{fmt(backtest.average.sameHourLastWeek, 3)}</td></tr></tbody></table></div>
            <p className="hint">Average error in kWh per hour, smaller is better. GridLens beat “same as yesterday” in {backtest.folds.filter((fold: any) => fold.timeOfDayMix < fold.sameHourYesterday).length} of {backtest.folds.length} months.</p>
          </>}
        </Card>
        <details className="card tech">
          <summary><SlidersHorizontal size={16} />Technical settings, for the curious</summary>
          <div className="tech-grid">{Object.entries({ 'Clues used': result.modelSettings.features, 'Trend line': result.modelSettings.linear, 'Tree forest': result.modelSettings.randomForest, 'Boosting': result.modelSettings.boosting, 'Mixing': result.modelSettings.blend, 'Likely range': result.modelSettings.ranges }).map(([key, value]) => <div key={key}><strong>{key}</strong><span>{value as string}</span></div>)}</div>
        </details>
      </>}

      {page === 'Patterns' && seasonality && summary && <>
        <section className="stats">
          <Stat label="Average per hour" value={fmt(summary.meanLoad)} unit="kWh" note="across all the data" icon={Gauge} tone="green" />
          <Stat label="Weekdays" value={fmt(seasonality.dayTypes[0])} unit="kWh" note="average hour, Mon–Fri" icon={CalendarDays} />
          <Stat label="Weekends" value={fmt(seasonality.dayTypes[1])} unit="kWh" note="average hour, Sat–Sun" icon={House} />
          <Stat label="Busiest hour" value={hourLabel(seasonality.hours.indexOf(Math.max(...seasonality.hours)))} note={`${fmt(Math.max(...seasonality.hours))} kWh on average`} icon={Clock3} />
        </section>
        <Explain>Weekends use {seasonality.dayTypes[1] >= seasonality.dayTypes[0] ? 'a little more' : 'a little less'} electricity than weekdays here, and the busiest time is around {hourLabel(seasonality.hours.indexOf(Math.max(...seasonality.hours)))}. These rhythms are what the forecast learns from. The dark bar in each chart is the peak.</Explain>
        <div className="grid-2">
          <Card title="Through the day" icon={Clock3} subtitle="Average use for each hour of the day."><MiniBars values={seasonality.hours} labels={Array.from({ length: 24 }, (_, i) => i % 3 === 0 ? hourLabel(i) : '')} names={Array.from({ length: 24 }, (_, i) => hourLabel(i))} emphasis={seasonality.hours.indexOf(Math.max(...seasonality.hours))} /></Card>
          <Card title="Through the year" icon={Sun} subtitle="Average hourly use in each month."><MiniBars values={seasonality.months} labels={['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']} names={Array.from({ length: 12 }, (_, i) => monthName(i))} emphasis={seasonality.months.indexOf(Math.max(...seasonality.months))} /></Card>
        </div>
        <Card title="Through the seasons" icon={Thermometer} subtitle="Average hourly use in each Indian season.">
          <div className="week-bars season-bars">{seasons.map((season: any, i: number) => <div key={season.label}><span>{season.label}<small>{season.span}</small></span><div><i style={{ width: `${(seasonality.seasons[i] ?? 0) / Math.max(...seasonality.seasons.map((value: number | null) => value ?? 0), 1e-9) * 100}%` }} /></div><strong>{seasonality.seasons[i] == null ? 'No data' : `${fmt(seasonality.seasons[i])} kWh`}</strong></div>)}</div>
        </Card>
        <Card title="Through the week" icon={CalendarDays} subtitle="Average hourly use on each day of the week.">
          <div className="week-bars">{seasonality.weekdays.map((value: number, i: number) => <div key={i}><span>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]}</span><div><i style={{ width: `${value / Math.max(...seasonality.weekdays) * 100}%` }} /></div><strong>{fmt(value)} kWh</strong></div>)}</div>
          <p className="hint">These patterns describe this one household. Other homes will look different.</p>
        </Card>
      </>}

      {page === 'Data' && summary && <>
        <div className="grid-2">
          <Card title={source} icon={Database} subtitle="Currently loaded">
            <div className="facts"><div><span>Hours of data</span><strong>{summary.count.toLocaleString()}</strong></div><div><span>Original readings</span><strong>{sourceInfo.sourceRows.toLocaleString()}</strong></div><div><span>Covers</span><strong>{shortDate(summary.first)} – {shortDate(summary.last)}</strong></div><div><span>Hourly use</span><strong>{fmt(summary.minLoad)} – {fmt(summary.maxLoad)} kWh</strong></div></div>
            <p className="hint">Readings every {sourceInfo.cadenceMinutes} minutes are combined into hours: use and solar are added up, temperature and similar readings are averaged.</p>
            <button className="upload-box" disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={22} /><strong>Upload your own readings</strong><span>CSV file · readings every 15 min or every hour · at least 25 days · up to 25 MB</span></button>
          </Card>
          <Card title="Weather & activity" icon={Thermometer} subtitle="Extra readings that can sharpen the forecast.">
            <label className="toggle"><div><strong>Use weather and activity readings</strong><p>Adds yesterday’s temperature, humidity, occupancy and solar readings for the same hour. Changing this rebuilds the forecast.</p></div><input type="checkbox" checked={includeContext} disabled={busy} onChange={event => { setIncludeContext(event.target.checked); runForecast(rows, event.target.checked); }} /></label>
            <div className="quality">{[
              ['Temperature', summary.missing.temperature, Thermometer],
              ['Humidity', summary.missing.humidity, Droplets],
              ['People at home', summary.missing.occupancy, Activity],
              ['Sunlight', summary.missing.irradiance, Sun],
              ['Solar output', summary.missing.pv, Zap],
            ].map(([label, missing, Icon]: any) => { const present = 1 - missing / summary.count; return <div className="quality-row" key={label}><Icon size={16} /><span>{label}</span><div className="track"><i style={{ width: `${present * 100}%` }} className={present < 0.6 ? 'low' : ''} /></div><strong>{fmt(present * 100, 0)}%</strong></div>; })}</div>
            <p className="hint">Gaps are filled with typical values from the learning period and flagged, so the methods aren’t misled.</p>
          </Card>
        </div>
        <SavedForecasts />
        <Card title="A peek at the data" icon={ChartColumn} subtitle="The first few hours, as GridLens sees them. “—” means a reading is missing.">
          <div className="table-wrap"><table><thead><tr><th>Time</th><th>Use (kWh)</th><th>Temperature</th><th>Humidity</th><th>People at home</th><th>Solar (kWh)</th></tr></thead><tbody>{rows.slice(0, 8).map(row => <tr key={row.timestamp}><td>{clockLabel(row.timestamp)}</td><td>{fmt(row.load, 3)}</td><td>{row.temperature == null ? '—' : `${fmt(row.temperature, 1)} °C`}</td><td>{row.humidity == null ? '—' : `${fmt(row.humidity, 0)}%`}</td><td>{row.occupancy == null ? '—' : fmt(row.occupancy)}</td><td>{row.pv == null ? '—' : fmt(row.pv, 3)}</td></tr>)}</tbody></table></div>
        </Card>
        <Card title="What your file should look like" icon={BookOpen}>
          <p className="body">The simplest file has two columns: <code>timestamp</code> and <code>load_kwh</code> (electricity used).</p>
          <pre className="csv">timestamp,load_kwh{'\n'}2024-01-01 00:00,0.42{'\n'}2024-01-01 01:00,0.38</pre>
          <p className="body">Optional columns: <code>temperature_c</code>, <code>relative_humidity_pct</code>, <code>occupancy_index</code>, <code>irradiance_wm2</code> and <code>pv_kwh</code> (solar output, needed for the solar plan). Rows must be in time order with no skipped intervals.</p>
        </Card>
      </>}

      {page === 'How' && <HowItWorks onExport={exportReport} ready={!!result} />}
      <footer><span><Zap size={13} /> GridLens</span><span>Forecasts run privately in your browser</span></footer>
    </div>
  </div>;
}
