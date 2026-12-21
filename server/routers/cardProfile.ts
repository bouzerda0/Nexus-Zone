import { Hono, type Context } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { eq } from "drizzle-orm";
import { userCardProfiles } from "../../db/schema.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { env } from "../lib/env.js";
import { verifyNexusBearerAuth } from "../lib/auth-helpers.js";
import {
  createEmptyCardProfile,
  normalizeCardUserLogin,
  sanitizeStoredCardProfile,
  validateCardProfileInput,
  type CardProfileData,
  type CardProfileFormInput,
} from "../../src/lib/card-profile.js";

const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate, max-age=0";
const LOGIN_PARAM_RE = /^[a-zA-Z0-9._-]{1,64}$/;

const memoryCardProfiles = new Map<string, CardProfileData>();

function hasRealDatabase(): boolean {
  const url = (process.env.DATABASE_URL ?? env.databaseUrl ?? "").trim();
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

function applyNoStoreHeaders(c: Context): void {
  c.header("Cache-Control", NO_STORE_CACHE_CONTROL);
  c.header("Pragma", "no-cache");
}

export interface CardProfileRouteDeps {
  verifyAuth?: (authHeader: string | undefined) => Promise<{ login: string } | null>;
  getProfile?: (login: string) => Promise<CardProfileData>;
  saveProfile?: (
    login: string,
    payload: NonNullable<ReturnType<typeof validateCardProfileInput>["data"]>
  ) => Promise<CardProfileData>;
}

export async function readCardProfileByLogin(login: string): Promise<CardProfileData> {
  const normalized = normalizeCardUserLogin(login);
  if (!hasRealDatabase()) {
    return sanitizeStoredCardProfile(
      normalized,
      memoryCardProfiles.get(normalized) ?? createEmptyCardProfile(normalized)
    );
  }

  await ensureStartupSchema();
  const db = getDb();
  const [row] = await db
    .select()
    .from(userCardProfiles)
    .where(eq(userCardProfiles.userLogin, normalized))
    .limit(1);

  if (!row) return createEmptyCardProfile(normalized);

  return sanitizeStoredCardProfile(normalized, {
    userLogin: row.userLogin,
    headline: row.headline,
    bio: row.bio,
    githubUrl: row.githubUrl,
    linkedinUrl: row.linkedinUrl,
    portfolioUrl: row.portfolioUrl,
    customLinks: row.customLinks,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  });
}

export async function upsertCardProfileByLogin(
  login: string,
  payload: NonNullable<ReturnType<typeof validateCardProfileInput>["data"]>
): Promise<CardProfileData> {
  const normalized = normalizeCardUserLogin(login);
  const now = new Date();

  if (!hasRealDatabase()) {
    const next = sanitizeStoredCardProfile(normalized, {
      userLogin: normalized,
      ...payload,
      updatedAt: now.toISOString(),
    });
    memoryCardProfiles.set(normalized, next);
    return next;
  }

  await ensureStartupSchema();
  const db = getDb();
  const [saved] = await db
    .insert(userCardProfiles)
    .values({
      userLogin: normalized,
      headline: payload.headline,
      bio: payload.bio,
      githubUrl: payload.githubUrl,
      linkedinUrl: payload.linkedinUrl,
      portfolioUrl: payload.portfolioUrl,
      customLinks: payload.customLinks,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: userCardProfiles.userLogin,
      set: {
        headline: payload.headline,
        bio: payload.bio,
        githubUrl: payload.githubUrl,
        linkedinUrl: payload.linkedinUrl,
        portfolioUrl: payload.portfolioUrl,
        customLinks: payload.customLinks,
        updatedAt: now,
      },
    })
    .returning();

  return sanitizeStoredCardProfile(normalized, {
    userLogin: saved?.userLogin ?? normalized,
    headline: saved?.headline ?? payload.headline,
    bio: saved?.bio ?? payload.bio,
    githubUrl: saved?.githubUrl ?? payload.githubUrl,
    linkedinUrl: saved?.linkedinUrl ?? payload.linkedinUrl,
    portfolioUrl: saved?.portfolioUrl ?? payload.portfolioUrl,
    customLinks: saved?.customLinks ?? payload.customLinks,
    updatedAt: (saved?.updatedAt ?? now).toISOString(),
  });
}

export async function handleGetCardProfile(
  c: Context,
  deps?: CardProfileRouteDeps
) {
  applyNoStoreHeaders(c);
  const rawLogin = c.req.param("login")?.trim() ?? "";
  if (!LOGIN_PARAM_RE.test(rawLogin)) {
    return c.json({ ok: false, error: "Invalid student login." }, 400);
  }

  try {
    const profile = await (deps?.getProfile ?? readCardProfileByLogin)(rawLogin);
    return c.json({ ok: true, profile }, 200);
  } catch (err) {
    console.error("[card-profile] GET failed:", err);
    return c.json({ ok: false, error: "Failed to load card profile." }, 500);
  }
}

export async function handleUpsertCardProfile(
  c: Context,
  deps?: CardProfileRouteDeps
) {
  applyNoStoreHeaders(c);

  const verifyAuth = deps?.verifyAuth ?? verifyNexusBearerAuth;
  const auth = await verifyAuth(c.req.header("authorization"));
  if (!auth?.login) {
    return c.json({ ok: false, error: "Authentication required." }, 401);
  }

  const ownerLogin = normalizeCardUserLogin(auth.login);
  if (!LOGIN_PARAM_RE.test(ownerLogin)) {
    return c.json({ ok: false, error: "Invalid authenticated user login." }, 401);
  }

  let body: (CardProfileFormInput & { userLogin?: string }) | null = null;
  try {
    body = (await c.req.json()) as CardProfileFormInput & { userLogin?: string };
  } catch {
    return c.json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ ok: false, error: "Invalid request body." }, 400);
  }

  if (
    typeof body.userLogin === "string" &&
    body.userLogin.trim() !== "" &&
    normalizeCardUserLogin(body.userLogin) !== ownerLogin
  ) {
    return c.json({ ok: false, error: "You can only modify your own card." }, 403);
  }

  const validation = validateCardProfileInput(body, { allowAutoHttps: false });
  if (!validation.ok || !validation.data) {
    const firstError =
      Object.values(validation.fieldErrors)[0] || "Invalid card profile fields.";
    return c.json(
      { ok: false, error: firstError, fieldErrors: validation.fieldErrors },
      400
    );
  }

  try {
    const profile = await (deps?.saveProfile ?? upsertCardProfileByLogin)(
      ownerLogin,
      validation.data
    );
    return c.json({ ok: true, profile }, 200);
  } catch (err) {
    console.error("[card-profile] SAVE failed:", err);
    return c.json({ ok: false, error: "Failed to save card profile." }, 500);
  }
}

export function registerCardProfileHttpRoutes(
  app: Hono<{ Bindings: HttpBindings }>,
  deps?: CardProfileRouteDeps
): void {
  app.get("/api/card-profile/:login", (c) => handleGetCardProfile(c, deps));
  app.put("/api/card-profile", (c) => handleUpsertCardProfile(c, deps));
  app.patch("/api/card-profile", (c) => handleUpsertCardProfile(c, deps));
}
