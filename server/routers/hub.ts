import { createRouter, authedQuery } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { forumPosts, users, arenaMatches, transitPosts, eatsOrderSessions, forumPolls, forumPollOptions, forumPollVotes } from "../../db/schema.js";
import { eq, desc, inArray, or } from "drizzle-orm";

export const hubRouter = createRouter({
  activityFeed: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    
    // 1. Fetch Forum Posts (Only Polls and Events)
    const fPosts = await db
      .select()
      .from(forumPosts)
      .where(or(eq(forumPosts.postType, "EVENT"), eq(forumPosts.type, "poll")))
      .orderBy(desc(forumPosts.createdAt))
      .limit(30);

    // 2. Fetch Matches
    const matches = await db
      .select()
      .from(arenaMatches)
      .orderBy(desc(arenaMatches.createdAt))
      .limit(30);

    // 3. Fetch Transit
    const transit = await db
      .select()
      .from(transitPosts)
      .orderBy(desc(transitPosts.createdAt))
      .limit(30);

    // 4. Fetch Eats
    const eats = await db
      .select()
      .from(eatsOrderSessions)
      .orderBy(desc(eatsOrderSessions.createdAt))
      .limit(30);

    const userIds = new Set<number>();
    const combined: any[] = [];

    fPosts.forEach((p) => {
      userIds.add(p.userId);
      combined.push({ ...p, feedType: p.postType === "EVENT" ? "EVENT" : "FORUM" });
    });

    matches.forEach((m) => {
      userIds.add(m.userId);
      combined.push({ ...m, feedType: "MATCH" });
    });

    transit.forEach((t) => {
      userIds.add(t.userId);
      combined.push({ ...t, feedType: "TRANSIT" });
    });

    eats.forEach((e) => {
      userIds.add(e.hostId);
      // normalize hostId to userId for easier mapping on frontend
      combined.push({ ...e, feedType: "EATS", userId: e.hostId });
    });

    // Sort combined by createdAt descending
    combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    // Only take top 40 for the feed
    const topFeed = combined.slice(0, 40);

    // Fetch users for the items in the top feed
    const finalUserIds = [...new Set(topFeed.map((i) => i.userId))];

    const feedUsers = finalUserIds.length > 0
      ? await db.select().from(users).where(inArray(users.id, finalUserIds))
      : [];

    const userMap = new Map(feedUsers.map((u) => [u.id, u]));

    // Fetch poll data for any FORUM items that are polls
    const pollPostIds = topFeed.filter(i => i.feedType === "FORUM" && i.type === "poll").map(i => i.id);
    
    let polls: any[] = [];
    let pollOptions: any[] = [];
    let pollVotes: any[] = [];

    if (pollPostIds.length > 0) {
      polls = await db.select().from(forumPolls).where(inArray(forumPolls.postId, pollPostIds));
      const pollIds = polls.map(p => p.id);
      
      if (pollIds.length > 0) {
        pollOptions = await db.select().from(forumPollOptions).where(inArray(forumPollOptions.pollId, pollIds));
        pollVotes = await db.select().from(forumPollVotes).where(inArray(forumPollVotes.pollId, pollIds));
      }
    }

    return topFeed.map((item) => {
      const u = userMap.get(item.userId);
      let formattedPoll = null;

      if (item.feedType === "FORUM" && item.type === "poll") {
        const postPoll = polls.find(p => p.postId === item.id);
        if (postPoll) {
          const optionsForPoll = pollOptions.filter(o => o.pollId === postPoll.id);
          const votesForPoll = pollVotes.filter(v => v.pollId === postPoll.id);
          const hasVoted = votesForPoll.some(v => v.userId === ctx.user.id);
          const totalVotes = votesForPoll.length;

          formattedPoll = {
            ...postPoll,
            hasVoted,
            totalVotes,
            options: optionsForPoll.map(opt => {
              const optVotes = votesForPoll.filter(v => v.optionId === opt.id);
              return {
                ...opt,
                votes: optVotes,
                voteCount: optVotes.length,
              };
            }),
          };
        }
      }

      return {
        ...item,
        user: u ? { ...(u as any), avatarUrl: (u as { avatarUrl: string }).avatarUrl || null } : null,
        poll: formattedPoll,
      };
    });
  }),
});
