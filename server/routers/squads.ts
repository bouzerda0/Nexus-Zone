import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery, rateLimitedAuthedMutation } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { squadPosts, squadRequests, users, notifications } from "../../db/schema.js";
import { eq, and, desc, sql } from "drizzle-orm";
import { env } from "../lib/env.js";

// ─── Language Detection Constants ────────────────────────────────────

const GO_PROJECT_NAMES = new Set([
  "net-cat", "lem-in", "ascii-art", "ascii-art-web", "ascii-art-output",
  "ascii-art-color", "ascii-art-reverse", "ascii-art-fs", "math-skills",
  "go-reloaded", "groupie-tracker", "forum", "bomberman-dom", "smart-road",
  "road-intersection", "push-swap", "lem-in", "net-cat", "bomberman",
  "group-ie", "forum-advanced-features", "forum-authentication",
  "forum-image-upload", "forum-moderation", "forum-security",
  "ascii-art-justify", "my-ls", "tetris-optimizer", "guess-it-1",
  "guess-it-2", "linear-stats", "ascii-art-web-dockerize",
  "ascii-art-web-stylize", "ascii-art-web-export-file",
]);

const JS_PROJECT_NAMES = new Set([
  "graphql", "make-your-game", "mini-framework", "social-network",
  "real-time-forum", "real-time-forum-typing-in-progress",
  "mini-framework", "make-your-game-score-handling",
  "make-your-game-different-maps", "make-your-game-history",
  "graphql-project",
]);

const RUST_PROJECT_NAMES = new Set([
  "my-ls-1", "ownership", "copy", "borrow", "lifetimes",
  "loan", "shopping-mall", "rust-piscine",
]);

const JAVA_PROJECT_NAMES = new Set([
  "java-piscine", "java-checkpoint",
]);

type SquadLanguage = "Golang" | "JavaScript" | "Rust" | "Java" | "Other";

function detectLanguage(path: string, name: string): SquadLanguage {
  const lowerPath = (path || "").toLowerCase();
  const lowerName = (name || "").toLowerCase().replace(/\s+/g, "-");

  // Path-based detection (most reliable)
  if (lowerPath.includes("/golang/") || lowerPath.includes("/go/") || lowerPath.includes("/piscine-go/")) return "Golang";
  if (lowerPath.includes("/javascript/") || lowerPath.includes("/js/") || lowerPath.includes("/piscine-js/")) return "JavaScript";
  if (lowerPath.includes("/rust/") || lowerPath.includes("/piscine-rust/")) return "Rust";
  if (lowerPath.includes("/java/") || lowerPath.includes("/piscine-java/")) return "Java";

  // Name-based detection (fallback)
  if (GO_PROJECT_NAMES.has(lowerName)) return "Golang";
  if (JS_PROJECT_NAMES.has(lowerName)) return "JavaScript";
  if (RUST_PROJECT_NAMES.has(lowerName)) return "Rust";
  if (JAVA_PROJECT_NAMES.has(lowerName)) return "Java";

  // Keyword heuristics
  if (lowerName.includes("go-") || lowerName.startsWith("go ")) return "Golang";
  if (lowerName.includes("js-") || lowerName.includes("javascript")) return "JavaScript";
  if (lowerName.includes("rust")) return "Rust";
  if (lowerName.includes("java")) return "Java";

  return "Other";
}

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

const MOCK_GUEST_POSTS: any[] = [];
const MOCK_GUEST_REQUESTS: any[] = [];

