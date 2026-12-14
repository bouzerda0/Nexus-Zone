import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import type { HttpBindings } from "@hono/node-server";
import { z } from "zod";
import { createRouter, authedQuery } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { notifications, users, squadPosts, pushSubscriptions } from "../../db/schema.js";
import { eq, and, desc } from "drizzle-orm";
import { env } from "../lib/env.js";
import {
  MAP_SESSION_COOKIE_NAME,
  verifyMapSessionCookie,
  verifyNexusBearerAuth,
  verifyZone01IntraJwt,
} from "../lib/nexus-map.js";
import { looksLikeZone01IntraJwt } from "../lib/intra-token.js";
import {
  getAuditDetailsForUser,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  shouldAutoBackfillAuditMetadata,
  syncPendingAuditsForUser,
} from "../lib/audit-notifications.js";

const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate, max-age=0";

function applyNoStoreHeaders(c: Context): void {
  c.header("Cache-Control", NO_STORE_CACHE_CONTROL);
  c.header("Pragma", "no-cache");
}

function isTrustedNotificationOrigin(c: Context): boolean {
  const origin = c.req.header("origin");
  if (!origin) return true;
  if (c.req.header("sec-fetch-site") === "same-origin") return true;
  try {
    const parsedOrigin = new URL(origin);
    const requestHost =
      c.req.header("x-forwarded-host") || c.req.header("host") || "";
    if (requestHost && parsedOrigin.host === requestHost) return true;
    const hostname = parsedOrigin.hostname;
    if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "0.0.0.0") {
      return true;
    }
    const domainEnv = (process.env.DOMAIN ?? env.domain).replace(/\/$/, "");
    if (domainEnv && parsedOrigin.origin === domainEnv) return true;
    const appUrlEnv = (process.env.APP_URL ?? "").replace(/\/$/, "");
    if (appUrlEnv) {
      if (parsedOrigin.origin === appUrlEnv) return true;
      const sharedSibling = appUrlEnv.replace("://ais-dev-", "://ais-pre-");
      if (parsedOrigin.origin === sharedSibling) return true;
    }
    const sharedAppUrlEnv = (process.env.SHARED_APP_URL ?? "").replace(/\/$/, "");
    if (sharedAppUrlEnv && parsedOrigin.origin === sharedAppUrlEnv) return true;
    if (
      parsedOrigin.origin === "https://www.nexus-01.xyz" ||
      parsedOrigin.origin === "https://nexus-01.xyz"
    ) {
      return true;
    }
    const extraOrigins = (process.env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    return extraOrigins.includes(parsedOrigin.origin);
  } catch {
    return false;
  }
}

interface ResolvedNotificationAuth {
  login: string;
  viaCookie: boolean;
  bearerToken?: string;
}

async function resolveNotificationUser(
  c: Context
): Promise<ResolvedNotificationAuth | null> {
  const authHeader = c.req.header("authorization");
  if (authHeader) {
    const bearerUser = await verifyNexusBearerAuth(authHeader);
    if (!bearerUser) return null;
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return {
      login: bearerUser.login,
      viaCookie: false,
      bearerToken: match?.[1]?.trim(),
    };
  }

  const headerSessionToken = c.req.header("x-map-session")?.trim();
  const headerUser = await verifyMapSessionCookie(headerSessionToken);
  if (headerUser) {
    return { login: headerUser.login, viaCookie: false };
  }

  const rawSessionCookie = getCookie(c, MAP_SESSION_COOKIE_NAME);
  const cookieUser = await verifyMapSessionCookie(rawSessionCookie);
  if (cookieUser) {
    return { login: cookieUser.login, viaCookie: true };
  }

  return null;
}

