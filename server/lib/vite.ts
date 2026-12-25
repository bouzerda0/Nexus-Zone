import type { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import fs from "fs/promises";
import path from "path";

type App = Hono<{ Bindings: HttpBindings }>;

export function serveStaticFiles(app: App) {
  const distPath = path.resolve(process.cwd(), "dist/public");
  const indexPath = path.resolve(distPath, "index.html");
  let cachedIndexHtml: string | null = null;

  app.use("*", serveStatic({ root: "./dist/public" }));

  app.notFound(async (c) => {
    const accept = c.req.header("accept") ?? "";
    if (!accept.includes("text/html")) {
      return c.json({ error: "Not Found" }, 404);
    }
    c.header("Cache-Control", "no-store, no-cache, must-revalidate");
    if (cachedIndexHtml !== null) {
      return c.html(cachedIndexHtml);
    }
    try {
      const content = await fs.readFile(indexPath, "utf-8");
      cachedIndexHtml = content;
      return c.html(content);
    } catch {
      return c.json({ error: "Not Found" }, 404);
    }
  });
}

