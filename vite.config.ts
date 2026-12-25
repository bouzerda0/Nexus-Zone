import devServer from "@hono/vite-dev-server"
import path from "path"
const __dirname = import.meta.dirname
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'
import tsconfigPaths from "vite-tsconfig-paths"
import type { Plugin } from "vite"
import {
  isProtectedPagePath,
  isValidSessionCookieToken,
  readSessionTokenFromCookieHeader,
  serializeClearSessionCookie,
  validateSafeNextPath,
} from "./server/lib/session"

function nexusDevAuthGuard(): Plugin {
  return {
    name: "nexus-dev-auth-guard",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next()
        const rawUrl = req.url ?? "/"
        const accept = req.headers.accept ?? ""
        if (!accept.includes("text/html") && rawUrl !== "/") return next()

        const parsed = new URL(rawUrl, "http://localhost:3000")
        const pathname = parsed.pathname
        const cookieToken = readSessionTokenFromCookieHeader(req.headers.cookie)
        const hasValidSession = Boolean(cookieToken && isValidSessionCookieToken(cookieToken))

        if (pathname === "/login") {
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate")
          if (hasValidSession) {
            const safeNext = validateSafeNextPath(parsed.searchParams.get("next"), "/hub")
            res.statusCode = 307
            res.setHeader("Location", safeNext)
            res.end()
            return
          }
          return next()
        }

        if (isProtectedPagePath(pathname)) {
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate")
          if (!hasValidSession) {
            if (cookieToken) {
              res.setHeader(
                "Set-Cookie",
                serializeClearSessionCookie(req.headers as Record<string, string | string[] | undefined>)
              )
            }
            const nextTarget = validateSafeNextPath(`${pathname}${parsed.search}`, "/hub")
            const location =
              nextTarget === "/hub" && pathname === "/"
                ? "/login"
                : `/login?next=${encodeURIComponent(nextTarget)}`
            res.statusCode = 307
            res.setHeader("Location", location)
            res.end()
            return
          }
        }
        return next()
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  base: "/",
  esbuild: {
    drop: command === "build" ? ["console", "debugger"] : [],
  },
  plugins: [
    nexusDevAuthGuard(),
    devServer({ entry: "server/boot.ts", exclude: [/^\/(?!api\/).*/] }),
    inspectAttr(), react(), tsconfigPaths()],
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
    hmr: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@contracts": path.resolve(__dirname, "./contracts"),
      "@db": path.resolve(__dirname, "./db"),
      "db": path.resolve(__dirname, "./db"),
    },
  },
  envDir: path.resolve(__dirname),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router'],
          'vendor-motion': ['framer-motion'],
          'vendor-recharts': ['recharts'],
          'vendor-dates': ['date-fns'],
          'vendor-trpc': ['@trpc/client', '@trpc/react-query', '@tanstack/react-query', 'superjson'],
        },
      },
    },
  },
}));
