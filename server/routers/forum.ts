import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery, rateLimitedAuthedMutation } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { publicUserColumns } from "../lib/public-user.js";
import {
  forumPosts,
  forumComments,
  forumPolls,
  forumPollOptions,
  forumPollVotes,
  users,
  transitPosts,
} from "../../db/schema.js";
import { eq, and, desc, sql, inArray } from "drizzle-orm";

export const forumRouter = createRouter({
  list: authedQuery
    .input(
      z
        .object({
          type: z.enum(["Post", "poll", "discussion"]).optional(),
          sort: z.enum(["newest", "popular"]).default("newest"),
          postType: z.enum(["DEFAULT", "EVENT"]).optional(),
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      const db = getDb();
      const conditions = [];

      if (input?.type) {
        conditions.push(eq(forumPosts.type, input.type));
      }
      if (input?.postType) {
        conditions.push(eq(forumPosts.postType, input.postType));
      }

      const where = conditions.length > 0 ? and(...conditions) : undefined;

      const posts = where
        ? await db.select().from(forumPosts).where(where).orderBy(input?.sort === "popular" ? desc(sql`count_comments`) : desc(forumPosts.createdAt))
        : await db.select().from(forumPosts).orderBy(input?.sort === "popular" ? desc(sql`count_comments`) : desc(forumPosts.createdAt));

      if (posts.length === 0) return [];

      const postIds = posts.map((p) => p.id);
      const postUserIds = [...new Set(posts.map((p) => p.userId))];

      const postUsers = postUserIds.length > 0
        ? await db.select(publicUserColumns).from(users).where(inArray(users.id, postUserIds))
        : [];

      const comments = postIds.length > 0
        ? await db.select().from(forumComments).where(inArray(forumComments.postId, postIds))
        : [];

      const commentUserIds = [...new Set(comments.map((c) => c.userId))];
      const commentUsers = commentUserIds.length > 0
        ? await db.select(publicUserColumns).from(users).where(inArray(users.id, commentUserIds))
        : [];

      const polls = postIds.length > 0
        ? await db.select().from(forumPolls).where(inArray(forumPolls.postId, postIds))
        : [];

      const pollIds = polls.map((p) => p.id);

      const pollOptions = pollIds.length > 0
        ? await db.select().from(forumPollOptions).where(inArray(forumPollOptions.pollId, pollIds))
        : [];

      const pollVotes = pollIds.length > 0
        ? await db.select().from(forumPollVotes).where(inArray(forumPollVotes.pollId, pollIds))
        : [];

      const userMap = new Map(postUsers.concat(commentUsers).map((u) => [u.id, u]));

      return posts.map((post) => {
        const postUser = userMap.get(post.userId);
        const postComments = comments
          .filter((c) => c.postId === post.id)
          .map((c) => {
            const cUser = userMap.get(c.userId);
            return {
              ...c,
              user: cUser ? { ...cUser, avatarUrl: cUser.avatarUrl || null } : null,
            };
          });

        const postPoll = polls.find((p) => p.postId === post.id);

        let formattedPoll = null;
        if (postPoll) {
          const optionsForPoll = pollOptions.filter((o) => o.pollId === postPoll.id);
          const votesForPoll = pollVotes.filter((v) => v.pollId === postPoll.id);

          const hasVoted = votesForPoll.some((v) => v.userId === ctx.user.id);
          const totalVotes = votesForPoll.length;

          formattedPoll = {
            ...postPoll,
            hasVoted,
            totalVotes,
            options: optionsForPoll.map((opt) => {
              const optVotes = votesForPoll.filter((v) => v.optionId === opt.id);
              return {
                ...opt,
                votes: optVotes,
                voteCount: optVotes.length,
              };
            }),
          };
        }

        return {
          ...post,
          user: postUser ? { ...postUser, avatarUrl: postUser.avatarUrl || null } : null,
          comments: postComments,
          _count: { comments: postComments.length },
          poll: formattedPoll,
        };
      });
    }),

  getById: authedQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const db = getDb();
      const [post] = await db.select().from(forumPosts).where(eq(forumPosts.id, input.id));
      if (!post) throw new Error("Post not found");

      const [postUser] = await db.select(publicUserColumns).from(users).where(eq(users.id, post.userId));

      const comments = await db.select().from(forumComments).where(eq(forumComments.postId, post.id));
      const commentUserIds = [...new Set(comments.map((c) => c.userId))];
      const commentUsers = commentUserIds.length > 0
        ? await db.select(publicUserColumns).from(users).where(inArray(users.id, commentUserIds))
        : [];

      const [postPoll] = await db.select().from(forumPolls).where(eq(forumPolls.postId, post.id));

      let pollOptions: any[] = [];
      let pollVotes: any[] = [];

      if (postPoll) {
        pollOptions = await db.select().from(forumPollOptions).where(eq(forumPollOptions.pollId, postPoll.id));
        pollVotes = await db.select().from(forumPollVotes).where(eq(forumPollVotes.pollId, postPoll.id));
      }

      const userMap = new Map(commentUsers.map((u) => [u.id, u]));

      const postComments = comments.map((c) => {
        const cUser = userMap.get(c.userId);
        return {
          ...c,
          user: cUser ? { ...cUser, avatarUrl: cUser.avatarUrl || null } : null,
        };
      });

      let formattedPoll = null;
      if (postPoll) {
        const hasVoted = pollVotes.some((v) => v.userId === ctx.user.id);
        const totalVotes = pollVotes.length;

        formattedPoll = {
          ...postPoll,
          hasVoted,
          totalVotes,
          options: pollOptions.map((opt) => {
            const optVotes = pollVotes.filter((v) => v.optionId === opt.id);
            return {
              ...opt,
              votes: optVotes,
              voteCount: optVotes.length,
            };
          }),
        };
      }

      return {
        ...post,
        user: postUser ? { ...postUser, avatarUrl: postUser.avatarUrl || null } : null,
        comments: postComments,
        _count: { comments: postComments.length },
        poll: formattedPoll,
      };
    }),

  create: rateLimitedAuthedMutation
    .input(
      z.object({
        title: z.string().min(1),
        content: z.string().min(1),
        type: z.enum(["Post", "poll", "discussion"]),
        imageUrl: z.string().optional(),
        postType: z.enum(["DEFAULT", "EVENT"]).default("DEFAULT").optional(),
        eventDate: z.string().optional(),
        eventLocation: z.string().optional(),
        originalLink: z.string().optional(),
        poll: z
          .object({
            question: z.string().min(1),
            options: z.array(z.string().min(1)).min(2),
          })
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      return db.transaction(async (tx) => {
        const [inserted] = await tx.insert(forumPosts).values({
          userId: ctx.user.id,
          title: input.title,
          content: input.content,
          type: input.type,
          imageUrl: input.imageUrl || null,
          postType: input.postType || "DEFAULT",
          eventDate: input.eventDate ? new Date(input.eventDate) : null,
          eventLocation: input.eventLocation || null,
          originalLink: input.originalLink || null,
        }).returning({ id: forumPosts.id });

        const postId = inserted.id;

        if (input.type === "poll" && input.poll && postId > 0) {
          const [pollInserted] = await tx.insert(forumPolls).values({
            postId,
            question: input.poll.question,
          }).returning({ id: forumPolls.id });

          const pollId = pollInserted.id;

          if (pollId > 0) {
            for (const optionText of input.poll.options) {
              await tx.insert(forumPollOptions).values({
                pollId,
                optionText,
              });
            }
          }
        }

        return { id: postId };
      });
    }),

  comment: rateLimitedAuthedMutation
    .input(
      z.object({
        postId: z.number(),
        content: z.string().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const [comment] = await db.insert(forumComments).values({
        postId: input.postId,
        userId: ctx.user.id,
        content: input.content,
      }).returning();

      let commentUser = null;
      if (comment) {
        const [u] = await db.select(publicUserColumns).from(users).where(eq(users.id, comment.userId));
        commentUser = u;
      }

      return comment ? { ...comment, user: commentUser ? { ...commentUser, avatarUrl: commentUser.avatarUrl || null } : null } : null;
    }),

  votePoll: authedQuery
    .input(
      z.object({
        pollId: z.number(),
        optionId: z.number(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const existing = await db
        .select()
        .from(forumPollVotes)
        .where(
          and(
            eq(forumPollVotes.pollId, input.pollId),
            eq(forumPollVotes.userId, ctx.user.id)
          )
        );

      if (existing.length > 0) {
        if (existing[0].optionId !== input.optionId) {
          await db
            .update(forumPollVotes)
            .set({ optionId: input.optionId })
            .where(
              and(
                eq(forumPollVotes.pollId, input.pollId),
                eq(forumPollVotes.userId, ctx.user.id)
              )
            );
        }
      } else {
        await db.insert(forumPollVotes).values({
          pollId: input.pollId,
          optionId: input.optionId,
          userId: ctx.user.id,
        });
      }

      const options = await db.select().from(forumPollOptions).where(eq(forumPollOptions.pollId, input.pollId));
      const optionIds = options.map(o => o.id);

      const votes = optionIds.length > 0
        ? await db.select().from(forumPollVotes).where(inArray(forumPollVotes.optionId, optionIds))
        : [];

      const optionsWithVotes = options.map((opt) => ({
        ...opt,
        votes: votes.filter((v) => v.optionId === opt.id),
      }));

      const totalVotes = optionsWithVotes.reduce((sum, opt) => sum + opt.votes.length, 0);

      return {
        success: true,
        options: optionsWithVotes.map((opt) => ({
          id: opt.id,
          voteCount: opt.votes.length,
          percentage:
            totalVotes > 0 ? Math.round((opt.votes.length / totalVotes) * 100) : 0,
        })),
        totalVotes,
      };
    }),

  removeVote: authedQuery
    .input(z.object({ pollId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      await db
        .delete(forumPollVotes)
        .where(
          and(
            eq(forumPollVotes.pollId, input.pollId),
            eq(forumPollVotes.userId, ctx.user.id)
          )
        );

      return { success: true };
    }),

  // ─── Update a forum post ──────────────────────────────────────────
  update: authedQuery
    .input(
      z.object({
        id: z.number(),
        title: z.string().min(1).optional(),
        content: z.string().min(1).optional(),
        imageUrl: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const [post] = await db.select().from(forumPosts).where(eq(forumPosts.id, input.id));
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Post not found" });
      if (post.userId !== ctx.user.id)
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Only the author can edit this post" });

      const updateData: Record<string, any> = {};
      if (input.title !== undefined) updateData.title = input.title;
      if (input.content !== undefined) updateData.content = input.content;
      if (input.imageUrl !== undefined) updateData.imageUrl = input.imageUrl || null;

      await db.update(forumPosts).set(updateData).where(eq(forumPosts.id, input.id));

      return { success: true, message: "Post updated" };
    }),

  updatePost: authedQuery
    .input(
      z.object({
        id: z.number(),
        title: z.string().min(1).optional(),
        content: z.string().min(1).optional(),
        imageUrl: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const [post] = await db.select().from(forumPosts).where(eq(forumPosts.id, input.id));
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Post not found" });
      if (post.userId !== ctx.user.id)
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Only the author can edit this post" });

      const updateData: Record<string, any> = {};
      if (input.title !== undefined) updateData.title = input.title;
      if (input.content !== undefined) updateData.content = input.content;
      if (input.imageUrl !== undefined) updateData.imageUrl = input.imageUrl || null;

      await db.update(forumPosts).set(updateData).where(eq(forumPosts.id, input.id));

      return { success: true, message: "Post updated" };
    }),

  delete: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();

      const [post] = await db.select().from(forumPosts).where(eq(forumPosts.id, input.id));
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Post not found" });
      if (post.userId !== ctx.user.id)
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the author can delete this post" });

      await db.transaction(async (tx) => {
        // Delete comments
        await tx.delete(forumComments).where(eq(forumComments.postId, input.id));

        // Delete poll dependencies if it's a poll
        const [poll] = await tx.select().from(forumPolls).where(eq(forumPolls.postId, input.id));
        if (poll) {
          await tx.delete(forumPollVotes).where(eq(forumPollVotes.pollId, poll.id));
          await tx.delete(forumPollOptions).where(eq(forumPollOptions.pollId, poll.id));
          await tx.delete(forumPolls).where(eq(forumPolls.postId, input.id));
        }

        // Delete the post
        await tx.delete(forumPosts).where(eq(forumPosts.id, input.id));
      });

      return { success: true, message: "Post deleted" };
    }),

  getUserPosts: authedQuery
    .input(z.object({ userId: z.number() }))
    .query(async ({ input }) => {
      const db = getDb();

      // 1. Fetch Forum Posts
      const fPosts = await db
        .select()
        .from(forumPosts)
        .where(eq(forumPosts.userId, input.userId))
        .orderBy(desc(forumPosts.createdAt))
        .limit(10);

      // 2. Fetch Transit Posts
      const tPosts = await db
        .select()
        .from(transitPosts)
        .where(eq(transitPosts.userId, input.userId))
        .orderBy(desc(transitPosts.createdAt))
        .limit(10);

      const combined: any[] = [];

      fPosts.forEach((post) => {
        combined.push({
          id: post.id,
          module: "Forum",
          title: post.title,
          content: post.content,
          createdAt: post.createdAt,
        });
      });

      tPosts.forEach((post) => {
        combined.push({
          id: post.id,
          module: "Transit",
          title: `Ride to ${post.toLocation} (${post.direction === "aller" ? "Going" : "Return"})`,
          content: `Traveling from ${post.fromLocation} to ${post.toLocation}. Meeting at ${post.meetingPoint}. ${post.notes || ""}`,
          createdAt: post.createdAt,
        });
      });

      // Sort by createdAt descending and limit to 10
      combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      return combined.slice(0, 10);
    }),
});
