import postgres from "postgres";

async function run() {
  try {
    const sql = postgres("postgresql://fake:fake@fake.com/fake");
    await sql`select * from "users" where "intraId" = ${5615}`;
  } catch (e) {
    console.error("ERROR:");
    console.dir(e, { depth: null });
    process.exit(1);
  }
}
run();
