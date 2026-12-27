import { z } from "zod";
import { createRouter, authedQuery } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { publicUserColumns } from "../lib/public-user.js";
import { prayerTimesCache, arenaMatches, arenaMatchPlayers, users } from "../../db/schema.js";
import { eq, and, sql, inArray, asc } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

// Prayer times calculation using simplified algorithm for Oujda
function calculatePrayerTimes(date: Date) {
  // Rough seasonal variation for Oujda
  const month = date.getMonth();
  const day = date.getDate();
  const seasonalOffset = Math.sin(((month + day / 30) / 12) * Math.PI * 2 - Math.PI / 2);

  const times = {
    fajr: formatTime(5.5 + seasonalOffset * 0.5),
    dhuhr: formatTime(13.0 + seasonalOffset * 0.2),
    asr: formatTime(16.5 + seasonalOffset * 0.3),
    maghrib: formatTime(19.0 + seasonalOffset * 1.0),
    isha: formatTime(20.5 + seasonalOffset * 0.8),
  };

  return times;
}

function formatTime(decimalHours: number): string {
  const hours = Math.floor(decimalHours);
  const minutes = Math.round((decimalHours - hours) * 60);
  return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}`;
}

function getDateStr(date: Date): string {
  return date.toISOString().split("T")[0];
}

function getMatchDate(createdAt: Date, matchDay: "FRIDAY" | "SATURDAY"): Date {
  const date = new Date(createdAt);
  const currentDay = date.getDay();
  const targetDay = matchDay === "FRIDAY" ? 5 : 6;
  const diff = targetDay - currentDay;
  const targetDate = new Date(date);
  targetDate.setDate(date.getDate() + diff);
  return targetDate;
}

function isExpired(createdAt: Date, matchDay: "FRIDAY" | "SATURDAY"): boolean {
  const matchDate = getMatchDate(createdAt, matchDay);
  const expiryDate = new Date(matchDate);
  expiryDate.setHours(23, 59, 59, 999);
  expiryDate.setDate(expiryDate.getDate() + 1);
  return new Date() > expiryDate;
}

export const spiritRouter = createRouter({
  prayerTimes: authedQuery.query(async () => {
    const db = getDb();
    const today = new Date();
    const dateStr = getDateStr(today);

    const [cached] = await db.select().from(prayerTimesCache).where(eq(prayerTimesCache.date, dateStr));

    if (cached) {
      return {
        ...cached,
        city: "Oujda, Morocco",
        date: dateStr,
      };
    }

    const times = calculatePrayerTimes(today);

    await db.insert(prayerTimesCache).values({
      date: dateStr,
      ...times,
    });

    return {
      ...times,
      id: 0,
      createdAt: new Date(),
      date: dateStr,
      city: "Oujda, Morocco",
    };
  }),

  matchToday: authedQuery.query(async () => {
    const db = getDb();
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfDay = new Date(startOfDay);
    endOfDay.setDate(endOfDay.getDate() + 1);

    const matches = await db.select().from(arenaMatches).where(
      eq(arenaMatches.status, "scheduled")
    ).orderBy(asc(arenaMatches.id));

    const activeMatches = matches.filter(m => !isExpired(m.createdAt, m.matchDay));
    const match = activeMatches[0];

    if (!match) return null;

    const [matchUser] = await db.select(publicUserColumns).from(users).where(eq(users.id, match.userId));

    const players = await db.select().from(arenaMatchPlayers).where(eq(arenaMatchPlayers.matchId, match.id));
    const playerUserIds = [...new Set(players.map((p) => p.userId))];
    const pUsers = playerUserIds.length > 0
      ? await db.select(publicUserColumns).from(users).where(inArray(users.id, playerUserIds))
      : [];
    const userMap = new Map(pUsers.map((u) => [u.id, u]));

    return {
      ...match,
      user: matchUser ? { 
        ...matchUser, 
        name: matchUser.login,
        username: matchUser.login,
        image: matchUser.avatarUrl || null,
        avatarUrl: matchUser.avatarUrl || null 
      } : null,
      players: players.map((p) => {
        const u = userMap.get(p.userId);
        return {
          ...p,
          user: u ? { 
            ...u, 
            name: u.login,
            username: u.login,
            image: u.avatarUrl || null,
            avatarUrl: u.avatarUrl || null 
          } : null,
        };
      }),
      _count: { players: players.length },
    };
  }),

  matchUpcoming: authedQuery.query(async () => {
    const db = getDb();
    const now = new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const threeDaysLater = new Date(tomorrow);
    threeDaysLater.setDate(threeDaysLater.getDate() + 3);

    const matches = await db.select().from(arenaMatches).where(
      eq(arenaMatches.status, "scheduled")
    ).orderBy(asc(arenaMatches.id));

    const activeMatches = matches.filter(m => !isExpired(m.createdAt, m.matchDay));

    if (activeMatches.length === 0) return [];

    const matchIds = activeMatches.map(m => m.id);
    const matchUserIds = [...new Set(activeMatches.map(m => m.userId))];

    const matchUsers = matchUserIds.length > 0
      ? await db.select(publicUserColumns).from(users).where(inArray(users.id, matchUserIds))
      : [];

    const allPlayers = matchIds.length > 0
      ? await db.select().from(arenaMatchPlayers).where(inArray(arenaMatchPlayers.matchId, matchIds))
      : [];

    const playerUserIds = [...new Set(allPlayers.map((p) => p.userId))];
    const playerUsers = playerUserIds.length > 0
      ? await db.select(publicUserColumns).from(users).where(inArray(users.id, playerUserIds))
      : [];

    const userMap = new Map(matchUsers.concat(playerUsers).map((u) => [u.id, u]));

    return activeMatches.map((match) => {
      const matchUser = userMap.get(match.userId);
      const matchPlayers = allPlayers
        .filter((p) => p.matchId === match.id)
        .map((p) => {
          const u = userMap.get(p.userId);
          return {
            ...p,
            user: u ? { 
              ...u, 
              name: u.login,
              username: u.login,
              image: u.avatarUrl || null,
              avatarUrl: u.avatarUrl || null 
            } : null,
          };
        });

      return {
        ...match,
        user: matchUser ? { 
          ...matchUser, 
          name: matchUser.login,
          username: matchUser.login,
          image: matchUser.avatarUrl || null,
          avatarUrl: matchUser.avatarUrl || null 
        } : null,
        players: matchPlayers,
        _count: { players: matchPlayers.length },
      };
    });
  }),

  createMatch: authedQuery
    .input(
      z.object({
        matchType: z.enum(["football", "basketball"]),
        location: z.string().min(1),
        matchDay: z.enum(["FRIDAY", "SATURDAY"]),
        matchTime: z.string().min(1),
        maxPlayers: z.number().min(2).max(22),
        notes: z.string().optional(),
        teamA: z.string().min(1),
        teamB: z.string().min(1),
        creatorTeam: z.enum(["TEAM_A", "TEAM_B"]),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const [inserted] = await db.insert(arenaMatches).values({
        userId: ctx.user.id,
        matchType: input.matchType,
        location: input.location,
        matchDay: input.matchDay,
        matchTime: input.matchTime,
        maxPlayers: input.maxPlayers,
        notes: input.notes || null,
        teamA: input.teamA,
        teamB: input.teamB,
      }).returning({ id: arenaMatches.id });

      const insertedId = inserted.id;
 
       // Automatically add creator to match players
       await db.insert(arenaMatchPlayers).values({
         matchId: insertedId,
         userId: ctx.user.id,
         team: input.creatorTeam === "TEAM_A" ? "A" : "B",
       });
 
       return { id: insertedId };
     }),
 
   joinMatch: authedQuery
     .input(z.object({ matchId: z.number(), team: z.enum(["A", "B"]) }))
     .mutation(async ({ ctx, input }) => {
       const db = getDb();
 
       const [match] = await db
         .select()
         .from(arenaMatches)
         .where(eq(arenaMatches.id, input.matchId));
 
       if (!match) throw new Error("Match not found");
       if (match.status === "cancelled")
         throw new Error("This match has been cancelled");
 
       const existing = await db
         .select()
         .from(arenaMatchPlayers)
         .where(
           and(
             eq(arenaMatchPlayers.matchId, input.matchId),
             eq(arenaMatchPlayers.userId, ctx.user.id)
           )
         );
       if (existing.length > 0)
         throw new Error("You are already in this match");
 
       const teamPlayerCount = await db
         .select({ count: sql<number>`count(*)` })
         .from(arenaMatchPlayers)
         .where(
           and(
             eq(arenaMatchPlayers.matchId, input.matchId),
             eq(arenaMatchPlayers.team, input.team)
           )
         );
       const teamCount = Number(teamPlayerCount[0].count);
 
       if (teamCount >= 6) {
         throw new TRPCError({
           code: "BAD_REQUEST",
           message: "TEAM_FULL",
         });
       }
 
       await db.insert(arenaMatchPlayers).values({
         matchId: input.matchId,
         userId: ctx.user.id,
         team: input.team,
       });
 
       return { success: true, message: "Joined the match!" };
     }),

  leaveMatch: authedQuery
    .input(z.object({ matchId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      await db
        .delete(arenaMatchPlayers)
        .where(
          and(
            eq(arenaMatchPlayers.matchId, input.matchId),
            eq(arenaMatchPlayers.userId, ctx.user.id)
          )
        );

      return { success: true, message: "Left the match" };
    }),

  cancelMatch: authedQuery
    .input(z.object({ matchId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const [match] = await db
        .select()
        .from(arenaMatches)
        .where(eq(arenaMatches.id, input.matchId));

      if (!match) throw new Error("Match not found");
      if (match.userId !== ctx.user.id)
        throw new Error("Only the organizer can cancel this match");

      await db
        .update(arenaMatches)
        .set({ status: "cancelled" })
        .where(eq(arenaMatches.id, input.matchId));

      return { success: true, message: "Match cancelled" };
    }),

  updateMatch: authedQuery
    .input(
      z.object({
        matchId: z.number(),
        matchType: z.enum(["football", "basketball"]),
        location: z.string().min(1),
        matchDay: z.enum(["FRIDAY", "SATURDAY"]),
        matchTime: z.string().min(1),
        maxPlayers: z.number().min(2).max(22),
        notes: z.string().optional(),
        teamA: z.string().min(1),
        teamB: z.string().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const [match] = await db
        .select()
        .from(arenaMatches)
        .where(eq(arenaMatches.id, input.matchId));

      if (!match) throw new Error("Match not found");
      if (match.userId !== ctx.user.id)
        throw new Error("Only the organizer can update this match");

      await db
        .update(arenaMatches)
        .set({
          matchType: input.matchType,
          location: input.location,
          matchDay: input.matchDay,
          matchTime: input.matchTime,
          maxPlayers: input.maxPlayers,
          notes: input.notes || null,
          teamA: input.teamA,
          teamB: input.teamB,
        })
        .where(eq(arenaMatches.id, input.matchId));

      return { success: true };
    }),
});