export async function handleGetNotifications(c: Context) {
  applyNoStoreHeaders(c);
  const authUser = await resolveNotificationUser(c);
  if (!authUser) {
    return c.json({ ok: false, error: "Unauthorized" }, 401);
  }

  const intraJwtOverride =
    authUser.bearerToken && looksLikeZone01IntraJwt(authUser.bearerToken)
      ? authUser.bearerToken
      : undefined;

  let syncRes = await syncPendingAuditsForUser({
    login: authUser.login,
    intraJwtOverride,
    force: false,
  });

  let listRes = await listUserNotifications({
    login: authUser.login,
  });

  if (
    syncRes.throttled &&
    syncRes.hasIntraToken &&
    !syncRes.tokenStale &&
    shouldAutoBackfillAuditMetadata(authUser.login, listRes.notifications)
  ) {
    syncRes = await syncPendingAuditsForUser({
      login: authUser.login,
      intraJwtOverride,
      force: true,
    });
    listRes = await listUserNotifications({
      login: authUser.login,
    });
  }

  return c.json(
    {
      ok: true,
      notifications: listRes.notifications,
      unreadCount: listRes.unreadCount,
      tokenStale: syncRes.tokenStale || listRes.tokenStale,
      hasIntraToken: syncRes.hasIntraToken,
    },
    200
  );
}

export async function handlePostSyncAudits(c: Context) {
  applyNoStoreHeaders(c);
  const authUser = await resolveNotificationUser(c);
  if (!authUser) {
    return c.json({ ok: false, error: "Unauthorized" }, 401);
  }
  if (authUser.viaCookie && !isTrustedNotificationOrigin(c)) {
    return c.json({ ok: false, error: "Untrusted request origin." }, 403);
  }

  let intraJwtOverride: string | undefined;
  const intraHeaderToken = c.req.header("x-intra-token")?.trim();
  if (intraHeaderToken) {
    const verifiedIntra = await verifyZone01IntraJwt(`Bearer ${intraHeaderToken}`);
    if (
      !verifiedIntra ||
      verifiedIntra.login.toLowerCase() !== authUser.login.toLowerCase()
    ) {
      return c.json(
        {
          ok: false,
          error: "Invalid or mismatched Zone01 Intra token.",
          tokenStale: true,
        },
        401
      );
    }
    intraJwtOverride = intraHeaderToken;
  } else if (authUser.bearerToken && looksLikeZone01IntraJwt(authUser.bearerToken)) {
    intraJwtOverride = authUser.bearerToken;
  }

  const syncRes = await syncPendingAuditsForUser({
    login: authUser.login,
    intraJwtOverride,
    force: true,
  });

  const listRes = await listUserNotifications({
    login: authUser.login,
  });

  return c.json(
    {
      ok: true,
      newlyCreated: syncRes.newlyCreated,
      unreadCount: listRes.unreadCount,
      notifications: listRes.notifications,
      tokenStale: syncRes.tokenStale || listRes.tokenStale,
      hasIntraToken: syncRes.hasIntraToken,
      ...(syncRes.error ? { syncError: syncRes.error } : {}),
    },
    200
  );
}

export async function handlePatchNotificationRead(c: Context) {
  applyNoStoreHeaders(c);
  const authUser = await resolveNotificationUser(c);
  if (!authUser) {
    return c.json({ ok: false, error: "Unauthorized" }, 401);
  }
  if (authUser.viaCookie && !isTrustedNotificationOrigin(c)) {
    return c.json({ ok: false, error: "Untrusted request origin." }, 403);
  }

  const rawId = c.req.param("id")?.trim() ?? "";
  if (!/^\d+$/.test(rawId)) {
    return c.json({ ok: false, error: "Invalid notification ID." }, 400);
  }
  const notificationId = Number(rawId);
  if (!Number.isSafeInteger(notificationId) || notificationId <= 0) {
    return c.json({ ok: false, error: "Invalid notification ID." }, 400);
  }

  const result = await markNotificationRead({
    login: authUser.login,
    notificationId,
  });

  if (!result.found) {
    return c.json({ ok: false, error: "Notification not found." }, 404);
  }

  return c.json(
    {
      ok: true,
      unreadCount: result.unreadCount,
    },
    200
  );
}

export async function handlePostReadAllNotifications(c: Context) {
  applyNoStoreHeaders(c);
  const authUser = await resolveNotificationUser(c);
  if (!authUser) {
    return c.json({ ok: false, error: "Unauthorized" }, 401);
  }
  if (authUser.viaCookie && !isTrustedNotificationOrigin(c)) {
    return c.json({ ok: false, error: "Untrusted request origin." }, 403);
  }

  const result = await markAllNotificationsRead({
    login: authUser.login,
  });

  return c.json(
    {
      ok: true,
      unreadCount: result.unreadCount,
    },
    200
  );
}

