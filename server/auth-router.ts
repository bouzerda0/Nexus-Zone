import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { SignJWT } from "jose";
import { eq } from "drizzle-orm";
import { createRouter, authedQuery, publicQuery } from "./middleware.js";
import { env } from "./lib/env.js";
import { getDb } from "./queries/connection.js";
import { users } from "../db/schema.js";

export const authRouter = createRouter({
  me: authedQuery.query(async ({ ctx }) => {
    return ctx.user;
  }),

  login: publicQuery
    .input(z.object({ identifier: z.string(), password: z.string() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      
      const [localUser] = await db
        .select()
        .from(users)
        .where(eq(users.login, input.identifier));

      if (!localUser) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Invalid credentials",
        });
      }

      // TODO: Replace with actual password hashing verification (e.g., bcrypt)
      // if (localUser.password !== hash(input.password)) { throw new TRPCError(...) }

      const token = await new SignJWT({ userId: localUser.id })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt()
        .setExpirationTime("7d")
        .sign(new TextEncoder().encode(env.jwtSecret));

      return {
        success: true,
        user: localUser,
        token, 
      };
    }),
});