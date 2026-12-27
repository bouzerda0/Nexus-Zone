import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery, rateLimitedAuthedMutation } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { publicUserColumns } from "../lib/public-user.js";
import { habitatPosts, habitatRequests, habitatListings, habitatBookings, habitatProfiles, users } from "../../db/schema.js";
import { eq, and, desc, inArray, lte, lt, type SQL } from "drizzle-orm";

export const habitatRouter = createRouter({
  list: authedQuery
    .input(
      z.object({
        status: z.enum(["open", "filled", "closed"]).optional(),
        mine: z.boolean().optional(),
        myRequests: z.boolean().optional(),
      }).optional()
    )
    .query(async ({ ctx, input }) => {
      const db = getDb();
      const conditions = [];

      if (input?.status) {
        conditions.push(eq(habitatPosts.status, input.status));
      }
      if (input?.mine) {
        conditions.push(eq(habitatPosts.userId, ctx.user.id));
      }

      const where = conditions.length > 0 ? and(...conditions) : undefined;

      // Use plain select queries to avoid complex correlated subqueries
      const posts = where
        ? await db.select().from(habitatPosts).where(where).orderBy(desc(habitatPosts.createdAt))
        : await db.select().from(habitatPosts).orderBy(desc(habitatPosts.createdAt));

      if (posts.length === 0) return [];

      // Fetch all related users for these posts
      const postIds = posts.map((p) => p.id);
      const postUserIds = [...new Set(posts.map((p) => p.userId))];

      const postUsers = postUserIds.length > 0
        ? await db.select(publicUserColumns).from(users).where(inArray(users.id, postUserIds))
        : [];

      // Fetch all requests for these posts
      const allRequests = postIds.length > 0
        ? await db.select().from(habitatRequests).where(inArray(habitatRequests.postId, postIds))
        : [];

      // Fetch users for all requests
      const requestUserIds = [...new Set(allRequests.map((r) => r.userId))];
      const requestUsers = requestUserIds.length > 0
        ? await db.select(publicUserColumns).from(users).where(inArray(users.id, requestUserIds))
        : [];

      // Build lookup maps
      const userMap = new Map(postUsers.concat(requestUsers).map((u) => [u.id, u]));

      return posts.map((post) => {
        const postRequests = allRequests
          .filter((r) => r.postId === post.id)
          .map((r) => ({ ...r, user: userMap.get(r.userId) || null }));

        const myRequest = postRequests.find(
          (r) => r.userId === ctx.user.id
        );
        const acceptedCount = postRequests.filter(
          (r) => r.status === "accepted"
        ).length;
        return {
          ...post,
          user: userMap.get(post.userId) || null,
          requests: postRequests,
          _count: {
            requests: postRequests.length,
            pendingRequests: postRequests.filter((r) => r.status === "pending")
              .length,
            accepted: acceptedCount,
          },
          myRequestStatus: myRequest?.status || null,
        };
      });
    }),

  getById: authedQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const db = getDb();
      const [post] = await db.select().from(habitatPosts).where(eq(habitatPosts.id, input.id));
      if (!post) throw new Error("Post not found");

      const [postUser] = await db.select(publicUserColumns).from(users).where(eq(users.id, post.userId));

      const requests = await db.select().from(habitatRequests).where(eq(habitatRequests.postId, post.id));
      const requestUserIds = [...new Set(requests.map((r) => r.userId))];
      const reqUsers = requestUserIds.length > 0
        ? await db.select(publicUserColumns).from(users).where(inArray(users.id, requestUserIds))
        : [];
      const userMap = new Map(reqUsers.map((u) => [u.id, u]));

      return {
        ...post,
        user: postUser || null,
        requests: requests.map((r) => ({ ...r, user: userMap.get(r.userId) || null })),
      };
    }),

  create: rateLimitedAuthedMutation
    .input(
      z.object({
        title: z.string().min(1),
        description: z.string().min(1),
        address: z.string().min(1),
        rentPerPerson: z.number().min(1),
        spotsAvailable: z.number().min(1).max(10),
        tags: z.string(),
        rules: z.string().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const [inserted] = await db.insert(habitatPosts).values({
        userId: ctx.user.id,
        title: input.title,
        description: input.description,
        address: input.address,
        rentPerPerson: input.rentPerPerson,
        spotsAvailable: input.spotsAvailable,
        tags: input.tags,
        rules: input.rules,
      }).returning({ id: habitatPosts.id });
      return { id: inserted.id };
    }),

  sendRequest: authedQuery
    .input(
      z.object({
        postId: z.number(),
        message: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const [post] = await db
        .select()
        .from(habitatPosts)
        .where(eq(habitatPosts.id, input.postId));

      if (!post) throw new Error("Post not found");
      if (post.status !== "open") throw new Error("This post is not accepting requests");
      if (post.userId === ctx.user.id)
        throw new Error("You cannot request your own post");

      const existing = await db
        .select()
        .from(habitatRequests)
        .where(
          and(
            eq(habitatRequests.postId, input.postId),
            eq(habitatRequests.userId, ctx.user.id)
          )
        );
      if (existing.length > 0)
        throw new Error("You have already sent a request");

      await db.insert(habitatRequests).values({
        postId: input.postId,
        userId: ctx.user.id,
        message: input.message || null,
      });

      return { success: true, message: "Request sent!" };
    }),

  respondToRequest: authedQuery
    .input(
      z.object({
        requestId: z.number(),
        action: z.enum(["accept", "reject"]),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      return db.transaction(async (tx) => {
        const [request] = await tx
          .select()
          .from(habitatRequests)
          .where(eq(habitatRequests.id, input.requestId));

        if (!request) throw new Error("Request not found");

        const [post] = await tx
          .select()
          .from(habitatPosts)
          .where(eq(habitatPosts.id, request.postId));

        if (!post) throw new Error("Post not found");
        if (post.userId !== ctx.user.id)
          throw new Error("Only the post owner can respond");

        if (input.action === "accept") {
          await tx
            .update(habitatRequests)
            .set({ status: "accepted" })
            .where(eq(habitatRequests.id, input.requestId));

          const acceptedCount = await tx
            .select()
            .from(habitatRequests)
            .where(
              and(
                eq(habitatRequests.postId, request.postId),
                eq(habitatRequests.status, "accepted")
              )
            );

          if (acceptedCount.length >= post.spotsAvailable) {
            await tx
              .update(habitatPosts)
              .set({ status: "filled" })
              .where(eq(habitatPosts.id, request.postId));
          }

          return { success: true, message: "Request accepted!" };
        } else {
          await tx
            .update(habitatRequests)
            .set({ status: "rejected" })
            .where(eq(habitatRequests.id, input.requestId));

          return { success: true, message: "Request rejected" };
        }
      });
    }),

  close: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const [post] = await db
        .select()
        .from(habitatPosts)
        .where(eq(habitatPosts.id, input.id));

      if (!post) throw new Error("Post not found");
      if (post.userId !== ctx.user.id)
        throw new Error("Only the owner can close this post");

      await db
        .update(habitatPosts)
        .set({ status: "closed" })
        .where(eq(habitatPosts.id, input.id));

      return { success: true, message: "Post closed" };
    }),

  // ─── Listings ────────────────────────────────────────────────────
  createListing: rateLimitedAuthedMutation
    .input(
      z.object({
        title: z.string().min(1),
        description: z.string().min(1),
        price: z.number().min(0),
        location: z.string().min(1),
        amenities: z.string().optional(),
        rules: z.string().optional(),
        totalSpots: z.number().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const [inserted] = await db.insert(habitatListings).values({
        hostId: ctx.user.id,
        title: input.title,
        description: input.description,
        price: input.price.toFixed(2),
        location: input.location,
        amenities: input.amenities || null,
        rules: input.rules || null,
        totalSpots: input.totalSpots,
        availableSpots: input.totalSpots,
      }).returning({ id: habitatListings.id });
      return { id: inserted.id };
    }),

  getListings: authedQuery
    .input(
      z.object({
        maxPrice: z.number().optional(),
        location: z.string().optional(),
      }).optional().default({})
    )
    .query(async ({ input }) => {
      const db = getDb();

      // Lazy cleanup of old filled listings
      const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      await db.delete(habitatListings).where(
        and(
          eq(habitatListings.status, 'FILLED'),
          lt(habitatListings.filledAt, twentyFourHoursAgo)
        )
      );

      const conditions = [eq(habitatListings.status, "AVAILABLE")];
      if (input?.maxPrice) conditions.push(lte(habitatListings.price, input.maxPrice.toFixed(2)));
      if (input?.location) conditions.push(eq(habitatListings.location, input.location));

      const listings = await db.select().from(habitatListings)
        .where(and(...conditions))
        .orderBy(desc(habitatListings.createdAt));

      if (listings.length === 0) return [];

      const listingIds = listings.map((l) => l.id);
      const hostIds = [...new Set(listings.map((l) => l.hostId))];

      // Fetch hosts
      const hosts = hostIds.length > 0
        ? await db.select(publicUserColumns).from(users).where(inArray(users.id, hostIds))
        : [];
      const hostMap = new Map(hosts.map((u) => [u.id, u]));

      // Fetch all bookings for these listings
      const allBookings = listingIds.length > 0
        ? await db.select().from(habitatBookings).where(inArray(habitatBookings.listingId, listingIds))
        : [];

      // Fetch users for all bookings (bookers)
      const bookerIds = [...new Set(allBookings.map((b) => b.userId))];
      const bookers = bookerIds.length > 0
        ? await db.select(publicUserColumns).from(users).where(inArray(users.id, bookerIds))
        : [];
      const bookerMap = new Map(bookers.map((u) => [u.id, u]));

      // Group bookings by listingId
      const bookingsByListing = new Map<number, typeof allBookings>();
      for (const b of allBookings) {
        const existing = bookingsByListing.get(b.listingId) || [];
        existing.push(b);
        bookingsByListing.set(b.listingId, existing);
      }

      return listings.map((l) => {
        const host = hostMap.get(l.hostId);
        const listingBookings = bookingsByListing.get(l.id) || [];
        return {
          ...l,
          price: Number(l.price),
          host: host ? { id: host.id, login: host.login, avatarUrl: host.avatarUrl || null } : null,
          bookers: listingBookings.map((b) => {
            const u = bookerMap.get(b.userId);
            return u ? { id: u.id, login: u.login, avatarUrl: u.avatarUrl || null } : null;
          }).filter(Boolean),
        };
      });
    }),

  bookListing: authedQuery
    .input(z.object({ listingId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      return db.transaction(async (tx) => {
        const [listing] = await tx
          .select()
          .from(habitatListings)
          .where(eq(habitatListings.id, input.listingId));

        if (!listing) throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found" });
        if (listing.hostId === ctx.user.id)
          throw new TRPCError({ code: "FORBIDDEN", message: "Cannot book your own listing" });
        if (listing.status === "FILLED")
          throw new TRPCError({ code: "BAD_REQUEST", message: "No spots available" });

        // Check for duplicate booking
        const [existingBooking] = await tx
          .select()
          .from(habitatBookings)
          .where(
            and(
              eq(habitatBookings.listingId, input.listingId),
              eq(habitatBookings.userId, ctx.user.id),
            )
          );
        if (existingBooking) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "You have already booked this listing" });
        }

        // Atomic decrement: only succeeds if a spot is still available
        const result = await tx
          .update(habitatListings)
          .set({
            availableSpots: listing.availableSpots - 1,
            ...(listing.availableSpots - 1 === 0
              ? { status: "FILLED" as const, filledAt: new Date() }
              : {}),
          })
          .where(
            and(
              eq(habitatListings.id, input.listingId),
              lte(habitatListings.availableSpots, listing.availableSpots),
              eq(habitatListings.status, "AVAILABLE"),
            ),
          )
          .returning({ id: habitatListings.id });

        // If the WHERE didn't match (concurrent booking consumed the spot)
        if (result.length === 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "No spots available" });
        }

        // Record the booking
        await tx.insert(habitatBookings).values({
          listingId: input.listingId,
          userId: ctx.user.id,
        });
 
        return { success: true, availableSpots: listing.availableSpots - 1 };
      });
    }),
 
  cancelBooking: authedQuery
    .input(z.object({ listingId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
 
      return db.transaction(async (tx) => {
        const [listing] = await tx
          .select()
          .from(habitatListings)
          .where(eq(habitatListings.id, input.listingId));
 
        if (!listing) throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found" });
 
        const [existingBooking] = await tx
          .select()
          .from(habitatBookings)
          .where(
            and(
              eq(habitatBookings.listingId, input.listingId),
              eq(habitatBookings.userId, ctx.user.id),
            )
          );
        if (!existingBooking) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "You have not booked this listing" });
        }
 
        await tx
          .delete(habitatBookings)
          .where(
            and(
              eq(habitatBookings.listingId, input.listingId),
              eq(habitatBookings.userId, ctx.user.id),
            )
          );
 
        const newAvailableSpots = listing.availableSpots + 1;
        await tx
          .update(habitatListings)
          .set({
            availableSpots: newAvailableSpots,
            status: "AVAILABLE" as const,
            filledAt: null,
          })
          .where(eq(habitatListings.id, input.listingId));
 
        return { success: true, availableSpots: newAvailableSpots };
      });
    }),

  // ─── Roommate Profiles ──────────────────────────────────────────
  upsertProfile: authedQuery
    .input(
      z.object({
        bio: z.string().optional(),
        maxBudget: z.number().min(0),
        isSmoker: z.boolean().default(false),
        sleepSchedule: z.enum(["EARLY_BIRD", "NIGHT_OWL", "FLEXIBLE"]).default("FLEXIBLE"),
        noiseLevel: z.enum(["QUIET", "MODERATE", "LOUD"]).default("MODERATE"),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const [existing] = await db.select().from(habitatProfiles).where(eq(habitatProfiles.userId, ctx.user.id));

      if (existing) {
        await db.update(habitatProfiles).set({
          bio: input.bio || null,
          maxBudget: input.maxBudget.toFixed(2),
          isSmoker: input.isSmoker,
          sleepSchedule: input.sleepSchedule,
          noiseLevel: input.noiseLevel,
        }).where(eq(habitatProfiles.userId, ctx.user.id));
        return { id: existing.id, updated: true };
      }

      const [inserted] = await db.insert(habitatProfiles).values({
        userId: ctx.user.id,
        bio: input.bio || null,
        maxBudget: input.maxBudget.toFixed(2),
        isSmoker: input.isSmoker,
        sleepSchedule: input.sleepSchedule,
        noiseLevel: input.noiseLevel,
      }).returning({ id: habitatProfiles.id });
      return { id: inserted.id, updated: false };
    }),

  getProfiles: authedQuery
    .input(
      z.object({
        sleepSchedule: z.enum(["EARLY_BIRD", "NIGHT_OWL", "FLEXIBLE"]).optional(),
        isSmoker: z.boolean().optional(),
        maxBudget: z.number().optional(),
      }).optional().default({})
    )
    .query(async ({ input }) => {
      const db = getDb();
      const conditions: SQL[] = [];
      if (input?.sleepSchedule) conditions.push(eq(habitatProfiles.sleepSchedule, input.sleepSchedule));
      if (input?.isSmoker !== undefined) conditions.push(eq(habitatProfiles.isSmoker, input.isSmoker));
      if (input?.maxBudget) conditions.push(lte(habitatProfiles.maxBudget, input.maxBudget.toFixed(2)));

      const where = conditions.length > 0 ? and(...conditions) : undefined;
      const profiles = where
        ? await db.select().from(habitatProfiles).where(where).orderBy(desc(habitatProfiles.createdAt))
        : await db.select().from(habitatProfiles).orderBy(desc(habitatProfiles.createdAt));

      if (profiles.length === 0) return [];

      const userIds = [...new Set(profiles.map((p) => p.userId))];
      const profileUsers = userIds.length > 0
        ? await db.select(publicUserColumns).from(users).where(inArray(users.id, userIds))
        : [];
      const userMap = new Map(profileUsers.map((u) => [u.id, u]));

      return profiles.map((p) => {
        const u = userMap.get(p.userId);
        return { ...p, maxBudget: Number(p.maxBudget), user: u ? { ...u, avatarUrl: u.avatarUrl || null } : null };
      });
    }),

  // ─── Update a habitat post (owner only) ────────────────────────────
  updatePost: authedQuery
    .input(
      z.object({
        id: z.number(),
        title: z.string().min(1).optional(),
        description: z.string().min(1).optional(),
        address: z.string().min(1).optional(),
        rentPerPerson: z.number().min(1).optional(),
        spotsAvailable: z.number().min(1).max(10).optional(),
        tags: z.string().optional(),
        rules: z.string().min(1).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const [post] = await db.select().from(habitatPosts).where(eq(habitatPosts.id, input.id));
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Post not found" });
      if (post.userId !== ctx.user.id)
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Only the owner can edit this post" });

      const updateData: Record<string, any> = {};
      if (input.title !== undefined) updateData.title = input.title;
      if (input.description !== undefined) updateData.description = input.description;
      if (input.address !== undefined) updateData.address = input.address;
      if (input.rentPerPerson !== undefined) updateData.rentPerPerson = input.rentPerPerson;
      if (input.spotsAvailable !== undefined) updateData.spotsAvailable = input.spotsAvailable;
      if (input.tags !== undefined) updateData.tags = input.tags;
      if (input.rules !== undefined) updateData.rules = input.rules;

      await db.update(habitatPosts).set(updateData).where(eq(habitatPosts.id, input.id));

      return { success: true, message: "Post updated" };
    }),

  // ─── Update a habitat listing (host only) ────────────────────────────
  updateListing: authedQuery
    .input(
      z.object({
        id: z.number(),
        title: z.string().min(1).optional(),
        description: z.string().min(1).optional(),
        price: z.number().min(0).optional(),
        location: z.string().min(1).optional(),
        amenities: z.string().optional(),
        rules: z.string().optional(),
        totalSpots: z.number().min(1).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const [listing] = await db.select().from(habitatListings).where(eq(habitatListings.id, input.id));
      if (!listing) throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found" });
      if (listing.hostId !== ctx.user.id)
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Only the host can edit this listing" });

      const updateData: Record<string, any> = {};
      if (input.title !== undefined) updateData.title = input.title;
      if (input.description !== undefined) updateData.description = input.description;
      if (input.price !== undefined) updateData.price = input.price.toFixed(2);
      if (input.location !== undefined) updateData.location = input.location;
      if (input.amenities !== undefined) updateData.amenities = input.amenities || null;
      if (input.rules !== undefined) updateData.rules = input.rules || null;
      if (input.totalSpots !== undefined) {
        const diff = input.totalSpots - listing.totalSpots;
        updateData.totalSpots = input.totalSpots;
        updateData.availableSpots = Math.max(0, listing.availableSpots + diff);
      }

      await db.update(habitatListings).set(updateData).where(eq(habitatListings.id, input.id));

      return { success: true, message: "Listing updated" };
    }),
});
