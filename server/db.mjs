// MongoDB connection helper for GridLens (server-side only; never imported by the browser code).
// The connection string is read from the MONGODB_URI environment variable (see .env.example).
import { MongoClient } from 'mongodb';

const DB_NAME = process.env.MONGODB_DB || 'gridlens';

// Reuse one client per process (important for serverless functions that are re-invoked often).
let clientPromise = globalThis.__gridlensMongo;

export function getClient() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is not set. Copy .env.example to .env and paste your MongoDB connection string.');
  }
  if (!clientPromise) {
    const attempt = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 }).connect();
    clientPromise = globalThis.__gridlensMongo = attempt;
    // Forget a failed attempt, so the next request tries again.
    attempt.catch(() => { if (clientPromise === attempt) clientPromise = globalThis.__gridlensMongo = undefined; });
  }
  return clientPromise;
}

export async function getDb() {
  return (await getClient()).db(DB_NAME);
}

export async function closeClient() {
  if (clientPromise) {
    const client = await clientPromise;
    await client.close();
    clientPromise = undefined;
    globalThis.__gridlensMongo = undefined;
  }
}

export { DB_NAME };
