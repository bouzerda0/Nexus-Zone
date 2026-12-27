import { ErrorMessages } from "../contracts/constants.js";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context.js";
import { getAdminEmails } from "./lib/env.js";
import { verifyAdminSessionCookie } from "./lib/auth-helpers.js";
import { blockedReason, getAppStatus, isUserSuspended } from "./lib/app-status.js";
import { isMissingTable } from "./lib/pg-errors.js";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const createRouter = t.router;
export const publicQuery = t.procedure;

async function isAdminRequest(ctx: TrpcContext): Promise<boolean> {
  const session = await verifyAdminSessionCookie(ctx.req.headers.get("cookie"));
  return Boolean(session?.email && getAdminEmails().includes(session.email));
}

const requireAuth = t.middleware(async (opts) => {
  const { ctx, next, path } = opts;

  if (!ctx.user && ctx.authUnavailable) {
    throw new TRPCError({
      code: "SERVICE_UNAVAILABLE",
      message: "Zone01 is not responding. Try again in a moment.",
    });
  }
  if (!ctx.user) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: ErrorMessages.unauthenticated,
    });
  }

  const reason = blockedReason(await getAppStatus(), { trpcPath: path });
  if (reason && !(await isAdminRequest(ctx))) {
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: reason });
  }
  if (await isUserSuspended(ctx.user.id)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "This account is suspended." });
  }

  return next({ ctx: { ...ctx, user: ctx.user } });
});

// Admin access is decided solely by the server-signed nexus_session cookie.
// ctx.user is deliberately ignored (and cleared) here because it can be derived
// from a Zone01 token whose signature this server cannot verify.
const requireAdmin = t.middleware(async (opts) => {
  const { ctx, next } = opts;

  const adminSession = await verifyAdminSessionCookie(ctx.req.headers.get("cookie"));
  if (!adminSession) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: ErrorMessages.unauthenticated,
    });
  }

  if (!adminSession.email || !getAdminEmails().includes(adminSession.email)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: ErrorMessages.insufficientRole,
    });
  }

  const result = await next({
    ctx: {
      ...ctx,
      user: undefined,
      intraToken: undefined,
      adminSession: { login: adminSession.login, email: adminSession.email },
    },
  });
  if (!result.ok && isMissingTable(result.error)) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Admin tables are missing. Run: npm run db:migrate:admin",
    });
  }
  return result;
});

export const authedQuery = t.procedure.use(requireAuth);
export const adminQuery = t.procedure.use(requireAdmin);

// ─── Rate Limiting Middleware ─────────────────────────────────────
interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
}

const rateLimitStore = new Map<string, { count: number; resetTime: number }>();

export function createRateLimiter(opts: RateLimitOptions) {
  return t.middleware(async ({ ctx, next, path }) => {
    // Identifier: user ID if authenticated, else anonymous
    const identifier = ctx.user ? `user_${ctx.user.id}` : `anon`;
    const key = `${path}_${identifier}`;

    const now = Date.now();
    let record = rateLimitStore.get(key);

    if (!record || now > record.resetTime) {
      record = { count: 1, resetTime: now + opts.windowMs };
      rateLimitStore.set(key, record);
    } else {
      record.count++;
      if (record.count > opts.max) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: opts.message || "Too many requests, please try again later.",
        });
      }
    }

    // Optional: periodic cleanup of stale keys could be done here,
    // but a Map lookup is very cheap. We'll rely on resetTime overrides.
    return next();
  });
}

const strictLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 10 }); // 10 req / min
const standardLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 30 }); // 30 req / min

export const rateLimitedPublicMutation = t.procedure.use(standardLimiter);
export const rateLimitedAuthedMutation = authedQuery.use(standardLimiter);
export const strictRateLimitedAuthedMutation = authedQuery.use(strictLimiter);
