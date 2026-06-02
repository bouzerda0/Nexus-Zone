import mysql from "mysql2/promise";

const connectionUri = process.env.DATABASE_URL || "mysql://root:2003@localhost:3306/nexos_zone";

async function main() {
  const connection = await mysql.createConnection(connectionUri);
  try {
    await connection.execute("ALTER TABLE forum_posts MODIFY imageUrl LONGTEXT;");
    console.log("Successfully altered forum_posts imageUrl to LONGTEXT.");
  } catch (error) {
    console.error("Error altering table:", error);
  } finally {
    await connection.end();
  }
}

main();
