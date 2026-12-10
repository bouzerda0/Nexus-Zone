import dotenv from "dotenv";
dotenv.config({ override: true });

export const env = {
  isProduction: process.env.NODE_ENV === "production",
  databaseUrl: process.env.DATABASE_URL ?? "",
  intraDomain: process.env.INTRA_DOMAIN ?? process.env.VITE_INTRA_DOMAIN ?? "https://learn.zone01oujda.ma",
  jwtSecret: process.env.JWT_SECRET ?? "super-secret-default-key-for-dev",
  appId: process.env.APP_ID ?? "",
  appSecret: process.env.APP_SECRET ?? "",
  domain: process.env.DOMAIN ?? process.env.VITE_DOMAIN ?? "http://localhost:3000",
  mapSyncSecret: process.env.MAP_SYNC_SECRET ?? "",
  zone01ProxyUrl: process.env.ZONE01_PROXY_URL ?? "",
  enableMapMock: process.env.ENABLE_MAP_MOCK === "true" ? "true" : "false",
  adminEmails: (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
};
