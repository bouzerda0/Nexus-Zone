import { Hono } from "hono";
import { handle } from "hono/vercel";

const app = new Hono();
app.get("/api/hello", (c) => c.json({ hello: "isolated-world", ts: Date.now() }));
app.all("/api/*", (c) => c.json({ error: "Not Found", note: "isolated test" }, 404));

// Force Vercel to use Node.js runtime
export const config = {
  runtime: 'nodejs',
};

export default handle(app);
