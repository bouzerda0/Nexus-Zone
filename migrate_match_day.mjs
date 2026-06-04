import mysql from "mysql2/promise";

const conn = await mysql.createConnection("mysql://root:2003@localhost:3306/Nexus_zone");

// Check if matchDay column already exists
const [columns] = await conn.execute("SHOW COLUMNS FROM `arena_Matches` LIKE 'matchDay'");
if (columns.length === 0) {
  await conn.execute("ALTER TABLE `arena_Matches` ADD COLUMN `matchDay` ENUM('FRIDAY', 'SATURDAY') NOT NULL AFTER `location`");
  console.log("✅ Added matchDay column to arena_Matches");
} else {
  console.log("ℹ️  matchDay column already exists");
}

// Drop the old MatchDate column
const [dateCol] = await conn.execute("SHOW COLUMNS FROM `arena_Matches` LIKE 'MatchDate'");
if (dateCol.length > 0) {
  await conn.execute("ALTER TABLE `arena_Matches` DROP COLUMN `MatchDate`");
  console.log("✅ Dropped old MatchDate column from arena_Matches");
} else {
  console.log("ℹ️  MatchDate column already removed");
}

await conn.end();
console.log("🎉 Migration complete");
