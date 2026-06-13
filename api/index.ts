import { handle } from "hono/vercel";
import app from "../server/boot.js";

// Force Vercel to use Node.js runtime
export const config = {
  runtime: 'nodejs',
  // Increase memory/time if needed (Hobby plan max: 1024MB, 10s)
  maxDuration: 10,
};

// Single catch-all handler — ALL /api/* traffic routes here via vercel.json rewrites
export default handle(app);
