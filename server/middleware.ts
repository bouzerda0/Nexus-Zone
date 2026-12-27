import { ErrorMessages } from "../contracts/constants.js";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context.js";
import { getAdminEmails } from "./lib/env.js";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const createRouter = t.router;
export const publicQuery = t.procedure;

const requireAuth = t.middleware(async (opts) => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: ErrorMessages.unauthenticated,
    });
  }

  return next({ ctx: { ...ctx, user: ctx.user } });
});

function requireRole(role: string) {
  return t.middleware(async (opts) => {
    const { ctx, next } = opts;

    if (!ctx.user) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: ErrorMessages.unauthenticated,
      });
    }

    if (role === "admin") {
      const adminEmails = getAdminEmails();
      const userEmail = ctx.user.email?.trim().toLowerCase() ?? "";
      if (!userEmail || adminEmails.length === 0 || !adminEmails.includes(userEmail)) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Unauthorized: Access denied.",
        });
      }
    } else if (ctx.user.role !== role) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: ErrorMessages.insufficientRole,
      });
    }

    return next({ ctx: { ...ctx, user: ctx.user } });
  });
}

export const authedQuery = t.procedure.use(requireAuth);
export const adminQuery = authedQuery.use(requireRole("admin"));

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
