// GET /api/db-status: connection status, document counts and the sample documents, for /database.html.
// Only the made-up sample users (…@gridlens.demo) are listed. Forecasts saved from the app belong to
// one browser and are read through /api/forecasts instead.
import { getDb, DB_NAME } from '../server/db.mjs';
import { fail, send } from '../server/http.mjs';

const SAMPLE = /@gridlens\.demo$/;

export default async function handler(req, res) {
  if (req.method && req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  try {
    const db = await getDb();
    await db.command({ ping: 1 });
    const collections = {};
    for (const name of ['users', 'forecast_runs', 'activity_log']) collections[name] = await db.collection(name).countDocuments();
    const users = await db.collection('users')
      .find({ email: SAMPLE }, { projection: { _id: 0, name: 1, email: 1, role: 1, city: 1, solarPanelKw: 1 } })
      .sort({ createdAt: 1 }).toArray();
    const sampleRuns = await db.collection('forecast_runs')
      .find({ userEmail: SAMPLE }, { projection: { _id: 0, label: 1, userEmail: 1, dataset: 1, bestModel: 1, 'plan.cost.total': 1 } })
      .sort({ createdAt: 1 }).toArray();
    return send(res, 200, { connected: true, database: DB_NAME, collections, users, sampleRuns });
  } catch (error) {
    return fail(res, error);
  }
}
