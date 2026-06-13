import "dotenv/config";
import mysql from "mysql2/promise";

async function main() {
  const connection = await mysql.createConnection(process.env.DATABASE_URL!);
  await connection.query(`
    CREATE TABLE IF NOT EXISTS \`notifications\` (
      \`id\` bigint unsigned AUTO_INCREMENT NOT NULL,
      \`userId\` bigint unsigned NOT NULL,
      \`title\` varchar(255) NOT NULL,
      \`message\` text NOT NULL,
      \`type\` enum('POLL','EVENT','TRANSIT','EAT','MATCH') NOT NULL,
      \`read\` boolean NOT NULL DEFAULT false,
      \`link\` varchar(512),
      \`createdAt\` timestamp NOT NULL DEFAULT (now()),
      CONSTRAINT \`notifications_id\` PRIMARY KEY(\`id\`)
    );
  `);
  console.log("Created notifications table");
  await connection.end();
}

main().catch(console.error);


