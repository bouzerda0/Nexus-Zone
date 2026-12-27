import { decodeJwtExpSeconds } from "./session.js";

type EnvStatus = "configured" | "missing" | "expired";

export interface EnvCheck {
  name: string;
  purpose: string;
  required: boolean;
  status: EnvStatus;
  expiresAt: string | null;
}

const CHECKS: ReadonlyArray<[name: string, purpose: string, required: boolean]> = [
  ["DATABASE_URL", "Neon Postgres connection", true],
  ["JWT_SECRET", "Signs session cookies", true],
  ["ADMIN_EMAILS", "Who can open this dashboard", true],
  ["DOMAIN", "Public app origin", true],
  ["DISCORD_BOT_TOKEN", "Announcement sync, unless set in system_config", false],
  ["DISCORD_CHANNEL_ID", "Announcement sync, unless set in system_config", false],
  ["INTRA_TOKEN_ENCRYPTION_KEY", "Encrypts stored Zone01 tokens", false],
  ["CRON_SECRET", "Scheduled announcement sync", false],
  ["JAVA_RUNNER_URL", "Remote Piscine runner", false],
  ["JAVA_RUNNER_SECRET", "Remote Piscine runner", false],
  ["APP_ID", "Zone01 OAuth login", false],
  ["APP_SECRET", "Zone01 OAuth login", false],
  ["ZONE01_COOKIE", "External map sync only", false],
];

function cookieExpiry(raw: string): number | null {
  let text = raw;
  try {
    text = decodeURIComponent(raw);
  } catch {
    // Use the value as stored.
  }
  const token = /eyJ[\w-]+\.[\w-]+\.[\w-]+/.exec(text)?.[0];
  return token ? decodeJwtExpSeconds(token) : null;
}

/** Presence and expiry only: a value never leaves this function. */
export function getEnvChecklist(nowMs = Date.now()): EnvCheck[] {
  return CHECKS.map(([name, purpose, required]) => {
    const value = process.env[name]?.trim();
    const exp = name === "ZONE01_COOKIE" && value ? cookieExpiry(value) : null;
    const expired = exp !== null && exp * 1000 <= nowMs;
    return {
      name,
      purpose,
      required,
      status: !value ? "missing" : expired ? "expired" : "configured",
      expiresAt: exp !== null ? new Date(exp * 1000).toISOString() : null,
    };
  });
}
