import { sql, type SQL } from "drizzle-orm";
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
  habitatRequests,
  squadPosts,
  transitBookings,
  transitPosts,
} from "../../db/schema.js";

export interface HygieneCheck {
  key: string;
  label: string;
  description: string;
  table: PgTable;
  where: SQL;
  /** delete: orphaned rows nothing can reach; status: close out; review: no automatic fix. */
  fix: { type: "delete" } | { type: "status"; column: AnyPgColumn; value: string } | { type: "review"; module: string };
}

const utcNow = sql.raw("(now() at time zone 'utc')");
const orphan = (
  key: string,
  label: string,
  table: PgTable,
  column: AnyPgColumn,
  parent: PgTable,
  parentId: AnyPgColumn
): HygieneCheck => ({
  key,
  label,
  description: "The parent record was deleted, so these rows are unreachable.",
  table,
  where: sql`not exists (select 1 from ${parent} where ${parentId} = ${column})`,
  fix: { type: "delete" },
});

export const HYGIENE_CHECKS: readonly HygieneCheck[] = [
  {
    key: "departed-rides",
    label: "Departed rides still open",
    description: "Departure time has passed. Fix marks them completed.",
    table: transitPosts,
    where: sql`${transitPosts.status} in ('open', 'full') and ${transitPosts.departureTime} < ${utcNow}`,
    fix: { type: "status", column: transitPosts.status, value: "completed" },
  },
  {
    key: "overdue-orders",
    label: "Food orders never completed",
    description: "Closed for ordering over 12 hours ago. Fix marks them completed.",
    table: eatsOrderSessions,
    where: sql`${eatsOrderSessions.status} <> 'COMPLETED' and ${eatsOrderSessions.closesAt} < ${utcNow} - interval '12 hours'`,
    fix: { type: "status", column: eatsOrderSessions.status, value: "COMPLETED" },
  },
  {
    key: "idle-squads",
    label: "Squads open for over 60 days",
    description: "Probably abandoned. Fix closes them to new requests.",
    table: squadPosts,
    where: sql`${squadPosts.status} = 'open' and ${squadPosts.createdAt} < ${utcNow} - interval '60 days'`,
    fix: { type: "status", column: squadPosts.status, value: "closed" },
  },
  {
    key: "past-matches",
    label: "Past matches still scheduled",
    description: "Already hidden from students. Review them, since they may have been played.",
    table: arenaMatches,
    where: sql`${arenaMatches.status} = 'scheduled' and ${arenaMatches.createdAt} < ${utcNow} - interval '8 days'`,
    fix: { type: "review", module: "matches" },
  },
  orphan("orphan-ride-bookings", "Bookings for deleted rides", transitBookings, transitBookings.postId, transitPosts, transitPosts.id),
  orphan("orphan-match-players", "Players in deleted matches", arenaMatchPlayers, arenaMatchPlayers.matchId, arenaMatches, arenaMatches.id),
  orphan("orphan-order-items", "Items in deleted orders", eatsOrderItems, eatsOrderItems.sessionId, eatsOrderSessions, eatsOrderSessions.id),
  orphan("orphan-housing-bookings", "Bookings for deleted listings", habitatBookings, habitatBookings.listingId, habitatListings, habitatListings.id),
  orphan("orphan-roommate-requests", "Requests for deleted roommate posts", habitatRequests, habitatRequests.postId, habitatPosts, habitatPosts.id),
  orphan("orphan-comments", "Comments on deleted posts", forumComments, forumComments.postId, forumPosts, forumPosts.id),
  orphan("orphan-poll-votes", "Votes in deleted polls", forumPollVotes, forumPollVotes.pollId, forumPolls, forumPolls.id),
  orphan("orphan-poll-options", "Options of deleted polls", forumPollOptions, forumPollOptions.pollId, forumPolls, forumPolls.id),
  orphan("orphan-polls", "Polls on deleted posts", forumPolls, forumPolls.postId, forumPosts, forumPosts.id),
];
