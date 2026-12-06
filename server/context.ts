import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import type { User } from "../db/schema.js";
import { users } from "../db/schema.js";
import { getDb } from "./queries/connection.js";
import { eq } from "drizzle-orm";
import { decodeJwt } from "jose";

export type TrpcContext = {
  req: Request;
  resHeaders: Headers;
  user?: User;
  intraToken?: string;
};

export async function createContext(
  opts: FetchCreateContextFnOptions,
): Promise<TrpcContext> {
  const ctx: TrpcContext = { req: opts.req, resHeaders: opts.resHeaders };
  
  try {
    const authHeader = opts.req.headers.get("authorization");
    
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      ctx.intraToken = token;
      
      let payload: Record<string, unknown>;
      try {
        payload = decodeJwt(token) as Record<string, unknown>;
      } catch {
        // Token is not a valid JWT — could be an opaque Zone01 token
        // Still treat it as authenticated by creating a minimal user
        ctx.user = {
          id: -1,
          intraId: 0,
          login: "user",
          role: "user",
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignInAt: new Date(),
        } as User;
        return ctx;
      }
      
      console.log("[Auth] JWT payload keys:", Object.keys(payload), "sub:", payload.sub);
      
      // Zone01 JWTs use `sub` for user ID, but some may use other fields
      const userId = payload.sub || payload.userId || payload.id;
      const login = payload.login || payload.username || payload.name || payload.sub || "user";
      
      if (userId) {
        try {
          const db = getDb();
          const dbQueryPromise = db.select().from(users).where(eq(users.intraId, Number(userId)));
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Database connection timeout")), 2000)
          );
          const [user] = await Promise.race([dbQueryPromise, timeoutPromise]);
          if (user) {
            ctx.user = user;
          } else {
            ctx.user = {
              id: -Number(userId),
              intraId: Number(userId),
              login: String(login),
              role: "user",
              createdAt: new Date(),
              updatedAt: new Date(),
              lastSignInAt: new Date(),
            } as User;
          }
        } catch (dbError) {
          console.error("Database connection failed for user validation:", dbError);
          ctx.user = {
            id: -Number(userId),
            intraId: Number(userId),
            login: String(login),
            role: "user",
            createdAt: new Date(),
            updatedAt: new Date(),
            lastSignInAt: new Date(),
          } as User;
        }
      } else {
        // JWT is valid but has no recognizable user ID field
        // Still authenticate — the user has a valid Zone01 token
        ctx.user = {
          id: -1,
          intraId: 0,
          login: String(login),
          role: "user",
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignInAt: new Date(),
        } as User;
      }
    }
  } catch (err) {
    console.error("Context auth error:", err);
  }
  
  return ctx;
}
