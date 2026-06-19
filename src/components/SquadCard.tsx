 
import { Pencil, Trash2, Users, Check, X, Plus } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { trpc } from "@/providers/trpc";
import { toast } from "sonner";

export interface SquadPost {
  id: number;
  authorId: number;
  authorLogin: string;
  authorAvatarUrl: string | null;
  projectId: string;
  projectName: string;
  description: string | null;
  currentMembers: number;
  maxMembers: number;
  status: "open" | "closed";
  createdAt: string | Date;
  currentUserRequestStatus: "pending" | "accepted" | "rejected" | null;
  acceptedMembers: { login: string; avatarUrl: string | null }[];
  pendingRequestsCount: number;
}

export interface SquadCardProps {
  post: SquadPost;
  currentUserId?: number;
  onEdit?: (post: SquadPost) => void;
  onManageRequests?: (postId: number) => void;
}

export default function SquadCard({ post, currentUserId, onEdit, onManageRequests }: SquadCardProps) {
  const utils = trpc.useUtils();
  const isAuthor = post.authorId === currentUserId;
  const isFull = post.currentMembers >= post.maxMembers;
  
  const cleanProjectName = post.projectName.replace(/\s+(Project|Group)$/i, '');

  // Author avatar fallback
  const initials = post.authorLogin.toUpperCase().slice(0, 2);
  const avatarSrc = post.authorAvatarUrl
    ? (post.authorAvatarUrl.startsWith("http") ? post.authorAvatarUrl : `https://learn.zone01oujda.ma/git/avatars/${post.authorAvatarUrl}`)
    : undefined;

  // Mutations
  const toggleMutation = trpc.squads.toggleSquadApplication.useMutation({
    onMutate: async ({ postId }) => {
      await utils.squads.getBoard.cancel();
      await utils.squads.getUserSquadPosts.cancel();

      const previousBoard = utils.squads.getBoard.getData();
      
      const updatePosts = (posts: SquadPost[] | undefined) => {
        if (!posts) return posts;
        return posts.map(p => {
          if (p.id === postId) {
            return {
              ...p,
              currentUserRequestStatus: p.currentUserRequestStatus === "pending" ? null : "pending" as const
            };
          }
          return p;
        });
      };

      utils.squads.getBoard.setData(undefined, updatePosts as any);
      
      return { previousBoard };
    },
    onSuccess: (data) => {
      if (data.action === "applied") {
        toast.success("Application submitted successfully!");
      } else {
        toast.success("Application cancelled.");
      }
      utils.squads.getBoard.invalidate();
      utils.squads.getUserSquadPosts.invalidate();
    },
    onError: (err, _newPost, context) => {
      if (context?.previousBoard) {
        utils.squads.getBoard.setData(undefined, context.previousBoard as any);
      }
      toast.error(err.message || "Failed to process application.");
    }
  });

  const deletePostMutation = trpc.squads.deletePost.useMutation({
    onSuccess: () => {
      toast.success("Squad post deleted successfully!");
      utils.squads.getBoard.invalidate();
      utils.squads.getUserSquadPosts.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Failed to delete squad post.");
    }
  });

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (window.confirm("Are you sure you want to delete this squad post?")) {
      deletePostMutation.mutate({ postId: post.id });
    }
  };

  const handleEditClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onEdit?.(post);
  };

  const handleManageClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onManageRequests?.(post.id);
  };

  return (
    <div className="group relative flex flex-col justify-between p-6 rounded-2xl backdrop-blur-xl border bg-white/80 dark:bg-slate-900/30 border-slate-200/50 dark:border-white/5 hover:border-red-500/50 shadow-2xl hover:shadow-[0_20px_50px_rgba(239,68,68,0.12)] transition-all duration-300 h-full text-slate-800 dark:text-white">
      {/* Top Header Section (Badges & Absolute Actions) */}
      <div className={`flex items-center justify-between gap-2 ${isAuthor ? "pr-16" : ""}`}>
        <span className="px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wide bg-red-500/10 border border-red-500/20 text-red-400">
          {post.projectName}
        </span>

        {post.status === "closed" || isFull ? (
          <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-red-500/10 border border-red-500/20 text-red-400">
            <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
            {post.status === "closed" && !isFull ? "Closed" : "Team Full"}
          </span>
        ) : (
          <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Open
          </span>
        )}
      </div>

      {/* Edit/Delete Icons for Author */}
      {isAuthor && (
        <div className="absolute top-4 right-4 flex items-center gap-1.5 p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-white/5 transition-all z-10">
          <button
            onClick={handleEditClick}
            title="Edit Squad Post"
            className="focus:outline-none"
          >
            <Pencil className="w-4 h-4 text-slate-500 dark:text-gray-400 hover:text-red-500 dark:hover:text-red-400 transition-colors cursor-pointer" />
          </button>
          <button
            onClick={handleDeleteClick}
            title="Delete Squad Post"
            className="focus:outline-none"
          >
            <Trash2 className="w-4 h-4 text-red-500 hover:text-red-400 transition-colors cursor-pointer" />
          </button>
        </div>
      )}

      {/* Center Section: Avatar Hero & Typography */}
      <div className="flex-1 flex flex-col items-center justify-center mt-2">
        {/* Avatar Group Slots (The Hero Element) */}
        <div className="flex flex-col items-center w-full">
          <div className="flex items-center justify-center -space-x-6 my-6">
            {/* Creator Avatar (Slot 1) */}
            <div className="relative z-50 hover:scale-105 transition-transform duration-300">
              <Avatar className="w-20 h-20 rounded-full border-4 border-white dark:border-[#131521] shadow-xl">
                <AvatarImage src={avatarSrc} alt={post.authorLogin} className="object-cover" />
                <AvatarFallback className="bg-red-600 text-lg text-white font-bold">{initials}</AvatarFallback>
              </Avatar>
            </div>
            
            {/* Accepted Teammates */}
            {Array.from({ length: Math.max(0, post.currentMembers - 1) }).map((_, i) => {
              const member = post.acceptedMembers?.[i];
              const memInitials = member?.login ? member.login.toUpperCase().slice(0, 2) : "";
              const memAvatarSrc = member?.avatarUrl 
                ? (member.avatarUrl.startsWith("http") ? member.avatarUrl : `https://learn.zone01oujda.ma/git/avatars/${member.avatarUrl}`)
                : undefined;

              return (
                <div key={`filled-${i}`} style={{ zIndex: 40 - i }} className="relative w-20 h-20 rounded-full border-4 border-white dark:border-[#131521] shadow-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center hover:scale-105 transition-transform duration-300 overflow-hidden">
                  {member ? (
                    <Avatar className="w-full h-full rounded-full">
                      <AvatarImage src={memAvatarSrc} alt={member.login} className="object-cover" />
                      <AvatarFallback className="bg-red-600 text-sm text-white font-bold flex items-center justify-center w-full h-full">{memInitials}</AvatarFallback>
                    </Avatar>
                  ) : (
                    <Users className="w-8 h-8 text-slate-400" />
                  )}
                </div>
              );
            })}

            {/* Empty Slots */}
            {Array.from({ length: Math.max(0, post.maxMembers - post.currentMembers) }).map((_, i) => (
              <div key={`empty-${i}`} style={{ zIndex: 30 - i }} className="relative w-20 h-20 rounded-full border-2 border-dashed border-slate-300 dark:border-gray-600 bg-slate-50 dark:bg-gray-800/30 flex items-center justify-center">
                <Plus className="w-6 h-6 text-gray-500" />
              </div>
            ))}
          </div>
          
          {/* Member Count Tooltip/Text */}
          <span className="text-xs font-semibold text-slate-500 dark:text-gray-500 uppercase tracking-widest mb-4">
            {post.currentMembers}/{post.maxMembers} Members
          </span>
        </div>

        {/* Project Name & Description */}
        <h3 className="text-2xl font-bold text-slate-800 dark:text-white text-center mb-2">
          {cleanProjectName}
        </h3>
        <p className="text-sm text-slate-600 dark:text-gray-400 text-center px-4 mb-6 line-clamp-2">
          {post.description || `Looking for dedicated talents to complete the ${post.projectName} project together. Let's build something great!`}
        </p>
      </div>

      {/* Bottom Section: Primary Action Button */}
      <div className="mt-auto flex justify-center w-full">
        {isAuthor ? (
          <button
            onClick={handleManageClick}
            className="relative flex justify-center items-center gap-2 w-3/4 mx-auto py-3 text-sm font-bold bg-red-500/10 text-red-400 border border-red-500/20 hover:bg-red-500/20 rounded-xl transition-all active:scale-95 cursor-pointer"
          >
            <Users className="w-4 h-4" />
            Manage
            {post.pendingRequestsCount && post.pendingRequestsCount > 0 ? (
              <span className="absolute -top-2 -right-2 flex items-center justify-center bg-red-500 text-white rounded-full h-5 w-5 text-xs shadow-lg">
                {post.pendingRequestsCount}
              </span>
            ) : null}
          </button>
        ) : post.currentUserRequestStatus === "accepted" ? (
          <div className="flex justify-center items-center w-3/4 mx-auto">
            <span className="flex items-center justify-center w-full gap-2 py-3 text-sm font-bold rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
              <Check className="w-4 h-4" />
              Accepted
            </span>
          </div>
        ) : post.currentUserRequestStatus === "rejected" ? (
          <div className="flex justify-center items-center w-3/4 mx-auto">
            <span className="flex items-center justify-center w-full gap-2 py-3 text-sm font-bold rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400">
              <X className="w-4 h-4" />
              Declined
            </span>
          </div>
        ) : post.currentUserRequestStatus === "pending" ? (
          <button
            onClick={() => toggleMutation.mutate({ postId: post.id })}
            disabled={toggleMutation.isPending}
            className="flex justify-center items-center gap-2 w-3/4 mx-auto py-3 text-sm font-bold bg-transparent text-amber-500 border border-amber-500/50 hover:bg-amber-500/10 rounded-xl transition-all active:scale-95 cursor-pointer"
          >
            {toggleMutation.isPending ? "Cancelling..." : "Cancel Application"}
          </button>
        ) : isFull || post.status === "closed" ? (
          <button
            disabled
            className="flex justify-center items-center w-3/4 mx-auto py-3 text-sm font-bold bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/5 text-slate-400 dark:text-slate-500 rounded-xl cursor-not-allowed"
          >
            {post.status === "closed" && !isFull ? "Closed" : "Full"}
          </button>
        ) : (
          <button
            onClick={() => toggleMutation.mutate({ postId: post.id })}
            disabled={toggleMutation.isPending}
            className="flex justify-center items-center gap-2 w-3/4 mx-auto py-3 text-sm font-bold bg-red-500/10 text-red-400 border border-red-500/20 hover:bg-red-500/20 rounded-xl transition-all active:scale-95 cursor-pointer"
          >
            {toggleMutation.isPending ? "Applying..." : "Apply"}
          </button>
        )}
      </div>
    </div>
  );
}
