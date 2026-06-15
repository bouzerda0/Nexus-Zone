import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

async function run() {
  try {
    const client = postgres("mysql://avnadmin:AVNS_ghH6ebXRPNlB7Q5J43C@mysql-2abddc3-abouzerd.i.aivencloud.com:16374/defaultdb?ssl-mode=REQUIRED");
    const db = drizzle(client);
    await db.execute('select * from "users" where "intraId" = 5615');
  } catch (e) {
    console.error("ERROR MESSAGE:", e.message);
    process.exit(1);
  }
}
run();
