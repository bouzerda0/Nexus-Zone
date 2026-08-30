import { getDb } from "./server/queries/connection.js";
import { users } from "./db/schema.js";
import { eq } from "drizzle-orm";
async function run() {
  try {
    const db = getDb();
    const res = await db.select().from(users).where(eq(users.login, "abouzerd"));
    console.log("Success:", res);
  } catch (e) {
    console.error("DB Error:", e);
  }
  process.exit(0);
}
run();
