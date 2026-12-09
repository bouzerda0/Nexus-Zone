import devServer from "@hono/vite-dev-server"
import path from "path"
const __dirname = import.meta.dirname
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'
import tsconfigPaths from "vite-tsconfig-paths"

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  base: "/",
  esbuild: {
    drop: command === "build" ? ["console", "debugger"] : [],
  },
  plugins: [
    {
      name: "nexus-graphql-ws-dev",
      configureServer(server) {
        if (!server.httpServer) return;
        void import("./server/graphql-ws.js")
          .then(({ attachGraphqlWs }) => {
            if (server.httpServer) {
              attachGraphqlWs(
                server.httpServer as unknown as import("node:http").Server,
                "/graphql"
              );
            }
          })
          .catch((err) => {
            console.warn("[vite] GraphQL WS dev attachment skipped:", err);
          });
      },
    },
    devServer({ entry: "server/boot.ts", exclude: [/^\/(?!api\/|graphql$).*/] }),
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
