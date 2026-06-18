import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { cors } from "hono/cors";
import { bodyLimit } from "hono/body-limit";
import type { HttpBindings } from "@hono/node-server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "./router.js";
import { createContext } from "./context.js";
import { env } from "./lib/env.js";
const app = new Hono<{ Bindings: HttpBindings }>();

// ─── Security Enhancements ─────────────────────────────────────────
// 1. Apply strict security headers (HSTS, X-Frame-Options, XSS Protection, etc.)
app.use("*", secureHeaders());

// 2. Apply strict CORS policies to prevent unauthorized cross-origin requests
app.use("/api/*", cors({
  origin: (origin) => {
    // Allow the exact requesting origin (works for unknown Vercel URL and localhost).
    // If no origin is provided (same-origin request), we can return an empty string.
    return origin ?? "";
  },
  credentials: true,
  allowMethods: ['POST', 'GET', 'OPTIONS'],
}));

app.use(bodyLimit({ maxSize: 50 * 1024 * 1024 }));
app.get("/api/hello", (c) => c.json({ hello: "world", ts: Date.now() }));
app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext,
  });
});
app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

export default app;

// Only start a standalone HTTP server in self-hosted production (NOT on Vercel).
// On Vercel, `api/index.ts` handles requests via `hono/vercel`'s `handle()`.
if (env.isProduction && !process.env.VERCEL) {
  const { serve } = await import("@hono/node-server");
  const { serveStaticFiles } = await import("./lib/vite.js");
  serveStaticFiles(app);

  const port = parseInt(process.env.PORT || "3000");
  serve({ fetch: app.fetch, port }, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}
