// Prints what is stored in the database (handy for showing the teacher).
// Run:  npm run db:show
import { getDb, closeClient, DB_NAME } from '../server/db.mjs';

const db = await getDb();
console.log(`Database: ${DB_NAME}`);
const collections = await db.listCollections().toArray();
for (const { name } of collections) {
  const col = db.collection(name);
  console.log(`\n== ${name} (${await col.countDocuments()} documents) ==`);
  const sample = await col
    .find({}, { projection: { passwordHash: 0, plan: 0, metrics: 0, settings: 0 } })
    .limit(5)
    .toArray();
  console.table(sample.map((d) => ({ ...d, _id: String(d._id) })));
}
await closeClient();
