import mysql from "mysql2/promise";

const connectionUri = process.env.DATABASE_URL || "mysql://root:2003@localhost:3306/Nexus_zone";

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

    try {
      await connection.execute("ALTER TABLE users ADD COLUMN bio TEXT NULL;");
      console.log("Added bio column.");
    } catch (e) {
      console.log("bio column: ", e.message);
    }

    try {
      await connection.execute("ALTER TABLE users ADD COLUMN githubUrl VARCHAR(255) NULL;");
      console.log("Added githubUrl column.");
    } catch (e) {
      console.log("githubUrl column: ", e.message);
    }

    try {
      await connection.execute("ALTER TABLE users ADD COLUMN linkedinUrl VARCHAR(255) NULL;");
      console.log("Added linkedinUrl column.");
    } catch (e) {
      console.log("linkedinUrl column: ", e.message);
    }

    try {
      await connection.execute("ALTER TABLE users ADD COLUMN discordUsername VARCHAR(255) NULL;");
      console.log("Added discordUsername column.");
    } catch (e) {
      console.log("discordUsername column: ", e.message);
    }

    try {
      await connection.execute("ALTER TABLE users ADD COLUMN portfolioUrl VARCHAR(255) NULL;");
      console.log("Added portfolioUrl column.");
    } catch (e) {
      console.log("portfolioUrl column: ", e.message);
    }

    try {
      await connection.execute("ALTER TABLE users ADD COLUMN skills TEXT NULL;");
      console.log("Added skills column.");
    } catch (e) {
      console.log("skills column: ", e.message);
    }
  } catch (error) {
    console.error("Error altering table:", error);
  } finally {
    await connection.end();
  }
}

main();
