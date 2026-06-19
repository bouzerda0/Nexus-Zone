 
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { motion, AnimatePresence } from "framer-motion";
import { MessageCircle, Send, Pencil, Trash } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { useAuth } from "@/hooks/useAuth";

export function PostCard({ post, onError }: { post: any; onError?: (msg: string) => void }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(post.title || "");
  const [editContent, setEditContent] = useState(post.content || "");
  const { user } = useAuth();
  const utils = trpc.useUtils();

  const isOwner = user && post.userId === user.id;

  const updateMutation = trpc.forum.updatePost.useMutation({
    onSuccess: () => {
      utils.forum.invalidate();
      setIsEditing(false);
    },
    onError: (err) => { if (onError) onError(err.message); },
  });
  const deleteMutation = trpc.forum.delete.useMutation({
    onSuccess: () => {
      utils.forum.invalidate();
    },
    onError: (err) => { if (onError) onError(err.message); },
  });

  const commentMutation = trpc.forum.comment.useMutation({
    onSuccess: () => {
      utils.forum.invalidate();
      setCommentText("");
    },
    onError: (err) => {
      if (onError) onError(err.message);
    },
  });

  const voteMutation = trpc.forum.votePoll.useMutation({
    onSuccess: () => {
      utils.forum.invalidate();
      utils.hub.activityFeed.invalidate();
    },
    onError: (err) => {
      if (onError) onError(err.message);
    },
  });

  const removeVoteMutation = trpc.forum.removeVote.useMutation({
    onSuccess: () => {
      utils.forum.invalidate();
      utils.hub.activityFeed.invalidate();
    },
    onError: (err) => {
      if (onError) onError(err.message);
    },
  });

  const navigate = useNavigate();

  const handleCardClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('a') || target.closest('input') || target.closest('textarea')) {
      return;
    }
    
    if (post.originalLink) {
      window.open(post.originalLink, '_blank');
    } else {
      navigate(`/forum/${post.id}`);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      onClick={handleCardClick}
      className="bg-white/60 dark:bg-slate-900/40 backdrop-blur-xl border border-slate-200 dark:border-white/5 shadow-lg dark:shadow-2xl rounded-2xl overflow-hidden transition-all hover:border-slate-300 dark:hover:border-white/10 p-6 cursor-pointer"
    >
      {/* Author header */}
      <div className="flex items-center gap-3 mb-3">
        <Link to={`/profile/${post.user?.login}`} className="no-underline flex-shrink-0 group/avatar">
          {post.user?.avatarUrl ? (
            <div className="w-10 h-10 rounded-full overflow-hidden border border-slate-200 dark:border-slate-700 group-hover/avatar:ring-2 group-hover/avatar:ring-purple-500/40 transition-all">
              <img src={post.user.avatarUrl} alt={post.user.login || "Avatar"} className="w-full h-full object-cover" />
            </div>
          ) : (
            <div className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-lg bg-purple-500/10 dark:bg-purple-500/20 text-purple-600 dark:text-purple-400 border border-purple-500/20 dark:border-slate-700/50 group-hover/avatar:ring-2 group-hover/avatar:ring-purple-500/40 transition-all">
              {post.user?.login?.[0]?.toUpperCase() || "?"}
            </div>
          )}
        </Link>
        <div>
          <Link to={`/profile/${post.user?.login}`} className="no-underline">
            <div className="text-slate-900 dark:text-slate-100 font-semibold text-sm hover:text-purple-600 dark:hover:text-purple-400 transition-colors">{post.user?.login || "Anonymous"}</div>
          </Link>
          <div className="text-slate-500 dark:text-slate-400 text-xs">
            @{post.user?.email?.split("@")[0] || "user"} · {formatDistanceToNow(new Date(post.createdAt), { addSuffix: true })}
          </div>
        </div>
        {isOwner && (
          <div className="flex items-center gap-1 ml-auto">
            <button
              onClick={() => {
                setIsEditing(true);
                setEditTitle(post.title || "");
                setEditContent(post.content || "");
              }}
              className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700/50 transition-colors"
              title="Edit post"
            >
              <Pencil className="h-4 w-4 text-slate-500 dark:text-slate-400 hover:text-orange-500 transition-colors cursor-pointer" />
            </button>
            <button
              onClick={() => {
                if (window.confirm("Are you sure you want to delete this post?")) {
                  deleteMutation.mutate({ id: post.id });
                }
              }}
              disabled={deleteMutation.isPending}
              className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700/50 transition-colors disabled:opacity-50"
              title="Delete post"
            >
              <Trash className="h-4 w-4 text-red-500 transition-colors cursor-pointer" />
            </button>
          </div>
        )}
        <span
          className={`px-3 py-1 rounded-full text-xs font-semibold tracking-wide border ${
            post.type === "poll"
              ? "bg-teal-500/10 text-teal-400 border-teal-500/20"
              : post.type === "Post"
                ? "bg-purple-500/10 text-purple-400 border-purple-500/20"
                : "bg-indigo-500/10 text-indigo-400 border-indigo-500/20"
          }`}
        >
          {post.type === "Post" ? "Post" : post.type === "poll" ? "Poll" : "Discussion"}
        </span>
      </div>

      {/* Content */}
      {isEditing ? (
        <div className="flex flex-col gap-3 my-3 p-4 rounded-xl bg-slate-100/50 dark:bg-slate-800/30 border border-slate-200 dark:border-white/5">
          <div>
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
              Title
            </label>
            <input
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="w-full text-base font-bold rounded-lg px-3 py-2 bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/50 transition-colors"
              placeholder="Title"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
              Content
            </label>
            <textarea
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              className="w-full text-sm rounded-lg px-3 py-2 bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/50 transition-colors min-h-[120px] resize-y"
              placeholder="What's on your mind?"
            />
          </div>
          <div className="flex gap-2 justify-end mt-1">
            <button
              onClick={() => setIsEditing(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={() => {
                if (!editTitle.trim() || !editContent.trim()) return;
                updateMutation.mutate({
                  id: post.id,
                  title: editTitle.trim(),
                  content: editContent.trim(),
                });
              }}
              disabled={updateMutation.isPending || !editTitle.trim() || !editContent.trim()}
              className="px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              style={{ background: "#A29BFE", color: "#0A0A0F" }}
            >
              {updateMutation.isPending ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <h3 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight mt-2 mb-2">{post.title}</h3>
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed mt-2 text-[15px] mb-3">{post.content}</p>

          {/* Post image */}
          {post.imageUrl && (
            <div className="mt-4 w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700/50 bg-slate-100 dark:bg-slate-800/20">
              <img src={post.imageUrl} alt="Post image" className="w-full max-h-[500px] object-contain" loading="lazy" />
            </div>
          )}

          {/* Poll widget */}
          {post.type === "poll" && post.poll && (
            <div className="mb-4 p-5 rounded-2xl bg-white/50 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-800/80 backdrop-blur-md">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 mb-4">{post.poll.question}</p>
              <div className="flex flex-col gap-3">
                {(() => {
                  const maxVotes = Math.max(...post.poll.options.map((o: any) => o.voteCount || 0));
                  return post.poll.options.map((option: any) => {
                    const percentage = post.poll!.totalVotes > 0
                      ? Math.round((option.voteCount / post.poll!.totalVotes) * 100) : 0;
                    const isHighest = post.poll!.hasVoted && option.voteCount === maxVotes && maxVotes > 0;
                    const isMyVote = option.votes?.some((v: any) => v.userId === user?.id);
                    return (
                      <button key={option.id}
                        onClick={() => {
                          if (!isMyVote) {
                            voteMutation.mutate({ pollId: post.poll!.id, optionId: option.id });
                          }
                        }}
                        disabled={voteMutation.isPending}
                        className={`relative overflow-hidden rounded-xl border text-left transition-all duration-300 w-full disabled:cursor-default ${
                          post.poll!.hasVoted
                            ? isMyVote
                              ? "border-teal-500 bg-teal-500/5 dark:bg-slate-900/40 shadow-sm dark:shadow-[0_0_12px_rgba(20,184,166,0.05)] cursor-default"
                              : isHighest
                                ? "border-teal-500/40 bg-teal-500/5 dark:bg-slate-900/30"
                                : "border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-slate-950/20 opacity-75 hover:border-slate-400 dark:hover:border-slate-700/60 hover:opacity-100 cursor-pointer"
                            : "border-slate-300 dark:border-slate-700/60 bg-white dark:bg-slate-900/40 hover:border-slate-400 dark:hover:border-slate-500/60 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer active:scale-[0.99]"
                        }`}
                      >
                        {post.poll!.hasVoted && (
                          <div
                            className={`absolute top-0 left-0 h-full transition-all duration-500 ease-out border-r ${
                              isHighest
                                ? "bg-gradient-to-r from-teal-500/20 to-emerald-500/20 border-teal-400/20"
                                : "bg-slate-200/50 dark:bg-slate-800/30 border-slate-300/50 dark:border-slate-700/10"
                            }`}
                            style={{ width: `${percentage}%` }}
                          />
                        )}
                        <div className="relative z-10 p-4 flex justify-between items-center w-full">
                          <span className={`font-medium transition-colors flex items-center gap-2 ${
                            isMyVote ? "text-teal-600 dark:text-teal-300 font-bold" : isHighest ? "text-teal-600 dark:text-teal-300 font-semibold" : "text-slate-700 dark:text-slate-200"
                          }`}>
                            {option.optionText}
                            {isMyVote && <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-500/10 dark:bg-teal-500/20 text-teal-600 dark:text-teal-400 font-semibold">My Vote</span>}
                          </span>
                          {post.poll!.hasVoted && (
                            <span className={`text-sm font-semibold ${
                              isMyVote || isHighest ? "text-teal-500 dark:text-teal-400" : "text-slate-500 dark:text-slate-400"
                            }`}>{percentage}%</span>
                          )}
                        </div>
                      </button>
                    );
                  });
                })()}
              </div>
              <div className="flex items-center justify-between mt-3 text-xs text-slate-500/80 dark:text-slate-400/80 px-1">
                <span>
                  {post.poll.totalVotes} vote{post.poll.totalVotes !== 1 ? "s" : ""}
                </span>
                <span>
                  {post.poll.hasVoted ? (
                    <span className="flex items-center gap-2">
                      ✓ Voted
                      <button 
                        onClick={() => removeVoteMutation.mutate({ pollId: post.poll!.id })}
                        disabled={removeVoteMutation.isPending}
                        className="ml-1 text-red-500 hover:text-red-600 dark:text-red-400 dark:hover:text-red-300 font-semibold underline transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        Remove vote
                      </button>
                    </span>
                  ) : "Click an option to vote"}
                </span>
              </div>
            </div>
          )}
        </>
      )}

      {/* Actions */}
      <div className="flex items-center gap-4 border-t border-slate-200 dark:border-slate-700/50 mt-4 pt-4">
        <button onClick={() => setIsExpanded(!isExpanded)}
          className="flex items-center gap-2 text-slate-500 dark:text-slate-400 hover:text-indigo-500 dark:hover:text-indigo-400 transition-colors cursor-pointer text-sm font-medium"
        >
          <MessageCircle size={16} />
          <span>{post._count?.comments || 0} comment{post._count?.comments !== 1 ? "s" : ""}</span>
        </button>
      </div>

      {/* Comments section */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800/80">
              {/* Comment input */}
              <div className="flex gap-2 mb-4">
                <input type="text" value={commentText} onChange={(e) => setCommentText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && commentText.trim()) {
                      commentMutation.mutate({ postId: post.id, content: commentText.trim() });
                    }
                  }}
                  className="flex-1 h-9 rounded-lg px-3 text-sm text-foreground outline-none"
                  style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
                  placeholder="Add a comment..." />
                <button onClick={() => {
                  if (commentText.trim()) commentMutation.mutate({ postId: post.id, content: commentText.trim() });
                }} disabled={!commentText.trim() || commentMutation.isPending}
                  className="h-9 px-3 rounded-lg transition-all disabled:opacity-40"
                  style={{ background: "#A29BFE", color: "#0A0A0F" }}>
                  <Send size={14} />
                </button>
              </div>
              {/* Comments list */}
              <div className="flex flex-col gap-3">
                {post.comments?.map((comment: any) => (
                  <div key={comment.id} className="flex gap-2">
                    <Link to={`/profile/${comment.user?.login}`} className="no-underline flex-shrink-0 group/cavatar">
                      {comment.user?.avatarUrl ? (
                        <div className="w-8 h-8 rounded-full overflow-hidden border border-slate-300 dark:border-slate-700 group-hover/cavatar:ring-2 group-hover/cavatar:ring-purple-500/40 transition-all">
                          <img src={comment.user.avatarUrl} alt={comment.user.login || "Avatar"} className="w-full h-full object-cover" />
                        </div>
                      ) : (
                        <div className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm bg-purple-500/10 dark:bg-purple-500/20 text-purple-600 dark:text-purple-400 border border-slate-300 dark:border-slate-700/50 group-hover/cavatar:ring-2 group-hover/cavatar:ring-purple-500/40 transition-all">
                          {comment.user?.login?.[0]?.toUpperCase() || "?"}
                        </div>
                      )}
                    </Link>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <Link to={`/profile/${comment.user?.login}`} className="no-underline">
                          <span className="text-sm font-medium text-foreground hover:text-purple-600 dark:hover:text-purple-400 transition-colors">{comment.user?.login}</span>
                        </Link>
                        <span className="text-xs" style={{ color: "hsl(var(--foreground) / 0.3)" }}>
                          {formatDistanceToNow(new Date(comment.createdAt), { addSuffix: true })}
                        </span>
                      </div>
                      <p className="text-sm" style={{ color: "hsl(var(--foreground) / 0.7)" }}>{comment.content}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

    </motion.div>
  );
}
