import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import type { User } from "../db/schema.js";
import { users } from "../db/schema.js";
import { getDb } from "./queries/connection.js";
import { eq } from "drizzle-orm";
import * as cookie from "cookie";
import { jwtVerify } from "jose";
import { env } from "./lib/env.js";
import { Session } from "../contracts/constants.js";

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
    const cookieHeader = opts.req.headers.get("cookie");
    if (cookieHeader) {
      const cookies = cookie.parse(cookieHeader);
      const token = cookies[Session.cookieName];
      if (token) {
        const { payload } = await jwtVerify(
          token,
          new TextEncoder().encode(env.jwtSecret)
        );
        
        if (payload.role === "guest" || payload.userId === 999999) {
          ctx.user = {
            id: 999999,
            intraId: 999999,
            login: "guest",
            email: "guest@demo.com",
            role: "user" as "user" | "admin",
            avatarUrl: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            lastSignInAt: new Date(),
            bio: "Guest Account",
            githubUrl: null,
            linkedinUrl: null,
            discordUsername: null,
            portfolioUrl: null,
            skills: null,
            totalXp: 0,
            level: "0",
            cohort: null,
            skillsData: null,
            projectsData: null,
          };
        } else if (payload.userId) {
          try {
            const db = getDb();
            const dbQueryPromise = db.select().from(users).where(eq(users.id, Number(payload.userId)));
            const timeoutPromise = new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error("Database connection timeout")), 2000)
            );
            const [user] = await Promise.race([dbQueryPromise, timeoutPromise]);
            if (user) {
              ctx.user = user;
            }
          } catch (dbError) {
            console.error("Database connection failed for user validation:", dbError);
          }
        }
      }
      const intraToken = cookies["intra_token"];
      if (intraToken) {
        ctx.intraToken = intraToken;
      }
    }
  } catch (err) {
    // Authentication is optional here
    console.error("Context auth error:", err);
  }
  return ctx;
}
