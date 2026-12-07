// Small helpers shared by the API routes. They work in Vercel functions and in Vite's own server.
import { MAX_BODY, RequestError } from './forecasts.mjs';

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readJson(req) {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new RequestError(415, 'Please send JSON.');
  let raw = req.body;                      // Vercel has already read and parsed the body
  if (raw === undefined) {
    raw = '';
    for await (const part of req) {
      raw += part;
      if (raw.length > MAX_BODY) throw new RequestError(413, 'That forecast is too large to save.');
    }
  }
  if (typeof raw !== 'string') {
    if (JSON.stringify(raw ?? null).length > MAX_BODY) throw new RequestError(413, 'That forecast is too large to save.');
    return raw;
  }
  try { return JSON.parse(raw); } catch { throw new RequestError(400, 'That is not valid JSON.'); }
}

// Expected problems keep their message. Anything else (such as a lost connection) is logged on the
// server and described to the browser in general terms, so no connection details can leak.
export function fail(res, error) {
  if (error instanceof RequestError) return send(res, error.status, { error: error.message });
  console.error('GridLens API:', String(error?.message ?? error).replace(/mongodb(\+srv)?:\/\/\S+/g, '[hidden]'));
  return send(res, 503, { error: 'The database cannot be reached right now.' });
}
