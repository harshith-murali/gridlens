// Fills the MongoDB database with sample data so the project has a visible, working database.
// Run:  npm run db:seed      (needs MONGODB_URI in .env, Node 22+)
// Safe to run again: users are matched by email and forecast runs by label, so nothing is duplicated.
import { readFile } from 'node:fs/promises';
import { randomBytes, scryptSync } from 'node:crypto';
import { getDb, closeClient, DB_NAME } from '../server/db.mjs';

const hashPassword = (password) => {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(password, salt, 32).toString('hex')}`;
};

const now = new Date();
const users = [
  { name: 'Asha Rao', email: 'asha@gridlens.demo', role: 'admin', city: 'Bengaluru', solarPanelKw: 3 },
  { name: 'Ravi Kumar', email: 'ravi@gridlens.demo', role: 'user', city: 'Mysuru', solarPanelKw: 0 },
  { name: 'Meera Nair', email: 'meera@gridlens.demo', role: 'user', city: 'Mangaluru', solarPanelKw: 5 },
  { name: 'Kiran Shetty', email: 'kiran@gridlens.demo', role: 'user', city: 'Hubballi', solarPanelKw: 2 },
].map((u) => ({
  ...u,
  passwordHash: hashPassword('demo-password'), // demo accounts only; never store plain-text passwords
  tariff: { normal: 8, peak: 10, peakFrom: 18, peakTo: 22, offPeak: 6.5, offFrom: 9, offTo: 17, exportRate: 3 },
}));

// Real numbers from this project: the report produced by the forecasting engine on the built-in dataset.
const report = JSON.parse(
  await readFile(new URL('../report/results/gridlens-report-builtin.json', import.meta.url), 'utf8'),
);

const db = await getDb();

// --- users -----------------------------------------------------------------------------------
await db.collection('users').createIndex({ email: 1 }, { unique: true });
for (const u of users) {
  await db.collection('users').updateOne(
    { email: u.email },
    { $set: u, $setOnInsert: { createdAt: now } },
    { upsert: true },
  );
}

// --- forecast runs (one saved forecast per user, using the project's real evaluation report) ---
const runs = db.collection('forecast_runs');
await runs.createIndex({ userEmail: 1, label: 1 }, { unique: true });
const best = [...report.evaluation.metrics].sort((a, b) => a.rmse - b.rmse)[0];
for (const [i, u] of users.entries()) {
  const label = `Next-day forecast #${i + 1}`;
  await runs.updateOne(
    { userEmail: u.email, label },
    {
      $set: {
        userEmail: u.email,
        label,
        dataset: report.data.source,
        hourlyRows: report.data.hourlyRows,
        settings: report.settings,
        bestModel: best.name,
        metrics: report.evaluation.metrics.map(({ name, mae, rmse, r2, mape }) => ({ name, mae, rmse, r2, mape })),
        likelyRange: report.evaluation.likelyRange,
        plan: { hours: report.plan.hours, cost: report.plan.cost },
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  );
}

// --- activity log ----------------------------------------------------------------------------
await db.collection('activity_log').insertOne({
  event: 'seed',
  message: 'Sample users and forecast runs inserted',
  at: new Date(),
});

console.log(`Connected to MongoDB database "${DB_NAME}"`);
for (const name of ['users', 'forecast_runs', 'activity_log']) {
  console.log(`  ${name.padEnd(14)} ${await db.collection(name).countDocuments()} documents`);
}
await closeClient();
