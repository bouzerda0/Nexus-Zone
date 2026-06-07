import { useParams, useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { PostCard } from "@/components/Forum/PostCard";
import { ArrowLeft, Loader2, AlertCircle } from "lucide-react";
import InteractiveBackground from "@/components/InteractiveBackground";

export default function ForumPostDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const postId = parseInt(id || "", 10);

  const { data: post, isLoading, error } = trpc.forum.getById.useQuery(
    { id: postId },
    { enabled: !isNaN(postId), retry: false }
  );

  return (
    <div className="min-h-screen relative">
      <InteractiveBackground />
      <div className="relative z-10 px-6 py-8 max-w-[800px] mx-auto min-h-screen">
        <button
          onClick={() => navigate(-1)}
          className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors mb-6 cursor-pointer"
        >
          <ArrowLeft size={16} />
          Back
        </button>

        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-32">
            <Loader2 className="animate-spin text-purple-500 mb-4" size={32} />
            <p className="text-sm text-slate-500 dark:text-slate-400 font-medium">Loading post details...</p>
          </div>
        ) : error || !post ? (
          <div className="flex flex-col items-center justify-center py-20 text-center rounded-3xl bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-xl">
            <AlertCircle size={48} className="text-red-500/80 mb-4" />
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 mb-2">
              Post Not Found
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm">
              The forum post you are looking for has been deleted or does not exist.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            <PostCard post={post} />
          </div>
        )}
      </div>
    </div>
  );
}