export const squadsRouter = createRouter({
  // 0. Fetch all project squads from Zone01 API (Project Squads Hub)
  getAllSquads: authedQuery.query(async ({ ctx }) => {
    if (!ctx.intraToken) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Missing Intra token. Cannot fetch squad data.",
      });
    }

    const SQUADS_GQL_QUERY = `
      query GetProjectSquads {
        group(
          where: { object: { type: { _eq: "project" } } }
          limit: 100
          order_by: { createdAt: desc }
        ) {
          id
          status
          createdAt
          captainLogin
          path
          object { name }
          members { userLogin }
        }
      }
    `;

    try {
      const gqlRes = await fetch(`${env.intraDomain}/api/graphql-engine/v1/graphql`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ctx.intraToken}`,
        },
        body: JSON.stringify({ query: SQUADS_GQL_QUERY }),
      });

      if (!gqlRes.ok) {
        throw new Error(`Zone01 API returned status ${gqlRes.status}`);
      }

      const gqlData = (await gqlRes.json()) as any;

      if (gqlData.errors) {
        console.error("[getAllSquads] GraphQL errors:", gqlData.errors);
        throw new Error("GraphQL query returned errors");
      }

      const groups = gqlData?.data?.group;
      if (!Array.isArray(groups) || groups.length === 0) {
        return [];
      }

      // Collect all unique userLogins (including captains) case-insensitively
      const loginByKey = new Map<string, string>();
      const registerLogin = (raw: unknown) => {
        if (typeof raw !== "string") return;
        const trimmed = raw.trim();
        const key = trimmed.toLowerCase();
        if (key && !loginByKey.has(key)) loginByKey.set(key, trimmed);
      };
      for (const group of groups) {
        registerLogin(group.captainLogin);
        if (Array.isArray(group.members)) {
          for (const member of group.members) {
            registerLogin(member?.userLogin);
          }
        }
      }

      // Batch-query local users table case-insensitively for leader & member avatar URLs
      const avatarMap = new Map<string, string | null>();
      if (loginByKey.size > 0) {
        try {
          const db = getDb();
          const lowerKeys = Array.from(loginByKey.keys());
          const dbUsers = await db
            .select({ login: users.login, avatarUrl: users.avatarUrl })
            .from(users)
            .where(
              sql`lower(${users.login}) IN (${sql.join(
                lowerKeys.map((k) => sql`${k}`),
                sql`, `
              )})`
            );

          for (const u of dbUsers) {
            avatarMap.set(u.login.trim().toLowerCase(), u.avatarUrl);
          }
        } catch (dbErr) {
          console.error("[getAllSquads] Failed to fetch user avatars from DB:", dbErr);
        }
      }

      // Map groups into categorized squad objects
      const squads = groups.map((group: any) => {
        const projectName = group.object?.name || "Unknown Project";
        const path = group.path || "";
        const language = detectLanguage(path, projectName);

        const captainLogin = typeof group.captainLogin === "string" && group.captainLogin.trim()
          ? group.captainLogin.trim()
          : null;
        const captainKey = captainLogin ? captainLogin.toLowerCase() : null;

        const memberByKey = new Map<string, string>();
        for (const m of group.members || []) {
          const login = typeof m?.userLogin === "string" ? m.userLogin.trim() : "";
          const key = login.toLowerCase();
          if (key && !memberByKey.has(key)) memberByKey.set(key, login);
        }
        if (captainKey && captainLogin && !memberByKey.has(captainKey)) {
          memberByKey.set(captainKey, captainLogin);
        }

        const orderedKeys = captainKey
          ? [captainKey, ...Array.from(memberByKey.keys()).filter((k) => k !== captainKey)]
          : Array.from(memberByKey.keys());

        const members = orderedKeys.map((key) => {
          const userLogin = memberByKey.get(key)!;
          return {
            userLogin,
            avatarUrl: avatarMap.get(key) || null,
            isLeader: Boolean(captainKey && key === captainKey),
          };
        });

        // Determine status label
        let statusLabel: "active" | "finished" | "working" = "active";
        const rawStatus = (group.status || "").toLowerCase();
        if (rawStatus === "finished" || rawStatus === "complete" || rawStatus === "done") {
          statusLabel = "finished";
        } else if (rawStatus === "working" || rawStatus === "in progress") {
          statusLabel = "working";
        }

        return {
          id: group.id,
          projectName,
          path,
          language,
          status: statusLabel,
          createdAt: group.createdAt,
          captainLogin: captainKey ? memberByKey.get(captainKey) || captainLogin : null,
          members,
        };
      });

      return squads as Array<{
        id: number;
        projectName: string;
        path: string;
        language: SquadLanguage;
        status: "active" | "finished" | "working";
        createdAt: string;
        captainLogin: string | null;
        members: Array<{ userLogin: string; avatarUrl: string | null; isLeader: boolean }>;
      }>;
    } catch (err) {
      console.error("[getAllSquads] Error fetching project squads:", err);
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to fetch project squads from Zone01 API",
      });
    }
  }),

  // 1. Fetch available active projects based on user's database track
  getAvailableProjects: authedQuery.query(async ({ ctx }) => {
  // 🛑 GUEST BYPASS: Return a mock list of all projects for demo purposes
    if (ctx.user.id === 999999) {
      return [
        { id: "go-reloaded", name: "Go Reloaded", status: "in_progress" },
        { id: "ascii-art", name: "Ascii-Art", status: "in_progress" },
        { id: "ascii-art-web", name: "Ascii-Art-Web", status: "in_progress" },
        { id: "graphql", name: "GraphQL", status: "in_progress" },
        { id: "make-your-game", name: "Make Your Game", status: "in_progress" },
        { id: "social-network", name: "Social Network", status: "in_progress" },
        { id: "forum", name: "Forum", status: "in_progress" }
      ];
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
      if (ctx.user.id === 999999) {
        const mockPost = {
          id: Math.floor(Math.random() * 100000) + 900000,
          authorId: 999999,
          projectId: input.projectId,
          projectName: input.projectName,
          description: input.description || null,
          currentMembers: 1,
          maxMembers: input.maxMembers,
          status: "open" as "open" | "closed",
          createdAt: new Date(),
          acceptedMembers: [] as { login: string; avatarUrl: string | null }[],
        };
        MOCK_GUEST_POSTS.push(mockPost);
        return mockPost;
      }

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

    let result: any[] = [];
    const requestMap = new Map<number, string>();
    
    try {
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

      userRequests.forEach((r) => requestMap.set(r.postId, r.status));

      const acceptedRequests = await db
        .select({
          postId: squadRequests.postId,
          login: users.login,
          avatarUrl: users.avatarUrl,
        })
        .from(squadRequests)
        .innerJoin(users, eq(squadRequests.applicantId, users.id))
        .where(eq(squadRequests.status, "accepted"));

      const acceptedMap = new Map<number, { login: string, avatarUrl: string | null }[]>();
      for (const req of acceptedRequests) {
        if (!acceptedMap.has(req.postId)) acceptedMap.set(req.postId, []);
        acceptedMap.get(req.postId)!.push({ login: req.login, avatarUrl: req.avatarUrl });
      }

      const pendingRequests = await db
        .select({
          postId: squadRequests.postId,
          count: sql<number>`cast(count(${squadRequests.id}) as int)`,
        })
        .from(squadRequests)
        .where(eq(squadRequests.status, "pending"))
        .groupBy(squadRequests.postId);

      const pendingCountMap = new Map<number, number>();
      for (const p of pendingRequests) {
        pendingCountMap.set(p.postId, p.count);
      }

      result = posts.map((post) => ({
        ...post,
        currentUserRequestStatus: requestMap.get(post.id) || null,
        acceptedMembers: acceptedMap.get(post.id) || [],
        pendingRequestsCount: pendingCountMap.get(post.id) || 0,
      }));
    } catch (err) {
      console.warn("[getBoard] Database query failed, falling back to mock data. Error:", err);
    }

    MOCK_GUEST_REQUESTS.filter(r => r.applicantId === ctx.user.id).forEach(r => {
      requestMap.set(r.postId, r.status);
    });

    const mockBoardPosts = MOCK_GUEST_POSTS.map(p => ({
      ...p,
      authorLogin: "Guest User",
      authorAvatarUrl: null,
      currentUserRequestStatus: MOCK_GUEST_REQUESTS.find(r => r.postId === p.id && r.applicantId === ctx.user.id)?.status || null,
      acceptedMembers: p.acceptedMembers || [],
      pendingRequestsCount: MOCK_GUEST_REQUESTS.filter(r => r.postId === p.id && r.status === "pending").length,
    }));
    result = [...mockBoardPosts, ...result];

    return result;
  }),

  // 4. Toggle application to a squad post
  toggleSquadApplication: rateLimitedAuthedMutation
    .input(z.object({ postId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const isMockPost = MOCK_GUEST_POSTS.some(p => p.id === input.postId);
      if (isMockPost || ctx.user.id === 999999) {
        const existingIdx = MOCK_GUEST_REQUESTS.findIndex(r => r.postId === input.postId && r.applicantId === ctx.user.id);
        if (existingIdx !== -1) {
          const req = MOCK_GUEST_REQUESTS[existingIdx];
          if (req.status === "pending") {
            MOCK_GUEST_REQUESTS.splice(existingIdx, 1);
            return { action: "cancelled" };
          }
          throw new TRPCError({ code: "BAD_REQUEST", message: "Cannot cancel a processed application" });
        }

        const db = getDb();
        let login = "Guest User";
        let avatarUrl = null;
        if (ctx.user.id !== 999999) {
          const [dbUser] = await db.select({ login: users.login, avatarUrl: users.avatarUrl }).from(users).where(eq(users.id, ctx.user.id));
          if (dbUser) {
            login = dbUser.login;
            avatarUrl = dbUser.avatarUrl;
          }
        }
        
        const mockReq = {
          id: Math.floor(Math.random() * 100000) + 900000,
          postId: input.postId,
          applicantId: ctx.user.id,
          status: "pending" as "pending" | "accepted" | "rejected",
          createdAt: new Date(),
          applicantLogin: login,
          applicantAvatarUrl: avatarUrl,
        };
        MOCK_GUEST_REQUESTS.push(mockReq);
        return { action: "applied", request: mockReq };
      }

      const db = getDb();

      // Check post exists
      const [post] = await db.select().from(squadPosts).where(eq(squadPosts.id, input.postId));
      if (!post) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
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
        if (existingRequest.status === "pending") {
          await db.delete(squadRequests).where(eq(squadRequests.id, existingRequest.id));
          return { action: "cancelled" };
        }
        throw new TRPCError({ code: "BAD_REQUEST", message: "Cannot cancel a processed application" });
      }

      if (post.status !== "open") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This squad is already closed" });
      }
      if (post.authorId === ctx.user.id) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot apply to your own squad" });
      }

      const [newRequest] = await db
        .insert(squadRequests)
        .values({
          postId: input.postId,
          applicantId: ctx.user.id,
          status: "pending",
        })
        .returning();

      if (ctx.user.id !== 999999) {
        await db.insert(notifications).values({
          userId: post.authorId,
          senderId: ctx.user.id,
          type: "SQUAD_APPLY",
          postId: input.postId,
          isRead: false,
        });
      }

      return { action: "applied", request: newRequest };
    }),

  // 5. Get incoming requests for a post (author only)
  getRequests: authedQuery
    .input(z.object({ postId: z.number() }))
    .query(async ({ ctx, input }) => {
      const mockPost = MOCK_GUEST_POSTS.find(p => p.id === input.postId);
      if (mockPost) {
        if (mockPost.authorId !== ctx.user.id) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only the author can view requests" });
        }
        const mockReqsForThisPost = MOCK_GUEST_REQUESTS.filter(r => r.postId === input.postId);
        return mockReqsForThisPost.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }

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

      const mockReqsForThisPost = MOCK_GUEST_REQUESTS.filter(r => r.postId === input.postId);
      const combined = [...mockReqsForThisPost, ...requests];
      combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      return combined;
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
      const mockReqIdx = MOCK_GUEST_REQUESTS.findIndex(r => r.id === input.requestId);
      if (mockReqIdx !== -1) {
        const mockReq = MOCK_GUEST_REQUESTS[mockReqIdx];
        if (input.action === "reject") {
          mockReq.status = "rejected";
          return { success: true, action: "rejected" as "accept" | "reject" };
        } else {
          mockReq.status = "accepted";
          const mockPostIdx = MOCK_GUEST_POSTS.findIndex(p => p.id === mockReq.postId);
          let newMembers = 2;
          let newStatus = "open" as "open" | "closed";
          if (mockPostIdx !== -1) {
            MOCK_GUEST_POSTS[mockPostIdx].currentMembers += 1;
            if (!MOCK_GUEST_POSTS[mockPostIdx].acceptedMembers) MOCK_GUEST_POSTS[mockPostIdx].acceptedMembers = [];
            MOCK_GUEST_POSTS[mockPostIdx].acceptedMembers.push({
              login: mockReq.applicantLogin,
              avatarUrl: mockReq.applicantAvatarUrl
            });
            newMembers = MOCK_GUEST_POSTS[mockPostIdx].currentMembers;
            if (newMembers >= MOCK_GUEST_POSTS[mockPostIdx].maxMembers) {
              MOCK_GUEST_POSTS[mockPostIdx].status = "closed";
              newStatus = "closed";
              MOCK_GUEST_REQUESTS.forEach(r => {
                if (r.postId === mockReq.postId && r.status === "pending") r.status = "rejected";
              });
            }
          } else {
            const db = getDb();
            const [post] = await db.select().from(squadPosts).where(eq(squadPosts.id, mockReq.postId));
            if (post) {
              newMembers = post.currentMembers + 1;
              newStatus = newMembers >= post.maxMembers ? "closed" : "open";
              await db.update(squadPosts).set({ currentMembers: newMembers, status: newStatus }).where(eq(squadPosts.id, post.id));
              if (newStatus === "closed") {
                await db.update(squadRequests).set({ status: "rejected" }).where(and(eq(squadRequests.postId, post.id), eq(squadRequests.status, "pending")));
              }
            }
          }
          return { success: true, action: "accepted" as "accept" | "reject", newCurrentMembers: newMembers, newStatus };
        }
      }

      if (ctx.user.id === 999999) {
        if (input.action === "reject") {
          return { success: true, action: "rejected" as "accept" | "reject" };
        } else {
          return { success: true, action: "accepted" as "accept" | "reject", newCurrentMembers: 2, newStatus: "open" as "open" | "closed" };
        }
      }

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
      if (ctx.user.id === 999999) {
        const idx = MOCK_GUEST_POSTS.findIndex((p) => p.id === input.postId);
        if (idx !== -1) MOCK_GUEST_POSTS.splice(idx, 1);
        return { success: true };
      }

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
      if (ctx.user.id === 999999) {
        const idx = MOCK_GUEST_POSTS.findIndex((p) => p.id === input.postId);
        if (idx !== -1) {
          MOCK_GUEST_POSTS[idx].description = input.description || null;
          MOCK_GUEST_POSTS[idx].maxMembers = input.maxMembers;
          MOCK_GUEST_POSTS[idx].status = MOCK_GUEST_POSTS[idx].currentMembers >= input.maxMembers ? "closed" : "open";
          return MOCK_GUEST_POSTS[idx];
        }
        return {
          id: input.postId,
          authorId: 999999,
          projectId: "demo-project",
          projectName: "Demo Project",
          description: input.description || null,
          currentMembers: 1,
          maxMembers: input.maxMembers,
          status: "open" as "open" | "closed",
          createdAt: new Date(),
        };
      }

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
      MOCK_GUEST_REQUESTS.filter(r => r.applicantId === ctx.user.id).forEach(r => {
        requestMap.set(r.postId, r.status);
      });

      const acceptedRequests = await db
        .select({
          postId: squadRequests.postId,
          login: users.login,
          avatarUrl: users.avatarUrl,
        })
        .from(squadRequests)
        .innerJoin(users, eq(squadRequests.applicantId, users.id))
        .where(eq(squadRequests.status, "accepted"));

      const acceptedMap = new Map<number, { login: string, avatarUrl: string | null }[]>();
      for (const req of acceptedRequests) {
        if (!acceptedMap.has(req.postId)) acceptedMap.set(req.postId, []);
        acceptedMap.get(req.postId)!.push({ login: req.login, avatarUrl: req.avatarUrl });
      }

      const pendingRequests = await db
        .select({
          postId: squadRequests.postId,
          count: sql<number>`cast(count(${squadRequests.id}) as int)`,
        })
        .from(squadRequests)
        .where(eq(squadRequests.status, "pending"))
        .groupBy(squadRequests.postId);

      const pendingCountMap = new Map<number, number>();
      for (const p of pendingRequests) {
        pendingCountMap.set(p.postId, p.count);
      }

      let result = posts.map((post) => ({
        ...post,
        currentUserRequestStatus: requestMap.get(post.id) || null,
        acceptedMembers: acceptedMap.get(post.id) || [],
        pendingRequestsCount: pendingCountMap.get(post.id) || 0,
      }));

      if (input.authorId === 999999) {
        const mockBoardPosts = MOCK_GUEST_POSTS.map((p) => ({
          ...p,
          authorLogin: "Guest User",
          authorAvatarUrl: null,
          currentUserRequestStatus: MOCK_GUEST_REQUESTS.find(r => r.postId === p.id && r.applicantId === ctx.user.id)?.status || null,
          acceptedMembers: p.acceptedMembers || [],
          pendingRequestsCount: MOCK_GUEST_REQUESTS.filter(r => r.postId === p.id && r.status === "pending").length,
        }));
        result = [...mockBoardPosts, ...result];
      }

      return result;
    }),
});
