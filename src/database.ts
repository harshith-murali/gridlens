// Talks to /api/forecasts, which stores saved forecasts in MongoDB. The browser never sees the
// database's own address or password.
const KEY = 'gridlens-key';

// A random 256-bit key made on first use. Whoever holds it can see and delete this browser's saved forecasts.
function browserKey() {
  let key = localStorage.getItem(KEY);
  if (!key) {
    key = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(KEY, key);
  }
  return key;
}

async function call(method: string, query = '', body?: unknown) {
  const unavailable = 'The database is not available right now. Everything else still works.';
  let response: Response;
  try {
    response = await fetch(`/api/forecasts${query}`, {
      method,
      headers: { 'x-gridlens-key': browserKey(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(unavailable);
  }
  // A host without the API answers with a web page instead of JSON.
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? unavailable);
  return data;
}

export const listForecasts = async (): Promise<any[]> => (await call('GET')).runs;
export const saveForecast = (run: unknown): Promise<{ id: string; label: string }> => call('POST', '', run);
export const deleteForecast = (id: string) => call('DELETE', `?id=${encodeURIComponent(id)}`);
