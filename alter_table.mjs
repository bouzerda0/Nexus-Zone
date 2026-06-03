import mysql from "mysql2/promise";

const connectionUri = process.env.DATABASE_URL || "mysql://root:2003@localhost:3306/nexos_zone";

async function main() {
  const connection = await mysql.createConnection(connectionUri);
  try {
    try {
      await connection.execute("ALTER TABLE forum_posts ADD COLUMN postType ENUM('DEFAULT', 'EVENT') NOT NULL DEFAULT 'DEFAULT';");
      console.log("Added postType column.");
    } catch (e) {
      console.log("postType column: ", e.message);
    }

    try {
      await connection.execute("ALTER TABLE forum_posts ADD COLUMN eventDate TIMESTAMP NULL;");
      console.log("Added eventDate column.");
    } catch (e) {
      console.log("eventDate column: ", e.message);
    }

    try {
      await connection.execute("ALTER TABLE forum_posts ADD COLUMN eventLocation VARCHAR(255) NULL;");
      console.log("Added eventLocation column.");
    } catch (e) {
      console.log("eventLocation column: ", e.message);
    }

    try {
      await connection.execute("ALTER TABLE forum_posts ADD COLUMN originalLink VARCHAR(512) NULL;");
      console.log("Added originalLink column.");
    } catch (e) {
      console.log("originalLink column: ", e.message);
    }
  } catch (error) {
    console.error("Error altering table:", error);
  } finally {
    await connection.end();
  }
}

main();
