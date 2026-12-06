// Saves finished forecasts and monthly checks in this browser (IndexedDB), so the
// same data with the same settings is not trained again on the next visit. Nothing
// leaves the device. Training is deterministic, so a saved result is identical to
// the one a new run would give.

// Change this whenever the engine's output changes, so older saved results are ignored.
export const CACHE_VERSION = 'gridlens-engine-2';
const DATABASE = 'gridlens';
const STORE = 'results';
const KEEP = 6;

// Two independent 32-bit FNV-1a hashes of the same text, joined into one 64-bit key.
function fingerprint(text) {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

// The key covers the job, the context switch, the engine version and every reading.
export function cacheKey(kind, rows, includeContext) {
  const first = rows[0]?.timestamp ?? '';
  const last = rows[rows.length - 1]?.timestamp ?? '';
  return [CACHE_VERSION, kind, includeContext ? 'context' : 'load-only', rows.length, first, last, fingerprint(JSON.stringify(rows))].join('|');
}

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Returns the saved result, or null when there is none or IndexedDB is unavailable.
export async function readSaved(key) {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await open();
    const entry = await done(db.transaction(STORE).objectStore(STORE).get(key));
    db.close();
    return entry?.result ?? null;
  } catch {
    return null;
  }
}

// Stores a result and keeps only the most recent few. Failures (for example a full
// disk or private browsing) are ignored: the app then simply trains next time.
export async function save(key, result) {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await open();
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    await done(store.put({ key, savedAt: Date.now(), result }));
    const entries = await done(store.getAll());
    for (const old of entries.sort((x, y) => y.savedAt - x.savedAt).slice(KEEP)) await done(store.delete(old.key));
    db.close();
  } catch {
    // Saving is only a shortcut for the next visit.
  }
}
