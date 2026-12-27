import dotenv from "dotenv";
dotenv.config({ override: true });

export function parseAdminEmails(raw: string | undefined): string[] {
  return (raw ?? "")
    .replace(/^['"]|['"]$/g, "")
    .split(",")
    .map((email) => email.trim().replace(/^['"]|['"]$/g, "").toLowerCase())
    .filter(Boolean);
}

export function getAdminEmails(): string[] {
  return parseAdminEmails(process.env.ADMIN_EMAILS);
}

export const env = {
  isProduction: process.env.NODE_ENV === "production",
  databaseUrl: process.env.DATABASE_URL ?? "",
  intraDomain: (
    process.env.INTRA_DOMAIN ||
    process.env.VITE_INTRA_DOMAIN ||
    "https://learn.zone01oujda.ma"
  )
    .trim()
    .replace(/\/$/, ""),
  jwtSecret: process.env.JWT_SECRET ?? "super-secret-default-key-for-dev",
  appId: process.env.APP_ID ?? "",
  appSecret: process.env.APP_SECRET ?? "",
  domain: (
    process.env.DOMAIN ||
    process.env.VITE_DOMAIN ||
    "http://localhost:3000"
  )
    .trim()
    .replace(/\/$/, ""),
  adminEmails: parseAdminEmails(process.env.ADMIN_EMAILS),
};
