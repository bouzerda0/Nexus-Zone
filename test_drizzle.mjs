import { getDb } from './api/queries/connection.js';
import { users } from './db/schema.js';
import { eq } from 'drizzle-orm';

async function run() {
  try {
    const db = getDb();
    const res = await db.insert(users).values({
      intraId: 888888,
      login: "test_insert",
      email: "test@test.com",
    });
    console.log("Insert result:", res);
    
    // Cleanup
    await db.delete(users).where(eq(users.intraId, 888888));
    process.exit(0);
  } catch (err) {
    console.error("Error:", err);
    process.exit(1);
  }
}
run();