export async function handleGetAuditDetails(c: Context) {
  applyNoStoreHeaders(c);
  const authUser = await resolveNotificationUser(c);
  if (!authUser) {
    return c.json({ ok: false, error: "Unauthorized" }, 401);
  }

  const rawId = c.req.param("auditId")?.trim() ?? "";
  if (!/^\d+$/.test(rawId)) {
    return c.json({ ok: false, error: "Invalid audit ID." }, 400);
  }
  const auditId = Number(rawId);
  if (!Number.isSafeInteger(auditId) || auditId <= 0) {
    return c.json({ ok: false, error: "Invalid audit ID." }, 400);
  }

  let intraJwtOverride: string | undefined;
  const intraHeaderToken = c.req.header("x-intra-token")?.trim();
  if (intraHeaderToken) {
    const verifiedIntra = await verifyZone01IntraJwt(`Bearer ${intraHeaderToken}`);
    if (
      !verifiedIntra ||
      verifiedIntra.login.toLowerCase() !== authUser.login.toLowerCase()
    ) {
      return c.json(
        {
          ok: false,
          error: "Invalid or mismatched Zone01 Intra token.",
        },
        401
      );
    }
    intraJwtOverride = intraHeaderToken;
  } else if (authUser.bearerToken && looksLikeZone01IntraJwt(authUser.bearerToken)) {
    intraJwtOverride = authUser.bearerToken;
  }

  const res = await getAuditDetailsForUser({
    login: authUser.login,
    auditId,
    intraJwtOverride,
  });

  if (!res.ok) {
    return c.json({ ok: false, error: res.error }, res.statusCode);
  }

  return c.json({ ok: true, audit: res.audit }, 200);
}

export function registerNotificationsHttpRoutes(
  app: Hono<{ Bindings: HttpBindings }>
): void {
  app.get("/api/notifications", handleGetNotifications);
  app.post("/api/notifications/sync-audits", handlePostSyncAudits);
  app.patch("/api/notifications/:id/read", handlePatchNotificationRead);
  app.post("/api/notifications/read-all", handlePostReadAllNotifications);
  app.get("/api/audits/:auditId", handleGetAuditDetails);
}

export const notificationsRouter = createRouter({
  getUnread: authedQuery.query(async ({ ctx }) => {
    const db = getDb();

    const unreadNotifications = await db
      .select({
        id: notifications.id,
        userId: notifications.userId,
        login: notifications.login,
        senderId: notifications.senderId,
        type: notifications.type,
        title: notifications.title,
        message: notifications.message,
        link: notifications.link,
        externalId: notifications.externalId,
        postId: notifications.postId,
        isRead: notifications.isRead,
        createdAt: notifications.createdAt,
        senderLogin: users.login,
        senderAvatarUrl: users.avatarUrl,
        projectName: squadPosts.projectName,
      })
      .from(notifications)
      .leftJoin(users, eq(notifications.senderId, users.id))
      .leftJoin(squadPosts, eq(notifications.postId, squadPosts.id))
      .where(
        and(
          eq(notifications.userId, ctx.user.id),
          eq(notifications.isRead, false)
        )
      )
      .orderBy(desc(notifications.createdAt));

    return unreadNotifications;
  }),

  markAsRead: authedQuery
    .input(z.object({ id: z.number().optional() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      if (input.id) {
        await db
          .update(notifications)
          .set({ isRead: true })
          .where(
            and(
              eq(notifications.id, input.id),
              eq(notifications.userId, ctx.user.id)
            )
          );
      } else {
        await db
          .update(notifications)
          .set({ isRead: true })
          .where(eq(notifications.userId, ctx.user.id));
      }
      return { success: true };
    }),

  savePushSubscription: authedQuery
    .input(
      z.object({
        endpoint: z.string(),
        keys: z.object({
          p256dh: z.string(),
          auth: z.string(),
        }),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const existing = await db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, input.endpoint));

      if (existing.length === 0) {
        await db.insert(pushSubscriptions).values({
          userId: ctx.user.id,
          endpoint: input.endpoint,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
        });
      } else if (existing[0].userId !== ctx.user.id) {
        await db
          .update(pushSubscriptions)
          .set({ userId: ctx.user.id })
          .where(eq(pushSubscriptions.endpoint, input.endpoint));
      }
      return { success: true };
    }),
});
