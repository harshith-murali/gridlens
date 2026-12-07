// /api/forecasts: the forecasts this browser has saved in MongoDB.
//   GET     list them          POST    save one          DELETE ?id=...   delete one
// The browser's key travels in the x-gridlens-key header.
import { getDb } from '../server/db.mjs';
import { deleteRun, listRuns, ownerOf, saveRun } from '../server/forecasts.mjs';
import { fail, readJson, send } from '../server/http.mjs';

// The database is a parameter so the tests can run without a MongoDB server.
export async function handle(req, res, connect) {
  try {
    if (!['GET', 'POST', 'DELETE'].includes(req.method)) return send(res, 405, { error: 'Method not allowed' });
    const owner = ownerOf(req.headers['x-gridlens-key']);
    if (req.method === 'POST') {
      const body = await readJson(req);
      return send(res, 201, await saveRun(await connect(), owner, body));
    }
    if (req.method === 'DELETE') {
      await deleteRun(await connect(), owner, new URL(req.url, 'http://localhost').searchParams.get('id'));
      return send(res, 200, { deleted: true });
    }
    return send(res, 200, { runs: await listRuns(await connect(), owner) });
  } catch (error) {
    return fail(res, error);
  }
}

export default (req, res) => handle(req, res, getDb);
