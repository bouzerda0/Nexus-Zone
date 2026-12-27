import { or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import {
  arenaMatches,
  arenaMatchPlayers,
  eatsOrderItems,
  eatsOrderSessions,
  forumComments,
  forumPollOptions,
  forumPolls,
  forumPollVotes,
  forumPosts,
  habitatBookings,
  habitatListings,
  habitatPosts,
  habitatProfiles,
  habitatRequests,
  notifications,
  piscineExecutionHistory,
  piscineOutcomes,
  piscineSnapshots,
  piscineWorkspaces,
  profiles,
  projectSubjectsCache,
  pushSubscriptions,
  squadPosts,
  squadRequests,
  transitBookings,
  transitPosts,
  userCardProfiles,
  users,
} from "../../db/schema.js";

export interface RowSet {
  label: string;
  table: PgTable;
  where: SQL;
}

interface ChildRelation {
  label: string;
  table: PgTable;
  /** Condition selecting children of the given parent-ID subquery. */
  where: (parents: SQL) => SQL;
}

export interface AdminModule {
  key: string;
  label: string;
  group: "Community" | "Campus life" | "Learning" | "Profiles";
  table: PgTable;
  id: AnyPgColumn;
  /** Join condition linking a row to its owner in `users`; null for shared caches. */
  owner: SQL | null;
  title: SQL | AnyPgColumn;
  summary: SQL | AnyPgColumn;
  search: AnyPgColumn[];
  status?: { column: AnyPgColumn; values: readonly string[]; archived?: string };
  createdAt: AnyPgColumn;
  children: ChildRelation[];
}

const byUserKey = (column: AnyPgColumn) =>
  sql`${column} in ('intra:' || ${users.intraId}, 'user:' || ${users.id}, 'login:' || ${users.login})`;
const byLogin = (column: AnyPgColumn) => sql`lower(${column}) = lower(${users.login})`;
const byId = (column: AnyPgColumn) => sql`${column} = ${users.id}`;
const child = (label: string, table: PgTable, column: AnyPgColumn): ChildRelation => ({
  label,
  table,
  where: (parents) => sql`${column} in ${parents}`,
});
const pollChild = (label: string, table: PgTable, column: AnyPgColumn): ChildRelation => ({
  label,
  table,
  where: (parents) =>
    sql`${column} in (select ${forumPolls.id} from ${forumPolls} where ${forumPolls.postId} in ${parents})`,
});

export const ADMIN_MODULES: readonly AdminModule[] = [
  {
    key: "forum-posts",
    label: "Forum posts",
    group: "Community",
    table: forumPosts,
    id: forumPosts.id,
    owner: byId(forumPosts.userId),
    title: forumPosts.title,
    summary: sql`left(${forumPosts.content}, 140)`,
    search: [forumPosts.title, forumPosts.content],
    status: { column: forumPosts.type, values: ["Post", "poll", "discussion"] },
    createdAt: forumPosts.createdAt,
    children: [
      pollChild("Poll votes", forumPollVotes, forumPollVotes.pollId),
      pollChild("Poll options", forumPollOptions, forumPollOptions.pollId),
      child("Polls", forumPolls, forumPolls.postId),
      child("Forum comments", forumComments, forumComments.postId),
    ],
  },
  {
    key: "forum-comments",
    label: "Forum comments",
    group: "Community",
    table: forumComments,
    id: forumComments.id,
    owner: byId(forumComments.userId),
    title: sql`left(${forumComments.content}, 80)`,
    summary: sql`'On post #' || ${forumComments.postId}`,
    search: [forumComments.content],
    createdAt: forumComments.createdAt,
    children: [],
  },
  {
    key: "squads",
    label: "Squads",
    group: "Community",
    table: squadPosts,
    id: squadPosts.id,
    owner: byId(squadPosts.authorId),
    title: squadPosts.projectName,
    summary: sql`${squadPosts.currentMembers} || '/' || ${squadPosts.maxMembers} || ' members'`,
    search: [squadPosts.projectName, squadPosts.description],
    status: { column: squadPosts.status, values: ["open", "closed"], archived: "closed" },
    createdAt: squadPosts.createdAt,
    children: [
      child("Squad requests", squadRequests, squadRequests.postId),
      child("Notifications", notifications, notifications.postId),
    ],
  },
  {
    key: "notifications",
    label: "Notifications",
    group: "Community",
    table: notifications,
    id: notifications.id,
    owner: byId(notifications.userId),
    title: notifications.title,
    summary: sql`left(${notifications.message}, 140)`,
    search: [notifications.title, notifications.message, notifications.type],
    createdAt: notifications.createdAt,
    children: [],
  },
  {
    key: "rides",
    label: "Rides",
    group: "Campus life",
    table: transitPosts,
    id: transitPosts.id,
    owner: byId(transitPosts.userId),
    title: sql`${transitPosts.fromLocation} || ' → ' || ${transitPosts.toLocation}`,
    summary: sql`'Departs ' || to_char(${transitPosts.departureTime}, 'DD Mon YYYY HH24:MI') || ', ' || ${transitPosts.seats} || ' seats'`,
    search: [transitPosts.fromLocation, transitPosts.toLocation, transitPosts.meetingPoint],
    status: {
      column: transitPosts.status,
      values: ["open", "full", "completed", "cancelled"],
      archived: "cancelled",
    },
    createdAt: transitPosts.createdAt,
    children: [child("Ride bookings", transitBookings, transitBookings.postId)],
  },
  {
    key: "matches",
    label: "Matches",
    group: "Campus life",
    table: arenaMatches,
    id: arenaMatches.id,
    owner: byId(arenaMatches.userId),
    title: sql`initcap(${arenaMatches.matchType}::text) || ' at ' || ${arenaMatches.location}`,
    summary: sql`initcap(${arenaMatches.matchDay}::text) || ' ' || ${arenaMatches.matchTime} || ', max ' || ${arenaMatches.maxPlayers} || ' players'`,
    search: [arenaMatches.location, arenaMatches.notes],
    status: {
      column: arenaMatches.status,
      values: ["scheduled", "cancelled"],
      archived: "cancelled",
    },
    createdAt: arenaMatches.createdAt,
    children: [child("Match players", arenaMatchPlayers, arenaMatchPlayers.matchId)],
  },
  {
    key: "orders",
    label: "Food orders",
    group: "Campus life",
    table: eatsOrderSessions,
    id: eatsOrderSessions.id,
    owner: byId(eatsOrderSessions.hostId),
    title: eatsOrderSessions.restaurantName,
    summary: sql`'Closes ' || to_char(${eatsOrderSessions.closesAt}, 'DD Mon YYYY HH24:MI')`,
    search: [eatsOrderSessions.restaurantName],
    status: {
      column: eatsOrderSessions.status,
      values: ["OPEN", "LOCKED", "ARRIVED", "COMPLETED"],
      archived: "COMPLETED",
    },
    createdAt: eatsOrderSessions.createdAt,
    children: [child("Order items", eatsOrderItems, eatsOrderItems.sessionId)],
  },
  {
    key: "listings",
    label: "Housing listings",
    group: "Campus life",
    table: habitatListings,
    id: habitatListings.id,
    owner: byId(habitatListings.hostId),
    title: habitatListings.title,
    summary: sql`${habitatListings.location} || ', ' || ${habitatListings.price} || ' MAD, ' || ${habitatListings.availableSpots} || '/' || ${habitatListings.totalSpots} || ' spots left'`,
    search: [habitatListings.title, habitatListings.location, habitatListings.description],
    status: {
      column: habitatListings.status,
      values: ["AVAILABLE", "FILLED"],
      archived: "FILLED",
    },
    createdAt: habitatListings.createdAt,
    children: [child("Housing bookings", habitatBookings, habitatBookings.listingId)],
  },
  {
    key: "roommate-posts",
    label: "Roommate posts",
    group: "Campus life",
    table: habitatPosts,
    id: habitatPosts.id,
    owner: byId(habitatPosts.userId),
    title: habitatPosts.title,
    summary: sql`${habitatPosts.address} || ', ' || ${habitatPosts.rentPerPerson} || ' MAD per person'`,
    search: [habitatPosts.title, habitatPosts.address, habitatPosts.description],
    status: {
      column: habitatPosts.status,
      values: ["open", "filled", "closed"],
      archived: "closed",
    },
    createdAt: habitatPosts.createdAt,
    children: [child("Roommate requests", habitatRequests, habitatRequests.postId)],
  },
  {
    key: "roommate-profiles",
    label: "Roommate profiles",
    group: "Profiles",
    table: habitatProfiles,
    id: habitatProfiles.id,
    owner: byId(habitatProfiles.userId),
    title: sql`'Budget ' || ${habitatProfiles.maxBudget} || ' MAD'`,
    summary: sql`coalesce(left(${habitatProfiles.bio}, 140), '')`,
    search: [habitatProfiles.bio],
    createdAt: habitatProfiles.createdAt,
    children: [],
  },
  {
    key: "card-profiles",
    label: "Card profiles",
    group: "Profiles",
    table: userCardProfiles,
    id: userCardProfiles.userLogin,
    owner: byLogin(userCardProfiles.userLogin),
    title: sql`coalesce(${userCardProfiles.headline}, ${userCardProfiles.userLogin})`,
    summary: sql`coalesce(${userCardProfiles.bio}, '')`,
    search: [userCardProfiles.userLogin, userCardProfiles.headline, userCardProfiles.bio],
    createdAt: userCardProfiles.updatedAt,
    children: [],
  },
  {
    key: "piscine-workspaces",
    label: "Piscine workspaces",
    group: "Learning",
    table: piscineWorkspaces,
    id: piscineWorkspaces.id,
    owner: byUserKey(piscineWorkspaces.userKey),
    title: piscineWorkspaces.exerciseSlug,
    summary: piscineWorkspaces.trackKey,
    search: [piscineWorkspaces.exerciseSlug, piscineWorkspaces.trackKey],
    createdAt: piscineWorkspaces.updatedAt,
    children: [],
  },
  {
    key: "piscine-runs",
    label: "Piscine runs",
    group: "Learning",
    table: piscineExecutionHistory,
    id: piscineExecutionHistory.id,
    owner: byUserKey(piscineExecutionHistory.userKey),
    title: piscineExecutionHistory.exerciseSlug,
    summary: sql`${piscineExecutionHistory.status} || ', ' || ${piscineExecutionHistory.passedCount} || '/' || ${piscineExecutionHistory.totalCount} || ' passed'`,
    search: [piscineExecutionHistory.exerciseSlug, piscineExecutionHistory.status],
    createdAt: piscineExecutionHistory.createdAt,
    children: [],
  },
  {
    key: "project-subjects",
    label: "Project subject cache",
    group: "Learning",
    table: projectSubjectsCache,
    id: projectSubjectsCache.slug,
    owner: null,
    title: projectSubjectsCache.slug,
    summary: projectSubjectsCache.sourceUrl,
    search: [projectSubjectsCache.slug],
    createdAt: projectSubjectsCache.fetchedAt,
    children: [],
  },
];

export function findAdminModule(key: string): AdminModule | undefined {
  return ADMIN_MODULES.find((m) => m.key === key);
}

/** Rows a user created inside other people's content, or that describe the user. */
const USER_LINKS: ReadonlyArray<{ label: string; table: PgTable; owner: SQL }> = [
  { label: "Poll votes", table: forumPollVotes, owner: byId(forumPollVotes.userId) },
  { label: "Ride bookings", table: transitBookings, owner: byId(transitBookings.userId) },
  { label: "Match players", table: arenaMatchPlayers, owner: byId(arenaMatchPlayers.userId) },
  { label: "Order items", table: eatsOrderItems, owner: byId(eatsOrderItems.userId) },
  { label: "Housing bookings", table: habitatBookings, owner: byId(habitatBookings.userId) },
  { label: "Roommate requests", table: habitatRequests, owner: byId(habitatRequests.userId) },
  { label: "Squad requests", table: squadRequests, owner: byId(squadRequests.applicantId) },
  { label: "Push subscriptions", table: pushSubscriptions, owner: byId(pushSubscriptions.userId) },
  { label: "Profiles", table: profiles, owner: byId(profiles.userId) },
  { label: "Piscine outcomes", table: piscineOutcomes, owner: byLogin(piscineOutcomes.userLogin) },
  { label: "Piscine snapshots", table: piscineSnapshots, owner: byLogin(piscineSnapshots.userLogin) },
];

const ownedBy = (owner: SQL, userId: number) =>
  sql`exists (select 1 from ${users} where ${users.id} = ${userId} and ${owner})`;

/** Dependent rows of the selected parents, ordered so they can be deleted in sequence. */
export function dependentRows(module: AdminModule, parentWhere: SQL): RowSet[] {
  const parents = sql`(select ${module.id} from ${module.table} where ${parentWhere})`;
  return module.children.map(({ label, table, where }) => ({ label, table, where: where(parents) }));
}

/** Every row removed with a user, one entry per table, children before parents. */
export function userRows(userId: number): RowSet[] {
  const merged = new Map<string, RowSet>();
  const add = (row: RowSet) => {
    const existing = merged.get(row.label);
    merged.set(row.label, existing ? { ...existing, where: or(existing.where, row.where)! } : row);
  };
  const owned = ADMIN_MODULES.flatMap((module) =>
    module.owner ? [{ module, where: ownedBy(module.owner, userId) }] : []
  );
  for (const { module, where } of owned) dependentRows(module, where).forEach(add);
  for (const { label, table, owner } of USER_LINKS) add({ label, table, where: ownedBy(owner, userId) });
  for (const { module, where } of owned) add({ label: module.label, table: module.table, where });
  return [...merged.values()];
}
