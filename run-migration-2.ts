import "dotenv/config";
import mysql from "mysql2/promise";

async function main() {
  const connection = await mysql.createConnection(process.env.DATABASE_URL!);
  await connection.query(`
    CREATE TABLE IF NOT EXISTS \`push_subscriptions\` (
      \`id\` bigint unsigned AUTO_INCREMENT NOT NULL,
      \`userId\` bigint unsigned NOT NULL,
      \`endpoint\` varchar(512) NOT NULL,
      \`p256dh\` varchar(255) NOT NULL,
      \`auth\` varchar(255) NOT NULL,
      \`createdAt\` timestamp NOT NULL DEFAULT (now()),
      CONSTRAINT \`push_subscriptions_id\` PRIMARY KEY(\`id\`),
      CONSTRAINT \`push_subscriptions_endpoint_unique\` UNIQUE(\`endpoint\`)
    );
  `);
  console.log("Created push_subscriptions table");
  await connection.end();
}

main().catch(console.error);
