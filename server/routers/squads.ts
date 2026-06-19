import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery, rateLimitedAuthedMutation } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { squadPosts, squadRequests, users } from "../../db/schema.js";
import { eq, and, desc } from "drizzle-orm";
import { env } from "../lib/env.js";
const JS_TRACK_PROJECTS = [
  { id: "make-your-game", name: "Make Your Game", maxMembers: 2 },
  { id: "mini-framework", name: "Mini Framework", maxMembers: 3 },
  { id: "social-network", name: "Social Network", maxMembers: 3 },
  { id: "real-time-forum", name: "Real-time Forum", maxMembers: 2 },
  { id: "graphql-project", name: "GraphQL Project", maxMembers: 2 }
];

const GO_TRACK_PROJECTS = [
  { id: "bomberman", name: "Bomberman", maxMembers: 4 },
  { id: "group-ie", name: "Group-ie", maxMembers: 3 },
  { id: "lem-in", name: "Lem-in", maxMembers: 2 },
  { id: "net-cat", name: "Net-cat", maxMembers: 3 },
  { id: "forum", name: "Forum", maxMembers: 3 }
];

export const squadsRouter = createRouter({
  // 1. Fetch available active projects based on user's database track
  getAvailableProjects: authedQuery.query(async ({ ctx }) => {
    // Guest bypass
    if (ctx.user.id === 999999 || !ctx.intraToken) {
      console.log("[Squads Router] Returning JS track projects for Guest account or missing token");
      return JS_TRACK_PROJECTS.sort((a, b) => a.name.localeCompare(b.name));
    }

    let lastPiscine: "JS" | "Go" = "JS"; // default fallback

    try {
      // 1. Determine User's Active Language Track
      const db = getDb();
      const [dbUser] = await db
        .select({
          projectsData: users.projectsData,
          skillsData: users.skillsData,
        })
        .from(users)
        .where(eq(users.id, ctx.user.id));

      if (dbUser) {
        const projects = (dbUser.projectsData as any[]) || [];
        const skills = (dbUser.skillsData as any[]) || [];

        const hasGoProject = projects.some((p) => p.path?.toLowerCase().includes("go") || p.name?.toLowerCase().includes("go"));
        const hasJSProject = projects.some((p) => p.path?.toLowerCase().includes("js") || p.path?.toLowerCase().includes("javascript") || p.name?.toLowerCase().includes("js") || p.name?.toLowerCase().includes("javascript"));

        const goSkillTx = skills.filter((s) => s.type?.toLowerCase().includes("go") || s.type?.toLowerCase().includes("skill_go"));
        const jsSkillTx = skills.filter((s) => s.type?.toLowerCase().includes("js") || s.type?.toLowerCase().includes("skill_js"));

        let mostRecentGoDate = 0;
        let mostRecentJSDate = 0;

        if (goSkillTx.length > 0) {
          mostRecentGoDate = Math.max(...goSkillTx.map((s) => new Date(s.createdAt || s.created_at).getTime()));
        }
        if (jsSkillTx.length > 0) {
          mostRecentJSDate = Math.max(...jsSkillTx.map((s) => new Date(s.createdAt || s.created_at).getTime()));
        }

        if (mostRecentGoDate > 0 || mostRecentJSDate > 0) {
          lastPiscine = mostRecentGoDate > mostRecentJSDate ? "Go" : "JS";
        } else if (hasGoProject && !hasJSProject) {
          lastPiscine = "Go";
        } else if (hasJSProject && !hasGoProject) {
          lastPiscine = "JS";
        }
      }

      console.log(`[Squads Router] Detected User Track: ${lastPiscine}`);

      // 2. Fetch projects from Zone GraphQL API, querying event table to access 'path'
      const gqlRes = await fetch(`${env.intraDomain}/api/graphql-engine/v1/graphql`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ctx.intraToken}`,
        },
        body: JSON.stringify({
          query: `
            query {
              event(where: { object: { type: { _eq: "project" } } }, limit: 2000) {
                path
                object {
                  id
                  name
                }
              }
            }
          `
        })
      });

      if (gqlRes.ok) {
        const gqlData = (await gqlRes.json()) as any;
        
        if (gqlData?.data?.event && Array.isArray(gqlData.data.event)) {
          // Filter by active track path
          const trackKeyword = lastPiscine === "Go" ? "/go" : "/js";
          
          const filteredEvents = gqlData.data.event.filter((ev: any) => {
            const evPath = ev.path?.toLowerCase() || "";
            // Keep if path includes the track keyword, and ensure it's not a piscine exercise
            return evPath.includes(trackKeyword) && !evPath.includes("piscine");
          });

          // 3. Deduplicate Results using Map
          const uniqueProjectsMap = new Map();
          
          filteredEvents.forEach((ev: any) => {
            if (ev.object && ev.object.name) {
              const projectId = ev.object.name; // Deduplicate by name (e.g. multiple ascii-art-fs entries)
              if (!uniqueProjectsMap.has(projectId)) {
                uniqueProjectsMap.set(projectId, {
                  id: ev.object.id || projectId,
                  name: ev.object.name,
                  maxMembers: 5 // Default max members
                });
              }
            }
          });

          const fetchedProjects = Array.from(uniqueProjectsMap.values());

          // Sort alphabetically
          fetchedProjects.sort((a: any, b: any) => a.name.localeCompare(b.name));

          if (fetchedProjects.length > 0) {
             console.log(`[Squads Router] Successfully fetched, filtered, and deduplicated ${fetchedProjects.length} projects from Zone API`);
             return fetchedProjects;
          } else {
             console.log(`[Squads Router] Filtered projects resulted in 0 items. Falling back.`);
          }
        }
      }

      throw new Error("Invalid or empty response from Zone API, or no matching projects found.");
    } catch (err) {
      console.error("[Squads Router] Failed to fetch curriculum projects dynamically, using fallback:", err);
      // Fallback: Return the hardcoded lists based on detected track
      const fallbackProjects = lastPiscine === "Go" ? GO_TRACK_PROJECTS : JS_TRACK_PROJECTS;
      return [...fallbackProjects].sort((a, b) => a.name.localeCompare(b.name));
    }
  }),

  // 2. Create a squad post
  createPost: rateLimitedAuthedMutation
    .input(
      z.object({
        projectId: z.string().min(1),
        projectName: z.string().min(1),
        description: z.string().optional(),
        maxMembers: z.number().int().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const [newPost] = await db
        .insert(squadPosts)
        .values({
          authorId: ctx.user.id,
          projectId: input.projectId,
          projectName: input.projectName,
          description: input.description || null,
          currentMembers: 1,
          maxMembers: input.maxMembers,
          status: "open",
        })
        .returning();

      return newPost;
    }),

  // 3. Fetch all squad posts on the board
  getBoard: authedQuery.query(async ({ ctx }) => {
    const db = getDb();

    // Fetch posts and authors details
    const posts = await db
      .select({
        id: squadPosts.id,
        authorId: squadPosts.authorId,
        authorLogin: users.login,
        authorAvatarUrl: users.avatarUrl,
        projectId: squadPosts.projectId,
        projectName: squadPosts.projectName,
        description: squadPosts.description,
        currentMembers: squadPosts.currentMembers,
        maxMembers: squadPosts.maxMembers,
        status: squadPosts.status,
        createdAt: squadPosts.createdAt,
      })
      .from(squadPosts)
      .innerJoin(users, eq(squadPosts.authorId, users.id))
      .orderBy(desc(squadPosts.createdAt));

    // Also get the list of request statuses for the current user so they can see if they applied
    const userRequests = await db
      .select({
        postId: squadRequests.postId,
        status: squadRequests.status,
      })
      .from(squadRequests)
      .where(eq(squadRequests.applicantId, ctx.user.id));

    const requestMap = new Map(userRequests.map((r) => [r.postId, r.status]));

    return posts.map((post) => ({
      ...post,
      currentUserRequestStatus: requestMap.get(post.id) || null,
    }));
  }),

  // 4. Apply to a squad post
  applyToSquad: rateLimitedAuthedMutation
    .input(z.object({ postId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      // Check post exists and is open
      const [post] = await db.select().from(squadPosts).where(eq(squadPosts.id, input.postId));
      if (!post) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
      }
      if (post.status !== "open") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This squad is already closed" });
      }

      // Check user is not the author
      if (post.authorId === ctx.user.id) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot apply to your own squad" });
      }

      // Check if user already applied
      const [existingRequest] = await db
        .select()
        .from(squadRequests)
        .where(
          and(
            eq(squadRequests.postId, input.postId),
            eq(squadRequests.applicantId, ctx.user.id)
          )
        );

      if (existingRequest) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You have already applied to this squad" });
      }

      // Create request
      const [newRequest] = await db
        .insert(squadRequests)
        .values({
          postId: input.postId,
          applicantId: ctx.user.id,
          status: "pending",
        })
        .returning();

      return newRequest;
    }),

  // 5. Get incoming requests for a post (author only)
  getRequests: authedQuery
    .input(z.object({ postId: z.number() }))
    .query(async ({ ctx, input }) => {
      const db = getDb();

      // Verify post exists and user is the author
      const [post] = await db.select().from(squadPosts).where(eq(squadPosts.id, input.postId));
      if (!post) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
      }
      if (post.authorId !== ctx.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the author can view requests" });
      }

      // Fetch requests joined with users
      const requests = await db
        .select({
          id: squadRequests.id,
          postId: squadRequests.postId,
          applicantId: squadRequests.applicantId,
          status: squadRequests.status,
          createdAt: squadRequests.createdAt,
          applicantLogin: users.login,
          applicantAvatarUrl: users.avatarUrl,
        })
        .from(squadRequests)
        .innerJoin(users, eq(squadRequests.applicantId, users.id))
        .where(eq(squadRequests.postId, input.postId))
        .orderBy(desc(squadRequests.createdAt));

      return requests;
    }),

  // 6. Accept or reject an application (author only)
  manageRequest: rateLimitedAuthedMutation
    .input(
      z.object({
        requestId: z.number(),
        action: z.enum(["accept", "reject"]),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      return db.transaction(async (tx) => {
        // Fetch request
        const [request] = await tx
          .select()
          .from(squadRequests)
          .where(eq(squadRequests.id, input.requestId));

        if (!request) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Application request not found" });
        }
        if (request.status !== "pending") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Request has already been processed" });
        }

        // Fetch squad post
        const [post] = await tx
          .select()
          .from(squadPosts)
          .where(eq(squadPosts.id, request.postId));

        if (!post) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
        }

        // Verify authority
        if (post.authorId !== ctx.user.id) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only the author can manage applications" });
        }

        if (input.action === "reject") {
          // Reject request
          await tx
            .update(squadRequests)
            .set({ status: "rejected" })
            .where(eq(squadRequests.id, input.requestId));

          return { success: true, action: "rejected" };
        } else {
          // Check if squad is already full
          if (post.currentMembers >= post.maxMembers) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "This squad is already full" });
          }

          // Accept request
          await tx
            .update(squadRequests)
            .set({ status: "accepted" })
            .where(eq(squadRequests.id, input.requestId));

          // Increment members and update status if full
          const newCurrentMembers = post.currentMembers + 1;
          const newStatus = newCurrentMembers >= post.maxMembers ? "closed" : "open";

          await tx
            .update(squadPosts)
            .set({
              currentMembers: newCurrentMembers,
              status: newStatus,
            })
            .where(eq(squadPosts.id, post.id));

          // If squad is now closed/full, reject all remaining pending applications automatically
          if (newStatus === "closed") {
            await tx
              .update(squadRequests)
              .set({ status: "rejected" })
              .where(
                and(
                  eq(squadRequests.postId, post.id),
                  eq(squadRequests.status, "pending")
                )
              );
          }

          return { success: true, action: "accepted", newCurrentMembers, newStatus };
        }
      });
    }),

  // 7. Delete a squad post (author only)
  deletePost: rateLimitedAuthedMutation
    .input(z.object({ postId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const [post] = await db
        .select()
        .from(squadPosts)
        .where(eq(squadPosts.id, input.postId));

      if (!post) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
      }

      if (post.authorId !== ctx.user.id) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only the author can delete this squad post",
        });
      }

      await db.delete(squadPosts).where(eq(squadPosts.id, input.postId));
      return { success: true };
    }),

  // 8. Update a squad post (author only)
  updatePost: rateLimitedAuthedMutation
    .input(
      z.object({
        postId: z.number(),
        description: z.string().optional(),
        maxMembers: z.number().int().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [post] = await tx
          .select()
          .from(squadPosts)
          .where(eq(squadPosts.id, input.postId));

        if (!post) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
        }

        if (post.authorId !== ctx.user.id) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only the author can update this squad post",
          });
        }

        const newStatus = post.currentMembers >= input.maxMembers ? "closed" : "open";

        const [updatedPost] = await tx
          .update(squadPosts)
          .set({
            description: input.description || null,
            maxMembers: input.maxMembers,
            status: newStatus,
          })
          .where(eq(squadPosts.id, input.postId))
          .returning();

        if (newStatus === "closed") {
          await tx
            .update(squadRequests)
            .set({ status: "rejected" })
            .where(
              and(
                eq(squadRequests.postId, post.id),
                eq(squadRequests.status, "pending")
              )
            );
        }

        return updatedPost;
      });
    }),

  // 9. Fetch squad posts for a specific user
  getUserSquadPosts: authedQuery
    .input(z.object({ authorId: z.number() }))
    .query(async ({ ctx, input }) => {
      const db = getDb();

      const posts = await db
        .select({
          id: squadPosts.id,
          authorId: squadPosts.authorId,
          authorLogin: users.login,
          authorAvatarUrl: users.avatarUrl,
          projectId: squadPosts.projectId,
          projectName: squadPosts.projectName,
          description: squadPosts.description,
          currentMembers: squadPosts.currentMembers,
          maxMembers: squadPosts.maxMembers,
          status: squadPosts.status,
          createdAt: squadPosts.createdAt,
        })
        .from(squadPosts)
        .innerJoin(users, eq(squadPosts.authorId, users.id))
        .where(eq(squadPosts.authorId, input.authorId))
        .orderBy(desc(squadPosts.createdAt));

      // Get status of requests by current logged-in user
      const userRequests = await db
        .select({
          postId: squadRequests.postId,
          status: squadRequests.status,
        })
        .from(squadRequests)
        .where(eq(squadRequests.applicantId, ctx.user.id));

      const requestMap = new Map(userRequests.map((r) => [r.postId, r.status]));

      return posts.map((post) => ({
        ...post,
        currentUserRequestStatus: requestMap.get(post.id) || null,
      }));
    }),
});

