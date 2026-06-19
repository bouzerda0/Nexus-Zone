const postgres = require('postgres');
const sql = postgres('postgres://avnadmin:AVNS_ghH6ebXRPNlB7Q5J43C@mysql-2abddc3-abouzerd.i.aivencloud.com:16374/defaultdb?sslmode=require', { max: 1 });
sql`SELECT 1`.then(console.log).catch(console.error).finally(() => process.exit(0));
